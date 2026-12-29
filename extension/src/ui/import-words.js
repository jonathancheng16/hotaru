/**
 * "Bring words from Anki, a file or text": reads the words, matches them with the dictionary,
 * shows what was found, and saves only when the button is pressed.
 */
import { h, sheet } from './shared/dom.js';
import { rpc } from './shared/rpc.js';
import {
  decodeText, kindOfText, knownExport, listItems, mergeItems, parseTable, readSheet, sheetItems, statusValues, textParts,
} from '../core/import-words.js';

const css = `
.iw{margin-top:12px}
.iw .seg{width:max-content;max-width:100%}
.iw .field{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 28px;align-items:center;padding:11px 0;border-top:1px solid var(--line)}
.iw .field:first-child{border-top:0}
.iw .help+.field{margin-top:8px}
.iw .body{margin-top:14px}
.iw .field.level{border-top:1px solid var(--line);margin-top:10px}
.iw textarea{display:block;width:100%;min-height:150px;padding:11px 13px;border-radius:10px;border:1px solid var(--line-strong);background:var(--surface);font:400 15px/1.7 var(--ja);resize:vertical}
.iw input[type=number]{width:80px}
.iw .sub{font-size:13px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.iw .inline{display:flex;align-items:center;gap:9px}
.iw table{margin:6px 0 2px;table-layout:fixed}
.iw td{vertical-align:middle;overflow:hidden;text-overflow:ellipsis}
.iw td select{height:32px}
.iw .review{margin-top:20px;padding:18px 20px 16px;border-radius:14px;background:var(--surface);border:1px solid var(--line)}
.iw .review h3{margin:0 0 3px;font-size:17px;font-weight:600}
.iw .words{margin:12px 0 0}
.iw .word{display:grid;grid-template-columns:20px minmax(90px,150px) minmax(0,1fr) 72px 118px;gap:12px;align-items:center;padding:7px 0;border-top:1px solid var(--line)}
.iw .word.offed>:not(input){opacity:.45}
.iw .word input{width:17px;height:17px;margin:0;accent-color:var(--accent)}
.iw .word .ja b{display:block;font:600 17px/1.35 var(--serif);overflow-wrap:anywhere}
.iw .word .ja span{font-size:12.5px;color:var(--muted)}
.iw .word .gloss{font-size:13.5px;color:var(--muted);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.iw .word .rank{font-size:13px;color:var(--faint);text-align:right;font-variant-numeric:tabular-nums}
.iw .as{height:28px;padding:0 10px;border-radius:99px;border:1px solid var(--line-strong);background:none;font-size:13px;color:var(--muted);justify-self:start;white-space:nowrap}
.iw .as.tracking{color:var(--tracking);border-color:currentColor}
.iw .as:hover{background:var(--accent-soft)}
.iw .head{font-size:12.5px;color:var(--faint);border-top:0;padding-bottom:4px}
.iw .head .rank{font-size:12.5px}
.iw .bar input[type=search]{height:32px;width:190px;padding:0 11px;border-radius:9px;border:1px solid var(--line-strong);background:var(--bg)}
.iw details{margin-top:12px;font-size:14px}
.iw summary{cursor:pointer;color:var(--muted);width:max-content}
.iw .missing{margin-top:8px;max-height:150px;overflow:auto;color:var(--muted);font:400 14px/1.8 var(--ja)}
.iw .pages{display:flex;align-items:center;gap:10px;margin-top:10px;font-size:13.5px;color:var(--muted)}
@media (max-width:760px){.iw .word{grid-template-columns:20px minmax(0,1fr) 118px}.iw .word .gloss,.iw .word .rank{display:none}.iw .field{grid-template-columns:minmax(0,1fr)}}`;

const PAGE = 50;
const ITEMS = 250; // words matched in one request
const NOTES = 400; // Anki notes read in one request
const num = (n) => n.toLocaleString('en');
const words = (n) => `${num(n)} ${n === 1 ? 'word' : 'words'}`;
const AS = { known: 'Known', tracking: 'Learning' };
const LEVELS = [['known', 'I know these'], ['tracking', 'I’m still learning these'], ['unsure', 'I’m not sure']];

