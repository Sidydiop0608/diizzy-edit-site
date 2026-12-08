"""Reflets sur les verres de lunettes.

Un reflet sur un verre est un VOILE ajouté à l'image : la lumière de la
fenêtre, du ciel ou du fond se superpose à la peau et à l'œil situés
derrière le verre. On le modélise pixel par pixel :

    observé = (peau ou œil derrière le verre) + voile

La peau garde sa « direction » de couleur (sa teinte propre), alors que le
voile est presque neutre (gris-blanc) ou légèrement teinté par le
traitement antireflet (vert, violet, bleu). Chaque pixel est décomposé en
« part peau » + « part voile », le voile est retiré, puis la lumière et la
couleur sous le verre sont raccordées à la peau autour des lunettes. Les
pores, les cils et le regard derrière le verre restent ceux de la photo.

Les points de reflet brûlés (blanc pur) sont reconstruits avec le grain de
la peau voisine. Les reflets naturels de l'œil (catchlights) sont gardés.
"""
import cv2
import numpy as np

from .analysis import RIGHT_EYE, LEFT_EYE, RIGHT_BROW, LEFT_BROW
from .util import gblur, mblur, feather, guided_filter, luminance, fill_holes, smoothstep, inpaint_spots, to_lab


import os as _os
_DEBUG = bool(_os.environ.get('ECLAT_DEBUG'))


class _NullDbg(dict):
    """Hors mode diagnostic : rien n'est gardé en mémoire."""
    def setdefault(self, k, d=None):
        return [] if isinstance(d, list) else (d if d is not None else {})

    def __setitem__(self, k, v):
        pass

    def update(self, *a, **kw):
        pass


DBG = {} if _DEBUG else _NullDbg()
_EXP = {k_: int(v_) for k_, v_ in (s_.split('=') for s_ in _os.environ.get('GLEXP', '').split(',') if '=' in s_)}


def _zone(an, f, shape):
    """Zone de recherche des verres : autour de chaque œil (de la joue au
    sourcil), même de profil."""
    h, w = shape[:2]
    z = np.zeros((h, w), np.float32)
    for eye in (RIGHT_EYE, LEFT_EYE):
        pts = f[eye]
        c = pts.mean(0)
        ew = max(np.ptp(pts[:, 0]), np.ptp(pts[:, 1]) * 2.0, 4.0)
        rx, ry = 1.25 * ew, 1.0 * ew
        cv2.ellipse(z, (int(c[0]), int(c[1] + 0.15 * ew)), (int(rx), int(ry)), 0, 0, 360, 1.0, -1)
    return z


def _eye_protect(an, f, u, shape):
    """Œil (blanc, iris, cils) : il n'a pas la couleur de la peau, il ne doit
    pas être pris pour un voile."""
    m = np.zeros(shape[:2], np.float32)
    for eye in (RIGHT_EYE, LEFT_EYE):
        m = np.maximum(m, an.poly_mask([f[eye]], sigma=0.8 * u))
    k = max(3, int(1.2 * u)) | 1
    return cv2.dilate(m, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))


def _disk(r):
    r = max(1, int(round(r)))
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))


