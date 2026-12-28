
// ── variable base (rows project as document variables) ───────────────────────
// A base carrying node.varbase = { name?: string } projects each DATA row as dotted
// document variables: row "Orc" + column "HP" → `orc.hp` (with a base name "Monsters"
// → `monsters.orc.hp`). Column 0 projects under its own header too (`orc.name` = "Orc",
// the display string), so {Orc.Name} renders the name and {Orc.Name.s} pluralizes.
// The defs merge into the variable system at the base's document position (the two
// gather hooks in collectVars/collectNodeDecls), so nearest-above/last-wins positional
// semantics hold like any declaration site. Query bases never project (rows from a live
// search would make variables appear/disappear as the document changes).

// Pure: one addressable name segment from user cell/header text. Lowercase, runs of
// non-identifier chars collapse to single underscores, edge underscores stripped; must
// land on VAR_NAME_RE (so a digit-leading or empty segment returns null → skipped).
// "Hill Giant" → hill_giant · "HP (max)" → hp_max · "3rd Level" → null.
function varBaseName(seg) {
  const s = String(seg || '').trim().toLowerCase().replace(/[^a-z0-9_]+/g, '_').replace(/^_+|_+$/g, '');
  return VAR_NAME_RE.test(s) ? s : null;
}

// Pure over the node: project a variable base's rows into variable defs.
// Returns [{ name, expr, pick }]: `pick` undefined = a formula def (resolved through
// evalMath, so chains work); `pick` set = a frozen TEXT literal (returned verbatim by
// resolveVarDefs' pick channel, never rolled — a `2d6` cell is text in v1).
// Cell classification is deliberately NOT varDeclIsPick (which reads a single bare word
// as a formula/alias — wrong for data like Type=undead). The cell rule, spreadsheet-
// familiar and consistent with the app's own {= } sigil:
//   leading `=`  → formula (the rest of the cell; `= orc.ac - 1` chains),
//   bare number  → number (a formula def of the literal),
//   anything else → text, verbatim.
// Skips: the header row; the footer total row; a row whose col-0 doesn't sanitize; an
// empty cell; a computed `#ERR` cell; a cell carrying an [[type:key]] artifact token.
// Duplicate names: last wins (the variable system's universal rule).
// The "projecting variable base" predicate, extracted from its seven inline twins:
// an authored base opted into row projection. Query bases never project (rows from a
// live search would make variables appear/disappear as the document changes).
function isVarBase(node) {
  return !!(node && node.type === 'base' && node.varbase && !node.qbase);
}

