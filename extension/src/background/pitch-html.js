import { hiragana, pitch } from '../content/text.js';

/**
 * The reading with its pitch line, for the Pitch field: up to three accents, each followed by its number.
 * An accent that belongs to another reading (the reading was changed by hand) is left out. '' when none is known.
 * @param {{reading?:string, term?:string, accents?:{pattern:number, kana?:string}[]}} card
 * @param {(text:string)=>string} escape
 */
export function pitchHtml(card, escape) {
  const reading = card.reading || card.term || '';
  const seen = new Set();
  const out = [];
  for (const { pattern, kana: own } of card.accents ?? []) {
    const kana = own || reading;
    const key = `${hiragana(kana)}|${pattern}`;
    if (!kana || !Number.isInteger(pattern) || pattern < 0 || hiragana(kana) !== hiragana(reading) || seen.has(key)) continue;
    seen.add(key);
    const beats = pitch(kana, pattern).map((m) => `<span class="beat${m.high ? ' high' : ''}${m.fall ? ' fall' : ''}">${escape(m.text)}</span>`);
    out.push(`<span class="pitch">${beats.join('')}<span class="fallno">${pattern}</span></span>`);
    if (out.length === 3) break;
  }
  return out.join(' ');
}
