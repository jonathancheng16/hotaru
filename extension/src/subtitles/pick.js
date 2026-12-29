/**
 * Which subtitle track to show, and what to remember when the viewer picks one.
 * Japanese always comes first. What is remembered is only the language and whether
 * the track was written by a person or is automatic ('ja:human', 'ja:auto'), so
 * that one pick does not decide every later video.
 */
const japanese = (t) => /^ja\b/i.test(t.lang);

/** The value to save for this pick, or '' to keep what was saved before. A track that names no language is remembered by its name. */
export function remember(track) {
  if (japanese(track)) return `ja:${track.auto ? 'auto' : 'human'}`;
  return track.lang ? '' : track.name;
}

/**
 * @param tracks usable tracks, best first
 * @param {string} saved 'auto', 'ja:auto', 'ja:human', or a track name (saved by older versions)
 */
export function pickTrack(tracks, saved) {
  const ja = tracks.filter(japanese);
  if (!ja.length) return tracks.find((t) => !t.lang && t.name === saved) ?? null;
  const kind = /^ja:(auto|human)$/.exec(saved)?.[1];
  return ja.find((t) => t.name === saved) ?? (kind && ja.find((t) => Boolean(t.auto) === (kind === 'auto'))) ?? ja[0];
}
