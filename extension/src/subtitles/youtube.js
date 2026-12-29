import { createBridge } from './bridge.js';
import { createSource } from './source.js';

/** Id of the video in this address, or ''. */
export function youtubeVideoId(href) {
  const { pathname, searchParams } = new URL(href);
  if (pathname === '/watch') return searchParams.get('v') ?? '';
  return pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{6,})/)?.[1] ?? '';
}

/**
 * YouTube captions, written and automatic. See source.js for the interface and
 * youtube-page.js for how the files are found.
 */
export function createSubtitleSource({ onTracks, onError } = {}) {
  return createSource({
    videoId: () => youtubeVideoId(location.href),
    bridge: createBridge('hotaru-youtube', 'src/subtitles/youtube-page.js'),
    navigationEvents: ['yt-navigate-finish', 'yt-page-data-updated'],
    onTracks,
    onError,
  });
}
