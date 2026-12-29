import test from 'node:test';
import assert from 'node:assert/strict';
import { countWords, tally } from '../src/content/analysis.js';
import { shares, spoken } from '../src/content/video-count.js';
import { readFileSync } from 'node:fs';
import { sentenceAt, sentences, furigana, surfaceFurigana, morae, pitch, guessSense, wordToMine, groupMatches, looksJapanese } from '../src/content/text.js';
import { place, headingTo } from '../src/content/place.js';
import { NEW_COLORS, DEFAULTS, withDefaults, applyPatch, patchFor, siteOf } from '../src/ui/shared/settings.js';
import { checkSender, checkPayload, ACCESS } from '../src/ui/shared/messages.js';

const show = (parts) => parts.map((p) => (p.reading ? `${p.text}(${p.reading})` : p.text)).join('');

test('sentences end at full stops and line breaks', () => {
  const text = '今日は晴れ。明日は雨？\n次の行';
  assert.deepEqual(sentences(text).map(([a, b]) => text.slice(a, b)), ['今日は晴れ。', '明日は雨？', '次の行']);
});
test('a quotation stays inside its sentence', () => {
  const text = '前の文。彼は「明日行く。待って。」と言った。次。';
  assert.equal(sentenceAt(text, text.indexOf('明日')).text, '彼は「明日行く。待って。」と言った。');
});
test('a very long quotation is split', () => {
  const text = `彼は「${'長い話が続く。'.repeat(30)}明日行く。」と言った。`;
  assert.equal(sentenceAt(text, text.indexOf('明日')).text, '明日行く。」');
});
test('a pause in mid sentence does not end it, and an open bracket ends at the line', () => {
  assert.equal(sentenceAt('でも…行くよ。はい', 4).text, 'でも…行くよ。');
  assert.equal(sentenceAt('「開いたまま\n次の文。', 8).text, '次の文。');
});
test('the start position points at the sentence', () => {
  const text = '  一つ。　二つ目です。';
  const s = sentenceAt(text, 7);
  assert.equal(s.text, '二つ目です。');
  assert.equal(text.slice(s.start, s.start + s.text.length), s.text);
});

test('furigana sits over the kanji only', () => {
  assert.equal(show(furigana('取り戻す', 'とりもどす')), '取(と)り戻(もど)す');
  assert.equal(show(furigana('食べ物', 'たべもの')), '食(た)べ物(もの)');
  assert.equal(show(furigana('今日', 'きょう')), '今日(きょう)');
  assert.equal(show(furigana('カタカナ', 'かたかな')), 'カタカナ');
  assert.equal(show(furigana('お兄さん', 'おにいさん')), 'お兄(にい)さん');
});
test('furigana over inflected words', () => {
  assert.equal(show(surfaceFurigana('取った', '取る', 'とる')), '取(と)った');
  assert.equal(show(surfaceFurigana('来た', '来る', 'くる')), '来(き)た');
  assert.equal(show(surfaceFurigana('来ない', '来る', 'くる')), '来(こ)ない');
  assert.equal(show(surfaceFurigana('とった', '取る', 'とる')), 'とった');
});
test('pitch accent', () => {
  assert.deepEqual(morae('きょう'), ['きょ', 'う']);
  const line = (k, p) => pitch(k, p).map((m) => (m.high ? 'H' : 'L') + (m.fall ? '!' : '')).join('');
  assert.equal(line('とる', 1), 'H!L');
  assert.equal(line('さくら', 0), 'LHH');
  assert.equal(line('こころ', 2), 'LH!L');
  assert.equal(line('おとこ', 3), 'LHH!');
});

