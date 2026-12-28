
// ─── link picker ([[ trigger) ─────────────────────────────────────────────────
// Always on (UXP-4: a built capability with no front door is non-conformant).
// The picker is a discoverability layer over
// the keyboard-first base path: type/paste a [[#id]] token directly (linkTokenRe +
// renderLinkPill), or "Copy link to this node" (bullet menu / Ctrl-Shift-L) and paste,
// never the only way; the trigger regex excludes `#` so a raw token is never intercepted.
const lpMenu = document.getElementById('lp-menu');
let lpState = null;
function isLpMenuOpen() { return lpMenu.classList.contains('on'); }
lpMenu.addEventListener('mousedown', e => e.preventDefault());

function hideLinkMenu() { lpState?.content?.removeAttribute('aria-activedescendant'); lpState?.content?.removeAttribute('aria-controls'); lpMenu.classList.remove('on'); lpState = null; }

// Link-target candidates: every point whose title OR an alias contains the query
// (case-insensitive), excluding the linking point itself and title-less points.
// `alias` records which alias matched when the title did not (a picker hint, P4);
// null on a title hit. Pure over rootNode (tests pass an explicit tree); no-arg =
// the live document.
function linkCandidates(query, excludeId, rootNode = root) {
  const out = [];
  function walk(n) {
    if (n.id !== excludeId) {
      const title = textForDisplay(n);                  // raw; the empty-title guard + match provenance
      if (title) {
        const names = nodeNames(n);
        if (query === '' || names.some(nm => nm.toLowerCase().includes(query))) {
          const hitTitle = query === '' || title.toLowerCase().includes(query);
          const alias = hitTitle ? null : (names.slice(1).find(nm => nm.toLowerCase().includes(query)) || null);
          // #912: the DISPLAYED label flows through displayTitle (the no-pill sink resolver used by
          // breadcrumbs), so artifact tokens are flattened and links resolved — the picker never
          // shows a raw [[type:key]] (the never-user-visible invariant). Matching stays on the raw title.
          out.push({ id: n.id, title: displayTitle(n), alias });
        }
      }
    }
    for (const c of n.children) walk(c);
  }
  if (rootNode?.children) for (const c of rootNode.children) walk(c);
  return out;
}

// CF-3: other-doc points from the workspace index (CF-1) matching the query, for the [[
// picker. The CURRENT doc is excluded here — linkCandidates already covers it live and
// alias-aware, so including it again would dupe and serve a staler (scan-time) copy. Shape
// mirrors a linkCandidates row plus { docId, docName } so renderLinkMenu/lpApply branch on
// docId. Pure; absent/empty index → []. Title-substring match (case-insensitive); aliases
// are a current-doc concern (they live on the live tree, not the cross-doc title index).
function workspaceCandidates(query, index, currentDocId) {
  if (!index || !index.candidates) return [];
  const q = (query || '').toLowerCase();
  const out = [];
  for (const c of index.candidates) {                 // [{ docId, nodeId, title, docName }]
    if (c.docId === currentDocId) continue;
    if (q === '' || (c.title || '').toLowerCase().includes(q)) {
      out.push({ id: c.nodeId, docId: c.docId, title: c.title, docName: c.docName });
    }
  }
  return out;
}

// The link picker's "+ New point" create option (link-and-create): the trimmed
// raw-case query as a stub title, or null when the query is empty/whitespace (so
// no create row appears then). Raw case is preserved — this is the title the user
// typed, unlike the lowercased match query. Pure; the DOM layer decides nothing.
function linkCreateOption(rawQuery) {
  const t = String(rawQuery || '').trim();
  return t ? { title: t } : null;
}

