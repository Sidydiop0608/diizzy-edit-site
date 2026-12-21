"""Enchaînement des modules et format d'échange avec le plugin Photoshop.

Format binaire (petit-boutiste) :
  requête : [uint32 taille_json][json][pixels bruts][image de référence encodée (optionnel)]
  réponse : [uint32 taille_json][json][pixels bruts]
Pixels « entrelacés » (RVB RVB… ou RVBA…), 8 bits (0..255) ou 16 bits
Photoshop (0..32768).
"""
import json
import struct
import time
import cv2
import numpy as np

from . import skin, face, clothes, hair, background, color, details, exterieur, glasses, style, dodgeburn
from .analysis import Analysis

VERSION = '1.0.0'
# numéro interne de construction : change à chaque mise à jour du moteur pour que
# le panneau redémarre un moteur ancien, même si le numéro de version reste 1.0.0
BUILD = '12'
MODULES = {
    'peau': skin.apply, 'visage': face.apply, 'vetements': clothes.apply,
    'cheveux': hair.apply, 'couleur': None, 'details': details.apply, 'fond': None,
    'exterieur': exterieur.apply, 'lunettes': glasses.apply, 'rendu': style.apply,
    'dodgeburn': dodgeburn.apply,
}
ORDER = ['peau', 'dodgeburn', 'lunettes', 'details', 'vetements', 'cheveux', 'couleur', 'exterieur', 'visage', 'fond', 'rendu']  # yeux et dents en dernier : leur blanc n'est pas re-saturé


def decode_request(body):
    n = struct.unpack('<I', body[:4])[0]
    meta = json.loads(body[4:4 + n].decode('utf-8'))
    w, h, c = int(meta['width']), int(meta['height']), int(meta.get('components', 3))
    bits = int(meta.get('bits', 8))
    dtype = np.uint8 if bits == 8 else np.uint16
    maxv = 255.0 if bits == 8 else 32768.0
    start = 4 + n
    size = w * h * c * (1 if bits == 8 else 2)
    pix = np.frombuffer(body[start:start + size], dtype=dtype)
    if pix.size != w * h * c:
        raise ValueError(f"Taille des pixels incorrecte ({pix.size} reçus, {w * h * c} attendus)")
    pix = pix.reshape(h, w, c)
    rgb = (pix[..., :3].astype(np.float32) / maxv)
    alpha = pix[..., 3].astype(np.float32) / maxv if c == 4 else None
    ref = None
    rest = body[start + size:]
    if len(rest) > 16:
        arr = cv2.imdecode(np.frombuffer(rest, np.uint8), cv2.IMREAD_COLOR)
        if arr is not None:
            ref = cv2.cvtColor(arr, cv2.COLOR_BGR2RGB).astype(np.float32) / 255.0
    return meta, rgb, alpha, ref, maxv


def encode_response(meta, arr, maxv):
    if maxv == 255.0:
        data = (np.clip(arr, 0, 1) * 255 + 0.5).astype(np.uint8)
    else:
        data = (np.clip(arr, 0, 1) * 32768 + 0.5).astype('<u2')
    head = json.dumps(meta, ensure_ascii=False).encode('utf-8')
    return struct.pack('<I', len(head)) + head + np.ascontiguousarray(data).tobytes()


WORK_MAX = 3200  # côté le plus long de la copie de travail (pixels)


_AN_CACHE = {}
_AN_CACHE_MAX = 10

# Résultats intermédiaires (après chaque module) pour l'aperçu en direct :
# quand on bouge un réglage d'un module, les modules AVANT lui ne sont pas
# recalculés (ex. : régler la couleur ne refait pas toute la peau).
_STAGE_CACHE = {}
_STAGE_MAX = 12
_STAGE_PIX_MAX = 4_500_000
SPOTS_PIX_MAX = 9_000_000   # au-delà : anti-boutons calculé sur une copie, correction agrandie


def _analysis_for(rgb, key=None):
    if key and key in _AN_CACHE:
        an = _AN_CACHE[key]
        if an.rgb.shape == rgb.shape:
            an.warnings = []
            return an
    an = Analysis(rgb)
    if key:
        if len(_AN_CACHE) >= _AN_CACHE_MAX:
            _AN_CACHE.pop(next(iter(_AN_CACHE)))
        _AN_CACHE[key] = an
    return an


