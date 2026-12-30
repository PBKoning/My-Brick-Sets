// Houdt apparaten gelijk via een eigen privé-opslagplaats op GitHub.
// In die opslagplaats: data.json (sets, beurslijst, prijzen, sleutel), overview.json
// (gegevens van Rebrickable) en photos/ (eigen foto's). Elke synchronisatie is één commit.
//
// Samenvoegen gebeurt met drie versies: de basis (zoals bij de vorige synchronisatie), dit
// apparaat en de opslagplaats. Zo is per veld te zien wie iets wijzigde of verwijderde.
import * as db from './db.js';
import { tr } from './taal.js';

const API = 'https://api.github.com';
const DATA = ['sets', 'los', 'prijzen', 'themaKeuze', 'sleutel'];
const OVERZICHT = ['catalogus', 'catalogusOp', 'themas', 'kleuren', 'soorten'];
export const GEDEELD = new Set([...DATA, ...OVERZICHT]);   // instellingen die meegaan
export const EIGEN = ['githubToken', 'githubRepo', 'syncTak', 'syncKop', 'syncBasis', 'syncOp']; // alleen op dit apparaat
const MAX_FOTOS = 40; // per keer; GitHub begrenst hoeveel je per minuut mag toevoegen

export class SyncFout extends Error { constructor(m, code, extra) { super(m); this.code = code; Object.assign(this, extra); } }

/* ---------- vergelijken en samenvoegen, zonder netwerk of opslag ---------- */
const isObj = x => x !== null && typeof x === 'object' && !Array.isArray(x);
export function gelijk(a, b) {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => gelijk(x, b[i]));
  if (!isObj(a) || !isObj(b)) return false;
  for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) if (!gelijk(a[k], b[k])) return false;
  return true;
}
// b = basis, l = dit apparaat, r = opslagplaats. Wijzigen gaat voor verwijderen, zodat er niets verloren gaat.
function samen(b, l, r, lWint) {
  if (gelijk(l, r) || gelijk(r, b)) return l;
  if (gelijk(l, b)) return r;
  if (l === undefined) return r;
  if (r === undefined) return l;
  if (isObj(l) && isObj(r)) return perSleutel(b, l, r, (x, y, z) => samen(x, y, z, lWint));
  return lWint ? l : r;
}
function perSleutel(b, l, r, hoe) {
  const uit = {};
  for (const k of new Set([...Object.keys(l || {}), ...Object.keys(r || {})])) {
    const w = hoe(b?.[k], l?.[k], r?.[k]);
    if (w !== undefined) uit[k] = w;
  }
  return uit;
}
function samenSet(b, l, r) {
  const uit = samen(b, l, r, (l?.bijgewerkt || '') > (r?.bijgewerkt || ''));
  if (uit === l || uit === r) return uit;
  uit.bijgewerkt = [l.bijgewerkt, r.bijgewerkt].filter(Boolean).sort().at(-1);
  // Het ene apparaat maakte de set compleet, het andere wees nog een stukje aan.
  if (uit.compleet === 'compleet' && Object.keys(uit.mist).length) uit.compleet = 'incompleet';
  return uit;
}
const samenPrijs = (b, l, r) => gelijk(l, r) || gelijk(r, b) ? l : gelijk(l, b) ? r : !l ? r : !r ? l : l.datum >= r.datum ? l : r;
export function voegSamen(b, l, r) {
  const uit = {};
  for (const k of GEDEELD) {
    const w = k === 'sets' ? perSleutel(b?.sets, l.sets, r.sets, samenSet)
      : k === 'prijzen' ? perSleutel(b?.prijzen, l.prijzen, r.prijzen, samenPrijs)
      : samen(b?.[k], l[k], r[k], true);
    if (w !== undefined) uit[k] = w;
  }
  return uit;
}
// Zonder basis is niet te zien wie gelijk heeft. Geeft het aantal sets dat dan een keuze vraagt.
export function verschillen(l, r) {
  const nums = new Set(Object.entries(r.sets).filter(([id]) => !l.sets[id]).map(([, s]) => s.num));
  let n = 0;
  for (const [id, s] of Object.entries(l.sets)) {
    const o = r.sets[id];
    if (!o) n += nums.has(s.num);
    else n += Object.keys(s).some(k => k !== 'bijgewerkt' && s[k] !== undefined && o[k] !== undefined && !gelijk(s[k], o[k]));
  }
  return n + Object.keys(l.prijzen).filter(k => r.prijzen[k] && !gelijk(l.prijzen[k], r.prijzen[k])).length
    + Object.keys(l.los).filter(k => r.los[k] && !gelijk(l.los[k], r.los[k])).length;
}

