import { parseWordKey } from '../core/word-key.js';
/**
 * Service worker: the one place where the modules meet. Checks who is asking, passes the request to
 * the module that owns it, and tells open tabs when a word changed.
 */
import * as dictionary from './dictionary-service.js';
import { listImported, listImportedFrequency, removeImported } from './imported-store.js';
import * as frequency from './frequency-service.js';
import { createWordStore } from './word-store.js';
import { createAnkiClient, nameDictionaries, suggestFieldMap, FIELD_SOURCES, MODEL_NAME, DEFAULT_DECK } from './anki.js';
import { createCardService, NONE_FOUND } from './card-service.js';
import { createWordAudio } from './word-audio.js';
import { createLevelTest } from './level-test.js';
import { createWordImport } from './word-import.js';
import { registerCapture } from '../capture/background.js';
import { exportFiles } from '../core/export.js';
import { isImported } from '../core/dictionary.js';
import { DEFAULT_LIST, isAddedList } from '../core/frequency.js';
import { withDefaults, renameDefaults, applyPatch, siteOf } from '../ui/shared/settings.js';
import { checkSender, checkPayload } from '../ui/shared/messages.js';

const SELF = { id: chrome.runtime.id, base: chrome.runtime.getURL('') };
const RETRY = 'send-waiting-cards';
const SYNC = 'read-anki';
const BACKUP = 'backup';

// ---------------------------------------------------------------- settings

let settings = null;
async function getSettings() {
  settings ??= chrome.storage.local.get(['settings', 'renamed']).then(async ({ settings: s, renamed }) => {
    if (renamed) return withDefaults(s);
    const next = renameDefaults(s);
    await chrome.storage.local.set({ ...(next && { settings: next }), renamed: true });
    return withDefaults(next);
  });
  return settings;
}
let saving = Promise.resolve();
function saveSettings(patch) {
  const run = saving.then(async () => {
    const next = applyPatch(await getSettings(), patch);
    await chrome.storage.local.set({ settings: next });
    settings = Promise.resolve(next);
    return next;
  });
  saving = run.catch(() => {});
  return run;
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'local' || !changes.settings) return;
  const next = withDefaults(changes.settings.newValue);
  settings = Promise.resolve(next);
  configure(next);
});

function dictionaryOrder(s) {
  // The tracked dictionary always answers first.
  return [s.masterDictionary, ...s.dictionaryOrder.filter((d) => d !== s.masterDictionary)];
}
async function applyDictionaryOptions(s) {
  const added = await listImported().catch((error) => { console.warn('Added dictionaries are unavailable', error); return []; });
  nameDictionaries(added);
  const imported = added.map((d) => d.id);
  // The counted dictionary can't be off, or no word would have definitions to count.
  const enabled = Object.fromEntries([...s.dictionaryOrder, ...imported].map((d) => [d, d === s.masterDictionary || !s.dictionariesOff.includes(d)]));
  await dictionary.setDictionaryOptions({ order: dictionaryOrder(s), enabled, imported });
}

// ---------------------------------------------------------------- modules

const anki = createAnkiClient();
/** The setting "Word recordings from JapanesePod101": off means no word is sent there. */
const recordingsOn = async () => (await getSettings()).audio.wordRecordings !== false;
const wordAudio = createWordAudio({ allowed: recordingsOn });
const levelTest = createLevelTest({ frequency, getStore: () => store });
const wordImport = createWordImport({ anki, frequency, dictionary, getStore: () => store });
let store = null;
let cards = null;
let master = '';
/** The word store counts against one dictionary, so a new choice needs a new one. */
function build(masterDictionary) {
  if (master === masterDictionary) return;
  const again = Boolean(master);
  master = masterDictionary;
  store = createWordStore({
    masterDictionary,
    getSenses: ({ term, reading }) => dictionary.sensesForWord(term, reading, masterDictionary),
    isLookupCountEnabled: async () => (await getSettings()).lookupCount.enabled,
  });
  cards = createCardService({ store, anki, getSettings, onWordsChanged: (keys) => { announce(keys.length > 1000 ? null : keys); } });
  if (!again) return;
  const mine = store;
  mine.exportAll().then((all) => mine.refreshSenses(all.words.map((w) => w.wordKey))).then(() => announce(null)).catch(() => {});
}
let configured = Promise.resolve();
function configure(s) {
  const run = configured.then(async () => { await applyDictionaryOptions(s); build(s.masterDictionary); });
  configured = run.catch(() => {});
  return run;
}
const ready = getSettings().then(configure);

