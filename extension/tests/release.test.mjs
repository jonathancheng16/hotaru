/** This copy is the global release: only freely licensed dictionaries may ship with it. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('..', import.meta.url));
// In pieces, so that this file does not find itself.
const NAMES = new RegExp([['san', 'koku'], ['san', 'seido'], ['三', '省堂']].map((p) => p.join('')).join('|'), 'i');

test('no trace of the commercial dictionary the personal version uses', () => {
  const found = [];
  const walk = (dir) => {
    for (const name of readdirSync(join(root, dir))) {
      const path = `${dir}/${name}`;
      if (NAMES.test(name)) found.push(path);
      if (statSync(join(root, path)).isDirectory()) walk(path);
      else if (/\.(m?js|json|md|html|css|txt)$/.test(name) && NAMES.test(readFileSync(join(root, path), 'utf8'))) found.push(path);
    }
  };
  for (const dir of ['src', 'tools', 'dictionaries', 'tests']) if (existsSync(join(root, dir))) walk(dir);
  assert.deepEqual(found, []);
});

test('the built-in dictionary names its sources and carries the UniDic license', { skip: !existsSync(join(root, 'dictionaries/jitendex/manifest.json')) }, () => {
  assert.deepEqual(readdirSync(join(root, 'dictionaries')).filter((n) => !n.startsWith('.')).sort(), ['frequency', 'jitendex']);
  const { attribution } = JSON.parse(readFileSync(join(root, 'dictionaries/jitendex/manifest.json'), 'utf8'));
  for (const source of [/CC BY-SA 4\.0/, /JMdict/, /Tatoeba/, /UniDic/, /Jiten /]) assert.match(attribution, source);
  assert.match(readFileSync(join(root, 'dictionaries/jitendex/LICENSE-UniDic.txt'), 'utf8'), /UniDic Consortium/);
});
