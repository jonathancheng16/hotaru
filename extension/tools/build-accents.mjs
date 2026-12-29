#!/usr/bin/env node
// Takes the pitch accents out of UniDic for build-dictionaries.mjs. Only needed again for a newer UniDic.
//   node tools/build-accents.mjs <unzipped unidic-cwj folder with sys.dic and licenses/BSD>
// UniDic 3.1.0: https://cotonoha-dic.s3-ap-northeast-1.amazonaws.com/unidic-3.1.0.zip
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { toHiragana } from '../src/core/dictionary.js';

const source = process.argv[2];
if (!source) { console.error('Give the UniDic folder.'); process.exit(2); }
const out = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data');

/** The feature lines of a MeCab dictionary: a 72-byte header, a search tree, the tokens, then the lines. */
function features(file) {
  const data = fs.readFileSync(file);
  const [tree, tokens, size] = [24, 28, 32].map((at) => data.readUInt32LE(at));
  const from = 72 + tree + tokens;
  return data.subarray(from, from + size).toString('utf8').split('\0');
}
/** One CSV line; only fields with a comma are quoted. */
const fields = (line) => [...line.matchAll(/"([^"]*)"(?:,|$)|([^,]*)(?:,|$)/g)].map((m) => m[1] ?? m[2]);

const found = new Map();
for (const line of features(path.join(source, 'sys.dic'))) {
  const f = fields(line);
  if (f.length < 29 || f[1] === '固有名詞') continue;
  const term = f[10], reading = toHiragana(f[21]), accent = f[24];
  if (!/^\d+(,\d+)*$/.test(accent) || /[\t\n]/.test(term)) continue;
  const key = `${term}\t${reading === toHiragana(term) ? '' : reading}`;
  if (!found.has(key)) found.set(key, new Set());
  found.get(key).add(accent);
}
// Words with the same spelling and reading but different accents cannot be told apart, so those are left out.
const lines = [...found].filter(([, set]) => set.size === 1).map(([key, set]) => `${key}\t${[...set][0]}`).sort();
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, 'unidic-accents.tsv.gz'), gzipSync(lines.join('\n'), { level: 9 }));
fs.copyFileSync(path.join(source, 'licenses/BSD'), path.join(out, 'LICENSE-UniDic.txt'));
console.log(`${lines.length} words with accents, ${found.size - lines.length} ambiguous ones left out`);
