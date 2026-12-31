// Values arrive in source order. Empty extrema are identities so constraints stay vacuously true.
function reduceResolvedAgg(fn, vals, snappedSum, unknown = 0) {
  if (fn === 'count') return vals.length;
  if (fn === 'min') return vals.length ? Math.min(...vals) : Infinity;
  if (fn === 'max') return vals.length ? Math.max(...vals) : -Infinity;
  if (fn === 'sum') return vals.length ? snappedSum(vals) : 0;
  if (fn === 'avg') return vals.length ? snappedSum(vals) / vals.length : 0;
  return unknown;
}

// Missing columns and unknown reducers stay literal (#ERR); matched text-only columns reduce as empty.
function reduceResolvedColumn(fn, vars, re, snappedSum) {
  const vals = [];
  let matched = false;
  for (const k of Object.keys(vars || {})) {
    if (!re.test(k)) continue;
    matched = true;
    const v = vars[k];
    if (typeof v === 'number' && isFinite(v)) vals.push(v);
  }
  return matched ? reduceResolvedAgg(fn, vals, snappedSum, null) : null;
}
export { reduceResolvedAgg, reduceResolvedColumn };
