// Dictionary lookups for the service worker: loads pack shards on demand and keeps recent ones.
// The built-in packs ship inside the extension; imported ones have the same layout in IndexedDB (imported-store.js).

import { IndexShard, indexShardOf, buildEntry, accepts, preference, reasonPenalty, wordKey, makesNewVerb, toHiragana, isKana, isImported, PACK_FORMAT } from '../core/dictionary.js';
import { deinflect } from '../core/deinflect.js';
import { segment } from '../core/segment.js';
import { createFilter, checksum } from '../core/key-filter.js';
import { readImported } from './imported-store.js';

/** Least-recently-used cache of promises, limited by total weight. */
class LruCache {
  constructor(limit) { this.limit = limit; this.total = 0; this.items = new Map(); }
  get(key) {
    const item = this.items.get(key);
    if (item) { this.items.delete(key); this.items.set(key, item); }
    return item?.value;
  }
  set(key, value, weight = 1) {
    const old = this.items.get(key);
    if (old) { this.total -= old.weight; this.items.delete(key); }
    this.items.set(key, { value, weight });
    this.total += weight;
    for (const [k, item] of this.items) {
      if (this.total <= this.limit || k === key) break;
      this.items.delete(k); this.total -= item.weight;
    }
  }
  reweigh(key, value, weight) { if (this.items.get(key)?.value === value) this.set(key, value, weight); }
  delete(key) { const item = this.items.get(key); if (item) { this.total -= item.weight; this.items.delete(key); } }
  clear() { this.items.clear(); this.total = 0; }
}

async function readFromExtension(path) {
  if (isImported(path)) return readImported(path);
  const response = await fetch(chrome.runtime.getURL(`dictionaries/${path}`));
  if (!response.ok) throw new Error(`Dictionary file missing: ${path}`);
  return response;
}
let readFile = readFromExtension;
/** Tests pass their own reader: path -> Uint8Array. */
export function setReader(fn) { readFile = fn; reset(); }

async function readText(path) {
  const source = await readFile(path);
  const response = source instanceof Response ? source : new Response(source);
  if (!path.endsWith('.gz')) return response.text();
  return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).text();
}

const DEFAULT_ORDER = ['jitendex']; // the built-in dictionaries
let order = [...DEFAULT_ORDER];   // every known dictionary
let disabled = new Set();
const manifests = new Map();                 // id -> Promise<manifest|null>
const indexCache = new LruCache(100_000_000); // bytes of index text; the built-in dictionary whole is about 60 MB
const bodyCache = new LruCache(40);          // parsed body shards, about 0.2 MB of JSON each
const lookupCache = new LruCache(300);
const tokenCache = new LruCache(3000);
let epoch = 0; // goes up when the dictionaries change; splits begun before that are not kept

export function reset() {
  manifests.clear(); filter = null; filterFor = null; finder = null; epoch++;
  for (const c of [indexCache, bodyCache, lookupCache, tokenCache]) c.clear();
}

function manifest(id) {
  if (!manifests.has(id)) {
    manifests.set(id, readText(`${id}/manifest.json`).then((t) => {
      const m = JSON.parse(t);
      if (m.format !== PACK_FORMAT) throw new Error(`Dictionary pack ${id} has format ${m.format}; rebuild it`);
      m.shards = new Set(m.index.shards);
      return m;
    }).catch((error) => { console.warn(`Dictionary ${id} is unavailable`, error); return null; }));
  }
  return manifests.get(id);
}
async function active(imported) {
  const list = await Promise.all(order.filter((id) => !disabled.has(id) && (imported || !isImported(id))).map(manifest));
  return list.filter(Boolean);
}

/** Caches a shard promise; a failed load is forgotten so the next lookup tries again. */
function load(cache, key, make, weigh) {
  let promise = cache.get(key);
  if (!promise) {
    promise = make();
    cache.set(key, promise);
    promise.then((v) => { promise.value = v; cache.reweigh(key, promise, weigh(v)); }, () => cache.delete(key));
  }
  return promise;
}
const indexShard = (id, name) => load(indexCache, `${id}/i/${name}.gz`, async () => new IndexShard(id, await readText(`${id}/i/${name}.gz`)), (s) => s.size);
/** A shard that is loaded already, without waiting on its promise; null otherwise. */
const loadedShard = (id, name) => indexCache.get(`${id}/i/${name}.gz`)?.value ?? null;

