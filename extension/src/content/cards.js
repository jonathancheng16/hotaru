import { ankiFurigana } from './text.js';

/**
 * From a pressed definition to a saved card: gather the sound and picture of the line, then hand the
 * draft to the service worker, which stores it before talking to Anki.
 */

/** Everything the card needs, apart from sound and picture. Pure. */
export function buildDraft({ group, senses, entry, sentence, sentenceStart = 0, surface, guessed = false, source, master = 'jitendex', sentenceFurigana, extras = [] }) {
  const word = surface || group.source || group.term;
  const at = sentence.startsWith(word, sentenceStart) ? sentenceStart : sentence.indexOf(word);
  return {
    term: group.term,
    reading: group.reading,
    wordKey: group.wordKey,
    sentence,
    sentenceStart: Math.max(0, at),
    sentenceEnd: at < 0 ? 0 : at + word.length,
    senses,
    extras,
    dict: entry.dict,
    pos: entry.pos ?? [],
    accents: group.entries.flatMap((e) => e.accents ?? []),
    guessed,
    source,
    ...(sentenceFurigana && { sentenceFurigana }),
    masterSenses: group.entries.filter((e) => e.dict === master).flatMap((e) => e.senses ?? []),
  };
}

/** What a finished request means for the learner. Pure. */
export function describeResult(result) {
  if (result.duplicate) return { kind: 'duplicate', tag: null, tone: 'queued', text: 'You already have a card for this meaning.' };
  if (result.queued && result.refused) {
    return { kind: 'queued', tag: 'Waiting', icon: 'alert', tone: 'bad', text: `Saved here, but Anki refused it: ${result.error} Fix that, then press Send now in Hotaru's settings.` };
  }
  if (result.queued && result.denied) return { kind: 'queued', tag: 'Waiting', icon: 'alert', tone: 'queued', text: 'Saved here. Anki has not allowed Hotaru yet: choose Yes in the window Anki shows.' };
  if (result.queued) return { kind: 'queued', tag: 'Waiting', icon: 'clock', tone: 'queued', text: 'Saved here. It goes to Anki when Anki is open.' };
  if (result.ok) return { kind: 'added', tag: 'Added', icon: 'check', tone: 'good', text: 'Card added.' };
  return { kind: 'failed', tag: 'Failed', icon: 'alert', tone: 'bad', text: result.error || 'The card could not be made.' };
}

/** Drafts still waiting for their sound. If the page closes first, they are sent without it. */
const unfinished = new Set();

/**
 * @param {object} o
 * @param {Function} o.rpc
 * @param {()=>object} o.settings
 */
