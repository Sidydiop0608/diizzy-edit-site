"""Module D — Retouche des cheveux."""
import cv2
import numpy as np

from .util import gblur, to_lab, from_lab, feather, in_region, hex_to_rgb, recolor_lab, smoothstep, bbox_of, blend
from .skin import p


def color_region(an):
    """Zone des cheveux (sans la peau) utilisée pour le changement de couleur."""
    return an.mask('hair') * (1 - 0.9 * an.mask('skin'))


def apply(rgb, an, params):
    u = an.unit
    # on écarte la peau du masque pour éviter une frange colorée sur le front
    hair = color_region(an)
    if hair.max() < 0.05:
        an.warnings.append("Cheveux : aucune chevelure détectée.")
        return rgb
    out = rgb

    reb = p(params, 'rebelles')
    if reb > 0:
        out = _flyaways(out, an, hair, reb, u)

    net, reflets, volume = p(params, 'nettete'), p(params, 'reflets'), p(params, 'volume')
    defi = p(params, 'definition')
    if max(net, reflets, volume, defi) > 0:
        def fix(crop, m):
            lab = to_lab(crop)
            L = lab[..., 0]
            if reflets > 0:  # reflets indésirables (brillance, flash)
                Lloc = gblur(L, 6 * u)
                hi = smoothstep(4, 18, L - Lloc)
                L = L - (L - Lloc) * hi * 0.8 * reflets
            if volume > 0:  # effet de volume : contraste à moyenne échelle (mèches plus marquées)
                Lm = gblur(L, 4 * u)
                L = L + (Lm - gblur(L, 16 * u)) * 0.6 * volume
            if defi > 0:
                # Définition des boucles : on « ouvre » les cheveux très foncés
                # (les mèches deviennent visibles) avec un reflet froid discret.
                x = np.clip(L / 100, 0, 1)
                L = 100 * (1 - (1 - x) ** (1 + 1.2 * defi))
                strands = np.clip(L - gblur(L, 3 * u), -6, 6)
                L = L + strands * 2.2 * defi
                lab[..., 2] = lab[..., 2] - 3.0 * defi * m
            if net > 0:
                d1 = np.clip(L - gblur(L, 0.9 * u), -4, 4)  # écrêté : pas de points blancs
                L = L + d1 * 2.0 * net + (gblur(L, 0.9 * u) - gblur(L, 4 * u)) * 1.0 * net
            lab[..., 0] = L
            return from_lab(lab)
        out = in_region(out, hair, fix, pad=20 * u)

    target = params.get('couleur_cible')
    hue = float(params.get('teinte', 0) or 0)
    sat = float(params.get('saturation', 0) or 0) / 100.0
    if target:
        out = recolor_lab(out, hair, target_rgb=hex_to_rgb(target), keep_light=0.95)
    elif hue != 0 or sat != 0:
        out = recolor_lab(out, hair, hue_shift=hue, sat=sat)
    return out


def _flyaways(rgb, an, hair, s, u):
    """Cheveux rebelles : fines mèches qui dépassent de la masse sur le fond.
    On garde la « masse » de la chevelure et on rebouche les fils fins qui
    sortent sur l'arrière-plan."""
    binm = (hair > 0.35).astype(np.uint8)
    k = max(5, int((6 + 10 * s) * u))
    # « Masse » de la chevelure : ouverture morphologique calculée en basse
    # résolution (rapide), puis remise à la taille de l'image.
    H, W = binm.shape
    f = max(1.0, k / 9.0)
    sw, sh = max(8, int(W / f)), max(8, int(H / f))
    small = cv2.resize(binm, (sw, sh), interpolation=cv2.INTER_AREA)
    ks = max(3, int(round(k / f))) | 1
    small = cv2.morphologyEx(small, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (ks, ks)))
    core = (cv2.resize(small.astype(np.float32), (W, H), interpolation=cv2.INTER_LINEAR) > 0.5).astype(np.uint8)
    # Zone de recherche autour de la masse (distance plutôt que dilatation géante)
    d_out = cv2.distanceTransform((1 - core).astype(np.uint8), cv2.DIST_L2, 3)
    core = (d_out <= 2).astype(np.uint8)
    halo = ((d_out > 2) & (d_out <= 3 * k)).astype(np.uint8)
    bg = an.mask('background') > 0.3
    # Fils sombres ou clairs fins sur le fond, détectés par morphologie
    L = to_lab(rgb)[..., 0]
    kk = max(3, int(3 * u)) | 1
    se2 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (kk, kk))
    Lu = np.ascontiguousarray(L.astype(np.float32))
    thin = (cv2.morphologyEx(Lu, cv2.MORPH_BLACKHAT, se2) > (6 - 3 * s)) | \
           (cv2.morphologyEx(Lu, cv2.MORPH_TOPHAT, se2) > (8 - 4 * s))
    # Garde-fous : uniquement des fils FINS (épaisseur ≤ ~2 unités), entourés
    # surtout de fond, et jamais à proximité de la peau.
    dist = cv2.distanceTransform(binm, cv2.DIST_L2, 3)
    fine = dist <= (1.5 * u + 1)
    near_bg = gblur(an.mask('background'), 3 * u) > 0.45
    skin_zone = cv2.distanceTransform((an.mask('skin') <= 0.3).astype(np.uint8), cv2.DIST_L2, 3) <= 4 * u
    strays = (((binm.astype(bool) & ~core.astype(bool) & fine) | (thin & bg)) & (halo > 0)
              & near_bg & ~skin_zone)
    strays = cv2.dilate(strays.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (3, 3)))
    if strays.sum() == 0:
        return rgb
    bb = bbox_of(strays.astype(np.float32), pad=int(10 * u) + 4)
    y0, y1, x0, x1 = bb
    crop = rgb[y0:y1, x0:x1]
    from .util import fill_holes
    filled = fill_holes(crop, strays[y0:y1, x0:x1], max(1.0, 0.8 * u))
    m = feather(strays[y0:y1, x0:x1].astype(np.float32), 0.7) * s
    out = rgb.copy()
    out[y0:y1, x0:x1] = blend(crop, filled, np.clip(m * 1.5, 0, 1))
    return out
