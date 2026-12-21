/* Diizzy Edit — panneau Photoshop (format « extension » CEP).
 * Le panneau exporte l'image visible dans un fichier temporaire, le moteur
 * local la retouche, puis le résultat est posé sur un NOUVEAU calque. */
const ENGINE = 'http://127.0.0.1:47821';
const PREFIX = 'Diizzy Edit · ';
const ENGINE_VERSION = '1.0.0';
const IS_MAC = (() => { try { return process.platform === 'darwin'; } catch (e) { return navigator.platform.indexOf('Mac') === 0; } })();
const ENGINE_BUILD = '16'; // numéro interne : un moteur plus ancien est redémarré

function jsx(code) {
  return new Promise((resolve, reject) => {
    window.__adobe_cep__.evalScript(code, (res) => {
      if (res === undefined || res === null || res === 'EvalScript error.') { reject(new Error('Photoshop n\'a pas répondu (script).')); return; }
      if (String(res).indexOf('ERR|') === 0) { reject(new Error(String(res).slice(4))); return; }
      resolve(String(res));
    });
  });
}
const q = (s) => JSON.stringify(String(s));
// Photoshop (surtout sur Mac, sous Rosetta) peut refuser une opération s'il est
// encore occupé : on réessaie deux fois avant d'afficher une erreur.
async function jsxRetry(code, tries = 3) {
  let last;
  for (let i = 0; i < tries; i++) {
    try { return await jsx(code); }
    catch (e) { last = e; if (!/refus|g[ée]n[ée]rale|general|pas répondu/i.test(String(e.message || e))) throw e; await new Promise(r => setTimeout(r, 700 * (i + 1))); }
  }
  throw last;
}

/* ------------------------------------------------------------ état */
const values = {};
const files = {};        // fichiers choisis (référence, LUT)
const hslStore = {};     // réglages HSL par couleur
let busy = false;

// Onglets retirés de l'interface (le code moteur reste, pour une future version)
const HIDDEN_MODULES = ['lunettes'];
MODULE_DEFS = MODULE_DEFS.filter(m => HIDDEN_MODULES.indexOf(m.id) < 0);

MODULE_DEFS.forEach(m => {
  values[m.id] = {};
  m.controls.forEach(c => { if (c.k) values[m.id][c.k] = c.d !== undefined ? c.d : (c.t === 's' ? c.opts[0][0] : (c.t ? '' : 0)); });
});

/* ------------------------------------------------------------ UTF-8 */
function utf8Encode(str) {
  if (typeof TextEncoder !== 'undefined') return new TextEncoder().encode(str);
  const s = unescape(encodeURIComponent(str));
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
function utf8Decode(bytes) {
  if (typeof TextDecoder !== 'undefined') return new TextDecoder('utf-8').decode(bytes);
  let s = '';
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 8192));
  return decodeURIComponent(escape(s));
}

/* ------------------------------------------------------------ interface */
function msg(text, kind) {
  const el = document.getElementById('message');
  el.textContent = text || '';
  el.className = kind || '';
}
// ---- temps restant : appris à chaque retouche sur CET ordinateur
function fmtDur(s) {
  s = Math.max(1, Math.round(s));
  return s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + String(s % 60).padStart(2, '0') + ' s';
}
const ETA = {
  get(k, def) { try { const v = Number(localStorage.getItem('dz_eta_' + k)); return v > 0 ? v : def; } catch (e) { return def; } },
  learn(k, v) { if (!(v > 0) || !isFinite(v)) return; try { const o = ETA.get(k, 0); localStorage.setItem('dz_eta_' + k, String(o ? o * 0.6 + v * 0.4 : v)); } catch (e) { /* rien */ } },
  // texte « ≈ 25 s restantes » ; barre de progression réelle
  show(label, elapsed, total) {
    const left = total - elapsed;
    const txt = left > 2 ? `≈ ${fmtDur(left)} restantes` : 'encore un instant…';
    msg(`${label} ${txt}`);
    setProgress(Math.min(0.97, elapsed / Math.max(1, total)));
  }
};
function setProgress(f) {
  const b = document.querySelector('#progress .bar'); if (!b) return;
  if (f === null) { b.style.animation = ''; b.style.width = ''; return; }
  b.style.animation = 'none'; b.style.transition = 'width 0.5s linear'; b.style.width = Math.round(f * 100) + '%';
}

function setBusy(b, text) {
  busy = b;
  if (!b) setProgress(null);
  document.getElementById('progress').classList.toggle('hidden', !b);
  document.querySelectorAll('button').forEach(x => { x.disabled = b; });
  if (text) msg(text);
}

// En-tête aux couleurs de Diizzy Studio (marque « ZZ » + nom du plugin)
const LOGO_VB = '0 0 551.5 258.0';
const WORD_VB = '0 0 810.0 403.5';
const WORD_SVG = '<path fill="#10495A" fill-rule="evenodd" d="M483.2,271.8L482.0,272.8 L482.0,393.5 L483.2,394.8 L523.8,394.8 L524.8,392.8 L524.5,272.5 L523.8,271.8Z M555.0,241.2L554.5,241.8 L554.5,270.5 L553.5,271.8 L541.0,271.8 L540.0,273.0 L540.0,301.2 L541.0,302.0 L553.5,302.0 L554.5,303.0 L554.8,360.8 L555.8,368.8 L558.8,378.2 L563.0,385.0 L568.2,390.0 L575.0,393.8 L581.2,395.8 L591.5,397.2 L607.5,397.0 L618.8,395.0 L620.0,393.2 L620.0,364.2 L619.5,363.8 L615.8,364.2 L607.2,364.2 L604.0,363.5 L602.2,362.8 L599.2,360.0 L597.8,356.5 L597.2,352.5 L597.2,303.5 L598.5,302.0 L618.0,302.0 L619.0,301.2 L619.0,273.0 L617.8,271.8 L597.2,271.8 L596.2,271.0 L596.0,242.0 L595.2,241.2Z M196.2,228.5L195.5,229.5 L195.8,394.5 L313.0,394.5 L313.5,393.5 L313.5,359.8 L312.8,359.0 L242.8,359.0 L241.5,358.0 L241.5,328.5 L242.2,327.8 L303.5,327.8 L304.2,327.0 L304.0,294.0 L242.5,293.8 L241.5,292.8 L241.8,265.0 L243.8,264.2 L313.0,264.2 L313.5,263.5 L313.5,229.8 L313.0,228.8Z M461.2,226.5L419.8,226.2 L419.0,226.8 L419.0,285.8 L418.2,287.0 L416.5,285.5 L414.0,282.0 L410.0,278.2 L402.0,273.2 L396.2,271.0 L389.8,269.5 L386.0,269.0 L373.8,269.2 L365.8,271.2 L360.8,273.2 L356.8,275.5 L351.5,279.2 L345.2,285.5 L340.5,292.2 L337.2,298.5 L334.5,305.5 L331.5,318.5 L330.5,329.2 L330.5,337.8 L331.5,348.5 L334.5,361.2 L339.8,373.2 L345.8,381.8 L352.0,387.8 L357.0,391.2 L363.5,394.5 L372.8,397.0 L377.0,397.5 L385.8,397.5 L391.2,396.8 L399.8,394.2 L406.5,390.8 L411.2,387.2 L419.0,378.8 L420.0,380.2 L421.5,393.5 L423.0,394.8 L460.5,394.8 L461.5,394.0Z M393.5,301.2L400.2,301.2 L403.2,302.0 L406.8,303.5 L409.8,305.5 L413.8,309.8 L416.2,314.0 L418.5,320.2 L419.5,325.2 L419.5,341.2 L418.5,346.2 L416.2,352.5 L413.5,357.0 L409.0,361.5 L405.2,363.8 L400.0,365.2 L392.2,365.0 L389.2,364.0 L384.8,361.5 L380.8,357.5 L377.8,352.8 L375.2,345.8 L374.2,340.2 L374.2,326.0 L375.2,320.8 L377.8,313.8 L381.5,308.0 L384.8,305.0 L389.8,302.2Z M251.5,64.2L249.8,65.8 L249.2,68.0 L249.5,170.8 L250.5,172.0 L252.5,172.8 L290.0,172.5 L291.5,171.0 L292.2,169.2 L292.0,66.8 L291.0,65.0 L289.5,64.2Z M183.2,64.5L181.5,66.5 L181.5,170.2 L183.0,172.2 L185.2,172.2 L186.2,172.8 L222.0,172.5 L223.5,171.5 L224.2,170.0 L224.0,66.2 L222.5,64.5 L221.8,64.2Z M663.5,20.0L661.8,22.0 L661.8,24.0 L662.5,25.8 L711.5,107.0 L711.5,169.2 L712.5,171.5 L714.8,172.8 L751.5,172.5 L753.8,170.5 L754.0,169.5 L754.2,106.5 L803.5,25.0 L804.0,23.8 L803.5,21.2 L802.5,20.2 L800.8,19.5 L765.0,19.5 L763.2,20.2 L761.0,23.5 L756.2,33.0 L753.8,37.0 L751.2,42.5 L733.8,75.2 L732.5,75.8 L731.2,74.2 L702.8,20.5 L700.5,19.5 L664.5,19.5Z M265.0,7.5L262.5,8.2 L256.5,11.2 L253.2,14.0 L250.2,17.8 L248.5,21.2 L247.2,26.0 L247.0,31.2 L247.8,35.8 L250.2,41.8 L252.2,44.5 L254.8,47.0 L258.2,49.5 L261.5,51.0 L266.5,52.2 L273.0,52.5 L276.8,52.0 L280.0,51.0 L285.8,47.8 L290.8,42.5 L293.2,37.5 L294.2,33.5 L294.2,25.8 L293.5,22.8 L291.8,18.8 L289.0,14.8 L283.0,10.0 L279.8,8.5 L275.2,7.2Z M194.8,8.2L190.2,10.2 L186.8,12.8 L183.5,16.2 L181.0,20.5 L179.5,25.2 L179.2,27.5 L179.5,34.0 L181.0,39.0 L183.5,43.2 L187.2,47.2 L193.8,51.0 L200.5,52.5 L205.8,52.5 L212.2,51.0 L215.8,49.2 L219.5,46.5 L222.5,43.0 L225.2,38.0 L226.5,32.5 L226.5,26.8 L225.2,21.5 L222.0,15.8 L217.5,11.5 L214.0,9.5 L207.0,7.2 L198.8,7.2Z M7.5,6.5L6.5,7.5 L6.0,9.0 L6.0,169.8 L6.5,170.8 L9.0,172.8 L77.5,172.8 L89.8,171.8 L104.0,168.8 L115.2,164.8 L124.2,160.0 L131.8,154.8 L135.8,151.2 L142.0,144.5 L147.0,137.2 L150.2,131.2 L154.0,122.0 L156.2,114.0 L158.0,104.2 L158.8,94.5 L158.2,75.5 L157.0,66.8 L155.2,59.0 L152.0,49.5 L149.2,43.5 L145.0,36.5 L139.0,29.0 L130.0,21.2 L124.8,17.8 L119.0,14.8 L107.0,10.2 L95.0,7.5 L80.2,6.0 L9.2,6.0Z M54.8,42.0L73.8,42.0 L84.2,44.0 L90.2,46.2 L96.8,50.2 L102.0,55.5 L104.8,59.5 L108.5,68.0 L110.5,77.2 L111.2,85.8 L111.2,93.0 L110.2,102.0 L107.5,112.0 L103.0,120.5 L97.0,127.0 L90.5,131.5 L84.2,134.2 L75.8,136.2 L69.5,136.8 L55.8,136.8 L53.2,136.0 L52.2,134.2 L52.2,44.2 L54.0,42.2Z"/><path fill="#F2A710" fill-rule="evenodd" d="M491.2,219.5L488.5,221.0 L483.8,225.5 L482.0,228.0 L480.5,231.5 L479.5,236.5 L479.8,240.8 L480.8,245.2 L482.8,249.2 L488.0,254.8 L491.5,256.8 L495.2,258.0 L505.2,258.2 L512.5,255.8 L518.8,249.8 L520.5,246.8 L521.8,243.2 L522.2,240.8 L522.2,234.5 L520.0,228.2 L518.0,225.2 L515.2,222.5 L512.5,220.5 L507.8,218.5 L504.2,217.8 L497.2,217.8Z M488.5,167.5L488.8,171.2 L491.5,172.8 L637.0,172.8 L640.2,171.2 L641.0,167.5 L640.8,134.5 L639.8,132.2 L637.0,131.2 L566.5,131.0 L565.5,130.2 L544.2,95.0 L542.0,93.2 L539.5,93.2 L537.8,94.8 L532.5,102.2 L528.2,109.2 L524.0,114.8 L517.0,125.8Z M315.0,168.2L315.0,170.2 L316.5,172.2 L318.8,172.8 L464.2,172.8 L466.8,171.5 L467.5,167.8 L467.2,134.0 L464.8,131.8 L393.8,131.8 L392.8,131.0 L370.5,94.2 L369.2,93.2 L366.2,93.0 L364.2,94.5 L361.0,99.8 L359.8,101.0 L354.5,109.5 L352.8,111.5 L332.2,142.5 L330.5,144.5Z M488.5,58.8L489.0,60.0 L490.8,61.0 L562.2,61.2 L564.5,64.0 L584.8,97.8 L586.8,99.8 L589.2,100.0 L592.0,97.5 L640.0,26.2 L640.8,22.8 L640.0,21.0 L638.2,20.2 L490.5,20.2 L489.0,21.5 L488.2,23.0Z M315.0,58.8L315.8,60.5 L318.8,61.2 L387.5,61.2 L389.2,61.8 L391.8,65.0 L392.8,67.2 L411.5,97.8 L414.0,99.8 L415.8,99.8 L418.2,97.8 L420.2,95.0 L421.0,93.2 L422.2,92.0 L446.0,56.2 L466.5,26.5 L467.2,25.0 L467.2,22.8 L466.5,21.5 L464.8,20.2 L317.0,20.2 L315.0,22.5Z"/>';
const LOGO_SVG = '<path fill="#10495A" fill-rule="evenodd" d="M293.5,251.5 L293.5,253.5 L294.5,255.5 L296.8,257.5 L298.2,258.0 L547.8,257.8 L548.8,257.2 L550.8,255.2 L551.5,253.0 L551.5,193.5 L550.5,191.0 L548.8,189.2 L547.0,188.5 L426.0,188.2 L425.2,187.8 L422.2,183.2 L422.0,182.2 L420.2,180.0 L413.8,168.8 L412.5,167.2 L411.0,164.2 L407.8,159.5 L402.8,150.8 L401.5,149.2 L399.8,145.8 L393.5,136.2 L391.8,132.8 L390.8,131.8 L388.5,127.5 L385.8,124.2 L383.5,123.2 L381.8,123.2 L379.2,124.0 L377.8,125.5 L372.0,134.2 L370.2,136.2 L360.0,152.0 L358.5,153.8 L358.0,155.0 L341.5,178.8 L340.8,180.5 L336.0,187.0 L321.8,208.5 L318.5,212.8 L318.0,214.0 L306.2,231.0 L299.5,241.5 L295.2,247.2 L294.2,249.0Z M0.0,251.0 L0.2,254.5 L1.2,256.0 L3.8,257.8 L6.2,258.0 L254.2,257.8 L256.8,256.0 L258.0,253.2 L258.0,193.5 L256.5,190.5 L254.8,189.2 L251.2,188.8 L132.8,188.8 L130.0,185.5 L129.2,183.8 L124.5,176.5 L123.8,174.8 L93.8,125.2 L90.8,123.0 L87.5,123.0 L85.0,124.2 L81.2,129.2 L80.8,130.5 L77.8,134.5 L56.2,167.0 L48.2,178.2 L45.8,182.5 L36.5,195.8 L36.0,197.0 L26.2,211.0 L25.8,212.2 L22.2,217.0 L17.0,225.2 L15.2,227.2 L1.2,248.2Z M293.2,63.8 L294.2,66.5 L295.2,67.8 L297.5,69.0 L299.0,69.2 L419.0,69.2 L420.0,70.0 L424.5,78.0 L425.8,79.5 L430.2,87.5 L432.2,90.2 L433.2,92.5 L435.0,94.8 L436.0,97.0 L438.0,99.8 L457.8,132.8 L460.2,134.8 L463.5,135.0 L466.5,133.5 L469.0,130.5 L469.5,129.2 L470.5,128.2 L475.5,120.2 L476.5,119.2 L492.0,95.8 L493.0,94.8 L493.5,93.5 L500.2,83.5 L502.0,81.5 L532.8,35.2 L535.0,32.5 L543.8,19.0 L546.8,15.0 L551.2,7.8 L551.5,5.0 L551.0,3.0 L550.2,2.0 L547.2,0.0 L297.8,0.0 L295.2,1.5 L294.2,2.8 L293.2,5.2Z M0.0,64.8 L0.8,66.8 L2.8,68.8 L5.8,69.8 L125.5,69.8 L128.0,72.8 L128.0,73.2 L132.8,80.5 L137.2,88.5 L140.2,92.8 L142.5,97.0 L148.2,106.0 L148.2,106.5 L151.2,110.8 L156.5,120.0 L157.8,121.5 L159.2,124.5 L164.8,133.0 L167.8,134.8 L170.0,134.8 L173.5,132.8 L178.2,125.5 L180.0,123.5 L190.2,107.8 L194.0,102.8 L196.5,98.5 L206.5,84.2 L246.5,24.5 L256.5,10.2 L258.0,6.8 L258.0,4.8 L257.0,2.5 L255.5,1.0 L253.8,0.0 L4.0,0.0 L1.2,2.0 L0.0,4.8Z"/><path fill="#F2A710" d="M267.5,95.0 L263.8,96.0 L259.0,98.0 L253.8,101.0 L248.2,106.0 L243.8,112.2 L241.2,117.8 L239.8,125.8 L239.8,132.0 L241.2,140.0 L243.5,145.2 L248.0,151.8 L253.8,157.0 L262.2,161.5 L267.0,162.8 L274.5,163.8 L283.2,163.0 L289.0,161.5 L294.0,159.2 L299.5,155.5 L304.8,150.2 L308.0,145.2 L308.2,144.0 L310.0,140.5 L311.8,132.2 L311.8,125.2 L310.0,117.2 L307.8,112.2 L303.5,106.2 L297.8,101.0 L294.8,99.5 L294.0,98.8 L287.8,96.0 L284.0,95.0 L279.5,94.5 L272.5,94.5 L270.2,95.0Z"/>';

