/**
 * Audio-thread half of the tap: mixes the input to mono and posts it in blocks,
 * each stamped with the context frame of its first sample. Its own output stays
 * silent. Loaded with audioWorklet.addModule from tap.js.
 */
class HotaruTap extends AudioWorkletProcessor {
  constructor() {
    super();
    this.size = 2048;
    this.block = new Float32Array(this.size);
    this.used = 0;
    this.first = 0;
    this.running = true;
    this.port.onmessage = ({ data }) => {
      if (data === 'stop') this.running = false;
      else if (data && data.flush !== undefined) {
        this.send();
        this.port.postMessage({ flushed: data.flush });
      }
    };
  }

  send() {
    if (!this.used) return;
    const samples = this.block.slice(0, this.used);
    this.port.postMessage({ frame: this.first, samples }, [samples.buffer]);
    this.used = 0;
  }

  process(inputs) {
    const channels = inputs[0];
    const n = channels.length ? channels[0].length : 128;
    if (this.used + n > this.size) this.send();
    if (!this.used) this.first = currentFrame;
    const at = this.used;
    if (channels.length === 1) this.block.set(channels[0], at);
    else if (channels.length) {
      const left = channels[0];
      const right = channels[1];
      for (let i = 0; i < n; i++) this.block[at + i] = (left[i] + right[i]) * 0.5;
    } else this.block.fill(0, at, at + n);
    this.used += n;
    return this.running;
  }
}
registerProcessor('hotaru-tap', HotaruTap);
