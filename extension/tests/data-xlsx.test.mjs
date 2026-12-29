import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync, rmSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { writeXlsx, readXlsx, zipFiles, crc32, columnName } from '../src/core/xlsx.js';
import { buildSheets, exportFiles, toCsv } from '../src/core/export.js';
import { parseWordSheets, parseDate } from '../src/core/import-word-sheet.js';
import { createWordStore } from '../src/background/word-store.js';
import { createMemoryAdapter } from '../src/background/store-adapter.js';
import { toru, getSenses, TORU } from './fixtures/senses.mjs';
import { syntheticExport, HEADER } from './fixtures/word-sheet-synthetic.mjs';

const NASTY = ['=1+1', '+cmd|calc', '-2', '@SUM(A1)', '<b>&"\'</b>', ']]>', '_x0041_', ' padded ', '取る\n二行目',
  'ctrl\u0000\u0007char', 'lone\ud800', '𠮟る 😀'];
const sheets = () => [{ name: 'Words', header: ['Text', 'Number', 'Flag'], rows: NASTY.map((s, i) => [s, i, i % 2 === 0]) },
  { name: 'A/B: [odd]', header: ['x'], rows: [] }];

/** Unzip with the system tool and check every part with the system XML parsers. */
function checkWithSystemTools(t, bytes) {
  const dir = mkdtempSync(join(tmpdir(), 'hotaru-xlsx-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const file = join(dir, 'book.xlsx');
  writeFileSync(file, bytes);
  execFileSync('unzip', ['-tq', file]);
  execFileSync('unzip', ['-q', file, '-d', join(dir, 'x')]);
  const parts = readdirSync(join(dir, 'x'), { recursive: true }).filter((f) => /\.(xml|rels)$/.test(f));
  assert.ok(parts.length >= 6);
  execFileSync('xmllint', ['--noout', ...parts.map((p) => join(dir, 'x', p))]);
  const py = `import sys,zipfile,xml.etree.ElementTree as E
z=zipfile.ZipFile(sys.argv[1]); assert z.testzip() is None
[E.fromstring(z.read(n)) for n in z.namelist()]
print(len([1 for n in z.namelist() if n.startswith('xl/worksheets/') for _ in E.fromstring(z.read(n)).iter('{http://schemas.openxmlformats.org/spreadsheetml/2006/main}f')]))`;
  assert.equal(execFileSync('python3', ['-I', '-c', py, file]).toString().trim(), '0', 'no formulas');
  return join(dir, 'x');
}

test('written workbook is valid, keeps text as text, freezes and filters the header', async (t) => {
  const bytes = await writeXlsx(sheets());
  const dir = checkWithSystemTools(t, bytes);
  const xml = execFileSync('cat', [join(dir, 'xl/worksheets/sheet1.xml')]).toString();
  assert.match(xml, /<pane ySplit="1"[^>]*state="frozen"/);
  assert.match(xml, /<autoFilter ref="A1:C13"\/>/);
  assert.match(xml, /<col min="1" max="1" width="\d+" customWidth="1"\/>/);
  assert.doesNotMatch(xml, /<f>/);
  assert.match(xml, /t="inlineStr"><is><t xml:space="preserve">=1\+1</);
  const back = await readXlsx(bytes);
  assert.deepEqual(back.map((s) => s.name), ['Words', 'A B   odd ']);
  assert.deepEqual(back[0].rows[0], ['Text', 'Number', 'Flag']);
  assert.deepEqual(back[0].rows.slice(1).map((r) => r[0]),
    NASTY.map((s) => s.replace(/[\u0000\u0007\ud800](?![\udc00-\udfff])/g, '')));
  assert.deepEqual(back[0].rows[2].slice(1), [1, false]);
});

test('reads shared strings, rich text, gaps, and ignores furigana hints', async () => {
  const ns = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
  const bytes = await zipFiles([
    { name: 'xl/workbook.xml', data: `<x:workbook xmlns:x="m" xmlns:r="r"><x:sheets><x:sheet name="S &amp; T" sheetId="1" r:id="rId7"/></x:sheets></x:workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: '<Relationships><Relationship Id="rId7" Target="/xl/worksheets/s.xml"/></Relationships>' },
    { name: 'xl/sharedStrings.xml', data: `<sst ${ns}><si><t>漢字</t><rPh sb="0" eb="2"><t>かんじ</t></rPh></si><si><r><t>to </t></r><r><rPr/><t>take</t></r></si></sst>` },
    { name: 'xl/worksheets/s.xml', data: `<worksheet ${ns}><sheetData><row r="2"><c r="B2" t="s"><v>0</v></c><c r="D2" t="s"><v>1</v></c><c r="E2" s="1"/><c r="F2"><f>1+1</f><v>2</v></c><c t="str"><v>&#x53D6;</v></c></row></sheetData></worksheet>` },
  ]);
  const [sheet] = await readXlsx(bytes);
  assert.equal(sheet.name, 'S & T');
  assert.deepEqual(sheet.rows, [[], [null, '漢字', null, 'to take', null, 2, '取']]);
  await assert.rejects(readXlsx(new Uint8Array([1, 2, 3])), /Not a zip/);
});

test('the synthetic word export layout (no cell references) reads by position', async () => {
  const book = await readXlsx(await syntheticExport());
  assert.equal(book.length, 6);
  assert.deepEqual(book[0].rows[0], HEADER);
  assert.deepEqual(book[0].rows[3], ['掛ける', 'かける', '動詞', 'Known', 'No', 'No', '', '2026-01-15']);
  const { rows } = parseWordSheets(book);
  assert.equal(rows.find((r) => r.word === '掛ける').added, null);
  assert.equal(parseDate('2026-01-15'), new Date(2026, 0, 15, 12).getTime());
  assert.equal(parseDate(46037), parseDate('2026-01-15'));
  assert.throws(() => parseWordSheets([{ name: 'Sheet1', rows: [['a']] }]), /word export/);
});

test('exports have the four sheets, lookup counts, and safe CSV', async (t) => {
  const clock = { t: new Date(2026, 11, 27, 9).getTime() };
  const store = createWordStore({ adapter: createMemoryAdapter(), getSenses, now: () => clock.t });
  await store.saveCard({ card: { id: 'c1', wordKey: TORU, term: '取る', reading: 'とる', sentence: '=HYPERLINK("x")',
    senses: [toru[0]], source: { title: '+evil', url: 'https://example.test' } } });
  await store.attachCard('c1', { noteId: 123 });
  await store.recordLookup(TORU);
  clock.t += 60000;
  await store.recordLookup(TORU);
  await store.recordLookup('ja:猫:ねこ'); // looked up only

  const data = await store.exportAll();
  const built = buildSheets(data, { now: clock.t, dictionaryVersion: '2026-12-01' });
  assert.deepEqual(built.map((s) => s.name), ['Words', 'Definitions', 'Cards', 'About']);
  const [words, defs, cards] = built;
  const word = Object.fromEntries(words.header.map((h, i) => [h, words.rows.find((r) => r[0] === '取る')[i]]));
  assert.deepEqual([word.Status, word.Covered, word.Total, word['Times looked up'], word['Last looked up']],
    ['Learning', 1, 18, 2, '2026-12-27']);
  assert.equal(words.rows.find((r) => r[0] === '猫')[words.header.indexOf('Times looked up')], 1);
  assert.equal(defs.rows.length, 18);
  assert.deepEqual(defs.rows[0].slice(2, 8), [1, 'to take, meaning 1', 'In flashcards', 'Confirmed', 1, toru[0].id]);
  assert.equal(cards.rows[0][7], 123);

  const csv = await exportFiles(data, 'csv', { now: clock.t });
  assert.deepEqual(csv.files.map((f) => f.name), ['hotaru-words-2026-12-27.csv', 'hotaru-definitions-2026-12-27.csv', 'hotaru-cards-2026-12-27.csv']);
  const cardCsv = Buffer.from(csv.files[2].base64, 'base64');
  assert.deepEqual([...cardCsv.subarray(0, 3)], [0xef, 0xbb, 0xbf]);
  assert.match(cardCsv.toString(), /"'=HYPERLINK\(""x""\)",'\+evil/);
  assert.equal(toCsv(['a', 'b'], [['x,y', -1]]), '\ufeffa,b\r\n"x,y",-1\r\n');

  const xlsx = await exportFiles(data, 'xlsx', { now: clock.t });
  const bytes = Buffer.from(xlsx.files[0].base64, 'base64');
  checkWithSystemTools(t, bytes);
  const back = await readXlsx(bytes);
  assert.equal(back[2].rows[1][3], '=HYPERLINK("x")');

  const json = await exportFiles(data, 'json', { now: clock.t });
  assert.deepEqual(JSON.parse(Buffer.from(json.files[0].base64, 'base64').toString()), data);
  await assert.rejects(exportFiles(data, 'pdf'), /Unknown export format/);
});

test('a word list the size of the real one imports, reads and exports', async () => {
  const header = HEADER;
  const rows = Array.from({ length: 14336 }, (_, i) => [`語${i}`, 'ご', '名詞', 'Known', 'No', 'No', '2025-01-01', '2026-01-01']);
  const t0 = performance.now();
  const parsed = parseWordSheets(await readXlsx(await syntheticExport({ 'Japanese known': rows })));
  const store = createWordStore({ adapter: createMemoryAdapter() });
  assert.equal((await store.importWordSheet(parsed.rows)).added, 14336);
  const out = await exportFiles(await store.exportAll(), 'xlsx');
  const back = await readXlsx(Buffer.from(out.files[0].base64, 'base64'));
  assert.equal(back[0].rows.length, 14337);
  assert.equal(header.length, 8);
  assert.ok(performance.now() - t0 < 20000);
});

test('zip helpers', () => {
  assert.equal(crc32(new TextEncoder().encode('123456789')), 0xcbf43926);
  assert.deepEqual([0, 25, 26, 701, 702].map(columnName), ['A', 'Z', 'AA', 'ZZ', 'AAA']);
});
