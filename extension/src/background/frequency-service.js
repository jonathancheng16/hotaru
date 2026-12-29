// Ranks of words in the frequency lists, for the service worker. Files are read when first needed.
// The built-in lists are one pack in the extension folder; each list added in Settings is a pack of its own in IndexedDB.

import { FREQUENCY_FORMAT, parseShard, decodeRanks, shardOf } from '../core/frequency.js';
import { parseWordKey, toHiragana } from '../core/word-key.js';
import { listImportedFrequency, readImported } from './imported-store.js';

async function readFromExtension(path) {
  const response = await fetch(chrome.runtime.getURL(`dictionaries/frequency/${path}`));
  if (!response.ok) throw new Error(`Frequency file missing: ${path}`);
  return response;
}
let readFile = readFromExtension;
/** Added lists: () -> [{id, manifest}], and their files: (id, path) -> bytes. Tests pass their own. */
let listAdded = () => (typeof indexedDB === 'undefined' ? [] : listImportedFrequency());
let readAdded = (id, path) => readImported(`${id}/${path}`);

/** One pack: its manifest and its files, kept once read. All of them together are a few MB. */
function makeSource(read, knownManifest) {
  let manifest = knownManifest ? Promise.resolve(knownManifest) : null;
  const shards = new Map(); // number -> Promise<Map>
  async function readText(path) {
    const source = await read(path);
    if (typeof source === 'string') return source;
    const response = source instanceof Response ? source : new Response(source);
    return path.endsWith('.gz') ? new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).text() : response.text();
  }
  return {
    manifest() {
      if (!manifest) {
        const reading = manifest = readText('manifest.json').then((t) => {
          const m = JSON.parse(t);
          if (m.format !== FREQUENCY_FORMAT) throw new Error('The frequency lists have another format; build them again.');
          return m;
        });
        reading.catch(() => { if (manifest === reading) manifest = null; });
      }
      return manifest;
    },
    shard(n) {
      let promise = shards.get(n);
      if (!promise) {
        promise = readText(`${n}.gz`).then(parseShard);
        shards.set(n, promise);
        promise.catch(() => shards.delete(n));
      }
      return promise;
    },
  };
}

let builtIn = makeSource((path) => readFile(path));
let added = null; // Promise<source[]>

/** Tests pass their own reader for the built-in lists: path -> Uint8Array. */
export function setReader(fn) { readFile = fn; builtIn = makeSource((path) => readFile(path)); }
/** Tests pass where added lists come from. */
export function setAddedLists(list, read) { listAdded = list; readAdded = read; added = null; }
/** Call after a list was added or removed. */
export function reloadAdded() { added = null; }

function addedSources() {
  if (!added) {
    added = Promise.resolve().then(listAdded).then((all) => all.map(({ id, manifest }) => makeSource((path) => readAdded(id, path), manifest)))
      .catch((error) => { console.warn('Added frequency lists are unavailable', error); added = null; return []; });
  }
  return added;
}
const quiet = (promise) => promise.catch((error) => { console.warn('Frequency lists are unavailable', error); return null; });

/** Every pack that can be read, built-in first. */
async function sources() {
  const all = [builtIn, ...await addedSources()];
  const manifests = await Promise.all(all.map((s) => quiet(s.manifest())));
  return all.map((s, i) => ({ ...s, m: manifests[i] })).filter((s) => s.m);
}

/** The line of one word in one pack, or undefined. */
async function lineOf(source, key) {
  const { term, reading } = parseWordKey(key);
  if (!term) return undefined;
  const small = term.toLowerCase();
  // イル is counted as いる when the list has no entry in katakana. '*': a list that gives no reading.
  for (const t of new Set([small, toHiragana(small)])) {
    const shard = await source.shard(shardOf(t, source.m.shards));
    const text = shard.get(`${t}\t${reading || toHiragana(t)}`) ?? shard.get(`${t}\t*`);
    if (text !== undefined) return text;
  }
  return undefined;
}

/** word key -> list id -> rank, over every pack. */
async function raw(wordKeys, onlyList) {
  const out = new Map();
  const keys = [...new Set(wordKeys)];
  for (const source of await sources()) {
    const lists = source.m.lists;
    if (onlyList && !lists.some((l) => l.id === onlyList)) continue;
    await Promise.all(keys.map(async (key) => {
      let text;
      try { text = await lineOf(source, key); } catch (error) { console.warn('A frequency file can’t be read', error); return; }
      if (text === undefined) return;
      const ranks = out.get(key) ?? {};
      decodeRanks(text).forEach((r, i) => { if (r && lists[i]) ranks[lists[i].id] = r; });
      out.set(key, ranks);
    }));
  }
  return out;
}

/** Never fails: without the files there are simply no ranks. */
async function quietly(work, fallback) {
  try { return await work(); } catch (error) { console.warn('Frequency lists are unavailable', error); return fallback; }
}

/** @returns {Promise<Record<string, Record<string, number>>>} word key -> list id -> rank; lists without the word are left out */
export const ranksOf = (wordKeys) => quietly(async () => {
  const out = await raw(wordKeys);
  return Object.fromEntries([...out].filter(([, r]) => Object.keys(r).length));
}, {});

/** @returns {Promise<Record<string, number>>} word key -> rank in one list */
export const ranksIn = (wordKeys, list) => quietly(async () => {
  const out = await raw(wordKeys, list);
  return Object.fromEntries([...out].flatMap(([key, r]) => (r[list] ? [[key, r[list]]] : [])));
}, {});

/**
 * Every word of one list, down to a rank, most common first. Reads all files, so keep the answer.
 * @returns {Promise<Array<{term:string, reading:string, rank:number}>>} fails when the files are missing
 */
export async function wordsOf(list, maxRank = Infinity) {
  const source = (await sources()).find((s) => s.m.lists.some((l) => l.id === list));
  if (!source) throw new Error('This frequency list was not found.');
  const i = source.m.lists.findIndex((l) => l.id === list);
  const out = [];
  await Promise.all(Array.from({ length: source.m.shards }, async (_, n) => {
    for (const [key, text] of await source.shard(n)) {
      const rank = decodeRanks(text)[i];
      if (!rank || rank > maxRank) continue;
      const at = key.indexOf('\t');
      const reading = key.slice(at + 1);
      out.push({ term: key.slice(0, at), reading: reading === '*' ? toHiragana(key.slice(0, at)) : reading, rank });
    }
  }));
  return out.sort((a, b) => a.rank - b.rank || (a.term < b.term ? -1 : 1));
}
