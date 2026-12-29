/**
 * Imported dictionaries and frequency lists, in their own IndexedDB database so that word progress is never touched.
 * The settings page writes, the service worker reads.
 *   dicts: { id, version, manifest, addedAt }      files: key `${id}/${version}/${path}` -> bytes
 * A dictionary counts only once its `dicts` record is there; files without one are leftovers.
 */
const NAME = 'miner-dictionaries'; // the extension's earlier name: another name here would lose the added dictionaries
const request = (req) => new Promise((resolve, reject) => { req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error); });
const filesOf = (id, version) => { const p = version ? `${id}/${version}/` : `${id}/`; return IDBKeyRange.bound(p, `${p}\uffff`); };

let opening = null;
const open = () => opening ??= new Promise((resolve, reject) => {
  const req = indexedDB.open(NAME, 1);
  req.onupgradeneeded = () => { req.result.createObjectStore('dicts', { keyPath: 'id' }); req.result.createObjectStore('files'); };
  req.onsuccess = () => {
    const db = req.result;
    db.onversionchange = () => { db.close(); opening = null; };
    db.onclose = () => { opening = null; };
    resolve(db);
  };
  req.onerror = () => { opening = null; reject(req.error); };
});
async function tx(mode, run) {
  const t = (await open()).transaction(['dicts', 'files'], mode);
  const done = new Promise((resolve, reject) => { t.oncomplete = resolve; t.onabort = () => reject(t.error ?? new Error('Not saved.')); });
  done.catch(() => {});
  const result = await run(t.objectStore('dicts'), t.objectStore('files'));
  await done;
  return result;
}

/** Frequency lists added in Settings live here too, with manifest.kind 'frequency'. */
const isList = (manifest) => manifest?.kind === 'frequency';
async function listAll() {
  const all = await tx('readonly', (dicts) => request(dicts.getAll()));
  return all.sort((a, b) => a.addedAt - b.addedAt);
}

/** Added dictionaries. @returns {Promise<{id:string, title:string}[]>} oldest first */
export async function listImported() {
  return (await listAll()).filter((d) => !isList(d.manifest)).map(({ id, manifest }) => ({ id, title: manifest.title }));
}

/** Added frequency lists, with their manifests. @returns {Promise<{id:string, title:string, manifest:object}[]>} oldest first */
export async function listImportedFrequency() {
  return (await listAll()).filter((d) => isList(d.manifest)).map(({ id, manifest }) => ({ id, title: manifest.title, manifest }));
}

/** Contents of `<id>/<path>`, as the dictionary service asks for it. */
export async function readImported(path) {
  const cut = path.indexOf('/');
  const id = path.slice(0, cut), rest = path.slice(cut + 1);
  const found = await tx('readonly', async (dicts, files) => {
    const dict = await request(dicts.get(id));
    if (!dict) return null;
    return rest === 'manifest.json' ? JSON.stringify(dict.manifest) : request(files.get(`${id}/${dict.version}/${rest}`));
  });
  if (!found) throw new Error(`Dictionary file missing: ${path}`);
  return found;
}

/** Waits for an import that is running, so that a newer copy being saved can't come back after this. */
export const removeImported = (id) => navigator.locks.request('hotaru-import-dictionary', () => tx('readwrite', (dicts, files) => { dicts.delete(id); files.delete(filesOf(id)); }));

/** Drops files of imports that never finished. */
const tidy = () => tx('readwrite', async (dicts, files) => {
  const whole = new Set((await request(dicts.getAll())).map((d) => `${d.id}/${d.version}`));
  for (const key of await request(files.getAllKeys())) if (!whole.has(key.split('/', 2).join('/'))) files.delete(key);
});

/**
 * Runs one import at a time. `make(put)` writes the files and returns the manifest. Files wait under a
 * new version, and the older copy of the dictionary is replaced in the same step that makes them count.
 */
export function saveImported(id, make) {
  return navigator.locks.request('hotaru-import-dictionary', async () => {
    await tidy();
    const version = `${Date.now()}`;
    try {
      const manifest = await make((path, bytes) => tx('readwrite', (_, files) => { files.put(bytes, `${id}/${version}/${path}`); }));
      const replaced = await tx('readwrite', async (dicts, files) => {
        const old = await request(dicts.get(id));
        if (old) files.delete(filesOf(id, old.version));
        dicts.put({ id, version, manifest, addedAt: old?.addedAt ?? Date.now() });
        return Boolean(old);
      });
      return { manifest, replaced };
    } catch (error) {
      await tidy().catch(() => {});
      throw error?.name === 'QuotaExceededError' ? new Error('There is not enough free space on this computer.') : error;
    }
  });
}
