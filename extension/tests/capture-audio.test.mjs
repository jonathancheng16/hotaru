import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PcmRing, OffsetTracker, TimeMap, planCut, assemble, isSilent, fadeEdges, normalize,
  resample, encodeWav, adtsHeader, bytesToBase64, level,
} from '../src/core/audio.js';

const RATE = 8000;

/**
 * A pretend player: sample value = video time / 1000, so every cut sample says
 * which moment of the video it came from.
 */
function player({ keep = 60, latency = 0, jitter = 0 } = {}) {
  const ring = new PcmRing(keep * RATE, RATE);
  const map = new TimeMap();
  let seed = 7;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647 - 0.5) * 2 * jitter;
  const p = {
    ring, map, clock: 100, media: 0, rate: 1, key: 'v',
    anchor() { map.anchor({ clock: p.clock + noise(), media: p.media, rate: p.rate, key: p.key }); },
    play(seconds) {
      p.anchor();
      const step = 0.1;
      for (let done = 0; done < seconds - 1e-9; done += step) {
        const block = new Float32Array(Math.round(step * RATE));
        for (let i = 0; i < block.length; i++) block[i] = (p.media + (i / RATE) * p.rate) / 1000;
        ring.write(block, Math.round((p.clock + latency) * RATE));
        p.clock += step;
        p.media += step * p.rate;
        p.anchor();
      }
    },
    pause(seconds) {
      map.close({ media: p.media });
      ring.write(new Float32Array(Math.round(seconds * RATE)), Math.round((p.clock + latency) * RATE));
      p.clock += seconds;
    },
    seek(to) { map.close({ media: to }); p.media = to; },
    cut(startMs, endMs, opts = {}) {
      const plan = planCut(map, { startMs, endMs, key: p.key, minClock: ring.start / RATE - latency, ...opts });
      const ranges = plan.pieces.map((q) => ({ from: (q.clock0 + latency) * RATE, to: (q.clock1 + latency) * RATE }));
      return { ...plan, samples: assemble(ring, ranges, { joinMs: 0 }) };
    },
  };
  return p;
}
const near = (actual, expected, tol, msg) =>
  assert.ok(Math.abs(actual - expected) <= tol, `${msg ?? ''} expected ${expected} ± ${tol}, got ${actual}`);
const first = (c) => c.samples[0] * 1000;
const last = (c) => c.samples[c.samples.length - 1] * 1000;

test('ring buffer keeps the newest samples and wraps', () => {
  const ring = new PcmRing(10, 10);
  ring.write(Float32Array.from([1, 2, 3, 4, 5, 6, 7]));
  ring.write(Float32Array.from([8, 9, 10, 11, 12, 13]));
  assert.equal(ring.start, 3);
  assert.equal(ring.end, 13);
  assert.deepEqual([...ring.read(3, 13)], [4, 5, 6, 7, 8, 9, 10, 11, 12, 13]);
  assert.deepEqual([...ring.read(1, 5)], [0, 0, 4, 5], 'forgotten samples are silence');
  assert.deepEqual([...ring.read(12, 15)], [13, 0, 0], 'future samples are silence');
});

test('ring buffer: long write, gap, restarted clock', () => {
  const ring = new PcmRing(4, 10);
  ring.write(Float32Array.from([1, 2, 3, 4, 5, 6]), 100);
  assert.deepEqual([ring.start, ring.end], [102, 106]);
  assert.deepEqual([...ring.read(102, 106)], [3, 4, 5, 6]);
  ring.write(Float32Array.from([7]), 108);
  assert.deepEqual([...ring.read(105, 109)], [6, 0, 0, 7]);
  ring.write(Float32Array.from([1, 2]), 0);
  assert.deepEqual([ring.start, ring.end], [0, 2]);
});

test('offset tracker: jitter cancels, drift is followed', () => {
  const t = new OffsetTracker();
  for (let i = 0; i < 600; i++) t.add(i * 0.1, i * 0.1 * 1.0005 + 5 + (i % 2 ? 0.004 : -0.004));
  near(t.toY(5), 5 * 1.0005 + 5, 0.002);
  near(t.toY(55), 55 * 1.0005 + 5, 0.002);
});

