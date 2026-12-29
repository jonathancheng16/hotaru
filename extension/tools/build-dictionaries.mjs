#!/usr/bin/env node
// Turns unzipped Yomitan-format-3 folders into the packs described in src/core/dictionary.js.
//   node tools/build-dictionaries.mjs [--jitendex DIR] [--lists DIR] [--out DIR]
// Pitch accents come from tools/data/unidic-accents.tsv.gz (tools/build-accents.mjs), how basic a word is from Jiten's
// frequency lists. Source folders are only ever read.
import fs from 'node:fs';
import path from 'node:path';
import { gzipSync, gunzipSync } from 'node:zlib';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { PACK_FORMAT, toHiragana, isKana, indexShardOf, encodeRow, encodeSense } from '../src/core/dictionary.js';
import { createFilter, checksum } from '../src/core/key-filter.js';
import { LIST_FILES, readList } from './frequency-lists.mjs';
import { setLevels } from './word-levels.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const args = { jitendex: path.join(root, 'jitendex-yomitan'), lists: path.join(root, 'frequency-lists'), out: path.resolve(here, '../dictionaries') };
for (let i = 2; i < process.argv.length; i += 2) {
  const name = process.argv[i].replace(/^--/, '');
  if (!(name in args) || !process.argv[i + 1]) { console.error(`Unknown or incomplete option ${process.argv[i]}`); process.exit(2); }
  args[name] = path.resolve(process.argv[i + 1]);
}

// ---- structured-content helpers -------------------------------------------------------------
const kids = (x) => (x == null || typeof x === 'string' ? [] : Array.isArray(x) ? x : Array.isArray(x.content) ? x.content : x.content == null ? [] : [x.content]);
const kind = (x) => x?.data?.name ?? x?.data?.content ?? '';
/** Plain text without furigana. `skip` = names of nodes to leave out. */
function text(x, skip) {
  if (x == null) return '';
  if (typeof x === 'string') return x;
  if (Array.isArray(x)) return x.map((y) => text(y, skip)).join('');
  if (x.tag === 'rt' || x.tag === 'rp') return '';
  if (x.tag === 'img') return x.title ?? '';
  if (x.tag === 'br') return '\n';
  if (skip?.has(kind(x))) return '';
  return text(x.content, skip);
}
const clean = (s) => s.replace(/[ \t\u00a0]+/g, ' ').replace(/\s*\n\s*/g, ' ').trim();
/** All nodes of the given kinds, not looking inside a node already taken. */
function find(x, names, out = []) {
  if (x == null || typeof x === 'string') return out;
  if (!Array.isArray(x) && names.includes(kind(x))) { out.push(x); return out; }
  for (const y of kids(x)) find(y, names, out);
  return out;
}
function* rows(dir) {
  const files = fs.readdirSync(dir).filter((f) => /^term_bank_\d+\.json$/.test(f)).sort((a, b) => a.match(/\d+/)[0] - b.match(/\d+/)[0]);
  for (const f of files) yield* JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
}
const uniq = (a) => [...new Set(a)];

// ---- sense ids ------------------------------------------------------------------------------
const norm = (s) => s.normalize('NFKC').replace(/\s+/g, ' ').trim().toLowerCase();
const digest = (parts) => createHash('sha1').update(parts.join('\x1f')).digest('hex').slice(0, 10);
/** Gives every sense of one sequence its hash; identical senses are merged. Returns old index -> new index. */
function hashSenses(senses, stats) {
  const base = senses.map((s) => digest([...s.gloss.map(norm), '\x1d', ...[...s.pos].sort()]));
  const count = {};
  for (const h of base) count[h] = (count[h] ?? 0) + 1;
  const kept = [], at = {}, map = [];
  senses.forEach((s, i) => {
    let hash = base[i];
    // Same gloss and part of speech twice in one entry: tell them apart by label, note and reference.
    if (count[hash] > 1) { hash = digest([base[i], ...s.misc.map(norm), '\x1d', ...s.notes.map(norm), '\x1d', ...s.refs.map((r) => norm(r[1]))]); stats.sharedText++; }
    if (at[hash] !== undefined) { stats.mergedSenses++; kept[at[hash]].examples.push(...s.examples); map[i] = at[hash]; return; }
    at[hash] = map[i] = kept.length;
    kept.push({ ...s, hash });
  });
  return { senses: kept, map };
}

