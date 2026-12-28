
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
