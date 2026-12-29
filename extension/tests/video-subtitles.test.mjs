import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { createBridge } from '../src/subtitles/bridge.js';
import { pickTrack, remember } from '../src/subtitles/pick.js';

test('bridges on one channel only take the answers to their own questions', async () => {
  const before = [globalThis.document, globalThis.CustomEvent];
  const document = new EventTarget();
  globalThis.document = document;
  globalThis.CustomEvent ??= class extends Event { constructor(type, o) { super(type); this.detail = o.detail; } };
  // The page answers the second question first.
  const asked = [];
  document.addEventListener('c-ask', (e) => {
    const { id, op, data } = JSON.parse(e.detail);
    const answer = () => document.dispatchEvent(new CustomEvent('c-tell', { detail: JSON.stringify({ id, result: data }) }));
    if (op === 'hello') queueMicrotask(answer);
    else if (asked.push(answer) === 2) asked.reverse().forEach((a) => a());
  });
  try {
    const one = createBridge('c', 'x');
    const two = createBridge('c', 'x');
    assert.deepEqual(await Promise.all([one.call('q', 'for one'), two.call('q', 'for two')]), ['for one', 'for two']);
    one.destroy();
    two.destroy();
  } finally {
    [globalThis.document, globalThis.CustomEvent] = before;
  }
});

const human = { id: 'h', lang: 'ja', name: '日本語', auto: false };
const cc = { id: 'c', lang: 'ja', name: '日本語 [CC]', auto: false };
const auto = { id: 'a', lang: 'ja', name: '日本語 (自動生成)', auto: true };
const english = { id: 'e', lang: 'en', name: 'English', auto: false };

test('Japanese is preferred whatever was picked before', () => {
  for (const saved of ['auto', 'English', 'ja:human', 'gone']) assert.equal(pickTrack([human, auto, english], saved), human, saved);
  assert.equal(pickTrack([human, auto], 'ja:auto'), auto);
  assert.equal(pickTrack([auto], 'ja:human'), auto);
  assert.equal(pickTrack([human, cc], '日本語 [CC]'), cc, 'a name saved by an older version still counts');
  assert.equal(pickTrack([english], 'English'), null);
});

test('only language and kind are remembered; tracks without a language go by name', () => {
  assert.equal(remember(human), 'ja:human');
  assert.equal(remember(auto), 'ja:auto');
  assert.equal(remember(english), '', 'picking another language changes nothing later');
  const unnamed = { id: '0', lang: '', name: 'Track 1', auto: false };
  assert.equal(remember(unnamed), 'Track 1');
  assert.equal(pickTrack([unnamed], 'Track 1'), unnamed);
  assert.equal(pickTrack([unnamed], 'auto'), null);
});

test('Netflix page script: a subtitle file fetched as bytes is kept, other bytes are not decoded in full', async () => {
  const decoded = [];
  class Xhr { open() {} addEventListener(_type, fn) { this.done = fn; } }
  const page = vm.createContext({
    XMLHttpRequest: Xhr, location: new URL('https://www.netflix.com/watch/1'), URL, performance, Uint8Array,
    TextDecoder: class { decode(bytes) { decoded.push(bytes.byteLength); return new TextDecoder().decode(bytes); } },
    document: new EventTarget(), fetch: async () => {},
  });
  page.window = page;
  vm.runInContext(readFileSync(new URL('../src/subtitles/netflix-page.js', import.meta.url), 'utf8'), page);
  const load = (bytes) => {
    const xhr = new Xhr();
    xhr.open('GET', 'https://a.nflxvideo.net/?o=1');
    Object.assign(xhr, { responseType: 'arraybuffer', response: bytes.buffer }).done();
  };
  load(new Uint8Array(50000));
  assert.deepEqual(decoded, [1200]);
  decoded.length = 0;
  const file = new TextEncoder().encode(`<?xml version="1.0"?><tt>${'あ'.repeat(2000)}</tt>`);
  load(file);
  assert.deepEqual(decoded, [1200, file.byteLength]);
});
