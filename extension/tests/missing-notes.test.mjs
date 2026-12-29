/** Changes that wait for Anki survive a collection that shows only some of the notes. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWordStore } from '../src/background/word-store.js';
import { createMemoryAdapter } from '../src/background/store-adapter.js';
import { createAnkiClient } from '../src/background/anki.js';
import { createCardService, NONE_FOUND, MOST_MISSING } from '../src/background/card-service.js';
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

// ---------- a collection that shows only some of the notes ----------

/** Four sent notes A to D; an extra definition for A waits. `show` hides every other note, as another collection would. */
async function fourCards(t) {
  const all = await setup(t);
  const { mock, store, service } = all;
  const made = [];
  for (let i = 0; i < 4; i++) made.push(await service.createCard(draft(toru[i])));
  mock.offline = true;
  assert.equal((await service.addDefinition({ cardId: made[0].cardId, wordKey: TORU, sense: toru[7] })).queued, true);
  mock.offline = false;
  const notes = new Map(mock.notes);
  const show = (...which) => { mock.notes = new Map(which.map((i) => [made[i].noteId, notes.get(made[i].noteId)])); };
  const states = async () => (await Promise.all(made.map((m) => store.getCard(m.cardId)))).map((c) => c.state);
  return { ...all, made, show, states, notes };
}
const sent = (n) => Array(n).fill('sent');

/** All four are back: A gets its extra once, and nothing else is written. */
async function recovers({ mock, service, show, states, made, notes }) {
  show(0, 1, 2, 3);
  const before = writes(mock);
  await service.syncFromAnki();
  await service.flushQueue();
  await service.flushQueue();
  assert.deepEqual(await states(), sent(4));
  assert.equal(times(notes.get(made[0].noteId).fields.Definition, toru[7].gloss[0]), 1);
  assert.deepEqual(writes(mock), { add: before.add, update: before.update + 1 });
  assert.equal(mock.notes.size, 4);
  assert.deepEqual(await service.queue(), []);
}

for (const [name, visible] of [['only B', [1]], ['none', []]]) {
  test(`${name} of four visible: nothing is deleted or written, and the extra goes once when they return`, async (t) => {
    const all = await fourCards(t);
    const { mock, service, show, states } = all;
    show(...visible);
    const before = writes(mock);
    const r = await service.syncFromAnki();
    assert.deepEqual(await states(), sent(4));
    assert.deepEqual([r.needsConfirm, r.removed, r.noneFound], [4 - visible.length, 0, visible.length === 0]);
    assert.equal((await service.queue()).length, 1);
    await service.flushQueue({ auto: true }); // the timer does not give the change up either
    assert.deepEqual((await service.queue()).map((j) => j.lastError), [visible.length ? MOST_MISSING : NONE_FOUND]);
    assert.deepEqual(writes(mock), before);
    await recovers(all);
  });
}

test('all four visible: the extra goes once', async (t) => recovers(await fourCards(t)));

for (const step of ['sync', 'send']) {
  test(`only A missing (${step}): it counts as deleted, but its extra is sent if the note returns`, async (t) => {
    const all = await fourCards(t);
    const { mock, service, show, states } = all;
    show(1, 2, 3);
    const before = writes(mock);
    if (step === 'sync') await service.syncFromAnki(); else await service.flushQueue();
    assert.deepEqual(await states(), ['deleted', 'sent', 'sent', 'sent']);
    assert.deepEqual(await service.queue(), [], 'a deleted card does not wait for ever');
    assert.deepEqual(writes(mock), before);
    await recovers(all);
  });
}

test('a confirmed deletion is carried out', async (t) => {
  const { mock, store, service, show, states } = await fourCards(t);
  show(1);
  const before = writes(mock);
  assert.equal((await service.syncFromAnki()).needsConfirm, 3);
  const r = await service.syncFromAnki({ applyDeletions: true });
  assert.deepEqual([r.removed, r.needsConfirm], [3, 0]);
  assert.deepEqual(await states(), ['deleted', 'sent', 'deleted', 'deleted']);
  assert.deepEqual(await service.queue(), []);
  assert.equal((await store.getState(TORU)).covered, 1);
  assert.deepEqual(writes(mock), before);
  assert.equal((await service.createCard(draft(toru[0]))).ok, true, 'its definition can be mined again');
});

// ---------- another collection that holds a copy of the note ----------