function brandHeader() {
  const b = document.querySelector('header .brand');
  if (!b) return;
  b.innerHTML =
    '<span class="logo"><svg class="word" viewBox="' + WORD_VB + '" role="img" aria-label="Diizzy Edit">' + WORD_SVG + '</svg></span>' +
    '<div class="names"><div class="title">Retouche AI</div><div class="by">by Diizzy Studio</div></div>';
  document.title = 'Diizzy Edit · Diizzy Studio';
}

/* ------------------------------------------------------------ info-bulles (survol), comme dans Photoshop */
const TIPS_TAB = {
  peau: 'Retouche de la peau : boutons, taches, lissage, teint, cernes, brillances… La texture naturelle est gardée.',
  dodgeburn: 'Éclaircit et assombrit la peau par petites zones pour un modelé propre, comme un retoucheur pro.',
  visage: 'Yeux, dents, lèvres, sourcils, poches : les détails qui rendent un portrait vivant.',
  vetements: 'Repasse les plis, enlève poussières et taches, corrige ou change la couleur des habits.',
  cheveux: 'Définition des boucles, cheveux rebelles, netteté, volume et couleur des cheveux.',
  fond: 'Détourage, fond transparent, couleur unie, studio ou flou, et nettoyage du fond.',
  couleur: 'Balance des blancs, exposition, contraste, styles, couleurs sélectives et LUT.',
  exterieur: 'Pour les photos prises dehors : déboucher le sujet, ciel, végétation, lumière dorée.',
  rendu: 'Finition « magazine » : fond, détachement du sujet, traits HD, glow et virage couleur.',
  details: 'Mains et petits détails : imperfections, veines, ongles, netteté et bruit.'
};
const TIPS = {
  peau: {
    imperfections: 'Efface boutons, petits points et imperfections isolées, sans toucher au grain de peau.',
    garder_grains_beaute: 'Protège les grains de beauté : ils ne sont pas effacés avec les imperfections.',
    lissage: 'Adoucit la peau en gardant ses pores et sa texture. Plus fort = peau plus douce, sans effet « plastique ».',
    taches: 'Atténue les taches brunes (soleil, pigmentation) pour un teint plus égal.',
    acne: 'Calme l’acné en relief : petits boutons serrés et peau granuleuse.',
    marques: 'Estompe les marques rouges ou brunes laissées par l’acné.',
    cicatrices: 'Rend les cicatrices moins visibles en les fondant dans la peau.',
    pores: 'Resserre visuellement les pores trop marqués (nez, joues).',
    teint: 'Égalise les rougeurs et les zones plus foncées pour un teint homogène.',
    cernes: 'Éclaircit et neutralise la couleur des cernes sous les yeux.',
    rides: 'Adoucit rides et ridules sans les effacer complètement, pour rester naturel.',
    brillance: 'Réduit les reflets gras et brillants (front, nez, menton).',
    texture: 'Garde le grain réel de la peau après le lissage. Plus fort = plus de texture conservée.',
    finition: 'Aspect final de la peau : mat (sans brillance), satin (doux) ou éclatant (lumineux).',
    corps_force: 'Applique aussi la retouche de peau au cou, aux bras et au corps, avec cette force.',
    fs_visage: 'Séparation des fréquences sur le visage : traite séparément la texture et les couleurs. 0 = désactivée.',
    fs_visage_hf: 'Texture du visage : vers la gauche plus doux, vers la droite plus net.',
    fs_visage_bf: 'Unifie les couleurs et les ombres du visage sans toucher à la texture.',
    fs_corps: 'Séparation des fréquences sur la peau du corps. 0 = désactivée.',
    fs_corps_hf: 'Texture du corps : vers la gauche plus doux, vers la droite plus net.',
    fs_corps_bf: 'Unifie les couleurs de la peau du corps sans toucher à la texture.',
    grain_regenere: 'Ajoute un grain de peau fin et régulier, utile quand la peau est trop lisse ou floue.',
    sculpter: 'Sculpte les volumes du visage avec la lumière (effet contouring).',
    sculpt_traits: 'Met en valeur le nez, les yeux, la bouche et les pommettes.',
    sculpt_contours: 'Creuse légèrement les tempes, les joues et la mâchoire.'
  },
  dodgeburn: {
    micro: 'Unifie les petites ombres et taches de la peau, pore par pore, comme un D&B fait à la main.',
    lumieres: 'Éclaircit les zones qui captent la lumière : nez, front, pommettes, sous les yeux.',
    ombres: 'Assombrit les creux : tempes, joues, mâchoire, pour donner du relief.',
    eclat: 'Peau lumineuse « glossy » : un reflet doux sur le front, l’arête du nez, les pommettes et le menton, là où la lumière tombe déjà.',
    suivre_lumiere: 'Respecte la direction de la lumière de la photo pour un modelé crédible.',
    corps: 'Fait aussi le micro D&B sur la peau du corps.',
    corps_volume: 'Donne du volume aux épaules, à la poitrine, au ventre et aux bras.'
  },
  visage: {
    yeux_eclat: 'Blanchit le blanc des yeux (jaune et rouge enlevés), sans toucher à l’iris ni aux cils.',
    yeux_nettete: 'Renforce la netteté des yeux et des cils.',
    dents: 'Blanchit les dents en restant naturel (pas de blanc « néon »).',
    yeux_rouges: 'Supprime l’effet yeux rouges du flash.',
    veines_yeux: 'Efface les petites veines rouges dans le blanc de l’œil.',
    reflet_iris: 'Ajoute un petit point de lumière dans l’iris pour un regard vivant.',
    sourcils: 'Densifie et nettoie les sourcils.',
    levres: 'Ravive la couleur et la définition des lèvres.',
    poches: 'Atténue les poches sous les yeux.',
    harmonisation: 'Équilibre la lumière du visage quand un côté est plus sombre que l’autre.',
    symetrie: 'Corrige légèrement les petites asymétries du visage.'
  },
  vetements: {
    plis: 'Repasse le tissu : enlève les plis visibles en gardant la matière.',
    plis_fins: 'Lisse les petites froissures du tissu.',
    plis_profonds: 'Atténue les grands plis : taille, coudes, aisselles.',
    poussieres: 'Enlève poussières, peluches et petits poils sur les vêtements.',
    taches: 'Efface les taches sur les vêtements.',
    bords: 'Rend la silhouette des vêtements nette contre le fond.',
    protection_objets: 'Ne retouche pas les boutons, bijoux et montres.',
    correction_couleur: 'Corrige les couleurs du vêtement pour qu’elles soient fidèles.',
    texture: 'Renforce la texture du tissu (maille, jean, laine…).',
    luminosite: 'Éclaircit ou assombrit les vêtements.',
    teinte: 'Change la couleur du vêtement en tournant la teinte (en degrés).',
    saturation: 'Rend la couleur du vêtement plus vive ou plus douce.',
    couleur_cible: 'Donne au vêtement une couleur exacte (code #RRVVBB ou pastille). Posée sur un calque à part avec un masque modifiable.'
  },
  cheveux: {
    definition: 'Dessine mieux les boucles et les mèches.',
    rebelles: 'Efface les cheveux rebelles qui dépassent autour de la tête.',
    nettete: 'Renforce la netteté des cheveux.',
    volume: 'Donne plus de volume et de relief à la chevelure.',
    reflets: 'Enlève les reflets indésirables (brillances, dominantes).',
    teinte: 'Change la couleur des cheveux en tournant la teinte (en degrés).',
    saturation: 'Rend la couleur des cheveux plus vive ou plus douce.',
    couleur_cible: 'Donne aux cheveux une couleur exacte (code #RRVVBB ou pastille). Posée sur un calque à part avec un masque modifiable.'
  },
  fond: {
    mode: 'Que faire du fond : le rendre transparent, d’une couleur unie, studio, flou, ou le recolorer.',
    couleur: 'Couleur du nouveau fond (code #RRVVBB ou pastille).',
    flou: 'Force du flou du fond (effet portrait).',
    flou_type: 'Forme du flou : uniforme, objectif (bokeh, points lumineux en disques), mouvement (filé) ou zoom (radial).',
    eclairage: 'Ajoute un éclairage studio doux derrière le sujet.',
    contours: 'Précision du détourage autour des cheveux et des contours fins.',
    nettoyage: 'Enlève taches, plis et saletés du fond et l’uniformise.',
    unifier_eclairage: 'Corrige les coins sombres et les taches de lumière du fond.',
    anti_posterisation: 'Garde des dégradés lisses, sans bandes de couleur.',
    fond_cible: 'Couleur de fond à obtenir : même rendu sur toute une série de photos.',
    fond_cible_force: 'Force avec laquelle le fond est amené vers la couleur visée.',
    fond_luminosite: 'Éclaircit ou assombrit le fond actuel.',
    fond_saturation: 'Rend le fond actuel plus vif ou plus terne.',
    fond_teinte: 'Change la teinte du fond actuel (en degrés).'
  },
  couleur: {
    balance_auto: 'Corrige automatiquement la balance des blancs (couleurs trop jaunes ou trop bleues).',
    temperature: 'Rend l’image plus froide (bleue) ou plus chaude (jaune).',
    teinte: 'Corrige une dominante verte ou magenta.',
    lumiere_peau: 'Éclaircit ou assombrit uniquement la peau.',
    eclat_peau: 'Donne à la peau une lueur chaude et saine.',
    exposition_auto: 'Corrige automatiquement une photo trop sombre ou trop claire.',
    peau_cible: 'Luminosité à donner à la peau (0 = automatique) : même rendu sur toute une série.',
    exposition: 'Éclaircit ou assombrit toute l’image.',
    contraste_intelligent: 'Ajoute du contraste sans boucher les ombres ni brûler les lumières.',
    hautes_lumieres: 'Récupère ou renforce les zones les plus claires.',
    ombres: 'Débouche ou renforce les zones sombres.',
    noirs: 'Agit SEULEMENT sur les noirs : vers la droite des noirs plus denses et profonds, vers la gauche des noirs débouchés (aspect mat). Le reste de l’image ne bouge pas.',
    tons_peau: 'Harmonise les différentes teintes de peau de la photo.',
    clarte: 'Renforce le relief et le micro-contraste.',
    vibrance: 'Ravive les couleurs ternes sans saturer la peau.',
    saturation: 'Intensité de toutes les couleurs.',
    etalonnage: 'Style de couleur prêt à l’emploi : cinéma, chaud, froid, film mat, pastel, noir et blanc, et les ambiances LUT Diizzy Studio.',
    etalonnage_intensite: 'Force du style choisi.',
    hsl_couleur: 'Choisis la couleur à modifier avec les 3 curseurs ci-dessous.',
    hsl_teinte: 'Décale la couleur choisie (ex. un orange vers le rouge).',
    hsl_saturation: 'Rend la couleur choisie plus vive ou plus douce.',
    hsl_luminance: 'Rend la couleur choisie plus claire ou plus foncée.',
    reference: 'Choisis une photo modèle : ses couleurs sont reproduites sur ta photo.',
    correspondance: 'Force de la copie des couleurs de la photo de référence.',
    lut_texte: 'Charge un fichier LUT (.cube) pour appliquer un étalonnage.',
    lut_intensite: 'Force de la LUT appliquée.'
  },
  exterieur: {
    deboucher_sujet: 'Éclaircit les ombres sur le sujet (contre-jour, soleil dur).',
    expo_sujet: 'Éclaircit ou assombrit seulement la personne.',
    lumiere_visage: 'Ajoute une lumière douce sur le visage, comme un réflecteur.',
    dominante_peau: 'Enlève les reflets de couleur sur la peau (vert des arbres, orange, bleu).',
    temperature_sujet: 'Rend la personne plus chaude ou plus froide, sans toucher au décor.',
    expo_decor: 'Éclaircit ou assombrit seulement le décor.',
    saturation_decor: 'Rend les couleurs du décor plus vives ou plus douces.',
    temperature_decor: 'Rend le décor plus chaud ou plus froid (utile en lumière mixte).',
    ciel: 'Récupère un ciel trop blanc et le rend plus bleu.',
    verdure_teinte: 'Végétation : vers la gauche plus sèche, vers la droite plus émeraude.',
    verdure_saturation: 'Rend la végétation plus vive ou plus douce.',
    brume: 'Vers la droite enlève le voile et la brume ; vers la gauche en ajoute.',
    flou_decor: 'Floute le décor derrière le sujet (effet grande ouverture). Choisissez la forme du flou juste en dessous.',
    flou_type: 'Progressif : de plus en plus flou en s’éloignant du sujet. Objectif : bokeh. Uniforme : flou régulier. Mouvement : filé horizontal. Zoom : flou radial. Tilt-shift : effet maquette.',
    lumiere_doree: 'Ajoute une lumière chaude de fin de journée.',
    direction_lumiere: 'D’où vient la lumière dorée : gauche, droite ou haut.',
    vignettage: 'Vers la droite assombrit les bords ; vers la gauche les éclaircit.',
    bruit_iso: 'Réduit le grain des photos prises en faible lumière.'
  },
  rendu: {
    fond_sombre: 'Vers la droite : fond plus sombre (low-key). Vers la gauche : fond plus clair.',
    vignettage_sujet: 'Assombrit doucement autour du sujet pour attirer le regard.',
    noirs_profonds: 'Rend les noirs plus denses et profonds.',
    detacher_sujet: 'Sépare mieux le sujet du fond (lumière et contraste sur les bords).',
    clarte_sujet: 'Ajoute du relief et du micro-contraste au sujet uniquement.',
    traits_hd: 'Rend nets les yeux, cils, sourcils, lèvres et barbe.',
    peau_riche: 'Donne à la peau une couleur chaude, dense et riche.',
    glow_peau: 'Peau lumineuse et satinée, effet « glow ».',
    ombres_froides: 'Ajoute une touche bleutée dans les ombres.',
    lumieres_chaudes: 'Ajoute une touche dorée dans les lumières.'
  },
  details: {
    imperfections: 'Efface les petites imperfections des mains.',
    veines: 'Atténue les veines trop visibles sur les mains et les bras.',
    ongles: 'Nettoie les ongles et les cuticules.',
    cicatrices: 'Rend les petites cicatrices moins visibles.',
    nettete: 'Renforce la netteté des petits détails (bijoux, mains, tissu).',
    bruit: 'Réduit le grain de la photo.'
  }
};
const TIPS_UI = {
  presetSelect: ['Préréglages', 'Charge un ensemble de réglages tout prêt, ou enregistre les tiens pour les réutiliser.'],
  intensite: ['Intensité de la retouche', 'Dose globale de la retouche. 85 % garde un rendu naturel.'],
  btnBeforeAfter: ['Avant / Après', 'Compare ta photo avant et après la retouche.'],
  btnBatch: ['Traiter un dossier', 'Applique les réglages actuels à toutes les photos d’un dossier.'],
  pvToggle: ['Aperçu sur la photo', 'Activé : chaque réglage s’affiche tout de suite sur la photo, dans un calque provisoire. Clique « Appliquer » pour le garder.'],
  pvRefresh: ['Recharger', 'Recharge la photo active si l’aperçu ne suit pas.'],
  pvCompare: ['Avant / après de l’aperçu', 'Masque le calque d’aperçu provisoire pour voir la photo AVANT ces réglages. Reclique pour revoir l’après. Rien n’est appliqué.'],
  status: ['Moteur', 'État du moteur de retouche. Clique pour le redémarrer.'],
  diagRedo: ['Analyser à nouveau', 'Relance l’analyse de la photo active (utile après une retouche ou un recadrage).'],
  diagAuto: ['Analyse automatique', 'Activé : chaque photo ouverte dans Photoshop est analysée automatiquement.']
};

