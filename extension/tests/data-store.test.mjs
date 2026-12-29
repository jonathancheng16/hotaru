import test from 'node:test';
import assert from 'node:assert/strict';
import { createWordStore } from '../src/background/word-store.js';
import { createMemoryAdapter } from '../src/background/store-adapter.js';
import { parseWordSheets, mergeSheetRows } from '../src/core/import-word-sheet.js';
import { readXlsx } from '../src/core/xlsx.js';
import { exportFiles } from '../src/core/export.js';
import { parseOwnSheets } from '../src/core/import-own.js';
import { toru, neko, other, getSenses, TORU, NEKO, KAKERU } from './fixtures/senses.mjs';
import { syntheticExport } from './fixtures/word-sheet-synthetic.mjs';

export function setup(options = {}) {
  const clock = { t: new Date(2026, 11, 27, 12).getTime() };
  const adapter = createMemoryAdapter();
  const store = createWordStore({ adapter, getSenses, now: () => clock.t, ...options });
  return { store, adapter, clock };
}
const strip = ({ exportedAt, ...rest }) => rest;
let n = 0;
const makeCard = async (store, sense, { guessed = false, wordKey = TORU, term = '取る', ...rest } = {}) => {
  const id = `card-${++n}`;
  const r = await store.saveCard({ card: { id, wordKey, term, reading: 'とる', sentence: '塩を取って', senses: [sense], guessed }, ...rest });
  if (r.duplicate) return r;
  const state = await store.attachCard(id, { noteId: 1000 + n });
  return { id, state };
};

test('cards move 取る to "3 of 18"; the last definition finishes the word', async () => {
  const { store } = setup();
  await makeCard(store, toru[0]);
  await makeCard(store, toru[1]);
  let { state } = await makeCard(store, toru[2]);
  assert.deepEqual([state.status, state.covered, state.total], ['tracking', 3, 18]);
  for (const s of toru.slice(3, 17)) await store.setSense(TORU, s, 'known');
  state = await store.getState(TORU);
  assert.deepEqual([state.status, state.covered], ['tracking', 17]);
  ({ state } = await makeCard(store, toru[17]));
  assert.deepEqual([state.status, state.covered, state.total], ['covered', 18, 18]);
});

test('a guessed card never finishes a word until confirmed, or moved to another definition', async () => {
  const { store } = setup();
  const g = await makeCard(store, neko[0], { guessed: true, wordKey: NEKO, term: '猫' });
  assert.equal(g.state.status, 'new');
  assert.deepEqual(g.state.senses[neko[0].id], { status: 'in_flashcards', guessed: true, cardId: g.id });
  const confirmed = await store.confirmGuess(g.id, neko[0].id);
  assert.equal(confirmed.state.status, 'covered');

  const t = await makeCard(store, toru[0], { guessed: true });
  const moved = await store.confirmGuess(t.id, toru[4].id);
  assert.equal(moved.state.senses[toru[0].id], undefined);
  assert.deepEqual(moved.state.senses[toru[4].id], { status: 'in_flashcards', guessed: false });
  assert.equal(moved.state.covered, 1);
  assert.deepEqual((await store.getCardLinks(t.id)).map((l) => [l.senseId, l.link]), [[toru[4].id, 'confirmed']]);
});

test('a guessed definition carries the card id, so it can be confirmed from the state alone', async () => {
  const { store } = setup();
  const sent = await makeCard(store, toru[0], { guessed: true });
  await store.saveCard({ card: { id: 'waiting', wordKey: NEKO, term: '猫', sentence: '猫', senses: [neko[0]], guessed: true } });
  const states = await store.getStates([TORU, NEKO]);
  assert.equal(states[TORU].senses[toru[0].id].cardId, sent.id);
  assert.deepEqual(states[NEKO].senses[neko[0].id], { status: 'new', guessed: true, cardId: 'waiting' });
  assert.equal(states[NEKO].status, 'new');
  const done = await store.confirmGuess(states[TORU].senses[toru[0].id].cardId, toru[0].id);
  assert.deepEqual(done.state.senses[toru[0].id], { status: 'in_flashcards', guessed: false });
});

test('dismissing does not end an imported "known"', async () => {
  const { store } = setup();
  await store.importWordSheet([{ language: 'ja', word: '取る', reading: 'とる', status: 'known' }]);
  const s = await store.setSense(TORU, toru[17], 'dismissed');
  assert.deepEqual([s.status, s.total, s.needsDefinitionCheck], ['known', 17, true]);
});

