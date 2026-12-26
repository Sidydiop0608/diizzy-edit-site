// Wave Checkout : appel à l'API (clé dans les variables d'environnement Netlify, jamais dans le code)
import crypto from 'node:crypto';

export const KEY = () => process.env.WAVE_API_KEY || '';
export const API = 'https://api.wave.com/v1/checkout/sessions';

export async function wave(method, url, bodyObj) {
  const body = bodyObj ? JSON.stringify(bodyObj) : '';
  const headers = { Authorization: 'Bearer ' + KEY(), 'Content-Type': 'application/json' };
  const secret = process.env.WAVE_SIGNING_SECRET;
  if (secret) {
    const ts = String(Math.floor(Date.now() / 1000));
    headers['Wave-Signature'] = `t=${ts},v1=${crypto.createHmac('sha256', secret).update(ts + body).digest('hex')}`;
  }
  const r = await fetch(url, { method, headers, body: bodyObj ? body : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error((j && (j.message || j.code)) || ('Wave ' + r.status));
  return j;
}

// relit la session chez Wave et marque la commande payée si Wave confirme le bon montant
export async function verifierCommande(store, c) {
  if (!c || c.statut === 'payee' || !c.wave) return c;
  const s = await wave('GET', API + '/' + encodeURIComponent(c.wave));
  const ok = s.payment_status === 'succeeded' && Number(s.amount) >= c.prix && String(s.currency || 'XOF') === 'XOF';
  if (ok) { c.statut = 'payee'; c.paye = new Date().toISOString(); c.transaction = s.transaction_id || ''; }
  else if (s.checkout_status === 'expired') c.statut = 'expiree';
  await store.setJSON('commande/' + c.id, c);
  return c;
}