const hasKanji = (term) => /[\u3400-\u9fff\uf900-\ufaff々]/.test(term);
const LEARNT = new Set(['tracking', 'covered', 'known']);
const termOf = (key) => parseWordKey(key).term;

/** All readings of the spellings in these keys. Kana spellings are left out: too many are unrelated words. */
async function siblings(keys) {
  const terms = [...new Set(keys.map(termOf).filter(hasKanji))];
  return terms.length ? dictionary.readingsOf(terms) : new Map();
}

/** States, with `related` on a new word whose kanji you already know with another reading. It is coloured as tracking. */
async function statesFor(keys) {
  const states = await store.getStates(keys);
  const fresh = keys.filter((k) => states[k].status === 'new');
  const readings = await siblings(fresh);
  const others = [...new Set([...readings.values()].flat())];
  if (!others.length) return states;
  const theirs = await store.getStates(others);
  for (const key of fresh) {
    if (readings.get(termOf(key))?.some((k) => k !== key && LEARNT.has(theirs[k].status))) states[key] = { ...states[key], related: true };
  }
  return states;
}

/** Tell every open tab and our own pages. `states` saves them asking again. */
async function announce(wordKeys, known) {
  let message = { type: 'words.changed', all: true };
  if (wordKeys) {
    // The other readings of a changed word may change colour with it.
    const all = [...new Set([...wordKeys, ...[...(await siblings(wordKeys)).values()].flat()])];
    message = { type: 'words.changed', wordKeys: all, states: { ...await statesFor(all), ...known } };
  }
  chrome.runtime.sendMessage(message).catch(() => {});
  for (const tab of await chrome.tabs.query({})) {
    if (tab.id !== undefined) chrome.tabs.sendMessage(tab.id, message).catch(() => {});
  }
}

const changed = async (state) => {
  announce([state.wordKey], { [state.wordKey]: state });
  return state;
};

// ---------------------------------------------------------------- requests

