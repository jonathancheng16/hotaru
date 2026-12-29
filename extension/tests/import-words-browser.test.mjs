/**
 * Bringing words in from Anki, a spreadsheet and text, on the settings page:
 *   HOTARU_BROWSER=1 node --test tests/import-words-browser.test.mjs     (HOTARU_SHOTS=folder saves pictures)
 */
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CHROMIUM, launch, mockAnki, sleep } from './pages/harness.mjs';
import { writeXlsx } from '../src/core/xlsx.js';

const skip = process.env.HOTARU_BROWSER !== '1' ? 'set HOTARU_BROWSER=1' : !existsSync(CHROMIUM) ? 'Chromium not found' : false;
const shots = process.env.HOTARU_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });
const WORDS = '食べる 飲む 走る 猫 犬 鳥 映画 新聞 駅 桜 約束 信じる 手紙 友達 天気 静か 綺麗 勉強 一生懸命 曖昧 躊躇 忖度 魑魅魍魎 鬱陶しい'.split(' ');

describe('words from elsewhere, in Chromium', { skip }, () => {
  const anki = mockAnki();
  let b;
  let own;
  let folder;
  const shot = async (name) => { if (shots) { await own.front(); await own.shot(join(shots, `${name}.png`)); } };
  const ask = (type, payload = {}) => own.eval(`chrome.runtime.sendMessage(${JSON.stringify({ ...payload, type })}).then((r) => { if (!r.ok) throw new Error(r.error); return r.result; })`);
  const press = (label) => own.eval(`(() => { const b = [...document.querySelectorAll('.iw button')].find((x) => x.textContent === ${JSON.stringify(label)}); if (!b || b.disabled) throw new Error('No button ${label}'); b.click(); return true; })()`);
  const set = (label, value) => own.eval(`(() => { const e = document.querySelector('.iw [aria-label=${JSON.stringify(label)}]'); e.value = ${JSON.stringify(value)}; for (const t of ['input', 'change']) e.dispatchEvent(new Event(t, { bubbles: true })); return true; })()`);
  const said = (pattern) => own.until(`${pattern}.test(document.querySelector('.iw > .msg').textContent) && document.querySelector('.iw > .msg').textContent`, { ms: 15000 });
  const review = () => own.until(`document.querySelector('.iw .review')?.innerText`, { ms: 20000 });
  const shown = () => own.eval(`[...document.querySelectorAll('.iw .word:not(.head) b')].map((e) => e.textContent)`);
  const stateOf = async (key) => (await ask('word.getStates', { wordKeys: [key] }))[key].status;
  const view = () => own.eval(`document.querySelector('.iw').scrollIntoView(), true`);
  async function choose(name, bytes) {
    const file = join(folder, name);
    writeFileSync(file, bytes);
    const { root } = await own.call('DOM.getDocument');
    const { nodeId } = await own.call('DOM.querySelector', { nodeId: root.nodeId, selector: '.iw input[type=file]' });
    await own.call('DOM.setFileInputFiles', { nodeId, files: [file] });
  }

  before(async () => {
    folder = mkdtempSync(join(process.env.HOTARU_WORK ?? tmpdir(), 'hotaru-words-'));
    anki.state.decks.push('Core 2k');
    anki.state.models['Core cards'] = ['Sentence', 'Expression', 'Reading', 'Meaning'];
    WORDS.forEach((term, i) => anki.state.notes.set(i + 1, { modelName: 'Core cards', deckName: 'Core 2k', tags: [], ...(i % 6 !== 5 && { interval: i % 3 ? 60 : 4 }),
      fields: { Sentence: `<b>${term}</b>の例文です。`, Expression: `<div>${term}</div>`, Reading: '', Meaning: 'x' } }));
    b = await launch({ anki });
    own = await b.open('chrome-extension://nkjhgmmomhohlbeipbfgklblfbkigong/src/ui/settings.html#words');
    await own.size(1280, 900);
    await own.until("document.querySelector('.iw')");
  });
  after(async () => {
    if (!b) return;
    const errors = b.errors.filter((e) => !/net::ERR/.test(e));
    await b.close();
    rmSync(folder, { recursive: true, force: true });
    assert.deepEqual(errors, []);
  });

  test('an Anki deck: nothing saved before the button, then undo', async () => {
    await press('Anki deck');
    await own.until(`document.querySelector('.iw [aria-label=Deck]')`);
    await set('Deck', 'Core 2k');
    await own.until(`document.querySelector('.iw [aria-label="Field with the word in Core cards"]')?.value === 'Expression'`);
    await view();
    await shot('anki');
    await press('Read this deck');
    const text = await review();
    assert.match(text, /20 words to add · 4 never studied, left out/);
    assert.equal(await stateOf('ja:猫:ねこ'), 'new');
    const order = await shown();
    assert.ok(order.indexOf('曖昧') < order.indexOf('食べる'));
    assert.match(text, /Add 12 known and 8 learning/);
    await view();
    await shot('review');
    await own.eval(`document.querySelector('.iw [aria-label="Add 飲む"]').click()`);
    await press('Add 11 known and 8 learning');
    await said('/^Added 11 known and 8 learning/');
    await shot('saved');
    assert.deepEqual([await stateOf('ja:走る:はしる'), await stateOf('ja:食べる:たべる'), await stateOf('ja:飲む:のむ')], ['known', 'tracking', 'new']);
    await own.until(`document.body.innerText.includes('Core 2k')`);
    await press('Undo');
    await said('/^Taken back/');
    assert.equal(await stateOf('ja:走る:はしる'), 'new');
    assert.ok(anki.state.calls.every((c) => ['version', 'deckNames', 'modelNames', 'modelFieldNames', 'findNotes', 'notesInfo'].includes(c)), String(new Set(anki.state.calls)));
  });

  test('a spreadsheet with a status column', async () => {
    await press('File');
    await choose('My words.xlsx', await writeXlsx([{ name: 'Words', header: ['No', '単語', '読み', '意味', '状態'], rows: [[1, '猫', 'ねこ', 'cat', '既知'], [2, '上手', 'うわて', 'upper part', '既知'], [3, '走る', 'はしる', 'run', '学習中'], [4, '犬', 'いぬ', 'dog', '未習'], [5, 'ほげほげふが', '', '?', 'kind of']] }]));
    await own.until(`document.querySelector('.iw [aria-label="Column with the status"]')`);
    assert.deepEqual(await own.eval(`['word', 'reading', 'status'].map((x) => document.querySelector('.iw [aria-label="Column with the ' + x + '"]').value)`), ['1', '2', '4']);
    await view();
    await shot('spreadsheet');
    await press('Find these words');
    assert.match(await review(), /3 words to add · 1 not found in the dictionary · 1 skipped by status/);
    assert.deepEqual((await shown()).sort(), ['上手', '猫', '走る'].sort());
    await press('All known');
    await press('Add 3 words as known');
    await said('/^Added 3 known/');
    assert.deepEqual([await stateOf('ja:上手:うわて'), await stateOf('ja:上手:じょうず')], ['known', 'new']);
    await choose('words.csv', Buffer.from('Word,Reading,Part of speech,Status,Tracked,Has Example App card,Added,Last changed\n猫,ねこ,,Known,No,No,,\n'));
    // One table without sheets for each language: read like any other file, with its status column.
    await own.until(`document.querySelector('.iw [aria-label="Column with the status"]')?.value === '3'`);
  });

  const disabled = () => own.eval(`[...document.querySelectorAll('.iw button')].find((b) => b.textContent === 'Find these words').disabled`);

  test('a file without statuses: asks, and nothing is chosen beforehand', async () => {
    await press('File');
    await choose('list.csv', Buffer.from('単語,意味\n約束,promise\n駅,station\n'));
    await own.until(`document.querySelector('.iw .level')`);
    assert.equal(await disabled(), true);
    await view();
    await shot('level');
    await press('I’m not sure');
    assert.equal(await disabled(), true);
    assert.match(await own.eval(`document.querySelector('.iw .body').innerText`), /Take the word test/);
    await shot('not-sure');
    await press('Take the word test');
    assert.equal(await own.eval(`document.activeElement.textContent`), 'Start the test');
    await press('I’m still learning these');
    await press('Find these words');
    assert.match(await review(), /2 words to add/);
    assert.match(await review(), /Add 2 words as learning/);
    await press('I know these');
    await own.until(`!document.querySelector('.iw .review')`);
    await press('Find these words');
    await own.until(`/Add 2 words as known/.test(document.querySelector('.iw .review')?.innerText)`);
    await press('Cancel');
  });

  test('an export with known and tracked words is recognized, and saved only after the button', async () => {
    await press('File');
    await choose('export.xlsx', readFileSync(new URL('./fixtures/word-sheet-synthetic.xlsx', import.meta.url)));
    await own.until(`/already says how well/.test(document.querySelector('.iw .body').innerText)`);
    assert.equal(await stateOf('ja:出る:でる'), 'new');
    await view();
    await shot('recognized');
    await press('Add these words');
    await said('/known, \\d+ learning, \\d+ ignored/');
    assert.deepEqual([await stateOf('ja:出る:でる'), await stateOf('ja:掛ける:かける')], ['tracking', 'known']);
  });

  test('pasted: a list asks, a chat is learning', async () => {
    await press('Paste text');
    await set('Words or text', '猫\n約束\n駅');
    assert.equal(await disabled(), true);
    await press('I know these');
    await press('Find these words');
    assert.match(await review(), /2 words to add · 1 already here/);
    await set('Words or text', '12:30 太郎: 今日は映画を見に行こう！\n12:31 花子: いいね、映画は大好き。');
    await press('Find these words');
    await own.until(`/Add \\d words as learning/.test(document.querySelector('.iw .review')?.innerText)`);
    assert.ok(!(await shown()).includes('太郎'));
    await view();
    await shot('paste');
    await press('Cancel');
  });

  test('a long list comes in pages', async () => {
    const { rows } = await ask('import.match', { text: '山川海空森林花草木石土水火風雨雪雲星月日' });
    assert.ok(Array.isArray(rows));
    const many = [...Array(500)].map((_, i) => String.fromCodePoint(0x4e00 + i * 23)).join('\n');
    await set('Words or text', many);
    await own.eval(`[...document.querySelectorAll('.iw button')].find((b) => b.textContent === 'A list of words').click()`);
    await own.eval(`[...document.querySelectorAll('.iw .level button')].find((b) => b.textContent === 'I know these').click()`);
    await press('Find these words');
    await sleep(300);
    await review();
    assert.equal((await shown()).length, 50);
    await view();
    await shot('pages');
    await press('Next');
    assert.match(await own.eval(`document.querySelector('.iw .pages').innerText`), /51 to \d+ of \d+/);
    await press('Select none');
    assert.match(await own.eval(`document.querySelector('.iw .review').innerText`), /Nothing chosen/);
  });
});
