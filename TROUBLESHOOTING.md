# MediaForge AI — Troubleshooting

## Common issues

### "No OpenRouter API key is configured"
- Open **Settings → API**, paste your key, click **Save**, then **Validate**.
- Or set `OPENROUTER_API_KEY` in `.env.local` and restart the dev server.
- Check the badge in Settings: **Connected** (green) / **Invalid key** (red) / **Not connected** (gray).

### "Invalid key" after entering a key
- Ensure you copied the full key (`sk-or-…`), no extra spaces.
- Validate directly at <https://openrouter.ai/keys> — revoked keys fail here too.
- If the key was set via env var, the badge shows `(env)` — env keys always take priority over the encrypted store.

### Generation fails with "insufficient credits"
- Add credits at <https://openrouter.ai/credits>. This error is **not retried automatically** by design.

### "This model does not support …"
- The capability engine detected the selected model cannot honor one of your settings (aspect ratio / resolution / duration / image input).
- Pick the value from the dropdown (it only lists supported values), or choose a different model in the Models page.

### Video jobs stuck in "queued/processing"
- Video providers can take minutes; the queue polls every 5 s (configurable in Settings → Generation).
- Progress % appears only when the provider reports it — otherwise you'll see "Working… (provider does not report progress)".
- If a job stays stuck > 30 min, **Cancel** then **Retry** it from the Queue page.

### Models page is empty / "No models found"
- Requires a valid API key (mock mode always shows mock models).
- Click **Refresh catalog**. If it persists, check connectivity to `openrouter.ai`.

### "Why do I see fewer image models than the OpenRouter website shows?"
- MediaForge lists exactly the models OpenRouter's APIs report as media-capable: image models from `/api/v1/models` (output modality `image`) and video models from `/api/v1/videos/models`. The OpenRouter website's category pages count differently (provider apps, regional variants). Use **Models → Refresh catalog** after OpenRouter adds models — they appear automatically.

### A job is stuck showing "queued"/"processing"
- The queue self-heals: any job stuck in a non-terminal state longer than `JOB_STALE_MINUTES` (default 120) is automatically marked **Expired** the next time the queue or that job is viewed. You can then **Retry** or delete it.
- This also covers app/server restarts while a job was running.

### Where is my data stored — does a rebuild delete it?
- All metadata (settings, history, jobs, favorites, prompt library) lives in `.data/mediaforge.json`; media files in `./media`. **Building or restarting the app does NOT delete them.** Deleting the `.data` folder does (it also removes the stored API key). You can also wipe from the app: Settings → Privacy → Clear history / Clear media metadata / Delete credentials. `npm run build` and `npm start` are safe.

### npm warns during install
- The project requires Node ≥ 18.17 and npm ≥ 9 (declared in `package.json` → `engines`). Your environment had Node v22 / npm 12 — fully supported. Messages like `npm notice` are informational; `electron-builder install-app-deps` output during `postinstall` is normal.

### Port 3000 already in use
```powershell
$env:PORT=3001; npm run dev
```

### Build errors after pulling changes
```powershell
rmdir /s /q .next
npm install
npm run build
```

### Windows: Electron window is blank
- The production build requires a prior successful `npm run build` (`electron:build` does both).
- For dev, `npm run electron:dev` waits on the dev server — make sure no firewall rule blocks `localhost:3000`.

### Media files missing after moving the project
- Media lives in `./media`, metadata in `./.data`. Either keep them together, or set `MEDIA_STORAGE_PATH` / `DATA_DIR` explicitly to a stable location.

## Logs

- The server logs structured JSON to the console (`operation`, `code`, `status`) — API keys are redacted.
- Client-side: browser DevTools console; the top-level error boundary shows a friendly reload screen instead of stack traces.

## Resetting state

```powershell
# Stop the app first, then:
rmdir /s /q .data    # removes settings, history, credentials (key must be re-entered)
rmdir /s /q media    # removes generated media
```

## Still stuck?

1. Reproduce with `npm run dev:mock` — if the issue disappears, it's provider/key related.
2. Check the terminal output for the structured error `code` — it maps to the messages in `src/lib/server/errors.ts`.