/** type -> (message, sender) => result */
const handlers = {
  'app.ping': async () => true,
  /** Page zoom of the asking tab, 1.75 at 175%. A page can't tell it apart from a sharp screen. */
  'app.zoom': (_, sender) => (sender.tab ? chrome.tabs.getZoom(sender.tab.id) : 1),

  async 'dict.lookup'({ text }) {
    const s = await getSettings();
    const matches = await dictionary.lookup(text);
    const own = {};
    const keys = new Set();
    for (const m of matches) {
      const key = keyOf(m);
      keys.add(key);
      (own[key] ??= []).push(...m.entries.filter((e) => e.dict === s.masterDictionary).flatMap((e) => e.senses));
    }
    const [states, ranks] = await Promise.all([store.getStates([...keys], { senses: own }), frequency.ranksOf([...keys])]);
    return matches.map((m) => ({ ...m, ranks: ranks[keyOf(m)], entries: m.entries.map((e) => ({ ...e, state: states[keyOf(m)] })) }));
  },
  /** `ranks`: id of a frequency list, to get each word's rank in it as well. */
  async 'dict.tokenize'({ texts, ranks, compact, later }) {
    let tokens = await dictionary.tokenize(texts, { later: Boolean(later) });
    const keys = [...new Set(tokens.flat().map((t) => t.wordKey).filter(Boolean))];
    // compact: only words, and of each state only what colouring needs, for long pages.
    if (compact) tokens = tokens.map((list) => list.filter((t) => t.wordKey).map(({ start, end, term, wordKey }) => ({ start, end, term, wordKey, isWord: true })));
    const brief = (all) => {
      const out = {};
      for (const k of keys) {
        const s = all[k];
        const o = out[k] = { status: s.status };
        if (Object.keys(s.senses).length) o.senses = s.senses;
        if (s.related) o.related = true;
      }
      return out;
    };
    if (!ranks) { const states = await statesFor(keys); return { tokens, states: compact ? brief(states) : states }; }
    const [states, inList] = await Promise.all([statesFor(keys), frequency.ranksIn(keys, ranks)]);
    return { tokens, states: compact ? brief(states) : states, ranks: inList };
  },
  /** Pages ask for the names as soon as the settings change, so this waits until the change is in force here too. */
  async 'dict.list'() {
    await saving;
    await configured;
    return dictionary.listDictionaries();
  },
  /** The settings page has stored a dictionary (new, or a newer version of one that was there). */
  async 'dict.added'({ id }) {
    const { dictionaryOrder: order } = await getSettings();
    dictionary.reset();
    await configure(await saveSettings({ dictionaryOrder: [...new Set([...order, id])] }));
    return dictionary.listDictionaries();
  },
  async 'dict.remove'({ id }) {
    if (!isImported(id)) throw new Error('Only dictionaries you added can be removed.');
    await removeImported(id);
    const s = await getSettings();
    const rest = (list) => list.filter((d) => d !== id);
    dictionary.reset();
    await configure(await saveSettings({ dictionaryOrder: rest(s.dictionaryOrder), dictionariesOff: rest(s.dictionariesOff) }));
    return dictionary.listDictionaries();
  },

  /** The settings page has stored a frequency list. It is shown in the popup from now on. */
  async 'freq.added'({ id }) {
    if (!isAddedList(id)) throw new Error('That is not a list you added.');
    const found = (await listImportedFrequency()).find((l) => l.id === id);
    if (!found) throw new Error('The list was not saved. Try adding it again.');
    frequency.reloadAdded();
    const s = await getSettings();
    const added = [...s.frequency.added.filter((l) => l.id !== id), { id, label: found.title }];
    return saveSettings({ frequency: { added, shown: [...new Set([...s.frequency.shown, id])] } });
  },
  async 'freq.remove'({ id }) {
    if (!isAddedList(id)) throw new Error('Only lists you added can be removed.');
    await removeImported(id);
    frequency.reloadAdded();
    const s = await getSettings();
    return saveSettings({
      frequency: { added: s.frequency.added.filter((l) => l.id !== id), shown: s.frequency.shown.filter((l) => l !== id) },
      ...(s.colors.rangeList === id && { colors: { rangeList: DEFAULT_LIST } }),
    });
  },

  'word.getStates': ({ wordKeys }) => statesFor(wordKeys),
  'word.setSense': async ({ wordKey, sense, status }) => changed(await store.setSense(wordKey, sense, status)),
  'word.setAll': async ({ wordKey, status, onlyNew }) => changed(await store.setAllSenses(wordKey, status, { onlyNew: Boolean(onlyNew) })),
  'word.setFlags': async ({ wordKey, pinned, ignored, checkSkipped }) => changed(await store.setWordFlags(wordKey, { pinned, ignored, checkSkipped })),
  /** Many words at once; see assumeWords in word-store.js. */
  async 'word.assume'({ wordKeys, as, source, label }) {
    const { wordKeys: keys, ...result } = await store.assumeWords(wordKeys, { as, source, label, evenReset: source === 'page' || source === 'video' });
    if (keys.length) announce(keys.length > 1000 ? null : keys);
    return result;
  },
  'word.assumedBatches': () => store.assumedBatches(),
  async 'word.undoAssumed'({ batch }) {
    const { wordKeys: keys, ...result } = await store.undoAssumed(batch);
    if (keys.length) announce(keys.length > 1000 ? null : keys);
    return result;
  },
  'level.start': () => levelTest.start(),
  'level.preview': (m) => levelTest.preview(m),
  'level.apply': async (m) => { const { wordKeys, ...result } = await levelTest.apply(m); announce(null); return result; },
  'import.ankiDecks': () => wordImport.ankiDecks(),
  'import.readAnki': (m) => wordImport.readAnki(m),
  'import.match': (m) => wordImport.match(m),
  'word.audio': ({ term, reading }) => wordAudio.get({ term, reading }),
  'word.recordLookup': ({ wordKey }) => store.recordLookup(wordKey),
  /** Words looked up most, for the settings page. */
  async 'word.topLookups'({ limit = 20 }) {
    const { lookups } = await store.exportAll();
    return { words: lookups.length, total: lookups.reduce((n, l) => n + l.total, 0),
      top: lookups.filter((l) => l.total).sort((a, b) => b.total - a.total || b.last - a.last).slice(0, Math.min(200, limit)).map(({ term, reading, total, last }) => ({ term, reading, total, last })) };
  },
  async 'word.resetLookups'() {
    const result = await store.resetLookups();
    announce(null);
    return result;
  },

  async 'card.create'({ draft }) {
    // The line cut from the video already says the word. A recording of it is only for cards with no line sound.
    const lineHeard = !!draft.audio?.base64;
    const recordings = !lineHeard && await recordingsOn();
    const heard = lineHeard ? undefined : draft.wordAudio ?? (recordings ? wordAudio.ready(draft) : undefined);
    const result = await cards.createCard({ ...draft, wordAudio: heard });
    // The card doesn't wait for the recording of its word; that is added when it arrives.
    if (result.ok && recordings && heard === undefined) {
      const service = cards;
      wordAudio.get(draft).then((clip) => clip && service.addWordAudio(result.cardId, clip)).catch(() => {});
    }
    if (result.queued) await chrome.alarms.create(RETRY, { periodInMinutes: 1 });
    badge();
    return result;
  },
  async 'card.addDefinition'({ wordKey, cardId, sense }) {
    const result = await cards.addDefinition({ wordKey, cardId, sense });
    if (result.queued) await chrome.alarms.create(RETRY, { periodInMinutes: 1 });
    badge();
    return result;
  },
  'card.forEdit': ({ cardId, draft }) => cards.forEdit({ cardId, draft }),
  async 'card.edit'({ cardId, edit }) {
    const result = await cards.editCard({ cardId, edit });
    if (result.queued) await chrome.alarms.create(RETRY, { periodInMinutes: 1 });
    badge();
    return result;
  },
  'card.own': ({ wordKey }) => store.ownCards(wordKey),
  'card.open': ({ cardId }) => cards.openCard(cardId),
  async 'card.confirmGuess'({ cardId, wordKey, senseId }) {
    const id = cardId ?? (await store.getState(wordKey)).senses[senseId]?.cardId;
    if (!id) throw new Error('The card for this guess was not found.');
    return changed(await cards.confirmGuess(id, senseId));
  },
  'card.queue': () => cards.queue(),
  'card.retry': () => sendWaiting(),
  async 'card.discard'({ cardId }) {
    const result = await cards.discard(cardId);
    badge();
    return result;
  },
  async 'card.sendTest'() {
    const s = await getSettings();
    return { noteId: await anki.addNote(TEST_CARD(), { ...s, anki: { ...s.anki, tags: [...s.anki.tags, 'hotaru-test'] } }) };
  },

  async 'anki.info'({ model }) {
    const about = { sources: FIELD_SOURCES, modelName: MODEL_NAME, deckName: DEFAULT_DECK, decks: [], models: [], fields: [], suggested: {} };
    const hello = await anki.ping();
    if (!hello.ok) return { ...about, connected: false, denied: Boolean(hello.denied), error: hello.error };
    about.notice = (await chrome.storage.local.get('ankiNotice')).ankiNotice ?? '';
    const [decks, models] = await Promise.all([anki.decks(), anki.models()]);
    const wanted = model || (await getSettings()).anki.model;
    const fields = models.includes(wanted) ? await anki.modelFields(wanted) : [];
    return { ...about, connected: true, version: hello.version, decks: decks.sort(), models: models.sort(), fields, suggested: suggestFieldMap(fields) };
  },
  async 'anki.createModel'() {
    const model = await anki.ensureModel();
    await saveSettings({ anki: { model, fieldMap: {} } });
    return { model };
  },
  async 'anki.suggest'({ model }) {
    return suggestFieldMap(await anki.modelFields(model));
  },
  async 'anki.sync'({ applyDeletions } = {}) {
    const result = await cards.syncFromAnki({ applyDeletions });
    // With Anki closed nothing was looked at, so the last warning stays.
    if (!result.error) await chrome.storage.local.set({ ankiMissing: result.needsConfirm, ankiNotice: result.noneFound ? NONE_FOUND : '' });
    return { ...result, wordKeys: undefined, changed: result.wordKeys.length, ...(result.noneFound && { notice: NONE_FOUND }) };
  },

  'settings.get': () => getSettings(),
  'settings.set': ({ patch }) => saveSettings(patch),
  'app.setVideo': ({ patch }) => saveSettings(patch),

  async 'data.importWordSheet'({ rows }) {
    if (!Array.isArray(rows)) throw new Error('No words found in that file.');
    const counts = await store.importWordSheet(rows);
    announce(null);
    return counts;
  },
  async 'data.export'({ format }) {
    const s = await getSettings();
    const data = await store.exportAll();
    if (format === 'json') data.settings = s;
    const master = (await dictionary.listDictionaries()).find((d) => d.id === s.masterDictionary);
    const ranks = format === 'json' ? {} : await frequency.ranksIn([...data.words, ...data.lookups].map((w) => w.wordKey), s.colors.rangeList);
    return exportFiles(data, format, { frequencyRank: (key) => ranks[key], master: s.masterDictionary, dictionaryVersion: [master?.title, master?.revision].filter(Boolean).join(' ') });
  },
  async 'data.restore'({ json, mode }) {
    const data = typeof json === 'string' ? JSON.parse(json) : json;
    const counts = await store.restoreAll(data, { mode: mode === 'replace' ? 'replace' : 'merge' });
    if (data.settings) await saveSettings(data.settings);
    // A spreadsheet leaves out the definitions of its words.
    if (Array.isArray(data.refresh)) await store.refreshSenses(data.refresh);
    announce(null);
    badge();
    return counts;
  },
  async 'anki.connectCards'() {
    return cards.connectCards({ countAll: (await getSettings()).anki.countAllListed });
  },
  'data.backupNow': () => backup(),

  'app.openSettings': ({ page }) => openSettings(page),
  /** State of one tab, for the toolbar panel. */
  async 'app.status'({ tabId }) {
    const tab = tabId ? await chrome.tabs.get(tabId) : (await chrome.tabs.query({ active: true, lastFocusedWindow: true }))[0];
    const page = tab ? await chrome.tabs.sendMessage(tab.id, { type: 'page.status' }, { frameId: 0 }).catch(() => null) : null;
    return { tabId: tab?.id, site: siteOf(tab?.url ?? ''), page, queue: await cards.queue(), settings: await getSettings() };
  },
  /** Opening the panel counts as clicking the icon, which is what lets Chrome record the tab. */
  async 'app.clickIcon'({ tabId }) {
    return capture.onActionClicked(await chrome.tabs.get(tabId));
  },
};

