import { FREQUENCY_LISTS } from '../core/frequency.js';
import { h, add } from '../ui/shared/dom.js';
import { icon } from '../ui/shared/icons.js';
import { pitch } from './text.js';
import { place } from './place.js';

const WORD_LABEL = { new: 'New', tracking: 'Learning', covered: 'All in flashcards', known: 'Known', ignored: 'Ignored' };
const SENSE_LABEL = { in_flashcards: 'In flashcards', known: 'Known', dismissed: 'Dismissed' };
const KEYS = '1234567890';

const isDone = (s) => Boolean(s && s.status !== 'new' && !s.guessed);
const BLANK = { status: 'new', covered: 0, total: 0, senses: {}, lookups: 0 };
const stateOf = (group) => group.state ?? BLANK;

function drawStatus(el, s) {
  const status = s.status ?? 'new';
  const total = s.total ?? 0;
  el.className = `status ${status}`;
  el.replaceChildren(h(`span.dot${status === 'new' ? '.ring' : ''}`),
    h('span', null, s.assumed ? 'Assumed known' : s.needsDefinitionCheck ? 'Known, definitions unchecked' : WORD_LABEL[status] ?? status));
  if ((total > 1 && status !== 'known' && status !== 'ignored') || s.needsDefinitionCheck) add(el, h('b', null, `${s.covered ?? 0} of ${total}`));
  if (s.newDefinitions) add(el, h('b', null, `${s.newDefinitions} new`));
}

/**
 * One popup. Draws what it is given and reports what was pressed; it does not talk to the extension.
 *
 * Words with the same spelling here (人気: にんき, ひとけ) are all listed, so one click settles which one it
 * was. Shorter words at the same place are behind the buttons in the header.
 *
 * on: { pick(senses, entry, group), sense(sense, status, group), all(status, group), flags(patch, group),
 *   confirm(sense, saved, group), extra(sense, group), edit(cardId, group), play(group), page(), hover(event), move(event), leave(event) }
 */
export class Popup {
  /**
   * @param {{groups:object[], options:object, on:object, dictNames?:Object<string,string>, master:string}} input
   */
  constructor({ groups, options, on, dictNames = {}, master }) {
    this.groups = groups;
    /** groups with the same source text are one page */
    this.pages = [...Map.groupBy(groups, (g) => g.source).values()];
    this.options = options;
    this.on = on;
    this.dictNames = dictNames;
    this.master = master;
    this.index = 0;
    this.active = -1;
    this.selected = new Set();
    /** what is happening to a definition right now: sense id -> {kind, text} */
    this.progress = new Map();
    /** definitions put under the card's own: sense id -> 'busy' | 'on' | 'wait' (for the next card) */
    this.extras = new Map();
    /** the card just made: {group, run} to edit it */
    this.made = null;
    /** cards made here: sense id -> card id */
    this.cards = {};
    /** recordings: group -> 'busy' | 'none' */
    this.sounds = new Map();
    this.message = null;
    this.el = h('div.pop', { role: 'dialog', 'aria-label': 'Dictionary', tabIndex: -1 });
    this.el.addEventListener('pointerover', (e) => this.on.hover?.(e));
    this.el.addEventListener('pointermove', (e) => this.on.move?.(e));
    this.el.addEventListener('pointerleave', (e) => this.on.leave?.(e));
    // Keep the page's text selection and focus as they are.
    this.el.addEventListener('mousedown', (e) => { if (e.target.closest('button')) e.preventDefault(); });
    this.draw();
  }

  get page() { return this.pages[this.index]; }
  /** The word in the header. */
  get group() { return this.page[0]; }
  get state() { return stateOf(this.group); }

  // ------------------------------------------------------------ drawing

