// Compte une visite (anonyme : aucune adresse IP n'est enregistrée).
import { visitsDb, sha256, rid, siteSalt, sameOrigin, rateLimit } from '../lib/common.mjs';

const BOT = /bot|crawl|spider|slurp|headless|preview|lighthouse|facebookexternalhit|whatsapp|curl|wget|python|monitor/i;

export default async (req, context) => {
  if (req.method !== 'POST') return new Response(null, { status: 405 });
  const ua = req.headers.get('user-agent') || '';
  if (!sameOrigin(req) || BOT.test(ua) || !ua) return new Response(null, { status: 204 });
  if (!(await rateLimit(context, 'visite', 120, 10))) return new Response(null, { status: 204 });
  let b = {}; try { b = JSON.parse((await req.text()).slice(0, 2000)); } catch (e) { /* vide */ }
  const path = String(b.p || '/').split(/[?#]/)[0].replace(/[^\w\-./]/g, '').slice(0, 60) || '/';
  let ref = '';
  try { const h = new URL(String(b.r || '')).hostname.replace(/^www\./, ''); if (h && h !== new URL(req.url).hostname) ref = h.slice(0, 50); } catch (e) { /* direct */ }
  if (/(^|\.)(l\.)?facebook\.com$|fb\.me$/.test(ref)) ref = 'facebook.com';
  if (/instagram\.com$/.test(ref)) ref = 'instagram.com';
  if (/google\./.test(ref)) ref = 'google';
  if (/whatsapp|wa\.me/.test(ref)) ref = 'whatsapp';
  if (/t\.co$|twitter|x\.com/.test(ref)) ref = 'x.com';
  if (/tiktok/.test(ref)) ref = 'tiktok.com';
  const dev = /ipad|tablet/i.test(ua) ? 't' : /mobi|android|iphone/i.test(ua) ? 'm' : 'd';
  const cc = (context && context.geo && context.geo.country && context.geo.country.code || 'XX').replace(/[^A-Z]/g, '').slice(0, 2) || 'XX';
  const now = new Date();
  const day = now.toISOString().slice(0, 10), hm = now.toISOString().slice(11, 16).replace(':', '');
  const uniq = sha256((context && context.ip || '') + '|' + ua + '|' + day + '|' + (await siteSalt())).slice(0, 10);
  const key = [day, hm, uniq, dev, cc, encodeURIComponent(path), encodeURIComponent(ref || '-'), rid(4)].join('/');
  await visitsDb().set(key, '');
  return new Response(null, { status: 204 });
};

export const config = { path: '/api/visite' };
