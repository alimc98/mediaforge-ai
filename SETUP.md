# MediaForge AI — Setup Guide

## 1. Install Node.js

Download Node.js 18.17+ (20 LTS recommended) from <https://nodejs.org>. Verify:

```powershell
node --version   # v20.x
npm --version    # 10.x
```

## 2. Install dependencies

```powershell
cd mediaforge-ai
npm install
```

## 3. Choose your mode

### A. Try it instantly — Mock mode (no API key, no credits)

```powershell
npm run dev:mock
```

Open <http://localhost:3000>. Everything works against realistic fake responses: model discovery, image generation, video jobs with progress, prompt enhancement.

### B. Real generation — OpenRouter

1. Create a key at <https://openrouter.ai/keys>
2. Pick **one** of:
   - **Settings UI (recommended):** run `npm run dev`, go to **Settings → API**, paste the key, **Save**, then **Validate**. The key is stored AES-256-GCM encrypted on disk.
   - **Environment:** copy `.env.example` to `.env.local`, set `OPENROUTER_API_KEY=sk-or-...`

## 4. Optional configuration

All via `.env.local`:

| Variable | Default | Notes |
|---|---|---|
| `MEDIA_STORAGE_PATH` | `./media` | Where generated images/videos are written |
| `DATA_DIR` | `./.data` | Database + encrypted credentials |
| `CREDENTIAL_SECRET` | derived | Set on shared machines for stronger credential encryption |
| `ASSISTANT_MODEL` | `z-ai/glm-5.3-flash` | Prompt-intelligence model (changeable in Settings UI too) |
| `HOST` / `PORT` | `0.0.0.0` / `3000` | Server binding, dev + production |
| `JOB_STALE_MINUTES` | `120` | Auto-expire stuck jobs after this many minutes |

## 5. Verify

- **Dashboard** loads with stats and quick actions
- **Models** page lists live OpenRouter models with capabilities
- **Create → Generate** produces an image; **Queue** shows video jobs
- **Settings → API** shows "Connected" with a masked key hint

## 6. Desktop (Windows) quick start

```powershell
npm run electron:dev
```

Launches the Next dev server (mock mode) and opens the Electron window. Data is stored under `%APPDATA%/MediaForge AI/`.

## 7. Production build

```powershell
npm run build          # web
npm start              # serve at :3000

npm run electron:build # Windows installer (NSIS + portable) in dist-electron/
```

## 8. First real generation checklist

- [ ] API key configured (Settings shows **Connected**)
- [ ] Key validated
- [ ] Credits available on your OpenRouter account
- [ ] `MOCK_AI` not set to `true` in your environment