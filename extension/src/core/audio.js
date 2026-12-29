/**
 * Pure audio helpers: a ring buffer of recent sound, a map from video time to
 * the clock that stamped the sound, cutting, silence detection, fades, WAV/ADTS.
 * No chrome.*, no DOM. Everything is mono Float32 in [-1, 1].
 */

// ---------------------------------------------------------------- ring buffer

/** Keeps the newest `capacity` samples. Positions are absolute frame numbers. */
export class PcmRing {
  /** @param {number} capacity frames kept @param {number} sampleRate */
  constructor(capacity, sampleRate) {
    this.capacity = Math.max(1, Math.floor(capacity));
    this.sampleRate = sampleRate;
    this.data = new Float32Array(this.capacity);
    /** First frame still held. */
    this.start = 0;
    /** Frame after the newest one. */
    this.end = 0;
  }

  /**
   * @param {Float32Array} samples
   * @param {number} [atFrame] absolute frame of samples[0]; a gap is filled with
   *   silence, a step backwards (a restarted clock) empties the buffer first.
   */
  write(samples, atFrame = this.end) {
    if (this.start === this.end) this.start = this.end = atFrame;
    if (atFrame < this.end) this.start = this.end = atFrame;
    if (atFrame - this.end >= this.capacity) this.start = this.end = atFrame;
    while (this.end < atFrame) this.data[this.end++ % this.capacity] = 0;

    let from = 0;
    if (samples.length > this.capacity) {
      from = samples.length - this.capacity;
      this.end += from;
      this.start = this.end;
    }
    let left = samples.length - from;
    while (left > 0) {
      const slot = this.end % this.capacity;
      const n = Math.min(left, this.capacity - slot);
      this.data.set(samples.subarray(from, from + n), slot);
      from += n;
      left -= n;
      this.end += n;
    }
    this.start = Math.max(this.start, this.end - this.capacity);
  }

  /** Copy frames [from, to). Frames that are not held come back as zeros. */
  read(from, to) {
    from = Math.round(from);
    to = Math.max(from, Math.round(to));
    const out = new Float32Array(to - from);
    let f = Math.max(from, this.start);
    const stop = Math.min(to, this.end);
    while (f < stop) {
      const slot = f % this.capacity;
      const n = Math.min(stop - f, this.capacity - slot);
      out.set(this.data.subarray(slot, slot + n), f - from);
      f += n;
    }
    return out;
  }

  clear() {
    this.start = this.end;
  }
}

// -------------------------------------------------------- clock offset helper

const median = (values) => {
  const v = [...values].sort((a, b) => a - b);
  const m = v.length >> 1;
  return v.length % 2 ? v[m] : (v[m - 1] + v[m]) / 2;
};

/**
 * Relates two clocks from noisy paired readings: y ≈ x * slope + offset.
 * The offset is the median of nearby readings, so jitter and slow drift both
 * cancel out.
 */
export class OffsetTracker {
  constructor(slope = 1, { keepSeconds = 90, near = 12 } = {}) {
    this.slope = slope;
    this.keepSeconds = keepSeconds;
    this.near = near;
    /** @type {{x:number, offset:number}[]} */
    this.readings = [];
  }

  add(x, y) {
    this.readings.push({ x, offset: y - x * this.slope });
    const oldest = x - this.keepSeconds;
    if (this.readings[0].x < oldest - 10) {
      this.readings = this.readings.filter((r) => r.x >= oldest);
    }
  }

  /** Offset around x, from the `near` readings on each side of it. */
  offsetAt(x) {
    const r = this.readings;
    if (!r.length) return NaN;
    let lo = 0;
    let hi = r.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (r[mid].x < x) lo = mid + 1;
      else hi = mid;
    }
    // Near either end, slide the window so it still holds enough readings.
    const width = this.near * 2;
    const from = Math.max(0, Math.min(lo - this.near, r.length - width));
    return median(r.slice(from, from + width).map((e) => e.offset));
  }

  toY(x) {
    return x * this.slope + this.offsetAt(x);
  }
}

// ------------------------------------------------- video time <-> audio clock

/**
 * Remembers which stretch of the audio clock held which stretch of the video.
 * One segment is one unbroken run of playback: a pause, seek, stall, ad or speed
 * change ends it. All values are seconds.
 *
 * Segment: { key, rate, media0, media1, open, track:OffsetTracker }
 *   `key` names the video (and is different during ads), so a time in one video
 *   can never return sound from another.
 */