  draw() {
    const g = this.group;
    this.rows = [];
    this.playEls = new Map();
    this.selected.clear();
    this.statusEl = h('div.status', { role: 'status' });
    this.countEl = h('div.count', { role: 'status' });
    this.stripEl = h('div.strip', { 'aria-hidden': 'true' });
    this.listEl = h('div.list');
    this.footEl = h('div.foot');
    const long = [...g.term].length > 7;
    const head = h('div.head', null,
      h('div.top', null,
        h('div.word', null, this.readingLine(g), h(`h2.term${long ? '.long' : ''}`, { lang: 'ja', 'data-ja': true }, g.term)),
        h('div.side', null, this.statusEl, this.options.showCount ? this.countEl : null)),
      this.metaLine(g), this.rankLine(g), this.stripEl);
    this.others = [];
    for (const group of this.page) {
      if (group !== g) this.listEl.append(this.otherHead(group));
      add(this.listEl, this.sections(group));
    }
    this.el.replaceChildren(head, this.listEl, this.footEl);
    // The first definition starts out selected, so the letter keys work without pointing first.
    this.active = this.rows.length ? 0 : -1;
    /** still the selection made on opening: the learner has not chosen a row */
    this.preset = this.active === 0;
    this.refresh();
  }

  readingLine(g) {
    const accents = g.entries.flatMap((e) => e.accents ?? []);
    const line = h('div.reading', { lang: 'ja', 'data-ja': true });
    const seen = new Set();
    for (const a of accents) {
      const kana = a.kana || g.reading;
      const key = `${kana}|${a.pattern}`;
      if (typeof a.pattern !== 'number' || seen.has(key) || seen.size > 2) continue;
      seen.add(key);
      line.append(h('span.beats', { title: a.pattern ? `Pitch falls after beat ${a.pattern}` : 'Pitch does not fall' },
        pitch(kana, a.pattern).map((m) => h(`span.beat${m.high ? '.high' : ''}${m.fall ? '.fall' : ''}`, null, m.text))),
      h('span.fallno', null, a.pattern));
    }
    if (!seen.size && g.reading !== g.term) line.append(g.reading);
    return add(line, this.playButton(g));
  }

  /** None when recordings are switched off: there would be nothing to hear. */
  playButton(g) {
    if (this.options.recordings === false) return null;
    const el = h('button.play', { type: 'button', tabIndex: -1, onclick: (e) => { e.stopPropagation(); this.on.play?.(g); } }, icon('sound', 15));
    this.playEls.set(g, el);
    this.drawPlay(g);
    return el;
  }

  drawPlay(g) {
    const el = this.playEls.get(g);
    if (!el) return;
    const state = this.sounds.get(g);
    const label = state === 'none' ? 'No recording of this word' : 'Hear this word (P)';
    el.className = `play ${state ?? ''}`;
    el.title = label;
    el.setAttribute('aria-label', label);
    el.setAttribute('aria-disabled', String(state === 'none'));
  }

  /** @param {'busy'|'none'|null} state */
  setSound(g, state) {
    state ? this.sounds.set(g, state) : this.sounds.delete(g);
    this.drawPlay(g);
  }

  metaLine(g) {
    const line = h('div.meta');
    if (g.source && g.source !== g.term && g.reasons?.length) {
      line.append(h('span', null, h('span.from', { lang: 'ja' }, g.source), ` · ${g.reasons.join(', ')}`));
    }
    if (this.page.length > 1) {
      line.append(h('div.also', null, 'also', this.page.slice(1, 4).map((other, i) =>
        h('button.jump', { type: 'button', lang: 'ja', onclick: () => this.others[i].el.scrollIntoView({ block: 'start' }) }, other.term === g.term ? other.reading : other.term))));
    }
    if (this.pages.length > 1) {
      line.append(h('div.alts', { role: 'group', 'aria-label': 'Longer and shorter words here' }, this.pages.slice(0, 6).map(([first], i) =>
        h('button.alt', { type: 'button', 'aria-pressed': String(i === this.index), lang: 'ja', onclick: () => this.show(i) }, first.term))));
    }
    return line;
  }

  /** How common the word is: its rank in each list that is switched on. */
  rankLine(g) {
    const shown = (this.options.frequencyLists ?? FREQUENCY_LISTS).filter((l) => g.ranks?.[l.id] && this.options.frequency?.includes(l.id));
    if (!shown.length) return null;
    return h('div.ranks', { role: 'group', 'aria-label': 'How common this word is' }, shown.map((l) => {
      const n = g.ranks[l.id].toLocaleString('en-US');
      return h('span.rank', { title: `Number ${n} of the most common words. ${l.about}` }, l.label, h('b', null, n));
    }));
  }

