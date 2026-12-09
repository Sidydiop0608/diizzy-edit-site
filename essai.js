/* Diizzy Edit — page d'essai personnelle : /essai#DZ-XXXX-XXXX-XXXX (code court) ou /essai#DZE1-… (ancienne clé longue). */
(function () {
  'use strict';
  var $ = function (s) { return document.querySelector(s); };
  window.addEventListener('hashchange', function () { location.reload(); });
  function toast(t) { var el = $('#toast'); el.textContent = t; el.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(function () { el.classList.remove('show'); }, 2200); }
  function b64d(s) { s = s.replace(/-/g, '+').replace(/_/g, '/'); s += '==='.slice((s.length + 3) % 4); var bin = atob(s), out = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i); return out; }
  function parseLongue(key) {
    try {
      if (key.indexOf('DZE1-') !== 0) return null;
      var raw = b64d(key.slice(5)); if (raw.length < 70) return null;
      var p = new TextDecoder().decode(raw.slice(0, raw.length - 64)).split('|');
      if (p[0] !== 'v2' || p.length !== 6) return null;
      return { nom: p[1], fin: p[5] };
    } catch (e) { return null; }
  }
  function court(s) {
    var r = String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^DZ/, '');
    return /^[A-HJ-NP-Z2-9]{12}$/.test(r) ? 'DZ-' + r.slice(0, 4) + '-' + r.slice(4, 8) + '-' + r.slice(8) : '';
  }
  function finDate(e) { return new Date(e.length === 10 ? e + 'T23:59:59' : e); }
  function finFr(e) { var d = finDate(e); return d.toLocaleString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit' }).replace(':', 'h'); }

  function afficher(code, info) {
    if (!info || !info.fin) { $('#vBad').hidden = false; return; }
    if (finDate(info.fin) < new Date()) { $('#vEnd').hidden = false; $('#endTxt').textContent = 'Il s’est terminé ' + finFr(info.fin) + '. Merci pour tes tests ! Pour continuer à utiliser Diizzy Edit, obtiens ta licence à vie.'; return; }
    $('#vOk').hidden = false;
    $('#hello').textContent = /^Testeur \d+$/.test(info.nom || '') ? '' : (info.nom || '') + ' ';
    $('#fin').textContent = finFr(info.fin);
    $('#key').textContent = code;
    $('#dlBtn').href = '/api/telecharger?' + (/^DZ-/.test(code) ? 'c=' : 'cle=') + encodeURIComponent(code);
    var dl = location.origin + '/api/telecharger?' + (/^DZ-/.test(code) ? 'c=' : 'cle=') + encodeURIComponent(code);
    $('#cmdMac').textContent = 'curl -fL "' + dl + '" -o /tmp/diizzy.zip && rm -rf /tmp/diizzy && ditto -x -k /tmp/diizzy.zip /tmp/diizzy && bash "/tmp/diizzy/Diizzy Edit/install_mac.sh"';
    $('#copyMac').onclick = function () {
      (navigator.clipboard ? navigator.clipboard.writeText($('#cmdMac').textContent) : Promise.reject()).then(function () { toast('Commande copiée ✓'); }, function () {
        var r = document.createRange(); r.selectNodeContents($('#cmdMac')); var s = getSelection(); s.removeAllRanges(); s.addRange(r); toast('Commande sélectionnée : fais Cmd+C');
      });
    };
    if (/^DZ-/.test(code)) $('#guideLink').href = 'installation#' + code;
    $('#key').classList.toggle('short', code.length < 30);
    $('#fb').href = 'https://wa.me/221773344537?text=' + encodeURIComponent('Salut Diizzy Studio ! Voici mon avis sur Diizzy Edit : ');
    $('#copy').onclick = function () {
      (navigator.clipboard ? navigator.clipboard.writeText(code) : Promise.reject()).then(function () { toast('Code copié ✓'); }, function () {
        var r = document.createRange(); r.selectNodeContents($('#key')); var s = getSelection(); s.removeAllRanges(); s.addRange(r); toast('Code sélectionné : fais Ctrl+C');
      });
    };
  }

  var h = decodeURIComponent((location.hash || '').replace(/^#(k=)?/, '')).replace(/\s+/g, '');
  var c = court(h);
  if (c) {
    fetch('/api/activation?court=' + encodeURIComponent(c), { cache: 'no-store' })
      .then(function (r) { return r.json(); })
      .then(function (r) { afficher(c, r.ok ? r : null); })
      .catch(function () { afficher(c, null); });
  } else {
    afficher(h, parseLongue(h));
  }

  var isMac = /Mac/i.test(navigator.platform || navigator.userAgent);
  function os(o) { $('#osWin').hidden = o !== 'win'; $('#osMac').hidden = o !== 'mac'; document.querySelectorAll('.os-btn').forEach(function (b) { b.classList.toggle('active', b.dataset.os === o); }); }
  document.querySelectorAll('.os-btn').forEach(function (b) { b.onclick = function () { os(b.dataset.os); }; });
  os(isMac ? 'mac' : 'win');
})();
