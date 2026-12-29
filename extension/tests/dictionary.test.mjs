import test from 'node:test';
import assert from 'node:assert/strict';
import { service, skip, reads, clearReads } from './dictionary-packs.mjs';
import { indexShardOf, toHiragana, wordKey } from '../src/core/dictionary.js';

const { lookup, sensesForWord, listDictionaries, setDictionaryOptions, tokenize, reset } = service;
const entryOf = (matches, dict, term, reading) => matches.flatMap((m) => m.entries).find((e) => e.dict === dict && e.term === term && (!reading || e.reading === reading));

test('取った finds 取る with all 18 Jitendex senses', { skip }, async () => {
  const [first] = await lookup('取ったものは');
  assert.equal(first.source, '取った');
  assert.equal(first.term, '取る');
  assert.equal(first.reading, 'とる');
  assert.deepEqual(first.reasons, ['past']);
  const [jitendex, ...others] = first.entries;
  assert.deepEqual(others, []); // nothing else is built in
  assert.equal(jitendex.dict, 'jitendex');
  assert.equal(jitendex.seq, 1326980);
  assert.equal(jitendex.senses.length, 18);
  assert.deepEqual(jitendex.pos, ['v5r', 'vt']);
  assert.deepEqual(jitendex.senses[0].gloss, ['to take', 'to pick up', 'to grab', 'to catch', 'to hold']);
  assert.deepEqual(jitendex.senses.map((s) => s.n), Array.from({ length: 18 }, (_, i) => i + 1));
  // Furigana is dropped and the sentence stays whole.
  assert.equal(jitendex.senses[0].examples[0].ja, '先生はノートを取ることの大切さを強調した。');
  assert.equal(jitendex.senses[0].examples[0].en, 'The teacher stressed the importance of taking notes.');
});

test('matches run from the longest source to the shortest', { skip }, async () => {
  const matches = await lookup('学校法人の');
  const lengths = matches.map((m) => m.source.length);
  assert.deepEqual(lengths, [...lengths].sort((a, b) => b - a));
  assert.equal(matches[0].term, '学校法人');
  assert.ok(matches.some((m) => m.term === '学校'));
});

test('kana text finds words by reading, likeliest first', { skip }, async () => {
  assert.equal((await lookup('とった'))[0].term, '取る');
  const hashi = (await lookup('はし')).filter((m) => m.source === 'はし').map((m) => m.term);
  assert.deepEqual(hashi.slice(0, 3).sort(), ['橋', '端', '箸'].sort());
  // Usually-kana words keep the kana; the homophone keeps its kanji.
  const iru = (await lookup('いる')).filter((m) => m.source === 'いる').map((m) => m.term);
  assert.equal(iru[0], 'いる');
  assert.ok(iru.includes('要る'));
});

test('katakana spellings and old kanji', { skip }, async () => {
  assert.ok((await lookup('キレイな花')).some((m) => m.reading === 'きれい' || m.term === 'キレイ'));
  assert.equal((await lookup('學校へ'))[0].term, '学校');
  assert.equal((await lookup('國會'))[0].term, '国会');
});

test('accents', { skip }, async () => {
  for (const [term, reading, want] of [['箸', 'はし', [1]], ['橋', 'はし', [2]], ['端', 'はし', [0]], ['雨', 'あめ', [1]], ['飴', 'あめ', [0]], ['学校', 'がっこう', [0]], ['食べる', 'たべる', [2]], ['企業', 'きぎょう', [1]], ['機械', 'きかい', [2]], ['花', 'はな', [2]], ['鼻', 'はな', [0]]]) {
    const entry = entryOf(await lookup(term), 'jitendex', term, reading);
    assert.deepEqual(entry?.accents?.map((a) => a.pattern).slice(0, want.length), want, term);
  }
});

test('senses limited to certain spellings are left out elsewhere', { skip }, async () => {
  // JMdict: "4am" belongs to ２８ only.
  assert.equal((await sensesForWord('二十八', 'にじゅうはち')).length, 1);
  assert.equal((await sensesForWord('匂い玉', 'においだま')).length, 2);
  assert.equal((await sensesForWord('臭い玉', 'においだま')).length, 1);
});

test('sense ids: contract shape, same across spellings, unique in an entry', { skip }, async () => {
  const kana = await sensesForWord('それ', 'それ'), kanji = await sensesForWord('其れ', 'それ');
  assert.ok(kanji.length >= 4);
  for (const s of kanji) assert.ok(kana.some((k) => k.id === s.id), s.id);
  const all = await sensesForWord('取る', 'とる');
  assert.equal(new Set(all.map((s) => s.id)).size, all.length);
  for (const s of all) assert.match(s.id, /^jitendex:1326980:[0-9a-f]{10}$/);
});