/* ---------- van opslag naar samenvoegbare vorm en terug ---------- */
// Een stukje uit de onderdelenlijst heeft een vaste bron; daarop herkennen we hetzelfde stukje.
function opSleutel(mist) {
  const uit = {};
  for (const m of mist || []) uit[m.bron && !uit[m.bron] ? m.bron : m.id] = m;
  return uit;
}
export function naarStaat(sets, catalogus, instellingen) {
  const inst = Object.fromEntries(instellingen.map(i => [i.sleutel, i.waarde]));
  const uit = {
    sets: Object.fromEntries(sets.map(s => [s.id, { ...s, mist: opSleutel(s.mist) }])),
    los: opSleutel(inst.los), prijzen: inst.prijzen || {}, themaKeuze: inst.themaKeuze || {},
    catalogus: Object.fromEntries(catalogus.map(c => [c.num, c])),
  };
  for (const k of ['sleutel', 'catalogusOp', 'themas', 'kleuren', 'soorten']) if (inst[k]) uit[k] = inst[k];
  return uit;
}
const leeg = () => naarStaat([], [], []);
const setRij = s => ({ ...s, mist: Object.values(s.mist) });
const deel = (staat, velden) => Object.fromEntries(velden.filter(k => staat[k] !== undefined).map(k => [k, staat[k]]));
export function fotoIds(staat) {
  const uit = new Set();
  for (const s of Object.values(staat.sets)) for (const x of [s, ...Object.values(s.mist)]) if (x.fotoId) uit.add(x.fotoId);
  for (const m of Object.values(staat.los)) if (m.fotoId) uit.add(m.fotoId);
  return uit;
}

// Schrijft de samengevoegde stand weg. Wat er tijdens het netwerkverkeer op dit apparaat
// is gewijzigd (verschil met `gezien`), blijft staan en gaat de volgende keer mee.
function pasToe(gezien, nieuw, eigen) {
  return db.transactie(['sets', 'catalogus', 'instellingen'], 'readwrite', t => {
    const o = n => t.objectStore(n), uit = {};
    const lees = ['sets', 'catalogus', 'instellingen'].map(n => o(n).getAll());
    lees[2].onsuccess = () => {
      const nu = naarStaat(...lees.map(q => q.result)), eind = voegSamen(gezien, nu, nieuw);
      for (const [tabel, rij] of [['sets', setRij], ['catalogus', c => c]]) {
        for (const [id, r] of Object.entries(eind[tabel])) if (!gelijk(r, nu[tabel][id])) o(tabel).put(rij(r));
        for (const id of Object.keys(nu[tabel])) if (!(id in eind[tabel])) o(tabel).delete(id);
      }
      for (const k of GEDEELD) {
        if (k === 'sets' || k === 'catalogus' || gelijk(eind[k], nu[k])) continue;
        if (eind[k] === undefined) o('instellingen').delete(k);
        else o('instellingen').put({ sleutel: k, waarde: k === 'los' ? Object.values(eind.los) : eind[k] });
      }
      for (const [sleutel, waarde] of Object.entries(eigen)) o('instellingen').put({ sleutel, waarde });
      uit.eind = eind;
      uit.gewijzigd = !gelijk(nu, eind);
    };
    return uit;
  });
}