let filter = null, filterFor = null; // a promise of {mayHave, mayBegin} or null, for one choice of dictionaries
/**
 * Says which strings can't be in the dictionaries: keys.bin of every active built-in pack, checked against
 * the checksum in its manifest. It asks the way findExact does: as written, katakana as hiragana (inside the
 * filter), and in modern kanji. If any pack lacks a sound keys.bin, null: everything is looked up as before.
 */
function keyFilter() {
  return active(false).then((dicts) => {
    const key = dicts.map((m) => m.id).join();
    if (filterFor !== key) {
      filterFor = key;
      filter = readFilter(dicts).catch((error) => { console.warn('Splitting text without the key filter', error); return null; });
    }
    return filter;
  });
}
async function readFilter(dicts) {
  if (!dicts.length) return null;
  const { words, has, begins } = createFilter();
  await Promise.all(dicts.map(async (m) => {
    const file = await readFile(`${m.id}/keys.bin`);
    const own = new Uint32Array(await (file instanceof Response ? file : new Response(file)).arrayBuffer());
    if (own.length !== words.length || checksum(own) !== m.filter) throw new Error(`${m.id}/keys.bin does not belong to this dictionary`);
    for (let i = 0; i < own.length; i++) words[i] |= own[i];
  }));
  const oldKanji = dicts.find((m) => m.oldKanji)?.oldKanji; // the same map as in findExact
  if (!oldKanji) return { mayHave: has, mayBegin: begins };
  const firsts = new Uint8Array(65536); // first code units of old kanji, so that most strings skip the conversion
  for (const c of Object.keys(oldKanji)) firsts[c.charCodeAt(0)] = 1;
  const modern = (text) => {
    let i = 0;
    while (i < text.length && !firsts[text.charCodeAt(i)]) i++;
    if (i === text.length) return null;
    const out = text.slice(0, i) + modernise(text.slice(i), oldKanji);
    return out === text ? null : out;
  };
  const either = (test) => (text) => test(text) || ((text = modern(text)) !== null && test(text));
  return { mayHave: either(has), mayBegin: either(begins) };
}
function modernise(text, oldKanji) {
  let out = '';
  for (const c of text) out += oldKanji[c] ?? c;
  return out;
}
const bodyShard = (id, n) => load(bodyCache, `${id}/b/${n}.gz`, async () => JSON.parse(await readText(`${id}/b/${n}.gz`)), () => 1);

/**
 * A word usually written in kana keeps the kana as its headword when the text is in kana: いる, not 居る.
 * Only the likeliest such word does so; its homophones (要る) keep their kanji, so the two stay separate words.
 * The kanji spellings stay on the row as `spellings`, so that the other dictionary can be lined up.
 */
function kanaWords(key, rows) {
  if (!rows?.some((r) => r.kana && r.term !== key) || !isKana(key)) return rows;
  if (rows.asKana) return rows.asKana;
  const top = rows.filter((r) => r.kana).reduce((a, b) => (preference(b, key) > preference(a, key) ? b : a));
  const same = rows.filter((r) => r.seq === top.seq);
  const word = { ...(same.find((r) => r.term === key) ?? top), term: key, reading: key, spellings: same.map((r) => r.term) };
  rows.asKana = [word, ...rows.filter((r) => r.seq !== top.seq)];
  return rows.asKana;
}

