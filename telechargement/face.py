"""Module B — Retouche du visage (yeux, dents, lèvres, sourcils, symétrie).
Nécessite le modèle de points du visage. Curseurs 0..100."""
import cv2
import numpy as np

from .util import gblur, mblur, to_lab, from_lab, blend, smoothstep, in_region, feather
from .analysis import (LIPS_OUTER, LIPS_INNER, RIGHT_BROW, LEFT_BROW, FACE_OVAL)
from .skin import p, under_eyes


def apply(rgb, an, params):
    if not an.faces:
        an.warnings.append("Visage : aucun visage détecté, module ignoré.")
        return rgb
    u = an.unit
    out = rgb
    lun = p(params, 'reflets_lunettes')
    if lun > 0:   # d'abord les verres : l'œil retrouvé derrière peut ensuite être retouché
        from .glasses import remove_glare
        out = remove_glare(out, an, lun, u)
    for f in an.faces:
        out = _eyes(out, an, f, params, u)
        out = _mouth(out, an, f, params, u)
        out = _brows(out, an, f, p(params, 'sourcils'), u)
    poches = p(params, 'poches')
    if poches > 0:
        out = under_eyes(out, an, 0.0, poches)
    harmo = p(params, 'harmonisation')
    if harmo > 0:
        out = _harmonize(out, an, harmo, u)
    sym = p(params, 'symetrie')
    if sym > 0:
        for f in an.faces:
            out = _symmetry(out, an, f, sym)
    return out


def _eyes(rgb, an, f, params, u):
    eclat, net, rouge = p(params, 'yeux_eclat'), p(params, 'yeux_nettete'), p(params, 'yeux_rouges')
    veines, catch = p(params, 'veines_yeux'), p(params, 'reflet_iris')
    if max(eclat, net, rouge, veines, catch) <= 0:
        return rgb
    eye = an.poly_mask(an.eyes(f), sigma=0.4 * u)
    eye_core = an.poly_mask(an.eyes(f), sigma=0.6 * u) * (eye > 0.6)
    iris = np.zeros_like(eye)
    for ctr, r in an.iris_circles(f):
        cv2.circle(iris, (int(round(ctr[0])), int(round(ctr[1]))), max(1, int(round(r))), 1.0, -1)
    iris = feather(iris, 0.3 * u) * np.clip(eye * 1.5, 0, 1)
    out = rgb
    if eclat > 0:
        def brighten(crop, m):
            """Blanchir les yeux : seul le BLANC de l'œil (sclère) est éclairci et
            débarrassé de son jaune / rouge. L'iris, la pupille, les cils et le
            trait d'eye-liner ne bougent pas. Reste un blanc naturel, jamais fluo."""
            lab = to_lab(crop)
            L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
            ir = iris_c[...]
            zone = m * (1 - np.clip(ir * 1.4, 0, 1))
            sel = zone > 0.5
            if sel.sum() < 12:
                return crop
            hi = float(np.percentile(L[sel], 92))
            lo = 0.5 * hi
            # poids « c'est du blanc d'œil » : clair dans la zone (pas les cils)
            w = zone * np.clip((L - lo) / max(hi - lo, 1e-3), 0, 1) ** 0.8
            w = gblur(w, 0.25 * u)
            # blanc plus franc, mais plafonné : l'œil garde son modelé (ombre de
            # la paupière, coin de l'œil) et ne vire jamais au blanc « fluo »
            target = min(max(hi + 12.0, 76.0), 92.0)
            lift = np.clip(target - L, 0, 30) * (0.55 + 0.45 * np.clip((L - lo) / max(hi - lo, 1e-3), 0, 1))
            L = L + w * eclat * lift
            a = a * (1 - w * 0.9 * eclat)
            b = b - w * eclat * 0.92 * np.clip(b - 2.5, 0, None)   # garde un blanc ivoire très léger
            return from_lab(np.stack([L, a, b], -1))
        bb = _bb(eye, 4 * u)
        if bb:
            y0, y1, x0, x1 = bb
            iris_c = iris[y0:y1, x0:x1]
            crop = out[y0:y1, x0:x1]
            out = out.copy()
            out[y0:y1, x0:x1] = blend(crop, brighten(crop, eye_core[y0:y1, x0:x1]), eye[y0:y1, x0:x1])
    if net > 0:  # netteté des yeux et des cils
        zone = an.poly_mask(an.eyes(f), sigma=1.5 * u, dilate=2.5 * u)

        def sharpen(crop, m):
            b = gblur(crop, 0.8 * max(1.0, u * 0.6))
            return np.clip(crop + (crop - b) * 1.6 * net, 0, 1)
        out = in_region(out, zone, sharpen, pad=6 * u)
    if veines > 0:  # petits vaisseaux rouges dans le blanc de l'œil
        sclera_m = eye_core * (1 - np.clip(iris * 1.3, 0, 1))
        bb = _bb(eye, 3 * u)
        if bb and sclera_m.max() > 0.3:
            y0, y1, x0, x1 = bb
            crop = out[y0:y1, x0:x1]
            sm = sclera_m[y0:y1, x0:x1]
            lab = to_lab(crop)
            L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
            ref = sm > 0.5
            if ref.sum() > 10:
                am, bm = np.median(a[ref]), np.median(b[ref])
                red = smoothstep(2, 10, a - am) * sm
                Ls = mblur(L, 1.5 * u, (sm > 0.3).astype(np.float32) * (1 - red) + 1e-3)
                L = L + (np.maximum(Ls, L) - L) * red * veines
                a = a + (am - a) * red * veines
                b = b + (bm - b) * red * veines * 0.5
                out = out.copy()
                out[y0:y1, x0:x1] = from_lab(np.stack([L, a, b], -1))
    if catch > 0:  # petit reflet de lumière dans l'iris (regard vivant)
        h_, w_ = out.shape[:2]
        dot = np.zeros((h_, w_), np.float32)
        for ctr, r in an.iris_circles(f):
            if r < 2:
                continue
            cx, cy = ctr[0] - 0.35 * r, ctr[1] - 0.38 * r
            cv2.circle(dot, (int(round(cx)), int(round(cy))), max(1, int(round(0.2 * r))), 1.0, -1)
        if dot.max() > 0:
            dot = gblur(dot, max(0.6, 0.06 * u * 6)) * iris
            dot = dot / max(float(dot.max()), 1e-3)
            out = np.clip(out + (0.95 - out) * (dot * catch * 0.85)[..., None], 0, 1)
    if rouge > 0:  # yeux rouges (flash)
        def redeye(crop, m):
            r, g, b = crop[..., 0], crop[..., 1], crop[..., 2]
            red = smoothstep(0.05, 0.25, r - np.maximum(g, b)) * m
            gb = (g + b) / 2
            res = crop.copy()
            res[..., 0] = r + (gb * 0.9 - r) * red * rouge
            res[..., 1] = g * (1 - 0.15 * red * rouge)
            res[..., 2] = b * (1 - 0.1 * red * rouge)
            return res
        out = in_region(out, iris, redeye, pad=2 * u)
    return out


