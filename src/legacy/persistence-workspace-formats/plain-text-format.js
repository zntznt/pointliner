
// Plain-text export: tab-indented hierarchy, markdown emphasis stripped.
function toPlainText(rootNode) {
  const varMap = collectVars();
  const out = [];
  const fnStore = (rootNode && rootNode.footnotes) || [];   // Phase A: doc-level footnote store
  const fnOrder = footnoteOrder(rootNode);                  // id -> document-order number
  const fnEmitted = new Set();                              // a reused footnote defines once, at first reference
  const hide = noexportIds(root);                           // #1698: the live root, as in toMarkdown
  const lt = (str) => linkText(str, 0, undefined, undefined, hide);
  function emit(node, depth) {
    if (node.noexport) return;   // #954: exclude-from-export skips the point and its subtree
    const indent = '\t'.repeat(depth);
    if (node.type === 'base') {
      renumberFnMarkers(stripUnwrittenFnRefs(stripInlineMd(lt(flattenArtifacts(baseExportText(node), node, varMap))), fnStore), fnOrder).split('\n').forEach(l => out.push(indent + l)); // #806; UXP-237; Phase A: store + numbers
    } else if (node.type === 'divider') {
      out.push(`${indent}----------`);
      const dlabel = stripInlineMd(lt(textForDisplay(node)));
      if (dlabel) out.push(`${indent}${dlabel.replace(/\n/g, ' ')}`);
    } else {
      // To-dos: use the raw text (it carries the marker/keyword); reduce a leading
      // `- [ ]` list marker to the bare `[ ]` box, matching the old plain-text shape.
      // UXP-237: both toPlainText branches strip unwritten markers (a base point takes the branch above).
      let body = renumberFnMarkers(stripUnwrittenFnRefs(stripInlineMd(lt(flattenArtifacts(node.type === 'todo' ? node.text : textForDisplay(node), node, varMap, true))), fnStore), fnOrder); // #806: links → titles; #925f: para pills → result-only; Phase A: store + numbers
      if (node.type === 'todo') body = body.replace(TASK_KEEP_RE, '$1 ');
      const lines = body.split('\n');
      out.push(`${indent}${lines[0]}`);
      for (let i = 1; i < lines.length; i++) out.push(`${indent}\t${lines[i]}`);
    }
    // the point's note: continuation lines indented under the item
    // These four sinks take the link chain too, or a link written in a note, a property, a
    // divider label or a footnote ships as a literal [[#id]] to the reader (#1111).
    if (node.note) lt(node.note).split('\n').forEach(l => out.push(`${indent}\t${l}`));
    // per-node properties as a single continuation line
    const exProps = (node.props || []).filter(p => !TIMESTAMP_KEYS.has((p.key || '').trim().toLowerCase())); // #813
    if (exProps.length) out.push(`${indent}\t[${exProps.map(p => `${p.key}: ${lt(p.val)}`).join(' · ')}]`);
    // footnote text in reference order, indented under the node; Phase A: doc store, defined once
    getFnRefs(node.text).forEach(id => {
      if (fnEmitted.has(id)) return;
      const fn = fnStore.find(f => f.id === id);
      if (fn && fn.text.trim()) { fnEmitted.add(id); out.push(`${indent}\t[^${fnOrder.get(id)}] ${stripInlineMd(lt(fn.text)).replace(/\n+/g, ' ').trim()}`); }
    });
    for (const c of node.children) emit(c, depth + 1);
  }
  for (const c of rootNode.children) emit(c, 0);
  return out.join('\n') + '\n';
}
