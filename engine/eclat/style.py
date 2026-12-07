"""Module « Rendu » — finition de style portrait professionnel.

Inspiré de l'analyse de portraits publiés par des photographes
(portraits corporate, éditoriaux, low-key) :
  • fond sombre et dense, vignettage, noirs profonds ;
  • peau chaude, riche et lumineuse (« glow » sur le front, les pommettes,
    l'arête du nez) ;
  • traits très nets : yeux, cils, sourcils, lèvres, barbe, contour des
    cheveux (aspect « HD ») ;
  • micro-contraste (clarté) sur le sujet, qui se détache du fond ;
  • virage couleur : ombres légèrement froides, lumières chaudes.

Chaque effet a son propre curseur : le photographe compose son rendu.
"""
import cv2
import numpy as np

from .util import gblur, mblur, to_lab, from_lab, blend, smoothstep, feather, guided_filter, luminance
from .skin import p


def _person(an, rgb):
    key = '_style_person'
    if key not in an._cache:
        m = an.mask('person')
        try:
            m = np.clip(guided_filter(luminance(rgb), m, max(2, int(3 * an.unit)), 1e-3), 0, 1)
        except Exception:
            pass
        an._cache[key] = m.astype(np.float32)
    return an._cache[key]


def apply(rgb, an, params):
    u = an.unit
    out = rgb.copy()
    person = _person(an, rgb)
    bg = np.clip(1 - person, 0, 1)
    skin = an.mask('skin')

    # ---------------------------------------------------- fond low-key
    fs = p(params, 'fond_sombre')
    if fs:
        lab = to_lab(out)
        k = fs
        L = lab[..., 0]
        if k > 0:      # fond assombri, plus dense, un peu désaturé
            L2 = L * (1 - 0.85 * k) ** 1.2
            ab = 1 - 0.35 * k
        else:          # fond éclairci (rendu « high-key »)
            L2 = L + (100 - L) * (-k) * 0.5
            ab = 1 + 0.2 * k
        new = np.stack([np.clip(L2, 0, 100), lab[..., 1] * ab, lab[..., 2] * ab], -1).astype(np.float32)
        out = blend(out, from_lab(new), bg)

    vig = p(params, 'vignettage_sujet')
    if vig > 0:
        h, w = out.shape[:2]
        ys, xs = np.where(person > 0.5)
        cy, cx = (float(np.median(ys)), float(np.median(xs))) if len(ys) else (h / 2, w / 2)
        yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
        r = np.hypot((yy - cy) / (0.8 * h), (xx - cx) / (0.8 * w))
        v = smoothstep(0.25, 1.1, r)
        g = 1 - 0.7 * vig * v * (0.35 + 0.65 * bg)
        out = np.clip(out * g[..., None], 0, 1)

    # ---------------------------------------------------- sujet
    pop = p(params, 'detacher_sujet')
    if pop > 0:
        # le sujet se détache : un peu plus lumineux et contrasté que le décor
        lab = to_lab(out)
        L = lab[..., 0]
        base = gblur(L, 20 * u)
        L2 = L + (L - base) * 0.35 * pop + 3.0 * pop * smoothstep(10, 50, L)
        lab[..., 0] = np.clip(L2, 0, 100)
        out = blend(out, from_lab(lab), person)

    cl = p(params, 'clarte_sujet')
    if cl:
        # micro-contraste (clarté) : relief des tissus, des cheveux, du visage
        lab = to_lab(out)
        L = lab[..., 0]
        b1 = guided_filter(L / 100.0, L / 100.0, max(2, int(4 * u)), 2e-3) * 100
        detail = L - b1
        mid = smoothstep(5, 30, L) * (1 - smoothstep(75, 98, L))      # pas dans les noirs ni les blancs
        wsk = 1 - 0.5 * skin                                          # la peau un peu moins
        lab[..., 0] = np.clip(L + detail * cl * 0.9 * mid * wsk, 0, 100)
        out = blend(out, from_lab(lab), np.clip(person * 1.0 + bg * 0.2, 0, 1))

    # ---------------------------------------------------- peau
    chaud = p(params, 'peau_riche')
    if chaud > 0 and skin.max() > 0.3:
        # peau chaude et riche : demi-tons plus dorés / cuivrés, un peu plus denses
        lab = to_lab(out)
        L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
        midt = smoothstep(8, 30, L) * (1 - smoothstep(70, 92, L))
        c = 1 + 0.25 * chaud * midt
        lab[..., 1] = a * c + 2.0 * chaud * midt
        lab[..., 2] = b * c + 4.0 * chaud * midt
        out = blend(out, from_lab(lab), skin)

    glow = p(params, 'glow_peau')
    if glow > 0 and skin.max() > 0.3:
        # « glow » : les hautes lumières de la peau (front, pommettes, nez,
        # épaules) deviennent lumineuses et satinées, avec un léger halo doux
        lab = to_lab(out)
        L = lab[..., 0]
        sk = skin > 0.5
        if sk.sum() > 100:
            ref = np.percentile(L[sk], 70)
            hi = smoothstep(ref - 4, ref + 18, gblur(L, 2 * u)) * skin
            bloom = gblur(hi, 6 * u)
            L2 = L + glow * (hi * 9.0 + bloom * 5.0) * (1 - L / 105.0)
            lab[..., 0] = np.clip(L2, 0, 100)
            lab[..., 1] = lab[..., 1] * (1 - 0.1 * glow * hi)
            out = from_lab(lab)

    # ---------------------------------------------------- tonalité
    noirs = p(params, 'noirs_profonds')
    if noirs > 0:
        lab = to_lab(out)
        L = lab[..., 0]
        x = np.clip(L / 100.0, 0, 1)
        t = 0.08 + 0.12 * noirs
        y = np.where(x < t, x * (x / t) ** (0.6 * noirs), x)        # noirs plus denses, demi-tons intacts
        lab[..., 0] = y * 100
        out = from_lab(lab)

    vo, vl = p(params, 'ombres_froides'), p(params, 'lumieres_chaudes')
    if vo or vl:
        lab = to_lab(out)
        L = lab[..., 0]
        sh = 1 - smoothstep(10, 45, L)
        hl = smoothstep(45, 85, L)
        lab[..., 2] += -9.0 * vo * sh + 7.0 * vl * hl
        lab[..., 1] += -1.5 * vo * sh + 2.0 * vl * hl
        out = from_lab(lab)

    return np.clip(out, 0, 1).astype(np.float32)
