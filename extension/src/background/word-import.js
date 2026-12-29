/**
 * Words from Anki decks, spreadsheets and text, matched with the dictionary. Everything here only reads:
 * the settings page shows the result first and saves it with `word.assume`. Long work comes in steps, so
 * the page can show progress and no single request runs for minutes.
 */
import { DEFAULT_LIST } from '../core/frequency.js';
import { MODEL_NAME } from './anki.js';
import { wordKey, isKana } from '../core/dictionary.js';
import { toHiragana } from '../core/word-key.js';
import { cleanReading, cleanWord, guessColumns, hasJapanese, mergeItems, otherForms, plainText } from '../core/import-words.js';
import { LINKED_FIELDS } from '../core/linked-card.js';
import { counts } from '../content/text.js';

const NOTES = { timeout: 60000 };
const SAMPLE = 40;
/** One search term; `_`, `*`, quotes and backslashes mean something to Anki. */
const term = (kind, value) => `"${kind}:${String(value).replace(/[\\"*_]/g, '\\$&')}"`;

export function createWordImport({ anki, frequency, dictionary, getStore }) {
  const find = (query) => anki.invoke('findNotes', { query }, NOTES);

  async function ankiDecks() {
    const hello = await anki.ping();
    if (!hello.ok) return { connected: false, denied: Boolean(hello.denied), error: hello.error, decks: [] };
    return { connected: true, decks: (await anki.decks()).sort((a, b) => a.localeCompare(b, 'ja')) };
  }

  /** Note types in a deck, each with a guess for the field that holds the word. */
  async function noteTypes({ deck }) {
    const names = (await anki.models()).filter((n) => n !== MODEL_NAME);
    const found = [];
    for (let i = 0; i < names.length; i += 6) {
      found.push(...await Promise.all(names.slice(i, i + 6).map(async (name) => ({ name, ids: await find(`${term('deck', deck)} ${term('note', name)}`) }))));
    }
    const types = [];
    for (const { name, ids } of found) {
      if (!ids.length) continue;
      const step = Math.max(1, Math.floor(ids.length / SAMPLE));
      const [fields, notes] = await Promise.all([anki.modelFields(name), anki.invoke('notesInfo', { notes: ids.filter((_, i) => i % step === 0).slice(0, SAMPLE) }, NOTES)]);
      const columns = fields.map((f) => ({ name: f, values: notes.map((n) => n?.fields?.[f]?.value ?? '') }));
      const guess = guessColumns(columns);
      const linkable = LINKED_FIELDS.every((f) => fields.includes(f));
      types.push({ name, notes: ids.length, linkable, word: linkable ? '' : fields[guess.word] ?? '', reading: fields[guess.reading] ?? '',
        fields: columns.map((c) => ({ name: c.name, sample: plainText(c.values.find((v) => plainText(v).trim()) ?? '').trim().replace(/\s+/g, ' ').slice(0, 40) })) });
    }
    return { types: types.sort((a, b) => b.notes - a.notes) };
  }

  /** Notes with a card at `days` or more, and those studied but younger. Cards never studied are left out. */
  async function noteIds({ deck, model, days }) {
    const least = Math.max(1, Math.round(Number(days) || 21));
    const base = `${term('deck', deck)} ${term('note', model)}`;
    const [known, studied] = await Promise.all([find(`${base} prop:ivl>=${least}`), find(`${base} -is:new`)]);
    const old = new Set(known);
    return { known, learning: studied.filter((id) => !old.has(id)) };
  }

  async function noteWords({ ids, word, reading }) {
    const notes = await anki.invoke('notesInfo', { notes: ids }, NOTES);
    const items = [];
    let empty = 0;
    for (const n of notes) {
      const item = cleanWord(n?.fields?.[word]?.value);
      if (!item) { empty++; continue; }
      const kana = reading ? cleanReading(n.fields[reading]?.value) : '';
      items.push(kana ? { ...item, reading: kana } : item);
    }
    return { items: mergeItems(items), empty };
  }

  /** `step`: 'types' {deck}, 'ids' {deck, model, days}, 'notes' {ids (up to 500), word, reading?} */
  function readAnki(m) {
    if (m.step === 'ids') return noteIds(m);
    if (m.step === 'notes') return noteWords(m);
    return noteTypes(m);
  }

  // ---------------------------------------------------------------- matching

  const whole = async (text) => (await dictionary.lookup(text)).filter((x) => x.source === text);
  const sameSound = (a, b) => toHiragana(a) === toHiragana(b);
  const glossOf = (senses) => (senses?.[0]?.gloss ?? []).slice(0, 3).join('; ').slice(0, 90);
  const seqs = (senses) => new Set(senses.map((s) => s.id.split(':').slice(0, 2).join(':')));
  /** 人, 辛い, 開く: one kanji alone often has several readings, and there is no sentence to choose one by. */
  const manyReadings = (text) => [...text].length <= 3 && (text.match(/[\u3005\u3400-\u9fff]/g) ?? []).length === 1;

  /** All keys for one dictionary word. In kana it is the same word, if that is what the kana usually stand for. */
  async function wordOf(term, reading, others = []) {
    const senses = await dictionary.sensesForWord(term, reading);
    const keys = [wordKey(term, reading), ...others];
    if (!isKana(term)) {
      const kana = toHiragana(reading);
      const own = seqs(senses);
      if ([...seqs(await dictionary.sensesForWord(kana, kana))].some((s) => own.has(s))) keys.push(wordKey(kana, kana));
    }
    return { term, reading, gloss: glossOf(senses), keys: [...new Set(keys)] };
  }

  /** The word the page reader would find for this text, or null. Full look-ups are slow, so only when needed. */
  async function resolve({ term: text, reading }, list) {
    if (reading && (await dictionary.sensesForWord(text, reading)).length) return wordOf(text, reading);
    for (const form of [text, ...otherForms(text)]) {
      const [tokens] = await dictionary.tokenize([form]);
      const token = tokens.length === 1 && tokens[0].wordKey ? tokens[0] : null;
      if (token && !reading && !(token.term === form && manyReadings(form))) return wordOf(token.term, token.reading);
      const matches = await whole(form);
      // The reading may belong to the form as written, 食べます with たべます, or have する behind it.
      const hit = reading && (matches.find((x) => sameSound(x.reading, reading)) ?? (form !== text && matches.find((x) => toHiragana(reading).startsWith(toHiragana(x.reading)))));
      if (hit) return wordOf(hit.term, hit.reading);
      if (token) {
        // The most frequent reading, and the one the page reader falls back on.
        const same = matches.filter((x) => x.term === form && !x.reasons.length);
        const ranks = reading ? {} : await frequency.ranksIn(same.map((x) => wordKey(x.term, x.reading)), list);
        const rank = (x) => ranks[wordKey(x.term, x.reading)] ?? Infinity;
        const best = same.reduce((a, x) => (rank(x) < rank(a) ? x : a), token);
        return wordOf(best.term, best.reading, [token.wordKey]);
      }
      // Without the page reader agreeing, only a word written in its dictionary form counts.
      const plain = matches.find((x) => !x.reasons.length);
      if (plain) return wordOf(plain.term, plain.reading);
    }
    return null;
  }

  /**
   * @param {{items?:Array<{term:string, reading?:string, as?:string}>, text?:string, texts?:string[], list?:string}} m
   *   `items`: up to 1000 words; `text` or `texts`: running text; `list`: frequency list for the ranks
   * @returns {Promise<{rows:Array<{wordKey:string, keys:string[], term:string, reading:string, gloss:string, rank?:number,
   *   status:string, as:string, n:number}>, unmatched:string[]}>} status is the word's status now
   */
  async function match({ items, text, texts, list = DEFAULT_LIST }) {
    const rows = new Map();
    const unmatched = [];
    const put = (word, as, n = 1) => {
      const old = rows.get(word.keys[0]);
      if (!old) rows.set(word.keys[0], { ...word, wordKey: word.keys[0], as, n });
      else { old.n += n; if (as === 'known') old.as = as; }
    };
    if (items) {
      if (!Array.isArray(items) || items.length > 1000) throw new Error('Too many words at once.');
      const found = await Promise.all(items.map((i) => resolve(i, list)));
      found.forEach((word, i) => { if (word) put(word, items[i].as ?? 'known'); else unmatched.push(items[i].term); });
    } else {
      const parts = (texts ?? String(text ?? '').split('\n')).filter(hasJapanese);
      const seen = new Map();
      for (const t of (await dictionary.tokenize(parts)).flat()) {
        if (!counts(t)) continue;
        const old = seen.get(t.wordKey);
        if (old) old.n++; else seen.set(t.wordKey, { t, n: 1 });
      }
      await Promise.all([...seen.values()].map(async ({ t, n }) => put({ term: t.term, reading: t.reading, keys: [t.wordKey], gloss: glossOf(await dictionary.sensesForWord(t.term, t.reading)) }, 'tracking', n)));
    }
    const keys = [...rows.keys()];
    const [states, ranks] = await Promise.all([getStore().getStates(keys), frequency.ranksIn(keys, list)]);
    return { rows: keys.map((k) => ({ ...rows.get(k), status: states[k]?.status ?? 'new', rank: ranks[k] })), unmatched };
  }

  return { ankiDecks, readAnki, match };
}
