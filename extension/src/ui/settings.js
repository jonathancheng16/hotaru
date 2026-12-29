import { h, add, sheet } from './shared/dom.js';
import { icon } from './shared/icons.js';
import { rpc } from './shared/rpc.js';
import { tokens } from './shared/tokens.js';
import { NEW_COLORS, patchFor, readPath, siteOf, withDefaults } from './shared/settings.js';
import { hasRange, listsFor } from '../core/frequency.js';
import { popupCss } from '../content/popup-css.js';
import { Popup } from '../content/popup.js';
import { SAMPLE } from './sample.js';
import { addDictionary } from './add-dictionary.js';
import { addFrequency } from './add-frequency.js';
import { wordTest } from './word-test.js';
import { importWords } from './import-words.js';
import { bulkList } from './bulk-list.js';

document.adoptedStyleSheets = [sheet(tokens('body'))];

let settings = withDefaults({});
const main = h('main');
const saved = h('div.saved', { role: 'status' }, icon('check', 14), 'Saved');
let savedTimer = 0;

async function save(path, value) {
  try {
    settings = await rpc('settings.set', { patch: typeof path === 'string' ? patchFor(path, value) : path });
    saved.classList.add('on');
    clearTimeout(savedTimer);
    savedTimer = setTimeout(() => saved.classList.remove('on'), 1400);
  } catch (e) {
    alert(`Not saved: ${e.message}`);
  }
  look();
  update();
}
const look = () => { document.body.dataset.theme = settings.popup.theme; };

/** Parts of the open page that follow the settings. */
let watchers = [];
const update = () => { for (const w of watchers) w(); };
const watch = (fn) => { watchers.push(fn); fn(); };

// ---------------------------------------------------------------- controls

function toggle(path) {
  const el = h('input.switch', { type: 'checkbox', role: 'switch', onchange: () => save(path, el.checked) });
  watch(() => { el.checked = readPath(settings, path); });
  return el;
}
function choice(path, options) {
  const box = h('div.seg', { role: 'group' }, options.map(([value, label]) =>
    h('button', { type: 'button', 'data-value': value, onclick: () => save(path, value) }, label)));
  watch(() => { for (const b of box.children) b.setAttribute('aria-pressed', String(b.dataset.value === String(readPath(settings, path)))); });
  return box;
}
function swatches(path) {
  const box = h('div.swatches', { role: 'group', 'aria-label': 'Color for new words' }, Object.entries(NEW_COLORS).map(([value, c]) =>
    h('button', { type: 'button', 'data-value': value, title: c.label, 'aria-label': c.label, style: { '--c': c.page }, onclick: () => save(path, value) })));
  watch(() => { for (const b of box.children) b.setAttribute('aria-pressed', String(b.dataset.value === readPath(settings, path))); });
  return box;
}
function slider(path, { min, max, step = 1, show = (v) => v }) {
  const out = h('output');
  const el = h('input', { type: 'range', min, max, step,
    oninput: () => { out.textContent = show(Number(el.value)); preview(path, Number(el.value)); },
    onchange: () => save(path, Number(el.value)) });
  watch(() => { el.value = readPath(settings, path); out.textContent = show(Number(el.value)); });
  return [el, out];
}
let preview = () => {};
function listField(path, placeholder) {
  const el = h('input', { type: 'text', placeholder, onchange: () => save(path, el.value.split(/[,、\s]+/).filter(Boolean)) });
  watch(() => { if (document.activeElement !== el) el.value = readPath(settings, path).join(', '); });
  return el;
}
/** A single key for a video shortcut. */
function keyField(name) {
  const el = h('button.keycap', { type: 'button', onclick: () => { el.classList.add('listen'); el.textContent = '…'; },
    onblur: () => { el.classList.remove('listen'); update(); },
    onkeydown: (e) => {
      if (!el.classList.contains('listen')) return;
      e.preventDefault();
      if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return;
      el.classList.remove('listen');
      if (e.key === 'Escape') return update();
      if (e.key === 'Backspace' || e.key === 'Delete') return save({ keys: { [name]: '' } });
      const key = e.key.toLowerCase();
      const patch = { [name]: key };
      for (const [other, k] of Object.entries(settings.keys)) if (other !== name && k === key) patch[other] = '';
      save({ keys: patch });
    } });
  watch(() => { const k = settings.keys[name]; el.textContent = !k ? 'None' : k === ' ' ? 'Space' : k.length === 1 ? k.toUpperCase() : k; });
  return el;
}

const seconds = (v) => `${(v / 1000).toFixed(2)} s`;
const ms = (v) => (v ? `${v} ms` : 'None');
const button = (label, run, { cls = '', message, busy } = {}) => {
  const el = h(`button.btn${cls}`, { type: 'button', onclick: async () => {
    el.disabled = true;
    const text = el.textContent;
    if (busy) el.textContent = busy;
    try { await run(); } catch (e) { message?.(e.message, 'bad'); } finally { el.disabled = false; el.textContent = text; }
  } }, label);
  return el;
};
/** A line that reports what happened. */
function messageLine() {
  const el = h('p.msg', { role: 'status' });
  return { el, say(text, tone = '') { el.className = `msg ${tone}`; el.textContent = text; } };
}

// ---------------------------------------------------------------- pages

const row = (label, help, control, more = {}) => ({ label, help, control, ...more });
const heading = (title, help) => ({ title, help });

