"""Analyse de l'image : segmentation (cheveux, peau, vêtements, fond)
et points du visage (478 points MediaPipe).

Modèles utilisés (licence Apache 2.0, utilisables commercialement — à
re-vérifier avant la mise en vente) :
  - selfie_multiclass_256x256.tflite  (fond, cheveux, peau corps, peau visage, vêtements, accessoires)
  - face_landmarker.task             (478 points du visage + iris)
Si un modèle manque, le moteur bascule sur des méthodes de secours.
"""
import os
import threading
import cv2
import numpy as np

from .util import gblur, guided_filter, feather, luminance

MODELS_DIR = os.path.join(os.path.dirname(os.path.dirname(os.path.abspath(__file__))), 'models')
SEG_MODEL = os.path.join(MODELS_DIR, 'selfie_multiclass_256x256.tflite')
FACE_MODEL = os.path.join(MODELS_DIR, 'face_landmarker.task')

ANALYSIS_SIZE = 1280  # résolution de travail pour l'analyse IA

# --- Indices des points MediaPipe Face Mesh ---------------------------------
RIGHT_EYE = [33, 7, 163, 144, 145, 153, 154, 155, 133, 173, 157, 158, 159, 160, 161, 246]
LEFT_EYE = [362, 382, 381, 380, 374, 373, 390, 249, 263, 466, 388, 387, 386, 385, 384, 398]
RIGHT_LOWER_LID = [33, 7, 163, 144, 145, 153, 154, 155, 133]
LEFT_LOWER_LID = [263, 249, 390, 373, 374, 380, 381, 382, 362]
RIGHT_IRIS = [469, 470, 471, 472]
LEFT_IRIS = [474, 475, 476, 477]
RIGHT_IRIS_C, LEFT_IRIS_C = 468, 473
LIPS_OUTER = [61, 146, 91, 181, 84, 17, 314, 405, 321, 375, 291, 409, 270, 269, 267, 0, 37, 39, 40, 185]
LIPS_INNER = [78, 95, 88, 178, 87, 14, 317, 402, 318, 324, 308, 415, 310, 311, 312, 13, 82, 81, 80, 191]
RIGHT_BROW = [70, 63, 105, 66, 107, 55, 65, 52, 53, 46]
LEFT_BROW = [336, 296, 334, 293, 300, 276, 283, 282, 295, 285]
# ouvertures des narines (trous du nez) : jamais retouchées
RIGHT_NOSTRIL = [239, 79, 166, 59, 75, 240, 60, 99, 97, 242, 238]
LEFT_NOSTRIL = [459, 309, 392, 289, 305, 460, 290, 328, 326, 462, 458]
FACE_OVAL = [10, 338, 297, 332, 284, 251, 389, 356, 454, 323, 361, 288, 397, 365, 379, 378, 400, 377,
             152, 148, 176, 149, 150, 136, 172, 58, 132, 93, 234, 127, 162, 21, 54, 103, 67, 109]

_lock = threading.Lock()
_segmenter = None
_landmarker = None
_load_errors = {}


def _load_models():
    global _segmenter, _landmarker
    with _lock:
        if _segmenter is None and 'seg' not in _load_errors:
            try:
                from mediapipe.tasks.python import vision, BaseOptions
                if not os.path.exists(SEG_MODEL):
                    raise FileNotFoundError(SEG_MODEL)
                _segmenter = vision.ImageSegmenter.create_from_options(vision.ImageSegmenterOptions(
                    base_options=BaseOptions(model_asset_path=SEG_MODEL),
                    running_mode=vision.RunningMode.IMAGE,
                    output_confidence_masks=True, output_category_mask=False))
            except Exception as e:  # pragma: no cover - dépend de l'installation
                _load_errors['seg'] = str(e)
        if _landmarker is None and 'face' not in _load_errors:
            try:
                from mediapipe.tasks.python import vision, BaseOptions
                if not os.path.exists(FACE_MODEL):
                    raise FileNotFoundError(FACE_MODEL)
                _landmarker = vision.FaceLandmarker.create_from_options(vision.FaceLandmarkerOptions(
                    base_options=BaseOptions(model_asset_path=FACE_MODEL),
                    running_mode=vision.RunningMode.IMAGE, num_faces=20,
                    min_face_detection_confidence=0.4))
            except Exception as e:  # pragma: no cover
                _load_errors['face'] = str(e)


