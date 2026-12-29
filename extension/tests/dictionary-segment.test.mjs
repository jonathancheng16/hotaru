import test from 'node:test';
import assert from 'node:assert/strict';
import { service, skip } from './dictionary-packs.mjs';
import { segment } from '../src/core/segment.js';

const { tokenize, _test: { findExact } } = service;

// Checked by hand. One item per token: text, text:term when the headword differs,
// <name>, {not a word}.
const SENTENCES = [
  '<ジェンスン・ファン> は {NVIDIA} の 最高経営責任者 です {。}',
  '<田中> さん は 昨日 {、} 学校 で 友達 と 会った:会う {。}',
  '何 してん:する の {？} 早く:早い 行こう:行く よ {。}',
  'もう 食べちゃった:食べる から {、} いらない:要る {。}',
  '私 は 日本語 を 勉強 しています:する {。}',
  '彼 は 何 も 言わずに:言う 部屋 を 出て:出る いった:行く {。}',
  'お母さん に 怒られる:怒る かもしれない {。}',
  'そんな こと を 言われて:言う も 困る ん だ けど {。}',
  '雨 が 降りそう:降る だ から {、} 傘 を 持って行きなさい:持って行く {。}',
  'この 映画 は 思った:思う より 面白くなかった:面白い {。}',
  '政府 は 新しい 経済 対策 を 発表 した:する {。}',
  '東京都 では {、} 感染者 が 増えている:増える {。}',
  'ここ で はきもの:履物 を 脱いで:脱ぐ ください:くださる {。}',
  'すもも も もも:桃 も もも:桃 の うち:内',
  '橋 の 端 で 箸 を 拾った:拾う {。}',
  '<鈴木> くん:君 {、} ちょっと 待って:待つ くれる {？}',
  '<佐藤> 氏 は 会見 で {「} 責任 を 感じている:感じる {」} と 述べた:述べる {。}',
  'スマートフォン の アプリ を 使って:使う 注文 できる {。}',
  '俺 たち は 絶対に 負けられない:負ける ん だ {。}',
  '子供 の 頃 {、} よく 川 で 遊んだ:遊ぶ もの だ {。}',
  '静か な 部屋 で 本 を 読みたい:読む {。}',
  '彼女 は 歌う の が 上手 だ ね {。}',
  '今日 は 寒い ね {。} 明日 は もっと 寒く:寒い なる らしい {。}',
  'お前 {、} 誰 だ よ {？}',
  'どうして そんなに 急いでる:急ぐ の {？}',
  'あいつ に 会わなきゃ:会う よかった:良い {。}',
  '{2026} 年 {12} 月 に 東京 で 開かれた:開く 会議 に は {、} 約 {300} 人 が 参加 した:する {。}',
  '首相 は 記者団 に 対し:対する {、} 増税 は 考えていない:考える と 強調 した:する {。}',
  '信じられない:信じる {、} 本当 に 来た:来る ん だ {。}',
  'やっぱり 君 が いない:いる と だめ な ん だ よ {。}',
  '<さくら> ちゃん の お父さん は 医者 です {。}',
  '<トム・クルーズ> の 新しい 映画 を 見:見る に 行きましょう:行く {。}',
  '高すぎて:高い 買えなかった:買う {。}',
  '大丈夫 {、} 心配 しないで:する {。}',
  '俺 が やる って 言った:言う だろ {！}',
  '窓 を 開けた:開ける まま に しておいて:する ください:くださる {。}',
  '<森> さん は 森 を 歩いた:歩く {。}',
  'お客 さん が 来た:来る ので {、} お茶 を 出した:出す {。}',
  '彼 が 犯人 だ と は 思えない:思う {。}',
  '気にしなくて:気にしない いい よ {。}',
  '兄 は 大学 に 通っている:通う {。}',
  'どこ に いった:行く の {？}',
  '{「} 好き だ {」} と いった:言う {。}',
  'この 問題 を 解く の は 難しくない:難しい と 思います:思う {。}',
  'なんで こんな こと に なっちゃった:なる ん だろう {。}',
  'あの人 の こと {、} まだ 好き な ん でしょう {？}',
  'ちゃんと 説明 して:する よ {。}',
  '米国 の <トランプ> 大統領 は 関税 を 引き上げる と 発表 した:する {。}',
  '気温 が 上がる につれて {、} 氷 が 溶け:溶ける 始めた:始める {。}',
  'ほら {、} 見て:見る みろ:見る よ {。} すげえ:すごい だろ {。}',
  '先生 に 呼ばれて:呼ぶ {、} 職員室 に 行かされた:行く {。}',
  '彼 の 言う こと なんか 信じる な {。}',
  '日本銀行 は 金利 を 据え置く こと を 決めた:決める {。}',
  '電車 が 遅れた:遅れる ため {、} 会議 に 間に合わなかった:間に合う {。}',
  '<ジェンスン・ファン> 氏 は 台湾 出身 だ {。}',
  '新型コロナウイルス の 感染 が 拡大 している:する {。}',
  'とりあえず ビール で いい です か {。}',
  '<山田> <太郎> は 犯人 じゃない {。}',
  'おい {、} 待てよ:待つ {！} どこ 行く ん だ {？}',
  '私 の せい じゃない ってば {。}',
  '忘れ物 しちゃった:する {、} 取って:取る くる ね {。}',
  'ファン の 皆さん {、} ありがとうございます {。}',
  '<ドナルド・トランプ> 氏 が 再び 大統領 に なった:なる {。}',
  '彼 に 会い:会う に 行った:行く けど {、} いなかった:いる {。}',
  'お金 が ない から {、} 働かなきゃ:働く いけない {。}',
  'この 本 は 読みやすい:読む し {、} 値段 も 安い {。}',
  'いくら 言って:言う も 聞いて:聞く くれない:くれる {。}',
  'あなた の こと が 好き です {。} 付き合って:付き合う ください:くださる {。}',
  '円安 の 影響 で 輸入品 の 価格 が 上がっている:上がる {。}',
  'ご飯 を 食べながら:食べる テレビ を 見る {。}',
  '頼む から 黙ってて:黙る くれ:くれる {。}',
  '悪い けど {、} 先に 帰る わ {。}',
  'ねえ {、} 聞いてる:聞く {？}',
  'そうじゃなくて {、} こっち を 見ろ:見る {。}',
  '雨 に も 負けず:負ける {、} 風 に も 負けず:負ける {。}',
  '警察官 が 男 を 逮捕 した:する {。}',
  '気象庁 に よります:よる と {、} 台風 の 影響 で 九州 南部 では 非常 に 激しい 雨 が 降っていて:降る {、} 土砂災害 に 厳重 な 警戒 が 必要 だ という こと です {。}',
  '総務省 が 発表 した:する 消費者物価指数 は {、} 前年同月比 で {2} {.} {8} {％} 上昇 した:する {。}',
  '最高裁 は {、} 国 に 賠償 を 命じた:命じる 二審 判決 を 破棄 し:する {、} 審理 を 差し戻した:差し戻す {。}',
  '<田中> くん:君 ったら {、} また 宿題 忘れた:忘れる の {？} しょうがない なあ {。}',
  '<大谷> <翔平> 選手 が ホームラン を 打った:打つ {。}',
  '<木村> さん と <小林> さん が 結婚 する ん だ って {。}',
  '<マリア・サンチェス> さん は {、} 来日 して:する {５} 年 に なる {。}',
  'お兄ちゃん {、} 起きて:起きる {！} 遅刻 しちゃう:する よ {！}',
  '俺 に 任せとけ:任せる って {。}',
  '言われなくて:言う も わかってる:わかる {。}',
];
const show = (t) => (t.isName ? `<${t.text}>` : !t.isWord ? `{${t.text}}` : t.term === t.text ? t.text : `${t.text}:${t.term}`);
const plain = (line) => line.split(' ').map((x) => (/^[<{].*[>}]$/.test(x) ? x.slice(1, -1) : x.split(':')[0])).join('');

