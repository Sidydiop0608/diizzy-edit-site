"""Module E — Arrière-plan : détourage, remplacement, flou, fond studio,
nettoyage. La suppression d'objets/personnes passe par le remplissage
« Contenu pris en compte » de Photoshop (voir le plugin), à partir du
masque calculé ici."""
import cv2
import numpy as np

from .util import kernel_blur, gblur, mblur, guided_filter, luminance, to_lab, from_lab, blend, hex_to_rgb, recolor_lab, smoothstep
from .skin import p


def alpha_matte(rgb, an, contours=0.5):
    """Masque du sujet affiné sur les contours (cheveux)."""
    person = an.mask('person')
    guide = luminance(rgb)
    r = max(2, int((2 + 6 * contours) * an.unit))
    a = guided_filter(guide, person, r, 1e-4 + (1 - contours) * 1e-3)
    # durcit l'intérieur, garde la douceur des cheveux
    a = np.clip((a - 0.08) / 0.84, 0, 1)
    return a.astype(np.float32)


def decontaminate(rgb, alpha, u):
    """Supprime le liseré de couleur de l'ancien fond autour du sujet."""
    sig = max(2.0, 4 * u)
    a3 = alpha[..., None]
    fg_est = gblur(rgb * a3 ** 2, sig) / np.maximum(gblur(np.repeat(a3 ** 2, 3, -1), sig), 1e-3)
    edge = (alpha > 0.02) & (alpha < 0.97)
    w = np.where(edge, 1 - alpha, 0)[..., None]
    return np.clip(rgb * (1 - w) + fg_est * w, 0, 1)


def studio_backdrop(h, w, color, light=0.5):
    """Fond de studio : dégradé radial (spot derrière le sujet) + vignettage + grain léger."""
    base = np.array(color, np.float32)
    lab = to_lab(base[None, None, :])[0, 0]
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    cx, cy = w * 0.5, h * 0.42
    r = np.sqrt(((xx - cx) / (0.75 * w)) ** 2 + ((yy - cy) / (0.85 * h)) ** 2)
    shade = (1 - np.clip(r, 0, 1.3) ** 1.6 * 0.55)
    L = np.clip(lab[0] * (0.75 + 0.45 * light * shade + 0.25 * (shade - 0.6)), 0, 100)
    img = np.empty((h, w, 3), np.float32)
    img[..., 0] = L
    img[..., 1] = lab[1]
    img[..., 2] = lab[2]
    rgb = from_lab(img)
    rng = np.random.default_rng(7)
    rgb += (rng.standard_normal((h, w, 1)).astype(np.float32) * 0.006)
    return np.clip(rgb, 0, 1)


