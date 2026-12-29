/** Finding text in a page: what is under the pointer, and the text around it. Reads the DOM, never changes it. */

import { hasJapanese } from './text.js';

const SKIP = new Set(['RT', 'RP', 'RTC', 'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION', 'SVG', 'svg', 'CANVAS', 'VIDEO', 'AUDIO', 'IFRAME', 'OBJECT']);
const INLINE = /^(inline|ruby|contents|none$)/;

const isRubyText = (el) => el?.closest?.('rt,rp,rtc');

/** The element at a point, looking through open shadow roots. Collects the roots on the way. */
function deepElement(x, y) {
  let el = document.elementFromPoint(x, y);
  const roots = [];
  while (el?.shadowRoot) {
    const inner = el.shadowRoot.elementFromPoint(x, y);
    if (!inner || inner === el) break;
    roots.push(el.shadowRoot);
    el = inner;
  }
  return { el, roots };
}

function charRect(node, offset, x, y) {
  const text = node.data;
  if (offset < 0 || offset >= text.length) return null;
  let start = offset;
  if (/[\udc00-\udfff]/.test(text[start]) && start > 0) start--;
  const length = /[\ud800-\udbff]/.test(text[start]) ? 2 : 1;
  const range = document.createRange();
  range.setStart(node, start);
  range.setEnd(node, Math.min(text.length, start + length));
  for (const r of range.getClientRects()) {
    if (r.width && r.height && x >= r.left - 0.5 && x <= r.right + 0.5 && y >= r.top - 1 && y <= r.bottom + 1) {
      return { node, offset: start, rect: r };
    }
  }
  return null;
}

/** Exact search inside one element, for text the caret lookup can't reach (user-select:none and the like). */
function searchElement(el, x, y) {
  if (!el || (el.textContent?.length ?? 0) > 4000) return null;
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  for (let n = walker.nextNode(), count = 0; n && count < 300; n = walker.nextNode(), count++) {
    if (!n.data.trim()) continue;
    range.selectNodeContents(n);
    if (![...range.getClientRects()].some((r) => x >= r.left && x <= r.right && y >= r.top && y <= r.bottom)) continue;
    for (let i = 0; i < n.data.length; i++) {
      const hit = charRect(n, i, x, y);
      if (hit) return hit;
    }
  }
  return null;
}

/**
 * The character under a point.
 * @param {ShadowRoot} [inside] search in this shadow root only (our own popup)
 * @returns {{node:Text, offset:number, rect:DOMRect, el:Element}|null}
 */
export function hitTest(x, y, inside) {
  let { el, roots } = inside ? { el: inside.elementFromPoint(x, y), roots: [inside] } : deepElement(x, y);
  if (!el || el.isContentEditable || (SKIP.has(el.nodeName) && !isRubyText(el))) return null;
  const caret = document.caretPositionFromPoint(x, y, { shadowRoots: roots });
  let hit = null;
  if (caret?.offsetNode?.nodeType === Node.TEXT_NODE) {
    hit = charRect(caret.offsetNode, caret.offset, x, y) ?? charRect(caret.offsetNode, caret.offset - 1, x, y);
  }
  hit ??= searchElement(el, x, y);
  if (!hit) return null;
  // Pointing at furigana means the word below it.
  const rt = isRubyText(hit.node.parentElement);
  if (rt) {
    const base = baseOf(rt);
    if (!base) return null;
    hit = { node: base, offset: 0, rect: hit.rect };
  }
  return { ...hit, el };
}

function baseOf(rt) {
  const ruby = rt.closest('ruby');
  if (!ruby) return null;
  let base = null;
  const walker = document.createTreeWalker(ruby, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (rt.contains(n)) break;
    if (!isRubyText(n.parentElement) && n.data.trim()) base = n;
  }
  return base;
}

// ---------------------------------------------------------------- runs of text

function displays() {
  const seen = new Map();
  return (el) => {
    let d = seen.get(el);
    if (d === undefined) seen.set(el, d = getComputedStyle(el).display);
    return d;
  };
}

/** Steps through the text around a node, in one direction, until the edge of its paragraph. */
function* walk(node, forward, display) {
  const next = forward ? 'nextSibling' : 'previousSibling';
  const first = forward ? 'firstChild' : 'lastChild';
  let n = node;
  for (;;) {
    while (!n[next]) {
      n = n.parentNode;
      if (!n || n.nodeType !== Node.ELEMENT_NODE || !INLINE.test(display(n))) return;
    }
    n = n[next];
    for (;;) {
      if (n.nodeType === Node.TEXT_NODE) { yield n; break; }
      if (n.nodeType !== Node.ELEMENT_NODE) break;
      if (n.nodeName === 'BR') { yield null; break; }
      if (SKIP.has(n.nodeName)) break;
      const d = display(n);
      if (d === 'none') break;
      if (!INLINE.test(d)) return;
      if (!n[first]) break;
      n = n[first];
    }
  }
}

