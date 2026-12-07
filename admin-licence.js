/* Diizzy Edit — signature des licences (Ed25519, RFC 8032), identique à l'outil vendeur Python.
   La clé privée est lue depuis ton ordinateur, gardée en mémoire et jamais envoyée sur Internet. */
(function (root) {
  'use strict';
  const p = 2n ** 255n - 19n;
  const L = 2n ** 252n + 27742317777372353535851937790883648493n;
  const mod = (a, m = p) => { const r = a % m; return r >= 0n ? r : r + m; };
  const pw = (b, e, m = p) => { let r = 1n; b = mod(b, m); while (e > 0n) { if (e & 1n) r = r * b % m; b = b * b % m; e >>= 1n; } return r; };
  const inv = (x) => pw(x, p - 2n);
  const d = mod(-121665n * inv(121666n));
  const I = pw(2n, (p - 1n) / 4n);

  function xrecover(y) {
    const xx = mod((y * y - 1n) * inv(d * y * y + 1n));
    let x = pw(xx, (p + 3n) / 8n);
    if (mod(x * x - xx) !== 0n) x = x * I % p;
    if (mod(x * x - xx) !== 0n) return null;
    return x;
  }
  const By = mod(4n * inv(5n));
  let Bx = xrecover(By); if (Bx & 1n) Bx = p - Bx;
  const B = [Bx, By, 1n, Bx * By % p];

  function add(P, Q) {
    const [x1, y1, z1, t1] = P, [x2, y2, z2, t2] = Q;
    const a = mod((y1 - x1) * (y2 - x2)), b = mod((y1 + x1) * (y2 + x2));
    const c = mod(t1 * 2n * d * t2), dd = mod(z1 * 2n * z2);
    const e = b - a, f = dd - c, g = dd + c, h = b + a;
    return [mod(e * f), mod(g * h), mod(f * g), mod(e * h)];
  }
  function mul(s, P) { let Q = [0n, 1n, 1n, 0n]; while (s > 0n) { if (s & 1n) Q = add(Q, P); P = add(P, P); s >>= 1n; } return Q; }
  const leToInt = (b) => { let n = 0n; for (let i = b.length - 1; i >= 0; i--) n = (n << 8n) + BigInt(b[i]); return n; };
  const intToLe = (n, len) => { const o = new Uint8Array(len); for (let i = 0; i < len; i++) { o[i] = Number(n & 255n); n >>= 8n; } return o; };
  function enc(P) { const zi = inv(P[2]); const x = P[0] * zi % p, y = P[1] * zi % p; return intToLe(y | ((x & 1n) << 255n), 32); }
  function dec(s) {
    if (s.length !== 32) return null;
    let y = leToInt(s); const sign = y >> 255n; y &= (1n << 255n) - 1n;
    if (y >= p) return null;
    let x = xrecover(y); if (x === null || (x === 0n && sign)) return null;
    if ((x & 1n) !== sign) x = p - x;
    return [x, y, 1n, x * y % p];
  }
  const eq = (P, Q) => mod(P[0] * Q[2] - Q[0] * P[2]) === 0n && mod(P[1] * Q[2] - Q[1] * P[2]) === 0n;
  const cat = (...a) => { const o = new Uint8Array(a.reduce((s, x) => s + x.length, 0)); let k = 0; for (const x of a) { o.set(x, k); k += x.length; } return o; };
  const H = async (m) => new Uint8Array(await root.crypto.subtle.digest('SHA-512', m));

  async function secret(seed) {
    const h = await H(seed); let a = leToInt(h.slice(0, 32));
    a &= (1n << 254n) - 8n; a |= 1n << 254n;
    return [a, h.slice(32)];
  }
  async function publicKey(seed) { const [a] = await secret(seed); return enc(mul(a, B)); }
  async function sign(seed, msg) {
    const [a, prefix] = await secret(seed); const A = enc(mul(a, B));
    const r = leToInt(await H(cat(prefix, msg))) % L; const R = enc(mul(r, B));
    const k = leToInt(await H(cat(R, A, msg))) % L;
    return cat(R, intToLe((r + k * a) % L, 32));
  }
  async function verify(pub, msg, sig) {
    if (sig.length !== 64) return false;
    const A = dec(pub), R = dec(sig.slice(0, 32)); if (!A || !R) return false;
    const S = leToInt(sig.slice(32)); if (S >= L) return false;
    const k = leToInt(await H(cat(sig.slice(0, 32), pub, msg))) % L;
    return eq(mul(S, B), add(R, mul(k, A)));
  }

  // ------------------------------------------------------------ format des licences
  const PUBLIC_KEY_HEX = 'bad7a7d833a1c0ff8be3541112c0df61a2dd6a3cad6f8d75e0a100d815a095ee';
  const PREFIX = 'DZE1-';
  const hexToBytes = (h) => { h = h.trim(); if (!/^[0-9a-fA-F]{64}$/.test(h)) throw new Error('format'); const o = new Uint8Array(32); for (let i = 0; i < 32; i++) o[i] = parseInt(h.substr(i * 2, 2), 16); return o; };
  const bytesToHex = (b) => Array.from(b, (x) => x.toString(16).padStart(2, '0')).join('');
  const PUB = hexToBytes(PUBLIC_KEY_HEX);
  const b64u = (b) => { let s = ''; for (const x of b) s += String.fromCharCode(x); return root.btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); };
  const b64uDec = (s) => { s = s.replace(/-/g, '+').replace(/_/g, '/'); s += '='.repeat((4 - s.length % 4) % 4); const bin = root.atob(s); return Uint8Array.from(bin, (c) => c.charCodeAt(0)); };
  const utf8 = (s) => new TextEncoder().encode(s);

  async function loadSeed(text) {
    const seed = hexToBytes(text);
    const pub = await publicKey(seed);
    if (bytesToHex(pub) !== PUBLIC_KEY_HEX) throw new Error('mismatch');
    return seed;
  }
  async function makeKey(seed, nom, contact, code, date, expire) {
    const clean = (s) => String(s || '').replace(/\|/g, ' ');
    const f = [expire ? 'v2' : 'v1', clean(nom), clean(contact), code || '*', date]; if (expire) f.push(expire);
    const msg = utf8(f.join('|'));
    return PREFIX + b64u(cat(msg, await sign(seed, msg)));
  }
  async function checkKey(key) {
    key = String(key || '').replace(/\s+/g, '');
    if (!key.startsWith(PREFIX)) return { ok: false, msg: 'La clé doit commencer par DZE1-.' };
    let raw; try { raw = b64uDec(key.slice(PREFIX.length)); } catch (e) { return { ok: false, msg: 'Clé illisible : copie-la en entier.' }; }
    if (raw.length < 70) return { ok: false, msg: 'Clé incomplète : copie-la en entier.' };
    const msg = raw.slice(0, -64), sig = raw.slice(-64);
    if (!(await verify(PUB, msg, sig))) return { ok: false, msg: 'Clé fausse : elle n’a pas été signée par Diizzy Studio.' };
    const parts = new TextDecoder().decode(msg).split('|');
    if (parts.length === 5 && parts[0] === 'v1') return { ok: true, nom: parts[1], contact: parts[2], code: parts[3], date: parts[4] };
    if (parts.length === 6 && parts[0] === 'v2') return { ok: true, nom: parts[1], contact: parts[2], code: parts[3], date: parts[4], expire: parts[5] };
    return { ok: false, msg: 'Clé invalide.' };
  }

  // Signature des requêtes admin : le serveur vérifie avec la clé publique (il n'a jamais la clé privée).
  async function authHeader(seed, method, path, body) {
    const hb = new Uint8Array(await root.crypto.subtle.digest('SHA-256', utf8(body || '')));
    const nonce = b64u(root.crypto.getRandomValues(new Uint8Array(16)));
    const payload = utf8(JSON.stringify({ ts: Date.now(), n: nonce, m: method, p: path, h: bytesToHex(hb) }));
    return 'DZ ' + b64u(payload) + '.' + b64u(await sign(seed, payload));
  }

  root.DZLicence = { loadSeed, makeKey, checkKey, authHeader, _test: { publicKey, sign, verify, hexToBytes, bytesToHex } };
})(typeof window !== 'undefined' ? window : globalThis);
