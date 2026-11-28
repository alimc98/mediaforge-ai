# MediaForge AI

A professional AI media studio for **image and video generation**, powered by [OpenRouter](https://openrouter.ai). Works as a **web application** and as a **Windows desktop application** (Electron) from the same codebase.

![status](https://img.shields.io/badge/status-production--ready-blue)

## Highlights

- 🖼️ **Image generation** — text-to-image and image-to-image via OpenRouter's image-generation API (every image-capable model in the catalog is detected automatically)
- 🎬 **Video generation** — models discovered from OpenRouter's dedicated video catalog (`/api/v1/videos/models`) with **real structured capabilities**: supported resolutions, aspect ratios, sizes, durations, frame images, audio, seed
- 🧠 **Capability engine** — the UI adapts automatically to each model's real capabilities. Unsupported controls are hidden, never sent.
- 💰 **Cost estimation** — live estimated price per generation (video: provider SKU × duration × resolution; image: per-output-token × resolution-derived tokens), clearly labeled ≈
- ✨ **Prompt intelligence** — GLM-5.3-Flash powered prompt enhance/improve/rewrite/translate with review-before-apply
- 🗂️ **Gallery, history, favorites, prompt library, collections, usage tracking (estimates)**
- ⌨️ **Command palette (Ctrl+K)**, keyboard shortcuts, dark/light theme, English + Persian (RTL, **Vazirmatn** typeface)
- 🌐 **Configurable binding** — `HOST`/`PORT` env vars for dev and production (defaults `0.0.0.0:3000`)
- 🧹 **Self-healing queue** — jobs stuck in queued/processing longer than `JOB_STALE_MINUTES` are auto-expired
- 🔒 **Security-first** — the OpenRouter API key never reaches the browser; it is stored AES-256-GCM encrypted server-side
- 🧪 **Mock mode** (`MOCK_AI=true`) — full UI development without spending credits

## Prerequisites

- **Node.js ≥ 18.17** (20 LTS recommended)
- npm ≥ 9
- An [OpenRouter API key](https://openrouter.ai/keys) (only for real generation; mock mode needs none)
- For the Windows desktop build: no extra tooling required (Electron)

## Installation

```bash
git clone <your-repo-url> mediaforge-ai
cd mediaforge-ai
npm install
cp .env.example .env.local   # optional — the key can also be set in the Settings UI
```

## Environment variables

See `.env.example`. Key variables:

| Variable | Purpose |
|---|---|
| `OPENROUTER_API_KEY` | Server-side key (optional; can be set encrypted via Settings UI) |
| `MOCK_AI` | `true` → all AI calls return realistic mock responses |
| `MEDIA_STORAGE_PATH` | Where generated media is stored (default `./media`) |
| `DATA_DIR` | Where the local database lives (default `./.data`) |
| `CREDENTIAL_SECRET` | Explicit encryption secret for stored credentials |
| `HOST` / `PORT` | Server binding for dev + production (defaults `0.0.0.0` / `3000`) |
| `JOB_STALE_MINUTES` | Auto-expire jobs stuck queued/processing after this (default 120) |

## Development

```bash
npm run dev          # web dev server (http://localhost:3000)
npm run dev:mock     # mock mode — no API calls, no credits
npm run typecheck    # strict TypeScript check
npm run lint
npm test             # vitest unit tests
npm run test:e2e     # Playwright (auto-starts mock server)
```

## Web build

```bash
npm run build
npm start            # production server
```

## Windows desktop build

```bash
npm run electron:dev     # dev: Next dev server + Electron window
npm run electron:build   # production: builds Next standalone + NSIS/portable installer
```

The Electron main process stores data in `%APPDATA%/MediaForge AI/{data,media}` so it persists across updates.

## OpenRouter configuration

1. Get a key at <https://openrouter.ai/keys>
2. Either set `OPENROUTER_API_KEY` in `.env.local`, **or** open the app → **Settings → API** → paste → **Save** (stored encrypted at rest)
3. Click **Validate** to confirm connectivity
4. Models are discovered live from OpenRouter; use **Models → Refresh catalog** to force a re-fetch

## Database & storage

- Local persistence uses an **atomic JSON store** (`.data/mediaforge.json`) behind a repository pattern — swap in SQLite/Drizzle or PostgreSQL by re-implementing the repositories in `src/lib/server/db.ts` without touching callers.
- Generated media is written to the media storage root via the `MediaStorage` abstraction (`src/lib/server/media-storage.ts`); a cloud adapter (S3/R2) can be added without UI changes.

## Testing

- **Unit (Vitest):** capability parsing, request validation, error taxonomy, path traversal protection
- **E2E (Playwright):** dashboard, model discovery, image generation flow, gallery, settings, command palette — all against mock mode, no API key required

```bash
npm test
npx playwright install chromium   # first run only
npm run test:e2e