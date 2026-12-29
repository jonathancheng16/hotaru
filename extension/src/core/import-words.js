/**
 * Read known words out of whatever people keep them in: Anki fields, spreadsheets, notes, chats.
 * Pure. Only finds the words as written; the dictionary decides later which word each one is.
 *
 * @typedef {{term:string, reading?:string, as?:'known'|'tracking'}} Item
 */
import { toHiragana } from './word-key.js';
import { isOwnExport } from './import-own.js';
import { HAS_CARD } from './import-word-sheet.js';

const JA = /[\u3005-\u3007\u3041-\u3096\u309d-\u309f\u30a1-\u30fa\u30fc-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/;
const KANA = /^[\u3041-\u309f\u30a1-\u30ffー・]+$/;
const LEAD_KANA = /^[\u3041-\u309f\u30a1-\u30ffー]+/;
const MAX_WORD = 24; // longer than this is a sentence
const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', apos: '\'' };

export const hasJapanese = (text) => JA.test(text);

// ---------------------------------------------------------------- one cell or field

/** HTML of an Anki field as plain lines. Ruby becomes 漢字[かんじ]. */
export function plainText(html) {
  return String(html ?? '')
    .replace(/<(style|script)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<rp\b[^>]*>[\s\S]*?<\/rp>/gi, '').replace(/<rt\b[^>]*>([\s\S]*?)<\/rt>/gi, '[$1]').replace(/<ruby\b[^>]*>/gi, ' ')
    .replace(/<br\s*\/?>|<\/?(?:p|div|li|tr|h\d)\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, '')
    .replace(/&#(x[\da-f]+|\d+);/gi, (m, n) => { const c = n[0].toLowerCase() === 'x' ? parseInt(n.slice(1), 16) : Number(n); return c > 0 && c < 0x110000 ? String.fromCodePoint(c) : ''; })
    .replace(/&([a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m)
    .replace(/\[(?:sound|anki):[^\]]*\]/gi, '').replace(/\{\{c\d+::([\s\S]*?)(?:::[\s\S]*?)?\}\}/g, '$1')
    .replace(/[\u200b-\u200f\ufeff]/g, '');
}

/** Kana only, in hiragana, without pitch marks and separators; '' when it is something else. */
export function cleanReading(value) {
  const text = plainText(value).normalize('NFKC').split(/[\n,、;/]/).map((s) => s.trim()).find(Boolean) ?? '';
  if (/\[[^\]]*\]/.test(text)) return readRuby(text).reading;
  const bare = text.replace(/[\s\d.\-‐·・ꜛꜜ↑↓↗↘'’`´\\＼¯\u0300-\u0304()[\]]/g, '');
  return KANA.test(bare) ? toHiragana(bare) : '';
}

/** `手分[てわ]け` -> 手分け, てわけ. What some apps put behind a comma or semicolon is left out. */
function readRuby(text) {
  let term = '';
  let reading = '';
  let sure = true;
  for (const [, base, note] of text.replace(/\s+/g, '').matchAll(/([^[\]]+)(?:\[([^\]]*)\])?/g)) {
    term += base;
    const kana = toHiragana((note ?? '').split(/[;,]/)[0]);
    if (!KANA.test(kana)) { reading += base; if (!KANA.test(base)) sure = false; continue; }
    // Kana before the bracketed kanji belongs to itself: お茶[ちゃ].
    const lead = LEAD_KANA.exec(base)?.[0] ?? '';
    reading += (lead && lead !== base && !kana.startsWith(toHiragana(lead)) ? lead : '') + kana;
  }
  return { term, reading: sure ? toHiragana(reading) : '' };
}

/**
 * The word in a field or cell, and its reading if that is there too.
 * @returns {Item|null} null when there is no Japanese word in it
 */
export function cleanWord(value) {
  const line = plainText(value).normalize('NFKC').split('\n').map((s) => s.trim()).find(hasJapanese);
  if (!line) return null;
  let text = line.replace(/^(?:[-*•・●○■□>]|\d{1,5}(?:[.)、:]|(?=\s)))\s*/, '');
  let reading = '';
  const beside = (inside) => { const r = cleanReading(inside); if (r && !reading && !/^(?:な|の|に|と|する|をする|だ)$/.test(r)) reading = r; return ' '; };
  text = text.replace(/[【〔〖]([^】〕〗]*)[】〕〗]/g, (m, x) => beside(x)).replace(/[(（]([^)）]*)[)）]/g, (m, x) => beside(x));
  if (/\[[^\]]*\]/.test(text)) {
    const ruby = readRuby(text.split(/[,、;/|=](?![^[]*\])/).find(hasJapanese) ?? '');
    text = ruby.term;
    reading ||= ruby.reading;
  }
  // "食べる - to eat", "食べる たべる to eat", "食べる、喰べる": the first part is the word.
  const parts = text.split(/[\s,、;:/|=→]+|(?:^|\s)[-–—](?:\s|$)/).filter(hasJapanese);
  if (!parts.length) return null;
  if (!reading && parts[1] && KANA.test(parts[1]) && !KANA.test(parts[0])) reading = toHiragana(parts[1]);
  if (/[。！？!?]/.test(parts[0])) return null; // a sentence
  const term = parts[0].replace(/^[\s~〜～…「『"'“‘*+-]+|[\s~〜～…」』"'”’*。.!?！？+-]+$/g, '').replace(/[a-z\d]+$/i, '');
  if (!hasJapanese(term) || [...term].length > MAX_WORD) return null;
  return reading ? { term, reading } : { term };
}

/** Each word once. Known in one place and learning in another counts as known. */
export function mergeItems(items) {
  const out = new Map();
  for (const item of items) {
    const key = `${item.term}\t${item.reading ?? ''}`;
    const old = out.get(key);
    if (!old) out.set(key, item);
    else if (item.as === 'known' && old.as !== 'known') out.set(key, { ...old, as: 'known' });
  }
  return [...out.values()];
}

// ---------------------------------------------------------------- which column or field

const WORD_NAME = /^(?:.*\b(?:word|vocab\w*|expression|term|headword|target|kanji|lemma|japanese)\b.*|front|.*(?:単語|言葉|ことば|語彙|見出し|表記|表現|漢字|日本語).*)$/i;
const READING_NAME = /reading|kana|furigana|hiragana|pronunciation|よみ|読み|ふりがな|かな|仮名/i;
const NOT_WORD_NAME = /sentence|example|context|audio|sound|image|picture|meaning|definition|english|gloss|note|文|例|意味|訳|音声|画像/i;
const STATUS_NAME = /^(?:.*\b(?:status|state|known|mastery|learned|learnt|progress)\b.*|.*(?:状態|既知|習得|暗記|ステータス|進捗).*)$/i;

/** What a set of values looks like: shares of words, of kana, and their usual length. */
function look(values) {
  const full = values.map((v) => plainText(v).trim()).filter(Boolean);
  if (!full.length) return { word: 0, kana: 0, kanji: 0, filled: 0 };
  const words = full.map(cleanWord);
  const short = full.map((v, i) => (words[i] && [...words[i].term].length <= 10 && !/[。！？]/.test(v) && [...v.replace(/\[[^\]]*\]|[\s\x21-\x7e]/g, '')].length <= 14 ? 1 : 0));
  return {
    word: short.reduce((a, b) => a + b, 0) / full.length,
    kana: full.filter((v) => cleanReading(v)).length / full.length,
    kanji: words.filter((w) => w && !KANA.test(w.term)).length / full.length,
    filled: full.length / values.length,
  };
}