def models_status():
    _load_models()
    return {'segmentation': _segmenter is not None, 'visage': _landmarker is not None,
            'erreurs': dict(_load_errors)}


class Analysis:
    """Calcule à la demande (et met en cache) tous les masques utiles."""

    def __init__(self, rgb):
        _load_models()
        self.h, self.w = rgb.shape[:2]
        self.rgb = rgb
        self.warnings = []
        self._cache = {}
        scale = min(1.0, ANALYSIS_SIZE / max(self.h, self.w))
        self.scale = scale
        small = cv2.resize(rgb, (max(1, int(self.w * scale)), max(1, int(self.h * scale))),
                           interpolation=cv2.INTER_AREA) if scale < 1 else rgb
        self.small = small
        self.small_u8 = np.ascontiguousarray((np.clip(small, 0, 1) * 255 + 0.5).astype(np.uint8))
        self._seg_small = None
        self.faces = self._detect_faces()
        # « unité » de retouche : proportionnelle à la taille du visage,
        # pour que les réglages se comportent pareil sur toutes les photos.
        if self.faces:
            iods = [np.linalg.norm(f[RIGHT_IRIS_C] - f[LEFT_IRIS_C]) for f in self.faces]
            # photo de groupe : l'unité suit le visage « typique » (médiane),
            # pas le plus grand, sinon les petits visages seraient trop lissés
            iod = float(np.median(iods)) if len(iods) >= 3 else max(iods)
            self.unit = float(np.clip(iod / 60.0, 0.6, 12.0))
        else:
            self.unit = float(np.clip(max(self.h, self.w) / 1500.0, 0.6, 8.0))

    # ------------------------------------------------------------------ IA
    def _mp_image(self):
        import mediapipe as mp
        return mp.Image(image_format=mp.ImageFormat.SRGB, data=self.small_u8)

    def _detect_faces(self):
        if _landmarker is None:
            self.warnings.append("Modèle visage absent : les retouches des yeux, dents, lèvres et cernes sont désactivées.")
            return []
        try:
            res = _landmarker.detect(self._mp_image())
        except Exception as e:  # pragma: no cover
            self.warnings.append(f"Détection du visage impossible : {e}")
            return []
        faces = []
        sh, sw = self.small_u8.shape[:2]
        for lms in res.face_landmarks:
            pts = np.array([[p.x * sw, p.y * sh] for p in lms], np.float32) / self.scale
            faces.append(pts)
        faces = self._detect_faces_tiles(faces)
        if not faces and _segmenter is not None:
            faces = self._detect_faces_zoom()
        if not faces:
            self.warnings.append("Aucun visage détecté (visage de profil ou trop petit) : yeux, dents et cernes ignorés.")
        return faces

    def _detect_faces_tiles(self, faces):
        """Photo de groupe : 2e passage par morceaux qui se recouvrent, pris
        dans l'image en pleine définition, pour trouver les visages trop
        petits pour une détection d'ensemble (groupe, personnes au fond)."""
        import mediapipe as mp
        H, W = self.h, self.w
        if faces:
            iods = [np.linalg.norm(f[RIGHT_IRIS_C] - f[LEFT_IRIS_C]) for f in faces]
            if min(iods) > 0.035 * max(H, W) and len(faces) < 2:
                return faces                      # portrait : visage déjà bien vu
        T = int(min(H, W) * 0.55)
        if T < 64:
            return faces
        step = max(1, T // 2)
        ys = sorted(set(list(range(0, max(1, H - T), step)) + [max(0, H - T)]))
        xs = sorted(set(list(range(0, max(1, W - T), step)) + [max(0, W - T)]))
        if len(ys) * len(xs) > 60:                # garde-fou de durée
            return faces
        centers = [f.mean(0) for f in faces]
        out = list(faces)
        S = 768
        for y0 in ys:
            for x0 in xs:
                tile = self.rgb[y0:y0 + T, x0:x0 + T]
                k = S / float(max(tile.shape[:2]))
                t8 = np.ascontiguousarray((np.clip(cv2.resize(tile, None, fx=k, fy=k,
                                          interpolation=cv2.INTER_AREA if k < 1 else cv2.INTER_CUBIC),
                                          0, 1) * 255 + 0.5).astype(np.uint8))
                try:
                    res = _landmarker.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=t8))
                except Exception:
                    continue
                th, tw = t8.shape[:2]
                for lms in res.face_landmarks:
                    pts = np.array([[p.x * tw, p.y * th] for p in lms], np.float32) / k
                    pts += np.array([x0, y0], np.float32)
                    c = pts.mean(0)
                    iod = np.linalg.norm(pts[RIGHT_IRIS_C] - pts[LEFT_IRIS_C])
                    if iod < 6:
                        continue
                    # un visage déjà trouvé ne compte qu'une fois (même de profil) :
                    # on refuse tout nouveau visage qui chevauche un visage connu
                    bx0, by0 = pts.min(0)
                    bx1, by1 = pts.max(0)
                    dup = False
                    for g in out:
                        gx0, gy0 = g.min(0)
                        gx1, gy1 = g.max(0)
                        ix = max(0.0, min(bx1, gx1) - max(bx0, gx0))
                        iy = max(0.0, min(by1, gy1) - max(by0, gy0))
                        inter = ix * iy
                        small_ = min((bx1 - bx0) * (by1 - by0), (gx1 - gx0) * (gy1 - gy0))
                        if inter > 0.15 * max(small_, 1.0):
                            dup = True
                            break
                    if not dup and all(np.linalg.norm(c - c2) > 0.8 * iod for c2 in centers):
                        out.append(pts)
                        centers.append(c)
        return out

    def _detect_faces_zoom(self):
        """2e essai : on recadre sur la peau du visage trouvée par la
        segmentation et on cherche le visage en plus grand."""
        import mediapipe as mp
        try:
            fs = self.seg_small()[..., 3]
        except Exception:
            return []
        ys, xs = np.where(fs > 0.5)
        if len(ys) < 50:
            return []
        y0, y1, x0, x1 = ys.min(), ys.max(), xs.min(), xs.max()
        ph, pw = (y1 - y0) * 0.8 + 10, (x1 - x0) * 0.8 + 10
        sh, sw = fs.shape
        y0, y1 = int(max(0, y0 - ph)), int(min(sh, y1 + ph))
        x0, x1 = int(max(0, x0 - pw)), int(min(sw, x1 + pw))
        s = self.scale
        Y0, Y1, X0, X1 = int(y0 / s), int(y1 / s), int(x0 / s), int(x1 / s)
        crop = self.rgb[Y0:Y1, X0:X1]
        k = 768.0 / max(crop.shape[:2])
        cu8 = np.ascontiguousarray((np.clip(cv2.resize(crop, (max(1, int(crop.shape[1] * k)), max(1, int(crop.shape[0] * k))),
                                                       interpolation=cv2.INTER_AREA), 0, 1) * 255).astype(np.uint8))
        try:
            res = _landmarker.detect(mp.Image(image_format=mp.ImageFormat.SRGB, data=cu8))
        except Exception:
            return []
        out = []
        ch, cw = cu8.shape[:2]
        for lms in res.face_landmarks:
            pts = np.array([[p.x * cw, p.y * ch] for p in lms], np.float32) / k + np.array([X0, Y0], np.float32)
            out.append(pts)
        return out

    def seg_small(self):
        if self._seg_small is not None:
            return self._seg_small
        if _segmenter is not None:
            try:
                res = _segmenter.segment(self._mp_image())
                probs = np.stack([m.numpy_view().astype(np.float32) for m in res.confidence_masks], -1)
                if probs.ndim == 4:
                    probs = probs[..., 0, :]
                self._seg_small = probs
                return probs
            except Exception as e:  # pragma: no cover
                self.warnings.append(f"Segmentation impossible : {e}")
        else:
            self.warnings.append("Modèle de segmentation absent : détection de peau simplifiée.")
        self._seg_small = self._fallback_seg()
        return self._seg_small

    def _fallback_seg(self):
        """Secours sans IA : peau par couleur (YCrCb), personne ≈ tout."""
        ycc = cv2.cvtColor(self.small_u8, cv2.COLOR_RGB2YCrCb).astype(np.float32)
        cr, cb = ycc[..., 1], ycc[..., 2]
        skin = ((cr > 135) & (cr < 180) & (cb > 80) & (cb < 135)).astype(np.float32)
        skin = gblur(skin, 2)
        h, w = skin.shape
        probs = np.zeros((h, w, 6), np.float32)
        face = np.zeros((h, w), np.float32)
        for f in self.faces:
            poly = (f[FACE_OVAL] * self.scale).astype(np.int32)
            cv2.fillPoly(face, [poly], 1.0)
        probs[..., 3] = skin * np.maximum(face, 0.0 if self.faces else 1.0)
        probs[..., 2] = skin * (1 - probs[..., 3])
        probs[..., 0] = 0.0
        probs[..., 5] = 1 - probs[..., 2] - probs[..., 3]
        return probs

    # ------------------------------------------------------ masques plein format
    def _up(self, m_small, refine=True, r_factor=1.0):
        m = cv2.resize(m_small, (self.w, self.h), interpolation=cv2.INTER_LINEAR)
        if refine and self.scale < 1:
            guide = luminance(self.rgb)
            r = max(2, int(4 * r_factor / self.scale))
            m = guided_filter(guide, m, r, 1e-3)
        return np.clip(m, 0, 1).astype(np.float32)

    def mask(self, name):
        if name in self._cache:
            return self._cache[name]
        p = self.seg_small()
        idx = {'background': 0, 'hair': 1, 'body_skin': 2, 'face_skin': 3, 'clothes': 4, 'others': 5}
        if name in idx:
            m = self._up(p[..., idx[name]])
            if name in ('face_skin', 'body_skin'):
                # bord de la peau recalé sur la photo : voile, foulard, col,
                # manches ou mèches de couleur proche de la peau ne sont plus
                # pris dans la retouche (le masque IA déborde de plusieurs pixels)
                m = self._snap_skin_edge(m, face=(name == 'face_skin'))
        elif name == 'skin':
            m = np.clip(self.mask('face_skin') + self.mask('body_skin'), 0, 1)
        elif name == 'person':
            m = self._up(1 - p[..., 0], refine=True, r_factor=1.5)
        elif name == 'face_area':
            m = np.zeros((self.h, self.w), np.float32)
            for f in self.faces:
                cv2.fillPoly(m, [f[FACE_OVAL].astype(np.int32)], 1.0)
            m = feather(m, 2 * self.unit)
        elif name == 'features':  # yeux + bouche + sourcils (à protéger du lissage)
            m = np.zeros((self.h, self.w), np.float32)
            for f in self.faces:
                for poly in (RIGHT_EYE, LEFT_EYE, LIPS_OUTER, RIGHT_BROW, LEFT_BROW):
                    cv2.fillPoly(m, [f[poly].astype(np.int32)], 1.0)
            k = max(3, int(5 * self.unit)) | 1
            m = cv2.dilate(m, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
            m = feather(m, 2.0 * self.unit)
            m = np.maximum(m, self.nostril_mask())
            m = np.maximum(m, self.piercing_mask())
        else:
            raise KeyError(name)
        self._cache[name] = m
        return m

    def _snap_skin_edge(self, m, face=False):
        """Recale le bord d'un masque de peau sur les vrais contours :
        dans la bande incertaine, chaque pixel est comparé à la peau sûre
        voisine et à ce qui est sûrement autre chose (tissu, voile, mèches,
        fond). Ne fait que RETIRER (jamais ajouter) ; les trous fermés
        (ombre d'un œil, maquillage) sont rendus. Calcul à définition réduite
        (≈ 3 px par unité), puis appliqué au masque pleine définition."""
        try:
            u = self.unit
            h, w = m.shape
            if m.max() < 0.3:
                return m
            q = float(min(1.0, max(0.2, 3.0 / max(u, 1e-3))))
            sw, sh = max(1, int(round(w * q))), max(1, int(round(h * q)))
            rs = lambda a, it=cv2.INTER_AREA: cv2.resize(a, (sw, sh), interpolation=it) if q < 1 else a
            ms = rs(m)
            uq = u * q
            inside = (ms > 0.5).astype(np.uint8)
            din = cv2.distanceTransform(inside, cv2.DIST_L2, 5)
            Dp = 6.0 * uq
            band = (ms > 0.02) & (din < 3 * Dp)
            if not band.any():
                return m
            fg = ((din >= Dp) & (ms > 0.85)).astype(np.float32)
            bg = (ms < 0.3).astype(np.float32)
            ys, xs = np.nonzero(band)
            R = 8.0 * uq
            pad = int(3 * R) + 2
            y0, y1 = max(0, ys.min() - pad), min(sh, ys.max() + pad + 1)
            x0, x1 = max(0, xs.min() - pad), min(sw, xs.max() + pad + 1)
            small_rgb = self._rgb_at(q)
            lab = cv2.cvtColor(np.ascontiguousarray(small_rgb[y0:y1, x0:x1]).astype(np.float32), cv2.COLOR_RGB2LAB)
            lab[..., 0] *= 0.6
            F, B = fg[y0:y1, x0:x1], bg[y0:y1, x0:x1]
            wf = gblur(F, R) + 1e-4
            wb = gblur(B, R) + 1e-4
            df = np.zeros(F.shape, np.float32)
            db = np.zeros(F.shape, np.float32)
            for c in range(3):
                ch = lab[..., c]
                df += (ch - gblur(ch * F, R) / wf) ** 2
                db += (ch - gblur(ch * B, R) / wb) ** 2
            pr = db / (df + db + 1e-6)
            pr = np.where((wf > 0.02) & (wb > 0.02), pr, 1.0).astype(np.float32)
            pr = gblur(pr, max(0.5, 0.5 * uq))
            gate = np.ones((sh, sw), np.float32)
            gate[y0:y1, x0:x1] = np.clip((pr - 0.35) / 0.3, 0, 1)
            gate[~band] = 1.0
            if face and self.faces:
                # le visage ne s'étend pas loin au-delà de son ovale (voile, capuche)
                ov = np.zeros((sh, sw), np.uint8)
                fwm = 1.0
                for f in self.faces:
                    fw = float(np.ptp(f[:, 0])) * q
                    fwm = max(fwm, fw)
                    one = np.zeros((sh, sw), np.uint8)
                    cv2.fillPoly(one, [(f[FACE_OVAL] * q).astype(np.int32)], 1)
                    kk = int(0.09 * fw) * 2 + 1
                    ov = np.maximum(ov, cv2.dilate(one, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (kk, kk))))
                gate = gate * gblur(ov.astype(np.float32), 0.03 * fwm)
            # trous fermés entièrement entourés de peau gardée : rendus
            kept = (ms * gate) > 0.5
            hole = ((ms > 0.5) & ~kept).astype(np.uint8)
            n, labl, st, _ = cv2.connectedComponentsWithStats(hole, connectivity=4)
            if n > 1:
                ring = (cv2.dilate(hole, np.ones((3, 3), np.uint8)) > 0) & (hole == 0)
                lab_d = cv2.dilate(labl.astype(np.float32), np.ones((3, 3), np.uint8)).astype(np.int32)
                bad = np.bincount(lab_d[ring & ~kept], minlength=n)
                fill = bad == 0
                fill[0] = False
                if fill.any():
                    gate = np.maximum(gate, np.clip(gblur(fill[labl].astype(np.float32), 1.0) * 1.5, 0, 1))
            if q < 1:
                gate = cv2.resize(gate, (w, h), interpolation=cv2.INTER_LINEAR)
            return np.clip(m * gate, 0, 1).astype(np.float32)
        except Exception as e:  # pragma: no cover
            self.warnings.append(f"Bord de peau : {e}")
            return m

    def _rgb_at(self, q):
        key = ('_rgb_at', round(q, 4))
        if key not in self._cache:
            if q >= 1:
                self._cache[key] = self.rgb
            else:
                self._cache[key] = cv2.resize(self.rgb, (max(1, int(round(self.w * q))), max(1, int(round(self.h * q)))),
                                              interpolation=cv2.INTER_AREA)
        return self._cache[key]

    def nostril_mask(self):
        """Trous du nez (+ une petite marge) : la retouche de peau n'y entre pas."""
        key = '_nostrils'
        if key in self._cache:
            return self._cache[key]
        u = self.unit
        m = np.zeros((self.h, self.w), np.float32)
        for f in self.faces:
            geo = np.zeros((self.h, self.w), np.uint8)
            for poly in (RIGHT_NOSTRIL, LEFT_NOSTRIL):
                hull = cv2.convexHull(f[poly].astype(np.float32)).astype(np.int32)
                cv2.fillPoly(geo, [hull], 1)
            # zone de recherche : dessous du nez (les repères bougent un peu de 3/4)
            pts = f[RIGHT_NOSTRIL + LEFT_NOSTRIL + [1, 2, 94, 19, 141, 370]]
            x0, y0 = np.maximum(pts.min(0) - 4 * u, 0).astype(int)
            x1, y1 = np.minimum(pts.max(0) + 4 * u, [self.w, self.h]).astype(int)
            if x1 - x0 < 4 or y1 - y0 < 4:
                continue
            g = geo[y0:y1, x0:x1]
            kz = max(3, int(3 * u)) | 1
            zone = cv2.dilate(cv2.fillPoly(np.zeros_like(g), [cv2.convexHull((pts - [x0, y0]).astype(np.int32))], 1),
                              cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (kz, kz)))
            L = self.rgb[y0:y1, x0:x1].astype(np.float32) @ np.float32([0.299, 0.587, 0.114])
            ref = float(np.median(L[zone > 0])) if (zone > 0).any() else 0.0
            dark = np.clip((0.72 * ref - L) / max(0.22 * ref, 1e-3), 0, 1) * zone
            # garde les taches sombres reliées au trou (pas les pores isolés)
            dark = cv2.morphologyEx(dark, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (max(3, int(0.6 * u)) | 1,) * 2))
            kg = max(3, int(1.5 * u)) | 1
            geo_d = cv2.dilate(g, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (kg, kg))).astype(np.float32)
            sub = np.maximum(geo_d, cv2.dilate(dark, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (kg, kg))))
            m[y0:y1, x0:x1] = np.maximum(m[y0:y1, x0:x1], sub)
        if m.any():
            m = feather(m, 1.0 * u)
        self._cache[key] = m
        return m

    def piercing_mask(self):
        """Piercings, clous, petits bijoux posés sur la peau : un point de métal
        très lumineux, net, isolé (la brillance de la peau, elle, est diffuse et
        en grappe). La retouche (imperfections, lissage) ne les touche pas."""
        key = '_piercings'
        if key in self._cache:
            return self._cache[key]
        u = self.unit
        out = np.zeros((self.h, self.w), np.float32)
        try:
            sk = np.maximum(self.mask('face_skin'), self.mask('body_skin'))
            ys, xs = np.nonzero(sk > 0.5)
            if len(ys):
                pad = int(4 * u)
                y0, y1 = max(0, ys.min() - pad), min(self.h, ys.max() + pad + 1)
                x0, x1 = max(0, xs.min() - pad), min(self.w, xs.max() + pad + 1)
                L = self.rgb[y0:y1, x0:x1].astype(np.float32) @ np.float32([0.299, 0.587, 0.114])
                k = max(3, int(4 * u)) | 1
                th = L - cv2.morphologyEx(L, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
                G = cv2.morphologyEx(cv2.GaussianBlur(L, (0, 0), 0.7), cv2.MORPH_GRADIENT, np.ones((3, 3), np.uint8))
                # un bijou brille souvent en anneau : on réunit ses reflets
                cand = ((th > 0.3) & (sk[y0:y1, x0:x1] > 0.5) & (L > 0.72)).astype(np.uint8)
                kc = max(3, int(0.8 * u)) | 1
                cand = cv2.morphologyEx(cand, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (kc, kc)))
                n, lab, st, _ = cv2.connectedComponentsWithStats(cand, 8)
                for i in range(1, n):
                    bx, by, bw, bh, ar = st[i]
                    if ar < 0.8 * u * u or ar > 15 * u * u or max(bw, bh) > 5 * u or max(bw, bh) > 2.5 * min(bw, bh) + 2:
                        continue
                    r = max(bw, bh) / 2.0
                    pd = int(3 * r + 1.5 * u)
                    Y0, Y1, X0, X1 = max(0, by - pd), min(L.shape[0], by + bh + pd), max(0, bx - pd), min(L.shape[1], bx + bw + pd)
                    mm = lab[Y0:Y1, X0:X1] == i
                    own = float(th[Y0:Y1, X0:X1][mm].max())
                    kn = int(r + 1.2 * u) * 2 + 1
                    near = cv2.dilate(mm.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (kn, kn))) > 0
                    other = float(th[Y0:Y1, X0:X1][~near].max()) if (~near).any() else 0.0
                    lmax = float(L[Y0:Y1, X0:X1][mm].max())
                    fill = ar / float(bw * bh)
                    gmax = float(G[Y0:Y1, X0:X1][near].max())
                    if own > 0.45 and lmax > 0.8 and other < 0.7 * own and fill > 0.12 and gmax > 0.25:
                        kk = int(r + 1.0 * u) * 2 + 1
                        blob = cv2.dilate(mm.astype(np.uint8), cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (kk, kk)))
                        sub = out[y0 + Y0:y0 + Y1, x0 + X0:x0 + X1]
                        np.maximum(sub, blob.astype(np.float32), out=sub)
                if out.any():
                    out = feather(out, 0.7 * u)
        except Exception as e:  # pragma: no cover
            self.warnings.append(f"Piercings : {e}")
        self._cache[key] = out
        return out

    def skin_retouch_mask(self):
        """Peau à retoucher : peau détectée, sans yeux/bouche/sourcils."""
        m = self.mask('skin') * (1 - self.mask('features'))
        return feather(m, 1.0 * self.unit)

    # ------------------------------------------------------ zones du visage
    def poly_mask(self, polys, sigma=0.0, dilate=0):
        m = np.zeros((self.h, self.w), np.float32)
        for poly in polys:
            cv2.fillPoly(m, [np.round(poly).astype(np.int32)], 1.0)
        if dilate > 0:
            k = int(dilate) * 2 + 1
            m = cv2.dilate(m, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
        if sigma > 0:
            m = feather(m, sigma)
        return m

    def eyes(self, f):
        return [f[RIGHT_EYE], f[LEFT_EYE]]

    def iris_circles(self, f):
        out = []
        for c, ring in ((RIGHT_IRIS_C, RIGHT_IRIS), (LEFT_IRIS_C, LEFT_IRIS)):
            ctr = f[c]
            r = float(np.mean(np.linalg.norm(f[ring] - ctr, axis=1)))
            out.append((ctr, r))
        return out

    def under_eye_polys(self, f):
        polys = []
        for lid, eye in ((RIGHT_LOWER_LID, RIGHT_EYE), (LEFT_LOWER_LID, LEFT_EYE)):
            pts = f[lid]
            eye_pts = f[eye]
            eh = max(2.0, eye_pts[:, 1].max() - eye_pts[:, 1].min())
            ew = eye_pts[:, 0].max() - eye_pts[:, 0].min()
            top = pts + np.array([0, 0.25 * eh], np.float32)
            bottom = pts[::-1] + np.array([0, 0.25 * eh + max(1.6 * eh, 0.32 * ew)], np.float32)
            # léger rétrécissement aux coins
            bottom[:, 0] = (bottom[:, 0] - bottom[:, 0].mean()) * 0.85 + bottom[:, 0].mean()
            polys.append(np.vstack([top, bottom]))
        return polys

    def secondary_people(self):
        """Personnes en arrière-plan : composantes du masque « personne »
        autres que le sujet principal (le plus grand, ou celui du visage principal)."""
        person = (self.mask('person') > 0.5).astype(np.uint8)
        n, lab, stats, _ = cv2.connectedComponentsWithStats(person, connectivity=8)
        if n <= 2:
            return np.zeros((self.h, self.w), np.float32)
        main = 1 + int(np.argmax(stats[1:, cv2.CC_STAT_AREA]))
        if self.faces:
            big = max(self.faces, key=lambda f: np.ptp(f[:, 0]))
            cx, cy = big[1].astype(int)
            if 0 <= cy < self.h and 0 <= cx < self.w and lab[cy, cx] > 0:
                main = int(lab[cy, cx])
        min_area = 0.002 * self.h * self.w
        out = np.zeros((self.h, self.w), np.float32)
        for i in range(1, n):
            if i != main and stats[i, cv2.CC_STAT_AREA] > min_area:
                out[lab == i] = 1.0
        k = max(5, int(0.01 * max(self.h, self.w))) | 1
        return cv2.dilate(out, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (k, k)))
