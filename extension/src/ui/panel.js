import { h, sheet } from './shared/dom.js';
import { icon } from './shared/icons.js';
import { rpc } from './shared/rpc.js';
import { tokens } from './shared/tokens.js';
import { NEW_COLORS } from './shared/settings.js';
import { listsFor } from '../core/frequency.js';

document.adoptedStyleSheets = [sheet(tokens('body'))];

/** For tests the panel can be opened as a page for a given tab. */
const asked = Number(new URLSearchParams(location.search).get('tab')) || undefined;
const [active] = asked ? [{ id: asked }] : await chrome.tabs.query({ active: true, currentWindow: true });

// Opening this panel is the click that lets Chrome record the tab, so use it straight away.
const armed = active?.id ? rpc('app.clickIcon', { tabId: active.id }).catch(() => null) : Promise.resolve(null);

let status = await rpc('app.status', { tabId: active?.id });
let anki = null;
document.body.dataset.theme = status.settings.popup.theme;

const line = (tone, text, sub, control) => h(`div.line${tone ? `.${tone}` : ''}`, null, tone !== null ? h('span.dot') : null, h('div.grow', null, h('div', null, text), sub ? h('div.sub', null, sub) : null), control);
const toggle = (label, on, change, disabled) => h('input.switch', { type: 'checkbox', role: 'switch', 'aria-label': label, checked: on, disabled, onchange: (e) => change(e.target.checked) });

async function setSite(list, off) {
  const { settings, site } = status;
  const next = off ? [...settings.sites[list], site] : settings.sites[list].filter((s) => s !== site);
  status.settings = await rpc('settings.set', { patch: { sites: { [list]: next } } });
  await new Promise((r) => setTimeout(r, 120));
  status = await rpc('app.status', { tabId: active?.id });
  draw();
}

function videoLine() {
  const v = status.page?.video;
  if (!v) return null;
  if (!v.lines) return line('warn', v.problem || (v.tracks ? 'Loading subtitles…' : 'No subtitles found yet'), v.tracks ? '' : 'Start the video, or pick a title with Japanese subtitles.');
  return line('good', `${v.track ?? 'Subtitles'}`, `${v.lines} lines`);
}
function soundLine() {
  const v = status.page?.video;
  if (!v) return null;
  const s = v.sound ?? {};
  if (s.state === 'armed') return line('good', 'Sound is on for your cards');
  if (s.needsClick) return line('warn', 'Sound is not on yet', s.message ?? 'Click the extension icon on this tab again.');
  if (s.needsPageClick) return line('warn', 'Sound is not on yet', 'Click once anywhere on the page.');
  if (s.reason === 'held-by-another') return line('bad', 'Another extension is recording this tab', 'Turn it off, then reload the tab.');
  return line('warn', 'Sound is not on yet', s.message ?? 'It starts when the video plays.');
}

// ---------------------------------------------------------------- words on this page

const pageStatus = () => chrome.tabs.sendMessage(active.id, { type: 'page.status' }, { frameId: 0 }).catch(() => null);
let following = false;
/** Redraw while the page is being counted. */
async function follow() {
  if (following) return;
  following = true;
  while (status.page?.analysis?.running) {
    await new Promise((r) => setTimeout(r, 200));
    const page = await pageStatus();
    if (!page) break;
    status.page = page;
    draw();
  }
  following = false;
}
async function analyze() {
  const analysis = await chrome.tabs.sendMessage(active.id, { type: 'page.analyze' }, { frameId: 0 }).catch(() => null);
  if (!analysis) return;
  status.page.analysis = analysis;
  draw();
  follow();
}
/** Everything still new on the page, except the words looked up there; and the way back. */
async function rest(type) {
  status.page.rest = { ...status.page.rest, busy: true };
  draw();
  await chrome.tabs.sendMessage(active.id, { type }, { frameId: 0 }).catch(() => null);
  const page = await pageStatus();
  if (page) status.page = page;
  draw();
  follow();
}
function restLine() {
  const r = status.page.rest;
  if (!r) return null;
  const n = (v) => v.toLocaleString('en-US');
  const busy = r.busy || status.page.analysis?.running;
  return [
    r.error ? line('bad', 'That didn’t work', r.error) : null,
    r.marked ? line(null, `${n(r.marked)} marked known`, '', h('button.btn', { type: 'button', disabled: busy, onclick: () => rest('page.undoRest') }, 'Undo')) : null,
    r.left && !busy ? h('div.line', null, h('div.grow', null, h('button.btn', { type: 'button', onclick: () => rest('page.markRest') }, `Mark the ${r.marked ? 'next' : 'other'} ${n(r.left)} known`),
      h('div.sub', null, 'Words you looked up here stay new.'))) : null];
}
async function setColor(name) {
  status.settings = await rpc('settings.set', { patch: { colors: { newColor: name } } });
  draw();
}

async function setColors(patch) {
  status.settings = await rpc('settings.set', { patch: { colors: patch } });
  draw();
}
/** Which new words get a line: all, or only those from one rank to another. */
function rangeLine() {
  const { colors } = status.settings;
  const box = (path, label) => h('input.rankbox', { type: 'number', min: 1, max: 1000000, placeholder: 'any', 'aria-label': label, value: colors[path] || '', onchange: (e) => {
    const next = { rangeFrom: colors.rangeFrom, rangeTo: colors.rangeTo, [path]: Math.max(0, Math.round(Number(e.target.value) || 0)) };
    if (next.rangeFrom && next.rangeTo && next.rangeFrom > next.rangeTo) [next.rangeFrom, next.rangeTo] = [next.rangeTo, next.rangeFrom];
    setColors(next);
  } });
  const list = listsFor(status.settings).find((l) => l.id === colors.rangeList)?.label ?? '';
  return line(null, 'Only ranks', `In the ${list} list`, h('div.range', null, box('rangeFrom', 'From rank'), 'to', box('rangeTo', 'To rank')));
}

