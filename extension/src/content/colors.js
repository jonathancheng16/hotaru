import { hasRange, inRange } from '../core/frequency.js';
import { blockRun, findBlocks, nearParts } from './scan.js';
import { counts, looksJapanese, sentences } from './text.js';

const PAINTED = ['new', 'tracking', 'covered'];
/** Highlight name for a status. New words have one for each color they can be given. */
const nameOf = (status, show) => (status === 'new' && show.newColor && show.newColor !== 'blue' ? `hotaru-new-${show.newColor}` : `hotaru-${status}`);
const LONG = 5000; // characters; longer blocks are colored only around the screen, not whole
const BATCH = 1500; // characters asked for at once
/** A long block running through several columns or pages. The observer sees only the first, so its parts are followed instead. */
const spread = (el) => el.getClientRects().length > 1 && el.textContent.length >= LONG;
const idle = () => new Promise((r) => requestIdleCallback(r, { timeout: 500 }));
/** Events after which hidden text may have appeared: fades, tabs, things that open. */
const REVEALS = ['transitionend', 'animationend', 'click', 'keyup', 'pointerover'];

/** Can this text be seen? Not when hidden, fully transparent, or squeezed to nothing. */
function seen(range) {
  const el = range.startContainer.parentElement;
  if (!el?.checkVisibility({ opacityProperty: true, visibilityProperty: true })) return false;
  const box = range.getBoundingClientRect();
  const around = el.getBoundingClientRect();
  return box.width > 0 && box.height > 0 && around.width > 1 && around.height > 1; // 1px: text for screen readers
}

/**
 * Colours words by status with the CSS Custom Highlight API. Works only on paragraphs near the
 * screen, and lets go of them when they scroll away.
 */
export class PageColors {
  /** @param {{rpc:Function, show:object, ours:(el:Element)=>boolean}} o  `show` is settings.colors */
  constructor({ rpc, show, ours }) {
    this.rpc = rpc;
    this.ours = ours;
    this.show = show;
    this.running = false;
    this.states = {};
    this.ranks = {}; // word key -> rank, only while a rank range is set
    /** paragraph -> {text, tokens, marks} */
    this.blocks = new WeakMap();
    /** long block -> {run, parts, on: part number -> marks}, while it is near the screen */
    this.long = new Map();
    /** word key -> set of marks on screen */
    this.marks = new Map();
    /** marks left plain because their text can't be seen; looked at again when the page changes what shows */
    this.unseen = new Set();
    /** Goes up on each stop and start, so an answer asked for before is not painted after. */
    this.gen = 0;
  }

  start() {
    if (this.running || !globalThis.Highlight || !CSS.highlights || !document.body) return;
    this.running = true;
    this.gen++;
    this.ranks = {}; // the list may have changed
    this.paint = Object.fromEntries(PAINTED.map((s) => [s, new Highlight()]));
    this.names = PAINTED.map((s) => nameOf(s, this.show));
    PAINTED.forEach((s, i) => CSS.highlights.set(this.names[i], this.paint[s]));
    this.queue = new Set();
    this.near = new WeakSet(); // paragraphs the observer says are near the screen
    this.view = new IntersectionObserver((list) => {
      for (const { target, isIntersecting } of list) {
        if (isIntersecting) this.near.add(target); else this.near.delete(target);
        isIntersecting || spread(target) ? this.enter(target) : this.leave(target);
      }
    }, { rootMargin: '60% 0px' });
    this.changes = new MutationObserver((list) => this.changed(list));
    this.changes.observe(document.body, { childList: true, characterData: true, subtree: true });
    this.moved = () => this.follow();
    this.sizes = new ResizeObserver(this.moved);
    this.sizes.observe(document.body);
    addEventListener('scroll', this.moved, { passive: true, capture: true });
    addEventListener('resize', this.moved, { passive: true });
    for (const type of REVEALS) addEventListener(type, this.moved, { passive: true, capture: true });
    this.scan(document.body);
  }

  stop() {
    if (!this.running) return;
    this.running = false;
    this.gen++;
    this.view.disconnect();
    this.changes.disconnect();
    this.sizes.disconnect();
    removeEventListener('scroll', this.moved, { capture: true });
    removeEventListener('resize', this.moved);
    for (const type of REVEALS) removeEventListener(type, this.moved, { capture: true });
    clearTimeout(this.peek);
    this.peek = null;
    this.unseen.clear();
    this.fresh = null;
    clearTimeout(this.timer);
    this.timer = null;
    this.dirty = null;
    clearTimeout(this.soon);
    this.soon = null;
    this.long.clear();
    this.near = new WeakSet();
    for (const name of this.names) CSS.highlights.delete(name);
    this.marks.clear();
    this.blocks = new WeakMap();
  }

