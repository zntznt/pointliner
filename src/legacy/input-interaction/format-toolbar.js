
// ─── selection toolbar ───────────────────────────────────────────────────────

const selTb = document.getElementById('sel-tb');
selTb.addEventListener('mousedown', e => e.preventDefault());

function buildSelTb() {
  selTb.innerHTML = '';
  FORMAT_CMDS.forEach((cmd, i) => {
    if (i === 4) { const sep = document.createElement('div'); sep.className = 'cmd-sep'; selTb.appendChild(sep); }
    const ic = document.createElement('div');
    ic.className = 'cmd-icon';
    ic.setAttribute('role', 'button');
    ic.setAttribute('tabindex', '-1');
    ic.setAttribute('aria-label', cmd.label);
    setIcon(ic, { fa:cmd.fa, fb:cmd.icon });
    ic.title = cmd.label;
    ic.addEventListener('mousedown', e => { e.preventDefault(); applyInlineFormat(cmd.id); });
    selTb.appendChild(ic);
  });
  const sep2 = document.createElement('div'); sep2.className = 'cmd-sep'; selTb.appendChild(sep2);
  // link wraps the selection; footnote converts the selection into a note
  const linkIc = document.createElement('div');
  linkIc.className = 'cmd-icon';
  linkIc.setAttribute('role', 'button');
  linkIc.setAttribute('tabindex', '-1');
  linkIc.setAttribute('aria-label', 'Link');
  setIcon(linkIc, { fa:'fa-solid fa-link', fb:'⌘' });
  linkIc.title = 'Link';
  linkIc.addEventListener('mousedown', e => { e.preventDefault(); applyInlineFormat('link'); });
  selTb.appendChild(linkIc);
  const fnIc = document.createElement('div');
  fnIc.className = 'cmd-icon seltb-fn'; // hidden for cell selections (footnotes are node-level)
  fnIc.setAttribute('role', 'button');
  fnIc.setAttribute('tabindex', '-1');
  fnIc.setAttribute('aria-label', 'Convert to footnote');
  setIcon(fnIc, { fa:'fa-solid fa-superscript', fb:'†' });
  fnIc.title = 'Convert to footnote';
  fnIc.addEventListener('mousedown', e => { e.preventDefault(); convertToFootnote(); });
  selTb.appendChild(fnIc);
  selTb.querySelectorAll('.cmd-icon').forEach((el, i) => { el.id = 'seltb-opt-' + i; });
}
buildSelTb();

// #1542: the toolbar's keyboard door. Alt+F10 from the caret roves the icons the way the { picker
// roves its rows: focus and the selection stay in the point (aria-activedescendant), so every
// action still reads the live selection, and Enter/Space dispatch the icon's own mousedown, as
// #bpop does. Any other key leaves the toolbar and does its usual job.
let selTbKbd = null;   // { host, idx } while the toolbar owns the arrows
// Pure: what one key does to the toolbar. null = not ours; {to} = rove; {run} = activate the
// icon at that index; {exit} = leave the toolbar (pass: and let the key act as it normally would).
function selTbKey(e, active, count) {
  if (!count) return null;
  const mod = e.ctrlKey || e.metaKey || e.altKey || e.shiftKey;
  if (active == null) return e.key === 'F10' && e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey ? { to: 0 } : null;
  if (mod) return { exit: true, pass: true };
  if (e.key === 'Escape') return { exit: true };
  if (e.key === 'Enter' || e.key === ' ') return { run: active };
  if (!/^(Arrow(Left|Right|Up|Down)|Home|End)$/.test(e.key)) return { exit: true, pass: true };
  return { to: roveIndex(e.key, active, count) ?? active };   // null at an end: hold, never let it collapse the selection
}
const selTbItems = () => [...selTb.querySelectorAll('.cmd-icon')].filter(el => el.offsetParent);   // the footnote icon hides in cells
function setSelTbActive(items, i) {
  const host = selTbKbd?.host || document.activeElement;
  selTbKbd = { host, idx: i };
  items.forEach((el, j) => el.classList.toggle('kb-active', j === i));
  host?.setAttribute('aria-activedescendant', items[i].id);
}
function endSelTbKbd() {
  if (!selTbKbd) return;
  selTb.querySelectorAll('.kb-active').forEach(el => el.classList.remove('kb-active'));
  if (selTbKbd.host?.getAttribute('aria-activedescendant')?.startsWith('seltb-opt-')) selTbKbd.host.removeAttribute('aria-activedescendant');
  selTbKbd = null;
}
// outline capture: after document's window guard, before the point's Enter and Escape
document.getElementById('outline').addEventListener('keydown', e => {
  if (e.defaultPrevented || isImeKey(e)) return;
  const items = selTb.classList.contains('on') ? selTbItems() : [];
  const step = selTbKey(e, selTbKbd ? selTbKbd.idx : null, items.length);
  if (!step) return;
  if (step.pass) { endSelTbKbd(); return; }
  e.preventDefault(); e.stopPropagation();
  if (step.exit) endSelTbKbd();
  else if (step.run != null) { endSelTbKbd(); items[step.run].dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })); }
  else setSelTbActive(items, step.to);
}, true);

document.getElementById('nsb-copy').addEventListener('click', copySelection);
document.getElementById('nsb-export-md').addEventListener('click', exportSelectionToMarkdown);
document.getElementById('nsb-indent').addEventListener('click', indentSelected);
document.getElementById('nsb-outdent').addEventListener('click', outdentSelected);
document.getElementById('nsb-delete').addEventListener('click', deleteSelected);
document.getElementById('nsb-clear').addEventListener('click', clearSelection);
