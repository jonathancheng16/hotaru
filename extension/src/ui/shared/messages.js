/**
 * Who may send which message to the service worker. Pure.
 * 'page'  = our content script in a tab, or one of our own pages
 * 'own'   = only our own pages (settings, toolbar panel)
 */
export const ACCESS = Object.freeze({
  'app.ping': 'page', 'app.zoom': 'page', 'app.status': 'own', 'app.openSettings': 'page', 'app.setVideo': 'page', 'app.clickIcon': 'own',
  'dict.lookup': 'page', 'dict.tokenize': 'page', 'dict.list': 'page', 'dict.setOptions': 'own', 'dict.added': 'own', 'dict.remove': 'own', 'freq.added': 'own', 'freq.remove': 'own',
  'word.getStates': 'page', 'word.setSense': 'page', 'word.setAll': 'page', 'word.setFlags': 'page', 'word.recordLookup': 'page', 'word.audio': 'page',
  'word.assume': 'page', 'word.undoAssumed': 'page', 'word.assumedBatches': 'own',
  'level.start': 'own', 'level.preview': 'own', 'level.apply': 'own',
  'import.ankiDecks': 'own', 'import.readAnki': 'own', 'import.match': 'own',
  'word.resetLookups': 'own', 'word.topLookups': 'own',
  'card.create': 'page', 'card.confirmGuess': 'page', 'card.addDefinition': 'page', 'card.forEdit': 'page', 'card.edit': 'page', 'card.own': 'page', 'card.open': 'page', 'card.queue': 'page', 'card.retry': 'own', 'card.discard': 'own', 'card.sendTest': 'own',
  'anki.info': 'own', 'anki.createModel': 'own', 'anki.sync': 'own', 'anki.connectCards': 'own', 'anki.suggest': 'own',
  'settings.get': 'page', 'settings.set': 'own',
  'data.importWordSheet': 'own', 'data.export': 'own', 'data.restore': 'own', 'data.backupNow': 'own',
  'capture.arm': 'page', 'capture.ping': 'page', 'capture.cut': 'page', 'capture.visible': 'page', 'capture.disarm': 'page', 'capture.ended': 'own',
});

/**
 * @param {{id?:string, url?:string, origin?:string, tab?:object}} sender
 * @param {string} type
 * @param {{id:string, base:string}} self  extension id and `chrome-extension://…/`
 * @returns {{ok:true, own:boolean}|{ok:false, error:string}}
 */
export function checkSender(sender, type, self) {
  if (!sender || sender.id !== self.id) return { ok: false, error: 'Message refused: unknown sender.' };
  const own = typeof sender.url === 'string' && sender.url.startsWith(self.base);
  const level = Object.hasOwn(ACCESS, type) ? ACCESS[type] : null;
  if (!level) return { ok: false, error: `Unknown message: ${String(type).slice(0, 60)}` };
  if (level === 'own' && !own) return { ok: false, error: 'Message refused: only the settings page can do that.' };
  if (!own && !sender.tab) return { ok: false, error: 'Message refused: no tab.' };
  return { ok: true, own };
}

/** Cheap shape checks for what content scripts send. Throws with a readable message. */
export function checkPayload(type, m) {
  const need = (ok, what) => { if (!ok) throw new Error(`${type}: ${what}`); };
  const str = (v, max) => typeof v === 'string' && v.length <= max;
  switch (type) {
    case 'dict.lookup': need(str(m.text, 2000), 'text missing or too long'); break;
    case 'dict.added': case 'dict.remove': need(str(m.id, 60), 'dictionary missing'); break;
    case 'freq.added': case 'freq.remove': need(str(m.id, 60), 'frequency list missing'); break;
    case 'dict.tokenize':
      need(Array.isArray(m.texts) && m.texts.length <= 200 && m.texts.every((t) => str(t, 5000)), 'texts missing or too long');
      need(m.ranks === undefined || str(m.ranks, 40), 'bad frequency list');
      break;
    case 'word.getStates': need(Array.isArray(m.wordKeys) && m.wordKeys.length <= 5000 && m.wordKeys.every((k) => str(k, 300)), 'bad word list'); break;
    case 'word.assume':
      need(Array.isArray(m.wordKeys) && m.wordKeys.length <= 60000 && m.wordKeys.every((k) => str(k, 300)), 'bad word list');
      need(['known', 'tracking'].includes(m.as ?? 'known') && ['page', 'video', 'test', 'import'].includes(m.source), 'unknown status or source');
      need(m.label === undefined || str(m.label, 300), 'bad name');
      break;
    case 'word.undoAssumed': need(str(m.batch, 60), 'nothing to undo'); break;
    case 'word.setSense':
      need(str(m.wordKey, 300) && m.sense && str(m.sense.id, 200), 'word or definition missing');
      need(['new', 'in_flashcards', 'known', 'dismissed'].includes(m.status), 'unknown status');
      break;
    case 'word.setAll':
      need(str(m.wordKey, 300), 'word missing');
      need(['new', 'known', 'dismissed'].includes(m.status), 'unknown status');
      break;
    case 'card.confirmGuess': need(str(m.wordKey, 300) || str(m.cardId, 100), 'card missing'); need(str(m.senseId, 200), 'definition missing'); break;
    case 'card.addDefinition':
      need(str(m.wordKey, 300) && (m.cardId === undefined || str(m.cardId, 100)), 'word missing');
      need(m.sense && str(m.sense.id, 200) && Array.isArray(m.sense.gloss), 'definition missing');
      break;
    case 'card.forEdit':
      need(m.draft ? str(m.draft.term, 300) && str(m.draft.sentence, 5000) && Array.isArray(m.draft.senses) : str(m.cardId, 100), 'card missing');
      break;
    case 'card.open': need(str(m.cardId, 100) && m.cardId, 'card missing'); break;
    case 'card.edit': need(str(m.cardId, 100) && m.edit && typeof m.edit === 'object', 'card missing'); break;
    case 'card.own': need(str(m.wordKey, 300), 'word missing'); break;
    case 'app.setVideo': need(m.patch && Object.keys(m.patch).every((k) => k === 'video' || k === 'furigana'), 'not allowed'); break;
    case 'word.audio': need(str(m.term, 300) && m.term && str(m.reading, 300), 'word missing'); break;
    case 'word.setFlags': case 'word.recordLookup': need(str(m.wordKey, 300), 'word missing'); break;
    case 'card.create':
      need(m.draft && str(m.draft.term, 300) && str(m.draft.sentence, 5000), 'card has no word or sentence');
      need(Array.isArray(m.draft.senses), 'card has no definitions');
      break;
    default:
  }
}
