"""Module C — Retouche des vêtements. Curseurs 0..100 (luminosité, teinte, saturation : -100..100)."""
import cv2
import numpy as np

from .util import (gblur, mblur, to_lab, from_lab, blend, feather, spot_mask, inpaint_spots,
                   in_region, hex_to_rgb, recolor_lab)
from .skin import p, _robust_scale


def defroisser(crop, m, u, force, profonds=0.0, couleur=0.6, fins=1.0, objets=True):
    """Défroissage « retoucheur » des vêtements : séparation de fréquences
    multi-échelle sur la clarté (L* du Lab, proche de la perception).

      trame du tissu (< 1 u)        : intacte (le tissu garde sa matière)
      plis fins / moyens / larges   : atténués, chaque bande avec un seuil
                                      mesuré sur la photo (écart robuste)
      volume du corps (> 45 u)      : gardé (le vêtement reste en 3D)
    La couleur (a, b) n'est pas « multipliée » : un tissu clair ne brûle pas
    et un tissu coloré ne devient pas fluo dans les ombres débouchées.
    Les coutures, bords, poches et plis très marqués (écarts forts) sont
    reconnus et protégés ; boutons, montre et bijoux sont exclus des
    moyennes pour ne laisser aucun halo.
    profonds : 0 = les plis marqués (aisselle, coude) sont gardés,
               1 = ils sont aussi aplatis."""
    mh = (m > 0.15).astype(np.float32)
    w = m > 0.5
    if w.sum() < 200:
        return crop
    lab = to_lab(crop)
    L, A, B = lab[..., 0], lab[..., 1], lab[..., 2]
    # objets clairs, petits et compacts à exclure des moyennes (boutons, bijoux)
    obj = ((L - mblur(L, 6 * u, mh)) > 25).astype(np.uint8)
    n, lab_, st, _ = cv2.connectedComponentsWithStats(obj, connectivity=8)
    if n > 1:   # un reflet de pli est long et fin : ce n'est pas un objet
        a_ = st[1:, cv2.CC_STAT_AREA]
        ww, hh = st[1:, cv2.CC_STAT_WIDTH], st[1:, cv2.CC_STAT_HEIGHT]
        keep = (a_ < (14 * u) ** 2) & (np.maximum(ww, hh) < 4 * np.maximum(1, np.minimum(ww, hh)))
        obj = np.concatenate([[0], keep]).astype(np.uint8)[lab_]
    if not objets:
        obj[:] = 0
    obj = cv2.dilate(obj, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (max(3, int(2 * u)) | 1,) * 2))
    me = mh * (1 - obj)
    protect_obj = feather(obj.astype(np.float32), 1.0 * u)
    sig = [1.0, 3.0, 8.0, 20.0, 45.0]
    g = [mblur(L, s_ * u, me) for s_ in sig]
    fine = L - g[0]
    # puissance : un curseur principal + froissures légères / grands plis
    f = 1 - (1 - force) ** 2                  # 50 donne déjà ~75 % d'effet
    amount = [0.9 * fins, 1.0 * fins, 1.0, 0.85]
    kprof = 2.5 + 10.0 * profonds            # seuil de protection (plis marqués)
    # tissus à MOTIF (dentelle, imprimé, broderie, jacquard) : le dessin est
    # un fort contraste fin répété partout -> reconnu et protégé
    from .util import smoothstep
    erel = gblur(np.abs(g[0] - g[1]), 4 * u) / (g[2] + 5.0)
    motif = gblur(smoothstep(0.04, 0.08, erel).astype(np.float32), 6 * u)
    L2 = g[-1] + fine
    for i in range(4):
        b = g[i] - g[i + 1]
        bs = gblur(np.abs(b), sig[i] * u * 0.5)
        t = _robust_scale(b, w & (obj == 0), 0.3, 60.0, kprof)
        wr = 1.0 / (1.0 + (bs / t) ** 2)       # 1 = pli, 0 = couture / bord / pli très marqué
        if i >= 2:                             # rides profondes : protection levée progressivement
            wr = wr + (1 - wr) * profonds * 0.8 * (1 - motif)
        keep_motif = 1 - motif * (0.85 if i < 3 else 0.5)
        L2 = L2 + b * (1 - np.clip(amount[i] * f * wr * keep_motif, 0, 1) * (1 - protect_obj))
    # même clarté moyenne qu'avant (le vêtement ne s'éclaircit ni ne s'assombrit)
    L2 = L2 + (mblur(L, 45 * u, me) - mblur(L2, 45 * u, me))
    # tissus clairs : jamais « brûlés » (les hautes lumières restent nuancées)
    top = np.maximum(L, 97.0)
    L2 = np.where(L2 > 90, 90 + (top - 90) * np.tanh((L2 - 90) / np.maximum(top - 90, 1e-3)), L2)
    L2 = np.clip(L2, 0, 100)
    # une ombre débouchée prend la couleur du tissu éclairé voisin
    # (sinon un bleu clair vire au violet, un vert au fluo)
    kL = np.clip(np.abs(L2 - L) / 12.0, 0, 1) * (1 - protect_obj)
    if kL.max() > 0.02:
        lit = np.clip(mblur(L, 20 * u, me) + 4, 0, 100)
        Al, Bl = mblur(A * (L >= lit - 8), 20 * u, me), mblur(B * (L >= lit - 8), 20 * u, me)
        nl = np.maximum(mblur((L >= lit - 8).astype(np.float32), 20 * u, me), 1e-3)
        Al, Bl = Al / nl, Bl / nl
        ok = (mblur((L >= lit - 8).astype(np.float32), 20 * u, me) > 0.05).astype(np.float32)
        A = A + (Al - A) * kL * 0.6 * ok
        B = B + (Bl - B) * kL * 0.6 * ok
    if couleur > 0:
        # teinte du tissu unifiée (les plis changent souvent la couleur)
        As, Bs = mblur(A, 8 * u, me), mblur(B, 8 * u, me)
        Af, Bf = mblur(A, 1.0 * u, me), mblur(B, 1.0 * u, me)
        dc = np.hypot(Af - As, Bf - Bs)
        tc = _robust_scale(dc, w & (obj == 0), 0.3, 20.0, 3.0)
        wc = (1.0 / (1.0 + (gblur(dc, 2 * u) / tc) ** 2)) * (1 - protect_obj)
        k = couleur * force * wc
        A = A + (As - Af) * k
        B = B + (Bs - Bf) * k
    out = from_lab(np.stack([L2, A, B], -1))
    return np.clip(out, 0, 1)


