import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import {
  cleanText, parseSubtitles, parseTtml, parseVtt, parseYoutubeJson, tidyCues, wordsToCues,
} from '../src/subtitles/parse.js';
import { parseXml } from '../src/subtitles/xml.js';

const fixture = (name) => readFileSync(new URL(`./fixtures/capture/${name}`, import.meta.url), 'utf8');
const brief = (cues) => cues.map((c) => [c.startMs, c.endMs, c.text]);
function wellFormed(cues) {
  cues.forEach((c, i) => {
    assert.ok(c.endMs > c.startMs, `cue ${i} has a length`);
    if (i) assert.ok(c.startMs >= cues[i - 1].endMs, `cue ${i} does not overlap`);
  });
  assert.equal(new Set(cues.map((c) => c.id)).size, cues.length, 'ids are unique');
}

test('YouTube automatic captions: rolling words become separate lines', () => {
  const cues = parseSubtitles(fixture('youtube-auto.json'), { auto: true, lang: 'ja' });
  wellFormed(cues);
  assert.deepEqual(cues.map((c) => c.text), ['今日は天気がいいですね', '散歩に行きましょう', '[音楽]', '昨日買った本']);
  assert.deepEqual(cues.map((c) => c.startMs), [1000, 3700, 9000, 12500]);
  assert.equal(cues[0].endMs, 3700);
  assert.ok(cues.every((c) => c.auto));
});

test('YouTube automatic captions in two-line pages without word times: sentences, not pages', () => {
  const page = (tStartMs, dDurationMs, utf8) => ({ tStartMs, dDurationMs, segs: [{ utf8 }] });
  const cues = parseSubtitles(JSON.stringify({ events: [
    page(2800, 4600, 'エヌビディア問題のこれからをテーマにお\n話を伺います。ゲストにお迎えしましたの'), page(6100, 2300, 'はジョセフクラフトさんです。よろしくお\n願い'),
  ] }), { auto: true, lang: 'ja' });
  wellFormed(cues);
  assert.deepEqual(cues.map((c) => c.text), ['エヌビディア問題のこれからをテーマにお話を伺います。', 'ゲストにお迎えしましたのはジョセフクラフトさんです。', 'よろしくお願い']);
  assert.equal(cues[0].startMs, 2800);
});

test('YouTube written captions: line breaks, speakers, ruby, repeats, overlaps', () => {
  const cues = parseSubtitles(fixture('youtube-manual.json'), { lang: 'ja' });
  wellFormed(cues);
  assert.deepEqual(brief(cues), [
    [1000, 3300, '図書館で本を借りました。'],
    [3300, 5300, '－本当？\n－うん、本当だよ。'],
    [6000, 8000, '漢字は難しい'],
    [8000, 10000, '♪〜'],
    [12000, 14100, '看板：営業中\n入ろうか'],
  ]);
});

test('YouTube XML captions, both kinds', () => {
  assert.deepEqual(brief(parseSubtitles(fixture('youtube-srv3.xml'))), [
    [1000, 3000, '猫&犬が好きです'], [4000, 5500, '東京へ行く'],
  ]);
  assert.deepEqual(brief(parseSubtitles(fixture('youtube-srv1.xml'), { lang: 'en' })), [
    [1500, 3000, "it's fine"], [3000, 4250, '次の行'],
  ]);
});

test('automatic lines: long speech is split, a sentence ending that carries on is not', () => {
  const words = Array.from({ length: 60 }, (_, i) => ({ text: '言葉', startMs: i * 300 }));
  const long = wordsToCues(words);
  assert.ok(long.length > 2 && long.every((c) => c.text.length <= 30 && c.endMs - c.startMs <= 8500));
  assert.equal(long.map((c) => c.text).join(''), '言葉'.repeat(60), 'no word lost');
  const at = (list) => list.map((text, i) => ({ text, startMs: i * 300 }));
  assert.deepEqual(wordsToCues(at(['雨', 'が', '降って', 'い', 'ます', 'から', '帰り', 'ます'])).map((c) => c.text), ['雨が降っていますから帰ります']);
  assert.deepEqual(wordsToCues(at(['it', ' is', ' fine.', ' ok']), { lang: 'en' }).map((c) => c.text), ['it is fine.', 'ok']);
});