/** Text pieces joined into one string, remembering where each character came from. */
class Run {
  constructor() {
    this.text = '';
    this.nodes = [];
    this.offsets = [];
  }

  push(node) {
    if (!node) { this.#char('\n', null, 0); return; }
    const s = node.data;
    // Text directly in a shadow root has no parent element.
    const el = node.parentElement ?? node.parentNode?.host;
    const keep = Boolean(el) && /pre|break-spaces/.test(getComputedStyle(el).whiteSpace);
    for (let i = 0; i < s.length; i++) {
      const c = s[i];
      if (/[\n\r\t ]/.test(c)) {
        if (keep && c === '\n') { this.#char('\n', node, i); continue; }
        let end = i;
        while (end + 1 < s.length && /[\n\r\t ]/.test(s[end + 1])) end++;
        const last = this.text.at(-1);
        const next = s[end + 1];
        // Line breaks in the source are not spaces between Japanese characters.
        const drop = !last || /\s/.test(last) || (/[\n\r]/.test(s.slice(i, end + 1)) && (hasJapanese(last) || (next && hasJapanese(next))));
        if (!drop) this.#char(' ', node, i);
        i = end;
      } else this.#char(c, node, i);
    }
  }

  #char(c, node, offset) {
    this.text += c;
    this.nodes.push(node);
    this.offsets.push(offset);
  }

  indexOf(node, offset) {
    let i = this.nodes.indexOf(node);
    if (i < 0) return -1;
    while (i < this.nodes.length && this.nodes[i] === node && this.offsets[i] < offset) i++;
    return this.nodes[i] === node ? i : -1;
  }

  /** Ranges for text[start,end), one for each text node, so furigana in between is left out. */
  ranges(start, end) {
    const out = [];
    for (let i = start; i < end && i < this.nodes.length;) {
      const node = this.nodes[i];
      let j = i;
      while (j + 1 < end && this.nodes[j + 1] === node) j++;
      if (node?.isConnected && this.offsets[j] < node.length) {
        const r = document.createRange();
        r.setStart(node, this.offsets[i]);
        r.setEnd(node, this.offsets[j] + 1);
        out.push(r);
      }
      i = j + 1;
    }
    return out;
  }
}

/** The paragraph text around a character, up to `reach` characters each way. */
export function textAround(node, offset, reach = 300) {
  const display = displays();
  const before = [];
  let count = offset;
  if (count < reach) {
    for (const n of walk(node, false, display)) {
      before.unshift(n);
      count += n ? n.length : 1;
      if (count >= reach) break;
    }
  }
  const run = new Run();
  before.forEach((n) => run.push(n));
  run.push(node);
  count = node.length - offset;
  if (count < reach) {
    for (const n of walk(node, true, display)) {
      run.push(n);
      count += n ? n.length : 1;
      if (count >= reach) break;
    }
  }
  return { run, index: run.indexOf(node, offset) };
}

/** Is this text laid out in vertical columns? */
export const isVertical = (el) => Boolean(el) && /^(vertical|sideways)/.test(getComputedStyle(el).writingMode);

/** One box around the pieces of a word that are on the same line as `near`. */
export function wordBox(ranges, near) {
  const rects = ranges.flatMap((r) => [...r.getClientRects()]).filter((r) => r.width && r.height);
  if (!rects.length) return near;
  const hit = rects.find((r) => near && r.left <= near.right && r.right >= near.left && r.top <= near.bottom && r.bottom >= near.top) ?? rects[0];
  const vertical = hit.height > hit.width * 1.5 && rects.length > 1 && Math.abs(rects[1].left - rects[0].left) < hit.width / 2;
  const same = rects.filter((r) => (vertical ? Math.abs(r.left - hit.left) < hit.width / 2 : Math.abs(r.top - hit.top) < hit.height / 2));
  return {
    left: Math.min(...same.map((r) => r.left)), top: Math.min(...same.map((r) => r.top)),
    right: Math.max(...same.map((r) => r.right)), bottom: Math.max(...same.map((r) => r.bottom)),
  };
}

// ---------------------------------------------------------------- whole paragraphs, for colouring

const blockOf = (node, display) => {
  let el = node.parentElement;
  while (el && INLINE.test(display(el))) el = el.parentElement;
  return el;
};

/** Visit paragraphs with Japanese text in `roots` (one node or several), a few at a time so the page stays quick. */
export async function findBlocks(roots, visit, { idle, stopped, skip }) {
  let display = displays();
  const skipped = (n) => SKIP.has(n.nodeName) || n.isContentEditable || skip?.(n);
  const filter = (n) => {
    if (n.nodeType === Node.TEXT_NODE) return hasJapanese(n.data) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP;
    return skipped(n) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP;
  };
  const seen = new Set();
  let deadline = await idle();
  const found = async (n) => {
    const block = blockOf(n, display);
    if (block && !seen.has(block)) { seen.add(block); visit(block); }
    if (deadline.timeRemaining() < 2) {
      deadline = await idle();
      display = displays(); // styles may have changed while we waited
    }
  };
  for (const root of [roots].flat()) {
    if (stopped()) return;
    if (root.nodeType === Node.TEXT_NODE) {
      if (hasJapanese(root.data) && root.parentElement && !skipped(root.parentElement)) await found(root);
      continue;
    }
    if (skipped(root)) continue;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, filter);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      await found(n);
      if (stopped()) return;
    }
  }
}

