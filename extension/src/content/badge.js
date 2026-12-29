import { h, sheet } from '../ui/shared/dom.js';
import { tokens } from '../ui/shared/tokens.js';
import { alive } from '../ui/shared/rpc.js';
import { looksJapanese } from './text.js';
import { createRestView } from './rest-known.js';

const css = `
${tokens('.root')}
.root{position:fixed;left:14px;bottom:14px;display:flex;flex-direction:column-reverse;background:var(--bg);color:var(--text);font:400 13px/1.4 var(--ui);
  border:1px solid var(--line-strong);border-radius:15px;box-shadow:var(--shadow);pointer-events:auto;user-select:none}
button{font:inherit;color:inherit;background:none;border:0;margin:0;cursor:pointer;border-radius:999px}
button:focus-visible{outline:2px solid var(--accent)}
[hidden]{display:none!important}
.row{display:flex;align-items:center}
.main{padding:5px 12px 5px 2px;white-space:nowrap}
.main b{font-weight:650;font-variant-numeric:tabular-nums}
.more{display:none;color:var(--muted)}
.root:is(:hover,:has(:focus-visible)) .more{display:inline}
.rest{display:none;padding:5px 6px 5px 24px;border-bottom:1px solid var(--line);white-space:nowrap}
.root:is(:hover,:has(:focus-visible)) .rest{display:flex;flex-direction:column;align-items:flex-start;gap:3px}
.rest button{margin-left:-6px;padding:3px 9px;border-radius:8px;color:var(--accent);font-weight:600}
.rest button:hover{background:var(--accent-soft)}
.rest .undo{margin-left:2px}
.problem{color:var(--danger);white-space:normal;max-width:300px}
.close{padding:5px 6px 5px 10px;color:var(--faint)}
.close:hover{color:var(--text)}`;

const MIN_WORDS = 10; // fewer than this is not a Japanese page
const TRIES = [0, 1, 3, 7, 15, 30]; // seconds after arriving; some pages load their text late

/**
 * The share of known words, in a corner of the page. Counts by itself once per address.
 * @param {{analysis:{start:Function, summary:Function}, rest:object}} o rest: see rest-known.js
 */
export function createBadge({ analysis, rest, busy = () => false }) {
  let timer = 0;
  let waiting = null; // MutationObserver on a page without Japanese so far
  let url = '';
  let since = 0;
  let tried = 0;
  let closed = false; // until the page is loaded again
  let had = false;
  let theme = 'dark';
  let shown = '';
  const view = createRestView({ rest });
  const el = document.createElement('div');
  el.setAttribute('data-hotaru-overlay', '');
  for (const [k, v] of Object.entries({ all: 'initial', position: 'fixed', left: '0', bottom: '0', width: '0', height: '0', 'z-index': '2147483646' })) el.style.setProperty(k, v, 'important');
  const shadow = el.attachShadow({ mode: 'closed' });
  shadow.adoptedStyleSheets = [sheet(css)];
  // These stay for good: a new element under a resting pointer would fold up.
  const main = h('button.main', { type: 'button', title: 'Count again', onclick: () => { analysis.start(); tick(); } });
  const root = h('div.root', { 'data-theme': theme, lang: 'en' },
    // First and at the bottom, so it stays put when the rest unfolds to the right and above.
    h('div.row', null, h('button.close', { type: 'button', title: 'Hide until the page is reloaded', 'aria-label': 'Hide', onclick: () => { closed = true; stop(); } }, '×'), main),
    view.el);
  shadow.append(root);
  for (const type of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup']) el.addEventListener(type, (e) => e.stopPropagation());

  function draw(a) {
    const visible = a && !a.error && (a.running ? el.isConnected : a.all.words >= MIN_WORDS);
    if (!visible) { el.remove(); shown = ''; return; }
    const n = (v) => v.toLocaleString('en-US');
    const more = a.running ? '' : ` · ${n(a.all.known)} known, ${n(a.all.learning)} learning, ${n(a.all.new)} new`;
    const key = `${theme}|${a.running}|${a.all.percent}|${more}`;
    view.draw();
    if (key !== shown) {
      shown = key;
      root.dataset.theme = theme;
      main.replaceChildren(...(a.running ? ['Counting…'] : [h('b', null, `${a.all.percent}%`), ' known', h('span.more', null, more)]));
    }
    if (!el.isConnected) document.documentElement.append(el);
  }

  function tick() {
    if (!alive()) return stop();
    if (document.visibilityState !== 'visible') return undefined;
    const here = location.href.split('#')[0];
    let a = analysis.summary();
    // A new address, or all words changed (an import): count afresh.
    if (here !== url || (had && !a)) { url = here; since = Date.now(); tried = 0; }
    if (tried < TRIES.length && !busy() && Date.now() - since >= TRIES[tried] * 1000 && !a?.running && !(a?.all.words >= MIN_WORDS)) {
      tried++;
      if (looksJapanese(document.body?.textContent ?? '')) { analysis.start(); a = analysis.summary(); }
    }
    had = Boolean(a);
    return draw(a);
  }
  function stop() { clearInterval(timer); timer = 0; waiting?.disconnect(); waiting = null; el.remove(); shown = ''; }

  /** The clock only starts once the page shows Japanese; until then, only changes to the page are watched. */
  function run() {
    if (timer) return tick();
    if (!looksJapanese(document.body?.textContent ?? '')) {
      if (!waiting && document.body) {
        waiting = new MutationObserver((list) => {
          const japanese = list.some((m) => (m.type === 'characterData' ? looksJapanese(m.target.data) : [...m.addedNodes].some((n) => looksJapanese(n.textContent ?? ''))));
          if (japanese) run();
        });
        waiting.observe(document.body, { childList: true, characterData: true, subtree: true });
      }
      return undefined;
    }
    waiting?.disconnect();
    waiting = null;
    timer = setInterval(tick, 250);
    return tick();
  }

  return {
    shadow, // for our browser tests
    apply({ on, theme: look }) {
      theme = look;
      if (!on || closed) return stop();
      return run();
    },
    stop,
    /** Something was marked or taken back. */
    draw() { if (timer) tick(); },
  };
}