def _tinted_lenses(src, Z, centers, ringL, u, strength, brules=True, min_area=0, max_rel=0.45, ring_mask=None, win_r=0, dark_rel=0.6):
    """Verres TEINTÉS (lunettes de soleil) : on ne voit pas la peau derrière,
    le reflet est une image claire (fenêtre, boîte à lumière, point de
    lumière) posée sur un verre sombre. On le ramène au ton du verre, en
    gardant la teinte du verre et ce qu'on devine derrière (l'œil)."""
    L = luminance(src)
    opened = cv2.morphologyEx(L, cv2.MORPH_OPEN, _disk(2.5 * u))      # le verre sans ses reflets (pour le trouver)
    dark = ((gblur(opened, 1.0 * u) < dark_rel * ringL) & (Z > 0)).astype(np.uint8)
    dark = cv2.morphologyEx(dark, cv2.MORPH_CLOSE, _disk(4.0 * u))
    n, lab, st, _ = cv2.connectedComponentsWithStats(dark, connectivity=8)
    lens = np.zeros(L.shape, np.uint8)
    for (cx, cy) in centers:
        cx = int(np.clip(cx, 0, L.shape[1] - 1)); cy = int(np.clip(cy, 0, L.shape[0] - 1))
        # le centre peut tomber sur un reflet : on cherche autour
        r_ = int(max(2, win_r))
        win = lab[max(0, cy - r_):cy + r_ + 1, max(0, cx - r_):cx + r_ + 1]
        ids = [i for i in np.unique(win) if i > 0]
        if ids:
            i = max(ids, key=lambda j: st[j, cv2.CC_STAT_AREA])
            if st[i, cv2.CC_STAT_AREA] > (4 * u) ** 2:
                lens[lab == i] = 1
    if lens.sum() < max((6 * u) ** 2, min_area):
        return None
    # un verre teinté est une surface PLEINE ; une monture noire épaisse,
    # des cils ou un trait d'eye-liner forment un anneau ou des traits
    cnts, _ = cv2.findContours(lens, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    hull_area = sum(cv2.contourArea(cv2.convexHull(c_)) for c_ in cnts)
    if hull_area > 0 and lens.sum() < 0.65 * hull_area:
        return None
    # vraiment teinté ? (un verre clair laisse voir la peau : il n'est pas si sombre)
    med = float(np.median(opened[lens > 0]))
    DBG.setdefault("tint", []).append((med, ringL, float(lens.sum()), min_area))
    DBG.setdefault("tintmasks", []).append((lens.copy(), src.copy()))
    if med > max_rel * ringL or med > 0.14:
        return None
    # surface lisse (verre) et non peau à l'ombre (pores visibles)
    if ring_mask is not None and ring_mask.sum() > 50:
        hf = np.abs(L - gblur(L, 1.0 * u))
        sel_ = (lens > 0) & (opened < 1.5 * med + 0.01)      # hors reflets
        t_lens = float(np.percentile(hf[sel_] if sel_.sum() > 20 else hf[lens > 0], 25)) / max(med, 1e-3)
        t_ring = float(np.percentile(hf[ring_mask], 25)) / max(ringL, 1e-3)
        DBG.setdefault("tex", []).append((t_lens, t_ring))
        if t_lens > 0.8 * t_ring:
            return None
    # trous (gros reflets, même au bord du verre) : enveloppe convexe du verre
    cnts_, _ = cv2.findContours(lens, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)
    hull_ = np.zeros_like(lens)
    for c_ in cnts_:
        cv2.fillPoly(hull_, [cv2.convexHull(c_)], 1)
    hull_ = hull_ & (Z > 0).astype(np.uint8)
    # dans l'enveloppe, on n'ajoute que les zones claires NON couleur peau
    # (reflets neutres ou teintés) : la peau autour du verre reste intacte
    mx_, mn_ = src.max(2), src.min(2)
    sat_ = (mx_ - mn_) / (mx_ + 1e-3)
    if ring_mask is not None and ring_mask.sum() > 50:
        s_skin = float(np.median(sat_[ring_mask]))
    else:
        s_skin = 0.4
    add = (hull_ > 0) & (lens == 0) & (sat_ < 0.55 * s_skin)
    add = cv2.morphologyEx(add.astype(np.uint8), cv2.MORPH_OPEN, _disk(0.5 * u))
    lens = (lens | add).astype(np.uint8)
    inv = (1 - lens).astype(np.uint8)
    n2, lab2, st2, _ = cv2.connectedComponentsWithStats(inv, connectivity=4)
    for i in range(1, n2):
        x, y, w, h, a = st2[i]
        if x > 0 and y > 0 and x + w < L.shape[1] and y + h < L.shape[0] and a < 0.3 * lens.sum():
            lens[lab2 == i] = 1
    # la monture (métal doré/argenté, bords nets) n'est jamais assombrie
    mx, mn = src.max(2), src.min(2)
    metal = ((mx > 0.55) | (((mx - mn) / (mx + 1e-3) > 0.4) & (mx > 0.3))).astype(np.uint8)
    nm, labm, stm, _ = cv2.connectedComponentsWithStats(metal, connectivity=8)
    if nm > 1:   # un point de lumière isolé sur le verre n'est pas la monture
        am = stm[1:, cv2.CC_STAT_AREA]
        el = np.maximum(stm[1:, 2], stm[1:, 3]) / np.maximum(1, np.minimum(stm[1:, 2], stm[1:, 3]))
        fr_ = am / np.maximum(1, stm[1:, 2] * stm[1:, 3])
        thick = np.minimum(stm[1:, 2], stm[1:, 3]) > 3 * u
        # tache claire, pleine et épaisse = reflet (boîte à lumière), pas monture
        keepm = ~((am < (2.5 * u) ** 2) & (el < 2.5)) & ~(thick & (fr_ > 0.4))
        metal = np.concatenate([[0], keepm]).astype(np.uint8)[labm]
    metal = cv2.dilate(metal, _disk(0.8 * u))
    lens = lens * (1 - metal)
    lens = cv2.erode(lens, _disk(0.4 * u))
    lm = feather(lens.astype(np.float32), 0.6 * u)
    k = np.clip(strength, 0, 1)
    # reflet = fines lignes et taches CLAIRES (fenêtre, boîte à lumière) ; ce
    # qu'on devine derrière le verre (l'œil) est plus large et plus doux : gardé
    thin = cv2.morphologyEx(L, cv2.MORPH_OPEN, _disk(1.2 * u))
    base = mblur(thin, 1.0 * u, lens.astype(np.float32) + 1e-3)
    dv = np.maximum(L - base - 0.012, 0)             # lignes et taches claires du reflet (pas le grain)
    # voile clair étendu (reflet diffus) : ramené vers le ton sombre du verre
    v = base[lens > 0]
    floor = np.percentile(v, 15) if v.size else 0
    veil = np.maximum(base - floor, 0) * 0.0
    L2 = L - k * (dv + veil)
    L2 = np.maximum(L2, 0.6 * np.minimum(L, floor + 0.01))
    ratio = (L2 + 0.01) / (L + 0.01)
    res = src * ratio[..., None]
    # grandes zones claires (boîte à lumière, fenêtre) : le verre est
    # reconstruit avec sa teinte voisine ; on garde un peu du dessin (l'œil)
    lv = L[(lens > 0)]
    if lv.size:
        p40 = float(np.percentile(lv, 40))
        cand = ((gblur(L, 0.5 * u) > 1.5 * p40 + 0.025) & (lens > 0)).astype(np.uint8)
        DBG.setdefault("cand", []).append((int(cand.sum()), p40, float(lens.sum())))
        if cand.sum() > (2 * u) ** 2:
            cand = cv2.dilate(cand, _disk(0.8 * u))
            sm = gblur(src, 1.0 * u)
            glass = gblur(fill_holes(sm, cand, u), 1.5 * u)
            detail = (src - sm) * 0.35
            rec = np.clip(glass + detail, 0, 1)
            cm = feather(cand.astype(np.float32), 0.7 * u) * k
            res = res + (rec - res) * cm[..., None]
    # points brûlés (point de lumière) : reconstruits avec le verre voisin
    if brules:
        hot = ((L > 0.5) & (L > base + 0.2) & (lens > 0)).astype(np.uint8)
        if hot.any():
            hot = cv2.dilate(hot, _disk(0.7 * u))
            filled = fill_holes(res, hot, u)
            hm = feather(hot.astype(np.float32), 0.4 * u) * k
            res = res + (filled - res) * hm[..., None]
    return src + (np.clip(res, 0, 1) - src) * lm[..., None]


def remove_glare(rgb, an, strength, u, raccord=0.7, brules=True, oeil=0.6):
    if not an.faces or strength <= 0:
        return rgb
    out = rgb.copy()
    lin = np.power(np.clip(rgb, 0, 1), 2.2)       # en lumière « linéaire » : le voile s'additionne
    skin = an.mask('skin')
    for f in an.faces:
        zone = _zone(an, f, rgb.shape)
        if zone.sum() < 50:
            continue
        ys, xs = np.where(zone > 0)
        pad = int(6 * u) + 4
        y0, y1 = max(0, ys.min() - pad), min(rgb.shape[0], ys.max() + pad)
        x0, x1 = max(0, xs.min() - pad), min(rgb.shape[1], xs.max() + pad)
        Z = zone[y0:y1, x0:x1]
        O = lin[y0:y1, x0:x1]
        sk = skin[y0:y1, x0:x1]
        eye = _eye_protect(an, f, u, rgb.shape)[y0:y1, x0:x1]

        # couleur de référence de la peau : autour des verres (pas dessous)
        ring = (sk > 0.6) & (Z < 0.5)
        if ring.sum() < 50:
            ring = (sk > 0.6)
        if ring.sum() < 50:
            continue
        # verres teintés (lunettes de soleil) ?
        src0 = rgb[y0:y1, x0:x1]
        ringL = float(np.median(luminance(src0)[ring]))
        centers = [tuple(f[e].mean(0) - np.array([x0, y0])) for e in (RIGHT_EYE, LEFT_EYE)]
        tin = _tinted_lenses(src0, Z, centers, ringL, u, strength, brules)
        if tin is not None:
            out[y0:y1, x0:x1] = np.clip(tin, 0, 1)
            continue
        d = np.median(O[ring], axis=0)
        d = d / max(np.linalg.norm(d), 1e-6)
        one = np.ones(3, np.float32) / np.sqrt(3)
        # décomposition O = a·d (peau) + b·neutre (voile), moindres carrés positifs
        M = np.stack([d, one], 1)                      # 3x2
        P = np.linalg.pinv(M)                          # 2x3
        ab = O.reshape(-1, 3) @ P.T
        a = np.maximum(ab[:, 0], 0).reshape(O.shape[:2])
        b = np.maximum(ab[:, 1], 0).reshape(O.shape[:2])
        # le voile est doux et étendu ; le grain de la peau n'en fait pas partie
        b_s = gblur(b, 1.5 * u)
        veil_ref = np.percentile(b[ring], 60)          # « voile » apparent de la peau nue (référence)
        veil = np.maximum(b_s - veil_ref, 0)
        # masque des verres : là où le voile dépasse nettement celui de la peau nue
        thr = max(0.02, 0.35 * (np.percentile(veil[Z > 0.5], 90) if (Z > 0.5).any() else 0.05))
        lens = smoothstep(0.4 * thr, thr, gblur(veil, 2 * u)) * Z
        lens = np.clip(guided_filter(luminance(rgb[y0:y1, x0:x1]), lens, max(2, int(1.5 * u)), 1e-3), 0, 1)
        DBG.update(lens0=lens.copy(),veil=veil.copy(),Z=Z.copy(),box=(y0,y1,x0,x1))
        if lens.max() < 0.15:
            an.warnings.append("Lunettes : aucun reflet net détecté sur les verres.")
            continue
        keep_eye = 1 - (1 - 0.6 * oeil) * eye          # le blanc de l'œil n'est pas un voile
        # monture, charnières, bords du verre : nets et contrastés -> intacts
        Lz = luminance(rgb[y0:y1, x0:x1])
        gy, gx = np.gradient(gblur(Lz, 0.6 * u))
        rel = np.hypot(gx, gy) * u / (gblur(Lz, 2 * u) + 0.05)
        frame = smoothstep(0.12, 0.3, rel).astype(np.float32)
        # métal (doré, argenté) : très clair ou très saturé, fin
        mx, mn = rgb[y0:y1, x0:x1].max(2), rgb[y0:y1, x0:x1].min(2)
        metal = ((mx > 0.8) | (((mx - mn) / (mx + 1e-3) > 0.45) & (mx > 0.45))).astype(np.float32)
        frame = np.maximum(frame, metal)
        kf = max(3, int(1.4 * u)) | 1
        frame = cv2.dilate(frame, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (kf, kf)))
        frame = gblur(frame, 0.6 * u)
        # intérieur des verres : la zone autour de l'œil fermée par la monture
        # (la peau hors des lunettes n'est jamais traitée, même brillante)
        bar = gblur(Lz, 1.0 * u)
        gy2, gx2 = np.gradient(bar)
        rel2 = np.hypot(gx2, gy2) * u / (gblur(Lz, 2 * u) + 0.05)
        barrier = ((rel2 > 0.22) | (metal > 0.5)).astype(np.uint8)
        kb = max(3, int(0.8 * u)) | 1
        barrier = cv2.morphologyEx(barrier, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (kb * 3, kb * 3)))
        free = ((barrier == 0) & (Z > 0)).astype(np.uint8)
        n_, lab_, st_, _ = cv2.connectedComponentsWithStats(free, connectivity=4)
        inside = np.zeros_like(lens)
        for eyeidx in (RIGHT_EYE, LEFT_EYE):
            c = f[eyeidx].mean(0) - np.array([x0, y0])
            cx, cy = int(np.clip(c[0], 0, free.shape[1] - 1)), int(np.clip(c[1], 0, free.shape[0] - 1))
            win = lab_[max(0, cy - int(2 * u)):cy + int(2 * u) + 1, max(0, cx - int(2 * u)):cx + int(2 * u) + 1]
            ids = [i for i in np.unique(win) if i > 0]
            for i in ids:
                area = st_[i, cv2.CC_STAT_AREA]
                touches = (st_[i, cv2.CC_STAT_LEFT] <= 1 or st_[i, cv2.CC_STAT_TOP] <= 1 or
                           st_[i, cv2.CC_STAT_LEFT] + st_[i, cv2.CC_STAT_WIDTH] >= free.shape[1] - 1 or
                           st_[i, cv2.CC_STAT_TOP] + st_[i, cv2.CC_STAT_HEIGHT] >= free.shape[0] - 1)
                if area < 0.9 * (Z > 0).sum() and not touches:
                    inside[lab_ == i] = 1
        if inside.sum() > 20 * u * u:
            inside = cv2.dilate(inside, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (kb * 2 + 1, kb * 2 + 1)))
            lens = lens * gblur(inside, 0.8 * u)
        else:
            # verres sans monture : seulement un voile doux et régulier
            lens = lens * (1 - smoothstep(0.02, 0.06, gblur(np.abs(b - b_s), 2 * u)))
        DBG.update(inside=inside.copy(),frame=frame.copy(),barrier=barrier.copy(),lens1=lens.copy())
        lens = lens * (1 - frame)
        k = np.clip(strength, 0, 1) * np.sqrt(np.clip(lens, 0, 1)) * keep_eye
        # couleur réelle du reflet (souvent teintée par l'antireflet : vert,
        # violet, bleu) estimée là où le voile est fort, puis 2e décomposition
        strong = (lens > 0.5) & (veil > np.percentile(veil[lens > 0.5], 60)) if (lens > 0.5).sum() > 30 else None
        Wd = one
        if strong is not None and strong.sum() > 20:
            R = O - a[..., None] * d[None, None, :]
            wv = np.median(R[strong], axis=0)
            if np.all(wv > 0) and np.linalg.norm(wv) > 1e-4:
                Wd = (wv / np.linalg.norm(wv)).astype(np.float32)
                M2 = np.stack([d, Wd], 1)
                ab2 = O.reshape(-1, 3) @ np.linalg.pinv(M2).T
                b2 = np.maximum(ab2[:, 1], 0).reshape(O.shape[:2])
                veil = np.maximum(gblur(b2, 1.5 * u) - np.percentile(b2[ring], 60), 0)
        V = (veil * k)[..., None] * Wd[None, None, :]
        # jamais plus que ce que le pixel contient (sinon les pores virent au noir)
        floor = cv2.erode(O, np.ones((3, 3), np.uint8))
        V = np.minimum(V, 0.85 * floor + 0.15 * O)
        D = np.maximum(O - V, 0)

        # raccord de la lumière et de la couleur avec la peau autour des verres
        Ds = np.power(np.clip(D, 0, 1), 1 / 2.2)
        src = rgb[y0:y1, x0:x1]
        holes = ((lens > 0.3) | (eye > 0.5)).astype(np.uint8)
        target = fill_holes(gblur(src, 2 * u), holes, u)            # peau « sans verre » attendue
        lowD = mblur(Ds, 5 * u, ((1 - eye) * (lens > 0.3)).astype(np.float32) + 1e-3)
        lowT = mblur(target, 5 * u, ((1 - eye) * (lens > 0.3)).astype(np.float32) + 1e-3)
        gain = np.clip((lowT + 0.02) / (lowD + 0.02), 0.5, 2.0)
        match = raccord * np.clip(strength, 0, 1) * lens * (1 - eye)
        Ds = Ds * (1 + (gain - 1) * match[..., None])
        res = src + (Ds - src) * np.clip(np.sqrt(np.clip(lens, 0, 1)) * np.clip(strength * 1.2, 0, 1), 0, 1)[..., None]

        # reflets brûlés (blanc pur) sur la peau : reconstruits
        Ls = luminance(src)
        hot = ((Ls > 0.88) & (lens > 0.5) & (eye < 0.3) & (frame < 0.2)).astype(np.uint8)
        if brules and hot.any():
            n_, lab_, st_, _ = cv2.connectedComponentsWithStats(hot, connectivity=8)
            keep_ = np.concatenate([[0], st_[1:, cv2.CC_STAT_AREA] < (4 * u) ** 2]).astype(np.uint8)
            hot = keep_[lab_]
            if hot.any():
                res = inpaint_spots(res, cv2.dilate(hot, np.ones((3, 3), np.uint8)), u)
        out[y0:y1, x0:x1] = np.clip(res, 0, 1)
    return out


