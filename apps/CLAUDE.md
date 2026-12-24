# apps/

## web

- React 19 SPA on Vite with TanStack Router (code-based routes: one file per screen in
  `src/routes/`, put together in `src/router.tsx`) and TanStack Query.
- Styling: Grid only. Use `@tinbox/ui` components first; lay out with Tailwind classes, which only
  know Grid values (`bg-surface`, `border-line`, `text-text-secondary`, `text-body`, `rounded-panel`,
  `p-4` = 16 px). Light/dark is automatic through CSS variables; never branch on the theme in code.
- Addresses: `/sign-in`, `/forgot-password`, `/reset-password`, `/invite/$token` (open to
  anyone), `/` (leads to the organisation looked at last), `/o/$org` (its stations) and
  `/o/$org/s/$station/<screen>`. `$org` and `$station` are slugs. A station's screens are listed
  in `src/app/pages.ts`; the sidebar offers a screen only once it is there, and only to who holds
  one of the permissions it `needs`, under its group's word and with its own `icon` (an `Icon` of
  Grid). Add a screen: a route under `stationRoute`, a line in `pages.ts`.
  The one screen outside the frame is the wall (`WALL_PAGE` of `pages.ts`, not in the list):
  `OrgFrame` leaves the sidebar and the top bar out for that address.
  On a phone the sidebar is folded to the brand and a "Menu" button (`Frame` of Grid, which
  `OrgFrame` tells the path that is open): a screen starts at the top of the phone however many
  screens the menu lists.
- Language. Tinbox speaks English and Dutch (Belgian Dutch, `je`, dates as nl-BE). Every
  sentence is written side by side where it is made: `say(lang, { en: "...", nl: "..." })` of
  `src/lib/language.ts` (`Said`, `LOCALES`, `listed`). A words function takes `lang` as its
  last argument; a screen reads it with `useLang()` (`src/app/language.tsx`). The language is
  the person's: `language` of `/api/me`, set with `PUT /api/me/language` from the account menu,
  and an account that says none keeps the one its person signed in with (`useAccountLang`).
  Before sign-in it is the one this browser chose last (`tinbox.language`, the only other
  thing kept in the browser besides the look and the organisation) or the browser's own;
  those screens offer the other language (`LanguageSwitch` of `root.tsx`). One idea has one
  word in each language, listed in `src/lib/glossary.ts` (station/zender, feed/rubriek,
  upload/uploaden, archive/archiveren, ad break/reclameblok, advertiser/adverteerder, airing
  plan/uitzendplan, alert/melding...) with the words to avoid; `glossary.test.ts` fails on a
  sentence that uses an avoided one. A new term goes there first. Every call says the screen's language to the API
  (`accept-language`, `speak` of `src/api/client.ts`, set by `LanguageProvider`, which asks
  everything again when the language changes), so an alert's words and a refusal come in it;
  a Grid component that holds words of its own takes them as props (`Frame`'s
  `menuLabel`, `Trail`'s `label`, `FileDrop`'s `label` and `choose`).
- A station's alerts (`src/routes/alerts.tsx`): `.../alerts` is what is open, with "I have seen
  it" for who holds `alerts.acknowledge`; `.../alerts/history` what is over, fifty at a time
  (the two are `Tabs`, as every screen with pages of its own);
  `.../alerts/$alertId` one alert with who was told. The alert's own words come from the API;
  what the screens add is in `src/lib/alert-words.ts`, on the station's clock.
- A station's devices (`src/routes/devices.tsx`, `.../devices`): its boxes with what they
  measure about themselves (with "Audio": "312 of 840 files here" while a box fetches what it
  plays, `audioFilesWords`; On air, the wall and the mini player say the same when the box on
  air plays nothing yet, from the On air reply's `box.audio`, `gettingWords`), the public streams as they were last heard and the studio devices
  with what the box read, for anyone who sees the station; changing them belongs to the
  settings, which a station that lacks a box, a stream or a device points to for who may add
  one. The screen holds no limit: a box's light is the worst open alert about it
  (`standingOf`; unknown when the watch is late), a stream's and a device's are the API's
  `state`, a reading carries the driver's level, and each thing links to the alerts about it
  (`alertsAbout` by the alert's `subject`). Its words are in `src/lib/system-words.ts`; sizes
  are said like the alerts say them (`sizeWords` follows `amount` of `@tinbox/monitoring`,
  which the browser cannot import). A box's sound card is a fact like its disk ("On USB",
  "None", "2 on USB": `soundCardWords`); whether "None" is trouble is the alert's to say, since
  a box that never had a card has lost none. "Room for: 3 days" (`daysFitWords`) is how many
  whole days its disk holds, today first; a box that does not tell shows no such line. A box whose access was taken away is not shown.
- What a station plays (`src/routes/on-air.tsx`, `.../on-air`, where a station opens): the
  clip on air with the time it has left, up to three entries that come next, and the hour with
  how each entry went, for anyone who sees the station. The box says what plays and the API sets
  it against the plan; the screen decides nothing (`src/lib/on-air-words.ts`). It counts down on
  the API's clock, never the browser's (`screenNow`: the answer's `now` plus the time since it
  came), asks again every five seconds and every two around a hand-over (`askAgainIn`), and
  calls nothing live while the box is not heard: what it said last shows without a countdown
  and without what would come next. How far the clip is shows as the sound of its file
  (`ClipSound` of `src/routes/clip-sound.tsx`: the stretch the box plays, `clipStretch`, what
  has played in colour, the head in red while the box is heard, the intro flagged); a clip
  without a file, or before the sound is read, has the plain bar. The wall shows it lower and
  without the flag, and keeps the bar on a screen under 900 lines. A row's time is when it went on air or when it is expected,
  never where the plan had it.
- The wall screen (`src/routes/wall.tsx`, `.../wall`, reached by "Wall screen" on the On air
  screen): the same station for a screen that hangs in a studio, for anyone who sees the
  station. It only reads, and asks nothing of its own: the On air answer, the station's light,
  its streams and its devices (`onAirQuery`, `monitoringQuery`, `streamsQuery`,
  `devicesQuery`). It is a `Wall` of Grid in the wall scale: the station's clock to the
  second, two lights (on air, alerts), the clip on air with the time it has left, the hour
  as a strip with what the wall counts down to besides the clip, up to five entries that come
  up, and how the station stands. The words and sums are in `src/lib/wall-words.ts`: the
  clock, both countdowns and the line through the hour read one moment on the API's clock,
  and the offset to the browser's is held between answers, so that the seconds never stutter
  when an answer took longer (`heldOffset`: taken anew only when it differs by more than half
  a second); the wall counts down to the next start that keeps to the clock, else to the end
  of the hour (`aheadOf`); what comes up is the hour's queued rows and then the next hour's
  (`comingOf`, `WALL_COMING`); the strip is the hour's rows where they played or are
  expected (`hourParts`); red shows only while a box that is heard says something plays
  (`onAirLight`), and an unheard box shows what it said last as that, with no countdown,
  nothing coming up and no start counted down to. A level shows only where something was
  measured (`readingsOf`: a stream's level at its last listen with when that was, on a scale
  from -40 to 0 dBFS, `levelShare`; a stream that is down has an empty track); what is not
  right comes first, and two streams and three devices at most are named, with how many
  more there are. The box sends no levels of its output yet, so the wall has no live
  meters. `src/lib/wall-screen.ts` keeps the screen awake while the wall shows (`keepAwake`:
  the browser's wake lock, asked again whenever the page shows again, given back when the
  wall closes; a browser without one changes nothing), and the foot offers full screen
  where the browser has it. A size on the wall is a class of the wall scale, never pixels.
- The live player (`src/routes/live-player.tsx`, `src/lib/live-words.ts`, `MiniPlayer` of
  Grid in the `dock` of `Frame`, at the foot of the sidebar on every screen of a station):
  "Listen to <station> live" plays the box on air while it is heard and the browser has a
  `MediaSource` that takes MP3 (`ManagedMediaSource` on an iPhone; `canFeed`), else the
  station's public streams over https that are not down, the good ones first (`sourcesOf`).
  One hidden `<audio>` in `LivePlayerProvider` (around the frame and the wall in `OrgFrame`)
  keeps playing from screen to screen. The box's sound is fed to it part by part
  (`feedLive` of `src/app/live-feed.ts`): every second a short ask for the parts since the
  last (`.../live/parts?after=`), appended in `sequence` mode; what lies more than 30 s
  behind is given back; a player that holds more than 2.5 s ahead plays at 1.05 until it holds
  1.5 s, and one more than 4 s behind jumps (`feedMoves`, `FEED`). Each answer says when its
  sound played (`x-live-from`, the box's stamp; else `x-live-at`, when it came in), from which
  the feed knows the moment heard (`heardOffset`, `heardAt()`). On air, the wall and the mini
  player show the clip heard, not the one playing now, while the box's sound plays
  (`useFollowHeard`, `followHeard` and `rememberClip` of on-air-words: the last 4 clips seen),
  and say "As you hear it, N s behind"; past 30 s behind they show what plays.
  No part within 15 asks, or 10 asks without one later, stops the feed: it is started again
  `BOX_AGAIN_MOST` times, then the next source is tried. While it plays it shows what is on
  air (`onAirQuery`), and the red dot only for the box's own sound. On a phone it is folded
  with the menu unless it plays. The page policy lets media come from any https address, for
  the public streams, and from `blob:`, for the feed.
- What a station has planned (`src/routes/schedule.tsx`, `.../schedule?day=&hour=`): a day's
  hours with their clock, and one hour entry by entry with where each entry comes from and how
  the rules stand, for anyone who sees the station. Today is not written in the address; an
  hour is its number (`2b` for the second 02:00 of an autumn night), and without one the hour
  on air opens, else the next to come. Who holds `programming.edit` generates a day that has
  no plan (today or later) and has an hour that has not started generated again, after being
  asked. The words and sums are in
  `src/lib/schedule-words.ts`: when an entry airs and for how long (`planRows`: a fixed start
  cuts what plays before it), the hour's figures (`hourStats`), and what to look at before it
  plays (`hourNotes`). The notes are told from the entries as they lie now, never from the
  generator's stored warnings, which go stale once a person changes the hour: only what left
  no entry behind (no clock, a place that found nothing, an item that got no place) is the
  generator's word. A pick's broken rules are the generator's too (`why.broken`), except
  "twice this hour", which holds only while the item still stands twice in the hour
  (`brokenOf`); so is "Picked to fit" (`why.fitted`: taken for its length, to end where the
  next start takes over). An item that cannot play says so (`problems` of the reply). What is today
  and which hour is on air come from the browser's clock (`useNow`); the day is read once and
  again after a change (everything under `stationKey` is asked again).
- Why this song (`WhyPick` of `src/routes/schedule.tsx`, `src/lib/why-words.ts`): every pick
  of the generator has a "Why" button beside its badges, for anyone who sees the station and
  in any hour, also one that is on air or over. It opens the pick's record in a row of its own
  under the entry (one thing is open in an hour at a time, `Open`): what the slot picked from
  and how many items that was, the pick's turn in the rotation (first in line, or how many
  had rested longer; a reserve says that it comes from further down the line), its turn
  before this one on the station's clock, the rules it broke when everything in line broke
  one, that it was taken for its length (`fitted`), the items that had rested longer with
  the rule that stopped each ("Passed over"), and who would have played otherwise ("Next in
  line"). Only a pick for a slot has a record (`isPicked`): what a person placed, what the
  clock names, a bulletin and a break have no button. The record is the generator's, of the
  moment it picked: everything is said in the past, and the panel says that what changed in
  the hour since is not in it (`WHY_NOTE`). The row's badges stay the judgement of the hour
  as it lies now. The numbers of the rules are not in the record; the panel leads to the
  Rules page.
- What a station played (`src/routes/log.tsx`, `.../log?day=&hour=`): a day of the play log,
  its hours at the left and one hour play by play, for anyone who sees the station. It only
  reads (`logDayQuery`, the API's `log`): today is asked again every half minute, a day that
  is over when it is looked at. The address names the day and the hour as the Schedule's does;
  without an hour the one on air opens, else the first that has a play. Only hours that have
  started are listed (`startedHours`): an hour to come has no record, and "nothing" beside it
  would read as a silence. The words and sums are in `src/lib/log-words.ts`: a play counts in
  the hour it started in (`logHours`, `hourFigures`), while the strip shows it wherever it was
  on air (`logParts`). A pause of five seconds or more between two plays a box reported is a
  gap (`gapsOf`, `GAP_MS`): it is a line of the table where it lies (`logRows`) and a note in
  every hour it touches, with what it may mean (`GAP_SAYING`: a box that was cut off still
  brings what it played). What an importer brought is not held against the box, the time
  after the newest play is no gap (a clip is in the log once it has ended), and a gap across
  midnight is not seen: the page reads one day (the quality page sees it). A play is marked for what did not go as
  planned (`playMarks`: emergency list, fallback, stale, failed, cut, imported), and the hour
  says the first four in a sentence (`hourNotes`); a song cut by a fixed start is everyday
  radio and only has its badge. A title leads to its item in the library; a bulletin goes by
  its feed's name. A day without plays says why (`emptyWords`: nothing ever aired, a day to
  come, today so far, a day before the log starts with the way to its first day). The
  Schedule's hour that is over leads to the same hour here, and each hour here to its plan.
- How a station sounded (`src/routes/log-quality.tsx`, `.../log/quality?until=&days=`), the
  Log's second page (`LogPages` of `log.tsx`, whose `logRoute` is the parent of both): the
  API's on-air quality report (`qualityQuery`, the API's `log/quality`) over 7, 14 or 30 days
  that end on a day, for anyone who sees the station. The plain address is the last seven
  days; today and a week are not written in it, a day to come is today, and nothing comes
  after days that end today (`untilAsked`, `daysAsked`, `untilAfter` of
  `src/lib/quality-words.ts`). Days that today lies in are asked again every minute. The API
  counts and judges; the page says it: the days in a sentence (`verdictOf`: what there is to
  look at, or that there is nothing, naming only what was there to judge), how much of the
  days the box's log has (`reachWords`: nothing before the box's first play is judged and
  nothing after its newest), the figures (`qualityFigures`: a bulletin that was due counts
  whether it aired or not), the days one by one, each leading to its plays
  (`qualityDayRows`: clean, to look at, or not in the log; a gap that began the day before
  leaves its time), and everything that happened as one list, the newest first
  (`qualityEvents`: a gap, the emergency list, a bulletin that was stale, replaced or
  missing, a start that came late or not at all, a broken file, in the Log's own words),
  each leading to its hour of the log (`2b` for the second 02:00 of an autumn night). The
  list shows `EVENTS_LISTED` at most and says what it leaves out (`listedWords`). Days with
  nothing to judge say why and lead to days that have something (`nothingJudgedWords`:
  nothing ever aired, before the log starts, after its newest play); a report that stopped
  looking says where (`stoppedWords`).
- Looking something up in the log (`src/routes/log-search.tsx`,
  `.../log/search?q=&item=&days=&page=`), the Log's third page: every time a title, an
  artist, a code or a bulletin aired at the station, the newest first, fifty at a time, for
  anyone who sees the station (`logSearchQuery`, the API's `log/search`). The address says
  what is looked for (`searchAskedOf`, `searchAddressOf`, `logSearchAsked` of
  `src/lib/log-search-words.ts`): words (asked a moment after the last key, `useTyped`), one
  item of the library by its id (`item`: only its plays; an item's page leads here with
  "When it aired"), and the days it is kept to (`days`: 7, 30 or 365 that end today, else
  all the log has). Without words and without an item nothing is asked. The API finds and
  counts; the page says how often it aired and from when to when (`foundWords`), lists the
  plays with the cells the Plays page has (`PlayCells` of `log.tsx`), each with its day and
  time leading to its hour of the log (`foundRows`; `logPlaces` of `log-words.ts`, which the
  quality page uses too), and says why nothing shows, with the way on (`nothingFoundWords`:
  nothing aired, an item that never aired or that the library does not have, words beside an
  item that do not fit it, a page past the last; within days the way leads to all the log).
- Changing an entry of an hour (`src/routes/schedule.tsx`, `src/lib/entry-change-words.ts`),
  for who holds `programming.edit`, in an hour that has not started; nobody else is shown a
  button. An item's row has "Replace" and a "More" menu (`Menu` of Grid) with "Move", "Lock" /
  "Unlock" and "Take out" (`entryActsOf`: a bulletin and a
  break are filled by their own pages; an item the clock names comes back with every
  generating, so it has no lock until somebody puts another item there). "Replace" opens a
  form in a row of its own under the entry, with the keyboard in its search: one item of the
  library (`ItemPicker`), with what
  the page can tell before the call (`swapProblem`: nothing chosen, the item that stands there
  already, an item nothing says the length of or whose file cannot be played, which the API
  refuses too), what to look at (`swapNotes`: it will not play as it is, it stands in the hour
  already) and what its length does to what follows (`swapLengthNote`). The API locks what a
  person puts in an hour; a lock is set and let go at once, and "Locked" shows on every entry
  that is held, also one in reserve. Only what is locked stays when the hour is generated
  again, and the question before that says so (`AGAIN_SAYING`). One question or form is open
  at a time (`Open`). An entry goes by its title on its buttons, with when it
  starts where another entry of the hour has the same title (`entrySaid`). Which columns the
  plan shows goes by the width of its own box (a container query on the box the table scrolls
  in: `ROOMY`, `WIDE`, `WIDEST`), not the window: beside the sidebar and the hours a wide
  window leaves the plan less room than a phone gives it. In a narrow box the artist and the
  buttons stand under the title. The form stays as wide as that box and in sight when the
  table is wider than it (`sticky`, `max-w-[100cqw]`).
- Where an entry stands in its hour (`src/routes/schedule.tsx`,
  `src/lib/entry-place-words.ts`), for the same people in the same hours. "Add item" in the
  hour's header opens a form at the top of the hour: one item of the library (`ItemPicker`;
  `planProblem` as for a replacement) and its place, which is the entry it comes after
  (`placeChoices`: every entry of the hour by its title and when it starts, "in reserve" or
  "empty" for one without a start; first only where the hour does not open on a start at its
  very beginning; nothing is chosen for the person unless the hour has one place). "Move" of
  an item's menu opens a form under the entry with the same places among the other entries,
  on the one it has, which sends nothing (`moveOf`); "Take out" asks first under the entry
  (`takeOutAsked`). Both are only for an item that follows on (`entryActsOf`: one with a
  fixed or soft start keeps its place and is only replaced; the hour's only entry has
  nowhere to move). Before anything is sent the page says what the place comes to
  (`addSaid`, `moveSaid`, and the question for what an entry leaves behind): the hour laid
  out in the new order by the scheduler's own `retime`, as the API lays it out
  (`outcomeOf`), tells when the item would start, where the next start or the end of the
  hour would cut it, that it would stand in reserve, and how many other entries would go to
  reserve or come out of it. What it means for the next generating stands beside the button
  (`ADD_SAYING`; `moveSaying`: an entry of the clock goes back to its place, one a person
  added stays where it stands while it is locked). What the API refuses is said in its own
  words, at the form (`issueWords` for `itemId` and `after`). No dragging and no undo.
- The library (`src/routes/library.tsx`): `.../library?q=&kind=&show=&category=&page=` lists
  the organisation's items fifty at a time, `.../library/$itemId` shows one with its file and
  its cue points; both for anyone who sees the station. The library belongs to the
  organisation, so every station's screen shows the same one. The address says what is asked (`askedOf`, `addressOf`, `itemsAsked` of
  `src/lib/library-words.ts`): words (title, artist, code; asked a moment after the last key,
  `useTyped`), a kind, a category with everything below it, and one of `no-audio`, `fault`,
  `shared`, `archived`. The figures above the list are the API's audio check; each leads to
  the items it counts. The API measures and judges a file; the screen puts words to it: a
  badge and a sentence per fault (`faultWords`; a fault this page does not know is still said
  to be one), and why an item cannot go on air (`offAirWords`, the judgement of a day's log:
  no audio, a file that cannot be played or is silent, no length). A category's number is its
  own items and those of everything below it (`categoryTree`).
