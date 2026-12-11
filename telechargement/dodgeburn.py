"""Dodge & Burn : le modelé du visage, comme le font les retoucheurs.

  Micro D&B (uniformité) : les petites ombres et lumières qui « salissent »
      la peau (marbrures, creux sous les pores, petites bosses éclairées) sont
      remises au niveau de la peau voisine. Le grain (pores) n'est PAS touché
      et les volumes (nez, pommettes, mâchoire) non plus.
  Macro D&B (modelé) : lumières posées là où la lumière tombe sur un visage
      sculpté (arête et pointe du nez, centre du front, triangle sous l'œil,
      haut des pommettes, menton, arc de la lèvre) et ombres dans les creux
      (tempes, sous la pommette, côtés du nez, mâchoire). Les zones suivent
      les points du visage détectés, et l'effet suit la lumière de la photo.
"""
import cv2
import numpy as np

from .util import gblur, mblur, smoothstep, to_lab, from_lab, in_region, bbox_of, feather


def p(params, key, default=0.0):
    try:
        v = params.get(key, default)
        return float(v if v is not None else default) / 100.0
    except (TypeError, ValueError):
        return default / 100.0


def _robust(x, w, lo, hi, k):
    v = x[w]
    if v.size < 200:
        return 0.5 * (lo + hi)
    med = np.median(v)
    mad = 1.4826 * np.median(np.abs(v - med))
    return float(np.clip(k * mad, lo, hi))


def micro_db(l, m, u, amount, keep=None):
    """Uniformise les petites variations de lumière (log-luminance l) dans le
    masque m. Échelle 1,2–6 u : sous les pores, au-dessus des volumes.
    Seuil mesuré sur la photo : une marbrure est un petit écart, un trait du
    visage (narine, pli) un grand écart -> gardé."""
    if amount <= 0:
        return l
    mh = (m > 0.1).astype(np.float32)
    w = m > 0.5
    g1 = mblur(l, 1.2 * u, mh)
    g6 = mblur(l, 6.0 * u, mh)
    band = g1 - g6
    t = _robust(band, w, 0.01, 0.12, 2.2)
    wt = 1.0 / (1.0 + (np.abs(gblur(band, 0.6 * u)) / t) ** 4)
    # on remonte les petites ombres plus qu'on n'éteint les petites lumières
    asym = np.where(band < 0, 1.0, 0.55).astype(np.float32)
    k = np.clip(amount, 0, 1) * 0.97 * wt * asym * m
    if keep is not None:
        k = k * keep
    l = l - band * k
    # 2e passe : marbrures un peu plus grandes (6–14 u), plus douce
    g14 = mblur(l, 14.0 * u, mh)
    g6b = mblur(l, 6.0 * u, mh)
    band2 = g6b - g14
    t2 = _robust(band2, w, 0.01, 0.10, 1.8)
    wt2 = 1.0 / (1.0 + (np.abs(band2) / t2) ** 4)
    k2 = np.clip(amount, 0, 1) * 0.6 * wt2 * m
    if keep is not None:
        k2 = k2 * keep
    return l - band2 * k2


# --- points du visage (maillage 478 points) --------------------------------
# lumières
_D_NOSE_LINE = [168, 6, 197, 195, 5, 4]          # arête du nez -> pointe
_D_NOSE_TIP = [1, 4]
_D_FOREHEAD = [151, 9, 108, 337]
_D_UNDER_EYE = [[117, 118, 119, 120, 47], [346, 347, 348, 349, 277]]
_D_CHEEKBONE = [[116, 123, 50, 101], [345, 352, 280, 330]]
_D_CHIN = [175, 199, 200]
_D_CUPID = [0, 37, 267]
# ombres
_B_TEMPLE = [[54, 21, 162, 127, 139], [284, 251, 389, 356, 368]]
_B_HOLLOW = [[147, 187, 207, 213, 192], [376, 411, 427, 433, 416]]
_B_JAW = [[172, 136, 150, 149, 176], [397, 365, 379, 378, 400]]
_B_NOSE_SIDE = [[209, 198, 131, 49], [429, 420, 360, 279]]


