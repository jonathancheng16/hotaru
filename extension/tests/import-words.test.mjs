import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { service, skip } from './dictionary-packs.mjs';
import * as frequency from '../src/background/frequency-service.js';
import { createWordImport } from '../src/background/word-import.js';
import {
  cleanReading, cleanWord, decodeText, guessColumns, kindOfText, knownExport, listItems, mapStatus, parseTable, readSheet, sheetItems, statusValues, stripChat, textParts,
} from '../src/core/import-words.js';

const w = (term, reading) => (reading ? { term, reading } : { term });

test('the word is found in messy fields and cells', () => {
  for (const [raw, want] of [
    ['<div>食べる</div>', w('食べる')], ['<b>猫</b><br>cat', w('猫')], ['猫&nbsp;[sound:neko.mp3]', w('猫')],
    ['手分[てわ]け', w('手分け', 'てわけ')], [' 食[た]べ 物[もの]', w('食べ物', 'たべもの')], ['お茶[ちゃ]', w('お茶', 'おちゃ')], ['下[した,する;h]', w('下', 'した')],
    ['<ruby>漢字<rp>(</rp><rt>かんじ</rt><rp>)</rp></ruby>', w('漢字', 'かんじ')], ['取る【とる】', w('取る', 'とる')], ['上手（じょうず）', w('上手', 'じょうず')],
    ['静か（な）', w('静か')], ['1. 走る', w('走る')], ['・走る', w('走る')], ['〜的', w('的')], ['食べる - to eat', w('食べる')], ['食べる たべる to eat', w('食べる', 'たべる')],
    ['会う、逢う', w('会う')], ['{{c1::勉強}}', w('勉強')], ['「猫」', w('猫')], ['3月', w('3月')], ['ｺｰﾋｰ', w('コーヒー')], ['コーヒー', w('コーヒー')],
    ['to eat', null], ['', null], [null, null], ['今日はとても寒いですね。', null], ['<img src="a.jpg">', null],
  ]) assert.deepEqual(cleanWord(raw), want, String(raw));
});

test('readings in any dress', () => {
  for (const [raw, want] of [['タベル', 'たべる'], ['た＼べる', 'たべる'], ['た べ・る', 'たべる'], ['食[た]べる', 'たべる'], ['<span>とる</span> [1]', 'とる'], ['taberu', ''], ['食べる', ''], [undefined, '']]) assert.equal(cleanReading(raw), want, String(raw));
});

test('fields are guessed from their names and what is in them', () => {
  const col = (name, ...values) => ({ name, values });
  assert.deepEqual(guessColumns([col('Sentence', '猫がいる。', '犬が走る。'), col('Word', '猫', '走る'), col('Reading', 'ねこ', 'はしる'), col('Meaning', 'cat', 'to run')]), { word: 1, reading: 2 });
  assert.deepEqual(guessColumns([col('Kana', 'ねこ', 'はしる'), col('Back', 'cat', 'run'), col('Front', '猫', '走る')]), { word: 2, reading: 0 });
  assert.equal(guessColumns([col('Front', '今日はとても寒いですね。', '明日は雨が降るらしいよ。'), col('Back', 'It is cold', 'Rain')]).word, -1);
  assert.deepEqual(guessColumns([col('', 'cat', 'run'), col('', '猫', '走る'), col('', 'ねこ', 'はしる')]), { word: 1, reading: 2 });
});

test('spreadsheets: columns, statuses, repeated rows', () => {
  const sheet = readSheet([['単語', 'よみ', '意味', 'Status'], ['猫', 'ねこ', 'cat', 'Known'], ['走る', 'はしる', 'run', 'learning'], ['犬', 'いぬ', 'dog', 'unknown'], ['猫', 'ねこ', 'cat', 'learning'], ['', '', '', ''], ['鳥', 'とり', 'bird', 'sort of']]);
  assert.deepEqual([sheet.header, sheet.word, sheet.reading, sheet.status], [true, 0, 1, 3]);
  const map = Object.fromEntries(statusValues(sheet.columns[3].values).map((v) => [v.value, v.as]));
  assert.deepEqual(map, { Known: 'known', learning: 'tracking', unknown: 'skip', 'sort of': 'tracking', '': 'skip' });
  const r = sheetItems(sheet, { ...sheet, map });
  assert.deepEqual(r.items, [{ term: '猫', reading: 'ねこ', as: 'known' }, { term: '走る', reading: 'はしる', as: 'tracking' }, { term: '鳥', reading: 'とり', as: 'tracking' }]);
  assert.deepEqual([r.empty, r.skipped], [1, 1]);
  const bare = readSheet([['猫'], ['犬'], ['走る']]);
  assert.deepEqual([bare.header, bare.rows, bare.word, bare.status], [false, 3, 0, -1]);
  assert.equal(readSheet([['言葉', 'ことば', 'word'], ['猫', 'ねこ', 'cat']]).rows >= 1, true);
  assert.equal(readSheet([['No', 'JP', 'EN'], [1, '猫', 'cat'], [2, '犬', 'dog']]).word, 1);
  assert.deepEqual(['既知', '学習中', '未習', '○', 'Mature', 'banana'].map(mapStatus), ['known', 'tracking', 'skip', 'known', 'known', null]);
});