- Changing the library (`src/routes/library-item-form.tsx`, `src/lib/item-form-words.ts`), for
  who has `library.edit` (an organisation permission, so `home.permissions`; others see no
  button, and `.../library/new` by its address says it is not theirs): `.../library/new` adds
  an item (`AddItem`), an item's page has "Change" (`ChangeItem`), "Change the cue points"
  (`ChangeCues`) and "Put away" / "Bring back" (asked first, `awayWords`); one of the three is
  open at a time. The form is what was typed (`TypedItem`, `typedOf`); `itemProblems` says what
  shows to be wrong before anything is sent, and `itemChange` sends only what differs from the
  item (nothing differs: nothing is sent; an artist in another spelling is the same artist, as
  the API's `nameKey` has it; categories are compared as sets; an attribute taken off is
  null). Each artist has a field of their own, at most `MAX_ARTISTS`. Cue points are places in
  the file, typed as `3:25`, `3:25.4` or seconds alone (`placeOf`); a field left as it was
  keeps the item's exact milliseconds (`pointsOf`), `cueProblems` knows the file's length and
  the order of the points, and `cuesChange` sends all five or null when every field is empty.
  What the API refuses for a field it words for people is said at the form (`refusalWords`:
  `dayPartId`, `categoryIds`, `attributes`). After any change everything of the organisation
  is asked again (`useLibraryChanged`): an item's length and whether it plays reach every
  station's screens.
- An item's audio is sent in on its page (`SendAudio`, `src/lib/item-audio-words.ts`): "Send a
  file in", or "Replace the file", in the Audio file panel, open alone like the other three.
  The file goes as it is (`sendItemAudio`, a `FileField`), and what the API refuses is said in
  its words under the field (`audioRefusedWords`). Where the API opens uploads to a bucket
  (`.../audio/upload` answers an address) the page PUTs the file there itself, without the
  session (`sendAway` of the client), and then names the upload to the API
  (`.../audio/uploaded`); where it answers none, the file goes to the API. The page policy
  lets a page send to the bucket's address and nowhere else; the browser tests go the bucket's
  way, through a stand-in (`directUploads` of `e2e/serve.ts`). What becomes of the cue points is asked
  only when a file takes the place of another and the cue points are a person's or an
  import's (`asksForCues`): they were set for the recording that goes, so nothing is chosen
  for the person. Otherwise the form says what happens (`cuesWords`) and the API's own rule
  is asked for (`cuesAsked`: `keep`). The form judges the item as it was when it opened.
  Cue points that lie past the end of the file say so in the Cue points panel
  (`cuesPastFileWords` of `library-words.ts`).
