import { h, sheet } from '../ui/shared/dom.js';
import { icon } from '../ui/shared/icons.js';
import { popupCss } from './popup-css.js';

/**
 * The single element we add to a page. Everything we draw lives in its closed shadow root, so page
 * styles can't reach it and page scripts can't read it. It sits in the browser's top layer, which
 * also keeps it above full-screen video.
 */
export class Host {
  constructor() {
    /** how much we are shrunk on a zoomed page, see setZoom */
    this.scale = 1;
    this.el = document.createElement('div');
    this.el.setAttribute('data-hotaru-overlay', '');
    this.el.setAttribute('popover', 'manual');
    const style = { all: 'initial', display: 'block', position: 'fixed', inset: '0', width: '100%', height: '100%', 'max-width': 'none', 'max-height': 'none',
      margin: '0', padding: '0', border: '0', background: 'none', overflow: 'visible', 'pointer-events': 'none', 'z-index': '2147483647' };
    for (const [k, v] of Object.entries(style)) this.el.style.setProperty(k, v, 'important');
    this.shadow = this.el.attachShadow({ mode: 'closed' });
    this.shadow.adoptedStyleSheets = [sheet(popupCss)];
    this.toasts = h('div.toasts', { role: 'status' });
    this.root = h('div.root', { lang: 'en' }, this.toasts);
    this.shadow.append(this.root);
    // Our clicks are ours: the page must not also react to them.
    for (const type of ['click', 'dblclick', 'auxclick', 'contextmenu', 'mousedown', 'mouseup', 'pointerdown', 'pointerup', 'touchstart', 'touchend', 'wheel']) {
      this.el.addEventListener(type, (e) => e.stopPropagation(), { passive: true });
    }
    document.addEventListener('fullscreenchange', () => { if (this.el.isConnected) this.mount(); });
  }

  look({ theme, fontSize }) {
    this.root.dataset.theme = theme;
    this.root.style.setProperty('--size', `${fontSize}px`);
  }

  /**
   * Chrome's page zoom enlarges us along with the page. Undo that, so our text stays the size chosen in the settings.
   * @param {number} pageZoom 1.75 at 175%
   */
  setZoom(pageZoom) {
    if (!(pageZoom > 0)) return;
    this.scale = 1 / pageZoom;
    this.root.style.zoom = String(this.scale);
  }

  /** Put the host on top of whatever is on screen, without touching the page's own layout. */
  mount() {
    // Nothing outside an open modal dialog or the full-screen element can be clicked, so join it.
    // A bare <video> can't hold us: there the popup is seen, but only the keys work.
    const dialog = [...document.querySelectorAll('dialog:modal')].at(-1);
    const full = document.fullscreenElement;
    const parent = dialog ?? (full && full.nodeName !== 'VIDEO' && full.nodeName !== 'IFRAME' ? full : document.documentElement);
    if (this.el.parentNode !== parent) parent.append(this.el);
    // Showing again moves scrolled definitions a line or two, away from the pointer. Put them back.
    const scrolled = [...this.root.querySelectorAll('.list')].map((el) => [el, el.scrollTop]);
    try {
      if (this.el.matches(':popover-open')) this.el.hidePopover();
      this.el.showPopover();
    } catch { /* still visible through its z-index */ }
    for (const [el, top] of scrolled) if (top) el.scrollTop = top;
  }

  unmount() {
    if (this.root.querySelector('.pop,.editor') || this.toasts.childElementCount) return;
    this.el.remove();
  }

  /**
   * A short notice in the corner. Returns a function that replaces its content, or closes it with null.
   * @param {{icon?:string, tone?:string, word?:string, text:string, sub?:string, ms?:number, sticky?:boolean, actions?:{label:string, run:Function, main?:boolean}[]}} first
   */
  toast(first) {
    const el = h('div.toast');
    let timer = 0;
    let sticky = false;
    const close = () => { clearTimeout(timer); el.remove(); this.unmount(); };
    const update = (t) => {
      clearTimeout(timer);
      if (!t) return close();
      sticky = !!t.sticky;
      el.className = `toast ${t.tone ?? ''}`;
      el.replaceChildren(icon(t.icon ?? 'card'), h('span.txt', null, t.word ? h('strong', { lang: 'ja' }, t.word) : '', t.word ? ' ' : '', t.text,
        t.sub ? h('span.sub', null, t.sub) : null),
      ...(t.actions ?? []).map((a) => h(`button.act${a.main ? '.main' : ''}`, { type: 'button', onclick: () => { a.run(); if (!a.keep) close(); } }, a.label)));
      if (t.ms) timer = setTimeout(close, t.ms);
      if (!el.isConnected) { this.toasts.append(el); this.mount(); }
    };
    el.addEventListener('pointerenter', () => clearTimeout(timer));
    el.addEventListener('pointerleave', () => { if (el.isConnected && !sticky) timer = setTimeout(close, 2500); });
    update(first);
    return update;
  }
}