  /** Heading for another word that is written the same here. */
  otherHead(group) {
    const state = h('span.status');
    const el = h('div.other', null, h('span.oterm', { lang: 'ja', 'data-ja': true }, group.term),
      group.reading !== group.term ? h('span.oread', { lang: 'ja' }, group.reading) : null, this.playButton(group), state);
    this.others.push({ group, state, el });
    return el;
  }

  sections(g) {
    const byDict = new Map();
    for (const entry of g.entries) byDict.set(entry.dict, [...(byDict.get(entry.dict) ?? []), entry]);
    if (!g.entries.some((e) => e.senses?.length)) return h('div.empty', null, 'No definitions for this word.');
    return [...byDict].map(([dict, entries]) => h('section.dict', { 'data-dict': dict },
      h('div.dictname', null, h('span', null, this.dictNames[dict] ?? dict),
        entries.some((e) => e.common) ? h('span.extra', null, 'common word') : null),
      entries.flatMap((entry) => this.entryRows(entry, g))));
  }

  entryRows(entry, group) {
    const out = [];
    let lastPos = null;
    for (const sense of entry.senses ?? []) {
      const pos = (sense.pos?.length ? sense.pos : entry.pos ?? []).map(posName).filter(Boolean).join(', ');
      if (pos && pos !== lastPos) out.push(h('div.pos', null, pos));
      lastPos = pos || lastPos;
      out.push(this.row(entry, sense, group));
    }
    return out;
  }

  row(entry, sense, group) {
    const i = this.rows.length;
    const gloss = sense.gloss?.length ? sense.gloss.join('; ') : '(no text)';
    const ja = /[\u3041-\u30ff]/.test(gloss) || undefined;
    const notes = [...(sense.misc ?? []), ...(sense.notes ?? [])].filter(Boolean);
    const eg = this.options.examples ? sense.examples?.[0] : null;
    const tag = h('span.tag');
    const def = h(`button.def${i < KEYS.length ? '.keyed' : ''}`, {
      type: 'button',
      onclick: (e) => (e.shiftKey || this.selected.size ? this.toggle(i) : this.pick(i)),
    },
    h('span.num', { 'aria-hidden': 'true' }, i + 1),
    h('span.body', { lang: ja ? 'ja' : 'en', 'data-ja': ja },
      gloss,
      notes.length ? h('span.note', { 'data-ja': true }, notes.join(' · ')) : null,
      eg?.ja ? h('span.eg', { lang: 'ja', 'data-ja': true }, eg.ja, eg.en ? h('i', { lang: 'en' }, eg.en) : null) : null),
    tag);
    const tools = h('div.tools');
    // The other dictionaries can go under the definition that is being learned.
    const plus = entry.dict === this.master ? null : h('button.plus', { type: 'button', tabIndex: -1, onclick: (e) => { e.stopPropagation(); this.on.extra?.(sense, group); } });
    const el = h('div.row', { onpointerenter: () => this.setActive(i, false) }, def, plus, tools);
    this.rows.push({ i, entry, sense, group, el, def, tag, tools, plus });
    return el;
  }

  /** Bring statuses, counts and messages up to date without rebuilding anything. */
  refresh() {
    const s = this.state;
    drawStatus(this.statusEl, s);
    for (const o of this.others) drawStatus(o.state, stateOf(o.group));

    this.setCount(this.count ?? s.lookups ?? 0);

    const counted = this.rows.filter((r) => r.group === this.group && r.entry.dict === this.master);
    this.stripEl.hidden = counted.length < 2;
    this.stripEl.style.display = counted.length < 2 ? 'none' : '';
    // Dismissed definitions don't count, so they have no segment.
    this.stripEl.replaceChildren(...counted.map((r) => s.senses?.[r.sense.id]).filter((x) => x?.status !== 'dismissed')
      .map((x) => h('span.seg', { class: x ? `${x.guessed ? 'guessed' : x.status}` : '' })));
    for (const r of this.rows) this.refreshRow(r, stateOf(r.group).senses?.[r.sense.id]);
    this.drawFoot();
  }