/** `onDone(true)` after words were added; `onTest` brings the word test into view. */
export function importWords({ onDone, onTest } = {}) {
  const css1 = sheet(css);
  if (!document.adoptedStyleSheets.includes(css1)) document.adoptedStyleSheets = [...document.adoptedStyleSheets, css1];

  const body = h('div.body');
  const line = h('p.msg', { role: 'status' });
  const say = (text, tone = '') => { line.className = `msg ${tone}`; line.replaceChildren(text); };
  const fill = h('i');
  const bar = h('div.progress', { role: 'progressbar', 'aria-label': 'Reading words', 'aria-valuemin': 0, 'aria-valuemax': 100, hidden: true }, fill);
  const result = h('div');
  let run = 0; // a newer job, or Cancel, ends the older one

  const btn = (label, onclick, cls = '') => h(`button.btn${cls}`, { type: 'button', onclick }, label);
  const field = (label, help, control) => h('div.field', null, h('div', null, h('div.label', null, label), help ? h('p.help', null, help) : null), h('div.inline', null, control));
  function seg(options, value, change, label) {
    const box = h('div.seg', { role: 'group', 'aria-label': label });
    const mark = (v) => { for (const b of box.children) b.setAttribute('aria-pressed', String(b.dataset.value === v)); };
    box.append(...options.map(([v, text]) => h('button', { type: 'button', 'data-value': v, onclick: () => { mark(v); change(v); } }, text)));
    mark(value);
    return Object.assign(box, { mark });
  }
  const select = (options, value, change, label) => {
    const el = h('select', { 'aria-label': label, onchange: () => change(el.value) }, options.map(([v, text]) => h('option', { value: v, selected: String(v) === String(value) }, text)));
    return el;
  };

  /** One long piece of work with a progress bar. `alive()` turns false when it was replaced. */
  async function job(button, work) {
    const mine = ++run;
    const alive = () => mine === run;
    const progress = (part, text) => {
      if (!alive()) return;
      const percent = Math.round(Math.min(1, part) * 100);
      fill.style.width = `${percent}%`;
      bar.setAttribute('aria-valuenow', percent);
      if (text) say(text);
    };
    result.replaceChildren();
    button.disabled = true;
    bar.hidden = false;
    progress(0);
    try { await work(alive, progress); } catch (e) { if (alive()) say(e.message, 'bad'); } finally {
      button.disabled = false;
      if (alive()) bar.hidden = true;
    }
  }

  // -------------------------------------------------------------- matching and review

  /** @param {{items?:object[], texts?:string[]}} what */
  async function matchAll(what, alive, progress, from = 0) {
    const rows = new Map();
    const unmatched = new Set();
    const all = what.items ?? what.texts;
    const step = what.items ? ITEMS : 60;
    for (let i = 0; i < all.length; i += step) {
      progress(from + (1 - from) * (i / all.length), what.items ? `Looking words up: ${num(i)} of ${num(all.length)}…` : 'Finding the words…');
      const part = all.slice(i, i + step);
      const r = await rpc('import.match', what.items ? { items: part } : { texts: part });
      if (!alive()) return null;
      for (const row of r.rows) {
        const old = rows.get(row.wordKey);
        if (!old) rows.set(row.wordKey, row);
        else { old.n += row.n; if (row.as === 'known') old.as = 'known'; }
      }
      for (const term of r.unmatched) unmatched.add(term);
    }
    return { rows: [...rows.values()], unmatched: [...unmatched] };
  }

  /**
   * @param {{rows:object[], unmatched:string[]}} found
   * @param {{label:string, notes?:string[], as?:'known'|'tracking', counted?:boolean}} o `as` sets every word; `counted`: show how often a word came up
   */
  function review(found, { label, notes = [], as, counted = false }) {
    say('');
    // The rarest first: those are the ones to doubt.
    const fresh = found.rows.filter((r) => r.status === 'new').sort((a, b) => (b.rank ?? Infinity) - (a.rank ?? Infinity) || a.term.localeCompare(b.term, 'ja'))
      .map((r) => ({ ...r, on: true, as: as ?? r.as }));
    const here = found.rows.length - fresh.length;
    const summary = [`${words(fresh.length)} to add`, here && `${num(here)} already here, left as they are`, found.unmatched.length && `${num(found.unmatched.length)} not found in the dictionary`, ...notes].filter(Boolean).join(' · ');
    const missing = found.unmatched.length ? h('details', null, h('summary', null, `Show the ${num(found.unmatched.length)} not found`),
      h('div.missing', { lang: 'ja' }, found.unmatched.slice(0, 1000).join('、'), found.unmatched.length > 1000 ? '…' : '')) : null;
    if (!fresh.length) {
      result.replaceChildren(h('div.review', null, h('h3', null, 'Nothing new to add'), h('p.help', null, summary), missing));
      return;
    }
    let page = 0;
    let filter = '';
    const list = h('div.words');
    const pages = h('div.pages');
    const save = btn('', () => apply(), '.main');
    const shown = () => (filter ? fresh.filter((r) => r.term.includes(filter) || r.reading.includes(filter) || r.gloss.toLowerCase().includes(filter.toLowerCase())) : fresh);
    const total = () => {
      const on = fresh.filter((r) => r.on);
      const known = on.filter((r) => r.as === 'known').length;
      save.textContent = !on.length ? 'Nothing chosen' : known === on.length ? `Add ${words(known)} as known` : !known ? `Add ${words(on.length)} as learning` : `Add ${num(known)} known and ${num(on.length - known)} learning`;
      save.disabled = !on.length;
      every.mark(!on.length ? '' : known === on.length ? 'known' : !known ? 'tracking' : '');
    };
    const wordRow = (r) => {
      const el = h('div.word', null,
        h('input', { type: 'checkbox', checked: r.on, 'aria-label': `Add ${r.term}`, onchange: (e) => { r.on = e.target.checked; el.classList.toggle('offed', !r.on); total(); } }),
        h('div.ja', { lang: 'ja' }, h('b', null, r.term), r.reading !== r.term ? h('span', null, r.reading) : null),
        h('div.gloss', { title: r.gloss }, counted && r.n > 1 ? `${r.n}×  ` : '', r.gloss),
        h('div.rank', null, r.rank ? num(r.rank) : 'rare'),
        h('button.as', { type: 'button', class: r.as, title: 'Change', onclick: (e) => { r.as = r.as === 'known' ? 'tracking' : 'known'; e.currentTarget.className = `as ${r.as}`; e.currentTarget.textContent = AS[r.as]; total(); } }, AS[r.as]));
      el.classList.toggle('offed', !r.on);
      return el;
    };
    function draw() {
      const all = shown();
      const last = Math.max(0, Math.ceil(all.length / PAGE) - 1);
      page = Math.min(page, last);
      list.replaceChildren(h('div.word.head', null, h('span'), h('span', null, 'Word'), h('span', null, 'Meaning'), h('span.rank', { title: 'Place in Jiten’s Drama frequency list. 1 is the most common word.' }, 'Rank'), h('span', null, 'Add as')),
        ...all.slice(page * PAGE, (page + 1) * PAGE).map(wordRow), all.length ? '' : h('p.help', null, 'No word matches.'));
      pages.hidden = !last;
      pages.replaceChildren(...[Object.assign(btn('Previous', () => { page--; draw(); }, '.small'), { disabled: page === 0 }), h('span', null, `${num(page * PAGE + 1)} to ${num(Math.min(all.length, (page + 1) * PAGE))} of ${num(all.length)}`),
        Object.assign(btn('Next', () => { page++; draw(); }, '.small'), { disabled: page === last })]);
      total();
    }
    const every = seg([['known', 'All known'], ['tracking', 'All learning']], '', (v) => { for (const r of fresh) r.as = v; draw(); }, 'Add all words as');
    // With a search, these work on what it shows.
    const choose = (on) => { for (const r of shown()) r.on = on; draw(); };
    async function apply() {
      const chosen = fresh.filter((r) => r.on);
      const box = result.firstChild;
      box.inert = true;
      say('Saving…');
      const batches = [];
      let kept = 0;
      try {
        for (const kind of ['known', 'tracking']) {
          const group = chosen.filter((r) => r.as === kind);
          for (let i = 0; i < group.length; i += 20000) {
            const part = group.slice(i, i + 20000);
            const r = await rpc('word.assume', { wordKeys: [...new Set(part.flatMap((w) => w.keys))], as: kind, source: 'import', label: label.slice(0, 120) });
            batches.push(r.batch);
            if (!r.added) kept += part.length;
          }
        }
      } catch (e) {
        box.inert = false;
        say(batches.length ? `Only a part was saved: ${e.message}` : `Nothing was saved. ${e.message}`, 'bad');
        onDone?.();
        return;
      }
      const known = chosen.filter((r) => r.as === 'known').length;
      const undo = btn('Undo', async () => {
        undo.disabled = true;
        try { for (const b of batches) await rpc('word.undoAssumed', { batch: b }); say('Taken back.', 'good'); result.replaceChildren(); } catch (e) { say(e.message, 'bad'); undo.disabled = false; }
        onDone?.();
      }, '.small');
      say([`Added ${[known && `${num(known)} known`, chosen.length > known && `${num(chosen.length - known)} learning`].filter(Boolean).join(' and ')}.`, kept ? `${num(kept)} stay as they were, because you set them back to New yourself.` : ''].filter(Boolean).join(' '), 'good');
      result.replaceChildren(h('div.bar', null, undo));
      onDone?.(true);
    }
    result.replaceChildren(h('div.review', null,
      h('h3', null, 'Check before adding'), h('p.help', null, summary), h('p.help', null, 'Nothing is saved yet. The rarest words come first, because those are the ones to doubt.'),
      h('div.bar', null, every, h('input', { type: 'search', placeholder: 'Find a word', 'aria-label': 'Find a word', oninput: (e) => { filter = e.target.value.trim(); page = 0; draw(); } }),
        btn('Select all', () => choose(true), '.small.quiet'), btn('Select none', () => choose(false), '.small.quiet')),
      list, pages, missing, h('div.bar', null, save, btn('Cancel', () => { result.replaceChildren(); say(''); }, '.quiet'))));
    draw();
  }
  /**
   * Having a list doesn't say how well you know it, so the user has to choose; nothing is chosen for them.
   * @param {(as:'known'|'tracking'|null) => void} change null: not chosen, or not sure
   */
  function levelField(change, value = '') {
    const about = h('p.help', { hidden: true }, 'Then leave this list. The short word test finds out which words you know, and you can bring the list in afterwards. ', onTest ? btn('Take the word test', onTest, '.small') : null);
    const show = (v) => { about.hidden = v !== 'unsure'; change(v === 'known' || v === 'tracking' ? v : null); };
    return h('div', null, h('div.field.level', null, h('div', null, h('div.label', null, 'How well do you know these words?'), h('p.help', null, 'The list doesn’t say, so choose for all of them. You can change single words in the next step.')),
      h('div.inline', null, seg(LEVELS, value, show, 'How well do you know these words?'))), about);
  }

  const emptyNote = (n) => (n ? `${num(n)} without a Japanese word` : '');

  // -------------------------------------------------------------- Anki

  let days = 21;
  rpc('settings.get').then((s) => { days = s.anki?.knownIntervalDays ?? days; }).catch(() => {});

  async function ankiTab(box) {
    box.replaceChildren(h('p.help', null, 'Looking for Anki…'));
    let info;
    try { info = await rpc('import.ankiDecks'); } catch (e) { info = { connected: false, error: e.message }; }
    if (!info.connected) {
      box.replaceChildren(h('p.help', null, info.denied ? 'Anki has not allowed this extension yet. Look at the Anki window, choose Yes, then try again.' : 'Anki is not answering. Open Anki with the AnkiConnect add-on, then try again.'),
        h('div.bar', null, btn('Try again', () => ankiTab(box))));
      return;
    }
    const types = h('div');
    const go = btn('Read this deck', () => read(), '.main');
    let deck = '';
    let found = [];
    let asked = 0;
    const deckPick = select([['', 'Choose a deck'], ...info.decks.map((d) => [d, d])], '', async (v) => {
      deck = v;
      const mine = ++asked;
      run++;
      bar.hidden = true;
      result.replaceChildren();
      go.disabled = true;
      found = [];
      if (!deck) { types.replaceChildren(); say(''); return; }
      types.replaceChildren(h('p.help', null, 'Looking at the cards…'));
      try {
        const r = await rpc('import.readAnki', { step: 'types', deck });
        if (mine !== asked) return;
        found = r.types;
        say('');
        drawTypes();
      } catch (e) { if (mine === asked) { types.replaceChildren(); say(e.message, 'bad'); } }
    }, 'Deck');
    const ready = () => { go.disabled = !found.some((t) => t.word); };
    function drawTypes() {
      if (!found.length) { types.replaceChildren(h('p.help', null, 'No cards in this deck, or only cards made by this extension. Those are counted already.')); ready(); return; }
      types.replaceChildren(...found.map((t) => {
        const options = (none) => [['', none], ...t.fields.map((f) => [f.name, f.name])];
        const example = h('div.sub', { lang: 'ja' });
        const show = () => { const s = t.fields.find((f) => f.name === t.word)?.sample; example.textContent = s ? `For example: ${s}` : t.linkable ? 'Better with “Connect cards made by another app” on the Anki page, which reads the definitions too.' : t.word ? '' : 'Left out.'; };
        show();
        return h('div.field', null, h('div', { style: { 'min-width': '0' } }, h('div.label', null, t.name), h('div.sub', null, `${num(t.notes)} ${t.notes === 1 ? 'note' : 'notes'}`), example),
          h('div.inline', null, h('span.sub', null, 'Word is in'), select(options('Leave out'), t.word, (v) => { t.word = v; show(); ready(); }, `Field with the word in ${t.name}`)));
      }));
      ready();
    }
    ready();
    box.replaceChildren(
      field('Deck', 'Sub-decks are included. Your cards are only read, never changed.', deckPick),
      field('Known from', 'Cards with a shorter interval come in as learning. Cards you never studied are left out.', [h('input', { type: 'number', min: 1, max: 3650, value: days, 'aria-label': 'Days until a card counts as known', onchange: (e) => { days = Math.max(1, Math.round(Number(e.target.value) || 21)); e.target.value = days; } }), 'days']),
      types, h('div.bar', null, go));

    const read = () => job(go, async (alive, progress) => {
      const chosen = found.filter((t) => t.word);
      const items = [];
      let empty = 0;
      let fresh = 0;
      progress(0, 'Asking Anki which cards you know…');
      const plan = [];
      for (const t of chosen) {
        const ids = await rpc('import.readAnki', { step: 'ids', deck, model: t.name, days });
        if (!alive()) return;
        fresh += Math.max(0, t.notes - ids.known.length - ids.learning.length);
        for (const [as, list] of [['known', ids.known], ['tracking', ids.learning]]) for (let i = 0; i < list.length; i += NOTES) plan.push({ t, as, ids: list.slice(i, i + NOTES) });
      }
      for (const [i, p] of plan.entries()) {
        progress(0.4 * (i / plan.length), `Reading your cards: ${num(i * NOTES)} so far…`);
        const r = await rpc('import.readAnki', { step: 'notes', ids: p.ids, word: p.t.word, reading: p.t.reading });
        if (!alive()) return;
        items.push(...r.items.map((x) => ({ ...x, as: p.as })));
        empty += r.empty;
      }
      const notes = [fresh && `${num(fresh)} never studied, left out`, emptyNote(empty)];
      if (!items.length) { say(['No studied cards with a word were found.', ...notes].filter(Boolean).join(' · '), 'warn'); return; }
      const r = await matchAll({ items: mergeItems(items) }, alive, progress, 0.4);
      if (r) review(r, { label: deck, notes });
    });
  }

  // -------------------------------------------------------------- file

  function sheetTab(box) {
    const setup = h('div');
    const input = h('input', { type: 'file', accept: '.xlsx,.csv,.tsv,.txt', hidden: true, onchange: () => { const file = input.files[0]; input.value = ''; if (file) open(file); } });
    box.replaceChildren(h('p.help', null, 'An Excel, CSV or text file with one word on each row. Any layout works: you check the columns before anything is added. From Google Sheets or Numbers, export to Excel or CSV first.'),
      h('div.bar', null, btn('Choose a file', () => input.click()), input), setup);

    async function open(file) {
      run++;
      bar.hidden = true;
      result.replaceChildren();
      setup.replaceChildren();
      say('Reading the file…');
      try {
        const bytes = new Uint8Array(await file.arrayBuffer());
        let sheets;
        if (bytes[0] === 0x50 && bytes[1] === 0x4b) sheets = await (await import('../core/xlsx.js')).readXlsx(bytes);
        else if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new Error('This is an old Excel file (.xls). Save it as .xlsx or CSV, then choose it again.');
        else {
          const text = decodeText(bytes);
          const rows = parseTable(text);
          if (!rows) { // no columns: the same as pasting it
            say('');
            tabs.mark('paste');
            const own = h('div');
            body.replaceChildren(own);
            pasteTab(own, text, file.name);
            return;
          }
          sheets = [{ name: file.name, rows }];
        }
        const other = knownExport(sheets);
        if (other === 'own') { say('This file was made by this extension. Use “Choose backup” under Word list > Backups.', 'warn'); return; }
        if (other === 'sheet' && await wordSheet(file, sheets)) return;
        const read = sheets.filter((s) => s.rows.length).map((s) => ({ name: s.name, sheet: readSheet(s.rows) }));
        if (!read.length) throw new Error('This file is empty.');
        say('');
        const good = read.filter((s) => s.sheet.word >= 0);
        columns(file, read, (good.length ? good : read).reduce((a, b) => (b.sheet.rows > a.sheet.rows ? b : a)));
      } catch (e) { say(e.message, 'bad'); }
    }

    /** An export with a sheet for known and for tracked words says everything itself. False if it can't be read that way. */
    async function wordSheet(file, sheets) {
      const { hasLanguageSheet, parseWordSheets } = await import('../core/import-word-sheet.js');
      if (!hasLanguageSheet(sheets)) return false;
      const { rows, warnings } = parseWordSheets(sheets);
      const add = btn('Add these words', () => job(add, async (alive, progress) => {
        progress(0.3, `Adding ${num(rows.length)} rows…`);
        const c = await rpc('data.importWordSheet', { rows });
        onDone?.(true);
        if (!alive()) return;
        setup.replaceChildren();
        say([`${words(c.words)}: ${num(c.known)} known, ${num(c.tracking)} learning, ${num(c.ignored)} ignored.`, c.unchanged ? `${num(c.unchanged)} were already here.` : '', ...warnings].filter(Boolean).join(' '), 'good');
      }), '.main');
      say('');
      setup.replaceChildren(h('p.help', null, `${file.name}: ${num(rows.length)} rows. This file already says how well you know each word: known words come in as known, tracked ones as learning. Importing a newer file later updates them, and what you changed here stays.`), h('div.bar', null, add));
      return true;
    }

    function columns(file, all, now) {
      const { sheet: s } = now;
      const pick = { word: s.word, reading: s.reading, status: s.status, map: {} };
      const name = (c, i) => { const v = c.values.find((x) => String(x ?? '').trim()); return c.name || `Column ${i + 1}${v === undefined ? '' : ` (${String(v).trim().slice(0, 14)})`}`; };
      const list = s.columns.map((c, i) => [i, name(c, i)]);
      const status = h('div');
      const ready = () => { go.disabled = pick.word < 0 || (pick.status < 0 && !pick.as); };
      const go = btn('Find these words', () => job(go, async (alive, progress) => {
        const { items, empty, skipped } = sheetItems(s, pick);
        const notes = [skipped && `${num(skipped)} skipped by status`, emptyNote(empty)];
        if (!items.length) { say(['No words found.', ...notes].filter(Boolean).join(' · '), 'warn'); return; }
        const r = await matchAll({ items }, alive, progress);
        if (r) review(r, { label: file.name, notes });
      }), '.main');
      const change = (key) => (v) => { pick[key] = Number(v); result.replaceChildren(); if (key === 'status') drawStatus(); ready(); };
      function drawStatus() {
        pick.map = {};
        pick.as = null;
        if (pick.status < 0) { status.replaceChildren(levelField((as) => { pick.as = as; result.replaceChildren(); ready(); })); return; }
        const values = statusValues(s.columns[pick.status].values);
        for (const v of values) pick.map[v.value] = v.as;
        status.replaceChildren(h('table', null, h('thead', null, h('tr', null, h('th', null, 'Written in the file'), h('th', null, 'Rows'), h('th', null, 'Comes in as'))), h('tbody', null, values.map((v) => h('tr', null,
          h('td', { lang: 'ja' }, v.value || '(empty)', v.sure || !v.value ? '' : h('span.sub', null, ' Please check')), h('td', null, num(v.n)),
          h('td', null, select([['known', AS.known], ['tracking', AS.tracking], ['skip', 'Leave out']], v.as, (x) => { pick.map[v.value] = x; }, `Meaning of ${v.value || 'an empty cell'}`)))))));
      }
      drawStatus();
      ready();
      setup.replaceChildren(h('p.help', null, `${file.name}: ${num(s.rows)} rows. ${s.word < 0 ? 'Choose the column with the words.' : 'These columns are a guess, so have a look.'}`),
        all.length > 1 ? field('Sheet', '', select(all.map((x, i) => [i, x.name]), all.indexOf(now), (v) => { result.replaceChildren(); columns(file, all, all[v]); }, 'Sheet')) : '',
        field('Word', '', select([[-1, 'Choose'], ...list], pick.word, change('word'), 'Column with the word')),
        field('Reading', 'Tells words with the same kanji apart.', select([[-1, 'None'], ...list], pick.reading, change('reading'), 'Column with the reading')),
        field('Status', 'A column that says how well you know each word, if there is one.', select([[-1, 'None'], ...list], pick.status, change('status'), 'Column with the status')),
        status, h('div.bar', null, go));
    }
  }

  // -------------------------------------------------------------- pasted text

  function pasteTab(box, text = '', label = 'Pasted text') {
    let kind = kindOfText(text);
    let chosen = false;
    let as = null;
    const about = h('p.help', { style: { 'margin-top': '10px' } });
    const area = h('textarea', { lang: 'ja', spellcheck: 'false', placeholder: '食べる\n勉強\n一生懸命', 'aria-label': 'Words or text', oninput: () => { if (!chosen) { kind = kindOfText(area.value); mode.mark(kind); } explain(); } });
    area.value = text;
    const explain = () => {
      go.disabled = !area.value.trim() || (kind === 'list' && !as);
      level.hidden = kind !== 'list';
      about.textContent = kind === 'list' ? 'One word on each line, or separated by commas.'
        : 'Every word in the text is found, without names, particles, times and links. They come in as learning: a chat or article shows that you met a word, not that you know it.';
    };
    const mode = seg([['list', 'A list of words'], ['text', 'Sentences or a chat']], kind, (v) => { kind = v; chosen = true; explain(); }, 'What you pasted');
    const level = levelField((v) => { as = v; result.replaceChildren(); explain(); });
    const go = btn('Find these words', () => job(go, async (alive, progress) => {
      if (kind === 'list') {
        const { items, empty } = listItems(area.value, as);
        if (!items.length) { say('No Japanese words found in this text.', 'warn'); return; }
        const r = await matchAll({ items }, alive, progress);
        if (r) review(r, { label, notes: [empty && `${num(empty)} lines without a word`] });
        return;
      }
      const texts = textParts(area.value);
      const r = texts.length ? await matchAll({ texts }, alive, progress) : { rows: [] };
      if (!r) return;
      if (!r.rows.length) { say('No Japanese words found in this text.', 'warn'); return; }
      review(r, { label, as: 'tracking', counted: true });
    }), '.main');
    explain();
    box.replaceChildren(area, h('div.bar', null, mode), about, level, h('div.bar', null, go));
  }

  const TABS = { anki: ankiTab, sheet: sheetTab, paste: pasteTab };
  const tabs = seg([['anki', 'Anki deck'], ['sheet', 'File'], ['paste', 'Paste text']], '', (v) => {
    run++;
    bar.hidden = true;
    say('');
    result.replaceChildren();
    // A fresh box each time, so a slow answer for the old tab can't draw over the new one.
    const box = h('div');
    body.replaceChildren(box);
    TABS[v](box);
  }, 'Where your words are');
  return h('div.iw', null, h('p.help', null, 'For words you already know or are learning somewhere else. Nothing is saved until you press Add.'), h('div.bar', null, tabs), body, bar, line, result);
}
