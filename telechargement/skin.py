"""Module A — Retouche de peau.

Principe : séparation de fréquences pilotée par l'IA.
  - basse fréquence  = couleur et volumes  → uniformisée, lissée
  - moyenne fréquence = pores, ridules     → atténuée selon les curseurs
  - haute fréquence  = grain de peau       → conservée (texture naturelle)
Tous les curseurs vont de 0 à 100.
"""
import cv2
import numpy as np

from .util import (gblur, mblur, guided_filter, to_lab, from_lab, blend, feather, smoothstep,
                   spot_mask, inpaint_spots, in_region)


def p(params, key, default=0.0):
    try:
        return float(params.get(key, default)) / 100.0
    except (TypeError, ValueError):
        return default / 100.0


def _feature_edges(L, u):
    """Contours marqués (narines, commissures, paupières, plis) : zones où
    l'anti-taches ne doit jamais intervenir."""
    # gradient calculé à grande échelle : les petits boutons disparaissent,
    # seules les vraies formes (narines, lèvres, paupières, plis) restent
    gy, gx = np.gradient(gblur(L, 2.5 * u))
    rel = np.hypot(gx, gy) * u / (gblur(L, 4 * u) + 3.0)
    e = smoothstep(0.05, 0.12, rel)
    return np.clip(gblur(e.astype(np.float32), 1.0 * u) * 1.5, 0, 1)


def spot_protect(an):
    """Zones où l'anti-boutons ne doit JAMAIS agir : bord des yeux, des
    sourcils, des lèvres, des narines (traits du visage, élargis), lisière
    des cheveux, barbe et duvet. Un « point » à cet endroit est un détail
    naturel, pas un bouton."""
    key = '_spot_protect'
    if key in an._cache:
        return an._cache[key]
    u = an.unit
    feats = an.mask('features')
    k1 = max(3, int(2.0 * u)) | 1
    feats = cv2.dilate(feats, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k1, k1)))
    hair = an.mask('hair')
    k2 = max(3, int(3.0 * u)) | 1
    hair = cv2.dilate(hair, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k2, k2)))
    prot = np.clip(np.maximum(feats, hair), 0, 1)
    for f in an.faces:   # narines et ailes du nez (repères 98 / 327 / 2)
        try:
            a_, b_, c_ = f[98], f[327], f[2]
            cx, cy = (a_[0] + b_[0]) / 2.0, (a_[1] + b_[1] + 2 * c_[1]) / 4.0
            wn = max(2.0, float(np.hypot(*(a_ - b_))))
            cv2.ellipse(prot, (int(cx), int(cy)), (int(0.75 * wn), int(0.35 * wn)), 0, 0, 360, 1.0, -1)
        except Exception:
            pass
    prot = gblur(prot.astype(np.float32), 0.8 * u)
    an._cache[key] = prot
    return prot


def remove_spots(rgb, mask, u, params, zones=None, protect=None):
    """Boutons, imperfections, taches, cicatrices — détection prudente
    (relative au grain de la peau) et correction qui garde la texture.
    zones : masques (visage, corps) analysés SÉPARÉMENT, chacun avec son
    propre budget : sur un plan en pied, le corps ne « prête » pas son
    budget de retouche au visage."""
    imp, taches, cicat = p(params, 'imperfections'), p(params, 'taches'), p(params, 'cicatrices')
    if imp <= 0 and taches <= 0 and cicat <= 0:
        return rgb
    moles = str(params.get('garder_grains_beaute', True)).lower() not in ('false', '0', 'non', '')
    lab = to_lab(rgb)
    L = lab[..., 0]
    allowed_all = ((mask > 0.6) & (_feature_edges(L, u) < 0.3)).astype(np.float32)
    if protect is not None:
        allowed_all = allowed_all * (protect < 0.3)
    spots = np.zeros(mask.shape, np.uint8)
    zl = [z for z in (zones or []) if z is not None and z.max() > 0.3] or [None]
    from .util import bbox_of, bump_mask
    for z in zl:
        allowed_z = allowed_all if z is None else allowed_all * (z > 0.5)
        bb = bbox_of(allowed_z, pad=int(8 * u) + 4)
        if bb is None or allowed_z.sum() < 50:
            continue
        y0, y1, x0, x1 = bb                     # calcul limité au cadre de la zone (rapide)
        allowed, Lz, az = allowed_z[y0:y1, x0:x1], L[y0:y1, x0:x1], lab[y0:y1, x0:x1, 1]
        sz = np.zeros(allowed.shape, np.uint8)
        if imp > 0:  # boutons : petits reliefs clairs / sombres / rouges (forme du bouton)
            sz |= bump_mask(Lz, u, imp, allowed, red=az, keep_moles=moles,
                            max_cover=0.04 + 0.08 * imp ** 2)
            # boutons plus gros, sombres ou rouges
            sz |= spot_mask(Lz, u, imp, max(2, int(0.3 * u * u)), int(25 * u * u),
                            allowed, dark=True, red=az, keep_moles=moles)
            # petits boutons en relief / grains de milium (points clairs)
            sz |= spot_mask(Lz, 0.8 * u, imp * 0.9, max(2, int(0.15 * u * u)), int(10 * u * u),
                            allowed, dark=False, bright=True)
        if taches > 0:  # taches pigmentaires : un peu plus grandes, sombres
            sz |= spot_mask(Lz, 2.0 * u, taches, int(4 * u * u), int(120 * u * u),
                            allowed, dark=True, keep_moles=moles)
        if cicat > 0:  # cicatrices : claires ou sombres
            sz |= spot_mask(Lz, 1.5 * u, cicat, int(3 * u * u), int(160 * u * u),
                            allowed, dark=True, bright=True)
        spots[y0:y1, x0:x1] |= sz
    spots = _clean_spots(spots, mask, u, L)
    out = inpaint_spots(rgb, spots, u)
    # acné en relief serré (front, joues granuleuses) : les petits reliefs
    # sont « rabotés » au niveau de la peau voisine, les pores restent
    acne = p(params, 'acne')
    if acne > 0:
        out = level_acne(out, allowed_all, u, acne)
    # marques d'acné et taches diffuses : éclaircies et ramenées à la couleur
    # de la peau voisine (sans pinceau correcteur, donc sans limite de nombre)
    marks = max(p(params, 'marques'), 0.6 * taches)
    if marks > 0:
        out = fade_marks(out, allowed_all, u, marks)
    return out


