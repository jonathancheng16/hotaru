import { h, sheet } from '../ui/shared/dom.js';
import { EDITABLE, TREE_TAGS, findTarget } from '../core/card-edit.js';
import { ankiFurigana } from './text.js';

/**
 * The form for changing a card by hand: one that was made (in Anki, or waiting for it), or a draft that is
 * looked over before it is sent. It shows what is on the note in Anki now and hands back only the parts
 * that were changed.
 */

const LABELS = { word: 'Word', reading: 'Reading', sentence: 'Sentence', definition: 'Definition', translation: 'Translation', notes: 'Notes' };
/** Sounds, Anki's own tags and formulas can't be shown as text, so they would be lost. */
const SPECIAL = /\[(?:sound|anki):|\\[([]/i;

const css = `
.editor{position:fixed;left:50%;top:50%;transform:translate(-50%,-50%);display:flex;flex-direction:column;width:min(620px,calc(100% - 24px));
  max-height:calc(100% - 24px);pointer-events:auto;overflow:hidden;background:var(--bg);border:1px solid var(--line-strong);border-radius:13px;box-shadow:var(--shadow)}
.editor h2{flex:none;margin:0;padding:12px 18px 8px;font:600 1em/1.4 var(--ui)}
.editor .fields{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:2px 18px 14px;display:flex;flex-wrap:wrap;gap:10px 12px;
  scrollbar-width:thin;scrollbar-color:var(--line-strong) transparent}
.editor .f{flex:1 1 100%;min-width:0;display:flex;flex-direction:column;gap:3px}
.editor .f.half{flex:1 1 40%}
.editor .f>span{font-size:.75em;font-weight:500;color:var(--muted)}
.editor input,.editor textarea,.editor .rich{width:100%;margin:0;padding:6px 10px;font:inherit;line-height:1.5;color:var(--text);background:var(--sunken);
  border:1px solid var(--line-strong);border-radius:8px;user-select:text;cursor:text}
.editor textarea{resize:vertical;field-sizing:content;min-height:2.6em;max-height:9em}
.editor .rich{max-height:13em;overflow-y:auto;white-space:pre-wrap;overflow-wrap:anywhere}
.editor :is(input,textarea,.rich):focus{outline:none;border-color:var(--accent)}
.editor .rich [data-c~=pos],.editor .rich [data-c~=dict],.editor .rich [data-c~=sense-notes]{font-size:.8em;color:var(--muted)}
.editor .rich [data-c~=guessed]{font-size:.8em;color:var(--tracking)}
.editor .rich [data-miner]{margin-top:.7em}
.editor .rich :is(ol,ul){margin:0;padding-left:1.4em;white-space:normal}
.editor .rich li{white-space:pre-wrap}
.editor .locked{padding:6px 10px;color:var(--muted);font-size:.875em;border:1px dashed var(--line-strong);border-radius:8px}
.editor .media{flex:1 1 100%;display:flex;align-items:center;gap:12px;color:var(--muted);font-size:.8125em}
.editor canvas{height:92px;border-radius:7px;border:1px solid var(--line)}
.editor .end{flex:none;display:flex;align-items:center;gap:6px;min-height:46px;padding:6px 12px;border-top:1px solid var(--line);font-size:.875em}
.editor .say{padding:0 6px}
`;

// ------------------------------------------------------------ field HTML to what the form shows

const parse = (html) => new DOMParser().parseFromString(html, 'text/html').body;

/**
 * Field HTML as plain text, with the place of its one bold part.
 * @returns {{text:string, bold:[number,number]}|null} null when something in it would be lost
 */
export function fieldText(html) {
  if (SPECIAL.test(html)) return null;
  let text = '';
  const bold = [];
  const read = (el) => {
    for (const n of el.childNodes) {
      if (n.nodeType === Node.TEXT_NODE) { text += n.data.replace(/\s*\n\s*/g, ' '); continue; }
      if (n.nodeType !== Node.ELEMENT_NODE) continue;
      if (n.attributes.length || !['BR', 'DIV', 'P', 'SPAN', 'B'].includes(n.nodeName)) return false;
      if (n.nodeName === 'BR') { text += '\n'; continue; }
      if (/^(DIV|P)$/.test(n.nodeName) && text && !text.endsWith('\n')) text += '\n';
      const at = text.length;
      if (read(n) === false) return false;
      if (n.nodeName === 'B') bold.push([at, text.length]);
    }
    return true;
  };
  if (read(parse(html)) === false || bold.length > 1) return null;
  return { text, bold: bold[0] ?? [0, 0] };
}

/**
 * An element's content as the tree of core/card-edit.js.
 * @param {string} cls attribute that holds the class names
 * @param {boolean} strict give null when something would be lost, instead of leaving it out
 */
function readTree(el, cls, strict) {
  const out = [];
  for (const n of el.childNodes) {
    if (n.nodeType === Node.TEXT_NODE) {
      const text = strict ? n.data.replace(/\s*\n\s*/g, ' ') : n.data;
      if (text) out.push(text);
      continue;
    }
    if (n.nodeType !== Node.ELEMENT_NODE) continue;
    const tag = n.nodeName.toLowerCase();
    const extra = n.getAttribute('data-miner');
    const known = TREE_TAGS.has(tag);
    if (strict && (!known || [...n.attributes].some((a) => a.name !== cls && a.name !== 'data-miner' && !(extra && a.name === 'style')))) return null;
    const kids = readTree(n, cls, strict);
    if (!kids) return null;
    if (!known) { out.push(...kids); continue; }
    out.push({ tag, ...(n.getAttribute(cls) && { cls: n.getAttribute(cls) }), ...(extra && { extra }), kids });
  }
  return out;
}
export const fieldTree = (html) => (SPECIAL.test(html) ? null : readTree(parse(html), 'class', true));

const drawTree = (nodes) => nodes.map((n) => (typeof n === 'string' ? n : h(n.tag, { 'data-c': n.cls, 'data-miner': n.extra }, drawTree(n.kids))));

/** Drawn, not loaded, so the page's rules for pictures don't matter. */
async function drawPicture(canvas, { base64, mime }) {
  const bitmap = await createImageBitmap(new Blob([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], { type: mime ?? 'image/jpeg' }));
  canvas.height = 184;
  canvas.width = Math.round((bitmap.width / bitmap.height) * 184);
  canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
}

// ------------------------------------------------------------ the form

/** @param {{host:import('./host.js').Host, rpc:Function}} o */
export function createCardEditor({ host, rpc }) {
  host.shadow.adoptedStyleSheets = [...host.shadow.adoptedStyleSheets, sheet(css)];
  let form = null;
  let last = Promise.resolve();

  /** What was changed, or {} */
  async function changes({ word, inputs, before }) {
    const now = Object.fromEntries(Object.entries(inputs).map(([name, el]) => [name, name === 'definition' ? readTree(el, 'data-c', false) : el.value]));
    const edit = {};
    for (const [name, value] of Object.entries(now)) if (JSON.stringify(value) !== JSON.stringify(before[name])) edit[name] = value;
    if (edit.sentence === undefined && edit.reading === undefined) return edit;
    const sentence = now.sentence ?? before.sentence ?? '';
    const term = now.word ?? word;
    const [start, end] = findTarget(before.sentence ?? '', before.target, sentence, term);
    if (edit.sentence !== undefined) Object.assign(edit, { sentenceStart: start, sentenceEnd: end });
    if (sentence) {
      const { tokens: [tokens] } = await rpc('dict.tokenize', { texts: [sentence] });
      edit.sentenceFurigana = ankiFurigana(tokens, { start, end, term, reading: now.reading ?? '' });
    }
    return edit;
  }

  const dirty = () => Object.entries(form.inputs).some(([name, el]) =>
    JSON.stringify(name === 'definition' ? readTree(el, 'data-c', false) : el.value) !== JSON.stringify(form.before[name]));

  function build(view, isDraft) {
    const inputs = {};
    const before = { target: [0, 0] };
    const fields = EDITABLE.filter((name) => typeof view.html[name] === 'string').map((name) => {
      const html = view.html[name];
      const half = name === 'word' || name === 'reading' ? '.half' : '';
      const label = (el) => h(`${name === 'definition' ? 'div' : 'label'}.f${half}`, null, h('span', null, LABELS[name]), el);
      if (name === 'definition') {
        const tree = fieldTree(html);
        if (!tree) return label(h('div.locked', null, 'This has formatting or media added in Anki. Change it there, so nothing is lost.'));
        inputs.definition = h('div.rich', { contenteditable: 'plaintext-only', role: 'textbox', 'aria-multiline': 'true', 'aria-label': LABELS[name], spellcheck: 'false' }, drawTree(tree));
        before.definition = readTree(inputs.definition, 'data-c', false);
        return label(inputs.definition);
      }
      const field = fieldText(html);
      if (!field) return label(h('div.locked', null, 'This has formatting or media added in Anki. Change it there, so nothing is lost.'));
      const el = inputs[name] = half ? h('input', { type: 'text', lang: 'ja', spellcheck: 'false' }) : h('textarea', { rows: 1, spellcheck: 'false', lang: name === 'sentence' ? 'ja' : null });
      el.value = field.text;
      before[name] = el.value;
      if (name === 'sentence') before.target = field.bold;
      return label(el);
    });
    let media = null;
    if (view.picture || view.sound) {
      const canvas = view.picture ? h('canvas') : null;
      if (canvas) drawPicture(canvas, view.picture).catch(() => canvas.remove());
      media = h('div.media', null, canvas, view.picture && view.sound ? 'Picture and sound are on the card.' : view.picture ? 'No sound on the card.' : 'Sound is on the card, but no picture.');
    }
    const end = h('div.end');
    const el = h('div.editor', { role: 'dialog', 'aria-label': 'Edit card' }, h('h2', null, isDraft ? 'Check the card before it is added' : 'Edit card'), h('div.fields', null, media, fields), end);
    return { el, end, inputs, before, isDraft };
  }

  function foot(say, tone, busy = false) {
    form.end.replaceChildren(h(`div.say${tone ? `.${tone}` : ''}`, { role: 'status' }, say ?? ''),
      h('button.act', { type: 'button', disabled: busy, onclick: () => cancel(true) }, 'Cancel'),
      h('button.act.main', { type: 'button', disabled: busy, onclick: () => save() }, form.isDraft ? 'Add card' : 'Save'));
  }

  function finish(result) {
    const { el, done } = form;
    form = null;
    el.remove();
    host.unmount();
    done(result);
  }

  function cancel(sure = false) {
    if (!form || form.busy) return;
    if (!sure && !form.warned && dirty()) { form.warned = true; foot('Press Escape again to drop your changes.'); return; }
    finish(null);
  }

  async function save() {
    if (!form || form.busy) return;
    const f = form;
    if (f.inputs.word && !f.inputs.word.value.trim()) { foot('A card needs a word.', 'bad'); f.inputs.word.focus(); return; }
    f.busy = true;
    foot('Saving…', '', true);
    try {
      const edit = await changes(f);
      if (f.isDraft) { finish({ edit }); return; }
      if (!Object.keys(edit).length) { finish(null); return; }
      const result = await rpc('card.edit', { cardId: f.cardId, edit });
      if (!result.ok) throw new Error(result.error);
      finish(result);
    } catch (e) {
      f.busy = false;
      foot(e.message || 'The card could not be changed.', 'bad');
    }
  }

  async function run({ cardId, draft, onEdit }) {
    const view = await rpc('card.forEdit', draft ? { draft: { ...draft, audio: undefined, image: undefined, wordAudio: undefined } } : { cardId });
    if (draft) Object.assign(view, { picture: draft.image, sound: Boolean(draft.audio) });
    const word = draft?.term ?? view.word;
    return new Promise((done) => {
      form = { ...build(view, Boolean(draft)), cardId, word, done };
      onEdit?.(true);
      foot(view.waiting ? 'Anki is not answering. Your changes go there later.' : '');
      host.root.insertBefore(form.el, host.toasts);
      host.mount();
      const first = form.inputs.definition ?? Object.values(form.inputs)[0];
      first?.focus({ preventScroll: true });
    }).finally(() => onEdit?.(false));
  }

  return {
    get open() { return Boolean(form); },
    /**
     * Give `cardId` for a card that exists, or `draft` for one that is still to be sent. One form at a time.
     * @param {{cardId?:string, draft?:object, onEdit?:(open:boolean)=>void}} o
     * @returns {Promise<object|null>} for a card what card.edit answered, for a draft {edit}; null = nothing changed, or cancelled
     */
    show(o) {
      const result = last.then(() => run(o));
      last = result.catch(() => {});
      return result;
    },
    /** @returns {boolean|'typing'} 'typing': keep the key from the page, but let the browser type it */
    key(e) {
      if (!form) return false;
      const inside = e.target === host.el;
      if (e.type !== 'keydown' || e.isComposing) return inside ? 'typing' : false;
      if (e.key === 'Escape') { cancel(); return true; }
      if (!inside) return false;
      const at = host.shadow.activeElement;
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey || at?.nodeName === 'INPUT')) { save(); return true; }
      return 'typing';
    },
  };
}
