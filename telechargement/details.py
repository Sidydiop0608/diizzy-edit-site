"""Module G — Mains et détails."""
import cv2
import numpy as np

from .util import gblur, to_lab, from_lab, blend, spot_mask, inpaint_spots, in_region, smoothstep, feather
from .skin import p


def apply(rgb, an, params):
    u = an.unit
    out = rgb
    body = an.mask('body_skin') * (1 - an.mask('face_area'))
    has_body = body.max() > 0.05

    imp, cic = p(params, 'imperfections'), p(params, 'cicatrices')
    if (imp > 0 or cic > 0) and has_body:
        lab = to_lab(out)
        allowed = (body > 0.6).astype(np.float32)
        spots = np.zeros(body.shape, np.uint8)
        if imp > 0:
            spots |= spot_mask(lab[..., 0], u, imp, 2, int(40 * u * u), allowed, dark=True, red=lab[..., 1])
        if cic > 0:
            spots |= spot_mask(lab[..., 0], 1.5 * u, cic, int(3 * u * u), int(220 * u * u), allowed, dark=True, bright=True)
        out = inpaint_spots(out, spots, u)

    veines = p(params, 'veines')
    if veines > 0 and has_body:
        def fix(crop, m):
            lab = to_lab(crop)
            L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
            band = gblur(L, 1.2 * u) - gblur(L, 7 * u)
            bl = b - gblur(b, 7 * u)
            vein = smoothstep(0.5, 4, -band) * smoothstep(0, 3, -bl + 1)
            vein = gblur(vein.astype(np.float32), 0.8 * u)
            L = L - band * vein * 0.85 * veines
            a = a + (gblur(a, 7 * u) - a) * vein * 0.8 * veines
            b = b + (gblur(b, 7 * u) - b) * vein * 0.8 * veines
            return from_lab(np.stack([L, a, b], -1))
        out = in_region(out, body, fix, pad=15 * u)

    ongles = p(params, 'ongles')
    if ongles > 0 and has_body:
        # Version 1 : uniformise les petites zones claires/rosées aux extrémités
        # (ongles et cuticules) détectées dans la peau du corps. Une détection
        # précise des ongles (modèle « mains ») arrive en version 2.
        def nails(crop, m):
            lab = to_lab(crop)
            L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
            Ll = gblur(L, 1.0 * u)
            L = Ll + (L - Ll) * (1 - 0.5 * ongles)  # cuticules / peaux adoucies
            a = a + (gblur(a, 2.5 * u) - a) * 0.5 * ongles
            return from_lab(np.stack([L, a, b], -1))
        out = in_region(out, body * 0.6, nails, pad=10 * u)

    bruit = p(params, 'bruit')
    if bruit > 0:
        out = denoise(out, bruit, an.mask('skin'))
    net = p(params, 'nettete')
    if net > 0:
        # la peau n'est presque pas accentuée (sinon les pores ressortent)
        out = sharpen(out, net, 1 - 0.85 * an.mask('skin'))
    return out


def denoise(rgb, s, skin=None):
    lab = to_lab(rgb)
    L = lab[..., 0]
    # Bruit de chrominance (taches colorées) : fortement lissé
    sig_c = 1.0 + 2.5 * s
    lab[..., 1] = gblur(lab[..., 1], sig_c)
    lab[..., 2] = gblur(lab[..., 2], sig_c)
    # Bruit de luminance : filtre bilatéral (préserve les contours)
    Lf = cv2.bilateralFilter(L.astype(np.float32), d=5, sigmaColor=3 + 6 * s, sigmaSpace=2)
    k = (0.4 + 0.5 * s)
    if skin is not None:
        k = k * (1 - 0.8 * skin)  # sur la peau : surtout le bruit de couleur, le grain reste
    lab[..., 0] = L + (Lf - L) * k
    return from_lab(lab)


def sharpen(rgb, s, weight=None):
    lab = to_lab(rgb)
    L = lab[..., 0]
    blur = gblur(L, 1.0)
    detail = L - blur
    # seuil : on ne renforce pas le bruit dans les aplats
    mask = smoothstep(0.6, 2.5, np.abs(gblur(detail, 1.0)) * 3)
    if weight is not None:
        mask = mask * weight
    lab[..., 0] = L + detail * 1.4 * s * mask
    return from_lab(lab)
