/** Subtitles of an ordinary <video> with <track> elements, with the interface of src/subtitles/source.js. */
export function createSubtitleSource({ video, onTracks }) {
  let destroyed = false;
  const list = () => [...video.textTracks].filter((t) => /^(subtitles|captions)$/.test(t.kind));
  const describe = (t, i) => ({ id: String(i), lang: t.language || '', name: t.label || t.language || `Track ${i + 1}`, auto: false });
  const tracks = () => list().map(describe).sort((a, b) => Number(/^ja\b/i.test(b.lang)) - Number(/^ja\b/i.test(a.lang)));
  const tell = () => { if (!destroyed) onTracks?.(tracks(), { videoId: video.currentSrc }); };
  video.textTracks.addEventListener('addtrack', tell);
  video.addEventListener('loadedmetadata', tell);
  queueMicrotask(tell);
  /** modes before we touched them */
  const before = new Map();
  return {
    listTracks: async () => tracks(),
    async loadTrack(id) {
      const track = list()[Number(id)];
      if (!track) throw new Error('That subtitle track is gone.');
      if (!before.has(track)) before.set(track, track.mode);
      if (track.mode === 'disabled') track.mode = 'hidden';
      for (let i = 0; i < 100 && !track.cues?.length; i++) await new Promise((r) => setTimeout(r, 50));
      return [...track.cues ?? []].map((c, i) => ({
        id: `${id}:${i}:${Math.round(c.startTime * 1000)}`, startMs: Math.round(c.startTime * 1000), endMs: Math.round(c.endTime * 1000),
        text: (c.getCueAsHTML?.().textContent ?? c.text).trim(), auto: false,
      })).filter((c) => c.text && c.endMs > c.startMs);
    },
    /** Hide the browser's own subtitles while ours show. */
    hideNative(hide) {
      if (hide) for (const t of list()) if (t.mode === 'showing') { if (!before.has(t)) before.set(t, 'showing'); t.mode = 'hidden'; }
      if (!hide) for (const [track, mode] of before) if (mode === 'showing') track.mode = mode;
    },
    destroy() {
      destroyed = true;
      video.textTracks.removeEventListener('addtrack', tell);
      video.removeEventListener('loadedmetadata', tell);
      for (const [track, mode] of before) track.mode = mode;
    },
  };
}
