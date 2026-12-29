import { assemble } from '../core/audio.js';
import { createTap } from './tap.js';
import { finishClip } from './encode.js';

/**
 * Copies the sound of an ordinary, unprotected video inside the page.
 *
 * The one real danger here is a silent page: once a video feeds Web Audio, its
 * sound only comes out through our graph, for good. So everything that can fail
 * is done first, and the video is touched last, only when the context is running.
 */

/** One per video, for the life of the page: a video can only be connected once. */
const known = new WeakMap();

export class CaptureError extends Error {
  /** @param {string} reason short code, listed in recorder.js */
  constructor(reason, message = reason) {
    super(message);
    this.reason = reason;
  }
}

const isFile = (src) => /^https?:/.test(src);

/**
 * Sound from another site without CORS comes out of Web Audio as pure silence,
 * so such a video must never be connected.
 * @returns {Promise<'yes'|'no'|'unknown'>} 'unknown' until the video has shown a frame
 */
export async function isForeign(video) {
  const src = video.currentSrc || video.src;
  if (!isFile(src)) return src || video.srcObject ? 'no' : 'unknown'; // blob: is the page's own stream
  if (new URL(src).origin !== location.origin) return video.crossOrigin === null ? 'yes' : 'no';
  // Same address, but it may have been redirected elsewhere. Reading a drawn
  // frame back proves it was not. Before the first frame nothing is drawn, which
  // proves nothing: the pixel is then still transparent.
  if (video.readyState < 2) return 'unknown';
  if (video.videoWidth) {
    try {
      const g = new OffscreenCanvas(1, 1).getContext('2d');
      g.drawImage(video, 0, 0, 1, 1);
      return g.getImageData(0, 0, 1, 1).data[3] ? 'no' : 'unknown';
    } catch {
      return 'yes';
    }
  }
  try { // sound only
    const r = await fetch(src, { mode: 'same-origin', headers: { Range: 'bytes=0-0' } });
    r.body?.cancel();
    return 'no';
  } catch {
    return 'yes';
  }
}

async function runningWithin(ctx, ms) {
  if (ctx.state === 'running') return true;
  await Promise.race([ctx.resume().catch(() => {}), new Promise((r) => setTimeout(r, ms))]);
  return ctx.state === 'running';
}

/** A second, invisible player for `src` that copies everything the video does. */
function playAlongside(video, src) {
  const audio = new Audio(src);
  const follow = () => {
    audio.volume = video.volume;
    audio.muted = video.muted;
    audio.playbackRate = video.playbackRate;
    if (Math.abs(audio.currentTime - video.currentTime) > 0.12) audio.currentTime = video.currentTime;
    if (video.paused || video.seeking || video.readyState < 3) audio.pause();
    else if (audio.paused) audio.play().catch(() => {});
  };
  const events = ['play', 'playing', 'pause', 'waiting', 'seeking', 'seeked', 'ratechange', 'volumechange', 'timeupdate', 'ended'];
  events.forEach((e) => video.addEventListener(e, follow));
  follow();
  return {
    src,
    stop() {
      events.forEach((e) => video.removeEventListener(e, follow));
      audio.pause();
      audio.removeAttribute('src');
    },
  };
}

class PageAudio {
  constructor(video) {
    this.route = 'page';
    this.video = video;
    this.ctx = null;
    this.tap = null;
    this.source = null;
    this.kind = '';
    this.active = false;
    this.onProblem = null;
  }

  async start({ seconds, workletUrl, force }) {
    const { video } = this;
    if (this.active && this.ctx.state === 'running') return;
    const foreign = await isForeign(video);
    if (foreign === 'unknown') throw new CaptureError('waiting-for-video', 'The video has not started yet.');
    if (foreign === 'yes') {
      throw new CaptureError('other-site-media', 'This video comes from another site, so its sound can only be recorded through the extension icon.');
    }
    this.ctx ??= new AudioContext({ latencyHint: 'interactive' });
    if (!(await runningWithin(this.ctx, 250))) {
      throw new CaptureError('needs-page-click', 'Chrome lets us record after the first click or key press on this page.');
    }
    if (video.sinkId && this.ctx.sinkId !== video.sinkId) {
      try {
        await this.ctx.setSinkId(video.sinkId);
      } catch {
        if (!this.source) throw new CaptureError('output-device', 'This video plays on a device we cannot follow.');
      }
    }
    this.tap ??= await createTap(this.ctx, { seconds, workletUrl, force: force?.tap });
    if (!this.source) this.#connect();
    this.source.connect(this.tap.node);
    this.active = true;
  }

