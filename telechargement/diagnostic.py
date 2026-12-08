"""Diagnostic automatique d'une photo à son ouverture dans Photoshop.

Le moteur regarde l'image et rend un bilan pour CHACUN des 10 modules du
plugin (Peau, Dodge & Burn, Visage, Vêtements, Cheveux, Arrière-plan,
Couleurs, Hors studio, Mains & détails, Rendu pro) :
  - ce qu'il a remarqué ;
  - une piste pour le corriger.
Il ne retouche rien et ne règle aucun curseur : le photographe décide.
Tout est calculé sur une copie réduite (1 à 3 secondes).
"""
import cv2
import numpy as np

from .analysis import (Analysis, RIGHT_IRIS_C, LEFT_IRIS_C, RIGHT_EYE, LEFT_EYE,
                       LIPS_OUTER, LIPS_INNER, FACE_OVAL)
from .util import gblur, to_lab, luminance, spot_mask, mblur

DIAG_SIZE = 1200

MODULES = [
    ('peau', 'Peau'), ('dodgeburn', 'Dodge & Burn'), ('visage', 'Visage'),
    ('vetements', 'Vêtements'), ('cheveux', 'Cheveux'), ('fond', 'Arrière-plan'),
    ('couleur', 'Couleurs'), ('exterieur', 'Hors studio'), ('details', 'Mains & détails'),
    ('rendu', 'Rendu pro'),
]


def _lvl(x, a, b):
    """0 = rien, 1 = léger, 2 = marqué, 3 = fort (seuils a < b)."""
    if x < a:
        return 0
    if x < (a + b) / 2:
        return 1
    if x < b:
        return 2
    return 3


def _mean(v, m):
    s = float(m.sum())
    return float((v * m).sum() / s) if s > 1e-6 else 0.0


def _std(v, m):
    return float(np.sqrt(max(0.0, _mean(v * v, m) - _mean(v, m) ** 2)))


# Version courte de chaque constat : l'action essentielle, en quelques mots.
_ACTIONS = [
    ('imperfections (', 'Peau', 'retirer les imperfections'),
    ('brillan', 'Peau', 'atténuer les brillances'),
    ('Teint', 'Peau', 'unifier le teint'),
    ('Cernes', 'Peau', 'éclaircir les cernes'),
    ('Rougeurs', 'Peau', 'neutraliser les rougeurs'),
    ('Visage nettement', 'Peau', 'harmoniser visage et corps'),
    ('peu modelé', 'Dodge & Burn', 'redonner du volume au visage'),
    ('Fort contraste de lumière', 'Dodge & Burn', 'adoucir les ombres dures'),
    ('Petites ombres', 'Dodge & Burn', 'unifier la peau (micro D&B)'),
    ('Blanc des yeux', 'Visage', 'nettoyer le blanc des yeux'),
    ('Yeux peut-être', 'Visage', 'accentuer les yeux'),
    ('Dents', 'Visage', 'blanchir les dents avec mesure'),
    ('Lèvres', 'Visage', 'adoucir les lèvres'),
    ('Plis visibles', 'Vêtements', 'repasser les plis'),
    ('tenue très saturée', 'Vêtements', 'baisser la saturation de la tenue'),
    ('Mèches', 'Cheveux', 'nettoyer les mèches rebelles'),
    ('Reflets brillants sur les cheveux', 'Cheveux', 'atténuer les reflets'),
    ('Cheveux un peu flous', 'Cheveux', 'définir la texture'),
    ('Fond studio', 'Arrière-plan', 'nettoyer le fond'),
    ('Coins du fond', 'Arrière-plan', 'unifier l’éclairage du fond'),
    ('Décor chargé', 'Arrière-plan', 'adoucir le décor'),
    ('personnes apparaissent', 'Arrière-plan', 'retirer les passants'),
    ('sous-exposé', 'Couleurs', 'éclaircir le visage'),
    ('surexposé', 'Couleurs', 'récupérer les hautes lumières'),
    ('Image sombre', 'Couleurs', 'corriger l’exposition'),
    ('brûlées', 'Couleurs', 'récupérer les zones brûlées'),
    ('Ombres bouchées', 'Couleurs', 'déboucher les ombres'),
    ('Dominante', 'Couleurs', 'corriger la balance des blancs'),
    ('terne', 'Couleurs', 'ajouter du contraste'),
    ('Peau trop saturée', 'Couleurs', 'calmer les tons chair'),
    ('grise ou délavée', 'Couleurs', 'réchauffer les tons chair'),
    ('Contre-jour', 'Hors studio', 'déboucher le sujet'),
    ('Lumière différente', 'Hors studio', 'équilibrer sujet et décor'),
    ('Ciel présent', 'Hors studio', 'raviver le ciel'),
    ('Reflet vert', 'Hors studio', 'neutraliser le vert sur la peau'),
    ('Voile', 'Hors studio', 'retirer le voile'),
    ('bruit numérique', 'Mains & détails', 'réduire le bruit'),
    ('mains, bras', 'Mains & détails', 'nettoyer mains et bras'),
    ('veines', 'Mains & détails', 'atténuer les veines'),
    ('molle', 'Mains & détails', 'accentuer la netteté'),
    ('peu détaché', 'Rendu pro', 'détacher le sujet du fond'),
    ('Noirs délavés', 'Rendu pro', 'poser des noirs francs'),
    ('un peu plat', 'Rendu pro', 'ajouter du relief au sujet'),
]
# à niveau égal, ce qui se voit le plus dans un portrait passe en premier
_PRIO = ['peau', 'couleur', 'visage', 'dodgeburn', 'fond', 'exterieur', 'rendu', 'vetements', 'cheveux', 'details']


