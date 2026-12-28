// Resolve one @row / $col component to a 0-indexed coordinate.
// comp: inner token ('2', '-1', '<', '>'); cur: 0-indexed current; n: row/col count.
function orgResolveComp(comp, cur, n) {
  if (comp === '<') return 0;
  if (comp === '>') return n - 1;
  if (comp === '#' || comp === '0' || comp === '') return cur;
  if (comp[0] === '+' || comp[0] === '-') return cur + parseInt(comp, 10);
  return parseInt(comp, 10) - 1;            // absolute, Org is 1-based
}

// Parse a single field reference token ('@2$3', '$3', '@-1') into a 0-indexed
// {row, col} given the current field ctx and table dims; null if it has no @/$ part.
function parseOrgRef(tok, ctx, dims) {
  const rm = tok.match(/@([<>#]|[+-]?\d+)/);
  const cm = tok.match(/\$([<>#]|[+-]?\d+)/);
  if (!rm && !cm) return null;
  const row = rm ? orgResolveComp(rm[1], ctx.row, dims.nrows) : ctx.row;
  const col = cm ? orgResolveComp(cm[1], ctx.col, dims.ncols) : ctx.col;
  return { row, col };
}

// Parse a TBLFM string into [{target, expr}]; target ∈
//   {kind:'col', col} · {kind:'row', row} · {kind:'field', row, col}  (0-indexed).
function parseTblfm(str, dims) {
  const out = [];
  (str || '').split('::').forEach(part => {
    const s = part.trim();
    const eq = s.indexOf('=');
    if (eq < 0) return;
    const lhs = s.slice(0, eq).trim(), expr = s.slice(eq + 1).trim();
    if (!expr) return;
    let m;
    if ((m = lhs.match(/^@([<>]|\d+)\$([<>]|\d+)$/)))
      out.push({ target: { kind: 'field',
        row: orgResolveComp(m[1], 0, dims.nrows),
        col: orgResolveComp(m[2], 0, dims.ncols) }, expr });
    else if ((m = lhs.match(/^\$([<>]|\d+)$/)))
      out.push({ target: { kind: 'col', col: orgResolveComp(m[1], 0, dims.ncols) }, expr });
    else if ((m = lhs.match(/^@([<>]|\d+)$/)))
      out.push({ target: { kind: 'row', row: orgResolveComp(m[1], 0, dims.nrows) }, expr });
  });
  return out;
}
export { orgResolveComp, parseOrgRef, parseTblfm };
