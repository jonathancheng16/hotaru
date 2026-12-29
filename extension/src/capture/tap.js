import { PcmRing } from '../core/audio.js';

const PROCESSOR_BLOCK = 2048;

/**
 * A node that copies whatever is connected to it into a ring buffer of the last
 * `seconds`. The caller connects sources to `tap.node`.
 *
 * The page may forbid our worklet (CSP) or lack one (plain http), so three ways
 * are tried: the extension's file, the same code from a blob, and finally a
 * ScriptProcessorNode, which needs no file at all.
 *
 * @param {AudioContext} ctx
 * @param {{seconds?:number, workletUrl?:string, force?:'script'|'blob'}} [opts] force: tests only
 */
export async function createTap(ctx, { seconds = 60, workletUrl, force } = {}) {
  const ring = new PcmRing(seconds * ctx.sampleRate, ctx.sampleRate);
  const tap = { node: null, ring, method: '', onBlock: null, flush: async () => {}, close() {} };
  const receive = (samples, frame) => {
    ring.write(samples, frame);
    tap.onBlock?.();
  };

  if (ctx.audioWorklet && workletUrl && force !== 'script') {
    try {
      if (force === 'blob') throw new Error('forced');
      await ctx.audioWorklet.addModule(workletUrl);
      tap.method = 'worklet';
    } catch {
      let blobUrl;
      try {
        const code = await (await fetch(workletUrl)).text();
        blobUrl = URL.createObjectURL(new Blob([code], { type: 'text/javascript' }));
        await ctx.audioWorklet.addModule(blobUrl);
        tap.method = 'worklet-blob';
      } catch { /* fall through to the script processor */ } finally {
        if (blobUrl) URL.revokeObjectURL(blobUrl);
      }
    }
  }

  if (tap.method) {
    const node = new AudioWorkletNode(ctx, 'hotaru-tap', {
      numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [1],
    });
    const waiting = new Map();
    let ticket = 0;
    node.port.onmessage = ({ data }) => {
      if (data.samples) receive(data.samples, data.frame);
      else if (data.flushed !== undefined) waiting.get(data.flushed)?.();
    };
    tap.node = node;
    tap.flush = () => new Promise((resolve) => {
      const id = ++ticket;
      const done = () => { clearTimeout(timer); waiting.delete(id); resolve(); };
      const timer = setTimeout(done, 150); // a suspended context never answers
      waiting.set(id, done);
      node.port.postMessage({ flush: id });
    });
    tap.close = () => { node.port.postMessage('stop'); node.disconnect(); };
  } else {
    const node = ctx.createScriptProcessor(PROCESSOR_BLOCK, 2, 1);
    node.onaudioprocess = (event) => {
      const { inputBuffer } = event;
      const mono = new Float32Array(inputBuffer.length);
      for (let c = 0; c < inputBuffer.numberOfChannels; c++) {
        const channel = inputBuffer.getChannelData(c);
        for (let i = 0; i < mono.length; i++) mono[i] += channel[i] / inputBuffer.numberOfChannels;
      }
      // playbackTime is when this block's *output* is due; its input is older.
      const frame = Math.round(event.playbackTime * ctx.sampleRate) - 2 * PROCESSOR_BLOCK;
      // Blocks are contiguous; small rounding differences must not tear them.
      const joined = Math.abs(frame - ring.end) < PROCESSOR_BLOCK / 2 ? ring.end : frame;
      receive(mono, joined);
    };
    tap.node = node;
    tap.method = 'script-processor';
    tap.flush = () => new Promise((r) => setTimeout(r, (2000 * PROCESSOR_BLOCK) / ctx.sampleRate));
    tap.close = () => { node.onaudioprocess = null; node.disconnect(); };
  }
  // The tap only runs while it leads to the speakers; its output is silence.
  tap.node.connect(ctx.destination);
  return tap;
}
