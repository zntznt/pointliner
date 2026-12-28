
// ─── plain-text / markdown export ─────────────────────────────────────────────
// These are interchange formats, not the canonical store (OPML is). Artifacts are
// live in the app — a dice roll re-rolls, a math pill recomputes — but a flat text
// file can't carry that behaviour, so each [[type:key]] token is replaced with the
// frozen result it currently shows. The export is a snapshot, not a round-trip.

// UXP-137: the frozen plain-text form of ONE artifact token — the value it currently shows,
// per type. Factored out of flattenArtifacts so the whole-doc flatten AND the per-pill "Freeze to
// text" action stay in lockstep (P1). Returns '' when the sidecar record is missing.
function frozenTokenText(type, key, node, varMap, rootNode = root, proseExport = false) {
  type = type.toLowerCase();
  // A frozen pill reads as the pill does: its result, never the recipe. In a paragraph export the
  // query also drops its search text and a reference its name, as they do on screen.
  const prose = proseExport && node?.type === 'para';
  if (type === 'grammar') {
    const g = node.grammar?.find(x => x.key === key); if (!g) return '';
    return g.result;
  }
  if (type === 'est') {
    const e = node.est?.find(x => x.key === key); if (!e) return '';
    const samples = sampleUncertain(e.expr, EST_N, e.seed, node, varMap);   // SR-7: resolve declared vars in export too
    // The export must show the SAME number as the pill, format included (#1115).
    const dist = samples ? formatDist(samples, e.fmt || null) : '#ERR';
    return dist;
  }
  if (type === 'seq') {
    const sq = node.seq?.find(x => x.key === key); if (!sq) return '';
    return `${sq.name}: ${seqDefString(sq)}`;
  }
  if (type === 'dice') {
    const d = node.dice?.find(x => x.key === key); if (!d) return '';
    return diceTotalStr(d);
  }
  if (type === 'markov') {
    const mk = node.markov?.find(x => x.key === key); if (!mk) return '';
    return mk.path.join(' → ');
  }
  if (type === 'query') {
    // #530: freeze to the same snapshot the pill shows — the query text and its current
    // matches (titles, capped with "+N more"), mirroring renderQueryPill's body. A live
    // embedded search can't survive in flat text, so a snapshot is the honest export.
    const q = node.query?.find(x => x.key === key); if (!q) return '';
    const expr = (q.expr || '').trim();
    if (!expr) return '(empty query)';
    const { rows, total, truncated } = queryRows(expr, rootNode, node.id);
    if (!total) return prose ? '(no matches)' : `${expr} → (no matches)`;
    const titles = rows.map(r => r.title).join(', ');
    const tail = `${titles}${truncated ? ` (+${total - rows.length} more)` : ''}`;
    return prose ? tail : `${expr} → ${tail}`;
  }
  if (type === 'math') {
    const m = node.math?.find(x => x.key === key); if (!m) return '';
    const scope = rootNode === root ? pillScopeAt(node, key, varMap) : varMap;   // #1657: the pill's own scope
    const fresh = evalMath(expandAggExpr(m.gen ? (m.rolled || m.expr) : m.expr, node, scope), scope);   // node → subtree aggregation freezes to its computed value
    // #946: export the SHOWN value (grouping + any per-pill format), so a lossy snapshot reads like
    // the pill ("$1,200.00"), matching what was on screen. Export is one-way, so grouping is safe here.
    // a live document freezes a failing pill to what the pill shows (#ERR, UXP-34), never its stale last-good value
    return fresh !== null ? formatMathDisplay(fresh, m.expr, rollupFmt(node, m.expr, m.fmt)) : rootNode === root ? '#ERR' : m.result;
  }
  // var: "name = value" for defining pills, or just "value" for display-only
  const rec = node.vars?.find(x => x.key === key);
  if (!rec) return '';
  // A DISTRIBUTION is deliberately not in the resolved map (it is not a number), so reading
  // varMap alone would freeze it as "?" in the exports, the freeze action and every displayText
  // sink (#952). Consult the sibling lane the way renderVarPill and vpRow do, and freeze to the SAME
  // shape the est arm above produces, so the two members of the estimate family export alike.
  // The separator is '≈', not '=': the frozen text must not claim a certainty the value lacks.
  const dRec = varDistRec(varMap, rec.name);
  if (dRec) {
    const samples = varDistDraw(dRec, EST_N, varMap);
    const dist = samples ? formatDist(samples, dRec.fmt || null) : '#ERR';   // #1115: same format as the pill
    return (rec.expr && !prose) ? `${rec.name} ≈ ${dist}` : dist;
  }
  // A CONTEST is the other var sub-kind whose value is not a plain number (#1571). The generic arm
  // below would freeze an ANONYMOUS one to " = ?" and a NAMED one to its bare margin, losing both
  // totals and the verdict. Same remedy as the distribution case above: read the sidecar lane rather
  // than the resolved map, and freeze to what the PILL shows. Not export-only: "Freeze to text"
  // writes this string into the live document.

  if (rec.versus) {
    const body = versusText(rec.versus);
    return (rec.name && !prose) ? `${rec.name} = ${body}` : body;
  }
  // #1657: positional, as the pill. A reference reads the vars at its token; a declaration reads its point's map
  // (its own value resolved there, props included). A foreign doc keeps the document-wide map.
  const val = (rootNode === root ? pillVarsAt(node, rec.expr ? null : key, varMap) : varMap)[(rec.name || '').toLowerCase()];
  const valStr = val !== undefined ? formatVarValue(val) : '?';
  return (rec.expr && !prose) ? `${rec.name} = ${valStr}` : valStr;
}

