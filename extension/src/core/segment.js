// Splits Japanese text into words for colouring: a lattice of dictionary words, conjugated forms,
// particles, names and unknown runs, and the cheapest path through it. Costs behave like negative
// log probabilities: lower is likelier. Pure: the dictionary is reached only through findExact.

import { deinflect, REMOVABLE } from './deinflect.js';
import { accepts, preference, reasonPenalty, makesNewVerb, isRedirected, isKana, wordKey } from './dictionary.js';

const MAX_WORD = 16;

// ---- closed classes -------------------------------------------------------------------------
// Particles and copula: cost, class, and the dictionary form when it differs.
// P = after a noun phrase, F = sentence-final or clause particle, C = copula / auxiliary.
const FUNCTION_WORDS = new Map(); // word -> [{cls, cost, term}]
const fn = (cls, list) => {
  for (const item of list.split(' ')) {
    const [word, cost, term = word] = item.split(':');
    if (!FUNCTION_WORDS.has(word)) FUNCTION_WORDS.set(word, []);
    FUNCTION_WORDS.get(word).push({ cls, cost: +cost, term });
  }
};
fn('P', 'は:1 が:1 を:.5 に:1 で:1.4 と:1.4 も:1.2 の:.8 へ:1.8 や:2.5 から:1.4 まで:1.4 より:2 だけ:1.8 しか:2 ほど:2.5 くらい:2 ぐらい:2 など:1.8 ばかり:2.3 こそ:2.3 さえ:2.8 すら:3 って:2 とか:2 なんて:2.4 なんか:2.6 ずつ:2.5 として:2.2 について:2 によって:2 による:2.2 により:2.4 につれて:2.2 に対して:2 にとって:2 において:2.2 における:2.2 には:3.4 では:3.2 とは:3.6 への:3.6');
fn('F', 'か:1.6 ね:1.6 よ:1.6 な:2.2 わ:3 ぞ:2.6 ぜ:2.6 さ:3.4 の:2.2 けど:1.5 けれど:1.6 けれども:1.8 が:2.6 し:3 ので:1.4 のに:2 から:1.4 と:2.2 なあ:2.6 なぁ:2.6 ねえ:2.8 ねぇ:2.8 よね:2.6 かな:2 かしら:2.4 っけ:2.4 もん:2.8 もの:3.6 って:2.4 ば:6 かも:2.6');
fn('C', 'だ:1 です:1 だった:1.4:だ でした:1.4:です だろう:1.6 でしょう:1.6 でしょ:2 だろ:2.2 じゃ:2.2 なら:2 だったら:2.4:だ な:1.2 らしい:2 みたい:2 よう:2.2 そう:3.4 ん:1.6 じゃない:3.4 はず:2.4 べき:2.4 であろう:2:だ である:2:だ であり:2.4:だ であった:2.4:だ っす:3 っぽい:2.5');

// Verbs that lean on a て-form. Written in kana they are these words and no others: 出ていった is 行く, not 要る.
const TE_HELPERS = { いく: '行く', くる: '来る', みる: '見る', くれる: '呉れる', もらう: '貰う', あげる: '上げる', やる: '遣る', くださる: '下さる', いただく: '頂く', ほしい: '欲しい' };

// Normally kanji, but just as natural in kana; without this とき would lose to forms of 解く.
const PLAIN_KANA = { とき: '時', ところ: '所', ひと: '人', うち: '内', ほう: '方', なか: '中', まえ: '前', あと: '後', いま: '今', ほか: '他', わたし: '私', ぼく: '僕', おれ: '俺', かれ: '彼', きょう: '今日', きのう: '昨日', あした: '明日' };

// Conjunctions that open a sentence; after a noun they are だ + から and so on.
const OPENERS = new Set(['だから', 'だが', 'だけど', 'だけれど', 'だって', 'でも', 'では', 'なのに', 'なので', 'ところで', 'とはいえ', 'ですが', 'ですから']);

const HONORIFICS = ['さん', '氏', 'くん', '君', 'ちゃん', '様', 'さま', '殿'];
// Frequent family names. JMdict has almost none, and some are also ordinary words (森, 林).
const SURNAMES = new Set(('佐藤 鈴木 高橋 田中 大谷 羽生 藤沢 黒澤 宮沢 浜田 水谷 三木 村井 森山 白石 橋田 沢田 西野 本間 柏木 相沢 桜木 夏目 伊藤 渡辺 渡邊 渡邉 山本 中村 小林 加藤 吉田 山田 佐々木 山口 松本 井上 木村 林 斎藤 斉藤 齋藤 清水 山崎 森 池田 橋本 阿部 石川 山下 中島 石井 小川 前田 岡田 長谷川 藤田 後藤 近藤 村上 遠藤 青木 坂本 福田 太田 西村 藤井 岡本 藤原 金子 三浦 中野 中川 原田 松田 竹内 小野 田村 中山 和田 石田 森田 上田 原 内田 柴田 酒井 宮崎 横山 高木 安藤 宮本 大野 小島 工藤 谷口 今井 高田 丸山 増田 杉山 村田 大塚 新井 小山 平野 藤本 河野 上野 野口 武田 松井 千葉 菅原 岩崎 久保 木下 佐野 野村 松尾 市川 菊地 菊池 杉本 古川 大西 島田 水野 桜井 高野 吉川 山内 西田 飯田 西川 小松 北村 安田 五十嵐 川口 平田 関 中田 服部 東 岩田 土屋 川崎 福島 本田 樋口 秋山 田口 永井 中西 川上 吉村 石原 松岡 馬場 森本 矢野 浅野 大島 松下 星野 岡 岡崎 小池 堀 内藤 荒木 熊谷 黒田 大久保 永田 川村 野田 田辺 松村 荒井 堀内 尾崎 望月 片山 早川 小田 菅 菅野 岸田 安倍 麻生 石破 高市 小泉 孫 柳 宮田 黒木 早坂 桐生 神崎 結城 西園寺').split(' '));

