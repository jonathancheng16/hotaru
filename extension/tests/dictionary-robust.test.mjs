// An added dictionary with a broken file must not take the popup down: Jitendex still answers.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { service, skip } from './dictionary-packs.mjs';
import { yomitanZip } from './fixtures/yomitan.mjs';
import { importYomitan } from '../src/core/import-yomitan.js';

const root = fileURLToPath(new URL('../dictionaries/', import.meta.url));
async function pack() {
  const files = new Map();
  const manifest = await importYomitan(await yomitanZip({}), { put: async (p, b) => { files.set(p, b); } });
  return { manifest, files };
}
async function use({ manifest, files }) {
  service.setReader(async (path) => {
    if (!path.startsWith(`${manifest.id}/`)) return fs.readFile(root + path);
    if (path.endsWith('manifest.json')) return JSON.stringify(manifest);
    const file = files.get(path.slice(manifest.id.length + 1));
    if (!file) throw new Error(`Dictionary file missing: ${path}`);
    return file;
  });
  await service.setDictionaryOptions({ order: ['jitendex', manifest.id], imported: [manifest.id], enabled: {} });
}
const gzip = async (text) => new Uint8Array(await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer());
const bodies = (files) => [...files.keys()].filter((p) => p.startsWith('b/'));

let plain;
test('Jitendex alone', { skip }, async () => {
  await service.setDictionaryOptions({ imported: [], enabled: {} });
  plain = await service.lookup('取ったものは');
  assert.equal(plain[0].term, '取る');
});

for (const [what, breakIt] of [
  ['a damaged file', async (files) => { for (const p of bodies(files)) files.set(p, new Uint8Array([1, 2, 3, 4])); }],
  ['a missing file', async (files) => { for (const p of bodies(files)) files.delete(p); }],
  ['a file without the entry', async (files) => { for (const p of bodies(files)) files.set(p, await gzip('{}')); }],
  ['an entry that can’t be read', async (files) => {
    for (const p of bodies(files)) {
      const text = await new Response(new Blob([files.get(p)]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
      files.set(p, await gzip(JSON.stringify(Object.fromEntries(Object.keys(JSON.parse(text)).map((seq) => [seq, 7])))));
    }
  }],
]) {
  test(`${what} in an added dictionary leaves Jitendex's results whole`, { skip }, async () => {
    const p = await pack();
    await breakIt(p.files);
    await use(p);
    const found = await service.lookup('取ったものは');
    assert.equal(found[0].term, '取る');
    assert.deepEqual(found[0].entries.map((e) => e.dict), ['jitendex']);
    assert.deepEqual(found[0].entries[0].senses, plain[0].entries[0].senses);
    // A word only the broken dictionary has is left out, not shown empty.
    assert.ok(!(await service.lookup('ぴよぴよ丸')).some((w) => w.term === 'ぴよぴよ丸'));
    await service.setDictionaryOptions({ imported: [], enabled: {} });
  });
}