function initTips() {
  const tip = document.createElement('div'); tip.id = 'tip'; tip.setAttribute('role', 'tooltip');
  document.body.appendChild(tip);
  let timer = null, cur = null;
  const hide = () => { clearTimeout(timer); timer = null; cur = null; tip.classList.remove('show'); };
  function show(el) {
    const t = el.dataset.tip; if (!t) return;
    tip.innerHTML = (el.dataset.tipTitle ? '<b>' + el.dataset.tipTitle.replace(/[<&]/g, '') + '</b>' : '') + '<span>' + t.replace(/[<&]/g, '') + '</span>';
    tip.classList.add('show');
    const r = el.getBoundingClientRect(), W = document.documentElement.clientWidth, H = document.documentElement.clientHeight;
    const tw = tip.offsetWidth, th = tip.offsetHeight;
    let x = Math.min(Math.max(6, r.left), W - tw - 6);
    let y = r.bottom + 6; if (y + th > H - 6) y = Math.max(6, r.top - th - 6);
    tip.style.left = x + 'px'; tip.style.top = y + 'px';
  }
  document.addEventListener('mouseover', (e) => {
    const el = e.target.closest && e.target.closest('[data-tip]');
    if (el === cur) return;
    hide();
    if (!el || pv.dragging) return;
    cur = el; timer = setTimeout(() => show(el), 650);
  });
  document.addEventListener('mousedown', hide, true);
  document.addEventListener('wheel', hide, { passive: true, capture: true });
  window.addEventListener('blur', hide);
}

function setTip(el, title, text) { if (el && text) { el.dataset.tip = text; if (title) el.dataset.tipTitle = title; el.removeAttribute('title'); } }
function applyUiTips() {
  Object.keys(TIPS_UI).forEach(id => {
    const el = document.getElementById(id);
    // pour un curseur, la bulle s'affiche sur toute la ligne (titre + curseur)
    const target = el && el.type === 'range' && el.parentNode ? el.parentNode : el;
    setTip(target, TIPS_UI[id][0], TIPS_UI[id][1]);
  });
}

