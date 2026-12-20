"""Outils communs du moteur Éclat Retouche.

Convention : les images sont des tableaux numpy float32 RGB dans [0, 1],
de forme (H, W, 3). Les masques sont float32 dans [0, 1], de forme (H, W).
"""
import cv2
import numpy as np


def clamp01(x):
    return np.clip(x, 0.0, 1.0, out=x if isinstance(x, np.ndarray) else None)


def _gb(img, sigma):
    return cv2.GaussianBlur(img, (0, 0), sigmaX=float(sigma), sigmaY=float(sigma),
                            borderType=cv2.BORDER_REFLECT)


def gblur(img, sigma):
    """Flou gaussien. Pour les grands rayons, calcul sur une image réduite
    (résultat visuellement identique, 10 à 100× plus rapide)."""
    if sigma <= 0.05:
        return img
    h, w = img.shape[:2]
    if sigma <= 6 or min(h, w) < 64:
        return _gb(img, sigma)
    f = min(sigma / 3.0, min(h, w) / 32.0)
    sw, sh = max(8, int(round(w / f))), max(8, int(round(h / f)))
    small = cv2.resize(img, (sw, sh), interpolation=cv2.INTER_AREA)
    fx = w / sw
    s2 = np.sqrt(max(sigma ** 2 - (0.5 * fx) ** 2, 0.25)) / fx
    small = _gb(small, s2)
    return cv2.resize(small, (w, h), interpolation=cv2.INTER_LINEAR)


def mblur(img, sigma, mask, eps=1e-3):
    """Flou « normalisé » limité à un masque : les couleurs extérieures
    (cheveux, fond) ne bavent pas sur la zone retouchée."""
    if sigma <= 0.05:
        return img
    m = mask.astype(np.float32, copy=False)
    den = gblur(m, sigma)
    # hors du masque (den ~ 0) on garde l'image d'origine plutôt qu'une valeur aberrante
    w = smoothstep(0.02, 0.15, den)
    dd = np.maximum(den, np.float32(eps))
    if img.ndim == 3:
        res = gblur(img * m[..., None], sigma)
        res /= dd[..., None]
        res -= img
        res *= w[..., None]
        res += img
        return res
    res = gblur(img * m, sigma)
    res /= dd
    res -= img
    res *= w
    res += img
    return res


def box(img, r):
    r = max(1, int(round(r)))
    return cv2.boxFilter(img, -1, (2 * r + 1, 2 * r + 1), borderType=cv2.BORDER_REFLECT)


def guided_filter(guide, src, r, eps):
    """Filtre guidé (He et al.) — lissage qui respecte les contours.
    guide : (H,W) niveaux de gris ; src : (H,W) ou (H,W,C)."""
    guide = guide.astype(np.float32)
    mean_I = box(guide, r)
    var_I = box(guide * guide, r) - mean_I * mean_I
    if src.ndim == 3:
        out = np.empty_like(src)
        for c in range(src.shape[2]):
            out[..., c] = guided_filter(guide, src[..., c], r, eps)
        return out
    mean_p = box(src, r)
    cov = box(guide * src, r) - mean_I * mean_p
    a = cov / (var_I + eps)
    b = mean_p - a * mean_I
    return box(a, r) * guide + box(b, r)


def to_lab(rgb):
    return cv2.cvtColor(rgb.astype(np.float32), cv2.COLOR_RGB2LAB)


def from_lab(lab):
    return np.clip(cv2.cvtColor(lab.astype(np.float32), cv2.COLOR_LAB2RGB), 0, 1)


def luminance(rgb):
    return (0.2126 * rgb[..., 0] + 0.7152 * rgb[..., 1] + 0.0722 * rgb[..., 2]).astype(np.float32)


