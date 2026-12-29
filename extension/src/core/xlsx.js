/**
 * Minimal .xlsx writer and reader: zip plus XML. Pure (uses only web standards).
 * All text is written as inline strings, so nothing is ever evaluated as a formula.
 */

const enc = new TextEncoder();
const dec = new TextDecoder();
const MAX_CELL = 32767;
const MAX_UNZIPPED = 256 * 1024 * 1024;

// ---------- zip ----------

const CRC = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

export function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

async function pipe(bytes, transform, limit = MAX_UNZIPPED) {
  const reader = new Blob([bytes]).stream().pipeThrough(transform).getReader();
  const chunks = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > limit) { await reader.cancel(); throw new Error('File is too large to open.'); }
    chunks.push(value);
  }
  return concat(chunks, size);
}

function concat(chunks, size = chunks.reduce((n, c) => n + c.length, 0)) {
  const out = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) { out.set(c, at); at += c.length; }
  return out;
}

function header(fields) {
  const out = new Uint8Array(fields.reduce((n, f) => n + f[0], 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else view.setUint32(at, value, true);
    at += size;
  }
  return out;
}

/** @param {Array<{name:string, data:Uint8Array|string}>} files */
export async function zipFiles(files) {
  const local = [];
  const central = [];
  let offset = 0;
  const date = ((2026 - 1980) << 9) | (1 << 5) | 1; // fixed, so output is reproducible
  for (const file of files) {
    const name = enc.encode(file.name);
    const data = typeof file.data === 'string' ? enc.encode(file.data) : file.data;
    const packed = await pipe(data, new CompressionStream('deflate-raw'), Infinity);
    const common = [[2, 20], [2, 0x0800], [2, 8], [2, 0], [2, date], [4, crc32(data)],
      [4, packed.length], [4, data.length], [2, name.length], [2, 0]];
    const head = header([[4, 0x04034b50], ...common]);
    local.push(head, name, packed);
    central.push(header([[4, 0x02014b50], [2, 20], ...common, [2, 0], [2, 0], [2, 0], [4, 0], [4, offset]]), name);
    offset += head.length + name.length + packed.length;
  }
  const dir = concat(central);
  const end = header([[4, 0x06054b50], [2, 0], [2, 0], [2, files.length], [2, files.length],
    [4, dir.length], [4, offset], [2, 0]]);
  return concat([...local, dir, end]);
}

/** @returns {Promise<Map<string, Uint8Array>>} */
export async function unzipFiles(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const view = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let end = b.length - 22;
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) throw new Error('Not a zip file.');
  const count = view.getUint16(end + 10, true);
  let p = view.getUint32(end + 16, true);
  const out = new Map();
  let total = 0;
  for (let i = 0; i < count; i++) {
    if (view.getUint32(p, true) !== 0x02014b50) throw new Error('Damaged zip file.');
    const flags = view.getUint16(p + 8, true);
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const skip = view.getUint16(p + 30, true) + view.getUint16(p + 32, true);
    const at = view.getUint32(p + 42, true);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nameLen));
    p += 46 + nameLen + skip;
    if (flags & 1) throw new Error('Password-protected files cannot be read.');
    if (size === 0xffffffff || at === 0xffffffff) throw new Error('Zip64 files are not supported.');
    const start = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
    const packed = b.subarray(start, start + size);
    let data;
    if (method === 0) data = packed;
    else if (method === 8) data = await pipe(packed, new DecompressionStream('deflate-raw'), MAX_UNZIPPED - total);
    else throw new Error(`Unsupported zip method ${method}.`);
    total += data.length;
    out.set(name, data);
  }
  return out;
}

// ---------- writing ----------

