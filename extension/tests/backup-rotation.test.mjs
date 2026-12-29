/**
 * The automatic backup, run through the real service worker with a pretend Chrome. An accepted download is only a
 * promise: older copies may go once the new file is complete, not before.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { registerHooks } from 'node:module';

// The worker's own store, but in memory: Node has no IndexedDB.
registerHooks({
  load(url, context, next) {
    const loaded = next(url, context);
    if (!url.endsWith('/background/store-adapter.js')) return loaded;
    const source = String(loaded.source).replace('export function createIdbAdapter', 'function unusedIdbAdapter');
    return { ...loaded, source: `${source}\nexport const createIdbAdapter = () => createMemoryAdapter();` };
  },
});

const ID = 'a'.repeat(32);
const files = new Map(); // download id -> DownloadItem
const outcome = { json: 'complete', xlsx: 'complete' };
let nextId = 1;
let stored = {};
const listeners = {};
const event = (name) => ({ addListener: (fn) => { listeners[name] = fn; }, removeListener() {} });
const kindOf = (name) => (name.endsWith('.xlsx') ? 'xlsx' : 'json');

globalThis.chrome = {
  runtime: { id: ID, getURL: (p) => `chrome-extension://${ID}/${p}`, onMessage: event('message'), onStartup: event('startup'), onInstalled: event('installed'),
    onConnect: event('connect'), sendMessage: async () => {}, getContexts: async () => [], getManifest: () => ({ version: '0' }) },
  storage: {
    local: {
      get: async (keys) => structuredClone(Object.fromEntries([keys].flat().filter((k) => k in stored).map((k) => [k, stored[k]]))),
      set: async (v) => { Object.assign(stored, structuredClone(v)); },
    },
    session: { get: async () => ({}), set: async () => {}, remove: async () => {} }, onChanged: event('storage'),
  },
  tabs: { query: async () => [], sendMessage: async () => {}, onZoomChange: event('zoom'), onRemoved: event('removed'), onUpdated: event('updated'), onActivated: event('activated') },
  action: { setBadgeText: async () => {}, setBadgeBackgroundColor: async () => {}, onClicked: event('clicked') },
  alarms: { create: async () => {}, get: async () => null, clear: async () => {}, onAlarm: event('alarm') },
  commands: { onCommand: event('command') },
  tabCapture: { onStatusChanged: event('capture') },
  offscreen: {},
  downloads: {
    onChanged: event('download'),
    async download({ filename }) {
      const id = nextId++;
      const how = outcome[kindOf(filename)];
      if (how === 'refused') throw new Error('Download refused');
      const item = { id, filename, byExtensionId: ID, state: 'in_progress', exists: false };
      files.set(id, item);
      // Chrome answers with the id first; how it ends is known later.
      if (how !== 'stalled') setTimeout(() => Object.assign(item, how === 'complete' ? { state: 'complete', exists: true } : { state: 'interrupted', error: 'FILE_NO_SPACE' }), 20);
      return id;
    },
    search: async ({ id }) => (files.has(id) ? [structuredClone(files.get(id))] : []),
    removeFile: async (id) => { files.get(id).exists = false; },
    cancel: async (id) => { const f = files.get(id); if (f.state === 'in_progress') Object.assign(f, { state: 'interrupted', error: 'USER_CANCELED' }); },
  },
};
globalThis.fetch = async () => { throw new Error('No network in this test.'); };
const warn = console.warn;
console.warn = () => {}; // dictionaries are not there
await import('../src/background/sw.js');
test.after(() => { console.warn = warn; });

const ask = (type) => new Promise((resolve) => {
  listeners.message({ type }, { id: ID, url: `chrome-extension://${ID}/src/ui/settings.html`, origin: `chrome-extension://${ID}` }, resolve);
});
const KEEP = 3;
const DAY = 86400000;
/** As many complete backups as are kept. */
function atLimit() {
  files.clear();
  nextId = 1;
  Object.assign(outcome, { json: 'complete', xlsx: 'complete' });
  stored = { renamed: true, backups: [] };
  for (let i = KEEP; i > 0; i--) {
    const ids = ['json.gz', 'xlsx'].map((ext) => { const id = nextId++; files.set(id, { id, filename: `old-${i}.${ext}`, byExtensionId: ID, state: 'complete', exists: true }); return id; });
    stored.backups.push({ ids, at: Date.now() - i * DAY });
  }
  listeners.storage({ settings: { newValue: { backup: { keep: KEEP, download: true } } } }, 'local');
}
const onDisk = () => [...files.values()].filter((f) => f.exists).map((f) => f.id);