def naturalness(before, after, an):
    """Indicateur « naturel » : compare la peau avant/après.
    Renvoie les mesures, un verdict (vert/orange/rouge) et des conseils."""
    from .util import to_lab, gblur
    m = an.mask('skin') > 0.6
    if m.sum() < 300:
        return None
    la, lb = to_lab(before), to_lab(after)

    def st(lab):
        L, a, b = lab[..., 0], lab[..., 1], lab[..., 2]
        hf = np.abs(L - gblur(L, 1.2))[m].mean() / max(L[m].mean(), 1)
        hue = np.degrees(np.arctan2(np.median(b[m]), np.median(a[m])))
        sat = (np.hypot(a, b)[m] / np.maximum(L[m], 1)).mean()
        return hf, hue, sat
    h0, t0, s0 = st(la)
    h1, t1, s1 = st(lb)
    tex, dh, sat = h1 / max(h0, 1e-6), t1 - t0, s1 / max(s0, 1e-6)
    conseils, score = [], 0
    if tex < 0.85:
        score += 2 if tex < 0.7 else 1
        conseils.append("Peau trop lissée : baissez « Lissage » ou « Pores », ou montez « Préserver la texture ».")
    if abs(dh) > 3:
        score += 2 if abs(dh) > 8 else 1
        conseils.append("La couleur de la peau change : vérifiez Balance auto, Température, Teinte ou Éclat chaud.")
    if sat > 1.15:
        score += 2 if sat > 1.3 else 1
        conseils.append("Peau trop saturée : baissez « Éclat chaud », « Vibrance » ou « Saturation ».")
    elif sat < 0.88:
        score += 1
        conseils.append("Peau un peu ternie : baissez « Lumière de la peau » ou montez légèrement « Éclat chaud ».")
    verdict = 'vert' if score == 0 else ('orange' if score <= 2 else 'rouge')
    return {'texture': round(float(tex), 2), 'teinte': round(float(dh), 1), 'saturation': round(float(sat), 2),
            'verdict': verdict, 'conseils': conseils}


def _apply_modules(meta, rgb, ref, defer_spots=False):
    an = _analysis_for(rgb, meta.get('cache_key'))
    an.defer_spots = defer_spots
    an.full_res_replace = []   # zones floutées / débruitées (remplacées en pleine définition)
    mods = meta.get('modules') or []
    mods = sorted(mods, key=lambda m: ORDER.index(m['name']) if m.get('name') in ORDER else 99)
    out = rgb
    alpha = None
    key0 = meta.get('cache_key')
    use_cache = bool(key0) and rgb.shape[0] * rgb.shape[1] <= _STAGE_PIX_MAX
    start = 0
    if use_cache:
        base = (str(key0), bool(defer_spots), str(meta.get('reference') or ''), bool(meta.get('live')))
        keys = [base + (json.dumps(mods[:i + 1], sort_keys=True, ensure_ascii=False),) for i in range(len(mods))]
        for i in range(len(mods) - 1, -1, -1):
            hit = _STAGE_CACHE.get(keys[i])
            if hit is not None:
                out, alpha, frr, warns = hit
                out = out.copy()
                an.full_res_replace = list(frr)
                an.warnings = list(warns)
                start = i + 1
                break
    for idx in range(start, len(mods)):
        m = mods[idx]
        name, params = m.get('name'), m.get('params') or {}
        if name == 'couleur':
            out = color.apply(out, an, params, extra={'reference': ref})
        elif name == 'fond':
            out, alpha = background.apply(out, an, params)
        elif name in MODULES and MODULES[name]:
            out = MODULES[name](out, an, params)
        else:
            an.warnings.append(f"Module inconnu : {name}")
        out = np.clip(out, 0, 1).astype(np.float32)
        if use_cache:
            if len(_STAGE_CACHE) >= _STAGE_MAX:
                _STAGE_CACHE.pop(next(iter(_STAGE_CACHE)))
            _STAGE_CACHE[keys[idx]] = (out.copy(), None if alpha is None else alpha.copy(),
                                       list(getattr(an, 'full_res_replace', []) or []), list(an.warnings))
    return an, out, alpha


