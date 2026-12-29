/** Finding subtitle lines by time. Pure. */

/** Index of the line at `ms`, or -1 between lines. */
export function cueAt(cues, ms) {
  let lo = 0;
  let hi = cues.length - 1;
  let at = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (cues[mid].startMs <= ms) { at = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return at >= 0 && ms < cues[at].endMs ? at : -1;
}

/** The line to go to from here: -1 previous, 0 this one again, 1 next. -1 when there is none. */
export function neighbour(cues, ms, step) {
  if (!cues.length) return -1;
  let last = -1;
  for (let i = 0; i < cues.length && cues[i].startMs <= ms; i++) last = i;
  if (step === 0) return Math.max(0, last);
  if (step > 0) return last + 1 < cues.length ? last + 1 : -1;
  // Between two lines, "previous" is the one just heard.
  const between = last >= 0 && ms >= cues[last].endMs;
  return Math.max(0, between ? last : last - 1);
}
