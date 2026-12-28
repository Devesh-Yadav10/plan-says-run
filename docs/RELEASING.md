# Make a release

A release is a git tag such as `v1.1.0`, the branch `release` at that tag, and a GitHub release with
notes a runner understands. You prepare it in a pull request. The owner merges it, and that merge is
the yes to publish: CI then creates all three. Nobody tags or publishes by hand.

Once the owner has switched it on, CI also adds an APK for Android phones to the GitHub release: see
[The Android download](#the-android-download).

CI publishes when [CHANGELOG.md](../CHANGELOG.md) has a section for the `version` in the root
`package.json`. An ordinary merge has none for a new version, so it publishes nothing.

Run every command from the top folder, with Node 24. The examples release 1.1.0 after 1.0.0: put your
own numbers in their place.

## 1. See what is new

```
git fetch --tags origin
git tag --list 'v*' --sort=-v:refname
git log --oneline v1.0.0..origin/main
```

The second command shows the last release at the top. The third lists every pull request merged since.
Read the ones whose title doesn't tell you what a runner notices: `gh pr view <number>`.

For the first release there is no tag yet: see [The first release](#the-first-release).

## 2. Choose the number

| Number          | When                                                                                             |
| --------------- | ------------------------------------------------------------------------------------------------ |
| Patch: `1.0.1`  | Only fixes                                                                                       |
| Minor: `1.1.0`  | Something new                                                                                    |
| Major: `2.0.0`  | A runner or server owner has to do something by hand beyond the normal update                    |

Having to update phone and server together doesn't make it a major release: that is a line in the notes.
Propose the number to the owner with the list of changes, and wait for the answer.

## 3. Find out how to update

Compare the versions that decide how phone and server work together:

```
git grep -E 'const (MIN_CLIENT_VERSION|MIN_SERVER_VERSION|ENGINE_VERSION|SYNC_VERSION) =' v1.0.0 -- packages
git grep -E 'const (MIN_CLIENT_VERSION|MIN_SERVER_VERSION|ENGINE_VERSION|SYNC_VERSION) =' origin/main -- packages
```

Take the first row that fits:

| Since the last release                                  | Write under *Updating*                                                                                                  |
| ------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `MIN_CLIENT_VERSION` or `MIN_SERVER_VERSION` went up     | Update phone and server together.                                                                                       |
| `ENGINE_VERSION` went up                                | Update the server first. Until then it refuses changes from an updated phone, and they wait on the phone.                 |
| None of these                                           | Update in any order.                                                                                                    |

Then look for a change in what phone and server exchange that did not raise `SYNC_VERSION`:

```
git diff v1.0.0 origin/main -- packages/training/src packages/server/src/sync.ts packages/app/src/lib/sync
```

A test notices a new export version, stored format or operation. It can't see that an existing one now
behaves differently. If you find that, stop and fix it in a pull request of its own before the release:
raise `SYNC_VERSION`, add its entry in `packages/app/src/lib/sync/syncVersion.test.ts`, and raise the
minimum versions if an older side can't take it.

## 4. Prepare the branch

```
git switch -c chore/release-1.1.0 origin/main
npm version 1.1.0 --no-git-tag-version
```

`npm version` changes `package.json` and `package-lock.json`. It also spreads the `workspaces` line in
`package.json` over three lines, which is harmless.

Add the section at the top of `CHANGELOG.md`, below the introduction:

```
## 1.1.0 - 2027-01-31

### New

- Move a session to another week.

### Fixed

- The long run no longer lands on a day you don't run.

### Updating

Update the server first, then the app.
```

- The heading must have exactly this form, with the day of the release. The tests check it.
- Write in English, for runners: what they can do now or what works again. Leave out changes they can't
  notice, and name no files or packages.
- Leave out *New* or *Fixed* when it would be empty. *Updating* is always there, with what to update
  and anything to do by hand.
- Write links with their full address. The same text becomes the GitHub release, where a relative link
  doesn't work.

Also make the README changes that waited for this release. Commit, then look at what CI would publish:

```
git commit -am "chore: release 1.1.0"
node packages/app/scripts/release.ts --dry-run
```

It needs `gh`, signed in, and changes nothing on GitHub. It must list three things: the tag, the branch
and the GitHub release. If one is missing, it exists already: find out why before you go on. "No notes
for 1.1.0: nothing to release" means that `CHANGELOG.md` has no section with this version: compare its
newest heading with `package.json`. The commit it shows is the one on your branch; the merge makes the real one. Never run the script without
`--dry-run`: only CI does.

## 5. Open the pull request

First show the owner the notes and change what they ask for. Their merge approves the notes too. Then
push the branch with its full name. A plain `git push` is refused, because the branch follows
`origin/main`:

```
git push -u origin chore/release-1.1.0
```

Open the pull request with the title `chore: release 1.1.0`. Put this list in the description and tick only what you have seen pass:

```
- [ ] CI
- [ ] Server smoke test: `npm run smoke -w @plansays/server`
- [ ] Full simulator run: `npm run ios:simtest`
- [ ] Phone and Watch checks still open: (list them, or "none")
- [ ] No change in sync behaviour without a new `SYNC_VERSION`
- [ ] *Updating* matches the minimum sync versions and `ENGINE_VERSION` since the last release
- [ ] The notes match what was merged since the last release
```

- The smoke test needs Docker running. CI doesn't run it, so run it before each release.
- Start the full simulator run only after the owner says go. It needs a booted iPhone simulator and
  Docker running.
- The phone and Watch checks are the owner's.

If something else is merged first, update the branch and check the number, the notes and *Updating*
again. Untick the checks that ran on the old code and run them again. A new simulator run needs a new go.

## 6. Merge

The owner merges. **Merge nothing else until the release is published**, for two reasons:

- CI tags the commit it has checked. If a later merge is checked first, the release contains a change
  that its notes don't mention.
- If a workflow file such as `ci.yml` changes on `main` in the meantime, GitHub refuses to let CI move
  `release` to the older commit.

With the Android download on, also wait until all files of the APK are there. A later merge can add them too, but then
two runs do the same work.

## 7. Check it

Follow the CI run of the merge. It takes a while, and the `release` job comes after the checks:

```
gh run list --branch main
```

When it has succeeded:

```
git ls-remote origin refs/tags/v1.1.0 refs/heads/release
gh release view v1.1.0
```

- The first command shows the same commit twice.
- The GitHub release has the notes of this version.
- The [demo](https://demo.plansays.run/) shows `1.1.0` at the bottom of Settings, without a `+` and a
  commit behind it. Cloudflare builds it and the website, and finishes later than the job.
- The [website](https://plansays.run/) opens, and its features page is current.
- With the Android download on, `gh release view v1.1.0 --json assets --jq '.assets[] | "\(.name) \(.digest)"'` shows
  three files: `plan-says-run-1.1.0.apk`, `plan-says-run-1.1.0.apk.sha256` and `plan-says-run.apk`. The two that end in
  `.apk` have the same digest. The job `android-release` makes them after `release`, so they come some minutes later.
- With the Android download on, the [link to the newest APK](#the-link-to-the-newest-apk) downloads the app.

Tell the owner what you checked, and what is still open.

## When something goes wrong

**CI fails on `main` after the merge.** Nothing is published yet, because the `release` job waits for the
other two. If it was a passing problem, such as a download that failed, run the failed jobs again. Otherwise fix it
with a normal pull request, and add the fix to the notes if a runner would notice it. The version has no
tag yet, so that merge publishes it.

**The `release` job breaks halfway.** Run it again: on GitHub, open the run and choose Re-run failed jobs. It
does only what is missing, on the commit that has the tag.

**GitHub refuses the push of `release`** because a workflow file on `main` changed after the tag. Running
the job again doesn't help. The owner moves the branch by hand to the commit of the tag:

```
git fetch --tags origin
git push origin 'v1.1.0^{commit}:refs/heads/release'
```

If git refuses this push too, stop and read its message. "non-fast-forward" means that `release` is not
behind the tag; it can also be that you lack the rights. Never add `--force`. After the push, run the failed job again, which creates the GitHub release.

**The job says that a newer version is already released, or that `release` is not behind.** The number is
too low, or `release` was moved by hand. Don't delete a tag or move the branch back: ask the owner. If the
run belongs to a merge from before the release, ignore it: it only finished late.

**A job that starts with `android` fails.** The release itself is complete and stays as it is; only the APK is
missing. This is also so for the job `android`, which the APK waits for but the release doesn't. The message says what is wrong, such as a secret that isn't there. Fix it and choose Re-run
failed jobs within a week, or wait for the next merge, which tries again. A finished APK that is on a release is never
replaced: a rerun takes it from there and adds only what is missing. Until `plan-says-run.apk` is there, the
[link to the newest APK](#the-link-to-the-newest-apk) leads to a missing page, so don't leave this for later. If the APK itself is bad, release a patch. If the fault is in the code of the release, a rerun
doesn't help, as the APK is built from the tag: release a patch.

**The release is bad.** Fix it on `main` and release a patch, such as `1.1.1`. `release` never moves back,
and a published tag never changes. There are no fixes for older versions: every release is made from `main`.

## The Android download

When the variable `ANDROID_DOWNLOAD` is `on`, three jobs of CI run after `release`:

- `android-plan` looks whether the newest version has a GitHub release on which a file of the APK is missing.
- `android-build` then builds the app from the tag, without a signature. It runs the code of many packages, so it
  can't read the key.
- `android-release` signs the app, checks it, and uploads three files: the checksum, `plan-says-run-<version>.apk`, and the
  same APK once more as `plan-says-run.apk`. It is the only job that can read the key, and it runs nothing but Android's
  own tools and a script of this project.

Before the upload it checks the certificate, the app id, the version, the permissions, and that the app is not a debug build. While
the variable is missing or has another value, all three are skipped and releases work as before.

You can also start CI by hand, which makes a try build that is not published.

### The link to the newest APK

This address never changes and always gives the APK of the newest release:

```
https://github.com/akosbeke/plan-says-run/releases/latest/download/plan-says-run.apk
```

GitHub looks for the file on the newest release only. So the link leads to a missing page from the moment a release is
published until its APK is there, which takes some minutes, and for as long as the newest release has none.

### Set it up once

Only the owner can do this. The commands need `gh`, signed in, and `keytool`, which comes with a JDK. Do the steps in this
order. Steps 6 to 8 work only once these jobs are on `main`.

**1. Make the key.** There is one key for as long as the app exists: Android installs an update only when it has the
same signature. Without the key, every runner has to uninstall the app before they can install the next version. Do this
in a new folder outside every repository:

```
keytool -genkeypair -keystore plan-says-run.p12 -storetype PKCS12 -alias plansays-apk-key \
  -keyalg RSA -keysize 4096 -validity 10950 -dname "CN=Plan Says Run"
```

It asks for a password: take a long one from your password manager. The key itself gets the same password. Everyone can
read the name after `CN=`, so it is the app's and not yours.

**2. Keep two copies outside GitHub.** Nobody can read a secret back from GitHub. Keep `plan-says-run.p12` and its
password in two places that don't fail together, for example your password manager and an encrypted USB stick. Then
open one of the copies to see that it works. It asks for the password and prints the certificate:

```
keytool -list -v -keystore plan-says-run.p12
```

Keep the line that starts with `SHA256:` for step 5. It is not secret.

**3. Make the environment.** On GitHub: Settings, Environments, New environment, with the name `android-release`. Under
*Deployment branches and tags* choose *Selected branches and tags*, then *Add deployment branch or tag rule*, type
*Branch*, with the name `main`. Add nothing else. This rule keeps pull requests and other branches away from the key, so
**do it before you add the secrets**. CI checks it, and stops when any other branch or tag may use the environment.

The key is only as safe as `main`: whoever may merge there can change what CI does with it. If anyone but you ever gets write
access, also turn on *Required reviewers* here, with yourself. You then approve each signature by a click.

**4. Add the four secrets** to this environment, not to the repository. In the folder with the key:

```
base64 < plan-says-run.p12 | gh secret set ANDROID_KEYSTORE_BASE64 --env android-release --repo akosbeke/plan-says-run
gh secret set ANDROID_KEYSTORE_PASSWORD --env android-release --repo akosbeke/plan-says-run
gh secret set ANDROID_KEY_ALIAS --env android-release --repo akosbeke/plan-says-run
gh secret set ANDROID_KEY_PASSWORD --env android-release --repo akosbeke/plan-says-run
```

The last three ask for the value: the password, `plansays-apk-key`, and the same password again. GitHub hides each of
these texts in the logs, which is why the alias is a name that is used for nothing else.

Then look where they are. The first command must list all four, and the second none of them, as every branch could read a
secret of the repository:

```
gh secret list --env android-release --repo akosbeke/plan-says-run
gh secret list --repo akosbeke/plan-says-run
```

At the end, delete the file in this folder if it is not one of your two copies.

**5. Add the certificate as a variable of the repository,** with what followed `SHA256:` in step 2:

```
gh variable set ANDROID_CERT_SHA256 --repo akosbeke/plan-says-run
```

**6. Make a try build.** On GitHub: Actions, CI, Run workflow, branch `main`. Or:

```
gh workflow run ci.yml --ref main --repo akosbeke/plan-says-run
```

It runs all checks first, so it takes a while. The APK is then at the bottom of the page of the run, under *Artifacts*: a
zip file with the name `android-try-build`. It has the real signature but is on no release. The other one,
`android-unsigned`, can't be installed.

**Everyone who is signed in to GitHub can download it,** because the repository is public. GitHub deletes it after seven
days, and you can delete it earlier on the same page. It holds no secret: it is the app from `main`.

**7. Try it on a real phone.** An app from a debug build has to go first: export its training, uninstall it, install the
try build and restore. Then check at least:

- first launch, setup and Today, and the app after a restart of the phone;
- export and restore, and Delete my data;
- the server: sign in, change something on both sides;
- a real sign-in at intervals.icu, and a planned run that arrives on the watch;
- Health Connect: Android asks for the permissions, and a run of a real watch app comes in;
- the calendar, the notification after a run, and a day with the app closed;
- a second try build, made after another merge, installs over the first and keeps the training.

**8. Switch it on,** before you merge the release that shall have the first APK:

```
gh variable set ANDROID_DOWNLOAD --body on --repo akosbeke/plan-says-run
```

The next merge to `main` also adds what is missing of the APK to the newest release, if that release already contains the job. For
releases up to 1.1.0 it does nothing. To switch it off again, set the variable to `off`.

**If the key gets out,** delete the four secrets at once and switch the download off. Whoever has the key can make an app that
Android accepts as an update of ours. There is no way to call it back: the app needs a new key, and every runner a new
installation.

### The first Android release

Until then nothing may say that the app can be downloaded. In the pull request of the first release with an APK, change:

- `docs/INSTALL_ANDROID.md`: the box "There is no download yet" goes. Under *Check the file*, add the SHA-256 of the
  certificate, which a runner can compare with `apksigner verify --print-certs`.
- `docs/FEATURES.md`: "Neither phone app can be downloaded yet. For now you build it yourself" becomes: the Android app can be
  downloaded, with a link to INSTALL_ANDROID.md, and you build the iPhone app yourself. The website's features page is
  made from it.
- `docs/SELF_HOSTING.md`: the same in *What you need* ("Neither can be downloaded yet"). In *Build the Android app*, "For now this
  is a test build that you make yourself" becomes a link to INSTALL_ANDROID.md for everyone who doesn't want to build it. Under
  *Update*, "Update the app too (get the new files and build it again)" also names the new APK.
- `README.md`: a line for Android under *Run it yourself*, linked to INSTALL_ANDROID.md on the branch `release`.
- `packages/site/index.html`: a card "On your Android phone" under *Start here*.
- `CHANGELOG.md`: that the Android app can be downloaded, with the full address of INSTALL_ANDROID.md.
- `packages/app/scripts/androidGuide.test.ts`: it fails until its test "says nowhere that the app can be downloaded already"
  is removed.

At intervals.icu, the owner also updates the description of the app.

### Google's developer verification

What Google's pages said on 28 December 2026. Look again before you decide:
[overview](https://developer.android.com/developer-verification),
[questions](https://developer.android.com/developer-verification/guides/faq).

- **Now:** Google checks only apps from some stores, in Brazil, Indonesia, Singapore and Thailand, since 30 September 2026. It
  doesn't apply yet to an app that a runner downloads and installs directly. So the first download doesn't need it.
- **In 2027:** Google wants to extend it to all apps on certified phones with Android 8 or later, worldwide. There is no exact date yet. A
  runner can then install or update an app that isn't registered only after turning on Android's advanced flow, which takes a
  day once, or from a computer with ADB.
- **What registering takes:** an account in the Android Developer Console for $25, a photo ID, a proof of address, an email address and
  a phone number. Then the app id `run.plansays.app`, the SHA-256 of the certificate from step 2, and an APK that you sign with
  the key to prove that it is yours. Google says that it takes about 10 minutes with everything ready; the review comes on top.
  The pages read don't say how much of this others can see: check it before you sign up.
- **The free account** needs no ID, but covers at most 50 devices, so it is no use for a public download.

Suggestion: register soon after the first download, and before Google gives the date for all countries. Registering early also keeps
someone else from claiming the app id first. This is the owner's decision, and nothing in this project does it.

**Health Connect:** Google describes a declaration and a review of the health permissions for apps on Google Play. Its pages don't say
whether an app from elsewhere needs an approval. On emulators with the real Health Connect, the app could ask and read without one.
The real phone in step 7 has to confirm it. Before an app goes to Google Play, the declaration is needed.

## The first release

For 1.0.0 there is no last tag, so skip the comparisons in step 3. Everything counts as new.

The pull request also holds:

- `CHANGELOG.md`: the section introduces the app in a few lines and links the [features](FEATURES.md). It
  doesn't list every earlier pull request.
- *Updating*, for a server that follows `main`: run `git fetch origin` and `git checkout release` once, then
  update as usual. Update phone and server together.
- [SELF_HOSTING.md](SELF_HOSTING.md): clone with `-b release`, update with `git pull`, go back with the tag
  and the backup. The sentence that there is no v1 yet goes.
- `README.md`: the sentence that there is no v1 yet goes.
- The links to the guides in the README and on the website point to the branch `release`. They work once
  the release exists.
- `CLAUDE.md`: the demo is live from `release`.

After the release, each after the owner's yes:

- Cloudflare builds the demo and the website from `release`. Until then they build from `main`, and the demo
  shows a `+` and a commit behind the version.
- A rule on GitHub protects `release` and the `v*` tags from deletion and force pushes. CI must still be
  able to create the tags and move `release` forward.
