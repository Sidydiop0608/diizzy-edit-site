"""Module F — Colorimétrie."""
import os
import re
import cv2
import numpy as np

from .util import (gblur, guided_filter, to_lab, from_lab, blend, smoothstep,
                   srgb_to_linear, linear_to_srgb)
from .skin import p

HSL_RANGES = {  # centre de teinte (degrés)
    'rouge': 0, 'orange': 30, 'jaune': 60, 'vert': 120,
    'aqua': 180, 'bleu': 220, 'violet': 270, 'magenta': 315,
}

GRADES = {
    # ombres (a, b), hautes lumières (a, b), saturation, contraste, fondu des noirs
    'cinema': dict(sh=(-4, -12), hi=(5, 14), sat=-0.05, con=0.12, fade=0.0),
    'chaud': dict(sh=(3, 6), hi=(4, 12), sat=0.05, con=0.05, fade=0.0),
    'froid': dict(sh=(-2, -10), hi=(-2, -6), sat=-0.08, con=0.06, fade=0.0),
    'film_mat': dict(sh=(1, 4), hi=(2, 5), sat=-0.15, con=-0.1, fade=0.06),
    'pastel': dict(sh=(2, -2), hi=(3, 4), sat=-0.25, con=-0.15, fade=0.08),
    'nb': dict(sh=(0, 0), hi=(0, 0), sat=-1.0, con=0.15, fade=0.0),
}


def _num(params, key):
    try:
        return float(params.get(key, 0) or 0) / 100.0
    except (TypeError, ValueError):
        return 0.0


def apply(rgb, an, params, extra=None):
    out = rgb
    wb = p(params, 'balance_auto')
    if wb > 0:
        out = auto_white_balance(out, an, wb)
    temp, tint = _num(params, 'temperature'), _num(params, 'teinte')
    if temp or tint:
        lab = to_lab(out)
        lab[..., 2] += temp * 25
        lab[..., 1] += tint * 20
        out = from_lab(lab)
    if p(params, 'exposition_auto') > 0:
        out = auto_exposure(out, an, p(params, 'exposition_auto'), params.get('peau_cible'))
    ev = _num(params, 'exposition') * 2.0
    if ev:
        out = linear_to_srgb(srgb_to_linear(out) * (2 ** ev))
    lp = _num(params, 'lumiere_peau')
    if lp:
        out = skin_light(out, an, lp)
    ep = p(params, 'eclat_peau')
    if ep > 0:
        out = skin_glow(out, an, ep)
    hl, sh = _num(params, 'hautes_lumieres'), _num(params, 'ombres')
    if hl or sh:
        out = highlights_shadows(out, hl, sh, an.unit)
    noirs = _num(params, 'noirs')
    if noirs:
        out = deep_blacks(out, noirs)
    ci = p(params, 'contraste_intelligent')
    if ci > 0:
        out = smart_contrast(out, ci)
    cl = p(params, 'clarte')
    if cl > 0:
        out = clarity(out, cl, an.unit)
    vib, sat = _num(params, 'vibrance'), _num(params, 'saturation')
    if vib or sat:
        out = vibrance_saturation(out, an, vib, sat)
    peau = p(params, 'tons_peau')
    if peau > 0:
        out = harmonize_skin(out, an, peau)
    hsl = params.get('hsl') or {}
    if any(any(float(v or 0) for v in d.values()) for d in hsl.values() if isinstance(d, dict)):
        out = apply_hsl(out, hsl)
    grade = params.get('etalonnage')
    gi = p(params, 'etalonnage_intensite', 70)
    if grade and grade in GRADES and gi > 0:
        out = color_grade(out, GRADES[grade], gi)
    elif grade and str(grade).startswith('lut:') and gi > 0:
        lut = preset_lut(str(grade)[4:])
        if lut is None:
            an.warnings.append("Étalonnage : LUT « %s » introuvable." % str(grade)[4:].rsplit('.', 1)[0])
        else:
            out = blend(out, apply_lut(out, *lut), np.full(out.shape[:2], gi, np.float32))
    extra = extra or {}
    if extra.get('reference') is not None and p(params, 'correspondance', 80) > 0:
        out = color_match(out, extra['reference'], p(params, 'correspondance', 80))
    if params.get('lut_texte'):
        lut = parse_cube(params['lut_texte'])
        if lut is None:
            an.warnings.append("LUT : fichier .cube illisible.")
        else:
            out = blend(out, apply_lut(out, *lut), np.full(out.shape[:2], p(params, 'lut_intensite', 100), np.float32))
    return np.clip(out, 0, 1)


