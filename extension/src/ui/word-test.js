/** A few minutes of "do you know this word?", to mark all the easier words as known at once. */
import { h, sheet } from './shared/dom.js';
import { rpc } from './shared/rpc.js';
import { STEPS, estimate, fellOff, knownWords, roughly } from '../core/level-test.js';

const css = `
.wt{margin:10px 0 20px}
.wt .bar:last-child{margin-bottom:0}
.wt-top{display:flex;align-items:center;gap:14px;color:var(--muted);font-size:13px;font-variant-numeric:tabular-nums}
.wt-track{flex:1;height:4px;border-radius:9px;background:var(--raised);overflow:hidden}
.wt-track i{display:block;height:100%;background:var(--accent);border-radius:9px}
.wt-word{display:grid;place-content:center;justify-items:center;min-height:210px;text-align:center}
.wt-word .term{font:500 52px/1.35 var(--ja)}
.wt-word .reading{font:400 17px/1.5 var(--ja);color:var(--muted)}
.wt-word .meaning{margin-top:4px;max-width:46ch;font-size:15px}
.wt-word .sentence{font:400 19px/1.8 var(--ja);max-width:36ch;margin:6px 0 10px}
.wt-word .sentence b{font-weight:600;color:var(--accent)}
.wt-word .translation{margin-top:6px;max-width:46ch;font-size:13px;color:var(--muted)}
.wt-answers{display:grid;grid-template-columns:1fr 1fr;gap:10px}
.wt-answers .btn{height:46px;justify-content:center}
.wt kbd{font:500 12px/1 var(--ui);padding:3px 6px;border-radius:5px;border:1px solid currentColor;opacity:.65}
.wt-under{display:flex;justify-content:space-between;gap:10px;margin-top:8px}
.wt-big{font-size:21px;font-weight:600;margin:0 0 6px}
.wt-cut{display:flex;align-items:center;gap:14px;margin:16px 0 4px}
.wt-cut input[type=range]{flex:1;width:auto}
.wt-cut output{min-width:150px;font-variant-numeric:tabular-nums;color:var(--text)}
.wt-sample{font:400 16px/1.9 var(--ja);margin:4px 0 0}
.wt-sample span{display:inline-block;margin-right:16px}`;

const n = (v) => v.toLocaleString('en');

/** The sentence with the word picked out. A conjugated word matches without its last character. */
function marked(sentence, term) {
  for (const part of [term, term.slice(0, -1)]) {
    const at = part ? sentence.indexOf(part) : -1;
    if (at >= 0) return [sentence.slice(0, at), h('b', null, part), sentence.slice(at + part.length)];
  }
  return [sentence];
}

