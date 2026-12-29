/**
 * Turn a word spreadsheet exported by another app (as read by xlsx.js) into word rows. Pure.
 * Cells are read by column position; headers are only used to find the columns.
 */
import { makeWordKey, toHiragana, canonicalKey } from './word-key.js';
import { isOwnExport } from './import-own.js';

const LANGUAGES = [['japanese', 'ja'], ['mandarin', 'zh'], ['cantonese', 'yue']];
const COLUMNS = {
  word: 'word', reading: 'reading', 'part of speech': 'pos', status: 'status', tracked: 'tracked',
  added: 'added', 'last changed': 'changed',
};
/** "Has card", also with an app's name in it. */
export const HAS_CARD = /^has (?:.+ )?card$/i;
const columnFor = (header) => COLUMNS[header.toLowerCase()] ?? (HAS_CARD.test(header) ? 'hasCard' : undefined);
const RANK = { unknown: 0, ignored: 1, learning: 2, known: 3 };

const text = (v) => (v === null || v === undefined ? '' : String(v).trim());
const yes = (v) => v === true || /^(yes|true|1)$/i.test(text(v));

/** 'YYYY-MM-DD' (or an Excel date number) to epoch ms at local noon; null if empty or unreadable. */
export function parseDate(value) {
  if (typeof value === 'number') {
    if (value < 20000 || value > 80000) return null; // not an Excel day number
    const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000);
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), 12).getTime();
  }
  const m = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/.exec(text(value));
  return m ? new Date(+m[1], +m[2] - 1, +m[3], 12).getTime() : null;
}

/** Whether a sheet is named after a language, such as "Japanese known". */
export const hasLanguageSheet = (sheets) => sheets.some((s) => LANGUAGES.some(([n]) => s.name.toLowerCase().startsWith(n)));

/**
 * @param {Array<{name:string, rows:any[][]}>} sheets
 * @returns {{rows:object[], skipped:number, warnings:string[]}} rows to send as `data.importWordSheet`
 */
export function parseWordSheets(sheets) {
  if (isOwnExport(sheets)) throw new Error('This is this extension’s own spreadsheet. Load it with “Restore a backup”.');
  const rows = [];
  const warnings = [];
  let skipped = 0;
  const unrecognised = new Map();
  let matched = 0;
  for (const sheet of sheets) {
    const lower = sheet.name.toLowerCase();
    const lang = LANGUAGES.find(([n]) => lower.startsWith(n));
    if (!lang || !sheet.rows.length) { warnings.push(`Sheet "${sheet.name}" was not imported.`); continue; }
    const at = {};
    sheet.rows[0].forEach((h, i) => { const k = columnFor(text(h)); if (k) at[k] = i; });
    if (at.word === undefined || at.status === undefined) {
      warnings.push(`Sheet "${sheet.name}" has no Word and Status columns.`);
      continue;
    }
    matched++;
    const kind = lower.slice(lang[0].length).trim();
    for (const cells of sheet.rows.slice(1)) {
      const get = (k) => (at[k] === undefined ? '' : cells[at[k]]);
      const word = text(get('word'));
      if (!word) { skipped++; continue; }
      let status = text(get('status')).toLowerCase() || (kind === 'known' ? 'known' : 'unknown');
      if (!(status in RANK)) {
        unrecognised.set(status, (unrecognised.get(status) ?? 0) + 1);
        status = 'unknown';
      }
      rows.push({
        language: lang[1], word, reading: text(get('reading')), pos: text(get('pos')), status,
        tracked: yes(get('tracked')) || kind === 'tracked', hasCard: yes(get('hasCard')),
        added: parseDate(get('added')), changed: parseDate(get('changed')),
      });
    }
  }
  for (const [s, n] of unrecognised) warnings.push(`Unrecognised status "${s.slice(0, 40)}" on ${n} rows.`);
  if (!matched) throw new Error('This does not look like a word export: no language sheets found.');
  return { rows, skipped, warnings };
}

const min = (a, b) => (a == null ? b : b == null ? a : Math.min(a, b));
const max = (a, b) => (a == null ? b : b == null ? a : Math.max(a, b));

/** One entry per word: a word can be on the known and tracked sheets, or have several parts of speech. */
export function mergeSheetRows(rows) {
  const out = new Map();
  for (const r of rows) {
    const language = r.language || 'ja';
    const term = text(r.word);
    if (!term) continue;
    // These exports keep a simplified/traditional marker, not pinyin, in the Chinese reading column.
    const chinese = language === 'zh' || language === 'yue';
    let reading = chinese ? '' : text(r.reading);
    if (language === 'ja') {
      if (!reading && /^[\u3041-\u30ffー]+$/.test(term)) reading = term;
      reading = toHiragana(reading);
    }
    const wordKey = canonicalKey(makeWordKey(term, reading, language));
    let e = out.get(wordKey);
    if (!e) {
      e = { wordKey, language, term, reading, pos: [], marker: [], status: 'unknown', tracked: false,
        hasCard: false, added: null, changed: null };
      out.set(wordKey, e);
    }
    const status = text(r.status).toLowerCase();
    if ((RANK[status] ?? 0) > RANK[e.status]) e.status = status;
    for (const p of text(r.pos).split(',').map((s) => s.trim()).filter(Boolean)) {
      if (!e.pos.includes(p)) e.pos.push(p);
    }
    const marker = chinese ? text(r.reading) : '';
    if (marker && !e.marker.includes(marker)) e.marker.push(marker);
    e.tracked ||= !!r.tracked;
    e.hasCard ||= !!r.hasCard;
    e.added = min(e.added, r.added ?? null);
    e.changed = max(e.changed, r.changed ?? null);
  }
  // Order must not depend on sheet order, so that importing again changes nothing.
  for (const e of out.values()) { e.pos.sort(); e.marker.sort(); }
  return out;
}