/**
 * Best guess for the word and reading columns.
 * @param {Array<{name:string, values:any[]}>} columns
 * @returns {{word:number, reading:number}} positions, -1 for none
 */
export function guessColumns(columns) {
  const seen = columns.map((c) => ({ ...look(c.values), name: String(c.name ?? '').trim() }));
  const best = (score) => seen.reduce((top, s, i) => { const v = score(s, i); return v > (top?.v ?? 0) ? { i, v } : top; }, null)?.i ?? -1;
  const word = best((s) => (s.word < 0.5 ? 0
    : s.word + s.kanji * 0.6 + s.filled * 0.3 + (READING_NAME.test(s.name) ? -1 : NOT_WORD_NAME.test(s.name) ? -0.8 : WORD_NAME.test(s.name) ? 1 : 0)));
  const reading = best((s, i) => (i === word || s.kana < 0.5 ? 0 : READING_NAME.test(s.name) ? 2 : s.kana > 0.9 && s.filled > 0.5 && !NOT_WORD_NAME.test(s.name) && !WORD_NAME.test(s.name) ? 0.5 : 0));
  return { word, reading };
}

// ---------------------------------------------------------------- status values

const KNOWN = /^(?:known?|i know|knew|mature|mastered|learn(?:ed|t)|done|complete[d]?|easy|yes|y|true|1|100%?|o|x|✓|✔|☑|✅|○|◯|◎|〇|既知|既習|習得(?:済み?)?|覚えた|暗記済み?|知ってる|知っている|わかる|分かる|完了|済み?|はい)$/i;
const LEARNING = /^(?:learning|in progress|studying|tracking|tracked|young|review(?:ing)?|relearning|familiar|seen|hard|maybe|partial(?:ly)?|△|▲|学習中|勉強中|復習中?|途中|うろ覚え|曖昧|あいまい|見たことがある)$/i;
const SKIP = /^(?:unknown|new|not known|unlearned|no|n|false|0%?|ignored?|skip(?:ped)?|suspended|todo|×|✗|✘|❌|-|未知|未習(?:得)?|未学習|知らない|わからない|分からない|無視|新規|いいえ)$/i;