test('Netflix IMSC: ticks, ruby by style reference, vertical text, two regions', () => {
  const cues = parseSubtitles(fixture('netflix-imsc.xml'));
  wellFormed(cues);
  assert.deepEqual(brief(cues), [
    [10000, 12500, 'この運命に逆らう'],
    [13000, 15000, '（ドアの音）\n誰だ！'],
    [15000, 17000, '平成29年強敵'],
    [18000, 20000, '（健太）行こう\n立入禁止'],
  ]);
});

test('TTML: frames, nested times, prefixes, timed spans', () => {
  const cues = parseTtml(fixture('frames.ttml'));
  assert.deepEqual(brief(cues), [
    [12501, 14501, 'Hello there'], [15000, 16000, 'one'], [16000, 17000, 'two'],
  ]);
});

test('WebVTT: ruby, voices, inner times, comments, vertical setting', () => {
  assert.deepEqual(brief(parseVtt(fixture('sample.vtt'))), [
    [1000, 3500, '明日は雨だろう'], [3500, 5000, 'R&Bが好きなの'], [3600000, 3602000, '最後'],
  ]);
});

test('clear errors', () => {
  const code = (fn) => { try { fn(); } catch (e) { return e.code; } return 'none'; };
  assert.equal(code(() => parseSubtitles('')), 'empty');
  assert.equal(code(() => parseSubtitles('<html>sign in</html>')), 'bad-format');
  assert.equal(code(() => parseSubtitles('{"error":1}')), 'bad-format');
  assert.equal(code(() => parseTtml('<tt xmlns:s="x"><body><div><p begin="1s" end="2s"><image src="a.png"/></p></div></body></tt>')), 'image-subtitles');
});

test('text and overlap helpers; broken XML does not throw', () => {
  assert.equal(cleanText('Hello\nworld', 'en'), 'Hello world');
  assert.equal(cleanText('食べ\nます', 'ja'), '食べます');
  assert.equal(cleanText('おい！\n待て', 'ja'), 'おい！\n待て');
  const c = tidyCues([{ startMs: 0, endMs: 2000, text: 'a' }, { startMs: 1800, endMs: 4000, text: 'b' }]);
  assert.deepEqual(brief(c), [[0, 1800, 'a'], [1800, 4000, 'b']]);
  assert.ok(parseXml('<a b="1"><c>x</d></a>&bad; < 3').children.length);
});

// --------------------------------------------------- page scripts, pretend page

function fakePage({ href, window: extra }) {
  class FakeXhr extends EventTarget {
    open(_m, url) { this.url = url; }
    respond(body) { this.responseType = ''; this.responseText = body; this.dispatchEvent(new Event('load')); }
  }
  const document = new EventTarget();
  document.getElementById = () => null;
  const page = {
    document, location: new URL(href), XMLHttpRequest: FakeXhr, console,
    URL, Request, CustomEvent, TextDecoder, AbortSignal, performance, setTimeout, clearTimeout,
    ...extra,
  };
  page.window = page;
  vm.createContext(page);
  return page;
}
const runPage = (page, file) => vm.runInContext(readFileSync(new URL(`../src/subtitles/${file}`, import.meta.url), 'utf8'), page);
async function withPage(page, task) {
  const before = [globalThis.document, globalThis.location];
  globalThis.document = page.document;
  globalThis.location = page.location;
  try { return await task(); } finally { [globalThis.document, globalThis.location] = before; }
}
const ok = (body) => ({ ok: true, headers: new Headers(), text: async () => body, clone() { return this; } });

