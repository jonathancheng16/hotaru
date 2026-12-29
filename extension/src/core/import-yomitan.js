/**
 * Turns a Yomitan dictionary (.zip, term format 1 or 3) into the pack described in dictionary.js.
 * Pure: web standards only, nothing is stored here. Text is kept, pictures and styling are not.
 *
 * Definitions with the same headword and reading become one entry. Its number is made from those two,
 * and each definition's id from its text, so importing a newer version keeps the ids of unchanged text.
 */
import { PACK_FORMAT, IMPORTED_PREFIX, encodeRow, encodeSense, indexShardOf, toHiragana } from './dictionary.js';

const INDEX_TARGET = 220_000, BODY_TARGET = 200_000; // characters, before compression
const MAX_FILE = 400 * 1024 * 1024;
const KANA = /[\u3041-\u3096\u30a1-\u30fa]/;
const LATIN = /[A-Za-z]/;

const fail = (message) => { throw new Error(message); };

// ---------------------------------------------------------------- zip, read piece by piece

/** @returns {Promise<Map<string, {size:number, text():Promise<string>}>>} */
export async function openZip(blob) {
  const part = async (from, to) => new DataView(await blob.slice(from, to).arrayBuffer());
  const tailAt = Math.max(0, blob.size - 65_557);
  const tail = await part(tailAt, blob.size);
  let end = tail.byteLength - 22;
  while (end >= 0 && tail.getUint32(end, true) !== 0x06054b50) end--;
  if (end < 0) fail('This is not a .zip file, or it is damaged.');
  let count = tail.getUint16(end + 10, true), size = tail.getUint32(end + 12, true), start = tail.getUint32(end + 16, true);
  if (count === 0xffff || size === 0xffffffff || start === 0xffffffff) { // zip64: over 65,535 files or over 4 GB
    if (end < 20 || tail.getUint32(end - 20, true) !== 0x07064b50) fail('This .zip file is damaged.');
    const at = Number(tail.getBigUint64(end - 12, true));
    const big = await part(at, at + 56);
    if (big.byteLength < 56 || big.getUint32(0, true) !== 0x06064b50) fail('This .zip file is damaged.');
    count = Number(big.getBigUint64(32, true)); size = Number(big.getBigUint64(40, true)); start = Number(big.getBigUint64(48, true));
  }
  const table = await part(start, start + size);
  const decoder = new TextDecoder();
  const files = new Map();
  for (let i = 0, p = 0; i < count; i++) {
    if (p + 46 > table.byteLength || table.getUint32(p, true) !== 0x02014b50) fail('This .zip file is damaged.');
    const flags = table.getUint16(p + 8, true), method = table.getUint16(p + 10, true);
    let packed = table.getUint32(p + 20, true), full = table.getUint32(p + 24, true), at = table.getUint32(p + 42, true);
    const nameLength = table.getUint16(p + 28, true), extraLength = table.getUint16(p + 30, true);
    const name = decoder.decode(new Uint8Array(table.buffer, p + 46, nameLength));
    if (full === 0xffffffff || packed === 0xffffffff || at === 0xffffffff) { // the real numbers are in the zip64 extra field
      for (let x = p + 46 + nameLength, stop = x + extraLength; x + 4 <= stop; x += 4 + table.getUint16(x + 2, true)) {
        if (table.getUint16(x, true) !== 1) continue;
        let y = x + 4;
        const next = () => { const v = Number(table.getBigUint64(y, true)); y += 8; return v; };
        if (full === 0xffffffff) full = next();
        if (packed === 0xffffffff) packed = next();
        if (at === 0xffffffff) at = next();
        break;
      }
    }
    p += 46 + nameLength + extraLength + table.getUint16(p + 32, true);
    files.set(name, {
      size: full,
      async text() {
        if (flags & 1) fail('This .zip file has a password.');
        if (full > MAX_FILE) fail(`${name} is too large to read.`);
        if (method !== 0 && method !== 8) fail(`${name} is packed in a way that can’t be read.`);
        const head = await part(at, at + 30);
        if (head.byteLength < 30 || head.getUint32(0, true) !== 0x04034b50) fail('This .zip file is damaged.');
        const from = at + 30 + head.getUint16(26, true) + head.getUint16(28, true);
        const data = blob.slice(from, from + packed).stream();
        try {
          return await new Response(method ? data.pipeThrough(new DecompressionStream('deflate-raw')) : data).text();
        } catch { return fail(`${name} is damaged.`); }
      },
    });
  }
  return files;
}

