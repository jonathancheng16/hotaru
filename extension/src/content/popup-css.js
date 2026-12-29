import { tokens } from '../ui/shared/tokens.js';

/** Styles of the popup and the short notices. Lives in our shadow root only. */
export const popupCss = `
${tokens('.root')}
.root{position:fixed;inset:0;pointer-events:none;font:400 var(--size,16px)/1.5 var(--ui);color:var(--text);
  -webkit-font-smoothing:antialiased;text-align:left;direction:ltr;letter-spacing:normal;word-spacing:normal;
  text-transform:none;writing-mode:horizontal-tb;user-select:text;cursor:default}
.root *{box-sizing:border-box}
button{font:inherit;color:inherit;background:none;border:0;padding:0;margin:0;text-align:inherit;cursor:pointer;letter-spacing:inherit}
:focus{outline:none}
:focus-visible{outline:2px solid var(--accent);outline-offset:-2px}
.icon{display:block;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;flex:none}
[lang=ja]{font-family:var(--ja)}

.pop{position:fixed;display:flex;flex-direction:column;pointer-events:auto;overflow:hidden;background:var(--bg);
  border:1px solid var(--line-strong);border-radius:13px;box-shadow:var(--shadow)}

/* header */
.head{flex:none;padding:10px 14px 0 16px}
.top{display:flex;align-items:flex-start;gap:12px}
.word{flex:1;min-width:0}
.reading{display:flex;align-items:baseline;gap:8px;min-height:1.5em;font:500 .9375em/1.5 var(--ja);color:var(--muted);letter-spacing:.04em}
.beats{display:inline-flex;padding-top:2px}
.beat{position:relative;padding:1px 0}
.beat.high::before{content:"";position:absolute;left:0;right:0;top:0;border-top:1.5px solid var(--accent)}
.beat.fall::after{content:"";position:absolute;right:0;top:0;height:.5em;border-right:1.5px solid var(--accent)}
/* hear the word */
.play{align-self:center;flex:none;display:grid;place-items:center;width:24px;height:22px;border-radius:6px;color:var(--muted)}
.play .icon{pointer-events:none}
.play:hover{background:var(--accent-soft);color:var(--accent-strong)}
.play.busy{opacity:.5}
.play.none{opacity:.35;background:none;color:var(--muted);cursor:default}
.fallno{font:600 .75em/1 var(--ui);color:var(--faint);font-variant-numeric:tabular-nums}
.term{font:600 2em/1.2 var(--serif);letter-spacing:.02em;margin:0;color:var(--text);overflow-wrap:anywhere}
.term.long{font-size:1.5em}
.side{flex:none;display:flex;flex-direction:column;align-items:flex-end;gap:6px;padding-top:1px}
.status{display:flex;align-items:center;gap:6px;font-size:.8125em;line-height:1.5;color:var(--muted);white-space:nowrap}
.status b{font-weight:600;color:var(--text);font-variant-numeric:tabular-nums}
.dot{width:8px;height:8px;border-radius:50%;background:var(--tone,var(--faint))}
.dot.ring{background:none;box-shadow:inset 0 0 0 2px var(--tone)}
.count{min-width:10.2em;height:1.75em;padding:0 .8em;border-radius:99px;background:var(--raised);color:var(--muted);
  font:500 .75em/1.75 var(--ui);text-align:center;white-space:nowrap;font-variant-numeric:tabular-nums}
.meta{display:flex;flex-wrap:wrap;align-items:center;gap:4px 10px;margin-top:3px;font-size:.8125em;color:var(--muted)}
.meta:empty{display:none}
.meta .from{color:var(--text)}
.ranks{display:flex;flex-wrap:wrap;gap:0 11px;margin-top:4px;font-size:.75em;line-height:1.6;color:var(--muted)}
.rank{white-space:nowrap}
.rank b{margin-left:4px;font-weight:600;color:var(--text);font-variant-numeric:tabular-nums}
.alts{display:flex;flex-wrap:wrap;gap:4px;min-width:0}
.alt{padding:1px 8px;border-radius:6px;border:1px solid var(--line);color:var(--muted);line-height:1.5}
.alt:hover{border-color:var(--accent-line);color:var(--text)}
.alt[aria-pressed=true]{background:var(--accent-soft);border-color:transparent;color:var(--accent-strong)}
.alt small{font-size:.85em;margin-left:5px;opacity:.8}

/* one segment for each definition that counts, in dictionary order */
.strip{display:flex;gap:2px;height:4px;margin:9px 0 0}
.seg{flex:1;min-width:1px;border-radius:1.5px;background:var(--raised)}
.seg.in_flashcards{background:var(--cards)}
.seg.known{background:var(--known)}
.seg.dismissed{background:var(--known);opacity:.35}
.seg.guessed{background:none;box-shadow:inset 0 0 0 1px var(--cards)}

/* definitions */
.also{display:flex;align-items:baseline;gap:7px}
.jump{color:var(--text);text-decoration:underline;text-decoration-color:var(--line-strong);text-underline-offset:.25em}
.jump:hover{color:var(--accent-strong)}
.other{display:flex;align-items:baseline;gap:9px;padding:13px 8px 6px}
.oterm{font:600 1.375em/1.3 var(--serif);letter-spacing:.02em}
.oread{color:var(--muted);font-size:.875em}
.other .status{margin-left:auto}
.list{flex:1 1 auto;min-height:0;overflow-y:auto;overscroll-behavior:contain;padding:8px 8px 8px;scrollbar-width:thin;
  scrollbar-color:var(--line-strong) transparent}
.dict{padding:4px 0 2px;background:var(--surface);border:1px solid var(--line);border-radius:9px}
.dict+.dict{margin-top:7px}
.dictname{display:flex;gap:8px;align-items:baseline;padding:3px 12px 2px;font-size:.75em;font-weight:500;color:var(--faint)}
.dictname .extra{margin-left:auto;font-weight:400}
.pos{padding:3px 12px 1px;font-size:.75em;line-height:1.4;color:var(--faint)}
.row{position:relative;display:flex;align-items:stretch;margin:0 4px;border-radius:7px}
.def{flex:1;min-width:0;display:flex;gap:8px;padding:3.5px 8px 3.5px 6px;border-radius:7px;line-height:1.4}
.num{flex:none;width:1.75em;height:1.5em;margin-top:.05em;border-radius:5px;font:500 .75em/1.5em var(--ui);line-height:1.9em;height:1.9em;text-align:center;
  color:var(--faint);font-variant-numeric:tabular-nums}
.keyed .num{background:var(--raised);color:var(--muted)}
.body{flex:1;min-width:0;overflow-wrap:anywhere;white-space:pre-line}
.note{display:block;font-size:.8125em;line-height:1.45;color:var(--muted)}
.eg{display:block;margin-top:2px;font-size:.875em;line-height:1.5;color:var(--muted)}
.eg i{display:block;font-style:normal;font-size:.9em;color:var(--faint)}
.tag:empty{display:block;width:44px}
.tag{flex:none;align-self:flex-start;display:flex;align-items:center;gap:4px;margin-top:.15em;font-size:.75em;line-height:1.6;color:var(--tone,var(--faint));white-space:nowrap}
.tag .icon{width:13px;height:13px}
.row:hover,.row.active{background:var(--accent-soft)}
.row:hover .keyed .num,.row.active .keyed .num,.row:hover .num,.row.active .num{background:var(--accent);color:var(--accent-ink)}
.row.active{box-shadow:inset 0 0 0 1px var(--accent-line)}
.def:active{background:var(--accent-soft)}
.row.done .body,.row.done .note{color:var(--faint)}
.row.dismissed .body{text-decoration:line-through;text-decoration-color:var(--faint);text-decoration-thickness:1px}
.row.done:hover .body{color:var(--text)}
.row.selected{background:var(--accent-soft);box-shadow:inset 0 0 0 1.5px var(--accent)}
.row.selected .num{background:var(--accent);color:var(--accent-ink)}
.row.busy .num{background:var(--accent-soft);color:var(--accent-strong)}
/* small buttons float over the end of the first line, so rows never change size */
.tools{position:absolute;right:4px;top:3px;display:none;gap:1px;padding:1px;border-radius:7px;background:var(--raised);border:1px solid var(--line)}
.row:hover .tools,.row.active .tools{display:flex}
.row:hover .tag,.row.active .tag{visibility:hidden}
/* the definition selected on opening still says Known or In flashcards; its buttons come with the pointer or the arrows */
.row.preset.done:not(:hover) .tag{visibility:visible}
.row.preset.done:not(:hover) .tools{display:none}
.row.busy .tag,.row.told .tag{visibility:visible}
.row.told .tools{display:none}
.row.busy .tools{display:none!important}
.tool{display:grid;place-items:center;width:26px;height:24px;border-radius:5px;color:var(--muted)}
.tool:hover{background:var(--accent-soft);color:var(--accent-strong)}
.tool.wide{display:flex;width:auto;gap:4px;padding:0 8px;font-size:.75em;font-weight:500}
/* add this definition to the card: always in view, the other buttons move aside for it */
.plus{flex:none;align-self:flex-start;display:grid;place-items:center;width:26px;height:24px;margin:2px 3px 0 0;border-radius:6px;color:var(--muted);border:1px solid var(--line)}
/* its icon is redrawn while a card is being saved; a press must not be lost with it */
.plus .icon,.tool .icon{pointer-events:none}
.plus:hover{background:var(--accent);color:var(--accent-ink);border-color:transparent}
.plus.wait{background:var(--accent);color:var(--accent-ink);border-color:transparent}
.plus.busy{opacity:.5}
.plus.on{color:var(--cards);border-color:transparent;background:none}
.row.hasplus .tools{right:34px}
.empty{padding:14px 12px;color:var(--muted);font-size:.875em}

/* footer: always the same height, so messages never move the definitions */
.foot{flex:none;display:flex;align-items:center;gap:2px;min-height:39px;padding:4px 8px 5px;border-top:1px solid var(--line);font-size:.8125em}
.act{height:28px;padding:0 9px;border-radius:7px;color:var(--muted);white-space:nowrap}
.act:hover{background:var(--accent-soft);color:var(--accent-strong)}
.act[disabled]{opacity:.45;pointer-events:none}
.act.main{background:var(--accent);color:var(--accent-ink);font-weight:600;padding:0 13px}
.act.main:hover{background:var(--accent-strong)}
.act.icononly{display:grid;place-items:center;width:30px;padding:0}
.act[aria-pressed=true]{color:var(--accent-strong);background:var(--accent-soft)}
.gap{flex:1}
.say{flex:1;min-width:0;padding:0 6px;color:var(--text);line-height:1.35}
.say.bad{color:var(--danger)}
.say.good{color:var(--cards)}

/* notices after the popup has closed */
.toasts{position:fixed;right:18px;bottom:18px;display:flex;flex-direction:column;align-items:flex-end;gap:8px}
.toast{pointer-events:auto;display:flex;align-items:center;gap:10px;max-width:min(420px,80vw);padding:9px 10px 9px 13px;background:var(--bg);
  border:1px solid var(--line-strong);border-radius:11px;box-shadow:var(--shadow);font-size:.875em;line-height:1.4}
.toast .icon{color:var(--tone,var(--muted))}
.toast strong{font:600 1.15em/1.3 var(--serif)}
.toast .txt{min-width:0}
.toast .sub{display:block;color:var(--muted);font-size:.9em;overflow-wrap:anywhere}

.new{--tone:var(--new)} .tracking{--tone:var(--tracking)} .covered,.in_flashcards{--tone:var(--cards)}
.known{--tone:var(--known)} .dismissed,.ignored{--tone:var(--faint)} .failed,.bad{--tone:var(--danger)} .good{--tone:var(--cards)} .queued,.guessed{--tone:var(--tracking)}
`;
