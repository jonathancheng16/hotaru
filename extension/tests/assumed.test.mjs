import test from 'node:test';
import assert from 'node:assert/strict';
import { createWordStore } from '../src/background/word-store.js';
import { createMemoryAdapter } from '../src/background/store-adapter.js';
import { toru, getSenses, TORU, NEKO, KAKERU } from './fixtures/senses.mjs';

const make = () => createWordStore({ adapter: createMemoryAdapter(), getSenses });

test('bulk words are known, say so, and can be taken back', async () => {
  const store = make();
  await store.setSense(TORU, toru[0], 'known');
  const r = await store.assumeWords([TORU, NEKO, KAKERU, NEKO], { source: 'page', label: 'x' });
  assert.deepEqual([r.added, r.skipped], [2, 1]);
  assert.equal((await store.getState(TORU)).status, 'tracking');
  const s = await store.getState(NEKO);
  assert.deepEqual([s.status, s.assumed], ['known', true]);
  assert.equal((await store.assumedBatches())[0].words, 2);
  assert.equal((await store.assumeWords([NEKO], { source: 'test' })).added, 0);
  assert.equal((await store.undoAssumed(r.batch)).removed, 2);
  assert.equal((await store.getState(NEKO)).status, 'new');
  assert.equal((await store.exportAll()).words.length, 1);
});

test('one definition worked on turns an assumed word into tracking, and undo keeps that work', async () => {
  const store = make();
  const r = await store.assumeWords([TORU], { source: 'test' });
  await store.setSense(TORU, toru[1], 'known');
  assert.equal((await store.getState(TORU)).status, 'tracking');
  await store.undoAssumed(r.batch);
  const s = await store.getState(TORU);
  assert.deepEqual([s.status, s.covered], ['tracking', 1]);
});

test('set back to New stays New in a later import, but not when the rest of a page is marked', async () => {
  const store = make();
  await store.assumeWords([TORU], { source: 'test' });
  await store.setAllSenses(TORU, 'new');
  assert.equal((await store.getState(TORU)).status, 'new');
  assert.equal((await store.assumeWords([TORU], { source: 'import' })).added, 0);
  assert.equal((await store.assumeWords([TORU], { source: 'page', evenReset: true })).added, 1);
  assert.equal((await store.getState(TORU)).status, 'known');
});

test('still learning: tracking until every definition is done', async () => {
  const store = make();
  await store.assumeWords([TORU], { source: 'import', as: 'tracking' });
  assert.equal((await store.getState(TORU)).status, 'tracking');
  await store.setAllSenses(TORU, 'known');
  assert.equal((await store.getState(TORU)).status, 'known');
});
