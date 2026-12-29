import { withDefaults, siteOf } from '../ui/shared/settings.js';
import { rpc, alive } from '../ui/shared/rpc.js';
import { Host } from './host.js';
import { createSession, timings } from './session.js';
import { createCardMaker } from './cards.js';
import { createReader } from './reader.js';
import { PageColors } from './colors.js';
import { createAnalysis } from './analysis.js';
import { createBadge } from './badge.js';
import { hasRange, inRange } from '../core/frequency.js';
import { createLooked, createRest, restOf } from './rest-known.js';

/** "Jitendex.org [2026-11-23]" is too long for a heading. */
export const shortTitle = (title) => title.replace(/\s*\[[^\]]*\]\s*$/, '').replace(/\.org$/, '');

/** Start in one page or frame. Reads settings once and follows changes. */
export async function start(hooks) {
  if (hooks.started) return;
  hooks.started = true;
  let settings = withDefaults((await chrome.storage.local.get('settings')).settings);
  const site = siteOf(location.href) || siteOf(document.referrer);
  const host = new Host();
  const names = {};
  const get = () => settings;
  const cards = createCardMaker({ rpc, settings: get });
  let overlay = null;
  const ours = (el) => el === host.el || Boolean(el.hasAttribute?.('data-hotaru-overlay'));
  const colors = new PageColors({ rpc, show: settings.colors, ours });
  const analysis = createAnalysis({ rpc, ours, rankList: () => (hasRange(settings.colors) ? settings.colors.rangeList : undefined) });
  const looked = createLooked();
  const here = () => location.href.split('#')[0];
  const onWords = (states) => { colors.update(states); analysis.update(states); overlay?.update(states); };
  const rest = createRest({
    rpc, source: 'page', where: here, label: () => document.title || site, onStates: onWords, onChange: () => badge?.draw(),
    keys: () => { const w = analysis.words(); return w ? restOf(w.keys, w.states, looked.at(here()), (key) => inRange(w.ranks[key], settings.colors)) : []; },
  });
  const badge = window === top ? createBadge({ analysis, rest, busy: () => Boolean(colors.working) || (colors.running && performance.now() < 400) }) : null;
  hooks.badge = badge;
  /** After an analysis new words are underlined here, also where colors are switched off. */
  let marking = false;
  const session = createSession({
    host, rpc, cards, settings: get, dictionaries: () => names,
    onWords,
    onLookup: (keys) => { looked.add(here(), keys); overlay?.lookedUp(keys); },
  });
  const reader = createReader({ session, host, settings: get, ignore: (el) => Boolean(el.closest?.('[data-hotaru-overlay]')) });
  hooks.timings = timings; // these three are for our browser tests; page scripts can't see them
  hooks.host = host;
  hooks.session = session;
  hooks.key = (e) => session.key(e) || Boolean(overlay?.key(e));

  const setZoom = (zoom) => { host.setZoom(zoom); session.reposition(); };
  rpc('app.zoom').then(setZoom).catch(() => {});

  const readNames = () => rpc('dict.list').then((list) => { for (const d of list) names[d.id] = shortTitle(d.title); }).catch(() => {});
  readNames();

  const colorsOn = (s) => s.colors.enabled && !s.sites.colorsOff.includes(site);
  function paint() {
    const usual = colorsOn(settings);
    colors.stop();
    colors.show = { ...settings.colors, ...(!usual && { tracking: false, covered: false }), ...(marking && { new: true }) };
    if (usual || marking) colors.start();
  }

  async function apply() {
    const off = settings.sites.off.includes(site);
    if (off) { reader.stop(); colors.stop(); } else reader.start();
    if (!off) paint();
    // Not on video sites: the label would sit on the player, and the text there is mostly menus.
    badge?.apply({ on: !off && settings.pagePercent && !/(^|\.)(youtube|netflix)\.com$/.test(site), theme: settings.popup.theme });
    if (!off && settings.video.enabled && (settings.video.otherSites || /(^|\.)(youtube|netflix)\.com$/.test(site))) {
      const { createOverlay } = await import('./overlay.js');
      overlay ??= createOverlay({ host, session, cards, rpc, settings: get, site });
      hooks.overlay = overlay;
      overlay.apply();
    } else {
      overlay?.destroy();
      overlay = null;
    }
  }

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area !== 'local' || !changes.settings) return;
    const before = settings;
    settings = withDefaults(changes.settings.newValue);
    // Small changes made from the player itself must not close the popup or rescan the page.
    const strip = ({ video, furigana, ...rest }) => JSON.stringify(rest);
    if (strip(before) === strip(settings) && before.video.enabled === settings.video.enabled && before.video.otherSites === settings.video.otherSites) { overlay?.apply(); return; }
    if (colorsOn(before) && !colorsOn(settings)) marking = false; // switched off on purpose
    if (before.masterDictionary !== settings.masterDictionary || before.colors.rangeList !== settings.colors.rangeList || hasRange(before.colors) !== hasRange(settings.colors)) { analysis.clear(); overlay?.refresh(); }
    if (String(before.dictionaryOrder) !== String(settings.dictionaryOrder)) readNames();
    session.settingsChanged();
    apply();
  });

  const onMessage = (message, sender, reply) => {
    if (sender.id !== chrome.runtime.id) return undefined;
    if (message?.type === 'words.changed') {
      if (message.all) { analysis.clear(); if (rest.recent()) analysis.start(); session.settingsChanged(); if (colors.running) { colors.stop(); colors.start(); } overlay?.refresh(); } else {
        session.changed(message.states);
        colors.update(message.states);
        analysis.update(message.states);
        overlay?.update(message.states);
      }
    } else if (message?.type === 'page.zoom') setZoom(message.zoom);
    else if (message?.type === 'video.command') overlay?.command(message.command);
    else if (message?.type === 'page.status' && window === top) {
      reply({ site, colors: colors.running, off: settings.sites.off.includes(site), video: overlay?.status() ?? null, analysis: analysis.summary(), rest: rest.summary() });
    } else if (message?.type === 'page.analyze' && window === top) {
      if (settings.sites.off.includes(site)) { reply(null); return undefined; }
      marking = true;
      analysis.start();
      if (!colors.running || !colors.show.new) paint();
      reply(analysis.summary());
    }
    else if ((message?.type === 'page.markRest' || message?.type === 'page.undoRest') && window === top) {
      (message.type === 'page.markRest' ? rest.mark() : rest.undo()).then(() => reply(rest.summary()));
      return true;
    }
    return undefined;
  };
  chrome.runtime.onMessage.addListener(onMessage);
  const early = hooks.early ?? []; // from here on messages come to us, not the loader
  hooks.early = null;

  // The worker sleeps after 30 idle seconds. Keep it warm while words are being looked at.
  let used = 0;
  addEventListener('pointermove', () => { used = Date.now(); }, { passive: true, capture: true });
  setInterval(() => {
    if (!alive()) { reader.stop(); colors.stop(); badge?.stop(); overlay?.destroy(); overlay = null; hooks.key = null; return; }
    if (document.visibilityState === 'visible' && (session.open || overlay?.playing || (colors.seenJapanese && Date.now() - used < 60000))) rpc('app.ping').catch(() => {});
  }, 20000);

  await apply();
  // Answer what came while the loader waited, such as the panel's first page.status, now that the page is set up.
  for (const [message, sender, reply] of early) {
    let done = false;
    if (onMessage(message, sender, (v) => { done = true; reply(v); }) !== true && !done) reply();
  }
}