/** @returns {'known'|'tracking'|'skip'|null} null when the value means nothing to us */
export function mapStatus(value) {
  const v = String(value ?? '').trim().replace(/\s+/g, ' ');
  if (SKIP.test(v)) return 'skip';
  if (KNOWN.test(v)) return 'known';
  return LEARNING.test(v) ? 'tracking' : null;
}

const MAX_STATUSES = 12;
/** Position of a column that says how well each word is known, or -1. */
export function guessStatus(columns, taken = []) {
  return columns.findIndex((c, i) => {
    if (taken.includes(i)) return false;
    const values = c.values.map((v) => String(v ?? '').trim()).filter(Boolean);
    const kinds = new Set(values);
    if (!kinds.size || kinds.size > MAX_STATUSES) return false;
    const share = values.filter(mapStatus).length / values.length;
    if (STATUS_NAME.test(String(c.name ?? '').trim())) return share >= 0.5;
    // Without a telling name, numbers and single letters are too easily something else.
    return kinds.size > 1 && share === 1 && [...kinds].every((k) => k.length > 1 && !/^\d/.test(k));
  });
}

/** Different values in a status column with what each will mean. Unclear ones count as learning. */
export function statusValues(values) {
  const count = new Map();
  for (const v of values) { const k = String(v ?? '').trim(); count.set(k, (count.get(k) ?? 0) + 1); }
  return [...count].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([value, n]) => ({ value, n, as: value ? mapStatus(value) ?? 'tracking' : 'skip', sure: Boolean(value && mapStatus(value)) }));
}

// ---------------------------------------------------------------- files