def deep_blacks(rgb, s):
    """Noirs : agit SEULEMENT sur les tons les plus sombres (le reste de
    l'image ne bouge pas). s > 0 : noirs plus denses et profonds ;
    s < 0 : noirs débouchés (aspect mat)."""
    Y = 0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]
    w = 1 - smoothstep(0.03, 0.32, Y)            # 1 dans les noirs, 0 dès les tons moyens
    if s > 0:
        Y2 = Y * (1 - 0.65 * s * w)
    else:
        Y2 = Y + (-s) * 0.09 * w * (1 - Y)
    g = (Y2 + 1e-4) / (Y + 1e-4)
    return np.clip(rgb * g[..., None], 0, 1).astype(np.float32)


# LUT d'étalonnage fournies avec le plugin (dossier engine/luts)
LUT_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'luts')
_LUT_CACHE = {}


def preset_lut(name):
    name = os.path.basename(str(name))
    if name in _LUT_CACHE:
        return _LUT_CACHE[name]
    lut = None
    path = os.path.join(LUT_DIR, name)
    try:
        if name.lower().endswith('.png'):
            lut = png_lut(path)
        else:
            with open(path, 'r', encoding='utf-8', errors='ignore') as fh:
                lut = parse_cube(fh.read())
    except (OSError, ValueError):
        lut = None
    _LUT_CACHE[name] = lut
    return lut


def png_lut(path):
    """LUT 3D rangée dans une image PNG 16 bits (format compact du plugin) :
    N lignes (vert) × N² colonnes (bleu × N + rouge)."""
    img = cv2.imdecode(np.fromfile(path, np.uint8), cv2.IMREAD_UNCHANGED)
    if img is None or img.ndim != 3:
        return None
    n = img.shape[0]
    if img.shape[1] != n * n:
        return None
    rgb = cv2.cvtColor(img[..., :3], cv2.COLOR_BGR2RGB).astype(np.float32)
    rgb /= 65535.0 if img.dtype == np.uint16 else 255.0
    table = rgb.reshape(n, n, n, 3).transpose(1, 0, 2, 3)   # -> [bleu, vert, rouge]
    return np.ascontiguousarray(table), np.zeros(3, np.float32), np.ones(3, np.float32)


def skin_light(rgb, an, s):
    """Lumière de la peau : éclaircit (ou assombrit) uniquement la peau, avec
    une courbe douce qui protège les reflets. Pensé pour les peaux foncées :
    une peau à L*=20 monte vers L*=38 au maximum, sans grisailler."""
    m = an.mask('skin')
    if m.max() < 0.05:
        return rgb
    m = gblur(m, 2 * an.unit)
    lab = to_lab(rgb)
    L = np.clip(lab[..., 0] / 100.0, 0, 1)
    if s > 0:
        L2 = 1 - (1 - L) ** (1 + 1.3 * s)
    else:
        L2 = L ** (1 + 1.3 * -s)
    k = np.clip((L2 + 0.02) / (L + 0.02), 0.5, 3.0) ** 0.6  # couleur riche sans sursaturer
    new = lab.copy()
    new[..., 0] = L2 * 100
    new[..., 1] *= k
    new[..., 2] *= k
    return blend(rgb, from_lab(new), m)


def skin_glow(rgb, an, s):
    """Éclat chaud de la peau : couleur plus riche, teinte cuivrée."""
    m = an.mask('skin')
    if m.max() < 0.05:
        return rgb
    m = gblur(m, 2 * an.unit)
    lab = to_lab(rgb)
    a, b = lab[..., 1], lab[..., 2]
    c = np.hypot(a, b) * (1 + 0.3 * s)
    h = np.arctan2(b, a)  # la teinte réelle de la peau du sujet est respectée
    new = lab.copy()
    new[..., 1] = c * np.cos(h)
    new[..., 2] = c * np.sin(h)
    return blend(rgb, from_lab(new), m)