def _eye_zone(f, e, shape, ew_scale=1.0):
    """Zone d'un verre : de la paupière/sourcil jusqu'au haut de la joue."""
    pts = f[e]
    c = pts.mean(0)
    ew = max(np.ptp(pts[:, 0]), np.ptp(pts[:, 1]) * 2.0, 4.0) * ew_scale
    z = np.zeros(shape[:2], np.float32)
    cv2.ellipse(z, (int(c[0]), int(c[1] + 0.15 * ew)), (int(1.45 * ew), int(1.15 * ew)), 0, 0, 360, 1.0, -1)
    return z, c, ew


def _frame_mask(src, L, ringL, u, ring=None, rim=None, gold_rim_only=False):
    """Monture : acétate sombre, métal coloré (doré, cuivré) et, seulement
    sur le pourtour du verre, métal clair (argenté). Une ligne claire et
    neutre AU MILIEU du verre est un reflet (fenêtre), pas une monture."""
    mx, mn = src.max(2), src.min(2)
    sat = (mx - mn) / (mx + 1e-3)
    ok = ring is not None and ring.sum() > 50
    rs = sat[ring] if ok else sat
    rm = mx[ring] if ok else mx
    s_hi = float(np.percentile(rs, 97)) + 0.15
    m_hi = max(0.85, float(np.percentile(rm, 99.5)) + 0.03)
    warm = src[..., 0] + 0.03 >= src[..., 2]          # une monture n'est jamais bleue
    gold = (sat > s_hi) & (mx > 0.35) & warm
    silver = (mx > m_hi) & (sat < s_hi) & warm
    if rim is not None:
        silver = silver & (rim > 0.5)
        if gold_rim_only:     # dans une sélection : un objet doré AU MILIEU du verre est un reflet
            gold = gold & (rim > 0.5)
    dark = gblur(L, 0.5 * u) < 0.3 * ringL
    cand = (gold | silver | dark).astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(cand, connectivity=8)
    ext = np.maximum(st[:, 2], st[:, 3])
    keep = ext >= 6 * u
    keep[0] = False
    fr = keep[lab].astype(np.uint8)
    return cv2.dilate(fr, _disk(0.6 * u)).astype(np.float32)


def _local_dir(img, w, sigma):
    """Direction de couleur locale de la peau (vecteur unitaire), estimée
    seulement sur les pixels fiables (poids w), rebouchée ailleurs."""
    num = gblur(img * w[..., None], sigma)
    den = gblur(w, sigma)
    d = num / np.maximum(den, 1e-6)[..., None]
    low = den < 0.12
    if low.any():
        filled = fill_holes(d, low.astype(np.uint8), sigma / 2.5)
        d[low] = filled[low]
    nrm = np.linalg.norm(d, axis=2, keepdims=True)
    return d / np.maximum(nrm, 1e-6)


def _decomp(O, d, w):
    """O = a·d + b·w par pixel (moindres carrés, base locale)."""
    c = (d * w).sum(2)
    od = (O * d).sum(2)
    ow = (O * w).sum(2)
    den = np.maximum(1 - c * c, 0.05)
    b = (ow - c * od) / den
    a = od - c * b
    return a, b


# couleurs possibles d'un reflet (en lumière linéaire) : neutre (fenêtre,
# boîte à lumière) et teintes d'antireflet (vert, violet, bleu)
_TINTS = [np.array(c_, np.float32) for c_ in ((1, 1, 1), (0.10, 0.50, 0.16), (0.32, 0.12, 0.60), (0.13, 0.26, 0.78),
                                              (0.25, 0.70, 0.95), (0.45, 0.30, 0.90))]


def _multi_decomp(Ob, d, Wd, u):
    """Décomposition peau + reflet en choisissant, pixel par pixel, la
    couleur du reflet qui explique le mieux l'image (un même verre peut
    porter une fenêtre blanche ET un voile vert)."""
    cands = [w / np.linalg.norm(w) for w in _TINTS]
    if Wd is not None and abs(float(Wd @ cands[0])) < 0.995:
        cands.append(Wd)
    best = None
    for j, w in enumerate(cands):
        W = np.broadcast_to(w, Ob.shape)
        a, b = _decomp(Ob, d, W)
        res = Ob - a[..., None] * d - b[..., None] * W
        err = gblur((res ** 2).sum(2), 1.0 * u) / (gblur((Ob ** 2).sum(2), 1.0 * u) + 1e-6)
        err = err * (1.0 if j == 0 else 1.5) + (b < 0) * 1.0     # préférence au neutre
        if best is None:
            best = [err, a, b, np.broadcast_to(w, Ob.shape).copy()]
        else:
            m = err < best[0]
            best[0] = np.where(m, err, best[0])
            best[1] = np.where(m, a, best[1]); best[2] = np.where(m, b, best[2])
            best[3][m] = w
    # la teinte choisie varie doucement
    Wmap = gblur(best[3], 1.0 * u)
    Wmap = Wmap / np.maximum(np.linalg.norm(Wmap, axis=2, keepdims=True), 1e-6)
    a, b = _decomp(Ob, d, Wmap)
    return a, b, Wmap


def _fine_reflections(img, Z, eye, frame, darkf, u, user, k):
    """Petits reflets nets restants : plus clairs que la peau voisine (à
    l'échelle de quelques pores) ou d'une couleur étrangère à la peau."""
    if k <= 0:
        return None
    L = luminance(img)
    opened = cv2.morphologyEx(L, cv2.MORPH_OPEN, _disk(2.0 * u))
    th = L - gblur(opened, 0.5 * u)
    zone = (Z > 0.5) & (eye < 0.3) & (frame < 0.5) & (darkf < 0.5)
    if zone.sum() < 50:
        return None
    mad = float(np.median(np.abs(th[zone] - np.median(th[zone])))) + 1e-4
    sens = (3.5 if user else 6.0) - 1.5 * k
    cand = (th > max(0.025, sens * 1.4826 * mad)) & zone
    if not user:
        # automatique : seulement des reflets BLANCS (fenêtre, point de
        # lumière) ; la monture dorée et la peau colorée ne sont pas touchées
        mx, mn = img.max(2), img.min(2)
        sat = (mx - mn) / (mx + 1e-3)
        s_ref = float(np.median(sat[zone]))
        cand &= (sat < 0.6 * s_ref)
    if user:
        lab = to_lab(np.clip(img, 0, 1))
        ab = lab[..., 1:]
        ks = max(3, int(3 * u)) | 1
        med = np.stack([cv2.medianBlur(np.clip(ab[..., i] + 128, 0, 255).astype(np.uint8), ks).astype(np.float32) - 128
                        for i in range(2)], -1)
        dab = np.linalg.norm(ab - med, axis=2)
        dm = float(np.median(dab[zone])) + 1e-3
        cand |= (dab > max(6.0, 5 * dm)) & (L > 0.8 * gblur(L, 3 * u)) & zone
    cand = cand.astype(np.uint8)
    n, lab_, st, _ = cv2.connectedComponentsWithStats(cand, connectivity=8)
    if n <= 1:
        return None
    area = st[:, cv2.CC_STAT_AREA]
    keep = (area >= max(2, int(0.3 * u * u))) & (area <= (10 * u) ** 2)
    keep[0] = False
    cand = keep[lab_].astype(np.uint8)
    if not cand.any():
        return None
    return cv2.dilate(cand, _disk(0.6 * u))