// ---- Jitendex -------------------------------------------------------------------------------
const labels = {};
const infoOf = (nodes, name) => nodes.filter((c) => kind(c) === name).map((c) => { if (name === 'part-of-speech-info') labels[c.data.code] ??= [text(c), c.title]; return c; });
const FOOTNOTE = new Set(['attribution-footnote']);
function miscOf(nodes) {
  return [...infoOf(nodes, 'misc-info').map((c) => text(c)), ...infoOf(nodes, 'field-info').map((c) => text(c)), ...infoOf(nodes, 'dialect-info').map((c) => `${text(c)} dialect`)];
}
function jitendexSense(node, pos, groupMisc, only) {
  const s = { pos, gloss: [], misc: uniq([...groupMisc, ...miscOf(kids(node))]), notes: [], examples: [], refs: [], only };
  for (const g of find(node, ['glossary'])) for (const li of kids(g)) { const t = clean(text(li)); if (t) s.gloss.push(t); }
  for (const extra of find(node, ['extra-info'])) {
    for (const c of find(extra, ['example-sentence', 'sense-note', 'xref', 'antonym', 'lang-source', 'info-gloss'])) {
      const part = (name) => clean(text(find(c, [name]), FOOTNOTE));
      switch (kind(c)) {
        case 'example-sentence': { const ja = part('example-sentence-a'); if (ja) s.examples.push([ja, part('example-sentence-b')]); break; }
        case 'sense-note': s.notes.push(part('sense-note-content')); break;
        case 'xref': case 'antonym': {
          const k = kind(c);
          s.refs.push([k === 'xref' ? 'see' : 'antonym', clean(text(find(c, [`${k}-content`]), new Set(['reference-label']))), part(`${k}-glossary`)]);
          break;
        }
        case 'lang-source': {
          const w = part('lang-source-wasei');
          s.notes.push(`From ${clean(text(find(c, ['lang-source-content']), new Set(['lang-source-wasei'])))}${w ? ` (${w})` : ''}`);
          break;
        }
        case 'info-gloss': {
          const label = part('info-gloss-label'), body = part('info-gloss-content');
          if (s.gloss.length) s.notes.push(`${label}: ${body}`); else s.gloss.push(body);
        }
      }
    }
  }
  return s;
}
function parseJitendex(row, stats) {
  const senses = [];
  for (const group of find(row[5].map((e) => e.content), ['sense-group'])) {
    const parts = kids(group);
    const pos = infoOf(parts, 'part-of-speech-info').map((c) => c.data.code);
    const misc = miscOf(parts);
    // "〔あそこ・アソコ only〕" is a bare span between the labels and the senses.
    const limit = parts.filter((c) => c?.tag === 'span' && !kind(c)).map((c) => clean(text(c))).find((t) => /^〔.* only〕$/.test(t));
    const only = limit ? limit.slice(1, -6) : null;
    for (const node of find(parts, ['sense'])) {
      const s = jitendexSense(node, pos, misc, only);
      if (s.gloss.length) senses.push(s); else stats.emptySenses++;
    }
  }
  return senses;
}
const allowed = (only, term, reading) => !only || only.split(/[・、]/).some((o) => o === term || o === reading) || only === term || only === reading;

// ---- writing --------------------------------------------------------------------------------
const INDEX_TARGET = 220_000, BODY_TARGET = 200_000; // uncompressed bytes
const bytes = (s) => Buffer.byteLength(s);

