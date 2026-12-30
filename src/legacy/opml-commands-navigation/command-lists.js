
// ─── commands (unified) ───────────────────────────────────────────────────────

// Point-level commands — change WHAT THIS POINT IS. Triggered by "/".
const BLOCK_CMDS = [
  // Lists — the everyday blocks, shown first
  { id:'ul',      icon:'•',    fa:'fa-solid fa-list-ul',       keys:['list','bullet'], label:'Bullet',     desc:'Plain bullet point, the default block.', ex:'- text', section:'Lists', turn:true },
  { id:'ol',      icon:'1.',   fa:'fa-solid fa-list-ol',       keys:['number','ordered'], label:'Numbered',   desc:'Auto-numbered list; renumbers itself.',   ex:'1. text', section:'Lists', turn:true },
  { id:'todo',    icon:'☐',    fa:'fa-regular fa-square-check', keys:['task','tick'], label:'To-do',     desc:'Checkbox you can tick off.',              ex:'- [ ] text', section:'Lists', turn:true },
  // Headings
  { id:'h1',      icon:'H1',   fa:'',                          keys:['title'], label:'Heading 1',  desc:'Largest section heading.',                ex:'# text', section:'Headings', turn:true },
  { id:'h2',      icon:'H2',   fa:'',                          label:'Heading 2',  desc:'Medium sub-section heading.',             ex:'## text', section:'Headings', turn:true },
  { id:'h3',      icon:'H3',   fa:'',                          label:'Heading 3',  desc:'Smallest heading.',                       ex:'### text', section:'Headings', turn:true },
  // Blocks
  { id:'para',    icon:'¶',    fa:'fa-solid fa-paragraph',     keys:['prose','text','writing'], label:'Paragraph',  desc:'Prose block where Enter makes a line break and Shift+Enter starts a new point.', ex:'text\nmore text', section:'Blocks', turn:true },
  { id:'code',    icon:'</>',  fa:'fa-solid fa-code',          keys:['pre','monospace','snippet'], label:'Code block', desc:'Monospaced code block. Shift+Enter adds lines and Enter exits to a new point.',     ex:'```', section:'Blocks', turn:true },
  { id:'divider', icon:'—',    fa:'fa-solid fa-minus',         keys:['hr','rule','line','separator','break'], label:'Divider',    desc:'Horizontal rule between sections.',       ex:'---', section:'Blocks', turn:true },
  { id:'quote',   icon:'❝',    fa:'fa-solid fa-quote-right',   keys:['blockquote','callout','cite'], label:'Quote',      desc:'Indented blockquote for callouts.',       ex:'> text', section:'Blocks', turn:true },
  { id:'secret',  icon:'🙈',   fa:'fa-solid fa-eye-slash',     keys:['spoiler','hide','blur','hidden'], label:'Secret',     desc:'Hide a line behind a blur until you click or press it to reveal. Good for spoilers or a surprise you do not want to see yet.', ex:'>! hidden text', section:'Blocks' },
  { id:'base',    icon:'▦',    fa:'fa-solid fa-table-cells',   keys:['database','grid','board','kanban','cards','calendar','spreadsheet'], label:'Base',       desc:'A structured table with editable cells, alignment, Calculate and formulas. View it as a table, board, cards, or calendar. Type /base:3x4 for that size, or /base for a 3x3.', ex:'/base:3x4', section:'Blocks' },
  { id:'querybase', icon:'\u{1F50D}', fa:'fa-solid fa-magnifying-glass', label:'Query base', desc:'A base whose rows come from a live search. Columns show each matching point, a property, or a per-point formula, and the rows update as the document changes.', ex:'/querybase', section:'Blocks' },
  { id:'template',icon:'⧉',    fa:'fa-solid fa-stamp',         keys:['stamp','insert'], label:'Template',   desc:'Stamp a saved subtree here. Type /template:name to stamp it directly, or /template for the picker. Save one from a point’s bullet menu.', ex:'/template:weekly review', section:'Blocks' },
  { id:'savetemplate',icon:'⧉',fa:'fa-solid fa-stamp',         label:'Save template',desc:'Save this point and its children as a reusable template. Type /savetemplate:name to save it inline, then stamp copies later with /template:name.', ex:'/savetemplate:weekly review', section:'Blocks' },
  { id:'due',     icon:'📅',   fa:'fa-solid fa-calendar-day',  keys:['date','deadline','when','remind'], label:'Schedule',   desc:'Set a start and/or due date on this point. Type /due:tomorrow to set it inline, or bare /due to open the Schedule dialog. Shows in the Agenda.', ex:'/due:tomorrow · /start:2026-07-01', section:'Organize' },
  // The KEYBOARD half of the "+ Add" door: same capability, same form, reachable without a mouse (#1438).
  { id:'addrow',  icon:'＋',   fa:'fa-solid fa-plus',            keys:['add','another','row','item','entry','like','same','more'], label:'Add another',  desc:'Add a point shaped like the ones around it: fill the values, and the tags and properties are written for you. Works from the list itself or from any row in it. Same form as the + Add door.', ex:'/addrow', section:'Organize' },
  { id:'check',   icon:'✓',    fa:'fa-solid fa-clipboard-check',  keys:['constraint','assert','lint','validate','budget','prose','words'], label:'Check',      desc:'A pass/fail constraint over this point and its children. Point it at numbers (sum(cost) ≤ budget) or at your own words and structure (count("#claim -has:footnote") == 0 flags a claim with no source; words(subtree) ≥ 500). Type /check:expr inline, or /check for the dialog. Find violations with is:failing.', ex:'/check:sum(cost) <= budget', section:'Organize' },
  { id:'alias',   icon:'🏷',   fa:'fa-solid fa-signature',           keys:['aka','synonym'], label:'Aliases',    desc:'Alternate names so links and mentions find this point under more than its title. Type /alias:a, b to set them inline, or /alias for the dialog.', ex:'/alias:wyrm, drake', section:'Organize' },
  { id:'prop',    icon:'▤',    fa:'fa-solid fa-tag',          keys:['property','field','attribute','meta'], label:'Property',   desc:'Set a key:value property on this point, shown as a chip and searchable with key:value. Type /prop:owner=zeo to set it inline, or /prop to fill in the blanks, or bare for the full editor.', ex:'/prop:owner=zeo', section:'Organize' },
  { id:'note',    icon:'≡',    fa:'fa-regular fa-file-lines',           label:'Note',       desc:'Add a plain-text note under this point for context that does not belong on the line. Opens the note editor right below the point, no dialog.', ex:'/note', section:'Organize' },
  { id:'refile',  icon:'⇄',    fa:'fa-solid fa-arrow-right-arrow-left', keys:['move'], label:'Refile', desc:'Move this point and its children under another point. Type /refile:title to move it there directly (or /refile:top to lift it out), or /refile to pick from a tree.', ex:'/refile:Inbox · /refile:top', section:'Organize' },
  { id:'journal', icon:'📖',  fa:'fa-solid fa-book',  keys:['daily','diary','today','log'], label:'Journal',    desc:'Open or create today\'s journal entry. Set a home point via the bullet menu.', ex:'/journal', section:'Organize' },
  { id:'reroll',  icon:'🎲',  fa:'fa-solid fa-dice-d20', keys:['roll','again','all','dice','redraw','resample'], label:'Re-roll this point', desc:'Roll every random pill in this point again at once: dice, picks, tables, decks, estimates. One undo puts them all back, and the roll log files them together.', ex:'/reroll', section:'Organize' },
  { id:'variables', icon:'$', fa:'fa-solid fa-dollar-sign', label:'Variables panel', desc:'Open the Variables panel: every variable in the document with its live value.', ex:'/variables', section:'Organize' },
  { id:'builder', icon:'▤', fa:'fa-solid fa-square-plus', keys:['commands','palette','browse','insert','build','menu'], label:'All commands', desc:'Open All commands: search and insert any point command, generator, or pill from one place. Also on the toolbar and Ctrl/Cmd+K.', ex:'/builder', section:'Organize' },
  { id:'units', icon:'⚖', fa:'fa-solid fa-scale-balanced', keys:['unit','convert','define','custom','measure'], label:'Custom units', desc:'Define your own units (coins, tokens, anything), then convert with {= convert(x, from, to)} or @convert. Built-in length, area, mass, volume and time units already work.', ex:'/units', section:'Organize' },
];

