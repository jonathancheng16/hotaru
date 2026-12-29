import test from 'node:test';
import assert from 'node:assert/strict';
import { pitchHtml } from '../src/background/pitch-html.js';

const plain = (s) => s;
test('the pitch line of a reading', () => {
  assert.equal(pitchHtml({ reading: 'こころ', accents: [{ pattern: 2, kana: 'こころ' }] }, plain),
    '<span class="pitch"><span class="beat">こ</span><span class="beat high fall">こ</span><span class="beat">ろ</span><span class="fallno">2</span></span>');
});
test('at most three accents, each once; none for another reading or an unknown accent', () => {
  const accents = [0, 0, 3, 2, 1].map((pattern) => ({ pattern, kana: 'こころ' }));
  assert.deepEqual([...pitchHtml({ reading: 'こころ', accents }, plain).matchAll(/fallno">(\d)/g)].map((m) => m[1]), ['0', '3', '2']);
  assert.equal(pitchHtml({ reading: 'しん', accents }, plain), '');
  assert.equal(pitchHtml({ reading: 'しん' }, plain), '');
});
