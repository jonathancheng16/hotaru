/**
 * The word database (IndexedDB `miner`): words, definition statuses, cards, links,
 * lookup counts, change log and card queue. All storage goes through the adapter.
 */
import { createIdbAdapter, STORES, keyOf } from './store-adapter.js';
import { mirror } from './store-mirror.js';
import {
  SENSE_STATUSES, buildWordState, deriveWordStatus, applyCardToSense, applyAnkiToSense, dictOfSense,
} from '../core/status.js';
import { parseWordKey, canonicalKey, makeWordKey } from '../core/word-key.js';
import { applyEdit, editedParts, withoutGuess } from '../core/card-edit.js';
import { mergeSheetRows } from '../core/import-word-sheet.js';
import { LINKED } from '../core/linked-card.js';

export const LOOKUP_REPEAT_MS = 10000;
const BACKUP_VERSION = 1;
const CARD_STORES = ['words', 'senses', 'cards', 'cardSenses', 'queue', 'media', 'changes'];

const pad = (n) => String(n).padStart(2, '0');
const dayOf = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
const list = (v) => (v === undefined || v === null ? [] : Array.isArray(v) ? v : [v]);
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/** The parts of a Sense worth keeping, so changed dictionary text can be matched later. */
function senseMeta(sense) {
  const id = String(sense.id);
  const seq = Number(id.split(':')[1]);
  return {
    id, dict: dictOfSense(id), seq: Number.isFinite(seq) ? seq : null, n: sense.n ?? null,
    gloss: list(sense.gloss).map(String), pos: list(sense.pos).map(String), notes: list(sense.notes).map(String),
  };
}

/**
 * @param {object} [options]
 * @param {object} [options.adapter] storage adapter; IndexedDB by default
 * @param {(word:{wordKey,term,reading,language}) => Promise<object[]>} [options.getSenses]
 *   the word's definitions in the master dictionary (dictionary-service sensesForWord)
 * @param {string} [options.masterDictionary]
 * @param {() => (boolean|Promise<boolean>)} [options.isLookupCountEnabled] settings.lookupCount.enabled
 */
