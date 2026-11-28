<div align="center">

<img src="assets/logo.png" width="112" alt="MediaForge AI" />

<h1>MediaForge AI</h1>

<p>A professional AI media studio for <strong>image and video generation</strong>, powered by <a href="https://openrouter.ai">OpenRouter</a>.<br />
Runs as a <strong>web app</strong> and as a <strong>Windows desktop app</strong> (Electron) from the same codebase.</p>

<p>
  <img alt="status" src="https://img.shields.io/badge/status-production--ready-blue" />
  <img alt="license" src="https://img.shields.io/badge/license-MIT-green" />
  <img alt="node" src="https://img.shields.io/badge/node-%E2%89%A5%2018.17-brightgreen" />
  <img alt="next" src="https://img.shields.io/badge/Next.js-15-black" />
  <img alt="electron" src="https://img.shields.io/badge/Electron-33-47848F" />
</p>

</div>

## Highlights

- 🖼️ **Image generation** — text-to-image and image-to-image via OpenRouter's image-generation API (every image-capable model in the catalog is detected automatically)
- 🎬 **Video generation** — models discovered from OpenRouter's dedicated video catalog (`/api/v1/videos/models`) with **real structured capabilities**: supported resolutions, aspect ratios, sizes, durations, frame images, audio, seed
- 🧠 **Capability engine** — the UI adapts automatically to each model's real capabilities. Unsupported controls are hidden, never sent.
- 💰 **Cost estimation** — live estimated price per generation (video: provider SKU × duration × resolution; image: per-output-token × resolution-derived tokens), clearly labeled ≈
- ✨ **Prompt intelligence** — GLM-5.3-Flash powered prompt enhance/improve/rewrite/translate with review-before-apply
- 🗂️ **Gallery, history, favorites, prompt library, collections, usage tracking (estimates)**
- ⌨️ **Command palette (Ctrl+K)**, keyboard shortcuts, dark/light theme, English + Persian (RTL, **Vazirmatn** typeface)
- 🌐 **Configurable binding** — `HOST`/`PORT` env vars for dev and production
- 🧹 **Self-healing queue** — jobs stuck in queued/processing longer than `JOB_STALE_MINUTES` are auto-expired
- 🔒 **Security-first** — the OpenRouter API key never reaches the browser; it is stored AES-256-GCM encrypted server-side
- 🧪 **Mock mode** (`MOCK_AI=true`) — full UI development without spending credits

---

## Screenshots

| Dashboard | Create studio |
|---|---|
| ![Dashboard](docs/screenshots/01-home.png) | ![Create studio](docs/screenshots/02-studio.png) |

### Model catalog

![Model catalog](docs/screenshots/03-models.png)

<sub>Captured with `npm run dev:mock` against an empty local store — no API key, no credits, no real data.</sub>

---

## 1. Prerequisites