def _clean_spots(spots, mask, u, L=None):
    """Écarte les fausses détections qui laissaient une trace floue :
      - tout ce qui touche le bord de la peau (contour des doigts, de
        l'oreille, de la mâchoire, silhouette) ;
      - les formes allongées (plis des doigts, sillons, rides marquées) :
        un bouton est rond, un pli est une ligne."""
    if not spots.any():
        return spots
    k = max(3, int(2.5 * u)) | 1
    core = cv2.erode((mask > 0.6).astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
    n, lab, st, _ = cv2.connectedComponentsWithStats(spots.astype(np.uint8), connectivity=8)
    if n <= 1:
        return spots
    keep = np.zeros(n, bool)
    # pli / ride / bord d'un relief (doigts, oreille, cou) : autour de la
    # tache, le relief forme une LIGNE nette (tenseur de structure cohérent et
    # fort). Un bouton sur une peau lisse n'a pas cette ligne autour de lui.
    line_score = None
    if L is not None:
        Ls = gblur(L, 1.0 * u)
        gy, gx = np.gradient(Ls)
        s = 3.0 * u
        jxx, jyy, jxy = gblur(gx * gx, s), gblur(gy * gy, s), gblur(gx * gy, s)
        tr = jxx + jyy
        dif = np.sqrt((jxx - jyy) ** 2 + 4 * jxy ** 2)
        coh = dif / (tr + 1e-6)
        en = np.sqrt(np.maximum(tr, 0))
        ref = float(np.median(en[mask > 0.6])) if (mask > 0.6).sum() > 500 else float(np.median(en))
        # le bouton lui-même est exclu de la mesure (anneau autour de lui)
        ring = cv2.dilate(spots.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (max(3, int(4 * u)) | 1,) * 2))
        ring = (ring > 0) & (spots == 0)
        score_px = (coh * np.clip(en / (3.0 * ref + 1e-6), 0, 2)).astype(np.float32)
        lab_r = cv2.dilate(lab.astype(np.float32), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (max(3, int(4 * u)) | 1,) * 2)).astype(np.int32)
        sel = ring & (lab_r > 0)
        num = np.bincount(lab_r[sel], weights=score_px[sel], minlength=n)
        den = np.bincount(lab_r[sel], minlength=n)
        line_score = num / np.maximum(den, 1)
    # part de chaque tache à l'intérieur de la peau (hors bord)
    inside = np.bincount(lab.ravel(), weights=core.ravel().astype(np.float64), minlength=n)
    area = st[:, cv2.CC_STAT_AREA].astype(np.float64)
    for i in range(1, n):
        if inside[i] < 0.9 * area[i]:
            continue
        if line_score is not None and line_score[i] > 0.45:
            continue                   # sur un pli ou un bord : on n'y touche pas
        w_, h_ = st[i, cv2.CC_STAT_WIDTH], st[i, cv2.CC_STAT_HEIGHT]
        if area[i] >= 12:
            ys, xs = np.nonzero(lab[st[i, 1]:st[i, 1] + h_, st[i, 0]:st[i, 0] + w_] == i)
            pts = np.stack([xs, ys], 1).astype(np.float32)
            (_, _), (rw, rh), _ = cv2.minAreaRect(pts)
            lo, hi = sorted((max(rw, 1.0), max(rh, 1.0)))
            if hi / lo > 2.6:          # trop allongé : un pli, pas un bouton
                continue
        keep[i] = True
    return (keep[lab] & (spots > 0)).astype(np.uint8)