test('resetting lookups zeroes counts only, is logged, and a backup undoes it', async () => {
  const { store, clock } = setup();
  await store.setSense(TORU, toru[0], 'known');
  await store.recordLookup(TORU);
  clock.t += 20000;
  await store.recordLookup(TORU);
  await store.recordLookup(NEKO);
  const backup = JSON.stringify(await store.exportAll());
  const before = await store.getStates([TORU]);
  assert.deepEqual(await store.resetLookups(), { reset: 2 });
  assert.deepEqual(await store.resetLookups(), { reset: 0 });
  const data = await store.exportAll();
  assert.deepEqual(data.lookups.map((l) => [l.total, l.days]), [[0, {}], [0, {}]]);
  const entry = data.changes.find((c) => c.table === 'lookups');
  assert.deepEqual([entry.before[TORU].total, entry.before[NEKO].total], [2, 1]);
  assert.deepEqual(await store.getStates([TORU]), { [TORU]: { ...before[TORU], lookups: 0 } });
  assert.equal((await store.recordLookup(TORU)).count, 1, 'counts again at once');
  await store.restoreAll(backup);
  assert.equal((await store.getLookup(TORU)).total, 2);
  assert.equal((await store.getLookup(NEKO)).total, 1);
});

test('duplicate: same word and definition asks; another definition is fine', async () => {
  const { store } = setup();
  await makeCard(store, toru[0]);
  const again = await makeCard(store, toru[0]);
  assert.ok(again.duplicate.cardId);
  assert.ok((await makeCard(store, toru[1])).id);
  assert.ok((await makeCard(store, toru[0], { allowDuplicate: true })).id);
  assert.ok((await makeCard(store, toru[5], { scope: 'word' })).duplicate);
});

test('mark all, only the new ones, dismiss, and flags', async () => {
  const { store } = setup();
  await store.setSense(TORU, toru[0], 'known');
  await makeCard(store, toru[1]);
  let s = await store.setAllSenses(TORU, 'dismissed', { onlyNew: true });
  assert.equal(s.senses[toru[0].id].status, 'known');
  assert.equal(s.senses[toru[1].id].status, 'in_flashcards');
  assert.deepEqual([s.status, s.covered, s.total], ['covered', 2, 2]);
  s = await store.setWordFlags(TORU, { pinned: true });
  assert.equal(s.status, 'tracking');
  s = await store.setWordFlags(TORU, { pinned: false, ignored: true });
  assert.equal(s.status, 'ignored');
  s = await store.setWordFlags(TORU, { ignored: false });
  assert.equal(s.status, 'covered');
  // A status from another dictionary is stored but not counted.
  s = await store.setSense(NEKO, other, 'known');
  assert.deepEqual([s.status, s.covered, s.total], ['new', 0, 1]);
  // A word with no master definitions can still be marked as a whole.
  assert.equal((await store.setAllSenses('ja:ジェンスン:じぇんすん', 'known')).status, 'known');
});

test('lookup counter: lifetime total, days, 10 second repeat, off switch', async () => {
  let enabled = true;
  const { store, clock } = setup({ isLookupCountEnabled: () => enabled });
  const first = clock.t;
  assert.deepEqual(await store.recordLookup(TORU), { count: 1, first, last: first });
  clock.t += 9999;
  assert.equal((await store.recordLookup(TORU)).count, 1);
  clock.t += 1;
  assert.equal((await store.recordLookup(TORU)).count, 2);
  clock.t += 86400000;
  assert.equal((await store.recordLookup(TORU)).count, 3);
  const rec = await store.getLookup(TORU);
  assert.deepEqual(rec.days, { '2026-12-27': 2, '2026-12-28': 1 });
  assert.equal((await store.getState(TORU)).lookups, 3);
  enabled = false;
  clock.t += 60000;
  assert.equal((await store.recordLookup(TORU)).count, 3);
  assert.equal((await store.recordLookup(NEKO)).count, 0);
  assert.equal(await store.getLookup(NEKO), null);
});

async function syntheticRows() {
  return parseWordSheets(await readXlsx(await syntheticExport()));
}