const keyOf = (m) => `ja:${m.term}:${hiragana(m.reading || m.term)}`;
const hiragana = (s) => s.replace(/[\u30a1-\u30f6]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0x60));

const capture = registerCapture({
  onMessage(type, handler) { handlers[type] = handler; },
});

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (!message || typeof message.type !== 'string' || message.target) return false; // `target`: meant for the offscreen page
  if (message.type === 'words.changed') return false;
  const allowed = checkSender(sender, message.type, SELF);
  const handler = allowed.ok && Object.hasOwn(handlers, message.type) ? handlers[message.type] : null;
  if (!handler) {
    reply({ ok: false, error: allowed.error ?? `Nothing handles ${message.type}.` });
    return false;
  }
  (async () => {
    try {
      checkPayload(message.type, message);
      await ready;
      reply({ ok: true, result: await handler(message, sender) });
    } catch (e) {
      reply({ ok: false, error: String(e?.message ?? e) });
    }
  })();
  return true;
});

const TEST_CARD = () => ({
  id: `test-${Date.now()}`, term: '試す', reading: 'ためす', accents: [{ pattern: 2, kana: 'ためす' }], wordKey: 'ja:試す:ためす', sentence: 'カードが届くか試してみよう。', sentenceStart: 7, sentenceEnd: 10,
  sentenceFurigana: 'カードが 届[とど]くか 試[ため]してみよう。', senses: [{ id: 'test:0:0', pos: ['v5s', 'vt'], gloss: ['to try', 'to test'], notes: [] }], dict: 'jitendex',
  notes: 'Test card from the extension. You can delete it.', source: { title: 'Test card', url: '', site: '' },
});

