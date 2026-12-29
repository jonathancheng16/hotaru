/** Text helpers for the reader, popup and overlay. Pure: no DOM, no chrome.*. */

const JAPANESE = /[\u3005-\u3007\u3041-\u3096\u309d-\u309f\u30a1-\u30fa\u30fc-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff\uff66-\uff9f]|[\ud840-\ud888][\udc00-\udfff]/;
const KANA_ONLY = /^[\u3041-\u309f\u30a0-\u30ff]+$/;

export const hasJapanese = (text) => JAPANESE.test(text);
export const isKana = (text) => KANA_ONLY.test(text);
const isKanaChar = (c) => c >= '\u3041' && c <= '\u30ff';
/** Kana is needed to tell Japanese from Chinese when colouring whole pages. */
export const looksJapanese = (text) => /[\u3041-\u3096\u30a1-\u30fa]/.test(text);

export function hiragana(text) {
  return text.replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

// ---------------------------------------------------------------- sentences

const ENDS = new Set('。！？!?．…‥\n');
const HARD_ENDS = new Set('。！？!?．\n');
const OPEN = '「『（([【〈《“';
const CLOSE = '」』）)]】〉》”';

/** Sentence ranges covering `text`. With `nested`, quotes are split inside as well. */
export function sentences(text, { nested = false } = {}) {
  const out = [];
  let start = 0;
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '\n') { // a line break always ends a sentence, whatever the brackets say
      if (i > start) out.push([start, i]);
      start = i + 1;
      depth = 0;
      continue;
    }
    if (OPEN.includes(c)) {
      if (nested && i > start && '「『'.includes(c)) { out.push([start, i]); start = i; }
      depth++;
      continue;
    }
    if (CLOSE.includes(c)) { depth = Math.max(0, depth - 1); continue; }
    if (!ENDS.has(c) || (depth > 0 && !nested)) continue;
    let end = i + 1;
    let hard = HARD_ENDS.has(c);
    while (end < text.length && text[end] !== '\n' && (ENDS.has(text[end]) || CLOSE.includes(text[end]))) {
      if (HARD_ENDS.has(text[end])) hard = true;
      if (CLOSE.includes(text[end])) depth = Math.max(0, depth - 1);
      end++;
    }
    i = end - 1;
    // "…" in the middle of a sentence is a pause, not an end. A full stop in "3.5" is ASCII and never gets here.
    if (!hard && end < text.length && text[end] !== ' ' && text[end] !== '　') continue;
    out.push([start, end]);
    start = end;
  }
  if (start < text.length) out.push([start, text.length]);
  return out;
}

/**
 * The sentence around `index`, trimmed.
 * A quotation stays whole with the words around it, unless that gets longer than `limit`.
 * @returns {{text:string, start:number}} start = position of the sentence in `text`
 */
export function sentenceAt(text, index, limit = 140) {
  const find = (list) => list.find(([a, b]) => index >= a && index < b) ?? [index, Math.min(text.length, index + 1)];
  let [a, b] = find(sentences(text));
  if (b - a > limit) [a, b] = find(sentences(text, { nested: true }));
  while (a < index && /[\s\u3000]/.test(text[a])) a++;
  while (b > index + 1 && /[\s\u3000]/.test(text[b - 1])) b--;
  return { text: text.slice(a, b), start: a };
}

// ---------------------------------------------------------------- furigana

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const furiganaCache = new Map();

/** Spread a reading over a spelling: 取り戻す/とりもどす -> 取(と) り 戻(もど) す. */
export function furigana(term, reading) {
  const key = `${term}|${reading}`;
  if (furiganaCache.has(key)) return furiganaCache.get(key);
  const out = align(term, reading);
  if (furiganaCache.size > 4000) furiganaCache.clear();
  furiganaCache.set(key, out);
  return out;
}

function align(term, reading) {
  if (!reading || isKana(term) || hiragana(term) === hiragana(reading)) return [{ text: term }];
  const runs = [];
  for (const c of term) {
    const kana = isKanaChar(c);
    const last = runs.at(-1);
    if (last && last.kana === kana) last.text += c;
    else runs.push({ text: c, kana });
  }
  const pattern = runs.map((r) => (r.kana ? `(${escapeRegExp(hiragana(r.text))})` : '(.+?)')).join('');
  const m = new RegExp(`^${pattern}$`).exec(hiragana(reading));
  if (!m) return [{ text: term, reading }];
  return runs.map((r, i) => (r.kana ? { text: r.text } : { text: r.text, reading: m[i + 1] }));
}

/**
 * Reading over a word as written in the sentence, from its dictionary form.
 * 取った with 取る/とる -> 取(と) った. Parts that can't be derived safely get no reading.
 */
export function surfaceFurigana(surface, term, reading) {
  if (!term || !reading || !/[^\u3041-\u30ff]/.test(surface)) return [{ text: surface }];
  if (surface === term) return furigana(term, reading);
  // 来る changes the reading of its kanji: くる, きた, こない.
  const kuru = /^(.*)来る$/.exec(term);
  if (kuru && surface.startsWith(`${kuru[1]}来`) && hiragana(reading).endsWith('くる')) {
    const rest = surface.slice(kuru[1].length + 1);
    const sound = /^(る|れば)/.test(rest) ? 'く' : /^(な|ら|い$|いよ|よ|さ|ず|ね)/.test(rest) ? 'こ' : 'き';
    const head = kuru[1] ? surfaceFurigana(kuru[1], kuru[1], reading.slice(0, -2)) : [];
    return [...head, { text: '来', reading: sound }, ...(rest ? [{ text: rest }] : [])];
  }
  const out = [];
  let at = 0;
  for (const part of furigana(term, reading)) {
    if (!surface.startsWith(part.text, at)) break;
    out.push(part);
    at += part.text.length;
  }
  if (at < surface.length) out.push({ text: surface.slice(at) });
  return out;
}

