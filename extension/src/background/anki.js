/**
 * AnkiConnect client (API version 6). This module talks only to AnkiConnect on this computer. (The one other
 * address the extension asks is the word recordings in word-audio.js, which the user can switch off.)
 * Everything put into a note field is escaped here.
 */

import { LINKED_FIELDS } from '../core/linked-card.js';
import { EDITABLE } from '../core/card-edit.js';
import { isImported } from '../core/dictionary.js';
import { pitchHtml } from './pitch-html.js';
import { FRONT, BACK, CSS, PREVIOUS_DESIGNS } from './card-design.js';

export const ANKI_URL = 'http://127.0.0.1:8765';
export const MODEL_NAME = 'Hotaru';
export const DEFAULT_DECK = 'Hotaru';
export const MODEL_FIELDS = ['Sentence', 'SentenceFurigana', 'Word', 'Reading', 'Definition', 'SentenceAudio',
  'WordAudio', 'Picture', 'Translation', 'Notes', 'Source', 'DefinitionID', 'Pitch'];
const GUESSED_TAG = 'hotaru-guessed';
const OLD_GUESSED_TAG = 'miner-guessed'; // on cards made before the extension was renamed

export class AnkiError extends Error {
  constructor(message, { offline = false, denied = false, needsKey = false, retry = false } = {}) {
    super(message);
    this.name = 'AnkiError';
    this.offline = offline; // Anki closed or not answering: queue and retry
    this.denied = denied; // AnkiConnect has not allowed this extension
    this.needsKey = needsKey; // AnkiConnect wants an API key, which can't be set here
    this.retry = retry; // worth trying again by itself. Anything else Anki said no to needs the user first
  }
}

// ---------- note content ----------

