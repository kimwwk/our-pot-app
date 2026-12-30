# Releasing Our Pot

Every release goes out as a **beta first**. The beta reaches the owner's phone
through the Google Play **internal testing** track and talks to the **beta API**.
Once the owner approves that exact beta, the same commit is rebuilt with the
**production API** and sent to the Play **production** track.

```mermaid
flowchart LR
    D[develop] -->|Release Beta<br/>run by hand| B["vX.Y.Z-beta.N<br/>beta API<br/>Play internal testing"]
    B -->|owner tests on phone| OK{owner approves?}
    OK -->|no: fix on develop| D
    OK -->|yes| P["Release Production<br/>beta_tag = vX.Y.Z-beta.N<br/>production API<br/>Play production"]
    P -->|PR from vX.Y.Z| M[main]
```

| Workflow | Trigger | API | Version | Goes to |
|---|---|---|---|---|
| Release Beta (Play internal testing) | by hand, from `develop` | `our-pot-api-beta.kivov-digital.workers.dev` | `X.Y.Z-beta.N` | Play internal testing |
| Release Production (Play production track) | by hand, from `develop`, with a beta tag, after the owner approves the run | `our-pot-api.kivov-digital.workers.dev` | `X.Y.Z` | Play production + GitHub release |
| Build Android AAB (Test) | by hand | production | `X.Y.Z` | workflow artifact only, **never upload it to Play** |
| Build Android APK (Dev) | by hand | production | `X.Y.Z`, app id `com.ourpot.app.dev` | workflow artifact only |
| Play status (read-only) | by hand, from `develop` | none | none | nothing: reads Play, writes the run summary |
| Play listing (check or send) | by hand, from `develop`; send also needs the owner's approval of the run | none | none | check: nothing, reads Play, writes the run summary. send: the store listing on Play |

Nothing runs on a push, tag, schedule or another workflow, and nothing moves a
build from one track to another by itself. The Test AAB carries the production
versionCode of its version: uploading it to Play would use up the code the real
production release needs.

## Branches, tags and keys

- **`develop`** is the default branch. Betas and production builds are made from
  it, and both workflows refuse to run from any other branch.
- **`main`** is production. It is brought up to each production release
  afterwards (see step 9 of the production release), and Vercel deploys the
  production web app from it.
- **Tags**: `vX.Y.Z-beta.N` are made only by Release Beta and `vX.Y.Z` only by
  Release Production. A tag ruleset stops `v*` tags from being moved or deleted;
  they are the record of what was tested and what shipped. `v*` tags do not start
  any build.
- **Play keys** are GitHub *environment* secrets, never repository secrets:
  `PLAY_BETA_SERVICE_ACCOUNT_JSON` in the `play-beta` environment (can only release
  to testing tracks) and `PLAY_PRODUCTION_SERVICE_ACCOUNT_JSON` in the
  `play-production` environment (can release to production and change the store
  listing). Both environments only accept runs from `develop`, and
  `play-production` needs the owner's approval for every run.

## Version scheme

`versionName` is the `package.json` version, plus `-beta.N` for beta number N.

```
versionCode = MAJOR*1000000 + MINOR*10000 + PATCH*100 + BUILD
BUILD       = N (1-98) for beta N, 99 for the production build of the same version
```

| Build | versionName | versionCode |
|---|---|---|
| production 2.1.1 (old scheme) | `2.1.1` | `20101` |
| 1st beta of 2.1.2 | `2.1.2-beta.1` | `2010201` |
| 3rd beta of 2.1.2 | `2.1.2-beta.3` | `2010203` |
| production 2.1.2, live today | `2.1.2` | `2010299` |
| 1st beta of 2.2.0 | `2.2.0-beta.1` | `2020001` |

So a version's production build outranks all of its betas, and the next version's
betas outrank that production build. Limits: MINOR and PATCH at most 99, at most 98
betas per version. The formula lives in `android/app/build.gradle`
(`./gradlew -q :app:printVersion` prints the result). The app's Settings screen
shows the versionName and versionCode, so the owner can see they are on a beta.

## Cut a beta

