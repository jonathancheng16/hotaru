import { inRange } from '../core/frequency.js';
import { h, sheet } from '../ui/shared/dom.js';
import { icon } from '../ui/shared/icons.js';
import { createRecorder } from '../capture/recorder.js';
import { createNetflixPlayer } from '../subtitles/netflix.js';
import { counts, guessSense, surfaceFurigana, wordToMine, hasJapanese } from './text.js';
import { describeMissing, describeResult, lostNotice, soundNotice } from './cards.js';
import { cueAt, neighbour } from './cues.js';
import { overlayCss } from './overlay-css.js';
import { createVideoCount } from './video-count.js';
import { createLooked } from './rest-known.js';
import { pickTrack, remember } from '../subtitles/pick.js';

const RESUME_MS = 260;
/** Loading failures that can pass by themselves, for instance once the viewer turns the player's captions on. */
const PASSING = new Set(['token-needed', 'no-answer', 'empty', 'no-file']);

/** Netflix shows the title only together with its controls, so remember it. Address -> title. */
const netflixTitle = new Map();
function noteNetflixTitle() {
  const el = document.querySelector('[data-uia="video-title"]');
  if (!el) return;
  // "Rikuoh", "E1" and "Episode 1" are separate elements with nothing between them.
  const parts = el.children.length ? [...el.childNodes].map((n) => n.textContent.trim()).filter(Boolean) : [el.textContent.trim()];
  if (parts.join('')) netflixTitle.set(location.pathname, parts.join(' '));
}

const SITES = {
  'youtube.com': {
    kind: 'youtube', z: 58,
    video: () => document.querySelector('#movie_player video, #shorts-player video'),
    box: (v) => v.closest('.html5-video-player') ?? v.parentElement,
    source: async (o) => (await import('../subtitles/youtube.js')).createSubtitleSource(o),
    // The same ids the subtitle source uses, so that the two can be compared.
    id: () => new URLSearchParams(location.search).get('v') ?? location.pathname.match(/^\/(?:shorts|embed|live)\/([\w-]{6,})/)?.[1] ?? location.pathname,
    ad: (v) => Boolean(v.closest('.ad-showing,.ad-interrupting')),
    title: () => document.title.replace(/^\(\d+\)\s*/, '').replace(/ - YouTube$/, ''),
    link(ms) {
      const v = new URLSearchParams(location.search).get('v');
      return v ? `https://www.youtube.com/watch?v=${encodeURIComponent(v)}&t=${Math.floor(ms / 1000)}s` : location.href;
    },
  },
  'netflix.com': {
    kind: 'netflix', z: 2147483000,
    video: () => (location.pathname.startsWith('/watch') ? document.querySelector('video') : null),
    box: (v) => v.closest('.watch-video, [data-uia="player"]') ?? v.parentElement,
    source: async (o) => (await import('../subtitles/netflix.js')).createSubtitleSource(o),
    id: () => location.pathname.match(/\/watch\/(\d+)/)?.[1] ?? location.pathname,
    ad: () => Boolean(document.querySelector('[data-uia="ads-info-container"]')),
    title: () => netflixTitle.get(location.pathname) || document.title,
    link: () => location.origin + location.pathname,
  },
};
/** Any page with a <video> that has <track> subtitles. Off unless turned on in the settings. */
const OTHER = {
  kind: 'html5', z: 2147483000,
  video: () => [...document.querySelectorAll('video')].filter((v) => v.textTracks.length && v.clientWidth > 200)
    .sort((a, b) => b.clientWidth - a.clientWidth)[0] ?? null,
  box: (v) => v.parentElement,
  source: async (o) => (await import('./html5-source.js')).createSubtitleSource(o),
  id: (v) => v.currentSrc,
  ad: () => false,
  title: () => document.title,
  link: () => location.href,
};

