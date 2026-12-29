import test from 'node:test';
import assert from 'node:assert/strict';
import { deinflect } from '../src/core/deinflect.js';

/** surface, dictionary form, class, reasons (checked when given) */
const TABLE = [
  // past, te, negative
  ['書いた', '書く', 'v5', 'past'], ['泳いだ', '泳ぐ', 'v5', 'past'], ['話した', '話す', 'v5', 'past'], ['立った', '立つ', 'v5', 'past'], ['死んだ', '死ぬ', 'v5', 'past'],
  ['遊んだ', '遊ぶ', 'v5', 'past'], ['読んだ', '読む', 'v5', 'past'], ['取った', '取る', 'v5', 'past'], ['買った', '買う', 'v5', 'past'], ['食べた', '食べる', 'v1', 'past'],
  ['見た', '見る', 'v1', 'past'], ['した', 'する', 'vs', 'past'], ['来た', '来る', 'vk', 'past'], ['きた', 'くる', 'vk', 'past'], ['行った', '行く', 'v5', 'past'], ['いって', 'いく', 'v5', 'te-form'],
  ['書いて', '書く', 'v5', 'te-form'], ['急いで', '急ぐ', 'v5', 'te-form'], ['問うて', '問う', 'v5', 'te-form'],
  ['書かない', '書く', 'v5', 'negative'], ['買わない', '買う', 'v5', 'negative'], ['食べない', '食べる', 'v1', 'negative'], ['しない', 'する', 'vs', 'negative'], ['こない', 'くる', 'vk', 'negative'], ['来ない', '来る', 'vk', 'negative'],
  ['食べなかった', '食べる', 'v1', 'negative+past'], ['行かなくて', '行く', 'v5', 'negative+te-form'], ['食べないで', '食べる', 'v1', 'negative+te-form'],
  // polite
  ['書きます', '書く', 'v5', 'polite'], ['食べました', '食べる', 'v1', 'polite+past'], ['行きません', '行く', 'v5', 'polite+negative'], ['しませんでした', 'する', 'vs', 'polite+negative past'], ['行きましょう', '行く', 'v5', 'polite+volitional'], ['来ます', '来る', 'vk', 'polite'],
  // potential, passive, causative
  ['書ける', '書く', 'v5', 'potential'], ['読めない', '読む', 'v5', 'potential+negative'], ['食べられる', '食べる', 'v1', 'potential or passive'], ['食べれる', '食べる', 'v1', 'potential'], ['来られる', '来る', 'vk', 'potential or passive'], ['こられない', 'くる', 'vk'],
  ['書かれた', '書く', 'v5', 'passive+past'], ['言われて', '言う', 'v5', 'passive+te-form'], ['される', 'する', 'vs', 'passive'],
  ['書かせる', '書く', 'v5', 'causative'], ['食べさせる', '食べる', 'v1', 'causative'], ['させる', 'する', 'vs', 'causative'], ['来させる', '来る', 'vk', 'causative'], ['読ます', '読む', 'v5', 'causative'],
  ['書かされる', '書く', 'v5', 'causative-passive'], ['書かせられる', '書く', 'v5', 'causative+potential or passive'], ['食べさせられなかった', '食べる', 'v1', 'causative+potential or passive+negative+past'], ['させられた', 'する', 'vs'],
  // volitional, imperative, conditional
  ['行こう', '行く', 'v5', 'volitional'], ['食べよう', '食べる', 'v1', 'volitional'], ['しよう', 'する', 'vs', 'volitional'], ['来よう', '来る', 'vk', 'volitional'],
  ['行け', '行く', 'v5', 'imperative'], ['食べろ', '食べる', 'v1', 'imperative'], ['しろ', 'する', 'vs', 'imperative'], ['せよ', 'する', 'vs', 'imperative'], ['来い', '来る', 'vk', 'imperative'], ['食べなさい', '食べる', 'v1', 'imperative'], ['くれ', 'くれる', 'v1', 'imperative'],
  ['行けば', '行く', 'v5', 'conditional'], ['食べれば', '食べる', 'v1', 'conditional'], ['すれば', 'する', 'vs', 'conditional'], ['来れば', '来る', 'vk', 'conditional'], ['飲んだら', '飲む', 'v5', 'conditional'], ['行きゃ', '行く', 'v5', 'conditional'], ['食べりゃ', '食べる', 'v1', 'conditional'],
  // たい, すぎる, そう and friends
  ['食べたい', '食べる', 'v1', '-tai'], ['行きたくなかった', '行く', 'v5', '-tai+negative+past'], ['飲みすぎた', '飲む', 'v5', '-sugiru+past'], ['降りそう', '降る', 'v5', '-sou'], ['読みやすい', '読む', 'v5', '-yasui'], ['食べながら', '食べる', 'v1', 'while'], ['食べたがる', '食べる', 'v1', '-tagaru'],
  // ている and contractions
  ['食べている', '食べる', 'v1', 'progressive'], ['していた', 'する', 'vs', 'progressive+past'], ['見てる', '見る', 'v1', 'progressive'], ['読んでない', '読む', 'v5', 'progressive+negative'], ['降っていて', '降る', 'v5', 'progressive+te-form'], ['してん', 'する', 'vs'], ['しとる', 'する', 'vs', 'progressive'],
  ['食べちゃった', '食べる', 'v1', '-te shimau+past'], ['飲んじゃう', '飲む', 'v5', '-te shimau'], ['忘れてしまった', '忘れる', 'v1', '-te shimau+past'], ['寝ちまった', '寝る', 'v1'], ['買っといた', '買う', 'v5', '-te oku+past'], ['読んどく', '読む', 'v5', '-te oku'], ['しておいて', 'する', 'vs', '-te oku+te-form'], ['持ってった', '持つ', 'v5'],
  // なければ, なきゃ, ず, ぬ
  ['行かなければ', '行く', 'v5', 'negative+conditional'], ['行かなきゃ', '行く', 'v5', 'negative+conditional'], ['しなくちゃ', 'する', 'vs', 'negative+conditional'], ['言わずに', '言う', 'v5', 'negative'], ['せず', 'する', 'vs', 'negative'], ['知らぬ', '知る', 'v5', 'negative'], ['知らん', '知る', 'v5', 'negative'], ['知らねえ', '知る', 'v5', 'negative+slang'], ['食べまい', '食べる', 'v1'],
  // honorific irregulars
  ['くださいます', 'くださる', 'v5', 'polite'], ['ください', 'くださる', 'v5', 'imperative'], ['なさいませ', 'なさる', 'v5'], ['ございます', 'ござる', 'v5', 'polite'], ['いらっしゃいます', 'いらっしゃる', 'v5', 'polite'], ['おっしゃった', 'おっしゃる', 'v5', 'past'], ['いらした', 'いらっしゃる', 'v5', 'past'],
  // adjectives
  ['高かった', '高い', 'adj-i', 'past'], ['高くない', '高い', 'adj-i', 'negative'], ['高くなかった', '高い', 'adj-i', 'negative+past'], ['高くて', '高い', 'adj-i', 'te-form'], ['高ければ', '高い', 'adj-i', 'conditional'], ['早く', '早い', 'adj-i', 'adverb'], ['高そう', '高い', 'adj-i', '-sou'], ['高すぎる', '高い', 'adj-i', '-sugiru'], ['よさそう', 'よい', 'adj-i', '-sou'], ['なさそう', 'ない', 'adj-i', '-sou'], ['寒がる', '寒い', 'adj-i', '-garu'], ['高さ', '高い', 'adj-i', 'noun'], ['すげえ', 'すごい', 'adj-i', 'slang'], ['うるせえ', 'うるさい', 'adj-i', 'slang'],
  // nouns with する, na- and no-adjectives, ずる
  ['勉強していました', '勉強', 'suru-noun', 'suru+progressive+polite+past'], ['勉強できない', '勉強', 'suru-noun'], ['静かな', '静か', 'adj-na', 'na-adjective'], ['静かだった', '静か', 'adj-na', 'na-adjective'], ['静かじゃない', '静か', 'adj-na', 'na-adjective+negative'], ['静かではありません', '静か', 'adj-na'], ['本当の', '本当', 'adj-no', 'no-adjective'], ['信ずれば', '信ずる', 'vz', 'conditional'], ['論じない', '論ずる', 'vz', 'negative'],
];

