/**
 * Cards: saved locally first, then sent to Anki, retried from a persisted queue until they arrive.
 */
import { makeWordKey } from '../core/word-key.js';
import { applyEdit, noteChangesWaiting } from '../core/card-edit.js';
import { parseLinkedCard, matchGlosses } from '../core/linked-card.js';
import { AnkiError, MODEL_NAME, DEFAULT_DECK } from './anki.js';

export const NONE_FOUND = 'Anki shows none of Hotaru\'s cards. Is the right profile open?';
export const MOST_MISSING = 'Most of Hotaru\'s cards are missing in Anki. Is the right profile open? If you deleted them, choose Check now in Hotaru\'s Anki settings.';
/** Are so many notes missing that another collection is more likely than deleted cards? All of them always is. */
const looksLikeOther = (missing, total) => total > 0 && (missing === total || (missing > 2 && missing > total / 2));
/** After Anki has said no to a card this often, it waits for the user ("Send now"). */
export const MAX_REFUSALS = 3;

/**
 * @param {object} deps
 * @param {object} deps.store createWordStore()
 * @param {object} deps.anki createAnkiClient()
 * @param {() => Promise<object>} deps.getSettings
 * @param {(wordKeys:string[]) => void} [deps.onWordsChanged] to broadcast `words.changed`
 */
