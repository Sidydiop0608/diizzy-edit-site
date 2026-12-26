/* Diizzy Edit — espace admin relié au serveur du site.
   Connexion = fichier de clé privée (gardé en mémoire, jamais envoyé). Chaque requête est signée. */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const DEFAULT_MSG = 'Bonjour {nom} 👋\n\nMerci pour ton achat de Diizzy Edit (licence à vie) !\n\n🔑 Ton code d’activation : {cle}\n\nPour l’activer : ouvre Photoshop → Fenêtre → Extensions (héritées) → Diizzy Edit, colle le code puis clique sur « Activer » (avec Internet).\n\nBesoin d’aide ? Réponds simplement à ce message.\n— Diizzy Studio';

  const ESSAI_MSG = 'Salut 👋\n\nVoici ton accès gratuit pour tester Diizzy Edit, mon plugin de retouche pour Photoshop (valable jusqu’au {fin}).\n\n👉 Télécharge le plugin et suis les étapes ici :\n{lien}\n\n🔑 Ton code d’activation : {cle}\n\nDis-moi ensuite ce qui marche bien, ce qui bug et ce que tu changerais 🙏\n— Diizzy Studio';
  let seed = null, sales = [], demandes = [], promos = [], config = { prix: 15200, msg: '' }, visits = null, reqFilter = 'attente', last = null;

  // ---------------------------------------------------------------- utilitaires
  const fmt = (n) => new Intl.NumberFormat('fr-FR').format(Math.round(n || 0)) + ' F';
  const num = (n) => new Intl.NumberFormat('fr-FR').format(n || 0);
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  const dateFr = (iso) => { const [y, m, d] = String(iso).slice(0, 10).split('-'); return d ? `${+d} ${MOIS[+m - 1]} ${y}` : iso; };
  const dateHeure = (iso) => { const d = new Date(iso); return isNaN(d) ? '' : d.toLocaleString('fr-FR', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); };
  const initials = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const msgTpl = () => (config.msg && config.msg.trim()) || DEFAULT_MSG;
  function waNumber(t) { let d = String(t || '').replace(/\D/g, ''); if (d.startsWith('00')) d = d.slice(2); if (d.length === 9 && /^[37]/.test(d)) d = '221' + d; return d; }
  const message = (s) => (s.expire ? ESSAI_MSG.replace(/\{fin\}/g, finFr(s.expire)).replace(/\{lien\}/g, lienEssai(s)) : msgTpl()).replace(/\{nom\}/g, s.nom).replace(/\{cle\}/g, s.court || s.cle).replace(/\{code\}/g, s.code === '*' ? 'le premier ordinateur où tu l’actives' : s.code);
  const lienEssai = (s) => location.origin + '/essai#' + (s.court || s.cle);
  const waLink = (s) => 'https://wa.me/' + waNumber(s.tel) + '?text=' + encodeURIComponent(message(s));
  let regionNames = null; try { regionNames = new Intl.DisplayNames(['fr'], { type: 'region' }); } catch (e) { /* ancien navigateur */ }
  const flag = (cc) => /^[A-Z]{2}$/.test(cc) && cc !== 'XX' ? String.fromCodePoint(...[...cc].map((c) => 127397 + c.charCodeAt(0))) : '🌍';
  const country = (cc) => { if (cc === 'XX') return 'Inconnu'; try { return regionNames ? regionNames.of(cc) : cc; } catch (e) { return cc; } };
  async function copy(t, what) {
    try { await navigator.clipboard.writeText(t); toast(what + ' copié ✓'); }
    catch (e) { const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); toast(what + ' copié ✓'); } catch (e2) { toast('Copie impossible'); } ta.remove(); }
  }
  let tt; function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('show'); clearTimeout(tt); tt = setTimeout(() => el.classList.remove('show'), 2600); }
  function download(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); }

  // ---------------------------------------------------------------- serveur (requêtes signées)
  async function api(method, path, body) {
    const text = body === undefined ? '' : JSON.stringify(body);
    const auth = await DZLicence.authHeader(seed, method, path, text);
    let r;
    try { r = await fetch(path, { method, headers: { Authorization: auth, 'Content-Type': 'application/json' }, body: text || undefined, cache: 'no-store' }); }
    catch (e) { throw new Error('Connexion au serveur impossible. Vérifie ton Internet.'); }
    let j = null; try { j = await r.json(); } catch (e) { /* vide */ }
    if (!r.ok || !j || !j.ok) throw new Error((j && j.erreur) || ('Erreur du serveur (' + r.status + ').'));
    return j;
  }

  // ---------------------------------------------------------------- connexion
  $('#keyFile').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    const err = $('#lockErr'), btn = $('#lockBtn'); err.textContent = '';
    btn.classList.add('loading'); btn.firstChild.textContent = 'Connexion…';
    try {
      try { seed = await DZLicence.loadSeed(await f.text()); } catch (x) { throw new Error('Ce fichier n’est pas la clé privée Diizzy Studio (choisis cle_privee_diizzy.key).'); }
      await api('GET', '/api/admin/ping');
      $('#lock').hidden = true; $('#app').hidden = false;
      go(location.hash.slice(1) || 'dash');
      await loadAll();
      migrateLocal();
      setInterval(() => { if (!document.hidden) refreshData(true); }, 60000);
    } catch (x) {
      seed = null; err.textContent = x.message;
      const c = $('.lock-card'); c.classList.remove('shake'); void c.offsetWidth; c.classList.add('shake');
    }
    btn.classList.remove('loading'); btn.firstChild.textContent = 'Choisir mon fichier de clé';
  };
  const logout = () => { seed = null; location.hash = ''; location.reload(); };
  $('#logout').onclick = logout; $('#logout2').onclick = logout;

  // Ventes créées avant la mise en place du serveur (gardées dans ce navigateur) → envoyées au serveur
  async function migrateLocal() {
    let local = null; try { local = JSON.parse(localStorage.getItem('dz_admin_sales') || 'null'); } catch (e) { return; }
    if (!Array.isArray(local) || !local.length) return;
    try {
      const r = await api('POST', '/api/admin/import', { ventes: local });
      try { localStorage.removeItem('dz_admin_sales'); } catch (e) { /* rien */ }
      if (r.importees) { toast(r.importees + ' ancienne(s) vente(s) ajoutée(s) au serveur'); await refreshData(); }
    } catch (e) { /* on réessaiera à la prochaine connexion */ }
  }

  // ---------------------------------------------------------------- navigation
  const TITLES = { promo: 'Codes promo', gift: 'Offrir un essai', dash: 'Tableau de bord', req: 'Demandes de licence', visits: 'Visiteurs', new: 'Nouvelle licence', sales: 'Ventes & clients', check: 'Vérifier une clé', settings: 'Réglages' };
  function go(v) {
    if (v === 'more') { $('#sheet').hidden = false; return; }
    $('#sheet').hidden = true;
    if (!TITLES[v]) v = 'dash';
    $$('.view').forEach((s) => { s.hidden = s.id !== 'v-' + v; });
    $$('[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
    $('#viewTitle').textContent = TITLES[v];
    if (location.hash.slice(1) !== v) history.replaceState(null, '', '#' + v);
    if (v === 'visits' && seed) loadVisits();
    if (v === 'gift') { giftHint(); renderTesters(); }
    window.scrollTo(0, 0);
  }
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-view],[data-go]'); if (b) { e.preventDefault(); go(b.dataset.view || b.dataset.go); } });
  $('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') $('#sheet').hidden = true; });
  $('#refresh').onclick = async () => { await loadAll(); toast('Données actualisées'); };

  // ---------------------------------------------------------------- chargement
  async function refreshData(silent) {
    try {
      const before = demandes.filter((d) => d.statut === 'attente').length;
      const r = await api('GET', '/api/admin/donnees');
      sales = r.ventes || []; demandes = r.demandes || []; promos = r.promos || []; config = Object.assign({ prix: 15200, msg: '' }, r.config || {});
      fillSettings(); renderSales(); renderReq(); renderPromos();
      const after = demandes.filter((d) => d.statut === 'attente').length;
      if (silent && after > before) toast('🔔 Nouvelle demande de licence !');
    } catch (e) { if (!silent) toast(e.message); }
  }
  async function loadVisits() {
    try { visits = await api('GET', '/api/admin/visites?jours=' + ($('#vRange').value || 30)); renderVisits(); }
    catch (e) { $('#vbars').innerHTML = $('#vbarsDash').innerHTML = `<p class="skel">${esc(e.message)}</p>`; }
  }
  async function loadAll() { await refreshData(); await loadVisits(); }
  $('#vRange').onchange = loadVisits; $('#vRefresh').onclick = loadVisits;

  // ---------------------------------------------------------------- visiteurs
  function vbars(el, jours) {
    const max = Math.max(1, ...jours.map((j) => j.visiteurs)), n = jours.length;
    const step = n > 45 ? 7 : n > 14 ? 3 : 1;
    el.innerHTML = jours.map((j, i) => {
      const lab = (n - 1 - i) % step === 0 ? +j.d.slice(8) + (i === 0 || j.d.endsWith('-01') ? ' ' + MOIS[+j.d.slice(5, 7) - 1] : '') : '';
      return `<div class="vbar${i === n - 1 ? ' today' : ''}" title="${dateFr(j.d)} : ${j.visiteurs} visiteur(s), ${j.vues} page(s) vue(s)"><b>${j.visiteurs}</b><i style="height:${(j.visiteurs / max) * 100}%;animation-delay:${i * 12}ms"></i><span>${lab}</span></div>`;
    }).join('');
  }
  const SRC = { '-': 'Accès direct / lien partagé', google: 'Google', 'facebook.com': 'Facebook', 'instagram.com': 'Instagram', whatsapp: 'WhatsApp', 'tiktok.com': 'TikTok', 'x.com': 'X (Twitter)' };
  function meters(el, rows, label, empty) {
    const tot = rows.reduce((s, r) => s + r[1], 0);
    el.innerHTML = rows.length ? rows.map(([k, n]) => `<div class="pm"><div class="pm-top"><span>${label(k)}</span><span>${num(n)} · ${Math.round(n / tot * 100)} %</span></div><div class="pm-bar"><i style="width:${n / tot * 100}%"></i></div></div>`).join('') : `<p class="muted small">${empty}</p>`;
  }
  function renderVisits() {
    const v = visits; if (!v) return;
    $('#kToday').textContent = num(v.aujourdhui); $('#kLive').textContent = v.enLigne ? `● ${v.enLigne} en ligne maintenant` : `${num(v.vuesAujourdhui)} pages vues`;
    $('#k30').textContent = num(v.periode); $('#kViews').textContent = num(v.vues) + ' pages vues';
    vbars($('#vbarsDash'), v.jours.slice(-30));
    meters($('#srcDash'), v.sources.slice(0, 5), (k) => esc(SRC[k] || k), 'Les sources apparaîtront avec les premières visites.');
    $('#vLive').textContent = num(v.enLigne); $('#vToday').textContent = num(v.aujourdhui); $('#vTodayViews').textContent = num(v.vuesAujourdhui) + ' pages vues';
    $('#v7').textContent = num(v.semaine); $('#vPer').textContent = num(v.jours.reduce((s, j) => s + j.visiteurs, 0)); $('#vViews').textContent = num(v.vues);
    const since = v.jours[0].d, nDem = demandes.filter((d) => String(d.cree).slice(0, 10) >= since).length, nVis = v.jours.reduce((s, j) => s + j.visiteurs, 0);
    $('#vConv').textContent = nVis ? (Math.round(nDem / nVis * 1000) / 10).toString().replace('.', ',') + ' %' : '–';
    vbars($('#vbars'), v.jours);
    meters($('#vSrc'), v.sources, (k) => esc(SRC[k] || k), 'Pas encore de données.');
    meters($('#vCountry'), v.pays, (k) => flag(k) + ' ' + esc(country(k)), 'Pas encore de données.');
    meters($('#vDev'), [['📱 Téléphone', v.appareils.mobile], ['💻 Ordinateur', v.appareils.ordinateur], ['Tablette', v.appareils.tablette]].filter((r) => r[1] > 0), (k) => k, 'Pas encore de données.');
    const PG = { '/': 'Accueil', '/index.html': 'Accueil', '/licence': 'Obtenir ma licence', '/licence.html': 'Obtenir ma licence' };
    meters($('#vPages'), v.pages, (k) => esc(PG[k] || k), 'Pas encore de données.');
  }

  // ---------------------------------------------------------------- demandes
  function renderReq() {
    const c = (s) => demandes.filter((d) => d.statut === s).length, att = c('attente');
    $('#cAtt').textContent = att; $('#cVal').textContent = c('validee'); $('#cRef').textContent = c('refusee');
    ['#badgeSide', '#badgeBottom'].forEach((s) => { $(s).hidden = !att; $(s).textContent = att; });
    $('#pendingAlert').hidden = !att;
    $('#pendingText').textContent = att + (att > 1 ? ' demandes de licence attendent ta validation' : ' demande de licence attend ta validation');
    document.title = (att ? `(${att}) ` : '') + 'Admin · Diizzy Edit';
    const list = demandes.filter((d) => !reqFilter || d.statut === reqFilter);
    const LAB = { attente: 'En attente', validee: 'Validée', refusee: 'Refusée' };
    $('#reqList').innerHTML = list.length ? list.map((d) => `
      <article class="req ${d.statut}" data-id="${esc(d.id)}">
        <div class="req-top"><span class="avatar">${esc(initials(d.nom))}</span><div><b>${esc(d.nom)}</b><div class="req-num">${esc(d.numero)} · ${dateHeure(d.cree)}</div></div><span class="st ${d.statut}">${LAB[d.statut] || d.statut}</span></div>
        <div class="req-grid">
          <span><small>WhatsApp</small><i>${esc(d.tel)}</i></span>
          <span><small>Code ordinateur</small><i class="mono">${d.code === '*' ? '1er PC qui active' : esc(d.code)}</i></span>
          <span><small>Paiement</small><i>${esc(d.pay)} · ${fmt(d.montant)}</i></span>
          ${d.paye ? `<span><small>Wave</small><i class="promo-tag">✓ Paiement confirmé par Wave</i></span>` : ''}
          ${d.promo ? `<span><small>Code promo</small><i class="mono promo-tag">🏷️ ${esc(d.promo)}</i></span>` : ''}
          <span><small>Référence</small><i class="mono">${esc(d.ref)}</i></span>
          ${d.email ? `<span><small>Email</small><i>${esc(d.email)}</i></span>` : ''}
          ${d.statut === 'refusee' ? `<span><small>Motif</small><i>${esc(d.motif)}</i></span>` : ''}
        </div>
        <div class="req-act">
          ${d.statut === 'attente' ? `<button class="btn btn-ok btn-sm" data-a="valider">✓ Valider et créer la licence</button><button class="btn btn-bad btn-sm" data-a="refuser">Refuser</button>` : ''}
          ${d.statut === 'validee' ? `<button class="btn btn-ghost btn-sm" data-a="copier">Copier la clé</button><a class="btn btn-wa btn-sm" href="${esc(waLink(d))}" target="_blank" rel="noopener">Envoyer la clé sur WhatsApp</a>` : ''}
          ${d.statut !== 'validee' ? `<a class="btn btn-ghost btn-sm" href="https://wa.me/${waNumber(d.tel)}" target="_blank" rel="noopener">Écrire au client</a>` : ''}
          ${d.statut !== 'refusee' ? `<button class="btn btn-ghost btn-sm" data-a="annuler">${d.statut === 'validee' ? 'Annuler la licence et supprimer' : 'Supprimer la demande'}</button>` : ''}
          ${d.statut === 'refusee' ? `<button class="icon-btn del" data-a="supprimer" title="Supprimer la demande"><svg viewBox="0 0 24 24"><path d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6zM19 4h-3.5l-1-1h-5l-1 1H5v2h14z"/></svg></button>` : ''}
        </div>
      </article>`).join('')
      : `<div class="card"><div class="empty"><svg viewBox="0 0 24 24"><path d="M19 3h-4.18A3 3 0 0 0 12 1a3 3 0 0 0-2.82 2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V5a2 2 0 0 0-2-2zm-7 0a1 1 0 1 1 0 2 1 1 0 0 1 0-2z"/></svg><p>${reqFilter === 'attente' ? 'Aucune demande en attente. Les nouvelles demandes arrivent ici automatiquement.' : 'Aucune demande.'}</p></div></div>`;
  }
  $$('.tab').forEach((t) => t.onclick = () => { reqFilter = t.dataset.f; $$('.tab').forEach((x) => x.classList.toggle('active', x === t)); renderReq(); });
  $('#reqList').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-a]'); if (!b) return;
    const card = b.closest('.req'), d = demandes.find((x) => x.id === card.dataset.id); if (!d) return;
    const a = b.dataset.a;
    if (a === 'copier') return copy(d.court || d.cle, 'Code');
    if (a === 'refuser') {
      if (card.querySelector('.req-refuse')) return;
      const box = document.createElement('div'); box.className = 'req-refuse';
      box.innerHTML = '<input class="input" maxlength="200" placeholder="Motif (ex. paiement introuvable)" value="Paiement introuvable."><button class="btn btn-bad btn-sm" data-a="refuser-ok">Confirmer le refus</button>';
      card.appendChild(box); box.querySelector('input').focus(); return;
    }
    if (a === 'annuler') {
      if (card.querySelector('.req-refuse')) return;
      const box = document.createElement('div'); box.className = 'req-refuse';
      box.innerHTML = '<span class="small">' + (d.statut === 'validee' ? 'La licence ' + esc(d.court || '') + ' ne pourra plus être activée ni téléchargée, et la vente sera retirée. ' : '') + 'Supprimer la demande ' + esc(d.numero) + ' ?</span><button class="btn btn-bad btn-sm" data-a="annuler-ok">Oui, supprimer</button>';
      card.appendChild(box); return;
    }
    if (a === 'annuler-ok') {
      b.disabled = true;
      try { await api('POST', '/api/admin/annuler-demande', { id: d.id }); demandes = demandes.filter((x) => x.id !== d.id); sales = sales.filter((v) => !d.cle || v.cle !== d.cle); renderReq(); renderSales(); toast('Demande ' + d.numero + ' supprimée'); }
      catch (z) { toast(z.message); b.disabled = false; }
      return;
    }
    b.disabled = true;
    try {
      if (a === 'valider') {
        b.textContent = 'Création de la licence…';
        const cle = await DZLicence.makeKey(seed, d.nom, d.tel || d.email, d.code, today());
        const r = await api('POST', '/api/admin/valider', { id: d.id, cle, montant: d.montant });
        Object.assign(d, r.demande);
        toast('Licence validée ✓ Le client la voit sur sa page.');
        await refreshData(); renderDashSales();
        window.open(waLink(d), '_blank', 'noopener');
      } else if (a === 'refuser-ok') {
        await api('POST', '/api/admin/refuser', { id: d.id, motif: card.querySelector('.req-refuse input').value });
        toast('Demande refusée'); await refreshData();
      } else if (a === 'supprimer') {
        if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.disabled = false; toast('Clique encore pour supprimer'); return; }
        await api('POST', '/api/admin/supprimer-demande', { id: d.id }); demandes = demandes.filter((x) => x.id !== d.id); renderReq();
      }
    } catch (x) { toast(x.message); b.disabled = false; if (a === 'valider') b.textContent = '✓ Valider et créer la licence'; }
  });

  // ---------------------------------------------------------------- nouvelle licence (manuelle)
  const isEssai = () => false;   // les essais se font dans l'onglet « Offrir un essai »
  // ---------------------------------------------------------------- codes promo
  const promoLink = (c) => location.origin + '/licence?promo=' + encodeURIComponent(c);
  const promoMsg = (p) => `Bonjour${p.note ? ' ' + p.note.split(/[ ,]/)[0] : ''} 👋\nMerci d’avoir testé Diizzy Edit ! Voici ton code promo : *${p.code}*\nAvec ce code, la licence à vie passe à *${fmt(p.prix)}* au lieu de ${fmt(config.prix)}.\nAchète ici (le code est déjà rempli) : ${promoLink(p.code)}`;
  function genCode() { const A = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'; let r = ''; const b = crypto.getRandomValues(new Uint8Array(5)); b.forEach((x) => { r += A[x % A.length]; }); return 'DZ-' + r; }
  $('#pGen').onclick = () => { const n = $('#pNote').value.trim().split(/[ ,]/)[0].toUpperCase().normalize('NFD').replace(/[^A-Z0-9]/g, '').slice(0, 10); $('#pCode').value = n ? 'TEST-' + n : genCode(); };
  $('#pCode').addEventListener('input', () => { $('#pCode').value = $('#pCode').value.toUpperCase().replace(/[^A-Z0-9-]/g, ''); });
  $('#promoForm').addEventListener('submit', async (e) => {
    e.preventDefault(); $('#pErr').textContent = '';
    if (!$('#pCode').value) $('#pGen').click();
    const b = $('#pBtn'); b.disabled = true;
    try {
      const r = await api('POST', '/api/admin/promo-creer', { code: $('#pCode').value, prix: +$('#pPrix').value, max: +$('#pMax').value, note: $('#pNote').value.trim(), fin: $('#pFin').value });
      promos.unshift(r.promo); renderPromos(); showPromo(r.promo);
      $('#pCode').value = ''; $('#pNote').value = ''; toast('Code ' + r.promo.code + ' créé ✓');
    } catch (z) { $('#pErr').textContent = z.message; }
    b.disabled = false;
  });
  function showPromo(p) {
    $('#pEmpty').hidden = true; $('#pBox').hidden = false;
    $('#pOutCode').textContent = p.code; $('#pOutLink').textContent = promoLink(p.code);
    $('#pWa').href = 'https://wa.me/?text=' + encodeURIComponent(promoMsg(p));
    $('#pCopy').onclick = () => copy(promoMsg(p), 'Message');
  }
  function renderPromos() {
    const el = $('#promoList'); if (!el) return;
    if (!promos.length) { el.innerHTML = '<div class="empty"><p>Aucun code pour l’instant. Crée le premier au-dessus.</p></div>'; return; }
    const etat = (p) => !p.actif ? ['refusee', 'Désactivé'] : (p.max > 0 && p.used >= p.max) ? ['validee', 'Utilisé'] : (p.fin && p.fin < today()) ? ['refusee', 'Expiré'] : ['attente', 'Actif'];
    el.innerHTML = `<table class="tbl"><thead><tr><th>Code</th><th>Pour</th><th>Prix</th><th>Utilisé</th><th>Par</th><th>État</th><th></th></tr></thead><tbody>${promos.map((p) => { const [c, l] = etat(p); return `
      <tr data-code="${esc(p.code)}"><td><b class="mono">${esc(p.code)}</b></td><td>${esc(p.note || '—')}</td><td>${fmt(p.prix)}</td>
      <td>${p.used || 0} / ${p.max > 0 ? p.max : '∞'}</td><td class="small">${(p.utilisations || []).map((u) => esc(u.nom) + ' (' + esc(u.numero) + ')').join(', ') || '—'}</td>
      <td><span class="st ${c}" style="margin:0">${l}</span></td>
      <td><div class="rowact"><button class="btn btn-ghost btn-sm" data-p="msg">Message</button><button class="btn btn-ghost btn-sm" data-p="toggle">${p.actif ? 'Désactiver' : 'Réactiver'}</button><button class="icon-btn del" data-p="del" title="Supprimer"><svg viewBox="0 0 24 24"><path d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6zM19 4h-3.5l-1-1h-5l-1 1H5v2h14z"/></svg></button></div></td></tr>`; }).join('')}</tbody></table>`;
  }
  $('#promoList').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-p]'); if (!b) return;
    const code = b.closest('tr').dataset.code, p = promos.find((x) => x.code === code); if (!p) return;
    if (b.dataset.p === 'msg') { showPromo(p); window.scrollTo(0, 0); return; }
    b.disabled = true;
    try {
      if (b.dataset.p === 'toggle') { const r = await api('POST', '/api/admin/promo-modifier', { code, actif: !p.actif }); Object.assign(p, r.promo); toast(p.actif ? 'Code réactivé' : 'Code désactivé'); }
      if (b.dataset.p === 'del') { if (!confirmDel(code)) { b.disabled = false; return; } await api('POST', '/api/admin/promo-supprimer', { code }); promos = promos.filter((x) => x.code !== code); toast('Code supprimé'); }
      renderPromos();
    } catch (z) { toast(z.message); b.disabled = false; }
  });
  function confirmDel(code) { return window.confirm('Supprimer le code ' + code + ' ?'); }

  function syncType() { /* rien : licences payantes uniquement ici */ }
  // fin d'essai précise à la minute (heure UTC) : créé lundi 15h, 2 jours → mercredi 15h
  const finEssai = (n) => new Date(Date.now() + Math.min(7, Math.max(1, +n || 2)) * 86400000).toISOString().slice(0, 16) + 'Z';
  const finDate = (e) => new Date(String(e).length === 10 ? e + 'T23:59:59' : e);
  const finFr = (e) => { const d = finDate(e); return isNaN(d) ? e : d.toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).replace(':', 'h'); };
  const fini = (e) => finDate(e) < new Date();
  const resteTxt = (e) => { const ms = finDate(e) - new Date(); if (ms <= 0) return 'Terminé'; const h = Math.ceil(ms / 3600000); return h <= 48 ? 'encore ' + h + ' h' : 'encore ' + Math.ceil(h / 24) + ' jours'; };

  // ---------------------------------------------------------------- offrir un essai (onglet dédié)
  const gDuree = () => (document.querySelector('input[name=gDuree]:checked') || {}).value || 2;
  function giftHint() { $('#gHint').textContent = 'L’essai s’arrêtera tout seul ' + finFr(finEssai(gDuree())) + '.'; }
  document.querySelectorAll('input[name=gDuree]').forEach((r) => r.addEventListener('change', giftHint));
  let lastGift = null;
  $('#giftForm').onsubmit = async (e) => {
    e.preventDefault();
    const err = $('#giftErr'); err.textContent = '';
    const n = sales.filter((x) => x.expire).length + 1;
    const nom = 'Testeur ' + n, tel = '', code = '*';
    const btn = $('#giftBtn'); btn.disabled = true; btn.textContent = 'Création…';
    try {
      const expire = finEssai(gDuree());
      const cle = await DZLicence.makeKey(seed, nom, tel, code, today(), expire);
      const r = await api('POST', '/api/admin/vente', { nom, tel, prix: 0, pay: 'Offert', note: 'Essai ' + gDuree() + ' j', cle });
      lastGift = r.vente; sales.unshift(lastGift); renderSales();
      $('#gEmpty').hidden = true; $('#gBox').hidden = false;
      $('#gFin').textContent = finFr(expire); $('#gCode').textContent = lastGift.court || cle; $('#gLink').textContent = lienEssai(lastGift); $('#gWa').href = waLink(lastGift);
      giftHint();
      toast('🎁 Essai créé');
    } catch (x) { err.textContent = x.message; }
    btn.disabled = false; btn.textContent = '🎁 Offrir l’essai';
  };
  $('#gCopy').onclick = () => lastGift && copy('Code d’activation : ' + (lastGift.court || lastGift.cle) + '\nTéléchargement : ' + lienEssai(lastGift), 'Code et lien');
  function renderTesters() {
    const t = sales.filter((x) => x.expire);
    $('#testers').innerHTML = t.length ? t.map((x) => `<div class="tester"><span class="avatar">${esc(initials(x.nom))}</span><div class="item-main"><b>${esc(x.nom)}</b><small>${x.active ? 'Activé ' + dateHeure(x.active.le) + ' sur l’ordinateur <span class="mono">' + esc(x.active.code) + '</span>' : 'Pas encore activé'} · fin ${finFr(x.expire)}</small></div><span class="left ${fini(x.expire) ? 'off' : 'on'}">${resteTxt(x.expire)}</span>${fini(x.expire) ? '' : `<a class="icon-btn" href="${esc(waLink(x))}" target="_blank" rel="noopener" title="Renvoyer la clé sur WhatsApp">${IC.wa}</a>`}</div>`).join('')
      : '<p class="muted small">Aucun testeur pour l’instant.</p>';
  }

  $('#fCode').addEventListener('input', (e) => { const r = e.target.value.toUpperCase().replace(/[^0-9A-F]/g, '').slice(0, 12); e.target.value = (r.match(/.{1,4}/g) || []).join('-'); });
  $('#newForm').onsubmit = async (e) => {
    e.preventDefault();
    const err = $('#newErr'); err.textContent = '';
    const nom = $('#fNom').value.trim(), code = $('#fCode').value.trim();
    if (!nom) { err.textContent = 'Indique le nom du client.'; return; }
    const essai = isEssai(), expire = essai ? finEssai() : undefined;
    if (essai && !code) { err.textContent = 'Pour un essai, indique le code ordinateur du testeur (sinon la clé marcherait sur tous les ordinateurs).'; return; }
    if (code && !/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/.test(code)) { err.textContent = 'Le code ordinateur doit ressembler à 7F3A-91C2-0B5E (ou laisse vide).'; return; }
    const tel = $('#fTel').value.trim(), email = $('#fEmail').value.trim();
    const btn = $('#genBtn'); btn.disabled = true; btn.textContent = 'Création…';
    try {
      const cle = await DZLicence.makeKey(seed, nom, tel || email, code || '*', today(), expire);
      const r = await api('POST', '/api/admin/vente', { nom, tel, email, prix: +$('#fPrix').value || 0, pay: $('#fPay').value, ref: $('#fRef').value.trim(), note: $('#fNote').value.trim(), cle });
      last = r.vente; sales.unshift(last); renderSales();
      $('#resEmpty').hidden = true; $('#resBox').hidden = false;
      $('#resKey').textContent = last.court || cle; $('#resMsg').textContent = message(last); $('#waBtn').href = waLink(last);
      $('#newForm').reset(); $('#fPrix').value = config.prix; syncType();
      if (window.innerWidth < 1080) $('#result').scrollIntoView({ behavior: 'smooth' });
    } catch (x) { err.textContent = x.message; }
    btn.disabled = false; syncType();
  };
  $('#copyKey').onclick = () => last && copy(last.court || last.cle, 'Code');
  $('#copyMsg').onclick = () => last && copy(message(last), 'Message');

  // ---------------------------------------------------------------- ventes
  function renderSales() { renderDashSales(); renderMonths(); renderRows(); renderTesters(); if (visits) renderVisits(); }
  function renderDashSales() {
    const all = sales, paid = sales.filter((x) => !x.expire), nTest = all.length - paid.length;
    { const sales = paid;
    const total = sales.reduce((s, x) => s + (+x.prix || 0), 0), ym = today().slice(0, 7);
    const mTot = sales.filter((x) => String(x.date).startsWith(ym)).reduce((s, x) => s + (+x.prix || 0), 0);
    $('#kSales').textContent = num(sales.length);
    $('#kSalesSub').textContent = (sales.length ? new Set(sales.map((x) => (x.tel || x.email || x.nom).toLowerCase())).size + ' clients' : 'aucune pour l’instant') + (nTest ? ' · ' + nTest + (nTest > 1 ? ' testeurs' : ' testeur') : '');
    $('#kRev').textContent = fmt(total); $('#kMonth').textContent = fmt(mTot) + ' ce mois-ci';
    const now = new Date(), months = [];
    for (let i = 5; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); months.push({ k: d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'), l: MOIS[d.getMonth()], n: 0, v: 0 }); }
    sales.forEach((x) => { const m = months.find((m) => String(x.date).startsWith(m.k)); if (m) { m.n++; m.v += +x.prix || 0; } });
    const max = Math.max(1, ...months.map((m) => m.n));
    $('#bars').innerHTML = months.map((m, i) => `<div class="bar" title="${m.n} licence(s) · ${fmt(m.v)}"><b>${m.n || ''}</b><i style="height:${(m.n / max) * 100}%;animation-delay:${i * 60}ms"></i><span>${m.l}</span></div>`).join('');
    }
    $('#recent').innerHTML = all.length ? all.slice(0, 5).map((x) => `<div class="item"><span class="avatar">${esc(initials(x.nom))}</span><div class="item-main"><b>${esc(x.nom)}</b><small>${dateFr(x.date)} · ${x.expire ? 'Essai gratuit' : esc(x.pay || '')}</small></div><span class="amount">${x.expire ? 'Testeur' : fmt(x.prix)}</span></div>`).join('')
      : '<div class="empty"><p>Aucune vente pour l’instant.</p></div>';
  }
  function renderMonths() {
    const sel = $('#fMonth'), cur = sel.value, ks = Array.from(new Set(sales.map((x) => String(x.date).slice(0, 7)))).sort().reverse();
    sel.innerHTML = '<option value="">Tous les mois</option>' + ks.map((k) => `<option value="${k}">${MOIS[+k.slice(5) - 1] || ''} ${k.slice(0, 4)}</option>`).join('');
    sel.value = ks.includes(cur) ? cur : '';
  }
  const IC = {
    copy: '<svg viewBox="0 0 24 24"><path d="M16 1H4a2 2 0 0 0-2 2v14h2V3h12zm3 4H8a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2zm0 16H8V7h11z"/></svg>',
    wa: '<svg viewBox="0 0 24 24"><path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5-1.3A10 10 0 1 0 12 2zm5.3 14.1c-.2.6-1.3 1.2-1.8 1.2-.5.1-1 .2-3.3-.7-2.8-1.1-4.5-3.9-4.7-4.1-.1-.2-1.1-1.5-1.1-2.9s.7-2 1-2.3c.2-.3.5-.3.7-.3h.5c.2 0 .4 0 .6.5l.8 2c.1.2.1.4 0 .5l-.3.5-.4.4c-.1.2-.3.3-.1.6.2.3.8 1.3 1.7 2.1 1.2 1 2.1 1.3 2.4 1.5.3.1.5.1.6-.1l.9-1c.2-.3.4-.2.6-.1l1.9.9c.3.1.5.2.5.3.1.2.1.7-.1 1.4z"/></svg>',
    del: '<svg viewBox="0 0 24 24"><path d="M6 19a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V7H6zM19 4h-3.5l-1-1h-5l-1 1H5v2h14z"/></svg>'
  };
  function renderRows() {
    const q = $('#q').value.trim().toLowerCase(), m = $('#fMonth').value;
    const list = sales.filter((x) => (!m || String(x.date).startsWith(m)) && (!q || [x.nom, x.tel, x.email, x.code, x.ref, x.note, x.pay].join(' ').toLowerCase().includes(q)));
    $('#rows').innerHTML = list.map((x) => `<tr data-id="${esc(x.id)}">
      <td class="c-date">${dateFr(x.date)}</td>
      <td class="c-nom"><b>${esc(x.nom)}</b>${x.note ? `<br><small class="muted">${esc(x.note)}</small>` : ''}</td>
      <td>${esc(x.tel || '')}${x.tel && x.email ? '<br>' : ''}<small class="muted">${esc(x.email || '')}</small></td>
      <td><span class="mono">${x.code === '*' ? '<span class="pill">1er PC</span>' : esc(x.code)}</span></td>
      <td class="amount">${fmt(x.prix)}</td>
      <td>${x.expire ? `<span class="pill ${fini(x.expire) ? 'fini' : 'essai'}">${fini(x.expire) ? 'Essai terminé' : 'Essai → ' + finFr(x.expire)}</span>` : `<span class="pill">${esc(x.pay || '—')}</span>`}${x.ref ? `<br><small class="muted">${esc(x.ref)}</small>` : ''}</td>
      <td class="c-act"><div class="rowact">
        <button class="icon-btn" data-act="copy" title="Copier la clé">${IC.copy}</button>
        <a class="icon-btn" href="${esc(waLink(x))}" target="_blank" rel="noopener" title="Renvoyer la clé sur WhatsApp">${IC.wa}</a>
        <button class="icon-btn del" data-act="del" title="Supprimer cette vente">${IC.del}</button>
      </div></td></tr>`).join('');
    $('#noRows').hidden = list.length > 0;
    $('#noRows').textContent = sales.length ? 'Aucun résultat.' : 'Aucune vente pour l’instant.';
  }
  $('#q').oninput = renderRows; $('#fMonth').onchange = renderRows;
  $('#rows').onclick = async (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const id = b.closest('tr').dataset.id, x = sales.find((s) => s.id === id); if (!x) return;
    if (b.dataset.act === 'copy') return copy(x.court || x.cle, 'Code');
    if (b.dataset.act === 'del') {
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.style.borderColor = 'var(--bad)'; b.style.color = 'var(--bad)'; toast('Clique encore pour supprimer (la clé du client reste valable)'); setTimeout(() => { b.dataset.sure = ''; b.style.cssText = ''; }, 3000); return; }
      try { await api('POST', '/api/admin/supprimer', { id }); sales = sales.filter((s) => s.id !== id); renderSales(); toast('Vente supprimée'); } catch (z) { toast(z.message); }
    }
  };

  // ---------------------------------------------------------------- CSV (Excel)
  const COLS = ['date', 'nom', 'contact', 'code_ordinateur', 'cle', 'telephone', 'email', 'montant', 'paiement', 'reference', 'note'];
  const csvCell = (v) => { v = String(v ?? ''); if (/^[=+\-@]/.test(v)) v = "'" + v; return /[;"\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  $('#expCsv').onclick = () => {
    const lines = [COLS.join(';')].concat(sales.slice().reverse().map((x) => [x.date, x.nom, x.tel || x.email, x.code === '*' ? '1er PC' : x.code, x.cle, x.tel, x.email, x.prix, x.pay, x.ref, x.note].map(csvCell).join(';')));
    download('diizzy_edit_ventes_' + today() + '.csv', '﻿' + lines.join('\r\n'), 'text/csv;charset=utf-8');
  };
  function parseCsv(text) {
    text = text.replace(/^﻿/, ''); const first = text.split('\n')[0], sep = (first.match(/;/g) || []).length >= (first.match(/,/g) || []).length ? ';' : ',';
    const rows = []; let row = [], cell = '', q = false;
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; }
      else if (c === '"') q = true; else if (c === sep) { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else if (c !== '\r') cell += c;
    }
    if (cell || row.length) { row.push(cell); rows.push(row); }
    return rows.filter((r) => r.some((c) => c.trim()));
  }
  $('#impCsv').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    const rows = parseCsv(await f.text()); if (!rows.length) return toast('Fichier vide');
    const head = rows.shift().map((h) => h.trim().toLowerCase()), col = (r, n) => { const i = head.indexOf(n); return i < 0 ? '' : (r[i] || '').trim().replace(/^'/, ''); };
    if (head.indexOf('cle') < 0) return toast('Ce fichier n’a pas de colonne « cle »');
    const ventes = rows.map((r) => { const contact = col(r, 'contact'); return { cle: col(r, 'cle').replace(/\s+/g, ''), date: col(r, 'date'), nom: col(r, 'nom'), tel: col(r, 'telephone') || (/@/.test(contact) ? '' : contact), email: col(r, 'email') || (/@/.test(contact) ? contact : ''), prix: col(r, 'montant') === '' ? config.prix : col(r, 'montant'), pay: col(r, 'paiement') || 'Wave', ref: col(r, 'reference'), note: col(r, 'note') }; });
    try { const r = await api('POST', '/api/admin/import', { ventes }); toast(r.importees + ' vente(s) importée(s)' + (r.refusees ? ' · ' + r.refusees + ' clé(s) refusée(s)' : '')); await refreshData(); }
    catch (x) { toast(x.message); }
  };

  // ---------------------------------------------------------------- vérifier
  $('#chkBtn').onclick = async () => {
    const out = $('#chkOut'), v = $('#chkIn').value.trim();
    if (!v) { out.innerHTML = ''; return; }
    const r = await DZLicence.checkKey(v);
    if (!r.ok) { out.innerHTML = `<div class="chk bad">✗ ${esc(r.msg)}</div>`; return; }
    const known = sales.find((s) => s.cle === v.replace(/\s+/g, ''));
    out.innerHTML = `<div class="chk good"><span class="ok">✓ Clé authentique Diizzy Studio</span>
      <span>Client : <b>${esc(r.nom)}</b></span>${r.contact ? `<span>Contact : <b>${esc(r.contact)}</b></span>` : ''}
      <span>Ordinateur : <b>${r.code === '*' ? 'le 1er ordinateur qui l’active' : esc(r.code)}</b></span>
      <span>Créée le : <b>${dateFr(r.date)}</b></span>${r.expire ? `<span>Type : <b>Essai gratuit jusqu’au ${finFr(r.expire)}${fini(r.expire) ? ' (terminé)' : ''}</b></span>` : '<span>Type : <b>Licence à vie</b></span>'}
      <span class="muted">${known ? 'Cette vente est dans ta liste.' : 'Cette clé n’est pas dans ta liste de ventes.'}</span></div>`;
  };

  // ---------------------------------------------------------------- réglages
  function syncTypeSafe() { try { syncType(); } catch (e) { /* formulaire pas prêt */ } }
  function fillSettings() { syncTypeSafe(); $('#sPrix').value = config.prix; $('#sMsg').value = msgTpl(); if (!$('#fPrix').value) $('#fPrix').value = config.prix; }
  $('#saveSet').onclick = async () => {
    let msg = $('#sMsg').value.trim() || DEFAULT_MSG; if (!msg.includes('{cle}')) msg += '\n\n{cle}';
    try { const r = await api('POST', '/api/admin/config', { prix: +$('#sPrix').value || 0, msg }); config = r.config; fillSettings(); renderRows(); const ok = $('#setOk'); ok.hidden = false; setTimeout(() => { ok.hidden = true; }, 2000); }
    catch (x) { toast(x.message); }
  };
  $('#backup').onclick = () => download('diizzy_edit_sauvegarde_' + today() + '.json', JSON.stringify({ app: 'diizzy-edit-admin', version: 2, date: today(), config, ventes: sales, demandes }, null, 2), 'application/json');
  $('#restore').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      const d = JSON.parse(await f.text()), ventes = d.ventes || d.sales;
      if (!Array.isArray(ventes)) throw new Error('Fichier de sauvegarde invalide');
      const r = await api('POST', '/api/admin/import', { ventes: ventes.map((s) => Object.assign({}, s, { pay: s.pay })) });
      toast(r.importees + ' vente(s) restaurée(s)'); await refreshData();
    } catch (x) { toast(x.message || 'Fichier de sauvegarde invalide'); }
  };

  document.addEventListener('visibilitychange', () => { if (!document.hidden && seed) refreshData(true); });
})();