def lisser_bords(rgb, an, raw, u, force):
    """« Lissage des bords des vêtements » : la silhouette du vêtement contre
    le FOND est régularisée (fils qui dépassent, petites bosses, bords
    irréguliers). Seule la frontière vêtement / fond est retouchée ; la
    peau, les cheveux et les accessoires ne sont pas touchés."""
    bg = an.mask('background')
    cl = (raw > 0.5).astype(np.float32)
    r = (1.5 + 6.0 * force) * u
    smooth = (gblur(cl, r) > 0.5).astype(np.float32)
    near_bg = cv2.dilate((bg > 0.5).astype(np.uint8),
                         cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (int(2 * r) | 1,) * 2)) > 0
    others = np.clip(an.mask('skin') + an.mask('hair') + an.mask('others'), 0, 1) > 0.4
    others = cv2.dilate(others.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (int(r) | 1,) * 2)) > 0
    cut = (cl > 0.5) & (smooth < 0.5) & near_bg & ~others        # bosses / fils -> fond
    add = (cl < 0.5) & (smooth > 0.5) & (bg > 0.5) & ~others      # creux -> tissu
    if not cut.any() and not add.any():
        return rgb
    from .util import fill_holes, bbox_of
    out = rgb.copy()
    for sel, src in ((cut, (bg > 0.6) & ~cut), (add, (cl > 0.6) & ~add)):
        if not sel.any():
            continue
        bb = bbox_of(sel.astype(np.float32), pad=int(6 * r) + 4)
        y0, y1, x0, x1 = bb
        sub = out[y0:y1, x0:x1]
        holes = (~src[y0:y1, x0:x1]).astype(np.uint8)
        filled = fill_holes(sub, holes, u)
        m = feather(sel[y0:y1, x0:x1].astype(np.float32), 0.7 * u)
        out[y0:y1, x0:x1] = sub + (filled - sub) * m[..., None]
    return out


