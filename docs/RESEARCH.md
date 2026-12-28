# Plan Says Run: initial research (2026-12-10)

Reference clone: `reference/openGym` (AGPL-3.0, which matters if you copy code from it).

## How openGym is built

- **iPhone app:** a Capacitor WebView. It's the same React app as the web version, plus about 15
  native Swift plugins (`frontend/ios/App/App`) for Apple Health, Live Activities, widgets,
  notifications and the watch bridge.
- **Apple Watch:** a fully native SwiftUI app (`ios/App/Watch` and `WatchCore`). It runs a
  HealthKit workout session for live heart rate, keeps running with the wrist down, and saves the
  workout to Apple Health.
- **Watch sync** (`docs/WATCH_SYNC.md`):
  - The phone sends the whole workout state to the watch, and the latest copy wins.
  - The watch sends back numbered events from an outbox that keeps each one until the phone
    confirms it, over WatchConnectivity `sendMessage` / `transferUserInfo`.
- **Other watches:** Wear OS (Kotlin) and Garmin Connect IQ (Monkey C) apps share the same protocol.
- **MCP server:** an optional container (`mcp/`), with stdio or Streamable HTTP. It uses scoped
  tokens and OAuth so Claude or ChatGPT can connect as a custom connector, and write tools take a
  `dry_run` to preview before saving.
- **Domain logic** sits in pure, unit-tested helpers (`frontend/src/lib`). The AI coach is optional
  (`api/coach`).
- **No WorkoutKit:** openGym doesn't send workouts into Apple's own Workout app.

## Runna features (public sources; screenshots would fill the gaps)

**Plan inputs**
- Goal distance: 5K, 10K, half, marathon, ultra or custom. Beginner plans: New to Running, Return
  to Running, Path to parkrun.
- Race date (plans up to 26 weeks), ability level (Beginner to Elite), experience, training days,
  and an optional B-race.
- An **estimated current race time drives every pace**. It works like a VDOT-style
  single-number model.

**Sessions**
- Easy, recovery, long (some with pace), tempo, intervals and time trials.
- Strength, mobility and Pilates sessions, which stay in the app.
- Targets are pace only; beginner plans use effort.

**Adaptation (Runna suggests and you accept)**
- **Pace Insights:** after a consistent pattern of beating or missing targets, suggests a new race
  time.
- **Mileage Insights:** suggests rebuilding or adding volume.
- **Plan Realignment:** after 3 or more missed sessions or a missed week.
- **Moving sessions:** drag and drop within ±1 week.
- **Manual changes:** you can change ability, volume or difficulty.
- **Reduced intensity:** "Not feeling 100%" eases or removes pace targets for 3–14 days.
- **Holiday Mode.**
- **Heat adjustment (Jul 2026):** adapts paces to the heat and humidity forecast.
- **It doesn't use sleep or HRV data.**

**Other**
- Plan Replay, Upcoming Plans queue and post-race recovery plans.
- Race-day pacing guides.
- At most one hard session a week in 7-day plans (Nov 2026).

**Watch**
- Runna has its own watchOS app: haptics at each step, faster/slower pace screen, voice cues,
  and Double Tap to end a lap.
- It also pushes workouts through WorkoutKit into Apple's Workout app.
- On Garmin it pushes to the Connect calendar, two weeks ahead.

**Garmin Coach, for comparison**
- Re-plans daily from training load, recovery and HRV/sleep readiness.
- Targets heart rate, pace or both.

## Apple: WorkoutKit (iOS 17+ / watchOS 10+), no watch app needed

- **Building a workout:** a `CustomWorkout` has a warmup, then `IntervalBlock`s of
  `IntervalStep`s, then a cooldown.
- **Step goals:** distance, time or energy.
- **Alerts:** `SpeedRangeAlert` (pace), heart-rate zone or range, cadence, and power.
- **Scheduling:** `WorkoutScheduler.shared.schedule(plan, at:)` places the workout in the Workout
  app under your app's name and icon.
