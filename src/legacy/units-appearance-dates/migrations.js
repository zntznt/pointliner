
// Add block prefix to nodes that have a type but no prefix in text (migration)
// NOTE: bare keywords from pre-`#STATUS` saves (`TODO body`) are NOT migrated —
// a load-time rewrite would also capture plain prose typed after the change
// (re-introducing the bare-word false-positive this syntax removes). Pre-release,
// old bare-keyword to-dos simply become plain text; retype as `#KEYWORD` if meant
// as statuses.
// UXP-27: fold a legacy whole-node italic/underline flag into the text as inline
// markdown (*…* / ++…++), per line, after any block prefix so headings/quotes/list
// items keep their structure. Structural lines (blank, fences and fenced content,
// thematic breaks, table rows, #+TBLFM recipes) are left untouched — emphasis has
// no meaning there. Pure; returns the migrated text.
function migrateEmphasisText(text, italic, underline) {
  if (!italic && !underline) return text;
  const open  = (italic ? '*' : '') + (underline ? '++' : '');
  const close = (underline ? '++' : '') + (italic ? '*' : '');
  let inFence = false;
  // Block-prefix matcher: heading/quote/list-lead, then a task box that is a prefix
  // only when followed by a space OR end-of-line (so an empty `- [ ]` stays a task and
  // its bracket isn't emphasised — the empty-todo grammar's 4th site). Shares TASK_BOX.
  const prefixRe = new RegExp('^(\\s*(?:#{1,6} |> |(?:[-*+]|\\d+[.)]) (?:' + TASK_BOX.source + '(?: |$))?)?)(.*)$');
  return (text || '').split('\n').map(line => {
    if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; return line; }
    if (inFence || !line.trim()) return line;
    if (HR_RE.test(line)) return line;
    if (/^\s*\|/.test(line)) return line;                 // table row
    if (/^#\+TBLFM:/i.test(line.trim())) return line;     // recipe line
    const m = line.match(prefixRe);
    const pre = m[1] || '', body = m[2] || '';
    if (!body.trim()) return line;
    return pre + open + body + close;
  }).join('\n');
}

function migrateNodePrefixes(n) {
  const prefix = BLOCK_PREFIX_MAP[n.type];
  if (prefix && !n.text.startsWith(prefix)) n.text = prefix + n.text;
  // legacy whole-node italic/underline flags (UXP-27) — fold into the text as
  // inline markdown, then drop the flags; OPML no longer writes them.
  if (n.italic || n.underline) n.text = migrateEmphasisText(n.text, n.italic, n.underline);
  delete n.italic; delete n.underline;
  // legacy `_type="todo"` carried to-do-ness in the type alone — write the marker
  // into the text so the node is self-consistent, then re-derive the checked cache
  if (n.type === 'todo') {
    n.text = migrateTodoText(n.text, n.checked);
    n.checked = todoDoneFromText(n.text);
  }
  // legacy `_type="divider"` carried the rule in the type alone (text = optional
  // hover label) — write the thematic break into the text so the node is
  // self-consistent (markdown-first, UXP-26), label preserved below the break
  if (n.type === 'divider' && !HR_RE.test(n.text.split('\n', 1)[0])) {
    n.text = n.text.trim() ? '---\n' + n.text : '---';
  }
  // legacy `_type="ol"` carried list-ness in the type alone — write 1. into
  // the text so the node is self-consistent (markdown-first, UXP-25)
  if (n.type === 'ol' && !OL_RE.test(n.text.split('\n', 1)[0])) {
    n.text = '1. ' + n.text;
  }
  // legacy [[rolltable:KEY]] artifacts collapse into grammar records (tables
  // are one-rule grammars; frozen result preserved — see migrateRolltables)
  migrateRolltables(n);
  n.children.forEach(migrateNodePrefixes);
}