function buildUI() {
  brandHeader();
  const tabs = document.getElementById('tabs');
  const panels = document.getElementById('panels');
  MODULE_DEFS.forEach((m, i) => {
    const t = document.createElement('button');
    t.textContent = m.label;
    t.dataset.tab = m.id;
    t.addEventListener('click', () => showTab(m.id));
    setTip(t, m.label, TIPS_TAB[m.id]);
    tabs.appendChild(t);

    const p = document.createElement('div');
    p.className = 'panel';
    p.id = 'panel-' + m.id;
    m.controls.forEach(c => p.appendChild(buildControl(m, c)));

    if (m.id === 'fond') {
      const h = document.createElement('h3'); h.textContent = 'Supprimer des éléments'; p.appendChild(h);
      const hint = document.createElement('div'); hint.className = 'hint';
      hint.textContent = 'Entourez un objet, une personne ou une mèche avec le Lasso, puis cliquez « Supprimer la sélection » (remplissage IA de Photoshop).';
      p.appendChild(hint);
      const row = document.createElement('div'); row.className = 'actions';
      const b1 = mkButton('Supprimer la sélection', () => run(removeSelection));
      setTip(b1, 'Supprimer la sélection', 'Efface ce que tu as entouré au Lasso et reconstruit le fond (remplissage IA de Photoshop).');
      const b2 = mkButton('Effacer les passants', () => run(removePeople));
      setTip(b2, 'Effacer les passants', 'Détecte et efface les personnes à l’arrière-plan.');
      row.appendChild(b1); row.appendChild(b2);
      p.appendChild(row);
    }
    const act = document.createElement('div'); act.className = 'actions';
    const rst = mkButton('Réinitialiser', () => resetModule(m));
    setTip(rst, 'Réinitialiser', 'Remet tous les réglages de cet onglet à zéro.');
    act.appendChild(rst);
    const apply = mkButton('Appliquer ' + m.label, () => { pv.applyIds = [m.id]; pv.applyLayer = m.layer; run(applyModulesRun); });
    apply.className = 'primary';
    setTip(apply, 'Appliquer', 'Rend la retouche de cet onglet définitive : elle est posée sur un vrai calque « Diizzy Edit » dans Photoshop.');
    act.appendChild(apply);
    p.appendChild(act);
    panels.appendChild(p);
    if (i === 0) showTab(m.id);
  });

  const sel = document.getElementById('presetSelect');
  Object.keys(allPresets()).forEach(name => {
    const o = document.createElement('option'); o.value = name; o.textContent = 'Préréglage : ' + name; sel.appendChild(o);
  });
  const save = document.createElement('option'); save.value = '__save'; save.textContent = '＋ Enregistrer les réglages actuels…'; sel.appendChild(save);
  sel.addEventListener('change', () => {
    if (sel.value === '__save') { saveCustomPreset(); sel.selectedIndex = 0; return; }
    pv.touched = true;
    loadPreset(sel.value);
  });
  loadPreset(sel.value);

  const quick = document.querySelector('.quick');
  buildPreviewBox(quick);

  // Curseur « Intensité » : opacité du calque de retouche (dosage naturel)
  const iw = document.createElement('div'); iw.className = 'ctl';
  let inten = 85;
  try { inten = Number(localStorage.getItem('eclat_intensite') || 85); } catch (e) { /* défaut */ }
  iw.innerHTML = '<label><span>Intensité de la retouche</span><span class="v">' + inten + ' %</span></label>';
  const ir = document.createElement('input'); ir.type = 'range'; ir.min = 10; ir.max = 100; ir.value = inten; ir.id = 'intensite';
  ir.addEventListener('input', () => { iw.querySelector('.v').textContent = ir.value + ' %'; try { localStorage.setItem('eclat_intensite', ir.value); } catch (e) { /* rien */ } });
  ir.addEventListener('change', () => { if (pv.canvasShown) jsx(`eclatSetPreviewOpacity(${q(PV_LAYER)}, ${Number(ir.value)})`).catch(() => {}); });
  iw.appendChild(ir);
  quick.insertBefore(iw, document.getElementById('btnAuto'));

  // « Retouche en 1 clic » retirée à la demande du photographe : le panneau
  // ne garde que le réglage manuel (onglets + bouton « Appliquer » de chaque module)
  const ba = document.getElementById('btnAuto');
  if (ba) ba.style.display = 'none';

  document.getElementById('btnBeforeAfter').addEventListener('click', () => run(toggleBeforeAfter));
  // Studio : grande fenêtre (réglages à gauche, photos à droite) pour retoucher plusieurs photos
  if (!window.STUDIO) {
    const sb = document.createElement('button');
    sb.id = 'btnStudio'; sb.className = 'primary'; sb.textContent = 'Ouvrir le Studio (plusieurs photos)';
    setTip(sb, 'Studio', 'Ouvre une grande fenêtre : importez vos photos, retouchez-les avec l’aperçu en direct, puis « Confirmer » les ouvre dans Photoshop.');
    sb.addEventListener('click', () => { try { window.__adobe_cep__.requestOpenExtension('com.eclat.retouche.studio', ''); } catch (e) { msg('Studio indisponible : ' + e.message, 'err'); } });
    quick.insertBefore(sb, document.getElementById('btnAuto'));
  }
  // « Traiter un dossier » retiré : le traitement par lot se fait dans le Studio
  const bb = document.getElementById('btnBatch'); if (bb) bb.remove();
}

function mkButton(text, fn) {
  const b = document.createElement('button'); b.textContent = text; b.addEventListener('click', fn); return b;
}

function showTab(id) {
  document.querySelectorAll('#tabs button').forEach(b => b.classList.toggle('active', b.dataset.tab === id));
  document.querySelectorAll('.panel').forEach(p => p.classList.toggle('active', p.id === 'panel-' + id));
  if (typeof pv !== 'undefined' && pv.on) schedulePreview(150);
}

function buildControl(m, c) {
  const wrap = document.createElement('div');
  if (c.h) { const h = document.createElement('h3'); h.textContent = c.h; return h; }
  if (c.n) { const d = document.createElement('p'); d.className = 'note'; d.textContent = c.n; return d; }
  if (c.t === 'a') {   // bouton d'action Photoshop (ex. calques Dodge & Burn)
    const b = mkButton(c.l, async () => {
      try {
        const r = await jsx(`${c.act}()`);
        if (String(r).indexOf('ERR') === 0) msg(String(r).split('|')[1] || r, 'err');
        else msg(c.ok || String(r).split('|')[1] || 'Fait.', 'ok');
      } catch (e) { msg('Erreur : ' + e.message, 'err'); }
    });
    b.className = 'action';
    setTip(b, c.l, 'Crée un groupe de calques Dodge & Burn prêt à peindre au pinceau (blanc = éclaircir, noir = assombrir).');
    return b;
  }
  wrap.className = 'ctl';
  setTip(wrap, c.l, (TIPS[m.id] || {})[c.k]);
  const label = document.createElement('label');
  const name = document.createElement('span');
  name.textContent = c.l;
  if (c.b) { const b = document.createElement('span'); b.className = 'badge'; b.textContent = 'bêta'; name.appendChild(b); }
  label.appendChild(name);
  wrap.appendChild(label);
  const id = `ctl-${m.id}-${c.k}`;

  if (!c.t) {
    const eye = document.createElement('span'); eye.setAttribute('role', 'button'); eye.className = 'eye';
    eye.innerHTML = EYE_SVG; eye.dataset.mod = m.id; eye.dataset.key = c.k;
    setTip(eye, 'Avant / après de ce réglage', 'Montre la photo SANS ce réglage seulement (les autres restent), le temps de comparer. Reclique pour revoir l’après. Rien n’est appliqué.');
    eye.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); if (busy) return; if (pv.on) toggleSolo(m.id, c.k, c.d !== undefined ? c.d : 0, c.l); else toggleModuleEye(m.id, m.label); });
    label.appendChild(eye);
    const v = document.createElement('span'); v.className = 'v'; label.appendChild(v);
    const r = document.createElement('input');
    r.type = 'range'; r.min = c.min !== undefined ? c.min : 0; r.max = c.max !== undefined ? c.max : 100; r.step = 1;
    r.id = id;
    r.value = values[m.id][c.k];
    v.textContent = r.value;
    r.addEventListener('input', () => {
      v.textContent = r.value;
      pv.dragging = true;
      setValue(m.id, c.k, Number(r.value));
    });
    r.addEventListener('change', () => { pv.dragging = false; clearTimeout(pv.timer); pv.timer = null; schedulePreview(0); });
    r.addEventListener('dblclick', () => { r.value = c.d || 0; v.textContent = r.value; setValue(m.id, c.k, Number(r.value)); });
    wrap.appendChild(r);
  } else if (c.t === 'b') {
    const cb = document.createElement('input'); cb.type = 'checkbox'; cb.id = id;
    cb.checked = values[m.id][c.k] !== false;
    cb.addEventListener('change', () => setValue(m.id, c.k, cb.checked));
    label.insertBefore(cb, label.firstChild);
    label.style.justifyContent = 'flex-start'; label.style.gap = '6px';
  } else if (c.t === 's') {
    const s = document.createElement('select'); s.id = id;
    c.opts.forEach(([val, txt]) => { const o = document.createElement('option'); o.value = val; o.textContent = txt; s.appendChild(o); });
    s.value = values[m.id][c.k];
    s.addEventListener('change', () => {
      setValue(m.id, c.k, s.value);
      if (c.k === 'hsl_couleur') refreshHslSliders();
    });
    wrap.appendChild(s);
  } else if (c.t === 'c') {
    const inp = document.createElement('input'); inp.type = 'text'; inp.id = id; inp.placeholder = '#RRVVBB (vide = aucun)';
    inp.value = values[m.id][c.k];
    inp.addEventListener('change', () => setValue(m.id, c.k, inp.value.trim()));
    wrap.appendChild(inp);
    const sw = document.createElement('div'); sw.className = 'swatches';
    const palette = m.id === 'cheveux'
      ? ['#1b1410', '#3b2417', '#6a4127', '#8d5a33', '#b07b4b', '#d8b27a', '#7a3b1f', '#5a1f2e']
      : ['#ffffff', '#f2efe9', '#d9d4cc', '#6b6f78', '#2f3238', '#111111', '#1f3a5f', '#7a1f2b', '#2e5e3e', '#c9a46b'];
    palette.forEach(col => {
      const b = document.createElement('button'); b.className = 'swatch'; b.style.backgroundColor = col; b.title = col;
      b.addEventListener('click', () => { inp.value = col; setValue(m.id, c.k, col); });
      sw.appendChild(b);
    });
    wrap.appendChild(sw);
  } else if (c.t === 'f') {
    const row = document.createElement('div'); row.className = 'row';
    const name2 = document.createElement('span'); name2.className = 'hint'; name2.id = id + '-name'; name2.textContent = 'Aucun fichier';
    const pick = mkButton('Choisir…', () => {
      try {
        const types = c.kind === 'cube' ? ['cube'] : ['jpg', 'jpeg', 'png', 'tif', 'tiff'];
        const r = window.cep.fs.showOpenDialogEx(false, false, 'Choisir un fichier', '', types);
        if (!r || !r.data || !r.data.length) return;
        const p = r.data[0];
        files[c.k] = c.kind === 'cube' ? require('fs').readFileSync(p, 'utf8') : p;
        name2.textContent = p.split(/[\\/]/).pop();
      } catch (e) { msg('Fichier illisible : ' + e.message, 'err'); }
    });
    const clear = mkButton('✕', () => { delete files[c.k]; name2.textContent = 'Aucun fichier'; });
    row.appendChild(pick); row.appendChild(clear);
    wrap.appendChild(row); wrap.appendChild(name2);
  }
  return wrap;
}

function setValue(mod, key, val) {
  values[mod][key] = val;
  if (pv.solo) { pv.solo = null; updateEyes(); }
  pv.touched = true;   // le photographe a touché un réglage : l'aperçu peut s'afficher
  schedulePreview();
  if (mod === 'couleur' && key.startsWith('hsl_') && key !== 'hsl_couleur') {
    const col = values.couleur.hsl_couleur;
    hslStore[col] = hslStore[col] || {};
    hslStore[col][key.slice(4)] = val;
  }
}

function refreshHslSliders() {
  const col = values.couleur.hsl_couleur;
  ['teinte', 'saturation', 'luminance'].forEach(k => {
    const v = (hslStore[col] && hslStore[col][k]) || 0;
    values.couleur['hsl_' + k] = v;
    const el = document.getElementById('ctl-couleur-hsl_' + k);
    if (el) { el.value = v; el.parentNode.querySelector('.v').textContent = v; }
  });
}

function syncUI() {
  MODULE_DEFS.forEach(m => m.controls.forEach(c => {
    if (!c.k || c.t === 'f') return;
    const el = document.getElementById(`ctl-${m.id}-${c.k}`);
    if (!el) return;
    if (c.t === 'b') { el.checked = values[m.id][c.k] !== false; return; }
    el.value = values[m.id][c.k];
    const v = el.parentNode.querySelector('.v');
    if (v) v.textContent = el.value;
  }));
}

function resetModule(m) {
  m.controls.forEach(c => { if (c.k && c.t !== 'f') values[m.id][c.k] = c.d !== undefined ? c.d : (c.t === 's' ? c.opts[0][0] : (c.t ? '' : 0)); });
  if (m.id === 'couleur') Object.keys(hslStore).forEach(k => delete hslStore[k]);
  syncUI();
}

/* ------------------------------------------------------------ préréglages */
function customPresets() {
  try { return JSON.parse(localStorage.getItem('eclat_presets') || '{}'); } catch (e) { return {}; }
}
function allPresets() { return Object.assign({}, PRESETS, customPresets()); }

function loadPreset(name) {
  const pr = allPresets()[name];
  if (!pr) return;
  MODULE_DEFS.forEach(resetModule);
  Object.keys(pr).forEach(mod => { if (values[mod]) Object.assign(values[mod], pr[mod]); });
  // les modules utilisés par le préréglage sont cochés pour la « Retouche en 1 clic »
  Object.keys(pr).forEach(mod => {
    const cb = document.getElementById('oc-' + mod);
    if (cb && !cb.checked) { cb.checked = true; try { saveOneClick(); } catch (e) { /* rien */ } }
  });
  syncUI();
  schedulePreview();
  msg('Préréglage « ' + name + ' » chargé. Ajustez les curseurs, puis « Appliquer » dans chaque onglet.');
}

