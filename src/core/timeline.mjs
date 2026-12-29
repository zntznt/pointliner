// ── timeline (#516: recognition-by-time) ──────────────────────────────────────
// A chronological narrative of every dated point across the WHOLE date range,
// grouped by month, so a long campaign or notebook is browsable by time ("that
// was around when the war started") instead of only by an exact date search. This
// is distinct from the agenda's Gantt, which is a near-term task scheduler: the
// timeline spans the full archive and reads as history, not a work plan.
//
// Pure + Node-testable: consumes the collectDueDates() items and a `monthOf(epoch)`
// callback that returns { key, label, sort } under the ACTIVE calendar (so a
// fictional calendar's months and years drive the grouping without this core
// touching activeCalendar). Returns chronological month groups, each with its
// items in date order:
//   [{ key, label, sort, items: [ {…item, epochDay} ] }]  sorted by `sort` asc.
function timelineModel(items, monthOf) {
  const groups = new Map();   // key -> { key, label, sort, items:[] }
  for (const it of (items || [])) {
    const ep = it.epochDay;
    if (ep == null || !Number.isFinite(ep)) continue;   // undated / garbage epoch → skip
    // #653: monthOf receives the whole item so a coexistence-aware caller can group each row under
    // its OWN calendar (in-world months and Gregorian months on separate axes, never merged).
    const m = monthOf(ep, it);
    let g = groups.get(m.key);
    if (!g) { g = { key: m.key, label: m.label, sort: m.sort, items: [] }; groups.set(m.key, g); }
    g.items.push(it);
  }
  const out = [...groups.values()];
  out.sort((a, b) => a.sort - b.sort);
  // within a month, order by the point's own date, then done sinks under active
  for (const g of out) g.items.sort((a, b) => (a.epochDay - b.epochDay) || ((a.done ? 1 : 0) - (b.done ? 1 : 0)));
  return out;
}
export { timelineModel };
