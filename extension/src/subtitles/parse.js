import { decodeEntities, find, local, parseXml } from './xml.js';

/**
 * Subtitle files -> Cue[]. Pure: no DOM, no chrome.*.
 * Cue: { id, startMs, endMs, text, auto }   sorted, never overlapping
 */

const SPACELESS = /^(ja|zh|yue|cmn|th|lo|km|my)\b/i;
const CJK = /[\u3000-\u30ff\u3400-\u9fff\uf900-\ufaff\uff00-\uffef]/;

export class SubtitleError extends Error {
  /** @param {string} code short code for the interface */
  constructor(code, message) {
    super(message);
    this.code = code;
  }
}

/** Characters used only in vertical text, mapped to their everyday form. */
const VERTICAL = {
  '︐': '、', '︑': '、', '︒': '。', '︓': '：', '︔': '；', '︕': '！', '︖': '？', '︙': '…', '︰': '…',
  '︱': '—', '︲': '–', '︵': '（', '︶': '）', '︷': '｛', '︸': '｝', '︹': '〔', '︺': '〕', '︻': '【',
  '︼': '】', '︽': '《', '︾': '》', '︿': '〈', '﹀': '〉', '﹁': '「', '﹂': '」', '﹃': '『', '﹄': '』',
  '﹇': '［', '﹈': '］',
};