function saveCustomPreset() {
  const name = 'Perso ' + new Date().toLocaleDateString('fr-FR') + ' ' + new Date().toLocaleTimeString('fr-FR').slice(0, 5);
  const data = {};
  MODULE_DEFS.forEach(d => { data[d.id] = Object.assign({}, values[d.id]); });
  const all = customPresets(); all[name] = data;
  localStorage.setItem('eclat_presets', JSON.stringify(all));
  const sel = document.getElementById('presetSelect');
  const o = document.createElement('option'); o.value = name; o.textContent = 'Préréglage : ' + name;
  sel.insertBefore(o, sel.lastChild);
  msg('Réglages enregistrés sous « ' + name + ' ».', 'ok');
}

/* ------------------------------------------------------------ moteur */
let engineBusy = false;
let engineUp = false;
async function checkEngine() {
  const el = document.getElementById('status');
  try {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 4000);
    const r = await fetch(ENGINE + '/health', { signal: ctl.signal });
    clearTimeout(t);
    const j = await r.json();
    engineBusy = !!j.occupe;
    const full = j.modeles && j.modeles.segmentation && j.modeles.visage;
    if (j.licence) updateLicence(j.licence);
    if (!engineUp) { engineUp = true; if (pv.on && !busy) { pv.input = null; schedulePreview(300); } }
    el.className = 'status on';
    el.textContent = full ? '● Moteur prêt' : '● Moteur (modèles manquants)';
    return true;
  } catch (e) {
    engineUp = false;
    el.className = 'status off';
    el.textContent = '● Moteur arrêté';
    return false;
  }
}

function paramsFor(mod) {
  const p = Object.assign({}, values[mod]);
  if (mod === 'couleur') {
    p.hsl = JSON.parse(JSON.stringify(hslStore));
    delete p.hsl_couleur; delete p.hsl_teinte; delete p.hsl_saturation; delete p.hsl_luminance;
    if (typeof files.lut_texte === 'string') p.lut_texte = files.lut_texte;
    delete p.reference;
  }
  return p;
}

// paramètres pour l'APERÇU : un réglage mis « en avant/après » (œil) est neutralisé
function paramsPreview(mod) {
  const p = paramsFor(mod);
  const s = pv.solo;
  if (s && s.mod === mod) {
    if (mod === 'couleur' && /^hsl_/.test(s.key)) {
      const col = values.couleur.hsl_couleur;
      if (p.hsl && p.hsl[col]) p.hsl[col][s.key.slice(4)] = s.neutral;
    } else p[s.key] = s.neutral;
  }
  return p;
}

const EYE_SVG = '<svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="2" d="M2 12s3.6-6.5 10-6.5S22 12 22 12s-3.6 6.5-10 6.5S2 12 2 12z"/><circle cx="12" cy="12" r="3" fill="currentColor"/></svg>';
function updateEyes() {
  document.querySelectorAll('.eye').forEach(b => b.classList.toggle('on', !!pv.solo && b.dataset.mod === pv.solo.mod && b.dataset.key === pv.solo.key));
}
// œil d'un curseur : cache / montre le calque appliqué de cet onglet (avant / après)
async function toggleModuleEye(mod, label) {
  try {
    const r = await jsx(`eclatToggleLayers(${q(officialNames([mod]).join('||'))})`);
    const hidden = r === 'OFF';
    if (r === 'NONE') { msg('« ' + label + ' » : cliquez d’abord « Appliquer ' + label + ' », puis l’œil montre l’avant / après.'); return; }
    document.querySelectorAll('.eye[data-mod="' + mod + '"]').forEach(b => b.classList.toggle('on', hidden));
    msg(hidden ? 'Avant : la retouche « ' + label + ' » est cachée. Reclique sur l’œil pour l’après.' : 'Après : la retouche « ' + label + ' » est visible.', 'ok');
  } catch (e) { msg('Erreur : ' + e.message, 'err'); }
}
// (ancien) œil de l'aperçu en direct : aperçu SANS ce réglage
function toggleSolo(mod, key, neutral, label) {
  if (!pv.on) { msg('Activez « Aperçu sur la photo » (en haut) pour comparer avant / après.', 'err'); return; }
  if (pv.solo && pv.solo.mod === mod && pv.solo.key === key) {
    pv.solo = null;
    msg('Après : l’aperçu montre de nouveau tous vos réglages.');
  } else {
    if (Number(values[mod][key]) === Number(neutral)) { msg('« ' + label + ' » est au neutre : rien à comparer.'); return; }
    pv.solo = { mod, key, neutral };
    msg('Avant : « ' + label + ' » est retiré de l’aperçu. Reclique sur l’œil pour revoir l’après.', 'ok');
  }
  if (pv.compare) setCompare(false);
  pv.touched = true;
  updateEyes();
  schedulePreview(0);
}

// bouton « Voir l'avant » : masque / affiche le calque d'aperçu provisoire (instantané)
async function setCompare(on) {
  pv.compare = !!on;
  const b = document.getElementById('pvCompare');
  if (b) { b.classList.toggle('on', pv.compare); b.textContent = pv.compare ? '👀 Avant (cliquer pour l’après)' : '👀 Voir l’avant'; }
  try { await jsx(`eclatPreviewVisible(${q(PV_LAYER)}, ${pv.compare ? 'false' : 'true'})`); } catch (e) { /* rien */ }
}
async function toggleCompare() {
  if (!pv.on) { msg('Activez « Aperçu sur la photo » pour comparer avant / après.', 'err'); return; }
  if (!pv.canvasShown) { msg('Bougez un réglage : l’aperçu provisoire apparaît, puis comparez.'); return; }
  await setCompare(!pv.compare);
  msg(pv.compare ? 'Avant : la photo sans les réglages en cours.' : 'Après : la photo avec les réglages en cours (pas encore appliqués).');
}

// Couleur exacte / teinte (Vêtements, Cheveux) : calque de couleur À PART avec masque
const COLOR_KEYS = ['couleur_cible', 'teinte', 'saturation'];
function colorChange(id) {
  if (id !== 'vetements' && id !== 'cheveux') return null;
  const v = values[id];
  const c = String(v.couleur_cible || '').trim();
  const t = Number(v.teinte) || 0, s = Number(v.saturation) || 0;
  if (!c && !t && !s) return null;
  return { module: id, couleur_cible: c, teinte: t, saturation: s };
}
function colorLayerName(id) { const d = MODULE_DEFS.find(m => m.id === id); return PREFIX + (d ? d.layer : id) + ' · Couleur'; }
function withoutColor(p) { const o = Object.assign({}, p); o.couleur_cible = ''; o.teinte = 0; o.saturation = 0; return o; }

async function engineFile(meta) {
  let resp;
  try {
    resp = await fetch(ENGINE + '/process_file', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(meta) });
  } catch (e) {
    throw new Error('Moteur injoignable. Cliquez sur le voyant « Moteur » en haut du panneau, attendez 20 secondes et réessayez.');
  }
  const j = await resp.json();
  if (resp.status === 403 && j.licence === false) { licOk = false; showLicence(String(j.erreur || '').replace(/^Licence requise : /, '')); trialBar(null); throw new Error(j.erreur); }
  if (!resp.ok) throw new Error('Moteur : ' + (j.erreur || resp.status));
  return j;
}

async function run(fn) {
  if (busy) return;
  if (licOk === false) { showLicence(); return; }
  const needsEngine = fn !== toggleBeforeAfter && fn !== removeSelection;
  if (needsEngine && !(await checkEngine()) && !(await ensureEngine(false))) {
    return;
  }
  if (needsEngine && engineBusy) {
    msg('Une retouche est encore en cours dans le moteur. Patientez quelques secondes puis réessayez.', 'err');
    return;
  }
  // l'aperçu provisoire n'est jamais « cuit » dans la photo : il est retiré
  // (les retouches officielles masquées pendant l'aperçu réapparaissent)
  if (fn !== applyModulesRun) await removeCanvasPreview(true);
  if (pv.solo) { pv.solo = null; updateEyes(); }
  if (pv.compare) { pv.compare = false; const cb = document.getElementById('pvCompare'); if (cb) { cb.classList.remove('on'); cb.textContent = '👀 Voir l’avant'; } }
  setBusy(true, 'Retouche en cours…');
  const t0 = Date.now();
  const etaKey = fn === applyModulesRun ? 'panneau_appliquer' : 'panneau_autre';
  const est = ETA.get(etaKey, 20);
  const timer = setInterval(() => {
    if (busyLabel) ETA.show(busyLabel, (Date.now() - t0) / 1000, est);
  }, 500);
  try {
    const note = await fn();
    // après une vraie retouche, l'aperçu en direct se met en pause (pas de double effet)
    if (fn === applyModulesRun) pv.touched = false;
    if (pv.on && fn !== toggleBeforeAfter) { pv.input = null; pv.key = ''; setTimeout(() => schedulePreview(0), 400); }
    ETA.learn(etaKey, (Date.now() - t0) / 1000);
    msg((note || 'Terminé') + ` (${((Date.now() - t0) / 1000).toFixed(1)} s)`, 'ok');
  } catch (e) {
    console.error(e);
    msg(e.message || String(e), 'err');
  } finally {
    clearInterval(timer);
    busyLabel = '';
    setBusy(false);
    jsx('eclatRestoreDialogs()').catch(() => {});
  }
}

let busyLabel = '';
// appelé par les boutons « Appliquer » : l'aperçu provisoire devient officiel
function applyModulesRun() { return applyModules(pv.applyIds, pv.applyLayer); }

async function applyModules(modIds, layerName) {
  const mine = officialNames(modIds);
  // l'ancien calque officiel de ce réglage reste masqué : le nouveau le remplace
  await removeCanvasPreview(false);
  try { await jsx(`eclatRestoreHidden(${q(mine.join('||'))}, '')`); } catch (e) { /* rien */ }
  try { await jsx(`eclatHideLayers(${q(mine.join('||'))})`); } catch (e) { /* rien */ }
  busyLabel = '1/3 Lecture de la photo…';
  // onglet Lunettes : si une sélection (Lasso) est active, elle désigne les verres
  const split = modIds.length === 1 ? colorChange(modIds[0]) : null;
  const withSel = modIds.indexOf('lunettes') >= 0 || !!split;
  const exp = (await jsxRetry(`eclatExport(${withSel})`)).split('|');   // OK|chemin|bits|sélection
  const input = exp[1];
  const output = input.replace(/\.(tif|png)$/i, '_res.tif');
  busyLabel = '2/3 Retouche IA en cours…';
  const meta = { input, output, modules: modIds.map(id => ({ name: id, params: split ? withoutColor(paramsFor(id)) : paramsFor(id) })) };
  if (split) {
    split.output = input.replace(/\.(tif|png)$/i, '_couleur.png');
    split.mask_output = input.replace(/\.(tif|png)$/i, '_couleur_masque.png');
    if (exp[3]) split.selection = exp[3];
    meta.color_layer = split;
  }
  if (withSel && exp[3]) {
    meta.modules.forEach(m => { if (m.name === 'lunettes') m.params = Object.assign({}, m.params, { _selection: exp[3] }); });
  }
  if (modIds.indexOf('couleur') >= 0 && typeof files.reference === 'string') meta.reference = files.reference;
  const info = await engineFile(meta);
  if (info.naturel) showNaturel(info.naturel);
  busyLabel = '3/3 Création du calque…';
  // un reflet à moitié enlevé reste visible : l'onglet Lunettes seul pose son calque à 100 %
  const op = (modIds.length === 1 && modIds[0] === 'lunettes') ? 100
    : Number((document.getElementById('intensite') || { value: 100 }).value);
  // le calque principal n'est posé que s'il contient autre chose que la couleur
  const mainNeeded = !split || moduleIsActive(modIds[0], COLOR_KEYS);
  if (mainNeeded) await jsxRetry(`eclatPlace(${q(output)}, ${q(PREFIX + layerName)}, ${q(input)}, ${op})`);
  else { try { require('fs').unlinkSync(output); } catch (e) { /* rien */ } try { require('fs').unlinkSync(input); } catch (e) { /* rien */ } }
  if (split && info.color_output) {
    busyLabel = '3/3 Calque de couleur (masque modifiable)…';
    await jsxRetry(`eclatPlaceMasked(${q(info.color_output)}, ${q(colorLayerName(modIds[0]))}, ${q(info.color_mask)}, 100)`);
  }
  try { await jsx(`eclatRestoreHidden('', ${q(mine.join('||'))})`); } catch (e) { /* rien */ }
  try {
    const dn = (await jsx('eclatDocName()')).split('|')[1];
    const snap = applied[dn] = applied[dn] || {};
    modIds.forEach(id => { snap[id] = JSON.stringify(paramsFor(id)); });
  } catch (e) { /* rien */ }
  const w = (info.warnings || []).join(' ');
  if (split && info.color_output) {
    return `${layerName} : couleur posée sur le calque « ${layerName} · Couleur » avec un masque. Peignez en BLANC sur le masque pour ajouter une partie oubliée, en NOIR pour en retirer.` + (w ? ' ' + w : '');
  }
  return w ? `${layerName} appliqué — ${w}` : `${layerName} appliqué sur un nouveau calque (réglez son opacité).`;
}

