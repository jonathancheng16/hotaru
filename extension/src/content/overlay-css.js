import { tokens } from '../ui/shared/tokens.js';
import { NEW_COLORS } from '../ui/shared/settings.js';

export const overlayCss = `
${tokens('.root')}
.root{position:absolute;inset:0;pointer-events:none;font:400 14px/1.45 var(--ui);color:var(--text);-webkit-font-smoothing:antialiased;letter-spacing:normal;text-align:left;text-transform:none}
.root *{box-sizing:border-box}
button,select{font:inherit;color:inherit;background:none;border:0;margin:0;padding:0;cursor:pointer}
:focus{outline:none} :focus-visible{outline:2px solid var(--accent);outline-offset:1px}
.icon{display:block;fill:none;stroke:currentColor;stroke-width:1.5;stroke-linecap:round;stroke-linejoin:round;flex:none}

.lines{position:absolute;left:4%;right:4%;display:flex;justify-content:center}
.lines[hidden]{display:none}
.line{pointer-events:auto;max-width:100%;padding:.18em .55em .2em;border-radius:.3em;background:rgba(22,18,28,var(--plate,.62));
  font-family:var(--ja);font-weight:600;font-size:var(--fs,28px);line-height:1.5;letter-spacing:.025em;color:#fff;text-align:center;text-wrap:balance;
  text-shadow:0 1px 2px rgba(0,0,0,.75),0 0 6px rgba(0,0,0,.45);cursor:default;user-select:none;overflow-wrap:anywhere;line-break:strict}
.line.always{line-height:1.9}
.tok{position:relative;border-radius:.16em}
.colored .tok:is(.new,.tracking,.covered){text-decoration-line:underline;text-decoration-thickness:.075em;text-underline-offset:.2em;text-decoration-skip-ink:none}
${Object.entries(NEW_COLORS).map(([name, c]) => `.colored.new-${name} .tok.new{text-decoration-color:${c.video}}`).join('\n')}
.colored .tok.tracking{text-decoration-color:#eec374}
.colored .tok.covered{text-decoration-color:#83d1ab;text-decoration-style:dotted}
.tok.word:hover,.tok.hit{background:rgba(239,171,195,.34)}
rt{font-size:.46em;font-weight:500;letter-spacing:0;line-height:1.1;user-select:none}
/* reading on hover: floats above the word, so the line never moves */
.over{position:absolute;left:50%;bottom:calc(100% - .12em);transform:translateX(-50%);display:none;padding:.05em .5em;border-radius:.4em;
  background:rgba(22,18,28,.88);font-size:.5em;font-weight:500;line-height:1.5;white-space:nowrap;text-shadow:none;pointer-events:none}
.tok.word:hover .over{display:block}

.bar{position:absolute;top:12px;right:12px;display:flex;gap:6px;align-items:flex-start;opacity:0}
.awake .bar,.bar.open,.bar:focus-within{opacity:1}
.awake .bar .chip,.bar.open .chip,.bar .menu{pointer-events:auto}
.chip{display:flex;align-items:center;gap:7px;height:32px;padding:0 11px;border-radius:9px;background:rgba(28,24,34,.86);border:1px solid rgba(238,230,247,.16);color:#eee8f2;font-size:13px}
.chip:hover{border-color:var(--accent-line);color:#fff}
.menu{position:absolute;top:38px;right:0;width:264px;padding:12px;border-radius:12px;background:var(--bg);border:1px solid var(--line-strong);box-shadow:var(--shadow);display:grid;gap:11px}
.count{font-size:12px;line-height:1.5;color:var(--muted);font-variant-numeric:tabular-nums}
.count[hidden]{display:none}
.count .main{font-size:13px} .count b{font-weight:600;color:var(--text)}
.rest{display:grid;justify-items:start;gap:4px;margin-top:7px}
.rest[hidden],.rest [hidden]{display:none}
.rest .mark{padding:5px 10px;border-radius:7px;background:var(--surface);border:1px solid var(--line-strong);color:var(--text);font-size:13px;text-align:left}
.rest .mark:hover{border-color:var(--accent-line)}
.rest .undo{padding:0 3px;color:var(--accent);font-weight:600}
.rest .problem{color:var(--danger)}
.menu label,.menu .field{display:grid;gap:4px;font-size:12px;color:var(--muted)}
.menu select{height:32px;padding:0 8px;border-radius:7px;background:var(--surface);border:1px solid var(--line-strong);color:var(--text);font-size:13px;width:100%}
.seg{display:flex;padding:2px;border-radius:8px;background:var(--sunken)}
.seg button{flex:1;height:27px;border-radius:6px;font-size:13px;color:var(--muted);text-align:center}
.seg button[aria-pressed=true]{background:var(--raised);color:var(--text)}
.step{display:flex;align-items:center;gap:4px;color:var(--text);font-size:13px}
.step output{flex:1;text-align:center;font-variant-numeric:tabular-nums}
.step button{width:34px;height:28px;border-radius:7px;background:var(--surface);border:1px solid var(--line);text-align:center}
.keys{display:grid;grid-template-columns:auto 1fr;gap:3px 10px;font-size:12px;color:var(--muted)}
kbd{font:600 11px/18px var(--ui);min-width:18px;padding:0 5px;border-radius:5px;background:var(--raised);color:var(--text);text-align:center}

.notice{position:absolute;top:12px;left:12px;display:flex;align-items:center;gap:9px;max-width:min(360px,60%);padding:8px 6px 8px 12px;border-radius:10px;pointer-events:auto;
  background:rgba(28,24,34,.90);border:1px solid rgba(238,230,247,.18);color:#eee8f2;font-size:13px}
.notice .icon{color:var(--accent)}
.notice button{display:grid;place-items:center;width:26px;height:26px;border-radius:6px;color:var(--muted)}
.notice button:hover{background:var(--accent-soft);color:var(--text)}
.notice button .icon{color:inherit}
`;
