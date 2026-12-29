import { Popup } from './popup.js';
import { listsFor } from '../core/frequency.js';
import { headingTo } from './place.js';
import { groupMatches, hasJapanese, sentenceAt } from './text.js';
import { hitTest, textAround, wordBox, isVertical } from './scan.js';
import { describeMissing, describeResult, lostNotice } from './cards.js';
import { createWordSound } from './word-sound.js';
import { createCardEditor } from './card-editor.js';
import { applyEdit } from '../core/card-edit.js';

const COUNT_AFTER_MS = 400;
const LEAVE_MS = 220;
const REACH = 24;
const DEPTH = 3;
/** How long "Edit" is offered after a card was made. */
const OFFER_MS = 6000;
/** From the pointer reaching a word to its popup being drawn, in ms. Read by the tests. */
export const timings = [];

/**
 * Looks words up and runs the popups. The page reader and the video overlay only tell it what is
 * under the pointer:
 *
 * Target: { key, text, index, start?, kind:'page'|'video'|'nested', level?, delay?, vertical?, prefer?, sticky?,
 *   box(start,length) -> rect, sentence:{text,start}, media?:{recorder,cue}, source?, wordKey?,
 *   onShow?(start,length), onHide?(), onCard?(), onEdit?(open) }
 * `index` and `start` are positions in `text`; `sentence.start` is where the sentence begins in `text`.
 */