const HAS_KATAKANA = /[ァ-ヶ]/;
/** Rows for many terms at once, as Map term -> LightEntry[] in dictionary order. Imported dictionaries only when asked. */
async function findExact(terms, { imported = false } = {}) {
  const dicts = await active(imported);
  const oldKanji = dicts.find((m) => m.oldKanji)?.oldKanji;
  const wanted = new Set(terms);
  const found = new Map();
  await Promise.all(dicts.map(async (m, rank) => {
    const groups = new Map(); // shard -> [term, key][]
    const ask = (term, key) => {
      const name = indexShardOf(m.index, key);
      if (!m.shards.has(name)) return;
      let list = groups.get(name);
      if (!list) groups.set(name, (list = []));
      list.push(term, key);
    };
    for (const term of wanted) {
      ask(term, term);
      // キレイ is found through the reading きれい.
      if (HAS_KATAKANA.test(term) && isKana(term)) ask(term, toHiragana(term));
      else if (oldKanji) {
        const modern = modernise(term, oldKanji);
        if (modern !== term) ask(term, modern);
      }
    }
    const names = [...groups.keys()];
    const shards = names.map((n) => loadedShard(m.id, n));
    if (shards.includes(null)) { const all = await Promise.all(names.map((n) => indexShard(m.id, n))); all.forEach((x, i) => { shards[i] = x; }); }
    names.forEach((name, i) => {
      const list = groups.get(name);
      for (let j = 0; j < list.length; j += 2) {
        const rows = kanaWords(list[j + 1], shards[i].get(list[j + 1]));
        if (!rows) continue;
        let slot = found.get(list[j]);
        if (!slot) found.set(list[j], (slot = []));
        slot[rank] = slot[rank] ? [...slot[rank], ...rows.filter((r) => !slot[rank].some((o) => o.seq === r.seq && o.term === r.term && o.reading === r.reading))] : rows;
      }
    });
  }));
  const out = new Map();
  for (const [term, slot] of found) out.set(term, slot.length === 1 ? slot[0] : slot.flat());
  return out;
}

/**
 * Full entries, one for each light entry, in the same order. An entry that an added dictionary can't give
 * (its file won't load, or its text is missing or broken) is null, so that it never hides the others.
 * A built-in dictionary that fails still fails the look-up, as before.
 */
async function entriesOrGaps(lights) {
  const shards = new Map();
  await Promise.all([...new Set(lights.map((l) => `${l.dict} ${l.shard}`))].map(async (k) => {
    const [id, n] = k.split(' ');
    try { shards.set(k, await bodyShard(id, n)); } catch (error) {
      if (!isImported(id)) throw error;
      console.warn(`Left out entries of ${id}: ${id}/b/${n}.gz can’t be read`, error);
    }
  }));
  return lights.map((l) => {
    const body = shards.get(`${l.dict} ${l.shard}`)?.[l.seq];
    if (!isImported(l.dict)) return buildEntry(l, body);
    try { return body ? buildEntry(l, body) : null; } catch { return null; }
  });
}
const entriesFor = async (lights) => (await entriesOrGaps(lights)).filter(Boolean);

