// Regels van de app, zonder scherm of opslag, zodat ze los te testen zijn.
import { tr, huidigeTaal, landinstelling } from './taal.js';

export const VAN = 1975, TOT = 1985;
export const STATEN = { goed: 'Good', redelijk: 'Fair', slecht: 'Poor', ontbreekt: 'Missing', nvt: 'N/A', onbekend: 'Unknown' };
export const nieuwId = () => crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;

export function nieuweSet(v = {}) {
  return {
    id: nieuwId(), num: '', jaar: null, naam: '', compleet: 'onbekend',
    instructie: 'onbekend', doos: 'onbekend',
    zoekInstructie: null, zoekDoos: null, // null = volgt uit de staat
    gevondenInstructie: false, gevondenDoos: false,
    opmerking: '', nogAanwijzen: false, link: '', mist: [],
    fotoId: null, img: '', themaId: null, aantalStukjes: null,
    nummerGok: false, // zonder -1 of -2 ingevoerd: uitvoering nog controleren
    nietGevonden: false, toegevoegd: new Date().toISOString(), ...v,
  };
}

export const normNummer = n => {
  const s = String(n ?? '').trim();
  return !s || s.includes('-') ? s : `${s}-1`;
};
export const vergelijkNummer = (a, b) => String(a).localeCompare(String(b), 'nl', { numeric: true });

// Zoek je voor deze set nog een instructie of doos? soort: 'Instructie' | 'Doos'
export function gezocht(set, soort) {
  const staat = set[soort.toLowerCase()];
  if (staat === 'nvt') return null;
  const wil = set['zoek' + soort] ?? ['ontbreekt', 'slecht', 'redelijk'].includes(staat);
  if (!wil) return null;
  return staat === 'ontbreekt' ? 'ontbreekt' : 'beter';
}

// Losse items horen bij geen set. Ze gedragen zich als de stukjes van een set zonder nummer.
export const LOS = 'los';
export const losseSet = mist => nieuweSet({ id: LOS, los: true, naam: tr`Loose items`, instructie: 'nvt', doos: 'nvt', mist: Array.isArray(mist) ? mist : [], toegevoegd: null });

export function beurslijst(sets) {
  const uit = { stukjes: [], instructies: [], dozen: [] };
  for (const set of sets) {
    for (const m of set.mist) uit.stukjes.push({ soort: 'stukje', set, m, gevonden: !!m.gevonden });
    if (set.nogAanwijzen) uit.stukjes.push({ soort: 'notitie', set, gevonden: false });
    for (const [lijst, soort] of [['instructies', 'Instructie'], ['dozen', 'Doos']]) {
      const reden = gezocht(set, soort);
      if (reden) uit[lijst].push({ soort, set, reden, gevonden: !!set['gevonden' + soort] });
    }
  }
  return uit;
}

const tekst = (a, b) => String(a || '\uffff').localeCompare(String(b || '\uffff'), 'nl', { numeric: true });
const vergelijkSet = (a, b) => !!a.los - !!b.los || vergelijkNummer(a.num, b.num);
export const SORTERINGEN = {
  nummer: { label: 'Set number', groep: r => `${r.set.num} ${r.set.naam}`.trim(), cmp: (a, b) => vergelijkSet(a.set, b.set) },
  jaar: { label: 'Year', groep: r => r.set.los ? r.set.naam : r.set.jaar || tr`Year unknown`, cmp: (a, b) => !!a.set.los - !!b.set.los || (a.set.jaar || 9999) - (b.set.jaar || 9999) },
  kleur: { label: 'Colour', stukjes: true, groep: r => r.m?.kleur || tr`No colour`, cmp: (a, b) => tekst(a.m?.kleur, b.m?.kleur) },
  soort: { label: 'Part type', stukjes: true, groep: r => r.m?.categorie || tr`Other`, cmp: (a, b) => tekst(a.m?.categorie, b.m?.categorie) },
  naam: { label: 'Name', groep: () => null, cmp: (a, b) => tekst(a.m?.naam || a.set.naam, b.m?.naam || b.set.naam) },
};
export function sorteer(rijen, op) {
  const s = SORTERINGEN[op] || SORTERINGEN.nummer;
  return [...rijen].sort((a, b) => s.cmp(a, b) || vergelijkSet(a.set, b.set) || tekst(a.m?.naam, b.m?.naam));
}