export function createSession({ host, rpc, cards, settings, dictionaries, onWords, onLookup }) {
  /** open popups, one inside the other */
  const stack = [];
  let pending = null;
  let mouse = { x: 0, y: 0 };
  let hideTimer = 0;
  const found = new Map();
  const tokens = new Map();
  const counted = new Map();
  /** word key -> promise of the id of the card made here last, for definitions added to it */
  const made = new Map();
  const sound = createWordSound({ rpc });
  const editor = createCardEditor({ host, rpc });
  /** the notice that offers Edit after a popup closed */
  let offered = null;

  // ------------------------------------------------------------ looking up

  const remember = (map, key, make, limit = 200) => {
    if (map.has(key)) return map.get(key);
    const value = make();
    map.set(key, value);
    Promise.resolve(value).catch(() => map.delete(key));
    if (map.size > limit) map.delete(map.keys().next().value);
    return value;
  };
  const lookup = (text) => remember(found, text, () => rpc('dict.lookup', { text }));
  const tokenize = (text) => remember(tokens, text, async () => (await rpc('dict.tokenize', { texts: [text] })).tokens[0]);

  async function find(target) {
    const { text, index } = target;
    let start = target.start;
    let wordKey = target.wordKey;
    if (start === undefined) {
      // Use the whole word even when the pointer is on its second half.
      const { sentence } = target;
      const at = index - sentence.start;
      const token = (await tokenize(sentence.text).catch(() => []))?.find((t) => t.start <= at && at < t.end);
      start = token?.isWord ? sentence.start + token.start : index;
      wordKey = token?.wordKey;
    }
    let matches = await lookup(text.slice(start, start + REACH));
    if (!matches?.length && start !== index) {
      start = index;
      matches = await lookup(text.slice(start, start + REACH));
    }
    if (!matches?.length) return null;
    const s = settings();
    const groups = groupMatches(matches, s.dictionaryOrder);
    if (!groups.length) return null;
    // Same spelling, several readings: the sentence analysis knows which one is likelier.
    const likely = groups.findIndex((g) => g.wordKey === wordKey && g.source === groups[0].source);
    if (likely > 0) groups.unshift(...groups.splice(likely, 1));
    return { groups, start, length: groups[0].source.length };
  }

  // ------------------------------------------------------------ hovering

  function hover(target) {
    if (editor.open) return;
    const level = target.level ?? 0;
    clearTimeout(hideTimer);
    if (stack[level]?.target.key === target.key) { cancel(); scheduleHide(level + 1); return; }
    if (pending?.target.key === target.key) return;
    cancel();
    const p = pending = { target, at: performance.now(), result: find(target) };
    p.result.catch(() => {});
    const open = stack[level];
    let delay = target.delay ?? settings().popup.delayMs;
    if (open && target.towards) delay = Math.max(delay, 260);
    p.timer = setTimeout(() => openWhenReady(p), delay);
  }

  function cancel() {
    clearTimeout(pending?.timer);
    pending = null;
  }

  async function openWhenReady(p) {
    let result = null;
    let error = null;
    try { result = await p.result; } catch (e) { error = e; }
    if (pending !== p) return;
    pending = null;
    if (error) {
      close(p.target.level ?? 0);
      if (error.stale || p.target.kind === 'video') host.toast({ icon: 'alert', tone: 'bad', text: error.message, ms: 4000 });
      return;
    }
    if (!result) { scheduleHide(p.target.level ?? 0); return; }
    show(p.target, result, p.at);
  }

  function show(target, { groups, start, length }, at) {
    const level = target.level ?? 0;
    close(level);
    const s = settings();
    const item = { target, level, start, length };
    const options = {
      width: level ? Math.min(380, s.popup.width) : s.popup.width, maxHeight: level ? Math.min(340, s.popup.maxHeight) : s.popup.maxHeight,
      examples: s.popup.examples, showCount: s.lookupCount.showInPopup, frequency: s.frequency.shown, frequencyLists: listsFor(s),
      recordings: s.audio?.wordRecordings !== false,
    };
    item.popup = new Popup({
      groups, options, master: s.masterDictionary, dictNames: dictionaries(),
      on: {
        pick: (senses, entry, group) => makeCard(item, group, senses, entry),
        sense: (sense, status, group) => change(item, group, 'word.setSense', { sense, status }),
        all: (status, group) => change(item, group, 'word.setAll', { status, onlyNew: true }),
        flags: (flags, group) => change(item, group, 'word.setFlags', flags),
        confirm: (sense, saved, group) => change(item, group, 'card.confirmGuess', { cardId: saved?.cardId, senseId: sense.id }),
        extra: (sense, group) => addDefinition(item, group, sense),
        edit: (cardId, group) => editCard({ cardId, word: group.term, onEdit: target.onEdit }),
        play: (group) => playWord(item, group),
        page: () => { count(item); reposition(item); },
        hover: () => { clearTimeout(hideTimer); if (pending && (pending.target.level ?? 0) <= level) cancel(); if (stack.length > level + 1) scheduleHide(level + 1); },
        move: (e) => { mouse = { x: e.clientX, y: e.clientY }; nested(item, e); },
        leave: () => { if (!target.sticky) scheduleHide(level); },
      },
    });
    stack[level] = item;
    host.look({ theme: target.kind === 'video' && s.popup.theme === 'auto' ? 'dark' : s.popup.theme, fontSize: s.popup.fontSize });
    host.root.insertBefore(item.popup.el, host.toasts);
    host.mount();
    reposition(item);
    target.onShow?.(start, length);
    item.shownAt = performance.now();
    if (at) timings.push(Math.round((item.shownAt - at) * 10) / 10);
    if (timings.length > 50) timings.shift();
    count(item);
    for (const key of new Set(groups.map((g) => g.wordKey))) rpc('card.own', { wordKey: key }).then((own) => item.popup.setCards(own)).catch(() => {});
  }

  function reposition(item) {
    const { target, start, length, popup } = item;
    const box = target.box(start, length);
    if (!box || box.bottom < 0 || box.top > innerHeight || box.right < 0 || box.left > innerWidth) return close(item.level);
    popup.position(box, { vertical: target.vertical, prefer: target.prefer ?? (item.level ? 'below' : 'above'), scale: host.scale });
  }

  /** The total goes up once a word has really been looked at, not when the pointer only passed over it. */
  function count(item) {
    clearTimeout(item.countTimer);
    const { popup } = item;
    const { group } = popup;
    const on = settings().lookupCount.enabled;
    const soon = on && Date.now() - (counted.get(group.wordKey) ?? 0) > 10000;
    popup.setCount((group.state?.lookups ?? 0) + (soon ? 1 : 0));
    item.countTimer = setTimeout(async () => {
      if (stack[item.level] !== item || popup.group !== group) return;
      // The word on the page may be stored under another spelling than the one the popup shows.
      onLookup?.([group.wordKey, item.level ? null : item.target?.wordKey]);
      if (!on) return;
      try {
        const { count: total } = await rpc('word.recordLookup', { wordKey: group.wordKey });
        counted.set(group.wordKey, Date.now());
        if (typeof total !== 'number') return;
        if (group.state) group.state.lookups = total;
        if (popup.group === group) popup.setCount(total);
      } catch { /* a missed count is not worth a message */ }
    }, COUNT_AFTER_MS);
  }

  /** Words inside our own popup. */
  function nested(item, e) {
    const mode = settings().popup.nested;
    const level = item.level + 1;
    if (mode === 'off' || level >= DEPTH || (mode === 'shift' && !e.shiftKey)) return;
    if (!e.target.closest?.('[data-ja]')) return;
    const hit = hitTest(e.clientX, e.clientY, host.shadow);
    if (!hit || !hasJapanese(hit.node.data[hit.offset])) return;
    const target = pageTarget(hit, { kind: 'nested', level });
    if (!target) return;
    target.delay = mode === 'pause' ? 400 : 60;
    // The title of a word is already open as this popup.
    if (hit.el.closest?.('.term') && target.index === 0 && item.popup.group.term === target.text) return;
    hover(target);
  }

  function scheduleHide(level = 0) {
    clearTimeout(hideTimer);
    if (!stack[level]) return;
    hideTimer = setTimeout(() => close(level), LEAVE_MS);
  }

  /** The pointer is on nothing. */
  function leave() {
    if (pending) cancel();
    if (stack[0] && !stack[0].target.sticky) scheduleHide(0);
  }

  function close(level = 0) {
    while (stack.length > level) {
      const item = stack.pop();
      clearTimeout(item.countTimer);
      clearTimeout(item.closeTimer);
      item.popup.el.remove();
      item.closed = true;
      if (item.target.media) sound.stop(); // the video goes on and may be recorded
      item.target.onHide?.();
      const left = (item.offer?.until ?? 0) - Date.now();
      if (left > 500) offer({ ...item.offer.toast, ms: left });
    }
    if (!stack.length) host.unmount();
  }

  // ------------------------------------------------------------ acting

  async function change(item, group, type, payload) {
    const { popup } = item;
    try {
      const state = await rpc(type, { wordKey: group.wordKey, ...payload });
      if (payload.sense) popup.progress.delete(payload.sense.id);
      group.state = state;
      found.clear();
      popup.message = null;
      popup.refresh();
      onWords?.({ [group.wordKey]: state });
    } catch (e) {
      popup.say({ text: e.message, tone: 'bad' });
    }
  }

  async function playWord({ popup }, group) {
    if (popup.sounds.has(group)) return; // on its way, or known to be missing
    popup.setSound(group, 'busy');
    let state = null;
    try {
      if (!await sound.play(group)) state = 'none';
    } catch {
      popup.say({ text: 'The recording could not be loaded. Are you online?', tone: 'bad' });
    }
    popup.setSound(group, state);
  }

  function offer(toast) {
    offered?.(null);
    offered = host.toast(toast);
  }

  const formLook = (kind) => {
    const { theme, fontSize } = settings().popup;
    host.look({ theme: kind === 'video' && theme === 'auto' ? 'dark' : theme, fontSize });
  };
  function clear() {
    for (const item of stack) item.offer = null;
    cancel();
    close();
  }

  /** Change a card that was made here. `onEdit` holds the video meanwhile. */
  async function editCard({ cardId, word, onEdit }) {
    offered?.(null);
    offered = null;
    try {
      const result = await editor.show({ cardId, onEdit(open) { onEdit?.(open); if (open) { formLook(onEdit && 'video'); clear(); } } });
      if (!result) return;
      host.toast({ word, text: !result.queued ? 'Card updated.' : result.offline ? 'Changes saved here. They go to Anki when Anki is open.' : result.error,
        icon: result.queued ? 'clock' : 'check', tone: result.queued ? 'queued' : 'good', ms: result.queued ? 7000 : 2200 });
    } catch (e) {
      host.toast({ word, text: e.message, icon: 'alert', tone: 'bad', ms: 6000 });
    }
  }

  /** Show the card's note in Anki's own browser. */
  async function openInAnki(cardId, word) {
    try {
      await rpc('card.open', { cardId });
    } catch (e) {
      host.toast({ word, text: e.message, icon: 'alert', tone: 'bad', ms: 6000 });
    }
  }

  /** For people who want to see each card before it is added. Undefined when that is off. */
  const reviewer = (onEdit) => (settings().anki.editFirst ? async (draft) => {
    const result = await editor.show({ draft, onEdit(open) { onEdit?.(open); if (open) { formLook(onEdit && 'video'); clear(); } } });
    return result && applyEdit(draft, result.edit);
  } : undefined);

  /** One click. The popup answers at once; sound, picture and Anki follow in the background. */
  async function makeCard(item, group, senses, entry, again = {}) {
    const { popup, target } = item;
    popup.say(null);
    popup.setProgress(senses, { kind: 'creating', text: 'Saving…' });
    if (target.media) sound.stop(); // the rest of the line is being recorded
    target.onCard?.();
    const extras = popup.waitingExtras(group);
    const making = cards.make({
      ...again, group, senses, entry, extras, surface: group.source, sentence: target.sentence.text, sentenceStart: item.start - target.sentence.start,
      media: target.media, source: target.source?.() ?? pageSource(), review: reviewer(target.onEdit),
    });
    const before = made.get(group.wordKey);
    made.set(group.wordKey, making.then(({ result: r }) => r.cardId ?? r.duplicate?.cardId ?? before, () => before));
    const { result, draft, missing } = await making;
    if (result.cancelled) { popup.setProgress(senses, null); return; }
    if (result.ok) for (const s of extras) popup.extras.set(s.id, 'on');
    const d = describeResult(result);
    const lost = d.kind === 'added' || d.kind === 'queued' ? describeMissing(missing) : '';
    const state = result.state ?? result.wordState;
    if (state) { group.state = state; found.clear(); onWords?.({ [group.wordKey]: state }); }
    popup.setProgress(senses, d.tag ? { kind: d.kind === 'added' ? 'in_flashcards' : d.kind, text: d.tag, icon: d.icon } : null);

    const retry = () => makeCard(item, group, senses, entry, { draft, allowDuplicate: d.kind === 'duplicate' });
    const actions = d.kind === 'duplicate' ? [{ label: 'Add another', run: retry, main: true }, { label: 'Leave it', run: () => popup.say(null) }]
      : d.kind === 'failed' ? [{ label: 'Try again', run: retry, main: true }]
        : result.cardId ? [{ label: 'Edit', run: () => editCard({ cardId: result.cardId, word: group.term, onEdit: target.onEdit }) }] : [];
    const editable = result.ok && actions.length > 0;
    if (result.cardId) popup.setCards(Object.fromEntries(senses.map((s) => [s.id, result.cardId])));
    const toast = { word: group.term, text: d.text, sub: lost, tone: d.tone, icon: d.icon ?? 'card', ms: editable ? OFFER_MS : actions.length ? 12000 : lost ? 6000 : 2200, actions };
    // A card that lost its sound or picture gets a notice of its own, popup open or not.
    if (lost && result.cardId) {
      host.toast(lostNotice({ word: group.term, missing, result,
        edit: () => editCard({ cardId: result.cardId, word: group.term, onEdit: target.onEdit }),
        open: () => openInAnki(result.cardId, group.term) }));
    }
    if (item.closed) {
      if (lost) return;
      if (editable) offer(toast); else host.toast(toast);
      return;
    }
    if (editable) popup.made = { group, run: actions[0].run }; // stays in the footer after the message
    if (editable && !lost) item.offer = { toast, until: Date.now() + OFFER_MS };
    popup.say({ text: [d.kind === 'added' && lost ? 'Added.' : d.text, lost].filter(Boolean).join(' '), tone: d.tone === 'queued' ? undefined : d.tone, actions });
    if (d.kind === 'added' && !lost) {
      const { message } = popup;
      setTimeout(() => { if (popup.message === message) popup.say(null); popup.setProgress(senses, null); }, 1500);
    }
    if (d.kind === 'added' && !lost && settings().popup.closeAfterCard && target.kind === 'video') {
      item.closeTimer = setTimeout(() => close(item.level), 900);
      popup.el.addEventListener('pointermove', () => clearTimeout(item.closeTimer), { once: true });
    }
  }

  /** One more click: put this definition under the one on the card, or keep it for the card to come. */
  async function addDefinition(item, group, sense) {
    const { popup } = item;
    const now = popup.extras.get(sense.id);
    if (now === 'busy' || now === 'on') return;
    if (now === 'wait') { popup.setExtra(sense, null); popup.say(null); return; }
    popup.setExtra(sense, 'busy');
    let text;
    let tone;
    let state = null;
    try {
      const cardId = await made.get(group.wordKey); // a card still being saved
      const r = await rpc('card.addDefinition', { wordKey: group.wordKey, cardId, sense });
      if (r.noCard) { state = 'wait'; text = 'Now choose the main definition. This one goes under it.'; }
      else if (!r.ok) { tone = 'bad'; text = r.error || 'The definition could not be added.'; }
      else {
        state = 'on';
        text = r.already ? 'Already on your card.' : r.refused ? `Added here, but Anki refused it: ${r.error}` : r.queued ? 'Added here. It goes to Anki when Anki is open.' : 'Added to your card.';
        if (!r.queued) tone = 'good';
      }
    } catch (e) { tone = 'bad'; text = e.message; }
    popup.setExtra(sense, state);
    if (item.closed) { host.toast({ word: group.term, text, tone, icon: tone === 'bad' ? 'alert' : 'card', ms: tone === 'bad' ? 6000 : 2200 }); return; }
    const message = { text, tone };
    popup.say(message);
    if (tone === 'good') setTimeout(() => { if (popup.message === message) popup.say(null); }, 1500);
  }

  /** @returns {boolean|'typing'} true when the key was used; 'typing' when it goes into our form */
  function key(e) {
    const typed = editor.key(e);
    if (typed) return typed;
    const item = stack.at(-1);
    if (!item || e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return false;
    const typing = e.composedPath().some((el) => el instanceof Element && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.nodeName)));
    if (typing) return false;
    if (e.type !== 'keydown') return used.delete(e.code) && e.type === 'keyup';
    let done = false;
    if (e.key === 'Escape') { close(item.level); done = true; }
    else done = item.popup.key(e, { arrows: item.target.kind !== 'page' || item.target.sticky || item.popup.el.matches(':hover') });
    if (done) used.add(e.code);
    return done;
  }
  const used = new Set();

  function pageTarget(hit, extra = {}) {
    const { run, index } = textAround(hit.node, hit.offset);
    if (index < 0) return null;
    const nested = extra.kind === 'nested';
    let shown = null;
    return {
      key: `${extra.kind}:${extra.level ?? 0}:${identify(hit.node)}:${hit.offset}`,
      text: run.text, index, sentence: sentenceAt(run.text, index), vertical: !nested && isVertical(hit.node.parentElement),
      box(start, length) {
        shown = run.ranges(start, start + length);
        return wordBox(shown, hit.rect);
      },
      ranges: () => shown ?? [],
      run,
      ...extra,
    };
  }

  return {
    editCard, openInAnki, reviewer, editor,
    hover, leave, close, key, pageTarget, tokenize, lookup, show, find,
    get open() { return stack.length > 0; },
    get top() { return stack.at(-1); },
    get first() { return stack[0]; },
    /** Is the pointer moving towards the open popup? */
    towards(point) {
      const yes = stack[0] ? headingTo(stack[0].popup.el.getBoundingClientRect(), mouse, point) : false;
      mouse = point;
      return yes;
    },
    reposition: () => { for (const item of [...stack]) if (stack.includes(item)) reposition(item); },
    changed(states) {
      found.clear();
      for (const { popup } of stack) {
        for (const g of popup.groups) if (states[g.wordKey]) g.state = states[g.wordKey];
        popup.refresh();
      }
    },
    settingsChanged() { found.clear(); tokens.clear(); close(0); },
  };
}