def clarity(rgb, s, u):
    lab = to_lab(rgb)
    L = lab[..., 0]
    base = guided_filter(L / 100, L / 100, max(6, int(15 * u)), 4e-3) * 100
    mid = np.clip(1 - np.abs(L / 50 - 1) ** 2, 0.2, 1)
    lab[..., 0] = np.clip(L + (L - base) * 0.9 * s * mid, 0, 100)
    return from_lab(lab)


def vibrance_saturation(rgb, an, vib, sat):
    lab = to_lab(rgb)
    a, b = lab[..., 1], lab[..., 2]
    c = np.hypot(a, b)
    k = 1 + sat
    if vib:
        # vibrance : agit surtout sur les couleurs peu saturées, épargne un peu la peau
        protect = 1 - 0.5 * an.mask('skin')
        k = k * (1 + vib * protect * (1 - np.clip(c / 60, 0, 1)))
    lab[..., 1] = a * k
    lab[..., 2] = b * k
    return from_lab(lab)


def auto_white_balance(rgb, an, s):
    lab = to_lab(rgb)
    L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
    skin = an.mask('skin') > 0.4 if an is not None else np.zeros(L.shape, bool)
    bg = an.mask('background') > 0.4 if an is not None else np.zeros(L.shape, bool)
    # Pixels vraiment neutres (gris/blancs) : très peu saturés, hors peau et hors
    # fond (un fond coloré n'est pas une dominante à corriger)
    cand = (np.hypot(a, b) < 8) & (L > 30) & (L < 97) & ~skin & ~bg
    if cand.sum() < 500:
        return rgb  # pas de référence neutre fiable : on ne touche pas aux couleurs
    ca, cb = np.median(a[cand]), np.median(b[cand])
    ca, cb = np.clip(ca, -6, 6), np.clip(cb, -8, 8)
    lab[..., 1] -= ca * s
    lab[..., 2] -= cb * s
    return from_lab(lab)


def auto_exposure(rgb, an, s, peau_cible=None):
    """Exposition automatique. Avec « peau_cible » (luminosité L* visée pour
    la peau du visage), le résultat est le même quelle que soit l'exposition
    de départ de la photo : idéal pour un style constant sur toute une série."""
    L = to_lab(rgb)[..., 0]
    face = an.mask('face_skin') > 0.6
    w = face if face.sum() > 500 else an.mask('skin') > 0.5
    try:
        tgt = float(peau_cible) if peau_cible not in (None, '', 0, '0') else None
    except (TypeError, ValueError):
        tgt = None
    if w.sum() > 500:
        cur = float(np.median(L[w]))
        target = tgt if tgt else 68.0
    else:
        cur, target = float(np.median(L)), 52.0
    if tgt and w.sum() > 500:
        # recherche de l'exposition qui amène la peau exactement à la cible
        lin = srgb_to_linear(rgb[w] if rgb[w].size < 3e6 else rgb[w][::4])
        lo, hi = -3.0, 3.0
        for _ in range(18):
            mid = (lo + hi) / 2
            v = np.median(to_lab(linear_to_srgb(lin * 2 ** mid)[None])[0][:, 0])
            lo, hi = (mid, hi) if v < target else (lo, mid)
        gain_ev = ((lo + hi) / 2) * s
        return linear_to_srgb(srgb_to_linear(rgb) * (2 ** gain_ev))
    gain_ev = np.clip(np.log2(max(target, 1) / max(cur, 1)) * 1.6, -1.5, 1.5) * s
    return linear_to_srgb(srgb_to_linear(rgb) * (2 ** gain_ev))