// State entries for the / menu, generated per sequence (default + declared) so a
// user-defined sequence's states are applied exactly like #TODO/#NEXT — one section
// per sequence, sequence→state in a single §7.1 picker pass. Also typeable: just
// write `#KEYWORD ` at the start of the line. The four built-in states keep their
// distinctive icons; other states get active/done icons by their side of the |.
// First sequence claiming a keyword owns it (the MVP collision rule), so entries
// are deduped by keyword. Rebuilt on _varsVer (declaring a sequence is an edit).
const DEFAULT_STATE_ICONS = {
  TODO:    { icon:'☐', fa:'fa-regular fa-square' },
  NEXT:    { icon:'→', fa:'fa-solid fa-angles-right' },
  WAITING: { icon:'⏳', fa:'fa-solid fa-hourglass-half' },
  DONE:    { icon:'✓', fa:'fa-solid fa-square-check' },
};
let _stateCmdsCacheVer = -1, _stateCmdsCached = null; // doc-cache: stateCmds — bespoke (no rootNode override; reads live state via allSequences()), registered read only (see DOC_CACHES)
regDocCache('stateCmds', { read: () => stateCmds() });
function stateCmds() {
  if (_stateCmdsCacheVer === _varsVer && _stateCmdsCached) return _stateCmdsCached;
  const out = [], seen = new Set();
  for (const sq of allSequences()) {
    sq.states.forEach((st, i) => {
      if (seen.has(st)) return; // first sequence claiming a keyword owns it
      seen.add(st);
      const done = i >= sq.doneFrom;
      const ic = DEFAULT_STATE_ICONS[st] ||
        (done ? { icon:'✓', fa:'fa-solid fa-square-check' } : { icon:'○', fa:'fa-regular fa-circle' });
      out.push({
        id: 'state:' + st, icon: ic.icon, fa: ic.fa, label: st,
        desc: done ? 'Mark as done (hides unless show-done).' : `Set the ${sq.name} state.`,
        ex: '#' + st + ' text',
        section: sq.name + ' state',
      });
    });
  }
  _stateCmdsCacheVer = _varsVer; _stateCmdsCached = out;
  return out;
}
// The / pool: static block commands + the per-sequence state entries.
// #1114: which row the slash menu pre-selects. Extracted from the menu updater because it is pure
// sub-logic inside a DOM function, and because a test that re-implements it proves nothing about
// the app.
//
// In order: a typed ":value" keeps its exact verb (so Enter applies it), an exact state word wins, then a
// command's own name (`@table` is Table, not Roll table). The second rule exists because blockCmdsPool() splices BLOCK_CMDS
// before stateCmds() and the checkbox command's id is literally `todo`, so `/TODO` would select a
// markdown checkbox while `/NEXT`, `/WAITING` and `/DONE` all select their state.
function slashActiveIdx(matches, matchWord, hasArg) {
  if (!matches || !matches.length) return 0;
  if (hasArg) { const i = matches.findIndex(c => c.id === matchWord); return i >= 0 ? i : 0; }
  const st = matches.findIndex(c => c.id === 'state:' + String(matchWord || '').toUpperCase());
  return st >= 0 ? st : Math.max(0, matches.findIndex(c => c.id === matchWord));
}