export class TimeMap {
  constructor({ keepSeconds = 75, jumpSeconds = 0.12 } = {}) {
    this.keepSeconds = keepSeconds;
    this.jumpSeconds = jumpSeconds;
    this.segments = [];
  }

  get current() {
    const last = this.segments[this.segments.length - 1];
    return last && last.open ? last : null;
  }

  /**
   * Playback is running at `media`. Starts a segment when needed; `from` is where
   * that run of playback began, if it was a moment ago.
   */
  anchor({ clock, media, rate = 1, key = '', from }) {
    let seg = this.current;
    let media0 = media;
    if (seg) {
      const expected = (clock - seg.track.offsetAt(clock)) * seg.rate;
      const jumped = Math.abs(media - expected) > this.jumpSeconds * Math.max(1, rate);
      if (seg.key !== key || seg.rate !== rate || jumped) {
        // After a short stall or a speed change the video itself is continuous,
        // so the new segment takes over exactly where the old one stopped.
        const step = media - seg.media1;
        if (seg.key === key && step >= 0 && media <= expected + this.jumpSeconds && step < 0.5 * Math.max(1, rate)) {
          media0 = seg.media1;
        }
        this.close();
        seg = null;
      }
    }
    if (!seg) {
      if (from !== undefined && from <= media0 && media - from < 0.6 * Math.max(1, rate)) media0 = from;
      // A pause stops the video's clock at once, but sound already on its way out
      // still plays (up to 0.1 s); after the pause the clock steps past it. That
      // sound is in the buffer right behind the pause, so it belongs to the
      // segment before.
      const before = this.segments[this.segments.length - 1];
      const step = before ? media0 - before.media1 : 0;
      if (before?.key === key && step > 0 && step < 0.25) before.media1 = media0;
      seg = {
        key, rate, media0, media1: media, open: true,
        // clock = media / rate + offset, looked up by clock
        track: new OffsetTracker(1, { keepSeconds: this.keepSeconds }),
      };
      this.segments.push(seg);
    }
    // x is the clock; the stored offset is clock - media/rate.
    seg.track.readings.push({ x: clock, offset: clock - media / rate });
    if (seg.track.readings.length > 2000) seg.track.readings.splice(0, 1000);
    seg.media1 = Math.max(seg.media1, media);
    this.#prune(clock);
  }

  /** Playback stopped. `media` is the last video time that was really played. */
  close({ media } = {}) {
    const seg = this.current;
    if (!seg) return;
    // Trust a small step past the last anchor; a large one is a seek target.
    if (media !== undefined && media > seg.media1 && media - seg.media1 < 0.6 * seg.rate) {
      seg.media1 = media;
    }
    seg.open = false;
  }

  /** Audio-clock time at which `media` was heard in this segment. */
  clockAt(seg, media) {
    const r = seg.track.readings;
    let c = media / seg.rate + r[r.length - 1].offset;
    for (let i = 0; i < 3; i++) c = media / seg.rate + seg.track.offsetAt(c);
    return c;
  }

