"""Module H — Photos prises HORS STUDIO (extérieur, lieu, rue, soirée).

Hors studio, la lumière n'est pas maîtrisée : soleil dur, ombre bleutée,
reflets verts de la végétation, lumières mixtes (flash + lampes chaudes),
fond trop clair ou trop sombre, brume, bruit de haute sensibilité.
Chaque réglage agit séparément sur le SUJET ou sur le DÉCOR, pour laisser
le photographe composer sa lumière comme il l'entend.

Curseurs 0..100 (ceux qui ont un « min » négatif vont de -100 à 100).
"""
import cv2
import numpy as np

from .util import kernel_blur, gblur, mblur, to_lab, from_lab, blend, smoothstep, feather, guided_filter, luminance
from .skin import p


def _person(an, rgb):
    """Sujet(s) avec contours affinés (cheveux) ; le décor = 1 - sujet."""
    key = '_ext_person'
    if key not in an._cache:
        m = an.mask('person')
        try:
            m = np.clip(guided_filter(luminance(rgb), m, max(2, int(3 * an.unit)), 1e-3), 0, 1)
        except Exception:
            pass
        an._cache[key] = m.astype(np.float32)
    return an._cache[key]


def _curve(L, g):
    """Courbe d'exposition douce (L en 0..100), g de -1 à 1."""
    x = np.clip(L / 100.0, 0, 1)
    if g >= 0:
        y = 1 - (1 - x) ** (1 + 1.6 * g)
    else:
        y = x ** (1 - 1.6 * g)
    return y * 100.0


def _temp_tint(lab, t, m=None):
    """Température (t : -1 froid … +1 chaud) dans le Lab."""
    w = 1.0 if m is None else m
    lab[..., 2] += 14.0 * t * w
    lab[..., 1] += 1.5 * t * w
    return lab


def _sky_mask(rgb, lab, bg, u):
    """Ciel : partie haute du décor, claire, peu texturée, bleue ou blanche."""
    h, w = rgb.shape[:2]
    L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
    tex = gblur(np.abs(L - gblur(L, 2 * u)), 4 * u)
    yy = np.linspace(1, 0, h, dtype=np.float32)[:, None] * np.ones((1, w), np.float32)
    s = smoothstep(55, 80, L) * (1 - smoothstep(2.5, 6, tex)) * smoothstep(-0.05, 0.35, yy)
    s *= np.clip(1 - smoothstep(10, 25, a), 0, 1)                 # pas les tons chair / orangés
    s *= np.clip(smoothstep(-60, -5, -b) + smoothstep(-5, 10, -b), 0, 1)  # bleu ou neutre
    s = s * (bg > 0.8)
    # le ciel est d'un seul tenant et touche le haut de l'image
    n, lab_, st, _ = cv2.connectedComponentsWithStats((s > 0.4).astype(np.uint8), connectivity=8)
    keep = np.zeros(n, np.uint8)
    for i in range(1, n):
        if st[i, cv2.CC_STAT_TOP] < 0.08 * h and st[i, cv2.CC_STAT_AREA] > 0.004 * h * w:
            keep[i] = 1
    return feather(keep[lab_].astype(np.float32), 3 * u) * bg


def _green_mask(lab, bg):
    """Végétation : teintes jaune-vert à vert dans le décor."""
    a, b = lab[..., 0 + 1], lab[..., 2]
    hue = np.degrees(np.arctan2(b, a)) % 360          # vert ~ 100–170°
    chroma = np.hypot(a, b)
    return (smoothstep(85, 110, hue) * (1 - smoothstep(160, 185, hue)) * smoothstep(6, 16, chroma) * bg).astype(np.float32)


