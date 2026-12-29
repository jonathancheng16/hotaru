// Word frequency lists: what they are, how they are packed, and the rank range for underlines.
// Pure: no chrome.*, no DOM, no I/O.
//
// Pack layout (dictionaries/frequency/):
//   manifest.json   { format, shards, lists: [{id, words}], attribution }
//   <n>.gz          one line per word: "term\treading\trank,rank,..." ('' for the reading = the term in hiragana,
//                   '*' = any reading; ranks in base 36, in the order of manifest.lists, empty when the list lacks the word)
// Lists added in Settings use the same layout with one list each, stored in IndexedDB (background/imported-store.js).

import { toHiragana } from './word-key.js';

export const FREQUENCY_FORMAT = 1;

/** Every list we ship, in the order they are shown. 1 = the most frequent word. All are from Jiten (jiten.moe). */
export const FREQUENCY_LISTS = Object.freeze([
  { id: 'drama', label: 'Drama', about: 'Subtitles of live-action dramas (Jiten)' },
  { id: 'anime', label: 'Anime', about: 'Subtitles of anime (Jiten)' },
  { id: 'movie', label: 'Movies', about: 'Subtitles of films (Jiten)' },
  { id: 'youtube', label: 'YouTube', about: 'Subtitles of YouTube channels (Jiten)' },
  { id: 'novel', label: 'Novels', about: 'Published novels (Jiten)' },
  { id: 'nonfiction', label: 'Non-fiction', about: 'Non-fiction books (Jiten)' },
  { id: 'manga', label: 'Manga', about: 'Text of manga (Jiten)' },
  { id: 'webnovel', label: 'Web novels', about: 'Serialized web novels (Jiten)' },
  { id: 'visualnovel', label: 'Visual novels', about: 'Scripts of visual novels (Jiten)' },
  { id: 'game', label: 'Games', about: 'Scripts of video games (Jiten)' },
]);
export const FREQUENCY_IDS = Object.freeze(FREQUENCY_LISTS.map((l) => l.id));
/** The list used when none is chosen, and by the word test. */
export const DEFAULT_LIST = 'drama';

/** Lists people add themselves have ids `freq-<12 hex>` (see import-frequency.js). */
export const ADDED_PREFIX = 'freq-';
export const isAddedList = (id) => typeof id === 'string' && /^freq-[0-9a-f]{12}$/.test(id);

/**
 * Built-in lists, then the ones added in Settings (settings.frequency.added: [{id, label}]).
 * @returns {Array<{id:string, label:string, about:string, added?:boolean}>}
 */
export function listsFor(settings) {
  const added = (settings?.frequency?.added ?? []).filter((l) => isAddedList(l?.id))
    .map((l) => ({ id: l.id, label: String(l.label || 'Your list'), about: 'Added by you', added: true }));
  return [...FREQUENCY_LISTS, ...added];
}

/** Words with the same first character share a file, so one look-up needs only one or two. */
export function shardOf(term, shards) {
  return (Math.imul(toHiragana(term).codePointAt(0), 0x9e3779b1) >>> 7) % shards;
}

/** One file as Map "term\treading" -> "rank,rank,...". Ranks are decoded when asked for. */
export function parseShard(text) {
  const map = new Map();
  for (const line of text.split('\n')) {
    const b = line.lastIndexOf('\t');
    const a = line.indexOf('\t');
    if (a < 0) continue;
    const term = line.slice(0, a);
    map.set(`${term}\t${line.slice(a + 1, b) || toHiragana(term)}`, line.slice(b + 1));
  }
  return map;
}
export const encodeRanks = (ranks) => ranks.map((r) => (r ? r.toString(36) : '')).join(',').replace(/,+$/, '');
export const decodeRanks = (text) => text.split(',').map((r) => (r ? parseInt(r, 36) : 0));

/** Is there a limit at all? 0 = no limit on that side. */
export const hasRange = (colors) => Boolean(colors?.rangeFrom || colors?.rangeTo);
/**
 * Should a new word with this rank be underlined? A word the list lacks counts as rarer than all others.
 * @param {number|undefined} rank
 * @param {{rangeFrom:number, rangeTo:number}} colors settings.colors
 */
export function inRange(rank, colors) {
  if (!hasRange(colors)) return true;
  const n = rank || Infinity;
  return n >= (colors.rangeFrom || 0) && n <= (colors.rangeTo || Infinity);
}
