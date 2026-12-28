

// ═══════════════════ DOMAIN: Input & interaction surfaces ═══════════════════
// ─── paste ───────────────────────────────────────────────────────────────────

function handlePaste(e, node, content) {
  e.preventDefault();
  const text = e.clipboardData.getData('text/plain');
  // Pasting INTO A BASE CELL (the grid bubbles paste up to this same listener): the text
  // goes into the cell only — never split into points or grouped into a table block. The
  // cell's own input handler commits it via mtCommit. This keeps outline-only behavior here.
  if (e.target.closest && e.target.closest('.mt-cell')) {
    document.execCommand('insertText', false, text);
    return;
  }
  // #1617: the points Ctrl+C or Ctrl+X put on the clipboard paste as those points, as Ctrl+V from the
  // row does, not as their text (see isHeldClipboardText). Before every text branch below, so a prose
  // point is no exception. A cell above keeps the text: a cell holds one value, never points.
  if (isHeldClipboardText(text, nodeClipboard)) {
    pasteFromNodeClipboard(node.id, 'edit');
    return;
  }
  // #1327: a "copy image" from a web page arrives as text/html leading with an <img>; turn it into an
  // image reference (![](src)) instead of pasting nothing useful. Remote src offers the opt-in after.
  const imgHtml = imgSrcFromHtml(e.clipboardData.getData('text/html'));
  if (imgHtml && safeUrl(imgHtml.src, true)) {
    document.execCommand('insertText', false, `![${imgHtml.alt || 'image'}](${imgHtml.src})`);
    node.text = editableText(content); markDirty();
    maybeOfferWebImageConsent(imgHtml.src);
    return;
  }
  const lines = text.split('\n').map(l => l.replace(/\r$/,''));
  while (lines.length > 1 && !lines[lines.length-1].trim()) lines.pop();
  if (lines.length === 1) {
    // #1327: a single pasted image URL becomes a rendered image reference, not a bare link. isImageUrl is
    // strict (scheme or slash + image extension), so an ordinary word or link is left to the paths below.
    const oneUrl = text.trim();
    if (isImageUrl(oneUrl)) {
      document.execCommand('insertText', false, `![image](${oneUrl})`);
      node.text = editableText(content); markDirty();
      maybeOfferWebImageConsent(oneUrl);
      return;
    }
    // A lone same-document token with a pipe pastes its label slot ready for typing: drop the caret
    // right after the | so the user can type a label immediately. An empty label is a mirror until
    // the user types; a bare token has no caption slot and displays the target's live title.
    // #1584: asked of parseLinkToken, the one-token reader. Same-doc and piped only.
    const tok = parseLinkToken(text);
    const linkOnly = tok && !tok.docId && tok.label !== undefined ? tok : null;
    document.execCommand('insertText', false, text);
    node.text = editableText(content); markDirty();
    if (linkOnly) {
      // caret was left at the end of the inserted token; step back over the label + "]]"
      const afterPipe = getCaretOffset(content) - linkOnly.label.length - 2;
      setCaretByOffset(content, afterPipe);
    }
    return;
  }
  // Para (prose) block: keep all pasted lines inside the same point as line breaks,
  // since Enter = line break (not new point) is the prose-mode contract.
  // execCommand('insertText', '\n') lets Chrome insert <div> blocks rather than
  // text-node \n characters, which editableText can't serialize. Splice into
  // node.text directly and rebuild the edit DOM so the DOM stays clean.
  if (node.type === 'para') {
    const off = getCaretOffset(content);
    const pasted = lines.join('\n');
    node.text = node.text.slice(0, off) + pasted + node.text.slice(off);
    content.innerHTML = editModeHTML(node);
    setCaretByOffset(content, off + pasted.length);
    markDirty();
    return;
  }
  // #1324: a pasted spreadsheet (CSV/TSV) becomes a table of points with property columns — the SAME
  // conversion the Import dialog runs, surfaced at the moment of paste so the feature is discoverable
  // instead of buried in a dialog. The sniff is strict (2+ rows, 2+ rectangular columns, tab beats comma),
  // so prose-with-commas is left to the ordinary point-splitting below; a loud hint + one Undo backs it out.
  const delim = sniffDelimited(text);
  if (delim) {
    const built = tableToPoints(text, delim).points;
    const parent0 = parentOf(node.id) || root;
    if (built.length && parent0) {
      // #1595: leave text-edit first, as insertRecipe does (#1594). The paste arrives while this point
      // is being edited, and render() below commits that live edit before it redraws: exitEdit would read
      // the editor's empty buffer back over the filled point and lose the table's title.
      commitActiveEdit();
      pushUndo();
      const idx0 = parent0.children.findIndex(c => c.id === node.id);
      // an empty point fills IN PLACE (no orphan blank line above), mirroring insertRecipe/#1267
      const curEmpty = node !== root && isEmptyPoint(node, { ignoreStamps: true });   // #1580: the shared predicate (insertRecipe's twin); #1596: a fill looks past the stamps
      let focusId;
      if (curEmpty) {
        const src = built[0];
        node.text = src.text; node.props = src.props || []; node.children = src.children || [];
        if (built.length > 1) parent0.children.splice(idx0 + 1, 0, ...built.slice(1));
        [node, ...built.slice(1)].forEach(promoteLoadedShorthand);
        stampNewPoints([node, ...built.slice(1)]);   // #1614: the table is the reader's, as typed text is
        focusId = node.id;
      } else {
        parent0.children.splice(idx0 < 0 ? parent0.children.length : idx0 + 1, 0, ...built);
        built.forEach(promoteLoadedShorthand);
        stampNewPoints(built);   // #1614
        focusId = built[0].id;
      }
      buildIndex(root, null);
      markDirty(); render();
      const rows = (built[0].children || []).length;
      focusNode(focusId);
      flashHint(`Pasted ${rows} row${rows === 1 ? '' : 's'} as a table with columns. Undo to remove.`);
      return;
    }
  }
  const parsed = parseMLlines(lines);
  const parent = parentOf(node.id);
  if (!parent) { document.execCommand('insertText', false, text); return; }
  // #1614: the text this edit began from. pushUndo() moves the edit's baseline up to the typing so
  // far, and the line below moves it past the pasted first line, both so that one undo takes the
  // whole paste back. By the time the reader leaves the point, its commit sees no change and stamps
  // nothing, so the paste judges the point here against where the edit began, as that commit would.
  const began = content.dataset.prevText ?? '';
  pushUndo(); // flush the in-progress text edit + snapshot the pre-paste tree (undoable as a unit)
  node.text += parsed[0].text; content.textContent = node.text;
  // baseline stays in FOLDED coordinates (UXP-31) — the buffer may hold unfolded {…}
  content.dataset.prevText = foldedTextForSave(node);
  if (editStampVerdict({ text: content.dataset.prevText, prevText: began }).stamp) stampEdit(node);
  const idx = parent.children.findIndex(c => c.id === node.id);
  const newNodes = [];
  function insDeep(item, par) {
    const nn = mkNode(item.text); par.children.push(nn); newNodes.push(nn);
    item.children.forEach(ch => insDeep(ch, nn));
    return nn;
  }
  function ins(items, tp, ai) {
    return items.map((it, i) => {
      const nn = mkNode(it.text); tp.children.splice(ai+1+i, 0, nn); newNodes.push(nn);
      it.children.forEach(ch => insDeep(ch, nn));
      return nn;
    });
  }
  // Only the TOPS: promoteLoadedShorthand walks the whole subtree, so promoting every entry of
  // newNodes would re-walk each nested point once per ancestor.
  const pastedTops = parsed[0].children.map(ch => insDeep(ch, node));
  pastedTops.push(...ins(parsed.slice(1), parent, idx));
  // #1571: a pasted point gets the SAME {…} -> pill promotion that the CSV branch above
  // (built.forEach) and the Patterns door (insertRecipe) already run on the points THEY build.
  // Without it only the last pasted line would go live (focusNode puts that one in edit mode and
  // exitEdit converts on the way out), and guide/cookbook.md's onboarding is "paste the block in".
  // The paste TARGET is not
  // promoted here: it is mid-edit with a live buffer, and exitEdit already converts it.
  pastedTops.forEach(promoteLoadedShorthand);
  stampNewPoints(pastedTops);   // #1614: every pasted line is a point the reader wrote, nested ones too
  buildIndex(root, null);
  markDirty(); render();
  if (newNodes.length) {
    focusNode(newNodes[newNodes.length-1].id);
    flashHint(`Pasted as ${ptsLabel(newNodes.length + 1)}`); // +1: the first line merged into this point
  }
}

