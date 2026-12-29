// Gives packs that are already built the keys.bin that tools/build-dictionaries.mjs now makes itself.
// node add-key-filter.mjs <extension folder> [folder to write to, default the packs themselves]
import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { pathToFileURL } from 'node:url';

const [root, out = path.join(process.argv[2], 'dictionaries')] = process.argv.slice(2);
const { createFilter, checksum } = await import(pathToFileURL(path.resolve(root, 'src/core/key-filter.js')));
const base = path.join(root, 'dictionaries');
for (const id of fs.readdirSync(base)) {
  if (!fs.existsSync(path.join(base, id, 'i'))) continue;
  const manifest = JSON.parse(fs.readFileSync(path.join(base, id, 'manifest.json'), 'utf8'));
  const filter = createFilter();
  let keys = 0;
  for (const shard of manifest.index.shards) {
    for (const line of gunzipSync(fs.readFileSync(path.join(base, id, 'i', `${shard}.gz`))).toString().split('\n')) {
      if (line) { filter.add(line.slice(0, line.indexOf('\t'))); keys++; }
    }
  }
  if (keys !== manifest.keys) throw new Error(`${id}: ${keys} keys in the shards, ${manifest.keys} in the manifest`);
  fs.mkdirSync(path.join(out, id), { recursive: true });
  fs.writeFileSync(path.join(out, id, 'keys.bin'), filter.words);
  fs.writeFileSync(path.join(out, id, 'manifest.json'), JSON.stringify({ ...manifest, filter: checksum(filter.words) }));
  console.log(id, keys, 'keys', checksum(filter.words));
}