/** Text of a file, whatever encoding Excel or an old program gave it. */
export function decodeText(bytes) {
  const [a, b] = bytes;
  if (a === 0xff && b === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (a === 0xfe && b === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  try { return new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { return new TextDecoder('shift_jis').decode(bytes); }
}

function splitRows(text, mark) {
  const rows = [];
  let row = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') { cell += '"'; i++; } else quoted = false;
    } else if (c === '"' && !cell) quoted = true;
    else if (c === mark) { row.push(cell); cell = ''; } else if (c === '\n') { row.push(cell); rows.push(row); row = []; cell = ''; } else cell += c;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

/** Rows of a CSV, TSV or Anki text export. Null when the text has no columns. */
export function parseTable(text) {
  const body = text.replace(/\r\n?/g, '\n').replace(/^(?:#[a-z ]+:.*\n)+/i, ''); // Anki's own header lines
  for (const mark of ['\t', ',', ';']) {
    if (!body.includes(mark)) continue;
    const rows = splitRows(body, mark).filter((r) => r.some((c) => c.trim()));
    if (rows.length > 1 && rows.filter((r) => r.length > 1).length / rows.length >= 0.8) return rows;
  }
  return null;
}

/** Files that already say everything: 'own' (made here), 'sheet' (import-word-sheet.js) or null. */
export function knownExport(sheets) {
  const heads = sheets.map((s) => (s.rows[0] ?? []).map((c) => String(c ?? '').trim()));
  if (isOwnExport(sheets) || heads.some((h) => h.includes('Word ID') && h.includes('Word'))) return 'own';
  return heads.some((h) => h.some((c) => HAS_CARD.test(c)) && h.includes('Tracked')) ? 'sheet' : null;
}

/**
 * Columns of a sheet, with a guess for each role.
 * @param {any[][]} rows
 * @returns {{columns:Array<{name:string, values:any[]}>, header:boolean, word:number, reading:number, status:number, rows:number}}
 */
export function readSheet(rows) {
  const width = rows.reduce((n, r) => Math.max(n, r.length), 0);
  const first = Array.from({ length: width }, (_, i) => String(rows[0]?.[i] ?? '').trim());
  const named = first.filter((c) => c && c.length <= 30 && (WORD_NAME.test(c) || READING_NAME.test(c) || STATUS_NAME.test(c) || NOT_WORD_NAME.test(c))).length;
  // One hit can be a word such as 言葉 in the list itself.
  const below = rows.slice(1, 60);
  const header = rows.length > 1 && (named >= 2 || (named === 1 && (width === 1 ? !hasJapanese(first[0]) : true) && first.filter(Boolean).every((c) => c.length <= 30))
    || (!first.some(hasJapanese) && below.some((r) => r.some((c) => hasJapanese(String(c ?? ''))))));
  const data = header ? rows.slice(1) : rows;
  const columns = Array.from({ length: width }, (_, i) => ({ name: header ? first[i] : '', values: data.map((r) => r[i] ?? '') }));
  const step = Math.max(1, Math.floor(data.length / 200));
  const sample = columns.map((c) => ({ name: c.name, values: c.values.filter((_, i) => i % step === 0) }));
  const { word, reading } = guessColumns(sample);
  return { columns, header, word, reading, status: guessStatus(columns, [word, reading]), rows: data.length };
}

/**
 * Words of a sheet.
 * @param {ReturnType<typeof readSheet>} sheet
 * @param {{word:number, reading?:number, status?:number, map?:Object<string,string>, as?:'known'|'tracking'}} pick `map`: status value -> known, tracking or skip; `as`: for every word when there is no status column
 * @returns {{items:Item[], empty:number, skipped:number}} empty = rows without a Japanese word
 */
export function sheetItems(sheet, { word, reading = -1, status = -1, map = {}, as: every = 'known' }) {
  const items = [];
  let empty = 0;
  let skipped = 0;
  for (let i = 0; i < sheet.rows; i++) {
    const item = cleanWord(sheet.columns[word]?.values[i]);
    if (!item) { empty++; continue; }
    const as = status < 0 ? every : map[String(sheet.columns[status].values[i] ?? '').trim()] ?? 'skip';
    if (as === 'skip') { skipped++; continue; }
    const kana = reading < 0 ? '' : cleanReading(sheet.columns[reading].values[i]);
    items.push({ ...item, ...(kana && { reading: kana }), as });
  }
  return { items: mergeItems(items), empty, skipped };
}

// ---------------------------------------------------------------- pasted text

const TIME = String.raw`\d{1,2}[:：]\d{2}(?:[:：]\d{2})?(?:\s*[ap]\.?m\.?)?`;
const DATE = String.raw`(?:\d{2,4}[/.\-年]\d{1,2}[/.\-月]\d{1,4}日?|\d{1,2}[/.月]\d{1,2}日?)`;
const STAMP = new RegExp(String.raw`^\s*[[(（]?\s*(?:${DATE}[\s,、T]*(?:\([^)]*\)|（[^）]*）)?\s*)?(?:(?:午前|午後)\s*)?${TIME}\s*[\])）]?\s*[-–—]?\s*`, 'i');
const URL = /\b(?:https?:\/\/|www\.)[^\s\u3000-\u9fff]+/gi;
const SPEAKER = /^\s*([^\s:：「」。、！？!?][^:：「」。、！？!?\t]{0,24}?)\s*[:：]\s*(?=\S)/;

/** Pasted text without times, links and the names of who is speaking. */
export function stripChat(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').replace(URL, ' ').split('\n');
  const speakers = new Map();
  const parsed = lines.map((raw) => {
    const stamped = STAMP.test(raw);
    let line = raw.replace(STAMP, '');
    // LINE writes "12:30<tab>name<tab>message".
    if (stamped && /^[^\t]{1,30}\t/.test(line)) line = line.replace(/^[^\t]*\t/, '');
    const name = SPEAKER.exec(line)?.[1];
    if (name) speakers.set(name, (speakers.get(name) ?? 0) + (stamped ? 2 : 1));
    return { line, stamped, name };
  });
  return parsed.map(({ line, stamped, name }) => {
    if (name && speakers.get(name) >= 2) return line.replace(SPEAKER, '');
    // Discord and Slack put "name — 今日 12:30" on a line of its own.
    if (new RegExp(`[-–—\\s]\\s*(?:(?:今日|昨日|本日|today|yesterday)\\D{0,6}|${DATE}\\s*)?(?:午前|午後)?\\s*${TIME}\\s*$`, 'i').test(line)) return '';
    if (!stamped && new RegExp(`^\\s*${DATE}(?:\\s*[(（][^)）]*[)）])?\\s*$`).test(line)) return '';
    return line;
  }).map((l) => l.replace(/@[\w.]+|:[a-z_\d]+:|\[(?:スタンプ|写真|動画|アルバム|通話[^\]]*|sticker|photo|video|file)\]/gi, ' ').trim()).filter(Boolean).join('\n');
}

const pieces = (text) => String(text).replace(/\r\n?/g, '\n').split('\n').flatMap((line) => {
  // "食べる, たべる, to eat" is one word with notes; "犬、猫、鳥" is three words.
  const parts = line.replace(/[(（【[][^)）】\]]*[)）】\]]/g, (m) => m.replace(/[,、;]/g, ' ')).split(/[,，、;；]/).map((s) => s.trim()).filter(Boolean);
  if (parts.length === 1 || parts.some((p) => !hasJapanese(p))) return [line];
  if (parts.length === 2 && KANA.test(parts[1]) && !KANA.test(parts[0]) && !/^[\u3041-\u309f]{1,2}$/.test(parts[1])
    && [...parts[1]].length >= [...parts[0]].length && toHiragana(parts[1]).endsWith(/[\u3041-\u309f]*$/.exec(parts[0])[0]) && /[\u3041-\u309f]$/.test(parts[0])) return [line];
  return parts;
}).filter((s) => s.trim());

/** 'list' for words one by one, 'text' for sentences and chats. */
export function kindOfText(text) {
  const lines = String(text).split(/\r?\n/).filter((l) => l.trim());
  if (!lines.length) return 'list';
  if (lines.filter((l) => STAMP.test(l)).length / lines.length > 0.2) return 'text';
  const all = pieces(text).filter(hasJapanese);
  if (!all.length) return 'list';
  const talk = all.filter((p) => {
    if (/[。！？!?]|w{2,}$|笑\)?$/.test(p)) return true;
    const w = cleanWord(p);
    return !w || [...w.term].length > 10 || /[\u4e00-\u9fff\u30a1-\u30fa][はがをにへ][\u3041-\u9fff]{2,}/.test(w.term) || /(?:です|ます|でした|ました|だよ|だね|よね|かな)$/.test(w.term);
  }).length;
  return talk / all.length > 0.3 ? 'text' : 'list';
}

/** @returns {{items:Item[], empty:number}} the words of a pasted list */
export function listItems(text, as = 'known') {
  const found = pieces(text).map(cleanWord);
  const items = found.filter(Boolean).map((i) => ({ ...i, as }));
  return { items: mergeItems(items), empty: found.length - items.length };
}

/** Running text in parts that can be sent one after another. Never splits inside a sentence if it can be helped. */
export function textParts(text, size = 400) {
  return stripChat(text).split('\n').flatMap((line) => line.split(/(?<=[。！？!?])/)).flatMap((s) => {
    const out = [];
    for (let i = 0; i < s.length; i += size) out.push(s.slice(i, i + size));
    return out;
  }).filter(hasJapanese);
}

/** Other ways to look a word up when it isn't found as written: 勉強する, 静かな, 〜的に. */
export function otherForms(term) {
  const out = [];
  for (const end of ['をする', 'する', 'な', 'の', 'に', 'だ', 'と']) {
    if (term.endsWith(end) && [...term].length > [...end].length + 1) out.push(term.slice(0, -end.length));
  }
  return out;
}