  refreshRow(r, saved) {
    const p = this.progress.get(r.sense.id);
    const done = isDone(saved);
    r.el.className = ['row', saved?.status ?? 'new', done && 'done', p && (p.kind === 'creating' ? 'busy' : 'told'),
      r.plus && 'hasplus', this.selected.has(r.i) && 'selected', r.i === this.active && 'active', r.i === this.active && this.preset && 'preset'].filter(Boolean).join(' ');
    r.def.setAttribute('aria-pressed', String(this.selected.has(r.i)));
    r.def.title = done ? 'Make another card with this meaning' : 'Make a card with this meaning';
    const tag = p ?? (saved?.guessed ? { kind: 'guessed', text: 'Guessed' }
      : done ? { kind: saved.status, text: SENSE_LABEL[saved.status], icon: saved.status === 'dismissed' ? null : 'check' } : null);
    r.tag.className = `tag ${tag?.kind ?? ''}`;
    r.tag.replaceChildren(...(tag ? [tag.icon ? icon(tag.icon, 13) : '', tag.text ?? ''].filter(Boolean) : []));
    if (r.plus) {
      const extra = this.extras.get(r.sense.id);
      const label = { on: 'On your card', busy: 'Adding…', wait: 'Goes on your next card for this word. Click to leave it out.' }[extra] ?? 'Add to your card, under its definition (+)';
      r.plus.className = `plus ${extra ?? ''}`;
      r.plus.title = label;
      r.plus.setAttribute('aria-label', label);
      r.plus.replaceChildren(icon(extra === 'on' ? 'check' : 'plus', 15));
    }
    const tool = (name, label, status) => h('button.tool', { type: 'button', title: label, 'aria-label': label, tabIndex: -1,
      onclick: (e) => { e.stopPropagation(); this.on.sense?.(r.sense, status, r.group); } }, icon(name, 15));
    const cardId = this.cards[r.sense.id];
    const edit = cardId ? [h('button.tool', { type: 'button', title: 'Edit its card', 'aria-label': 'Edit its card', tabIndex: -1,
      onclick: (e) => { e.stopPropagation(); this.on.edit?.(cardId, r.group); } }, icon('edit', 15))] : [];
    r.tools.replaceChildren(...edit, ...(saved?.guessed
      ? [h('button.tool.wide', { type: 'button', tabIndex: -1, title: 'This guess was right (C)', onclick: () => this.on.confirm?.(r.sense, saved, r.group) }, icon('check', 14), 'Right'),
        tool('undo', 'Undo (U)', 'new')]
      : done ? [tool('undo', 'Undo (U)', 'new')]
        : [tool('check', 'I know this one (K)', 'known'), tool('dismiss', 'Dismiss this one (D)', 'dismissed')]));
  }

  drawFoot() {
    const s = this.state;
    const btn = (label, fn, cls = '', extra = {}) => h(`button.act${cls}`, { type: 'button', onclick: fn, ...extra }, label);
    if (this.selected.size) {
      const n = this.selected.size;
      this.footEl.replaceChildren(btn(n === 1 ? 'Make card' : `Make one card from ${n}`, () => this.pickSelected(), '.main'),
        btn('Cancel', () => { this.selected.clear(); this.refresh(); }));
      return;
    }
    if (this.message) {
      const m = this.message;
      this.footEl.replaceChildren(h(`div.say${m.tone ? `.${m.tone}` : ''}`, { role: 'status' }, m.text),
        ...(m.actions ?? []).map((a) => btn(a.label, a.run, a.main ? '.main' : '')));
      return;
    }
    const open = this.rows.filter((r) => r.group === this.group && r.entry.dict === this.master && !isDone(s.senses?.[r.sense.id])).length;
    const rest = (s.covered ?? 0) > 0 ? 'the rest' : 'all';
    this.footEl.replaceChildren(
      btn(`Mark ${rest} known`, () => this.on.all?.('known', this.group), '', { disabled: !open }),
      btn(`Dismiss ${rest}`, () => this.on.all?.('dismissed', this.group), '', { disabled: !open }),
      this.made?.group === this.group ? (this.options.width < 420
        ? h('button.act.icononly', { type: 'button', title: 'Edit the card', 'aria-label': 'Edit the card', onclick: this.made.run }, icon('edit', 16)) : btn('Edit card', this.made.run)) : '',
      h('span.gap'),
      h('button.act.icononly', { type: 'button', 'aria-pressed': String(Boolean(s.pinned)), title: s.pinned ? 'Stop keeping as learning' : 'Keep as learning',
        'aria-label': 'Keep as learning', onclick: () => this.on.flags?.({ pinned: !s.pinned }, this.group) }, icon('pin', 16)),
      h('button.act.icononly', { type: 'button', 'aria-pressed': String(s.status === 'ignored'), title: s.status === 'ignored' ? 'Stop ignoring this word' : 'Ignore this word, such as a name',
        'aria-label': 'Ignore this word', onclick: () => this.on.flags?.({ ignored: s.status !== 'ignored' }, this.group) }, icon('hide', 16)));
  }

