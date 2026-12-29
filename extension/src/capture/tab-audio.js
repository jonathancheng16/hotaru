import { CaptureError } from './page-audio.js';

/**
 * Sound of the whole tab, recorded by the offscreen document (see
 * src/offscreen/offscreen.js). This side keeps the video's timing and knows how
 * our clock relates to the offscreen document's.
 */
export class TabAudio {
  /** @param {(message:object)=>Promise<any>} ask sends to the service worker, resolves to the result */
  constructor(ask) {
    this.route = 'tab';
    this.ask = ask;
    this.active = false;
    this.since = 0;
    this.seconds = 60;
    /** @type {{at:number, trip:number, offset:number}[]} */
    this.pings = [];
  }

  async start({ seconds = 60 } = {}) {
    const state = await this.ask({ type: 'capture.arm', seconds });
    if (state.state !== 'armed') throw Object.assign(new CaptureError(state.reason, state.message), { needsClick: state.needsClick });
    if (this.active) return;
    this.seconds = seconds;
    await this.#sync(5);
    this.since = performance.now() / 1000;
    this.active = true;
  }

  /** Learn the difference between the two documents' clocks; the fastest round trip is the most exact. */
  async #sync(times) {
    for (let i = 0; i < times; i++) {
      const sent = performance.now();
      const there = await this.ask({ type: 'capture.ping' });
      const back = performance.now();
      this.pings.push({ at: back, trip: back - sent, offset: there - (sent + back) / 2 });
    }
    const fresh = performance.now() - 120000;
    this.pings = this.pings.filter((p) => p.at > fresh).slice(-40);
  }

  get offset() {
    return this.pings.reduce((best, p) => (p.trip < best.trip ? p : best)).offset;
  }

  clock() {
    return this.active ? performance.now() / 1000 : NaN;
  }

  minClock() {
    return Math.max(this.since, performance.now() / 1000 - this.seconds + 0.5);
  }

  async cut(pieces, opts) {
    if (performance.now() - this.pings[this.pings.length - 1].at > 20000) await this.#sync(3);
    const shift = this.offset / 1000;
    return this.ask({
      type: 'capture.cut',
      pieces: pieces.map((p) => ({ from: p.clock0 + shift, to: p.clock1 + shift })),
      ...opts,
    });
  }

  /** The tab stream is left open on purpose: reopening it would need another click. */
  stop() {
    this.active = false;
  }
}