test(`${TABLE.length} conjugated forms`, () => {
  assert.ok(TABLE.length >= 80);
  const failed = [];
  for (const [surface, term, cls, reasons] of TABLE) {
    const hits = deinflect(surface).filter((d) => d.term === term && d.rules.includes(cls));
    if (!hits.length) failed.push(`${surface} -> ${term} (${cls}) missing`);
    else if (reasons && !hits.some((h) => h.reasons.join('+') === reasons)) failed.push(`${surface}: ${hits.map((h) => h.reasons.join('+')).join(' / ')} instead of ${reasons}`);
  }
  assert.deepEqual(failed, []);
});

test('forms that must not match', () => {
  for (const [surface, term, cls] of [
    ['食べった', '食べる', 'v1'], ['書きる', '書く', 'v5'], ['行いた', '行く', 'v5'], ['書いで', '書く', 'v5'], ['泳いて', '泳ぐ', 'v5'], ['食べらない', '食べる', 'v1'], ['高いて', '高い', 'adj-i'],
    ['高ない', '高い', 'adj-i'], ['静かい', '静か', 'adj-na'], ['飲むた', '飲む', 'v5'], ['見いた', '見る', 'v1'], ['書くない', '書く', 'v5'], ['読みて', '読む', 'v5'], ['書た', '書く', 'v5'], ['書たい', '書く', 'v5'], ['食べせる', '食べる', 'v1'], ['すない', 'する', 'vs'], ['くない', 'くる', 'vk'], ['書かた', '書く', 'v5'],
  ]) {
    assert.ok(!deinflect(surface).some((d) => d.term === term && d.rules.includes(cls)), `${surface} must not give ${term}`);
  }
});

test('the text itself comes first, unchanged', () => {
  assert.deepEqual(deinflect('学校')[0], { term: '学校', rules: [], reasons: [] });
  assert.ok(deinflect('').length <= 1);
});

test('speed', () => {
  const words = ['食べさせられなかった', '学校', '行っちゃった', 'とって', '勉強していました'];
  for (let i = 0; i < 5000; i++) deinflect(words[i % 5]);
  const t = performance.now();
  for (let i = 0; i < 10000; i++) deinflect(words[i % 5]);
  const each = (performance.now() - t) / 10;
  console.log(`deinflect: ${each.toFixed(1)} µs each`);
  assert.ok(each < 200);
});
