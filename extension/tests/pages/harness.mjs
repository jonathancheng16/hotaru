/**
 * Runs the real extension in the Chromium that Playwright downloaded, in a throw-away profile, against
 * pages on 127.0.0.1 and a mock AnkiConnect. Every request is answered here through the DevTools Fetch
 * domain and never leaves the browser. The copy under test also has the AnkiConnect port replaced, so
 * the real Anki can't be contacted even by mistake.
 */
import { spawn, execFileSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync, existsSync, mkdirSync, renameSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, extname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, '../..');
const MAC_CHROMIUM = join(homedir(), 'Library/Caches/ms-playwright/chromium-1243/chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing');
const LINUX_CHROMIUM = ['/opt/pw-browsers/chromium', join(homedir(), '.cache/ms-playwright/chromium-1243/chrome-linux64/chrome')].find((p) => existsSync(p));
export const CHROMIUM = process.env.HOTARU_CHROMIUM ?? (process.platform === 'linux' && LINUX_CHROMIUM ? LINUX_CHROMIUM : MAC_CHROMIUM);
/** Chromium refuses to start its sandbox as root (containers, CI). */
const NO_SANDBOX = process.env.HOTARU_NO_SANDBOX === '1' || process.getuid?.() === 0;
const WORK = process.env.HOTARU_WORK ?? tmpdir();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const ANKI_PORT = 19999;
export const WEB = 'http://127.0.0.1:8200';

/** Small AnkiConnect: enough for our client, and it remembers everything. */
export function mockAnki() {
  const state = { decks: ['Default', '日本語'], models: { Basic: ['Front', 'Back'], 'My Sentences': ['Sentence', 'Word', 'Meaning', 'Audio', 'Image'] }, notes: new Map(), media: new Map(), calls: [], open: true, interval: 0 };
  let next = 1000;
  const actions = {
    version: () => 6, requestPermission: () => ({ permission: 'granted', version: 6 }),
    deckNames: () => state.decks, modelNames: () => Object.keys(state.models), modelFieldNames: (p) => state.models[p.modelName],
    createDeck: (p) => { state.decks.push(p.deck); return 1; },
    createModel: (p) => { state.models[p.modelName] = p.inOrderFields; return {}; },
    modelFieldAdd: (p) => { state.models[p.modelName].push(p.fieldName); return null; },
    storeMediaFile: (p) => { state.media.set(p.filename, p.data); return p.filename; },
    retrieveMediaFile: (p) => state.media.get(p.filename) ?? false,
    findNotes: (p) => {
      // A search inside a deck: notes put in `state.notes` by a test may carry their own `deckName` and `interval` (none = never studied).
      const deck = /"deck:([^"]+)"/.exec(p.query)?.[1]?.replace(/\\(.)/g, '$1');
      if (deck) {
        const type = /"note:([^"]+)"/.exec(p.query)?.[1]?.replace(/\\(.)/g, '$1');
        const least = Number(/prop:ivl>=(\d+)/.exec(p.query)?.[1] ?? NaN);
        return [...state.notes].filter(([, n]) => n.deckName === deck && (!type || n.modelName === type) && (Number.isNaN(least) || (n.interval ?? 0) >= least) && (!p.query.includes('-is:new') || n.interval !== undefined)).map(([id]) => id);
      }
      const model = /note:([^"]+)"/.exec(p.query)?.[1]; if (model) return p.query.includes('prop:ivl') && state.interval < 21 ? [] : [...state.notes].filter(([, n]) => n.modelName === model).map(([id]) => id); const tag = /tag:(\S+)/.exec(p.query)?.[1]; return [...state.notes].filter(([, n]) => n.tags.includes(tag)).map(([id]) => id);
    },
    addNote: (p) => { state.notes.set(++next, p.note); return next; },
    updateNoteFields: (p) => { Object.assign(state.notes.get(p.note.id).fields, p.note.fields); return null; },
    removeTags: (p) => { for (const id of p.notes) { const n = state.notes.get(id); n.tags = n.tags.filter((t) => !p.tags.split(' ').includes(t)); } return null; },
    notesInfo: (p) => p.notes.map((id) => (state.notes.has(id) ? { noteId: id, cards: [id * 10], fields: Object.fromEntries(Object.entries(state.notes.get(id).fields).map(([k, value], order) => [k, { value, order }])) } : {})),
    cardsInfo: (p) => p.cards.map((cardId) => ({ cardId, interval: state.interval })),
  };
  return {
    state,
    /** @returns {{status:number, headers:object, body:Buffer}|null} null = Anki is closed */
    answer({ postData }) {
      if (!state.open) return null;
      const m = JSON.parse(postData || '{}');
      state.calls.push(m.action);
      const run = actions[m.action];
      const reply = run ? { result: run(m.params ?? {}), error: null } : { result: null, error: `unsupported action ${m.action}` };
      return { status: 200, headers: { 'content-type': 'application/json', 'access-control-allow-origin': '*' }, body: Buffer.from(JSON.stringify(reply)) };
    },
  };
}

