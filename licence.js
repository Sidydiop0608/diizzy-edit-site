/* Diizzy Edit — demande de licence et suivi automatique */
(function () {
  'use strict';
  var $ = function (s) { return document.querySelector(s); };
  var LS = 'dz_demande';
  var t0 = Date.now(), timer = null, current = null;
  var store = {
    get: function () { try { return JSON.parse(localStorage.getItem(LS) || 'null'); } catch (e) { return null; } },
    set: function (v) { try { v ? localStorage.setItem(LS, JSON.stringify(v)) : localStorage.removeItem(LS); } catch (e) { /* rien */ } }
  };
  function toast(t) { var el = $('#toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(function () { el.classList.remove('show'); }, 2200); }
  function copy(text, what) {
    (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject()).then(function () { toast(what + ' copié ✓'); }, function () {
      var ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      try { document.execCommand('copy'); toast(what + ' copié ✓'); } catch (e) { toast('Copie impossible'); } ta.remove();
    });
  }

  // code ordinateur : format automatique XXXX-XXXX-XXXX
  var code = $('#code');
  function fmtCode(v) { var r = String(v || '').toUpperCase().replace(/[^0-9A-F]/g, '').slice(0, 12); return (r.match(/.{1,4}/g) || []).join('-'); }
  code.addEventListener('input', function () { code.value = fmtCode(code.value); });
  var params = new URLSearchParams(location.search);
  if (params.get('code')) code.value = fmtCode(params.get('code'));

  // ---------------------------------------------------------------- code promo
  var WAVE = 'https://pay.wave.com/m/M_sn_00tNTehdvvxG/c/sn/?amount=';
  var PRIX = 15200, promo = null;
  function fcfa(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ' '); }
  function setPrice(p, code) {
    promo = code ? { code: code, prix: p } : null;
    $('#amount').textContent = fcfa(p) + ' FCFA';
    var old = $('#amountOld'); old.hidden = !code; old.textContent = code ? ' au lieu de ' + fcfa(PRIX) + ' FCFA' : '';
    $('#payBtn').href = WAVE + p;
    $('#payBtn').textContent = 'Payer ' + fcfa(p) + ' F avec Wave';
  }
  $('#promoOpen').onclick = function () { $('#promoRow').hidden = false; $('#promoOpen').hidden = true; $('#promo').focus(); };
  function applyPromo() {
    var c = $('#promo').value.toUpperCase().replace(/[^A-Z0-9-]/g, ''), msg = $('#promoMsg');
    $('#promo').value = c;
    if (!c) { setPrice(PRIX, null); msg.textContent = ''; msg.className = 'promo-msg'; return; }
    var b = $('#promoApply'); b.disabled = true; msg.className = 'promo-msg'; msg.textContent = 'Vérification…';
    fetch('/api/promo?code=' + encodeURIComponent(c))
      .then(function (r) { return r.json().catch(function () { return { ok: false, erreur: 'Serveur indisponible, réessaie.' }; }); })
      .then(function (r) {
        b.disabled = false;
        if (!r.ok) { setPrice(PRIX, null); msg.className = 'promo-msg bad'; msg.textContent = r.erreur || 'Code promo refusé.'; return; }
        setPrice(r.prix, r.code); msg.className = 'promo-msg ok'; msg.textContent = '✓ Code ' + r.code + ' appliqué : tu paies ' + fcfa(r.prix) + ' F.';
      })
      .catch(function () { b.disabled = false; msg.className = 'promo-msg bad'; msg.textContent = 'Connexion impossible, réessaie.'; });
  }
  $('#promoApply').onclick = applyPromo;
  $('#promo').addEventListener('keydown', function (e) { if (e.key === 'Enter') { e.preventDefault(); applyPromo(); } });
  $('#promo').addEventListener('input', function () { if (promo && $('#promo').value.toUpperCase() !== promo.code) { setPrice(PRIX, null); $('#promoMsg').textContent = ''; } });
  if (params.get('promo')) { $('#promoOpen').click(); $('#promo').value = params.get('promo'); applyPromo(); }

  // ---------------------------------------------------------------- paiement Wave vérifié (si activé)
  var AUTO = false, cmd = null, CK = 'dz_cmd';
  function cmdGet() { try { return JSON.parse(localStorage.getItem(CK) || 'null'); } catch (e) { return null; } }
  function cmdSet(v) { try { v ? localStorage.setItem(CK, JSON.stringify(v)) : localStorage.removeItem(CK); } catch (e) { /* rien */ } }
  function lockForm(on) {
    $('#formLock').hidden = !on; $('#form').hidden = on;
    Array.prototype.forEach.call(document.querySelectorAll('#form .manual'), function (el) { el.hidden = AUTO; });
  }
  function payState(txt, cls, retry) {
    var el = $('#payState'); el.hidden = !txt; el.className = 'paystate ' + (cls || ''); el.innerHTML = '';
    if (!txt) return; el.appendChild(document.createTextNode(txt));
    if (retry) { var b = document.createElement('button'); b.type = 'button'; b.className = 'link'; b.textContent = 'Vérifier à nouveau'; b.onclick = checkCmd; el.appendChild(document.createTextNode(' ')); el.appendChild(b); }
  }
  function checkCmd() {
    if (!cmd) return;
    payState('Vérification du paiement auprès de Wave…');
    fetch('/api/paiement?id=' + encodeURIComponent(cmd.id) + '&t=' + encodeURIComponent(cmd.t))
      .then(function (r) { return r.json(); })
      .then(function (r) {
        if (!r.ok) { payState(r.erreur || 'Paiement introuvable.', 'bad'); cmdSet(null); cmd = null; return; }
        if (r.statut === 'payee' && !r.utilisee) {
          payState('✓ Paiement de ' + fcfa(r.prix) + ' F confirmé par Wave. Remplis maintenant ta demande (étape 2).', 'ok');
          $('#payBtn').hidden = true; $('#promoBox').hidden = true; setPrice(r.prix, r.promo || null); lockForm(false);
          $('#form').scrollIntoView({ behavior: 'smooth', block: 'start' });
        } else if (r.statut === 'payee') {
          payState('Ce paiement a déjà servi pour une demande. Pour une nouvelle licence, paie à nouveau.', 'bad'); cmdSet(null); cmd = null;
        } else if (r.statut === 'expiree') {
          payState('Le paiement n’a pas été terminé (session expirée). Clique sur « Payer » pour recommencer.', 'bad'); cmdSet(null); cmd = null;
        } else {
          payState(params.get('echec') ? 'Le paiement n’a pas abouti. Tu peux réessayer.' : 'Paiement pas encore confirmé par Wave.', 'bad', !params.get('echec'));
        }
      })
      .catch(function () { payState('Connexion impossible. Vérifie ton Internet.', 'bad', true); });
  }
  $('#payBtn').addEventListener('click', function (e) {
    if (!AUTO) return; // paiement manuel : lien Wave classique
    e.preventDefault();
    var btn = $('#payBtn'); btn.textContent = 'Ouverture de Wave…';
    fetch('/api/paiement', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ promo: promo ? promo.code : '' }) })
      .then(function (r) { return r.json(); })
      .then(function (r) {
        if (r.ok && r.url) { cmdSet({ id: r.id, t: r.t }); location.href = r.url; return; }
        setPrice(promo ? promo.prix : PRIX, promo ? promo.code : null);
        if (r.manuel) { AUTO = false; lockForm(false); window.open($('#payBtn').href, '_blank'); return; }
        payState(r.erreur || 'Impossible d’ouvrir Wave.', 'bad');
      })
      .catch(function () { setPrice(promo ? promo.prix : PRIX, promo ? promo.code : null); payState('Connexion impossible. Vérifie ton Internet.', 'bad'); });
  });
  fetch('/api/paiement?mode=1').then(function (r) { return r.json(); }).then(function (r) {
    AUTO = !!(r && r.auto);
    if (!AUTO) return;
    $('#payBtn').removeAttribute('target');
    lockForm(true);
    if (params.get('cmd') && params.get('t')) { cmd = { id: params.get('cmd'), t: params.get('t') }; cmdSet(cmd); }
    else cmd = cmdGet();
    if (cmd) checkCmd();
  }).catch(function () { /* paiement manuel */ });

  // ---------------------------------------------------------------- envoi
  $('#form').addEventListener('submit', function (e) {
    e.preventDefault();
    var err = $('#err'); err.textContent = '';
    var data = { nom: $('#nom').value.trim(), tel: $('#tel').value.trim(), email: $('#email').value.trim(), code: code.value.trim(), pay: $('#pay').value, ref: $('#ref').value.trim(), site: $('#site').value, ms: Date.now() - t0, promo: promo ? promo.code : '', cmd: cmd ? cmd.id : '', ct: cmd ? cmd.t : '' };
    if (data.nom.length < 2) return showErr('Indique ton nom.', '#nom');
    if (data.tel.replace(/\D/g, '').length < 8) return showErr('Indique ton numéro WhatsApp.', '#tel');
    if (data.code && !/^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/.test(data.code)) return showErr('Le code ordinateur doit ressembler à 7F3A-91C2-0B5E (ou laisse la case vide).', '#code');
    if (!AUTO && data.ref.length < 3) return showErr('Indique la référence de ton paiement.', '#ref');
    if (AUTO && !cmd) return showErr('Paie d’abord avec Wave (étape 1).');
    if (!$('#ok').checked) return showErr('Coche la case pour confirmer ton paiement.', '#ok');
    var btn = $('#send'); btn.disabled = true; btn.textContent = 'Envoi…';
    fetch('/api/demande', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) })
      .then(function (r) { return r.json().catch(function () { return { ok: false, erreur: 'Serveur indisponible, réessaie dans un instant.' }; }); })
      .then(function (r) {
        btn.disabled = false; btn.textContent = 'Envoyer ma demande';
        if (!r.ok) return showErr(r.erreur || 'Erreur, réessaie.');
        var d = { id: r.id, t: r.t, numero: r.numero, nom: data.nom, code: data.code }; cmdSet(null);
        store.set(d);
        history.replaceState(null, '', 'licence?id=' + encodeURIComponent(d.id) + '&t=' + encodeURIComponent(d.t));
        showStatus(d);
      })
      .catch(function () { btn.disabled = false; btn.textContent = 'Envoyer ma demande'; showErr('Connexion impossible. Vérifie ton Internet et réessaie.'); });
  });
  function showErr(m, sel) { $('#err').textContent = m; if (sel) $(sel).focus(); }

  // ---------------------------------------------------------------- suivi
  function render(st, info) {
    current = info;
    $('#vForm').hidden = true; $('#vStatus').hidden = false;
    $('#stNum').textContent = 'DEMANDE ' + (info.numero || '');
    $('#stWait').hidden = st !== 'attente'; $('#stOk').hidden = st !== 'validee'; $('#stNo').hidden = st !== 'refusee';
    var card = $('#stCard'); card.className = 'status-card ' + st;
    if (st === 'attente') {
      $('#stIcon').textContent = '⏳';
      $('#stTitle').textContent = 'Paiement en cours de vérification';
      $('#stText').textContent = 'Merci ' + (info.nom || '') + ' ! Diizzy Studio vérifie ton paiement. Ta clé apparaîtra ici automatiquement.';
      var msg = 'Bonjour Diizzy Studio, j’ai payé ma licence Diizzy Edit. Ma demande : ' + (info.numero || '') + (info.code && info.code !== '*' ? ' (code ordinateur ' + info.code + ')' : '') + '.';
      $('#waNotify').href = 'https://wa.me/221773344537?text=' + encodeURIComponent(msg);
    } else if (st === 'validee') {
      $('#stIcon').textContent = '✓';
      $('#stTitle').textContent = 'Ta licence est prête !';
      $('#stText').textContent = info.code && info.code !== '*' ? 'Licence à vie pour l’ordinateur ' + info.code + '.' : 'Licence à vie : elle se lie au premier ordinateur où tu l’actives.';
      $('#stKey').textContent = info.court || info.cle || '';
      if (info.court) $('#guideLink').href = 'installation#' + info.court;
      $('#dlBtn').href = '/api/telecharger?' + (info.court ? 'c=' + encodeURIComponent(info.court) : 'cle=' + encodeURIComponent(info.cle || ''));
    } else {
      $('#stIcon').textContent = '!';
      $('#stTitle').textContent = 'Demande non validée';
      $('#stText').textContent = (info.motif || 'Le paiement n’a pas été trouvé.') + ' Écris-nous sur WhatsApp pour régler ça.';
    }
  }
  function poll(d) {
    clearTimeout(timer);
    fetch('/api/demande?id=' + encodeURIComponent(d.id) + '&t=' + encodeURIComponent(d.t), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (r) {
        if (!r.ok) { if (/introuvable/i.test(r.erreur || '')) { store.set(null); render('refusee', { numero: d.numero, motif: 'Demande introuvable.' }); return; } }
        else { render(r.statut, Object.assign({}, d, r)); if (r.statut !== 'attente') return; }
        timer = setTimeout(function () { poll(d); }, document.hidden ? 60000 : 15000);
      })
      .catch(function () { timer = setTimeout(function () { poll(d); }, 30000); });
  }
  function showStatus(d) { render('attente', d); poll(d); window.scrollTo(0, 0); }
  document.addEventListener('visibilitychange', function () { if (!document.hidden && current && current.statut === 'attente') poll(current); });

  $('#copyLink').onclick = function () { copy(location.href, 'Lien'); };
  $('#copyKey').onclick = function () { if (current && (current.court || current.cle)) copy(current.court || current.cle, 'Code'); };
  $('#newReq').onclick = function () { clearTimeout(timer); store.set(null); history.replaceState(null, '', 'licence'); $('#vStatus').hidden = true; $('#vForm').hidden = false; current = null; };

  // au chargement : lien de suivi ou demande gardée sur cet appareil
  var id = params.get('id'), t = params.get('t'), saved = store.get();
  if (id && t) showStatus({ id: id, t: t, numero: saved && saved.id === id ? saved.numero : '', nom: saved && saved.id === id ? saved.nom : '', code: saved && saved.id === id ? saved.code : '' });
  else if (saved && saved.id && !params.get('code')) { history.replaceState(null, '', 'licence?id=' + encodeURIComponent(saved.id) + '&t=' + encodeURIComponent(saved.t)); showStatus(saved); }
})();
