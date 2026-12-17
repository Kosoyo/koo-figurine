/* Page de commande : livraison (Mondial Relay / Chronopost) + paiement PayPal */
Shop.ready.then(({ S, CUR, money, esc, r2, $, $$, Cart, shipPrice, thumb, loadScript, hasStripe, hasPaypal }) => {
  const L = Cart.lines();
  if (!L.length) { $('#co').hidden = true; $('#co-empty').hidden = false; return; }

  const ref = 'CMD-' + new Date().toISOString().slice(2, 10).replace(/-/g, '') + '-' + Math.random().toString(36).slice(2, 6).toUpperCase();
  const sub = Cart.subtotal();
  let method = null, relay = null;

  // récap
  $('#sum-lines').innerHTML = L.map(l => `<div class="line" style="grid-template-columns:56px 1fr auto">
      <div class="th" style="width:56px;height:62px">${thumb(l.p)}</div>
      <div><b>${esc(l.p.name)}</b><div class="meta">Qté ${l.q} × ${money(l.p.price)}</div></div>
      <b>${money(l.q * l.p.price)}</b></div>`).join('');

  function totals() {
    const sh = method ? shipPrice(method, sub) : 0;
    $('#s-sub').textContent = money(sub);
    $('#s-ship').textContent = method ? (sh ? money(sh) : 'Offerte') : '—';
    $('#s-tot').textContent = money(sub + sh);
    return { sh, tot: r2(sub + sh) };
  }
  totals();

  // choix du transporteur
  const OPTS = { mondialRelay: ['mr', 'MR'], chronopost: ['ch', 'CHR'] };
  $('#ship-opts').innerHTML = Object.keys(OPTS).filter(k => S.shipping[k] && S.shipping[k].enabled !== false).map(k => {
    const o = S.shipping[k], p = shipPrice(k, sub);
    return `<label class="opt" data-m="${k}"><input type="radio" name="ship" value="${k}">
      <span class="ico ${OPTS[k][0]}">${OPTS[k][1]}</span>
      <span class="txt"><b>${esc(o.label)}</b><small>${esc(o.delay)}</small></span>
      <span class="pr">${p ? money(p) : 'Offerte'}</span></label>`;
  }).join('');
  $('#ship-opts').onchange = e => {
    method = e.target.value;
    $$('.opt').forEach(o => o.classList.toggle('on', o.dataset.m === method));
    $('#mr-box').hidden = method !== 'mondialRelay';
    $('#ch-box').hidden = method !== 'chronopost';
    if (method === 'mondialRelay') initMR();
    totals();
  };

  // sélecteur de Point Relais officiel Mondial Relay
  let mrState = 0;
  function mrManual() { if (mrState !== 2) { mrState = 3; $('#mr-manual').hidden = false; } }
  async function initMR() {
    if (mrState) return;
    mrState = 1;
    const t = setTimeout(mrManual, 12000);
    try {
      const css = document.createElement('link');
      css.rel = 'stylesheet'; css.href = 'https://unpkg.com/leaflet@1.9.4/dist/leaflet.css';
      document.head.appendChild(css);
      if (!window.jQuery) await loadScript('https://ajax.googleapis.com/ajax/libs/jquery/2.2.4/jquery.min.js');
      if (!window.L) await loadScript('https://unpkg.com/leaflet@1.9.4/dist/leaflet.js');
      await loadScript('https://widget.mondialrelay.com/parcelshop-picker/jquery.plugin.mondialrelay.parcelshoppicker.min.js');
      window.jQuery('#mr-zone').MR_ParcelShopPicker({
        Target: '#mr-target',
        Brand: S.shipping.mondialRelay.brand || 'BDTEST  ',
        Country: 'FR', PostCode: '', ColLivMod: '24R', NbResults: '7',
        Responsive: true, ShowResultsOnMap: true,
        OnParcelShopSelected: d => {
          relay = { id: d.ID, name: d.Nom, addr: [d.Adresse1, d.Adresse2].filter(Boolean).join(' '), cp: d.CP, city: d.Ville };
          const pk = $('#mr-picked'); pk.hidden = false;
          pk.innerHTML = `<b>Point Relais choisi :</b> ${esc(relay.name)} — ${esc(relay.addr)}, ${esc(relay.cp)} ${esc(relay.city)} <span class="small">(n° ${esc(relay.id)})</span>`;
        }
      });
      clearTimeout(t); mrState = 2; $('#mr-manual').hidden = true;
    } catch (e) { clearTimeout(t); mrManual(); }
  }

  // validation
  const F = $('#form');
  const v = n => (F.elements[n] ? F.elements[n].value : '').trim();
  function collect() {
    const errs = [];
    const d = { first: v('first'), last: v('last'), email: v('email'), phone: v('phone') };
    if (!d.first || !d.last) errs.push('Indiquez votre prénom et votre nom.');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(d.email)) errs.push('Adresse e-mail invalide.');
    if (d.phone.replace(/\D/g, '').length < 10) errs.push('Numéro de téléphone invalide.');
    if (!method) errs.push('Choisissez un mode de livraison.');
    if (method === 'mondialRelay') {
      d.relay = relay || (v('mrId') ? { id: v('mrId'), name: v('mrName'), addr: '', cp: '', city: '' } : null);
      if (!d.relay) errs.push('Choisissez votre Point Relais.');
    }
    if (method === 'chronopost') {
      Object.assign(d, { addr1: v('addr1'), addr2: v('addr2'), zip: v('zip'), city: v('city') });
      if (!d.addr1 || !d.city || !/^\d{5}$/.test(d.zip)) errs.push('Complétez votre adresse de livraison.');
    }
    if (!F.elements.cgv.checked) errs.push('Acceptez les conditions générales de vente.');
    const e = $('#err');
    e.hidden = !errs.length; e.innerHTML = errs.map(esc).join('<br>');
    if (errs.length) e.scrollIntoView({ behavior: 'smooth', block: 'center' });
    return errs.length ? null : d;
  }
  function delivText(d) {
    if (method === 'mondialRelay') {
      const r = d.relay;
      return `Mondial Relay - Point ${r.id} ${r.name}${r.cp ? ', ' + r.cp + ' ' + r.city : ''} - Tel ${d.phone}`;
    }
    return `Chronopost domicile - ${d.first} ${d.last}, ${d.addr1}${d.addr2 ? ' ' + d.addr2 : ''}, ${d.zip} ${d.city} - Tel ${d.phone}`;
  }
  function saveLast(d, tot) {
    sessionStorage.setItem('vf-last', JSON.stringify({ ref, tot, method, relay: d.relay || null, email: d.email }));
  }

  // paiement PayPal "classique" (il suffit de l'e-mail PayPal du vendeur)
  function payClassic() {
    const d = collect(); if (!d) return;
    const { sh, tot } = totals();
    const f = document.createElement('form');
    f.method = 'post'; f.action = 'https://www.paypal.com/cgi-bin/webscr'; f.acceptCharset = 'utf-8';
    const add = (k, val) => { const i = document.createElement('input'); i.type = 'hidden'; i.name = k; i.value = val; f.appendChild(i); };
    add('cmd', '_cart'); add('upload', '1'); add('business', S.paypal.email);
    add('currency_code', CUR); add('charset', 'utf-8'); add('lc', 'FR');
    add('invoice', ref); add('custom', (ref + ' | ' + delivText(d)).slice(0, 255));
    let n = 0;
    L.forEach(l => { n++; add('item_name_' + n, l.p.name.slice(0, 127)); add('item_number_' + n, l.p.id); add('amount_' + n, l.p.price.toFixed(2)); add('quantity_' + n, l.q); });
    if (sh > 0) { n++; add('item_name_' + n, ('Livraison : ' + delivText(d)).slice(0, 127)); add('amount_' + n, sh.toFixed(2)); add('quantity_' + n, 1); }
    add('no_shipping', method === 'chronopost' ? '2' : '1');
    add('email', d.email); add('first_name', d.first); add('last_name', d.last);
    if (method === 'chronopost') { add('address1', d.addr1); add('address2', d.addr2); add('zip', d.zip); add('city', d.city); add('country', 'FR'); }
    add('return', new URL('merci.html', location.href).href);
    add('cancel_return', location.href.split('#')[0]);
    add('rm', '1');
    // PayPal prévient le serveur quand le paiement est confirmé -> le stock baisse tout seul
    if (S.stripe && S.stripe.endpoint) add('notify_url', S.stripe.endpoint.replace(/\/+$/, '') + '/paypal-ipn');
    saveLast(d, tot);
    document.body.appendChild(f); f.submit();
  }

  // boutons PayPal intégrés (si un Client ID PayPal est renseigné)
  function paySmart() {
    $('#pay').innerHTML = '<div id="pp"></div>';
    (window.paypal ? Promise.resolve() : loadScript(`https://www.paypal.com/sdk/js?client-id=${encodeURIComponent(S.paypal.clientId)}&currency=${CUR}&locale=fr_FR&intent=capture`)).then(() => {
      let D = null;
      window.paypal.Buttons({
        style: { shape: 'pill', color: 'gold', layout: 'vertical', label: 'pay' },
        onClick: (_, a) => { D = collect(); return D ? a.resolve() : a.reject(); },
        createOrder: (_, a) => {
          const { sh, tot } = totals();
          const amt = x => ({ currency_code: CUR, value: x.toFixed(2) });
          const u = {
            reference_id: ref, invoice_id: ref, custom_id: ref, description: delivText(D).slice(0, 127),
            amount: Object.assign(amt(tot), { breakdown: { item_total: amt(sub), shipping: amt(sh) } }),
            items: L.map(l => ({ name: l.p.name.slice(0, 127), sku: l.p.id, quantity: String(l.q), unit_amount: amt(l.p.price), category: 'PHYSICAL_GOODS' }))
          };
          if (method === 'chronopost') u.shipping = {
            name: { full_name: (D.first + ' ' + D.last).slice(0, 300) },
            address: { address_line_1: D.addr1, address_line_2: D.addr2 || undefined, admin_area_2: D.city, postal_code: D.zip, country_code: 'FR' }
          };
          return a.order.create({
            intent: 'CAPTURE', purchase_units: [u],
            payer: { email_address: D.email, name: { given_name: D.first, surname: D.last } },
            application_context: { brand_name: S.name.slice(0, 127), locale: 'fr-FR', user_action: 'PAY_NOW', shipping_preference: method === 'chronopost' ? 'SET_PROVIDED_ADDRESS' : 'NO_SHIPPING' }
          });
        },
        onApprove: (_, a) => a.order.capture().then(() => { saveLast(D, totals().tot); location.href = 'merci.html'; }),
        onError: err => { console.error(err); const e = $('#err'); e.hidden = false; e.textContent = "Le paiement n'a pas abouti. Réessayez ou contactez-nous."; }
      }).render('#pp');
    }).catch(() => { if (S.paypal.email) classicButton(); else noPaypal(); });
  }
  function classicButton() {
    $('#pay').innerHTML = '<button type="button" class="btn btn-pp" id="ppbtn">Payer avec <b>PayPal</b></button>';
    $('#ppbtn').onclick = payClassic;
  }
  function noPaypal() { $('#pay').innerHTML = '<div class="err">Le paiement n\'est pas encore activé sur la boutique.</div>'; }

  // Stripe : carte bancaire, Apple Pay, Google Pay, Revolut Pay (page de paiement Stripe)
  function stripeButton() {
    $('#pay').innerHTML = `<button type="button" class="btn btn-red btn-card" id="cardbtn">Payer ${money(totals().tot)}</button>`;
    $('#cardbtn').onclick = payStripe;
  }
  async function payStripe() {
    const d = collect(); if (!d) return;
    const b = $('#cardbtn'); b.disabled = true; b.textContent = 'Ouverture du paiement sécurisé…';
    try {
      const r = await fetch(S.stripe.endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ref, method, items: L.map(l => ({ id: l.id, q: l.q })), delivery: delivText(d),
          customer: { first: d.first, last: d.last, email: d.email, phone: d.phone } })
      });
      const res = await r.json().catch(() => ({}));
      if (!r.ok || !res.url) throw new Error(res.error || 'Paiement indisponible pour le moment.');
      saveLast(d, totals().tot);
      location.href = res.url;
    } catch (e) {
      const er = $('#err'); er.hidden = false; er.textContent = e.message || 'Paiement indisponible pour le moment.';
      b.disabled = false; b.textContent = 'Payer ' + money(totals().tot);
    }
  }

  // choix du moyen de paiement
  const PAY = [];
  if (hasStripe) PAY.push({ k: 'card', ico: 'CB', cls: 'cb', t: 'Carte bancaire, Apple Pay, Revolut Pay', s: 'Visa, Mastercard, CB, Apple Pay, Google Pay, Revolut Pay', hint: 'Paiement sur la page sécurisée de Stripe. Apple Pay s\'affiche sur iPhone, iPad et Mac (Safari), Revolut Pay si vous avez Revolut.' });
  if (hasPaypal) PAY.push({ k: 'paypal', ico: 'PP', cls: 'pp', t: 'PayPal', s: hasStripe ? 'Avec votre compte PayPal' : 'Compte PayPal ou carte bancaire', hint: 'Vous serez redirigé vers PayPal pour payer en toute sécurité.' });
  let payWith = null;
  function choosePay(k) {
    payWith = k;
    $$('#pay-opts .opt').forEach(o => o.classList.toggle('on', o.dataset.p === k));
    const o = PAY.find(x => x.k === k); $('#pay-hint').textContent = o ? o.hint : '';
    if (k === 'card') stripeButton();
    else if (S.paypal.clientId) paySmart();
    else classicButton();
  }
  if (PAY.length > 1) {
    $('#pay-opts').innerHTML = PAY.map(o => `<label class="opt" data-p="${o.k}"><input type="radio" name="payw" value="${o.k}">
      <span class="ico ${o.cls}">${o.ico}</span><span class="txt"><b>${o.t}</b><small>${o.s}</small></span></label>`).join('');
    $('#pay-opts').onchange = e => choosePay(e.target.value);
    $('#pay-opts input').checked = true;
  }
  if (PAY.length) choosePay(PAY[0].k); else noPaypal();

  // le bouton « Payer » suit le total
  $('#ship-opts').addEventListener('change', () => { const b = $('#cardbtn'); if (b && !b.disabled) b.textContent = 'Payer ' + money(totals().tot); });
  F.onsubmit = e => { e.preventDefault(); if (payWith === 'card') payStripe(); else if (!S.paypal.clientId && S.paypal.email) payClassic(); };
});
