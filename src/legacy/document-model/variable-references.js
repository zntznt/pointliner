
// Count display-only `{name}` references to a variable across the document (the
// declaration nodes themselves are excluded — a reference has an empty expr). Used by the
// typed-declaration ripple warning to say "N references". Pure walk over the live tree.
function countVarRefs(name) {
  const target = (name || '').toLowerCase();
  let n = 0;
  (function walk(node) {
    if (!node) return;
    for (const v of node.vars || []) {
      if (!v.expr && (v.name || '').toLowerCase() === target) n++;
    }
    for (const c of node.children || []) walk(c);
  })(root);
  return n;
}

// Snapshot a node's TYPED variable declarations as name→displayValue, for before/after
// comparison on edit-commit (the ripple warning). Value = the frozen pick `rolled` or the
// formula `expr`. Only typed declarations participate (dialog vars edit via the dialog).
function typedVarDeclSnapshot(node) {
  const m = Object.create(null);
  for (const v of node.vars || []) {
    if (v.typed && v.name && v.expr) m[v.name.toLowerCase()] = v.kind === 'pick' ? String(v.rolled ?? '') : v.expr;
  }
  return m;
}

// Identify shadowed declarations POSITIONALLY (Stage B) from the ordered events stream
// ({name, key, isDecl} in document order). A declaration is shadowed ONLY when a LATER
// same-name declaration exists AND no reference falls in its range (after it, before that
// later declaration). With no later declaration, nothing shadows it: a variable consumed
// only by math/grammar pills (which emit no reference events) stays LIVE, and the
// "Shadowed by a later declaration" tooltip is true by construction (#403). Pure, Node-testable.
function shadowedDeclKeys(events) {
  const out = new Set();
  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (!e.isDecl) continue;
    let live = false, laterDecl = false;
    for (let j = i + 1; j < events.length; j++) {
      if (events[j].name !== e.name) continue;
      if (events[j].isDecl) { laterDecl = true; break; }  // the next same-name declaration ends the range
      live = true; break;                                  // a reference falls in range
    }
    if (!live && laterDecl) out.add(e.key);
  }
  return out;
}

// Walk the entire tree in document order, evaluating each [[var:KEY]] token's
// expression to build a name→number map available in math and dice formulas.
// Variables may reference OTHER variables (e.g. area = pi*r^2 where r is a var);
// references are resolved lazily and reference cycles (a→b→a) are detected and
// broken instead of overflowing the stack. Result is cached per markDirty() gen.
// #1146: how many display-only references to `name` would be left with no value if the
// document's declarations of that name were gone. Freezing a DECLARATION pill to text drops its
// record (pruneArtifacts), so the name leaves collectVars and every {name} elsewhere degrades to
// the `var-undef` dash. The references DO say so on their own (dashed --del border, "Variable not
// found. Click to edit"), but they can be anywhere in the document, including off screen, so the
// destructive action names them.
//
// Counted POSITIONALLY, because that is how a reference actually resolves: `{name}` reads the
// nearest declaration ABOVE it in document order (#767 renderPosVarMaps / Stage B), not the
// document-wide last-win: with the surviving declaration BELOW the
// reference, the reference reads the dash. So walk in
// pre-order and count references that have seen no declaration of the name yet.
// DOM-free: takes a root, walks the same [[var:key]] + node.vars pairing collectVars does.
// #1418: does this expression NAME this variable? The same identifier scan mathErrorReason uses --
// a dotted name is ONE identifier, and a name followed by '(' is a function call, not a variable --
// lifted here so the orphan count and the error reason agree about what a reference is. Pure.
function exprNamesVar(expr, name) {
  const nm = String(name || '').toLowerCase();
  if (!nm) return false;
  const s = String(expr || '');
  const re = /[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*/g;
  let m;
  while ((m = re.exec(s)) !== null) {
    if (/^\s*\(/.test(s.slice(re.lastIndex))) continue;   // a call, not a variable
    if (m[0].toLowerCase() === nm) return true;
  }
  return false;
}

function orphanedVarRefCount(rootNode, name) {
  const nm = String(name || '').toLowerCase();
  if (!nm) return 0;
  let orphans = 0, declaredAbove = false;
  (function walk(node) {
    if (!node) return;
    const re = /\[\[var:([a-z0-9]+)\]\]/gi;
    let m;
    while ((m = re.exec(node.text || '')) !== null) {
      const v = node.vars?.find(v => v.key === m[1]);
      if (!v?.name || v.name.toLowerCase() !== nm) continue;
      if (v.expr) declaredAbove = true;            // a declaration covers every reference after it
      else if (!declaredAbove) orphans++;          // a reference with nothing above it has no value
    }
    // A reference is a reference whichever engine holds it (#1418): count the EXPRESSION pills that
    // name it too, or freezing a declaration says "nothing broken" while `{= total * 2}` drops to #ERR.
    //
    // Within a single point the var tokens are read before the expressions, so a point that both
    // declares and uses the name on one line is treated as declaration-first. That is the common
    // reading order and the count is a warning rather than a contract; it is not worth a second pass.
    for (const rec of [...(node.math || []), ...(node.est || [])])
      if (node.text.includes(`[[math:${rec.key}]]`) || node.text.includes(`[[est:${rec.key}]]`))
        if (!declaredAbove && exprNamesVar(rec.expr, nm)) orphans++;
    // a variable whose own expression names it breaks too, and its dependents after it -- counted
    // one level, which is what the sentence can honestly claim.
    for (const v of node.vars || [])
      if (v.expr && v.name && v.name.toLowerCase() !== nm && node.text.includes(`[[var:${v.key}]]`)
          && !declaredAbove && exprNamesVar(v.expr, nm)) orphans++;
    for (const c of node.children || []) walk(c);
  })(rootNode);
  return orphans;
}
