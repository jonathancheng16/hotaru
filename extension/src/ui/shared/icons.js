/** Our own line icons on a 16 x 16 grid, drawn as SVG elements. */
const NS = 'http://www.w3.org/2000/svg';
const SHAPES = {
  check: ['M3 8.6 6.4 12 13 4.6'],
  plus: ['M8 3.4v9.2M3.4 8h9.2'],
  dismiss: ['M4 8h8'],
  edit: ['M10.9 2.9 13.1 5.1 5.6 12.6 2.8 13.2 3.4 10.4z', 'M9.4 4.4l2.2 2.2'],
  undo: ['M6.2 3.4 3 6.6l3.2 3.2', 'M3.2 6.6h6a3.6 3.6 0 0 1 0 7.2H6.6'],
  card: ['M4.2 2.6h7.6a1.4 1.4 0 0 1 1.4 1.4v8a1.4 1.4 0 0 1-1.4 1.4H4.2A1.4 1.4 0 0 1 2.8 12V4a1.4 1.4 0 0 1 1.4-1.4Z', 'M8 5.6v4.8', 'M5.6 8h4.8'],
  pin: ['M5.4 2.4h5.2l-.7 4.1 2 2.2H4.1l2-2.2z', 'M8 8.8v4.8'],
  hide: ['M2.2 8s2.2-3.9 5.8-3.9S13.8 8 13.8 8 11.6 11.9 8 11.9 2.2 8 2.2 8Z', 'M3 13 13 3'],
  gear: ['M8 5.7a2.3 2.3 0 1 0 0 4.6 2.3 2.3 0 0 0 0-4.6Z', 'M8 1.8v1.7M8 12.5v1.7M1.8 8h1.7M12.5 8h1.7M3.6 3.6l1.2 1.2M11.2 11.2l1.2 1.2M12.4 3.6l-1.2 1.2M4.8 11.2l-1.2 1.2'],
  close: ['M4 4l8 8M12 4l-8 8'],
  eye: ['M2.2 8s2.2-3.9 5.8-3.9S13.8 8 13.8 8 11.6 11.9 8 11.9 2.2 8 2.2 8Z', 'M8 6.4a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2Z'],
  search: ['M7 2.8a4.2 4.2 0 1 0 0 8.4 4.2 4.2 0 0 0 0-8.4Z', 'M10.1 10.1 13.4 13.4'],
  up: ['M8 12.6V3.6', 'M4.2 7.2 8 3.4l3.8 3.8'],
  down: ['M8 3.4v9', 'M4.2 8.8 8 12.6l3.8-3.8'],
  sound: ['M2.8 6.2h2.4L8.4 3.4v9.2L5.2 9.8H2.8z', 'M10.8 5.8a3 3 0 0 1 0 4.4', 'M12.5 4a5.4 5.4 0 0 1 0 8'],
  alert: ['M8 2.6 14 13H2z', 'M8 6.4v3.2', 'M8 11.4v.1'],
  clock: ['M8 2.4a5.6 5.6 0 1 0 0 11.2A5.6 5.6 0 0 0 8 2.4Z', 'M8 5v3.2l2.1 1.4'],
  book: ['M8 4.2C6.6 3.2 4.6 3 2.6 3.2v9C4.6 12 6.6 12.2 8 13.2c1.4-1 3.4-1.2 5.4-1v-9C11.4 3 9.4 3.2 8 4.2Z', 'M8 4.2v9'],
  subtitles: ['M3 3.4h10a1 1 0 0 1 1 1v7.2a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1V4.4a1 1 0 0 1 1-1Z', 'M4.6 9.8h4M10.6 9.8h1M4.6 7.4h1.6M8.2 7.4h3.4'],
  keyboard: ['M2.8 4.4h10.4a.8.8 0 0 1 .8.8v5.6a.8.8 0 0 1-.8.8H2.8a.8.8 0 0 1-.8-.8V5.2a.8.8 0 0 1 .8-.8Z', 'M4.6 7h.1M7 7h.1M9.4 7h.1M11.6 7h.1M5.6 9.4h4.8'],
  list: ['M5.8 4.2h7.4M5.8 8h7.4M5.8 11.8h7.4', 'M2.9 4.2h.1M2.9 8h.1M2.9 11.8h.1'],
  sliders: ['M2.6 5h6M11.8 5h1.6M2.6 11h1.6M7.4 11h6', 'M10.2 3.4a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2Z', 'M5.8 9.4a1.6 1.6 0 1 0 0 3.2 1.6 1.6 0 0 0 0-3.2Z'],
  popup: ['M3 2.8h10a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1H7.2L4.6 13.2v-2.4H3a1 1 0 0 1-1-1v-6a1 1 0 0 1 1-1Z'],
};

export function icon(name, size = 16) {
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', '0 0 16 16');
  svg.setAttribute('width', size);
  svg.setAttribute('height', size);
  svg.setAttribute('aria-hidden', 'true');
  svg.setAttribute('class', 'icon');
  for (const d of SHAPES[name] ?? []) {
    const path = document.createElementNS(NS, 'path');
    path.setAttribute('d', d);
    svg.append(path);
  }
  return svg;
}
