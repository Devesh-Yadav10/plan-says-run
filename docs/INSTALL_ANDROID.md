# Install the Android app

The Android app isn't in the Play Store. You download it from GitHub as an APK, which is the file Android
installs an app from.

Every version is also under [the releases](https://github.com/akosbeke/plan-says-run/releases), with what is
new in it. There, open *Assets*: the two files that end in `.apk` are the same app.

You need a phone with Android 9 or later. A server is optional: see [below](#with-your-own-server).

## Install

1. On the phone, [download the newest version](https://github.com/akosbeke/plan-says-run/releases/latest/download/plan-says-run.apk).
   If the page isn't found, a new version is just being made: try again in half an hour.
2. Open the downloaded file, `plan-says-run.apk`.
3. The first time, Android asks whether your browser may install apps. Allow it in the settings that open, and
   go back. You can take this away again after the installation.
4. Tap *Install*.

Android or Google Play Protect may show more, because the app doesn't come from the Play Store:

- **"App scan recommended".** Play Protect doesn't know the app yet and offers to send it to Google for a scan.
  Your training isn't part of that: only the app is.
- **The developer isn't verified.** From 2027 on, Google wants to check who makes an app on almost every
  Android phone. If this app isn't registered with Google by then, you first have to turn on *Allow apps from
  unverified developers* in Android's developer options, which takes a day. How that works:
  [Google's guide](https://support.google.com/android/answer/17588095).

If Android says something else, or warns that the app is harmful, don't install it. Please
[tell me](https://github.com/akosbeke/plan-says-run/issues) what it said.

## With your own server

- It needs version 1.4.0 or later of Plan Says Run.
- Its certificate has to be one that Android trusts by itself, as all three ways in the
  [server guide](SELF_HOSTING.md#2-choose-the-address) give you. A certificate of your own private authority works only in an
  app that you built yourself.
- On Android 17 and later, Android asks whether the app may connect to nearby devices when the server is in your home
  network. Allow it, or the app can't reach the server.
  [More about this](SELF_HOSTING.md#build-the-android-app).

## Update

The app doesn't look for updates by itself. [Download the new APK](https://github.com/akosbeke/plan-says-run/releases/latest/download/plan-says-run.apk) and install it over the old one. Your training
and settings stay, so never uninstall the app first.

If you use a server, read *Updating* in the notes of the release: often the server has to be updated first.

To hear about a new release, open [the project on GitHub](https://github.com/akosbeke/plan-says-run) and choose
*Watch*, *Custom*, *Releases*, for which you need a free account. Or add
`https://github.com/akosbeke/plan-says-run/releases.atom` to a news reader.

**Android refuses the update.** There are two usual reasons:

- You have an app that you or someone else built, not one from the releases. See the next part.
- The installed app is newer than the file. Android never goes back to an older version.

## Change from an app you built yourself

Android sees an app you built and the one from the releases as made by different people, so one can't update the
other. Take your training with you. First check two things: the release must be at least as new as the app you built, or it
can't read your file, and with a server, that its certificate fits (see above).

1. In the old app, open Settings, *Your data* and export everything. Save the file outside the app, for example in
   Downloads, and check that it is there.
2. If the calendar is on, turn it off in Settings. Otherwise the old calendar stays on the phone.
3. Uninstall the old app. **This deletes the training on the phone.**
4. Install the app from the releases and restore the file. With a server, connect to it instead and keep the
   server's training.
5. Connect Garmin, COROS or Suunto and Health Connect again if you used them.

## Check the file

You don't have to do this. Android itself accepts an update only from the maker of the installed app.

**Did it arrive complete?** Each release has a file with the checksum of its APK, ending in `.sha256`. On a
computer, run the command for your system and compare the result with the text in that file:

- Linux: `sha256sum plan-says-run.apk`
- Mac: `shasum -a 256 plan-says-run.apk`
- Windows: `certutil -hashfile plan-says-run.apk SHA256`

**Does it come from this project?** Every APK is signed with the same certificate. `apksigner`, which comes with the
build tools of the Android SDK, shows it:

```
apksigner verify --print-certs plan-says-run.apk
```

The SHA-256 digest of the certificate must be:

```
4126bad5c3e19cca5c0000b468bbbb63c289c7f96615503a5e64be68dfa39614
```
