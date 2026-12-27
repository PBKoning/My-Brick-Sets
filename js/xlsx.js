// Kleine lezer en schrijver voor Excel-bestanden (.xlsx).
import { tr } from './taal.js';
import { zipSync, unzipSync, strToU8, strFromU8 } from './fflate.js';

const xml = u8 => new DOMParser().parseFromString(strFromU8(u8), 'application/xml');
const el = (d, n) => [...d.getElementsByTagNameNS('*', n)];
const kolom = ref => [...ref.replace(/\d+/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;
const tekstVan = d => el(d, 't').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join('');
const pad = (basis, doel) => {
  if (doel.startsWith('/')) return doel.slice(1);
  const d = basis.split('/').slice(0, -1);
  for (const p of doel.split('/')) p === '..' ? d.pop() : p !== '.' && d.push(p);
  return d.join('/');
};
function relaties(zip, bestand) {
  const i = bestand.lastIndexOf('/');
  const r = zip[`${bestand.slice(0, i)}/_rels/${bestand.slice(i + 1)}.rels`];
  return r ? Object.fromEntries(el(xml(r), 'Relationship').map(e => [e.getAttribute('Id'), e])) : {};
}
const RID = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

export function leesXlsx(buffer) {
  let zip;
  try { zip = unzipSync(new Uint8Array(buffer)); } catch { zip = {}; }
  if (!zip['xl/workbook.xml']) throw new Error(tr`This is not an Excel file (.xlsx).`);
  const wbRel = relaties(zip, 'xl/workbook.xml');
  const gedeeld = zip['xl/sharedStrings.xml'] ? el(xml(zip['xl/sharedStrings.xml']), 'si').map(tekstVan) : [];
  return el(xml(zip['xl/workbook.xml']), 'sheet').flatMap(s => {
    const rel = wbRel[s.getAttributeNS(RID, 'id') || s.getAttribute('r:id')];
    const bestand = rel && pad('xl/workbook.xml', rel.getAttribute('Target'));
    if (!zip[bestand]) return [];
    const doc = xml(zip[bestand]), rijen = [];
    for (const c of el(doc, 'c')) {
      const ref = c.getAttribute('r');
      if (!ref) continue;
      const type = c.getAttribute('t'), v = el(c, 'v')[0]?.textContent;
      let w = type === 'inlineStr' ? tekstVan(c) : type === 's' ? gedeeld[v] : v;
      if (w === undefined || w === '') continue;
      if (!type || type === 'n') w = Number(w);
      (rijen[parseInt(ref.replace(/\D/g, ''), 10) - 1] ??= [])[kolom(ref)] = w;
    }
    // Een cel met een koppeling krijgt het adres als waarde.
    const rels = relaties(zip, bestand);
    for (const h of el(doc, 'hyperlink')) {
      const doel = rels[h.getAttributeNS(RID, 'id')]?.getAttribute('Target');
      const ref = h.getAttribute('ref')?.split(':')[0];
      if (!doel || !ref) continue;
      const rij = rijen[parseInt(ref.replace(/\D/g, ''), 10) - 1], k = kolom(ref);
      const kop = rijen.find(Boolean)?.[k];
      if (rij && /link/i.test(kop || '')) rij[k] = doel;
    }
    return [{ naam: s.getAttribute('name'), rijen: Array.from(rijen, r => Array.from(r || [])) }];
  });
}

const esc = s => String(s).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const letter = i => (i >= 26 ? letter(Math.floor(i / 26) - 1) : '') + String.fromCharCode(65 + i % 26);

export function maakXlsx(bladen) {
  const kop = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const pk = 'http://schemas.openxmlformats.org/package/2006';
  const best = {
    '[Content_Types].xml': `${kop}<Types xmlns="${pk}/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${bladen.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`,
    '_rels/.rels': `${kop}<Relationships xmlns="${pk}/relationships"><Relationship Id="rId1" Type="${RID}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    'xl/workbook.xml': `${kop}<workbook xmlns="${ns}" xmlns:r="${RID}"><sheets>${bladen.map((b, i) => `<sheet name="${esc(b.naam)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`,
    'xl/_rels/workbook.xml.rels': `${kop}<Relationships xmlns="${pk}/relationships">${bladen.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${RID}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${bladen.length + 1}" Type="${RID}/styles" Target="styles.xml"/></Relationships>`,
    'xl/styles.xml': `${kop}<styleSheet xmlns="${ns}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>`,
  };
  bladen.forEach((b, i) => {
    const breedte = b.rijen[0].map((_, k) => Math.min(60, 2 + Math.max(...b.rijen.map(r => String(r[k] ?? '').length))));
    const rijen = b.rijen.map((r, y) => `<row r="${y + 1}">${r.map((w, x) => {
      if (w === null || w === undefined || w === '') return '';
      const ref = `r="${letter(x)}${y + 1}"${y ? '' : ' s="1"'}`;
      return typeof w === 'number' ? `<c ${ref}><v>${w}</v></c>` : `<c ${ref} t="inlineStr"><is><t xml:space="preserve">${esc(w)}</t></is></c>`;
    }).join('')}</row>`).join('');
    best[`xl/worksheets/sheet${i + 1}.xml`] = `${kop}<worksheet xmlns="${ns}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${breedte.map((w, k) => `<col min="${k + 1}" max="${k + 1}" width="${w}" customWidth="1"/>`).join('')}</cols><sheetData>${rijen}</sheetData><autoFilter ref="A1:${letter(b.rijen[0].length - 1)}${b.rijen.length}"/></worksheet>`;
  });
  return new Blob([zipSync(Object.fromEntries(Object.entries(best).map(([k, v]) => [k, strToU8(v)])))], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
}
