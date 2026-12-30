
// ─── zoom / breadcrumb ───────────────────────────────────────────────────────

// Commit any in-progress edit (flush text + refold artifacts via exitEdit's blur
// path). Called centrally at the top of render() so no restructure/navigation can
// strand a node's unfolded {…} shorthand in node.text as raw text — the focus-
// preserving panels/controls (footer backlinks, bullets, collapse carets) suppress
// the blur that normally refolds, and a full render destroys the editing element.
// No-op if nothing is editing, or if the natural blur already fired (not
// [data-editing]). exitEdit for normal nodes does not call render(), so calling
// this from render() is not re-entrant.
function commitActiveEdit() {
  if (activeContentId == null) return;
  document.querySelector(`.node-content[data-id="${activeContentId}"][data-editing]`)?.blur();
}
// #1613: the storage key of "Remove unused points on zoom out" (File menu, Settings): whether the point
// render() mints for an empty zoom is removed on the way out. On by default. An app preference, so it
// lives in localStorage beside TOOLBAR_PREF_KEY and never reaches the file. Read once here, before the
// first render can need it; a blocked or malformed read leaves the default.
const ZOOM_CLEANUP_KEY = 'pl-zoom-cleanup';
// Pure: the stored string to the setting. Only an explicit 'off' turns it off, so a missing key, a
// private window or a value some later version wrote all land on the default.
function zoomCleanupFromStored(raw) { return raw !== 'off'; }
let zoomCleanup = true;
try { zoomCleanup = zoomCleanupFromStored(localStorage.getItem(ZOOM_CLEANUP_KEY)); } catch (_) { /* private mode: keep the default */ }
// #1613: which point leaving viewport `vp` removes, or null. Pure; `cleanup` is the reader's setting.
// Only render's own mark (never a point the reader made with Enter), and only the lone child.
// Emptiness is re-checked HERE rather than trusted from the mark, so a provisional point the reader
// typed into is a real point and stays; one they typed into and cleared again is empty and goes.
// Re-checked through isEmptyPoint, not a list kept here, so no content kind is missed (#1580).
// Asked with ignoreStamps, the rule the three fill doors use (#1596): typing and clearing leaves
// created/edited stamps behind, which show nothing (#1613). A note, a property, a child, a pill
// or a base is still content, so the point stays.
function provisionalToDrop(vp, cleanup) {
  if (!cleanup || !vp || !Array.isArray(vp.children) || vp.children.length !== 1) return null;
  const only = vp.children[0];
  if (!only || !only._provisional) return null;
  if (!isEmptyPoint(only, { ignoreStamps: true })) return null;
  return only;
}
// #1573: drop the point render() minted for an empty viewport, once that viewport is left, when
// provisionalToDrop says it goes.
function dropProvisionalChild(vpId) {
  const vp = vpId ? nodeById(vpId) : null;
  const only = provisionalToDrop(vp, zoomCleanup);
  if (!only) return;
  vp.children.length = 0;
  nodeMap.delete(only.id); parentMap.delete(only.id);
  markDirty();
}

