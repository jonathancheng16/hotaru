// Shared by the dictionary tests: serves the built packs from disk. Not a test itself.
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import * as service from '../src/background/dictionary-service.js';

const root = fileURLToPath(new URL('../dictionaries/', import.meta.url));
export const built = existsSync(`${root}jitendex/manifest.json`);
export const skip = built ? false : 'run tools/build-dictionaries.mjs first';
export let reads = [];
export const clearReads = () => { reads = []; };
service.setReader(async (path) => { reads.push(path); return fs.readFile(root + path); });
export { service };