def _blobs(shape, pts, r, scale=1.0):
    m = np.zeros(shape, np.float32)
    for (x, y) in pts:
        cv2.circle(m, (int(x), int(y)), max(1, int(r)), float(scale), -1)
    return m


def _line(shape, pts, w):
    m = np.zeros(shape, np.float32)
    pts = np.asarray(pts, np.int32)
    cv2.polylines(m, [pts], False, 1.0, max(1, int(w)), cv2.LINE_AA)
    return m


def _maps(f, shape, iod):
    """Cartes douces (0..1) des lumières D et des ombres B, d'après le visage."""
    D = np.zeros(shape, np.float32)
    B = np.zeros(shape, np.float32)
    s = iod
    D = np.maximum(D, _line(shape, f[_D_NOSE_LINE], 0.10 * s))
    D = np.maximum(D, _blobs(shape, f[_D_NOSE_TIP], 0.09 * s))
    D = np.maximum(D, _blobs(shape, f[_D_FOREHEAD], 0.16 * s, 0.9))
    for side in _D_UNDER_EYE:
        D = np.maximum(D, _blobs(shape, f[side], 0.09 * s, 0.8))
    for side in _D_CHEEKBONE:
        D = np.maximum(D, _blobs(shape, f[side], 0.10 * s, 0.9))
    D = np.maximum(D, _blobs(shape, f[_D_CHIN], 0.10 * s, 0.8))
    D = np.maximum(D, _blobs(shape, f[_D_CUPID], 0.05 * s, 0.6))
    for side in _B_TEMPLE:
        B = np.maximum(B, _blobs(shape, f[side], 0.13 * s))
    for side in _B_HOLLOW:
        B = np.maximum(B, _blobs(shape, f[side], 0.13 * s))
    for side in _B_JAW:
        B = np.maximum(B, _blobs(shape, f[side], 0.10 * s, 0.9))
    for side in _B_NOSE_SIDE:
        B = np.maximum(B, _blobs(shape, f[side], 0.07 * s, 0.9))
    # creux sous la pommette : une ligne d'ombre (contouring)
    for side in ([234, 93, 132, 58, 172], [454, 323, 361, 288, 397]):
        pts_ = f[side]
        B = np.maximum(B, _line(shape, pts_, 0.07 * s) * 0.6)
    D = gblur(D, 0.12 * s)
    B = gblur(B, 0.14 * s)
    D = D / max(float(D.max()), 1e-6)
    B = B / max(float(B.max()), 1e-6)
    return D, B


