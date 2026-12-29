import { TimeMap, planCut } from '../core/audio.js';
import { CaptureError, pageAudioFor } from './page-audio.js';
import { TabAudio } from './tab-audio.js';
import { watchPlayback } from './playback.js';
import { Stills } from './stills.js';
import { createNetflixPlayer } from '../subtitles/netflix.js';

/**
 * Reasons in status() and cut():
 *   waiting-for-video      no video loaded yet
 *   needs-page-click       Chrome wants one click or key press in the page first (automatic)
 *   needs-icon-click       click the extension icon once on this tab (needsClick is true)
 *   held-by-another        another extension is recording this tab
 *   stream-ended           Chrome or the user stopped the recording; click the icon again
 *   sound-interrupted      the audio device went away; recovering
 *   other-site-media, sound-in-use, output-device   why the page route could not be used
 *   muted, silent, not-heard, ad-playing, replay-failed, interrupted   why a cut has no sound
 */

const KEEP_SECONDS = 60;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Which video is playing, so times from two videos never mix. */
function defaultKey(video, site) {
  let youtubeId = '';
  return () => {
    if (site === 'youtube') {
      const { pathname, searchParams } = new URL(location.href);
      // The miniplayer keeps playing on pages without an id in the address.
      youtubeId = searchParams.get('v') || pathname.match(/^\/(?:shorts|embed|live)\/([\w-]+)/)?.[1] || youtubeId;
      return `youtube:${youtubeId}`;
    }
    if (site === 'netflix') return `netflix:${location.pathname.match(/\/watch\/(\d+)/)?.[1] ?? ''}`;
    return video.currentSrc || video.src;
  };
}

function defaultIsAd(site) {
  if (site === 'youtube') return () => Boolean(document.querySelector('#movie_player.ad-showing, #movie_player.ad-interrupting'));
  if (site === 'netflix') return () => Boolean(document.querySelector('[data-uia="ads-info-container"]'));
  return () => false;
}

const plainPlayer = (video) => ({
  seek: async (ms) => { video.currentTime = ms / 1000; },
  play: () => video.play(),
  pause: async () => video.pause(),
});

/**
 * Records the last minute of a video's sound and cuts lines out of it.
 *
 * @param {object} o
 * @param {HTMLVideoElement} o.video
 * @param {'youtube'|'netflix'|'html5'} o.site
 * @param {(message:object)=>Promise<any>} o.send sends to the service worker
 * @param {(status:object)=>void} [o.onStatus] called when status() changes
 * @param {()=>(()=>void)} [o.hideOverlays] hides our overlays for a screenshot, returns a restore function.
 *   Without it, elements marked `data-hotaru-overlay` are hidden.
 * @param {()=>boolean} [o.isAd] @param {()=>string} [o.mediaKey]
 * @param {{seek(ms:number):Promise<void>, play():Promise<void>, pause():Promise<void>}} [o.player]
 * @param {object} [o.force] tests only
 */
