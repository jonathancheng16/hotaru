/** Changes that wait for Anki still reach their note after a backup is restored. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWordStore } from '../src/background/word-store.js';
import { createMemoryAdapter } from '../src/background/store-adapter.js';
import { createAnkiClient } from '../src/background/anki.js';
import { createCardService } from '../src/background/card-service.js';
import { exportFiles } from '../src/core/export.js';
import { readXlsx } from '../src/core/xlsx.js';
import { parseOwnSheets } from '../src/core/import-own.js';
import { startMockAnki } from './fixtures/mock-anki.mjs';
import { toru, getSenses, TORU } from './fixtures/senses.mjs';

const newStore = () => createWordStore({ adapter: createMemoryAdapter(), getSenses });
const serviceFor = (store, mock) => {
  let n = 0;
  return createCardService({ store, anki: createAnkiClient({ url: mock.url, timeoutMs: 2000 }), getSettings: async () => ({ anki: {} }), newId: () => `id-${++n}-abc` });
};
async function setup(t) {
  const mock = await startMockAnki();
  t.after(() => mock.close());
  const store = newStore();
  return { mock, store, service: serviceFor(store, mock) };
}
const draft = (sense = toru[0], extra = {}) => ({
  term: '取る', reading: 'とる', wordKey: TORU, sentence: '塩を取ってください', sentenceStart: 2, sentenceEnd: 4, senses: [sense], dict: 'jitendex', ...extra,
});
const writes = (mock) => ({ add: mock.count('addNote'), update: mock.count('updateNoteFields') });
const times = (text, part) => text.split(part).length - 1;

// ---------- restoring a backup ----------

const FORMATS = {
  json: async (data) => Buffer.from((await exportFiles(data, 'json')).files[0].base64, 'base64').toString(),
  async xlsx(data) {
    const { files: [file] } = await exportFiles(data, 'xlsx');
    const { data: read, damaged } = parseOwnSheets(await readXlsx(new Uint8Array(Buffer.from(file.base64, 'base64'))));
    assert.equal(damaged, 0);
    return read;
  },
};
const CHANGES = {
  'edited notes': {
    make: (service, cardId) => service.editCard({ cardId, edit: { notes: 'written offline' } }),
    check: (fields) => assert.equal(fields.Notes, 'written offline'),
  },
  'an added definition': {
    make: (service, cardId) => service.addDefinition({ cardId, wordKey: TORU, sense: toru[7] }),
    check: (fields) => assert.equal(times(fields.Definition, toru[7].gloss[0]), 1),
  },
};
for (const [format, copy] of Object.entries(FORMATS)) {
  for (const [name, { make, check }] of Object.entries(CHANGES)) {
    test(`restore from ${format}: ${name} still go to the note, once`, async (t) => {
      const { mock, store, service } = await setup(t);
      const { cardId, noteId } = await service.createCard(draft());
      mock.offline = true;
      assert.equal((await make(service, cardId)).queued, true);
      assert.equal((await store.listQueue()).length, 1);
      const saved = await store.getCard(cardId);

      const restored = newStore();
      await restored.restoreAll(await copy(await store.exportAll()));
      const card = await restored.getCard(cardId);
      assert.deepEqual([card.notes, card.edits, card.extras, card.extrasPending, card.noteId], [saved.notes, saved.edits, saved.extras, saved.extrasPending, noteId]);
      assert.deepEqual((await restored.listQueue()).map((j) => j.cardId), [cardId], 'one job');

      const again = serviceFor(restored, mock);
      mock.offline = false;
      const before = writes(mock);
      await again.flushQueue();
      await again.flushQueue();
      check(mock.notes.get(noteId).fields);
      assert.deepEqual(writes(mock), { add: before.add, update: before.update + 1 });
      assert.deepEqual([...mock.notes.keys()], [noteId]);
      assert.deepEqual(await again.queue(), []);
    });
  }

  test(`restore from ${format}: finished and deleted cards get no job`, async (t) => {
    const { mock, store, service } = await setup(t);
    const done = await service.createCard(draft(toru[0]));
    await service.editCard({ cardId: done.cardId, edit: { notes: 'arrived' } });
    const deleted = await service.createCard(draft(toru[1]));
    mock.offline = true;
    await service.editCard({ cardId: deleted.cardId, edit: { notes: 'too late' } });
    mock.offline = false;
    mock.deleteNote(deleted.noteId);
    await service.syncFromAnki({ applyDeletions: true });
    const restored = newStore();
    await restored.restoreAll(await copy(await store.exportAll()));
    assert.equal((await restored.getCards()).length, 2);
    assert.deepEqual(await restored.listQueue(), []);
  });
}

test('restoring an old backup over a store that already sent the edit sends nothing again', async (t) => {
  const { mock, store, service } = await setup(t);
  const { cardId } = await service.createCard(draft());
  mock.offline = true;
  await service.editCard({ cardId, edit: { notes: 'once' } });
  const backup = await FORMATS.json(await store.exportAll());
  mock.offline = false;
  await service.flushQueue();
  await store.restoreAll(backup);
  assert.deepEqual(await store.listQueue(), []);
});