const isKanji = (c) => /[\u3400-\u9fff\uf900-\ufaff々〆ヶ]/.test(c);
const typeSlow = (c) => {
  if (/[ぁ-ゖゝゞ]/.test(c)) return 'hira';
  if (/[ァ-ヺヽヾー]/.test(c)) return 'kata';
  if (isKanji(c) || /[\ud840-\ud87f\udc00-\udfff]/.test(c)) return 'kanji';
  if (/[0-9０-９]/.test(c)) return 'digit';
  if (/[A-Za-zＡ-Ｚａ-ｚÀ-ÿ]/.test(c)) return 'latin';
  return 'other';
};

const TYPES = new Array(65536);
const typeOf = (c) => { const k = c.charCodeAt(0); return TYPES[k] ??= typeSlow(c); };

// ---- costs ----------------------------------------------------------------------------------
const CLASS = new WeakMap();
function classOf(light) { let c = CLASS.get(light); if (!c) CLASS.set(light, c = classSlow(light)); return c; }
function classSlow(light) {
  const { pos, rules } = light;
  const has = (...codes) => codes.some((c) => pos.includes(c));
  if (rules.includes('adj-i')) return 'ADJ';
  if (rules.length) return 'V';
  if (light.dict !== 'jitendex') {
    if (pos.some((p) => /^(副|接|感|連体)/.test(p))) return pos.some((p) => p.startsWith('連体')) ? 'DET' : 'ADV';
    if (pos.length && pos.every((p) => /接尾|造語成分（後）/.test(p))) return 'SUF';
    if (pos.length && pos.every((p) => /接頭|造語成分/.test(p))) return 'PRE';
    if (pos.length && pos.every((p) => /助/.test(p))) return 'GRAM';
    return 'N';
  }
  if (has('n', 'pn', 'adj-na', 'num', 'vs')) return 'N';
  if (has('adj-pn', 'adj-f')) return 'DET';
  if (has('adv', 'adv-to', 'conj', 'int')) return 'ADV';
  if (has('ctr')) return 'CTR';
  if (has('suf', 'n-suf')) return 'SUF';
  if (has('pref', 'n-pref')) return 'PRE';
  if (has('prt', 'aux', 'cop', 'aux-v', 'aux-adj')) return 'GRAM';
  if (has('exp')) return 'EXP';
  return 'N';
}

/** How surprising the word itself is, before its neighbours are considered. */
function wordCost(light, source, form) {
  const tail = form.reasons.at(-1);
  let cost = light.score >= 200 ? 5.5 : light.score > 0 ? 6.5 : light.score > -100 ? 8.5 : 12;
  if (light.dict !== 'jitendex' && !light.level) cost = 9;
  cost -= light.level === 3 ? 2 : light.level * 0.7;
  if (light.tag) cost += 1.5;
  if (light.term === 'される' || light.term === 'させる') cost += 3; // 許可された is する
  if (isRedirected(light)) cost += 3;
  const written = form.term;
  if (!tail && PLAIN_KANA[written] === light.term) return 4;
  if (source === 'し' && light.term === 'する') return 4; // 破棄し、
  // The others spelled like it, 家 (うち) next to 内, may only come close.
  const usual = !tail && PLAIN_KANA[written] ? 4.5 : 0;
  if (isKana(written) && !isKana(light.term) && !light.kana) {
    // Kana for a word normally written in kanji: short ones are nearly always something else.
    cost += written.length === 1 ? 9 : written.length === 2 ? (form.reasons.length ? 2 : 3.5) : 2.5;
  } else if (/[ァ-ヶ]/.test(written) && !/[ァ-ヶ]/.test(light.term) && !light.spellings) cost += 3.5;
  else if (/^[ァ-ヶー]+$/.test(light.term) && /^[ぁ-ゖ]/.test(written)) cost += 4;
  if (!tail && source.length >= 3 && isKana(source) && light.term === source) cost -= 1;
  if (source.length === 1) cost += isKana(source) ? 6 : 1;
  cost += form.reasons.length * 0.25;
  if (tail === 'stem') cost += source.length === 1 && isKana(source) ? 0.5 : isKana(source) ? 2 : 1;
  if (form.reasons[0] === 'imperative' || tail === 'imperative') cost += source.endsWith('なさい') || source.endsWith('ませ') ? 0 : 3;
  if (tail === 'literary' || tail === '-te wa') cost += 5;
  if (form.reasons.includes('potential')) cost += 0.8;
  if (form.reasons.includes('-te aru')) cost += 1.2;
  if (form.reasons.includes('causative') && !source.includes('せ')) cost += 1.5; // short causative 書かす
  if (/^ね[えぇー]$/.test(source) && form.reasons.length) cost += 2;
  if (form.reasons.includes('slang') || form.reasons.includes('noun')) cost += 1.5;
  if (tail === 'negative' && /[んずぬ]$/.test(source)) cost += source.endsWith('ん') && !source.endsWith('ません') ? 3 : 1;
  if (tail === 'progressive' && /[てで]ん$/.test(source)) cost += 1.5;
  if (light.pos.includes('exp') && isKana(source) && !(light.common && light.term === source)) cost += source.length <= 3 ? 3 : 1;
  // Phrases such as 雨が降る are easier to learn as their words.
  // An accent or level means it is used as a word of its own (間に合う).
  if (light.pos.includes('exp') && !light.level && !light.accents.length && /[^ぁ-ゖ][がをにはのと][^ぁ-ゖ]/.test(light.term)) cost += 5;
  if (usual && cost < usual) cost = usual;
  if (source === 'といった' || source === 'といって') cost += 4;
  if (written === 'いる' && /^い[っら]/.test(source)) cost += source[1] === 'っ' ? 3 : 0;
  return cost;
}