/** Text safe for XML 1.0: drops characters XML cannot carry and escapes the rest. */
export function escapeXml(s) {
  return String(s)
    .replace(/[^\t\n\r\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/\r/g, '&#13;');
}

// Excel reads "_x000D_" inside a string as an escape; protect literal occurrences.
const cellText = (s) => escapeXml(String(s).slice(0, MAX_CELL).replace(/_(?=x[0-9A-Fa-f]{4}_)/g, '_x005F_'));

export function columnName(i) {
  let s = '';
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s;
  return s;
}

function cellXml(value, ref, style) {
  const s = style ? ` s="${style}"` : '';
  if (value === null || value === undefined || value === '') return '';
  if (typeof value === 'number' && Number.isFinite(value)) return `<c r="${ref}"${s}><v>${value}</v></c>`;
  if (typeof value === 'boolean') return `<c r="${ref}"${s} t="b"><v>${value ? 1 : 0}</v></c>`;
  return `<c r="${ref}"${s || ' s="2"'} t="inlineStr"><is><t xml:space="preserve">${cellText(value)}</t></is></c>`;
}

// East Asian wide characters take about two columns.
const textWidth = (s) => [...String(s ?? '')].reduce((n, c) => n + (c.codePointAt(0) >= 0x2e80 ? 2 : 1), 0);

function sheetXml({ header: head, rows, widths }) {
  const all = [head, ...rows];
  const ref = `A1:${columnName(head.length - 1)}${all.length}`;
  const cols = head.map((h, i) => {
    let w = widths?.[i];
    if (!w) {
      let longest = textWidth(h);
      for (let r = 0; r < Math.min(rows.length, 500); r++) longest = Math.max(longest, textWidth(rows[r][i]));
      w = Math.min(Math.max(longest + 3, 8), 60);
    }
    return `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`;
  }).join('');
  const data = all.map((row, r) =>
    `<row r="${r + 1}">${head.map((_, c) => cellXml(row[c], columnName(c) + (r + 1), r === 0 ? 1 : 0)).join('')}</row>`);
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><dimension ref="${ref}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A2" sqref="A2"/></sheetView></sheetViews><sheetFormatPr defaultRowHeight="15"/><cols>${cols}</cols><sheetData>${data.join('')}</sheetData><autoFilter ref="${ref}"/></worksheet>`;
}

const DOC = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
const NS = 'http://schemas.openxmlformats.org';
const STYLES = `${DOC}<styleSheet xmlns="${NS}/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="49" fontId="1" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1"/><xf numFmtId="49" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1" applyAlignment="1"><alignment vertical="top"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

/**
 * @param {Array<{name:string, header:string[], rows:any[][], widths?:number[]}>} sheets
 * @returns {Promise<Uint8Array>}
 */
export async function writeXlsx(sheets) {
  const names = [];
  for (const s of sheets) {
    const base = s.name.replace(/[[\]:*?/\\]/g, ' ').slice(0, 31) || 'Sheet';
    let name = base;
    for (let n = 2; names.some((x) => x.toLowerCase() === name.toLowerCase()); n++) name = `${base.slice(0, 28)} ${n}`;
    names.push(name);
  }
  const main = 'application/vnd.openxmlformats-officedocument.spreadsheetml';
  const rel = `${NS}/officeDocument/2006/relationships`;
  const each = (f) => sheets.map((s, i) => f(s, i + 1, i)).join('');
  const files = [
    { name: '[Content_Types].xml', data: `${DOC}<Types xmlns="${NS}/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${main}.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="${main}.styles+xml"/>${each((_, n) => `<Override PartName="/xl/worksheets/sheet${n}.xml" ContentType="${main}.worksheet+xml"/>`)}</Types>` },
    { name: '_rels/.rels', data: `${DOC}<Relationships xmlns="${NS}/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: 'xl/workbook.xml', data: `${DOC}<workbook xmlns="${NS}/spreadsheetml/2006/main" xmlns:r="${rel}"><sheets>${each((_, n, i) => `<sheet name="${escapeXml(names[i])}" sheetId="${n}" r:id="rId${n}"/>`)}</sheets><definedNames>${each((s, _, i) => `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">'${escapeXml(names[i].replace(/'/g, "''"))}'!$A$1:$${columnName(s.header.length - 1)}$${s.rows.length + 1}</definedName>`)}</definedNames></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `${DOC}<Relationships xmlns="${NS}/package/2006/relationships">${each((_, n) => `<Relationship Id="rId${n}" Type="${rel}/worksheet" Target="worksheets/sheet${n}.xml"/>`)}<Relationship Id="rId${sheets.length + 1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>` },
    { name: 'xl/styles.xml', data: STYLES },
    ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data: sheetXml(s) })),
  ];
  return zipFiles(files);
}

// ---------- reading ----------

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unescapeXml = (s) => s.replace(/&(#x[0-9a-fA-F]+|#\d+|\w+);/g, (m, e) => {
  if (e[0] !== '#') return ENTITIES[e] ?? m;
  const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
  return code <= 0x10ffff ? String.fromCodePoint(code) : m;
});
const unescapeOoxml = (s) => s.replace(/_x([0-9A-Fa-f]{4})_/g, (_, h) => String.fromCharCode(parseInt(h, 16)));

