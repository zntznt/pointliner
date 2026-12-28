
// Deterministic force-directed layout (Fruchterman-Reingold, seeded). PURE: the same
// model always lays out to the same coordinates, because the initial placement is a
// hash of each node id (never Math.random, which is unavailable in the test realm and
// would break resume anyway), and the simulation runs a FIXED iteration count. Returns
// a Map(id -> {x,y}) inside [0,width]×[0,height] with a small margin. Node ids drive
// the seed, so adding a node shifts only local positions, not the whole board.
// Groups that share no link would only push each other into opposite corners, so each gets its own
// share of the canvas, by size, and is laid out inside it. Returns [{ nodes, edges }], largest first.
function graphComponents(model) {
  const up = new Map(model.nodes.map(n => [n.id, n.id]));
  const top = id => { while (up.get(id) !== id) id = up.get(id); return id; };
  for (const e of model.edges) if (up.has(e.a) && up.has(e.b)) up.set(top(e.a), top(e.b));
  const by = new Map();
  for (const n of model.nodes) { const t = top(n.id); if (!by.has(t)) by.set(t, { nodes: [], edges: [] }); by.get(t).nodes.push(n); }
  for (const e of model.edges) if (up.has(e.a) && up.has(e.b)) by.get(top(e.a)).edges.push(e);
  return [...by.values()].sort((a, b) => b.nodes.length - a.nodes.length);
}
// Cut a box into one cell per weight, always across its longer side. `weights` come largest first.
function splitBox(weights, box) {
  if (weights.length < 2) return [box];
  const total = weights.reduce((s, w) => s + w, 0);
  let n = 1, sum = weights[0];
  while (n < weights.length - 1 && sum + weights[n] <= total / 2) sum += weights[n++];
  const f = sum / total, wide = box.w >= box.h;
  const a = wide ? { ...box, w: box.w * f } : { ...box, h: box.h * f };
  const b = wide ? { ...box, x: box.x + a.w, w: box.w - a.w } : { ...box, y: box.y + a.h, h: box.h - a.h };
  return [...splitBox(weights.slice(0, n), a), ...splitBox(weights.slice(n), b)];
}
function graphLayout(model, opts = {}) {
  const width = opts.width || 800, height = opts.height || 600;
  const margin = opts.margin ?? 24;
  const iters = opts.iterations || 300;
  const nodes = model?.nodes || [], edges = model?.edges || [];
  const pos = new Map();
  if (!nodes.length) return pos;
  const groups = graphComponents(model);
  if (groups.length > 1) {
    const inner = { x: margin, y: margin, w: Math.max(width - 2 * margin, 1), h: Math.max(height - 2 * margin, 1) };
    splitBox(groups.map(g => g.nodes.length + 1), inner).forEach((c, i) => {
      const pad = Math.min(GRAPH_MIN_SEP, c.w / 4, c.h / 4);
      for (const [id, p] of graphLayout(groups[i], { ...opts, width: c.w, height: c.h, margin: pad })) pos.set(id, { x: c.x + p.x, y: c.y + p.y });
    });
    return relaxSeparation(pos, GRAPH_MIN_SEP, width, height, margin);
  }
  // seed: a stable hash of the id → an angle+radius on a spiral, so initial placement
  // is deterministic and spread out (not all stacked at one point).
  const hash = s => { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; };
  const cx = width / 2, cy = height / 2;
  nodes.forEach((n, i) => {
    const h = hash(n.id);
    const ang = (h % 1000) / 1000 * Math.PI * 2;
    const rad = (0.15 + ((h >>> 10) % 1000) / 1000 * 0.35) * Math.min(width, height);
    pos.set(n.id, { x: cx + Math.cos(ang) * rad, y: cy + Math.sin(ang) * rad });
  });
  if (nodes.length === 1) { pos.set(nodes[0].id, { x: cx, y: cy }); return clampPositions(pos, width, height, margin); }
  const area = width * height;
  const k = Math.sqrt(area / nodes.length) * 0.75;     // ideal edge length
  const k2 = k * k;
  let temp = Math.min(width, height) / 8;               // cooling schedule
  const cool = temp / (iters + 1);
  const disp = new Map(nodes.map(n => [n.id, { x: 0, y: 0 }]));
  for (let it = 0; it < iters; it++) {
    for (const n of nodes) disp.set(n.id, { x: 0, y: 0 });
    // repulsion (every pair pushes apart)
    for (let i = 0; i < nodes.length; i++) {
      const pi = pos.get(nodes[i].id);
      for (let j = i + 1; j < nodes.length; j++) {
        const pj = pos.get(nodes[j].id);
        let dx = pi.x - pj.x, dy = pi.y - pj.y;
        let d2 = dx * dx + dy * dy;
        if (d2 < 0.01) { dx = ((hash(nodes[i].id + nodes[j].id) % 100) - 50) / 100; dy = ((hash(nodes[j].id + nodes[i].id) % 100) - 50) / 100; d2 = dx * dx + dy * dy || 0.01; }
        const f = k2 / d2;                               // repulsive force ~ k^2 / d
        const di = disp.get(nodes[i].id), dj = disp.get(nodes[j].id);
        di.x += dx * f; di.y += dy * f;
        dj.x -= dx * f; dj.y -= dy * f;
      }
    }
    // attraction along edges (a spring pulls linked nodes together)
    for (const e of edges) {
      const pa = pos.get(e.a), pb = pos.get(e.b);
      if (!pa || !pb) continue;
      const dx = pa.x - pb.x, dy = pa.y - pb.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 0.01;
      const f = (dist * dist) / k;                       // attractive force ~ d^2 / k
      const ux = dx / dist, uy = dy / dist;
      const da = disp.get(e.a), db = disp.get(e.b);
      da.x -= ux * f; da.y -= uy * f;
      db.x += ux * f; db.y += uy * f;
    }
    // weak gravity toward center: without it, DISCONNECTED components (a doc with several
    // unlinked clusters) drift to opposite corners under pure repulsion and waste the canvas.
    // A gentle pull keeps every cluster on screen without collapsing the layout's shape.
    for (const n of nodes) {
      const p = pos.get(n.id), d = disp.get(n.id);
      d.x += (cx - p.x) * 0.04;
      d.y += (cy - p.y) * 0.04;
    }
    // integrate, capped by temperature, then cool
    for (const n of nodes) {
      const p = pos.get(n.id), d = disp.get(n.id);
      const dl = Math.sqrt(d.x * d.x + d.y * d.y) || 0.01;
      p.x += (d.x / dl) * Math.min(dl, temp);
      p.y += (d.y / dl) * Math.min(dl, temp);
    }
    temp = Math.max(temp - cool, 1);
  }
  // UXP-243: separation AFTER the fit, not before. clampPositions rescales every point to fill the
  // box, so any separation won before it would be squeezed straight back out by the rescale.
  return relaxSeparation(clampPositions(pos, width, height, margin), GRAPH_MIN_SEP, width, height, margin);
}