/** State of a conjugated form, which decides what may follow. */
function verbClass(source, form, cls) {
  const tail = form.reasons.at(-1);
  if (!tail) return cls === 'EXP' ? 'EXP' : 'FIN';
  if (tail === 'stem') return 'STEM';
  if (tail === 'te-form') return 'TE';
  if (tail === 'adverb' || tail === 'conditional' || tail === '-tari' || tail === 'while') return 'CONN';
  if (tail === '-sou' || tail === '-gachi' || tail === 'noun') return 'N';
  return 'FIN';
}

// Cost of putting two classes side by side; anything missing costs nothing.
const PAIRS = {
  BOS: { P: 6, C: 5, F: 6, SUF: 5, CTR: 4, GRAM: 4 },
  N: { N: 1.2, ADV: 1.5, FIN: 0.8, TE: 0.8, STEM: 1, DET: 2, GRAM: 3, PRE: 1.5, UNK: 1.5, NAME: 1.5, P: -0.5 },
  NAME: { HON: -3, N: 1.5, NAME: 6, FIN: 2, P: -0.5 },
  HON: { N: 2, FIN: 1.5, NAME: 2, P: -0.5 },
  NUM: { CTR: -4, N: -0.5, SUF: -1, P: 1 },
  CTR: { N: 1, NUM: 1, CTR: 2 },
  PRE: { P: 6, F: 6, C: 6, EOS: 5, FIN: 1.5, STEM: 1.5, TE: 1.5, N: -1.5, ADV: 4, DET: 5 },
  DET: { N: -1, ADV: 3, P: 5, F: 4, C: 1.5, EOS: 3, SUF: 2, FIN: 2, STEM: 2 },
  ADV: { P: 0.8, SUF: 4, CTR: 3 },
  FIN: { P: 1.5, C: 0.3, F: -0.5, SUF: 5, CTR: 4, FIN: 2, STEM: 2, TE: 2, PRE: 1.5, ADV: 1.5, N: 0.3 },
  STEM: { N: 1.5, F: 4, C: 4, P: 1.5, FIN: 0.5, STEM: 1.5, TE: 1, ADV: 2, SUF: 1.5, CTR: 4, EOS: 1.5, DET: 3, UNK: 3 },
  TE: { P: 0.8, C: 3, F: 1, FIN: -0.7, TE: -0.5, STEM: 0.3, N: 1, SUF: 5, CTR: 4 },
  P: { P: 1, F: 1.5, C: 2, SUF: 5, CTR: 4, HON: 6, GRAM: 2 },
  F: { P: 2.5, F: 0.8, C: 2, SUF: 5, CTR: 4, HON: 6, GRAM: 2, N: 1 },
  C: { P: 1, F: -0.5, C: 1, SUF: 5, CTR: 4, HON: 6, N: 0.8 },
  SUF: { SUF: 1.5, N: 1, P: -0.3 },
  EXP: { SUF: 4, CTR: 4 },
  UNK: { UNK: 2, N: 1.5, HON: -2, SUF: 0, FIN: 1.5 },
  GRAM: { SUF: 4, CTR: 4 },
};
// Other joining forms (早く, 行けば) take the same neighbours as the て-form.
PAIRS.CONN = PAIRS.TE;
for (const row of Object.values(PAIRS)) if (row.TE !== undefined) row.CONN = row.TE;
const pairCost = (a, b) => PAIRS[a]?.[b] ?? 0;
// Without a preceding noun a suffix or counter reading is unlikely.
const AFTER_NOUN = new Set(['N', 'NAME', 'HON', 'NUM', 'CTR', 'SUF', 'UNK', 'STEM']);

const CLASS_LIST = [...new Set(['EOS', 'V', 'ADJ', 'CONN', 'GRAM', 'EXP', ...Object.keys(PAIRS), ...Object.values(PAIRS).flatMap((r) => Object.keys(r))])];
const CLASS_COUNT = CLASS_LIST.length;
const CLASS_ID = Object.fromEntries(CLASS_LIST.map((c, i) => [c, i]));
const PAIR = Float64Array.from({ length: CLASS_COUNT ** 2 }, (_, i) => pairCost(CLASS_LIST[Math.floor(i / CLASS_COUNT)], CLASS_LIST[i % CLASS_COUNT]));
const AFTER_NOUN_ID = CLASS_LIST.map((c) => AFTER_NOUN.has(c));
const { SUF, CTR, HON, STEM, NAME, N: NOUN, UNK, TE, FIN, C: COP, BOS, EOS } = CLASS_ID;