  setCount(n) {
    this.count = n;
    this.countEl.textContent = n > 0 ? `Looked up ${n} ${n === 1 ? 'time' : 'times'}` : 'First look-up';
  }

  /** @param {{text:string, tone?:string, actions?:{label:string,run:Function,main?:boolean}[]}|null} message */
  say(message) {
    this.message = message;
    this.drawFoot();
  }

  /** @param {'busy'|'on'|'wait'|null} state */
  setExtra(sense, state) {
    state ? this.extras.set(sense.id, state) : this.extras.delete(sense.id);
    this.refresh();
  }

  /** @param {Object<string,string>} cards sense id -> card id */
  setCards(cards) {
    if (!Object.keys(cards).length) return;
    Object.assign(this.cards, cards);
    this.refresh();
  }

  /** Definitions chosen before there was a card for this word. */
  waitingExtras(group) {
    return this.rows.filter((r) => r.group === group && this.extras.get(r.sense.id) === 'wait').map((r) => r.sense);
  }

  setProgress(senses, progress) {
    for (const s of senses) progress ? this.progress.set(s.id, progress) : this.progress.delete(s.id);
    this.refresh();
  }

  // ------------------------------------------------------------ choosing

  show(i) {
    if (i === this.index || !this.pages[i]) return;
    this.index = i;
    this.count = undefined;
    this.message = null;
    this.draw();
    this.on.page?.();
  }

  pick(i) {
    const r = this.rows[i];
    if (!r || this.progress.get(r.sense.id)?.kind === 'creating') return;
    this.on.pick?.([r.sense], r.entry, r.group);
  }

  toggle(i) {
    const r = this.rows[i];
    if (!r) return;
    // One card is about one word.
    for (const j of this.selected) if (this.rows[j].group !== r.group) this.selected.delete(j);
    this.selected.has(i) ? this.selected.delete(i) : this.selected.add(i);
    this.message = null;
    this.refresh();
  }

  pickSelected() {
    const rows = [...this.selected].sort((a, b) => a - b).map((i) => this.rows[i]);
    this.selected.clear();
    if (rows.length) this.on.pick?.(rows.map((r) => r.sense), rows[0].entry, rows[0].group);
  }

  setActive(i, scroll = true) {
    if (this.preset) {
      this.preset = false;
      this.rows[this.active]?.el.classList.remove('preset');
    }
    if (i === this.active || i < 0 || i >= this.rows.length) return;
    this.rows[this.active]?.el.classList.remove('active');
    this.active = i;
    this.rows[i].el.classList.add('active');
    if (scroll) this.rows[i].el.scrollIntoView({ block: 'nearest' });
  }

