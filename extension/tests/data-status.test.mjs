import test from 'node:test';
import assert from 'node:assert/strict';
import { deriveWordStatus, applyCardToSense, applyAnkiToSense, isCovered } from '../src/core/status.js';
import { toru, neko, other } from './fixtures/senses.mjs';

const states = (senses, status, extra = {}) => Object.fromEntries(senses.map((s) => [s.id, { status, ...extra }]));
const derive = (senses, senseStates = {}, flags = {}) => deriveWordStatus({ senses, senseStates, flags });

test('a word with one definition behaves simply', () => {
  assert.equal(derive(neko).status, 'new');
  assert.equal(derive(neko, states(neko, 'in_flashcards')).status, 'covered');
  assert.equal(derive(neko, states(neko, 'known')).status, 'known');
  assert.equal(derive(neko, states(neko, 'dismissed')).status, 'known');
  assert.equal(derive(neko, states(neko, 'dismissed'), { importedTracked: true }).status, 'known');
});

test('取る goes to "3 of 18", and the last definition finishes the word', () => {
  let s = states(toru.slice(0, 1), 'known');
  assert.deepEqual(pick(derive(toru, s)), { status: 'tracking', covered: 1, total: 18 });
  Object.assign(s, states(toru.slice(1, 3), 'in_flashcards'));
  assert.deepEqual(pick(derive(toru, s)), { status: 'tracking', covered: 3, total: 18 });
  Object.assign(s, states(toru.slice(3, 17), 'known'));
  assert.deepEqual(pick(derive(toru, s)), { status: 'tracking', covered: 17, total: 18 });
  Object.assign(s, states(toru.slice(17), 'in_flashcards'));
  assert.deepEqual(pick(derive(toru, s)), { status: 'covered', covered: 18, total: 18 });
  for (const id of Object.keys(s)) if (s[id].status === 'in_flashcards') s[id] = { status: 'known' };
  assert.equal(derive(toru, s).status, 'known');
});
const pick = ({ status, covered, total }) => ({ status, covered, total });

test('dismissed definitions stop counting', () => {
  let s = states(toru.slice(13), 'dismissed');
  assert.deepEqual(pick(derive(toru, s)), { status: 'new', covered: 0, total: 13 });
  assert.equal(derive(toru, s).dismissed, 5);
  Object.assign(s, states(toru.slice(0, 3), 'known'));
  assert.deepEqual(pick(derive(toru, s)), { status: 'tracking', covered: 3, total: 13 });
  Object.assign(s, states(toru.slice(3, 13), 'known'));
  assert.deepEqual(pick(derive(toru, s)), { status: 'known', covered: 13, total: 13 });
  assert.equal(derive(toru, states(toru, 'dismissed')).status, 'known');
  assert.equal(derive(toru, states(toru, 'dismissed', { guessed: true })).status, 'new');
});

test('a guessed link never counts as covered', () => {
  assert.equal(isCovered({ status: 'known', guessed: true }), false);
  assert.equal(derive(neko, states(neko, 'in_flashcards', { guessed: true })).status, 'new');
  const s = { ...states(toru.slice(0, 17), 'known'), ...states(toru.slice(17), 'in_flashcards', { guessed: true }) };
  assert.deepEqual(pick(derive(toru, s)), { status: 'tracking', covered: 17, total: 18 });
});

test('pin and ignore', () => {
  assert.equal(derive(neko, states(neko, 'known'), { pinned: true }).status, 'tracking');
  assert.equal(derive(neko, states(neko, 'known'), { pinned: true, ignored: true }).status, 'ignored');
});

test('imported known words stay known and are flagged until reviewed', () => {
  const many = derive(toru, {}, { importedKnown: true });
  assert.equal(many.status, 'known');
  assert.equal(many.needsDefinitionCheck, true);
  const one = derive(neko, {}, { importedKnown: true });
  assert.equal(one.status, 'known');
  assert.equal(one.needsDefinitionCheck, false);
  assert.equal(derive(toru, {}, { importedKnown: true, checkSkipped: true }).needsDefinitionCheck, false);
  assert.equal(derive(toru, states(toru.slice(0, 1), 'known'), { importedKnown: true, reviewed: true }).status, 'tracking');
  assert.equal(derive(toru, states(toru, 'known'), { importedKnown: true, reviewed: true }).status, 'known');
  assert.equal(derive([], {}, { importedKnown: true }).status, 'known');
});

test('tracked wins over known until everything is covered', () => {
  const flags = { importedKnown: true, importedTracked: true };
  assert.equal(derive(toru, {}, flags).status, 'tracking');
  assert.equal(derive(neko, {}, flags).status, 'tracking');
  assert.equal(derive(neko, states(neko, 'known'), flags).status, 'known');
});

test('only master definitions count toward the total', () => {
  const r = derive(toru, states([other], 'in_flashcards'));
  assert.deepEqual(pick(r), { status: 'new', covered: 0, total: 18 });
  assert.equal(derive([], states([other], 'in_flashcards')).status, 'tracking');
});

test('a definition added by a dictionary update does not drop a finished word', () => {
  const before = toru.slice(0, 3);
  const s = states(before, 'known');
  const r = derive(toru.slice(0, 4), s, { finishedIds: before.map((x) => x.id) });
  assert.equal(r.status, 'known');
  assert.equal(r.newDefinitions, 1);
  assert.equal(derive(toru.slice(0, 4), s).status, 'tracking');
});

test('card and Anki transitions', () => {
  assert.deepEqual(applyCardToSense(undefined), { status: 'in_flashcards', guessed: false, setBy: 'card' });
  const known = { status: 'known', setBy: 'user' };
  assert.equal(applyCardToSense(known), known);
  assert.equal(applyCardToSense(known, { guessed: true }), known);

  const card = { status: 'in_flashcards', guessed: false, setBy: 'card' };
  const live = (interval) => ({ live: true, interval, confirmed: true });
  assert.equal(applyAnkiToSense(card, live(20)), card);
  const mature = applyAnkiToSense(card, live(21));
  assert.equal(mature.status, 'known');
  assert.equal(applyAnkiToSense(mature, live(3)).status, 'in_flashcards');
  assert.equal(applyAnkiToSense(mature, { live: false }), null);
  for (const hand of [{ status: 'known', setBy: 'user' }, { status: 'new', setBy: 'user' }, { status: 'dismissed', setBy: 'user' }]) {
    assert.equal(applyAnkiToSense(hand, live(100)), hand);
    assert.equal(applyAnkiToSense(hand, { live: false }), hand);
  }
});