test('cut one line from plain playback', () => {
  const p = player();
  p.play(20);
  const c = p.cut(5000, 8000);
  assert.ok(c.complete);
  near(c.samples.length / RATE, 3, 0.001);
  near(first(c), 5, 0.001);
  near(last(c), 8, 0.001);
});

test('noisy clock readings (±8 ms) and a capture delay still cut within 3 ms', () => {
  const p = player({ jitter: 0.008, latency: 0.05 });
  p.play(30);
  for (const at of [3000, 12000, 25000]) near(first(p.cut(at, at + 2000)), at / 1000, 0.003);
});

test('pause in the middle of a line: the pause is not in the clip', () => {
  const p = player();
  p.play(6);
  p.pause(4);
  p.play(6);
  const c = p.cut(5000, 8000);
  assert.ok(c.complete);
  assert.equal(c.pieces.length, 2);
  near(c.samples.length / RATE, 3, 0.002);
  near(first(c), 5, 0.001);
  near(last(c), 8, 0.001);
  near(c.samples[Math.round(1.5 * RATE)] * 1000, 6.5, 0.002);
});

test('sound still leaving at a pause is kept', () => {
  const p = player();
  p.play(6);
  p.pause(3);
  p.map.segments.at(-1).media1 = 5.92; // the clock stopped early…
  p.play(4); // …and continues at 6
  const c = p.cut(5000, 7000);
  assert.ok(c.complete);
  near(c.samples.length / RATE, 2, 0.002);
  near(c.samples[Math.round(0.95 * RATE)] * 1000, 5.95, 0.002);
});

test('seek: unheard lines are missing, heard ones on both sides work', () => {
  const p = player();
  p.play(5);
  p.seek(40);
  p.play(5);
  assert.ok(p.cut(1000, 3000).complete);
  near(first(p.cut(41000, 43000)), 41, 0.001);
  const no = p.cut(20000, 22000);
  assert.equal(no.complete, false);
  assert.equal(no.share, 0);
  const half = p.cut(4000, 6000);
  assert.equal(half.complete, false);
  near(half.share, 0.5, 0.01);
});

test('an unannounced seek is noticed from the clock', () => {
  const p = player();
  p.play(5);
  p.media = 30; // no close()
  p.play(5);
  near(first(p.cut(31000, 32000)), 31, 0.001);
  assert.equal(p.cut(10000, 12000).complete, false);
});

test('a line heard twice comes from the latest complete hearing', () => {
  const p = player();
  p.play(8);
  p.seek(3);
  p.play(2); // hears 3..5 again
  const again = p.cut(3000, 4500);
  assert.ok(again.pieces[0].clock0 > 107.9);
  const whole = p.cut(3000, 7000);
  assert.ok(whole.complete);
  assert.equal(whole.pieces.length, 1, 'the unbroken first hearing wins');
});

test('speed change maps to the right moments', () => {
  const p = player();
  p.play(4);
  p.rate = 2;
  p.play(5); // video 4..14
  p.rate = 1;
  p.play(3);
  const c = p.cut(6000, 10000);
  assert.ok(c.complete);
  assert.equal(c.pieces[0].rate, 2);
  near(c.samples.length / RATE, 2, 0.002, 'four seconds of video at double speed');
  near(first(c), 6, 0.002);
  near(last(c), 10, 0.002);
  const across = p.cut(3000, 5000);
  assert.ok(across.complete);
  near(first(across), 3, 0.002);
  near(last(across), 5, 0.002);
});

test('a stall without an event keeps the line complete', () => {
  const p = player();
  p.play(3);
  p.ring.write(new Float32Array(0.3 * RATE), Math.round(p.clock * RATE));
  p.clock += 0.3;
  p.play(3);
  const c = p.cut(1000, 5000);
  assert.ok(c.complete);
  near(first(c), 1, 0.001);
  near(last(c), 5, 0.002);
});

