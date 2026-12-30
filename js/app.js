import * as db from './db.js';
import * as L from './logica.js';
import * as rb from './rebrickable.js';
import { tr, zetTaal, huidigeTaal, landinstelling } from './taal.js';
import { leesXlsx, maakXlsx } from './xlsx.js';
import { maakBackup, leesBackup, zetTerug, schrijfInMap } from './backup.js';
import { synchroniseer, controleer, leesRepo, gelijk, GEDEELD } from './sync.js';

const VERSIE = '1.4'; // gelijk houden met sw.js

/* ---------- hulpjes ---------- */
class Veilig { constructor(s) { this.s = s; } toString() { return this.s; } }
const esc = s => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const plat = v => v === null || v === undefined || v === false ? '' : Array.isArray(v) ? v.map(plat).join('') : v instanceof Veilig ? v.s : esc(v);
const h = (s, ...w) => new Veilig(s.reduce((u, d, i) => u + plat(w[i - 1]) + d));
const $ = (s, w = document) => w.querySelector(s);
const vandaag = () => new Date().toLocaleDateString('sv-SE');
const tijd = d => new Date(d).toLocaleString(landinstelling(), { dateStyle: 'medium', timeStyle: 'short' });
const datum = d => new Date(d).toLocaleDateString(landinstelling(), { day: 'numeric', month: 'long', year: 'numeric' });
const aantal = (n, een, meer) => `${n} ${tr(n === 1 ? een : meer)}`;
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
  beurs: { zoek: '', op: 'nummer', opStuk: 'soort', reden: 'alle', klaar: true },
  alles: { zoek: '', jaar: L.VAN, toon: 'alle' },
  stukjes: { zoek: '', kleur: '' },
};
const inst = k => S.inst[k];
const themas = () => inst('themas') || {};
const themaKeuze = () => inst('themaKeuze') || {};
const prijzen = () => inst('prijzen') || {};
async function zetPrijs(num, tekst) {
  const { [num]: oud, ...rest } = prijzen(), leeg = !String(tekst).trim(), bedrag = L.leesPrijs(tekst);
  if (!leeg && bedrag === null) throw new Error(tr`Enter a price like 25 or 24.50.`);
  if (leeg ? !oud : oud?.bedrag === bedrag) return;
  await zetInst('prijzen', leeg ? rest : { ...rest, [num]: { bedrag, datum: vandaag() } });
  await gewijzigd();
}
const prijsTekst = num => prijzen()[num] ? h` · ${L.euro(prijzen()[num].bedrag)}` : '';
const prijsVeld = (num, extra) => h`<label class="veld"><span>${prijzen()[num] ? tr`Guide price in euros, entered ${datum(prijzen()[num].datum)}` : tr`Guide price in euros`}</span><input id="prijs" name="prijs" inputmode="decimal" autocomplete="off" placeholder="${tr`E.g. 24.50`}" value="${prijzen()[num]?.bedrag ?? ''}" ${extra}></label>`;
const blSet = (num, tab) => `https://www.bricklink.com/v2/catalog/catalogitem.page?S=${encodeURIComponent(num)}#T=${tab}`;
const blKnoppen = num => h`<a class="knop" target="_blank" rel="noopener" href="${blSet(num, 'S')}">${tr`For sale on BrickLink`}</a><a class="knop" target="_blank" rel="noopener" href="${blSet(num, 'P')}">${tr`BrickLink price guide`}</a>`;
async function zetInst(sleutel, waarde) {
  await db.bewaar('instellingen', { sleutel, waarde });
  S.inst[sleutel] = waarde;
  mutatie++;
  if (GEDEELD.has(sleutel)) meldWijziging();
}

let mutatie = 0; // telt elke wijziging in S, zodat laad() geen oude stand terugzet
async function laad() {
  let bij, sets, fotos, lijsten, catalogus, instellingen;
  do {
    bij = mutatie;
    [sets, fotos, lijsten, catalogus, instellingen] = await Promise.all(db.TABELLEN.map(db.alles));
  } while (bij !== mutatie);
  const oud = S.fotoUrl;
  S.sets = sets; S.catalogus = catalogus;
  S.metLijst = new Set(lijsten.map(l => l.num));
  S.fotoUrl = new Map(fotos.map(f => [f.id, oud.get(f.id) || URL.createObjectURL(f.blob)]));
  for (const [id, u] of oud) if (!S.fotoUrl.has(id)) URL.revokeObjectURL(u);
  S.inst = Object.fromEntries(instellingen.map(i => [i.sleutel, i.waarde]));
  pasTaalToe();
}
function pasTaalToe() { zetTaal(inst('taal')); document.documentElement.lang = huidigeTaal(); $('#nav').setAttribute('aria-label', tr`Main menu`); }
const losseSet = () => L.losseSet(inst('los'));
const metLos = () => [...S.sets, losseSet()];
const vindSet = id => id === L.LOS ? losseSet() : S.sets.find(s => s.id === id);
let wijziging = 0; // telt mee tijdens het schrijven van een back-up
async function gewijzigd() {
  wijziging++;
  if (!inst('gewijzigd')) await zetInst('gewijzigd', true);
  planMapBackup();
  meldWijziging();
}

/* ---------- synchroniseren met andere apparaten ---------- */
const syncAan = () => !!inst('githubToken');
const kanaal = 'BroadcastChannel' in window ? new BroadcastChannel('my-brick-sets') : null; // andere tabbladen
let syncTimer, syncVuil = true, syncBezig = false, syncNiet = 0;
function meldWijziging() {
  syncVuil = true;
  kanaal?.postMessage('gewijzigd');
  planSync();
}
function planSync(na = 4000) {
  if (!syncAan()) return;
  clearTimeout(syncTimer);
  syncTimer = setTimeout(sync, na);
}
// Haalt op en verstuurt. Fouten komen in S.syncFout; zonder internet gebeurt er niets en volgt later een nieuwe poging.
async function sync(opdracht = {}) {
  if (!syncAan() || (!opdracht.wachten && Date.now() < syncNiet)) return;
  if (syncBezig && !opdracht.wachten) return planSync();
  clearTimeout(syncTimer);
  syncBezig = true;
  const vuil = syncVuil, oud = S.syncFout?.code;
  syncVuil = false;
  try {
    const r = await synchroniseer({ vuil, toestel: isAndroid ? 'phone' : 'computer', ...opdracht });
    if (!r) { syncVuil ||= vuil; if (vuil) planSync(); return; }
    S.syncFout = null;
    S.inst.syncOp = Date.now();
    if (r.meer) { syncVuil = true; planSync(70000); }
    if (r.gewijzigd) {
      await laad();
      kanaal?.postMessage('gewijzigd');
      wijziging++;
      if (!inst('gewijzigd')) await zetInst('gewijzigd', true);
      planMapBackup();
      onthoudFotos(S.sets);
      vulAan();
    }
    if (r.gewijzigd || oud) tekenRustig();
  } catch (e) {
    syncVuil ||= vuil;
    if (!e.code) console.error(e);
    S.syncFout = e.code ? e : { code: 'fout', message: e.message };
    if (e.code === 'wacht') syncNiet = Date.now() + 120000;
    if (oud !== S.syncFout.code) tekenRustig();
  } finally { syncBezig = false; toonSyncStand(); }
}
if (kanaal) kanaal.onmessage = async () => { syncVuil = true; await laad(); tekenRustig(); };
const syncTekst = () => S.syncFout ? S.syncFout.message : inst('syncOp') ? tr`Last synced ${tijd(inst('syncOp'))}.` : tr`Not synced yet.`;
function toonSyncStand() { const p = $('#syncstand'); if (p) p.textContent = syncTekst(); }
function syncMelding() {
  if (!syncAan() || !S.syncFout || ['netwerk', 'wacht', 'fout'].includes(S.syncFout.code)) return '';
  return h`<div class="info"><span>${S.syncFout.message}</span><div>${S.syncFout.code === 'keuze' ? h`<button class="knop" data-actie="syncKies">${tr`Choose`}</button>` : h`<a class="knop" href="#/meer">${tr`Go to Settings`}</a>`}</div></div>`;
}
// Tekent opnieuw na een wijziging van buitenaf, maar nooit terwijl je iets invult.
let tekenLater = false;
function tekenRustig() {
  const a = document.activeElement;
  if (route()[0] === 'meer' && [...document.querySelectorAll('#app input')].some(i => i.value !== i.defaultValue)) return toonSyncStand();
  if (a?.dataset?.filter?.endsWith('.zoek') && $('#lijst') && !$('#dialoog').open) return tekenLijst();
  if ($('#dialoog').open || a?.tagName === 'TEXTAREA' || (a?.tagName === 'INPUT' && !['checkbox', 'radio'].includes(a.type))) { tekenLater = true; return; }
  tekenLater = false;
  teken();
}
const haalTekenenIn = () => { if (tekenLater) setTimeout(() => { if (tekenLater) tekenRustig(); }, 300); };
document.addEventListener('focusout', haalTekenenIn);
$('#dialoog').addEventListener('close', haalTekenenIn);