- An item's sound (`CuePoints` of `src/routes/library-sound.tsx`, `src/lib/sound-words.ts`), in
  the Cue points panel for anyone who sees the station: the file's `Waveform` with a flag on
  every cue point (`cueMarks`), a player (the browser's own `<audio>`, out of sight, which asks
  the API's `sound` in parts; its place is read every frame only while it plays) and a
  "Listen" per cue point (`listenFrom`: a point where something ends starts `LEAD_IN_MS`
  before it). A press on the drawing listens from there. Who holds `library.edit` drags a
  flag, or takes it with Tab and moves it with the arrow keys; a flag stops at its neighbour
  and inside the file (`moveCue`), the one in hand shows six seconds around it close up
  (`detailAround`), and nothing is sent until "Save the cue points" (`cuesMoved`,
  `movedWords`; "Put them back" forgets the moves). A file measured before waveforms has
  none until the worker measured it again; it can be listened to already. A browser that
  cannot play the file says so: the box plays it all the same.
- What a station sounds like (`src/routes/clocks.tsx`, `src/routes/week.tsx`, `src/routes/rules.tsx`):
  `.../clocks?clock=` lists the station's clocks and shows one place by place,
  `.../clocks/week` which clock plays in which hour of the week, the days a week is made of
  and the special days, `.../rules` what the rotation goes by; all three for anyone who sees
  the station, from one question (`programmeQuery`, the API's `programme`). A
  clock is shown as a sketch of its hour (`clockRows` of `src/lib/clock-words.ts`): laid out
  by the scheduler's own `retime`, a slot with the usual length of what it picks from (`~`), a
  named item, bulletin and break with their own. What cannot play stands aside as it would
  when the hour is generated (an item without audio, a slot with nothing to pick, a feed or
  break without length), and `clockNotes` says so, with a hole before a fixed start (half a
  minute or more) and places that end before the hour does. A clock's figures count within
  the hour. Without `clock` the first clock that is not put away opens (`chosenClock`). The
  week's table joins the hours a clock plays in a row (`weekTable`); a day none of the week
  names is still listed.
- Making and changing a clock (`src/routes/clock-form.tsx`, `src/lib/clock-form-words.ts`), for
  who holds `programming.edit` at the station (`station.permissions`; others see no button,
  and `.../clocks/new` by its address says it is not theirs): `.../clocks/new` makes one, a
  clock's panel has "Change" (the form opens in the panel) and "Put away" / "Bring back"
  (asked first, `awayWords`). The API replaces a clock whole, so the form holds every place
  (`TypedClock`: text until it is checked; a place keeps its `key` when it moves) and sends
  them all (`bodyOf`); a form that says what the clock says sends nothing (`isChanged`: a
  slot's categories count as a set). A place is a slot (one category or several, each said
  with what it lies under, `categoryChoices`), an item found by searching the library
  (`ItemPicker` of `src/routes/item-picker.tsx`, eight results, `item-picker-words.ts`; made
  to be used wherever one item is chosen), a feed's bulletin or a kind of break (`choicesOf`:
  one put away stays only where a place has it). It starts after the place before it, or at a
  fixed or a soft time typed as `30:00` or minutes alone (`atOf`). `clockProblems` says what
  shows before anything is sent, with the API's own rule that a fixed or soft start lies
  later than the one set before it; a name that is taken is the API's to say, at the name
  (`nameRefused`). Above the places stands the hour as the form's clock would lie in it
  (`sketchOf`, shown by `ClockFigures` of `clock-sketch.tsx`, which a saved clock uses too):
  only the places that are complete, numbered as in the form. What a slot picks from that no
  saved clock does is asked of the API per set of categories (`poolQuery`, `uncountedPools`);
  until it answers the slot stays out of the sketch, so it never reads as a slot with
  nothing to pick. After a save everything of the station is asked again
  (`useProgrammeChanged`).
- Changing the week (`src/routes/week-form.tsx`, `src/lib/week-form-words.ts`), on the Week
  page for who holds `programming.edit` at the station; nobody else is shown a button. One
  thing is open at a time (`Open` of `week.tsx`), inside the panel of what it changes: the
  week's form above its table, a day's form in place of the days' table, a special day's
  form and every question above their table. A day is typed as the page reads it, as
  stretches: from an hour until the next stretch starts, one clock (`TypedDay`; the API
  takes the clock of each of the 24 hours, `hoursOf`). The list is always in the order of the
  day: a stretch whose start is chosen moves to its place and keeps the keyboard, an hour
  another stretch starts at is not offered (`startsFor`), the first stretch starts at
  midnight, and "Add a stretch" starts one at the first free hour after the last
  (`withStretch`). A clock that is put away is offered only where a stretch has it
  (`clockChoices`). Hours without a clock are allowed and said (`openHours`). The week is a
  choice of day per weekday (`TypedWeek`), held by the page so that the table shows the week
  as the form has it before anything is saved. A special day is a date from the station's
  today on (`specialProblems`; the browser's own date field) and the day it plays; under the
  date stands what it plays as things stand, and that it is special already
  (`specialDateHint`, `specialChoiceHint`). A day is removed only while neither the week nor
  a special day to come names it (`isDayFree`; there is no putting a day away), a special
  day is taken out; both after being asked. Every form says beside its button what saving
  does to the hours (`daySavingWords`, `WEEK_SAVING`, `SPECIAL_SAVING`: hours that are
  planned keep their plan), sends nothing when it says what is saved already, and warns when
  somebody else changed its thing since it opened; a change that shows while our own save is
  under way is ours (`byAnother`: TanStack Query calls a mutation done only after
  `onSuccess`, which reads the station again).
- Changing the rules (`src/routes/rules.tsx`, `src/lib/rules-form-words.ts`), on the Rules
  page for who holds `programming.edit` at the station: "Change the rules" opens the form
  above the table, and the table then shows the rules as the form has them (`shownRules`:
  what is typed wherever it can be read, what is set where it cannot), each with what it
  does to what plays. A separation is typed in whole minutes and the field says what they
  come to (`separationHint`: 120 is "2 hours"); 0 switches it off. The spread is a percent
  up to 50, the day parts a `CheckField`. The limits are the API's (`rulesProblems`, said at
  the field once the form was sent), the rules are saved whole (`saveRules`), and a form
  that says what is set sends nothing. Saving says that planned hours keep their songs
  (`RULES_SAVING`): only what is generated from then on is picked by the new rules.
- How the box plays (`PlayoutPanel` of `src/routes/playout-panel.tsx`,
  `src/lib/playout-words.ts`), below the rules on the Rules page, for anyone who sees the
  station (`playoutSettingsQuery`, the API's `playout/settings`): the loudness every item is
  brought to, the peak ceiling and where the emergency list comes from, each with what it does
  (`playoutRows`). Who holds `programming.edit` changes them: "Change how it plays" opens the
  form above the table, and the settings are saved whole. A level is typed as people type it
  (either minus, a comma or a point, the unit after it) to a tenth, within the API's bounds
  (`playoutProblems`). The emergency list is drawn from the whole library or a category with
  what lies below it, each said with what it lies under (`emergencyChoices`); one that holds
  nothing is refused, since the box would have no songs to fall back on, and one with fewer
  items than the list's 60 songs is said to come round more often. A category the library does
  not have is the API's to say, at the field. Saving says when the box takes it up
  (`PLAYOUT_SAVING`).
- A station's ad breaks (`src/routes/ads.tsx`, `.../ads?day=&hour=&nr=`): a day as a grid, a
  row per hour and a column per break an hour can have, and one break spot by spot
  (`OneBreak` of `src/routes/ads-break.tsx`); for anyone who sees the station. The address names the day like the schedule's (`DayBar` of
  `src/routes/day-bar.tsx`, shared by both) and a break by its hour and which break of the hour
  it is (`nr`, from 1, in the order they play); without one the next break that holds a spot
  opens (`chosenBreak`). The API plans the spots; the screen's words and sums are in
  `src/lib/ad-words.ts`: the columns stand where a break usually plays in its hours and a
  type that comes twice an hour is numbered (`breakColumns`), a break says how full it is by
  its type's limits (`filledWords`, `roomWords`; spot time counts the spots, a break's time on
  air its tunes too) and what there is to look at in it (`breakNotes`: a spot that cannot
  play, by the `problems` of the reply; a wish its campaign gave up, `dropped`; more than its
  type allows; an ad source's file that has not come). An hour that started without ever
  getting a schedule and holds no spot is left out (`shownBreaks`): nothing of Tinbox's played
  in it. Whose a spot is shows only to who holds `ads.view` in the organisation
  (`home.permissions`): the API leaves the clients out for everyone else, and the screen then
  names a spot by its own title. Below `xl` the grid is a box that scrolls and brings the open
  break's hour into itself. A box that scrolls sideways is `relative`: words for screen
  readers (`sr-only`) inside it are positioned, and would widen the page otherwise.
- Spots placed by hand (`src/routes/ads-break.tsx`, `src/lib/placement-words.ts`), in the
  open break of the Breaks page, for who holds `ads.plan` at the station and only in a break
  whose hour has not started and that Tinbox plans (`isOpen`); nobody else is shown a button.
  "Add a spot" finds a spot or a promo of the library (`ItemPicker`), takes the campaign it
  plays for where one plays it at this station that day (`campaignsFor`, as the API takes
  them; chosen when it is the only one, `withItem`) and its place among the spots that stand
  there (`placeChoices`: before each of them, or last). A spot has "Move" (another place in
  its break, or another break of the day that takes changes and has a place free,
  `moveTargets`; the page then goes to that break, `addressOf`), a campaign's play "Lock" /
  "Unlock", and a spot a person put in "Take out" (`actsOf`: what a person placed has no lock,
  it stays anyway; a campaign's play comes out only through its campaign; another planner's
  spot has nothing). One of the forms or questions is open at a time, the forms in place of
  the spots (`Open` of `ads-break.tsx`; another break is another panel). What shows before
  the call is said there: another kind of item, more time than the break has left
  (`placementProblem`, `moveProblem`), and a spot that would not play (`playNote`). A move
  says what it does besides moving (`moveSaying`: a campaign's play that goes to another
  hour still is the play of the hour it was planned in). A form that says where the spot
  stands sends nothing (`moveOf`). Locking and letting go happen at once, but for a play
  that was moved from another hour, which is asked about first (`unlockAsked`: the planner
  puts it back); taking out is asked first too. The rest is the API's to refuse, in its own
  words. After a change everything of the station is asked again (`useProgrammeChanged`):
  a break's length moves its hour.
- What is booked at a station (`src/routes/ads-campaigns.tsx`): `.../ads/campaigns?show=`
  lists the campaigns, `.../ads/campaigns/$campaignId?week=` shows one with its spots, its
  rules hour by hour and where its plays stand in a week; both only for who holds `ads.view`
  (everybody else is told so and led back to the breaks). `adsRoute` is the
  parent of the Ads pages and `AdsPages` their `Tabs`: the breaks, the break setup and the
  reports for anyone who sees the station, the campaigns and advertisers only with `ads.view`. The pages ask the API nothing of their own: the organisation's book
  (`adsBookQuery`: campaigns, advertisers, sectors and spots in one question), the break
  types of `programmeQuery`, and a week of breaks (`breaksWeekQuery`, seven days from a
  Monday) are put together in `src/lib/campaign-words.ts`. A campaign is the
  organisation's: a station lists those with a rule at it, and those with no rule at all,
  which would show nowhere otherwise (`campaignsAt`). `show` is `live` (runs or is to come,
  the default), `ending` (runs and ends within thirty days, `ENDING_SOON_DAYS`), `over` or
  `all`; what runs comes first, the soonest to end on top (`shownCampaigns`). The state is
  the API's `status` with the dates in words (`stateOf`). A rule that plays once in every
  hour it names plays as often as it names hours (`playsOf`). What is in a campaign's way
  (`campaignNotes`) is told from the book: no spot, no rule, a spot without audio, put away
  or gone; nothing is said of a campaign that is over. Its plays are the spots in the week's
  breaks that carry its id (`playCounts`, `weekGrid`): a play leads to its break on the
  Breaks page, and one that gave up a wish (`dropped`) is hollow. Plays that found no place
  are not stored: only the answer to a save has them, and the page says them once, then.
- Booking and changing a campaign (`src/routes/ads-campaign-form.tsx`,
  `src/lib/campaign-form-words.ts`), for who holds `ads.edit` (nobody else is shown a button,
  and `.../ads/campaigns/new` by its address says it is not theirs): the list and a client's
  Campaigns panel have "New campaign" (`.../ads/campaigns/new?client=`, the client chosen
  when the address names one), and a campaign's page has "Change" (the form in place of the
  page's panels), "Cancel campaign" / "Start again" and, while its first day is still to
  come, "Remove" (each asked first: `cancelWords`, `removeWords`, `canRemove`); one of those
  is open at a time. The form is text until it is checked (`TypedCampaign`,
  `campaignProblems`): the client (one that is not put away; fixed once the campaign
  exists, since its spots are theirs), a name, a reference, the first and last day (the
  browser's date fields; `runSaid` says how long that is, and that days gone by play
  nothing), which of the client's spots it plays (`spotsFor`: theirs that are not put away
  and whatever it plays already; each with a share from 1 to 100, shown as its part of the
  plays, `sharesOf`, and days of its own), what it keeps out of its breaks, and notes. The
  API replaces a campaign whole, so the form sends everything (`campaignBodyOf`), with the
  rules and the cancellation the campaign has as it is read now: this form says nothing of
  them. A form that says what the campaign says sends nothing (`isCampaignChanged`).
  Cancelling and starting again send the campaign back as it is with `cancelled` said anew
  (`bodyOfCampaign`). A campaign with a rule at a station takes `ads.plan` there to be
  saved: who lacks it at one of them gets no button and is told why (`changeRefused`). The
  answer to a save says what planning did at each station the campaign has a rule at, and
  the page says it until something else is started (`planningWords`: what stands from
  today on, what found no place and why; a long list of plays without a place comes cut
  short, and its reasons are then named without a count). That a spot is not the client's
  any more the API says by the item's id, so the form has its own words (`SPOT_NOT_THEIRS`).
  What it asks of a station, its rules, is the next form's.