| Requirement | Notes |
|---|---|
| **Node.js ≥ 18.17** | 20 LTS recommended (verified on Node 20/24) |
| **npm ≥ 9** | ships with Node |
| **OpenRouter API key** | only for real generation — [get one here](https://openrouter.ai/keys). Mock mode needs no key. |
| **Windows** | only for the desktop build (`electron:build`). Web and dev work on any OS. |
| First-run extra | `npx playwright install chromium` before running the E2E suite |

## 2. Install

```bash
git clone https://github.com/alimc98/mediaforge-ai.git
cd mediaforge-ai
npm install
```

`npm install` also runs a `postinstall` step (`electron-builder install-app-deps`) that rebuilds native Electron dependencies; a failure there is non-fatal for web-only work.

### Configure the environment (optional)

The app runs without any `.env` file — the key can be entered in **Settings → API**. To use a file:

```bash
# Windows (PowerShell)
Copy-Item .env.example .env.local
# macOS / Linux
cp .env.example .env.local
```

Then set what you need:

```env
OPENROUTER_API_KEY=    # or leave empty and paste the key in the Settings UI
MOCK_AI=false
HOST=0.0.0.0
PORT=3000
```

Never commit `.env`, `.env.local` or a real key — they are already in `.gitignore`.

### Environment variables

Everything lives in `.env.example`; all variables are optional.

| Variable | Default | Purpose |
|---|---|---|
| `OPENROUTER_API_KEY` | — | Server-side key. Optional; the Settings UI can store it encrypted instead. |
| `MOCK_AI` | `false` | `true` or `1` → all AI calls return mock responses (no network, no credits) |
| `MEDIA_STORAGE_PATH` | `./media` (web) / `<userData>/media` (desktop) | Where generated media is written |
| `DATA_DIR` | `./.data` (web) / `<userData>/data` (desktop) | Where the local database lives |
| `CREDENTIAL_SECRET` | derived per machine | Explicit encryption secret for stored credentials |
| `HOST` | `0.0.0.0` | Server binding for `npm run dev` / `npm start` |
| `PORT` | `3000` | Server port for `npm run dev` / `npm start` |
| `JOB_STALE_MINUTES` | `120` | Auto-expire jobs stuck in queued/processing |
| `BUILD_FOR_ELECTRON` | — | `true` switches Next's output to `export`; leave unset for the standard `standalone` build |

> ⚠️ Binding to `0.0.0.0` exposes the app on your network. MediaForge is a single-user app **without authentication** — see [SECURITY.md](SECURITY.md) before exposing it beyond localhost.

## 3. Run — web

| Command | What it does |
|---|---|
| `npm run dev` | Next.js dev server on `http://localhost:3000` (real OpenRouter calls) |
| `npm run dev:mock` | Same server with **mock mode** — no key, no network, no credits |
| `npm run build` | Production build (Next.js `standalone` output) |
| `npm start` | Serves the production build using `HOST`/`PORT` |

### Development

```bash
npm run dev          # http://localhost:3000
```

Custom host/port, cross-platform (flags win over env vars):

```bash
npm run dev -- --port 4000
npm run dev -- --host 127.0.0.1 --port 4000
# or
HOST=127.0.0.1 PORT=4000 npm run dev
```

Both forms are handled by `scripts/next-launcher.js`, so they behave the same in Git Bash, PowerShell and cmd.

### Mock mode (recommended for UI work)

```bash
npm run dev:mock          # = MOCK_AI=true
```

Mock mode returns realistic canned responses for image/video generation, model discovery and the prompt tools, and writes placeholder media locally. Use it to build UI, run the E2E suite, or try the app without an API key.

### Production build (web)

```bash
npm run build
npm start                          # http://localhost:3000
# standalone alternative:
node .next/standalone/server.js
```

## 4. Run — Windows desktop (Electron)

The desktop app starts the same Next.js production server locally and loads it in a hardened Electron window (`contextIsolation`, `sandbox`, no `nodeIntegration`).

### Desktop development

```bash
npm run electron:dev
```

This runs the dev server in **mock mode** on `127.0.0.1:3000`, waits for it to answer, then opens the Electron window on that same URL. Editing a file hot-reloads the window.

To use another port, set `MEDIAFORGE_PORT` (the packaged app defaults to `34567`):

```bash
MEDIAFORGE_PORT=4000 npm run electron:dev
```

### Build the Windows installer

```bash
npm run electron:build
```

Runs `next build` (standalone output) and then `electron-builder --win`, producing in `dist-electron/`:

- `MediaForge AI Setup <version>.exe` — NSIS installer
- `MediaForge AI <version>.exe` — portable build

Notes:

- Build artifacts are **not** committed (`dist-electron/` is git-ignored).
- The installer is unsigned, so Windows SmartScreen may warn on first launch.
- Desktop data (`data/` database + `media/`) lives in `%APPDATA%/MediaForge AI/`, so it survives updates and uninstalls.

### Where things are stored

| Context | Data dir | Media dir |
|---|---|---|
| Web dev / server | `./.data` | `./media` |
| Desktop app | `%APPDATA%/MediaForge AI/data` | `%APPDATA%/MediaForge AI/media` |

Both are git-ignored and never leave your machine.

## 5. Verify the install

```bash
curl http://localhost:3000/api/health    # health endpoint used by the desktop shell
npm run typecheck                        # strict TypeScript
npm run lint
npm test                                 # Vitest unit suite
npx playwright install chromium          # first run only
npm run test:e2e                         # Playwright, auto-starts `dev:mock`
```

All npm scripts:

| Script | Purpose |
|---|---|
| `dev` / `dev:mock` | dev server (real / mock) |
| `build` / `start` | production build / serve |
| `typecheck` / `lint` / `format` | TypeScript, ESLint, Prettier |
| `test` / `test:watch` / `test:e2e` | Vitest once / watch, Playwright |
| `electron:dev` / `electron:build` | desktop dev / installer build |

## 6. Troubleshooting

| Symptom | Fix |
|---|---|
| `EADDRINUSE: port 3000` | another dev server is running — `npm run dev -- --port 4000`, or stop the old process |
| Windows Firewall prompt on `npm run dev` | expected: the default bind is `0.0.0.0`. Use `--host 127.0.0.1` to stay local |
| Electron window is blank | the dev server is not up yet, or `MEDIAFORGE_PORT` does not match the dev server port |
| "No models" / empty catalog | requires a valid key: Settings → API → **Validate**, then Models → **Refresh catalog** (mock mode shows fake models) |
| E2E fails immediately | run `npx playwright install chromium` once |
| Nothing generates in mock mode | expected — mock output is placeholder media, no real generation |

## OpenRouter configuration

1. Get a key at <https://openrouter.ai/keys>
2. Either set `OPENROUTER_API_KEY` in `.env.local`, **or** open the app → **Settings → API** → paste → **Save** (stored encrypted at rest)
3. Click **Validate** to confirm connectivity
4. Models are discovered live from OpenRouter; use **Models → Refresh catalog** to force a re-fetch

## Database & storage

- Local persistence uses an **atomic JSON store** (`.data/mediaforge.json`) behind a repository pattern — swap in SQLite/Drizzle or PostgreSQL by re-implementing the repositories in `src/lib/server/db.ts` without touching callers.
- Generated media is written to the media storage root via the `MediaStorage` abstraction (`src/lib/server/media-storage.ts`); a cloud adapter (S3/R2) can be added without UI changes.

## Testing

- **Unit (Vitest):** capability parsing, request validation, error taxonomy, path traversal protection, paste isolation, video contract/polling
- **E2E (Playwright):** dashboard, model discovery, image generation flow, gallery, settings, command palette — all against mock mode, no API key required

```bash
npm test
npx playwright install chromium   # first run only
npm run test:e2e
```

## License

Released under the [MIT License](LICENSE). © 2026 Ali ([alimc98](https://github.com/alimc98)).
