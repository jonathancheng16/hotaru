import { registerCapture } from './src/capture/background.js';

const handlers = new Map();
const capture = registerCapture({ onMessage: (type, fn) => handlers.set(type, fn) });
chrome.runtime.onMessage.addListener((message, sender, reply) => {
  const handler = message?.target ? undefined : handlers.get(message?.type);
  if (!handler) return undefined;
  handler(message, sender).then((result) => reply({ ok: true, result }), (e) => reply({ ok: false, error: String(e?.message ?? e) }));
  return true;
});
globalThis.clicks = [];
chrome.action.onClicked.addListener(async (tab) => { globalThis.clicks.push(await capture.onActionClicked(tab)); });
