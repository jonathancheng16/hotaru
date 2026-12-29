/** The word test in the service worker: hands out the words, and marks the result. Ranks are those of Jiten's Drama list. */
import { MAX_RANK, STEPS, askable } from '../core/level-test.js';
import { LEVEL_WORDS } from '../core/level-words.js';
import { canonicalKey, makeWordKey } from '../core/word-key.js';
import { DEFAULT_LIST } from '../core/frequency.js';

const LIST = DEFAULT_LIST;
const LABEL = 'Drama';
const keyOf = (w) => makeWordKey(w.term, w.reading);

/**
 * @param {{frequency:{wordsOf:Function}, getStore:()=>object}} o
 */
export function createLevelTest({ frequency, getStore }) {
  let kept = null; // the list, so that preview and apply are quick
  function words() {
    if (!kept) {
      const mine = kept = frequency.wordsOf(LIST, MAX_RANK);
      mine.catch(() => { if (kept === mine) kept = null; });
    }
    return kept;
  }

  /** Which words assumeWords() would leave alone, read in one go: asking for each state takes far too long. */
  async function taken() {
    const { words: stored, senses } = await getStore().exportAll();
    const keys = new Set(senses.filter((s) => s.status !== 'new').map((s) => s.wordKey));
    for (const w of stored) {
      if (w.forgotten || w.ignored || w.pinned || w.importedKnown || w.importedTracked || w.assumed || w.markedKnown) keys.add(w.wordKey);
    }
    return (key) => {
      const k = canonicalKey(key);
      return keys.has(k) || keys.has(k.slice(0, k.lastIndexOf(':') + 1)); // an imported word without a reading
    };
  }

  /** Ranks answered as known, and a test for what must not be marked. All spellings of a word share its rank. */
  function answers(all, { known = [], unknown = [] }) {
    const rank = new Map(all.map((w) => [keyOf(w), w.rank]));
    const ranksOf = (keys) => new Set(keys.map((k) => rank.get(k)).filter(Boolean));
    const no = ranksOf(unknown);
    const kana = new Set(unknown.map((k) => { const reading = k.slice(k.lastIndexOf(':') + 1); return makeWordKey(reading, reading); }));
    return { yes: ranksOf(known), refused: (w) => no.has(w.rank) || kana.has(keyOf(w)) };
  }

  return {
    /** @returns {{label:string, questions:Array<{wordKey,term,reading,rank,meaning,sentence,translation}>}} always the same, common words first */
    start: () => ({ label: LABEL, questions: LEVEL_WORDS }),

    /**
     * What each place of the slider would do.
     * @returns {Promise<{steps:Array<{upTo:number, words:number, add:number, sample:string[]}>}>}
     *   words: different words in the list up to there; add: those that are still new
     */
    async preview({ known, unknown }) {
      const all = await words();
      const isTaken = await taken();
      const { yes, refused } = answers(all, { known, unknown });
      const seen = new Set();
      const fresh = new Set();
      const extra = new Set(all.filter((w) => yes.has(w.rank) && !isTaken(keyOf(w))).map((w) => w.rank));
      let near = [];
      let i = 0;
      return { steps: STEPS.map((upTo) => {
        for (; i < all.length && all[i].rank <= upTo; i++) {
          const w = all[i];
          seen.add(w.rank);
          extra.delete(w.rank);
          if (refused(w) || isTaken(keyOf(w))) continue;
          if (!fresh.has(w.rank) && askable(w.term) && /[\u3400-\u9fff]/.test(w.term)) near = [...near.slice(-7), w.term];
          fresh.add(w.rank);
        }
        return { upTo, words: seen.size, add: fresh.size + extra.size, sample: near };
      }) };
    },

    /** Mark the words up to a rank, and the ones answered as known. `words` counts words, `added` their spellings. */
    async apply({ upTo, known, unknown }) {
      if (!(Number(upTo) >= 0 && Number(upTo) <= MAX_RANK)) throw new Error('That is not a rank.');
      const all = await words();
      const { yes, refused } = answers(all, { known, unknown });
      const chosen = new Map(all.filter((w) => (w.rank <= upTo || yes.has(w.rank)) && !refused(w)).map((w) => [keyOf(w), w.rank]));
      const result = await getStore().assumeWords([...chosen.keys()], { source: 'test',
        label: upTo ? `${LABEL}, up to rank ${Number(upTo).toLocaleString('en')}` : `${LABEL}, only the words you knew` });
      return { ...result, words: new Set(result.wordKeys.map((k) => chosen.get(k))).size };
    },
  };
}
