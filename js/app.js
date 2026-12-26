import * as db from './db.js';
import * as L from './logica.js';
import * as rb from './rebrickable.js';
import { leesXlsx, maakXlsx } from './xlsx.js';
import { maakBackup, leesBackup, zetTerug, schrijfInMap } from './backup.js';

const VERSIE = '1.0'; // gelijk houden met sw.js

/* ---------- hulpjes ---------- */
class Veilig { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const plat = v => v === null || v === undefined || v === false ? '' : Array.isArray(v) ? v.map(plat).join('') : v instanceof Veilig ? v.s : esc(v);
const h = (s, ...w) => new Veilig(s.reduce((u, d, i) => u + plat(w[i - 1]) + d));
const $ = (s, w = document) => w.querySelector(s);
const vandaag = () => new Date().toLocaleDateString('sv-SE');
const datum = d => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
const aantal = (n, een, meer) => `${n} ${n === 1 ? een : meer}`;
const bevat = (zoek, ...velden) => { const t = velden.join(' ').toLowerCase(); return zoek.toLowerCase().split(/\s+/).every(w => t.includes(w)); };

const SOORT = { Instructie: 'Instructions', Doos: 'Box' };
const ICOON = {
  steen: h`<svg viewBox="0 0 34 26" fill="currentColor" aria-hidden="true"><rect x="5" y="1" width="9" height="7" rx="1.5"/><rect x="20" y="1" width="9" height="7" rx="1.5"/><rect x="1" y="6" width="32" height="19" rx="2"/></svg>`,
  sets: h`<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M5 5h4v2h6V5h4v2h2v12H3V7h2z"/></svg>`,
  beurs: h`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 6l1.5 1.5L7 5M3 12l1.5 1.5L7 11M3 18l1.5 1.5L7 17M11 6h10M11 12h10M11 18h10"/></svg>`,
  alles: h`<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M3 12h4v9H3zM10 7h4v14h-4zM17 3h4v18h-4z"/></svg>`,
  meer: h`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M3 7h9M18 7h3M3 17h3M12 17h9"/><circle cx="15" cy="7" r="2.6"/><circle cx="9" cy="17" r="2.6"/></svg>`,
  terug: h`<svg viewBox="0 0 24 24" width="24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>`,
};

/* ---------- toestand ---------- */
const S = { sets: [], catalogus: [], inst: {}, fotoUrl: new Map(), metLijst: new Set(), ophalen: null };
const F = { // filters, blijven staan zolang de app open is
  sets: { zoek: '', toon: 'alle', op: 'jaar' },
  beurs: { zoek: '', op: 'nummer', reden: 'alle', klaar: true },
  alles: { zoek: '', jaar: L.VAN, toon: 'alle' },
  stukjes: { zoek: '', kleur: '' },
};
const inst = k => S.inst[k];
const themas = () => inst('themas') || {};
const themaKeuze = () => inst('themaKeuze') || {};
const prijzen = () => inst('prijzen') || {};
async function zetPrijs(num, tekst) {
  const { [num]: oud, ...rest } = prijzen(), leeg = !String(tekst).trim(), bedrag = L.leesPrijs(tekst);
  if (!leeg && bedrag === null) throw new Error('Enter a price like 25 or 24.50.');
  if (leeg ? !oud : oud?.bedrag === bedrag) return;
  await zetInst('prijzen', leeg ? rest : { ...rest, [num]: { bedrag, datum: vandaag() } });
  await gewijzigd();
}
const prijsTekst = num => prijzen()[num] ? h` · ${L.euro(prijzen()[num].bedrag)}` : '';
const prijsVeld = (num, extra) => h`<label class="veld"><span>Guide price in euros${prijzen()[num] && `, entered ${datum(prijzen()[num].datum)}`}</span><input id="prijs" name="prijs" inputmode="decimal" autocomplete="off" placeholder="E.g. 24.50" value="${prijzen()[num]?.bedrag ?? ''}" ${extra}></label>`;
const blSet = (num, tab) => `https://www.bricklink.com/v2/catalog/catalogitem.page?S=${encodeURIComponent(num)}#T=${tab}`;
const blKnoppen = num => h`<a class="knop" target="_blank" rel="noopener" href="${blSet(num, 'S')}">For sale on BrickLink</a><a class="knop" target="_blank" rel="noopener" href="${blSet(num, 'P')}">BrickLink price guide</a>`;
async function zetInst(sleutel, waarde) { await db.bewaar('instellingen', { sleutel, waarde }); S.inst[sleutel] = waarde; }

async function laad() {
  const [sets, fotos, lijsten, catalogus, instellingen] = await Promise.all(db.TABELLEN.map(db.alles));
  for (const u of S.fotoUrl.values()) URL.revokeObjectURL(u);
  S.sets = sets; S.catalogus = catalogus;
  S.metLijst = new Set(lijsten.map(l => l.num));
  S.fotoUrl = new Map(fotos.map(f => [f.id, URL.createObjectURL(f.blob)]));
  S.inst = Object.fromEntries(instellingen.map(i => [i.sleutel, i.waarde]));
}
const vindSet = id => S.sets.find(s => s.id === id);
let wijziging = 0; // telt mee tijdens het schrijven van een back-up
async function gewijzigd() {
  wijziging++;
  if (!inst('gewijzigd')) await zetInst('gewijzigd', true);
  planMapBackup();
}

/* ---------- automatische back-up naar een map ---------- */
const kanMap = 'showDirectoryPicker' in window;
let mapTimer, mapBezig = false;
function planMapBackup(na = 10000) {
  if (!inst('backupMap')) return;
  clearTimeout(mapTimer);
  mapTimer = setTimeout(mapBackup, na);
}
async function mapBackup() {
  const map = inst('backupMap');
  if (!map || !inst('gewijzigd')) return;
  if (mapBezig) return planMapBackup();
  mapBezig = true;
  const oudeStaat = S.mapFout, bij = wijziging;
  try {
    if (await map.queryPermission({ mode: 'readwrite' }) !== 'granted') S.mapFout = 'toestemming';
    else {
      await schrijfInMap(map, inst('apparaat'), vandaag());
      S.mapFout = null;
      await zetInst('mapOp', Date.now());
      if (wijziging === bij) await zetInst('gewijzigd', false); else planMapBackup();
    }
  } catch (e) { console.error(e); S.mapFout = e.name === 'NotAllowedError' ? 'toestemming' : 'fout'; }
  mapBezig = false;
  if (S.mapFout !== oudeStaat && !$('#dialoog').open && !['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) await teken();
}
function mapMelding() {
  if (!inst('backupMap') || !S.mapFout) return '';
  return h`<div class="info"><span>${S.mapFout === 'toestemming' ? 'Chrome needs your permission again to save backups in your folder.' : 'The last automatic backup failed. Check that the folder still exists and has space.'}</span><div><button class="knop" data-actie="mapHerstel">${S.mapFout === 'toestemming' ? 'Allow' : 'Try again'}</button></div></div>`;
}
async function bewaarSet(...sets) {
  await db.bewaar('sets', ...sets);
  for (const s of sets) { const i = S.sets.findIndex(x => x.id === s.id); i < 0 ? S.sets.push(s) : S.sets[i] = s; }
  await gewijzigd();
  onthoudFotos(sets);
}
// Foto's van sets en gezochte stukjes blijven ook zonder internet beschikbaar.
async function onthoudFotos(sets) {
  if (!('caches' in window) || !navigator.serviceWorker?.controller) return;
  try {
    const c = await caches.open('my-brick-sets-photos');
    for (const u of new Set(sets.flatMap(s => [s.img, ...s.mist.map(m => m.img)]).filter(Boolean))) {
      if (await c.match(u)) continue;
      const al = await caches.match(u);
      const r = al || await fetch(u, { mode: 'cors' }).catch(() => fetch(u, { mode: 'no-cors' })).catch(() => null);
      if (r && (r.ok || r.type === 'opaque')) await c.put(u, r);
    }
  } catch { /* foto's zijn een extraatje; de gegevens zelf staan al vast */ }
}

/* ---------- meldingen en dialogen ---------- */
let meldTimer;
function meld(tekst, knop, actie, duur = 5000) {
  const m = $('#melding');
  m.innerHTML = h`<div><span>${tekst}</span>${knop && h`<button type="button">${knop}</button>`}</div>`;
  if (knop) $('button', m).onclick = () => { m.innerHTML = ''; actie(); };
  clearTimeout(meldTimer);
  if (duur) meldTimer = setTimeout(() => { m.innerHTML = ''; }, duur);
}
// Toont een formulier; geeft { knop, d: FormData } terug, of null bij annuleren.
function vraag(inhoud, naOpenen) {
  const dlg = $('#dialoog');
  if (dlg.open) dlg.close();
  return new Promise(ok => {
    let uit = null;
    dlg.innerHTML = h`<form>${inhoud}</form>`;
    const f = $('form', dlg);
    f.onsubmit = e => { e.preventDefault(); uit = { knop: e.submitter?.value || 'ok', d: new FormData(f) }; dlg.close(); };
    f.onclick = e => { if (e.target.closest('[data-sluit]')) dlg.close(); };
    dlg.onclose = () => { dlg.innerHTML = ''; ok(uit); };
    dlg.showModal();
    naOpenen?.(f);
  });
}
const annuleer = h`<button type="button" class="knop" data-sluit>Cancel</button>`;
const zeker = (kop, tekst, ja, gevaar) => vraag(h`<h2>${kop}</h2><p>${tekst}</p><div class="knoppen">${annuleer}<button class="knop ${gevaar ? 'gevaar' : 'hoofd'}">${ja}</button></div>`);

/* ---------- foto's ---------- */
async function maakFoto(bestand) {
  if (!bestand?.size) return null;
  let bmp;
  try { bmp = await createImageBitmap(bestand, { imageOrientation: 'from-image' }); } catch { throw new Error('This photo can’t be read. Try a JPG or PNG.'); }
  const k = Math.min(1, 1400 / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  const x = c.getContext('2d');
  x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
  x.drawImage(bmp, 0, 0, c.width, c.height);
  const blob = await new Promise(r => c.toBlob(r, 'image/jpeg', .85));
  const id = L.nieuwId();
  await db.bewaar('fotos', { id, blob });
  S.fotoUrl.set(id, URL.createObjectURL(blob));
  return id;
}
async function wisFotos(...ids) {
  ids = ids.filter(Boolean);
  if (!ids.length) return;
  await db.wis('fotos', ...ids);
  for (const i of ids) { URL.revokeObjectURL(S.fotoUrl.get(i)); S.fotoUrl.delete(i); }
}
const foto = (x, groot) => {
  const src = S.fotoUrl.get(x?.fotoId) || x?.img;
  return h`<span class="foto ${groot && 'groot'}">${ICOON.steen}${src && h`<img src="${src}" alt="" loading="${groot ? 'eager' : 'lazy'}">`}</span>`;
};
document.addEventListener('error', e => { if (e.target.tagName === 'IMG') e.target.remove(); }, true);

/* ---------- onderdelen van schermen ---------- */
const kop = (titel, { terug, rechts } = {}) => h`<header class="kop">${terug && h`<button class="rond" data-actie="terug" data-naar="${terug}" aria-label="Back">${ICOON.terug}</button>`}<h1>${titel}</h1>${rechts}</header>`;
const opties = (lijst, nu) => lijst.map(([w, t]) => h`<option value="${w}" ${String(w) === String(nu) && 'selected'}>${t}</option>`);
const filterKeus = (scherm, veld, label, lijst) => h`<select id="f-${veld}" data-filter="${scherm}.${veld}" aria-label="${label}">${opties(lijst, F[scherm][veld])}</select>`;
const zoekveld = (scherm, tekst) => h`<input id="f-zoek" type="search" data-filter="${scherm}.zoek" value="${F[scherm].zoek}" placeholder="${tekst}" aria-label="${tekst}">`;
const kleurvak = m => m.kleur && h`${m.rgb && h`<i class="kleur" style="background:#${/^[0-9a-f]{6}$/i.test(m.rgb) ? m.rgb : 'fff'}"></i>`}${m.kleur}`;
const chipStaat = (set, soort) => {
  const g = L.gezocht(set, soort), st = set[soort.toLowerCase()];
  if (st === 'nvt' || (!g && st === 'goed')) return '';
  return h`<span class="chip ${g === 'ontbreekt' ? 'mist' : g ? 'beter' : ''}">${SOORT[soort]} ${L.STATEN[st].toLowerCase()}</span>`;
};
const setRij = s => h`<li><a class="rij" href="#/set/${s.id}">${foto(s)}<span><span class="naam">${s.naam || 'Unnamed'}</span><br><span class="stil num">${s.num}${s.jaar && ` · ${s.jaar}`}${prijsTekst(s.num)}</span>
  <span class="chips">${s.compleet === 'incompleet' ? h`<span class="chip mist">${s.mist.length ? aantal(s.mist.reduce((n, m) => n + m.aantal, 0), 'part wanted', 'parts wanted') : 'Incomplete'}</span>` : s.compleet === 'compleet' ? h`<span class="chip goed">Complete</span>` : ''}${chipStaat(s, 'Instructie')}${chipStaat(s, 'Doos')}</span></span><span></span></a></li>`;

function voortgang() {
  const o = S.ophalen;
  if (!o) return '';
  return h`<div class="info" id="voortgang"><span>Getting details: ${o.klaar} of ${o.totaal} sets. Keep the app open.</span><progress max="${o.totaal}" value="${o.klaar}"></progress><div><button class="knop" data-actie="stopOphalen">Stop</button></div></div>`;
}
function backupHerinnering() {
  if (inst('backupMap')) return mapMelding();
  const op = inst('backupOp');
  if (!S.sets.length || !inst('gewijzigd') || (op && Date.now() - op < 14 * 864e5)) return '';
  return h`<div class="info"><span>${op ? `Your last backup is from ${datum(op)}.` : 'You have no backup yet.'} Your collection is stored only on this device.</span><div><button class="knop" data-actie="backup">Make backup</button></div></div>`;
}

/* ---------- scherm: mijn sets ---------- */
function lijstSets() {
  const f = F.sets;
  const cmp = { jaar: (a, b) => (a.jaar || 9999) - (b.jaar || 9999), nummer: () => 0, naam: (a, b) => a.naam.localeCompare(b.naam, 'nl'), prijs: (a, b) => (prijzen()[b.num]?.bedrag ?? -1) - (prijzen()[a.num]?.bedrag ?? -1) }[f.op];
  const rijen = S.sets.filter(s => bevat(f.zoek, s.num, s.naam, s.jaar, s.opmerking) && ({
    alle: true, incompleet: s.compleet === 'incompleet', instructie: !!L.gezocht(s, 'Instructie'), doos: !!L.gezocht(s, 'Doos'), klaar: s.compleet === 'compleet' && !L.gezocht(s, 'Instructie') && !L.gezocht(s, 'Doos'),
  })[f.toon]).sort((a, b) => cmp(a, b) || L.vergelijkNummer(a.num, b.num));
  return rijen.length ? h`<ul class="lijst">${rijen.map(setRij)}</ul>` : h`<div class="leeg"><p>No sets match this search.</p></div>`;
}
function schermSets() {
  if (!S.sets.length) return h`${kop('My Brick Sets')}<div class="leeg"><h2>Start with your Excel file</h2><p>The app imports your sets, the condition of instructions and boxes, and your notes. Everything stays on this device.</p>
    <button class="knop hoofd" data-actie="kiesBestand" data-doel="excel">Import Excel</button><button class="knop" data-actie="kiesBestand" data-doel="backup">Restore backup</button><button class="knop" data-actie="nieuweSet">Add a set yourself</button></div>`;
  const waarde = L.prijsTotaal(S.sets.map(s => s.num), prijzen());
  return h`${kop(`My Brick Sets (${S.sets.length})`, { rechts: h`<button class="knop" data-actie="nieuweSet">Add set</button>` })}${backupHerinnering()}${voortgang()}
    <div class="balk"><div class="zoekrij">${zoekveld('sets', 'Search by number or name')}
    ${filterKeus('sets', 'toon', 'Show', [['alle', 'All sets'], ['incompleet', 'Incomplete'], ['instructie', 'Instructions wanted'], ['doos', 'Box wanted'], ['klaar', 'Nothing wanted']])}
    ${filterKeus('sets', 'op', 'Sort', [['jaar', 'By year'], ['nummer', 'By number'], ['naam', 'By name'], ['prijs', 'By guide price']])}</div>${waarde.met > 0 && h`<p class="stil">Guide value ${L.euro(waarde.som)}, based on ${waarde.met} of ${aantal(waarde.van, 'set', 'sets')}</p>`}</div><div id="lijst">${lijstSets()}</div>`;
}

/* ---------- scherm: één set ---------- */
const keuze = (set, veld, titel, waarden) => h`<fieldset class="keuze"><legend>${titel}</legend><div class="opties">${waarden.map(([w, t]) => h`<label><input type="radio" id="k-${veld}-${w}" name="${veld}" value="${w}" data-staat="${set.id}" ${set[veld] === w && 'checked'}><span>${t}</span></label>`)}</div></fieldset>`;
const zoekSchakel = (set, soort) => {
  const st = set[soort.toLowerCase()];
  if (st === 'nvt') return '';
  return h`<label class="schakel"><input type="checkbox" id="z-${soort}" data-zoek="${soort}" data-set="${set.id}" ${L.gezocht(set, soort) && 'checked'}><span>${st === 'ontbreekt' ? 'Put on the fair list' : 'Look for a better copy (fair list)'}</span></label>`;
};
const STAAT_KEUZE = ['goed', 'redelijk', 'slecht', 'ontbreekt', 'nvt'].map(k => [k, L.STATEN[k]]);
const mistRij = (set, m) => h`<li><button class="rij ${m.gevonden && 'gevonden'}" data-actie="bewerkStuk" data-set="${set.id}" data-stuk="${m.id}">${foto(m)}<span><span class="naam">${m.naam}</span><br><span class="stil">${kleurvak(m)}${m.stukNum && ` · ${m.stukNum}`}</span><span class="chips"><span class="chip mist">${m.reden === 'versleten' ? 'Worn' : 'Missing'}</span>${m.gevonden && h`<span class="chip goed">Found</span>`}</span>${m.notitie && h`<span class="stil">${m.notitie}</span>`}</span><strong class="num">${m.aantal}×</strong></button></li>`;

function schermSet(id) {
  const s = vindSet(id);
  if (!s) return h`${kop('Set not found', { terug: '#/sets' })}<div class="leeg"><p>This set is no longer in your collection.</p></div>`;
  const pad = L.themaPad(themas(), s.themaId);
  const n = encodeURIComponent(s.num);
  const lijstKlaar = S.metLijst.has(s.num);
  return h`${kop(s.num, { terug: '#/sets', rechts: h`<button class="knop" data-actie="bewerkSet" data-set="${s.id}">Edit</button>` })}
  <div class="setkop">${foto(s, true)}<div class="balk"><h2 style="font-size:1.35rem">${s.naam || 'Unnamed'}</h2><p class="stil">${[s.jaar, s.aantalStukjes && aantal(s.aantalStukjes, 'part', 'parts'), pad].filter(Boolean).join(' · ')}</p>
  <div class="knoppen"><a class="knop" target="_blank" rel="noopener" href="${s.link || `https://brickset.com/sets/${n}`}">${!s.link || /brickset/.test(s.link) ? 'Brickset' : 'Link'}</a>
  <button class="knop" data-actie="haalSet" data-set="${s.id}">${lijstKlaar ? 'Refresh details' : 'Get details'}</button></div></div></div>
  ${s.nietGevonden && h`<div class="info"><span>Rebrickable needs the exact number of this set, such as 615-1 or 615-2. Choose Get details to find it.</span></div>`}
  <section class="vlak">${keuze(s, 'compleet', 'Parts', [['compleet', 'Complete'], ['incompleet', 'Incomplete'], ['onbekend', 'Unknown']])}
    ${s.nogAanwijzen && h`<div class="info" style="margin:0 -16px"><span>Parts still to pick${s.opmerking && h`: “${s.opmerking}”`}. This line stays on the fair list until you are done.</span><div><button class="knop" data-actie="aangewezen" data-set="${s.id}">All parts are picked</button></div></div>`}
    ${s.mist.length > 0 && h`<ul class="lijst" style="margin:0 -16px;border-top:1px solid var(--lijn)">${s.mist.map(m => mistRij(s, m))}</ul>`}
    <div class="knoppen"><a class="knop hoofd" href="#/set/${s.id}/stukjes">Pick parts</a><button class="knop" data-actie="nieuwStuk" data-set="${s.id}">Enter by hand</button></div></section>
  <section class="vlak">${keuze(s, 'instructie', 'Instructions', STAAT_KEUZE)}${zoekSchakel(s, 'Instructie')}</section>
  <section class="vlak">${keuze(s, 'doos', 'Box', STAAT_KEUZE)}${zoekSchakel(s, 'Doos')}</section>
  <section class="vlak"><h2>Price</h2>${prijsVeld(s.num, h`data-prijs="${s.num}"`)}<div class="knoppen">${blKnoppen(s.num)}</div></section>
  <section class="vlak"><label class="veld"><span>Notes</span><textarea id="opm" data-opmerking="${s.id}">${s.opmerking}</textarea></label>
    <div class="knoppen"><label class="knop">${s.fotoId ? 'Replace my photo' : 'Add my photo'}<input type="file" accept="image/*" hidden data-setfoto="${s.id}"></label>${s.fotoId && h`<button class="knop" data-actie="wisSetFoto" data-set="${s.id}">Remove my photo</button>`}<button class="knop gevaar" data-actie="wisSet" data-set="${s.id}">Delete set</button></div></section>`;
}

/* ---------- scherm: stukjes aanwijzen ---------- */
let huidigeLijst = null;
const stukId = p => `${p.stukNum}|${p.kleurId}`;
function lijstStukjes() {
  const s = vindSet(route()[1]), f = F.stukjes;
  const groepen = new Map();
  for (const p of huidigeLijst.stukjes) {
    if (!bevat(f.zoek, p.naam, p.stukNum, p.kleur, p.categorie) || (f.kleur && f.kleur !== p.kleur)) continue;
    const g = p.categorie || 'Other';
    groepen.has(g) ? groepen.get(g).push(p) : groepen.set(g, [p]);
  }
  if (!groepen.size) return h`<div class="leeg"><p>No parts found.</p></div>`;
  return [...groepen].sort((a, b) => a[0].localeCompare(b[0])).map(([g, ps]) => h`<h2 class="groep">${g}</h2><ul class="lijst">${ps.sort((a, b) => a.naam.localeCompare(b.naam, 'en', { numeric: true })).map(p => {
    const m = s.mist.find(x => x.bron === stukId(p));
    return h`<li class="rij stuk ${m && 'aan'}">${foto(p)}<span><span class="naam">${p.naam}</span><br><span class="stil">${kleurvak(p)} · ${p.aantal}× in set</span>${m && h`<br><button class="knop" style="margin-top:6px" data-actie="wisselReden" data-stuk="${m.id}">${m.reden === 'versleten' ? 'Worn' : 'Missing'}, change</button>`}</span>
      <span class="teller"><button data-actie="tel" data-d="-1" data-p="${stukId(p)}" id="min-${stukId(p)}" aria-label="Fewer ${p.naam}">−</button><output>${m?.aantal || 0}</output><button data-actie="tel" data-d="1" data-p="${stukId(p)}" id="plus-${stukId(p)}" aria-label="More ${p.naam}">+</button></span></li>`;
  })}</ul>`);
}
async function schermStukjes(id) {
  const s = vindSet(id);
  if (!s) return schermSet(id);
  huidigeLijst = await db.haal('lijsten', s.num);
  const boven = kop(`Parts of ${s.num}`, { terug: `#/set/${id}` });
  if (!huidigeLijst?.stukjes.length) return h`${boven}<div class="leeg"><h2>${huidigeLijst ? 'Rebrickable has no parts list for this set' : 'The parts list is not downloaded yet'}</h2><p>${huidigeLijst ? 'Enter the parts you want by hand, with a photo if you like.' : 'Get it from Rebrickable, or enter a part by hand.'}</p>${!huidigeLijst && h`<button class="knop hoofd" data-actie="haalSet" data-set="${id}">Get details</button>`}<button class="knop" data-actie="nieuwStuk" data-set="${id}">Enter by hand</button></div>`;
  const kleuren = [...new Set(huidigeLijst.stukjes.map(p => p.kleur))].sort();
  if (!kleuren.includes(F.stukjes.kleur)) F.stukjes.kleur = '';
  return h`${boven}<div class="balk"><p>Tap + for every part that is missing or worn.</p><div class="zoekrij">${zoekveld('stukjes', 'Search parts, e.g. plate 1 x 1')}${filterKeus('stukjes', 'kleur', 'Colour', [['', 'All colours'], ...kleuren.map(k => [k, k])])}<button class="knop" data-actie="nieuwStuk" data-set="${id}">Enter by hand</button></div></div><div id="lijst">${lijstStukjes()}</div>`;
}

/* ---------- scherm: beurslijst ---------- */
const TABS = [['stukjes', 'Parts'], ['instructies', 'Instructions'], ['dozen', 'Boxes']];
const beursTab = () => TABS.some(t => t[0] === route()[1]) ? route()[1] : 'stukjes';
function beursRij(r, op) {
  const { set: s, m } = r;
  const vanSet = h`<span class="stil"><span class="num">${s.num}</span> ${s.naam}${s.jaar && ` · ${s.jaar}`}</span>`;
  if (r.soort === 'notitie') return h`<li><a class="rij" href="#/set/${s.id}">${foto(s)}<span><span class="naam">${s.opmerking || 'Incomplete, parts not picked yet'}</span><br>${vanSet}<span class="chips"><span class="chip beter">Parts still to pick</span></span></span><span></span></a></li>`;
  const vink = h`<label class="vink"><input type="checkbox" id="v-${m?.id || r.soort + s.id}" data-gevonden="${s.id}" data-wat="${m?.id || r.soort}" ${r.gevonden && 'checked'} aria-label="Found: ${m?.naam || `${SOORT[r.soort]} ${s.num}`}"></label>`;
  if (!m) return h`<li class="rij ${r.gevonden && 'gevonden'}">${foto(s)}<a href="#/set/${s.id}" style="color:inherit;text-decoration:none"><span class="naam">${s.naam}</span><br><span class="stil num">${s.num}${s.jaar && ` · ${s.jaar}`}</span><span class="chips"><span class="chip ${r.reden === 'ontbreekt' ? 'mist' : 'beter'}">${r.reden === 'ontbreekt' ? 'Missing' : 'Better copy wanted'}</span></span></a>${vink}</li>`;
  const bl = m.stukNum && `https://www.bricklink.com/v2/catalog/catalogitem.page?P=${encodeURIComponent(m.blNum || m.stukNum)}${m.blKleur != null ? `#T=C&C=${encodeURIComponent(m.blKleur)}` : ''}`;
  return h`<li class="rij ${r.gevonden && 'gevonden'}">${foto(m)}<span><span class="naam">${m.aantal}× ${m.naam}</span><br><span class="stil">${kleurvak(m)}${m.stukNum && h` · ${bl ? h`<a href="${bl}" target="_blank" rel="noopener">${m.stukNum}</a>` : ''}`}</span>${op !== 'nummer' && h`<br><a href="#/set/${s.id}" style="text-decoration:none">${vanSet}</a>`}${m.notitie && h`<br><span class="stil">${m.notitie}</span>`}${m.reden === 'versleten' && h`<span class="chips"><span class="chip beter">Replaces worn part</span></span>`}</span>${vink}</li>`;
}
function lijstBeurs() {
  const f = F.beurs, tab = beursTab();
  let op = f.op;
  if (tab !== 'stukjes' && L.SORTERINGEN[op].stukjes) op = 'nummer';
  const alle = L.beurslijst(S.sets)[tab];
  const rijen = L.sorteer(alle.filter(r => (f.klaar || !r.gevonden) && (tab === 'stukjes' || f.reden === 'alle' || r.reden === f.reden)
    && bevat(f.zoek, r.set.num, r.set.naam, r.set.jaar, r.m ? [r.m.naam, r.m.kleur, r.m.stukNum, r.m.categorie, r.m.notitie].join(' ') : r.set.opmerking)), op);
  if (!alle.length) return h`<div class="leeg"><h2>Nothing to find</h2><p>${{ stukjes: 'Pick the missing parts of a set and they will show up here.', instructies: 'All your instructions are fine.', dozen: 'All your boxes are fine.' }[tab]}</p></div>`;
  if (!rijen.length) return h`<div class="leeg"><p>No results with these filters.</p></div>`;
  // Per set groeperen heeft alleen zin bij stukjes; bij een doos is de rij zelf al de set.
  const uit = [], metGroep = tab === 'stukjes' ? op !== 'naam' : op === 'jaar';
  let vorige = null, blok = [];
  const spoel = () => { if (blok.length) uit.push(h`${metGroep && h`<h2 class="groep"><span>${vorige}</span><span class="stil">${blok.length}</span></h2>`}<ul class="lijst">${blok}</ul>`); blok = []; };
  for (const r of rijen) {
    const g = metGroep ? String(L.SORTERINGEN[op].groep(r)) : '';
    if (g !== vorige) { spoel(); vorige = g; }
    blok.push(beursRij(r, op));
  }
  spoel();
  return uit;
}
function schermBeurs() {
  const b = L.beurslijst(S.sets), tab = beursTab();
  const gevonden = [...b.stukjes, ...b.instructies, ...b.dozen].filter(r => r.gevonden).length;
  const sorts = Object.entries(L.SORTERINGEN).filter(([, s]) => tab === 'stukjes' || !s.stukjes).map(([k, s]) => [k, `By ${s.label.toLowerCase()}`]);
  return h`${kop('Fair list')}<div class="tabs">${TABS.map(([k, t]) => h`<a href="#/beurs/${k}" ${tab === k && h`aria-current="page"`}>${t} (${b[k].filter(r => !r.gevonden).length})</a>`)}</div>
  ${gevonden > 0 && h`<div class="info"><span>${aantal(gevonden, 'found item', 'found items')} ticked off. Update your collection when you get home.</span><div><button class="knop" data-actie="verwerk">Update collection</button></div></div>`}
  <div class="balk"><div class="zoekrij">${zoekveld('beurs', 'Search this list')}${filterKeus('beurs', 'op', 'Sort', sorts)}${tab !== 'stukjes' && filterKeus('beurs', 'reden', 'Show', [['alle', 'Everything'], ['ontbreekt', 'Missing'], ['beter', 'Better wanted']])}</div>
  <label class="schakel"><input type="checkbox" id="f-klaar" data-filter="beurs.klaar" ${F.beurs.klaar && 'checked'}><span>Also show what I already found</span></label></div><div id="lijst">${lijstBeurs()}</div>`;
}

/* ---------- scherm: overzicht ---------- */
function lijstAlles() {
  const f = F.alles, bezit = new Map(S.sets.map(s => [s.num, s]));
  const rijen = S.catalogus.filter(c => (f.zoek ? true : c.jaar === Number(f.jaar)) && bevat(f.zoek, c.num, c.naam, c.jaar)
    && ({ alle: true, niet: !bezit.has(c.num) && L.teltMee(c, themas(), themaKeuze()), wel: bezit.has(c.num), telt: !L.teltMee(c, themas(), themaKeuze()) })[f.toon])
    .sort((a, b) => a.jaar - b.jaar || L.vergelijkNummer(a.num, b.num));
  if (!rijen.length) return h`<div class="leeg"><p>No sets found.</p></div>`;
  return h`<p class="groep"><span>${f.zoek ? 'All years' : f.jaar}</span><span class="stil">${aantal(rijen.length, 'set', 'sets')}</span></p><ul class="lijst">${rijen.slice(0, 400).map(c => {
    const s = bezit.get(c.num), telt = L.teltMee(c, themas(), themaKeuze());
    return h`<li><button class="rij" data-actie="catalogus" data-num="${c.num}">${foto(c)}<span><span class="naam">${c.naam}</span><br><span class="stil num">${c.num}${f.zoek && ` · ${c.jaar}`}${c.stukjes ? ` · ${c.stukjes} pcs` : ''}${prijsTekst(c.num)}</span><span class="chips">${s && h`<span class="chip goed">Owned</span>`}${!telt && h`<span class="chip">${c.bron === 'excel' ? 'From your Excel' : 'Not counted'}</span>`}</span></span><span></span></button></li>`;
  })}</ul>`;
}
function schermAlles() {
  const heeftRb = !!inst('catalogusOp');
  const haalKnop = h`<button class="knop ${!heeftRb && 'hoofd'}" data-actie="haalCatalogus">${heeftRb ? 'Refresh overview' : 'Get all sets 1975–1985'}</button>`;
  if (!S.catalogus.length) return h`${kop('Overview 1975–1985')}<div class="leeg"><h2>No overview yet</h2><p>Get the list of all sets from Rebrickable. Then you can see how much you own of each year.</p>${haalKnop}</div>`;
  const nietBezit = S.catalogus.filter(c => L.teltMee(c, themas(), themaKeuze()) && !S.sets.some(s => s.num === c.num)).map(c => c.num);
  const nog = L.prijsTotaal(nietBezit, prijzen());
  const p = L.percentages(S.catalogus, S.sets, themas(), themaKeuze());
  const inCat = new Set(S.catalogus.filter(c => c.bron !== 'excel').map(c => c.num));
  const onbekend = S.sets.filter(s => s.jaar >= L.VAN && s.jaar <= L.TOT && !inCat.has(s.num));
  return h`${kop('Overview 1975–1985')}
  ${heeftRb ? h`<section class="vlak"><div><span class="groot-getal">${L.procent(p.totaal)}</span><p class="stil">${p.totaal.bezit} of ${p.totaal.totaal} building sets owned</p>${nog.met > 0 && h`<p class="stil">Still to buy: ${L.euro(nog.som)}, based on ${nog.met} of ${aantal(nog.van, 'set', 'sets')} with a guide price</p>`}</div>
    <div class="jaren">${p.jaren.map(j => h`<button class="jaar num" id="j-${j.jaar}" data-actie="jaar" data-jaar="${j.jaar}" aria-pressed="${String(!F.alles.zoek && Number(F.alles.jaar) === j.jaar)}" title="${j.jaar}: ${j.bezit} of ${j.totaal}"><span>${j.jaar}</span><span class="meter"><i style="width:${j.totaal ? j.bezit / j.totaal * 100 : 0}%"></i></span><span>${L.procent(j)}</span><span class="stil">${j.bezit}/${j.totaal}</span></button>`)}</div>
    <p class="stil">Books, spare parts and accessories are not counted. <a href="#/themas">Choose what counts</a>.</p></section>
    ${onbekend.length > 0 && h`<div class="info"><span>Rebrickable doesn’t list these sets of yours under this number, so they are not counted. Open one and choose Get details to find the right number.</span><div class="knoppen">${onbekend.map(s => h`<a class="knop" href="#/set/${s.id}">${s.num}</a>`)}</div></div>`}`
    : h`<div class="info"><span>This is the list from your Excel file. Get the full list from Rebrickable to see your percentages.</span><div>${haalKnop}</div></div>`}
  <div class="balk"><div class="zoekrij">${zoekveld('alles', 'Search all years')}${filterKeus('alles', 'jaar', 'Year', Array.from({ length: L.TOT - L.VAN + 1 }, (_, i) => [L.VAN + i, L.VAN + i]))}${filterKeus('alles', 'toon', 'Show', [['alle', 'All sets'], ['niet', 'Not owned yet'], ['wel', 'Owned'], ['telt', 'Not counted']])}</div></div><div id="lijst">${lijstAlles()}</div>
  ${heeftRb && h`<div class="balk">${haalKnop}<p class="stil">Updated on ${datum(inst('catalogusOp'))}. Data from <a href="https://rebrickable.com" target="_blank" rel="noopener">Rebrickable</a>.</p></div>`}`;
}
function schermThemas() {
  const per = new Map();
  for (const c of S.catalogus) if (c.themaId) { const g = per.get(c.themaId) || []; g.push(c); per.set(c.themaId, g); }
  const rijen = [...per].map(([id, cs]) => ({ id, pad: L.themaPad(themas(), id) || `Theme ${id}`, n: cs.length, telt: cs.filter(c => L.teltMee(c, themas(), themaKeuze())).length })).sort((a, b) => a.pad.localeCompare(b.pad));
  return h`${kop('What counts?', { terug: '#/alles' })}<div class="balk"><p>Turn a theme off to leave it out of your percentage. To change a single set, tap it in the overview.</p></div>
  <div class="vlak">${rijen.map(r => h`<label class="schakel"><input type="checkbox" id="t-${r.id}" data-thema="${r.id}" ${r.telt > 0 && 'checked'}><span>${r.pad} <span class="stil">(${r.telt} of ${aantal(r.n, 'set', 'sets')} counted)</span></span></label>`)}</div>`;
}

/* ---------- scherm: meer ---------- */
function schermMeer() {
  const zonder = S.sets.filter(s => !S.metLijst.has(s.num) && !s.nietGevonden).length;
  const mis = S.sets.filter(s => s.nietGevonden);
  return h`${kop('Settings')}${voortgang()}${mapMelding()}
  <section class="vlak"><h2>Backup</h2><p>${inst('backupOp') ? `Last backup: ${datum(inst('backupOp'))}.` : 'You have not made a backup yet.'} The file holds everything, including your own photos. You can also use it to move your collection to another device.</p><div class="knoppen"><button class="knop hoofd" data-actie="backup">Make backup</button><button class="knop" data-actie="kiesBestand" data-doel="backup">Restore backup</button></div></section>
  <section class="vlak"><h2>Automatic backup to a folder</h2>${!kanMap ? h`<p>This browser can’t save to a folder. Use Chrome 132 or newer on Android, or Chrome or Edge on a computer.</p>`
    : inst('backupMap') ? h`<p>Folder: <strong>${inst('backupMap').name}</strong>. ${inst('mapOp') ? `Last saved ${new Date(inst('mapOp')).toLocaleString('en-GB', { dateStyle: 'medium', timeStyle: 'short' })}.` : 'Nothing saved yet.'} The app saves a backup shortly after each change, one file per day, and keeps the last 10.</p><div class="knoppen"><button class="knop" data-actie="kiesMap">Choose another folder</button><button class="knop" data-actie="stopMap">Turn off</button></div>`
    : h`<p>Choose a folder and the app saves a backup there after each change. Handy if Syncthing or another app syncs that folder.</p><div class="knoppen"><button class="knop hoofd" data-actie="kiesMap">Choose folder</button></div>`}</section>
  <section class="vlak"><h2>Excel</h2><p>Sets you already have are skipped when importing.</p><div class="knoppen"><button class="knop" data-actie="kiesBestand" data-doel="excel">Import Excel</button><button class="knop" data-actie="excelUit">Export to Excel</button></div></section>
  <section class="vlak"><h2>Details and photos from Rebrickable</h2><p>Create a free account at <a href="https://rebrickable.com/api/" target="_blank" rel="noopener">rebrickable.com/api</a> and request an API key there. The key stays on this device and is not included in the backup.</p>
    <label class="veld"><span>API key</span><input id="sleutel" type="password" autocomplete="off" value="${inst('sleutel') || ''}"></label>
    <div class="knoppen"><button class="knop" data-actie="sleutel">Save key</button><button class="knop hoofd" data-actie="haalAlles" ${(!zonder || S.ophalen) && 'disabled'}>${zonder ? `Get details for ${aantal(zonder, 'set', 'sets')}` : 'All sets are up to date'}</button></div>
    ${mis.length > 0 && h`<p>Check the number of: ${mis.map((s, i) => h`${i > 0 && ', '}<a href="#/set/${s.id}">${s.num}</a>`)}. Open the set and choose Get details.</p>`}</section>
  <section class="vlak"><h2>My Brick Sets, version ${VERSIE}</h2><p class="stil">Set and part data and photos come from <a href="https://rebrickable.com" target="_blank" rel="noopener">Rebrickable</a>. LEGO® is a trademark of the LEGO Group, which does not sponsor or endorse this app.</p></section>`;
}

/* ---------- navigatie ---------- */
const route = () => (location.hash.slice(2) || 'sets').split('/').map(decodeURIComponent);
const NAV = [['sets', 'My sets', 'sets'], ['beurs', 'Fair list', 'beurs'], ['alles', 'Overview', 'alles'], ['meer', 'Settings', 'meer']];
let vorigPad = null, tekenNr = 0;
const scroll = new Map();
async function teken() {
  const [a, id, sub] = route(), pad = location.hash, nr = ++tekenNr;
  const inhoud = a === 'set' ? (sub === 'stukjes' ? await schermStukjes(id) : schermSet(id)) : a === 'beurs' ? schermBeurs() : a === 'alles' ? schermAlles() : a === 'themas' ? schermThemas() : a === 'meer' ? schermMeer() : schermSets();
  if (nr !== tekenNr) return;
  const focus = document.activeElement?.id, y = scrollY;
  $('#app').innerHTML = inhoud;
  const actief = { set: 'sets', themas: 'alles' }[a] || a;
  $('#nav').innerHTML = h`${NAV.map(([k, t, i]) => h`<a href="#/${k}" ${actief === k && h`aria-current="page"`}>${ICOON[i]}<span>${t}</span></a>`)}`;
  if (pad !== vorigPad) { scrollTo(0, scroll.get(pad) || 0); vorigPad = pad; }
  else { scrollTo(0, y); if (focus) document.getElementById(focus)?.focus({ preventScroll: true }); }
}
const tekenLijst = () => { $('#lijst').innerHTML = plat({ sets: lijstSets, beurs: lijstBeurs, alles: lijstAlles, set: lijstStukjes }[route()[0]]?.() ?? lijstSets()); };
addEventListener('scroll', () => { if (vorigPad === location.hash) scroll.set(vorigPad, scrollY); }, { passive: true });
addEventListener('hashchange', () => { if ($('#dialoog').open) $('#dialoog').close(); teken(); });

/* ---------- gegevens ophalen ---------- */
async function haalBasis() {
  const k = inst('sleutel');
  if (!inst('kleuren')) await zetInst('kleuren', await rb.haalKleuren(k));
  if (!inst('soorten')) await zetInst('soorten', await rb.haalSoorten(k));
  if (!inst('themas')) await zetInst('themas', await rb.haalThemas(k));
}
async function werkBij(id, info) {
  const s0 = vindSet(id), num = info?.num || s0.num;
  info ||= await rb.haalSet(inst('sleutel'), num);
  const lijst = await rb.haalOnderdelen(inst('sleutel'), num, inst('soorten'), inst('kleuren'));
  await db.bewaar('lijsten', lijst);
  S.metLijst.add(num);
  const s = vindSet(id); // kan intussen gewijzigd of verwijderd zijn
  if (s) await bewaarSet({ ...s, num, naam: s.naam || info.naam, jaar: s.jaar || info.jaar, img: info.img, themaId: info.themaId, aantalStukjes: info.stukjes, nietGevonden: false, nummerGok: false });
}
// Uitvoeringen met hetzelfde basisnummer, bijvoorbeeld 615-1 en 615-2.
async function zoekUitvoeringen(num) {
  const basis = num.split('-')[0];
  return (await rb.zoekSets(inst('sleutel'), basis)).filter(c => c.num.startsWith(basis + '-'));
}
// Haalt later alsnog op wat zonder internet is toegevoegd.
const vulAan = () => { if (navigator.onLine && inst('sleutel') && S.metLijst.size && S.sets.some(s => !S.metLijst.has(s.num) && !s.nietGevonden)) haalAlles(); };
async function haalAlles() {
  if (S.ophalen) return;
  if (!inst('sleutel')) { meld('Enter your Rebrickable key first.'); return; }
  const ids = S.sets.filter(s => !S.metLijst.has(s.num) && !s.nietGevonden).map(s => s.id);
  const o = S.ophalen = { klaar: 0, totaal: ids.length, stop: false };
  teken();
  let mis = 0, fout = null;
  try {
    await haalBasis();
    for (const id of ids) {
      if (o.stop) break;
      if (vindSet(id)) try {
        if (vindSet(id).nummerGok) {
          const kand = await zoekUitvoeringen(vindSet(id).num);
          if (kand.length !== 1) throw new rb.ApiFout('', 404); // de gebruiker moet kiezen
          await werkBij(id, kand[0]);
        } else await werkBij(id);
      } catch (e) {
        if (e.code !== 404) throw e;
        mis++;
        await bewaarSet({ ...vindSet(id), nietGevonden: true });
      }
      o.klaar++;
      const v = $('#voortgang');
      if (v) v.outerHTML = voortgang();
    }
  } catch (e) { fout = e; }
  S.ophalen = null;
  await teken();
  if (fout) meld(`${fout.message} ${o.klaar} of ${o.totaal} sets are done.`, null, null, 9000);
  else if (!o.stop) meld(`Done.${mis ? ` ${aantal(mis, 'set needs', 'sets need')} the right number, see Settings.` : ' All details are in.'}`, null, null, 8000);
}
// Laat de gebruiker de juiste uitvoering kiezen, bijvoorbeeld 615-1 of 615-2.
async function kiesUitvoering(kandidaten, tekst) {
  const r = await vraag(h`<h2>Which set is it?</h2><p>${tekst}</p><ul class="lijst">${kandidaten.map((c, i) => h`<li><label class="rij">${foto(c)}<span><span class="naam">${c.naam}</span><br><span class="stil num">${c.num} · ${c.jaar}</span></span><input type="radio" name="num" value="${c.num}" required ${!i && 'checked'}></label></li>`)}</ul><div class="knoppen">${annuleer}<button class="knop hoofd">Choose</button></div>`);
  return r && kandidaten.find(c => c.num === r.d.get('num'));
}

/* ---------- formulieren ---------- */
async function stukFormulier(set, m) {
  const eigen = !m?.bron;
  const r = await vraag(h`<h2>${m ? m.naam : 'Add part'}</h2>
    ${eigen && h`<label class="veld"><span>What are you looking for?</span><input name="naam" required value="${m?.naam || ''}" placeholder="E.g. sticker for left door"></label><label class="veld"><span>Colour</span><input name="kleur" list="kleuren" value="${m?.kleur || ''}"></label><datalist id="kleuren">${Object.values(inst('kleuren') || {}).map(k => h`<option value="${k.naam}">`)}</datalist><label class="veld"><span>Part number (if you know it)</span><input name="stukNum" value="${m?.stukNum || ''}"></label>`}
    <label class="veld"><span>Quantity</span><input name="aantal" type="number" inputmode="numeric" min="1" max="999" required value="${m?.aantal || 1}"></label>
    <label class="veld"><span>Reason</span><select name="reden">${opties([['ontbreekt', 'Missing'], ['versleten', 'Worn or damaged']], m?.reden)}</select></label>
    <label class="veld"><span>Note</span><input name="notitie" value="${m?.notitie || ''}"></label>
    <label class="veld"><span>My photo</span><input name="foto" type="file" accept="image/*"></label>
    <div class="knoppen">${m && h`<button class="knop gevaar" value="wis" formnovalidate>Remove</button>`}${annuleer}<button class="knop hoofd" value="ok">Save</button></div>`,
  f => { const ok = $('button[value=ok]', f); f.onkeydown = e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); ok.click(); } }; });
  if (!r) return;
  const s = vindSet(set.id);
  if (r.knop === 'wis') {
    await bewaarSet({ ...s, mist: s.mist.filter(x => x.id !== m.id) });
    await wisFotos(m.fotoId);
    return teken();
  }
  const d = k => String(r.d.get(k) ?? '').trim();
  const fotoId = await maakFoto(r.d.get('foto'));
  const nieuw = { id: L.nieuwId(), bron: null, img: '', categorie: eigen ? 'Entered by hand' : '', gevonden: false, fotoId: null, ...m, aantal: Math.max(1, parseInt(d('aantal'), 10) || 1), reden: d('reden'), notitie: d('notitie') };
  if (eigen) {
    const k = Object.values(inst('kleuren') || {}).find(x => x.naam.toLowerCase() === d('kleur').toLowerCase());
    Object.assign(nieuw, { naam: d('naam'), kleur: k?.naam || d('kleur'), rgb: k?.rgb || '', blKleur: k?.bl ?? null, stukNum: d('stukNum') });
  }
  if (fotoId) nieuw.fotoId = fotoId;
  await bewaarSet({ ...s, compleet: 'incompleet', mist: m ? s.mist.map(x => x.id === m.id ? nieuw : x) : [...s.mist, nieuw] });
  if (fotoId && m) await wisFotos(m.fotoId);
  teken();
}
async function setFormulier(s) {
  const r = await vraag(h`<h2>${s ? 'Edit set' : 'Add set'}</h2><label class="veld"><span>Set number</span><input name="num" required value="${s?.num || ''}" placeholder="E.g. 6929 or 615-2"></label>
    <label class="veld"><span>Name${!s && ' (leave empty to look it up)'}</span><input name="naam" value="${s?.naam || ''}"></label><label class="veld"><span>Year</span><input name="jaar" type="number" inputmode="numeric" min="1949" max="2100" value="${s?.jaar || ''}"></label>
    ${s && h`<label class="veld"><span>Link</span><input name="link" type="url" value="${s.link}"></label>`}<div class="knoppen">${annuleer}<button class="knop hoofd">Save</button></div>`);
  if (!r) return;
  const d = k => String(r.d.get(k) ?? '').trim();
  const v = { num: L.normNummer(d('num')), naam: d('naam'), jaar: parseInt(d('jaar'), 10) || null };
  const gok = !d('num').includes('-');
  if (s) {
    const link = /^https?:\/\//i.test(d('link')) ? d('link') : '';
    const anders = v.num !== s.num ? { img: '', themaId: null, aantalStukjes: null, nietGevonden: false, nummerGok: !d('num').includes('-') } : {};
    await bewaarSet({ ...vindSet(s.id), ...v, link, ...anders });
    return teken();
  }
  let info = null;
  const begin = d('num').split('-')[0] + '-';
  let kand = S.catalogus.filter(c => c.bron !== 'excel' && c.num.startsWith(begin));
  if (inst('sleutel') && navigator.onLine) {
    try { const gevonden = (await rb.zoekSets(inst('sleutel'), d('num'))).filter(c => c.num.startsWith(begin)); if (gevonden.length) kand = gevonden; } catch (e) { meld(e.message); }
  }
  if (d('num').includes('-')) info = kand.find(c => c.num === v.num) || null;
  else if (kand.length > 1) { info = await kiesUitvoering(kand, `There are several versions of ${d('num')}.`); if (!info) return; }
  else info = kand[0] || null;
  await voegToe(info, { ...v, gok });
}
async function voegToe(info, v = {}) {
  const num = info?.num || v.num;
  const al = S.sets.find(s => s.num === num);
  if (al && !await zeker('You already have this set', `${num} is already in your collection. Add another copy?`, 'Add')) return;
  const s = L.nieuweSet({ num, naam: v.naam || info?.naam || '', jaar: v.jaar || info?.jaar || null, img: info?.img || '', themaId: info?.themaId || null, aantalStukjes: info?.stukjes || null, nummerGok: !info && !!v.gok });
  await bewaarSet(s);
  location.hash = `#/set/${s.id}`;
  if (inst('sleutel') && navigator.onLine && !S.metLijst.has(num)) acties.haalSet({ set: s.id, stil: true });
}

/* ---------- bestanden ---------- */
function download(blob, naam) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob); a.download = naam;
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
}
async function importExcel(buffer) {
  const t = L.leesTabellen(leesXlsx(buffer));
  if (!t.sets.length && !t.catalogus.length) throw new Error('There are no sets in this file. The app looks for a sheet with the columns Nummer, Instructie and Doos (or Number, Instructions and Box).');
  const heb = new Set(S.sets.map(s => s.num));
  const catNieuw = inst('catalogusOp') ? [] : t.catalogus;
  const bestaat = s => heb.has(s.num) || t.twijfel.some(w => w.setId === s.id && heb.has(w.link));
  const nieuw = t.sets.filter(s => !bestaat(s)), twijfel = t.twijfel.filter(w => nieuw.some(s => s.id === w.setId));
  const r = await vraag(h`<h2>Import Excel</h2><p>${aantal(nieuw.length, 'new set', 'new sets')} found${t.sets.length > nieuw.length && `; ${aantal(t.sets.length - nieuw.length, 'set you already have is', 'sets you already have are')} skipped`}.${catNieuw.length > 0 && ` Also ${aantal(catNieuw.length, 'set', 'sets')} for the overview.`}</p>
    ${twijfel.map(w => h`<fieldset class="keuze"><legend>${w.naam}: number and link differ</legend><div class="opties">${[[w.link, 'from the link'], [w.excel, 'from the number column']].map(([n, u], i) => h`<label><input type="radio" name="${w.setId}" value="${n}" ${!i && 'checked'}><span>${n} (${u})</span></label>`)}</div></fieldset>`)}
    <div class="knoppen">${annuleer}<button class="knop hoofd">Import</button></div>`);
  if (!r) return;
  for (const w of twijfel) nieuw.find(s => s.id === w.setId).num = r.d.get(w.setId);
  if (catNieuw.length) { await db.vervang({ catalogus: catNieuw }); S.catalogus = catNieuw; }
  if (nieuw.length) await bewaarSet(...nieuw);
  navigator.storage?.persist?.().catch(() => {});
  await teken();
  if (nieuw.length && inst('sleutel')) meld(`${aantal(nieuw.length, 'set', 'sets')} imported.`, 'Get photos', haalAlles, 12000);
  else if (nieuw.length) meld(`${aantal(nieuw.length, 'set', 'sets')} imported. Enter a Rebrickable key to get photos and parts.`, 'Go to Settings', () => { location.hash = '#/meer'; }, 12000);
  else meld('There were no new sets.');
}
async function importBackup(buffer) {
  const b = leesBackup(buffer);
  if (S.sets.length) {
    if (!await zeker('Restore backup?', `The backup${b.gemaakt ? ` from ${datum(b.gemaakt)}` : ''} has ${aantal(b.sets.length, 'set', 'sets')}. It replaces the ${aantal(S.sets.length, 'set', 'sets')} on this device now.`, 'Replace', true)) return;
  }
  await zetTerug(b);
  await laad();
  await teken();
  onthoudFotos(S.sets);
  navigator.storage?.persist?.().catch(() => {});
  meld(`Backup restored: ${aantal(b.sets.length, 'set', 'sets')}.`);
}

