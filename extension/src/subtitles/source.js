import { SubtitleError, parseSubtitles } from './parse.js';

/**
 * The part YouTube and Netflix share: notice a new video, list its tracks, load
 * and parse one, and never mix two videos up.
 *
 * Track: { id, lang, name, auto:boolean, note? }
 *
 * @param {object} o
 * @param {()=>string} o.videoId id of the video this page is on, '' when none
 * @param {ReturnType<import('./bridge.js').createBridge>} o.bridge
 * @param {string[]} o.navigationEvents extra events after which to look again
 */
export function createSource({ videoId, bridge, navigationEvents = [], onTracks, onError }) {
  const cache = new Map();
  let current = null; // video id the listing below belongs to
  let listing = null;
  let failed = false;
  let destroyed = false;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  /** The player may need a moment to switch to the new video. */
  async function list(id) {
    let failure = null;
    for (let attempt = 0; attempt < 24 && !destroyed && videoId() === id; attempt++) {
      try {
        const found = await bridge.call('tracks', { videoId: id });
        failure = null;
        if (found.ready && (found.tracks.length || attempt >= 6)) return order(found.tracks);
      } catch (e) {
        failure = e;
        if (e.code === 'no-page-script') break;
      }
      await sleep(attempt < 4 ? 250 : 600);
    }
    if (videoId() !== id || destroyed) throw new SubtitleError('video-changed', 'The video changed.');
    throw failure ?? new SubtitleError('player-not-found', 'The player did not show its subtitle list. Start the video, then reload the page if this stays.');
  }

  /** An ad may come first, or the viewer may not have pressed play yet. Wait for as long as this video is on. */
  async function whenReady(id, trackId) {
    for (;;) {
      try {
        return await bridge.call('load', { videoId: id, trackId }, 25000);
      } catch (e) {
        if (e.code !== 'not-ready') throw e;
      }
      await sleep(700);
      if (destroyed || videoId() !== id) throw new SubtitleError('video-changed', 'The video changed.');
    }
  }

  /** Japanese first, written by a person before automatic. */
  const order = (tracks) => tracks
    .map((t, i) => ({ t, rank: (/^ja\b/i.test(t.lang) ? 0 : 1000) + (t.auto ? 100 : 0) + i / 1000 }))
    .sort((a, b) => a.rank - b.rank)
    .map(({ t }) => t);

  function refresh() {
    const id = videoId();
    if (destroyed || (id === current && !failed)) return listing;
    current = id;
    failed = false;
    if (!id) {
      listing = Promise.resolve([]);
      onTracks?.([], { videoId: '' });
      return listing;
    }
    const mine = (listing = list(id));
    mine.then(
      (tracks) => { if (current === id && !destroyed) onTracks?.(tracks, { videoId: id }); },
      (e) => {
        if (e.code === 'video-changed' || destroyed) return;
        if (current === id) failed = true; // listTracks() may try again
        onError?.(e);
      },
    );
    return mine;
  }

  const onNavigate = () => { if (videoId() !== current) refresh(); };
  const timer = setInterval(onNavigate, 700);
  navigationEvents.forEach((e) => document.addEventListener(e, onNavigate));
  refresh();

  return {
    async listTracks() {
      return refresh();
    },
    /** @returns {Promise<{id:string,startMs:number,endMs:number,text:string,auto:boolean}[]>} */
    async loadTrack(trackId) {
      const id = videoId();
      const track = (await refresh()).find((t) => t.id === trackId);
      if (!track) throw new SubtitleError('no-track', 'That subtitle track does not belong to this video.');
      const cacheKey = `${id}|${trackId}`;
      if (!cache.has(cacheKey)) {
        const loading = whenReady(id, trackId)
          .then(({ body }) => parseSubtitles(body, { auto: track.auto, lang: track.lang }));
        cache.set(cacheKey, loading);
        loading.catch(() => cache.delete(cacheKey));
      }
      const cues = await cache.get(cacheKey);
      if (videoId() !== id) throw new SubtitleError('video-changed', 'The video changed.');
      return cues;
    },
    destroy() {
      destroyed = true;
      clearInterval(timer);
      navigationEvents.forEach((e) => document.removeEventListener(e, onNavigate));
      bridge.destroy();
      cache.clear();
    },
  };
}