def _jewels(L, am, u):
    """Bijoux (piercing, strass, boucles) et reflets métalliques : bien plus
    lumineux que la peau autour -> jamais retouchés, ni leur ombre."""
    d = L - mblur(L, 3 * u, am + 1e-3)
    j = (d > 18).astype(np.uint8)
    if not j.any():
        return np.zeros(L.shape, np.float32)
    j = cv2.dilate(j, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (max(3, int(4 * u)) | 1,) * 2))
    return j.astype(np.float32)


def level_acne(rgb, allowed, u, s):
    """Rabotage des petits reliefs (boutons fermés, papules, milium serrés).
    Chapeau morphologique : ce qui dépasse en clair (ou se creuse) à l'échelle
    d'un bouton (≈ 1–3 u) PLUS que le relief normal de la peau voisine est
    ramené au niveau voisin. Les pores (plus petits) et les volumes (plus
    grands) ne sont pas touchés."""
    from .util import bbox_of, _disk
    a = (allowed > 0.5)
    bb = bbox_of(a.astype(np.float32), pad=int(6 * u) + 4)
    if bb is None or a.sum() < 200:
        return rgb
    y0, y1, x0, x1 = bb
    crop = rgb[y0:y1, x0:x1]
    am = a[y0:y1, x0:x1].astype(np.float32)
    lab = to_lab(crop)
    L = lab[..., 0]
    am = am * (1 - _jewels(L, am, u))
    # hors peau (œil, sourcil, narine) : remplacé par la peau voisine, sinon
    # le bord de l'œil serait pris pour un « creux » à combler
    Lf = np.where(am > 0.5, L, mblur(L, 3 * u, am + 1e-4))
    Ls = gblur(Lf, 0.3 * u)
    total = np.zeros(L.shape, np.float32)
    for r in (1.2, 2.2):
        op = cv2.morphologyEx(Ls, cv2.MORPH_OPEN, _disk(r * u))
        wt = Ls - op                                  # reliefs CLAIRS (le sommet éclairé d'un bouton)
        v = wt[am > 0.5]
        med = float(np.median(v)) if v.size else 0.0
        mad = float(np.median(np.abs(v - med))) * 1.4826 if v.size else 1.0
        # les pores sont des creux : les reliefs clairs peuvent être rabotés
        # franchement ; la référence est le relief MÉDIAN du visage (une
        # grappe de boutons n'est pas « la normale »)
        ref = np.minimum(mblur(wt, 5 * u, am), med)
        thr = ref * (1 - 0.3 * s) + (2.2 - 2.2 * s) * max(mad, 0.3)
        total -= np.maximum(wt - thr, 0) * (0.7 + 0.3 * s)
    # creux plus larges que les pores (bouton foncé, petite cicatrice) : prudent
    cl = cv2.morphologyEx(Ls, cv2.MORPH_CLOSE, _disk(2.2 * u))
    bt = cl - Ls
    v = bt[am > 0.5]
    med = float(np.median(v)) if v.size else 0.0
    mad = float(np.median(np.abs(v - med))) * 1.4826 if v.size else 1.0
    thr = mblur(bt, 5 * u, am) + (3.2 - 1.6 * s) * max(mad, 0.3)
    total += np.maximum(bt - thr, 0) * (0.6 + 0.4 * s)
    # le rabotage suit la forme du bouton (adouci), jamais les contours du visage
    total = gblur(total, 0.25 * u) * gblur(am, 0.7 * u)
    total = np.clip(total, -25, 25)
    lab[..., 0] = np.clip(L + total * min(1.0, 0.5 + 0.6 * s), 0, 100)
    # rougeur des boutons : ramenée à la couleur voisine au même endroit
    w = smoothstep(0.5, 3.0, np.abs(total))
    am3 = am > 0.5
    for ch in (1, 2):
        c = lab[..., ch]
        cref = mblur(c, 3 * u, am * (1 - w) + 1e-3)
        lab[..., ch] = c + (cref - c) * (w * 0.85 * s)
    res = from_lab(lab)
    out = rgb.copy()
    out[y0:y1, x0:x1] = np.clip(res, 0, 1)
    return out