/** Plain text to field HTML. '[' and '\' are encoded so text can't become [sound:], [anki:] or MathJax. */
export function escapeField(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
    .replace(/\[/g, '&#91;').replace(/\\/g, '&#92;')
    .replace(/\r\n?|\n/g, '<br>');
}

/** Sentence with the target word in bold. */
export function boldSentence(sentence, start, end, term) {
  const s = String(sentence ?? '');
  if (!s) return term ? `<b>${escapeField(term)}</b>` : '';
  if (!(Number.isInteger(start) && Number.isInteger(end) && start >= 0 && start < end && end <= s.length)) {
    start = term ? s.indexOf(term) : -1;
    if (start < 0) return escapeField(s);
    end = start + term.length;
  }
  return `${escapeField(s.slice(0, start))}<b>${escapeField(s.slice(start, end))}</b>${escapeField(s.slice(end))}`;
}

// Anki furigana syntax ("漢字[かんじ]") must keep its brackets, but never as a sound or TTS tag.
const furigana = (s) => escapeField(s).replace(/&#91;/g, '[').replace(/\[(?=\s*(sound|anki)\s*:)/gi, '&#91;');

const DICT_NAMES = { jitendex: 'Jitendex', jmdict: 'JMdict' };
/** Names for the dictionaries the user added: [{id, title}]. */
export function nameDictionaries(list) {
  for (const { id, title } of list) DICT_NAMES[id] = title.replace(/\s*\[[^\]]*\]\s*$/, '');
}

const GUESSED_LINE = 'class="guessed">Guessed definition, not confirmed';

function senseHtml(s) {
  const pos = (s.pos ?? []).length ? `<span class="pos">${escapeField(s.pos.join(', '))}</span> ` : '';
  const notes = (s.notes ?? []).length ? `<div class="sense-notes">${s.notes.map(escapeField).join('<br>')}</div>` : '';
  return `${pos}<span class="gloss">${[s.gloss ?? []].flat().map(escapeField).join('; ')}</span>${notes}`;
}
const dictName = (dict) => DICT_NAMES[dict] ?? (isImported(dict) ? '' : dict); // removed since: no name left
const dictHtml = (dict) => (dict && dictName(dict) ? `<div class="dict">${escapeField(dictName(dict))}</div>` : '');
/** Finds a definition that was added later, whatever else was edited in the field. Existing cards have this name, so it stays. */
const extraMark = (s) => `data-miner="${escapeField(s.id ?? s.extra)}"`;
/** A definition added under the card's own. The space is inline because it goes into any note type. */
const extraHtml = (s) => `<div class="def extra" ${extraMark(s)} style="margin-top:0.7em">${senseHtml(s)}${dictHtml(s.dict)}</div>`;

/** A definition changed by hand (core/card-edit.js). Everything in it is escaped here. */
const treeHtml = (nodes) => nodes.map((n) => (typeof n === 'string' ? escapeField(n) : n.tag === 'br' ? '<br>'
  : `<${n.tag}${n.cls ? ` class="${escapeField(n.cls)}"` : ''}${n.extra ? ` ${extraMark(n)} style="margin-top:0.7em"` : ''}>${treeHtml(n.kids)}</${n.tag}>`)).join('');

export function definitionHtml(draft) {
  if (Array.isArray(draft.definition)) {
    const own = treeHtml(draft.definition);
    return own + (draft.extras ?? []).filter((s) => !own.includes(extraMark(s))).map(extraHtml).join('');
  }
  const senses = draft.senses ?? [];
  const extras = (draft.extras ?? []).map(extraHtml).join('');
  if (!senses.length) return extras;
  const html = senses.length === 1 ? `<div class="def">${senseHtml(senses[0])}</div>`
    : `<ol class="defs">${senses.map((s) => `<li>${senseHtml(s)}</li>`).join('')}</ol>`;
  const dict = dictHtml(draft.dict);
  const guessed = draft.guessed ? `<div ${GUESSED_LINE}</div>` : '';
  return html + dict + guessed + extras;
}

function sourceHtml(source) {
  if (!source) return '';
  const label = escapeField(source.title || source.site || source.url || '');
  const url = String(source.url ?? '');
  const link = /^https?:\/\//i.test(url) ? `<a href="${escapeField(url)}">${label || escapeField(url)}</a>` : label;
  if (!Number.isFinite(source.timeMs)) return link;
  const t = Math.max(0, Math.floor(source.timeMs / 1000));
  const h = Math.floor(t / 3600);
  const mm = String(Math.floor((t % 3600) / 60)).padStart(h ? 2 : 1, '0');
  return `${link} <span class="time">${h ? `${h}:` : ''}${mm}:${String(t % 60).padStart(2, '0')}</span>`;
}

const safeId = (id) => String(id).replace(/[^A-Za-z0-9-]/g, '');
/** Finds the card again after a retry. Existing cards have this name, so it stays; so do the file names below. */
export const cardTag = (cardId) => `miner-card-${safeId(cardId)}`;

/** File names are unique per card and the same on every retry. */
export function mediaFiles(draft) {
  const out = [];
  for (const [slot, key, kind, fallback] of [['sentence', 'audio', 'sentenceAudio', 'webm'],
    ['word', 'wordAudio', 'wordAudio', 'mp3'], ['picture', 'image', 'picture', 'jpg']]) {
    const m = draft[key];
    if (!m?.base64) continue;
    const ext = /^[a-z0-9]{1,5}$/i.test(m.ext ?? '') ? m.ext.toLowerCase() : fallback;
    out.push({ kind, filename: `miner-${safeId(draft.id)}-${slot}.${ext}`, data: m.base64 });
  }
  return out;
}

/** Everything a note field can be filled with. `media` maps kind -> stored file name. */
export function buildValues(draft, media = {}) {
  const sound = (name) => (name ? `[sound:${name}]` : '');
  const v = {
    sentence: boldSentence(draft.sentence, draft.sentenceStart, draft.sentenceEnd, draft.term),
    sentenceFurigana: furigana(draft.sentenceFurigana),
    word: escapeField(draft.term),
    reading: escapeField(draft.reading),
    pitch: pitchHtml(draft, escapeField),
    definition: definitionHtml(draft),
    sentenceAudio: sound(media.sentenceAudio),
    wordAudio: sound(media.wordAudio),
    picture: media.picture ? `<img src="${escapeField(media.picture)}">` : '',
    translation: escapeField(draft.translation),
    notes: escapeField(draft.notes),
    source: sourceHtml(draft.source),
    definitionId: escapeField((draft.senses ?? []).map((s) => s.id).join(' ')),
    isVocabulary: 'x',
    isAudio: 'x',
  };
  v.back = [`<div>${v.word}${v.reading && v.reading !== v.word ? `【${v.reading}】` : ''}</div>`, v.definition,
    v.sentenceAudio, v.wordAudio, v.picture].filter(Boolean).join('<br>');
  return v;
}

export const FIELD_SOURCES = ['sentence', 'sentenceFurigana', 'word', 'reading', 'definition', 'sentenceAudio',
  'wordAudio', 'picture', 'translation', 'notes', 'source', 'definitionId', 'isVocabulary', 'isAudio', 'back', 'pitch'];

const SYNONYMS = {
  sentence: ['sentence', 'sentencejp', 'sentencekanji', 'context'],
  sentenceFurigana: ['sentencefurigana', 'sentencereading', 'sentencekana'],
  word: ['targetword', 'word', 'expression', 'vocab', 'vocabulary', 'vocabkanji', 'term'],
  reading: ['reading', 'wordreading', 'expressionreading', 'vocabkana', 'wordkana', 'kana'],
  definition: ['definition', 'definitions', 'maindefinition', 'meaning', 'glossary', 'vocabdef'],
  sentenceAudio: ['sentenceaudio', 'audiosentence', 'sentaudio'],
  wordAudio: ['wordaudio', 'expressionaudio', 'vocabaudio', 'audioword', 'audio'],
  picture: ['picture', 'screenshot', 'snapshot', 'image', 'images'],
  translation: ['translation', 'sentencetranslation', 'sentenceenglish', 'sentenceeng', 'sentencemeaning'],
  notes: ['notes', 'note'],
  source: ['source', 'miscinfo', 'sourceinfo'],
  definitionId: ['definitionid'],
};

/** Our own note type: Pitch is filled only there, never in someone else's field of that name. */
const isOurs = (names) => MODEL_FIELDS.every((f) => names.includes(f));

/** Suggested mapping for any note type: {fieldName: source or ''}. */
export function suggestFieldMap(fieldNames) {
  const norm = (s) => s.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
  const map = Object.fromEntries(fieldNames.map((f) => [f, '']));
  const free = (name) => fieldNames.find((f) => norm(f) === name && !map[f]);
  for (const [source, names] of Object.entries(SYNONYMS)) {
    for (const name of names) {
      const field = free(name);
      if (field) { map[field] = source; break; }
    }
  }
  if (isOurs(fieldNames)) map.Pitch = 'pitch';
  // Basic-style note types.
  const used = Object.values(map);
  const front = free('front');
  if (front) map[front] = used.includes('sentence') ? 'word' : 'sentence';
  const back = free('back');
  if (back) map[back] = used.includes('definition') ? '' : 'back';
  return map;
}

const PLACEHOLDER = /\{(\w+)\}/g;
// A template may hold layout HTML. Anything that could load or run something (it may come from a shared backup)
// is shown as text instead.
const ATTRIBUTE = String.raw`(?:\s+(?:class|style|lang|color|size|face|align|title)\s*=\s*(?:"(?:(?!url\()[^"<>\\])*"|'(?:(?!url\()[^'<>\\])*')|\s+href\s*=\s*(?:"https?:[^"<>]*"|'https?:[^'<>]*'))`;
const LAYOUT_TAG = new RegExp(String.raw`^<!--|^<\/?(?:a|b|i|u|s|em|strong|small|big|sub|sup|mark|br|hr|div|span|p|font|ul|ol|li|ruby|rt|rp|h[1-6]|table|thead|tbody|tr|td|th)(?:${ATTRIBUTE})*\s*\/?>`, 'i');
const safeTemplate = (template) => template.replace(/</g, (lt, at) => (LAYOUT_TAG.test(template.slice(at)) ? lt : '&lt;'));
/** A mapping value is a source name ("word") or a template ("{word}<br>{reading}"). */
const sourcesIn = (value) => (value.includes('{') ? [...value.matchAll(PLACEHOLDER)].map((m) => m[1]) : [value]);
const fill = (value, values) => (value.includes('{')
  ? safeTemplate(value).replace(PLACEHOLDER, (all, name) => (Object.hasOwn(values, name) ? values[name] : all))
  : values[value] ?? '');

/** The chosen mapping. One saved before the Pitch field existed fills it too; one set to empty stays empty. */
const chosenMap = (fieldMap, names) => {
  const map = Object.entries(fieldMap ?? {}).filter(([f, s]) => s && names.includes(f));
  if (map.length && isOurs(names) && !Object.hasOwn(fieldMap, 'Pitch')) map.push(['Pitch', 'pitch']);
  return map;
};

export function buildFields(draft, fieldMap, modelFields, media) {
  let map = chosenMap(fieldMap, modelFields);
  if (!map.length) map = Object.entries(suggestFieldMap(modelFields)).filter(([, s]) => s);
  const values = buildValues(draft, media);
  return Object.fromEntries(map.map(([field, value]) => [field, fill(value, values)]));
}

// ---------- the Hotaru note type ----------

export const MODEL = {
  modelName: MODEL_NAME,
  inOrderFields: MODEL_FIELDS,
  css: CSS,
  isCloze: false,
  cardTemplates: [{ Name: 'Sentence', Front: FRONT, Back: BACK }],
};

/** For comparing designs: line endings and outer whitespace don't count as a change. */
const plain = (s) => String(s ?? '').replace(/\r\n?/g, '\n').trim();
const same = (a, b) => plain(a) === plain(b);

// ---------- client ----------

export function createAnkiClient({ url = ANKI_URL, fetch: fetchFn = (...a) => globalThis.fetch(...a), apiKey, timeoutMs = 8000,
  previousDesigns = PREVIOUS_DESIGNS } = {}) {
  async function invoke(action, params = {}, { key = apiKey, timeout = timeoutMs } = {}) {
    let response;
    let body;
    try {
      response = await fetchFn(url, {
        method: 'POST',
        body: JSON.stringify({ action, version: 6, params, ...(key ? { key } : {}) }),
        signal: AbortSignal.timeout(timeout),
      });
      if (response.status === 403) throw new AnkiError('AnkiConnect has not allowed this extension.', { denied: true });
      if (!response.ok) throw new AnkiError(`AnkiConnect answered HTTP ${response.status}.`, { offline: true });
      body = await response.json();
    } catch (error) {
      if (error instanceof AnkiError) throw error;
      // Includes timeouts and dropped replies: the request may or may not have been applied.
      throw new AnkiError('Anki is not answering. Is it open, with AnkiConnect installed?', { offline: true });
    }
    if (body.error) {
      const said = String(body.error);
      if (/api key/i.test(said)) {
        throw new AnkiError('AnkiConnect asks for an API key, which Hotaru can\'t use. In Anki: Tools > Add-ons > AnkiConnect > Config, set "apiKey" to null, then restart Anki.', { needsKey: true });
      }
      // Anki is at its profile list, or busy syncing.
      throw new AnkiError(said, { offline: /collection is not available/i.test(said) });
    }
    return body.result;
  }

  /** Never throws. If AnkiConnect rejects the origin, asks Anki to show its permission prompt. */
  async function ping() {
    try {
      return { ok: true, version: await invoke('version') };
    } catch (error) {
      if (error.denied) {
        try {
          const r = await invoke('requestPermission', {}, { key: null, timeout: 60000 });
          if (r?.permission === 'granted') return { ok: true, version: r.version };
        } catch { /* reported below */ }
        return { ok: false, denied: true, error: error.message };
      }
      return { ok: false, offline: !!error.offline, error: error.message };
    }
  }

  const decks = () => invoke('deckNames');
  const models = () => invoke('modelNames');
  const modelFields = (name) => invoke('modelFieldNames', { modelName: name });

  async function addMissingFields() {
    const have = await modelFields(MODEL_NAME);
    for (const fieldName of MODEL_FIELDS.filter((f) => !have.includes(f))) {
      await invoke('modelFieldAdd', { modelName: MODEL_NAME, fieldName });
    }
  }

  // Result of the design check: 'current', 'updated', or 'custom' (changed by hand, left alone). Null: not checked yet.
  let designState = null;
  let checking = null;

  async function checkDesign() {
    const quick = { timeout: Math.min(timeoutMs, 3000) };
    const templates = await invoke('modelTemplates', { modelName: MODEL_NAME }, quick);
    const { css } = await invoke('modelStyling', { modelName: MODEL_NAME }, quick);
    const own = Object.keys(templates).length === 1 ? templates.Sentence : null;
    if (!own) return 'custom';
    const sidesMatch = (d) => same(own.Front, d.front) && same(own.Back, d.back);
    const sidesCurrent = sidesMatch({ front: FRONT, back: BACK });
    const cssCurrent = same(css, CSS);
    if (sidesCurrent && cssCurrent) return 'current';
    // The two sides and the styling need each other, so both must be ours. They are matched separately, so an
    // update that stopped halfway is finished the next time.
    if (!(sidesCurrent || previousDesigns.some(sidesMatch))) return 'custom';
    if (!(cssCurrent || previousDesigns.some((d) => same(css, d.css)))) return 'custom';
    await addMissingFields(); // the new sides may use them
    if (!cssCurrent) await invoke('updateModelStyling', { model: { name: MODEL_NAME, css: CSS } }, quick);
    if (!sidesCurrent) {
      await invoke('updateModelTemplates', { model: { name: MODEL_NAME, templates: { Sentence: { Front: FRONT, Back: BACK } } } }, quick);
    }
    return 'updated';
  }

  /** Bring the design in Anki up to date unless it was changed by hand. Never throws; after a failure the next call tries again. */
  async function updateDesign() {
    if (designState) return;
    checking ??= checkDesign().then((state) => { designState = state; }, () => {}).finally(() => { checking = null; });
    await checking;
  }

  /** The same without making a card. Never creates the note type, never throws. */
  async function refreshDesign() {
    if (designState) return;
    try {
      if ((await models()).includes(MODEL_NAME)) await updateDesign();
    } catch { /* Anki closed: next time */ }
  }

  /** Create the note type, or add fields it is missing and update its design. */
  async function ensureModel() {
    if (!(await models()).includes(MODEL_NAME)) {
      await invoke('createModel', MODEL);
      designState = 'current';
    } else {
      await addMissingFields();
      await updateDesign();
    }
    return MODEL_NAME;
  }

  /**
   * Add the note for a card, once. A note already tagged with this card's id is returned instead,
   * so repeating after a lost reply or a restart creates no double.
   * @param {object} draft CardDraft with `id`
   * @param {object} settings the extension settings (uses settings.anki)
   */
  async function addNote(draft, settings = {}) {
    const config = settings.anki ?? settings;
    const card = draft.id ? draft : { ...draft, id: crypto.randomUUID() };
    const tag = cardTag(card.id);
    const found = await invoke('findNotes', { query: `tag:${tag}` });
    if (found.length) return found[0];
    const deckName = config.deck || DEFAULT_DECK;
    if (!(await decks()).includes(deckName)) await invoke('createDeck', { deck: deckName });
    const modelName = config.model || MODEL_NAME;
    if (modelName === MODEL_NAME) await ensureModel();
    const fieldNames = await modelFields(modelName);
    const media = {};
    for (const file of mediaFiles(card)) {
      media[file.kind] = await invoke('storeMediaFile', { filename: file.filename, data: file.data, deleteExisting: true }) ?? file.filename;
    }
    const tags = [...new Set([...(config.tags ?? ['hotaru']), tag, ...(card.guessed ? [GUESSED_TAG] : []),
      ...(card.missing?.audio ? ['hotaru-no-sound'] : []), ...(card.missing?.image ? ['hotaru-no-picture'] : [])])]
      .map((t) => String(t).trim().replace(/\s+/g, '_')).filter(Boolean);
    const noteId = await invoke('addNote', { note: {
      deckName, modelName, tags,
      fields: buildFields(card, config.fieldMap, fieldNames, media),
      // Anki compares only the first field, so one sentence with two target words would be refused.
      options: { allowDuplicate: true },
    } });
    if (!noteId) throw new AnkiError('Anki did not create the note.');
    return noteId;
  }

  const updateNote = (id, fields) => invoke('updateNoteFields', { note: { id, fields } });

  /** Rewrite the definition fields after a guess was confirmed or changed. False if the note is gone. */
  async function updateDefinition(noteId, card, settings = {}) {
    const [info] = await invoke('notesInfo', { notes: [noteId] });
    if (!info?.fields) return false;
    const names = Object.keys(info.fields);
    const config = settings.anki ?? settings;
    let map = Object.entries(config.fieldMap ?? {}).filter(([f, s]) => s && names.includes(f));
    if (!map.length) map = Object.entries(suggestFieldMap(names));
    const values = buildValues(card);
    // Only fields made of definition text alone are rewritten: media is no longer at hand.
    const fields = Object.fromEntries(map
      .filter(([, v]) => sourcesIn(v).length && sourcesIn(v).every((s) => s === 'definition' || s === 'definitionId'))
      .map(([f, v]) => [f, fill(v, values)]));
    // A field that mixes the definition with other parts (the back of a Basic card) is made again only while it still
    // says the definition is a guess, using the sound and picture already on the note.
    const stale = card.guessed ? [] : map.filter(([f, v]) => !(f in fields) && holds(v, 'definition') && info.fields[f].value?.includes(GUESSED_LINE));
    if (stale.length) {
      const all = buildValues(card, (await openNote(noteId, card, settings))?.media);
      for (const [f, v] of stale) fields[f] = fill(v, all);
    }
    if (Object.keys(fields).length) await updateNote(noteId, fields);
    if (!card.guessed) await invoke('removeTags', { notes: [noteId], tags: `${GUESSED_TAG} ${OLD_GUESSED_TAG}` });
    return true;
  }

  /**
   * Put the card's extra definitions at the end of the definition field, as it is in Anki now, so
   * changes made by hand stay. One that is already there is not added again.
   * @returns {Promise<{gone?:boolean, noField?:boolean}>}
   */
  async function appendDefinitions(noteId, card, settings = {}) {
    const [info] = await invoke('notesInfo', { notes: [noteId] });
    if (!info?.fields) return { gone: true };
    const names = Object.keys(info.fields);
    const config = settings.anki ?? settings;
    let map = Object.entries(config.fieldMap ?? {}).filter(([f, s]) => s && names.includes(f));
    if (!map.length) map = Object.entries(suggestFieldMap(names));
    const targets = map.filter(([, v]) => sourcesIn(v).some((s) => s === 'definition' || s === 'back')).map(([f]) => f);
    if (!targets.length) return { noField: true };
    const fields = {};
    for (const f of targets) {
      const now = info.fields[f].value ?? '';
      const added = (card.extras ?? []).filter((s) => !now.includes(extraMark(s))).map(extraHtml).join('');
      if (added) fields[f] = now + added;
    }
    if (Object.keys(fields).length) await updateNote(noteId, fields);
    return {};
  }

  /** A note's fields as they are now, how they are filled, and the names of our own files on it. Null if the note is gone. */
  async function openNote(noteId, card, settings = {}) {
    const [info] = await invoke('notesInfo', { notes: [noteId] });
    if (!info?.fields) return null;
    const names = Object.keys(info.fields);
    let map = chosenMap((settings.anki ?? settings).fieldMap, names);
    if (!map.length) map = Object.entries(suggestFieldMap(names)).filter(([, s]) => s);
    const all = names.map((f) => info.fields[f].value ?? '').join('\n');
    const file = (slot) => new RegExp(`miner-${safeId(card.id)}-${slot}\\.[a-z0-9]{1,5}`, 'i').exec(all)?.[0];
    return { fields: info.fields, map, media: { sentenceAudio: file('sentence'), wordAudio: file('word'), picture: file('picture') } };
  }
  /** Is this part of the card in a field with this mapping? */
  const holds = (value, part) => sourcesIn(value).some((s) => s === part || (s === 'back' && ['word', 'reading', 'definition'].includes(part)));

  /**
   * The parts of a card as HTML, for the edit form: from its note as it is now, or from our own copy when there
   * is no `noteId`. A part the note type has no field for is null.
   * @returns {Promise<{html:Object<string,string|null>, picture?:object|null, sound?:boolean}|null>} null if the note is gone
   */
  async function readCard(card, settings = {}, noteId = null) {
    const values = buildValues(card);
    if (!noteId) {
      const chosen = Object.values((settings.anki ?? settings).fieldMap ?? {}).filter(Boolean);
      return { html: Object.fromEntries(EDITABLE.map((part) => [part, !chosen.length || chosen.some((v) => holds(v, part)) ? values[part] : null])) };
    }
    const note = await openNote(noteId, card, settings);
    if (!note) return null;
    const html = Object.fromEntries(EDITABLE.map((part) => {
      const own = note.map.find(([, v]) => v === part || v === `{${part}}`);
      return [part, own ? note.fields[own[0]].value ?? '' : note.map.some(([, v]) => holds(v, part)) ? values[part] : null];
    }));
    const { picture, sentenceAudio } = note.media;
    const base64 = picture ? await invoke('retrieveMediaFile', { filename: picture }).catch(() => null) : null;
    const type = picture?.split('.').at(-1).toLowerCase();
    return { html, sound: Boolean(sentenceAudio), picture: base64 ? { base64, mime: `image/${type === 'jpg' ? 'jpeg' : type}` } : null };
  }

  /**
   * Write the parts that were changed by hand, and no others. A field that mixes several parts is made again
   * from the card. AnkiConnect can't always change a note that is open in Anki's card browser, and doesn't
   * say so, so this looks again.
   * @returns {Promise<{gone?:boolean}>}
   */
  async function updateEdited(noteId, card, parts, settings = {}) {
    const note = await openNote(noteId, card, settings);
    if (!note) return { gone: true };
    const values = buildValues(card, note.media);
    if (parts.includes('reading') || (!card.reading && parts.includes('word'))) parts = [...parts, 'pitch']; // drawn over the reading
    const fields = Object.fromEntries(note.map.filter(([, v]) => parts.some((p) => holds(v, p))).map(([f, v]) => [f, fill(v, values)]));
    const wanted = Object.keys(fields).filter((f) => fields[f] !== note.fields[f].value);
    if (!wanted.length) return {};
    await updateNote(noteId, Object.fromEntries(wanted.map((f) => [f, fields[f]])));
    const [after] = await invoke('notesInfo', { notes: [noteId] });
    if (after?.fields && wanted.every((f) => after.fields[f].value === note.fields[f].value)) {
      throw new AnkiError('Anki did not save the change. Close the card in Anki\'s browser; it is tried again every minute.', { retry: true });
    }
    return {};
  }

  const showNote = (noteId) => invoke('guiBrowse', { query: `nid:${Number(noteId)}` });

  /** Put the word's recording on a note that exists. A field that has something in it is left alone. */
  async function addWordAudio(noteId, card, clip, settings = {}) {
    const [info] = await invoke('notesInfo', { notes: [noteId] });
    if (!info?.fields) return false;
    const names = Object.keys(info.fields);
    const config = settings.anki ?? settings;
    let map = Object.entries(config.fieldMap ?? {}).filter(([f, s]) => s && names.includes(f));
    if (!map.length) map = Object.entries(suggestFieldMap(names));
    const targets = map.filter(([f, v]) => v === 'wordAudio' && !info.fields[f].value).map(([f]) => f);
    const [file] = mediaFiles({ id: card.id, wordAudio: clip });
    if (!targets.length || !file) return false;
    const name = await invoke('storeMediaFile', { filename: file.filename, data: file.data, deleteExisting: true }) ?? file.filename;
    await updateNote(noteId, Object.fromEntries(targets.map((f) => [f, `[sound:${name}]`])));
    return true;
  }

  /** Which of these notes are in the collection that is open now. One request. @returns {Promise<Set<number>>} */
  async function existing(noteIds) {
    const notes = await invoke('notesInfo', { notes: noteIds });
    return new Set(noteIds.filter((_, i) => notes[i]?.noteId));
  }

  /** @returns {Promise<Object<number,{exists:boolean, interval:number}>>} longest interval in days per note */
  async function cardIntervals(noteIds) {
    const out = {};
    for (let i = 0; i < noteIds.length; i += 200) {
      const ids = noteIds.slice(i, i + 200);
      const notes = await invoke('notesInfo', { notes: ids });
      const owner = new Map();
      ids.forEach((id, j) => {
        out[id] = { exists: !!notes[j]?.noteId, interval: 0 };
        for (const c of notes[j]?.cards ?? []) owner.set(c, id);
      });
      if (!owner.size) continue;
      for (const c of await invoke('cardsInfo', { cards: [...owner.keys()] })) {
        const id = owner.get(c.cardId);
        // Negative intervals are seconds (still learning).
        if (id !== undefined) out[id].interval = Math.max(out[id].interval, c.interval ?? 0);
      }
    }
    return out;
  }

  /** Search for every note of a note type with the fields of linked-card.js, or null if there is none. */
  async function linkedQuery() {
    const names = (await invoke('modelNames')).filter((n) => n !== MODEL_NAME);
    const used = [];
    for (const name of names) {
      const fields = await invoke('modelFieldNames', { modelName: name });
      if (LINKED_FIELDS.every((f) => fields.includes(f))) used.push(`"note:${name.replace(/["\\]/g, '\\$&')}"`);
    }
    return used.length ? `(${used.join(' or ')})` : null;
  }

  /** Notes made by another app, with only the fields we read. Never writes. */
  async function linkedNotes() {
    const query = await linkedQuery();
    const ids = query ? await invoke('findNotes', { query }, { timeout: 30000 }) : [];
    const out = [];
    for (let i = 0; i < ids.length; i += 500) {
      for (const n of await invoke('notesInfo', { notes: ids.slice(i, i + 500) }, { timeout: 30000 })) {
        if (n?.noteId) out.push({ noteId: n.noteId, fields: Object.fromEntries(LINKED_FIELDS.map((f) => [f, n.fields[f]?.value ?? ''])) });
      }
    }
    return out;
  }

  /**
   * Like cardIntervals for thousands of linked notes: two searches instead of reading every card, so
   * `interval` is only 0 or `days`.
   */
  async function linkedIntervals(noteIds, days) {
    const query = await linkedQuery();
    const [all, mature] = query ? await Promise.all([query, `${query} prop:ivl>=${days}`]
      .map(async (q) => new Set(await invoke('findNotes', { query: q }, { timeout: 30000 })))) : [new Set(), new Set()];
    return Object.fromEntries(noteIds.map((id) => [id, { exists: all.has(id), interval: mature.has(id) ? days : 0 }]));
  }

  return { linkedNotes, linkedIntervals, invoke, ping, decks, models, modelFields, ensureModel, refreshDesign, get designState() { return designState; }, addNote, updateNote, updateDefinition, appendDefinitions, readCard, updateEdited, addWordAudio, showNote, existing, cardIntervals };
}

export const defaultClient = createAnkiClient();
export const { ping, decks, models, modelFields, ensureModel, addNote, updateNote, cardIntervals } = defaultClient;
