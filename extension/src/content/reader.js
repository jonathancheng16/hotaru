import { hitTest } from './scan.js';
import { hasJapanese } from './text.js';

/** Look-ups in ordinary page text: watches the pointer and tells the session which word it is on. */
export function createReader({ session, host, settings, ignore }) {
  let last = null;
  let frame = 0;
  let current = null; // {node, from, to} of the word on show
  let on = false;

  const wanted = (e) => {
    const { trigger } = settings().popup;
    return trigger === 'hover' || (trigger === 'shift' && e.shiftKey);
  };

  function mark(ranges) {
    if (!globalThis.Highlight) return;
    if (ranges?.length) {
      const highlight = new Highlight(...ranges);
      highlight.priority = 1;
      CSS.highlights.set('hotaru-match', highlight);
    } else CSS.highlights.delete('hotaru-match');
  }

  const inside = (hit) => current?.some((r) => r.startContainer === hit.node && hit.offset >= r.startOffset && hit.offset < r.endOffset);

  function look(x, y, { towards = false, click = false } = {}) {
    const hit = hitTest(x, y);
    if (!hit || !hasJapanese(hit.node.data[hit.offset]) || ignore(hit.el)) { if (!click) session.leave(); return false; }
    if (inside(hit) && session.first) { session.hover(session.first.target); return true; }
    const target = session.pageTarget(hit, { kind: 'page', towards, sticky: settings().popup.trigger !== 'hover', ...(click && { delay: 0 }) });
    if (!target) return false;
    target.onShow = () => { current = target.ranges(); mark(current); };
    target.onHide = () => { if (current === target.ranges()) { current = null; mark(null); } };
    session.hover(target);
    return true;
  }

  // The popup and the subtitles over a video look after themselves.
  const ours = (e) => e.target === host.el || Boolean(e.target?.hasAttribute?.('data-hotaru-overlay'));

  function onMove(e) {
    if (!e.isTrusted) return; // a page can't open popups or raise look-up counts with made-up events
    if (ours(e) || e.pointerType === 'touch') { last = null; return; }
    last = e;
    frame ||= requestAnimationFrame(() => {
      frame = 0;
      const p = last;
      if (!p || !on) return;
      const towards = session.towards({ x: p.clientX, y: p.clientY });
      if (p.buttons || !wanted(p)) { if (settings().popup.trigger === 'hover') session.leave(); return; }
      look(p.clientX, p.clientY, { towards });
    });
  }
  function onKey(e) {
    if (e.isTrusted && e.key === 'Shift' && !e.repeat && last && settings().popup.trigger === 'shift') look(last.clientX, last.clientY);
  }
  function onDown(e) {
    if (ours(e)) return;
    if (session.first?.target.sticky || session.first?.target.kind === 'page') session.close();
  }
  function onClick(e) {
    if (!e.isTrusted || ours(e) || settings().popup.trigger !== 'click' || e.button || e.detail > 1) return;
    if (e.composedPath().some((el) => el instanceof Element && el.matches('a[href],button,input,textarea,select,label,summary,[role=button],[contenteditable]'))) return;
    if (!getSelection()?.isCollapsed) return;
    look(e.clientX, e.clientY, { click: true });
  }
  const onScroll = (e) => { if (session.open && e.target !== host.el) session.reposition(); };
  const onOut = (e) => { if (!e.relatedTarget) { last = null; session.leave(); } };

  const listeners = [['pointermove', onMove], ['keydown', onKey], ['pointerdown', onDown], ['click', onClick], ['scroll', onScroll], ['pointerout', onOut]];
  return {
    start() {
      if (on) return;
      on = true;
      for (const [type, fn] of listeners) addEventListener(type, fn, { capture: true, passive: true });
      addEventListener('resize', session.reposition);
    },
    stop() {
      if (!on) return;
      on = false;
      session.close();
      mark(null);
      for (const [type, fn] of listeners) removeEventListener(type, fn, { capture: true });
      removeEventListener('resize', session.reposition);
    },
  };
}