- A campaign's rules (`src/routes/ads-rule-form.tsx`, `src/lib/rule-form-words.ts`), on a
  campaign's page for who holds `ads.edit` and `ads.plan` at every station the campaign has a
  rule at, and at this one (`addRefused`: a rule here is planning this station's ads); nobody
  else is shown a button. "Add a rule" opens the form in a panel of its own, a rule's "Change"
  in the rule's panel, "Take away" asks first above the rule (`dropRuleWords`); one of those or
  of the campaign's own is open at a time (`Open` of `ads-campaigns.tsx`). The form is text
  until it is checked (`TypedRule`, `ruleProblems`): plays on each day of the week (an empty
  field is none; 0 to 500), the hours it may play in (`HourPicker` of Grid: one day standing
  for all while every day names the same hours, else a row per day; `withHour`,
  `withSameHours`), the break types it may play in (those Tinbox plans, `breakChoices`; none
  ticked is any break), its place in the break, how its plays are spread and in which weeks
  (every week, even or odd by the week's number, or one week of a cycle of 2 to 52 counted
  from the campaign's first week). A rule that plays once in every hour it names needs no
  plays a day: its hours say how often (`aWeekSaid`), and the fields stand back. A day that
  plays names an hour. The form knows where the week's clocks have a break for the rule
  (`breakHours`: the normal week's clock of each hour, a break of a type Tinbox plans and one
  of the rule's own when it names any; special days are not looked at): an hour without one
  is set apart in the picker (`hoursWithout`), and the hours the rule names without one are
  said before anything is sent (`noBreakSaid`), since their plays would find no place. A
  place that a break type does not offer is said too (`placeMissing`: there the planner puts
  the spot where there is room). A rule is not saved by itself: the campaign is sent whole
  as it is read now, with the rule in the place of the one with its id or after the others
  (`withRule`), or without it (`withoutRule`); a rule sent with its id stays that rule. A
  form that says what the rule says sends nothing (`isRuleChanged`: the plays a day of a rule
  that plays once in every hour say nothing, break types count as a set). The answer says
  what planning did, above the rules, until something else is started. A rule that somebody
  took away meanwhile closes whatever was open on it; the API names it to a save that was
  under way, and the form has its own words (`RULE_GONE`).
- Who a station sells to (`src/routes/ads-advertisers.tsx`): `.../ads/advertisers?show=`
  lists the organisation's clients, `.../ads/advertisers/$advertiserId` shows one with how to
  reach them, their campaigns and their spots; both only for who holds `ads.view`, from the
  same book and week of breaks (`src/lib/advertiser-words.ts`). A client is the
  organisation's: every station lists the same ones, and how a client stands is told from all
  its campaigns wherever they play (`standingOf`); only the plays of the week are the
  station's. `show` is `booked` (something runs or is to come, the default), `ending`
  (something runs and nothing is booked beyond thirty days, `endsSoon`), `idle` (nothing
  booked, and not put away) or `all`; who is on air comes first, whose booking ends soonest
  on top, then who was booked before, who never was, and last who is put away
  (`shownClients`). A line names one campaign (`leadOf`: the first that runs or is to come,
  else the last that ran) and the last day the client is or was on air. One client's
  campaigns are the campaigns list's own lines (`CampaignLine` with `ofOne`), and a campaign
  that asks nothing of this station says where it plays (`elsewhereWords`). The paths of the
  Ads pages are constants of `ads.tsx` (`CAMPAIGN`, `ADVERTISER`), so that the pages can
  link to each other without importing each other.
- Adding and changing a client (`src/routes/ads-advertiser-form.tsx`,
  `src/lib/advertiser-form-words.ts`), for who holds `ads.edit` (an organisation permission,
  so `home.permissions`; nobody else is shown a button, and `.../ads/advertisers/new` by its
  address says it is not theirs): the list has "New advertiser", which opens
  `.../ads/advertisers/new`, and a client's page has "Change" (the form opens in the panel)
  and "Put away" / "Bring back" (asked first, `awayAdvertiserWords`); one of the two is open
  at a time. The form is text until it is checked (`TypedAdvertiser`, `advertiserProblems`:
  a name, a mail address that looks like one, no text longer than the API takes, `MOST`):
  the name, the sector, how to reach them (contact, phone, mail, address) and what the
  station keeps of them (VAT number, reference, who looks after them, notes). The address
  and the notes are texts of several lines (`TextAreaField` of Grid). The sector is one of
  the organisation's, none, or "A new sector…" with its name; a new sector by the name of
  one that exists, in any spelling, is that one (`sectorAsked`, as the API's name key), and
  the field says so. A sector that is new is made first, by a call of its own (`makeSector`),
  and the form then names it, so a second try never makes it twice. A new client is sent
  whole (`advertiserBodyOf`: a text left empty is null, never an empty text, which the API
  refuses for a mail address), a change only what differs (`advertiserChange`; nothing
  differs: nothing is sent). That a name is taken and that a mail address is none the API
  says, at the field (`nameRefused`, `issueWords`). Another sector for a client with
  something booked says before it is saved that their campaigns are planned again
  (`advertiserSavingWords`). Putting a client away changes nothing on air: what is booked
  for them plays on, and they only leave the list of who has nothing booked. After any
  change everything of the organisation is asked again (`useAdsChanged`).
- A client's spots (`src/routes/ads-spots.tsx`, `src/lib/spot-form-words.ts`), the Spots
  panel of a client's page, changed by who holds `ads.edit`; nobody else is shown a button.
  "Add a spot" finds an item of the library (`ItemPicker`) and takes who speaks it; a row's
  "Change" says another voice, "Take away" asks first (`takeAwayWords`); one of those is open
  at a time, the forms in place of the table. Only a spot or a promo can be a client's spot,
  what is theirs already is not added twice, and a spot that a campaign names stays its
  client's: the form says each as soon as the item is chosen (`spotProblems`), and the API
  to who sends it anyway. Somebody else's spot that no campaign names goes over, and the
  form says whose it is before it is added (`movesFromWords`). The voice field names the
  voices the organisation's other spots have (`voiceHint`), so one person is spelled one
  way: voices are kept apart by their name. A form that says the voice the spot has sends
  nothing. A spot is taken away only while no campaign names it, whatever the campaign's
  standing (`canTakeAway`): such a row has no button, and the panel says why.
- How a station's breaks are set up (`src/routes/ads-setup.tsx`, `.../ads/setup`): its break
  types with what a break may hold (most spots, most time, its usual length, the tunes it
  opens and closes with, the places a rule may ask for), how many breaks a day has, where the
  breaks lie in each clock, and where the spots of each type come from; for anyone who sees
  the station (a break is moved in its clock). It asks nothing of its own: `programmeQuery`, and for who holds `ads.view` the book,
  to count the campaigns that may play in a type; nobody else gets that column. The words and
  sums are in `src/lib/break-setup-words.ts`. Breaks a day are counted over the normal week:
  a clock's breaks for every hour a weekday's day template plays it (`breaksAWeek`), without
  the ones in reserve; "12 to 24" when the days differ (`perDayWords`). A clock counts when
  it is not put away or the week still plays it (`clockSetups`: the ones with a break as a
  strip with each break's place in the sketch and what its start goes by, the others by
  name). A campaign may play in a type its rule names, and one that takes any break in every
  type Tinbox plans: not one another planner fills, not one put away (`campaignsIn`, as
  `planAds` does). What to look at (`setupNotes`): a type no clock has, one only in clocks no
  day plays, one put away that the week still has, a tune that will not play, and, for who
  sees the book, campaigns that ask for a type Tinbox does not plan. Who fills what
  (`sourceRows`): Tinbox's planner first, then the station's ad sources by name.
- A station's ad sources (`src/routes/ads-sources.tsx`, `.../ads/sources`, the Ads tab
  "Sources"), for anyone who sees the station: every other planner whose file of the day fills
  some of its break types (`adSourcesQuery`), with the break types it fills, which of the
  station's breaks each of its own break names stands for (`mappingRows`: "Network, the second
  of the hour"), and today and the six days after it (`sourceDaysQuery`, asked again every
  minute; `dayRows`): waited for (its breaks keep what they usually take), in, or in with things
  to look at, each said in a sentence (`problemWords` of `src/lib/ad-source-words.ts`: a line
  out of the layout, a break the source does not name, a break no clock has, two breaks on
  one, a code no spot of the library has, more than a break type allows; a kind this page
  does not know is still something to look at). Whose an unknown spot is comes only to who
  holds `ads.view`: the API leaves it out for everybody else. Who holds `ads.plan` sends a
  day's file in as it is (`sendSourceDay`, a `FileField` and the day, the first day still
  waited for to start with), and the answer says what it held and how many hours it changed
  (`receivedWords`). Who holds `programming.edit` adds a source, changes one and removes one
  after being asked (`removeWords`: its break types go back to Tinbox's planner); one form or
  question is open at a time (`Open`). The form is text until it is checked (`TypedSource`,
  `sourceProblems`): a name and a row per break of the file (its name there, a break type and
  which of the hour, from 1), where a name listed twice and two names for one break are said
  at the row. The break types offered are those Tinbox plans and the source's own, never
  another source's or one put away unless the form has it (`typeChoices`), and a new row
  takes the type of the row above it. The source is sent whole (`sourceBodyOf`); a form that
  says what the source says sends nothing, and one that names other breaks says that the days
  to come wait for the source's files again (`SOURCE_SAVING`). A name another source has is
  the API's to say, at the name.
- Making and changing a break type (`src/routes/break-type-form.tsx`,
  `src/lib/break-type-form-words.ts`), on the Break setup page for who holds
  `programming.edit` at the station; nobody else is shown a button. "New break type" and a
  row's "Change" open the form in place of the table, "Put away" / "Bring back" ask first
  above it (`awayTypeWords`: what becomes of the breaks the week has of it); one of those is
  open at a time (`Open` of `ads-setup.tsx`). The form is text until it is checked
  (`TypedBreakType`, `breakTypeProblems`): a name, what its spots usually take and the most
  time they may take, typed as `2:00` or minutes alone (`spanOf`, up to an hour), the most
  spots (1 to 100), the tunes it opens and closes with, and the places a rule may ask for
  (a `CheckField` each). An empty limit is no limit. A tune is one item of the library
  (`ItemPicker`, whose `hint` says that none is fine) or none ("Open without a tune"); one
  that cannot go on air says so under it at once (`tuneNote`, by `problemOf` for an item
  just chosen and the programme's `problem` for a saved one). A break that usually holds
  more than it may is said and not refused (`limitNote`). A new type is sent whole
  (`newBreakTypeOf`), a change only what differs (`breakTypeChange`; nothing differs:
  nothing is sent), and a length that still reads as the page showed it keeps its
  milliseconds. A name another type has is the API's to say, at the name (`nameRefused`).
  The form opens on the type's own figure (`expectedMs` of the programme's break type: its
  spots without the tunes), while the table's "Usual length" is what an hour is planned
  with, tunes included (`lengthMs`). The API plans the campaigns again after every change,
  and the form says so (`BREAK_TYPE_SAVING`).
- What a station's ads add up to (`src/routes/ads-reports.tsx`, the Ads tab "Reports"), two
  pages that only read. `.../ads/reports?week=` is how full the breaks of a week are (the API's
  `reports/fill`, seven days from a Monday, `fillWeekQuery`): its figures, then by break type,
  by hour of the day against the break types, and by day, each day leading to its breaks. It
  names no client, so it is for anyone who sees the station. `.../ads/reports/proof?month=&advertiser=`
  is proof of play for a calendar month (`reports/proof`, `proofQuery`, asked again every
  minute while the month has not ended): planned, aired, missed, not planned and still to
  come, how far the play log reaches (`logWords`), and a row per client, campaign and spot;
  only with `ads.view`, and who lacks it is told so and the API is not asked. One client's
  spots alone are chosen from a `SelectField` and stand in the address; an advertiser the
  book does not know is nobody, so the report is everybody's. "Download as CSV" is a plain
  link to the same report with `format=csv` (`proofFileAddress`): the browser fetches the file
  itself with its session, and nothing of it passes through the page. The API counts; the
  words are in `src/lib/report-words.ts`. How full a group of breaks is, is its spots against
  its places, and their time against its time where the places have no limit (`filledShare`);
  it is full once every break of it has its places or its time taken (`isFull`). How much of
  what was due aired leaves out what is still to come and what nobody planned, and is never
  100% with a miss or 0% with an airing (`airedWords`). This week and this month are not
  written in the address. The two pages are chosen with a `SegmentedControl`, which only who
  holds `ads.view` gets. The renewals report has no page: the Advertisers page's `ending`
  shows who to call.
- A station's bulletins (`src/routes/bulletins.tsx`, `.../bulletins?feed=`): the station's
  feeds with how each stands, and one feed: its next airing, what it goes by, its newest
  bulletin, today's airings and what came in; for anyone who sees the station. Who holds
  `bulletins.edit` uploads a file as the feed's newest bulletin, right under how the feed
  stands (`Upload`: a `FileDrop` that sends the file as soon as it is dropped or chosen,
  `sendFile`: the raw bytes, never read into the page; it says when the next airing is and,
  while its deadline is ahead, by when to upload), and has a source fetched now where Tinbox
  fetches one; nobody else is shown either. The API judges everything (what is fresh, how an airing
  stands, what a file holds); the screen's words are in `src/lib/bulletin-words.ts`, told on
  the API's `now` and asked again every half minute, and they are the alerts' words: a
  bulletin is "fresh", a slot is "skipped". A feed's light is a warning when its next airing
  is late or its source keeps failing (`feedLight`), as both alerts are warnings. Without
  `feed` the page opens on the first feed that needs somebody (`chosenFeed`) and stays with
  it while it is open (`Feeds` keeps where it opened): which feed needs somebody changes
  under the eyes of who is dealing with it. An airing names its bulletin by when it came in,
  if the page has read it (`bulletinOf`: the newest and the last twenty; none for an airing
  that still waits). Where a source is read from is programming: the bulletins reply tells
  only its kind, and the page shows it nowhere but in the form that changes the feed.
- Making and changing a feed (`src/routes/feed-form.tsx`, `src/lib/feed-form-words.ts`), on
  the Bulletins page for who holds `programming.edit` at the station; nobody else is shown a
  button, and only for them the feeds' settings are asked (`feedsQuery`, the API's `feeds`,
  which says where a source is read from). "New feed" opens the form in a panel of its own,
  a feed's "Change" in place of its panels, "Put away" asks first at the top of the feed
  (`awayFeedWords`: the clocks that still have a place for it, `clocksWith`), and the feeds
  that are put away are listed below the others with "Bring back"; one of those is open at a
  time, and choosing another feed leaves it (`Open` of `bulletins.tsx`). The form is text
  until it is checked (`TypedFeed`, `feedProblems`: only the fields of the chosen source
  count): a name, a kind, what a bulletin usually takes (`spanOf`: `3:00` or minutes alone;
  0 is allowed and said to leave the feed out of the hours), the tunes it opens and closes
  with (`TuneField` of `break-type-form.tsx`), where its bulletins come from (people send
  them in, a web address, or an FTP server with its port, file, name and whether to insist
  on encryption), how often Tinbox reads it, what counts as fresh, how long before it airs a
  bulletin has to be in, and what plays without a fresh one (the slot is skipped, the last
  bulletin, or an item of the library, which has to be chosen). A password is a secret: it
  is typed unseen, sent and never comes back, so a form to change a feed starts without one
  and says what becomes of the one that is kept (`passwordStanding`, `passwordHint`: kept
  while the server and the name stay, not sent to another place, forgotten when asked). The
  calls that carry one are `mutate()` with nothing, and what is sent is read inside
  `mutationFn`. A new feed is sent whole (`newFeedOf`), a change only what differs
  (`feedChange`; nothing differs: nothing is sent), and the form says when Tinbox starts
  over with the source (`startsOver`). What the API refuses for a field is said at that
  field (`feedRefusedWords`), a name another feed has at the name (`nameRefused`). There is
  no delete on the screen. A feed that is put away is not read, is not listed with the
  bulletins and gets no bulletin to the box, but its place in a clock is still planned.
- A station's settings (`src/routes/settings.tsx`, `.../settings`, in the menu only for who
  holds `boxes.manage`, `monitoring.manage` or `audit.view`; everybody else is told so and led
  to the devices). The settings have pages (`Tabs`, each shown to who holds what it needs): the
  boxes, `.../settings/streams`, `.../settings/devices`, `.../settings/alerts`,
  `.../settings/people` and `.../settings/changes`. A page is a file of its own (`settings-streams.tsx`,
  `settings-devices.tsx`, `settings-alerts.tsx`, `settings-people.tsx`, `settings-changes.tsx`) inside
  `SettingsScreen`, which names the permission the page needs (at the station, or
  `of="organisation"` for what the stations share) and shows the page, or whose it is: the
  page's own words (`refused`), else that the settings are an admin's. Its first page is
  the boxes: add one, rename it, say which one is on air, give a new code, take its access
  away. The API decides what a change does; the words around it are in
  `src/lib/box-words.ts`: where a box stands between being made and playing (`setupWords`),
  what may be done to it (`actsOf`; nothing to one that is shut out, which is listed last),
  and what is asked before each change the station counts on (`askWords`: putting a box on
  air names who stands by, taking access away says it is for good). There is no dialog in
  Grid: a question opens inside the box's own entry, one at a time. An enrolment code is in
  the answer that made it and nowhere after. The mutation hands it to the screen from inside
  `mutationFn` and returns only the box, so nothing TanStack Query keeps ever holds a code;
  the screen keeps it in `useState` until it is closed, and never in the browser's storage.
  While it shows, the panel follows its box (`codeStanding`): once a machine has enrolled it
  says so instead of the code, which is how the person at the machine knows it worked, and a
  code that ran out or was replaced is not shown as if it were good. Next to the code stand
  the steps at the box's own screen (`enrolSteps(name)`: Enter, then the code; a machine that
  is a box already wants the word `enrol` first) and this site's own address
  (`window.location.origin`), for a machine whose disk was built without one.
  The streams page adds a public stream by its address, changes its name or address, has it
  listened to now and ends the listening (after being asked). The API judges an address; the
  screen says before sending what shows without asking (`src/lib/stream-words.ts`: no name, no
  http(s), a name and password in it), and puts the API's own words under the field
  (`issueWords(error, "url")`: where an address lies only the API knows) until something
  else is typed. A stream that was just added or got another address is listened to at once,
  so that whoever typed the address sees whether it works; a stream's state is said in the
  Devices screen's words (`streamWords`). The alerts page is who is told: one choice per
  person who can see the station (not told, errors, warnings and errors), saved together
  (`src/lib/recipient-words.ts`). While nobody is chosen the API tells the organisation's
  owners and the station's admins, so the form starts from who is told as things stand
  (`choicesOf`), says so (`defaultWords`), and says that choosing nobody gives the choice
  back to them (`savingWords`): nobody told at all cannot be.
  The devices page adds a studio device by its name, its model (a driver of the API's
  `drivers`, which says what to switch on at the device and what the box reads), its IP
  address and its community, changes it and ends the reading (after being asked). The form is
  text until it is checked (`TypedDevice`, `deviceProblems` of `src/lib/device-words.ts`: what
  shows at a glance); which address a device can have and what a community may look like is
  the API's to say, in its own words under the field (`issueWords` for `host` and
  `community`). A community is a secret: it is typed, sent and never comes back, so a form to
  change a device starts without one and an empty one keeps what is stored (`deviceChange`
  sends only what differs). The calls that carry one are `mutate()` with nothing, and what is
  sent is read inside `mutationFn`: nothing TanStack Query keeps of a call ever holds a
  community, and the form forgets it once the device is saved. A device nothing is known of
  says who would read it (`unreadWords`: the box on air once a machine has enrolled as it, or
  that there is none).
  The people page is the organisation's and its owners' (`org.manage` of `home.permissions`),
  the same at every station, as the library is: everyone in the organisation with what they
  may do, the invitations that are out, and a form to invite somebody
  (`src/api/people.ts`, `src/lib/people-words.ts`). Somebody is an owner or a member
  (`SegmentedControl`), and a member holds roles station by station, several at one station if
  need be (a `CheckField` per role in a `fieldset` per station). The API replaces all of a
  member's roles at once, so the form holds every role and sends them all (`sentOf`: none for
  an owner, who needs none; a role at a station the page does not know is sent back as it
  was). Roles are offered at the stations that are not put away, and at one that is while the
  person still holds a role there. What a change means is said before it is saved
  (`changeNotes`), the organisation's only owner cannot be made a member (`changeProblem`; the
  API refuses it too, `last_owner`), and nobody removes themselves: another owner does. An
  invitation of a member without a role is not sent (`inviteProblem`: they would see nothing);
  whether an address is one, and that its person is in already, the API says, under the field
  (`emailSaid`). One invitation is out per address: "Send again" invites the address anew as
  what the invitation said (`againOf`), which ends the earlier link. After any change
  everything read about the organisation is asked again, the organisation itself first
  (`usePeopleChanged`): who gave up being an owner has lost the page before anything on it is
  asked again.