// UXP-243: the tap floor, and the separation the layout aims for so the floor actually fits.
// A node's hit area can only grow as far as its nearest neighbour allows, so the two are one fix.
const GRAPH_TAP_MIN = 24;                   // WCAG 2.2, ux-definition-of-done.md §3
const GRAPH_MIN_SEP = GRAPH_TAP_MIN + 2;    // +2 so two 24px targets clear with a gutter between

// id -> distance to the closest OTHER node. O(n²), the same order as the layout's own repulsion
// pass, and only ever run once per render.
function nearestDistances(pos) {
  const ids = [...pos.keys()];
  const out = new Map();
  for (let i = 0; i < ids.length; i++) {
    const p = pos.get(ids[i]);
    let best = Infinity;
    for (let j = 0; j < ids.length; j++) {
      if (i === j) continue;
      const q = pos.get(ids[j]);
      const d = Math.hypot(p.x - q.x, p.y - q.y);
      if (d < best) best = d;
    }
    out.set(ids[i], best);
  }
  return out;
}

// Push apart any pair closer than minDist, a few bounded rounds, re-clamped into the box each time.
// Deterministic (no randomness — coincident points split on a fixed parity), so graphLayout stays
// seeded and its determinism pin keeps holding.
//
// BEST EFFORT by construction: a crowded canvas cannot separate every pair, and staying on screen
// matters more than winning the last pixel, so the box clamp is applied last and is allowed to undo
// a push. tapRadius is what keeps that honest — it clamps the hit area to the gap that ACTUALLY
// exists rather than the one this pass hoped for.
function relaxSeparation(pos, minDist, width, height, margin, rounds = 12) {
  const ids = [...pos.keys()];
  if (ids.length < 2 || !(minDist > 0)) return pos;
  const loX = margin, hiX = Math.max(margin, width - margin);
  const loY = margin, hiY = Math.max(margin, height - margin);
  for (let r = 0; r < rounds; r++) {
    let moved = false;
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const a = pos.get(ids[i]), b = pos.get(ids[j]);
        let dx = b.x - a.x, dy = b.y - a.y;
        let d = Math.hypot(dx, dy);
        if (d >= minDist) continue;
        if (d < 1e-6) { dx = (i + j) % 2 ? 1 : 0; dy = (i + j) % 2 ? 0 : 1; d = 1; }
        const push = (minDist - d) / 2, ux = dx / d, uy = dy / d;
        a.x -= ux * push; a.y -= uy * push;
        b.x += ux * push; b.y += uy * push;
        moved = true;
      }
    }
    for (const id of ids) {
      const p = pos.get(id);
      p.x = Math.min(hiX, Math.max(loX, p.x));
      p.y = Math.min(hiY, Math.max(loY, p.y));
    }
    if (!moved) break;
  }
  return pos;
}

