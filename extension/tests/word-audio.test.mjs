import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { audioUrl, createWordAudio } from '../src/background/word-audio.js';
import { createWordStore } from '../src/background/word-store.js';
import { createMemoryAdapter } from '../src/background/store-adapter.js';
import { createAnkiClient } from '../src/background/anki.js';
import { createCardService } from '../src/background/card-service.js';
import { startMockAnki } from './fixtures/mock-anki.mjs';
import { toru, getSenses, TORU } from './fixtures/senses.mjs';

const MP3 = Buffer.from([0x49, 0x44, 0x33, 4, 0, 1, 2, 3]);
const reply = (body, status = 200) => async () => new Response(status === 204 ? null : body, { status });

test('asks for the word by spelling and reading, and kana words by kana alone', () => {
  const q = (w) => Object.fromEntries(new URL(audioUrl(w)).searchParams);
  assert.deepEqual(q({ term: '橋', reading: 'はし' }), { kanji: '橋', kana: 'はし' });
  assert.deepEqual(q({ term: 'テレビ', reading: 'テレビ' }), { kana: 'テレビ' });
});

test('downloads once, and tells no recording from a failed connection', async () => {
  let calls = 0;
  const audio = createWordAudio({ fetch: async () => { calls++; return new Response(MP3); } });
  const word = { term: '橋', reading: 'はし' };
  assert.equal(audio.ready(word), undefined);
  assert.equal((await audio.get(word)).base64, MP3.toString('base64'));
  await audio.get(word);
  assert.equal(calls, 1);
  assert.equal(audio.ready(word).ext, 'mp3');

  const missing = createHash('sha256').update(MP3).digest('hex');
  assert.equal(await createWordAudio({ fetch: reply(MP3), missing }).get(word), null);
  assert.equal(await createWordAudio({ fetch: reply('<html>') }).get(word), null);
  let online = false;
  const flaky = createWordAudio({ fetch: async () => { if (!online) throw new TypeError('offline'); return new Response(MP3); } });
  await assert.rejects(flaky.get(word));
  online = true;
  assert.ok(await flaky.get(word), 'asks again after a failure');
});

test('a recording that comes late goes on the note, or waits with the card', async (t) => {
  const mock = await startMockAnki();
  t.after(() => mock.close());
  const store = createWordStore({ adapter: createMemoryAdapter(), getSenses });
  const service = createCardService({ store, anki: createAnkiClient({ url: mock.url, timeoutMs: 2000 }), getSettings: async () => ({ anki: {} }) });
  const draft = (sense) => ({ term: '取る', reading: 'とる', wordKey: TORU, sentence: '塩を取る', senses: [sense], dict: 'jitendex' });
  const clip = { base64: 'QUJD', mime: 'audio/mpeg', ext: 'mp3' };

  const first = await service.createCard(draft(toru[0]));
  assert.equal(await service.addWordAudio(first.cardId, clip), true);
  const note = mock.notes.get(first.noteId);
  assert.match(note.fields.WordAudio, /^\[sound:miner-.*-word\.mp3\]$/);
  note.fields.WordAudio = '[sound:mine.mp3]';
  assert.equal(await service.addWordAudio(first.cardId, clip), false, 'a field filled by hand is left alone');
  assert.equal(note.fields.WordAudio, '[sound:mine.mp3]');

  mock.offline = true;
  const second = await service.createCard(draft(toru[1]));
  assert.equal(second.queued, true);
  await service.addWordAudio(second.cardId, clip);
  mock.offline = false;
  await service.flushQueue();
  assert.equal([...mock.notes.values()].filter((n) => /-word\.mp3/.test(n.fields.WordAudio)).length, 1);
});