- Who changed what (`src/routes/settings-changes.tsx`,
  `.../settings/changes?of=&kind=&by=&thing=&before=`), the last page of the settings, for who
  holds `audit.view` at the station (its admins): the station's audit trail, the newest change
  first, fifty at a time (`trailQuery`, the API's `audit`). The organisation's owners
  (`org.manage`) also read the whole organisation's there (`of=organisation`: every station's
  changes and those to what the stations share, each with where it was made); in anybody
  else's address it asks for nothing (`trailAskedOf`). The address says what the trail is kept
  to: a kind of thing (`TRAIL_KINDS` of `src/lib/trail-words.ts`: the API's entity types in
  groups a person knows, the shared ones only for the whole organisation), one thing (`thing`,
  its id) and who did it (`by`); `before` is the page after another (the API's `next`). The
  page only reads. The API keeps the trail and names what its entries point at; the page puts
  words to an entry: who it was (`whoWords`: a person, a box, "Tinbox" for a job; who left
  keeps their name), what they did (`whatWords`: a sentence per action, `SAID`; another name,
  putting away and bringing back, a box put on air, a campaign cancelled, an entry replaced
  or locked are said as what they are; an action without words of its own is still said to
  be a change), and, in a row that opens under the entry, what exactly is different
  (`changesOf`: for a change only the fields that differ, each with what it was; for
  something new what it started with; for something removed what it was). A recorded value
  is said for people (`valueWords`: an id by what it names now or as something that is gone,
  a moment and a day on the station's clock, a length, minutes, seconds, a percentage by the
  field's name, a list with what repeats counted, a small list of records spelled out and a
  long one counted). A field that holds only an id nobody knows by a name is left out, and so
  is the generator's record of a pick (the Schedule's "Why" says that). An open row leads to
  all changes to its thing and to everything its person did. In a narrow box who and when
  stand under what was done (`WIDE`, a container query). A new action gets a line in `SAID`
  and a new kind of thing a place in `TRAIL_KINDS`: `api.test.ts` fails for a change the
  tests make that has neither.
- Everything under `authedRoute` needs someone signed in: nobody is sent to `/sign-in?next=...`
  and led back afterwards. `next` is written by anyone, so only `safeNext()` (`src/lib/next.ts`)
  decides where it leads: a path of this app, never another site. `orgRoute` finds the
  organisation among the member's own and answers "does not exist" for any other, as the API does.
- The API is read through `src/api/`: `createApi(fetcher)` gives `get`, `send` and `sendFile` (a file as it is, its name in `x-file-name`), and every
  reply goes through a Zod schema of the web app's own (`src/api/<what>.ts`). A reply the schema
  does not know is an `ApiError` (`unreadable_reply`), like a refusal (the API's `code` and
  words) and no answer at all (`unreachable`, status 0). A screen shows `errorWords(error)`, never
  an exception's or the browser's own text.
- What was read is kept by TanStack Query (`src/app/queries.ts`, one `queryOptions` per
  question). A station's light is asked again every ten seconds (`LIVE_EVERY_MS`). An answer
  that says the session has ended (401) reaches `main.tsx`, which forgets everything and asks to
  sign in again with the way back; "who is signed in?" (`meQuery`) is the one question where
  "nobody" is an answer. Signing in, signing out and accepting an invitation call
  `queryClient.clear()`: what was read belongs to somebody else.
- A timer belongs to a hook that takes it away (`useNow`); the look, the language and the organisation looked
  at last are the only things kept in the browser (`localStorage`), never anything of a session.
- Tests. `src/api/api.test.ts` runs the web app's own reading of the API against the real API
  in process (`createTestApp()` of `@tinbox/api/testing`, a pretend browser with a cookie jar in
  `src/testing/browser.ts`, one small organisation in `src/testing/scene.ts`): an API reply that
  changes shape fails there. Pure helpers are tested next to them (`lib.test.ts`, `app.test.ts`).
  The scene's hour arranged by hand (`addProgramme`) must not depend on what the generator
  picked: putting an item where it stands already changes nothing, so a place that happens to
  hold the very song takes another one first, and every song of that hour is a person's.
- Browser tests: `bun run e2e` builds the app and runs `e2e/*.e2e.ts` with Playwright in
  Chromium against `e2e/serve.ts`: the built app and the real API behind one address, on a test
  database. `/__test/...` there lets a test read a mail, let the box fall silent, give the first
  station a stream and a UPS (`studio`), cut its power (`power?is=out|back`), say what every
  stream sounds like to who listens next (`stream?is=sound|silent|down`, eleven seconds
  later: a stream is not listened to twice within ten), have a machine
  enrol with a code read off the settings (`enrol?code=`, `machineEnrols` of the scene), or
  have its box play an hour (`on-air?at=<seconds into the hour>`: a library, a schedule and what the box
  says of it, from `addProgramme` and `boxPlaysTo` of the scene; `quiet` lets a minute pass
  without the box; `programme` makes the library and the schedule alone and answers the hour
  that starts next, `now` the API's time; `library` gives the library a day part and an
  attribute to choose from, `addLibraryChoices`; `ads` gives the station clients, campaigns and a
  second break in its clock, `addAds`, and answers the first day without a schedule; its
  campaigns beyond the first five play on no weekday of the story's week, and its last four
  clients are heard at the second station or nowhere, so the days the breaks tests count
  stay as they are; `setup` gives the station two break types more, `addBreakSetup`: one
  another planner fills, with a closing tune without audio, and one put away, neither in a
  clock, so no hour changes; `bulletins` gives the station a weather feed that Tinbox reads itself,
  `addBulletins`, plans the hours to come anew and goes to five to the hour, when the watch
  finds the weather late; `source?gives=new|same|down|page` says what every feed's source has
  for who reads it next, eleven seconds later; `watch` has the watch look at the bulletins
  again; `reports` has the box play again after an hour off the air,
  `boxPlaysAfterAnOutage`: the clock goes to twelve past the hour after that one, where the
  play log reaches past an hour none of whose spots it has, so they were missed); nothing
  deployed has those paths. The API's clock is the
  tests' own: `makeScene` moves it to the next Monday at nine in the morning at the first
  station (`untilTheStory`), so the story never crosses a midnight at whatever hour the tests
  run, a week that differs by weekday reads the same on every run, and it stands still until a
  test moves it. The browser's clock is put there before every test and after every
  step that moves time (`clockStandsAt`, `happens`: `page.clock.setFixedTime`), or a screen
  that reads today from the browser would be on another day than the API. The on-air tests
  move the clock into the next hour and come late; the log tests read what they left (they
  cannot ask the box to play that hour again), and one more comes after `reports`, for the gap
  the outage leaves, and one for what the quality page makes of it (it holds no count of the
  bulletins that are missing: the silent hour has the weather only when the bulletins tests
  ran before); the search test reads that first hour too, before the ads tests give the
  station more spots; the test of why a song was picked gives the first station a title
  separation and takes it back, and leaves a song placed by hand in the sixth hour after
  the one the story arranges; the ads tests come after the on-air ones, because
  from `ads` on every screen of the station's hours shows spots. The wall's tests only read:
  two stand among the on-air ones and read the same hour (the first checks that nothing
  reaches past a window of 1920 by 1080 and of 1280 by 720, `pastTheWindow`: nobody scrolls a
  wall; the second comes after the box went unheard), and a third comes right after the
  settings test of the studio devices, which asks for `studio`: there the stream was heard
  and the UPS read in the minute the wall shows. None of them asks for `studio` itself: a
  stream that was just listened to is not "unknown" to the settings test of the streams, and
  a stream is not listened to twice within ten seconds. A date a test reads on a
  screen is told from the story's today (`dayPlus`, `dateSaid`), never written out: the story
  starts on whichever Monday comes next. The tests share one organisation and run in order. Each screen is kept as a picture
  under `e2e/shots/` (CI uploads them as `screens`). The files are named
  `.e2e.ts` so that `bun test` leaves them alone. A new screen gets a test and a picture there.
  Keep the scene under three boxes: from three on, the watch takes a silence of all boxes for
  its own trouble and calls none silent. Only boxes with a machine that are not shut out
  count; the settings tests come late, enrol one more and take its access away again. The
  test of the Changes page comes after them and reads what they left in the trail; an entry's
  time is the database's clock, not the story's, so no test reads one (a cell that also holds
  what a narrow box shows is read with `useInnerText`). The
  bulletins tests come late: from `bulletins` on the clock has another place and the
  station an alert, and the watch has looked at a box that has long been quiet. The reports
  tests come last of all, since `reports` takes the day two hours on. What a week holds reads
  the same on every run; what a month holds does not (the story's Monday lies anywhere in
  it), so a test of the proof of play checks what happened on the story's day, never a
  month's sums.
- `bun run dev:web` (port 5173; `/api` is passed on to `bun run dev:api` on port 8080, whose
  `PUBLIC_URL` must be `http://localhost:5173`), `bun run --filter @tinbox/web build`. Locally
  Chromium comes with `bun run --filter @tinbox/web e2e:browser`.

## www

- Tinbox's own website: what it does, its prices, that it is open source, and a waitlist.
  Static pages, written by `scripts/build.ts` from React (`src/render.tsx`, `renderToStaticMarkup`)
  into `dist/`, which any static host can hand out; Vite builds only the style sheet (Tailwind
  on Grid, as the app) and one small script (`src/client.ts`). Nothing on a page needs the script.
- The home page is a story, not a list of features (`src/pages/home.tsx`): the PC in the
  corner every small station knows, then one day with Tinbox by the clock (`DAY`: each feature
  at the hour it does its work, with its picture), what is left for the station itself, the
  name, moving over, the price, the waitlist. It says only what the code does today: read the
  code before you write a sentence that promises something, and change the sentence when the
  code changes.
- Styling: Grid, as the app, with the site's own scale for what is larger than the app ever
  is (`site` of `@tinbox/ui/tokens`: `text-site-hero|heading|price|lead|text`,
  `py-site-section`, `max-w-site-page|text`). What the site adds in `src/site.css` uses Grid's
  variables only. The favicon is made from the tokens at build time.
- Languages: one file per language in `src/locales/` (`en.ts` is the source and its shape is
  `Messages`, so a missing sentence fails the type check), listed in `LOCALES` of
  `src/locales/index.ts` with its code, its tag and `appLang`: the language the app's pictures
  are shown in (the app's own where it speaks it, else English). A new language is a copy of
  `en.ts`, translated, and one line there; every page is then made in it, with `hreflang`
  between all of them, and `site.test.ts` checks that it says everything the English says,
  with the same `{names}` to fill, and has not copied the English. The English and the Dutch
  keep to the app's glossary (`apps/web/src/lib/glossary.ts`). Prices are numbers in
  `src/pricing.ts`, written per language by `Intl` (`euros`). Addresses are
  `/<code>/<page>/` (`PAGE_PATHS` of `src/pages/site.ts`); `/` sends a browser to its language.
- Pictures of the app: never drawn by hand. `MEDIA` of `src/media.ts` names each, a picture
  or a clip; `media/media.e2e.ts` takes them all from the real app, with the browser tests'
  server and story (`apps/web/e2e/serve.ts`), in every `appLang` and in light and dark, into
  `public/media/<lang>/<name>-<theme>.png|.webm`, and `scripts/media.ts` writes their sizes
  to `public/media/media.json`. A clip is filmed from Chromium's own frames (`media/film.ts`,
  the DevTools screencast, put together by ffmpeg as VP9) and its picture is its first frame;
  while it films a screen that counts down, the API's clock moves with the browser's
  (`/__test/advance`). After a screen changes: `bun run --filter @tinbox/www media`, look at
  the pictures, commit them. A page shows the light or dark one as the reader's system has
  it (`<picture>`; a clip's script picks the same).
- The waitlist is a plain form post to the API's `/site/v1/waitlist` (`TINBOX_API_URL` at
  build time), which answers with the site's `waitlist/thanks|check|later/` page in the
  form's language; those pages are `noindex`. A field nobody sees (`website`) catches the
  programs that fill in everything.
- The country of the waitlist is any of `COUNTRY_CODES` (`src/countries.ts`: ISO 3166-1 and
  Kosovo), named in the page's language by `Intl` (`countriesIn`), never in a language file.
  The page sends a plain list; the script makes it a field to type in with the browser's own
  suggestions and autofill, which still sends the code (`countryField` of `client.ts`,
  `countryTyped` of `src/country-match.ts`).