/** @param entries Map seq -> {senses, notes, order}; rows {term, reading, seq, ...}; aliases [{key,row}] */
function writePack(id, meta, entries, light, aliases) {
  const dir = path.join(args.out, id);
  const tmp = `${dir}.new`;
  fs.rmSync(tmp, { recursive: true, force: true });
  fs.mkdirSync(path.join(tmp, 'i'), { recursive: true });
  fs.mkdirSync(path.join(tmp, 'b'));

  // Bodies in reading order, so that homophones and prefixes of a kana text sit together.
  const best = new Map();
  for (const r of light) if (!best.has(r.seq) || r.score > best.get(r.seq).score) best.set(r.seq, r);
  const order = [...entries.keys()].filter((s) => best.has(s)).map((seq) => [toHiragana(best.get(seq).reading), seq]);
  order.sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : a[1] - b[1]));
  const sizes = { index: [], body: [] };
  let chunk = [], size = 0, shard = 0, senseCount = 0;
  const shardOf = new Map();
  const put = (file, data, list) => {
    const gz = gzipSync(data, { level: 9 });
    fs.writeFileSync(path.join(tmp, file), gz);
    list.push(gz.length);
  };
  const flush = () => { if (chunk.length) { put(`b/${shard}.gz`, `{${chunk.join(',')}}`, sizes.body); shard++; chunk = []; size = 0; } };
  for (const [, seq] of order) {
    const e = entries.get(seq);
    senseCount += e.senses.length;
    const json = `"${seq}":${JSON.stringify(e.notes?.length ? { s: e.senses.map(encodeSense), n: e.notes } : { s: e.senses.map(encodeSense) })}`;
    if (size && size + bytes(json) > BODY_TARGET) flush();
    chunk.push(json); size += bytes(json); shardOf.set(seq, shard);
  }
  flush();

  const keys = new Map();
  const add = (key, row) => { if (!keys.has(key)) keys.set(key, new Set()); keys.get(key).add(row); };
  for (const r of light) {
    r.shard = shardOf.get(r.seq);
    add(r.term, r);
    add(toHiragana(r.reading), r);
  }
  for (const a of aliases) add(a.key, a.row);
  const lines = [], load = {};
  for (const [key, set] of keys) {
    const list = [...set].sort((a, b) => b.score - a.score || b.level - a.level || b.senses - a.senses || a.seq - b.seq || (a.term < b.term ? -1 : 1));
    const line = `${key}\t${list.map((r) => encodeRow(key, r)).join('\x1e')}\n`;
    lines.push([key, line]);
    const first = toHiragana(String.fromCodePoint(key.codePointAt(0)));
    load[first] = (load[first] ?? 0) + bytes(line);
  }
  lines.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const table = { small: 1, split: {} };
  let small = 0;
  for (const [c, n] of Object.entries(load)) if (n > INDEX_TARGET / 2) table.split[c] = n > INDEX_TARGET ? Math.ceil(n / INDEX_TARGET) : 0; else small += n;
  table.small = Math.max(1, Math.ceil(small / (INDEX_TARGET / 2)));
  const shards = new Map();
  for (const [key, line] of lines) {
    const name = indexShardOf(table, key);
    shards.set(name, (shards.get(name) ?? '') + line);
  }
  for (const [name, data] of shards) put(`i/${name}.gz`, data, sizes.index);

  const filter = createFilter();
  for (const key of keys.keys()) filter.add(key);
  fs.writeFileSync(path.join(tmp, 'keys.bin'), filter.words);

  const manifest = { format: PACK_FORMAT, id, ...meta, entries: order.length, rows: light.length, senses: senseCount, keys: keys.size, aliases: aliases.length, index: { ...table, shards: [...shards.keys()] }, bodies: shard, filter: checksum(filter.words) };
  fs.writeFileSync(path.join(tmp, 'manifest.json'), JSON.stringify(manifest));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.renameSync(tmp, dir);
  const sum = (a) => a.reduce((x, y) => x + y, 0), mb = (n) => `${(n / 1e6).toFixed(1)} MB`, kb = (n) => `${Math.round(n / 1e3)} KB`;
  console.log(`  index ${sizes.index.length} shards, ${mb(sum(sizes.index))}, largest ${kb(Math.max(...sizes.index))}; bodies ${sizes.body.length} shards, ${mb(sum(sizes.body))}, largest ${kb(Math.max(...sizes.body))}`);
  console.log(`  ${manifest.entries} entries, ${manifest.rows} spellings, ${manifest.senses} senses, ${manifest.keys} keys`);
}
const indexInfo = (dir) => { const x = JSON.parse(fs.readFileSync(path.join(dir, 'index.json'), 'utf8')); return { title: x.title, revision: x.revision, attribution: x.attribution }; };
// ---- pitch accents and basic words ----------------------------------------------------------
/** "term\treading" -> accents, likeliest first. */
const accents = new Map(gunzipSync(fs.readFileSync(path.join(here, 'data/unidic-accents.tsv.gz'))).toString('utf8').trimEnd().split('\n').map((line) => {
  const [term, reading, list] = line.split('\t');
  return [`${term}\t${reading || toHiragana(term)}`, list.split(',').map(Number)];
}));
const ACCENT_CREDIT = 'Pitch accents: UniDic 3.1.0 (unidic-cwj), © The UniDic Consortium, used under the BSD License. See dictionaries/jitendex/LICENSE-UniDic.txt.';
const LEVEL_CREDIT = 'Which words are basic: worked out from the frequency lists of Jiten (https://jiten.moe), CC BY-SA 4.0.';
/** Speech and writing of different kinds; word-levels.mjs takes the best rank. */
const LEVEL_LISTS = ['drama', 'youtube', 'novel', 'nonfiction'];