def apply(rgb, an, params):
    """Renvoie (rgb, alpha) — alpha est None si l'image reste opaque."""
    u = an.unit
    mode = params.get('mode', 'aucun')
    contours = p(params, 'contours', 50)
    nettoyage = p(params, 'nettoyage')
    out = rgb
    bgm = None

    def bg_mask():
        # masque du fond « net » : les zones de transition (cheveux, bords du
        # vêtement) ne sont pas modifiées, ce qui évite tout halo coloré.
        return smoothstep(0.35, 0.9, 1 - alpha_matte(rgb, an, contours)).astype(np.float32)

    if nettoyage > 0 or mode in ('recolorer',):
        bgm = bg_mask()

    if nettoyage > 0:
        # Fond uni nettoyé : taches, plis du fond papier, éléments parasites
        # de petite taille sont fondus dans la basse fréquence.
        hard = (bgm > 0.95).astype(np.float32)
        base = mblur(out, 25 * u, hard)          # flou limité au fond : pas de bavure du sujet
        flat = np.median(out[hard > 0.5], axis=0) if hard.sum() > 100 else base.mean((0, 1))
        base = base + (flat[None, None, :] - base) * 0.6 * nettoyage  # fond plus uniforme
        fine = out - gblur(out, 1.0)
        clean = base + fine * 0.4
        out = blend(out, np.clip(clean, 0, 1), np.clip(bgm, 0, 1) * nettoyage)

    unif = p(params, 'unifier_eclairage')
    if unif > 0:
        # éclairage du fond unifié : coins sombres, taches de lumière, dégradé
        # inégal du fond papier ramenés vers la lumière moyenne du fond
        if bgm is None:
            bgm = bg_mask()
        hard = (bgm > 0.95).astype(np.float32)
        if hard.sum() > 500:
            lab = to_lab(out)
            low = mblur(lab, 40 * u, hard)
            med = np.array([np.median(lab[..., i][hard > 0.5]) for i in range(3)], np.float32)
            corr = (med[None, None, :] - low) * np.array([1.0, 0.7, 0.7], np.float32) * unif
            out = blend(out, from_lab(lab + corr), np.clip(bgm, 0, 1))

    deband = str(params.get('anti_posterisation', False)).lower() in ('true', '1', 'oui')
    if deband:
        # postérisation (marches dans les dégradés du fond) : dégradé lissé,
        # grain fin d'origine conservé + micro-grain pour éviter de nouvelles marches
        if bgm is None:
            bgm = bg_mask()
        smooth = gblur(out, 3.0 * u)
        fine = out - gblur(out, 0.8)
        flat = 1 - smoothstep(0.004, 0.02, gblur(np.abs(out - smooth).max(axis=2), 2 * u))
        rng = np.random.default_rng(7)
        dither = (rng.standard_normal(out.shape[:2]).astype(np.float32) * 0.0015)[..., None]
        newb = np.clip(smooth + fine + dither, 0, 1)
        out = blend(out, newb, np.clip(bgm * flat, 0, 1))
        an.full_res_replace = getattr(an, 'full_res_replace', []) + [((bgm * flat * 0.9).astype(np.float32), 'deband')]

    if mode == 'recolorer':
        out = recolor_lab(out, bgm, target_rgb=hex_to_rgb(params.get('couleur', '#808080')), keep_light=0.6)
        return out, None

    cible = params.get('fond_cible')
    if cible:
        # Couleur de fond visée : on décale la couleur du fond existant vers la
        # cible (ombres, dégradés et texture conservés) — même rendu sur toute une série.
        if bgm is None:
            bgm = bg_mask()
        hard = bgm > 0.9
        if hard.sum() > 100:
            lab = to_lab(out)
            tl = to_lab(np.array([[hex_to_rgb(cible)]], np.float32))[0, 0]
            med = np.array([np.median(lab[..., i][hard]) for i in range(3)], np.float32)
            force = p(params, 'fond_cible_force', 100)
            lab = lab + ((tl - med) * force)[None, None, :]
            out = blend(out, from_lab(lab), np.clip(bgm, 0, 1))

    fl, fs_, ft = (float(params.get(k, 0) or 0) for k in ('fond_luminosite', 'fond_saturation', 'fond_teinte'))
    if fl or fs_ or ft:
        if bgm is None:
            bgm = bg_mask()
        lab = to_lab(out)
        L, a, bb = lab[..., 0], lab[..., 1], lab[..., 2]
        if fl:
            x = np.clip(L / 100, 0, 1)
            g = fl / 100.0
            L = (1 - (1 - x) ** (1 + 1.5 * g) if g > 0 else x ** (1 - 1.5 * g)) * 100
        c = np.hypot(a, bb) * (1 + fs_ / 100.0 * 1.5)
        h = np.arctan2(bb, a) + np.deg2rad(ft)
        new = np.stack([L, c * np.cos(h), c * np.sin(h)], -1).astype(np.float32)
        out = blend(out, from_lab(new), np.clip(bgm, 0, 1))

    if mode in ('aucun', None, ''):
        return out, None

    alpha = alpha_matte(rgb, an, contours)
    fg = decontaminate(out, alpha, u)
    h, w = rgb.shape[:2]
    if mode == 'transparent':
        return fg, alpha
    if mode == 'couleur':
        bg = np.empty_like(rgb)
        bg[:] = np.array(hex_to_rgb(params.get('couleur', '#ffffff')), np.float32)
    elif mode == 'studio':
        bg = studio_backdrop(h, w, hex_to_rgb(params.get('couleur', '#6b6f78')), p(params, 'eclairage', 60))
    elif mode == 'flou':
        amount = p(params, 'flou', 50)
        sig = max(1.0, amount * 0.02 * max(h, w))
        inv = (1 - alpha)[..., None]
        kind = str(params.get('flou_type') or 'uniforme')
        # flou « normalisé » : le sujet ne bave pas sur le fond
        small = 0.25 if sig > 8 else 1.0
        if kind in ('objectif', 'mouvement', 'zoom'):
            ys, xs = np.where(alpha > 0.5)
            ctr = (float(np.median(ys)), float(np.median(xs))) if len(ys) else None
            bg = kernel_blur(out, (1 - alpha).astype(np.float32), kind, 2.0 * sig, center=ctr)
        elif small < 1:
            sm = lambda x: cv2.resize(x, (max(1, int(w * small)), max(1, int(h * small))), interpolation=cv2.INTER_AREA)
            num = gblur(sm(out * inv), sig * small)
            den = gblur(sm(np.repeat(inv, 3, -1)), sig * small)
            bgs = num / np.maximum(den, 1e-3)
            bg = cv2.resize(bgs, (w, h), interpolation=cv2.INTER_CUBIC)
        else:
            bg = gblur(out * inv, sig) / np.maximum(gblur(np.repeat(inv, 3, -1), sig), 1e-3)
        bg = np.clip(bg, 0, 1)
    else:
        an.warnings.append(f"Arrière-plan : mode inconnu « {mode} ».")
        return out, None
    a3 = alpha[..., None]
    if mode == 'flou':   # en pleine définition, le fond flou remplace vraiment les détails
        an.full_res_replace = getattr(an, 'full_res_replace', []) + [((1 - alpha).astype(np.float32), 'flou')]
    return np.clip(fg * a3 + bg * (1 - a3), 0, 1), None


def people_mask(an):
    m = an.secondary_people()
    if m.max() == 0:
        an.warnings.append("Aucune autre personne détectée en arrière-plan.")
    return m
