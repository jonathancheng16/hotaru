// Frequency lists people add themselves: reading the .zip, and ranks next to the built-in lists. The lists are made up.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { yomitanZip } from './fixtures/yomitan.mjs';
import { importFrequency, frequencyListId, valueOf } from '../src/core/import-frequency.js';
import { importYomitan } from '../src/core/import-yomitan.js';
import { isAddedList } from '../src/core/frequency.js';
import * as frequency from '../src/background/frequency-service.js';
import { createLevelTest } from '../src/background/level-test.js';

const root = fileURLToPath(new URL('../dictionaries/frequency/', import.meta.url));
const skip = existsSync(`${root}manifest.json`) ? false : 'run tools/build-frequency.mjs first';

const INDEX = { title: 'こねこ頻度 [2026-12-01]', format: 3, revision: 'v1', author: 'Test', frequencyMode: 'rank-based' };
// Every shape of row the format allows.
const ROWS = [
  ['取る', 'freq', { reading: 'とる', frequency: 12 }],
  ['取る', 'freq', { reading: 'とる', frequency: { value: 900, displayValue: '900㋕' } }], // the kana rank is larger, the best counts
  ['監督', 'freq', 5000],
  ['ファン', 'freq', { reading: 'ファン', frequency: '77' }],
  ['いる', 'freq', { value: 3, displayValue: '3' }],
  ['半導体', 'freq', { reading: 'はんどうたい', frequency: { value: 41000 } }],
  ['新聞', 'pitch', { reading: 'しんぶん', pitches: [{ position: 0 }] }],
  ['壊れた', 'freq', 'not a number'],
  'garbage',
];
const zip = (rows = ROWS, index = INDEX, more = {}) => yomitanZip({ index, rows: null, extra: { 'term_meta_bank_1.json': JSON.stringify(rows), ...more } });

async function run(blob) {
  const files = new Map();
  const manifest = await importFrequency(blob, { put: async (p, b) => { files.set(p, b); } });
  return { manifest, files };
}
function use(...packs) {
  frequency.setReader((path) => fs.readFile(root + path));
  frequency.setAddedLists(() => packs.map((p) => ({ id: p.manifest.id, manifest: p.manifest })), (id, path) => packs.find((p) => p.manifest.id === id).files.get(path));
}

test('values in every shape', () => {
  assert.deepEqual([12, '77', '1234㋕', { value: 5 }, { displayValue: '8' }, { reading: 'x', frequency: { value: 9 } }, null, 'none'].map(valueOf), [12, 77, 1234, 5, 8, 9, 0, 0]);
});

test('a list becomes a pack with one list in it', async () => {
  const { manifest, files } = await run(await zip());
  assert.ok(isAddedList(manifest.id), manifest.id);
  assert.equal(manifest.id, frequencyListId('こねこ頻度'), 'the date in the title is left out, so a newer version replaces it');
  assert.equal(manifest.kind, 'frequency');
  assert.deepEqual(manifest.lists, [{ id: manifest.id, words: 5 }]);
  assert.equal(manifest.skipped, 2);
  assert.equal(files.size, manifest.shards);
  assert.equal(manifest.attribution, 'Test');
});

test('what is refused, in plain words', async () => {
  const fails = async (blob, pattern) => assert.rejects(run(blob), pattern);
  await fails(await yomitanZip(), /a dictionary, not a frequency list/);
  await fails(await zip([['新聞', 'pitch', { reading: 'しんぶん', pitches: [] }]]), /pitch accents or readings, not frequency ranks/);
  await fails(await zip([], { ...INDEX, title: '' }), /no title/);
  await fails(new Blob(['not a zip']), /not a \.zip file/);
  await fails(await yomitanZip({ index: null, rows: null, extra: { 'term_meta_bank_1.json': '[]' } }), /no index\.json/);
  await assert.rejects(importYomitan(await zip(), { put: async () => {} }), /frequency list, not a dictionary\. Add it under Frequency lists/);
});

