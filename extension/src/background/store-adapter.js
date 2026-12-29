/**
 * The only code that touches storage. Two adapters with one shape:
 *   adapter.tx(storeNames, 'readonly'|'readwrite', async (t) => result)
 *   t.get(store,key) getMany(store,keys) getAll(store) getAllBy(store,index,value)
 *   t.put(store,value) delete(store,key) clear(store)
 * Inside tx, await only t.* calls: IndexedDB commits as soon as anything else is awaited.
 */

export const DB_NAME = 'miner'; // the extension's earlier name: another name here would start an empty database
export const SCHEMA = {
  words: { key: 'wordKey' },
  senses: { key: ['wordKey', 'senseId'], indexes: ['wordKey'] },
  cards: { key: 'id', indexes: ['wordKey'] },
  cardSenses: { key: ['cardId', 'senseId'], indexes: ['cardId', 'wordKey'] },
  lookups: { key: 'wordKey' },
  changes: { key: 'id' },
  queue: { key: 'cardId' },
  media: { key: 'cardId' },
};
export const STORES = Object.keys(SCHEMA);

export const keyOf = (store, value) => {
  const k = SCHEMA[store].key;
  return Array.isArray(k) ? k.map((p) => value[p]) : value[k];
};

const request = (req) => new Promise((resolve, reject) => {
  req.onsuccess = () => resolve(req.result);
  req.onerror = () => reject(req.error);
});

export function createIdbAdapter({ name = DB_NAME, indexedDB = globalThis.indexedDB } = {}) {
  let opening = null;
  const open = () => opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(name, 1);
    req.onupgradeneeded = () => {
      for (const [store, def] of Object.entries(SCHEMA)) {
        // A later version runs this again over the stores that are already there.
        const s = req.result.objectStoreNames.contains(store) ? req.transaction.objectStore(store)
          : req.result.createObjectStore(store, { keyPath: def.key });
        for (const index of def.indexes ?? []) if (!s.indexNames.contains(index)) s.createIndex(index, index);
      }
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => { db.close(); opening = null; };
      db.onclose = () => { opening = null; };
      resolve(db);
    };
    req.onerror = () => { opening = null; reject(req.error); };
  });

  return {
    async tx(stores, mode, fn) {
      const db = await open();
      const tx = db.transaction(stores, mode);
      const done = new Promise((resolve, reject) => {
        tx.oncomplete = () => resolve();
        tx.onabort = () => reject(tx.error ?? new Error('Storage transaction aborted.'));
      });
      const os = (s) => tx.objectStore(s);
      const t = {
        get: (s, k) => request(os(s).get(k)),
        getMany: (s, keys) => Promise.all(keys.map((k) => request(os(s).get(k)))),
        getAll: (s) => request(os(s).getAll()),
        getAllBy: (s, index, value) => request(os(s).index(index).getAll(value)),
        put: (s, v) => request(os(s).put(v)),
        delete: (s, k) => request(os(s).delete(k)),
        clear: (s) => request(os(s).clear()),
      };
      let result;
      try {
        result = await fn(t);
      } catch (error) {
        done.catch(() => {});
        try { tx.abort(); } catch { /* already finished */ }
        throw error;
      }
      await done;
      return result;
    },
    async close() {
      if (opening) (await opening).close();
      opening = null;
    },
  };
}

/** In-memory adapter for tests. It copies values, rolls back on error and, like IndexedDB,
 *  refuses work after the callback has waited on anything outside the transaction. */
export function createMemoryAdapter() {
  const data = Object.fromEntries(STORES.map((s) => [s, new Map()]));
  const indexes = Object.fromEntries(STORES.map((s) => [s,
    Object.fromEntries((SCHEMA[s].indexes ?? []).map((i) => [i, new Map()]))]));
  let chain = Promise.resolve();
  const id = (key) => JSON.stringify(key);

  function write(store, k, value) {
    const old = data[store].get(k);
    for (const [field, map] of Object.entries(indexes[store])) {
      if (old) map.get(old[field])?.delete(k);
      if (value) {
        if (!map.has(value[field])) map.set(value[field], new Set());
        map.get(value[field]).add(k);
      }
    }
    if (value) data[store].set(k, value);
    else data[store].delete(k);
    return old;
  }
  const sorted = (store, keys) => [...keys].sort().map((k) => structuredClone(data[store].get(k)));

  async function run(stores, mode, fn) {
    let active = true;
    const timer = setTimeout(() => { active = false; }, 0);
    const undo = [];
    const check = (s, writing) => {
      if (!active) throw new Error('TransactionInactiveError: awaited something outside the transaction');
      if (!stores.includes(s)) throw new Error(`NotFoundError: store ${s} is not in this transaction`);
      if (writing && mode !== 'readwrite') throw new Error('ReadOnlyError');
    };
    const set = (s, k, v) => undo.push([s, k, write(s, k, v)]);
    const t = {
      async get(s, k) { check(s); return structuredClone(data[s].get(id(k))); },
      async getMany(s, keys) { check(s); return keys.map((k) => structuredClone(data[s].get(id(k)))); },
      async getAll(s) { check(s); return sorted(s, data[s].keys()); },
      async getAllBy(s, index, value) { check(s); return sorted(s, indexes[s][index].get(value) ?? []); },
      async put(s, v) {
        check(s, true);
        const key = keyOf(s, v);
        if ([key].flat().some((p) => p === undefined || p === null)) throw new Error(`DataError: ${s} needs a key`);
        set(s, id(key), structuredClone(v));
      },
      async delete(s, k) { check(s, true); set(s, id(k), undefined); },
      async clear(s) { check(s, true); for (const k of [...data[s].keys()]) set(s, k, undefined); },
    };
    try {
      return await fn(t);
    } catch (error) {
      for (const [s, k, old] of undo.reverse()) write(s, k, old);
      throw error;
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    tx(stores, mode, fn) {
      const result = chain.then(() => run(stores, mode, fn));
      chain = result.catch(() => {});
      return result;
    },
    async close() {},
  };
}
