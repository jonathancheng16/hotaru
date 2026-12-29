/*
 * Runs in every page as soon as it starts. Content scripts can't be modules, so this only
 * reserves an early place for our keys and then loads main.js, once the page is ready.
 * Frames inside a page load it only when the pointer enters them.
 */
(() => {
  if (globalThis.hotaruHooks) return;
  const hooks = globalThis.hotaruHooks = { key: null };
  const onKey = (e) => {
    const used = e.isTrusted && hooks.key?.(e);
    if (used) {
      if (used !== 'typing') e.preventDefault(); // typing in our own form
      e.stopImmediatePropagation();
    }
  };
  // First on window, so a player's own shortcuts don't also react while our popup is open.
  for (const type of ['keydown', 'keyup', 'keypress']) addEventListener(type, onKey, true);

  const load = () => import(chrome.runtime.getURL('src/content/main.js')).then((m) => m.start(hooks)).catch(() => {});
  if (!/html/.test(document.contentType)) return;
  // A page or frame without Japanese needs nothing of ours, so it only gets this file.
  const JA = /[\u3041-\u30ff\u3400-\u9fff]/;
  const video = /(^|\.)(youtube|netflix)\.com$/.test(location.hostname);
  /** Japanese in the first 20k characters of text, so a huge page costs little. */
  const hasJapanese = () => {
    if (!document.body) return false;
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n, size = 0; size < 20000 && (n = walk.nextNode());) { if (JA.test(n.data)) return true; size += n.data.length; }
    return false;
  };
  // Only the element's own text, so a pointer over a large container costs nothing. composedPath reaches into open shadow roots.
  const onJapanese = (e) => { for (let n = e.composedPath()[0]?.firstChild, i = 0; n && i < 64; n = n.nextSibling, i++) if (n.nodeType === 3 && JA.test(n.data)) return true; return false; };
  /** Other sites' videos get our subtitles only when that is switched on. */
  const otherVideo = async () => {
    if (!document.querySelector('video')) return false;
    const { settings } = await chrome.storage.local.get('settings').catch(() => ({}));
    return Boolean(settings?.video?.otherSites && settings.video.enabled !== false);
  };
  if (window === top) {
    let loaded = false;
    // Messages that come before main.js is ready wait here; main.js answers them when it starts.
    hooks.early = [];
    const go = () => {
      if (loaded) return;
      loaded = true;
      removeEventListener('pointerover', over, true);
      document.removeEventListener('visibilitychange', shown);
      globalThis.navigation?.removeEventListener('navigatesuccess', moved);
      load().then(() => { for (const [, , reply] of hooks.early ?? []) reply(); hooks.early = null; }); // if main.js could not start
    };
    const over = (e) => { if (onJapanese(e)) go(); };
    const check = async (waits) => {
      if (loaded) return;
      if (video || hasJapanese() || await otherVideo()) { go(); return; }
      hooks.skipped = true;
      if (waits.length) setTimeout(() => check(waits.slice(1)), waits[0]);
    };
    addEventListener('pointerover', over, { capture: true, passive: true });
    chrome.runtime.onMessage.addListener((m, sender, reply) => {
      // Not page.zoom: Chrome reports that for any new page, and main.js asks for the zoom itself.
      if (!hooks.early || !/^(page|video)\./.test(m?.type ?? '') || m.type === 'page.zoom') return undefined;
      hooks.early.push([m, sender, reply]);
      go();
      return true; // keeps reply open until main.js answers
    });
    // Single-page apps can show Japanese long after the first checks.
    const shown = () => { if (document.visibilityState === 'visible') check([]); };
    const moved = () => check([1000, 4000]);
    document.addEventListener('visibilitychange', shown);
    globalThis.navigation?.addEventListener('navigatesuccess', moved);
    const begin = () => check([1000, 2000, 4000, 8000, 15000]);
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', begin, { once: true });
    else begin();
  } else {
    let entered = false;
    const stop = () => { removeEventListener('pointerover', inside, true); load(); };
    const inside = async (e) => {
      if (video || onJapanese(e)) { stop(); return; }
      if (entered) return;
      entered = true; // the whole frame is looked through once
      if (hasJapanese() || await otherVideo()) stop();
    };
    addEventListener('pointerover', inside, { capture: true, passive: true });
  }
})();