def _full_res_spots(out, an, meta, up, scale):
    """Anti-imperfections en PLEINE résolution, seulement dans le cadre de la
    peau : les petits boutons en relief (quelques pixels) sont bien visibles."""
    params = next((m.get('params') or {} for m in (meta.get('modules') or []) if m.get('name') == 'peau'), None)
    if not params:
        return out
    from .util import bbox_of
    mask_s = an.skin_retouch_mask()
    cf = skin.p(params, 'corps_force', 100)
    if cf < 1.0:
        body = an.mask('body_skin') * (1 - an.mask('face_area'))
        mask_s = mask_s * (1 - (1 - cf) * np.clip(body * 1.2, 0, 1))
    if meta.get('live'):
        # aperçu en direct : boutons corrigés sur le visage (rapide) ; le
        # corps l'est aussi au moment d'« Appliquer »
        mask_s = mask_s * an.mask('face_area')
    if mask_s.max() < 0.05:
        return out
    mask = np.clip(up(mask_s), 0, 1)
    u = an.unit / scale
    bb = bbox_of(mask, pad=int(10 * u))
    if bb is None:
        return out
    y0, y1, x0, x1 = bb
    res = out.copy()
    fz, bz = skin._zone_masks(an)
    zones = [np.clip(up(z), 0, 1)[y0:y1, x0:x1] for z in (fz, bz)]
    prot = np.clip(up(skin.spot_protect(an)), 0, 1)[y0:y1, x0:x1]
    crop = out[y0:y1, x0:x1]
    npx = crop.shape[0] * crop.shape[1]
    if npx <= SPOTS_PIX_MAX:
        res[y0:y1, x0:x1] = skin.remove_spots(crop, mask[y0:y1, x0:x1], u, params, zones=zones, protect=prot)
        return res
    # très grandes photos : boutons détectés et corrigés sur une copie à ~9 Mpx
    # (un bouton y fait encore plusieurs pixels), puis seule la CORRECTION est
    # agrandie et ajoutée : le grain d'origine reste intact, 2 à 3 fois plus vite
    f = (SPOTS_PIX_MAX / npx) ** 0.5
    ch, cw = crop.shape[:2]
    sw, sh = max(8, int(cw * f)), max(8, int(ch * f))
    dn = lambda x: cv2.resize(x, (sw, sh), interpolation=cv2.INTER_AREA)
    small = dn(crop)
    fixed = skin.remove_spots(small, dn(mask[y0:y1, x0:x1]), u * f, params,
                              zones=[dn(z) for z in zones], protect=dn(prot))
    corr = cv2.resize(fixed - small, (cw, ch), interpolation=cv2.INTER_CUBIC)
    res[y0:y1, x0:x1] = np.clip(crop + corr, 0, 1)
    return res


def _full_res_freq_high(out, an, meta, up, scale):
    """Séparation de fréquences — HAUTE fréquence (texture), en pleine
    résolution, réglée séparément pour le visage et le corps."""
    params = next((m.get('params') or {} for m in (meta.get('modules') or []) if m.get('name') == 'peau'), None)
    if not params:
        return out
    face, body = skin._zone_masks(an)
    w = None
    for z, m in (('visage', face), ('corps', body)):
        force = skin.p(params, 'fs_' + z)
        try:
            hf = float(params.get('fs_' + z + '_hf', 10) or 0) / 100.0
        except (TypeError, ValueError):
            hf = 0.0
        if force > 0 and hf != 0 and m.max() > 0.05:
            # le grain se règle pour lui-même (peau lisse ET texturée) :
            # +100 = grain de peau +60 % (pores nets) ; -100 = grain -55 %
            k = hf * (0.35 + 0.65 * min(1.0, force * 2))
            k = k * 0.6 if k > 0 else k * 0.55
            w = (m * k) if w is None else (w + m * k)
    if w is None:
        return out
    w = up(w) if scale < 1 else w
    from .util import gblur
    u = an.unit / scale
    detail = out - gblur(out, 0.7 * u)
    if (w > 0).any():  # renforcer : sans amplifier le bruit numérique
        mag = np.abs(detail)
        boost = np.sign(detail) * np.clip(mag - 0.004, 0, 0.035)
        detail = np.where(w[..., None] > 0, boost, detail)
    return np.clip(out + detail * w[..., None], 0, 1).astype(np.float32)


