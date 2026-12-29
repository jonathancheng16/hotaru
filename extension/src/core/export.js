/**
 * Spreadsheet, CSV and JSON backup from the data returned by word-store exportAll(). Pure.
 */
import { writeXlsx } from './xlsx.js';
import { buildWordState, dictOfSense, isCovered } from './status.js';
import { parseWordKey, canonicalKey } from './word-key.js';
import { RESTORE_COLUMN, restoreCell } from './import-own.js';

const WORD_LABEL = { new: 'New', tracking: 'Learning', covered: 'Covered', known: 'Known', ignored: 'Ignored' };
const SENSE_LABEL = { new: 'New', in_flashcards: 'In flashcards', known: 'Known', dismissed: 'Dismissed' };
const LANGUAGE = { ja: 'Japanese', zh: 'Mandarin', yue: 'Cantonese' };

const pad = (n) => String(n).padStart(2, '0');
export function localDate(ms) {
  if (ms === null || ms === undefined || ms === '') return '';
  const d = new Date(ms);
  return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

const groupBy = (list, key) => {
  const m = new Map();
  for (const item of list) {
    const k = item[key];
    if (!m.has(k)) m.set(k, []);
    m.get(k).push(item);
  }
  return m;
};

const glossText = (s) => (Array.isArray(s?.gloss) ? s.gloss.join('; ') : String(s?.gloss ?? ''));

/**
 * @param {object} data exportAll() result
 * @param {object} [opts] now, master, dictionaryVersion, frequencyRank(wordKey)
 * @returns {Array<{name:string, header:string[], rows:any[][], widths?:number[]}>}
 */
export function buildSheets(data, opts = {}) {
  const { now = Date.now(), master = 'jitendex', dictionaryVersion = '', frequencyRank } = opts;
  const words = new Map((data.words ?? []).map((w) => [w.wordKey, w]));
  const lookups = new Map((data.lookups ?? []).map((l) => [l.wordKey, l]));
  const senses = groupBy(data.senses ?? [], 'wordKey');
  const cards = new Map((data.cards ?? []).map((c) => [c.id, c]));
  const links = data.cardSenses ?? [];
  const cardCount = new Map();
  for (const l of links) {
    if (cards.get(l.cardId)?.state === 'deleted') continue;
    const k = `${l.wordKey}\n${l.senseId}`;
    cardCount.set(k, (cardCount.get(k) ?? 0) + 1);
  }

  const keys = [...new Set([...words.keys(), ...lookups.keys(), ...senses.keys()])].sort();
  const wordRows = [];
  const senseRows = [];
  const names = new Map(); // wordKey -> {term, reading}
  for (const key of keys) {
    const word = words.get(key);
    const lookup = lookups.get(key);
    const parsed = parseWordKey(key);
    const term = word?.term ?? lookup?.term ?? parsed.term;
    const reading = word?.reading ?? lookup?.reading ?? parsed.reading;
    names.set(key, { term, reading });
    const stored = senses.get(key) ?? [];
    const state = buildWordState({ wordKey: key, word, senseRows: stored, lookup, master });
    wordRows.push([
      term, reading, LANGUAGE[parsed.language] ?? parsed.language, (word?.pos ?? []).join(', '),
      WORD_LABEL[state.status], state.total ? state.covered : '', state.total || '',
      frequencyRank?.(key) ?? '', localDate(word?.createdAt ?? lookup?.first),
      localDate(word?.updatedAt ?? lookup?.last), lookup?.total ?? 0, localDate(lookup?.first),
      localDate(lookup?.last), word?.pinned ? 'Yes' : 'No', state.needsDefinitionCheck ? 'Yes' : 'No', key,
      restoreCell({ word: word && { ...word, senseList: undefined }, hadSenses: Boolean(word?.senseList?.length), lookup }),
    ]);

    // Definitions: only words that have been touched.
    const byId = new Map(stored.map((r) => [r.senseId, r]));
    if (!byId.size) continue;
    const list = (word?.senseList ?? []).map((s) => ({ ...s, current: true }));
    const listed = new Set(list.map((s) => s.id));
    for (const r of stored) if (!listed.has(r.senseId)) list.push({ id: r.senseId, n: r.n, gloss: r.gloss });
    for (const s of list) {
      const r = byId.get(s.id);
      senseRows.push([
        term, reading, s.n ?? '', glossText(s), SENSE_LABEL[r?.status ?? 'new'],
        r ? (r.guessed ? 'Guessed' : isCovered(r) ? 'Confirmed' : '') : '',
        cardCount.get(`${key}\n${s.id}`) ?? 0, s.id, dictOfSense(s.id),
        dictOfSense(s.id) === master && (s.current || !word?.senseList?.length) &&
          !(r?.status === 'dismissed' && !r.guessed) ? 'Yes' : 'No',
        localDate(r?.updatedAt), key, restoreCell({ sense: r }),
      ]);
    }
  }

  const linksByCard = groupBy(links, 'cardId');
  const cardRows = [];
  for (const card of [...cards.values()].sort((a, b) => (a.createdAt - b.createdAt) || String(a.id).localeCompare(b.id))) {
    for (const [i, link] of (linksByCard.get(card.id) ?? [null]).entries()) {
      const sense = card.senses?.find((s) => s.id === link?.senseId) ??
        words.get(canonicalKey(card.wordKey))?.senseList?.find((s) => s.id === link?.senseId);
      cardRows.push([
        card.term, card.reading ?? '', glossText(sense), card.sentence ?? '', card.source?.title ?? '',
        card.source?.url ?? '', localDate(card.createdAt), card.noteId ?? '', link?.senseId ?? '', card.id,
        link ? { confirmed: 'Confirmed', guessed: 'Guessed', matched_from_text: 'Matched from text' }[link.link] : '',
        { queued: 'Waiting for Anki', sent: 'In Anki', deleted: 'Deleted from Anki' }[card.state] ?? card.state,
        restoreCell({ card: i ? undefined : card, link: link ?? undefined }), // the card itself only once
      ]);
    }
  }

  return [
    { name: 'Words', header: ['Word', 'Reading', 'Language', 'Part of speech', 'Status', 'Covered', 'Total',
      'Frequency rank', 'Date added', 'Last changed', 'Times looked up', 'First looked up', 'Last looked up',
      'Pinned', 'Definitions not checked', 'Word ID', RESTORE_COLUMN], rows: wordRows },
    { name: 'Definitions', header: ['Word', 'Reading', 'Definition number', 'Definition', 'Status',
      'Guessed or confirmed', 'Number of cards', 'Definition ID', 'Dictionary', 'Counts toward total',
      'Last changed', 'Word ID', RESTORE_COLUMN], rows: senseRows, widths: [14, 14, 10, 60, 14, 14, 10, 34, 12, 12, 13, 24, 14] },
    { name: 'Cards', header: ['Word', 'Reading', 'Definition', 'Sentence', 'Source', 'Link', 'Date', 'Anki note ID',
      'Definition ID', 'Card ID', 'Link type', 'State', RESTORE_COLUMN], rows: cardRows,
    widths: [14, 14, 40, 60, 30, 40, 12, 16, 34, 38, 16, 16, 14] },
    { name: 'About', header: ['Item', 'Meaning'], widths: [26, 90], rows: [
      ['Export date', localDate(now)],
      ['Master dictionary', master],
      ['Dictionary version', dictionaryVersion || 'not recorded'],
      ['Word: New', 'No definition is covered'],
      ['Word: Learning', 'Some definitions are covered, or the word is pinned, was imported as tracked or was added in bulk as learning'],
      ['Word: Covered', 'Every definition is covered, but some are still only in flashcards'],
      ['Word: Known', 'Every definition is known or dismissed, or the word was imported or added in bulk as known'],
      ['Word: Ignored', 'Left out, for example a name'],
      ['Definition: New', 'Not dealt with'],
      ['Definition: In flashcards', 'It has an Anki card'],
      ['Definition: Known', 'Marked by you, or its card reached the known interval in Anki'],
      ['Definition: Dismissed', 'You do not care about it. It does not count toward the word’s total'],
      ['Guessed', 'The app picked the definition; it does not count until confirmed'],
      ['Times looked up', 'Lifetime lookups; repeats within 10 seconds are not counted'],
      ['Restoring', 'Settings > Words > Restore a backup accepts this file. It brings back words, definitions, cards and look-up counts, but not settings or the sound and picture of cards still waiting for Anki. The full backup has those too.'],
      ['Editing', 'This is a copy. Changes made here are not read back; change words in the extension.'],
      [RESTORE_COLUMN, 'For the extension only. Leave this column in place, or the file can’t be restored.'],
    ] },
  ];
}

// Spreadsheet programs run CSV cells that start like a formula; an apostrophe keeps them text.
const FORMULA_START = /^[=+\-@\t\r＝＋－＠]/;

/** RFC 4180 CSV with a byte-order mark so Excel reads Japanese correctly. */
export function toCsv(header, rows) {
  const cell = (v) => {
    let s = v === null || v === undefined ? '' : String(v);
    if (typeof v === 'string' && FORMULA_START.test(s)) s = `'${s}`;
    return /[",\r\n]/.test(s) || s !== s.trim() ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return `\ufeff${[header, ...rows].map((r) => header.map((_, i) => cell(r[i])).join(',')).join('\r\n')}\r\n`;
}

export const toJsonBackup = (data) => JSON.stringify(data);

export function bytesToBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

/**
 * Result of the `data.export` message.
 * @param {object} data exportAll() result
 * @param {'xlsx'|'csv'|'json'} format
 * @returns {Promise<{files:Array<{name:string, base64:string, mime:string}>}>}
 */
export async function exportFiles(data, format, opts = {}) {
  const day = localDate(opts.now ?? Date.now());
  const enc = new TextEncoder();
  const file = (name, bytes, mime) => ({ name, base64: bytesToBase64(bytes), mime });
  if (format === 'json') {
    return { files: [file(`hotaru-backup-${day}.json`, enc.encode(toJsonBackup(data)), 'application/json')] };
  }
  const sheets = buildSheets(data, opts);
  if (format === 'csv') {
    return { files: sheets.filter((s) => s.name !== 'About').map((s) => file(
      `hotaru-${s.name.toLowerCase()}-${day}.csv`, enc.encode(toCsv(s.header.filter((h) => h !== RESTORE_COLUMN), s.rows)), 'text/csv;charset=utf-8')) };
  }
  if (format === 'xlsx') {
    return { files: [file(`hotaru-words-${day}.xlsx`, await writeXlsx(sheets),
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')] };
  }
  throw new Error(`Unknown export format: ${format}`);
}
