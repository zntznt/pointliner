

// ══════════════════ DOMAIN: Markdown, generators & tables ══════════════════
// ─── markdown ─────────────────────────────────────────────────────────────────

// Zero-width space used by insertLineBreak to anchor the caret on blank lines.
const ZWSP = '​';
// Read a live contenteditable's text: token spans contribute their raw [[TYPE:KEY]]
// token, <br> contributes \n, text nodes are taken verbatim minus ZWSP anchors.
// Every <br> but one that ENDS the editable with nothing after it. That one is the browser's
// placeholder: when the last line of a contenteditable empties, Chromium leaves a <br> to hold the
// line open, and a <br> at the end of a block draws no line of its own (#1612). A line break the reader TYPES is a "\n" text node (insertLineBreak), never a
// <br>, so every typed newline reads as before; anything after the <br>, a ZWSP anchor included,
// keeps its line and its "\n".
function editableText(el) {
  let out = '', tailBr = false;
  function walk(node) {
    if (node.nodeType === 3) { if (node.nodeValue) tailBr = false; out += node.nodeValue.replace(/​/g, ''); return; }
    if (node.nodeType !== 1) return;
    if (node.dataset && node.dataset.token) { out += node.dataset.token; tailBr = false; return; }
    if (node.nodeName === 'BR') { out += '\n'; tailBr = true; return; }
    for (const c of node.childNodes) walk(c);
  }
  for (const c of el.childNodes) walk(c);
  return tailBr ? out.slice(0, -1) : out;
}

// Pure caret math for a trigger-menu apply: remove the trigger run (the trigger char
// plus the `queryLen` characters the picker matched) from `text` starting at `offset`,
// optionally splicing `insert` in its place. Returns the new text and the caret offset
// that lands just after whatever was inserted (or at `offset` when `insert` is empty).
// The slash blind-apply and every builder apply path share this so the strip math lives
// in ONE testable place. DOM-free by design.
// The inverse of stripTriggerRun. Splice a run the user typed into the palette's search box
// back into the point, just after the trigger run it was typed "into", so text typed after a wrong
// trigger is never destroyed with the palette. Any trigger will sometimes be wrong, so the recovery
// cannot depend on the trigger being right (#1108). DOM-free by design, like stripTriggerRun.
// The search box is SEEDED with the matched query (#1396), so those characters are in the point AND
// at the front of the box. The box therefore REPLACES the query rather than following it: that
// removes trigger+query, this puts the trigger's run back as whatever the box now holds, which also
// stays right once the box is EDITED (#1466).
// Nothing is lost by replacing: those characters are by construction the box's own opening value,
// and an empty box never reaches here (builderReturnTypedText returns early on no text).
function restoreTypedRun(text, offset, queryLen, typed) {
  const from = Math.min(offset + 1, text.length);            // just past the trigger char
  const to = Math.min(from + queryLen, text.length);         // ...to the end of the matched query
  const t = String(typed || '');
  return { text: text.slice(0, from) + t + text.slice(to), caret: from + t.length };
}

function stripTriggerRun(text, offset, queryLen, insert = '') {
  const rawLen = 1 + queryLen;                       // trigger char + matched query
  const before = text.slice(0, offset);
  const after = text.slice(offset + rawLen);
  return { text: before + insert + after, caret: offset + insert.length };
}

// Block-aware serialization for the table "✏ markdown" editor. That editor is a plain
// multi-line contenteditable (no pills/tokens), and pressing Enter makes the browser wrap
// the new line in a <div>/<p> block. editableText (tuned for the pill/caret editor, which
// never emits block wrappers) would glue a block onto the preceding text with no newline —
// silently dropping an appended #+TBLFM: line. Here a block boundary counts as a line break
// so appended/edited lines survive the commit. Kept separate so the caret-math suite that
// pairs with editableText is untouched. #1612: the same placeholder rule as editableText, so a
// cleared markdown editor reads as "", not "\n".
function editableTextBlocks(el) {
  let out = '', tailBr = false;
  function walk(node) {
    if (node.nodeType === 3) { if (node.nodeValue) tailBr = false; out += node.nodeValue.replace(/​/g, ''); return; }
    if (node.nodeType !== 1) return;
    if (node.nodeName === 'BR') { out += '\n'; tailBr = true; return; }
    const isBlock = node.nodeName === 'DIV' || node.nodeName === 'P';
    if (isBlock && out && !out.endsWith('\n')) out += '\n'; // block starts a new line
    for (const c of node.childNodes) walk(c);
  }
  for (const c of el.childNodes) walk(c);
  return tailBr ? out.slice(0, -1) : out;
}

