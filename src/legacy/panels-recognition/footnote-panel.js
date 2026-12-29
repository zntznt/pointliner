
// Keep the panel docked above the software keyboard on mobile. Crucially the
// offset is applied ONLY while the panel is open — otherwise bumping `bottom`
// up by the keyboard height would push the translateY(100%)-hidden panel back
// into view, which is the "empty footnote bar" bug on phones.
// #1518: how far a bottom-docked panel must lift to clear the bottom of the screen. The software
// keyboard and the touch quick bar are ALTERNATIVE floors, not stacked ones: `position:fixed`
// resolves against the LAYOUT viewport, so while the keyboard is up the bar sits behind it
// (measured on a 390x844 phone: bar 791..844, visual viewport ending at 544). Summing them would
// leave a 53px gap; taking the taller clears whichever floor is actually there. Pure.
function panelFloorPx(kbH, qbH) {
  const n = v => (Number.isFinite(+v) && +v > 0 ? +v : 0);
  return Math.max(n(kbH), n(qbH));
}

function currentBottomPanelFloorPx() {
  const kbH = window.visualViewport
    ? Math.max(0, window.innerHeight - window.visualViewport.height) : 0;
  return panelFloorPx(kbH, quickBarHeight());
}

function syncFnPanelBottom() {
  const panel = document.getElementById('fn-panel');
  if (!panel) return;
  const open = panel.classList.contains('on');
  // The keyboard inset and touch quick bar are alternative floors; all bottom panels use this
  // same floor, while the backlinks panel adds the open footnote panel's height above it.
  panel.style.bottom = (open ? currentBottomPanelFloorPx() : 0) + 'px';
}

function syncVarPanelBottom() {
  const panel = document.getElementById('var-panel');
  if (!panel) return;
  panel.style.bottom = (panel.classList.contains('on') ? currentBottomPanelFloorPx() : 0) + 'px';
}

function updateFnPanel(node) {
  if (fnNodeId !== node.id) {
    // new node — show if it has refs, otherwise hide
    const refs = getFnRefs(node.text);
    if (refs.length) { syncFnEntries(node); showFnPanel(node.id); }
    else hideFnPanel();
    return;
  }
  const refs = getFnRefs(node.text);
  if (!refs.length) { hideFnPanel(); return; }
  syncFnEntries(node);
  // only re-render if the key list changed (avoid disrupting edits in panel)
  const inner = document.getElementById('fn-list');
  const existing = Array.from(inner.querySelectorAll('.fn-item')).map(el => el.dataset.key);
  if (refs.join(',') !== existing.join(',')) renderFnPanel(node, refs);
}

function renderFnPanel(node, refs) {
  const inner = document.getElementById('fn-list');
  const hd = document.getElementById('fn-panel-hd');
  if (hd) hd.textContent = refs.length === 1 ? 'Footnote' : `Footnotes · ${refs.length}`;
  inner.innerHTML = '';
  refs.forEach(key => {
    // Phase A: `key` is the store id; the entry lives in the doc-level store, and the label shows the
    // document-order number so the panel reads [^1]/[^2] like the marker does.
    if (!Array.isArray(root.footnotes)) root.footnotes = [];
    let entry = root.footnotes.find(f => f.id === key);
    if (!entry) { entry = { id: key, text: '' }; root.footnotes.push(entry); }
    const num = footnoteOrder().get(key) ?? key;

    const item = document.createElement('div');
    item.className = 'fn-item';
    item.dataset.key = key;

    const keyEl = document.createElement('div');
    keyEl.className = 'fn-key';
    keyEl.setAttribute('role', 'button');
    keyEl.setAttribute('tabindex', '0');
    keyEl.setAttribute('aria-label', `Footnote [^${num}]. Jump to reference`);
    keyEl.textContent = `[^${num}]`;
    keyEl.title = 'Hover to highlight · click to jump to reference';
    keyEl.addEventListener('mouseenter', () => {
      // clear stale highlights from any previous hover
      document.querySelectorAll('.fn-ref.hi').forEach(el => el.classList.remove('hi'));
      document.querySelectorAll('#fn-list .fn-key.hi').forEach(el => el.classList.remove('hi'));
      // scope to the owning node only
      document.querySelectorAll(`.node[data-id="${fnNodeId}"] .fn-ref[data-key="${CSS.escape(key)}"]`).forEach(el => el.classList.add('hi'));
      keyEl.classList.add('hi');
    });
    keyEl.addEventListener('mouseleave', () => {
      document.querySelectorAll(`.node[data-id="${fnNodeId}"] .fn-ref[data-key="${CSS.escape(key)}"]`).forEach(el => el.classList.remove('hi'));
      keyEl.classList.remove('hi');
    });
    keyEl.addEventListener('mousedown', e => e.preventDefault());
    keyEl.addEventListener('click', () => returnToFnRef(key));
    keyEl.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); returnToFnRef(key); } });

    const contentEl = document.createElement('div');
    contentEl.className = 'fn-content';
    contentEl.contentEditable = 'true';
    // A footnote is prose, so it spellchecks like a point (the policy: prose surfaces underline,
    // syntax/query/data fields do not).
    contentEl.spellcheck = true;
    contentEl.innerText = entry.text;
    contentEl.addEventListener('focus', () => { clearTimeout(fnHideTimer); fnLocked = true; });
    contentEl.addEventListener('blur', () => { fnLocked = false; scheduleFnHide(); });
    contentEl.addEventListener('input', () => {
      entry.text = contentEl.innerText.replace(/\n$/, '');
      markDirty();
    });
    contentEl.addEventListener('keydown', e => {
      if (e.key === 'Enter') {
        e.preventDefault(); e.stopPropagation();
        const sel = window.getSelection();
        if (!sel.rangeCount) return;
        const range = sel.getRangeAt(0);
        range.deleteContents();
        const br = document.createElement('br');
        range.insertNode(br);
        range.setStartAfter(br); range.collapse(true);
        sel.removeAllRanges(); sel.addRange(range);
      }
      if (e.key === 'Escape') { e.stopPropagation(); returnToFnRef(key); }
    });

    item.append(keyEl, contentEl);
    inner.appendChild(item);
  });
}

