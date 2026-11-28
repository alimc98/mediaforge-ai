# MediaForge AI — Deployment

## Web (self-hosted / VPS)

```bash
npm ci
npm run build
npm start            # standalone Next server
```

Environment:
```bash
OPENROUTER_API_KEY=sk-or-...     # or configure via app Settings (stored encrypted)
DATA_DIR=/var/lib/mediaforge/data
MEDIA_STORAGE_PATH=/var/lib/mediaforge/media
HOST=0.0.0.0                     # bind address (default 0.0.0.0)
PORT=3000                        # listen port (default 3000)
JOB_STALE_MINUTES=120            # auto-expire stuck jobs
```

`HOST`/`PORT` work for both `npm run dev` and `npm start` on every platform — `scripts/next-launcher.js` passes `-H`/`-p` to Next.js explicitly. (The standalone `server.js` also respects `HOSTNAME`/`PORT` directly.)

Run behind a reverse proxy (nginx/Caddy) with TLS. **Important:** MediaForge is single-user — if you expose it publicly, put authentication in front (basic auth, SSO, Cloudflare Access) because there is no built-in user system.

### Docker sketch

```dockerfile
FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:20-alpine
WORKDIR /app
COPY --from=build /app/.next/standalone ./
COPY --from=build /app/.next/static ./.next/static
ENV MEDIA_STORAGE_PATH=/data/media DATA_DIR=/data/db
VOLUME /data
EXPOSE 3000
CMD ["node", "server.js"]
```

## Windows desktop distribution

```powershell
npm run electron:build
```

Outputs in `dist-electron/`:
- **NSIS installer** — standard Windows installer with shortcuts
- **Portable** — single exe, no install

The Next.js standalone server runs as a child process bound to `127.0.0.1` only. Data lives under `%APPDATA%/MediaForge AI/` (persistent across updates).

For signed installers, configure `win.certificateFile`/`certificatePassword` in the `build` section of `package.json` per electron-builder docs.

## Hosted multi-tenant (future)

The repository layer and `MediaStorage` abstraction are designed for hosted evolution:

1. Re-implement repositories over PostgreSQL (Drizzle/Prisma) — interfaces unchanged.
2. Implement an S3/R2 `MediaStorage` adapter.
3. Add auth (NextAuth/Clerk) in `withApiHandler` middleware.
4. Move the credential store from local encryption to a secrets manager, scoped per user.

## Health checks

`GET /api/health` returns `{ ok: true, mockMode, apiKeyConfigured }` — use it for container orchestration probes.