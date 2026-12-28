// #1329: drag an image from a web page onto the outline → a new point that references it. A LOCAL image
// FILE has no durable path in a browser, so it gets guidance, not a dead blob:. The claim is deliberately
// narrow: `Files`, or a web payload (uri-list/html) that is NOT over the point you are editing — so it never
// steals the internal bullet-reorder drag (text/plain only) or a native text-drop into an editing caret.
function externalDropContent(dt) {
  const fromHtml = imgSrcFromHtml(dt.getData('text/html'));
  if (fromHtml && fromHtml.src) return { url: fromHtml.src, alt: fromHtml.alt || 'image' };
  const uri = (dt.getData('text/uri-list') || '').split(/\r?\n/).map(s => s.trim()).find(s => s && !s.startsWith('#'));
  if (uri && isImageUrl(uri)) return { url: uri, alt: 'image' };
  const plain = (dt.getData('text/plain') || '').trim();
  if (isImageUrl(plain)) return { url: plain, alt: 'image' };
  const text = uri || plain;                      // a non-image URL/text we claimed — keep it, don't lose it
  return text ? { text } : null;
}
function dragCarriesExternal(e) {
  const types = [...(e.dataTransfer?.types || [])];
  const hasFile = types.includes('Files');
  const hasWeb = types.includes('text/uri-list') || types.includes('text/html');
  // a point's content is contenteditable in BOTH display and edit mode; only [data-editing] marks the point
  // whose caret is live, so gate on that (not isContentEditable, which is always true here).
  const editing = !!e.target.closest?.('[data-editing]');
  return hasFile || (hasWeb && !editing);
}
// The first dropped file Open would take (the same names its file input accepts), or null.
function droppedDocFile(files) {
  return [...(files || [])].find(f => /\.(opml|xml)$/i.test(f.name || '') || /opml/i.test(f.type || '')) || null;
}
// File > Open by drag: the picker-free path the "picker refused" message points at.
// shortcut: opens unbound (Save picks or downloads), a FileSystemFileHandle from the drag would let Save write in place
async function openDroppedFile(file) {
  if (unsavedToDisk() && !await openConfirmDialog({
    title: 'Discard unsaved changes?',
    message: 'Your current document has changes not saved to its file. Opening a different one will discard them permanently.',
    confirmLabel: 'Discard', cancelLabel: 'Keep editing',
  })) return;
  try { const text = await file.text(); await adoptDocWithRestorePoint(fromOpml(text), { fileName: file.name }); }
  catch (e) { flashError('Invalid file: ' + e.message); }
}
// Anywhere on the page, not only the outline. A file drop nothing claims would otherwise fall
// through to the browser, which opens the file in place of the app.
function handlePageFileDrop(e) {
  if (e.defaultPrevented || ![...(e.dataTransfer?.types || [])].includes('Files') || e.target.closest?.('input[type=file]')) return;
  e.preventDefault();
  if (e.type !== 'drop') return;
  const doc = droppedDocFile(e.dataTransfer.files);
  if (doc) openDroppedFile(doc);
  else flashHint('Only an OPML document can be opened by dropping it here.');
}
document.addEventListener('dragover', handlePageFileDrop);
document.addEventListener('drop', handlePageFileDrop);
function handleExternalDrop(e) {
  if (!dragCarriesExternal(e)) return;            // not ours — let native / internal reorder handle it
  const dt = e.dataTransfer;
  if ([...(dt.files || [])].some(f => /^image\//i.test(f.type))) {
    e.preventDefault();
    flashHint('To add a local image, save it beside your document and reference it, like ![](photo.jpg). A drag cannot pass a file\'s location to the app.');
    return;
  }
  const got = externalDropContent(dt);
  if (!got) return;
  const url = got.url && safeUrl(got.url, true) ? got.url : null;
  e.preventDefault();
  const md = url ? `![${got.alt}](${url})` : got.text;
  const target = (() => { const id = e.target.closest?.('.node-content')?.dataset.id; return id ? nodeById(id) : null; })();
  const parent = target ? (parentOf(target.id) || root) : root;
  pushUndo();
  const nn = mkNode(md);
  stampNewPoints([nn]);   // #1614: the drag twin of pasting the same image or text, which stamps
  if (target) { const i = parent.children.findIndex(c => c.id === target.id); parent.children.splice(i < 0 ? parent.children.length : i + 1, 0, nn); }
  else root.children.push(nn);
  buildIndex(root, null); markDirty(); render();
  focusNode(nn.id);
  if (url) maybeOfferWebImageConsent(url);
}
document.getElementById('outline').addEventListener('dragover', e => {
  if (dragCarriesExternal(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; }
});
document.getElementById('outline').addEventListener('drop', handleExternalDrop);
