
// type that a new Enter-sibling should inherit
function inheritedType(type) {
  // headings, dividers and tables don't propagate to a new sibling — a new
  // point under a table should be a plain bullet, not another table widget.
  // To-dos and quotes don't propagate BY TYPE either: their continuation is
  // text-driven (continuationPrefix writes the markdown; the type then derives).
  return ['h1','h2','h3','h4','h5','h6','divider','base','todo','quote'].includes(type) ? 'ul' : type;
}

// Block types that store their markdown prefix in node.text
const BLOCK_PREFIX_MAP = { h1: '# ', h2: '## ', h3: '### ', h4: '#### ', h5: '##### ', h6: '###### ', quote: '> ', code: '```' };

// Which block prefix the TEXT actually carries, longest first (#1463). node.type is a DERIVED HINT
// (architecture rule 3) and goes stale while a `/` trigger sits at the line start, so applyBlockCmd
// reads the old prefix off the text, never BLOCK_PREFIX_MAP[node.type].
// Longest-first matters: '## ' must not be answered as '# ' + '# '.
function textBlockPrefix(text) {
  const t = String(text == null ? '' : text);
  let best = '';
  for (const p of Object.values(BLOCK_PREFIX_MAP)) if (t.startsWith(p) && p.length > best.length) best = p;
  return best;
}

import { classifyPointText } from '../../core/point-type.mjs';
function deriveTypeFromText(text) {
  // Defer grammar reads until their turn, including document states inside parseTodo.
  return classifyPointText(text, {
    isDivider: line => HR_RE.test(line),
    isTask: value => TASK_FIRST_RE.test(value),
    hasStatus: value => parseTodo(value).keyword,
    isOrdered: line => OL_RE.test(line),
  });
}

// Explicit paragraphs keep their mode even when the first line looks like a heading or task.
// Edit and restore share the type rules, but only a live commit can advance a recurring task.
function refreshPointType(node) {
  const t = node.type === 'para' ? null : deriveTypeFromText(node.text);
  if (t) node.type = t;
  else if (node.type in BLOCK_PREFIX_MAP || node.type === 'todo' || node.type === 'divider' || node.type === 'ol') node.type = 'ul';
  if (node.type !== 'para') node.folded = false;   // the fold is para-only; clear it when the text derives another type
  if (node.type === 'base') node.cards = false;   // #955: a base is its own widget, never a corkboard
}

// History and zoom restore the checked hint without triggering completion actions.
function rederiveFromText(node) {
  if (!node) return;
  refreshPointType(node);
  node.checked = todoDoneFromText(node.text);
}