// Where the first visible character of a point's text sits on screen, or null.
function firstCharRect(el) {
  if (!el) return null;
  const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT), r = document.createRange();
  while (walk.nextNode()) {
    const at = walk.currentNode.data.search(/\S/);
    if (at < 0) continue;
    r.setStart(walk.currentNode, at); r.setEnd(walk.currentNode, at + 1);
    const b = r.getBoundingClientRect();
    if (b.height) return b.bottom > 0 && b.top < innerHeight ? b : null;
  }
  return null;
}
// The offset and scale that lay a title (its box, its first character) over the line it came from.
function glideFrom(from, to, box) {
  if (!from || !to || !box || !(from.height > 0) || !(to.height > 0)) return null;
  const s = Math.min(1, from.height / to.height);
  return { s, x: from.left - box.left - s * (to.left - box.left), y: from.top - box.top - s * (to.top - box.top) };
}
// The opened point's line becomes the title. No line on screen (a link, a search hit), no motion.
function glideTitle(from) {
  const te = document.querySelector('.zoom-title:not(.zoom-title-base)');
  if (!from || !te || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
  fitZoomTitle(te);   // its final size, before measuring
  const g = glideFrom(from, firstCharRect(te), te.getBoundingClientRect());
  if (!g) return;
  te.style.setProperty('--glide', `translate(${g.x}px,${g.y}px) scale(${g.s})`);
  te.classList.add('zoom-glide');
  te.addEventListener('animationend', e => { if (e.target === te) te.classList.remove('zoom-glide'); });
}
function zoomInto(id, toWrite = false) {   // toWrite: a journal day, opened to add to it
  const from = firstCharRect(document.querySelector(`#outline .node-content[data-id="${CSS.escape(id)}"]`));
  zoomRoot.to(id); render();   // render() commits any active edit
  // Land focus IN the zoomed view (#816, UXP-210): the first child is where a keyboard user zooms to work.
  // Not by tap: that raises the keyboard over a page opened to be read. Esc works anyway.
  const vp = nodeById(id);
  if (!toWrite && IS_TOUCH && document.body.classList.contains('pointer-nav')) document.activeElement?.blur();
  else if (vp?.children?.length) focusNode(vp.children[0].id);
  else document.querySelector('.zoom-title')?.focus();
  // #953: that focus is the app's choice, so the strip it raises for the child starts down.
  hideBlPanel();
  glideTitle(from);
}
function zoomTo(id)   { zoomRoot.to(id); render(); }

// Only animate a user retracing the outline, not arbitrary jumps via zoomTo.
function returnToAncestor(id) {
  const title = document.querySelector('#outline .zoom-title[data-id]');
  const from = title && !matchMedia('(prefers-reduced-motion: reduce)').matches && firstCharRect(title);
  const bar = document.getElementById('toolbar');
  if (!from || from.bottom <= bar.getBoundingClientRect().bottom) return zoomTo(id);
  const width = title.getBoundingClientRect().width, fontSize = getComputedStyle(title).fontSize;
  const text = title.innerText, point = title.dataset.id;
  zoomTo(id);
  const outline = document.getElementById('outline');
  // Wait for breadcrumb layout and caret restoration. Another zoom cancels the trip.
  requestAnimationFrame(() => {
    if (zoomRoot.id !== id) return;
    const row = outline.querySelector(`.node-content[data-id="${CSS.escape(point)}"]`);
    const line = firstCharRect(row);
    if (!line || line.bottom <= bar.getBoundingClientRect().bottom) return;
    const copy = document.createElement('div');
    copy.className = 'zoom-return';
    copy.inert = true;
    copy.setAttribute('aria-hidden', 'true');
    copy.textContent = text;
    Object.assign(copy.style, { width: width + 'px', fontSize });
    outline.appendChild(copy);
    const glyph = firstCharRect(copy), box = copy.getBoundingClientRect();
    const start = glideFrom(from, glyph, box), end = glideFrom(line, glyph, box);
    if (!start || !end) return copy.remove();
    const transform = g => `translate(${g.x}px,${g.y}px) scale(${g.s})`;
    copy.style.transform = transform(start);
    copy.style.setProperty('--glide', transform(end));
    row.classList.add('zoom-landing');
    const clear = () => { copy.remove(); row.classList.remove('zoom-landing'); };
    copy.addEventListener('animationend', clear);
    copy.addEventListener('animationcancel', clear);
  });
}

// Fit the zoomed point's title inside its max height (--zoom-title-max). Shrink the font
// from the CSS start size (--zoom-title-size, 30px desktop / 22px mobile) down to the
// body-text floor; if it still overflows at the floor, the CSS max-height + overflow-y
// let it scroll. Runs on zoom, on title edit, and on resize (width changes the wrap).
const ZOOM_TITLE_MIN = 17;   // px floor = body text size; never smaller
function fitZoomTitle(el) {
  if (!el || !el.isConnected || el.classList.contains('zoom-title-base')) return;
  // Start from the size the CSS wants (reads the custom property, so the mobile 22px and
  // desktop 30px both work), then step down until it fits or hits the floor.
  const start = parseFloat(getComputedStyle(el).getPropertyValue('--zoom-title-size')) || 30;
  el.style.fontSize = start + 'px';
  // If it already fits at the start size, done.
  if (el.scrollHeight <= el.clientHeight) return;
  let size = start;
  while (size > ZOOM_TITLE_MIN && el.scrollHeight > el.clientHeight) {
    size = Math.max(ZOOM_TITLE_MIN, size - 1);
    el.style.fontSize = size + 'px';
  }
  // At the floor it may still overflow — CSS overflow-y:auto scrolls it within the cap.
}