/** The paragraph's own text. Paragraphs inside it are separate and only leave a line break. */
export function blockRun(block, limit = 5000) {
  const display = displays();
  const run = new Run();
  const visit = (el) => {
    for (let n = el.firstChild; n && run.text.length < limit; n = n.nextSibling) {
      if (n.nodeType === Node.TEXT_NODE) run.push(n);
      else if (n.nodeType === Node.ELEMENT_NODE) {
        if (n.nodeName === 'BR') run.push(null);
        else if (SKIP.has(n.nodeName) || display(n) === 'none') continue;
        else if (!INLINE.test(display(n))) { if (run.text && !run.text.endsWith('\n')) run.push(null); }
        else visit(n);
      }
    }
  };
  visit(block);
  return run;
}

/**
 * Which parts of a long block are on screen (`visible`), a little around it (`near`), or close enough to stay colored (`keep`).
 * @param {Element} block
 * @param {Run} run its whole text
 * @param {{start:number, text:string}[]} parts in the order of the text
 * @returns {{visible:number[], near:number[], keep:Set<number>}} numbers of parts
 */
export function nearParts(block, run, parts) {
  const { writingMode: mode, columnCount, columnWidth } = getComputedStyle(block);
  const across = !mode.startsWith('horizontal');
  const size = across ? innerWidth : innerHeight;
  const range = document.createRange();
  /** Where a part begins: a distance from the screen's edge that grows with the text. */
  const place = (i) => {
    for (let at = parts[i].start, end = Math.min(run.nodes.length, at + 2000); at < end; at++) {
      const node = run.nodes[at];
      if (!node?.isConnected || run.offsets[at] >= node.length || run.text[at].trim() === '') continue;
      range.setStart(node, run.offsets[at]);
      range.setEnd(node, run.offsets[at] + 1);
      const r = range.getBoundingClientRect();
      if (r.width || r.height) return r;
    }
    return null;
  };
  const along = (r) => (!across ? r.top : mode.endsWith('rl') ? innerWidth - r.right : r.left);

  let within; // (margin) => numbers of the parts that close to the screen
  if (columnCount !== 'auto' || columnWidth !== 'auto' || block.getClientRects().length > 1) {
    // Set in columns or pages: a later part can be higher up, so each one is looked at. It ends where the next begins.
    const rects = parts.map((_, i) => place(i));
    const close = (r, m) => r && r.bottom > -m * innerHeight && r.top < (1 + m) * innerHeight && r.right > -m * innerWidth && r.left < (1 + m) * innerWidth;
    within = (m) => parts.flatMap((_, i) => (close(rects[i], m) || close(rects[i + 1], m) ? [i] : []));
  } else {
    /** The last part that begins before `limit`. */
    const before = (limit) => {
      let low = 0;
      let high = parts.length - 1;
      while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        const r = place(mid);
        if (r && along(r) > limit) high = mid - 1;
        else low = mid;
      }
      return low;
    };
    within = (m) => {
      if (!parts.length) return [];
      const from = before(-m * size);
      return Array.from({ length: before((1 + m) * size) - from + 1 }, (_, i) => from + i);
    };
  }
  return { visible: within(0), near: within(0.6), keep: new Set(within(1.6)) };
}
