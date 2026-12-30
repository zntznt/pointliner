function zoomOut() {
  if (!zoomRoot.id) return;
  const path = pathTo(zoomRoot.id);
  returnToAncestor((!path || path.length <= 2) ? null : (path[path.length-2].id === root.id ? null : path[path.length-2].id));
}

function renderBreadcrumb() {
  const bar = document.getElementById('breadcrumb-row');
  if (!zoomRoot.id) { bar.classList.remove('visible', 'inline'); bar.innerHTML = ''; return; }
  const path = pathTo(zoomRoot.id) || [];
  bar.innerHTML = ''; bar.classList.add('visible');
  const step = (label, fn) => {
    const s = document.createElement('span'); s.className = 'crumb-step';
    s.append(mkCrumb(label, fn), mkSep()); bar.appendChild(s); return s;
  };
  step('Home', () => returnToAncestor(null));
  const more = step('…', () => showFoldedCrumbs(bar));
  more.id = 'crumb-more'; more.hidden = true;
  more.firstChild.setAttribute('role', 'button'); more.firstChild.setAttribute('aria-haspopup', 'menu');
  path.slice(1,-1).forEach(a => step(crumbLabel(a), () => returnToAncestor(a.id)));
  const ce = mkCrumb(crumbLabel(path[path.length-1]), null); ce.classList.add('current'); bar.appendChild(ce);
  requestAnimationFrame(fitBreadcrumb);
}
// One line, between the save status and the search field. A long path folds into "…", oldest step
// first, then Home; last, the current title is cut. Only a window with no gap gives it a row.
function fitBreadcrumb() {
  const bar = document.getElementById('breadcrumb-row'), search = document.getElementById('search-wrap');
  if (!bar.classList.contains('visible') || search.matches(':focus-within')) return;   // the focused field is wider; refits when it narrows
  const seat = document.getElementById('save-status'), more = document.getElementById('crumb-more');
  const cur = bar.lastElementChild, steps = [...bar.querySelectorAll('.crumb-step:not(#crumb-more)')];
  const over = () => {
    const edge = !bar.classList.contains('inline') ? bar.getBoundingClientRect().right - parseFloat(getComputedStyle(bar).paddingRight)
      : getComputedStyle(search).position === 'absolute' ? search.getBoundingClientRect().left - 16 : bar.getBoundingClientRect().right;
    return Math.ceil(cur.getBoundingClientRect().right - edge - .5);
  };
  const fold = () => {
    cur.style.maxWidth = ''; more.hidden = true;
    steps.forEach(s => { s.hidden = false; });
    for (const s of [...steps.slice(1), steps[0]]) { if (over() <= 0) break; s.hidden = true; more.hidden = false; }
    const say = steps.filter(s => s.hidden).map(s => s.firstChild.textContent).join(' › ');
    more.firstChild.title = say; more.firstChild.setAttribute('aria-label', 'Hidden steps: ' + say);
    if (over() <= 0) return true;
    const w = cur.offsetWidth - over();
    cur.style.maxWidth = Math.max(w, 0) + 'px';
    return w >= 56;
  };
  if (seat.nextElementSibling !== bar) seat.after(bar);
  bar.classList.add('inline');
  if (fold()) return;
  bar.classList.remove('inline');
  document.getElementById('doc-tabs').after(bar);
  fold();
}
function showFoldedCrumbs(bar) {
  mtGuardPanelDismiss();   // opened by a click: its own tail must not dismiss it
  const panel = document.getElementById('mt-colpanel');
  panel.innerHTML = '';
  const { addItem } = mtMenuBuilder(panel);
  bar.querySelectorAll('.crumb-step[hidden]').forEach(s => addItem(s.firstChild.textContent, { onApply: () => s.firstChild.click() }));
  mtOpenMenu(panel, bar.querySelector('#crumb-more .crumb'));
}
// A base has no prose title (its text is the table markdown), so show a clean label
// rather than a row of pipes in the breadcrumb.
function crumbLabel(n) { return n && n.type === 'base' ? '▦ Base' : ((n && displayTitle(n)) || '(untitled)'); }
function mkCrumb(t, fn) {
  const s = document.createElement('span');
  s.className = 'crumb';
  s.textContent = t;
  s.title = t;
  s.setAttribute('aria-label', t);
  if (fn) {
    s.setAttribute('role', 'link');
    s.setAttribute('tabindex', '0');
    s.addEventListener('click', fn);
    s.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); fn(); } });
  }
  return s;
}
function mkSep() { const s=document.createElement('span'); s.className='crumb-sep'; s.textContent='›'; return s; }
