// Espace admin : chaque requête doit être signée par la clé privée Diizzy Studio.
import { db, visitsDb, json, fail, adminAuth, checkKey, clean, CODE_RE, rid, getConfig, sameOrigin, rateLimit, sha256, makeCourt, PROMO_RE, normPromo } from '../lib/common.mjs';

const readVentes = async (store) => (await store.get('ventes', { type: 'json' })) || [];
const pub = (d) => { const { th, ...rest } = d; return rest; };

async function listDemandes(store) {
  const { blobs } = await store.list({ prefix: 'demande/' });
  const all = await Promise.all(blobs.map((b) => store.get(b.key, { type: 'json' })));
  return all.filter(Boolean).map(pub).sort((a, b) => String(b.cree).localeCompare(String(a.cree))).slice(0, 400);
}

async function listPromos(store) {
  const { blobs } = await store.list({ prefix: 'promo/' });
  const all = await Promise.all(blobs.map((b) => store.get(b.key, { type: 'json' })));
  return all.filter(Boolean).sort((a, b) => String(b.cree).localeCompare(String(a.cree)));
}

async function visites(jours) {
  const store = visitsDb(), now = new Date(), days = [];
  for (let i = jours - 1; i >= 0; i--) days.push(new Date(now.getTime() - i * 86400000).toISOString().slice(0, 10));
  const months = Array.from(new Set(days.map((d) => d.slice(0, 7))));
  const keys = [];
  for (const m of months) { const { blobs } = await store.list({ prefix: m }); blobs.forEach((b) => keys.push(b.key)); }
  const perDay = Object.fromEntries(days.map((d) => [d, { vues: 0, u: new Set() }]));
  const pages = {}, sources = {}, pays = {}, apps = { m: new Set(), d: new Set(), t: new Set() };
  const allU = new Set(), u7 = new Set(), live = new Set();
  const nowMin = now.getUTCHours() * 60 + now.getUTCMinutes(), today = days[days.length - 1];
  const d7 = new Set(days.slice(-7));
  for (const k of keys) {
    const [day, hm, uq, dev, cc, path, ref] = k.split('/');
    if (!perDay[day]) continue;
    const uDay = day + uq;
    perDay[day].vues++; perDay[day].u.add(uq); allU.add(uq);
    if (d7.has(day)) u7.add(uq);
    if (day === today && nowMin - (Number(hm.slice(0, 2)) * 60 + Number(hm.slice(2))) <= 5) live.add(uq);
    const p = decodeURIComponent(path || '/'); pages[p] = (pages[p] || 0) + 1;
    const r = decodeURIComponent(ref || '-'); (sources[r] = sources[r] || new Set()).add(uDay);
    (pays[cc] = pays[cc] || new Set()).add(uDay);
    (apps[dev] || apps.d).add(uDay);
  }
  const top = (o, n, size) => Object.entries(o).map(([k, v]) => [k, size ? v.size : v]).sort((a, b) => b[1] - a[1]).slice(0, n);
  return {
    jours: days.map((d) => ({ d, vues: perDay[d].vues, visiteurs: perDay[d].u.size })),
    aujourdhui: perDay[today].u.size, vuesAujourdhui: perDay[today].vues, semaine: u7.size, periode: allU.size,
    vues: keys.filter((k) => perDay[k.slice(0, 10)]).length, enLigne: live.size,
    pages: top(pages, 8), sources: top(sources, 8, true), pays: top(pays, 8, true),
    appareils: { mobile: apps.m.size, ordinateur: apps.d.size, tablette: apps.t.size }
  };
}