chrome.tabs.onZoomChange.addListener(({ tabId, newZoomFactor }) => {
  chrome.tabs.sendMessage(tabId, { type: 'page.zoom', zoom: newZoomFactor }).catch(() => {});
});

// ---------------------------------------------------------------- toolbar, keys, alarms

/** Waiting cards are shown on the toolbar icon. */
async function badge() {
  const n = (await cards.queue()).length;
  await chrome.action.setBadgeBackgroundColor({ color: '#a23a63' });
  await chrome.action.setBadgeText({ text: n ? String(n) : '' });
}

function openSettings(page) {
  const hash = /^[a-z-]{1,30}$/.test(page ?? '') ? `#${page}` : '';
  return chrome.tabs.create({ url: chrome.runtime.getURL(`src/ui/settings.html${hash}`) }).then(() => true);
}

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command === 'toggle-colors') {
    const s = await getSettings();
    await saveSettings({ colors: { enabled: !s.colors.enabled } });
    return;
  }
  if (!tab?.id) return;
  await capture.onActionClicked(tab); // a shortcut allows recording just as a click does
  chrome.tabs.sendMessage(tab.id, { type: 'video.command', command }).catch(() => {});
});

/** `auto`: not asked for by the user, so cards Anki keeps refusing are left alone. */
async function sendWaiting({ auto = false } = {}) {
  const result = await cards.flushQueue({ auto });
  if (!await cards.retryable()) chrome.alarms.clear(RETRY);
  badge();
  return result;
}