const entry = (dict, pos, ...ids) => ({ dict, seq: 1, term: '取る', reading: 'とる', pos, senses: ids.map((id) => ({ id, pos: [], gloss: [id] })) });
test('the guess is the first open definition of the tracked dictionary', () => {
  const entries = [entry('user-0123456789ab', [], 's1'), entry('jitendex', ['v5r'], 'a', 'b', 'c')];
  assert.equal(guessSense(entries).sense.id, 'a');
  assert.equal(guessSense(entries, { senses: { a: { status: 'known' } } }).sense.id, 'b');
  assert.equal(guessSense(entries, { senses: { a: { status: 'in_flashcards', guessed: true } } }).sense.id, 'a');
  assert.equal(guessSense([], {}), null);
});
test('the guess follows を and が', () => {
  const entries = [{ ...entry('jitendex', [], 'x', 'y'), senses: [{ id: 'x', pos: ['vi'], gloss: [] }, { id: 'y', pos: ['vt'], gloss: [] }] }];
  assert.equal(guessSense(entries, { before: '本を' }).sense.id, 'y');
  assert.equal(guessSense(entries, { before: '本が' }).sense.id, 'x');
});
test('the word to mine', () => {
  const t = (text, wordKey, extra) => ({ text, term: text, isWord: true, wordKey, ...extra });
  const tokens = [t('私', 'k1'), { text: 'は', isWord: false }, t('新聞', 'k2'), t('取る', 'k3')];
  assert.equal(wordToMine(tokens, { k1: { status: 'known' }, k2: { status: 'tracking' } }), 3);
  assert.equal(wordToMine(tokens, { k1: { status: 'known' }, k2: { status: 'tracking' }, k3: { status: 'known' } }), 2);
  assert.equal(wordToMine(tokens, {}, 3), 3);
});
test('entries are grouped by word and reading, tracked dictionary first', () => {
  const groups = groupMatches([
    { source: '取った', reasons: ['past'], entries: [entry('user-0123456789ab', [], 's'), entry('jitendex', [], 'a')] },
    { source: '取', reasons: [], entries: [{ ...entry('jitendex', [], 'z'), term: '取', reading: 'しゅ' }] },
  ], ['jitendex', 'user-0123456789ab']);
  assert.equal(groups.length, 2);
  assert.deepEqual(groups[0].entries.map((e) => e.dict), ['jitendex', 'user-0123456789ab']);
  assert.equal(groups[0].wordKey, 'ja:取る:とる');
});
test('an added dictionary can be shown first; the guess stays with the tracked one', () => {
  const [group] = groupMatches([{ source: '取った', reasons: ['past'], entries: [entry('jitendex', [], 'a'), entry('user-0123456789ab', [], 's')] }], ['user-0123456789ab', 'jitendex']);
  assert.deepEqual(group.entries.map((e) => e.dict), ['user-0123456789ab', 'jitendex']);
  assert.equal(guessSense(group.entries).sense.id, 'a');
});
test('Chinese text is not taken for Japanese', () => {
  assert.equal(looksJapanese('今天天气很好'), false);
  assert.equal(looksJapanese('今日は良い'), true);
});

const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
test('the popup never covers the word and stays in the window', () => {
  const view = { width: 1000, height: 700 };
  for (const vertical of [false, true]) {
    for (let x = 0; x < 960; x += 37) {
      for (let y = 0; y < 660; y += 31) {
        const word = { left: x, top: y, right: x + 40, bottom: y + 24 };
        const p = place(word, { width: 440, height: 420 }, view, { vertical });
        const box = { left: p.left, top: p.top, right: p.left + 440, bottom: p.top + p.maxHeight };
        assert.ok(!overlaps(box, word), `covers at ${x},${y}`);
        assert.ok(box.left >= 0 && box.right <= 1000 && box.top >= 0 && box.bottom <= 700, `outside at ${x},${y}`);
      }
    }
  }
});
test('moving towards the popup is noticed', () => {
  const rect = { left: 100, top: 100, right: 300, bottom: 200 };
  assert.equal(headingTo(rect, { x: 200, y: 300 }, { x: 200, y: 280 }), true);
  assert.equal(headingTo(rect, { x: 200, y: 280 }, { x: 240, y: 280 }), false);
});