const PAGES = [
  { id: 'general', name: 'General', icon: 'sliders', lead: 'How look-ups start and what gets colored. Changes save by themselves.', items: [
    heading('Looking up words'),
    row('Start a look-up by', 'Shift and click keep the popup open until you click elsewhere. On subtitles, pointing is always enough.', () => choice('popup.trigger', [['hover', 'Hovering'], ['shift', 'Shift + hover'], ['click', 'Clicking']])),
    row('Wait before showing', 'A short wait keeps popups away while the pointer only passes by.', () => slider('popup.delayMs', { min: 0, max: 600, step: 20, show: ms })),
    row('Look up words inside the popup', 'Works on Japanese in definitions and examples.', () => choice('popup.nested', [['shift', 'With Shift'], ['pause', 'On pause'], ['off', 'Off']])),
    heading('Word colors', 'Underlines on pages and subtitles show where each word stands. Known and ignored words stay plain.'),
    row('Color words', 'Colors only what is on screen and never changes the page itself.', () => toggle('colors.enabled')),
    row('New words', 'Underline words you don’t know yet.', () => toggle('colors.new'), { needs: 'colors.enabled', words: 'unknown' }),
    row('Only underline new words ranked', 'Rank 1 is the most common word. Leave a box empty for no limit. The other new words are still new, they just stay plain.', () => rangeField(), { needs: 'colors.enabled', words: 'frequency rank range unknown rare common limit underline' }),
    row('Color for new words', 'Used on pages and in the extension’s subtitles.', () => swatches('colors.newColor'), { needs: 'colors.enabled', words: 'red blue purple pink gray unknown underline' }),
    row('Learning', 'Amber underline: some definitions are covered, not all.', () => toggle('colors.tracking'), { needs: 'colors.enabled' }),
    row('All in flashcards', 'Green dotted underline.', () => toggle('colors.covered'), { needs: 'colors.enabled' }),
    row('Percentage on pages', 'A small label in the corner of Japanese pages: how many of the words you know.', () => toggle('pagePercent'), { words: 'percent known label analysis' }),
    heading('Sites that are switched off', 'Switch a site off or on from the toolbar button while you are on it.'),
    { custom: () => siteList('sites.off', 'Every site is on.'), words: 'sites off disabled block' },
    heading('Sites without word colors'),
    { custom: () => siteList('sites.colorsOff', 'No sites in this list.'), words: 'sites colors off' },
  ] },
  { id: 'popup', name: 'Popup', icon: 'popup', wide: true, lead: 'What you see when you point at a word.', side: () => scene(), items: [
    row('Colors', 'Automatic follows your computer. Over video, automatic is always dark.', () => choice('popup.theme', [['dark', 'Dark'], ['light', 'Light'], ['auto', 'Automatic']])),
    row('Text size', '', () => slider('popup.fontSize', { min: 12, max: 24, show: (v) => `${v} px` })),
    row('Width', '', () => slider('popup.width', { min: 320, max: 720, step: 10, show: (v) => `${v} px` })),
    row('Greatest height', 'Longer entries scroll.', () => slider('popup.maxHeight', { min: 240, max: 800, step: 10, show: (v) => `${v} px` })),
    row('Show an example sentence', 'One for each definition, where the dictionary has it.', () => toggle('popup.examples')),
    row('Show how often you looked a word up', 'More under Look-up counter.', () => toggle('lookupCount.showInPopup')),
    row('Close after making a card', 'On video, the popup leaves once the card is saved.', () => toggle('popup.closeAfterCard')),
  ] },
  { id: 'dictionaries', name: 'Dictionaries', icon: 'book', lead: 'Jitendex, a Japanese-English dictionary, comes with Hotaru. Add any others you have. The order here is the order in the popup.', items: [
    { custom: () => dictionaryList(), words: 'dictionary order jitendex monolingual tracking count against master add import yomitan zip remove' },
    heading('Frequency lists', 'The popup shows how common a word is in each list you switch on. 1 is the most common word. The ten built-in lists are from Jiten.'),
    { custom: () => frequencyLists(), words: 'frequency rank lists jiten drama anime movies youtube novel manga games add import yomitan zip jpdb bccwj own remove common rare' },
  ] },
  { id: 'anki', name: 'Anki', icon: 'card', lead: 'Cards go to Anki through the AnkiConnect add-on. If Anki is closed they wait here and are sent later.', items: [
    { custom: () => ankiPage(), words: 'connection deck note type fields mapping test card create ankiconnect' },
    heading('Making cards'),
    row('Tags', 'Added to every card. Separate them with commas.', () => listField('anki.tags', 'hotaru')),
    row('Ask before a second card', 'Another meaning of the same word is not a repeat.', () => choice('anki.duplicateScope', [['definition', 'Same meaning'], ['word', 'Same word'], ['none', 'Never']])),
    row('Check each card before it is added', 'The edit form opens first, and nothing goes to Anki until you press Add card. Off: one click adds the card, and Edit changes it afterwards.', () => toggle('anki.editFirst')),
    row('Known after', 'When a card reaches this interval in Anki, its definition counts as known.', () => slider('anki.knownIntervalDays', { min: 7, max: 90, show: (v) => `${v} days` })),
    row('Word recordings from JapanesePod101', 'When a card has no sound from a video, or you press play on a word, Hotaru downloads a recording from JapanesePod101. This sends the word and its reading to JapanesePod101.', () => toggle('audio.wordRecordings'), { words: 'sound audio pronunciation privacy' }),
    { custom: () => linkedCards(), words: 'connect cards another app old existing link' },
    { custom: () => ankiSync(), words: 'update progress from anki sync deleted cards interval' },
    { custom: () => queueList(), words: 'waiting cards queue retry send' },
  ] },
  { id: 'words', name: 'Word list', icon: 'list', lead: 'Your words are stored on this computer. Take them out in any format, whenever you like.', items: [
    { custom: () => wordList(), words: 'import another app file spreadsheet export excel csv backup restore automatic known words test level anki deck paste text list bulk undo' },
  ] },
  { id: 'counter', name: 'Look-up counter', icon: 'eye', lead: 'Counts how many times you have looked each word up, for as long as you use the extension.', items: [
    row('Count look-ups', 'A word counts once its popup has been open for a moment, so passing over it does not. When off, earlier counts are kept.', () => toggle('lookupCount.enabled')),
    row('Show the count in the popup', '', () => toggle('lookupCount.showInPopup')),
    { custom: () => counter(), words: 'reset counts most looked up words' },
  ] },
  { id: 'video', name: 'Video', icon: 'subtitles', lead: 'Subtitles you can point at, on YouTube and Netflix.', items: [
    row('Show our subtitles', 'Uses the Japanese subtitles the site already has.', () => toggle('video.enabled')),
    row('Pause while pointing at a word', 'Playback goes on when you move away, unless you paused it yourself.', () => toggle('video.pauseOnHover'), { needs: 'video.enabled' }),
    row('Hide the site’s own subtitles', 'Only while ours are showing.', () => toggle('video.hideNative'), { needs: 'video.enabled' }),
    row('Readings above kanji', '', () => choice('furigana', [['hover', 'On hover'], ['always', 'Always'], ['off', 'Off']])),
    row('Subtitle size', '', () => slider('video.fontScale', { min: 0.6, max: 2, step: 0.05, show: (v) => `${Math.round(v * 100)}%` }), { needs: 'video.enabled' }),
    row('Height above the bottom', '', () => slider('video.bottom', { min: 2, max: 80, show: (v) => `${v}%` }), { needs: 'video.enabled' }),
    row('Dark plate behind the text', '', () => slider('video.background', { min: 0, max: 1, step: 0.02, show: (v) => `${Math.round(v * 100)}%` }), { needs: 'video.enabled' }),
    row('Also count each word once', 'The Subtitles button on the player shows how much of a video you know, counting a word every time it is said. That tells you how much you can follow. Turn this on to add a line that counts each different word once, which tells you how much of its vocabulary you know.', () => toggle('video.countUnique'), { needs: 'video.enabled', words: 'percent percentage known learning unique repeated analysis' }),
    row('Other sites', 'Also use our subtitles on pages whose video carries its own subtitle tracks.', () => toggle('video.otherSites'), { needs: 'video.enabled' }),
    heading('Sound on cards'),
    row('Extra sound before the line', '', () => slider('audio.padBeforeMs', { min: 0, max: 1500, step: 50, show: seconds })),
    row('Extra sound after the line', '', () => slider('audio.padAfterMs', { min: 0, max: 1500, step: 50, show: seconds })),
    row('Replay a line if its sound was missed', 'Only happens when you jumped into the middle of a line.', () => toggle('audio.allowReplay')),
  ] },
  { id: 'shortcuts', name: 'Shortcuts', icon: 'keyboard', lead: 'Click a key to change it. Backspace clears it.', items: [
    heading('While watching'),
    row('Previous line', '', () => keyField('previous')),
    row('Hear the line again', '', () => keyField('repeat')),
    row('Next line', '', () => keyField('next')),
    row('Card for this line', 'Takes the word you are pointing at, or else the first new word, with its likeliest definition. The card is marked as a guess until you confirm it.', () => keyField('mine')),
    row('Our subtitles on or off', '', () => keyField('overlay')),
    { custom: () => fixedKeys(), words: 'popup keys number escape known dismiss undo browser shortcuts' },
  ] },
];