test('counts are turned into ranks', async () => {
  const { manifest, files } = await run(await zip([['取る', 'freq', 50], ['監督', 'freq', 900], ['いる', 'freq', 900], ['ファン', 'freq', 2]], { ...INDEX, title: 'Counts', frequencyMode: 'occurrence-based' }));
  use({ manifest, files });
  const r = await frequency.ranksIn(['ja:取る:とる', 'ja:監督:かんとく', 'ja:いる:いる', 'ja:ファン:ふぁん'], manifest.id);
  assert.deepEqual(r, { 'ja:監督:かんとく': 1, 'ja:いる:いる': 1, 'ja:取る:とる': 3, 'ja:ファン:ふぁん': 4 });
});

test('an added list answers next to the built-in ones, and goes away when removed', { skip }, async () => {
  const pack = await run(await zip());
  const id = pack.manifest.id;
  use(pack);
  const keys = ['ja:取る:とる', 'ja:監督:かんとく', 'ja:ファン:ふぁん', 'ja:いる:いる', 'ja:半導体:はんどうたい', 'ja:zzz:zzz'];
  const all = await frequency.ranksOf(keys);
  assert.equal(all['ja:取る:とる'][id], 12, 'the best of two ranks');
  assert.equal(all['ja:取る:とる'].drama, 229, 'the built-in ranks are still there');
  assert.equal(all['ja:監督:かんとく'][id], 5000, 'a row without a reading fits any reading');
  assert.equal(all['ja:ファン:ふぁん'][id], 77, 'a reading in katakana');
  assert.equal(all['ja:いる:いる'][id], 3);
  assert.equal(all['ja:zzz:zzz'], undefined);
  assert.deepEqual(await frequency.ranksIn(keys, id), { 'ja:取る:とる': 12, 'ja:監督:かんとく': 5000, 'ja:ファン:ふぁん': 77, 'ja:いる:いる': 3, 'ja:半導体:はんどうたい': 41000 });
  assert.equal((await frequency.wordsOf(id)).length, 5);

  // Removed: no ranks from it, and nothing breaks.
  frequency.setAddedLists(() => [], () => { throw new Error('gone'); });
  assert.equal((await frequency.ranksOf(keys))['ja:取る:とる'][id], undefined);
  assert.deepEqual(await frequency.ranksIn(keys, id), {});
  // A list whose files went missing gives no ranks and no error.
  frequency.setAddedLists(() => [{ id, manifest: pack.manifest }], () => { throw new Error('gone'); });
  const { warn } = console;
  console.warn = () => {};
  try { assert.equal((await frequency.ranksOf(keys))['ja:取る:とる'].drama, 229); } finally { console.warn = warn; }
});

test('the word test uses the Drama list', { skip }, async () => {
  use();
  const level = createLevelTest({ frequency, getStore: () => ({}) });
  assert.equal(level.start().label, 'Drama');
});

// Real lists, when they have been copied to a folder: HOTARU_LISTS=folder node --test tests/import-frequency.test.mjs
const lists = process.env.HOTARU_LISTS;
test('real lists people add', { skip: skip || (!lists && 'set HOTARU_LISTS to a folder of Yomitan frequency lists') }, async (t) => {
  for (const name of (await fs.readdir(lists)).filter((n) => n.endsWith('.zip'))) {
    const started = performance.now();
    const pack = await run(new Blob([await fs.readFile(`${lists}/${name}`)]));
    use(pack);
    const r = await frequency.ranksOf(['ja:取る:とる', 'ja:監督:かんとく', 'ja:いる:いる', 'ja:綺麗:きれい']);
    const mine = Object.fromEntries(Object.entries(r).map(([k, v]) => [k.split(':')[1], v[pack.manifest.id]]));
    t.diagnostic(`${name}: "${pack.manifest.title}", ${pack.manifest.lists[0].words} words, ${pack.manifest.shards} files, ${Math.round(performance.now() - started)} ms; ${JSON.stringify(mine)}`);
    assert.ok(pack.manifest.lists[0].words > 1000);
    assert.ok(mine['取る'] > 0 && mine['取る'] < 5000, `${name}: 取る`);
  }
});
