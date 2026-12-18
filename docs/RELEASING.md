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
```

| Workflow | Trigger | API | Version | Goes to |
|---|---|---|---|---|
| Release Beta (Play internal testing) | by hand, from `develop` | `our-pot-api-beta.kivov-digital.workers.dev` | `X.Y.Z-beta.N` | Play internal testing |
| Release Production (Play production track) | by hand, with a beta tag | `our-pot-api.kivov-digital.workers.dev` | `X.Y.Z` | Play production + GitHub release |
| Build Android AAB (Test) | by hand | production | `X.Y.Z` | workflow artifact only |
| Build Android APK (Dev) | by hand | production | `X.Y.Z`, app id `com.ourpot.app.dev` | workflow artifact only |

Nothing runs on a push, tag, schedule or another workflow, and nothing moves a
build from one track to another by itself.

## Version scheme

`versionName` is the `package.json` version, plus `-beta.N` for beta number N.

```
versionCode = MAJOR*1000000 + MINOR*10000 + PATCH*100 + BUILD
BUILD       = N (1-98) for beta N, 99 for the production build of the same version
```

| Build | versionName | versionCode |
|---|---|---|
| live today (old scheme) | `2.1.1` | `20101` |
| 1st beta of 2.1.2 | `2.1.2-beta.1` | `2010201` |
| 3rd beta of 2.1.2 | `2.1.2-beta.3` | `2010203` |
| production 2.1.2 | `2.1.2` | `2010299` |
| 1st beta of 2.2.0 | `2.2.0-beta.1` | `2020001` |

So a version's production build outranks all of its betas, and the next version's
betas outrank that production build. Limits: MINOR and PATCH at most 99, at most 98
betas per version. The formula lives in `android/app/build.gradle`
(`./gradlew -q :app:printVersion` prints the result). The app's Settings screen
shows the versionName and versionCode, so the owner can see they are on a beta.

## Cut a beta

1. Check `version` in `package.json` on `develop` is the **next, unreleased**
   version (e.g. `2.1.2` while `2.1.1` is live). If it is already released, bump it
   in a PR first; the workflow refuses to build betas of a released version.
2. Run it:
   - GitHub → Actions → **Release Beta (Play internal testing)** → Run workflow →
     Use workflow from **develop**, or
   - `gh workflow run release-beta.yml --ref develop -R kimwwk/our-pot-app`
3. The workflow picks the next beta number from the existing `vX.Y.Z-beta.*` tags,
   builds a signed AAB (`com.ourpot.app`, same upload key, beta API), keeps it as a
   workflow artifact, tags the commit `vX.Y.Z-beta.N`, and uploads it to internal
   testing. The run summary shows the version, versionCode, commit and tag.
4. If `PLAY_SERVICE_ACCOUNT_JSON` is not set, the upload is **skipped** (the run
   shows a "Play upload skipped" warning). Download the AAB artifact and upload it
   in Play Console → Test and release → Testing → Internal testing → Create new
   release.
5. Internal testing has no review; the phone gets the update from the Play Store,
   usually within minutes.

## Release to production (only after the owner's go)

1. Get the owner's approval for one exact beta, e.g. `v2.1.2-beta.3`.
2. Run it:
   - GitHub → Actions → **Release Production (Play production track)** → Run
     workflow → `beta_tag` = `v2.1.2-beta.3`, or
   - `gh workflow run release-production.yml --ref develop -f beta_tag=v2.1.2-beta.3 -R kimwwk/our-pot-app`
3. It checks out the tag, refuses if `vX.Y.Z` already exists or `package.json`
   does not match, and rebuilds that commit with the production API. Only the API
   address and the version (`2.1.2`, `2010299`) differ from the tested beta.
4. It uploads to the production track with status `completed` (Google reviews it,
   then it rolls out to everyone), then tags the commit `vX.Y.Z` and creates the
   GitHub release with the AAB attached.
5. If `PLAY_SERVICE_ACCOUNT_JSON` is not set, the upload is skipped with a warning;
   upload the AAB from the GitHub release in Play Console → Production → Create new
   release.
6. Bring `main` up to the released commit (`main` is production).

`v*` tags no longer trigger any build. `vX.Y.Z` tags are created by Release
Production; `vX.Y.Z-beta.N` tags by Release Beta. Do not delete them: they are the
record of what was tested and what shipped.

## One-time setup in Play Console (owner)

### 1. Service account for uploads

1. In Google Cloud Console, in a project you own (the `ourpot` Firebase project is
   fine), enable the **Google Play Android Developer API** (APIs & Services →
   Library).
2. IAM & Admin → Service accounts → **Create service account** (e.g.
   `play-publisher`). Grant it **no** Cloud roles. Open it → Keys → Add key →
   **JSON**; a key file downloads.
3. Play Console → **Users and permissions** → **Invite new users** → enter the
   service account's email (`...@....iam.gserviceaccount.com`).
   - Account permissions: none.
   - App permissions → Add app → **Our Pot** only, with just:
     - **Release apps to testing tracks** (betas)
     - **Release to production, exclude devices, and use Play App Signing**
       (Release Production; leave this off until you want CI to publish to
       production)
   - Invite user. Google notes permission changes can take a while to apply.
4. GitHub → `kimwwk/our-pot-app` → Settings → Secrets and variables → Actions →
   New repository secret **`PLAY_SERVICE_ACCOUNT_JSON`** = the whole contents of
   the JSON key file. Then delete the downloaded file.

### 2. Internal testers and the opt-in link

1. Play Console → Our Pot → Test and release → Testing → **Internal testing** →
   **Testers** tab → Create email list (e.g. "Owner") with the Google account
   that is signed in to the Play Store on the phone → Save, tick the list, Save.
2. On the same tab, copy the **Join on the web** opt-in link.
3. On the phone, signed in with that account, open the link and **accept** the
   invitation. The link works once the first beta is on the internal track. From
   then on the Play Store updates the installed app to the newest beta.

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
- **Dispatching needs `main`**: GitHub only runs `workflow_dispatch` for workflow
  files that exist on the default branch (`main`). The run itself uses the
  workflow file from the branch you pick.