def _bb(mask, pad):
    from .util import bbox_of
    return bbox_of(mask, pad=int(pad))


def _mouth(rgb, an, f, params, u):
    dents, levres = p(params, 'dents'), p(params, 'levres')
    out = rgb
    if dents > 0:
        inner = an.poly_mask([f[LIPS_INNER]], sigma=0.4 * u)

        def whiten(crop, m):
            lab = to_lab(crop)
            L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
            Lm = np.percentile(L[m > 0.5], 70) if (m > 0.5).sum() > 20 else 60
            # dents = clair et peu rouge (on évite gencives et langue)
            teeth = smoothstep(Lm * 0.45, Lm * 0.8, L) * smoothstep(24, 10, a) * m
            teeth = gblur(teeth.astype(np.float32), 0.5 * u)
            # blanc ivoire naturel : on garde un peu de chaleur (b >= 6)
            b = b - np.clip(b - 6, 0, None) * teeth * 0.95 * dents
            a = a - np.clip(a, 0, None) * teeth * 0.4 * dents
            L = L + teeth * dents * np.clip(91 - L, 0, 25) * 0.7
            return from_lab(np.stack([L, a, b], -1))
        out = in_region(out, inner, whiten, pad=4 * u)
    if levres > 0:
        lips = np.clip(an.poly_mask([f[LIPS_OUTER]], sigma=0.8 * u) - an.poly_mask([f[LIPS_INNER]], sigma=0.4 * u), 0, 1)

        def lipfix(crop, m):
            lab = to_lab(crop)
            L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
            w = m > 0.5
            if w.sum() < 20:
                return crop
            # Couleur uniforme (gerçures, irrégularités), saturation et définition
            am, bm = np.median(a[w]), np.median(b[w])
            a = a + (am - gblur(a, 1.5 * u)) * 0.6 * levres
            b = b + (bm - gblur(b, 1.5 * u)) * 0.6 * levres
            a, b = a * (1 + 0.2 * levres), b * (1 + 0.15 * levres)
            Lb = gblur(L, 1.5 * u)
            L = Lb + (L - Lb) * (1 - 0.35 * levres)  # atténue les ridules des lèvres
            return from_lab(np.stack([L, a, b], -1))
        out = in_region(out, lips, lipfix, pad=4 * u)
    return out