  /** Look for paragraphs under `roots`. Nothing is done until the page has shown Japanese. */
  scan(roots) {
    if (!this.seenJapanese) {
      if (![roots].flat().some((n) => looksJapanese(n.textContent ?? ''))) return Promise.resolve();
      this.seenJapanese = true;
      roots = document.body; // kanji-only text seen before is Japanese after all
    }
    return findBlocks(roots, (b) => this.view.observe(b), { idle, stopped: () => !this.running, skip: this.ours });
  }

  changed(list) {
    this.dirty ??= new Set(); // where something changed: its paragraph is colored again
    this.fresh ??= new Set(); // what is new: only this is searched for paragraphs
    for (const m of list) {
      const text = m.type === 'characterData';
      const el = text ? m.target.parentElement : m.target;
      if (!el || this.ours(el)) continue;
      this.dirty.add(el);
      for (const node of text ? [m.target] : m.addedNodes) this.fresh.add(node);
    }
    this.timer ??= setTimeout(() => {
      this.timer = null;
      const dirty = [...this.dirty].filter((el) => el.isConnected);
      const fresh = [...this.fresh].filter((n) => n.isConnected && (n.nodeType === Node.TEXT_NODE || n.nodeType === Node.ELEMENT_NODE));
      this.dirty = this.fresh = null;
      if (!this.running) return;
      for (const el of dirty) {
        // A change can start or end a paragraph anywhere above it, up to the next block.
        for (let p = el, i = 0; p && i < 6; p = p.parentElement, i++) if (this.blocks.has(p) || this.long.has(p)) { this.leave(p); this.enter(p); }
      }
      if (fresh.length) this.scan(fresh);
      this.follow();
    }, 250);
  }

  /** The page moved under the screen: long blocks need other parts colored, and hidden text may show now. */
  follow() {
    if (this.unseen.size) {
      this.peek ??= setTimeout(() => {
        this.peek = null;
        if (this.running) for (const mark of [...this.unseen]) this.apply(mark);
      }, 250);
    }
    if (!this.long.size) return;
    this.soon ??= setTimeout(() => {
      this.soon = null;
      if (this.running) for (const block of this.long.keys()) this.enter(block);
    }, 60);
  }

  enter(block) {
    this.queue.add(block);
    this.working ??= this.work().finally(() => { this.working = null; });
  }

  async work() {
    while (this.queue.size && this.running) {
      await idle();
      const batch = [];
      const more = [];
      let size = 0;
      const kana = new Map(); // parent -> has kana, for this pass
      const nearKana = (el) => { if (!el) return false; let k = kana.get(el); if (k === undefined) kana.set(el, k = looksJapanese(el.textContent ?? '')); return k; };
      for (const block of this.queue) {
        this.queue.delete(block);
        let long = this.long.get(block);
        if (!long) {
          const run = blockRun(block, LONG);
          if (!looksJapanese(run.text) && !nearKana(block.parentElement)) continue;
          if (run.text.length < LONG) {
            batch.push({ block, run, parts: pieces(run.text) });
            size += run.text.length;
          } else {
            const whole = blockRun(block, Infinity);
            this.long.set(block, long = { run: whole, parts: pieces(whole.text), on: new Map() });
          }
        }
        if (long) {
          const parts = this.missing(block, long);
          const now = [];
          while (parts.length && size <= BATCH) { now.push(parts.shift()); size += now.at(-1).text.length; }
          if (now.length) batch.push({ block, run: long.run, parts: now, long });
          if (parts.length) more.push(block);
        }
        if (size > BATCH) break;
      }
      for (const block of more) this.queue.add(block);
      const jobs = batch.flatMap((b) => b.parts.map((p) => ({ b, ...p })));
      if (!jobs.length) continue;
      const gen = this.gen;
      let answer;
      try { answer = await this.rpc('dict.tokenize', { compact: true, texts: jobs.map((j) => j.text), ...(hasRange(this.show) && { ranks: this.show.rangeList }) }); } catch { return; }
      if (!this.running) return;
      if (gen !== this.gen) continue; // stopped and started meanwhile: the new start scans again
      Object.assign(this.states, answer.states);
      Object.assign(this.ranks, answer.ranks);
      for (const { block, long } of batch) if (!long) { this.leave(block); if (this.near.has(block)) this.blocks.set(block, []); }
      jobs.forEach(({ b, start, i }, n) => {
        let marks;
        if (!b.long) marks = this.blocks.get(b.block);
        else if (this.long.get(b.block) === b.long) b.long.on.set(i, marks = []); // else it changed or left meanwhile
        if (marks) this.mark(marks, b.run, start, answer.tokens[n] ?? []);
      });
    }
  }