export function createCardService({ store, anki, getSettings = async () => ({}), onWordsChanged, newId = () => crypto.randomUUID() }) {
  // One send at a time, so two triggers can never both add the same card.
  let chain = Promise.resolve();
  const exclusive = (fn) => {
    const result = chain.then(fn);
    chain = result.catch(() => {});
    return result;
  };
  const changed = (wordKeys) => {
    if (!wordKeys.length) return;
    try { onWordsChanged?.(wordKeys); } catch { /* a listener must not fail a card */ }
  };

  let askedPermission = false;
  /** AnkiConnect shows its window only when asked. Asked once; on Yes, what waits is sent. */
  function askPermission() {
    if (askedPermission) return;
    askedPermission = true;
    Promise.resolve(anki.ping()).then((r) => r.ok && flushQueue()).catch(() => {});
  }

  /**
   * Before a note is changed, or given up because it is not there: is this the collection its card was sent to? A copy
   * of the note in another profile looks the same, so our other notes are looked for too, by the rule syncFromAnki
   * uses. With no other card, a missing note counts as deleted only if the note type and deck we use are there.
   * One request, for up to 200 notes spread over all of them. Never remembered: the profile can change at any time.
   * @returns {Promise<{exists:boolean, wrong:string}>} `wrong`: why it may be another collection, or ''
   */
  async function lookFor(noteId, settings) {
    const sent = (await store.getCards()).filter((c) => c.state === 'sent' && c.noteId && c.noteId !== noteId);
    const own = sent.filter((c) => !c.from); // cards of another app, often thousands, would hide that ours are missing
    const others = own.length ? own : sent;
    const step = Math.max(1, others.length / 199);
    const ids = [noteId];
    for (let i = 0; i < others.length; i += step) ids.push(others[Math.floor(i)].noteId);
    const there = await anki.existing(ids);
    const exists = there.has(noteId);
    if (!there.size && others.length) return { exists, wrong: NONE_FOUND };
    if (others.length) return { exists, wrong: looksLikeOther(ids.length - there.size, ids.length) ? MOST_MISSING : '' };
    if (exists) return { exists, wrong: '' };
    const config = settings.anki ?? {};
    const ours = (await anki.models()).includes(config.model || MODEL_NAME) && (await anki.decks()).includes(config.deck || DEFAULT_DECK);
    return { exists, wrong: ours ? '' : NONE_FOUND };
  }

  async function sendNow(cardId) {
    const job = await store.getJob(cardId);
    let card = await store.getCard(cardId);
    if (!card) return { error: 'The card no longer exists.' };
    if (!job) return { noteId: card.noteId };
    if (card.state === 'deleted') { await store.dropJob(cardId); return { noteId: card.noteId }; }
    try {
      const settings = await getSettings();
      // The note is not there. Only in the right collection does that mean deleted; what waits stays on the card.
      const checkNote = async () => {
        const { exists, wrong } = await lookFor(card.noteId, settings);
        if (wrong) throw new AnkiError(wrong, { retry: true });
        if (!exists) changed((await store.applyAnki({ [card.noteId]: { exists: false } })).wordKeys);
        return exists;
      };
      const gone = { noteId: card.noteId, gone: true };
      // Changes to a note that was there before. One made just now is where it was made.
      if (card.state === 'sent' && noteChangesWaiting(card) && !await checkNote()) return gone;
      if (card.state === 'queued') {
        const media = await store.getMedia(cardId) ?? {};
        const noteId = await anki.addNote({ ...card, audio: media.audio, image: media.image, wordAudio: media.wordAudio }, settings);
        await store.attachCard(cardId, { noteId });
        changed([card.wordKey]);
        card = await store.getCard(cardId);
      }
      if (card.state === 'sent') {
        // Gone since it was looked for: look again, and if it is back, the next try writes to it.
        const vanished = async () => {
          if (await checkNote()) throw new AnkiError(NONE_FOUND, { retry: true });
          return { noteId: card.noteId, gone: true };
        };
        if (card.needsUpdate && await anki.updateDefinition(card.noteId, card, settings) === false) return await vanished();
        if (card.edits?.length && (await anki.updateEdited(card.noteId, card, card.edits, settings)).gone) return await vanished();
        const added = card.extrasPending ? await anki.appendDefinitions(card.noteId, card, settings) : null;
        if (added?.gone) return await vanished();
        await store.finishUpdate(cardId);
        if (added?.noField) return { noteId: card.noteId, noField: true };
      }
      return { noteId: card.noteId };
    } catch (error) {
      const offline = !!error.offline;
      const denied = !!error.denied;
      // Anki answered and said no: trying every minute won't change that.
      const refused = error.name === 'AnkiError' && !offline && !denied && !error.retry;
      // "Not allowed" is not counted: the card goes by itself once the user says yes.
      await store.failJob(cardId, error.message, { refused });
      if (denied) askPermission();
      return { queued: true, offline, denied, refused, error: error.message, noteId: card.noteId };
    }
  }
  const send = (cardId) => exclusive(() => sendNow(cardId));

  function fromDraft(draft) {
    if (!draft?.term) throw new Error('A card needs a word.');
    const media = {};
    for (const [from, to] of [['audio', 'audio'], ['image', 'image'], ['wordAudio', 'wordAudio']]) {
      if (draft[from]?.base64) media[to] = draft[from];
    }
    const source = draft.source ? {
      title: draft.source.title ?? '', url: draft.source.url ?? '', site: draft.source.site ?? '', timeMs: draft.source.timeMs ?? null,
    } : null;
    const card = {
      id: draft.id ?? newId(), wordKey: draft.wordKey || makeWordKey(draft.term, draft.reading),
      term: draft.term, reading: draft.reading ?? '', sentence: draft.sentence ?? '',
      sentenceStart: draft.sentenceStart ?? null, sentenceEnd: draft.sentenceEnd ?? null,
      sentenceFurigana: draft.sentenceFurigana ?? '', translation: draft.translation ?? '', notes: draft.notes ?? '',
      source, dict: draft.dict ?? '', guessed: !!draft.guessed, senses: draft.senses ?? [], extras: draft.extras ?? [],
      accents: (draft.accents ?? []).map(({ pattern, kana }) => ({ pattern, kana })),
    };
    if (draft.missing?.audio || draft.missing?.image) card.missing = { audio: !!draft.missing.audio, image: !!draft.missing.image };
    if (Array.isArray(draft.definition)) card.definition = applyEdit({}, { definition: draft.definition }).definition;
    return { card, media };
  }

  /** Was the existing card's note deleted in Anki? Then record that, so it can be made again. */
  async function noteGone(noteId) {
    if (!noteId) return false;
    try {
      const info = (await anki.cardIntervals([noteId]))[noteId];
      if (!info || info.exists || (await lookFor(noteId, await getSettings())).wrong) return false;
      changed((await store.applyAnki({ [noteId]: info })).wordKeys);
      return true;
    } catch {
      return false; // Anki closed: trust the local record
    }
  }

  /**
   * @param {object} draft CardDraft. `allowDuplicate:true` after the user has said yes.
   * @returns {Promise<{ok:boolean, cardId?:string, noteId?:number, queued?:boolean,
   *   duplicate?:{cardId,noteId,state,senseIds}, error?:string, state?:object}>}
   */
  async function createCard(draft, { allowDuplicate = draft?.allowDuplicate } = {}) {
    let card;
    try {
      const made = fromDraft(draft);
      card = made.card;
      const settings = await getSettings();
      const save = () => store.saveCard({
        card, media: made.media, allowDuplicate: !!allowDuplicate, senseList: draft.masterSenses,
        scope: settings.anki?.duplicateScope ?? 'definition',
      });
      let saved = await save();
      if (saved.duplicate && await noteGone(saved.duplicate.noteId)) saved = await save();
      if (saved.duplicate) {
        return { ok: false, duplicate: saved.duplicate, state: await store.getState(card.wordKey) };
      }
    } catch (error) {
      return { ok: false, error: error.message };
    }
    // From here the card is safe on disk, whatever happens.
    let sent;
    try {
      sent = await send(card.id);
    } catch (error) {
      sent = { queued: true, error: error.message };
    }
    const state = await store.getState(card.wordKey);
    return sent.queued
      ? { ok: true, cardId: card.id, queued: true, offline: !!sent.offline, denied: !!sent.denied, refused: !!sent.refused, error: sent.error, state }
      : { ok: true, cardId: card.id, noteId: sent.noteId, state };
  }

  /**
   * Add one more definition, such as a monolingual one, to a card that exists. It goes under the
   * card's own definition and changes no status. Without `cardId`, or if that card is gone, the
   * word's newest card is used.
   * @returns {Promise<{ok:boolean, cardId?:string, noteId?:number, queued?:boolean, already?:boolean, noCard?:boolean, error?:string}>}
   */
  async function addDefinition({ wordKey, cardId, sense }) {
    let card = await store.findCard(wordKey, cardId);
    while (card?.state === 'sent' && await noteGone(card.noteId)) {
      const next = await store.findCard(wordKey);
      card = next?.id === card.id ? null : next;
    }
    if (!card) return { ok: false, noCard: true };
    // In the same line as sending, so an update on its way can't mark this one as done.
    const { id } = card;
    const { already } = await exclusive(() => store.addExtra(id, sense));
    if (already) return { ok: true, cardId: id, already: true };
    const sent = await send(id);
    if (sent.gone) return { ok: false, cardId: id, error: 'This card was deleted in Anki.' };
    if (sent.noField) return { ok: false, cardId: id, error: 'Your note type has no field for definitions. Choose one in the settings.' };
    if (sent.error && !sent.queued) return { ok: false, cardId: id, error: sent.error };
    return { ok: true, cardId: id, noteId: sent.noteId, ...(sent.queued && { queued: true, refused: !!sent.refused, error: sent.error }) };
  }

  /**
   * What the edit form shows: the note as it is in Anki now. If Anki is closed, or for a card not sent yet, our own copy.
   * @param {{cardId?:string, draft?:object}} which
   */
  function forEdit({ cardId, draft }) {
    if (draft) return getSettings().then((settings) => anki.readCard(fromDraft(draft).card, settings));
    return exclusive(async () => {
      if (await store.getJob(cardId)) await sendNow(cardId); // earlier changes first
      const card = await store.getCard(cardId);
      if (!card || card.state === 'deleted') throw new Error('The card no longer exists.');
      if (card.from) throw new Error('This card was made by another app. Change it in Anki.');
      const settings = await getSettings();
      const about = { cardId, word: card.term };
      if (card.state === 'sent') {
        const note = await anki.readCard(card, settings, card.noteId).catch(() => undefined);
        if (note === null) throw new Error(await noteGone(card.noteId) ? 'This card was deleted in Anki.' : (await lookFor(card.noteId, settings)).wrong || NONE_FOUND);
        if (note) return { ...about, ...note };
      }
      const media = await store.getMedia(cardId);
      return { ...about, ...await anki.readCard(card, settings), picture: media?.image ?? null, sound: Boolean(media?.audio), waiting: true };
    });
  }

  /**
   * Change parts of a card by hand. Saved here first, then written to its note; with Anki closed that waits.
   * The word's status does not change.
   * @returns {Promise<{ok:boolean, cardId:string, noteId?:number, queued?:boolean, offline?:boolean, error?:string}>}
   */
  async function editCard({ cardId, edit }) {
    await exclusive(() => store.editCard(cardId, edit));
    const sent = await send(cardId);
    if (sent.gone) return { ok: false, cardId, error: 'This card was deleted in Anki.' };
    if (sent.error && !sent.queued) return { ok: false, cardId, error: sent.error };
    return { ok: true, cardId, noteId: sent.noteId, ...(sent.queued && { queued: true, offline: sent.offline, error: sent.error }) };
  }

  /** Show a card's note in Anki. */
  async function openCard(cardId) {
    const card = await store.getCard(cardId);
    if (!card?.noteId) throw new Error('This card is not in Anki yet.');
    await anki.showNote(card.noteId);
    return true;
  }

  /** The word's recording came after the card was saved: put it on the note, or with the waiting card. */
  function addWordAudio(cardId, clip) {
    return exclusive(async () => {
      const card = await store.getCard(cardId);
      if (!card || card.from) return false; // linked cards are only read
      if (card.state === 'sent') return anki.addWordAudio(card.noteId, card, clip, await getSettings());
      await store.addMedia(cardId, { wordAudio: clip });
      return true;
    });
  }

  const stuck = (job) => (job.refusals ?? 0) >= MAX_REFUSALS;

  async function flushNow(auto) {
    let sent = 0;
    let offline = false;
    for (const job of await store.listQueue()) {
      if (auto && stuck(job)) continue;
      const r = await send(job.cardId);
      if (r.offline || r.denied) { offline = true; break; }
      if (!r.queued && !r.error) sent++;
    }
    return { sent, offline, remaining: (await store.listQueue()).length };
  }

  let automatic = null;
  /**
   * Send everything waiting. `auto` is for start-up and the timer: it leaves out cards Anki keeps refusing, and
   * a second call while one runs joins it. Without it (the user pressed "Send now") every card is tried.
   */
  function flushQueue({ auto = false } = {}) {
    if (!auto) return flushNow(false);
    automatic ??= flushNow(true).finally(() => { automatic = null; });
    return automatic;
  }

  /** Is anything waiting that the timer should still try? */
  const retryable = async () => (await store.listQueue()).some((job) => !stuck(job));

  /** @returns {Promise<object>} the word's new WordState */
  async function confirmGuess(cardId, senseId) {
    const { card, state } = await store.confirmGuess(cardId, senseId);
    changed([card.wordKey]);
    if (card.state === 'sent') await send(cardId); // if Anki is closed the update stays queued
    return state;
  }

  /**
   * Definition statuses from Anki review intervals. Never changes what was set by hand.
   * If most notes seem to be missing (for example the wrong Anki profile is open), nothing is
   * removed and `needsConfirm` says how many; pass applyDeletions:true to go ahead. `noneFound` is set when
   * Anki has none of them. Cards recorded as deleted whose note is there again are taken back.
   */
  async function syncFromAnki({ applyDeletions } = {}) {
    await anki.refreshDesign?.(); // also without a new card; never throws
    const all = (await store.getCards()).filter((card) => card.noteId && (card.state === 'sent' || card.state === 'deleted'));
    const idsOf = (linked, cards = all) => cards.filter((card) => Boolean(card.from) === linked).map((card) => card.noteId);
    const settings = await getSettings();
    const knownIntervalDays = settings.anki?.knownIntervalDays ?? 21;
    const none = { checked: 0, known: 0, reverted: 0, removed: 0, restored: 0, wordKeys: [], needsConfirm: 0, noneFound: false };
    if (!all.length) return none;
    let notes;
    try {
      const ownAsked = idsOf(false);
      const theirsAsked = idsOf(true);
      notes = { ...(ownAsked.length && await anki.cardIntervals(ownAsked)), ...(theirsAsked.length && await anki.linkedIntervals(theirsAsked, knownIntervalDays)) };
    } catch (error) {
      return { ...none, offline: !!(error.offline || error.denied), error: error.message };
    }
    // Recorded as deleted, yet the note is there: another profile was open, or the deletion was undone.
    const back = all.filter((card) => card.state === 'deleted' && notes[card.noteId]?.exists);
    const restored = back.length ? await store.restoreCards(back.map((card) => card.noteId)) : 0;
    const live = all.filter((card) => card.state === 'sent' || back.includes(card));
    const own = idsOf(false, live);
    const theirs = idsOf(true, live);
    const ids = [...own, ...theirs];
    const gone = (list) => list.filter((id) => !notes[id]?.exists).length;
    const allGone = (list) => list.length > 0 && gone(list) === list.length;
    // Each group by itself, or thousands of linked cards would hide that all of ours are missing.
    // All missing is suspicious however few there are: it is what another profile looks like.
    const suspicious = applyDeletions !== true && [own, theirs].some((list) => looksLikeOther(gone(list), list.length));
    const result = await store.applyAnki(notes, {
      knownIntervalDays,
      applyDeletions: applyDeletions !== false && !suspicious,
    });
    changed(result.wordKeys);
    return { checked: ids.length, ...result, restored, needsConfirm: suspicious ? gone(ids) : 0, noneFound: suspicious && (own.length ? allGone(own) : allGone(theirs)) };
  }

  /**
   * Count the cards another app made in Anki. They are only read, never changed. Running it again replaces
   * the earlier result. A card listing every one of a word's definitions counts only with `countAll`,
   * because that app may have listed them without them being chosen.
   */
  async function connectCards({ countAll = false } = {}) {
    const notes = await anki.linkedNotes();
    const counts = { cards: notes.length, linked: 0, words: 0, listsAll: 0, unmatched: 0, other: 0 };
    const items = [];
    for (const { noteId, fields } of notes) {
      const card = parseLinkedCard(fields);
      if (!card) { counts.other++; continue; }
      const senses = await store.sensesOf(card.term, card.reading);
      const { matched } = senses.length ? matchGlosses(card.glosses, senses) : { matched: [] };
      if (!matched.length) { counts.unmatched++; continue; }
      if (senses.length > 1 && matched.length === senses.length) {
        counts.listsAll++;
        if (!countAll) continue;
      }
      items.push({ noteId, term: card.term, reading: card.reading || senses[0].reading || '', senses: matched, senseList: senses });
    }
    counts.linked = items.length;
    counts.words = new Set(items.map((i) => makeWordKey(i.term, i.reading))).size;
    if (!notes.length) return counts; // no such note type here: perhaps another profile, so keep what we have
    changed(await exclusive(() => store.linkCards(items)));
    const synced = await syncFromAnki({ applyDeletions: false });
    return { ...counts, known: synced.known, error: synced.error };
  }

  return {
    connectCards, createCard, addDefinition, forEdit, editCard, addWordAudio, flushQueue, retryable, openCard, confirmGuess, syncFromAnki,
    queue: () => store.listQueue(),
    discard: (cardId) => exclusive(() => store.discardCard(cardId)),
  };
}