- `TINBOX_SITE_URL` at build time is where the site will be (canonical addresses, hreflang,
  the sitemap). `bun run --filter @tinbox/www dev` builds it again on every change and serves
  it on port 4700.

## api

- Hono on Bun. `src/app.ts` builds the app from `AppDeps` (database, auth, mailer, clock, the
  device drivers, and what bulletins need: media store, analyser, secret box, source fetcher,
  scratch folder) with no I/O
  at import; tests call `app.request()`. `src/server.ts` is the only file that listens. It needs
  `TINBOX_MEDIA_ROOT`, `TINBOX_SECRET_KEY` and the analyser (`.env.example`).
- The web app behind the API's own address (`src/web-pages.ts`, `deps.pages`): wherever
  Tinbox is deployed, the API hands out the built app itself (`TINBOX_WEB_DIST`, which the
  image sets), because people, the session cookie and the check of where a request comes from
  know one address. Everything that is not the API's own (`isPagePath`: not `/api`, `/box`,
  `/health`) is the app's: an address with a file's ending is that file or a 404, every other
  one the app's page, whose router reads the address. Files under `/assets/` carry a hash in
  their name and are kept by a browser for good; the page is asked for anew each time, so a
  release shows at the next visit. Nothing outside the folder is handed out, however the
  address spells it and wherever a link inside it leads. Every answer says what a browser may
  load on a page (`contentSecurityPolicy` of `app.ts`: only what comes from Tinbox's own
  address and, where uploads go to a bucket, sending to that bucket; no script written into a
  page) and that no site may frame it. A new thing a page
  loads from elsewhere needs a line there; the browser tests run through the same handler
  (`e2e/serve.ts`) and fail on anything the policy blocks. Development is unchanged: Vite
  serves the app and passes `/api` on.
- Mail (`src/mailer.ts`): one `Mailer` for the API, the watch and the operator's scripts.
  With `RESEND_API_KEY` and `TINBOX_MAIL_FROM` (both, or neither; either alone stops the start)
  mail goes out through Resend's API (`resendMailer`, `mailerFor`, `mailerFromEnv` for a
  script); without them it is printed to the log (`consoleMailer`). A mail Resend refuses
  throws with Resend's status and reason, any address in it taken out. A mail may carry a
  `key` (an alert's notice: `notice-<id>`), sent as Resend's idempotency key, so a notice
  handed over twice arrives once. Tests use `memoryMailer`; nothing in a test reaches Resend.
- `/health` answers `{ ok: true }`, and which commit runs where a build says so
  (`TINBOX_REVISION`, set by the image): a release reads it to see that it is the one answering.
- Paths: `/api/auth/*` (Better Auth: sign-in, sessions, password reset), `/api/me`,
  `/api/orgs/:orgId/...` (everything of one organisation; `.../library` is its library),
  `/api/invitations/:token`, `/box/v1` for boxes (`BOX_API_PREFIX`), and `/site/v1` for the
  website (`SITE_API_PREFIX`).
- The website's waitlist (`routes/site.ts`): `POST /site/v1/waitlist` takes a plain form
  (no script, so no CORS) from the website's own origin only (`TINBOX_SITE_URL`,
  `deps.siteUrl`; without it the path is not found), outside `/api`, whose CSRF check takes
  forms only from the app. It keeps the address in lower case in `waitlist` (one row per
  address, a system table: no organisation), and answers 303 to the website's
  `<language>/waitlist/thanks/` (also for an address already on the list and for a program
  that filled the hidden `website` field), `check/` (not an address) or `later/` (more than
  `WAITLIST_PER_MINUTE` asks this minute, from everyone together).
- The library (`routes/library.ts`, `services/library.ts`) is the organisation's: `items`
  (`q`, `kind`, `categoryId` with what lies below it, `audio`, `fault`, `archived`, `sort`,
  fifty at a time), `items/:itemId`, `audio-check` (live items without audio, not analysed,
  sharing a file, `withFault`, and per fault), `categories`, `artists`, `day-parts`,
  `attributes`. An item says its time on air (`lengthMs`: by its cue points, else its file,
  and never past the end of its file, as a box plays it, `airTimeMs`) and its `audio` with how the file is coded (`format`, read from the stored
  analysis; null for a measurement that does not say). Reading needs `library.view` (a role at
  any station), changing `library.edit`. `files/:fileId/waveform` is a file's sound for a
  screen (the analyser's `Waveform`; 404 for a file measured before there were waveforms) and
  `files/:fileId/sound` the file itself (`services/media.ts`): `Range: bytes=N-` or `N-M`
  answers 206, never more than `SOUND_PART_BYTES` (4 MiB) a reply, so Cloud Run's 32 MiB
  limit holds; past the end 416; with its length, so a browser can jump in it.
- An item's audio is sent in with `PUT items/:itemId/audio?cues=keep|measure` (the raw bytes,
  name in `x-file-name`, 1 GB at most; `services/item-audio.ts`): measured and stored like any
  file of the library (`takeFile`), then the item plays it. A file without audio or with nothing
  to hear is refused (`not_audio`) and not stored; the file the item plays already changes
  nothing (`changed: false`). Cue points follow `cuesForFile`: kept as an analysis keeps them,
  or the file's own with `cues=measure`. A body sent as a file is read with `saveBody` and
  `sentName` (`upload.ts`), for bulletins too.