// ---------------------------------------------------------------- page parts

function siteList(path, empty) {
  const box = h('div');
  watch(() => {
    const list = readPath(settings, path);
    box.replaceChildren(list.length ? h('div.list', null, list.map((site) => h('div.item', null, h('span.grow', null, site),
      h('button.btn.quiet.small', { type: 'button', onclick: () => save(path, readPath(settings, path).filter((s) => s !== site)) }, 'Remove')))) : h('p.help', null, empty));
  });
  const input = h('input', { type: 'text', placeholder: 'example.com', 'aria-label': 'Site to add' });
  const addSite = () => {
    const site = siteOf(input.value.includes('://') ? input.value : `https://${input.value.trim()}`);
    if (!site) return;
    input.value = '';
    save(path, [...readPath(settings, path), site]);
  };
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') addSite(); });
  return [box, h('div.bar', null, input, h('button.btn', { type: 'button', onclick: addSite }, 'Add'))];
}

/** From rank … to rank … in one list. 0 is stored for an empty box. */
function rangeField() {
  const box = (path, label, placeholder) => {
    const el = h('input', { type: 'number', min: 1, max: 1000000, step: 1, placeholder, 'data-label': label, style: { width: '104px' }, onchange: () => {
      const n = Math.max(0, Math.round(Number(el.value) || 0));
      const { rangeFrom, rangeTo } = settings.colors;
      const next = { rangeFrom, rangeTo, [path]: n };
      // Typed the wrong way round: swap them.
      if (next.rangeFrom && next.rangeTo && next.rangeFrom > next.rangeTo) [next.rangeFrom, next.rangeTo] = [next.rangeTo, next.rangeFrom];
      save({ colors: next });
    } });
    watch(() => { el.value = settings.colors[path] || ''; });
    return el;
  };
  const list = h('select', { 'data-label': 'Frequency list for the underlines', onchange: () => save('colors.rangeList', list.value) });
  watch(() => {
    list.replaceChildren(...listsFor(settings).map((l) => h('option', { value: l.id, title: l.about }, l.label)));
    list.value = settings.colors.rangeList; list.style.opacity = hasRange(settings.colors) ? '' : '.6';
  });
  return [box('rangeFrom', 'From rank', 'any'), 'to', box('rangeTo', 'To rank', 'any'), 'in', list];
}

