// Japanese deinflection from school grammar. Pure and table driven.
//
// A conjugated word is a chain: dictionary verb -> base (未然, 連用, 音便 ...) -> auxiliary -> base -> ...
// Working inwards from the surface, each rule swaps one ending and says what kind of form must be
// left over. Auxiliaries that conjugate themselves (ない like an adjective, られる like an ichidan verb)
// therefore chain without listing combinations.

let bit = 0;
const flag = () => 1 << bit++;
// Classes that can be looked up
const V1 = flag(), V5 = flag(), VS = flag(), VK = flag(), VZ = flag(), ADJ = flag(), SURU_NOUN = flag(), NA = flag(), NO = flag();
// Finished or half-finished surface forms
const POLITE = flag(), TE = flag(), PAST = flag(), COND = flag(), END = flag(), STEM = flag();
// Bases that never stand alone
const NEG5 = flag();   // godan 書か-
const BARE = flag();   // ichidan and 来る before ない/られる/させる
const NEG_S = flag();  // し- before ない
const SA = flag();     // さ- of する before れる/せる
const NEG_Z = flag();  // せ- before ず/ぬ
const ONBIN = flag();  // before て/た
const ONBIN_D = flag(); // before で/だ
const KU = flag();     // adjective く before ない
const ASTEM = flag();  // adjective without い
const DE_WA = flag();  // 静かじゃ- before ない

const VERBS = V1 | V5 | VS | VK | VZ;
const NAI = NEG5 | BARE | NEG_S | KU | DE_WA;
const START = VERBS | ADJ | POLITE | TE | PAST | COND | END | STEM;
const CLASS_NAMES = [[V1, 'v1'], [V5, 'v5'], [VS, 'vs'], [VK, 'vk'], [VZ, 'vz'], [ADJ, 'adj-i'], [SURU_NOUN, 'suru-noun'], [NA, 'adj-na'], [NO, 'adj-no']];
const CLASSES = CLASS_NAMES.reduce((m, [b]) => m | b, 0);

/** Helpers after て that are words in their own right. Lookup joins them; segmentation keeps them apart. */
export const LOOSE_REASONS = new Set(['-te miru', '-te iku', '-te kuru', '-te kureru', '-te morau', '-te ageru', '-te itadaku', '-te kudasaru', '-te hoshii', 'suru', 'can do', 'na-adjective', 'no-adjective', '-kata']);

/** @type {{from:string,to:string,in:number,out:number,reason:string,edge?:boolean}[]} */
const rules = [];
/** `edge`: the reason is only worth naming when this is the outermost form. */
const add = (from, to, accepts, out, reason = '', edge = false) => { for (const f of from.split(' ')) rules.push({ from: f, to, in: accepts, out, reason, edge }); };

// ---- auxiliaries on the negative base -------------------------------------------------------
add('ない', '', ADJ, NAI, 'negative');
add('ねえ ねぇ ねー', 'ない', END, ADJ, 'slang');
add('なきゃ なくちゃ なけりゃ', 'ない', COND, ADJ, 'conditional');
add('ないで', 'ない', TE, ADJ, 'te-form', true);
add('ず ずに ぬ', '', END, NEG5 | BARE | NEG_Z, 'negative');
add('ん', '', END, NEG5 | BARE | NEG_Z, 'negative');
add('ねば', '', COND, NEG5 | BARE | NEG_Z, 'negative conditional');
add('れる', '', V1, NEG5 | SA, 'passive');
add('られる', '', V1, BARE, 'potential or passive');
add('れる', '', V1, BARE, 'potential');
add('せる', '', V1, NEG5 | SA, 'causative');
add('させる', '', V1, BARE, 'causative');
add('す', '', V5, NEG5 | SA, 'causative');
add('さす', '', V5, BARE, 'causative');
add('される', '', V1, NEG5, 'causative-passive');
for (const u of ['る', 'う', 'く', 'ぐ', 'す', 'つ', 'ぬ', 'ぶ', 'む']) add(`${u}まい`, u, END, V5 | (u === 'る' ? VERBS : 0), 'negative volitional');
add('まい', '', END, BARE | NEG_S, 'negative volitional');

