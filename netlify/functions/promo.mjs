// Vérification d'un code promo depuis la page d'achat (le montant réel est revérifié à l'envoi de la demande).
import { json, fail, rateLimit, getPromo, promoValide, normPromo, sameOrigin } from '../lib/common.mjs';

export default async (req, context) => {
  if (req.method !== 'GET') return fail('Méthode non autorisée.', 405);
  if (!sameOrigin(req)) return fail('Origine refusée.', 403);
  if (!(await rateLimit(context, 'promo', 30, 10))) return fail('Trop d’essais. Réessaie dans quelques minutes.', 429);
  const code = normPromo(new URL(req.url).searchParams.get('code'));
  const p = await getPromo(code);
  if (!promoValide(p)) return fail('Ce code promo n’existe pas ou n’est plus valable.', 404);
  return json({ ok: true, code: p.code, prix: p.prix });
};

export const config = { path: '/api/promo' };