def highlights_shadows(rgb, hl, sh, u):
    lab = to_lab(rgb)
    L = lab[..., 0] / 100.0
    base = guided_filter(L, L, max(4, int(12 * u)), 1e-2)
    detail = L - base
    shw = (1 - smoothstep(0.0, 0.55, base)) ** 1.2
    hiw = smoothstep(0.45, 1.0, base) ** 1.2
    base2 = base + sh * 0.35 * shw * (1 - base) + hl * 0.35 * hiw * base
    lab[..., 0] = np.clip(base2 + detail, 0, 1) * 100
    # conserve la saturation perçue
    k = np.clip((base2 + 1e-3) / (base + 1e-3), 0.7, 1.4) ** 0.3
    lab[..., 1] *= k
    lab[..., 2] *= k
    return from_lab(lab)


def smart_contrast(rgb, s):
    """Contraste intelligent : niveaux automatiques doux + clarté (contraste
    local à grande échelle) + courbe en S, sans effet de halo."""
    lab = to_lab(rgb)
    L = lab[..., 0]
    lo, hi = np.percentile(L[::4, ::4], (0.5, 99.5))
    lo, hi = min(lo, 12.0), max(hi, 90.0)
    Ln = (L - lo) / max(hi - lo, 1.0) * 100.0
    L1 = L + (Ln - L) * 0.6 * s
    base = guided_filter(L1 / 100, L1 / 100, max(8, int(0.02 * max(L.shape))), 1e-2) * 100
    mid = 1 - np.abs(L1 / 50 - 1) ** 2
    L2 = L1 + (L1 - base) * 0.35 * s * np.clip(mid, 0, 1)
    x = np.clip(L2 / 100, 0, 1)
    sc = x + 0.3 * s * (x - 0.5) * (1 - np.abs(2 * x - 1))
    Lnew = np.clip(sc, 0, 1) * 100
    # couleur proportionnelle à la luminosité : le contraste ne sature pas la peau
    k = np.clip((Lnew + 2) / (L + 2), 0.6, 1.5)
    lab[..., 0] = Lnew
    lab[..., 1] *= k
    lab[..., 2] *= k
    return from_lab(lab)


def harmonize_skin(rgb, an, s):
    """Harmoniser les tons chair : rend la peau plus homogène (rougeurs,
    zones jaunes ou grises ramenées vers la couleur MOYENNE du sujet).
    La teinte propre du sujet n'est jamais déplacée vers une couleur « type »."""
    m = an.mask('skin')
    w = m > 0.5
    if w.sum() < 200:
        return rgb
    lab = to_lab(rgb)
    a, b = lab[..., 1], lab[..., 2]
    hue = np.arctan2(b, a)
    cur = np.median(hue[w])
    hue2 = hue + (cur - hue) * 0.35 * s
    c2 = np.hypot(a, b)  # saturation de chaque zone conservée : seule la teinte est homogénéisée
    new = lab.copy()
    new[..., 1] = c2 * np.cos(hue2)
    new[..., 2] = c2 * np.sin(hue2)
    return blend(rgb, from_lab(new), m)


def apply_hsl(rgb, hsl):
    hsv = cv2.cvtColor(rgb.astype(np.float32), cv2.COLOR_RGB2HSV)  # H en degrés
    H, S, V = hsv[..., 0], hsv[..., 1], hsv[..., 2]
    dH = np.zeros_like(H)
    kS = np.zeros_like(S)
    dL = np.zeros_like(V)
    for name, center in HSL_RANGES.items():
        d = hsl.get(name) or {}
        th, ts, tl = (float(d.get(k, 0) or 0) / 100 for k in ('teinte', 'saturation', 'luminance'))
        if not (th or ts or tl):
            continue
        dist = np.abs(((H - center + 180) % 360) - 180)
        wgt = np.clip(1 - dist / 45.0, 0, 1) ** 1.5 * smoothstep(0.03, 0.2, S)
        dH += wgt * th * 30
        kS += wgt * ts
        dL += wgt * tl
    hsv[..., 0] = (H + dH) % 360
    hsv[..., 1] = np.clip(S * (1 + kS), 0, 1)
    out = cv2.cvtColor(hsv, cv2.COLOR_HSV2RGB)
    lab = to_lab(np.clip(out, 0, 1))
    lab[..., 0] = np.clip(lab[..., 0] + dL * 25, 0, 100)
    return from_lab(lab)