// ---------------------------------------------------------------- text

const BLOCK = new Set(['div', 'li', 'ol', 'ul', 'p', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'details', 'summary']);
const SKIP = new Set(['rt', 'rp', 'img']);

const isLink = (n) => !!n && typeof n === 'object' && !Array.isArray(n) && (n.tag === 'a' || typeof n.href === 'string' || typeof n.data?.href === 'string');

const LIST = '→ '; // starts a line made of links
/**
 * Plain text of structured content. Furigana is dropped, blocks start on a new line.
 * Readings written as small text beside the word (data "wari") are dropped like furigana,
 * and a run of three or more links, such as a list of set phrases, gets "・" between them.
 */
function plain(node) {
  if (typeof node === 'string') return node;
  if (typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(plain).join('');
  if (!node || typeof node !== 'object' || SKIP.has(node.tag)) return '';
  if (node.tag === 'br') return '\n';
  if (node.data && typeof node.data === 'object' && 'wari' in node.data) return '';
  const kids = [node.content ?? []].flat();
  if (kids.length >= 3 && kids.every(isLink)) return `\n${LIST}${kids.map(plain).map((t) => t.trim()).filter(Boolean).join('・')}\n`;
  const inner = plain(node.content);
  if (BLOCK.has(node.tag)) return `\n${inner}\n`;
  return node.tag === 'td' || node.tag === 'th' ? `${inner} ` : inner;
}
const tidy = (text) => text.replace(/\r\n?/g, '\n').replace(/[ \t\u00a0]+/g, ' ').replace(/ ?\n[\s\u3000]*/g, '\n').trim();

/** One item of a definition list, as text. */
function itemText(item) {
  if (typeof item === 'string') return tidy(item);
  if (Array.isArray(item)) return typeof item[0] === 'string' ? `→ ${item[0]}` : ''; // points to the dictionary form
  if (item?.type === 'text') return tidy(String(item.text ?? ''));
  if (item?.type === 'structured-content') return tidy(plain(item.content));
  return '';
}

/** Ways dictionaries number their senses at the start of a line; n = 0 is the first. */
const MARKS = [
  (n) => String.fromCodePoint(0x2460 + n), // ①
  (n) => String.fromCodePoint(0x2776 + n), // ❶
  (n) => String.fromCodePoint(0x3280 + n), // ㊀
  (n) => `(${n + 1})`, (n) => `（${n + 1}）`, (n) => `（${String.fromCharCode(0xff11 + n)}）`, (n) => `[${n + 1}]`, (n) => `［${n + 1}］`,
  (n) => String(n + 1), (n) => String.fromCharCode(0xff11 + n), // 1 and １, as in 大辞泉
];
const NOT_SENSE = /^[\d０-９年月日時分秒歳回号代世紀%％.．,，:：/／~〜～-]/; // "2018年…" and "10" are not sense 1
const MAX_SENSES = 40;
const GROUP = /^\s*(?:[［\[(（]\s*[一二三四五六七八九十]+\s*[］\])）]|〘)/; // ［二］〘副〙 heads a new group of senses

/**
 * Splits "① … ② …" (or 1 … 2 …, (1) … (2) …) into definitions when each number starts a line.
 * Text before the first number becomes a note. Numbering may start again at 1 under a new heading
 * (［一］〘名〙 1 … 2 … ［二］〘副〙 1 …); the heading line then starts the first sense of its group.
 */
export function splitNumbered(text) {
  const lines = text.split('\n');
  for (const mark of MARKS) {
    const starts = (line, n) => { const m = mark(n); return line.startsWith(m) && !NOT_SENSE.test(line.slice(m.length)) ? m.length : 0; };
    const parts = [[]];
    let next = 0;
    for (const line of lines) {
      const cut = parts.length <= MAX_SENSES && (starts(line, next) || (next >= 2 && starts(line, 0)));
      if (!cut) { parts.at(-1).push(line); continue; }
      const again = !starts(line, next);
      const heading = [];
      if (again) while (parts.at(-1).length > 1 && GROUP.test(parts.at(-1).at(-1))) heading.unshift(parts.at(-1).pop());
      next = again ? 1 : next + 1;
      parts.push([[...heading, line.slice(cut).trim()].join(' ')]);
    }
    if (parts.length < 3) continue;
    const [before, ...rest] = parts;
    return rest.map((part, i) => ({ text: part.join('\n').trim(), note: i ? '' : before.filter((l) => !l.startsWith(LIST)).join(' ').trim() })).filter((s) => s.text);
  }
  return [{ text, note: '' }];
}

const bare = (s) => toHiragana(s.replace(/[‐・\-\s▽×△┊‧･]/g, ''));
/**
 * Many Japanese dictionaries start each text with their own heading line, "けねんざいりょう【懸念材料】",
 * sometimes after a short list of contents. The popup shows the headword already, so that line goes.
 */
export function dropHeadword(text, term, reading) {
  const lines = text.split('\n');
  const same = (x) => x && (x === bare(reading) || x === bare(term));
  for (let i = 0; i < Math.min(3, lines.length - 1); i++) {
    const m = /^([^【]*)(?:【([^】]*)】)?$/.exec(lines[i].trim());
    if (m && (same(bare(m[1])) || (m[2] && m[2].split(/[┊・,、]/).map(bare).some(same)))) { lines.splice(i, 1); return lines.join('\n').trim(); }
  }
  return text;
}

/** A headword can hold several spellings ("ゾンビゲー,ゾンビゲーム") or its reading ("チャラい【ちゃらい】"). */
export function headwords(term, reading) {
  const out = [];
  for (let part of term.split(/[,，]/)) {
    part = part.trim();
    let read = reading;
    const m = /^(.+?)【([^】]+)】\s*$/.exec(part);
    if (m) { part = m[1].trim(); if (!read && /^[\u3041-\u309f\u30a0-\u30ffー]+$/.test(m[2])) read = m[2]; }
    if (part && !out.some((o) => o.term === part)) out.push({ term: part, reading: read || part });
  }
  return out;
}

// ---------------------------------------------------------------- ids

/** 64 bits as two numbers. It only has to spread well and never change. */
function hash(text) {
  let a = 0x811c9dc5, b = 0x9e3779b9;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x85ebca6b); b ^= b >>> 13;
  }
  a = Math.imul(a ^ (a >>> 16), 0xc2b2ae35); b = Math.imul(b ^ (b >>> 15), 0x27d4eb2f);
  return [(a ^ (a >>> 13)) >>> 0, (b ^ (b >>> 16)) >>> 0];
}
const hex = (n) => n.toString(16).padStart(8, '0');
const entryNumber = (term, reading) => { const [a, b] = hash(`${term}\t${reading}`); return a * 0x10000 + (b & 0xffff); };
const senseHash = (gloss, pos) => { const [a, b] = hash([...gloss, '', ...pos].join('\x1f').normalize('NFKC').replace(/\s+/g, ' ').toLowerCase()); return hex(a) + hex(b).slice(0, 2); };
/** The version in "Name [2026-11-23]" is left out, so a newer file replaces the older one. */
export const dictionaryId = (title) => { const [a, b] = hash(title.replace(/\s*[[(][^\])]*\d{4}[^\])]*[\])]\s*$/, '').trim()); return IMPORTED_PREFIX + hex(a) + hex(b).slice(0, 4); };

