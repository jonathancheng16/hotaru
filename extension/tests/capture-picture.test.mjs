import test from 'node:test';
import assert from 'node:assert/strict';
import { isBlank, pictureRect } from '../src/capture/picture.js';

const W = 64;
const H = 36;
const image = (at) => Uint8ClampedArray.from({ length: W * H * 4 }, (_, i) => {
  const p = i >> 2;
  return i % 4 === 3 ? 255 : at(p % W, Math.floor(p / W), i % 4);
});

test('blank pictures: flat black, flat with subtitles low down', () => {
  assert.equal(isBlank(image(() => 0)), true);
  assert.equal(isBlank(image((x, y) => (y > 28 && x > 20 && x < 44 ? 255 : 0))), true);
  assert.equal(isBlank(image(() => 16)), true);
});

test('real pictures, even dark ones, are not blank', () => {
  assert.equal(isBlank(image((x, y) => (x * 3 + y) % 256)), false);
  assert.equal(isBlank(image((x) => (x > 50 ? 14 : 2))), false);
});

test('black bars around the picture are left out', () => {
  assert.deepEqual(pictureRect({ left: 0, top: 0, width: 1000, height: 1000 }, 1600, 900), { left: 0, top: 218.75, width: 1000, height: 562.5 });
  assert.deepEqual(pictureRect({ left: 10, top: 5, width: 100, height: 50 }, 0, 0), { left: 10, top: 5, width: 100, height: 50 });
});