def remove_glare_v2(rgb, an, strength, u, raccord=0.7, brules=True, oeil=0.6, sel=None):
    """Reflets sur verres clairs : un reflet est une couche de lumière ajoutée
    (fenêtre, boîte à lumière, voile vert/violet de l'antireflet, points).
    Pour chaque verre :
      1. on estime la couleur LOCALE de la peau derrière le verre (sans les
         reflets, l'œil, la monture) ;
      2. chaque pixel = peau + lumière ajoutée ; la lumière ajoutée est
         mesurée puis retirée en rendant le contraste d'origine ;
      3. sur l'œil, la couche de reflet est prolongée depuis la peau autour
         (le blanc de l'œil n'est pas pris pour un reflet) ;
      4. les points brûlés sont reconstruits avec le grain voisin."""
    if strength <= 0 or (not an.faces and (sel is None or sel.max() <= 0.5)):
        return rgb
    out = rgb.copy()
    k_all = float(np.clip(strength, 0, 1))
    lin_all = np.power(np.clip(rgb, 0, 1), 2.2)
    skin_all = an.mask('skin')
    nvec = np.ones(3, np.float32) / np.sqrt(3)
    found = False
    # yeux de tous les visages (protégés même en mode sélection)
    eyes_all = np.zeros(rgb.shape[:2], np.float32)
    for f in an.faces:
        for e in (RIGHT_EYE, LEFT_EYE):
            eyes_all = np.maximum(eyes_all, an.poly_mask([f[e]], sigma=0.5 * u))
    eye_w = [max(np.ptp(f[e][:, 0]), 4.0) for f in an.faces for e in (RIGHT_EYE, LEFT_EYE)]
    regions = []
    if sel is not None and sel.max() > 0.5:
        # mode SÉLECTION : le photographe a détouré les verres (Lasso)
        n_, lab_, st_, cen_ = cv2.connectedComponentsWithStats((sel > 0.5).astype(np.uint8), connectivity=8)
        for i in range(1, n_):
            if st_[i, cv2.CC_STAT_AREA] < (3 * u) ** 2:
                continue
            z = (lab_ == i).astype(np.float32)
            ew = max(4.0, 0.4 * float(np.sqrt(st_[i, cv2.CC_STAT_WIDTH] * st_[i, cv2.CC_STAT_HEIGHT])))
            if eye_w:
                ew = float(min(ew, np.median(eye_w)))
            regions.append((z, cen_[i], ew, True))
    else:
        for f in an.faces:
            for e in (RIGHT_EYE, LEFT_EYE):
                z, c, ew = _eye_zone(f, e, rgb.shape)
                if z.sum() >= 50:
                    regions.append((z, c, ew, False))
    for (z, c, ew, user) in regions:
        if True:   # (bloc par région)
            ys, xs = np.where(z > 0)
            pad = int(0.6 * ew) + 4
            y0, y1 = max(0, ys.min() - pad), min(rgb.shape[0], ys.max() + pad)
            x0, x1 = max(0, xs.min() - pad), min(rgb.shape[1], xs.max() + pad)
            Z = gblur(z[y0:y1, x0:x1], (0.6 * u) if user else (0.25 * ew))
            src = out[y0:y1, x0:x1]
            O = np.power(np.clip(src, 0, 1), 2.2)
            sk = skin_all[y0:y1, x0:x1]
            L = luminance(src)
            ring = (sk > 0.5) & (Z < 0.3)
            if user:   # peau juste autour de la sélection
                band = cv2.dilate((Z > 0.5).astype(np.uint8), _disk(0.5 * ew)) > 0
                ring = band & (Z < 0.3) & ((sk > 0.3) | (not an.faces))
                if ring.sum() < 50:
                    ring = band & (Z < 0.3)
            ringL = float(np.median(L[ring])) if ring.sum() > 50 else float(np.median(L))
            # verres teintés (lunettes de soleil) : traitement dédié
            cc = (c[0] - x0, c[1] - y0)
            tin = _tinted_lenses(src, (Z > 0.5).astype(np.float32), [cc], ringL, u, strength, brules,
                                 min_area=0.45 * np.pi * 1.1 * ew * 0.8 * ew, max_rel=0.25,
                                 ring_mask=ring, win_r=0.5 * ew, dark_rel=0.4)
            if tin is not None:
                out[y0:y1, x0:x1] = np.clip(tin, 0, 1)
                found = True
                DBG.setdefault('skip', []).append((int(c[0]), 'teinte'))
                continue
            # œil (blanc, iris, cils) et monture : exclus de l'estimation
            eye = cv2.dilate(eyes_all[y0:y1, x0:x1], _disk(0.08 * ew))
            yy, xx = np.mgrid[y0:y1, x0:x1].astype(np.float32)
            rr = np.sqrt(((xx - c[0]) / (1.45 * ew)) ** 2 + ((yy - c[1] - 0.15 * ew) / (1.15 * ew)) ** 2)
            if user:
                # pourtour de la sélection = monture probable
                inner = cv2.erode((Z > 0.5).astype(np.uint8), _disk(0.12 * ew))
                rim = ((Z > 0.2) & (inner == 0)).astype(np.float32)
            else:
                rim = (rr > 0.62).astype(np.float32)
            frame = _frame_mask(src, L, ringL, u, ring, rim=rim, gold_rim_only=False)
            darkf = (gblur(L, 0.8 * u) < 0.3 * ringL).astype(np.float32)   # cils, sourcils, ombres profondes
            excl = np.clip(np.maximum.reduce([eye, frame, darkf]), 0, 1)
            Ob = mblur(O, 0.6 * u, (1 - frame) + 1e-3)
            R = np.zeros(L.shape, np.float32)
            sig = 0.45 * ew
            Wd = nvec
            qref = None
            for it in range(3):
                w = (1 - excl) * (1 - R) * (0.3 + 0.7 * np.clip(sk + Z, 0, 1))
                d = _local_dir(Ob, w, sig)
                if user and _EXP.get('dmix', 1):
                    # dans une sélection, un voile peut couvrir tout le verre :
                    # la couleur de peau de référence vient aussi de l'extérieur
                    rr_ = ring & (excl < 0.5) & (sk > 0.3)
                    if rr_.sum() > 50:
                        dg = np.median(Ob[rr_], axis=0)
                        dg = dg / max(np.linalg.norm(dg), 1e-6)
                        d = 0.5 * d + 0.5 * dg[None, None, :]
                        d = d / np.maximum(np.linalg.norm(d, axis=2, keepdims=True), 1e-6)
                a, b, Wmap = _multi_decomp(Ob, d, Wd, u)
                tot = np.maximum(a, 0) + np.maximum(b, 0) + 1e-4
                q = gblur(np.maximum(b, 0), 0.8 * u) / gblur(tot, 0.8 * u)
                if qref is None:
                    rq = q[ring & (excl < 0.5)] if (ring & (excl < 0.5)).sum() > 50 else q[excl < 0.5]
                    qref = float(np.percentile(rq, 97)) if rq.size else 0.05
                    qref = float(np.clip(qref, 0.03, 0.3))
                    if user and _EXP.get('qr', 1):
                        rq2 = q[ring & (excl < 0.5) & (sk > 0.5)]
                        qref = float(np.clip(np.percentile(rq2, 90) if rq2.size > 50 else qref, 0.02, 0.12))
                # un reflet ÉCLAIRCIT : luminosité comparée à la peau voisine sans reflet
                lumO = Ob.sum(2)
                wl = (1 - excl) * (1 - R)
                ref = mblur(lumO, sig, wl + 1e-4)
                lowd = gblur(wl, sig) < 0.12
                if lowd.any():
                    ref = np.where(lowd, fill_holes(np.dstack([ref] * 3), lowd.astype(np.uint8), sig / 2.5)[..., 0], ref)
                ex = gblur(lumO, 0.8 * u) / np.maximum(ref, 1e-4)
                # teinte d'antireflet (vert, violet, bleu) : la peau n'a jamais
                # cette couleur -> c'est un reflet même s'il éclaircit peu
                tinted = smoothstep(0.08, 0.3, 1 - np.abs((Wmap * nvec).sum(2)) ** 8)
                if user:   # le photographe a désigné les verres : sensibilité maximale
                    lo = 0.03 - 0.06 * k_all
                    exw = np.maximum(smoothstep(1.0, 1.1, ex), tinted)
                    R = (smoothstep(qref + lo, qref + lo + 0.08, q) * exw
                         * (1 - darkf) * np.clip(Z, 0, 1))
                else:
                    lo = 0.10 - 0.06 * k_all      # le curseur règle aussi la sensibilité
                    exw = np.maximum(smoothstep(1.08, 1.25, ex), tinted * smoothstep(1.0, 1.08, ex))
                    R = (smoothstep(qref + lo, qref + lo + 0.12, q) * exw
                         * (1 - darkf) * np.clip(Z * 1.5, 0, 1))
                # couleur réelle du reflet (antireflet vert, violet, bleu...) :
                # écart à la couleur de peau attendue (rebouchée depuis la peau sans reflet)
                strong = (R > 0.6) & (excl < 0.5)
                if it < 2 and strong.sum() > (2 * u) ** 2:
                    hole_ = (R > 0.3) | (excl > 0.5)
                    refc = fill_holes(gblur(Ob, 1.0 * u), hole_.astype(np.uint8), u)
                    refc = gblur(refc, 0.5 * sig)
                    vest = (Ob - refc) / np.maximum(1 - refc, 0.05)
                    wv = np.median(vest[strong], axis=0)
                    dm = np.median(d[strong], axis=0)
                    dm = dm / max(np.linalg.norm(dm), 1e-6)
                    wvn = wv / max(np.linalg.norm(wv), 1e-6)
                    # une couleur proche de la peau n'est pas un antireflet
                    if (np.all(wv > 0) and np.linalg.norm(wv) > 1e-3
                            and float(wvn @ dm) < float(nvec @ dm) - 0.01):
                        wv = wvn
                        Wd = (0.15 * nvec + 0.85 * wv).astype(np.float32)
                        Wd /= np.linalg.norm(Wd)
            Vh = None
            if user and _EXP.get('heal', 1):
                # « correcteur » : la lumière en trop par rapport à la peau du
                # bord de la sélection (comme un pinceau correcteur, mais qui
                # garde les pores, les cils et le regard)
                inner = (Z > 0.5).astype(np.uint8)
                valid = (1 - frame) * (1 - eye) + 1e-3
                lowO = mblur(O, 1.5 * u, valid)
                tgt = gblur(fill_holes(lowO, inner, u), 1.5 * u)
                Vh = np.clip((lowO - tgt) / np.maximum(1 - tgt, 0.1), 0, 0.9)
                Vh = Vh * np.clip(Z, 0, 1)[..., None] * (1 - darkf)[..., None]
                R = np.maximum(R, smoothstep(0.004, 0.03, Vh.mean(2)) * np.clip(Z, 0, 1))
            if R.max() < 0.2 and not user:
                DBG.setdefault('skip', []).append((int(c[0]), 'R', float(q.max()), qref))
                continue
            found = True
            # couche de reflet (par canal), douce : le grain de peau reste
            # mesure fine (les lignes de fenêtre sont étroites) ; le bruit de
            # couleur des pores est négligeable devant un reflet
            _, bf = _decomp(gblur(O, 0.35 * u), d, Wmap)
            V = np.maximum(bf, 0)[..., None] * Wmap
            M = R * k_all
            V = V * M[..., None]
            if Vh is not None:
                V = np.maximum(V, Vh * k_all)
            # œil : couche prolongée depuis la peau autour
            # (les cils autour sont inclus : ils ne donnent pas de mesure fiable)
            eye_core = (eye > 0.5).astype(np.uint8)
            if eye_core.any():
                eyebig = cv2.dilate(eye_core, _disk(0.15 * ew)).astype(np.float32)
                eyeb_s = gblur(eyebig, 0.05 * ew + 0.5)
                Rw = R * (1 - eyebig)
                se = 0.35 * ew
                den = gblur(Rw, se)
                Ve = gblur(V * Rw[..., None], se) / np.maximum(den, 1e-4)[..., None]
                cov = den / np.maximum(gblur(1 - eyebig, se), 1e-3)      # part du tour de l'œil sous le reflet
                ke = (0.6 + 0.4 * oeil) * np.clip(cov * 1.6, 0, 1)
                V = V * (1 - eyeb_s[..., None]) + Ve * (eyeb_s * ke)[..., None]
            V = np.clip(V, 0, 0.9)
            T = (O - V) / np.maximum(1 - V, 0.1)
            T = np.maximum(T, 0.15 * O)
            res = np.power(np.clip(T, 0, 1), 1 / 2.2)
            # raccord doux de la luminosité avec la peau autour (évite un « trou » sombre)
            if raccord > 0:
                hole = (R > 0.5).astype(np.uint8) | (eye > 0.5).astype(np.uint8)
                lowR = mblur(res, 3 * u, ((R > 0.3) & (eye < 0.3)).astype(np.float32) + 1e-3)
                tgt = fill_holes(gblur(src, 3 * u), hole, u)
                lowT = mblur(tgt, 3 * u, ((R > 0.3) & (eye < 0.3)).astype(np.float32) + 1e-3)
                gain = np.clip((lowT + 0.02) / (lowR + 0.02), 0.85, 1.15)
                mm = (raccord * 0.5 * R * (1 - eye))[..., None]
                res = res * (1 + (gain - 1) * mm)
            # points brûlés
            if brules:
                Ls = luminance(src)
                hot = ((Ls > 0.86) & (R > 0.3) & (eye < 0.5)).astype(np.uint8)
                if hot.any():
                    n_, lab_, st_, _ = cv2.connectedComponentsWithStats(hot, connectivity=8)
                    keep_ = np.concatenate([[0], st_[1:, cv2.CC_STAT_AREA] < (6 * u) ** 2]).astype(np.uint8)
                    hot = keep_[lab_]
                    if hot.any():
                        res = inpaint_spots(res, cv2.dilate(hot, _disk(0.8 * u)), u)
            # reflets FINS et nets (lignes de fenêtre, points, reflet d'une
            # charnière dorée...) : détectés comme des détails anormaux par
            # rapport à la peau voisine, puis rebouchés avec le grain voisin
            fines = _fine_reflections(res, Z, eye, frame, darkf, u, user, k_all)
            if fines is not None:
                res = inpaint_spots(res, fines, u)
            DBG.setdefault('L', []).append(dict(R=R, V=V, frame=frame, eye=eye, box=(y0, y1, x0, x1), Wd=Wd, q=q, src=src.copy(), res=res.copy(), ex=ex, excl=excl, darkf=darkf, Z=Z, qref=qref))
            out[y0:y1, x0:x1] = np.clip(res, 0, 1)
    if not found:
            an.warnings.append("Lunettes : aucun reflet net détecté sur les verres.")
    return out


