/** Test helpers: a tone video with known samples, local pages, and Chromium over CDP. */
import { spawn, execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import path from 'node:path';
import { encodeWav } from '../../../src/core/audio.js';

export const CHROMIUM = process.env.CAPTURE_CHROMIUM
  ?? path.join(homedir(), 'Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing');
export const FFMPEG = process.env.FFMPEG ?? '/opt/homebrew/bin/ffmpeg';
export const RATE = 48000;
const ROOT = path.resolve(import.meta.dirname, '../../..');

/** Tone of each second of the test video. */
export const toneOf = (second) => 300 + 70 * (second % 40);

/** Tones plus quiet fixed noise: the tone names the second, the noise gives the exact sample. */
function reference(seconds) {
  const out = new Float32Array(seconds * RATE);
  let seed = 12345;
  let smooth = 0;
  for (let i = 0; i < out.length; i++) {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
    smooth += 0.35 * (seed / 2 ** 32 - 0.5 - smooth);
    out[i] = 0.3 * Math.sin((2 * Math.PI * toneOf(Math.floor(i / RATE)) * i) / RATE) + 0.35 * smooth;
  }
  return out;
}

export function makeWorkspace(seconds = 60) {
  const base = process.env.CAPTURE_TMP ?? tmpdir();
  mkdirSync(base, { recursive: true });
  const dir = mkdtempSync(path.join(base, 'capture-test-'));
  const extension = path.join(dir, 'extension');
  cpSync(path.join(import.meta.dirname, 'harness'), extension, { recursive: true });
  for (const part of ['capture', 'subtitles', 'offscreen']) cpSync(path.join(ROOT, 'src', part), path.join(extension, 'src', part), { recursive: true });
  mkdirSync(path.join(extension, 'src/core'));
  cpSync(path.join(ROOT, 'src/core/audio.js'), path.join(extension, 'src/core/audio.js'));
  const samples = reference(seconds);
  writeFileSync(path.join(dir, 'ref.wav'), encodeWav(samples, RATE));
  const video = path.join(dir, 'test.mp4');
  execFileSync(FFMPEG, ['-loglevel', 'error', '-f', 'lavfi', '-i', `testsrc2=size=1600x900:rate=30:duration=${seconds}`,
    '-i', path.join(dir, 'ref.wav'), '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '34', '-pix_fmt', 'yuv420p', '-g', '30', '-c:a', 'aac', '-b:a', '192k',
    '-shortest', '-movflags', '+faststart', video]);
  return { dir, extension, video, samples, remove: () => rmSync(dir, { recursive: true, force: true }) };
}

/**
 * Answers for pages at http://127.0.0.1:<any port>. They are handed to Chromium
 * through DevTools rather than a socket, so the test also runs where a VPN or
 * firewall keeps the browser from connecting to this computer.
 */
export function site(video, pages) {
  const file = readFileSync(video);
  return (request) => {
    const url = new URL(request.url);
    if (url.pathname.endsWith('.mp4')) {
      const range = Object.entries(request.headers).find(([k]) => k.toLowerCase() === 'range')?.[1].match(/bytes=(\d+)-(\d*)/);
      const from = range ? Number(range[1]) : 0;
      const to = range?.[2] ? Math.min(Number(range[2]), file.length - 1) : file.length - 1;
      return {
        status: range ? 206 : 200, body: file.subarray(from, to + 1),
        headers: {
          'content-type': 'video/mp4', 'accept-ranges': 'bytes', 'content-length': String(to - from + 1),
          ...(range && { 'content-range': `bytes ${from}-${to}/${file.length}` }),
        },
      };
    }
    const page = pages[url.pathname];
    if (!page) return { status: 404, body: Buffer.alloc(0), headers: {} };
    const { headers = {}, body, type = 'text/html; charset=utf-8' } = typeof page === 'function' ? page(url) : page;
    return { status: 200, body: Buffer.from(body), headers: { 'content-type': type, ...headers } };
  };
}

export async function launch(dir, extension, answer, { mute = true } = {}) {
  const profile = path.join(dir, 'profile');
  const child = spawn(CHROMIUM, [
    '--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, `--load-extension=${extension}`,
    '--enable-unsafe-extension-debugging', '--no-first-run', '--no-default-browser-check', ...(mute ? ['--mute-audio'] : []),
    '--disable-background-networking', '--disable-component-update', '--disable-sync', '--window-size=1280,800', 'about:blank',
  ], { stdio: ['ignore', 'ignore', 'pipe'] });
  const ws = await new Promise((resolve, reject) => {
    let log = '';
    const timer = setTimeout(() => reject(new Error(`Chromium did not start: ${log}`)), 20000);
    child.stderr.on('data', (d) => {
      log += d;
      const m = log.match(/DevTools listening on (ws:\S+)/);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
  });
  const socket = new WebSocket(ws);
  await new Promise((r, x) => { socket.onopen = r; socket.onerror = x; });
  let id = 0;
  const calls = new Map();
  const listeners = new Set();
  socket.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) {
      const { resolve, reject, method } = calls.get(m.id);
      calls.delete(m.id);
      if (m.error) reject(new Error(`${method}: ${m.error.message}`));
      else resolve(m.result);
    } else listeners.forEach((fn) => fn(m));
  };
  const cdp = (method, params = {}, sessionId) => new Promise((resolve, reject) => {
    calls.set(++id, { resolve, reject, method });
    socket.send(JSON.stringify({ id, method, params, ...(sessionId && { sessionId }) }));
  });

  async function evaluate(sessionId, uniqueContextId, fn, ...args) {
    const expression = typeof fn === 'string' ? fn : `(${fn})(...${JSON.stringify(args)})`;
    const r = await cdp('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, ...(uniqueContextId && { uniqueContextId }) }, sessionId);
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
    return r.result.value;
  }

  async function open(url) {
    const { targetId } = await cdp('Target.createTarget', { url: 'about:blank' });
    const { sessionId } = await cdp('Target.attachToTarget', { targetId, flatten: true });
    const contexts = new Map();
    const logs = [];
    listeners.add((m) => {
      if (m.sessionId !== sessionId) return;
      if (m.method === 'Fetch.requestPaused') {
        const { status, body, headers } = answer(m.params.request);
        cdp('Fetch.fulfillRequest', {
          requestId: m.params.requestId, responseCode: status, body: body.toString('base64'),
          responseHeaders: Object.entries(headers).map(([name, value]) => ({ name, value })),
        }, sessionId).catch(() => {});
      }
      if (m.method === 'Runtime.executionContextCreated') contexts.set(m.params.context.uniqueId, m.params.context);
      if (m.method === 'Runtime.executionContextsCleared') contexts.clear();
      if (m.method === 'Runtime.executionContextDestroyed') contexts.delete(m.params.executionContextUniqueId);
      if (m.method === 'Runtime.exceptionThrown') logs.push(m.params.exceptionDetails.exception?.description ?? m.params.exceptionDetails.text);
      if (m.method === 'Log.entryAdded') logs.push(m.params.entry.text);
      if (m.method === 'Runtime.consoleAPICalled') logs.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
    });
    await cdp('Runtime.enable', {}, sessionId);
    await cdp('Log.enable', {}, sessionId);
    await cdp('Page.enable', {}, sessionId);
    await cdp('Fetch.enable', { patterns: [{ urlPattern: 'http://127.0.0.1*' }] }, sessionId);
    const page = {
      targetId, logs,
      main: (fn, ...args) => evaluate(sessionId, null, fn, ...args),
      /** Run in our content script's world. */
      async ours(fn, ...args) {
        for (let i = 0; i < 200; i++) {
          const own = [...contexts.values()].filter((c) => c.name === 'capture harness');
          for (const c of own) {
            if (await evaluate(sessionId, c.uniqueId, 'Boolean(globalThis.T)').catch(() => false)) return evaluate(sessionId, c.uniqueId, fn, ...args);
          }
          await new Promise((r) => setTimeout(r, 50));
        }
        throw new Error(`content script not ready: ${logs.join('\n')} ${JSON.stringify([...contexts.values()])}`);
      },
      async goto(address) {
        const { errorText } = await cdp('Page.navigate', { url: address }, sessionId);
        if (errorText) throw new Error(`${address}: ${errorText}`);
        await new Promise((r) => setTimeout(r, 300));
      },
      async click(x = 5, y = 790) {
        for (const type of ['mousePressed', 'mouseReleased']) {
          await cdp('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 }, sessionId);
        }
      },
      screenshot: async () => Buffer.from((await cdp('Page.captureScreenshot', {}, sessionId)).data, 'base64'),
      close: () => cdp('Target.closeTarget', { targetId }),
    };
    await page.goto(url);
    return page;
  }

  /** Run in the extension's service worker. */
  async function worker(fn, ...args) {
    const { targetInfos } = await cdp('Target.getTargets');
    const target = targetInfos.find((t) => t.type === 'service_worker' && t.url.startsWith('chrome-extension:') && t.url.endsWith('/sw.js'));
    if (!target) throw new Error('service worker not running');
    const { sessionId } = await cdp('Target.attachToTarget', { targetId: target.targetId, flatten: true });
    try { return await evaluate(sessionId, null, fn, ...args); } finally { await cdp('Target.detachFromTarget', { sessionId }); }
  }

  return {
    cdp, open, worker,
    async clickIcon(page) {
      const { extensions } = await cdp('Extensions.getExtensions');
      const { targetInfos } = await cdp('Target.getTargets', { filter: [{ type: 'tab' }] });
      const address = await page.main('location.href');
      const tab = targetInfos.find((t) => t.url === address);
      await cdp('Extensions.triggerAction', { id: extensions.find((e) => e.name === 'capture harness').id, targetId: tab.targetId });
    },
    async close() {
      await cdp('Browser.close').catch(() => {});
      if (child.exitCode === null) {
        await Promise.race([new Promise((r) => child.once('exit', r)), new Promise((r) => setTimeout(r, 5000))]);
        if (child.exitCode === null) child.kill('SIGKILL');
      }
      socket.close();
    },
  };
}

/** Decode a clip with ffmpeg to mono samples. */
export function decode(dir, { base64, ext }) {
  const file = path.join(dir, `clip.${ext}`);
  writeFileSync(file, Buffer.from(base64, 'base64'));
  const raw = execFileSync(FFMPEG, ['-loglevel', 'error', '-i', file, '-f', 'f32le', '-ac', '1', '-ar', String(RATE), '-'], { maxBuffer: 1 << 28 });
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
}

/**
 * How far the clip's sound sits from where it should, in ms (positive: late sound,
 * the clip starts too early in the video). Matches 0.5 s around `clipAt` seconds.
 */
export function timingError(clip, ref, videoAt, clipAt, reach = 0.25) {
  const n = RATE / 2;
  const a = Math.round(clipAt * RATE);
  const b = Math.round(videoAt * RATE);
  let best = -Infinity;
  let bestLag = 0;
  let ca = 0;
  for (let i = 0; i < n; i += 1) ca += clip[a + i] ** 2;
  for (let lag = -reach * RATE; lag <= reach * RATE; lag++) {
    let dot = 0;
    let cb = 0;
    for (let i = 0; i < n; i += 3) { dot += clip[a + i] * ref[b + lag + i]; cb += ref[b + lag + i] ** 2; }
    const score = dot / Math.sqrt(cb);
    if (score > best) { best = score; bestLag = lag; }
  }
  return { ms: (-bestLag / RATE) * 1000, match: (best * 3) / Math.sqrt(ca * 3) };
}

/** Strongest frequency (Hz) of 0.4 s of sound. */
export function pitch(samples, at) {
  const start = Math.round(at * RATE);
  const n = Math.round(0.4 * RATE);
  let best = 0;
  let top = 0;
  for (let f = 200; f < 3300; f += 10) {
    let re = 0;
    let im = 0;
    for (let i = 0; i < n; i += 2) {
      const w = (2 * Math.PI * f * i) / RATE;
      re += samples[start + i] * Math.cos(w);
      im += samples[start + i] * Math.sin(w);
    }
    const p = re * re + im * im;
    if (p > top) { top = p; best = f; }
  }
  return best;
}