function frequencyLists() {
  const el = h('div.list');
  const line = messageLine();
  let asked = ''; // the added list whose Remove button was pressed once
  const remove = async (l) => {
    if (asked !== l.id) { asked = l.id; draw(); return; }
    asked = '';
    try { settings = await rpc('freq.remove', { id: l.id }); line.say(`${l.label} was removed. Your words and cards are unchanged.`); update(); } catch (e) { line.say(e.message, 'bad'); }
  };
  const draw = () => el.replaceChildren(...listsFor(settings).map((l) => {
    const on = h('input.switch', { type: 'checkbox', role: 'switch', 'aria-label': l.label, checked: settings.frequency.shown.includes(l.id), onchange: () => {
      const shown = settings.frequency.shown.filter((id) => id !== l.id);
      save('frequency.shown', on.checked ? [...shown, l.id] : shown);
    } });
    return h('div.item', { 'data-list': l.id }, h('div.grow', null, h('div', null, l.label), h('div.sub', null, l.about)), on,
      l.added ? h('div.icons', null, h(asked === l.id ? 'button.btn.small.danger' : 'button.iconbtn', { type: 'button', 'aria-label': `Remove ${l.label}`, onclick: () => remove(l) }, asked === l.id ? 'Remove?' : icon('close'))) : null);
  }));
  watch(draw);
  const credit = h('p.help');
  fetch(chrome.runtime.getURL('dictionaries/frequency/manifest.json')).then((r) => r.json()).then((m) => { credit.textContent = m.attribution; }).catch(() => { credit.textContent = 'Files not found. Reinstall the extension folder.'; });
  return [el, h('details.credit', null, h('summary', null, 'License and sources'), credit),
    addFrequency({ line, onAdded: (next) => { settings = next; update(); } })];
}

/** A real popup with a sample word, redrawn with every change. */
function scene() {
  const mount = h('div.host');
  const shadow = mount.attachShadow({ mode: 'open' });
  shadow.adoptedStyleSheets = [sheet(popupCss), sheet('.root{position:relative!important;inset:auto!important}.pop{position:relative!important;max-width:100%}')];
  const drawn = structuredClone(SAMPLE);
  const draw = (s = settings) => {
    const root = h('div.root', { 'data-theme': s.popup.theme });
    root.style.setProperty('--size', `${s.popup.fontSize}px`);
    const popup = new Popup({ groups: drawn, master: 'jitendex', dictNames: { jitendex: 'Jitendex' },
      options: { width: s.popup.width, maxHeight: s.popup.maxHeight, examples: s.popup.examples, showCount: s.lookupCount.showInPopup, frequency: s.frequency.shown, frequencyLists: listsFor(s) },
      on: {
        pick(senses) {
          popup.setProgress(senses, { kind: 'in_flashcards', text: 'Added', icon: 'check' });
          for (const x of senses) set(x, 'in_flashcards');
          popup.say({ text: 'Only a preview: no card was made.' });
        },
        sense: (x, status) => { popup.progress.delete(x.id); set(x, status); },
        all: (status) => { for (const e of popup.group.entries) for (const x of e.senses) if (!popup.state.senses[x.id]) set(x, status); },
      } });
    const set = (x, status) => {
      const st = popup.state;
      if (status === 'new') delete st.senses[x.id]; else st.senses[x.id] = { status };
      const all = popup.group.entries.flatMap((e) => e.senses).map((e) => st.senses[e.id]?.status);
      st.total = all.filter((x2) => x2 !== 'dismissed').length;
      st.covered = all.filter((x2) => x2 && x2 !== 'dismissed').length;
      st.status = !st.covered ? 'new' : st.covered < st.total ? 'tracking' : all.includes('in_flashcards') ? 'covered' : 'known';
      popup.refresh();
    };
    popup.el.style.width = `${s.popup.width}px`;
    popup.el.style.maxHeight = `${s.popup.maxHeight}px`;
    root.append(popup.el);
    shadow.replaceChildren(root);
  };
  watch(() => draw());
  preview = (path, value) => { if (/^popup\.(fontSize|width|maxHeight)$/.test(path)) { const s = structuredClone(settings); s.popup[path.slice(6)] = value; draw(s); } };
  return h('div.scene', { 'aria-label': 'Preview' }, mount, h('div.text', { lang: 'ja' }, '毎朝、駅で新聞を', h('mark', null, '取って'), 'から電車に乗る。'));
}

function dictionaryList() {
  const box = h('div.list');
  const note = h('p.help', null, 'Your progress on a word is counted against Jitendex, whichever dictionary comes first here.');
  let all = [];
  let asked = ''; // the added dictionary whose Remove button was pressed once
  const line = messageLine();
  const remove = async (d) => {
    if (asked !== d.id) { asked = d.id; draw(); return; }
    asked = '';
    try { all = await rpc('dict.remove', { id: d.id }); line.say(`${d.title} was removed. Your cards and words are unchanged.`); } catch (e) { line.say(e.message, 'bad'); }
    draw();
  };
  const switchFor = (d) => h('input.switch', { type: 'checkbox', role: 'switch', 'aria-label': `Use ${d.title}`, checked: !settings.dictionariesOff.includes(d.id), disabled: !d.available || settings.masterDictionary === d.id,
    title: settings.masterDictionary === d.id ? 'Your progress is counted here, so it stays on.' : null,
    onchange: (e) => save('dictionariesOff', e.target.checked ? settings.dictionariesOff.filter((x) => x !== d.id) : [...settings.dictionariesOff, d.id]) });
  const about = (d) => [d.monolingual ? 'Japanese to Japanese' : d.language === 'en' || !d.imported ? 'Japanese to English' : null, d.entries && `${d.entries.toLocaleString('en')} entries`, d.imported && 'Added by you'].filter(Boolean).join(' · ');
  const draw = () => {
    const order = settings.dictionaryOrder;
    const list = [...all].sort((a, b) => (order.indexOf(a.id) + 1 || 99) - (order.indexOf(b.id) + 1 || 99));
    const move = (i, by) => { const ids = list.map((d) => d.id); [ids[i], ids[i + by]] = [ids[i + by], ids[i]]; save('dictionaryOrder', ids); };
    box.replaceChildren(...list.map((d, i) => h('div.item', null,
      h('div.grow', null, h('div', { lang: d.monolingual ? 'ja' : null }, d.title ?? d.id),
        h('div.sub', null, d.available ? about(d) : d.imported ? 'This dictionary can’t be read. Add its file again.' : 'Files not found. Reinstall the extension folder.'),
        d.attribution ? h('details.credit', null, h('summary', null, 'License and sources'), h('p.help', null, d.attribution)) : null),
      switchFor(d),
      h('div.icons', null,
        h('button.iconbtn', { type: 'button', 'aria-label': `Move ${d.title} up`, disabled: i === 0, onclick: () => move(i, -1) }, icon('up')),
        h('button.iconbtn', { type: 'button', 'aria-label': `Move ${d.title} down`, disabled: i === list.length - 1, onclick: () => move(i, 1) }, icon('down')),
        d.imported ? h(asked === d.id ? 'button.btn.small.danger' : 'button.iconbtn', { type: 'button', 'aria-label': `Remove ${d.title}`, onclick: () => remove(d) }, asked === d.id ? 'Remove?' : icon('close')) : null))));
  };
  rpc('dict.list').then((list) => { all = list; watch(draw); }).catch((e) => box.replaceChildren(h('p.help', null, e.message)));
  return [box, note, addDictionary({ line, onAdded: (list) => { all = list; draw(); } })];
}

