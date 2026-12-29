// A small stand-in for AnkiConnect, on a random port. It never talks to the real Anki.
import { createServer } from 'node:http';

export async function startMockAnki() {
  let nextId = 1700000000000;
  const mock = {
    decks: ['Default'], models: new Map(), notes: new Map(), cards: new Map(), media: new Map(),
    calls: [], faults: [], offline: false, denied: false, permissionAsked: 0,
    /** fault: 'drop-after' applies the action then drops the reply; 'drop-before'; 'error' */
    fail(action, type, times = 1) { this.faults.push({ action, type, times }); },
    setInterval(noteId, days) { for (const c of this.notes.get(noteId).cards) this.cards.get(c).interval = days; },
    deleteNote(noteId) { for (const c of this.notes.get(noteId).cards) this.cards.delete(c); this.notes.delete(noteId); },
    count(action) { return this.calls.filter((c) => c === action).length; },
  };

  const actions = {
    version: () => 6,
    deckNames: () => mock.decks,
    createDeck: ({ deck }) => { if (!mock.decks.includes(deck)) mock.decks.push(deck); return 1; },
    modelNames: () => [...mock.models.keys()],
    modelFieldNames: ({ modelName }) => {
      const m = mock.models.get(modelName);
      if (!m) throw new Error(`model was not found: ${modelName}`);
      return m.inOrderFields;
    },
    createModel: (p) => {
      if (mock.models.has(p.modelName)) throw new Error('Model name already exists');
      mock.models.set(p.modelName, structuredClone(p));
      return { id: nextId++ };
    },
    modelFieldAdd: ({ modelName, fieldName }) => { mock.models.get(modelName).inOrderFields.push(fieldName); return null; },
    modelTemplates: ({ modelName }) => Object.fromEntries(mock.models.get(modelName).cardTemplates
      .map(({ Name, Front, Back }) => [Name, { Front, Back }])),
    modelStyling: ({ modelName }) => ({ css: mock.models.get(modelName).css }),
    updateModelTemplates: ({ model }) => {
      const m = mock.models.get(model.name);
      if (!m) throw new Error(`model was not found: ${model.name}`);
      for (const side of Object.values(model.templates).flatMap((t) => [t.Front, t.Back])) {
        for (const [, name] of side.matchAll(/\{\{[#^/]?(?:[\w-]+:)*([^{}:]+)\}\}/g)) {
          if (name !== 'FrontSide' && !m.inOrderFields.includes(name)) throw new Error(`no field called ${name}`);
        }
      }
      for (const t of m.cardTemplates) Object.assign(t, model.templates[t.Name]);
      return null;
    },
    updateModelStyling: ({ model }) => {
      if (!mock.models.has(model.name)) throw new Error(`model was not found: ${model.name}`);
      mock.models.get(model.name).css = model.css;
      return null;
    },
    storeMediaFile: ({ filename, data }) => { mock.media.set(filename, data); return filename; },
    retrieveMediaFile: ({ filename }) => mock.media.get(filename) ?? false,
    addNote: ({ note }) => {
      const model = mock.models.get(note.modelName);
      if (!model) throw new Error(`model was not found: ${note.modelName}`);
      if (!mock.decks.includes(note.deckName)) throw new Error(`deck was not found: ${note.deckName}`);
      const fields = Object.fromEntries(model.inOrderFields.map((f) => [f, note.fields[f] ?? '']));
      const first = model.inOrderFields[0];
      if (!fields[first]) throw new Error('cannot create note because it is empty');
      if (!note.options?.allowDuplicate && [...mock.notes.values()].some((n) => n.fields[first] === fields[first])) {
        throw new Error('cannot create note because it is a duplicate');
      }
      const id = nextId++;
      const card = nextId++;
      mock.cards.set(card, { interval: 0, noteId: id });
      mock.notes.set(id, { modelName: note.modelName, deckName: note.deckName, fields, tags: [...note.tags], cards: [card] });
      return id;
    },
    findNotes: ({ query }) => {
      const names = [...query.matchAll(/"note:([^"]+)"/g)].map((m) => m[1]);
      if (names.length) {
        const days = Number(/prop:ivl>=(\d+)/.exec(query)?.[1] ?? -Infinity);
        return [...mock.notes].filter(([, n]) => names.includes(n.modelName) && n.cards.some((c) => mock.cards.get(c).interval >= days)).map(([id]) => id);
      }
      const tag = /^tag:(\S+)$/.exec(query)?.[1];
      if (!tag) throw new Error(`mock cannot search: ${query}`);
      return [...mock.notes].filter(([, n]) => n.tags.includes(tag)).map(([id]) => id);
    },
    notesInfo: ({ notes }) => notes.map((id) => {
      const n = mock.notes.get(id);
      if (!n) return {};
      return { noteId: id, modelName: n.modelName, tags: n.tags, cards: n.cards,
        fields: Object.fromEntries(Object.entries(n.fields).map(([k, value], order) => [k, { value, order }])) };
    }),
    cardsInfo: ({ cards }) => cards.map((id) => ({ cardId: id, note: mock.cards.get(id).noteId, interval: mock.cards.get(id).interval })),
    updateNoteFields: ({ note }) => {
      const n = mock.notes.get(note.id);
      if (!n) throw new Error('note was not found');
      if (mock.openInBrowser) return null; // Anki's card browser keeps its own copy
      Object.assign(n.fields, note.fields);
      return null;
    },
    removeTags: ({ notes, tags }) => {
      for (const id of notes) { const n = mock.notes.get(id); n.tags = n.tags.filter((t) => !tags.split(' ').includes(t)); }
      return null;
    },
    requestPermission: () => { mock.permissionAsked++; mock.denied = false; return { permission: 'granted', version: 6 }; },
  };

  const server = createServer((req, res) => {
    let body = '';
    req.setEncoding('utf8');
    req.on('data', (d) => { body += d; });
    req.on('end', () => {
      if (mock.offline) return req.socket.destroy();
      const { action, params = {}, version } = JSON.parse(body);
      mock.calls.push(action);
      if (mock.denied && action !== 'requestPermission') { res.writeHead(403); return res.end(); }
      const fault = mock.faults.find((f) => f.action === action && f.times > 0);
      if (fault) fault.times--;
      if (fault?.type === 'drop-before') return req.socket.destroy();
      let reply;
      try {
        if (version !== 6) throw new Error('unsupported version');
        if (fault?.type === 'error') throw new Error('mock failure');
        if (!actions[action]) throw new Error(`unsupported action: ${action}`);
        reply = { result: actions[action](params), error: null };
      } catch (error) {
        reply = { result: null, error: error.message };
      }
      if (fault?.type === 'drop-after') return req.socket.destroy();
      res.writeHead(200, { 'content-type': 'application/json', connection: 'close' });
      res.end(JSON.stringify(reply));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  mock.url = `http://127.0.0.1:${server.address().port}`;
  mock.close = () => new Promise((r) => { server.closeAllConnections(); server.close(r); });
  return mock;
}
