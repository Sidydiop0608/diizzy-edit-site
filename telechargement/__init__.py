"""Moteur de retouche Éclat."""
# OpenCV 5 n'accepte plus que des noyaux 8 bits pour erode / dilate /
# morphologyEx (OpenCV 4 acceptait aussi les autres types). On convertit
# le noyau automatiquement : le moteur fonctionne avec OpenCV 4 ET 5.
import numpy as _np
import cv2 as _cv2


def _k8(k):
    if k is None:
        return k
    try:
        a = _np.asarray(k)
        if a.dtype != _np.uint8:
            a = (a != 0).astype(_np.uint8) if a.dtype == _np.bool_ else _np.clip(_np.rint(a), 0, 255).astype(_np.uint8)
        return a
    except Exception:
        return k


def _wrap(fn, pos):
    if getattr(fn, '_dz_k8', False):
        return fn

    def w(*args, **kw):
        if 'kernel' in kw:
            kw['kernel'] = _k8(kw['kernel'])
        elif len(args) > pos:
            args = list(args)
            args[pos] = _k8(args[pos])
        return fn(*args, **kw)
    w._dz_k8 = True
    return w


_cv2.erode = _wrap(_cv2.erode, 1)
_cv2.dilate = _wrap(_cv2.dilate, 1)
_cv2.morphologyEx = _wrap(_cv2.morphologyEx, 2)