// ---- names ----------------------------------------------------------------------------------
// ジェンスン・ファン, ジャン＝ポール・サルトル
// People whose name is also a common noun, when a word for the person follows.
const NOTED_NAME = /トランプ(?=(?:前|次期)?(?:米)?大統領|氏|政権|さん)/g;
const DOTTED_NAME = /[ァ-ヺー]+(?:[・･＝][ァ-ヺー]+)+/g;

/** Katakana joined by ・ is a name unless the dictionary knows the whole, or every part as a common word. */
async function dottedNames(text, findExact) {
  const runs = [...text.matchAll(DOTTED_NAME)];
  const noted = [...text.matchAll(NOTED_NAME)].map((m) => ({ start: m.index, end: m.index + m[0].length, light: null }));
  if (!runs.length) return noted;
  const parts = runs.map((m) => m[0].split(/[・･＝]/));
  const known = await findExact(runs.flatMap((m, i) => [m[0], parts[i].join(''), ...parts[i]]));
  const common = (w) => known.get(w)?.some((l) => (l.common || l.score > 0) && l.term === w);
  const found = runs.flatMap((m, i) => {
    const start = m.index, end = start + m[0].length;
    const exact = known.get(m[0]) ?? known.get(parts[i].join(''));
    const honorific = HONORIFICS.some((h) => text.startsWith(h, end));
    if (exact && !honorific) return [{ start, end, light: exact[0] }];
    if (!honorific && parts[i].every(common)) return []; // ニュース・スポーツ is a list
    return [{ start, end, light: null }];
  });
  // ドナルド・トランプ氏 is already covered by the longer run.
  return [...found, ...noted.filter((x) => !found.some((f) => x.start < f.end && f.start < x.end))].sort((a, b) => a.start - b.start);
}

// ---- lattice --------------------------------------------------------------------------------
const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter('ja', { granularity: 'word' }) : null;
const NEVER_FIRST = /[ぁぃぅぇぉゃゅょゎっんーァィゥェォャュョヮッンヽゝ]/;
const formCache = new Map();
function formsOf(source) {
  let forms = formCache.get(source);
  if (!forms) {
    forms = deinflect(source, true);
    if (formCache.size > 20000) formCache.clear();
    formCache.set(source, forms);
  }
  return forms;
}

function wordToken(text, start, end, light) {
  return { text: text.slice(start, end), start, end, isWord: true, term: light.term, reading: light.reading, wordKey: wordKey(light.term, light.reading) };
}

// ---- what each piece of text can be ----------------------------------------------------------
// The same pieces come back all the time, and what the dictionaries say about a piece does not depend on
// the text around it. So it is worked out once and kept: `null` = no word, DEAD = no word starts like this.
const DEAD = Symbol('no word starts like this');
const MEMO_LIMIT = 100_000; // pieces in each of the two halves
const FIXED_TERMS = [...new Set([...HONORIFICS, ...[...FUNCTION_WORDS.values()].flat().map((f) => f.term), '降る', 'いう', 'いく', '通う'])]; // the last four: HOMOGRAPHS

/** One for each choice of dictionaries. When the newer half is full, the older half is dropped. */
export function createMemo(limit = MEMO_LIMIT) {
  let young = new Map(), old = new Map();
  const set = (source, entry) => {
    if (young.size >= limit) { old = young; young = new Map(); }
    young.set(source, entry);
  };
  return {
    fixed: null, // rows of FIXED_TERMS, once loaded
    particles: new Map(), // function word -> its row
    extra: new Map(), // rows of the few terms asked for outside the pieces
    set,
    get(source) {
      let entry = young.get(source);
      if (entry === undefined && (entry = old.get(source)) !== undefined) set(source, entry);
      return entry;
    },
  };
}
const MEMOS = new WeakMap(); // findExact -> memo
function memoOf(findExact) {
  let memo = MEMOS.get(findExact);
  if (!memo) MEMOS.set(findExact, (memo = createMemo(findExact.memoLimit)));
  return memo;
}

/** Dictionary forms this piece may stand for. */
function allForms(source) {
  const type = typeOf(source[source.length - 1]);
  return type === 'hira' ? formsOf(source) : [{ term: source, rules: [], reasons: [] }, ...(type === 'kanji' ? formsOf(source).slice(1) : [])];
}

/** The best word for each class. `penalty` is for a piece cut out of a longer run of katakana. */
function bestOf(words, penalty) {
  const best = {};
  for (const w of words) {
    const { cls, value, light } = w, cost = w.cost + penalty;
    const old = best[cls];
    if (!old || cost < old.cost - 1e-9 || (cost < old.cost + 0.5 && value > old.value)) best[cls] = { cls, cost, value, light };
    // Counters are usually tagged as nouns too.
    if (cls === 'N' && light.pos.some((p) => p === 'ctr' || p === 'n-suf' || p === 'suf')) {
      const other = light.pos.includes('ctr') ? 'CTR' : 'SUF';
      if (!best[other] || cost < best[other].cost) best[other] = { cls: other, cost, value, light };
    }
  }
  return Object.values(best);
}

