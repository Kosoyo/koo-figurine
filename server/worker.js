/*
  Serveur de paiement de la boutique (Cloudflare Worker, gratuit).
    POST /               crée la page de paiement Stripe (carte, Apple Pay, Google Pay, Revolut Pay).
                         Les prix sont relus dans data/shop.js : ceux envoyés par le navigateur sont ignorés.
    POST /stripe-webhook paiement Stripe confirmé  -> le stock baisse tout seul.
    POST /paypal-ipn     paiement PayPal confirmé  -> le stock baisse tout seul.
    GET  /etat           vérifie la configuration (ne révèle aucun secret).

  Variables du Worker :
    SITE_URL      = adresse du site, ex. https://compte.github.io/boutique/
    STRIPE_SECRET = clé secrète Stripe (secret)
    GITHUB_TOKEN  = jeton GitHub « Contents : Read and write » sur le dépôt du site (secret)
*/
const UA = 'boutique-paiement';
const parse = t => JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
const b64enc = str => { const b = new TextEncoder().encode(str); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
const b64dec = b => new TextDecoder().decode(Uint8Array.from(atob(b.replace(/\s/g, '')), c => c.charCodeAt(0)));
const text = (t, s = 200) => new Response(t, { status: s });

function siteInfo(env) {
  const site = String(env.SITE_URL || '').replace(/\/?$/, '/');
  const u = new URL(site);
  return { site, origin: u.origin, repo: u.hostname.split('.')[0] + '/' + (u.pathname.split('/').filter(Boolean)[0] || u.hostname) };
}
const ghHeaders = env => Object.assign({ Accept: 'application/vnd.github+json', 'User-Agent': UA }, env.GITHUB_TOKEN ? { Authorization: 'Bearer ' + env.GITHUB_TOKEN } : {});

// catalogue officiel : GitHub directement (à jour tout de suite), sinon copie du site
async function loadShop(env, repo, site) {
  try {
    const r = await fetch(`https://api.github.com/repos/${repo}/contents/data/shop.js`, { headers: Object.assign(ghHeaders(env), { Accept: 'application/vnd.github.raw' }) });
    if (!r.ok) throw 0;
    return parse(await r.text());
  } catch (e) {
    return parse(await (await fetch(site + 'data/shop.js?v=' + Date.now(), { cf: { cacheTtl: 0 } })).text());
  }
}

// baisse le stock dans data/shop.js (une seule fois par paiement, même si la notification arrive deux fois)
async function lowerStock(env, repo, items, tag, label) {
  if (!env.GITHUB_TOKEN) throw new Error('GITHUB_TOKEN manquant');
  if (!items.length) return 'rien à baisser';
  const api = `https://api.github.com/repos/${repo}`, H = ghHeaders(env);
  const get = async u => { const r = await fetch(u, { headers: H }); if (!r.ok) throw new Error('GitHub ' + r.status); return r.json(); };

  const log = await get(`${api}/commits?path=data/shop.js&per_page=50`);
  if (log.some(c => c.commit.message.includes('[' + tag + ']'))) return 'déjà fait';

  let who = null; // adresse e-mail masquée de GitHub (jamais la vraie dans l'historique public)
  try { const me = await get('https://api.github.com/user'); who = { name: me.login, email: `${me.id}+${me.login}@users.noreply.github.com` }; } catch (e) {}

  for (let essai = 0; essai < 4; essai++) {
    const f = await get(`${api}/contents/data/shop.js`);
    const shop = parse(b64dec(f.content)), done = [];
    for (const it of items) {
      const p = (shop.products || []).find(x => x.id === it.id);
      if (!p) continue;
      p.stock = Math.max(0, (parseInt(p.stock, 10) || 0) - it.q);
      done.push(`${p.name} -> ${p.stock > 0 ? p.stock + ' en stock' : 'sold out'}`);
    }
    if (!done.length) return 'produits introuvables';
    const body = { message: `Vente ${label} : ${done.join(', ')} [${tag}]`, content: b64enc('window.SHOP = ' + JSON.stringify(shop, null, 2) + ';\n'), sha: f.sha };
    if (who) { body.committer = who; body.author = who; }
    const r = await fetch(`${api}/contents/data/shop.js`, { method: 'PUT', headers: Object.assign({ 'Content-Type': 'application/json' }, H), body: JSON.stringify(body) });
    if (r.ok) return 'stock mis à jour';
    if (r.status !== 409 && r.status !== 422) throw new Error('GitHub ' + r.status);
  }
  throw new Error('conflit GitHub');
}

// Stripe : on relit l'événement chez Stripe avec la clé secrète (preuve qu'il vient bien de Stripe)
async function stripeWebhook(req, env, repo) {
  const evt = await req.json().catch(() => null);
  if (!evt || !/^evt_\w+$/.test(evt.id || '')) return text('ignoré');
  const r = await fetch('https://api.stripe.com/v1/events/' + evt.id, { headers: { Authorization: 'Bearer ' + env.STRIPE_SECRET } });
  if (!r.ok) return text('événement inconnu', 400);
  const e = await r.json();
  if (e.type !== 'checkout.session.completed' && e.type !== 'checkout.session.async_payment_succeeded') return text('ignoré');
  const s = e.data.object;
  if (s.payment_status !== 'paid') return text('paiement en attente');
  const items = String((s.metadata || {}).items || '').split(',')
    .map(x => { const [id, q] = x.split(':'); return { id, q: parseInt(q, 10) }; })
    .filter(x => x.id && x.q > 0);
  return text(await lowerStock(env, repo, items, s.id, s.client_reference_id || s.id));
}

// PayPal (IPN) : on renvoie le message à PayPal, qui confirme qu'il est authentique
async function paypalIpn(req, env, repo, site) {
  const raw = await req.text();
  const v = await fetch('https://ipnpb.paypal.com/cgi-bin/webscr', { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'User-Agent': UA }, body: 'cmd=_notify-validate&' + raw });
  if ((await v.text()).trim() !== 'VERIFIED') return text('ignoré');
  const f = new URLSearchParams(raw);
  if (f.get('payment_status') !== 'Completed') return text('paiement en attente');
  const shop = await loadShop(env, repo, site);
  const mine = String((shop.paypal || {}).email || '').trim().toLowerCase();
  if (!mine || ![f.get('receiver_email'), f.get('business')].some(x => String(x || '').trim().toLowerCase() === mine)) return text('autre compte');
  const n = parseInt(f.get('num_cart_items') || '1', 10) || 1, items = [];
  for (let i = 1; i <= n; i++) {
    const id = f.get('item_number' + i), q = parseInt(f.get('quantity' + i), 10);
    if (id && q > 0) items.push({ id, q });
  }
  return text(await lowerStock(env, repo, items, 'pp-' + f.get('txn_id'), f.get('invoice') || f.get('txn_id')));
}