def smoothstep(e0, e1, x):
    if not isinstance(x, np.ndarray):
        t = min(max((x - e0) / (e1 - e0 + 1e-8), 0.0), 1.0)
        return t * t * (3 - 2 * t)
    t = x - e0
    t *= 1.0 / (e1 - e0 + 1e-8)
    np.clip(t, 0, 1, out=t)
    r = t * t
    t *= -2.0
    t += 3.0
    r *= t
    return r


def feather(mask, sigma):
    return np.clip(gblur(mask.astype(np.float32), sigma), 0, 1)


def blend(base, top, mask):
    """Mélange top sur base selon un masque (H,W)."""
    if mask.ndim == 2 and base.ndim == 3:
        mask = mask[..., None]
    return base + (top - base) * mask


def srgb_to_linear(x):
    return np.where(x <= 0.04045, x / 12.92, ((x + 0.055) / 1.055) ** 2.4).astype(np.float32)


def linear_to_srgb(x):
    x = np.clip(x, 0, None)
    return np.where(x <= 0.0031308, x * 12.92, 1.055 * np.power(x, 1 / 2.4) - 0.055).astype(np.float32)


def bbox_of(mask, thr=0.02, pad=0, shape=None):
    ys, xs = np.where(mask > thr)
    if len(ys) == 0:
        return None
    h, w = shape if shape is not None else mask.shape[:2]
    y0, y1 = max(0, ys.min() - pad), min(h, ys.max() + 1 + pad)
    x0, x1 = max(0, xs.min() - pad), min(w, xs.max() + 1 + pad)
    return y0, y1, x0, x1


def in_region(img, mask, fn, pad):
    """Applique fn(crop_img, crop_mask) seulement sur la zone utile du masque
    (gain de mémoire et de vitesse sur les grandes images)."""
    bb = bbox_of(mask, pad=int(pad))
    if bb is None:
        return img
    y0, y1, x0, x1 = bb
    out = img.copy()
    crop = img[y0:y1, x0:x1]
    m = mask[y0:y1, x0:x1]
    res = fn(crop, m)
    out[y0:y1, x0:x1] = blend(crop, res, m)
    return out