# ---------------------------------------------------------------------------
# v3.5 : contour du verre puis retrait de TOUT reflet à l'intérieur du verre
# ---------------------------------------------------------------------------

def _frame_map(src, ringL, u, ew):
    """Monture visible : liseré clair et fin (métal doré/argenté, reflet de
    la tranche) ou acétate sombre et long. Jamais bleu (un reflet bleu de
    boîte à lumière n'est pas une monture)."""
    L = luminance(src)
    th = L - cv2.morphologyEx(L, cv2.MORPH_OPEN, _disk(1.5 * u))
    rel = th / (gblur(L, 3 * u) + 0.08)
    warm = src[..., 0] + 0.02 >= src[..., 2]
    ridge = (rel > 0.25) & warm
    dark = (gblur(L, 0.4 * u) < min(0.3 * ringL, 0.12)) & warm      # acétate noir (pas l'ombre bleutée d'un reflet)
    out = np.zeros(L.shape, np.uint8)
    for m, minext, thin in ((ridge, 6 * u, 2.2 * u), (dark, 1.1 * ew, None)):
        n, lab, st, _ = cv2.connectedComponentsWithStats(m.astype(np.uint8), connectivity=8)
        ext = np.maximum(st[:, 2], st[:, 3])
        keep = ext >= minext
        if thin is not None:
            # un liseré de monture est une LIGNE (fine et longue) ; un reflet
            # en nid d'abeille ou une tache de lumière est une surface
            keep &= (st[:, cv2.CC_STAT_AREA] / np.maximum(ext, 1)) < thin
        keep[0] = False
        out |= keep[lab].astype(np.uint8)
    return out


