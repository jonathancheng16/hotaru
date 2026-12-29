(async () => { try {
  const load = (p) => import(chrome.runtime.getURL(p));
  const [recorder, tab, youtube] = await Promise.all([
    load('src/capture/recorder.js'), load('src/capture/tab-audio.js'), load('src/subtitles/youtube.js'),
  ]);
  globalThis.T = {
    ...recorder, ...tab, youtube,
    send: (m) => chrome.runtime.sendMessage(m),
    video: () => document.querySelector('video'),
    async until(test, ms = 15000) {
      const stop = performance.now() + ms;
      while (!test()) {
        if (performance.now() > stop) throw new Error(`timed out: ${test}`);
        await new Promise((r) => setTimeout(r, 10));
      }
    },
  };
} catch (e) { console.error('harness: ' + e?.stack); } })();