const SOURCE_NAMES = { sentence: 'Sentence', sentenceFurigana: 'Sentence with readings', word: 'Word', reading: 'Reading', pitch: 'Reading with pitch accent', definition: 'Definition', sentenceAudio: 'Sound of the line',
  wordAudio: 'Sound of the word', picture: 'Picture', translation: 'Translation', notes: 'Notes', source: 'Title and link', definitionId: 'Definition ID (keeps links safe)',
  isVocabulary: 'An x (vocabulary card)', isAudio: 'An x (audio card)', back: 'Word, definition, sound and picture together' };

/** Shared by the Anki page and the setup. Calls `draw(info)` on every change. */
async function askAnki(statusBox, draw, model) {
  statusBox.className = 'panel state';
  statusBox.replaceChildren(h('span.dot'), h('div.grow', null, h('strong', null, 'Looking for Anki…'), h('p.help', null, 'If Anki asks whether to allow this extension, choose Yes.')));
  const again = h('button.btn.small', { type: 'button', onclick: () => askAnki(statusBox, draw, model) }, 'Check again');
  let info;
  try { info = await rpc('anki.info', { model }); } catch (e) { info = { connected: false, error: e.message }; }
  statusBox.classList.add(info.connected ? 'good' : 'bad');
  statusBox.replaceChildren(h('span.dot'), h('div.grow', null,
    h('strong', null, info.connected ? 'Connected to Anki' : info.denied ? 'Anki has not allowed this extension yet' : 'Anki is not answering'),
    h('p.help', null, info.connected ? 'New cards arrive as soon as you make them.'
      : info.denied ? 'Look at the Anki window, choose Yes in its question, then check again.'
        : 'Open Anki and check again. AnkiConnect has to be installed as an add-on. You can keep making cards: they wait here until Anki is open.')), again);
  draw(info);
  return info;
}

function ankiPage() {
  const status = h('div.panel.state');
  const rest = h('div');
  const line = messageLine();
  const draw = (info) => {
    if (!info.connected) { rest.replaceChildren(); return; }
    const { deck, model, fieldMap } = settings.anki;
    const option = (value, label = value, current = '') => h('option', { value, selected: value === current }, label);
    const deckPick = h('select', { onchange: () => save('anki.deck', deckPick.value) },
      option('', info.decks.includes(info.deckName) ? info.deckName : `${info.deckName} (new)`, deck), info.decks.filter((d) => d !== info.deckName || deck === d).map((d) => option(d, d, deck)));
    const modelPick = h('select', { onchange: async () => { await save({ anki: { model: modelPick.value, fieldMap: {} } }); askAnki(status, draw, modelPick.value); } },
      option('', info.models.includes(info.modelName) ? info.modelName : `${info.modelName} (new)`, model), info.models.filter((m) => m !== info.modelName || model === m).map((m) => option(m, m, model)));
    const own = !model || model === info.modelName;
    const map = Object.keys(fieldMap).length ? fieldMap : info.suggested;
    rest.replaceChildren(
      line1('Deck', 'Where new cards go.', deckPick),
      line1('Note type', own ? 'Our note type has a place for everything, including the picture and the sound of the line.' : 'Choose below what goes into each field.', modelPick),
      h('div.bar', null,
        info.models.includes(info.modelName) && own ? null : button(`Create the ${info.modelName} note type`, async () => { await rpc('anki.createModel'); settings = await rpc('settings.get'); line.say('Note type created and chosen.', 'good'); await askAnki(status, draw); }, { cls: own ? '.main' : '', message: line.say, busy: 'Creating…' }),
        button('Send a test card', async () => { await rpc('card.sendTest'); line.say('The test card is in Anki, tagged hotaru-test. You can delete it there.', 'good'); }, { message: line.say, busy: 'Sending…' })),
      line.el);
    if (!own && info.fields.length) {
      rest.append(h('h2', null, 'Fields'), h('p.help', null, 'Suggestions are filled in by name. An empty choice leaves the field alone.'),
        h('table', null, h('thead', null, h('tr', null, h('th', null, 'Field in Anki'), h('th', null, 'Filled with'))),
          h('tbody', null, info.fields.map((f) => {
            const pick = h('select', { 'aria-label': `Filled into ${f}`, onchange: () => { save('anki.fieldMap', { ...info.suggested, ...settings.anki.fieldMap, [f]: pick.value }); } },
              option('', 'Nothing', map[f] ?? ''), info.sources.map((s) => option(s, SOURCE_NAMES[s] ?? s, map[f])));
            return h('tr', null, h('td', null, f), h('td', null, pick));
          }))));
    }
  };
  askAnki(status, draw);
  return [status, rest];
}
const line1 = (label, help, control) => h('div.row', null, h('div', null, h('div.label', null, label), help ? h('p.help', null, help) : null), h('div.control', null, control));

