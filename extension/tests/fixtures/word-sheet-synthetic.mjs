// Invented data in the layout of a real word export: inline strings, cells without `r`.
import { zipFiles, escapeXml } from '../../src/core/xlsx.js';

export const HEADER = ['Word', 'Reading', 'Part of speech', 'Status', 'Tracked', 'Has Example App card', 'Added', 'Last changed'];
const row = (word, reading, pos, status, tracked, added = '2025-03-01', changed = '2026-01-15') =>
  [word, reading, pos, status, tracked, 'No', added, changed];

export const SHEETS = {
  'Japanese known': [
    row('取る', 'とる', '動詞', 'Known', 'Yes'),
    row('猫', 'ねこ', '名詞', 'Known', 'No'),
    row('掛ける', 'かける', '動詞', 'Known', 'No', ''),
    row('ファン', 'ファン', '名詞', 'Known', 'No'),
  ],
  'Japanese other': [
    row('曖昧', 'あいまい', '形容動詞', 'Learning', 'No'),
    row('ジェンスン', 'じぇんすん', '名詞', 'Ignored', 'No'),
    row('未知', 'みち', '名詞', 'Unknown', 'No'),
    row('=SUM(A1)', '', '記号', 'Ignored', 'No'),
  ],
  'Japanese tracked': [
    row('取る', 'とる', '動詞', 'Known', 'Yes'),
    row('出る', 'でる', '動詞', 'Unknown', 'Yes'),
    row('除く', 'のぞく', '動詞', 'Ignored', 'Yes'),
  ],
  'Mandarin known': [row('学习', '1', 'v', 'Known', 'No'), row('學', '2', 'v', 'Known', 'No')],
  'Mandarin other': [row('了', '0', 'u', 'Learning', 'No')],
  'Mandarin tracked': [row('打', '0', 'v', 'Unknown', 'Yes')],
};

export async function syntheticExport(sheets = SHEETS) {
  const names = Object.keys(sheets);
  const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
  const rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const cell = (v) => `<c t="inlineStr"><is><t>${escapeXml(v)}</t></is></c>`;
  return zipFiles([
    { name: '[Content_Types].xml', data: `<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>` },
    { name: '_rels/.rels', data: `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>` },
    { name: 'xl/workbook.xml', data: `<?xml version="1.0"?><workbook xmlns="${main}" xmlns:r="${rel}"><sheets>${names.map((n, i) => `<sheet name="${n}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: `<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${names.map((_, i) => `<Relationship Id="rId${i + 1}" Type="${rel}/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}</Relationships>` },
    ...names.map((n, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, data:
      `<?xml version="1.0"?><worksheet xmlns="${main}"><sheetData>${[HEADER, ...sheets[n]].map((r) => `<row>${r.map(cell).join('')}</row>`).join('')}</sheetData></worksheet>` })),
  ]);
}
