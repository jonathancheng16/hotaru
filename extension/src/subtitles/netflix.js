import { createBridge } from './bridge.js';
import { createSource } from './source.js';

export function netflixVideoId(href) {
  return new URL(href).pathname.match(/\/watch\/(\d+)/)?.[1] ?? '';
}

const newBridge = () => createBridge('hotaru-netflix', 'src/subtitles/netflix-page.js');

/** Netflix text subtitles. See source.js for the interface. */
export function createSubtitleSource({ onTracks, onError } = {}) {
  return createSource({ videoId: () => netflixVideoId(location.href), bridge: newBridge(), onTracks, onError });
}

/**
 * Moves playback through Netflix's own player: setting video.currentTime breaks it.
 * Errors carry a `code` such as 'player-not-found'.
 */
export function createNetflixPlayer() {
  let bridge;
  const call = (op, data) => (bridge ??= newBridge()).call(op, data, 4000);
  return {
    seek: (ms) => call('seek', { ms: Math.max(0, Math.round(ms)) }),
    play: () => call('play'),
    pause: () => call('pause'),
    destroy: () => { bridge?.destroy(); bridge = undefined; },
  };
}
