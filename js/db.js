// Lokale opslag in IndexedDB.
const NAAM = 'my-brick-sets', VERSIE = 1;
export const TABELLEN = ['sets', 'fotos', 'lijsten', 'catalogus', 'instellingen'];
let verbinding;

function open() {
  verbinding ??= new Promise((ok, fout) => {
    const v = indexedDB.open(NAAM, VERSIE);
    v.onupgradeneeded = () => {
      const db = v.result;
      db.createObjectStore('sets', { keyPath: 'id' });
      db.createObjectStore('fotos', { keyPath: 'id' });
      db.createObjectStore('lijsten', { keyPath: 'num' });
      db.createObjectStore('catalogus', { keyPath: 'num' });
      db.createObjectStore('instellingen', { keyPath: 'sleutel' });
    };
    v.onsuccess = () => {
      v.result.onversionchange = () => { v.result.close(); verbinding = null; };
      ok(v.result);
    };
    v.onerror = () => { verbinding = null; fout(v.error); };
  });
  return verbinding;
}

// Voert werk uit in één transactie: alles lukt, of niets wordt gewijzigd.
export async function transactie(tabellen, modus, werk) {
  const db = await open();
  return new Promise((ok, fout) => {
    const t = db.transaction(tabellen, modus);
    let uit;
    t.oncomplete = () => ok(uit?.result ?? uit);
    t.onabort = t.onerror = () => fout(t.error || new Error('Saving was interrupted'));
    uit = werk(t);
  });
}

export const alles = tabel => transactie([tabel], 'readonly', t => t.objectStore(tabel).getAll());
export const sleutels = tabel => transactie([tabel], 'readonly', t => t.objectStore(tabel).getAllKeys());
export const haal = (tabel, sleutel) => transactie([tabel], 'readonly', t => t.objectStore(tabel).get(sleutel));
export const bewaar = (tabel, ...rijen) => transactie([tabel], 'readwrite', t => { for (const r of rijen) t.objectStore(tabel).put(r); });
export const wis = (tabel, ...sleutels) => transactie([tabel], 'readwrite', t => { for (const s of sleutels) t.objectStore(tabel).delete(s); });
export const vervang = inhoud => transactie(Object.keys(inhoud), 'readwrite', t => {
  for (const [tabel, rijen] of Object.entries(inhoud)) {
    const o = t.objectStore(tabel);
    o.clear();
    for (const r of rijen) o.put(r);
  }
});
