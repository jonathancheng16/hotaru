// Pack format, shard maths and entry building. Pure: no chrome.*, no DOM, no I/O.
//
// Pack layout (dictionaries/<id>/):
//   manifest.json        counts, shard tables, labels, old-kanji map
//   i/<shard>.gz         index: one line per key, "key\trow\x1erow..."
//   b/<n>.gz             bodies: JSON { [seq]: { s: CompactSense[], n?: string[] } }
//
// Keys are headwords as written, plus readings in hiragana. A key lives in the shard of its
// first character; very full characters are split by the second character, except that keys of
// one or two characters stay in the "_0" shard. Conjugation never changes the first two
// characters of a word of three or more, so one lookup needs at most two index shards.

export const PACK_FORMAT = 1;

/** Dictionaries the user added. They answer look-ups, but never decide how text is split or what is counted. */
export const IMPORTED_PREFIX = 'user-';
export const isImported = (id) => String(id).startsWith(IMPORTED_PREFIX);

/** Katakana to hiragana, keeping ー and everything else. */
export function toHiragana(text) {
  let out = '';
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    out += c >= 0x30a1 && c <= 0x30f6 ? String.fromCharCode(c - 0x60) : text[i];
  }
  return out;
}

const KANA_ONLY = /^[\u3041-\u309f\u30a1-\u30ffー]+$/;
export const isKana = (text) => KANA_ONLY.test(text);

function hashChar(char) {
  // Spread neighbouring code points; only needs to be fixed for a given pack format.
  return Math.imul(char.codePointAt(0), 0x9e3779b1) >>> 7;
}

function firstChars(key) {
  const folded = toHiragana(key);
  const first = String.fromCodePoint(folded.codePointAt(0));
  const rest = folded.slice(first.length);
  return [first, rest ? String.fromCodePoint(rest.codePointAt(0)) : ''];
}

/** Name of the index shard that holds a key. `table` = manifest.index. */
export function indexShardOf(table, key) {
  const [first, second] = firstChars(key);
  const split = table.split[first];
  if (split === undefined) return `s${hashChar(first) % table.small}`;
  const code = first.codePointAt(0).toString(16);
  return key.length <= 2 || !split ? `c${code}_0` : `c${code}_${1 + (hashChar(second) % split)}`;
}

// ---- index rows -----------------------------------------------------------------------------
// term|reading|seq|score|level|rules|pos|flags|shard|select|accents|senses   ('' for term/reading = the key)

export function encodeRow(key, r) {
  return [
    r.term === key ? '' : r.term, r.reading === key ? '' : r.reading, r.seq.toString(36), r.score || '', r.level || '',
    r.rules.join(' '), r.pos.join(' '), r.flags, r.shard.toString(36), r.select ? r.select.join(',') : '', r.accents ? r.accents.join(',') : '', r.senses > 1 ? r.senses.toString(36) : '',
  ].join('|').replace(/\|+$/, '');
}

/**
 * @typedef {{dict:string,key:string,term:string,reading:string,seq:number,score:number,level:number,
 *   rules:string[],pos:string[],common:boolean,kana:boolean,shard:number,select:number[]|null,accents:number[],senses:number,
 *   spellings?:string[]}} LightEntry
 */
function decodeRow(dict, key, text) {
  const f = text.split('|');
  const flags = f[7] || '';
  return {
    dict, key, term: f[0] || key, reading: f[1] || key, seq: parseInt(f[2], 36), score: +f[3] || 0, level: +f[4] || 0,
    rules: f[5] ? f[5].split(' ') : [], pos: f[6] ? f[6].split(' ') : [],
    common: flags.includes('c'), kana: flags.includes('k'), tag: flags.replace(/[ck]/g, ''),
    shard: parseInt(f[8] || '0', 36), select: f[9] ? f[9].split(',').map(Number) : null,
    accents: f[10] ? f[10].split(',').map(Number) : [], senses: f[11] ? parseInt(f[11], 36) : 1,
  };
}

/** One loaded index shard. Rows are decoded only when asked for. */
export class IndexShard {
  constructor(dict, text) {
    this.dict = dict;
    this.size = text.length * 2;
    this.map = new Map();
    for (let start = 0; start < text.length;) {
      let end = text.indexOf('\n', start);
      if (end < 0) end = text.length;
      const tab = text.indexOf('\t', start);
      this.map.set(text.slice(start, tab), text.slice(tab + 1, end));
      start = end + 1;
    }
  }