// ---- auxiliaries on the 連用 stem ------------------------------------------------------------
add('ます', '', POLITE, STEM, 'polite');
add('ました', 'ます', PAST, POLITE, 'past');
add('ましたら', 'ます', COND, POLITE, 'conditional');
add('まして', 'ます', TE, POLITE, 'te-form', true);
add('ません', 'ます', END, POLITE, 'negative');
add('ませんでした', 'ます', PAST, POLITE, 'negative past');
add('けません', 'けない', END, ADJ, 'polite');      // いけません, whose dictionary form is already negative
add('りません', 'らない', END, ADJ, 'polite');      // つまりません
add('ましょう ましょ', 'ます', END, POLITE, 'volitional');
add('ませ', 'ます', END, POLITE, 'imperative');
add('たい', '', ADJ, STEM, '-tai');
add('たがる', '', V5, STEM, '-tagaru');
add('すぎる 過ぎる', '', V1, STEM | ASTEM, '-sugiru');
add('そう', '', END, STEM | ASTEM, '-sou');
add('ながら つつ', '', END, STEM, 'while');
add('なさい', '', END, STEM, 'imperative');
add('やすい 易い', '', ADJ, STEM, '-yasui');
add('にくい づらい 難い', '', ADJ, STEM, '-nikui');
add('がち', '', END, STEM, '-gachi');
add('っぱなし', '', END, STEM, '-ppanashi');
add('かた 方', '', END, STEM, '-kata');

// ---- て, た and their contractions ------------------------------------------------------------
for (const [t, d, accepts, reason, edge] of [
  ['て', 'で', TE, 'te-form', true],
  ['た', 'だ', PAST, 'past'],
  ['たら', 'だら', COND, 'conditional'],
  ['たり', 'だり', END, '-tari'],
  ['たって', 'だって', COND, 'even if'],
  ['ちゃ', 'じゃ', COND, '-te wa'],
  ['ちゃう', 'じゃう', V5, '-te shimau'],
  ['ちまう', 'じまう', V5, '-te shimau'],
  ['とく', 'どく', V5, '-te oku'],
  ['てる', 'でる', V1, 'progressive'],
  ['とる', 'どる', V5, 'progressive'],
  ['てん', 'でん', END, 'progressive'],
  ['てく', 'でく', V5, '-te iku'],
  ['たげる', 'だげる', V1, '-te ageru'],
]) {
  add(t, '', accepts, ONBIN, reason, edge);
  add(d, '', accepts, ONBIN_D, reason, edge);
}
add('いる 居る', '', V1, TE, 'progressive');
add('おる', '', V5, TE, 'progressive');
add('らっしゃる いらっしゃる', '', V5, TE, 'progressive');
add('しまう 仕舞う', '', V5, TE, '-te shimau');
add('おく 置く', '', V5, TE, '-te oku');
add('ある', '', V5, TE, '-te aru');
add('いく 行く', '', V5, TE, '-te iku');
add('くる 来る', '', VK, TE, '-te kuru');
add('みる 見る', '', V1, TE, '-te miru');
add('くれる', '', V1, TE, '-te kureru');
add('もらう', '', V5, TE, '-te morau');
add('あげる', '', V1, TE, '-te ageru');
add('やる', '', V5, TE, '-te ageru');
add('いただく 頂く', '', V5, TE, '-te itadaku');
add('くださる 下さる', '', V5, TE, '-te kudasaru');
add('ほしい 欲しい', '', ADJ, TE, '-te hoshii');

// ---- i-adjectives ---------------------------------------------------------------------------
add('かった', 'い', PAST, ADJ, 'past');
add('かったら', 'い', COND, ADJ, 'conditional');
add('かったり', 'い', END, ADJ, '-tari');
add('くて', 'い', TE, ADJ, 'te-form', true);
add('ければ', 'い', COND, ADJ, 'conditional');
add('けりゃ きゃ', 'い', COND, ADJ, 'conditional');
add('くちゃ', 'い', COND, ADJ, '-te wa');
add('かろう', 'い', END, ADJ, 'volitional');
add('く', 'い', END, ADJ, 'adverb');
add('く', 'い', KU, ADJ);
add('き', 'い', END, ADJ, 'literary');
add('さ', '', END, ASTEM, 'noun');
add('さ', '', END, NA, 'noun');
add('がる', '', V5, ASTEM, '-garu');
add('', 'い', ASTEM, ADJ);
add('なさ', 'ない', ASTEM, ADJ);
add('よさ 良さ', 'よい', ASTEM, ADJ);
// たけえ, すげぇ, やべー: ai and oi both slur to ee.
for (const [e, a, o] of ['けかこ', 'げがご', 'せさそ', 'てたと', 'でだど', 'ねなの', 'べばぼ', 'めまも', 'れらろ']) {
  for (const base of [a, o]) add(`${e}え ${e}ぇ ${e}ー`, `${base}い`, END, ADJ, 'slang');
}
add('ええ えぇ', 'よい', END, ADJ, 'slang');

