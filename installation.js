// Guide d'installation : onglets Windows / Mac et commande Terminal (Mac)
// avec le code d'activation de la personne (lu dans l'adresse : /installation#DZ-…)
(function () {
  var $ = function (s) { return document.querySelector(s); };
  function toast(t) { var el = $('#toast'); if (!el) return; el.textContent = t; el.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(function () { el.classList.remove('show'); }, 2200); }
  function copier(txt, el) {
    (navigator.clipboard ? navigator.clipboard.writeText(txt) : Promise.reject()).then(function () { toast('Copié ✓'); }, function () {
      var r = document.createRange(); r.selectNodeContents(el); var s = getSelection(); s.removeAllRanges(); s.addRange(r); toast('Sélectionné : fais Cmd+C');
    });
  }
  function normCode(s) {
    var t = String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (t.indexOf('DZ') === 0) t = t.slice(2);
    return t.length === 12 ? 'DZ-' + t.slice(0, 4) + '-' + t.slice(4, 8) + '-' + t.slice(8) : '';
  }
  function commande(code) {
    var url = location.origin + '/api/telecharger?c=' + (code || 'TON-CODE');
    return 'curl -fL "' + url + '" -o /tmp/diizzy.zip && rm -rf /tmp/diizzy && ditto -x -k /tmp/diizzy.zip /tmp/diizzy && bash "/tmp/diizzy/Diizzy Edit/install_mac.sh"';
  }
  var input = $('#codeIn');
  function maj() {
    var c = normCode(input.value);
    $('#cmdMac').textContent = commande(c);
    $('#copyMac').disabled = !c;
    $('#copyMac').textContent = c ? 'Copier la commande' : 'Colle d’abord ton code';
  }
  var h = decodeURIComponent((location.hash || '').replace(/^#(c=)?/, ''));
  if (normCode(h)) { input.value = normCode(h); $('#codeLine').hidden = true; }
  input.addEventListener('input', maj);
  maj();
  $('#copyMac').onclick = function () { copier($('#cmdMac').textContent, $('#cmdMac')); };
  $('#copyFix').onclick = function () { copier($('#cmdFix').textContent, $('#cmdFix')); };

  var isMac = /Mac/i.test(navigator.platform || navigator.userAgent);
  function os(o) {
    $('#gWin').hidden = $('#hWin').hidden = o !== 'win';
    $('#gMac').hidden = $('#hMac').hidden = o !== 'mac';
    document.querySelectorAll('.os-btn').forEach(function (b) { b.classList.toggle('active', b.dataset.os === o); });
  }
  document.querySelectorAll('.os-btn').forEach(function (b) { b.onclick = function () { os(b.dataset.os); }; });
  os(/[?&#]os=mac/.test(location.href) || isMac ? 'mac' : 'win');
})();
