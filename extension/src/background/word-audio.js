/**
 * Recordings of single words by native speakers, from JapanesePod101's online dictionary. The word is
 * only sent there when its play button is pressed or a card is made for it, and never while the setting
 * `audio.wordRecordings` is off.
 */

const SOURCE = 'https://assets.languagepod101.com/dictionary/japanese/audiomp3.php';
/** SHA-256 of the clip the site sends when it has no recording ("The audio for this clip is currently not available"). */
export const NOT_AVAILABLE = 'ae6398b5a27bc8c0a771df6c907ade794be15518174773c58c7c7ddd17098906';
const MAX_BYTES = 2_000_000;

export function audioUrl({ term, reading }) {
  const kanaOnly = /^[\u3040-\u30ff]+$/.test(term);
  const params = new URLSearchParams();
  if (!kanaOnly) params.set('kanji', term);
  const kana = kanaOnly ? term : reading;
  if (kana) params.set('kana', kana);
  return `${SOURCE}?${params}`;
}

/** @param {{fetch?:Function, timeoutMs?:number, limit?:number, missing?:string, allowed?:()=>(boolean|Promise<boolean>)}} [options] */
export function createWordAudio({ fetch: fetchFn = (...a) => globalThis.fetch(...a), timeoutMs = 8000, limit = 60, missing = NOT_AVAILABLE, allowed = () => true } = {}) {
  /** url -> promise of a clip, or of null when there is no recording */
  const asked = new Map();
  const loaded = new Map();

  async function download(url) {
    const response = await fetchFn(url, { credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(timeoutMs) });
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`The recording could not be loaded (HTTP ${response.status}).`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (!bytes.length || bytes.length > MAX_BYTES || !isMp3(bytes)) return null;
    const digest = [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map((b) => b.toString(16).padStart(2, '0')).join('');
    if (digest === missing) return null;
    let text = '';
    for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    return { base64: btoa(text), mime: 'audio/mpeg', ext: 'mp3' };
  }

  return {
    /** @returns {Promise<{base64:string,mime:string,ext:string}|null>} null = no recording, or recordings are off. Throws when the site can't be reached. */
    async get(word) {
      if (!await allowed()) return null;
      const url = audioUrl(word);
      if (!asked.has(url)) {
        const clip = download(url);
        asked.set(url, clip);
        clip.then((c) => loaded.set(url, c), () => asked.delete(url));
        if (asked.size > limit) {
          const [oldest] = asked.keys();
          asked.delete(oldest);
          loaded.delete(oldest);
        }
      }
      return asked.get(url);
    },
    /** The clip if it is already here, undefined if it has not been asked for, null if there is none. */
    ready: (word) => loaded.get(audioUrl(word)),
  };
}

/** An ID3 tag or an MPEG frame, so an error page never ends up on a card. */
const isMp3 = (b) => (b[0] === 0x49 && b[1] === 0x44 && b[2] === 0x33) || (b[0] === 0xff && (b[1] & 0xe0) === 0xe0);