function blockCmdsPool() { return [...BLOCK_CMDS, ...stateCmds()]; }

// Inline inserts — drop a thing AT THE CARET. Triggered by "@".
// #520: the touch roll menu (V-1: §1 maps an overlay list to "menu"; "palette" is banned).
// Each entry inserts a ready-to-edit {…} template so a mid-scene
// roll never means hunting { and } on a soft keyboard. `ins` is EXISTING grammar syntax (dice,
// yes/no oracle, {roll:} query, alternation) — no new sigil, inside the closed P5 inventory — so
// each template promotes to a real pill on exit and rolls on tap like any hand-typed one. `caret`
// is how many chars to walk the caret back from the end so it lands on the part worth editing
// (0 = leave at the end, a complete valid roll you can commit as-is).
const ROLL_TEMPLATES = [
  { ins:'{2d6}',            label:'2d6',        caret:0 },
  { ins:'{1d20}',          label:'d20',        caret:0 },
  { ins:'{1d100}',         label:'d100',       caret:0 },
  { ins:'{oracle: likely}', label:'oracle',    caret:1 },   // caret lands after "likely" for a quick swap of the odds band
  { ins:'{roll: #tag}',     label:'roll on document', caret:1 },   // after "#tag" to type the real tag/query
  { ins:'{a | b}',          label:'either / or', caret:5 },   // back onto the first option "a"
];
// #1267: ready-to-use {…} recipes for the Builder's "Patterns" section. Each is a COMPLETE, already-
// working example a person LIFTS and then edits the values in ("lift a working line instead of authoring
// syntax cold"), so the syntax fear at speed evaporates. A `line` recipe drops one point; a `block`
// recipe drops a parent pill over two nested example rows so a rollup / roll / check computes a REAL
// result on arrival (never "no match yet" or 0). No new syntax: every recipe is shipped forms only, and
// `sel` is the substring the caret selects so the first value is ready to overtype.
const PATTERN_RECIPES = [
  { id:'pat-dice',    label:'Dice roll',            keys:['roll','2d6','d20','d100','damage','random'], desc:'A live dice roll; click the pill to re-roll.',                       line:'Damage {2d6}',                      sel:'2d6' },
  { id:'pat-contest', label:'Contested roll',       keys:['versus','vs','opposed','margin','attack','defend','contest'], desc:'Two rolls compared; the pill shows the winner and the margin.', line:'Attack {swing := 2d6+2 vs 2d6+1}',  sel:'2d6+2' },
  { id:'pat-oracle',  label:'Yes / no oracle',      keys:['ask','fate','maybe','likely','question'],   desc:'Ask a yes/no question at tunable odds; click to ask again.',         line:'Does it happen? {oracle: even}',    sel:'even' },
  { id:'pat-either',  label:'Either / or',          keys:['pick','choice','random','weather','table'], desc:'Pick one option at random; click to re-pick.',                       line:'Weather {clear | rain | fog}',      sel:'clear' },
  { id:'pat-track',   label:'Tracked value',        keys:['hp','health','counter','stat','variable'],  desc:'A named number you can edit or re-roll and reuse with {name}.',      line:'HP {hp := 10}',                     sel:'10' },
  { id:'pat-range',   label:'Estimate a range',     keys:['uncertain','guess','forecast','between','odds'], desc:'An uncertain value shown as a range with its curve.',          line:'Travel days {2 to 5}',              sel:'2 to 5' },
  { id:'pat-sum',     label:'Running total',        keys:['sum','rollup','total','gold','budget','add'], desc:'A live total of a property on the points nested under it.',
    block:{ parent:'Party gold {= sum(gold)}', rows:[ { text:'Ari', props:[{ key:'gold', val:'10' }] }, { text:'Bex', props:[{ key:'gold', val:'6' }] } ] }, sel:'gold' },
  { id:'pat-rollon',  label:'Roll on your own list', keys:['random','table','npc','pick','encounter'],  desc:'Roll a random one of the points you tag; click to re-roll.',
    block:{ parent:'Random NPC {roll: #npc}', rows:[ { text:'#npc Bandit' }, { text:'#npc Merchant' } ] }, sel:'#npc' },
  { id:'pat-scoped',  label:'Scoped total',         keys:['sum','query','month','filter','tagged','total'], desc:'A total of only the points that match a tag or search.',
    block:{ parent:'This month {= sum("#thismonth", cost)}', rows:[ { text:'#thismonth Groceries', props:[{ key:'cost', val:'40' }] }, { text:'#thismonth Fuel', props:[{ key:'cost', val:'25' }] } ] }, sel:'#thismonth' },
  { id:'pat-check',   label:'Pass / fail check',    keys:['check','budget','under','limit','verdict','pass','fail'], desc:'A green/red verdict that stays honest as the numbers change.',
    block:{ parent:'Under budget {= sum(cost)}', check:'sum(cost) <= 100', rows:[ { text:'Venue', props:[{ key:'cost', val:'60' }] }, { text:'Snacks', props:[{ key:'cost', val:'25' }] } ] }, sel:null },
];
const INSERT_CMDS = [
  // #915: the @ menu LEADS with the generative + computational pills — the app's headline (any point
  // can generate or compute). A curious @ opens on the thesis, not below the basic inserts. The
  // sections are named for the thesis words (Generate / Compute) so the door is self-labelling.
  // Generate — the generative pills
  { id:'dice',     icon:'🎲', fa:'fa-solid fa-dice-d20',     keys:['roll','d20','d100','d6','fudge','pool'], owns:'roll', label:'Dice roll',    desc:'Live dice; click the pill to re-roll.',      ex:'2d6+3 · 4d6kh3 · 4d6r1 · 2d6! · 4dF · 6d10>=7', section:'Generate' },
  { id:'markov',   icon:'⛓', fa:'fa-solid fa-route', keys:['chain'], label:'Markov chain', desc:'Weighted random walk; click to re-walk. Type {markov: a→b, b→c} to make one inline, or use the dialog to name it and call it as {name}.', ex:'{markov: a→b, b→c}', section:'Generate' },
  { id:'rolltable',icon:'🎯', fa:'fa-solid fa-table-list',  keys:['loot','treasure','encounter'], label:'Roll table',   desc:'A named weighted table built from one grammar rule. Click to re-roll. Type {rule loot: sword | shield 2} to make one inline, then call it as {loot}.',  ex:'{rule loot: sword | shield 2}',  section:'Generate' },
  { id:'rollpick', icon:'∴', fa:'fa-solid fa-circle-nodes', keys:['random','pick'], label:'Roll on your document', desc:'Pick a random point matching a search: your own document is the table, or the whole folder. Click to re-roll.', ex:'{roll: #npc} · {roll folder: #npc}', section:'Generate' },
  { id:'grammar',  icon:'❖', fa:'fa-solid fa-shuffle',     keys:['generate','name','npc','tracery','generator','rule'], label:'Grammar',      desc:'Recursive text generator; rules call rules, dice and math. Type {rule name: a | b} to declare one inline, or use the dialog for several rules at once.', ex:'{rule origin: a {color} {animal}}', section:'Generate' },
  { id:'deck',     icon:'🃏', fa:'fa-solid fa-clone',       keys:['draw','shuffle','cards','cycle'], label:'Deck', desc:'Draw without replacement (shuffle), or cycle through in order; click the pill to advance.', ex:'shuffle: a | b | c', section:'Generate' },
  { id:'oracle',   icon:'🔮', fa:'fa-solid fa-circle-question',                         keys:['yesno','yes','fate','ask','likely','even'], label:'Oracle (yes/no)', desc:'Ask a yes/no question at tunable odds; click to ask again. Type {oracle: likely} with any of certain, likely, even, unlikely, impossible, or a percentage like {oracle: 70}, or odds from your own state: a variable {oracle: chaos_odds} or a formula {oracle: {= 25 + chaos*5}}. Add + swing for a six-way answer with a twist.', ex:'{oracle: likely} · {oracle: 70} · {oracle: chaos_odds} · {oracle: even + swing}', section:'Generate' },
  // Compute — live numbers and values
  { id:'math',     icon:'=',  fa:'fa-solid fa-calculator',   keys:['calc','calculate','compute','sum','avg','average','words','formula','equation','format','currency','decimals','thousands','percent','money','budget'], label:'Math',         desc:'Live calculator; recomputes with variables. Also sum/avg/min/max/count over child properties, convert() between units (see @convert), and words() over the subtree.', ex:'sqrt(16) · 2*pi*r · sum(cost) · convert(10, km, mi)', section:'Compute' },
  { id:'var',      icon:'$',  fa:'fa-solid fa-dollar-sign', keys:['variable','value','let','define'], label:'Variable',     desc:'Declare a named value: a formula, or a random pick frozen until re-rolled. The operator is :=, so type {r := 5}. Reference it {name} anywhere. Pit two rolls (or a roll against a fixed target) with vs and the frozen margin feeds math: {hit := 2d6+str vs 2d6+def} or {check := 2d6 vs 15}, then {= hit > 0}.', ex:'{r := 5} · {beast := dragon | wyrm} · {hit := 2d6 vs 2d6} · {check := 2d6 vs 15}', section:'Compute' },
  { id:'est',      icon:'≈',  fa:'fa-solid fa-wave-square',  keys:['estimate','uncertain','range','montecarlo','probability','forecast','guess','format','currency','decimals','thousands','percent','money','budget'], label:'Estimate / uncertain', desc:'An uncertain value: a 90% range, normal/uniform, or a sum over child points. Shows mean ± range plus a curve. Click to re-sample. Type the range forms directly; the sum and avg roll-ups are built here in the dialog.', ex:'{5 to 10} · {normal(8,2)} · {uniform(1,6)}', section:'Compute' },
  // Trackers — state gauges (#951: lifted out of Insert so the clock/meter aren't below the fold)
  { id:'progress', icon:'◐',  fa:'fa-solid fa-bars-progress', keys:['tally','cookie','checklist','percent'], label:'Progress', desc:'Live tally of this point’s checkboxes and its direct sub-points. Type [%] instead for a percentage, or [/subtree] / [/2] to count deeper than the direct children.', ex:'[/]  ·  [%]  ·  [/subtree]', section:'Trackers' },
  { id:'clock',    icon:'◔',  fa:'fa-solid fa-clock', keys:['tension','segment','pie','timer'], label:'Clock', desc:'A tension clock in segments: click to advance, Shift+click to step back (press and hold on a touch screen). Or write [o /6] with the count empty to fill it from your checked sub-points. Edit the 6 for a bigger or smaller clock.', ex:'[o 0/6]  ·  [o /6]', section:'Trackers' },
  { id:'meter',    icon:'▰',  fa:'',   keys:['meter','bar','gauge','hp','health','goal','words','target'], label:'Meter', desc:'A bar showing a number against its maximum, for HP, spell slots or any gauge. Write literal numbers {meter: 8/12}, or read the point’s own properties {meter: hp/hpmax}, a fixed max {meter: hp/20}, or bare {meter: hp} for a percentage. Wrap a name in braces to read a declared variable instead, like {meter: {done}/{goal}}. Either side can be a live calculation, so {meter: words(subtree)/1000} is a writing goal that fills as you write. Add a style word for a row of icons: {meter: 5/5 hearts} (also dots, boxes, skulls, stars, shields, droplets).', ex:'{meter: 8/12}  ·  {meter: hp/hpmax}  ·  {meter: words(subtree)/1000}  ·  {meter: 5/5 hearts}', section:'Trackers' },
  { id:'action',   icon:'▸',  fa:'', keys:['action','apply','button','damage','spend','hp'], label:'Action button', desc:'A button that changes a stat when clicked, so a live playthrough can spend, take damage or reset without retyping. Write a stat name, an operator and an amount: {hp -= 1d6} rolls a fresh hit on each click, {gold += 50} adds, {hp = hpmax} refills. The amount is a live expression, so dice, stats and lists all work: {hp -= 1d6+str}, {gold += 2d6+10}, {hp -= 2|4|6}. It changes the nearest hp property (this point or a point above it), or a variable of that name. One click, one Undo.', ex:'{hp -= 1d6}  ·  {gold += 50}  ·  {hp = hpmax}  ·  {hp -= 1d6+str}', section:'Trackers' },
  // Insert — basic inline elements
  { id:'footnote', icon:'†',  fa:'fa-solid fa-superscript',  keys:['fn'], label:'Footnote', desc:'Superscript marker linked to a note below.',    ex:'[^ref]',        section:'Insert' },
  { id:'cite',     icon:'†',  fa:'fa-solid fa-superscript',  keys:['reuse','again','same','existing','citation'], label:'Cite footnote', desc:'Reference a footnote you already wrote, so one source can be cited more than once.', ex:'[^ref]', section:'Insert' },
  { id:'image',    icon:'🖼',  fa:'fa-regular fa-image',      keys:['img','picture','photo'], label:'Image',    desc:'Reference an image by its location (never stored in the file). A file beside your saved document shows at once; a web address is loaded only after you allow web images for the document, so your reading stays private by default.', ex:'![alt](photo.jpg)', section:'Insert' },
  { id:'link',     icon:'⌘',  fa:'fa-solid fa-link',         keys:['url','hyperlink'], label:'Link',     desc:'Hyperlink with custom display text.',           ex:'[text](url)',   section:'Insert' },
  { id:'table',    icon:'▦',  fa:'fa-solid fa-table-cells',  keys:['grid'], label:'Table',    desc:'Insert a static Markdown table at the caret.',  ex:'| a | b |',     section:'Insert' },
  // Organize — document-wide state sets and live searches
  { id:'sequence', icon:'⇶',  fa:'fa-solid fa-list-check',  keys:['state','status','workflow','kanban','stages'], label:'Sequence',     desc:'Declare a custom state set for points; states right of the | count as done. Add a second | for a held (blocked) band, like DOING | BLOCKED | SHIPPED. Type {seq Flow: BACKLOG DOING | SHIPPED} to declare one inline, then apply states via /.', ex:'{seq Flow: BACKLOG DOING | SHIPPED}', section:'Organize' },
  { id:'query', icon:'🔍',  fa:'fa-solid fa-magnifying-glass',  keys:['search','find','filter'], label:'Query',        desc:'A live embedded search: lists the points matching a search, updating as the document changes. Type {query: is:todo | due:week} to write one inline.', ex:'{query: is:todo}', section:'Organize' },
  { id:'count', icon:'🔢',  fa:'fa-solid fa-hashtag',  keys:['howmany','number','total','tag','occurrences'], label:'Count',        desc:'A live number: how many points match a search, updating as the document changes. The search can be a #tag, an is:todo flag, or any filter: {count: #idea} counts every point tagged #idea (how many times that theme comes up), {count: is:todo} counts open tasks. Type it inline.', ex:'{count: #idea} · {count: is:todo}', section:'Organize' },
  { id:'convert', icon:'⇄',  fa:'fa-solid fa-scale-balanced', keys:['unit','units','measure','km','mi','kg','lb','ml','minutes','area','acre'], label:'Convert units', desc:'Convert a value between units (length, area, mass, volume, time, or your own). Inserts a live {= convert()} pill. Define custom units with /units.', ex:'{= convert(10, km, mi)}', section:'Compute' },
];

