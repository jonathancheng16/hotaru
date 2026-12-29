import test from 'node:test';
import assert from 'node:assert/strict';
import { describeLost, lostNotice } from '../src/content/cards.js';
import { checkPayload } from '../src/ui/shared/messages.js';

test('a card that lost sound or picture says which, and stays until closed', () => {
  assert.equal(describeLost({}), '');
  assert.equal(describeLost({ audio: 'silent' }), 'added, but no sound was captured.');
  assert.equal(describeLost({ audio: 'none', image: 'blank' }), 'added, but no sound or picture was captured.');
  const notice = lostNotice({ word: '現代社会', missing: { audio: 'none' }, result: { noteId: 5 }, edit() {}, open() {} });
  assert.equal(notice.sticky, true);
  assert.deepEqual(notice.actions.map((a) => a.label), ['Edit', 'Open in Anki', 'Close']);
});

test('a card still waiting for Anki has no Open in Anki', () => {
  const notice = lostNotice({ word: 'x', missing: { image: 'none' }, result: { queued: true }, edit() {}, open() {} });
  assert.deepEqual(notice.actions.map((a) => a.label), ['Edit', 'Close']);
});