// ---- godan irregulars (first, so that 行った prefers 行く over 行う) ---------------------------
// 行く is the one く verb with っ; 問う and friends keep う.
for (const iku of ['行', 'い', 'ゆ', '逝', 'て', 'で']) add(`${iku}っ`, `${iku}く`, ONBIN, V5);
for (const tou of ['問う', '請う', '乞う', '恋う']) add(tou, tou, ONBIN, V5);

// ---- godan ----------------------------------------------------------------------------------
//                  u    a    i    e    o
for (const [u, a, i, e, o, onbin, voiced] of [
  ['く', 'か', 'き', 'け', 'こ', 'い'], ['ぐ', 'が', 'ぎ', 'げ', 'ご', 'い', true], ['す', 'さ', 'し', 'せ', 'そ', 'し'],
  ['つ', 'た', 'ち', 'て', 'と', 'っ'], ['ぬ', 'な', 'に', 'ね', 'の', 'ん', true], ['ぶ', 'ば', 'び', 'べ', 'ぼ', 'ん', true],
  ['む', 'ま', 'み', 'め', 'も', 'ん', true], ['る', 'ら', 'り', 'れ', 'ろ', 'っ'], ['う', 'わ', 'い', 'え', 'お', 'っ'],
]) {
  add(a, u, NEG5, V5);
  add(i, u, STEM, V5, 'stem', true);
  add(onbin, u, voiced ? ONBIN_D : ONBIN, V5);
  add(`${e}る`, u, V1, V5, 'potential');
  add(e, u, END, V5, 'imperative');
  add(`${o}う`, u, END, V5, 'volitional');
  if (u !== 'る') { add(`${e}ば`, u, COND, V5, 'conditional'); if (u !== 'う') add(`${i}ゃ`, u, COND, V5, 'conditional'); }
}
add('れば りゃ', 'る', COND, VERBS, 'conditional');
// くださる, なさる, ござる, いらっしゃる, おっしゃる: い where り is expected.
for (const h of ['くださ', '下さ', 'なさ', 'ござ', '御座', 'らっしゃ', 'おっしゃ', '仰']) add(`${h}い`, `${h}る`, STEM | END, V5, 'imperative', true);
add('いらし', 'いらっしゃる', ONBIN, V5);

// ---- ichidan --------------------------------------------------------------------------------
add('', 'る', STEM, V1, 'stem', true);
add('', 'る', BARE | ONBIN, V1);
add('よう', 'る', END, V1, 'volitional');
add('ろ よ', 'る', END, V1, 'imperative');
add('くれ', 'くれる', END, V1, 'imperative');

// ---- する, 来る, 〜ずる ----------------------------------------------------------------------------
add('し', 'する', STEM, VS, 'stem', true);
add('し', 'する', ONBIN | NEG_S, VS);
add('さ', 'する', SA, VS);
add('せ', 'する', NEG_Z, VS);
add('しろ せよ', 'する', END, VS, 'imperative');
add('しよう', 'する', END, VS, 'volitional');
for (const [k, stem, base] of [['くる', 'き', 'こ'], ['来る', '来', '来']]) {
  add(stem, k, STEM, VK, 'stem', true);
  add(stem, k, ONBIN, VK);
  add(base, k, BARE, VK);
  add(`${base}い`, k, END, VK, 'imperative');
  add(`${base}よう`, k, END, VK, 'volitional');
}
add('じ', 'ずる', STEM, VZ, 'stem', true);
add('じ', 'ずる', ONBIN | BARE, VZ);
add('ぜ', 'ずる', NEG_Z, VZ);
add('じろ ぜよ', 'ずる', END, VZ, 'imperative');
add('じよう', 'ずる', END, VZ, 'volitional');
add('する', '', VS, SURU_NOUN, 'suru');
add('できる 出来る', '', V1, SURU_NOUN, 'can do');

// ---- na-adjectives --------------------------------------------------------------------------
add('な に だ で です なら だった だったら でした だろう でしょう', '', END, NA, 'na-adjective');
add('じゃ では', '', DE_WA, NA, 'na-adjective');
add('ありません', '', END, DE_WA | KU, 'polite negative');
add('ありませんでした', '', PAST, DE_WA | KU, 'polite negative past');
add('の', '', END, NO, 'no-adjective');