// Inline formatting — decorate a SELECTION. Lives on the selection toolbar.
const FORMAT_CMDS = [
  { id:'bold',     icon:'B',   fa:'fa-solid fa-bold',          label:'Bold',          desc:'**bold**' },
  { id:'italic',   icon:'I',   fa:'fa-solid fa-italic',        label:'Italic',        desc:'*italic*' },
  { id:'uline',    icon:'U',   fa:'fa-solid fa-underline',     label:'Underline',     desc:'++underline++' },
  { id:'inlcode',  icon:'`',   fa:'fa-solid fa-code',          label:'Inline code',   desc:'`code`' },
  { id:'strike',   icon:'S',   fa:'fa-solid fa-strikethrough', label:'Strikethrough', desc:'~~strike~~' },
  { id:'mark',     icon:'H',   fa:'fa-solid fa-highlighter',   label:'Highlight',     desc:'==highlight==' },
];
// Ctrl/⌘ + letter → the FORMAT_CMDS id it wraps the selection with. The standard editor
// chords, routed through applyInlineFormat (the same wrap the selection toolbar uses), so
// they mint no syntax and inherit its cross-pill guard. Only the two universal ones (B, I)
// plus the app's own ++underline++ (U); we deliberately do not override ⌘E/⌘K/etc.
const FORMAT_SHORTCUTS = { b: 'bold', i: 'italic', u: 'uline' };
