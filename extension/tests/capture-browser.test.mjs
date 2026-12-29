/**
 * Real-browser test of recording. Slow (about two minutes), so it runs only on request:
 *   CAPTURE_BROWSER=1 node --test tests/capture-browser.test.mjs
 * It starts its own Chromium with a fresh profile and stops only that one. The
 * video plays at 1 % volume: Chromium's own mute switch also mutes tab recording.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  RATE, decode, launch, makeWorkspace, pitch, site, timingError, toneOf,
} from './fixtures/capture/browser.mjs';

const HERE = 'http://127.0.0.1:8200';
const ELSEWHERE = 'http://127.0.0.1:8300';
const STRICT = {
  'content-security-policy': "default-src 'none'; script-src 'nonce-page'; media-src *; style-src 'unsafe-inline'; connect-src 'none'; worker-src 'none'; require-trusted-types-for 'script'",
};
const player = (src, more = '') => `<!doctype html><body style="margin:0;background:#123"><video preload="auto" src="${src}" style="width:960px;display:block"></video>
  <div data-hotaru-overlay style="position:absolute;top:0;left:0;width:960px;height:200px;background:#f0f">overlay</div>${more}`;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const median = (v) => [...v].sort((a, b) => a - b)[v.length >> 1];
const captions = readFileSync(new URL('./fixtures/capture/youtube-manual.json', import.meta.url), 'utf8');

test('recording in a real browser', { skip: !process.env.CAPTURE_BROWSER, timeout: 400000 }, async (t) => {
  const work = makeWorkspace(60);
  const answer = site(work.video, {
    '/strict': { headers: STRICT, body: player('/test.mp4') },
    '/open': { body: player('/test.mp4') },
    '/foreign': { body: player(`${ELSEWHERE}/test.mp4`) },
    '/owned': {
      body: player('/test.mp4', `<script>addEventListener('pointerdown', () => { if (window.own) return; window.own = new AudioContext();
        const n = own.createMediaElementSource(document.querySelector('video')); n.connect(own.destination); });</script>`),
    },
    '/watch': {
      body: `<div id="movie_player"></div><script>
        const v = new URL(location).searchParams.get('v');
        const p = document.getElementById('movie_player');
        p.getPlayerResponse = () => ({ videoDetails: { videoId: v }, captions: { playerCaptionsTracklistRenderer: { captionTracks: [
          { baseUrl: '/api/timedtext?v=' + v + '&lang=ja', vssId: '.ja', languageCode: 'ja', name: { simpleText: '日本語' } }] } } });
        p.setOption = (_m, _o, track) => { if (track.languageCode) fetch('/api/timedtext?v=' + v + '&lang=' + track.languageCode + '&pot=TOKEN&fmt=json3'); };
        p.getOption = (_m, o) => o === 'tracklist' ? [{ languageCode: 'ja', vss_id: '.ja' }] : {};
      </script>`,
    },
    '/api/timedtext': (url) => ({ type: 'application/json', body: url.searchParams.get('pot') ? captions : '' }),
  });
  const chrome = await launch(work.dir, work.extension, answer, { mute: false });
  const report = {};
  t.after(async () => {
    await chrome.close();
    work.remove();
    console.log(JSON.stringify(report, null, 1));
  });

  /** Open a page, start the video, arm the recorder. */
  async function start(address, { force, icon = false } = {}) {
    const page = await chrome.open(address);
    await page.ours((force) => {
      globalThis.seen = [];
      globalThis.r = T.createRecorder({ video: T.video(), site: 'html5', send: T.send, force, onStatus: (s) => seen.push(s) });
      return r.arm();
    }, { ...force });
    await wait(200);
    page.before = await page.ours(() => r.status());
    await page.click();
    await page.ours(async () => { T.video().volume = 0.01; await T.video().play(); });
    await wait(500);
    if (icon) {
      page.beforeIcon = await page.ours(() => r.status());
      await chrome.clickIcon(page);
      await page.ours(() => T.until(() => r.status().state === 'armed'));
    }
    return page;
  }
  const now = (page) => page.ours(() => T.video().currentTime);
  const until = (page, s) => page.ours((s) => T.until(() => T.video().currentTime >= s, 40000), s);
  const cut = (page, options) => page.ours(async (o) => {
    const from = performance.now();
    const c = await r.cut(o);
    return { ...c, took: performance.now() - from, at: T.video().currentTime, paused: T.video().paused, rate2: T.video().playbackRate };
  }, options);
  /** Decode, then measure at the middle of the line. */
  function check(c, limit, { priming = 0 } = {}) {
    assert.ok(c.audio, `sound expected: ${JSON.stringify({ ...c, audio: undefined })}`);
    const sound = decode(work.dir, c.audio);
    const middle = (c.startMs + c.endMs) / 2000 - 0.25;
    const e = timingError(sound, work.samples, middle, middle - c.startMs / 1000 + priming);
    assert.ok(e.match > 0.9, `the right sound (match ${e.match})`);
    assert.ok(Math.abs(e.ms) < limit, `timing error ${e.ms} ms`);
    return { sound, ms: Math.round(e.ms * 10) / 10 };
  }
  const AAC_LEAD = 2112 / RATE; // the encoder's own silence at the start

  await t.test('strict page: arms on the first click and cuts from memory', async () => {
    const page = await start(`${HERE}/strict`, { force: { format: 'wav' } });
    assert.equal(page.before.state, 'off');
    assert.deepEqual(await page.ours(() => r.status()), { state: 'armed', needsClick: false, route: 'page' });
    await until(page, 13);
    const errors = [];
    for (const startMs of [2000, 4000, 6000, 8000, 10000]) {
      const c = await cut(page, { startMs, endMs: startMs + 1900 });
      assert.equal(c.method, 'buffer');
      const { sound, ms } = check(c, 5);
      errors.push(ms);
      assert.ok(Math.abs(pitch(sound, 0.5) - toneOf(startMs / 1000)) <= 10, 'first second has its own tone');
      assert.ok(Math.abs(pitch(sound, 1.5) - toneOf(startMs / 1000 + 1)) <= 10, 'second second has its own tone');
    }
    report.pageErrorsMs = errors;
    await page.close();
  });

  await t.test('AAC: small, right, fast; line still playing, paused, unheard, silent', async () => {
    const page = await start(`${HERE}/open`);
    await until(page, 9.6);
    const took = [];
    for (let i = 0; i < 6; i++) {
      const c = await cut(page, { startMs: 1000 + i * 1000, endMs: 4000 + i * 1000 });
      assert.deepEqual([c.method, c.audio?.ext], ['buffer', 'aac']);
      took.push(c.took);
      if (!i) {
        report.aac = { errorMs: check(c, 6, { priming: AAC_LEAD }).ms, kb: Math.round(c.audio.base64.length * 0.75 / 102.4) / 10, soundMs: c.durationMs };
      }
    }
    report.cutMs = { first: Math.round(took[0]), median: Math.round(median(took)), max: Math.round(Math.max(...took)) };

    // Two lines at once.
    const both = await page.ours(() => Promise.all([r.cut({ startMs: 2000, endMs: 3000 }), r.cut({ startMs: 5000, endMs: 6000 })]));
    assert.ok(both.every((c) => c.method === 'buffer' && c.audio));

    // Still playing: waits only for the end.
    const at = Math.ceil((await now(page)) * 1000) + 300;
    await until(page, at / 1000);
    const live = await cut(page, { startMs: at - 200, endMs: at + 1500 });
    assert.equal(live.method, 'waited');
    check(live, 6, { priming: AAC_LEAD });
    report.waitedAfterEndMs = Math.round(live.at * 1000 - live.endMs);

    // Paused in the middle: hears the rest, pauses again where it was.
    const mid = (await now(page)) * 1000;
    await until(page, mid / 1000 + 1);
    await page.ours(() => T.video().pause());
    const stop = (await now(page)) * 1000;
    const rest = await cut(page, { startMs: mid, endMs: stop + 2000 });
    assert.equal(rest.method, 'waited');
    assert.ok(rest.paused && Math.abs(rest.at * 1000 - stop) < 30, 'back where it was, paused');
    check(rest, 8, { priming: AAC_LEAD });

    // Never heard.
    const none = await cut(page, { startMs: 40000, endMs: 41500, allowReplay: false });
    assert.deepEqual([none.method, none.audio, none.reason], ['none', undefined, 'not-heard']);
    const again = await cut(page, { startMs: 40000, endMs: 41500 });
    assert.equal(again.method, 'replay');
    assert.ok(again.paused && Math.abs(again.at * 1000 - stop) < 30, 'back where it was, paused');
    check(again, 6, { priming: AAC_LEAD });
    report.replayMs = Math.round(again.took);
    const kept = await page.ours(() => r.frame({ id: 'x', startMs: 40000, endMs: 41500 }));
    assert.ok(kept.image, 'a replayed line has a picture');
    const second = await cut(page, { startMs: 40000, endMs: 41500 });
    assert.equal(second.method, 'buffer', 'the second card needs no replay');

    // Faster playback.
    await page.ours(async () => { T.video().playbackRate = 1.5; await T.video().play(); });
    const fast = (await now(page)) + 1;
    await until(page, fast + 3);
    const quick = await cut(page, { startMs: fast * 1000, endMs: fast * 1000 + 2000 });
    assert.deepEqual([quick.method, quick.rate], ['buffer', 1.5]);
    assert.ok(Math.abs(quick.durationMs - (quick.endMs - quick.startMs) / 1.5) < 15);
    await page.ours(() => { T.video().playbackRate = 1; });

    // Muted by the viewer.
    await page.ours(() => { T.video().muted = true; });
    await wait(300);
    const mute = (await now(page)) + 0.3;
    await until(page, mute + 2);
    const quiet = await cut(page, { startMs: mute * 1000, endMs: mute * 1000 + 1000 });
    assert.deepEqual([quiet.silent, quiet.audio, quiet.reason], [true, undefined, 'muted']);
    await page.close();
  });

  await t.test('sound goes on: recorder running, destroyed, and after a new source', async () => {
    const page = await start(`${HERE}/open?sound`, { force: { format: 'wav' } });
    // Listen to what the tab really sends out, through the separate tab recorder.
    await chrome.clickIcon(page);
    await page.ours(async () => {
      globalThis.monitor = new T.TabAudio(async (m) => {
        const a = await T.send(m);
        if (!a.ok) throw new Error(a.error);
        return a.result;
      });
      await monitor.start();
    });
    const heard = async (label) => {
      await wait(1500);
      const { c, from } = await page.ours(async () => {
        const clock1 = performance.now() / 1000;
        return { from: T.video().currentTime - 1, c: await monitor.cut([{ clock0: clock1 - 1, clock1 }], { force: 'wav' }) };
      });
      assert.ok(c.audio, `${label}: the tab is audible`);
      const second = Math.ceil(from);
      if (second - from < 0.55) assert.ok(Math.abs(pitch(decode(work.dir, c.audio), second - from + 0.02) - toneOf(second)) <= 10, `${label}: the right tone`);
    };
    await heard('recording');
    assert.equal(await page.ours(() => r.status().route), 'page');
    await page.ours(() => r.destroy());
    await heard('destroyed');
    // A new recorder on the same video, as after moving to another YouTube video.
    await page.ours(async () => {
      globalThis.r = T.createRecorder({ video: T.video(), site: 'html5', send: T.send, force: { format: 'wav' } });
      await r.arm();
    });
    await until(page, (await now(page)) + 2.5);
    const t1 = await now(page);
    check(await cut(page, { startMs: t1 * 1000 - 1800, endMs: t1 * 1000 - 500, padAfterMs: 0, allowReplay: false }), 5);

    // The page swaps the file without a page load.
    await page.main(() => { const v = document.querySelector('video'); v.src = '/test.mp4?second'; return v.play(); });
    await until(page, 3);
    const swapped = await cut(page, { startMs: 1000, endMs: 2500 });
    assert.equal(swapped.method, 'buffer');
    check(swapped, 5);
    await heard('new source');

    // Worst case: the connected video gets a file Web Audio may not hear.
    await page.main((src) => { const v = document.querySelector('video'); v.src = src; return v.play(); }, `${ELSEWHERE}/test.mp4`);
    await until(page, 2.5);
    await heard('file from another site');
    await page.close();
  });

  await t.test('a video whose sound the page already uses', async () => {
    const page = await start(`${HERE}/owned`, { force: { format: 'wav' } });
    assert.equal(await page.ours(() => r.status().route), 'page');
    await until(page, 5);
    report.ownedErrorMs = check(await cut(page, { startMs: 2000, endMs: 4000, allowReplay: false }), 10).ms;
    await page.close();
  });

  await t.test('without a worklet (script processor)', async () => {
    const page = await start(`${HERE}/open?script`, { force: { format: 'wav', tap: 'script' } });
    await until(page, 5);
    report.scriptProcessorErrorMs = check(await cut(page, { startMs: 2000, endMs: 4000, allowReplay: false }), 40).ms;
    await page.close();
  });

  await t.test('tab recording: one icon click, exact cuts, survives navigation, clear states', async () => {
    const page = await start(`${HERE}/foreign`, { force: { format: 'wav' }, icon: true });
    assert.deepEqual([page.beforeIcon.state, page.beforeIcon.needsClick, page.beforeIcon.reason], ['blocked', true, 'needs-icon-click']);
    assert.equal(await page.ours(() => r.status().route), 'tab');
    const base = Math.ceil((await now(page)) + 0.5);
    await until(page, base + 9);
    const errors = [];
    const took = [];
    for (let i = 0; i < 4; i++) {
      const c = await cut(page, { startMs: (base + i * 2) * 1000, endMs: (base + i * 2) * 1000 + 1900 });
      assert.equal(c.method, 'buffer');
      const { sound, ms } = check(c, 5);
      assert.ok(Math.abs(pitch(sound, 0.5) - toneOf(base + i * 2)) <= 10);
      errors.push(ms);
    }
    await page.ours(() => { r.destroy(); globalThis.r = T.createRecorder({ video: T.video(), site: 'html5', send: T.send }); return r.arm(); });
    const later = await now(page);
    await until(page, later + 4);
    for (let i = 0; i < 5; i++) took.push((await cut(page, { startMs: later * 1000 + 300, endMs: later * 1000 + 3000 })).took);
    report.tab = { errorsMs: errors, cutMs: { median: Math.round(median(took)), max: Math.round(Math.max(...took)) } };

    // Another recorder of the same tab is refused by Chrome; this is the message we rely on.
    const refusal = await chrome.worker(async () => {
      const [tab] = await chrome.tabs.query({ url: 'http://127.0.0.1/foreign*' });
      return chrome.tabCapture.getMediaStreamId({ targetTabId: tab.id }).then(() => 'allowed', (e) => e.message);
    });
    assert.match(refusal, /active stream/);

    // Screen picture: cropped to the video, our overlay hidden and then back.
    const shot = await page.ours(async () => {
      const f = await r.frame({ id: 'now', startMs: T.video().currentTime * 1000 - 500, endMs: T.video().currentTime * 1000 + 3000 });
      const bitmap = f.image && await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${f.image.base64}`)).blob());
      const g = bitmap && new OffscreenCanvas(bitmap.width, bitmap.height).getContext('2d');
      g?.drawImage(bitmap, 0, 0);
      return {
        blank: f.blank, reason: f.reason, width: bitmap?.width, height: bitmap?.height,
        pixel: g && [...g.getImageData(4, 4, 1, 1).data], overlay: getComputedStyle(document.querySelector('[data-hotaru-overlay]')).visibility,
      };
    });
    assert.equal(shot.blank, false, JSON.stringify(shot));
    assert.ok(Math.abs(shot.width / shot.height - 16 / 9) < 0.02);
    assert.ok(!(shot.pixel[0] > 200 && shot.pixel[1] < 60 && shot.pixel[2] > 200), 'the overlay is not in the picture');
    assert.equal(shot.overlay, 'visible');

    // Same tab, new page: no second click.
    await page.goto(`${HERE}/foreign?next`);
    await page.ours(async () => {
      globalThis.r = T.createRecorder({ video: T.video(), site: 'html5', send: T.send });
      T.video().volume = 0.01;
      await T.until(() => T.video().readyState >= 2);
      await r.arm();
    });
    assert.deepEqual(await page.ours(() => r.status()), { state: 'armed', needsClick: false, route: 'tab' });

    // The stream goes away.
    await chrome.worker(() => chrome.offscreen.closeDocument());
    await page.click();
    await page.ours(() => T.video().play());
    const lost = await cut(page, { startMs: 200, endMs: 900 });
    assert.deepEqual([lost.method, lost.reason, lost.needsClick], ['none', 'stream-ended', true]);
    await page.close();
  });

  await t.test('protected video never touches Web Audio', async () => {
    const page = await chrome.open(`${HERE}/open?protected`);
    await page.main(async () => {
      // Clear Key: the web standard's own test key system.
      const access = await navigator.requestMediaKeySystemAccess('org.w3.clearkey', [{ initDataTypes: ['cenc'], videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.42E01E"' }] }]);
      await document.querySelector('video').setMediaKeys(await access.createMediaKeys());
    });
    await page.click();
    const status = await page.ours(async () => {
      globalThis.r = T.createRecorder({ video: T.video(), site: 'html5', send: T.send });
      return r.arm();
    });
    assert.deepEqual([status.state, status.needsClick, status.pageReason], ['blocked', true, undefined]);
    const free = await page.main(() => { new AudioContext().createMediaElementSource(document.querySelector('video')); return true; });
    assert.ok(free, 'nobody had connected the video');
    await page.close();
  });

  await t.test('pictures: one per line, kept', async () => {
    const page = await start(`${HERE}/open?pictures`);
    const f = await page.ours(async () => {
      const cue = { id: 'c1', startMs: T.video().currentTime * 1000, endMs: T.video().currentTime * 1000 + 1500 };
      r.onCueStart(cue);
      await T.until(() => T.video().currentTime * 1000 > cue.endMs + 1500);
      r.onCueEnd(cue);
      const t = performance.now();
      const kept = await r.frame(cue);
      const took = performance.now() - t;
      const missing = await r.frame({ id: 'c2', startMs: 50000, endMs: 51000 });
      const b = await createImageBitmap(await (await fetch(`data:image/jpeg;base64,${kept.image.base64}`)).blob());
      return { took, width: b.width, height: b.height, kb: kept.image.base64.length * 0.75 / 1024, missing };
    });
    assert.deepEqual([f.width, f.height], [1280, 720]);
    assert.equal(f.missing.image, undefined);
    report.picture = { kb: Math.round(f.kb), tookMs: Math.round(f.took * 10) / 10 };
    await page.close();
  });

  await t.test('YouTube-like page: captions through the page script', async () => {
    const page = await chrome.open(`${HERE}/watch?v=abcdefghijk`);
    const got = await page.ours(async () => {
      const source = T.youtube.createSubtitleSource({});
      const tracks = await source.listTracks();
      const cues = await source.loadTrack(tracks[0].id);
      source.destroy();
      return { tracks, first: cues[0] };
    });
    assert.equal(got.tracks[0].name, '日本語');
    assert.equal(got.first.text, '図書館で本を借りました。');
    await page.close();
  });
});