const LINES = ['今日は本当にいい天気ですね。', '友だちに手紙を書いた。', '毎朝、駅で新聞を取っている。', '彼女は約束を守る人だ。\nだから信じている。', 'もう一度、やってみよう。', 'この町には古い桜の木がある。'];
const stamp = (s) => new Date(s * 1000).toISOString().slice(11, 23);
export const vtt = (lines) => `WEBVTT\n\n${lines.map((t, i) => `${stamp(1 + i * 4)} --> ${stamp(4.2 + i * 4)}\n${t}\n`).join('\n')}`;

/** Our test pages, a generated clip with a tone that changes for each line, and subtitles for it. */
export function pages() {
  mkdirSync(WORK, { recursive: true });
  const clip = join(WORK, 'hotaru-test-clip.webm');
  if (!existsSync(clip)) {
    execFileSync('ffmpeg', ['-v', 'error', '-y', '-f', 'lavfi', '-i', 'gradients=s=1280x720:c0=0x3b3550:c1=0x7d5a6b:c2=0x2c4a5a:n=3:speed=0.01:d=28:r=24', '-f', 'lavfi', '-i', "aevalsrc='0.3*sin(2*PI*t*(300+100*floor(t/4)))':d=28",
      '-pix_fmt', 'yuv420p', '-c:v', 'libvpx', '-b:v', '1200k', '-g', '24', '-c:a', 'libopus', '-shortest', `${clip}.part.webm`]);
    renameSync(`${clip}.part.webm`, clip);
  }
  const types = { '.html': 'text/html; charset=utf-8', '.vtt': 'text/vtt; charset=utf-8', '.webm': 'video/webm' };
  return ({ url, headers }) => {
    const name = new URL(url).pathname.slice(1);
    const body = name === 'ja.vtt' ? Buffer.from(vtt(LINES)) : name === 'en.vtt' ? Buffer.from(vtt(LINES.map((_, i) => `English line ${i + 1}`)))
      : name === 'clip.webm' ? readFileSync(clip) : /^[\w-]+\.html$/.test(name) && existsSync(join(HERE, name)) ? readFileSync(join(HERE, name)) : null;
    if (!body) return { status: 404, headers: {}, body: Buffer.alloc(0) };
    const about = { 'content-type': types[extname(name)], 'accept-ranges': 'bytes' };
    const range = /bytes=(\d+)-(\d*)/.exec(headers.Range ?? headers.range ?? '');
    if (!range) return { status: 200, headers: about, body };
    const from = Number(range[1]);
    const to = range[2] ? Number(range[2]) : body.length - 1;
    return { status: 206, headers: { ...about, 'content-range': `bytes ${from}-${to}/${body.length}` }, body: body.subarray(from, to + 1) };
  };
}

/** Copy of the extension with another AnkiConnect port. */
function copyExtension(dir, ankiPort) {
  for (const part of ['manifest.json', 'src', 'dictionaries']) cpSync(join(ROOT, part), join(dir, part), { recursive: true, mode: 1 /* COPYFILE_FICLONE */ });
  const visit = (d) => {
    for (const e of readdirSync(d, { withFileTypes: true })) {
      const p = join(d, e.name);
      if (e.isDirectory()) visit(p);
      else if (/\.(js|json|html)$/.test(e.name)) {
        const text = readFileSync(p, 'utf8');
        if (text.includes('8765')) writeFileSync(p, text.replaceAll('8765', String(ankiPort)));
      }
    }
  };
  visit(join(dir, 'src'));
  writeFileSync(join(dir, 'manifest.json'), readFileSync(join(dir, 'manifest.json'), 'utf8').replaceAll('127.0.0.1:8765', '127.0.0.1'));
  const left = execFileSync('/bin/sh', ['-c', `grep -rl 8765 "${dir}/src" "${dir}/manifest.json" | wc -l`]).toString().trim();
  if (left !== '0') throw new Error('The test copy still names the real AnkiConnect port.');
}