1. Check `version` in `package.json` on `develop` is the **next, unreleased**
   version (e.g. `2.1.3` while `2.1.2` is live). If it is already released, bump it
   in a PR first; the workflow refuses to build betas of a released version.
2. Check the upgrade first. Run **Android upgrade check** on develop, with
   `baseline_ref` set to the version on the owner's phone (`v2.1.2` until the
   first beta, then the newest `vX.Y.Z-beta.N` tag):
   - GitHub → Actions → **Android upgrade check** → Run workflow, or
   - `gh workflow run android-upgrade-check.yml --ref develop -f baseline_ref=v2.1.2 -R kimwwk/our-pot-app`

   It installs the baseline on an emulator, fills it with real-looking data,
   installs develop over it like a Play update and fails if any record changed or
   went missing. It checks the same for a phone where Android put back its own
   backup of the baseline, after an update and on a new phone (about 7 minutes).
   A crash of the new version fails the check, also when the app opens again after
   it. A crash of the old version is attached to the report but does not fail the
   check, because the new version cannot fix it. It only fails the check when the
   test cannot go on after it.
   If it fails, do not cut the beta; the run's report artifact lists the records.
3. Run it:
   - GitHub → Actions → **Release Beta (Play internal testing)** → Run workflow →
     Use workflow from **develop**, or
   - `gh workflow run release-beta.yml --ref develop -R kimwwk/our-pot-app`
4. The workflow picks the next beta number from the existing `vX.Y.Z-beta.*` tags,
   runs the tests, builds a signed AAB (`com.ourpot.app`, same upload key, beta
   API), keeps it as a workflow artifact, tags the commit `vX.Y.Z-beta.N`, and
   uploads it to internal testing. The run summary shows the version, versionCode,
   commit and tag. If the AAB asks for an advertising permission, the run fails
   before the tag and the upload; what to do then is in step 7 of "Release to
   production" below.
5. If `PLAY_BETA_SERVICE_ACCOUNT_JSON` is not set, the upload is **skipped** (the
   run shows a "Play upload skipped" warning). Download the AAB artifact and upload
   it in Play Console → Test and release → Testing → Internal testing → Create new
   release.
6. Internal testing has no review; the phone gets the update from the Play Store,
   usually within minutes. If it does not, run **Play status** (next section) to
   see what Play has.

## Check what Play has (Play status)

**Play status (read-only)** asks Google Play, with the beta key, what it has for
`com.ourpot.app`. Run it when a beta does not reach the phone, or after any release:
- GitHub → Actions → **Play status (read-only)** → Run workflow → Use workflow
  from **develop**, or
- `gh workflow run play-status.yml --ref develop -R kimwwk/our-pot-app`

It refuses to run from any other branch. The run summary (and the log) shows:
- **Tracks**: every track (internal, alpha, beta, production and any custom closed
  track) with each release's name, versionCodes, status (`draft`, `inProgress`,
  `halted`, `completed`), userFraction and release notes languages.
- **Review state**: each release's state, e.g. `NOT_SENT_FOR_REVIEW`,
  `IN_REVIEW`, `NOT_APPROVED` or `PUBLISHED`.
- **Testers**: for each testing track, how many Google Groups Play lists as
  testers, or the error Play returns. The addresses are left out because this
  repo's run logs are public. Email-list testers (the usual internal testing
  setup) cannot be read through the API; check them in Play Console.
- **Errors**: any call the beta key may not make, also shown as warnings on the
  run. The other calls still run; the run fails only if the key does not work or
  nothing at all could be read (neither the track list nor any review state).

It changes nothing on Play: it opens an edit only to read, then deletes it
without committing. But Play allows one open edit per app per service account,
so opening one ends any other open edit made with the beta key, such as the one
Release Beta uploads through. Play status therefore shares Release Beta's
concurrency group: it waits while a beta is being cut, and a beta started
meanwhile waits for it (about a minute). GitHub keeps only one waiting run per
group, so do not start it while a second beta is queued: it would replace that
queued beta.

If the internal track shows the beta as `completed` and `PUBLISHED`, Play is
serving it and the cause is on the phone's side: the Google account signed in to
the Play Store must be on the internal testers email list and must have accepted
the opt-in link (see "Internal testers and the opt-in link" below).

