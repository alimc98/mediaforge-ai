# MediaForge AI — Architecture

## Overview

MediaForge AI is a single Next.js 14 application (App Router, strict TypeScript) that doubles as a web app and an Electron desktop app. All AI communication is server-side; the browser only talks to first-party `/api/*` routes.

```
┌────────────────────────────── Browser / Electron ─────────────────────────────┐
│  React UI (pages)  →  TanStack Query  →  Zustand (UI state)  →  api client   │
└──────────────────────────────────┬────────────────────────────────────────────┘
                                   │ fetch (same-origin, JSON)
┌──────────────────────────────────▼────────────────────────────────────────────┐
│  Next.js server (API routes)                                                 │
│  ┌──────────────┐  ┌──────────────┐  ┌───────────────┐  ┌──────────────────┐ │
│  │ Zod schemas  │→│ Service layer │→│ OpenRouter    │ │ MediaStorage     │ │
│  │ (validation) │  │ (orchestrate) │ │ Client/Mock   │ │ (local FS)       │ │
│  └──────────────┘  └──────┬───────┘  └───────────────┘  └──────────────────┘ │
│                           │                                                  │
│              ┌────────────▼─────────────┐   ┌────────────────────────────┐    │
│              │ Repositories (db.ts)     │   │ Credential store (AES-GCM) │    │
│              │ atomic JSON persistence  │   │ server-only                │    │
│              └──────────────────────────┘   └────────────────────────────┘    │
└───────────────────────────────────────────────────────────────────────────────┘
```

## Directory map

```
src/
  app/                    Next.js App Router
    api/                  First-party API routes (see API.md)
    create|gallery|...    Pages
    layout.tsx            Root layout (Providers + AppShell)
    providers.tsx         Query/theme/i18n/shortcuts providers
  components/
    ui/                   Primitives (button, dialog, toaster, …)
    layout/               AppShell, CommandPalette, ErrorBoundary
    create/               ModelSelector, PromptEditor, ImageUpload
    gallery/              MediaGrid, MediaViewer
  lib/
    types.ts              Domain types (single source of truth)
    openrouter/
      client.ts           OpenRouterClient — the only OpenRouter gateway
      capabilities.ts     Capability engine (raw model → ModelCapabilities)
      mock.ts             Mock provider (MOCK_AI=true only)
    server/               Server-only modules
      service.ts          Orchestration (generation flows, polling, assistant)
      credentials.ts      AES-256-GCM credential store
      db.ts               Repository-pattern persistence
      media-storage.ts    MediaStorage abstraction
      paths.ts            Path safety (traversal protection, sanitization)
      errors.ts           AppError taxonomy (user-friendly messages)
      logger.ts           Structured, secret-redacting logger
      api-helpers.ts      Route wrappers (uniform JSON error envelope)
    validation/schemas.ts Zod schemas for every request
    client/api.ts         Typed browser API client
    i18n/                 en/fa dictionaries + provider (RTL aware)
  stores/                 Zustand stores (ui, toasts)
electron/                 Desktop main + preload (secure defaults)
tests/                    Vitest unit + Playwright e2e
```

## Key design decisions

### 1. Capability engine
Two catalog sources feed one normalized `ModelCapabilities` structure:
- **Image models** — `/api/v1/models` where output modalities include `image`. Signals: architecture modalities (with a `modality`-string fallback), `supported_parameters`, description text, plus a **hints supplement** for known families (Gemini/gpt-image/flux…) because OpenRouter publishes no image-resolution metadata; unknown families get standard options. All controls shown are passed through as-is — provider rejections surface as user-friendly errors.
- **Video models** — `/api/v1/videos/models`, fully structured (`supported_resolutions`, `supported_aspect_ratios`, `supported_sizes`, `supported_durations`, `supported_frame_images`, `generate_audio`, `seed`, `pricing_skus`). No guessing.

The Create page renders **only** controls the selected model actually supports, and the service layer re-validates every request against capabilities before calling OpenRouter. New models appear automatically — no code changes.

### 2. Pricing estimation (`src/lib/pricing.ts`)
All amounts are estimates labeled as such:
- **Video** — provider `pricing_skus` are per-second rates by resolution/audio variant: `cost = rate × duration` (**formula** basis, near-exact). Token-billed models use a documented tokens/sec heuristic (**estimate** basis).
- **Image** — `pricing.image_output` (USD per output-image token) × tokens estimated from the chosen resolution/aspect ratio (**estimate** basis). Falls back to per-request pricing when present; **unavailable** when a provider publishes nothing.
The Create page shows the live estimate card; model cards show ≈per-image / per-second rates.

### 3. Provider facade
`provider()` returns either the mock provider (`MOCK_AI=true`) or a real `OpenRouterClient`. Production code paths never touch the mock unless the flag is explicitly set.

### 4. Async video jobs
Video generation is a two-phase flow: `POST /api/generate/video` creates a provider job + local job record; `GET /api/video/[id]` polls provider status, downloads the finished video into `MediaStorage`, and finalizes the generation. Terminal states short-circuit polling. Transient poll errors keep the job alive.

### 5. Repository pattern persistence
All persistence goes through repositories (`generationRepo`, `jobRepo`, `mediaRepo`, …) over an atomic JSON store (temp-file + rename). Swapping to SQLite/Postgres means re-implementing the repositories only.

### 6. Security layering
- API key: env var or AES-256-GCM encrypted file; only a masked hint is ever returned to the client
- Every request body is Zod-validated server-side
- `safeJoin()` blocks path traversal; filenames are sanitized
- Structured logger redacts key-like values

### 7. i18n & typography
All user-facing strings live in `src/lib/i18n/dictionaries.ts` (en/fa). Persian switches `dir="rtl"` on `<html>` and applies **Vazirmatn** (self-hosted via `next/font`, variable `--font-vazirmatn`) as the primary typeface; components use logical CSS where possible plus `rtl:` variants.

### 8. Job self-healing
Jobs persisted in the local DB survive restarts and rebuilds. `reapStaleJobs()` (runs on queue/poll requests) marks jobs stuck in queued/processing beyond `JOB_STALE_MINUTES` as **expired** with a retryable user message — covering provider outages, mock-state resets, and abandoned sessions.

## Extension points

| To add… | Touch |
|---|---|
| A new generation type | `types.ts` + capability engine + Create page type list |
| A new storage backend | Implement `MediaStorage` |
| SQLite/Postgres | Re-implement repositories in `db.ts` |
| New OpenRouter endpoint | `OpenRouterClient` only |
| Observability (Sentry/OTel) | Attach a transport in `logger.ts` |