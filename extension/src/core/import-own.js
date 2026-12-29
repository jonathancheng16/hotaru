/**
 * Turn our own exported spreadsheet (as read by xlsx.js) back into a backup for restoreAll(). Pure.
 * Only the "Restore data" columns are used; the other columns are for reading, so editing them has no effect.
 */
import { waitsForAnki } from './card-edit.js';

export const RESTORE_COLUMN = 'Restore data';
const MAX_CELL = 32767;

/** Records as cell text. If a very long look-up history doesn't fit, its days go and the total stays. */
export function restoreCell(parts) {
  let s = JSON.stringify(parts);
  if (s.length > MAX_CELL && parts.lookup) s = JSON.stringify({ ...parts, lookup: { ...parts.lookup, days: {} } });
  return s.length > MAX_CELL ? '' : s;
}

const sheetNamed = (sheets, name) => sheets.find((s) => s.name === name);
const columnOf = (sheet, header) => (sheet?.rows[0] ?? []).findIndex((h) => String(h ?? '').trim() === header);

/** True for a spreadsheet written by export.js, with or without the restore column. */
export const isOwnExport = (sheets) => columnOf(sheetNamed(sheets, 'Words'), 'Word ID') >= 0;

/**
 * @param {Array<{name:string, rows:any[][]}>} sheets
 * @returns {{data:object, damaged:number}} data for `data.restore`; `data.refresh` lists the words whose
 *   definitions have to be looked up again, because the spreadsheet leaves them out
 */
export function parseOwnSheets(sheets) {
  if (!isOwnExport(sheets)) throw new Error('This is not a spreadsheet from this app.');
  if (columnOf(sheetNamed(sheets, 'Words'), RESTORE_COLUMN) < 0) {
    throw new Error('This spreadsheet can’t be restored: it is from an older version, or its “Restore data” column was removed. Use a full backup instead.');
  }
  const data = { app: 'miner', version: 1, words: [], senses: [], cards: [], cardSenses: [], lookups: [], queue: [], refresh: [] };
  let damaged = 0;
  const read = (name, use) => {
    const sheet = sheetNamed(sheets, name);
    if (!sheet) return;
    const at = columnOf(sheet, RESTORE_COLUMN);
    for (const cells of sheet.rows.slice(1)) {
      if (!cells.some((c) => c !== null && c !== undefined && c !== '')) continue;
      try { use(JSON.parse(cells[at])); } catch { damaged++; }
    }
  };
  read('Words', ({ word, hadSenses, lookup }) => {
    if (word) data.words.push({ ...word, senseList: [] });
    if (word && hadSenses) data.refresh.push(word.wordKey);
    if (lookup) data.lookups.push(lookup);
  });
  read('Definitions', ({ sense }) => { if (sense) data.senses.push(sense); });
  read('Cards', ({ card, link }) => {
    if (card) {
      data.cards.push(card);
      if (waitsForAnki(card)) {
        data.queue.push({ cardId: card.id, createdAt: card.createdAt, attempts: 0, lastError: null });
      }
    }
    if (link) data.cardSenses.push(link);
  });
  return { data, damaged };
}
