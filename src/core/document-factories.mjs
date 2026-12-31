function mkRoot() {
  return { id: uid(), text: '', note: '', type: 'ul', children: [], checked: false, collapsed: false, footnotes: [], dice: [], markov: [], math: [], vars: [], grammar: [], est: [], savedSearches: [], templates: [], inboxes: [], plugins: [], docId: null, seed: null, journal: { mode: 'append', targetId: null }, rollLog: { on: false, targetId: null }, appearance: { tags: {}, props: {} }, calendar: null, calendars: {}, gamelog: null, allowWebImages: false };
}
function uid() { return Math.random().toString(36).slice(2, 10); }
function ensureDocId(root, gen) {
  if (!gen) gen = uid;
  if (!root.docId) root.docId = gen();
  return root.docId;
}
function mkNode(text = '', type = 'ul') {
  return { id: uid(), text, note: '', type, checked: false, children: [], collapsed: false, folded: false, footnotes: [], dice: [], markov: [], math: [], vars: [], grammar: [], est: [], seq: [], props: [], query: [], baseRows: null };
}
export { mkRoot, uid, ensureDocId, mkNode };