def _brows(rgb, an, f, s, u):
    if s <= 0:
        return rgb
    zone = an.poly_mask([f[RIGHT_BROW], f[LEFT_BROW]], sigma=1.2 * u, dilate=1.5 * u)

    def fix(crop, m):
        lab = to_lab(crop)
        L = lab[..., 0]
        Lb = gblur(L, 4 * u)
        hair = smoothstep(0, 8, Lb - L)  # poils plus sombres que la peau
        hair = gblur(hair.astype(np.float32), 0.8 * u)
        L = L - hair * s * 7
        Ls = gblur(L, 0.7 * u)
        L = L + (L - Ls) * 0.8 * s
        lab[..., 0] = L
        return from_lab(lab)
    return in_region(rgb, zone, fix, pad=6 * u)


def _harmonize(rgb, an, s, u):
    """Éclairage du visage plus homogène (côté trop sombre / trop clair)."""
    zone = an.mask('face_skin') * an.mask('face_area')

    def fix(crop, m):
        lab = to_lab(crop)
        L = lab[..., 0]
        w = m > 0.5
        if w.sum() < 50:
            return crop
        big = gblur(L * m, 25 * u) / np.maximum(gblur(m, 25 * u), 1e-3)
        target = np.median(L[w])
        lab[..., 0] = L + (target - big) * 0.45 * s
        return from_lab(lab)
    return in_region(rgb, zone, fix, pad=40 * u)


def _symmetry(rgb, an, f, s):
    """Symétrie douce : rapproche le contour du visage de son reflet miroir
    par une déformation lissée (type « Fluidité »). Limitée à 30 % de l'écart."""
    oval = f[FACE_OVAL]
    # Axe vertical du visage : milieu entre les coins des yeux et le menton
    top, chin = f[10], f[152]
    axis = chin - top
    n = np.linalg.norm(axis)
    if n < 10:
        return rgb
    d = axis / n
    nrm = np.array([-d[1], d[0]], np.float32)
    rel = oval - top
    t = rel @ d
    side = rel @ nrm
    # Pour chaque point, on cherche le point de l'autre côté à la même hauteur
    targets = oval.copy()
    for i in range(len(oval)):
        opp = np.where(np.sign(side) != np.sign(side[i]))[0]
        if len(opp) == 0 or abs(side[i]) < 2:
            continue
        j = opp[np.argmin(np.abs(t[opp] - t[i]))]
        mean_w = (abs(side[i]) + abs(side[j])) / 2
        targets[i] = top + d * t[i] + nrm * np.sign(side[i]) * mean_w
    disp = (targets - oval) * 0.3 * s
    h, w = rgb.shape[:2]
    bb = _bb(an.mask('face_area'), 0.25 * np.ptp(oval[:, 0]))
    if bb is None:
        return rgb
    y0, y1, x0, x1 = bb
    gy, gx = np.mgrid[y0:y1, x0:x1].astype(np.float32)
    dx = np.zeros_like(gx)
    dy = np.zeros_like(gy)
    wsum = np.full_like(gx, 1e-6)
    sig = 0.12 * np.ptp(oval[:, 0])
    for (px, py), (ux, uy) in zip(oval, disp):
        wgt = np.exp(-((gx - px) ** 2 + (gy - py) ** 2) / (2 * sig * sig))
        dx += wgt * ux
        dy += wgt * uy
        wsum += wgt
    norm = np.maximum(wsum, 1.0)
    mapx = gx - dx / norm
    mapy = gy - dy / norm
    out = rgb.copy()
    out[y0:y1, x0:x1] = cv2.remap(rgb, mapx, mapy, cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT)
    return np.clip(out, 0, 1)
