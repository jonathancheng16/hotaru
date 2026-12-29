/**
 * A small, forgiving XML reader for subtitle files. No DOM, so it runs in Node
 * and in a service worker, and nothing from the file is ever executed.
 *
 * Node: { name, attrs, children:(Node|string)[] }   names keep their prefix
 */
const NAMED = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', lrm: '', rlm: '' };

export function decodeEntities(text) {
  return text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (whole, body) => {
    if (body[0] !== '#') return NAMED[body.toLowerCase()] ?? whole;
    const code = /^#x/i.test(body) ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
  });
}

export function parseXml(source) {
  const root = { name: '#root', attrs: {}, children: [] };
  const stack = [root];
  const token = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<[?!][^>]*>|<\/\s*([^\s>]+)\s*>|<([^\s/>]+)((?:\s+[^\s=>/]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>|([^<]+)|</g;
  for (const m of source.matchAll(token)) {
    const [, cdata, closing, opening, attrText, selfClosing, text] = m;
    const top = stack[stack.length - 1];
    if (text !== undefined) top.children.push(decodeEntities(text));
    else if (cdata !== undefined) top.children.push(cdata);
    else if (opening) {
      const node = { name: opening, attrs: {}, children: [] };
      for (const a of attrText.matchAll(/([^\s=]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g)) {
        node.attrs[a[1]] = decodeEntities(a[2] ?? a[3]);
      }
      top.children.push(node);
      if (!selfClosing) stack.push(node);
    } else if (closing) {
      const at = stack.findLastIndex((n) => n.name === closing);
      if (at > 0) stack.length = at; // an unmatched closing tag is ignored
    }
  }
  return root;
}

/** Tag name without its prefix. */
export const local = (name) => name.slice(name.indexOf(':') + 1);

/** All descendants with this local name, in document order. */
export function* find(node, name) {
  for (const child of node.children) {
    if (typeof child === 'string') continue;
    if (local(child.name) === name) yield child;
    yield* find(child, name);
  }
}