/* ---------- automatische back-up naar een map ---------- */
const kanMap = 'showDirectoryPicker' in window;
// Chrome op Android bewaart de toestemming voor een map niet: na het sluiten van de app is die weg.
// Daarom vraagt het beginscherm er pas om als de laatste back-up in de map een week oud is.
const isAndroid = /Android/.test(navigator.userAgent);
const MAP_WACHT = 7 * 864e5;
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
function mapMelding(begin) {
  if (!inst('backupMap') || !S.mapFout) return '';
  const rustig = begin && S.mapFout === 'toestemming';
  if (rustig && Date.now() - Math.max(inst('mapOp') || 0, inst('mapLater') || 0) < MAP_WACHT) return '';
  return h`<div class="info"><span>${S.mapFout === 'toestemming' ? tr`Chrome needs your permission again to save backups in your folder.` : tr`The last automatic backup failed. Check that the folder still exists and has space.`}</span><div><button class="knop" data-actie="mapHerstel">${S.mapFout === 'toestemming' ? tr`Allow` : tr`Try again`}</button>${rustig && h` <button class="knop" data-actie="mapLater">${tr`Not now`}</button>`}</div></div>`;
}
async function bewaarSet(...sets) {
  sets = sets.filter(s => s.id); // zonder id: intussen op een ander apparaat verwijderd
  const los = sets.find(s => s.los);
  if (los) { await zetInst('los', los.mist); sets = sets.filter(s => !s.los); }
  const nu = new Date().toISOString();
  sets = sets.map(s => gelijk(s, vindSet(s.id)) ? s : { ...s, bijgewerkt: nu }); // bij tegenstrijdige wijzigingen telt de laatste
  if (sets.length) await db.bewaar('sets', ...sets);
  for (const s of sets) { const i = S.sets.findIndex(x => x.id === s.id); i < 0 ? S.sets.push(s) : S.sets[i] = s; }
  mutatie++;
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
      const r = al || await fetch(u, { mode: 'no-cors' }).catch(() => null);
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
const annuleer = () => h`<button type="button" class="knop" data-sluit>${tr`Cancel`}</button>`;
const zeker = (kop, tekst, ja, gevaar) => vraag(h`<h2>${kop}</h2><p>${tekst}</p><div class="knoppen">${annuleer()}<button class="knop ${gevaar ? 'gevaar' : 'hoofd'}">${ja}</button></div>`);

/* ---------- foto's ---------- */
async function maakFoto(bestand) {
  if (!bestand?.size) return null;
  let bmp;
  try { bmp = await createImageBitmap(bestand, { imageOrientation: 'from-image' }); } catch { throw new Error(tr`This photo can’t be read. Try a JPG or PNG.`); }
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
  mutatie++;
  return id;
}
async function wisFotos(...ids) {
  ids = ids.filter(Boolean);
  if (!ids.length) return;
  await db.wis('fotos', ...ids);
  for (const i of ids) { URL.revokeObjectURL(S.fotoUrl.get(i)); S.fotoUrl.delete(i); }
  mutatie++;
}
const foto = (x, groot) => {
  const src = S.fotoUrl.get(x?.fotoId) || x?.img;
  return h`<span class="foto ${groot && 'groot'}">${ICOON.steen}${src && h`<img src="${src}" alt="" loading="${groot ? 'eager' : 'lazy'}">`}</span>`;
};
document.addEventListener('error', e => { if (e.target.tagName === 'IMG') e.target.remove(); }, true);

/* ---------- onderdelen van schermen ---------- */
const kop = (titel, { terug, rechts } = {}) => h`<header class="kop">${terug && h`<button class="rond" data-actie="terug" data-naar="${terug}" aria-label="${tr`Back`}">${ICOON.terug}</button>`}<h1>${titel}</h1>${rechts}</header>`;
const opties = (lijst, nu) => lijst.map(([w, t]) => h`<option value="${w}" ${String(w) === String(nu) && 'selected'}>${t}</option>`);
const filterKeus = (scherm, veld, label, lijst) => h`<select id="f-${veld}" data-filter="${scherm}.${veld}" aria-label="${label}">${opties(lijst, F[scherm][veld])}</select>`;
const zoekveld = (scherm, tekst) => h`<input id="f-zoek" type="search" data-filter="${scherm}.zoek" value="${F[scherm].zoek}" placeholder="${tekst}" aria-label="${tekst}">`;
const kleurvak = m => m.kleur && h`${m.rgb && h`<i class="kleur" style="background:#${/^[0-9a-f]{6}$/i.test(m.rgb) ? m.rgb : 'fff'}"></i>`}${m.kleur}`;
const chipStaat = (set, soort) => {
  const g = L.gezocht(set, soort), st = set[soort.toLowerCase()];
  if (st === 'nvt' || (!g && st === 'goed')) return '';
  return h`<span class="chip ${g === 'ontbreekt' ? 'mist' : g ? 'beter' : ''}">${tr(SOORT[soort])} ${tr(L.STATEN[st]).toLowerCase()}</span>`;
};
const setRij = s => h`<li><a class="rij" href="#/set/${s.id}">${foto(s)}<span><span class="naam">${s.naam || tr`Unnamed`}</span><br><span class="stil num">${s.num}${s.jaar && ` · ${s.jaar}`}${prijsTekst(s.num)}</span>
  <span class="chips">${s.compleet === 'incompleet' ? h`<span class="chip mist">${s.mist.length ? aantal(s.mist.reduce((n, m) => n + m.aantal, 0), 'part wanted', 'parts wanted') : tr`Incomplete`}</span>` : s.compleet === 'compleet' ? h`<span class="chip goed">${tr`Complete`}</span>` : ''}${chipStaat(s, 'Instructie')}${chipStaat(s, 'Doos')}</span></span><span></span></a></li>`;

function voortgang() {
  const o = S.ophalen;
  if (!o) return '';
  return h`<div class="info" id="voortgang"><span>${tr`Getting details: ${o.klaar} of ${o.totaal} sets. Keep the app open.`}</span><progress max="${o.totaal}" value="${o.klaar}"></progress><div><button class="knop" data-actie="stopOphalen">${tr`Stop`}</button></div></div>`;
}
function backupHerinnering() {
  if (inst('backupMap')) return mapMelding(true);
  if (syncAan() && inst('syncOp')) return '';
  const op = inst('backupOp');
  if (!S.sets.length || !inst('gewijzigd') || (op && Date.now() - op < 14 * 864e5)) return '';
  return h`<div class="info"><span>${op ? tr`Your last backup is from ${datum(op)}.` : tr`You have no backup yet.`} ${tr`Your collection is stored only on this device.`}</span><div><button class="knop" data-actie="backup">${tr`Make backup`}</button></div></div>`;
}

/* ---------- scherm: mijn sets ---------- */
function lijstSets() {
  const f = F.sets;
  const cmp = { jaar: (a, b) => (a.jaar || 9999) - (b.jaar || 9999), nummer: () => 0, naam: (a, b) => a.naam.localeCompare(b.naam, 'nl'), prijs: (a, b) => (prijzen()[b.num]?.bedrag ?? -1) - (prijzen()[a.num]?.bedrag ?? -1) }[f.op];
  const rijen = S.sets.filter(s => bevat(f.zoek, s.num, s.naam, s.jaar, s.opmerking) && ({
    alle: true, incompleet: s.compleet === 'incompleet', instructie: !!L.gezocht(s, 'Instructie'), doos: !!L.gezocht(s, 'Doos'), klaar: s.compleet === 'compleet' && !L.gezocht(s, 'Instructie') && !L.gezocht(s, 'Doos'),
  })[f.toon]).sort((a, b) => cmp(a, b) || L.vergelijkNummer(a.num, b.num));
  return rijen.length ? h`<ul class="lijst">${rijen.map(setRij)}</ul>` : h`<div class="leeg"><p>${tr`No sets match this search.`}</p></div>`;
}
function schermSets() {
  if (!S.sets.length) return h`${kop('My Brick Sets', { rechts: h`<button class="knop" data-actie="taal" lang="${huidigeTaal() === 'nl' ? 'en' : 'nl'}">${huidigeTaal() === 'nl' ? 'English' : 'Nederlands'}</button>` })}<div class="leeg"><h2>${tr`Start with your Excel file`}</h2><p>${tr`The app imports your sets, the condition of instructions and boxes, and your notes. Everything stays on this device.`}</p>
    <button class="knop hoofd" data-actie="kiesBestand" data-doel="excel">${tr`Import Excel`}</button><button class="knop" data-actie="kiesBestand" data-doel="backup">${tr`Restore backup`}</button><a class="knop" href="#/meer">${tr`Sync with another device`}</a><button class="knop" data-actie="nieuweSet">${tr`Add a set yourself`}</button></div>`;
  const waarde = L.prijsTotaal(S.sets.map(s => s.num), prijzen());
  return h`${kop(`My Brick Sets (${S.sets.length})`, { rechts: h`<button class="knop" data-actie="nieuweSet">${tr`Add set`}</button>` })}${syncMelding()}${backupHerinnering()}${voortgang()}
    <div class="balk"><div class="zoekrij">${zoekveld('sets', tr`Search by number or name`)}
    ${filterKeus('sets', 'toon', tr`Show`, [['alle', tr`All sets`], ['incompleet', tr`Incomplete`], ['instructie', tr`Instructions wanted`], ['doos', tr`Box wanted`], ['klaar', tr`Nothing wanted`]])}
    ${filterKeus('sets', 'op', tr`Sort`, [['jaar', tr`By year`], ['nummer', tr`By number`], ['naam', tr`By name`], ['prijs', tr`By guide price`]])}</div>${waarde.met > 0 && h`<p class="stil">${tr`Guide value ${L.euro(waarde.som)}, based on ${waarde.met} of ${aantal(waarde.van, 'set', 'sets')}`}</p>`}</div><div id="lijst">${lijstSets()}</div>`;
}

/* ---------- scherm: één set ---------- */
const keuze = (set, veld, titel, waarden) => h`<fieldset class="keuze"><legend>${titel}</legend><div class="opties">${waarden.map(([w, t]) => h`<label><input type="radio" id="k-${veld}-${w}" name="${veld}" value="${w}" data-staat="${set.id}" ${set[veld] === w && 'checked'}><span>${t}</span></label>`)}</div></fieldset>`;
const zoekSchakel = (set, soort) => {
  const st = set[soort.toLowerCase()];
  if (st === 'nvt') return '';
  return h`<label class="schakel"><input type="checkbox" id="z-${soort}" data-zoek="${soort}" data-set="${set.id}" ${L.gezocht(set, soort) && 'checked'}><span>${st === 'ontbreekt' ? tr`Put on the fair list` : tr`Look for a better copy (fair list)`}</span></label>`;
};
const STAAT_KEUZE = () => ['goed', 'redelijk', 'slecht', 'ontbreekt', 'nvt'].map(k => [k, tr(L.STATEN[k])]);
const mistRij = (set, m) => h`<li><button class="rij ${m.gevonden && 'gevonden'}" data-actie="bewerkStuk" data-set="${set.id}" data-stuk="${m.id}">${foto(m)}<span><span class="naam">${m.naam}</span><br><span class="stil">${kleurvak(m)}${m.stukNum && ` · ${m.stukNum}`}</span><span class="chips"><span class="chip mist">${m.reden === 'versleten' ? tr`Worn` : tr`Missing`}</span>${m.gevonden && h`<span class="chip goed">${tr`Found`}</span>`}</span>${m.notitie && h`<span class="stil">${m.notitie}</span>`}</span><strong class="num">${m.aantal}×</strong></button></li>`;

function schermSet(id) {
  const s = vindSet(id);
  if (!s || s.los) return h`${kop(tr`Set not found`, { terug: '#/sets' })}<div class="leeg"><p>${tr`This set is no longer in your collection.`}</p></div>`;
  const pad = L.themaPad(themas(), s.themaId);
  const n = encodeURIComponent(s.num);
  const lijstKlaar = S.metLijst.has(s.num);
  return h`${kop(s.num, { terug: '#/sets', rechts: h`<button class="knop" data-actie="bewerkSet" data-set="${s.id}">${tr`Edit`}</button>` })}
  <div class="setkop">${foto(s, true)}<div class="balk"><h2 style="font-size:1.35rem">${s.naam || tr`Unnamed`}</h2><p class="stil">${[s.jaar, s.aantalStukjes && aantal(s.aantalStukjes, 'part', 'parts'), pad].filter(Boolean).join(' · ')}</p>
  <div class="knoppen"><a class="knop" target="_blank" rel="noopener" href="${s.link || `https://brickset.com/sets/${n}`}">${!s.link || /brickset/.test(s.link) ? 'Brickset' : tr`Link`}</a>
  <button class="knop" data-actie="haalSet" data-set="${s.id}">${lijstKlaar ? tr`Refresh details` : tr`Get details`}</button></div></div></div>
  ${s.nietGevonden && h`<div class="info"><span>${tr`Rebrickable needs the exact number of this set, such as 615-1 or 615-2. Choose Get details to find it.`}</span></div>`}
  <div class="vlakken"><section class="vlak">${keuze(s, 'compleet', tr`Parts`, [['compleet', tr`Complete`], ['incompleet', tr`Incomplete`], ['onbekend', tr`Unknown`]])}
    ${s.nogAanwijzen && h`<div class="info" style="margin:0 -16px"><span>${tr`Parts still to pick`}${s.opmerking && h`: “${s.opmerking}”`}. ${tr`This line stays on the fair list until you are done.`}</span><div><button class="knop" data-actie="aangewezen" data-set="${s.id}">${tr`All parts are picked`}</button></div></div>`}
    ${s.mist.length > 0 && h`<ul class="lijst" style="margin:0 -16px;border-top:1px solid var(--lijn)">${s.mist.map(m => mistRij(s, m))}</ul>`}
    <div class="knoppen"><a class="knop hoofd" href="#/set/${s.id}/stukjes">${tr`Pick parts`}</a><button class="knop" data-actie="nieuwStuk" data-set="${s.id}">${tr`Enter by hand`}</button></div></section>
  <section class="vlak">${keuze(s, 'instructie', tr`Instructions`, STAAT_KEUZE())}${zoekSchakel(s, 'Instructie')}</section>
  <section class="vlak">${keuze(s, 'doos', tr`Box`, STAAT_KEUZE())}${zoekSchakel(s, 'Doos')}</section>
  <section class="vlak"><h2>${tr`Price`}</h2>${prijsVeld(s.num, h`data-prijs="${s.num}"`)}<div class="knoppen">${blKnoppen(s.num)}</div></section>
  <section class="vlak"><label class="veld"><span>${tr`Notes`}</span><textarea id="opm" data-opmerking="${s.id}">${s.opmerking}</textarea></label>
    <div class="knoppen"><label class="knop">${s.fotoId ? tr`Replace my photo` : tr`Add my photo`}<input type="file" accept="image/*" hidden data-setfoto="${s.id}"></label>${s.fotoId && h`<button class="knop" data-actie="wisSetFoto" data-set="${s.id}">${tr`Remove my photo`}</button>`}<button class="knop gevaar" data-actie="wisSet" data-set="${s.id}">${tr`Delete set`}</button></div></section></div>`;
}

/* ---------- scherm: stukjes aanwijzen ---------- */
let huidigeLijst = null;
const stukId = p => `${p.stukNum}|${p.kleurId}`;
function lijstStukjes() {
  const s = vindSet(route()[1]), f = F.stukjes;
  const groepen = new Map();
  for (const p of huidigeLijst.stukjes) {
    if (!bevat(f.zoek, p.naam, p.stukNum, p.kleur, p.categorie) || (f.kleur && f.kleur !== p.kleur)) continue;
    const g = p.categorie || tr`Other`;
    groepen.has(g) ? groepen.get(g).push(p) : groepen.set(g, [p]);
  }
  if (!groepen.size) return h`<div class="leeg"><p>${tr`No parts found.`}</p></div>`;
  return [...groepen].sort((a, b) => a[0].localeCompare(b[0])).map(([g, ps]) => h`<h2 class="groep">${g}</h2><ul class="lijst">${ps.sort((a, b) => a.naam.localeCompare(b.naam, 'en', { numeric: true })).map(p => {
    const m = s.mist.find(x => x.bron === stukId(p));
    return h`<li class="rij stuk ${m && 'aan'}">${foto(p)}<span><span class="naam">${p.naam}</span><br><span class="stil">${kleurvak(p)} · ${tr`${p.aantal}× in set`}</span>${m && h`<br><button class="knop" style="margin-top:6px" data-actie="wisselReden" data-stuk="${m.id}">${m.reden === 'versleten' ? tr`Worn, change` : tr`Missing, change`}</button>`}</span>
      <span class="teller"><button data-actie="tel" data-d="-1" data-p="${stukId(p)}" id="min-${stukId(p)}" aria-label="${tr`Fewer ${p.naam}`}">−</button><output>${m?.aantal || 0}</output><button data-actie="tel" data-d="1" data-p="${stukId(p)}" id="plus-${stukId(p)}" aria-label="${tr`More ${p.naam}`}">+</button></span></li>`;
  })}</ul>`);
}
async function schermStukjes(id) {
  const s = vindSet(id);
  if (!s || s.los) return schermSet(id);
  huidigeLijst = await db.haal('lijsten', s.num);
  const boven = kop(tr`Parts of ${s.num}`, { terug: `#/set/${id}` });
  if (!huidigeLijst?.stukjes.length) return h`${boven}<div class="leeg"><h2>${huidigeLijst ? tr`Rebrickable has no parts list for this set` : tr`The parts list is not downloaded yet`}</h2><p>${huidigeLijst ? tr`Enter the parts you want by hand, with a photo if you like.` : tr`Get it from Rebrickable, or enter a part by hand.`}</p>${!huidigeLijst && h`<button class="knop hoofd" data-actie="haalSet" data-set="${id}">${tr`Get details`}</button>`}<button class="knop" data-actie="nieuwStuk" data-set="${id}">${tr`Enter by hand`}</button></div>`;
  const kleuren = [...new Set(huidigeLijst.stukjes.map(p => p.kleur))].sort();
  if (!kleuren.includes(F.stukjes.kleur)) F.stukjes.kleur = '';
  return h`${boven}<div class="balk"><p>${tr`Tap + for every part that is missing or worn.`}</p><div class="zoekrij">${zoekveld('stukjes', tr`Search parts, e.g. plate 1 x 1`)}${filterKeus('stukjes', 'kleur', tr`Colour`, [['', tr`All colours`], ...kleuren.map(k => [k, k])])}<button class="knop" data-actie="nieuwStuk" data-set="${id}">${tr`Enter by hand`}</button></div></div><div id="lijst">${lijstStukjes()}</div>`;
}

/* ---------- scherm: beurslijst ---------- */
const alleenStukjes = () => beursTab() === 'stukjes' && inst('beursStand') === 'stukjes';
const TABS = [['stukjes', 'Parts'], ['instructies', 'Instructions (tab)'], ['dozen', 'Boxes']];
const beursTab = () => TABS.some(t => t[0] === route()[1]) ? route()[1] : 'stukjes';
function beursRij(r, op) {
  const { set: s, m } = r;
  const vanSet = h`<span class="stil"><span class="num">${s.num}</span> ${s.naam}${s.jaar && ` · ${s.jaar}`}</span>`;
  if (r.soort === 'notitie') return h`<li><a class="rij" href="#/set/${s.id}">${foto(s)}<span><span class="naam">${s.opmerking || tr`Incomplete, parts not picked yet`}</span><br>${vanSet}<span class="chips"><span class="chip beter">${tr`Parts still to pick`}</span></span></span><span></span></a></li>`;
  const vink = h`<label class="vink"><input type="checkbox" id="v-${m?.id || r.soort + s.id}" data-gevonden="${s.id}" data-wat="${m?.id || r.soort}" ${r.gevonden && 'checked'} aria-label="${tr`Found: ${m?.naam || `${tr(SOORT[r.soort])} ${s.num}`}`}"></label>`;
  if (!m) return h`<li class="rij ${r.gevonden && 'gevonden'}">${foto(s)}<a href="#/set/${s.id}" style="color:inherit;text-decoration:none"><span class="naam">${s.naam}</span><br><span class="stil num">${s.num}${s.jaar && ` · ${s.jaar}`}</span><span class="chips"><span class="chip ${r.reden === 'ontbreekt' ? 'mist' : 'beter'}">${r.reden === 'ontbreekt' ? tr`Missing` : tr`Better copy wanted`}</span></span></a>${vink}</li>`;
  return stukRij(r, vink, op !== 'nummer' && !s.los && h`<br><a href="#/set/${s.id}" style="text-decoration:none">${vanSet}</a>`, m.reden === 'versleten' && h`<span class="chips"><span class="chip beter">${tr`Replaces worn part`}</span></span>`);
}
function stukRij({ set: s, m, gevonden }, vink, vanSet, chips) {
  const bl = m.stukNum && `https://www.bricklink.com/v2/catalog/catalogitem.page?P=${encodeURIComponent(m.blNum || m.stukNum)}${m.blKleur != null ? `#T=C&C=${encodeURIComponent(m.blKleur)}` : ''}`;
  return h`<li class="rij ${gevonden && 'gevonden'}">${foto(m)}<span><span class="naam">${m.aantal}× ${m.naam}</span><br><span class="stil">${kleurvak(m)}${m.stukNum && h`${m.kleur && ' · '}<a href="${bl}" target="_blank" rel="noopener">${m.stukNum}</a>`}</span>${vanSet}${m.notitie && h`<br><span class="stil">${m.notitie}</span>`}${chips}${s.los && h`<br><button class="bewerk" data-actie="bewerkStuk" data-set="${s.id}" data-stuk="${m.id}" aria-label="${tr`Edit`}: ${m.naam}">${tr`Edit`}</button>`}</span>${vink}</li>`;
}
// Een regel in de lijst met alleen stukjes: zonder nummer, naam of foto van de set.
function losseRij(r) {
  const { set: s, m } = r;
  if (!m) return h`<li><a class="rij tekst" href="#/set/${s.id}"><span><span class="naam">${s.opmerking || tr`Incomplete, parts not picked yet`}</span><span class="chips"><span class="chip beter">${tr`Parts still to pick`}</span></span></span></a></li>`;
  const vink = h`<label class="vink"><input type="checkbox" id="b-${m.bron || m.id}" ${m.bron ? h`data-bundel="${m.bron}"` : h`data-gevonden="${s.id}" data-wat="${m.id}"`} ${r.gevonden && 'checked'} aria-label="${tr`Found: ${m.naam}`}"></label>`;
  return stukRij(r, vink, '', !r.gevonden && r.alGevonden > 0 && h`<span class="chips"><span class="chip goed">${tr`${r.alGevonden} of ${m.aantal} already found`}</span></span>`);
}
function lijstBeurs() {
  const f = F.beurs, tab = beursTab(), kaal = alleenStukjes();
  let op = f.op;
  if (tab !== 'stukjes' && L.SORTERINGEN[op].stukjes) op = 'nummer';
  const alle = L.beurslijst(metLos())[tab];
  const rijen = kaal ? L.sorteerStukjes(L.bundel(alle.filter(r => f.klaar || !r.gevonden)).filter(r => bevat(f.zoek, ...(r.m ? [r.m.naam, r.m.kleur, r.m.stukNum, r.m.categorie, r.m.notitie] : [r.set.opmerking]))), f.opStuk) : L.sorteer(alle.filter(r => (f.klaar || !r.gevonden) && (tab === 'stukjes' || f.reden === 'alle' || r.reden === f.reden)
    && bevat(f.zoek, r.set.num, r.set.naam, r.set.jaar, r.m ? [r.m.naam, r.m.kleur, r.m.stukNum, r.m.categorie, r.m.notitie].join(' ') : r.set.opmerking)), op);
  if (!alle.length) return h`<div class="leeg"><h2>${tr`Nothing to find`}</h2><p>${{ stukjes: tr`Pick the missing parts of a set and they will show up here.`, instructies: tr`All your instructions are fine.`, dozen: tr`All your boxes are fine.` }[tab]}</p></div>`;
  if (!rijen.length) return h`<div class="leeg"><p>${tr`No results with these filters.`}</p></div>`;
  // Per set groeperen heeft alleen zin bij stukjes; bij een doos is de rij zelf al de set.
  const uit = [], metGroep = kaal ? ['soort', 'kleur'].includes(f.opStuk) : tab === 'stukjes' ? op !== 'naam' : op === 'jaar';
  const groep = kaal ? L.STUKSORTERINGEN[f.opStuk].groep : L.SORTERINGEN[op].groep;
  let vorige = null, blok = [];
  const spoel = () => { if (blok.length) uit.push(h`${metGroep && h`<h2 class="groep"><span>${vorige}</span><span class="stil">${blok.length}</span></h2>`}<ul class="lijst">${blok}</ul>`); blok = []; };
  for (const r of rijen) {
    const g = metGroep ? String(groep(r)) : '';
    if (g !== vorige) { spoel(); vorige = g; }
    blok.push(kaal ? losseRij(r) : beursRij(r, op));
  }
  spoel();
  return uit;
}
function schermBeurs() {
  const b = L.beurslijst(metLos()), tab = beursTab(), kaal = alleenStukjes();
  const gevonden = [...b.stukjes, ...b.instructies, ...b.dozen].filter(r => r.gevonden).length;
  const sorts = Object.entries(kaal ? L.STUKSORTERINGEN : L.SORTERINGEN).filter(([, s]) => tab === 'stukjes' || !s.stukjes).map(([k, s]) => [k, tr(`By ${s.label.toLowerCase()}`)]);
  return h`${kop(tr`Fair list`, { rechts: tab === 'stukjes' && h`<button class="knop" data-actie="nieuwStuk" data-set="${L.LOS}">${tr`Add item`}</button>` })}<div class="tabs">${TABS.map(([k, t]) => h`<a href="#/beurs/${k}" ${tab === k && h`aria-current="page"`}>${tr(t)} (${b[k].filter(r => !r.gevonden).length})</a>`)}</div>
  ${gevonden > 0 && h`<div class="info"><span>${tr`${aantal(gevonden, 'found item', 'found items')} ticked off. Update your collection when you get home.`}</span><div><button class="knop" data-actie="verwerk">${tr`Update collection`}</button></div></div>`}
  <div class="balk">${tab === 'stukjes' && h`<div class="wissel" role="group" aria-label="${tr`View`}">${[['set', tr`Per set`], ['stukjes', tr`Parts only`]].map(([k, t]) => h`<button id="stand-${k}" data-actie="beursStand" data-stand="${k}" aria-pressed="${String((k === 'stukjes') === kaal)}">${t}</button>`)}</div>`}<div class="zoekrij">${zoekveld('beurs', tr`Search this list`)}${filterKeus('beurs', kaal ? 'opStuk' : 'op', tr`Sort`, sorts)}${tab !== 'stukjes' && filterKeus('beurs', 'reden', tr`Show`, [['alle', tr`Everything`], ['ontbreekt', tr`Missing`], ['beter', tr`Better wanted`]])}</div>
  <label class="schakel"><input type="checkbox" id="f-klaar" data-filter="beurs.klaar" ${F.beurs.klaar && 'checked'}><span>${tr`Also show what I already found`}</span></label></div><div id="lijst">${lijstBeurs()}</div>`;
}

/* ---------- scherm: overzicht ---------- */
function lijstAlles() {
  const f = F.alles, bezit = new Map(S.sets.map(s => [s.num, s]));
  const rijen = S.catalogus.filter(c => (f.zoek ? true : c.jaar === Number(f.jaar)) && bevat(f.zoek, c.num, c.naam, c.jaar)
    && ({ alle: true, niet: !bezit.has(c.num) && L.teltMee(c, themas(), themaKeuze()), wel: bezit.has(c.num), telt: !L.teltMee(c, themas(), themaKeuze()) })[f.toon])
    .sort((a, b) => a.jaar - b.jaar || L.vergelijkNummer(a.num, b.num));
  if (!rijen.length) return h`<div class="leeg"><p>${tr`No sets found.`}</p></div>`;
  return h`<p class="groep"><span>${f.zoek ? tr`All years` : f.jaar}</span><span class="stil">${aantal(rijen.length, 'set', 'sets')}</span></p><ul class="lijst">${rijen.slice(0, 400).map(c => {
    const s = bezit.get(c.num), telt = L.teltMee(c, themas(), themaKeuze());
    return h`<li><button class="rij" data-actie="catalogus" data-num="${c.num}">${foto(c)}<span><span class="naam">${c.naam}</span><br><span class="stil num">${c.num}${f.zoek && ` · ${c.jaar}`}${c.stukjes ? ` · ${tr`${c.stukjes} pcs`}` : ''}${prijsTekst(c.num)}</span><span class="chips">${s && h`<span class="chip goed">${tr`Owned`}</span>`}${!telt && h`<span class="chip">${c.bron === 'excel' ? tr`From your Excel` : tr`Not counted`}</span>`}</span></span><span></span></button></li>`;
  })}</ul>`;
}
function schermAlles() {
  const heeftRb = !!inst('catalogusOp');
  const haalKnop = h`<button class="knop ${!heeftRb && 'hoofd'}" data-actie="haalCatalogus">${heeftRb ? tr`Refresh overview` : tr`Get all sets 1975–1985`}</button>`;
  if (!S.catalogus.length) return h`${kop(tr`Overview 1975–1985`)}<div class="leeg"><h2>${tr`No overview yet`}</h2><p>${tr`Get the list of all sets from Rebrickable. Then you can see how much you own of each year.`}</p>${haalKnop}</div>`;
  const nietBezit = S.catalogus.filter(c => L.teltMee(c, themas(), themaKeuze()) && !S.sets.some(s => s.num === c.num)).map(c => c.num);
  const nog = L.prijsTotaal(nietBezit, prijzen());
  const p = L.percentages(S.catalogus, S.sets, themas(), themaKeuze());
  const inCat = new Set(S.catalogus.filter(c => c.bron !== 'excel').map(c => c.num));
  const onbekend = S.sets.filter(s => s.jaar >= L.VAN && s.jaar <= L.TOT && !inCat.has(s.num));
  return h`${kop(tr`Overview 1975–1985`)}
  ${heeftRb ? h`<section class="vlak"><div><span class="groot-getal">${L.procent(p.totaal)}</span><p class="stil">${tr`${p.totaal.bezit} of ${p.totaal.totaal} building sets owned`}</p>${nog.met > 0 && h`<p class="stil">${tr`Still to buy: ${L.euro(nog.som)}, based on ${nog.met} of ${aantal(nog.van, 'set', 'sets')} with a guide price`}</p>`}</div>
    <div class="jaren">${p.jaren.map(j => h`<button class="jaar num" id="j-${j.jaar}" data-actie="jaar" data-jaar="${j.jaar}" aria-pressed="${String(!F.alles.zoek && Number(F.alles.jaar) === j.jaar)}" title="${tr`${j.jaar}: ${j.bezit} of ${j.totaal}`}"><span>${j.jaar}</span><span class="meter"><i style="width:${j.totaal ? j.bezit / j.totaal * 100 : 0}%"></i></span><span>${L.procent(j)}</span><span class="stil">${j.bezit}/${j.totaal}</span></button>`)}</div>
    <p class="stil">${tr`Books, spare parts and accessories are not counted.`} <a href="#/themas">${tr`Choose what counts`}</a>.</p></section>
    ${onbekend.length > 0 && h`<div class="info"><span>${tr`Rebrickable doesn’t list these sets of yours under this number, so they are not counted. Open one and choose Get details to find the right number.`}</span><div class="knoppen">${onbekend.map(s => h`<a class="knop" href="#/set/${s.id}">${s.num}</a>`)}</div></div>`}`
    : h`<div class="info"><span>${tr`This is the list from your Excel file. Get the full list from Rebrickable to see your percentages.`}</span><div>${haalKnop}</div></div>`}
  <div class="balk"><div class="zoekrij">${zoekveld('alles', tr`Search all years`)}${filterKeus('alles', 'jaar', tr`Year`, Array.from({ length: L.TOT - L.VAN + 1 }, (_, i) => [L.VAN + i, L.VAN + i]))}${filterKeus('alles', 'toon', tr`Show`, [['alle', tr`All sets`], ['niet', tr`Not owned yet`], ['wel', tr`Owned`], ['telt', tr`Not counted`]])}</div></div><div id="lijst">${lijstAlles()}</div>
  ${heeftRb && h`<div class="balk">${haalKnop}<p class="stil">${tr`Updated on ${datum(inst('catalogusOp'))}. Data from`} <a href="https://rebrickable.com" target="_blank" rel="noopener">Rebrickable</a>.</p></div>`}`;
}
function schermThemas() {
  const per = new Map();
  for (const c of S.catalogus) if (c.themaId) { const g = per.get(c.themaId) || []; g.push(c); per.set(c.themaId, g); }
  const rijen = [...per].map(([id, cs]) => ({ id, pad: L.themaPad(themas(), id) || tr`Theme ${id}`, n: cs.length, telt: cs.filter(c => L.teltMee(c, themas(), themaKeuze())).length })).sort((a, b) => a.pad.localeCompare(b.pad));
  const groepen = Map.groupBy(rijen, r => r.pad.split(' > ')[0]);
  return h`${kop(tr`What counts?`, { terug: '#/alles' })}<div class="balk"><p>${tr`Turn a theme off to leave it out of your percentage. To change a single set, tap it in the overview.`}</p></div>
  ${[...groepen].map(([naam, rs]) => h`<section class="vlak"><label class="schakel"><input type="checkbox" id="g-${rs[0].id}" data-themas="${rs.map(r => r.id).join()}" ${rs.some(r => r.telt) && 'checked'}><strong>${rs.length > 1 ? tr`All of ${naam}` : naam}</strong> <span class="stil">(${tr`${rs.reduce((n, r) => n + r.telt, 0)} of ${aantal(rs.reduce((n, r) => n + r.n, 0), 'set', 'sets')} counted`})</span></label>
    ${rs.length > 1 && rs.map(r => h`<label class="schakel" style="padding-left:24px"><input type="checkbox" id="t-${r.id}" data-themas="${r.id}" ${r.telt > 0 && 'checked'}><span>${r.pad.split(' > ').slice(1).join(' › ') || r.pad} <span class="stil">(${tr`${r.telt} of ${aantal(r.n, 'set', 'sets')} counted`})</span></span></label>`)}</section>`)}`;
}

/* ---------- scherm: meer ---------- */
const REPO = 'my-brick-sets-data';
// Op github.io is de accountnaam het eerste deel van het adres.
const standaardRepo = () => { const m = /^([\w-]+)\.github\.io$/.exec(location.hostname); return m ? `${m[1]}/${REPO}` : ''; };
function syncVlak() {
  const link = (url, tekst) => h`<a href="${url}" target="_blank" rel="noopener">${tekst}</a>`;
  if (syncAan()) return h`<section class="vlak"><h2>${tr`Sync between devices`}</h2><p>${tr`Your collection is kept in`} ${link(`https://github.com/${inst('githubRepo')}`, inst('githubRepo'))}. ${tr`Changes are sent within seconds. Without internet you can carry on, the app catches up later.`}</p><p id="syncstand" role="status">${syncTekst()}</p>
    ${['token', 'toegang'].includes(S.syncFout?.code) && h`<label class="veld"><span>${tr`New access key`}</span><input id="ghtoken" type="password" autocomplete="off"></label>`}
    <div class="knoppen">${['token', 'toegang'].includes(S.syncFout?.code) ? h`<button class="knop hoofd" data-actie="syncStart">${tr`Save key`}</button>` : S.syncFout?.code === 'keuze' ? h`<button class="knop hoofd" data-actie="syncKies">${tr`Choose`}</button>` : h`<button class="knop hoofd" data-actie="syncNu">${tr`Sync now`}</button>`}<button class="knop" data-actie="syncStop">${tr`Turn off`}</button></div></section>`;
  return h`<section class="vlak"><h2>${tr`Sync between devices`}</h2><p>${tr`Use the same collection on your phone and your laptop. It is kept in a private repository on your own GitHub account.`}</p>
    <ol class="stappen"><li>${link(`https://github.com/new?name=${REPO}&visibility=private`, tr`Create the private repository`)}. ${tr`You do this only once.`}</li>
    <li>${link(`https://github.com/settings/personal-access-tokens/new?name=My+Brick+Sets&description=Sync+my+collection&expires_in=366&contents=write`, tr`Create an access key`)}. ${tr`Under Repository access choose “Only select repositories” and pick that repository.`}</li>
    <li>${tr`Paste the key here. Start with the device that has your collection.`}</li></ol>
    <label class="veld"><span>${tr`Repository`}</span><input id="ghrepo" autocomplete="off" autocapitalize="none" spellcheck="false" placeholder="name/${REPO}" value="${inst('githubRepo') || standaardRepo()}"></label>
    <label class="veld"><span>${tr`Access key`}</span><input id="ghtoken" type="password" autocomplete="off"></label>
    <p class="stil">${tr`The access key stays on this device and is only sent to GitHub.`}</p>
    <div class="knoppen"><button class="knop hoofd" data-actie="syncStart">${tr`Turn on`}</button></div></section>`;
}
function schermMeer() {
  const zonder = S.sets.filter(s => !S.metLijst.has(s.num) && !s.nietGevonden).length;
  const mis = S.sets.filter(s => s.nietGevonden);
  return h`${kop(tr`Settings`, { rechts: h`<button class="knop" data-actie="taal" lang="${huidigeTaal() === 'nl' ? 'en' : 'nl'}">${huidigeTaal() === 'nl' ? 'English' : 'Nederlands'}</button>` })}${voortgang()}${mapMelding()}
  <div class="vlakken">${syncVlak()}
  <section class="vlak"><h2>${tr`Backup`}</h2><p>${inst('backupOp') ? tr`Last backup: ${datum(inst('backupOp'))}.` : tr`You have not made a backup yet.`} ${tr`The file holds everything, including your own photos. You can also use it to move your collection to another device.`}</p><div class="knoppen"><button class="knop hoofd" data-actie="backup">${tr`Make backup`}</button><button class="knop" data-actie="kiesBestand" data-doel="backup">${tr`Restore backup`}</button></div></section>
  <section class="vlak"><h2>${tr`Automatic backup to a folder`}</h2>${!kanMap ? h`<p>${tr`This browser can’t save to a folder. Use Chrome 132 or newer on Android, or Chrome or Edge on a computer.`}</p>`
    : inst('backupMap') ? h`<p>${tr`Folder:`} <strong>${inst('backupMap').name}</strong>. ${inst('mapOp') ? tr`Last saved ${new Date(inst('mapOp')).toLocaleString(landinstelling(), { dateStyle: 'medium', timeStyle: 'short' })}.` : tr`Nothing saved yet.`} ${tr`The app saves a backup shortly after each change, one file per day, and keeps the last 10.`}</p>${isAndroid && h`<p>${tr`Chrome on Android forgets the permission for the folder when you close the app. New changes then wait until you tap Allow. The start screen asks for it once the last backup in the folder is a week old.`}</p>`}<div class="knoppen"><button class="knop" data-actie="kiesMap">${tr`Choose another folder`}</button><button class="knop" data-actie="stopMap">${tr`Turn off`}</button></div>`
    : h`<p>${tr`Choose a folder and the app saves a backup there after each change. Handy if Syncthing or another app syncs that folder.`}</p><div class="knoppen"><button class="knop hoofd" data-actie="kiesMap">${tr`Choose folder`}</button></div>`}</section>
  <section class="vlak"><h2>Excel</h2><p>${tr`Sets you already have are skipped when importing.`}</p><div class="knoppen"><button class="knop" data-actie="kiesBestand" data-doel="excel">${tr`Import Excel`}</button><button class="knop" data-actie="excelUit">${tr`Export to Excel`}</button></div></section>
  <section class="vlak"><h2>${tr`Details and photos from Rebrickable`}</h2><p>${tr`Create a free account at`} <a href="https://rebrickable.com/api/" target="_blank" rel="noopener">rebrickable.com/api</a> ${syncAan() ? tr`and request an API key there. The key goes along to your other devices through your private repository. It is not included in the backup.` : tr`and request an API key there. The key stays on this device and is not included in the backup.`}</p>
    <label class="veld"><span>${tr`API key`}</span><input id="sleutel" type="password" autocomplete="off" value="${inst('sleutel') || ''}"></label>
    <div class="knoppen"><button class="knop" data-actie="sleutel">${tr`Save key`}</button><button class="knop hoofd" data-actie="haalAlles" ${(!zonder || S.ophalen) && 'disabled'}>${zonder ? tr`Get details for ${aantal(zonder, 'set', 'sets')}` : tr`All sets are up to date`}</button></div>
    ${mis.length > 0 && h`<p>${tr`Check the number of:`} ${mis.map((s, i) => h`${i > 0 && ', '}<a href="#/set/${s.id}">${s.num}</a>`)}. ${tr`Open the set and choose Get details.`}</p>`}</section>
  <section class="vlak"><h2>${tr`My Brick Sets, version ${VERSIE}`}</h2><p class="stil">${tr`Set and part data and photos come from`} <a href="https://rebrickable.com" target="_blank" rel="noopener">Rebrickable</a>. ${tr`LEGO® is a trademark of the LEGO Group, which does not sponsor or endorse this app.`}</p></section></div>`;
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
  $('#nav').innerHTML = h`${NAV.map(([k, t, i]) => h`<a href="#/${k}" ${actief === k && h`aria-current="page"`}>${ICOON[i]}<span>${tr(t)}</span></a>`)}`;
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
const vulAan = () => { if (navigator.onLine && inst('sleutel') && (S.metLijst.size || syncAan()) && S.sets.some(s => !S.metLijst.has(s.num) && !s.nietGevonden)) haalAlles({ stil: true }); };
async function haalAlles({ stil } = {}) {
  if (S.ophalen) return;
  if (!inst('sleutel')) { meld(tr`Enter your Rebrickable key first.`); return; }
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
  if (fout && stil && fout.code === 'netwerk') return;
  if (fout) meld(tr`${fout.message} ${o.klaar} of ${o.totaal} sets are done.`, null, null, 9000);
  else if (!o.stop) meld(mis ? tr`Done. ${aantal(mis, 'set needs', 'sets need')} the right number, see Settings.` : tr`Done. All details are in.`, null, null, 8000);
}
// Laat de gebruiker de juiste uitvoering kiezen, bijvoorbeeld 615-1 of 615-2.
async function kiesUitvoering(kandidaten, tekst) {
  const r = await vraag(h`<h2>${tr`Which set is it?`}</h2><p>${tekst}</p><ul class="lijst">${kandidaten.map((c, i) => h`<li><label class="rij">${foto(c)}<span><span class="naam">${c.naam}</span><br><span class="stil num">${c.num} · ${c.jaar}</span></span><input type="radio" name="num" value="${c.num}" required ${!i && 'checked'}></label></li>`)}</ul><div class="knoppen">${annuleer()}<button class="knop hoofd">${tr`Choose`}</button></div>`);
  return r && kandidaten.find(c => c.num === r.d.get('num'));
}

/* ---------- formulieren ---------- */
async function stukFormulier(set, m) {
  const eigen = !m?.bron;
  const r = await vraag(h`<h2>${m ? m.naam : set.los ? tr`Add loose item` : tr`Add part`}</h2>${set.los && h`<p class="stil">${tr`This item does not belong to a set.`}</p>`}
    ${eigen && h`<label class="veld"><span>${tr`What are you looking for?`}</span><input name="naam" required value="${m?.naam || ''}" placeholder="${tr`E.g. sticker for left door`}"></label><label class="veld"><span>${tr`Colour`}</span><input name="kleur" list="kleuren" value="${m?.kleur || ''}"></label><datalist id="kleuren">${Object.values(inst('kleuren') || {}).map(k => h`<option value="${k.naam}">`)}</datalist><label class="veld"><span>${tr`Part number (if you know it)`}</span><input name="stukNum" value="${m?.stukNum || ''}"></label>`}
    <label class="veld"><span>${tr`Quantity`}</span><input name="aantal" type="number" inputmode="numeric" min="1" max="999" required value="${m?.aantal || 1}"></label>
    ${!set.los && h`<label class="veld"><span>${tr`Reason`}</span><select name="reden">${opties([['ontbreekt', tr`Missing`], ['versleten', tr`Worn or damaged`]], m?.reden)}</select></label>`}
    <label class="veld"><span>${tr`Note`}</span><input name="notitie" value="${m?.notitie || ''}"></label>
    <label class="veld"><span>${tr`My photo`}</span><input name="foto" type="file" accept="image/*"></label>
    <div class="knoppen">${m && h`<button class="knop gevaar" value="wis" formnovalidate>${tr`Remove`}</button>`}${annuleer()}<button class="knop hoofd" value="ok">${tr`Save`}</button></div>`,
  f => { const ok = $('button[value=ok]', f); f.onkeydown = e => { if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); ok.click(); } }; });
  if (!r) return;
  if (!vindSet(set.id)) return teken();
  if (r.knop === 'wis') {
    const s = vindSet(set.id);
    await bewaarSet({ ...s, mist: s.mist.filter(x => x.id !== m.id) });
    await wisFotos(m.fotoId);
    return teken();
  }
  const d = k => String(r.d.get(k) ?? '').trim();
  const fotoId = await maakFoto(r.d.get('foto'));
  const nieuw = { id: L.nieuwId(), bron: null, img: '', categorie: eigen ? tr`Entered by hand` : '', gevonden: false, fotoId: null, ...m, aantal: Math.max(1, parseInt(d('aantal'), 10) || 1), reden: d('reden') || 'ontbreekt', notitie: d('notitie') };
  if (eigen) {
    const k = Object.values(inst('kleuren') || {}).find(x => x.naam.toLowerCase() === d('kleur').toLowerCase());
    Object.assign(nieuw, { naam: d('naam'), kleur: k?.naam || d('kleur'), rgb: k?.rgb || '', blKleur: k?.bl ?? null, stukNum: d('stukNum') });
  }
  if (fotoId) nieuw.fotoId = fotoId;
  const s = vindSet(set.id);
  if (!s) return teken();
  await bewaarSet({ ...s, compleet: 'incompleet', mist: m ? s.mist.map(x => x.id === m.id ? nieuw : x) : [...s.mist, nieuw] });
  if (fotoId && m) await wisFotos(m.fotoId);
  teken();
}
async function setFormulier(s) {
  const r = await vraag(h`<h2>${s ? tr`Edit set` : tr`Add set`}</h2><label class="veld"><span>${tr`Set number`}</span><input name="num" required value="${s?.num || ''}" placeholder="${tr`E.g. 6929 or 615-2`}"></label>
    <label class="veld"><span>${s ? tr`Name` : tr`Name (leave empty to look it up)`}</span><input name="naam" value="${s?.naam || ''}"></label><label class="veld"><span>${tr`Year`}</span><input name="jaar" type="number" inputmode="numeric" min="1949" max="2100" value="${s?.jaar || ''}"></label>
    ${s && h`<label class="veld"><span>${tr`Link`}</span><input name="link" type="url" value="${s.link}"></label>`}<div class="knoppen">${annuleer()}<button class="knop hoofd">${tr`Save`}</button></div>`);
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
  else if (kand.length > 1) { info = await kiesUitvoering(kand, tr`There are several versions of ${d('num')}.`); if (!info) return; }
  else info = kand[0] || null;
  await voegToe(info, { ...v, gok });
}
async function voegToe(info, v = {}) {
  const num = info?.num || v.num;
  const al = S.sets.find(s => s.num === num);
  if (al && !await zeker(tr`You already have this set`, tr`${num} is already in your collection. Add another copy?`, tr`Add`)) return;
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
  if (!t.sets.length && !t.catalogus.length) throw new Error(tr`There are no sets in this file. The app looks for a sheet with the columns Nummer, Instructie and Doos (or Number, Instructions and Box).`);
  const heb = new Set(S.sets.map(s => s.num));
  const catNieuw = inst('catalogusOp') ? [] : t.catalogus;
  const bestaat = s => heb.has(s.num) || t.twijfel.some(w => w.setId === s.id && heb.has(w.link));
  const nieuw = t.sets.filter(s => !bestaat(s)), twijfel = t.twijfel.filter(w => nieuw.some(s => s.id === w.setId));
  const r = await vraag(h`<h2>${tr`Import Excel`}</h2><p>${t.sets.length > nieuw.length ? tr`${aantal(nieuw.length, 'new set', 'new sets')} found; ${aantal(t.sets.length - nieuw.length, 'set you already have is', 'sets you already have are')} skipped.` : tr`${aantal(nieuw.length, 'new set', 'new sets')} found.`} ${catNieuw.length > 0 && tr`Also ${aantal(catNieuw.length, 'set', 'sets')} for the overview.`}</p>
    ${twijfel.map(w => h`<fieldset class="keuze"><legend>${tr`${w.naam}: number and link differ`}</legend><div class="opties">${[[w.link, tr`from the link`], [w.excel, tr`from the number column`]].map(([n, u], i) => h`<label><input type="radio" name="${w.setId}" value="${n}" ${!i && 'checked'}><span>${n} (${u})</span></label>`)}</div></fieldset>`)}
    <div class="knoppen">${annuleer()}<button class="knop hoofd">${tr`Import`}</button></div>`);
  if (!r) return;
  for (const w of twijfel) nieuw.find(s => s.id === w.setId).num = r.d.get(w.setId);
  if (catNieuw.length) { await db.vervang({ catalogus: catNieuw }); S.catalogus = catNieuw; mutatie++; meldWijziging(); }
  if (nieuw.length) await bewaarSet(...nieuw);
  navigator.storage?.persist?.().catch(() => {});
  await teken();
  if (nieuw.length && inst('sleutel')) meld(tr`${aantal(nieuw.length, 'set', 'sets')} imported.`, tr`Get photos`, haalAlles, 12000);
  else if (nieuw.length) meld(tr`${aantal(nieuw.length, 'set', 'sets')} imported. Enter a Rebrickable key to get photos and parts.`, tr`Go to Settings`, () => { location.hash = '#/meer'; }, 12000);
  else meld(tr`There were no new sets.`);
}
async function importBackup(buffer) {
  const b = leesBackup(buffer);
  if (S.sets.length || losseSet().mist.length) {
    if (!await zeker(tr`Restore backup?`, `${tr`The backup from ${datum(b.gemaakt)} has ${aantal(b.sets.length, 'set', 'sets')}. It replaces the ${aantal(S.sets.length, 'set', 'sets')} on this device now.`} ${syncAan() ? tr`Your other devices will change too, because syncing is on.` : ''}`, tr`Replace`, true)) return;
  }
  await zetTerug(b);
  mutatie++;
  await laad();
  meldWijziging();
  await teken();
  onthoudFotos(S.sets);
  navigator.storage?.persist?.().catch(() => {});
  meld(tr`Backup restored: ${aantal(b.sets.length, 'set', 'sets')}.`);
}

/* ---------- acties ---------- */
const acties = {
  async syncStart() {
    const was = inst('githubRepo'), repo = $('#ghrepo') ? leesRepo($('#ghrepo').value) : was, token = $('#ghtoken').value.trim();
    if (!repo) throw new Error(tr`Enter the repository as name/${REPO}.`);
    if (!token) throw new Error(tr`Paste your access key first.`);
    meld(tr`Syncing…`, null, null, 0);
    const v = await controleer(repo, token);
    if (repo !== was) { await zetInst('syncBasis', null); await zetInst('syncKop', null); }
    for (const [k, w] of Object.entries(v)) await zetInst(k, w);
    navigator.storage?.persist?.().catch(() => {});
    syncNiet = 0;
    await acties.syncNu();
  },
  async syncNu(d, opdracht) {
    meld(tr`Syncing…`, null, null, 0);
    await sync({ wachten: true, ...opdracht });
    await teken();
    if (S.syncFout?.code === 'keuze') { $('#melding').innerHTML = ''; return acties.syncKies(); }
    if (S.syncFout) meld(S.syncFout.message, null, null, 9000);
    else meld(tr`Synced. This device has ${aantal(S.sets.length, 'set', 'sets')}.`);
  },
  async syncKies() {
    const { hier, online, verschil } = S.syncFout || {};
    if (S.syncFout?.code !== 'keuze') return;
    const r = await vraag(h`<h2>${tr`Which collection do you want to keep?`}</h2><p>${tr`This device has ${aantal(hier, 'set', 'sets')}, your online collection has ${aantal(online, 'set', 'sets')}. They differ in ${aantal(verschil, 'place', 'places')}. The one you keep replaces the other on all your devices.`}</p><p>${tr`To be safe, the app first saves a backup of this device in your downloads.`}</p>
      <div class="knoppen">${annuleer()}<button class="knop" value="hier">${tr`Keep this device`}</button><button class="knop" value="online">${tr`Keep online collection`}</button></div>`);
    if (!r) return;
    download(await maakBackup(), `my-brick-sets-backup-${vandaag()}.zip`);
    await acties.syncNu(null, { voorkeur: r.knop });
  },
  async syncStop() {
    if (!await zeker(tr`Turn off syncing?`, tr`Your collection stays on this device and in your repository, but changes are no longer exchanged.`, tr`Turn off`)) return;
    clearTimeout(syncTimer);
    S.syncFout = null;
    for (const k of ['githubToken', 'syncBasis', 'syncKop', 'syncOp']) await zetInst(k, null);
    await teken();
  },
  async taal() { await zetInst('taal', huidigeTaal() === 'nl' ? 'en' : 'nl'); pasTaalToe(); await teken(); },
  async kiesMap() {
    let map;
    try { map = await window.showDirectoryPicker({ id: 'backup', mode: 'readwrite' }); } catch (e) { if (e.name === 'AbortError') return; throw e; }
    if (!inst('apparaat')) await zetInst('apparaat', `${isAndroid ? 'phone' : 'computer'}-${Math.random().toString(36).slice(2, 6).padEnd(4, '0')}`);
    await zetInst('backupMap', map);
    await zetInst('gewijzigd', true);
    await mapBackup();
    await teken();
    if (!S.mapFout) meld(tr`Backup saved in “${map.name}”.`);
  },
  async mapHerstel() {
    const map = inst('backupMap');
    if (await map.queryPermission({ mode: 'readwrite' }) !== 'granted' && await map.requestPermission({ mode: 'readwrite' }) !== 'granted') return;
    await mapBackup();
    await teken();
    if (!S.mapFout) meld(tr`Backup saved.`);
  },
  async mapLater() { await zetInst('mapLater', Date.now()); await teken(); },
  async stopMap() { clearTimeout(mapTimer); await zetInst('backupMap', null); S.mapFout = null; await teken(); },
  // Terug via de geschiedenis als dat kan, anders naar het bovenliggende scherm.
  terug: ({ naar }) => { if (history.state?.binnen) history.back(); else location.replace(naar); },
  async beursStand({ stand }) { await zetInst('beursStand', stand); await teken(); },
  nieuweSet: () => setFormulier(null),
  bewerkSet: ({ set }) => setFormulier(vindSet(set)),
  nieuwStuk: ({ set }) => stukFormulier(vindSet(set), null),
  bewerkStuk: ({ set, stuk }) => { const s = vindSet(set); return stukFormulier(s, s.mist.find(m => m.id === stuk)); },
  async aangewezen({ set }) { await bewaarSet({ ...vindSet(set), nogAanwijzen: false }); await teken(); },
  async wisSet({ set }) {
    const s = vindSet(set);
    if (!await zeker(tr`Delete set?`, tr`${s.num} ${s.naam} will be removed from your collection, with everything you entered for it.`, tr`Delete`, true)) return;
    await db.wis('sets', set);
    S.sets = S.sets.filter(x => x.id !== set);
    mutatie++;
    await wisFotos(s.fotoId, ...s.mist.map(m => m.fotoId));
    await gewijzigd();
    location.replace('#/sets');
  },
  async wisSetFoto({ set }) { const s = vindSet(set), oud = s.fotoId; await bewaarSet({ ...s, fotoId: null }); await wisFotos(oud); await teken(); },
  async haalSet({ set, stil }) {
    const k = inst('sleutel');
    if (!k) { meld(tr`Enter your Rebrickable key first.`, tr`Go to Settings`, () => { location.hash = '#/meer'; }); return; }
    meld(tr`Getting details…`, null, null, 0);
    try {
      await haalBasis();
      try {
        if (vindSet(set).nummerGok) throw new rb.ApiFout('', 404);
        await werkBij(set);
      } catch (e) {
        if (e.code !== 404) throw e;
        const s = vindSet(set);
        let kand = await zoekUitvoeringen(s.num);
        if (s.nummerGok && kand.length === 1) { await werkBij(set, kand[0]); meld(tr`Details updated.`); return teken(); }
        if (!kand.length && s.naam) kand = await rb.zoekSets(k, s.naam);
        if (!kand.length) { await bewaarSet({ ...s, nietGevonden: true }); throw new Error(tr`${s.num} was not found at Rebrickable. You can enter everything by hand.`); }
        $('#melding').innerHTML = '';
        const keus = await kiesUitvoering(kand, s.nummerGok ? tr`There are several versions of ${s.num.split('-')[0]}.` : tr`Rebrickable doesn’t know ${s.num}. These are similar:`);
        if (!keus) return;
        await werkBij(set, keus);
      }
      meld(tr`Details updated.`);
    } catch (e) { if (stil && e.code === 'netwerk') $('#melding').innerHTML = ''; else meld(e.message, null, null, 8000); }
    await teken();
  },
  haalAlles,
  stopOphalen() { if (S.ophalen) { S.ophalen.stop = true; meld(tr`Stopping after this set.`); } },
  async sleutel() {
    const w = $('#sleutel').value.trim();
    await zetInst('sleutel', w);
    meld(w ? tr`Key saved.` : tr`Key removed.`);
  },
  async haalCatalogus() {
    if (!inst('sleutel')) { meld(tr`Enter your Rebrickable key first.`, tr`Go to Settings`, () => { location.hash = '#/meer'; }); return; }
    meld(tr`Getting overview…`, null, null, 0);
    const th = await rb.haalThemas(inst('sleutel'));
    const nieuw = await rb.haalCatalogus(inst('sleutel'), L.VAN, L.TOT);
    if (!nieuw.length) throw new Error(tr`Rebrickable returned an empty list.`);
    const oud = new Map(S.catalogus.map(c => [c.num, c]));
    for (const c of nieuw) if (typeof oud.get(c.num)?.teltMee === 'boolean') c.teltMee = oud.get(c.num).teltMee;
    const nums = new Set(nieuw.map(c => c.num));
    const samen = [...nieuw, ...S.catalogus.filter(c => c.bron === 'excel' && !nums.has(c.num))];
    await db.vervang({ catalogus: samen });
    S.catalogus = samen;
    await zetInst('themas', th);
    await zetInst('catalogusOp', Date.now());
    await teken();
    meld(tr`${nieuw.length} sets loaded.`);
  },
  jaar({ jaar }) { F.alles.jaar = Number(jaar); F.alles.zoek = ''; return teken(); },
  async catalogus({ num }) {
    const c = S.catalogus.find(x => x.num === num), s = S.sets.find(x => x.num === num);
    const telt = L.teltMee(c, themas(), themaKeuze()), n = encodeURIComponent(num);
    const r = await vraag(h`${foto(c, true)}<h2>${c.naam}</h2><p class="stil">${[c.num, c.jaar, c.stukjes && aantal(c.stukjes, 'part', 'parts'), L.themaPad(themas(), c.themaId)].filter(Boolean).join(' · ')}</p>
      <div class="knoppen" style="justify-content:start"><a class="knop" target="_blank" rel="noopener" href="https://brickset.com/sets/${n}">Brickset</a>${blKnoppen(num)}</div>${prijsVeld(num)}
      <div class="knoppen">${c.bron !== 'excel' && h`<button class="knop" value="telt">${telt ? tr`Don’t count` : tr`Count this set`}</button>`}<button type="button" class="knop" data-sluit>${tr`Cancel`}</button><button class="knop" value="bezit">${s ? tr`Open my set` : tr`I own this set`}</button><button class="knop hoofd" value="ok">${tr`Save`}</button></div>`,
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
    const b = L.beurslijst(metLos()), stukjes = b.stukjes.filter(r => r.gevonden), rest = [...b.instructies, ...b.dozen].filter(r => r.gevonden);
    const compleet = [...new Set(stukjes.map(r => r.set))].filter(s => !s.los && !s.nogAanwijzen && s.mist.every(m => m.gevonden));
    const r = await vraag(h`<h2>${tr`Update your collection`}</h2>
      ${stukjes.length > 0 && h`<p>${tr`${aantal(stukjes.length, 'part leaves', 'parts leave')} the fair list: ${stukjes.map(x => `${x.m.aantal}× ${x.m.naam}${x.set.num && ` (${x.set.num})`}`).join(', ')}.`}</p>`}
      ${compleet.map(s => h`<label class="schakel"><input type="checkbox" name="compleet" value="${s.id}" checked><span>${tr`${s.num} ${s.naam} is now complete`}</span></label>`)}
      ${rest.map(x => h`<label class="veld"><span>${tr(`${SOORT[x.soort]} of {} {}`, x.set.num, x.set.naam)}</span><select name="${x.soort}-${x.set.id}">${opties([['goed', tr`Now good`], ['redelijk', tr`Now fair`], ['slecht', tr`Now poor`]], 'goed')}</select></label>`)}
      <div class="knoppen">${annuleer()}<button class="knop hoofd">${tr`Update`}</button></div>`);
    if (!r) return;
    const klaar = new Set(r.d.getAll('compleet')), nieuw = new Map(), weg = [];
    const pas = (id, v) => nieuw.set(id, { ...(nieuw.get(id) || vindSet(id)), ...v });
    for (const { set, m } of stukjes) { if (!vindSet(set.id)) continue; weg.push(m.fotoId); pas(set.id, { mist: (nieuw.get(set.id) || vindSet(set.id)).mist.filter(x => x.id !== m.id) }); }
    for (const id of klaar) pas(id, { compleet: 'compleet' });
    for (const x of rest) pas(x.set.id, { [x.soort.toLowerCase()]: r.d.get(`${x.soort}-${x.set.id}`), ['zoek' + x.soort]: null, ['gevonden' + x.soort]: false });
    await bewaarSet(...nieuw.values());
    await wisFotos(...weg);
    await teken();
    meld(tr`Your collection is updated.`);
  },
  async backup() {
    download(await maakBackup(), `my-brick-sets-backup-${vandaag()}.zip`);
    await zetInst('backupOp', Date.now());
    if (!inst('backupMap')) await zetInst('gewijzigd', false);
    await teken();
    meld(tr`The backup is in your downloads. Keep a copy somewhere else too, such as your email or cloud storage.`, null, null, 9000);
  },
  excelUit() { download(maakXlsx(L.exportTabellen(metLos(), prijzen())), `my-brick-sets-${vandaag()}.xlsx`); meld(tr`The Excel file is in your downloads.`); },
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
    meld(e.name === 'QuotaExceededError' ? tr`This device is out of storage. Your last change was not saved.` : e.message || tr`Something went wrong.`, null, null, 9000);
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
      if (!await zeker(tr`Is this set complete?`, tr`Parts of ${s.num} are still on the fair list. They will be removed from it.`, tr`Yes, complete`)) return teken();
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
  if (d.bundel) { // hetzelfde stukje in alle sets tegelijk afvinken
    await bewaarSet(...S.sets.filter(s => s.mist.some(m => m.bron === d.bundel)).map(s => ({ ...s, mist: s.mist.map(m => m.bron === d.bundel ? { ...m, gevonden: t.checked } : m) })));
    await teken();
  }
  if (d.themas) { await zetInst('themaKeuze', { ...themaKeuze(), ...Object.fromEntries(d.themas.split(',').map(id => [id, t.checked])) }); await gewijzigd(); await teken(); }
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
    $('#app').innerHTML = h`${kop('My Brick Sets')}<div class="leeg"><h2>${tr`Your browser’s storage is not available`}</h2><p>${tr`Open the app in a normal Chrome window, not an incognito window.`}</p></div>`;
    return;
  }
  if (!history.state) history.replaceState({ binnen: false }, '');
  await teken();
  mapBackup();
  vulAan();
  sync();
  addEventListener('online', () => { vulAan(); sync(); });
  document.addEventListener('visibilitychange', () => { if (document.hidden) mapBackup(); if (!document.hidden || syncVuil) sync(); });
  setInterval(() => { if (!document.hidden) sync(); }, 60000);
  if (!('serviceWorker' in navigator) || !location.protocol.startsWith('http')) return;
  const had = !!navigator.serviceWorker.controller;
  let herladen = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (had && !herladen) { herladen = true; location.reload(); } else onthoudFotos(S.sets);
  });
  const reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).catch(() => null);
  if (!reg) return;
  const bied = w => meld(tr`A new version of the app is available.`, tr`Update`, () => w.postMessage('vernieuw'), 0);
  if (reg.waiting && had) bied(reg.waiting);
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    w?.addEventListener('statechange', () => { if (w.state === 'installed' && navigator.serviceWorker.controller) bied(w); });
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) reg.update().catch(() => {}); });
}
start();