function assertCovers(text, tokens) {
  let at = 0;
  for (const t of tokens) {
    assert.equal(t.start, at, text);
    assert.ok(t.end > t.start, text);
    assert.equal(t.text, text.slice(t.start, t.end));
    if (t.isWord) { assert.ok(t.term && t.reading); assert.match(t.wordKey, /^ja:[^:]+:[^:ァ-ヴ]+$/); }
    at = t.end;
  }
  assert.equal(at, text.length, text);
}

test(`${SENTENCES.length} sentences of subtitle and article Japanese`, { skip }, async () => {
  assert.ok(SENTENCES.length >= 25);
  const failed = [];
  for (const line of SENTENCES) {
    const text = plain(line);
    const [tokens] = await tokenize([text]);
    assertCovers(text, tokens);
    const got = tokens.map(show).join(' ');
    if (got !== line) failed.push(`\n  want ${line}\n  got  ${got}`);
  }
  // Three are still split differently from what we want. Any other is a step back.
  const known = ['経済対策', 'ここでは', '絶対に'];
  assert.deepEqual(failed.filter((f) => !known.some((w) => f.replace(/ /g, '').includes(w))), []);
  assert.ok(failed.length <= known.length);
});

test('ファン in ジェンスン・ファン is a name, elsewhere a word', { skip }, async () => {
  const [name, word] = await tokenize(['ジェンスン・ファンは', '彼はファンだ']);
  assert.ok(name[0].isName && !name[0].isWord && !name[0].wordKey);
  assert.ok(word.some((t) => t.text === 'ファン' && t.isWord && t.wordKey === 'ja:ファン:ふぁん'));
});

