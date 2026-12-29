import test from 'node:test';
import assert from 'node:assert/strict';
import { createWordStore } from '../src/background/word-store.js';
import { createMemoryAdapter } from '../src/background/store-adapter.js';
import { createAnkiClient, nameDictionaries, suggestFieldMap, buildValues, escapeField, MODEL_FIELDS, MODEL_NAME, MODEL } from '../src/background/anki.js';
import { PREVIOUS_DESIGNS } from '../src/background/card-design.js';
import { createCardService } from '../src/background/card-service.js';
import { startMockAnki } from './fixtures/mock-anki.mjs';
import { parseLinkedCard, matchGlosses } from '../src/core/linked-card.js';
import { toru, neko, kakeru, getSenses, TORU, NEKO, KAKERU } from './fixtures/senses.mjs';

const APP_FIELDS = ['Sentence', 'Translation', 'Target Word', 'Definitions', 'Screenshot', 'Sentence Audio',
  'Word Audio', 'Images', 'Example Sentences', 'Notes', 'Is Vocabulary Card', 'Is Audio Card'];

async function setup(t, settings = { anki: {} }) {
  const mock = await startMockAnki();
  t.after(() => mock.close());
  const adapter = createMemoryAdapter();
  const changed = [];
  let n = 0;
  /** A fresh store, client and service over the same database, as after a service-worker restart. */
  const boot = () => {
    const store = createWordStore({ adapter, getSenses });
    const anki = createAnkiClient({ url: mock.url, timeoutMs: 2000 });
    const service = createCardService({ store, anki, getSettings: async () => settings,
      onWordsChanged: (k) => changed.push(...k), newId: () => `id-${++n}-abc` });
    return { store, anki, service };
  };
  return { mock, boot, changed, ...boot() };
}

const draft = (sense = toru[0], extra = {}) => ({
  term: '取る', reading: 'とる', wordKey: TORU, sentence: '塩を取ってください', sentenceStart: 2, sentenceEnd: 4,
  senses: [sense], dict: 'jitendex', source: { title: 'A video', url: 'https://youtu.be/x', site: 'youtube', timeMs: 75000 },
  audio: { base64: 'QUJD', mime: 'audio/mpeg', ext: 'mp3' }, image: { base64: 'REVG', mime: 'image/jpeg', ext: 'jpg' }, ...extra,
});
const onlyNote = (mock) => { assert.equal(mock.notes.size, 1); return [...mock.notes.values()][0]; };

test('one call makes the model, deck, media and note, then marks the definition', async (t) => {
  const { mock, service, changed } = await setup(t);
  const r = await service.createCard(draft());
  assert.equal(r.ok, true);
  assert.ok(r.noteId);
  assert.deepEqual([r.state.status, r.state.covered, r.state.total], ['tracking', 1, 18]);
  assert.deepEqual(changed, [TORU]);
  const model = mock.models.get(MODEL_NAME);
  assert.deepEqual(model.inOrderFields, MODEL_FIELDS);
  assert.match(model.cardTemplates[0].Front, /\{\{Sentence\}\}/);
  assert.doesNotMatch(model.cardTemplates[0].Front, /Definition|Reading|Audio|Picture/);
  assert.match(model.css, /nightMode/);
  const note = onlyNote(mock);
  assert.equal(note.fields.Sentence, '塩を<b>取っ</b>てください');
  assert.equal(note.fields.SentenceAudio, '[sound:miner-id-1-abc-sentence.mp3]');
  assert.equal(note.fields.Picture, '<img src="miner-id-1-abc-picture.jpg">');
  assert.equal(note.fields.DefinitionID, toru[0].id);
  assert.match(note.fields.Source, /<a href="https:\/\/youtu\.be\/x">A video<\/a> <span class="time">1:15/);
  assert.deepEqual([...mock.media.keys()].sort(), ['miner-id-1-abc-picture.jpg', 'miner-id-1-abc-sentence.mp3']);
  assert.ok(note.tags.includes('hotaru') && note.tags.includes('miner-card-id-1-abc'));
  assert.deepEqual(await service.queue(), []);
});

