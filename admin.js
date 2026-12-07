/* Diizzy Edit — espace admin : licences, ventes, clients. Tout reste dans ce navigateur. */
(function () {
  'use strict';
  const $ = (s) => document.querySelector(s);
  const $$ = (s) => Array.from(document.querySelectorAll(s));
  const K = { pin: 'dz_admin_pin', sales: 'dz_admin_sales', set: 'dz_admin_settings', sess: 'dz_admin_ok' };
  const DEFAULT_MSG = 'Bonjour {nom} 👋\n\nMerci pour ton achat de Diizzy Edit (licence à vie) !\n\nVoici ta clé de licence :\n{cle}\n\nPour l’activer : ouvre Photoshop → Fenêtre → Extensions (héritées) → Diizzy Edit, colle la clé dans l’écran « Licence » puis clique sur « Activer ».\n\nBesoin d’aide ? Réponds simplement à ce message.\n— Diizzy Studio';

  // ---------------------------------------------------------------- stockage (sécurisé si indisponible)
  const mem = {};
  const store = {
    get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch (e) { return k in mem ? mem[k] : d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { mem[k] = v; } }
  };
  const sess = {
    get() { try { return sessionStorage.getItem(K.sess) === '1'; } catch (e) { return !!mem.sess; } },
    set(v) { try { v ? sessionStorage.setItem(K.sess, '1') : sessionStorage.removeItem(K.sess); } catch (e) { mem.sess = v; } }
  };
  let sales = store.get(K.sales, []);
  let settings = Object.assign({ prix: 15200, msg: DEFAULT_MSG }, store.get(K.set, {}));
  let seed = null;
  const saveSales = () => store.set(K.sales, sales);

  // ---------------------------------------------------------------- utilitaires
  const fmt = (n) => new Intl.NumberFormat('fr-FR').format(Math.round(n || 0)) + ' F';
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const today = () => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const MOIS = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'];
  const dateFr = (iso) => { const [y, m, d] = String(iso).split('-'); return d ? `${+d} ${MOIS[+m - 1]} ${y}` : iso; };
  const initials = (n) => String(n || '?').trim().split(/\s+/).slice(0, 2).map((w) => w[0]).join('').toUpperCase();
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
  async function sha256(t) { const b = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(t)); return Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, '0')).join(''); }
  function waNumber(t) {
    let d = String(t || '').replace(/\D/g, '');
    if (d.startsWith('00')) d = d.slice(2);
    if (d.length === 9 && /^[37]/.test(d)) d = '221' + d; // numéro sénégalais sans indicatif
    return d;
  }
  function message(s) { return settings.msg.replace(/\{nom\}/g, s.nom).replace(/\{cle\}/g, s.cle).replace(/\{code\}/g, s.code === '*' ? 'tous tes ordinateurs' : s.code); }
  function waLink(s) { const n = waNumber(s.tel); return 'https://wa.me/' + (n || '') + '?text=' + encodeURIComponent(message(s)); }
  async function copy(t, what) {
    try { await navigator.clipboard.writeText(t); toast(what + ' copié ✓'); }
    catch (e) { const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); try { document.execCommand('copy'); toast(what + ' copié ✓'); } catch (e2) { toast('Copie impossible'); } ta.remove(); }
  }
  let tt;
  function toast(t) { const el = $('#toast'); el.textContent = t; el.classList.add('show'); clearTimeout(tt); tt = setTimeout(() => el.classList.remove('show'), 2200); }
  function download(name, text, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type })); a.download = name; document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 500); }

  // ---------------------------------------------------------------- connexion
  async function initLock() {
    if (sess.get() && store.get(K.pin, null)) return openApp();
    const first = !store.get(K.pin, null);
    $('#lock').hidden = false;
    $('#lockTitle').textContent = first ? 'Crée ton code admin' : 'Espace admin';
    $('#lockText').textContent = first ? 'Première visite : choisis un code (4 caractères minimum). Il te sera demandé à chaque visite.' : 'Entre ton code admin.';
    $('#pin2').hidden = !first; $('#pin2').required = first;
    $('#lockBtn').textContent = first ? 'Créer et entrer' : 'Entrer';
    $('#pin').focus();
    $('#lockForm').onsubmit = async (e) => {
      e.preventDefault();
      const pin = $('#pin').value, err = $('#lockErr');
      if (pin.length < 4) { err.textContent = 'Le code doit faire au moins 4 caractères.'; return; }
      const h = await sha256('diizzy-admin|' + pin);
      if (first) {
        if (pin !== $('#pin2').value) { err.textContent = 'Les deux codes ne sont pas identiques.'; return; }
        store.set(K.pin, h);
      } else if (h !== store.get(K.pin, '')) {
        err.textContent = 'Code incorrect.'; const c = $('.lock-card'); c.classList.remove('shake'); void c.offsetWidth; c.classList.add('shake'); $('#pin').select(); return;
      }
      sess.set(true); $('#lock').hidden = true; openApp();
    };
  }
  function openApp() { $('#lock').hidden = true; $('#app').hidden = false; fillSettings(); render(); go(location.hash.slice(1) || 'dash'); }
  $('#logout').onclick = () => { sess.set(false); seed = null; location.hash = ''; location.reload(); };

  // ---------------------------------------------------------------- navigation
  const TITLES = { dash: 'Tableau de bord', new: 'Nouvelle licence', sales: 'Ventes & clients', check: 'Vérifier une clé', settings: 'Réglages' };
  function go(v) {
    if (!TITLES[v]) v = 'dash';
    $$('.view').forEach((s) => { s.hidden = s.id !== 'v-' + v; });
    $$('[data-view]').forEach((b) => b.classList.toggle('active', b.dataset.view === v));
    $('#viewTitle').textContent = TITLES[v];
    if (location.hash.slice(1) !== v) history.replaceState(null, '', '#' + v);
    if (v === 'new') { if (!seed) $('#newErr').textContent = 'Charge d’abord ta clé vendeur (Réglages → Clé vendeur).'; $('#fNom').focus(); }
    window.scrollTo(0, 0);
  }
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-view],[data-go]'); if (b) go(b.dataset.view || b.dataset.go); });

  // ---------------------------------------------------------------- clé vendeur
  function keyState() { const k = $('#keyState'); k.classList.toggle('on', !!seed); k.lastElementChild.textContent = seed ? 'Clé vendeur chargée' : 'Clé vendeur non chargée'; if (seed) $('#newErr').textContent = ''; }
  $('#keyFile').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    const err = $('#keyErr'); err.textContent = '';
    try { seed = await DZLicence.loadSeed(await f.text()); keyState(); toast('Clé vendeur chargée ✓'); }
    catch (x) { seed = null; keyState(); err.textContent = 'Ce fichier n’est pas la bonne clé privée Diizzy Studio (choisis cle_privee_diizzy.key).'; }
  };

  // ---------------------------------------------------------------- nouvelle licence
  $('#fCode').addEventListener('input', (e) => {
    const raw = e.target.value.toUpperCase().replace(/[^0-9A-F]/g, '').slice(0, 12);
    e.target.value = raw.match(/.{1,4}/g)?.join('-') || '';
  });
  let last = null;
  $('#newForm').onsubmit = async (e) => {
    e.preventDefault();
    const err = $('#newErr'); err.textContent = '';
    if (!seed) { err.textContent = 'Charge d’abord ta clé vendeur (Réglages → Clé vendeur).'; return; }
    const nom = $('#fNom').value.trim(), code = $('#fCode').value.trim();
    if (!nom) { err.textContent = 'Indique le nom du client.'; return; }
    if (code && !/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/.test(code)) { err.textContent = 'Le code ordinateur doit ressembler à 7F3A-91C2-0B5E (ou laisse vide).'; return; }
    const tel = $('#fTel').value.trim(), email = $('#fEmail').value.trim();
    const btn = $('#genBtn'); btn.disabled = true; btn.textContent = 'Création…';
    try {
      const date = today();
      const cle = await DZLicence.makeKey(seed, nom, tel || email, code || '*', date);
      const chk = await DZLicence.checkKey(cle);
      if (!chk.ok) throw new Error(chk.msg);
      last = { id: uid(), date, nom, tel, email, code: code || '*', prix: +$('#fPrix').value || 0, pay: $('#fPay').value, ref: $('#fRef').value.trim(), note: $('#fNote').value.trim(), cle };
      sales.unshift(last); saveSales(); render();
      $('#resEmpty').hidden = true; $('#resBox').hidden = false;
      $('#resKey').textContent = cle; $('#resMsg').textContent = message(last); $('#waBtn').href = waLink(last);
      $('#waBtn').title = tel ? 'Ouvre WhatsApp avec le message prêt' : 'Aucun numéro : WhatsApp te laissera choisir le contact';
      $('#newForm').reset(); $('#fPrix').value = settings.prix;
      if (window.innerWidth < 1080) $('#result').scrollIntoView({ behavior: 'smooth' });
    } catch (x) { err.textContent = 'Erreur pendant la création : ' + x.message; }
    btn.disabled = false; btn.textContent = 'Créer la licence';
  };
  $('#copyKey').onclick = () => last && copy(last.cle, 'Clé');
  $('#copyMsg').onclick = () => last && copy(message(last), 'Message');

  // ---------------------------------------------------------------- affichage
  function render() { renderDash(); renderMonths(); renderRows(); }
  function renderDash() {
    const total = sales.reduce((s, x) => s + (+x.prix || 0), 0);
    const ym = today().slice(0, 7);
    const month = sales.filter((x) => String(x.date).startsWith(ym));
    const mTot = month.reduce((s, x) => s + (+x.prix || 0), 0);
    const paid = sales.filter((x) => +x.prix > 0);
    $('#kSales').textContent = sales.length;
    $('#kSalesSub').textContent = sales.length ? (new Set(sales.map((x) => (x.tel || x.email || x.nom).toLowerCase())).size + ' clients') : 'aucune pour l’instant';
    $('#kRev').textContent = fmt(total);
    $('#kMonth').textContent = fmt(mTot);
    $('#kMonthSub').textContent = month.length + (month.length > 1 ? ' licences' : ' licence');
    $('#kAvg').textContent = fmt(paid.length ? paid.reduce((s, x) => s + +x.prix, 0) / paid.length : 0);
    // 6 derniers mois
    const now = new Date(), months = [];
    for (let i = 5; i >= 0; i--) { const d = new Date(now.getFullYear(), now.getMonth() - i, 1); months.push({ k: d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0'), l: MOIS[d.getMonth()], n: 0, v: 0 }); }
    sales.forEach((x) => { const m = months.find((m) => String(x.date).startsWith(m.k)); if (m) { m.n++; m.v += +x.prix || 0; } });
    const max = Math.max(1, ...months.map((m) => m.n));
    $('#bars').innerHTML = months.map((m, i) => `<div class="bar" title="${m.n} licence(s) · ${fmt(m.v)}"><b>${m.n || ''}</b><i style="height:${(m.n / max) * 100}%;animation-delay:${i * 60}ms"></i><span>${m.l}</span></div>`).join('');
    // moyens de paiement
    const mix = {}; sales.forEach((x) => { mix[x.pay || 'Autre'] = (mix[x.pay || 'Autre'] || 0) + 1; });
    const ent = Object.entries(mix).sort((a, b) => b[1] - a[1]);
    $('#payMix').innerHTML = ent.length ? ent.map(([k, n]) => `<div class="pm"><div class="pm-top"><span>${esc(k)}</span><span>${n} · ${Math.round(n / sales.length * 100)} %</span></div><div class="pm-bar"><i style="width:${n / sales.length * 100}%"></i></div></div>`).join('') : '<p class="muted">Les moyens de paiement apparaîtront ici.</p>';
    // dernières ventes
    $('#recent').innerHTML = sales.length ? sales.slice(0, 5).map((x) => `<div class="item"><span class="avatar">${esc(initials(x.nom))}</span><div class="item-main"><b>${esc(x.nom)}</b><small>${dateFr(x.date)} · ${esc(x.pay || '')}</small></div><span class="amount">${fmt(x.prix)}</span></div>`).join('')
      : '<div class="empty"><svg viewBox="0 0 24 24"><path d="M12.65 10A6 6 0 1 0 12.65 14H17v4h4v-4h2v-4zM7 14a2 2 0 1 1 0-4 2 2 0 0 1 0 4z"/></svg><p>Aucune vente pour l’instant.<br>Crée ta première licence !</p><button class="btn btn-amber btn-sm" data-go="new">Nouvelle licence</button></div>';
  }
  function renderMonths() {
    const sel = $('#fMonth'), cur = sel.value;
    const ks = Array.from(new Set(sales.map((x) => String(x.date).slice(0, 7)))).sort().reverse();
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
      <td><span class="mono">${x.code === '*' ? '<span class="pill">Tous</span>' : esc(x.code)}</span></td>
      <td class="amount">${fmt(x.prix)}</td>
      <td><span class="pill">${esc(x.pay || '—')}</span>${x.ref ? `<br><small class="muted">${esc(x.ref)}</small>` : ''}</td>
      <td class="c-act"><div class="rowact">
        <button class="icon-btn" data-act="copy" title="Copier la clé">${IC.copy}</button>
        <a class="icon-btn" href="${esc(waLink(x))}" target="_blank" rel="noopener" title="Renvoyer la clé sur WhatsApp">${IC.wa}</a>
        <button class="icon-btn del" data-act="del" title="Supprimer cette vente">${IC.del}</button>
      </div></td></tr>`).join('');
    $('#noRows').hidden = list.length > 0;
    $('#noRows').textContent = sales.length ? 'Aucun résultat.' : 'Aucune vente pour l’instant.';
  }
  $('#q').oninput = renderRows; $('#fMonth').onchange = renderRows;
  $('#rows').onclick = (e) => {
    const b = e.target.closest('[data-act]'); if (!b) return;
    const id = b.closest('tr').dataset.id, x = sales.find((s) => s.id === id); if (!x) return;
    if (b.dataset.act === 'copy') copy(x.cle, 'Clé');
    if (b.dataset.act === 'del') {
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.style.borderColor = 'var(--bad)'; b.style.color = 'var(--bad)'; toast('Clique encore pour supprimer (la clé du client reste valable)'); setTimeout(() => { b.dataset.sure = ''; b.style.cssText = ''; }, 3000); return; }
      sales = sales.filter((s) => s.id !== id); saveSales(); render(); toast('Vente supprimée');
    }
  };

  // ---------------------------------------------------------------- CSV (Excel)
  const COLS = ['date', 'nom', 'contact', 'code_ordinateur', 'cle', 'telephone', 'email', 'montant', 'paiement', 'reference', 'note'];
  const csvCell = (v) => { v = String(v ?? ''); return /[;"\n\r]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v; };
  $('#expCsv').onclick = () => {
    const lines = [COLS.join(';')].concat(sales.slice().reverse().map((x) => [x.date, x.nom, x.tel || x.email, x.code === '*' ? 'tous' : x.code, x.cle, x.tel, x.email, x.prix, x.pay, x.ref, x.note].map(csvCell).join(';')));
    download('diizzy_edit_ventes_' + today() + '.csv', '﻿' + lines.join('\r\n'), 'text/csv;charset=utf-8');
  };
  function parseCsv(text) {
    text = text.replace(/^﻿/, ''); const sep = (text.split('\n')[0].match(/;/g) || []).length >= (text.split('\n')[0].match(/,/g) || []).length ? ';' : ',';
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
    const head = rows.shift().map((h) => h.trim().toLowerCase()), col = (r, n) => { const i = head.indexOf(n); return i < 0 ? '' : (r[i] || '').trim(); };
    if (head.indexOf('cle') < 0) return toast('Ce fichier n’a pas de colonne « cle »');
    const known = new Set(sales.map((s) => s.cle)); let added = 0, bad = 0;
    for (const r of rows) {
      const cle = col(r, 'cle').replace(/\s+/g, ''); if (!cle || known.has(cle)) continue;
      const chk = await DZLicence.checkKey(cle); if (!chk.ok) { bad++; continue; }
      const contact = col(r, 'contact') || chk.contact;
      const tel = col(r, 'telephone') || (/@/.test(contact) ? '' : contact), email = col(r, 'email') || (/@/.test(contact) ? contact : '');
      const prix = col(r, 'montant');
      sales.push({ id: uid(), date: col(r, 'date') || chk.date, nom: col(r, 'nom') || chk.nom, tel, email, code: chk.code, prix: prix === '' ? settings.prix : +prix || 0, pay: col(r, 'paiement') || 'Wave', ref: col(r, 'reference'), note: col(r, 'note'), cle });
      known.add(cle); added++;
    }
    sales.sort((a, b) => String(b.date).localeCompare(String(a.date))); saveSales(); render();
    toast(added + ' vente(s) importée(s)' + (bad ? ' · ' + bad + ' clé(s) refusée(s)' : ''));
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
      <span>Ordinateur : <b>${r.code === '*' ? 'tous ses ordinateurs' : esc(r.code)}</b></span>
      <span>Créée le : <b>${dateFr(r.date)}</b></span>
      <span class="muted">${known ? 'Cette vente est dans ta liste.' : 'Cette clé n’est pas dans la liste de ce navigateur.'}</span></div>`;
  };

  // ---------------------------------------------------------------- réglages
  function fillSettings() { $('#sPrix').value = settings.prix; $('#sMsg').value = settings.msg; $('#fPrix').value = settings.prix; keyState(); }
  $('#saveSet').onclick = () => {
    settings.prix = +$('#sPrix').value || 0; settings.msg = $('#sMsg').value.trim() || DEFAULT_MSG;
    if (!settings.msg.includes('{cle}')) settings.msg += '\n\n{cle}';
    store.set(K.set, settings); fillSettings(); renderRows();
    const ok = $('#setOk'); ok.hidden = false; setTimeout(() => { ok.hidden = true; }, 2000);
  };
  $('#savePin').onclick = async () => {
    const p = $('#newPin').value; if (p.length < 4) return toast('4 caractères minimum');
    store.set(K.pin, await sha256('diizzy-admin|' + p)); $('#newPin').value = '';
    const ok = $('#pinOk'); ok.hidden = false; setTimeout(() => { ok.hidden = true; }, 2000);
  };
  $('#backup').onclick = () => download('diizzy_edit_sauvegarde_' + today() + '.json', JSON.stringify({ app: 'diizzy-edit-admin', version: 1, date: today(), settings, sales }, null, 2), 'application/json');
  $('#restore').onchange = async (e) => {
    const f = e.target.files[0]; e.target.value = ''; if (!f) return;
    try {
      const d = JSON.parse(await f.text()); if (!Array.isArray(d.sales)) throw 0;
      const known = new Set(sales.map((s) => s.cle)); let n = 0;
      d.sales.forEach((s) => { if (s && s.cle && !known.has(s.cle)) { sales.push(Object.assign({ id: uid() }, s)); known.add(s.cle); n++; } });
      if (d.settings) { settings = Object.assign(settings, d.settings); store.set(K.set, settings); }
      sales.sort((a, b) => String(b.date).localeCompare(String(a.date))); saveSales(); fillSettings(); render();
      toast(n + ' vente(s) restaurée(s)');
    } catch (x) { toast('Fichier de sauvegarde invalide'); }
  };

  initLock();
})();
