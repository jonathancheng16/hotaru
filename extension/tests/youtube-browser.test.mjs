/**
 * From a YouTube page with an ad and automatic captions to a finished card, in a real browser.
 * The page is a pretend YouTube answered by the harness; nothing reaches the network or the real Anki.
 *   HOTARU_BROWSER=1 node --test tests/youtube-browser.test.mjs
 */
import test, { after, before, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { CHROMIUM, launch, mockAnki, pages, sleep } from './pages/harness.mjs';

const skip = process.env.HOTARU_BROWSER !== '1' ? 'set HOTARU_BROWSER=1' : !existsSync(CHROMIUM) ? 'Chromium not found' : false;
const shots = process.env.HOTARU_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

const LINES = [['今日', 'は', '本当に', 'いい', '天気', 'です', 'ね。'], ['友だち', 'に', '手紙', 'を', '書い', 'た。'], ['毎朝、', '駅', 'で', '新聞', 'を', '取っ', 'て', 'いる。']];
const captions = JSON.stringify({ wireMagic: 'pb3', events: [{ tStartMs: 0, dDurationMs: 28000, id: 1 }, ...LINES.flatMap((words, i) => [
  { tStartMs: 1000 + i * 4000, dDurationMs: 6000, wWinId: 1, segs: words.map((utf8, j) => ({ utf8, ...(j && { tOffsetMs: j * 400 }) })) },
  { tStartMs: 3900 + i * 4000, dDurationMs: 3000, wWinId: 1, aAppend: 1, segs: [{ utf8: '\n' }] },
])] });
const OTHER_VIDEO = 'zyxwvutsrqp';
const otherCaptions = JSON.stringify({ wireMagic: 'pb3', events: [{ tStartMs: 1000, dDurationMs: 3000, wWinId: 1, segs: [{ utf8: '図書館で本を借りました。' }] }] });

describe('YouTube page in Chromium', { skip }, () => {
  let anki;
  let b;
  let page;
  before(async () => {
    anki = mockAnki();
    const files = pages();
    b = await launch({ anki, scale: 2, web(request) {
      const url = new URL(request.url);
      if (url.pathname === '/watch') return files({ ...request, url: `${url.origin}/youtube.html` });
      if (url.pathname === '/api/timedtext') {
        const whole = url.searchParams.get('pot') === 'TOKEN' && url.searchParams.get('c') === 'WEB' && url.searchParams.get('kind') === 'asr';
        return { status: 200, headers: { 'content-type': 'application/json' }, body: Buffer.from(whole ? (url.searchParams.get('v') === OTHER_VIDEO ? otherCaptions : captions) : '') };
      }
      return files(request);
    } });
    page = await b.open('https://www.youtube.com/watch?v=abcdefghijk');
    await page.size(1280, 800);
  });
  after(() => b?.close());

  test('subtitles appear once the ad ends; one click makes a card with sound and picture', async () => {
    await page.until('hotaruHooks.overlay?.status()?.tracks === 1', { inner: true, what: 'track list' });
    await page.front(); // the welcome tab may have opened on top
    await page.click(20, 790); // sound needs one click in the page
    await sleep(800);
    const during = await page.inner('hotaruHooks.overlay.status()');
    assert.deepEqual([during.lines, during.problem], [0, ''], 'waits quietly during the ad');
    await page.eval("document.getElementById('movie_player').classList.remove('ad-showing'); document.querySelector('#v').play()");
    await page.until('hotaruHooks.overlay.status().lines === 3', { inner: true, what: 'subtitles after the ad' });
    assert.equal(await page.eval("getComputedStyle(document.querySelector('.caption-window')).visibility === 'hidden' || getComputedStyle(document.querySelector('.ytp-caption-window-container')).display === 'none' || getComputedStyle(document.querySelector('.ytp-caption-window-container')).visibility === 'hidden' || getComputedStyle(document.querySelector('.ytp-caption-window-container')).opacity === '0'"), true, 'YouTube’s own captions are hidden');

    await page.until("[...hotaruHooks.overlay.shadow.querySelectorAll('.tok.word')].some((t) => t.textContent.includes('手紙'))", { inner: true, ms: 9000, what: 'second line' });
    await sleep(500);
    const at = await page.inner("(() => { const r = [...hotaruHooks.overlay.shadow.querySelectorAll('.tok.word')].find((t) => t.textContent.includes('手紙')).getBoundingClientRect(); return { x: r.x + r.width / 2, y: r.y + r.height * 0.6 }; })()");
    await page.move(at.x - 3, at.y);
    await page.move(at.x, at.y);
    await page.until('hotaruHooks.session.open', { inner: true, what: 'popup' });
    assert.equal(await page.eval("document.querySelector('#v').paused"), true, 'hover pauses');
    if (shots) await page.shot(join(shots, 'youtube-popup.png'));
    const def = await page.inner("(() => { const r = hotaruHooks.host.shadow.querySelector('.def').getBoundingClientRect(); return { x: r.x + 90, y: r.y + 10 }; })()");
    await page.click(def.x, def.y);
    await page.until("/Added/.test(hotaruHooks.host.shadow.querySelector('.pop')?.innerText)", { inner: true, ms: 12000, what: 'Added' });
    for (let i = 0; i < 100 && anki.state.media.size < 2; i++) await sleep(100);
    const note = [...anki.state.notes.values()].at(-1);
    assert.match(note.fields.Sentence, /友だちに<b>手紙<\/b>を書いた。/);
    const [sound] = [...anki.state.media].filter(([n]) => !/\.(jpe?g|webp|png)$/.test(n));
    const [picture] = [...anki.state.media].filter(([n]) => /\.(jpe?g|webp|png)$/.test(n));
    assert.ok(sound && sound[1].length > 4000, 'has sound');
    assert.ok(picture && picture[1].length > 4000, 'has a picture');
    assert.ok(Object.values(note.fields).some((f) => f.includes(`[sound:${sound[0]}]`)) && Object.values(note.fields).some((f) => f.includes(picture[0])), 'both are on the card');
    assert.match(JSON.stringify(note.fields), /watch\?v=abcdefghijk&(?:amp;)?t=5s/);
    if (shots) writeFileSync(join(shots, picture[0]), Buffer.from(picture[1], 'base64'));
  });

  test('going to another video, and back, brings that video’s subtitles and keeps them', async () => {
    for (const [id, lines] of [[OTHER_VIDEO, 1], ['abcdefghijk', 3], [OTHER_VIDEO, 1]]) {
      await page.eval(`goTo('${id}')`);
      await sleep(1500); // longer than the overlay takes to notice the new address
      await page.until(`hotaruHooks.overlay.status().lines === ${lines}`, { inner: true, ms: 8000, what: `subtitles of ${id}` });
    }
    assert.equal(await page.inner('hotaruHooks.overlay.status().problem'), '');
  });
});