/* ---------- acties ---------- */
const acties = {
  async kiesMap() {
    let map;
    try { map = await window.showDirectoryPicker({ id: 'backup', mode: 'readwrite' }); } catch (e) { if (e.name === 'AbortError') return; throw e; }
    if (!inst('apparaat')) await zetInst('apparaat', `${/Android/.test(navigator.userAgent) ? 'phone' : 'computer'}-${Math.random().toString(36).slice(2, 6).padEnd(4, '0')}`);
    await zetInst('backupMap', map);
    await zetInst('gewijzigd', true);
    await mapBackup();
    await teken();
    if (!S.mapFout) meld(`Backup saved in “${map.name}”.`);
  },
  async mapHerstel() {
    const map = inst('backupMap');
    if (await map.queryPermission({ mode: 'readwrite' }) !== 'granted' && await map.requestPermission({ mode: 'readwrite' }) !== 'granted') return;
    await mapBackup();
    await teken();
    if (!S.mapFout) meld('Backup saved.');
  },
  async stopMap() { clearTimeout(mapTimer); await zetInst('backupMap', null); S.mapFout = null; await teken(); },
  // Terug via de geschiedenis als dat kan, anders naar het bovenliggende scherm.
  terug: ({ naar }) => { if (history.state?.binnen) history.back(); else location.replace(naar); },
  nieuweSet: () => setFormulier(null),
  bewerkSet: ({ set }) => setFormulier(vindSet(set)),
  nieuwStuk: ({ set }) => stukFormulier(vindSet(set), null),
  bewerkStuk: ({ set, stuk }) => { const s = vindSet(set); return stukFormulier(s, s.mist.find(m => m.id === stuk)); },
  async aangewezen({ set }) { await bewaarSet({ ...vindSet(set), nogAanwijzen: false }); await teken(); },
  async wisSet({ set }) {
    const s = vindSet(set);
    if (!await zeker('Delete set?', `${s.num} ${s.naam} will be removed from your collection, with everything you entered for it.`, 'Delete', true)) return;
    await db.wis('sets', set);
    S.sets = S.sets.filter(x => x.id !== set);
    await wisFotos(s.fotoId, ...s.mist.map(m => m.fotoId));
    await gewijzigd();
    location.replace('#/sets');
  },
  async wisSetFoto({ set }) { const s = vindSet(set), oud = s.fotoId; await bewaarSet({ ...s, fotoId: null }); await wisFotos(oud); await teken(); },
  async haalSet({ set, stil }) {
    const k = inst('sleutel');
    if (!k) { meld('Enter your Rebrickable key first.', 'Go to Settings', () => { location.hash = '#/meer'; }); return; }
    meld('Getting details…', null, null, 0);
    try {
      await haalBasis();
      try {
        if (vindSet(set).nummerGok) throw new rb.ApiFout('', 404);
        await werkBij(set);
      } catch (e) {
        if (e.code !== 404) throw e;
        const s = vindSet(set);
        let kand = await zoekUitvoeringen(s.num);
        if (s.nummerGok && kand.length === 1) { await werkBij(set, kand[0]); meld('Details updated.'); return teken(); }
        if (!kand.length && s.naam) kand = await rb.zoekSets(k, s.naam);
        if (!kand.length) { await bewaarSet({ ...s, nietGevonden: true }); throw new Error(`${s.num} was not found at Rebrickable. You can enter everything by hand.`); }
        $('#melding').innerHTML = '';
        const keus = await kiesUitvoering(kand, s.nummerGok ? `There are several versions of ${s.num.split('-')[0]}.` : `Rebrickable doesn’t know ${s.num}. These are similar:`);
        if (!keus) return;
        await werkBij(set, keus);
      }
      meld('Details updated.');
    } catch (e) { if (stil && e.code === 'netwerk') $('#melding').innerHTML = ''; else meld(e.message, null, null, 8000); }
    await teken();
  },
  haalAlles,
  stopOphalen() { if (S.ophalen) { S.ophalen.stop = true; meld('Stopping after this set.'); } },
  async sleutel() {
    const w = $('#sleutel').value.trim();
    await zetInst('sleutel', w);
    meld(w ? 'Key saved.' : 'Key removed.');
  },
  async haalCatalogus() {
    if (!inst('sleutel')) { meld('Enter your Rebrickable key first.', 'Go to Settings', () => { location.hash = '#/meer'; }); return; }
    meld('Getting overview…', null, null, 0);
    const th = await rb.haalThemas(inst('sleutel'));
    const nieuw = await rb.haalCatalogus(inst('sleutel'), L.VAN, L.TOT);
    if (!nieuw.length) throw new Error('Rebrickable returned an empty list.');
    const oud = new Map(S.catalogus.map(c => [c.num, c]));
    for (const c of nieuw) if (typeof oud.get(c.num)?.teltMee === 'boolean') c.teltMee = oud.get(c.num).teltMee;
    const nums = new Set(nieuw.map(c => c.num));
    const samen = [...nieuw, ...S.catalogus.filter(c => c.bron === 'excel' && !nums.has(c.num))];
    await db.vervang({ catalogus: samen });
    S.catalogus = samen;
    await zetInst('themas', th);
    await zetInst('catalogusOp', Date.now());
    await teken();
    meld(`${nieuw.length} sets loaded.`);
  },
  jaar({ jaar }) { F.alles.jaar = Number(jaar); F.alles.zoek = ''; return teken(); },
  async catalogus({ num }) {
    const c = S.catalogus.find(x => x.num === num), s = S.sets.find(x => x.num === num);
    const telt = L.teltMee(c, themas(), themaKeuze()), n = encodeURIComponent(num);
    const r = await vraag(h`${foto(c, true)}<h2>${c.naam}</h2><p class="stil">${[c.num, c.jaar, c.stukjes && aantal(c.stukjes, 'part', 'parts'), L.themaPad(themas(), c.themaId)].filter(Boolean).join(' · ')}</p>
      <div class="knoppen" style="justify-content:start"><a class="knop" target="_blank" rel="noopener" href="https://brickset.com/sets/${n}">Brickset</a>${blKnoppen(num)}</div>${prijsVeld(num)}
      <div class="knoppen">${c.bron !== 'excel' && h`<button class="knop" value="telt">${telt ? 'Don’t count' : 'Count this set'}</button>`}<button type="button" class="knop" data-sluit>Cancel</button><button class="knop" value="bezit">${s ? 'Open my set' : 'I own this set'}</button><button class="knop hoofd" value="ok">Save</button></div>`,
    f => { const ok = $('button[value=ok]', f); $('#prijs', f).onkeydown = e => { if (e.key === 'Enter') { e.preventDefault(); ok.click(); } }; });
    if (r) { await zetPrijs(num, r.d.get('prijs')); await teken(); }
    if (r?.knop === 'telt') { c.teltMee = !telt; await db.bewaar('catalogus', c); await gewijzigd(); await teken(); }
    if (r?.knop === 'bezit') { if (s) location.hash = `#/set/${s.id}`; else await voegToe(c); }
  },
  async tel({ d, p }) {
    const s = vindSet(route()[1]), stuk = huidigeLijst.stukjes.find(x => stukId(x) === p);
    const m = s.mist.find(x => x.bron === p), n = Math.max(0, Math.min(stuk.aantal, (m?.aantal || 0) + Number(d)));
    if (n === (m?.aantal || 0)) return;
    const { aantal: _, ...gegevens } = stuk;
    const mist = !n ? s.mist.filter(x => x !== m) : m ? s.mist.map(x => x === m ? { ...m, aantal: n } : x) : [...s.mist, { ...gegevens, id: L.nieuwId(), bron: p, aantal: n, reden: 'ontbreekt', notitie: '', gevonden: false, fotoId: null }];
    await bewaarSet({ ...s, mist, compleet: n ? 'incompleet' : s.compleet });
    if (!n) await wisFotos(m.fotoId);
    const f = document.activeElement?.id;
    tekenLijst();
    if (f) document.getElementById(f)?.focus({ preventScroll: true });
  },
  async wisselReden({ stuk }) {
    const s = vindSet(route()[1]);
    await bewaarSet({ ...s, mist: s.mist.map(m => m.id === stuk ? { ...m, reden: m.reden === 'versleten' ? 'ontbreekt' : 'versleten' } : m) });
    tekenLijst();
  },
  async verwerk() {
    const b = L.beurslijst(S.sets), stukjes = b.stukjes.filter(r => r.gevonden), rest = [...b.instructies, ...b.dozen].filter(r => r.gevonden);
    const compleet = [...new Set(stukjes.map(r => r.set))].filter(s => !s.nogAanwijzen && s.mist.every(m => m.gevonden));
    const r = await vraag(h`<h2>Update your collection</h2>
      ${stukjes.length > 0 && h`<p>${aantal(stukjes.length, 'part', 'parts')} will leave the fair list: ${stukjes.map(x => `${x.m.aantal}× ${x.m.naam} (${x.set.num})`).join(', ')}.</p>`}
      ${compleet.map(s => h`<label class="schakel"><input type="checkbox" name="compleet" value="${s.id}" checked><span>${s.num} ${s.naam} is now complete</span></label>`)}
      ${rest.map(x => h`<label class="veld"><span>${SOORT[x.soort]} of ${x.set.num} ${x.set.naam}</span><select name="${x.soort}-${x.set.id}">${opties([['goed', 'Now good'], ['redelijk', 'Now fair'], ['slecht', 'Now poor']], 'goed')}</select></label>`)}
      <div class="knoppen">${annuleer}<button class="knop hoofd">Update</button></div>`);
    if (!r) return;
    const klaar = new Set(r.d.getAll('compleet')), nieuw = new Map(), weg = [];
    const pas = (id, v) => nieuw.set(id, { ...(nieuw.get(id) || vindSet(id)), ...v });
    for (const { set, m } of stukjes) { weg.push(m.fotoId); pas(set.id, { mist: (nieuw.get(set.id) || vindSet(set.id)).mist.filter(x => x.id !== m.id) }); }
    for (const id of klaar) pas(id, { compleet: 'compleet' });
    for (const x of rest) pas(x.set.id, { [x.soort.toLowerCase()]: r.d.get(`${x.soort}-${x.set.id}`), ['zoek' + x.soort]: null, ['gevonden' + x.soort]: false });
    await bewaarSet(...nieuw.values());
    await wisFotos(...weg);
    await teken();
    meld('Your collection is updated.');
  },
  async backup() {
    download(await maakBackup(), `my-brick-sets-backup-${vandaag()}.zip`);
    await zetInst('backupOp', Date.now());
    if (!inst('backupMap')) await zetInst('gewijzigd', false);
    await teken();
    meld('The backup is in your downloads. Keep a copy somewhere else too, such as your email or cloud storage.', null, null, 9000);
  },
  excelUit() { download(maakXlsx(L.exportTabellen(S.sets, prijzen())), `my-brick-sets-${vandaag()}.xlsx`); meld('The Excel file is in your downloads.'); },
  kiesBestand({ doel }) {
    const i = document.createElement('input');
    i.type = 'file'; i.id = 'bestand'; i.hidden = true;
    i.accept = doel === 'excel' ? '.xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' : '.zip,application/zip,application/octet-stream';
    i.onchange = () => veilig(async () => { const b = await i.files[0].arrayBuffer(); i.remove(); await (doel === 'excel' ? importExcel : importBackup)(b); });
    i.oncancel = () => i.remove();
    $('#bestand')?.remove();
    document.body.append(i);
    i.click();
  },
};
async function veilig(werk) {
  try { await werk(); } catch (e) {
    console.error(e);
    meld(e.name === 'QuotaExceededError' ? 'This device is out of storage. Your last change was not saved.' : e.message || 'Something went wrong.', null, null, 9000);
  }
}
document.addEventListener('click', e => {
  const k = e.target.closest('[data-actie]');
  if (k) veilig(() => acties[k.dataset.actie]({ ...k.dataset }));
});
// Onthoudt dat er binnen de app is genavigeerd, zodat Terug de app niet verlaat.
addEventListener('popstate', () => { if (!history.state) history.replaceState({ binnen: true }, ''); });