/* ---------- GitHub ---------- */
export function leesRepo(tekst) {
  const m = /^(?:https?:\/\/github\.com\/)?([\w-]+)\/([\w.-]+?)(?:\.git)?\/?$/i.exec(String(tekst).trim());
  return m ? `${m[1]}/${m[2]}` : null;
}
async function vraag(inst, pad, { methode = 'GET', inhoud, als = 'json', mag = [] } = {}) {
  let r;
  try {
    r = await fetch(`${API}/repos/${inst.githubRepo}${pad}`, {
      method: methode, cache: 'no-store', body: inhoud && JSON.stringify(inhoud),
      headers: { Authorization: `Bearer ${inst.githubToken}`, Accept: als === 'json' ? 'application/vnd.github+json' : 'application/vnd.github.raw+json' },
    });
    if (r.ok) return await r[als]();
  } catch { throw new SyncFout(tr`GitHub can’t be reached. The app tries again later.`, 'netwerk'); }
  if (mag.includes(r.status)) return { status: r.status };
  const uitleg = (await r.json().catch(() => ({}))).message || '';
  if (r.status === 429 || (r.status === 403 && /rate limit|abuse/i.test(uitleg))) throw new SyncFout(tr`GitHub asks to wait a moment. The app tries again later.`, 'wacht');
  if (r.status === 401) throw new SyncFout(tr`GitHub does not accept your access key. It may have expired. Create a new one and enter it under Settings.`, 'token');
  if (r.status === 403 || r.status === 404) throw new SyncFout(tr`Your access key has no access to ${inst.githubRepo}. Check the name, and that the key may read and write Contents there.`, 'toegang');
  throw new SyncFout(tr`GitHub returned an error (${r.status}). The app tries again later.`, 'fout');
}
const wacht = ms => new Promise(r => setTimeout(r, ms));
const naarBase64 = blob => new Promise((ok, fout) => {
  const l = new FileReader();
  l.onload = () => ok(l.result.slice(l.result.indexOf(',') + 1));
  l.onerror = () => fout(l.error);
  l.readAsDataURL(blob);
});

// Controleert sleutel en opslagplaats. De verzameling mag nooit in een openbare opslagplaats komen.
export async function controleer(githubRepo, githubToken) {
  const inst = { githubRepo, githubToken }, r = await vraag(inst, '');
  if (r.private !== true) throw new SyncFout(tr`${githubRepo} is public. Everyone could see your collection there. Make it private on GitHub first.`, 'openbaar');
  return { githubRepo, githubToken, syncTak: r.default_branch || 'main' };
}
async function haalKop(inst) {
  const pad = `/git/ref/heads/${encodeURIComponent(inst.syncTak)}`;
  let r = await vraag(inst, pad, { mag: [409] });
  if (r.status === 409) { // nog helemaal leeg: eerst een bestand neerzetten
    await vraag(inst, '/contents/README.md', { methode: 'PUT', mag: [409, 422], inhoud: { message: 'Start', content: btoa('# My Brick Sets data\n\nWritten by the My Brick Sets app. Keep this repository private.\n') } });
    for (let i = 0; i < 4 && r.status; i++) { await wacht(500 * i); r = await vraag(inst, pad, { mag: [404, 409] }); }
    if (r.status) throw new SyncFout(tr`GitHub returned an error (${r.status}). The app tries again later.`, 'fout');
  }
  return r.object.sha;
}
async function haalDeel(inst, sha, velden) {
  if (!sha) return null;
  let d;
  try { d = JSON.parse(await vraag(inst, `/git/blobs/${sha}`, { als: 'text' })); } catch (e) {
    if (e instanceof SyncFout) throw e;
    throw new SyncFout(tr`The data in ${inst.githubRepo} is damaged. Restore an earlier version on GitHub.`, 'kapot');
  }
  if (d?.app !== 'my-brick-sets') throw new SyncFout(tr`The data in ${inst.githubRepo} is damaged. Restore an earlier version on GitHub.`, 'kapot');
  if (d.versie > 1) throw new SyncFout(tr`The online collection was saved by a newer version of the app. Update the app first.`, 'versie');
  return deel(d, velden);
}