function linkedCards() {
  const line = messageLine();
  const n = (x) => x.toLocaleString('en');
  return [line1('Connect cards made by another app', 'Finds the definitions on cards whose note type has the fields “Target Word” and “Definitions”, so those count too and become known as the cards mature. Your cards are only read, never changed. Run it again after making more cards there.',
    button('Connect', async () => {
      const r = await rpc('anki.connectCards');
      if (r.error) { line.say(r.error, 'bad'); return; }
      if (!r.cards) { line.say('No cards with the fields “Target Word” and “Definitions” found. Is the right Anki profile open?', 'warn'); return; }
      line.say([`Connected ${n(r.linked)} of ${n(r.cards)} cards, for ${n(r.words)} words.`,
        r.listsAll ? `${n(r.listsAll)} list every definition of their word${settings.anki.countAllListed ? '' : ' and are not counted'}.` : '',
        r.unmatched ? `${n(r.unmatched)} could not be matched.` : '', r.other ? `${n(r.other)} are not Japanese words.` : ''].filter(Boolean).join(' '), 'good');
    }, { message: line.say, busy: 'Reading cards…' })), line.el,
  line1('Count cards that list every definition', 'Turn this on if you chose all of them yourself, then press Connect again.', toggle('anki.countAllListed'))];
}

function ankiSync() {
  const line = messageLine();
  const extra = h('div.bar');
  const run = async (applyDeletions) => {
    const r = await rpc('anki.sync', { applyDeletions });
    extra.replaceChildren();
    if (r.error) { line.say(r.error, 'bad'); return; }
    if (r.needsConfirm) {
      line.say([r.notice, `${r.needsConfirm} of ${r.checked} cards are missing in Anki. If another Anki profile is open, open the right one and check again. If you deleted those cards, their definitions can go back to New.`].filter(Boolean).join(' '), 'warn');
      extra.replaceChildren(button('I deleted them', () => run(true), { message: line.say }));
      return;
    }
    line.say(r.checked ? `Checked ${r.checked} cards: ${r.known} definitions became known, ${r.reverted + r.removed} went back.` : 'No cards from this extension to check yet.', 'good');
  };
  chrome.storage.local.get(['ankiMissing', 'ankiNotice']).then(({ ankiMissing, ankiNotice }) => {
    if (ankiMissing) line.say([ankiNotice, `At the last check ${ankiMissing} cards were missing in Anki. Check now to decide what to do.`].filter(Boolean).join(' '), 'warn');
  });
  return [line1('Progress from Anki', 'Read every hour while Anki is open. Cards made here are looked at, and cards from another app once you connect them.', button('Check now', () => run(), { message: line.say, busy: 'Checking…' })), line.el, extra];
}

function queueList() {
  const box = h('div');
  const line = messageLine();
  const draw = async () => {
    const list = await rpc('card.queue');
    box.replaceChildren(h('h2', null, 'Waiting cards'));
    if (!list.length) { box.append(h('p.help', null, 'None. Everything you made is in Anki.')); return; }
    add(box, [h('div.list', null, list.map((c) => h('div.item', null, h('div.grow', null, h('span.jaword', { lang: 'ja' }, c.term), h('div.sub', { lang: 'ja' }, c.sentence), c.lastError ? h('div.sub', null, c.lastError) : null),
      button('Discard', async () => { if (confirm(`Discard the waiting card for ${c.term}? It can't be brought back.`)) { await rpc('card.discard', { cardId: c.cardId }); draw(); } }, { cls: '.quiet.small', message: line.say })))),
    h('div.bar', null, button('Send now', async () => {
      const r = await rpc('card.retry');
      const none = !r.sent && r.remaining > 0;
      line.say(none ? 'Not sent. See the reason under each card.' : r.offline ? 'Anki is not answering yet.' : `Sent ${r.sent}.`, none || r.offline ? 'warn' : 'good');
      draw();
    }, { message: line.say, busy: 'Sending…' }))]);
  };
  draw().catch((e) => line.say(e.message, 'bad'));
  return [box, line.el];
}

/** The daily copy into Downloads. Chrome only grants the permission from a click, so it is never on by itself. */
function backupSwitch(line) {
  const el = h('input.switch', { type: 'checkbox', role: 'switch', 'aria-label': 'Automatic backup', onchange: async () => {
    if (el.checked && !(await chrome.permissions.request({ permissions: ['downloads'] }))) { el.checked = false; line.say('Chrome needs your permission to save files.', 'warn'); return; }
    await save('backup.download', el.checked);
    if (el.checked) { try { await rpc('data.backupNow'); line.say('First backup and spreadsheet saved in Downloads, in the folder “Hotaru backups”.', 'good'); } catch (e) { line.say(e.message, 'bad'); } }
  } });
  watch(() => { el.checked = settings.backup.download; });
  return el;
}

/** On top of every page while the last backup has failed, because the timer that makes it can't tell anyone. */
const backupProblemLine = messageLine();
async function drawBackupProblem() {
  const { backupProblem: p } = await chrome.storage.local.get('backupProblem');
  if (!p || !settings.backup.download) { backupProblemLine.say(''); return; }
  const when = new Date(p.at).toLocaleString('en', { dateStyle: 'medium', timeStyle: 'short' });
  backupProblemLine.say(`Last backup, ${when}: ${p.message} ${p.full ? 'Both are made again with the next daily backup.' : 'Earlier copies are kept. Hotaru tries again every hour.'}`, 'warn');
}

