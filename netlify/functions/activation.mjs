// Activation : accepte la clé longue (DZE1-…) ou le code court (DZ-XXXX-XXXX-XXXX).
// - code court : renvoie la vraie clé signée au plugin ;
// - clé sans ordinateur (essai ou licence à vie) : se lie au PREMIER ordinateur qui l'active.
import { db, json, fail, checkKey, sha256, CODE_RE, rateLimit, normCourt, cleDuCourt } from '../lib/common.mjs';


export default async (req, context) => {
  // GET /api/activation?court=DZ-… : infos d'un essai pour la page /essai (sans lier d'ordinateur)
  if (req.method === 'GET') {
    if (!(await rateLimit(context, 'essai-info', 60, 10))) return fail('Trop de requêtes, patiente un peu.', 429);
    const c = normCourt(new URL(req.url).searchParams.get('court'));
    const cle = c && await cleDuCourt(c);
    const lic = cle && checkKey(cle);
    if (!lic) return fail('Code introuvable.', 404);
    return json({ ok: true, court: c, fin: lic.expire || null, nom: lic.nom });
  }
  if (req.method !== 'POST') return fail('Méthode non autorisée.', 405);
  if (!(await rateLimit(context, 'activation', 30, 60))) return fail('Trop d’essais d’activation. Réessaie dans une heure.', 429);
  let b; try { b = JSON.parse((await req.text()).slice(0, 4000)); } catch (e) { return fail('Requête illisible.'); }

  let cleTxt = b.cle;
  if (!cleTxt && b.court) {
    const c = normCourt(b.court);
    cleTxt = c && await cleDuCourt(c);
    if (!cleTxt) return fail('Code d’activation introuvable. Vérifie-le (ex. DZ-K7QM-4XPA-9TRW).', 404);
  }
  const lic = checkKey(cleTxt);
  if (!lic) return fail('Clé de licence invalide.');
  if (await db().get('revoque/' + sha256(lic.cle).slice(0, 32))) return fail('Cette licence a été annulée. Écris à Diizzy Studio sur WhatsApp (77 334 45 37).', 403);
  const code = String(b.code || '').toUpperCase();
  if (!CODE_RE.test(code)) return fail('Code ordinateur invalide.');
  if (lic.code !== '*') return json({ ok: true, lie: false, cle: lic.cle });

  const store = db(), key = 'activation/' + sha256(lic.cle).slice(0, 32);
  const prev = await store.get(key, { type: 'json' });
  if (prev && prev.code !== code) {
    return fail(lic.expire ? 'Ce code d’essai est déjà utilisé sur un autre ordinateur. Demande ton propre code à Diizzy Studio.'
                           : 'Cette licence est déjà activée sur un autre ordinateur (1 licence = 1 ordinateur). Écris à Diizzy Studio si tu as changé d’ordinateur.', 409);
  }
  if (!prev) await store.setJSON(key, { code, le: new Date().toISOString() });
  return json({ ok: true, lie: true, code, cle: lic.cle });
};

export const config = { path: '/api/activation' };