// De lijst met alleen stukjes: hetzelfde stukje uit meer sets wordt één regel met het totaal.
// Zelf ingevoerde stukjes en notities blijven aparte regels.
export function bundel(rijen) {
  const uit = [], per = new Map();
  for (const r of rijen) {
    const bron = r.m?.bron;
    let b = bron && per.get(bron);
    if (!b) {
      b = { ...r, delen: [] };
      uit.push(b);
      if (bron) per.set(bron, b);
    }
    b.delen.push(r);
  }
  for (const b of uit) {
    if (!b.m) continue;
    const som = rs => rs.reduce((n, r) => n + r.m.aantal, 0), klaar = b.delen.filter(r => r.gevonden);
    b.m = { ...(b.delen.find(r => r.m.fotoId) || b).m, aantal: som(b.delen), notitie: [...new Set(b.delen.map(r => r.m.notitie).filter(Boolean))].join(' · ') };
    b.gevonden = klaar.length === b.delen.length;
    b.alGevonden = som(klaar);
  }
  return uit;
}
const eigen = r => !r.m?.bron;
export const STUKSORTERINGEN = {
  soort: { label: 'Part type', groep: r => eigen(r) ? tr`Added by me` : r.m.categorie || tr`Other`, cmp: (a, b) => eigen(a) - eigen(b) || (eigen(a) ? 0 : tekst(a.m.categorie, b.m.categorie)) },
  kleur: { label: 'Colour', groep: r => r.m?.kleur || tr`No colour`, cmp: (a, b) => tekst(a.m?.kleur, b.m?.kleur) },
  naam: { label: 'Name', groep: () => null, cmp: () => 0 },
  stukNum: { label: 'Part number', groep: () => null, cmp: (a, b) => tekst(a.m?.stukNum, b.m?.stukNum) },
};
export function sorteerStukjes(rijen, op) {
  const s = STUKSORTERINGEN[op] || STUKSORTERINGEN.soort;
  return [...rijen].sort((a, b) => s.cmp(a, b) || !a.m - !b.m || tekst(a.m?.naam || a.set.opmerking, b.m?.naam || b.set.opmerking) || tekst(a.m?.kleur, b.m?.kleur));
}

// Alleen echte bouwsets tellen mee. Afgeleid van themanaam, setnaam en aantal stukjes;
// per thema en per set kan de gebruiker dit in de app omzetten.
const GEEN_BOUWTHEMA = /\b(books?|gear|service packs?|supplement\w*|spare|accessor\w*|key ?chains?|watch\w*|clothing|storage|value packs?|product collection|bulk|stickers?|catalogs?|rattles|video games?|games)\b/i;
const GEEN_BOUWNAAM = /\b(ideas? book|building ideas|catalog(ue)?|base ?plates?|road ?plates?|brick separator|battery box|building plates?|base bricks|rails|curved tracks|crossing, (gray|electric)|cross ?roads plates|point motor|windup motor|spare parts?|accessor(y|ies)|supplementa(l|ry)|service pack|stickers?|key ?chain|poster)\b|^points$|^([\d.]+v )?(basic )?motor( set)?$/i;
export function themaPad(themas, id) {
  const delen = [];
  for (let t = themas[id], i = 0; t && i < 6; t = themas[t.parent], i++) delen.unshift(t.naam);
  return delen.join(' > ');
}
export function teltMee(c, themas, themaKeuze = {}) {
  if (typeof c.teltMee === 'boolean') return c.teltMee;
  if (c.bron === 'excel') return false;
  if (typeof themaKeuze[c.themaId] === 'boolean') return themaKeuze[c.themaId];
  if (!c.stukjes) return false;
  return !GEEN_BOUWTHEMA.test(themaPad(themas, c.themaId)) && !GEEN_BOUWNAAM.test(c.naam);
}