def spot_mask(L, unit, strength, min_area, max_area, allowed, dark=True, bright=False, red=None,
              keep_moles=False, max_cover=0.025):
    """Détecte les VRAIES imperfections (boutons, taches, poussières).
    Une tache doit ressortir nettement par rapport au grain normal de la peau
    autour d'elle (score z), et la surface totale retouchée est plafonnée :
    le grain d'une peau foncée ou texturée n'est jamais pris pour des taches."""
    s = np.clip(strength, 0, 1)
    k = max(3, int(3 * unit)) | 1
    allowed = cv2.erode((allowed > 0.5).astype(np.uint8),
                        cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k))).astype(np.float32)
    if allowed.sum() < 50:
        return np.zeros(L.shape, np.uint8)
    ref = mblur(L, 3.0 * unit, allowed)
    diff = L - ref
    # écart-type ROBUSTE : les boutons eux-mêmes ne doivent pas gonfler la mesure du grain
    a = allowed > 0.5
    # écart typique du grain mesuré LOCALEMENT (et non sur toute la photo) :
    # sur un plan en pied, la peau lisse du corps ne doit pas faire prendre
    # le grain normal du visage pour des boutons (et inversement)
    ad = np.abs(diff)
    lmad = mblur(np.minimum(ad, float(np.percentile(ad[a], 98)) if a.any() else 1.0), 6.0 * unit, allowed)
    c = 1.7 * lmad + 0.3
    dc = np.clip(diff, -c, c)
    sd = np.sqrt(np.maximum(mblur(dc * dc, 4.0 * unit, allowed), 1e-4))
    z = diff / (sd + 0.3)
    zthr = 4.2 - 1.6 * s
    thr = 6.0 - 3.0 * s
    cand = np.zeros(L.shape, np.uint8)
    if dark:
        cand |= ((z < -zthr) & (diff < -thr)).astype(np.uint8)
    if bright:
        cand |= ((z > zthr * 1.15) & (diff > thr * 1.2)).astype(np.uint8)
    if red is not None:
        rd = red - mblur(red, 3.0 * unit, allowed)
        rc = 1.7 * mblur(np.abs(rd), 6.0 * unit, allowed) + 0.3
        rdc = np.clip(rd, -rc, rc)
        rsd = np.sqrt(np.maximum(mblur(rdc * rdc, 4.0 * unit, allowed), 1e-4))
        cand |= ((rd / (rsd + 0.3) > zthr) & (rd > 8.0 - 4.0 * s)).astype(np.uint8)
    cand &= (allowed > 0.5).astype(np.uint8)
    n, lab, stats, _ = cv2.connectedComponentsWithStats(cand, connectivity=8)
    keep = np.zeros(n, np.uint8)
    if n > 1:
        areas = stats[1:, cv2.CC_STAT_AREA]
        ww = stats[1:, cv2.CC_STAT_WIDTH]
        hh = stats[1:, cv2.CC_STAT_HEIGHT]
        elong = np.maximum(ww, hh) / np.maximum(1, np.minimum(ww, hh))
        fill = areas / np.maximum(ww * hh, 1)
        ok = (areas >= min_area) & (areas <= max_area) & (elong < 3.0) & (fill > 0.35)
        sums = np.bincount(lab.ravel(), weights=z.ravel(), minlength=n)[1:]
        strength_c = np.abs(sums / np.maximum(areas, 1))
        mdiff = np.bincount(lab.ravel(), weights=diff.ravel(), minlength=n)[1:] / np.maximum(areas, 1)
        # bijoux (piercing, strass) et reflets spéculaires : beaucoup trop
        # lumineux pour être un grain de milium -> jamais effacés
        ok &= ~(mdiff > max(22.0, thr * 4.0))
        # … ni l'ombre juste à côté d'un bijou (anneau de nez, boucle d'oreille)
        jewel = (diff > max(22.0, thr * 4.0)).astype(np.uint8)
        if jewel.any():
            kj = max(3, int(1.5 * unit)) | 1
            jewel = cv2.dilate(jewel, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (kj, kj)))
            near = np.bincount(lab.ravel(), weights=jewel.ravel().astype(np.float64), minlength=n)[1:]
            ok &= ~(near > 0)
        if keep_moles and ok.any():
            mole = (mdiff < -(thr * 2.2 + 4)) & (fill > 0.55) & (elong < 1.6) & (areas >= max(4, min_area * 2))
            ok &= ~mole
        # texture dense (barbe naissante, duvet, rousseurs) : seuls les points
        # qui ressortent nettement sont traités
        cy_ = (stats[1:, cv2.CC_STAT_TOP] + stats[1:, cv2.CC_STAT_HEIGHT] // 2).clip(0, L.shape[0] - 1)
        cx_ = (stats[1:, cv2.CC_STAT_LEFT] + stats[1:, cv2.CC_STAT_WIDTH] // 2).clip(0, L.shape[1] - 1)
        pts = np.zeros(L.shape, np.float32)
        np.add.at(pts, (cy_, cx_), 1.0)
        win = max(3, int(8 * unit)) | 1
        dens = cv2.boxFilter(pts, -1, (win, win), normalize=False)[cy_, cx_] - 1
        aw = cv2.boxFilter((allowed > 0.5).astype(np.float32), -1, (win, win), normalize=False)[cy_, cx_] / float(win * win)
        dens = dens / np.maximum(aw, 0.2)
        ok &= ~((dens >= 7) & (strength_c < zthr * 1.6))
        budget = max_cover * float(allowed.sum())
        idx = np.where(ok)[0]
        if len(idx) and areas[idx].sum() > budget:
            order = idx[np.argsort(-strength_c[idx])]
            cum = np.cumsum(areas[order])
            ok[:] = False
            ok[order[cum <= budget]] = True
        keep[1:] = ok.astype(np.uint8)
    spots = keep[lab]
    kd = max(1, int(round(0.6 * unit)))
    spots = cv2.dilate(spots, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * kd + 1, 2 * kd + 1)))
    return spots