def color_grade(rgb, g, s):
    lab = to_lab(rgb)
    L = lab[..., 0] / 100
    shw = (1 - smoothstep(0.1, 0.6, L))
    hiw = smoothstep(0.4, 0.95, L)
    lab[..., 1] += (g['sh'][0] * shw + g['hi'][0] * hiw) * s
    lab[..., 2] += (g['sh'][1] * shw + g['hi'][1] * hiw) * s
    lab[..., 1] *= 1 + g['sat'] * s
    lab[..., 2] *= 1 + g['sat'] * s
    x = L
    x = x + g['con'] * s * (x - 0.5) * (1 - np.abs(2 * x - 1)) * 2
    x = g['fade'] * s + x * (1 - g['fade'] * s)
    lab[..., 0] = np.clip(x, 0, 1) * 100
    return from_lab(lab)


def color_match(rgb, ref, s):
    """Correspondance colorimétrique (statistiques Lab, méthode de Reinhard)."""
    src = to_lab(rgb)
    r = cv2.resize(ref, (min(800, ref.shape[1]), int(ref.shape[0] * min(800, ref.shape[1]) / ref.shape[1])))
    tgt = to_lab(r)
    out = src.copy()
    for c, wgt in ((0, 0.5), (1, 1.0), (2, 1.0)):
        ms, ss = src[..., c].mean(), src[..., c].std() + 1e-3
        mt, st = tgt[..., c].mean(), tgt[..., c].std() + 1e-3
        k = np.clip(st / ss, 0.5, 2.0)
        out[..., c] = src[..., c] + (((src[..., c] - ms) * k + mt) - src[..., c]) * wgt
    return blend(rgb, from_lab(out), np.full(rgb.shape[:2], s, np.float32))


def parse_cube(text):
    size, dmin, dmax, vals = None, np.zeros(3), np.ones(3), []
    for line in str(text).splitlines():
        line = line.strip()
        if not line or line.startswith('#') or line.startswith('TITLE'):
            continue
        if line.startswith('LUT_3D_SIZE'):
            size = int(line.split()[1])
        elif line.startswith('DOMAIN_MIN'):
            dmin = np.array([float(v) for v in line.split()[1:4]])
        elif line.startswith('DOMAIN_MAX'):
            dmax = np.array([float(v) for v in line.split()[1:4]])
        elif line.startswith('LUT_1D_SIZE'):
            return None
        elif re.match(r'^[-+0-9.eE]', line):
            parts = line.split()
            if len(parts) >= 3:
                vals.append([float(v) for v in parts[:3]])
    if not size or len(vals) != size ** 3:
        return None
    # ordre .cube : R varie le plus vite → table[b, g, r]
    table = np.array(vals, np.float32).reshape(size, size, size, 3)
    return table, dmin.astype(np.float32), dmax.astype(np.float32)


def apply_lut(rgb, table, dmin, dmax):
    n = table.shape[0]
    x = np.clip((rgb - dmin) / (dmax - dmin), 0, 1) * (n - 1)
    i0 = np.floor(x).astype(np.int32)
    i1 = np.minimum(i0 + 1, n - 1)
    f = x - i0
    r0, g0, b0 = i0[..., 0], i0[..., 1], i0[..., 2]
    r1, g1, b1 = i1[..., 0], i1[..., 1], i1[..., 2]
    fr, fg, fb = f[..., 0:1], f[..., 1:2], f[..., 2:3]

    def T(b, g, r):
        return table[b, g, r]
    c00 = T(b0, g0, r0) * (1 - fr) + T(b0, g0, r1) * fr
    c01 = T(b0, g1, r0) * (1 - fr) + T(b0, g1, r1) * fr
    c10 = T(b1, g0, r0) * (1 - fr) + T(b1, g0, r1) * fr
    c11 = T(b1, g1, r0) * (1 - fr) + T(b1, g1, r1) * fr
    c0 = c00 * (1 - fg) + c01 * fg
    c1 = c10 * (1 - fg) + c11 * fg
    return np.clip(c0 * (1 - fb) + c1 * fb, 0, 1).astype(np.float32)
