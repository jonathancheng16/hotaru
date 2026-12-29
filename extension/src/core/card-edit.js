/**
 * Changes made by hand to a card. Pure, so the form in the page, the store and the Anki client share it.
 *
 * An edit holds only the parts that were changed:
 *   {word, reading, sentence, sentenceStart, sentenceEnd, sentenceFurigana, translation, notes, definition}
 * `definition` is a tree, never markup: a text, or {tag, cls, extra, kids}. `extra` is the id of a definition
 * added with "+". Only anki.js turns the tree into HTML.
 */

/** The parts the form shows. */
export const EDITABLE = ['word', 'reading', 'sentence', 'definition', 'translation', 'notes'];
const TEXTS = { word: 'term', reading: 'reading', sentence: 'sentence', sentenceFurigana: 'sentenceFurigana', translation: 'translation', notes: 'notes' };

export const TREE_TAGS = new Set(['div', 'span', 'p', 'ol', 'ul', 'li', 'br', 'b', 'strong', 'i', 'em', 'u', 'small', 'sub', 'sup', 'ruby', 'rt', 'rp']);
const CLASSES = /^[\w -]{1,100}$/;

/** A tree with nothing in it but what we know. Throws if it is too large. */
export function cleanTree(nodes) {
  let left = 5000;
  const clean = (list, depth) => (Array.isArray(list) ? list : []).flatMap((n) => {
    if (--left < 0 || depth > 30) throw new Error('The definition is too long.');
    if (typeof n === 'string') return n ? [n] : [];
    if (!n || typeof n !== 'object') return [];
    const kids = clean(n.kids, depth + 1);
    if (!TREE_TAGS.has(n.tag)) return kids;
    return [{ tag: n.tag, ...(CLASSES.test(n.cls ?? '') && { cls: n.cls }), ...(typeof n.extra === 'string' && n.extra && { extra: n.extra.slice(0, 200) }), kids }];
  });
  return clean(nodes, 0);
}

const walk = (nodes, see) => { for (const n of nodes) if (typeof n !== 'string') { see(n); walk(n.kids, see); } };

/** The same definition without the line that says it was guessed. */
export const withoutGuess = (nodes) => nodes.filter((n) => n.cls !== 'guessed').map((n) => (typeof n === 'string' ? n : { ...n, kids: withoutGuess(n.kids) }));

/** Only known parts, each checked. */
export function cleanEdit(edit) {
  const out = {};
  for (const name of Object.keys(TEXTS)) if (typeof edit?.[name] === 'string') out[name] = edit[name].slice(0, 5000);
  if ('word' in out && !out.word.trim()) throw new Error('A card needs a word.');
  if ('sentence' in out) {
    const { sentenceStart: a, sentenceEnd: b } = edit;
    const ok = Number.isInteger(a) && Number.isInteger(b) && a >= 0 && a < b && b <= out.sentence.length;
    Object.assign(out, { sentenceStart: ok ? a : 0, sentenceEnd: ok ? b : 0 });
  }
  if (Array.isArray(edit?.definition)) out.definition = cleanTree(edit.definition);
  return out;
}

/** The card, or draft, after the edit. Which definition it is about, and its word key, stay as they were. */
export function applyEdit(card, edit) {
  const e = cleanEdit(edit);
  const next = { ...card };
  for (const [name, key] of Object.entries(TEXTS)) if (name in e) next[key] = e[name];
  if ('sentence' in e) Object.assign(next, { sentenceStart: e.sentenceStart, sentenceEnd: e.sentenceEnd });
  if (e.definition) {
    next.definition = e.definition;
    const kept = new Set();
    walk(e.definition, (n) => { if (n.extra) kept.add(n.extra); });
    next.extras = (card.extras ?? []).filter((s) => kept.has(s.id));
  }
  return next;
}

/** Does the card's note still have to be changed: an answered guess, an added definition or an edit by hand? */
export const noteChangesWaiting = (card) => Boolean(card.needsUpdate || card.extrasPending || card.edits?.length);
/** Does anything about this card still have to go to Anki? Such a card needs a job in the queue. */
export const waitsForAnki = (card) => card.state === 'queued' || (card.state === 'sent' && noteChangesWaiting(card));

/** Names of the changed parts, as Anki field sources. */
export const editedParts = (edit) => [...Object.keys(TEXTS), 'definition'].filter((name) => name in cleanEdit(edit));

/**
 * Where the target word is after the sentence was changed: the same text nearest to where it was, else
 * the word itself, else nowhere.
 * @returns {[number, number]}
 */
export function findTarget(before, [start, end], after, term) {
  for (const word of [before.slice(start, end), term]) {
    if (!word) continue;
    let best = -1;
    for (let i = after.indexOf(word); i >= 0; i = after.indexOf(word, i + 1)) if (best < 0 || Math.abs(i - start) < Math.abs(best - start)) best = i;
    if (best >= 0) return [best, best + word.length];
  }
  return [0, 0];
}
