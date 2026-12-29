#!/usr/bin/env node
// Makes the zip people download: the extension with manifest.json at the top, without tests, tools or test data.
//   node tools/build-release.mjs [output.zip]     (default: ../release/hotaru-<version>.zip)
// The zip is written here with node:zlib, so no `zip` program is needed, and the same files give the same bytes.
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const EXTENSION = fileURLToPath(new URL('..', import.meta.url));
/** Everything that ships is named here, so a new file elsewhere never slips in. */
const FILES = ['manifest.json', 'NOTICE.md'];
const FOLDERS = ['src', 'dictionaries'];
const LICENCE = /^licen[cs]e(\.(md|txt))?$/i;
/** Left behind by computers, not part of the extension. */
const JUNK = /^(\..*|__MACOSX|Thumbs\.db|desktop\.ini)$/i;

/** The licence file of the code: in the extension folder, or else in the folder around it. */
function licence(base) {
  for (const dir of [base, join(base, '..')]) {
    const name = readdirSync(dir).find((n) => LICENCE.test(n));
    if (name) return { name, path: join(dir, name) };
  }
  return null;
}

/** @returns {{name:string, path:string}[]} what goes into the zip, `name` being the path inside it, sorted */
export function releaseFiles(base = EXTENSION) {
  const out = [];
  const add = (name) => {
    const path = join(base, name);
    const stat = lstatSync(path);
    if (stat.isSymbolicLink()) throw new Error(`${name} is a link, not a file.`);
    if (stat.isFile()) { out.push({ name, path }); return; }
    for (const child of readdirSync(path)) if (!JUNK.test(child)) add(`${name}/${child}`);
  };
  for (const name of [...FILES, ...FOLDERS]) {
    if (!existsSync(join(base, name))) throw new Error(`${name} is missing from ${base}`);
    add(name);
  }
  const found = licence(base);
  if (found) out.push(found);
  return out.sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

const CRC = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
  return n >>> 0;
});
function crc32(bytes) {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) c = CRC[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/** A plain .zip (no zip64). Every file is dated 1 January 1980, so that building twice gives the same file. */
function zip(entries) {
  if (entries.length >= 0xffff) throw new Error('Too many files for a plain .zip.');
  const parts = [], table = [];
  let at = 0;
  for (const { name, path } of entries) {
    const data = readFileSync(path);
    // Already compressed files are stored as they are.
    const method = /\.(gz|png|jpg)$/i.test(name) ? 0 : 8;
    const packed = method ? deflateRawSync(data, { level: 9 }) : data;
    const label = Buffer.from(name, 'utf8');

    // The part both headers share: version needed, UTF-8 names, method, time, date, checksum, sizes, name length.
    const common = Buffer.alloc(26);
    common.writeUInt16LE(20, 0);
    common.writeUInt16LE(0x0800, 2);
    common.writeUInt16LE(method, 4);
    common.writeUInt16LE(0, 6);
    common.writeUInt16LE(0x0021, 8);
    common.writeUInt32LE(crc32(data), 10);
    common.writeUInt32LE(packed.length, 14);
    common.writeUInt32LE(data.length, 18);
    common.writeUInt16LE(label.length, 22);

    const local = Buffer.alloc(4);
    local.writeUInt32LE(0x04034b50, 0);
    parts.push(local, common, label, packed);

    const head = Buffer.alloc(6);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(0x0314, 4); // made on Unix, so the permissions below count
    const tail = Buffer.alloc(14); // comment length, disk, attributes, where the file starts
    tail.writeUInt32LE((0o100644 << 16) >>> 0, 6);
    tail.writeUInt32LE(at, 10);
    table.push(head, common, tail, label);

    at += 4 + common.length + label.length + packed.length;
  }
  const size = table.reduce((n, b) => n + b.length, 0);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(entries.length, 8);
  end.writeUInt16LE(entries.length, 10);
  end.writeUInt32LE(size, 12);
  end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, ...table, end]);
}

/** @returns {{out:string, names:string[], bytes:number, licence:boolean}} */
export function buildRelease(out, base = EXTENSION) {
  const { version } = JSON.parse(readFileSync(join(base, 'manifest.json'), 'utf8'));
  const target = resolve(out ?? join(base, '..', 'release', `hotaru-${version}.zip`));
  const entries = releaseFiles(base);
  const data = zip(entries);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, data);
  const names = entries.map((e) => e.name);
  return { out: target, names, bytes: data.length, licence: names.some((n) => LICENCE.test(n)) };
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const made = buildRelease(process.argv[2]);
  console.log(`${made.out}\n${made.names.length} files, ${(made.bytes / 1e6).toFixed(1)} MB`);
  if (!made.licence) console.warn('WARNING: no LICENSE file was found, so the zip has none. Add one before publishing.');
}
