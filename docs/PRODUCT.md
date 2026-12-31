# Plan Says Run: product direction (draft)

Based on the Runna screenshots in `reference/screenshots` (42 screens) plus `RESEARCH.md`. The goal:
the same core value (a plan that fits you, adapts, and guides you on the watch), but its own
product and its own look. No points, no shop, no marketing.

## What makes it ours

1. **Coach you can talk to.** Through MCP (Claude, ChatGPT) or in the app with your own key:
   "move Saturday's intervals, I'm travelling", "my calf hurts", "why is this week lighter?". The AI
   never invents paces; it calls the plan engine, shows a preview, and you confirm.
2. **Explainable plan.** Every session has a "why it's here" line (phase, purpose, what it builds).
   Adaptations say what changed and why, and you can undo them.
3. **Readiness-aware.** It reads sleep, HRV and resting HR from Apple Health, which Runna doesn't.
   It *suggests* easing a session and never silently rewrites the plan.
4. **Your data, open formats.** Local-first, with an optional self-hosted server. Everything you have
   in Plan Says Run exports to JSON and your runs to CSV, from Settings, and the JSON file restores it
   (format in [`docs/DATA_FORMAT.md`](DATA_FORMAT.md)). Settings can also delete it all; Plan Says Run then
   asks again before it reads Apple Health. Calendar (ICS) and (later) FIT workout files follow.
5. **Strength is part of the plan, not an add-on.** The engine places strength days around the
   runs on purpose (see "Strength and running together"). Each strength day is a simple checklist
   in Plan Says Run, or a workout in openGym, which guides and tracks it.

## Feature selection

### Keep (core)

