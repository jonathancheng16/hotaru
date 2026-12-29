import { blockRun, findBlocks } from './scan.js';
import { counts, looksJapanese } from './text.js';
import { pieces } from './colors.js';

const BATCH = 6000; // characters asked for at once
const LEARNING = new Set(['tracking', 'covered']);

/**
 * Shares of known, learning and new words. Pure. Ignored words, such as names, are left out.
 * @param {Map<string,number>} seen word key -> how often it is on the page
 * @param {Object<string,{status:string}>} states
 */
export function tally(seen, states) {
  const all = { words: 0, known: 0, learning: 0, new: 0 };
  const unique = { words: 0, known: 0, learning: 0, new: 0 };
  for (const [key, n] of seen) {
    const status = states[key]?.status ?? 'new';
    if (status === 'ignored') continue;
    const kind = status === 'known' ? 'known' : LEARNING.has(status) ? 'learning' : 'new';
    all.words += n; all[kind] += n;
    unique.words++; unique[kind]++;
  }
  // 100 % and 0 % are only shown when they are exact.
  const percent = ({ words, known }) => (!known ? 0 : known === words ? 100 : Math.min(99, Math.max(1, Math.round((known / words) * 100))));
  return { all: { ...all, percent: percent(all) }, unique: { ...unique, percent: percent(unique) } };
}

/**
 * Count the words in any Japanese texts: paragraphs, subtitle lines. Then `tally(seen, states)`.
 * @param {string[]} texts
 * @param {{rpc:Function, stopped?:()=>boolean, onBatch?:(b:{seen:Map<string,number>, states:object, size:number})=>void}} o
 *   onBatch gets each part as it is ready; `stopped` ends the work early; `later`: behind look-ups, for text not on screen
 * @returns {Promise<{seen:Map<string,number>, states:Object<string,object>, lines:Map<string,number[]>, ranks:object}>} lines: word -> numbers of the texts with it; ranks: in the list `ranks`, if asked for
 */
export async function countWords(texts, { rpc, stopped = () => false, onBatch, ranks: list, later = true }) {
  const seen = new Map();
  const states = {};
  const lines = new Map();
  const ranks = {};
  const parts = texts.flatMap((text, from) => pieces(text).map((p) => ({ text: p.text, from })));
  for (let i = 0; i < parts.length;) {
    const batch = [];
    let size = 0;
    while (i < parts.length && batch.length < 200 && (!size || size + parts[i].text.length <= BATCH)) { size += parts[i].text.length; batch.push(parts[i++]); }
    const answer = await rpc('dict.tokenize', { compact: true, later, texts: batch.map((p) => p.text), ...(list && { ranks: list }) });
    if (stopped()) break;
    const now = new Map();
    answer.tokens.forEach((tokens, j) => {
      for (const t of tokens) {
        if (!counts(t)) continue;
        now.set(t.wordKey, (now.get(t.wordKey) ?? 0) + 1);
        if (!lines.has(t.wordKey)) lines.set(t.wordKey, []);
        if (lines.get(t.wordKey).at(-1) !== batch[j].from) lines.get(t.wordKey).push(batch[j].from);
      }
    });
    for (const [key, n] of now) seen.set(key, (seen.get(key) ?? 0) + n);
    Object.assign(states, answer.states);
    Object.assign(ranks, answer.ranks);
    onBatch?.({ seen: now, states: answer.states, ranks: answer.ranks, size });
  }
  return { seen, states, lines, ranks };
}

/** Short turns of work, so a long page can still be scrolled and read. */
const turn = () => new Promise((resolve) => { setTimeout(() => { const end = performance.now() + 12; resolve({ timeRemaining: () => end - performance.now() }); }); });

/** Counts the words of the whole page, also where it is not on screen. Uses the same words as the colors. */
export function createAnalysis({ rpc, ours, rankList = () => undefined }) {
  let run = null;
  const here = () => location.href.split('#')[0];

  async function count(mine) {
    const blocks = [];
    const stopped = () => run !== mine;
    await findBlocks(document.body, (b) => blocks.push(b), { idle: turn, stopped, skip: ours });
    const texts = [];
    let deadline = await turn();
    const kana = new Map(); // parent -> has kana, so siblings test it once
    for (const block of blocks) {
      if (deadline.timeRemaining() < 1) deadline = await turn();
      if (stopped()) return;
      if (!block.isConnected || !block.checkVisibility()) continue;
      const { text } = blockRun(block, Infinity);
      // The same test as for colors: kana nearby tells Japanese from Chinese.
      const parent = block.parentElement;
      if (!looksJapanese(text) && parent && !kana.has(parent)) kana.set(parent, looksJapanese(parent.textContent ?? ''));
      if (looksJapanese(text) || kana.get(parent)) texts.push(text);
    }
    mine.total = texts.reduce((n, t) => n + t.length, 0);
    await countWords(texts, { rpc, stopped, ranks: rankList(), onBatch({ seen, states, ranks, size }) {
      mine.version++;
      Object.assign(mine.ranks, ranks);
      for (const [key, state] of Object.entries(states)) if (!mine.changed.has(key)) mine.states[key] = state;
      for (const [key, n] of seen) mine.seen.set(key, (mine.seen.get(key) ?? 0) + n);
      mine.done += size;
    } });
  }

  return {
    start() {
      const mine = run = { version: 0, shares: null, url: here(), running: true, done: 0, total: 0, seen: new Map(), states: {}, ranks: {}, changed: new Set(), error: '' };
      const from = performance.now();
      count(mine).catch((e) => { mine.error = String(e?.message ?? e); }).finally(() => { mine.running = false; mine.ms = Math.round(performance.now() - from); });
    },
    /** A word changed: the numbers follow without reading the page again. */
    update(states) {
      if (!run) return;
      Object.assign(run.states, states);
      run.version++;
      if (run.running) for (const key of Object.keys(states)) run.changed.add(key);
    },
    clear() { run = null; },
    /** The words of a finished count, or null. */
    words: () => (run && !run.running && !run.error && run.url === here() ? { keys: [...run.seen.keys()], states: run.states, ranks: run.ranks } : null),
    /** Null before the first analysis, and after the page has gone to another address. */
    summary() {
      if (!run || run.url !== here()) return null;
      const { running, error, ms, done, total } = run;
      // The badge asks four times a second; counting 30,000 words each time would be waste.
      if (run.shares?.version !== run.version) run.shares = { version: run.version, ...tally(run.seen, run.states) };
      const { all, unique } = run.shares;
      return { running, error, ms, characters: total, percentDone: total ? Math.floor((done / total) * 100) : 0, all, unique };
    },
  };
}