const ids = new WeakMap();
let nextId = 0;
const identify = (node) => { if (!ids.has(node)) ids.set(node, ++nextId); return ids.get(node); };

/** Query names that say which page this is. Everything else (searches, tracking, sign-in tokens) is left out. */
const PAGE_PARAMS = new Set(['id', 'p', 'v', 'no', 'page', 'aid', 'article', 'story', 'episode', 'ncode']);

/** The address kept on a card (it goes on to AnkiWeb). */
export function sourceUrl(href) {
  let url;
  try { url = new URL(href); } catch { return ''; }
  const youtube = /(^|\.)(youtube\.com|youtu\.be)$/.test(url.hostname);
  const keep = ([name, value]) => (youtube ? name === 'v' || name === 't' : PAGE_PARAMS.has(name) && /^[\w-]{1,40}$/.test(value));
  url.search = new URLSearchParams([...url.searchParams].filter(keep)).toString();
  // "#/article/9" is a page on some sites; anything with "=" or "&" may carry a token.
  if (!/^#!?\/[^=&?]*$/.test(url.hash)) url.hash = '';
  url.username = '';
  url.password = '';
  return url.href;
}

export const pageSource = () => ({ title: document.title.slice(0, 300), url: sourceUrl(location.href), site: location.hostname.replace(/^www\./, '') });