test('at the limit, a finished backup replaces only the oldest', async () => {
  atLimit();
  const r = await ask('data.backupNow');
  assert.equal(r.ok, true, r.error);
  assert.deepEqual(onDisk(), [3, 4, 5, 6, 7, 8]);
  assert.deepEqual(stored.backups.map((b) => b.ids), [[3, 4], [5, 6], [7, 8]]);
});

test('an accepted download that is interrupted removes nothing, is no success, and is tried again', async () => {
  atLimit();
  outcome.json = 'interrupted';
  const r = await ask('data.backupNow');
  assert.deepEqual(onDisk(), [1, 2, 3, 4, 5, 6], 'all earlier copies are still there');
  assert.equal(r.ok, false);
  assert.match(r.error, /backup was not saved/i);
  assert.equal(stored.backups.length, KEEP);

  outcome.json = 'complete';
  await listeners.alarm({ name: 'backup' }); // still due, so the timer does it
  assert.equal(stored.backups.length, KEEP);
  assert.equal(onDisk().length, KEEP * 2);
  assert.ok(!onDisk().includes(1) && !onDisk().includes(2) && onDisk().includes(3));
});

for (const how of ['interrupted', 'refused']) {
  test(`spreadsheet ${how}: the full backup counts, and no older spreadsheet is lost for it`, async () => {
    atLimit();
    outcome.xlsx = how;
    const r = await ask('data.backupNow');
    assert.equal(r.ok, false);
    assert.match(r.error, /full backup was saved, but the spreadsheet was not/);
    assert.deepEqual(onDisk(), [2, 3, 4, 5, 6, 7], 'the oldest full backup made room, its spreadsheet did not');
    const { at } = stored.backups.at(-1);
    await listeners.alarm({ name: 'backup' });
    assert.equal(stored.backups.at(-1).at, at, 'not due again: the full backup is there');

    outcome.xlsx = 'complete';
    assert.equal((await ask('data.backupNow')).ok, true);
    const names = onDisk().map((id) => kindOf(files.get(id).filename));
    assert.deepEqual([names.filter((k) => k === 'json').length, names.filter((k) => k === 'xlsx').length], [KEEP, KEEP]);
  });
}

test('an earlier download that never finished does not count as one of the kept copies', async () => {
  atLimit();
  Object.assign(files.get(5), { state: 'interrupted', exists: false }); // recorded by an earlier version
  assert.equal((await ask('data.backupNow')).ok, true);
  const full = onDisk().filter((id) => kindOf(files.get(id).filename) === 'json');
  assert.deepEqual(full, [1, 3, 7]);
});

test('two requests at once make one backup', async () => {
  atLimit();
  await Promise.all([ask('data.backupNow'), ask('data.backupNow')]);
  assert.equal(files.size, KEEP * 2 + 2);
});

const byTimer = () => listeners.alarm({ name: 'backup' });

test('a full backup that fails by the timer is recorded until one succeeds', async () => {
  atLimit();
  outcome.json = 'interrupted';
  await assert.rejects(byTimer(), /not saved/);
  assert.match(stored.backupProblem.message, /^The backup was not saved: .*FILE_NO_SPACE/);
  assert.equal(stored.backupProblem.full, false);
  assert.ok(Date.now() - stored.backupProblem.at < 5000);
  assert.deepEqual(onDisk(), [1, 2, 3, 4, 5, 6]);
  await assert.rejects(byTimer(), /not saved/);
  assert.ok(stored.backupProblem, 'still there after another failure');

  outcome.json = 'complete';
  await byTimer();
  assert.equal(stored.backupProblem, null);
  assert.equal(onDisk().length, KEEP * 2);
});

test('a spreadsheet that fails by the timer is recorded as only that, until both succeed', async () => {
  atLimit();
  outcome.xlsx = 'interrupted';
  await assert.rejects(byTimer(), /full backup was saved, but the spreadsheet was not/);
  assert.equal(stored.backupProblem.full, true);
  await byTimer(); // not due: nothing was made, so nothing is cleared
  assert.match(stored.backupProblem.message, /^The full backup was saved, but the spreadsheet was not/);
  stored.backups.at(-1).at -= DAY;
  outcome.xlsx = 'complete';
  await byTimer();
  assert.equal(stored.backupProblem, null);
});