def _lens_shape(fr, c, ew, shape, dx=0.0, nang=120, a_=1.0, b_=0.78, dy=0.2):
    """Forme du verre : rectangle arrondi type autour de l'œil, ajusté rayon
    par rayon sur la monture quand elle est visible (sinon forme type)."""
    H, W = shape
    cx, cy = c[0] + dx * ew, c[1] + dy * ew
    angs = np.linspace(0, 2 * np.pi, nang, endpoint=False)
    n = 4.0
    rd = 1.0 / ((np.abs(np.cos(angs)) / (a_ * ew)) ** n + (np.abs(np.sin(angs)) / (b_ * ew)) ** n) ** (1 / n)
    rs = rd.copy()
    for k, a in enumerate(angs):
        ca, sa = np.cos(a), np.sin(a)
        for r in np.arange(0.8 * rd[k], 1.25 * rd[k], 0.7):
            x = int(round(cx + r * ca)); y = int(round(cy + r * sa))
            if x < 0 or y < 0 or x >= W or y >= H:
                break
            if fr[y, x]:          # premier bord de monture rencontré
                rs[k] = r
                break
    hits = ~np.isclose(rs, rd)
    w = max(2, nang * 15 // 360)
    r2 = np.array([np.median(rs[[(k + j) % nang for j in range(-w, w + 1)]]) for k in range(nang)])
    pts = np.stack([cx + r2 * np.cos(angs), cy + r2 * np.sin(angs)], 1)
    m = np.zeros(shape, np.uint8)
    cv2.fillPoly(m, [pts.astype(np.int32)], 1)
    return m, float(hits.mean())


def _decomp3(O, d, u, extra=None):
    """O = a·peau + b1·blanc + b2·teinte (bleu, vert ou violet d'antireflet).
    Pour chaque pixel on garde la teinte qui explique l'image avec le MOINS
    de lumière ajoutée (coefficients positifs) ; sinon blanc seul."""
    H, W = O.shape[:2]
    n = np.ones(3, np.float32) / np.sqrt(3)
    Of = O.reshape(-1, 3).astype(np.float64)
    df = d.reshape(-1, 3).astype(np.float64)
    a2, b2n = _decomp(O, d, np.broadcast_to(n, O.shape))
    best_cost = np.maximum(b2n, 0).reshape(-1).astype(np.float64)
    best_V = (np.maximum(b2n, 0)[..., None] * n).reshape(-1, 3).astype(np.float64)
    best_cost = best_cost + 1e9 * 0      # référence : blanc seul
    res2 = Of - a2.reshape(-1, 1) * df - b2n.reshape(-1, 1) * n
    err2 = (res2 ** 2).sum(1)
    tints = list(_TINTS[1:]) + ([extra] if extra is not None else [])
    for tint in tints:
        tv = (tint / np.linalg.norm(tint)).astype(np.float64)
        Mx = np.stack([df, np.broadcast_to(n, df.shape), np.broadcast_to(tv, df.shape)], 2)   # (N,3,3)
        det = np.linalg.det(Mx)
        okd = np.abs(det) > 1e-4
        sol = np.zeros((Of.shape[0], 3))
        sol[okd] = np.linalg.solve(Mx[okd], Of[okd][..., None])[..., 0]
        valid = okd & (sol[:, 1] > -0.005) & (sol[:, 2] > 0.002) & (sol[:, 0] > 0)
        Vt = np.maximum(sol[:, 1:2], 0) * n + np.maximum(sol[:, 2:3], 0) * tv
        cost = np.maximum(sol[:, 1], 0) + sol[:, 2]
        # la teinte n'est retenue que si le blanc seul explique mal le pixel
        better = valid & (err2 > 1e-5 + 0.02 * (Of ** 2).sum(1))
        upd = better & ((best_cost <= 0) | (cost < best_cost * 4) )
        best_V[upd] = Vt[upd]
        best_cost[upd] = cost[upd]
    return best_V.reshape(H, W, 3).astype(np.float32)


def _rebuild(img, hole, area, u):
    """Reconstruit une zone recouverte par un reflet : couleurs rebouchées
    depuis le verre voisin, puis grain fin de peau (jamais le dessin du
    reflet lui-même)."""
    hole = hole.astype(np.uint8)
    valid_src = (area & (hole == 0))
    if _DEBUG:
        DBG['rb'] = dict(hole=hole.copy(), valid=valid_src.copy())
    sm = gblur(img, 1.0 * u)
    # structure prolongée depuis les bords (plis de paupière, ombres)
    bad = (hole | (~valid_src).astype(np.uint8)).astype(np.uint8)
    s16 = np.clip(sm * 65535, 0, 65535).astype(np.uint16)
    try:
        filled = np.stack([cv2.inpaint(s16[..., i], bad, max(3, int(3 * u)), cv2.INPAINT_TELEA)
                           for i in range(3)], -1).astype(np.float32) / 65535
    except cv2.error:
        filled = fill_holes(sm, bad, u)
    filled = np.stack([cv2.medianBlur(np.clip(filled[..., i] * 255, 0, 255).astype(np.uint8), max(3, int(2 * u)) | 1)
                       for i in range(3)], -1).astype(np.float32) / 255
    fill = np.where(hole[..., None] > 0, gblur(filled, 1.0 * u), sm)
    hf = img - sm
    v = valid_src & (cv2.dilate(hole, _disk(4 * u)) > 0)
    # grain de peau : écart robuste (les cils et la monture voisins ne comptent pas)
    sd = float(1.4826 * np.median(np.abs(luminance(np.clip(hf, -1, 1))[v]))) if v.sum() > 30 else 0.008
    sd = min(sd, 0.015)
    rng = np.random.default_rng(7)
    nz = gblur(rng.standard_normal(hole.shape).astype(np.float32), 0.5 * u)
    nz = nz / (np.std(nz) + 1e-6) * sd * 0.9
    out = img.copy()
    hm = hole > 0
    out[hm] = (fill + nz[..., None])[hm]
    if _DEBUG:
        DBG['rb'].update(fill=fill.copy(), sd=sd)
    return np.clip(out, 0, 1)


def _clear_lens(src, inner, frame, eye, sk, ring, u, ew, k, oeil, brules, Ztint=None, user=False):
    """Retire les reflets à l'intérieur d'un verre clair (masque inner).
    Tout ce qui, dans le verre, n'a pas la couleur de la peau / de l'œil et
    l'éclaircit est traité comme lumière ajoutée (fenêtre, boîte à lumière,
    antireflet bleu/vert/violet, points)."""
    nvec = np.ones(3, np.float32) / np.sqrt(3)
    repl = None      # zones reconstruites : le détail d'origine (le reflet) ne doit pas revenir en pleine définition
    O = np.power(np.clip(src, 0, 1), 2.2)
    L = luminance(src)
    I = gblur(inner.astype(np.float32), 0.5 * u) * (1 - frame)
    ringL = float(np.median(L[ring])) if ring.sum() > 50 else float(np.median(L))
    darkf = (gblur(L, 0.8 * u) < 0.25 * ringL).astype(np.float32)
    excl = np.clip(np.maximum.reduce([eye, frame, darkf]), 0, 1)
    Ob = mblur(O, 0.6 * u, (1 - frame) + 1e-3)
    sig = 0.45 * ew
    R = np.zeros(L.shape, np.float32)
    Wd = None
    inside = (I > 0.5) & (excl < 0.5)
    skw = np.clip(np.maximum(gblur(sk.astype(np.float32), 1.0 * u) * 1.5, gblur(eye, 0.1 * ew) * 2), 0, 1)
    # un reflet sur un verre AJOUTE une lumière uniforme : le grain de la peau
    # derrière perd de son contraste relatif. Une brillance de la peau, elle,
    # garde (ou augmente) le contraste de ses pores -> épargnée en automatique
    hfL = L - gblur(L, 1.0 * u)
    relc = gblur(np.abs(hfL), 2 * u) / (gblur(L, 2 * u) + 0.02)
    rc_ref = float(np.median(relc[ring])) if ring.sum() > 50 else float(np.median(relc))
    flat = smoothstep(0.8, 0.55, relc / max(rc_ref, 1e-4))
    for it in range(3):
        # couleur de peau locale : intérieur sans reflet + peau autour du verre
        w = (1 - excl) * (1 - R) * np.clip(I + ring.astype(np.float32), 0, 1)
        d = _local_dir(Ob, w, sig)
        a, b, Wmap = _multi_decomp(Ob, d, Wd, u)
        tot = np.maximum(a, 0) + np.maximum(b, 0) + 1e-4
        q = gblur(np.maximum(b, 0), 0.8 * u) / gblur(tot, 0.8 * u)
        if it == 0:
            rq = q[ring & (excl < 0.5)] if (ring & (excl < 0.5)).sum() > 50 else q[inside]
            qref = float(np.clip(np.percentile(rq, 90) if rq.size else 0.05, 0.02, 0.2))
        lumO = Ob.sum(2)
        wl = (1 - excl) * (1 - R) * np.clip(I + ring.astype(np.float32), 0, 1)
        ref = mblur(lumO, sig, wl + 1e-4)
        lowd = gblur(wl, sig) < 0.12
        if lowd.any():
            ref = np.where(lowd, fill_holes(np.dstack([ref] * 3), lowd.astype(np.uint8), sig / 2.5)[..., 0], ref)
        ex = gblur(lumO, 0.8 * u) / np.maximum(ref, 1e-4)
        tinted = smoothstep(0.08, 0.3, 1 - np.abs((Wmap * nvec).sum(2)) ** 8)
        lo = 0.05 - 0.06 * k
        e0, e1 = (1.02, 1.15) if user else (1.2, 1.45)     # automatique : la brillance naturelle de la peau est épargnée
        # une teinte de reflet doit aussi ÉCLAIRCIR (sinon : peau dans l'ombre vue à travers le verre)
        exw = np.maximum(smoothstep(e0, e1, ex) * (1.0 if user else flat), tinted * (1.0 if user else smoothstep(1.0, 1.12, ex)))
        R = smoothstep(qref + lo, qref + lo + 0.1, q) * exw * (1 - darkf) * I
        # derrière le verre il peut y avoir le FOND (tête tournée) : un gris
        # neutre n'y est pas un reflet ; seule une couleur de reflet y compte
        R = R * np.maximum(skw, tinted)
    Rgate = np.clip(gblur(cv2.dilate((R > 0.3).astype(np.uint8), _disk(1.5 * u)).astype(np.float32), 1.0 * u) * 1.5, 0, 1)
    cos_pre = (Ob * d).sum(2) / np.maximum(np.linalg.norm(Ob, axis=2), 1e-6)
    alien_pre = smoothstep(0.985, 0.95, gblur(cos_pre, 0.8 * u)) * smoothstep(1.0, 1.15, gblur(np.maximum(Ob[..., 1], Ob[..., 2]), 0.8 * u) / np.maximum(gblur(Ob[..., 0], 0.8 * u), 1e-4))
    # couleur propre du reflet : là où il domine (bien plus clair que la peau)
    extra = None
    dom = (R > 0.9) & (ex > 2.5) & (eye < 0.3)
    if dom.sum() < (2 * u) ** 2:
        # sinon : les pixels les plus « étrangers » à la peau (reflet vert/bleu moins fort)
        al_ = alien_pre * (I > 0.5) * (eye < 0.3)
        if (al_ > 0.6).sum() > (2 * u) ** 2:
            lum_ = Ob.sum(2)
            thr_ = np.percentile(lum_[al_ > 0.6], 70)
            dom = (al_ > 0.6) & (lum_ >= thr_)
    if dom.sum() > (1.5 * u) ** 2:
        # couleur du reflet = image MOINS la peau attendue dessous (sinon le
        # rouge de la peau se mélange à la couleur du reflet)
        hole_ = ((alien_pre > 0.3) | (R > 0.5) | (excl > 0.5)).astype(np.uint8)
        refc = gblur(fill_holes(gblur(Ob, 1.0 * u), hole_, u), 1.0 * u)
        diff = np.maximum(Ob - refc, 0)[dom]
        cdom = np.median(diff / np.maximum(np.linalg.norm(diff, axis=1, keepdims=True), 1e-6), axis=0)
        if not np.isfinite(cdom).all() or np.linalg.norm(cdom) < 1e-3:
            cdom = np.median(Ob[dom] / np.maximum(np.linalg.norm(Ob[dom], axis=1, keepdims=True), 1e-6), axis=0)
        cdom = cdom / max(np.linalg.norm(cdom), 1e-6)
        if abs(float(cdom @ nvec)) < 0.99:
            extra = cdom.astype(np.float32)
    V0 = _decomp3(gblur(O, 0.35 * u), d, u, extra)          # lumière ajoutée mesurée, par pixel
    V = V0 * (R * k)[..., None]
    # reflet COLORÉ (vert, cyan, bleu) : sa quantité se lit dans la couleur
    # (la peau et l'œil n'ont jamais plus de vert/bleu que de rouge) et on
    # retire la couleur ENTIÈRE du reflet (sa lumière, pas seulement sa teinte).
    # Vaut aussi sur l'œil : les rayures du reflet disparaissent, l'iris reste.
    if extra is not None and max(extra[1], extra[2]) > extra[0] * 1.1:
        tf = np.maximum(extra, 1e-4)
        dr_ = np.maximum(d[..., 0], 1e-4)
        eb_ = gblur(cv2.dilate((eye > 0.5).astype(np.uint8), _disk(0.2 * ew)).astype(np.float32), 0.1 * ew)
        rg_ = np.clip(d[..., 1] / dr_, 0.3, 0.98) * (1 - eb_) + 0.92 * eb_
        rb_ = np.clip(d[..., 2] / dr_, 0.2, 0.95) * (1 - eb_) + 0.85 * eb_
        Of = gblur(O, 0.35 * u)
        # quantité b telle que, après retrait « écran » (T = (O - b·t)/(1 - b·t)),
        # le vert et le bleu ne dépassent plus les proportions de la peau/œil
        def _excess(b_):
            Vt = b_[..., None] * tf[None, None, :]
            Tt = (Of - Vt) / np.maximum(1 - Vt, 0.05)
            e = np.zeros(b_.shape, np.float32)
            if tf[1] > tf[0] * 1.05:
                e = np.maximum(e, Tt[..., 1] - rg_ * Tt[..., 0])
            if tf[2] > tf[0] * 1.05:
                e = np.maximum(e, Tt[..., 2] - rb_ * Tt[..., 0])
            return e, Tt
        bmax = 0.999 * np.min(Of / tf[None, None, :], axis=2)
        lo_b = np.zeros(bmax.shape, np.float32)
        hi_b = bmax.astype(np.float32)
        e0, _ = _excess(lo_b)
        need = e0 > 0
        for _ in range(14):
            mid = 0.5 * (lo_b + hi_b)
            em, Tm = _excess(mid)
            bad = (em > 0) | (Tm.min(2) < 0)
            lo_b = np.where(need & (em > 0), mid, lo_b)
            hi_b = np.where(need & ~(em > 0), mid, hi_b)
        ba = np.where(need, hi_b, 0.0).astype(np.float32)
        wa = smoothstep(0.15, 0.5, gblur(alien_pre, 0.8 * u)) * I * min(1.0, k / 0.85)   # un reflet à moitié retiré reste visible
        if not user:   # seulement là où un reflet a été détecté (pas une plaquette ou un objet coloré)
            wa = wa * Rgate
        Va = ba[..., None] * tf[None, None, :] * wa[..., None]
        V = np.maximum(V, Va)
        alien_handled = wa
    else:
        alien_handled = None
    # sur l'œil : couche prolongée depuis le reflet autour (le blanc de l'œil
    # et les cils ne donnent pas de mesure fiable)
    eye_core = (eye > 0.5).astype(np.uint8)
    if eye_core.any():
        eyebig = cv2.dilate(eye_core, _disk(0.15 * ew)).astype(np.float32)
        eyeb_s = gblur(eyebig, 0.05 * ew + 0.5) * I
        Rw = R * (1 - eyebig)
        se = 0.15 * ew
        den = gblur(Rw, se)
        Ve = gblur(V * Rw[..., None], se) / np.maximum(den, 1e-4)[..., None]
        cov = den / np.maximum(gblur((1 - eyebig) * I, se), 1e-3)
        ke = (0.6 + 0.4 * oeil) * np.clip(cov * 1.6, 0, 1)
        # jamais plus que la lumière ajoutée mesurée sur l'œil lui-même
        Ve = np.minimum(Ve, V0 * k)
        V = V * (1 - eyeb_s[..., None]) + Ve * (eyeb_s * ke)[..., None]
    if alien_handled is not None:
        V = np.maximum(V, Va)
        if _DEBUG:
            DBG.setdefault('Val', []).append((Va.copy(), extra.copy(), wa.copy(), ba.copy()))
    V = np.clip(V, 0, 0.9)
    T = (O - V) / np.maximum(1 - V, 0.1)
    T = np.maximum(T, 0.15 * O)
    if _DEBUG:
        DBG['st0'] = np.power(np.clip(T, 0, 1), 1 / 2.2)
    # lumière COLORÉE restante (bleu/cyan d'antireflet, surtout sur l'œil et la
    # paupière) : on retire juste assez de cette couleur pour retrouver les
    # proportions naturelles (peau ; blanc de l'œil un peu plus neutre)
    tv = extra if extra is not None else (_TINTS[4] / np.linalg.norm(_TINTS[4]))
    tv = np.maximum(tv, 1e-3)
    if True:     # vert, cyan, bleu, violet : les proportions de la peau sont rétablies
        # on ne retire que la partie COLORÉE (la partie blanche est déjà traitée)
        tv = tv - tv.min()
        tv = (tv / max(np.linalg.norm(tv), 1e-6)).astype(np.float32)
        dr = np.maximum(d[..., 0], 1e-4)
        rb = np.clip(d[..., 2] / dr, 0.2, 0.95)
        rg = np.clip(d[..., 1] / dr, 0.3, 0.98)
        eb = gblur(cv2.dilate((eye > 0.5).astype(np.uint8), _disk(0.2 * ew)).astype(np.float32), 0.1 * ew)
        rb = rb * (1 - eb) + np.maximum(rb, 0.8) * eb
        rg = rg * (1 - eb) + np.maximum(rg, 0.9) * eb
        wgt = smoothstep(0.2, 0.6, gblur(alien_pre, 0.8 * u)) * I * k
        if not user:
            wgt = wgt * Rgate
        repl = np.clip(gblur(wgt, 1.0 * u) * 2.0, 0, 1)
        exB = gblur(np.maximum(T[..., 2] - rb * T[..., 0], 0), 0.4 * u)
        exG = gblur(np.maximum(T[..., 1] - rg * T[..., 0], 0), 0.4 * u)
        T = T.copy()
        T[..., 2] = np.maximum(T[..., 2] - exB * wgt, 0.04 * T[..., 2])
        T[..., 1] = np.maximum(T[..., 1] - exG * wgt, 0.04 * T[..., 1])
        # sans assombrir plus que la peau voisine (pas de « trou » noir)
        floor_ = 0.55 * ref / 3.0
        cur = T.mean(2)
        gain = np.where(wgt > 0.05, np.clip(floor_ / np.maximum(cur, 1e-5), 1.0, 4.0), 1.0)
        T = T * (1 + (gain - 1) * np.clip(wgt * (1 - eb), 0, 1))[..., None]
        # sur l'œil : couleur et luminosité reprises de l'œil voisin sans reflet
        ecore = (eye > 0.5).astype(np.float32)
        okp = ecore * (1 - smoothstep(0.1, 0.3, alien_pre))
        if alien_handled is None and okp.sum() > 20 and (ecore * wgt).max() > 0.05:
            se_ = 0.2 * ew
            ref_c = gblur(T * okp[..., None], se_) / np.maximum(gblur(okp, se_), 1e-4)[..., None]
            lum_ref = ref_c.mean(2)
            lum_t = T.mean(2)
            tgt = ref_c / np.maximum(lum_ref, 1e-5)[..., None] * np.minimum(lum_t, lum_ref * 1.15)[..., None]
            we = np.clip(wgt * ecore * 1.5, 0, 1) * (gblur(okp, se_) > 0.05)
            T = T + (tgt - T) * we[..., None]
    res = np.power(np.clip(T, 0, 1), 1 / 2.2)
    if _DEBUG:
        DBG['st1'] = res.copy()
    # reflets FORTS (la boîte à lumière couvre tout, on ne voit presque plus
    # la peau derrière) : reconstruits depuis le verre voisin + grain voisin
    # couleur étrangère à la peau (bleu, cyan, blanc pur...) : angle avec la peau locale
    cosang = (Ob * d).sum(2) / np.maximum(np.linalg.norm(Ob, axis=2), 1e-6)
    # (seulement une lumière plus VERTE ou plus BLEUE que rouge : la peau, même
    # maquillée ou dans l'ombre, n'est jamais verte, cyan ou bleue)
    alien = smoothstep(0.985, 0.95, gblur(cosang, 0.8 * u)) * smoothstep(1.0, 1.15, gblur(np.maximum(Ob[..., 1], Ob[..., 2]), 0.8 * u) / np.maximum(gblur(Ob[..., 0], 0.8 * u), 1e-4))
    eye0 = cv2.erode((eye > 0.5).astype(np.uint8), _disk(0.08 * ew))      # l'œil lui-même (sans la marge)
    near_al = cv2.dilate((alien > 0.5).astype(np.uint8), _disk(3.0 * u)) > 0
    strong = ((R > 0.5) & ((alien > 0.5) | ((ex > 2.0) & near_al)) & (ex > 1.2) & (I > 0.5) & ((eye < 0.3) | ((alien > 0.5) & (eye0 == 0)))).astype(np.uint8)
    if strong.sum() > (1.5 * u) ** 2 and k > 0:
        strong = cv2.morphologyEx(strong, cv2.MORPH_CLOSE, _disk(2.5 * u))
        strong = cv2.dilate(strong, _disk(1.5 * u)) & (eye0 == 0).astype(np.uint8) & (frame < 0.5).astype(np.uint8)
        if _DEBUG:
            DBG['strong'] = strong.copy()
        rec = _rebuild(res, strong, (I > 0.3) & (R < 0.3) & (darkf < 0.5) & (sk > 0.3) & (cosang > 0.975), u)
        sm_ = gblur(strong.astype(np.float32), 0.6 * u) * k
        res = res + (rec - res) * np.clip(sm_ * 1.3, 0, 1)[..., None]
        sw = np.clip(gblur(cv2.dilate(strong, _disk(1.0 * u)).astype(np.float32), 0.7 * u) * 1.5, 0, 1)
        repl = sw if repl is None else np.maximum(repl, sw)
    if _DEBUG:
        DBG['st2'] = res.copy()
    # reflets fins restants (lignes, points, petites taches bleues/blanches)
    deep = gblur(cv2.erode(inner.astype(np.uint8), _disk(2.0 * u)).astype(np.float32), 0.5 * u) * \
        (1 - cv2.dilate((frame > 0.3).astype(np.uint8), _disk(1.5 * u)))
    # seulement autour des reflets détectés (jamais sur les pores ou la brillance de la peau)
    near = cv2.dilate(((R > 0.3) | (alien > 0.3)).astype(np.uint8), _disk(1.5 * u)).astype(np.float32)
    fines = _fine_reflections(res, deep * skw * near, eye, frame, darkf, u, user, k * 0.7)
    if _DEBUG:
        DBG['fines'] = fines
    if fines is not None:
        res = inpaint_spots(res, fines, u)
        fw = gblur(fines.astype(np.float32), 0.5 * u)
        repl = fw if repl is None else np.maximum(repl, fw)
    if brules:
        hot = ((L > 0.86) & (deep > 0.5) & (eye < 0.5) & (frame < 0.3)).astype(np.uint8)
        if hot.any():
            n_, lab_, st_, _ = cv2.connectedComponentsWithStats(hot, connectivity=8)
            el_ = np.maximum(st_[1:, 2], st_[1:, 3]) / np.maximum(1, np.minimum(st_[1:, 2], st_[1:, 3]))
            keep_ = np.concatenate([[0], (st_[1:, cv2.CC_STAT_AREA] < (4 * u) ** 2) & (el_ < 2.0)]).astype(np.uint8)   # point rond, pas un bout de monture
            hot = keep_[lab_]
            if hot.any():
                hd = cv2.dilate(hot, _disk(0.8 * u))
                res = inpaint_spots(res, hd, u)
                hw = gblur(hd.astype(np.float32), 0.5 * u)
                repl = hw if repl is None else np.maximum(repl, hw)
    if _DEBUG:
        DBG.setdefault('L3', []).append(dict(st0=DBG.get('st0'), st1=DBG.get('st1'), st2=DBG.get('st2'), fines=DBG.get('fines'), strong=DBG.pop('strong', np.zeros_like(R)), alien=alien, R=R, V=V, I=I, frame=frame, q=q, ex=ex, src=src.copy(), res=res.copy()))
    # toute la zone du reflet : un reflet texturé (grille de boîte à lumière)
    # est plus fin que la résolution de travail, il ne doit pas revenir
    rr_ = smoothstep(0.3, 0.8, gblur(R, 0.8 * u)) * k
    repl = rr_ if repl is None else np.maximum(repl, rr_)
    repl = np.clip(repl, 0, 1) * I
    return src + (res - src) * I[..., None], repl


def remove_glare_v3(rgb, an, strength, u, raccord=0.7, brules=True, oeil=0.6, sel=None):
    if strength <= 0 or (not an.faces and (sel is None or sel.max() <= 0.5)):
        return rgb
    k = float(np.clip(strength, 0, 1))
    out = rgb.copy()
    skin_all = an.mask('skin')
    eyes_all = np.zeros(rgb.shape[:2], np.float32)
    eye_w = []
    for f in an.faces:
        for e in (RIGHT_EYE, LEFT_EYE):
            eyes_all = np.maximum(eyes_all, an.poly_mask([f[e]], sigma=0.5 * u))
            eye_w.append(max(np.ptp(f[e][:, 0]), 4.0))
    lenses = []      # (masque du verre, centre, largeur d'œil)
    if sel is not None and sel.max() > 0.5:
        n_, lab_, st_, cen_ = cv2.connectedComponentsWithStats((sel > 0.5).astype(np.uint8), connectivity=8)
        for i in range(1, n_):
            if st_[i, cv2.CC_STAT_AREA] < (3 * u) ** 2:
                continue
            ew = float(np.median(eye_w)) if eye_w else max(4.0, 0.4 * float(np.sqrt(st_[i, 2] * st_[i, 3])))
            lenses.append(((lab_ == i).astype(np.uint8), cen_[i], ew, True, 0.0, None))
    else:
        L_all = luminance(rgb)
        for f in an.faces:
            fcx = 0.5 * (f[RIGHT_EYE].mean(0)[0] + f[LEFT_EYE].mean(0)[0])
            for e in (RIGHT_EYE, LEFT_EYE):
                p_ = f[e]
                c = p_.mean(0)
                ew = max(np.ptp(p_[:, 0]), 4.0)
                y0, y1 = max(0, int(c[1] - 2.6 * ew)), min(rgb.shape[0], int(c[1] + 2.6 * ew))
                x0, x1 = max(0, int(c[0] - 2.6 * ew)), min(rgb.shape[1], int(c[0] + 2.6 * ew))
                src = rgb[y0:y1, x0:x1]
                sk = skin_all[y0:y1, x0:x1] > 0.5
                ringL = float(np.median(L_all[y0:y1, x0:x1][sk])) if sk.sum() > 50 else 0.3
                fr = _frame_map(src, ringL, u, ew)
                m, hitf = _lens_shape(fr, (c[0] - x0, c[1] - y0), ew, fr.shape, dx=0.0)
                DBG.setdefault('hit', []).append(hitf)
                # côté nez, sous l'œil : plaquettes et nez, pas le verre
                side = 1.0 if fcx > c[0] else -1.0
                inner_x = p_[np.argmin(np.abs(p_[:, 0] - fcx)), 0]
                yy_, xx_ = np.mgrid[y0:y1, x0:x1]
                nose = ((xx_ - inner_x) * side > 0.3 * ew) & (yy_ > c[1] + 0.1 * ew)
                m = (m * (~nose)).astype(np.uint8)
                M = np.zeros(rgb.shape[:2], np.uint8)
                M[y0:y1, x0:x1] = m
                lenses.append((M, c, ew, False, side, inner_x))
    found = False
    for (M, c, ew, user, side, inner_x) in lenses:
        ys, xs = np.where(M > 0)
        if len(ys) < 50:
            continue
        pad = int(0.6 * ew) + 4
        y0, y1 = max(0, ys.min() - pad), min(rgb.shape[0], ys.max() + pad)
        x0, x1 = max(0, xs.min() - pad), min(rgb.shape[1], xs.max() + pad)
        src = out[y0:y1, x0:x1]
        m = M[y0:y1, x0:x1]
        sk = skin_all[y0:y1, x0:x1]
        L = luminance(src)
        band = (cv2.dilate(m, _disk(0.45 * ew)) > 0) & (cv2.dilate(m, _disk(0.12 * ew)) == 0)
        ring = band & (sk > 0.5)
        if ring.sum() < 50:
            ring = band
        ringL = float(np.median(L[ring])) if ring.sum() > 50 else float(np.median(L))
        # verres teintés (lunettes de soleil)
        Zt = gblur(cv2.dilate(m, _disk(0.15 * ew)).astype(np.float32), 0.1 * ew)
        cc = (c[0] - x0, c[1] - y0)
        tin = _tinted_lenses(src, (Zt > 0.5).astype(np.float32), [cc], ringL, u, k, brules,
                             min_area=0.4 * m.sum(), max_rel=0.25, ring_mask=ring, win_r=0.5 * ew, dark_rel=0.4)
        if tin is not None:
            out[y0:y1, x0:x1] = np.clip(tin, 0, 1)
            found = True
            continue
        eye = cv2.dilate(eyes_all[y0:y1, x0:x1], _disk(0.08 * ew))
        # monture dans la zone : protégée (liseré du pourtour, charnières)
        rim = ((cv2.dilate(m, _disk(0.1 * ew)) > 0) & (cv2.erode(m, _disk(0.12 * ew)) == 0)).astype(np.float32)
        frame = _frame_mask(src, L, ringL, u, ring, rim=rim, gold_rim_only=False)
        fm = _frame_map(src, ringL, u, ew)
        goldish = (src[..., 0] > src[..., 2] + 0.08).astype(np.uint8)       # liseré doré, charnières : partout
        nfm, lfm, sfm, _ = cv2.connectedComponentsWithStats(fm, connectivity=8)
        longc = (np.maximum(sfm[:, 2], sfm[:, 3]) >= 0.5 * ew).astype(np.uint8)
        longc[0] = 0
        # liseré neutre : au bord du verre, ou long (pont, branche) ; doré : partout
        fm = fm * np.maximum(np.maximum(rim.astype(np.uint8), goldish), longc[lfm])
        frame = np.maximum(frame, cv2.dilate(fm, _disk(0.6 * u)).astype(np.float32))
        # pièces de métal claires et longues qui touchent le bord du verre
        # (pont, tenons) : protégées même si elles sont épaisses
        mx_, mn_ = src.max(2), src.min(2)
        nb = ((mx_ > 0.55) & ((mx_ - mn_) / (mx_ + 1e-3) < 0.2) & (src[..., 0] + 0.03 >= src[..., 2])).astype(np.uint8)
        nn_, ln_, sn_, _ = cv2.connectedComponentsWithStats(nb, connectivity=8)
        if nn_ > 1:
            touch = np.zeros(nn_, bool)
            ids_ = np.unique(ln_[(rim > 0.5) & (nb > 0)])
            touch[ids_] = True
            extn = np.maximum(sn_[:, 2], sn_[:, 3])
            # pièce de métal = longue et ÉTROITE ; une boîte à lumière est large
            keepn = touch & (extn >= 0.35 * ew) & (sn_[:, cv2.CC_STAT_AREA] / np.maximum(extn, 1) < 0.15 * ew)
            keepn[0] = False
            frame = np.maximum(frame, cv2.dilate(keepn[ln_].astype(np.uint8), _disk(0.6 * u)).astype(np.float32))
        # une monture n'est pas bleu/cyan lumineux : ce sont des reflets posés
        # sur le bord du verre
        mxs, mns = src.max(2), src.min(2)
        sats = (mxs - mns) / (mxs + 1e-3)
        colored = (src[..., 2] > src[..., 0] + 0.1) | (src[..., 1] > src[..., 0] + 0.1)
        # lumière colorée PÂLE (reflet de boîte à lumière) : jamais une monture
        cy_ = (colored & (mxs > 0.45)).astype(np.uint8)
        frame = frame * (1 - cv2.dilate(cy_, _disk(0.5 * u)).astype(np.float32) * (cv2.dilate(m, _disk(0.15 * ew)) > 0))
        # objet de couleur FRANCHE au bord du verre (plaquettes de nez vertes,
        # monture bleue, rivets) : protégé
        band_w = ((cv2.dilate(m, _disk(0.15 * ew)) > 0) & (cv2.erode(m, _disk(0.3 * ew)) == 0))
        obj = (colored & (sats > 0.4) & band_w).astype(np.uint8)
        if obj.any():
            # petit (plaquette, rivet) ou fin (monture) ; une grande nappe = reflet
            no_, lo_, so_, _ = cv2.connectedComponentsWithStats(obj, connectivity=8)
            exo = np.maximum(so_[:, 2], so_[:, 3])
            thin_o = (so_[:, cv2.CC_STAT_AREA] / np.maximum(exo, 1) < 0.1 * ew) & (exo >= 0.3 * ew)
            small_o = exo < 0.6 * ew
            if inner_x is not None:
                # petites pièces (plaquettes) : seulement côté nez, sous l'œil
                cxo = so_[:, 0] + so_[:, 2] / 2.0 + x0
                cyo = so_[:, 1] + so_[:, 3] / 2.0 + y0
                small_o &= ((cxo - inner_x) * side > 0.0) & (cyo > c[1])
            else:
                small_o[:] = False
            ko_s = small_o.copy(); ko_s[0] = False
            ko_t = thin_o.copy(); ko_t[0] = False
            # pièce fine (monture) : seulement sur le bord même du verre ; un
            # reflet en bandes est À L'INTÉRIEUR du verre
            edge_only = ((cv2.dilate(m, _disk(0.15 * ew)) > 0) & (cv2.erode(m, _disk(0.06 * ew)) == 0))
            obj = (ko_s[lo_] | (ko_t[lo_] & edge_only)).astype(np.uint8)
        if obj.any() and not _EXP.get('noobj', 0):
            frame = np.maximum(frame, cv2.dilate(obj, _disk(1.0 * u)).astype(np.float32))
        # un reflet coloré (bleu, cyan, vert, violet) qui déborde du contour
        # estimé fait forcément partie du verre : on l'ajoute
        bl = ((src[..., 2] > src[..., 0] + 0.08) | (src[..., 1] > src[..., 0] + 0.08)).astype(np.uint8)
        bl = bl & (cv2.dilate(m, _disk(0.35 * ew)) > 0).astype(np.uint8) & (frame < 0.5).astype(np.uint8)
        if bl.any():
            nb_, lb_, _, _ = cv2.connectedComponentsWithStats(bl | m, connectivity=8)
            ids_m = np.unique(lb_[m > 0])
            grow = np.isin(lb_, ids_m[ids_m > 0]) & (bl > 0)
            m = (m | cv2.morphologyEx(grow.astype(np.uint8), cv2.MORPH_CLOSE, _disk(1.0 * u))).astype(np.uint8)
        inner = cv2.erode(m, _disk(0.3 * u))
        res, repl = _clear_lens(src, inner, frame, eye, sk, ring, u, ew, k, oeil, brules, user=user)
        if repl is not None and repl.max() > 0.02:
            full = np.zeros(rgb.shape[:2], np.float32)
            full[y0:y1, x0:x1] = repl
            an.full_res_replace = getattr(an, 'full_res_replace', []) + [(full, 'reflet')]
        if _DEBUG:
            DBG['L3'][-1]['box'] = (y0, x0)
        out[y0:y1, x0:x1] = np.clip(res, 0, 1)
        found = True
    if not found:
        an.warnings.append("Lunettes : aucun verre détecté.")
    return out


def _load_selection(path, shape):
    try:
        data = np.fromfile(path, dtype=np.uint8)
        m = cv2.imdecode(data, cv2.IMREAD_GRAYSCALE)
        if m is None:
            return None
        m = cv2.resize(m, (shape[1], shape[0]), interpolation=cv2.INTER_AREA).astype(np.float32) / 255.0
        return m if m.max() > 0.5 else None
    except Exception:
        return None
    finally:
        try:
            _os.remove(path)
        except Exception:
            pass


def apply(rgb, an, params):
    """Onglet « Lunettes » du panneau.
    Sans sélection : contour des verres trouvé automatiquement.
    Avec une sélection (Lasso autour des verres) : retrait maximal dedans."""
    from .skin import p
    s = p(params, 'reflets')
    if s <= 0:
        return rgb
    sel = None
    if params.get('_selection'):
        sel = _load_selection(str(params.get('_selection')), rgb.shape)
    if not an.faces and sel is None:
        an.warnings.append("Lunettes : aucun visage détecté — détourez les verres au Lasso puis réessayez.")
        return rgb
    brules = str(params.get('points_brules', True)).lower() not in ('false', '0', 'non', '')
    out = remove_glare_v3(rgb, an, s, an.unit, raccord=p(params, 'raccord', 70),
                          brules=brules, oeil=p(params, 'reflets_oeil', 40), sel=sel)
    if sel is not None:
        an.warnings.append("Lunettes : reflets retirés dans votre sélection.")
    return out
