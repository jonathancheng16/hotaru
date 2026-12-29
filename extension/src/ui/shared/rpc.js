/** Ask the service worker for something. Resolves with the result or throws an Error to show. */
export async function rpc(type, payload = {}) {
  let reply;
  try {
    reply = await chrome.runtime.sendMessage({ ...payload, type });
  } catch (error) {
    const text = String(error?.message ?? error);
    if (/context invalidated/i.test(text) || !globalThis.chrome?.runtime?.id) {
      throw Object.assign(new Error('The extension was updated. Reload this page.'), { stale: true });
    }
    throw error;
  }
  if (!reply) throw new Error('No answer from the extension. Try again.');
  if (!reply.ok) throw new Error(reply.error || 'Something went wrong.');
  return reply.result;
}

export const alive = () => Boolean(globalThis.chrome?.runtime?.id);