def fade_marks(rgb, allowed, u, s):
    """Marques brunes ou rouges laissées par l'acné, taches diffuses : à
    l'échelle 2–8 u, ce qui est plus sombre (ou plus rouge) que la peau
    voisine est éclairci et ramené à sa couleur. Seuil mesuré sur la photo :
    les volumes du visage (plus grands, plus contrastés) restent."""
    from .util import bbox_of
    a = (allowed > 0.5)
    bb = bbox_of(a.astype(np.float32), pad=int(10 * u) + 4)
    if bb is None or a.sum() < 200:
        return rgb
    y0, y1, x0, x1 = bb
    crop = rgb[y0:y1, x0:x1]
    am = a[y0:y1, x0:x1].astype(np.float32)
    am = cv2.erode(am, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (max(3, int(1.5 * u)) | 1,) * 2))
    lab = to_lab(crop)
    L, A, Bc = lab[..., 0], lab[..., 1], lab[..., 2]
    am = am * (1 - _jewels(L, am, u))
    g1 = mblur(L, 1.2 * u, am)
    g8 = mblur(L, 8.0 * u, am)
    d = g1 - g8                                         # < 0 : plus sombre que la peau voisine
    v = d[am > 0.5]
    if v.size < 200:
        return rgb
    mad = 1.4826 * float(np.median(np.abs(v - np.median(v))))
    t = max(mad, 0.6)
    # une marque = écart modéré ; un volume du visage = grand écart (gardé)
    dark = smoothstep(0.6 * t, 1.6 * t, -d) * (1 - smoothstep(6 * t, 10 * t, -d))
    a1, a8 = mblur(A, 1.2 * u, am), mblur(A, 8.0 * u, am)
    da = a1 - a8
    va = da[am > 0.5]
    ta = max(1.4826 * float(np.median(np.abs(va - np.median(va)))), 0.5)
    red = smoothstep(0.8 * ta, 2.0 * ta, da) * (1 - smoothstep(7 * ta, 12 * ta, da))
    w = np.maximum(dark, red)
    # une MARQUE est petite et isolée : les grandes zones sombres (orbite,
    # paupière, ombre du nez, mâchoire) ne sont jamais des marques
    cand = (w > 0.3).astype(np.uint8) & (am > 0.5).astype(np.uint8)
    n, lab_, st, _ = cv2.connectedComponentsWithStats(cand, connectivity=8)
    if n > 1:
        area = st[:, cv2.CC_STAT_AREA]
        ext = np.maximum(st[:, 2], st[:, 3])
        fill = area / np.maximum(st[:, 2] * st[:, 3], 1)
        okc = (area <= (9 * u) ** 2) & (ext <= 14 * u) & (fill > 0.25)
        # pas une marque si elle touche le bord de la peau traitée (traits du visage)
        edge = (cv2.dilate((am < 0.5).astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (max(3, int(2 * u)) | 1,) * 2)) > 0)
        touch = np.bincount(lab_[edge & (lab_ > 0)], minlength=n) > 0
        okc &= ~touch
        okc[0] = False
        keepm = okc[lab_].astype(np.float32)
        keepm = cv2.dilate(keepm, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (max(3, int(1.5 * u)) | 1,) * 2))
    else:
        keepm = np.zeros(w.shape, np.float32)
    w = gblur(w * keepm, 0.8 * u) * am * np.clip(s, 0, 1)
    lab[..., 0] = L - np.minimum(d, 0) * w * 0.95
    lab[..., 1] = A + (a8 - a1) * w * 0.9
    b1, b8 = mblur(Bc, 1.2 * u, am), mblur(Bc, 8.0 * u, am)
    lab[..., 2] = Bc + (b8 - b1) * w * 0.8
    res = from_lab(lab)
    out = rgb.copy()
    out[y0:y1, x0:x1] = np.clip(res, 0, 1)
    return out


def _zone_masks(an):
    """Peau du visage et peau du corps, séparées."""
    skin = an.skin_retouch_mask()
    face = np.clip(an.mask('face_skin') * 1.3, 0, 1) * skin
    if an.faces:
        face = np.maximum(face, an.mask('face_area') * skin)
    body = np.clip(skin - face, 0, 1)
    return face, body


def light_protection(crop, mh, u):
    """Carte des LUMIÈRES DU DÉCOR à préserver sur la peau :
    reflets colorés (gélatines, réflecteurs, lumière jaune/bleue d'ambiance)
    et hautes lumières (brillance naturelle des pommettes, du nez, du front).
    1 = lumière à garder intacte, 0 = peau ordinaire."""
    lab = to_lab(gblur(crop, 1.5 * u))
    L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
    w = mh > 0.5
    if w.sum() < 50:
        return np.zeros(mh.shape, np.float32)
    hue = np.degrees(np.arctan2(b, a))
    chroma = np.hypot(a, b)
    hm = np.median(hue[w])
    cm = np.median(chroma[w])
    dh = np.abs((hue - hm + 180) % 360 - 180)
    colored = smoothstep(10, 22, dh) * smoothstep(cm * 0.6, cm * 0.9, chroma)
    Lb = mblur(L, 10 * u, mh)
    rel = (L - Lb) / (Lb + 5)
    highlight = smoothstep(0.10, 0.30, rel)
    r = np.maximum(colored, highlight).astype(np.float32)
    r = cv2.dilate(r, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (max(3, int(2 * u)) | 1,) * 2))
    return np.clip(gblur(r, 1.5 * u), 0, 1)