// [module, libellé, coché par défaut] — par défaut : nettoyage seulement ;
// les choix créatifs (couleurs, fond, cheveux, vêtements) restent au photographe.
const ONECLICK_CHOICES = [
  ['peau', 'Peau', true], ['visage', 'Visage', true], ['details', 'Détails', true],
  ['cheveux', 'Cheveux', false], ['vetements', 'Vêtements', false],
  ['couleur', 'Couleurs', false], ['exterieur', 'Hors studio', false], ['fond', 'Fond', false], ['rendu', 'Rendu pro', false]
];
function saveOneClick() {
  const o = {};
  ONECLICK_CHOICES.forEach(([id]) => { o[id] = document.getElementById('oc-' + id).checked; });
  schedulePreview();
  o.separe = document.getElementById('oc-separe').checked;
  try { localStorage.setItem('eclat_oneclick', JSON.stringify(o)); } catch (e) { /* rien */ }
}

async function oneClick() {
  // (traitement par lot) : tous les modules que le photographe a réglés
  const ids = ONECLICK_CHOICES.map(c => c[0]).filter(id => {
    const el = document.getElementById('oc-' + id); return el ? el.checked : moduleIsActive(id);
  });
  if (!ids.length) return 'Aucun réglage : réglez au moins un module avant de lancer le lot.';
  const sepEl = document.getElementById('oc-separe');
  if (sepEl && sepEl.checked) {
    for (const id of ids) {
      const def = MODULE_DEFS.find(d => d.id === id);
      await applyModules([id], def ? def.layer : id);
    }
    return ids.length + ' calques créés : dosez chacun avec son opacité ou un masque.';
  }
  return applyModules(ids, 'Retouche auto');
}

async function removeSelection() {
  await jsx(`eclatRemoveSelection(${q(PREFIX + 'Suppression')})`);
  return 'Élément supprimé (calque « Diizzy Edit · Suppression », masque modifiable).';
}

async function removePeople() {
  const exp = (await jsx('eclatExport()')).split('|');
  const output = exp[1].replace(/\.tif$/i, '_masque.png');
  const info = await engineFile({ input: exp[1], output, op: 'people_mask' });
  if ((info.warnings || []).length) return info.warnings.join(' ') + ' Entourez-la au Lasso puis « Supprimer la sélection ».';
  await jsx(`eclatRemoveWithMask(${q(output)}, ${q(PREFIX + 'Passants supprimés')}, ${q(exp[1])})`);
  return 'Personnes en arrière-plan supprimées.';
}

async function toggleBeforeAfter() {
  const r = await jsx(`eclatToggle(${q(PREFIX)})`);
  return r === 'NONE' ? 'Aucune retouche Diizzy Edit sur cette photo.' : (r === 'ON' ? 'Après' : 'Avant');
}

async function batchFolder() {
  const r = window.cep.fs.showOpenDialogEx(false, true, 'Choisir le dossier de photos', '');
  if (!r || !r.data || !r.data.length) return 'Annulé.';
  const fs = require('fs'), path = require('path');
  const dir = r.data[0];
  const list = fs.readdirSync(dir).filter(n => /\.(jpe?g|png|tiff?|psd)$/i.test(n));
  if (!list.length) return 'Aucune photo (JPG, PNG, TIFF, PSD) dans ce dossier.';
  const outDir = path.join(dir, 'Retouchées');
  if (!fs.existsSync(outDir)) fs.mkdirSync(outDir);
  let done = 0, failed = 0;
  for (const name of list) {
    msg(`Lot : ${done + failed + 1}/${list.length} — ${name}`);
    try {
      await jsx(`eclatOpen(${q(path.join(dir, name))})`);
      await oneClick();
      await jsx(`eclatSaveJpgAndClose(${q(path.join(outDir, name.replace(/\.[^.]+$/, '') + '_eclat.jpg'))})`);
      done++;
    } catch (e) {
      console.error(name, e);
      failed++;
      try { await jsx('eclatCloseActive()'); } catch (e2) { /* rien */ }
    }
  }
  return `Lot terminé : ${done} photo(s) dans « Retouchées »` + (failed ? `, ${failed} en échec` : '') + '.';
}

/* ------------------------------------------------------------ aperçu en direct sur un calque provisoire */
const pv = { touched: false, on: false, input: null, doc: null, timer: null, running: false, again: false, out: null, showOrig: false,
  seq: 0, noFull: false, fullTimer: null, solo: null, compare: false,
  dragging: false, canvas: true, canvasShown: false, canvasBusy: false, lastCanvas: 0, canvasMs: 900 };
// l'aperçu en direct est toujours actif (son cadre est masqué : on compare avec les yeux des curseurs)
function livePref() { return LIVE_PREVIEW; }
const PV_LAYER = PREFIX + 'Aperçu (temporaire)';

const LIVE_PREVIEW = true;    // rendu en temps réel : posé directement en version NETTE (plus d'image floue qui « flotte »)
const applied = {};
function dlog() {
  try { require('fs').appendFileSync(require('path').join(LOCAL, 'panneau.log'), new Date().toISOString() + ' ' + Array.from(arguments).join(' | ') + '\n'); } catch (e) { /* rien */ }
}           // par photo : réglages déjà appliqués (calques officiels)

function officialNames(ids) {
  const out = [];
  ids.forEach(id => {
    const d = MODULE_DEFS.find(m => m.id === id); if (!d) return;
    out.push(PREFIX + d.layer);
    if (id === 'vetements' || id === 'cheveux') out.push(colorLayerName(id));   // calque de couleur à part
  });
  return out;
}

function buildPreviewBox(quick) {
  if (!LIVE_PREVIEW) {
    // seul l'indicateur « Naturel » est conservé (affiché après chaque retouche)
    const nb = document.createElement('div'); nb.id = 'natbadge';
    quick.insertBefore(nb, quick.firstChild);
    return;
  }
  // aperçu en direct = CALQUE PROVISOIRE posé sur la photo (« Diizzy Edit · Aperçu
  // (temporaire) »). Il est retiré tout seul avant chaque vraie retouche,
  // quand on coupe l'aperçu, quand on change de photo et à la fermeture.
  pv.canvas = true;
  const box = document.createElement('div'); box.id = 'pvbox';
  box.innerHTML =
    '<div class="pvhead"><span class="pvtitle">Aperçu sur la photo</span>' +
      '<button id="pvToggle" class="pvsw" title="Afficher / retirer le calque d\'aperçu provisoire">Désactivé</button>' +
      '<button id="pvRefresh" class="pvic" title="Recharger la photo active">↻</button></div>' +
    '<div class="pvcmp"><button id="pvCompare" class="pvcomp">👀 Voir l’avant</button></div>' +
    '<div class="hint" id="pvnote">Chaque réglage s\'affiche en direct sur la photo, dans un calque provisoire. Cliquez « Appliquer » pour le rendre définitif.</div>' +
    '<div id="pvhint" class="hint" style="display:none"></div>' +
    '<img id="pvorig" style="display:none"><img id="pvimg" style="display:none">' +
    '';
  box.style.display = 'none';   // cadre « Aperçu sur la photo » retiré de l'interface
  quick.parentNode.insertBefore(box, quick);
  const nb = document.createElement('div'); nb.id = 'natbadge';
  quick.insertBefore(nb, quick.firstChild);
  document.getElementById('pvToggle').addEventListener('click', togglePreview);
  document.getElementById('pvCompare').addEventListener('click', () => { if (!busy) toggleCompare(); });
  document.getElementById('pvRefresh').addEventListener('click', () => { if (pv.on) { pv.input = null; schedulePreview(0); } });
}

function fileUrl(p) { const s = String(p).replace(/\\/g, '/'); return 'file://' + (s.charAt(0) === '/' ? '' : '/') + encodeURI(s); }

function pvToggleUI() {
  const tg = document.getElementById('pvToggle');
  if (tg) { tg.textContent = pv.on ? 'Activé' : 'Désactivé'; tg.classList.toggle('on', pv.on); }
}
function pvHint(text) {
  const h = document.getElementById('pvhint'); if (!h) return;
  h.style.display = text ? 'block' : 'none'; h.textContent = text || '';
}
async function togglePreview() {
  pv.on = !pv.on;
  try { localStorage.setItem('eclat_live2', pv.on ? 'on' : 'off'); } catch (e) { /* rien */ }
  pvToggleUI();
  if (!pv.on) { document.getElementById('natbadge').className = ''; await removeCanvasPreview(true); return; }
  pv.input = null;
  if (!(await checkEngine())) { pvHint('Démarrage du moteur… l’aperçu s’affichera dès qu’il est prêt.'); if (!(await ensureEngine(false))) return; }
  schedulePreview(0);
}

function schedulePreview(delay) {
  if (!LIVE_PREVIEW || !pv.on) return;
  if (pv.canvas && pv.dragging) return;        // calque mis à jour au relâchement du curseur
  clearTimeout(pv.timer);
  if (delay === undefined) delay = pv.dragging ? (IS_MAC ? 90 : 30) : (IS_MAC ? 350 : 250);
  pv.timer = setTimeout(runPreview, delay);
}

function moduleIsActive(id, skip) {
  // un module est « actif » dès qu'un de ses réglages n'est plus au neutre
  const def = MODULE_DEFS.find(m => m.id === id);
  if (!def || !values[id]) return false;
  return def.controls.some(c => {
    if (!c.k || (skip && skip.indexOf(c.k) >= 0)) return false;
    const v = values[id][c.k];
    if (c.t === 'b' || c.t === 'file' || c.t === 'color') return false;   // options seules : pas d'effet
    if (c.t === 's') {
      const d0 = (c.opts && c.opts[0]) ? c.opts[0][0] : '';
      return v !== undefined && v !== '' && v !== d0 && !/^(aucun|aucune|naturel|)$/i.test(String(v));
    }
    const n = Number(v);
    if (isNaN(n)) return false;
    // réglage principal (neutre à 0) : actif s'il est déplacé ;
    // réglage secondaire (neutre ≠ 0) : actif seulement s'il a été changé
    return (c.d === undefined || Number(c.d) === 0) ? n !== 0 : n !== Number(c.d);
  }) || (id === 'couleur' && typeof files.lut_texte === 'string' && !skip)
    || (!skip && (id === 'vetements' || id === 'cheveux') && !!String(values[id].couleur_cible || '').trim());
}

function previewModules(doc) {
  // l'aperçu montre ce que le photographe est en train de régler et qui n'est
  // pas encore appliqué (un réglage déjà appliqué tel quel n'est pas doublé)
  const snap = applied[doc] || {};
  return MODULE_DEFS.map(m => m.id).filter(id => moduleIsActive(id) && snap[id] !== JSON.stringify(paramsFor(id)));
}