test('YouTube source: uses the token from a file the player loaded; follows navigation', async () => {
  const VIDEO = 'abcdefghijk';
  const base = (v, extra) => `https://www.youtube.com/api/timedtext?v=${v}&sig=s${extra}`;
  const track = (v) => ([
    { baseUrl: base(v, '&kind=asr&lang=ja'), vssId: 'a.ja', languageCode: 'ja', kind: 'asr', name: { simpleText: '日本語 (自動生成)' } },
    { baseUrl: base(v, '&lang=en'), vssId: '.en', languageCode: 'en', name: { runs: [{ text: 'English' }] } },
    { baseUrl: base(v, '&lang=ja'), vssId: '.ja', languageCode: 'ja', name: { simpleText: '日本語' } },
  ]);
  const asked = [];
  let playing = VIDEO;
  const page = fakePage({
    href: `https://www.youtube.com/watch?v=${VIDEO}`,
    window: {
      fetch: async (address) => {
        const url = new URL(address);
        asked.push(url);
        return ok(url.searchParams.get('pot') === 'TOKEN' ? fixture('youtube-manual.json') : '');
      },
    },
  });
  page.document.getElementById = (id) => (id === 'movie_player' ? {
    getPlayerResponse: () => ({
      videoDetails: { videoId: playing },
      captions: { playerCaptionsTracklistRenderer: { captionTracks: track(playing) } },
    }),
  } : null);
  runPage(page, 'youtube-page.js');
  await withPage(page, async () => {
    const { createSubtitleSource } = await import('../src/subtitles/youtube.js');
    const heard = [];
    const source = createSubtitleSource({ onTracks: (t, about) => heard.push([about.videoId, t.length]), onError: assert.fail });
    const tracks = await source.listTracks();
    assert.deepEqual(tracks.map((t) => [t.id, t.auto]), [['.ja', false], ['a.ja', true], ['.en', false]], 'Japanese first, written first');

    await assert.rejects(source.loadTrack('.ja'), { code: 'token-needed' });
    // The player loads its English captions, with a token.
    const xhr = new page.XMLHttpRequest();
    xhr.open('GET', `/api/timedtext?v=${VIDEO}&lang=en&fmt=json3&pot=TOKEN&c=WEB`);
    xhr.respond('{"events":[]}');
    const cues = await source.loadTrack('.ja');
    assert.equal(cues[0].text, '図書館で本を借りました。');
    const used = asked.at(-1).searchParams;
    assert.deepEqual([used.get('pot'), used.get('lang'), used.get('c')], ['TOKEN', 'ja', 'WEB']);
    const count = asked.length;
    await source.loadTrack('.ja');
    assert.equal(asked.length, count, 'loaded once');

    playing = 'zyxwvutsrqp';
    globalThis.location = new URL(`https://www.youtube.com/watch?v=${playing}`);
    page.document.dispatchEvent(new Event('yt-navigate-finish'));
    await source.listTracks();
    await new Promise((r) => setTimeout(r));
    assert.deepEqual(heard, [[VIDEO, 3], [playing, 3]]);
    source.destroy();
  });
});

/** A YouTube player like the real one: during an ad there is no token, and the addresses it prepares lack `c`. */
function fakeYoutube({ prepares = true } = {}) {
  const VIDEO = 'abcdefghijk';
  const base = (extra) => `https://www.youtube.com/api/timedtext?v=${VIDEO}&sig=s${extra}`;
  const list = [
    { baseUrl: base('&kind=asr&lang=ja&variant=gemini'), vssId: 'a.ja', languageCode: 'ja', kind: 'asr', name: { simpleText: '日本語 (自動生成)' } },
    { baseUrl: base('&lang=ja'), vssId: '.ja', languageCode: 'ja', name: { simpleText: '日本語' } },
  ];
  const s = { VIDEO, ad: true, asked: [], set: [], current: {} };
  const player = {
    classList: { contains: (c) => c === 'ad-showing' && s.ad },
    getPlayerState: () => 1,
    getPlayerResponse: () => ({ videoDetails: { videoId: VIDEO }, captions: { playerCaptionsTracklistRenderer: { captionTracks: list } } }),
    getAudioTrack: () => ({ captionTracks: list.map((t) => ({ vssId: t.vssId, url: t.baseUrl + (s.ad || !prepares ? '' : '&potc=1&pot=TOKEN') })) }),
    loadModule() {},
    getOption: (_m, name) => (name === 'track' ? s.current : list.map((t) => ({ vss_id: t.vssId, languageCode: t.languageCode, kind: t.kind ?? '' }))),
    setOption(_m, _n, t) {
      const same = (t.vss_id ?? '') === (s.current.vss_id ?? '');
      s.current = t;
      s.set.push(t.vss_id ?? 'off');
      if (same || !t.vss_id) return;
      const xhr = new s.page.XMLHttpRequest();
      xhr.open('GET', `${list.find((x) => x.vssId === t.vss_id).baseUrl}&fmt=json3&pot=TOKEN&c=WEB`);
      setTimeout(() => xhr.respond(fixture('youtube-auto.json')), 5);
    },
  };
  s.page = fakePage({
    href: `https://www.youtube.com/watch?v=${VIDEO}`,
    window: {
      ytcfg: { get: (k) => (k === 'INNERTUBE_CLIENT_NAME' ? 'WEB' : undefined) },
      fetch: async (address) => {
        const q = new URL(address).searchParams;
        s.asked.push(q);
        return ok(q.get('pot') === 'TOKEN' && q.get('c') === 'WEB' ? fixture(q.get('kind') === 'asr' ? 'youtube-auto.json' : 'youtube-manual.json') : '');
      },
    },
  });
  s.page.document.getElementById = (id) => (id === 'movie_player' ? player : null);
  runPage(s.page, 'youtube-page.js');
  return s;
}