const KINDS = {
  'an added definition': {
    make: (service, cardId) => service.addDefinition({ cardId, wordKey: TORU, sense: toru[7] }),
    count: (note) => times(note.fields.Definition, toru[7].gloss[0]),
  },
  'edited notes': {
    make: (service, cardId) => service.editCard({ cardId, edit: { notes: 'written offline' } }),
    count: (note) => times(note.fields.Notes, 'written offline'),
  },
  'an answered guess': {
    guessed: true,
    make: async (service, cardId) => { await service.confirmGuess(cardId, toru[9].id); return { queued: true }; },
    count: (note) => times(note.fields.Definition, toru[9].gloss[0]),
  },
};
/** Four sent notes A to D; `make` changes A while Anki is closed. `copy` is A alone in another collection. */
async function withCopy(t, { make, guessed = false }) {
  const all = await setup(t);
  const { mock, service } = all;
  const made = [];
  for (let i = 0; i < 4; i++) made.push(await service.createCard(draft(toru[i], { guessed: guessed && i === 0 })));
  mock.offline = true;
  assert.equal((await make(service, made[0].cardId)).queued, true);
  mock.offline = false;
  const { noteId } = made[0];
  const home = mock.notes;
  const copy = structuredClone(home.get(noteId));
  return { ...all, made, noteId, home, copy, away: new Map([[noteId, copy]]) };
}
for (const [name, kind] of Object.entries(KINDS)) {
  for (const sync of [true, false]) {
    test(`${name}, only a copy of A visible, ${sync ? 'after a sync' : 'the timer alone'}: the copy is left alone, the original gets it once`, async (t) => {
      const { mock, service, noteId, home, copy, away } = await withCopy(t, kind);
      const before = structuredClone(copy);
      const start = writes(mock);
      const tags = mock.count('removeTags');
      mock.notes = away;
      if (sync) assert.equal((await service.syncFromAnki()).needsConfirm, 3);
      for (let i = 0; i < 5; i++) await service.flushQueue({ auto: true });
      assert.deepEqual(copy, before);
      assert.deepEqual([writes(mock), mock.count('removeTags')], [start, tags]);
      assert.deepEqual((await service.queue()).map((j) => [j.lastError, j.refusals]), [[MOST_MISSING, undefined]]);
      assert.equal(await service.retryable(), true, 'the timer goes on');

      mock.notes = home; // no sync first: nothing remembers the doubt
      await service.flushQueue({ auto: true });
      await service.flushQueue();
      assert.equal(kind.count(home.get(noteId)), 1);
      assert.deepEqual(copy, before);
      assert.deepEqual(writes(mock), { add: start.add, update: start.update + 1 });
      assert.deepEqual(await service.queue(), []);
    });
  }
}

test('an edit made while only a copy is visible waits too', async (t) => {
  const { mock, service, made, noteId, home, copy, away } = await withCopy(t, KINDS['an added definition']);
  mock.notes = away;
  const r = await service.editCard({ cardId: made[0].cardId, edit: { notes: 'now' } });
  assert.deepEqual([r.ok, r.queued, r.error], [true, true, MOST_MISSING]);
  assert.equal(copy.fields.Notes, '');
  mock.notes = home;
  await service.flushQueue();
  assert.equal(home.get(noteId).fields.Notes, 'now');
  assert.equal(KINDS['an added definition'].count(home.get(noteId)), 1);
});

test('the others really were deleted: once that is confirmed, the change is sent', async (t) => {
  const { mock, service, made, noteId, home } = await withCopy(t, KINDS['edited notes']);
  for (const m of made.slice(1)) mock.deleteNote(m.noteId);
  await service.flushQueue();
  assert.equal((await service.queue()).length, 1);
  assert.equal((await service.syncFromAnki({ applyDeletions: true })).removed, 3);
  await service.flushQueue();
  assert.equal(home.get(noteId).fields.Notes, 'written offline');
  assert.deepEqual(await service.queue(), []);
});

test('looking costs one request for a change and none for a new card', async (t) => {
  const { mock, service } = await withCopy(t, KINDS['edited notes']);
  const asked = () => mock.count('notesInfo');
  let n = asked();
  await service.flushQueue();
  assert.equal(asked() - n, 3, 'one to look, two that updateEdited always made');
  n = asked();
  await service.createCard(draft(toru[5]));
  assert.equal(asked() - n, 0);
});
