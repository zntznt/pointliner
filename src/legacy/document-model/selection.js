// The one owner of the picked points, their anchor and the row cursor. State only: drawing, speech and focus
// stay with its callers. Not the zoom, DOM focus or the text caret.
const pointSelection = (() => {
  const picked = new Set();   // in the order they were picked; it never leaves, ids() hands out a copy
  let anchor = null, cursor = null;
  return {
    get size() { return picked.size; },
    has: id => picked.has(id),   // asked for every row drawn
    ids: () => [...picked],
    get anchor() { return anchor; },
    get cursor() { return cursor; },
    clear() { picked.clear(); anchor = cursor = null; },
    cursorTo(id) { picked.clear(); anchor = cursor = id; },
    toggle(id) {   // the anchor taken out hands over to the last point picked
      if (!picked.delete(id)) { picked.add(id); anchor = id; }
      else if (anchor === id) anchor = [...picked].at(-1) ?? null;
    },
    rangeTo(id, rows, index) {   // the cursor stays; with no anchor on screen, `id` joins and becomes it
      const a = anchor ? index.get(anchor) : null, b = index.get(id);
      if (a == null || b == null) { picked.add(id); anchor = id; return; }
      picked.clear();
      for (let i = Math.min(a, b); i <= Math.max(a, b); i++) picked.add(rows[i].node.id);
    },
    extendTo(id, from) { anchor ||= from; cursor = id; },   // Shift+Arrow, before rangeTo
  };
})();
let nodeClipboard = null;
