/**
 * A scheduled backup that fails while no page of ours is open, in a real browser with real downloads and alarms:
 *   HOTARU_BROWSER=1 node --test tests/backup-browser.test.mjs
 */
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { join } from 'node:path';
import { CHROMIUM, launch, mockAnki } from './pages/harness.mjs';

const skip = process.env.HOTARU_BROWSER !== '1' ? 'set HOTARU_BROWSER=1' : !existsSync(CHROMIUM) ? 'Chromium not found' : false;
const SETTINGS = 'chrome-extension://nkjhgmmomhohlbeipbfgklblfbkigong/src/ui/settings.html';

describe('scheduled backups in Chromium', { skip }, () => {
  let b;
  let sw;
  before(async () => { b = await launch({ anki: mockAnki(), downloads: true }); sw = await b.worker(); });
  after(() => b?.close());
  const files = () => readdirSync(join(b.dir, 'downloads', 'Hotaru backups')).sort();
  const ask = (page, message) => page.eval(`chrome.runtime.sendMessage(${JSON.stringify(message)})`);
  /** Downloads whose name ends like this are accepted and then fail. '' = none. */
  const breakFiles = (ending) => sw.eval(`(() => {
    globalThis.realDownload ??= chrome.downloads.download.bind(chrome.downloads);
    chrome.downloads.download = (o) => realDownload(${JSON.stringify(ending)} && o.filename.endsWith(${JSON.stringify(ending)}) ? { ...o, url: 'http://127.0.0.1:8200/never' } : o);
  })()`);
  /** Make the last backup a day old and let the real alarm ring now. */
  async function ring(done) {
    await sw.eval(`(async () => {
      const { backups } = await chrome.storage.local.get('backups');
      backups.at(-1).at -= 86400000 * 2;
      await chrome.storage.local.set({ backups });
      await chrome.alarms.create('backup', { when: Date.now() });
    })()`);
    await sw.until(`chrome.storage.local.get(['backups', 'backupProblem']).then(({ backups, backupProblem: p }) => ${done})`, { ms: 40000, what: done });
  }
  const open = async (hash = '') => {
    const page = await b.open(SETTINGS + hash);
    await page.until("document.querySelector('main h1')");
    return page;
  };
  const text = (page) => page.eval("document.querySelector('main > .msg').textContent");

  test('the next visit to the settings says so, earlier copies stay, and a later success clears it', async () => {
    let page = await open();
    await ask(page, { type: 'settings.set', patch: { backup: { keep: 2, download: true } } });
    for (let i = 0; i < 2; i++) assert.equal((await ask(page, { type: 'data.backupNow' })).ok, true);
    assert.equal(await text(page), '');
    await page.close();
    const before = files();
    assert.equal(before.length, 4);

    await breakFiles('.json.gz');
    await ring('p && !p.full');
    assert.deepEqual(files(), before);
    page = await open(); // the first page, wherever the backups are
    await page.until("document.querySelector('main > .msg').textContent");
    assert.match(await text(page), /^Last backup, .+: The backup was not saved: Chrome stopped the download \(NETWORK_FAILED\)\. Earlier copies are kept\. Hotaru tries again every hour\.$/);
    assert.ok(await page.eval("document.querySelector('main > .msg').getBoundingClientRect().height > 0"));
    if (process.env.HOTARU_SHOTS) await page.shot(join(process.env.HOTARU_SHOTS, 'backup-problem.png'));

    await breakFiles('');
    await ring('p === null');
    await page.until("!document.querySelector('main > .msg').textContent", { what: 'the open page follows' });
    await page.close();
    page = await open();
    assert.equal(await text(page), '');
    assert.equal(files().length, 4);
    assert.notDeepEqual(files(), before);
    const full = files().filter((f) => f.endsWith('.json.gz')).at(-1);
    assert.equal(JSON.parse(gunzipSync(readFileSync(join(b.dir, 'downloads', 'Hotaru backups', full)))).app, 'miner');
    await page.close();
  });

  test('a failed spreadsheet is told apart', async () => {
    await breakFiles('.xlsx');
    await ring('p && p.full');
    const page = await open('#words');
    await page.until("document.querySelector('main > .msg').textContent");
    assert.match(await text(page), /The full backup was saved, but the spreadsheet was not: .+ Both are made again with the next daily backup\.$/);
    await breakFiles('');
    await ring('p === null');
    await page.until("!document.querySelector('main > .msg').textContent");
    await page.close();
  });
});
