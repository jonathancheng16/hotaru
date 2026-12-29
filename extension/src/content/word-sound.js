/** Plays recordings of words. Through Web Audio, because a page's own rules can forbid audio elements. */
export function createWordSound({ rpc }) {
  let ctx = null;
  let playing = null;
  let turn = 0;

  function stop() {
    turn++;
    try { playing?.stop(); } catch { /* already over */ }
    playing = null;
  }

  return {
    stop,
    /** @returns {Promise<boolean>} false when there is no recording of this word */
    async play({ term, reading }) {
      stop();
      const mine = turn;
      ctx ??= new AudioContext();
      const awake = ctx.resume(); // while the click still counts
      const clip = await rpc('word.audio', { term, reading });
      if (!clip) return false;
      const sound = await ctx.decodeAudioData(Uint8Array.from(atob(clip.base64), (c) => c.charCodeAt(0)).buffer);
      await awake;
      if (mine !== turn) return true; // another word, or a card, came in between
      playing = ctx.createBufferSource();
      playing.buffer = sound;
      playing.connect(ctx.destination);
      playing.start();
      return true;
    },
  };
}