/** @param {{onDone?:Function}} o called after words were marked or taken back */
export function wordTest({ onDone } = {}) {
  const css1 = sheet(css);
  if (!document.adoptedStyleSheets.includes(css1)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, css1];
  const el = h('div.panel.wt');
  const line = h('p.msg', { role: 'status' });
  const say = (text, tone = '') => { line.className = `msg ${tone}`; line.textContent = text; };
  let test = null; // { questions, label }
  let answers = []; // {wordKey, rank, known}
  let open = false; // the meaning is showing
  const known = (yes) => answers.filter((a) => a.known === yes).map((a) => a.wordKey);

  function home() {
    test = null;
    removeEventListener('keydown', keys);
    const start = h('button.btn.main', { type: 'button', onclick: begin }, 'Start the test');
    const about = h('p.help', null, 'Already know a lot of Japanese? Answer up to 60 words, from common to rare. Then you can mark the easier words as known in one go, instead of one by one. You only need to do this once.');
    el.replaceChildren(about,
      h('p.help', { style: { 'margin-top': '8px' } }, 'You know a word if you would understand it while reading, without looking it up.'),
      h('div.bar', null, start), line);
    // Taken before, as far as its words are still marked: nothing left to do here.
    rpc('word.assumedBatches').then((batches) => {
      if (!start.isConnected || start.disabled || !batches.some((b) => b.source === 'test')) return;
      about.textContent = 'You have taken the word test. You don’t need to take it again.';
      start.className = 'btn quiet small';
      start.textContent = 'Take it again';
    }).catch(() => {});
  }

  async function begin(e) {
    const button = e.currentTarget;
    button.disabled = true;
    button.textContent = 'Choosing words…';
    say('');
    try {
      test = await rpc('level.start');
    } catch (error) { home(); say(error.message, 'bad'); return; }
    // This page can be newer than the background part of the extension, which then sends no sentences.
    if (test.questions.some((q) => !q.sentence)) { home(); say('The extension was updated. Reload it on chrome://extensions, then reload this page.', 'bad'); return; }
    answers = [];
    addEventListener('keydown', keys);
    ask();
  }

  function ask() {
    open = false;
    const { questions } = test;
    if (answers.length >= questions.length || fellOff(answers)) { result(); return; }
    const q = questions[answers.length];
    const more = h('div', { 'aria-live': 'polite' });
    const show = h('button.btn.quiet.small', { type: 'button', onclick: () => {
      open = true;
      show.remove();
      more.replaceChildren(...[h('div.reading', { lang: 'ja' }, q.reading), h('div.meaning', null, q.meaning), q.translation ? h('div.translation', null, q.translation) : null].filter(Boolean));
    } }, 'Show meaning');
    el.replaceChildren(
      h('div.wt-top', null, h('div.wt-track', null, h('i', { style: { width: `${(answers.length / questions.length) * 100}%` } })), `${answers.length + 1} of up to ${questions.length}`),
      h('div.wt-word', null, h('div.term', { lang: 'ja' }, q.shown ?? q.term), h('div.sentence', { lang: 'ja' }, marked(q.sentence, q.term)), more, show),
      h('div.wt-answers', null,
        h('button.btn', { type: 'button', onclick: () => answer(false) }, h('kbd', null, '←'), 'Don’t know it'),
        h('button.btn', { type: 'button', onclick: () => answer(true) }, 'Know it', h('kbd', null, '→'))),
      h('div.wt-under', null,
        h('button.btn.quiet.small', { type: 'button', disabled: !answers.length, onclick: back }, 'Go back'),
        h('button.btn.quiet.small', { type: 'button', onclick: () => (answers.length ? result() : home()) }, answers.length ? 'Stop here and see the result' : 'Cancel')));
  }
  function answer(yes) {
    const { wordKey, rank } = test.questions[answers.length];
    answers.push({ wordKey, rank, known: yes });
    ask();
  }
  function back() { if (answers.length) { answers.pop(); ask(); } }

  function keys(e) {
    if (!el.isConnected) { removeEventListener('keydown', keys); return; }
    if (e.metaKey || e.ctrlKey || e.altKey || e.repeat || /^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.nodeName)) return;
    const run = { ArrowRight: () => answer(true), k: () => answer(true), ArrowLeft: () => answer(false), n: () => answer(false), Backspace: back,
      ' ': open ? null : () => el.querySelector('.wt-word button')?.click() }[e.key.length === 1 ? e.key.toLowerCase() : e.key];
    if (!run) return;
    e.preventDefault();
    run();
  }

  async function result() {
    removeEventListener('keydown', keys);
    const mine = test;
    el.replaceChildren(h('p.help', null, 'Working it out…'));
    let steps;
    try {
      ({ steps } = await rpc('level.preview', { known: known(true), unknown: known(false) }));
    } catch (error) { home(); say(error.message, 'bad'); return; }
    if (test !== mine) return;
    const { cutoff, shareAt } = estimate(answers);
    const total = roughly(knownWords(steps, shareAt));
    const count = h('output');
    const sample = h('div');
    const slider = h('input', { type: 'range', min: 0, max: STEPS.length - 1, step: 1, 'aria-label': 'Mark words up to this rank', oninput: () => draw() });
    slider.value = STEPS.indexOf(cutoff);
    const go = h('button.btn.main', { type: 'button', onclick: async () => {
      go.disabled = slider.disabled = true;
      go.textContent = 'Marking…';
      try {
        const r = await rpc('level.apply', { upTo: steps[slider.value].upTo, known: known(true), unknown: known(false) });
        home();
        done(r);
      } catch (error) { say(error.message, 'bad'); slider.disabled = false; draw(); }
    } });
    const draw = () => {
      const s = steps[slider.value];
      count.textContent = s.upTo ? `Up to rank ${n(s.upTo)}` : 'None by rank';
      slider.setAttribute('aria-valuetext', count.textContent);
      sample.replaceChildren(...(s.upTo && s.sample.length ? [h('p.help', null, 'The rarest words that would be marked. If you don’t know most of these, move the slider left.'),
        h('p.wt-sample', { lang: 'ja' }, s.sample.map((t) => h('span', null, t)))] : []));
      go.disabled = !s.add;
      go.textContent = s.add ? `Mark ${n(s.add)} ${s.add === 1 ? 'word' : 'words'} known` : 'Nothing new to mark';
    };
    say('');
    el.replaceChildren(
      h('p.wt-big', null, answers.length < 8 ? 'Too few answers for an estimate' : `You know about ${n(total)} of the ${n(roughly(steps.at(-1).words))} most common words`),
      h('p.help', null, cutoff ? `In the ${mine.label} list. We suggest marking up to rank ${n(cutoff)}, where you should know at least 9 of 10 words. The rest stay new, and you can mark those as you read.`
        : answers.length < 8 ? 'Choose the rank yourself, or take the test again.' : 'Even among common words there are some you don’t know, so we suggest marking only the ones you just knew.'),
      h('div.wt-cut', null, slider, count), sample,
      h('p.help', { style: { 'margin-top': '10px' } }, 'Words you said you don’t know are left out, and words you know are included. Words you already saved don’t change.'),
      h('div.bar', null, go, h('button.btn', { type: 'button', onclick: () => { say(''); home(); } }, 'Not now')), line);
    draw();
  }

  function done({ batch, words, added }) {
    say(`${n(words)} ${words === 1 ? 'word is' : 'words are'} now known${added > words ? `, in ${n(added)} spellings` : ''}.`, 'good');
    const undo = h('button.btn.quiet.small', { type: 'button', onclick: async () => {
      undo.disabled = true;
      try { await rpc('word.undoAssumed', { batch }); home(); say('Taken back. Cards and definitions you added since then stay.', 'good'); } catch (error) { say(error.message, 'bad'); }
      onDone?.();
    } }, 'Undo');
    line.append(' ', undo);
    onDone?.();
  }

  home();
  return el;
}
