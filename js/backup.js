// Back-up: een zip met data.json en de eigen foto's.
import { zipSync, unzipSync, strToU8, strFromU8 } from './fflate.js';
import * as db from './db.js';
import { tr } from './taal.js';
import { nieuweSet } from './logica.js';
import { EIGEN } from './sync.js';

// Hoort bij dit apparaat en gaat niet mee in de back-up: de sleutels van Rebrickable en GitHub en de back-upmap.
const GEHEIM = ['sleutel', 'backupMap', 'apparaat', 'mapOp', 'mapLater', 'backupOp', 'gewijzigd', 'taal', 'beursStand', ...EIGEN];

export async function maakBackup() {
  const [sets, fotos, lijsten, catalogus, instellingen] = await Promise.all(db.TABELLEN.map(db.alles));
  const best = {};
  for (const f of fotos) best[`photos/${f.id}.jpg`] = [new Uint8Array(await f.blob.arrayBuffer()), { level: 0 }];
  best['data.json'] = strToU8(JSON.stringify({
    app: 'my-brick-sets', versie: 1, gemaakt: new Date().toISOString(),
    sets, lijsten, catalogus, instellingen: instellingen.filter(i => !GEHEIM.includes(i.sleutel)),
  }));
  return new Blob([zipSync(best)], { type: 'application/zip' });
}

// Schrijft een back-up in de gekozen map. Eén bestand per dag en per apparaat, zodat
// apparaten die de map delen (Syncthing) elkaar niet overschrijven. De laatste 10 blijven.
export async function schrijfInMap(map, apparaat, dag) {
  const blob = await maakBackup(), begin = `my-brick-sets-${apparaat}-`;
  const naam = `${begin}${dag}.zip`;
  const bestand = await map.getFileHandle(naam, { create: true });
  const w = await bestand.createWritable();
  try { await w.write(blob); await w.close(); } catch (e) { await w.abort?.().catch(() => {}); throw e; }
  if ((await bestand.getFile()).size !== blob.size) throw new Error(tr`The backup file was not written completely.`);
  const eigen = [];
  for await (const n of map.keys()) if (n.startsWith(begin) && /^\d{4}-\d\d-\d\d\.zip$/.test(n.slice(begin.length))) eigen.push(n);
  for (const n of eigen.sort().slice(0, -10)) await map.removeEntry(n).catch(() => {});
}

export function leesBackup(buffer) {
  let d, zip;
  try {
    zip = unzipSync(new Uint8Array(buffer));
    d = JSON.parse(strFromU8(zip['data.json']));
  } catch { throw new Error(tr`This is not a backup from this app, or the file is damaged.`); }
  if (d.app !== 'my-brick-sets' || !Array.isArray(d.sets)) throw new Error(tr`This is not a backup from this app.`);
  if (d.versie > 1) throw new Error(tr`This backup is from a newer version of the app. Update the app first.`);
  const fotos = Object.entries(zip).filter(([n]) => /^photos\/.+\.jpg$/.test(n))
    .map(([n, u8]) => ({ id: n.slice(7, -4), blob: new Blob([u8], { type: 'image/jpeg' }) }));
  return {
    gemaakt: d.gemaakt || new Date().toISOString(), fotos,
    sets: d.sets.map(s => nieuweSet({ ...s, mist: Array.isArray(s.mist) ? s.mist : [] })),
    lijsten: d.lijsten || [], catalogus: d.catalogus || [], instellingen: d.instellingen || [],
  };
}

export async function zetTerug(b) {
  const geheim = (await db.alles('instellingen')).filter(i => GEHEIM.includes(i.sleutel));
  await db.vervang({
    sets: b.sets, fotos: b.fotos, lijsten: b.lijsten, catalogus: b.catalogus,
    instellingen: [...b.instellingen.filter(i => !GEHEIM.includes(i.sleutel)), ...geheim],
  });
}