/** The worker may have stopped between saving a card and setting its timer, so every start looks. */
async function checkQueue() {
  if ((await cards.queue()).length) {
    // Setting an alarm again would push it back each time the worker wakes.
    if (await cards.retryable() && !await chrome.alarms.get(RETRY)) await chrome.alarms.create(RETRY, { periodInMinutes: 1 });
    await sendWaiting({ auto: true });
  }
  badge();
}

chrome.alarms.onAlarm.addListener(async ({ name }) => {
  await ready;
  if (name === RETRY) await sendWaiting({ auto: true });
  if (name === SYNC) await handlers['anki.sync']();
  if (name === BACKUP) await backupIfDue();
});

async function setUp() {
  await chrome.alarms.create(SYNC, { delayInMinutes: 2, periodInMinutes: 60 });
  await chrome.alarms.create(BACKUP, { delayInMinutes: 5, periodInMinutes: 60 });
}
chrome.runtime.onStartup.addListener(setUp);
chrome.runtime.onInstalled.addListener(async ({ reason }) => {
  await setUp();
  if (reason === 'install') openSettings('welcome');
});

// ---------------------------------------------------------------- automatic backup

async function backupIfDue() {
  const s = await getSettings();
  if (!s.backup.download) return;
  const { backups = [] } = await chrome.storage.local.get('backups');
  if (Date.now() - (backups.at(-1)?.at ?? 0) < s.backup.everyHours * 3600000 - 60000) return;
  await backup();
}

