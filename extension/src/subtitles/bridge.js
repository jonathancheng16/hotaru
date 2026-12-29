import { SubtitleError } from './parse.js';

/**
 * Asks our small page-world script a question and waits for the answer.
 * Both sides only pass JSON text, and everything that comes back is treated as
 * untrusted: the page could forge it, so it is used as text and times only.
 *
 * @param {string} channel @param {string} scriptPath used only if the manifest did not load the script
 */
export function createBridge(channel, scriptPath) {
  let ticket = 0;
  // Several bridges can share a channel. Each must only take the answers to its own questions.
  const own = Math.random().toString(36).slice(2, 10);
  let ready = null;
  const listeners = new Set();
  const waiting = new Map();

  function onTell(event) {
    let message;
    try { message = JSON.parse(event.detail); } catch { return; }
    if (message.id === undefined) return listeners.forEach((fn) => fn(message));
    waiting.get(message.id)?.(message);
  }
  document.addEventListener(`${channel}-tell`, onTell);

  function post(op, data, timeout) {
    return new Promise((resolve, reject) => {
      const id = `${own}-${++ticket}`;
      const finish = (fn, value) => { clearTimeout(timer); waiting.delete(id); fn(value); };
      const timer = setTimeout(() => finish(reject, new SubtitleError('no-answer', 'The page did not answer. Reload the page and try again.')), timeout);
      waiting.set(id, (m) => (m.error
        ? finish(reject, new SubtitleError(m.error.code, m.error.message))
        : finish(resolve, m.result)));
      document.dispatchEvent(new CustomEvent(`${channel}-ask`, { detail: JSON.stringify({ id, op, data }) }));
    });
  }

  /** Normally the manifest has put the script there already. */
  async function ensure() {
    try {
      return await post('hello', null, 400);
    } catch {
      const url = globalThis.chrome?.runtime?.getURL?.(scriptPath);
      if (!url) throw new SubtitleError('no-page-script', 'Our page script is missing.');
      const script = document.createElement('script');
      script.src = url;
      await new Promise((resolve, reject) => {
        script.onload = resolve;
        script.onerror = () => reject(new SubtitleError('no-page-script', 'The page did not let our script load.'));
        (document.head ?? document.documentElement).append(script);
      }).finally(() => script.remove());
      return post('hello', null, 2000);
    }
  }

  return {
    async call(op, data, timeout = 8000) {
      ready ??= ensure().catch((e) => { ready = null; throw e; });
      await ready;
      return post(op, data, timeout);
    },
    onEvent(fn) { listeners.add(fn); },
    destroy() {
      document.removeEventListener(`${channel}-tell`, onTell);
      listeners.clear();
    },
  };
}
