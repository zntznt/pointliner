
// UXP-126: first-run Examples. On a genuinely-fresh boot (no restored autosave, not a snapshot,
// no workspace to reopen) a newcomer would see one empty bullet + three sigils they have no reason
// to trust. Instead, open a read-only-feeling Examples doc of LIVE pills (authored as plain {…}
// source that promotes via promoteLoadedShorthand in adoptDoc, like the solo-rpg demos), plus a
// "Start a blank document" door. It never silently becomes the user's saved doc: `_showingExamples`
// suppresses autosave until they edit (markDirty clears the flag) or hit Start blank. Reachable
// again afterward from the File menu.
const FIRST_RUN_EXAMPLES = `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Poke this document</title></head><body>
<outline text="# Poke this document">
  <outline text="Every point here is ordinary text. Some of them also total a list, hold a range instead of a fake number, or pick something at random."/>
  <outline text="Click this: {2d6}"/>
  <outline text="It rolled. Click it again. New answer, and the document keeps it until you ask again."/>
  <outline text="That capsule is called a pill. You make one by typing braces: put \`{2d6}\` in any point, click away, and it comes alive. Everything below is the same trick wearing different clothes."/>
  <outline text="One more, a different shape: heads or tails is {heads | tails}. Click it until it agrees with you."/>
  <outline text="A long weekend, held to its budget">
    <outline text="The plan{prop budget: 400}. Spent {= sum(cost)}, {= budget - sum(cost)} left." _props="[{&quot;key&quot;: &quot;check&quot;, &quot;val&quot;: &quot;sum(cost) &lt;= budget&quot;}]">
      <outline text="Train there and back {prop cost: 120}"/>
      <outline text="Two nights at the coast {prop cost: 180}"/>
      <outline text="Food, plus one dinner that is not sensible {prop cost: 90}"/>
    </outline>
    <outline text="Push on it. Click the 180 chip, make it 260, save. The totals follow, and the quiet tick on the plan point flips to a flag."/>
    <outline text="That tick is a check. It holds the plan to \`sum(cost) &lt;= budget\` so you stop re-adding the list in your head every time one number moves."/>
    <outline text="Add your own expense. At the end of the Food point, press Enter. On the new line under The plan, type \`Taxi {prop cost: 20}\` and press Escape or tap Done. Spent rises by 20 and the amount left falls by 20."/>
    <outline text="These are ordinary points. Drag them, re-nest them with Tab, or type \`/base\` on the plan to see the same expenses as a table. Same points either way."/>
  </outline>
  <outline text="The album, without a fake deadline">
    <outline text="Eight songs left to mix, maybe fourteen if the old demos count. Do not pick a number; keep the range: {8 to 14}"/>
    <outline text="Each song takes an evening, sometimes four: {2 to 4}"/>
    <outline text="So &quot;when will it be done&quot; honestly comes to {(8 to 14) * (2 to 4)} evenings. Click it a few times. The middle wobbles; the spread does not."/>
    <outline text="That is an estimate. Ranges add and multiply like numbers, so what you do not know gets totaled instead of rounded away."/>
  </outline>
  <outline text="The number you keep retyping">
    <outline text="{rate := 85} is the hourly rate you have punched into a phone calculator all year. Now it has a name."/>
    <outline text="Below its name it just works: a light week is {= rate * 12}, a real month closer to {= rate * 30}."/>
    <outline text="Click the little pencil on the rate pill, make 85 into 100, save. Every figure follows. Raise your rate once, not in nine places."/>
    <outline text="Names work for lists too. The house dinner rotation lives here now:"/>
    <outline text="[[grammar:tg1]]" _grammar="[{&quot;key&quot;: &quot;tg1&quot;, &quot;def&quot;: &quot;weeknight: soup and good bread | eggs on toast | the pasta that always works | whatever the freezer says&quot;, &quot;origin&quot;: &quot;weeknight&quot;, &quot;result&quot;: &quot;eggs on toast&quot;}]"/>
    <outline text="So any point can ask. Tonight: {weeknight}. Tomorrow: {weeknight}. Click either; they answer on their own."/>
  </outline>
  <outline text="For when you are stuck">
    <outline text="A stalled side project keeps a pile of questions, {count: #openq} of them so far. Here is the pile:">
      <outline text="Who is this actually for? #openq"/>
      <outline text="What is the smallest version that could ship? #openq"/>
      <outline text="What am I avoiding because it sounds boring? #openq"/>
      <outline text="What did the last attempt get right? #openq"/>
    </outline>
    <outline text="Do not reread the pile. Ask it: {roll: #openq}"/>
    <outline text="Click until one stings, then go answer that one. It draws live from the points above; add a fifth question carrying the same mark and it joins the pool, and the count above follows."/>
    <outline text="When choosing is the problem, deal instead: {shuffle: write one bad paragraph on purpose | reread the last part that worked | explain it out loud to nobody | delete something you are protecting}"/>
    <outline text="That one is a deck: it will not repeat until it has dealt everything once, which is the fairness you want from advice."/>
    <outline text="And the question under the pile, tonight, yes or no: {oracle: even}"/>
  </outline>
  <outline text="Make it yours">
    <outline text="This tour is ordinary points. Rewrite it, reorder it, or delete the whole thing whenever you like."/>
    <outline text="The \`?\` button, bottom right, is the cheat sheet for everything you just met; the \`@\` menu builds any pill with you; a structure you like can be saved as a template and stamped again later."/>
    <outline text="Points can link to each other, too: type \`[[\` and pick one, and every point shows what links back to it. The search bar takes \`has:backlink\` and \`is:orphan\` when you want to find the loose ends."/>
    <outline text="For a running start, the File menu's &quot;Templates &amp; examples&quot; drops in a live starter: a project tracker, a decision helper, a trip planner, and, from the game table Pointliner was born at, oracles and character sheets that play along."/>
    <outline text="Now start a point about the thing actually on your mind, and put one brace in it."/>
  </outline>
</outline>
</body></opml>`;

