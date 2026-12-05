/* Diizzy Edit — navigation, animations au défilement, panneau animé */
(function () {
  var doc = document.documentElement;
  var reduce = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  doc.classList.add('js');

  /* ---------- menu mobile */
  var toggle = document.querySelector('.nav-toggle');
  var links = document.getElementById('nav-links');
  function setMenu(open) {
    links.classList.toggle('open', open);
    toggle.classList.toggle('open', open);
    toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
    toggle.setAttribute('aria-label', open ? 'Fermer le menu' : 'Ouvrir le menu');
    document.body.classList.toggle('menu-open', open);
  }
  toggle.addEventListener('click', function () { setMenu(!links.classList.contains('open')); });
  links.addEventListener('click', function (e) { if (e.target.closest('a')) setMenu(false); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') setMenu(false); });
  window.addEventListener('resize', function () { if (window.innerWidth > 900) setMenu(false); });

  /* ---------- en-tête compact, barre de progression, bouton haut, barre d'achat */
  var header = document.getElementById('header');
  var bar = document.getElementById('progress');
  var toTop = document.getElementById('toTop');
  var buybar = document.getElementById('buybar');
  var tarif = document.getElementById('tarif');
  var ticking = false;
  function onScroll() {
    var y = window.scrollY;
    var max = doc.scrollHeight - window.innerHeight;
    header.classList.toggle('scrolled', y > 10);
    bar.style.transform = 'scaleX(' + (max > 0 ? y / max : 0) + ')';
    toTop.classList.toggle('show', y > 700);
    var r = tarif.getBoundingClientRect();
    var tarifVisible = r.top < window.innerHeight && r.bottom > 0;
    buybar.classList.toggle('show', y > 500 && !tarifVisible);
    ticking = false;
  }
  window.addEventListener('scroll', function () {
    if (!ticking) { window.requestAnimationFrame(onScroll); ticking = true; }
  }, { passive: true });
  onScroll();

  /* ---------- lien actif dans le menu */
  var spies = Array.prototype.slice.call(document.querySelectorAll('[data-spy]'));
  if ('IntersectionObserver' in window) {
    var secObs = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (!en.isIntersecting) return;
        var id = '#' + en.target.id;
        spies.forEach(function (a) { a.classList.toggle('active', a.getAttribute('href') === id); });
      });
    }, { rootMargin: '-45% 0px -50% 0px' });
    spies.forEach(function (a) {
      var s = document.querySelector(a.getAttribute('href'));
      if (s) secObs.observe(s);
    });
  }

  /* ---------- apparition au défilement */
  var items = document.querySelectorAll('.reveal');
  if (reduce || !('IntersectionObserver' in window)) {
    items.forEach(function (el) { el.classList.add('in'); });
  } else {
    var obs = new IntersectionObserver(function (entries) {
      entries.forEach(function (en) {
        if (en.isIntersecting) { en.target.classList.add('in'); obs.unobserve(en.target); }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
    items.forEach(function (el) { obs.observe(el); });
  }

  /* ---------- panneau du plugin : les curseurs bougent tout seuls */
  var sliders = document.querySelectorAll('.panel .ps');
  var tabs = document.querySelectorAll('.panel-tabs span');
  var scenes = [
    { tab: 0, v: [60, 45, 35, 50] },
    { tab: 0, v: [80, 62, 48, 58] },
    { tab: 1, v: [40, 70, 55, 66] },
    { tab: 2, v: [70, 30, 60, 42] }
  ];
  var sceneI = 0;
  function play() {
    var s = scenes[sceneI % scenes.length];
    tabs.forEach(function (t, i) { t.classList.toggle('on', i === s.tab); });
    sliders.forEach(function (el, i) {
      var v = s.v[i];
      el.querySelector('.fill').style.setProperty('--v', v + '%');
      el.querySelector('output').textContent = v;
    });
    sceneI++;
  }
  if (!reduce && sliders.length) {
    var panel = document.querySelector('.panel');
    var timer = null;
    var pObs = new IntersectionObserver(function (en) {
      if (en[0].isIntersecting) { if (!timer) timer = setInterval(play, 2600); }
      else { clearInterval(timer); timer = null; }
    });
    pObs.observe(panel);
  }

  /* ---------- légère profondeur au survol de la photo (ordinateur) */
  var visual = document.querySelector('.hero-visual');
  if (!reduce && visual && window.matchMedia('(hover: hover) and (min-width: 901px)').matches) {
    visual.addEventListener('mousemove', function (e) {
      var r = visual.getBoundingClientRect();
      var x = (e.clientX - r.left) / r.width - 0.5;
      var y = (e.clientY - r.top) / r.height - 0.5;
      visual.style.setProperty('--rx', (y * -4).toFixed(2) + 'deg');
      visual.style.setProperty('--ry', (x * 5).toFixed(2) + 'deg');
    });
    visual.addEventListener('mouseleave', function () {
      visual.style.setProperty('--rx', '0deg');
      visual.style.setProperty('--ry', '0deg');
    });
  }

  document.getElementById('year').textContent = new Date().getFullYear();
})();
