/**
 * The short word test: which ranks are asked, when to stop, and what the answers say. The words are in level-words.js. Pure.
 * The share of known words is taken to fall smoothly with the rank (a logistic curve over log rank). All
 * likely curves are weighed by how well they fit the answers, so few or mixed answers give a careful result.
 */
export const MAX_RANK = 30000;
export const PER_BAND = 5;
/** Asked from the first band to the last. Rank 1 to 100 is mostly grammar, so it is left out. */
export const BANDS = Object.freeze([[100, 500], [500, 1000], [1000, 1600], [1600, 2500], [2500, 4000], [4000, 6000], [6000, 8500], [8500, 11500],
  [11500, 15000], [15000, 19500], [19500, 24500], [24500, MAX_RANK]]);

/** Places the slider can stand on. */
export const STEPS = Object.freeze([0, ...Array.from({ length: 20 }, (_, i) => (i + 1) * 250), ...Array.from({ length: 50 }, (_, i) => 5500 + i * 500)].filter((r) => r <= MAX_RANK));

const WANTED = 0.9; // chance of knowing the rarest word that gets marked
const SURE = 0.8; // how sure we want to be of that
const SLIP = 0.02; // wrong key, or a word known by luck

const MIDS = Array.from({ length: 61 }, (_, i) => Math.log(30) + (i / 60) * (Math.log(400000) - Math.log(30)));
const SLOPES = Array.from({ length: 16 }, (_, i) => 0.7 * (6 / 0.7) ** (i / 15));
const share = (rank, mid, slope) => 1 / (1 + Math.exp(slope * (Math.log(rank) - mid)));

/**
 * @param {Array<{rank:number, known:boolean}>} answers
 * @returns {{cutoff:number, shareAt:(rank:number)=>number}} cutoff: one of STEPS, 0 = mark nothing
 */
export function estimate(answers) {
  const curves = [];
  for (const mid of MIDS) for (const slope of SLOPES) {
    let log = 0;
    for (const { rank, known } of answers) {
      const p = SLIP + (1 - 2 * SLIP) * share(rank, mid, slope);
      log += Math.log(known ? p : 1 - p);
    }
    curves.push({ mid, slope, log });
  }
  const top = Math.max(...curves.map((c) => c.log));
  let sum = 0;
  for (const c of curves) sum += c.weight = Math.exp(c.log - top);
  for (const c of curves) c.weight /= sum;
  // Never past what was asked: the curve is only a guess there.
  const asked = Math.max(0, ...answers.map((a) => a.rank));
  let cutoff = 0;
  if (answers.length >= 8) {
    for (const step of STEPS) {
      if (!step || step > asked * 1.1) continue;
      let sure = 0;
      for (const c of curves) if (share(step, c.mid, c.slope) >= WANTED) sure += c.weight;
      if (sure < SURE) break;
      cutoff = step;
    }
  }
  return { cutoff, shareAt: (rank) => curves.reduce((n, c) => n + c.weight * share(rank, c.mid, c.slope), 0) };
}

/** Two bands in a row with at most one word known: rarer words tell nothing new. */
export function fellOff(answers) {
  const last = answers.slice(-2 * PER_BAND);
  return last.length === 2 * PER_BAND && last.filter((a) => a.known).length <= 1;
}

/**
 * About how many words of the list are known.
 * @param {Array<{upTo:number, words:number}>} steps words of the list up to each rank
 */
export function knownWords(steps, shareAt) {
  let n = 0;
  for (let i = 1; i < steps.length; i++) n += (steps[i].words - steps[i - 1].words) * shareAt((steps[i].upTo + steps[i - 1].upTo) / 2);
  return n;
}
/** 8,437 -> 8,400. */
export const roughly = (n) => { const step = n >= 10000 ? 500 : n >= 1000 ? 100 : 10; return Math.round(n / step) * step; };

const NUMBER = /[0-9０-９〇一二三四五六七八九十百千万億兆々]/;
const KANA = /^[\u3041-\u309f\u30a1-\u30ffー]+$/;
/** Fit to show as a sample, judged by the spelling alone. */
export const askable = (term) => term.length > 1 && term.length <= 8 && /^[\u3041-\u3096\u30a1-\u30ffー\u3400-\u9fff]+$/.test(term) && !NUMBER.test(term);
