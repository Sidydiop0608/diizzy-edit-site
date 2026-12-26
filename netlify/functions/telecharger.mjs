// Téléchargement du plugin, réservé aux personnes qui ont un code valide :
//   - un acheteur dont le paiement a été validé (code de licence à vie),
//   - un testeur dont l'essai n'est pas terminé.
// GET /api/telecharger?c=DZ-XXXX-XXXX-XXXX  (ou ?cle=DZE1-… pour une ancienne clé longue)
// Le fichier public /diizzy-edit-plugin.bin est bloqué (voir netlify.toml).
import zip from '../lib/plugin-zip.mjs';
import { checkKey, normCourt, cleDuCourt, rateLimit, db, sha256 } from '../lib/common.mjs';

function page(titre, texte, status) {
  const html = `<!doctype html><html lang="fr"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${titre} · Diizzy Edit</title><meta name="robots" content="noindex">
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#04222A;color:#C9DDE2;font:16px/1.55 Sora,system-ui,sans-serif;padding:24px}
main{max-width:460px;text-align:center}h1{color:#fff;font-size:24px;margin:0 0 12px}a{display:inline-block;margin-top:18px;background:#F2A710;color:#04222A;font-weight:700;padding:12px 20px;border-radius:10px;text-decoration:none}</style>
</head><body><main><h1>${titre}</h1><p>${texte}</p><a href="/licence">Obtenir ma licence</a></main></body></html>`;
  return new Response(html, { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex' } });
}

function finEssai(e) { return new Date(e.length === 10 ? e + 'T23:59:59Z' : e); }

export default async (req, context) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return page('Méthode non autorisée', '', 405);
  if (!(await rateLimit(context, 'telecharger', 20, 60))) {
    return page('Trop de téléchargements', 'Réessaie dans une heure ou écris à Diizzy Studio sur WhatsApp (77 334 45 37).', 429);
  }
  const u = new URL(req.url);
  let cle = null;
  const c = normCourt(u.searchParams.get('c') || '');
  if (c) cle = await cleDuCourt(c);
  if (!cle) {
    const k = String(u.searchParams.get('cle') || '').replace(/\s+/g, '');
    if (k.startsWith('DZE1-')) cle = k;
  }
  const lic = cle && checkKey(cle);
  if (!lic) {
    return page('Téléchargement réservé', 'Le plugin se télécharge avec ton code d’activation, une fois ton paiement validé. Il s’affiche sur ta page de suivi de commande.', 403);
  }
  if (await db().get('revoque/' + sha256(lic.cle).slice(0, 32))) {
    return page('Licence annulée', 'Cette licence a été annulée. Écris à Diizzy Studio sur WhatsApp (77 334 45 37).', 403);
  }
  if (lic.expire && finEssai(lic.expire) < new Date()) {
    return page('Essai terminé', 'Ton essai gratuit est terminé. Pour continuer à utiliser Diizzy Edit, obtiens ta licence à vie.', 403);
  }
  if (!zip) return page('Téléchargement indisponible', 'Réessaie dans quelques minutes ou écris à Diizzy Studio sur WhatsApp (77 334 45 37).', 503);
  const buf = Buffer.from(zip, 'base64');
  return new Response(req.method === 'HEAD' ? null : buf, {
    status: 200,
    headers: {
      'Content-Type': 'application/zip',
      'Content-Disposition': 'attachment; filename="Diizzy_Edit_Windows_Mac.zip"',
      'Content-Length': String(buf.length),
      'Cache-Control': 'no-store',
      'X-Robots-Tag': 'noindex',
    },
  });
};

export const config = { path: '/api/telecharger' };
