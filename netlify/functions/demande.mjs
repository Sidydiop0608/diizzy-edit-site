// Demande de licence d'un client (après paiement) + suivi de la demande.
import { db, json, fail, sha256, rid, clean, CODE_RE, sameOrigin, rateLimit, getConfig, getPromo, promoValide, normPromo } from '../lib/common.mjs';
import { KEY, verifierCommande } from '../lib/wave.mjs';

export default async (req, context) => {
  const store = db();

  // ----- suivi : GET /api/demande?id=…&t=…
  if (req.method === 'GET') {
    if (!(await rateLimit(context, 'suivi', 240, 10))) return fail('Trop de vérifications, patiente quelques minutes.', 429);
    const u = new URL(req.url), id = u.searchParams.get('id') || '', t = u.searchParams.get('t') || '';
    if (!/^[A-Za-z0-9_-]{6,30}$/.test(id) || !t) return fail('Demande introuvable.', 404);
    const d = await store.get('demande/' + id, { type: 'json' });
    if (!d || d.th !== sha256(t)) return fail('Demande introuvable.', 404);
    return json({ ok: true, id: d.id, numero: d.numero, statut: d.statut, nom: d.nom, code: d.code, cree: d.cree, cle: d.statut === 'validee' ? d.cle : undefined, court: d.statut === 'validee' ? d.court : undefined, motif: d.statut === 'refusee' ? d.motif : undefined });
  }

  if (req.method !== 'POST') return fail('Méthode non autorisée.', 405);
  if (!sameOrigin(req)) return fail('Origine refusée.', 403);
  let b; try { b = JSON.parse((await req.text()).slice(0, 4000)); } catch (e) { return fail('Formulaire illisible.'); }

  // anti-robots : champ piège invisible + délai minimum de remplissage
  if (b.site) return json({ ok: true, id: rid(6), t: rid(12) });
  if (!(Number(b.ms) > 4000)) return fail('Merci de prendre le temps de remplir le formulaire.');
  if (!(await rateLimit(context, 'demande', 5, 60))) return fail('Trop de demandes envoyées. Réessaie dans une heure ou écris-nous sur WhatsApp.', 429);

  // Paiement automatique activé : la demande n'est acceptée qu'avec un paiement Wave confirmé
  let cmd = null;
  if (KEY()) {
    const cid = String(b.cmd || ''), ct = String(b.ct || '');
    if (!/^[A-Za-z0-9_-]{6,30}$/.test(cid) || !ct) return fail('Paie d’abord avec Wave : le formulaire s’ouvre après le paiement.', 402);
    cmd = await store.get('commande/' + cid, { type: 'json' });
    if (!cmd || cmd.th !== sha256(ct)) return fail('Paiement introuvable.', 404);
    try { cmd = await verifierCommande(store, cmd); } catch (e) { return fail('Wave ne répond pas pour l’instant, réessaie dans un instant.', 502); }
    if (cmd.statut !== 'payee') return fail('Ton paiement Wave n’est pas encore confirmé. Termine le paiement puis réessaie.', 402);
    if (cmd.demande) return fail('Ce paiement a déjà servi pour une demande (' + cmd.numero + ').', 409);
    b.ref = cmd.transaction || ('Wave ' + cmd.id); b.pay = 'Wave'; b.promo = cmd.promo || '';
  }

  const nom = clean(b.nom, 80), tel = clean(b.tel, 25), email = clean(b.email, 80).toLowerCase();
  const code = clean(b.code, 14).toUpperCase(), ref = clean(b.ref, 40), pay = clean(b.pay, 20);
  if (nom.length < 2) return fail('Indique ton nom.');
  if (tel.replace(/\D/g, '').length < 8) return fail('Indique ton numéro WhatsApp.');
  if (email && !/^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(email)) return fail('Adresse email invalide.');
  if (code && !CODE_RE.test(code)) return fail('Le code ordinateur doit ressembler à 7F3A-91C2-0B5E (ou laisse la case vide).');
  if (ref.length < 3) return fail('Indique la référence de ton paiement Wave (ou ton numéro qui a payé).');
  if (!['Wave', 'Orange Money', 'Free Money', 'Autre'].includes(pay)) return fail('Moyen de paiement inconnu.');

  // même ordinateur + même paiement déjà envoyé → pas de doublon
  const { blobs } = await store.list({ prefix: 'demande/' });
  for (const k of blobs.slice(-200)) {
    const x = await store.get(k.key, { type: 'json' });
    if (x && x.statut !== 'refusee' && (x.code === (code || '*') || !code) && x.ref.toLowerCase() === ref.toLowerCase()) return fail('Cette demande a déjà été envoyée (' + x.numero + '). Utilise ton lien de suivi ou écris-nous sur WhatsApp.', 409);
  }

  // code promo : revérifié ici (le prix affiché sur la page ne fait pas foi)
  let promo = null;
  if (b.promo) {
    promo = await getPromo(normPromo(b.promo));
    if (cmd && !promo) promo = { code: cmd.promo, prix: cmd.prix, used: 0, utilisations: [] };
    if (!cmd && !promoValide(promo)) return fail('Ce code promo n’existe pas ou n’est plus valable. Retire-le ou écris-nous sur WhatsApp.');
  }

  const id = rid(9), t = rid(18), cfg = await getConfig();
  const n = (Number(await store.get('config/compteur')) || 0) + 1;
  await store.set('config/compteur', String(n));
  const d = { id, numero: 'DZ-' + String(n).padStart(4, '0'), th: sha256(t), cree: new Date().toISOString(), statut: 'attente', nom, tel, email, code: code || '*', ref, pay, montant: cmd ? cmd.prix : (promo ? promo.prix : cfg.prix), ...(promo ? { promo: promo.code } : {}), ...(cmd ? { paye: true, commande: cmd.id, transaction: cmd.transaction || '' } : {}) };
  await store.setJSON('demande/' + id, d);
  if (cmd) { cmd.demande = id; cmd.numero = d.numero; await store.setJSON('commande/' + cmd.id, cmd); }
  if (promo && promo.cree) {
    promo.used = (promo.used || 0) + 1;
    promo.utilisations = [...(promo.utilisations || []), { numero: d.numero, nom, date: d.cree }].slice(-50);
    await store.setJSON('promo/' + promo.code, promo);
  }
  return json({ ok: true, id, t, numero: d.numero });
};

export const config = { path: '/api/demande' };
