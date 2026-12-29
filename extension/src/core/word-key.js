/** wordKey = `${language}:${term}:${reading}`; Japanese readings are in hiragana. Pure. */

export function toHiragana(text) {
  return String(text ?? '').replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));
}

export function makeWordKey(term, reading, language = 'ja') {
  return `${language}:${term}:${language === 'ja' ? toHiragana(reading) : (reading ?? '')}`;
}

export function parseWordKey(wordKey) {
  const s = String(wordKey);
  const a = s.indexOf(':');
  const b = s.lastIndexOf(':');
  if (a < 0 || b <= a) return { language: 'ja', term: s, reading: '' };
  return { language: s.slice(0, a), term: s.slice(a + 1, b), reading: s.slice(b + 1) };
}

/** Storage form of a key. Latin letters are compared without case (some exports lowercase them). */
export const canonicalKey = (wordKey) => String(wordKey).toLowerCase();