def freq_sep_low(rgb, an, params):
    """Séparation de fréquences « pro » (visage / corps), inspirée des outils
    de la retouche professionnelle (dodge & burn, lissage texturé, adoucissement) :
      grain fin  (< 0,8 u)   : conservé (puis réglé en pleine résolution)
      relief fin (0,8–3,5 u) : petites irrégularités lissées  -> « lissage texturé »
      marbrures  (3,5–10 u)  : tonalité et couleur unifiées   -> « dodge & burn »
      volumes    (> 10 u)    : jamais touchés (modelé du visage)
    Les lumières du décor (reflets colorés, hautes lumières) et les contours
    du visage sont protégés et EXCLUS des moyennes : rien ne « bave »."""
    zones = []
    face, body = _zone_masks(an)
    for z, m in (('visage', face), ('corps', body)):
        force = p(params, 'fs_' + z)
        bf = p(params, 'fs_' + z + '_bf', 50)
        if force > 0 and m.max() > 0.05:
            zones.append((m, force, bf))
    if not zones:
        return rgb
    u = an.unit
    out = rgb
    for m, force, bf in zones:
        out = in_region(out, m * (m > 0.05),
                        lambda crop, mc, force=force, bf=bf: _fs_fix(crop, mc, u, force, bf), pad=40 * u)
    return out


def _robust_scale(x, w, lo, hi, k):
    """Échelle « typique » d'une variation sur la peau (écart absolu médian),
    mesurée sur LA photo traitée : les seuils s'adaptent à chaque image
    (carnation, exposition, lumière dure ou douce, résolution)."""
    v = x[w]
    if v.size < 200:
        return 0.5 * (lo + hi)
    med = np.median(v)
    mad = 1.4826 * np.median(np.abs(v - med))
    return float(np.clip(k * mad, lo, hi))