## Release to production (only after the owner's go)

1. Check the upgrade production users would get from the beta you will propose
   (e.g. `v2.1.3-beta.3`). They go from the current production version straight
   to that beta's code, skipping the other betas, so run **Android upgrade check**
   from the beta tag, with `baseline_ref` set to the current production tag
   (`v2.1.2` until 2.1.3 ships):
   - `gh workflow run android-upgrade-check.yml --ref v2.1.3-beta.3 -f baseline_ref=v2.1.2 -R kimwwk/our-pot-app`

   If it fails, do not ask the owner for the go.
2. Check that `google-play/whats-new/X.Y.Z.txt` (e.g. `2.1.3.txt`) is on `develop`
   with the text Google Play must show as What's new: for users, in plain words, at
   most 500 characters. If it is missing or wrong, fix it in a PR first. The beta
   does not need to contain the file: the run takes it from the `develop` commit it
   was started from.
3. Get the owner's approval for one exact beta, e.g. `v2.1.3-beta.3`. It must be
   the newest beta of its version.
4. Run it:
   - GitHub → Actions → **Release Production (Play production track)** → Run
     workflow → Use workflow from **develop** → `beta_tag` = `v2.1.3-beta.3`, or
   - `gh workflow run release-production.yml --ref develop -f beta_tag=v2.1.3-beta.3 -R kimwwk/our-pot-app`
5. First, before the owner is asked anything, the run stops (nothing built,
   tagged or released) if:
   - it was not started from `develop`, or `beta_tag` is not a beta tag;
   - `vX.Y.Z` already exists, or a newer `vX.Y.Z` is already in production;
   - the beta's commit is not on `develop`, or a newer beta of the same version
     exists (a phone on that newer beta would get older code over its data);
   - `package.json` at the tag is not `X.Y.Z`, or no successful Release Beta run
     exists for that commit;
   - the What's new file for `X.Y.Z` is missing, empty or over 500 characters.

   After fixing a file on `develop`, start a **new** run. A re-run uses the old
   commit, and so the old text.
6. Then the run waits for the owner: read the What's new text in the run summary,
   then **Review deployments** → `play-production` → **Approve and deploy**.
7. After approval it stops again, before building, if
   `PLAY_PRODUCTION_SERVICE_ACCOUNT_JSON` is not set or a newer beta was cut while
   it waited. Otherwise it rebuilds the beta's commit with the production API.
   Only the API address and the version (`2.1.3`, `2010399`) differ from the tested
   beta. If the AAB asks for an advertising permission, it stops before the upload.

   When that check stops a run, of a beta or of production, nothing was tagged or
   uploaded. What to do depends on the cause:
   - **The permission is in the app**: remove it on `develop` and cut a new beta.
     Production then needs the owner's approval for that new beta.
   - **The check is wrong**, for example it could not read the AAB: fix
     `e2e/android/check-ad-permissions.sh` on `develop`, then start a **new** run.
     A re-run uses the old commit, and so the old script.
8. It uploads to the production track with the What's new text, then tags the
   commit `vX.Y.Z` and creates the GitHub release with the AAB attached. If the
   upload fails, nothing is tagged and the run can be repeated.
9. The owner or the coordinator (never a worker) then syncs `main`: create a branch
   at `vX.Y.Z` and open a PR from it into `main`. The first such PR also removes the
   old tag-triggered `build-android.yml` from `main`. Vercel then redeploys the
   production web app from `main`.

### Rollout

The upload uses status `completed`: once Google's review passes, the update goes to
all users at once. If the owner wants more control, either:
- turn on **Managed publishing** (Play Console → Publishing overview), so reviewed
  changes wait until someone clicks Publish; or
- switch to a staged rollout in a PR: on the "Upload to Play production" step set
  `status: inProgress` and `userFraction: 0.2` (20%), then raise, complete or halt
  the rollout in Play Console → Production.

## The store listing (Play listing)

The title, the two descriptions and the phone screenshots are files in this
repository. Change them in a PR to `develop`; nothing reaches Google Play until
someone runs the workflow in send mode.

