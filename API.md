# MediaForge AI — API Reference

All endpoints are first-party Next.js routes under `/api`. They return structured JSON; errors always use the envelope:

```json
{
  "error": {
    "code": "invalid_api_key",
    "message": "technical detail (safe, no secrets)",
    "userMessage": "human-friendly guidance",
    "retryable": false,
    "details": {}
  }
}
```

## Models

| Method | Path | Description |
|---|---|---|
| GET | `/api/models` | Live model catalog + normalized capabilities. `?refresh=1` bypasses the 10-min cache. |
| GET | `/api/models/images` *(concept)* | Filter client-side via `capabilities.supportsImageGeneration` |

Response: `{ mockMode, fetchedAt, count, capabilities: ModelCapabilities[] }`

## Generation

### `POST /api/generate/image`
```json
{
  "model": "provider/model-id",
  "prompt": "cinematic city at night",
  "negativePrompt": "blurry",
  "aspectRatio": "16:9",
  "resolution": "1024x1024",
  "quality": "high",
  "n": 2,
  "seed": 42,
  "referenceImages": [{ "url": "data:image/png;base64,…" }],
  "providerOptions": { "order": ["provider-slug"] }
}
```
→ `201 { generation, media[] }` — media are stored locally; `media[].url` points at `/api/media/{id}/file`.

Unsupported values (aspect ratio, resolution, duration, outputs) are rejected with `unsupported_value` **before** any API call.

### `POST /api/generate/video`
Same shape plus `duration`, `fps`, `audio`, `firstFrame`, `lastFrame`.
→ `202 { job }` — poll the job.

## Jobs

| Method | Path | Description |
|---|---|---|
| GET | `/api/jobs` | All jobs (queue page) |
| GET | `/api/video/{id}` | Poll status; downloads + finalizes on completion |
| POST | `/api/video/{id}` | `{ "action": "retry" }` or `{ "action": "cancel" }` |
| DELETE | `/api/video/{id}` | Remove job record |

## Media

| Method | Path | Description |
|---|---|---|
| GET | `/api/media?filter=all\|images\|videos\|favorites&search=…&collection=…` | Metadata list |
| GET | `/api/media/{id}/file` | File bytes. `?download=1` forces attachment download |
| PATCH | `/api/media/{id}` | `{ favorite?: boolean, collectionId?: string\|null }` |
| DELETE | `/api/media/{id}` | Permanently delete asset + file |
| DELETE | `/api/media?id=…` | Delete via query param |

## History

| Method | Path | Description |
|---|---|---|
| GET | `/api/history` | Generations |
| GET | `/api/history?kind=prompts` | Prompt history |
| DELETE | `/api/history?id=…` / `?all=1` / `?prompts=1` | Delete one / clear all / clear prompt history |

## Settings

| Method | Path | Description |
|---|---|---|
| GET | `/api/settings` | Current settings + `mockMode` |
| PATCH | `/api/settings` | Partial update (Zod-validated) |

## API key

| Method | Path | Description |
|---|---|---|
| GET | `/api/apikey` | Status only (`not-configured` / `configured` / `invalid`) + masked hint |
| POST | `/api/apikey` | `{ apiKey }` — stored AES-256-GCM encrypted |
| PUT | `/api/apikey` | Validate against OpenRouter `/key` |
| DELETE | `/api/apikey` | Remove stored key |

**The plaintext key is never returned by any endpoint.**

## Prompts

| Method | Path | Description |
|---|---|---|
| POST | `/api/prompts/enhance` | `{ prompt, kind, action: enhance\|improve\|rewrite\|translate, targetLanguage? }` → `{ original, enhanced }` (GLM-5.3-Flash) |
| GET/POST | `/api/prompts` | List / create templates |
| PATCH | `/api/prompts/{id}` | Update template |
| DELETE | `/api/prompts?id=…` | Delete template |

## Usage & export

| Method | Path | Description |
|---|---|---|
| GET | `/api/usage` | Aggregated **estimated** spend (`isEstimate: true`) |
| GET | `/api/export` | Full metadata JSON download (no credentials, no binaries) |
| GET | `/api/health` | Status probe |