// Where each graph label goes: eight slots around its dot, busiest dots first, the first slot that
// clears every dot, every placed label and the canvas edge, preferring one no edge runs through.
// null = no slot is free, so the label waits for hover or focus. `items` are { id, x, y, r, w } with w
// the measured text width; `edges` are { x1, y1, x2, y2 }. Pure.
function placeGraphLabels(items, edges, width, height, textH = 14, gap = 6) {
  const hits = (a, b) => Math.min(a.r, b.r) > Math.max(a.l, b.l) && Math.min(a.b, b.b) > Math.max(a.t, b.t);
  const crosses = (b, e) => {   // Liang-Barsky: does the segment enter the box
    const dx = e.x2 - e.x1, dy = e.y2 - e.y1;
    let t0 = 0, t1 = 1;
    for (const [p, q] of [[-dx, e.x1 - b.l], [dx, b.r - e.x1], [-dy, e.y1 - b.t], [dy, b.b - e.y1]]) {
      if (!p) { if (q < 0) return false; continue; }
      if (p < 0) t0 = Math.max(t0, q / p); else t1 = Math.min(t1, q / p);
      if (t0 > t1) return false;
    }
    return true;
  };
  const dots = items.map(o => ({ id: o.id, l: o.x - o.r - 2, r: o.x + o.r + 2, t: o.y - o.r - 2, b: o.y + o.r + 2 }));
  const placed = [], out = new Map();
  for (const o of [...items].sort((a, b) => b.r - a.r || (a.id < b.id ? -1 : 1))) {
    const s = o.r + gap, v = s + textH / 2, d = o.r * .7 + gap;
    const slots = [['start', s, 0], ['end', -s, 0], ['middle', 0, v], ['middle', 0, -v],
      ['start', d, d + 3], ['start', d, -d - 3], ['end', -d, d + 3], ['end', -d, -d - 3]];
    let best = null;
    slots.forEach(([anchor, x, y], i) => {
      const l = o.x + x - (anchor === 'end' ? o.w : anchor === 'middle' ? o.w / 2 : 0);
      const box = { l: l - 2, r: l + o.w + 2, t: o.y + y - textH / 2, b: o.y + y + textH / 2 };
      if (box.l < 8 || box.r > width - 8 || box.t < 8 || box.b > height - 8) return;
      if (placed.some(q => hits(box, q)) || dots.some(q => q.id !== o.id && hits(box, q))) return;
      const cost = edges.filter(e => crosses(box, e)).length * 10 + i;
      if (!best || cost < best.cost) best = { cost, anchor, x, y, box };
    });
    if (best) placed.push(best.box);
    out.set(o.id, best && { anchor: best.anchor, x: best.x, y: best.y });
  }
  return out;
}