def _action(texte):
    # la clé la plus longue gagne (« Peau trop saturée (teint…) » avant « Teint »)
    best = None
    for cle_, _lab, act in _ACTIONS:
        if cle_.lower() in texte.lower() and (best is None or len(cle_) > len(best[0])):
            best = (cle_, act)
    return best[1] if best else texte


def diagnose(rgb):
    h, w = rgb.shape[:2]
    k = min(1.0, DIAG_SIZE / max(h, w))
    if k < 1:
        rgb = cv2.resize(rgb, (int(w * k), int(h * k)), interpolation=cv2.INTER_AREA)
    rgb = np.clip(rgb.astype(np.float32), 0, 1)
    H, W = rgb.shape[:2]
    an = Analysis(rgb)
    faces = an.faces
    nf = len(faces)
    u = an.unit
    L = luminance(rgb)
    lab = to_lab(rgb)
    labL, la, lb = lab[..., 0], lab[..., 1], lab[..., 2]
    chroma = np.hypot(la, lb)
    hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)  # H 0..360, S 0..1, V 0..1

    bg = an.mask('background')
    person = 1 - bg
    face_skin = an.mask('face_skin')
    body_skin = an.mask('body_skin')
    hair = an.mask('hair')
    clothes = an.mask('clothes')
    person_frac = float(person.mean())
    bgm = (bg > 0.6).astype(np.float32)
    pm = (person > 0.6).astype(np.float32)

    notes = {m: [] for m, _ in MODULES}
    na = {}           # module non concerné par cette photo -> raison
    mes = {}          # mesures brutes (réglage des seuils)
    conseils = []

    def note(mod, texte, niveau, piste):
        notes[mod].append({'texte': texte, 'niveau': int(niveau), 'conseil': piste})

    # ================================================================ type de photo
    face_ratio = 0.0
    if nf:
        big = max(faces, key=lambda f: np.ptp(f[:, 1]))
        face_ratio = float(np.ptp(big[:, 1]) / H)
    if nf == 0:
        genre = 'Personne (visage non détecté : de dos, de profil ou trop petit)' if person_frac > 0.12 else 'Photo sans personne'
    elif nf >= 3:
        genre = 'Photo de groupe (%d personnes)' % nf
    elif nf == 2:
        genre = 'Portrait à deux (couple, duo)'
    elif face_ratio > 0.34:
        genre = 'Portrait beauté (gros plan visage)'
    elif face_ratio > 0.14:
        genre = 'Portrait buste'
    else:
        genre = 'Plan en pied / mode'
    cle = ('vide' if nf == 0 and person_frac <= 0.12 else 'silhouette' if nf == 0 else
           'groupe' if nf >= 3 else 'duo' if nf == 2 else
           'beaute' if face_ratio > 0.34 else 'buste' if face_ratio > 0.14 else 'pied')

    # ================================================================ lieu
    bg_frac = float(bgm.mean())
    lieu, lieu_cle = 'lieu non déterminé', 'inconnu'
    bg_std = bg_edges = green = sky = 0.0
    if bg_frac > 0.05:
        g8 = (L * 255).astype(np.uint8)
        edges = cv2.Canny(cv2.GaussianBlur(g8, (0, 0), 1.2), 40, 110).astype(np.float32) / 255
        er = cv2.erode(bgm, np.ones((9, 9), np.uint8))
        bg_edges = _mean(edges, er) if er.sum() > 50 else _mean(edges, bgm)
        bg_std = _std(L, bgm)
        hue, sat, val = hsv[..., 0], hsv[..., 1], hsv[..., 2]
        green = _mean(((hue > 65) & (hue < 165) & (sat > 0.22) & (val > 0.12)).astype(np.float32), bgm)
        top = np.zeros_like(bgm)
        top[:H // 2] = 1
        sky = _mean(((hue > 195) & (hue < 232) & (sat > 0.12) & (val > 0.55)).astype(np.float32), bgm * top)
        if bg_edges < 0.02 or (bg_edges < 0.035 and bg_std < 0.11):
            lieu, lieu_cle = 'en studio (fond uni)', 'studio'
        elif green > 0.12 or sky > 0.15 or (bg_edges > 0.06 and _mean(L, bgm) > 0.45):
            lieu, lieu_cle = 'en extérieur', 'exterieur'
        else:
            lieu, lieu_cle = 'en intérieur / décor', 'interieur'
    mes['bg'] = (bg_std, bg_edges)

    if cle == 'beaute':
        conseils.append('Gros plan : chaque détail de peau se voit. Lissez peu pour garder le grain.')
    elif cle == 'pied':
        conseils.append('Plan en pied : la tenue occupe une grande place, soignez-la autant que la peau.')
    elif cle == 'groupe':
        conseils.append('Photo de groupe : gardez une retouche douce et identique pour tout le monde.')
    elif cle == 'vide':
        conseils.append('Aucune personne détectée : seules les couleurs, la lumière et le décor comptent ici.')
    elif cle == 'silhouette':
        conseils.append('Visage non détecté : le bilan de la peau et du visage est limité.')

    # ================================================================ PEAU
    fm = (face_skin > 0.55).astype(np.float32) * (1 - an.mask('features'))
    fmb = (fm > 0.5).astype(np.float32)
    lum_face = None
    if nf and fmb.sum() > 400:
        lum_face = float(np.median(L[fmb > 0.5]))
        sp = spot_mask(labL, u, 0.5, max(2, int(0.3 * u * u)), int(25 * u * u), fmb, max_cover=0.3)
        n_sp = cv2.connectedComponentsWithStats(sp.astype(np.uint8))[0] - 1
        dens = float(n_sp) / max(float(fmb.sum()) / (u * u * 1000.0), 1e-3)
        mes['dens'] = dens
        lv = _lvl(dens, 0.5, 1.4)
        if lv:
            note('peau', ['', 'Quelques petites imperfections (%d repérées).',
                          'Imperfections bien visibles (%d repérées : boutons, petites marques).',
                          'Nombreuses imperfections (%d repérées).'][lv] % n_sp, lv,
                 'Traitez les boutons un par un et gardez les grains de beauté : c’est ce qui garde la peau vraie.')
        medL = float(np.median(labL[fmb > 0.5]))
        medc = float(np.median(chroma[fmb > 0.5]))
        shine = float((((labL > medL + 22) & (chroma < medc * 0.75)) * fmb).sum() / max(fmb.sum(), 1))
        mes['shine'] = shine
        lv = _lvl(shine, 0.03, 0.09)
        if lv:
            note('peau', ['', 'Légères brillances (front, nez).', 'Brillances marquées sur le visage.',
                          'Peau très brillante (sueur, flash).'][lv], lv,
                 'Atténuez les reflets sans les supprimer : un peu de brillance garde le relief du visage.')
        blotch = 0.0
        for c in (1, 2):
            band = mblur(lab[..., c], 1.5 * u, fmb) - mblur(lab[..., c], 8 * u, fmb)
            blotch += float(np.sqrt(((band ** 2) * fmb).sum() / max(fmb.sum(), 1)))
        mes['blotch'] = blotch
        lv = _lvl(blotch, 7.5, 11.0)
        if lv:
            note('peau', ['', 'Teint légèrement inégal.', 'Teint inégal (zones rouges ou plus foncées).',
                          'Teint très irrégulier.'][lv], lv,
                 'Unifiez la couleur de la peau à grande échelle, sans toucher au grain.')
        ue = an.poly_mask([p for f in faces for p in an.under_eye_polys(f)])
        if ue.sum() > 30:
            d = (lum_face - float(np.median(L[ue > 0.5]))) / max(lum_face, 0.05)
            mes['cernes'] = d
            lv = _lvl(d, 0.06, 0.16)
            if lv:
                note('peau', ['', 'Cernes légers.', 'Cernes visibles sous les yeux.', 'Cernes marqués.'][lv], lv,
                     'Éclaircissez le creux sous les yeux en douceur ; des cernes effacés à 100 % paraissent faux.')
        bsk = (body_skin > 0.5).astype(np.float32)
        if bsk.sum() > 400:
            red = _mean(la, fmb) - _mean(la, bsk)
            mes['rougeur'] = red
            if red > 6:
                note('peau', 'Rougeurs sur le visage (plus rouge que le reste du corps).', 2 if red > 10 else 1,
                     'Neutralisez les rougeurs localement plutôt que de désaturer toute la peau.')
            dl = _mean(L, fmb) - _mean(L, bsk)
            if abs(dl) > 0.12:
                note('peau', 'Visage %s que la peau du corps.' % ('nettement plus clair' if dl > 0 else 'nettement plus foncé'), 1,
                     'Harmonisez la luminosité du visage et du corps pour éviter l’effet « masque ».')
    elif nf == 0:
        na['peau'] = 'aucun visage détecté'

    # ================================================================ DODGE & BURN (volumes)
    if nf and lum_face is not None:
        fo = an.poly_mask([f[FACE_OVAL] for f in faces]) * (1 - an.mask('features'))
        fo = (fo > 0.5).astype(np.float32) * (face_skin > 0.4)
        if fo.sum() > 400:
            Ls = gblur(L, 4 * u)
            vals = Ls[fo > 0.5]
            vol = float((np.percentile(vals, 95) - np.percentile(vals, 5)) / max(np.median(vals), 0.05))
            mes['volume'] = vol
            if vol < 0.28:
                note('dodgeburn', 'Visage peu modelé : lumière plate, peu de relief.', 2 if vol < 0.18 else 1,
                     'Donnez du volume : lumière sur le nez, le front et le haut des pommettes, ombre aux tempes et sous la mâchoire.')
            elif vol > 1.55:
                note('dodgeburn', 'Fort contraste de lumière sur le visage (ombres très marquées).', 1,
                     'Adoucissez les ombres les plus dures du visage plutôt que d’éclaircir tout le visage.')
            micro = gblur(L, 1.2 * u) - gblur(L, 5 * u)
            mic = _std(micro, fo) / max(lum_face, 0.05)
            mes['micro'] = mic
            if mic > 0.19:
                note('dodgeburn', 'Petites ombres et zones irrégulières sur la peau.', 2 if mic > 0.26 else 1,
                     'Un micro Dodge & Burn (pinceau doux, faible opacité) unifie la peau sans la lisser.')
    elif nf == 0:
        na['dodgeburn'] = 'aucun visage détecté'

    # ================================================================ VISAGE (yeux, dents, lèvres)
    if nf:
        iods = [np.linalg.norm(f[RIGHT_IRIS_C] - f[LEFT_IRIS_C]) for f in faces]
        if max(iods) < 25:
            na['visage'] = 'visages trop petits dans l’image pour juger les yeux et les dents'
        else:
            eyes = an.poly_mask([p for f in faces for p in (f[RIGHT_EYE], f[LEFT_EYE])])
            iris = np.zeros((H, W), np.float32)
            for f in faces:
                for c, r in an.iris_circles(f):
                    cv2.circle(iris, (int(c[0]), int(c[1])), int(r * 1.1) + 1, 1.0, -1)
            sclera = (eyes > 0.5).astype(np.float32) * (1 - iris) * (L > 0.25)
            if sclera.sum() > 40:
                sa = _mean(la, sclera)
                mes['sclera_a'] = sa
                if sa > 15:
                    note('visage', 'Blanc des yeux rougi (petits vaisseaux visibles).', 2 if sa > 22 else 1,
                         'Nettoyez le blanc de l’œil sans le blanchir à l’excès : il doit rester plus sombre que les reflets.')
            ey = (cv2.dilate((eyes > 0.5).astype(np.uint8), np.ones((5, 5), np.uint8)) > 0).astype(np.float32)
            lap = np.abs(cv2.Laplacian(L, cv2.CV_32F))
            if ey.sum() > 40 and fmb.sum() > 400:
                sharp = _mean(lap, ey) / max(_mean(lap, fmb), 1e-4)
                mes['nettete_yeux'] = sharp
                if sharp < 1.2:
                    note('visage', 'Yeux peut-être pas assez nets.', 1,
                         'Accentuez seulement les yeux (iris, cils) : c’est là que le regard se pose en premier.')
            inner = an.poly_mask([f[LIPS_INNER] for f in faces])
            outer = an.poly_mask([f[LIPS_OUTER] for f in faces])
            if inner.sum() > 0.18 * max(outer.sum(), 1):
                teeth = (inner > 0.5) & (L > np.percentile(L[inner > 0.5], 50)) & (chroma < 30)
                tm = teeth.astype(np.float32)
                if tm.sum() > 30:
                    tb = _mean(lb, tm)
                    mes['dents_b'] = tb
                    if tb > 20:
                        note('visage', 'Dents un peu jaunes.', 2 if tb > 28 else 1,
                             'Blanchissez avec mesure : des dents plus blanches que le blanc des yeux paraissent fausses.')
            else:
                mes['bouche'] = 'fermée'
            lips = (outer > 0.5).astype(np.float32) * (1 - (inner > 0.5))
            if lips.sum() > 60:
                ltex = _std(gblur(L, 0.8) - gblur(L, 3.0), lips) / max(_mean(L, lips), 0.05)
                mes['levres'] = ltex
                if ltex > 0.22:
                    note('visage', 'Lèvres sèches ou craquelées.', 1,
                         'Adoucissez les petites peaux des lèvres en gardant leurs lignes naturelles.')
    else:
        na['visage'] = 'aucun visage détecté'

    # ================================================================ VÊTEMENTS
    cm = (clothes > 0.6).astype(np.float32)
    if cm.sum() > 0.04 * H * W:
        g = gblur(L, 1.5) - gblur(L, 6.0)
        fold = float(np.sqrt(_mean(g ** 2, cm))) * 255
        mes['plis'] = fold
        if fold > 10:
            note('vetements', 'Plis visibles sur les vêtements.', 2 if fold > 14 else 1,
                 'Repassez les grands plis qui gênent, gardez ceux qui donnent du mouvement au tissu.')
        cs = _mean(hsv[..., 1], cm)
        mes['sat_tenue'] = cs
        if cs > 0.75:
            note('vetements', 'Couleur de la tenue très saturée (risque de détails « bouchés »).', 1,
                 'Baissez un peu la saturation de la tenue pour retrouver les détails du tissu.')
    else:
        na['vetements'] = 'tenue peu visible'

    # ================================================================ CHEVEUX
    hm = (hair > 0.5).astype(np.uint8)
    if hm.sum() > 0.01 * H * W:
        kk = max(3, int(3 * u)) | 1
        opened = cv2.morphologyEx(hm, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (kk, kk)))
        strays = float((hm.sum() - opened.sum()) / max(hm.sum(), 1))
        mes['meches'] = strays
        if strays > 0.06:
            note('cheveux', 'Mèches rebelles et cheveux qui dépassent sur le contour.', 2 if strays > 0.12 else 1,
                 'Nettoyez les mèches isolées sur le fond, gardez celles qui encadrent le visage.')
        hmf = hm.astype(np.float32)
        hl = L[hm > 0]
        hshine = float(((L > np.median(hl) + 0.3) & (hsv[..., 1] < 0.3) & (hm > 0)).sum() / max(hm.sum(), 1))
        mes['reflets_cheveux'] = hshine
        if hshine > 0.04:
            note('cheveux', 'Reflets brillants sur les cheveux (flash, gel).', 1,
                 'Atténuez les reflets trop blancs pour retrouver la matière des cheveux.')
        lap = np.abs(cv2.Laplacian(L, cv2.CV_32F))
        hs = _mean(lap, hmf) / max(_mean(lap, pm), 1e-4)
        mes['nettete_cheveux'] = hs
        if hs < 0.12:
            note('cheveux', 'Cheveux un peu flous, texture peu lisible.', 1,
                 'Renforcez la définition des boucles ou des mèches avec une netteté locale.')
    else:
        na['cheveux'] = 'cheveux peu visibles (coiffure couverte, rasée ou hors cadre)'

    # ================================================================ ARRIÈRE-PLAN
    if bg_frac > 0.05:
        if lieu_cle == 'studio':
            if bg_edges > 0.012:
                note('fond', 'Fond studio pas tout à fait propre (taches, plis, poussières).', 1,
                     'Nettoyez le fond : un fond uni et propre fait ressortir le sujet.')
            corners = np.zeros((H, W), np.float32)
            cw, ch_ = W // 6, H // 6
            for y0, x0 in ((0, 0), (0, W - cw), (H - ch_, 0), (H - ch_, W - cw)):
                corners[y0:y0 + ch_, x0:x0 + cw] = 1
            cb_ = corners * bgm
            if cb_.sum() > 200:
                dv = (_mean(L, bgm * (1 - corners)) - _mean(L, cb_))
                mes['vignettage_fond'] = dv
                if dv > 0.18:
                    note('fond', 'Coins du fond plus sombres (éclairage du fond inégal).', 1,
                         'Unifiez l’éclairage du fond, ou gardez cet assombrissement s’il est voulu.')
        else:
            if bg_edges > 0.06:
                note('fond', 'Décor chargé : beaucoup de détails derrière le sujet.', 2 if bg_edges > 0.1 else 1,
                     'Un léger flou sur le décor, ou un décor plus sombre, ramène l’attention sur le sujet.')
        if nf and nf <= 2 and an.secondary_people().mean() > 0.01:
            note('fond', 'Des personnes apparaissent à l’arrière-plan.', 1,
                 'Pensez à retirer les passants pour garder l’attention sur le sujet.')
    else:
        na['fond'] = 'le sujet occupe presque toute l’image'

    # ================================================================ COULEURS & LUMIÈRE
    hi = float((L > 0.985).mean())
    lo = float((L < 0.02).mean())
    mes['brule'] = hi
    if lum_face is not None:
        mes['lum_visage'] = lum_face
        if lum_face < 0.09:
            note('couleur', 'Visage sous-exposé.', 2 if lum_face < 0.06 else 1,
                 'Remontez la lumière du visage d’abord, puis vérifiez que les ombres gardent du détail.')
        elif lum_face > 0.8:
            note('couleur', 'Visage surexposé (détails de la peau perdus).', 2,
                 'Récupérez les hautes lumières de la peau avant toute autre retouche.')
    elif float(L.mean()) < 0.25:
        note('couleur', 'Image sombre.', 2, 'Corrigez l’exposition générale avant les retouches de détail.')
    if hi > 0.04:
        note('couleur', 'Hautes lumières brûlées sur %d %% de l’image.' % round(hi * 100), 2,
             'Les zones blanches sans détail ne se récupèrent qu’en partie : baissez les hautes lumières avec prudence.')
    if lo > 0.12 and lieu_cle != 'studio':
        note('couleur', 'Ombres bouchées (zones noires sans détail).', 1,
             'Débouchez les ombres légèrement pour retrouver du détail sans affadir le contraste.')
    neutral = ((hsv[..., 1] < 0.18) & (L > 0.15) & (L < 0.95)).astype(np.float32)
    if neutral.sum() < 0.03 * H * W:
        neutral = np.ones_like(L)
    ca, cb = _mean(la, neutral), _mean(lb, neutral)
    mes['dominante'] = (ca, cb)
    cast = []
    if cb > 9:
        cast.append('chaude (jaune/orange)')
    elif cb < -9:
        cast.append('froide (bleue)')
    if ca > 7:
        cast.append('magenta')
    elif ca < -6:
        cast.append('verte')
    if cast and max(abs(ca), abs(cb)) > (20 if lieu_cle == 'studio' else 9):
        note('couleur', 'Dominante ' + ' et '.join(cast) + '.', 2 if max(abs(ca), abs(cb)) > 14 else 1,
             'Corrigez la balance des blancs en vous fiant à la couleur de la peau et aux zones neutres (blancs, gris).')
    rng = float(np.percentile(L, 99) - np.percentile(L, 1))
    mes['dynamique'] = rng
    if rng < 0.55:
        note('couleur', 'Image terne, peu de contraste.', 2 if rng < 0.4 else 1,
             'Ajoutez du contraste en douceur (courbe en S légère) plutôt que de la saturation.')
    if fmb.sum() > 400:
        ss = _mean(hsv[..., 1], fmb)
        mes['sat_peau'] = ss
        if ss > 0.72:
            note('couleur', 'Peau trop saturée (teint orangé ou rouge).', 1,
                 'Baissez la saturation des tons chair seulement, pas de toute l’image.')
        elif ss < 0.15 and lum_face is not None and lum_face > 0.2:
            note('couleur', 'Peau un peu grise ou délavée.', 1,
                 'Redonnez un peu de chaleur à la peau avec les tons chair, pas avec la saturation globale.')

    # ================================================================ HORS STUDIO
    if lieu_cle in ('exterieur', 'interieur'):
        if pm.sum() > 400 and bgm.sum() > 400:
            d = _mean(L, bgm) - _mean(L, pm)
            mes['contre_jour'] = d
            if d > 0.22:
                note('exterieur', 'Contre-jour : le sujet est plus sombre que le décor.', 2 if d > 0.32 else 1,
                     'Équilibrez le sujet et le décor : éclaircissez le sujet plutôt que d’assombrir le fond.')
            if fmb.sum() > 400 and bgm.sum() > 400:
                dt = _mean(lb, fmb) - _mean(lb, bgm)
                mes['lumiere_mixte'] = dt
                if abs(dt) > 25:
                    note('exterieur', 'Lumière différente sur le sujet et le décor (lumière mixte).', 1,
                         'Réglez la température du sujet et celle du décor séparément.')
        if sky > 0.15:
            note('exterieur', 'Ciel présent : il peut être récupéré et ravivé.', 1,
                 'Restez crédible sur la couleur du ciel, sans bleu trop saturé.')
        if green > 0.12:
            if fmb.sum() > 400 and _mean(la, fmb) < 5:
                note('exterieur', 'Reflet vert de la végétation sur la peau.', 1,
                     'Neutralisez le vert sur la peau seulement, gardez la végétation intacte.')
            else:
                note('exterieur', 'Végétation présente dans le décor.', 0,
                     'Ajustez la teinte du vert pour l’ambiance voulue (plus sec ou plus émeraude).')
        if rng < 0.6 and lieu_cle == 'exterieur':
            note('exterieur', 'Voile atmosphérique (brume, lumière diffuse).', 1,
                 'Retirez un peu de voile pour retrouver du contraste dans le décor.')
    elif lieu_cle == 'studio':
        na['exterieur'] = 'photo de studio'
    else:
        na['exterieur'] = 'décor trop peu visible pour juger'

    # ================================================================ MAINS & DÉTAILS
    flat = (cv2.Laplacian(gblur(L, 2.0), cv2.CV_32F) ** 2 < 2e-5).astype(np.float32)
    noise = 0.0
    if flat.sum() > 2000:
        resid = L - gblur(L, 1.0)
        noise = float(np.sqrt(_mean(resid ** 2, flat))) * 255
        mes['bruit'] = noise
        lv = _lvl(noise, 3.5, 6.0)
        if lv:
            note('details', ['', 'Léger bruit numérique.', 'Bruit numérique visible (haute sensibilité ISO).',
                             'Beaucoup de bruit numérique.'][lv], lv,
                 'Réduisez le bruit avant d’accentuer la netteté, sinon le grain ressort davantage.')
    bsk = (body_skin > 0.5).astype(np.float32)
    if bsk.sum() > 0.02 * H * W:
        sp = spot_mask(labL, u, 0.5, max(2, int(0.3 * u * u)), int(25 * u * u), bsk, max_cover=0.3)
        n_b = cv2.connectedComponentsWithStats(sp.astype(np.uint8))[0] - 1
        db = float(n_b) / max(float(bsk.sum()) / (u * u * 1000.0), 1e-3)
        mes['dens_corps'] = db
        if db > 1.0:
            note('details', 'Petites imperfections sur les mains, bras ou jambes (%d repérées).' % n_b, 1 if db < 1.6 else 2,
                 'Mains et bras attirent l’œil : enlevez les petites marques, gardez les plis naturels des articulations.')
        sk_hi = gblur(L, 1.0) - gblur(L, 4.0 * u)
        veins = _std(sk_hi, bsk) / max(_mean(L, bsk), 0.05)
        mes['relief_corps'] = veins
        if veins > 0.25:
            note('details', 'Relief marqué sur la peau du corps (veines, tendons).', 1,
                 'Atténuez les veines saillantes des mains avec douceur, sans aplatir la forme.')
    elif nf:
        pass
    if pm.sum() > 400:
        lap = np.abs(cv2.Laplacian(gblur(L, 0.7), cv2.CV_32F))
        sharp_s = _mean(lap, pm) * 255
        mes['nettete_sujet'] = sharp_s
        if sharp_s < 2.0:
            note('details', 'Image un peu molle (manque de piqué sur le sujet).', 1,
                 'Accentuez la netteté en dernier, à taille réelle (100 %), et seulement sur le sujet.')
    if not notes['details'] and bsk.sum() <= 0.02 * H * W and noise < 3.5:
        na['details'] = 'mains peu visibles et image propre'

    # ================================================================ RENDU PRO
    if pm.sum() > 400 and bgm.sum() > 400:
        dE = float(np.sqrt((_mean(labL, pm) - _mean(labL, bgm)) ** 2 + (_mean(la, pm) - _mean(la, bgm)) ** 2 +
                           (_mean(lb, pm) - _mean(lb, bgm)) ** 2))
        mes['separation'] = dE
        if dE < 12:
            note('rendu', 'Sujet peu détaché du fond (tons proches).', 2 if dE < 7 else 1,
                 'Séparez le sujet : un peu plus de lumière sur lui, un fond légèrement plus sombre ou plus doux.')
    p1 = float(np.percentile(L, 1))
    mes['noirs'] = p1
    if p1 > 0.1:
        note('rendu', 'Noirs délavés : aucun vrai noir dans l’image.', 1,
             'Posez des noirs francs (sans boucher les détails) pour un rendu plus riche.')
    if pm.sum() > 400:
        mc = _std(gblur(L, 1.5) - gblur(L, 8.0), pm) / max(_mean(L, pm), 0.05)
        mes['micro_contraste'] = mc
        if mc < 0.05:
            note('rendu', 'Sujet un peu plat (peu de micro-contraste).', 1,
                 'Un peu de clarté sur le sujet seul (pas sur la peau) donne du relief au rendu final.')
    if cle in ('beaute', 'buste') and lieu_cle == 'studio':
        note('rendu', 'Portrait studio : bonne base pour un rendu « magazine ».', 0,
             'Finition possible : traits nets (yeux, cils, sourcils), peau lumineuse, léger vignettage autour du sujet.')

    # ================================================================ bilan par module
    bilan = []
    for mid, label in MODULES:
        ns = sorted(notes[mid], key=lambda c: -c['niveau'])
        if mid in na and not ns:
            statut = 'na'
        elif any(c['niveau'] >= 1 for c in ns):
            statut = 'a_voir'
        else:
            statut = 'ok'
        bilan.append({'id': mid, 'label': label, 'statut': statut, 'constats': ns[:4],
                      'raison': na.get(mid, '')})
    nb = sum(1 for b in bilan if b['statut'] == 'a_voir')
    # l'essentiel : les 5 retouches qui comptent le plus pour un rendu pro
    ess = []
    for b in bilan:
        for c in b['constats']:
            if c['niveau'] >= 1:
                ess.append({'module': b['id'], 'label': b['label'], 'action': _action(c['texte']),
                            'niveau': c['niveau']})
    ess.sort(key=lambda e: (-e['niveau'], _PRIO.index(e['module'])))
    vus, essentiel = set(), []
    for e in ess:
        if e['action'] not in vus:
            vus.add(e['action'])
            essentiel.append(e)
    essentiel = essentiel[:5]

    def rnd(v):
        if isinstance(v, (tuple, list)):
            return [round(float(x), 4) for x in v]
        return round(float(v), 4) if not isinstance(v, str) else v

    return {
        'type': genre, 'type_cle': cle, 'lieu': lieu, 'lieu_cle': lieu_cle,
        'visages': nf, 'conseils': conseils[:2], 'modules': bilan, 'a_voir': nb, 'essentiel': essentiel,
        'avertissements': an.warnings[:2],
        'mesures': {k_: rnd(v) for k_, v in mes.items()},
    }


def diagnose_file(path):
    from .pipeline import _read_image
    rgb, _alpha, _maxv = _read_image(path)
    return diagnose(rgb)
