// Gegevens van Rebrickable. De sleutel gaat als parameter mee; zo is er geen
// extra CORS-voorverzoek nodig. Verzoeken gaan één voor één, hooguit 1 per 1,1 s.
import { tr } from './taal.js';

const BASIS = 'https://rebrickable.com/api/v3/lego/';
const PAUZE = 1100;
let rij = Promise.resolve(), laatste = 0;
const wacht = ms => new Promise(r => setTimeout(r, ms));

export class ApiFout extends Error { constructor(m, code) { super(m); this.code = code; } }

async function vraag(url, poging = 0) {
  await wacht(Math.max(0, laatste + PAUZE - Date.now()));
  laatste = Date.now();
  let r;
  try { r = await fetch(url); } catch {
    throw new ApiFout(navigator.onLine === false ? tr`You are offline.` : tr`Rebrickable can’t be reached. Try again later.`, 'netwerk');
  }
  if (r.status === 429 && poging < 3) {
    const t = await r.json().catch(() => ({}));
    const s = Number(/(\d+) second/.exec(t.detail || '')?.[1]) || 5 * (poging + 1);
    if (s > 90) throw new ApiFout(tr`Rebrickable asks to wait ${s} seconds. Try again after that.`, 429);
    await wacht(s * 1000 + 500);
    return vraag(url, poging + 1);
  }
  if (r.status === 401 || r.status === 403) throw new ApiFout(tr`Rebrickable does not accept your key. Check it under Settings.`, 'sleutel');
  if (r.status === 404) throw new ApiFout(tr`Not found at Rebrickable.`, 404);
  if (!r.ok) throw new ApiFout(tr`Rebrickable returned an error (${r.status}). Try again later.`, r.status);
  return r.json();
}
function api(sleutel, pad, params = {}) {
  if (!sleutel) return Promise.reject(new ApiFout(tr`Enter your Rebrickable key under Settings first.`, 'sleutel'));
  const u = new URL(pad, BASIS);
  for (const [k, v] of Object.entries({ ...params, key: sleutel })) u.searchParams.set(k, v);
  return rij = rij.catch(() => {}).then(() => vraag(u));
}
async function allePaginas(sleutel, pad, params) {
  const uit = [];
  for (let page = 1; ; page++) {
    const d = await api(sleutel, pad, { ...params, page, page_size: 1000 });
    uit.push(...d.results);
    if (!d.next) return uit;
  }
}

export const naarCatalogus = s => ({ num: s.set_num, naam: s.name, jaar: s.year, themaId: s.theme_id, stukjes: s.num_parts, img: s.set_img_url || '', bron: 'rebrickable' });
export const haalSet = async (k, num) => naarCatalogus(await api(k, `sets/${encodeURIComponent(num)}/`));
export const zoekSets = async (k, tekst) => (await api(k, 'sets/', { search: tekst, max_year: 1989, page_size: 30 })).results.map(naarCatalogus);
export const haalCatalogus = async (k, van, tot) => (await allePaginas(k, 'sets/', { min_year: van, max_year: tot })).map(naarCatalogus);
export const haalThemas = async k => Object.fromEntries((await allePaginas(k, 'themes/')).map(t => [t.id, { naam: t.name, parent: t.parent_id }]));
export const haalSoorten = async k => Object.fromEntries((await allePaginas(k, 'part_categories/')).map(c => [c.id, c.name]));
export const haalKleuren = async k => Object.fromEntries((await allePaginas(k, 'colors/')).map(c => [c.id, { naam: c.name, rgb: c.rgb, bl: c.external_ids?.BrickLink?.ext_ids?.[0] ?? null }]));

export async function haalOnderdelen(k, num, soorten, kleuren) {
  const samen = new Map();
  for (const r of await allePaginas(k, `sets/${encodeURIComponent(num)}/parts/`, { inc_minifig_parts: 1 })) {
    if (r.is_spare) continue;
    const id = `${r.part.part_num}|${r.color.id}`;
    if (samen.has(id)) { samen.get(id).aantal += r.quantity; continue; }
    samen.set(id, {
      stukNum: r.part.part_num, naam: r.part.name, categorie: soorten[r.part.part_cat_id] || '',
      kleurId: r.color.id, kleur: r.color.name, rgb: r.color.rgb, blKleur: kleuren[r.color.id]?.bl ?? null,
      blNum: r.part.external_ids?.BrickLink?.[0] || '', img: r.part.part_img_url || '', aantal: r.quantity,
    });
  }
  return { num, opgehaald: new Date().toISOString(), stukjes: [...samen.values()] };
}
