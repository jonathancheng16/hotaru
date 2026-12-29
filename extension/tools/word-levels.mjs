// How basic each word is (3 most basic, 2 basic, 1 general vocabulary, 0 the rest), from frequency lists.
// The level helps to split sentences (wordCost in src/core/segment.js), so it goes to words, not to phrases made of them.
import { isKana, toHiragana } from '../src/core/dictionary.js';

/** How many spellings get each level, commonest first. */
const SIZES = [[3, 1100], [2, 1200], [1, 3500]];
/** 今日は and 本当に are easier to learn as their parts. */
const ENDINGS = new Set(['は', 'が', 'を', 'に', 'で', 'と', 'も', 'の', 'へ', 'や', 'から', 'まで', 'だ', 'です', 'たち', 'さん']);
const PEOPLE = new Set(['たち', 'さん']);
const AFFIXES = new Set(['suf', 'n-suf', 'ctr', 'pref', 'n-pref']);

/**
 * Sets `level` on every row.
 * @param {Array<{term:string, reading:string, seq:number, score:number, pos:string[], flags:string, senses:number}>} rows
 * @param {{all:Map<string,number>, written:Map<string,number>}[]} lists "term\treading" -> rank, with and without the ranks of kana spellings;
 *   the best rank counts, so that a word can be common in speech or in writing
 */
export function setLevels(rows, lists) {
  const keyOf = (r) => `${r.term}\t${toHiragana(r.reading)}`;
  const isCommon = (r) => r.flags.includes('c'), inKana = (r) => r.flags.includes('k');
  const ranks = new Map();
  for (const r of rows) {
    if (r.score < 0) continue;
    // とき is common, but that says nothing about 秋 (とき).
    const from = inKana(r) || isKana(r.term) ? 'all' : 'written';
    const key = keyOf(r), rank = Math.min(...lists.map((l) => l[from].get(key.toLowerCase()) ?? Infinity));
    if (rank < (ranks.get(key) ?? Infinity)) ranks.set(key, rank);
  }
  const ranked = [...ranks].sort((a, b) => a[1] - b[1]);
  const levels = new Map();
  let at = 0;
  for (const [level, size] of SIZES) for (const [key] of ranked.slice(at, at += size)) levels.set(key, level);
  for (const r of rows) r.level = levels.get(keyOf(r)) ?? 0;

  // A common spelling inherits the word's level when the lists have it under another spelling (それ / 其れ),
  // unless that spelling is better known as another word.
  const known = new Map(), entries = new Map();
  for (const r of rows) {
    if (r.level > (known.get(r.term)?.level ?? 0)) known.set(r.term, { level: r.level, seq: r.seq });
    if (!entries.has(r.seq)) entries.set(r.seq, []);
    entries.get(r.seq).push(r);
  }
  for (const list of entries.values()) {
    const top = Math.max(...list.map((r) => r.level));
    if (top) for (const r of list) if (!r.level && r.score >= 100 && (known.get(r.term)?.seq ?? r.seq) === r.seq) r.level = top;
  }

  const basic = new Set(), common = new Set(), spoken = new Map();
  for (const r of rows) {
    const kana = toHiragana(r.reading);
    if (r.level) { basic.add(r.term); if (kana.length > 1) basic.add(kana); }
    if (isCommon(r)) common.add(r.term);
    // A text in kana means only the likeliest of the words usually written so: ある is 有る, not 或る.
    const value = r.score + Math.min(r.senses, 15) * 2;
    if (inKana(r) && !(spoken.get(kana)?.value >= value)) spoken.set(kana, { value, seq: r.seq });
  }
  const isJoined = (term) => {
    for (let i = isKana(term[0]) ? 2 : 1; i < term.length; i++) {
      const start = term.slice(0, i), end = term.slice(i);
      if (ENDINGS.has(end) && (PEOPLE.has(end) ? common : basic).has(start)) return true;
    }
    return false;
  };
  for (const r of rows) if (r.level && (r.pos.includes('exp') || isJoined(r.term) || (inKana(r) && spoken.get(toHiragana(r.reading)).seq !== r.seq))) r.level = 0;

  // The lists have counters and suffixes only under the word they share a spelling with: 月 (がつ) under つき.
  const top = new Map();
  for (const r of rows) top.set(r.term, Math.max(top.get(r.term) ?? 0, r.level));
  for (const r of rows) {
    if (isCommon(r) && r.score >= 200 && r.pos.some((p) => AFFIXES.has(p)) && r.pos.every((p) => AFFIXES.has(p) || p === 'adj-no')) r.level = Math.max(r.level, top.get(r.term));
  }
}
