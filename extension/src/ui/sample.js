/** A made-up state for the preview, so it never touches real words. */
const sense = (n, pos, gloss, extra = {}) => ({ id: `sample:1:${n}`, n, pos, gloss, notes: [], misc: [], examples: [], ...extra });
const senses = [
  sense(1, ['v5r', 'vt'], ['to take', 'to pick up', 'to hold']),
  sense(2, ['v5r', 'vt'], ['to pass', 'to hand over']),
  sense(3, ['v5r', 'vt'], ['to get', 'to win', 'to earn']),
  sense(4, ['v5r', 'vt'], ['to choose'], { notes: ['often written 採る'] }),
  sense(5, ['v5r', 'vt'], ['to remove', 'to get rid of']),
  sense(6, ['v5r', 'vt'], ['to subscribe to', 'to have delivered'], { examples: [{ ja: '新聞を二つ取っている。', en: 'I get two newspapers.' }] }),
  sense(7, ['v5r', 'vt'], ['to eat', 'to have (a meal)']),
];
export const SAMPLE = [{
  key: 'sample', source: '取って', term: '取る', reading: 'とる', reasons: ['te-form'], wordKey: 'ja:取る:とる',
  entries: [{ dict: 'jitendex', seq: 1, term: '取る', reading: 'とる', pos: ['v5r', 'vt'], common: true, accents: [{ pattern: 1, kana: 'とる' }], senses }],
  ranks: { drama: 229, anime: 253, youtube: 220, novel: 363 },
  state: { status: 'tracking', covered: 3, total: 6, lookups: 12, senses: { 'sample:1:1': { status: 'known' }, 'sample:1:2': { status: 'dismissed' }, 'sample:1:3': { status: 'in_flashcards' }, 'sample:1:5': { status: 'in_flashcards' } } },
}];
