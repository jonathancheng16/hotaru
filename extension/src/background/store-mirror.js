/**
 * What the word colors need, kept in memory: one read of four stores when the worker starts, then every
 * committed write is applied here too. Words that nothing is stored about need no storage at all.
 */
const MIRRORED = new Set(['words', 'senses', 'lookups', 'cardSenses']);
export function mirror(adapter) {
  let data = null, loading = null, version = 0;
  const slim = { words: ({ senseList, ...w }) => ({ ...w, senseList: senseList?.map(({ id }) => ({ id })) }), senses: ({ wordKey, senseId, status, guessed, setBy }) => ({ wordKey, senseId, status, guessed, setBy }),
    lookups: ({ wordKey, total }) => ({ wordKey, total }), cardSenses: ({ cardId, senseId, wordKey, link }) => ({ cardId, senseId, wordKey, link }) };
  const group = (map, key) => { let g = map.get(key); if (!g) map.set(key, g = new Map()); return g; };
  // A word saved without a reading (ja:辛い:) answers for every reading of it, so all kept states may be out of date.
  const forget = (store, key) => { if (store === 'words' && key.endsWith(':')) data.states.clear(); else data.states.delete(key); };
  function put(store, v) {
    if (store === 'words' || store === 'lookups') { data[store].set(v.wordKey, slim[store](v)); forget(store, v.wordKey); return; }
    const id = store === 'senses' ? v.senseId : `${v.cardId}|${v.senseId}`;
    if (store === 'cardSenses') { const old = data.owner.get(id); if (old && old !== v.wordKey) { data.cardSenses.get(old)?.delete(id); data.states.delete(old); } data.owner.set(id, v.wordKey); }
    group(data[store], v.wordKey).set(id, slim[store](v)); data.states.delete(v.wordKey);
  }
  function drop(store, k) {
    if (store === 'words' || store === 'lookups') { data[store].delete(k); forget(store, k); return; }
    if (store === 'senses') { data.senses.get(k[0])?.delete(k[1]); data.states.delete(k[0]); return; }
    const id = k.join('|'), w = data.owner.get(id); data.cardSenses.get(w)?.delete(id); data.owner.delete(id); data.states.delete(w);
  }
  function load() {
    return loading ??= (async () => {
      for (;;) {
        const at = version;
        const rows = await adapter.tx([...MIRRORED], 'readonly', async (t) => Promise.all([...MIRRORED].map((s) => t.getAll(s))));
        if (at !== version) continue; // something was written meanwhile
        data = { words: new Map(), senses: new Map(), lookups: new Map(), cardSenses: new Map(), owner: new Map(), states: new Map() };
        [...MIRRORED].forEach((s, i) => { for (const r of rows[i]) put(s, r); });
        return data;
      }
    })().catch((e) => { loading = null; throw e; });
  }
  return {
    ...adapter,
    load,
    loaded: () => data !== null,
    async tx(stores, mode, fn) {
      if (mode !== 'readwrite') return adapter.tx(stores, mode, fn);
      const ops = [];
      const result = await adapter.tx(stores, mode, (t) => fn({ ...t,
        put: (s, v) => { if (MIRRORED.has(s)) ops.push(['put', s, structuredClone(slim[s](v))]); return t.put(s, v); },
        delete: (s, k) => { if (MIRRORED.has(s)) ops.push(['drop', s, k]); return t.delete(s, k); },
        clear: (s) => { if (MIRRORED.has(s)) ops.push(['clear', s]); return t.clear(s); } }));
      version++;
      if (data) for (const [what, s, v] of ops) { if (what === 'put') put(s, v); else if (what === 'drop') drop(s, v); else { data[s].clear(); data.states.clear(); if (s === 'cardSenses') data.owner.clear(); } }
      return result;
    },
  };
}