/** Hand a file to the browser as a normal download. */
function offer(file) {
  const url = URL.createObjectURL(new Blob([Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0))], { type: file.mime }));
  h('a', { href: url, download: file.name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}
const pickFile = (accept) => new Promise((resolve) => {
  const input = h('input', { type: 'file', accept, onchange: () => resolve(input.files[0]) });
  input.click();
});

const showTest = (el) => { el.scrollIntoView({ block: 'center' }); el.querySelector('button')?.focus({ preventScroll: true }); };

function wordList() {
  const line = messageLine();
  const backupLine = messageLine();
  const exporter = (label, format) => button(label, async () => { const { files } = await rpc('data.export', { format }); files.forEach(offer); line.say(files.length === 1 ? `Saved ${files[0].name}.` : `Saved ${files.length} files.`, 'good'); }, { message: line.say, busy: 'Preparing…' });
  const auto = backupSwitch(backupLine);
  const bulk = bulkList();
  const test = wordTest({ onDone: bulk.draw });
  return [
    h('h2', null, 'Find your level'), test,
    h('h2', null, 'Bring words from Anki, a file or text'), importWords({ onDone: bulk.draw, onTest: () => showTest(test) }),
    bulk.el,
    h('h2', null, 'Take your words out'), h('p.help', null, 'Your words live in this extension; these files are copies. Excel is easy to read and can be restored here. CSV is for other programs. The full backup also holds your settings.'),
    h('div.bar', null, exporter('Excel', 'xlsx'), exporter('CSV files', 'csv'), exporter('Full backup', 'json')), line.el,
    h('h2', null, 'Backups'),
    line1('Automatic backup', 'A full backup and a spreadsheet, once a day into your Downloads folder. The last 10 of each are kept and older ones from here are removed.', auto),
    line1('Restore a backup', 'Takes a full backup or our Excel file. Adds what is missing and keeps the newer copy of each word. Nothing is removed.', button('Choose backup', async () => {
      const f = await pickFile('.json,.gz,.xlsx');
      if (!f) return;
      backupLine.say('Restoring…');
      let json;
      let damaged = 0;
      if (/\.xlsx$/i.test(f.name)) {
        const [{ readXlsx }, { parseOwnSheets }] = await Promise.all([import('../core/xlsx.js'), import('../core/import-own.js')]);
        ({ data: json, damaged } = parseOwnSheets(await readXlsx(new Uint8Array(await f.arrayBuffer()))));
      } else json = await new Response(f.name.endsWith('.gz') ? f.stream().pipeThrough(new DecompressionStream('gzip')) : f.stream()).text();
      const counts = await rpc('data.restore', { json });
      settings = await rpc('settings.get');
      update();
      backupLine.say(`Restored ${(counts.words ?? 0).toLocaleString('en')} words and ${(counts.cards ?? 0).toLocaleString('en')} cards.${damaged ? ` ${damaged.toLocaleString('en')} rows could not be read.` : ''}`, damaged ? 'warn' : 'good');
    }, { message: backupLine.say })), backupLine.el,
  ];
}

function counter() {
  const box = h('div');
  const line = messageLine();
  const draw = async () => {
    const r = await rpc('word.topLookups', { limit: 20 });
    box.replaceChildren(h('h2', null, 'Words you look up most'),
      r.top.length ? h('table', null, h('tbody', null, r.top.map((w) => h('tr', null, h('td', null, h('span.jaword', { lang: 'ja' }, w.term)), h('td', { lang: 'ja' }, w.reading), h('td.num', null, w.total === 1 ? '1 time' : `${w.total} times`)))))
        : h('p.help', null, 'Nothing counted yet. Point at a word on any Japanese page.'));
  };
  draw().catch((e) => line.say(e.message, 'bad'));
  return [box, line1('Start again from zero', 'Sets the count of every word back to 0. Your words and cards stay as they are.', button('Reset all counts', async () => {
    if (!confirm('Set the look-up count of every word to 0? This can’t be undone, except by restoring a backup.')) return;
    await rpc('word.resetLookups');
    line.say('All counts are 0.', 'good');
    draw();
  }, { cls: '.danger', message: line.say })), line.el];
}

function fixedKeys() {
  const keys = [['1 to 9, 0', 'Make a card with that definition'], ['Shift + number, or Shift-click', 'Choose several, then Enter'], ['↑ ↓', 'Move through the definitions'], ['Enter', 'Make a card with the marked one'],
    ['K', 'I know this one'], ['D', 'Dismiss this one'], ['U', 'Undo'], ['C', 'The guess was right'], ['P', 'Hear the word'], ['+', 'Add the selected meaning under the one on your card (other dictionaries)'], ['Shift + hover', 'Look up a word inside the popup'], ['Esc', 'Close']];
  const chromeKeys = h('tbody');
  chrome.commands?.getAll().then((list) => chromeKeys.replaceChildren(...list.map((c) => h('tr', null, h('td', null, c.shortcut || 'Not set'), h('td', null, c.name === '_execute_action' ? 'Open the toolbar panel' : c.description)))));
  return [h('h2', null, 'In the popup'), h('table', null, h('tbody', null, keys.map(([k, t]) => h('tr', null, h('td', null, k), h('td', null, t))))),
    h('h2', null, 'Anywhere in Chrome'), h('p.help', null, 'Chrome manages these itself.'), h('table', null, chromeKeys),
    h('div.bar', null, h('button.btn', { type: 'button', onclick: () => chrome.tabs.create({ url: 'chrome://extensions/shortcuts' }) }, 'Change in Chrome'))];
}

// ---------------------------------------------------------------- setup

function welcome() {
  const status = h('div.panel.state');
  const ankiLine = messageLine();
  const actions = h('div.bar');
  const one = h('li'), two = h('li'), three = h('li'), four = h('li');
  const title = (n, text) => h('h2', null, h('span.n', null, n), text);
  const create = async () => {
    await rpc('anki.createModel');
    settings = await rpc('settings.get');
    one.classList.add('done');
    ankiLine.say('Ready. New cards go to the deck “Hotaru”. You can choose another one under Anki.', 'good');
  };
  add(one, [title(1, 'Connect Anki'), h('p.help', null, 'Open Anki first. It asks once whether this extension may add cards: choose Yes.'), status, actions, ankiLine.el]);
  askAnki(status, (info) => {
    const done = info.connected && info.models.includes(info.modelName);
    one.classList.toggle('done', Boolean(done));
    actions.replaceChildren(...(info.connected && !done ? [button('Create the note type', create, { cls: '.main', message: ankiLine.say, busy: 'Creating…' })] : []));
  });
  const done = () => two.classList.add('done');
  const test = wordTest({ onDone: done });
  add(two, [title(2, 'Bring the words you know'), h('p.help', null, 'So they are not shown as new. Take the short word test, or bring words from Anki, a file or text. You can also do this later under Word list.'),
    test, h('h3', null, 'Already have a list?'), importWords({ onDone: (added) => { if (added) done(); }, onTest: () => showTest(test) })]);
  const backupLine = messageLine();
  add(three, [title(3, 'Keep a backup'), h('p.help', null, 'Your words are stored inside the extension, so removing Hotaru loses them. Switch this on to save a copy into your Downloads folder once a day. Chrome asks you to allow saving files. You can also do this later under Word list.'),
    line1('Automatic backup', '', backupSwitch(backupLine)), backupLine.el]);
  add(four, [title(4, 'Try it'), h('p.help', null, 'With Hotaru subtitles on, video sound and pictures can be buffered before you make a card. Clicking the toolbar icon can let Hotaru record sound from the whole tab.'),
    h('p.help', null, 'Playing a word or making a card without video sound can send the word and reading to JapanesePod101. To opt out first, turn off Anki > Word recordings from JapanesePod101.'),
    h('p.help', null, 'Point at a word. Clicking a definition makes a real card.'), h('p.try', { lang: 'ja' }, '友だちに勧められて、日本の映画を見始めた。'),
    h('p.help', null, 'Tabs that were open before the installation need a reload.')]);
  practice();
  main.replaceChildren(h('h1', null, 'Set up in four steps'), h('p.lead', null, 'Each step can wait. Everything here is also in the settings.'), h('ol.steps', null, one, two, three, four),
    h('div.bar', { style: { 'margin-top': '20px' } }, h('button.btn.main', { type: 'button', onclick: async () => { await save('setupDone', true); go('general'); } }, 'Finish')));
}

/** The same reader as on web pages, running on this one. */
let practising = false;
async function practice() {
  if (practising) return;
  practising = true;
  const hooks = globalThis.hotaruHooks = { key: null };
  addEventListener('keydown', (e) => { if (hooks.key?.(e)) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  (await import('../content/main.js')).start(hooks);
}

// ---------------------------------------------------------------- drawing

function drawItem(item) {
  if (item.title) return [h('h2', null, item.title), item.help ? h('p.help', null, item.help) : null];
  if (item.custom) return item.custom();
  const el = h('div.row', null, h('div', null, h('div.label', null, item.label), item.help ? h('p.help', null, item.help) : null), h('div.control', null, item.control()));
  el.querySelectorAll('input,select').forEach((c) => c.setAttribute('aria-label', c.dataset.label ?? item.label));
  el.querySelector('.seg')?.setAttribute('aria-label', item.label);
  if (item.needs) watch(() => { const on = Boolean(readPath(settings, item.needs)); el.classList.toggle('off', !on); el.inert = !on; });
  return el;
}

const nav = h('nav.nav', { 'aria-label': 'Settings' }, PAGES.map((p) => h('button', { type: 'button', 'data-page': p.id, onclick: () => { search.value = ''; go(p.id); } }, icon(p.icon), p.name)));
const search = h('input', { type: 'search', placeholder: 'Search settings', 'aria-label': 'Search settings', oninput: () => (search.value.trim() ? find(search.value) : show(current)) });
let current = 'general';

function begin() {
  watchers = [];
  preview = () => {};
}
function show(id) {
  begin();
  main.className = '';
  for (const b of nav.children) b.toggleAttribute('aria-current', false);
  if (id === 'welcome') { welcome(); return; }
  const page = PAGES.find((p) => p.id === id) ?? PAGES[0];
  current = page.id;
  nav.querySelector(`[data-page="${page.id}"]`).setAttribute('aria-current', 'page');
  main.className = page.wide ? 'wide' : '';
  const body = page.items.map(drawItem);
  main.replaceChildren(h('h1', null, page.name), h('p.lead', null, page.lead), backupProblemLine.el);
  add(main, page.side ? h('div.split', null, h('div', null, body), page.side()) : body);
}
function go(id) {
  if (location.hash.slice(1) !== id) location.hash = id;
  else show(id);
}
/** Every matching setting from all pages, ready to change on the spot. */
function find(text) {
  begin();
  main.className = '';
  for (const b of nav.children) b.removeAttribute('aria-current');
  const words = text.toLowerCase().split(/\s+/).filter(Boolean);
  main.replaceChildren(h('h1', null, 'Search'));
  let hits = 0;
  for (const page of PAGES) {
    const items = page.items.filter((i) => !i.title && words.every((w) => `${page.name} ${i.label ?? ''} ${i.help ?? ''} ${i.words ?? ''}`.toLowerCase().includes(w)));
    if (!items.length) continue;
    hits += items.length;
    add(main, [h('p.found', null, page.name), items.map(drawItem)]);
  }
  if (!hits) main.append(h('p.lead', null, `Nothing here for “${text}”.`));
}

addEventListener('hashchange', () => { search.value = ''; show(location.hash.slice(1) || 'general'); scrollTo(0, 0); });
addEventListener('keydown', (e) => { if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement?.nodeName)) { e.preventDefault(); search.focus(); } });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local') return;
  if (changes.settings) { settings = withDefaults(changes.settings.newValue); look(); update(); }
  if (changes.settings || changes.backupProblem) drawBackupProblem();
});

settings = await rpc('settings.get');
look();
drawBackupProblem();
document.body.append(h('div.rail', null, h('div.brand', null, h('img', { src: 'icons/48.png', alt: '' }), 'Hotaru'), h('div.search', null, icon('search'), search), nav,
  h('div.nav', { style: { 'margin-top': '14px' } }, h('button', { type: 'button', onclick: () => go('welcome') }, 'Set up again'))), main, saved);
document.body.hidden = false;
show(location.hash.slice(1) || 'general');
