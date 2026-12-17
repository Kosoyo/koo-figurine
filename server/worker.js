/*
  Serveur de paiement Stripe (Cloudflare Worker, gratuit).
  Crée la page de paiement Stripe : carte bancaire, Apple Pay, Google Pay, Revolut Pay.
  Les prix sont relus dans data/shop.js du site : ceux envoyés par le navigateur sont ignorés.

  Variables du Worker :
    SITE_URL      = adresse du site, ex. https://compte.github.io/boutique-figurines/
    STRIPE_SECRET = clé secrète Stripe (sk_live_… ou sk_test_…), en « secret »
*/
export default {
  async fetch(req, env) {
    const site = String(env.SITE_URL || '').replace(/\/?$/, '/');
    const cors = {
      'Access-Control-Allow-Origin': new URL(site).origin,
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    };
    const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: Object.assign({ 'Content-Type': 'application/json' }, cors) });
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method !== 'POST') return json({ error: 'Méthode non autorisée' }, 405);

    try {
      const body = await req.json();
      // catalogue officiel : GitHub directement (à jour tout de suite), sinon copie du site
      const u = new URL(site);
      const repo = u.hostname.split('.')[0] + '/' + (u.pathname.split('/').filter(Boolean)[0] || u.hostname);
      const parse = t => JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
      let shop;
      try {
        const r = await fetch(`https://api.github.com/repos/${repo}/contents/data/shop.js`, { headers: { Accept: 'application/vnd.github.raw', 'User-Agent': 'boutique-paiement' } });
        if (!r.ok) throw 0;
        shop = parse(await r.text());
      } catch (e) {
        shop = parse(await (await fetch(site + 'data/shop.js?v=' + Date.now(), { cf: { cacheTtl: 0 } })).text());
      }
      const cur = (shop.currency || 'EUR').toLowerCase();
      const items = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
      if (!items.length) return json({ error: 'Panier vide.' }, 400);

      const p = new URLSearchParams();
      let sub = 0;
      items.forEach((it, i) => {
        const pr = shop.products.find(x => x.id === it.id);
        const q = Math.floor(+it.q);
        if (!pr || !(q > 0) || q > (parseInt(pr.stock, 10) || 0)) throw { user: 'Article indisponible : ' + (pr ? pr.name : 'inconnu') };
        const unit = Math.round(+pr.price * 100);
        sub += unit * q;
        p.append(`line_items[${i}][price_data][currency]`, cur);
        p.append(`line_items[${i}][price_data][unit_amount]`, unit);
        p.append(`line_items[${i}][price_data][product_data][name]`, String(pr.name).slice(0, 250));
        p.append(`line_items[${i}][quantity]`, q);
      });

      const m = body.method, sh = shop.shipping && shop.shipping[m];
      if (!sh || sh.enabled === false) return json({ error: 'Mode de livraison invalide.' }, 400);
      const free = shop.shipping.freeFrom > 0 && sub >= shop.shipping.freeFrom * 100;
      p.append('shipping_options[0][shipping_rate_data][display_name]', m === 'mondialRelay' ? 'Mondial Relay - Point Relais' : 'Chronopost - Domicile');
      p.append('shipping_options[0][shipping_rate_data][type]', 'fixed_amount');
      p.append('shipping_options[0][shipping_rate_data][fixed_amount][amount]', free ? 0 : Math.round(+sh.price * 100));
      p.append('shipping_options[0][shipping_rate_data][fixed_amount][currency]', cur);

      const c = body.customer || {};
      const ref = String(body.ref || '').replace(/[^\w-]/g, '').slice(0, 40);
      const deliv = String(body.delivery || '').slice(0, 480);
      p.append('mode', 'payment');
      p.append('locale', 'fr');
      if (/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(c.email || '')) p.append('customer_email', c.email);
      p.append('client_reference_id', ref);
      p.append('metadata[commande]', ref);
      p.append('metadata[client]', String((c.first || '') + ' ' + (c.last || '')).slice(0, 200));
      p.append('metadata[telephone]', String(c.phone || '').slice(0, 40));
      p.append('metadata[livraison]', deliv);
      p.append('payment_intent_data[description]', ('Commande ' + ref + ' | ' + deliv).slice(0, 1000));
      p.append('payment_intent_data[metadata][livraison]', deliv);
      p.append('success_url', site + 'merci.html');
      p.append('cancel_url', site + 'checkout.html');

      const r = await fetch('https://api.stripe.com/v1/checkout/sessions', {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + env.STRIPE_SECRET, 'Content-Type': 'application/x-www-form-urlencoded' },
        body: p
      });
      const s = await r.json();
      if (!r.ok) return json({ error: 'Paiement indisponible pour le moment.', detail: s.error && s.error.message }, 502);
      return json({ url: s.url });
    } catch (e) {
      return json({ error: e && e.user ? e.user : 'Erreur du serveur de paiement.' }, e && e.user ? 409 : 500);
    }
  }
};