let backingUp = null;
/** Save a full copy and a spreadsheet in Downloads/Hotaru backups. Only runs when asked; a second request joins the first. */
function backup() {
  backingUp ??= saveBackup().then(async (done) => { await noteProblem(null); return done; }, async (error) => {
    await noteProblem({ at: Date.now(), message: error.message, full: Boolean(error.fullSaved) });
    throw error;
  }).finally(() => { backingUp = null; });
  return backingUp;
}
/** Nobody sees a backup made by the timer fail, so the settings page says it until one succeeds. `full`: the full copy is safe. */
const noteProblem = (backupProblem) => chrome.storage.local.set({ backupProblem }).catch(() => {}); // the disk may be full

async function saveBackup() {
  if (!chrome.downloads) throw new Error('The backup was not saved: Chrome does not let Hotaru save files. Switch Automatic backup off and on again to allow it.');
  const { files: [file] } = await handlers['data.export']({ format: 'json' });
  const packed = await new Response(new Blob([Uint8Array.from(atob(file.base64), (c) => c.charCodeAt(0))]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
  const bytes = new Uint8Array(packed);
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
  const { backups = [] } = await chrome.storage.local.get('backups');
  const made = { ids: [], at: 0 };
  try {
    made.ids.push(await saveFile('application/gzip', btoa(text), `hotaru-backup-${stamp}.json.gz`));
  } catch (error) { throw new Error(`The backup was not saved: ${error.message}`); }
  made.at = Date.now();
  backups.push(made);
  await chrome.storage.local.set({ backups }); // it counts from here, also if the spreadsheet fails
  let problem = null;
  try {
    const { files: [sheet] } = await handlers['data.export']({ format: 'xlsx' });
    made.ids.push(await saveFile(sheet.mime, sheet.base64, `hotaru-words-${stamp}.xlsx`));
  } catch (error) { problem = error; }
  await chrome.storage.local.set({ backups: await removeOldest(backups, (await getSettings()).backup.keep) });
  if (problem) throw Object.assign(new Error(`The full backup was saved, but the spreadsheet was not: ${problem.message}`), { fullSaved: true });
  return { at: made.at };
}

/** Download a file and wait until it is all there: Chrome gives the id as soon as it starts. */
async function saveFile(mime, base64, name) {
  const id = await chrome.downloads.download({ url: `data:${mime};base64,${base64}`, filename: `Hotaru backups/${name}`, conflictAction: 'uniquify', saveAs: false });
  for (const end = Date.now() + 120000; Date.now() < end;) {
    const [item] = await chrome.downloads.search({ id });
    if (item?.state === 'complete') return id;
    if (item?.state !== 'in_progress') throw new Error(`Chrome stopped the download${item?.error ? ` (${item.error})` : ''}.`);
    await new Promise((r) => setTimeout(r, 100));
  }
  await chrome.downloads.cancel(id).catch(() => {});
  throw new Error('The download did not finish.');
}

/**
 * Keep the newest `keep` full copies and as many spreadsheets, and remove older ones. Only complete files this extension
 * downloaded itself count or are removed. In `ids` the full copy comes first; null is one that is gone.
 */
async function removeOldest(backups, keep) {
  const left = backups.map((b) => ({ at: b.at, ids: [...(b.ids ?? [b.id])] }));
  for (const kind of [0, 1]) {
    let kept = 0;
    for (const b of [...left].reverse()) {
      const id = b.ids[kind];
      if (id === undefined || id === null) continue;
      const [item] = await chrome.downloads.search({ id });
      const there = item?.byExtensionId === SELF.id && item.state === 'complete' && item.exists;
      if (there && ++kept <= keep) continue;
      if (there) await chrome.downloads.removeFile(id).catch(() => {});
      b.ids[kind] = null;
    }
  }
  return left.filter((b) => b.ids.some((id) => id !== null && id !== undefined));
}

ready.then(checkQueue).catch((error) => console.warn('Waiting cards could not be checked', error));

// The first hover should be as quick as the rest.
ready.then(() => dictionary.warmUp?.()).catch(() => {});