test('sense ids stay the same between rebuilds', { skip }, async () => {
  // Written down from the 2026-12-27 build. A change here would orphan stored definition states.
  const ids = async (...a) => (await sensesForWord(...a)).map((s) => s.id);
  assert.deepEqual((await ids('取る', 'とる')).slice(0, 3), ['jitendex:1326980:8bd1a1b414', 'jitendex:1326980:02f1534760', 'jitendex:1326980:77785ecf4d']);
});

test('sensesForWord agrees with lookup for a kana headword', { skip }, async () => {
  const [match] = await lookup('いる');
  const senses = await sensesForWord(match.term, match.reading);
  assert.deepEqual(senses.map((s) => s.id), match.entries.filter((e) => e.dict === 'jitendex').flatMap((e) => e.senses.map((s) => s.id)));
});

test('lookup stops at punctuation and accepts anything', { skip }, async () => {
  assert.deepEqual(await lookup(''), []);
  assert.deepEqual(await lookup('。学校'), []);
  assert.deepEqual(await lookup('zzqq'), []);
  assert.equal((await lookup('学校。法人'))[0].source, '学校');
  await lookup('𠮷野家で');
});

test('dictionary options', { skip }, async () => {
  const list = await listDictionaries();
  assert.deepEqual(list.map((d) => d.id), ['jitendex']);
  assert.ok(list.every((d) => d.available && d.enabled && d.entries > 70000));
  assert.ok(list[0].labels.v5r);
  // Added dictionaries, their order and switching them off: import-dictionary.test.mjs. An unknown id is ignored.
  assert.deepEqual((await setDictionaryOptions({ order: ['gone', 'jitendex'] })).map((d) => d.id), ['jitendex']);
});

test('a lookup touches few shards', { skip }, async () => {
  const counts = [];
  for (const text of ['取った', '食べさせられなかった', '学校で', 'しんぶん', 'それは', '勉強しています', 'きれいな', '橋を渡る', '新聞を', '行っちゃった']) {
    reset(); clearReads();
    await lookup(text);
    const jitendex = reads.filter((p) => p.startsWith('jitendex/'));
    const index = jitendex.filter((p) => p.includes('/i/')).length, bodies = jitendex.filter((p) => p.includes('/b/')).length;
    counts.push([text, index, bodies]);
    assert.ok(index <= 3, `${text}: ${index} index shards`);
  }
  console.log('Jitendex shards per cold lookup (index, bodies):', counts.map((c) => c.join(' ')).join('; '));
});

test('shard names and keys', () => {
  const table = { small: 10, split: { と: 2, 学: 0 } };
  assert.match(indexShardOf(table, 'とる'), /_0$/);
  assert.equal(indexShardOf(table, 'トル'), indexShardOf(table, 'とる'));
  assert.equal(indexShardOf(table, '学校'), 'c5b66_0');
  assert.match(indexShardOf(table, '橋'), /^s\d+$/);
  assert.equal(toHiragana('ファンー'), 'ふぁんー');
  assert.equal(wordKey('ファン', 'ファン'), 'ja:ファン:ふぁん');
});

test('timing', { skip }, async () => {
  const texts = ['取った', '食べさせられなかった', '学校で勉強して', 'しんぶんを読む', 'それは違う', '政府は新しい', '橋を渡って', '行っちゃった', '面白くなかった', 'いらっしゃいませ'];
  const line = '政府は新しい経済対策を発表したが、効果があるかどうかはまだわからないと専門家は話している。';
  const ms = async (fn) => { const t = performance.now(); await fn(); return performance.now() - t; };
  const stats = (a) => { a.sort((x, y) => x - y); return `median ${a[a.length >> 1].toFixed(1)} ms, worst ${a.at(-1).toFixed(1)} ms`; };
  const cold = [], warm = [];
  for (const t of texts) { reset(); cold.push(await ms(() => lookup(t))); }
  for (const t of texts) await lookup(t);
  // One more character makes a new request without new shards.
  for (const t of texts) warm.push(await ms(() => lookup(`${t}よ`)));
  reset();
  const coldLine = await ms(() => tokenize([line]));
  const lines = Array.from({ length: 200 }, (_, i) => `${i}番目に、${line}`);
  const warmLines = await ms(() => tokenize(lines));
  console.log(`lookup cold: ${stats(cold)}; warm: ${stats(warm)}; tokenize one ${line.length}-character line cold: ${coldLine.toFixed(0)} ms, warm: ${(warmLines / lines.length).toFixed(1)} ms`);
  assert.ok(warm[warm.length >> 1] < 50);
});