def _fs_fix(crop, mc, u, force, bf):
    """Séparation de fréquences adaptative.

    Le point clé, valable pour toutes les photos : une MARBRURE (tache de
    teint, rougeur, zone grise) est un petit écart de lumière ou de couleur ;
    un VOLUME (narine, ombre du nez, sillon, clavicule, mâchoire) est un
    grand écart. Le seuil entre les deux est mesuré sur la photo elle-même
    (statistique robuste), donc la retouche unifie les marbrures sans
    jamais aplatir le modelé, quelle que soit la carnation ou l'éclairage."""
    eps = 0.02
    mh = (mc > 0.12).astype(np.float32)
    w = mc > 0.5
    lightp = light_protection(crop, mh, u)
    g1 = mblur(crop, 0.8 * u, mh)
    g4 = mblur(crop, 3.5 * u, mh)                      # décomposition (lumières incluses)
    g10 = mblur(crop, 10.0 * u, mh * (1 - lightp))      # teint visé SANS les lumières du décor
    fine = crop - g1
    mid = g1 - g4
    low = g4
    lum = lambda x: 0.3 * x[..., 0] + 0.6 * x[..., 1] + 0.1 * x[..., 2]
    L4, L10 = lum(g4), lum(g10)

    # contours du visage protégés (gradient relatif, multi-échelle)
    gy, gx = np.gradient(gblur(L4, 2.0 * u))
    rel = np.hypot(gx, gy) * u / (gblur(L4, 4 * u) + 0.03)
    t_e = _robust_scale(rel, w, 0.03, 0.09, 2.5)        # seuil de contour propre à la photo
    edge = np.clip(gblur(smoothstep(t_e, 2.2 * t_e, rel).astype(np.float32), 1.5 * u) * 1.5, 0, 1)
    keep_low = np.clip(1 - np.maximum(edge, lightp), 0, 1)
    keep_mid = np.clip(1 - np.maximum(edge, 0.6 * lightp), 0, 1)

    # ---- moyenne fréquence : « lissage texturé » --------------------------
    # petites irrégularités atténuées ; les lignes fortes (bord de narine,
    # pli de paupière, commissure) gardent leur dessin.
    mrel = lum(mid) / (L4 + eps)
    t_m = _robust_scale(mrel, w, 0.01, 0.30, 2.5)
    wm = 1.0 / (1.0 + (np.abs(gblur(mrel, 0.7 * u)) / t_m) ** 4)
    # au-delà de 60 % : peau « porcelaine » (style glamour), les petits
    # reliefs sont presque entièrement adoucis — le grain reste (bande fine)
    porc = float(np.clip((force - 0.45) / 0.55, 0, 1))
    wm = np.maximum(wm, 0.65 + 0.33 * porc)
    mid2 = mid * (1 - 0.97 * np.sqrt(force) * keep_mid * wm)[..., None]

    # ---- basse fréquence : « dodge & burn » --------------------------------
    d = (L10 - L4) / (L10 + eps)                        # écart relatif au teint voisin
    t_l = _robust_scale(d, w & (keep_low > 0.5), 0.02, 0.32, 1.9 + 1.0 * force + 1.0 * porc)
    wl = 1.0 / (1.0 + (np.abs(d) / t_l) ** 4)          # 1 = marbrure, 0 = volume (gardé)
    # asymétrique : on remonte les marbrures sombres plus que l'on n'éteint
    # les zones claires (la lumière qui tombe sur les pommettes, le front)
    asym = gblur(np.where(d > 0, 1.0, 0.45).astype(np.float32), 1.0 * u)
    a = min(1.0, 1.15 * force) * bf
    kl = gblur((wl * keep_low * asym).astype(np.float32), 1.0 * u) * a
    Lnew = L4 + (L10 - L4) * kl
    # couleur : rougeurs, zones grises ou jaunâtres ramenées vers le teint voisin,
    # sauf les couleurs franches (lèvres, maquillage, reflets colorés)
    c4 = g4 / (L4 + eps)[..., None]
    c10 = g10 / (L10 + eps)[..., None]
    dc = np.linalg.norm(c10 - c4, axis=2)
    t_c = _robust_scale(dc, w & (keep_low > 0.5), 0.02, 0.12, 2.5)
    wc = 1.0 / (1.0 + (dc / t_c) ** 4)
    kc = gblur((wc * keep_low).astype(np.float32), 1.0 * u) * a
    c2 = c4 + (c10 - c4) * kc[..., None]
    low2 = c2 * (Lnew + eps)[..., None]
    res = np.clip(low2 + mid2 + fine, 0, 1)
    # ---- grandes marbrures (10–25 u) : seulement en mode porcelaine, et
    # seulement les petits écarts (les volumes du visage restent)
    if porc > 0:
        L_r = lum(res)
        g10b = mblur(L_r, 10.0 * u, mh * (1 - lightp))
        g25 = mblur(L_r, 25.0 * u, mh * (1 - lightp))
        d2 = (g25 - g10b) / (g25 + eps)
        t2 = _robust_scale(d2, w & (keep_low > 0.5), 0.02, 0.2, 1.6)
        w2 = 1.0 / (1.0 + (np.abs(d2) / t2) ** 4) * keep_low
        w2 = gblur(w2.astype(np.float32), 2.0 * u) * 0.85 * porc * bf
        res = np.clip(res * (1 + (g25 - g10b) / (g10b + eps) * w2)[..., None], 0, 1)
    # ---- micro dodge & burn : les petites ombres/lumières sous les pores et
    # les marbrures fines remises au niveau de la peau voisine (comme un
    # retoucheur au pinceau 1-2 %), grain et volumes intacts
    from .dodgeburn import micro_db
    lab = to_lab(res)
    l = np.log(lab[..., 0] + 1.0)
    l2 = micro_db(l, mc * keep_mid, u, 0.75 * force)
    lab[..., 0] = np.clip(np.exp(l2) - 1.0, 0, 100)
    return np.clip(from_lab(lab), 0, 1)