test('the pitch goes on the card, also with an older mapping, and follows a changed reading', async (t) => {
  const { mock, service, anki } = await setup(t, { anki: { fieldMap: { Sentence: 'sentence', Reading: 'reading' } } });
  const accents = [{ pattern: 1, kana: 'とる' }];
  const { noteId } = await service.createCard(draft(toru[0], { accents }));
  assert.match(onlyNote(mock).fields.Pitch, /beat high fall">と.*fallno">1</);
  const settings = { anki: { fieldMap: { Reading: 'reading' } } };
  await anki.updateEdited(noteId, { id: 'x', term: '取る', reading: 'しゅる', accents }, ['reading'], settings);
  assert.deepEqual([onlyNote(mock).fields.Reading, onlyNote(mock).fields.Pitch], ['しゅる', '']);
  assert.equal((await anki.modelFields(MODEL_NAME)).includes('Pitch'), true);
});

test('everything from the page is escaped', async (t) => {
  const { mock, service } = await setup(t);
  const evil = '<img src=x onerror=alert(1)>[sound:evil.mp3] \\(x\\) "&';
  await service.createCard(draft({ ...toru[0], gloss: [evil], pos: [evil], notes: [evil] }, {
    term: evil, sentence: `a ${evil} b`, sentenceStart: 2, sentenceEnd: 2 + evil.length, translation: evil,
    sentenceFurigana: `漢字[かんじ] ${evil}`, source: { title: evil, url: 'javascript:alert(1)' },
    audio: { base64: 'QUJD', ext: '../../x' }, id: '../../etc "passwd', image: undefined,
  }));
  const note = onlyNote(mock);
  for (const [name, value] of Object.entries(note.fields)) {
    assert.doesNotMatch(value, /<img src=x|onerror=alert\(1\)>|\[sound:evil|href="javascript|\\\(/, name);
  }
  assert.match(note.fields.Sentence, /^a <b>&lt;img/);
  assert.match(note.fields.SentenceFurigana, /漢字\[かんじ\]/);
  assert.equal(note.fields.SentenceAudio, '[sound:miner-etcpasswd-sentence.webm]');
  assert.equal(escapeField('a\nb'), 'a<br>b');
});

test('the same word and definition asks first; another definition is allowed', async (t) => {
  const { mock, service } = await setup(t);
  await service.createCard(draft());
  const dup = await service.createCard(draft());
  assert.equal(dup.ok, false);
  assert.ok(dup.duplicate.noteId);
  assert.equal(mock.notes.size, 1);
  assert.equal((await service.createCard(draft(toru[1]))).ok, true); // same sentence, other meaning
  assert.equal((await service.createCard(draft(), { allowDuplicate: true })).ok, true);
  assert.equal(mock.notes.size, 3);
});

test('duplicate scope "none" never asks', async (t) => {
  const { mock, service } = await setup(t, { anki: { duplicateScope: 'none' } });
  await service.createCard(draft());
  assert.equal((await service.createCard(draft())).ok, true);
  assert.equal(mock.notes.size, 2);
});

test('a mapping may also be written as a template', async (t) => {
  const { mock, service } = await setup(t, { anki: { model: 'Own', fieldMap: { A: '{word}<br>{reading} {nope}', B: 'definition' } } });
  mock.models.set('Own', { modelName: 'Own', inOrderFields: ['A', 'B'] });
  const r = await service.createCard(draft(toru[0], { guessed: true }));
  assert.equal(onlyNote(mock).fields.A, '取る<br>とる {nope}');
  await service.confirmGuess(r.cardId, toru[1].id);
  assert.match(onlyNote(mock).fields.B, /meaning 2/);
});

test('two clicks at once make one card', async (t) => {
  const { mock, service } = await setup(t);
  const [a, b] = await Promise.all([service.createCard(draft()), service.createCard(draft()), service.flushQueue()]);
  assert.equal([a, b].filter((r) => r.ok).length, 1);
  assert.equal(mock.notes.size, 1);
});

test('Anki closed: the card is queued and arrives once after a restart', async (t) => {
  const { mock, service, boot } = await setup(t);
  mock.offline = true;
  const r = await service.createCard(draft());
  assert.deepEqual([r.ok, r.queued, r.noteId], [true, true, undefined]);
  assert.equal(r.state.status, 'new');
  assert.equal((await service.queue()).length, 1);
  assert.ok((await service.createCard(draft())).duplicate, 'a waiting card also counts');
  assert.deepEqual(await service.flushQueue(), { sent: 0, offline: true, remaining: 1 });
  mock.offline = false;
  const later = boot();
  assert.deepEqual(await later.service.flushQueue(), { sent: 1, offline: false, remaining: 0 });
  assert.equal(onlyNote(mock).fields.SentenceAudio.startsWith('[sound:'), true);
  assert.equal((await later.store.getState(TORU)).covered, 1);
});

for (const [action, type] of [['storeMediaFile', 'drop-after'], ['addNote', 'drop-before'], ['addNote', 'drop-after'],
  ['addNote', 'error'], ['createModel', 'drop-after']]) {
  test(`retry after a partial failure (${action}, ${type}) makes no double`, async (t) => {
    const { mock, service, boot } = await setup(t);
    mock.fail(action, type);
    const r = await service.createCard(draft());
    assert.equal(r.queued, true);
    assert.equal((await boot().service.flushQueue()).remaining, 0);
    onlyNote(mock);
    assert.equal(mock.media.size, 2);
    assert.equal((await boot().store.getState(TORU)).covered, 1);
  });
}

test('worker stopped between adding the note and recording it: still one note', async (t) => {
  const { mock, store, anki, boot } = await setup(t);
  const dying = createCardService({ store: { ...store, attachCard: async () => { throw new Error('worker stopped'); } },
    anki, getSettings: async () => ({ anki: {} }) });
  assert.equal((await dying.createCard(draft())).queued, true);
  assert.equal(mock.notes.size, 1);
  assert.equal((await boot().service.flushQueue()).sent, 1);
  onlyNote(mock);
  assert.equal(mock.count('addNote'), 1);
});

test('a guess is marked, does not count, and confirming updates the note', async (t) => {
  const { mock, service, store } = await setup(t);
  const r = await service.createCard(draft(toru[0], { guessed: true }));
  assert.equal(r.state.covered, 0);
  const note = onlyNote(mock);
  assert.ok(note.tags.includes('hotaru-guessed'));
  assert.match(note.fields.Definition, /Guessed definition/);
  const state = await service.confirmGuess(r.cardId, toru[2].id);
  assert.equal(state.covered, 1);
  assert.equal(note.fields.DefinitionID, toru[2].id);
  assert.match(note.fields.Definition, /meaning 3/);
  assert.doesNotMatch(note.fields.Definition, /Guessed/);
  assert.ok(!note.tags.includes('hotaru-guessed'));
  assert.deepEqual(await store.listQueue(), []);
});

test('confirming while Anki is closed is sent later, also for a card still waiting', async (t) => {
  const { mock, service } = await setup(t);
  mock.offline = true;
  const r = await service.createCard(draft(toru[0], { guessed: true }));
  await service.confirmGuess(r.cardId, toru[1].id);
  mock.offline = false;
  await service.flushQueue();
  assert.equal(onlyNote(mock).fields.DefinitionID, toru[1].id);
  assert.deepEqual(await service.queue(), []);
});

test('sync: 21 days is known, a lapse reverts, deleted notes revert, hand-set stays', async (t) => {
  const { mock, service, store } = await setup(t);
  const a = await service.createCard(draft(toru[0]));
  const b = await service.createCard(draft(toru[1]));
  const c = await service.createCard(draft(toru[2]));
  mock.setInterval(a.noteId, 20);
  assert.equal((await service.syncFromAnki()).known, 0);
  mock.setInterval(a.noteId, 21);
  mock.setInterval(b.noteId, 40);
  await store.setSense(TORU, toru[1], 'new'); // by hand: stays new
  assert.equal((await service.syncFromAnki()).known, 1);
  let s = await store.getState(TORU);
  assert.equal(s.senses[toru[0].id].status, 'known');
  assert.equal(s.senses[toru[1].id].status, 'new');
  mock.setInterval(a.noteId, 1);
  assert.equal((await service.syncFromAnki()).reverted, 1);
  await store.setSense(TORU, toru[2], 'known');
  mock.deleteNote(a.noteId);
  mock.deleteNote(c.noteId);
  const r = await service.syncFromAnki();
  assert.equal(r.removed, 1);
  s = await store.getState(TORU);
  assert.equal(s.senses[toru[0].id], undefined);
  assert.equal(s.senses[toru[2].id].status, 'known');
  assert.equal((await service.createCard(draft(toru[0]))).ok, true, 'can be mined again');
});

test('a note deleted in Anki can be made again before any sync', async (t) => {
  const { mock, service } = await setup(t);
  const a = await service.createCard(draft());
  mock.deleteNote(a.noteId);
  assert.equal((await service.createCard(draft())).ok, true);
  onlyNote(mock);
});

test('sync does not wipe statuses when most notes are missing (wrong profile), or Anki is closed', async (t) => {
  const { mock, service, store } = await setup(t);
  for (let i = 0; i < 6; i++) await service.createCard(draft(toru[i]));
  mock.offline = true;
  assert.equal((await service.syncFromAnki()).offline, true);
  mock.offline = false;
  mock.notes.clear();
  const r = await service.syncFromAnki();
  assert.deepEqual([r.needsConfirm, r.removed], [6, 0]);
  assert.equal((await store.getState(TORU)).covered, 6);
  assert.equal((await service.syncFromAnki({ applyDeletions: true })).removed, 6);
  assert.equal((await store.getState(TORU)).covered, 0);
});

test('an existing note type gets a sensible mapping, including another app’s fields', async (t) => {
  const map = suggestFieldMap(APP_FIELDS);
  assert.deepEqual(map, {
    Sentence: 'sentence', Translation: 'translation', 'Target Word': 'word', Definitions: 'definition',
    Screenshot: 'picture', 'Sentence Audio': 'sentenceAudio', 'Word Audio': 'wordAudio', Images: '',
    'Example Sentences': '', Notes: 'notes', 'Is Vocabulary Card': '', 'Is Audio Card': '',
  });
  assert.deepEqual(suggestFieldMap(['Front', 'Back']), { Front: 'sentence', Back: 'back' });
  assert.deepEqual(Object.values(suggestFieldMap(MODEL_FIELDS)), ['sentence', 'sentenceFurigana', 'word', 'reading',
    'definition', 'sentenceAudio', 'wordAudio', 'picture', 'translation', 'notes', 'source', 'definitionId', 'pitch']);

  const { mock, service } = await setup(t, { anki: { model: 'Other App', deck: 'Mining', fieldMap: {} } });
  mock.models.set('Other App', { modelName: 'Other App', inOrderFields: APP_FIELDS });
  assert.equal((await service.createCard(draft())).ok, true);
  const note = onlyNote(mock);
  assert.equal(note.deckName, 'Mining');
  assert.equal(note.fields['Target Word'], '取る');
  assert.match(note.fields.Screenshot, /<img/);
  assert.equal(note.fields['Is Audio Card'], '');
  assert.equal(buildValues({ id: 'x', term: 'a' }).definition, '');
});

test('ensureModel adds missing fields; ping asks for permission', async (t) => {
  const { mock, anki } = await setup(t);
  mock.models.set(MODEL_NAME, { modelName: MODEL_NAME, inOrderFields: ['Sentence', 'Word'] });
  await anki.ensureModel();
  assert.deepEqual([...mock.models.get(MODEL_NAME).inOrderFields].sort(), [...MODEL_FIELDS].sort());
  mock.denied = true;
  assert.deepEqual(await anki.ping(), { ok: true, version: 6 });
  assert.equal(mock.permissionAsked, 1);
  mock.offline = true;
  assert.equal((await anki.ping()).offline, true);
});

// ---------- a second definition on a card ----------

const mono = { id: 'user-0123456789ab:900:aaaaaaaaaa', n: 1, pos: ['他五'], gloss: ['手で<持つ>。'], notes: [] };
const mono2 = { id: 'user-0123456789ab:900:bbbbbbbbbb', n: 2, pos: [], gloss: ['ぬすむ。'], notes: [] };

test('a monolingual definition goes under the one on the card, once, and changes no status', async (t) => {
  const { mock, service, store } = await setup(t);
  const { cardId, noteId, state } = await service.createCard(draft());
  nameDictionaries([{ id: 'user-0123456789ab', title: 'ひよこ辞典 [2026-12-01]' }]);
  const before = onlyNote(mock).fields.Definition;
  assert.deepEqual(await service.addDefinition({ wordKey: TORU, cardId, sense: mono }), { ok: true, cardId, noteId });
  const after = onlyNote(mock).fields.Definition;
  assert.ok(after.startsWith(before) && after.length > before.length);
  assert.match(after, /手で&lt;持つ&gt;。/);
  assert.match(after, /<div class="dict">ひよこ辞典<\/div>/);
  assert.equal((await service.addDefinition({ wordKey: TORU, sense: mono })).already, true);
  assert.equal(onlyNote(mock).fields.Definition, after);
  const now = await store.getState(TORU);
  assert.deepEqual([now.status, now.covered, now.total], [state.status, state.covered, state.total]);
  assert.deepEqual(await service.queue(), []);
});

test('what was changed by hand in Anki stays', async (t) => {
  const { mock, service } = await setup(t);
  await service.createCard(draft());
  onlyNote(mock).fields.Definition = 'my own words';
  await service.addDefinition({ wordKey: TORU, sense: mono });
  await service.addDefinition({ wordKey: TORU, sense: mono2 });
  assert.match(onlyNote(mock).fields.Definition, /^my own words<div.*持つ.*ぬすむ/s);
});

test('Anki closed, or a lost reply: the definition arrives later, once', async (t) => {
  const { mock, service, boot } = await setup(t);
  await service.createCard(draft());
  mock.offline = true;
  assert.equal((await service.addDefinition({ wordKey: TORU, sense: mono })).queued, true);
  mock.offline = false;
  mock.fail('updateNoteFields', 'drop-after');
  const again = boot().service;
  await again.flushQueue();
  assert.equal((await again.queue()).length, 1);
  await again.flushQueue();
  assert.deepEqual(await again.queue(), []);
  assert.equal(onlyNote(mock).fields.Definition.split('持つ').length, 2);
});

test('added while the card itself still waits for Anki', async (t) => {
  const { mock, service } = await setup(t);
  mock.offline = true;
  await service.createCard(draft());
  assert.equal((await service.addDefinition({ wordKey: TORU, sense: mono })).queued, true);
  mock.offline = false;
  await service.flushQueue();
  assert.deepEqual(await service.queue(), []);
  assert.equal(onlyNote(mock).fields.Definition.split('持つ').length, 2);
});

test('no card, or a deleted one, gives nothing to add to; a new card can bring it along', async (t) => {
  const { mock, service } = await setup(t);
  assert.deepEqual(await service.addDefinition({ wordKey: TORU, sense: mono }), { ok: false, noCard: true });
  const { noteId } = await service.createCard(draft());
  mock.deleteNote(noteId);
  assert.deepEqual(await service.addDefinition({ wordKey: TORU, sense: mono }), { ok: false, noCard: true });
  await service.createCard(draft(toru[0], { extras: [mono] }));
  assert.match(onlyNote(mock).fields.Definition, /持つ/);
});

test('a confirmed guess keeps the added definition, and a note type without the field says so', async (t) => {
  const { mock, service } = await setup(t);
  const { cardId } = await service.createCard(draft(toru[0], { guessed: true }));
  await service.addDefinition({ wordKey: TORU, cardId, sense: mono });
  await service.confirmGuess(cardId, toru[1].id);
  assert.equal(onlyNote(mock).fields.Definition.split('持つ').length, 2);
  const other = await setup(t, { anki: { fieldMap: { Word: 'word', Sentence: 'sentence' } } });
  await other.service.createCard(draft());
  assert.match((await other.service.addDefinition({ wordKey: TORU, sense: mono })).error, /no field/);
});

test('Linked cards: reading the word and definitions, and matching them', () => {
  const read = (word, defs) => parseLinkedCard({ 'Target Word': word, Definitions: defs });
  assert.deepEqual(read('手分[てわ;o]け', '<p>手分け (てわけ) ★★★</p><p>∙ division of labour</p>'),
    { term: '手分け', reading: 'てわけ', glosses: ['division of labour'] });
  assert.deepEqual(read('お茶[ちゃ;h]', ''), { term: 'お茶', reading: 'おちゃ', glosses: [] });
  assert.equal(read('システム[;a]', '<p>システム</p><p>∙ system</p>').reading, 'しすてむ');
  assert.equal(read('天气[tian1 qi4;n]', '<p>天气 (tiān qì) ★★★</p><p>∙ weather</p>'), null, 'Chinese');
  assert.equal(read('', ''), null);
  const senses = [{ id: 'a', gloss: ['to skip over', 'to omit'] }, { id: 'b', gloss: ['to fire', 'to launch'] }, { id: 'c', gloss: ['field'] }, { id: 'd', gloss: ['field'] }];
  const ids = (...lines) => matchGlosses(lines, senses).matched.map((s) => s.id);
  assert.deepEqual(ids('to skip over, to leave out, to omit'), ['a']);
  assert.deepEqual(ids('launch; fire', 'to omit'), ['b', 'a']);
  assert.deepEqual(ids('field'), [], 'two equal definitions are not guessed');
  assert.deepEqual(ids('something else'), []);
});

test('Linked cards count once connected, follow Anki, and are never written to', async (t) => {
  const settings = { anki: {} };
  const { mock, service, store } = await setup(t, settings);
  mock.models.set('Other App Japanese', { modelName: 'Other App Japanese', inOrderFields: APP_FIELDS });
  let id = 1600000000000;
  const add = (word, defs, interval) => {
    const note = id++;
    mock.cards.set(note + 5e11, { interval, noteId: note });
    mock.notes.set(note, { modelName: 'Other App Japanese', deckName: 'M', tags: [], cards: [note + 5e11],
      fields: { ...Object.fromEntries(APP_FIELDS.map((f) => [f, ''])), 'Target Word': word, Definitions: defs } });
    return note;
  };
  const line = (s) => `<p>∙ ${s.gloss[0]}</p>`;
  const first = add('取[と;h]る', `<p>取る (とる) ★★</p>${line(toru[0])}`, 30);
  add('取[と;h]る', `<p>取る (とる) ★★</p>${line(toru[4])}`, 3);
  const cat = add('猫[ねこ;a]', '<p>猫 (ねこ)</p><p>∙ kitty</p>', 5);
  add('掛[か;k2]ける', `<p>掛ける (かける)</p>${kakeru.map(line).join('')}`, 40);
  add('天气[tian1 qi4;n]', '<p>天气 (tiān qì)</p><p>∙ weather</p>', 40);
  await store.importWordSheet([{ language: 'ja', word: '取る', reading: 'とる', status: 'known' }, { language: 'ja', word: '猫', reading: 'ねこ', status: 'learning', tracked: true }]);
  const before = structuredClone([...mock.notes]);

  const r = await service.connectCards();
  assert.deepEqual([r.cards, r.linked, r.words, r.listsAll, r.other], [5, 3, 2, 1, 1]);
  let s = await store.getStates([TORU, NEKO, KAKERU]);
  assert.deepEqual([s[TORU].status, s[TORU].covered], ['known', 2], 'a known word stays known');
  assert.deepEqual([s[TORU].senses[toru[0].id].status, s[TORU].senses[toru[4].id].status], ['known', 'in_flashcards']);
  assert.equal(s[NEKO].status, 'covered');
  assert.equal(s[KAKERU].status, 'new');

  mock.setInterval(cat, 21);
  await service.syncFromAnki();
  assert.equal((await store.getState(NEKO)).status, 'known', 'a tracked word becomes known with its card');
  assert.equal(mock.count('cardsInfo'), 0, 'no slow reading of every card');

  const once = (await store.exportAll()).cards;
  await service.connectCards();
  assert.deepEqual((await store.exportAll()).cards, once, 'connecting again changes nothing');
  assert.equal((await service.connectCards({ countAll: true })).linked, 4);
  assert.equal((await store.getState(KAKERU)).status, 'known');
  await service.connectCards();
  assert.equal((await store.getState(KAKERU)).status, 'new', 'and it can be taken back');

  // The same meaning asks first; "+" and word sound never touch a linked card.
  assert.ok((await service.createCard(draft(toru[0]))).duplicate);
  assert.equal((await service.addDefinition({ wordKey: TORU, cardId: `linked:${first}`, sense: toru[1] })).noCard, true);
  assert.equal(await service.addWordAudio(`linked:${first}`, { base64: 'QUJD', ext: 'mp3' }), false);
  assert.deepEqual([...mock.notes], before);

  // One deleted card goes back; all of them missing changes nothing.
  mock.deleteNote(cat);
  await service.syncFromAnki();
  assert.notEqual((await store.getState(NEKO)).status, 'known');
  mock.models.delete('Other App Japanese');
  assert.equal((await service.connectCards()).cards, 0);
  assert.equal((await store.getState(TORU)).covered, 2);
});

test('linked cards stored under an older name are taken over, with the same statuses', async (t) => {
  const { mock, service, store } = await setup(t);
  const noteId = 1600000000000;
  mock.models.set('Other App Japanese', { modelName: 'Other App Japanese', inOrderFields: APP_FIELDS });
  mock.cards.set(5, { interval: 30, noteId });
  mock.notes.set(noteId, { modelName: 'Other App Japanese', deckName: 'M', tags: [], cards: [5],
    fields: { ...Object.fromEntries(APP_FIELDS.map((f) => [f, ''])), 'Target Word': '取[と;h]る', Definitions: `<p>取る (とる)</p><p>∙ ${toru[0].gloss[0]}</p>` } });
  await service.connectCards();
  const before = await store.getState(TORU);
  assert.equal(before.senses[toru[0].id].status, 'known');
  const data = JSON.parse(JSON.stringify(await store.exportAll()).replaceAll(`linked:${noteId}`, `older:${noteId}`).replaceAll('"from":"linked"', '"from":"older"'));
  await store.restoreAll(data, { mode: 'replace' });
  assert.deepEqual((await store.getCards()).map((c) => [c.id, c.from]), [[`older:${noteId}`, 'older']]);

  await service.syncFromAnki();
  await assert.rejects(service.editCard({ cardId: `older:${noteId}`, edit: { notes: 'x' } }), /made by another app/);
  assert.deepEqual(await store.ownCards(TORU), {});
  await service.connectCards();
  assert.deepEqual((await store.getCards()).map((c) => [c.id, c.from]), [[`linked:${noteId}`, 'linked']]);
  const after = await store.getState(TORU);
  assert.deepEqual([after.status, after.covered, after.senses[toru[0].id].status], [before.status, before.covered, 'known']);
});

// ---------- updating the design already in Anki ----------

const OLD = { front: '<i>{{Sentence}}</i>\n', back: '<i>{{Word}}</i>\n<b>{{Definition}}</b>', css: '.card { color: red; }\n.old { top: 0; }' };
const CURRENT = { front: MODEL.cardTemplates[0].Front, back: MODEL.cardTemplates[0].Back, css: MODEL.css };
const DESIGN_CALLS = ['modelTemplates', 'modelStyling', 'updateModelTemplates', 'updateModelStyling'];
const designCalls = (mock) => mock.calls.filter((c) => DESIGN_CALLS.includes(c)).length;
const designWrites = (mock) => mock.count('updateModelTemplates') + mock.count('updateModelStyling');

async function withDesign(t, { front, back, css }, { fields = MODEL_FIELDS, name = 'Sentence' } = {}) {
  const s = await setup(t);
  const model = (modelName) => ({ modelName, inOrderFields: [...fields], css, isCloze: false, cardTemplates: [{ Name: name, Front: front, Back: back }] });
  for (const n of [MODEL_NAME, 'Other App Japanese']) s.mock.models.set(n, model(n));
  const client = (previousDesigns = [OLD]) => createAnkiClient({ url: s.mock.url, timeoutMs: 2000, previousDesigns });
  const design = () => {
    const m = s.mock.models.get(MODEL_NAME);
    return { front: m.cardTemplates[0].Front, back: m.cardTemplates[0].Back, css: m.css };
  };
  return { ...s, client, design };
}

test('design: an old one is updated once, fields first; notes and other note types stay', async (t) => {
  const crlf = Object.fromEntries(Object.entries(OLD).map(([k, v]) => [k, ` ${v.replace(/\n/g, '\r\n')}\r\n`]));
  const { mock, client, design } = await withDesign(t, crlf, { fields: MODEL_FIELDS.slice(0, 5) });
  const anki = client();
  mock.decks.push('Mine');
  await anki.invoke('addNote', { note: { deckName: 'Mine', modelName: MODEL_NAME, tags: [], fields: { Sentence: 'before', Definition: 'mine' } } });
  const [notes, other] = [structuredClone([...mock.notes]), structuredClone(mock.models.get('Other App Japanese'))];
  await anki.addNote(draft(toru[0], { id: 'a' }));
  assert.equal(anki.designState, 'updated');
  assert.deepEqual(design(), CURRENT);
  assert.deepEqual(mock.models.get(MODEL_NAME).inOrderFields, MODEL_FIELDS);
  assert.ok(mock.calls.lastIndexOf('modelFieldAdd') < mock.calls.indexOf('updateModelTemplates'));
  assert.deepEqual([...mock.notes].slice(0, 1), notes);
  assert.deepEqual(mock.models.get('Other App Japanese'), other);
  const before = designCalls(mock);
  await anki.addNote(draft(toru[1], { id: 'b' }));
  await anki.refreshDesign();
  assert.equal(designCalls(mock), before, 'checked once');
  const again = client();
  await again.ensureModel();
  assert.equal(again.designState, 'current');
  assert.equal(designWrites(mock), 2, 'nothing written twice');
});

test('design: every version we shipped is recognised', async (t) => {
  assert.ok(PREVIOUS_DESIGNS.length);
  for (const old of PREVIOUS_DESIGNS) {
    const { client, design } = await withDesign(t, old);
    const anki = client(PREVIOUS_DESIGNS);
    await anki.ensureModel();
    assert.notEqual(anki.designState, 'custom');
    assert.deepEqual(Object.values(design()).map((s) => s.trim()), Object.values(CURRENT).map((s) => s.trim()));
  }
});

for (const [what, change, options] of [
  ['front', { front: `${OLD.front}<hr>` }], ['back', { back: `${OLD.back}<hr>` }], ['styling', { css: `${OLD.css} b { top: 1px; }` }],
  ['styling with current sides', { front: CURRENT.front, back: CURRENT.back, css: 'mine' }],
  ['template name', {}, { name: 'Card 1' }],
]) {
  test(`design: changed by hand (${what}) is left alone, and cards are still made`, async (t) => {
    const start = { ...OLD, ...change };
    const { mock, client, design } = await withDesign(t, start, options);
    const anki = client();
    assert.ok(await anki.addNote(draft()));
    assert.equal(anki.designState, 'custom');
    assert.equal(designWrites(mock), 0);
    assert.deepEqual(design(), start);
  });
}

test('design: a second card template is left alone', async (t) => {
  const { mock, client } = await withDesign(t, OLD);
  mock.models.get(MODEL_NAME).cardTemplates.push({ Name: 'Mine', Front: '{{Word}}', Back: '{{Reading}}' });
  const anki = client();
  await anki.ensureModel();
  assert.deepEqual([anki.designState, designWrites(mock)], ['custom', 0]);
});

for (const action of DESIGN_CALLS) {
  for (const type of ['error', 'drop-after']) {
    test(`design: ${action} failing (${type}) does not stop the card; the next one finishes it`, async (t) => {
      const { mock, client, design } = await withDesign(t, OLD);
      const anki = client();
      mock.fail(action, type);
      assert.ok(await anki.addNote(draft(toru[0], { id: 'a' })));
      assert.equal(anki.designState, null);
      await anki.addNote(draft(toru[1], { id: 'b' }));
      assert.ok(anki.designState);
      assert.deepEqual(design(), CURRENT);
      assert.equal(mock.notes.size, 2);
    });
  }
}

test('design: the regular sync updates it too, but never creates the note type', async (t) => {
  const { mock, client, design, store } = await withDesign(t, OLD);
  const sync = (anki) => createCardService({ store, anki }).syncFromAnki();
  const anki = client();
  mock.offline = true;
  await sync(anki);
  assert.equal(anki.designState, null);
  mock.offline = false;
  await sync(anki);
  assert.equal(anki.designState, 'updated');
  assert.deepEqual(design(), CURRENT);
  mock.models.delete(MODEL_NAME);
  const fresh = client();
  await sync(fresh);
  assert.equal(fresh.designState, null);
  assert.equal(mock.count('createModel'), 0);
});