// The radius a node's invisible hit circle can take without stealing its neighbour's tap: the floor,
// clamped by half the real gap (less a 1px gutter), and never SMALLER than the dot you can already
// see — a crowded pair keeps the target it has rather than being made worse by the clamp.
function tapRadius(visualR, nearestDist, floor = GRAPH_TAP_MIN / 2) {
  const v = Number.isFinite(visualR) && visualR > 0 ? visualR : 0;
  if (!Number.isFinite(nearestDist)) return Math.max(v, floor);   // a lone node has no neighbour
  return Math.max(v, Math.min(floor, nearestDist / 2 - 1));
}

// ─── UXP-249: the tap-floor guard ─────────────────────────────────────────────────────────────
// Catches a NEW control under the 24px floor (UXP-248 fixed nine by name). The floor is properly checkable only by hit-testing the running app (the guardrail lets
// an invisible `::after` extend a target, so a bounding box lies in both directions), and CI here is
// plain `node --test` with no browser — putting Playwright in the repo would contradict CLAUDE.md's
// "verification artifacts stay out of the repo" and the whole dependency-free identity.
//
// So this is a STATIC PROXY, and its accuracy is measured rather than assumed: `cursor:pointer`
// catches 8 of the 9 classes UXP-248 found by driving (the miss is `.fm-title`, which is
// `cursor:text` — a click-to-rename field). It is deliberately blind to two things a hit-test sees:
// an overlay CLIPPED by an ancestor's overflow, and a target SHAVED by a neighbour's overlay. Both
// were real UXP-248 findings, so the hit-test driver stays the periodic audit — a green ratchet here
// means "nobody added a control with no touch treatment at all", not "the floor is met".
//
// Pure: CSS text in, class names out.
// test hook: the touch-floor census in tests/test.mjs is its only caller.
function tapFloorCandidates(cssText) {
  const src = String(cssText || '');
  // every class whose OWN rule declares cursor:pointer — the static stand-in for "tappable"
  const tappable = new Set();
  for (const m of src.matchAll(/\.([a-zA-Z][\w-]*)\{([^}]*)\}/g)) {
    if (m[2].includes('cursor:pointer')) tappable.add(m[1]);
  }
  // everything inside any @media(hover:none) block — where a touch treatment must live
  let touch = '';
  for (const m of src.matchAll(/@media\(hover:none\)\{/g)) {
    // walk braces from the block open so a nested rule cannot end the slice early
    let i = m.index + m[0].length, depth = 1;
    while (i < src.length && depth > 0) { const ch = src[i]; if (ch === '{') depth++; else if (ch === '}') depth--; i++; }
    touch += src.slice(m.index, i);
  }
  const covered = [], uncovered = [];
  for (const cls of [...tappable].sort()) {
    const own = new RegExp('\\.' + cls.replace(/[-]/g, '\\-') + '(?![\\w-])');
    // covered = an intrinsic >=24px height/min-height anywhere, or ANY rule under hover:none
    const intrinsic = new RegExp('\\.' + cls.replace(/[-]/g, '\\-') + '(?![\\w-])[^{]*\\{[^}]*(?:min-height|height):\\s*(?:2[4-9]|[3-9]\\d|\\d{3,})px').test(src);
    (intrinsic || own.test(touch) ? covered : uncovered).push(cls);
  }
  return { tappable: [...tappable].sort(), covered, uncovered };
}

// Fit a position map inside [margin, dim-margin], PRESERVING the layout's shape: one scale for
// both axes, then centre the result in whatever space is left over. Pure helper for graphLayout.
function clampPositions(pos, width, height, margin) {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const p of pos.values()) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y); }
  const spanX = maxX - minX || 1, spanY = maxY - minY || 1;
  const iw = Math.max(width - margin * 2, 1), ih = Math.max(height - margin * 2, 1);
  // ONE scale for both axes, then centre (#1139). Per-axis scales stretch the axes by different
  // factors: a straight chain at an angle becomes a corner-to-corner diagonal, and mapping `min`
  // and `max` to the margins on BOTH axes puts a node on all four edges, so one outlier pair
  // defines the box and squeezes the main component into what is left.
  const scale = Math.min(iw / spanX, ih / spanY);
  const offX = margin + (iw - spanX * scale) / 2;
  const offY = margin + (ih - spanY * scale) / 2;
  for (const p of pos.values()) {
    p.x = offX + (p.x - minX) * scale;
    p.y = offY + (p.y - minY) * scale;
  }
  return pos;
}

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
