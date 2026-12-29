/** Another Anki profile, cards Anki refuses, recordings switched off, and small fixes around them. */
import test from 'node:test';
import assert from 'node:assert/strict';
import { createWordStore } from '../src/background/word-store.js';
import { createMemoryAdapter, createIdbAdapter, SCHEMA } from '../src/background/store-adapter.js';
import { createAnkiClient, buildFields, buildValues } from '../src/background/anki.js';
import { createCardService, NONE_FOUND, MAX_REFUSALS } from '../src/background/card-service.js';
import { createWordAudio } from '../src/background/word-audio.js';
import { describeResult } from '../src/content/cards.js';
import { sourceUrl } from '../src/content/session.js';
import { startMockAnki } from './fixtures/mock-anki.mjs';
import { toru, getSenses, TORU } from './fixtures/senses.mjs';

async function setup(t, settings = { anki: {} }) {
  const mock = await startMockAnki();
  t.after(() => mock.close());
  const store = createWordStore({ adapter: createMemoryAdapter(), getSenses });
  const anki = createAnkiClient({ url: mock.url, timeoutMs: 2000 });
  let n = 0;
  const service = createCardService({ store, anki, getSettings: async () => settings, newId: () => `id-${++n}-abc` });
  return { mock, store, anki, service };
}
const draft = (sense = toru[0], extra = {}) => ({
  term: '取る', reading: 'とる', wordKey: TORU, sentence: '塩を取ってください', sentenceStart: 2, sentenceEnd: 4, senses: [sense], dict: 'jitendex', ...extra,
});
/** Swap the whole collection for an empty one, as when another profile is opened. Returns how to swap back. */
function otherProfile(mock) {
  const saved = { notes: mock.notes, cards: mock.cards, models: mock.models, decks: mock.decks };
  Object.assign(mock, { notes: new Map(), cards: new Map(), models: new Map(), decks: ['Default'] });
  return () => Object.assign(mock, saved);
}

for (const count of [1, 3]) {
  test(`another profile is open: ${count} cards stay, and the status says so`, async (t) => {
    const { mock, store, service } = await setup(t);
    for (let i = 0; i < count; i++) await service.createCard(draft(toru[i]));
    const back = otherProfile(mock);
    const r = await service.syncFromAnki();
    assert.deepEqual([r.noneFound, r.needsConfirm, r.removed], [true, count, 0]);
    assert.equal((await store.getState(TORU)).covered, count);
    assert.ok((await service.createCard(draft())).duplicate, 'mining the word again does not mark the card deleted');
    assert.equal((await store.getCards())[0].state, 'sent');
    back();
    const again = await service.syncFromAnki();
    assert.deepEqual([again.noneFound, again.needsConfirm], [false, 0]);
  });
}

test('cards recorded as deleted come back when their notes do', async (t) => {
  const { mock, store, service } = await setup(t);
  const made = [];
  for (let i = 0; i < 2; i++) made.push(await service.createCard(draft(toru[i])));
  mock.setInterval(made[0].noteId, 30);
  const back = otherProfile(mock);
  await service.syncFromAnki({ applyDeletions: true }); // what the old check did
  assert.equal((await store.getState(TORU)).covered, 0);
  back();
  const r = await service.syncFromAnki();
  assert.equal(r.restored, 2);
  const state = await store.getState(TORU);
  assert.deepEqual([state.covered, state.senses[toru[0].id].status], [2, 'known']);
  assert.ok((await store.getCards()).every((c) => c.state === 'sent'));
});

test('a change made with another profile open is kept and sent later', async (t) => {
  const { mock, service } = await setup(t);
  const { cardId, noteId } = await service.createCard(draft());
  const back = otherProfile(mock);
  const r = await service.editCard({ cardId, edit: { notes: 'mine' } });
  assert.deepEqual([r.ok, r.queued, r.error], [true, true, NONE_FOUND]);
  await assert.rejects(service.forEdit({ cardId }), /right profile/);
  back();
  await service.flushQueue({ auto: true });
  assert.equal(mock.notes.get(noteId).fields.Notes, 'mine');
  assert.deepEqual(await service.queue(), []);
});

test('a card Anki refuses says why, stops being retried, and goes once it is fixed', async (t) => {
  const settings = { anki: { model: 'Gone' } };
  const { mock, service } = await setup(t, settings);
  const r = await service.createCard(draft());
  assert.deepEqual([r.queued, r.refused, r.offline], [true, true, false]);
  assert.match(r.error, /model was not found/);
  assert.match(describeResult(r).text, /model was not found.*Send now/);
  for (let i = 0; i < 5; i++) await service.flushQueue({ auto: true });
  assert.equal((await service.queue())[0].attempts, MAX_REFUSALS);
  assert.equal(await service.retryable(), false);
  settings.anki.model = '';
  assert.equal((await service.flushQueue()).sent, 1);
  assert.equal(mock.notes.size, 1);
});

test('Anki closed is retried for ever', async (t) => {
  const { mock, service } = await setup(t);
  mock.offline = true;
  const r = await service.createCard(draft());
  assert.deepEqual([r.offline, r.refused, r.denied], [true, false, false]);
  for (let i = 0; i < 5; i++) await service.flushQueue({ auto: true });
  assert.equal(await service.retryable(), true);
  assert.match(describeResult(r).text, /when Anki is open/);
});