/** Everything the dictionaries know about one piece, whatever stands around it. */
function describe(source, forms, found) {
  const rows = found.get(source);
  const helpers = [], words = [];
  const direct = forms.some((f) => f.rules.length && !makesNewVerb(f.reasons) && found.get(f.term)?.some((l) => l.common && accepts(l, f.rules)))
    || rows?.some((l) => l.common && l.rules.length);
  // 整った is also listed by itself, as the form used before a noun. It is still 整う: one word to learn.
  const pastVerb = forms.some((f) => f.reasons.includes('past') && found.get(f.term)?.some((l) => accepts(l, f.rules) && classOf(l) === 'V'));
  // すれば is listed as a set phrase too, but it is only する. による and といえば keep their own entry.
  let ifVerb;
  for (const f of forms) {
    // といえば and そうすれば say more than their verb does.
    if (ifVerb || f.reasons.length !== 1 || f.reasons[0] !== 'conditional' || /^(と|に|そう|こう|ああ|どう)/.test(source)) continue;
    // Of verbs spelled alike (する, 刷る, 擦る), the usual one.
    ifVerb = found.get(f.term)?.filter((l) => accepts(l, f.rules) && classOf(l) === 'V' && !l.pos.includes('exp'))
      .reduce((a, b) => (!a || preference(b, f.term) > preference(a, f.term) ? b : a), null);
  }
  const type = typeOf(source[0]);
  for (const form of forms) {
    const listed = found.get(form.term);
    if (!listed) continue;
    const derived = direct && form.term !== 'する' && makesNewVerb(form.reasons) ? 2.5 : 0;
    const helper = type === 'hira' && TE_HELPERS[form.term];
    if (helper) {
      const light = listed.find((l) => (l.term === helper || l.spellings?.includes(helper) || l.term === form.term) && accepts(l, form.rules));
      if (light) helpers.push({ cls: verbClass(source, form, 'V'), cost: 2.5 + form.reasons.length * 0.25, light });
    }
    for (const light of listed) {
      if (!accepts(light, form.rules)) continue;
      if (pastVerb && !form.reasons.length && light.pos.length && light.pos.every((p) => p === 'adj-f')) continue;
      // A second dictionary only helps where the first knows nothing.
      const base = classOf(light);
      const inflects = base === 'V' || base === 'ADJ';
      const cls = form.reasons.length || inflects ? verbClass(source, form, base) : base;
      if (cls === 'GRAM' && FUNCTION_WORDS.has(source)) continue;
      words.push({ cls, cost: wordCost(light, source, form) + derived, value: preference(light, form.term) - reasonPenalty(form.reasons), light });
    }
  }
  if (!rows && !helpers.length && !words.length) return null;
  return { rows, helpers, best: bestOf(words, 0), words: type === 'kata' ? words : null, ifVerb: ifVerb || null };
}

const NEVER_CUT = /[ゃゅょぁぃぅぇぉャュョァィゥェォー]/; // never cut inside a syllable

/** The pieces of one stretch, and those that still have to be looked up. */
function piecesOf(text, from, to, findExact, memo) {
  const { mayHave, mayBegin } = findExact;
  const n = to - from;
  const types = [], starts = [], spans = [];
  for (let i = 0; i < n; i++) types.push(typeOf(text[from + i]));
  let missing = null;
  for (let i = 0; i < n; i++) {
    const c = text[from + i];
    if (types[i] === 'digit' || (types[i] === 'latin' && i && types[i - 1] === 'latin') || (i && c !== 'っ' && c !== 'ん' && NEVER_FIRST.test(c))) { starts.push(null); continue; }
    const own = [];
    starts.push(own);
    for (let j = i + 1, last = Math.min(n, i + MAX_WORD); j <= last; j++) {
      if (types[j - 1] === 'digit') break;
      const source = text.slice(from + i, from + j);
      let entry = memo.get(source);
      if (entry === DEAD) break;
      // A character no ending can remove stays in the dictionary form, so some word has to begin like this.
      if (entry === undefined && mayBegin && j - i > 1 && !REMOVABLE.has(source[j - i - 1]) && !mayBegin(source.slice(0, 6))) { memo.set(source, DEAD); break; }
      if (j < n && NEVER_CUT.test(text[from + j])) continue;
      if (types[j - 1] === 'latin' && j < n && types[j] === 'latin') continue;
      if (entry === null) continue;
      if (entry === undefined) {
        let forms = allForms(source);
        if (mayHave) forms = forms.filter((f) => mayHave(f.term));
        if (!forms.length) { memo.set(source, null); continue; }
        entry = { source, forms };
        (missing ??= []).push(entry);
      }
      const span = { i, j, source, entry };
      own[j - i] = span;
      spans.push(span);
    }
  }
  return { n, types, starts, spans, missing };
}

