/** Picture helpers shared by the page and the service worker. */

export const MAX_WIDTH = 1280;
const SAMPLE_W = 64;
const SAMPLE_H = 36;

/**
 * True when a small RGBA sample holds no picture: protected video comes back as
 * one flat colour. Subtitles drawn over it sit low, so the top 70 % decides.
 * @param {Uint8ClampedArray|number[]} rgba
 */
export function isBlank(rgba, width = SAMPLE_W, height = SAMPLE_H) {
  const stop = Math.floor(height * 0.7) * width * 4;
  const low = [255, 255, 255];
  const high = [0, 0, 0];
  for (let i = 0; i < stop; i += 4) {
    for (let c = 0; c < 3; c++) {
      const v = rgba[i + c];
      if (v < low[c]) low[c] = v;
      if (v > high[c]) high[c] = v;
    }
  }
  return high.every((h, c) => h - low[c] <= 4);
}

/** Where the picture itself is inside the video's box (CSS pixels, no black bars). */
export function pictureRect({ left, top, width, height }, videoWidth, videoHeight) {
  if (!videoWidth || !videoHeight || !width || !height) return { left, top, width, height };
  const scale = Math.min(width / videoWidth, height / videoHeight);
  const w = videoWidth * scale;
  const h = videoHeight * scale;
  return { left: left + (width - w) / 2, top: top + (height - h) / 2, width: w, height: h };
}

/**
 * Draw part of an image source into a JPEG no wider than MAX_WIDTH.
 * Throws a SecurityError when the source belongs to another site.
 * @returns {Promise<{blank:boolean, image?:{base64:string,mime:string,ext:string}}>}
 */
export async function toPicture(source, { x, y, width, height }, maxWidth = MAX_WIDTH) {
  const scale = Math.min(1, maxWidth / width);
  const canvas = new OffscreenCanvas(Math.max(1, Math.round(width * scale)), Math.max(1, Math.round(height * scale)));
  const g = canvas.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(source, x, y, width, height, 0, 0, canvas.width, canvas.height);

  const small = new OffscreenCanvas(SAMPLE_W, SAMPLE_H).getContext('2d', { willReadFrequently: true });
  small.drawImage(canvas, 0, 0, SAMPLE_W, SAMPLE_H);
  if (isBlank(small.getImageData(0, 0, SAMPLE_W, SAMPLE_H).data)) return { blank: true };

  const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality: 0.82 });
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return { blank: false, image: { base64: btoa(text), mime: 'image/jpeg', ext: 'jpg' } };
}