export function percentages(catalogus, sets, themas, themaKeuze) {
  const bezit = new Set(sets.map(s => s.num));
  const jaren = new Map();
  for (let j = VAN; j <= TOT; j++) jaren.set(j, { jaar: j, bezit: 0, totaal: 0 });
  for (const c of catalogus) {
    const j = jaren.get(c.jaar);
    if (!j || !teltMee(c, themas, themaKeuze)) continue;
    j.totaal++;
    if (bezit.has(c.num)) j.bezit++;
  }
  const lijst = [...jaren.values()];
  const totaal = lijst.reduce((s, j) => ({ bezit: s.bezit + j.bezit, totaal: s.totaal + j.totaal }), { bezit: 0, totaal: 0 });
  return { jaren: lijst, totaal };
}
export const procent = ({ bezit, totaal }) => totaal ? (bezit / totaal * 100).toLocaleString(landinstelling(), { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + '%' : '–';

// Excel -> sets. Kolommen worden op naam herkend.
// De app is Engels, maar bestanden met Nederlandse kolommen en waarden werken ook.
const KOLOMMEN = { year: 'jaar', number: 'nummer', instructions: 'instructie', box: 'doos', name: 'naam', notes: 'opmerking' };
const WAARDEN = { good: 'goed', fair: 'redelijk', poor: 'slecht', missing: 'ontbreekt', complete: 'compleet', incomplete: 'incompleet' };
const kopje = s => { const k = String(s ?? '').toLowerCase().replace(/[^a-z]/g, ''); return KOLOMMEN[k] || k; };
const waarde = t => { const s = String(t ?? '').trim().toLowerCase(); return WAARDEN[s] || s; };
const staatUitTekst = t => {
  const s = waarde(t);
  if (['-', 'n/a', 'nvt', 'n.v.t.', 'n.v.t'].includes(s)) return 'nvt';
  return STATEN[s] ? s : 'onbekend';
};
const nummerUitLink = l => /(?:sets\/|[?&]S=)(\d[\w]*-\d+)/i.exec(l || '')?.[1] || '';
const veiligeLink = l => /^https?:\/\//i.test(l || '') ? String(l).trim() : '';

export function leesTabellen(tabbladen) {
  const sets = [], catalogus = new Map(), twijfel = [];
  for (const { rijen } of tabbladen) {
    const k = rijen.findIndex(r => r.some(c => kopje(c) === 'nummer'));
    if (k < 0) continue;
    const kol = {};
    rijen[k].forEach((c, i) => { kol[kopje(c)] ??= i; });
    const w = (r, naam) => kol[naam] === undefined ? '' : r[kol[naam]] ?? '';
    const isBezit = 'instructie' in kol && 'doos' in kol;
    if (!isBezit && !('jaar' in kol && 'naam' in kol)) continue;
    for (const r of rijen.slice(k + 1)) {
      if (!String(w(r, 'nummer')).trim()) continue;
      const link = veiligeLink(w(r, 'link')), uitLink = nummerUitLink(link);
      const ruw = String(w(r, 'nummer')).trim(), num = normNummer(ruw);
      const jaar = parseInt(w(r, 'jaar'), 10) || null, naam = String(w(r, 'naam')).trim();
      if (!isBezit) {
        const n = uitLink || num;
        catalogus.set(n, { num: n, naam, jaar, bron: 'excel', themaId: null, stukjes: null, img: '' });
        continue;
      }
      const compleetTekst = waarde(w(r, 'set'));
      const opmerking = String(w(r, 'opmerking')).trim();
      const compleet = ['compleet', 'incompleet'].includes(compleetTekst) ? compleetTekst : 'onbekend';
      const set = nieuweSet({
        num, jaar, naam, link, opmerking, compleet, nummerGok: !ruw.includes('-'),
        instructie: staatUitTekst(w(r, 'instructie')), doos: staatUitTekst(w(r, 'doos')),
        nogAanwijzen: compleet === 'incompleet',
      });
      if (uitLink && uitLink !== num) twijfel.push({ setId: set.id, excel: num, link: uitLink, naam });
      sets.push(set);
    }
  }
  return { sets, catalogus: [...catalogus.values()], twijfel };
}

// Richtprijzen zijn per setnummer bewaard, zodat ze ook gelden voor sets die je nog niet hebt.
export const euro = n => new Intl.NumberFormat(landinstelling(), { style: 'currency', currency: 'EUR' }).format(n);
export const leesPrijs = t => {
  const s = String(t ?? '').trim().replace(',', '.');
  return /^\d+(\.\d{1,2})?$/.test(s) ? Number(s) : null;
};
export function prijsTotaal(nums, prijzen) {
  const met = nums.filter(n => prijzen[n]);
  return { som: met.reduce((s, n) => s + prijzen[n].bedrag, 0), met: met.length, van: nums.length };
}

export function exportTabellen(sets, prijzen = {}) {
  const op = [...sets].sort((a, b) => (a.jaar || 9999) - (b.jaar || 9999) || vergelijkSet(a, b));
  const ENGELS = Object.fromEntries(Object.entries(WAARDEN).map(([en, nl]) => [nl, en]));
  const st = s => huidigeTaal() === 'nl' ? (s === 'nvt' ? '-' : s === 'onbekend' ? '' : s) : s === 'nvt' ? 'n/a' : ENGELS[s] || '';
  const bezit = [['Year', 'Number', 'Set', 'Instructions', 'Box', 'Name', 'Notes', 'Link', 'Guide price (EUR)', 'Price date'].map(k => tr(k))];
  for (const s of op) if (!s.los) bezit.push([s.jaar, s.num, st(s.compleet), st(s.instructie), st(s.doos), s.naam, s.opmerking, s.link, prijzen[s.num]?.bedrag, prijzen[s.num]?.datum]);
  const zoek = [['Wanted', 'Set number', 'Set name', 'Year', 'Part', 'Part number', 'Colour', 'Type', 'Quantity', 'Reason', 'Note', 'Found'].map(k => tr(k))];
  const b = beurslijst(op);
  for (const r of [...b.stukjes, ...b.instructies, ...b.dozen]) {
    const s = r.set, m = r.m;
    if (m) zoek.push([tr`part`, s.num, s.naam, s.jaar, m.naam, m.stukNum || '', m.kleur || '', m.categorie || '', m.aantal, m.reden === 'versleten' ? tr`worn` : tr`missing`, m.notitie || '', r.gevonden ? tr`yes` : '']);
    else if (r.soort === 'notitie') zoek.push([tr`parts still to pick`, s.num, s.naam, s.jaar, '', '', '', '', null, '', s.opmerking, '']);
    else zoek.push([r.soort === 'Doos' ? tr`box` : tr`instructions`, s.num, s.naam, s.jaar, '', '', '', '', null, r.reden === 'ontbreekt' ? tr`missing` : tr`better copy wanted`, '', r.gevonden ? tr`yes` : '']);
  }
  return [{ naam: tr`My sets`, rijen: bezit }, { naam: tr`Fair list`, rijen: zoek }];
}
