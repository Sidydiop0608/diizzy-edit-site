"""Licence à vie Diizzy Edit.

Une clé de licence = texte signé (Ed25519) par Diizzy Studio :
    v1|nom|email|code_ordinateur|date
Le code ordinateur lie la licence à UN ordinateur (« * » = tous les ordinateurs).
Le moteur refuse toute retouche sans licence valide pour cet ordinateur.
Seule la CLÉ PUBLIQUE est ici : impossible de fabriquer une clé sans la clé
privée, qui reste chez le vendeur (outil GENERER_LICENCE).
"""
import base64
import hashlib
import os
import re
import platform
import subprocess

# ---------------------------------------------------------------- Ed25519 (RFC 8032, pur Python)
_p = 2 ** 255 - 19
_L = 2 ** 252 + 27742317777372353535851937790883648493
_d = -121665 * pow(121666, _p - 2, _p) % _p
_I = pow(2, (_p - 1) // 4, _p)


def _H(m):
    return hashlib.sha512(m).digest()


def _inv(x):
    return pow(x, _p - 2, _p)


def _xrecover(y):
    xx = (y * y - 1) * _inv(_d * y * y + 1)
    x = pow(xx, (_p + 3) // 8, _p)
    if (x * x - xx) % _p != 0:
        x = (x * _I) % _p
    if (x * x - xx) % _p != 0:
        return None
    return x


_By = 4 * _inv(5) % _p
_Bx = _xrecover(_By)
if _Bx % 2:
    _Bx = _p - _Bx
_B = (_Bx, _By, 1, _Bx * _By % _p)


def _add(P, Q):
    x1, y1, z1, t1 = P
    x2, y2, z2, t2 = Q
    a = (y1 - x1) * (y2 - x2) % _p
    b = (y1 + x1) * (y2 + x2) % _p
    c = t1 * 2 * _d * t2 % _p
    dd = z1 * 2 * z2 % _p
    e, f, g, h = b - a, dd - c, dd + c, b + a
    return (e * f % _p, g * h % _p, f * g % _p, e * h % _p)


def _mul(s, P):
    Q = (0, 1, 1, 0)
    while s > 0:
        if s & 1:
            Q = _add(Q, P)
        P = _add(P, P)
        s >>= 1
    return Q


def _enc(P):
    x, y, z, _ = P
    zi = _inv(z)
    x, y = x * zi % _p, y * zi % _p
    return int.to_bytes(y | ((x & 1) << 255), 32, 'little')


def _dec(s):
    if len(s) != 32:
        return None
    y = int.from_bytes(s, 'little')
    sign = y >> 255
    y &= (1 << 255) - 1
    if y >= _p:
        return None
    x = _xrecover(y)
    if x is None or (x == 0 and sign):
        return None
    if (x & 1) != sign:
        x = _p - x
    return (x, y, 1, x * y % _p)


def _eq(P, Q):
    x1, y1, z1, _ = P
    x2, y2, z2, _ = Q
    return (x1 * z2 - x2 * z1) % _p == 0 and (y1 * z2 - y2 * z1) % _p == 0


def _secret_scalar(seed):
    h = _H(seed)
    a = int.from_bytes(h[:32], 'little')
    a &= (1 << 254) - 8
    a |= 1 << 254
    return a, h[32:]


def public_key(seed):
    a, _ = _secret_scalar(seed)
    return _enc(_mul(a, _B))


def sign(seed, msg):
    a, prefix = _secret_scalar(seed)
    A = _enc(_mul(a, _B))
    r = int.from_bytes(_H(prefix + msg), 'little') % _L
    R = _enc(_mul(r, _B))
    k = int.from_bytes(_H(R + A + msg), 'little') % _L
    S = (r + k * a) % _L
    return R + int.to_bytes(S, 32, 'little')


def verify(pub, msg, sig):
    if len(sig) != 64:
        return False
    A = _dec(pub)
    R = _dec(sig[:32])
    if A is None or R is None:
        return False
    S = int.from_bytes(sig[32:], 'little')
    if S >= _L:
        return False
    k = int.from_bytes(_H(sig[:32] + pub + msg), 'little') % _L
    return _eq(_mul(S, _B), _add(R, _mul(k, A)))


# ---------------------------------------------------------------- licence
# Clé publique Diizzy Studio (la clé privée n'est JAMAIS distribuée)
PUBLIC_KEY = bytes.fromhex('bad7a7d833a1c0ff8be3541112c0df61a2dd6a3cad6f8d75e0a100d815a095ee')
PREFIX = 'DZE1-'

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))  # dossier EclatRetouche
LICENCE_FILE = os.path.join(ROOT, 'licence.txt')


def _raw_machine_id():
    try:
        if os.name == 'nt':
            import winreg
            k = winreg.OpenKey(winreg.HKEY_LOCAL_MACHINE, r'SOFTWARE\Microsoft\Cryptography', 0,
                               winreg.KEY_READ | getattr(winreg, 'KEY_WOW64_64KEY', 0))
            return str(winreg.QueryValueEx(k, 'MachineGuid')[0])
        if platform.system() == 'Darwin':
            out = subprocess.run(['ioreg', '-rd1', '-c', 'IOPlatformExpertDevice'],
                                 capture_output=True, text=True, timeout=10).stdout
            for line in out.splitlines():
                if 'IOPlatformUUID' in line:
                    return line.split('"')[-2]
        for p in ('/etc/machine-id', '/var/lib/dbus/machine-id'):
            if os.path.exists(p):
                return open(p).read().strip()
    except Exception:
        pass
    return platform.node()


