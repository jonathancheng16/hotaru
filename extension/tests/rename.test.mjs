/** The extension used to be called Miner Japanese. What was saved under that name has to keep working. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { renameDefaults, withDefaults } from '../src/ui/shared/settings.js';
import { cardTag, definitionHtml, mediaFiles, DEFAULT_DECK, MODEL_NAME } from '../src/background/anki.js';
import { DB_NAME } from '../src/background/store-adapter.js';

test('settings saved with the old default names get the new ones', () => {
  const { anki } = renameDefaults({ anki: { deck: 'Miner Japanese', model: 'Miner Japanese', tags: ['miner', 'mine'], knownIntervalDays: 30 } });
  assert.deepEqual(anki, { deck: '', model: '', tags: ['hotaru', 'mine'], knownIntervalDays: 30 });
  assert.equal(DEFAULT_DECK, 'Hotaru');
  assert.equal(MODEL_NAME, 'Hotaru');
});

test('a deck, note type and tags chosen by the user stay', () => {
  const anki = { deck: '日本語', model: 'Core 2k', tags: ['anime'] };
  assert.deepEqual(renameDefaults({ anki }).anki, anki);
  assert.equal(renameDefaults(undefined), undefined);
  assert.deepEqual(withDefaults(renameDefaults(undefined)).anki.tags, ['hotaru']);
});

test('names that saved data and existing cards depend on do not change', () => {
  assert.equal(DB_NAME, 'miner');
  assert.equal(cardTag('a-1'), 'miner-card-a-1');
  assert.equal(mediaFiles({ id: 'a-1', audio: { base64: 'x', ext: 'mp3' } })[0].filename, 'miner-a-1-sentence.mp3');
  assert.match(definitionHtml({ extras: [{ id: 's1', gloss: ['x'] }] }), /data-miner="s1"/);
  const { key } = JSON.parse(readFileSync(new URL('../manifest.json', import.meta.url)));
  assert.ok(key.startsWith('MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA6GfQYK58MGJYUwY5yB67'), 'the key decides the extension id, and so where its data is');
});