// ---------------------------------------------------------------- rows

const RULES = [[/^v5/, 'v5'], [/^v1/, 'v1'], [/^v[skz]$/, null], [/^adj-i$/, null]];
function rulesOf(text) {
  const out = new Set();
  for (const r of String(text ?? '').split(' ')) for (const [pattern, name] of RULES) if (pattern.test(r)) out.add(name ?? r);
  return [...out];
}
const UNUSABLE = /[\t\n\r|\x1e]/;

/** Reads the files of one zip into entries. */
async function readEntries(files, prefix, info, onProgress) {
  const numbered = (kind) => [...files.keys()].filter((n) => n.startsWith(prefix) && new RegExp(`^${kind}_\\d+\\.json$`).test(n.slice(prefix.length)));
  const banks = numbered('term_bank');
  if (!banks.length) {
    if (numbered('term_meta_bank').length) fail('This is a frequency list, not a dictionary. Add it under Frequency lists, below. (Pitch accent lists can’t be added yet.)');
    if (numbered('kanji_bank').length) fail('This dictionary only describes single kanji. Those can’t be added yet.');
    fail('No words were found in this file.');
  }
  const json = async (name) => {
    const text = await files.get(name).text();
    let list;
    try { list = JSON.parse(text); } catch { fail(`${name} is damaged.`); }
    return Array.isArray(list) ? list : fail(`${name} is damaged.`);
  };
  const speech = new Set();
  for (const name of numbered('tag_bank')) for (const [tag, category] of await json(name)) if (category === 'partOfSpeech') speech.add(tag);

  const old = Number(info.format ?? info.version) === 1;
  const entries = new Map();
  let rows = 0, kana = 0, japanese = 0, latin = 0, skipped = 0;
  const total = banks.reduce((n, b) => n + files.get(b).size, 0) || 1;
  let done = 0;
  for (const bank of banks) {
    for (const row of await json(bank)) {
      if (!Array.isArray(row) || typeof row[0] !== 'string') { skipped++; continue; }
      const given = typeof row[1] === 'string' ? row[1].normalize('NFC').trim() : '';
      const raw = row[0].normalize('NFC').trim() || given; // a few dictionaries leave the headword empty for kana words
      const list = old ? row.slice(5) : [row[5]].flat();
      const texts = (Array.isArray(list) ? list : []).map(itemText).filter(Boolean);
      const words = raw.includes(',') || raw.includes('，') || raw.includes('【') ? headwords(raw, given) : [{ term: raw, reading: given || raw }];
      const usable = words.filter((w) => !UNUSABLE.test(w.term) && !UNUSABLE.test(w.reading));
      if (!raw || !texts.length || !usable.length) { skipped++; continue; }
      rows++;
      if (usable.some((w) => KANA.test(w.reading) || KANA.test(w.term))) kana++;
      if (texts.some((t) => KANA.test(t))) japanese++;
      if (texts.some((t) => LATIN.test(t))) latin++;
      const tags = String(row[2] ?? '').split(' ').map((t) => t.replace(/[\t\n\r|\x1e]/g, '')).filter((t) => t && !/^\d+$/.test(t));
      const pos = tags.filter((t) => speech.has(t)), misc = tags.filter((t) => !speech.has(t));
      const score = Number(row[4]) || 0;
      for (const { term, reading } of usable) {
        const key = `${term}\t${reading}`;
        let entry = entries.get(key);
        if (!entry) entries.set(key, (entry = { term, reading, seq: entryNumber(term, reading), rules: new Set(), groups: [] }));
        for (const r of rulesOf(row[3])) entry.rules.add(r);
        const own = texts.map((t) => dropHeadword(t, term, reading)).filter(Boolean);
        const glosses = own.length === 1 ? splitNumbered(own[0]).map((x) => [[x.text], x.note ? [x.note] : []]) : [[own, []]];
        entry.groups.push({ score, senses: glosses.map(([gloss, notes]) => ({ hash: senseHash(gloss, pos), pos, gloss, misc, notes, examples: [], refs: [] })) });
      }
    }
    done += files.get(bank).size;
    onProgress?.({ step: 'read', part: done / total });
  }
  return { entries, rows, skipped, kanaShare: kana / (rows || 1), japaneseShare: japanese / (rows || 1), latinShare: latin / (rows || 1) };
}

