/** The zip people download (tools/build-release.mjs): manifest.json at the top, only what the extension needs. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { inflateRawSync } from 'node:zlib';
import { buildRelease } from '../tools/build-release.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const LICENCE = /^licen[cs]e(\.(md|txt))?$/i;

/** name -> contents, read from the zip's table of files. */
function unzip(bytes) {
  const end = bytes.length - 22;
  assert.equal(bytes.readUInt32LE(end), 0x06054b50);
  const files = new Map();
  for (let i = 0, p = bytes.readUInt32LE(end + 16); i < bytes.readUInt16LE(end + 10); i++) {
    assert.equal(bytes.readUInt32LE(p), 0x02014b50);
    const method = bytes.readUInt16LE(p + 10), packed = bytes.readUInt32LE(p + 20), nameLength = bytes.readUInt16LE(p + 28), at = bytes.readUInt32LE(p + 42);
    const name = bytes.toString('utf8', p + 46, p + 46 + nameLength);
    assert.equal(bytes.readUInt32LE(at), 0x04034b50);
    const from = at + 30 + bytes.readUInt16LE(at + 26) + bytes.readUInt16LE(at + 28);
    const data = bytes.subarray(from, from + packed);
    assert.ok(!files.has(name), `${name} is in the zip twice`);
    files.set(name, method ? inflateRawSync(data) : data);
    p += 46 + nameLength + bytes.readUInt16LE(p + 30) + bytes.readUInt16LE(p + 32);
  }
  return files;
}

const temporary = (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'hotaru-release-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  return dir;
};
/** All files under a folder of the extension, without hidden ones. */
const under = (dir) => readdirSync(join(root, dir)).filter((n) => !n.startsWith('.')).flatMap((n) => {
  const path = `${dir}/${n}`;
  return statSync(join(root, path)).isDirectory() ? under(path) : [path];
});

test('the release zip holds the extension and nothing else', (t) => {
  const out = join(temporary(t), 'made', 'hotaru.zip');
  buildRelease(out);
  const files = unzip(readFileSync(out));
  const names = [...files.keys()];

  const licences = names.filter((n) => LICENCE.test(n));
  assert.ok(licences.length <= 1);
  if ([root, join(root, '..')].some((dir) => readdirSync(dir).some((n) => LICENCE.test(n)))) assert.equal(licences.length, 1, 'the licence is left out');
  assert.deepEqual(names.filter((n) => !LICENCE.test(n)).sort(), ['NOTICE.md', 'manifest.json', ...under('src'), ...under('dictionaries')].sort());
  assert.deepEqual(names.filter((n) => /(^|\/)(tests|tools|fixtures|test-data)\/|\.test\.mjs$/.test(n)), []);
  for (const [name, data] of files) if (!LICENCE.test(name)) assert.ok(data.equals(readFileSync(join(root, name))), `${name} changed on the way`);

  // Everything the manifest points at is there.
  const m = JSON.parse(files.get('manifest.json'));
  const wanted = [m.background.service_worker, m.action.default_popup, m.options_ui.page, ...Object.values(m.icons),
    ...m.content_scripts.flatMap((c) => [...c.js, ...(c.css ?? [])]), 'src/offscreen/offscreen.html', 'dictionaries/jitendex/LICENSE-UniDic.txt'];
  assert.deepEqual(wanted.filter((n) => !files.has(n)), []);
});

test('the licence is taken from beside or around the extension, and building twice gives the same file', (t) => {
  const dir = temporary(t);
  const base = join(dir, 'extension');
  for (const path of ['src', 'dictionaries', 'tests', 'tools']) mkdirSync(join(base, path), { recursive: true });
  for (const path of ['manifest.json', 'NOTICE.md', 'src/a.js', 'src/.hidden', 'dictionaries/b.gz', 'tests/c.test.mjs', 'tools/d.mjs', 'ARCHITECTURE.md']) {
    writeFileSync(join(base, path), path === 'manifest.json' ? '{"version":"9.9.9"}' : path);
  }
  writeFileSync(join(dir, 'LICENSE'), 'licence text');
  const made = buildRelease(undefined, base);
  assert.equal(made.out, join(dir, 'release', 'hotaru-9.9.9.zip'));
  assert.deepEqual([...unzip(readFileSync(made.out)).keys()], ['LICENSE', 'NOTICE.md', 'dictionaries/b.gz', 'manifest.json', 'src/a.js']);
  const first = readFileSync(made.out);
  assert.ok(first.equals(readFileSync(buildRelease(made.out, base).out)));
  assert.ok(existsSync(made.out));
});