test('YouTube source: waits for the ad to end, then loads both kinds without touching the player', async () => {
  const s = fakeYoutube();
  await withPage(s.page, async () => {
    const { createSubtitleSource } = await import('../src/subtitles/youtube.js');
    const source = createSubtitleSource({ onError: assert.fail });
    let done = false;
    const loading = source.loadTrack('a.ja').then((cues) => { done = true; return cues; });
    await new Promise((r) => setTimeout(r, 900));
    assert.equal(done, false, 'still waiting during the ad');
    s.ad = false;
    assert.equal((await loading)[0].text, '今日は天気がいいですね');
    assert.equal((await source.loadTrack('.ja'))[0].text, '図書館で本を借りました。');
    const written = s.asked.at(-1);
    assert.deepEqual([written.get('kind'), written.get('variant'), written.get('c')], [null, null, 'WEB']);
    assert.deepEqual(s.set, [], 'the viewer’s caption setting was never touched');
    source.destroy();
  });
});

test('YouTube source: without a prepared token, a track that is already on is loaded again and put back', async () => {
  const s = fakeYoutube({ prepares: false });
  s.ad = false;
  s.current = { vss_id: 'a.ja', languageCode: 'ja', kind: 'asr' };
  await withPage(s.page, async () => {
    const { createSubtitleSource } = await import('../src/subtitles/youtube.js');
    const source = createSubtitleSource({ onError: assert.fail });
    assert.equal((await source.loadTrack('a.ja'))[0].text, '今日は天気がいいですね');
    assert.deepEqual(s.set, ['off', 'a.ja', 'a.ja']);
    assert.equal(s.current.vss_id, 'a.ja');
    source.destroy();
  });
});

test('Netflix source: tracks from the player data, lazy tracks, seek, clear failures', async () => {
  const sought = [];
  const switched = [];
  let current = { trackId: 'T1', bcp47: 'en', displayName: 'English' };
  const player = {
    getMovieId: () => 801,
    getTimedTextTrackList: () => [
      { trackId: 'T0', isNoneTrack: true }, current,
      { trackId: 'T2', bcp47: 'ja', displayName: '日本語', rawTrackType: 'closedcaptions' },
      { trackId: 'T3', bcp47: 'ja', displayName: '日本語' },
      { trackId: 'T4', bcp47: 'ko', displayName: '한국어', isImageBased: true },
    ],
    getTimedTextTrack: () => current,
    setTimedTextTrack: async (t) => {
      switched.push(t.trackId);
      if (t.trackId === 'T3') {
        const xhr = new page.XMLHttpRequest();
        xhr.open('GET', 'https://ipv4-c001.oca.nflxvideo.net/?o=1&v=3');
        setTimeout(() => xhr.respond(fixture('netflix-imsc.xml')), 20);
      }
      current = t;
    },
    seek: (ms) => sought.push(ms), play() {}, pause() {},
  };
  let present = true;
  const page = fakePage({
    href: 'https://www.netflix.com/watch/801?trackId=1',
    window: {
      fetch: async (url) => ok(url.includes('imsc-file') ? fixture('netflix-imsc.xml') : ''),
      netflix: { appContext: { state: { playerApp: { getAPI: () => (present ? { videoPlayer: {
        getAllPlayerSessionIds: () => ['motion-billboard-1', 'watch-2'], getVideoPlayerBySessionId: (s) => (s === 'watch-2' ? player : { getMovieId: () => 5 }),
      } } : null) } } } },
    },
  });
  runPage(page, 'netflix-page.js');
  const manifest = JSON.stringify({ result: { movieId: 801, timedtexttracks: [
    { new_track_id: 'T2', language: 'ja', languageDescription: '日本語', rawTrackType: 'closedcaptions', ttDownloadables: {
      'imsc1.1': { urls: [{ cdn_id: 1, url: 'https://x.nflxvideo.net/imsc-file' }] } } },
    { new_track_id: 'T9', isNoneTrack: true, language: 'x' },
  ] } });
  assert.equal(vm.runInContext(`JSON.parse(${JSON.stringify(manifest)}).result.movieId`, page), 801, 'the page gets its data unchanged');

  await withPage(page, async () => {
    const { createSubtitleSource, createNetflixPlayer } = await import('../src/subtitles/netflix.js');
    const source = createSubtitleSource({ onError: assert.fail });
    const tracks = await source.listTracks();
    assert.deepEqual(tracks.map((t) => [t.id, t.lang, t.name]), [['T2', 'ja', '日本語 [CC]'], ['T3', 'ja', '日本語'], ['T1', 'en', 'English'], ['T4', 'ko', '한국어']]);
    assert.deepEqual(tracks.filter((t) => t.image).map((t) => t.id), ['T4'], 'picture subtitles are listed but marked');
    assert.equal((await source.loadTrack('T2'))[0].text, 'この運命に逆らう');
    assert.deepEqual(switched, [], 'a described track needs no switching');
    assert.equal((await source.loadTrack('T3')).length, 4);
    assert.deepEqual(switched, ['T3', 'T1'], 'the viewer’s own choice is restored');
    source.destroy();

    const control = createNetflixPlayer();
    await control.seek(12345.6);
    assert.deepEqual(sought, [12346]);
    present = false;
    await assert.rejects(control.seek(1), { code: 'player-not-found' });
  });
});

