/** The design of the Hotaru note type in Anki: both sides and the styling. */

// Runs inside Anki, again for every card, in a page that stays open. It rebuilds the plain sentence with the
// readings from SentenceFurigana above the words, invisible until one is pointed at. If the two fields don't
// have the same text, the plain sentence stays. No two opening braces in a row in here: Anki would see a field.
const HOVER_SCRIPT = String.raw`(function () {
  function read(node, out, bold, ruby) {
    node.childNodes.forEach(function (n) {
      if (n.nodeType === 3) Array.from(n.data).forEach(function (c) { out.push({ c: c, bold: bold, ruby: ruby }); });
      else if (n.nodeName === 'BR') out.push({ c: '\n', br: true, bold: bold, ruby: null });
      else if (n.nodeName === 'RUBY') read(n, out, bold, { rt: Array.from(n.querySelectorAll('rt')).map(function (t) { return t.textContent; }).join('') });
      else if (n.nodeType === 1 && !/^(RT|RP|SCRIPT|STYLE)$/.test(n.nodeName)) read(n, out, bold || n.nodeName === 'B' || n.nodeName === 'STRONG', ruby);
    });
    return out;
  }
  function solid(cells) { return cells.filter(function (x) { return /\S/.test(x.c); }); }
  function text(cells) { return cells.map(function (x) { return x.c; }).join(''); }
  function runs(cells, key) { // neighbours with the same key, together
    var out = [];
    cells.forEach(function (x) {
      var last = out[out.length - 1];
      if (last && last[0][key] === x[key]) last.push(x); else out.push([x]);
    });
    return out;
  }
  function plain(cells, into, mark) {
    runs(cells, 'bold').forEach(function (part) {
      var to = mark && part[0].bold ? into.appendChild(document.createElement('b')) : into;
      runs(part, 'br').forEach(function (p) {
        if (p[0].br) p.forEach(function () { to.appendChild(document.createElement('br')); });
        else to.appendChild(document.createTextNode(text(p)));
      });
    });
  }
  function build(line, source) {
    var cells = read(line, [], false, null);
    var a = solid(cells);
    var b = solid(read(source, [], false, null));
    if (!b.length || text(a) !== text(b)) return null;
    a.forEach(function (x, i) { x.ruby = b[i].ruby; if (x.ruby && x.bold) x.ruby.mined = true; });
    cells.forEach(function (x, i) { // a space or line break inside one word
      var before = cells[i - 1], after = cells.slice(i).find(function (y) { return /\S/.test(y.c); });
      if (!/\S/.test(x.c) && before && after && before.ruby === after.ruby) x.ruby = before.ruby;
      if (x.br && x.ruby) x.ruby.broken = true;
    });
    cells.forEach(function (x) { if (x.ruby && (x.ruby.broken || !x.ruby.rt)) x.ruby = null; });
    cells.forEach(function (x) { x.mined = Boolean(x.bold || (x.ruby && x.ruby.mined)); });
    var out = document.createDocumentFragment();
    runs(cells, 'mined').forEach(function (part) {
      var mined = part[0].mined;
      // The mined word can end in the middle of a reading: then only its own letters are bold, inside a wider word.
      var exact = part.every(function (x) { return x.bold; });
      var into = mined ? out.appendChild(document.createElement(exact ? 'b' : 'span')) : out;
      if (mined && part.some(function (x) { return x.ruby; })) into.className = 'tappable';
      runs(part, 'ruby').forEach(function (p) {
        if (!p[0].ruby) { plain(p, into, mined && !exact); return; }
        var ruby = into.appendChild(document.createElement('ruby'));
        if (!mined) ruby.className = 'tappable';
        plain(p, ruby, mined && !exact);
        ruby.appendChild(document.createElement('rt')).textContent = p[0].ruby.rt;
      });
    });
    return out;
  }
  document.querySelectorAll('.furigana').forEach(function (source) {
    var line = source.previousElementSibling;
    source.remove();
    try {
      var built = build(line, source);
      if (!built) return;
      line.textContent = '';
      line.appendChild(built);
      // A finger has no hover: a tap shows the reading, the next tap hides it.
      line.addEventListener('pointerdown', function (e) { line.classList.toggle('touch', e.pointerType === 'touch'); });
      line.addEventListener('pointerover', function (e) { if (e.pointerType === 'mouse') line.classList.remove('touch'); });
      line.addEventListener('click', function (e) {
        var word = line.classList.contains('touch') && e.target.closest('.tappable');
        if (!word) return;
        e.stopPropagation();
        word.classList.toggle('show');
      });
    } catch (e) { /* the plain sentence stays */ }
  });
})();`;