/** Tidy one line of text: invisible marks out, spaces squeezed. */
function cleanLine(line) {
  return line
    .replace(/[\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g, '')
    .replace(/[\ufe10-\ufe19\ufe30-\ufe48]/g, (c) => VERTICAL[c] ?? c)
    .replace(/[ \t\u00a0]+/g, ' ')
    .trim();
}

/**
 * Subtitle files break long Japanese sentences to fit the screen. Join those
 * back, so a word is never split, but keep breaks between speakers or sentences.
 */
export function cleanText(text, lang = 'ja') {
  const lines = text.split(/\r\n|\r|\n/).map(cleanLine).filter(Boolean);
  let out = '';
  for (const line of lines) {
    if (!out) { out = line; continue; }
    const newVoice = /^[-‐–—－(（「『【〈《♪>＞・]/.test(line);
    const finished = /[。！？!?」』）)】〉》♪…]$/.test(out);
    if (newVoice || finished) out += `\n${line}`;
    else if (SPACELESS.test(lang) && (CJK.test(out.at(-1)) || CJK.test(line[0]))) out += line;
    else out += ` ${line}`;
  }
  return out;
}

/**
 * Sort, merge repeats, and remove overlaps. Two texts on screen together become
 * one cue with both; a small overlap shortens the earlier cue.
 */
export function tidyCues(cues, { auto = false, prefix = 'c' } = {}) {
  const sorted = cues
    .filter((c) => c.text && Number.isFinite(c.startMs) && c.endMs > c.startMs)
    .sort((a, b) => a.startMs - b.startMs || a.endMs - b.endMs);
  const out = [];
  for (const cue of sorted) {
    const last = out[out.length - 1];
    if (last) {
      const overlap = last.endMs - cue.startMs;
      const shorter = Math.min(last.endMs - last.startMs, cue.endMs - cue.startMs);
      if (last.text === cue.text && overlap >= -50) {
        last.endMs = Math.max(last.endMs, cue.endMs);
        continue;
      }
      if (overlap > 0 && overlap > shorter * 0.5) {
        if (!last.text.split('\n').includes(cue.text)) last.text += `\n${cue.text}`;
        last.endMs = Math.max(last.endMs, cue.endMs);
        continue;
      }
      if (overlap > 0) last.endMs = cue.startMs;
    }
    out.push({ startMs: cue.startMs, endMs: cue.endMs, text: cue.text });
  }
  return out.map((c) => ({
    id: `${prefix}${Math.round(c.startMs)}`, startMs: Math.round(c.startMs), endMs: Math.round(c.endMs), text: c.text, auto,
  }));
}

// ------------------------------------------------- automatic captions: words

const SENTENCE_END = /[。．！？!?]$/;
// Endings that close a spoken Japanese sentence…
const POLITE_END = /(?:です|ます|ました|でした|ません|ましょう|ください|だった|だよ|だね|ですね|ですよ|ますね|ますよ|ですか|ますか|でしょう|かな|よね)$/;
// …unless one of these follows and carries it on.
const CARRIES_ON = /^(?:ね|よ|か|が|けど|けれど|から|ので|し|の|って|と|ん|な|さ|わ|ば|た|て|で|。|、|！|？)/;

/**
 * Group timed words into readable lines. YouTube's automatic captions roll: each
 * piece of text overlaps the next and breaks anywhere, so its own line breaks are
 * dropped and new ones placed at sentence ends and silences.
 * @param {{text:string, startMs:number, endMs?:number}[]} words
 */
export function wordsToCues(words, { lang = 'ja' } = {}) {
  const spaceless = SPACELESS.test(lang);
  const MAX_CHARS = spaceless ? 30 : 84;
  const MIN_CHARS = spaceless ? 8 : 24;
  const MAX_MS = 8000;
  const PAUSE_MS = 700;
  const perChar = spaceless ? 220 : 90;

  const list = words
    .map((w) => ({ ...w, text: w.text.replace(/\s+/g, ' ') }))
    .filter((w) => w.text.trim())
    .sort((a, b) => a.startMs - b.startMs);
  const spokenEnd = (i) => {
    const w = list[i];
    const guess = w.startMs + 250 + w.text.trim().length * perChar;
    return Math.min(guess, w.endMs ?? Infinity, list[i + 1]?.startMs ?? Infinity);
  };

  const cues = [];
  let line = '';
  let first = 0;
  const flush = (i) => {
    const text = cleanLine(line);
    if (text) cues.push({ startMs: list[first].startMs, endMs: Math.max(spokenEnd(i), list[first].startMs + 200), text });
    line = '';
    first = i + 1;
  };
  for (let i = 0; i < list.length; i++) {
    line += list[i].text;
    const next = list[i + 1];
    if (!next) { flush(i); break; }
    const soFar = line.trim();
    const pause = next.startMs - spokenEnd(i);
    const nextText = next.text.trim();
    const wouldBe = soFar.length + nextText.length;
    if (
      SENTENCE_END.test(soFar)
      || (!spaceless && soFar.length > 8 && soFar.endsWith('.'))
      || /^(?:\[|［|♪)/.test(nextText)
      || pause >= PAUSE_MS
      || (spaceless && soFar.length >= MIN_CHARS && POLITE_END.test(soFar) && !CARRIES_ON.test(nextText))
      || (soFar.length >= MIN_CHARS && pause >= 300)
      || wouldBe > MAX_CHARS
      || next.startMs - list[first].startMs > MAX_MS
    ) flush(i);
  }
  return cues;
}

// ------------------------------------------------------------------- YouTube

/** YouTube's JSON captions (fmt=json3). */
export function parseYoutubeJson(data, { auto = false, lang = 'ja' } = {}) {
  if (typeof data === 'string') data = JSON.parse(data);
  const events = data?.events;
  if (!Array.isArray(events)) throw new SubtitleError('bad-format', 'YouTube sent captions in a form this version does not know.');
  const pens = data.pens ?? [];
  // Ruby: a pen marks its text as base (1), bracket (2) or reading (4, 5, …).
  const isReading = (seg) => {
    const pen = pens[seg.pPenId];
    return Number(pen?.rbRuby ?? pen?.rb ?? 0) > 1;
  };
  const words = [];
  const cues = [];
  let wordTimed = false;
  // Automatic captions sometimes come as two-line pages without word times.
  const rows = events.filter((e) => e.segs && e.tStartMs !== undefined && !e.aAppend);
  for (const e of events) {
    if (!e.segs || e.tStartMs === undefined) continue;
    const endMs = e.tStartMs + (e.dDurationMs ?? 0);
    const segs = e.segs.filter((s) => s.utf8 && !isReading(s));
    if (segs.some((s) => s.tOffsetMs)) wordTimed = true;
    for (const s of segs) {
      if (e.aAppend && !s.utf8.trim()) continue; // the "new line" of a rolling window
      words.push({ text: s.utf8.replace(/\n/g, ' '), startMs: e.tStartMs + (s.tOffsetMs ?? 0), endMs: endMs || undefined });
    }
    cues.push({ startMs: e.tStartMs, endMs, text: cleanText(segs.map((s) => s.utf8).join(''), lang) });
  }
  // Someone may upload word-timed captions by hand; those roll as well.
  const list = !auto ? cues : wordsToCues(wordTimed ? words : spreadWords(rows, lang), { lang });
  return tidyCues(list, { auto });
}

/** Words with estimated times: each page's text spread evenly until it ends or the next page starts. */
function spreadWords(rows, lang) {
  const segmenter = new Intl.Segmenter(lang, { granularity: 'word' });
  return rows.flatMap((e, i) => {
    const text = cleanText(e.segs.map((s) => s.utf8 ?? '').join(''), lang).replace(/\n/g, SPACELESS.test(lang) ? '' : ' ');
    const end = Math.min(e.tStartMs + (e.dDurationMs || 3000), rows[i + 1]?.tStartMs ?? Infinity);
    const per = (end - e.tStartMs) / (text.length || 1);
    const parts = [];
    for (const { segment, index, isWordLike } of segmenter.segment(text)) {
      // Punctuation stays with the word before it, a bracket or note opens its own piece.
      if (!isWordLike && parts.length && !/^[\s[［♪「『（(]/.test(segment)) { parts.at(-1).text += segment; continue; }
      parts.push({ text: segment, startMs: Math.round(e.tStartMs + index * per), endMs: Math.round(end) });
    }
    return parts;
  });
}

/** YouTube's XML captions: <timedtext format="3"> or the older <transcript>. */
export function parseYoutubeXml(source, { auto = false, lang = 'ja' } = {}) {
  const root = parseXml(source);
  const old = [...find(root, 'text')];
  if (old.length && [...find(root, 'transcript')].length) {
    return tidyCues(old.map((t) => {
      const startMs = Number(t.attrs.start) * 1000;
      // This format escapes its text twice.
      return { startMs, endMs: startMs + Number(t.attrs.dur ?? 2) * 1000, text: cleanText(decodeEntities(textOf(t)), lang) };
    }), { auto });
  }
  const readings = new Set([...find(root, 'pen')].filter((p) => Number(p.attrs.rb) > 1).map((p) => p.attrs.id));
  const words = [];
  const cues = [];
  let wordTimed = false;
  for (const p of find(root, 'p')) {
    if (p.attrs.t === undefined) continue;
    const start = Number(p.attrs.t);
    const end = start + Number(p.attrs.d ?? 0);
    let text = '';
    for (const child of p.children) {
      if (typeof child === 'string') {
        text += child;
        if (child.trim()) words.push({ text: child.replace(/\n/g, ' '), startMs: start, endMs: end || undefined });
      } else if (local(child.name) === 's' && !readings.has(child.attrs.p)) {
        const piece = textOf(child);
        if (child.attrs.t) wordTimed = true;
        text += piece;
        if (piece.trim()) words.push({ text: piece.replace(/\n/g, ' '), startMs: start + Number(child.attrs.t ?? 0), endMs: end || undefined });
      } else if (local(child.name) === 'br') text += '\n';
    }
    cues.push({ startMs: start, endMs: end, text: cleanText(text, lang) });
  }
  if (!cues.length && !/<(?:timedtext|transcript)\b/.test(source)) {
    throw new SubtitleError('bad-format', 'YouTube sent captions in a form this version does not know.');
  }
  return tidyCues(auto && wordTimed ? wordsToCues(words, { lang }) : cues, { auto });
}

const textOf = (node) => node.children.map((c) => (typeof c === 'string' ? c : local(c.name) === 'br' ? '\n' : textOf(c))).join('');

// --------------------------------------------------------------- TTML / IMSC

/** Local-name lookup, because files choose their own prefixes. */
const attr = (node, name) => {
  for (const [k, v] of Object.entries(node.attrs)) if (local(k) === name) return v;
  return undefined;
};

function ttmlClock(tt) {
  const frameRate = Number(attr(tt, 'frameRate') ?? 30);
  const [num, den] = (attr(tt, 'frameRateMultiplier') ?? '1 1').split(/[\s:]+/).map(Number);
  const frames = frameRate * (num / (den || 1) || 1);
  const sub = Number(attr(tt, 'subFrameRate') ?? 1);
  const ticks = Number(attr(tt, 'tickRate') ?? (attr(tt, 'frameRate') ? frames * sub : 1));
  const unit = { h: 3600000, m: 60000, s: 1000, ms: 1, f: 1000 / frames, t: 1000 / ticks };
  return (value) => {
    if (value === undefined) return NaN;
    const offset = value.match(/^([\d.]+)(ms|h|m|s|f|t)$/);
    if (offset) return Number(offset[1]) * unit[offset[2]];
    const clock = value.match(/^(\d+):(\d\d):(\d\d(?:\.\d+)?)(?::(\d+)(?:\.\d+)?)?$/);
    if (!clock) return NaN;
    return Number(clock[1]) * 3600000 + Number(clock[2]) * 60000 + Number(clock[3]) * 1000 + Number(clock[4] ?? 0) * unit.f;
  };
}

/** TTML / IMSC text subtitles, including Japanese ruby and vertical layout. */
export function parseTtml(source, { lang, auto = false } = {}) {
  const root = parseXml(source);
  const [tt] = find(root, 'tt');
  if (!tt) throw new SubtitleError('bad-format', 'This is not a TTML subtitle file.');
  lang ??= attr(tt, 'lang') || 'ja';
  const time = ttmlClock(tt);

  // Ruby may be set on the span or through a named style, which may point on.
  const styles = new Map([...find(tt, 'style')].map((s) => [s.attrs['xml:id'] ?? attr(s, 'id'), s]));
  const rubyOf = (node, depth = 0) => {
    const own = attr(node, 'ruby');
    if (own || depth > 5) return own;
    for (const id of (node.attrs.style ?? '').split(/\s+/)) {
      const found = styles.has(id) && rubyOf(styles.get(id), depth + 1);
      if (found) return found;
    }
    return undefined;
  };
  const isReading = (node) => ['text', 'textContainer', 'delimiter'].includes(rubyOf(node));

  let images = 0;
  const cues = [];
  const read = (node, preserve) => node.children.map((c) => {
    if (typeof c === 'string') return preserve ? c : c.replace(/\s+/g, ' ');
    const tag = local(c.name);
    if (tag === 'br') return '\n';
    if (tag === 'image') { images++; return ''; }
    if (tag === 'metadata' || isReading(c)) return '';
    return read(c, preserve);
  }).join('');

  const walk = (node, from, until, keepSpace) => {
    const begin = time(attr(node, 'begin'));
    const start = from + (begin || 0);
    const end = time(attr(node, 'end'));
    const dur = time(attr(node, 'dur'));
    let stop = until;
    if (Number.isFinite(end)) stop = Math.min(stop, from + end);
    if (Number.isFinite(dur)) stop = Math.min(stop, start + dur);
    const space = node.attrs['xml:space'];
    const preserve = space ? space === 'preserve' : keepSpace;
    if (local(node.name) === 'p') {
      const timed = node.children.filter((c) => typeof c !== 'string' && attr(c, 'begin') !== undefined);
      if (Number.isFinite(begin) || !timed.length) {
        if (Number.isFinite(stop)) cues.push({ startMs: start, endMs: stop, text: cleanText(read(node, preserve), lang) });
      } else {
        for (const span of timed) {
          const s = start + time(attr(span, 'begin'));
          const e = start + time(attr(span, 'end'));
          cues.push({ startMs: s, endMs: e || s + time(attr(span, 'dur')), text: cleanText(read(span, preserve), lang) });
        }
      }
      return;
    }
    if (attr(node, 'backgroundImage')) images++;
    for (const child of node.children) if (typeof child !== 'string') walk(child, start, stop, preserve);
  };
  const [body] = find(tt, 'body');
  if (body) walk(body, 0, Infinity, tt.attrs['xml:space'] === 'preserve');

  const out = tidyCues(cues, { auto });
  if (!out.length && images) throw new SubtitleError('image-subtitles', 'These subtitles are pictures, not text, so words cannot be read from them.');
  return out;
}

// -------------------------------------------------------------------- WebVTT

export function parseVtt(source, { lang = 'ja', auto = false } = {}) {
  if (!/^\ufeff?WEBVTT/.test(source)) throw new SubtitleError('bad-format', 'This is not a WebVTT subtitle file.');
  const stamp = '(?:(\\d+):)?(\\d\\d):(\\d\\d)[.,](\\d{3})';
  const timing = new RegExp(`^\\s*${stamp}\\s*-->\\s*${stamp}`);
  const ms = (h, m, s, f) => Number(h ?? 0) * 3600000 + Number(m) * 60000 + Number(s) * 1000 + Number(f);
  const cues = [];
  for (const block of source.replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
    if (/^(?:NOTE|STYLE|REGION)\b/.test(block)) continue;
    const lines = block.split('\n');
    const at = lines.findIndex((l) => timing.test(l));
    if (at < 0) continue;
    const m = lines[at].match(timing);
    const text = lines.slice(at + 1).join('\n')
      .replace(/<rt\b[^>]*>[\s\S]*?(?:<\/rt>|(?=<\/ruby>))/g, '')
      .replace(/<rp\b[^>]*>[\s\S]*?<\/rp>/g, '')
      .replace(/<\/?[a-z\d][^>]*>/gi, '');
    cues.push({ startMs: ms(...m.slice(1, 5)), endMs: ms(...m.slice(5, 9)), text: cleanText(decodeEntities(text), lang) });
  }
  return tidyCues(cues, { auto });
}

/** Work out the format from the text itself. */
export function parseSubtitles(source, options = {}) {
  const head = source.slice(0, 2000).trimStart();
  if (!head) throw new SubtitleError('empty', 'The subtitle file came back empty.');
  if (/^\ufeff?WEBVTT/.test(head)) return parseVtt(source, options);
  if (head[0] === '{') return parseYoutubeJson(source, options);
  if (/<(?:\w+:)?tt[\s>]/.test(head)) return parseTtml(source, options);
  if (/<(?:timedtext|transcript)\b/.test(head)) return parseYoutubeXml(source, options);
  throw new SubtitleError('bad-format', 'The subtitles came in a form this version does not know.');
}