test('not allowed yet: Anki is asked once, and the card is sent on Yes', async (t) => {
  const { mock, service } = await setup(t);
  mock.denied = true;
  const r = await service.createCard(draft());
  assert.deepEqual([r.queued, r.denied, r.refused], [true, true, false]);
  assert.match(describeResult(r).text, /not allowed/);
  for (let i = 0; i < 100 && (await service.queue()).length; i++) await new Promise((done) => setTimeout(done, 20));
  assert.equal(mock.permissionAsked, 1);
  assert.equal(mock.notes.size, 1);
});

test('an API key and a busy collection are told apart', async () => {
  const answering = (error) => createAnkiClient({ fetch: async () => new Response(JSON.stringify({ result: null, error })) });
  await assert.rejects(answering('valid api key must be provided').decks(), (e) => e.needsKey && !e.offline && /API key/.test(e.message));
  await assert.rejects(answering('collection is not available').decks(), (e) => e.offline);
});

test('confirming a guess removes the line on a Basic card too', async (t) => {
  const { mock, service } = await setup(t, { anki: { model: 'Basic', fieldMap: { Front: 'sentence', Back: 'back' } } });
  mock.models.set('Basic', { modelName: 'Basic', inOrderFields: ['Front', 'Back'] });
  const audio = { base64: 'QUJD', mime: 'audio/mpeg', ext: 'mp3' };
  const { cardId, noteId } = await service.createCard(draft(toru[0], { guessed: true, audio }));
  assert.match(mock.notes.get(noteId).fields.Back, /Guessed definition/);
  await service.confirmGuess(cardId, toru[1].id);
  const { Back } = mock.notes.get(noteId).fields;
  assert.doesNotMatch(Back, /Guessed/);
  assert.match(Back, /meaning 2.*\[sound:miner-id-1-abc-sentence\.mp3\]/s);
});

test('confirming a guess on a deleted card leaves nothing waiting', async (t) => {
  const { mock, service, store } = await setup(t);
  const { cardId, noteId } = await service.createCard(draft(toru[0], { guessed: true }));
  mock.deleteNote(noteId);
  await service.syncFromAnki({ applyDeletions: true });
  await store.confirmGuess(cardId, toru[0].id);
  assert.deepEqual(await service.queue(), []);
});

test('no word is sent for a recording while recordings are off', async () => {
  let calls = 0;
  let on = false;
  const audio = createWordAudio({ fetch: async () => { calls++; return new Response('x'); }, allowed: async () => on });
  assert.equal(await audio.get({ term: '橋', reading: 'はし' }), null);
  assert.equal(calls, 0);
  on = true;
  await audio.get({ term: '橋', reading: 'はし' });
  assert.equal(calls, 1);
});

test('layout stays in a template, anything that could run does not', () => {
  const template = '<div class="a" style="color: red">{word}<br/><!-- x --><a href="https://jisho.org/search/{word}">j</a></div>';
  const out = buildFields({ term: '取る' }, { A: template }, ['A'], {}).A;
  assert.equal(out, template.replaceAll('{word}', buildValues({ term: '取る' }).word));
  for (const bad of ['<img src=x onerror=alert(1)>', '<script>x</script>', '<a href="javascript:x">', '<div onclick="x">',
    '<iframe src="https://x">', '<div style="background:url(https://x)">', '<!--><img src=x onerror=y>']) {
    const made = buildFields({ term: 'a' }, { A: `{word}${bad}` }, ['A'], {}).A.replace('<!--', '');
    assert.doesNotMatch(made, /<(?!\/)/, bad);
  }
});

test('the address on a card keeps only what says which page or video it is', () => {
  assert.equal(sourceUrl('https://example.jp/a/b?session=1&q=x#frag'), 'https://example.jp/a/b');
  assert.equal(sourceUrl('https://www.pixiv.net/novel/show.php?id=123&utm_source=x'), 'https://www.pixiv.net/novel/show.php?id=123');
  assert.equal(sourceUrl('https://example.jp/#/article/9'), 'https://example.jp/#/article/9');
  assert.equal(sourceUrl('https://example.jp/#access_token=abc'), 'https://example.jp/');
  assert.equal(sourceUrl('https://www.youtube.com/watch?v=abc&list=L&t=12s&si=z#x'), 'https://www.youtube.com/watch?v=abc&t=12s');
  assert.equal(sourceUrl('https://youtu.be/abc?si=z&t=5'), 'https://youtu.be/abc?t=5');
  assert.equal(sourceUrl('https://notyoutube.com/w?v=1&t=2'), 'https://notyoutube.com/w?v=1');
});

test('a database upgrade leaves the stores that are there alone', async () => {
  const stores = new Map(Object.keys(SCHEMA).slice(0, 3).map((n) => [n, new Set(SCHEMA[n].indexes ?? [])]));
  const handle = (set) => ({ indexNames: { contains: (i) => set.has(i) }, createIndex: (i) => set.add(i) });
  const indexedDB = { open() {
    const req = {};
    queueMicrotask(() => {
      req.result = { objectStoreNames: { contains: (n) => stores.has(n) }, transaction: () => { throw new Error('opened'); },
        createObjectStore: (n) => { assert.ok(!stores.has(n), n); stores.set(n, new Set()); return handle(stores.get(n)); } };
      req.transaction = { objectStore: (n) => handle(stores.get(n)) };
      req.onupgradeneeded();
      req.onsuccess();
    });
    return req;
  } };
  await assert.rejects(createIdbAdapter({ indexedDB }).tx(['words'], 'readonly', () => {}), /opened/);
  assert.deepEqual([...stores.keys()].sort(), Object.keys(SCHEMA).sort());
});