function checkLinkTrigger(content, nodeId) {
  if (isSlashMenuOpen()) { hideLinkMenu(); return; }
  const pos = getCaretOffset(content);
  const before = editableText(content).slice(0, pos);
  const m = before.match(/\[\[([^\]\n#]*)$/);
  if (!m) { hideLinkMenu(); return; }
  const query = m[1].toLowerCase();
  const triggerOffset = m.index;
  const candidates = linkCandidates(query, nodeId);
  // CF-3: append other-doc points from the workspace index (current-doc first = most
  // relevant; the current doc is excluded there, since linkCandidates already covers it).
  const cross = (docLocation.directory && workspaceIndex) ? workspaceCandidates(query, workspaceIndex, root.docId) : [];
  const merged = [...candidates, ...cross].slice(0, 20);
  const create = linkCreateOption(m[1]);   // raw-case query → the "+ New point" row (null when empty)
  // CF-5: in a connected workspace, also offer "+ New note" (a new .opml in the folder),
  // reusing the same {title}. Both create rows let the user pick the granularity.
  const createNote = (docLocation.directory && create) ? create : null;
  if (!merged.length && !create) { hideLinkMenu(); return; }
  lpState = { nodeId, content, triggerOffset, query, activeIdx: 0, matches: merged, create, createNote };
  hideSlashMenu();
  renderLinkMenu();
  positionLinkMenu(content, triggerOffset);
}

function renderLinkMenu() {
  if (!lpState) return;
  lpMenu.innerHTML = '';
  lpState.matches.forEach((nd, i) => {
    const item = document.createElement('div');
    item.className = 'lp-item' + (i === lpState.activeIdx ? ' hi' : '');
    item.textContent = linkText(nd.title, 0, undefined, nd.docId);   // #821: resolve link tokens in candidate labels — never raw [[#hexid|]]; #1528: a cross-doc row's ids belong to ITS doc (nd.docId is undefined for a same-doc row → the open one)
    // CF-3: a cross-doc row (from another workspace doc) carries a docId — show its doc
    // name so it's clear the point lives elsewhere (P4) and name the doc in the aria-label
    // (P3). A row never has both: alias matching is current-doc-only.
    if (nd.docId) {
      const hint = document.createElement('span');
      hint.className = 'lp-doc-hint';
      hint.textContent = ` · ${displayName(nd.docName || 'another document')}`;
      item.appendChild(hint);
      item.setAttribute('aria-label', `${nd.title}, in ${displayName(nd.docName || 'another document')}`);
    } else if (nd.alias) {
      // alias hint: when an alias (not the title) caused this match, say so (P4 — no
      // silent "why did that appear?"). Additive markup; the title stays the label.
      const hint = document.createElement('span');
      hint.className = 'lp-alias-hint';
      hint.textContent = ` · alias: ${nd.alias}`;
      item.appendChild(hint);
    }
    item.setAttribute('role', 'option');
    item.id = 'lp-opt-' + i;
    item.setAttribute('aria-selected', String(i === lpState.activeIdx));
    item.addEventListener('mouseenter', e => { if (!realHover(e)) return; lpState.activeIdx = i; renderLinkMenu(); });
    // #945: Shift+click embeds (mirror) instead of title-referencing — the pointer twin of Shift+Enter.
    item.addEventListener('mousedown', e => { e.preventDefault(); lpState.activeIdx = i; lpApply(e.shiftKey); });
    lpMenu.appendChild(item);
  });
  // link-and-create: a "+ New point" row is always last when the query is non-empty,
  // shown even when candidates exist (so you can deliberately make a new point).
  if (lpState.create) {
    const ci = lpState.matches.length;
    const item = document.createElement('div');
    item.className = 'lp-item lp-create' + (ci === lpState.activeIdx ? ' hi' : '');
    item.textContent = `+ New point: "${lpState.create.title}"`;
    item.setAttribute('role', 'option');
    item.id = 'lp-opt-' + ci;
    item.setAttribute('aria-selected', String(ci === lpState.activeIdx));
    item.addEventListener('mouseenter', e => { if (!realHover(e)) return; lpState.activeIdx = ci; renderLinkMenu(); });
    item.addEventListener('mousedown', e => { e.preventDefault(); lpState.activeIdx = ci; lpApply(); });
    lpMenu.appendChild(item);
  }
  // CF-5: "+ New note" — a new .opml note in the workspace folder, linked cross-doc. Sits
  // after "+ New point" so the outliner-native grain (a stub in THIS doc) is offered first.
  if (lpState.createNote) {
    const ni = lpState.matches.length + (lpState.create ? 1 : 0);
    const item = document.createElement('div');
    item.className = 'lp-item lp-create lp-create-note' + (ni === lpState.activeIdx ? ' hi' : '');
    item.textContent = `+ New document: "${lpState.createNote.title}"`;
    item.setAttribute('role', 'option');
    item.id = 'lp-opt-' + ni;
    item.setAttribute('aria-selected', String(ni === lpState.activeIdx));
    item.setAttribute('aria-label', `Create a new document "${lpState.createNote.title}" and link to it`);
    item.addEventListener('mouseenter', e => { if (!realHover(e)) return; lpState.activeIdx = ni; renderLinkMenu(); });
    item.addEventListener('mousedown', e => { e.preventDefault(); lpState.activeIdx = ni; lpApply(); });
    lpMenu.appendChild(item);
  }
  // #945: a persistent hint teaching the embed door — a title reference is the default, Shift+Enter
  // (or Shift+click) inserts the mirror/embed form instead. Makes transclusion discoverable at the
  // one place you're already choosing a point. Not an option row (aria-hidden), so it never steals Enter.
  const foot = document.createElement('div');
  foot.className = 'lp-foot'; foot.setAttribute('aria-hidden', 'true');
  foot.textContent = 'Enter links · Shift+Enter embeds';
  lpMenu.appendChild(foot);
  // focus stays at the caret — the active option is exposed via activedescendant
  // (the slash menu's screen-reader pattern, shared by all caret pickers)
  lpState.content?.setAttribute('aria-activedescendant', 'lp-opt-' + lpState.activeIdx);
  lpState.content?.setAttribute('aria-controls', 'lp-menu');
  lpMenu.classList.add('on');
  lpMenu.querySelector('.hi')?.scrollIntoView({ block: 'nearest' });
}

function lpMove(dir) {
  if (!lpState) return;
  const n = lpState.matches.length + (lpState.create ? 1 : 0) + (lpState.createNote ? 1 : 0);  // wrap includes both create rows (CF-5)
  lpState.activeIdx = (lpState.activeIdx + dir + n) % n;
  renderLinkMenu();
}

async function lpApply(asMirror = false) {
  if (!lpState) return;
  const { nodeId, content, triggerOffset, query, activeIdx, matches, create, createNote } = lpState;
  // create rows sit after the matches: "+ New point" at matches.length (when `create`),
  // then "+ New note" at matches.length + (create?1:0) (when `createNote`, CF-5).
  const pointIdx = create ? matches.length : -1;
  const noteIdx  = createNote ? matches.length + (create ? 1 : 0) : -1;
  hideLinkMenu();
  // #945: an EMBED accept (Shift+Enter / Shift+click) inserts the MIRROR form ([[#id|]]) instead of
  // a title reference — the discoverable door to transclusion. No new syntax: the empty pipe already
  // means mirror (#805). `pipe` is appended for a picked/created point; a New-note token is already
  // the |-form.
  const pipe = asMirror ? '|' : '';

  let token;
  if (activeIdx === noteIdx) {
    // CF-5: create a whole new note in the folder, link to it cross-doc, and stay put (we
    // never switch docs — only a link is inserted + a file created in the background).
    const res = await createWorkspaceNote(createNote.title);
    if (!res) return;
    token = `[[${res.docId}#${res.nodeId}|]]`;
  } else if (activeIdx === pointIdx) {
    // Make a stub point titled with what was typed and link to it in one gesture.
    // One undo entry restores BOTH the new node and the inserted link.
    pushUndo();
    const title = create.title;
    const nn = mkNode(title);
    nn.type = deriveTypeFromText(title) || 'ul';   // markdown-aware: "- [ ] x" → a to-do stub
    nn.checked = todoDoneFromText(title);
    const parent = resolveInbox() || root;          // inbox if set, else top level (locked default)
    if (parent.collapsed) parent.collapsed = false;  // never hide a freshly-created stub
    parent.children.push(nn);
    nodeMap.set(nn.id, nn); parentMap.set(nn.id, parent);
    announce(`Created point "${title}"`);            // #a11y-live (P3)
    // Stay in edit mode now (a mid-edit render() would destroy the caret); flag a
    // full render so the new stub actually appears when this edit exits (exitEdit
    // honors _pendingFullRender — a partial single-node re-render would hide it).
    _pendingFullRender = true;
    token = `[[#${nn.id}${pipe}]]`;                // #805: live-title reference (or #945 mirror on Shift+Enter)
  } else {
    // Pick an existing point — same-doc or cross-doc (the candidate carries a docId for
    // the portable [[docId#id]] form, CF-3; same-doc is [[#id]]). #805: the picker emits
    // the TITLE-reference form; the [[#id|]] mirror stays the explicit typed embed (#945: Shift+Enter).
    const chosen = matches[activeIdx];
    token = (chosen && chosen.docId) ? `[[${chosen.docId}#${chosen.id}${pipe}]]` : `[[#${chosen.id}${pipe}]]`;
  }

  const fullText = editableText(content);
  // Empty label = the target's LIVE title (the same form "Copy link" produces) —
  // the link follows a rename instead of freezing the title as typed today.
  const newText = fullText.slice(0, triggerOffset) + token + fullText.slice(triggerOffset + 2 + query.length);
  const node = nodeById(nodeId); if (!node) return;
  node.text = newText;
  content.innerHTML = editModeHTML(node);
  try { setCaretByOffset(content, triggerOffset + token.length); } catch(_) {}
  markDirty();
  if (activeIdx === noteIdx) flashHint(`Created document “${createNote.title}”`);       // P4
  else if (activeIdx === pointIdx) flashHint(`Created “${create.title}”`);           // P4
}

function positionLinkMenu(content, offset) {
  let rem = offset, targetNode = null, targetRawOff = 0;
  function walkDom(node) {
    if (targetNode) return;
    if (node.nodeType === 3) {
      const raw = node.nodeValue; let logical = 0, i = 0;
      for (; i < raw.length; i++) {
        if (raw[i] !== '​') {
          if (logical === rem) { targetNode = node; targetRawOff = i; return; }
          logical++;
        }
      }
      rem -= logical; return;
    }
    if (node.nodeType !== 1) return;
    if (node.dataset?.token) { rem -= node.dataset.token.length; return; }
    if (node.nodeName === 'BR') { rem -= 1; return; }
    for (const c of node.childNodes) walkDom(c);
  }
  for (const c of content.childNodes) walkDom(c);
  if (!targetNode) { lpMenu.style.left='0'; lpMenu.style.top='0'; return; }
  const range = document.createRange();
  range.setStart(targetNode, targetRawOff);
  range.setEnd(targetNode, Math.min(targetRawOff + 1, targetNode.length));
  const rect = range.getBoundingClientRect();
  placePopup(lpMenu, rect);
}
