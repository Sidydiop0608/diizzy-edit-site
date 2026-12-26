// Diizzy Edit — code commun du serveur (Netlify Functions + Netlify Blobs).
// Aucune clé privée ici : le serveur ne connaît que la CLÉ PUBLIQUE et vérifie les signatures.
import crypto from 'node:crypto';
import { getStore } from '@netlify/blobs';

export const PUBLIC_KEY_HEX = 'bad7a7d833a1c0ff8be3541112c0df61a2dd6a3cad6f8d75e0a100d815a095ee';
const b64u = (buf) => Buffer.from(buf).toString('base64url');
const PUB = crypto.createPublicKey({ key: { kty: 'OKP', crv: 'Ed25519', x: b64u(Buffer.from(PUBLIC_KEY_HEX, 'hex')) }, format: 'jwk' });

export const db = () => getStore({ name: 'diizzy', consistency: 'strong' });
export const visitsDb = () => getStore('visites');

export const sha256 = (s) => crypto.createHash('sha256').update(s).digest('hex');
export const rid = (n = 12) => crypto.randomBytes(n).toString('base64url');
export const verifySig = (msg, sig) => { try { return sig.length === 64 && crypto.verify(null, msg, PUB, sig); } catch (e) { return false; } };

const SEC_HEADERS = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Type': 'application/json; charset=utf-8' };
export const json = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: SEC_HEADERS });
export const fail = (msg, status = 400) => json({ ok: false, erreur: msg }, status);

// Les appels doivent venir du site lui-même (pas d'un autre site).
export function sameOrigin(req) {
  const o = req.headers.get('origin'); if (!o) return true;
  try { return new URL(o).host === new URL(req.url).host; } catch (e) { return false; }
}

// ---------------------------------------------------------------- licences
export function checkKey(key) {
  key = String(key || '').replace(/\s+/g, '');
  if (!key.startsWith('DZE1-')) return null;
  let raw; try { raw = Buffer.from(key.slice(5), 'base64url'); } catch (e) { return null; }
  if (raw.length < 70) return null;
  const msg = raw.subarray(0, raw.length - 64), sig = raw.subarray(raw.length - 64);
  if (!verifySig(msg, sig)) return null;
  const p = msg.toString('utf8').split('|');
  if (p.length === 5 && p[0] === 'v1') return { nom: p[1], contact: p[2], code: p[3], date: p[4], cle: key };
  if (p.length === 6 && p[0] === 'v2' && /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}Z)?$/.test(p[5])) return { nom: p[1], contact: p[2], code: p[3], date: p[4], expire: p[5], cle: key };
  return null;
}

// ---------------------------------------------------------------- authentification admin
// Chaque requête admin est signée avec la clé privée (chargée seulement dans le navigateur du vendeur).
// En-tête : Authorization: DZ <payload base64url>.<signature base64url>
// payload = {"ts":…, "n": nonce, "m": méthode, "p": chemin, "h": sha256(corps)}
export async function adminAuth(req, bodyText) {
  const h = req.headers.get('authorization') || '';
  const m = /^DZ ([A-Za-z0-9_-]+)\.([A-Za-z0-9_-]+)$/.exec(h);
  if (!m) return 'Connexion admin requise.';
  const payloadBuf = Buffer.from(m[1], 'base64url'), sig = Buffer.from(m[2], 'base64url');
  if (!verifySig(payloadBuf, sig)) return 'Signature admin invalide.';
  let p; try { p = JSON.parse(payloadBuf.toString('utf8')); } catch (e) { return 'Signature admin invalide.'; }
  const u = new URL(req.url);
  if (Math.abs(Date.now() - Number(p.ts)) > 5 * 60 * 1000) return 'Requête expirée : vérifie l’heure de ton ordinateur.';
  if (p.m !== req.method || p.p !== u.pathname + u.search || p.h !== sha256(bodyText || '')) return 'Requête admin modifiée.';
  if (!/^[A-Za-z0-9_-]{8,40}$/.test(String(p.n))) return 'Requête admin invalide.';
  const store = db(), nk = 'nonce/' + p.n;
  if (await store.get(nk)) return 'Requête déjà utilisée.';
  await store.set(nk, String(p.ts));
  return null;
}

// ---------------------------------------------------------------- limite d'abus (par adresse IP, anonymisée)
export async function rateLimit(context, name, max, windowMin, peek = false) {
  const ip = (context && context.ip) || 'inconnu';
  const bucket = Math.floor(Date.now() / (windowMin * 60000));
  const key = `rl/${name}/${sha256(ip + '|' + name).slice(0, 20)}/${bucket}`;
  const store = db();
  const n = Number(await store.get(key)) || 0;
  if (n >= max) return false;
  if (!peek) await store.set(key, String(n + 1));
  return true;
}

export async function siteSalt() {
  const store = db();
  let s = await store.get('config/sel');
  if (!s) { s = rid(24); await store.set('config/sel', s); }
  return s;
}

export const DEFAULT_CONFIG = { prix: 15200, msg: '' };

// ---------------------------------------------------------------- codes promo (créés par le vendeur dans l'admin)
export const PROMO_RE = /^[A-Z0-9][A-Z0-9-]{2,23}$/;
export const normPromo = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9-]/g, '').slice(0, 24);
export async function getPromo(code) {
  code = normPromo(code); if (!PROMO_RE.test(code)) return null;
  return (await db().get('promo/' + code, { type: 'json' })) || null;
}
export function promoValide(p) {
  if (!p || !p.actif) return false;
  if (p.max > 0 && (p.used || 0) >= p.max) return false;
  if (p.fin && p.fin < new Date().toISOString().slice(0, 10)) return false;
  return true;
}
export async function getConfig() { return Object.assign({}, DEFAULT_CONFIG, (await db().get('config/reglages', { type: 'json' })) || {}); }

export const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
export const CODE_RE = /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/;

// ---------------------------------------------------------------- codes courts (ex. DZ-K7QM-4XPA-9TRW)
// Le code court n'est qu'une étiquette : il renvoie vers la vraie clé signée, gardée sur le serveur.
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export const COURT_RE = /^DZ-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}-[A-HJ-NP-Z2-9]{4}$/;
export function normCourt(s) {
  const r = String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^DZ/, '');
  if (r.length !== 12) return '';
  const c = 'DZ-' + r.slice(0, 4) + '-' + r.slice(4, 8) + '-' + r.slice(8);
  return COURT_RE.test(c) ? c : '';
}
export async function makeCourt(cle) {
  const store = db();
  for (let i = 0; i < 6; i++) {
    let r = ''; for (let j = 0; j < 12; j++) r += ALPHA[crypto.randomInt(ALPHA.length)];
    const c = 'DZ-' + r.slice(0, 4) + '-' + r.slice(4, 8) + '-' + r.slice(8);
    if (!(await store.get('code/' + c))) { await store.setJSON('code/' + c, { cle, cree: new Date().toISOString() }); return c; }
  }
  throw new Error('Impossible de créer un code court.');
}
export async function cleDuCourt(c) {
  const x = await db().get('code/' + c, { type: 'json' });
  return x ? x.cle : null;
}