def apply(rgb, an, params):
    u = an.unit
    mask = an.skin_retouch_mask()
    # Force séparée pour la peau du corps (réglage indépendant du visage)
    cf = p(params, 'corps_force', 100)
    if cf < 1.0:
        body = an.mask('body_skin') * (1 - an.mask('face_area'))
        mask = mask * (1 - (1 - cf) * np.clip(body * 1.2, 0, 1))
    if mask.max() < 0.05:
        an.warnings.append("Peau : aucune zone de peau détectée.")
        return rgb
    out = rgb

    # 1) Boutons, imperfections, taches, cicatrices --------------------------
    # (sur les grandes photos, fait plus tard en PLEINE résolution : voir remove_spots)
    if not getattr(an, 'defer_spots', False):
        fz, bz = _zone_masks(an)
        out = remove_spots(out, mask, u, params, zones=[fz, bz], protect=spot_protect(an))

    finition = str(params.get('finition', '') or '')
    lissage = p(params, 'lissage')
    pores = p(params, 'pores')
    rides = p(params, 'rides')
    teint = p(params, 'teint')
    brill = p(params, 'brillance')
    cernes = p(params, 'cernes')
    texture = p(params, 'texture', 60)

    if max(lissage, pores, rides, teint, brill) > 0 or finition in ('mat', 'satin', 'eclatant'):
        def retouch(crop, m):
            """Lissage « retoucheur » : séparation de fréquences sur la peau,
            avec protection des formes du visage.
              grain  (< 0.8 u)      : intact (vrai grain de peau)
              pores  (0.8 u – 2.5 u): atténués seulement par « Pores »
              marbrures (2.5 u – 10 u): adoucies par « Lissage » (max 60 %)
              volumes (> 10 u)      : jamais touchés (relief du visage)
            Les contours (narines, nez, lèvres, mâchoire, paupières) sont
            détectés et exclus : le lissage ne les floute jamais."""
            mh = (m > 0.12).astype(np.float32)
            f1 = mblur(crop, 0.8 * u, mh)
            f2 = mblur(crop, 2.5 * u, mh)
            f3 = mblur(crop, 10.0 * u, mh)
            fine = crop - f1
            pores_b = f1 - f2
            mid = f2 - f3
            low = f3
            # Carte de protection des formes : fort gradient relatif = contour du visage
            Lg = 0.3 * f1[..., 0] + 0.6 * f1[..., 1] + 0.1 * f1[..., 2]
            gy, gx = np.gradient(gblur(Lg, 0.8 * u))
            rel = np.hypot(gx, gy) * u / (gblur(Lg, 3 * u) + 0.03)
            edge = smoothstep(0.10, 0.30, rel)
            edge = np.clip(gblur(edge.astype(np.float32), 1.5 * u) * 1.5, 0, 1)
            protect = (1 - edge)[..., None]
            if lissage > 0:
                mid = mid * (1 - 0.6 * lissage * protect)
            if pores > 0:
                pores_b = pores_b * (1 - 0.5 * pores * protect)
            if rides > 0:
                face = an.mask('face_area')[tuple(slice(*s) for s in crop_slices)]
                mid = mid * (1 - 0.5 * rides * face * protect[..., 0])[..., None]
                pores_b = pores_b * (1 - 0.3 * rides * face * protect[..., 0])[..., None]
            # « Préserver la texture » : 50 = grain d'origine ; au-dessus, léger renfort
            fine = fine * (0.75 + 0.5 * texture)
            res = low + mid + pores_b + fine

            if teint > 0 or brill > 0 or finition in ('mat', 'satin', 'eclatant'):
                lab = to_lab(res)
                L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
                w = m > 0.5
                if w.sum() > 50:
                    am, bm = np.median(a[w]), np.median(b[w])
                    if teint > 0:  # uniformisation : rougeurs et marbrures ramenées vers le teint moyen
                        al, bl = mblur(a, 4 * u, mh), mblur(b, 4 * u, mh)
                        a = a + (am - al) * 0.5 * teint
                        b = b + (bm - bl) * 0.4 * teint
                        Ll, Lb = mblur(L, 4 * u, mh), mblur(L, 20 * u, mh)
                        L = L + (Lb - Ll) * 0.6 * teint
                    if finition in ('mat', 'satin', 'eclatant'):
                        # Finition : aspect de la surface de la peau dans les reflets
                        Lloc2 = mblur(L, 6 * u, mh)
                        hi = smoothstep(2, 12, L - Lloc2)
                        hi = gblur(hi.astype(np.float32), 1.0 * u)
                        if finition == 'mat':      # reflets fortement atténués
                            L = L - (L - Lloc2) * hi * 0.6
                        elif finition == 'satin':  # reflets adoucis (bords fondus), éclat conservé
                            Lsoft = mblur(L, 1.5 * u, mh)
                            L = L + (Lsoft - L) * hi * 0.6 - (L - Lloc2) * hi * 0.15
                        else:                      # éclatant : reflets légèrement renforcés
                            L = L + (L - Lloc2) * hi * 0.25
                    if brill > 0:  # brillances : hautes lumières peu saturées
                        Lloc = mblur(L, 8 * u, mh)
                        chroma = np.hypot(a - 0, b - 0)
                        cm = np.hypot(am, bm)
                        shine = smoothstep(3, 14, L - Lloc) * smoothstep(cm * 1.1, cm * 0.5, chroma)
                        shine = gblur(shine.astype(np.float32), 1.5 * u)
                        L = L - (L - Lloc) * shine * 0.85 * brill
                        a = a + (am - a) * shine * 0.35 * brill
                        b = b + (bm - b) * shine * 0.35 * brill
                    res = from_lab(np.stack([L, a, b], -1))
            return np.clip(res, 0, 1)

        # On travaille uniquement dans le cadre de la peau
        from .util import bbox_of, bump_mask
        bb = bbox_of(mask, pad=int(20 * u))
        if bb is not None:
            y0, y1, x0, x1 = bb
            crop_slices = ((y0, y1), (x0, x1))
            crop = out[y0:y1, x0:x1]
            res = retouch(crop, mask[y0:y1, x0:x1])
            out = out.copy()
            mc = mask[y0:y1, x0:x1]
            out[y0:y1, x0:x1] = blend(crop, res, mc * smoothstep(0.25, 0.6, mc))

    # Séparation de fréquences (basse fréquence) visage / corps -------------
    out = freq_sep_low(out, an, params)

    # Sculpter : renforcer les volumes naturels du visage -------------------
    out = sculpt(out, an, params)

    # Cernes et poches (zone sous les yeux) --------------------------------
    poches = p(params, 'poches')
    if (cernes > 0 or poches > 0) and an.faces:
        out = under_eyes(out, an, cernes, poches)
    return out


