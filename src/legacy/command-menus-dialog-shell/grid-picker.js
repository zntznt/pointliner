
// @table reuses the slash popup. Arrows size, Enter/Tab confirm, Esc cancels.
// The default is 3×3 including the header.
const SIZE_PICKER_MAX = 8;
function isSizePickerOpen() { return !!slashState?.grid; }

function openSizePicker(content, slashOffset, onConfirm) {
  // Reuse the spawning slash/@ popup's caret anchor: the picker is the SAME element,
  // already positioned at the caret by positionSlashMenu. Capture its left/top and
  // re-apply after swapping in the grid. We must NOT re-run positionSlashMenu here —
  // slashApply has already stripped the trigger text from `content`, so the DOM walk
  // would find no node to measure and reset the popup to 0,0 (the top-left bug).
  const left = slashMenu.style.left, top = slashMenu.style.top;
  hideSlashMenu();
  const picker = { rows: 3, cols: 3, onConfirm, content, slashOffset };
  slashState = { grid: picker, close: closeSizePicker };
  renderSizePicker();
  slashMenu.style.left = left;
  slashMenu.style.top = top;
  slashMenu.style.maxHeight = '';
  // The grid popup is narrower than the command list, so the menu's right-edge
  // overflow correction can only over-shift; nudge back on-screen if needed.
  requestAnimationFrame(() => {
    if (slashState?.grid !== picker || picker.wrap.parentNode !== slashMenu) return;
    const mr = slashMenu.getBoundingClientRect();
    if (mr.right  > window.innerWidth  - 8) slashMenu.style.left = (window.innerWidth  - mr.width  - 8) + 'px';
    if (mr.bottom > usableBottom()) slashMenu.style.top  = Math.max(8, usableBottom() - mr.height) + 'px';
  });
}

function renderSizePicker() {
  const sizePickerState = slashState?.grid;
  if (!sizePickerState) return;
  const { rows, cols } = sizePickerState;
  slashMenu.innerHTML = '';
  slashMenu.classList.add('sp-mode');
  const wrap = document.createElement('div');
  sizePickerState.wrap = wrap;
  wrap.id = 'size-picker';
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-label', 'Table size. Arrow keys to size, Enter to create, Escape to cancel');
  const grid = document.createElement('div');
  grid.className = 'sp-grid';
  grid.style.gridTemplateColumns = `repeat(${SIZE_PICKER_MAX}, 15px)`;
  for (let r = 0; r < SIZE_PICKER_MAX; r++) for (let c = 0; c < SIZE_PICKER_MAX; c++) {
    const cell = document.createElement('div');
    cell.className = 'sp-cell' + (r < rows && c < cols ? ' on' : '');
    cell.addEventListener('mouseenter', e => {
      if (slashState?.grid?.wrap !== wrap || !realHover(e)) return;
      sizePickerState.rows = r + 1; sizePickerState.cols = c + 1;
      renderSizePicker();
    });
    cell.addEventListener('mousedown', e => {
      if (slashState?.grid?.wrap !== wrap) return;
      e.preventDefault();
      sizePickerState.rows = r + 1; sizePickerState.cols = c + 1;
      sizePickerConfirm();
    });
    grid.appendChild(cell);
  }
  wrap.appendChild(grid);
  const label = document.createElement('div');
  label.className = 'sp-label'; label.setAttribute('aria-live', 'polite');
  label.textContent = `${rows} × ${cols}`;
  wrap.appendChild(label);
  const hint = document.createElement('div');
  hint.className = 'sp-hint';
  hint.textContent = '↑↓←→ size · Enter create · Esc cancel';
  wrap.appendChild(hint);
  slashMenu.appendChild(wrap);
  slashMenu.classList.add('on');
}

function sizePickerMove(dRow, dCol) {
  const sizePickerState = slashState?.grid;
  if (!sizePickerState) return;
  sizePickerState.rows = Math.max(1, Math.min(SIZE_PICKER_MAX, sizePickerState.rows + dRow));
  sizePickerState.cols = Math.max(1, Math.min(SIZE_PICKER_MAX, sizePickerState.cols + dCol));
  renderSizePicker();
}

function sizePickerConfirm() {
  const sizePickerState = slashState?.grid;
  if (!sizePickerState) return;
  const { rows, cols, onConfirm } = sizePickerState;
  closeSizePicker();
  onConfirm(rows, cols);
}

function closeSizePicker() {
  if (!isSizePickerOpen()) return;
  const { wrap } = slashState.grid;
  slashState = null;
  slashMenu.classList.remove('sp-mode');
  if (wrap.parentNode !== slashMenu) return;
  wrap.remove();
  slashMenu.classList.remove('on');
}