test('さん after common words does not make them names', { skip }, async () => {
  for (const text of ['患者さんが来た。', 'お母さんと話す。', '皆さん、どうぞ。', '本屋さんに行く。', '店員さんに聞く。']) {
    const [tokens] = await tokenize([text]);
    assert.ok(!tokens.some((t) => t.isName), `${text} ${tokens.map(show).join(' ')}`);
  }
});

test('covers any text in order', { skip }, async () => {
  const texts = ['', ' ', '。', 'ー', 'っ', 'Hello, world 123', 'ｱｲｳ ㍿ 😀 𠮷野家で𩸽を食べた', '\n♪ ～ [音楽]\n(拍手)', 'あ'.repeat(300), 'ａｂｃ１２３円', '々', '学校'.repeat(120), 'トム・', '・ファン', 'ジョン＝スミス', 'か゛っこう'];
  const all = await tokenize(texts);
  all.forEach((tokens, i) => assertCovers(texts[i], tokens));
});

test('works with an empty dictionary', async () => {
  const tokens = await segment('田中さんは学校へ行った。', async () => new Map());
  assertCovers('田中さんは学校へ行った。', tokens);
  assert.ok(tokens.every((t) => !t.isWord));
});

test('states match lookups: a token leads back to its own senses', { skip }, async () => {
  const [tokens] = await tokenize(['彼は何も言わずに部屋を出ていった。']);
  for (const t of tokens.filter((x) => x.isWord)) {
    assert.ok((await findExact([t.term])).get(t.term)?.length);
    assert.ok((await service.sensesForWord(t.term, t.reading)).length, t.term);
  }
});

test('a verb\'s past form before a noun is the verb', { skip }, async () => {
  for (const [text, term] of [['販売までが整った巨大産業', '整う'], ['整った顔', '整う'], ['優れた作品', '優れる']]) {
    const tokens = await segment(text, findExact);
    assert.equal(tokens.find((t) => text.includes(t.text) && /^(整っ|優れ)/.test(t.text))?.term, term, text);
  }
});

test('a listed "if" form of a verb is the verb, a particle phrase does not become its verb する', { skip }, async () => {
  for (const [text, word, term] of [['出演すれば作品が広く販売され', 'すれば', 'する'], ['彼といえば', 'といえば', 'といえば']]) {
    assert.equal((await segment(text, findExact)).find((t) => t.text === word)?.term, term, text);
  }
});