const TOKEN = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<[?!][^>]*>|<(\/?)([^\s/>]+)((?:\s+[^\s=/>]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)/g;

/** Calls open(name, attrs), close(name) and text(string). Namespace prefixes are removed from names. */
function walk(xml, { open, close, text }) {
  TOKEN.lastIndex = 0;
  let m;
  while ((m = TOKEN.exec(xml))) {
    const [, cdata, slash, tag, attrText, selfClosing, chars] = m;
    if (cdata !== undefined) text?.(cdata);
    else if (chars !== undefined) text?.(unescapeXml(chars));
    else if (tag) {
      const name = tag.slice(tag.indexOf(':') + 1);
      if (slash) close?.(name);
      else {
        const attrs = {};
        for (const a of attrText.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) attrs[a[1]] = unescapeXml(a[2] ?? a[3]);
        open?.(name, attrs);
        if (selfClosing) close?.(name);
      }
    }
  }
}

function sharedStrings(xml) {
  const out = [];
  let current = null;
  let inText = false;
  let phonetic = 0;
  walk(xml, {
    open(n) {
      if (n === 'si') current = '';
      else if (n === 'rPh') phonetic++; // furigana hints are not part of the value
      else if (n === 't') inText = !phonetic;
    },
    close(n) {
      if (n === 'si') out.push(unescapeOoxml(current));
      else if (n === 'rPh') phonetic--;
      else if (n === 't') inText = false;
    },
    text(s) { if (inText) current += s; },
  });
  return out;
}

const columnIndex = (ref) => [...ref.match(/^[A-Z]*/)[0]].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1;

function sheetRows(xml, shared) {
  const rows = [];
  let row = null;
  let cell = null;
  let take = false;
  let phonetic = 0;
  let next = 0;
  walk(xml, {
    open(n, a) {
      if (n === 'row') {
        const at = a.r ? Number(a.r) - 1 : rows.length;
        while (rows.length < at && rows.length < 1048576) rows.push([]);
        row = [];
        next = 0;
      } else if (n === 'c') {
        cell = { col: a.r ? columnIndex(a.r) : next, type: a.t ?? 'n', value: '' };
      } else if (n === 'rPh') phonetic++;
      else if (n === 'v' || n === 't') take = !!cell && !phonetic;
    },
    close(n) {
      if (n === 'row') { if (row) rows.push(row); row = null; }
      else if (n === 'rPh') phonetic--;
      else if (n === 'v' || n === 't') take = false;
      else if (n === 'c' && cell && row) {
        const { type, value } = cell;
        let v;
        if (type === 's') v = value === '' ? null : shared[Number(value)] ?? null;
        else if (type === 'inlineStr' || type === 'str') v = unescapeOoxml(value);
        else if (type === 'b') v = value === '1';
        else if (type === 'n') v = value === '' ? null : Number(value);
        else v = value;
        next = cell.col + 1;
        if (cell.col >= 0 && cell.col < 16384) {
          while (row.length < cell.col) row.push(null);
          row[cell.col] = v;
        }
        cell = null;
      }
    },
    text(s) { if (take) cell.value += s; },
  });
  return rows;
}

/**
 * @param {Uint8Array|ArrayBuffer} bytes
 * @returns {Promise<Array<{name:string, rows:any[][]}>>}
 */
export async function readXlsx(bytes) {
  const files = await unzipFiles(bytes);
  const read = (name) => (files.has(name) ? dec.decode(files.get(name)) : null);
  const workbook = read('xl/workbook.xml');
  if (!workbook) throw new Error('Not an .xlsx file.');
  const targets = {};
  walk(read('xl/_rels/workbook.xml.rels') ?? '', {
    open(n, a) { if (n === 'Relationship') targets[a.Id] = a.Target; },
  });
  const sheets = [];
  walk(workbook, { open(n, a) { if (n === 'sheet') sheets.push({ name: a.name, rid: a['r:id'] }); } });
  const shared = sharedStrings(read('xl/sharedStrings.xml') ?? '');
  return sheets.map((s, i) => {
    let path = targets[s.rid] ?? `worksheets/sheet${i + 1}.xml`;
    path = path.startsWith('/') ? path.slice(1) : `xl/${path}`;
    return { name: s.name, rows: sheetRows(read(path) ?? '', shared) };
  });
}