async function ronde({ vuil, voorkeur, toestel }) {
  const inst = Object.fromEntries((await db.alles('instellingen')).map(i => [i.sleutel, i.waarde]));
  if (!inst.githubToken) return null;
  const kop = await haalKop(inst);
  if (kop === inst.syncKop && !vuil && !voorkeur) return { gewijzigd: false };

  const lokaal = naarStaat(...await Promise.all(['sets', 'catalogus', 'instellingen'].map(db.alles)));
  const boomSha = (await vraag(inst, `/git/commits/${kop}`)).tree.sha;
  const boom = new Map((await vraag(inst, `/git/trees/${boomSha}?recursive=1`)).tree.filter(x => x.type === 'blob').map(x => [x.path, x.sha]));
  let basis = inst.syncBasis || null, ver;
  if (kop === inst.syncKop && basis) ver = basis;
  else {
    const [data, overzicht] = await Promise.all([haalDeel(inst, boom.get('data.json'), DATA), haalDeel(inst, boom.get('overview.json'), OVERZICHT)]);
    ver = { ...leeg(), ...data, ...overzicht };
    if (!data) basis = null;
    if (!overzicht && basis) basis = { ...leeg(), ...deel(basis, DATA) };
  }
  // Een leeg apparaat of een lege opslagplaats wist nooit een gevulde verzameling: dan weer aanvullen.
  const n = x => Object.keys(x.sets).length;
  if (basis && n(basis) > 1 && (!n(lokaal) || !n(ver))) basis = null;
  if (voorkeur === 'online') basis = lokaal;
  else if (voorkeur === 'hier') basis = ver;
  else if (!basis) {
    const verschil = verschillen(lokaal, ver);
    if (verschil) throw new SyncFout(tr`This device and your online collection differ. Choose which one to keep.`, 'keuze', { hier: n(lokaal), online: n(ver), verschil });
  }
  const nieuw = voegSamen(basis, lokaal, ver);

  // Eigen foto's: een foto verandert nooit, dus alleen toevoegen, ophalen en opruimen.
  const nodig = fotoIds(nieuw), pad = id => `photos/${id}.jpg`;
  const heb = new Set(await db.sleutels('fotos'));
  for (const id of nodig) {
    if (heb.has(id) || !boom.has(pad(id))) continue;
    const b = await vraag(inst, `/git/blobs/${boom.get(pad(id))}`, { als: 'blob' });
    await db.bewaar('fotos', { id, blob: new Blob([b], { type: 'image/jpeg' }) });
  }
  const tree = [], op = [...nodig].filter(id => heb.has(id) && !boom.has(pad(id)));
  for (const id of op.slice(0, MAX_FOTOS)) {
    const f = await db.haal('fotos', id);
    if (f) tree.push({ path: pad(id), mode: '100644', type: 'blob', sha: (await vraag(inst, '/git/blobs', { methode: 'POST', inhoud: { content: await naarBase64(f.blob), encoding: 'base64' } })).sha });
  }
  for (const p of boom.keys()) if (/^photos\/.+\.jpg$/.test(p) && !nodig.has(p.slice(7, -4))) tree.push({ path: p, mode: '100644', type: 'blob', sha: null });
  for (const [path, velden] of [['data.json', DATA], ['overview.json', OVERZICHT]]) {
    const d = deel(nieuw, velden);
    if (!boom.has(path) || !gelijk(d, deel(ver, velden))) tree.push({ path, mode: '100644', type: 'blob', content: JSON.stringify({ app: 'my-brick-sets', versie: 1, ...d }, null, 1) });
  }
  let nieuweKop = kop;
  if (tree.length) {
    const t = await vraag(inst, '/git/trees', { methode: 'POST', inhoud: { base_tree: boomSha, tree } });
    const c = await vraag(inst, '/git/commits', { methode: 'POST', inhoud: { message: `Update from ${toestel}`, tree: t.sha, parents: [kop] } });
    const r = await vraag(inst, `/git/refs/heads/${encodeURIComponent(inst.syncTak)}`, { methode: 'PATCH', inhoud: { sha: c.sha, force: false }, mag: [409, 422] });
    if (r.status) return 'opnieuw'; // een ander apparaat was net eerder
    nieuweKop = c.sha;
  }
  const uit = await pasToe(lokaal, nieuw, { syncBasis: nieuw, syncKop: nieuweKop, syncOp: Date.now() });
  const over = fotoIds(uit.eind), weg = [...fotoIds(lokaal)].filter(id => !over.has(id) && heb.has(id));
  if (weg.length) await db.wis('fotos', ...weg);
  return { gewijzigd: uit.gewijzigd || [...nodig].some(id => !heb.has(id) && boom.has(pad(id))), meer: op.length > MAX_FOTOS };
}

// Eén keer synchroniseren. Geeft null als het uit staat of een ander tabblad al bezig is.
export async function synchroniseer(opdracht) {
  const werk = async slot => {
    if (!slot) return null;
    for (let i = 0; i < 5; i++) {
      const r = await ronde(opdracht);
      if (r !== 'opnieuw') return r;
      await wacht(300 + Math.random() * 1000 * i);
    }
    throw new SyncFout(tr`GitHub asks to wait a moment. The app tries again later.`, 'wacht');
  };
  return navigator.locks ? navigator.locks.request('my-brick-sets-sync', opdracht.wachten ? {} : { ifAvailable: true }, werk) : werk(true);
}
