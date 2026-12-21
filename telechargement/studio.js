/* Diizzy Edit · Studio
 * Fenêtre de retouche : réglages à gauche (les mêmes onglets que le panneau),
 * photos à droite. On importe plusieurs photos, on règle avec l'aperçu en direct,
 * puis « Confirmer » ouvre la photo retouchée dans Photoshop
 * (photo d'origine + calque « Diizzy Edit · Retouche »).
 * Chaque photo garde ses propres réglages ; « Réglages → toutes » les copie.
 */
(function () {
  const fs = require('fs'), path = require('path'), os = require('os');
  const TMP = path.join(os.tmpdir(), 'diizzy_studio');
  try { fs.mkdirSync(TMP, { recursive: true }); } catch (e) { /* rien */ }
  const RAW_EXT = ['cr2', 'cr3', 'crw', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'dng', 'raf', 'orf', 'rw2', 'pef', 'srw', 'x3f', 'iiq', '3fr', 'erf', 'kdc', 'mrw', 'mos', 'rwl'];
  const IS_RAW = new RegExp('\\.(' + RAW_EXT.join('|') + ')$', 'i');
  const EXT_OK = new RegExp('\\.(jpe?g|png|tiff?|' + RAW_EXT.join('|') + ')$', 'i');

  // ---- moteur : les demandes passent l'une après l'autre (import, aperçu, export)
  //      et attendent leur tour au lieu d'échouer si un calcul est en cours
  const engineFileDirect = engineFile;
  let engineQueue = Promise.resolve();
  window.engineFile = function (meta) {
    const job = engineQueue.then(async () => {
      for (let k = 0; ; k++) {
        try { return await engineFileDirect(meta); }
        catch (e) {
          if (k < 60 && /déjà en cours|en cours/i.test(String(e.message || e))) { await new Promise(r => setTimeout(r, 250)); continue; }
          throw e;
        }
      }
    });
    engineQueue = job.catch(() => {});
    return job;
  };

  const st = { sel: new Set(), clip: null, clipFrom: '', photos: [], cur: -1, seq: 0, running: false, again: false, timer: null, compare: false, busyOpen: false };
  window.STUDIO_STATE = st;

  const $ = (id) => document.getElementById(id);
  const vOrig = $('stOrig'), vRes = $('stRes'), hint = $('stHint'), badge = $('stBadge'), info = $('stInfo');

  // ------------------------------------------------------------ réglages par photo
  function snapshot() {
    return {
      values: JSON.parse(JSON.stringify(values)),
      hsl: JSON.parse(JSON.stringify(hslStore)),
      lut: typeof files.lut_texte === 'string' ? files.lut_texte : null,
      ref: typeof files.reference === 'string' ? files.reference : null,
      inten: Number(($('intensite') || {}).value || 85)
    };
  }
  function restore(s) {
    if (!s) return;
    Object.keys(values).forEach(m => { if (s.values[m]) Object.assign(values[m], JSON.parse(JSON.stringify(s.values[m]))); });
    Object.keys(hslStore).forEach(k => delete hslStore[k]);
    Object.assign(hslStore, JSON.parse(JSON.stringify(s.hsl || {})));
    if (s.lut) files.lut_texte = s.lut; else delete files.lut_texte;
    if (s.ref) files.reference = s.ref; else delete files.reference;
    const ir = $('intensite');
    if (ir && s.inten) { ir.value = s.inten; const v = ir.parentNode.querySelector('.v'); if (v) v.textContent = s.inten + ' %'; }
    syncUI();
    try { refreshHslSliders(); } catch (e) { /* rien */ }
  }
  function intensity() { return Math.max(0.1, Math.min(1, Number(($('intensite') || {}).value || 85) / 100)); }

  // ------------------------------------------------------------ import
  function readImage(src) {
    return new Promise((res, rej) => { const im = new Image(); im.onload = () => res(im); im.onerror = () => rej(new Error('lecture impossible')); im.src = src; });
  }
  function canvasJpeg(im, maxSide, q) {
    const k = Math.min(1, maxSide / Math.max(im.naturalWidth, im.naturalHeight));
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(im.naturalWidth * k)); c.height = Math.max(1, Math.round(im.naturalHeight * k));
    c.getContext('2d').drawImage(im, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', q);
  }
  function writeDataUrl(file, dataUrl) { fs.writeFileSync(file, Buffer.from(dataUrl.split(',')[1], 'base64')); }

  async function prepare(p, i) {
    p.src = p.path;
    if (IS_RAW.test(p.path)) {
      // RAW : Photoshop (Camera Raw) le développe avec les réglages de l'appareil ou
      // ceux déjà faits dans Lightroom / Camera Raw (fichier .xmp), puis on travaille sur ce TIFF
      const dir = path.join(TMP, 'raw'); fs.mkdirSync(dir, { recursive: true });
      const tif = path.join(dir, p.name.replace(/\.[^.]+$/, '') + '.tif');
      msg(`Développement RAW : ${p.name}… (Camera Raw)`);
      p.work = path.join(TMP, `photo_${Date.now()}_${i}.jpg`);
      p.fullJpg = path.join(dir, p.name.replace(/\.[^.]+$/, '') + '_pleine.jpg');
      const rr = (await jsxRetry(`eclatRawToTiff(${q(p.path)}, ${q(tif)}, ${q(p.work)}, ${q(p.fullJpg)})`)).split('|');
      p.ow = Number(rr[2]) || 0; p.oh = Number(rr[3]) || 0;
      jsx('eclatRestoreDialogs()').catch(() => {});
      p.src = tif;
    } else p.work = path.join(TMP, `photo_${Date.now()}_${i}.jpg`);
    // copie de travail (2000 px) : l'aperçu se calcule dessus, très vite
    if (IS_RAW.test(p.path) && fs.existsSync(p.work)) { /* déjà faite par Photoshop */ }
    else if (/\.tiff?$/i.test(p.src)) {
      // le navigateur ne lit pas le TIFF : le moteur fait la copie réduite
      await engineFile({ input: p.src, output: p.work, max_side: 2000, naturel: false, modules: [] });
    } else {
      const im = await readImage(fileUrl(p.src));
      p.ow = im.naturalWidth; p.oh = im.naturalHeight;
      writeDataUrl(p.work, canvasJpeg(im, 2000, 0.93));
    }
    const im2 = await readImage(fileUrl(p.work) + '?' + Date.now());
    p.thumb = canvasJpeg(im2, 220, 0.8);
    p.w = im2.naturalWidth; p.h = im2.naturalHeight;
  }

  async function importPhotos() {
    let list = [];
    try {
      const r = window.cep.fs.showOpenDialogEx(true, false, 'Importer des photos à retoucher', '', ['jpg', 'jpeg', 'png', 'tif', 'tiff'].concat(RAW_EXT));
      list = (r && r.data) ? r.data : [];
    } catch (e) { msg('Fenêtre d’import indisponible : ' + e.message, 'err'); return; }
    return addPaths(list);
  }
  let importing = Promise.resolve();
  function addPaths(list) { importing = importing.then(() => addPathsNow(list)).catch(() => {}); return importing; }
  async function addPathsNow(list) {
    list = list.filter(f => EXT_OK.test(f) && !st.photos.some(p => p.path === f));
    if (!list.length) return;
    if (!(await checkEngine()) && !(await ensureEngine(false))) { msg('Le moteur ne répond pas. Cliquez sur le voyant « Moteur » puis réessayez.', 'err'); return; }
    if (st.cur >= 0) st.photos[st.cur].settings = snapshot();
    const base = snapshot();
    const first = st.photos.length;
    list.forEach(f => st.photos.push({ path: f, name: path.basename(f), settings: JSON.parse(JSON.stringify(base)), state: 'prep' }));
    renderStrip();
    let fails = 0;
    const estOne = (p) => IS_RAW.test(p.path) ? ETA.get('import_raw', 7) : ETA.get('import_img', 1.5);
    const t0 = Date.now(); let done = 0, lbl = '';
    let total = st.photos.slice(first).reduce((s, p) => s + estOne(p), 0);
    const timer = setInterval(() => { if (lbl) ETA.show(lbl, (Date.now() - t0) / 1000, total); }, 500);
    try {
      for (let i = first; i < st.photos.length; i++) {
        const p = st.photos[i];
        lbl = `Import ${i - first + 1}/${list.length} : ${p.name} —`;
        p.state = 'load'; renderStrip();
        const t1 = Date.now();
        if (await prepareSafe(p, i)) { if (st.cur < 0) select(i); }
        else fails++;
        const sec = (Date.now() - t1) / 1000; done += sec;
        ETA.learn(IS_RAW.test(p.path) ? 'import_raw' : 'import_img', sec);
        total = done + st.photos.slice(i + 1).reduce((s, q) => s + estOne(q), 0);
        renderStrip();
      }
    } finally { clearInterval(timer); setProgress(null); }
    if (fails) msg(`${list.length - fails} photo(s) importée(s), ${fails} en erreur (cliquez sur la vignette rouge pour réessayer).`, 'err');
    else msg(`${list.length} photo(s) importée(s). Réglez à gauche, puis « Confirmer ».`, 'ok');
  }

  async function prepareSafe(p, i) {
    for (let k = 0; k < 2; k++) {
      try { await prepare(p, i); p.state = 'ok'; p.err = ''; return true; }
      catch (e) { p.err = String(e.message || e); await new Promise(r => setTimeout(r, 600)); }
    }
    p.state = 'err';
    msg(`${p.name} : ${p.err}`, 'err');
    return false;
  }

  // ------------------------------------------------------------ bande de vignettes
  function renderStrip() {
    const s = $('stStrip'); s.innerHTML = '';
    st.photos.forEach((p, i) => {
      const d = document.createElement('div');
      d.className = 'stTh' + (i === st.cur ? ' cur' : '') + (st.sel.has(p) ? ' sel' : '') + (p.opened ? ' done' : '') + (p.state === 'err' ? ' err' : '');
      d.title = p.name + (p.err ? ' — ' + p.err : '');
      if (p.thumb) { const im = document.createElement('img'); im.src = p.thumb; d.appendChild(im); }
      else { const t = document.createElement('span'); t.className = p.state === 'err' ? '' : 'stSpin'; t.textContent = p.state === 'err' ? '!' : ''; d.appendChild(t); }
      const x = document.createElement('button'); x.className = 'stRm'; x.textContent = '×'; x.title = 'Retirer cette photo';
      x.addEventListener('click', (ev) => { ev.stopPropagation(); removePhoto(i); });
      d.appendChild(x);
      if (p.opened) { const ok = document.createElement('i'); ok.textContent = '✓'; d.appendChild(ok); }
      d.addEventListener('click', async (ev) => {
        // Ctrl (ou Cmd) + clic : ajouter / retirer de la sélection ; Maj + clic : plage
        if (p.state === 'ok' && (ev.ctrlKey || ev.metaKey)) {
          if (!st.sel.size && st.cur >= 0) st.sel.add(st.photos[st.cur]);
          if (st.sel.has(p)) st.sel.delete(p); else st.sel.add(p);
          renderStrip(); selInfo(); return;
        }
        if (p.state === 'ok' && ev.shiftKey && st.cur >= 0) {
          const a = Math.min(st.cur, i), b = Math.max(st.cur, i);
          st.sel.clear(); for (let k = a; k <= b; k++) if (st.photos[k].state === 'ok') st.sel.add(st.photos[k]);
          renderStrip(); selInfo(); return;
        }
        if (p.state === 'ok') { if (st.sel.size) { st.sel.clear(); } select(i); renderStrip(); return; }
        if (p.state === 'err' && !busy) {          // nouvel essai
          p.state = 'load'; renderStrip();
          if (await prepareSafe(p, i)) { msg(p.name + ' importée.', 'ok'); select(i); }
          renderStrip();
        }
      });
      s.appendChild(d);
    });
    const n = st.photos.length;
    info.textContent = n ? `${st.cur + 1} / ${n} · ${st.cur >= 0 ? st.photos[st.cur].name : ''}` : '';
    hint.style.display = n ? 'none' : 'block';
  }
  function removePhoto(i) {
    if (st.cur >= 0 && st.cur < st.photos.length) st.photos[st.cur].settings = snapshot();
    st.sel.delete(st.photos[i]);
    st.photos.splice(i, 1);
    if (!st.photos.length) { st.cur = -1; vOrig.removeAttribute('src'); vRes.removeAttribute('src'); clearDetail(); renderStrip(); liveHint(); return; }
    const n = Math.min(i, st.photos.length - 1);
    st.cur = -1; select(n);
  }
  function select(i) {
    if (st.cur === i) return;
    if (st.cur >= 0 && st.photos[st.cur]) st.photos[st.cur].settings = snapshot();
    st.cur = i;
    const p = st.photos[i];
    restore(p.settings);
    vRes.removeAttribute('src'); vRes.style.opacity = 0;
    clearDetail();
    if (st.cropping) cropCancel();
    vOrig.onload = () => { view.fit(); fullImage(p).catch(() => {}); };   // pleine résolution préchargée pour le zoom
    vOrig.src = fileUrl(p.work) + '?' + Date.now();
    wrap.style.width = p.w + 'px'; wrap.style.height = p.h + 'px';
    vOrig.style.width = p.w + 'px'; vOrig.style.height = p.h + 'px';
    vRes.style.width = p.w + 'px'; vRes.style.height = p.h + 'px';
    applyClip();
    renderStrip();
    schedulePreview(0);
  }

  // ------------------------------------------------------------ aperçu (remplace celui du panneau)
  window.schedulePreview = function (delay) {
    clearTimeout(st.timer);
    if (delay === undefined) delay = pv.dragging ? 60 : 200;
    st.timer = setTimeout(studioPreview, delay);
  };
  function activeMods() {
    return MODULE_DEFS.map(m => m.id).filter(id => moduleIsActive(id)).map(id => ({ name: id, params: paramsPreview(id) }));
  }
  // Aperçu en 2 temps : une version rapide (700 px) s'affiche presque tout de suite,
  // puis la version nette (1400 px) la remplace dès qu'on arrête de bouger.
  // Le moteur garde en mémoire le résultat de chaque module : régler la couleur
  // ou le rendu ne recalcule pas toute la peau.
  function showRes(out, p, seq) {
    return new Promise((res) => {
      const im = new Image();
      im.onload = () => {
        if (seq === st.seq && st.cur >= 0 && st.photos[st.cur] === p) {
          vRes.src = im.src; vRes.style.opacity = st.compare ? 0 : intensity(); liveHint();
        }
        res();
      };
      im.onerror = () => res();
      im.src = fileUrl(out) + '?' + Date.now();
    });
  }
  async function studioPreview() {
    if (st.cur < 0) return;
    if (st.running) { st.again = true; return; }
    const p = st.photos[st.cur];
    if (!p || p.state !== 'ok') return;
    const mods = activeMods();
    if (!mods.length) { vRes.style.opacity = 0; clearDetail(); badge.textContent = ''; liveHint(); return; }
    if (licOk === false) { badge.textContent = 'Activez votre licence pour voir l’aperçu.'; return; }
    st.running = true;
    const seq = ++st.seq;
    const ref = mods.some(m => m.name === 'couleur') && typeof files.reference === 'string' ? files.reference : null;
    try {
      // 1) rapide
      badge.textContent = 'Calcul…';
      const outA = path.join(TMP, `apercu_${seq % 6}_a.jpg`);
      const mA = { input: p.work, output: outA, naturel: false, max_side: 700, modules: mods };
      if (ref) mA.reference = ref;
      await engineFile(mA);
      if (seq !== st.seq) return;
      await showRes(outA, p, seq);
      if (pv.dragging || st.again) return;
      // 2) net
      await new Promise(r => setTimeout(r, 120));
      if (seq !== st.seq || pv.dragging || st.again) return;
      const outB = path.join(TMP, `apercu_${seq % 6}_b.jpg`);
      const mB = { input: p.work, output: outB, naturel: false, max_side: 1400, modules: mods };
      if (ref) mB.reference = ref;
      await engineFile(mB);
      if (seq !== st.seq) return;
      await showRes(outB, p, seq);
      badge.textContent = '';
      if (!st.again) scheduleDetail(200);
    } catch (e) {
      const m = String(e.message || e);
      if (m.indexOf('déjà en cours') >= 0) st.again = true;
      else { badge.textContent = ''; msg('Aperçu : ' + m, 'err'); }
    } finally {
      st.running = false;
      if (seq === st.seq && badge.textContent === 'Calcul…' && !st.again) badge.textContent = '';
      if (st.again) { st.again = false; schedulePreview(0); }
    }
  }

  // ------------------------------------------------------------ avant / après
  function setCompare(on) {
    st.compare = on; vRes.style.opacity = on ? 0 : (vRes.src ? intensity() : 0);
    dR.style.opacity = on ? 0 : intensity();
    $('stCompare').classList.toggle('on', on);
  }
  const cb = $('stCompare');
  cb.addEventListener('mousedown', () => setCompare(true));
  cb.addEventListener('mouseup', () => setCompare(false));
  cb.addEventListener('mouseleave', () => { if (st.compare) setCompare(false); });
  document.addEventListener('keydown', (e) => { if (e.code === 'Space' && e.target.tagName !== 'INPUT' && e.target.tagName !== 'SELECT' && !st.compare) { e.preventDefault(); setCompare(true); } });
  document.addEventListener('keyup', (e) => { if (e.code === 'Space' && st.compare) setCompare(false); });
  const ir = $('intensite');
  if (ir) ir.addEventListener('input', () => { if (!st.compare && vRes.src) { vRes.style.opacity = intensity(); dR.style.opacity = intensity(); } });

  // ------------------------------------------------------------ confirmer : ouverture dans Photoshop
  async function openInPhotoshop(i) {
    const p = st.photos[i];
    const s = i === st.cur ? snapshot() : p.settings;
    const cur = snapshot();
    restore(s);                                    // paramsFor() lit les réglages affichés
    const mods = MODULE_DEFS.map(m => m.id).filter(id => moduleIsActive(id)).map(id => ({ name: id, params: paramsFor(id) }));
    const ref = mods.some(m => m.name === 'couleur') && typeof files.reference === 'string' ? files.reference : null;
    restore(cur);
    if (!mods.length) throw new Error(`${p.name} : aucun réglage n’est actif.`);
    const out = path.join(TMP, p.name.replace(/\.[^.]+$/, '') + `_diizzy_${Date.now()}.tif`);
    const meta = { input: p.src || p.path, output: out, naturel: true, max_side: 0, modules: mods };
    if (ref) meta.reference = ref;
    busyLabel = `${p.name} : retouche en pleine résolution —`;
    await engineFile(meta);
    busyLabel = `${p.name} : ouverture dans Photoshop —`;
    const op = Math.round((s.inten || 85));
    await jsxRetry(`eclatStudioOpen(${q(p.src || p.path)}, ${q(out)}, ${q(PREFIX + 'Retouche')}, ${op})`);
    if (p.crop) await jsxRetry(`eclatCropDoc(${p.crop.x}, ${p.crop.y}, ${p.crop.w}, ${p.crop.h})`);
    try { fs.unlinkSync(out); } catch (e) { /* rien */ }
    p.opened = true; renderStrip();
  }
  async function confirmRun(all) {
    if (busy || st.busyOpen) return;
    if (st.cur < 0) { msg('Importez d’abord une photo.', 'err'); return; }
    if (licOk === false) { showLicence(); return; }
    if (!(await checkEngine()) && !(await ensureEngine(false))) return;
    st.photos[st.cur].settings = snapshot();
    const idx = all ? st.photos.map((p, i) => i).filter(i => st.photos[i].state === 'ok') : [st.cur];
    st.busyOpen = true; setBusy(true, 'Retouche en cours…');
    const t0 = Date.now(); let ok = 0; const errs = [];
    // temps estimé : secondes par mégapixel apprises sur cet ordinateur (+ ouverture dans Photoshop)
    const rate = ETA.get('studio_mpx', 1.4), openS = ETA.get('studio_ouvrir', 4);
    const est = (p) => mpx(p) * rate + openS;
    let total = idx.reduce((s, i) => s + est(st.photos[i]), 0), done = 0, n = 0;
    const timer = setInterval(() => { if (busyLabel) ETA.show(`Photo ${Math.min(n + 1, idx.length)}/${idx.length} · ${busyLabel}`, (Date.now() - t0) / 1000, total); }, 500);
    try {
      for (const i of idx) {
        const t1 = Date.now();
        try { await openInPhotoshop(i); ok++; }
        catch (e) { errs.push(e.message || String(e)); }
        const sec = (Date.now() - t1) / 1000, p = st.photos[i];
        ETA.learn('studio_mpx', Math.max(0.1, (sec - openS) / mpx(p)));
        // on recale le total sur le temps réel de cette photo
        done += sec; n++;
        total = done + idx.slice(n).reduce((s, j) => s + mpx(st.photos[j]) * ETA.get('studio_mpx', rate) + openS, 0);
      }
    } finally {
      clearInterval(timer); busyLabel = ''; setBusy(false); st.busyOpen = false;
      jsx('eclatRestoreDialogs()').catch(() => {});
    }
    const sec = ((Date.now() - t0) / 1000).toFixed(0);
    if (errs.length) msg(`${ok} photo(s) ouverte(s), ${errs.length} erreur(s) : ${errs[0]}`, 'err');
    else {
      msg(`${ok} photo(s) ouverte(s) dans Photoshop (${sec} s). La retouche est sur le calque « ${PREFIX}Retouche ».`, 'ok');
      // tout est ouvert : le Studio se ferme pour laisser la place à Photoshop
      setTimeout(() => { try { window.__adobe_cep__.closeExtension(); } catch (e) { try { window.close(); } catch (e2) { /* rien */ } } }, 700);
    }
  }

  function mpx(p) { return Math.max(1, ((p.ow || p.w * 3) * (p.oh || p.h * 3)) / 1e6); }

  // ---- Copier / coller les réglages d'une photo à l'autre (Ctrl+C / Ctrl+V)
  function selInfo() { if (st.sel.size > 1) msg(`${st.sel.size} photos sélectionnées : Ctrl+V pour leur coller les réglages copiés.`); }
  function copySettings() {
    if (st.cur < 0) return;
    st.clip = snapshot();
    st.clipFrom = st.photos[st.cur].name;
    const n = activeMods().length;
    msg(`Réglages de « ${st.clipFrom} » copiés (${n} module${n > 1 ? 's' : ''}). Ouvrez une autre photo (ou sélectionnez-en plusieurs avec Ctrl+clic) puis Ctrl+V.`, 'ok');
    $('stPaste').disabled = false;
  }
  function pasteSettings(toAll) {
    if (!st.clip || st.cur < 0) { msg('Copiez d’abord les réglages d’une photo retouchée (Ctrl+C).', 'err'); return; }
    st.photos[st.cur].settings = snapshot();
    const targets = toAll ? st.photos.filter(p => p.state === 'ok') : (st.sel.size ? Array.from(st.sel) : [st.photos[st.cur]]);
    targets.forEach(p => { p.settings = JSON.parse(JSON.stringify(st.clip)); });
    if (targets.indexOf(st.photos[st.cur]) >= 0) { restore(st.clip); schedulePreview(0); }
    st.sel.clear(); renderStrip();
    msg(`Réglages de « ${st.clipFrom} » collés sur ${targets.length} photo${targets.length > 1 ? 's' : ''}.`, 'ok');
  }
  $('stCopy').addEventListener('click', copySettings);
  $('stPaste').addEventListener('click', () => pasteSettings(false));
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.target.tagName === 'TEXTAREA' || st.cropping) return;
    const mod = e.ctrlKey || e.metaKey;
    if (!mod) return;
    const k = (e.key || '').toLowerCase();
    if (k === 'c') { e.preventDefault(); copySettings(); }
    else if (k === 'v') { e.preventDefault(); pasteSettings(e.shiftKey); }       // Ctrl+Maj+V : toutes les photos
    else if (k === 'a' && st.photos.length) { e.preventDefault(); st.photos.forEach(p => { if (p.state === 'ok') st.sel.add(p); }); renderStrip(); selInfo(); }
  });
  // Photoshop garde normalement ces raccourcis pour lui : on les demande pour le Studio
  try {
    const mac = process.platform === 'darwin';
    const keys = mac
      ? [{ keyCode: 8, metaKey: true }, { keyCode: 9, metaKey: true }, { keyCode: 9, metaKey: true, shiftKey: true }, { keyCode: 0, metaKey: true },
         { keyCode: 123 }, { keyCode: 124 }, { keyCode: 49 }, { keyCode: 36 }, { keyCode: 53 }, { keyCode: 8 }]
      : [{ keyCode: 67, ctrlKey: true }, { keyCode: 86, ctrlKey: true }, { keyCode: 86, ctrlKey: true, shiftKey: true }, { keyCode: 65, ctrlKey: true },
         { keyCode: 37 }, { keyCode: 39 }, { keyCode: 32 }, { keyCode: 13 }, { keyCode: 27 }, { keyCode: 67 }];
    window.__adobe_cep__.registerKeyEventsInterest(JSON.stringify(keys));
  } catch (e) { /* rien */ }

  function copyToAll() {
    if (st.cur < 0) return;
    const s = snapshot();
    st.photos.forEach(p => { p.settings = JSON.parse(JSON.stringify(s)); });
    msg(`Réglages copiés sur les ${st.photos.length} photos.`, 'ok');
  }

  // ================================================================ VUE : zoom / déplacement
  const viewEl = $('stView'), wrap = $('stWrap'), dO = $('stDetO'), dR = $('stDetR'), cropEl = $('stCrop');
  const view = {
    s: 1, tx: 0, ty: 0,       // s = pixels écran par pixel de la copie de travail
    photo() { return st.cur >= 0 ? st.photos[st.cur] : null; },
    origScale() { const p = this.photo(); return p && p.ow ? p.ow / p.w : 1; },   // pixels d'origine par pixel de travail
    apply() {
      wrap.style.transform = `translate(${this.tx}px, ${this.ty}px) scale(${this.s})`;
      const p = this.photo();
      $('stZoom').textContent = p ? Math.round(this.s / this.origScale() * 100) + ' %' : '—';
      cropEl.style.setProperty('--hs', (14 / this.s) + 'px');
      cropEl.style.outlineWidth = (2 / this.s) + 'px';
    },
    region() { const p = this.photo(); const c = (!st.cropping && p && p.crop) || { x: 0, y: 0, w: 1, h: 1 }; return { x: c.x * p.w, y: c.y * p.h, w: c.w * p.w, h: c.h * p.h }; },
    fit() {
      const p = this.photo(); if (!p) return;
      const r = this.region(), vw = viewEl.clientWidth, vh = viewEl.clientHeight;
      this.s = Math.min(vw / r.w, vh / r.h) * 0.98;
      this.tx = (vw - r.w * this.s) / 2 - r.x * this.s; this.ty = (vh - r.h * this.s) / 2 - r.y * this.s;
      this.apply(); scheduleDetail(300);
    },
    zoomAt(ns, mx, my) {
      const p = this.photo(); if (!p) return;
      const fitS = Math.min(viewEl.clientWidth / p.w, viewEl.clientHeight / p.h) * 0.5;
      ns = Math.max(fitS, Math.min(ns, this.origScale() * 4));
      this.tx = mx - (mx - this.tx) * ns / this.s; this.ty = my - (my - this.ty) * ns / this.s; this.s = ns;
      this.apply(); scheduleDetail(120);
    },
    zoom100(mx, my) { if (mx === undefined) { mx = viewEl.clientWidth / 2; my = viewEl.clientHeight / 2; } this.zoomAt(this.origScale(), mx, my); }
  };
  viewEl.addEventListener('wheel', (e) => {
    if (!view.photo()) return; e.preventDefault();
    const r = viewEl.getBoundingClientRect();
    view.zoomAt(view.s * Math.pow(1.0015, -e.deltaY), e.clientX - r.left, e.clientY - r.top);
  }, { passive: false });
  let pan = null;
  viewEl.addEventListener('mousedown', (e) => {
    if (!view.photo() || e.button !== 0) return;
    if (st.cropping) { cropMouseDown(e); return; }
    pan = { x: e.clientX, y: e.clientY, tx: view.tx, ty: view.ty }; viewEl.classList.add('panning'); clearTimeout(detTimer);
  });
  window.addEventListener('mousemove', (e) => {
    if (pan) { view.tx = pan.tx + e.clientX - pan.x; view.ty = pan.ty + e.clientY - pan.y; view.apply(); }
    else if (cropDrag) cropMouseMove(e);
  });
  window.addEventListener('mouseup', () => {
    if (pan) { pan = null; viewEl.classList.remove('panning'); scheduleDetail(60); }
    if (cropDrag) cropDrag = null;
  });
  viewEl.addEventListener('dblclick', (e) => {
    if (!view.photo() || st.cropping) return;
    const r = viewEl.getBoundingClientRect();
    if (view.s < view.origScale() * 0.95) view.zoom100(e.clientX - r.left, e.clientY - r.top); else view.fit();
  });
  window.addEventListener('resize', () => { if (view.photo()) view.fit(); });
  $('stFit').addEventListener('click', () => view.fit());
  $('stZ100').addEventListener('click', () => view.zoom100());
  $('stZp').addEventListener('click', () => view.zoomAt(view.s * 1.4, viewEl.clientWidth / 2, viewEl.clientHeight / 2));
  $('stZm').addEventListener('click', () => view.zoomAt(view.s / 1.4, viewEl.clientWidth / 2, viewEl.clientHeight / 2));

  function liveHint() {
    const el = $('stLive'); if (!el) return;
    if (st.cur < 0) { el.textContent = ''; return; }
    el.textContent = activeMods().length ? '● Rendu en temps réel' : 'Bougez un réglage à gauche : le résultat s’affiche ici en direct';
  }

  // ---- détail net quand on zoome : la zone visible est recalculée en pleine résolution
  let detTimer = null, detSeq = 0;
  function clearDetail() { detSeq++; dO.style.display = 'none'; dR.style.display = 'none'; }
  function scheduleDetail(d) { clearTimeout(detTimer); detTimer = setTimeout(renderDetail, d); }
  async function fullImage(p) {
    if (p.fullImg) return p.fullImg;
    let src = p.src || p.path;
    if (p.fullJpg && fs.existsSync(p.fullJpg)) src = p.fullJpg;
    else if (/\.tiff?$/i.test(src)) {                          // TIFF : copie JPG pleine taille par le moteur
      const fj = path.join(TMP, `pleine_${Date.now()}.jpg`);
      await engineFile({ input: src, output: fj, naturel: false, max_side: 0, modules: [] });
      src = fj;
    }
    p.fullImg = await readImage(fileUrl(src) + '?' + Date.now());
    if (!p.ow) { p.ow = p.fullImg.naturalWidth; p.oh = p.fullImg.naturalHeight; }
    return p.fullImg;
  }
  // Au zoom, la zone visible est affichée NETTE tout de suite : la photo d'origine
  // en pleine résolution, à laquelle on applique la retouche de l'aperçu sous
  // forme de « gain » (même principe que le moteur pour les grandes photos) :
  // le grain, les cils, les cheveux restent ceux de la photo, la retouche est là.
  async function renderDetail() {
    const p = view.photo();
    if (!p || p.state !== 'ok' || pan || st.cropping) return;
    const dpr = window.devicePixelRatio || 1;               // écrans à 125 / 150 % : plus de pixels réels
    if (view.s * dpr <= 0.95) { clearDetail(); return; }    // la copie de travail suffit
    const seq = ++detSeq;
    const vw = viewEl.clientWidth, vh = viewEl.clientHeight;
    let x0 = (-view.tx) / view.s, y0 = (-view.ty) / view.s, x1 = (vw - view.tx) / view.s, y1 = (vh - view.ty) / view.s;
    const mx = (x1 - x0) * 0.08, my = (y1 - y0) * 0.08;
    x0 = Math.max(0, x0 - mx); y0 = Math.max(0, y0 - my); x1 = Math.min(p.w, x1 + mx); y1 = Math.min(p.h, y1 + my);
    if (x1 - x0 < 8 || y1 - y0 < 8) return;
    try {
      if (!p.fullImg) $('stBadge').textContent = 'Chargement pleine résolution…';
      const full = await fullImage(p);
      if (seq !== detSeq) return;
      const fk = full.naturalWidth / p.w;
      const sx = Math.round(x0 * fk), sy = Math.round(y0 * fk), sw = Math.max(1, Math.round((x1 - x0) * fk)), sh = Math.max(1, Math.round((y1 - y0) * fk));
      // pas plus de pixels que l'écran n'en montre (x1,5) : rapide et net
      const k = Math.min(1, (view.s * dpr * 1.25) / fk, 4000 / Math.max(sw, sh));
      const cw = Math.max(1, Math.round(sw * k)), ch = Math.max(1, Math.round(sh * k));
      const co = document.createElement('canvas'); co.width = cw; co.height = ch;
      const go = co.getContext('2d'); go.imageSmoothingQuality = 'high';
      go.drawImage(full, sx, sy, sw, sh, 0, 0, cw, ch);
      const place = (img) => { img.style.left = x0 + 'px'; img.style.top = y0 + 'px'; img.style.width = (x1 - x0) + 'px'; img.style.height = (y1 - y0) + 'px'; img.style.display = 'block'; };
      const urlO = await canvasUrl(co);
      if (seq !== detSeq) return;
      dO.onload = () => { if (seq === detSeq) place(dO); };
      dO.src = urlO;
      // retouche : gain = aperçu retouché / aperçu d'origine, appliqué à la pleine résolution
      if (!vRes.src || !vRes.complete || !vRes.naturalWidth || !activeMods().length) { dR.style.display = 'none'; $('stBadge').textContent = ''; return; }
      const gw = (img) => { const c = document.createElement('canvas'); c.width = cw; c.height = ch; const g = c.getContext('2d');
        const fx = img.naturalWidth / p.w, fy = img.naturalHeight / p.h;
        g.drawImage(img, x0 * fx, y0 * fy, (x1 - x0) * fx, (y1 - y0) * fy, 0, 0, cw, ch); return g.getImageData(0, 0, cw, ch); };
      const A = gw(vOrig), B = gw(vRes), O = go.getImageData(0, 0, cw, ch);
      const a = A.data, b = B.data, o = O.data, e = 5;
      for (let i = 0; i < o.length; i += 4) {
        for (let c = 0; c < 3; c++) {
          let g = (b[i + c] + e) / (a[i + c] + e);
          if (g < 0.2) g = 0.2; else if (g > 5) g = 5;
          const v = (o[i + c] + e) * g - e;
          o[i + c] = v < 0 ? 0 : v > 255 ? 255 : v;
        }
      }
      go.putImageData(O, 0, 0);
      const urlR = await canvasUrl(co);
      if (seq !== detSeq) return;
      dR.onload = () => { if (seq === detSeq) { place(dR); dR.style.opacity = st.compare ? 0 : intensity(); $('stBadge').textContent = ''; } };
      dR.src = urlR;
    } catch (e) {
      if (seq === detSeq) { $('stBadge').textContent = ''; msg('Zoom net impossible : ' + (e.message || e), 'err'); }
    }
  }
  const blobUrls = [];
  function canvasUrl(c) {
    return new Promise((res) => c.toBlob((bl) => {
      const u = URL.createObjectURL(bl); blobUrls.push(u);
      while (blobUrls.length > 6) URL.revokeObjectURL(blobUrls.shift());
      res(u);
    }, 'image/jpeg', 0.95));
  }
  // tout changement de réglage invalide le détail (il sera recalculé après l'aperçu)
  const _sp = window.schedulePreview;
  window.schedulePreview = function (d) { detSeq++; _sp(d); };   // l'ancien détail reste affiché jusqu'au nouveau

  // ================================================================ RECADRAGE
  let cropDrag = null, cropRect = null, cropRatio = null;
  function applyClip() {
    const p = view.photo();
    if (!p || !p.crop || st.cropping) { wrap.style.clipPath = 'none'; return; }
    const c = p.crop;
    wrap.style.clipPath = `inset(${c.y * p.h}px ${(1 - c.x - c.w) * p.w}px ${(1 - c.y - c.h) * p.h}px ${c.x * p.w}px)`;
  }
  function ratioValue() {
    const v = $('stRatio').value, p = view.photo();
    if (v === 'free') return null;
    let r = v === 'orig' ? p.w / p.h : Number(v);
    if (st.ratioFlip) r = 1 / r;
    return r;
  }
  function fitRatio(rc, r) {          // ajuste un rectangle au format, centré, dans la photo
    const p = view.photo(); if (!r) return rc;
    let w = rc.w, h = rc.h;
    if (w / h > r) w = h * r; else h = w / r;
    let x = rc.x + (rc.w - w) / 2, y = rc.y + (rc.h - h) / 2;
    x = Math.max(0, Math.min(p.w - w, x)); y = Math.max(0, Math.min(p.h - h, y));
    return { x, y, w, h };
  }
  function drawCrop() { const r = cropRect; cropEl.style.left = r.x + 'px'; cropEl.style.top = r.y + 'px'; cropEl.style.width = r.w + 'px'; cropEl.style.height = r.h + 'px'; }
  function cropStart() {
    const p = view.photo(); if (!p || busy) return;
    st.cropping = true; document.body.classList.add('cropping'); clearDetail();
    const c = p.crop || { x: 0, y: 0, w: 1, h: 1 };
    cropRect = { x: c.x * p.w, y: c.y * p.h, w: c.w * p.w, h: c.h * p.h };
    if (!p.crop) { $('stRatio').value = 'free'; st.ratioFlip = false; }
    cropRatio = ratioValue();
    applyClip(); view.fit(); drawCrop();
  }
  function cropEnd() { st.cropping = false; document.body.classList.remove('cropping'); applyClip(); view.fit(); }
  function cropCancel() { cropEnd(); }
  function cropOk() {
    const p = view.photo(); if (!p) return;
    const r = cropRect, full = r.w > p.w - 1 && r.h > p.h - 1;
    p.crop = full ? null : { x: r.x / p.w, y: r.y / p.h, w: r.w / p.w, h: r.h / p.h };
    cropEnd();
    msg(p.crop ? 'Recadrage enregistré : il sera appliqué à l’ouverture dans Photoshop et à l’export.' : 'Photo entière (sans recadrage).', 'ok');
  }
  function cropClear() { const p = view.photo(); if (!p) return; cropRect = { x: 0, y: 0, w: p.w, h: p.h }; $('stRatio').value = 'free'; cropRatio = null; drawCrop(); }
  function toWork(e) { const r = viewEl.getBoundingClientRect(); return { x: (e.clientX - r.left - view.tx) / view.s, y: (e.clientY - r.top - view.ty) / view.s }; }
  function cropMouseDown(e) {
    const pt = toWork(e), h = e.target.classList && e.target.classList.contains('h') ? e.target.className.replace(/^h\s+/, '') : null;
    const r = cropRect;
    if (h) cropDrag = { mode: h, start: pt, r0: Object.assign({}, r) };
    else if (pt.x > r.x && pt.x < r.x + r.w && pt.y > r.y && pt.y < r.y + r.h) cropDrag = { mode: 'move', start: pt, r0: Object.assign({}, r) };
    else cropDrag = { mode: 'new', start: pt, r0: { x: pt.x, y: pt.y, w: 0, h: 0 } };
    e.preventDefault();
  }
  function cropMouseMove(e) {
    const p = view.photo(), d = cropDrag, pt = toWork(e);
    const dx = pt.x - d.start.x, dy = pt.y - d.start.y, r0 = d.r0;
    let x0 = r0.x, y0 = r0.y, x1 = r0.x + r0.w, y1 = r0.y + r0.h;
    if (d.mode === 'move') {
      const w = r0.w, h = r0.h;
      x0 = Math.max(0, Math.min(p.w - w, r0.x + dx)); y0 = Math.max(0, Math.min(p.h - h, r0.y + dy));
      cropRect = { x: x0, y: y0, w, h }; drawCrop(); return;
    }
    if (d.mode === 'new') { x0 = Math.min(d.start.x, pt.x); x1 = Math.max(d.start.x, pt.x); y0 = Math.min(d.start.y, pt.y); y1 = Math.max(d.start.y, pt.y); }
    else {
      if (d.mode.indexOf('w') >= 0) x0 = r0.x + dx;
      if (d.mode.indexOf('e') >= 0) x1 = r0.x + r0.w + dx;
      if (d.mode.indexOf('n') >= 0) y0 = r0.y + dy;
      if (d.mode.indexOf('s') >= 0) y1 = r0.y + r0.h + dy;
    }
    x0 = Math.max(0, x0); y0 = Math.max(0, y0); x1 = Math.min(p.w, x1); y1 = Math.min(p.h, y1);
    let w = Math.max(10, x1 - x0), h = Math.max(10, y1 - y0);
    const lockR = cropRatio || (e.shiftKey && d.mode !== 'new' ? r0.w / r0.h : null);
    if (lockR) {
      const cropRatio = lockR;
      // format imposé : la hauteur suit la largeur (bords verticaux : l'inverse)
      if (d.mode === 'n' || d.mode === 's') w = h * cropRatio; else h = w / cropRatio;
      if (d.mode.indexOf('n') >= 0 || (d.mode === 'new' && pt.y < d.start.y)) y0 = y1 - h;
      if (d.mode.indexOf('w') >= 0 || (d.mode === 'new' && pt.x < d.start.x)) x0 = x1 - w;
      if (x0 < 0 || y0 < 0 || x0 + w > p.w || y0 + h > p.h) return;     // ne sort pas de la photo
    }
    cropRect = { x: x0, y: y0, w, h }; drawCrop();
  }
  $('stCropBtn').addEventListener('click', cropStart);
  $('stCropOk').addEventListener('click', cropOk);
  $('stCropCancel').addEventListener('click', cropCancel);
  $('stCropClear').addEventListener('click', cropClear);
  $('stRatio').addEventListener('change', () => { cropRatio = ratioValue(); if (cropRatio) { cropRect = fitRatio({ x: 0, y: 0, w: view.photo().w, h: view.photo().h }, cropRatio); drawCrop(); } });
  $('stCropRot').addEventListener('click', () => { st.ratioFlip = !st.ratioFlip; cropRatio = ratioValue(); if (cropRatio) { cropRect = fitRatio({ x: 0, y: 0, w: view.photo().w, h: view.photo().h }, cropRatio); drawCrop(); } });
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    if (st.cropping && e.key === 'Enter') { e.preventDefault(); cropOk(); }
    else if (st.cropping && e.key === 'Escape') { e.preventDefault(); cropCancel(); }
    else if (!st.cropping && (e.key === 'c' || e.key === 'C') && view.photo()) cropStart();
  });

  $('stImport').addEventListener('click', () => { if (!busy) importPhotos(); });

  // ---- glisser-déposer des photos (depuis l'Explorateur / le Finder) n'importe où dans la fenêtre
  const right = $('stRight');
  let dragDepth = 0;
  function isFiles(e) { const t = e.dataTransfer && e.dataTransfer.types; return !!t && Array.prototype.indexOf.call(t, 'Files') >= 0; }
  document.addEventListener('dragenter', (e) => { if (!isFiles(e)) return; e.preventDefault(); dragDepth++; right.classList.add('drop'); });
  document.addEventListener('dragover', (e) => { e.preventDefault(); if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'; });
  document.addEventListener('dragleave', (e) => { if (!isFiles(e)) return; dragDepth = Math.max(0, dragDepth - 1); if (!dragDepth) right.classList.remove('drop'); });
  document.addEventListener('drop', async (e) => {
    e.preventDefault(); dragDepth = 0; right.classList.remove('drop');
    if (busy) return;
    const out = [];
    // 1) chemins donnés par le système (uri-list)
    try {
      const uri = e.dataTransfer.getData('text/uri-list') || '';
      uri.split(/\r?\n/).filter(s => /^file:/i.test(s)).forEach(s => {
        let pth = decodeURIComponent(s.replace(/^file:\/\//i, ''));
        if (/^\/[A-Za-z]:/.test(pth)) pth = pth.slice(1);
        if (process.platform === 'win32') pth = pth.replace(/\//g, '\\');
        if (fs.existsSync(pth)) out.push(pth);
      });
    } catch (er) { /* rien */ }
    // 2) fichiers déposés : chemin réel si disponible, sinon copie dans le dossier de travail
    const fl = Array.prototype.slice.call((e.dataTransfer && e.dataTransfer.files) || []);
    for (const f of fl) {
      if (!EXT_OK.test(f.name)) continue;
      if (f.path && fs.existsSync(f.path)) { if (out.indexOf(f.path) < 0) out.push(f.path); continue; }
      if (out.some(o => path.basename(o) === f.name)) continue;
      try {
        const buf = Buffer.from(await f.arrayBuffer());
        const dir = path.join(TMP, 'importees'); fs.mkdirSync(dir, { recursive: true });
        const dest = path.join(dir, f.name); fs.writeFileSync(dest, buf); out.push(dest);
      } catch (er) { msg('Lecture impossible : ' + f.name, 'err'); }
    }
    if (!out.length) { msg('Déposez des photos JPG, PNG, TIFF ou RAW.', 'err'); return; }
    addPaths(out);
  });

  // ---- export direct en JPG (sans ouvrir Photoshop) : traitement par lot rapide
  async function exportAll() {
    if (busy || st.busyOpen || !st.photos.length) return;
    if (licOk === false) { showLicence(); return; }
    let dir = '';
    try { const r = window.cep.fs.showOpenDialogEx(false, true, 'Dossier où enregistrer les photos retouchées', ''); dir = (r && r.data && r.data[0]) || ''; } catch (e) { /* rien */ }
    if (!dir) return;
    if (!(await checkEngine()) && !(await ensureEngine(false))) return;
    st.photos[st.cur].settings = snapshot();
    st.busyOpen = true; setBusy(true, 'Export en cours…');
    const t0 = Date.now(); let ok = 0; const errs = [];
    const cur = snapshot();
    const list = st.photos.filter(p => p.state === 'ok');
    let total = list.reduce((s, p) => s + mpx(p) * ETA.get('studio_mpx', 1.4) + 1, 0), done = 0, n = 0, lbl = '';
    const timer = setInterval(() => ETA.show(lbl, (Date.now() - t0) / 1000, total), 500);
    try {
      for (let i = 0; i < st.photos.length; i++) {
        const p = st.photos[i]; if (p.state !== 'ok') continue;
        lbl = `Export ${n + 1}/${list.length} : ${p.name} —`;
        const t1 = Date.now();
        try {
          restore(p.settings);
          const mods = MODULE_DEFS.map(m => m.id).filter(id => moduleIsActive(id)).map(id => ({ name: id, params: paramsFor(id) }));
          if (!mods.length) throw new Error(p.name + ' : aucun réglage actif');
          const res = path.join(TMP, `export_${i}.jpg`);
          await engineFile({ input: p.src || p.path, output: res, naturel: true, max_side: 0, modules: mods });
          // dosage « Intensité » : mélange avec l'original, comme l'opacité du calque
          const k = Math.max(0.1, Math.min(1, (p.settings.inten || 85) / 100));
          const dest = path.join(dir, p.name.replace(/\.[^.]+$/, '') + '_diizzy.jpg');
          if (k >= 0.999 && !p.crop) fs.copyFileSync(res, dest);
          else {
            // le navigateur ne lit pas le TIFF : copie JPG pleine taille de l'original par le moteur
            let origJpg = p.src || p.path;
            if (/\.tiff?$/i.test(origJpg)) { origJpg = path.join(TMP, `orig_${i}.jpg`); await engineFile({ input: p.src, output: origJpg, naturel: false, max_side: 0, modules: [] }); }
            const [a, b] = await Promise.all([readImage(fileUrl(origJpg) + '?' + Date.now()), readImage(fileUrl(res) + '?' + Date.now())]);
            const W0 = b.naturalWidth, H0 = b.naturalHeight, cr = p.crop || { x: 0, y: 0, w: 1, h: 1 };
            const sx = Math.round(cr.x * W0), sy = Math.round(cr.y * H0), sw = Math.round(cr.w * W0), sh = Math.round(cr.h * H0);
            const c = document.createElement('canvas'); c.width = sw; c.height = sh;
            const g = c.getContext('2d'); g.drawImage(a, sx * a.naturalWidth / W0, sy * a.naturalHeight / H0, sw * a.naturalWidth / W0, sh * a.naturalHeight / H0, 0, 0, sw, sh);
            g.globalAlpha = k; g.drawImage(b, sx, sy, sw, sh, 0, 0, sw, sh);
            writeDataUrl(dest, c.toDataURL('image/jpeg', 0.95));
          }
          try { fs.unlinkSync(res); } catch (e) { /* rien */ }
          p.opened = true; ok++; renderStrip();
        } catch (e) { errs.push(e.message || String(e)); }
        const sec = (Date.now() - t1) / 1000; done += sec; n++;
        ETA.learn('studio_mpx', Math.max(0.1, (sec - 1) / mpx(p)));
        total = done + list.slice(n).reduce((s, q) => s + mpx(q) * ETA.get('studio_mpx', 1.4) + 1, 0);
      }
    } finally { clearInterval(timer); restore(cur); setBusy(false); st.busyOpen = false; }
    const sec = ((Date.now() - t0) / 1000).toFixed(0);
    if (errs.length) msg(`${ok} photo(s) enregistrée(s), ${errs.length} erreur(s) : ${errs[0]}`, 'err');
    else msg(`${ok} photo(s) enregistrée(s) en JPG dans « ${dir} » (${sec} s).`, 'ok');
  }
  $('stExport').addEventListener('click', exportAll);
  $('stOk').addEventListener('click', () => confirmRun(false));
  $('stOpenAll').addEventListener('click', () => confirmRun(true));
  $('stCopyAll').addEventListener('click', copyToAll);
  document.addEventListener('keydown', (e) => {
    if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || !st.photos.length || st.cropping) return;
    if (e.key === 'ArrowRight' && st.cur < st.photos.length - 1) select(st.cur + 1);
    if (e.key === 'ArrowLeft' && st.cur > 0) select(st.cur - 1);
  });

  // Dans le Studio, RIEN ne part dans Photoshop depuis les réglages de gauche :
  // seul le bouton « Confirmer · Ouvrir dans Photoshop » (en haut) ouvre la photo.
  // Les boutons « Appliquer … » des onglets deviennent « Valider » : ils gardent
  // les réglages pour cette photo et mettent l'aperçu à jour, c'est tout.
  document.querySelectorAll('#panels .actions button.primary').forEach(b => {
    const nb = b.cloneNode(true); nb.textContent = 'Valider ces réglages'; nb.onclick = null;
    nb.title = 'Garde ces réglages pour la photo affichée. Pour l’ouvrir dans Photoshop : « Confirmer · Ouvrir dans Photoshop », en haut.';
    nb.addEventListener('click', (e) => {
      e.preventDefault(); e.stopPropagation();
      if (st.cur < 0) { msg('Importez d’abord une photo.', 'err'); return; }
      st.photos[st.cur].settings = snapshot(); schedulePreview(0); renderStrip();
      msg('Réglages validés pour cette photo. Elle ne s’ouvre dans Photoshop qu’avec « Confirmer · Ouvrir dans Photoshop ».', 'ok');
    });
    b.parentNode.replaceChild(nb, b);
  });
  // « Avant / Après » de gauche : compare dans l'aperçu du Studio (pas dans Photoshop)
  const bba = document.getElementById('btnBeforeAfter');
  if (bba) { const nb = bba.cloneNode(true); nb.addEventListener('click', (e) => { e.preventDefault(); setCompare(!st.compare); }); bba.parentNode.replaceChild(nb, bba); }
  // les yeux des curseurs agissent sur l'aperçu du Studio, jamais sur les calques Photoshop
  try { pv.on = true; } catch (e) { /* rien */ }
  document.title = 'Diizzy Edit';
  renderStrip(); liveHint();
})();
