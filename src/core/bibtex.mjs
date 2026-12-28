// Does this text look like a BibTeX database? True only when the first non-blank, non-comment content
// OPENS an entry. This MUST be sniffed before sniffDelimited: a one-field-per-line .bib is rectangular
// under a comma split, so the spreadsheet sniff would claim it and land every citation as a table row.
function sniffBibtex(text) {
  const s = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
  let i = 0;
  while (i < s.length) {
    if (/\s/.test(s[i])) { i++; continue; }
    if (s[i] === '%') { const nl = s.indexOf('\n', i); if (nl < 0) return false; i = nl + 1; continue; }
    break;
  }
  return /^@[A-Za-z]+\s*[{(]/.test(s.slice(i, i + 40));
}
// Parse a BibTeX/BibLaTeX database into entries. A brace-aware SCANNER, not a regex: values nest braces
// ({The {DNA} Study}), quoted values may contain braces, and `#` concatenates — none of which a regex
// can balance. Unterminated input takes the rest of the file rather than throwing. @string/@preamble
// macros and @comment blocks are recorded BY NAME in `skipped` so the toast can say what was passed
// over. Returns { entries: [{type, key, fields}], skipped }. Pure + Node-testable.
function parseBibtex(text) {
  const s = String(text == null ? '' : text).replace(/\r\n?/g, '\n');
  const entries = [], skipped = new Set();
  let i = 0;
  const ws = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  // read a balanced run starting AT its opener; returns the inner text and leaves i past the closer
  const group = (open, close) => {
    let depth = 0; const start = i + 1;
    for (; i < s.length; i++) {
      const c = s[i];
      if (c === '\\') { i++; continue; }
      if (c === open) depth++;
      else if (c === close) { depth--; if (!depth) { const inner = s.slice(start, i); i++; return inner; } }
    }
    return s.slice(start);
  };
  while (i < s.length) {
    const at = s.indexOf('@', i);
    if (at < 0) break;
    i = at + 1;
    const m = /^[A-Za-z]+/.exec(s.slice(i, i + 40));
    if (!m) continue;
    const type = m[0].toLowerCase();
    i += m[0].length;
    ws();
    if (s[i] !== '{' && s[i] !== '(') continue;
    const body = group(s[i], s[i] === '{' ? '}' : ')');
    if (type === 'string' || type === 'preamble') { skipped.add('BibTeX macros'); continue; }
    if (type === 'comment') { skipped.add('comment blocks'); continue; }
    const parsed = parseBibEntryBody(body);
    if (parsed && (parsed.key || Object.keys(parsed.fields).length)) entries.push({ type, key: parsed.key, fields: parsed.fields });
  }
  return { entries, skipped: [...skipped] };
}
// One entry's inside: `key, field = value, field = value`. Split out from parseBibtex so the field
// grammar (braced / quoted / bare, `#`-concatenated) is pinnable on its own.
function parseBibEntryBody(body) {
  const s = String(body == null ? '' : body);
  let i = 0;
  const ws = () => { while (i < s.length && /\s/.test(s[i])) i++; };
  const braced = () => {
    let depth = 0; const start = i + 1;
    for (; i < s.length; i++) {
      const c = s[i];
      if (c === '\\') { i++; continue; }
      if (c === '{') depth++;
      else if (c === '}') { depth--; if (!depth) { const inner = s.slice(start, i); i++; return inner; } }
    }
    return s.slice(start);
  };
  const quoted = () => {
    let depth = 0; const start = ++i;
    for (; i < s.length; i++) {
      const c = s[i];
      if (c === '\\') { i++; continue; }
      if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '"' && !depth) { const inner = s.slice(start, i); i++; return inner; }
    }
    return s.slice(start);
  };
  const value = () => {
    const parts = [];
    for (;;) {
      ws();
      if (s[i] === '{') parts.push(braced());
      else if (s[i] === '"') parts.push(quoted());
      else { const bs = i; while (i < s.length && !/[,\s#]/.test(s[i])) i++; parts.push(s.slice(bs, i)); }
      ws();
      if (s[i] === '#') { i++; continue; }   // BibTeX string concatenation
      break;
    }
    return parts.join('');
  };
  ws();
  const ks = i;
  while (i < s.length && s[i] !== ',') i++;
  const key = s.slice(ks, i).trim();
  const fields = {};
  while (i < s.length) {
    ws();
    if (s[i] === ',') { i++; continue; }
    if (i >= s.length) break;
    const ns = i;
    while (i < s.length && /[A-Za-z0-9_:+-]/.test(s[i])) i++;
    const name = s.slice(ns, i).toLowerCase();
    ws();
    if (s[i] !== '=') { if (i === ns) i++; continue; }   // junk between fields: step one and resync
    i++;
    const v = value();
    if (name) fields[name] = v;
  }
  return { key, fields };
}
export { sniffBibtex, parseBibtex, parseBibEntryBody };
