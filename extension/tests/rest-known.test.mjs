import test from 'node:test';
import assert from 'node:assert/strict';
import { restOf, createLooked, createRest } from '../src/content/rest-known.js';
import { countWords } from '../src/content/analysis.js';
import { heardIn } from '../src/content/video-count.js';

test('the rest: new words only, without looked-up ones and guessed cards', () => {
  const looked = createLooked();
  looked.add('page', ['ja:Tシャツ:', undefined]);
  const states = { b: { status: 'known' }, c: { status: 'tracking' }, d: { status: 'ignored' }, e: { status: 'new', senses: { x: { status: 'new', guessed: true } } }, f: { status: 'new', senses: {} } };
  assert.deepEqual(restOf(['a', 'b', 'c', 'd', 'e', 'f', 'ja:Tシャツ:'], states, looked.at('page')), ['a', 'f']);
  assert.deepEqual(restOf(['a', 'f'], states, new Set(), (key) => key === 'f'), ['f']);
  assert.deepEqual(restOf(['ja:Tシャツ:'], {}, looked.at('another page')), ['ja:Tシャツ:']);
});

test('only lines that were shown count, not those skipped', async () => {
  const rpc = async (type, { texts }) => ({ states: {}, tokens: texts.map((t) => [...t].map((c) => ({ text: c, isWord: true, wordKey: `ja:${c}:` }))) });
  const { lines } = await countWords(['猫', '犬猫', '鳥'], { rpc });
  assert.deepEqual([...lines.values()], [[0, 1], [1], [2]]);
  assert.deepEqual(heardIn(lines, [100, 200, 300], new Set([200])), ['ja:猫:', 'ja:犬:']);
  assert.deepEqual(heardIn(lines, [100, 200, 300], new Set()), []);
});

function setup(answer) {
  const o = { place: 'one', sent: [] };
  o.rest = createRest({ rpc: async (type, m) => { o.sent.push([type, m]); return answer(type); }, source: 'page', where: () => o.place, label: () => 'x'.repeat(300),
    keys: () => ['ja:a:', 'ja:Tシャツ:'], onStates() {}, onChange() {} });
  return o;
}

test('mark, undo in order, and another address starts clean', async () => {
  let n = 0;
  const o = setup(async (type) => (type === 'word.assume' ? { batch: `b${++n}`, added: n * 2 } : {}));
  await o.rest.mark();
  await o.rest.mark();
  assert.equal(o.sent[0][1].label.length, 120);
  assert.deepEqual(o.sent[1], ['word.getStates', { wordKeys: ['ja:a:', 'ja:Tシャツ:'] }]);
  assert.equal(o.rest.summary().marked, 4);
  o.place = 'two';
  assert.equal(o.rest.summary().marked, 0);
  o.place = 'one';
  await o.rest.undo();
  assert.equal(o.sent.findLast(([t]) => t === 'word.undoAssumed')[1].batch, 'b2');
  assert.equal(o.rest.summary().marked, 2);
});

test('a failure is told, and Undo stays', async () => {
  let fail = false;
  const o = setup(async () => { if (fail) throw new Error('no'); return { batch: 'b', added: 1 }; });
  await o.rest.mark();
  fail = true;
  await o.rest.undo();
  assert.deepEqual([o.rest.summary().error, o.rest.summary().marked], ['no', 1]);
});