// ---------------------------------------------------------------- pitch accent

/** Sound beats: きょう -> きょ, う. */
export function morae(kana) {
  return kana.match(/.[ゃゅょぁぃぅぇぉゎャュョァィゥェォヮ]?/gu) ?? [];
}

/**
 * High or low for each beat, and where the voice falls.
 * 0 = no fall, 1 = falls after the first beat, n = after beat n.
 */
export function pitch(kana, pattern) {
  const beats = morae(kana);
  return beats.map((text, i) => ({
    text,
    high: pattern === 0 ? i > 0 || beats.length === 1 : pattern === 1 ? i === 0 : i > 0 && i < pattern,
    fall: pattern > 0 && i === pattern - 1,
  }));
}

/**
 * A whole sentence with readings the way Anki writes them: 駅[えき]で 新聞[しんぶん]を. The word on the
 * card uses the reading that was chosen, not the one the sentence analysis guessed.
 */
export function ankiFurigana(tokens, chosen) {
  let out = '';
  for (const t of tokens) {
    const own = chosen && t.start === chosen.start && t.end === chosen.end;
    const { term, reading } = own ? chosen : t;
    for (const part of term && reading ? surfaceFurigana(t.text, term, reading) : [{ text: t.text }]) {
      if (!part.reading) out += part.text;
      else out += `${out && !/\s$/.test(out) ? ' ' : ''}${part.text}[${part.reading}]`;
    }
  }
  return out;
}

// ---------------------------------------------------------------- choosing

const GRAMMAR = new Set(('は が を に へ と で や の も か ね よ な ぞ ぜ わ さ ば て た だ ん から まで より だけ しか ばかり ほど くらい ぐらい など なら って ので のに し けど けれど けれども でも ても では には とは ' +
  'です ます でしょう だろう まい たい らしい みたい よう そう べき ながら つつ たり だり とか こそ さえ すら ずつ まま かな かしら じゃ なんて なんか として について によって という').split(' '));
/** Words that take a color or can be picked for a card. Particles, auxiliaries and names can still be looked up. */
export const counts = (token) => Boolean(token.isWord && !token.isName && token.wordKey && !GRAMMAR.has(token.term ?? token.text));

/**
 * Likeliest definition when a line is mined without choosing: the first one not yet covered in the
 * tracked dictionary, preferring a transitive verb after を and an intransitive one after が.
 */
export function guessSense(entries, { master = 'jitendex', senses = {}, before = '' } = {}) {
  const own = entries.filter((e) => e.dict === master);
  const pool = own.length ? own : entries.slice(0, 1);
  const all = pool.flatMap((entry) => entry.senses.map((sense) => ({ entry, sense })));
  if (!all.length) return null;
  const open = all.filter(({ sense }) => {
    const s = senses[sense.id];
    return !s || s.status === 'new' || s.guessed;
  });
  const list = open.length ? open : all;
  const particle = before.trimEnd().at(-1);
  const wanted = particle === 'を' ? 'vt' : particle === 'が' ? 'vi' : null;
  const tags = ({ entry, sense }) => (sense.pos?.length ? sense.pos : entry.pos ?? []).map(String);
  const verb = { vt: /^vt$|^transitive/i, vi: /^vi$|^intransitive/i };
  return (wanted && list.find((x) => tags(x).some((t) => verb[wanted].test(t)))) || list[0];
}

/** The word to mine in a line: the one under the pointer, else the first new one, else the first unfinished one. */
export function wordToMine(tokens, states, hovered = -1) {
  if (tokens[hovered]?.isWord) return hovered;
  const pick = (status) => tokens.findIndex((t) => counts(t) && (states[t.wordKey]?.status ?? 'new') === status);
  const fresh = pick('new');
  return fresh >= 0 ? fresh : pick('tracking');
}

/** Definitions with one word and reading, in the order they were found. */
export function groupMatches(matches, order = []) {
  const groups = new Map();
  const rank = (dict) => { const i = order.indexOf(dict); return i < 0 ? 99 : i; };
  for (const match of matches ?? []) {
    for (const entry of match.entries ?? []) {
      const reading = hiragana(entry.reading || match.reading || entry.term);
      const key = `${entry.term}|${reading}`;
      let g = groups.get(key);
      if (!g) {
        g = { key, source: match.source, term: entry.term, reading: entry.reading || match.reading || entry.term,
          reasons: match.reasons ?? [], entries: [], state: null, wordKey: `ja:${entry.term}:${reading}` };
        groups.set(key, g);
      }
      if (!g.entries.some((e) => e.dict === entry.dict && e.seq === entry.seq)) g.entries.push(entry);
      g.state ??= entry.state ?? match.state ?? null;
      g.ranks ??= match.ranks ?? null;
    }
  }
  for (const g of groups.values()) g.entries = g.entries.map((e, i) => [e, i]).sort((a, b) => rank(a[0].dict) - rank(b[0].dict) || a[1] - b[1]).map(([e]) => e);
  return [...groups.values()];
}
