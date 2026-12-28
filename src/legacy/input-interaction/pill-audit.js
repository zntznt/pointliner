
const AUDIT_ICON = { fa:'fa-solid fa-magnifying-glass', fb:'🔎' };
// #1284 "explain this number": the read-only audit for a child-rollup math pill. Shows the formula and result, every row that contributed with its value, and LOUDLY every
// row in scope silently left out because it has no numeric value for the property — the silent-wrong-
// total. No state; reuses the shared dialog shell like the distribution panel. Offered only when
// auditAgg returns a breakdown (a bare sum|avg|count|min|max rollup), so a plain math pill never shows it.
function openPillAudit(node, key) {
  const m = (node.math || []).find(x => x.key === key);
  if (!m) return;
  const a = auditAgg(node, m.expr);
  if (!a) return;
  const shell = openDialogShell({ icon: AUDIT_ICON, title: 'Explain this number', ariaLabel: `What ${a.fn}(${a.prop}) is counting` });
  const shown = rollupFmt(node, m.expr, m.fmt);   // #1666: an h:mm column explains in h:mm, row by row
  const fmtN = v => shown?.time ? formatDuration(Number(v)) : Number(v).toLocaleString(undefined, { maximumFractionDigits: 6 });

  const head = document.createElement('div');
  head.style.cssText = 'font-weight:600;margin:-2px 0 8px;font-variant-numeric:tabular-nums;overflow-wrap:anywhere';
  head.textContent = `${a.fn}(${a.prop}) = ${formatMathDisplay(a.result, m.expr, shown)}`;
  ioCard.appendChild(head);

  const scopeWord = a.depth === Infinity ? 'the whole subtree' : a.depth === 1 ? 'the rows directly below' : `${a.depth} levels down`;
  const sub = document.createElement('p');
  sub.className = 'io-lede';
  sub.textContent = a.fn === 'count'
    ? `Counting the points in ${scopeWord} that carry a numeric ${a.prop}.`
    : `${a.fn} over the ${a.prop} of ${scopeWord}.`;
  ioCard.appendChild(sub);

  const list = document.createElement('div');
  list.style.cssText = 'display:flex;flex-direction:column;max-height:44vh;overflow:auto';
  const line = (title, val, cls) => {
    const r = document.createElement('div');
    r.style.cssText = 'display:flex;gap:10px;justify-content:space-between;font-size:var(--fs-md);padding:3px 0;border-bottom:1px solid color-mix(in srgb,var(--fg) 6%,transparent)';
    const t = document.createElement('span'); t.textContent = title;
    t.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap' + (cls === 'muted' ? ';color:var(--muted)' : '');
    const v = document.createElement('span'); v.textContent = val;
    v.style.cssText = 'flex:0 0 auto;font-variant-numeric:tabular-nums' + (cls === 'bad' ? ';color:var(--bad)' : '');
    r.append(t, v); return r;
  };
  for (const c of a.contributors) list.appendChild(line(c.title, a.fn === 'count' ? '✓' : fmtN(c.value)));
  if (!a.contributors.length) { const p = document.createElement('p'); p.style.cssText = 'color:var(--muted);font-size:var(--fs-md)'; p.textContent = `No point below carries a numeric ${a.prop} yet.`; list.appendChild(p); }
  ioCard.appendChild(list);

  if (a.fn !== 'count' && a.contributors.length) {
    const foot = document.createElement('div');
    foot.style.cssText = 'display:flex;justify-content:space-between;font-weight:600;margin-top:8px;font-variant-numeric:tabular-nums';
    const lbl = document.createElement('span'); lbl.textContent = a.fn === 'avg' ? 'Average' : a.fn === 'min' ? 'Lowest' : a.fn === 'max' ? 'Highest' : 'Total';
    const val = document.createElement('span'); val.textContent = formatMathDisplay(a.result, m.expr, shown);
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
      const t = document.createElement('span'); t.textContent = mr.title; t.style.cssText = 'overflow:hidden;text-overflow:ellipsis;white-space:nowrap';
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
