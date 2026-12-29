/** Known, learning and new words over a whole video's subtitles, for the Subtitles menu. */
import { h } from '../ui/shared/dom.js';
import { countWords, tally } from './analysis.js';
import { createRest, createRestView, restOf } from './rest-known.js';

/** Speaker names and sound notes in brackets, such as （あけみ） or [音楽], are not said. Pure. */
export const spoken = (text) => text.replace(/[（(][^（()）]*[）)]|[［[][^［[\]］]*[\]］]/g, ' ').trim();

/** Whole percentages that add up to 100. A share that is not zero shows at least 1 where it can. Pure. */
export function shares({ words, known, learning, percent }) {
  const rest = 100 - percent;
  const open = words - known;
  if (!learning) return { known: percent, learning: 0, new: words ? rest : 0 };
  if (learning === open) return { known: percent, learning: rest, new: 0 };
  const part = Math.min(rest - 1, Math.max(1, Math.round((learning / words) * 100)));
  return { known: percent, learning: part, new: rest - part };
}

/** Words of the lines that were really shown, not of those skipped over. Pure. `lines`: word -> its lines; `starts`: start of each line */
export const heardIn = (lines, starts, heard) => [...lines].filter(([, at]) => at.some((i) => heard.has(starts[i]))).map(([key]) => key);

/**
 * @param {{rpc:Function, unique:()=>boolean, where:()=>string, label:()=>string, heard:()=>Set<number>, looked:()=>Set<string>, rankList:()=>string, underlined:(rank?:number)=>boolean, onStates:Function}} o
 *   `unique`: also show the line that counts each word once; `heard`: start times of the lines shown so far
 */
export function createVideoCount({ rpc, unique, where, label, heard, looked, rankList, underlined, onStates }) {
  const numbers = h('div', { role: 'status' });
  const rest = createRest({
    rpc, source: 'video', where, label, onStates, onChange: () => draw(),
    keys: () => (run && !run.running && !run.error ? restOf(heardIn(run.lines, run.starts, heard()), run.states, looked(), (key) => underlined(run.ranks[key])) : []),
  });
  const view = createRestView({ rest, suffix: ', in the lines so far' });
  const el = h('div.count', { hidden: true }, numbers, view.el);
  let run = null;

  function draw() {
    el.hidden = !run;
    if (!run) return;
    view.draw();
    if (run.running) { numbers.replaceChildren('Counting words…'); return; }
    if (run.error) { numbers.replaceChildren('The words could not be counted. Open this menu again to retry.'); return; }
    const { all, unique: once } = tally(run.seen, run.states);
    if (!all.words) { numbers.replaceChildren('No words to count in these subtitles.'); return; }
    const a = shares(all);
    const o = shares(once);
    numbers.replaceChildren(
      h('div.main', null, h('b', null, `Known ${a.known}%`), ' · ', h('b', null, `Learning ${a.learning}%`), ` · New ${a.new}%`),
      ...(unique() ? [h('div', null, `Each word once: known ${o.known}% · learning ${o.learning}%`)] : []));
  }

  return {
    el,
    draw,
    /** Count these lines, unless that is done or under way already. */
    show(cues) {
      if (run?.cues === cues && !run.error) return;
      if (!cues.length) { run = null; draw(); return; }
      const mine = run = { cues, running: true, error: '', seen: new Map(), states: {}, changed: {}, lines: new Map(), ranks: {}, starts: [] };
      draw();
      const lines = cues.map((c) => ({ at: c.startMs, text: spoken(c.text) })).filter((c) => c.text);
      mine.starts = lines.map((c) => c.at);
      countWords(lines.map((c) => c.text), { rpc, ranks: rankList(), stopped: () => run !== mine, later: false })
        .then(({ seen, states, lines: found, ranks }) => { mine.seen = seen; mine.lines = found; mine.ranks = ranks; mine.states = { ...states, ...mine.changed }; })
        .catch((e) => { mine.error = String(e?.message ?? e); })
        .finally(() => { mine.running = false; if (run === mine) draw(); });
    },
    /** A word changed: the numbers follow without counting again. */
    update(states) {
      if (!run) return;
      Object.assign(run.running ? run.changed : run.states, states);
      if (!run.running) draw();
    },
    /** The video went on: more lines have been heard. */
    follow: () => { if (run) view.draw(); },
    clear() { run = null; draw(); },
  };
}