const byLast = new Map(), empty = []; // by the code of the last character, so no one-character string is made per look
for (const rule of rules) {
  if (!rule.from) { empty.push(rule); continue; }
  const last = rule.from.charCodeAt(rule.from.length - 1);
  if (!byLast.has(last)) byLast.set(last, []);
  byLast.get(last).push(rule);
}
const NONE = [];
// What can stand before る in an ichidan verb: an i- or e-row kana, or a kanji (見る, 寝る).
const ICHIDAN_TAIL = /[いきぎしじちぢにひびぴみりえけげせぜてでねへべぺめれイキギシジチニヒビピミリエケゲセゼテデネヘベペメレ\u3400-\u9fff々]$/;
const MAX_STEPS = 9;

/**
 * All dictionary forms the text could come from, the text itself first (rules: [] = unchanged).
 * Reasons run from the dictionary form outwards: 食べなかった -> 食べる, ['negative', 'past'].
 * Results are possibilities: check `rules` against the entry's own class.
 * @param {string} text
 * @returns {{term:string, rules:string[], reasons:string[]}[]}
 */
/** Characters that some ending can remove. All others stay, whatever the conjugation. */
export const REMOVABLE = new Set(rules.flatMap((r) => [...r.from, ...r.to]));
const NAMES = new Map(); // class mask -> names
const namesOf = (out) => { let n = NAMES.get(out); if (!n) { n = CLASS_NAMES.filter(([b]) => out & b).map(([, name]) => name); NAMES.set(out, n); } return n; };
// Reason chains are interned, so a chain is compared by number instead of by joined text.
const ROOT = { id: 0, list: [], next: new Map(), loose: false };
let chains = 1;
const chain = (node, reason) => {
  let n = node.next.get(reason);
  if (!n) { n = { id: chains++, list: [reason, ...node.list], next: new Map(), loose: node.loose || LOOSE_REASONS.has(reason) }; node.next.set(reason, n); }
  return n;
};
for (const r of rules) { r.cut = r.from.length; r.anyLength = r.out & (SURU_NOUN | NA | NO) ? 0 : 1; r.names = r.out & CLASSES ? namesOf(r.out) : null; r.v1ru = r.out === V1 && r.from && r.to === 'る'; r.bareRu = r.from === '' && r.to === 'る'; r.iku = r.from === 'い' && r.to === 'く' && r.in === ONBIN; }
export function deinflect(text, strict = false) {
  const out = [{ term: text, rules: [], reasons: [] }];
  const queue = [{ word: text, mask: START, chain: ROOT, first: true }];
  let seen = null;
  for (let at = 0; at < queue.length; at++) {
    const { word, mask, chain: node, first } = queue[at];
    if (node.list.length > MAX_STEPS) continue;
    for (let list = byLast.get(word.charCodeAt(word.length - 1)) ?? NONE, pass = 0; pass < 2; pass++, list = empty) {
      for (let k = 0; k < list.length; k++) {
        const rule = list[k];
        if (!(mask & rule.in) || !(rule.cut < 2 || word.endsWith(rule.from))) continue;
        const stem = rule.cut ? word.slice(0, word.length - rule.cut) : word;
        const next = stem + rule.to;
        if (!next || (!stem && !rule.to)) continue;
        if (rule.bareRu && !ICHIDAN_TAIL.test(word)) continue;
        if (rule.v1ru && (!stem || !ICHIDAN_TAIL.test(stem))) continue;
        if (rule.out === ADJ && next === 'い') continue;
        if (rule.iku && stem.endsWith('行')) continue;
        const c = rule.reason && (!rule.edge || first) ? chain(node, rule.reason) : node;
        if (strict && c.loose) continue;
        // A form counts once per word, class and route; class and route together as one number (chains stay far below 2^24).
        const id = rule.out * 16777216 + c.id;
        let ids = (seen ??= new Map()).get(next);
        if (!ids) seen.set(next, (ids = [id]));
        else if (ids.includes(id)) continue;
        else ids.push(id);
        queue.push({ word: next, mask: rule.out, chain: c, first: false });
        if (rule.names && next.length > rule.anyLength) out.push({ term: next, rules: rule.names, reasons: c.list });
      }
    }
  }
  return out;
}