  #prune(clock) {
    const oldest = clock - this.keepSeconds;
    while (this.segments.length > 1) {
      const s = this.segments[0];
      const last = s.track.readings[s.track.readings.length - 1];
      if (last.x >= oldest) break;
      this.segments.shift();
    }
  }

  clear() {
    this.segments = [];
  }

  /**
   * Which stretches of the audio clock hold video time [start, end)?
   * @param {{key?:string, minClock?:number}} [opts] minClock: oldest sound held
   * @returns {{pieces:{media0:number,media1:number,clock0:number,clock1:number,rate:number}[],
   *   gaps:{from:number,to:number}[], covered:number}}
   */
  cover(start, end, { key = '', minClock = -Infinity } = {}) {
    const EPS = 0.004;
    const usable = [];
    this.segments.forEach((seg, order) => {
      if (seg.key !== key) return;
      let from = seg.media0;
      if (minClock > -Infinity) {
        const c0 = this.clockAt(seg, from);
        if (c0 < minClock) from += (minClock - c0) * seg.rate;
      }
      if (seg.media1 - from > EPS && from < end && seg.media1 > start) {
        usable.push({ seg, from, to: seg.media1, order });
      }
    });

    const pieces = [];
    const gaps = [];
    let at = start;
    while (end - at > EPS) {
      const here = usable.filter((u) => u.from <= at + EPS && u.to > at + EPS);
      if (here.length) {
        // Best: reaches the end, then normal speed, then most recently heard.
        here.sort((a, b) =>
          (Math.min(b.to, end) - Math.min(a.to, end))
          || (Math.abs(a.seg.rate - 1) - Math.abs(b.seg.rate - 1))
          || (b.order - a.order));
        const { seg, to } = here[0];
        const stop = Math.min(to, end);
        pieces.push({
          media0: at, media1: stop, rate: seg.rate,
          clock0: this.clockAt(seg, at), clock1: this.clockAt(seg, stop),
        });
        at = stop;
      } else {
        const next = usable.filter((u) => u.from > at).sort((a, b) => a.from - b.from)[0];
        const stop = next ? Math.min(next.from, end) : end;
        gaps.push({ from: at, to: stop });
        at = stop;
      }
    }
    return { pieces, gaps, covered: pieces.reduce((n, p) => n + p.media1 - p.media0, 0) };
  }
}

/**
 * Decide what can be cut for a line. Padding is taken only where it was heard;
 * the line itself must be complete, give or take `slack` seconds.
 * @returns {{complete:boolean, share:number, pieces:Array, start:number, end:number}}
 *   share: how much of the line itself (without padding) is held, 0..1
 */
export function planCut(map, { startMs, endMs, padBeforeMs = 0, padAfterMs = 0, key = '', minClock, slack = 0.08 }) {
  const a = startMs / 1000;
  const b = Math.max(a + 0.001, endMs / 1000);
  const a0 = Math.max(0, a - padBeforeMs / 1000);
  const b0 = b + padAfterMs / 1000;
  const { pieces, gaps } = map.cover(a0, b0, { key, minClock });

  let from = a0;
  let to = b0;
  let missing = 0;
  for (const g of gaps) {
    // A gap touching the padding shortens the padding, never the line.
    if (g.from < a) from = Math.max(from, Math.min(g.to, a));
    if (g.to > b) to = Math.min(to, Math.max(g.from, b));
    missing += Math.max(0, Math.min(g.to, b) - Math.max(g.from, a));
  }
  const kept = [];
  for (const p of pieces) {
    const m0 = Math.max(p.media0, from);
    const m1 = Math.min(p.media1, to);
    if (m1 - m0 < 0.002) continue;
    kept.push({
      ...p, media0: m0, media1: m1,
      clock0: p.clock0 + (m0 - p.media0) / p.rate,
      clock1: p.clock1 - (p.media1 - m1) / p.rate,
    });
  }
  return {
    complete: missing <= slack && kept.length > 0,
    share: Math.max(0, 1 - missing / (b - a)),
    pieces: kept,
    start: kept.length ? kept[0].media0 : a,
    end: kept.length ? kept[kept.length - 1].media1 : a,
  };
}

/** Read the pieces out of the ring and join them with short crossfades. */
export function assemble(ring, frameRanges, { joinMs = 5 } = {}) {
  const parts = frameRanges.map(({ from, to }) => ring.read(from, to)).filter((p) => p.length);
  if (parts.length <= 1) return parts[0] ?? new Float32Array(0);
  const wanted = Math.round((joinMs / 1000) * ring.sampleRate);
  const joins = parts.slice(1).map((p, i) => Math.min(wanted, parts[i].length >> 1, p.length >> 1));
  const total = parts.reduce((n, p) => n + p.length, 0) - joins.reduce((n, j) => n + j, 0);
  const out = new Float32Array(total);
  let pos = 0;
  parts.forEach((part, i) => {
    const join = i ? joins[i - 1] : 0;
    pos -= join;
    for (let k = 0; k < part.length; k++) {
      if (k < join) {
        const w = (k + 1) / (join + 1);
        out[pos + k] = out[pos + k] * (1 - w) + part[k] * w;
      } else {
        out[pos + k] = part[k];
      }
    }
    pos += part.length;
  });
  return out;
}

// ------------------------------------------------------------------ measuring

