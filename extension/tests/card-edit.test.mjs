import test from 'node:test';
import assert from 'node:assert/strict';
import { createWordStore } from '../src/background/word-store.js';
import { createMemoryAdapter } from '../src/background/store-adapter.js';
import { createAnkiClient } from '../src/background/anki.js';
import { createCardService } from '../src/background/card-service.js';
import { applyEdit, cleanEdit, cleanTree, findTarget } from '../src/core/card-edit.js';
import { startMockAnki } from './fixtures/mock-anki.mjs';
import { toru, getSenses, TORU } from './fixtures/senses.mjs';

async function setup(t, settings = { anki: {} }) {
  const mock = await startMockAnki();
  t.after(() => mock.close());
  const store = createWordStore({ adapter: createMemoryAdapter(), getSenses });
  const anki = createAnkiClient({ url: mock.url, timeoutMs: 2000 });
  let n = 0;
  const service = createCardService({ store, anki, getSettings: async () => settings, newId: () => `id-${++n}-abc` });
  return { mock, store, service, note: () => [...mock.notes.values()][0] };
}
const draft = (extra = {}) => ({
  term: '取る', reading: 'とる', wordKey: TORU, sentence: '塩を取ってください', sentenceStart: 2, sentenceEnd: 4, sentenceFurigana: '塩[しお]を 取[と]ってください',
  senses: [toru[0]], dict: 'jitendex', source: { title: 'A video', url: 'https://youtu.be/x' },
  audio: { base64: 'QUJD', ext: 'mp3' }, image: { base64: 'REVG', ext: 'jpg' }, ...extra,
});
const tree = (text) => [{ tag: 'div', cls: 'def', kids: [text] }];

test('only the changed part is written, and changes made in Anki stay', async (t) => {
  const { mock, store, service, note } = await setup(t);
  const { cardId } = await service.createCard(draft());
  const before = structuredClone(note().fields);
  note().fields.Notes = 'written in <i>Anki</i>';
  const state = await store.getState(TORU);
  assert.deepEqual(await service.editCard({ cardId, edit: { translation: 'Pass the salt [sound:x.mp3] <b>' } }).then((r) => [r.ok, r.queued]), [true, undefined]);
  assert.deepEqual(note().fields, { ...before, Notes: 'written in <i>Anki</i>', Translation: 'Pass the salt &#91;sound:x.mp3] &lt;b&gt;' });
  assert.deepEqual(await store.getState(TORU), state, 'the word keeps its status');
  assert.deepEqual(await service.queue(), []);
  assert.equal(mock.count('addNote'), 1);
});

test('the form reads the note as it is in Anki, with its picture', async (t) => {
  const { service, note } = await setup(t);
  const { cardId } = await service.createCard(draft());
  note().fields.Reading = 'トル';
  const view = await service.forEdit({ cardId });
  assert.equal(view.html.reading, 'トル');
  assert.equal(view.html.sentence, '塩を<b>取っ</b>てください');
  assert.deepEqual([view.picture, view.sound, view.waiting], [{ base64: 'REVG', mime: 'image/jpeg' }, true, undefined]);
});

test('a definition is written escaped, and a removed "+" definition stays away', async (t) => {
  const { service, note } = await setup(t);
  const { cardId } = await service.createCard(draft());
  await service.addDefinition({ wordKey: TORU, cardId, sense: { ...toru[1], id: 'user-0123456789ab:1:a' } });
  assert.match(note().fields.Definition, /user-0123456789ab:1:a/);
  await service.editCard({ cardId, edit: { definition: [{ tag: 'div', cls: 'def', kids: ['mine <script>', { tag: 'br', kids: [] }, { tag: 'script', kids: ['x'] }] }] } });
  assert.equal(note().fields.Definition, '<div class="def">mine &lt;script&gt;<br>x</div>');
  await service.addDefinition({ wordKey: TORU, cardId, sense: { ...toru[2], id: 'user-0123456789ab:1:b' } });
  assert.match(note().fields.Definition, /^<div class="def">mine.*user-0123456789ab:1:b/);
  assert.doesNotMatch(note().fields.Definition, /user-0123456789ab:1:a/);
});

test('with Anki closed: a waiting card is changed before it is sent, a sent one afterwards', async (t) => {
  const { mock, service, note } = await setup(t);
  mock.offline = true;
  const { cardId } = await service.createCard(draft());
  const view = await service.forEdit({ cardId });
  assert.deepEqual([view.waiting, view.picture.base64, view.html.word], [true, 'REVG', '取る']);
  const r = await service.editCard({ cardId, edit: { word: '獲る', definition: tree('mine') } });
  assert.deepEqual([r.ok, r.queued, r.offline], [true, true, true]);
  mock.offline = false;
  await service.flushQueue();
  assert.deepEqual([note().fields.Word, note().fields.Definition, mock.notes.size], ['獲る', '<div class="def">mine</div>', 1]);
  mock.offline = true;
  await service.editCard({ cardId, edit: { notes: 'later' } });
  mock.offline = false;
  await service.flushQueue();
  assert.equal(note().fields.Notes, 'later');
  assert.deepEqual(await service.queue(), []);
});