test('a sheet without a status column takes the status the user chose', () => {
  const s = readSheet([['単語', '意味'], ['猫', 'cat'], ['犬', 'dog']]);
  assert.equal(s.status, -1);
  assert.deepEqual(sheetItems(s, { word: s.word, as: 'tracking' }).items.map((i) => i.as), ['tracking', 'tracking']);
});

test('text files: encodings, quotes, Anki exports, files that belong elsewhere', () => {
  const sjis = Uint8Array.from([0x94, 0x4c, 0x2c, 0x63, 0x61, 0x74, 0x0a, 0x8c, 0xa2, 0x2c, 0x64, 0x6f, 0x67]); // 猫,cat 犬,dog
  assert.deepEqual(parseTable(decodeText(sjis)), [['猫', 'cat'], ['犬', 'dog']]);
  assert.equal(decodeText(new TextEncoder().encode('\ufeff猫')), '猫');
  assert.equal(decodeText(Uint8Array.from([0xff, 0xfe, 0x2b, 0x73])), '猫');
  assert.deepEqual(parseTable('#separator:tab\n#html:true\n猫\t"a ""big""\ncat"\n犬\tdog\n'), [['猫', 'a "big"\ncat'], ['犬', 'dog']]);
  assert.equal(parseTable('猫\n犬\n走る'), null);
  assert.equal(knownExport([{ name: 'Japanese known', rows: [['Word', 'Reading', 'Part of speech', 'Status', 'Tracked', 'Has Example App card', 'Added', 'Last changed']] }]), 'sheet');
  assert.equal(knownExport([{ name: 'x.csv', rows: [['Word', 'Reading', 'Status', 'Word ID']] }]), 'own');
  assert.equal(knownExport([{ name: 'x', rows: [['Word', 'Reading']] }]), null);
});

const CHAT = '2026/12/27(日)\n12:30\t太郎\t今日は映画を見に行こうよ！\n12:31\t花子\tいいね、https://example.com/a?b=1 見て\n12:32\t太郎\t[スタンプ]';
test('pasted text: lists and talk are told apart, names and times go', () => {
  assert.equal(kindOfText('食べる\n勉強\n一生懸命'), 'list');
  assert.equal(kindOfText('食べる、飲む、走る、手を振る'), 'list');
  assert.equal(kindOfText('食べる - to eat\n飲む - to drink'), 'list');
  assert.equal(kindOfText(CHAT), 'text');
  assert.equal(kindOfText('今日は寒いですね。\n明日も寒いかな。'), 'text');
  assert.deepEqual(listItems('食べる、飲む\n走る\nhello\n食べる\n猫（ねこ）, cat').items, [{ term: '食べる', as: 'known' }, { term: '飲む', as: 'known' }, { term: '走る', as: 'known' }, { term: '猫', reading: 'ねこ', as: 'known' }]);
  assert.deepEqual(listItems('食べる, たべる\n猫, ねこ').items.map((i) => i.term), ['食べる', '猫', 'ねこ']);
  assert.equal(stripChat(CHAT), '今日は映画を見に行こうよ！\nいいね、  見て');
  assert.equal(stripChat('太郎: おはよう\n花子: おはよう\n太郎: 元気？\n花子: うん'), 'おはよう\nおはよう\n元気？\nうん');
  assert.equal(stripChat('[12:30] <b>'), '<b>');
  assert.equal(stripChat('Hana — 今日 12:30\n寒いね'), '寒いね');
  assert.equal(stripChat('注意: 猫がいます'), '注意: 猫がいます');
  assert.ok(textParts('あ'.repeat(1000)).every((p) => p.length <= 400));
});

