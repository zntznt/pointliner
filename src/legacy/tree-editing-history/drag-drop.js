
// ─── drag and drop ───────────────────────────────────────────────────────────

let dragId = null;
let dragIds = null;
let dragDropInfo = null;
let bulletDragMoved = false;
const dropLine = document.getElementById('drop-line');

function isDescOf(ancId, nodeId) {
  const anc = nodeById(ancId);
  if (!anc) return false;
  function walk(n) { for (const c of n.children) { if (c.id === nodeId || walk(c)) return true; } return false; }
  return walk(anc);
}

function clearDropVisuals() {
  dropLine.style.display = 'none';
}
// One mark for mouse and touch: a line where the point will land, stepped in when it lands as a child.
function showDropLine(rr, cLeft, position) {
  const left = cLeft + (position === 'child' ? IND : 0);
  dropLine.style.display = 'block';
  dropLine.style.top   = (position === 'before' ? rr.top : rr.bottom) - 1 + 'px';
  dropLine.style.left  = left + 'px';
  dropLine.style.width = Math.max(0, rr.right - left - 8) + 'px';
}

function clearAllDrag() {
  clearDropVisuals();
  document.querySelectorAll('.dragging').forEach(el => el.classList.remove('dragging'));
}

// The bullet's "usual operations" (#1343): click zooms into the point (a paragraph folds instead), Enter/Space
// or a right-click opens the point menu, and a 200ms hover dwell does too (not while THIS point is being
// edited, so the menu never covers the text you are typing). Corkboard cards share it. The caller still wires drag (attachDragHandlers) and, on touch, attachBulletTouchGestures.
let bpopDue = 0;   // when the menu a hover asked for is due
function attachBulletMenuGestures(bullet, node) {
  bullet.addEventListener('click', () => {
    clearTimeout(bpopShowTimer);   // #1873: a click inside the hover dwell must not open the menu after it zooms
    if (bulletDragMoved || bulletLongPressed) { bulletLongPressed = false; return; }
    if (node.type === 'divider') return;
    if (node.type === 'para') { hideBpop(); toggleFold(node.id); return; }
    hideBpop(); zoomInto(node.id);
    if (!_zoomToastShown) { _zoomToastShown = true; flashHint(IS_TOUCH ? 'Zoomed into one point. Tap Home at the top to go back' : 'Zoomed into one point. Esc or the breadcrumb takes you back'); }
  });
  bullet.addEventListener('keydown', e => {
    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); showBulletPopup(node.id, bullet, { keyboard: true }); }
  });
  if (IS_TOUCH) return;   // touch opens the menu via attachBulletTouchGestures (long-press), wired by the caller
  // On movement, not on entry: rows redrawn or scrolled under a still mouse ask for nothing, and after a key closed it a nudge brings it back.
  bullet.addEventListener('mousemove', e => {
    if (!pointerReal || e.buttons) return;
    if (bpop.classList.contains('on') && bpop.dataset.id === node.id && !bpop.dataset.pill) { clearTimeout(bpopTimer); return; }
    if (performance.now() < bpopDue) return;
    bpopDue = performance.now() + 200; clearTimeout(bpopShowTimer);
    bpopShowTimer = setTimeout(() => {
      const editingEl = document.querySelector('.node-content[data-editing]');
      // #1873: a re-render may have replaced this bullet; a detached one would pin the menu at 0,0
      if (!dragId && bullet.isConnected && editingEl?.dataset.id !== node.id) showBulletPopup(node.id, bullet);
    }, 200);
  });
  bullet.addEventListener('mouseleave', () => { bpopDue = 0; clearTimeout(bpopShowTimer); if (bpop.dataset.id === node.id && !bpop.dataset.pill) scheduleBpopHide(); });   // its own menu only, not a pill's or another point's
  // Not left to the dwell: a shortcut pressed first went to another point.
  bullet.addEventListener('contextmenu', e => { e.preventDefault(); showBulletPopup(node.id, bullet); bpop.dataset.asked = node.id; });
  bullet.addEventListener('keydown', e => {   // the menu key sends a contextmenu too, but wants focus in the menu
    if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
    e.preventDefault(); e.stopPropagation(); showBulletPopup(node.id, bullet, { keyboard: true });
  });
}
function attachDragHandlers(bullet, row, node) {
  // HTML5 drag-and-drop never fires on touch; skip it there (long-press menu covers
  // reordering via Move up/down) so a touch-hold doesn't trigger native drag artifacts.
  bullet.draggable = !IS_TOUCH;

  bullet.addEventListener('pointerdown', () => { bulletDragMoved = false; });

  bullet.addEventListener('dragstart', e => {
    bulletDragMoved = true;
    hideBpop();
    dragId = node.id;
    dragIds = (pointSelection.has(node.id) && pointSelection.size > 1) ? new Set(pointSelection.ids()) : null;
    e.dataTransfer.effectAllowed = 'move';
    e.dataTransfer.setData('text/plain', node.id);
    // Custom ghost image showing node text (or count when multi-dragging)
    const ghost = document.createElement('div');
    ghost.textContent = dragIds ? `${dragIds.size} points` : (textForDisplay(node) || '…');
    ghost.style.cssText = 'position:fixed;top:-999px;padding:4px 12px;background:var(--hbg);border:1px solid var(--bdr);border-radius:var(--r-sm);font-size:var(--fs-lg);max-width:280px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;box-shadow:var(--sh-1)';
    document.body.appendChild(ghost);
    e.dataTransfer.setDragImage(ghost, 16, 16);
    setTimeout(() => ghost.remove(), 0);
    requestAnimationFrame(() => {
      if (dragIds) {
        dragIds.forEach(id => document.querySelector(`.node[data-id="${id}"]`)?.classList.add('dragging'));
      } else {
        document.querySelector(`.node[data-id="${node.id}"]`)?.classList.add('dragging');
      }
    });
  });

  bullet.addEventListener('dragend', () => {
    dragId = null;
    dragIds = null;
    dragDropInfo = null;
    clearAllDrag();
  });

  row.addEventListener('dragover', e => {
    if (!dragId) return;
    if (dragIds) {
      if (dragIds.has(node.id) || [...dragIds].some(id => isDescOf(id, node.id))) return;
    } else {
      if (dragId === node.id || isDescOf(dragId, node.id)) return;
    }
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';

    const rr = row.getBoundingClientRect();
    const isTop = e.clientY < rr.top + rr.height * 0.45;
    const contentEl = row.querySelector('.node-content');
    const cLeft = contentEl ? contentEl.getBoundingClientRect().left : rr.left + 36;
    const isChild = !isTop && e.clientX > cLeft;

    const position = isTop ? 'before' : isChild ? 'child' : 'after';
    dragDropInfo = { targetId: node.id, position };

    showDropLine(rr, cLeft, position);
  });

  row.addEventListener('drop', e => {
    e.preventDefault();
    if (!dragId || !dragDropInfo) return;
    const { targetId, position } = dragDropInfo;
    const fromId = dragId;
    const fromIds = dragIds;
    dragId = null; dragIds = null; dragDropInfo = null;
    clearAllDrag();
    if (fromIds) performMultiDrop(fromIds, targetId, position);
    else performDrop(fromId, targetId, position);
  });
}