- **Limits:**
  - The scheduler cap is about 50 workouts (forums say so; Apple doesn't document it).
  - The iPhone app must run to sync, because there's no server push.
  - Alerts are Apple's generic ones, not custom voice coaching.
  - Since iOS 26, Series 4 and 1st-gen SE watches can't use this route.
- **Results come back through HealthKit:**
  - `HKWorkout` and its `workoutActivities`, one per segment.
  - The GPS route from `HKWorkoutRoute`.
  - Heart rate, speed and cadence samples.
  - An effort score (iOS 18).
- **Who uses it:** TrainingPeaks uses only WorkoutKit; Runna uses WorkoutKit and its own watch app.

## Garmin and Strava

- **Garmin Training API:** limited to approved business partners, and new applications are paused
  (2026). Not realistic for this project.
- **Decided (2026-12-25): intervals.icu,** which passes planned workouts on to Garmin, COROS and Suunto. The app
  writes them to its calendar (`CALENDAR:WRITE`) as workout text. If Garmin ever ends that access, applying
  for Garmin's own developer access is the next step.
  - Lengths in km, miles, metres and minutes and paces per km and mile arrive exactly.
  - A pace inside the name of a step is taken as its target, unless it is in brackets.
  - Workouts have to be saved in one request (`events/bulk`). Saved one after another, the last ones often
    don't reach Garmin until the next change in the coming 7 days.
  - It passes on only the next 7 days, today included, and new workouts can take some minutes to arrive.
  - COROS: runs arrive in its training calendar (seen 2026-12-26).
  - Suunto: workouts are SuuntoPlus Guides. Users find them on the watch, not in the app's calendar, and
    report no pace ranges on a Race S (forum of intervals.icu, 2022 and April 2026). Not tried yet.
  - The watch shows paces only when a threshold pace for running is set at intervals.icu.
- **Finished runs from intervals.icu (2026-12-27):** the app reads them with `ACTIVITY:READ`. Not proven with
  a real account yet.
  - `GET /api/v1/athlete/0/activities` with `oldest`, `newest` and `fields`: the list, one request per check.
    An entry names its `source`, such as `GARMIN_CONNECT`, `COROS`, `SUUNTO` or `STRAVA`, and can have an
    `average_heartrate`.
  - The same list with `limit=500`, `oldest=1970-01-01` and `newest` as `<day>T23:59:59`: past runs, a page at a
    time. The next page starts at the oldest day of the one before, as that day can go on there. A short
    page doesn't prove the end, so reading ends when a page brings no older day: one small request more.
    An answer with more than 500 entries means that `limit` was ignored and it is everything.
  - `GET /api/v1/activity/{id}/intervals`: the laps, in `icu_intervals`.
  - `GET /api/v1/activity/{id}/streams.json?types=time,distance,heartrate`: the curves. The position
    (`latlng`) is never asked for.
  - Limits are for the whole app: 100 requests a day per connected runner, at least 5,000 and at most 50,000
    in total. A 429 can say how long to wait in `Retry-After`.
  - To check with a real account:
    - whether the app's registration allows `ACTIVITY:READ`, and whether signing in again replaces the
      old access;
    - the shape of a run with laps, a treadmill run and one that isn't analysed yet;
    - how to tell laps from the intervals that intervals.icu works out itself;
    - whether the web view can read `Retry-After` (without it the app waits 15 minutes);
    - what a Garmin entry looks like if Garmin stops sharing;
    - whether `limit` and a range from 1970 work, and `newest` with a time;
    - whether the list is sorted by local day, newest first, as reading page by page needs;
    - whether `average_heartrate` is there, and close to the average of the curve;
    - what old Garmin entries look like, from before the watch was linked: whole, or empty and so left out.
- **Checks on Android while the app is closed (2026-12-28):** Android's own `JobScheduler`, not WorkManager.
  - WorkManager uses `JobScheduler` underneath, so it isn't more reliable. It would add a library, a database,
    a part that starts with the app and more permissions.
  - A job kept over a restart needs `RECEIVE_BOOT_COMPLETED`, one that waits for a connection needs
    `ACCESS_NETWORK_STATE` for apps built for Android 14 and later. Android 13 and later ask for
    `POST_NOTIFICATIONS`.
  - Android decides when a job runs. An app that is rarely opened waits longer, and one that the runner
    force-stops gets none until it is opened again.
- **Other ways with Garmin:**
  - FIT workout files.
  - `python-garminconnect`: unofficial and fragile.
  - Your own Connect IQ app, as openGym does.
- **Strava API policy (Jun 2026):** using Strava data in AI applications is banned. **Don't build
  on the Strava API.** Read activities from HealthKit, intervals.icu or FIT uploads instead.

## Existing open-source projects

- There is almost no open-source plan generator; `hoovercj/time-to-run` only serves fixed plans.
  The VDOT (Daniels–Gilbert) formulas are public.
- MCP servers exist for intervals.icu (mvilanova, eddmann, hausii), Garmin workouts (st3v), and
  Strava (several; these may now conflict with Strava's AI policy).

## Proposed architecture

1. **Backend and web:** keep openGym's shape: a self-hosted API, a web app, and an MCP container
   in front of the API.
2. **Plan engine:** deterministic and unit-tested.
   - Turn a recent race time into a VDOT and its pace zones.
   - Build a periodised plan (base, build, peak, taper) from goal distance, date, days per week,
     long-run day and level, with weekly volume increases capped.
   - Adaptation rules: suggest a new VDOT from pace adherence, realign after missed sessions,
     reduce intensity, holiday mode.
   - The AI never invents paces. It calls engine tools through MCP (`dry_run`, then confirm).
3. **Apple, phase 1:** a thin native iOS app (SwiftUI, or a Capacitor plugin) that pulls the plan
   from the server and schedules the next 7–14 days with WorkoutKit. It reads finished runs back
   from HealthKit and uploads them. You get pace alerts, GPS and the heart-rate zone alerts free.
4. **Apple, phase 2 (optional):** your own watchOS app for voice coaching, faster/slower guidance
   and adjusting the run while you're on it, using openGym's watch-sync design as the template.
5. **Garmin:** through intervals.icu, or later your own Connect IQ app.