/** Loudest 20 ms window (RMS) and peak. */
export function level(samples, sampleRate) {
  const win = Math.max(1, Math.round(sampleRate * 0.02));
  let peak = 0;
  let loudest = 0;
  for (let i = 0; i < samples.length; i += win) {
    const stop = Math.min(samples.length, i + win);
    let sum = 0;
    for (let k = i; k < stop; k++) {
      const v = samples[k];
      sum += v * v;
      const abs = v < 0 ? -v : v;
      if (abs > peak) peak = abs;
    }
    loudest = Math.max(loudest, sum / (stop - i));
  }
  return { peak, rms: Math.sqrt(loudest) };
}

/** True when nothing in the clip is audible (below about -66 dBFS). */
export function isSilent(samples, sampleRate, threshold = 0.0005) {
  return samples.length === 0 || level(samples, sampleRate).rms < threshold;
}

/** Fade both ends in place, so a cut never clicks. */
export function fadeEdges(samples, sampleRate, ms = 8) {
  const n = Math.min(Math.round((ms / 1000) * sampleRate), samples.length >> 1);
  for (let i = 0; i < n; i++) {
    const w = 0.5 - 0.5 * Math.cos((Math.PI * (i + 0.5)) / n);
    samples[i] *= w;
    samples[samples.length - 1 - i] *= w;
  }
  return samples;
}

/**
 * Bring a quiet clip up in place. The page's volume slider changes what we
 * record, so a line heard at 10 % volume would otherwise be nearly inaudible.
 */
export function normalize(samples, { target = 0.8, maxGain = 20 } = {}) {
  let peak = 0;
  for (const v of samples) peak = Math.max(peak, Math.abs(v));
  if (!peak) return samples;
  const gain = Math.min(target / peak, maxGain);
  if (gain > 1.05 || peak > 1) for (let i = 0; i < samples.length; i++) samples[i] *= gain;
  return samples;
}

/** Band-limited resampling (Hann-windowed sinc). For short clips only. */
export function resample(samples, fromRate, toRate) {
  if (fromRate === toRate) return samples;
  const ratio = fromRate / toRate;
  const cutoff = Math.min(1, toRate / fromRate) * 0.95;
  const half = Math.ceil(16 / cutoff);
  const out = new Float32Array(Math.max(1, Math.round(samples.length / ratio)));
  for (let i = 0; i < out.length; i++) {
    const centre = i * ratio;
    const first = Math.ceil(centre - half);
    const last = Math.floor(centre + half);
    let sum = 0;
    let weight = 0;
    for (let k = first; k <= last; k++) {
      const d = k - centre;
      const x = Math.PI * d * cutoff;
      const w = (x === 0 ? 1 : Math.sin(x) / x) * (0.5 + 0.5 * Math.cos((Math.PI * d) / (half + 1)));
      weight += w;
      if (k >= 0 && k < samples.length) sum += samples[k] * w;
    }
    out[i] = sum / weight;
  }
  return out;
}

// ----------------------------------------------------------------- containers

/** 16-bit mono WAV file. */
export function encodeWav(samples, sampleRate) {
  const bytes = new Uint8Array(44 + samples.length * 2);
  const view = new DataView(bytes.buffer);
  const ascii = (at, text) => { for (let i = 0; i < text.length; i++) bytes[at + i] = text.charCodeAt(i); };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + samples.length * 2, true);
  ascii(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  ascii(36, 'data');
  view.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const v = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(44 + i * 2, Math.round(v * 32767), true);
  }
  return bytes;
}

const ADTS_RATES = [96000, 88200, 64000, 48000, 44100, 32000, 24000, 22050, 16000, 12000, 11025, 8000];

/** 7-byte ADTS header for one AAC-LC packet of `payload` bytes. */
export function adtsHeader(payload, sampleRate, channels = 1) {
  const rate = ADTS_RATES.indexOf(sampleRate);
  if (rate < 0) throw new Error(`AAC has no sample rate ${sampleRate}`);
  const size = payload + 7;
  return Uint8Array.of(
    0xff, 0xf1,
    (1 << 6) | (rate << 2) | (channels >> 2),
    ((channels & 3) << 6) | (size >> 11),
    (size >> 3) & 0xff,
    ((size & 7) << 5) | 0x1f,
    0xfc,
  );
}

export function bytesToBase64(bytes) {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(text);
}