function wordsBox() {
  const a = status.page.analysis;
  const { newColor } = status.settings.colors;
  const again = h('button.btn', { type: 'button', class: a ? '' : 'main', disabled: a?.running, onclick: analyze }, a?.running ? 'Counting…' : a ? 'Again' : 'Analyze page');
  const sub = a?.running ? `${a.percentDone}% read` : a?.error ? a.error : a ? (a.all.words ? '' : 'No Japanese words found.') : 'How many you know, and a line under the new ones.';
  const n = (v) => v.toLocaleString('en-US');
  const tr = (label, key, color) => h('tr', null, h('td', null, h('span.dot', { style: { '--tone': color } }), label), h('td', null, n(a.all[key])), h('td', null, n(a.unique[key])));
  return h('div.box', null,
    line(a?.error ? 'bad' : null, 'Japanese words on this page', sub, again),
    a && !a.running && !a.error && a.all.words ? h('table.stats', null,
      h('tr', null, h('th'), h('th', null, 'All words'), h('th', null, 'Each once')),
      h('tr.share', null, h('td', null, 'You know'), h('td', null, `${a.all.percent}%`), h('td', null, `${a.unique.percent}%`)),
      tr('Known', 'known', 'var(--known)'), tr('Learning', 'learning', 'var(--tracking)'), tr('New', 'new', NEW_COLORS[newColor].page),
      h('tr', null, h('td', null, 'Total'), h('td', null, n(a.all.words)), h('td', null, n(a.unique.words)))) : null,
    restLine(),
    line(null, 'Percentage on pages', 'A small label in the corner.', toggle('Percentage on pages', status.settings.pagePercent, async (on) => {
      status.settings = await rpc('settings.set', { patch: { pagePercent: on } });
      draw();
    })),
    line(null, 'Underline new words', '', toggle('Underline new words', status.settings.colors.enabled && status.settings.colors.new, (on) => setColors({ new: on }), !status.settings.colors.enabled)),
    rangeLine(),
    line(null, 'Color', '', h('div.swatches', { role: 'group', 'aria-label': 'Color for new words' }, Object.entries(NEW_COLORS).map(([name, c]) =>
      h('button', { type: 'button', title: c.label, 'aria-label': c.label, 'aria-pressed': String(name === newColor), style: { '--c': c.page }, onclick: () => setColor(name) })))));
}

/** Whether Anki answers and, if not, what it said. */
function ankiLines(queue) {
  if (anki === null) return line('', 'Looking for Anki…');
  // A warning from the last check, for example that another Anki profile is open.
  if (anki.connected) return [line('good', 'Anki is connected'), anki.notice ? line('warn', anki.notice) : null];
  const closed = !anki.error || anki.error.startsWith('Anki is not answering');
  const title = anki.denied ? 'Anki has not allowed the extension yet' : closed ? 'Anki is not open' : 'Anki can’t take cards yet';
  return line(queue.length ? 'warn' : 'bad', title, [anki.error, 'Cards you make wait here.'].filter(Boolean).join(' '));
}

function draw() {
  const { settings, site, page, queue } = status;
  const off = settings.sites.off.includes(site);
  const colorsOff = settings.sites.colorsOff.includes(site);
  document.body.replaceChildren(
    h('header', null, h('img', { src: 'icons/48.png', alt: '' }), 'Hotaru',
      h('button', { type: 'button', title: 'Settings', 'aria-label': 'Settings', onclick: () => rpc('app.openSettings', {}).then(() => window.close()) }, icon('gear', 18))),
    h('div.box', null,
      site ? line(null, 'Look-ups on this site', site, toggle('Look-ups on this site', !off, (on) => setSite('off', !on))) : line(null, 'Look-ups don’t work on this page', 'Chrome keeps extensions out of its own pages.'),
      site ? line(null, 'Word colors on this site', settings.colors.enabled ? '' : 'Colors are off everywhere. Turn them on in the settings.',
        toggle('Word colors on this site', settings.colors.enabled && !colorsOff && !off, (on) => setSite('colorsOff', !on), off || !settings.colors.enabled)) : null,
      site && !page && !off ? line('warn', 'Reload this tab', 'It was open before the extension started.') : null),
    site && page && !off ? wordsBox() : '',
    page?.video ? h('div.box', null, videoLine(), soundLine()) : '',
    h('div.box', null,
      ankiLines(queue),
      queue.length ? line(null, queue.length === 1 ? '1 card is waiting' : `${queue.length} cards are waiting`, queue.slice(0, 5).map((c) => c.term).join('、'),
        h('button.btn', { type: 'button', onclick: async (e) => { e.target.disabled = true; await rpc('card.retry').catch(() => {}); status = await rpc('app.status', { tabId: active?.id }); draw(); } }, 'Send now')) : null));
}

draw();
follow();
rpc('anki.info').catch((e) => ({ connected: false, error: e.message })).then((i) => { anki = i; draw(); });
armed.then(async (r) => { if (r?.used) { status = await rpc('app.status', { tabId: active?.id }); draw(); } });