const root = fileURLToPath(new URL('../dictionaries/frequency/', import.meta.url));
const importer = (anki = {}, states = {}) => {
  frequency.setReader((p) => fs.readFile(root + p));
  return createWordImport({ anki, frequency, dictionary: service, getStore: () => ({ getStates: async (keys) => Object.fromEntries(keys.map((k) => [k, { status: states[k] ?? 'new' }])) }) });
};

test('words are matched the way the page reader names them', { skip }, async () => {
  const { rows, unmatched } = await importer({}, { 'ja:猫:ねこ': 'known' }).match({ items: [
    { term: '食べます' }, { term: '勉強する', as: 'tracking' }, { term: '勉強' }, { term: '静かな' }, { term: '上手', reading: 'うわて' }, { term: '人' }, { term: '居る' }, { term: '要る' }, { term: '猫' }, { term: 'ほげほげふが' }] });
  const by = Object.fromEntries(rows.map((r) => [r.wordKey, r]));
  assert.equal(by['ja:食べる:たべる'].gloss, 'to eat');
  assert.equal(by['ja:勉強:べんきょう'].as, 'known');
  assert.ok(by['ja:静か:しずか'] && by['ja:上手:うわて']);
  assert.ok(by['ja:人:ひと']); // alone it is ひと, not the counter にん
  assert.ok(by['ja:居る:いる'].keys.includes('ja:いる:いる'));
  assert.deepEqual(by['ja:要る:いる'].keys, ['ja:要る:いる']); // いる in kana usually isn't this one
  assert.equal(by['ja:猫:ねこ'].status, 'known');
  assert.ok(by['ja:食べる:たべる'].rank < 1000);
  assert.deepEqual(unmatched, ['ほげほげふが']);
  // The keys are the ones pages are colored by.
  const [tokens] = await service.tokenize(['静かに食べます。']);
  for (const t of tokens.filter((x) => ['静か', '食べる'].includes(x.term))) assert.ok(by[t.wordKey], t.wordKey);
});

test('running text: no particles or names, counted, still learning', { skip }, async () => {
  const { rows } = await importer().match({ texts: ['今日は映画を見た。', '映画が好き。'] });
  assert.deepEqual(rows.map((r) => r.term).sort(), ['今日', '映画', '見る', '好き'].sort());
  assert.deepEqual([rows.find((r) => r.term === '映画').n, rows[0].as], [2, 'tracking']);
});

test('Anki is read in steps, with safe searches and no writing', { skip }, async () => {
  const asked = [];
  const anki = {
    ping: async () => ({ ok: true }), decks: async () => ['B', 'A_1'], models: async () => ['Hotaru', 'Core "2k"', 'Empty'], modelFields: async () => ['Sentence', 'Vocab', 'Kana'],
    async invoke(action, p) {
      asked.push([action, p.query]);
      if (action === 'findNotes') return /Empty/.test(p.query) ? [] : /ivl/.test(p.query) ? [1] : [1, 2, 3].slice(0, /is:new/.test(p.query) ? 2 : 3);
      if (action === 'notesInfo') return p.notes.map((id) => ({ noteId: id, fields: { Sentence: { value: '猫がいる。' }, Vocab: { value: ['', '猫', '<b>走る</b>', '犬'][id] }, Kana: { value: ['', 'ねこ', 'はしる', 'いぬ'][id] } } }));
      throw new Error(`not allowed: ${action}`);
    },
  };
  const im = importer(anki);
  assert.deepEqual((await im.ankiDecks()).decks, ['A_1', 'B']);
  const { types } = await im.readAnki({ step: 'types', deck: 'A_1' });
  assert.deepEqual(types.map((t) => [t.name, t.notes, t.word, t.reading]), [['Core "2k"', 3, 'Vocab', 'Kana']]);
  assert.equal(asked[0][1], '"deck:A\\_1" "note:Core \\"2k\\""');
  assert.deepEqual(await im.readAnki({ step: 'ids', deck: 'A_1', model: 'Core "2k"', days: 21 }), { known: [1], learning: [2] });
  assert.deepEqual((await im.readAnki({ step: 'notes', ids: [1, 2], word: 'Vocab', reading: 'Kana' })).items, [w('猫', 'ねこ'), w('走る', 'はしる')]);
});
