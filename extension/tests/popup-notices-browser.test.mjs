/**
 * What the popup, the toolbar panel, Settings and the video notices say when something is off, in a real
 * browser. Slow, so it only runs when asked:  HOTARU_BROWSER=1 node --test tests/popup-notices-browser.test.mjs
 */
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { CHROMIUM, WEB, launch, mockAnki, sleep } from './pages/harness.mjs';

const skip = process.env.HOTARU_BROWSER !== '1' ? 'set HOTARU_BROWSER=1' : !existsSync(CHROMIUM) ? 'Chromium not found' : false;
const EXTENSION = 'chrome-extension://nkjhgmmomhohlbeipbfgklblfbkigong/src/ui';
const NONE = 'Anki shows none of Hotaru’s cards. Is the right profile open?'.replace('’', "'");

describe('notices and labels', { skip }, () => {
  let anki;
  let b;
  let page;
  let settingsPage;
  /** action -> what AnkiConnect says no with */
  let fault = null;
  const asked = [];
  const root = 'hotaruHooks.host.shadow';
  const style = (selector, what) => page.inner(`getComputedStyle(${root}.querySelector('${selector}')).${what}`);
  const ask = (type, more = {}) => settingsPage.eval(`chrome.runtime.sendMessage(${JSON.stringify({ type, ...more })}).then((r) => { if (!r.ok) throw new Error(r.error); return r.result; })`);
  const set = async (patch) => { await ask('settings.set', { patch }); await sleep(250); };
  const away = async () => { await page.move(3, 3); await page.until('!hotaruHooks.session.open', { inner: true, what: 'popup closes' }); };
  async function hover(word) {
    await page.front();
    const at = await page.eval(`(() => { const n = document.createTreeWalker(document.querySelector('#plain'), NodeFilter.SHOW_TEXT).nextNode(); const i = n.data.indexOf(${JSON.stringify(word)}); const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + 1); const q = r.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 }; })()`);
    await page.move(at.x - 2, at.y);
    await page.move(at.x, at.y);
    await page.until('hotaruHooks.session.open', { inner: true, what: `popup for ${word}` });
    await sleep(200);
  }
  async function panelText(expected) {
    const panel = await b.open(`${EXTENSION}/panel.html`);
    await panel.until(`${expected}.test(document.body.innerText)`, { what: `panel: ${expected}` });
    const text = await panel.eval('document.body.innerText');
    await panel.close();
    return text;
  }

  before(async () => {
    anki = mockAnki();
    const real = anki.answer.bind(anki);
    anki.answer = (request) => {
      const error = anki.state.open && fault?.(JSON.parse(request.postData || '{}').action);
      return error ? { status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }, body: Buffer.from(JSON.stringify({ result: null, error })) } : real(request);
    };
    b = await launch({ anki, wordAudio: (request) => { asked.push(request.url); return { status: 404, headers: {}, body: Buffer.alloc(0) }; } });
    settingsPage = await b.open(`${EXTENSION}/settings.html`);
    await settingsPage.until("document.querySelector('.nav button')");
    await set({ pagePercent: false, video: { otherSites: true } });
    page = await b.open(`${WEB}/article.html`);
    await page.size(1280, 800);
    await page.until('hotaruHooks.session', { inner: true });
    await sleep(1000);
  });
  after(() => b?.close());

  test('the definition selected on opening keeps its Known label until it is pointed at', async () => {
    await hover('取っ');
    await page.key('k');
    await page.until(`${root}.querySelector('.row.preset.done')`, { inner: true, what: 'Known' });
    await away();
    await hover('取っ');
    assert.equal(await style('.row.preset.done .tag', 'visibility'), 'visible');
    assert.equal(await style('.row.preset.done .tools', 'display'), 'none');
    assert.match(await page.inner(`${root}.querySelector('.row .tag').textContent`), /Known/);
    await page.inner(`${root}.querySelector('.row').dispatchEvent(new PointerEvent('pointerenter'))`);
    assert.equal(await page.inner(`${root}.querySelectorAll('.row.preset').length`), 0);
    assert.equal(await style('.row.active .tools', 'display'), 'flex');
    await page.key('u');
    await away();
  });

  test('with word recordings off there is no play button, and P asks nothing', async () => {
    await hover('取っ');
    assert.ok(await page.inner(`${root}.querySelector('.play')`) !== null);
    await away();
    await set({ audio: { wordRecordings: false } });
    await hover('取っ');
    assert.equal(await page.inner(`${root}.querySelectorAll('.play').length`), 0);
    assert.doesNotMatch(await page.inner(`${root}.querySelector('.reading').textContent`), /null|false/);
    await page.key('p');
    await sleep(300);
    assert.deepEqual(asked, []);
    await away();
    await set({ audio: { wordRecordings: true } });
  });

  test('the panel says what Anki said, and Send now says when nothing went', async () => {
    anki.state.open = false;
    assert.match(await panelText('/Anki is not open/'), /Anki is not answering\. Is it open/);
    await hover('電車');
    await page.key('1');
    await page.until(`/Waiting/.test(${root}.querySelector('.pop').innerText)`, { inner: true, what: 'queued' });
    await away();
    await settingsPage.goto(`${EXTENSION}/settings.html#anki`);
    const send = "[...document.querySelectorAll('button')].find((x) => x.textContent === 'Send now')";
    await settingsPage.front();
    await settingsPage.until(send);
    await settingsPage.eval(`${send}.click()`);
    await settingsPage.until("/Not sent\\. See the reason under each card\\./.test(document.body.innerText)");
    anki.state.open = true;
    fault = () => 'valid api key must be provided';
    assert.match(await panelText('/asks for an API key/'), /Anki can’t take cards yet/);
    fault = null;
    await ask('card.retry');
    assert.equal((await ask('card.queue')).length, 0);
  });

  test('none of the cards in Anki: the warning is in Settings, on load and after Check now, and in the panel', async () => {
    anki.state.notes.clear();
    await settingsPage.front();
    const check = "[...document.querySelectorAll('button')].find((x) => x.textContent === 'Check now')";
    await settingsPage.goto(`${EXTENSION}/settings.html#anki`);
    await settingsPage.until(check);
    await settingsPage.eval(`${check}.click()`);
    const warned = `document.body.innerText.includes(${JSON.stringify(`${NONE} `)})`;
    await settingsPage.until(`${warned} && /cards are missing in Anki\\. If another/.test(document.body.innerText)`);
    await settingsPage.eval("location.reload()");
    await settingsPage.until(`${warned} && /At the last check \\d+ cards were missing/.test(document.body.innerText)`);
    assert.ok((await panelText('/Anki is connected/')).includes(NONE));
  });

  test('a card Anki refuses on the video: the notice gives the reason', async () => {
    fault = (action) => (action === 'addNote' ? 'model was not found: Gone' : null);
    const v = await b.open(`${WEB}/video.html`);
    await v.size(1280, 800);
    await v.until('hotaruHooks.overlay?.status()?.lines === 6', { inner: true, what: 'subtitles' });
    await v.click(20, 780);
    await v.eval("document.querySelector('#v').currentTime = 9.6");
    await v.until('/新聞/.test(hotaruHooks.overlay.shadow.querySelector(".line").textContent)', { inner: true });
    await v.key('e');
    await v.until(`/Anki refused it: model was not found: Gone/.test(${root}.querySelector('.toast')?.innerText ?? '')`, { inner: true, ms: 15000, what: 'refused toast' });
    assert.doesNotMatch(await v.inner(`${root}.querySelector('.toast').innerText`), /waiting for Anki/);
    await v.close();
  });
});
