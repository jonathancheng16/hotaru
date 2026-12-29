import { h } from './shared/dom.js';
import { rpc } from './shared/rpc.js';

const SOURCE = { page: 'Rest of a page', video: 'Rest of a video', test: 'Word test', import: 'Import' };

/** Everything that was added in bulk, each with its own way back. */
export function bulkList() {
  const el = h('div');
  const line = h('p.msg', { role: 'status' });
  const say = (text, tone = '') => { line.className = `msg ${tone}`; line.textContent = text; };
  let all = false;
  async function undo(b, button) {
    button.disabled = true;
    try {
      const { removed } = await rpc('word.undoAssumed', { batch: b.batch });
      say(`${removed.toLocaleString('en')} words taken back. Cards and definitions you added since then stay.`, 'good');
    } catch (e) { say(e.message, 'bad'); }
    await draw();
  }
  async function draw() {
    let list;
    try { list = await rpc('word.assumedBatches'); } catch (e) { say(e.message, 'bad'); return; }
    const shown = all ? list : list.slice(0, 5);
    el.replaceChildren(...(list.length || line.textContent ? [h('h2', null, 'Words added in bulk')] : []),
      ...(list.length ? [h('p.help', null, 'These count as known (or learning) although you never marked them one by one. The popup says “Assumed known”. Undo takes a whole group back.'),
        h('div.list', null, shown.map((b) => h('div.item', null,
          h('div.grow', null, h('div', null, `${b.words.toLocaleString('en')} words ${b.as === 'known' ? 'known' : 'learning'}`),
            h('div.sub', null, [SOURCE[b.source] ?? b.source, b.label, new Date(b.at).toLocaleDateString('en', { day: 'numeric', month: 'short', year: 'numeric' })].filter(Boolean).join(' · '))),
          h('button.btn.quiet.small', { type: 'button', onclick: (e) => undo(b, e.currentTarget) }, 'Undo')))),
        shown.length < list.length ? h('div.bar', null, h('button.btn.small', { type: 'button', onclick: () => { all = true; draw(); } }, `Show all ${list.length}`)) : null].filter(Boolean) : []), line);
  }
  draw();
  return { el, draw };
}