// "Start from an example" gallery (#565). The turnkey solo-RPG content lives in guide/solo-rpg/ (eleven
// worked demos), outside the app. These embedded
// starters are the front door: each is a self-contained OPML (plain {…} source that promotes
// to live pills on load, exactly like FIRST_RUN_EXAMPLES) whose first child is a `# heading`
// subtree, so the gallery clones + appends it additively via insertStarterSubtree. Kept
// to a small flagship set to respect the single-file constraint; the rest live in guide/solo-rpg/
// and are linked, not embedded. Each uses ONLY shipped syntax — no new pill, no new delimiter.
const STARTERS = [
  { id: 'project-tracker',
    name: 'Project planner',
    desc: 'Tasks that tally into a progress bar, costs that total against a budget check, and a live watch that flags any date you have let slip.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Repair Café day</title></head><body>
<outline text="# Repair Café day">
  <outline text="Planning a community repair afternoon: volunteers fix what people bring, instead of binning it. The panel up top reads the plan and the budget below it, live. Every {…} is a live pill.">
    <outline text="Open tasks left: {count: is:todo}"/>
    <outline text="Overdue right now: {= count(&quot;is:todo is:overdue&quot;, document)}"/>
    <outline text="Still on time?" _props="[{&quot;key&quot;:&quot;check&quot;,&quot;val&quot;:&quot;count(\\&quot;is:todo is:overdue\\&quot;, document) == 0&quot;}]"/>
    <outline text="Event day: {date due: today+21}"/>
  </outline>
  <outline text="## The plan [/]">
    <outline text="- [x] Confirm the hall booking"/>
    <outline text="- [ ] Recruit six fixers {date due: today+3}"/>
    <outline text="- [ ] Order spare parts and fuses {date due: today+7}"/>
    <outline text="- [ ] Print and post flyers {date due: today+12}"/>
    <outline text="- [ ] Line up the tea rota {date due: today+10}"/>
    <outline text="- [ ] Brief the fixers on safety {date due: today+14}"/>
    <outline text="- [ ] Set up tables the night before {date due: today+18}"/>
    <outline text="- [ ] Send the thank-you notes {date due: today+21}"/>
  </outline>
  <outline text="## Budget">
    <outline text="Spent so far: {= sum(cost)} of {budget := 350}" _props="[{&quot;key&quot;:&quot;check&quot;,&quot;val&quot;:&quot;sum(cost) &lt;= budget&quot;}]">
      <outline text="Hall hire {prop cost: 60} #paid"/>
      <outline text="Public liability insurance {prop cost: 85} #paid"/>
      <outline text="Flyers and posters {prop cost: 30}"/>
      <outline text="Spare parts and fuses {prop cost: 40}"/>
      <outline text="Tea, coffee and biscuits {prop cost: 45}"/>
      <outline text="Volunteer badges {prop cost: 20}"/>
    </outline>
    <outline text="Already paid out: {= sum(&quot;#paid&quot;, cost, document)} of the {budget} budget."/>
  </outline>
  <outline text="## Honest estimates">
    <outline text="Setup time on the day: about {2 to 4} hours."/>
    <outline text="Turnout, on past years: somewhere near {30 to 70} visitors."/>
  </outline>
  <outline text="## How to run it">
    <outline text="Tick a task off and the progress bar on the heading moves. Give a task a due date and the watch up top counts anything you have let slip; the safe badge stays green until a date passes, then flips. Put a cost on a line and the budget total adds it up against your cap; tag the ones you have already paid and the paid total keeps itself."/>
    <outline text="Nothing here is new syntax: the counts and the overdue watch are live searches, the budget is a sum with a check, and the estimates are low-to-high ranges the sheet samples."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'campaign-oracle',
    name: 'Campaign oracle',
    desc: 'Roll on your own document: your NPCs and threads become the tables.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Campaign oracle</title></head><body>
<outline text="# Campaign oracle">
  <outline text="The one thing no other tool does: the random table IS your own campaign. Keep your cast and open threads as ordinary points, then let a pill draw from them. Every {…} is live, click it to re-roll. Add a point to a list and it joins the pool automatically.">
    <outline text="&gt; New here? Type a point, then Tab to nest it under the one above. That is how these lists are built."/>
  </outline>
  <outline text="## Your cast">
    <outline text="Mara the smuggler, owes everyone #npc"/>
    <outline text="Rusty the innkeep, hears everything #npc"/>
    <outline text="Sergeant Voss, a guard on the take #npc"/>
    <outline text="Sister Present, asks too many questions #npc"/>
  </outline>
  <outline text="## Open threads">
    <outline text="The torn letter no one will explain #thread"/>
    <outline text="The caravan that never arrived #thread"/>
    <outline text="A debt the merchant is hiding #thread"/>
  </outline>
  <outline text="## Draw from your world (click any pill)">
    <outline text="Who walks into the scene? {roll: #npc}"/>
    <outline text="A yes/no oracle for the in-between, an even call with shades: {Yes, and 1 | Yes 6 | Yes, but 3 | No, but 3 | No 6 | No, and 1}"/>
  </outline>
  <outline text="## When the campaign spans many documents">
    <outline text="Keep each session or region in its own document, connect the folder, and advance a plot thread drawn from every document at once: {roll folder: #thread}"/>
    <outline text="This one reaches past the current page, so every open thread in the whole campaign is in the pool, not only the three above."/>
  </outline>
  <outline text="## How it works">
    <outline text="A roll pill takes a normal search and picks one random point that matches it. The cast above is tagged with the npc label and the threads with the thread label, so a roll aimed at either draws from that list. Add a fifth NPC above and the next roll can land on it, no setup. Add the word folder to a roll and it draws from every connected document, not only this one, which is how the thread draw reaches your whole campaign."/>
    <outline text="Nothing here is new syntax: a roll is just a search, the folder roll is that same search widened to the folder, and the yes/no oracle is a weighted list. Edit any list by clicking the text next to a pill; delete a line you do not want and keep the rest."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'reading-log',
    name: 'Reading log',
    desc: 'Your shelf as data: a roll to pick the next book, live counts, all-time page and rating totals, and a by-year total you keep with a year tag.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Reading log</title></head><body>
<outline text="# Reading log">
  <outline text="Your shelf, as something that counts itself. Roll for what to read next, keep the finished pile with its pages and ratings, and let this year total itself separately from all-time. Every {…} is a live pill."/>
  <outline text="## Up next">
    <outline text="Can't decide? Let the shelf pick: {roll: #toread}"/>
    <outline text="Waiting on the shelf: {count: #toread}"/>
  </outline>
  <outline text="## The shelf (tag a book to-read and the pick learns it)">
    <outline text="The Dispossessed, Ursula K. Le Guin #toread"/>
    <outline text="Piranesi, Susanna Clarke #toread"/>
    <outline text="The Name of the Rose, Umberto Eco #toread"/>
    <outline text="The Fifth Season, N. K. Jemisin #toread"/>
    <outline text="Babel, R. F. Kuang #toread"/>
  </outline>
  <outline text="## This year">
    <outline text="Finished this year: {count: #2026} books, {= sum(&quot;#2026&quot;, pages, document)} pages."/>
    <outline text="On track: {= count(&quot;#2026&quot;, document)} of my 30-book goal."/>
  </outline>
  <outline text="## Finished">
    <outline text="Read all-time: {= sum(pages)} pages, rated {= avg(rating)} on average.">
      <outline text="- [x] The Left Hand of Darkness {prop pages: 304} {prop rating: 5} #2026"/>
      <outline text="- [x] Klara and the Sun {prop pages: 320} {prop rating: 4} #2026"/>
      <outline text="- [x] The Fifth Head of Cerberus {prop pages: 250} {prop rating: 4} #2026"/>
      <outline text="- [x] Annihilation {prop pages: 195} {prop rating: 3} #2025"/>
      <outline text="- [x] The Hobbit {prop pages: 310} {prop rating: 4} #2025"/>
    </outline>
  </outline>
  <outline text="## How to run it">
    <outline text="Add a book you want to read and tag it to-read; the pick above can land on it. When you finish one, move it under Finished, give it a page count and a rating, and tag it with the year. The all-time totals add every finished book, while the this-year lines only total the books you tag with the year, so each year adds up separately as you tag it (tag next year&apos;s reads with the new year and add a line for it)."/>
    <outline text="Nothing here is new syntax: the pick is a roll on a tag, the counts are live searches, and the totals are sums and an average pointed at a property."/>
  </outline>
</outline>
</body></opml>`,
  },
  // The prose/research seat. Surfaces the two prose LEAD
  // features (#1196): {roll: #tag} pointed at your own open
  // questions (a thinking prompt, not an RPG oracle) and WRITTEN footnotes carrying a source (the
  // "citation"). The instructional lines say "tag" without a literal #, or the count/roll would pick
  // up the how-to text as data (reading-log's idiom). Only shipped syntax: {roll:}, {count:}, [^key].
  { id: 'research-notes',
    name: 'Research notes',
    desc: 'Draw a live question from your own open ones, and keep every claim beside its source with a footnote.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Research notes</title></head><body>
<outline text="# Research notes">
  <outline text="Your reading and your open questions in one live document. Draw a question when you are stuck, keep every claim next to its source, and let the notes count themselves. Every {…} is a live pill."/>
  <outline text="## Stuck? Ask your own document">
    <outline text="Draw an open question to sit with: {roll: #openq}"/>
    <outline text="Still open: {count: #openq}"/>
  </outline>
  <outline text="## Open questions (tag a question and the draw learns it)">
    <outline text="Did print culture cause the shift in guild records, or only record it? #openq"/>
    <outline text="Whose voices does the 1911 reform leave out? #openq"/>
    <outline text="Is the archive a place here, or an argument? #openq"/>
    <outline text="What changes if the 1911 dating is wrong? #openq"/>
  </outline>
  <outline text="## Claims and their sources (the check goes green when every claim is cited)" _props="[{&quot;key&quot;:&quot;check&quot;,&quot;val&quot;:&quot;count(\\&quot;#claim -has:footnote\\&quot;) == 0&quot;}]">
    <outline text="Guild records were centralized under the Crown in 1911. [^ives19] #claim" _footnotes="[{&quot;key&quot;:&quot;ives19&quot;,&quot;text&quot;:&quot;Ives, Administrative Reform in the Late Empire (2019), p. 42.&quot;}]"/>
    <outline text="The reorganization follows the print boom, it does not precede it. [^chen21] #claim" _footnotes="[{&quot;key&quot;:&quot;chen21&quot;,&quot;text&quot;:&quot;Chen, The Print Boom Reconsidered (2021), ch. 3.&quot;}]"/>
    <outline text="Sources on file: {count: #source}"/>
  </outline>
  <outline text="## Sources (tag a reference and the count keeps up)">
    <outline text="Ives, Administrative Reform in the Late Empire (2019) #source"/>
    <outline text="Chen, The Print Boom Reconsidered (2021) #source"/>
  </outline>
  <outline text="## How to run it">
    <outline text="Add a question and tag it the way the others are tagged: the draw above can land on it. Write a claim, then add a footnote from the @ menu (choose Footnote) to keep its source attached to the sentence, not in a separate file. Tag each reference the same way and the count keeps itself."/>
    <outline text="Citing the same source twice? You do not need to retype it. Type @ and choose Cite footnote to reuse one you already wrote, or open the File menu, choose Footnotes, and copy a footnote's link to paste wherever you cite it again."/>
    <outline text="Nothing here is new syntax: the draw is a roll on a tag, the counts are searches, and a footnote is the @ menu's Footnote."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'life-dashboard',
    name: 'My week',
    desc: 'A page you reopen every morning: the today list mirrored up top, live task counts, a habit nudge, and dated errands.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>My week</title></head><body>
<outline text="# My week">
  <outline text="The page you reopen every morning. Today's list is mirrored right at the top, so it is the first thing you see; the counts and the rest of the week sit below it. Every {…} is a live pill.">
    <outline text="Today at a glance:"/>
    <outline text="[[#today|]]"/>
    <outline text="Open right now: {count: is:todo} to do, {count: due:today} due today."/>
  </outline>
  <outline text="## Today" _id="today">
    <outline text="- [ ] Call the landlord about the leak {date due: today}"/>
    <outline text="- [ ] Pick up the prescription {date due: today}"/>
    <outline text="- [ ] Send the Q3 invoice {date due: today}"/>
    <outline text="- [x] Move the laundry over"/>
  </outline>
  <outline text="## Habits (tag one as a habit and the nudge learns it)">
    <outline text="One small win, picked for me: {roll: #habit}"/>
    <outline text="Stretch for five minutes #habit"/>
    <outline text="Read ten pages #habit"/>
    <outline text="Walk after lunch #habit"/>
    <outline text="No screens for the first hour #habit"/>
  </outline>
  <outline text="## This week [%]">
    <outline text="- [ ] Book the dentist {date due: today+2}"/>
    <outline text="- [ ] Draft the team update {date due: today+5}"/>
    <outline text="- [ ] Return the library books {date due: today+1}"/>
    <outline text="- [x] Pay the credit card"/>
    <outline text="- [ ] Plan the weekend trip {date due: today+4}"/>
  </outline>
  <outline text="## Errands (no date, just when you get to them)">
    <outline text="- [ ] Replace the kitchen bulb"/>
    <outline text="- [ ] Drop off the charity bag"/>
    <outline text="- [ ] Back up the laptop"/>
    <outline text="- [ ] Cancel the unused subscription"/>
  </outline>
  <outline text="## How to run it">
    <outline text="Keep everything for today under the Today heading; the mirror at the top shows it live, so ticking a task off there updates both places at once. The counts are ordinary searches, so they see the whole page including anything you add. The agenda button on the toolbar lays every dated errand on a timeline."/>
    <outline text="Nothing here is new syntax: the top block is a live embed of the Today section, the counts are live searches, and the nudge is a roll on a tag."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'character-sheet',
    name: 'Living character sheet',
    desc: 'Stats are variables, hit points and defense derive themselves, and two live checks flag an overloaded pack and a downed character.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Living character sheet</title></head><body>
<outline text="# Living character sheet">
  <outline text="A character whose numbers compute themselves. Stats are variables, the derived rows read them, the pack totals its own contents, and two checks flag trouble: an overloaded pack and a character at zero hit points. Every {…} is a live pill."/>
  <outline text="## Doran Ashfell, mountain warden">
    <outline text="A weathered warden of the high passes. Change a number below and watch every row that depends on it move."/>
    <outline text="## Core stats (edit these)">
      <outline text="Level: {level := 4}"/>
      <outline text="Might: {might := 3}"/>
      <outline text="Grace: {grace := 2}"/>
      <outline text="Wits: {wits := 2}"/>
    </outline>
    <outline text="## Derived numbers (these compute themselves)">
      <outline text="Max hit points, eight per level plus might: {= level * 8 + might}"/>
      <outline text="Defense, ten plus grace: {= 10 + grace}"/>
      <outline text="Proficiency, half your level rounded up: {= ceil(level / 2)}"/>
    </outline>
    <outline text="## Health">
      <outline text="Current hit points: {hp := 35}"/>
      <outline text="Still standing? {hp} of {= level * 8 + might} (the chip turns red at zero)" _props="[{&quot;key&quot;:&quot;check&quot;,&quot;val&quot;:&quot;hp &gt; 0&quot;}]"/>
      <outline text="Take a wound: edit the Current hit points value above down to 0, and the Still standing chip flips red."/>
    </outline>
    <outline text="## Rolls that read the sheet">
      <outline text="Axe attack (2d6 plus might): {2d6+might}"/>
      <outline text="Climb a rockface (2d6 plus grace): {2d6+grace}"/>
      <outline text="Read the land (2d6 plus wits): {2d6+wits}"/>
    </outline>
    <outline text="## Pack (the total adds itself; carry your might times five or under)">
      <outline text="Carried load: {= sum(weight)} of {= might * 5} (the chip stays green while you are at or under the limit)" _props="[{&quot;key&quot;:&quot;check&quot;,&quot;val&quot;:&quot;sum(weight) &lt;= might * 5&quot;}]">
        <outline text="Bearded axe {prop weight: 4}"/>
        <outline text="Climbing rope and irons {prop weight: 2}"/>
        <outline text="Waterskin {prop weight: 1}"/>
        <outline text="Furs and bedroll {prop weight: 3}"/>
        <outline text="Rations, four days {prop weight: 2}"/>
        <outline text="Signal horn {prop weight: 1}"/>
      </outline>
      <outline text="To see the check flip, add another item to the pack list above (a new line beside the others, like Iron cook pot at weight 3). The load crosses your limit and the chip turns red."/>
    </outline>
  </outline>
  <outline text="## How to run it">
    <outline text="Change a stat and the sheet moves: raise Might and both your max hit points and your carry limit go up at once. The pack total adds its own contents and the check flips red when you are over your limit. Take a wound by lowering the hit points, and the Still standing check flips red at zero."/>
    <outline text="Nothing here is new syntax: stats are variables, the derived rows are math that reads them, the pack total adds up the weights, and each rule is a check on a point."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'decision-helper',
    name: 'Decision helper',
    desc: 'Weigh a real call: tally your pros against your cons, cost it with honest uncertainty, and mirror your verdict up top.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Car decision</title></head><body>
<outline text="# Car decision: replace the 2011 Civic, or not">
  <outline text="A page for a real decision. Tally the pros against the cons, cost each option with a range instead of a fake-precise number, and keep your current verdict mirrored at the top so it is the first thing you see. Every {…} is a live pill."/>
  <outline text="## The call">
    <outline text="Out-the-door budget: {budget := 21000}."/>
    <outline text="Where I am leaning right now:"/>
    <outline text="[[#theverdict|]]"/>
  </outline>
  <outline text="## Option A: 2018 Subaru Outback">
    <outline text="Pros minus cons: {= count(pro) - count(con)} (positive leans buy)">
      <outline text="AWD handles the winter pass without chains {prop pro: 1}"/>
      <outline text="Cargo bay swallows the dog crate and camping bins {prop pro: 1}"/>
      <outline text="One owner, clean history {prop pro: 1}"/>
      <outline text="Thirstier than the Civic {prop con: 1}"/>
      <outline text="19,500 sits at the top of what I want to spend {prop con: 1}"/>
    </outline>
    <outline text="3-year cost estimate: {acost := (18900 to 19500) + (1800 to 5200) + (3900 to 4500) + (5400 to 6600)}"/>
    <outline text="Likely {= percentile(acost, 50)}, my 90 percent safe number {= percentile(acost, 90)}."/>
    <outline text="Odds the 3-year total tops 33k: {= chanceover(acost, 33000)}"/>
  </outline>
  <outline text="## The money, honestly">
    <outline text="The Outback tallies best and its 90 percent safe cost is what I would budget for. Leaning Outback, pending the mechanic inspection." _id="theverdict"/>
  </outline>
  <outline text="## How to run it">
    <outline text="Tag a line as a pro or a con and each option's tally updates itself. Under an option, add a cost line with a range like eighteen hundred to five thousand; the likely total, the safe number, and the odds of overrun recompute. Write your verdict once at the bottom and it mirrors to the top."/>
    <outline text="Nothing here is new syntax: the tally counts your pros and cons, the ranges sample themselves, the safe number is the ninetieth percentile of the totals you typed, and the verdict up top is a live embed of the line below."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'series-bible',
    name: 'Series bible',
    desc: 'A living reference for a novel: rich character pages, roll the cast for a spark, and mirror a character into a scene.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Series bible</title></head><body>
<outline text="# Series bible: The Salt Ledger cycle">
  <outline text="A living reference. One page per character, one per place, one per open thread. Keep the pages honest and the draft can lean on them. Every {…} is a live pill."/>
  <outline text="## Cast">
    <outline text="Sereth Vale, cartographer, once a salt-smuggler out of Greywharbor #character" _id="sereth">
      <outline text="trait: reads a coastline the way other people read a face"/>
      <outline text="debt: her name sits in the Salt Ledger; the Guild owns a cargo she sank"/>
      <outline text="wants: the Ledger burned before anyone reads page nine"/>
    </outline>
    <outline text="Marn Oakhollow, hearth-keeper at the Drowned Lamp #character">
      <outline text="debt: deserted the Fen Watch; his discharge papers are a forgery"/>
    </outline>
    <outline text="Lady Ysolde Crane, spymistress who holds favors like coin #character">
      <outline text="debt: owes Sereth one true favor from the winter of the wreck"/>
    </outline>
    <outline text="Bramwell Tind, temple courier bonded to a truth-bell #character">
      <outline text="trait: the bell rings when he lies, so he has stopped lying"/>
    </outline>
  </outline>
  <outline text="## Open threads">
    <outline text="The Salt Ledger, the guild debt-book has gone missing #thread"/>
    <outline text="The Silent Bell, the temple bells stopped at midwinter, all but one #thread"/>
    <outline text="Open threads right now: {count: #thread}"/>
  </outline>
  <outline text="## When I am stuck">
    <outline text="Pull a face from the cast: {roll: #character}"/>
    <outline text="Draw a thread to tug: {shuffle: The Salt Ledger changes hands | The Silent Bell rings twice | Ysolde calls in her favor | Marn's papers are questioned | Bram is asked to lie}"/>
  </outline>
  <outline text="## Scene planner">
    <outline text="Scene 12, the Ledger changes hands, dockside at low tide">
      <outline text="who is here:"/>
      <outline text="[[#sereth|]]"/>
      <outline text="beat: Sereth is offered page nine and cannot tell if the seller has read it"/>
    </outline>
  </outline>
  <outline text="## How to run it">
    <outline text="Give each character their own page: tag the bullet as a character and hang their traits, debts, and wants underneath as you learn them. The stuck-day roll picks a whole page at random, so a new face joins the moment you add it. To pin a character into a scene, drop an empty-label link to their page; the scene card shows their current traits and updates itself when you edit the page."/>
    <outline text="Nothing here is new syntax: the picker is a roll on a tag, the scene block is a live embed, and the thread number is a count."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'meal-planner',
    name: 'Weekly meal planner',
    desc: 'A real week of dinners that count themselves down, a use-it-first list, and a grocery total against your budget.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Weekly meal planner</title></head><body>
<outline text="# Weekly meal planner">
  <outline text="Week of the 3rd. Two of us plus the kid. The counts at the top read the week below them and tick down as you fill nights in. Every {…} is a live pill.">
    <outline text="Cooking budget this week: {budget := 120}"/>
    <outline text="Nights still needing a plan: {count: #open}"/>
    <outline text="Nights left to cook: {count: #dinner -is:done}"/>
    <outline text="Ingredients to use before they turn: {count: #usefirst}"/>
    <outline text="Grocery spend so far this week: {= sum(&quot;#thisweek&quot;, cost, document)} of {budget}" _props="[{&quot;key&quot;:&quot;check&quot;,&quot;val&quot;:&quot;sum(\\&quot;#thisweek\\&quot;, cost, document) &lt;= budget&quot;}]"/>
  </outline>
  <outline text="## Use it first">
    <outline text="Half a bag of baby spinach, going limp #usefirst"/>
    <outline text="One head of broccoli, a few days left #usefirst"/>
    <outline text="Cremini mushrooms, opened Tuesday #usefirst"/>
  </outline>
  <outline text="## The week">
    <outline text="- [x] Mon: Sheet-pan chicken thighs with the broccoli #dinner"/>
    <outline text="- [x] Tue: Chicken tacos from Monday leftovers, uses the cilantro #dinner"/>
    <outline text="- [ ] Wed: Pantry garlic pasta, someone is home late so keep it fast #dinner"/>
    <outline text="- [ ] Thu: Salmon from the freezer with rice and the spinach #dinner"/>
    <outline text="- [ ] Fri: No plan yet, kid has practice so we eat late #dinner #open"/>
    <outline text="- [ ] Sat: No plan yet #dinner #open"/>
    <outline text="- [ ] Sun: Big-batch turkey chili, covers Monday lunch too #dinner"/>
  </outline>
  <outline text="## Stuck? Pull one">
    <outline text="When a night is blank, roll one of our own go-to dinners: {roll: #idea}"/>
  </outline>
  <outline text="## Our go-to dinners">
    <outline text="Stir-fry with whatever veg is left plus rice #idea"/>
    <outline text="Breakfast for dinner: eggs, toast, fruit #idea"/>
    <outline text="Black bean quesadillas #idea"/>
    <outline text="Pesto pasta with peas #idea"/>
    <outline text="Grilled cheese and tomato soup #idea"/>
  </outline>
  <outline text="## Grocery list">
    <outline text="Chicken thighs, family pack #thisweek {prop cost: 9}"/>
    <outline text="Ground turkey, two pounds #thisweek {prop cost: 8}"/>
    <outline text="Salmon fillets, on sale #thisweek {prop cost: 12}"/>
    <outline text="Rice, five-pound bag #thisweek {prop cost: 6}"/>
    <outline text="Tortillas #thisweek {prop cost: 4}"/>
    <outline text="Eggs, dozen #thisweek {prop cost: 4}"/>
    <outline text="Cheese block #thisweek {prop cost: 6}"/>
  </outline>
  <outline text="## How to run it">
    <outline text="Slot a meal on each night and tag it as a dinner. Leave a night open by tagging it open, and the count at the top ticks down as you fill them in."/>
    <outline text="Nothing here is new syntax: the picker is a roll on a tag, the counts are filtered tallies, and the totals add themselves up."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'home-inventory',
    name: 'Home inventory',
    desc: 'What you own by room, totaled against your coverage cap with live per-room and per-category values.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Home inventory</title></head><body>
<outline text="# Home inventory">
  <outline text="What you own, valued for insurance. Each thing is a point that totals against your coverage, watches a jewelry sub-limit, and breaks down by room and category. Click a pill to run it."/>
  <outline text="## Your belongings (each line is a point, so it totals and searches)">
    <outline text="Total on record: {= sum(value)} of {cap := 25000} covered [^cap]" _props="[{&quot;key&quot;:&quot;check&quot;,&quot;val&quot;:&quot;sum(value) &lt;= cap&quot;}]" _footnotes="[{&quot;key&quot;:&quot;cap&quot;,&quot;text&quot;:&quot;Contents coverage on my renters policy. Raise it here if I add a big-ticket item.&quot;}]">
      <outline text="Television #livingroom #electronics {prop value: 900}"/>
      <outline text="Sound system #livingroom #electronics {prop value: 600}"/>
      <outline text="Sofa #livingroom #furniture {prop value: 1200}"/>
      <outline text="Wedding ring #bedroom #jewelry {prop value: 4200}"/>
      <outline text="Watch #bedroom #jewelry {prop value: 2600}"/>
      <outline text="Necklace #bedroom #jewelry {prop value: 1500}"/>
      <outline text="Bed frame #bedroom #furniture {prop value: 800}"/>
      <outline text="Laptop #office #electronics {prop value: 1400}"/>
      <outline text="Monitor #office #electronics {prop value: 500}"/>
      <outline text="Desk #office #furniture {prop value: 350}"/>
      <outline text="Espresso machine #kitchen #kitchengear {prop value: 650}"/>
      <outline text="Stand mixer #kitchen #kitchengear {prop value: 400}"/>
      <outline text="Refrigerator #kitchen #kitchengear {prop value: 1100}"/>
      <outline text="Power drill set #garage #tools {prop value: 300}"/>
      <outline text="Lawn mower #garage #tools {prop value: 550}"/>
      <outline text="Mountain bike #garage #outdoors {prop value: 1200}"/>
      <outline text="Camping gear #garage #outdoors {prop value: 800}"/>
    </outline>
  </outline>
  <outline text="## Sub-limits and categories">
    <outline text="Jewelry on record: {= sum(&quot;#jewelry&quot;, value, document)}, across {count: #jewelry} pieces [^sublimit]" _props="[{&quot;key&quot;:&quot;check&quot;,&quot;val&quot;:&quot;sum(\\&quot;#jewelry\\&quot;, value, document) &lt;= 1500&quot;}]" _footnotes="[{&quot;key&quot;:&quot;sublimit&quot;,&quot;text&quot;:&quot;Most policies cap jewelry and watches at a low sub-limit unless scheduled. This flags when I am over it.&quot;}]"/>
    <outline text="Electronics on record: {= sum(&quot;#electronics&quot;, value, document)}"/>
    <outline text="Tools on record: {= sum(&quot;#tools&quot;, value, document)}"/>
  </outline>
  <outline text="## By room">
    <outline text="Living room: {= sum(&quot;#livingroom&quot;, value, document)}"/>
    <outline text="Bedroom: {= sum(&quot;#bedroom&quot;, value, document)}"/>
    <outline text="Office: {= sum(&quot;#office&quot;, value, document)}"/>
    <outline text="Kitchen: {= sum(&quot;#kitchen&quot;, value, document)}"/>
    <outline text="Garage: {= sum(&quot;#garage&quot;, value, document)}"/>
  </outline>
  <outline text="## How to run it">
    <outline text="Add an item to the full record, tag it with its room and its category, and give it a value; the grand total, the category sub-limits, and the room breakdown all pick it up. The coverage check flips red if your total passes the cap, and the jewelry line has its own sub-limit check, since most policies cap jewelry low unless you schedule it separately. That one ships red on purpose, to show what an over-limit looks like."/>
    <outline text="Nothing here is new syntax: the total is a sum with a check, and the sub-limits and room breakdowns are the same sum pointed at a tag."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'household-budget',
    name: 'Household budget',
    desc: 'A month of spending tagged by category, with live per-category totals and a monthly cap check.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Household budget</title></head><body>
<outline text="# Household budget">
  <outline text="This month at a glance, then the spending below it, tagged by month and category. The totals point at a tag instead of a child list, so they see every expense wherever it sits. Every {…} is a live pill.">
    <outline text="Monthly cap: {cap := 800}"/>
    <outline text="Spent this month: {= sum(&quot;#august&quot;, cost, document)} of {cap}"/>
    <outline text="Left to spend: {= cap - sum(&quot;#august&quot;, cost, document)}"/>
    <outline text="Still within the cap?" _props="[{&quot;key&quot;:&quot;check&quot;,&quot;val&quot;:&quot;sum(\\&quot;#august\\&quot;, cost, document) &lt;= cap&quot;}]"/>
    <outline text="Where it is going this month:">
      <outline text="Groceries: {= sum(&quot;#groceries&quot;, cost, document)}"/>
      <outline text="Utilities: {= sum(&quot;#utilities&quot;, cost, document)}"/>
      <outline text="Kids: {= sum(&quot;#kids&quot;, cost, document)}"/>
      <outline text="Health and transport: {= sum(&quot;#health&quot;, cost, document) + sum(&quot;#transport&quot;, cost, document)}"/>
    </outline>
  </outline>
  <outline text="## Groceries">
    <outline text="Aldi weekly shop #august #groceries {prop cost: 92.4}"/>
    <outline text="Costco run, bulk diapers and paper towels #august #groceries {prop cost: 118.75}"/>
    <outline text="Saturday farmers market produce #august #groceries {prop cost: 34.2}"/>
    <outline text="Midweek milk and bread top-up #august #groceries {prop cost: 21.6}"/>
  </outline>
  <outline text="## Utilities">
    <outline text="Electric bill #august #utilities {prop cost: 96}"/>
    <outline text="Water and sewer #august #utilities {prop cost: 48.3}"/>
    <outline text="Home internet #august #utilities {prop cost: 65}"/>
  </outline>
  <outline text="## Kids">
    <outline text="School supplies, backpack and notebooks #august #kids {prop cost: 54.99}"/>
    <outline text="Fall soccer registration #august #kids {prop cost: 75}"/>
    <outline text="Pediatric dentist copay #august #kids {prop cost: 40}"/>
  </outline>
  <outline text="## Health and transport">
    <outline text="Pharmacy, allergy refill #august #health {prop cost: 27.5}"/>
    <outline text="Gas fill-up for the commute #august #transport {prop cost: 44.8}"/>
  </outline>
  <outline text="## How to run it">
    <outline text="Add an expense under its category, write its amount as a cost, then tag it with the month it belongs to and the category it falls under. The month total and the category total both pick it up on their own."/>
    <outline text="Nothing here is new syntax: the totals are ordinary sums pointed at a tag instead of at a child list, the cap is a plain variable, and the red flag is a check comparing the two."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'freelance-costing',
    name: 'Freelance costing',
    desc: 'Cost a job by the hour against your quote, flag the moment it goes over, and price the next one from an honest estimate.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Client work</title></head><body>
<outline text="# Client work: Meridian Roasters">
  <outline text="Cafe rebrand: logo, guidelines, a 3-page site, one coffee-bag label. Kickoff early June, deadline mid August. Every {…} is a live pill."/>
  <outline text="## The deal">
    <outline text="My rate this job: {rate := 65} an hour [^rate]" _footnotes="[{&quot;key&quot;:&quot;rate&quot;,&quot;text&quot;:&quot;From my 2026 rate card, revised January. Branding tier, half-day minimum.&quot;}]"/>
    <outline text="What I quoted: {quote := 2600}, which buys about {= quote / rate} hours."/>
  </outline>
  <outline text="## Hours logged so far">
    <outline text="Logged: {= sum(&quot;#task&quot;, hours, document)} hrs, billed at {= sum(&quot;#task&quot;, hours, document) * rate}"/>
    <outline text="Am I still inside the quote?" _props="[{&quot;key&quot;:&quot;check&quot;,&quot;val&quot;:&quot;sum(\\&quot;#task\\&quot;, hours, document) * rate &lt;= quote&quot;}]"/>
    <outline text="Headroom left: {= quote - (sum(&quot;#task&quot;, hours, document) * rate)} of the quote."/>
    <outline text="Logo concepts, 3 routes #task {prop hours: 9}"/>
    <outline text="Brand guidelines PDF, 8 pages #task {prop hours: 6}"/>
    <outline text="Web mockups: home, menu, about #task {prop hours: 7}"/>
    <outline text="Coffee-bag label, front and back #task {prop hours: 4}"/>
    <outline text="Revisions, round one #task {prop hours: 3}"/>
  </outline>
  <outline text="## Next quote: Ridgeline Tea, rough">
    <outline text="Total hours if I take it: {estq := (8 to 14) + (4 to 7) + (5 to 9) + (2 to 5)}"/>
    <outline text="My 90 percent safe number: {= round(percentile(estq, 90))} hrs; odds it runs past 25 hrs: {= round(chanceover(estq, 25))}%"/>
    <outline text="So I would quote near {= round(percentile(estq, 90) * rate)}, not the midpoint. The tail is where I lose money."/>
    <outline text="Logo concepts, 3 routes: about {8 to 14} hrs"/>
    <outline text="Brand mini-guide, 4 pages: about {4 to 7} hrs"/>
    <outline text="Two web mockups: about {5 to 9} hrs"/>
    <outline text="Packaging, one tea box: about {2 to 5} hrs"/>
  </outline>
  <outline text="## Across all your jobs">
    <outline text="Keep each job in its own document and the same total can span every one of them at once:"/>
    <outline text="Hours logged across every job: {= sum(&quot;#task&quot;, hours, folder)}"/>
    <outline text="Right now that is just this job. Connect a folder from the File menu and keep each client in its own document; the folder total then reaches them all, so you can see where your week is going across every client instead of one job at a time. Without a folder it quietly totals this document alone."/>
  </outline>
  <outline text="## How to run it">
    <outline text="Add a task under Hours logged and give it the hours you worked; the total and the billed figure add themselves up. The rate lives in one place at the top; change it once and every money line follows. The health badge sits green while you have headroom and flips red the hour the job goes over the quote. For the next job, list the tasks with an hours range each; the 90 percent safe number and the odds of overrun read straight off the total. To see every client at once, keep each job in its own document in a connected folder: the across-all-jobs total widens the same sum to the whole folder."/>
    <outline text="Nothing here is new syntax: the rate is a variable, the totals are a sum times that variable, the flag is a check, and the range is a low-to-high estimate the sheet samples."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'game-workbench',
    name: 'Game design workbench',
    desc: 'Prototype a card game: dice pools you can peek the true odds on, a draw deck, a name forge, and a card set that tallies itself.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Emberwake Workbench</title></head><body>
<outline text="# Emberwake Workbench">
  <outline text="A two-summoner duel in progress. Bind creatures, spend their Focus rolling d10s. A die of 7 or higher is a success; land at least the spell Cost in successes and it resolves. Every {…} is a live pill."/>
  <outline text="## Resolution bench">
    <outline text="Cast test, a Focus-5 pool: {5d10&gt;=7}"/>
    <outline text="Right-click that pool and choose Show distribution to see how often five dice clear a 3-cost before you lock the number in."/>
    <outline text="Big summon, a Focus-7 pool: {7d10&gt;=7}"/>
    <outline text="Ember burst damage, explodes on a 6: {2d6!}"/>
    <outline text="A clash: both summoners empty a Focus-5 pool at once, and the lead in successes decides it: {clash := 5d10&gt;=7 vs 5d10&gt;=7}"/>
    <outline text="Wounds carried to the loser, the margin never below zero: {= max(clash, 0)}"/>
    <outline text="Click the clash to roll both pools together and freeze them; the number it leaves is the winner's lead, so anywhere you name it in a calculation, the wounds or the check scale with how decisively the duel went."/>
  </outline>
  <outline text="## Opening hand">
    <outline text="Deal a 5-card test hand: {shuffle 5: Cinderfang Wyrm | Hollow Warden | Frostbound Revenant | Ashborn Sprite | Radiant Seraph | Gloamroot Toad | Stormcrash Djinn | Pale Widow}"/>
  </outline>
  <outline text="## Card name forge">
    <outline text="{rule element: ember | frost | gloam | storm | radiant}"/>
    <outline text="{rule beast: Wyrm | Warden | Revenant | Sprite | Seraph}"/>
    <outline text="New card seed: {{Cinder|Ash|Bram|Pale|Storm}{fang|root|wing|crash|born}} the {element} {beast}"/>
  </outline>
  <outline text="## Prototype card set" _id="prototypecards">
    <outline text="Pull a random card to test its pool: {roll: #card}"/>
    <outline text="Cards in the set: {count: #card}"/>
    <outline text="Average Focus across the set: {= avg(&quot;#card&quot;, focus, document)}"/>
    <outline text="Cards costing 4 or more: {= count(&quot;#card cost:&gt;=4&quot;, document)}"/>
    <outline text="Cinderfang Wyrm #card {prop cost: 4} {prop focus: 5}"/>
    <outline text="Hollow Warden #card {prop cost: 2} {prop focus: 3}"/>
    <outline text="Frostbound Revenant #card {prop cost: 3} {prop focus: 4}"/>
    <outline text="Ashborn Sprite #card {prop cost: 1} {prop focus: 2}"/>
    <outline text="Radiant Seraph #card {prop cost: 5} {prop focus: 6}"/>
    <outline text="Gloamroot Toad #card {prop cost: 2} {prop focus: 2}"/>
  </outline>
  <outline text="## Session log">
    <outline text="Today's card set, mirrored live so it updates as I tune costs:"/>
    <outline text="[[#prototypecards|]]"/>
  </outline>
  <outline text="## How to run it">
    <outline text="Add a card in the prototype set, tag it as a card, and give it a cost and a focus: the count, the average, and the random test-draw all pick it up. To feel a spell's true odds, right-click a dice pool and choose Show distribution to see the odds over a thousand trials."/>
    <outline text="Sharing a build to playtest? Open the File menu, choose Random seed, and pick a number. Every copy of this file opened on that seed rolls the same, so two playtesters draw the same opening hand and see the same duel, and you can compare notes on the exact same game. Leave the seed off for fresh randomness each time."/>
    <outline text="Nothing here is new syntax: the hand is a deck you draw without repeats, the spotlight is a roll on your card tag, the name forge is a two-rule grammar, and the numbers add themselves up."/>
  </outline>
</outline>
</body></opml>`,
  },
  { id: 'flashcards',
    name: 'Study and flashcards',
    desc: 'Draw flashcards without repeats, roll a topic to review at random, and watch your syllabus count how many topics you have mastered.',
    opml: `<?xml version="1.0" encoding="UTF-8"?>
<opml version="2.0"><head><title>Study and flashcards</title></head><body>
<outline text="# Study and flashcards">
  <outline text="A study page that keeps score. Draw cards without repeats, let it pick a topic to review, and mark a topic done when it sticks: the mastery line up top counts how far you have got. Every {…} is a live pill."/>
  <outline text="## Mastery so far">
    <outline text="Mastered: {count: #topic is:done} of {count: #topic} topics."/>
    <outline text="Still to master: {count: #topic -is:done}."/>
  </outline>
  <outline text="## Review next">
    <outline text="Not sure where to start? Study this now: {roll: #topic}"/>
  </outline>
  <outline text="## Flashcards (draw one, it will not repeat until the deck is used up)">
    <outline text="Next card: {shuffle: How many chambers does the heart have? (four) | Which valve sits between the left atrium and ventricle? (the mitral valve) | What vessel carries blood from the heart to the lungs? (the pulmonary artery) | Where does the SA node sit? (the right atrium) | What are the layers of a vessel wall? (intima, media, adventitia) | Which side of the heart pumps to the body? (the left) | What does the coronary artery supply? (the heart muscle itself) | In the fetus, what bypasses the lungs? (the ductus arteriosus)}"/>
  </outline>
  <outline text="## Syllabus [/] (tag a line as a topic and check it off when it sticks)">
    <outline text="- [x] Heart chambers #topic"/>
    <outline text="- [x] Heart valves #topic"/>
    <outline text="- [x] Great vessels #topic"/>
    <outline text="- [ ] Coronary arteries #topic"/>
    <outline text="- [ ] Conduction system #topic"/>
    <outline text="- [ ] Circulation, systemic and pulmonary #topic"/>
    <outline text="- [ ] Vessel wall layers #topic"/>
    <outline text="- [ ] Fetal circulation #topic"/>
  </outline>
  <outline text="## How to run it">
    <outline text="Write a card as a question with its answer in brackets, and the deck deals them one at a time without repeating. Tag each syllabus line as a topic; the review pick lands on one at random, and checking a topic off moves the mastery count. Add your own subject by replacing the cards and the syllabus with yours."/>
    <outline text="Nothing here is new syntax: the deck is a shuffle that draws without repeats, the review pick is a roll on a tag, and the mastery numbers are live searches over your checked and unchecked topics."/>
  </outline>
</outline>
</body></opml>`,
  },
];