/** Looks up what is missing. Afterwards every span has its description, or null. */
async function complete(pieces, findExact, memo) {
  const { missing, spans } = pieces;
  const terms = new Set();
  for (const m of missing ?? []) for (const f of m.forms) terms.add(f.term);
  const [found, fixed] = await Promise.all([findExact([...terms]), memo.fixed ?? findExact(FIXED_TERMS)]);
  memo.fixed = fixed;
  for (const m of missing ?? []) memo.set(m.source, (m.done = describe(m.source, m.forms, found)));
  for (const span of spans) if (span.entry.forms) span.entry = span.entry.done;
}

/** Every term that this stretch asks the dictionaries for: forms of all its pieces, particles and titles. */
function termsOf(text, from, to, types) {
  const n = to - from, terms = new Set();
  for (let i = 0; i < n; i++) {
    for (const [, table] of functionWordsAt(text, from + i, to)) for (const f of table) terms.add(f.term);
    if (types[i] === 'digit' || (types[i] === 'latin' && i && types[i - 1] === 'latin')) continue;
    const c = text[from + i];
    if (i && c !== 'っ' && c !== 'ん' && NEVER_FIRST.test(c)) continue;
    for (let j = i + 1; j <= Math.min(n, i + MAX_WORD) && types[j - 1] !== 'digit'; j++) {
      if ((j < n && NEVER_CUT.test(text[from + j])) || (types[j - 1] === 'latin' && j < n && types[j] === 'latin')) continue;
      for (const f of allForms(text.slice(from + i, from + j))) terms.add(f.term);
    }
  }
  for (const h of HONORIFICS) if (text.includes(h, from)) terms.add(h);
  return terms;
}

/**
 * Best path over one stretch of Japanese without punctuation.
 * @param {Set<string>} wanted gets the terms whose rows are not loaded; then the answer can't be used yet
 */