  /**
   * @param {{arrows?:boolean}} o  false: arrows and Enter stay the page's (a hover popup the pointer is not on)
   * @returns {boolean} true if the key was for the popup
   */
  key(e, { arrows = true } = {}) {
    const digit = /^(?:Digit|Numpad)(\d)$/.exec(e.code)?.[1];
    if (digit) {
      const i = KEYS.indexOf(digit);
      if (this.rows[i]) { this.setActive(i); e.shiftKey ? this.toggle(i) : this.pick(i); }
      return true;
    }
    const r = this.rows[this.active];
    if (arrows && e.key === 'ArrowDown') { this.setActive(Math.min(this.rows.length - 1, this.active + 1)); return true; }
    if (arrows && e.key === 'ArrowUp') { this.setActive(Math.max(0, this.active - 1)); return true; }
    if (e.key === 'Enter' && (this.selected.size || (arrows && r))) {
      if (this.selected.size) this.pickSelected();
      else if (e.shiftKey) this.toggle(this.active);
      else this.pick(this.active);
      return true;
    }
    const letter = e.key.toLowerCase();
    const saved = r && stateOf(r.group).senses?.[r.sense.id];
    let run = null;
    if (letter === 'p') run = () => this.options.recordings !== false && this.on.play?.(r?.group ?? this.group);
    else if (!r) return false;
    else if (letter === '+' && r.plus) run = () => this.on.extra?.(r.sense, r.group);
    else if (letter === 'k') run = () => this.on.sense?.(r.sense, 'known', r.group);
    else if (letter === 'd') run = () => this.on.sense?.(r.sense, 'dismissed', r.group);
    else if (letter === 'u') run = () => this.on.sense?.(r.sense, 'new', r.group);
    else if (letter === 'c' && saved?.guessed) run = () => this.on.confirm?.(r.sense, saved, r.group);
    if (!run) return false;
    if (!e.repeat) run(); // a held key is still ours, but acts once
    return true;
  }

  // ------------------------------------------------------------ position

  /**
   * @param {{left:number,top:number,right:number,bottom:number}} at the word, in the page's pixels
   * @param {{scale?:number}} o scale: size of our pixels in the page's, see Host.setZoom. From here on all is in ours.
   */
  position(at, { vertical = false, prefer = 'above', scale = 1 } = {}) {
    const word = { left: at.left / scale, top: at.top / scale, right: at.right / scale, bottom: at.bottom / scale };
    const view = { width: innerWidth / scale, height: innerHeight / scale };
    const width = Math.min(this.options.width, view.width - 16);
    const s = this.el.style;
    s.width = `${width}px`;
    s.maxHeight = `${this.options.maxHeight}px`;
    s.height = '';
    const natural = Math.min(this.el.offsetHeight || this.options.maxHeight, this.options.maxHeight);
    const p = place(word, { width, height: natural }, view, { vertical, prefer: this.side && this.side !== 'left' && this.side !== 'right' ? this.side : prefer });
    this.side = p.side;
    s.left = `${Math.round(p.left)}px`;
    s.maxHeight = `${Math.floor(p.maxHeight)}px`;
    if (p.side === 'above') { s.top = ''; s.bottom = `${Math.round(view.height - p.top - p.maxHeight)}px`; }
    else { s.bottom = ''; s.top = `${Math.round(p.top)}px`; }
  }
}

const POS = {
  n: 'noun', pn: 'pronoun', 'adj-i': 'i-adjective', 'adj-ix': 'i-adjective', 'adj-na': 'na-adjective', 'adj-no': 'takes の', 'adj-pn': 'before nouns',
  adv: 'adverb', 'adv-to': 'adverb with と', vt: 'transitive', vi: 'intransitive', v1: 'ichidan verb', 'v1-s': 'ichidan verb', vs: 'suru verb', 'vs-i': 'suru verb',
  'vs-s': 'suru verb', vk: 'kuru verb', vz: 'zuru verb', exp: 'expression', int: 'interjection', conj: 'conjunction', prt: 'particle', aux: 'auxiliary',
  'aux-v': 'auxiliary verb', 'aux-adj': 'auxiliary adjective', cop: 'copula', ctr: 'counter', num: 'number', pref: 'prefix', suf: 'suffix', 'n-suf': 'noun suffix', 'n-pref': 'noun prefix', unc: '',
};
/** Dictionary codes in plain words. Text that is not a code is shown as it is. */
export function posName(code) {
  const c = String(code);
  if (Object.hasOwn(POS, c)) return POS[c];
  if (/^v5/.test(c)) return 'godan verb';
  return c;
}