// ---------------------------------------------------------------- pack

const gzip = async (text) => new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());

/** Same layout as tools/build-dictionaries.mjs writes for the built-in dictionaries. */
async function writePack(entries, put, onProgress) {
  const list = [...entries.values()].map((e) => {
    const seen = new Set();
    const senses = e.groups.sort((a, b) => b.score - a.score).flatMap((g) => g.senses).filter((s) => !seen.has(s.hash) && seen.add(s.hash));
    return { ...e, senses, sort: toHiragana(e.reading), score: Math.max(-100, Math.min(100, Math.round(e.groups[0].score))) };
  });
  list.sort((a, b) => (a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : a.seq - b.seq));

  let chunk = [], size = 0, bodies = 0, senses = 0;
  const flush = async () => { if (chunk.length) { await put(`b/${bodies}.gz`, await gzip(`{${chunk.join(',')}}`)); bodies++; chunk = []; size = 0; } };
  const keys = new Map();
  const add = (key, row) => { const rows = keys.get(key); if (!rows) keys.set(key, [row]); else if (!rows.includes(row)) rows.push(row); };
  for (const [i, e] of list.entries()) {
    const json = `"${e.seq}":${JSON.stringify({ s: e.senses.map(encodeSense) })}`;
    if (size && size + json.length > BODY_TARGET) { await flush(); onProgress?.({ step: 'save', part: (i / list.length) * 0.7 }); }
    chunk.push(json); size += json.length; senses += e.senses.length;
    const row = { term: e.term, reading: e.reading, seq: e.seq, score: e.score, level: 0, rules: [...e.rules], pos: [...new Set(e.senses.flatMap((s) => s.pos))], flags: '', shard: bodies, senses: e.senses.length };
    add(e.term, row);
    add(e.sort, row);
  }
  await flush();

  const lines = [], load = {};
  for (const [key, rows] of keys) {
    rows.sort((a, b) => b.score - a.score || b.senses - a.senses || a.seq - b.seq);
    const line = `${key}\t${rows.map((r) => encodeRow(key, r)).join('\x1e')}\n`;
    lines.push([key, line]);
    const first = toHiragana(String.fromCodePoint(key.codePointAt(0)));
    load[first] = (load[first] ?? 0) + line.length;
  }
  const table = { small: 1, split: {} };
  let small = 0;
  for (const [c, n] of Object.entries(load)) if (n > INDEX_TARGET / 2) table.split[c] = n > INDEX_TARGET ? Math.ceil(n / INDEX_TARGET) : 0; else small += n;
  table.small = Math.max(1, Math.ceil(small / (INDEX_TARGET / 2)));
  const shards = new Map();
  for (const [key, line] of lines) {
    const name = indexShardOf(table, key);
    if (!shards.has(name)) shards.set(name, []);
    shards.get(name).push(line);
  }
  let at = 0;
  for (const [name, part] of shards) {
    await put(`i/${name}.gz`, await gzip(part.join('')));
    onProgress?.({ step: 'save', part: 0.7 + (0.3 * ++at) / shards.size });
  }
  return { entries: list.length, rows: list.length, senses, keys: keys.size, aliases: 0, index: { ...table, shards: [...shards.keys()] }, bodies };
}