  /** Parts of a long block that need colors now, those on screen first. Lets go of the ones far away. */
  missing(block, long) {
    const { visible, near, keep } = nearParts(block, long.run, long.parts);
    for (const [i, marks] of long.on) if (!keep.has(i)) { this.drop(marks); long.on.delete(i); }
    return [...new Set([...visible, ...near])].filter((i) => !long.on.has(i)).map((i) => ({ ...long.parts[i], i }));
  }

  /** Color the words of one text and remember them in `mine`. */
  mark(mine, run, start, tokens) {
    for (const t of tokens) {
      if (!counts(t)) continue;
      const mark = { key: t.wordKey, ranges: run.ranges(start + t.start, start + t.end), on: null };
      mine.push(mark);
      if (!this.marks.has(mark.key)) this.marks.set(mark.key, new Set());
      this.marks.get(mark.key).add(mark);
      this.apply(mark);
    }
  }

  apply(mark) {
    const state = this.states[mark.key];
    const status = state?.related && state.status === 'new' ? 'tracking' : state?.status ?? 'new';
    let want = PAINTED.includes(status) && this.show[status] !== false && (status !== 'new' || inRange(this.ranks[mark.key], this.show)) ? status : null;
    // The page can read which words are colored, so words nobody can see stay plain.
    if (want && !mark.on && !mark.ranges.every(seen)) { this.unseen.add(mark); want = null; } else this.unseen.delete(mark);
    if (want === mark.on) return;
    for (const r of mark.ranges) {
      if (mark.on) this.paint[mark.on].delete(r);
      if (want) this.paint[want].add(r);
    }
    mark.on = want;
  }

  leave(block) {
    this.queue.delete(block);
    this.drop(this.blocks.get(block) ?? []);
    this.blocks.delete(block);
    for (const marks of this.long.get(block)?.on.values() ?? []) this.drop(marks);
    this.long.delete(block);
  }

  drop(marks) {
    for (const mark of marks) {
      if (mark.on) for (const r of mark.ranges) this.paint[mark.on].delete(r);
      this.unseen.delete(mark);
      const set = this.marks.get(mark.key);
      set?.delete(mark);
      if (set && !set.size) this.marks.delete(mark.key);
    }
  }

  update(states) {
    Object.assign(this.states, states);
    if (!this.running) return;
    for (const key of Object.keys(states)) for (const mark of this.marks.get(key) ?? []) this.apply(mark);
  }
}

/** Long paragraphs go out in sentence-sized pieces. */
export function pieces(text) {
  const out = [];
  let from = -1;
  let to = 0;
  for (const [a, b] of sentences(text)) {
    if (from >= 0 && b - from > 400) { out.push({ start: from, text: text.slice(from, to) }); from = -1; }
    if (from < 0) from = a;
    to = b;
  }
  if (from >= 0) out.push({ start: from, text: text.slice(from, to) });
  return out.flatMap((p) => (p.text.length <= LONG ? [p] : split(p)));
}

/** Text that never ends a sentence, such as a long list: cut after a comma or space, else where kana end. */
function split({ start, text }) {
  const out = [];
  for (let at = 0; at < text.length;) {
    let end = Math.min(text.length, at + 400);
    if (end < text.length) {
      const chunk = text.slice(at, end + 1);
      const cut = Math.max(...['、', '，', ',', '・', ' ', '　'].map((c) => chunk.lastIndexOf(c, 399))) + 1
        || (/^[^]*[ぁ-ゖ](?=[^ぁ-ゖー])/.exec(chunk)?.[0].length ?? 0);
      if (cut > 100) end = at + cut;
      else if (/[\ud800-\udbff]/.test(text[end - 1])) end--;
    }
    out.push({ start: start + at, text: text.slice(at, end) });
    at = end;
  }
  return out;
}