test('ads and other videos never leak into a cut', () => {
  const p = player();
  p.play(5);
  p.key = 'ad';
  p.media = 0;
  p.play(5);
  p.key = 'v';
  p.media = 5;
  p.play(5);
  const c = p.cut(4000, 7000);
  assert.ok(c.complete);
  near(first(c), 4, 0.001);
  near(last(c), 7, 0.001);
  assert.ok(c.pieces[1].clock0 >= 110 - 1e-6, 'second half is from after the ad');
  p.key = 'other';
  assert.equal(p.cut(4000, 7000).share, 0);
});

test('sound older than the buffer is reported missing', () => {
  const p = player({ keep: 10 });
  p.play(30);
  assert.equal(p.cut(5000, 7000).share, 0);
  assert.ok(p.cut(22000, 24000).complete);
  assert.equal(p.cut(19000, 21000).complete, false);
});

test('padding is used where heard and shortened where not', () => {
  const p = player();
  p.seek(10);
  p.play(5);
  const mid = p.cut(12000, 13000, { padBeforeMs: 250, padAfterMs: 350 });
  near(mid.start, 11.75, 1e-6);
  near(mid.end, 13.35, 1e-6);
  const edge = p.cut(10100, 14800, { padBeforeMs: 250, padAfterMs: 350 });
  assert.ok(edge.complete);
  near(edge.start, 10, 0.001);
  near(edge.end, 15, 0.002);
});

test('joins crossfade; edges fade; silence and loudness', () => {
  const ring = new PcmRing(4000, 1000);
  ring.write(new Float32Array(2000).fill(0.5));
  const joined = assemble(ring, [{ from: 0, to: 500 }, { from: 1000, to: 1500 }]);
  assert.equal(joined.length, 995);
  near(joined[497], 0.5, 1e-6);
  const f = fadeEdges(new Float32Array(1000).fill(1), 1000, 8);
  assert.ok(f[0] < 0.02 && f[999] < 0.02 && f[500] === 1);
  assert.ok(isSilent(new Float32Array(1000), 1000));
  assert.ok(isSilent(new Float32Array(0), 1000));
  assert.ok(!isSilent(Float32Array.from({ length: 1000 }, (_, i) => Math.sin(i) * 0.01), 1000));
  near(level(normalize(new Float32Array(10).fill(0.1)), 1000).peak, 0.8, 1e-6);
  near(level(normalize(new Float32Array(10).fill(0.001)), 1000).peak, 0.02, 1e-6, 'gain is limited');
});

test('resampling keeps pitch and level', () => {
  const from = 48000;
  const tone = Float32Array.from({ length: 9600 }, (_, i) => Math.sin((2 * Math.PI * 1000 * i) / from));
  const out = resample(tone, from, 24000);
  assert.equal(out.length, 4800);
  for (let i = 200; i < 4600; i++) near(out[i], Math.sin((2 * Math.PI * 1000 * i) / 24000), 0.01);
});

test('WAV and ADTS headers', () => {
  const wav = encodeWav(Float32Array.from([0, 1, -1]), 24000);
  const v = new DataView(wav.buffer);
  assert.equal(wav.length, 50);
  assert.equal(String.fromCharCode(...wav.subarray(0, 4)), 'RIFF');
  assert.equal(v.getUint32(24, true), 24000);
  assert.deepEqual([v.getInt16(44, true), v.getInt16(46, true), v.getInt16(48, true)], [0, 32767, -32767]);
  const h = adtsHeader(200, 48000);
  assert.deepEqual([...h.subarray(0, 2)], [0xff, 0xf1]);
  assert.equal((h[2] >> 2) & 15, 3);
  assert.equal(((h[3] & 3) << 11) | (h[4] << 3) | (h[5] >> 5), 207);
  assert.equal(bytesToBase64(Uint8Array.of(1, 2, 3)), 'AQID');
});
