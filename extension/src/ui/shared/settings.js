/**
 * Settings: defaults, merging and checking. Pure, so the service worker, pages and tests share it.
 * Stored in chrome.storage.local under the key `settings`.
 */

import { FREQUENCY_IDS, DEFAULT_LIST, isAddedList } from '../../core/frequency.js';

/**
 * Underline colors for new words. Amber and green are taken by "tracking" and "all in flashcards".
 * `page` is repeated in content/page.css, which has to be a plain file; a test compares them.
 */
export const NEW_COLORS = Object.freeze({
  blue: { label: 'Blue', page: '#6f9be8', video: '#8fb6f7' },
  red: { label: 'Red', page: '#e5484d', video: '#ff8080' },
  purple: { label: 'Purple', page: '#9a6ee0', video: '#c3a1ff' },
  pink: { label: 'Pink', page: '#e0569f', video: '#ff9ad0' },
  gray: { label: 'Gray', page: '#8d8d93', video: '#c9c9cf' },
});

export const DEFAULTS = Object.freeze({
  language: 'ja',
  masterDictionary: 'jitendex',
  dictionaryOrder: ['jitendex'], // added dictionaries follow, as `user-…`
  dictionariesOff: [],
  lookupCount: { enabled: true, showInPopup: true },
  popup: {
    trigger: 'hover', delayMs: 120, theme: 'dark', fontSize: 16, width: 440, maxHeight: 460,
    examples: false, nested: 'shift', closeAfterCard: true,
  },
  // New words are underlined only from rank rangeFrom to rangeTo in the list rangeList; 0 = no limit on that side.
  colors: { enabled: true, newColor: 'blue', new: true, tracking: true, covered: true, rangeList: DEFAULT_LIST, rangeFrom: 0, rangeTo: 0 },
  // shown: lists whose ranks the popup shows. added: lists added in Settings, [{id, label}]; only the service worker writes it.
  frequency: { shown: ['drama', 'anime', 'youtube', 'novel'], added: [] },
  pagePercent: true,
  sites: { off: [], colorsOff: [] },
  furigana: 'hover',
  video: {
    enabled: true, pauseOnHover: true, hideNative: true, otherSites: false, fontScale: 1, bottom: 11,
    background: 0.62, track: 'auto', offsetMs: 0,
    countUnique: false, // Subtitles menu: also the percentages that count each word once
  },
  keys: { previous: 'a', next: 'd', repeat: 'r', mine: 'e', overlay: 'v' },
  anki: {
    deck: '', model: '', fieldMap: {}, tags: ['hotaru'], knownIntervalDays: 21, duplicateScope: 'definition',
    editFirst: false, // show the edit form before a card is sent
    countAllListed: false, // count linked cards that list every definition of a word
  },
  // wordRecordings: fetch a recording of the word from JapanesePod101 (sends the word and its reading there).
  audio: { padBeforeMs: 250, padAfterMs: 350, allowReplay: true, wordRecordings: true },
  backup: { enabled: true, everyHours: 24, keep: 10, download: false },
  setupDone: false,
});

const LIMITS = {
  'colors.rangeFrom': [0, 1000000], 'colors.rangeTo': [0, 1000000],
  'popup.delayMs': [0, 1000], 'popup.fontSize': [12, 24], 'popup.width': [320, 720], 'popup.maxHeight': [240, 800],
  'video.fontScale': [0.5, 2.5], 'video.bottom': [2, 80], 'video.background': [0, 1], 'video.offsetMs': [-30000, 30000],
  'anki.knownIntervalDays': [1, 3650], 'audio.padBeforeMs': [0, 3000], 'audio.padAfterMs': [0, 3000],
  'backup.everyHours': [1, 720], 'backup.keep': [1, 100],
};
const CHOICES = {
  'colors.newColor': Object.keys(NEW_COLORS),
  'popup.trigger': ['hover', 'shift', 'click'], 'popup.theme': ['dark', 'light', 'auto'],
  'popup.nested': ['shift', 'pause', 'off'], furigana: ['hover', 'always', 'off'],
  'anki.duplicateScope': ['definition', 'word', 'none'],
};
/** Objects whose keys are chosen by the user: replaced as a whole, not merged. */
const FREE = new Set(['anki.fieldMap']);
const UNSAFE = new Set(['__proto__', 'constructor', 'prototype']);