function convertToFootnote() {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || !sel.rangeCount) return;
  const range = sel.getRangeAt(0);
  const selected = range.toString();
  if (!selected) return;
  const cnt = range.commonAncestorContainer?.parentElement?.closest('.node-content')
    || range.commonAncestorContainer?.closest?.('.node-content');
  if (!cnt) return;
  const nd = nodeById(cnt.dataset.id);
  if (!nd) return;
  const fid = newFootnote(selected);   // Phase A: the selection becomes a doc-store footnote, cited by id
  document.execCommand('insertText', false, `[^${fid}]`);
  nd.text = editableText(cnt); // serialize via tokens so artifact pills aren't flattened
  markDirty();
  showFnPanel(nd.id);
  // focus the new footnote content after panel renders
  setTimeout(() => {
    const contentEl = document.querySelector(`#fn-list .fn-item[data-key="${CSS.escape(fid)}"] .fn-content`);
    if (contentEl) contentEl.focus();
  }, 50);
  hideSelTb();
}

function returnToFnRef(key) {
  if (!fnNodeId) return;
  const contentEl = document.querySelector(`.node[data-id="${fnNodeId}"] .node-content`);
  if (!contentEl) return;
  contentEl.focus();
  setTimeout(() => {
    const target = `[^${key}]`;
    const text = contentEl.textContent;
    const idx = text.indexOf(target);
    if (idx < 0) return;
    const textNode = contentEl.firstChild;
    if (!textNode || textNode.nodeType !== Node.TEXT_NODE) return;
    try {
      const range = document.createRange();
      range.setStart(textNode, idx);
      range.setEnd(textNode, idx + target.length);
      const sel = window.getSelection();
      sel.removeAllRanges(); sel.addRange(range);
    } catch(_) {}
  }, 0);
}

// hover [^key] in display mode → transient panel + highlight matching item
document.getElementById('outline').addEventListener('mouseover', e => {
  const ref = e.target.closest('.fn-ref');
  document.querySelectorAll('#fn-list .fn-key.hi').forEach(el => el.classList.remove('hi'));
  if (ref) {
    clearTimeout(fnHideTimer);
    const key = ref.dataset.key;
    const nodeEl = ref.closest('.node[data-id]');
    if (nodeEl) {
      // if not locked, show panel transiently for this node
      if (!fnLocked) showFnPanel(nodeEl.dataset.id);
      // highlight panel item only if panel is showing this node
      if (fnNodeId === nodeEl.dataset.id) {
        document.querySelectorAll(`#fn-list .fn-item[data-key="${CSS.escape(key)}"] .fn-key`).forEach(el => {
          el.classList.add('hi');
          el.closest('.fn-item')?.scrollIntoView({ block: 'nearest' });
        });
      }
    }
  }
});
document.getElementById('outline').addEventListener('mouseout', e => {
  const ref = e.target.closest('.fn-ref');
  if (ref && !e.relatedTarget?.closest('.fn-ref')) {
    document.querySelectorAll('#fn-list .fn-key.hi').forEach(el => el.classList.remove('hi'));
    if (!fnLocked) scheduleFnHide();
  }
});
// hovering the panel itself keeps it alive in transient mode
const fnPanelEl = document.getElementById('fn-panel');
fnPanelEl.addEventListener('mouseenter', () => clearTimeout(fnHideTimer));
fnPanelEl.addEventListener('mouseleave', () => { if (!fnLocked) scheduleFnHide(); });
// clicks on non-editable areas of the panel don't steal focus
fnPanelEl.addEventListener('mousedown', e => { if (!e.target.closest('.fn-content')) e.preventDefault(); });

// backlinks panel
const blPanelEl = document.getElementById('bl-panel');
blPanelEl.addEventListener('mouseenter', () => clearTimeout(blHideTimer));
blPanelEl.addEventListener('mouseleave', scheduleBlHide);
blPanelEl.addEventListener('mousedown', e => e.preventDefault());

for (const [panel, hide] of [[fnPanelEl, hideFnPanel], [blPanelEl, hideBlPanel]]) {
  document.getElementById(panel.id + '-close').addEventListener('click', () => {
    const subjectId = panel.contains(document.activeElement) ? panelSubjectId(panel.id) : null;
    if (subjectId != null) document.activeElement.blur();
    hide();
    if (subjectId == null) return;   // a pointer close left the editor focused
    if (restoreChromeReturn(panel.id)) return;
    if (flatIndex.has(subjectId)) moveRowCursor(subjectId);
  });
}