def _full_res_grain(out, src, an, meta, up, scale):
    """« Grain régénéré » : la technique des retoucheurs beauté. Après le
    lissage, la peau reçoit un grain fin, HOMOGÈNE et purement lumineux, à
    l'échelle des pores, dont l'intensité est mesurée sur la peau de la
    photo elle-même. Le teint reste uni, mais la peau garde un vrai grain
    régulier : elle ne paraît jamais « plastique », même très lissée.
      grain_regenere : 0..100 (part du grain d'origine remplacée par un grain
                       régulier, et renfort du grain là où le lissage l'a éteint)"""
    params = next((m.get('params') or {} for m in (meta.get('modules') or []) if m.get('name') == 'peau'), None)
    if not params:
        return out
    g = skin.p(params, 'grain_regenere')
    if g <= 0:
        return out
    from .util import gblur
    face, body = skin._zone_masks(an)
    zone = np.clip(up(np.clip(face + 0.8 * body, 0, 1) * (1 - an.mask('features'))), 0, 1)
    zone = zone * (zone > 0.05)
    if zone.max() < 0.1:
        return out
    u = an.unit / scale
    ys, xs = np.where(zone > 0.1)
    pad = int(4 * u) + 4
    y0, y1 = max(0, ys.min() - pad), min(out.shape[0], ys.max() + pad)
    x0, x1 = max(0, xs.min() - pad), min(out.shape[1], xs.max() + pad)
    o = out[y0:y1, x0:x1]
    z = zone[y0:y1, x0:x1]
    lum = lambda x: 0.3 * x[..., 0] + 0.6 * x[..., 1] + 0.1 * x[..., 2]
    Lo, Ls = lum(o), lum(src[y0:y1, x0:x1])
    sg = 0.45 * u
    fine_o = Lo - gblur(Lo, sg)
    fine_s = Ls - gblur(Ls, sg)
    w = z > 0.5
    # grain naturel de CETTE peau (relatif à sa luminosité), mesuré sur l'original
    rel = fine_s / (gblur(Ls, 3 * u) + 0.03)
    v = rel[w]
    amp = 1.4826 * np.median(np.abs(v - np.median(v))) if v.size > 200 else 0.02
    amp = float(np.clip(amp, 0.006, 0.05))
    rng = np.random.default_rng(1234)
    n = rng.standard_normal(Lo.shape).astype(np.float32)
    n = n - gblur(n, 1.6 * sg)                 # grain à l'échelle des pores, sans « nuages »
    n = gblur(n, 0.35 * sg)
    n = n / (float(np.std(n)) + 1e-6)
    base = gblur(Lo, 3 * u)
    # moins de grain dans les grandes lumières et les ombres profondes
    tone = np.clip((base - 0.04) / 0.15, 0, 1) * np.clip((0.97 - base) / 0.25, 0, 1)
    synth = n * amp * (base + 0.03) * tone
    # grain actuel trop faible (lissé) -> renforcé ; irrégulier -> régularisé
    mix = 0.75 * g
    new_fine = fine_o * (1 - mix) + synth * mix * 1.45
    dL = (new_fine - fine_o) * z
    res = out.copy()
    res[y0:y1, x0:x1] = np.clip(o + dL[..., None], 0, 1)
    return res.astype(np.float32)


def gblur_(x, s):
    from .util import gblur
    return gblur(x, s)