const isPlain = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

const isList = (id) => FREQUENCY_IDS.includes(id) || isAddedList(id);
/** Values that need more than a list of choices. Lists that are gone (JPDB, BCCWJ, Netflix in older versions) fall back to the default. */
const CHECKS = {
  'colors.rangeList': (v) => (isList(v) ? v : undefined),
  'frequency.shown': (v) => (Array.isArray(v) ? [...new Set(v.filter(isList))] : undefined),
  'frequency.added': (v) => (Array.isArray(v)
    ? v.filter((l) => isPlain(l) && isAddedList(l.id)).map((l) => ({ id: l.id, label: String(l.label ?? '').slice(0, 200) || 'Your list' }))
    : undefined),
};

/** Returns `value` if it is acceptable at `path`, else undefined. */
function accept(path, value, example) {
  if (CHECKS[path]) return CHECKS[path](value);
  if (CHOICES[path]) return CHOICES[path].includes(value) ? value : undefined;
  if (LIMITS[path]) {
    const n = Number(value);
    if (!Number.isFinite(n) || value === '' || value === null) return undefined;
    return Math.min(LIMITS[path][1], Math.max(LIMITS[path][0], n));
  }
  if (FREE.has(path)) {
    if (!isPlain(value)) return undefined;
    return Object.fromEntries(Object.entries(value)
      .filter(([k, v]) => !UNSAFE.has(k) && typeof v === 'string')
      .map(([k, v]) => [k.slice(0, 200), v.slice(0, 2000)]));
  }
  if (Array.isArray(example)) {
    return Array.isArray(value) ? [...new Set(value.filter((v) => typeof v === 'string').map((v) => v.slice(0, 300)))] : undefined;
  }
  return typeof value === typeof example ? value : undefined;
}

function merge(base, patch, prefix, defaults) {
  const out = { ...base };
  if (!isPlain(patch)) return out;
  for (const [key, value] of Object.entries(patch)) {
    if (UNSAFE.has(key)) continue;
    const path = prefix ? `${prefix}.${key}` : key;
    const example = defaults?.[key];
    if (example === undefined) {
      // Unknown to this version of the interface: another module's setting. Keep it as it is.
      if (value !== undefined) out[key] = value;
      continue;
    }
    if (isPlain(example) && !FREE.has(path)) {
      out[key] = merge(isPlain(base?.[key]) ? base[key] : example, value, path, example);
    } else {
      const ok = accept(path, value, example);
      if (ok !== undefined) out[key] = ok;
    }
  }
  return out;
}

/** Complete settings from whatever is stored. */
export function withDefaults(stored) {
  return merge(structuredClone(DEFAULTS), stored ?? {}, '', DEFAULTS);
}

/** Settings saved while the extension was called Miner Japanese: its default names become the new ones. Runs once. */
export function renameDefaults(stored) {
  if (!stored?.anki) return stored;
  const anki = { ...stored.anki };
  for (const key of ['deck', 'model']) if (anki[key] === 'Miner Japanese') anki[key] = '';
  if (Array.isArray(anki.tags)) anki.tags = anki.tags.map((t) => (t === 'miner' ? 'hotaru' : t));
  return { ...stored, anki };
}

/** Apply a partial change. Arrays and the field map are replaced, everything else is merged. */
export function applyPatch(settings, patch) {
  return merge(withDefaults(settings), patch, '', DEFAULTS);
}

/** `{a:{b:1}}` from `('a.b', 1)`. */
export function patchFor(path, value) {
  return path.split('.').reduceRight((inner, key) => ({ [key]: inner }), value);
}

export function readPath(object, path) {
  return path.split('.').reduce((o, key) => (o == null ? undefined : o[key]), object);
}

/** Site name used by the per-site switches. */
export function siteOf(url) {
  try {
    const u = new URL(url);
    return /^https?:$/.test(u.protocol) ? u.host.replace(/^www\./, '') : '';
  } catch { return ''; }
}