def under_eyes(rgb, an, cernes, poches):
    u = an.unit
    polys = []
    for f in an.faces:
        polys += an.under_eye_polys(f)
    zone = an.poly_mask(polys, sigma=2.5 * u) * np.clip(an.mask('skin') * 1.2, 0, 1)
    if zone.max() < 0.05:
        return rgb

    def fix(crop, m):
        lab = to_lab(crop)
        L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
        # Référence : la joue juste en dessous (la zone voisine, plus large)
        Lref = gblur(L, 14 * u)
        aref, bref = gblur(a, 14 * u), gblur(b, 14 * u)
        Llow = gblur(L, 2.5 * u)
        if cernes > 0:
            dark = np.clip(Lref - Llow, 0, None)
            L = L + dark * 0.9 * cernes
            a = a + (aref - gblur(a, 2.5 * u)) * 0.7 * cernes
            b = b + (bref - gblur(b, 2.5 * u)) * 0.7 * cernes
        if poches > 0:
            L = L + (Lref - Llow) * 0.6 * poches
            Lb = gblur(L, 1.0 * u)
            L = Lb + (L - Lb) * (1 - 0.3 * poches)
        return from_lab(np.stack([L, a, b], -1))

    return in_region(rgb, zone, fix, pad=30 * u)


def sculpt(rgb, an, params):
    """« Sculpter » (dodge & burn de mise en volume) : l'inverse de
    l'aplanissement. Les volumes qui existent déjà sur le visage sont
    légèrement creusés / éclairés :
      traits    : nez, orbites, bouche, pommettes (centre du visage)
      contours  : tempes, joues, mâchoire (bord du visage)
    Rien n'est inventé : on amplifie la lumière de la photo, ce qui garde
    un rendu naturel quel que soit l'éclairage."""
    s = p(params, 'sculpter')
    if s <= 0 or not an.faces:
        return rgb
    traits = p(params, 'sculpt_traits', 80)
    contours = p(params, 'sculpt_contours', 80)
    u = an.unit
    face = an.mask('face_skin')
    if face.max() < 0.3:
        return rgb
    from .util import bbox_of
    bb = bbox_of(face, pad=int(30 * u))
    if bb is None:
        return rgb
    y0, y1, x0, x1 = bb
    crop = rgb[y0:y1, x0:x1]
    fm = face[y0:y1, x0:x1]
    mh = (fm > 0.3).astype(np.float32)
    lab = to_lab(crop)
    L = lab[..., 0]
    l = np.log(L + 1.0)
    g4, g12, g30, g60 = (mblur(l, k_ * u, mh) for k_ in (4, 12, 30, 60))
    # poids centre / bord du visage (distance au bord du masque)
    dist = cv2.distanceTransform((fm > 0.4).astype(np.uint8), cv2.DIST_L2, 5)
    dn = dist / max(float(dist.max()), 1.0)
    centre = smoothstep(0.25, 0.6, dn)
    bord = (1 - centre) * smoothstep(0.02, 0.12, dn)
    band_t = g4 - g30            # volumes des traits
    band_c = g12 - g60           # grands volumes (tempes, joues, mâchoire)
    # on n'accentue pas les ombres déjà très profondes (narines, bouche)
    lim = lambda x, t: t * np.tanh(x / t)
    dl = lim(band_t, 0.25) * (0.55 * traits * s) * (0.4 + 0.6 * centre) \
        + lim(band_c, 0.3) * (0.7 * contours * s) * (0.3 + 0.7 * bord)
    feats = an.mask('features')[y0:y1, x0:x1]
    w = feather((fm > 0.4).astype(np.float32), 3 * u) * (1 - 0.8 * feats)
    l2 = l + dl * w
    lab[..., 0] = np.clip(np.exp(l2) - 1.0, 0, 100)
    res = from_lab(lab)
    out = rgb.copy()
    out[y0:y1, x0:x1] = np.clip(res, 0, 1)
    return out
