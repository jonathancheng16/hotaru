/**
 * Watches a video and tells the TimeMap which moments are really being played.
 * Runs only on readings of a moving video, so a stuck picture never counts.
 */
export function watchPlayback({ video, map, clock, key }) {
  let previous = null; // last reading
  let runStart = null; // where the current run of playback began

  const stopped = () => video.paused || video.ended || video.seeking || video.readyState < 3;

  function pause() {
    map.close({ media: video.currentTime });
    previous = runStart = null;
  }
  function jump() { // currentTime is already the destination here
    map.close();
    previous = runStart = null;
  }

  function tick() {
    const now = clock();
    if (!(now >= 0)) return jump();
    if (stopped()) return video.seeking ? jump() : pause();
    const media = video.currentTime;
    const rate = video.playbackRate;
    runStart ??= media;
    if (previous && now > previous.clock) {
      const moved = (media - previous.media) / ((now - previous.clock) * rate);
      if (moved > 0.4) {
        map.anchor({ clock: now, media, rate, key: key(), from: runStart });
      }
    }
    if (!previous || now - previous.clock > 0.03) previous = { clock: now, media };
  }

  const events = {
    pause, ended: pause, waiting: pause, seeking: jump, emptied: jump,
    playing: tick, seeked: tick, timeupdate: tick, ratechange: tick,
  };
  for (const [name, fn] of Object.entries(events)) video.addEventListener(name, fn);
  const timer = setInterval(tick, 60);

  return {
    tick,
    stop() {
      clearInterval(timer);
      for (const [name, fn] of Object.entries(events)) video.removeEventListener(name, fn);
      map.close();
    },
  };
}
