/**
 * Read the word and definitions on an Anki card made by another app, and find the same definitions in the
 * main dictionary. Pure; the card itself is never changed.
 */
import { toHiragana } from './word-key.js';

/** `from` on the stored copy of such a card. Our own cards have no `from`. */
export const LINKED = 'linked';
/** A note type with these fields holds cards we can read. */
export const LINKED_FIELDS = ['Target Word', 'Definitions'];

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', nbsp: ' ', '#39': '\'' };
const plain = (html) => String(html ?? '').replace(/<br\s*\/?>|<\/(?:p|div|li)>/gi, '\n').replace(/<[^>]*>/g, '')
  .replace(/&(#39|[a-z]+);/gi, (m, n) => ENTITIES[n.toLowerCase()] ?? m);
const KANA = /^[\u3041-\u309f\u30a1-\u30ffー・\s]+$/;
// Pinyin is written the same way as kana readings; those cards belong to Chinese.
const LATIN = /[a-z\u00e0-\u01dc]/i;
const JAPANESE = /[\u3041-\u30ff\u3400-\u9fff々]/;

/** `手分[てわ;o]け` -> 手分け, てわけ. The mark after `;` is pitch; `[した,する;h]` also carries the base form. */
function readRuby(text) {
  let term = '';
  let reading = '';
  let sure = true;
  for (const [, base, note] of text.replace(/\s+/g, '').matchAll(/([^[\]]+)(?:\[([^\]]*)\])?/g)) {
    term += base;
    const kana = (note ?? '').split(';')[0].split(',')[0];
    if (!kana) { reading += base; if (!KANA.test(base)) sure = false; continue; }
    // Kana before the bracketed kanji belongs to itself: お茶[ちゃ].
    const lead = /^[\u3041-\u309f\u30a1-\u30ffー]+/.exec(base)?.[0] ?? '';
    reading += (lead && lead !== base && !toHiragana(kana).startsWith(toHiragana(lead)) ? lead : '') + kana;
  }
  return { term, reading: sure ? toHiragana(reading) : '' };
}

/**
 * @param {Object<string,string>} fields field name -> HTML
 * @returns {{term:string, reading:string, glosses:string[]}|null} null when there is no Japanese word (or it is Chinese)
 */
export function parseLinkedCard(fields) {
  const field = plain(fields['Target Word']).trim().split('\n')[0];
  if ([...field.matchAll(/\[([^\];,]*)/g)].some(([, r]) => LATIN.test(r))) return null;
  const target = readRuby(field);
  const lines = plain(fields.Definitions).split('\n').map((l) => l.trim()).filter(Boolean);
  // The heading, "手分け (てわけ) ★★★", names the dictionary form.
  const head = /^([^\s(∙★]+)(?:\s*\(([^)]+)\))?\s*★*$/.exec(lines[0] ?? '');
  const word = head && JAPANESE.test(head[1]) ? { term: head[1], reading: toHiragana(head[2] ?? (KANA.test(head[1]) ? head[1] : target.term === head[1] ? target.reading : '')) } : target;
  if (!word.term || !JAPANESE.test(word.term) || LATIN.test(word.reading)) return null;
  return { ...word, glosses: lines.filter((l) => l.startsWith('∙')).map((l) => l.slice(1).trim()).filter(Boolean) };
}

/** Split at commas and semicolons outside brackets. */
function pieces(text) {
  const out = [''];
  let depth = 0;
  for (const c of text) {
    if ('(（['.includes(c)) depth++;
    else if (')）]'.includes(c)) depth = Math.max(0, depth - 1);
    if (!depth && /[,;、；]/.test(c)) out.push(''); else out[out.length - 1] += c;
  }
  return out;
}
const norm = (s) => s.toLowerCase().replace(/[(（[][^)）\]]*[)）\]]/g, ' ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/^(?:to|a|an|the) /, '');
const bag = (texts) => new Set(texts.flatMap(pieces).map(norm).filter(Boolean));

/**
 * Which definitions the card is about. A line counts only when one definition is clearly closest.
 * @param {string[]} glosses lines of the card
 * @param {Array<{id:string, gloss:string[]}>} senses the word's definitions
 * @returns {{matched:object[], missed:number}}
 */
export function matchGlosses(glosses, senses) {
  // With one definition there is nothing to choose, however the card words it.
  if (senses.length === 1) return { matched: [senses[0]], missed: 0 };
  const bags = senses.map((s) => bag([s.gloss].flat().map(String)));
  const matched = new Set();
  let missed = 0;
  for (const line of glosses) {
    const want = bag([line]);
    const ranked = bags.map((b, i) => {
      const same = [...want].filter((w) => b.has(w)).length;
      return { i, score: same ? same / (want.size + b.size - same) : 0, share: same / Math.max(1, Math.min(want.size, b.size)) };
    }).sort((a, b) => b.score - a.score);
    const [best, next] = ranked;
    if (best?.score && best.share >= 0.5 && !(next && best.score - next.score < 0.1)) matched.add(senses[best.i]);
    else missed++;
  }
  return { matched: [...matched], missed };
}