export function createRecorder({ video, site, send, onStatus, hideOverlays, isAd, mediaKey, player, force }) {
  const ask = async (message) => {
    const reply = await send(message);
    if (reply && typeof reply === 'object' && 'ok' in reply) {
      if (!reply.ok) throw new Error(reply.error?.message ?? reply.error ?? 'No answer from the extension');
      return reply.result;
    }
    return reply;
  };
  const extensionUrl = (path) => globalThis.chrome?.runtime?.getURL?.(path);

  isAd ??= defaultIsAd(site);
  mediaKey ??= defaultKey(video, site);
  player ??= site === 'netflix' ? createNetflixPlayer() : plainPlayer(video);
  const key = () => (isAd() ? 'ad:' : '') + mediaKey();

  const map = new TimeMap({ keepSeconds: KEEP_SECONDS + 15 });
  /** @type {import('./tab-audio.js').TabAudio | ReturnType<typeof pageAudioFor> | null} */
  let backend = null;
  let tab = null;
  let destroyed = false;
  let arming = null;
  let protectedMedia = site === 'netflix' || Boolean(video.mediaKeys);
  /** Set once the page route turned out impossible for this video. */
  let pageRefused = '';
  let state = { state: 'off', needsClick: false };

  const watcher = watchPlayback({ video, map, key, clock: () => (backend ? backend.clock() : NaN) });
  const stills = new Stills({ video, ask, hideOverlays, isProtected: () => isProtected() });

  function setState(next) {
    const changed = JSON.stringify(next) !== JSON.stringify(state);
    state = next;
    if (changed && !destroyed) onStatus?.({ ...state });
    return state;
  }

  const isProtected = () => protectedMedia || Boolean(video.mediaKeys);

  /** Encrypted media appeared: stop copying in the page at once and forget it. */
  function onEncrypted() {
    if (protectedMedia) return;
    protectedMedia = true;
    pageAudioFor(video).stop();
    if (backend?.route === 'page') {
      backend = null;
      map.clear();
      setState({ state: 'off', needsClick: false });
    }
    arm();
  }

  function arm() {
    if (destroyed) return Promise.resolve(state);
    arming ??= armOnce().finally(() => { arming = null; });
    return arming;
  }

  async function armOnce() {
    // Only after loading starts do we know whether the video is protected.
    if (site !== 'netflix' && video.readyState < 1) return setState({ state: 'off', needsClick: false, reason: 'waiting-for-video' });

    if (!isProtected() && !pageRefused) {
      const page = pageAudioFor(video);
      try {
        await page.start({ seconds: KEEP_SECONDS, workletUrl: extensionUrl('src/capture/pcm-worklet.js'), force });
        if (destroyed || isProtected()) {
          page.stop();
          if (destroyed) return state;
        } else {
          page.onProblem = (reason) => {
            if (reason !== 'other-site-media') return setState({ ...state, reason: reason ?? undefined });
            page.stop();
            backend = null;
            pageRefused = reason;
            return arm();
          };
          backend = page;
          return setState({ state: 'armed', needsClick: false, route: 'page' });
        }
      } catch (e) {
        const reason = e instanceof CaptureError ? e.reason : 'page-audio-failed';
        if (reason === 'waiting-for-video') return setState({ state: 'off', needsClick: false, reason });
        if (reason === 'needs-page-click') {
          // The click may have come while we were trying: then just try again.
          if (navigator.userActivation?.hasBeenActive) setTimeout(retry, 300);
          else armOnGesture();
          return setState({ state: 'off', needsClick: false, needsPageClick: true, reason, message: e.message });
        }
        pageRefused = reason;
      }
    }

    tab ??= new TabAudio(ask);
    try {
      await tab.start({ seconds: KEEP_SECONDS });
      if (destroyed) return state;
      if (backend !== tab) map.clear();
      backend = tab;
      return setState({ state: 'armed', needsClick: false, route: 'tab' });
    } catch (e) {
      tab.stop();
      if (backend === tab) backend = null;
      return setState({
        state: 'blocked', needsClick: e.needsClick ?? false, reason: e.reason ?? 'tab-capture-failed',
        message: e.message, ...(pageRefused && { pageReason: pageRefused }),
      });
    }
  }

  const GESTURES = ['pointerdown', 'keydown', 'touchend'];
  let listening = false;
  function armOnGesture() {
    if (listening) return;
    listening = true;
    GESTURES.forEach((g) => addEventListener(g, onGesture, true));
  }
  function onGesture() {
    stopGestures();
    setTimeout(arm, 0); // Chrome counts the gesture after this event
  }
  function stopGestures() {
    listening = false;
    GESTURES.forEach((g) => removeEventListener(g, onGesture, true));
  }

  /** Messages from src/capture/background.js. */
  function onRuntimeMessage(message, _sender, reply) {
    if (message?.type === 'capture.clicked') {
      if (backend?.route === 'page') return reply({ used: false });
      arm().then((s) => reply({ used: s.route === 'tab', status: s }));
      return true;
    }
    if (message?.type === 'capture.ended') tabEnded();
  }

  function tabEnded() {
    if (backend?.route !== 'tab') return;
    backend.stop();
    backend = null;
    map.clear();
    setState({ state: 'blocked', needsClick: true, reason: 'stream-ended', message: 'The recording of this tab ended. Click the extension icon to start it again.' });
  }

  const retry = () => { if (state.state !== 'armed') arm(); };
  const retryIfOff = () => { if (state.state === 'off') arm(); };
  const newSource = () => {
    // Another file may be allowed where the last one was not.
    if (backend?.route !== 'page') pageRefused = '';
    retry();
  };
  video.addEventListener('encrypted', onEncrypted);
  video.addEventListener('loadedmetadata', newSource);
  video.addEventListener('playing', retry);
  video.addEventListener('timeupdate', retryIfOff); // the first frame has no event of its own
  globalThis.chrome?.runtime?.onMessage?.addListener(onRuntimeMessage);

  // ------------------------------------------------------------------ cutting

  const plan = (o) => planCut(map, { ...o, key: mediaKey(), minClock: backend.minClock() });
  const playing = () => !video.paused && !video.ended;

  /** Wait until playback reaches `ms`. Resolves to 'reached', or why it did not. */
  async function reach(ms) {
    const wanted = key();
    let last = video.currentTime * 1000;
    let moved = performance.now();
    for (;;) {
      const now = video.currentTime * 1000;
      if (key() !== wanted) return 'interrupted';
      if (now >= ms || video.ended) return 'reached';
      if (video.paused) return 'paused';
      if (now < last - 50 || now > last + 1500) return 'interrupted';
      if (now > last) { last = now; moved = performance.now(); }
      else if (performance.now() - moved > 8000) return 'stalled';
      await sleep(Math.min(40, Math.max(4, (ms - now) / (video.playbackRate || 1))));
    }
  }

  /** Only one replay at a time may move the video. */
  let turn = Promise.resolve();
  function oneAtATime(task) {
    const result = turn.then(task);
    turn = result.catch(() => {});
    return result;
  }

  async function seekTo(ms) {
    await player.seek(ms);
    for (let i = 0; i < 250; i++) {
      if (!video.seeking && Math.abs(video.currentTime * 1000 - ms) < 1500 && video.readyState >= 2) return true;
      await sleep(20);
    }
    return false;
  }

  /** Play [fromMs, toMs] so that it is in the buffer, cut, then put everything back. */
  function playThrough(fromMs, toMs, line, resumeOnly) {
    return oneAtATime(async () => {
      const before = { ms: video.currentTime * 1000, playing: playing(), rate: video.playbackRate };
      try {
        if (!resumeOnly) {
          video.playbackRate = 1;
          if (!(await seekTo(fromMs))) return null;
        }
        await player.play();
        const picture = resumeOnly ? 0 : setTimeout(() => stills.duringReplay(line.startMs, line.endMs),
          Math.max(0, line.startMs - fromMs) + Math.min(700, (line.endMs - line.startMs) * 0.4));
        const how = await reach(toMs + 40);
        clearTimeout(picture);
        watcher.tick();
        if (!before.playing) await player.pause();
        const p = plan(line);
        return p.share > 0.5 || how === 'reached' ? await take(p, resumeOnly ? 'waited' : 'replay') : null;
      } finally {
        if (video.playbackRate !== before.rate) video.playbackRate = before.rate;
        if (!before.playing && playing()) await player.pause();
        await player.seek(before.ms);
        if (before.playing && !playing()) await player.play();
      }
    });
  }

  async function take(p, method) {
    if (!p.pieces.length) return { method: 'none', reason: 'not-heard' };
    const clip = await backend.cut(p.pieces, force?.format ? { force: force.format } : {});
    const rate = p.pieces.find((q) => q.rate !== 1)?.rate;
    const about = {
      startMs: Math.round(p.start * 1000), endMs: Math.round(p.end * 1000), durationMs: clip.durationMs,
      ...(rate && { rate }), ...(!p.complete && { partial: true }),
    };
    if (clip.silent) return { method, silent: true, reason: video.muted || !video.volume ? 'muted' : 'silent', ...about };
    return { method, audio: clip.audio, ...about };
  }

  async function cut({ startMs, endMs, padBeforeMs = 250, padAfterMs = 350, allowReplay = true }) {
    if (!backend) await arm();
    if (!backend) return { method: 'none', reason: state.reason ?? 'not-armed', needsClick: state.needsClick };
    const line = { startMs, endMs, padBeforeMs, padAfterMs };
    const last = Math.min(endMs + padAfterMs, (video.duration || Infinity) * 1000 - 20);
    const inAd = isAd();
    watcher.tick();

    try {
      let p = plan(line);
      let method = 'buffer';
      const now = video.currentTime * 1000;
      const inside = !inAd && now >= startMs - padBeforeMs && now < last;
      if (inside) {
        // Heard from its start up to this moment?
        const soFar = now <= startMs + 80 || plan({ startMs, endMs: Math.min(endMs, now), padBeforeMs: 0, padAfterMs: 0 }).complete;
        if (soFar && playing()) {
          method = 'waited';
          const how = await reach(last);
          watcher.tick();
          p = plan(line);
          if (!p.complete && how === 'paused' && allowReplay) {
            const rest = await playThrough(0, last, line, true);
            if (rest) return rest;
          }
        } else if (soFar && !p.complete && allowReplay) {
          // Paused in the middle of the line: hear the rest, then pause again.
          const rest = await playThrough(0, last, line, true);
          if (rest) return rest;
        }
      }
      if (p.complete || (p.share > 0 && !allowReplay)) return await take(p, method);
      if (!allowReplay) return { method: 'none', reason: 'not-heard' };
      if (inAd) return { method: 'none', reason: 'ad-playing' };
      const again = await playThrough(Math.max(0, startMs - padBeforeMs - 150), last, line, false);
      return again ?? { method: 'none', reason: 'replay-failed' };
    } catch (e) {
      if (/not being recorded|did not answer|Receiving end/i.test(e?.message)) tabEnded();
      if (backend) return { method: 'none', reason: 'cut-failed', message: String(e?.message ?? e) };
      return { method: 'none', reason: state.reason ?? 'not-armed', needsClick: state.needsClick };
    }
  }

  return {
    status: () => ({ ...state }),
    arm,
    cut,
    onCueStart: (cue) => stills.onCueStart(cue),
    onCueEnd: (cue) => stills.onCueEnd(cue),
    frame: (cue) => stills.frame(cue),
    /** Stops recording. The video keeps its sound, and a tab stream stays open for the next video. */
    destroy() {
      destroyed = true;
      stopGestures();
      watcher.stop();
      stills.destroy();
      backend?.stop();
      backend = null;
      video.removeEventListener('encrypted', onEncrypted);
      video.removeEventListener('loadedmetadata', newSource);
      video.removeEventListener('playing', retry);
      video.removeEventListener('timeupdate', retryIfOff);
      globalThis.chrome?.runtime?.onMessage?.removeListener(onRuntimeMessage);
    },
  };
}
