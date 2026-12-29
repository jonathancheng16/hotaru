/** "Mark the other 42 known": everything still new, except the words that were looked up here. */
import { h } from '../ui/shared/dom.js';
import { canonicalKey } from '../core/word-key.js';

const n = (v) => v.toLocaleString('en-US');

/**
 * The words that can be marked. Pure.
 * @param {Iterable<string>} keys the words that were counted
 * @param {Object<string,{status:string, senses?:object}>} states
 * @param {Set<string>} looked canonical keys of the words looked up here
 * @param {(key:string)=>boolean} [underlined] false for new words outside the rank range: they look plain, so nobody would notice them
 */
export function restOf(keys, states, looked, underlined = () => true) {
  return [...keys].filter((key) => {
    const state = states[key];
    if ((state?.status ?? 'new') !== 'new' || looked.has(canonicalKey(key)) || !underlined(key)) return false;
    // A card with a guessed definition doesn't change the status, but the word is being learned.
    return !Object.values(state?.senses ?? {}).some((s) => s.guessed);
  });
}

/** Words looked up, kept apart for each address or video. */
export function createLooked() {
  const all = new Map();
  return {
    add(where, keys) {
      if (!all.has(where)) all.set(where, new Set());
      for (const key of keys) if (key) all.get(where).add(canonicalKey(key));
    },
    at: (where) => all.get(where) ?? new Set(),
  };
}

/**
 * Marks and takes back. One of these for the page and one for the video.
 * @param {{rpc:Function, source:'page'|'video', where:()=>string, label:()=>string, keys:()=>string[],
 *   onStates:(states:object)=>void, onChange:()=>void}} o `keys`: what can be marked now, empty while counting
 */
export function createRest({ rpc, source, where, label, keys, onStates, onChange }) {
  const done = new Map(); // where -> [{batch, added, keys}], the latest last
  let busy = false;
  let error = '';
  let errorAt = '';
  let changedAt = 0;

  const list = () => done.get(where()) ?? [];

  async function run(work) {
    if (busy) return;
    const here = where();
    busy = true;
    error = '';
    changedAt = Date.now();
    onChange();
    try { await work(here); } catch (e) { error = String(e?.message ?? e); errorAt = here; }
    busy = false;
    changedAt = Date.now();
    onChange();
  }
  /**
   * Read the new statuses before saying it is done. The news about changed words may come later, and it
   * uses the stored spelling, so words with capitals would be missed.
   */
  async function refresh(words) {
    for (let i = 0; i < words.length; i += 5000) onStates(await rpc('word.getStates', { wordKeys: words.slice(i, i + 5000) }));
  }

  return {
    mark: () => run(async (here) => {
      const wordKeys = keys();
      if (!wordKeys.length) return;
      const { batch, added } = await rpc('word.assume', { wordKeys, source, label: label().slice(0, 120) });
      if (added) done.set(here, [...(done.get(here) ?? []), { batch, added, keys: wordKeys }]);
      await refresh(wordKeys);
    }),
    undo: () => run(async (here) => {
      const last = done.get(here)?.at(-1);
      if (!last) return;
      await rpc('word.undoAssumed', { batch: last.batch });
      done.set(here, done.get(here).filter((b) => b !== last));
      await refresh(last.keys);
    }),
    /** True just after a change made here, when all counts may have to be made again. */
    recent: () => busy || Date.now() - changedAt < 5000,
    summary: () => ({ left: busy ? 0 : keys().length, marked: list().at(-1)?.added ?? 0, busy, error: errorAt === where() ? error : '' }),
  };
}

/** The button and what it did, in one place. Elements stay the same, so a click is never lost to a redraw. */
export function createRestView({ rest, suffix = '' }) {
  let drawnAt = 0;
  const go = h('button.mark', { type: 'button', title: 'Words you looked up here stay new. So do words outside the rank range you set for underlines.', onclick: () => rest.mark() });
  const count = h('span');
  // It appears where the first button was, so a double click must not take everything back.
  const undo = h('button.undo', { type: 'button', onclick: () => { if (performance.now() - drawnAt > 600) rest.undo(); } }, 'Undo');
  const done = h('span.marked', { role: 'status' }, count, ' ', undo);
  const problem = h('span.problem', { role: 'status' });
  const el = h('div.rest', null, done, go, problem);
  const text = (node, value) => { if (node.textContent !== value) node.textContent = value; };
  return {
    el,
    draw() {
      const { left, marked, busy, error } = rest.summary();
      go.disabled = undo.disabled = busy;
      if (busy) return; // keep everything where it is, or it would fold up under the pointer
      if (marked && done.hidden) drawnAt = performance.now();
      done.hidden = !marked;
      text(count, `${n(marked)} marked known.`);
      go.hidden = !left;
      text(go, `Mark the ${marked ? 'next' : 'other'} ${n(left)} known${suffix}`);
      problem.hidden = !error;
      text(problem, error);
      el.hidden = !marked && !left && !error;
    },
  };
}
