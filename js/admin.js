/* Admin : modifie data/shop.js et les photos directement sur GitHub */
(function () {
  'use strict';
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const money = n => new Intl.NumberFormat('fr-FR', { style: 'currency', currency: 'EUR' }).format(n || 0);
  const num = v => parseFloat(String(v).replace(',', '.').replace(/[^\d.-]/g, '')) || 0;
  const LS = 'vf-admin';

  let cfg = null; try { cfg = JSON.parse(localStorage.getItem(LS)); } catch (e) {}
  let data = null, sha = null, dirty = false, online = false, busy = false;
  const preview = {}; // chemin -> image locale (photo pas encore servie par le site)
  const img = src => preview[src] || src;

  // ---------- GitHub ----------
  async function gh(path, opt = {}) {
    const headers = { Authorization: 'Bearer ' + cfg.token, Accept: 'application/vnd.github+json' };
    if (opt.body) headers['Content-Type'] = 'application/json';
    const r = await fetch(`https://api.github.com/repos/${cfg.owner}/${cfg.repo}${path}`, Object.assign({}, opt, { headers, cache: 'no-store' }));
    if (!r.ok) { const e = new Error('GitHub ' + r.status); e.status = r.status; throw e; }
    return r.json();
  }
  const b64enc = str => { const b = new TextEncoder().encode(str); let s = ''; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode.apply(null, b.subarray(i, i + 0x8000)); return btoa(s); };
  const b64dec = b => new TextDecoder().decode(Uint8Array.from(atob(b.replace(/\s/g, '')), c => c.charCodeAt(0)));
  const parseShop = t => JSON.parse(t.slice(t.indexOf('{'), t.lastIndexOf('}') + 1));
  const serialize = () => 'window.SHOP = ' + JSON.stringify(data, null, 2) + ';\n';
  // auteur des modifications = adresse masquée de GitHub (jamais la vraie dans l'historique public)
  let who = null;
  async function whoAmI() {
    try {
      const r = await fetch('https://api.github.com/user', { headers: { Authorization: 'Bearer ' + cfg.token, Accept: 'application/vnd.github+json' }, cache: 'no-store' });
      if (!r.ok) return null;
      const u = await r.json();
      return { name: u.login, email: `${u.id}+${u.login}@users.noreply.github.com` };
    } catch (e) { return null; }
  }
  const putFile = (path, content, message, s) => gh('/contents/' + path, { method: 'PUT', body: JSON.stringify(Object.assign({ message, content, branch: cfg.branch }, s ? { sha: s } : {}, who ? { committer: who, author: who } : {})) });

  async function loadRemote() {
    const f = await gh('/contents/data/shop.js?ref=' + encodeURIComponent(cfg.branch));
    sha = f.sha; data = parseShop(b64dec(f.content));
  }

  // ---------- connexion ----------
  function guessRepo() {
    const h = location.hostname;
    if (!h.endsWith('.github.io')) return '';
    const seg = location.pathname.split('/').filter(Boolean)[0];
    return h.split('.')[0] + '/' + (seg && !seg.endsWith('.html') ? seg : h);
  }
  function showLogin(msg) {
    $('#app').hidden = true; $('#login').hidden = false;
    $('#repo').value = cfg && cfg.owner ? cfg.owner + '/' + cfg.repo : guessRepo();
    if (cfg && cfg.branch) $('#branch').value = cfg.branch;
    const e = $('#lerr'); e.hidden = !msg; e.textContent = msg || '';
  }
  async function connect(c) {
    cfg = c;
    $('#go').disabled = true; $('#go').textContent = 'Connexion…';
    try {
      await gh('');
      who = await whoAmI();
      await loadRemote();
      localStorage.setItem(LS, JSON.stringify(cfg));
      online = true; start();
    } catch (e) {
      showLogin(e.status === 401 ? 'Jeton invalide ou expiré.'
        : e.status === 404 ? 'Dépôt ou fichier data/shop.js introuvable (vérifie le nom du dépôt et les droits du jeton).'
        : 'Connexion impossible : ' + e.message);
    }
    $('#go').disabled = false; $('#go').textContent = 'Se connecter';
  }
  $('#go').onclick = () => {
    const [owner, repo] = $('#repo').value.trim().split('/');
    const token = $('#tok').value.trim() || (cfg && cfg.token);
    if (!token || !owner || !repo) return showLogin('Renseigne le jeton et le dépôt (compte/nom).');
    connect({ token, owner, repo, branch: $('#branch').value.trim() || 'main' });
  };
  $('#offline').onclick = () => {
    const s = document.createElement('script');
    s.src = 'data/shop.js?v=' + Date.now();
    s.onload = () => { data = JSON.parse(JSON.stringify(window.SHOP)); online = false; start(); };
    s.onerror = () => showLogin('Fichier data/shop.js introuvable.');
    document.head.appendChild(s);
  };
  $('#logout').onclick = () => {
    if (dirty && !confirm('Des modifications ne sont pas publiées. Se déconnecter quand même ?')) return;
    localStorage.removeItem(LS); cfg = null; dirty = false; location.reload();
  };

  // ---------- état ----------
  function setState(txt, cls) { const s = $('#state'); s.textContent = txt; s.className = cls || ''; }
  function markDirty() { dirty = true; setState('Modifications non publiées', 'dirty'); $('#side-name').textContent = data.name || 'Admin'; }
  window.addEventListener('beforeunload', e => { if (dirty) { e.preventDefault(); e.returnValue = ''; } });

  // ---------- démarrage ----------
  function start() {
    data.products = (data.products || []).map(p => Object.assign({ images: [] }, p));
    $('#login').hidden = true; $('#app').hidden = false;
    $('#offline-banner').hidden = online;
    $('#publish').textContent = online ? 'Publier' : 'Exporter';
    $('#side-name').textContent = data.name || 'Admin';
    $('[data-initial]').textContent = (data.name || 'A').trim().charAt(0).toUpperCase();
    setState('À jour');
    bindSettings(); renderList();
  }

  // onglets
  const TITLES = { annonces: 'Annonces', boutique: 'Boutique', livraison: 'Livraison', paiement: 'Paiement', legal: 'Infos légales' };
  $$('.tab').forEach(t => t.onclick = () => {
    $$('.tab').forEach(x => x.classList.toggle('on', x === t));
    $$('[data-panel]').forEach(p => p.hidden = p.dataset.panel !== t.dataset.tab);
    $('#tab-title').textContent = TITLES[t.dataset.tab];
  });

  // réglages liés à data-k
  const getK = k => k.split('.').reduce((o, x) => (o == null ? o : o[x]), data);
  function setK(k, v) {
    const ks = k.split('.'); let o = data;
    ks.slice(0, -1).forEach(x => { if (o[x] == null) o[x] = {}; o = o[x]; });
    o[ks[ks.length - 1]] = v;
  }
  function bindSettings() {
    $$('[data-k]').forEach(el => {
      const t = el.dataset.t, v = getK(el.dataset.k);
      if (t === 'bool') el.checked = v !== false; else el.value = v == null ? '' : v;
      el.oninput = el.onchange = () => { setK(el.dataset.k, t === 'bool' ? el.checked : t === 'num' ? num(el.value) : el.value); markDirty(); };
    });
  }

  // ---------- annonces ----------
  const find = id => data.products.find(p => p.id === id);
  function renderList() {
    const q = $('#q').value.trim().toLowerCase();
    const list = data.products.filter(p => !q || (p.name + ' ' + (p.category || '')).toLowerCase().includes(q));
    $('#count').textContent = data.products.length + ' annonce' + (data.products.length > 1 ? 's' : '');
    $('#list').innerHTML = list.map(p => `
      <div class="row-p" data-id="${esc(p.id)}">
        <div class="pt">${p.images[0] ? `<img src="${esc(img(p.images[0]))}" alt="">` : esc((p.name || '?').charAt(0))}</div>
        <div class="pn"><b>${esc(p.name || 'Sans titre')}</b><small>${esc(p.category || 'Sans catégorie')}${p.featured ? ' · À la une' : ''}${p.isNew ? ' · Nouveau' : ''}</small></div>
        <div class="pp">${money(p.price)}</div>
        <div class="ps"><button data-st="-1" aria-label="Stock moins">−</button><span class="${p.stock > 0 ? '' : 'zero'}">${p.stock > 0 ? p.stock + ' en stock' : 'Sold out'}</span><button data-st="1" aria-label="Stock plus">+</button></div>
        <div class="pa"><button class="ghost" data-edit>Modifier</button><button class="ghost danger" data-del>Supprimer</button></div>
      </div>`).join('') || '<p class="empty">Aucune annonce.</p>';
  }
  $('#q').oninput = renderList;
  $('#new').onclick = () => edit(null);
  $('#list').onclick = e => {
    const row = e.target.closest('.row-p'); if (!row) return;
    const p = find(row.dataset.id);
    const st = e.target.closest('[data-st]');
    if (st) { p.stock = Math.max(0, (parseInt(p.stock, 10) || 0) + +st.dataset.st); markDirty(); renderList(); }
    if (e.target.closest('[data-edit]')) edit(p.id);
    if (e.target.closest('[data-del]') && confirm(`Supprimer l'annonce « ${p.name} » ?`)) {
      data.products = data.products.filter(x => x !== p); markDirty(); renderList();
    }
  };

  // éditeur
  const ed = $('#ed'), ov = $('#overlay');
  function closeEd() { ed.classList.remove('on'); ov.classList.remove('on'); }
  ov.onclick = closeEd;
  document.addEventListener('keydown', e => { if (e.key === 'Escape') closeEd(); });

  function edit(id) {
    const isNew = !id;
    const p = isNew
      ? { id: 'p' + Date.now().toString(36), name: '', category: '', price: 0, stock: 1, brand: '', scale: '', height: '', condition: 'Neuve', description: '', featured: false, isNew: true, images: [] }
      : JSON.parse(JSON.stringify(find(id)));
    const cats = [...new Set(data.products.map(x => x.category).filter(Boolean))];
    ed.innerHTML = `
      <header><h3>${isNew ? 'Nouvelle annonce' : 'Modifier l\'annonce'}</h3><button class="x" data-x aria-label="Fermer">×</button></header>
      <div class="body">
        <div><label class="f">Photos (la première est la photo principale)</label><div class="photos" id="photos"></div></div>
        <div class="fields">
          <label class="f full">Nom de la figurine<input name="name" value="${esc(p.name)}"></label>
          <label class="f">Prix (€)<input name="price" inputmode="decimal" value="${esc(p.price)}"></label>
          <label class="f">Stock<input name="stock" type="number" min="0" value="${esc(p.stock)}"></label>
          <label class="f">Catégorie<input name="category" list="cats" value="${esc(p.category)}" placeholder="Anime, Mecha, Statue…"><datalist id="cats">${cats.map(c => `<option value="${esc(c)}">`).join('')}</datalist></label>
          <label class="f">État<input name="condition" value="${esc(p.condition)}" placeholder="Neuve, boîte scellée"></label>
          <label class="f">Marque / fabricant<input name="brand" value="${esc(p.brand)}"></label>
          <label class="f">Échelle<input name="scale" value="${esc(p.scale)}" placeholder="1/7"></label>
          <label class="f">Hauteur<input name="height" value="${esc(p.height)}" placeholder="24 cm"></label>
          <label class="f full">Description<textarea name="description">${esc(p.description)}</textarea></label>
        </div>
        <div class="checks">
          <label class="check"><input type="checkbox" name="featured" ${p.featured ? 'checked' : ''}> Mettre à la une (grande image d'accueil)</label>
          <label class="check"><input type="checkbox" name="isNew" ${p.isNew ? 'checked' : ''}> Badge « Nouveau »</label>
        </div>
        <div class="err" id="ederr" hidden></div>
      </div>
      <footer><button class="ghost" data-x>Annuler</button><button class="btn btn-red" id="edsave">${isNew ? 'Ajouter l\'annonce' : 'Enregistrer'}</button></footer>`;

    function renderPhotos() {
      $('#photos', ed).innerHTML = p.images.map((s, i) => `
        <div class="ph-item">${i === 0 ? '<span class="main-tag">Principale</span>' : ''}<img src="${esc(img(s))}" alt="">
          <div class="acts"><button data-mv="-1" data-i="${i}" aria-label="Avant">←</button><button data-rmimg="${i}" aria-label="Supprimer">✕</button><button data-mv="1" data-i="${i}" aria-label="Après">→</button></div></div>`).join('')
        + `<label class="ph-add">+ Ajouter des photos<input type="file" accept="image/*" multiple hidden id="files"></label>`;
      $('#files', ed).onchange = async e => {
        for (const f of e.target.files) { try { p.images.push(await shrink(f)); } catch (err) { alert('Image illisible : ' + f.name); } }
        renderPhotos();
      };
    }
    renderPhotos();

    ed.onclick = e => {
      if (e.target.closest('[data-x]')) return closeEd();
      const mv = e.target.closest('[data-mv]');
      if (mv) { const i = +mv.dataset.i, j = i + +mv.dataset.mv; if (j >= 0 && j < p.images.length) { [p.images[i], p.images[j]] = [p.images[j], p.images[i]]; renderPhotos(); } }
      const rm = e.target.closest('[data-rmimg]');
      if (rm) { p.images.splice(+rm.dataset.rmimg, 1); renderPhotos(); }
      if (e.target.id === 'edsave') {
        const val = n => ed.querySelector(`[name="${n}"]`);
        ['name', 'category', 'condition', 'brand', 'scale', 'height', 'description'].forEach(n => p[n] = val(n).value.trim());
        p.price = Math.round(num(val('price').value) * 100) / 100;
        p.stock = Math.max(0, parseInt(val('stock').value, 10) || 0);
        p.featured = val('featured').checked; p.isNew = val('isNew').checked;
        const err = $('#ederr', ed);
        if (!p.name || p.price <= 0) { err.hidden = false; err.textContent = 'Indique au moins un nom et un prix.'; return; }
        if (p.featured) data.products.forEach(x => { if (x.id !== p.id) x.featured = false; });
        if (isNew) data.products.unshift(p);
        else data.products[data.products.findIndex(x => x.id === p.id)] = p;
        markDirty(); renderList(); closeEd();
      }
    };
    ov.classList.add('on'); ed.classList.add('on');
    setTimeout(() => { const n = ed.querySelector('[name="name"]'); if (n) n.focus(); }, 320);
  }

  // photo redimensionnée (1600 px max, JPEG) pour un site rapide
  function shrink(file) {
    return new Promise((ok, ko) => {
      const u = URL.createObjectURL(file), im = new Image();
      im.onload = () => {
        const k = Math.min(1, 1600 / Math.max(im.width, im.height));
        const c = document.createElement('canvas');
        c.width = Math.round(im.width * k); c.height = Math.round(im.height * k);
        const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
        g.drawImage(im, 0, 0, c.width, c.height);
        URL.revokeObjectURL(u); ok(c.toDataURL('image/jpeg', 0.85));
      };
      im.onerror = () => { URL.revokeObjectURL(u); ko(); };
      im.src = u;
    });
  }

  // ---------- publication ----------
  $('#publish').onclick = async () => {
    if (busy) return;
    if (!online) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([serialize()], { type: 'text/javascript' }));
      a.download = 'shop.js'; a.click();
      dirty = false; setState('Exporté', 'ok'); return;
    }
    busy = true; $('#publish').disabled = true;
    try {
      let n = 0;
      for (const p of data.products) {
        for (let i = 0; i < p.images.length; i++) {
          const src = p.images[i];
          if (!src.startsWith('data:')) continue;
          setState('Envoi des photos… ' + (++n));
          const path = `images/${p.id}-${Date.now().toString(36)}-${i}.jpg`;
          const up = await putFile(path, src.split(',')[1], 'Photo : ' + p.name);
          // lien direct GitHub (figé sur ce commit) : visible tout de suite, sans attendre GitHub Pages
          const url = `https://raw.githubusercontent.com/${cfg.owner}/${cfg.repo}/${up.commit.sha}/${path}`;
          preview[url] = src; p.images[i] = url;
        }
      }
      setState('Publication…');
      const res = await putFile('data/shop.js', b64enc(serialize()), 'Mise à jour de la boutique', sha);
      sha = res.content.sha; dirty = false;
      setState('Publié ✓ — déjà visible sur le site', 'ok');
      renderList();
    } catch (e) {
      setState(e.status === 409 || e.status === 422 ? 'Le stock a changé entre-temps (une vente ?) : recharge la page puis refais ta modification.'
        : e.status === 401 || e.status === 403 ? 'Jeton refusé (expiré ou sans droit d\'écriture).'
        : 'Échec de la publication, réessaie.', 'dirty');
    }
    busy = false; $('#publish').disabled = false;
  };

  // ---------- lancement ----------
  if (cfg && cfg.token) connect(cfg); else showLogin();
})();