| Area | What | Notes |
| --- | --- | --- |
| Plan setup | See "Plan setup (onboarding)" | |
| Plan engine | Daniels VDOT pace zones, phases (base/build/peak/taper), 3:1 build/cutback, quality sessions alternating 2/1 per week, a time trial in a cutback week to recalibrate, easy pace as a ceiling only, ±10 s windows on hard steps, a session library with purposes | Pure, unit-tested, shared by phone and server. Benchmark: `docs/BENCHMARK_PLAN.md` |
| Workout types | Easy, recovery, long, long with fast finish, tempo, threshold, intervals, hills, strides, fartlek, race, time trial | |
| Workout detail | Warm-up / main set / cool-down steps; outdoor pace vs **treadmill speed (km/h or mph)** toggle; "why this session"; private notes | The treadmill toggle is a nice touch |
| Workout actions | **Skip** (with a reason, feeds adaptation), **link activity** (match a run by hand when automatic matching misses), **Shorten** (a shorter version of the same session when time is short, as a proposal), **Hot day** (the runner sets the temperature for a day; paces ease by Daniels' heat table, and from 32 °C the run goes by effort and heart rate) | Runna's "add route", music button and phone "Start workout" are left out for now |
| Workout options | Pace targets on/off, pace targets on easy runs on/off, **open warm-up** (press to continue), **track mode** (open-distance reps for bad GPS) | All map cleanly onto WorkoutKit |
| Adapt | B-race, holiday, **At altitude** (the runner sets dates and elevation; paces ease by Daniels' altitude rule, rep speed stays, and above 2,500 m the run goes by effort and heart rate), "not feeling 100%", missed-week realignment, pace update suggestion, move sessions by drag | Always as a proposal with a diff and undo |
| Plan lifecycle | Queue: current → post-race recovery → next plan; plan history (completed / abandoned) | |
| Activity detail | Summary, laps vs target, km or mile splits, pace/speed chart, elevation, HR chart, time in HR zones, best efforts in that run, shoe used | Data from HealthKit, Health Connect or intervals.icu |
| Progress | Volume over W/M/Y/All, PRs, estimated race times, all-time totals | |
| Shoes | Mileage per shoe with a retirement threshold; default shoe; per-activity shoe | Cheap and loved by runners |
| HR zones | Age-based default, editable, or set from lactate-threshold HR | |
| Quick session | "Give me a session now": easy / tempo / intervals / hills / long, sized to your plan | Runna's "Choose a workout" grid |
| Settings | Units (km or miles; the plan can follow), theme, language, haptics, reminder time, data export, restore and delete, your server (sync between your devices) | Only what's needed |
| Apple Watch (iPhone) | Our own watch app is the place to start every run. It records treadmill runs; outdoor runs open in Apple's Workout app (WorkoutKit, next 7 days). Results come back through HealthKit | See "Treadmill runs with our watch app" |
| Garmin, COROS and Suunto | Planned runs of the next 14 days through intervals.icu, from both phones (Suunto is experimental) | |
| Finished runs from Garmin, COROS and Suunto | Through intervals.icu, on both phones, once the runner allows it (experimental) | See "Finished runs from intervals.icu" |
| Finished runs from other apps on Android | Through Health Connect, once the runner allows it (experimental) | See "Finished runs from Health Connect" |
| Calendar feed | A start time for a session, shown in the app. On both phones a switch in Settings, off by default, keeps the sessions in a calendar of their own; the runner's other calendars and own events are never touched, and finished runs show their time and distance. On the iPhone it is in a calendar account, iCloud first. On Android it stays on the phone, in no account, and is left behind when the app is uninstalled with the switch on. With your own server, a link made on its account page (ICS) shows the sessions in any calendar app | |

### Change

| Runna | Plan Says Run |
| --- | --- |
| Thumbs up/down "to unlock Workout Insights" | Quick **effort (RPE 1–10) + how it felt** after each run, with no gating. Feeds adaptation |
| Named "Founding Coach" briefing (a persona) | A plain session briefing generated from the engine (and the AI, if enabled). No fake human |
| Five tabs (Today, Plan, Calendar, Progress, Support) | Four: **Today, Plan, Activity, Coach**. Calendar is a view inside Plan |
| Colour per workout type, hexagon badges, navy cards | See "Look and feel" |
| PDF export | Later, as print-friendly HTML |

### Leave out

- Points, levels (Diamond/Champion), achievement badges, 100 pts per run
- Refer a friend, offers, merch, subscription, email marketing, "What's new" notifications
- Community, podcasts, support chat
- Yoga, Pilates and video-led strength content (needs a media library; strength is a checklist or openGym)
- Race database / "find your race" (no open data source; races are entered by hand)
- "What else are you interested in?" (nutrition, sleep content); only strength and mobility stay
- Strava integration (its API policy bans AI use; read from Apple Health or intervals.icu instead)
- parkrun barcode, Connect Calendar OAuth (an ICS feed is enough)
- Phone GPS recording with audio cues, for now (the watch or another app does the recording; #106)

## Strength and running together

The engine plans strength days with the same rules a coach would use, so that recovery covers
both.

**Rules (engine, unit-tested)**
- **Hard days hard, easy days easy.** Lower-body or heavy strength goes on the *same day* as a
  quality run (tempo, intervals, hills), ideally after the run or at least ~6 h apart. Recovery
  days stay truly easy. This is the user's own pattern: legs on tempo day. Leg work that finds no hard
  run on a strength day goes on an easy or rest day that keeps the next rule.
- **No heavy legs within 48 h before** the long run or the next quality session. No lower-body
  strength the day after a long run.
- **Upper body and core** can go on easy-run days or rest days.
- **The week by focus,** for 1 to 4 strength sessions: running is legs; legs and core; legs, core and
  legs; legs, upper body, legs and core. Overall is full body; legs and upper body; legs, upper body and
  core; legs, upper body, legs and upper body.
- **At least one day between leg days,** light ones too, also from Sunday to the week after. A second leg
  session without a day becomes upper body or core, whichever the week has less of. The first one becomes
  20 minutes of core, and the plan says so in both cases.
- Two sessions of the same type are kept apart where the days allow it.
- **Core takes 30 minutes at most,** also when the runner chose longer sessions.
- **Volume follows the plan's phases.** Strength builds in base, holds in build, gets lighter in
  peak and is minimal in taper. In a cutback week, strength is lighter too.
- **Race week has one short, easy session,** three days or more before the race. The last two days before
  the race have no strength, also when they are in the week before.
- **A strength day has a type** (lower, upper, full, core/mobility) and an intensity (light,
  moderate, heavy), so the engine can reason about it. Each day's fatigue counts both run and
  strength.
- **Moving a session respects these rules.** A session moves within the week it was planned for, or to
  the week before or after, and the app warns you if the move breaks the 48 h rule.
  - It counts in the total of the week it is run in. The limits (growth, long-run share, runs a week,
    taper) keep judging it in the week it was planned for, so a long run brought forward by a day
    never makes one week look too big.
  - A change to other weeks keeps a moved run: it isn't planned a second time, and it is only dropped
    when its new week has no free day, which the preview shows. When the running days change from the
    week it left, that week isn't judged for growth, long-run share and taper, as the moved run has
    the size of the old week.
  - New weeks count a hard run planned for the Sunday before them even while it is on another day, so
    their Monday stays free of a hard run and the runner can move the first one back. A hard or
    long run moved back to the day before or after a tune-up race added since is eased for it, and
    heavy leg strength before the race becomes light.
  - The week of a race on Monday to Wednesday takes no other session.
  - A run recorded in a neighbouring week moves its session there when that day has no run. Nothing
    swaps across weeks unless the runner asks. When the running days changed since and its week now
    plans another workout, the run is logged on the day the session is on.
  - A run joins a day that has only strength. Two runs swap days.
  - A strength session planned with a run moves along with it, so leg day follows the tempo. One that
    only shares the day since a move stays.
  - A day holds one strength session: when both days have one and one of them moves, they swap.
  - Strength that is done stays on its day when a run moves from or to it, by hand or as recorded.
    Undo puts everything back where it was before the change.

**The two ways to do a strength day**
- **Checklist (built in):** a list of exercises with sets and reps or times, such as "Back squat
  4 × 5, Romanian deadlift 4 × 5, calf raise 3 × 8, Pallof press 3 × 12", with tick boxes and a
  done button. No weights or timers; that's openGym's job.
  - The list follows the focus (overall or for running), equipment (gym, dumbbells at home, none)
    and length (20 to 75 min). Exercises change at phase changes and after cutback weeks; when a
    type comes twice in a week, the two days differ (A and B).
  - The plan stores only the slot (type, intensity, length, A or B); the engine derives the list.
- **openGym (optional):** Plan Says Run plans the strength days and picks the exercises, and openGym
  guides the workout and keeps track of the weights. Both apps are on the same phone, and no server or
  account is needed.
  - The runner chooses it in setup, or on a running plan from the Plan screen, and can go back to the
    checklist there. Neither changes a session, as the choice belongs to the runner and not to the plan.
    The same goes for the lifting experience.
  - **A fixed set for the whole plan,** usually 3 to 6 workouts such as "PSR Legs" and "PSR Upper", with
    a light version for light weeks and one for race week. No new exercises per phase, so there is
    little to add and progress stays visible. The names are the same in every language.
  - The exercises follow focus, equipment, length and lifting experience (new to it, some, regular). A
    past injury leaves out the jumps. Biceps and triceps come together or not at all. In a light week, a workout without a light version is done with
    one set less.
  - **Supersets** save time where neither exercise needs full strength: rear shoulder with side raises,
    biceps with triceps, standing with seated calf raises, the hip adduction machine with the Pallof
    press. Only when both are in the workout, and never heavy lifts, jumps, holds or work on one leg.
    There is no setting for them, and the checklist has none.
  - **Sent by link:** a tap opens the workout in openGym, where the runner adds it with one more. A
    phone only, as a browser can't open openGym. Plan Says Run knows what it sent, not whether it was
    added. A workout that has changed since has to be deleted in openGym by hand.
  - Today and the workout page name the workout and open openGym, on the screen it was on. The runner
    picks the workout there.
  - **Later:** ticking the day off from Apple Health or Health Connect, opening the exact workout,
    softening the next run after a heavy leg day, and a connection to an openGym server.

**Changing strength in a running plan:** everything setup asks about it, from a Monday on, with preview and
undo.
- **Only strength sessions change.** They are placed around the runs as they are, moved ones too. No run,
  race or activity changes.
- Strength sessions the runner had moved are placed anew. Trips, easing and tune-up races count as before.
- A session goes by the choices of its own week: one from before the change keeps its exercises, on
  whichever day it is done.
- Later changes of days, style or paces keep the choices. A plan that is lined up keeps its own.

## Treadmill runs with our watch app

An app can neither give Apple's Workout app a treadmill speed nor correct a workout it saved, and the
wrist's estimate can be more than 10 % off. So our own watch app records treadmill runs, and only those.

- **Distance is the speed set times the time.** The watch stores every change of speed and every pause, and works
  everything else out from that. The seconds the belt needs to change speed are not corrected.
- **The speed a step starts with** is the planned one. Easy runs start at their limit, and the runner goes
  slower when it stops being easy. Running by effort starts at the pace the plan's own time estimate uses.
  Walking starts at 5.0 km/h or 3.1 mph, then at the speed last used for walking.
- **A changed speed stays for the rest of its kind** in that run: a slower rep 2 also starts reps 3 to 6. The
  planned speed stays visible and can be taken back. The plan isn't changed.
- **The watch is in charge.** Starting and finishing are only there, and it needs no phone. The phone shows the
  run live, and its buttons change nothing until the watch has answered.
- **After the last step** the distance stands still until the runner chooses Finish or Keep running, so a
  forgotten watch adds no kilometres.
- **Back into the plan:** the workout in Apple Health says which planned run it was and which steps were run.
  The session is logged with those speeds, and the app asks only for what it doesn't know: how it felt, or the
  speeds of intervals that weren't run. When the same session was run twice, the longer run gets it.
- **No records:** the distance depends on the treadmill.
- **Without our watch app,** treadmill runs go to Apple's Workout app and the runner types the speeds, as before.
- **Not in it:** treadmill runs outside the plan, races and tune-ups, incline, connecting to the treadmill by
  Bluetooth (#286), a display on the lock screen, and starting from the phone.

## Finished runs from intervals.icu

A run on a Garmin, COROS or Suunto watch marks its planned session as done, on the iPhone and on Android.
Experimental: not proven with a real account yet.

- **Off until allowed.** The runner allows it when signing in at intervals.icu. Refusing it still connects,
  for sending workouts only. Fetching runs and sending workouts never break each other.
- **Which runs.** Those since 14 days before the last check that worked, as a watch can sync days late, so
  no run is missed after a long break. Without such a check, those since the day it was allowed. Runs from
  before that day are past runs, which only come in when the runner asks (below). Runs only: outdoor, trail, treadmill and virtual. Never one from Strava, nor one without
  a source.
- **Old runs after a break.** Those older than 14 days come from the list alone, without a request for each;
  their laps and curves come when they are opened. They mark their sessions as done by the same rules, but
  without rep paces, as there are no laps.
- **When.** While the app is open, not within 15 minutes of a check that reached the list; after one that
  failed the app asks again at the next opening. The Garmin, COROS and Suunto page, a new connection and
  an opening after the notification of a run (below) check at once. All runners share the requests the app
  may make. On Android the app also looks while it is closed (below).
- **As runs of other apps.** They follow the same rules as those from Apple Health: a run on the day of a
  planned one marks it as done when it covers at least half of it. Their laps are the steps, so rep paces are
  filled in when the laps fit the session. The run names the service it came from, such as Garmin.
- **Apple Health with it.** While these runs are allowed, runs from Apple Health mark their sessions as done
  too, even when sending workouts to the Apple Watch is off. While neither is on, they are only recorded.
- **The same run twice.** Copies are found by their time and count once. When the copy that marked the session
  has no laps and another has laps that fit, the session takes that one with its rep paces, whichever came
  first. This happens only while the log is as the import wrote it. A run of our own Apple Watch workout
  always keeps its session, and a copy of a run the runner unlinked isn't linked again. A run that Apple
  Health only recorded, before finished runs were allowed, keeps its session open when the copy comes; the
  runner links it by hand.
- **Nothing is lost.** A run counts as handled only once it is saved, so one the runner deletes doesn't come
  back on that phone, and one that couldn't be read is tried again. After three tries, each at least an hour
  after the one before, it comes in without the laps or heart rate that can't be read. Until then the page
  says that it couldn't be read yet. One bad run doesn't block the others.
- **When Garmin stops sharing.** An entry without details is never stored as a run. The page says so, and
  points to Apple Health on the iPhone, and on Android to Health Connect, where the phone can have it, and
  to marking runs by hand until they come from there.
- **While the app is closed (Android).** Only to say that the run is in; it is read and stored when the app
  is opened, so nothing in the training changes unseen. The same rules hold for Health Connect (below), and
  one part can be on without the other.
  - Only on a day with an open session for which the app asks the effort, and not again on a day whose run
    was found, unless the app has taken that run in and another such session is still open. The run counts
    when it is long enough to mark the session as done.
  - At intervals.icu at most twice a day, once after 13:00 and once after 21:00, whether or not the look
    worked, as each look is a request. In Health Connect up to five times, after 10:00, 13:00, 16:00, 19:00
    and 21:00, as a look there stays on the phone and sends nothing. Android may run it later, above all for
    an app that is rarely opened; what slips past midnight is dropped.
  - The phone knows the days of the next 14 days. When the app stays closed longer, the checks stop.
  - One notification per run, whichever of the two finds it first, never while the app is on the screen, and
    none for a run the app already has or a copy of one. A tap opens that day. Opening the app removes it.
  - Too many requests to intervals.icu pause the app and this check together. An ended access, or Garmin no
    longer sharing, stops the looks there until the app has looked again. Those in Health Connect go on.
  - With notifications off nothing is looked for. The app explains it once for both, on Today or the page of
    either, when there is such a day, and names only the ones that are connected. Nothing looks until the
    runner chooses Continue. From Android 13 on Android then asks about notifications; older versions have
    them on and ask nothing. Health Connect needs one more permission (below).
  - Disconnecting one stops the looks there at once, Delete my data all of them.
- **Past runs, when asked.** "Add your past runs" brings in the runs from before the day it was allowed, newest
  first, without their laps and curves. They never change the plan, mark a session as done or notify. It
  can be stopped and goes on from the same place, also by itself when the app is opened again. A problem
  waits for the next opening or a tap. A new connection never goes on unasked. A run Apple Health already
  has is left out. One the runner deleted stays away on that phone, also after connecting again. Which ones
  were deleted is known only there: a second or newly set up phone that adds past runs brings them back, and
  a deleted run from Apple Health can come back as its copy at intervals.icu.
- **Details when a run is opened.** Opening a past run on the phone fetches its laps and curves once, and they
  stay with the run. When the fetch stops halfway, nothing is kept and the next opening asks for both; when
  only the laps of that run can't be read, the curves are kept without them. This changes nothing
  else about it. In a browser the page says that they come when the run is opened on the phone. Until then
  the run shows its average heart rate, and counts for a record only with its whole distance, which Records
  says.
- **Few requests.** Past runs take one request per 500 activities and a last one that finds nothing older;
  the details of a run take two. That is why details wait until a run is opened.

## Finished runs from Health Connect

On Android, a run that a running or watch app saves in Health Connect marks its planned session as done, without
intervals.icu. Experimental: not proven with a real watch yet, so no text promises laps, heart rate or a
certain watch.

- **Off until connected.** The runner connects it in Settings or the welcome; nothing is asked at launch. The
  app explains what it reads before Android asks.
- **Each part can be refused.** Runs come in with only runs and other workouts allowed, but one without distance
  can't mark its session as done, which the app says before Android asks. The page says what isn't allowed. When
  runs are taken away in Android's settings, the connection ends, and the runner connects again.
- **Not while training is unreadable.** When stored runs or the plan can't be read, nothing comes in, and the
  page and Settings say so.
- **Read only.** Nothing is written to Health Connect, and the route of a run is never read.
- **Which runs.** Those from the day it was connected. Connecting again starts a new first day. They come in when
  the app is opened, also without a plan.
- **Past runs, when asked.** "Add your past runs" on the page, or the card on Activity, brings in the runs that
  ended before the first day, newest first, with the data they have. Those from more than 30 days before it
  need a permission of their own, which Android is asked for only then. When that is refused, or this Health
  Connect doesn't have it, the 30 days come and the page says which. They never change the plan, mark a session
  as done or notify. Reading goes on by itself at the next opening after a break, but not within 15 minutes of a
  failure, as Health Connect limits how much an app may ask; a tap goes on at once. When the server's training
  replaces the phone's, past runs are read from the start again. A new connection never goes on unasked. One that came in once and was
  deleted stays away on that phone, also after looking again or connecting again.
- **As runs of other apps.** They follow the same rules as those from Apple Health: a run on the day of a
  planned one marks it as done when it covers at least half of it. Other workouts come in as activities.
- **One source app per run.** The distance and heart rate of a run are taken from the app that saved it, so two
  apps are never added up.
- **Late data.** A run without distance waits up to an hour for it, then comes in as it is. What reaches Health
  Connect within a day after a run came in is filled in, and never changes a log.
- **The same run twice.** A run that also comes from intervals.icu counts once, by the rules above. What the
  runner logged, changed or unlinked is never touched.
- **While the app is closed.** By the rules under intervals.icu above, it only says that a run is in.
  - Android asks about reading in the background with a question of its own, after the one about
    notifications and only when those are allowed. Refused, or on a phone whose Health Connect has no such
    permission, the runs come in when the app is opened, and the page says so.
  - A runner who has notifications already, such as for intervals.icu, isn't asked by itself. The page has a
    row for it, which asks, or opens Health Connect once Android was asked and it was refused.
  - A run without distance, such as a treadmill run whose watch gives none, is not told about: the app would
    still wait for its distance when it is opened. It comes in all the same. When the runner didn't allow
    distance at all, a run counts for a session that only needs a time.
- **Deleted there.** A run deleted in Health Connect goes here too, and its session stays done. After about a
  month without opening the app, Health Connect no longer says what was deleted, and the run stays.
- **Disconnecting** stops the reading at once, also while the app is closed, and gives the permissions back.
  From Android 14 on that takes until the app was left for a while or closed, and connecting again can fail
  until then. Runs already here stay.
- **Where it isn't there.** Android 14 and later have it built in. Before that it is an app, and the page opens its
  page in the Play Store when it is missing or too old. On a phone that can't have it, the page says so.

## Plan setup (onboarding)

Our own flow, informed by Runna's.

On the first launch on a phone, two welcome pages come before Today. On the iPhone, page 1 explains
the plan, the Apple Watch and Apple Health, and why Plan Says Run needs them; its Continue asks iOS
for both (Settings can ask later too), and Not now confirms what is missed and asks nothing. On
Android, page 1 explains the plan, a Garmin, COROS or Suunto watch and what follows a run, and
offers to connect the watch through intervals.icu and to connect Health Connect, or to mark runs as done
where the phone doesn't have it. Android asks for a permission only after the runner chose to connect
Health Connect, and Not now goes straight on. Page 2 asks where the training lives: this phone, the runner's own server, or a file
from before. The web opens on Today. The welcome shows once per install, and again from page 1 after
Delete my data. On the iPhone, page 1 is left out only when the Watch was asked before (or there is
no WorkoutKit) and Health read-back was asked and not reset since (or Health is unavailable).

The app works without a plan. After the welcome on a phone's first launch, or at once on the web, it
opens on Today, where "Start a plan" opens step 1; the Plan tab has the same action.
Activity (with its progress pages) and Settings work as with a plan. There is no plan on first
launch, after Delete my data, or when a server's training has none; setup never opens by itself and
always closes back to the app. Units come from the phone's region until chosen in Settings, which
also holds restore, export and delete.

1. **What next?** Train for a race or distance / build a base without a race / recover.
2. **The race.** Name, date, distance (5K, 10K, half, marathon, custom), elevation profile (flat,
   rolling, hilly). Entered by hand. There's no race database: no good open source, and it isn't
   needed.
3. **You.**
   - Ability (5-step slider, each step described).
   - Runs per week. Gentle warning if it's more than +1 over what you do now.
   - Days you can run.
   - Long-run day.
   - Injury history (optional, stays on the device or your server).
4. **Current fitness.**
   - Plan Says Run **estimates your current race time from Apple Health** (recent best efforts) and you
     confirm or edit it.
   - Optionally add a second, longer-distance time for more accurate paces.
   - Also: current weekly volume and longest run.
5. **When to start.**
   - Choose today, tomorrow or next Monday; the plan length follows from the race date.
   - If another plan overlaps, choose between "replace", "after current plan" and "save as draft".
6. **Strength and mobility.** Off / checklist / openGym. Sessions per week, available days, and
   leg-day preference ("with my hard runs", the recommended default). Focus (overall / for
   running), equipment (gym / dumbbells / none) and session length (20 to 75 min). With openGym also
   lifting experience, and after Create the page that adds the workouts there.
7. **Training style.** Volume (steady / progressive) and difficulty (comfortable / balanced /
   challenging). Prefilled with a recommendation that explains *why*.
8. **Preview, then create.**
   - The plan's whole timeline: phases, weekly volume, race at the end.
   - "Built from: …" in plain sentences, each one tappable to edit.

**Coming from Runna.** The first step and Your data also take the zip that Runna sends for "Download your
data". A race plan that is under way goes on in its week: the workouts done come in as done, the weeks
ahead are ours, built from what was run. One page shows what comes in, what is missing and the coming
weeks; an answer opens its setup step and comes back. Nothing is stored before Create. A plan here is
replaced only after a question, or stays while only the runs come in. A plan that is over, ahead or
without a race brings its runs, then prefills setup.

Runna's "Setup from last time, still right?" summary is worth keeping. For a second plan,
onboarding is one screen of prefilled answers.

## Look and feel (deliberately unlike Runna)

Runna is a dark navy UI with saturated gradient tiles, one colour per workout type, hexagon
badges and card stacks.

Plan Says Run's direction:

- **Effort as the colour system, not workout type.** One scale from calm to hard (e.g. cool
  grey-blue → green → amber → red). A tempo run and a hard long run use the same colours as
  their effort does.
- **The workout "shape".** Every session shows a small silhouette of its structure: bar height
  for intensity, width for duration. It appears on Today, in the week list and in the calendar,
  so you can read a whole week at a glance.
- **Light-first, typographic.** A warm off-white base with a proper dark mode, big numbers in a
  monospace or tabular typeface, few cards, and generous spacing. It should feel closer to a
  training log or notebook than to a game.
- **Today is a sentence.** "Tempo, 8 km. Building your threshold. 45–55 min." Then the shape,
  then the steps. No grid of tiles.
- **Plan as a timeline.** Phases drawn as bands over the weekly volume chart, with planned vs
  done volume and the race at the end.
- **No badges.** PRs are shown as plain records with dates.

## Decisions

- Name: **Plan Says Run** (openRun until 2026-12-23).
- Strength: a simple checklist in Plan Says Run, or openGym with workouts that Plan Says Run puts
  together and sends by link. The plan schedules strength around runs ("Strength and running together").
- Visual design: see DESIGN.md.
- Assistants (Claude and others) connect to the runner's own server through the server's sign-in page.
  The runner picks, per category (plan, runs, fitness, profile, strength), nothing, see, or see and
  change. The server's account page lists connected assistants and disconnects them at once.

## Plan engine decisions

**Safety at the edges**
- The MCP server loads plans by id from storage. It never accepts a whole plan from an AI, since
  the engine trusts the sessions of a stored plan.
- Plan and session text (race names, injury notes, checklists, explanations) is escaped
  wherever it is displayed.
- A request with an unknown field is rejected. Every plan operation re-checks the plan it is
  given, and extending a base plan returns a proposal to confirm, like the other operations.

**Rule changes made while building the engine**
- Quality sessions shrink to fit the week's time per run; long runs in the first 3 weeks are
  plain; after run/walk weeks, volume starts from the last run/walk week, and a longest run stated
  before those weeks no longer caps the first long run; easy runs are at least 15 min at levels
  1–2 and 20 min otherwise.
- Easy runs have a maximum length by level, so weekly volume stops at what the run days can
  hold; a week too small for every run drops runs, and a time trial that does not fit moves to
  a later week or is left out. Each case carries a reason.
- The race counts toward race-week volume, and the taper factor is a ceiling there. When the
  race plus one easy run at the minimum length already exceeds it, the week holds only short easy
  runs before the race.
- A Monday-to-Wednesday race leaves its week with only the race; the taper factors apply to the
  full weeks before it.
- When the pre-race rest days take run days of the week before race week (a Monday or Tuesday
  race), that week's taper factor is a ceiling only, as in race week; it may be empty.
- The first week is never smaller than the planned runs at the easy minimum, with a reason when
  that raises the volume the runner gave.
- The longest run the runner gave caps the first long run, but never below the easy minimum.
- A result may be dated during the plan (for recalibration). For a race plan it must not be after
  the race.
- A new result changes paces, never volume; changing volume inputs needs a new plan.
- A result must imply a VDOT between 15 and 90; anything else is treated as a typo.
- A race plan needs at least 2 runs a week, and custom race distances stop at 50 km.
- A style change applies from a Monday; later weeks grow from the last loaded week at the new rate,
  so volume never jumps at the change.