let zoekTimer;
document.addEventListener('input', e => {
  const t = e.target;
  if (t.dataset.filter?.endsWith('.zoek')) {
    F[t.dataset.filter.split('.')[0]].zoek = t.value.trim();
    clearTimeout(zoekTimer);
    zoekTimer = setTimeout(tekenLijst, 120);
  }
  if (t.dataset.opmerking) {
    clearTimeout(t._t);
    t._t = setTimeout(() => bewaarOpmerking(t), 500);
  }
});
const bewaarOpmerking = t => veilig(async () => { const s = vindSet(t.dataset.opmerking); if (s && s.opmerking !== t.value) await bewaarSet({ ...s, opmerking: t.value }); });
document.addEventListener('change', e => veilig(async () => {
  const t = e.target, d = t.dataset;
  if (d.opmerking) { clearTimeout(t._t); await bewaarOpmerking(t); }
  if (d.filter && !d.filter.endsWith('.zoek')) {
    const [a, b] = d.filter.split('.');
    F[a][b] = t.type === 'checkbox' ? t.checked : t.value;
    if (a === 'alles' && b === 'jaar') { F.alles.zoek = ''; return teken(); }
    tekenLijst();
  }
  if (d.staat) {
    const s = vindSet(d.staat), v = { [t.name]: t.value };
    if (t.name !== 'compleet') { const S1 = t.name === 'doos' ? 'Doos' : 'Instructie'; v['zoek' + S1] = null; v['gevonden' + S1] = false; }
    if (t.name === 'compleet' && t.value === 'compleet' && (s.mist.length || s.nogAanwijzen)) {
      if (!await zeker('Is this set complete?', `Parts of ${s.num} are still on the fair list. They will be removed from it.`, 'Yes, complete')) return teken();
      v.mist = []; v.nogAanwijzen = false;
      await bewaarSet({ ...vindSet(d.staat), ...v });
      await wisFotos(...s.mist.map(m => m.fotoId));
      return teken();
    }
    await bewaarSet({ ...s, ...v });
    await teken();
  }
  if (d.zoek) { await bewaarSet({ ...vindSet(d.set), ['zoek' + d.zoek]: t.checked, ['gevonden' + d.zoek]: false }); await teken(); }
  if (d.gevonden) {
    const s = vindSet(d.gevonden);
    await bewaarSet(['Instructie', 'Doos'].includes(d.wat) ? { ...s, ['gevonden' + d.wat]: t.checked } : { ...s, mist: s.mist.map(m => m.id === d.wat ? { ...m, gevonden: t.checked } : m) });
    await teken();
  }
  if (d.thema) { await zetInst('themaKeuze', { ...themaKeuze(), [d.thema]: t.checked }); await gewijzigd(); await teken(); }
  if (d.prijs) { await zetPrijs(d.prijs, t.value); await teken(); }
  if (d.setfoto) {
    const id = await maakFoto(t.files[0]);
    if (id) { const s = vindSet(d.setfoto); await bewaarSet({ ...s, fotoId: id }); await wisFotos(s.fotoId); await teken(); }
  }
}));

/* ---------- start ---------- */
async function start() {
  try { await laad(); } catch (e) {
    console.error(e);
    $('#app').innerHTML = h`${kop('My Brick Sets')}<div class="leeg"><h2>Your browser's storage is not available</h2><p>Open the app in a normal Chrome window, not an incognito window.</p></div>`;
    return;
  }
  if (!history.state) history.replaceState({ binnen: false }, '');
  await teken();
  mapBackup();
  vulAan();
  addEventListener('online', vulAan);
  document.addEventListener('visibilitychange', () => { if (document.hidden) mapBackup(); });
  if (!('serviceWorker' in navigator) || !location.protocol.startsWith('http')) return;
  const had = !!navigator.serviceWorker.controller;
  let herladen = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (had && !herladen) { herladen = true; location.reload(); } else onthoudFotos(S.sets);
  });
  const reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => null);
  if (!reg) return;
  const bied = w => meld('A new version of the app is available.', 'Update', () => w.postMessage('vernieuw'), 0);
  if (reg.waiting && had) bied(reg.waiting);
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) bied(w); });
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
}
start();