test('settings keep good values and refuse bad ones', () => {
  const s = applyPatch({}, { popup: { delayMs: 99999, trigger: 'nonsense', fontSize: '18' }, anki: { fieldMap: { Front: '{word}' } }, junk: 1 });
  assert.equal(s.popup.delayMs, 1000);
  assert.equal(s.popup.trigger, 'hover');
  assert.equal(s.popup.fontSize, 18);
  assert.deepEqual(s.anki.fieldMap, { Front: '{word}' });
  assert.deepEqual(applyPatch(s, { anki: { fieldMap: { Back: 'x' } } }).anki.fieldMap, { Back: 'x' });
  assert.equal(applyPatch(s, JSON.parse('{"__proto__":{"polluted":1}}')).polluted, undefined);
  assert.equal(DEFAULTS.popup.delayMs, 120);
  assert.deepEqual(withDefaults(null), withDefaults({}));
  assert.deepEqual(patchFor('a.b', 1), { a: { b: 1 } });
  assert.equal(siteOf('https://www.youtube.com/watch?v=1'), 'youtube.com');
  assert.equal(siteOf('chrome://settings'), '');
});

test('messages from strangers are refused', () => {
  const self = { id: 'abc', base: 'chrome-extension://abc/' };
  const page = { id: 'abc', url: 'https://example.com/', tab: { id: 1 } };
  assert.equal(checkSender({ id: 'other', url: 'https://x' }, 'dict.lookup', self).ok, false);
  assert.equal(checkSender(page, 'dict.lookup', self).ok, true);
  for (const type of ['data.export', 'data.restore', 'settings.set', 'anki.info']) assert.equal(checkSender(page, type, self).ok, false);
  assert.equal(checkSender({ id: 'abc', url: 'chrome-extension://abc/src/ui/settings.html' }, 'data.export', self).ok, true);
  assert.equal(checkSender(page, 'constructor', self).ok, false);
  assert.throws(() => checkPayload('word.setSense', { wordKey: 'k', sense: { id: 'x' }, status: 'nope' }));
  assert.throws(() => checkPayload('dict.lookup', {}));
  assert.ok(ACCESS['card.create']);
});

test('sentence readings for Anki, with the chosen reading of the word', async () => {
  const { ankiFurigana } = await import('../src/content/text.js');
  const tokens = [{ text: 'この', start: 0, end: 2, term: 'この', reading: 'この' }, { text: '店', start: 2, end: 3, term: '店', reading: 'みせ' }, { text: 'は', start: 3, end: 4 },
    { text: '人気', start: 4, end: 6, term: '人気', reading: 'にんき' }, { text: 'がない。', start: 6, end: 10 }];
  assert.equal(ankiFurigana(tokens, { start: 4, end: 6, term: '人気', reading: 'ひとけ' }), 'この 店[みせ]は 人気[ひとけ]がない。');
});

test('finding the subtitle line for a time and its neighbours', async () => {
  const { cueAt, neighbour } = await import('../src/content/cues.js');
  const cues = [{ startMs: 1000, endMs: 2000 }, { startMs: 3000, endMs: 4000 }, { startMs: 4000, endMs: 5000 }];
  assert.equal(cueAt(cues, 500), -1);
  assert.equal(cueAt(cues, 1500), 0);
  assert.equal(cueAt(cues, 2500), -1);
  assert.equal(cueAt(cues, 4200), 2);
  assert.equal(neighbour(cues, 3500, 1), 2);
  assert.equal(neighbour(cues, 3500, -1), 0);
  assert.equal(neighbour(cues, 3500, 0), 1);
});

test('card drafts carry the chosen word and its place in the sentence', async () => {
  const { buildDraft, describeResult, describeMissing, soundNotice } = await import('../src/content/cards.js');
  const sense = { id: 'jitendex:1:a', gloss: ['to take'] };
  const entry = { dict: 'jitendex', pos: ['v5r'], senses: [sense, { id: 'jitendex:1:b', gloss: ['to pass'] }] };
  const d = buildDraft({ group: { term: '取る', reading: 'とる', wordKey: 'ja:取る:とる', source: '取った', entries: [entry] }, senses: [sense], entry, sentence: '写真を取った。取った。', sentenceStart: 7 });
  assert.equal(d.sentence.slice(d.sentenceStart, d.sentenceEnd), '取った');
  assert.equal(d.sentenceStart, 7);
  assert.equal(d.masterSenses.length, 2);
  assert.equal(describeResult({ ok: true, queued: true }).kind, 'queued');
  assert.equal(describeResult({ duplicate: true }).kind, 'duplicate');
  assert.equal(describeResult({ ok: false, error: 'x' }).text, 'x');
  assert.match(soundNotice({ state: 'blocked', needsClick: true }), /extension icon/);
  assert.match(soundNotice({ state: 'off', needsPageClick: true }), /on this page/);
  assert.equal(soundNotice({ state: 'armed', needsClick: false }), '');
  assert.match(describeMissing({ audio: 'needs-icon-click', image: 'blank' }), /icon.*blank/);
});