def _full_res_detail(out, an, meta, up):
    """Netteté des cheveux et des détails appliquée en pleine résolution
    (les mèches les plus fines n'existent pas sur la copie allégée)."""
    p = {m.get('name'): (m.get('params') or {}) for m in (meta.get('modules') or [])}
    hn = float(p.get('cheveux', {}).get('nettete', 0) or 0) / 100.0
    dn = float(p.get('details', {}).get('nettete', 0) or 0) / 100.0
    # « Préserver la texture » au-delà de 50 : le grain naturel de la peau est
    # légèrement renforcé en pleine résolution (aspect peau réelle, pas « plastique »)
    tx = float(p.get('peau', {}).get('texture', 0) or 0) / 100.0 if 'peau' in p else 0.0
    gs = max(0.0, tx - 0.6) * 1.0  # renfort très modéré, au-delà de 60 seulement
    # « Traits HD » (onglet Rendu) : yeux, cils, sourcils, lèvres, barbe, bord des cheveux
    hd = float(p.get('rendu', {}).get('traits_hd', 0) or 0) / 100.0
    if hn <= 0 and dn <= 0 and gs <= 0 and hd <= 0:
        return out
    hair = up(an.mask('hair') * (1 - an.mask('skin'))) if (hn > 0 or hd > 0) else 0
    skin = up(an.mask('skin'))
    w = hn * 0.8 * hair + dn * 0.6 * (1 - 0.85 * skin) + gs * 0.9 * skin
    if hd > 0:
        feats = an.mask('features')
        k = max(3, int(2.5 * an.unit)) | 1
        feats = cv2.dilate(feats, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
        beard = an.mask('face_area') * (1 - an.mask('skin')) * (1 - an.mask('features'))
        zone = np.clip(gblur_(feats, 1.0 * an.unit) + 0.7 * beard, 0, 1)
        w = w + hd * (1.4 * up(zone) + 0.6 * hair + 0.25 * skin)
    w = np.clip(w, 0, 2.5)
    from .util import gblur
    detail = out - gblur(out, 1.0)
    # « coring » : les micro-variations du bruit numérique ne sont pas renforcées
    mag = np.abs(detail)
    detail = np.sign(detail) * np.clip(mag - 0.004, 0, 0.03)
    return np.clip(out + detail * w[..., None], 0, 1).astype(np.float32)


def _detail_guard(out, src, an, meta):
    """Garde-fou « ne pas dénaturer » (photos traitées directement à leur
    taille : aperçus, photos web…). Tout le détail fin que la retouche a
    perdu SANS le vouloir est rendu : cheveux, cils, yeux, bijoux, tissus,
    et le grain de la peau. Restent retouchés comme demandé : les boutons et
    taches retirés, le teint unifié, et les zones volontairement floutées
    (fond). Le détail n'est jamais ajouté au-delà de celui de la photo."""
    from .util import gblur, luminance
    u = max(0.6, float(getattr(an, 'unit', 1.0)))
    s = max(0.8, 0.7 * u)
    hf_src = src - gblur(src, s)
    hf_out = out - gblur(out, s)
    try:
        skin = np.clip(an.skin_retouch_mask(), 0, 1)
    except Exception:
        skin = np.zeros(out.shape[:2], np.float32)
    p = {m.get('name'): (m.get('params') or {}) for m in (meta.get('modules') or [])}
    # peau : le grain est rendu à moitié (la séparation de fréquences règle le reste)
    tex = float(p.get('peau', {}).get('texture', 50) or 50) / 100.0 if 'peau' in p else 1.0
    w = 1.0 - skin * (1.0 - (0.25 + 0.45 * tex))
    # là où un bouton / une tache a été retiré : on ne remet rien
    chg = gblur(np.abs(luminance(out) - luminance(src)), 2.0 * u)
    spot = np.clip((chg - 0.025) / 0.05, 0, 1)
    w = w * (1.0 - spot * skin)
    # zones volontairement floutées ou débruitées (fond…) : rien
    for m_, _k in (getattr(an, 'full_res_replace', None) or []):
        if m_.shape[:2] == w.shape:
            w = w * (1.0 - np.clip(m_, 0, 1))
    lost = np.abs(hf_out) < np.abs(hf_src)
    add = (hf_src - hf_out) * w[..., None] * lost
    return np.clip(out + add, 0, 1).astype(np.float32)


def _grain_cap(out, src, an, up=None):
    """Sur la peau, le grain final ne dépasse jamais celui de la photo
    d'origine de plus de 25 % : texture réelle, jamais de bruit ajouté."""
    from .util import gblur
    try:
        skin = np.clip(np.maximum(an.skin_retouch_mask(), an.mask('skin')), 0, 1)
        if up is not None:
            skin = np.clip(up(skin), 0, 1)
    except Exception:
        return out
    if skin.shape != out.shape[:2] or skin.max() < 0.05:
        return out
    u = max(0.6, float(getattr(an, 'unit', 1.0)))
    s = max(0.8, 0.7 * u)
    lo = gblur(out, s)
    hf_o = out - lo
    e_o = gblur(np.abs(hf_o).mean(axis=2), 3 * s) + 1e-4
    e_s = gblur(np.abs(src - gblur(src, s)).mean(axis=2), 3 * s) + 1e-4
    k = np.clip(1.25 * e_s / e_o, 0, 1)            # < 1 seulement là où le grain dépasse
    k = 1 - skin * (1 - k)
    return np.clip(lo + hf_o * k[..., None], 0, 1).astype(np.float32)


def process_arrays(meta, rgb, alpha_in, ref):
    """Cœur commun : renvoie (info, tableau HxWxC float 0..1).
    Les grandes photos sont retouchées sur une copie allégée ; seule la
    CORRECTION (différence avant/après) est agrandie puis ajoutée à la photo
    en pleine résolution : le grain et les détails d'origine sont intacts,
    et le calcul est 4 à 6 fois plus rapide."""
    t0 = time.time()
    op = meta.get('op', 'process')
    h, w = rgb.shape[:2]
    wmax = int(meta.get('work_max') or WORK_MAX)
    scale = min(1.0, wmax / max(h, w)) if not meta.get('pleine_resolution') else 1.0
    live = bool(meta.get('live'))
    small = rgb if scale >= 1 else cv2.resize(rgb, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
    up = lambda x: cv2.resize(x, (w, h), interpolation=cv2.INTER_CUBIC) if scale < 1 else x

    if op == 'people_mask':
        an = Analysis(small)
        m = np.clip(up(background.people_mask(an)), 0, 1)
        return ({'width': w, 'height': h, 'components': 1, 'warnings': an.warnings,
                 'secondes': round(time.time() - t0, 2)}, m[..., None])

    # boutons / imperfections TOUJOURS corrigés en pleine résolution (aperçu
    # en direct compris) : corrigés sur la copie réduite puis agrandis, ils
    # laissaient une zone floue sur la peau
    an, out_s, alpha_s = _apply_modules(meta, small, ref, defer_spots=(scale < 1))

    # Aperçu en direct NET : seule la zone réellement modifiée (peau du visage,
    # du cou, des bras…) est calculée en pleine résolution ; le reste de la
    # photo n'est pas touché. Anti-taches inclus, en pleine résolution.
    if live and scale < 1 and alpha_s is None:
        d = np.abs(out_s - small).max(axis=2) > 0.002
        try:
            skin_s = an.skin_retouch_mask() > 0.05
            d = d | skin_s
        except Exception:
            pass
        ys, xs = np.where(d)
        if len(ys) and (np.ptp(ys) + 1) * (np.ptp(xs) + 1) < 0.85 * d.size:
            m = int(6 * an.unit) + 2
            y0s, y1s = max(0, ys.min() - m), min(d.shape[0], ys.max() + 1 + m)
            x0s, x1s = max(0, xs.min() - m), min(d.shape[1], xs.max() + 1 + m)
            Y0, Y1 = int(y0s / scale), min(h, int(round(y1s / scale)))
            X0, X1 = int(x0s / scale), min(w, int(round(x1s / scale)))
            ch, cw = Y1 - Y0, X1 - X0
            upc = lambda x: cv2.resize(x[y0s:y1s, x0s:x1s], (cw, ch), interpolation=cv2.INTER_CUBIC)
            e = 0.02
            crop = rgb[Y0:Y1, X0:X1]
            gain = np.clip((out_s + e) / (small + e), 0.2, 5.0)
            outc = np.clip((crop + e) * upc(gain) - e, 0, 1).astype(np.float32)
            outc = _full_res_spots(outc, an, meta, upc, scale)
            outc = _full_res_freq_high(outc, an, meta, upc, scale)
            outc = _full_res_detail(outc, an, meta, upc)
            info = {'width': w, 'height': h, 'components': 4, 'warnings': list(dict.fromkeys(an.warnings)),
                    'visages': len(an.faces), 'crop': [X0, Y0, X1, Y1], 'secondes': round(time.time() - t0, 2)}
            if meta.get('naturel', True):
                try:
                    info['naturel'] = naturalness(small, out_s, an)
                except Exception:
                    info['naturel'] = None
            info['_small_out'] = out_s
            a = np.ones(outc.shape[:2], np.float32)
            return info, np.concatenate([outc, a[..., None]], -1)

    if scale < 1:
        # Correction appliquée comme un GAIN (et non une simple addition) :
        # quand la peau est éclaircie, son grain naturel est éclairci dans les
        # mêmes proportions -> la texture d'origine est conservée.
        e = 0.02
        gain = np.clip((out_s + e) / (small + e), 0.2, 5.0)
        out = np.clip((rgb + e) * up(gain) - e, 0, 1).astype(np.float32)
        del gain
        if not live:
            out = _full_res_spots(out, an, meta, up, scale)
        out = _full_res_freq_high(out, an, meta, up, scale)
        out = _full_res_grain(out, rgb, an, meta, up, scale)
        out = _full_res_detail(out, an, meta, up)
        if meta.get('garder_detail', True):
            out = _grain_cap(out, rgb, an, up)
        # flou du décor / débruitage : là, le détail d'origine ne doit PAS revenir
        frr = getattr(an, 'full_res_replace', None)
        if frr:
            wsum = np.zeros(out_s.shape[:2], np.float32)
            for m_, _k in frr:
                wsum = np.maximum(wsum, m_)
            wf = np.clip(up(wsum), 0, 1)[..., None]
            out = np.clip(out + (up(out_s) - out) * wf, 0, 1).astype(np.float32)
    else:
        out = out_s
        if meta.get('garder_detail', True):
            out = _detail_guard(out, rgb, an, meta)
        out = _full_res_freq_high(out, an, meta, lambda x: x, 1.0)
        out = _full_res_grain(out, rgb, an, meta, lambda x: x, 1.0)
        # netteté cheveux / détails / « Traits HD » : aussi sur les photos de taille moyenne et l'aperçu
        out = _full_res_detail(out, an, meta, lambda x: x)
        if meta.get('garder_detail', True):
            out = _grain_cap(out, rgb, an)
    if meta.get('color_layer'):
        try:
            info_c = _color_layer(out, an, meta['color_layer'], up, (h, w))
        except Exception as e:
            info_c = None
            an.warnings.append("Couleur : calque de couleur impossible (%s)." % e)
    else:
        info_c = None
    a = np.ones((h, w), np.float32)
    if alpha_s is not None:
        a = np.clip(up(alpha_s), 0, 1)
        if scale < 1:  # contours (cheveux) recalés sur la photo pleine résolution
            from .util import guided_filter, luminance
            a = np.clip(guided_filter(luminance(rgb), a, max(2, int(3 / scale)), 1e-4), 0, 1)
    if alpha_in is not None:
        a = a * alpha_in
    info = {'width': w, 'height': h, 'components': 4, 'warnings': list(dict.fromkeys(an.warnings)),
            'visages': len(an.faces), 'secondes': round(time.time() - t0, 2)}
    if meta.get('naturel', True):
        try:
            if scale < 1:
                info['naturel'] = naturalness(small, out_s, an)
            else:
                info['naturel'] = naturalness(rgb, out, an)
        except Exception as e:  # l'indicateur ne doit jamais bloquer la retouche
            info['naturel'] = None
    if info_c is not None:
        info['_color'] = info_c
    return info, np.concatenate([out, a[..., None]], -1)


def _color_layer(out, an, cl, up, size):
    """Calque « Couleur » à part (Vêtements / Cheveux) : TOUTE l'image
    recolorée + un masque = zone détectée (+ sélection Lasso éventuelle).
    Dans Photoshop, peindre en blanc sur le masque ajoute une partie
    oubliée, en noir en retire une."""
    from .util import recolor_lab, hex_to_rgb
    h, w = size
    mod = cl.get('module')
    region = (hair.color_region(an) if mod == 'cheveux' else clothes.color_region(an)).astype(np.float32)
    region = np.clip(up(region), 0, 1)
    sel = cl.get('selection')
    if sel:
        try:
            sm = cv2.imdecode(np.fromfile(sel, np.uint8), cv2.IMREAD_GRAYSCALE)
            if sm is not None:
                sm = cv2.resize(sm, (w, h), interpolation=cv2.INTER_LINEAR).astype(np.float32) / 255.0
                region = np.maximum(region, sm)
        except Exception:
            pass
    keep = 0.95 if mod == 'cheveux' else 0.85
    target = cl.get('couleur_cible')
    if target:
        full = recolor_lab(out, region, target_rgb=hex_to_rgb(target), keep_light=keep, full=True)
    else:
        full = recolor_lab(out, region, hue_shift=float(cl.get('teinte') or 0),
                           sat=float(cl.get('saturation') or 0) / 100.0, full=True)
    return full, region


def run(body):
    meta, rgb, alpha_in, ref, maxv = decode_request(body)
    info, arr = process_arrays(meta, rgb, alpha_in, ref)
    return encode_response(info, arr, maxv)


def _read_image(path):
    data = np.fromfile(path, np.uint8)  # supporte les chemins avec accents (Windows)
    img = cv2.imdecode(data, cv2.IMREAD_UNCHANGED)
    if img is None:
        raise ValueError(f"Image illisible : {path}")
    maxv = 65535.0 if img.dtype == np.uint16 else (1.0 if img.dtype == np.float32 else 255.0)
    if img.ndim == 2:
        img = np.dstack([img] * 3)
    alpha = None
    if img.shape[2] == 4:
        alpha = img[..., 3].astype(np.float32) / maxv
        img = img[..., :3]
    rgb = cv2.cvtColor(img[..., :3], cv2.COLOR_BGR2RGB).astype(np.float32) / maxv
    return rgb, alpha, maxv


def run_file(meta):
    """Variante « fichiers » pour le panneau Photoshop classique (CEP) :
    l'image arrive en TIFF, le résultat repart en PNG (8 ou 16 bits)."""
    import os
    rgb, alpha_in, maxv = _read_image(meta['input'])
    ms = int(meta.get('max_side') or 0)
    if ms and max(rgb.shape[:2]) > ms:
        # aperçu « temps réel » pendant le glissement d'un curseur : image allégée
        k = ms / max(rgb.shape[:2])
        rgb = cv2.resize(rgb, (max(1, int(rgb.shape[1] * k)), max(1, int(rgb.shape[0] * k))), interpolation=cv2.INTER_AREA)
        if alpha_in is not None:
            alpha_in = cv2.resize(alpha_in, (rgb.shape[1], rgb.shape[0]), interpolation=cv2.INTER_AREA)
    try:
        st_ = os.stat(meta['input'])
        meta.setdefault('cache_key', (meta['input'], st_.st_mtime, st_.st_size, rgb.shape))
    except OSError:
        pass
    ref = None
    if meta.get('reference'):
        try:
            ref, _, _ = _read_image(meta['reference'])
        except Exception:
            ref = None
    info, arr = process_arrays(meta, rgb, alpha_in, ref)
    out_path = meta['output']
    sixteen = maxv > 255
    if arr.shape[2] == 1:
        data = (np.clip(arr[..., 0], 0, 1) * 255 + 0.5).astype(np.uint8)
    else:
        bgra = cv2.cvtColor(arr, cv2.COLOR_RGBA2BGRA)
        data = (np.clip(bgra, 0, 1) * (65535 if sixteen else 255) + 0.5).astype(np.uint16 if sixteen else np.uint8)
    low = out_path.lower()
    ext = '.tif' if low.endswith(('.tif', '.tiff')) else ('.jpg' if low.endswith('.jpg') else '.png')
    if ext == '.jpg':
        data = (np.clip(cv2.cvtColor(arr[..., :3], cv2.COLOR_RGB2BGR), 0, 1) * 255 + 0.5).astype(np.uint8)
    params = {'.tif': [cv2.IMWRITE_TIFF_COMPRESSION, 1], '.png': [cv2.IMWRITE_PNG_COMPRESSION, 1],
              '.jpg': [cv2.IMWRITE_JPEG_QUALITY, 95]}[ext]
    ok, buf = cv2.imencode(ext, data, params)
    if not ok:
        raise ValueError("Écriture du résultat impossible")
    buf.tofile(out_path)
    info['output'] = out_path
    col = info.pop('_color', None)
    if col is not None and meta.get('color_layer'):
        cl = meta['color_layer']
        full, region = col
        if sixteen:
            cdata = (np.clip(cv2.cvtColor(full, cv2.COLOR_RGB2BGR), 0, 1) * 65535 + 0.5).astype(np.uint16)
        else:
            cdata = (np.clip(cv2.cvtColor(full, cv2.COLOR_RGB2BGR), 0, 1) * 255 + 0.5).astype(np.uint8)
        okc, bc = cv2.imencode('.png', cdata, [cv2.IMWRITE_PNG_COMPRESSION, 1])
        okm, bm = cv2.imencode('.png', (np.clip(region, 0, 1) * 255 + 0.5).astype(np.uint8), [cv2.IMWRITE_PNG_COMPRESSION, 1])
        if okc and okm:
            bc.tofile(cl['output'])
            bm.tofile(cl['mask_output'])
            info['color_output'] = cl['output']
            info['color_mask'] = cl['mask_output']
    small_path = meta.get('output_small')
    full_small = info.pop('_small_out', None)
    if small_path:
        src_small = full_small if full_small is not None else arr[..., :3]
        h, w = src_small.shape[:2]
        k = min(1.0, float(meta.get('small_side') or 1400) / max(h, w))
        sm = cv2.resize(src_small, (max(1, int(w * k)), max(1, int(h * k))), interpolation=cv2.INTER_AREA)
        ok2, b2 = cv2.imencode('.jpg', (np.clip(cv2.cvtColor(sm, cv2.COLOR_RGB2BGR), 0, 1) * 255 + 0.5).astype(np.uint8),
                               [cv2.IMWRITE_JPEG_QUALITY, 90])
        if ok2:
            b2.tofile(small_path)
            info['output_small'] = small_path
    return info
