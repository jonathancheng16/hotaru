import { MAX_WIDTH, toPicture } from './picture.js';

const OFFSCREEN = 'src/offscreen/offscreen.html';
/** Chrome allows two screenshots a second. */
const SCREENSHOT_GAP = 520;

const REASONS = {
  click: { state: 'blocked', needsClick: true, reason: 'needs-icon-click', message: 'Click the extension icon once on this tab to record its sound.' },
  held: { state: 'blocked', needsClick: false, reason: 'held-by-another', message: 'Another extension is already recording this tab. Turn off its recording (or the extension) and reload the tab.' },
};

const toOffscreen = async (message) => {
  const reply = await chrome.runtime.sendMessage({ ...message, target: 'offscreen' });
  if (!reply) throw new Error('The recorder page did not answer.');
  if (!reply.ok) throw new Error(reply.error);
  return reply.result;
};

const hasOffscreen = async () =>
  (await chrome.runtime.getContexts({ contextTypes: ['OFFSCREEN_DOCUMENT'] })).length > 0;

let opening = null;
async function ensureOffscreen() {
  if (await hasOffscreen()) return;
  opening ??= chrome.offscreen.createDocument({
    url: OFFSCREEN,
    reasons: ['USER_MEDIA'],
    justification: 'Keeps the last minute of the tab’s sound so a line can be saved without replaying it.',
  }).finally(() => { opening = null; });
  await opening;
}

const arming = new Map();

/** Open the tab's stream, or say what is in the way. Safe to call again and again. */
function armTab(tabId, seconds = 60) {
  if (!arming.has(tabId)) arming.set(tabId, open(tabId, seconds).finally(() => arming.delete(tabId)));
  return arming.get(tabId);
}

async function open(tabId, seconds) {
  if (await hasOffscreen() && (await toOffscreen({ type: 'offscreen.has', tabId }))) return { state: 'armed', needsClick: false };
  let streamId;
  try {
    streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
  } catch (e) {
    const text = String(e?.message ?? e);
    if (/active stream/i.test(text)) return REASONS.held;
    if (/invoked|activeTab|permission/i.test(text)) return REASONS.click;
    return { state: 'blocked', needsClick: false, reason: 'tab-capture-failed', message: text };
  }
  try {
    await ensureOffscreen();
    await toOffscreen({ type: 'offscreen.open', tabId, streamId, seconds });
    return { state: 'armed', needsClick: false };
  } catch (e) {
    return { state: 'blocked', needsClick: true, reason: 'tab-capture-failed', message: String(e?.message ?? e) };
  }
}

let lastShot = 0;
let shots = Promise.resolve();
function screenshot(tab) {
  const result = shots.then(async () => {
    const wait = lastShot + SCREENSHOT_GAP - Date.now();
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    if (!(await chrome.tabs.get(tab.id)).active) return null;
    lastShot = Date.now();
    return chrome.tabs.captureVisibleTab(tab.windowId, { format: 'jpeg', quality: 92 });
  });
  shots = result.catch(() => {});
  return result;
}

async function visible({ rect, viewport, maxWidth = MAX_WIDTH }, sender) {
  const url = await screenshot(sender.tab);
  if (!url) return { blank: false, reason: 'tab-not-visible' };
  const bitmap = await createImageBitmap(await (await fetch(url)).blob());
  const scale = bitmap.width / viewport.width;
  const x = Math.max(0, rect.left * scale);
  const y = Math.max(0, rect.top * scale);
  const width = Math.min(bitmap.width, (rect.left + rect.width) * scale) - x;
  const height = Math.min(bitmap.height, (rect.top + rect.height) * scale) - y;
  if (width < 16 || height < 16) return { blank: false, reason: 'video-not-visible' };
  return toPicture(bitmap, { x, y, width, height }, maxWidth);
}

async function ended({ tabId }) {
  chrome.tabs.sendMessage(tabId, { type: 'capture.ended' }).catch(() => {});
  if (await hasOffscreen() && !(await toOffscreen({ type: 'offscreen.count' }))) {
    await chrome.offscreen.closeDocument().catch(() => {});
  }
}

/**
 * Service-worker half of recording.
 * @param {{onMessage:(type:string, handler:(message:object, sender:chrome.runtime.MessageSender)=>Promise<any>)=>void}} router
 *   Handlers return the plain result; the caller wraps it as {ok, result}.
 * @returns {{onActionClicked(tab:chrome.tabs.Tab):Promise<{used:boolean}>}} call it from
 *   chrome.action.onClicked (and any keyboard command) — the click is what allows tab recording
 */
export function registerCapture({ onMessage }) {
  onMessage('capture.arm', (m, sender) => armTab(sender.tab.id, m.seconds));
  onMessage('capture.ping', () => toOffscreen({ type: 'offscreen.ping' }));
  onMessage('capture.cut', (m, sender) => toOffscreen({ ...m, type: 'offscreen.cut', tabId: sender.tab.id }));
  onMessage('capture.visible', visible);
  onMessage('capture.disarm', async (m, sender) => (await hasOffscreen())
    && toOffscreen({ type: 'offscreen.close', tabId: m.tabId ?? sender.tab.id }));
  onMessage('capture.ended', ended); // from the offscreen document

  return {
    async onActionClicked(tab) {
      try {
        return (await chrome.tabs.sendMessage(tab.id, { type: 'capture.clicked' })) ?? { used: false };
      } catch {
        return { used: false }; // no recorder on this page
      }
    },
  };
}