export function createWordStore({
  adapter = createIdbAdapter(), getSenses, masterDictionary = 'jitendex', isLookupCountEnabled, now = Date.now,
} = {}) {
  let counter = 0;
  adapter = mirror(adapter);

  const log = (t, table, rowId, before, after) => t.put('changes', {
    id: `${String(now()).padStart(14, '0')}-${String(counter++).padStart(6, '0')}-${Math.random().toString(36).slice(2, 7)}`,
    at: now(), table, rowId, before: before ?? null, after: after ?? null,
  });

  const masterList = (senses) => list(senses).map(senseMeta).filter((s) => s.dict === masterDictionary);

  /** Current master definitions. Called outside any transaction. */
  async function freshSenses(wordKey, supplied) {
    if (supplied?.length) return masterList(supplied);
    if (!getSenses) return [];
    const { language, term, reading } = parseWordKey(wordKey);
    try {
      return masterList(await getSenses({ wordKey, term, reading, language }));
    } catch {
      return []; // keep the cached list; a missing dictionary must not lose a status change
    }
  }

  function blankWord(wordKey) {
    const { language, term, reading } = parseWordKey(wordKey);
    return { wordKey: canonicalKey(wordKey), term, reading, language, pos: [], senseList: [], createdAt: now(), updatedAt: now() };
  }

  /** Stored records for several keys. An imported row without a reading also applies to that word with one. */
  async function findWords(t, wordKeys) {
    const found = await t.getMany('words', wordKeys.map(canonicalKey));
    const misses = [];
    found.forEach((w, i) => {
      const { language, term, reading } = parseWordKey(wordKeys[i]);
      if (!w && reading) misses.push([i, canonicalKey(`${language}:${term}:`)]);
    });
    const fallbacks = await t.getMany('words', misses.map(([, k]) => k));
    misses.forEach(([i], j) => {
      const fb = fallbacks[j];
      if (!fb?.imported) return;
      const { term, reading } = parseWordKey(wordKeys[i]);
      const { senseList, finishedIds, ...flags } = fb;
      found[i] = { ...flags, wordKey: canonicalKey(wordKeys[i]), term, reading, senseList: [] };
    });
    return found;
  }

  const loadWord = async (t, wordKey) => (await findWords(t, [wordKey]))[0] ?? blankWord(wordKey);
  const rowsOf = (t, wordKey) => t.getAllBy('senses', 'wordKey', canonicalKey(wordKey));

  const stateOf = (wordKey, word, senseRows, lookup, senses, guesses) =>
    buildWordState({ wordKey, word, senseRows, lookup, senses, master: masterDictionary, guesses });

  /** Unconfirmed card links of a word, oldest card first. */
  async function guessesOf(t, wordKey) {
    const links = (await t.getAllBy('cardSenses', 'wordKey', canonicalKey(wordKey))).filter((l) => l.link === 'guessed');
    if (!links.length) return [];
    const cards = await t.getMany('cards', links.map((l) => l.cardId));
    return links.map((l, i) => ({ senseId: l.senseId, cardId: l.cardId, card: cards[i] }))
      .filter((g) => g.card && g.card.state !== 'deleted')
      .sort((a, b) => a.card.createdAt - b.card.createdAt);
  }

  /** WordState read inside the current transaction (needs words' cards and cardSenses stores). */
  const readState = async (t, wordKey, word, senseRows) =>
    stateOf(wordKey, word, senseRows, await t.get('lookups', word.wordKey), undefined, await guessesOf(t, wordKey));

  /** Write (or with entry null, remove) one definition status. */
  async function writeSense(t, word, senseId, entry, meta) {
    const key = [word.wordKey, senseId];
    const old = await t.get('senses', key);
    if (!entry) {
      if (old) {
        await t.delete('senses', key);
        await log(t, 'senses', key.join('|'), old, null);
      }
      return false;
    }
    const m = meta ?? word.senseList?.find((s) => s.id === senseId) ?? old ?? senseMeta({ id: senseId });
    const row = {
      wordKey: word.wordKey, senseId, dict: m.dict ?? dictOfSense(senseId), seq: m.seq ?? null, n: m.n ?? null,
      gloss: m.gloss ?? [], pos: m.pos ?? [], status: entry.status, guessed: !!entry.guessed, setBy: entry.setBy,
      updatedAt: now(),
    };
    if (old && same({ ...old, updatedAt: 0 }, { ...row, updatedAt: 0 })) return false;
    await t.put('senses', row);
    await log(t, 'senses', key.join('|'), old, row);
    return true;
  }

  /** Remember which definitions a finished word had, so a dictionary update doesn't unfinish it. */
  async function saveWord(t, word) {
    const rows = await rowsOf(t, word.wordKey);
    const ids = (word.senseList ?? []).map((s) => s.id);
    const senseStates = Object.fromEntries(rows.map((r) => [r.senseId, r]));
    const d = deriveWordStatus({ senses: ids, senseStates, flags: { finishedIds: word.finishedIds } });
    if (d.status === 'known' || d.status === 'covered') {
      if (!d.newDefinitions && ids.length) word.finishedIds = ids;
    } else delete word.finishedIds;
    word.updatedAt = now();
    await t.put('words', word);
    return rows;
  }

  async function getStates(wordKeys, { senses } = {}) {
    const unique = [...new Set(wordKeys)];
    // Just woken up: a look-up reads its few words itself and does not wait for all of them. The copy loads meanwhile.
    if (!adapter.loaded() && unique.length < 60) { adapter.load().catch(() => {}); return readStates(unique, { senses }); }
    const data = await adapter.load().catch(() => null);
    if (!data) return readStates(unique, { senses }); // the copy could not be read: ask the stores
    const out = {}, hard = [];
    for (const k of unique) {
      const key = canonicalKey(k);
      const own = senses?.[k];
      const cached = own || k !== key ? null : data.states.get(k);
      if (cached) { out[k] = cached; continue; }
      const links = data.cardSenses.get(key);
      if (links && [...links.values()].some((l) => l.link === 'guessed')) { out[k] = null; hard.push(k); continue; } // needs its cards
      let word = data.words.get(key);
      const colon = k.lastIndexOf(':');
      if (!word && colon < k.length - 1) {
        const fb = data.words.get(canonicalKey(k.slice(0, colon + 1)));
        if (fb?.imported) { const { finishedIds, ...flags } = fb; word = { ...flags, wordKey: key, senseList: [] }; }
      }
      const state = stateOf(k, word, [...(data.senses.get(key)?.values() ?? [])], data.lookups.get(key), own, []);
      out[k] = state;
      if (!own && k === key && word === data.words.get(key)) data.states.set(k, state);
    }
    if (hard.length) Object.assign(out, await readStates(hard, { senses }));
    return out;
  }

  async function readStates(wordKeys, { senses } = {}) {
    const unique = [...new Set(wordKeys)];
    return adapter.tx(['words', 'senses', 'lookups', 'cards', 'cardSenses'], 'readonly', async (t) => {
      const [words, rows, lookups, guesses] = await Promise.all([
        findWords(t, unique),
        Promise.all(unique.map((k) => rowsOf(t, k))),
        t.getMany('lookups', unique.map(canonicalKey)),
        Promise.all(unique.map((k) => guessesOf(t, k))),
      ]);
      return Object.fromEntries(unique.map((k, i) =>
        [k, stateOf(k, words[i], rows[i], lookups[i], senses?.[k], guesses[i])]));
    });
  }

  const getState = async (wordKey, { senses } = {}) =>
    (await getStates([wordKey], senses ? { senses: { [wordKey]: senses } } : {}))[wordKey];

  /** Change a word inside one transaction, then return its new WordState. */
  async function changeWord(wordKey, fresh, change) {
    return adapter.tx(['words', 'senses', 'lookups', 'changes', 'cards', 'cardSenses'], 'readwrite', async (t) => {
      const word = await loadWord(t, wordKey);
      if (fresh.length) word.senseList = fresh;
      const before = { ...word };
      await change(t, word);
      const rows = await saveWord(t, word);
      const flags = (w) => ({ pinned: w.pinned, ignored: w.ignored, reviewed: w.reviewed, checkSkipped: w.checkSkipped, markedKnown: w.markedKnown });
      if (!same(flags(before), flags(word))) await log(t, 'words', word.wordKey, flags(before), flags(word));
      return readState(t, wordKey, word, rows);
    });
  }

  const userEntry = (status, setBy) =>
    (status === 'new' && setBy !== 'user' ? null : { status, guessed: false, setBy });

  async function setSense(wordKey, sense, status, setBy = 'user', { senses } = {}) {
    if (!SENSE_STATUSES.includes(status)) throw new Error(`Unknown definition status: ${status}`);
    const senseId = typeof sense === 'string' ? sense : sense?.id;
    if (!senseId) throw new Error('setSense needs a definition id.');
    const fresh = await freshSenses(wordKey, senses);
    // A bare id (or an object without text) must not wipe the stored definition text.
    const meta = fresh.find((s) => s.id === senseId) ?? (sense?.gloss ? senseMeta(sense) : undefined);
    return changeWord(wordKey, fresh, async (t, word) => {
      await writeSense(t, word, senseId, userEntry(status, setBy), meta);
      if (setBy === 'user') {
        if (status !== 'dismissed') word.reviewed = true;
        if (status === 'new' && word.finishedIds && !word.finishedIds.includes(senseId)) word.finishedIds.push(senseId);
      }
    });
  }

  async function setAllSenses(wordKey, status, { onlyNew = false, senses, setBy = 'user' } = {}) {
    if (!SENSE_STATUSES.includes(status)) throw new Error(`Unknown definition status: ${status}`);
    const fresh = await freshSenses(wordKey, senses);
    return changeWord(wordKey, fresh, async (t, word) => {
      const rows = new Map((await rowsOf(t, word.wordKey)).map((r) => [r.senseId, r]));
      for (const meta of word.senseList ?? []) {
        const old = rows.get(meta.id);
        if (onlyNew && old && old.status !== 'new') continue;
        await writeSense(t, word, meta.id, userEntry(status, setBy), meta);
        if (status === 'new' && word.finishedIds && !word.finishedIds.includes(meta.id)) word.finishedIds.push(meta.id);
      }
      if (setBy !== 'user') return;
      if (status !== 'dismissed') word.reviewed = true;
      // A word with no master definitions is marked as a whole.
      if (!word.senseList?.length) word.markedKnown = status === 'known' || status === 'dismissed';
      if (status === 'new' && !onlyNew) {
        delete word.importedKnown;
        delete word.assumed;
        word.forgotten = true;
      }
    });
  }

  async function setWordFlags(wordKey, { pinned, ignored, checkSkipped } = {}, { senses } = {}) {
    const fresh = await freshSenses(wordKey, senses);
    return changeWord(wordKey, fresh, async (t, word) => {
      if (pinned !== undefined) {
        word.pinned = !!pinned;
        if (pinned) delete word.untracked;
        else if (word.assumed?.as === 'tracking') delete word.assumed;
        else if (word.importedTracked) {
          delete word.importedTracked;
          word.untracked = true; // importing again must not track it again
        }
      }
      if (ignored !== undefined) {
        word.ignored = !!ignored;
        if (ignored) { delete word.unignored; word.ignoredHere = true; } else {
          delete word.ignoredHere;
          if (word.imported) word.unignored = true;
        }
      }
      if (checkSkipped !== undefined) word.checkSkipped = !!checkSkipped;
    });
  }

  /** Count a lookup. A repeat within 10 seconds is ignored; nothing is stored while switched off. */
  async function recordLookup(wordKey) {
    const enabled = isLookupCountEnabled ? await isLookupCountEnabled() : true;
    const key = canonicalKey(wordKey);
    const { term, reading } = parseWordKey(wordKey);
    return adapter.tx(['lookups'], enabled ? 'readwrite' : 'readonly', async (t) => {
      const rec = await t.get('lookups', key) ?? { wordKey: key, term, reading, total: 0, first: null, last: null, days: {} };
      const at = now();
      const repeat = rec.total > 0 && rec.last !== null && at - rec.last >= 0 && at - rec.last < LOOKUP_REPEAT_MS;
      if (enabled && !repeat) {
        rec.total += 1;
        rec.first ??= at;
        rec.last = at;
        const day = dayOf(at);
        rec.days[day] = (rec.days[day] ?? 0) + 1;
        await t.put('lookups', rec);
      }
      return { count: rec.total, first: rec.first, last: rec.last };
    });
  }

  /** Set every lifetime count to 0. The old counts go into the change log. Statuses are untouched. */
  const resetLookups = () => adapter.tx(['lookups', 'changes'], 'readwrite', async (t) => {
    const before = {};
    let reset = 0;
    for (const rec of await t.getAll('lookups')) {
      if (!rec.total && !Object.keys(rec.days ?? {}).length) continue;
      before[rec.wordKey] = { total: rec.total, days: rec.days };
      reset++;
      await t.put('lookups', { ...rec, total: 0, days: {} });
    }
    if (reset) await log(t, 'lookups', 'reset', before, { reset });
    return { reset };
  });

  const getLookup = async (wordKey) =>
    (await adapter.tx(['lookups'], 'readonly', (t) => t.get('lookups', canonicalKey(wordKey)))) ?? null;

  // ---------- cards ----------

  /**
   * Store a card before anything is sent. Returns {duplicate} instead if this word already has
   * a card for one of these definitions. Definition statuses do not change until attachCard.
   */
  async function saveCard({ card, media, senseList, scope = 'definition', allowDuplicate = false }) {
    const fresh = await freshSenses(card.wordKey, senseList);
    const chosen = list(card.senses).map(senseMeta);
    const ids = new Set(chosen.map((s) => s.id));
    return adapter.tx(CARD_STORES, 'readwrite', async (t) => {
      const word = await loadWord(t, card.wordKey);
      const key = word.wordKey;
      if (!allowDuplicate && scope !== 'none') {
        const cards = (await t.getAllBy('cards', 'wordKey', key)).filter((c) => c.state !== 'deleted');
        const links = await t.getAllBy('cardSenses', 'wordKey', key);
        const hit = cards.find((c) => (scope === 'word' ? true
          : ids.size ? links.some((l) => l.cardId === c.id && ids.has(l.senseId))
            : !c.senses.length && c.sentence === card.sentence));
        if (hit) {
          return { duplicate: { cardId: hit.id, noteId: hit.noteId ?? null, state: hit.state,
            senseIds: links.filter((l) => l.cardId === hit.id).map((l) => l.senseId) } };
        }
      }
      if (await t.get('cards', card.id)) throw new Error('A card with this id already exists.');
      if (fresh.length) word.senseList = fresh;
      if (!word.pos?.length) word.pos = [...new Set(chosen.flatMap((s) => s.pos))].sort();
      const stored = { ...card, wordKey: key, senses: chosen, extras: list(card.extras).map(senseMeta), state: 'queued', noteId: null, createdAt: now(), updatedAt: now() };
      await saveWord(t, word);
      await t.put('cards', stored);
      for (const s of chosen) {
        await t.put('cardSenses', { cardId: card.id, senseId: s.id, wordKey: key, link: card.guessed ? 'guessed' : 'confirmed' });
      }
      if (media && Object.values(media).some(Boolean)) await t.put('media', { cardId: card.id, ...media });
      await t.put('queue', { cardId: card.id, createdAt: now(), attempts: 0, lastError: null });
      await log(t, 'cards', card.id, null, { wordKey: key, senses: [...ids], guessed: !!card.guessed });
      return { card: stored };
    });
  }

  /** The note now exists in Anki: record it and mark the card's definitions. Safe to repeat. */
  async function attachCard(cardId, { noteId }) {
    return adapter.tx([...CARD_STORES, 'lookups'], 'readwrite', async (t) => {
      const card = await t.get('cards', cardId);
      if (!card) throw new Error(`No card ${cardId}`);
      const word = await loadWord(t, card.wordKey);
      if (card.state !== 'sent' || card.noteId !== noteId) {
        const before = { state: card.state, noteId: card.noteId };
        Object.assign(card, { state: 'sent', noteId, updatedAt: now() });
        await t.put('cards', card);
        await log(t, 'cards', cardId, before, { state: 'sent', noteId });
        for (const link of await t.getAllBy('cardSenses', 'cardId', cardId)) {
          const old = await t.get('senses', [word.wordKey, link.senseId]);
          const next = applyCardToSense(old, { guessed: link.link === 'guessed' });
          if (next !== old) {
            await writeSense(t, word, link.senseId, next, card.senses.find((s) => s.id === link.senseId));
          }
          if (link.link !== 'guessed') word.reviewed = true;
        }
      }
      const rows = await saveWord(t, word);
      await t.delete('media', cardId);
      if (!card.needsUpdate && !card.extrasPending && !card.edits?.length) await t.delete('queue', cardId);
      return readState(t, card.wordKey, word, rows);
    });
  }

  /** The card with this id if it still exists, else the word's newest one, else null. Cards made by another app are never written to, so never found. */
  const findCard = (wordKey, cardId) => adapter.tx(['cards'], 'readonly', async (t) => {
    const asked = cardId ? await t.get('cards', cardId) : null;
    if (asked && asked.state !== 'deleted' && !asked.from) return asked;
    return (await t.getAllBy('cards', 'wordKey', canonicalKey(wordKey))).filter((c) => c.state !== 'deleted' && !c.from)
      .sort((a, b) => b.createdAt - a.createdAt)[0] ?? null;
  });

  /** One more definition on a card. It says nothing about the word's status, so no links are made. */
  const addExtra = (cardId, sense) => adapter.tx(['cards', 'queue', 'changes'], 'readwrite', async (t) => {
    const card = await t.get('cards', cardId);
    if (!card || card.state === 'deleted') throw new Error('The card no longer exists.');
    const extra = senseMeta(sense);
    const have = list(card.extras);
    if ([...have, ...card.senses].some((s) => s.id === extra.id)) return { already: true };
    await t.put('cards', { ...card, extras: [...have, extra], extrasPending: true, updatedAt: now() });
    if (!await t.get('queue', cardId)) await t.put('queue', { cardId, createdAt: now(), attempts: 0, lastError: null });
    await log(t, 'cards', cardId, null, { extra: extra.id });
    return { already: false };
  });

  /** Parts of a card changed by hand, to be written to its note. Says nothing about the word's status. */
  const editCard = (cardId, edit) => adapter.tx(['cards', 'queue', 'changes'], 'readwrite', async (t) => {
    const card = await t.get('cards', cardId);
    if (!card || card.state === 'deleted') throw new Error('The card no longer exists.');
    if (card.from) throw new Error('This card was made by another app. Change it in Anki.');
    const parts = editedParts(edit);
    // Also while it waits: its note may already be there, if only Anki's answer was lost.
    await t.put('cards', { ...applyEdit(card, edit), edits: [...new Set([...list(card.edits), ...parts])], updatedAt: now() });
    if (!await t.get('queue', cardId)) await t.put('queue', { cardId, createdAt: now(), attempts: 0, lastError: null });
    await log(t, 'cards', cardId, null, { edited: parts });
  });

  /** Cards made here for a word: definition id -> id of its newest card. */
  const ownCards = (wordKey) => adapter.tx(['cards'], 'readonly', async (t) => {
    const cards = (await t.getAllBy('cards', 'wordKey', canonicalKey(wordKey))).filter((c) => c.state !== 'deleted' && !c.from);
    return Object.fromEntries(cards.sort((a, b) => a.createdAt - b.createdAt).flatMap((c) => c.senses.map((s) => [s.id, c.id])));
  });

  /** The user says which definition a guessed card is about (the guess, or another one). */
  async function confirmGuess(cardId, senseId) {
    const known = await adapter.tx(['cards'], 'readonly', (t) => t.get('cards', cardId));
    if (!known) throw new Error(`No card ${cardId}`);
    const fresh = await freshSenses(known.wordKey);
    return adapter.tx([...CARD_STORES, 'lookups'], 'readwrite', async (t) => {
      const card = await t.get('cards', cardId);
      const word = await loadWord(t, card.wordKey);
      if (fresh.length) word.senseList = fresh;
      const links = await t.getAllBy('cardSenses', 'cardId', cardId);
      const meta = card.senses.find((s) => s.id === senseId) ?? word.senseList?.find((s) => s.id === senseId);
      if (!meta) throw new Error('That definition is not one of this word\'s definitions.');
      const others = await t.getAllBy('cardSenses', 'wordKey', word.wordKey);
      for (const link of links) {
        if (link.senseId === senseId || link.link !== 'guessed') continue;
        await t.delete('cardSenses', [cardId, link.senseId]);
        const entry = await t.get('senses', [word.wordKey, link.senseId]);
        const elsewhere = others.some((l) => l.senseId === link.senseId && l.cardId !== cardId);
        if (entry?.guessed && !elsewhere) await writeSense(t, word, link.senseId, null);
      }
      await t.put('cardSenses', { cardId, senseId, wordKey: word.wordKey, link: 'confirmed' });
      const kept = card.senses.filter((s) => s.id !== senseId && links.some((l) => l.senseId === s.id && l.link !== 'guessed'));
      // Words changed by hand stay if the guess was right.
      if (card.definition) card.definition = card.senses.some((s) => s.id === senseId) ? withoutGuess(card.definition) : undefined;
      Object.assign(card, { senses: [meta, ...kept], guessed: false, needsUpdate: true, updatedAt: now() });
      await t.put('cards', card);
      if (card.state === 'sent') {
        const old = await t.get('senses', [word.wordKey, senseId]);
        const next = applyCardToSense(old, { guessed: false });
        if (next !== old) await writeSense(t, word, senseId, next, meta);
        word.reviewed = true;
      }
      // Nothing to send for a card whose note was deleted; it would wait for ever.
      if (card.state !== 'deleted' && !await t.get('queue', cardId)) await t.put('queue', { cardId, createdAt: now(), attempts: 0, lastError: null });
      const rows = await saveWord(t, word);
      return { card, state: await readState(t, card.wordKey, word, rows) };
    });
  }

  /**
   * Apply what Anki says. `notes` maps noteId -> {exists, interval}.
   * @returns {Promise<{known:number, reverted:number, removed:number, wordKeys:string[]}>}
   */
  async function applyAnki(notes, { knownIntervalDays = 21, applyDeletions = true } = {}) {
    return adapter.tx(CARD_STORES, 'readwrite', async (t) => {
      const cards = new Map((await t.getAll('cards')).map((c) => [c.id, c]));
      const links = await t.getAll('cardSenses');
      const groups = new Map();
      for (const l of links) {
        const k = JSON.stringify([l.wordKey, l.senseId]);
        if (!groups.has(k)) groups.set(k, []);
        groups.get(k).push(l);
      }
      const checked = new Set();
      for (const card of cards.values()) {
        const info = card.state === 'sent' ? notes[card.noteId] : undefined;
        if (!info) continue;
        if (info.exists) checked.add(card.id);
        else if (applyDeletions) {
          checked.add(card.id);
          Object.assign(card, { state: 'deleted', needsUpdate: false, extrasPending: false, updatedAt: now() });
          await t.put('cards', card);
          await t.delete('queue', card.id);
          await log(t, 'cards', card.id, { state: 'sent' }, { state: 'deleted' });
        }
      }
      const result = { known: 0, reverted: 0, removed: 0, wordKeys: [] };
      const words = new Map();
      for (const group of groups.values()) {
        if (!group.some((l) => checked.has(l.cardId))) continue;
        const sent = group.filter((l) => cards.get(l.cardId)?.state === 'sent');
        if (sent.some((l) => !checked.has(l.cardId))) continue; // not all its cards are known
        const { wordKey, senseId } = group[0];
        const old = await t.get('senses', [wordKey, senseId]);
        const next = applyAnkiToSense(old, {
          live: sent.length > 0,
          interval: Math.max(0, ...sent.map((l) => notes[cards.get(l.cardId).noteId].interval ?? 0)),
          confirmed: sent.some((l) => l.link !== 'guessed'),
        }, knownIntervalDays);
        if (next === old || (!next && !old)) continue;
        if (!words.has(wordKey)) words.set(wordKey, await loadWord(t, wordKey));
        if (!await writeSense(t, words.get(wordKey), senseId, next, old) && next) continue;
        if (!next) result.removed++;
        else if (next.status === 'known') result.known++;
        else if (old?.status === 'known') result.reverted++;
      }
      for (const [wordKey, word] of words) {
        await saveWord(t, word);
        result.wordKeys.push(wordKey);
      }
      return result;
    });
  }

  /** Cards recorded as deleted whose note is in Anki after all are sent cards again. applyAnki() then sets the statuses. */
  const restoreCards = (noteIds) => adapter.tx(['cards', 'queue', 'changes'], 'readwrite', async (t) => {
    const wanted = new Set(noteIds);
    let restored = 0;
    for (const card of await t.getAll('cards')) {
      if (card.state !== 'deleted' || !wanted.has(card.noteId)) continue;
      await t.put('cards', { ...card, state: 'sent', updatedAt: now() });
      // A change made meanwhile still has to reach the note.
      if (card.needsUpdate || card.extrasPending || card.edits?.length) await t.put('queue', { cardId: card.id, createdAt: now(), attempts: 0, lastError: null });
      await log(t, 'cards', card.id, { state: 'deleted' }, { state: 'sent' });
      restored++;
    }
    return restored;
  });

  /** The definitions a word has in the main dictionary. */
  const sensesOf = (term, reading) => freshSenses(canonicalKey(makeWordKey(term, reading)));

  /**
   * Make the stored linked cards (the ones with a `from`) equal to `items`. Only links are made here: applyAnki() then sets the
   * statuses. A known word stays known, because these links are no review of its definitions.
   * @param {Array<{noteId:number, term, reading, senses:object[], senseList:object[]}>} items
   * @returns {Promise<string[]>} words whose cards changed
   */
  async function linkCards(items) {
    return adapter.tx(CARD_STORES, 'readwrite', async (t) => {
      const old = new Map((await t.getAll('cards')).filter((c) => c.from).map((c) => [c.noteId, c]));
      const words = new Map();
      const wordFor = async (key) => {
        if (!words.has(key)) words.set(key, await loadWord(t, key));
        return words.get(key);
      };
      const dropped = [];
      const drop = async (card) => {
        for (const l of await t.getAllBy('cardSenses', 'cardId', card.id)) {
          await t.delete('cardSenses', [card.id, l.senseId]);
          dropped.push(l);
        }
        await t.delete('cards', card.id);
      };
      for (const item of items) {
        const id = `${LINKED}:${item.noteId}`;
        const key = canonicalKey(makeWordKey(item.term, item.reading));
        const senses = item.senses.map(senseMeta);
        const had = old.get(item.noteId);
        old.delete(item.noteId);
        if (had?.id === id && had.state === 'sent' && had.wordKey === key && same(had.senses.map((s) => s.id), senses.map((s) => s.id))) continue;
        if (had) await drop(had);
        const word = await wordFor(key);
        word.senseList = item.senseList.map(senseMeta);
        word.createdAt = Math.min(word.createdAt, item.noteId); // a note's id is the time it was made
        await t.put('cards', { id, from: LINKED, wordKey: key, term: item.term, reading: item.reading, sentence: '',
          source: { title: 'Another app', url: '', site: '', timeMs: null }, senses, extras: [], state: 'sent', noteId: item.noteId,
          createdAt: item.noteId, updatedAt: now() });
        for (const s of senses) await t.put('cardSenses', { cardId: id, senseId: s.id, wordKey: key, link: 'matched_from_text' });
      }
      for (const card of old.values()) await drop(card);
      for (const { wordKey, senseId } of dropped) {
        const word = await wordFor(wordKey);
        if ((await t.getAllBy('cardSenses', 'wordKey', wordKey)).some((l) => l.senseId === senseId)) continue;
        if ((await t.get('senses', [wordKey, senseId]))?.setBy === 'anki') await writeSense(t, word, senseId, null);
      }
      for (const word of words.values()) await saveWord(t, word);
      if (words.size) await log(t, 'cards', LINKED, null, { cards: items.length });
      return [...words.keys()];
    });
  }

  const getCard = (cardId) => adapter.tx(['cards'], 'readonly', async (t) => (await t.get('cards', cardId)) ?? null);
  const getCards = () => adapter.tx(['cards'], 'readonly', (t) => t.getAll('cards'));
  /** Sound that arrived after the card was saved. Does nothing once the card has left for Anki. */
  const addMedia = (cardId, media) => adapter.tx(['media', 'queue'], 'readwrite', async (t) => {
    if (await t.get('queue', cardId)) await t.put('media', { ...(await t.get('media', cardId)), cardId, ...media });
  });
  const getMedia = (cardId) => adapter.tx(['media'], 'readonly', async (t) => (await t.get('media', cardId)) ?? null);
  const getCardLinks = (cardId) => adapter.tx(['cardSenses'], 'readonly', (t) => t.getAllBy('cardSenses', 'cardId', cardId));
  const getJob = (cardId) => adapter.tx(['queue'], 'readonly', async (t) => (await t.get('queue', cardId)) ?? null);

  /** Waiting cards, oldest first. */
  const listQueue = () => adapter.tx(['queue', 'cards'], 'readonly', async (t) => {
    const jobs = await t.getAll('queue');
    const cards = await t.getMany('cards', jobs.map((j) => j.cardId));
    return jobs.map((j, i) => ({ ...j, term: cards[i]?.term, reading: cards[i]?.reading, sentence: cards[i]?.sentence,
      state: cards[i]?.state })).sort((a, b) => a.createdAt - b.createdAt);
  });

  /** `refused`: Anki said no. These are counted, so that it is not tried for ever. */
  const failJob = (cardId, message, { refused = false } = {}) => adapter.tx(['queue'], 'readwrite', async (t) => {
    const job = await t.get('queue', cardId);
    if (job) await t.put('queue', { ...job, attempts: job.attempts + 1, lastError: String(message), ...(refused && { refusals: (job.refusals ?? 0) + 1 }) });
  });

  const dropJob = (cardId) => adapter.tx(['queue'], 'readwrite', (t) => t.delete('queue', cardId));

  /** A pending field update reached Anki (or its note is gone). */
  const finishUpdate = (cardId) => adapter.tx(['queue', 'cards'], 'readwrite', async (t) => {
    const card = await t.get('cards', cardId);
    if (card) await t.put('cards', { ...card, needsUpdate: false, extrasPending: false, edits: [] });
    await t.delete('queue', cardId);
  });

  /** Throw away a card that has not reached Anki. */
  const discardCard = (cardId) => adapter.tx(CARD_STORES, 'readwrite', async (t) => {
    const card = await t.get('cards', cardId);
    if (!card || card.state !== 'queued') return false;
    for (const l of await t.getAllBy('cardSenses', 'cardId', cardId)) await t.delete('cardSenses', [cardId, l.senseId]);
    for (const store of ['cards', 'queue', 'media']) await t.delete(store, cardId);
    await log(t, 'cards', cardId, { state: 'queued' }, null);
    return true;
  });

  // ---------- import, export, restore ----------

  /**
   * Import rows from parseWordSheets(). Importing the same rows again changes nothing. A newer export
   * replaces what an earlier one said, an older one is not applied, and changes made here always win.
   */
  async function importWordSheet(rows) {
    const merged = [...mergeSheetRows(rows).values()];
    return adapter.tx(['words', 'changes'], 'readwrite', async (t) => {
      const counts = { rows: rows.length, words: 0, added: 0, updated: 0, unchanged: 0, known: 0, tracking: 0, ignored: 0, skipped: 0 };
      const existing = await t.getMany('words', merged.map((e) => e.wordKey));
      for (let i = 0; i < merged.length; i++) {
        const e = merged[i];
        const old = existing[i];
        if (e.status === 'unknown' && !e.tracked && !old?.imported) { counts.skipped++; continue; }
        counts.words++;
        const word = old ? structuredClone(old) : {
          wordKey: e.wordKey, term: e.term, reading: e.reading, language: e.language, pos: [], senseList: [],
          createdAt: e.added ?? now(), updatedAt: e.changed ?? now(),
        };
        const ignored = e.status === 'ignored';
        const tracked = !ignored && (e.tracked || e.status === 'learning');
        const before = old?.imported;
        const stale = Boolean(before?.changed && e.changed && e.changed < before.changed);
        if (!stale) {
          if (e.status === 'known' && !word.forgotten) word.importedKnown = true; else delete word.importedKnown;
          if (tracked && !word.untracked) word.importedTracked = true; else delete word.importedTracked;
          if (ignored && !word.unignored) word.ignored = true;
          else if (before?.status === 'ignored' && !word.ignoredHere) delete word.ignored;
        }
        word.pos = [...new Set([...(word.pos ?? []), ...e.pos])].sort();
        if (e.added !== null) word.createdAt = Math.min(word.createdAt, e.added);
        if (!stale) word.imported = { source: 'sheet', status: e.status, tracked: e.tracked, hasCard: e.hasCard,
          added: e.added, changed: e.changed, marker: e.marker };

        if (word.ignored) counts.ignored++;
        else if (word.importedTracked) counts.tracking++;
        else if (word.importedKnown) counts.known++;

        if (old && same(old, word)) { counts.unchanged++; continue; }
        if (old) { counts.updated++; word.updatedAt = Math.max(old.updatedAt, e.changed ?? now()); } else counts.added++;
        await t.put('words', word);
      }
      if (counts.added || counts.updated) await log(t, 'import', 'sheet', null, { added: counts.added, updated: counts.updated });
      return counts;
    });
  }

  /**
   * Set many words to known (or tracking) in one go, without looking at their definitions. Only words that are
   * still New change; anything you did yourself, imported from a word export or made a card for stays as it is.
   * @param {string[]} wordKeys
   * @param {{as?:'known'|'tracking', source:'page'|'video'|'test'|'import', label?:string, evenReset?:boolean}} o
   *   evenReset: also words that were set back to New by hand
   * @returns {Promise<{batch:string, added:number, skipped:number, wordKeys:string[]}>} batch is for undoAssumed
   */
  async function assumeWords(wordKeys, { as = 'known', source, label = '', evenReset = false } = {}) {
    const keys = [...new Map(wordKeys.map((k) => [canonicalKey(k), k])).values()];
    const batch = `${String(now()).padStart(14, '0')}-${Math.random().toString(36).slice(2, 8)}`;
    return adapter.tx(['words', 'senses', 'changes'], 'readwrite', async (t) => {
      const words = await findWords(t, keys);
      const added = [];
      for (let i = 0; i < keys.length; i++) {
        const word = words[i] ?? blankWord(keys[i]);
        if (word.forgotten && !evenReset) continue;
        if (words[i]) {
          if (word.ignored || word.pinned || word.importedKnown || word.importedTracked || word.assumed) continue;
          // One open definition is enough to say the word is being worked on.
          if ((await rowsOf(t, word.wordKey)).some((r) => r.status !== 'new') || word.markedKnown) continue;
        }
        const next = { ...word, assumed: { as, source, label, batch, at: now(), fresh: !words[i] }, updatedAt: now() };
        delete next.reviewed; // only ever set back to New here
        await t.put('words', next);
        added.push(keys[i]);
      }
      if (added.length) await log(t, 'assumed', batch, null, { as, source, label, words: added.length });
      return { batch, added: added.length, skipped: keys.length - added.length, wordKeys: added };
    });
  }

  /** Every bulk addition that still has words in it, newest first. */
  const assumedBatches = () => adapter.tx(['words'], 'readonly', async (t) => {
    const out = new Map();
    for (const { assumed: a } of await t.getAll('words')) {
      if (!a) continue;
      if (!out.has(a.batch)) out.set(a.batch, { batch: a.batch, as: a.as, source: a.source, label: a.label, at: a.at, words: 0 });
      out.get(a.batch).words++;
    }
    return [...out.values()].sort((a, b) => b.at - a.at);
  });

  /** Take one bulk addition back. Definitions and cards added to its words since then stay. */
  const undoAssumed = (batch) => adapter.tx(['words', 'senses', 'cards', 'changes'], 'readwrite', async (t) => {
    const wordKeys = [];
    for (const word of await t.getAll('words')) {
      if (word.assumed?.batch !== batch) continue;
      const { assumed, ...rest } = word;
      const used = (await rowsOf(t, word.wordKey)).length || (await t.getAllBy('cards', 'wordKey', word.wordKey)).length
        || ['imported', 'forgotten', 'ignored', 'pinned', 'markedKnown', 'reviewed', 'checkSkipped'].some((k) => rest[k]);
      if (assumed.fresh && !used) await t.delete('words', word.wordKey);
      else await t.put('words', { ...rest, updatedAt: now() });
      wordKeys.push(word.wordKey);
    }
    if (wordKeys.length) await log(t, 'assumed', batch, { words: wordKeys.length }, null);
    return { removed: wordKeys.length, wordKeys };
  });

  /** Look up and cache definitions for stored words, so totals and "not checked" flags can be shown. */
  async function refreshSenses(wordKeys) {
    let updated = 0;
    for (const wordKey of wordKeys) {
      const fresh = await freshSenses(wordKey);
      if (!fresh.length) continue;
      await adapter.tx(['words'], 'readwrite', async (t) => {
        const word = await t.get('words', canonicalKey(wordKey));
        if (!word || same(word.senseList, fresh)) return;
        await t.put('words', { ...word, senseList: fresh });
        updated++;
      });
    }
    return updated;
  }

  const exportAll = () => adapter.tx(STORES, 'readonly', async (t) => {
    const out = { app: 'miner', version: BACKUP_VERSION, exportedAt: now() };
    const all = await Promise.all(STORES.map((s) => t.getAll(s)));
    STORES.forEach((s, i) => { out[s] = all[i]; });
    return out;
  });

  function checkBackup(input) {
    const data = typeof input === 'string' ? JSON.parse(input) : input;
    if (data?.app !== 'miner' || data.version !== BACKUP_VERSION) throw new Error('This is not a backup from this app.');
    for (const store of STORES) {
      if (data[store] === undefined) continue;
      if (!Array.isArray(data[store])) throw new Error(`Damaged backup: ${store} is not a list.`);
      for (const record of data[store]) {
        const keys = [keyOf(store, record ?? {})].flat();
        if (!keys.every((k) => typeof k === 'string' && k)) throw new Error(`Damaged backup: a ${store} record has no id.`);
      }
    }
    return data;
  }

  function mergeLookup(a, b) {
    const days = { ...a.days };
    for (const [d, n] of Object.entries(b.days ?? {})) days[d] = Math.max(days[d] ?? 0, n);
    const pick = (f, x, y) => (x === null ? y : y === null ? x : f(x, y));
    const sum = Object.values(days).reduce((s, n) => s + n, 0);
    return { ...a, days, total: Math.max(a.total, b.total, sum), first: pick(Math.min, a.first, b.first),
      last: pick(Math.max, a.last, b.last) };
  }

  /**
   * Restore a JSON backup. 'merge' (default) keeps whichever copy of a record is newer and removes
   * nothing; 'replace' makes the database equal to the backup.
   */
  async function restoreAll(input, { mode = 'merge' } = {}) {
    const data = checkBackup(input);
    return adapter.tx(STORES, 'readwrite', async (t) => {
      if (mode === 'replace') for (const s of STORES) await t.clear(s);
      const counts = {};
      // Cards come before queue and media, which depend on each card's final state.
      for (const store of STORES) {
        counts[store] = 0;
        for (const record of data[store] ?? []) {
          const current = await t.get(store, keyOf(store, record));
          let next = record;
          if (current && store === 'lookups') next = mergeLookup(current, record);
          else if (current && !((record.updatedAt ?? 0) > (current.updatedAt ?? 0))) continue;
          if (!current && mode === 'merge' && (store === 'queue' || store === 'media')) {
            const card = await t.get('cards', record.cardId);
            if (!card || !(card.state === 'queued' || card.needsUpdate || card.extrasPending)) continue;
          }
          if (current && same(current, next)) continue;
          await t.put(store, next);
          counts[store]++;
        }
      }
      return counts;
    });
  }

  const clearAll = () => adapter.tx(STORES, 'readwrite', async (t) => {
    for (const s of STORES) await t.clear(s);
  });

  return {
    getStates, readStates, warmStates: () => adapter.load(), getState, setSense, setAllSenses, setWordFlags, recordLookup, getLookup, resetLookups,
    sensesOf, linkCards, saveCard, attachCard, addExtra, editCard, ownCards, findCard, confirmGuess, applyAnki, getCard, getCards, getCardLinks, getMedia, addMedia, getJob, listQueue,
    failJob, dropJob, restoreCards, finishUpdate, discardCard, importWordSheet, assumeWords, assumedBatches, undoAssumed, refreshSenses, exportAll, restoreAll, clearAll,
  };
}
