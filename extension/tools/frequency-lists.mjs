// Reads the downloaded frequency lists. Used by build-dictionaries.mjs and build-frequency.mjs.
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { toHiragana } from '../src/core/dictionary.js';

export const LIST_FILES = {
  drama: 'jiten_freq_Drama.zip', anime: 'jiten_freq_Anime.zip', movie: 'jiten_freq_Movie.zip', youtube: 'jiten_freq_YouTube.zip',
  novel: 'jiten_freq_Novel.zip', nonfiction: 'jiten_freq_NonFiction.zip', manga: 'jiten_freq_Manga.zip', webnovel: 'jiten_freq_WebNovel.zip',
  visualnovel: 'jiten_freq_VisualNovel.zip', game: 'jiten_freq_VideoGame.zip',
};

const unzip = (file, ...more) => execFileSync('unzip', [...more, file], { maxBuffer: 1 << 30, encoding: 'utf8' });
/** "term\treading" -> rank. ㋕ marks how common the word is when written in kana; the better of the two counts, as our words cover both.
 * @param {{written?:boolean}} [options] written: leave the ㋕ ranks out
 */
export function readList(file, { written = false } = {}) {
  const names = unzip(file, '-Z1').split('\n').filter((n) => /^term_meta_bank_\d+\.json$/.test(n));
  const ranks = new Map();
  for (const name of names) {
    for (const [term, mode, data] of JSON.parse(execFileSync('unzip', ['-p', file, name], { maxBuffer: 1 << 30, encoding: 'utf8' }))) {
      if (mode !== 'freq') continue;
      const inner = data?.frequency ?? data;
      if (written && String(inner?.displayValue ?? '').includes('㋕')) continue;
      const rank = Number(inner?.value ?? inner);
      if (!Number.isInteger(rank) || rank < 1) continue;
      const key = `${term.toLowerCase()}\t${toHiragana(data?.reading ?? term)}`;
      if (!(ranks.get(key) <= rank)) ranks.set(key, rank);
    }
  }
  return ranks;
}