function solve(text, from, to, { n, types, starts, spans }, memo, hints, afterName, wanted) {
  let terms = null;
  const asked = (term) => (terms ??= termsOf(text, from, to, types)).has(term);
  /** Dictionary rows of the word at [a, b) of the stretch. */
  const rowsOf = (word, a, b) => {
    if (starts[a] && !(b < n && NEVER_CUT.test(text[from + b]))) return starts[a][b - a]?.entry?.rows;
    // Seldom: not a piece by itself, but another piece may be a form of it.
    if (!asked(word)) return undefined;
    if (!memo.extra.has(word)) wanted.add(word);
    return memo.extra.get(word);
  };

  const edges = Array.from({ length: n + 1 }, () => []); // by end
  const push = (i, j, cls, cost, extra) => {
    // The browser's own word breaker is a weak second opinion.
    if (hints && !(hints.has(from + i) && hints.has(from + j))) cost += 0.6;
    edges[j].push({ i, j, cls, cost, light: extra?.light, word: extra?.word, fn: extra?.fn, afterTe: extra?.afterTe === true, name: extra?.name === true, given: extra?.given === true });
  };

  for (const { i, j, source, entry } of spans) {
    if (!entry) continue;
    if (i) for (const h of entry.helpers) push(i, j, h.cls, h.cost, { light: h.light, afterTe: true });
    let { best } = entry;
    if (types[i] === 'kata' && ((i && types[i - 1] === 'kata') || (j < n && types[j] === 'kata' && types[j - 1] === 'kata'))) best = bestOf(entry.words, j - i <= 2 ? 5 : 2);
    // The つ of ２つの is a counter, not the start of 角 (つの).
    const kanaCounter = i && j - i === 1 && types[i] === 'hira' && types[i - 1] === 'digit';
    // A lone kana between punctuation is an interjection (え、).
    for (const { cls, cost, light } of best) {
      // Split and weighed as the phrase it is listed as, but learnt as the verb.
      const phrase = entry.ifVerb && light.term === source && light.pos.length && light.pos.every((p) => p === 'exp' || p === 'conj');
      push(i, j, cls, n === 1 && cls === 'ADV' ? cost - 4 : cls === 'CTR' && kanaCounter ? cost - 4 : cost, { light: phrase ? entry.ifVerb : light, word: source });
    }
  }

  for (let i = 0; i < n; i++) {
    for (const [word, table] of functionWordsAt(text, from + i, to)) {
      for (const { cls, cost, term } of table) push(i, i + word.length, cls, cost, { fn: term });
    }
    // Unknown runs: anything the dictionary does not cover still needs a path.
    let j = i + 1;
    while (j < n && types[j] === types[i]) j++;
    const runStart = !i || types[i - 1] !== types[i];
    if (types[i] === 'digit') { if (runStart) push(i, j, 'NUM', 2, {}); continue; }
    if (types[i] === 'kata' || types[i] === 'latin' || types[i] === 'other') { if (runStart) push(i, j, 'UNK', 9 + (j - i) * 0.4, {}); }
    push(i, i + (text.codePointAt(from + i) > 0xffff ? 2 : 1), 'UNK', types[i] === 'hira' ? 11 : 13, {});
    if (types[i] === 'kanji') {
      for (let k = i + 1; k <= Math.min(j, i + 4); k++) {
        const word = text.slice(from + i, from + k);
        if (SURNAMES.has(word) && k - i > 1) {
          push(i, k, 'NAME', rowsOf(word, i, k)?.some((l) => l.common) ? 8 : 4.5, { name: true });
          // 大谷翔平: one to three more kanji that end the run or stand before a title are the given name.
          for (let g = k + 1; g <= Math.min(j, k + 3); g++) {
            const given = text.slice(from + k, from + g);
            if ((g === j || /^(選手|議員|監督|首相|社長|容疑者|被告|氏|君|様)/.test(text.slice(from + g))) && !rowsOf(given, k, g)?.some((l) => l.common)) push(k, g, 'NAME', 5, { name: true, given: true });
          }
        }
        // A whole word to the browser but not to us: a place, a name or a rare compound.
        else if (hints && k - i > 1 && hints.has(from + i) && hints.has(from + k) && hints.next.get(from + i) === from + k && !rowsOf(word, i, k)) push(i, k, 'UNK', 9, {});
      }
    }
  }
  // Whatever stands before さん, 氏 or くん.
  for (let h = afterName ? 0 : 1; h < n; h++) {
    const title = HONORIFICS.find((t) => text.startsWith(t, from + h) && h + t.length <= n);
    if (!title) continue;
    push(h, h + title.length, 'HON', 2.5, { fn: title });
    if (!h) continue;
    const type = types[h - 1];
    if (type === 'kata') {
      let s = h - 1;
      while (s && types[s - 1] === 'kata') s--;
      push(s, h, 'NAME', 4, { name: true });
    } else if (type === 'kanji' || (type === 'hira' && /^[さくち]/.test(title))) {
      for (let len = 1; len <= Math.min(5, h) && types[h - len] === type; len++) {
        const word = text.slice(from + h - len, from + h);
        const known = rowsOf(word, h - len, h)?.filter((l) => l.term === word || type === 'hira') ?? [];
        let cost = SURNAMES.has(word) ? 2.5 : type === 'hira' ? [0, 14, 9, 8, 9, 12][len] : [0, 9.5, 6.5, 8, 8.5, 11][len];
        if (title === '氏') cost -= 1.5;
        if (!SURNAMES.has(word) && known.some((l) => l.common || l.score > 0)) cost += type === 'hira' ? 1 : 4; // 患者さん
        if (!SURNAMES.has(word) && /[屋店者長員手師官家]$/.test(word)) cost += 5; // 修理屋さん
        push(h - len, h, 'NAME', cost, { name: true });
      }
    }
  }

  // Viterbi, keeping the best path per class at every position.
  const states = Array.from({ length: n + 1 }, () => []); // in the order they were first reached
  const first = CLASS_ID[afterName ? 'NAME' : /[」』）)”]/.test(text[from - 1] ?? '') ? 'N' : 'BOS'];
  states[0].push({ c: first, cost: 0, prev: null, edge: null });
  const slot = new Array(CLASS_COUNT);
  for (let j = 1; j <= n; j++) {
    slot.fill(null);
    const here = states[j];
    for (const edge of edges[j]) {
      const c = CLASS_ID[edge.cls];
      const special = c === SUF || c === CTR || c === HON || edge.afterTe || edge.fn !== undefined || edge.given || c === STEM || edge.word !== undefined && edge.light !== undefined && OPENERS.has(edge.word);
      const before = states[edge.i];
      for (let q = 0; q < before.length; q++) {
        const state = before[q], p = state.c, last = state.edge;
        let cost = state.cost + edge.cost + PAIR[p * CLASS_COUNT + c];
        if (special) {
          if ((c === SUF || c === CTR) && !AFTER_NOUN_ID[p]) cost += 2;
          if (c === HON && p !== NAME && p !== NOUN && p !== UNK) cost += 4;
          if (edge.afterTe && p !== TE) cost += last?.fn === 'も' || last?.fn === 'は' ? 2 : 9;
          if (edge.fn === 'し' && p !== FIN && p !== COP) cost += 5; // 安いし, but 発表し is する
          // The ん of んだ needs a verb, an adjective or な before it (はずんで is not はず + ん + で).
          if (edge.fn === 'ん' && p !== FIN && last?.fn !== 'な' && last?.fn !== 'だった') cost += 6;
          if (edge.given) cost += last?.name ? -6 : 9;
          if (c === STEM && last?.fn === 'を') cost -= 2.5; // 会見を開き、
          if (edge.light && OPENERS.has(edge.word) && p !== BOS) cost += 3;
          // ももも: the same particle twice is really a word.
          if (edge.fn && last?.fn === edge.fn) cost += 5;
        }
        const old = slot[c];
        if (!old) here.push(slot[c] = { c, cost, prev: state, edge });
        // A state is only extended once its position is finished, so it can be changed in place.
        else if (cost < old.cost) { old.cost = cost; old.prev = state; old.edge = edge; }
      }
    }
  }
  let last = null, lowest = Infinity;
  for (const state of states[n]) { const cost = state.cost + PAIR[state.c * CLASS_COUNT + EOS]; if (cost < lowest) { lowest = cost; last = state; } }
  const path = [];
  for (let s = last; s?.edge; s = s.prev) path.unshift(s.edge);
  return path.map((e, k) => {
    const start = from + e.i, end = from + e.j;
    const own = text.slice(start, end), before = k ? text.slice(from + path[k - 1].i, start) : '';
    const rule = e.light && !e.afterTe && e.light.term !== own && HOMOGRAPHS.find((h) => h.form.test(own) && h.after.test(before) && (!h.context || h.context.test(text.slice(0, start))));
    if (rule) {
      const rows = allForms(own).some((f) => f.term === rule.key) || asked(rule.key) ? memo.fixed.get(rule.key) : null;
      const other = rows?.find((l) => l.term === rule.term || l.spellings?.includes(rule.term));
      if (other) return wordToken(text, start, end, other);
    }
    const light = e.light ?? (e.fn && particle(memo, e.fn));
    if (light) return wordToken(text, start, end, light);
    const token = { text: text.slice(start, end), start, end, isWord: false };
    if (e.name) token.isName = true;
    return token;
  });
}