// Shared GFM table-block detector (the ONE detector, reused by findFirstTableRange
// and parseMLlines; mirrors mdToHtml's inline detection). Given the
// line index `i`, returns the EXCLUSIVE end line of a table block that begins exactly at
// `i` (header + delimiter + body rows + an optional trailing #+TBLFM: line), or -1 when
// no table starts there. GFM-strict via tableDelimCells, so prose-with-pipes is ignored.
function tableBlockEnd(lines, i) {
  const line = lines[i];
  if (line == null || line.trim() === '' || UL_RE.test(line) || OL_RE.test(line)) return -1;
  if (mtSplitRow(line).length !== tableDelimCells(lines[i + 1])) return -1;
  let j = i + 2;                                                    // header + delimiter
  while (j < lines.length && lines[j].trim() !== '' && lines[j].includes('|')) j++;
  if (j < lines.length && /^[ \t]*#\+TBLFM:/i.test(lines[j])) j++;  // optional recipe
  return j;
}

// The multi-line paste: pasted lines -> a tree of { text, children } points. A GFM table
// block groups into ONE point (tableBlockEnd); list markers and indentation nest; blank
// lines are not points. Pure. handlePaste calls it, so its tests pin the paste that ships (#1584).
function parseMLlines(lines) {
  const result = [];
  const stack = [{ indent:-1, item:{ text:'', children:result } }];
  for (let li = 0; li < lines.length; li++) {
    // A GFM table block groups into ONE atomic point (renders as a static table)
    // instead of one point per row. Same shared detector as everywhere else.
    const tend = tableBlockEnd(lines, li);
    if (tend !== -1) {
      const item = { text: lines.slice(li, tend).join('\n'), children:[] };
      result.push(item);
      stack.length = 1;
      stack.push({ indent:0, item });
      li = tend - 1;
      continue;
    }
    const line = lines[li];
    const listM = line.match(/^(\s*)([-*+]|\d+\.)\s+(.*)/);
    if (listM) {
      const indent = listM[1].length, text = listM[3], item = { text, children:[] };
      while (stack.length > 1 && stack[stack.length-1].indent >= indent) stack.pop();
      stack[stack.length-1].item.children.push(item);
      stack.push({ indent, item });
    } else {
      const indentM = line.match(/^(\s*)(.*)/);
      const indent = indentM[1].length, text = indentM[2].trim();
      if (!text) continue;
      const item = { text, children:[] };
      if (indent > 0) {
        while (stack.length > 1 && stack[stack.length-1].indent >= indent) stack.pop();
        stack[stack.length-1].item.children.push(item);
        stack.push({ indent, item });
      } else {
        result.push(item);
        stack.length = 1;
        stack.push({ indent:0, item });
      }
    }
  }
  return result;
}
