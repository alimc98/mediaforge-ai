# MediaForge AI — Security

## Threat model

MediaForge is a local-first creative tool. The primary secrets are the user's provider API keys (OpenRouter, APX24, Hormouz, BananaAI, and custom providers), their Arvan object-storage credentials, and their generated media. Threats considered: key leakage to the browser/logs/analytics, path traversal, malicious uploads, XSS via generated content, dependency-level key exposure.

## API key handling

- Provider keys live **only** in the server process:
  - provider env vars (`OPENROUTER_API_KEY`, `APX24_API_KEY`, `HORMOUZ_API_KEY`, `BANANAAI_API_KEY`), each scoped to its own provider, or
  - AES-256-GCM encrypted file at `<data dir>/credentials.enc.json` (set via Settings UI)
- Arvan object-storage keys (`ARVAN_S3_ACCESS_KEY`, `ARVAN_S3_SECRET_KEY`) are read only on the server, must live in `.env.local` (git-ignored), and are never returned to the browser or logged.
- `GET /api/apikey` returns **status + masked hint only** (`sk-or-…abcd`). No endpoint ever returns the plaintext key.
- The browser never contacts a provider directly — all calls flow through `/api/*` routes.
- Reference images sent to BananaAI or video providers are uploaded to Arvan and reachable only through short-lived (10-minute) presigned URLs; they are deleted after generation.
- Exactly one provider is active for new requests; credentials, catalogs, caches, and preferences are provider-scoped. In-flight video jobs retain their original provider snapshot.
- The structured logger redacts any field matching key/token/secret/authorization patterns and any string that looks like an API key.
- Keys are never sent to analytics (no analytics integration exists).
- `.env`, `.env.local`, and `.data/` are gitignored.

### Encryption details
- AES-256-GCM with a random 12-byte IV and 16-byte salt per record; auth tag stored with ciphertext.
- Key material: `CREDENTIAL_SECRET` env (hashed) or a machine-derived secret (username + home dir via scrypt). This is obfuscation-grade for local desktop use; OS file permissions (file written with mode 0600) provide the primary boundary.

## Request validation

- Every API route parses its body with a Zod schema (`src/lib/validation/schemas.ts`) — sizes, types, and shapes are bounded before any processing.
- Reference images must be `data:image/*` URLs or same-app media paths; remote URLs and path-traversal strings are rejected.

## Filesystem safety

- `safeJoin(base, relative)` rejects any resolved path outside the base directory (tested).
- `sanitizeFilename()` strips directories and dangerous characters, caps length (tested).
- Media file serving uses fixed, generated filenames — user input never becomes a path component.

## Upload limits

- Client: type whitelist (PNG/JPEG/WebP/GIF), ≤10 MB, ≤8192 px.
- Server: Zod caps reference-image payload size (~10 MB base64).

## Headers

Production responses include `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`.

## Electron

- `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`
- External links open in the system browser; only the local app origin may navigate in-window
- Preload exposes a minimal, secret-free bridge

## Known limitations (documented, not hidden)

- **Network binding:** the server binds `0.0.0.0:3000` by default (configurable via `HOST`/`PORT`). Binding to `0.0.0.0` exposes the app to your network. MediaForge is single-user with **no authentication** — set `HOST=127.0.0.1` for local-only use, or put authentication (reverse-proxy basic auth, SSO, VPN) in front before exposing it beyond localhost. (The Electron desktop build always binds `127.0.0.1` internally.)
- The machine-derived credential secret is not user-secret-proof; for shared machines set `CREDENTIAL_SECRET`.
- The default storage adapter serves original files as thumbnails (no downscaling) — fine for local use; add a sharp-based adapter for large libraries.
- Single-user local app: no built-in auth layer. Do not expose to the public internet without adding authentication.