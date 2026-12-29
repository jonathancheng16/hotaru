import test from 'node:test';
import assert from 'node:assert/strict';
import { hideKnownOverlays } from '../src/capture/stills.js';

/** Just enough of an element. */
function element(name, children = [], style = {}) {
  const props = new Map(Object.entries(style));
  const el = { name, children, parentElement: null, props,
    style: { getPropertyValue: (n) => props.get(n) ?? '', getPropertyPriority: () => '', setProperty: (n, v) => props.set(n, v), removeProperty: (n) => props.delete(n) },
    closest() { for (let e = this; e; e = e.parentElement) if (e.name === 'watch-video') return e; return null; } };
  for (const c of children) c.parentElement = el;
  return el;
}

test('a screenshot hides our elements and Netflix\u2019s controls, never the video, and puts all back', () => {
  const video = element('video');
  const ours = element('ours', [], { visibility: 'visible' });
  const controls = element('controls');
  const canvas = element('canvas', [video, element('rating')]);
  element('watch-video', [canvas, controls, ours]);
  globalThis.document = { querySelectorAll: () => [ours] };
  try {
    const restore = hideKnownOverlays(video);
    for (const el of [ours, controls, canvas.children[1]]) assert.deepEqual([el.props.get('visibility'), el.props.get('opacity')], ['hidden', '0'], el.name);
    for (const el of [video, canvas]) assert.equal(el.props.size, 0, el.name);
    restore();
    assert.deepEqual([...ours.props], [['visibility', 'visible']]);
    assert.equal(controls.props.size, 0);
  } finally { delete globalThis.document; }
});
