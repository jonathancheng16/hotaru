import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { BANDS, MAX_RANK, PER_BAND, STEPS, askable, estimate, fellOff, knownWords } from '../src/core/level-test.js';
import { LEVEL_WORDS } from '../src/core/level-words.js';
import { createLevelTest } from '../src/background/level-test.js';
import { createWordStore } from '../src/background/word-store.js';
import { createMemoryAdapter } from '../src/background/store-adapter.js';
import * as frequency from '../src/background/frequency-service.js';
import { skip } from './dictionary-packs.mjs';

const root = fileURLToPath(new URL('../dictionaries/frequency/', import.meta.url));
/** Same numbers every run. */
const dice = (seed) => () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32; };
/** Known share between given points, on a line over log rank. */
const curve = (points) => (rank) => {
  if (rank <= points[0][0]) return points[0][1];
  for (let i = 1; i < points.length; i++) {
    const [[a, p], [b, q]] = [points[i - 1], points[i]];
    if (rank <= b) return p + (q - p) * (Math.log(rank / a) / Math.log(b / a));
  }
  return points.at(-1)[1];
};
const LEARNERS = {
  beginner: curve([[100, 0.6], [1000, 0.2], [5000, 0.02], [30000, 0]]),
  intermediate: curve([[300, 0.97], [1500, 0.8], [5000, 0.4], [15000, 0.1], [30000, 0.03]]),
  'N1, from list matching': curve([[500, 0.81], [4000, 0.6], [8500, 0.47], [17000, 0.31], [30000, 0.2]]),
  'N1, as they would answer': curve([[1000, 0.99], [4000, 0.95], [8500, 0.85], [17000, 0.6], [30000, 0.4]]),
  'near native': curve([[8000, 0.995], [30000, 0.93]]),
};
function sit(share, random) {
  const answers = [];
  for (const [from, to] of BANDS) for (let i = 0; i < PER_BAND; i++) {
    if (fellOff(answers)) return answers;
    const rank = from + random() * (to - from);
    answers.push({ rank, known: random() < share(rank) });
  }
  return answers;
}

test('few unknown words are marked, whoever takes the test', (t) => {
  for (const [name, share] of Object.entries(LEARNERS)) {
    const random = dice(7);
    const cuts = [];
    const wrong = [];
    let asked = 0;
    for (let i = 0; i < 100; i++) {
      const answers = sit(share, random);
      asked += answers.length;
      const { cutoff } = estimate(answers);
      cuts.push(cutoff);
      let no = 0;
      for (let r = 50; r <= cutoff; r += 50) no += 1 - share(r);
      if (cutoff) wrong.push(no / (cutoff / 50));
    }
    const middle = (l) => [...l].sort((a, b) => a - b)[Math.floor(l.length / 2)] ?? 0;
    const average = wrong.reduce((a, b) => a + b, 0) / (wrong.length || 1);
    const nothing = cuts.filter((c) => !c).length;
    t.diagnostic(`${name}: ${Math.round(asked / 100)} asked, cutoff ${middle(cuts)} (10th to 90th: ${cuts.sort((a, b) => a - b)[10]} to ${cuts[90]}), wrongly marked ${(average * 100).toFixed(1)}%, worst ${(Math.max(0, ...wrong) * 100).toFixed(1)}%, nothing marked ${nothing}%`);
    if (name === 'beginner') assert.ok(nothing >= 90);
    else if (name === 'N1, from list matching') assert.ok(middle(cuts) <= 1000, 'a flat, low share gets hardly anything');
    else assert.ok(average < 0.06, `${name}: ${average}`);
  }
});

test('the estimate follows the answers', () => {
  const all = (known) => BANDS.flatMap(([a, b]) => Array.from({ length: PER_BAND }, (_, i) => ({ rank: a + ((b - a) * (i + 1)) / 6, known })));
  assert.equal(estimate(all(false)).cutoff, 0);
  assert.ok(estimate(all(true)).cutoff >= 15000);
  assert.equal(estimate(all(true).slice(0, 5)).cutoff, 0, 'too few answers');
  assert.ok(estimate(all(true).slice(0, 15)).cutoff <= 1650, 'never past the words that were asked');
  const { shareAt } = estimate(all(true));
  const steps = STEPS.map((upTo) => ({ upTo, words: upTo }));
  assert.ok(knownWords(steps, shareAt) > 0.9 * MAX_RANK);
});

test('the 60 words: 5 from each range, each shown in its sentence', () => {
  assert.equal(LEVEL_WORDS.length, BANDS.length * PER_BAND);
  assert.equal(new Set(LEVEL_WORDS.map((q) => q.wordKey)).size, LEVEL_WORDS.length);
  LEVEL_WORDS.forEach((q, i) => {
    const [from, to] = BANDS[Math.floor(i / PER_BAND)];
    assert.ok(q.rank > from && q.rank <= to, `${q.term}: rank ${q.rank}`);
    assert.ok(askable(q.term) && q.reading && q.meaning && q.translation, q.term);
    assert.ok(q.sentence.includes(q.term) || q.sentence.includes(q.term.slice(0, -1)), `${q.term}: ${q.sentence}`);
  });
});

test('what is not shown as a sample', () => {
  assert.deepEqual(['取る', 'カード', 'が', '三人', '１日', 'OK'].map(askable), [true, true, false, false, false, false]);
});

test('real list: ranks as stored, and the preview agrees with what is marked', { skip }, async (t) => {
  frequency.setReader((path) => fs.readFile(root + path));
  const store = createWordStore({ adapter: createMemoryAdapter() });
  const level = createLevelTest({ frequency, getStore: () => store });
  const { questions } = level.start();
  const ranks = await frequency.ranksIn(questions.map((q) => q.wordKey), 'drama');
  for (const q of questions) assert.equal(ranks[q.wordKey], q.rank, q.term);

  const known = [questions[0], questions[1], questions.at(-1)].map((q) => q.wordKey);
  const unknown = [questions[2].wordKey];
  await store.setWordFlags(questions[1].wordKey, { ignored: true });
  const { steps } = await level.preview({ known, unknown });
  assert.deepEqual([steps[0].upTo, steps[0].add], [0, 2]);
  assert.ok(steps.every((s) => s.sample.length <= 8));
  const step = steps.find((s) => s.upTo === 2000);
  const r = await level.apply({ upTo: 2000, known, unknown });
  assert.equal(r.words, step.add);
  const status = async (key) => (await store.getState(key)).status;
  assert.deepEqual(await Promise.all([known[0], known[2], unknown[0], known[1]].map(status)), ['known', 'known', 'new', 'ignored']);
  assert.equal((await store.assumedBatches())[0].label, 'Drama, up to rank 2,000');
  assert.equal((await level.preview({ known, unknown })).steps.find((s) => s.upTo === 2000).add, 0);
});
