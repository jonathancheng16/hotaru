import { OffsetTracker, PcmRing, assemble } from '../core/audio.js';
import { finishClip } from '../capture/encode.js';

/**
 * Holds one open sound stream per recorded tab, plays it back (Chrome mutes a
 * recorded tab) and keeps its last minute. Times in messages are seconds on this
 * document's performance.now() clock.
 *
 * Recording reads the stream's own blocks, because Chrome stamps those with the
 * moment they were captured. The same sound through Web Audio arrives 25 to 60 ms
 * late, by a different amount each time, so that path is for listening only.
 */

/** @type {Map<number, {stream:MediaStream, ctx:AudioContext, recording:Recording}>} */
const sessions = new Map();

class Recording {
  /** @param {MediaStreamTrack} track */
  constructor(track, seconds) {
    this.track = track;
    this.seconds = seconds;
    /** @type {PcmRing|null} */
    this.ring = null;
    this.clock = new OffsetTracker(); // capture stamp -> ring position, both in seconds
    this.done = this.#run();
  }

  async #run() {
    const reader = new MediaStreamTrackProcessor({ track: this.track }).readable.getReader();
    for (;;) {
      const { value: block, done } = await reader.read();
      if (done) return;
      const { sampleRate, numberOfFrames: length, numberOfChannels: channels } = block;
      const stamp = block.timestamp / 1e6;
      const mono = new Float32Array(length);
      const plane = new Float32Array(length);
      for (let c = 0; c < channels; c++) {
        block.copyTo(plane, { planeIndex: c, format: 'f32-planar' });
        for (let i = 0; i < length; i++) mono[i] += plane[i] / channels;
      }
      block.close();
      if (this.ring?.sampleRate !== sampleRate) {
        this.ring = new PcmRing(this.seconds * sampleRate, sampleRate);
        this.clock = new OffsetTracker();
      }
      const { ring, clock } = this;
      // Blocks normally follow on; a real hole in time is kept as a hole.
      const expected = clock.readings.length ? clock.toY(stamp) * sampleRate : ring.end;
      const at = expected - ring.end > sampleRate * 0.05 ? Math.round(expected) : ring.end;
      ring.write(mono, at);
      clock.add(stamp, at / sampleRate);
    }
  }

  async cut(pieces) {
    // The newest sound may still be on its way here.
    const newest = Math.max(...pieces.map((p) => p.to));
    for (let i = 0; i < 40 && !(this.ring && this.clock.toY(newest) * this.ring.sampleRate <= this.ring.end); i++) {
      await new Promise((r) => setTimeout(r, 15));
    }
    const { ring, clock } = this;
    if (!ring) return { samples: new Float32Array(0), sampleRate: 48000 };
    const frame = (t) => Math.round(clock.toY(t) * ring.sampleRate);
    return { samples: assemble(ring, pieces.map((p) => ({ from: frame(p.from), to: frame(p.to) }))), sampleRate: ring.sampleRate };
  }
}

async function open({ tabId, streamId, seconds }) {
  close({ tabId });
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { mandatory: { chromeMediaSource: 'tab', chromeMediaSourceId: streamId } },
  });
  // From here on the tab itself is mute, so play it back before anything else.
  const ctx = new AudioContext({ latencyHint: 'interactive' });
  ctx.createMediaStreamSource(stream).connect(ctx.destination);
  ctx.addEventListener('statechange', () => { if (ctx.state !== 'running' && ctx.state !== 'closed') ctx.resume(); });
  const [track] = stream.getAudioTracks();
  const session = { stream, ctx, recording: new Recording(track.clone(), seconds) };
  sessions.set(tabId, session);
  track.addEventListener('ended', () => {
    if (sessions.get(tabId) !== session) return;
    close({ tabId });
    chrome.runtime.sendMessage({ type: 'capture.ended', tabId });
  });
  try {
    if (ctx.state !== 'running') await ctx.resume();
  } catch (e) {
    close({ tabId }); // gives the tab its own sound back
    throw e;
  }
}

function close({ tabId }) {
  const session = sessions.get(tabId);
  if (!session) return;
  sessions.delete(tabId);
  session.recording.track.stop();
  session.stream.getTracks().forEach((t) => t.stop());
  session.ctx.close();
}

async function cut({ tabId, pieces, force }) {
  const session = sessions.get(tabId);
  if (!session) throw new Error('This tab is not being recorded.');
  const { samples, sampleRate } = await session.recording.cut(pieces);
  return finishClip(samples, sampleRate, { force });
}

const actions = {
  'offscreen.open': open,
  'offscreen.close': close,
  'offscreen.cut': cut,
  'offscreen.has': async ({ tabId }) => sessions.has(tabId),
  'offscreen.count': async () => sessions.size,
  'offscreen.ping': async () => performance.now(),
};

chrome.runtime.onMessage.addListener((message, sender, reply) => {
  if (message?.target !== 'offscreen' || sender.id !== chrome.runtime.id || sender.tab) return undefined;
  const action = actions[message.type];
  if (!action) return undefined;
  Promise.resolve().then(() => action(message)).then(
    (result) => reply({ ok: true, result }),
    (e) => reply({ ok: false, error: String(e?.message ?? e) }),
  );
  return true;
});