test('analysis: shares counted by every word and by each word once', () => {
  const seen = new Map([['a', 6], ['b', 2], ['c', 1], ['d', 1], ['name', 50]]);
  const states = { a: { status: 'known' }, b: { status: 'tracking' }, c: { status: 'covered' }, name: { status: 'ignored' } };
  assert.deepEqual(tally(seen, states), {
    all: { words: 10, known: 6, learning: 3, new: 1, percent: 60 }, unique: { words: 4, known: 1, learning: 2, new: 1, percent: 25 } });
  assert.equal(tally(new Map([['a', 999], ['d', 1]]), states).all.percent, 99, 'not 100 while a word is missing');
  assert.equal(tally(new Map([['a', 1], ['d', 999]]), states).all.percent, 1, 'not 0 while one is known');
  assert.equal(tally(new Map(), {}).all.percent, 0);
});

test('the colors for new words are the same in the settings and on pages', () => {
  const css = readFileSync(new URL('../src/content/page.css', import.meta.url), 'utf8');
  for (const [name, { page }] of Object.entries(NEW_COLORS)) {
    assert.ok(css.includes(`::highlight(hotaru-new${name === 'blue' ? '' : `-${name}`}) { text-decoration: underline 2px ${page}; }`), name);
  }
  assert.equal(withDefaults({ colors: { newColor: 'red' } }).colors.newColor, 'red');
  assert.equal(withDefaults({ colors: { newColor: 'url(x)' } }).colors.newColor, 'blue');
});

test('words are counted in any list of texts, such as subtitle lines', async () => {
  const sent = [];
  const rpc = async (type, { texts }) => {
    sent.push(texts);
    return { tokens: texts.map((t) => [...t].map((c) => ({ text: c, term: c, wordKey: `ja:${c}:${c}`, isWord: c !== '。' }))), states: { 'ja:猫:猫': { status: 'known' } } };
  };
  const lines = Array.from({ length: 450 }, () => '猫犬猫。');
  const { seen, states } = await countWords(lines, { rpc });
  assert.ok(sent.length >= 3 && sent.every((t) => t.length <= 200));
  assert.deepEqual(tally(seen, states), { all: { words: 1350, known: 900, learning: 0, new: 450, percent: 67 }, unique: { words: 2, known: 1, learning: 0, new: 1, percent: 50 } });
  assert.equal((await countWords(lines, { rpc, stopped: () => true })).seen.size, 0);
});

test('video percentages: brackets are not said, and the shares add up to 100', () => {
  assert.equal(spoken('（あけみ）おはよう [音楽] ございます(笑)'), 'おはよう   ございます');
  assert.equal(spoken('［拍手］'), '');
  assert.equal(spoken('「はい」と言った'), '「はい」と言った');
  const of = (known, learning, fresh) => {
    const seen = new Map([['k', known], ['l', learning], ['n', fresh]].filter(([, n]) => n));
    const s = shares(tally(seen, { k: { status: 'known' }, l: { status: 'tracking' } }).all);
    return [s.known, s.learning, s.new];
  };
  assert.deepEqual(of(72, 11, 17), [72, 11, 17]);
  assert.deepEqual(of(1, 1, 1), [33, 33, 34]);
  assert.deepEqual(of(5, 0, 0), [100, 0, 0]);
  assert.deepEqual(of(0, 3, 0), [0, 100, 0]);
  assert.deepEqual(of(500, 1, 499), [50, 1, 49]);
  assert.deepEqual(of(999, 1, 1), [99, 0, 1]);
});

test('word recordings are on unless switched off, and only a true or false is taken', () => {
  assert.equal(withDefaults({}).audio.wordRecordings, true);
  assert.equal(applyPatch({}, { audio: { wordRecordings: false } }).audio.wordRecordings, false);
  assert.equal(applyPatch({}, { audio: { wordRecordings: 'no' } }).audio.wordRecordings, true);
});
