// Activation d'une clé d'essai : la clé se lie au PREMIER ordinateur qui l'active.
// Un autre ordinateur qui essaie la même clé est refusé.
import { db, json, fail, checkKey, sha256, CODE_RE, rateLimit } from '../lib/common.mjs';

export default async (req, context) => {
  if (req.method !== 'POST') return fail('Méthode non autorisée.', 405);
  if (!(await rateLimit(context, 'activation', 30, 60))) return fail('Trop d’essais d’activation. Réessaie dans une heure.', 429);
  let b; try { b = JSON.parse((await req.text()).slice(0, 4000)); } catch (e) { return fail('Requête illisible.'); }
  const lic = checkKey(b.cle);
  if (!lic) return fail('Clé de licence invalide.');
  const code = String(b.code || '').toUpperCase();
  if (!CODE_RE.test(code)) return fail('Code ordinateur invalide.');
  if (!lic.expire || lic.code !== '*') return json({ ok: true, lie: false }); // licences à vie : déjà liées à un ordinateur

  const store = db(), key = 'activation/' + sha256(lic.cle).slice(0, 32);
  const prev = await store.get(key, { type: 'json' });
  if (prev && prev.code !== code) {
    return fail('Cette clé d’essai est déjà utilisée sur un autre ordinateur. Demande ta propre clé à Diizzy Studio.', 409);
  }
  if (!prev) await store.setJSON(key, { code, le: new Date().toISOString() });
  return json({ ok: true, lie: true, code });
};

export const config = { path: '/api/activation' };