const SENTENCE = `<div class="line">{{Sentence}}</div>{{#SentenceFurigana}}<div class="furigana" hidden>{{furigana:SentenceFurigana}}</div><script>${HOVER_SCRIPT}</script>{{/SentenceFurigana}}`;

export const FRONT = `<div class="front sentence" lang="ja">{{#Sentence}}${SENTENCE}{{/Sentence}}{{^Sentence}}{{Word}}{{/Sentence}}</div>`;

export const BACK = `<div class="back" lang="ja">
  <div class="headword"><span class="term">{{Word}}</span><span class="reading">{{#Pitch}}{{Pitch}}{{/Pitch}}{{^Pitch}}{{Reading}}{{/Pitch}}</span></div>
  <div class="sentence">{{#Sentence}}${SENTENCE}{{/Sentence}}{{^Sentence}}{{furigana:SentenceFurigana}}{{/Sentence}}</div>
  <div class="audio">{{SentenceAudio}}{{WordAudio}}</div>
  {{#Definition}}<div class="definition">{{Definition}}</div>{{/Definition}}
  {{#Picture}}<div class="picture">{{Picture}}</div>{{/Picture}}
  {{#Translation}}<div class="translation">{{Translation}}</div>{{/Translation}}
  {{#Notes}}<div class="notes">{{Notes}}</div>{{/Notes}}
  {{#Source}}<div class="source">{{Source}}</div>{{/Source}}
</div>`;

export const CSS = `.card { font-family: "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Yu Gothic", sans-serif;
  font-size: 20px; line-height: 1.6; text-align: center; color: #1d1d1f; background: #fbfbfa; margin: 0; padding: 20px 16px; }
.front, .back { max-width: 34em; margin: 0 auto; }
.sentence { font-size: 1.45em; line-height: 2; overflow-wrap: anywhere; }
.sentence b { color: #1f6feb; font-weight: 700; }
rt { font-size: 0.5em; line-height: 1.2; opacity: 0.7; -webkit-user-select: none; user-select: none; }
.tappable rt { visibility: hidden; pointer-events: none; }
.line:not(.touch) .tappable:hover rt, .tappable.show rt { visibility: visible; }
.headword { margin-bottom: 14px; }
.term { font-size: 1.9em; font-weight: 700; margin-right: 0.4em; }
.reading { font-size: 1.05em; color: #5c5c61; }
.nightMode .reading, .night_mode .reading { color: #b0b0b5; }
.pitch { display: inline-block; margin-right: 0.7em; white-space: nowrap; }
.pitch + .pitch::before { content: "or"; margin-right: 0.7em; }
.beat { display: inline-block; line-height: 1.3; padding: 2px 0 0; border: 0 solid #e8743b; border-bottom-width: 2px; }
.beat.high { border-top-width: 2px; border-bottom-width: 0; padding: 0 0 2px; }
.beat:not(.high) + .beat.high { border-left-width: 2px; }
.beat.fall { border-right-width: 2px; }
.fallno { display: none; }
.audio { margin: 8px 0; }
.replay-button svg, .soundLink img { width: 40px; height: 40px; }
.definition { text-align: left; margin: 16px 0; padding: 12px 16px; border-radius: 10px; background: #f0f1f3; }
.defs { margin: 0; padding-left: 1.3em; }
.pos, .dict, .sense-notes, .source, .time { font-size: 0.7em; opacity: 0.6; }
.pos { border: 1px solid currentColor; border-radius: 4px; padding: 0 4px; }
.dict { margin-top: 6px; }
.guessed { font-size: 0.75em; color: #b25e00; margin-top: 4px; }
.picture img { max-width: 100%; max-height: 50vh; height: auto; border-radius: 10px; }
.translation, .notes { margin: 10px 0; font-size: 0.9em; }
.source { margin-top: 18px; overflow-wrap: anywhere; }
a { color: inherit; }
.card.nightMode, .nightMode .card, .card.night_mode, .night_mode .card { color: #e8e8ea; background: #1c1c1e; }
.nightMode .sentence b, .night_mode .sentence b { color: #7ab4ff; }
.nightMode .definition, .night_mode .definition { background: #2a2a2e; }
.nightMode .guessed, .night_mode .guessed { color: #ffb454; }
@media (max-width: 480px) { .card { font-size: 18px; padding: 12px 10px; } .sentence { font-size: 1.3em; } }
`;