export default async (req, context) => {
  if (!sameOrigin(req)) return fail('Origine refusée.', 403);
  if (!(await rateLimit(context, 'admin', 300, 10))) return fail('Trop de requêtes.', 429);
  if (!(await rateLimit(context, 'admin-echec', 15, 15, true))) return fail('Trop d’essais refusés. Réessaie dans 15 minutes.', 429);
  const body = req.method === 'POST' ? (await req.text()).slice(0, 2_000_000) : '';
  const err = await adminAuth(req, body);
  if (err) { await rateLimit(context, 'admin-echec', 15, 15); return fail(err, 401); }
  const action = new URL(req.url).pathname.split('/').pop();
  const store = db();
  let b = {}; if (body) { try { b = JSON.parse(body); } catch (e) { return fail('Données illisibles.'); } }

  switch (action) {
    case 'ping': return json({ ok: true });

    case 'donnees': {
      const ventes = await readVentes(store);
      // essais : sur quel ordinateur la clé a été activée
      await Promise.all(ventes.filter((v) => v.expire).map(async (v) => {
        const a = await store.get('activation/' + sha256(v.cle).slice(0, 32), { type: 'json' });
        if (a) v.active = a;
      }));
      return json({ ok: true, ventes, demandes: await listDemandes(store), promos: await listPromos(store), config: await getConfig() });
    }

    case 'visites': {
      const j = Math.min(90, Math.max(7, Number(new URL(req.url).searchParams.get('jours')) || 30));
      return json({ ok: true, ...(await visites(j)) });
    }

    case 'valider': {
      const d = await store.get('demande/' + clean(b.id, 30), { type: 'json' });
      if (!d) return fail('Demande introuvable.', 404);
      if (d.statut === 'validee') return fail('Cette demande est déjà validée.');
      const lic = checkKey(b.cle);
      if (!lic) return fail('Clé de licence invalide.');
      if (lic.code !== d.code) return fail('La clé ne correspond pas au code ordinateur du client.');
      d.statut = 'validee'; d.cle = lic.cle; d.court = await makeCourt(lic.cle); d.valide = new Date().toISOString();
      d.montant = Number(b.montant) >= 0 ? Number(b.montant) : d.montant;
      await store.setJSON('demande/' + d.id, d);
      const ventes = await readVentes(store);
      ventes.unshift({ id: rid(8), date: lic.date, nom: d.nom, tel: d.tel, email: d.email, code: d.code, prix: d.montant, pay: d.pay, ref: d.ref, note: 'Demande ' + d.numero + (d.promo ? ' · code promo ' + d.promo : ''), cle: lic.cle, court: d.court, source: 'site' });
      await store.setJSON('ventes', ventes);
      return json({ ok: true, demande: pub(d) });
    }

    case 'refuser': {
      const d = await store.get('demande/' + clean(b.id, 30), { type: 'json' });
      if (!d) return fail('Demande introuvable.', 404);
      if (d.statut === 'validee') return fail('Une demande validée ne peut pas être refusée.');
      d.statut = 'refusee'; d.motif = clean(b.motif, 200) || 'Paiement introuvable.';
      await store.setJSON('demande/' + d.id, d);
      if (d.promo) { // le code promo redevient utilisable
        const p = await store.get('promo/' + d.promo, { type: 'json' });
        if (p) { p.used = Math.max(0, (p.used || 0) - 1); p.utilisations = (p.utilisations || []).filter((u) => u.numero !== d.numero); await store.setJSON('promo/' + p.code, p); }
      }
      return json({ ok: true, demande: pub(d) });
    }

    case 'annuler-demande': {
      // retire une demande ; si une licence avait été créée, elle est annulée (code court supprimé, activation refusée)
      const d = await store.get('demande/' + clean(b.id, 30), { type: 'json' });
      if (!d) return fail('Demande introuvable.', 404);
      if (d.cle) {
        await store.set('revoque/' + sha256(d.cle).slice(0, 32), new Date().toISOString());
        if (d.court) await store.delete('code/' + d.court);
        const ventes = (await readVentes(store)).filter((v) => v.cle !== d.cle);
        await store.setJSON('ventes', ventes);
      }
      if (d.promo && d.statut !== 'refusee') {
        const p = await store.get('promo/' + d.promo, { type: 'json' });
        if (p) { p.used = Math.max(0, (p.used || 0) - 1); p.utilisations = (p.utilisations || []).filter((u) => u.numero !== d.numero); await store.setJSON('promo/' + p.code, p); }
      }
      await store.delete('demande/' + d.id);
      return json({ ok: true });
    }

    case 'supprimer-demande': {
      await store.delete('demande/' + clean(b.id, 30));
      return json({ ok: true });
    }

    case 'vente': {
      const lic = checkKey(b.cle);
      if (!lic) return fail('Clé de licence invalide.');
      const code = lic.code === '*' ? '*' : lic.code;
      if (code !== '*' && !CODE_RE.test(code)) return fail('Code ordinateur invalide.');
      const ventes = await readVentes(store);
      if (ventes.some((v) => v.cle === lic.cle)) return fail('Cette licence est déjà enregistrée.');
      const v = { id: rid(8), date: lic.date, nom: clean(b.nom, 80) || lic.nom, tel: clean(b.tel, 25), email: clean(b.email, 80), code, prix: Math.max(0, Number(b.prix) || 0), pay: clean(b.pay, 20), ref: clean(b.ref, 40), note: clean(b.note, 140), cle: lic.cle, source: 'admin', ...(lic.expire ? { expire: lic.expire, prix: 0, pay: 'Offert' } : {}) };
      v.court = await makeCourt(lic.cle);
      ventes.unshift(v); await store.setJSON('ventes', ventes);
      return json({ ok: true, vente: v });
    }

    case 'import': {
      const ventes = await readVentes(store), known = new Set(ventes.map((v) => v.cle)); let n = 0, bad = 0;
      for (const x of (Array.isArray(b.ventes) ? b.ventes : []).slice(0, 5000)) {
        const lic = checkKey(x && x.cle); if (!lic) { bad++; continue; }
        if (known.has(lic.cle)) continue;
        ventes.push({ ...(lic.expire ? { expire: lic.expire } : {}), id: rid(8), date: clean(x.date, 10) || lic.date, nom: clean(x.nom, 80) || lic.nom, tel: clean(x.tel, 25), email: clean(x.email, 80), code: lic.code, prix: Math.max(0, Number(x.prix) || 0), pay: clean(x.pay, 20), ref: clean(x.ref, 40), note: clean(x.note, 140), cle: lic.cle, source: 'import' });
        known.add(lic.cle); n++;
      }
      ventes.sort((a, c) => String(c.date).localeCompare(String(a.date)));
      await store.setJSON('ventes', ventes);
      return json({ ok: true, importees: n, refusees: bad });
    }

    case 'supprimer': {
      const ventes = (await readVentes(store)).filter((v) => v.id !== b.id);
      await store.setJSON('ventes', ventes);
      return json({ ok: true });
    }

    case 'promos': return json({ ok: true, promos: await listPromos(store) });

    case 'promo-creer': {
      const code = normPromo(b.code);
      if (!PROMO_RE.test(code)) return fail('Le code doit faire 3 à 24 caractères : lettres, chiffres ou tirets (ex. TEST-AMINA).');
      if (await store.get('promo/' + code)) return fail('Ce code existe déjà.');
      const prix = Math.round(Number(b.prix));
      if (!(prix >= 100 && prix <= 1000000)) return fail('Indique un prix réduit valable (en FCFA).');
      const max = Math.max(0, Math.min(10000, Math.round(Number(b.max) || 0)));
      const fin = /^\d{4}-\d{2}-\d{2}$/.test(String(b.fin || '')) ? b.fin : '';
      const p = { code, prix, max, used: 0, actif: true, note: clean(b.note, 80), fin, cree: new Date().toISOString(), utilisations: [] };
      await store.setJSON('promo/' + code, p);
      return json({ ok: true, promo: p });
    }

    case 'promo-modifier': {
      const code = normPromo(b.code), p = await store.get('promo/' + code, { type: 'json' });
      if (!p) return fail('Code introuvable.', 404);
      if (b.actif !== undefined) p.actif = !!b.actif;
      await store.setJSON('promo/' + code, p);
      return json({ ok: true, promo: p });
    }

    case 'promo-supprimer': {
      await store.delete('promo/' + normPromo(b.code));
      return json({ ok: true });
    }

    case 'config': {
      const cfg = await getConfig();
      if (b.prix !== undefined) cfg.prix = Math.max(0, Number(b.prix) || 0);
      if (b.msg !== undefined) cfg.msg = String(b.msg).slice(0, 2000);
      await store.setJSON('config/reglages', cfg);
      return json({ ok: true, config: cfg });
    }
  }
  return fail('Action inconnue.', 404);
};

export const config = { path: '/api/admin/*' };
