import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { service, skip } from './dictionary-packs.mjs';
import { yomitanZip, SAMPLE_INDEX, SAMPLE_ROWS } from './fixtures/yomitan.mjs';
import { importYomitan, dictionaryId, splitNumbered, dropHeadword, headwords, openZip } from '../src/core/import-yomitan.js';

const root = fileURLToPath(new URL('../dictionaries/', import.meta.url));
const run = async (parts, options = {}) => {
  const files = new Map();
  const manifest = await importYomitan(await yomitanZip(parts), { put: async (p, b) => { files.set(p, b); }, ...options });
  return { manifest, files };
};
/** Look-ups with the built-in packs plus one imported dictionary. */
async function use({ manifest, files }) {
  service.setReader(async (path) => (path.startsWith(`${manifest.id}/`)
    ? path.endsWith('manifest.json') ? JSON.stringify(manifest) : files.get(path.slice(manifest.id.length + 1))
    : fs.readFile(root + path)));
  await service.setDictionaryOptions({ order: ['jitendex', manifest.id], imported: [manifest.id], enabled: {} });
}
const from = (match, id) => match.entries.find((e) => e.dict === id);

test('imported definitions join the word the built-in dictionaries found', { skip }, async () => {
  const pack = await run({});
  const { id } = pack.manifest;
  assert.match(id, /^user-[0-9a-f]{12}$/);
  assert.equal(pack.manifest.monolingual, true);
  const plain = await service.lookup('取ったものは');
  await use(pack);
  const [first] = await service.lookup('取ったものは');
  assert.equal(first.term, '取る');
  // No conjugation rules in the file, so 取った was matched through Jitendex.
  const mine = from(first, id);
  assert.deepEqual(mine.senses.map((s) => s.gloss[0]), ['手に持つ。', '自分のものにする。\n例の文。']);
  assert.deepEqual(mine.senses[0].notes, []); // the heading line is left out
  assert.match(mine.senses[0].id, new RegExp(`^${id}:\\d+:[0-9a-f]{10}$`));
  assert.deepEqual(from(first, 'jitendex').senses, plain[0].entries[0].senses);
  // Found without a reading in the file, and through kana.
  assert.equal(from((await service.lookup('新聞を'))[0], id).reading, 'しんぶん');
  assert.equal((await service.lookup('とった'))[0].term, '取る');
  // Structured content: furigana and pictures dropped, blocks on their own lines.
  assert.equal(from((await service.lookup('図書館'))[0], id).senses[0].gloss[0], '本を集めた所。\n静かに読む。');
});

test('an added dictionary put first changes neither the counted senses nor the split', { skip }, async () => {
  const pack = await run({});
  const { id } = pack.manifest;
  const text = '新聞を取るのが好きだ。';
  await service.setDictionaryOptions({ imported: [] });
  const tokens = await service.tokenize([text]);
  await use(pack);
  // sw.js passes the tracked dictionary first, whatever the user's order is; the popup sorts for display (groupMatches).
  const [first] = await service.lookup('取った');
  assert.deepEqual(first.entries.map((e) => e.dict), ['jitendex', id]);
  assert.equal((await service.sensesForWord('取る', 'とる')).length, 18);
  assert.equal((await service.sensesForWord('取る', 'とる', id)).length, 2);
  assert.deepEqual(await service.tokenize([text]), tokens);
  await service.setDictionaryOptions({ imported: [], enabled: {} });
});

test('words only the imported dictionary has come last and never change the split or the totals', { skip }, async () => {
  const pack = await run({});
  const { id } = pack.manifest;
  const text = '新聞を取るのが好きだ。';
  await service.setDictionaryOptions({ imported: [] });
  const tokens = await service.tokenize([text]);
  const senses = await service.sensesForWord('取る', 'とる', 'jitendex');
  await use(pack);
  assert.deepEqual(await service.tokenize([text]), tokens);
  assert.deepEqual(await service.sensesForWord('取る', 'とる', 'jitendex'), senses);
  const matches = await service.lookup('新聞を取る');
  assert.equal(matches[0].term, '新聞');
  assert.equal(matches.at(-1).term, '新聞を取る');
  assert.ok((await service.lookup('ぴよぴよ丸')).some((m) => m.term === 'ぴよぴよ丸' && from(m, id)));
  await service.setDictionaryOptions({ enabled: { [id]: false } });
  assert.deepEqual(await service.lookup('ぴよぴよ丸').then((l) => l.filter((m) => m.entries.some((e) => e.dict === id))), []);
  await service.setDictionaryOptions({ imported: [], enabled: {} });
  assert.deepEqual((await service.listDictionaries()).map((d) => d.id), ['jitendex']);
});

