/* Boutique : données, panier, page d'accueil */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const r2 = n => Math.round(n * 100) / 100;
  const SWATCH = ['#1E5B57', '#D2462A', '#3B2A4A', '#C98B1C', '#2F4A6B', '#7A3B2E'];
  const KEY = 'vf-cart';

  function loadScript(src) {
    return new Promise((ok, ko) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = ko; document.head.appendChild(s); });
  }

  const Shop = { $, $$, esc, r2, loadScript };
  window.Shop = Shop;

  // données : lues directement sur GitHub (à jour quelques secondes après « Publier »),
  // sinon copie du site (GitHub Pages, à jour 1 à 2 min après)
  function repoFromUrl() {
    const h = location.hostname;
    if (!h.endsWith('.github.io')) return null;
    const seg = location.pathname.split('/').filter(Boolean)[0];
    return h.split('.')[0] + '/' + (seg && !seg.endsWith('.html') ? seg : h);
  }
  function loadData() {
    const local = () => loadScript('data/shop.js?v=' + Math.floor(Date.now() / 30000));
    const repo = repoFromUrl();
    if (!repo || !window.AbortController) return local();
    const ctl = new AbortController(), tm = setTimeout(() => ctl.abort(), 3000);
    return fetch(`https://api.github.com/repos/${repo}/contents/data/shop.js`, { headers: { Accept: 'application/vnd.github.raw' }, cache: 'no-store', signal: ctl.signal })
      .then(r => { if (!r.ok) throw new Error(r.status); return r.text(); })
      .then(txt => { window.SHOP = JSON.parse(txt.slice(txt.indexOf('{'), txt.lastIndexOf('}') + 1)); })
      .catch(() => local())
      .finally(() => clearTimeout(tm));
  }
  Shop.ready = loadData()
    .then(() => { init(); return Shop; })
    .catch(e => { document.body.insertAdjacentHTML('afterbegin', '<p class="err" style="margin:20px">Impossible de charger la boutique. Rechargez la page.</p>'); throw e; });

  function init() {
    const S = window.SHOP;
    S.products = (S.products || []).map(p => Object.assign({ images: [] }, p, { price: +p.price || 0, stock: Math.max(0, parseInt(p.stock, 10) || 0) }));
    const CUR = S.currency || 'EUR';
    const fmt = new Intl.NumberFormat('fr-FR', { style: 'currency', currency: CUR });
    const money = n => fmt.format(n);
    const find = id => S.products.find(p => p.id === id);

    const Cart = {
      raw() { try { return JSON.parse(localStorage.getItem(KEY)) || []; } catch (e) { return []; } },
      save(c) { localStorage.setItem(KEY, JSON.stringify(c)); document.dispatchEvent(new CustomEvent('cart')); },
      lines() {
        return Cart.raw().map(l => ({ id: l.id, q: l.q, p: find(l.id) }))
          .filter(l => l.p && l.p.stock > 0)
          .map(l => (l.q = Math.min(l.q, l.p.stock), l));
      },
      set(id, q) {
        const p = find(id); if (!p) return false;
        const c = Cart.raw().filter(l => l.id !== id);
        const v = Math.min(p.stock, Math.max(0, q));
        if (v > 0) c.push({ id, q: v });
        Cart.save(c);
        return q <= p.stock;
      },
      qty(id) { const l = Cart.raw().find(x => x.id === id); return l ? l.q : 0; },
      count() { return Cart.lines().reduce((a, l) => a + l.q, 0); },
      subtotal() { return r2(Cart.lines().reduce((a, l) => a + l.q * l.p.price, 0)); },
      clear() { Cart.save([]); }
    };

    function shipPrice(m, sub) {
      const o = S.shipping[m]; if (!o) return 0;
      return S.shipping.freeFrom > 0 && sub >= S.shipping.freeFrom ? 0 : +o.price;
    }
    function thumb(p) {
      const img = p.images && p.images[0];
      if (img) return `<img src="${esc(img)}" alt="${esc(p.name)}" loading="lazy">`;
      const i = Math.max(0, S.products.indexOf(p));
      return `<div class="ph" style="--c:${SWATCH[i % SWATCH.length]}"><span>${esc((p.name || '?').trim().charAt(0))}</span></div>`;
    }
    function toast(msg) {
      let t = $('#toast');
      if (!t) { t = document.createElement('div'); t.id = 'toast'; document.body.appendChild(t); }
      t.textContent = msg; t.classList.add('on');
      clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('on'), 2200);
    }

    // moyens de paiement actifs
    const hasStripe = !!(S.stripe && S.stripe.endpoint);
    const hasPaypal = !!(S.paypal && (S.paypal.email || S.paypal.clientId));
    const methods = (hasStripe ? ['carte bancaire', 'Apple Pay', 'Google Pay', 'Revolut Pay'] : hasPaypal ? ['carte bancaire'] : []).concat(hasPaypal ? ['PayPal'] : []);
    const payText = methods.length ? methods.join(', ').replace(/, ([^,]*)$/, ' ou $1') : 'paiement sécurisé';
    const payShort = methods.map(x => x === 'carte bancaire' ? 'CB' : x).filter(x => x !== 'Google Pay').join(' · ') || 'sécurisé';

    Object.assign(Shop, { S, CUR, money, find, Cart, shipPrice, thumb, toast, hasStripe, hasPaypal, payText });
    $$('[data-pay-methods]').forEach(e => e.textContent = payText);
    $$('[data-pay-short]').forEach(e => e.textContent = payShort);

    // éléments communs
    if (document.body.dataset.title) document.title = S.name + ' — ' + document.body.dataset.title;
    else document.title = S.name;
    $$('[data-shop-name]').forEach(e => e.textContent = S.name);
    $$('[data-initial]').forEach(e => e.textContent = (S.name || '?').trim().charAt(0).toUpperCase());
    $$('[data-tagline]').forEach(e => e.textContent = S.tagline || '');
    $$('[data-year]').forEach(e => e.textContent = new Date().getFullYear());
    $$('[data-contact-mail]').forEach(e => { e.textContent = S.email; e.href = 'mailto:' + S.email; });
    $$('[data-legal]').forEach(e => e.textContent = (S.legal || {})[e.dataset.legal] || '—');
    $$('[data-legal-line]').forEach(e => e.hidden = !(S.legal || {})[e.dataset.legalLine]); // champ vide = ligne masquée
    const upd = () => $$('[data-cart-count]').forEach(e => e.textContent = Cart.count());
    upd();
    document.addEventListener('cart', upd);
    window.addEventListener('storage', e => { if (e.key === KEY) { upd(); renderDrawer(); } });

    // calques
    const overlay = $('#overlay');
    function openLayer(el) { overlay.classList.add('on'); el.classList.add('on'); document.body.style.overflow = 'hidden'; }
    function closeAll() { $$('.modal.on,.drawer.on,#overlay.on').forEach(x => x.classList.remove('on')); document.body.style.overflow = ''; }
    if (overlay) {
      overlay.onclick = closeAll;
      document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAll(); });
      $$('[data-open-cart]').forEach(b => b.onclick = () => { renderDrawer(); openLayer($('#drawer')); });
    }

    function addToCart(id, q) {
      const p = find(id); if (!p || p.stock <= 0) return;
      const ok = Cart.set(id, Cart.qty(id) + q);
      if (!ok) toast('Stock maximum atteint pour cette figurine');
      renderDrawer(); openLayer($('#drawer'));
    }

    function renderDrawer() {
      const d = $('#drawer'); if (!d) return;
      const L = Cart.lines();
      $('.items', d).innerHTML = L.length ? L.map(l => `
        <div class="line">
          <div class="th">${thumb(l.p)}</div>
          <div><b>${esc(l.p.name)}</b><div class="meta">${money(l.p.price)}</div>
            <div class="qty"><button data-dq="${esc(l.id)}" data-v="-1" aria-label="Moins">−</button><span>${l.q}</span><button data-dq="${esc(l.id)}" data-v="1" aria-label="Plus">+</button></div></div>
          <div class="end"><b>${money(l.q * l.p.price)}</b><button class="rm" data-rm="${esc(l.id)}">Retirer</button></div>
        </div>`).join('')
        : `<div class="empty-cart"><p>Votre panier est vide.</p><button class="btn btn-ghost" data-close>Découvrir la collection</button></div>`;
      const sub = Cart.subtotal();
      $('[data-subtotal]', d).textContent = money(sub);
      const ff = S.shipping.freeFrom;
      $('[data-free]', d).textContent = ff > 0 ? (sub >= ff ? 'Livraison offerte !' : `Plus que ${money(ff - sub)} pour la livraison offerte`) : 'Livraison calculée à l\'étape suivante';
      $('.go', d).classList.toggle('disabled', !L.length);
    }
    const drawer = $('#drawer');
    if (drawer) drawer.onclick = e => {
      const q = e.target.closest('[data-dq]');
      if (q) { const id = q.dataset.dq; if (!Cart.set(id, Cart.qty(id) + +q.dataset.v)) toast('Stock maximum atteint'); renderDrawer(); }
      const r = e.target.closest('[data-rm]');
      if (r) { Cart.set(r.dataset.rm, 0); renderDrawer(); }
      if (e.target.closest('[data-close]')) closeAll();
    };

    // ----- page d'accueil -----
    const grid = $('#grid');
    if (!grid) return;

    let cat = 'Tout', sort = 'new';
    const cats = ['Tout', ...new Set(S.products.map(p => p.category).filter(Boolean))];
    $('#chips').innerHTML = cats.map(c => `<button class="chip${c === cat ? ' on' : ''}" data-cat="${esc(c)}">${esc(c)}</button>`).join('');
    $('#chips').onclick = e => {
      const b = e.target.closest('.chip'); if (!b) return;
      cat = b.dataset.cat; $$('.chip').forEach(x => x.classList.toggle('on', x === b)); render();
    };
    $('#sort').onchange = e => { sort = e.target.value; render(); };

    function badge(p) {
      if (p.stock <= 0) return '<span class="badge out">Sold out</span>';
      if (p.stock <= 2) return `<span class="badge low">Plus que ${p.stock}</span>`;
      if (p.isNew) return '<span class="badge new">Nouveau</span>';
      return '';
    }
    function render() {
      let list = S.products.filter(p => cat === 'Tout' || p.category === cat);
      if (sort === 'asc') list = [...list].sort((a, b) => a.price - b.price);
      if (sort === 'desc') list = [...list].sort((a, b) => b.price - a.price);
      list = [...list].sort((a, b) => (a.stock <= 0) - (b.stock <= 0));
      grid.innerHTML = list.map(p => `
        <article class="card${p.stock <= 0 ? ' soldout' : ''}" data-id="${esc(p.id)}">
          <div class="media">${thumb(p)}${badge(p)}</div>
          <div class="body"><span class="cat">${esc(p.category)}</span><h3>${esc(p.name)}</h3>
            <span class="meta">${esc([p.brand, p.scale, p.height].filter(Boolean).join(' · '))}</span>
            <div class="row"><span class="price">${money(p.price)}</span>
              <button class="add" data-add="${esc(p.id)}" ${p.stock <= 0 ? 'disabled' : ''} aria-label="Ajouter au panier">+</button></div></div>
        </article>`).join('') || (S.products.length ? '<p class="empty">Aucune figurine dans cette catégorie pour le moment.</p>' : '<p class="empty">Les premières figurines arrivent très bientôt.</p>');
    }
    grid.onclick = e => {
      const a = e.target.closest('[data-add]');
      if (a) { addToCart(a.dataset.add, 1); return; }
      const c = e.target.closest('.card'); if (c) openProduct(c.dataset.id);
    };
    render();

    // mise en avant
    const f = S.products.find(p => p.featured && p.stock > 0) || S.products.find(p => p.stock > 0) || S.products[0];
    if (f) {
      $('#hero-art').innerHTML = `<div class="frame">${thumb(f)}</div><div class="stamp">Expédié<br>sous 48 h</div>
        <button class="tag" data-id="${esc(f.id)}"><small>À la une</small><b>${esc(f.name)}</b><span>${money(f.price)}</span></button>`;
      $('#hero-art').onclick = e => { const t = e.target.closest('[data-id]'); if (t) openProduct(t.dataset.id); };
    } else {
      $('#hero-art').innerHTML = `<div class="frame"><div class="ph"><span>${esc((S.name || '?').trim().charAt(0))}</span></div></div><div class="stamp">Nouveautés<br>bientôt</div>`;
    }
    $$('[data-count-products]').forEach(e => e.textContent = S.products.filter(p => p.stock > 0).length);

    // cartes livraison
    const sh = S.shipping, cards = [];
    if (sh.mondialRelay && sh.mondialRelay.enabled !== false) cards.push(`<div class="ship-card"><div class="top"><span class="carrier">Mondial Relay</span><span class="ico mr">MR</span></div>
      <span class="p">${money(sh.mondialRelay.price)}</span><ul><li>Retrait en Point Relais ou Locker près de chez vous</li><li>${esc(sh.mondialRelay.delay)}</li><li>Suivi par e-mail et SMS</li></ul></div>`);
    if (sh.chronopost && sh.chronopost.enabled !== false) cards.push(`<div class="ship-card"><div class="top"><span class="carrier">Chronopost</span><span class="ico ch">CHR</span></div>
      <span class="p">${money(sh.chronopost.price)}</span><ul><li>Livraison à domicile, remise en main propre</li><li>${esc(sh.chronopost.delay)}</li><li>Suivi en temps réel</li></ul></div>`);
    $('#ship-cards').innerHTML = cards.join('');
    if (sh.freeFrom > 0) $('#free-note').textContent = `Livraison offerte dès ${money(sh.freeFrom)} d'achat.`;

    function openProduct(id) {
      const p = find(id); if (!p) return;
      const m = $('#modal'), imgs = p.images || [];
      const specs = [['Marque', p.brand], ['Échelle', p.scale], ['Hauteur', p.height], ['État', p.condition],
        ['Stock', p.stock > 0 ? p.stock + ' disponible' + (p.stock > 1 ? 's' : '') : 'Sold out']].filter(x => x[1]);
      m.innerHTML = `<button class="x" data-close aria-label="Fermer">×</button>
        <div class="m-media"><div class="m-main">${thumb(p)}</div>
          ${imgs.length > 1 ? `<div class="m-thumbs">${imgs.map((s, i) => `<img src="${esc(s)}" data-src="${esc(s)}" class="${i ? '' : 'on'}" alt="">`).join('')}</div>` : ''}</div>
        <div class="m-body"><span class="cat">${esc(p.category)}</span><h2>${esc(p.name)}</h2>
          <div class="price big">${money(p.price)}</div>
          <p>${esc(p.description)}</p>
          <dl class="specs">${specs.map(x => `<div><dt>${x[0]}</dt><dd>${esc(x[1])}</dd></div>`).join('')}</dl>
          <div class="buy"><div class="qty"><button data-q="-1" aria-label="Moins">−</button><span id="mq">1</span><button data-q="1" aria-label="Plus">+</button></div>
            <button class="btn btn-red" id="madd" ${p.stock <= 0 ? 'disabled' : ''}>${p.stock > 0 ? 'Ajouter au panier' : 'Sold out'}</button></div>
          <p class="small">Paiement sécurisé : ${esc(payShort)} · Expédition Mondial Relay ou Chronopost</p></div>`;
      let q = 1;
      m.onclick = e => {
        const b = e.target.closest('[data-q]');
        if (b) { q = Math.max(1, Math.min(p.stock || 1, q + +b.dataset.q)); $('#mq').textContent = q; }
        const t = e.target.closest('[data-src]');
        if (t) { $('.m-main', m).innerHTML = `<img src="${esc(t.dataset.src)}" alt="">`; $$('.m-thumbs img', m).forEach(i => i.classList.toggle('on', i === t)); }
        if (e.target.closest('[data-close]')) closeAll();
        if (e.target.id === 'madd') { closeAll(); addToCart(p.id, q); }
      };
      openLayer(m);
    }
  }
})();
