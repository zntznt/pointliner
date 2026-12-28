
// ── column panel one-time init ────────────────────────────────────────────
const _mtColPanel = document.getElementById('mt-colpanel');
_mtColPanel.addEventListener('mousedown', e => e.preventDefault());
_mtColPanel.addEventListener('keydown', e => {
  const items = [..._mtColPanel.querySelectorAll('.mt-col-item:not(.mt-col-disabled)')];
  if (!items.length) return;
  const idx = items.indexOf(document.activeElement);
  if (e.key === 'ArrowDown') { e.preventDefault(); items[(idx + 1) % items.length]?.focus(); }
  else if (e.key === 'ArrowUp') { e.preventDefault(); items[(idx - 1 + items.length) % items.length]?.focus(); }
  else if (e.key === 'Home') { e.preventDefault(); items[0]?.focus(); }
  else if (e.key === 'End') { e.preventDefault(); items[items.length - 1]?.focus(); }
  else if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); document.activeElement?.dispatchEvent(new MouseEvent('mousedown', { bubbles: true })); }
  else if (e.key === 'Escape') { e.preventDefault(); hideColPanel(); }
});
document.addEventListener('click', e => {
  // The header-cell opener stops propagation when it opens the panel, so a click that
  // reaches here is always "outside" — close unless it landed inside the panel. A
  // mousedown-activated opener's own click tail is swallowed once by the guard (#811).
  if (Date.now() < _mtPanelOpenGuard) { _mtPanelOpenGuard = 0; return; }
  if (!e.target.closest('#mt-colpanel')) hideColPanel();
});