  #connect() {
    const { ctx, video } = this;
    try {
      const source = ctx.createMediaElementSource(video);
      source.connect(ctx.destination); // straight after, so nothing is missed
      this.source = source;
      this.kind = 'element';
      ctx.addEventListener('statechange', () => this.#keepSounding());
      for (const e of ['loadedmetadata', 'playing']) video.addEventListener(e, () => this.#checkNewFile());
      return;
    } catch {
      // The page or another extension already owns this video's sound.
    }
    this.kind = 'stream';
    this.source = this.#streamSource();
    if (!this.source) {
      this.kind = '';
      throw new CaptureError('sound-in-use', 'Another program on this page already uses the video sound.');
    }
    // A new source file gives new tracks.
    video.addEventListener('playing', () => {
      if (this.kind !== 'stream' || this.track?.readyState === 'live') return;
      const next = this.#streamSource();
      if (!next) return;
      this.source.disconnect();
      this.source = next;
      if (this.active) next.connect(this.tap.node);
    });
  }

  /** A copy of the sound that leaves the original playing as it was. */
  #streamSource() {
    try {
      const stream = this.video.captureStream();
      stream.getVideoTracks().forEach((t) => t.stop());
      [this.track] = stream.getAudioTracks();
      return this.track ? this.ctx.createMediaStreamSource(new MediaStream([this.track])) : null;
    } catch {
      return null;
    }
  }

  /** The video is only audible while the context runs: restart it if it stops. */
  async #keepSounding() {
    const { ctx } = this;
    if (ctx.state === 'running' || ctx.state === 'closed' || this.reviving) return;
    this.reviving = true;
    this.onProblem?.('sound-interrupted');
    const wake = () => ctx.resume().catch(() => {});
    const events = ['pointerdown', 'keydown'];
    events.forEach((e) => addEventListener(e, wake, true));
    while (ctx.state !== 'running') {
      wake();
      await new Promise((r) => setTimeout(r, 300));
    }
    events.forEach((e) => removeEventListener(e, wake, true));
    this.reviving = false;
    this.onProblem?.(null);
  }

  /**
   * The page gave a connected video a file from another site: from now on our
   * graph gets silence, and a video can't be disconnected again. So play that
   * file's sound through a second player that follows the video.
   */
  async #checkNewFile() {
    const { video } = this;
    const src = video.currentSrc;
    if (this.standIn?.src === src) return;
    this.standIn?.stop();
    this.standIn = null;
    if ((await isForeign(video)) !== 'yes' || video.currentSrc !== src || this.standIn) return;
    this.standIn = playAlongside(video, src);
    this.onProblem?.('other-site-media');
  }

  /** Audio clock in seconds, or NaN while nothing is being recorded. */
  clock() {
    return this.active && !this.standIn && this.ctx.state === 'running' ? this.ctx.currentTime : NaN;
  }

  minClock() {
    const { ring } = this.tap;
    return ring.start / ring.sampleRate;
  }

  async cut(pieces, opts) {
    await this.tap.flush();
    const { ring } = this.tap;
    // The tap stamps sound with the same clock clock() reads, so no shift is needed.
    const samples = assemble(ring, pieces.map((p) => ({ from: p.clock0 * ring.sampleRate, to: p.clock1 * ring.sampleRate })));
    return finishClip(samples, ring.sampleRate, opts);
  }

  /** Stop copying and forget the sound. The video stays audible. */
  stop() {
    if (!this.active) return;
    this.active = false;
    this.source.disconnect(this.tap.node);
    this.tap.ring.clear();
    this.onProblem = null;
  }
}

/** @returns {PageAudio} the video's one and only connection */
export function pageAudioFor(video) {
  if (!known.has(video)) known.set(video, new PageAudio(video));
  return known.get(video);
}