const STOP = /[\s。、，．！？!?…「」『』（）()【】［］\[\]〈〉《》"“”♪]/;
const MATCHES_PER_SOURCE = 12;

/** Matches starting at the beginning of the text, longest source first. */
export async function lookup(text, { maxLength = 24 } = {}) {
  let head = [...String(text ?? '').normalize('NFC').slice(0, maxLength * 2)].slice(0, maxLength).join('');
  const stop = head.search(STOP);
  if (stop >= 0) head = head.slice(0, stop);
  if (!head) return [];
  const cached = lookupCache.get(head);
  if (cached) return cached;
  const promise = findMatches(head);
  lookupCache.set(head, promise);
  promise.catch(() => lookupCache.delete(head));
  return promise;
}

/** Same headword and reading, allowing for a kana headword standing in for its kanji. */
const sameWord = (a, b) => toHiragana(a.reading) === toHiragana(b.reading) && (a.term === b.term || !!a.spellings?.includes(b.term) || !!b.spellings?.includes(a.term));

/** Imported dictionaries often leave out readings, and spell words their own way. */
const sameAsImported = (word, light) => sameWord(word, light)
  || (light.reading === light.term && !isKana(light.term) && (word.term === light.term || !!word.spellings?.includes(light.term)));

async function findMatches(head) {
  const forms = [];
  const chars = [...head];
  for (let n = chars.length; n > 0; n--) {
    const source = chars.slice(0, n).join('');
    for (const d of deinflect(source)) forms.push({ source, ...d });
  }
  const rows = await findExact(forms.map((f) => f.term), { imported: true });
  const groups = new Map(), used = new Set();
  let current = '', kept = 0;
  for (const [source, list] of Map.groupBy(forms, (f) => f.source)) {
    if (source !== current) { current = source; kept = 0; }
    const hits = [];
    for (const form of list) {
      const listed = rows.get(form.term) ?? [];
      const own = listed.filter((l) => !isImported(l.dict) && accepts(l, form.rules));
      // Many imported dictionaries don't say how a word is conjugated; then the built-in ones decide.
      const all = [...own, ...listed.filter((l) => isImported(l.dict) && (accepts(l, form.rules) || own.some((o) => sameAsImported(o, l))))];
      const kanaText = isKana(form.term);
      for (const light of all) {
        // A lone kana would otherwise list every kanji with that reading.
        if (kanaText && form.term.length === 1 && !isKana(light.term)) continue;
        // こうした as 稿 + する is possible but never what is meant.
        const farFetched = kanaText && !isKana(light.term) && form.rules.includes('suru-noun') ? 200 : 0;
        hits.push({ light, form, value: preference(light, form.term) - reasonPenalty(form.reasons) - farFetched });
      }
    }
    if (hits.some((h) => h.light.common && h.form.rules.length && !makesNewVerb(h.form.reasons))) for (const h of hits) if (h.light.term !== 'する' && makesNewVerb(h.form.reasons)) h.value -= 150;
    // Several spellings of one entry share a reading (会う, 逢う): show the best, or the one another dictionary already gave.
    const chosen = new Map();
    for (const hit of hits) {
      const { light } = hit;
      const id = `${light.dict}:${light.seq}:${toHiragana(light.reading)}`;
      if (used.has(`${light.dict}:${light.seq}`)) continue;
      const spelling = `${light.term}\t${toHiragana(light.reading)}`;
      const agrees = light.dict !== order[0] && hits.some((h) => h.light.dict === order[0] && !h.light.tag && h.light.score >= 0 && sameWord(h.light, light));
      const old = chosen.get(id);
      const rank = hit.value + (agrees ? 1000 : 0);
      if (!old || rank > old.rank) chosen.set(id, { ...hit, rank, spelling });
    }
    const words = new Map();
    for (const hit of [...chosen.values()].sort((a, b) => isImported(a.light.dict) - isImported(b.light.dict) || order.indexOf(a.light.dict) - order.indexOf(b.light.dict) || b.value - a.value)) {
      const key = hit.spelling;
      const added = isImported(hit.light.dict);
      const word = words.get(key) ?? [...words.values()].find((w) => (added ? sameAsImported : sameWord)(w.lights[0], hit.light));
      // Every kanji word with this reading, from a dictionary that doesn't know which are common, would bury the rest.
      if (!word && added && words.size && isKana(hit.form.term) && !isKana(hit.light.term)) continue;
      if (!word) words.set(key, { source, term: hit.light.term, reading: hit.light.reading, reasons: hit.form.reasons, lights: [hit.light], value: hit.value });
      else if (!word.lights.some((l) => l.dict === hit.light.dict && l.seq === hit.light.seq)) word.lights.push(hit.light);
    }
    for (const word of [...words.values()].sort((a, b) => b.value - a.value)) {
      if (kept >= MATCHES_PER_SOURCE) break;
      kept++;
      groups.set(`${source}\t${word.term}\t${word.reading}`, word);
      for (const l of word.lights) used.add(`${l.dict}:${l.seq}`);
    }
  }
  // Words that only an imported dictionary has come last, so that adding one never changes which word is counted.
  const list = [...groups.values()].sort((a, b) => a.lights.every((l) => isImported(l.dict)) - b.lights.every((l) => isImported(l.dict)));
  const entries = await entriesOrGaps(list.flatMap((w) => w.lights));
  let at = 0;
  return list.map(({ source, term, reading, reasons, lights }) => ({ source, term, reading, reasons, entries: lights.map((l) => { const e = entries[at++]; return e && isImported(l.dict) ? { ...e, term, reading } : e; }).filter(Boolean) }))
    .filter((w) => w.entries.length); // a word only a broken added dictionary had
}

let finder = null; // findExact as the splitter uses it; what it remembers about pieces of text lasts as long
async function splitterFind() {
  const mine = finder ??= (terms) => findExact(terms);
  if (!('mayHave' in mine)) {
    const f = await keyFilter();
    if (finder !== mine) return splitterFind(); // the dictionaries changed meanwhile
    mine.mayHave = f ? f.mayHave : undefined;
    mine.mayBegin = f ? f.mayBegin : undefined;
  }
  return mine;
}

let urgent = 0, calm = null; // texts being split for the screen, and the wait until there are none
/**
 * Splits several texts for colouring.
 * @param {{later?:boolean}} [o] later: work nobody is looking at yet; it stands back while the screen needs colors
 */
export async function tokenize(texts, { later = false } = {}) {
  if (!later) urgent++;
  try {
    const at = epoch;
    const find = await splitterFind();
    const out = [];
    let since = performance.now();
    for (const text of texts) {
      let promise = tokenCache.get(text);
      if (!promise) {
        if (performance.now() - since > 8) { await turn(); since = performance.now(); } // a look-up may go first
        while (later && urgent) { await (calm ??= Promise.withResolvers()).promise; since = performance.now(); }
        promise = segment(text, find);
        if (at === epoch) tokenCache.set(text, promise);
        promise.catch(() => tokenCache.delete(text));
      }
      out.push(await promise);
    }
    return out;
  } finally {
    if (!later && !--urgent) { calm?.resolve(); calm = null; }
  }
}
const channel = new MessageChannel();
const turns = [];
channel.port1.onmessage = () => turns.shift()?.();
channel.port1.unref?.(); channel.port2.unref?.();
const turn = () => new Promise((r) => { turns.push(r); channel.port2.postMessage(0); });

/** Every sense a word has in one dictionary. Homographs with the same reading are joined, best first. */
/** Every reading the main dictionary lists for each spelling: 各 is かく and おのおの. */
export async function readingsOf(terms) {
  const found = await findExact(terms);
  return new Map(terms.map((term) => [term, [...new Set((found.get(term) ?? [])
    .filter((l) => l.dict === order[0] && l.term === term).map((l) => wordKey(l.term, l.reading)))]]));
}

export async function sensesForWord(term, reading, dictId = order[0]) {
  const rows = (await findExact([term], { imported: isImported(dictId) })).get(term) ?? [];
  const want = toHiragana(reading || term);
  const mine = rows.filter((l) => l.dict === dictId && toHiragana(l.reading) === want);
  let lights = mine.filter((l) => l.term === term);
  if (!lights.length) lights = mine.filter((l) => rows.some((o) => o.term === term && sameWord(o, l)));
  const senses = (await entriesFor(lights)).flatMap((e) => e.senses);
  return senses.map((s, i) => ({ ...s, n: i + 1 }));
}

export async function listDictionaries() {
  const list = await Promise.all(order.map(manifest));
  return list.map((m, i) => (m
    ? { id: m.id, title: m.title, revision: m.revision, attribution: m.attribution, monolingual: m.monolingual, language: m.language, imported: isImported(m.id), entries: m.entries, senses: m.senses, labels: m.labels, enabled: !disabled.has(m.id), position: i, available: true }
    : { id: order[i], title: order[i], imported: isImported(order[i]), enabled: false, position: i, available: false }));
}

/**
 * @param {{order?:string[], enabled?:Record<string,boolean>, imported?:string[]}} options the order also decides which entry comes first in a match;
 *   imported: ids of the added dictionaries that exist now
 */
export async function setDictionaryOptions({ order: wanted, enabled, imported } = {}) {
  const known = [...DEFAULT_ORDER, ...(imported ?? order.filter(isImported))];
  if (wanted || imported) order = [...new Set([...(wanted ?? order).filter((id) => known.includes(id)), ...known])];
  indexCache.limit = Math.min(190_000_000, 100_000_000 + 30_000_000 * (known.length - DEFAULT_ORDER.length));
  if (enabled) disabled = new Set(order.filter((id) => (id in enabled ? !enabled[id] : disabled.has(id))));
  lookupCache.clear();
  tokenCache.clear();
  finder = null;
  epoch++;
  return listDictionaries();
}

/** Loads the manifests and the fullest shards so that the first hover is quick. */
export async function warmUp() {
  await findExact(['する', 'いる', 'ある', 'こと', 'それ', 'この', 'から', 'ない', 'と', 'は', 'が', 'に', 'の', 'を', 'で', 'も', 'た']);
}
export const _test = { findExact, indexCache, bodyCache };