export function createCardMaker({ rpc, settings }) {
  addEventListener('pagehide', () => {
    for (const draft of unfinished) {
      if (draft.awaitingMedia) draft.missing = { ...(!draft.audio && { audio: 'none' }), ...(!draft.image && { image: 'none' }) };
      rpc('card.create', { draft }).catch(() => {});
    }
    unfinished.clear();
  });

  /** Sound and picture of the subtitle line. Never fails: a missing one only means a card without it. */
  async function addMedia(draft, media) {
    if (!media) {
      // THE place for a synthetic voice on reading pages: set draft.audio = {base64, mime, ext} here.
      return {};
    }
    const { recorder, cue } = media;
    const { padBeforeMs, padAfterMs, allowReplay } = settings().audio;
    const missing = {};
    await Promise.all([
      recorder.frame(cue).then((r) => { if (r?.image) draft.image = r.image; else missing.image = r?.blank ? 'blank' : r?.reason ?? 'none'; })
        .catch((e) => { missing.image = String(e?.message ?? e); }),
      recorder.cut({ startMs: cue.startMs, endMs: cue.endMs, padBeforeMs, padAfterMs, allowReplay })
        .then((r) => { if (r?.audio) draft.audio = r.audio; else missing.audio = r?.reason ?? 'none'; })
        .catch((e) => { missing.audio = String(e?.message ?? e); }),
    ]);
    return missing;
  }

  return {
    /**
     * @param {object} input see buildDraft, plus `media:{recorder, cue}` for video and a prepared `draft` when asking again.
     *   `review(draft)` shows it before it is sent, and gives the changed draft, or null to drop it
     * @returns {Promise<{result:object, draft:object, missing:object}>}
     */
    async make({ draft, media, allowDuplicate = false, review, ...input }) {
      let missing = {};
      const fresh = !draft;
      if (!draft) {
        draft = buildDraft({ ...input, master: settings().masterDictionary });
        draft.awaitingMedia = !!media;
        unfinished.add(draft);
        const readings = rpc('dict.tokenize', { texts: [draft.sentence] }).then(({ tokens: [tokens] }) => {
          draft.sentenceFurigana = ankiFurigana(tokens, { start: draft.sentenceStart, end: draft.sentenceEnd, term: draft.term, reading: draft.reading });
        }).catch(() => {});
        try { [missing] = await Promise.all([addMedia(draft, media), readings]); } finally {
          if (!unfinished.delete(draft)) return { result: { ok: true }, draft, missing }; // page is closing, already sent
        }
        draft.awaitingMedia = false;
        draft.missing = missing; // kept on the card, to tag it in Anki, and for another try
      }
      missing = draft.missing ?? {};
      if (!draft.definition) draft.extras = input.extras ?? []; // may have changed since the first try
      if (fresh && review) {
        const checked = await review(draft).catch((e) => ({ error: e.message }));
        if (!checked) return { result: { cancelled: true }, draft, missing };
        if (checked.error) return { result: { ok: false, error: checked.error }, draft, missing };
        draft = checked;
      }
      let result;
      try {
        result = await rpc('card.create', { draft: { ...draft, allowDuplicate } });
      } catch (e) {
        result = { ok: false, error: e.message };
      }
      return { result, draft, missing };
    },
  };
}

/** What to show on the video while sound can't be recorded yet, or '' when all is well. Pure. */
export function soundNotice(status) {
  if (status.needsClick) return 'Click the extension icon once to record sound for your cards.';
  if (status.needsPageClick) return 'Click anywhere on this page once to record sound for your cards.';
  if (status.reason === 'held-by-another') return 'Another extension is recording this tab, so cards get no sound.';
  return '';
}

/** The headline for a card saved without something from the video, or ''. Pure. */
export function describeLost(missing) {
  const what = [missing?.audio && 'sound', missing?.image && 'picture'].filter(Boolean).join(' or ');
  return what ? `added, but no ${what} was captured.` : '';
}

/**
 * The notice about such a card. It stays until closed, so the word isn't lost in the review pile.
 * @param {{word:string, missing:object, result:object, edit:Function, open:Function, more?:string}} o
 */
export function lostNotice({ word, missing, result, edit, open, more }) {
  return {
    word, text: describeLost(missing), sub: [more, describeMissing(missing)].filter(Boolean).join('. '), tone: 'queued', icon: 'alert', sticky: true,
    actions: [
      { label: 'Edit', main: true, keep: true, run: edit },
      ...(result.noteId && !result.queued ? [{ label: 'Open in Anki', keep: true, run: open }] : []),
      { label: 'Close', run() {} },
    ],
  };
}

/** One short line about sound or picture that is missing from a card. Pure. */
export function describeMissing(missing) {
  const parts = [];
  if (missing.audio) {
    parts.push({ muted: 'No sound: the video is muted.', silent: 'No sound: this line was silent.', 'needs-icon-click': 'No sound: click the extension icon once on this tab.',
      'needs-page-click': 'No sound: click once anywhere on this page.',
      'held-by-another': 'No sound: another extension is recording this tab.' }[missing.audio] ?? 'No sound on this card.');
  }
  if (missing.image) parts.push(missing.image === 'blank' ? 'The picture was blank, so it was left out.' : 'No picture on this card.');
  return parts.join(' ');
}
