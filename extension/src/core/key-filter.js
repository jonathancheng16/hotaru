// A small bit pattern that knows every dictionary key, so that most strings that are in no dictionary
// are dropped without a look-up. "No" is always right; "yes" is wrong about once in 300 times and only
// costs a look-up that finds nothing. Made by tools/build-dictionaries.mjs, kept as <pack>/keys.bin.
//
// Katakana and hiragana count as the same. Old kanji do not: whoever asks has to try the modern
// spelling too, because the character map belongs to one pack and this file must not depend on it.

const BITS = 1 << 24, MASK = BITS - 1;
const PREFIX = '\x01'; // marks the beginning of a key, as opposed to a whole key
export const PREFIX_LENGTH = 6;

export function createFilter(words = new Uint32Array(BITS >>> 5)) {
  let step = 0;
  const hash = (text) => {
    let a = 0x811c9dc5, b = 0x9747b28c;
    for (let i = 0; i < text.length; i++) {
      let c = text.charCodeAt(i);
      if (c >= 0x30a1 && c <= 0x30f6) c -= 0x60;
      a = Math.imul(a ^ c, 0x01000193);
      b = Math.imul(b ^ c, 0x5bd1e995);
      b ^= b >>> 15;
    }
    step = b | 1;
    return a ^ (a >>> 13);
  };
  const put = (text) => {
    let a = hash(text);
    for (let k = 0; k < 4; k++) { words[(a & MASK) >>> 5] |= 1 << (a & 31); a = (a + step) | 0; }
  };
  const has = (text) => {
    let a = hash(text);
    for (let k = 0; k < 4; k++) { if (!(words[(a & MASK) >>> 5] & (1 << (a & 31)))) return false; a = (a + step) | 0; }
    return true;
  };
  return {
    words,
    add(key) {
      put(key);
      for (let n = 2; n <= PREFIX_LENGTH && n <= key.length; n++) put(PREFIX + key.slice(0, n));
    },
    has,
    /** Does any key begin like this? For two characters or more. */
    begins: (text) => has(PREFIX + text.slice(0, PREFIX_LENGTH)),
  };
}

/** Goes into the manifest, so that a damaged file, or one from another build, is never trusted. */
export function checksum(words) {
  let h = 0x811c9dc5;
  for (let i = 0; i < words.length; i++) { h = Math.imul(h ^ words[i], 0x01000193); h ^= h >>> 15; }
  return `${words.length}-${(h >>> 0).toString(16)}`;
}