def apply(rgb, an, params):
    u = an.unit
    out = rgb.copy()
    person = _person(an, rgb)
    bg = np.clip(1 - person, 0, 1)
    skin = an.mask('skin')

    # ---------------------------------------------------------- SUJET
    deb = p(params, 'deboucher_sujet')
    exp_s = p(params, 'expo_sujet')               # -1..1
    if deb > 0 or exp_s:
        lab = to_lab(out)
        L = lab[..., 0]
        L2 = L
        if exp_s:
            L2 = _curve(L2, exp_s * 0.8)
        if deb > 0:
            # remonte les OMBRES du sujet (contre-jour, soleil dur, flash faible)
            base = gblur(L2, 6 * u)
            lift = (1 - smoothstep(15, 60, base)) * deb * 15.0
            L2 = L2 + lift * (1 - L2 / 110.0)
        lab[..., 0] = np.clip(L2, 0, 100)
        # peau débouchée en priorité ; vêtements un peu ; cheveux à peine
        # (des cheveux noirs éclaircis deviennent gris) ; jamais le décor
        wsub = np.clip(skin * 1.0 + an.mask('clothes') * 0.6 + an.mask('hair') * 0.15
                       + an.mask('others') * 0.4, 0, 1)
        wsub = wsub * smoothstep(0.4, 0.8, person)
        if exp_s:
            wsub = np.maximum(wsub, smoothstep(0.4, 0.8, person) * 0.85)
        out = blend(out, from_lab(lab), wsub)

    relief = p(params, 'lumiere_visage')
    if relief > 0 and an.faces:
        # lumière douce posée sur le visage (comme un réflecteur)
        fa = an.mask('face_area')
        soft = gblur(fa, 12 * u)
        soft = soft / max(float(soft.max()), 1e-3)
        lab = to_lab(out)
        lab[..., 0] = np.clip(lab[..., 0] + soft * relief * 10.0 * (1 - lab[..., 0] / 110.0), 0, 100)
        out = from_lab(lab)

    domi = p(params, 'dominante_peau')
    if domi > 0 and skin.max() > 0.3:
        # reflets verts (feuillage), orangés (lampes) ou bleus (ombre) sur la
        # peau : la teinte de la peau est ramenée vers un ton chair naturel,
        # sans toucher à sa luminosité ni à la carnation.
        lab = to_lab(out)
        m = skin > 0.6
        a, b = lab[..., 1], lab[..., 2]
        ha = np.degrees(np.arctan2(np.median(b[m]), np.median(a[m])))
        target = 58.0                               # ton chair (Lab), toutes carnations
        dh = np.clip(target - ha, -25, 25) * domi
        c, hh = np.hypot(a, b), np.arctan2(b, a) + np.radians(dh)
        new = lab.copy()
        new[..., 1], new[..., 2] = c * np.cos(hh), c * np.sin(hh)
        w = feather((skin > 0.4).astype(np.float32), 2 * u) * np.maximum(person, skin)
        out = blend(out, from_lab(new), np.clip(w, 0, 1))

    t_s = p(params, 'temperature_sujet')
    t_b = p(params, 'temperature_decor')
    if t_s or t_b:
        # lumière mixte : flash froid + lampes chaudes, ombre bleue + soleil…
        lab = to_lab(out)
        lab = _temp_tint(lab, t_s, person)
        lab = _temp_tint(lab, t_b, bg)
        out = from_lab(lab)

    # ---------------------------------------------------------- DÉCOR
    lab = None
    e_b = p(params, 'expo_decor')
    sat_b = p(params, 'saturation_decor')
    if e_b or sat_b:
        lab = to_lab(out)
        L = _curve(lab[..., 0], e_b * 0.9) if e_b else lab[..., 0]
        k = 1 + sat_b * 0.9
        new = np.stack([L, lab[..., 1] * k, lab[..., 2] * k], -1).astype(np.float32)
        out = blend(out, from_lab(new), bg)

    ciel = p(params, 'ciel')
    if ciel > 0:
        lab = to_lab(out)
        sky = _sky_mask(out, lab, bg, u)
        if sky.max() > 0.2:
            new = lab.copy()
            new[..., 0] = lab[..., 0] - ciel * 12.0 * smoothstep(60, 100, lab[..., 0])   # récupère les nuages
            new[..., 2] = lab[..., 2] - ciel * 14.0                                      # plus bleu
            new[..., 1] = lab[..., 1] - ciel * 2.0
            out = blend(out, from_lab(new), sky)
        else:
            an.warnings.append("Hors studio : aucun ciel détecté.")

    vt, vs = p(params, 'verdure_teinte'), p(params, 'verdure_saturation')
    if vt or vs:
        lab = to_lab(out)
        g = _green_mask(lab, bg)
        if g.max() > 0.2:
            a, b = lab[..., 1], lab[..., 2]
            c = np.hypot(a, b) * (1 + 0.8 * vs)
            hh = np.arctan2(b, a) + np.radians(25.0 * vt)    # + = émeraude, - = vert jaune sec
            new = np.stack([lab[..., 0], c * np.cos(hh), c * np.sin(hh)], -1).astype(np.float32)
            out = blend(out, from_lab(new), g)

    brume = p(params, 'brume')
    if brume:
        # brume / voile (contre-jour, chaleur, pollution) : contraste local
        # retrouvé surtout dans le décor
        lab = to_lab(out)
        L = lab[..., 0]
        base = gblur(L, 25 * u)
        dark = np.percentile(L, 1)
        k = brume
        L2 = L + (L - base) * 0.6 * k - (base - dark) * 0.18 * max(k, 0)
        new = lab.copy()
        new[..., 0] = np.clip(L2, 0, 100)
        new[..., 1:] *= 1 + 0.25 * k
        out = blend(out, from_lab(new), np.clip(bg + 0.35 * person, 0, 1))

    doree = p(params, 'lumiere_doree')
    if doree > 0:
        # lumière d'heure dorée venant d'un côté (curseur « direction »)
        h, w = out.shape[:2]
        side = params.get('direction_lumiere', 'gauche')
        xx = np.linspace(0, 1, w, dtype=np.float32)[None, :] * np.ones((h, 1), np.float32)
        yy = np.linspace(0, 1, h, dtype=np.float32)[:, None] * np.ones((1, w), np.float32)
        ramp = {'gauche': 1 - xx, 'droite': xx, 'haut': 1 - yy}.get(side, 1 - xx)
        ramp = smoothstep(0.2, 1.0, ramp)
        lab = to_lab(out)
        L = lab[..., 0]
        lit = smoothstep(10, 60, L)          # la lumière se pose sur ce qui est éclairé, pas dans les noirs
        lab[..., 0] = np.clip(L * (1 + ramp * doree * 0.22 * lit), 0, 100)
        warm = (ramp * 0.7 + 0.3) * doree * (0.35 + 0.65 * lit)
        lab[..., 2] += warm * 16.0
        lab[..., 1] += warm * 4.0
        out = from_lab(lab)

    vign = p(params, 'vignettage')
    if vign:
        h, w = out.shape[:2]
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        cy, cx = h / 2.0, w / 2.0
        try:
            ys, xs = np.where(person > 0.5)
            if len(ys):
                cy, cx = float(np.median(ys)), float(np.median(xs))   # centré sur le sujet
        except Exception:
            pass
        r = np.hypot((yy - cy) / (0.75 * h), (xx - cx) / (0.75 * w))
        v = smoothstep(0.35, 1.25, r)
        g = 1 - 0.55 * vign * v if vign > 0 else 1 + 0.4 * (-vign) * v
        out = np.clip(out * g[..., None], 0, 1)

    # ---------------------------------------------------------- FLOU & BRUIT
    bok = p(params, 'flou_decor')
    if bok > 0:
        # profondeur de champ : le flou augmente en s'éloignant du sujet
        h, w = out.shape[:2]
        dist = cv2.distanceTransform((person < 0.5).astype(np.uint8), cv2.DIST_L2, 5)
        dist = dist / max(1.0, 0.25 * max(h, w))
        hard = (person < 0.2).astype(np.float32)
        kind = str(params.get('flou_type') or 'progressif')
        wb = np.clip(bg * smoothstep(0.0, 0.08, np.clip(dist, 0, 1)) + bg * 0.6, 0, 1) * bg
        if kind in ('objectif', 'uniforme', 'mouvement', 'zoom'):
            ctr = None
            ys, xs = np.where(person > 0.5)
            if len(ys):
                ctr = (float(np.median(ys)), float(np.median(xs)))
            blurred = kernel_blur(out, hard, kind, (3 + 16 * bok) * u, center=ctr)
            if kind != 'zoom':
                # un peu plus doux près du sujet, plein effet au loin
                b1 = kernel_blur(out, hard, kind, (1.5 + 5 * bok) * u, center=ctr)
                t = np.clip(dist * 2.5, 0, 1)[..., None]
                blurred = b1 * (1 - t) + blurred * t
        elif kind == 'tiltshift':
            # effet maquette : bande nette horizontale au niveau du sujet, flou au-dessus et en dessous
            yy = np.arange(h, dtype=np.float32)[:, None] * np.ones((1, w), np.float32)
            ys = np.where(person > 0.5)[0]
            cy = float(np.median(ys)) if len(ys) else h / 2.0
            band = 0.12 * h
            dv = np.clip((np.abs(yy - cy) - band) / (0.35 * h), 0, 1)
            b1 = gblur(out, (2 + 6 * bok) * u)
            b2 = gblur(out, (5 + 20 * bok) * u)
            blurred = b1 * (1 - dv[..., None]) + b2 * dv[..., None]
            wb = np.clip(smoothstep(0.0, 0.7, dv) * (1 - 0.95 * person), 0, 1)
            sat = to_lab(blurred)
            sat[..., 1:] *= 1 + 0.25 * bok          # couleurs « maquette » un peu plus vives
            blurred = from_lab(sat)
        else:
            b1 = mblur(out, (1.5 + 4 * bok) * u, hard)
            b2 = mblur(out, (4 + 14 * bok) * u, hard)
            t = np.clip(dist, 0, 1)[..., None]
            blurred = b1 * (1 - t) + b2 * t
        out = blend(out, blurred, wb)
        an.full_res_replace = getattr(an, 'full_res_replace', []) + [(wb, 'flou')]

    bruit = p(params, 'bruit_iso')
    if bruit > 0:
        # haute sensibilité : bruit de couleur partout, bruit de luminance
        # surtout dans le décor (la peau garde son grain)
        lab = to_lab(out)
        new = lab.copy()
        for i in (1, 2):
            new[..., i] = gblur(lab[..., i], (0.8 + 2.0 * bruit) * u)
        Ls = guided_filter(lab[..., 0] / 100.0, lab[..., 0] / 100.0, max(2, int(1.5 * u)), 1e-4 + 2e-3 * bruit) * 100
        wl = np.clip(bg * bruit + person * 0.3 * bruit, 0, 1)
        new[..., 0] = lab[..., 0] + (Ls - lab[..., 0]) * wl
        out = from_lab(new)
        an.full_res_replace = getattr(an, 'full_res_replace', []) + [(np.clip(bg * bruit, 0, 1) * 0.8, 'bruit')]

    return np.clip(out, 0, 1).astype(np.float32)
