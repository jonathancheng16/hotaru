import {
  adtsHeader, bytesToBase64, encodeWav, fadeEdges, isSilent, normalize, resample,
} from '../core/audio.js';

const AAC_RATES = [48000, 44100];
/** @type {Map<number, Promise<object|null>>} */
const aacConfigs = new Map();

/** The first AAC setup this browser accepts, or null. */
function aacConfig(sampleRate) {
  if (!aacConfigs.has(sampleRate)) {
    aacConfigs.set(sampleRate, (async () => {
      if (typeof AudioEncoder === 'undefined') return null;
      for (const format of ['adts', 'aac']) {
        for (const bitrate of [64000, 96000, 128000]) {
          const config = { codec: 'mp4a.40.2', sampleRate, numberOfChannels: 1, bitrate, aac: { format } };
          try {
            if ((await AudioEncoder.isConfigSupported(config)).supported) return config;
          } catch { /* try the next one */ }
        }
      }
      return null;
    })());
  }
  return aacConfigs.get(sampleRate);
}

async function encodeAac(samples, sampleRate) {
  if (!AAC_RATES.includes(sampleRate)) {
    samples = resample(samples, sampleRate, AAC_RATES[0]);
    sampleRate = AAC_RATES[0];
  }
  const config = await aacConfig(sampleRate);
  if (!config) return null;
  const packets = [];
  let failure = null;
  const encoder = new AudioEncoder({
    output(chunk) {
      const bytes = new Uint8Array(chunk.byteLength);
      chunk.copyTo(bytes);
      if (config.aac.format !== 'adts') packets.push(adtsHeader(bytes.length, sampleRate));
      packets.push(bytes);
    },
    error(e) { failure = e; },
  });
  try {
    encoder.configure(config);
    for (let at = 0; at < samples.length; at += sampleRate) {
      const part = samples.slice(at, at + sampleRate);
      const data = new AudioData({
        format: 'f32-planar', sampleRate, numberOfChannels: 1, numberOfFrames: part.length,
        timestamp: Math.round((at / sampleRate) * 1e6), data: part,
      });
      encoder.encode(data);
      data.close();
    }
    await encoder.flush();
  } catch (e) {
    failure ??= e;
  } finally {
    if (encoder.state !== 'closed') encoder.close();
  }
  if (failure || !packets.length) return null;
  const out = new Uint8Array(packets.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of packets) { out.set(p, at); at += p.length; }
  return out;
}

/**
 * Turn cut samples into a small file for Anki. AAC when the browser can make it,
 * otherwise a 24 kHz WAV. Silent sound is reported, never returned.
 * @param {Float32Array} samples mono; changed in place
 * @returns {Promise<{silent:boolean, audio?:{base64:string,mime:string,ext:string}, durationMs:number}>}
 */
export async function finishClip(samples, sampleRate, { force } = {}) {
  const durationMs = Math.round((samples.length / sampleRate) * 1000);
  if (isSilent(samples, sampleRate)) return { silent: true, durationMs };
  normalize(samples);
  fadeEdges(samples, sampleRate);
  const aac = force === 'wav' ? null : await encodeAac(samples, sampleRate);
  if (aac) return { silent: false, durationMs, audio: { base64: bytesToBase64(aac), mime: 'audio/aac', ext: 'aac' } };
  const rate = Math.min(sampleRate, 24000);
  const wav = encodeWav(resample(samples, sampleRate, rate), rate);
  return { silent: false, durationMs, audio: { base64: bytesToBase64(wav), mime: 'audio/wav', ext: 'wav' } };
}
