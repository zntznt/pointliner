
const AUDIT_ICON = { fa:'fa-solid fa-magnifying-glass', fb:'🔎' };
// Resolve contributors only when the user asks. A formula may include more than
// one operation: explain the selected reducer, never present it as the whole result.
function openPillAudit(node, key) {
  const m = (node.math || []).find(x => x.key === key);
  if (!m) return;
  const a = auditAgg(node, m.expr);
  if (!a) return;
  const term = a.term || a.fn + '(' + a.prop + ')';
  const compound = foldAggCase(m.expr.trim()) !== foldAggCase(term.trim());
  const shell = openDialogShell({ icon: AUDIT_ICON, title: 'Explain this number', ariaLabel: `Explain ${term}` });
  const shown = rollupFmt(node, term, compound ? undefined : m.fmt);   // #1666: an h:mm column explains in h:mm, row by row
  const fmtN = v => shown?.time ? formatDuration(Number(v)) : Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

  const result = Number.isFinite(a.result) ? formatMathDisplay(a.result, term, shown) : '—';
  const head = document.createElement('div');
  head.style.cssText = 'font-weight:600;margin:-2px 0 8px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere';
  head.textContent = `${compound ? 'Part of the formula: ' : ''}${term} = ${result}`;
  ioCard.appendChild(head);

  const scopeWord = a.depth === Infinity ? 'the whole subtree' : a.depth === 1 ? 'the rows directly below' : `${a.depth} levels down`;
  const sub = document.createElement('p');
  sub.className = 'io-lede';
  const scope = {
    self: 'This point only. Property totals count descendants, so this scope includes none.',
    document: 'This document.',
    folder: workspaceIndex?.roots ? 'This document live, other documents as saved.' : 'This document only — no folder connected.',
    search: 'Matching points below this point.',
  };
  sub.textContent = scope[a.scopeLabel] || (a.fn === 'count'
    ? `Counting the points in ${scopeWord} that carry a numeric ${a.prop}.`
    : `${a.fn} over the ${a.prop} of ${scopeWord}.`);
  const n = a.contributors.length;
  if (n) sub.textContent += ` ${n} point${n === 1 ? '' : 's'} counted.`;
  ioCard.appendChild(sub);

  const list = document.createElement('div');
  list.style.cssText = 'display:flex;flex-direction:column;max-height:44vh;overflow:auto';
  const rowLabel = row => {
    if (!row.source || !workspaceIndex?.roots) return row.title;
    return row.title + ' · ' + (row.live ? 'This document' : row.source + ' (saved)');
  };
  const line = (title, val, cls) => {
    const r = document.createElement('div');
    r.style.cssText = 'display:flex;gap:10px;justify-content:space-between;font-size:var(--fs-md);padding:3px 0;border-bottom:1px solid color-mix(in srgb,var(--fg) 6%,transparent)';
    const t = document.createElement('span'); t.textContent = title;
    t.style.cssText = 'min-width:0;overflow-wrap:anywhere' + (cls === 'muted' ? ';color:var(--muted)' : '');
    const v = document.createElement('span'); v.textContent = val;
    v.style.cssText = 'flex:0 0 auto;font-variant-numeric:tabular-nums' + (cls === 'bad' ? ';color:var(--bad)' : '');
    r.append(t, v); return r;
  };
  for (const c of a.contributors) list.appendChild(line(rowLabel(c), a.fn === 'count' ? '✓' : fmtN(c.value)));
  if (!n) {
    const p = document.createElement('p');
    p.style.cssText = 'color:var(--muted);font-size:var(--fs-md)';
    p.textContent = a.missing.length ? `No numeric values for ${a.prop}.` : 'No points matched in this scope.';
    list.appendChild(p);
  }
  ioCard.appendChild(list);

  if (a.fn !== 'count' && a.contributors.length) {
    const foot = document.createElement('div');
    foot.style.cssText = 'display:flex;justify-content:space-between;font-weight:600;margin-top:8px;font-variant-numeric:tabular-nums';
    const lbl = document.createElement('span'); lbl.textContent = a.fn === 'avg' ? 'Average' : a.fn === 'min' ? 'Lowest' : a.fn === 'max' ? 'Highest' : 'Total';
    const val = document.createElement('span'); val.textContent = result;
    foot.append(lbl, val); ioCard.appendChild(foot);
  }

  if (a.missing.length) {
    const warn = document.createElement('div');
    warn.style.cssText = 'margin-top:14px;padding:9px 12px;border-radius:var(--r-sm);background:color-mix(in srgb,var(--bad) 12%,transparent);font-size:var(--fs-md)';
    const h = document.createElement('div'); h.style.cssText = 'font-weight:600;margin-bottom:3px;color:var(--bad)';
    h.textContent = `${a.missing.length} point${a.missing.length === 1 ? '' : 's'} here ${a.missing.length === 1 ? 'is' : 'are'} not counted`;
    warn.appendChild(h);
    for (const mr of a.missing) {
      const l = document.createElement('div'); l.style.cssText = 'display:flex;justify-content:space-between;gap:10px;color:var(--muted);padding:1px 0';
      const t = document.createElement('span'); t.textContent = rowLabel(mr); t.style.cssText = 'min-width:0;overflow-wrap:anywhere';
      // #1284: name the AMOUNT a scope-excluded point is hiding, not just that it has none itself.
      const note = auditHiddenNote(mr.hidden);
      const w = document.createElement('span'); w.textContent = note ? mr.reason + ', ' + note : mr.reason;
      w.style.cssText = 'flex:0 0 auto';
      if (note) w.style.color = 'var(--bad)';   // the misleading half is the one worth the loud colour
      l.append(t, w); warn.appendChild(l);
    }
    // #1284: and name the fix, in the same words the empty-rollup tip uses (P1: one widener, one
    // phrasing). Only when something is actually hidden — a genuinely unpriced row needs a value,
    // not a wider scope.
    if (a.hiddenTotal) {
      const fix = document.createElement('div');
      fix.style.cssText = 'margin-top:6px;color:var(--muted)';
      fix.textContent = `Add ", subtree" to include every level below (like ${a.fn}(${a.prop}, subtree)).`;
      warn.appendChild(fix);
    }
    ioCard.appendChild(warn);
  }
  shell.mountFooter([{ key:'close', role:'dismiss', label:'Close' }]);
}