test('a newer version keeps its id and the ids of unchanged definitions', async () => {
  assert.equal(dictionaryId('Words [2026-01-01]'), dictionaryId('Words [2026-12-01]'));
  assert.notEqual(dictionaryId('大辞泉'), dictionaryId('大辞林'));
  const bodies = async (rows) => {
    const { files } = await run({ rows });
    return new Response(new Blob([files.get('b/0.gz')]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
  };
  const a = await bodies([['犬', 'いぬ', '', '', 0, ['動物。'], 1, '']]);
  const b = await bodies([['猫', 'ねこ', '', '', 0, ['動物。'], 1, ''], ['犬', 'いぬ', '', '', 0, ['動物。'], 9, ''], ['犬', 'いぬ', '', '', 0, ['スパイ。'], 9, '']]);
  const [seq] = Object.keys(a);
  assert.equal(b[seq].s[0][0], a[seq].s[0][0]);
  assert.equal(b[seq].s.length, 2);
});

test('format 1, parts of speech and conjugation rules', async () => {
  const { manifest, files } = await run({ index: { title: 'Old', format: 1, revision: '1' }, rows: [['食べる', 'たべる', 'v1 P', 'v1d', 5, 'to eat', 'to live on']], tags: [['v1', 'partOfSpeech', 0, 'ichidan', 0], ['P', 'popular', 0, 'popular', 0]] });
  assert.equal(manifest.language, 'en');
  const body = await new Response(new Blob([files.get('b/0.gz')]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
  assert.deepEqual(Object.values(body)[0].s[0].slice(1, 4), [['v1'], ['to eat', 'to live on'], ['P']]);
});

test('numbered definitions', () => {
  assert.equal(splitNumbered('見出し\n①一\n続き\n②二').length, 2);
  assert.equal(splitNumbered('①だけ').length, 1);
  assert.equal(splitNumbered('文中の①と②').length, 1);
});

test('plain numbers, groups that start again at 1, and dates', () => {
  const parts = splitNumbered('［一］〘名〙\n1 あ\n2 い\n［二］〘副〙\n1 う\n2 え');
  assert.deepEqual(parts.map((p) => [p.text, p.note]), [['あ', '［一］〘名〙'], ['い', ''], ['［二］〘副〙 う', ''], ['え', '']]);
  assert.equal(splitNumbered('(1)一つ\n(2)二つ').length, 2);
  assert.equal(splitNumbered('2018年に始まる。\n2019年に終わる。').length, 1);
});

test('the heading line and combined headwords', () => {
  assert.equal(dropHeadword('と・る【取る┊執る】\n手に持つ。', '取る', 'とる'), '手に持つ。');
  assert.equal(dropHeadword('きれい\n', 'きれい', 'きれい'), '');
  assert.equal(dropHeadword('to take\nto hold', '取る', 'とる'), 'to take\nto hold');
  assert.deepEqual(headwords('リスケ【りすけ】,リスケジュール', ''), [{ term: 'リスケ', reading: 'りすけ' }, { term: 'リスケジュール', reading: 'リスケジュール' }]);
});

test('a list of links stays out of the note of a numbered entry', async () => {
  const link = (t) => ({ tag: 'span', data: { href: '1' }, content: t });
  const gloss = [{ type: 'structured-content', content: [{ tag: 'div', content: ['気が合う', '気がある', '気がいい'].map(link) }, { tag: 'div', content: '1 心。' }, { tag: 'div', content: ['2 息', { tag: 'span', data: { wari: '' }, content: 'いき' }, '。'] }] }];
  const { files } = await run({ rows: [['気', 'き', '', '', 0, gloss, 1, '']] });
  const body = await new Response(new Blob([files.get('b/0.gz')]).stream().pipeThrough(new DecompressionStream('gzip'))).json();
  const senses = Object.values(body)[0].s;
  assert.deepEqual(senses.map((x) => x[2]), [['心。'], ['息。']]);
  assert.ok(!JSON.stringify(senses).includes('気が合う'));
});

test('a zip64 file, as made for more than 65,535 files, can be read', async () => {
  const plain = new Uint8Array(await (await yomitanZip()).arrayBuffer());
  const view = new DataView(plain.buffer);
  const end = plain.length - 22;
  const count = view.getUint16(end + 10, true), size = view.getUint32(end + 12, true), start = view.getUint32(end + 16, true);
  const tail = new DataView(new ArrayBuffer(56 + 20 + 22));
  tail.setUint32(0, 0x06064b50, true);
  tail.setBigUint64(4, 44n, true);
  tail.setBigUint64(32, BigInt(count), true);
  tail.setBigUint64(40, BigInt(size), true);
  tail.setBigUint64(48, BigInt(start), true);
  tail.setUint32(56, 0x07064b50, true);
  tail.setBigUint64(64, BigInt(end), true);
  tail.setUint32(76, 0x06054b50, true);
  tail.setUint16(86, 0xffff, true);
  tail.setUint32(88, 0xffffffff, true);
  tail.setUint32(92, 0xffffffff, true);
  const files = await openZip(new Blob([plain.subarray(0, end), tail.buffer]));
  assert.equal(files.size, count);
  assert.match(await files.get('index.json').text(), /ひよこ/);
});

test('files that can’t be used say why', async () => {
  const no = (parts, pattern, options) => assert.rejects(run(parts, options), pattern);
  await assert.rejects(importYomitan(new Blob(['hello']), { put: async () => {} }), /not a \.zip/);
  await no({ index: null }, /not a Yomitan dictionary/);
  await no({ rows: null, extra: { 'term_meta_bank_1.json': '[]' } }, /frequency list, not a dictionary/);
  await no({ rows: null, extra: { 'kanji_bank_1.json': '[]' } }, /single kanji/);
  await no({ index: { ...SAMPLE_INDEX, sourceLanguage: 'zh' } }, /not for Japanese/);
  await no({ rows: [['新闻', 'xīnwén', '', '', 0, ['news'], 1, '']] }, /doesn’t look like/);
  await no({ rows: null, extra: { 'term_bank_1.json': '[["犬"' } }, /term_bank_1\.json is damaged/);
  await no({}, /already built in/, { builtIn: [SAMPLE_INDEX.title] });
  assert.ok(SAMPLE_ROWS.length);
});