/** Our subtitles over the video, and everything that happens from them. */
export function createOverlay({ host, session, cards, rpc, settings, site }) {
  const where = SITES[Object.keys(SITES).find((s) => site === s || site.endsWith(`.${s}`))];
  let place = null;
  let video = null;
  let source = null;
  let recorder = null;
  let sound = { state: 'off', needsClick: false };
  let player = null;
  let videoId = null;
  let tracks = [];
  let track = null;
  let cues = [];
  let index = -1;
  let shown = null; // {cue, tokens, spans} of the line on screen
  let hovered = -1;
  let states = {};
  let ranks = {}; // word key -> rank in the list the underlines go by
  let ranksFrom = settings().colors.rangeList;
  let wePaused = false;
  let pointerOn = false;
  let carryOn = false; // a card was just made: don't pause again during the same visit
  let hiddenByKey = false;
  let resumeTimer = 0;
  let awakeTimer = 0;
  let noticeClosed = '';
  let loading = 0;
  let problem = '';
  let drawnAt = '';
  const parsed = new Map();
  const looked = createLooked();
  const heard = new Map(); // video -> start of each line shown
  const count = createVideoCount({
    rpc, unique: () => settings().video.countUnique, where: () => String(videoId), label: () => place.title(),
    heard: () => heard.get(videoId) ?? new Set(), rankList: () => settings().colors.rangeList, underlined: (rank) => inRange(rank, settings().colors),
    looked: () => looked.at(String(videoId)), onStates: (more) => update(more),
  });

  // ------------------------------------------------------------ our element

  const el = document.createElement('div');
  el.setAttribute('data-hotaru-overlay', '');
  const shadow = el.attachShadow({ mode: 'closed' });
  shadow.adoptedStyleSheets = [sheet(overlayCss)];
  const lineEl = h('div.line', { lang: 'ja' });
  const linesEl = h('div.lines', { hidden: true }, lineEl);
  const barEl = h('div.bar');
  const root = h('div.root', { 'data-theme': 'dark', lang: 'en' }, linesEl, barEl);
  shadow.append(root);
  // The player must not take our clicks as "play" or "pause".
  for (const type of ['click', 'dblclick', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'contextmenu', 'touchstart', 'touchend']) {
    el.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
  }

  function attach() {
    const full = document.fullscreenElement;
    let parent = place.box(video) ?? document.body;
    if (full && full !== parent && !full.contains(parent)) parent = full === video ? document.body : full;
    if (el.parentNode !== parent) parent.append(el);
    // A bare <video> in full screen shows nothing but itself and the browser's top layer.
    if (full === video) { el.setAttribute('popover', 'manual'); el.showPopover(); } else el.removeAttribute('popover');
    drawnAt = '';
    layout();
  }

  function layout() {
    if (!video || !el.isConnected) return;
    const box = video.getBoundingClientRect();
    const own = el.getBoundingClientRect();
    const popover = el.hasAttribute('popover');
    const now = [box.left - own.left, box.top - own.top, box.width - own.width, box.height - own.height].map(Math.round).join() + popover;
    if (now !== '0,0,0,0false' || now !== drawnAt) {
      const css = { all: 'initial', display: 'block', position: popover ? 'fixed' : 'absolute', left: '0', top: '0', margin: '0', padding: '0', border: '0',
        background: 'none', overflow: 'visible', width: `${box.width}px`, height: `${box.height}px`, 'pointer-events': 'none', 'z-index': String(place.z) };
      const hidden = el.style.visibility; // the recorder hides us for a moment while it takes a picture
      for (const [k, v] of Object.entries(css)) el.style.setProperty(k, v, 'important');
      if (hidden) el.style.setProperty('visibility', hidden, 'important');
      const at = el.getBoundingClientRect();
      el.style.setProperty('left', `${box.left - at.left}px`, 'important');
      el.style.setProperty('top', `${box.top - at.top}px`, 'important');
      drawnAt = now;
    }
    const { fontScale, bottom, background } = settings().video;
    // The picture is smaller than the element when there are black bars.
    const ratio = video.videoWidth ? Math.min(box.width / video.videoWidth, box.height / video.videoHeight) : 0;
    const height = ratio ? video.videoHeight * ratio : box.height;
    root.style.setProperty('--fs', `${Math.max(15, Math.min(height * 0.056, box.width * 0.04) * fontScale).toFixed(1)}px`);
    root.style.setProperty('--plate', String(background));
    linesEl.style.bottom = `${Math.max(place.kind === 'youtube' ? 60 : 8, Math.round((box.height * bottom) / 100))}px`;
  }

  // ------------------------------------------------------------ following the video

  function follow() {
    place = where ?? (settings().video.otherSites ? OTHER : null);
    const found = place?.video() ?? null;
    if (found !== video) { release(); if (found) adopt(found); }
    if (!video) return;
    if (!el.isConnected) attach();
    if (place.kind === 'netflix') noteNetflixTitle();
    const id = place.id(video);
    if (id !== videoId) {
      const moved = videoId !== null;
      if (moved) newVideo(id); else videoId = id;
      // The source may have told us about this video already, or may never tell us: ask.
      if (moved) askAgain(id);
    }
    layout();
    const visible = showing();
    native(visible);
    linesEl.hidden = !visible || index < 0;
    drawNotice();
  }

  /** The same <video> element now plays something else. */
  function newVideo(id) {
    clearLines();
    tracks = [];
    problem = '';
    videoId = id;
    drawBar();
  }

  function askAgain(id) {
    const from = source;
    from?.listTracks().then((list) => { if (source === from && videoId === id && !track && list) onTracks(list, { videoId: id }); }, () => {});
  }

  function adopt(next) {
    video = next;
    videoId = null;
    player = place.kind === 'netflix' ? createNetflixPlayer()
      : { seek: async (ms) => { video.currentTime = ms / 1000; }, play: async () => video.play(), pause: async () => video.pause() };
    recorder = createRecorder({ video, site: place.kind, send: (m) => chrome.runtime.sendMessage(m), onStatus: (s) => { sound = s; drawNotice(); } });
    recorder.arm().then((s) => { if (s) sound = s; drawNotice(); }).catch(() => {});
    for (const [type, fn] of videoEvents) video.addEventListener(type, fn);
    const mine = video;
    place.source({ video, onTracks: (t, about) => { if (video === mine) onTracks(t, about); }, onError: (e) => { problem = e.message; drawBar(); } })
      .then((s) => { if (video === mine) source = s; else s.destroy(); })
      .catch(() => {
        if (video !== mine) return;
        loading++; // stops anything waiting for the source
        problem = 'Hotaru’s subtitles did not load. Reload the page.';
        drawBar();
      });
    attach();
    drawBar();
  }

  function release() {
    if (!video) return;
    for (const [type, fn] of videoEvents) video.removeEventListener(type, fn);
    clearLines();
    source?.destroy();
    recorder?.destroy();
    player?.destroy?.();
    problem = '';
    source = recorder = video = player = null;
    tracks = [];
    wePaused = false;
    el.remove();
  }

  function clearLines() {
    if (session.first?.target.kind === 'video') session.close();
    loading++;
    cues = [];
    index = -1;
    shown = null;
    track = null;
    linesEl.hidden = true;
    native(false);
  }

  const videoEvents = [
    ['seeking', () => tick()], ['seeked', () => tick()], ['timeupdate', () => tick()], ['loadedmetadata', () => follow()],
    // Whatever the viewer does with the player wins over our pausing.
    ['play', () => { wePaused = false; }],
  ];

  async function onTracks(list, about) {
    if (about?.videoId) {
      if (about.videoId !== place.id(video)) return; // about a video we have left
      // The source often notices a new video before follow() does. Note it here, so follow() does not throw the load away.
      if (about.videoId !== videoId) { if (videoId === null) videoId = about.videoId; else newVideo(about.videoId); }
    }
    tracks = list.filter((t) => !t.image); // pictures of text can't be read
    const next = pickTrack(tracks, settings().video.track);
    if (next) { await choose(next); return; }
    clearLines();
    if (list.some((t) => t.image && /^ja\b/i.test(t.lang))) problem = 'These Japanese subtitles are pictures on Netflix, so words can’t be read.';
    else problem = list.length ? 'This video has no Japanese subtitles.' : '';
    drawBar();
  }

  async function choose(next, attempt = 0) {
    const mine = ++loading;
    track = next;
    if (!attempt) problem = '';
    try {
      while (!source && mine === loading) await new Promise((r) => setTimeout(r, 20));
      if (mine !== loading) return;
      const list = await source.loadTrack(next.id);
      if (mine !== loading) return;
      cues = list;
      problem = '';
      index = -1;
      native(showing());
      tick();
    } catch (e) {
      if (mine !== loading || e.code === 'video-changed') return;
      cues = [];
      problem = e.message;
      native(false);
      if (PASSING.has(e.code)) setTimeout(() => { if (mine === loading && video) choose(next, attempt + 1); }, Math.min(30000, 3000 * 2 ** attempt));
    }
    drawBar();
  }

  const showing = () => Boolean(video && cues.length && !hiddenByKey && !place.ad(video));

  function native(hide) {
    const on = hide && settings().video.hideNative;
    document.documentElement.toggleAttribute('data-hotaru-subs', on);
    source?.hideNative?.(on);
  }

  const position = () => video.currentTime * 1000 - settings().video.offsetMs;
  /** The line in the video's own time, for the recorder and for seeking. */
  const real = (cue) => ({ ...cue, startMs: cue.startMs + settings().video.offsetMs, endMs: cue.endMs + settings().video.offsetMs });

  /** A screenshot hides our line for a moment, so protected video gets its picture only when a card is made. */
  const keepsPictures = () => place.kind !== 'netflix' && sound.route !== 'tab';

  function tick() {
    if (!video || !cues.length) return;
    const next = cueAt(cues, position());
    if (next === index) return;
    const ad = place.ad(video);
    if (cues[index] && !ad && keepsPictures()) recorder?.onCueEnd(real(cues[index]));
    index = next;
    if (next >= 0 && !ad && keepsPictures()) recorder?.onCueStart(real(cues[next]));
    linesEl.hidden = !showing() || next < 0;
    draw(cues[next] ?? null);
    ahead(next >= 0 ? next : neighbour(cues, position(), 0));
    if (next >= 0 && !ad) heard.set(videoId, (heard.get(videoId) ?? new Set()).add(cues[next].startMs));
    if (barEl.classList.contains('open')) count.follow();
  }

  // ------------------------------------------------------------ drawing a line

  function analyse(texts) {
    const missing = [...new Set(texts)].filter((t) => !parsed.has(t));
    if (parsed.size > 600) for (const k of [...parsed.keys()].slice(0, 200)) if (!texts.includes(k)) parsed.delete(k);
    if (missing.length) {
      const answer = rpc('dict.tokenize', { texts: missing, ranks: ranksFrom }).then((r) => { states = { ...r.states, ...states }; ranks = { ...ranks, ...r.ranks }; return r.tokens; });
      missing.forEach((t, i) => {
        const one = answer.then((list) => list[i]);
        one.catch(() => parsed.delete(t));
        parsed.set(t, one);
      });
    }
    return Promise.all(texts.map((t) => parsed.get(t)));
  }

  /** Have the next lines ready before they are spoken. */
  function ahead(from) {
    const texts = cues.slice(from + 1, from + 7).map((c) => c.text);
    if (texts.length) analyse(texts).catch(() => {});
  }

  async function draw(cue) {
    shown = null;
    hovered = -1;
    if (!cue) return;
    const mine = shown = { cue, tokens: [], spans: [] };
    lineEl.replaceChildren(...plain(cue.text));
    let tokens;
    try { [tokens] = await analyse([cue.text]); } catch { return; } // the plain line stays readable
    if (shown !== mine) return;
    mine.tokens = tokens;
    drawTokens();
  }

  const plain = (text) => text.split('\n').flatMap((part, i) => (i ? [document.createElement('br'), part] : [part]));

  function drawTokens() {
    const mode = settings().furigana;
    lineEl.className = `line ${mode}${settings().colors.enabled ? ` colored new-${settings().colors.newColor}` : ''}`;
    shown.spans = shown.tokens.map((t, i) => {
      const word = t.isWord || hasJapanese(t.text);
      const span = h(`span.tok${word ? '.word' : ''}`, { 'data-i': i });
      const parts = word && mode !== 'off' && t.reading ? surfaceFurigana(t.text, t.term, t.reading) : [{ text: t.text }];
      const has = parts.some((p) => p.reading);
      if (has && mode === 'always') {
        for (const p of parts) span.append(p.reading ? h('ruby', null, p.text, h('rt', null, p.reading)) : p.text);
      } else {
        span.append(...plain(t.text));
        if (has) span.append(h('span.over', { 'aria-hidden': 'true' }, parts.map((p) => p.reading ?? p.text).join('')));
      }
      return span;
    });
    lineEl.replaceChildren(...shown.spans);
    recolor();
  }

  function recolor() {
    const show = settings().colors;
    shown?.tokens.forEach((t, i) => {
      const state = states[t.wordKey];
      const status = !counts(t) ? '' : state?.related && state.status === 'new' ? 'tracking' : state?.status ?? 'new';
      for (const name of ['new', 'tracking', 'covered']) shown.spans[i]?.classList.toggle(name, name === status && show[name] !== false && (name !== 'new' || inRange(ranks[t.wordKey], show)));
    });
  }

  // ------------------------------------------------------------ pointer on a word

  let point = '';
  let moved = false;
  lineEl.addEventListener('pointermove', (e) => {
    // A new line appearing under a resting pointer is not a hover.
    if (!moved) return;
    pointerOn = true;
    clearTimeout(resumeTimer);
    const i = Number(e.target.closest?.('.tok.word')?.dataset.i ?? -1);
    const towards = session.towards({ x: e.clientX, y: e.clientY });
    if (i < 0 || !shown?.tokens[i]) { hovered = -1; session.leave(); return; }
    hovered = i;
    if (e.buttons) return;
    if (settings().video.pauseOnHover && !carryOn && !video.paused && !wePaused) {
      wePaused = true;
      player.pause().catch(() => { wePaused = false; });
    }
    session.hover(targetFor(i, { towards }));
  });
  lineEl.addEventListener('pointerleave', () => {
    pointerOn = false;
    hovered = -1;
    session.leave();
    resumeSoon();
  });

  /** Go on once the pointer has left both the line and the popup, but only if we were the ones who paused. */
  function resumeSoon() {
    clearTimeout(resumeTimer);
    resumeTimer = setTimeout(() => {
      if (pointerOn || session.first?.target.kind === 'video') return;
      carryOn = false;
      resume();
    }, RESUME_MS);
  }
  function resume() {
    if (!wePaused) return;
    wePaused = false;
    if (video?.paused) player.play().catch(() => {});
  }

  /** The edit form holds the video, whoever had paused it, and lets it go on only if it was playing for the viewer. */
  let held = false;
  function editing(open) {
    if (open) {
      clearTimeout(resumeTimer);
      held = Boolean(video && (wePaused || !video.paused));
      wePaused = false;
      if (video && !video.paused) player.pause().catch(() => {});
    } else if (held) {
      held = false;
      if (video?.paused) player.play().catch(() => {});
    }
  }

  function targetFor(i, extra = {}) {
    const { cue, tokens, spans } = shown;
    const t = tokens[i];
    let box = spans[i].getBoundingClientRect();
    return {
      key: `video:${cue.id}:${i}`, kind: 'video', prefer: 'above', text: cue.text, index: t.start, start: t.start, wordKey: t.wordKey,
      sentence: { text: cue.text, start: 0 },
      box(start, length) {
        const rects = tokens.flatMap((x, j) => (x.start < start + length && x.end > start && spans[j].isConnected ? [...spans[j].getClientRects()] : [])).filter((r) => r.width);
        if (rects.length) {
          const same = rects.filter((r) => Math.abs(r.top - rects[0].top) < rects[0].height / 2);
          box = { left: rects[0].left, top: Math.min(...same.map((r) => r.top)), right: Math.max(...same.map((r) => r.right)), bottom: Math.max(...same.map((r) => r.bottom)) };
          // Its reading stays visible too.
          for (const r of spans[i].querySelectorAll('.over,rt')) if (r.offsetHeight) box.top = Math.min(box.top, r.getBoundingClientRect().top);
        }
        return box;
      },
      onShow: (start, length) => tokens.forEach((x, j) => spans[j].classList.toggle('hit', x.start < start + length && x.end > start)),
      onHide() { spans.forEach((s) => s.classList.remove('hit')); resumeSoon(); },
      onCard() { carryOn = true; resume(); },
      onEdit: editing,
      media: { recorder, cue: real(cue) },
      source: () => about(cue),
      ...extra,
    };
  }

  const about = (cue) => ({ title: place.title().slice(0, 300), url: place.link(real(cue).startMs), site, timeMs: real(cue).startMs });

  // ------------------------------------------------------------ keys

  async function go(step) {
    const i = neighbour(cues, position(), step);
    if (i < 0) return;
    session.close();
    wePaused = false;
    await player.seek(Math.max(0, real(cues[i]).startMs + 5));
    if (video.paused) player.play().catch(() => {});
    tick();
  }

  /** One key: a card for this line, with the likeliest definition. */
  async function mineLine() {
    const cue = cues[index] ?? cues[neighbour(cues, position(), 0)];
    if (!cue) return;
    const { theme, fontSize } = settings().popup;
    host.look({ theme: theme === 'auto' ? 'dark' : theme, fontSize });
    const [tokens] = await analyse([cue.text]).catch(() => [[]]);
    const first = session.first?.target.kind === 'video' ? session.first : null;
    const open = first ? tokens.findIndex((t) => t.start === first.start) : -1;
    const i = wordToMine(tokens, states, open >= 0 ? open : shown?.cue === cue ? hovered : -1);
    if (i < 0) {
      host.toast({ text: 'No new word in this line.', sub: 'Point at the word you want and press the key again.', ms: 3500 });
      return;
    }
    const t = tokens[i];
    const toast = host.toast({ word: t.term ?? t.text, text: 'Saving…', sub: cue.text });
    let found = null;
    try {
      found = await session.find({ text: cue.text, index: t.start, start: t.start, wordKey: t.wordKey, sentence: { text: cue.text, start: 0 } });
    } catch (e) { toast({ icon: 'alert', tone: 'bad', text: e.message, ms: 5000 }); return; }
    const group = found?.groups[0];
    const guess = group && guessSense(group.entries, { master: settings().masterDictionary, senses: group.state?.senses, before: cue.text.slice(0, t.start) });
    if (!guess) { toast({ word: t.text, text: 'has no definition in your dictionaries.', ms: 4000 }); return; }
    const meaning = guess.sense.gloss.join('; ');
    session.close();
    carryOn = pointerOn;
    resume();

    const make = async (again = {}) => {
      const { result, draft, missing } = await cards.make({
        ...again, group, senses: [guess.sense], entry: guess.entry, surface: group.source, sentence: cue.text, sentenceStart: t.start, guessed: true,
        media: { recorder, cue: real(cue) }, source: about(cue), review: session.reviewer(editing),
      });
      if (result.cancelled) { toast(null); return; }
      looked.add(String(videoId), [group.wordKey, t.wordKey]); // it has a card now, so it is not one of the rest
      const d = describeResult(result);
      if (result.state) update({ [group.wordKey]: result.state });
      // Refused or not allowed: waiting alone won't help, so the reason is shown.
      const why = d.kind === 'queued' && (d.tone === 'bad' || result.denied) ? d.text : '';
      if (d.kind === 'duplicate') {
        toast({ word: group.term, text: d.text, sub: meaning, ms: 9000, actions: [
          { label: 'Add another', main: true, keep: true, run() { toast({ word: group.term, text: 'Saving…', sub: meaning }); make({ draft, allowDuplicate: true }); } }] });
      } else if (d.kind === 'failed') {
        toast({ word: group.term, text: d.text, tone: 'bad', icon: 'alert', ms: 12000, actions: [{ label: 'Try again', main: true, keep: true, run: () => make({ draft }) }] });
      } else if (describeMissing(missing) && result.cardId) {
        const notice = lostNotice({ word: group.term, missing, result, more: [why, `Guess: ${meaning}`].filter(Boolean).join(' '),
          edit: () => session.editCard({ cardId: result.cardId, word: group.term, onEdit: editing }),
          open: () => session.openInAnki(result.cardId, group.term) });
        notice.actions.splice(-1, 0, { label: 'Guess is right', keep: true, run: () => rpc('card.confirmGuess', { cardId: result.cardId, wordKey: group.wordKey, senseId: guess.sense.id })
          .then((s) => update({ [group.wordKey]: s })).catch(() => {}) });
        toast(notice);
      } else {
        toast({ word: group.term, text: why || (d.kind === 'queued' ? 'Saved here, waiting for Anki.' : 'Card added.'), tone: d.tone, icon: d.icon, ms: why ? 12000 : 7000,
          sub: [`Guess: ${meaning}`, describeMissing(missing)].filter(Boolean).join('. '),
          actions: [{ label: 'Guess is right', run: () => rpc('card.confirmGuess', { cardId: result.cardId, wordKey: group.wordKey, senseId: guess.sense.id })
            .then((s) => update({ [group.wordKey]: s })).catch(() => {}) },
          { label: 'Edit', run: () => session.editCard({ cardId: result.cardId, word: group.term, onEdit: editing }) }] });
      }
    };
    await make();
  }

  function toggle() {
    hiddenByKey = !hiddenByKey;
    session.close();
    native(showing());
    linesEl.hidden = !showing() || index < 0;
    drawBar();
  }

  const actions = { previous: () => go(-1), next: () => go(1), repeat: () => go(0), mine: mineLine, overlay: toggle };
  const used = new Set();
  /** @returns {boolean} true when the key was ours */
  function key(e) {
    if (e.type !== 'keydown') return e.type === 'keyup' ? used.delete(e.code) : used.has(e.code);
    if (!video || !cues.length || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing) return false;
    if (e.composedPath().some((x) => x instanceof Element && (x.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(x.nodeName)))) return false;
    const { keys } = settings();
    const name = Object.keys(actions).find((k) => keys[k] && keys[k] === e.key.toLowerCase());
    if (!name) return false;
    used.add(e.code);
    if (!e.repeat) actions[name]();
    return true;
  }

  // ------------------------------------------------------------ small controls on the player

  function drawBar() {
    const open = barEl.classList.contains('open');
    const label = hiddenByKey ? 'Subtitles off' : track?.name ?? 'Subtitles';
    const { keys, video: v, furigana } = settings();
    const save = (patch) => rpc('app.setVideo', { patch }).catch(() => {});
    const chip = h('button.chip', { type: 'button', 'aria-expanded': String(open), onclick() { barEl.classList.toggle('open'); drawBar(); } }, icon('subtitles', 16), label);
    if (!open) { barEl.replaceChildren(chip); return; }
    // Known and learning words, only for Japanese subtitles. Tracks on other sites may not name their language.
    count.show(!track?.lang || /^ja\b/i.test(track.lang) ? cues : []);
    count.draw();
    const select = h('select', { onchange(e) { const t = tracks.find((x) => x.id === e.target.value); if (!t) return; choose(t); const kept = remember(t); if (kept) save({ video: { track: kept } }); } },
      tracks.map((t) => h('option', { value: t.id, selected: t.id === track?.id }, t.auto ? `${t.name} (automatic)` : t.name)));
    const seconds = `${v.offsetMs > 0 ? '+' : '−'}${Math.abs(v.offsetMs / 1000).toFixed(2)} s`;
    barEl.replaceChildren(chip, h('div.menu', null,
      problem ? h('div', { role: 'status' }, problem) : null,
      count.el,
      tracks.length ? h('label', null, 'Subtitle track', select) : h('div', null, 'No subtitles found yet.'),
      h('div.field', null, 'Readings above kanji', h('div.seg', null, [['hover', 'On hover'], ['always', 'Always'], ['off', 'Off']].map(([id, text]) =>
        h('button', { type: 'button', 'aria-pressed': String(furigana === id), onclick: () => save({ furigana: id }) }, text)))),
      h('div.field', null, 'Subtitle timing', h('div.step', null,
        h('button', { type: 'button', 'aria-label': 'Show subtitles earlier', onclick: () => save({ video: { offsetMs: v.offsetMs - 250 } }) }, '−'),
        h('output', null, v.offsetMs ? seconds : 'In sync'),
        h('button', { type: 'button', 'aria-label': 'Show subtitles later', onclick: () => save({ video: { offsetMs: v.offsetMs + 250 } }) }, '+'))),
      h('div.keys', null, [['previous', 'Previous line'], ['repeat', 'Hear the line again'], ['next', 'Next line'], ['mine', 'Card with a guessed meaning'], ['overlay', 'Subtitles on or off']]
        .filter(([k]) => keys[k]).map(([k, text]) => [h('kbd', null, keys[k].toUpperCase()), h('span', null, text)]))));
  }

  function drawNotice() {
    const old = root.querySelector('.notice');
    const text = soundNotice(sound);
    if (!text || noticeClosed === text || !cues.length) { old?.remove(); return; }
    if (old?.dataset.text === text) return;
    old?.remove();
    root.append(h('div.notice', { role: 'status', 'data-text': text }, icon('sound', 17), h('span', null, text),
      h('button', { type: 'button', 'aria-label': 'Hide this', onclick() { noticeClosed = text; drawNotice(); } }, icon('close', 14))));
  }

  const onMove = (e) => {
    const now = `${e.clientX},${e.clientY}`;
    moved = now !== point;
    point = now;
    if (!video) return;
    const r = video.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
    root.classList.add('awake');
    clearTimeout(awakeTimer);
    awakeTimer = setTimeout(() => root.classList.remove('awake'), 2600);
  };
  const onDown = (e) => { if (e.target !== el && barEl.classList.contains('open')) { barEl.classList.remove('open'); drawBar(); } };
  const onFull = () => { if (video) { session.close(); attach(); } };

  // ------------------------------------------------------------ life

  let timer = 0;
  let fast = 0;
  function run() {
    if (timer) return;
    timer = setInterval(follow, 600);
    fast = setInterval(() => { if (video && !video.paused) tick(); }, 50);
    addEventListener('pointermove', onMove, { passive: true, capture: true });
    addEventListener('pointerdown', onDown, { passive: true, capture: true });
    document.addEventListener('fullscreenchange', onFull);
    addEventListener('resize', layout);
    follow();
  }

  function stop() {
    if (!timer) return;
    clearInterval(timer);
    clearInterval(fast);
    timer = 0;
    release();
    document.documentElement.removeAttribute('data-hotaru-subs');
    removeEventListener('pointermove', onMove, { capture: true });
    removeEventListener('pointerdown', onDown, { capture: true });
    document.removeEventListener('fullscreenchange', onFull);
    removeEventListener('resize', layout);
  }

  function update(more) {
    Object.assign(states, more);
    count.update(more);
    recolor();
  }

  return {
    key,
    shadow,
    command(name) {
      if (name === 'mine-line' && video && cues.length) mineLine();
      if (name === 'toggle-subtitles' && video) toggle();
    },
    get playing() { return Boolean(video && !video.paused && cues.length); },
    update,
    lookedUp(keys) { if (videoId !== null) { looked.add(String(videoId), keys); count.follow(); } },
    refresh() { states = {}; parsed.clear(); count.clear(); if (barEl.classList.contains('open')) drawBar(); if (shown) draw(shown.cue); },
    /** Settings changed, or first start. */
    apply() {
      if (!where && !settings().video.otherSites) { stop(); return; }
      run();
      if (!video) return;
      layout();
      native(showing());
      tick();
      if (ranksFrom !== settings().colors.rangeList) {
        ranksFrom = settings().colors.rangeList;
        ranks = {};
        parsed.clear();
        if (shown) draw(shown.cue);
      } else if (shown?.tokens.length) drawTokens();
      drawBar();
    },
    status: () => (video ? { site: place.kind, track: track?.name ?? null, tracks: tracks.length, lines: cues.length, sound, problem, hidden: hiddenByKey } : null),
    destroy: stop,
  };
}
