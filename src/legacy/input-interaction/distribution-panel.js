// ─── distribution peek (the 2026-08 panel: "show me the odds of this pill") ───────────────────────
// A read-only panel that runs a generator pill N=1000 times and shows the distribution: a histogram for
// dice (numeric), a frequency table for a deck/grammar (categorical). Nothing persists unless the user
// hits "Insert as points" (static text). Reuses the estimate lane's sampler viz + the pure distReadout
// core. Sampling runs under withHostScope so a nested {roll:}/var resolves against the pill's own point,
// exactly as a live re-roll does.
const DIST_PANEL_ICON = { fa:'fa-solid fa-wave-square', fb:'📊' };
function distPillDef(node, kind, key) {
  if (kind === 'dice')    { const d = (node.dice || []).find(x => x.key === key);    return d && { def:{ expr:d.expr }, label:d.expr }; }
  if (kind === 'grammar') { const g = (node.grammar || []).find(x => x.key === key); return g && { def:{ def:g.def, origin:g.origin }, label:g.origin || 'this generator' }; }
  if (kind === 'deck')    { const g = (node.grammar || []).find(x => x.key === key); return g && { def:{ mode:g.mode, items:g.items, count:g.count }, label:(g.items || []).join(' | ') }; }
  return null;
}
// #1297: generate a run of dated to-do points at a fixed interval; the batch series the recurring-task
// roll-forward (#462) can't make (that advances ONE task on completion): "plant lettuce every 14 days,
// Apr–Sep" becomes a real set of dated to-dos that show in the Agenda.
// Generation feeding dated structure (engine-1): it inserts points, nothing more, no reminders, no
// backend (the planner half stays out, per product-identity). dateSeries is the pure, capped core.
function dateSeries(startEp, stepDays, endEp, cap = 366) {
  const s = Math.round(Number(startEp)), e = Math.round(Number(endEp)), step = Math.round(Number(stepDays));
  if (![s, e, step].every(Number.isFinite) || step < 1 || e < s) return [];
  const out = [];
  for (let d = s; d <= e && out.length < cap; d += step) out.push(d);
  return out;
}
// Insert the schedule: a parent point over one dated to-do per date. Mirrors insertDistAsPoints'
// insert mechanics (undo / splice after the node / reindex / render); each child's due is a real
// date prop via setDateProp, so it lands in the Agenda exactly like a hand-set deadline.
function insertDateSeriesPoints(node, label, stepDays, epochs) {
  if (!epochs.length) return;
  pushUndo();
  const parent = mkNode(`${label} (every ${stepDays} day${stepDays === 1 ? '' : 's'}, ${epochs.length} dates)`); parent.type = 'ul';
  for (const ep of epochs) {
    const cn = mkNode('- [ ] ' + label); cn.type = deriveTypeFromText(cn.text) || 'todo';
    setDateProp(cn, 'due', formatEpochDays(ep));
    parent.children.push(cn);
  }
  const par = parentMap.get(node.id) || root;
  const idx = (par.children || []).indexOf(node);
  par.children.splice(idx < 0 ? par.children.length : idx + 1, 0, parent);
  buildIndex(root, null); markDirty(); render();
  focusNode(parent.id);
  flashHint(`Added a schedule of ${ptsLabel(countPoints(parent) - 1)}.`);
}
// The dialog: what repeats, from when, how often, until when. Dates parse through parseDueDate (so
// "today", "today+90", a weekday name and ISO all work); the count is capped in dateSeries. Rejects
// bad input visibly (P4), never a silent empty insert.
function openDateSeriesDialog(nodeId) {
  const node = nodeById(nodeId); if (!node) return;
  openInsertDialog({
    icon: { fa:'fa-solid fa-calendar-days', fb:'🗓' },
    title: 'Repeating dates',
    guideId: 'dates',
    draftKey: 'series:' + nodeId,
    submitLabel: 'Generate',
    fields: [
      { key: 'label', label: 'What repeats', required: true, placeholder: 'e.g. Plant lettuce' },
      { key: 'start', label: 'Start date', required: true, value: formatEpochDays(dueDateToday()), placeholder: 'today or 2026-04-01' },
      { key: 'every', label: 'Every (days)', required: true, value: '14' },
      { key: 'until', label: 'Until (last date on or before)', required: true, placeholder: '2026-09-01' },
    ],
    onSubmit: vals => {
      const start = parseDueDate((vals.start || '').trim());
      const end = parseDueDate((vals.until || '').trim());
      const step = Math.round(Number(vals.every));
      if (start === null) { flashError('Start date not understood: ' + (vals.start || '')); return; }
      if (end === null) { flashError('End date not understood: ' + (vals.until || '')); return; }
      if (!Number.isFinite(step) || step < 1) { flashError('“Every” must be a whole number of days (1 or more).'); return; }
      const eps = dateSeries(start, step, end);
      if (!eps.length) { flashError('That makes no dates. Is the end date before the start?'); return; }
      insertDateSeriesPoints(node, (vals.label || 'Task').trim() || 'Task', step, eps);
    },
  });
}
function insertDistAsPoints(node, label, outcomes) {
  const r = distReadout(outcomes);
  const lines = [];
  if (r.kind === 'numeric') {
    lines.push(`mean ${estNumFmt(r.mean)}, range ${estNumFmt(r.min)} to ${estNumFmt(r.max)}`);
    if (r.discrete && r.bars) for (const b of r.bars) lines.push(`${b.value}: ${b.pct.toFixed(1)}%`);
  } else if (r.kind === 'categorical') {
    for (const row of r.rows) lines.push(`${row.outcome || '(empty)'}: ${row.pct.toFixed(1)}% (${row.count})`);
    if (r.moreKinds > 0) lines.push(`and ${r.moreKinds} more`);
  } else return;
  pushUndo();
  const parent = mkNode(`Odds of ${label} (${outcomes.length} trials)`); parent.type = 'ul';
  for (const l of lines) { const cn = mkNode(l); cn.type = 'ul'; parent.children.push(cn); }
  const par = parentMap.get(node.id) || root;
  const idx = (par.children || []).indexOf(node);
  par.children.splice(idx < 0 ? par.children.length : idx + 1, 0, parent);
  buildIndex(root, null); markDirty(); render();
  focusNode(parent.id);
  flashHint(`Inserted the odds as ${ptsLabel(countPoints(parent))}.`);
}
function openDistributionPanel(node, kind, key) {
  const info = distPillDef(node, kind, key);
  if (!info) return;
  const N = EST_N;
  let outcomes = [];
  const resample = () => { outcomes = withHostScope(node, () => sampleGenerator(kind, info.def, N, { vars: collectVars() })) || []; };
  resample();
  const shell = openDialogShell({ icon: DIST_PANEL_ICON, title: 'Distribution', ariaLabel: 'Distribution of ' + info.label });
  const sub = document.createElement('p');
  sub.className = 'io-lede';
  sub.textContent = `${info.label} · ${N.toLocaleString()} trials`;
  ioCard.appendChild(sub);
  const area = document.createElement('div'); area.setAttribute('aria-live', 'off'); ioCard.appendChild(area);
  const barRow = (label, fillPct, extra) => {
    const row = document.createElement('div'); row.style.cssText = 'display:flex;align-items:center;gap:8px;margin:3px 0;font-size:var(--fs-md)';
    const lb = document.createElement('span'); lb.textContent = label;
    lb.style.cssText = 'flex:0 0 auto;min-width:52px;max-width:190px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-variant-numeric:tabular-nums';
    const track = document.createElement('div'); track.style.cssText = 'flex:1 1 auto;height:14px;background:color-mix(in srgb,var(--fg) 8%,transparent);border-radius:var(--r-xs);overflow:hidden';
    const fill = document.createElement('div'); fill.style.cssText = `height:100%;width:${Math.max(1, fillPct).toFixed(1)}%;background:var(--acc)`;
    track.appendChild(fill);
    const pc = document.createElement('span'); pc.textContent = extra;
    pc.style.cssText = 'flex:0 0 auto;min-width:78px;text-align:right;color:var(--muted);font-variant-numeric:tabular-nums';
    row.append(lb, track, pc); return row;
  };
  const paint = () => {
    area.innerHTML = '';
    const r = distReadout(outcomes);
    if (r.kind === 'empty') { const p = document.createElement('p'); p.style.cssText = 'color:var(--muted)'; p.textContent = 'Nothing to sample here yet.'; area.appendChild(p); return; }
    if (r.kind === 'numeric') {
      const head = document.createElement('div'); head.style.cssText = 'font-weight:600;margin-bottom:8px;font-variant-numeric:tabular-nums';
      head.textContent = `mean ${estNumFmt(r.mean)} · range ${estNumFmt(r.min)}–${estNumFmt(r.max)} · p5–p95 ${estNumFmt(r.p5)}–${estNumFmt(r.p95)}`;
      area.appendChild(head);
      if (r.discrete && r.bars) {
        const maxPct = Math.max(...r.bars.map(b => b.pct), 1);
        for (const b of r.bars) area.appendChild(barRow(String(b.value), b.pct / maxPct * 100, `${b.pct.toFixed(1)}%`));
      } else {
        const sp = document.createElement('div'); sp.className = 'dist-curve'; sp.innerHTML = distCurveSvg(outcomes); area.appendChild(sp);
      }
      const cf = document.createElement('div'); cf.style.cssText = 'margin-top:14px;display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:var(--fs-md)';
      const lbl = document.createElement('label'); lbl.textContent = 'Chance vs threshold'; lbl.setAttribute('for', 'dist-chance');
      const inp = document.createElement('input'); inp.type = 'number'; inp.id = 'dist-chance'; inp.className = 'props-input'; inp.value = String(Math.round(r.p50));
      inp.style.width = '80px'; inp.spellcheck = false;
      const outEl = document.createElement('span'); outEl.style.cssText = 'font-weight:600;color:var(--acc);font-variant-numeric:tabular-nums';
      const upd = () => { const t = Number(inp.value); const ge = distChanceAtLeast(outcomes, t), le = distChanceAtMost(outcomes, t);
        outEl.textContent = (ge == null) ? '' : `at least ${inp.value}: ${ge.toFixed(1)}%   ·   at most ${inp.value}: ${le.toFixed(1)}%`; };
      inp.addEventListener('input', upd);
      cf.append(lbl, inp, outEl); area.appendChild(cf); upd();
    } else {
      const maxPct = Math.max(...r.rows.map(x => x.pct), 1);
      for (const row of r.rows) area.appendChild(barRow(row.outcome || '(empty)', row.pct / maxPct * 100, `${row.pct.toFixed(1)}% (${row.count})`));
      if (r.moreKinds > 0) { const mo = document.createElement('p'); mo.style.cssText = 'color:var(--muted);font-size:var(--fs-sm);margin-top:8px'; mo.textContent = `and ${r.moreKinds} more outcome${r.moreKinds === 1 ? '' : 's'} below the top ${DIST_BAR_MAX}`; area.appendChild(mo); }
    }
  };
  paint();
  shell.mountFooter([
    { key:'close', role:'dismiss', label:'Close' },
    { key:'resample', role:'neutral', label:'Re-sample', onClick: () => { resample(); paint(); } },
    { key:'insert', role:'commit', label:'Insert as points', onClick: () => { const o = outcomes; closeIo(); insertDistAsPoints(node, info.label, o); } },
  ]);
}