```
google-play/
  listing/en-US/            the folder name is the language of the listing
    title.txt               at most 30 characters
    short-description.txt   at most 80 characters
    full-description.txt    at most 4,000 characters
    phone-screenshots/      2 to 8 PNG or JPEG files, shown in the order of their names
    alt-texts.txt           for copying by hand, see step 7 of Send; the workflow ignores it
  whats-new/2.1.2.txt       one file per production version, at most 500 characters
```

### Check

- GitHub → Actions → **Play listing (check or send)** → Run workflow → Use
  workflow from **develop** → mode **check**, or
- `gh workflow run play-listing.yml --ref develop -f mode=check -R kimwwk/our-pot-app`

It changes nothing on Play. The run summary shows the language of the live listing
and every difference between Google Play and the files, with the pictures. It also
saves everything the listing has now (texts and pictures of all languages, icon,
feature graphic, video link) as the artifact `live-listing`, kept for 90 days.

It uses the beta key and waits for a running beta, like Play status. Do not start it
while a second beta is queued.

### Send

1. Wait until the app version the texts describe is live: **Play status** shows
   production as `PUBLISHED`. A send also refuses to work while Google reviews
   another change, such as a release.
2. In Play Console → **Publishing overview**, check that no changes are waiting that
   must not go out. Google may send them for review together with the listing.
   A change that is not live yet may not show in the check, and a send may replace it.
3. Run the same workflow with mode **send**
   (`gh workflow run play-listing.yml --ref develop -f mode=send -R kimwwk/our-pot-app`).
   It starts with the check above. If nothing differs, it ends there.
4. The owner reads the differences in the run summary, then **Review deployments** →
   `play-production` → **Approve and deploy**.
5. The run stops, with nothing changed, if the listing is no longer the one the check
   saved. Otherwise it replaces the title, the two descriptions and, if they differ,
   the phone screenshots, all in one Play edit. It reads the edit back and commits it
   only if every part is the same as the files. Then it reads Google Play once more.
   Any error before the commit leaves the listing as it was. The icon, feature
   graphic, video, contact details, other languages and releases are never touched.
6. People see the new listing after Google's review (hours, sometimes days).
7. Copy the **alternative texts** of new pictures from `alt-texts.txt` into Play
   Console, on the store listing page. Google's API has no way to set them.

From the approval until the run ends, do not edit the app in Play Console and do not
cut a beta: Google keeps only one of two changes made at the same time.
A send and a production release never run together; the second waits. If it waits for
a run nobody will approve, reject that run. GitHub keeps only one waiting run: while a
release waits behind a send, starting another send or release cancels the waiting one.

After a send, always start a new run instead of using **Re-run all jobs**: a re-run
saves the new listing under the same name, `live-listing`, as the old one.

