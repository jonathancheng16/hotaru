/**
 * The card in Anki: a plain sentence, with a word's reading on hover.
 * In a real browser as well: HOTARU_BROWSER=1 node --test tests/card-design.test.mjs
 * HOTARU_SHOTS=folder saves pictures.
 */
import test, { after, before, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { BACK, CSS, FRONT, PREVIOUS_DESIGNS } from '../src/background/card-design.js';
import { CHROMIUM, launch, mockAnki, sleep } from './pages/harness.mjs';

const FIELDS = ['Word', 'Reading', 'Sentence', 'SentenceFurigana', 'SentenceAudio', 'WordAudio', 'Definition', 'Picture', 'Translation', 'Notes', 'Source', 'Pitch'];

/** A small stand-in for what Anki does with a template. */
function render(template, fields) {
  let html = template;
  for (let was; was !== html;) { // inner sections first
    was = html;
    html = html.replace(/\{\{([#^])(\w+)\}\}((?:(?!\{\{[#^]\w+\}\})[\s\S])*?)\{\{\/\2\}\}/g, (_, kind, name, inner) => (Boolean(fields[name]?.trim()) === (kind === '#') ? inner : ''));
  }
  return html.replace(/\{\{(furigana:)?(\w+)\}\}/g, (_, furigana, name) => {
    const value = fields[name] ?? '';
    return furigana ? value.replace(/ ?([^ >]+?)\[(.+?)\]/g, '<ruby><rb>$1</rb><rt>$2</rt></ruby>') : value;
  });
}

const CARD = { Word: '取る', Reading: 'とる', Sentence: 'この店で本を<b>取った</b>。', SentenceFurigana: 'この 店[みせ]で 本[ほん]を 取[と]った。' };

test('the templates only use fields we have, and braces in the script are not mistaken for fields', () => {
  for (const side of [FRONT, BACK]) {
    const tags = side.match(/\{\{.*?(\}\}|$)/gm);
    for (const tag of tags) assert.match(tag, new RegExp(`^\\{\\{(furigana:|[#^/])?(${FIELDS.join('|')})\\}\\}$`));
    assert.equal(side.split('{{').length - 1, tags.length);
    assert.doesNotMatch(render(side, CARD), /\{\{/);
    assert.match(side, /<div class="furigana" hidden>\{\{furigana:SentenceFurigana\}\}/);
    assert.doesNotThrow(() => new Function(/<script>([\s\S]*)<\/script>/.exec(side)[1]));
    assert.doesNotMatch(side, /FrontSide|innerHTML/);
  }
  assert.match(CSS, /\.tappable rt \{ visibility: hidden;/);
});

test('without a sentence the front shows the word; without furigana there is no script', () => {
  assert.equal(render(FRONT, { Word: '店' }), '<div class="front sentence" lang="ja">店</div>');
  assert.doesNotMatch(render(FRONT, { ...CARD, SentenceFurigana: '' }), /<script/);
});

test('the design shipped before this one is known as an earlier design', () => {
  assert.ok(PREVIOUS_DESIGNS.length);
  assert.ok(PREVIOUS_DESIGNS.every((d) => d.front !== FRONT || d.back !== BACK || d.css !== CSS));
});

const skip = process.env.HOTARU_BROWSER !== '1' ? 'set HOTARU_BROWSER=1' : !existsSync(CHROMIUM) ? 'Chromium not found' : false;
const shots = process.env.HOTARU_SHOTS;
if (shots) mkdirSync(shots, { recursive: true });

describe('cards in Chromium', { skip }, () => {
  let b;
  let page;
  /** Like Anki: the same page for every card, only the contents of #qa change and its scripts run again. */
  const show = async (template, fields) => {
    await page.eval(`(() => {
      const qa = document.querySelector('#qa');
      qa.innerHTML = ${JSON.stringify(render(template, fields))};
      for (const old of qa.querySelectorAll('script')) { const s = document.createElement('script'); s.textContent = old.textContent; old.replaceWith(s); }
    })()`);
    await page.move(2, 2);
  };
  const shown = () => page.eval(`[...document.querySelectorAll('.sentence rt')].filter((r) => getComputedStyle(r).visibility === 'visible').map((r) => r.textContent)`);
  const readings = () => page.eval(`document.querySelectorAll('.sentence rt').length`);
  const bold = () => page.eval(`[...document.querySelectorAll('.sentence b')].map((e) => { const c = e.cloneNode(true); c.querySelectorAll('rt').forEach((r) => r.remove()); return c.textContent; })`);
  const line = () => page.eval(`(() => { const c = document.querySelector('.line').cloneNode(true); c.querySelectorAll('rt').forEach((r) => r.remove()); return c.innerHTML.replace(/<(?!br)[^>]*>/g, ''); })()`);
  /** The middle of the first place where this text is. */
  const at = (text) => page.eval(`(() => {
    const w = document.createTreeWalker(document.querySelector('.sentence'), NodeFilter.SHOW_TEXT, (n) => (n.parentElement.closest('rt, script') ? 2 : 1));
    for (let n; (n = w.nextNode());) { const i = n.data.indexOf(${JSON.stringify(text)}); if (i < 0) continue;
      const r = document.createRange(); r.setStart(n, i); r.setEnd(n, i + ${text.length}); const q = r.getBoundingClientRect(); return { x: q.x + q.width / 2, y: q.y + q.height / 2 }; }
    throw new Error('not on the card');
  })()`);
  const hover = async (text) => { const p = await at(text); await page.move(p.x, p.y); return shown(); };
  const boxes = () => page.eval(`[...document.querySelectorAll('.sentence, .sentence *')].filter((e) => e.nodeName !== 'SCRIPT').map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height].join(); })`);

  before(async () => {
    b = await launch({ anki: mockAnki(), scale: 2 });
    page = await b.open();
    await page.size(700, 420);
    await page.eval(`document.documentElement.innerHTML = ${JSON.stringify(`<head><style>${CSS}</style></head><body class="card"><div id="qa"></div></body>`)}`);
  });
  beforeEach(() => page.eval(`document.body.className = 'card'`));
  after(async () => {
    if (!b) return;
    const errors = b.errors.filter((e) => !/net::ERR/.test(e));
    await b.close();
    assert.deepEqual(errors, [], 'no errors in any console');
  });

  for (const [name, side] of [['front', FRONT], ['back', BACK]]) {
    test(`${name}: plain, and only the word under the mouse gets its reading, without moving anything`, async () => {
      await show(side, CARD);
      assert.equal(await readings(), 3);
      assert.deepEqual(await shown(), []);
      const still = await boxes();
      assert.deepEqual(await hover('店'), ['みせ']);
      assert.deepEqual(await boxes(), still);
      assert.deepEqual(await hover('本'), ['ほん']);
      assert.deepEqual(await hover('この'), []);
      assert.deepEqual(await bold(), ['取った']);
      assert.deepEqual(await hover('った'), ['と'], 'also on the kana of the mined word');
      assert.deepEqual(await boxes(), still);
      if (shots) {
        await page.shot(join(shots, `card-hover-${name}.png`));
        await page.eval(`document.body.className = 'card nightMode'`);
        await page.shot(join(shots, `card-hover-${name}-night.png`));
      }
    });
  }

  test('a mined word with several readings shows them all', async () => {
    await show(FRONT, { Sentence: '犬が<b>飛び込んだ</b>のは川だ', SentenceFurigana: '犬[いぬ]が 飛[と]び 込[こ]んだのは 川[かわ]だ' });
    assert.deepEqual(await bold(), ['飛び込んだ']);
    assert.deepEqual(await hover('び'), ['と', 'こ']);
    assert.deepEqual(await hover('犬'), ['いぬ']);
  });

  test('line breaks, spaces and special characters stay', async () => {
    await show(FRONT, { Sentence: '店 &lt;b&gt; だ<br>&amp; <b>人気</b>がない', SentenceFurigana: '店[みせ] &lt;b&gt; だ<br>&amp;  人気[ひとけ]がない' });
    assert.equal(await line(), '店 &lt;b&gt; だ<br>&amp; 人気がない');
    assert.deepEqual(await hover('人気'), ['ひとけ']);
    await show(FRONT, { Sentence: '店だ<br><b>人気</b>がない', SentenceFurigana: '店[みせ]だ 人気[ひとけ]がない' });
    assert.equal(await line(), '店だ<br>人気がない', 'a break that only the sentence has');
    assert.equal(await readings(), 2);
  });

  test('a mined word that covers part of a reading keeps its own letters bold', async () => {
    await show(FRONT, { Sentence: '<b>日本</b>語だ', SentenceFurigana: '日本語[にほんご]だ' });
    assert.deepEqual(await bold(), ['日本']);
    assert.deepEqual(await hover('語'), ['にほんご']);
    await show(FRONT, { Sentence: '<b>お茶</b>碗だ', SentenceFurigana: 'お 茶碗[ちゃわん]だ' });
    assert.deepEqual(await bold(), ['お', '茶']);
    assert.deepEqual(await hover('お'), ['ちゃわん']);
  });

  test('no furigana, or furigana of another sentence: the plain sentence', async () => {
    for (const SentenceFurigana of ['', '別[べつ]の 文[ぶん]。', 'この 店[みせ]で']) {
      for (const side of [FRONT, BACK]) {
        await show(side, { ...CARD, SentenceFurigana });
        assert.equal(await line(), 'この店で本を取った。');
        assert.equal(await readings(), 0);
        assert.deepEqual(await bold(), ['取った']);
      }
    }
  });

  test('card after card in one page', async () => {
    await show(FRONT, CARD);
    await show(BACK, CARD);
    assert.deepEqual(await hover('店'), ['みせ']);
    await show(FRONT, { Sentence: '<b>犬</b>だ', SentenceFurigana: '犬[いぬ]だ' });
    assert.deepEqual(await shown(), []);
    assert.equal(await readings(), 1);
    assert.deepEqual(await hover('犬'), ['いぬ']);
  });

  test('lines are equally far apart, with readings or without', async () => {
    const height = () => page.eval(`document.querySelector('.line').getBoundingClientRect().height`);
    await show(FRONT, { Sentence: '店だ<br>あれ<br><b>人気</b>だ', SentenceFurigana: '店[みせ]だ<br>あれ<br> 人気[ひとけ]だ' });
    const ruby = await height();
    await show(FRONT, { Sentence: '店だ<br>あれ<br><b>人気</b>だ' });
    assert.ok(Math.abs(ruby - await height()) < 1, `${ruby} and ${await height()}`);
  });

  test('a tap shows the reading and does not reach Anki, a second one hides it; a mouse click does nothing', async () => {
    await show(FRONT, CARD);
    await page.eval(`window.flips = 0; document.querySelector('#qa').onclick = () => { flips++; }`);
    const tap = async (text) => {
      const p = await at(text);
      await page.call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [p] });
      await page.call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
      await sleep(400);
      return shown();
    };
    await page.call('Emulation.setTouchEmulationEnabled', { enabled: true });
    assert.deepEqual(await tap('店'), ['みせ']);
    assert.deepEqual(await tap('店'), []);
    assert.equal(await page.eval('flips'), 0);
    await tap('この');
    assert.equal(await page.eval('flips'), 1, 'elsewhere a tap still flips');
    await page.call('Emulation.setTouchEmulationEnabled', { enabled: false });
    const p = await at('本');
    await page.click(p.x, p.y);
    assert.equal(await page.eval('flips'), 2);
    await page.move(2, 2);
    assert.deepEqual(await shown(), []);
  });

  test('copying the sentence leaves the readings out', async () => {
    await show(FRONT, CARD);
    await hover('店');
    assert.equal(await page.eval(`(() => { getSelection().selectAllChildren(document.querySelector('.line')); const t = String(getSelection()); getSelection().removeAllRanges(); return t.trim(); })()`), 'この店で本を取った。');
  });
});