test('Word export import: statuses, and importing twice equals importing once', async () => {
  const parsed = await syntheticRows();
  assert.deepEqual(parsed.warnings, []);
  const merged = mergeSheetRows(parsed.rows);
  assert.equal(merged.get('ja:取る:とる').tracked, true);
  assert.ok(merged.has('ja:ファン:ふぁん'));
  assert.ok(merged.has('zh:学习:'), 'the Mandarin marker is not a reading');

  const { store, clock } = setup();
  const counts = await store.importWordSheet(parsed.rows);
  assert.equal(counts.skipped, 1); // unknown and untracked
  const once = strip(await store.exportAll());
  clock.t += 5000;
  const again = await store.importWordSheet(parsed.rows);
  assert.deepEqual([again.added, again.updated], [0, 0]);
  assert.deepEqual(strip(await store.exportAll()), once);
  await store.importWordSheet([...parsed.rows].reverse());
  assert.deepEqual(strip(await store.exportAll()), once);

  const st = await store.getStates([TORU, NEKO, KAKERU, 'ja:曖昧:あいまい', 'ja:ジェンスン:じぇんすん', 'ja:除く:のぞく',
    'ja:出る:でる', 'ja:未知:みち', 'ja:ファン:ふぁん', 'zh:打:'], { senses: { [TORU]: toru, [NEKO]: neko } });
  const status = Object.values(st).map((s) => s.status);
  assert.deepEqual(status, ['tracking', 'known', 'known', 'tracking', 'ignored', 'ignored', 'tracking', 'new', 'known', 'tracking']);
  assert.equal(st[NEKO].needsDefinitionCheck, false);
  await store.refreshSenses([KAKERU]);
  assert.equal((await store.getState(KAKERU)).needsDefinitionCheck, true);
});

test('Word export import keeps later changes by the user', async () => {
  const parsed = await syntheticRows();
  const { store } = setup();
  await store.importWordSheet(parsed.rows);
  await store.setWordFlags(TORU, { pinned: false });
  await store.setWordFlags('ja:ジェンスン:じぇんすん', { ignored: false });
  await store.setAllSenses(KAKERU, 'new');
  const before = [TORU, 'ja:ジェンスン:じぇんすん', KAKERU];
  const a = await store.getStates(before);
  await store.importWordSheet(parsed.rows);
  assert.deepEqual(await store.getStates(before), a);
  assert.equal(a[TORU].status, 'known');
  assert.equal(a[KAKERU].status, 'new');
});

test('an imported row without a reading applies to the word with a reading', async () => {
  const { store } = setup();
  await store.importWordSheet([{ language: 'ja', word: '辛い', reading: '', status: 'known', tracked: false }]);
  assert.equal((await store.getState('ja:辛い:からい')).status, 'known');
});

test('export, clear, restore gives the original back, including lookup counts', async () => {
  const { store, clock } = setup();
  await store.importWordSheet((await syntheticRows()).rows);
  await makeCard(store, toru[0]);
  await store.saveCard({ card: { id: 'queued-1', wordKey: NEKO, term: '猫', sentence: '猫だ', senses: [neko[0]] },
    media: { audio: { base64: 'QUJD', ext: 'mp3' } } });
  await store.recordLookup(TORU);
  clock.t += 20000;
  await store.recordLookup(TORU);
  const original = await store.exportAll();
  const json = JSON.stringify(original);
  for (const mode of ['merge', 'replace']) {
    await store.clearAll();
    assert.equal((await store.exportAll()).words.length, 0);
    await store.restoreAll(json, { mode });
    assert.deepEqual(strip(await store.exportAll()), strip(original), mode);
  }
  assert.equal((await store.getLookup(TORU)).total, 2);
  // Merging an old backup over newer data loses nothing and adds nothing.
  clock.t += 20000;
  await store.recordLookup(TORU);
  await store.setSense(TORU, toru[7], 'known');
  const newer = strip(await store.exportAll());
  await store.restoreAll(json);
  assert.deepEqual(strip(await store.exportAll()), newer);
  // Restoring into another database works too.
  const elsewhere = setup().store;
  await elsewhere.restoreAll(json);
  assert.deepEqual(strip(await elsewhere.exportAll()), strip(original));
  await assert.rejects(store.restoreAll('{"app":"other"}'), /not a backup/);
  await assert.rejects(store.restoreAll({ app: 'miner', version: 1, words: [{}] }), /no id/);
});

test('a failed change leaves nothing behind', async () => {
  const { adapter } = setup();
  await assert.rejects(adapter.tx(['words'], 'readwrite', async (t) => {
    await t.put('words', { wordKey: 'x' });
    throw new Error('boom');
  }), /boom/);
  assert.deepEqual(await adapter.tx(['words'], 'readonly', (t) => t.getAll('words')), []);
  await assert.rejects(adapter.tx(['words'], 'readonly', async (t) => {
    await new Promise((r) => setTimeout(r, 5));
    return t.getAll('words');
  }), /TransactionInactive/);
});

