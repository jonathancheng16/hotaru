/**
 * Word status from definition statuses. Pure: no chrome.*, no DOM.
 * Rules: "Design - definition tracking and word export.md", sections 1 and 3.
 */

export const SENSE_STATUSES = ['new', 'in_flashcards', 'known', 'dismissed'];
export const WORD_STATUSES = ['new', 'tracking', 'covered', 'known', 'ignored'];

/** A definition is covered by any status except New. A guessed link never counts.
 *  Dismissed definitions are then left out of both the covered count and the total. */
export function isCovered(entry) {
  return !!entry && !entry.guessed &&
    (entry.status === 'in_flashcards' || entry.status === 'known' || entry.status === 'dismissed');
}

const isDone = (entry) => isCovered(entry) && entry.status !== 'in_flashcards';
const isDismissed = (entry) => isCovered(entry) && entry.status === 'dismissed';

/** Dictionary part of a sense id (`dict:seq:hash`). */
export const dictOfSense = (id) => String(id).split(':')[0];

/**
 * @param {object} input
 * @param {Array<{id:string}|string>} [input.senses] the word's definitions in the MASTER dictionary
 * @param {Object<string,{status:string,guessed?:boolean,setBy?:string}>} [input.senseStates]
 * @param {object} [input.flags] pinned, ignored, importedKnown, importedTracked, reviewed,
 *   checkSkipped, markedKnown, finishedIds, assumed ({as:'known'|'tracking'}: added in bulk, weaker than everything else)
 * @returns {{status:string, covered:number, total:number, dismissed:number,
 *   needsDefinitionCheck:boolean, newDefinitions:number}} covered and total leave out dismissed ones
 */
export function deriveWordStatus({ senses = [], senseStates = {}, flags = {} } = {}) {
  const all = [...new Set(senses.map((s) => (typeof s === 'string' ? s : s.id)))];
  const ids = all.filter((id) => !isDismissed(senseStates[id]));
  const dismissed = all.length - ids.length;
  const total = ids.length;
  const coveredIds = ids.filter((id) => isCovered(senseStates[id]));
  const covered = coveredIds.length;

  let finished = all.length > 0 && covered === total; // every definition dismissed counts too
  let newDefinitions = 0;
  // A dictionary update added definitions to a finished word: keep it finished and report them.
  if (!finished && covered > 0 && flags.finishedIds?.length) {
    const old = new Set(flags.finishedIds);
    const open = ids.filter((id) => !isCovered(senseStates[id]));
    if (open.every((id) => !old.has(id))) {
      finished = true;
      newDefinitions = open.length;
    }
  }

  let status;
  if (finished) status = coveredIds.every((id) => isDone(senseStates[id])) ? 'known' : 'covered';
  else if (covered > 0) status = 'tracking';
  // Word absent from the master dictionary, but a definition from another one is covered.
  else if (all.length === 0 && Object.values(senseStates).some((e) => isCovered(e) && !isDismissed(e))) status = 'tracking';
  else status = 'new';

  let needsDefinitionCheck = false;
  if (flags.ignored) status = 'ignored';
  else if (flags.pinned) status = 'tracking';
  else if (flags.importedTracked) { // tracked wins over known, until every definition is covered
    if (!finished) status = 'tracking';
  } else if ((flags.importedKnown || flags.assumed?.as === 'known') && (!flags.reviewed || total === 0)) {
    status = 'known';
    needsDefinitionCheck = total > 1 && !finished && !flags.checkSkipped;
  } else if (total === 0 && flags.markedKnown) status = 'known';
  else if ((flags.importedKnown || flags.assumed) && !finished) status = 'tracking';

  return { status, covered, total, dismissed, needsDefinitionCheck, newDefinitions };
}

/** Status entry after a card for this definition reached Anki. Never downgrades what is already covered. */
export function applyCardToSense(entry, { guessed = false } = {}) {
  if (guessed) {
    return isCovered(entry) ? entry : { status: 'in_flashcards', guessed: true, setBy: 'card' };
  }
  if (entry?.status === 'known') return entry.guessed ? { ...entry, guessed: false } : entry;
  return { status: 'in_flashcards', guessed: false, setBy: 'card' };
}

/**
 * Status entry after reading Anki. Returns the same object when nothing changes,
 * or null when the status should be removed (back to New). Hand-set statuses are never touched.
 * @param {object|undefined} entry
 * @param {{live:boolean, interval:number, confirmed:boolean}} cards all cards for this definition
 */
export function applyAnkiToSense(entry, { live, interval, confirmed }, knownIntervalDays = 21) {
  if (entry && (entry.setBy === 'user' || entry.status === 'dismissed')) return entry;
  if (!live) return entry && entry.setBy !== 'import' ? null : entry;
  const status = interval >= knownIntervalDays ? 'known' : 'in_flashcards';
  const guessed = !confirmed;
  if (entry && entry.status === status && !!entry.guessed === guessed) return entry;
  return { ...entry, status, guessed, setBy: 'anki' };
}

/**
 * WordState from stored records.
 * @param {object} input
 * @param {string} input.wordKey
 * @param {object} [input.word] stored word record
 * @param {object[]} [input.senseRows] stored definition statuses
 * @param {object} [input.lookup] stored lookup counter
 * @param {Array<{id:string}>} [input.senses] current definitions; defaults to the word's cached list
 * @param {string} [input.master]
 * @param {Array<{senseId:string, cardId:string}>} [input.guesses] unconfirmed card links, oldest first
 */
export function buildWordState({ wordKey, word, senseRows = [], lookup, senses, master = 'jitendex', guesses = [] }) {
  const list = (senses ?? word?.senseList ?? []).filter((s) => dictOfSense(typeof s === 'string' ? s : s.id) === master);
  const senseStates = {};
  for (const r of senseRows) {
    senseStates[r.senseId] = { status: r.status, guessed: !!r.guessed, setBy: r.setBy };
  }
  const derived = deriveWordStatus({ senses: list, senseStates, flags: word ?? {} });
  const out = {};
  for (const [id, e] of Object.entries(senseStates)) out[id] = { status: e.status, guessed: e.guessed };
  // cardId lets a guess be confirmed directly. A card still waiting for Anki has no status yet.
  for (const { senseId, cardId } of guesses) {
    out[senseId] ??= { status: 'new', guessed: true };
    if (out[senseId].guessed) out[senseId].cardId = cardId;
  }
  // Known only because it was added in bulk: nobody has looked at this word itself.
  const assumed = word?.assumed?.as === 'known' && !word.importedKnown && derived.status === 'known' &&
    !(derived.total && derived.covered === derived.total);
  return { wordKey, ...derived, pinned: !!word?.pinned, ignored: !!word?.ignored, senses: out,
    lookups: lookup?.total ?? 0, ...(assumed && { assumed: true }) };
}