  /** @returns {LightEntry[]|undefined} */
  get(key) {
    const value = this.map.get(key);
    if (typeof value !== 'string') return value;
    const rows = value.split('\x1e').map((row) => decodeRow(this.dict, key, row));
    this.map.set(key, rows);
    return rows;
  }
}

// ---- senses ---------------------------------------------------------------------------------
// CompactSense = [hash, pos[], gloss[], misc[], notes[], examples[[ja,en,note]], refs[[kind,term,gloss]]], trailing empties cut

export function encodeSense(s) {
  const out = [s.hash, s.pos, s.gloss, s.misc, s.notes, s.examples, s.refs];
  while (out.length > 3 && !out[out.length - 1].length) out.pop();
  return out;
}

/** Some Japanese dictionaries write ━ for the headword. */
const withHeadword = (s, term) => (s.includes('━') ? s.replaceAll('━', term) : s);

function decodeSense(dict, seq, c, n, term) {
  const [hash, pos, gloss, misc = [], notes = [], examples = [], refs = []] = c;
  const fill = (s) => withHeadword(s, term);
  const sense = {
    id: `${dict}:${seq}:${hash}`, n, pos: [...pos], gloss: gloss.map(fill), notes: notes.map(fill), misc: [...misc],
    examples: examples.map(([ja, en, note]) => {
      const e = { ja: fill(ja) };
      if (en) e.en = en;
      if (note) e.note = note;
      return e;
    }),
  };
  if (refs.length) sense.refs = refs.map(([kind, t, g]) => (g ? { kind, term: t, gloss: g } : { kind, term: t }));
  return sense;
}

/** Full Entry from a light entry and its body. */
export function buildEntry(light, body) {
  const senses = (light.select ? light.select.map((i) => body.s[i]) : body.s)
    .map((c, i) => decodeSense(light.dict, light.seq, c, i + 1, light.term));
  const entry = {
    dict: light.dict, seq: light.seq, term: light.term, reading: light.reading,
    pos: light.pos, score: light.score, level: light.level, common: light.common, senses,
  };
  if (light.accents.length) entry.accents = light.accents.map((pattern) => ({ pattern, kana: light.reading }));
  if (body.n) entry.notes = body.n.map((s) => withHeadword(s, light.term));
  if (light.tag) entry.tag = { i: 'irregular', r: 'rare', o: 'obsolete reading', a: 'ateji' }[light.tag[0]];
  return entry;
}

// ---- matching -------------------------------------------------------------------------------

/** Can this entry be conjugated as one of these classes? Empty rules = the plain, unchanged text. */
export function accepts(light, rules) {
  if (!rules.length) return true;
  for (const rule of rules) {
    if (light.rules.includes(rule)) return true;
    if (rule === 'suru-noun' && light.pos.some((p) => p === 'vs' || /サ/.test(p))) return true;
    if (rule === 'adj-na' && light.pos.some((p) => p === 'adj-na' || p === 'ダナ')) return true;
    // Many nouns are also tagged adj-no; joining の to those would swallow every "病気の".
    if (rule === 'adj-no' && light.pos.includes('adj-no') && !light.pos.includes('n')) return true;
  }
  return false;
}

/** Sort value for choosing between entries that match the same text equally well: higher is better. */
export function preference(light, text) {
  // Words with many senses are used more, which separates 取る from 摂る and 居る from 要る.
  let v = light.score + light.level * 40 + Math.min(light.senses, 15) * 2;
  if (light.term === text) v += 60;
  else if (isKana(text) && light.kana) v += 50;
  if (light.tag) v -= 60;
  if (light.rules.includes('vz')) v -= 15; // 信じる before 信ずる
  if (isRedirected(light)) v -= 100;
  return v;
}
/** Found through a variant spelling that points to another headword: 裏 -> 内, アシ -> 足. */
export const isRedirected = (light) => light.key !== light.term && light.key !== light.reading && toHiragana(light.key) !== toHiragana(light.reading);
const NEW_WORD_REASONS = new Set(['potential', 'passive', 'potential or passive', 'causative', 'causative-passive', '-garu', '-sugiru']);
/** Endings that make a new verb. 知らせる is better read as its own entry than as 知る + せる, 広がる than as 広い + がる. */
export const makesNewVerb = (reasons) => reasons.some((r) => NEW_WORD_REASONS.has(r));
/** Longer conjugation chains, and potentials that are usually verbs of their own (開ける), rank lower. */
export const reasonPenalty = (reasons) => reasons.length * 5 + (reasons.includes('potential') ? 40 : 0) + (reasons.includes('-te iku') ? 4 : 0);
export const wordKey = (term, reading) => `ja:${term}:${toHiragana(reading || term)}`;
