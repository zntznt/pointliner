
// A plain-text guide body becomes HTML: escape first, then two authoring conveniences
// (#598, #599). Blank lines split the body into separate <p>s so a long entry reads as
// paragraphs, not a wall; backtick pairs become <code> so a syntax token stands out from
// prose. Both run AFTER escHtml, so the transform sees no live markup and can't inject: a
// backtick pair only ever wraps already-escaped text, and a lone backtick stays literal.
function guideBodyHtml(body) {
  return (body || '').split(/\n\n+/).map(para => {
    const html = escHtml(para).replace(/`([^`]+)`/g, '<code>$1</code>');
    return '<p class="guide-entry-body">' + html + '</p>';
  }).join('');
}

// The five keyboard sections rendered as ONE scrollable page (Navigate, Edit, Insert,
// File, Select), each under an anchored eyebrow heading. The guide's five Shortcuts nav
// entries all render this same page and scroll to their own section (see openGuide), so
// the reference is one continuous document, not five swapped panes. `active` highlights the
// section the clicked entry targets. Built from the GUIDE essential rows — one source, so
// the pages and the essential registry never drift.
const SC_SECTIONS = ['Navigate', 'Edit', 'Insert', 'File', 'Select'];
function shortcutsAllBody(active) {
  let html = '';
  for (const sec of SC_SECTIONS) {
    const rows = GUIDE.filter(e => e.essential && e.essSection === sec);
    if (!rows.length) continue;
    html += '<div class="guide-sc-sec' + (sec === active ? ' active' : '') +
      '" id="sc-sec-' + sec + '">' +
      '<div class="guide-sc-head" role="heading" aria-level="4">' + escHtml(sec) + '</div>' +
      '<div class="guide-sc">';
    for (const e of rows) {
      const keys = e.keys.map(k => `<kbd>${escHtml(k)}</kbd>`).join('<span class="sc-or">/</span>');
      html += `<div class="sc-row"><span class="sc-keys">${keys}</span><span class="sc-desc">${escHtml(e.essLabel)}</span></div>`;
    }
    html += '</div></div>';
  }
  return html;
}
// The searchable text for one Shortcuts page: its keys + labels (+ the words a user
// types to find the reference), so the guide search matches a shortcut (e.g. "bold",
// "indent") even though the page has no plain body.
function shortcutsSectionText(sec) {
  return GUIDE.filter(e => e.essential && e.essSection === sec)
    .map(e => e.keys.join(' ') + ' ' + e.essLabel).join(' ') + ' ' + sec + ' keyboard shortcuts';
}

// The `?` chrome button opens the one help surface — the Concept guide, on its Shortcuts
// home entry. It is a toggle (press again to close); the guide handles click-away/Escape.
const scToggle = document.getElementById('sc-toggle');
scToggle.addEventListener('click', e => { e.stopPropagation(); toggleGuide('shortcuts'); });
// Mark every occurrence of `q` (already lowercased) in the guide entry's text, like document
// search's highlightContent: walk text nodes and split each into text + <mark> + rest, so it
// operates on textContent (never innerHTML) and can't inject. Marks all hits (a guide entry is
// short) rather than only the earliest.
function highlightGuideMatch(root, q) {
  if (!q) return;
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes = [];
  let n;
  while ((n = walker.nextNode())) nodes.push(n);
  for (const tn of nodes) {
    const text = tn.textContent;
    const lo = text.toLowerCase();
    if (!lo.includes(q)) continue;
    const frag = document.createDocumentFragment();
    let from = 0, i;
    while ((i = lo.indexOf(q, from)) !== -1) {
      if (i > from) frag.appendChild(document.createTextNode(text.slice(from, i)));
      const mark = document.createElement('mark');
      mark.textContent = text.slice(i, i + q.length);
      frag.appendChild(mark);
      from = i + q.length;
    }
    if (from < text.length) frag.appendChild(document.createTextNode(text.slice(from)));
    tn.parentNode.replaceChild(frag, tn);
  }
}
// The guide is the one help surface. `?` (and the help chords) toggle it: open on
// `shortcuts` if closed, close if already open. `guideOpen()` reads the modal's own state.
function guideOpen() { return dialogSession.isOpen() && ioCard.classList.contains('guide-open'); }
function toggleGuide(initialId) {
  if (guideOpen()) { dialogSession.cancel(); return; }
  openGuide(initialId || 'shortcuts');
}
// ── #1510: what a filter says when it changes the list under a caret that never moved ───────────
// The concept guide and the File menu filter a list under a caret that never moves, so they must
// announce the change, as the builder (#1474) and the document search do.
//
// Pure. `emptyMsg` is passed IN, read off the rendered node by the caller, so the announcement and
// the screen cannot drift apart: two strings for one state let the list paint one sentence while
// the live region speaks another.
function filterResultSay(n, emptyMsg) {
  if (!n) return emptyMsg;
  return n === 1 ? '1 result' : n + ' results';
}
function openGuide(initialId) {
  armChromeReturn();
  document.getElementById('sc-toggle')?.setAttribute('aria-expanded', 'true');
  const CATS = [
    { id:'shortcuts',      label:'Shortcuts' },
    { id:'getting-around', label:'Getting around' },
    { id:'writing',        label:'Writing & formatting' },
    { id:'todos',          label:'To-dos & organizing' },
    { id:'dates',          label:'Dates & agenda' },
    { id:'generators',     label:'Generators' },
    { id:'compute',        label:'Compute' },
    { id:'links',          label:'Links & knowledge' },
    { id:'files',          label:'Files & folders' },
    { id:'recipes',        label:'Put it together' },
  ];
  const entries = GUIDE.filter(e => e.cat);            // every guide entry, in order
  const catLabels = Object.fromEntries(CATS.map(c => [c.id, c.label]));
  let activeId = (initialId && entries.some(e => e.id === initialId)) ? initialId
               : (entries[0] && entries[0].id);
  let filterQ  = '';
  ioCard.classList.add('guide-open');
  fitDialogViewport(ioCard, true);
  // The shared io-card is reused across dialogs, each of which sets its own aria-label on open
  // (see openInsertDialog / the Properties, Schedule, template dialogs), so the guide must set its own
  // or a screen reader announces whatever the LAST dialog set. (#560)
  ioCard.setAttribute('aria-label', 'Concept guide');
  ioCard.innerHTML =
    '<div class="guide-wrap">' +
      '<div class="guide-header" role="search">' +
        '<span class="guide-title" role="heading" aria-level="2">Concept guide</span>' +
        '<button type="button" class="guide-close close-btn" title="Close (Esc)" aria-label="Close guide"></button>' +
        '<input class="guide-search" type="search" placeholder="Search guide…" aria-label="Search guide" data-first>' +
      '</div>' +
      '<div class="guide-body">' +
        '<select class="guide-topics" aria-label="Guide topic"></select>' +
        '<nav class="guide-nav" aria-label="Guide topics"></nav>' +
        '<div class="guide-pane" tabindex="-1" role="document" aria-label="Guide content"></div>' +
      '</div>' +
    '</div>';
  function close() { if (restoreChromeReturn()) dialogSession.dropReturn(); document.getElementById('sc-toggle')?.setAttribute('aria-expanded', 'false'); closeIo(); }
  dialogSession.open(close, { to: document.getElementById('sc-toggle') });
  const closeBtn = ioCard.querySelector('.guide-close');
  setIcon(closeBtn, { fa: 'fa-solid fa-xmark', fb: '✕' });
  closeBtn.addEventListener('click', close);
  const searchEl = ioCard.querySelector('.guide-search');
  const nav      = ioCard.querySelector('.guide-nav');
  const topics = ioCard.querySelector('.guide-topics');
  topics.addEventListener('change', () => selectItem(topics.value));
  topics.addEventListener('keydown', e => {
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
  });
  const pane     = ioCard.querySelector('.guide-pane');
  function matchEntry(e, q) {
    // searchText: extra haystack for an entry with a bodyHtml (no plain e.body to index) —
    // the Shortcuts entry supplies its keys + labels so a search for "bold"/"indent" finds it.
    const extra = typeof e.searchText === 'function' ? e.searchText() : '';
    const hay = ((e.title||'') + ' ' + (catLabels[e.cat]||'') + ' ' + (e.body||'') + ' ' + extra + ' ' +
      (e.examples||[]).map(x => x.syn + ' ' + x.desc).join(' ')).toLowerCase();
    return hay.includes(q);
  }
  function visibleEntries() {
    const q = filterQ.trim().toLowerCase();
    return q ? entries.filter(e => matchEntry(e, q)) : entries;
  }
  // The left list is two-level: a category header per group, then each entry as
  // its own clickable item. Search filters the items and hides empty groups.
  function renderNav() {
    topics.replaceChildren();
    const visIds = new Set(visibleEntries().map(e => e.id));
    let html = '';
    for (const c of CATS) {
      const items = entries.filter(e => e.cat === c.id && visIds.has(e.id));
      if (!items.length) continue;
      const group = document.createElement('optgroup');
      group.label = c.label;
      for (const e of items) group.appendChild(new Option(e.title || e.id, e.id));
      topics.appendChild(group);
      html += '<div class="guide-nav-group" role="heading" aria-level="3">' + escHtml(c.label) + '</div>';
      for (const e of items) {
        html += '<button type="button" class="guide-nav-btn' + (e.id === activeId ? ' active' : '') +
          '" data-id="' + e.id + '"' + (e.id === activeId ? ' aria-current="true"' : '') + '>' + escHtml(e.title || e.id) + '</button>';
      }
    }
    // ONE sentence for this state, so the nav, the reading pane and the announcement cannot
    // tell three different stories about it. The builder's wording, for a sibling that reads alike. (#1510)
    if (!html) html = '<p class="guide-no-results">No topics match your search.</p>';
    nav.innerHTML = html;
    topics.disabled = !visIds.size;
    topics.value = activeId || '';
  }
  // The empty-state words, read back off the RENDERED node rather than re-spelled. (#1510, #1474)
  function guideEmptyMessage() {
    return (nav.querySelector('.guide-no-results')?.textContent || 'No topics match your search.').trim();
  }
  function renderPane() {
    const e = entries.find(x => x.id === activeId);
    if (!e) {
      // TWO different nothings. With a filter that matched nothing there is no topic to pick
      // on the left, so pointing at it is advice the reader cannot take, and the previous entry
      // must not stay on screen. (#1510)
      pane.innerHTML = '<p class="guide-no-results">' +
        escHtml(visibleEntries().length ? 'Pick a topic on the left.' : guideEmptyMessage()) + '</p>';
      return;
    }
    const exHtml = (e.examples||[]).length
      ? '<dl class="guide-ex">' + (e.examples||[]).map(x =>
          '<dt><code>' + escHtml(x.syn) + '</code></dt><dd>' + escHtml(x.desc) + '</dd>').join('') + '</dl>'
      : '';
    // Optional "See also" chips (#597). Each related id points to another entry; a click navigates to
    // it via selectItem. Unknown ids are dropped defensively (a drift test also pins that all exist).
    const relHtml = (e.related||[]).length
      ? '<div class="guide-related" role="group" aria-label="See also">' + '<span class="guide-related-lbl">See also</span>' +
        (e.related||[]).map(id => {
          const t = entries.find(x => x.id === id);
          return t ? '<button type="button" class="guide-related-chip" data-id="' + id + '">' + escHtml(t.title || id) + '</button>' : '';
        }).join('') + '</div>'
      : '';
    // An entry may supply pre-built body HTML (bodyHtml) instead of the plain-text body
    // paragraph — used by the Shortcuts entry to render the grouped key rows. The builder
    // is trusted app HTML (it escHtml's its own dynamic parts); e.body stays escaped.
    const bodyHtml = e.bodyHtml ? e.bodyHtml() : guideBodyHtml(e.body || '');
    // The five Shortcuts entries render one continuous page, so they share one title and drop
    // the category label, which would only repeat it.
    const sc = e.cat === 'shortcuts';
    const title = sc ? 'Keyboard shortcuts' : (e.title || '');
    pane.innerHTML = '<div class="guide-entry">' +
      (sc ? '' : '<div class="guide-cat-badge">' + escHtml(catLabels[e.cat] || e.cat) + '</div>') +
      '<div class="guide-entry-title" role="heading" aria-level="3">' + escHtml(title) + '</div>' +
      bodyHtml + exHtml + relHtml + '</div>';
    // When a search is active, mark the matched text in the shown entry (like document search),
    // so a hit shows WHERE it matched, not just which entry survived the filter.
    const q = filterQ.trim().toLowerCase();
    if (q) highlightGuideMatch(pane, q);
    // A Shortcuts entry scrolls the one page to its own section; the first section and every
    // other entry start at the top, title in view.
    const target = e.scrollTo && e.scrollTo !== SC_SECTIONS[0] && pane.querySelector('#sc-sec-' + e.scrollTo);
    if (target) target.scrollIntoView({ block: 'start' });
    else pane.scrollTop = 0;
    nav.querySelector('.guide-nav-btn.active')?.scrollIntoView({ block: 'nearest' });
  }
  // Selecting only flips the .active class (no nav rebuild) so keyboard focus
  // survives arrow navigation; renderNav is reserved for search changes.
  function selectItem(id) {
    activeId = id;
    topics.value = id;
    nav.querySelectorAll('.guide-nav-btn').forEach(b => { const on = b.dataset.id === id; b.classList.toggle('active', on); on ? b.setAttribute('aria-current', 'true') : b.removeAttribute('aria-current'); });
    renderPane();
  }
  renderNav();
  renderPane();
  // A "See also" chip navigates to the related entry (delegated, survives renderPane rebuilds). (#597)
  pane.addEventListener('click', ev => {
    const chip = ev.target.closest('.guide-related-chip');
    if (chip) { selectItem(chip.dataset.id); pane.focus(); }
  });
  nav.addEventListener('click', e => {
    const btn = e.target.closest('.guide-nav-btn');
    if (!btn) return;
    selectItem(btn.dataset.id);
    btn.focus();
  });
  nav.addEventListener('keydown', e => {
    const btn = e.target.closest('.guide-nav-btn');
    if (!btn) return;
    const items = [...nav.querySelectorAll('.guide-nav-btn')];
    const i = items.indexOf(btn);
    if (e.key === 'ArrowDown') { e.preventDefault(); const n = items[i+1]; if (n) { n.focus(); selectItem(n.dataset.id); } }
    else if (e.key === 'ArrowUp') { e.preventDefault(); const p = items[i-1]; if (p) { p.focus(); selectItem(p.dataset.id); } else searchEl.focus(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); pane.focus(); }
    // Home/End, required of a roving overlay group by ux-discipline §3 ("`Home`/`End` the ends …
    // Ends CLAMP, never wrap"), matching the File menu (the same two-pane shape) for P1.
    // PageUp/PageDown stay UNBOUND on purpose: the File menu does not bind them either, and claiming
    // them here would just invert the same asymmetry (§3 leaves them to scroll the panel).
    else if (e.key === 'Home') { e.preventDefault(); const f = items[0]; if (f) { f.focus(); selectItem(f.dataset.id); } }
    else if (e.key === 'End') { e.preventDefault(); const l = items[items.length - 1]; if (l) { l.focus(); selectItem(l.dataset.id); } }
    // Esc from the nav CLOSES the guide (the shortcut list says "Esc: close panel"); a
    // focus-the-search move would be invisible. (#826)
    else if (e.key === 'Escape') { e.stopPropagation(); close(); }
  });
  pane.addEventListener('keydown', e => {
    // ArrowLeft back to the nav, so a keyboard reader who stepped right can step back. The File
    // menu binds ArrowLeft for exactly this, so the pair is P1 symmetry, not a new key.
    if (e.key === 'ArrowLeft') {
      if (topics.offsetWidth) { e.preventDefault(); topics.focus(); return; }
      const active = nav.querySelector('.guide-nav-btn.active') || nav.querySelector('.guide-nav-btn');
      if (active) { e.preventDefault(); active.focus(); return; }
    }
    if (e.key === 'Escape') { e.stopPropagation(); close(); }   // #826: same from the reading pane
  });
  // The last thing spoken (#1510), so a keystroke that does not change the RESULT stays quiet. A
  // count re-read on every letter is a stutter; the state changing is the thing worth saying.
  let _lastSaid = null;
  function sayFilter(n) {
    const msg = filterResultSay(n, guideEmptyMessage());
    if (msg === _lastSaid) return;
    _lastSaid = msg;
    announce(msg);
  }
  searchEl.addEventListener('input', () => {
    filterQ = searchEl.value;
    const vis = visibleEntries();
    // keep the current topic if it still matches; otherwise jump to the first hit
    if (vis.length && !vis.some(e => e.id === activeId)) activeId = vis[0].id;
    // When NOTHING matches, stop pointing at an entry the filter just excluded, so the left
    // pane's "No topics match" is not contradicted by that entry on the right. (#1510)
    else if (!vis.length) activeId = null;
    renderNav();
    renderPane();
    sayFilter(vis.length);   // P4-4/P3-5: the list changed under a caret that never moved
  });
  searchEl.addEventListener('keydown', e => {
    if (isImeKey(e)) { e.stopPropagation(); return; }
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      if (topics.offsetWidth) { topics.focus(); return; }
      const first = nav.querySelector('.guide-nav-btn');
      if (first) { first.focus(); selectItem(first.dataset.id); }
      // A key that cannot act on an empty list says why rather than doing nothing at all (#1474).
      else announce(guideEmptyMessage());
    }
    if (e.key === 'Enter') {
      e.preventDefault();
      if (!nav.querySelector('.guide-nav-btn')) announce(guideEmptyMessage());
    }
    if (e.key === 'Escape') { e.stopPropagation(); close(); }
  });
  requestAnimationFrame(() => focusOnOpen(searchEl, ioCard));
}