// ---------- earlier designs ----------
// Exactly as they were shipped. A design in Anki that matches one of these was never changed by hand, so it
// can be replaced. Before changing FRONT, BACK or CSS above, add the version that was shipped here.

const FRONT_1 = `<div class="front sentence" lang="ja">{{#Sentence}}{{Sentence}}{{/Sentence}}{{^Sentence}}{{Word}}{{/Sentence}}</div>`;

const BACK_1 = `<div class="back" lang="ja">
  <div class="headword"><span class="term">{{Word}}</span><span class="reading">{{Reading}}</span></div>
  <div class="sentence">{{#SentenceFurigana}}{{furigana:SentenceFurigana}}{{/SentenceFurigana}}{{^SentenceFurigana}}{{Sentence}}{{/SentenceFurigana}}</div>
  <div class="audio">{{SentenceAudio}}{{WordAudio}}</div>
  {{#Definition}}<div class="definition">{{Definition}}</div>{{/Definition}}
  {{#Picture}}<div class="picture">{{Picture}}</div>{{/Picture}}
  {{#Translation}}<div class="translation">{{Translation}}</div>{{/Translation}}
  {{#Notes}}<div class="notes">{{Notes}}</div>{{/Notes}}
  {{#Source}}<div class="source">{{Source}}</div>{{/Source}}
</div>`;

const CSS_1 = `.card { font-family: "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Yu Gothic", sans-serif;
  font-size: 20px; line-height: 1.6; text-align: center; color: #1d1d1f; background: #fbfbfa; margin: 0; padding: 20px 16px; }
.front, .back { max-width: 34em; margin: 0 auto; }
.sentence { font-size: 1.45em; line-height: 1.8; overflow-wrap: anywhere; }
.sentence b { color: #1f6feb; font-weight: 700; }
rt { font-size: 0.5em; opacity: 0.7; }
.headword { margin-bottom: 14px; }
.term { font-size: 1.9em; font-weight: 700; margin-right: 0.4em; }
.reading { font-size: 1.05em; opacity: 0.65; }
.audio { margin: 8px 0; }
.replay-button svg, .soundLink img { width: 40px; height: 40px; }
.definition { text-align: left; margin: 16px 0; padding: 12px 16px; border-radius: 10px; background: #f0f1f3; }
.defs { margin: 0; padding-left: 1.3em; }
.pos, .dict, .sense-notes, .source, .time { font-size: 0.7em; opacity: 0.6; }
.pos { border: 1px solid currentColor; border-radius: 4px; padding: 0 4px; }
.dict { margin-top: 6px; }
.guessed { font-size: 0.75em; color: #b25e00; margin-top: 4px; }
.picture img { max-width: 100%; max-height: 50vh; height: auto; border-radius: 10px; }
.translation, .notes { margin: 10px 0; font-size: 0.9em; }
.source { margin-top: 18px; overflow-wrap: anywhere; }
a { color: inherit; }
.card.nightMode, .nightMode .card, .card.night_mode, .night_mode .card { color: #e8e8ea; background: #1c1c1e; }
.nightMode .sentence b, .night_mode .sentence b { color: #7ab4ff; }
.nightMode .definition, .night_mode .definition { background: #2a2a2e; }
.nightMode .guessed, .night_mode .guessed { color: #ffb454; }
@media (max-width: 480px) { .card { font-size: 18px; padding: 12px 10px; } .sentence { font-size: 1.3em; } }
`;