/** Netflix with Japanese already on. `where` says how its file can be found. */
async function netflixAlreadyOn(where) {
  const track = { trackId: 'T3', bcp47: 'ja', displayName: 'Japanese [CC]' };
  const none = { trackId: 'T0', isNoneTrack: true };
  const switched = [];
  let current = track;
  const load = () => { const xhr = new page.XMLHttpRequest(); xhr.open('GET', 'https://ipv4-c001.oca.nflxvideo.net/?o=1'); xhr.respond(fixture('netflix-imsc.xml')); };
  const player = {
    getMovieId: () => 900, getTimedTextTrackList: () => [none, track], getTimedTextTrack: () => current,
    async setTimedTextTrack(t) { switched.push(t.trackId); if (t !== current && t === track && where === 'switch') load(); current = t; },
    ...(where === 'player' && { inner: { list: [{ type: 'timedtext', trackId: 'T3', urls: [{ url: 'https://x.nflxvideo.net/imsc-file' }] }] } }),
  };
  const page = fakePage({ href: 'https://www.netflix.com/watch/801', window: {
    Node: class {}, fetch: async (url) => ok(url.includes('imsc-file') ? fixture('netflix-imsc.xml') : ''),
    netflix: { appContext: { state: { playerApp: { getAPI: () => ({ videoPlayer: { getAllPlayerSessionIds: () => ['watch-1'], getVideoPlayerBySessionId: () => player } }) } } } },
  } });
  runPage(page, 'netflix-page.js');
  if (where === 'episode') {
    vm.runInContext(`JSON.parse(${JSON.stringify(JSON.stringify({ result: { movieId: 900, timedtexttracks: [{ new_track_id: 'T3', language: 'ja', ttDownloadables: { 'imsc1.1': { urls: [{ url: 'https://x.nflxvideo.net/imsc-file' }] } } }] } }))})`, page);
  }
  if (where === 'loaded') load();
  return withPage(page, async () => {
    const { createSubtitleSource } = await import('../src/subtitles/netflix.js');
    const source = createSubtitleSource({ onError: assert.fail });
    try { return { switched, text: (await source.loadTrack('T3'))[0].text, now: current.trackId }; } finally { source.destroy(); }
  });
}

test('Netflix source: Japanese already on, found in each possible place', async () => {
  for (const where of ['episode', 'player', 'loaded']) {
    const r = await netflixAlreadyOn(where);
    assert.deepEqual([r.text, r.switched], ['この運命に逆らう', []], where);
  }
  const r = await netflixAlreadyOn('switch');
  assert.deepEqual([r.text, r.switched, r.now], ['この運命に逆らう', ['T0', 'T3'], 'T3']);
});