// Touch gestures on a bullet (HTML5 drag never fires on touch, so this is the touch
// front door for BOTH the node menu AND drag-to-reorder/nest — the latter being the
// only way to change nesting depth on a phone, the whole point of an outliner):
//   • hold still ~450ms                → open the node menu (the desktop hover popup)
//   • move horizontally past a threshold → pick up and DRAG (reorder + nest), like the
//     mouse HTML5 drag; vertical movement first is a scroll and cancels (unchanged).
// The drag reuses the mouse path's drop model exactly (before/after/child via the same
// Y-45%/X-past-content math, the same #drop-line, performDrop).
function attachBulletTouchGestures(bullet, node) {
  let timer = null, sx = 0, sy = 0, dragging = false;
  const cancelTimer = () => { if (timer) { clearTimeout(timer); timer = null; } };

  // Resolve the drop target+position under a touch point, mirroring the dragover handler.
  function dropAt(clientX, clientY) {
    const el = document.elementFromPoint(clientX, clientY);
    const targetRow = el?.closest?.('.node-row');
    const targetNodeEl = targetRow?.closest?.('.node');
    const targetId = targetNodeEl?.dataset?.id;
    if (!targetId || targetId === node.id || isDescOf(node.id, targetId)) return null;
    const rr = targetRow.getBoundingClientRect();
    const isTop = clientY < rr.top + rr.height * 0.45;
    const contentEl = targetRow.querySelector('.node-content');
    const cLeft = contentEl ? contentEl.getBoundingClientRect().left : rr.left + 36;
    const isChild = !isTop && clientX > cLeft;
    return { targetId, position: isTop ? 'before' : isChild ? 'child' : 'after', rr, cLeft };
  }
  function paintDrop(info) {
    if (info) showDropLine(info.rr, info.cLeft, info.position); else clearDropVisuals();
  }
  const endDrag = (commit, clientX, clientY) => {
    if (!dragging) return;
    dragging = false;
    document.querySelector(`.node[data-id="${node.id}"]`)?.classList.remove('dragging');
    const info = commit ? dropAt(clientX, clientY) : null;
    dragDropInfo = null; dragId = null;
    clearDropVisuals();
    if (info) performDrop(node.id, info.targetId, info.position);
    // The flag suppresses the trailing click's zoom; a post-move touchend may not emit a
    // click at all, so clear it ourselves after any such click would have fired — else the
    // NEXT tap on a bullet gets swallowed.
    setTimeout(() => { bulletLongPressed = false; }, 350);
  };

  bullet.addEventListener('pointerdown', e => {
    if (e.pointerType === 'mouse') return;   // a real mouse still uses hover (hybrid devices)
    sx = e.clientX; sy = e.clientY; dragging = false;
    cancelTimer();
    timer = setTimeout(() => {
      timer = null;
      bulletLongPressed = true;              // suppress the trailing click's zoom
      if (navigator.vibrate) try { navigator.vibrate(8); } catch (_) {}
      showBulletPopup(node.id, bullet);
    }, 450);
  });
  bullet.addEventListener('pointermove', e => {
    if (dragging) {
      e.preventDefault();
      paintDrop(dropAt(e.clientX, e.clientY));
      return;
    }
    if (!timer) return;
    const dx = e.clientX - sx, dy = e.clientY - sy;
    // Horizontal intent (and past threshold) → start a drag. A vertical-first move is a
    // scroll: cancel the menu and let the page scroll.
    if (Math.abs(dx) > 10 && Math.abs(dx) > Math.abs(dy)) {
      cancelTimer();
      dragging = true;
      bulletLongPressed = true;              // the trailing click must not also zoom
      // (scroll can't steal the drag: .bullet carries touch-action:none in the hover:none CSS)
      try { bullet.setPointerCapture(e.pointerId); } catch (_) {}
      if (navigator.vibrate) try { navigator.vibrate(8); } catch (_) {}
      dragId = node.id;
      document.querySelector(`.node[data-id="${node.id}"]`)?.classList.add('dragging');
      paintDrop(dropAt(e.clientX, e.clientY));
    } else if (Math.hypot(dx, dy) > 10) {
      cancelTimer();                          // a vertical/scroll move cancels the menu
    }
  });
  bullet.addEventListener('pointerup', e => { cancelTimer(); endDrag(true, e.clientX, e.clientY); });
  bullet.addEventListener('pointercancel', () => { cancelTimer(); endDrag(false); });
}

