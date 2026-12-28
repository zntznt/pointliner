
import { mtSplitRow, parseTable, serializeTable } from '../../core/markdown-table.mjs';

// Build a starter pipe-table markdown string: `rows` total rows (row 1 is the
// header) × `cols` columns, with labelled header cells and empty body cells. Used
// by both /base (interactive) and @table (static) via the shared size picker; the
// no-arg default reproduces the original 3×3 starter.
function starterTableText(rows = 3, cols = 3) {
  rows = Math.max(1, Math.min(8, rows | 0));   // row 1 is the header; rows-1 body rows
  cols = Math.max(1, Math.min(8, cols | 0));
  const row = cells => '| ' + cells.join(' | ') + ' |';
  const lines = [
    row(Array.from({ length: cols }, (_, i) => 'Column ' + (i + 1))),
    row(Array(cols).fill('---')),
  ];
  for (let r = 1; r < rows; r++) lines.push(row(Array(cols).fill('')));
  return lines.join('\n');
}

// Pure decision behind the NON-DESTRUCTIVE /base convert (the data-loss fix). An
// empty point becomes the base in place; a content-bearing point keeps its text and
// the base is inserted as the next sibling — text is NEVER overwritten. createBaseAt
// wires this to the tree; pinning it here guards the fix.
function planBaseConvert(text, starter) {
  return (text || '').trim() === ''
    ? { mode: 'in-place', text: starter }
    : { mode: 'after', insert: starter };
}

// Pure decision behind "Convert to base" on a static table (§6 promote). Given the
// point's text and the table block's line range [l0, l1) — as stamped on the rendered
// static table by mdToHtml — split the text into prose-before / table / prose-after.
// Blank lines hugging the cut are trimmed so the split points don't start/end with
// empty lines. Returns null when the range doesn't hold a valid pipe table (stale
// indices, a mirrored table from another node, a malformed block) so callers bail
// instead of corrupting text.
function planTablePromote(text, l0, l1) {
  const lines = (text || '').split('\n');
  if (!(Number.isInteger(l0) && Number.isInteger(l1) && l0 >= 0 && l1 > l0 && l1 <= lines.length)) return null;
  const table = lines.slice(l0, l1).join('\n');
  if (!parseTable(stripTblfm(table))) return null;
  const before = lines.slice(0, l0).join('\n').replace(/(?:\n[ \t]*)+$/, '');
  const after  = lines.slice(l1).join('\n').replace(/^(?:[ \t]*\n)+/, '');
  return { before, table, after };
}

// ─── table formulas (Org-mode spreadsheet conventions) ───────────────────────
// Formulas live on a TBLFM line beside the table (Org's `#+TBLFM:`), NOT inside the
// cells: cells hold literal values, the formula recipe recomputes its targets.
// References use Org's @ROW$COLUMN grammar (row @1 = header, @2 = first data row):
//   @2$3 field   $3 column(current row)   @2 row(current col)   @-1 row above
//   $+1 next col   @<,@> first/last row   $<,$> first/last col   @#,$# row/col number
//   @2$1..@>$3 rectangular range → vector for vsum/vmean/vmax/vmin/vcount/vmedian
// Assignments: $3=$1*$2 (column), @4$2=… (field), @5=… (row); separated by `::`.
// After reference + range substitution the rest is handed to evalMath, so the FULL
// math grammar (units, dates, conditionals, functions, variables) works inside table
// formulas — Org's reference layer is translated onto the existing engine rather than
// re-implemented. Pure: no DOM. Reuses evalMath + formatMathResult.

const TBLFM_PART_R = '@(?:[<>#]|[+-]?\\d+)';
const TBLFM_PART_C = '\\$(?:[<>#]|[+-]?\\d+)';
// A reference is `@…` (with optional `$…`) or a bare `$…`; never the empty string.
const TBLFM_REF = '(?:' + TBLFM_PART_R + '(?:' + TBLFM_PART_C + ')?|' + TBLFM_PART_C + ')';

import { orgResolveComp, parseOrgRef, parseTblfm } from '../../core/table-references.mjs';