// création de la page de paiement Stripe
async function createCheckout(req, env, site, repo, json) {
  const body = await req.json();
  const shop = await loadShop(env, repo, site);
  const cur = (shop.currency || 'EUR').toLowerCase();
  const items = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
  if (!items.length) return json({ error: 'Panier vide.' }, 400);

  const p = new URLSearchParams(), bought = [];
  let sub = 0;
  items.forEach((it, i) => {
    const pr = shop.products.find(x => x.id === it.id);
    const q = Math.floor(+it.q);
    if (!pr || !(q > 0) || q > (parseInt(pr.stock, 10) || 0)) throw { user: 'Article indisponible : ' + (pr ? pr.name : 'inconnu') };
    const unit = Math.round(+pr.price * 100);
    sub += unit * q;
    bought.push(pr.id + ':' + q);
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
  p.append('metadata[items]', bought.join(',').slice(0, 500));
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
}

async function etat(env, repo) {
  const out = { depot: repo, stripe: !!env.STRIPE_SECRET, github: false };
  if (env.GITHUB_TOKEN) out.github = (await fetch(`https://api.github.com/repos/${repo}`, { headers: ghHeaders(env) })).ok;
  return out;
}

export default {
  async fetch(req, env) {
    const { site, origin, repo } = siteInfo(env);
    const cors = { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type' };
    const json = (o, s = 200) => new Response(JSON.stringify(o), { status: s, headers: Object.assign({ 'Content-Type': 'application/json' }, cors) });
    const path = new URL(req.url).pathname.replace(/\/+$/, '') || '/';
    try {
      if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
      if (req.method === 'GET' && path === '/etat') return json(await etat(env, repo));
      if (req.method !== 'POST') return json({ error: 'Méthode non autorisée' }, 405);
      if (path === '/stripe-webhook') return await stripeWebhook(req, env, repo);
      if (path === '/paypal-ipn') return await paypalIpn(req, env, repo, site);
      return await createCheckout(req, env, site, repo, json);
    } catch (e) {
      // erreur 500 = Stripe / PayPal renverront la notification plus tard
      return json({ error: e && e.user ? e.user : 'Erreur du serveur de paiement.' }, e && e.user ? 409 : 500);
    }
  }
};