A production release started while Google still reviews a new listing cancels that
review and sends both for review together (Google's default), so the listing then takes
longer.

### Undo

- **Google has not finished the review:** take the change back in Play Console →
  **Publishing overview**. It is not gone then: it waits under "Changes not yet sent for
  review", and the next send or production release may send it after all. So before
  anything else goes out, remove it there if Play Console offers that, or put the old
  texts and pictures (from the artifact `live-listing`, see below) back on the store
  listing page.
- **The new listing is live:** download the artifact `live-listing` from the run that
  sent it (`gh run download <run id> -n live-listing -R kimwwk/our-pot-app`). In a PR,
  replace the three texts and the whole `phone-screenshots` folder in
  `google-play/listing/en-US` with those from the artifact's `en-US` folder. Merge it,
  then send again. This goes through Google's review too, and the alternative texts
  must be typed again.

## One-time setup (owner)

### 1. Beta upload key (do this now)

1. **Turn on the Play API.** Open Google Cloud Console
   (https://console.cloud.google.com), pick a project you own (the `ourpot`
   Firebase project is fine), go to **APIs & Services → Library**, search for
   **Google Play Android Developer API** and click **Enable**.
2. **Create the service account.** **IAM & Admin → Service accounts → Create
   service account**. Name it `play-beta-uploader`, click **Create and continue**,
   skip the optional role and user steps (it gets **no** Cloud roles), click
   **Done**.
3. **Download its key.** Open `play-beta-uploader` → **Keys** tab → **Add key →
   Create new key → JSON → Create**. A `.json` file downloads. Copy the account's
   email address (it ends in `.iam.gserviceaccount.com`).
4. **Give it beta-only access in Play.** Open Play Console
   (https://play.google.com/console) → **Users and permissions → Invite new
   users** → paste the email.
   - **Account permissions**: leave everything off.
   - **App permissions → Add app → Our Pot → Apply**, then turn on only **Release
     apps to testing tracks** → **Apply**.
   - Click **Invite user**.
5. **Store the key in the beta environment on GitHub.** On
   github.com/kimwwk/our-pot-app → **Settings → Environments → play-beta →
   Environment secrets → Add environment secret**. Name:
   `PLAY_BETA_SERVICE_ACCOUNT_JSON`. Value: the whole contents of the JSON file.
   Click **Add secret**. Do not add it as a repository secret: any branch could
   read that.
6. **Delete the downloaded JSON file** from your computer.

Play can take a few hours to apply new permissions. Until then the upload fails
with "The caller does not have permission"; cut the beta again later.

### 2. Internal testers and the opt-in link

1. Play Console → Our Pot → Test and release → Testing → **Internal testing** →
   **Testers** tab → Create email list (e.g. "Owner") with the Google account
   that is signed in to the Play Store on the phone → Save, tick the list, Save.
2. On the same tab, copy the **Join on the web** opt-in link.
3. On the phone, signed in with that account, open the link and **accept** the
   invitation. The link works once the first beta is on the internal track. From
   then on the Play Store updates the installed app to the newest beta.

### 3. Production upload key (later, before the first production release)

Repeat steps 2-6 of section 1 with these differences:
- name the service account `play-production-uploader`;
- in Play Console → **Users and permissions → Invite new users**, leave everything
  under **Account permissions** off. Under **App permissions → Add app → Our Pot →
  Apply**, tick exactly these two:
  1. **Release to production, exclude devices, and use Play App Signing** (for Release
     Production);
  2. **Manage store presence** (for Play listing, mode send). It also covers prices and
     content ratings, which our workflows never touch; Google has no smaller permission
     for the listing.

  If Play Console also ticks **View app information (read-only)** by itself, leave it on;
- store the key as `PLAY_PRODUCTION_SERVICE_ACCOUNT_JSON` in the
  **play-production** environment.

Until this key exists, Release Production stops before building, and nothing is
tagged or released. Play listing can check but not send.

## First runs on Play

- **"The caller does not have permission"**: Play has not applied the service
  account's permissions yet (this can take hours), or the account lacks the
  permission for that track. Check section 1 or 3, wait, and run again.
- **Play listing (check) may not read the listing**: the beta key only has **Release
  apps to testing tracks**. If the first check says "The caller does not have
  permission", also tick **View app information (read-only)** for `play-beta-uploader`.
- **"You already have changes in review"** (Play listing, send): Google is still
  reviewing a release or another change. Nothing was changed; send again when Play
  status shows the release as `PUBLISHED`.
- **"Changes cannot be sent for review automatically"**: Play Console has other
  changes waiting or rejected (for example a store listing edit). Send or discard
  them in Play Console → Publishing overview, then run again. Alternatively, a PR
  can set `changesNotSentForReview: true` on the upload step; the owner then sends
  the changes for review in Play Console.
- **The internal track is outranked**: after a production release, the internal
  track's beta has a lower versionCode than production. Play Console may show a
  warning about it; that is expected, and testers get the production build until
  the next beta.

## Things to know

- **A build on the phone cannot be pulled back.** Play never downgrades. A bad beta
  is fixed by a newer beta (fix forward), never by a rollback.
- **Betas use the real data.** Same package and signing key, so a beta upgrades the
  installed app in place and keeps its on-device database. A database migration in
  a beta runs on the owner's real data and is one-way; later versions must work
  with it even if that beta is never released.
- **Leaving the test** keeps the installed beta until a production build with a
  higher versionCode arrives (the production build of that version, or later).
- **Analytics**: betas report to the same Firebase app (`com.ourpot.app`); filter
  by app version.