def machine_code():
    """Code court de cet ordinateur, à envoyer au vendeur (ex. 7F3A-91C2-0B5E)."""
    h = hashlib.sha256(('diizzy-edit|' + _raw_machine_id()).encode('utf-8')).hexdigest().upper()
    return '-'.join(h[i:i + 4] for i in (0, 4, 8))


def _b64d(s):
    s = s.strip()
    return base64.urlsafe_b64decode(s + '=' * (-len(s) % 4))


def make_key(seed, nom, email, code, date, expire=None):
    """Utilisé uniquement par l'outil du vendeur. expire='AAAA-MM-JJ' = licence d'essai (dernier jour inclus)."""
    champs = ['v2' if expire else 'v1', nom.replace('|', ' '), email.replace('|', ' '), code or '*', date]
    if expire:
        champs.append(expire)
    msg = '|'.join(champs).encode('utf-8')
    raw = msg + sign(seed, msg)
    return PREFIX + base64.urlsafe_b64encode(raw).decode('ascii').rstrip('=')


# ------------------------------------------------------------ heure protégée
# On garde l'heure la plus récente déjà vue : reculer l'horloge de l'ordinateur ne prolonge pas un essai.
VU_FILE = os.path.join(ROOT, 'licence_vu.txt')


def _maintenant():
    """Heure UTC actuelle (datetime), jamais plus tôt que la dernière heure vue."""
    import datetime
    now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None, microsecond=0)
    vu = None
    try:
        vu = datetime.datetime.fromisoformat(open(VU_FILE, encoding='utf-8').read().strip()[:19])
    except Exception:
        pass
    if vu and vu > now:
        return vu
    try:
        with open(VU_FILE, 'w', encoding='utf-8') as f:
            f.write(now.isoformat())
    except Exception:
        pass
    return now


def _fin(expire):
    """Fin d'essai : 'AAAA-MM-JJTHH:MMZ' (heure UTC précise) ou 'AAAA-MM-JJ' (fin de journée)."""
    import datetime
    if len(expire) == 10:
        return datetime.datetime.fromisoformat(expire) + datetime.timedelta(days=1)
    return datetime.datetime.fromisoformat(expire.rstrip('Z')[:16])


def _date_fr(dt):
    mois = ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre']
    import datetime
    loc = dt.replace(tzinfo=datetime.timezone.utc).astimezone()
    return '%d %s %d à %02dh%02d' % (loc.day, mois[loc.month - 1], loc.year, loc.hour, loc.minute)


def check_key(key, code=None, lie=False):
    """Renvoie (ok, infos|message)."""
    key = ''.join(str(key or '').split())
    if not key.startswith(PREFIX):
        return False, 'Clé de licence invalide (elle doit commencer par DZE1-).'
    try:
        raw = _b64d(key[len(PREFIX):])
    except Exception:
        return False, 'Clé de licence illisible : copiez-la en entier.'
    if len(raw) < 70:
        return False, 'Clé de licence incomplète : copiez-la en entier.'
    msg, sig = raw[:-64], raw[-64:]
    if not verify(PUBLIC_KEY, msg, sig):
        return False, 'Clé de licence invalide.'
    parts = msg.decode('utf-8', 'replace').split('|')
    if len(parts) == 5 and parts[0] == 'v1':
        _, nom, email, lic_code, date = parts
        expire = None
    elif len(parts) == 6 and parts[0] == 'v2' and len(parts[5]) in (10, 17):
        _, nom, email, lic_code, date, expire = parts
    else:
        return False, 'Clé de licence invalide.'
    code = code or machine_code()
    if lic_code != '*' and lic_code.upper() != code.upper():
        return False, ('Cette licence appartient à un autre ordinateur. Code de cet ordinateur : %s' % code)
    info = {'nom': nom, 'email': email, 'ordinateur': lic_code, 'date': date, 'type': 'Licence à vie'}
    if lic_code == '*' and lie is not False:
        # clé sans ordinateur (essai ou licence à vie) : liée en ligne au 1er ordinateur qui l'active
        if expire and not lie:
            return False, "Activez votre clé d'essai (connexion Internet nécessaire)."
        if lie and lie.upper() != code.upper():
            return False, ("Cette clé a été activée sur un autre ordinateur (1 licence = 1 ordinateur). "
                           "Écrivez à Diizzy Studio si vous avez changé d'ordinateur.")
    if expire:
        try:
            fin = _fin(expire)
        except Exception:
            return False, 'Clé de licence invalide.'
        reste = (fin - _maintenant()).total_seconds()
        if reste <= 0:
            return False, ("Votre licence d'essai a pris fin le %s. Merci pour vos tests ! "
                           "Pour continuer, obtenez la licence à vie avec le bouton ci-dessous." % _date_fr(fin))
        import math
        info.update({'type': "Licence d'essai", 'expire': expire, 'fin': _date_fr(fin),
                     'jours_restants': math.ceil(reste / 86400), 'heures_restantes': math.ceil(reste / 3600)})
    return True, info