function performDrop(fromId, targetId, position) {
  if (fromId === targetId || isDescOf(fromId, targetId)) return;
  const fromParent = parentOf(fromId);
  const fromNode   = nodeById(fromId);
  if (!fromParent || !fromNode) return;

  pushUndo();   // single-node drag-reorder must be undoable, like every other structural move
  const fromIdx = fromParent.children.findIndex(c => c.id === fromId);
  fromParent.children.splice(fromIdx, 1);

  if (position === 'child') {
    const target = nodeById(targetId);
    if (!target) { fromParent.children.splice(fromIdx, 0, fromNode); return; }
    if (target.collapsed) target.collapsed = false;
    target.children.push(fromNode);
    parentMap.set(fromNode.id, target);
  } else {
    const tParent = parentOf(targetId);
    if (!tParent) { fromParent.children.splice(fromIdx, 0, fromNode); return; }
    let ti = tParent.children.findIndex(c => c.id === targetId);
    if (ti === -1) { fromParent.children.splice(fromIdx, 0, fromNode); return; }
    if (position === 'after') ti++;
    tParent.children.splice(ti, 0, fromNode);
    parentMap.set(fromNode.id, tParent);
  }

  markDirty();
  render();
}

function performMultiDrop(ids, targetId, position) {
  const toMove = flatRows
    .filter(r => ids.has(r.node.id))
    .filter(r => {
      let p = parentOf(r.node.id);
      while (p && p !== root) { if (ids.has(p.id)) return false; p = parentOf(p.id); }
      return true;
    })
    .map(r => r.node);
  if (!toMove.length) return;
  if (toMove.some(n => n.id === targetId || isDescOf(n.id, targetId))) return;

  pushUndo();
  for (const node of toMove) {
    const par = parentOf(node.id);
    if (!par) continue;
    const idx = par.children.findIndex(c => c.id === node.id);
    if (idx >= 0) par.children.splice(idx, 1);
  }

  if (position === 'child') {
    const target = nodeById(targetId);
    if (!target) return;
    if (target.collapsed) target.collapsed = false;
    for (const node of toMove) { target.children.push(node); parentMap.set(node.id, target); }
  } else {
    const tParent = parentOf(targetId);
    if (!tParent) return;
    let ti = tParent.children.findIndex(c => c.id === targetId);
    if (ti === -1) return;
    if (position === 'after') ti++;
    for (let i = 0; i < toMove.length; i++) {
      tParent.children.splice(ti + i, 0, toMove[i]);
      parentMap.set(toMove[i].id, tParent);
    }
  }

  markDirty();
  clearSelection();
  render();
}
