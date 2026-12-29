/**
 * Runs in YouTube's own page (world: MAIN), at document_start. Lists the caption
 * tracks the player knows and hands over caption files.
 *
 * YouTube answers caption requests with an empty file unless the address carries
 * a token its player makes for each video (`pot`) and the player's name (`c`).
 * So we never make up an address: we watch the caption files the player itself
 * loads, reuse the token it prepared, or ask the player to switch the track on
 * for a moment. The token only exists once the video itself plays: not before
 * the start, and not during an ad at the beginning. Then we say `not-ready`.
 */
(() => {
  const CHANNEL = 'hotaru-youtube';
  const mark = Symbol.for('hotaru-youtube-page');
  if (window[mark]) return;
  Object.defineProperty(window, mark, { value: true });

  const pageFetch = window.fetch;
  /** Caption files the player loaded, newest last. @type {{url:URL, body:string}[]} */
  const seen = [];
  const arrivals = new Set(); // called after each new file

  const captionUrl = (address) => {
    try {
      const url = new URL(address, location.href);
      return url.origin === location.origin && url.pathname === '/api/timedtext' ? url : null;
    } catch {
      return null;
    }
  };
  function remember(url, body) {
    if (typeof body !== 'string' || !body.trim()) return;
    seen.push({ url, body });
    if (seen.length > 12) seen.shift();
    arrivals.forEach((check) => check());
  }

  // Watch only: every request and answer passes through unchanged.
  window.fetch = function fetch(...args) {
    const answer = pageFetch.apply(this, args);
    const url = captionUrl(args[0] instanceof Request ? args[0].url : String(args[0]));
    if (url) answer.then((r) => r.clone().text()).then((body) => remember(url, body)).catch(() => {});
    return answer;
  };
  const { open } = XMLHttpRequest.prototype;
  XMLHttpRequest.prototype.open = function (method, address, ...rest) {
    const url = captionUrl(address);
    if (url) {
      this.addEventListener('load', () => {
        try {
          if (this.responseType === '' || this.responseType === 'text') remember(url, this.responseText);
          else if (this.responseType === 'json') remember(url, JSON.stringify(this.response));
          else if (this.responseType === 'arraybuffer') remember(url, new TextDecoder().decode(this.response));
        } catch { /* the page's own business */ }
      });
    }
    return open.call(this, method, address, ...rest);
  };

  const player = () => document.getElementById('movie_player') ?? document.getElementById('shorts-player');

  function response(videoId) {
    let fromPlayer;
    try { fromPlayer = player()?.getPlayerResponse?.(); } catch { /* not ready */ }
    for (const r of [fromPlayer, window.ytInitialPlayerResponse]) {
      if (r?.videoDetails?.videoId === videoId) return r;
    }
    return null;
  }

  const nameOf = (track) => track.name?.simpleText ?? track.name?.runs?.map((r) => r.text).join('') ?? track.languageCode;
  const idOf = (track) => track.vssId || `${track.kind === 'asr' ? 'a' : ''}.${track.languageCode}`;

  function trackList(videoId) {
    const r = response(videoId);
    return r && (r.captions?.playerCaptionsTracklistRenderer?.captionTracks ?? []);
  }

  const sameTrack = (url, videoId, track) => {
    const q = url.searchParams;
    const base = captionUrl(track.baseUrl)?.searchParams;
    return q.get('v') === videoId && !q.get('tlang') && q.get('lang') === track.languageCode
      && (q.get('kind') ?? '') === (track.kind ?? '') && (q.get('name') ?? '') === (base?.get('name') ?? '');
  };
  const loaded = (videoId, track) => seen.findLast((s) => sameTrack(s.url, videoId, track))?.body;

  async function download(url) {
    try {
      const r = await pageFetch.call(window, url, { credentials: 'same-origin', signal: AbortSignal.timeout(6000) });
      const body = r.ok ? await r.text() : '';
      return body.trim() ? body : null;
    } catch {
      return null;
    }
  }

  const OWN = ['lang', 'kind', 'name', 'variant', 'tlang', 'fmt']; // these describe one track, never copy them
  const setting = (name) => { try { return window.ytcfg?.get?.(name); } catch { return undefined; } };

  /** This track's address, completed with what the player added to another one. */
  function completed(videoId, track) {
    const url = captionUrl(track.baseUrl);
    if (!url) return null;
    const example = seen.findLast((s) => s.url.searchParams.get('v') === videoId && s.url.searchParams.has('pot'))?.url
      ?? playerUrls(videoId).find((u) => u.searchParams.has('pot'));
    if (!example) return null;
    for (const [k, v] of example.searchParams) {
      if (!OWN.includes(k) && !url.searchParams.has(k)) url.searchParams.set(k, v);
    }
    // The addresses the player prepares have the token but not its name yet; without it the file is empty.
    if (!url.searchParams.has('c')) url.searchParams.set('c', setting('INNERTUBE_CLIENT_NAME') ?? 'WEB');
    url.searchParams.set('fmt', 'json3');
    return url;
  }

  /** Addresses the player has prepared itself. */
  function playerUrls(videoId) {
    try {
      return (player()?.getAudioTrack?.()?.captionTracks ?? [])
        .map((t) => captionUrl(t.url ?? t.baseUrl))
        .filter((u) => u?.searchParams.get('v') === videoId);
    } catch {
      return [];
    }
  }

  /** An ad, or a video that has not started: the player's captions are not this video's yet. */
  function notStarted() {
    const p = player();
    if (p?.classList?.contains('ad-showing')) return true;
    const state = p?.getPlayerState?.();
    return state === -1 || state === 5;
  }

  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const switched = new Set(); // switching is visible to the viewer, so only once per track

  /** Let the player load the track, then put its own caption setting back. */
  async function throughPlayer(videoId, track) {
    const p = player();
    if (!p?.setOption) return null;
    let before = {};
    try { before = p.getOption('captions', 'track') ?? {}; } catch { /* captions were never on */ }
    try {
      p.loadModule?.('captions');
      const known = () => { try { return p.getOption('captions', 'tracklist', { includeAsr: true }) ?? []; } catch { return []; } };
      for (let i = 0; i < 15 && !known().length; i++) await sleep(100);
      const same = known().find((t) => (t.vss_id ?? t.vssId) === track.vssId)
        ?? known().find((t) => t.languageCode === track.languageCode && (t.kind ?? '') === (track.kind ?? ''));
      // The player loads nothing when the track is already on.
      if (before.languageCode) p.setOption('captions', 'track', {});
      p.setOption('captions', 'track', same ?? { languageCode: track.languageCode, kind: track.kind });
      return await new Promise((resolve) => {
        const check = () => {
          const body = loaded(videoId, track);
          if (body) done(body);
        };
        const done = (body) => { clearTimeout(timer); arrivals.delete(check); resolve(body); };
        const timer = setTimeout(done, 6000, null);
        arrivals.add(check);
        check();
      });
    } finally {
      try { p.setOption('captions', 'track', before.languageCode ? before : {}); } catch { /* leave it */ }
    }
  }

  const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };

  const actions = {
    hello: () => ({ ready: true }),
    tracks({ videoId }) {
      const list = trackList(videoId);
      return {
        ready: list !== null,
        tracks: (list ?? []).map((t) => ({
          id: String(idOf(t)), lang: String(t.languageCode ?? ''), name: String(nameOf(t) ?? ''), auto: t.kind === 'asr',
        })),
      };
    },
    async load({ videoId, trackId }) {
      const track = (trackList(videoId) ?? []).find((t) => idOf(t) === trackId);
      if (!track) fail('no-track', 'YouTube no longer lists that subtitle track.');
      const have = loaded(videoId, track);
      if (have) return { body: have, via: 'seen' };
      let url = completed(videoId, track);
      // The token follows shortly after the video starts.
      for (let i = 0; !url && i < 12 && !notStarted() && player()?.getAudioTrack; i++) {
        await sleep(250);
        url = completed(videoId, track);
      }
      const direct = url && await download(url);
      if (direct) return { body: direct, via: 'address' };
      if (notStarted()) fail('not-ready', 'Subtitles load when the video starts.');
      const key = `${videoId}|${trackId}`;
      if (!switched.has(key)) {
        if (player()?.setOption) switched.add(key);
        const viaPlayer = await throughPlayer(videoId, track);
        if (viaPlayer) return { body: viaPlayer, via: 'player' };
      }
      const plain = captionUrl(track.baseUrl);
      plain?.searchParams.set('fmt', 'json3');
      const last = plain && await download(plain);
      if (last) return { body: last, via: 'plain' };
      return fail('token-needed', 'YouTube sent an empty subtitle file. Turn the subtitles on once in the YouTube player, then try again.');
    },
  };

  document.addEventListener(`${CHANNEL}-ask`, async (event) => {
    let id;
    const tell = (message) => document.dispatchEvent(new CustomEvent(`${CHANNEL}-tell`, { detail: JSON.stringify({ id, ...message }) }));
    try {
      const ask = JSON.parse(event.detail);
      id = ask.id;
      if (!Object.hasOwn(actions, ask.op)) return;
      tell({ result: await actions[ask.op](ask.data ?? {}) });
    } catch (e) {
      tell({ error: { code: e?.code ?? 'youtube-failed', message: String(e?.message ?? e) } });
    }
  });
})();
