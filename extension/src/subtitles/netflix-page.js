/**
 * Runs in Netflix's own page (world: MAIN), at document_start. Reads the list of
 * text subtitles from data the player already has, and moves playback through the
 * player. It looks at subtitle tracks only: nothing about keys, licences or the
 * picture and sound is read or changed.
 *
 * Netflix documents none of this, so each step checks what it finds and fails
 * with a clear code instead of guessing.
 */
(() => {
  const CHANNEL = 'hotaru-netflix';
  const mark = Symbol.for('hotaru-netflix-page');
  if (window[mark]) return;
  Object.defineProperty(window, mark, { value: true });

  const MAX_FILE = 4_000_000;
  /** movie id -> track id -> { lang, name, urls:string[], image:boolean } */
  const movies = new Map();
  /** Subtitle files the player loaded, newest last. */
  const files = [];
  const arrivals = new Set();
  const fail = (code, message) => { throw Object.assign(new Error(message), { code }); };

  // ---- what the player was told about subtitles

  const TEXT_FORMATS = [/^imsc/i, /imsc/i, /webvtt/i, /dfxp|ttml|simplesdh/i];

  function urlsOf(downloadable) {
    const out = [];
    for (const u of Array.isArray(downloadable?.urls) ? downloadable.urls : []) out.push(typeof u === 'string' ? u : u?.url);
    out.push(...Object.values(downloadable?.downloadUrls ?? {}));
    return out.filter((u) => typeof u === 'string' && u.startsWith('https://'));
  }

  function noteTracks(movieId, tracks) {
    const known = movies.get(String(movieId)) ?? new Map();
    movies.set(String(movieId), known);
    for (const t of tracks) {
      if (!t || t.isNoneTrack || t.isForcedNarrative) continue;
      const id = String(t.new_track_id ?? t.trackId ?? t.id ?? '');
      if (!id) continue;
      const kinds = Object.entries(t.ttDownloadables ?? {});
      const urls = [];
      for (const wanted of TEXT_FORMATS) {
        for (const [name, d] of kinds) if (wanted.test(name) && !d?.isImage) urls.push(...urlsOf(d));
      }
      const old = known.get(id);
      known.set(id, {
        lang: String(t.language ?? t.bcp47 ?? old?.lang ?? ''),
        name: String(t.languageDescription ?? t.displayName ?? old?.name ?? ''),
        captions: /caption/i.test(t.rawTrackType ?? ''),
        urls: urls.length ? [...new Set(urls)] : old?.urls ?? [],
        image: kinds.length > 0 && !urls.length,
      });
    }
    arrivals.forEach((check) => check());
  }

  /** The list sits near the top of the player's playback description. */
  function scan(value, depth = 0) {
    if (!value || typeof value !== 'object' || depth > 4) return;
    if (Array.isArray(value.timedtexttracks)) {
      if (value.movieId !== undefined) noteTracks(value.movieId, value.timedtexttracks);
      return;
    }
    for (const child of Object.values(value)) scan(child, depth + 1);
  }
  const { parse } = JSON;
  JSON.parse = function (text, ...rest) {
    const value = parse.call(this, text, ...rest);
    try {
      if (typeof text === 'string' && text.includes('"timedtexttracks"')) scan(value);
    } catch { /* never disturb the page */ }
    return value;
  };

  // ---- subtitle files on their way to the player

  const maybeSubtitle = (address) => {
    try {
      const url = new URL(address, location.href);
      return /(?:^|\.)nflxvideo\.net$/.test(url.hostname) && !url.pathname.includes('/range/');
    } catch {
      return false;
    }
  };
  const looksLikeSubtitles = (start) => /^\s*(?:\ufeff)?(?:WEBVTT|<\?xml|<(?:\w+:)?tt[\s>])/.test(start.slice(0, 300));
  function noteFile(body) {
    if (typeof body !== 'string' || !looksLikeSubtitles(body)) return;
    // Which film and language it is for. A file for the next episode may arrive early, so the address counts too.
    const lang = /\sxml:lang=["']([\w-]+)/.exec(body.slice(0, 3000))?.[1] ?? '';
    files.push({ at: performance.now(), body, lang, page: location.pathname });
    if (files.length > 6) files.shift();
    arrivals.forEach((check) => check());
  }
  const { open } = XMLHttpRequest.prototype;
  XMLHttpRequest.prototype.open = function (method, address, ...rest) {
    if (maybeSubtitle(address)) {
      this.addEventListener('load', () => {
        try {
          if (this.responseType === '' || this.responseType === 'text') noteFile(this.responseText);
          else if (this.responseType === 'arraybuffer' && this.response.byteLength < MAX_FILE) {
            // Much of what comes from here is not text: look at the start before decoding it all.
            const start = new Uint8Array(this.response, 0, Math.min(1200, this.response.byteLength));
            if (looksLikeSubtitles(new TextDecoder().decode(start))) noteFile(new TextDecoder().decode(this.response));
          }
        } catch { /* the page's own business */ }
      });
    }
    return open.call(this, method, address, ...rest);
  };
  const pageFetch = window.fetch;
  window.fetch = function fetch(...args) {
    const answer = pageFetch.apply(this, args);
    if (maybeSubtitle(args[0] instanceof Request ? args[0].url : String(args[0]))) {
      answer.then((r) => {
        const size = Number(r.headers.get('content-length') ?? 0);
        if (size < MAX_FILE && !/^(?:video|audio)\//.test(r.headers.get('content-type') ?? '')) return r.clone().text().then(noteFile);
      }).catch(() => {});
    }
    return answer;
  };

  // ---- the player

  function player(videoId) {
    const api = window.netflix?.appContext?.state?.playerApp?.getAPI?.()?.videoPlayer;
    if (!api) return null;
    const sessions = [...(api.getAllPlayerSessionIds?.() ?? [])];
    // Previews have sessions as well; the film's own starts with "watch".
    const watching = sessions.filter((s) => String(s).startsWith('watch'));
    const list = (watching.length ? watching : sessions).map((s) => api.getVideoPlayerBySessionId?.(s)).filter(Boolean);
    const match = videoId && list.find((p) => String(p.getMovieId?.() ?? '') === videoId);
    return match || list[list.length - 1] || null;
  }
  const needPlayer = (videoId) => player(videoId)
    ?? fail('player-not-found', 'Netflix’s player was not found. Start the video; if this stays, Netflix has changed its page.');

  const listed = (p) => {
    try { return [...(p?.getTimedTextTrackList?.() ?? [])]; } catch { return []; }
  };
  const idOf = (t) => String(t?.new_track_id ?? t?.trackId ?? t?.id ?? '');

  const arrival = (test, ms) => new Promise((resolve) => {
    const check = () => {
      const value = test();
      if (value) done(value);
    };
    const done = (value) => { clearTimeout(timer); arrivals.delete(check); resolve(value); };
    const timer = setTimeout(done, ms, null);
    arrivals.add(check);
    check();
  });

  async function download(urls) {
    for (const url of urls.slice(0, 3)) {
      try {
        const r = await pageFetch.call(window, url, { signal: AbortSignal.timeout(6000) });
        const body = r.ok ? await r.text() : '';
        if (body.trim()) return body;
      } catch { /* next server */ }
    }
    return null;
  }

  /** The address may name the series while the player names the episode. */
  function described(videoId) {
    const own = playing(videoId);
    return new Map([...(behind(videoId) ? [] : movies.get(own) ?? []), ...(movies.get(videoId) ?? [])]);
  }

  function playing(videoId) {
    try { return String(player(videoId)?.getMovieId?.() ?? ''); } catch { return ''; /* not ready */ }
  }

  /**
   * On the next episode the address can change before the player does. When the address's own video has
   * been described and the player still names another, the player's tracks belong to the one just left.
   */
  const behind = (videoId) => movies.has(videoId) && !['', videoId].includes(playing(videoId));

  /**
   * The player keeps each subtitle track with its file addresses. Look for this one among the player's
   * own objects. Only a track with this id is used; everything else is passed over.
   */
  function inPlayer(videoId, trackId) {
    const until = performance.now() + 200;
    const queue = [player(videoId), window.netflix?.appContext?.state?.playerApp, window.netflix?.player].filter(Boolean);
    const met = new Set(queue);
    for (let i = 0; i < queue.length && i < 60000; i++) {
      if (i % 500 === 0 && performance.now() > until) break;
      const o = queue[i];
      try {
        const plain = (name) => Object.getOwnPropertyDescriptor(o, name)?.value;
        if ([plain('trackId'), plain('new_track_id'), plain('id')].includes(trackId)) {
          const kinds = Object.values(plain('ttDownloadables') ?? {}).filter((d) => !d?.isImage);
          const urls = [...kinds, { urls: plain('urls'), downloadUrls: plain('downloadUrls') }].flatMap(urlsOf);
          if (urls.length) return [...new Set(urls)];
        }
        const inner = o instanceof Map ? [...o.values()] : Object.entries(Object.getOwnPropertyDescriptors(o))
          .filter(([name, d]) => 'value' in d && !/drm|licen[sc]e|crypto|mediaKey/i.test(name)).map(([, d]) => d.value);
        for (const v of inner) {
          if (!v || typeof v !== 'object' || met.has(v) || v === window || v instanceof Node || v instanceof ArrayBuffer || ArrayBuffer.isView(v)) continue;
          met.add(v);
          queue.push(v);
        }
      } catch { /* closed to us */ }
    }
    return [];
  }

  const switched = new Set(); // switching is visible to the viewer, so only once per track

  const actions = {
    hello: () => ({ ready: true }),

    tracks({ videoId }) {
      const known = described(videoId);
      const out = new Map();
      for (const [id, t] of known) out.set(id, t);
      for (const t of behind(videoId) ? [] : listed(player(videoId))) {
        const id = idOf(t);
        if (!id || t.isNoneTrack || t.isForcedNarrative) continue;
        const old = out.get(id);
        out.set(id, {
          lang: String(t.bcp47 ?? t.language ?? old?.lang ?? ''),
          name: String(t.displayName ?? t.languageDescription ?? old?.name ?? ''),
          captions: /caption/i.test(t.rawTrackType ?? '') || old?.captions,
          image: old?.image ?? Boolean(t.isImageBased),
        });
      }
      return {
        ready: out.size > 0,
        // Picture subtitles stay in the list, marked, so that we can say why they are not shown.
        tracks: [...out].map(([id, t]) => ({
          id, lang: t.lang, name: t.name + (t.captions && !/\[|CC/.test(t.name) ? ' [CC]' : ''), auto: false, ...(t.image && { image: true }),
        })),
      };
    },

    async load({ videoId, trackId }) {
      const urls = () => described(videoId).get(trackId)?.urls ?? [];
      const direct = await download(urls()) ?? await download(inPlayer(videoId, trackId));
      if (direct) return { body: direct, via: 'address' };

      // Not described yet: Netflix fills a track in when it is switched on.
      const p = needPlayer(videoId);
      const wanted = listed(p).find((t) => idOf(t) === trackId);
      if (!wanted || !p.setTimedTextTrack) fail('no-track', 'Netflix no longer lists that subtitle track.');
      const before = p.getTimedTextTrack?.();
      const already = Boolean(before) && idOf(before) === trackId;
      const base = (lang) => String(lang ?? '').toLowerCase().split('-')[0];
      const mine = already && files.findLast((f) => f.page === location.pathname && f.lang && base(f.lang) === base(wanted.bcp47 ?? wanted.language));
      if (mine) return { body: mine.body, via: 'seen' };

      const key = `${videoId}|${trackId}`;
      // Numbers only, so a screenshot of the message tells us which step failed.
      const details = () => `(Details: films ${movies.size}, addresses ${urls().length}, files ${files.length}, tracks ${listed(p).length}, on ${already ? 'yes' : 'no'})`;
      const noFile = () => fail('no-file', `Netflix did not hand over this subtitle file. Choose this language in the Netflix player, then try again. ${details()}`);
      if (switched.has(key)) noFile();
      switched.add(key);
      const since = performance.now();
      try {
        // Choosing the track that is already on loads nothing, so leave it for a moment.
        const other = already && (listed(p).find((t) => t.isNoneTrack) ?? listed(p).find((t) => idOf(t) !== trackId));
        if (other) await p.setTimedTextTrack(other);
        await p.setTimedTextTrack(wanted);
        const found = await arrival(() => {
          if (urls().length) return { urls: urls() };
          const file = files.findLast((f) => f.at >= since);
          return file && { body: file.body };
        }, 8000);
        const body = found?.body ?? (found && await download(found.urls));
        if (body) return { body, via: 'player' };
      } finally {
        if (before && !already) await p.setTimedTextTrack(before);
      }
      return noFile();
    },

    seek({ ms }) {
      const p = needPlayer();
      if (!p.seek) fail('cannot-seek', 'Netflix’s player no longer allows moving to a time.');
      p.seek(ms);
      return {};
    },
    play: () => { needPlayer().play(); return {}; },
    pause: () => { needPlayer().pause(); return {}; },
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
      tell({ error: { code: e?.code ?? 'netflix-failed', message: String(e?.message ?? e) } });
    }
  });
})();
