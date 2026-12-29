/** "Add a frequency list": reads a Yomitan frequency .zip in this page, stores it, then tells the service worker. */
import { h } from './shared/dom.js';
import { icon } from './shared/icons.js';
import { rpc } from './shared/rpc.js';
import { openZip, readInfo } from '../core/import-yomitan.js';
import { importFrequency, frequencyListId } from '../core/import-frequency.js';
import { saveImported } from '../background/imported-store.js';

/** @param {{line:{el:Element, say:(text:string, tone?:string)=>void}, onAdded:(settings:object)=>void}} options */
export function addFrequency({ line, onAdded }) {
  const fill = h('i');
  const bar = h('div.progress', { role: 'progressbar', 'aria-label': 'Adding the frequency list', 'aria-valuemin': 0, 'aria-valuemax': 100, hidden: true }, fill);
  const input = h('input', { type: 'file', accept: '.zip', hidden: true, 'data-add': 'frequency', onchange: () => { const file = input.files[0]; input.value = ''; if (file) run(file); } });
  const press = h('button.btn', { type: 'button', onclick: () => input.click() }, icon('plus'), 'Add a frequency list');

  const show = ({ step, part }) => {
    const percent = Math.round((step === 'read' ? part * 0.7 : 0.7 + part * 0.3) * 100);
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
      const id = frequencyListId(title);
      const { manifest, replaced } = await saveImported(id, (put) => importFrequency(file, { put, onProgress: show }));
      onAdded(await rpc('freq.added', { id }));
      line.say(`${title} was ${replaced ? 'updated' : 'added'}: ${manifest.lists[0].words.toLocaleString('en')} words. Its ranks now show in the popup.${manifest.skipped ? ` ${manifest.skipped.toLocaleString('en')} rows had no rank and were left out.` : ''}`, 'good');
    } catch (e) {
      line.say(`Nothing was added. ${e.message}`, 'bad');
    } finally {
      removeEventListener('beforeunload', leaving);
      press.disabled = false;
      bar.hidden = true;
    }
  }

  return h('div', null,
    h('h2', null, 'Add your own list'),
    h('p.help', null, 'Choose a frequency list made for Yomitan, such as JPDB or BCCWJ. Pick the .zip file itself, just as you downloaded it: don’t unzip it first, because a folder can’t be added. Its ranks show in the popup, and it can pick which new words get underlined.'),
    h('div.bar', null, press, input), bar, line.el);
}
