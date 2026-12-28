
// ─── #1265: BibTeX (.bib) → citations in the document footnote store ───
// Sources live in a reference manager, and citing one here should not mean retyping it. Same rule as the
// Markdown and spreadsheet bridges — import a FORMAT, never a product: one `.bib` parser serves Zotero,
// Mendeley, JabRef, EndNote and BibLaTeX alike, and there is no vendor button anywhere in the app.
// NOT a reference manager: no bibliography generation, no citation styles, no live sync. Each entry
// lands as a point carrying a [^key] marker whose footnote holds the citation, so the shipped footnote
// store, the Footnotes manager and every export already render it — no new syntax, no new surface.

// Symbol and letter accents, as COMBINING marks: `\"o` → o + U+0308, NFC-normalized to `ö` at the end
// of bibFieldText. A map beats a precomposed table because it covers every base letter for free.
const LATEX_ACCENT = { '"': '\u0308', "'": '\u0301', '`': '\u0300', '^': '\u0302', '~': '\u0303', '=': '\u0304', '.': '\u0307', c: '\u0327', v: '\u030C', u: '\u0306', H: '\u030B' };

// Translate the LaTeX a .bib file uses to SPELL a name into the characters it means. Split out from
// bibFieldText so bibDropsLatex can ask "is anything left that we can only drop?" — the toast must not
// cry "simplified" over a `\"o` we rendered exactly right.
// The letter accents (\c \v \u \H) require a brace or a space before their base letter, or `\citep{X}`
// would parse as a cedilla on `i` and eat the command name.
function bibTranslateLatex(s) {
  return String(s == null ? '' : s)
    .replace(/\\(["'`^~=.])\s*\{?([A-Za-z])\}?/g, (_, a, ch) => ch + (LATEX_ACCENT[a] || ''))
    .replace(/\\([cvuH])(?:\{([A-Za-z])\}|\s+([A-Za-z])\b)/g, (_, a, b, c) => (b || c) + (LATEX_ACCENT[a] || ''))
    .replace(/\\ss\b/g, 'ß')
    .replace(/\\([oOlL])\b/g, (_, c) => ({ o: 'ø', O: 'Ø', l: 'ł', L: 'Ł' })[c]);
}
// A field value as readable text: accents translated, escaped punctuation unescaped, any REMAINING
// command dropped (its braced argument survives — `\emph{Origins}` → `Origins`), capitalization braces
// removed, `~` (a BibTeX non-breaking space) back to a space. Escaped braces are parked on sentinels
// first so the capitalization-brace sweep cannot eat a brace the author asked for literally.
function bibFieldText(raw) {
  return bibTranslateLatex(raw)
    .replace(/\\\{/g, '\u0001').replace(/\\\}/g, '\u0002')
    .replace(/\\([&%$_#])/g, '$1')
    .replace(/\\[A-Za-z]+\s*/g, '')
    .replace(/[{}]/g, '')
    .replace(/\u0001/g, '{').replace(/\u0002/g, '}')
    .replace(/~/g, ' ')
    .replace(/\s+/g, ' ').trim().normalize('NFC');
}
// Did cleaning this value have to DROP a command, rather than translate one? Drives the "simplified"
// note, so an import that lost nothing says nothing (P4: no crying wolf).
function bibDropsLatex(raw) { return /\\[A-Za-z]+/.test(bibTranslateLatex(raw)); }

// `author`/`editor` → one name per entry. Splits on ` and ` at brace depth 0, so a braced corporate
// name ({Smith and Sons}) stays one author. Names keep their written surname-first form: reordering
// them would be a citation STYLE, which this importer deliberately does not have.
function bibAuthorNames(raw) {
  const s = String(raw == null ? '' : raw);
  const parts = []; let depth = 0, start = 0;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (!depth && i > 0 && (c === 'a' || c === 'A') && /^\sand\s/i.test(s.slice(i - 1, i + 4))) {
      parts.push(s.slice(start, i - 1)); start = i + 4; i += 3;
    }
  }
  parts.push(s.slice(start));
  return parts.map(bibFieldText).filter(Boolean);
}
// The publication year: `year` when it is one, else the first 4-digit run in BibLaTeX's `date`.
function bibYear(fields) {
  const f = fields || {};
  const y = bibFieldText(f.year || '');
  if (/^\d{4}$/.test(y)) return y;
  const m = /\b(\d{4})\b/.exec(y) || /\b(\d{4})\b/.exec(bibFieldText(f.date || ''));
  return m ? m[1] : '';
}
// One entry → one neutral citation line. Deliberately style-free (no APA/MLA/Chicago switch): the
// pieces the entry HAS, in a fixed order, so nothing is invented and nothing is dropped.
function bibCitation(entry) {
  const f = (entry && entry.fields) || {};
  const get = (k) => bibFieldText(f[k] || '');
  const authors = bibAuthorNames(f.author || f.editor || '').join('; ');
  const title = get('title') || get('booktitle');
  const container = [get('journal'), get('journaltitle'), get('booktitle'), get('publisher'), get('school'), get('institution'), get('howpublished')].find(x => x && x !== title) || '';
  const doi = get('doi'), url = get('url');
  const bits = [];
  if (authors) bits.push(authors);
  if (title) bits.push(title);
  const tail = [container, bibYear(f)].filter(Boolean).join(', ');
  if (tail) bits.push(tail);
  if (doi) bits.push('doi:' + doi.replace(/^https?:\/\/(dx\.)?doi\.org\//i, ''));
  else if (url) bits.push(url);
  return bits.length ? bits.join('. ') + '.' : '';
}

import { sniffBibtex, parseBibtex, parseBibEntryBody } from '../../core/bibtex.mjs';
// A .bib file → ONE heading subtree, each entry a point whose [^key] footnote holds its citation.
// Returns { points, skipped } to match markdownToPoints and tableToPoints, so it rides the same
// appendOpmlSubtrees path — clone, promote, ONE undo, and the footnote lift that remaps every [^key]
// into this document's store. The cite key rides along as a {prop cite: …}: that is the identity that
// has to survive the trip (it is what the reference manager calls this source), and as a property it
// is also filterable, while {prop year: …} makes a reading list sortable by year.
function bibToPoints(text) {
  const parsed = parseBibtex(text);
  const skipped = new Set(parsed.skipped);
  const heading = mkNode('## Imported references', 'h2');
  const used = new Set();
  for (const e of parsed.entries) {
    const cite = bibCitation(e);
    if (!cite) continue;
    const f = e.fields || {};
    if (Object.keys(f).some(k => bibDropsLatex(f[k]))) skipped.add('LaTeX commands');
    const title = bibFieldText(f.title || '') || e.key || 'Untitled reference';
    // The marker key has to be something a marker can HOLD: getFnRefs stops at the first `]` and the
    // store lift splits on the literal `[^key]`, so anything else is remapped. The ORIGINAL cite key
    // is never touched — it goes in the property, where it stays legible and searchable.
    let mk = (e.key || 'ref').replace(/[^A-Za-z0-9_.:-]/g, '_') || 'ref';
    const stem = mk; let n = 2;
    while (used.has(mk)) mk = stem + '_' + n++;   // two entries sharing a cite key would share a footnote
    used.add(mk);
    let t = `${title} [^${mk}]`;
    if (e.key) t += ` {prop cite: ${e.key}}`;
    const yr = bibYear(f);
    if (yr) t += ` {prop year: ${yr}}`;
    const node = mkNode(t, 'ul');
    // #1244: `stable` so the lift KEEPS this key as the store id. That is what makes an imported
    // bibliography citable: the marker stays [^ives2019], so writing that on any claim resolves to
    // this citation instead of minting an empty footnote next to it.
    node.footnotes = [{ key: mk, text: cite, stable: true }];
    heading.children.push(node);
  }
  return heading.children.length ? { points: [heading], skipped: [...skipped] } : { points: [], skipped: [...skipped] };
}
