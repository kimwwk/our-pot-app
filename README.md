<div align="center">

<img src="public/icon1024.png" alt="OurPot logo" width="96" height="96" />

# OurPot — Expense Jar

**Your AI assistant for the household pot.** Tell it about an expense in plain
language; it drafts the entry, you approve it. You can also add entries by hand.
No bank linking, and your ledger is stored on your phone.

[![Live on Google Play](https://img.shields.io/badge/Google%20Play-Live-success?logo=google-play&logoColor=white)](https://play.google.com/store/apps/details?id=com.ourpot.app)
&nbsp;
[![Platform](https://img.shields.io/badge/platform-Android-3DDC84?logo=android&logoColor=white)](https://play.google.com/store/apps/details?id=com.ourpot.app)

### 🎉 Now live on Google Play → [play.google.com/store/apps/details?id=com.ourpot.app](https://play.google.com/store/apps/details?id=com.ourpot.app)

</div>

---

## What is this?

OurPot is an **AI-assisted household expense tracker** built around a simple rule:
**the AI proposes, you approve.** Nothing ever touches your ledger without your
say-so.

- 🤖 **AI proposals** — describe expenses naturally ("Coffee $4.50, groceries $82 at Woolworths") and the assistant drafts categorized entries.
- ✅ **You stay in control** — approve, ask for changes, or reject every proposal. Rejected ones are kept in the app's database, but no screen shows them yet.
- 🔒 **Privacy-first** — the ledger is stored on the phone in SQLite, which the app does not encrypt. When you use the AI, your message and the pot details it looks up (categories, members, matching entries) go through our API to OpenAI; our API does not store or log them. Firebase Analytics gets which screens are opened, plus device details Firebase adds itself, but no amounts or text.
- 🏦 **No bank linking** — your accounts are never connected.

## Tech stack

| Layer        | Tech                                                      |
| ------------ | --------------------------------------------------------- |
| App shell    | [Next.js 16](https://nextjs.org) (static export) + React 19 |
| Native       | [Capacitor 8](https://capacitorjs.com) (Android)           |
| Local data   | Capacitor SQLite (on-device)                              |
| AI           | Vercel AI SDK → [`our-pot-api`](https://github.com/kimwwk/our-pot-api) → OpenAI |
| UI           | Tailwind CSS v4, Radix UI, Framer Motion                  |

The propose/approve flow is implemented with a **ChangeSet** pattern: the AI
emits a ChangeSet, the user reviews it, and only approved ChangeSets change the
ledger.

## Getting started (development)

Needs Node.js 22 or newer.

```bash
npm install
npm run dev          # web dev server at http://localhost:3000
```

Only the AI needs a setting: the address of the API. Create `.env.local` (git
ignores it) with this line, here for the beta API:

```
NEXT_PUBLIC_BACKEND_URL=https://our-pot-api-beta.kivov-digital.workers.dev
```

The address is built into the app. The GitHub workflows set it themselves. The app
needs no keys; the OpenAI key is in the API.

### Tests

```bash
npm run lint
npm test             # Jest: unit and data tests
```

On every pull request into `develop` or `main`, GitHub Actions runs these, a
production build, browser tests ([`e2e/web`](./e2e/web/playwright.config.ts)) and
tests on an Android emulator ([`e2e/android`](./e2e/android/smoke.spec.ts)).

### Build the Android app

A debug APK, with JDK 21 and the Android SDK:

```bash
npm run build                   # Next.js static export → ./out
npx cap sync android            # copy web assets into the native project
cd android && ./gradlew assembleDebug   # → app/build/outputs/apk/debug/app-debug.apk
```

Android will not install it over the Google Play version: same app, other signature.
For an APK that installs next to it, run the **Build Android APK (Dev)** workflow.
Signed release builds are made by GitHub Actions.

### Releasing

Two GitHub Actions workflows, both started by hand from `develop`:

- **Release Beta** sends `develop` to Google Play internal testing, with the beta API.
- **Release Production** rebuilds an approved beta with the production API and sends
  it to Google Play production, after the owner approves the run.

The latest [GitHub release](https://github.com/kimwwk/our-pot-app/releases/latest) is
the production version; `package.json` on `develop` has the version being worked on.
See [RELEASING.md](./docs/RELEASING.md).

## Project layout

```
app/         Next.js routes & UI
components/  Shared React components
lib/         Data layer, migrations, AI ChangeSet logic
android/     Capacitor Android native project
e2e/         Browser and Android emulator tests
google-play/ Store listing and What's new texts
docs/        Architecture decisions, release guide
```

## Related projects

- [`our-pot-api`](https://github.com/kimwwk/our-pot-api) (private) — Cloudflare Worker backend for AI inference
- [`our-pot-site`](https://github.com/kimwwk/our-pot-site) — marketing landing page

---

<div align="center">
<sub>© 2026 Kivov Digital · Support: <a href="mailto:ourpot.inquery@gmail.com">ourpot.inquery@gmail.com</a></sub>
</div>