// ---- jitendex -------------------------------------------------------------------------------
console.log('jitendex');
{
  const stats = { emptySenses: 0, sharedText: 0, mergedSenses: 0, noSenses: 0, restricted: 0, unresolved: [], accented: 0 };
  const entries = new Map(), light = [], redirects = [], bySeq = new Map();
  let total = 0;
  for (const row of rows(args.jitendex)) {
    total++;
    const [term, reading0, tags, rules, score, glossary, seq] = row;
    if (seq < 0) {
      const link = find(glossary[0].content, ['redirect-glossary'])[0];
      const a = kids(link).find((c) => c?.tag === 'a');
      redirects.push({ key: term, seq: -seq, old: /old\skanji/.test(tags), target: Array.isArray(glossary[1]) ? glossary[1][0] : text(a), reading: new URLSearchParams(a?.href ?? '').get('primary_reading') });
      continue;
    }
    if (!entries.has(seq)) {
      const senses = parseJitendex(row, stats);
      const h = hashSenses(senses, stats);
      entries.set(seq, { senses: h.senses, only: senses.map((s) => s.only), map: h.map });
    }
    const e = entries.get(seq);
    if (!e.senses.length) { stats.noSenses++; continue; }
    const reading = reading0 || term;
    let select = uniq(e.map.filter((_, i) => allowed(e.only[i], term, reading)));
    if (!select.length || select.length === e.senses.length) select = null; else stats.restricted++;
    const used = select ? select.map((i) => e.senses[i]) : e.senses;
    const key = `${term}\t${toHiragana(reading)}`;
    const accent = accents.get(key) ?? [];
    if (accent.length) stats.accented++;
    const flags = (tags.includes('★') ? 'c' : '') + (used[0].misc.includes('kana') ? 'k' : '')
      + (tags.includes('irregular') ? 'i' : tags.includes('rarely') ? 'r' : tags.includes('obsolete') ? 'o' : tags.includes('ateji') ? 'a' : '');
    const r = { term, reading, seq, score, level: 0, rules: rules ? rules.split(' ') : [], pos: uniq(used.flatMap((s) => s.pos)), flags, select, accents: accent, senses: used.length };
    light.push(r);
    if (!bySeq.has(seq)) bySeq.set(seq, []);
    bySeq.get(seq).push(r);
  }
  setLevels(light, LEVEL_LISTS.map((id) => {
    const file = path.join(args.lists, LIST_FILES[id]);
    return { all: readList(file), written: readList(file, { written: true }) };
  }));

  // Old kanji: learn 學→学 from the redirects, then keep only those the character map cannot produce.
  const isKanji = (c) => /\p{Script=Han}/u.test(c);
  const modern = new Set(light.filter((r) => r.score >= 0).flatMap((r) => [...r.term]));
  const votes = {};
  for (const r of redirects) {
    const a = [...r.key], b = [...r.target];
    if (!r.old || a.length !== b.length) continue;
    a.forEach((c, i) => { if (c !== b[i] && isKanji(c) && isKanji(b[i]) && !modern.has(c)) (votes[c] ??= {})[b[i]] = (votes[c][b[i]] ?? 0) + 1; });
  }
  const oldKanji = {};
  for (const [c, v] of Object.entries(votes)) {
    const [[to, n]] = Object.entries(v).sort((x, y) => y[1] - x[1]);
    if (n / Object.values(v).reduce((x, y) => x + y, 0) >= 0.9) oldKanji[c] = to;
  }
  const modernise = (s) => [...s].map((c) => oldKanji[c] ?? c).join('');
  const aliases = [], present = new Set(light.map((r) => `${r.term}\t${r.seq}`));
  let byMap = 0;
  const rest = [];
  for (const r of redirects) {
    const m = modernise(r.key);
    if (m !== r.key && present.has(`${m}\t${r.seq}`)) byMap++; else rest.push([r, m]);
  }
  const restKeys = new Set(rest.map(([r]) => `${r.key}\t${r.seq}`));
  for (const [r, m] of rest) {
    if (m !== r.key && restKeys.has(`${m}\t${r.seq}`)) { byMap++; continue; }
    const list = (bySeq.get(r.seq) ?? []).filter((x) => x.term === r.target).sort((x, y) => y.score - x.score);
    const row = list.find((x) => x.reading === r.reading) ?? list[0];
    if (row) aliases.push({ key: r.key, row }); else stats.unresolved.push(`${r.key}→${r.target}`);
  }
  console.log(`  read ${total} rows; ${redirects.length} redirect rows became ${aliases.length} alias keys and ${Object.keys(oldKanji).length} old-kanji mappings covering ${byMap}; skipped ${stats.unresolved.length} with no target ${stats.unresolved.slice(0, 5).join('、')}, ${stats.noSenses} rows without a definition`);
  const info = indexInfo(args.jitendex);
  writePack('jitendex', { ...info, attribution: [info.attribution, ACCENT_CREDIT, LEVEL_CREDIT, 'Licenses: https://creativecommons.org/licenses/by-sa/4.0/ and, for JMdict, https://www.edrdg.org/edrdg/licence.html', 'Changes: Jitendex is repacked as plain text for this extension, with the accents and basic words added.'].join('\n\n'), language: 'en', monolingual: false, labels, oldKanji }, entries, light, aliases);
  fs.copyFileSync(path.join(here, 'data/LICENSE-UniDic.txt'), path.join(args.out, 'jitendex/LICENSE-UniDic.txt'));
  console.log(`  ${stats.restricted} spellings show only some senses ("X only"); accents on ${stats.accented} spellings (${(100 * stats.accented / light.length).toFixed(1)}%), ${light.filter((r) => r.flags.includes('c') && r.accents.length).length} of ${light.filter((r) => r.flags.includes('c')).length} common ones`);
  console.log(`  ${stats.emptySenses} empty senses dropped, ${stats.sharedText} senses share gloss+pos within an entry, ${stats.mergedSenses} exact repeats merged`);
}
