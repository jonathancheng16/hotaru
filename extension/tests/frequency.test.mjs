import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { FREQUENCY_IDS, decodeRanks, encodeRanks, hasRange, inRange, listsFor, parseShard, shardOf } from '../src/core/frequency.js';
import { ranksIn, ranksOf, setReader } from '../src/background/frequency-service.js';
import { DEFAULTS, applyPatch } from '../src/ui/shared/settings.js';
import { checkPayload } from '../src/ui/shared/messages.js';

const root = fileURLToPath(new URL('../dictionaries/frequency/', import.meta.url));
const skip = existsSync(`${root}manifest.json`) ? false : 'run tools/build-frequency.mjs first';

test('the rank range', () => {
  const r = (rangeFrom, rangeTo) => ({ rangeFrom, rangeTo });
  assert.equal(hasRange(r(0, 0)), false);
  assert.equal(inRange(undefined, r(0, 0)), true, 'no limits: every word');
  assert.deepEqual([1, 2000, 2001, undefined].map((n) => inRange(n, r(0, 2000))), [true, true, false, false]);
  assert.deepEqual([9999, 10000, 20000, 20001].map((n) => inRange(n, r(10000, 20000))), [false, true, true, false]);
  assert.equal(inRange(undefined, r(10000, 0)), true, 'a word missing from the list is rare');
});
test('packing keeps the ranks', () => {
  assert.deepEqual(decodeRanks(encodeRanks([0, 5, 0, 123456, 0])), [0, 5, 0, 123456]);
  const m = parseShard('取る\tとる\t7c\nファン\t\t,z');
  assert.equal(m.get('取る\tとる'), '7c');
  assert.equal(m.get('ファン\tふぁん'), ',z');
  assert.equal(shardOf('ファン', 128), shardOf('ふあん', 128));
});
test('settings and messages', () => {
  assert.ok(DEFAULTS.frequency.shown.every((id) => FREQUENCY_IDS.includes(id)));
  assert.equal(hasRange(DEFAULTS.colors), false, 'nothing is hidden until asked');
  const s = applyPatch({}, { colors: { rangeFrom: -5, rangeTo: '2000', rangeList: 'nonsense' } });
  assert.deepEqual([s.colors.rangeFrom, s.colors.rangeTo, s.colors.rangeList], [0, 2000, 'drama']);
  // Lists that older versions had are gone: saved settings fall back to Drama, and their switches are dropped.
  const old = applyPatch({ colors: { rangeList: 'jpdb', rangeTo: 3000 }, frequency: { shown: ['netflix', 'drama', 'jpdb', 'bccwj', 'anime'] } }, {});
  assert.deepEqual([old.colors.rangeList, old.colors.rangeTo, old.frequency.shown], ['drama', 3000, ['drama', 'anime']]);
  const added = applyPatch({}, { colors: { rangeList: 'freq-0123456789ab' }, frequency: { shown: ['freq-0123456789ab', 'freq-bad'], added: [{ id: 'freq-0123456789ab', label: 'JPDB' }, { id: 'x', label: 'y' }] } });
  assert.deepEqual([added.colors.rangeList, added.frequency.shown, added.frequency.added], ['freq-0123456789ab', ['freq-0123456789ab'], [{ id: 'freq-0123456789ab', label: 'JPDB' }]]);
  assert.deepEqual(listsFor(added).map((l) => l.label).slice(-2), ['Games', 'JPDB']);
  assert.throws(() => checkPayload('dict.tokenize', { texts: [], ranks: {} }));
});
test('without the files there are no ranks and no error', async () => {
  setReader(async () => { throw new Error('gone'); });
  const { warn } = console;
  console.warn = () => {};
  try { assert.deepEqual([await ranksOf(['ja:取る:とる']), await ranksIn(['ja:取る:とる'], 'drama')], [{}, {}]); } finally { console.warn = warn; }
});
test('ranks from the real lists', { skip }, async () => {
  setReader((path) => fs.readFile(root + path));
  assert.deepEqual(JSON.parse(readFileSync(`${root}manifest.json`)).lists.map((l) => l.id), [...FREQUENCY_IDS]);
  const all = await ranksOf(['ja:取る:とる', 'ja:ファン:ふぁん', 'ja:半導体:はんどうたい', 'ja:いる:いる', 'ja:する:する', 'ja:綺麗:きれい', 'ja:監督:かんとく', 'ja:zzz:zzz']);
  assert.equal(all['ja:ファン:ふぁん'].drama, 1532);
  assert.equal(all['ja:取る:とる'].anime, 253);
  assert.equal(all['ja:監督:かんとく'].drama, 2855, 'not the rank of its kana spelling');
  assert.equal(all['ja:半導体:はんどうたい'].youtube, 13109);
  assert.ok(all['ja:いる:いる'].drama < 50, 'kana words, also where the list has only the kanji');
  assert.ok(all['ja:綺麗:きれい'].drama < 1000, 'also counts きれい');
  assert.equal(all['ja:zzz:zzz'], undefined);
  assert.equal(Object.keys(all['ja:取る:とる']).length, 10, 'only the ten Jiten lists');
  assert.deepEqual(await ranksIn(['ja:監督:かんとく', 'ja:zzz:zzz'], 'drama'), { 'ja:監督:かんとく': 2855 });
});