async function runPreview() {
  if (!pv.on || busy) return;
  if (licOk !== true) { pvHint(licOk === false ? 'Activez votre licence pour voir l’aperçu.' : 'Démarrage du moteur… l’aperçu s’affichera dès qu’il est prêt.'); return; }
  if (pv.running) { pv.again = true; return; }
  pv.running = true;
  const hint = document.getElementById('pvhint');
  try {
    const dn = (await jsx('eclatDocName()')).split('|')[1];
    if (dn === '__occupe__') { pv.again = true; return; }   // Photoshop termine une mise à jour
    if (!dn) { hint.style.display = 'block'; hint.textContent = 'Ouvrez une photo dans Photoshop.'; return; }
    const ids = previewModules(dn);
    if (!pv.touched) {
      // rien n'est posé sur la photo tant que le photographe n'a pas bougé un réglage
      if (pv.canvasShown || pv.hiddenKey) await removeCanvasPreview(true);
      pvHint('Bougez un réglage : le calque d’aperçu s’affichera alors sur la photo.');
      return;
    }
    if (!ids.length) {
      // rien en attente : pas de calque provisoire
      if (pv.canvasShown || pv.hiddenKey) await removeCanvasPreview(true);
      pvHint('Bougez un réglage : le résultat s’affiche tout de suite sur la photo.');
      return;
    }
    // les calques officiels des réglages en cours de modification sont masqués
    // (le calque provisoire les remplace à l'écran)
    const hideKey = officialNames(ids).join('||');
    if (hideKey !== pv.hiddenKey || dn !== pv.doc) {
      await jsx(`eclatRestoreHidden(${q(hideKey)}, '')`);
      await jsx(`eclatHideLayers(${q(hideKey)})`);
      pv.hiddenKey = hideKey;
      pv.input = null;
    }
    if (!pv.input || dn !== pv.doc) {
      hint.style.display = 'block'; hint.textContent = 'Préparation de l\'aperçu…';
      const t0 = Date.now();
      const r = (await jsx('eclatExportPreview(1200)')).split('|');
      if (r[0] !== 'OK' || !r[1]) throw new Error('copie de la photo impossible (' + r.slice(1).join(' ') + ')');
      pv.input = r[1]; pv.doc = r[2]; pv.inputFull = null;
      jsx('eclatRestoreDialogs()').catch(() => {});
      dlog('apercu', 'copie 1200 px', (Date.now() - t0) + ' ms');
    }
    const fast = pv.dragging;
    const mods = ids.map(id => ({ name: id, params: paramsPreview(id) }));
    const ref = (mods.some(x => x.name === 'couleur') && typeof files.reference === 'string') ? files.reference : null;
    if (!fast && pv.canvas) {
      // la photo ne reçoit QUE la version nette (pleine résolution) : jamais
      // d'image réduite puis agrandie (elle paraissait floue)
      const seqN = ++pv.seq;
      hint.style.display = 'none';
      clearTimeout(pv.fullTimer); pv.fullTimer = setTimeout(() => refineFull(seqN, mods, ref), 30);
      return;
    }
    // 1) résultat rapide sur une copie réduite : affiché TOUT DE SUITE dans le
    //    panneau et posé sur la photo (agrandi), pour que le photographe voie
    //    immédiatement l'effet, même sur un ordinateur lent
    const t1 = Date.now();
    const out = pv.input.replace(/\.jpg$/i, fast ? '_rapide.jpg' : '_res.jpg');
    const meta = { input: pv.input, output: out, naturel: !fast, max_side: fast ? (IS_MAC ? 480 : 640) : 0, modules: mods };
    if (ref) meta.reference = ref;
    const info = await engineFile(meta);
    const seq = ++pv.seq;
    pv.out = out;
    const img = document.getElementById('pvimg');
    img.src = fileUrl(out) + '?' + Date.now();
    hint.style.display = 'none';
    if (!fast) showNaturel(info.naturel);
    dlog('apercu', 'calcul rapide', (Date.now() - t1) + ' ms');
    if (!fast && pv.canvas) {
      if (pv.noFull) {
        // ordinateur trop lent pour la pleine résolution : version 1200 px
        await placeOnCanvas(out, true, null);
      } else {
        // la photo ne reçoit QUE la version nette (pleine résolution) : plus
        // d'image agrandie floue qui « flotte » avant la version définitive
        clearTimeout(pv.fullTimer); pv.fullTimer = setTimeout(() => refineFull(seq, mods, ref), 60);
      }
    }
  } catch (e) {
    const m = String(e.message || e);
    dlog('apercu', m);
    if (m.indexOf('déjà en cours') >= 0) {
      // le moteur termine un calcul : on réessaie dans un instant (rien n'est perdu)
      pv.again = true;
      hint.style.display = 'block'; hint.textContent = 'Calcul en cours…';
    } else {
      hint.style.display = 'block';
      hint.textContent = 'Aperçu indisponible : ' + m;
      msg('Aperçu indisponible : ' + m, 'err');
    }
  } finally {
    pv.running = false;
    if (pv.again) { pv.again = false; schedulePreview(400); }
  }
}

// Version nette de l'aperçu (pleine résolution, zone modifiée seulement).
// Si l'ordinateur met trop de temps, l'aperçu rapide reste affiché et cette
// étape est coupée pour la séance.
async function refineFull(seq, mods, ref) {
  if (seq !== pv.seq || pv.running || pv.dragging || busy || !pv.touched) return;
  pv.running = true;
  const t0 = Date.now();
  try {
    if (!pv.inputFull) {
      const f = (await jsx('eclatExportPreview(0)')).split('|');
      jsx('eclatRestoreDialogs()').catch(() => {});
      if (f[0] !== 'OK' || !f[1]) throw new Error('copie pleine résolution impossible (' + f.slice(1).join(' ') + ')');
      pv.inputFull = f[1];
      dlog('apercu', 'copie pleine resolution', (Date.now() - t0) + ' ms');
    }
    if (seq !== pv.seq) return;
    const out = pv.inputFull.replace(/\.jpg$/i, '_res.jpg');
    const outSmall = pv.inputFull.replace(/\.jpg$/i, '_res_petit.jpg');
    const meta = { input: pv.inputFull, output: out, output_small: outSmall, small_side: 1400,
      live: true, work_max: IS_MAC ? 1100 : 1400, naturel: true, modules: mods };
    if (ref) meta.reference = ref;
    const info = await engineFile(meta);
    if (seq !== pv.seq || pv.dragging || !pv.touched) return;   // réglage changé entre-temps
    await placeOnCanvas(out, false, info.crop || null);
    const ms = Date.now() - t0;
    dlog('apercu', 'version nette', ms + ' ms');
    if (ms > 20000) dlog('apercu', 'ordinateur lent : version nette en ' + ms + ' ms');
  } catch (e) {
    dlog('apercu net', String(e.message || e));
    const m_ = String(e.message || e);
    if (m_.indexOf('déjà en cours') >= 0) { setTimeout(() => refineFull(pv.seq, mods, ref), 500); }
    else msg('Aperçu indisponible : ' + m_ + ' — cliquez « Appliquer » pour voir le résultat.', 'err');
  } finally {
    pv.running = false;
    if (pv.again) { pv.again = false; schedulePreview(400); }
  }
}

async function placeOnCanvas(path, fast, crop) {
  if (pv.canvasBusy) { pv.canvasPending = { path, fast, crop }; return; }
  pv.canvasBusy = true;
  const t0 = Date.now();
  try {
    const op = Number((document.getElementById('intensite') || { value: 100 }).value);
    const c = crop || [-1, -1, -1, -1];
    await jsx(`eclatShowPreviewLayer(${q(path)}, ${q(PV_LAYER)}, ${op}, ${fast ? 1 : 0}, ${q(pv.doc || '')}, ${c[0]}, ${c[1]})`);
    pv.canvasShown = true;
    pv.canvasMs = Date.now() - t0;
    if (pv.compare) setCompare(false);   // nouveau calque d'aperçu : il est visible (« après »)
    if (pv.canvasFail) { pv.canvasFail = false; const im = document.getElementById('pvimg'); if (im) im.style.display = 'none'; }
  } catch (e) {
    // aperçu sur la photo impossible : le résultat s'affiche au moins dans le panneau
    pv.canvasFail = true;
    dlog('calque apercu', String(e.message || e));
    const im = document.getElementById('pvimg'); if (im) im.style.display = 'block';
    pvHint('Aperçu sur la photo impossible (' + (e.message || e) + '). Le résultat s’affiche ci-dessous ; « Appliquer » fonctionne normalement.');
  }
  finally {
    pv.lastCanvas = Date.now();
    pv.canvasBusy = false;
    jsx('eclatRestoreDialogs()').catch(() => {});
    const p = pv.canvasPending; pv.canvasPending = null;
    if (p) placeOnCanvas(p.path, p.fast, p.crop);
  }
}

async function removeCanvasPreview(restore) {
  // toujours vérifié (même après un rechargement du panneau) : le calque
  // d'aperçu provisoire ne doit jamais entrer dans la retouche finale
  try { await jsx(`eclatRemovePreviewLayer(${q(PV_LAYER)})`); } catch (e) { /* rien */ }
  if (restore !== false) { try { await jsx(`eclatRestoreHidden('', '')`); } catch (e) { /* rien */ } }
  pv.hiddenKey = '';
  pv.canvasShown = false;
}

function showNaturel(n) {
  const b = document.getElementById('natbadge');
  if (!n) { b.className = ''; return; }
  const titre = { vert: '✓ Rendu naturel', orange: '⚠ Attention : la peau commence à être dénaturée', rouge: '✕ Rendu artificiel' }[n.verdict];
  b.className = n.verdict;
  b.innerHTML = '<b>' + titre + '</b><div class="m">Texture gardée ' + Math.round(n.texture * 100) + ' % · teinte ' +
    (n.teinte > 0 ? '+' : '') + n.teinte + '° · saturation ' + Math.round(n.saturation * 100) + ' %</div>' +
    (n.conseils || []).map(c => '<div>• ' + c + '</div>').join('');
}

/* ------------------------------------------------------------ licence à vie */
// Contact affiché aux personnes qui n'ont pas encore de licence
const SELLER_CONTACT = 'Diizzy Studio';
const SITE_LICENCE = 'https://diizzyedit.com/licence';
function openSite(url) {
  try { if (window.cep && window.cep.util && window.cep.util.openURLInDefaultBrowser) { window.cep.util.openURLInDefaultBrowser(url); return; } } catch (e) { /* rien */ }
  try { window.open(url, '_blank'); } catch (e) { /* rien */ }
}
let licOk = null;           // null = pas encore vérifié
let licInfo = null;
let licCode = '';

function updateLicence(l) {
  licCode = l.code || licCode;
  const was = licOk;
  licOk = !!l.ok;
  licInfo = l.info || null;
  trialBar(licOk ? licInfo : null);
  if (!licOk) showLicence(l.message);
  else {
    hideLicence();
    if (was !== true && pv.on) { pv.input = null; schedulePreview(0); }
  }
}

function showLicence(message) {
  let o = document.getElementById('licbox');
  if (!o) {
    o = document.createElement('div'); o.id = 'licbox';
    o.innerHTML =
      '<div class="licin">' +
        '<span class="logo"><svg class="word" viewBox="' + WORD_VB + '" role="img" aria-label="Diizzy Edit">' + WORD_SVG + '</svg></span>' +
        '<h2>Activer votre licence à vie</h2>' +
        '<p>Diizzy Edit fonctionne avec une <b>licence à vie</b> : un seul paiement, toutes les mises à jour de la version.</p>' +
        '<label>1. Code de cet ordinateur</label>' +
        '<div class="licrow"><code id="liccode">…</code><button id="liccopy">Copier</button></div>' +
        '<button id="licbuy" class="buy">Obtenir ma licence sur le site</button>' +
        '<p class="hint">Payez avec Wave sur le site : votre code est déjà rempli, et la clé s\'affiche sur la page dès que ' + SELLER_CONTACT + ' a vérifié le paiement.</p>' +
        '<label>2. Votre code d\'activation</label>' +
        '<textarea id="lickey" rows="2" placeholder="Ex. DZ-K7QM-4XPA-9TRW" spellcheck="false"></textarea>' +
        '<button id="licgo" class="primary">Activer</button>' +
        '<div id="licmsg" class="hint"></div>' +
      '</div>';
    document.body.appendChild(o);
    document.getElementById('liccopy').addEventListener('click', () => {
      const t = document.getElementById('liccode').textContent;
      try { navigator.clipboard.writeText(t); } catch (e) { /* rien */ }
      try { const ta = document.createElement('textarea'); ta.value = t; document.body.appendChild(ta); ta.select(); document.execCommand('copy'); ta.remove(); } catch (e) { /* rien */ }
      licMsg('Code copié : collez-le dans votre message.', 'ok');
    });
    document.getElementById('licgo').addEventListener('click', activateLicence);
    document.getElementById('licbuy').addEventListener('click', () => {
      const c = /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/i.test(licCode) ? '?code=' + encodeURIComponent(licCode) : '';
      openSite(SITE_LICENCE + c);
      licMsg('Le site s\'ouvre dans votre navigateur.', 'ok');
    });
  }
  document.getElementById('liccode').textContent = licCode || '(démarrage du moteur…)';
  if (message) licMsg(message);
  o.style.display = 'flex';
}
// Bandeau « version d'essai » (licences testeurs)
function trialBar(info) {
  let b = document.getElementById('trialbar');
  if (!info || !info.expire) { if (b) b.remove(); return; }
  if (!b) {
    b = document.createElement('div'); b.id = 'trialbar';
    b.innerHTML = '<span id="trialtxt"></span><button id="trialbuy">Licence à vie</button>';
    document.body.insertBefore(b, document.body.firstChild);
    b.querySelector('#trialbuy').addEventListener('click', () => {
      const c = /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/i.test(licCode) ? '?code=' + encodeURIComponent(licCode) : '';
      openSite(SITE_LICENCE + c);
    });
  }
  const h = info.heures_restantes || 0, n = info.jours_restants || 0;
  b.classList.toggle('soon', h <= 24);
  document.getElementById('trialtxt').textContent = 'Version d\'essai · ' + (h <= 24 ? 'encore ' + h + ' h' : 'encore ' + n + ' jours') + (info.fin ? ' (fin : ' + info.fin + ')' : '');
  b.title = info.fin ? 'L\'essai s\'arrête le ' + info.fin : '';
}
function hideLicence() { const o = document.getElementById('licbox'); if (o) o.style.display = 'none'; }
function licMsg(t, kind) { const m = document.getElementById('licmsg'); if (m) { m.textContent = t || ''; m.className = 'hint ' + (kind || ''); } }