SITE_ACTIVATION = 'https://diizzyedit.com/api/activation'
# adresse de secours (même site), utilisée si la première ne répond pas
SITE_ACTIVATION_SECOURS = 'https://diizzy-edit-site.netlify.app/api/activation'


def _activer_en_ligne(key, code, court=None):
    """Lie une clé d'essai au premier ordinateur qui l'active (vérifié par le site Diizzy Edit)."""
    import json as _json
    import ssl
    import urllib.request
    import urllib.error
    data = _json.dumps({'court': court, 'code': code} if court else {'cle': key, 'code': code}).encode('utf-8')
    contextes = [None]
    try:
        import certifi
        contextes.append(ssl.create_default_context(cafile=certifi.where()))
    except Exception:
        pass
    if os.path.exists('/etc/ssl/cert.pem'):
        contextes.append(ssl.create_default_context(cafile='/etc/ssl/cert.pem'))
    derniere = None
    for url, ctx in [(u, c) for u in (SITE_ACTIVATION, SITE_ACTIVATION_SECOURS) for c in contextes]:
        req = urllib.request.Request(url, data=data, method='POST',
                                     headers={'Content-Type': 'application/json', 'User-Agent': 'DiizzyEdit/1.0'})
        try:
            with urllib.request.urlopen(req, timeout=20, context=ctx) as r:
                rep = _json.loads(r.read().decode('utf-8') or '{}')
                if court:
                    return bool(rep.get('ok')), (rep.get('cle') or '') if rep.get('ok') else (rep.get('erreur') or '')
                return bool(rep.get('ok')), rep.get('erreur') or ''
        except urllib.error.HTTPError as e:
            try:
                rep = _json.loads(e.read().decode('utf-8') or '{}')
            except Exception:
                rep = {}
            return False, rep.get('erreur') or ("Activation refusée (erreur %s)." % e.code)
        except Exception as e:  # pas d'Internet, certificat…
            derniere = e
            continue
    return False, ("Connexion Internet nécessaire pour activer ce code. "
                   "Vérifiez votre connexion puis réessayez. (%s)" % type(derniere).__name__)


def _lire_fichier():
    """Renvoie (clé, ordinateur lié) depuis licence.txt."""
    try:
        lignes = open(LICENCE_FILE, encoding='utf-8').read().splitlines()
    except Exception:
        return '', None
    key = lignes[0] if lignes else ''
    lie = None
    for l in lignes[1:]:
        if l.startswith('lie:'):
            lie = l[4:].strip()
    return key, lie


_cache = {'mtime': None, 'res': (False, 'Aucune licence activée.')}


def status():
    """Statut de la licence installée (mis en cache tant que le fichier ne change pas)."""
    try:
        mt = os.path.getmtime(LICENCE_FILE)
    except OSError:
        return False, 'Aucune licence activée.'
    if _cache['mtime'] != mt:
        key, lie = _lire_fichier()
        _cache['key'], _cache['lie'] = key, (lie or '')
        _cache['res'] = check_key(key, lie=_cache['lie'])
        _cache['mtime'] = mt
    ok, info = _cache['res']
    if ok and isinstance(info, dict) and info.get('expire'):
        # licence d'essai : la date de fin est revérifiée à chaque utilisation
        _cache['res'] = check_key(_cache.get('key', ''), lie=_cache.get('lie', ''))
    return _cache['res']


COURT_RE = re.compile(r'^DZ[A-HJ-NP-Z2-9]{12}$')


def _court(texte):
    """'dz-k7qm 4xpa-9trw' -> 'DZ-K7QM-4XPA-9TRW' (ou None si ce n'est pas un code court)."""
    r = re.sub(r'[^A-Z0-9]', '', str(texte or '').upper())
    if not COURT_RE.match(r):
        return None
    return 'DZ-%s-%s-%s' % (r[2:6], r[6:10], r[10:14])


def activate(key):
    texte = str(key or '').strip()
    court = _court(texte)
    lie = None
    if court:
        # code court : le site Diizzy Edit renvoie la vraie clé signée (et lie un essai à cet ordinateur)
        code = machine_code()
        ok, rep = _activer_en_ligne(None, code, court=court)
        if not ok:
            return False, rep
        key = rep
        ok, info = check_key(key)
        if not ok:
            return ok, info
        if info.get('ordinateur') == '*':
            lie = code
    else:
        key = ''.join(texte.split())
        ok, info = check_key(key)
        if not ok:
            return ok, info
        if info.get('ordinateur') == '*':
            code = machine_code()
            en_ligne, msg = _activer_en_ligne(key, code)
            if not en_ligne:
                return False, msg
            lie = code
    with open(LICENCE_FILE, 'w', encoding='utf-8') as f:
        f.write(key + ('\nlie:' + lie if lie else ''))
    _cache['mtime'] = None
    return status()
