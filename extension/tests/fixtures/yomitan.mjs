/** Small Yomitan dictionaries for the tests. The text is made up. */
import { zipFiles } from '../../src/core/xlsx.js';

export const SAMPLE_INDEX = { title: 'ひよこ辞典 [2026-12-01]', format: 3, revision: '1' };
const structured = [{ type: 'structured-content', content: [{ tag: 'div', content: [{ tag: 'ruby', content: ['本', { tag: 'rt', content: 'ほん' }] }, 'を集めた所。', { tag: 'img', path: 'a.png' }] }, { tag: 'div', content: '静かに読む。' }] }];
export const SAMPLE_ROWS = [
  ['取る', 'とる', '', '', 0, ['と・る【取る】\n①手に持つ。\n②自分のものにする。\n例の文。'], 1, ''],
  ['新聞', '', '', '', 0, ['毎日出る読みもの。'], 2, ''],
  ['図書館', 'としょかん', '', '', 0, structured, 3, ''],
  ['新聞を取る', 'しんぶんをとる', '', '', 0, ['毎日届けてもらう。'], 4, ''],
  ['ぴよぴよ丸', 'ぴよぴよまる', '', '', 0, ['ひよこの船。'], 5, ''],
];
export async function yomitanZip({ index = SAMPLE_INDEX, rows = SAMPLE_ROWS, tags, extra = {} } = {}) {
  const files = { ...(index && { 'index.json': JSON.stringify(index) }), ...(rows && { 'term_bank_1.json': JSON.stringify(rows) }), ...(tags && { 'tag_bank_1.json': JSON.stringify(tags) }), ...extra };
  return new Blob([await zipFiles(Object.entries(files).map(([name, data]) => ({ name, data })))]);
}
