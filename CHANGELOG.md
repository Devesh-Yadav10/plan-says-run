# Changelog

What is new in each release of Plan Says Run, newest first, and how to update to it.
In a version like 1.2.3, the last number goes up for fixes, the middle one for something new, and the first one when you have to do something by hand beyond the normal update.

## 1.6.0 - 2026-12-31

Your strength training, guided by openGym. Plan Says Run plans the workouts around your runs, and openGym takes you through them.

### New

- **Strength workouts in openGym (iPhone and Android).** [openGym](https://opengym.ch) is a free and open-source app for strength training. Choose it when you set up a plan, or on Plan under "Strength" for a plan that is already running. You get a few ready workouts for your equipment, your experience and your time. Send each one to openGym with a tap and add it there. On strength days, Today says which one to do.
- **Supersets.** Some smaller exercises come in pairs in openGym, so you spend less time resting. The heavy lifts keep their full rest.
- **Done by itself (iPhone and Android).** When Apple Health or Health Connect has a strength workout on a strength day, that session is ticked, with your time and heart rate. It works with any app that saves there, and with the checklist too.
- **Change your strength training in a running plan.** Session length, days, equipment, focus, or no strength at all: pick the Monday it starts from, and see the change before it applies. Your runs stay as they are.
- **Better strength weeks.** Four sessions a week now include two leg days and upper body, where your days allow it. The plan never puts two leg days next to each other, core takes half an hour at most, and the last two days before your race are free of strength. A plan that is running keeps its sessions until you change it.

openGym can't replace a workout you added before. If one changes, add the new one and delete the old one in openGym.

### Updating

Update phone and server together, on the same day, and the server first. Until the server is updated, changes you make in the new app wait on the phone. If you have no server, just update the app.

1. [Back up](https://github.com/akosbeke/plan-says-run/blob/v1.6.0/docs/SELF_HOSTING.md#back-up) your server first. You need the backup if you ever want to go back, because an older version can't open the updated data.
2. [Update](https://github.com/akosbeke/plan-says-run/blob/v1.6.0/docs/SELF_HOSTING.md#update) the server.
3. On an iPhone, [build the app again](https://github.com/akosbeke/plan-says-run/blob/v1.6.0/docs/SELF_HOSTING.md#build-the-iphone-app). If you have an Apple Watch, [put the app on it](https://github.com/akosbeke/plan-says-run/blob/v1.6.0/docs/SELF_HOSTING.md#the-app-on-your-apple-watch) too.
4. On Android, [download the new version and install it over the old one](https://github.com/akosbeke/plan-says-run/blob/v1.6.0/docs/INSTALL_ANDROID.md#update).

Your data moves over by itself, and backup files you saved earlier still work.

## 1.5.0 - 2026-12-30

Small things around the watch app and your own server.

### New

- **Open the watch app from your watch face.** Add Plan Says Run to a watch face as a complication. One tap opens the app with today's run.
- **Forgot the admin password of your server?** [One command on the server](https://github.com/akosbeke/plan-says-run/blob/v1.5.0/docs/SELF_HOSTING.md#passwords-and-links) now gives you a link to choose a new one. Using the link disconnects all your devices and assistants and removes your calendar link, so connect them again.

The notes of 1.4.0 said that I hadn't compared the watch app with a real treadmill yet. I have now done one short test run on one, and the numbers were spot on.

### Fixed

- When you connect to a server and keep your phone's training, the app now checks its size before it replaces what is on the server. Before, training over the server's limit of 64 MB left the server empty. Details of your runs that only the server has are now saved on your phone first.
- After you restore a phone from a backup and connect to your server again, the details of your runs that the backup left out, such as the charts, come back from the server. If you already connected again with an older version, disconnect and connect once more to get them.
- On the iPhone, a swipe from the left edge no longer starts while a page is still moving in.
- "Delete my data" now also removes the time, distance and steps of your last treadmill run from the iPhone and the Apple Watch. Before, they could stay until the next run.
- If Apple's Workout app doesn't open for an outdoor run, the watch no longer sends you there when the run isn't in it.
- When you discard a treadmill run and Apple Health doesn't delete its distance right away, the watch app now tries again.

### Updating

Update in any order. The new app also works with a server of version 1.4.0, and the new server with the app of 1.4.0. Coming from an older version? Follow *Updating* of 1.4.0 below: the server goes first.

- **Server:** the only thing new here is the command for a forgotten admin password. [Back up](https://github.com/akosbeke/plan-says-run/blob/v1.5.0/docs/SELF_HOSTING.md#back-up) first, then [update](https://github.com/akosbeke/plan-says-run/blob/v1.5.0/docs/SELF_HOSTING.md#update).
- **iPhone and Apple Watch:** [build the app again](https://github.com/akosbeke/plan-says-run/blob/v1.5.0/docs/SELF_HOSTING.md#build-the-iphone-app). If the watch keeps the old version, [put the app on it from the Mac](https://github.com/akosbeke/plan-says-run/blob/v1.5.0/docs/SELF_HOSTING.md#the-app-on-your-apple-watch).
- **Android:** [download the new version and install it over the old one](https://github.com/akosbeke/plan-says-run/blob/v1.5.0/docs/INSTALL_ANDROID.md#update). It brings the two fixes for your own server.

There is nothing else to do by hand, and your data stays as it is.

## 1.4.0 - 2026-12-30

Plan Says Run now has its own app for the Apple Watch. It takes the distance of a treadmill run from the speed you set, instead of a guess from your wrist.

### New

- **An app on your Apple Watch.** It shows today's run and those of the next days. Choose treadmill or outdoor and tap Start. Treadmill runs are recorded right there, and outdoor runs open in Apple's Workout app. It needs watchOS 11 or later.
- **Treadmill runs by speed.** The watch shows the speed to set and works out the distance from it. It taps your wrist 10 seconds before the speed changes, and again at the change. Running at another speed? Tap the number and turn the crown. The later intervals of that kind follow.
- **Live on your iPhone.** Put the phone on the treadmill to read the speed in large numbers. You can also change it there, pause, or go to the next step. A bar at the top shows how much of the whole workout is left.
- **Your speeds come along.** When you save the run, the watch asks how hard it was, and your plan gets the run with the speeds you ran. The app only asks for what is missing, for example when you end intervals early.

The watch app is optional. Without it, all your runs stay in Apple's Workout app as before. With it, treadmill runs are only in our app. Races and tune-ups aren't in it.

I haven't compared the distance with the display of a real treadmill yet. If yours shows something else, please [tell me](https://github.com/akosbeke/plan-says-run/issues).

### Fixed

- An easy treadmill run from the Apple Watch's Workout app is now marked as done by itself. Before, it kept asking for your treadmill speeds, although an easy run doesn't need them. Runs that are still waiting are marked as done too.
- On Today, "Add your treadmill speeds" now stands right under your run. Before, the bar at the bottom could cover it.

### Updating

Update phone and server together, on the same day, and the server first. Until the server is updated, changes you make in the new app wait on the phone. If you have no server, just update the app.

1. [Back up](https://github.com/akosbeke/plan-says-run/blob/v1.4.0/docs/SELF_HOSTING.md#back-up) your server first. You need the backup if you ever want to go back.
2. [Update](https://github.com/akosbeke/plan-says-run/blob/v1.4.0/docs/SELF_HOSTING.md#update) the server.
3. On an iPhone, [build the app again](https://github.com/akosbeke/plan-says-run/blob/v1.4.0/docs/SELF_HOSTING.md#build-the-iphone-app). Xcode now also needs its parts for the watch, even if you have no Apple Watch. Download them once, before you build: `xcodebuild -downloadPlatform watchOS`.
4. If you have an Apple Watch, [put the app on it](https://github.com/akosbeke/plan-says-run/blob/v1.4.0/docs/SELF_HOSTING.md#the-app-on-your-apple-watch).
5. On Android, [download the new version and install it over the old one](https://github.com/akosbeke/plan-says-run/blob/v1.4.0/docs/INSTALL_ANDROID.md#update).

Your data moves over by itself, and backup files you saved earlier still work.

## 1.3.0 - 2026-12-29

In the middle of a race plan in Runna? You can now bring it over and go on here, in the same week.

### New

- **Bring your training from Runna (iPhone, Android and browser, experimental).** In Runna's app, under your profile, choose "Download your data". Runna emails you a link to a zip file. Choose that zip here: tap "Coming from Runna?" when you set up a plan, or "Bring your data from Runna" under Settings, Your data. The file is read on your device.
- **Go on in the same week.** Your race, your running days and the workouts you have done come along, and those count as done. The weeks ahead are planned anew by Plan Says Run from what you ran lately, because Runna's file doesn't hold them. You see everything before it is saved.
- **Your runs and other activities come too,** such as strength. Activities that Runna got from Strava stay out.
- **If you already have a plan here,** you choose: replace it, and it moves to your past plans, or add only your runs and keep it.
- **Bring a newer file later,** and it updates the plan you brought over. No run comes in twice.

Only a race plan that is still going can go on here. From any other plan your runs come in, and you then set up a new plan. Files in miles, in other languages or from other kinds of plan haven't been tried with real data yet. If something looks wrong, please [tell me](https://github.com/akosbeke/plan-says-run/issues), but don't attach the file: issues are public.

Plan Says Run is not connected to Runna in any way.

### Fixed

- When two apps saved the same run and you delete one of the two, the planned run stays done with the other.

### Updating

Update phone and server together, on the same day, and the server first. Until the server is updated, changes you make in the new app wait on the phone. If you have no server, just update the app.

1. [Back up](https://github.com/akosbeke/plan-says-run/blob/v1.3.0/docs/SELF_HOSTING.md#back-up) your server first. You need the backup if you ever want to go back.
2. [Update](https://github.com/akosbeke/plan-says-run/blob/v1.3.0/docs/SELF_HOSTING.md#update) the server.
3. On Android, [download the new version and install it over the old one](https://github.com/akosbeke/plan-says-run/blob/v1.3.0/docs/INSTALL_ANDROID.md#update). On an iPhone, [build the app again](https://github.com/akosbeke/plan-says-run/blob/v1.3.0/docs/SELF_HOSTING.md#build-the-iphone-app).

Your data moves over by itself, and backup files you saved earlier still work.

## 1.2.0 - 2026-12-28

Plan Says Run is now also an Android app that you can download.

### New

- **The Android app.** [Download and install it](https://github.com/akosbeke/plan-says-run/blob/v1.2.0/docs/INSTALL_ANDROID.md) on a phone with Android 9 or later. It makes your plan and adapts it as on the iPhone, sends your planned runs to a Garmin, COROS or Suunto watch through a free [intervals.icu](https://intervals.icu) account, and can sync with your own server. There is no app for Wear OS watches, and the phone doesn't record runs.
- **Finished runs from Garmin, COROS and Suunto (iPhone and Android, experimental).** If you allow it at intervals.icu, new runs come in when you open the app and mark the planned run as done. One tap adds your past runs too. If you connected before, choose "Get your finished runs" under Settings, Garmin, COROS and Suunto.
- **Runs from Health Connect (Android, experimental).** Runs that your watch or running app saves there come in when you open the app and mark the planned run as done. You can add your past runs too, and other workouts show beside your runs.
- **A notification when your run is in (Android).** If you choose it, the app looks for your run on days with a hard session, also while it is closed, and asks how it felt.
- **Your sessions in the phone's calendar (Android),** as on the iPhone.
- **Runs from other apps count (iPhone).** A run that another app saved in Apple Health now marks the planned run of that day as done when it covers at least half of it. You can unlink it.
- **Suunto watches (experimental).** Your planned runs reach them through intervals.icu. COROS is no longer experimental.

### Fixed

- After you restore a phone from a backup, the app asks you to connect to your server again and keeps the changes it hadn't sent. Before, it forgot both.
- Setup no longer lets you choose fewer days than runs a week.
- The welcome no longer comes back after you connect to a server that already has your training.

### Updating

Update phone and server together, on the same day, and the server first. Until the server is updated, changes you make in the new app wait on the phone.

1. [Back up](https://github.com/akosbeke/plan-says-run/blob/v1.2.0/docs/SELF_HOSTING.md#back-up) your server first. You need the backup if you ever want to go back.
2. [Update](https://github.com/akosbeke/plan-says-run/blob/v1.2.0/docs/SELF_HOSTING.md#update) the server, then build the iPhone app again. Your data moves over by itself, and backup files you saved earlier still work.

**If you built the Android app yourself,** change over once to the one you download: Android can't install it over yours. Export your training before you uninstall the old app, as that deletes it. [How to change over](https://github.com/akosbeke/plan-says-run/blob/v1.2.0/docs/INSTALL_ANDROID.md#change-from-an-app-you-built-yourself). Later versions install over it.

## 1.1.0 - 2026-12-26

### New

- **Garmin and COROS (iPhone).** Connect a free [intervals.icu](https://intervals.icu) account in Settings, and your planned runs go to your watch, step by step with their paces. They stay up to date when your plan changes. Garmin gets the runs of the next seven days. COROS is experimental.

### Updating

Update phone and server together, on the same day.

1. [Back up](https://github.com/akosbeke/plan-says-run/blob/v1.1.0/docs/SELF_HOSTING.md#back-up) your server first. You need the backup if you ever want to go back.
2. [Update](https://github.com/akosbeke/plan-says-run/blob/v1.1.0/docs/SELF_HOSTING.md#update) the server and build the app again. Your data moves over by itself, and backup files you saved earlier still work.
3. If you use the app in a browser, sign in there once more.

Until both are updated, changes wait on the phone. An app that isn't updated yet only says that it can't reach the server.

## 1.0.1 - 2026-12-26

### New

- [A privacy page](https://plansays.run/privacy) that says what happens to your training and health data.

### Updating

Update in any order. The app and the server work as before.

## 1.0.0 - 2026-12-25

The first release of Plan Says Run, a free and open-source running coach.

### New

- **A plan for your goal.** Your first run/walk, a race up to 50 km, a base without a race, or an easy return after one. Every session says what it is for.
- **It adapts, but asks first.** When you miss runs, feel unwell, travel, or face heat or altitude, it suggests a change. You see it before it happens and can undo it.
- **On your Apple Watch.** Your runs appear in the Workout app, step by step, and finished runs come back into your plan through Apple Health.
- **Strength and other sports.** Leg day goes where it won't spoil your next hard run, and the plan makes room for a hike or a ride.
- **Your own server, if you want one.** It keeps your devices in sync, opens the app in any browser, and lets you connect an AI assistant that can change the plan after you say yes.
- **In English, German and Hungarian,** in kilometres or miles.

[Everything it does](https://github.com/akosbeke/plan-says-run/blob/v1.0.0/docs/FEATURES.md), and [a demo](https://demo.plansays.run) to try in your browser.

The iPhone app isn't in the App Store yet: [build it with a Mac and Xcode](https://github.com/akosbeke/plan-says-run/blob/v1.0.0/docs/SELF_HOSTING.md#build-the-iphone-app). Runs can't be recorded or imported in a browser.

### Updating

New here? [Set up a server](https://github.com/akosbeke/plan-says-run/blob/v1.0.0/docs/SELF_HOSTING.md) or build the app, and skip this part.

If you already run Plan Says Run from the branch `main`:

1. [Back up](https://github.com/akosbeke/plan-says-run/blob/v1.0.0/docs/SELF_HOSTING.md#back-up) your server.
2. Change to the releases, once: `git fetch origin`, then `git checkout release`.
3. [Update](https://github.com/akosbeke/plan-says-run/blob/v1.0.0/docs/SELF_HOSTING.md#update) the server and build the app again, both on the same day.