// Same spelling, different verb: the word before (`after`) or the text before (`context`) decides.
const HOMOGRAPHS = [
  { form: /^降り/, after: /^/, context: /[雨雪][がはも]?$/, key: '降る', term: '降る' },
  { form: /^いっ[たて]/, after: /^(と|って|なんて|そう|こう|ああ|どう)$/, key: 'いう', term: '言う' },
  { form: /^いっ[たて]/, after: /^/, key: 'いく', term: '行く' },
  { form: /^通っ[たて]/, after: /^[にへ]$/, key: '通う', term: '通う' },
];

const LONGEST_FUNCTION = Math.max(...[...FUNCTION_WORDS.keys()].map((w) => w.length));
const FUNCTION_STARTS = new Set([...FUNCTION_WORDS.keys()].map((w) => w[0]));
const NO_WORDS = [];
function functionWordsAt(text, at, to) {
  if (!FUNCTION_STARTS.has(text[at])) return NO_WORDS;
  const out = [];
  for (let len = 1; len <= LONGEST_FUNCTION && at + len <= to; len++) {
    const word = text.slice(at, at + len);
    const table = FUNCTION_WORDS.get(word);
    if (table) out.push([word, table]);
  }
  return out;
}
const GRAMMAR_POS = /^(prt|cop|aux|aux-v|aux-adj|conj|suf|n-suf)$|助|接尾/;
function particleEntry(rows, word) {
  const score = (l) => preference(l, word) + (l.term === word ? 200 : 0) + (l.pos.some((p) => GRAMMAR_POS.test(p)) ? 150 : 0);
  return rows?.reduce((a, b) => (score(b) > score(a) ? b : a));
}

function particle(memo, word) {
  let row = memo.particles.get(word);
  if (row === undefined) memo.particles.set(word, (row = particleEntry(memo.fixed.get(word), word) ?? null));
  return row;
}

/** Word boundaries according to the browser: `has(offset)`, and `next.get(start)` = end. */
function browserHints(text) {
  if (!segmenter) return null;
  const ends = new Int32Array(text.length + 1); // start -> end, -1 where the text ends
  for (const s of segmenter.segment(text)) ends[s.index] = s.index + s.segment.length;
  ends[text.length] = -1;
  return { has: (at) => ends[at] !== 0, next: { get: (at) => ends[at] } };
}

const JAPANESE = /[ぁ-ゖゝゞァ-ヺヽヾー\u3400-\u9fff\uf900-\ufaff々〆ヶ0-9０-９A-Za-zＡ-Ｚａ-ｚÀ-ÿ\u{20000}-\u{3ffff}]+/gu;
const MAX_STRETCH = 120;

/**
 * Tokens covering the whole text in order.
 * isWord: found in a dictionary (term, reading, wordKey set). isName: probably a person's name, never a word.
 * @param {string} text
 * @param {(terms:string[]) => Promise<Map<string, object[]>>} findExact light dictionary entries by headword or kana reading
 */
export async function segment(text, findExact) {
  const tokens = [];
  let at = 0;
  const gap = (to) => { if (to > at) tokens.push({ text: text.slice(at, to), start: at, end: to, isWord: false }); at = to; };
  if (!text) return tokens;
  const hints = browserHints(text);
  const memo = memoOf(findExact);
  const names = await dottedNames(text, findExact);
  const stretch = async (from, to) => {
    for (const m of text.slice(from, to).matchAll(JAPANESE)) {
      const start = from + m.index, end = start + m[0].length;
      gap(start);
      // Unpunctuated walls of text are cut where the browser sees a boundary.
      for (let s = start; s < end;) {
        let e = Math.min(end, s + MAX_STRETCH);
        if (e < end) { let c = e; while (c > s + 60 && !hints?.has(c)) c--; if (c > s + 60) e = c; }
        const afterName = s === start && !!tokens.at(-1)?.isName && tokens.at(-1).end === s;
        const pieces = piecesOf(text, s, e, findExact, memo);
        if (pieces.missing || !memo.fixed) await complete(pieces, findExact, memo);
        for (;;) {
          const wanted = new Set();
          const found = solve(text, s, e, pieces, memo, hints, afterName, wanted);
          if (!wanted.size) { tokens.push(...found); break; }
          const rows = await findExact([...wanted]);
          if (memo.extra.size > 5000) memo.extra.clear();
          for (const word of wanted) memo.extra.set(word, rows.get(word));
        }
        s = e;
      }
      at = end;
    }
  };
  for (const name of names) {
    await stretch(at, name.start);
    gap(name.start);
    tokens.push(name.light ? wordToken(text, name.start, name.end, name.light) : { text: text.slice(name.start, name.end), start: name.start, end: name.end, isWord: false, isName: true });
    at = name.end;
  }
  await stretch(at, text.length);
  gap(text.length);
  return tokens;
}