function flattenArtifacts(text, node, varMap, proseExport = false) {
  const flat = (text || '').replace(/\[\[(dice|markov|math|var|grammar|seq|est|query):([a-z0-9]+)\]\]/gi,
    (_, type, key) => frozenTokenText(type, key, node, varMap, root, proseExport));   // #925f: para export → result-only
  // progress cookies freeze to their computed tally in a one-way snapshot (UXP-159: honor the depth scope)
  const cooked = flat.replace(/\[(\/|%)(self|children|subtree|\d+)?\]/g, (m, k, scope) => {
    const depth = scope === undefined ? 1 : resolveScopeDepth(scope);
    if (depth === null) return m;
    const { done, total } = progressCount(node, allSequences(), depth);
    return formatProgressCookie(k === '%' ? 'pct' : 'frac', done, total);
  });
  // progress clocks freeze to their ring + count string ("◑ 3/6"), export-safe unicode like
  // the sparkline; an out-of-bounds token stays literal (parseClock → null). #646.
  const clocked = cooked.replace(CLOCK_RE, (m, d, t) => {
    const pc = parseClock(d, t);
    if (!pc) return m;
    const done = pc.computed ? clockFillFor(node, pc.total) : pc.done;   // computed freezes to its live tally
    return formatClock(done, pc.total);
  });
  // meters freeze to their bar + count string ("██████░░ 8/12"), resolved against the node;
  // an unresolvable one freezes to the {meter?} marker like the render. #648
  const metered = clocked.replace(/\{meter\s*:\s*(?:[^{}]|\{[^{}]*\})*\}/gi, (m) => {
    const r = resolveMeter(node, parseMeter(m.slice(1, -1)));
    return r ? formatMeter(r.value, r.max) : '{meter?}';
  });
  return flattenSpoilers(metered);
}

// A one-way export can't conceal, so a spoiler line ">! text" exports as "(spoiler) text"
// (the reader is warned, the marker is gone). Pure + testable; run after pill/cookie
// flattening so any pills inside the line are already resolved. #645.
function flattenSpoilers(text) {
  return (text || '').split('\n')
    .map(l => { const m = l.match(SPOILER_RE); return m ? `(spoiler) ${m[1]}` : l; })
    .join('\n');
}

// Strip the inline markdown emphasis markers for a clean plain-text rendering.
function stripInlineMd(s) {
  return (s || '')
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')   // image -> alt text
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)') // link -> text (url)
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/\+\+([^+]+)\+\+/g, '$1')
    .replace(/==([^=]+)==/g, '$1')
    .replace(/~~([^~]+)~~/g, '$1')
    .replace(/`([^`]+)`/g, '$1');
}
