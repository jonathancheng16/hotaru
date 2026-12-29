import { pictureRect, toPicture } from './picture.js';

const KEEP = 40;
/** After this many blank pictures in a row, stop hiding the overlays every line. */
const GIVE_UP_AFTER = 3;

/** A replay knows the line's times but not its id. */
const replayId = (startMs, endMs) => `replay:${startMs}-${endMs}`;

const nextFrame = () => new Promise((r) => requestAnimationFrame(r));

/** Everything beside the video in Netflix's player: controls, age rating, subtitles. */
function besideVideo(video) {
  const box = video?.closest('.watch-video, [data-uia="player"]');
  const out = [];
  for (let el = video; box && el !== box; el = el.parentElement) out.push(...[...el.parentElement.children].filter((x) => x !== el));
  return out;
}

// Opacity as well: something inside a hidden element can make itself visible again, but not opaque.
const HIDDEN = { transition: 'none', visibility: 'hidden', opacity: '0' };

/** Default way to hide what we (and the site) draw over the video. */
export function hideKnownOverlays(video) {
  const changed = [];
  for (const el of new Set([...document.querySelectorAll('[data-hotaru-overlay], .player-timedtext'), ...besideVideo(video)])) {
    if (!el.style) continue;
    for (const [name, value] of Object.entries(HIDDEN)) {
      changed.push([el, name, el.style.getPropertyValue(name), el.style.getPropertyPriority(name)]);
      el.style.setProperty(name, value, 'important');
    }
  }
  return () => {
    for (const [el, name, value, priority] of changed) {
      if (value) el.style.setProperty(name, value, priority);
      else el.style.removeProperty(name);
    }
  };
}

/** One still picture per line, for the last 40 lines. */
export class Stills {
  /**
   * @param {{video:HTMLVideoElement, ask:Function, isProtected:()=>boolean, hideOverlays?:()=>(()=>void)}} opts
   */
  constructor({ video, ask, isProtected, hideOverlays = hideKnownOverlays }) {
    Object.assign(this, { video, ask, isProtected, hideOverlays });
    /** A file from another site, which the browser won't let us read. */
    this.unreadable = '';
    /** @type {Map<string, {startMs:number, endMs:number, result:Promise<object>}>} newest last */
    this.kept = new Map();
    this.timer = 0;
    this.blankRun = 0;
  }

  /** Protected and unreadable videos can only be photographed off the screen. */
  fromScreen() {
    return this.isProtected() || this.unreadable === (this.video.currentSrc || null);
  }

  isShowing({ startMs, endMs }) {
    const now = this.video.currentTime * 1000;
    return now >= startMs - 100 && now <= endMs + 400;
  }

  onCueStart(cue) {
    clearTimeout(this.timer);
    this.pending = null;
    if (this.kept.has(cue.id) || (this.fromScreen() && this.blankRun >= GIVE_UP_AFTER)) return;
    // A little into the line: past the cut to a new shot, before the line ends.
    const wait = Math.min((cue.endMs - cue.startMs) * 0.4, 700) / (this.video.playbackRate || 1);
    this.pending = cue;
    this.timer = setTimeout(() => {
      this.pending = null;
      if (this.isShowing(cue)) this.#keep(cue);
    }, wait);
  }

  onCueEnd(cue) {
    if (this.pending?.id !== cue.id) return;
    clearTimeout(this.timer);
    this.pending = null;
    if (this.isShowing(cue)) this.#keep(cue);
  }

  #keep(cue) {
    const result = this.#grab();
    const entry = { startMs: cue.startMs, endMs: cue.endMs, result };
    this.kept.delete(cue.id);
    this.kept.set(cue.id, entry);
    while (this.kept.size > KEEP) this.kept.delete(this.kept.keys().next().value);
    result.then((r) => {
      this.blankRun = r.blank ? this.blankRun + 1 : 0;
      if (!r.image && this.kept.get(cue.id) === entry) this.kept.delete(cue.id);
    });
    return result;
  }

  /** The line's picture: the kept one, or one taken now if the line is on screen. */
  async frame(cue) {
    const kept = this.kept.get(cue.id) ?? this.kept.get(replayId(cue.startMs, cue.endMs));
    if (kept) {
      const result = await kept.result;
      if (result.image) return result;
    }
    if (this.isShowing(cue)) return this.#keep(cue);
    return { blank: false, reason: 'line-not-seen' };
  }

  /** Take a picture during a replay, for a line that has none yet. */
  duringReplay(startMs, endMs) {
    for (const k of this.kept.values()) if (k.startMs === startMs && k.endMs === endMs) return;
    this.#keep({ id: replayId(startMs, endMs), startMs, endMs });
  }

  async #grab() {
    try {
      if (this.fromScreen()) return await this.#fromScreen();
      try {
        return await this.#fromVideo();
      } catch (e) {
        if (e?.name !== 'SecurityError') throw e;
        this.unreadable = this.video.currentSrc;
        return await this.#fromScreen();
      }
    } catch (e) {
      return { blank: false, reason: e?.reason ?? 'picture-failed', message: String(e?.message ?? e) };
    }
  }

  #fromVideo() {
    const { video } = this;
    if (video.readyState < 2 || !video.videoWidth) return { blank: false, reason: 'no-picture-yet' };
    return toPicture(video, { x: 0, y: 0, width: video.videoWidth, height: video.videoHeight });
  }

  async #fromScreen() {
    if (document.visibilityState !== 'visible') return { blank: false, reason: 'tab-not-visible' };
    if (window !== window.top) return { blank: false, reason: 'video-in-frame' };
    const restore = this.hideOverlays(this.video);
    try {
      await nextFrame();
      await nextFrame();
      const rect = pictureRect(this.video.getBoundingClientRect(), this.video.videoWidth, this.video.videoHeight);
      return await this.ask({
        type: 'capture.visible', rect, viewport: { width: innerWidth, height: innerHeight },
      });
    } finally {
      restore?.();
    }
  }

  destroy() {
    clearTimeout(this.timer);
    this.kept.clear();
  }
}