async function activateLicence() {
  const key = document.getElementById('lickey').value.trim();
  if (!key) { licMsg('Collez votre code d\'activation.', 'err'); return; }
  licMsg('Vérification…');
  try {
    if (!(await checkEngine()) && !(await ensureEngine(false))) { licMsg('Le moteur ne démarre pas : réessayez dans 20 secondes.', 'err'); return; }
    const r = await fetch(ENGINE + '/licence', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cle: key }) });
    const j = await r.json();
    if (j.ok) {
      updateLicence(j);
      if (j.info && j.info.expire) msg('Essai activé — bon test ! Fin : ' + (j.info.fin || ''), 'ok');
      else msg('Licence à vie activée — merci ' + (j.info && j.info.nom ? j.info.nom : '') + ' !', 'ok');
    } else licMsg(j.message || 'Clé refusée.', 'err');
  } catch (e) { licMsg('Erreur : ' + (e.message || e), 'err'); }
}

/* ------------------------------------------------------------ moteur : démarrage automatique */
// Dossier du plugin : Windows %LOCALAPPDATA%\EclatRetouche,
// Mac ~/Library/Application Support/EclatRetouche
const LOCAL = (() => {
  try {
    const path = require('path');
    if (IS_MAC) return path.join(require('os').homedir(), 'Library', 'Application Support', 'EclatRetouche');
    return path.join(process.env.LOCALAPPDATA, 'EclatRetouche');
  } catch (e) { return null; }
})();

function pythonPath() {
  const path = require('path');
  return IS_MAC ? path.join(LOCAL, 'python', 'bin', 'python3') : path.join(LOCAL, 'python', 'pythonw.exe');
}

function startEngine() {
  try {
    const path = require('path'), fs = require('fs');
    const py = pythonPath();
    const srv = path.join(LOCAL, 'engine', 'server.py');
    if (!fs.existsSync(py) || !fs.existsSync(srv)) return false;
    const cp = require('child_process');
    const child = cp.spawn(py, [srv], { cwd: path.join(LOCAL, 'engine'), detached: true, stdio: 'ignore', windowsHide: true });
    child.unref();
    return true;
  } catch (e) { console.error(e); return false; }
}

function stopEngine() {
  return new Promise((resolve) => {
    // arrêt propre demandé au moteur lui-même (Windows et Mac)
    const ctl = new AbortController(); setTimeout(() => ctl.abort(), 2000);
    fetch(ENGINE + '/quit', { method: 'POST', signal: ctl.signal }).catch(() => {}).finally(() => {
      try {
        const cmd = IS_MAC
          ? "pkill -f 'EclatRetouche/engine/server.py'"
          : 'powershell -NoProfile -Command "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -like \'*EclatRetouche*server.py*\' } | ForEach-Object { Invoke-CimMethod -InputObject $_ -MethodName Terminate | Out-Null }"';
        require('child_process').exec(cmd, { windowsHide: true }, () => resolve());
      } catch (e) { resolve(); }
    });
  });
}

async function ensureEngine(restart) {
  if (restart) { msg('Redémarrage du moteur…'); await stopEngine(); await new Promise(r => setTimeout(r, 1500)); }
  if (!restart && await checkEngine()) return true;
  if (!startEngine()) { msg('Moteur introuvable : relancez l\'installateur (' + (IS_MAC ? 'INSTALLER (Mac).command' : 'INSTALLER.bat') + ').', 'err'); return false; }
  msg('Démarrage du moteur IA… (environ 20 secondes)');
  for (let i = 0; i < 40; i++) {
    await new Promise(r => setTimeout(r, 1500));
    if (await checkEngine()) { msg('Moteur prêt.', 'ok'); return true; }
  }
  msg('Le moteur ne démarre pas. Voir le fichier moteur.log dans le dossier EclatRetouche.', 'err');
  return false;
}

/* ------------------------------------------------------------ démarrage */
// Charge la version à jour du script Photoshop (host.jsx) depuis le dossier Éclat
if (window.ECLAT_CEP_DIR) {
  const hp = require('path').join(window.ECLAT_CEP_DIR, 'jsx', 'host.jsx').replace(/\\/g, '/');
  window.__adobe_cep__.evalScript('$.evalFile(new File(' + JSON.stringify(hp) + '))', () => {});
}
/* ------------------------------------------------------------ diagnostic de la photo */
// À l'ouverture d'une photo, le moteur l'analyse (type de photo, lieu, peau,
// lumière, couleurs, fond) et propose des réglages adaptés.
const diag = { doc: null, running: false, cache: {}, fails: 0 };
const MOD_LABEL = {};
function diagAuto() { try { return localStorage.getItem('eclat_diag_auto') !== 'off'; } catch (e) { return true; } }
function esc(t) { return String(t == null ? '' : t).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

function buildDiagBox(quick) {
  MODULE_DEFS.forEach(m => { MOD_LABEL[m.id] = m.label; });
  const box = document.createElement('div'); box.id = 'diagbox'; box.className = 'hidden';
  box.innerHTML =
    '<div class="dg-head"><span class="dg-title">Diagnostic de la photo</span>' +
    '<label class="dg-auto"><input type="checkbox" id="diagAuto"> auto</label>' +
    '<button id="diagFold" class="dg-fold" aria-label="Replier">▾</button></div>' +
    '<div id="diagBody"></div>' +
    '<div class="dg-actions"><button id="diagRedo">Analyser à nouveau</button></div>';
  quick.insertBefore(box, quick.firstChild);
  const auto = box.querySelector('#diagAuto');
  auto.checked = diagAuto();
  auto.addEventListener('change', () => { try { localStorage.setItem('eclat_diag_auto', auto.checked ? 'on' : 'off'); } catch (e) { /* rien */ } if (auto.checked) diagTick(); });
  box.querySelector('#diagFold').addEventListener('click', () => box.classList.toggle('folded'));
  box.querySelector('#diagRedo').addEventListener('click', () => { if (diag.doc) delete diag.cache[diag.doc]; diag.doc = null; runDiag(true); });
}

function diagShow(html, withActions) {
  const box = document.getElementById('diagbox'); if (!box) return;
  box.classList.remove('hidden');
  document.getElementById('diagBody').innerHTML = html;
  box.querySelector('.dg-actions').style.display = withActions ? '' : 'none';
}

function renderDiag(r) {
  // l'essentiel seulement : les retouches qui comptent pour un rendu pro
  let h = '<div class="dg-type">' + esc(r.type) + (r.lieu && r.lieu_cle !== 'inconnu' ? ' <span>· ' + esc(r.lieu) + '</span>' : '') + '</div>';
  const ess = r.essentiel || [];
  if (ess.length) {
    h += '<div class="dg-sum">L’essentiel à retoucher :</div><ul class="dg-ess">' +
      ess.map(e => '<li class="n' + Math.max(1, Math.min(3, e.niveau)) + '"><button class="dg-name" data-mod="' + esc(e.module) + '">' +
        esc(e.label) + '</button> ' + esc(e.action) + '</li>').join('') + '</ul>';
  } else {
    h += '<div class="dg-sum">Photo propre : une retouche légère suffit.</div>';
  }
  diagShow(h, true);
  // un clic sur le nom d'un module ouvre son onglet (rien n'est réglé à sa place)
  document.querySelectorAll('#diagBody .dg-name').forEach(bn => bn.addEventListener('click', () => {
    showTab(bn.dataset.mod);
    const t = document.getElementById('tabs'); if (t) t.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }));
}

async function runDiag(forced) {
  if (diag.running || busy) return;
  if (licOk !== true || !engineUp) { if (forced) msg('Le diagnostic démarre dès que le moteur est prêt.'); return; }
  diag.running = true;
  try {
    const dn = (await jsx('eclatDocName()')).split('|')[1];
    if (!dn || dn === '__occupe__') return;
    if (diag.cache[dn]) { diag.doc = dn; renderDiag(diag.cache[dn]); return; }
    diagShow('<div class="dg-wait">Analyse de la photo en cours…</div>', false);
    const ex = (await jsx('eclatExportPreview(1200)')).split('|');
    jsx('eclatRestoreDialogs()').catch(() => {});
    if (ex[0] !== 'OK') throw new Error(ex.slice(1).join(' '));
    const resp = await fetch(ENGINE + '/analyse', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ input: ex[1] }) });
    const j = await resp.json();
    if (resp.status === 429) { diagShow('<div class="dg-wait">Retouche en cours : l’analyse suivra.</div>', false); return; }
    if (resp.status === 403) { licOk = false; return; }
    if (!resp.ok) throw new Error(j.erreur || resp.status);
    diag.cache[ex[2] || dn] = j;
    diag.doc = ex[2] || dn;
    diag.fails = 0;
    renderDiag(j);
  } catch (e) {
    dlog('diagnostic', String(e.message || e));
    diag.fails++;
    diagShow('<div class="dg-wait">Analyse impossible : ' + esc(e.message || e) + '</div>', false);
    if (diag.fails < 3) diag.doc = null;
  } finally {
    diag.running = false;
  }
}

async function diagTick() {
  if (window.STUDIO || !diagAuto() || busy || diag.running || pv.running || licOk !== true || !engineUp) return;
  try {
    const dn = (await jsx('eclatDocName()')).split('|')[1];
    if (!dn) { const b = document.getElementById('diagbox'); if (b) b.classList.add('hidden'); diag.doc = null; return; }
    if (dn === '__occupe__' || dn === diag.doc) return;
    if (diag.fails >= 3 && !diag.cache[dn]) { diag.fails = 0; }
    runDiag(false);
  } catch (e) { /* rien */ }
}

// Ambiances LUT livrées avec le plugin (dossier engine/luts) : ajoutées à « Étalonnage »
(function addPresetLuts() {
  try {
    const fs = require('fs'), path = require('path');
    const dir = path.join(LOCAL, 'engine', 'luts');
    if (!fs.existsSync(dir)) return;
    const list = fs.readdirSync(dir).filter(n => /\.(cube|png)$/i.test(n)).sort((a, b) => a.localeCompare(b, 'fr'));
    const def = MODULE_DEFS.find(m => m.id === 'couleur');
    const ctl = def && def.controls.find(c => c.k === 'etalonnage');
    if (!ctl) return;
    list.forEach(n => ctl.opts.push(['lut:' + n, 'LUT · ' + n.replace(/\.(cube|png)$/i, '').replace(/[_]+/g, ' ')]));
  } catch (e) { /* pas de LUT livrées */ }
})();
buildUI();
buildDiagBox(document.querySelector('.quick'));
document.getElementById('status').addEventListener('click', () => { if (!busy) ensureEngine(true); });
document.getElementById('status').title = 'Cliquez pour redémarrer le moteur';
initTips(); applyUiTips();
setInterval(diagTick, 3000);
(async () => {
  // nettoyage d'un aperçu laissé par une session précédente, AVANT de relancer l'aperçu
  await new Promise(r => setTimeout(r, 1200));
  if (!window.STUDIO) await removeCanvasPreview(true);
  if (livePref() && !pv.on) { pv.on = true; pvToggleUI(); pvHint('Démarrage du moteur… l’aperçu s’affichera dès qu’il est prêt.'); }
  // si le moteur tourne avec une ancienne version, on le redémarre
  try {
    const j = await (await fetch(ENGINE + '/health')).json();
    if (j.version !== ENGINE_VERSION || j.build !== ENGINE_BUILD) {
      const ok = await ensureEngine(true);
      if (ok && pv.on) { pv.input = null; schedulePreview(0); }
      return;
    }
  } catch (e) { /* arrêté */ }
  const ok = await ensureEngine(false);
  if (ok && pv.on) { pv.input = null; schedulePreview(0); }
  // 1re installation : le moteur peut mettre plus d'une minute à démarrer ; il est
  // surveillé toutes les 6 s et l'aperçu démarre dès qu'il répond (voir checkEngine)
})();
setInterval(() => { if (!busy) checkEngine(); }, 6000);
// photo active changée dans Photoshop : l'aperçu suit automatiquement
setInterval(async () => {
  if (window.STUDIO || !pv.on || busy || pv.running) return;
  try {
    const dn = (await jsx('eclatDocName()')).split('|')[1];
    if (dn && dn !== '__occupe__' && dn !== pv.doc) { if (pv.doc) pv.touched = false; pv.input = null; schedulePreview(0); }
  } catch (e) { /* rien */ }
}, 2500);