const string = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');

/** Reads only the title page, to know the id before the work starts. */
export async function readInfo(files) {
  const name = [...files.keys()].filter((n) => /(^|\/)index\.json$/.test(n)).sort((a, b) => a.length - b.length)[0];
  if (!name) fail([...files.keys()].some((n) => /\.(mdx|mdd|ifo)$/i.test(n)) ? 'This is not a Yomitan dictionary. MDict and StarDict files can’t be added yet.' : 'This is not a Yomitan dictionary: it has no index.json.');
  let info;
  try { info = JSON.parse(await files.get(name).text()); } catch { fail('index.json is damaged.'); }
  const title = string(info?.title, 200);
  if (!title) fail('This dictionary has no title.');
  const format = Number(info.format ?? info.version);
  if (format !== 1 && format !== 3) fail(`This dictionary uses format ${info.format ?? info.version}, which can’t be read.`);
  const from = string(info.sourceLanguage, 20);
  if (from && !/^(ja|jpn)\b/i.test(from)) fail('This dictionary is not for Japanese words. Other languages can’t be added yet.');
  return { info, title, prefix: name.slice(0, -'index.json'.length) };
}

/**
 * @param {Blob} blob the .zip
 * @param {{put:(path:string, bytes:Uint8Array)=>Promise<void>, builtIn?:string[], onProgress?:(p:{step:'read'|'save', part:number})=>void}} options
 *   `builtIn`: titles that ship with the extension and can't be added again
 * @returns {Promise<object>} the manifest; the caller stores it last, so that a broken import is never used
 */
export async function importYomitan(blob, { put, builtIn = [], onProgress }) {
  const files = await openZip(blob);
  const { info, title, prefix } = await readInfo(files);
  const id = dictionaryId(title);
  if (builtIn.some((t) => dictionaryId(t) === id)) fail(`${title} is already built in.`);
  const read = await readEntries(files, prefix, info, onProgress);
  if (!read.entries.size) fail('No words were found in this file.');
  if (read.kanaShare < 0.1) fail('This doesn’t look like a dictionary for Japanese words. Other languages can’t be added yet.');
  const target = string(info.targetLanguage, 20).toLowerCase();
  const language = target || (read.japaneseShare > 0.5 && read.latinShare < 0.8 ? 'ja' : read.latinShare > 0.5 ? 'en' : '');
  const pack = await writePack(read.entries, put, onProgress);
  return {
    format: PACK_FORMAT, id, title, revision: string(info.revision, 100), attribution: string([info.author, info.attribution].filter((s) => typeof s === 'string').join('\n'), 5000),
    language, monolingual: language === 'ja', wordLanguage: 'ja', imported: true, labels: {}, skipped: read.skipped, ...pack,
  };
}
