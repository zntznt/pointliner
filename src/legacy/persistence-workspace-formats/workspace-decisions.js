
// ─── document tabs (over the workspace switcher) ───────────────────────────────
// A tab strip that surfaces the existing workspace switcher: tabs are the documents
// you've OPENED this session (editor-style, not the whole folder), one doc in memory,
// switching reuses switchWorkspaceDoc → adoptDoc (the proven swap). Chromium-workspace
// only (gated on workspaceDir, like the switcher). State is a plain list of filenames;
// the active tab is the live `fileName`. The list ops below are PURE + Node-testable;
// the DOM strip (renderDocTabs) and persistence wrap them. Same-file-twice and
// N-docs-in-memory are deliberately out of scope (identity/persistence break — see the
// tabs analysis); a tab is a distinct workspace file.
let openTabs = [];   // [filename, …] in tab order

import { tabAdd, tabClose, tabFocusAfterClose, tabCloseSay, tabCycle, workspaceAffordance } from '../../core/workspace-navigation.mjs';

// Pure: the document's title — its first point's display text, first line, markdown
// stripped. Empty when the document has no points (or an empty first point). Used to
// name a freshly-created workspace file. (Node-testable; no DOM.)
function firstLineTitle(doc) {
  const first = doc && Array.isArray(doc.children) ? doc.children[0] : null;
  if (!first) return '';
  const line = (textForDisplay(first) || '').split('\n', 1)[0];
  return stripMd(line).trim();
}

// Pure: the .opml filename to create in the connected folder. Mirrors saveAsFile's
// suggested-name logic (keep a real current name; else derive from the title; else
// 'outline'), normalized to a single '.opml' suffix and sanitized of path separators /
// filesystem-reserved characters so getFileHandle never sees a nested path or an
// illegal name. (Node-testable; no DOM.)
function workspaceFileName(doc, currentName) {
  let base = (currentName && currentName !== 'unsaved')
    ? currentName.replace(/\.opml$/i, '')
    : (firstLineTitle(doc) || 'outline');
  base = base.replace(/[\/\\]+/g, ' ')             // path separators → space (never a nested path)
             .replace(/[\x00-\x1f<>:"|?*]+/g, '')  // control + filesystem-reserved characters
             .replace(/\s+/g, ' ')
             .trim();
  if (!base) base = 'outline';
  return base + '.opml';
}

// Pure: a collision-safe filename within the folder (brief #5b). `existing` is the set of
// names already present (array or Set); `base` is a workspaceFileName(...) result. If the
// base is free, keep it; else insert '-2', '-3', … before the '.opml' suffix until free.
// Case-insensitive compare (filesystems are often case-insensitive). (Node-testable.)
function uniqueWorkspaceName(existing, base) {
  const taken = new Set([...(existing || [])].map(n => String(n).toLowerCase()));
  if (!taken.has(base.toLowerCase())) return base;
  const stem = base.replace(/\.opml$/i, '');
  for (let i = 2; ; i++) {
    const cand = stem + '-' + i + '.opml';
    if (!taken.has(cand.toLowerCase())) return cand;
  }
}

// Pure (#839): is the document effectively blank — nothing a user would miss if it were
// swapped out? True when no point in the tree carries any text, note, or properties, and
// no document-level config (saved searches, templates, data packs) rides the root: the
// fresh-boot document. connectWorkspace uses this to decide that connecting a blank doc
// to a folder that already holds a file under the derived name means OPENING that
// document, never writing over it. (Node-testable; no DOM.)
// A point counts through pointHasOwnContent, the predicate every "is it empty" door shares (#1580),
// so a document holding only a query base is not blank. Document config counts the way toOpml decides to write it, so a

// calendar, units or footnotes set up before the first point are not discarded either, while mkRoot's
// empty defaults and the identity and preference fields (docId, seed, journal, rollLog) still read
// as blank. A test censuses toOpml's head so a new document field cannot go unclassified.
function docIsBlank(doc) {
  if (!doc) return true;
  if ((doc.savedSearches || []).length || (doc.templates || []).length || (doc.plugins || []).length) return false;
  const app = doc.appearance;
  if ((doc.footnotes || []).length || doc.calendar || Object.keys(doc.calendars || {}).length
    || Object.keys(doc.units || {}).length || Object.keys(doc.xhead || {}).length   // xhead: a newer build's config (#1842)
    || (app && (Object.keys(app.tags || {}).length || Object.keys(app.props || {}).length))) return false;
  const blank = n => !pointHasOwnContent(n) && (n.children || []).every(blank);
  return (doc.children || []).every(blank);
}

// Pure (#839): what should connect do about the filename it derived for the current doc?
// getFileHandle(name, {create:true}) OPENS an existing file rather than failing, and the
// first write TRUNCATES it — so a taken name must never be written blind (the blank-doc
// derived name is 'outline.opml', also the likeliest name already in a real notebook;
// the clobbered content never touched this browser, so no restore point could help).
//   - name free                     → 'create' under it (the normal first-connect flow)
//   - name taken + current doc blank → 'adopt' the existing file (connect = open the
//                                      notebook; a blank doc has nothing to lose)
//   - name taken + real content      → 'create' under a collision-safe uniqueWorkspaceName
// Case-insensitive like uniqueWorkspaceName (filesystems often are). (Node-testable.)
function connectWriteDecision({ existing, name, blank }) {
  const taken = new Set([...(existing || [])].map(n => String(n).toLowerCase()));
  if (!taken.has(String(name).toLowerCase())) return { action: 'create', name };
  if (blank) return { action: 'adopt', name };
  return { action: 'create', name: uniqueWorkspaceName(existing, name) };
}

// Pure: shape a raw directory listing into the document list — keep only '.opml' files
// (case-insensitive), de-dupe (case-insensitive, first spelling wins), and sort locale-
// aware/case-insensitive for a stable menu. (Node-testable; no DOM.)
function workspaceDocList(names) {
  const seen = new Set();
  const out = [];
  for (const n of (names || [])) {
    if (!/\.opml$/i.test(n)) continue;
    const lc = n.toLowerCase();
    if (seen.has(lc)) continue;
    seen.add(lc); out.push(n);
  }
  return out.sort((a, b) => a.localeCompare(b, undefined, { sensitivity: 'base' }));
}

import { reconcileAction, bootPrefersFile, sameSavedOpml, bootCopyDiverged, reopenKnownFileMod } from '../../core/workspace-sync.mjs';

// Pure: the temp filename for an atomic write. We write here, then move() over the
// real name, so a sync tool or a crash can never observe a half-written target.
// A `.pltmp` suffix (not the live `.opml`) so a stray temp is never listed as a document by
// workspaceDocList's `.opml$` filter. A per-write unique suffix: the `_wsWriting`
// coalescing lock does NOT cover switchWorkspaceDoc's pre-swap flush (it bypasses the lock and writes
// directly), so a switch racing the in-flight autosave CAN produce two concurrent writers on one
// file; a unique temp keeps them off each other's temp so neither move() throws a false save error.
// A monotonic suffix keeps each writer on its own temp; move() is still atomic over the real target.
let _wsTmpSeq = 0;
function tmpWriteName(name) {
  return '.' + String(name).replace(/\.opml$/i, '') + '.' + (_wsTmpSeq++) + '.pltmp';
}