def color_region(an):
    """Zone des vêtements (masque doux 0..1) utilisée pour le changement de couleur."""
    u = an.unit
    raw = an.mask('clothes')
    if raw.max() < 0.05:
        return raw * 0
    k = max(3, int(0.8 * u)) | 1
    inner = cv2.erode((raw > 0.5).astype(np.float32), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
    return feather(inner, 0.8 * u) * np.clip(raw * 1.3, 0, 1)


def apply(rgb, an, params):
    u = an.unit
    raw = an.mask('clothes')
    if raw.max() < 0.05:
        an.warnings.append("Vêtements : aucun vêtement détecté.")
        return rgb
    mask = color_region(an)
    objets = str(params.get('protection_objets', True)).lower() not in ('false', '0', 'non', '')
    out = rgb

    pous, taches = p(params, 'poussieres'), p(params, 'taches')
    if pous > 0 or taches > 0:
        lab = to_lab(out)
        spots = np.zeros(mask.shape, np.uint8)
        if pous > 0:  # poussières et peluches : petites, claires ou sombres
            spots |= spot_mask(lab[..., 0], u, pous, 1, int(25 * u * u), (mask > 0.6).astype(np.float32),
                               dark=True, bright=True)
        if taches > 0:
            spots |= spot_mask(lab[..., 0], 3 * u, taches, int(6 * u * u), int(400 * u * u),
                               (mask > 0.6).astype(np.float32), dark=True, bright=True)
        out = inpaint_spots(out, spots, u)

    plis, texture = p(params, 'plis'), p(params, 'texture')
    corr = p(params, 'correction_couleur')
    lum = p(params, 'luminosite')
    if plis > 0:
        prof = p(params, 'plis_profonds', 100)
        fins = p(params, 'plis_fins', 100)
        out = in_region(out, mask, lambda c, m: defroisser(c, m, u, plis, prof, fins=fins, objets=objets),
                        pad=50 * u)
    bords = p(params, 'bords')
    if bords > 0:
        out = lisser_bords(out, an, raw, u, bords)
    if max(texture, corr, abs(lum)) > 0:
        def fix(crop, m):
            lab = to_lab(crop)
            L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
            if texture > 0:
                L = L + (L - gblur(L, 1.2 * u)) * 1.3 * texture
            if corr > 0:
                w = m > 0.5
                if w.sum() > 50:
                    neutral = w & (np.hypot(a, b) < 18)
                    sel = neutral if neutral.sum() > 200 else w
                    a = a - np.median(a[sel]) * 0.8 * corr * (neutral.sum() > 200)
                    b = b - np.median(b[sel]) * 0.8 * corr * (neutral.sum() > 200)
                    # Couleurs plus fidèles : légère vibrance
                    a, b = a * (1 + 0.12 * corr), b * (1 + 0.12 * corr)
            if lum != 0:
                L = L + lum * 18 * (1 - np.abs(L - 50) / 70)
            return from_lab(np.stack([L, a, b], -1))
        out = in_region(out, mask, fix, pad=25 * u)

    target = params.get('couleur_cible')
    hue = float(params.get('teinte', 0) or 0)
    sat = float(params.get('saturation', 0) or 0) / 100.0
    if target:
        out = recolor_lab(out, mask, target_rgb=hex_to_rgb(target))
    elif hue != 0 or sat != 0:
        out = recolor_lab(out, mask, hue_shift=hue, sat=sat)
    return out