// These share SENTENCE with the design above: before changing that or HOVER_SCRIPT, copy the old text here.
const FRONT_2 = `<div class="front sentence" lang="ja">{{#Sentence}}${SENTENCE}{{/Sentence}}{{^Sentence}}{{Word}}{{/Sentence}}</div>`;

const BACK_2 = `<div class="back" lang="ja">
  <div class="headword"><span class="term">{{Word}}</span><span class="reading">{{Reading}}</span></div>
  <div class="sentence">{{#Sentence}}${SENTENCE}{{/Sentence}}{{^Sentence}}{{furigana:SentenceFurigana}}{{/Sentence}}</div>
  <div class="audio">{{SentenceAudio}}{{WordAudio}}</div>
  {{#Definition}}<div class="definition">{{Definition}}</div>{{/Definition}}
  {{#Picture}}<div class="picture">{{Picture}}</div>{{/Picture}}
  {{#Translation}}<div class="translation">{{Translation}}</div>{{/Translation}}
  {{#Notes}}<div class="notes">{{Notes}}</div>{{/Notes}}
  {{#Source}}<div class="source">{{Source}}</div>{{/Source}}
</div>`;

const CSS_2 = `.card { font-family: "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Yu Gothic", sans-serif;
  font-size: 20px; line-height: 1.6; text-align: center; color: #1d1d1f; background: #fbfbfa; margin: 0; padding: 20px 16px; }
.front, .back { max-width: 34em; margin: 0 auto; }
.sentence { font-size: 1.45em; line-height: 2; overflow-wrap: anywhere; }
.sentence b { color: #1f6feb; font-weight: 700; }
rt { font-size: 0.5em; line-height: 1.2; opacity: 0.7; -webkit-user-select: none; user-select: none; }
.tappable rt { visibility: hidden; pointer-events: none; }
.line:not(.touch) .tappable:hover rt, .tappable.show rt { visibility: visible; }
.headword { margin-bottom: 14px; }
.term { font-size: 1.9em; font-weight: 700; margin-right: 0.4em; }
.reading { font-size: 1.05em; opacity: 0.65; }
.audio { margin: 8px 0; }
.replay-button svg, .soundLink img { width: 40px; height: 40px; }
.definition { text-align: left; margin: 16px 0; padding: 12px 16px; border-radius: 10px; background: #f0f1f3; }
.defs { margin: 0; padding-left: 1.3em; }
.pos, .dict, .sense-notes, .source, .time { font-size: 0.7em; opacity: 0.6; }
.pos { border: 1px solid currentColor; border-radius: 4px; padding: 0 4px; }
.dict { margin-top: 6px; }
.guessed { font-size: 0.75em; color: #b25e00; margin-top: 4px; }
.picture img { max-width: 100%; max-height: 50vh; height: auto; border-radius: 10px; }
.translation, .notes { margin: 10px 0; font-size: 0.9em; }
.source { margin-top: 18px; overflow-wrap: anywhere; }
a { color: inherit; }
.card.nightMode, .nightMode .card, .card.night_mode, .night_mode .card { color: #e8e8ea; background: #1c1c1e; }
.nightMode .sentence b, .night_mode .sentence b { color: #7ab4ff; }
.nightMode .definition, .night_mode .definition { background: #2a2a2e; }
.nightMode .guessed, .night_mode .guessed { color: #ffb454; }
@media (max-width: 480px) { .card { font-size: 18px; padding: 12px 10px; } .sentence { font-size: 1.3em; } }
`;