test('a few hundred words are read in one quick batch', async () => {
  const { store } = setup();
  const rows = Array.from({ length: 5000 }, (_, i) => ({ language: 'ja', word: `語${i}`, reading: 'ご', status: 'known' }));
  await store.importWordSheet(rows);
  const keys = Array.from({ length: 500 }, (_, i) => `ja:語${i * 7}:ご`);
  const start = performance.now();
  const states = await store.getStates(keys);
  const ms = performance.now() - start;
  assert.equal(Object.values(states).filter((s) => s.status === 'known').length, 500);
  assert.ok(ms < 500, `took ${ms} ms`);
});

test('a newer word export replaces the older one, but never what was changed here', async () => {
  const row = (status, tracked, changed) => [{ language: 'ja', word: '取る', reading: 'とる', status, tracked, changed }];
  const after = async (first, second, change) => {
    const { store } = setup();
    await store.importWordSheet(first);
    await change?.(store);
    await store.importWordSheet(second);
    return (await store.getState(TORU)).status;
  };
  const tracked = row('learning', true, 10);
  assert.equal(await after(tracked, row('known', false, 20)), 'known');
  assert.equal(await after(row('known', true, 10), row('known', false, 20)), 'known');
  assert.equal(await after(row('known', false, 10), row('learning', true, 20)), 'tracking');
  assert.equal(await after(row('known', false, 10), row('unknown', false, 20)), 'new');
  assert.equal(await after(row('ignored', false, 10), row('known', false, 20)), 'known');
  assert.equal(await after(row('known', false, 20), tracked), 'known', 'an older file is not applied');
  assert.equal(await after(tracked, tracked, (s) => s.setWordFlags(TORU, { pinned: false })), 'new');
  assert.equal(await after(tracked, row('known', false, 20), (s) => s.setWordFlags(TORU, { ignored: true })), 'ignored');
  assert.equal(await after(row('ignored', false, 10), row('known', false, 20), async (s) => {
    await s.setWordFlags(TORU, { ignored: false });
    await s.setWordFlags(TORU, { ignored: true });
  }), 'ignored');
  assert.equal(await after(row('known', false, 10), row('known', false, 20), (s) => s.setAllSenses(TORU, 'new')), 'new');
  assert.equal(await after(tracked, tracked, (s) => s.setAllSenses(TORU, 'known')), 'known');
});

test('our own spreadsheet restores words, definitions, cards and look-ups', async () => {
  const { store, clock } = setup();
  await store.importWordSheet((await syntheticRows()).rows);
  await makeCard(store, toru[0]);
  await makeCard(store, toru[1], { guessed: true });
  await store.setSense(TORU, toru[2], 'dismissed');
  await store.setSense(TORU, { ...toru[3], gloss: ['odd _x0041_ <&> "text"\nline'] }, 'known');
  await store.setAllSenses(KAKERU, 'new');
  await store.setWordFlags(NEKO, { pinned: true });
  await store.saveCard({ card: { id: 'waiting-x', wordKey: NEKO, term: '猫', sentence: '猫だ', senses: [neko[0]] } });
  await store.recordLookup(TORU);
  await store.recordLookup('ja:只:ただ'); // looked up, never saved
  const original = await store.exportAll();
  const { files: [file] } = await exportFiles(original, 'xlsx', { now: clock.t });
  const sheets = await readXlsx(new Uint8Array(Buffer.from(file.base64, 'base64')));
  const { data, damaged } = parseOwnSheets(sheets);
  assert.equal(damaged, 0);

  const fresh = setup().store;
  await fresh.restoreAll(data);
  await fresh.refreshSenses(data.refresh);
  const got = await fresh.exportAll();
  for (const s of ['words', 'senses', 'cards', 'cardSenses', 'lookups', 'queue']) {
    const plain = (x) => JSON.parse(JSON.stringify(x));
    assert.deepEqual(plain(got[s]), plain(original[s]), s);
  }
  const keys = original.words.map((w) => w.wordKey);
  assert.deepEqual(await fresh.getStates(keys), await store.getStates(keys));

  // Over newer data it changes nothing.
  clock.t += 60000;
  await store.setSense(TORU, toru[5], 'known');
  const newer = strip(await store.exportAll());
  await store.restoreAll(data);
  assert.deepEqual(strip(await store.exportAll()), newer);

  assert.throws(() => parseWordSheets(sheets), /Restore a backup/);
  const cut = sheets.map((s) => ({ ...s, rows: s.rows.map((r) => r.slice(0, -1)) }));
  assert.throws(() => parseOwnSheets(cut), /full backup/);
  const csv = await exportFiles(original, 'csv', { now: clock.t });
  assert.ok(!Buffer.from(csv.files[0].base64, 'base64').toString().includes('Restore data'));
});
