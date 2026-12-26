// Paiement Wave vérifié automatiquement (API Wave Checkout).
// Le formulaire de demande de licence ne s'ouvre qu'APRÈS un paiement confirmé par Wave.
//   POST /api/paiement            { promo }  → crée la session Wave, renvoie l'adresse de paiement
//   GET  /api/paiement?id=…&t=…              → état du paiement (revérifié auprès de Wave)
//   GET  /api/paiement?mode=1                → { auto: true/false } (clé Wave configurée ou non)
// Clés à mettre dans Netlify (variables d'environnement), jamais dans le code :
//   WAVE_API_KEY (obligatoire) · WAVE_SIGNING_SECRET (si la clé Wave a la signature activée)
import { KEY, API, wave, verifierCommande } from '../lib/wave.mjs';
import { db, json, fail, sha256, rid, sameOrigin, rateLimit, getConfig, getPromo, promoValide, normPromo } from '../lib/common.mjs';

export default async (req, context) => {
  const store = db(), u = new URL(req.url);
  if (req.method === 'GET') {
    if (u.searchParams.get('mode')) return json({ ok: true, auto: !!KEY() });
    if (!(await rateLimit(context, 'paiement-suivi', 240, 10))) return fail('Trop de vérifications, patiente un peu.', 429);
    const id = u.searchParams.get('id') || '', t = u.searchParams.get('t') || '';
    if (!/^[A-Za-z0-9_-]{6,30}$/.test(id) || !t) return fail('Paiement introuvable.', 404);
    let c = await store.get('commande/' + id, { type: 'json' });
    if (!c || c.th !== sha256(t)) return fail('Paiement introuvable.', 404);
    try { c = await verifierCommande(store, c); } catch (e) { return fail('Wave ne répond pas pour l’instant, réessaie dans un instant.', 502); }
    return json({ ok: true, statut: c.statut, prix: c.prix, promo: c.promo || '', utilisee: !!c.demande });
  }

  if (req.method !== 'POST') return fail('Méthode non autorisée.', 405);
  if (!sameOrigin(req)) return fail('Origine refusée.', 403);
  if (!KEY()) return json({ ok: false, manuel: true, erreur: 'Paiement automatique pas encore activé.' });
  if (!(await rateLimit(context, 'paiement', 20, 60))) return fail('Trop de tentatives. Réessaie dans une heure ou écris-nous sur WhatsApp.', 429);
  let b = {}; try { b = JSON.parse((await req.text()).slice(0, 1000) || '{}'); } catch (e) { /* vide */ }

  const cfg = await getConfig();
  let prix = cfg.prix, promo = '';
  if (b.promo) {
    const p = await getPromo(normPromo(b.promo));
    if (!promoValide(p)) return fail('Ce code promo n’existe pas ou n’est plus valable.');
    prix = p.prix; promo = p.code;
  }
  const id = rid(9), t = rid(18), origin = u.origin;
  const back = `${origin}/licence?cmd=${id}&t=${t}`;
  let s;
  try {
    s = await wave('POST', API, { amount: String(prix), currency: 'XOF', client_reference: id, success_url: back, error_url: back + '&echec=1' });
  } catch (e) { return fail('Impossible d’ouvrir le paiement Wave pour l’instant. Réessaie ou écris-nous sur WhatsApp.', 502); }
  const c = { id, th: sha256(t), prix, promo, statut: 'attente', wave: s.id, cree: new Date().toISOString() };
  await store.setJSON('commande/' + id, c);
  return json({ ok: true, id, t, url: s.wave_launch_url });
};

export const config = { path: '/api/paiement' };