// Shares FRONT_2, and SENTENCE with the design above.
const BACK_3 = `<div class="back" lang="ja">
  <div class="headword"><span class="term">{{Word}}</span><span class="reading">{{#Pitch}}{{Pitch}}{{/Pitch}}{{^Pitch}}{{Reading}}{{/Pitch}}</span></div>
  <div class="sentence">{{#Sentence}}${SENTENCE}{{/Sentence}}{{^Sentence}}{{furigana:SentenceFurigana}}{{/Sentence}}</div>
  <div class="audio">{{SentenceAudio}}{{WordAudio}}</div>
  {{#Definition}}<div class="definition">{{Definition}}</div>{{/Definition}}
  {{#Picture}}<div class="picture">{{Picture}}</div>{{/Picture}}
  {{#Translation}}<div class="translation">{{Translation}}</div>{{/Translation}}
  {{#Notes}}<div class="notes">{{Notes}}</div>{{/Notes}}
  {{#Source}}<div class="source">{{Source}}</div>{{/Source}}
</div>`;

const CSS_3 = `.card { font-family: "Hiragino Sans", "Hiragino Kaku Gothic ProN", "Noto Sans JP", "Yu Gothic", sans-serif;
  font-size: 20px; line-height: 1.6; text-align: center; color: #1d1d1f; background: #fbfbfa; margin: 0; padding: 20px 16px; }
.front, .back { max-width: 34em; margin: 0 auto; }
.sentence { font-size: 1.45em; line-height: 2; overflow-wrap: anywhere; }
.sentence b { color: #1f6feb; font-weight: 700; }
rt { font-size: 0.5em; line-height: 1.2; opacity: 0.7; -webkit-user-select: none; user-select: none; }
.tappable rt { visibility: hidden; pointer-events: none; }
.line:not(.touch) .tappable:hover rt, .tappable.show rt { visibility: visible; }
.headword { margin-bottom: 14px; }
.term { font-size: 1.9em; font-weight: 700; margin-right: 0.4em; }
.reading { font-size: 1.05em; opacity: 0.65; }
.pitch { display: inline-block; margin-right: 0.6em; white-space: nowrap; }
.beat { display: inline-block; line-height: 1.3; padding-top: 2px; border: 0 solid #1f6feb; }
.beat.high { border-top-width: 2px; padding-top: 0; }
.beat.fall { border-right-width: 2px; }
.fallno { font-size: 0.7em; margin-left: 0.35em; opacity: 0.8; }
.nightMode .beat, .night_mode .beat { border-color: #7ab4ff; }
.audio { margin: 8px 0; }
.replay-button svg, .soundLink img { width: 40px; height: 40px; }
.definition { text-align: left; margin: 16px 0; padding: 12px 16px; border-radius: 10px; background: #f0f1f3; }
.defs { margin: 0; padding-left: 1.3em; }
.pos, .dict, .sense-notes, .source, .time { font-size: 0.7em; opacity: 0.6; }
.pos { border: 1px solid currentColor; border-radius: 4px; padding: 0 4px; }
.dict { margin-top: 6px; }
.guessed { font-size: 0.75em; color: #b25e00; margin-top: 4px; }
.picture img { max-width: 100%; max-height: 50vh; height: auto; border-radius: 10px; }
.translation, .notes { margin: 10px 0; font-size: 0.9em; }
.source { margin-top: 18px; overflow-wrap: anywhere; }
a { color: inherit; }
.card.nightMode, .nightMode .card, .card.night_mode, .night_mode .card { color: #e8e8ea; background: #1c1c1e; }
.nightMode .sentence b, .night_mode .sentence b { color: #7ab4ff; }
.nightMode .definition, .night_mode .definition { background: #2a2a2e; }
.nightMode .guessed, .night_mode .guessed { color: #ffb454; }
@media (max-width: 480px) { .card { font-size: 18px; padding: 12px 10px; } .sentence { font-size: 1.3em; } }
`;

export const PREVIOUS_DESIGNS = [{ front: FRONT_2, back: BACK_3, css: CSS_3 }, { front: FRONT_2, back: BACK_2, css: CSS_2 }, { front: FRONT_1, back: BACK_1, css: CSS_1 }];
