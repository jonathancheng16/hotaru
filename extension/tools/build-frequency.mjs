#!/usr/bin/env node
// Packs Yomitan-format frequency lists into dictionaries/frequency (layout: src/core/frequency.js).
// Run it after build-dictionaries.mjs, because only words that our dictionaries have are kept.
//   node tools/build-frequency.mjs [--lists DIR] [--out DIR]
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { IndexShard, toHiragana } from '../src/core/dictionary.js';
import { FREQUENCY_FORMAT, FREQUENCY_IDS, encodeRanks, shardOf } from '../src/core/frequency.js';
import { LIST_FILES, readList } from './frequency-lists.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const args = { lists: path.resolve(here, '../../frequency-lists'), out: path.resolve(here, '../dictionaries/frequency') };
for (let i = 2; i < process.argv.length; i += 2) {
  const name = process.argv[i].replace(/^--/, '');
  if (!(name in args) || !process.argv[i + 1]) { console.error(`Unknown or incomplete option ${process.argv[i]}`); process.exit(2); }
  args[name] = path.resolve(process.argv[i + 1]);
}
const SHARDS = 128;

// Every word our dictionaries can give, and which spellings belong to one word.
const words = new Map(); // key -> Set of group names
const groups = new Map(); // group name -> Set of keys
const dictionaries = path.resolve(here, '../dictionaries');
for (const dict of ['jitendex']) {
  const dir = path.join(dictionaries, dict, 'i');
  for (const file of fs.readdirSync(dir)) {
    const shard = new IndexShard(dict, gunzipSync(fs.readFileSync(path.join(dir, file))).toString('utf8'));
    for (const key of shard.map.keys()) {
      for (const row of shard.get(key)) {
        const reading = toHiragana(row.reading);
        const group = `${dict}:${row.seq}:${reading}`;
        // A word usually written in kana has the kana as its headword.
        for (const term of row.kana ? [row.term, row.reading] : [row.term]) {
          const word = `${term.toLowerCase()}\t${reading}`;
          if (!words.has(word)) words.set(word, new Set());
          words.get(word).add(group);
          if (!groups.has(group)) groups.set(group, new Set());
          groups.get(group).add(word);
        }
      }
    }
  }
}
console.log(`${words.size} words in the dictionaries`);

const ranks = new Map([...words.keys()].map((w) => [w, []]));
const lists = [];
FREQUENCY_IDS.forEach((id, i) => {
  const list = readList(path.join(args.lists, LIST_FILES[id]));
  let count = 0;
  for (const [word, mine] of words) {
    let rank = list.get(word);
    if (!rank) {
      for (const g of mine) for (const other of groups.get(g)) { const r = list.get(other); if (r && !(rank <= r)) rank = r; }
    }
    if (rank) { ranks.get(word)[i] = rank; count++; }
  }
  lists.push({ id, words: count });
  console.log(`  ${id}: ${list.size} in the list, ${count} words matched`);
});

const shards = Array.from({ length: SHARDS }, () => []);
for (const [word, row] of ranks) {
  if (!row.length) continue;
  const [term, reading] = word.split('\t');
  shards[shardOf(term, SHARDS)].push(`${term}\t${reading === toHiragana(term) ? '' : reading}\t${encodeRanks(Array.from(row, (r) => r ?? 0))}`);
}
fs.mkdirSync(args.out, { recursive: true });
let bytes = 0, largest = 0;
shards.forEach((lines, n) => {
  const data = gzipSync(lines.sort().join('\n'), { level: 9 });
  bytes += data.length; largest = Math.max(largest, data.length);
  fs.writeFileSync(path.join(args.out, `${n}.gz`), data);
});
const attribution = 'Drama, Anime, Movies, YouTube, Novels, Non-fiction, Manga, Web novels, Visual novels and Games: Jiten (https://jiten.moe), CC BY-SA 4.0.\n'
  + 'Changes: only words found in the dictionaries here are kept, and spellings of one word may share a rank.';
fs.writeFileSync(path.join(args.out, 'manifest.json'), JSON.stringify({ format: FREQUENCY_FORMAT, shards: SHARDS, lists, attribution }));
console.log(`${(bytes / 1e6).toFixed(1)} MB in ${SHARDS} files, largest ${Math.round(largest / 1e3)} KB`);
