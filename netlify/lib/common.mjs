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
export async function getConfig() { return Object.assign({}, DEFAULT_CONFIG, (await db().get('config/reglages', { type: 'json' })) || {}); }

export const clean = (s, max) => String(s ?? '').replace(/[\u0000-\u001f\u007f<>|]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
export const CODE_RE = /^[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/;