test('an edit is not lost when only the answer to addNote was', async (t) => {
  const { mock, service, note } = await setup(t);
  mock.fail('addNote', 'drop-after');
  const { cardId, queued } = await service.createCard(draft());
  assert.equal(queued, true);
  await service.editCard({ cardId, edit: { notes: 'kept' } });
  assert.deepEqual([mock.notes.size, note().fields.Notes], [1, 'kept']);
});

test('says so when Anki did not take the change, and tries again', async (t) => {
  const { mock, service, note } = await setup(t);
  const { cardId } = await service.createCard(draft());
  mock.openInBrowser = true;
  const r = await service.editCard({ cardId, edit: { notes: 'x' } });
  assert.deepEqual([r.ok, r.queued, r.offline], [true, true, false]);
  assert.match(r.error, /did not save/);
  mock.openInBrowser = false;
  await service.flushQueue();
  assert.equal(note().fields.Notes, 'x');
});

test('a card deleted in Anki, and cards made by another app', async (t) => {
  const { mock, store, service } = await setup(t);
  const { cardId, noteId } = await service.createCard(draft());
  mock.deleteNote(noteId);
  await assert.rejects(service.forEdit({ cardId }), /deleted in Anki/);
  await store.linkCards([{ noteId: 5, term: '取る', reading: 'とる', senses: [toru[0]], senseList: toru }]);
  const theirs = (await store.getCards()).find((c) => c.from);
  await assert.rejects(service.editCard({ cardId: theirs.id, edit: { notes: 'x' } }), /made by another app/);
  assert.deepEqual(await store.ownCards(TORU), {});
});

test('a field that mixes parts is made again with its sound and picture', async (t) => {
  const { mock, service, note } = await setup(t, { anki: { model: 'Basic', fieldMap: { Front: 'sentence', Back: 'back' } } });
  mock.models.set('Basic', { modelName: 'Basic', inOrderFields: ['Front', 'Back'] });
  const { cardId } = await service.createCard(draft());
  assert.deepEqual(Object.entries((await service.forEdit({ cardId })).html).filter(([, v]) => v === null).map(([k]) => k), ['translation', 'notes']);
  const before = note().fields.Back;
  await service.editCard({ cardId, edit: { reading: 'トル' } });
  assert.equal(note().fields.Back, before.replace('【とる】', '【トル】'));
  assert.match(before, /\[sound:.*<img/);
});

test('confirming a guess keeps the words changed by hand; another meaning replaces them', async (t) => {
  const { service, note } = await setup(t);
  const { cardId } = await service.createCard(draft({ guessed: true }));
  await service.editCard({ cardId, edit: { definition: [...tree('mine'), { tag: 'div', cls: 'guessed', kids: ['Guessed'] }] } });
  await service.confirmGuess(cardId, toru[0].id);
  assert.equal(note().fields.Definition, '<div class="def">mine</div>');
  await service.confirmGuess(cardId, toru[1].id);
  assert.match(note().fields.Definition, /meaning 2/);
});

test('a draft changed before it is sent', async (t) => {
  const { mock, service, note } = await setup(t);
  const view = await service.forEdit({ draft: draft() });
  assert.match(view.html.definition, /class="def"/);
  assert.equal(mock.calls.length, 0, 'Anki is not asked');
  await service.createCard(applyEdit(draft(), { sentence: '塩を取って', sentenceStart: 2, sentenceEnd: 4, definition: tree('mine') }));
  assert.deepEqual([note().fields.Sentence, note().fields.Definition], ['塩を<b>取っ</b>て', '<div class="def">mine</div>']);
});

test('checks on what the page sends', () => {
  assert.throws(() => cleanEdit({ word: ' ' }), /needs a word/);
  assert.deepEqual(cleanEdit({ sentence: 'ab', sentenceStart: 1, sentenceEnd: 9, id: 'x', noteId: 3 }), { sentence: 'ab', sentenceStart: 0, sentenceEnd: 0 });
  assert.deepEqual(cleanTree([{ tag: 'img', kids: ['a'] }, { tag: 'b', cls: '"><x', onclick: 'x', kids: [] }]), ['a', { tag: 'b', kids: [] }]);
  assert.deepEqual(findTarget('塩を取ってください', [2, 4], 'ねえ、塩を取ってください', '取る'), [5, 7]);
  assert.deepEqual(findTarget('塩を取って', [2, 4], '何もない', '取る'), [0, 0]);
});