def _disk(r):
    r = max(1, int(round(r)))
    return cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (2 * r + 1, 2 * r + 1))


def bump_mask(L, unit, strength, allowed, red=None, keep_moles=True, max_cover=0.04):
    """Petits boutons, grains de milium, papules, points rouges.

    Un bouton n'est pas « une zone plus sombre » : c'est un petit RELIEF.
    On le repère à sa forme (chapeau morphologique) et non à son contraste
    seul : un point clair rond plus petit qu'un grain (sommet éclairé du
    bouton), un point sombre rond (bouton foncé, cicatrice), ou une petite
    rougeur. Le seuil est relatif au relief normal de la peau autour, donc
    les pores et le grain ne sont jamais pris pour des boutons, quelle que
    soit la carnation."""
    s = float(np.clip(strength, 0, 1))
    a = (allowed > 0.5).astype(np.uint8)
    if a.sum() < 100:
        return np.zeros(L.shape, np.uint8)
    a = cv2.erode(a, _disk(1.0 * unit))
    af = a.astype(np.float32)
    Ls = gblur(L, 0.15 * unit)
    wt = Ls - cv2.morphologyEx(Ls, cv2.MORPH_OPEN, _disk(1.0 * unit))    # relief clair
    bt = cv2.morphologyEx(Ls, cv2.MORPH_CLOSE, _disk(1.8 * unit)) - Ls   # creux / bouton foncé
    rw = wt / (mblur(wt, 6 * unit, af) + 0.6)
    rb = bt / (mblur(bt, 6 * unit, af) + 0.6)
    thr = 4.6 - 2.2 * s
    # dans les grandes lumières (front, arête du nez, pommettes brillantes)
    # le grain brille naturellement : on y est plus exigeant
    broad = mblur(L, 4 * unit, af)
    v = broad[a > 0]
    hi = smoothstep(np.percentile(v, 85), np.percentile(v, 99), broad) if v.size else 0
    cand = ((rw > thr * (1 + 0.8 * hi)) & (wt > 2.2 - 1.0 * s)) \
        | ((rb > thr * 1.05) & (bt > 2.5 - 1.0 * s))
    if red is not None:
        rt = red - cv2.morphologyEx(gblur(red, 0.2 * unit), cv2.MORPH_OPEN, _disk(1.8 * unit))
        rr = rt / (mblur(rt, 6 * unit, af) + 0.4)
        cand |= (rr > thr + 0.6) & (rt > 2.5 - 1.0 * s)
    cand = (cand & (a > 0)).astype(np.uint8)
    n, lab, st, _ = cv2.connectedComponentsWithStats(cand, connectivity=8)
    if n <= 1:
        return np.zeros(L.shape, np.uint8)
    areas = st[1:, cv2.CC_STAT_AREA]
    ww, hh = st[1:, cv2.CC_STAT_WIDTH], st[1:, cv2.CC_STAT_HEIGHT]
    elong = np.maximum(ww, hh) / np.maximum(1, np.minimum(ww, hh))
    fill = areas / np.maximum(ww * hh, 1)
    ok = (areas >= max(3, int(0.2 * unit * unit))) & (areas <= int(10 * unit * unit)) \
        & (elong < 2.6) & (fill > 0.3)
    score = np.bincount(lab.ravel(), weights=np.maximum(rw, rb).ravel(), minlength=n)[1:] / np.maximum(areas, 1)
    diff = Ls - mblur(Ls, 3 * unit, af)
    mdiff = np.bincount(lab.ravel(), weights=diff.ravel(), minlength=n)[1:] / np.maximum(areas, 1)
    ok &= ~(mdiff > 22.0)                                  # bijoux, strass, reflets métalliques
    jewel = (diff > 22.0).astype(np.uint8)
    if jewel.any():
        jewel = cv2.dilate(jewel, _disk(1.5 * unit))
        near = np.bincount(lab.ravel(), weights=jewel.ravel().astype(np.float64), minlength=n)[1:]
        ok &= ~(near > 0)
    if keep_moles:                                         # grains de beauté : sombres, nets, ronds
        ok &= ~((mdiff < -12) & (fill > 0.5) & (elong < 1.7) & (areas >= unit * unit))
    # là où les candidats sont TRÈS nombreux et serrés (barbe naissante, duvet,
    # taches de rousseur, pores dilatés), ce n'est pas un bouton isolé mais la
    # texture de la peau : on n'y garde que les boutons qui ressortent nettement
    cy_ = (st[1:, cv2.CC_STAT_TOP] + st[1:, cv2.CC_STAT_HEIGHT] // 2).clip(0, L.shape[0] - 1)
    cx_ = (st[1:, cv2.CC_STAT_LEFT] + st[1:, cv2.CC_STAT_WIDTH] // 2).clip(0, L.shape[1] - 1)
    pts = np.zeros(L.shape, np.float32)
    np.add.at(pts, (cy_, cx_), 1.0)
    win = max(3, int(8 * unit)) | 1
    dens = cv2.boxFilter(pts, -1, (win, win), normalize=False)[cy_, cx_] - 1
    area_win = cv2.boxFilter(a.astype(np.float32), -1, (win, win), normalize=False)[cy_, cx_] / float(win * win)
    dens = dens / np.maximum(area_win, 0.2)
    crowded = dens >= 7
    # à forte puissance, l'acné en grappe est traitée (seul le grain très
    # faible des zones denses est épargné)
    ok &= ~(crowded & (score < thr * (1.6 - 0.5 * smoothstep(0.6, 1.0, s))))
    budget = max_cover * float(a.sum())
    idx = np.where(ok)[0]
    if len(idx) and areas[idx].sum() > budget:
        order = idx[np.argsort(-score[idx])]
        ok[:] = False
        ok[order[np.cumsum(areas[order]) <= budget]] = True
    keep = np.concatenate([[0], ok]).astype(np.uint8)
    spots = keep[lab]
    # on prend aussi l'ombre portée du relief (le bouton est un volume)
    return cv2.dilate(spots, _disk(0.6 * unit))


def inpaint_spots(rgb, spots, unit):
    """Correcteur localisé « façon pinceau correcteur » : la tache est remplie
    à partir de la peau voisine, puis le GRAIN de la peau voisine est reposé
    par-dessus -> aucune zone lisse ou « plate »."""
    if spots.max() == 0:
        return rgb
    bb = bbox_of(spots.astype(np.float32), pad=int(8 * unit) + 4)
    y0, y1, x0, x1 = bb
    crop = rgb[y0:y1, x0:x1]
    sm = spots[y0:y1, x0:x1]
    # base (teinte) rebouchée sans la texture, puis TOUTE la texture de la
    # peau voisine reposée (grain ET pores, jusqu'à ~2 unités) : la zone
    # corrigée garde le même piqué que la peau autour, aucun effet flou
    base_sig = 1.6 * unit
    low = gblur(crop, base_sig)
    filled = fill_holes(low, sm, unit)
    hf = crop - low
    tex = np.zeros_like(hf)
    todo = sm > 0
    # la texture est prise juste à côté de la tache (plusieurs directions,
    # puis plus loin pour les grandes taches), jamais sur une autre tache
    for k in (2.5, 4.0, 6.0, 9.0):
        sh = max(2, int(round(k * unit)))
        for dy, dx in ((sh, 0), (-sh, 0), (0, sh), (0, -sh), (sh, sh), (-sh, -sh), (sh, -sh), (-sh, sh)):
            if not todo.any():
                break
            cand = np.roll(hf, (dy, dx), axis=(0, 1))
            bad = np.roll(sm, (dy, dx), axis=(0, 1)) > 0
            use = todo & ~bad
            tex[use] = cand[use]
            todo &= ~use
        if not todo.any():
            break
    if todo.any():
        tex[todo] = gblur(hf, 0.5 * unit)[todo] * 0      # rien trouvé : pas de texture inventée
    healed = filled + tex
    m = feather(sm.astype(np.float32), 0.5 * unit)
    out = rgb.copy()
    out[y0:y1, x0:x1] = np.clip(crop + (healed - crop) * m[..., None], 0, 1)
    return out


def fill_holes(img, holes, unit):
    """Rebouchage rapide par convolution normalisée multi-échelle : chaque
    trou est rempli avec la moyenne pondérée de la peau (ou du tissu) qui
    l'entoure. Beaucoup plus rapide que cv2.inpaint sur les grandes images."""
    valid = (holes == 0).astype(np.float32)
    out = img.copy()
    remaining = holes > 0
    for sig in (1.0 * unit, 2.5 * unit, 6 * unit, 15 * unit):
        if not remaining.any():
            break
        den = gblur(valid, sig)
        num = gblur(img * valid[..., None], sig)
        est = num / np.maximum(den, 1e-6)[..., None]
        ok = remaining & (den > 0.08)
        out[ok] = est[ok]
        remaining &= ~ok
    if remaining.any():
        out[remaining] = img[remaining]
    return out


def hex_to_rgb(h, default=(0.5, 0.5, 0.5)):
    try:
        h = str(h).lstrip('#')
        if len(h) == 3:
            h = ''.join(c * 2 for c in h)
        return tuple(int(h[i:i + 2], 16) / 255.0 for i in (0, 2, 4))
    except Exception:
        return default


def recolor_lab(rgb, mask, target_rgb=None, hue_shift=0.0, sat=0.0, keep_light=0.85, full=False):
    """Change la couleur d'une zone en gardant ombres, plis et texture.
    full=True : renvoie TOUTE l'image recolorée (réglage mesuré sur la zone),
    pour un calque dont le masque est modifiable au pinceau."""
    lab = to_lab(rgb)
    L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
    if target_rgb is not None:
        tl = to_lab(np.array([[target_rgb]], np.float32))[0, 0]
        m = mask > 0.3
        if m.sum() < 10:
            if not full:
                return rgb
            m = np.ones(mask.shape, bool)
        Lm = float(np.median(L[m]))
        # Luminosité : on garde les variations, on rapproche la moyenne de la cible.
        L2 = L + (tl[0] - Lm) * (1 - keep_light)
        chroma_t = np.hypot(tl[1], tl[2])
        ang = np.arctan2(tl[2], tl[1])
        # Chroma proportionnelle à la luminosité locale (ombres moins saturées).
        rel = np.clip(L / max(Lm, 1.0), 0.3, 1.15)
        c2 = chroma_t * np.clip(0.55 + 0.45 * rel, 0.2, 1.3)
        a2 = c2 * np.cos(ang)
        b2 = c2 * np.sin(ang)
        new = np.stack([L2, a2.astype(np.float32), b2.astype(np.float32)], -1)
    else:
        c = np.hypot(a, b)
        h = np.arctan2(b, a) + np.deg2rad(hue_shift)
        c = c * (1.0 + sat)
        new = np.stack([L, (c * np.cos(h)).astype(np.float32), (c * np.sin(h)).astype(np.float32)], -1)
    if full:
        return np.clip(from_lab(new), 0, 1).astype(np.float32)
    return blend(rgb, from_lab(new), mask)


BLUR_KINDS = ('progressif', 'objectif', 'uniforme', 'mouvement', 'zoom', 'tiltshift')


def _bokeh_disk(r):
    r = max(1, int(round(r)))
    y, x = np.mgrid[-r:r + 1, -r:r + 1]
    k = np.clip(r + 0.5 - np.hypot(x, y), 0, 1).astype(np.float32)
    return k / k.sum()


def _line(r, angle_deg=0.0):
    r = max(1, int(round(r)))
    n = 2 * r + 1
    k = np.zeros((n, n), np.float32)
    k[r, :] = 1.0
    if angle_deg:
        M = cv2.getRotationMatrix2D((r, r), angle_deg, 1.0)
        k = cv2.warpAffine(k, M, (n, n), flags=cv2.INTER_LINEAR)
    return k / max(k.sum(), 1e-6)


def kernel_blur(img, mask, kind, radius, center=None):
    """Flou « normalisé » d'un type donné, limité à un masque (le sujet ne
    bave pas sur le décor). Calcul sur une copie réduite pour la vitesse.
      objectif  : flou d'objectif (disque) avec bokeh sur les points lumineux
      uniforme  : flou gaussien régulier
      mouvement : flou de mouvement horizontal (filé)
      zoom      : flou radial (effet zoom) centré sur le sujet
    Renvoie l'image floutée (H,W,3)."""
    h, w = img.shape[:2]
    m = mask.astype(np.float32)
    radius = float(max(1.0, radius))
    f = max(1.0, radius / 12.0)           # rayon de travail ~12 px sur la copie réduite
    sw, sh = max(8, int(round(w / f))), max(8, int(round(h / f)))
    rs = radius / f
    si = cv2.resize(img, (sw, sh), interpolation=cv2.INTER_AREA) if f > 1 else img.copy()
    sm = cv2.resize(m, (sw, sh), interpolation=cv2.INTER_AREA) if f > 1 else m.copy()
    if kind == 'objectif':
        # bokeh : les points lumineux s'étalent en disques (calcul en lumière « linéaire »)
        lin = np.power(np.clip(si, 0, 1), 3.0)
        k = _bokeh_disk(rs)
        num = cv2.filter2D(lin * sm[..., None], -1, k, borderType=cv2.BORDER_REFLECT)
        den = cv2.filter2D(sm, -1, k, borderType=cv2.BORDER_REFLECT)
        res = np.power(np.clip(num / np.maximum(den, 1e-4)[..., None], 0, 1), 1 / 3.0)
    elif kind == 'mouvement':
        k = _line(rs * 1.6)
        num = cv2.filter2D(si * sm[..., None], -1, k, borderType=cv2.BORDER_REFLECT)
        den = cv2.filter2D(sm, -1, k, borderType=cv2.BORDER_REFLECT)
        res = num / np.maximum(den, 1e-4)[..., None]
    elif kind == 'zoom':
        cy, cx = (center if center is not None else (h / 2.0, w / 2.0))
        cy, cx = cy / f, cx / f
        steps = 12
        amt = min(0.25, rs * 0.012 + 0.04)
        num = np.zeros_like(si)
        den = np.zeros(sm.shape, np.float32)
        for i in range(steps):
            s = 1.0 + amt * i / (steps - 1)
            M = np.float32([[s, 0, cx * (1 - s)], [0, s, cy * (1 - s)]])
            wi = cv2.warpAffine(si * sm[..., None], M, (sw, sh), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
            wm = cv2.warpAffine(sm, M, (sw, sh), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT)
            num += wi
            den += wm
        res = num / np.maximum(den, 1e-4)[..., None]
    else:  # uniforme
        num = gblur(si * sm[..., None], rs * 0.5)
        den = gblur(sm, rs * 0.5)
        res = num / np.maximum(den, 1e-4)[..., None]
    if f > 1:
        res = cv2.resize(res, (w, h), interpolation=cv2.INTER_CUBIC)
        den_full = cv2.resize(np.clip(den, 0, None), (w, h), interpolation=cv2.INTER_LINEAR)
    else:
        den_full = den
    # là où le masque est vide (au cœur du sujet), on garde l'image d'origine
    keep = smoothstep(0.02, 0.15, den_full)[..., None]
    return np.clip(res * keep + img * (1 - keep), 0, 1).astype(np.float32)