function varBaseDefs(node) {
  if (!isVarBase(node)) return [];
  const m = mtModelText(node.text);            // never mtModel — no qbase recursion
  if (!m || !m.rows.length) return [];
  const prefix = varBaseName(node.varbase.name || '');
  const header = m.rows[0].map(h => varBaseName(h));
  const last = mtHasFooter(extractTblfm(node.text)) ? m.rows.length - 2 : m.rows.length - 1;
  const out = [];
  for (let r = 1; r <= last; r++) {
    const row = m.rows[r] || [];
    const rowName = varBaseName(row[0]);
    if (!rowName) continue;                    // unaddressable row → skipped whole
    for (let c = 0; c < row.length; c++) {     // c=0 included: col 0 under its own header
      const col = header[c];
      if (!col) continue;
      const cell = String(row[c] ?? '').trim();
      if (!cell || /^#ERR\b/.test(cell)) continue;
      const name = (prefix ? prefix + '.' : '') + rowName + '.' + col;
      // A cell that IS a single dice/grammar pill projects its FROZEN roll — the pill is the
      // store (its record holds the frozen total/result, re-rolls on click, rides _dice/_grammar
      // through OPML). A numeric roll flows through the pick channel and coerces to a number, so
      // {= Orc.HP + 5} and sum(base.col) read it. Any other token type, a token mixed with text,
      // or a stale token with no record → skipped, as before.
      const one = cell.match(/^\[\[(dice|grammar):([a-z0-9]+)\]\]$/i);
      if (one) {
        const t = one[1].toLowerCase();
        if (t === 'dice') {
          const rec = node.dice?.find(d => d.key === one[2]);
          if (rec && rec.total !== undefined) out.push({ name, expr: rec.expr, pick: String(rec.total), roll: true });
        } else {
          const rec = node.grammar?.find(g => g.key === one[2]);
          if (rec && rec.result !== undefined) out.push({ name, expr: rec.def || '', pick: String(rec.result), roll: true });
        }
        continue;
      }
      if (/\[\[[a-z]+:[a-z0-9]+\]\]/i.test(cell)) continue;   // other/mixed token cells never project
      if (cell[0] === '=') {
        const expr = cell.slice(1).trim();
        if (expr) out.push({ name, expr, pick: undefined });
      } else if (cell !== '' && Number.isFinite(Number(cell))) {
        out.push({ name, expr: cell, pick: undefined });
      } else {
        out.push({ name, expr: cell, pick: cell });
      }
    }
  }
  return out;
}
// Memo: the parse + classify pass must not run once per varMapAt call (collectVars
// rebuilds every markDirty). Ver-guarded per-node Map, the _posVarMapCache precedent —
// NOT a tenth collector (self-invalidating; see the resetDocCaches doc-comment).
let _varBaseDefsCacheVer = -1, _varBaseDefsCache = new Map(); // doc-cache: varBaseDefs (per-node; see DOC_CACHES)
regDocCache('varBaseDefs', {});
function varBaseDefsMemo(node) {
  if (_varBaseDefsCacheVer !== _varsVer) { _varBaseDefsCache = new Map(); _varBaseDefsCacheVer = _varsVer; }
  if (node.id != null && _varBaseDefsCache.has(node.id)) return _varBaseDefsCache.get(node.id);
  const defs = varBaseDefs(node);
  if (node.id != null) _varBaseDefsCache.set(node.id, defs);
  return defs;
}

// Pure: what WOULD this base project under a candidate name? The dialog's live preview
// (P4: the addressable names, each kind and resolved value, plus every warning) so nothing
// is silently unreachable or mysteriously renamed. `docVars` is the surrounding document's
// resolved map (values seeded through the pick channel so intra-base chains AND references
// to outside variables both resolve). Node-testable.
// Returns { names: [{ name, kind: 'formula'|'number'|'text', ok, val }], warnings: [string] }.
function varBasePreview(node, name, docVars = {}) {
  const trial = { id: node.id, type: 'base', text: node.text, qbase: node.qbase, dice: node.dice, grammar: node.grammar, varbase: { name } };
  const projected = varBaseDefs(trial);
  const warnings = [];
  const m = mtModelText(node.text);
  const header = (m?.rows[0] || []).map(h => varBaseName(h));
  // resolution context: the doc's resolved values as frozen picks, then the trial's defs on top
  const defs = Object.create(null), picks = Object.create(null), order = [];
  for (const k of Object.keys(docVars)) { defs[k] = String(docVars[k]); picks[k] = String(docVars[k]); order.push(k); }
  for (const d of projected) {
    if (!(d.name in defs)) order.push(d.name);
    defs[d.name] = d.expr;
    if (d.pick !== undefined) picks[d.name] = d.pick; else delete picks[d.name];
  }
  const { resolved } = resolveVarDefs(defs, picks, order);
  const seen = new Set();
  const names = projected.map(d => {
    const kind = d.roll ? 'roll' : d.pick !== undefined ? 'text' : (/^-?\d/.test(d.expr.trim()) && Number.isFinite(Number(d.expr)) ? 'number' : 'formula');
    const ok = d.name in resolved;
    if (seen.has(d.name)) warnings.push(`"${d.name}" appears more than once; the last row wins.`);
    seen.add(d.name);
    return { name: d.name, kind, ok, val: resolved[d.name] };
  });
  // rows whose name segment can't be used
  if (m) {
    const last = mtHasFooter(extractTblfm(node.text)) ? m.rows.length - 2 : m.rows.length - 1;
    for (let r = 1; r <= last; r++) {
      const raw = String((m.rows[r] || [])[0] ?? '').trim();
      if (raw && !varBaseName(raw)) warnings.push(`Row "${raw}" has no usable name, so it is skipped.`);
    }
    // columns whose header can't be used, or shadows a text modifier
    (m.rows[0] || []).forEach((h, c) => {
      const raw = String(h ?? '').trim();
      const col = header[c];
      if (raw && !col) warnings.push(`Column "${raw}" has no usable name, so it is skipped.`);
      else if (col && col in MODIFIERS) warnings.push(`Column "${raw}" matches the .${col} text modifier, so {Row.${col}} changes text instead of reading the cell. Read it in math ({= row.${col}}) or rename the column.`);
    });
  }
  for (const n of names) if (n.kind === 'formula' && !n.ok) warnings.push(`"${n.name}" can't compute yet (check the cells or variables it references).`);
  return { names, warnings };
}