/** `keep`: a folder to hold the profile, kept after close(), so that a second launch with it is a browser restart. */
export async function launch({ anki, wordAudio = () => null, web = pages(), scale = 1, width = 1280, height = 800, downloads = false, keep }) {
  const dir = keep ?? mkdtempSync(join(WORK, 'hotaru-run-'));
  const ext = join(dir, 'extension');
  const again = keep && existsSync(ext);
  if (!again) { mkdirSync(ext, { recursive: true }); copyExtension(ext, ANKI_PORT); }
  if (downloads && !again) { // the browser's own question can't be answered from a test
    const manifest = JSON.parse(readFileSync(join(ext, 'manifest.json'), 'utf8'));
    manifest.permissions.push(...manifest.optional_permissions);
    delete manifest.optional_permissions;
    writeFileSync(join(ext, 'manifest.json'), JSON.stringify(manifest));
  }
  mkdirSync(join(dir, 'profile/Default'), { recursive: true });
  if (!again) writeFileSync(join(dir, 'profile/Default/Preferences'), JSON.stringify({ download: { default_directory: join(dir, 'downloads'), prompt_for_download: false } }));
  const child = spawn(CHROMIUM, [`--user-data-dir=${join(dir, 'profile')}`, '--remote-debugging-port=0', '--headless=new', `--load-extension=${ext}`, `--disable-extensions-except=${ext}`,
    '--no-first-run', '--no-default-browser-check', '--disable-sync', '--disable-background-networking', '--disable-component-update', '--mute-audio', '--autoplay-policy=no-user-gesture-required',
    '--proxy-server=127.0.0.1:1', '--proxy-bypass-list=127.0.0.1', `--force-device-scale-factor=${scale}`, `--window-size=${width},${height}`, '--lang=en-US', ...(NO_SANDBOX ? ['--no-sandbox'] : []), 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const endpoint = await new Promise((resolve, reject) => {
    let err = '';
    const timer = setTimeout(() => reject(new Error(`Chromium did not start: ${err}`)), 20000);
    child.stderr.on('data', (d) => { err += d; const m = /DevTools listening on (ws:\S+)/.exec(err); if (m) { clearTimeout(timer); resolve(m[1]); } });
    child.on('exit', () => reject(new Error(`Chromium stopped: ${err}`)));
  });
  const ws = new WebSocket(endpoint);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = j; });
  let id = 0;
  const waiting = new Map();
  const listeners = new Set();
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (m.id) { const w = waiting.get(m.id); waiting.delete(m.id); m.error ? w.reject(new Error(`${w.method}: ${m.error.message}`)) : w.resolve(m.result); } else for (const l of listeners) l(m);
  };
  const send = (method, params = {}, sessionId) => new Promise((resolve, reject) => { waiting.set(++id, { resolve, reject, method }); ws.send(JSON.stringify({ id, method, params, sessionId })); });

  const errors = [];
  /** Attach to a target and return helpers for it. */
  async function attach(targetId) {
    const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true });
    const contexts = new Map();
    listeners.add((m) => {
      if (m.sessionId !== sessionId) return;
      if (m.method === 'Runtime.executionContextCreated') contexts.set(m.params.context.id, m.params.context);
      if (m.method === 'Runtime.executionContextDestroyed') contexts.delete(m.params.executionContextId);
      if (m.method === 'Runtime.executionContextsCleared') contexts.clear();
      if (m.method === 'Fetch.requestPaused') {
        const { requestId, request } = m.params;
        const reply = request.url.startsWith('https://assets.languagepod101.com/') ? wordAudio(request) : request.url.startsWith(`http://127.0.0.1:${ANKI_PORT}`) ? anki.answer(request) : request.url.startsWith(WEB) || request.url.startsWith('https://www.youtube.com/') ? web(request) /* a pretend YouTube, never the real one */ : null;
        (reply ? send('Fetch.fulfillRequest', { requestId, responseCode: reply.status, body: reply.body.toString('base64'),
          responseHeaders: Object.entries(reply.headers).map(([name, value]) => ({ name, value })) }, sessionId)
          : send('Fetch.failRequest', { requestId, errorReason: 'ConnectionRefused' }, sessionId)).catch(() => {});
      }
      if (m.method === 'Runtime.exceptionThrown') { const d = m.params.exceptionDetails; errors.push(`${d.exception?.description ?? d.text} @${d.url ?? ''}`); }
      if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
    });
    const call = (method, params) => send(method, params, sessionId);
    await call('Runtime.enable');
    await call('Fetch.enable', { patterns: [{ urlPattern: 'http*' }] });
    const evaluate = async (expression, contextId) => {
      const r = await call('Runtime.evaluate', { expression, contextId, awaitPromise: true, returnByValue: true });
      if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description ?? r.exceptionDetails.text);
      return r.result.value;
    };
    const page = {
      targetId, call, eval: evaluate,
      /** Run in the extension's own world of the page. */
      async inner(expression) {
        const c = [...contexts.values()].find((x) => x.auxData?.type === 'isolated' && x.auxData.isDefault === false && /^chrome-extension/.test(x.origin));
        if (!c) throw new Error('The content script is not running here.');
        return evaluate(expression, c.id);
      },
      async until(expression, { inner = false, ms = 5000, what = expression } = {}) {
        const end = Date.now() + ms;
        for (;;) {
          const v = await (inner ? page.inner(expression) : evaluate(expression)).catch(() => null);
          if (v) return v;
          if (Date.now() > end) throw new Error(`Waited in vain for: ${what}`);
          await sleep(20);
        }
      },
      async goto(url) {
        await call('Page.enable');
        await call('Page.navigate', { url });
        await page.until(`location.href.startsWith(${JSON.stringify(url.split('#')[0])}) && document.readyState === 'complete'`);
      },
      move: (x, y, extra = {}) => call('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, ...extra }),
      async click(x, y, extra = {}) {
        await page.move(x, y, extra);
        await call('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', clickCount: 1, ...extra });
        await call('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', clickCount: 1, ...extra });
      },
      async key(key, { code = /^\d$/.test(key) ? `Digit${key}` : /^[a-z]$/i.test(key) ? `Key${key.toUpperCase()}` : key, modifiers = 0, text } = {}) {
        const vk = { Escape: 27, Enter: 13, ArrowDown: 40, ArrowUp: 38, Shift: 16 }[key] ?? key.toUpperCase().charCodeAt(0);
        await call('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, modifiers, text: text ?? (key.length === 1 ? key : undefined) });
        await call('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, modifiers });
      },
      async shot(file, clip) {
        const { data } = await call('Page.captureScreenshot', { format: 'png', ...(clip && { clip: { scale: 1, ...clip } }) });
        writeFileSync(file, Buffer.from(data, 'base64'));
      },
      size: (w, hgt) => call('Emulation.setDeviceMetricsOverride', { width: w, height: hgt, deviceScaleFactor: scale, mobile: false }),
      front: () => call('Page.bringToFront'),
      close: () => send('Target.closeTarget', { targetId }),
    };
    return page;
  }

  const open = async (url) => {
    const { targetId } = await send('Target.createTarget', { url: 'about:blank' });
    const page = await attach(targetId);
    await page.front(); // a tab in the background gets no animation frames
    await sleep(150);
    if (url) await page.goto(url);
    return page;
  };
  const targets = async () => (await send('Target.getTargets')).targetInfos;
  const worker = async () => {
    for (let i = 0; i < 100; i++) {
      const t = (await targets()).find((x) => x.type === 'service_worker' && x.url.endsWith('src/background/sw.js'));
      if (t) { const w = await attach(t.targetId); await w.until("typeof chrome === 'object' && Boolean(chrome.runtime?.id)", { ms: 10000 }); return w; }
      await sleep(100);
    }
    throw new Error('The service worker did not start.');
  };
  await worker();
  return {
    send, open, attach, targets, worker, errors, dir, anki, pid: child.pid,
    async close() {
      await Promise.race([send('Browser.close').catch(() => {}), sleep(3000)]);
      if (child.exitCode === null) { child.kill(); await Promise.race([new Promise((r) => child.on('exit', r)), sleep(3000)]); }
      if (!keep) rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
    },
  };
}