def apply(rgb, an, params):
    micro = p(params, 'micro')
    dodge = p(params, 'lumieres')
    burn = p(params, 'ombres')
    follow = p(params, 'suivre_lumiere', 70)
    eclat = p(params, 'eclat')
    corps = p(params, 'corps', 0)
    vol = p(params, 'corps_volume')
    if micro <= 0 and dodge <= 0 and burn <= 0 and vol <= 0 and eclat <= 0:
        return rgb
    u = an.unit
    face = an.mask('face_skin')
    body = an.mask('body_skin')
    feats = an.mask('features')
    zone = np.clip(face + body * (corps if corps > 0 else 0.0), 0, 1) * (1 - 0.9 * feats)
    if zone.max() < 0.1:
        an.warnings.append("Dodge & Burn : aucune peau détectée.")
        return rgb
    out = rgb

    # --- micro D&B (visage, et corps si demandé) -----------------------------
    if micro > 0:
        def fix_micro(crop, mc):
            lab = to_lab(crop)
            l = np.log(lab[..., 0] + 1.0)
            # contours forts du visage protégés
            gy, gx = np.gradient(gblur(l, 2.0 * u))
            rel = np.hypot(gx, gy) * u
            t_e = _robust(rel, mc > 0.5, 0.01, 0.08, 2.5)
            keep = np.clip(1 - gblur(smoothstep(t_e, 2.2 * t_e, rel).astype(np.float32), 1.5 * u) * 1.5, 0, 1)
            l2 = micro_db(l, mc, u, micro, keep)
            lab[..., 0] = np.clip(np.exp(l2) - 1.0, 0, 100)
            return np.clip(from_lab(lab), 0, 1)
        out = in_region(out, zone * (zone > 0.05), fix_micro, pad=12 * u)

    # --- macro D&B (modelé du visage) ----------------------------------------
    if (dodge > 0 or burn > 0 or eclat > 0) and an.faces:
        fs = an.mask('face_skin')
        for f in an.faces:
            pts = f[:, :2]
            x0, y0 = pts.min(0)
            x1, y1 = pts.max(0)
            iod = float(np.linalg.norm(f[33] - f[263]))
            if iod < 8:
                continue
            pad = int(0.5 * iod)
            X0, Y0 = max(0, int(x0) - pad), max(0, int(y0) - pad)
            X1, Y1 = min(rgb.shape[1], int(x1) + pad), min(rgb.shape[0], int(y1) + pad)
            crop = out[Y0:Y1, X0:X1]
            fl = f[:, :2] - [X0, Y0]
            D, B = _maps(fl, crop.shape[:2], iod)
            m = fs[Y0:Y1, X0:X1] * (1 - 0.85 * feats[Y0:Y1, X0:X1])
            m = feather((m > 0.3).astype(np.float32), 0.04 * iod) * m
            lab = to_lab(crop)
            L = lab[..., 0]
            l = np.log(L + 1.0)
            # suivre la lumière de la photo : on éclaire surtout ce qui est
            # déjà éclairé, on creuse surtout ce qui est déjà dans l'ombre
            lo = mblur(l, 0.25 * iod, (m > 0.3).astype(np.float32) + 1e-3)
            ref = float(np.median(lo[m > 0.5])) if (m > 0.5).sum() > 100 else float(np.median(lo))
            rel = np.clip((lo - ref) / 0.25, -1, 1)
            wd = (1 - follow) + follow * smoothstep(-0.8, 0.6, rel)
            wb = (1 - follow) + follow * smoothstep(0.8, -0.6, rel)
            dl = 0.36 * dodge * D * wd - 0.40 * burn * B * wb
            # éclat « glossy » : reflet lumineux sur les points hauts déjà
            # éclairés (front, arête du nez, pommettes, menton), comme une peau
            # hydratée sous un beauty dish ; légèrement moins saturé = brillance
            sheen = np.zeros_like(l)
            if eclat > 0:
                hi = smoothstep(-0.3, 0.7, rel)
                sheen = gblur((D * hi).astype(np.float32), 0.05 * iod) * eclat
                dl = dl + 0.30 * sheen
            l2 = l + dl * m
            lab[..., 0] = np.clip(np.exp(l2) - 1.0, 0, 100)
            if eclat > 0:
                lab[..., 1:] *= (1 - 0.22 * sheen * m)[..., None]
            res = from_lab(lab)
            o2 = out.copy()
            o2[Y0:Y1, X0:X1] = np.clip(res, 0, 1)
            out = o2
    # --- modelé du corps (épaules, clavicules, poitrine, ventre, bras, cou) -
    if vol > 0 and body.max() > 0.2:
        def sculpt_body(crop, mc):
            lab = to_lab(crop)
            l = np.log(lab[..., 0] + 1.0)
            mh = (mc > 0.2).astype(np.float32)
            mid = mblur(l, 4.0 * u, mh)
            big = mblur(l, 28.0 * u, mh)
            v_ = mid - big                                  # volumes : + éclairé, - dans l'ombre
            # les grands bords (silhouette, plis du vêtement) ne sont pas des volumes
            gy, gx = np.gradient(gblur(l, 3 * u))
            edge = smoothstep(0.02, 0.06, np.hypot(gx, gy) * u)
            keep = np.clip(1 - gblur(edge.astype(np.float32), 2 * u) * 1.5, 0, 1)
            gain = np.where(v_ > 0, 0.9, 0.6).astype(np.float32) * vol
            dl = np.clip(v_ * gain, -0.18, 0.18) * keep * mc
            lab[..., 0] = np.clip(np.exp(l + dl) - 1.0, 0, 100)
            return np.clip(from_lab(lab), 0, 1)
        bz = body * (1 - an.mask('face_area')) if an.faces else body
        out = in_region(out, bz * (bz > 0.1), sculpt_body, pad=30 * u)
    return out
