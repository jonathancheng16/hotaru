/**
 * Turns a Yomitan frequency list (.zip with term_meta_bank_*.json) into the pack described in frequency.js,
 * with one list in it. Pure: web standards only, nothing is stored here.
 *
 * Written from the public description of the Yomitan format: each row of a term_meta_bank is
 * [term, 'freq', data], where data is a number, a text, {value, displayValue}, or {reading, frequency} with one of those inside.
 * Rows of other kinds ('pitch', 'ipa') are skipped.
 */
import { openZip, readInfo, dictionaryId } from './import-yomitan.js';
import { FREQUENCY_FORMAT, ADDED_PREFIX, encodeRanks, shardOf } from './frequency.js';
import { toHiragana } from './word-key.js';

const LINES_PER_SHARD = 3000;
const fail = (message) => { throw new Error(message); };
const string = (v, max) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
const UNUSABLE = /[\t\n\r]/;

/** Same id for a newer version of the same list: "Name [2026-11-23]" counts as "Name". */
export const frequencyListId = (title) => ADDED_PREFIX + dictionaryId(title).replace(/^[^-]*-/, '');

/** The number in one row's data, or 0. A text such as "1234㋕" or "12/34" gives its first number. */
export function valueOf(data) {
  const inner = data !== null && typeof data === 'object' && 'frequency' in data ? data.frequency : data;
  if (typeof inner === 'number') return inner;
  if (typeof inner === 'string') return Number(inner.match(/\d+(\.\d+)?/)?.[0] ?? 0);
  if (inner && typeof inner === 'object') {
    if (typeof inner.value === 'number') return inner.value;
    return valueOf(inner.displayValue ?? inner.value ?? '');
  }
  return 0;
}

/** Counts (how often a word was seen) become ranks: the most seen word is 1, words seen equally often share a rank. */
function countsToRanks(values) {
  const sorted = [...values].sort((a, b) => b[1] - a[1]);
  const out = new Map();
  let rank = 0, last = NaN;
  sorted.forEach(([key, count], i) => { if (count !== last) { rank = i + 1; last = count; } out.set(key, rank); });
  return out;
}

/**
 * @param {Blob} blob the .zip
 * @param {{put:(path:string, bytes:Uint8Array)=>Promise<void>, onProgress?:(p:{step:'read'|'save', part:number})=>void}} options
 * @returns {Promise<object>} the manifest; the caller stores it last, so that a broken import is never used
 */
export async function importFrequency(blob, { put, onProgress }) {
  const files = await openZip(blob);
  const { info, title, prefix } = await readInfo(files);
  const own = (kind) => [...files.keys()].filter((n) => n.startsWith(prefix) && new RegExp(`^${kind}_\\d+\\.json$`).test(n.slice(prefix.length)));
  const banks = own('term_meta_bank');
  if (!banks.length) {
    if (own('term_bank').length) fail('This is a dictionary, not a frequency list. Add it under Dictionaries instead.');
    if (own('kanji_meta_bank').length) fail('This list only ranks single kanji. Only lists of words can be added.');
    fail('No frequency ranks were found in this file.');
  }
  const counts = String(info.frequencyMode ?? '').toLowerCase() === 'occurrence-based';

  const values = new Map(); // "term\treading" -> best value; reading '*' when the list gives none
  let skipped = 0, other = 0;
  const total = banks.reduce((n, b) => n + files.get(b).size, 0) || 1;
  let done = 0;
  for (const bank of banks) {
    let rows;
    try { rows = JSON.parse(await files.get(bank).text()); } catch (e) { fail(e.message.endsWith('too large to read.') ? e.message : `${bank} is damaged.`); }
    if (!Array.isArray(rows)) fail(`${bank} is damaged.`);
    for (const row of rows) {
      if (!Array.isArray(row) || typeof row[0] !== 'string') { skipped++; continue; }
      if (row[1] !== 'freq') { other++; continue; }
      const term = row[0].normalize('NFC').trim().toLowerCase();
      const data = row[2];
      const reading = data && typeof data === 'object' && typeof data.reading === 'string' ? toHiragana(data.reading.normalize('NFC').trim()) : '';
      const value = valueOf(data);
      if (!term || UNUSABLE.test(term) || UNUSABLE.test(reading) || !(value > 0)) { skipped++; continue; }
      const key = `${term}\t${reading || '*'}`;
      const before = values.get(key);
      // A rank: the smallest counts (JPDB gives a word in kana its own, larger rank). A count: the largest.
      if (before === undefined || (counts ? value > before : value < before)) values.set(key, value);
    }
    done += files.get(bank).size;
    onProgress?.({ step: 'read', part: done / total });
  }
  if (!values.size) fail(other ? 'This file has pitch accents or readings, not frequency ranks.' : 'No frequency ranks were found in this file.');

  const ranks = counts ? countsToRanks(values) : new Map([...values].map(([k, v]) => [k, Math.max(1, Math.round(v))]));
  const shards = Math.max(1, Math.min(128, Math.ceil(ranks.size / LINES_PER_SHARD)));
  const lines = Array.from({ length: shards }, () => []);
  for (const [key, rank] of ranks) {
    const [term, reading] = key.split('\t');
    lines[shardOf(term, shards)].push(`${term}\t${reading === toHiragana(term) ? '' : reading}\t${encodeRanks([rank])}`);
  }
  for (let n = 0; n < shards; n++) {
    await put(`${n}.gz`, await gzip(lines[n].sort().join('\n')));
    onProgress?.({ step: 'save', part: (n + 1) / shards });
  }
  const id = frequencyListId(title);
  return {
    format: FREQUENCY_FORMAT, kind: 'frequency', id, title, shards, lists: [{ id, words: ranks.size }],
    revision: string(info.revision, 100), attribution: string([info.author, info.attribution, info.url].filter((s) => typeof s === 'string' && s.trim()).join('\n'), 5000),
    counts, skipped, imported: true,
  };
}

const gzip = async (text) => new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