- Where Tinbox is deployed a request over 32 MiB never reaches the API (Cloud Run), so an
  item's audio can go to the media bucket directly (`deps.uploads`, `DirectUploads` of
  `@tinbox/media`, set when `TINBOX_MEDIA_BUCKET` names the bucket mounted at
  `TINBOX_MEDIA_ROOT`). `POST items/:itemId/audio/upload` (`{ bytes }`) opens a resumable
  upload of `uploads/<org>/<random>` for the page's own origin and answers its address
  (`sendTo`) and a ticket (`upload`: what was opened, sealed by the secret box to the
  organisation and the item, for a week); without a bucket both are null. `POST
  items/:itemId/audio/uploaded?cues=` (`{ upload, name }`) opens the ticket (another item's,
  another organisation's or an old one is `not_an_upload`), finds the object whole through
  the mount (`not_sent` until it is), takes it in as `PUT .../audio` does (`takeAudio`) and
  removes it, also when it is refused. The address is the permission: nothing is signed with
  a key, and the API needs no right beyond writing objects. Every page's policy names the
  bucket's address (`contentSecurityPolicy(deps.uploads?.origin)`). `createTestApp({
  directUploads: true })` puts a stand-in bucket behind it (`standInBucket` of
  `@tinbox/media/testing`).
- An item whose time on air changes, or that is put away or brought back, is followed by what
  the stations planned with it (`followItem`, `services/item-follow.ts`, in the transaction of
  the change): its campaigns are planned again, the hours to come that play it take its length
  (`syncItemEntries`) and so do the breaks that hold it or that it opens or closes, and the
  bulletins of a feed it opens or closes (`syncFeedEntries`). Hours that have started stay.
  A new way to change an item's length or standing must call it too.
- A station's programming lives under `/api/orgs/:orgId/stations/:stationId`: `clocks`, `feeds`,
  `break-types`, `day-templates`, `week`, `special-days`, `rules` (`routes/programming.ts`) and
  `schedule` (`routes/schedule.ts`: read days, `generate`, `hours/:id/regenerate`,
  `hours/:id/entries`, `entries/:id`). `requireStation` puts the station (id and time zone) in `c.get("station")`.
  Reading needs `station.view`, changing `programming.edit`.
- `GET .../programme` (`services/programme-view.ts`) is all of it in one reply, for a screen
  that shows what a station sounds like: the clocks, day templates, week, special days from
  today on and rules, with what the clocks point at: `items` (the ones a clock names, with
  their length and why one cannot play, `notPlayable`), `feeds` and `breakTypes` with the
  length the generator counts with (`programmeOf`: a feed's jingles and its bulletin, a
  break's jingles and what it usually holds), `categories`, and `pools`: per set of
  categories a slot names (`poolKey`), how many items it picks from and their usual length
  (`poolSizes` of `@tinbox/scheduler` over the library the generator loads). A break type
  (every one of the station, also one no clock names and one put away) also says what a
  break of it may hold (`maxSpots`, `maxMs`, `positions`), what its spots usually take
  without the tunes (`expectedMs`, the station's own figure, for the form that changes it),
  the tunes it opens and closes with
  (`opensWith`, `closesWith`: the item, its title, the length the break is planned with and
  why it cannot play; they are not among `items`, which stay what the clocks name) and the
  ad source that fills it (`adSourceId`; `adSources` names the station's sources with their
  format). `readProgramme` reads the rows once for both the generator's `Programme` and this
  view. `GET .../programme/pool?categories=<ids, with commas>` (`poolView`) counts one more
  such pool, for a set of categories no clock names yet: the form that makes a clock asks it,
  so that a new slot is sketched as the generator would fill it. One to twenty categories,
  each once; a category that does not exist counts nothing.
- A day template is removed only when nothing plays it: the week or a special day from the
  station's today on still naming it answers 409 `in_use`. The special days that are over go
  with it (`deleteDayTemplate`): `programme` does not list them, so nobody could take them
  out first.
- The schedule service (`services/schedule.ts`) loads the library, clocks and history, calls
  `generate()` from `@tinbox/scheduler` and stores the hours. It never changes an hour that has
  started, takes one change at a time per station (advisory lock), keeps locked entries when an
  hour is generated again, and after any change lays out the hours that follow (`flowOn`).
  A person changes an hour entry by entry: `PATCH entries/:id` puts another item in an entry
  (which locks it), locks and unlocks it, or moves it (`after`: the entry of its hour it comes
  after, null to stand first); `POST hours/:hourId/entries` adds an item after an entry
  (`addEntry`: it fills no place of the clock, so its `element` is null; it follows on, is a
  person's own and locked); `DELETE entries/:id` takes an item out. Only an item is a
  person's to move or take out, and not one that starts at a time the clock sets (409
  `fixed_start`): a bulletin and a break are filled by their own pages. An hour holds
  `MAX_HOUR_ENTRIES` at most (409 `hour_full`). No two entries share a place, not even on the
  way: `putInOrder` has them all step aside first. Generating an hour again goes by its clock:
  what was taken out is picked anew, what was moved goes back to the place of the clock it
  fills (with its item when it is locked), and what was added stays only when it is locked,
  after the entry of the clock it stood after (`added` of the generator's request).
  Planned entries count as plays for the rotation until the box reports what really aired.
  A reply (`ScheduleJson`) carries what its hours point at, so that a screen asks once: `items`
  (also one a warning names; with the item's own `categoryIds`), `clocks`, `feeds`,
  `breakTypes` and `categories` by id, and `problems`: the planned items that cannot play, by
  the judgement a day log is made with (`notPlayable`). A change by hand lays the hour out
  again but leaves its stored `warnings` as the generator wrote them.
  A pick's entry says why it is there (`why`, `WhyJson`: the generator's `Why` as it was
  stored, read through `whyJson`): `pool`, `rank`, `lastPlayedAt` (stored as the generator's
  number, said as the wire says a moment), `broken`, `passedOver` (each with the `rule` that
  stopped it), `passedOverMore`, `nextInLine` and `fitted`. The items it names are among the
  reply's `items`. An entry nobody picked from a rotation says null.
- Ads. The organisation's sectors, advertisers, spots and campaigns are under
  `/api/orgs/:orgId/ads` (`routes/ads.ts`, `services/ads.ts`); a station's breaks, placements and
  ad sources under `.../stations/:stationId/ads` (`routes/station-ads.ts`): `breaks`, `plan`,
  `placements`, `sources`, and `sources/:id/days/:day` for a planner's daily file (the raw bytes).
  A day's `problems` name the client of a spot the library does not know only for who holds
  `ads.view` (`withoutClients` of `services/ad-sources.ts`).
  Seeing clients needs `ads.view`, saving them `ads.edit` plus `ads.plan` at every station a
  campaign plays on; ad sources need `programming.edit`. A spot (`PUT spots/:itemId`) is a
  library item of kind spot or promo; one that a campaign names stays its advertiser's
  (409 `in_use` for another advertiser, as for taking it away). Anyone who sees the station sees its
  breaks, without the clients' names. The breaks reply (`readBreaks` of
  `services/ad-breaks.ts`) carries what its breaks point at, so that a screen asks once:
  `breakTypes` (name and the tunes a break opens and closes with), `sources`, `items`, and
  `problems` (the placed items that cannot play, `notPlayable`), and only with `ads.view`
  `campaigns`, `advertisers` (with `sectorId`) and `sectors`. A break says `plannedAt`: when
  its hour's schedule has it go on air, null without a schedule and for a break that does
  not play.
- `services/ad-plan.ts` plans (`planAds`): one `planDay()` per day from today to 400 days ahead,
  seeded by station and day, so planning again with nothing changed changes nothing. Kept are spots
  in hours that started and spots a person locked or placed. A stored hour's breaks are its own
  break entries; an hour without a schedule takes them from its clock (`breaksOfHour`).
  `services/programme.ts` loads the clocks, templates and break types for both services.
- Spots by hand (`services/ad-breaks.ts`): `POST placements` puts a spot or a promo in a break
  whose hour has not started and that no ad source fills, locked; `PATCH placements/:id` moves
  one (which locks it) or locks and unlocks it; `DELETE` takes out what a person put in (a
  campaign's play is 409 `planned_by_campaign`). A `position` is the place the spot takes: what
  stood there and after it moves one place on (`makeRoomAt`), since the planner seats what
  people hold first, each at the place it has; a place past the end is the last. A play for a
  campaign (`campaignId`) is taken only where the planner would keep it (`stillRuns` of
  `planAds`): the campaign has a rule at this station, runs that day and plays the spot on
  it, else 409 `not_in_campaign`. Such a play has no rule, so it comes on top of what the
  rules ask for. Every refusal is a 409 with words for people (`REFUSALS` of the route).
- A break is as long as its spots plus the break type's jingles; without spots it does not play
  (a `reserve` entry of 0 ms). Only a break fed by an ad source whose file for the day has not
  arrived keeps its expected length. Ads are planned before an hour is generated, so the music
  fills what is left; when ads change later, the stored hours are laid out again, not generated
  again (`syncBreaks`, revision + 1).
- Whatever moves breaks or spots replans (`replanAds`): a campaign, an advertiser's sector, a
  spot's voice, a clock, break type, day template, the week, a special day, an ad source's mapping,
  a placement. A new such change must call it too, or the breaks go stale.
- Ads reports (`services/ad-reports.ts`). `.../stations/:stationId/ads/reports/proof` sets the
  planned spots of a period (a year at most) against the `play` table, per advertiser, campaign
  and spot; `lines=true` adds every line, `format=csv` answers with them as a file (`csv.ts`,
  the station's own time). A spot is `aired`, `missed` (the play log reaches past its hour and
  does not have it), `pending` (the log does not reach its hour yet) or `unplanned` (on air
  without a plan, as everything was before Tinbox planned the station; it goes to the campaign
  that runs the spot that day). A break type's opening and closing tunes are no ads. It names
  clients: `ads.view`. `.../ads/reports/fill` counts breaks, spots and what is free under the
  break types' limits, by type, hour of day and day, for anyone who sees the station.
  `/api/orgs/:orgId/ads/reports/renewals` lists campaigns that end soon (or just ended, with
  `endedDays`) with what the client has after: `ads.view`.
- OnAir Spots' clients and campaigns come in with `scripts/import-onair-spots.ts`
  (`services/import-spots.ts`): `importSpots` from `@tinbox/importer-caliope` plus `replanAds` for
  the days it changed (and `syncBreaksFrom` when break types got jingles), in one transaction.
  The API depends on the importer, never the other way.
- Bulletins. A feed's settings are programming (`feeds`, `programming.edit`): its `source`, a
  `password` (write-only: replies say `hasPassword`), `checkEveryMin`, `freshRule` + `maxAgeMin`,
  `leadMin`, `fallback` + `fallbackItemId`. Only who may edit the programming sees where a source
  is read from; everyone else sees its kind. A password stays only while the server and account
  stay (`samePlace`). A feed that takes another length (`expectedMs`, or another tune to open
  or close with) gives the bulletins of the hours to come that length and lays those hours
  out again (`syncFeedEntries` of `services/schedule.ts`); hours that have started stay.
  What happens every day is under `.../stations/:stationId/bulletins`
  (`routes/bulletins.ts`, `services/bulletins.ts`): `GET` how every feed stands (newest edition,
  last look at the source, next airing, the airings of up to 7 days, alerts), `GET
  :feedId/editions`, `PUT :feedId/edition` (the raw bytes, name in `x-file-name`) and `POST
  :feedId/check` (read the source now). The last two need `bulletins.edit` (admin, programmer,
  bulletin editor). Airings come from the stored hours where there are any, else from the clock;
  an hour that ended without a schedule has none, because nothing that was planned played in it.
  An edition says who sent it in by id and name (`uploadedBy`, as an alert says who saw it);
  the audit trail keeps the id.
  An upload is streamed to the scratch folder, never held in memory.
- Playout: what a station's boxes are given, under `.../stations/:stationId/playout`
  (`routes/playout.ts`, `services/playout.ts`). `GET` is the overview (settings, the days with
  their version and problems, the emergency list, the newest bulletins, how many files and
  bytes a box must hold), `GET days/:day` one day's log with its files, `GET`/`PUT settings` the
  loudness target, peak ceiling and emergency category (`programming.edit`, audited). There is no
  publish step: `publishDays` builds today and the six days after it (`PLAYOUT_DAYS`) from what
  the database says now, every time it is asked, and stores a day under the next version only
  when its content changed (hash of `stableJson`; one asker at a time per station). A day asked
  for by its date is made again from yesterday on; an older or later one answers with what was
  stored, or 404. `stationStock` is everything a box needs in one call; the manifest of
  `/box/v1` is made from it. Whatever a log depends on must be read in `buildDays`, or a change
  to it never reaches a box. `loadItems` reads whether an item is put away with its cue points
  and its file: such an item is in no log from the next asking on (reason `archived`), and
  `notPlayable` says so to the schedule, the breaks, the clocks and On air.
- Boxes, for people: `.../stations/:stationId/boxes` (`routes/boxes.ts`, `services/boxes.ts`).
  `GET` lists them (`station.view`); `POST` makes one and answers with its enrolment code, once;
  `PATCH :boxId` renames it or changes its role; `POST :boxId/code` gives a new code; `DELETE
  :boxId` takes its access away for good (the row and what it reported stay; changing it after
  that is 409 `box_revoked`). All changes need `boxes.manage` (admin) and are audited, never
  with a code or a key. A station's first box is on air, later ones stand by; putting one on
  air makes the other stand by. A code is 15 letters out of `BCDFGHJKLNPRSTVX`, shown as three
  groups of five: the keys that sit in the same place on QWERTY, AZERTY and QWERTZ keyboards,
  without the vowels, because a box reads every keyboard as a US one. Only the letters typed
  count, in either case; whatever else is among them is passed over. A code works once and for
  24 hours, and only its hash is kept.
- Boxes, for boxes: `/box/v1` (`routes/box.ts`, the same service), spoken in the contract's
  messages. Open: `POST /enrol`, `/challenge`, `/token`. With `Authorization: Bearer <token>`:
  `GET /manifest` (an `ETag`; `If-None-Match` answers 304), `GET /days/:day` (the log as the
  manifest last listed it), `GET /files/:sha256` (any file of the box's own organisation, and
  the bundle of any system in `system_release`, stored under `SYSTEMS` of @tinbox/media;
  `Range: bytes=N-` answers 206, past the end 416; sent chunked, never with a length, so Cloud
  Run's 32 MiB limit on a reply does not apply: `streamed()` hides from Bun that the stream is a
  file, or Bun puts the length back) and `POST /outbox`. The manifest's `system`
  (`services/systems.ts`) is the newest system released for boxes that is not withdrawn, for a
  box that named the system it started and runs another; `installAt` is when a person asked
  (`POST .../boxes/:boxId/system`, `boxes.manage`, `box.update_asked_at`) if they asked after
  the release, else 04:00 of the station's night once 7 days have gone by (`BY_ITSELF`).
  Releases belong to no organisation: read through `withSystem("systems")`, written only by
  `scripts/release-system.ts` (`--bundle --version`, `--withdraw`). `src/box-auth.ts` holds
  the rules of signing in: a challenge (120 s) and a token (50 minutes) are not stored but
  sealed with a key derived from `TINBOX_SECRET_KEY`; the box proves itself with an Ed25519
  signature over the challenge. Every request looks the box up, so a revoked box, or one that
  enrolled again with another key, is refused whatever token it holds. Every way signing in can
  fail answers the same 401, and any box id gets a challenge, so nothing says which boxes exist.
  Only the on-air box's reports become `play` rows (source `box`): every clip that sounded and
  is an item of the library, or a bulletin of one of the station's feeds (named by its edition;
  the play is its feed's), with the `part` of the plan it was, its `ending` and the log entry
  it was a clip of (`entry_id`, which the on-air quality report matches the plan by). An entry whose
  part and edition do not agree about being a bulletin is kept and is no play. A standby's
  are kept in `box_entry` and count for nothing. A play is made from an `as_run`
  entry, which comes when a clip has ended. An `on_air` entry comes when a clip starts and is
  only kept: the newest one of the on-air box, as long as the box has not said that this clip
  or a later one has left the air, is what the station plays now (see "On air" below). A reading of the box itself (source
  `box`, a metric of `BoxMetric`) also becomes the newest of its kind in `reading_now`
  (`noteReadings`: a backlog that arrives late never replaces a newer number), and every batch
  measures the box's clock against ours (`sentAt` minus now). A count of one sound card on USB
  or more (`usb_sound_cards`) is also kept on the box's row as the last time it had one
  (`sound_card_seen_at`, never later than the batch arrived, never turned back by a backlog,
  emptied when a machine enrols as the box): how things stand now cannot say what was there
  before, and only a box that had a card can have lost it. A box in the list for people
  (`GET .../boxes`) shows both: `health` (its last numbers, with `at`) and `clock`. Looking a
  box up before its organisation is known is `db.withSystem("box-sign-in")`, in two places only:
  by code and by id.
  Not there yet: a limit on how often a stranger may try the open paths (comes with deployment).
- On air: `GET .../stations/:stationId/on-air` (`routes/on-air.ts`, `services/on-air.ts`), for
  anyone who sees the station: `now`, the `box` on air (with `heard`: it spoke to the cloud in
  the last minute), `current` (the clip on air: its title, artists, category, the break or feed
  it is `of`, `startedAt`, `endsAt`, `cut` when a fixed start will end it, `introMs`, and
  `content`: what it sounds like, the kind of its library item or of its feed; `audio`: the file
  it plays with `fromMs` and `untilMs`, the stretch of it on air), `next` (up to
  three entries with `expectedAt`, also of the hour after) and `hour` (the hour of the
  station's wall clock: `scheduled`, and its `rows`). A row is an entry of the schedule with how
  it went (`played`, `on_air`, `queued`, `skipped`, `failed`; a `note`: `fallback`, `stale`,
  `cut`), or something that aired without being planned (`kind` `emergency` or `other`). The
  rules are `onAirView()` of `@tinbox/playout`; the service reads what they need (the two
  schedule hours, the on-air box's newest `on_air` entry and its `as_run` entries from ten
  minutes before the hour) and puts names to ids. Nothing is taken to have played because its
  time has come: only the box says so. An item entry whose item cannot play (`notPlayable` of
  the playout service: the judgement a day log is made with) is not expected and says why
  (`problem`). A spot on air goes by its title, as in the breaks list; whose it is, is not said.
- The play log: `GET .../stations/:stationId/log?day=` (`routes/log.ts`,
  `services/play-log.ts`), for anyone who sees the station: the plays that started on one date
  of the station's clock (today without `day`), oldest first, from the `play` table alone:
  what the box on air reported and what an importer brought. A play says when it started, how
  long it was on air (null where nobody said when it ended), what it was (`kind` `item` or
  `bulletin`, `content`, the item's title and artists as the library has them now, or the
  feed's name), and for a box's play its `part` and `ending`; `source` says who reported it.
  The reply names the day's `hours` (23 or 25 when the clocks change) and where the whole log
  starts and ends (`first`, `newest`). A day gives `MAX_DAY_PLAYS` at most and says `more`
  beyond that. It never says whose spot a spot is. It is the record, not the plan: what was
  planned and did not play is not in it.
- On-air quality: `GET .../stations/:stationId/log/quality?from=&days=` (the same route file,
  `services/air-quality.ts`), for anyone who sees the station: how the station sounded over 1
  to 31 days (`QUALITY_DAYS`; a week that ends today without `from` and `days`). The rules are
  `airQuality()` of `@tinbox/playout`; the service reads what they need and puts names to the
  ids. Only the plays of the station's own box count (`source` `box`): what an importer
  brought says nothing of how Tinbox played. The reply says what the log reaches over (`log`:
  the box's first play to the end of its newest; `covered`: what of the days that is, and all
  that is judged), the counts in all and `byDay` (`coveredMs`, `gaps` and `gapMs`,
  `emergencies` and `emergencyMs`, `bulletins`, `stale`, `fallbacks`, `missing`, `starts`,
  `late`, `notStarted`, `broken`), and the lists behind them, the newest 500 of each: `gaps`
  (five seconds or more without a play; one that crosses midnight is one gap, counted where
  it began, and may begin before the days and end after them), `emergencies` (stretches of
  the emergency list), `bulletins` (stale, a fallback clip `instead`, or `missing`: planned
  and neither it nor anything in its place was logged), `starts` (a fixed or soft start that
  came late, `lateMs`, or not at all) and `broken` (a clip whose file broke on air). The plan
  is held against the log only for hours the log reaches over from start to end; plays are
  read from an hour before the days to an hour after, and the plan of the days as far as the
  log has got. A report looks at `MAX_QUALITY_PLAYS` at most and says `more` when it stopped
  there. It names no client.
- Looking something up in the log: `GET .../stations/:stationId/log/search` (the same route
  file, `services/play-search.ts`), for anyone who sees the station: every time something
  aired there, the newest first, over all the log has (the box's plays and what an importer
  brought). `q` is words as the Library takes them (`searchWords`, `itemHasWord` of
  `services/library.ts`): each must be in the item's title, its code or the name of one of
  its artists, or all of them in the name of the feed a bulletin was of; never in who a spot
  belongs to. `itemId` is one item's plays (with `q` both must hold); one of the two is
  required. `from` and `to` are days on the station's clock, both counted in. The reply
  repeats what was asked (`q`, the `words` it was read as, the `item` asked for by id, also
  when it never aired; `from`, `to`), says how often it aired in all and when for the first
  and the last time (`total`, `first`, `newest`), and lists the plays as the play log tells
  them (`playsJson`), `limit` at a time from `offset`. Things go by the name they have now,
  and what is put away is still found.
- Listening live: `GET .../stations/:stationId/live` (whether the station has a box on air
  that is heard) and `GET .../live/parts?after=` (`routes/live.ts`, `services/live.ts`), for
  anyone who sees the station: what the box on air plays, a few MP3 parts at a time. Each ask
  answers at once (the parts after `after`, or the newest two without it; 204 while nothing
  new came; the part to ask after next in `x-live-last`; when the first part's sound played,
  as the box said, in `x-live-from`, and when the last came in in `x-live-at`), so no request stays open and Cloud
  Run works milliseconds for every second of listening. Each ask moves `box.listen_until` 20 s
  on, written only when it lies less than 15 s ahead (`listenTo`); the box asks
  `GET /box/v1/live` and, while that is ahead, posts its sound in parts (`POST /box/v1/live`,
  `audio/mpeg`, 256 KiB at most, with `x-tinbox-played-at`, kept as `played_at`), which are kept in `live_part` for a minute (Postgres, so
  any instance of the API can hand them out) and only while somebody listens. A listener more
  than `LIVE.mostParts` behind starts again at the newest. The watch prunes what is older
  (`pruneLiveParts`). A standby box is never asked.
- Into a box from afar (`services/access.ts`, `routes/gate.ts`): a box posts its tunnel's
  public WireGuard key to `POST /box/v1/access` every few minutes and is told its tunnel
  (its address, the gate's key, endpoint and address) and the SSH keys that may log in
  (`TINBOX_SUPPORT_SSH_KEYS`); `tunnel: null` while the cloud has no gate
  (`TINBOX_GATE_ENDPOINT`) or the gate has not said its key yet. A box's address is
  `fd5b:1f0e:7a3c:0` with 64 bits of the SHA-256 of its id. A key is one box's: given again
  by another box (a disk enrolled anew), it moves, across organisations too (`withSystem`).
  The gate posts its own key to `POST /gate/v1/peers` with `Authorization: Bearer
  <TINBOX_GATE_TOKEN>` (404 without a token in the settings, 401 with another) and is told
  every enrolled box that has a key, one a line: `<box id> <key> <address> <station>.<box>`.
  A box taken away drops out at the gate's next ask. Not there yet: who logged in to a box,
  in the audit trail; keys per person or per organisation (every key reaches every box).
- Monitoring, for people: `.../stations/:stationId/monitoring` (`routes/monitoring.ts`,
  `services/monitoring.ts`): `GET /` (the station's light: `ok`, `warning`, `error`, or
  `unknown` when nobody has looked for two minutes, with what is open), `GET /alerts` (newest
  first, `state`, `limit`, `before`), `GET /alerts/:alertId` (with who was told what),
  `POST /alerts/:alertId/acknowledge` (`alerts.acknowledge`; the first one is kept, and an
  alert says who that was by id and name: `acknowledgedBy`), and
  `GET|PUT /recipients` (`monitoring.manage`). An alert's words are made on reading
  (`describe` of `@tinbox/monitoring`); they never say where a feed is read from.
- The audit trail, for people (`services/audit-trail.ts`, `readTrail`): who changed what and
  when, the newest first, `limit` at a time (`next` is the `before` of the page after; null
  on the last one). `GET /api/orgs/:orgId/audit` (`routes/orgs.ts`) is everything of the
  organisation, for its owners (`org.manage`), and one station's alone with `stationId`;
  `GET .../stations/:stationId/audit` (`routes/audit.ts`) is what was changed at that station,
  for who holds `audit.view` there (its admins). What the stations share (the library, the
  clients and campaigns, members and invitations) has no station, so it is only in the
  organisation's trail: an invitation's entry holds a mail address. Both take `entityType`
  (one kind of thing, or up to twelve with commas between them), `entityId`, `actorId` and
  `until` (a moment; an entry of that very millisecond counts); all that is given must hold. An entry is the row as `writeAudit` wrote it (`before`, `after`)
  with `actorName` (the person, or the box; null for a job) and `entityName`: what its record
  calls the thing (`name`, `title`, or an invitation's `email`, after before before), else
  what its id is called now. `names` says what every id in the page's entries is called now
  (`idsIn` finds them wherever they stand, at most `NAMED_IDS`; `NAME_READERS` has a reader
  per kind of id that has a name, each kept to the organisation), so a screen can say who is
  told or which item a clock plays; an id that is missing names something that is gone or
  another organisation's. A request sees a person only while they are a member, so the
  entry of a member's leaving keeps their name (`member.remove`, `before.name`) and the
  trail reads it from there (`namesOfTheGone`). A new kind of thing that has a name gets a
  reader there. An entry's time is the database's clock, not the API's.
- Streams, for people: `.../stations/:stationId/streams` (`routes/streams.ts`,
  `services/streams.ts`): `GET /` (how each stood at the last look; `unknown` when nobody
  listened lately), `POST /`, `PATCH /:streamId` (a new address forgets what was heard;
  `archived` ends the listening and the alert) and `POST /:streamId/check` (listen now, not
  twice within ten seconds), all three with `monitoring.manage`. An address must be http(s),
  without a name or password, and not a number inside a private network; a name is checked
  each time it is listened to. Ten live streams a station at most.
- Devices, for people: `.../stations/:stationId/devices` (`routes/devices.ts`,
  `services/devices.ts`): `GET /` (each device with whether it answers the box and its
  readings as the driver words and judges them; `unknown` when the box has not told lately),
  `GET /drivers` (the models Tinbox can read), `POST /` and `PATCH /:deviceId`, both with
  `monitoring.manage`. A device is named by an IP address (`addressProblem`), never a host
  name: the box must find it when the line is down. Its community is taken in and never given
  out: sealed in the database (`SecretBox`, context `secretContext(orgId, deviceId)`), absent
  from every reply, and in the audit trail only as `communityChanged`. Another address, port
  or driver, the archive and coming back from it forget what was read. The box asks every
  `pollEveryS` seconds, 5 to 300: a reading is `unknown` once it is a quarter of an hour old
  and a device is silent after three looks without an answer, so a slower pace would have
  devices go unknown between looks. Twenty live devices a station at most. The drivers are the files in `drivers/`, read once at start
  (`src/drivers.ts`, `deps.drivers`); a file that is not a driver stops the start.
- Devices, for boxes: the manifest of the box on air lists what to read (`devicePlans`), with
  the communities in the clear; a standby box gets none. This is the one place a community
  leaves the cloud, so a manifest is never logged. What comes back is a reading with the
  device's id as `source`: `noteReadings` keeps it in `reading_now` only from the box on air,
  for a live device of its own station and a metric of that device's driver (or `answers`).
- The watch (`src/watch.ts`, run by `scripts/watch.ts` next to the API) is not a request:
  `watchOnce` looks at every station (`watchStation`, under an advisory lock per station, so
  several watchers may run), `sendDueNotices` mails what the look wrote, `pruneAlerts` clears
  what has been over for 400 days and `pruneBoxEntries` (`services/boxes.ts`) what boxes
  reported: readings and `on_air` entries after 35 days, everything else after 400. A notice is a row written in the alert's own transaction and
  claimed before it is sent (1, 2, 4, 8 minutes between tries, five tries): one may arrive
  twice, none is lost. What breaks is reported by station or notice id, never with an address.
  Boxes, their own numbers (`healthFindings` over `reading_now`), devices (`deviceFindings` over the same table) and streams are asked about in every round (a row or two each), feeds as often as
  `--feeds` says (kept per station in `station_watch`). The watch does not listen to streams
  itself: it reads what the worker's stream loop wrote. It lives here and not in the worker because it needs the API's services.
  The timer and the signal listener of a rest belong to `restFor`, which takes both away.
- Keeping every station scheduled ahead (`src/schedule-ahead.ts`, run by
  `scripts/schedule-ahead.ts` next to the API, a round a minute): `scheduleAheadOnce` asks
  `generateSchedule` of every station that is not archived for its today and the `AHEAD_DAYS`
  (7) days after it, with `replace: false`, so only what is missing is made: the hour on air
  when it has no schedule, and every hour to come that has none. What a person planned or
  changed stays, an hour that started is never touched, and the station's advisory lock lets
  several run side by side. With `waitForClock` an hour the week gives no clock is left
  without a schedule (a station without a week gets nothing), and a stored hour without a
  clock that has not started is generated once the week gives it one. A round that made
  hours writes `schedule.generate` to the trail as a job (`actor` system, `schedule-ahead`).
  A station whose round breaks is reported by id and the others go on. A station that is
  scheduled ahead costs a lock and one query a round.
- A sub-app mounted at a path answers every path under it, so mount the more specific one first
  (`.../schedule` before `.../stations/:stationId`): its checks then run once.
- A route under `/api/orgs/:orgId` reads `c.get("principal")`: the member and their station roles.
  Check access with `requireInOrg` / `requireAtStation` against the two lists in `src/permissions.ts`:
  `STATION_PERMISSIONS` for what belongs to one station, `ORG_PERMISSIONS` for what its stations
  share (the library), where the role at any one station is enough.
  Add a permission there; never compare roles in a handler. Another organisation, or a station where
  the member has no role, answers 404; a missing permission answers 403.
- Language. A request's `accept-language` says which of English and Dutch to answer in
  (`langOf` of `src/language.ts`; English when it names neither). An alert's and a stream's
  words are made in it (`describe(..., lang)` of `@tinbox/monitoring`). A refusal is written in
  English in the code and said in Dutch on the way out (`onError` of `app.ts`, `saidInDutch` of
  `src/messages-nl.ts`): a new sentence for people needs its line in `DUTCH` (or a pattern
  where it holds a name or a number), and `messages-nl.test.ts` fails on one without. A mail
  is in its reader's language: a notice in the recipient's setting (`auth_user.language`), the
  reset mail in the language of the page that asked, an invitation in the inviter's.
- Validate bodies with `jsonBody(schema)` and queries with `queryParams(schema)` (local Zod schemas in
  `src/schemas.ts` for people, `@tinbox/contract` for boxes). Errors are `{ error: { code, message } }`
  from `src/http.ts`. Never put an error's own text in a reply: a failed query lists its parameters.
- A sub-query inside a select list is written out by hand in `sql`: Drizzle drops the table name
  from columns it renders there, so `${itemCategory.categoryId} = ${category.id}` becomes
  `"category_id" = "id"`. In `where` it keeps them.
- Every tenant query runs inside `db.withOrg(orgId, (tx) => ...)`. Every change calls
  `writeAudit(tx, ...)` in the same transaction, with the values before and after.
- Nobody signs up alone. `scripts/provision-org.ts` creates an organisation and invites its owner;
  everyone else is invited by an owner. Better Auth runs as `tinbox_system` and is the only code that
  touches the `auth_*` tables.
- Tests: `createTestApp()` from `src/testing.ts` gives the real app on a real Postgres, an in-memory
  mailer, a clock the test moves, a pretend analyser (`contentAnalyzer`) and feed sources that
  answer from a script (`api.sources.answers`, no network). Make people with `newOrg()` / `newMember()`, the way real ones
  are made; `api.box()` speaks to `/box/v1` and gives the raw reply, `newBoxKey()` is a box's key
  pair that signs challenges, `api.store` the media store, `giveAudio()` puts a measured file
  behind a library item (the record only), as an ingest would, clean unless told its loudness, coding or faults. `isolation.test.ts` calls every
  organisation route as a member of another organisation and accepts only 404; a new kind of id in a path needs an example there. End each file with the
  "nothing became a 500" check.
- `box-agent.test.ts` runs the built Rust agent (`tinbox-agent`) against the API listening on a
  local port: enrol, sign in, fetch a station's days and audio, a new bulletin, a revoked box. For
  what aired it also runs the built engine (`tinbox-engine`) for four seconds in real time on what
  the agent fetched, and checks that every clip that went on air and every clip that left it is a
  `box_entry`, and every clip that left it a `play`. It also lets the agent `run` until its own numbers show as the box's
  health, and stops it as a service manager would. It is skipped where the agent is not built (that one test where the engine
  is not); CI's end-to-end job builds both and sets `TINBOX_REQUIRE_AGENT=1`. A change to
  `/box/v1` that the agent does not follow fails there.

## worker

- Work that is not a request. `src/feed-loop.ts` (`scripts/check-feeds.ts`) keeps bulletins
  coming: `runFeedLoop` asks `checkDueFeeds` of `@tinbox/bulletins/ingest` which feeds are due,
  rests and asks again until its `AbortSignal` fires; a full round is followed by the next at
  once. It shares `TINBOX_MEDIA_ROOT` and `TINBOX_SECRET_KEY` with the API.
- `src/stream-loop.ts` (`scripts/check-streams.ts`) listens to the stations' public streams:
  `runStreamLoop` asks `checkDueStreams` of `@tinbox/monitoring/probe` which are due (half a
  minute each unless told otherwise), rests five seconds and asks again. It needs the analyser
  and a direct way to the public internet, and writes only what it heard: the alert is the
  watch's. `streams-end-to-end.test.ts` runs the real listener and the real analyser against a
  stream server it starts itself: sound, silence, a pulled encoder.
- `src/analyse-again.ts` (`scripts/analyse-again.ts`) measures the files of every
  organisation again whose analysis is older than `ANALYSIS_VERSION`, ten at a time, the
  oldest first, and rests an hour once none is left: only the file's measurement changes,
  never an item's cue points. A file that cannot be measured is passed over until the loop
  starts again. A file in a store that is a folder (the bucket is mounted as one) is read where
  it lies (`localPath`): on Cloud Run `/tmp` is memory, and a copy there would count against
  the loops' one gigabyte. Every round logs how many files are left
  (`analyses: 10 measured again, 0 failed, 18230 left, more to come`).
- `scripts/loops.ts` is what a deployment runs beside the API: the watch
  (`apps/api/scripts/watch.ts`), what keeps the stations scheduled ahead
  (`apps/api/scripts/schedule-ahead.ts`), the feed reader, the stream listener and the
  analyses again as five programs in one container (`runTogether` of `src/together.ts`). Told to stop, it asks each to stop,
  gives them eight seconds and ends what is left; when one ends by itself, however it ends,
  it stops the others and ends with an error, so that whatever runs the container starts all
  of it again and never a set with one loop missing.
- The audio ingest (`src/ingest.ts`), run by hand with
  `scripts/ingest-folder.ts`. It walks a folder, and for every file that a live item names in
  `source_path`: hashes it, runs the analyser unless today's analysis is stored, copies it into the
  media store, saves `media_file` with its faults, links the items and gives cue points to those
  that have none. Running it again only hashes. Jobs on pg-boss come with uploads.
- Everything outside the process is an interface passed in `IngestDeps` (`MediaDeps` of
  `@tinbox/media`): `MediaStore` (a folder today, which may be a mounted bucket), `Analyzer` (the
  Rust program `tinbox-analyze`, one process per file) and the clock. Tests pass `fakeAnalyzer()`
  from `@tinbox/media/testing`, which answers with the contract's golden measurement instead of
  decoding.
- The tests that run the real analyser skip when it is not built; CI's end-to-end job builds it and
  sets `TINBOX_REQUIRE_ANALYZER=1`, which turns a missing analyser into a failure.
  `feeds-end-to-end.test.ts` reads a bulletin from a web server it starts itself, with the real
  fetcher and the real analyser.
- A file's name in the store is its SHA-256, below the organisation's id. The store hashes what it
  writes and refuses anything else, so only an id and a hash ever become a path.