// reject URLs that could execute script; allow data:image only for <img>
function safeUrl(u, allowDataImage) {
  // Strip ALL C0 control chars and whitespace before the scheme test, not just via trim():
  // the WHATWG URL parser removes leading C0 controls (\x00-\x1F) before resolving the scheme,
  // so `\x01javascript:…` resolves to the javascript: scheme in the browser. A plain .trim()
  // leaves those in place and the anchored regex below is defeated by the leading control char,
  // letting a hostile markdown link (node.text is attacker-authorable via OPML import) through.
  const t = (u || '').replace(/[\u0000-\u0020]+/g, '');
  if (/^(javascript|vbscript):/i.test(t)) return '';
  if (/^data:/i.test(t) && !(allowDataImage && /^data:image\//i.test(t))) return '';
  return t;
}
// #1325: a REMOTE image reference makes a network request when it renders: it leaks the
// reader's IP + activity to the host. Local/relative/data:/blob: references never touch the network.
// #1792: decided on what the browser RESOLVES, not the spelling: after the URL parser drops controls and
// spaces, a leading pair of / or \ is protocol-relative (a web host from a hosted copy), any scheme but
// data/blob/file is remote even without slashes (https:host keeps the host from file://), and so is any
// file: URL but file:///path or file:path (two or 4+ slashes name a host, a network share on Windows). A one-letter "scheme" is a drive letter, left local.
function isRemoteUrl(u) { return /^(?:[\/\\]{2}|(?!(?:data|blob|file):)[a-z][a-z0-9+.-]+:|file:(?![\/\\]{3}[^\/\\]|[\/\\]?[^\/\\]))/i.test(String(u || '').replace(/[\u0000-\u0020]+/g, '')); }
// #1327: does this reference clearly point at an image? A data:image, or a URL/path (has a scheme or a
// slash — so a bare "cat.jpg" of prose is NOT hijacked) that ends in a known image extension, query/hash
// tolerated. Used to turn a pasted or dropped image address into a rendered ![](…).
function isImageUrl(s) {
  const t = String(s || '').trim();
  if (/^data:image\//i.test(t)) return true;
  if (/\s/.test(t)) return false;
  if (!/^(https?:|file:)\/\//i.test(t) && !t.includes('/')) return false;
  return /\.(png|jpe?g|gif|webp|svg|avif|bmp|ico)(?:[?#].*)?$/i.test(t);
}
// #1327: the src (+ alt) of a clipboard/drag "copy image" payload — text/html that LEADS with an <img>.
// Strict on the lead so a rich-text paste that merely contains an image is left as ordinary paste. Pure.
function imgSrcFromHtml(html) {
  const body = String(html || '').replace(/<meta[^>]*>/gi, '').trim();
  if (!/^<img\b/i.test(body)) return null;
  const src = (body.match(/\bsrc\s*=\s*"([^"]*)"/i) || body.match(/\bsrc\s*=\s*'([^']*)'/i) || [])[1] || '';
  if (!src) return null;
  const alt = (body.match(/\balt\s*=\s*"([^"]*)"/i) || body.match(/\balt\s*=\s*'([^']*)'/i) || [])[1] || '';
  return { src, alt };
}
// Whether THIS document has opted in to loading web images (default off — the zero-network promise). A
// per-document flag, so one shared doc's choice never changes another's. Read at render + insert time.
function webImagesAllowed() { return !!(typeof root !== 'undefined' && root && root.allowWebImages); }
// The host of a URL for the consent copy ("load pictures from example.com"); the bare string on a miss.
// A regex, not new URL(), so it is pure (no realm dependency) and works identically under file://.
function urlHost(u) { const m = /^(?:[a-z][a-z0-9+.-]*:)?[\/\\]*([^/\\?#]+)/i.exec(String(u || '')); return m ? m[1] : String(u || ''); }
// #1325: the stand-in for a not-yet-allowed remote image. Clickable (and keyboard-operable) — it opens the
// consent prompt for THIS document. `u` is already &<>-escaped by mdInline; escQ closes the attribute quote.
function webImageBlockedHtml(u, alt) {
  const host = urlHost(u);
  const name = alt ? String(alt) : 'Web image';
  // #1470: contenteditable="false" beside a tabindex="0" it keeps — this one IS meant to be in the
  // Tab order (a blocked image is a consent prompt worth tabbing to), so it takes the island half
  // of INLINE_CTL without the tabindex half.
  return `<span class="web-img-blocked" role="button" contenteditable="false" tabindex="0" data-webimg="${escQ(u)}"`
    + ` title="This document keeps your reading private and does not load web images yet. Click to allow images from ${escQ(host)}."`
    + ` aria-label="Blocked web image ${escQ(name)} from ${escQ(host)}. Activate to allow web images in this document.">`
    + `<i class="fa-regular fa-image" aria-hidden="true"></i> ${escHtml(name)}. Click to allow web images</span>`;
}
// #1325: the consent prompt. Shown the first time a web image is added, or when a blocked placeholder is
// activated. Granting sets the per-document flag (saved with the document) so every remote image in THIS
// document renders. Returns whether it was granted. No-op-returns-true if already allowed.
async function openWebImageConsent(url) {
  if (webImagesAllowed()) return true;
  const host = urlHost(url);
  const fromClause = host ? `pictures from ${host} and other sites` : 'pictures from the web';   // #1328: no host when toggled from Settings
  const ok = await openConfirmDialog({
    title: 'Show web images in this document?',
    message: `Pointliner loads nothing from the network by default, so your reading stays private. Allowing web images lets this document load ${fromClause}, which means your device requests them from their host every time the document is opened. This choice applies to this document only.`,
    confirmLabel: 'Allow web images',
    cancelLabel: 'Keep private',
  });
  if (ok) { root.allowWebImages = true; markDirty(); render(); flashHint('Web images are now shown in this document.'); }
  return ok;
}
// #1325: after a remote image is added, offer the opt-in right then (the "first time you add a web image"
// moment). Deferred a frame so the insert dialog finishes closing before the consent prompt opens.
function maybeOfferWebImageConsent(url) {
  if (isRemoteUrl(url) && !webImagesAllowed()) requestAnimationFrame(() => openWebImageConsent(url));
}
// #1326: the shared fields for both Insert-image dialogs — an address, alt text, and a live thumbnail that
// respects the opt-in: a local/relative/data reference previews at once (no network); a remote address
// previews only once the document allows web images, so the dialog itself never makes a request behind the
// privacy default. The hint names the local-file path so "attach a photo" has an honest, documented route.
function imageDialogFields(selected = '') {
  return [
    { key: 'url', label: 'Image address', placeholder: 'picture.png, or https://…/picture.png', required: true,
      hint: 'A file kept beside your saved document shows with no network: picture.png, or photos/build.jpg. A web address (https://…) loads only after you allow web images for this document.',
      preview: v => {
        const u = String(v || '').trim();
        if (!u) return '';
        const safe = safeUrl(u, true);
        if (!safe) return '<span class="io-preview-bad">That address can’t be shown.</span>';
        if (isRemoteUrl(safe) && !webImagesAllowed())
          return '<span style="color:var(--muted)">Web images are off for this document. You will be asked to allow them after you insert.</span>';
        return `<img src="${escQ(safe)}" alt="" style="max-width:100%;max-height:150px;border-radius:var(--r-sm);display:block">`;
      } },
    { key: 'alt', label: 'Alt text', placeholder: 'Describe the image (optional)', value: selected },
  ];
}
// url/alt/title arrive already &<>-escaped from the caller; only quotes remain
// Escape raw data for HTML text content / attributes (state names, etc.)
/* `String(s || '')`, not `(s || '')`: a truthy non-string (a Number desc) would throw and take its
   whole caller down with it. escHtml is the shared chokepoint for every rendered surface, so it is
   the right place to make that class impossible (UXP-262).
   `|| ''` is kept rather than `?? ''` to preserve today's falsy handling exactly: undefined, null,
   0, false and '' all still escape to '' (0 and false never threw, since `0 || ''` is ''). */
const escHtml = s => String(s || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
const escAttr = s => escHtml(s).replace(/"/g,'&quot;');
// escQ is used ONLY inside attribute values. It must be a full attribute escaper, not
// quotes-only: a hostile sidecar field (d.expr, v.name, mk.name from a malicious OPML)
// containing "&<> would otherwise break out of the attribute. Alias to escAttr so every
// aria-label/title/data-* site is safe; a correct attribute escape is never wrong here.
const escQ = escAttr;

// Common emoji shortcodes (:name:). Unknown codes are left as typed.
const EMOJI = {
  smile:'😄', grin:'😁', joy:'😂', rofl:'🤣', laughing:'😆', wink:'😉', blush:'😊',
  heart_eyes:'😍', kissing_heart:'😘', thinking:'🤔', neutral_face:'😐', unamused:'😒',
  sweat_smile:'😅', sob:'😭', cry:'😢', angry:'😠', rage:'😡', sunglasses:'😎',
  scream:'😱', confused:'😕', worried:'😟', yum:'😋', sleeping:'😴', nerd:'🤓',
  heart:'❤️', broken_heart:'💔', sparkling_heart:'💖', fire:'🔥', star:'⭐', star2:'🌟',
  zap:'⚡', boom:'💥', tada:'🎉', sparkles:'✨', rocket:'🚀', bulb:'💡', '100':'💯',
  thumbsup:'👍', '+1':'👍', thumbsdown:'👎', '-1':'👎', ok_hand:'👌', clap:'👏', wave:'👋',
  pray:'🙏', muscle:'💪', point_right:'👉', point_left:'👈', eyes:'👀', brain:'🧠',
  check:'✅', white_check_mark:'✅', heavy_check_mark:'✔️', x:'❌', warning:'⚠️',
  question:'❓', exclamation:'❗', no_entry:'⛔', bell:'🔔', lock:'🔒', key:'🔑',
  hourglass:'⌛', clock:'🕐', calendar:'📅', pushpin:'📌', paperclip:'📎', memo:'📝',
  book:'📖', books:'📚', bookmark:'🔖', email:'📧', phone:'📱', computer:'💻',
  coffee:'☕', beer:'🍺', pizza:'🍕', cake:'🎂', gift:'🎁', moneybag:'💰', chart:'📈',
  sun:'☀️', moon:'🌙', cloud:'☁️', snowflake:'❄️', umbrella:'☔', rainbow:'🌈',
  earth:'🌍', dog:'🐶', cat:'🐱', bug:'🐛', snake:'🐍', whale:'🐳', bird:'🐦',
  tree:'🌳', flower:'🌸', rose:'🌹', four_leaf_clover:'🍀', wrench:'🔧', hammer:'🔨',
  gear:'⚙️', package:'📦', label:'🏷️', flag:'🚩', trophy:'🏆', medal:'🏅', dart:'🎯',
  hand:'✋', raised_hands:'🙌', handshake:'🤝', skull:'💀', ghost:'👻', alien:'👽',
  robot:'🤖', poop:'💩', smiley:'😃', slightly_smiling_face:'🙂', upside_down_face:'🙃',
  // #593: curated expansion — general note-taking/planning vocabulary + a solo-RPG game-journal lean
  // (dice-and-swords), so the picker speaks both audiences. Inert shortcode → unicode only; aliases
  // (multiple names → one glyph) rely on filterEmojiCandidates' first-alias-wins dedupe.
  // ── more faces / reactions ──
  frown:'☹️', slight_frown:'🙁', pensive:'😔', weary:'😩', tired:'😫', triumph:'😤',
  smirk:'😏', flushed:'😳', grimace:'😬', zany:'🤪', star_struck:'🤩', partying:'🥳',
  cowboy:'🤠', shush:'🤫', hush:'🤫', vomit:'🤮', mask:'😷', woozy:'🥴', exploding_head:'🤯',
  monocle:'🧐', drool:'🤤', sleepy:'😪', dizzy_face:'😵', shrug:'🤷', facepalm:'🤦',
  angel:'😇', devil:'😈', imp:'👿', clown:'🤡', cold_face:'🥶', hot_face:'🥵', yawn:'🥱',
  hugging:'🤗', money_face:'🤑', nauseated:'🤢', relieved:'😌', smiling_tear:'🥲', wink2:'😜',
  // ── hands / gestures / body ──
  fist:'✊', punch:'👊', fist_left:'🤛', fist_right:'🤜', v:'✌️', peace:'✌️', crossed_fingers:'🤞',
  love_you:'🤟', metal:'🤘', call_me:'🤙', point_up:'☝️', point_down:'👇', middle_finger:'🖕',
  vulcan:'🖖', writing_hand:'✍️', nail_care:'💅', selfie:'🤳', open_hands:'👐', palms_up:'🤲',
  ear:'👂', nose:'👃', tongue:'👅', lips:'👄', foot:'🦶', leg:'🦵', bone:'🦴', tooth:'🦷',
  eye:'👁️', footprints:'👣', mechanical_arm:'🦾', person:'🧑', child:'🧒', adult:'🧑',
  // ── status / marks / symbols ──
  cross_mark:'❌', heavy_multiplication:'✖️', heavy_plus:'➕', heavy_minus:'➖', heavy_division:'➗',
  radio_button:'🔘', red_circle:'🔴', green_circle:'🟢', blue_circle:'🔵', yellow_circle:'🟡',
  orange_circle:'🟠', purple_circle:'🟣', white_circle:'⚪', black_circle:'⚫', brown_circle:'🟤',
  green_square:'🟩', red_square:'🟥', blue_square:'🟦', yellow_square:'🟨', black_square:'⬛',
  white_square:'⬜', small_orange_diamond:'🔸', small_blue_diamond:'🔹', diamonds:'♦️',
  infinity:'♾️', recycle:'♻️', check_box:'☑️', ballot:'☑️', no_entry_sign:'🚫', prohibited:'🚫',
  copyright:'©️', registered:'®️', tm:'™️', asterisk:'*️⃣', hash:'#️⃣', wavy_dash:'〰️',
  // ── arrows ──
  arrow_up:'⬆️', arrow_down:'⬇️', arrow_left:'⬅️', arrow_right:'➡️', arrow_upper_right:'↗️',
  arrow_lower_right:'↘️', arrow_upper_left:'↖️', arrow_lower_left:'↙️', left_right_arrow:'↔️',
  up_down_arrow:'↕️', arrows_clockwise:'🔃', arrows_counterclockwise:'🔄', repeat:'🔁',
  arrow_forward:'▶️', arrow_backward:'◀️', fast_forward:'⏩', rewind:'⏪', arrow_right_hook:'↪️',
  leftwards_arrow_with_hook:'↩️', soon:'🔜', back:'🔙', top:'🔝', end:'🔚', on:'🔛',
  // ── time / weather / sky ──
  alarm_clock:'⏰', stopwatch:'⏱️', timer:'⏲️', watch:'⌚', hourglass_flowing:'⏳',
  full_moon:'🌕', new_moon:'🌑', crescent_moon:'🌙', waxing_crescent:'🌒', waning_crescent:'🌘',
  first_quarter_moon:'🌓', last_quarter_moon:'🌗', waxing_gibbous:'🌔', waning_gibbous:'🌖',
  moon_face:'🌝', new_moon_face:'🌚', sun_with_face:'🌞', comet:'☄️', dizzy:'💫',
  partly_sunny:'⛅', cloud_rain:'🌧️', cloud_snow:'🌨️', cloud_lightning:'🌩️', thunder_cloud:'⛈️',
  tornado:'🌪️', fog:'🌫️', wind:'💨', droplet:'💧', sweat_drops:'💦', ocean:'🌊',
  high_brightness:'🔆', low_brightness:'🔅', night_stars:'🌌', milky_way:'🌌', shooting_star:'🌠',
  // ── nature / animals ──
  wolf:'🐺', fox:'🦊', bear:'🐻', panda:'🐼', lion:'🦁', tiger:'🐯', horse:'🐴', unicorn:'🦄',
  cow:'🐮', pig:'🐷', mouse:'🐭', rabbit:'🐰', hamster:'🐹', frog:'🐸', monkey:'🐵',
  chicken:'🐔', penguin:'🐧', owl:'🦉', eagle:'🦅', bat:'🦇', spider:'🕷️', scorpion:'🦂',
  fish:'🐟', dolphin:'🐬', octopus:'🐙', turtle:'🐢', crab:'🦀', shark:'🦈', dragon_face:'🐲',
  lizard:'🦎', crocodile:'🐊', dinosaur:'🦕', trex:'🦖', ant:'🐜', bee:'🐝', butterfly:'🦋',
  paw_prints:'🐾', cactus:'🌵', palm_tree:'🌴', evergreen:'🌲', herb:'🌿', shamrock:'☘️',
  maple_leaf:'🍁', fallen_leaf:'🍂', mushroom:'🍄', tulip:'🌷', sunflower:'🌻', bouquet:'💐',
  seedling:'🌱', mountain:'⛰️', volcano:'🌋', desert:'🏜️', beach:'🏖️',
  // ── food / drink ──
  apple:'🍎', banana:'🍌', grapes:'🍇', strawberry:'🍓', watermelon:'🍉', peach:'🍑',
  cherries:'🍒', lemon:'🍋', avocado:'🥑', bread:'🍞', cheese:'🧀', meat:'🍖', poultry:'🍗',
  bacon:'🥓', hamburger:'🍔', fries:'🍟', hotdog:'🌭', taco:'🌮', burrito:'🌯', egg:'🥚',
  cooking:'🍳', stew:'🍲', salad:'🥗', popcorn:'🍿', rice:'🍚', ramen:'🍜', sushi:'🍣',
  bento:'🍱', spaghetti:'🍝', doughnut:'🍩', cookie:'🍪', chocolate:'🍫', candy:'🍬',
  lollipop:'🍭', honey:'🍯', ice_cream:'🍦', cupcake:'🧁', pie:'🥧', wine:'🍷', cocktail:'🍸',
  tropical_drink:'🍹', champagne:'🍾', whiskey:'🥃', tea:'🍵', bottle:'🍾', salt:'🧂', tumbler:'🥃',
  // ── travel / places / objects ──
  car:'🚗', taxi:'🚕', bus:'🚌', truck:'🚚', police_car:'🚓', ambulance:'🚑', fire_engine:'🚒',
  bike:'🚲', motorcycle:'🏍️', airplane:'✈️', helicopter:'🚁', ship:'🚢', boat:'⛵', anchor:'⚓',
  train:'🚆', tram:'🚊', fuel:'⛽', traffic_light:'🚦', construction:'🚧', house:'🏠',
  building:'🏢', hospital:'🏥', bank:'🏦', hotel:'🏨', school:'🏫', factory:'🏭', office:'🏢',
  tent:'⛺', bridge:'🌉', statue_of_liberty:'🗽', fountain:'⛲', ferris_wheel:'🎡',
  world_map:'🗺️', compass:'🧭', luggage:'🧳', ticket:'🎫', camera:'📷', video_camera:'📹',
  tv:'📺', radio:'📻', headphones:'🎧', microphone:'🎤', speaker:'🔊', mute:'🔇', battery:'🔋',
  plug:'🔌', flashlight:'🔦', candle:'🕯️', telescope:'🔭', microscope:'🔬', satellite:'🛰️',
  // ── work / documents / money ──
  clipboard:'📋', file_folder:'📁', open_folder:'📂', page:'📄', scroll_page:'📃', newspaper:'📰',
  ledger:'📒', notebook:'📓', chart_down:'📉', bar_chart:'📊', card_index:'🗂️', card_file:'🗃️',
  wastebasket:'🗑️', envelope:'✉️', incoming_envelope:'📨', inbox:'📥', outbox:'📤', mailbox:'📪',
  scissors:'✂️', pen:'🖊️', pencil:'✏️', crayon:'🖍️', paintbrush:'🖌️', straight_ruler:'📏',
  triangular_ruler:'📐', magnifying_glass:'🔍', magnify_right:'🔎', dollar:'💵', euro:'💶',
  pound:'💷', yen:'💴', credit_card:'💳', coin:'🪙', gem:'💎', balance_scale:'⚖️', link:'🔗',
  chains:'⛓️', toolbox:'🧰', nut_and_bolt:'🔩', screwdriver:'🪛', pick:'⛏️', axe:'🪓',
  // ── activity / games / misc ──
  soccer:'⚽', basketball:'🏀', football:'🏈', baseball:'⚾', tennis:'🎾', bowling:'🎳',
  chess_pawn:'♟️', game_die:'🎲', joystick:'🕹️', video_game:'🎮', jigsaw:'🧩', clubs:'♣️',
  spades:'♠️', hearts_card:'♥️', flower_cards:'🎴', mahjong:'🀄', crystal_ball:'🔮', magnet:'🧲',
  balloon:'🎈', confetti:'🎊', ribbon:'🎀', ring:'💍', musical_note:'🎵', notes:'🎶',
  drum:'🥁', guitar:'🎸', trumpet:'🎺', violin:'🎻', art:'🎨', clapper:'🎬', film:'🎞️',
  // ── the solo-RPG game-journal lean (the characteristic set) ──
  dragon:'🐉', sword:'⚔️', crossed_swords:'⚔️', dagger:'🗡️', knife:'🗡️', shield:'🛡️',
  bow_and_arrow:'🏹', bow:'🏹', dice:'🎲', d6:'🎲', die:'🎲', wizard:'🧙', mage:'🧙',
  elf:'🧝', fairy:'🧚', vampire:'🧛', zombie:'🧟', genie:'🧞', merperson:'🧜', mermaid:'🧜',
  ogre:'👹', goblin:'👺', troll:'🧌', castle:'🏰', tower:'🗼', european_castle:'🏰',
  scroll:'📜', map:'🗺️', treasure:'💰', gem_stone:'💎', ring_magic:'💍', potion:'⚗️',
  alembic:'⚗️', test_tube:'🧪', magic_wand:'🪄', wand:'🪄', crown:'👑', gem_crown:'👑',
  hourglass_time:'⏳', coffin:'⚰️', tombstone:'🪦', spider_web:'🕸️', crystal:'🔮',
  torch:'🔥', campfire:'🔥', hut:'🛖', mountain_fort:'🏔️', crossbones:'☠️', death:'☠️',
  scales_justice:'⚖️', quiver:'🏹', helmet:'⛑️', rescue_helmet:'⛑️', gear_mechanism:'⚙️',
  chest:'🧰', ranger:'🏹', knight:'🐴', horseback:'🏇', flag_black:'🏴', pirate_flag:'🏴‍☠️',
};

// UXP-106: the emoji picker's candidate filter. Pure + Node-testable, mirroring
// filterTagCandidates: prefix-match the shortcode names in EMOJI, dedupe glyph aliases
// (heart/heart, +1/thumbsup) keeping the first name for each glyph so the list reads clean,
// and suppress the list on an exact single self-match (the just-typed complete code) so a
// finished `:fire:` doesn't hang a one-item menu over itself. Returns [{name, glyph}].
function filterEmojiCandidates(prefix, map = EMOJI) {
  const lo = (prefix || '').toLowerCase();
  const seen = new Set();
  const pre = [], sub = [];   // #592: prefix matches rank above mid-name substring matches
  for (const name in map) {
    const n = name.toLowerCase();
    let rank;
    if (!lo) rank = 0;                        // no query → everything, insertion order
    else if (n.startsWith(lo)) rank = 0;      // prefix match (the old behavior) first
    else if (n.includes(lo)) rank = 1;        // #592: a mid-name substring match too, so `:cat`
    else continue;                            // finds `cat_face` and `:face` finds every *_face
    const glyph = map[name];
    if (seen.has(glyph)) continue;            // first alias wins, later synonyms hidden
    seen.add(glyph);
    (rank === 0 ? pre : sub).push({ name, glyph });
  }
  const out = pre.concat(sub);
  // Dismiss when the query is exactly one entry's full name (the "uniquely resolved" close).
  return (out.length === 1 && out[0].name.toLowerCase() === lo) ? [] : out;
}

// Emphasis / highlight / sub / sup — runs on already-escaped text. Shared by the
// main inline pass and by link text so emphasis works inside links.
function mdEmph(s) {
  s = s.replace(/==([^=\n]+?)==/g,'<mark class="md-hl">$1</mark>');
  // bold+italic: *** works anywhere; ___ only at word boundaries so a___b stays literal
  s = s.replace(/\*\*\*((?!\s)[\s\S]*?(?<!\s))\*\*\*/g,'<strong><em>$1</em></strong>');
  s = s.replace(/(?<!\w)___(?![\s_])([\s\S]*?)(?<![\s_])___(?!\w)/g,'<strong><em>$1</em></strong>');
  // bold: ** anywhere; __ only at word boundaries so snake__case stays literal
  s = s.replace(/\*\*((?!\s)[\s\S]*?(?<!\s))\*\*/g,'<strong>$1</strong>');
  s = s.replace(/(?<!\w)__(?![\s_])([\s\S]*?)(?<![\s_])__(?!\w)/g,'<strong>$1</strong>');
  // italic: * anywhere; _ only at word boundaries so snake_case stays literal
  s = s.replace(/\*((?!\s)[^*\n]*?(?<!\s))\*/g,'<em>$1</em>');
  s = s.replace(/(?<!\w)_(?![\s_])([^_\n]*?)(?<![\s_])_(?!\w)/g,'<em>$1</em>');
  s = s.replace(/~~([\s\S]*?)~~/g,'<del>$1</del>');          // strikethrough (before sub)
  s = s.replace(/\+\+([\s\S]*?)\+\+/g,'<u>$1</u>');           // underline (non-standard)
  s = s.replace(/~(?!~)([^~\s]+?)~/g,'<sub>$1</sub>');        // subscript H~2~O
  s = s.replace(/\^([^\^\s]+?)\^/g,'<sup>$1</sup>');          // superscript X^2^
  return s;
}

// Depth guard + save/restore wrapper for rendering a target node's HTML inside
// another node's inline render pass. Prevents clobbering the caller's render-list
// globals, and caps transclusion depth at 1 so A↔B cycles can't recurse.
// 4a (cross-document-direction.md): an optional docId renders a node from ANOTHER workspace
// doc's retained tree. _inlineDocId is the foreign-doc render context: while set, mdInline's
// bare [[#id]] tokens resolve within THAT doc (renderCrossLinkPill) and query pills query THAT
// doc's tree, so a mirrored point's references never silently resolve against the live doc.
let _inlineDepth = 0;
let _inlineDocId = null;   // non-null only while rendering a FOREIGN doc's node (never the live doc)

// #917: subtree transclusion. A mirror token ALONE on its line renders the target's SUBTREE
// (the MOC/structure-note composition Zettelkasten needs), not just its single line; a
// mid-sentence mirror keeps the inline single-line form so prose never breaks — position
// determines form, the same convention as a GFM table needing its own lines.
// Pure: flatten the target's descendants into render rows, capped. Respects `collapsed` —
// a collapsed point renders its own line but NOT its children, so folding in the SOURCE is
// the author's lever for how much a mirror transcludes (a collapsed target mirrors title-only).
// `total` counts every visible-eligible descendant (the walk keeps counting past the cap so
// the "+N more" footer is honest); `clipped` says the cap bit.
const MIRROR_ROW_CAP = 40;
// #1142: the one test for "this line IS a mirror" -- a caption-less link, alone on its line. Shared by
// the RENDERER (_mirrorBlockLine, below) and by countMirrorRefs, which tells the export toast how many
// transclusions flattened to a title. Two copies of this could drift, and the count would then be a
// confident lie about a file the author is about to send someone.
const MIRROR_LINE_RE = /^\s*\[\[[a-z0-9]*#[a-z0-9]+\|\]\]\s*$/i;
function mirrorSubtreeRows(node, cap = MIRROR_ROW_CAP) {
  const rows = []; let total = 0;
  const walk = (n, d) => {
    if (n.collapsed) return;                       // the source's fold bounds the mirror
    for (const ch of (n.children || [])) {
      total++;
      if (rows.length < cap) rows.push({ node: ch, depth: d });
      walk(ch, d + 1);
    }
  };
  walk(node, 1);
  return { rows, total, clipped: total > rows.length };
}
// Set per line at mdInline entry (sync render, same module-global discipline as cookieNode):
// true only when the whole line is exactly one mirror token, the block-form gate. The pill
// renderers read it FIRST (before renderNodeInline recurses into mdInline for the rows, which
// re-stamps the flag per inner line). _mirrorBlockSuppress turns the gate off wholesale for
// render contexts where a block can't sit — base cells (mtInline) keep the single-line form.
let _mirrorBlockLine = false;
let _mirrorBlockSuppress = false;
function renderNodeInline(node, docId = null) {
  const foreign = docId != null && docId !== (root.docId || '');
  const savedDoc = _inlineDocId;
  _inlineDepth++;
  // try/finally (and withRenderContext's own) so a throw inside the mirrored target's render (a
  // malformed sidecar surfacing in a pill renderer, codeNodeHTML) can never leave the render globals
  // pointing at the target, leaking its sidecars into the rest of the synchronous pass, or jam
  // _inlineDepth > 0 (every later mirror silently degrading to title-only). (#764)
  try {
    // Foreign doc: var scope is THAT doc's resolved map (wsDocVars, memoized on the index
    // generation). Positional maps (varMapAt/renderPosVarMaps) are live-doc walks cached on
    // _varsVer, so they don't apply; foreign pills read the doc-wide map, a documented
    // approximation (a positional {name := …} elsewhere in the foreign doc resolves globally).
    // Same doc: globalVarMap is document-wide, so leave it. renderVarMap is POSITIONAL scope, so it
    // must follow the mirrored target or its var/math pills resolve against the source's scope.
    if (foreign) _inlineDocId = docId;
    const ctx = foreign ? { vars: wsDocVars(docId), posVars: null }
                        : { vars: varMapAt(node), posVars: renderPosVarMaps(node) };   // #767: per-pill maps follow the target
    return withRenderContext(node, ctx, () => node.type === 'code' ? codeNodeHTML(node) : mdToHtml(node.text));
  } finally {
    _inlineDocId = savedDoc;
    _inlineDepth--;
  }
}

// #917: the block-mirror BODY — the target's own rendered line (the head) plus its subtree
// rows, each row rendered through renderNodeInline so it inherits the save/restore + depth
// discipline (a nested mirror inside any row is at _inlineDepth ≥ 1 → title-only, so A↔B
// chains can't recurse — the existing guard, no new code). Shared by the same-doc and
// cross-doc pills; the caller wraps it in its own outer span (attrs differ). All spans with
// CSS display:block so the markup stays valid inside the paragraph mdToHtml emits.
function mirrorBlockHtml(tn, docId = null) {
  const head = renderNodeInline(tn, docId);
  const { rows, total, clipped } = mirrorSubtreeRows(tn);
  let h = `<span class="mirror-head">${head}</span>`;
  for (const r of rows) {
    h += `<span class="mirror-row" style="--md:${r.depth}">`
      + `<span class="mirror-bullet" aria-hidden="true">•</span>`
      + `<span class="mirror-row-body">${renderNodeInline(r.node, docId)}</span></span>`;
  }
  if (clipped) h += `<span class="mirror-more">+${total - rows.length} more · open the source</span>`;
  return { html: h, total };
}

// inline markdown within a single line (text is NOT yet escaped)
function renderLinkPill(target, label) {
  const tn = nodeById(target);
  if (!tn) {
    const cap = escHtml(label || target);
    return `<span class="node-link node-link-broken" role="link" tabindex="-1" data-target="${escQ(target)}" contenteditable="false" aria-label="${escQ((label || target) + ' (broken link)')}">${cap}</span>`;
  }
  // Empty label WITH a pipe ([[#id|]]) → mirror (transclusion): embed the target's rendered
  // content inline. No pipe at all ([[#id]], label undefined) falls through to the live-TITLE
  // reference below — the picker/Copy-link default since #805 (UXP-204). When already inside
  // a transclusion (_inlineDepth > 0) fall back to title-only so A↔B cycles can't recurse.
  if (label === '') {
    if (_inlineDepth > 0) {
      const title = escHtml(stripCaptionTags(displayText(tn)) || '(untitled)');   // #1402 nested link + #1526 artifact tokens: displayText does both
      return `<span class="node-link node-link-mirror" role="link" tabindex="-1" data-target="${escQ(target)}" contenteditable="false">${title}</span>`;
    }
    // #917: read the block gate BEFORE rendering — renderNodeInline recurses into mdInline,
    // which re-stamps _mirrorBlockLine per inner line.
    const block = _mirrorBlockLine && (tn.children || []).length > 0;
    if (block) {
      const { html, total } = mirrorBlockHtml(tn);
      return `<span class="node-link node-link-mirror node-link-mirror-block" role="link" tabindex="-1" data-target="${escQ(target)}" contenteditable="false"`
        + ` aria-label="${escQ('Mirrored content, ' + (total + 1) + ' points. Click to open the source point.')}">${html}</span>`;
    }
    const inner = renderNodeInline(tn);
    return `<span class="node-link node-link-mirror" role="link" tabindex="-1" data-target="${escQ(target)}" contenteditable="false">${inner}</span>`;
  }
  // #943: a live TITLE reference (label undefined) strips the target's #tags from the caption;
  // a fixed caption (label set) is the user's own words and is left untouched (the `||` short-circuits).
  // A live title may itself hold a link or a pill, so resolve it before stripping tags (#1402, #1526).
  // displayText is the helper the `[[` picker uses (pickerTitle), so both doors agree on the name (P1).
  // That is textForDisplay + flattenArtifacts + linkText + stripInlineMd, so
  // this caption reads exactly what the picker offered and what the target's own row shows.
  const title = escHtml(label || stripCaptionTags(displayText(tn)) || '(untitled)');
  return `<span class="node-link" role="link" tabindex="-1" data-target="${escQ(target)}" contenteditable="false">${title}</span>`;
}

// Cross-document link pill (CF-2). A [[docId#nodeId|label]] token pointing at a point in
// ANOTHER workspace doc: title-only (no mirror/transclusion across docs in v1), caption from
// the CF-1 workspaceIndex, broken when the target is absent (or no index — e.g. viewed
// without a workspace). A token whose docId is THIS doc delegates to the same-doc pill, so a
// copied [[A#id|]] pasted back into A behaves exactly like [[#id|]] (mirror included). An
// empty-label caption reads workspaceIndex.titles, so it follows the target's renames on the
// next folder scan. The same-doc path (renderLinkPill) is untouched.
function renderCrossLinkPill(docId, target, label) {
  if (docId === (root.docId || '')) return renderLinkPill(target, label);   // self → same-doc (incl. mirror)
  const title = workspaceIndex?.titles?.get(docId)?.get(target);
  // 4a (cross-document-direction.md): [[docId#nodeId|]] — the explicit empty-label mirror form —
  // transcludes ACROSS documents like its same-doc twin, rendered from the index's retained
  // tree via renderNodeInline's foreign-doc mode. Depth-guarded exactly like renderLinkPill (a
  // mirror inside a mirror falls through to the title caption below, so A→B→A chains can't
  // recurse, cross-doc included). The content is the target AS LAST SAVED — the index is
  // scan-fed — and the pill says so in its title/aria (P4: stale must be visible, never a
  // silently fresh-looking copy). A target missing from the index falls through (caption/broken).
  if (label === '' && _inlineDepth === 0) {
    const tn = findNodeInRoot(wsDocRoot(docId), target);
    if (tn) {
      const docLabel = displayName(workspaceIndex?.nameByDocId?.get(docId) || 'another document');
      // #917: same block gate as the same-doc mirror — a solo-line cross-doc mirror transcludes
      // the target's SUBTREE from the retained tree (rows "as saved", like the head; the
      // staleness stays named in title/aria). Read the gate before rendering (see renderLinkPill).
      const block = _mirrorBlockLine && (tn.children || []).length > 0;
      if (block) {
        const { html, total } = mirrorBlockHtml(tn, docId);
        return `<span class="node-link node-link-mirror node-link-mirror-block node-link-cross" role="link" tabindex="-1" data-doc="${escQ(docId)}" data-target="${escQ(target)}" contenteditable="false"`
          + ` title="${escQ('Mirrored from ' + docLabel + ', as saved. Click to open the source.')}"`
          + ` aria-label="${escQ('Mirrored content from ' + docLabel + ', ' + (total + 1) + ' points, as saved. Click to open the source point.')}">${html}</span>`;
      }
      const inner = renderNodeInline(tn, docId);
      return `<span class="node-link node-link-mirror node-link-cross" role="link" tabindex="-1" data-doc="${escQ(docId)}" data-target="${escQ(target)}" contenteditable="false"`
        + ` title="${escQ('Mirrored from ' + docLabel + ', as saved. Click to open the source.')}"`
        + ` aria-label="${escQ('Mirrored content from ' + docLabel + ', as saved. Click to open the source point.')}">${inner}</span>`;
    }
  }
  // A broken cross-doc link (unreachable in a self-contained export) with no label and no resolvable
  // title falls back to the DOC NAME: "in <doc>" reads as a real destination, not a generic "link" (UXP-172).
  const docName = workspaceIndex?.nameByDocId?.get(docId);
  // #943: strip the target's #tags from the live-title caption (label undefined); a fixed label wins first.
  // The workspace index stores titles RAW, so resolve a nested link, then strip tags, like the
  // same-doc twin (#1402).
  const capText = label || stripCaptionTags(linkText(title, 0, undefined, docId)) || (docName ? 'in ' + displayName(docName) : 'another document');   // #1528: the title came from `docId`, so its bare ids do too
  const cap = escHtml(capText);
  if (!title) {                                                              // missing doc or node → broken (P4)
    return `<span class="node-link node-link-broken" role="link" tabindex="-1" data-doc="${escQ(docId)}" data-target="${escQ(target)}" contenteditable="false" aria-label="${escQ(capText + ' (broken link to another document)')}">${cap}</span>`;
  }
  const docLabel = displayName(docName || 'another document');
  return `<span class="node-link node-link-cross" role="link" tabindex="-1" data-doc="${escQ(docId)}" data-target="${escQ(target)}" contenteditable="false" title="${escQ(docLabel)}" aria-label="${escQ(capText + ', link to a point in ' + docLabel)}">${cap}</span>`;
}

// #992 image sizing. The width modes ride the markdown title field — no new syntax (P5).
// `full`/`wide`/`3/4`/`point` set the CEILING; `N%` sets the width WITHIN it, always as a
// percentage of the outline column (what CSS `width:N%` natively means). So `150%` alone is
// clamped by the point-width ceiling and does nothing visible; `wide 150%` is 1.5x the column.
//
// ALL OR NOTHING: the title is read as a sizing directive only when EVERY token is recognized.
// Per-token stripping would make `"full moon"` silently widen the image
// AND eat half the tooltip — one word of prose changing the layout is a P1 violation. A mixed
// title is prose, and prose is left exactly as written.
//
// Lowercase-only for the same reason: `"Full"` capitalized is a caption, not a directive.
const IMG_MODE_CLS = { full:'md-img-full', wide:'md-img-wide', '3/4':'md-img-wide', point:'' };
function imgSizeParts(title) {
  const t = String(title == null ? '' : title).trim();
  if (!t) return { cls:'', style:'', title:'' };
  let mode = null, pct = null;
  for (const tk of t.split(/\s+/)) {
    if (Object.prototype.hasOwnProperty.call(IMG_MODE_CLS, tk)) { mode = tk; continue; }
    const m = /^([0-9]{1,4})%$/.exec(tk);
    if (m && +m[1] >= 1 && +m[1] <= 1000) { pct = +m[1]; continue; }
    return { cls:'', style:'', title:t };            // one unrecognized token → the whole title is prose
  }
  return { cls: mode ? IMG_MODE_CLS[mode] : '', style: pct == null ? '' : 'width:' + pct + '%', title:'' };
}

function mdInline(s) {
  // Strip NUL first: \x00 is our stash sentinel (\x00N\x00), so a literal NUL in user
  // text could otherwise collide with a placeholder and inject a stashed fragment.
  s = (s || '').replace(/\x00/g, '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  // #917: the block-mirror gate — this line is EXACTLY one mirror token ([[#id|]] or
  // [[docId#id|]], nothing else), so the mirror may render the target's subtree as a block.
  // Stamped per mdInline call (each line stamps its own value; the pill renderer reads it
  // before recursing, see renderLinkPill). Suppressed wholesale in cell contexts (mtInline).
  _mirrorBlockLine = !_mirrorBlockSuppress && MIRROR_LINE_RE.test(s);
  // Fast-path: the vast majority of table cells are plain text with no special characters.
  // If none of the inline-markdown trigger characters are present, the escaped string is
  // already the correct output — all the substitution passes below would be no-ops.
  if (!/[`[!{*_~:^#=+]/.test(s) && !/https?:\/\//i.test(s)) return s;   // #1458: = and + are here for
  // mdEmph's ==highlight== and ++underline++. This fast path is a CHARACTER LIST that has to be kept
  // in step with mdEmph's rules, or a marker made only of missing characters becomes unreachable.
  // Stash code/image/link/footnote as opaque tokens so later passes (emoji,
  // hashtags, autolink) can't reach inside their URLs or attributes.
  const tok = [];
  const stash = html => { tok.push(html); return `\x00${tok.length-1}\x00`; };
  s = s.replace(/`([^`\n]+)`/g, (_,c) => stash(`<code>${c}</code>`));
  // images first: ![alt](url "title") — superset of link syntax
  s = s.replace(/!\[([^\]]*)\]\(([^)\s\x00]+)(?:\s+"([^"]*?)")?\)/g, (_, alt, url, title) => {
    const u = safeUrl(url, true); if (!u) return '';
    // #1325: a remote image is only EMITTED as an <img> once this document has opted in (default off — the
    // zero-network promise). Until then render a click-to-allow placeholder, so a web image is visible and
    // fixable (P4), never a silent broken box, and the consent prompt is one click away. Local/relative/
    // data:/blob: images never touch the network and always render.
    if (isRemoteUrl(u) && !webImagesAllowed()) return stash(webImageBlockedHtml(u, alt));
    const sz = imgSizeParts(title);
    return stash(`<img src="${escQ(u)}" alt="${escQ(alt)}"${sz.title?` title="${escQ(sz.title)}"`:''} class="md-img${sz.cls?' '+sz.cls:''}"${sz.style?` style="${escQ(sz.style)}"`:''} loading="lazy">`);
  });
  // links: [text](url "title") — emphasis allowed inside the text
  s = s.replace(/\[([^\]]*)\]\(([^)\s\x00]+)(?:\s+"([^"]*?)")?\)/g, (_, txt, url, title) => {
    const u = safeUrl(url); if (!u) return txt;
    return stash(`<a href="${escQ(u)}" target="_blank" rel="noopener"${title?` title="${escQ(title)}"`:''}>${mdEmph(txt)}</a>`);
  });
  // footnote refs. A marker whose note was never written gets its own cue, like a broken link
  // (node-link-broken), a propless meter (meter-bad) and an undefined name (brace-attempt).
  //
  // Written-ness is `text.trim()`, NOT record existence: opening the footnote editor creates
  // {key, text:''} before anything is typed, so a record-existence test would drop the cue the
  // moment a user clicked the marker and closed without writing — when nothing had changed.
  // toMarkdown's export already tests fn.text.trim() for the same reason.
  //
  // The marker key is a stable store id; the DISPLAYED value is the document-order number
  // (footnoteOrder), so a footnote reads as [1],[2],[3] whatever its id. data-key stays the id so the
  // fn-panel/hover still match. Written-ness lives in the doc store now. cookieNode null (breadcrumbs,
  // search snippets, the guide — every mdInline caller outside a node render) means we do not KNOW the
  // context, so it renders as-before and never paints as broken; a detached context shows the raw id
  // only when no order number is resolvable.
  s = s.replace(/\[\^([^\]]+)\]/g, (_, id) => {
    const known = !!cookieNode;
    const store = (typeof root !== 'undefined' && root && Array.isArray(root.footnotes)) ? root.footnotes : null;
    const ord = store ? footnoteOrder() : null;
    const num = String((ord && ord.has(id)) ? ord.get(id) : id);
    const written = !known || !store || fnIsWritten(store, id);
    if (written) return stash(`<sup class="fn-ref" role="button" ${INLINE_CTL} data-key="${escQ(id)}" aria-label="Footnote ${escQ(num)}">[${num}]</sup>`);
    const tip = 'Nothing written here yet. Click to write this footnote.';
    return stash(`<sup class="fn-ref fn-ref-empty" role="button" ${INLINE_CTL} data-key="${escQ(id)}" title="${escQ(tip)}" aria-label="Footnote ${escQ(num)}, not written yet. Click to write it.">[${num}]</sup>`);
  });
  // dice rolls — [[dice:KEY]] resolves against the node's stored roll data
  s = s.replace(/\[\[dice:([a-z0-9]+)\]\]/gi, (_, k) =>
    stash(pillWithRole(renderDicePill(k, diceRenderList?.find(d => d.key === k)))));
  // markov chains — [[markov:KEY]] resolves against the node's stored chain
  s = s.replace(/\[\[markov:([a-z0-9]+)\]\]/gi, (_, k) =>
    stash(pillWithRole(renderMarkovPill(k, markovRenderList?.find(m => m.key === k)))));
  // math expressions — [[math:KEY]] resolves against the node's stored expressions
  s = s.replace(/\[\[math:([a-z0-9]+)\]\]/gi, (_, k) =>
    stash(pillWithRole(renderMathPill(k, mathRenderList?.find(m => m.key === k)))));
  // estimates — [[est:KEY]] resolves against the node's stored uncertain values
  s = s.replace(/\[\[est:([a-z0-9]+)\]\]/gi, (_, k) =>
    stash(pillWithRole(renderEstPill(k, estRenderList?.find(e => e.key === k)))));
  s = s.replace(/\[\[var:([a-z0-9]+)\]\]/gi, (_, k) =>
    stash(pillWithRole(renderVarPill(k, varRenderList?.find(v => v.key === k)))));
  s = s.replace(/\[\[grammar:([a-z0-9]+)\]\]/gi, (_, k) =>
    stash(pillWithRole(renderGrammarPill(k, grammarRenderList?.find(g => g.key === k)))));
  // sequence declarations — [[seq:KEY]] resolves against the node's stored sequences
  s = s.replace(/\[\[seq:([a-z0-9]+)\]\]/gi, (_, k) =>
    stash(pillWithRole(renderSeqPill(k, seqRenderList?.find(q => q.key === k)))));
  // query pills — [[query:KEY]] runs the stored search over the live document
  s = s.replace(/\[\[query:([a-z0-9]+)\]\]/gi, (_, k) =>
    stash(pillWithRole(renderQueryPill(k, queryRenderList?.find(q => q.key === k)))));
  // node links, one pass over the one grammar (linkTokenRe, #1584).
  // cross-document: [[DOCID#TARGETID]] or [[DOCID#TARGETID|label]] (CF-2).
  // same-document: [[#TARGETID]] or [[#TARGETID|label]]. The pipe CARRIES MEANING (#805):
  // [[#id]] (no pipe, label undefined) = a live-TITLE reference (the default every creation door
  // emits); [[#id|]] (pipe, empty label) = the explicit MIRROR/transclusion; [[#id|text]] = a fixed caption.
  // 4a: inside a FOREIGN doc's render (a cross-doc mirror), a bare [[#id]] means a point in
  // THAT doc — route it through the cross-doc pill so it resolves (and navigates) in its own
  // document instead of silently hitting the live doc's ids. _inlineDocId is null otherwise.
  // One pass, so a caption holding the other form (`[[#a|[[d#b]]`) reads as one link to a, the
  // way the backlinks and the workspace index read it (#1584).
  s = s.replace(linkTokenRe(), (_, docId, target, label) =>
    stash(docId ? renderCrossLinkPill(docId, target, label)
      : _inlineDocId ? renderCrossLinkPill(_inlineDocId, target, label) : renderLinkPill(target, label)));
  // automatic URL linking for bare http(s) URLs — stash BEFORE emphasis/emoji/hashtag
  // so none of those passes can rewrite the inside of a URL (e.g. #frag or :word:). The URL
  // char classes exclude \x00 so a stashed pill/footnote/code placeholder (\x00N\x00) glued to
  // a URL is never swallowed into the href and dropped (#761).
  s = s.replace(/(^|[\s(])(https?:\/\/[^\s<)\x00]+[^\s<).,;:!?\x00])/g,
    (_, pre, url) => pre + stash(`<a href="${escQ(url)}" target="_blank" rel="noopener">${url}</a>`));
  // progress cookies — [/] (fraction) and [%] (percent) tally the point's tasks.
  // Computed against the node being rendered (cookieNode); literal text otherwise. UXP-159: an
  // optional depth scope — [/subtree], [%2] — reaches deeper; bare [/] stays direct children. A bad
  // scope leaves the token literal (the regex won't match it), so nothing miscounts silently.
  if (cookieNode) s = s.replace(/\[(\/|%)(self|children|subtree|\d+)?\]/g, (m, k, scope) => {
    const depth = scope === undefined ? 1 : resolveScopeDepth(scope);
    if (depth === null) return m;   // e.g. [/0] — leave literal
    const { done, total } = progressCount(cookieNode, allSequences(), depth);
    const txt = formatProgressCookie(k === '%' ? 'pct' : 'frac', done, total);
    const full = total > 0 && done === total ? ' cookie-full' : '';
    // Fleet-A scope hint: a [0/0] cookie looks broken to a beginner. Say in place that it counted
    // nothing here yet and how to widen the reach, instead of leaving a mute zero (P4).
    const emptyTip = total === 0 ? 'No to-dos counted below this point yet. Add tasks beneath it, or widen the scope, like [/subtree].' : '';
    const tip = emptyTip ? ` title="${escQ(emptyTip)}"` : '';
    return stash(`<span class="cookie${full}"${tip} aria-label="${done} of ${total} done${emptyTip ? '. ' + escQ(emptyTip) : ''}">${txt}</span>`);
  });
  // progress clock: two forms sharing the [o …/M] token. A MANUAL [o N/M] carries a literal
  // N (click to advance); a COMPUTED [o /M] tallies its done from the render node like the
  // cookie ([/]) and is a display value, not a control. Manual clocks stamp no index: the
  // click handler counts a clicked pill's position among the node's clickable clocks (DOM
  // order == text order) to reach the matching manual [o N/M] in node.text. Bad token → literal.
  s = s.replace(CLOCK_RE, (m, d, t) => {
    const pc = parseClock(d, t);
    if (!pc) return m;
    if (pc.computed) {
      const done = clockFillFor(cookieNode, pc.total);   // cookieNode = the render node, like the cookie
      const full = done === pc.total ? ' clock-full' : '';
      return stash(`<span class="clock clock-computed${full}" aria-label="Clock, ${done} of ${pc.total} filled from sub-points">${formatClock(done, pc.total)}</span>`);
    }
    const full = pc.done === pc.total ? ' clock-full' : '';
    return stash(`<span class="clock${full}" role="button" ${INLINE_CTL} aria-label="Clock, ${pc.done} of ${pc.total} filled">${formatClock(pc.done, pc.total)}</span>`);
  });
  // meter — {meter: value/max} → a segmented bar of a numeric property. A COMPUTED display
  // (like the cookie): resolved live against the render node (cookieNode), no sidecar, not a
  // control. An unresolvable meter (missing/non-numeric prop) shows a visible {meter?} marker
  // (P4), never a silently wrong bar. Text-is-truth: the {meter: …} recipe stays in node.text. #648
  s = s.replace(/\{meter\s*:\s*(?:[^{}]|\{[^{}]*\})*\}/gi, (m) => {
    const parsed = parseMeter(m.slice(1, -1));
    const r = parsed && resolveMeter(cookieNode, parsed);
    if (!r) {
      // Name WHY (P4): a bare red {meter?} reads as "meters are broken", so name the missing property.
      let tip = 'Check the recipe: {meter: value/max}, like {meter: hp/hpmax}.';
      if (parsed) {
        // A name can be satisfied by a property OR a variable, so only call it missing when
        // NEITHER resolves, and name both doors (#1451).
        const vrs = collectVars();
        const unresolved = (x) => !Number.isFinite(childPropNumber(cookieNode, x.v)) && !Number.isFinite(Number(vrs[x.v]));
        const missing = [parsed.value, parsed.max]
          .filter(x => (x.kind === 'prop' || x.kind === 'var') && unresolved(x))
          .map(x => x.v);
        if (missing.length) tip = `No numeric ${missing.join(' or ')} here. Add it as a property on this point (bullet menu, Add property), or declare it as a variable like {${missing[0]} := 10}.`;
        else if ([parsed.value, parsed.max].some(x => x.kind === 'expr')) tip = 'Check the expression, like {meter: words(subtree)/1000}.';
      }
      return stash(`<span class="meter meter-bad" ${INLINE_CTL} title="${escQ(tip)}" aria-label="Meter unresolved. ${escQ(tip)}">{meter?}</span>`);
    }
    const full = r.value >= r.max ? ' meter-full' : '';
    // an icon-pool style draws one FA glyph per unit (filled vs dimmed) when the max is within
    // the cap; a bigger max falls back to the bar so the pool can never blow out the line.
    const pool = parsed.style !== 'bar' && meterPool(r.value, r.max);
    if (pool) {
      const glyph = METER_POOL_STYLES[parsed.style];
      const icon = (cls) => `<i class="fa-solid ${glyph}${cls}" aria-hidden="true"></i>`;
      const icons = icon('').repeat(pool.filled) + icon(' meter-icon-empty').repeat(pool.empty);
      // the label reports the ROUNDED counts the icons actually show (#708), never the raw
      // value — else a fractional hp:3.5 would show 4 filled icons but say "3.5 of 5" — and
      // names the pool's style word (hearts/skulls/…) so the announced label describes the
      // row of icons the eye sees, in the clock's established "N of M filled" pattern.
      return stash(`<span class="meter meter-pool${full}" aria-label="Meter, ${parsed.style}, ${pool.filled} of ${pool.filled + pool.empty} filled">${icons}</span>`);
    }
    // the bar's label carries the exact value (the bar's fill rounds visually, but the number
    // beside it is exact, so "8.5 of 12" matches what the pill shows).
    return stash(`<span class="meter${full}" aria-label="Meter, ${formatMathResult(r.value)} of ${formatMathResult(r.max)}">${formatMeter(r.value, r.max)}</span>`);
  });
  // action pill: {HP -= damage} → a clickable button that APPLIES the mutation on click (like the
  // clock, it acts and does not display a result). A text-recipe (the {…} stays in node.text, no
  // sidecar); the click handler reads data-act-body and writes the new stat value back. role=button
  // + tabindex=-1 + an Enter/Space twin keep the caret invariant (P3-3). Only fires in display mode
  // (a computed context, cookieNode present) so a bare preview never renders a live control.
  // A brace-WALK (matchBrace), not a flat regex, so the amount may embed its own {…} the way the
  // rest of the engine composes — {HP -= {1d6}}, {gold += {roll: #treasure}} — resolved at click.
  if (cookieNode && s.indexOf('{') >= 0) {
    let out = '', i = 0;
    while (i < s.length) {
      if (s[i] === '{') {
        const end = matchBrace(s, i);
        if (end > i) {
          const body = s.slice(i + 1, end);
          const act = parseActionPill(body);
          if (act) {
            const desc = actionPillDesc(act.op, act.target, act.rhs);
            const label = `${act.target} ${act.op} ${act.rhs}`;
            out += stash(`<span class="act-pill" role="button" ${INLINE_CTL} data-act-body="${escQ(body)}" title="Click to apply: ${escQ(desc)}" aria-label="Action, ${escQ(desc)}. Click to apply.">${escHtml(label)}</span>`);
            i = end + 1;
            continue;
          }
          out += s.slice(i, end + 1);   // a non-action {…} passes through whole (the invalid cue below still sees it)
          i = end + 1;
          continue;
        }
      }
      out += s[i++];
    }
    s = out;
  }
  // "Did not become a pill" cue (P4). Any {…} still literal HERE never promoted: every valid
  // artifact was rewritten to a [[type:key]] token (and stashed) on exit/load before this render.
  // Flag only the bodies that CLASSIFY 'invalid' (an attempted-but-broken pill: {rumor}, {2d6x},
  // {= convert(10, km, kg)}), never 'literal' prose braces ({note to self}, {a, b}). This is the
  // render-side twin of the edit-mode gr-bad marker (a faint dotted underline + a title/aria that
  // says why), so a silent "I typed a pill and got plain text" failure is not silent.
  if (s.indexOf('{') >= 0) {
    const braceRules = globalRuleMap || collectRules();
    const braceVars = globalVarMap || collectVars();
    // NESTED pass, first. The innermost-only regex below is `[^{}]+`, which physically cannot match
    // a body containing braces — so an attempted glue template or a broken {= a {2d6} b} could never
    // be flagged, however it classified. Walk the top-level groups with matchBrace instead, and
    // stash the whole span so the innermost pass cannot then also flag its parts and double-mark it.
    // Guarded on an actually-nested brace, so ordinary text pays one cheap regex test.
    if (/\{[^{}]*\{/.test(s) && !braceDepthExceeds(s)) {
      let out = '', k = 0;
      while (k < s.length) {
        if (s[k] !== '{') { out += s[k++]; continue; }
        const end = matchBrace(s, k);
        if (end < 0) { out += s[k++]; continue; }              // unbalanced: leave it to the pass below
        const span = s.slice(k, end + 1), inner = s.slice(k + 1, end);
        if (inner.indexOf('{') >= 0 && classifyBraceBody(inner, braceRules, braceVars) === 'invalid') {
          const why = braceAttemptReason(inner, braceRules, braceVars);
          out += stash(`<span class="brace-attempt" data-reason="${escQ(why)}" title="${escQ(why)}" aria-label="${escQ('Did not become a pill. ' + why)}">${span}</span>`);
          k = end + 1; continue;
        }
        out += s[k++];   // not an attempt: step over the brace so inner groups still get their pass
      }
      s = out;
    }
    s = s.replace(/\{([^{}]+)\}/g, (m, body) => {
      if (classifyBraceBody(body, braceRules, braceVars) !== 'invalid') return m;   // 'literal'/'artifact' untouched
      const why = braceAttemptReason(body, braceRules, braceVars);
      // #950: an estimate inside {= …} is a category error (the two engines are separate), not a
      // mid-authoring typo — make it LOUD (a visible "estimate, not math" tag, the render-side twin
      // of a math #ERR) instead of a whisper-level dotted underline a quant user only sees on hover.
      const estBoundary = /^\s*=/.test(body) && mathErrorReason(body.replace(/^\s*=\s*/, ''), braceVars) === 'estimate';
      const cls = 'brace-attempt' + (estBoundary ? ' brace-attempt-est' : '');
      const tag = estBoundary ? '<span class="brace-attempt-tag" aria-hidden="true">estimate, not math</span>' : '';
      // m is already &<>-escaped by mdInline's top pass; escQ the reason (it may echo user text).
      return stash(`<span class="${cls}" data-reason="${escQ(why)}" title="${escQ(why)}" aria-label="${escQ('Did not become a pill. ' + why)}">${m}${tag}</span>`);
    });
  }
  s = mdEmph(s);
  // emoji shortcodes
  s = s.replace(/:([a-z0-9_+-]+):/gi, (m, name) => EMOJI[name.toLowerCase()] || m);
  // hashtags: segments are [\w-]+, joined by / for nested tags (#thread/torn-letter).
  // A trailing / is NOT consumed (so "#a/" tags as #a), keeping the slug clean.
  // #827 item 3: the FIRST segment must contain at least one letter — the (?=[\d_-]*[a-zA-Z])
  // lookahead — so a bare number ("#1 priority", "#2024") stays plain text instead of
  // false-positiving into a tag pill; digits elsewhere still tag (#v2, #2024-plans).
  // This rule is mirrored in collectTags, parseSearchQuery/termMatchesNode (now via the extracted
  // tagHit core), isValidTagName, and — since tag inheritance — stripStateTags, which strips
  // ancestor state keywords using the SAME anchoring so a state cannot half-match; change one,
  // change all.
  s = s.replace(/(?<![a-zA-Z0-9])#((?=[\d_-]*[a-zA-Z])[\w-]+(?:\/[\w-]+)*)/g, (_,t) => {
    const col = tagColorOf(t); // #464: an on-brand swatch, hierarchical (nearest configured ancestor)
    return `<a class="hashtag" data-tag="#${t}"${col ? ` data-color="${col}"` : ''} role="button" ${INLINE_CTL} aria-label="Filter by #${t}">#${t}</a>`;
  });
  s = s.replace(/\x00(\d+)\x00/g,(_,i)=>tok[+i]);
  return s;
}

// ─── render-list context globals ─────────────────────────────────────────────
// Set by renderContentHTML before calling mdToHtml so that mdInline token
// handlers can access the node's per-feature data without extra arguments.
let diceRenderList = null;
let queryRenderList = null;   // node.query for the current render node (query pill)
let markovRenderList = null;
let mathRenderList = null;
let estRenderList = null;
let varRenderList    = null;
let seqRenderList    = null;
let grammarRenderList = null;
// The node currently being rendered, so mdInline can compute a [/] / [%]
// progress cookie against its tasks. Null outside a node render → cookies stay
// literal text in any other mdInline caller (breadcrumbs, search, etc.).
let cookieNode = null;
// #1584: a long decimal a math pill just showed (#1333), or null. renderMathPill only NOTES it, so
// the HTML builders (mdInline, mdToHtml, the exports) touch no storage and fire no toast. The paints
// that put pills on screen clear it first and say it after (sayLongDecimalShown): renderContentHTML,
// and buildTableWidget with its callers. A preview, an export or the guide never gets to say it.
let _longDecimalShown = null;
// withHostScope(node, fn) — run fn with cookieNode set to the host point, restoring whatever was
// there before (the save/restore idiom the math/estimate dialog previews already use).
//
// cookieNode is ALSO how a {roll:} finds the subtree it is documented to draw from: resolveBrace's
// roll branch reads `cookieNode || root` as its scope. {roll:} never resolves during a render: it
// freezes at PROMOTION (a blur handler) and re-resolves at REROLL (post-render), so without this a
// {roll: #tag} inside one subtree would draw from the whole document. Wrap those two chokepoints in
// this instead of the roll branch alone: a {roll:} also
// reaches the expander nested inside an alternation, a conditional, a glue template, a {ref.mod},
// a {base.field}, a deck's items (expanded at draw time) and a pick var.
function withHostScope(node, fn) {
  const save = cookieNode;
  cookieNode = node || null;
  try { return fn(); } finally { cookieNode = save; }
}
// Collected variable map {name: value} for the current render; a SNAPSHOT of collectVars() taken by
// the render setup (withRenderContext, for renderContentHTML, mtInline, rerollInEdit), read by mdInline and the pill
// renderers it calls. #1581: current only while a render is painting. Anything that can run outside
// one (search, check chips, the Check dialog) reads collectVars(), which is the registered,
// _varsVer-keyed cache; a census test fails on a new reader outside the render path.
let globalVarMap = {};
let globalRuleMap = null; // document-wide grammar rule map, cached per _varsVer — the globalVarMap twin for collectRules() (render-only, like globalVarMap)
// Positional (per-node) variable map for the node currently rendering — the variables
// VISIBLE AT that node (declarations above it), set by renderContentHTML via varMapAt(node).
// The render-path pill readers use this; search / check eval use collectVars() (document-wide).
// Defaults to globalVarMap so any reader outside a node render still resolves globally.
let renderVarMap = {};
let renderPosVarMap = null;   // #767: per-pill positional var maps (key -> map) for the node being rendered; null = share renderVarMap
// #1832: the ONE place the per-point render globals are set and put back. Every route that paints a
// point's pills (a row, a mirror, a base cell, an edit-mode reroll, a dialog preview) runs fn inside
// it, so a new sidecar list is one line here, and a throw or a nested render cannot strand any of
// them. ctx: vars = the scope its pills read, posVars = per-pill maps (#767) or null, docVars /
// rules = fresh document snapshots (left set after, like a row's; see globalVarMap).
function withRenderContext(node, ctx, fn) {
  const saved = [diceRenderList, markovRenderList, mathRenderList, estRenderList, varRenderList,
    grammarRenderList, seqRenderList, queryRenderList, cookieNode, renderVarMap, renderPosVarMap];
  const outside = cookieNode === null;   // no host point: not inside another render
  if (ctx.docVars) globalVarMap = ctx.docVars;
  if (ctx.rules !== undefined) globalRuleMap = ctx.rules;
  const n = node || {};   // a dialog preview may have no host point yet (a new pill), as withHostScope allows
  diceRenderList    = n.dice    || null;
  markovRenderList  = n.markov  || null;
  mathRenderList    = n.math    || null;
  estRenderList     = n.est     || null;
  varRenderList     = n.vars    || null;
  grammarRenderList = n.grammar || null;
  seqRenderList     = n.seq     || null;
  queryRenderList   = n.query   || null;
  cookieNode        = node || null;
  renderVarMap      = ctx.vars;
  renderPosVarMap   = ctx.posVars || null;
  try { return fn(); } finally {
    [diceRenderList, markovRenderList, mathRenderList, estRenderList, varRenderList,
      grammarRenderList, seqRenderList, queryRenderList, cookieNode, renderVarMap, renderPosVarMap] = saved;
    if (outside) renderVarMap = globalVarMap;   // outside a render, readers get the document map (its declared default)
  }
}
let _varsCacheVer = -1, _varsVer = 0, _varsCached = {}; // doc-cache: collectVars — bespoke (Proxy/cycle side effects), registered read only; _varsVer is the shared generation counter (see DOC_CACHES)
regDocCache('collectVars', { read: () => collectVars() });
let _varCycles        = new Set(); // names that participate in a reference cycle
let _varShadowedKeys  = new Set(); // sidecar keys whose name is overridden by a later declaration
let _varActiveExprs   = {};        // name -> expr for the last/active declaration of each var

// ─── dice rolls ──────────────────────────────────────────────────────────────
// A node carries a `dice` array of {key, expr, total, parts}; the text holds
// [[dice:KEY]] tokens. mdInline reads from diceRenderList (set per-node render).

// #1831: THE dice term, the one grammar both engines read: MATH_DICE_RE is built from it, so a term
// means the same in {3d6>4} and {= 3d6>4}. NdM / NdF + optional ! (exploding) + optional rK (reroll
// <=K once) + optional kh/kl/dl/dh N + optional success comparison (>=,<=,>,<,= N). 8 groups.
const DICE_TERM_SRC = '(\\d*)d([0-9]+|[Ff])(!)?(?:r(\\d+))?(?:(kh|kl|dl|dh)(\\d+))?(?:(>=|<=|>|<|=)(\\d+))?';

// Parse "XdY" dice notation with +/- modifiers and multiple terms, e.g.
// "4d6-2+5d12" or "d20+5". Returns an array of terms, or null if malformed.
// vars is an optional {name: value} map (from collectVars) so dice expressions
// can reference document variables, e.g. "2d6+str_mod" where str_mod = 3.
function parseDice(input, vars = {}) {
  const expr = (input || '').replace(/\s+/g, '');
  if (!expr) return null;
  // a dice term  |  flat number  |  variable
  const re = new RegExp('([+-]?)(?:' + DICE_TERM_SRC + '|(\\d+)|([a-z_][a-z0-9_]*))', 'gi');
  const terms = [];
  let m, consumed = 0;
  while ((m = re.exec(expr)) !== null) {
    if (m.index !== consumed) return null;
    if (terms.length && !m[1]) return null;               // #1831: terms join by + or -, so 4d6d1 is no 4d6 + 1d1
    consumed = re.lastIndex;
    const sign = m[1] === '-' ? -1 : 1;
    if (m[3] !== undefined) {                              // dice term
      const count = m[2] === '' ? 1 : parseInt(m[2], 10);
      const fate = /^[Ff]$/.test(m[3]);
      const sides = fate ? 'F' : parseInt(m[3], 10);
      if (!fate && (sides < 1 || sides > 100000)) return null;
      if (count < 1 || count > 999) return null;
      if (fate && m[4]) return null;                       // exploding Fate makes no sense
      if (sides === 1 && m[4]) return null;                // #1697: a d1 always rolls its max, so it would explode to the cap
      const exploding = !!m[4];
      // reroll-once (rK): reroll any die whose value ≤ K a single time, then keep the
      // new value. v1 excludes Fate (no numeric face), exploding (odd combo), and
      // success pools (below); keep/drop IS allowed — the canonical 4d6r1kh3.
      let reroll;
      if (m[5] !== undefined) {
        if (fate || exploding) return null;
        reroll = parseInt(m[5], 10);
        if (reroll < 1 || reroll >= sides) return null;    // threshold must leave something to keep
      }
      let keepMode = m[6] || undefined;
      let keepCount = m[7] !== undefined ? parseInt(m[7], 10) : undefined;
      if (keepMode === 'dl') { keepMode = 'kh'; keepCount = count - keepCount; }
      else if (keepMode === 'dh') { keepMode = 'kl'; keepCount = count - keepCount; }
      if (keepCount !== undefined && (keepCount < 1 || keepCount > count)) return null;
      // success-counting pool: a comparison suffix (>=, <=, >, <, =) turns the term
      // into "count the dice that satisfy the comparison" instead of summing pips.
      let success;
      if (m[8] !== undefined) {
        if (fate) return null;       // success counting on Fate dice: not in v1
        if (keepMode) return null;   // keep/drop + success is ambiguous: disallow in v1
        if (reroll !== undefined) return null;   // reroll + success pool: not in v1
        success = { op: m[8], target: parseInt(m[9], 10) };
      }
      terms.push({ sign, kind: 'dice', count, sides, exploding, reroll, keepMode, keepCount, success });
    } else if (m[10] !== undefined) {                      // flat number
      terms.push({ sign, kind: 'mod', value: parseInt(m[10], 10) });
    } else {                                               // variable identifier
      const val = vars[m[11].toLowerCase()];
      if (!Number.isFinite(val)) return null;   // unknown var, or non-numeric (incl. inherited Object keys like `constructor`)
      terms.push({ sign, kind: 'mod', value: Math.round(val) });
    }
  }
  if (consumed !== expr.length) return null;
  if (!terms.some(t => t.kind === 'dice')) return null;
  // A success pool stands alone — no mixing with modifiers or a second term in v1.
  if (terms.some(t => t.success) && terms.length !== 1) return null;
  return terms;
}

// #1243 (deferred): the document session RNG. When a doc carries a seed, the FROZEN/on-action draws
// (dice, deck shuffles, a roll's pick) come from a mulberry32 stream seeded by root.seed, so opening a
// shared doc with the same seed reproduces the same session. `srand` falls back to Math.random when no
// seed is set, so default docs behave exactly as before and the test harness's Math.random hook still
// works. It is NOT used for keys/ids (those must stay unique). #1864: every generator pick routes
// through it (dice, alternations, Markov steps, nested sequences and shuffles), so the seed dialog's
// promise covers oracle answers and table rolls, not only dice.
let _sessionRng = null;
function srand() { return _sessionRng ? _sessionRng() : Math.random(); }
// (Re)seed the session RNG from the current doc. Called on every doc load and whenever the seed is
// set, so a fresh session (of on-action re-rolls) starts from the doc's seed and is reproducible.
function applyDocSeed() { _sessionRng = (typeof root !== 'undefined' && root && root.seed != null) ? rngFromSeed(root.seed) : null; }
// Set or clear the document session seed and re-seed the RNG. A number activates reproducible draws;
// null returns the doc to fresh Math.random randomness. Dirties for autosave/round-trip.
function setDocSeed(seed) { root.seed = (seed == null) ? null : (Number(seed) >>> 0); applyDocSeed(); markDirty(); }

function rnd(sides) { return 1 + Math.floor(srand() * sides); }

// Roll a parsed term list into {total, parts} — parts keep individual roll chains.
function rollParsed(terms) {
  let total = 0;
  const parts = terms.map(t => {
    if (t.kind === 'mod') { total += t.sign * t.value; return { sign: t.sign, kind: 'mod', value: t.value }; }
    const { count, sides, exploding, reroll, keepMode, keepCount } = t;
    // Build roll chains: each element is an array (length>1 when exploding).
    // rerolledFrom[i] holds a die's original value when reroll (rK) replaced it.
    const rolls = [];
    const rerolledFrom = [];
    for (let i = 0; i < count; i++) {
      if (sides === 'F') {
        rolls.push([Math.floor(srand() * 3) - 1]); rerolledFrom.push(null);  // Fate: −1 / 0 / +1 (session-seeded)
      } else if (exploding) {
        const chain = [rnd(sides)];
        while (chain[chain.length - 1] === sides && chain.length < 100) chain.push(rnd(sides));
        rolls.push(chain); rerolledFrom.push(null);
      } else {
        let v = rnd(sides);
        // reroll-once: a die at or below the threshold is rerolled a single time
        if (reroll !== undefined && v <= reroll) { rerolledFrom.push(v); v = rnd(sides); }
        else rerolledFrom.push(null);
        rolls.push([v]);
      }
    }
    const dieVals = rolls.map(c => c.reduce((a, b) => a + b, 0));
    // success-counting pool: count the dice that satisfy the comparison; the
    // result is the NUMBER of successes, not the pip sum (e.g. 6d6<=4 over
    // 1,2,3,4,5,6 → 4 successes). Disallowed with keep/drop, so all dice count.
    if (t.success) {
      const { op, target } = t.success;
      const ok = (v) => op === '>=' ? v >= target : op === '<=' ? v <= target
        : op === '>' ? v > target : op === '<' ? v < target : v === target;
      // In a pool each rolled face is its own die — including faces produced by
      // exploding — so test every face in every chain independently and count all
      // hits (e.g. 6d6!>=5 where one die rolls 6→5 yields TWO successes). hits is
      // nested parallel to rolls so the display can mark each face.
      const hits = rolls.map(chain => chain.map(ok));
      const successes = hits.reduce((n, ch) => n + ch.filter(Boolean).length, 0);
      total += t.sign * successes;
      return { sign: t.sign, kind: 'dice', count, sides, exploding, success: t.success, rolls, hits, successes };
    }
    // Determine which dice are kept
    let kept;
    if (keepMode) {
      const indexed = dieVals.map((v, i) => ({ v, i }))
        .sort((a, b) => keepMode === 'kh' ? b.v - a.v : a.v - b.v);
      const keptSet = new Set(indexed.slice(0, keepCount).map(x => x.i));
      kept = dieVals.map((_, i) => keptSet.has(i));
    } else {
      kept = dieVals.map(() => true);
    }
    const sum = dieVals.reduce((acc, v, i) => kept[i] ? acc + v : acc, 0);
    total += t.sign * sum;
    return { sign: t.sign, kind: 'dice', count, sides, exploding, reroll, keepMode, keepCount, rolls, rerolledFrom, kept, sum };
  });
  return { total, parts };
}

function diceKey() { return 'r' + Math.random().toString(36).slice(2, 9); }

// G5: the faces of a rollParsed result, one per die in the order rolled. An exploding die is one
// die, its chain added up; a dropped die (4d6kh3) is still a face. What face(c, n) reads. Pure.
function diceFaces(result) {
  return (result?.parts || []).filter(p => p.kind === 'dice').flatMap(p => p.rolls.map(c => c.reduce((a, b) => a + b, 0)));
}
// G5: face n (counted from 1) of a captured roll's faces, or null when there is no such die. A face
// read from a hand-edited file that is not a number is no die either: it is substituted into math. Pure.
function faceAt(faces, n) {
  const f = Array.isArray(faces) && Number.isInteger(n) && n >= 1 && n <= faces.length ? faces[n - 1] : null;
  return typeof f === 'number' && Number.isFinite(f) ? f : null;
}

// #1779: the faces a captured roll ({fate := 2d10}) shows beside its total, so a result computed with
// face() can be checked by eye. Null for one die (its face is the total) or a record with a bad face. Pure.
function capturedRollFaces(v) {
  const f = v && Array.isArray(v.faces) ? v.faces : null;
  return f && f.length > 1 && f.every(n => typeof n === 'number' && Number.isFinite(n)) ? f : null;
}

// #1243 opposed rolls. Split "A vs B" into its two dice-expression sides at the top level. Exactly
// two non-empty sides, split on a whitespace-delimited `vs` (so "2d6+strvs" never splits and a lone
// "vs" inside a name is safe). Returns {left, right} strings, or null when it is not a contest.
function parseVersus(input) {
  const parts = String(input || '').split(/\s+vs\s+/i);
  if (parts.length !== 2) return null;
  const left = parts[0].trim(), right = parts[1].trim();
  if (!left || !right) return null;
  return { left, right };
}

// A parsed dice term list is a success POOL when any term counts successes, else a SUM.
function versusKind(terms) { return (terms || []).some(t => t.success) ? 'pool' : 'sum'; }

// Resolve ONE side of a contest to a total. A dice expression (with any +modifiers) ROLLS; a plain
// number or a variable/formula (a fixed target like a DC, or `str`, or `ac+2`) is evaluated once. `vars`
// resolves references. Returns { total, parts, kind, roll } or null when the side is neither.
function versusSide(expr, vars = {}) {
  const terms = parseDice(expr, vars);
  if (terms) { const r = rollParsed(terms); return { total: r.total, parts: r.parts, kind: versusKind(terms), roll: true }; }
  const val = evalMath(expr, vars);
  return (val !== null && Number.isFinite(val)) ? { total: val, parts: null, kind: 'fixed', roll: false } : null;
}
// The kind of one side WITHOUT rolling — 'roll' | 'fixed' | null — for classify/promote validity checks
// (which must stay pure: no dice consumed, no seed advanced).
function versusSideKind(expr, vars = {}) {
  if (parseDice(expr, vars)) return 'roll';
  const v = evalMath(expr, vars);
  return (v !== null && Number.isFinite(v)) ? 'fixed' : null;
}
// A contest is valid iff BOTH sides resolve to a number — a roll, a constant, or a variable/formula. So
// `2d6+str vs 15` (roll vs a DC), `ac vs 10`, and `str vs def` all compare; prose like `cats vs dogs`
// stays literal because neither side is a number.
function versusValid(left, right, vars = {}) {
  return !!versusSideKind(left, vars) && !!versusSideKind(right, vars);
}
// Roll one contest: resolve each side (a roll collapses to a pip sum or success count; a fixed side is
// a constant/variable), and read the MARGIN = left - right. Returns a record, or null if either side is
// not a number. `mismatch` flags a sum-vs-pool contest (meaningless margin) — only meaningful between
// two ROLLS, so a fixed target never mismatches. `leftFixed`/`rightFixed` mark the non-rolled sides.
function rollVersus(left, right, vars = {}) {
  const ls = versusSide(left, vars), rs = versusSide(right, vars);
  if (!ls || !rs) return null;
  return {
    left, right,
    leftTotal: ls.total, rightTotal: rs.total,
    leftParts: ls.parts, rightParts: rs.parts,
    // With exactly ONE side a fixed target, the margin is the ROLL's, not the left side's, so the
    // number handed to math agrees with the pill ("beat by 3" / "short by 6") (#1571). Two rolls, or
    // two fixed values, keep left - right, which is what "the left side wins by N" means.
    margin: (!ls.roll !== !rs.roll) && !ls.roll ? rs.total - ls.total : ls.total - rs.total,
    leftKind: ls.kind, rightKind: rs.kind,
    mismatch: ls.roll && rs.roll && ls.kind !== rs.kind,
    leftFixed: !ls.roll, rightFixed: !rs.roll,
  };
}

// G7: which side of a one-fixed contest is the READER's: the fixed side, when it is a bare name of
// theirs (not a math constant) and the roll names no variable at all, as in `{prog vs 2d10}`. A roll
// that carries the reader's own modifier (`2d6+str vs ac`) is theirs, so that reading stays the roll's.
// Pure, from the stored text alone. Returns 'left' | 'right' | null.
function versusPov(vs) {
  if (!vs || !!vs.leftFixed === !!vs.rightFixed) return null;
  const side = vs.leftFixed ? 'left' : 'right';
  const fixed = String(vs[side] || '').trim(), roll = String(vs[side === 'left' ? 'right' : 'left'] || '').trim();
  if (!VAR_NAME_RE.test(fixed) || MATH_CONST_NAMES.has(fixed.toLowerCase())) return null;
  return parseDice(roll, {}) ? side : null;
}

// #1243/#1571: the verdict a contest reads out, from its stored record alone. Pure -- no DOM, no
// globals -- so the pill's value cell, its tooltip, its accessible name AND its frozen/exported text
// all read ONE source (#1571).
//
// Everything here is derived from the TOTALS, never from the stored `margin`: a record written
// before #1571 carries a left - right margin even when one side is fixed, and the label still has to
// read correctly for it. Who won is read off the totals for the same reason -- on a left-fixed
// contest the margin and the winner disagree by design.
function versusVerdict(vs) {
  if (!vs) return null;
  const oneFixed = !!vs.leftFixed !== !!vs.rightFixed;
  const diff = vs.leftTotal - vs.rightTotal;                  // the two-sided reading
  const beat = oneFixed && vs.leftFixed ? -diff : diff;       // the ROLL's reading, when one side is static
  const leftWin = !vs.mismatch && diff > 0, rightWin = !vs.mismatch && diff < 0;
  if (vs.mismatch)
    return { who: 'mixed dice kinds, so the margin is unreliable', marginLabel: 'mixed', leftWin: false, rightWin: false };
  if (versusPov(vs))   // G7: the reader's own number is the fixed side, so read from their side
    return { who: beat === 0 ? 'you match the roll' : beat < 0 ? 'you beat the roll by ' + (-beat) : 'you fall short of the roll by ' + beat,
             marginLabel: beat === 0 ? 'you match it' : beat < 0 ? 'you beat it by ' + (-beat) : 'you fall short by ' + beat,
             leftWin, rightWin, pov: true };
  if (oneFixed)
    return { who: beat === 0 ? 'the roll meets the target' : beat > 0 ? 'the roll beats it by ' + beat : 'the roll is short by ' + (-beat),
             marginLabel: beat === 0 ? 'met it' : beat > 0 ? 'beat by ' + beat : 'short by ' + (-beat),
             leftWin, rightWin };
  if (diff === 0) return { who: 'a tie', marginLabel: 'tie', leftWin: false, rightWin: false };
  return { who: (diff > 0 ? 'the left side' : 'the right side') + ' wins by ' + Math.abs(diff),
           marginLabel: 'won by ' + Math.abs(diff), leftWin, rightWin };
}

// #1798: the one line a contest reads as in text, frozen or nested in a rule ("8 vs 7 · beat by 1"). Pure.
function versusText(vs) {
  const verdict = versusVerdict(vs);
  return `${vs.leftTotal} vs ${vs.rightTotal} · ${verdict ? verdict.marginLabel : ''}`.trim();
}

// Build a fresh roll record from raw user input; null if the formula is invalid.
function makeDiceRoll(input) {
  const vars = collectVars();
  const terms = parseDice(input, vars);
  if (!terms) return null;
  const { total, parts } = rollParsed(terms);
  return { key: diceKey(), expr: input.replace(/\s+/g,''), total, parts };
}

// Inline HTML for the formula breakdown — handles exploding, keep/drop, Fate, and
// old-format parts where rolls is a flat number array (backwards compat).
function diceBreakdownHTML(d) {
  return d.parts.map((p, i) => {
    const op = p.sign < 0 ? '−' : (i === 0 ? '' : '+');
    const ops = op ? `<span class="dice-op">${op}</span>` : '';
    if (p.kind === 'dice') {
      const sides = p.sides === 'F' ? 'F' : String(p.sides);
      // success-counting pool: label carries the comparison (6d6≤4) and each die
      // is tinted a hit (--acc) or dimmed a miss (reuse .dice-dropped).
      if (p.success) {
        const SYM = { '>=': '≥', '<=': '≤', '>': '>', '<': '<', '=': '=' };
        // escHtml: p.count/sides/target come from the _dice sidecar JSON, which a hostile OPML /
        // shared-HTML can author freely (parseDice coerces to ints, but a loaded record bypasses it).
        // Match the escHtml already applied to the roll faces below so a `<img onerror>` count can't
        // inject live HTML into the pill on open.
        const label = escHtml(`${p.count}d${sides}${SYM[p.success.op] || p.success.op}${p.success.target}`);
        // hits is nested parallel to rolls: one chain per die, one bool per face.
        // Each face is its own pool die — including exploded faces — so mark them
        // individually and keep the → arrow between faces of an exploded chain.
        const hits = p.hits || p.rolls.map(c => (Array.isArray(c) ? c : [c]).map(() => false));
        const rollsHtml = p.rolls.map((raw, ci) => {
          const chain = Array.isArray(raw) ? raw : [raw];
          const inner = chain.map((v, fi) => {
            const cls = hits[ci]?.[fi] ? ' dice-hit' : ' dice-dropped';
            return (fi ? '<span class="dice-expl">→</span>' : '')
              + `<span class="dice-roll-v${cls}">${escHtml(String(v))}</span>`;
          }).join('');
          return inner;
        }).join('');
        return `${ops}<span class="dice-grp">${label}<span class="dice-rolls">${rollsHtml}</span></span>`;
      }
      // escHtml: same hostile-_dice XSS surface as the pool label above — escape the assembled
      // formula so a crafted count/sides/reroll/keep field can't inject HTML on open.
      let label = escHtml(`${p.count}d${sides}`);
      if (p.exploding) label += '!';
      if (p.reroll !== undefined) label += `r${escHtml(String(p.reroll))}`;
      if (p.keepMode && p.keepCount !== undefined) label += `${escHtml(String(p.keepMode))}${escHtml(String(p.keepCount))}`;
      const kept = p.kept || p.rolls.map(() => true);
      const rerolledFrom = p.rerolledFrom || p.rolls.map(() => null);
      const rollsHtml = p.rolls.map((raw, ri) => {
        // Normalise: old saves store flat numbers; new saves store chains (arrays)
        const chain = Array.isArray(raw) ? raw : [raw];
        const dropped = !kept[ri];
        const cls = dropped ? ' dice-dropped' : '';
        let inner;
        if (p.sides === 'F') {
          const v = chain[0];
          const sym = v < 0 ? '−' : (v > 0 ? '+' : '0');
          const fc = v < 0 ? 'fate-minus' : (v > 0 ? 'fate-plus' : 'fate-zero');
          inner = `<span class="fate-die ${fc}">${sym}</span>`;
        } else if (chain.length > 1) {
          inner = chain.map((v, ci) => (ci ? '<span class="dice-expl">→</span>' : '') + escHtml(String(v))).join('');
        } else {
          inner = escHtml(String(chain[0]));
        }
        // a rerolled die shows its struck original before the kept new value
        const orig = rerolledFrom[ri];
        const origHtml = orig != null ? `<span class="dice-reroll-orig">${escHtml(String(orig))}</span><span class="dice-expl">↻</span>` : '';
        // UXP-139: a natural max face gets a whisper cue (its own .dice-max, NOT .dice-hit which
        // means a pool success). Keyed on ANY face in the chain == p.sides (an exploding die's LAST
        // face is never the max by construction), and only for a kept, non-rerolled numeric die.
        // Decoration, not information; the value stays full-contrast.
        const isMax = typeof p.sides === 'number' && !dropped && orig == null && chain.some(v => v === p.sides);
        return `<span class="dice-roll-v${cls}${isMax ? ' dice-max' : ''}">${origHtml}${inner}</span>`;
      }).join('');
      return `${ops}<span class="dice-grp">${label}<span class="dice-rolls">${rollsHtml}</span></span>`;
    }
    return `${ops}<span class="dice-mod">${escHtml(String(p.value))}</span>`;
  }).join('');
}

// Displayed total for a dice record — success pools show "N succ", Fate shows a
// signed total. Shared by the pill renderer and the reroll announcement (UXP-15).
function diceTotalStr(d) {
  const isFate = d.parts?.some(p => p.kind === 'dice' && p.sides === 'F');
  const isSuccess = d.parts?.some(p => p.kind === 'dice' && p.success);
  return isSuccess ? `${d.total} succ`
    : (isFate && d.total > 0 ? '+' + d.total : String(d.total));
}

function renderDicePill(key, d) {
  if (!d) return `<span class="dice-roll dice-bad" data-key="${escQ(key)}" aria-label="Dice roll (missing data)"><span class="dice-ico"><i class="fa-solid fa-dice-d20" aria-hidden="true"></i></span> ?</span>`;
  const totalStr = diceTotalStr(d);
  return `<span class="dice-roll" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="Click to re-roll"`
    + ` aria-label="Dice roll ${escQ(d.expr)} = ${escQ(totalStr)}. Click to re-roll">`
    + `<span class="dice-ico"><i class="fa-solid fa-dice-d20"></i></span>`
    + `<span class="dice-formula">${diceBreakdownHTML(d)}</span>`
    + `<span class="dice-eq">=</span>`
    + `<span class="dice-total">${escHtml(totalStr)}</span>`
    + `<span class="dice-edit" role="button" tabindex="-1" aria-label="Edit dice" title="Edit dice"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
    + `</span>`;
}

// ─── markov chains ───────────────────────────────────────────────────────────
// A node carries a `markov` array of {key, def, start, steps, path}; the text
// holds [[markov:KEY]] tokens, resolved against markovRenderList during render.
// Definition format, one transition rule per line:
//   State -> Target weight, Target weight, ...
// Arrow may be "->" or "→"; weight is an optional trailing number (default 1);
// weights are auto-normalised so they need not sum to 1. Multi-word state names
// are fine (the weight, if any, is the last number on each target).

function parseMarkov(def) {
  const lines = (def || '').split('\n').map(l => l.trim()).filter(Boolean);
  if (!lines.length) return null;
  const trans = Object.create(null);  // state -> [{to, w}]  (null-proto: a state named "constructor"/"__proto__" must not hit Object.prototype)
  const order = [];          // first-seen declaration order
  const seen = new Set();
  const note = s => { if (!seen.has(s)) { seen.add(s); order.push(s); } };
  for (const line of lines) {
    const sides = line.split(/\s*(?:->|→)\s*/);
    if (sides.length !== 2) return null;
    const from = sides[0].trim();
    if (!from) return null;
    note(from);
    const targets = [];
    for (const part of sides[1].split(',')) {
      const p = part.trim();
      if (!p) continue;
      const wm = p.match(/^(.*?)\s+([0-9]*\.?[0-9]+)$/);
      const to = wm ? wm[1].trim() : p;
      const w  = wm ? parseFloat(wm[2]) : 1;
      if (!to || !(w >= 0)) return null;
      note(to);
      targets.push({ to, w });
    }
    // An empty RHS (`b ->`) DECLARES a terminal: `from` is a known state with no
    // outgoing transitions (walkMarkov already stops at one). We registered it via
    // note(from) above; we simply add no edges — the whole chain stays valid rather
    // than collapsing to null, so `a -> b\nb ->` is a 2-state chain ending at b.
    if (targets.length) (trans[from] ||= []).push(...targets);
  }
  return { trans, order };
}

function weightedPick(targets) {
  const total = targets.reduce((a, t) => a + t.w, 0);
  if (total <= 0) return null;
  let r = srand() * total;
  for (const t of targets) { r -= t.w; if (r < 0) return t.to; }
  return targets[targets.length - 1].to;
}

// Walk `steps` transitions from `start`; stops early at a state with no outgoing
// transitions (terminal/absorbing). Returns the visited state path.
function walkMarkov(parsed, start, steps) {
  // Clamp steps HERE, the single consumer, not only at the dialog (makeMarkovRoll) — a loaded
  // _markov record carries an unclamped `steps`, and expandRule / rerollMarkov call walkMarkov with
  // it raw, so a crafted steps:1e9 would loop a billion times → OOM on open. Same 500 bound as the
  // dialog.
  const n = Math.max(0, Math.min(500, (steps | 0) || 0));
  const path = [start];
  let cur = start;
  for (let i = 0; i < n; i++) {
    const targets = parsed.trans[cur];
    if (!targets || !targets.length) break;
    const next = weightedPick(targets);
    if (next == null) break;
    path.push(next);
    cur = next;
  }
  return path;
}

function markovKey() { return 'm' + Math.random().toString(36).slice(2, 9); }

// markovParts(body) — sniff a typed inline markov chain: {markov: a→b, b→c, c→a 2}.
// A reserved `markov` keyword before a top-level `:`, then comma-separated transitions
// in the SAME `State -> Target weight` grammar parseMarkov already reads — one per
// comma instead of one per line. Returns { def } (the newline-joined def parseMarkov
// wants) or null when it isn't a markov body. Pure, Node-testable. Detection is the
// keyword (like seqParts' modes), so it never collides with a conditional (needs a
// comparison), a sequence (a SEQ_MODE keyword), or a plain `{name: rhs}` rule line.
function markovParts(body) {
  body = (body || '').trim();
  const segs = splitTopLevel(body, ':');
  if (segs.length < 2) return null;
  if (segs[0].trim().toLowerCase() !== 'markov') return null;
  const rest = body.slice(segs[0].length + 1).trim();
  if (!rest) return null;
  // Each comma-separated transition becomes its own line for parseMarkov. A transition
  // may itself list weighted targets with commas (a→b, c), but at the top level the
  // arrow disambiguates: split on commas, then re-join a fragment that has no arrow
  // onto the previous transition's target list.
  const frags = rest.split(',').map(s => s.trim()).filter(Boolean);
  const lines = [];
  for (const f of frags) {
    if (/(?:->|→)/.test(f)) lines.push(f);          // a new "from -> to" transition
    else if (lines.length) lines[lines.length - 1] += ', ' + f; // extra target for the prior from
    else return null;                                // a target with no preceding from
  }
  const def = lines.join('\n');
  return parseMarkov(def) ? { def } : null;          // validate via the real parser
}

// Build an ANONYMOUS, TYPED markov record from a {markov: …} body. Anonymous (no name)
// + typed:true so it UNFOLDS back to {markov: …} text in edit mode (like a typed var or
// an anonymous grammar); a NAMED markov stays a dialog feature and an atomic pill, since
// the name is doc-wide config the unfolded text can't carry. Reuses makeMarkovRoll so the
// record shape (key, def, start, steps, path) is identical to the dialog's.
function makeTypedMarkovRoll(def) {
  const roll = makeMarkovRoll(def, '', '', '');     // default start (first state), default steps
  if (!roll) return null;
  roll.typed = true;
  return roll;
}

function makeMarkovRoll(def, startInput, stepsInput, name) {
  const parsed = parseMarkov(def);
  if (!parsed) return null;
  const start = (startInput && startInput.trim()) || parsed.order[0];
  if (!parsed.order.includes(start)) return null;   // start must be a known state
  const steps = Math.max(1, Math.min(500, parseInt(stepsInput, 10) || 5));
  const nm = (name || '').trim();
  return { key: markovKey(), def, start, steps, name: nm || undefined, path: walkMarkov(parsed, start, steps) };
}

function renderMarkovPill(key, mk) {
  if (!mk) return `<span class="mk-roll mk-bad" data-key="${escQ(key)}" aria-label="Markov chain (missing data)"><span class="mk-ico"><i class="fa-solid fa-circle-nodes" aria-hidden="true"></i></span> ?</span>`;
  const stoppedEarly = mk.path.length - 1 < mk.steps;
  const path = mk.path
    .map(s => `<span class="mk-state">${escHtml(s)}</span>`)
    .join('<span class="mk-arrow">→</span>')
    + (stoppedEarly ? `<span class="mk-arrow">→</span><span class="mk-terminal" title="Walk ended. The last state has no outgoing transitions. Add more rules to continue.">…</span>` : '');
  const nameTag = mk.name ? `<span class="mk-name" title="Callable as {${escQ(mk.name)}}">${escHtml(mk.name)}</span>` : '';
  return `<span class="mk-roll" data-key="${escQ(key)}" contenteditable="false" tabindex="-1" title="${mk.name ? `{${escQ(mk.name)}}. Click to re-roll` : 'Click to re-roll'}"`
    + ` aria-label="Markov chain${mk.name ? ' ' + escQ(mk.name) : ''}: ${escQ(mk.path.join(' → '))}. Click to re-roll">`
    + `<span class="mk-ico"><i class="fa-solid fa-circle-nodes"></i></span>`
    + nameTag
    + `<span class="mk-path">${path}</span>`
    + `<span class="mk-edit" role="button" tabindex="-1" aria-label="Edit chain" title="Edit chain"><i class="fa-solid fa-pen" aria-hidden="true"></i></span>`
    + `</span>`;
}

const UL_RE = /^\s*[-*+]\s+(.*)$/;
const OL_RE = /^\s*\d+\.\s+(.*)$/;
// TASK_RE is defined with the task-checkbox grammar block (search "single source of truth")
const DD_RE = /^:\s+(.*)$/;               // definition-list "  : definition"
const ATX_RE = /^ {0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;       // ATX heading "## Text", trailing #'s optional
const HR_RE  = /^ {0,3}(?:-{3,}|\*{3,}|_{3,})\s*$/;       // thematic break --- *** ___
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})\s*([\w+-]*)\s*$/;  // fenced code ```lang
const BQ_RE  = /^ {0,3}>\s?(.*)$/;                        // blockquote "> text"
const SPOILER_RE = /^ {0,3}>!\s?(.*)$/;                   // spoiler ">! hidden" (a blockquote-row extension; MUST be tested before BQ_RE, which also matches ">!" with "!" as content)

// One <li>; task-list items (`- [ ] foo`) render a clickable checkbox. taskNo is
// a running counter so a click can map back to the Nth task line in node.text.
function renderListItem(inner, taskNo) {
  const tm = inner.match(TASK_RE);
  if (tm) {
    const checked = tm[1].toLowerCase() === 'x';
    // The .md-task-pad span is the checkbox's TOUCH hit extender (#439): a native
    // <input type=checkbox> renders no ::before/::after, so the invisible-overlay idiom
    // (bullet, pill pencils) needs a real sibling element. display:none except under
    // hover:none, where it overlays the checkbox zone at ~40px; it carries the same
    // data-task so the mousedown toggle path treats it exactly like the box itself.
    // The box takes the to-do's text as its accessible name, or a screen-reader user meets identical
    // unnamed checkboxes (#1572). stripInlineMd, so the name is the words rather than their markdown; the fallback matters
    // because an empty `- [ ] ` line is a real thing a person types before writing the task.
    const taskName = stripInlineMd(tm[2] || '').replace(/\s+/g, ' ').trim();
    return `<li class="md-task"><span class="md-task-pad" data-task="${taskNo.n}" aria-hidden="true"></span><input type="checkbox" class="md-task-check" contenteditable="false" aria-label="${escQ(taskName || 'To-do')}" data-task="${taskNo.n++}"${checked?' checked':''}>${mdInline(tm[2] || '')}</li>`;
  }
  return `<li>${mdInline(inner)}</li>`;
}

// Per-line block markdown → HTML. Each line is classified independently so a single
// node (especially a multi-line `para`) can mix headings, blockquotes, code fences,
// thematic breaks, lists and paragraphs — i.e. markdown works on every line, not just
// the node's first. `isCode` short-circuits to a raw preformatted code node.
function mdToHtml(raw, isCode) {
  if (isCode) return (raw || '').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
  const lines = (raw || '').split('\n');
  const out = [];
  let para = [];
  const taskNo = { n: 0 };
  const flush = () => { if (para.length) { out.push(para.join('<br>')); para = []; } };
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    // fenced code block: ```lang … ``` (or ~~~). Body is escaped, not markdown-parsed.
    const fm = line.match(FENCE_RE);
    if (fm) {
      flush();
      const ch = fm[1][0], len = fm[1].length, lang = fm[2];
      const close = new RegExp('^ {0,3}\\' + ch + '{' + len + ',}\\s*$');
      const body = []; i++;
      while (i < lines.length && !close.test(lines[i])) { body.push(lines[i]); i++; }
      if (i < lines.length) i++; // consume the closing fence
      const esc = body.join('\n').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;');
      out.push(`<pre class="md-code"><code${lang ? ` class="language-${escQ(lang)}"` : ''}>${esc}</code></pre>`);
      continue;
    }
    // ATX heading: # … ###### (space required after the #'s)
    const hm = line.match(ATX_RE);
    if (hm) { flush(); const lvl = hm[1].length; out.push(`<h${lvl} class="md-h">${mdInline(hm[2])}</h${lvl}>`); i++; continue; }
    // thematic break: --- *** ___
    if (HR_RE.test(line)) { flush(); out.push('<hr class="md-hr">'); i++; continue; }
    // spoiler: group consecutive ">! " lines into one hidden block. MUST come before
    // the blockquote branch, because BQ_RE also matches ">!" (with "!" as the content).
    // Blurred + click/keyboard reveal in display; plain editable ">! text" in edit mode.
    if (SPOILER_RE.test(line)) {
      flush();
      const q = [];
      while (i < lines.length && SPOILER_RE.test(lines[i])) { q.push(lines[i].match(SPOILER_RE)[1]); i++; }
      out.push(`<div class="md-spoiler" role="button" ${INLINE_CTL} aria-expanded="false" aria-label="Hidden text, activate to reveal">${q.map(mdInline).join('<br>')}</div>`);
      continue;
    }
    // blockquote: group consecutive "> " lines into one <blockquote> (spoiler ">!" lines
    // excluded so a spoiler following a quote is not swallowed into the <blockquote>)
    if (BQ_RE.test(line)) {
      flush();
      const q = [];
      while (i < lines.length && BQ_RE.test(lines[i]) && !SPOILER_RE.test(lines[i])) { q.push(lines[i].match(BQ_RE)[1]); i++; }
      out.push(`<blockquote class="md-bq">${q.map(mdInline).join('<br>')}</blockquote>`);
      continue;
    }
    const isUl = UL_RE.test(line);
    const isOl = !isUl && OL_RE.test(line);
    // GFM pipe table: a non-blank header line whose very next line is a delimiter row
    // with the same cell count. List markers win (checked first), matching GFM.
    const isTable = !isUl && !isOl && line.trim() !== ''
      && mtSplitRow(line).length === tableDelimCells(lines[i + 1]);
    // definition list: a term line immediately followed by one or more ": def" lines
    const isDefTerm = !isUl && !isOl && !isTable && line.trim() !== '' && !DD_RE.test(line) && i+1 < lines.length && DD_RE.test(lines[i+1]);
    if (isUl || isOl) {
      flush();
      const re = isUl ? UL_RE : OL_RE, tag = isUl ? 'ul' : 'ol';
      const items = [];
      let m, hasTask = false;
      while (i < lines.length && (m = lines[i].match(re))) {
        const inner = m[1];
        if (isUl && TASK_RE.test(inner)) hasTask = true;
        items.push(renderListItem(inner, taskNo)); i++;
      }
      out.push(`<${tag} class="md-list${hasTask?' md-tasklist':''}">${items.join('')}</${tag}>`);
    } else if (isTable) {
      // Consume the grid (header + delimiter + body rows) plus an optional trailing
      // #+TBLFM: recipe line. The recipe is computed + hidden in renderStaticTable;
      // node.text is never touched, so edit mode still shows the full raw markdown.
      flush();
      const start = i;
      i += 2;                                                              // header + delimiter
      while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) i++;
      if (i < lines.length && /^[ \t]*#\+TBLFM:/i.test(lines[i])) i++;     // optional recipe
      out.push(renderStaticTable(lines.slice(start, i).join('\n'), start, i));
    } else if (isDefTerm) {
      flush();
      let dl = `<dt>${mdInline(line)}</dt>`; i++;
      let dm;
      while (i < lines.length && (dm = lines[i].match(DD_RE))) { dl += `<dd>${mdInline(dm[1])}</dd>`; i++; }
      out.push(`<dl class="md-dl">${dl}</dl>`);
    } else {
      para.push(mdInline(line)); i++;
    }
  }
  flush();
  return out.join('');
}

// One sniff, twenty replaces: every transform below requires one of these — a char-anywhere
// trigger (` [ = * ~ + ^) or a line-anchored marker (`- `, `1. `, `: `). If the sniff misses,
// every replace is a no-op, so plain text (most of an outline) returns unchanged after ONE scan
// instead of twenty. stripMd sits in the search hot path (one call per node per text term) and
// on every title/export path, so this is a broad win, not a search-only one. If a NEW transform
// is added below, its trigger must join this sniff or it silently stops applying to plain text.
const MD_SNIFF = /[`\[=*~^+]|^\s*(?:-\s|\d+\.\s|:\s)/m;
function stripMd(text) {
  const t = text || '';
  if (!MD_SNIFF.test(t)) return t;
  return t
    .replace(/`([^`\n]+)`/g,'$1')
    .replace(/!\[([^\]]*)\]\([^)]+\)/g,'$1')
    .replace(/\[([^\]]*)\]\([^)]+\)/g,'$1')
    .replace(/\[\^[^\]]+\]/g,'')
    .replace(/\[\[dice:[a-z0-9]+\]\]/gi,'🎲')
    .replace(/\[\[markov:[a-z0-9]+\]\]/gi,'⛓')
    .replace(/\[\[math:[a-z0-9]+\]\]/gi,'🖩')
    .replace(/\[\[var:[a-z0-9]+\]\]/gi,'$')
    .replace(/\[\[grammar:[a-z0-9]+\]\]/gi,'❖')
    .replace(/==([^=\n]+?)==/g,'$1')
    .replace(/\*\*\*([\s\S]*?)\*\*\*/g,'$1')
    .replace(/\*\*([\s\S]*?)\*\*/g,'$1')
    .replace(/\*([\s\S]*?)\*/g,'$1')
    .replace(/~~([\s\S]*?)~~/g,'$1')
    .replace(/\+\+([\s\S]*?)\+\+/g,'$1')
    .replace(/~(?!~)([^~\s]+?)~/g,'$1')
    .replace(/\^([^\^\s]+?)\^/g,'$1')
    .replace(TASK_STRIP_G,'')   // strip list+task marker; an empty `- [ ]` strips clean (no leftover [ ])
    .replace(/^\s*\d+\.\s+/gm,'')
    .replace(/^:\s+/gm,'');
}

// ─── tables (model ↔ markdown) ───────────────────────────────────────────────
// A table node stores standard markdown-table text in node.text; the builder
// widget parses it to {aligns, rows} (rows[0] is the header) and re-serializes.

function mtSplitRow(line) {
  let s = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  const cells = []; let cur = '';
  for (let i = 0; i < s.length; i++) {
    // Inverse of serializeTable's esc, which only ever produces \\ and \|. Unescape
    // exactly those two; any other backslash is literal content (a Windows path like
    // C:\new\dir, a LaTeX snippet) and must be preserved, matching GFM (where `\`
    // only escapes the pipe inside a table cell).
    if (s[i] === '\\' && (s[i+1] === '\\' || s[i+1] === '|')) { cur += s[i+1]; i++; }
    else if (s[i] === '|') { cells.push(cur.trim()); cur = ''; }
    else cur += s[i];
  }
  cells.push(cur.trim());
  return cells;
}

function parseTable(text) {
  const lines = (text || '').split('\n').filter(l => l.trim() !== '');
  if (!lines.length || !lines[0].includes('|')) return null;
  const header = mtSplitRow(lines[0]);
  let aligns = header.map(() => null), bodyStart = 1;
  if (lines[1] && /^[\s|:-]+$/.test(lines[1]) && lines[1].includes('-')) {
    aligns = mtSplitRow(lines[1]).map(s => {
      const l = s.startsWith(':'), r = s.endsWith(':');
      return l && r ? 'center' : r ? 'right' : l ? 'left' : null;
    });
    bodyStart = 2;
  }
  const ncols = Math.max(header.length, aligns.length, 1);
  const pad = row => { while (row.length < ncols) row.push(''); return row.slice(0, ncols); };
  const rows = [pad(header.slice())];
  for (let i = bodyStart; i < lines.length; i++) {
    if (!lines[i].includes('|')) continue; // skip non-pipe rows (not valid table syntax)
    rows.push(pad(mtSplitRow(lines[i])));
  }
  while (aligns.length < ncols) aligns.push(null);
  return { aligns: aligns.slice(0, ncols), rows };
}

function serializeTable(t) {
  const esc = c => (c || '').replace(/\\/g,'\\\\').replace(/\|/g,'\\|').replace(/\n/g,' ');
  const sep = t.aligns.map(a => a==='center'?':---:':a==='right'?'---:':a==='left'?':---':'---');
  const out = [
    '| ' + t.rows[0].map(esc).join(' | ') + ' |',
    '| ' + sep.join(' | ') + ' |',
  ];
  for (let i = 1; i < t.rows.length; i++) out.push('| ' + t.rows[i].map(esc).join(' | ') + ' |');
  return out.join('\n');
}

// Build a starter pipe-table markdown string: `rows` total rows (row 1 is the
// header) × `cols` columns, with labelled header cells and empty body cells. Used
// by both /base (interactive) and @table (static) via the shared size picker; the
// no-arg default reproduces the original 3×3 starter.
function starterTableText(rows = 3, cols = 3) {
  rows = Math.max(1, Math.min(8, rows | 0));   // row 1 is the header; rows-1 body rows
  cols = Math.max(1, Math.min(8, cols | 0));
  const row = cells => '| ' + cells.join(' | ') + ' |';
  const lines = [
    row(Array.from({ length: cols }, (_, i) => 'Column ' + (i + 1))),
    row(Array(cols).fill('---')),
  ];
  for (let r = 1; r < rows; r++) lines.push(row(Array(cols).fill('')));
  return lines.join('\n');
}

// Pure decision behind the NON-DESTRUCTIVE /base convert (the data-loss fix). An
// empty point becomes the base in place; a content-bearing point keeps its text and
// the base is inserted as the next sibling — text is NEVER overwritten. createBaseAt
// wires this to the tree; pinning it here guards the fix.
function planBaseConvert(text, starter) {
  return (text || '').trim() === ''
    ? { mode: 'in-place', text: starter }
    : { mode: 'after', insert: starter };
}

// Pure decision behind "Convert to base" on a static table (§6 promote). Given the
// point's text and the table block's line range [l0, l1) — as stamped on the rendered
// static table by mdToHtml — split the text into prose-before / table / prose-after.
// Blank lines hugging the cut are trimmed so the split points don't start/end with
// empty lines. Returns null when the range doesn't hold a valid pipe table (stale
// indices, a mirrored table from another node, a malformed block) so callers bail
// instead of corrupting text.
function planTablePromote(text, l0, l1) {
  const lines = (text || '').split('\n');
  if (!(Number.isInteger(l0) && Number.isInteger(l1) && l0 >= 0 && l1 > l0 && l1 <= lines.length)) return null;
  const table = lines.slice(l0, l1).join('\n');
  if (!parseTable(stripTblfm(table))) return null;
  const before = lines.slice(0, l0).join('\n').replace(/(?:\n[ \t]*)+$/, '');
  const after  = lines.slice(l1).join('\n').replace(/^(?:[ \t]*\n)+/, '');
  return { before, table, after };
}

// ─── table formulas (Org-mode spreadsheet conventions) ───────────────────────
// Formulas live on a TBLFM line beside the table (Org's `#+TBLFM:`), NOT inside the
// cells: cells hold literal values, the formula recipe recomputes its targets.
// References use Org's @ROW$COLUMN grammar (row @1 = header, @2 = first data row):
//   @2$3 field   $3 column(current row)   @2 row(current col)   @-1 row above
//   $+1 next col   @<,@> first/last row   $<,$> first/last col   @#,$# row/col number
//   @2$1..@>$3 rectangular range → vector for vsum/vmean/vmax/vmin/vcount/vmedian
// Assignments: $3=$1*$2 (column), @4$2=… (field), @5=… (row); separated by `::`.
// After reference + range substitution the rest is handed to evalMath, so the FULL
// math grammar (units, dates, conditionals, functions, variables) works inside table
// formulas — Org's reference layer is translated onto the existing engine rather than
// re-implemented. Pure: no DOM. Reuses evalMath + formatMathResult.

const TBLFM_PART_R = '@(?:[<>#]|[+-]?\\d+)';
const TBLFM_PART_C = '\\$(?:[<>#]|[+-]?\\d+)';
// A reference is `@…` (with optional `$…`) or a bare `$…`; never the empty string.
const TBLFM_REF = '(?:' + TBLFM_PART_R + '(?:' + TBLFM_PART_C + ')?|' + TBLFM_PART_C + ')';

// Resolve one @row / $col component to a 0-indexed coordinate.
// comp: inner token ('2', '-1', '<', '>'); cur: 0-indexed current; n: row/col count.
function orgResolveComp(comp, cur, n) {
  if (comp === '<') return 0;
  if (comp === '>') return n - 1;
  if (comp === '#' || comp === '0' || comp === '') return cur;
  if (comp[0] === '+' || comp[0] === '-') return cur + parseInt(comp, 10);
  return parseInt(comp, 10) - 1;            // absolute, Org is 1-based
}

// Parse a single field reference token ('@2$3', '$3', '@-1') into a 0-indexed
// {row, col} given the current field ctx and table dims; null if it has no @/$ part.
function parseOrgRef(tok, ctx, dims) {
  const rm = tok.match(/@([<>#]|[+-]?\d+)/);
  const cm = tok.match(/\$([<>#]|[+-]?\d+)/);
  if (!rm && !cm) return null;
  const row = rm ? orgResolveComp(rm[1], ctx.row, dims.nrows) : ctx.row;
  const col = cm ? orgResolveComp(cm[1], ctx.col, dims.ncols) : ctx.col;
  return { row, col };
}

// Parse a TBLFM string into [{target, expr}]; target ∈
//   {kind:'col', col} · {kind:'row', row} · {kind:'field', row, col}  (0-indexed).
function parseTblfm(str, dims) {
  const out = [];
  (str || '').split('::').forEach(part => {
    const s = part.trim();
    const eq = s.indexOf('=');
    if (eq < 0) return;
    const lhs = s.slice(0, eq).trim(), expr = s.slice(eq + 1).trim();
    if (!expr) return;
    let m;
    if ((m = lhs.match(/^@([<>]|\d+)\$([<>]|\d+)$/)))
      out.push({ target: { kind: 'field',
        row: orgResolveComp(m[1], 0, dims.nrows),
        col: orgResolveComp(m[2], 0, dims.ncols) }, expr });
    else if ((m = lhs.match(/^\$([<>]|\d+)$/)))
      out.push({ target: { kind: 'col', col: orgResolveComp(m[1], 0, dims.ncols) }, expr });
    else if ((m = lhs.match(/^@([<>]|\d+)$/)))
      out.push({ target: { kind: 'row', row: orgResolveComp(m[1], 0, dims.nrows) }, expr });
  });
  return out;
}

// Bare-word evalMath atoms that are NOT document-variable references (they need no
// declaration). Used by mathErrorReason to avoid flagging them as bad refs.
const MATH_CONST_NAMES = new Set(['pi', 'e', 'tau', 'inf', 'infinity', 'today']);

// Classify *why* evalMath(expr, vars) returned null / non-finite, for the
// `#ERR (reason)` surface (UXP-8 table cells, UXP-34 math pills). Pure: inspects the
// value-position identifiers in `expr` against the resolved `vars` map and the set of
// cyclic names. Mirrors evalMath's own rule — an identifier directly followed by `(`
// is a function call, not a variable — so function names need no enumeration.
//   'estimate'    — the expression uses estimate-constructor syntax (lo to hi /
//                   normal( / uniform(), a separate engine that can't ride evalMath
//   'cycle'       — an identifier names a variable caught in a reference cycle
//   'non-numeric' — an identifier names a variable whose value is a string (e.g. a pick)
//   'bad ref'     — an identifier names nothing resolvable (deleted / never declared)
//   ''            — no offending identifier; a generic malformed expression
function mathErrorReason(expr, vars = {}, cycles = new Set(), globalVars = null) {
  const s = String(expr || '');
  // Estimate-constructor syntax (`lo to hi`, normal(…), uniform(…)) is a SEPARATE
  // engine — a distribution can't ride evalMath (number-only). Catch it first so
  // crossing the boundary reads as 'estimate', not 'bad ref' (the `to` looks like
  // an unknown name) or a bare syntax error. Same sniff as estParts.
  if ((/\bto\b/i.test(s) && /\d/.test(s)) || /\b(?:normal|uniform)\s*\(/i.test(s)) return 'estimate';
  // A #ERR sentinel survived the expandAggExpr pre-pass — a deterministic conversion failure
  // (cross-dimension convert(), #889). Name it precisely so the pill does not blame a missing
  // variable (km/kg read as unknown names). Checked before the identifier scan for that reason.
  // #1500: the unknown-unit sentinel is checked FIRST, because it also contains '#ERR' -- the
  // generic arm below would swallow it and report the mismatch wording for a unit that simply
  // is not in the table.
  if (s.includes('#ERR_UNIT')) return 'unknown unit';
  if (s.includes('#ERR_CONVARGS')) return 'convert parts';
  if (s.includes('#ERR_CONVAMT')) return 'convert amount';
  if (s.includes('#ERR')) return 'convert';
  // #1666: an h:mm duration typed inside a formula. evalMath cannot take one (its whitespace-free
  // `c?1:30` is a ternary), so name the door that does: a property value. No `?`, so never a ternary.
  if (!s.includes('?') && /(?:^|[^\w.])\d+:[0-5]\d\b/.test(s)) return 'duration';
  // A distribution reducer aimed at something that is not a distribution (#1101). The identifier
  // scan below would say NOTHING here (the name resolves, and it is a number, so no arm fires).
  // Deliberately scoped to a name that DOES resolve: an unknown name stays 'bad ref',
  // which is the more actionable answer when the real problem is a typo.
  const dre = /\b(?:percentile|chanceover|chanceunder)\s*\(\s*([A-Za-z_]\w*)\s*,/.exec(s);
  if (dre) {
    const id = dre[1].toLowerCase();
    const known = (id in vars) || !!(globalVars && id in globalVars);
    if (known && !varDistRec(vars, id) && !varDistRec(globalVars, id)) return 'not-uncertain';
  }
  // G5: face(c, n) left literal by the pre-pass. A known name with no dice is not a captured roll; a
  // captured roll with a resolvable n asked for a die it does not have. An unknown name or an
  // unresolvable n falls through to the scan below ('bad ref' names the typo).
  const fre = /\bface\s*\(\s*([A-Za-z_]\w*)\s*,\s*([^,()]+?)\s*\)/i.exec(s);
  if (fre) {
    const id = fre[1].toLowerCase();
    const faces = varRollFaces(vars, id) || varRollFaces(globalVars, id);
    if (!faces && ((id in vars) || !!(globalVars && id in globalVars) || varDistRec(vars, id) || varDistRec(globalVars, id))) return 'face-not-roll';
    const n = faces ? evalMath(fre[2], vars) : null;
    if (n !== null && faceAt(faces, n) === null) return 'face-range';
  }
  const re = /[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*/g;   // a dotted name (variable-base projection) is ONE identifier
  let m, sawNonNumeric = false, sawBadRef = false, sawLater = false, sawDist = false;
  while ((m = re.exec(s)) !== null) {
    if (/^\s*\(/.test(s.slice(re.lastIndex))) continue;  // followed by '(' → function call, not a var
    const id = m[0].toLowerCase();
    if (MATH_CONST_NAMES.has(id) && !(id in vars)) continue;   // #1695: a declared variable shadows the constant
    if (cycles.has(id)) return 'cycle';                  // cycle is the most specific reason
    if (id in vars) { if (typeof vars[id] === 'string') sawNonNumeric = true; }
    // A DISTRIBUTION variable is declared and correct, it just isn't a number, so it must not read
    // as 'bad ref' (a typo hunt). The boundary is real and stays fenced; only the explanation changes (#952).
    else if (varDistRec(vars, id) || varDistRec(globalVars, id)) sawDist = true;
    // A name absent from the positional scope but present doc-wide is a FORWARD reference (values
    // resolve top to bottom, Stage B), not a typo, so the pill says "declared later, move it up".
    // Only when the caller opts in by passing globalVars.
    else if (globalVars && (id in globalVars)) sawLater = true;
    else sawBadRef = true;
  }
  if (sawBadRef) return 'bad ref';                       // a truly-unknown name is the more actionable fix
  if (sawDist) return 'estimate';                        // #952: declared, but holds a distribution
  if (sawLater) return 'declared later';
  if (sawNonNumeric) return 'non-numeric';
  // LAST, so every more specific arm above still wins: a wrong name inside a wrong-arity call stays
  // 'bad ref', the more actionable fix (#1169).
  if (fnArityProblem(s)) return 'arity';
  return '';
}

// #1169: the argument counts a known math function accepts. FN1/FN2/FN3 are keyed BY arity and one
// name may live in several (log is 1-arg base-10 in FN1 and 2-arg log(x, base) in FN2), so the
// answer is a set, not a number. null = not a fixed-arity function: either an unknown name (that
// is a different mistake, and 'bad ref'/syntax error already covers it) or a variadic.
// The variadic exclusion is BELT-AND-BRACES today: min/max/avg/and/or are handled in the parser's
// own dispatch and are in none of FN1/FN2/FN3, so the `want.length` check below would already
// return null for them. It is kept because the arity dispatch makes exactly the same defensive
// guard (`&& !(name === 'min' || …)`), and because adding a fixed-arity `min` to a table later
// must not turn a legal variadic call into a reported error. The test asserts they are absent
// from the tables, so if that stops being true this line becomes load-bearing and you are told.
const MATH_VARIADIC_NAMES = new Set(['min', 'max', 'avg', 'and', 'or']);
function fnArities(name) {
  const n = String(name || '').toLowerCase();
  if (MATH_VARIADIC_NAMES.has(n)) return null;
  const want = [];
  if (n in FN1) want.push(1);
  if (n in FN2) want.push(2);
  if (n in FN3) want.push(3);
  return want.length ? want : null;
}

// A KNOWN function called with the wrong number of values (#1169). evalMath's arity dispatch
// throws a bare sentinel that cannot tell this from an invented name, hence this separate scan.
// Returns { name, got, want } for the first mismatch, else null. Pure and DOM-free.
function fnArityProblem(expr) {
  const s = String(expr || '');
  const re = /([A-Za-z_]\w*)\s*\(/g;
  let m;
  while ((m = re.exec(s)) !== null) {
    const want = fnArities(m[1]);
    if (!want) continue;
    // Count TOP-LEVEL commas inside this call's parens, so a nested call's commas don't inflate it.
    let depth = 0, commas = 0, sawContent = false, i = re.lastIndex - 1;
    for (; i < s.length; i++) {
      const c = s[i];
      if (c === '(') depth++;
      else if (c === ')') { depth--; if (depth === 0) break; }
      else if (c === ',' && depth === 1) commas++;
      else if (depth >= 1 && !/\s/.test(c)) sawContent = true;
    }
    if (i >= s.length) return null;          // unbalanced parens is a syntax error, not an arity one
    const got = sawContent ? commas + 1 : 0;
    if (!want.includes(got)) return { name: m[1].toLowerCase(), got, want };
  }
  return null;
}

// #1169: name the function and a shape that works, in the #1159 house style ("name the fix, not
// just the miss"). `expr` is optional so existing mathReasonPhrase callers keep working unchanged;
// without it the sentence stays true but cannot name the function. The `(a, b, c)` placeholders
// match what the { picker already shows for these names, so one shape convention, not two.
function arityPhrase(expr) {
  const p = expr ? fnArityProblem(expr) : null;
  if (!p) return 'a function given the wrong number of values; check how many each name needs';
  const shapes = p.want.map(n => `${p.name}(${['a', 'b', 'c'].slice(0, n).join(', ')})`).join(' or ');
  // A NOUN phrase, because every caller prefixes it: "This uses …", "This calculation uses …",
  // "Invalid expression: …", "can't evaluate · …". A sentence would read broken after all four.
  const desc = MATH_FN_DESC[p.name] ? ` It is ${MATH_FN_DESC[p.name]}, so write` : ' Write';
  return `${p.name} given ${p.got} value${p.got === 1 ? '' : 's'} where it takes ${p.want.join(' or ')}.${desc} it as ${shapes}`;
}

// A human phrase for a mathErrorReason code, so the math dialog, the check dialog,
// and #ERR pills explain a failure the SAME way (P1/P4 — legible, consistent). ''
// for a generic/unknown code (the caller supplies its own "syntax error" fallback).
// #1500: the unit name rides the sentinel, so the phrase can say which one it did not know.
function unknownUnitPhrase(expr) {
  const m = /#ERR_UNIT_([A-Za-z][\w]*)/.exec(String(expr || ''));
  return (m ? `a unit this document does not know, "${m[1]}"` : 'a unit this document does not know')
    + '. Built-in units cover length, area, mass, volume and time; define your own with /units (File then Custom units),'
    + ' one per line and the base first, like "cp" then "gp = 100 cp"';
}
function mathReasonPhrase(why, expr, name) {
  return why === 'arity' ? arityPhrase(expr)
       : why === 'face-not-roll' ? 'face() given a name that holds no dice. It reads one die of a roll captured in a variable, like c := 2d10, where face(c, 1) is the first die. A roll captured before face() existed needs one re-roll'
       : why === 'face-range' ? 'face() asking for a die the roll does not have. Dice count from 1, so face(c, 1) is the first die and the last is the number of dice it rolled'
       : why === 'not-uncertain' ? 'a plain number where an uncertain value was expected; percentile() and chanceover() only work on a variable declared as a range, like cost := 100 to 200'
       : why === 'estimate'    ? 'an estimate like 5 to 10 (or a variable holding one), which works on its own but not inside a math formula or check. Write it without the = to keep it an estimate, like {cost * 2}'
       : why === 'convert'     ? 'a conversion between two different kinds of units (like a length and a mass), which has no answer'
       // The other half of convert()'s two failures (#1500). The remedy names /units:
       // "cp" then "gp = 100 cp" makes convert(2, gp, cp) answer 200. Base first is the rule the
       // dialog itself enforces (parseUnitDecls: "define it above, or use a built-in").
       : why === 'unknown unit' ? unknownUnitPhrase(expr)
       // The other two convert() failures, each its own sentence: the dimension-mismatch wording is
       // nonsense for a call that never named two dimensions (#1500).
       : why === 'convert parts'  ? 'a convert() with the wrong number of parts: it takes three, the amount, the unit it is in and the unit you want, like convert(10, km, mi)'
       : why === 'convert amount' ? 'a convert() whose amount is not a number: the first part is the value being converted, so check that it resolves, like convert(10, km, mi) or convert(distance, km, mi)'
       : why === 'declared later' ? 'a variable declared later in the document; values resolve top to bottom, so move its declaration above this point'
       // Properties are read from the point itself and the points above it (nodePropVars via
       // resolveNodeScope), never sideways (guide/computing-numbers.md), so the message states that
       // rule with the two remedies that work; "add it as a property" is usually already done (#1159).
       : why === 'bad ref'     ? (name ? `"${name}", ` : '') + 'a name with no value here. A property is read from this point and the points above it, so a value on a sibling is out of scope: move it here or to a parent, or declare it as a variable like {cost := 40} to use it anywhere'
       : why === 'non-numeric' ? 'a value that is not a number (a word or random pick can\'t be used in math)'
       : why === 'cycle'       ? 'a loop where a value depends on itself'
       : why === 'duration'    ? 'a time written like 1:15, which a formula cannot read. Put it on a point as a property, like {prop t: 1:15}, and total it with {= sum(t)}, or write it in hours, like 1.25'
       : '';
}
// #1872: the spreadsheet habits a numerate newcomer brings. Each fails evalMath with no reason of its
// own ('' generic, or 'bad ref' for the x), so without this the cue said "check the formula" or
// lectured on property scope. Only asked about a formula that already failed, so a valid
// max(1,200) is never second-guessed. A noun phrase, like mathReasonPhrase. Pure.
function mathHabitPhrase(expr, why) {
  if (why !== '' && why !== 'bad ref') return null;
  const s = String(expr || '');
  if (/\d\s*[x×]\s*\d/i.test(s)) return 'an x between two numbers. Multiply with *, like 2 * 3';
  if (/[$€£¥]\s*\d/.test(s)) return 'a currency sign, which a formula cannot read. Leave it out, and to show one on the result, open the pill and set its Prefix';
  if (/\d,\d{3}(?!\d)/.test(s)) return 'a thousands comma, which a formula cannot read. Leave it out, like 1200 rather than 1,200';
  if (/\d\s*%(?!\s*[\w(.])/.test(s)) return 'a percent sign, which here means remainder. Write a percentage as a fraction, like 10/100 or 0.1';
  return null;
}
// #1872: the first name in a formula that resolves to nothing, as typed, so a 'bad ref' cue can
// quote it the way the bare-name cue does (No rule or variable named "foo"). The same skips as
// mathErrorReason's scan: a call, a built-in constant, a declared value or distribution. Pure.
function mathUnknownName(expr, vars = {}) {
  const s = String(expr || ''), re = /[A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*/g;
  let m;
  while ((m = re.exec(s)) !== null) {
    if (/^\s*\(/.test(s.slice(re.lastIndex))) continue;
    const id = m[0].toLowerCase();
    if ((MATH_CONST_NAMES.has(id) && !(id in vars)) || (id in vars) || varDistRec(vars, id)) continue;
    return m[0];
  }
  return null;
}

// Does EVERY non-empty cell in this column read as a number? The gate Sort gates its
// numeric comparison on. Deliberately all-or-nothing: one word in the column and the
// whole column sorts as text, where alphabetical is the defensible answer.
function colIsNumeric(rows, col, lastDataRow) {
  let seen = 0;
  for (let i = 1; i <= lastDataRow; i++) {
    const v = (rows[i] || [])[col];
    if ((v == null ? '' : String(v)).trim() === '') continue;
    if (readNumber(v) === null) return false;
    seen++;
  }
  return seen > 0;
}

// Apply TBLFM formulas to a table model, returning a new rows grid with every
// formula target replaced by its computed display value ('#ERR (reason)' on
// cycle / bad ref / non-numeric / invalid).
function computeTable(model, tblfm, vars = {}) {
  const rows = (model.rows || []).map(r => r.slice());
  const nrows = rows.length, ncols = rows[0] ? rows[0].length : 0;
  const dims = { nrows, ncols };

  // target cell "r,c" → expr. Column formulas skip the header (data rows = 1…).
  // Org rule: field formulas take precedence over column/row formulas regardless of
  // source order, so apply col/row first and let field formulas override in a 2nd pass
  // (the footer-total idiom: `$4=$2*$3 :: @>$4=vsum(…)` overrides just the total cell).
  const fmap = new Map();
  const fieldFormulas = [];
  for (const f of parseTblfm(tblfm, dims)) {
    const t = f.target;
    if (t.kind === 'col') { for (let r = 1; r < nrows; r++) fmap.set(r + ',' + t.col, f.expr); }
    else if (t.kind === 'row') { for (let c = 0; c < ncols; c++) fmap.set(t.row + ',' + c, f.expr); }
    else if (t.kind === 'field') fieldFormulas.push(f);
  }
  for (const f of fieldFormulas) fmap.set(f.target.row + ',' + f.target.col, f.expr);

  const memo = new Map();      // "r,c" -> number | null | ERR_OWN | ERR_UP
  const stack = new Set();     // targets currently evaluating (cycle detection)
  // Two error sentinels so the output loop can distinguish source vs. propagated errors
  // even when a dependent cell was memoized before the output loop reached it.
  // ERR_OWN: this cell's formula itself returned null/non-finite (e.g. bad ref).
  // ERR_UP:  this cell's formula threw UPSTREAM — it referenced an already-errored cell.
  const ERR_OWN = Object.create(null);
  const ERR_UP  = Object.create(null);
  // #1742: ERR_NN: this cell's formula read a literal cell holding a word. Blank stays null (read as
  // 0, Org's rule for EMPTY fields); a word is not empty, so it errors as a property rollup does (#809).
  const ERR_NN  = Object.create(null);
  const NON_NUM = Object.create(null);   // a literal cell's own value: non-empty, not a number
  const isErrCell = v => v === ERR_OWN || v === ERR_UP || v === ERR_NN;
  const literal = (r, c) => readNumber(rows[r] && rows[r][c]);   // #1469: shared with Sort
  function valueAt(r, c) {
    if (r < 0 || c < 0 || r >= nrows || c >= ncols) return null;
    const key = r + ',' + c;
    if (memo.has(key)) return memo.get(key);
    if (!fmap.has(key)) {
      const v = literal(r, c) ?? (String(rows[r][c] ?? '').trim() ? NON_NUM : null);
      memo.set(key, v); return v;
    }
    if (stack.has(key)) throw new Error('CYCLE');
    stack.add(key);
    let v;
    try {
      v = evalOrgFormula(fmap.get(key), { row: r, col: c });
    } catch (err) {
      // Memoize upstream errors so later refs to this cell skip recomputation.
      if (err && err.message === 'UPSTREAM') memo.set(key, ERR_UP);
      if (err && err.message === 'NONNUM') { memo.set(key, ERR_NN); return ERR_NN; }
      throw err;
    } finally { stack.delete(key); }
    // A formula cell returning null or non-finite is itself the error source.
    // Blank literal cells stay null (Org convention: read as 0).
    if (v === null || !isFinite(v)) { memo.set(key, ERR_OWN); return ERR_OWN; }
    memo.set(key, v);
    return v;
  }

  function rangeValues(rangeStr, ctx) {
    const [aTok, bTok] = rangeStr.split('..');
    const a = parseOrgRef(aTok, ctx, dims), b = parseOrgRef(bTok, ctx, dims);
    if (!a || !b) return [];
    const vals = [];
    for (let r = Math.min(a.row, b.row); r <= Math.max(a.row, b.row); r++)
      for (let c = Math.min(a.col, b.col); c <= Math.max(a.col, b.col); c++) {
        const v = valueAt(r, c);
        if (isErrCell(v)) throw new Error('UPSTREAM'); // never sum around an errored cell
        if (v === NON_NUM) throw new Error('NONNUM');  // #1742: nor around a word
        if (v !== null) vals.push(v);       // Org suppresses empty fields in ranges
      }
    return vals;
  }

  function aggregate(fn, vals) {
    const sum = snappedSum(vals);   // #1694
    if (fn === 'vsum') return sum;
    if (fn === 'vcount') return vals.length;
    if (fn === 'vmean') return vals.length ? sum / vals.length : 0;
    if (fn === 'vmax') return vals.length ? Math.max(...vals) : 0;
    if (fn === 'vmin') return vals.length ? Math.min(...vals) : 0;
    if (fn === 'vmedian') {
      if (!vals.length) return 0;
      const s = vals.slice().sort((a, b) => a - b), m = s.length >> 1;
      return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
    }
    return 0;
  }

  function evalOrgFormula(expr, ctx) {
    // 1. @# / $# → current Org row/column NUMBER (1-based)
    let e = expr.replace(/@#/g, '(' + (ctx.row + 1) + ')').replace(/\$#/g, '(' + (ctx.col + 1) + ')');
    // 2. range aggregates vFN(@..$..) → number
    const RANGE = TBLFM_REF + '\\.\\.' + TBLFM_REF;
    e = e.replace(new RegExp('\\b(vsum|vmean|vmax|vmin|vcount|vmedian)\\s*\\(\\s*(' + RANGE + ')\\s*\\)', 'g'),
      (_, fn, range) => '(' + aggregate(fn, rangeValues(range, ctx)) + ')');
    // 3. scalar field references → number (blank → 0; errored cell → propagate)
    e = e.replace(new RegExp(TBLFM_REF, 'g'), (tok) => {
      const ref = parseOrgRef(tok, ctx, dims);
      if (!ref) return tok;
      const v = valueAt(ref.row, ref.col);
      if (isErrCell(v)) throw new Error('UPSTREAM');
      if (v === NON_NUM) throw new Error('NONNUM');   // #1742: a word is not a blank, so not 0
      return '(' + (v === null ? 0 : v) + ')';
    });
    // The full math grammar — including document variables — is available in cell
    // formulas (e.g. `$2=$1*tax` with `tax` declared elsewhere).
    return evalMath(e, vars);
  }

  // #1672: a lone vsum/vmean/vmin/vmax/vmedian over a range of h:mm literals is written back h:mm,
  // as rollupFmt shows a property total over the same values (a count, or arithmetic on it, is not).
  const DUR_AGG = new RegExp('^\\s*(?:vsum|vmean|vmax|vmin|vmedian)\\s*\\(\\s*(' + TBLFM_REF + ')\\.\\.(' + TBLFM_REF + ')\\s*\\)\\s*$');
  function durationAgg(expr, ctx) {
    const m = DUR_AGG.exec(expr);
    const a = m && parseOrgRef(m[1], ctx, dims), b = m && parseOrgRef(m[2], ctx, dims);
    if (!a || !b) return false;
    let seen = 0;
    for (let r = Math.min(a.row, b.row); r <= Math.max(a.row, b.row); r++)
      for (let c = Math.min(a.col, b.col); c <= Math.max(a.col, b.col); c++) {
        const v = String((rows[r] || [])[c] ?? '').trim();
        if (v === '') continue;
        if (fmap.has(r + ',' + c) || parseDuration(v) === null) return false;
        seen++;
      }
    return seen > 0;
  }
  const out = rows.map(r => r.slice());
  for (const key of fmap.keys()) {
    const [r, c] = key.split(',').map(Number);
    let disp;
    try {
      const v = valueAt(r, c);
      if (v === ERR_OWN) {
        // This cell's formula is itself the error source — show the specific reason.
        const reason = mathErrorReason(fmap.get(key), vars);
        disp = reason ? `#ERR (${reason})` : '#ERR';
      } else if (v === ERR_UP) {
        disp = '#ERR (another cell)';
      } else if (v === ERR_NN) {
        disp = '#ERR (non-numeric)';   // #1742
      } else {
        disp = durationAgg(fmap.get(key), { row: r, col: c }) ? formatDuration(v)   // #1672
          : formatCellValue(v);   // #1694: persisted, so never the 8 s.f. display cut
      }
    } catch (e) {
      if (e && e.message === 'CYCLE') disp = '#ERR (loops on itself)';
      else if (e && e.message === 'UPSTREAM') disp = '#ERR (another cell)';
      else disp = '#ERR';
    }
    if (out[r]) out[r][c] = disp;
  }
  return out;
}

// Split a table node's text into the grid portion and its trailing `#+TBLFM:` recipe.
// The formula line lives in node.text (Org-style) so it round-trips through every
// serializer for free — parseTable already ignores pipe-less lines, so the grid parser
// never sees it. extractTblfm → the formula string (or ''); stripTblfm → grid only.
const TBLFM_LINE_RE = /^[ \t]*#\+TBLFM:(.*)$/im;
function extractTblfm(text) {
  const m = (text || '').match(TBLFM_LINE_RE);
  return m ? m[1].trim() : '';
}
function stripTblfm(text) {
  return (text || '').replace(TBLFM_LINE_RE, '').replace(/\n+$/, '');
}

// Remap a stored 0-based column index across a structural column op, so metadata that
// points at a column by index (a board's view.groupBy, a calendar's view.dateBy, a
// #+TBLFM $N ref) follows the column instead of pointing at whatever slid into its slot.
// op ∈ {kind:'insert', at} | {kind:'delete', at} | {kind:'move', from, to} — all 0-based;
// the move semantics mirror mtMoveItem (splice out `from`, splice in at `to`). Returns the
// new index, or null when the referenced column was the one deleted. Pure, Node-testable.
function remapColIndex(idx, op) {
  if (idx == null) return idx;
  if (op.kind === 'insert') return idx >= op.at ? idx + 1 : idx;
  if (op.kind === 'delete') return idx === op.at ? null : idx > op.at ? idx - 1 : idx;
  if (op.kind === 'move') {
    if (idx === op.from) return op.to;
    if (op.from < op.to) return (idx > op.from && idx <= op.to) ? idx - 1 : idx;
    return (idx >= op.to && idx < op.from) ? idx + 1 : idx;
  }
  return idx;
}

// Reindex the absolute 1-based $N column refs in a #+TBLFM recipe across a column op.
// Relative refs ($</$>/$#/$±n) and every @row ref are unaffected by a column op and pass
// through untouched. On a DELETE, a clause that targets or references the removed column is
// dropped whole: its column is gone, and the engine reads a dangling ref as 0 (a silent
// wrong total), so dropping the clause — the total simply stops recomputing — is the visible,
// honest degrade. Returns the rewritten recipe ('' if every clause was dropped). Pure.
function reindexTblfmCols(recipe, op) {
  if (!recipe) return recipe;
  const kept = [];
  for (const part of recipe.split('::').map(p => p.trim()).filter(Boolean)) {
    let broken = false;
    const next = part.replace(/\$(\d+)/g, (m, d) => {
      const n = remapColIndex(parseInt(d, 10) - 1, op);   // org 1-based → 0-based → remap
      if (n == null) { broken = true; return m; }
      return '$' + (n + 1);                                // back to 1-based
    });
    if (!broken) kept.push(next);
  }
  return kept.join(' :: ');
}

// Keep a base's column-associated metadata aligned when a column is inserted, deleted, or
// moved: the board/calendar view's stored column index and the #+TBLFM recipe's $N refs.
// (colW/colRole are spliced inline by each caller; this covers the other two.)
// If the view's own key column is deleted the view reverts to the plain table (a headless
// board/calendar would group by nothing) rather than silently mis-grouping. DOM-free.
function remapNodeColumns(node, op) {
  if (node.view) {
    const key = node.view.kind === 'board' ? 'groupBy' : node.view.kind === 'calendar' ? 'dateBy' : null;
    if (key && node.view[key] != null) {
      const n = remapColIndex(node.view[key], op);
      if (n == null) node.view = undefined;   // its column was deleted → back to table view
      else node.view[key] = n;
    }
  }
  const recipe = extractTblfm(node.text);
  if (recipe) {
    const next = reindexTblfmCols(recipe, op);
    node.text = stripTblfm(node.text) + (next ? '\n#+TBLFM: ' + next : '');
  }
}

// Detect a *spreadsheet-style* formula a user typed straight into a base cell —
// `=A1+B1`, `=$1*$2`, `=SUM(...)`. Bases don't compute cell-level `=` formulas (Org's
// #+TBLFM: recipe + the Calculate menu own that, by design), so such a cell stays
// dead literal text; this lets the commit path flash a signpost to the real door
// instead of swallowing the attempt silently (P4). Pure, Node-testable. Tight on
// purpose: must START with `=` and the body must carry a ref/arithmetic signal, so a
// plain literal that merely begins with `=` (e.g. an emoticon, "=)") never trips it.
function looksLikeCellFormula(text) {
  const s = String(text || '').trim();
  if (s[0] !== '=' || s.length < 2) return false;
  const body = s.slice(1);
  return /[A-Za-z]+\d+/.test(body)          // A1-style cell ref (Excel/Sheets habit)
      || /[@$][<>#]|[@$][+-]?\d/.test(body) // Org @row/$col ref typed with a leading =
      || /\w[ ]*[-+*/][ ]*\w/.test(body)    // arithmetic between operands (=2*3, =cost+tax)
      || /^[A-Za-z]+\s*\(/.test(body);      // a function call (=SUM(...), =avg(...))
}

// ─── static markdown tables (render-anywhere, read-only) ─────────────────────
// A pipe table written in ANY point renders the same way a `#` renders a heading:
// `mdToHtml` detects it and emits a static <table>. This is purely a RENDER path —
// node.text is never modified; edit mode still shows the raw markdown (recipe line
// included). The interactive base widget (node.type==='base') is a separate object
// and is untouched by this.

// GFM table delimiter row detector — the false-positive guard. Returns the cell
// count when `line` is a valid delimiter (every cell is `:?-+:?` AND the row has at
// least one pipe, so prose like a `---` thematic break is NOT swallowed), else -1.
function tableDelimCells(line) {
  if (line == null) return -1;
  const t = String(line).trim();
  if (!t.includes('|')) return -1;
  const cells = t.replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
  if (!cells.length) return -1;
  for (const c of cells) if (!/^:?-+:?$/.test(c)) return -1;
  return cells.length;
}

// Render a detected pipe-table block (grid lines + an optional trailing #+TBLFM:
// recipe) to a static, read-only <table>, REUSING the base widget's CSS so the two
// look identical. The #+TBLFM line is COMPUTED and HIDDEN — never emitted as text.
// Cell content goes through mdInline (emphasis/links/code/emoji; artifact tokens
// render as frozen read-only pills against the active render-context globals). No
// new parse/formula logic: reuses parseTable / parseTblfm / computeTable / extractTblfm.
// When the caller knows the block's line range in the source text (l0/l1, as mdToHtml
// does), it's stamped as data-l0/data-l1 and a hover-revealed "Convert to base" button
// is emitted — the §6 promote front door. Range-less calls render no promote chrome.
function renderStaticTable(block, l0, l1) {
  const tblfm = extractTblfm(block);
  const model = parseTable(stripTblfm(block));
  if (!model) return '';
  const nc = model.aligns.length;
  let rows = model.rows;
  const computed = new Set();          // "r,c" keys of formula-driven cells → Σ-tagged
  if (tblfm) {
    const dims = { nrows: model.rows.length, ncols: nc };
    for (const f of parseTblfm(tblfm, dims)) {
      const t = f.target;
      if (t.kind === 'col')        { for (let r = 1; r < model.rows.length; r++) computed.add(r + ',' + t.col); }
      else if (t.kind === 'row')   { for (let c = 0; c < nc; c++) computed.add(t.row + ',' + c); }
      else if (t.kind === 'field') computed.add(t.row + ',' + t.col);
    }
    rows = computeTable(model, tblfm, collectVars());    // literals + computed values (#ERR on cycle/invalid)
  }
  const aCls = a => a === 'center' ? ' mt-a-center' : a === 'right' ? ' mt-a-right' : '';
  const cCls = key => computed.has(key) ? ' mt-computed' : '';
  const ranged = Number.isInteger(l0) && Number.isInteger(l1);
  let h = `<div class="md-table-static"${ranged ? ` data-l0="${l0}" data-l1="${l1}"` : ''}>`;
  if (ranged) h += '<button class="mt-promote" contenteditable="false" title="Convert to base" aria-label="Convert to base"><i class="fa-solid fa-table-cells"></i> base</button>';
  // A computed #ERR cell renders as plain text, not a live #ERR hashtag (see mtInline).
  const cellMd = (raw) => /^#ERR\b/.test(String(raw || '').trim()) ? escHtml(raw) : mdInline(raw || '');
  // #1694: a computed cell holds full precision; painting rounds it like every other number
  const paint = (key, raw) => computed.has(key) && /^-?[\d.]+(e[-+]?\d+)?$/i.test(String(raw || '').trim()) ? escHtml(formatMathResult(+raw)) : cellMd(raw);
  h += '<div class="mt-scroll"><table class="md-table"><tr class="mt-headrow">';
  for (let c = 0; c < nc; c++)
    h += `<th class="mt-cell mt-headcell${aCls(model.aligns[c])}${cCls('0,' + c)}">${paint('0,' + c, rows[0] && rows[0][c])}</th>`;
  h += '</tr>';
  for (let r = 1; r < rows.length; r++) {
    h += '<tr>';
    for (let c = 0; c < nc; c++)
      h += `<td class="mt-cell${aCls(model.aligns[c])}${cCls(r + ',' + c)}">${paint(r + ',' + c, rows[r] && rows[r][c])}</td>`;
    h += '</tr>';
  }
  return h + '</table></div></div>';
}
