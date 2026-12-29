/** "Add a dictionary": reads a Yomitan .zip in this page, stores it, then tells the service worker. */
import { h } from './shared/dom.js';
import { icon } from './shared/icons.js';
import { rpc } from './shared/rpc.js';
import { importYomitan, openZip, readInfo, dictionaryId } from '../core/import-yomitan.js';
import { saveImported } from '../background/imported-store.js';

/** @param {{line:{el:Element, say:(text:string, tone?:string)=>void}, onAdded:(list:object[])=>void}} options */
export function addDictionary({ line, onAdded }) {
  const fill = h('i');
  const bar = h('div.progress', { role: 'progressbar', 'aria-label': 'Adding the dictionary', 'aria-valuemin': 0, 'aria-valuemax': 100, hidden: true }, fill);
  const input = h('input', { type: 'file', accept: '.zip', hidden: true, onchange: () => { const file = input.files[0]; input.value = ''; if (file) run(file); } });
  const press = h('button.btn', { type: 'button', onclick: () => input.click() }, icon('plus'), 'Add a dictionary');

  const show = ({ step, part }) => {
    const percent = Math.round((step === 'read' ? part * 0.6 : 0.6 + part * 0.4) * 100);
    fill.style.width = `${percent}%`;
    bar.setAttribute('aria-valuenow', percent);
  };
  const leaving = (e) => e.preventDefault(); // Chrome asks before the page is closed
  async function run(file) {
    press.disabled = true;
    bar.hidden = false;
    show({ step: 'read', part: 0 });
    addEventListener('beforeunload', leaving);
    try {
      const { title } = await readInfo(await openZip(file));
      line.say(`Adding ${title}. Keep this page open.`);
      const builtIn = (await rpc('dict.list')).filter((d) => !d.imported).map((d) => d.title);
      const id = dictionaryId(title);
      const { manifest, replaced } = await saveImported(id, (put) => importYomitan(file, { put, builtIn, onProgress: show }));
      onAdded(await rpc('dict.added', { id }));
      line.say(`${title} was ${replaced ? 'updated' : 'added'}: ${manifest.entries.toLocaleString('en')} words.${manifest.skipped ? ` ${manifest.skipped.toLocaleString('en')} entries had no text and were left out.` : ''}`, 'good');
    } catch (e) {
      line.say(`Nothing was added. ${e.message}`, 'bad');
    } finally {
      removeEventListener('beforeunload', leaving);
      press.disabled = false;
      bar.hidden = true;
    }
  }

  return h('div', null,
    h('h2', null, 'Add your own'),
    h('p.help', null, 'Choose a Japanese dictionary made for Yomitan. Pick the .zip file itself, just as you downloaded it: don’t unzip it first, because a folder can’t be added. It shows up in the popup and can go on cards. Your progress, the word colors and the percentages stay the same.'),
    h('div.bar', null, press, input), bar, line.el);
}
