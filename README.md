# drpk — Daily Random Programming Knowledge

[![CI](https://github.com/torisutanjon/daily-random-programming-knowledge/actions/workflows/ci.yml/badge.svg?branch=develop)](https://github.com/torisutanjon/daily-random-programming-knowledge/actions/workflows/ci.yml)
[![Latest release](https://img.shields.io/github/v/release/torisutanjon/daily-random-programming-knowledge)](https://github.com/torisutanjon/daily-random-programming-knowledge/releases/latest)

A Windows desktop app that teaches you one programming concept a day. Claude picks a term from the
areas you care about, asks open questions about how it works and its trade-offs, grades your answers
against a rubric, and keeps track of what you have covered.

![Today's word with its questions](docs/screenshots/today.png)

## What it does

- **One word a day.** At the time you choose, drpk prepares a new word and announces it with a
  Windows notification. Each word comes with 4–8 topics of open questions about mechanisms and
  trade-offs, not definitions.
- **Graded answers.** Write an answer in your own words. Claude grades it against the question's
  rubric as pass, partial or fail. Stuck? Reveal the model answer.
- **Nothing is lost.** Words you don't finish move to the Backlog and wait for you.
- **Coverage.** See how many words you have studied in each of the 16 built-in areas — React
  internals, Node runtime, Postgres, system design, security and more — plus any areas you add.
- **Tuned to you.** Pick a level (mid, mid-senior, senior), the areas to draw from, and your stack,
  so questions fit the tools you use.
- **Try it free.** Without an API key, drpk runs in demo mode with sample words.
- **Starts with Windows**, if you want it to.

| Backlog and coverage | Settings |
|---|---|
| ![Backlog with coverage per area](docs/screenshots/backlog.png) | ![Settings: notify time, level and areas](docs/screenshots/settings.png) |

## ChatGPT subscription

Instead of an API key, drpk can use your own ChatGPT plan to generate words and grade answers.

- **Eligibility.** You need ChatGPT Plus or Pro. drpk counts against the same plan limits as your
  other ChatGPT use, including the Plus 5-hour cap.
- **Connect.** Open **Settings → Provider → ChatGPT Subscription → Continue with ChatGPT** and
  finish signing in in your browser. Use **Test connection** to check it.
- **Disconnect.** **Disconnect** revokes the sign-in and clears the local tokens. Your learning
  history is kept.
- **How your credentials are protected.** drpk uses the official Sign in with ChatGPT flow. The
  tokens are encrypted with your operating system (Electron `safeStorage`) and held only in the
  Electron main process — never in `settings.json`, the page or logs.
- **Network calls.** `auth.openai.com` for signing in, and `api.openai.com` for the model list and
  responses.
- **The daily word.** With ChatGPT, the scheduler doesn't generate a word on its own. It shows a
  notification asking you to open drpk, and the word is generated when you do.
- **Troubleshooting.**
  - *Your ChatGPT session expired* — sign in again.
  - *This account can't use its plan in apps* — Plus or Pro is required.
  - *Usage limit reached* — review your plan at [chatgpt.com/settings/usage](https://chatgpt.com/settings/usage).
  - *Secure storage isn't available* — drpk can't keep you signed in on this computer.
  - *Works only in the desktop app* — ChatGPT sign-in isn't available when running `yarn dev` in a browser.
- **Forks and builds from source** need their own ChatGPT account and sign-in.

## Install

1. Download `drpk Setup <version>.exe` from the [latest release](https://github.com/torisutanjon/daily-random-programming-knowledge/releases/latest).
2. Run it. The installer is not code-signed yet, so Windows SmartScreen will warn you: choose
   **More info → Run anyway**.
3. Open **Settings → Provider** and add an [Anthropic API key](https://console.anthropic.com/) or
   connect a [ChatGPT subscription](#chatgpt-subscription) to get real words. Without either, drpk
   stays in demo mode.

Installing a new version replaces the old one and keeps your words and settings.

## Privacy and security

- drpk runs entirely on your machine. Its server listens only on `127.0.0.1`; the only outside
  calls are to the Anthropic API when you have added a key, or to OpenAI when you have connected a
  ChatGPT subscription.
- Your words, answers and settings are JSON files in the app's data folder. The API key is stored
  there too, in `settings.json`, in plain text — treat that folder as private.
- Pages are served with a strict nonce-based Content Security Policy (no `unsafe-inline`) and
  hardened headers (`X-Frame-Options`, `X-Content-Type-Options`, `Permissions-Policy`,
  cross-origin isolation headers). The app was checked with an OWASP ZAP full active scan.
- ChatGPT sign-in tokens are kept encrypted in the main process; see [ChatGPT subscription](#chatgpt-subscription).

## How it works

Electron starts Next.js's standalone server in a `utilityProcess` on a free loopback port, then
opens the app window pointed at it. A scheduler in the main process fires at your notify time,
asks the server for the day's word and shows the notification.

| Path | What lives there |
|---|---|
| `app/` | Next.js App Router pages and API routes (`/api/today`, `/api/answer`, `/api/reveal`, …) |
| `components/` | UI components |
| `lib/domain/` | Rules: areas, day boundaries, coverage, question status, settings |
| `lib/llm/` | Claude provider, prompts, and the demo provider |
| `lib/services/` | Today's word and answer grading |
| `lib/store/` | JSON file storage |
| `electron/` | Main process, server launcher, scheduler, launch at login |
| `proxy.ts` | Per-request nonce CSP |

Built with Electron, Next.js, React, TypeScript, Tailwind CSS and the Anthropic SDK; tested with Jest
and Testing Library.

## Development

Prerequisites: Node.js 22+ and Yarn 1 (`corepack enable`).

```sh
yarn install
yarn dev            # http://localhost:3000
```

Checks (CI runs the same on every pull request):

```sh
yarn type-check
yarn lint
yarn test
```

### Build the Windows installer

The build has to run on Windows (WSL `node_modules` hold Linux binaries). From PowerShell, with
Node.js on Windows:

```powershell
powershell -ExecutionPolicy Bypass -File <path-to-repo>\scripts\build-win.ps1
```

When the repo lives in WSL, `<path-to-repo>` is its `\\wsl.localhost\<distro>\…` path. The script
copies the repo to `%LOCALAPPDATA%\drpk-build`, installs dependencies and runs `yarn dist`; the
installer is written to `%LOCALAPPDATA%\drpk-build\dist\drpk Setup <version>.exe`.

## Releases

Work lands on `develop` through pull requests. Releases are cut by cherry-picking reviewed commits
onto a release branch and merging it into `main`. [release-please](https://github.com/googleapis/release-please)
then opens a release PR with the changelog; merging it tags `vX.Y.Z`, and a GitHub Actions workflow
builds the Windows installer and attaches it to the release. See [CHANGELOG.md](CHANGELOG.md).
