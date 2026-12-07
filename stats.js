/* Diizzy Edit — mesure d'audience anonyme (aucun cookie, aucune adresse IP enregistrée). */
(function () {
  try {
    if (navigator.doNotTrack === '1' || /^(localhost|127\.)/.test(location.hostname) || location.protocol === 'file:') return;
    var body = JSON.stringify({ p: location.pathname, r: document.referrer || '' });
    if (navigator.sendBeacon) navigator.sendBeacon('/api/visite', new Blob([body], { type: 'application/json' }));
    else fetch('/api/visite', { method: 'POST', body: body, headers: { 'Content-Type': 'application/json' }, keepalive: true });
  } catch (e) { /* rien */ }
})();
