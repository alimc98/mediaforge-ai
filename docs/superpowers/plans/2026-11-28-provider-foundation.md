# Provider Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Introduce provider-scoped credentials, settings, model caches, adapters, and video-job pinning while preserving all existing OpenRouter behavior.

**Architecture:** Add a server-side provider registry and a normalized `ProviderClient` interface. Wrap the existing `OpenRouterClient` in an adapter, resolve the active provider through settings, namespace persisted caches by provider/configuration, and store a provider snapshot on every new video job. This plan implements Phase 1 only; APX24 and custom-provider adapters are deliberately deferred until the user verifies this foundation.

**Tech Stack:** Next.js 15 App Router, React 19, TypeScript strict mode, TanStack Query, Zustand, Zod, Vitest, Playwright, AES-256-GCM, atomic JSON-file persistence.

**Spec:** `docs/superpowers/specs/2026-11-28-multi-provider-design.md`

## Global Constraints

- Exactly one provider is active for new requests; there is no fallback or catalog merging across providers.
- Built-in provider IDs are stable; OpenRouter is `openrouter` with Base URL `https://openrouter.ai/api/v1`.
- API keys remain server-side, encrypted at rest, masked in responses, absent from logs, and never copied into jobs.
- `OPENROUTER_API_KEY` applies only to `openrouter`; `APX24_API_KEY` will apply only to `apx24` when that provider is added.
- Existing flat OpenRouter model preferences migrate into `providerPreferences.openrouter`; legacy jobs without provider metadata are treated as OpenRouter jobs.
- Model, endpoint, and sync caches are scoped by provider ID and provider configuration version.
- New video jobs store `providerId` and a provider snapshot containing kind, normalized Base URL, configuration version, video contract, and model.
- Mock mode remains provider-independent and never requires real credentials.
- Do not run billable live generation tests without explicit user approval.
- Do not commit unless the user explicitly requests a commit.
- Phase 1 ends with automated verification and a browser checkpoint. Do not begin APX24 or custom-provider work until the user confirms this phase.

## Preflight

- [ ] Install locked dependencies with `npm ci`.
- [ ] Run `git status --short` and preserve any pre-existing user changes.
- [ ] Confirm `DATA_DIR` points to a disposable test directory for automated persistence tests; never run migration tests against real user credentials.

---

## File Structure

### New provider foundation

- `src/lib/providers/types.ts` — provider definitions, normalized client contracts, catalog results, and provider snapshots.
- `src/lib/providers/registry.ts` — immutable built-in definitions and lookup/list helpers.
- `src/lib/providers/openrouter-adapter.ts` — preserves all existing OpenRouter endpoints and response mapping behind `ProviderClient`.
- `src/lib/providers/mock-adapter.ts` — deterministic mock implementation of `ProviderClient`.
- `src/lib/providers/factory.ts` — resolves a provider definition and key to the correct adapter.
- `src/app/api/providers/route.ts` — returns available providers, active state, and masked key state.

### Modified persistence and server code

- `src/lib/types.ts` — provider settings, preferences, snapshots, and optional job provider metadata.
- `src/lib/server/credentials.ts` — version-2 per-provider encrypted credential store with legacy migration.
- `src/lib/server/db.ts` — settings migration, provider-scoped caches/sync metadata, and provider snapshot persistence.
- `src/lib/server/service.ts` — provider contexts, adapter-based model/generation calls, scoped caches, and pinned-job polling/retry.
- `src/lib/server/errors.ts` — provider-neutral credential and missing-key messages.
- `src/lib/validation/schemas.ts` — provider-aware settings and API-key payloads.

### Modified API/client/UI code

- `src/app/api/settings/route.ts` — validates active provider and merges per-provider preferences.
- `src/app/api/apikey/route.ts` — provider-scoped key operations with active-provider default.
- `src/app/api/models/route.ts` — returns the active provider ID with the catalog.
- `src/app/api/models/sync/route.ts` — syncs and reports metadata for the active provider.
- `src/lib/client/api.ts` — provider listing and provider-scoped key/model methods.
- `src/app/settings/page.tsx` — provider card, scoped key form, provider preferences, generic sync copy, and query invalidation.
- `src/app/create/page.tsx` — provider-scoped queries and saved image/video model selection.
- `src/app/models/page.tsx` — provider-scoped model query.
- `src/components/create/model-selector.tsx` — accepts `providerId` and scopes its model query.
- `src/lib/i18n/dictionaries.ts` — generic provider wording in English and Persian.
- `public/providers/openrouter.svg` — bundled official OpenRouter logo.

### Tests

- `tests/provider-registry.test.ts`
- `tests/provider-credentials.test.ts`
- `tests/provider-persistence.test.ts`
- `tests/openrouter-adapter.test.ts`
- `tests/provider-service.test.ts`
- `tests/provider-api.test.ts`
- `tests/e2e/app.spec.ts`

---

### Task 1: Define provider contracts and the built-in registry

**Files:**
- Create: `src/lib/providers/types.ts`
- Create: `src/lib/providers/registry.ts`
- Test: `tests/provider-registry.test.ts`

**Interfaces:**
- Consumes: existing `ModelCapabilities`, `ImageGenerationRequest`, `VideoGenerationRequest`, `JobStatus`, and `ApiKeyState` types.
- Produces: `ProviderKind`, `ProviderDefinition`, `ProviderSummary`, `ProviderSnapshot`, `ProviderCatalog`, `ProviderClient`, `OPENROUTER_PROVIDER`, `getProviderDefinition()`, `listProviderDefinitions()`, `isProviderId()`.

- [ ] **Step 1: Write the failing registry test**

```ts
import { describe, expect, it } from 'vitest';
import {
  OPENROUTER_PROVIDER,
  getProviderDefinition,
  isProviderId,
  listProviderDefinitions,
} from '@/lib/providers/registry';

describe('provider registry', () => {
  it('exposes OpenRouter as an immutable built-in', () => {
    expect(OPENROUTER_PROVIDER).toMatchObject({
      id: 'openrouter',
      kind: 'openrouter',
      baseUrl: 'https://openrouter.ai/api/v1',
      builtIn: true,
      videoContract: 'openrouter',
      configVersion: 1,
    });
    expect(Object.isFrozen(OPENROUTER_PROVIDER)).toBe(true);
  });

  it('returns only built-in providers in Phase 1', () => {
    expect(listProviderDefinitions().map((provider) => provider.id)).toEqual(['openrouter']);
  });

  it('rejects unknown and malformed provider IDs', () => {
    expect(getProviderDefinition('openrouter')?.id).toBe('openrouter');
    expect(getProviderDefinition('apx24')).toBeUndefined();
    expect(getProviderDefinition('../openrouter')).toBeUndefined();
    expect(isProviderId('openrouter')).toBe(true);
    expect(isProviderId('OpenRouter')).toBe(false);
    expect(isProviderId('')).toBe(false);
  });
});
```

- [ ] **Step 2: Run the test and verify it fails**

Run: `npm test -- tests/provider-registry.test.ts`
Expected: FAIL because `@/lib/providers/registry` does not exist.

- [ ] **Step 3: Implement the provider contracts**

Create `src/lib/providers/types.ts`:

```ts
import type {
  ApiKeyState,
  JobStatus,
  ModelCapabilities,
  VideoGenerationRequest,
} from '@/lib/types';

export type ProviderKind = 'openrouter' | 'apx24' | 'openai-compatible';
export type ProviderVideoContract = 'openrouter' | 'apx' | 'none';

export interface ProviderDefinition {
  id: string;
  name: string;
  kind: ProviderKind;
  baseUrl: string;
  builtIn: boolean;
  logo: string;
  videoContract: ProviderVideoContract;
  configVersion: number;
}

export interface ProviderSummary extends ProviderDefinition {
  active: boolean;
  keyState: ApiKeyState;
}

export interface ProviderSnapshot {
  providerId: string;
  kind: ProviderKind;
  baseUrl: string;
  configVersion: number;
  videoContract: ProviderVideoContract;
  model: string;
}

export interface ProviderCatalog {
  capabilities: ModelCapabilities[];
  counts: { image: number; video: number; chat: number };
}

export interface ProviderUsage {
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  cost?: number;
}

export interface ProviderImageResult {
  images: Array<{ url: string }>;
  usage?: ProviderUsage;
  provider?: string;
}

export interface ProviderVideoHandle {
  jobId: string;
  status: 'queued' | 'processing';
}

export interface ProviderVideoStatus {
  status: JobStatus;
  progress?: number;
  videoUrl?: string;
  videoUrls?: string[];
  error?: string;
}

export interface ProviderClient {
  readonly definition: ProviderDefinition;
  validateApiKey(): Promise<{ valid: boolean; label?: string; usage?: number; limit?: number }>;
  loadCatalog(): Promise<ProviderCatalog>;
  completeText(
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
    opts?: { model?: string; temperature?: number; maxTokens?: number },
  ): Promise<{ text: string; usage?: ProviderUsage }>;
  generateImage(
    modelId: string,
    body: Record<string, unknown>,
    mode: 'images' | 'chat',
  ): Promise<ProviderImageResult>;
  createVideoJob(request: VideoGenerationRequest): Promise<ProviderVideoHandle>;
  getVideoJob(jobId: string, model?: string): Promise<ProviderVideoStatus>;
  downloadVideo(url: string, opts?: { providerJobId?: string; index?: number }): Promise<Buffer>;
  downloadVideoContent(jobId: string, opts?: { index?: number; model?: string }): Promise<Buffer>;
}
```

- [ ] **Step 4: Implement the registry**

Create `src/lib/providers/registry.ts`:

```ts
import type { ProviderDefinition } from '@/lib/providers/types';

export const OPENROUTER_PROVIDER: ProviderDefinition = Object.freeze({
  id: 'openrouter',
  name: 'OpenRouter',
  kind: 'openrouter',
  baseUrl: 'https://openrouter.ai/api/v1',
  builtIn: true,
  logo: '/providers/openrouter.svg',
  videoContract: 'openrouter',
  configVersion: 1,
});

const PROVIDERS: readonly ProviderDefinition[] = Object.freeze([OPENROUTER_PROVIDER]);
const PROVIDER_ID = /^[a-z0-9][a-z0-9-]{0,63}$/;

export function isProviderId(value: string): boolean {
  return PROVIDER_ID.test(value);
}

export function getProviderDefinition(id: string): ProviderDefinition | undefined {
  if (!isProviderId(id)) return undefined;
  return PROVIDERS.find((provider) => provider.id === id);
}

export function listProviderDefinitions(): ProviderDefinition[] {
  return [...PROVIDERS];
}
```

- [ ] **Step 5: Run the registry test**

Run: `npm test -- tests/provider-registry.test.ts`
Expected: PASS.

- [ ] **Step 6: Review the diff**

Run: `git diff --check && git status --short`
Expected: only the new provider contract, registry, and registry test are changed. Do not commit unless explicitly requested.

---

### Task 2: Migrate credentials to a versioned per-provider store

**Files:**
- Modify: `src/lib/server/credentials.ts`
- Test: `tests/provider-credentials.test.ts`

**Interfaces:**
- Consumes: `getDataDir()` and `ApiKeyState`.
- Produces: `credentialStore.getApiKey(providerId)`, `setApiKey(providerId, key)`, `removeApiKey(providerId)`, `removeAllApiKeys()`, `getState(providerId)`, `markValidated(providerId)`.

**Backward compatibility:** callers that omit `providerId` continue to use the active provider resolved by the service layer; the credential store itself always receives an explicit provider ID.

- [ ] **Step 1: Write failing credential isolation and migration tests**

```ts
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { credentialStore } from '@/lib/server/credentials';

let dataDir: string;

function legacyPayload(plaintext: string) {
  const secret = createHash('sha256').update('test-credential-secret').digest();
  const iv = randomBytes(12);
  const salt = randomBytes(16);
  const key = scryptSync(secret, salt, 32);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    iv: iv.toString('hex'),
    salt: salt.toString('hex'),
    data: Buffer.concat([cipher.getAuthTag(), encrypted]).toString('base64'),
    hint: 'sk-or-…test',
    lastValidatedAt: '2026-01-01T00:00:00.000Z',
  };
}

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mediaforge-credentials-'));
  vi.stubEnv('DATA_DIR', dataDir);
  vi.stubEnv('CREDENTIAL_SECRET', 'test-credential-secret');
  vi.stubEnv('OPENROUTER_API_KEY', '');
  vi.stubEnv('APX24_API_KEY', '');
});

afterEach(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe('provider credential store', () => {
  it('migrates a legacy OpenRouter payload and keeps a backup', () => {
    const file = path.join(dataDir, 'credentials.enc.json');
    fs.writeFileSync(file, JSON.stringify(legacyPayload('sk-or-legacy-key')));

    expect(credentialStore.getApiKey('openrouter')).toBe('sk-or-legacy-key');
    const migrated = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(migrated.version).toBe(2);
    expect(migrated.providers.openrouter.hint).toBe('sk-or-…test');
    expect(fs.existsSync(`${file}.v1.bak`)).toBe(true);
    expect(fs.readFileSync(file, 'utf8')).not.toContain('sk-or-legacy-key');
  });

  it('isolates keys by provider', () => {
    credentialStore.setApiKey('openrouter', 'sk-or-openrouter-key');
    credentialStore.setApiKey('apx24', 'sk-apx-separate-key');

    expect(credentialStore.getApiKey('openrouter')).toBe('sk-or-openrouter-key');
    expect(credentialStore.getApiKey('apx24')).toBe('sk-apx-separate-key');
    credentialStore.removeApiKey('apx24');
    expect(credentialStore.getState('apx24').status).toBe('not-configured');
    expect(credentialStore.getState('openrouter').status).toBe('configured');
  });

  it('uses only the matching environment override', () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'sk-or-env-key');
    vi.stubEnv('APX24_API_KEY', '');
    credentialStore.setApiKey('apx24', 'sk-apx-stored-key');

    expect(credentialStore.getApiKey('openrouter')).toBe('sk-or-env-key');
    expect(credentialStore.getApiKey('apx24')).toBe('sk-apx-stored-key');
    expect(credentialStore.getState('openrouter').hint).toContain('(env)');
  });
});
```

- [ ] **Step 2: Run the credential tests and verify they fail**

Run: `npm test -- tests/provider-credentials.test.ts`
Expected: FAIL because the current store has no provider ID parameter or version-2 format.

- [ ] **Step 3: Replace the credential file format and public methods**

Keep the existing AES-256-GCM encrypt/decrypt helpers and machine-secret derivation. Replace the file model with:

```ts
interface EncryptedPayload {
  iv: string;
  salt: string;
  data: string;
  hint?: string;
  lastValidatedAt?: string;
}

interface CredentialFileV2 {
  version: 2;
  providers: Record<string, EncryptedPayload>;
}

function emptyStore(): CredentialFileV2 {
  return { version: 2, providers: {} };
}

function envKeyFor(providerId: string): string | undefined {
  if (providerId === 'openrouter') return process.env.OPENROUTER_API_KEY?.trim() || undefined;
  if (providerId === 'apx24') return process.env.APX24_API_KEY?.trim() || undefined;
  return undefined;
}
```

Implement `readStore()` with these rules:

1. Read and parse the file.
2. Return an existing `{ version: 2, providers: Record<string, EncryptedPayload> }` unchanged.
3. If the parsed value has `iv`, `salt`, and `data`, treat it as a legacy payload.
4. Before replacement, copy the original to `credentials.enc.json.v1.bak` using `fs.copyFileSync(..., fs.constants.COPYFILE_EXCL)` when the backup does not exist.
5. Write `{ version: 2, providers: { openrouter: legacyPayload } }` through a temporary file plus rename.
6. If parsing fails, return an empty store without modifying the file.
7. If legacy backup or replacement fails, throw and preserve the original file; read operations may treat this as no usable credential, but write operations must not overwrite the legacy file.

Implement atomic writes with `fs.writeFileSync(tmp, ..., { mode: 0o600 })` followed by `fs.renameSync(tmp, file)`.

Replace the exported store with explicit provider IDs:

```ts
export const credentialStore = {
  getApiKey(providerId: string): string | null {
    const envKey = envKeyFor(providerId);
    if (envKey) return envKey;
    const payload = readStore().providers[providerId];
    return payload ? decrypt(payload) : null;
  },

  setApiKey(providerId: string, key: string): string {
    const trimmed = key.trim();
    if (!trimmed) throw new Error('API key must not be empty');
    const store = readStore();
    const previous = store.providers[providerId];
    const payload: EncryptedPayload = {
      ...encrypt(trimmed),
      hint: maskKey(trimmed),
      lastValidatedAt: previous?.lastValidatedAt,
    };
    store.providers[providerId] = payload;
    writeStore(store);
    return payload.hint!;
  },

  removeApiKey(providerId: string): void {
    const store = readStore();
    delete store.providers[providerId];
    writeStore(store);
  },

  removeAllApiKeys(): void {
    try {
      fs.rmSync(credentialsPath(), { force: true });
      fs.rmSync(`${credentialsPath()}.v1.bak`, { force: true });
    } catch {
      // Nothing to remove.
    }
  },

  getState(providerId: string): ApiKeyState {
    const envKey = envKeyFor(providerId);
    if (envKey) return { status: 'configured', hint: `${maskKey(envKey)} (env)` };
    const payload = readStore().providers[providerId];
    if (!payload) return { status: 'not-configured' };
    const valid = decrypt(payload) !== null;
    return {
      status: valid ? 'configured' : 'invalid',
      hint: valid ? payload.hint : undefined,
      lastValidatedAt: payload.lastValidatedAt,
    };
  },

  markValidated(providerId: string): void {
    const store = readStore();
    const payload = store.providers[providerId];
    if (!payload) return;
    payload.lastValidatedAt = new Date().toISOString();
    writeStore(store);
  },
};
```

- [ ] **Step 4: Run credential tests**

Run: `npm test -- tests/provider-credentials.test.ts`
Expected: PASS, including migration, backup, isolation, and environment override tests.

- [ ] **Step 5: Run typecheck to expose old call sites**

Run: `npm run typecheck`
Expected: FAIL only at old `credentialStore` calls that still omit a provider ID. Record those call sites for Task 5; do not add a global fallback inside the credential store.

---

### Task 3: Persist provider preferences, scoped caches, and job snapshots

**Files:**
- Modify: `src/lib/types.ts`
- Modify: `src/lib/server/db.ts`
- Test: `tests/provider-persistence.test.ts`

**Interfaces:**
- Consumes: `ProviderSnapshot` from Task 1.
- Produces: `AppSettings.activeProviderId`, `AppSettings.providerPreferences`, `GenerationJob.providerId`, `GenerationJob.providerSnapshot`, `providerModelCacheRepo`, `providerSyncRepo`, `providerEndpointsCacheRepo`.

- [ ] **Step 1: Write failing persistence and migration tests**

```ts
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  _resetDbCacheForTests,
  providerModelCacheRepo,
  providerSyncRepo,
  settingsRepo,
} from '@/lib/server/db';
import type { ModelCapabilities } from '@/lib/types';

let dataDir: string;

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mediaforge-provider-db-'));
  vi.stubEnv('DATA_DIR', dataDir);
  _resetDbCacheForTests();
});

afterEach(() => {
  fs.rmSync(dataDir, { recursive: true, force: true });
  vi.unstubAllEnvs();
  _resetDbCacheForTests();
});

const caps = (id: string): ModelCapabilities => ({
  id,
  name: id,
  provider: 'vendor',
  inputModalities: ['text'],
  outputModalities: ['image'],
  supportsImageGeneration: true,
  supportsVideoGeneration: false,
  supportsTextInput: true,
  supportsImageInput: false,
  supportsReferenceImages: false,
  supportsFirstFrame: false,
  supportsLastFrame: false,
  supportsAudio: false,
  supportsNegativePrompt: false,
  supportsSeed: false,
  supportsMultipleOutputs: false,
  maxOutputs: 1,
  supportedAspectRatios: [],
  supportedResolutions: [],
  supportedSizes: [],
  supportedDurations: [],
  supportedQualities: [],
  supportedParameters: [],
  isVideoModel: false,
  isDedicatedImageModel: false,
  isVariant: false,
  parameters: [],
  supportedGenerationTypes: ['text-to-image'],
});

describe('provider persistence', () => {
  it('migrates flat OpenRouter preferences', () => {
    fs.writeFileSync(path.join(dataDir, 'mediaforge.json'), JSON.stringify({
      settings: {
        defaultImageModel: 'openrouter/image',
        defaultVideoModel: 'openrouter/video',
        assistantModel: 'openrouter/assistant',
      },
    }));

    const settings = settingsRepo.get();
    expect(settings.activeProviderId).toBe('openrouter');
    expect(settings.providerPreferences.openrouter).toEqual({
      defaultImageModel: 'openrouter/image',
      defaultVideoModel: 'openrouter/video',
      assistantModel: 'openrouter/assistant',
    });
  });

  it('keeps identical model IDs isolated by provider and config version', () => {
    providerModelCacheRepo.set('openrouter', 1, {
      capabilities: [caps('shared-model')],
      counts: { image: 1, video: 0, chat: 0 },
    });
    providerModelCacheRepo.set('openrouter', 2, {
      capabilities: [caps('shared-model')],
      counts: { image: 99, video: 0, chat: 0 },
    });

    expect(providerModelCacheRepo.get('openrouter', 1)?.counts.image).toBe(1);
    expect(providerModelCacheRepo.get('openrouter', 2)?.counts.image).toBe(99);
    expect(providerModelCacheRepo.get('apx24', 1)).toBeNull();
  });

  it('scopes sync metadata by provider', () => {
    const meta = { syncedAt: new Date().toISOString(), imageCount: 1, videoCount: 2, chatCount: 3, durationMs: 4, trigger: 'manual' as const };
    providerSyncRepo.set('openrouter', meta);
    expect(providerSyncRepo.get('openrouter')).toEqual(meta);
    expect(providerSyncRepo.get('apx24')).toBeNull();
  });
});
```

- [ ] **Step 2: Run persistence tests and verify they fail**

Run: `npm test -- tests/provider-persistence.test.ts`
Expected: FAIL because provider settings/cache repositories do not exist.

- [ ] **Step 3: Extend shared domain types**

In `src/lib/types.ts`, import `ProviderSnapshot` as a type and add:

export interface ProviderPreferences {
  defaultImageModel?: string;
  defaultVideoModel?: string;
  assistantModel?: string;
}

Add these members to the existing `AppSettings` interface without removing any current field:

```ts
activeProviderId: string;
providerPreferences: Record<string, ProviderPreferences>;
```

Add these members to the existing `GenerationJob` interface:

```ts
providerId?: string;
providerSnapshot?: ProviderSnapshot;
```

Keep `defaultImageModel`, `defaultVideoModel`, and `assistantModel` in `AppSettings` so old JSON remains readable, but new UI/service code must use `providerPreferences`.

- [ ] **Step 4: Add provider-scoped database collections and migration**

In `src/lib/server/db.ts`, add:

```ts
interface ProviderModelCacheEntry {
  configVersion: number;
  fetchedAt: string;
  capabilities: ModelCapabilities[];
  counts: { image: number; video: number; chat: number };
}

interface ProviderEndpointCacheEntry {
  pricingScheme?: PricingSchemeLine[];
  passthrough?: string[];
  fetchedAt: string;
}
```

Add these fields to `DbShape` and `EMPTY_DB`:

```ts
providerModelCaches: Record<string, ProviderModelCacheEntry>;
providerSync: Record<string, ModelsSyncMeta>;
providerEndpointsCache: Record<string, Record<string, ProviderEndpointCacheEntry>>;
```

During `load()`, normalize settings before storing them in `cache`:

```ts
const legacy = parsed.settings ?? {};
const providerPreferences = legacy.providerPreferences ?? {
  openrouter: {
    defaultImageModel: legacy.defaultImageModel,
    defaultVideoModel: legacy.defaultVideoModel,
    assistantModel: legacy.assistantModel ?? DEFAULT_SETTINGS.assistantModel,
  },
};
const settings: AppSettings = {
  ...DEFAULT_SETTINGS,
  ...legacy,
  activeProviderId: legacy.activeProviderId ?? 'openrouter',
  providerPreferences,
};
```

Persist the normalized database once when migration changed the shape. Do not delete the legacy cache fields; Task 5 uses them as OpenRouter fallback data.

Add repositories:

```ts
export const providerModelCacheRepo = {
  get(providerId: string, configVersion: number): ProviderModelCacheEntry | null {
    const entry = load().providerModelCaches[providerId];
    return entry && entry.configVersion === configVersion ? entry : null;
  },
  set(providerId: string, configVersion: number, data: Omit<ProviderModelCacheEntry, 'configVersion' | 'fetchedAt'>): ProviderModelCacheEntry {
    const db = load();
    const entry = { ...data, configVersion, fetchedAt: new Date().toISOString() };
    db.providerModelCaches[providerId] = entry;
    persist();
    return entry;
  },
  clear(providerId: string): void {
    const db = load();
    delete db.providerModelCaches[providerId];
    delete db.providerSync[providerId];
    delete db.providerEndpointsCache[providerId];
    persist();
  },
};

export const providerSyncRepo = {
  get(providerId: string): ModelsSyncMeta | null {
    return load().providerSync[providerId] ?? null;
  },
  set(providerId: string, meta: ModelsSyncMeta): void {
    const db = load();
    db.providerSync[providerId] = meta;
    persist();
  },
};

export const providerEndpointsCacheRepo = {
  get(providerId: string, modelId: string): ProviderEndpointCacheEntry | null {
    return load().providerEndpointsCache[providerId]?.[modelId] ?? null;
  },
  set(providerId: string, modelId: string, data: { pricingScheme?: PricingSchemeLine[]; passthrough?: string[] }): void {
    const db = load();
    db.providerEndpointsCache[providerId] ??= {};
    db.providerEndpointsCache[providerId]![modelId] = { ...data, fetchedAt: new Date().toISOString() };
    persist();
  },
};
```

- [ ] **Step 5: Run persistence tests and typecheck**

Run: `npm test -- tests/provider-persistence.test.ts && npm run typecheck`
Expected: persistence tests PASS; typecheck exposes only expected job/service call sites that need provider metadata.

---

### Task 4: Wrap OpenRouter and mock behavior in provider adapters

**Files:**
- Create: `src/lib/providers/openrouter-adapter.ts`
- Create: `src/lib/providers/mock-adapter.ts`
- Create: `src/lib/providers/factory.ts`
- Test: `tests/openrouter-adapter.test.ts`

**Interfaces:**
- Consumes: `ProviderClient`, `ProviderDefinition`, `OPENROUTER_PROVIDER`, existing `OpenRouterClient`, `mockProvider`, and capability parsers.
- Produces: `OpenRouterProviderAdapter`, `MockProviderAdapter`, `createProviderClient(definition, apiKey)`.

- [ ] **Step 1: Write failing adapter contract tests**

```ts
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OpenRouterProviderAdapter } from '@/lib/providers/openrouter-adapter';
import { OpenRouterClient } from '@/lib/openrouter/client';

const fetchMock = vi.fn();
afterEach(() => {
  vi.unstubAllGlobals();
  fetchMock.mockReset();
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('OpenRouter provider adapter', () => {
  it('loads and normalizes all three catalogs without changing endpoint paths', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock
      .mockResolvedValueOnce(json({ data: [{ id: 'vendor/chat-image', name: 'Chat Image', architecture: { input_modalities: ['text'], output_modalities: ['image'] } }] }))
      .mockResolvedValueOnce(json({ data: [] }))
      .mockResolvedValueOnce(json({ data: [{ id: 'vendor/image', name: 'Dedicated Image', architecture: { output_modalities: ['image'] }, supported_parameters: {} }] }));

    const adapter = new OpenRouterProviderAdapter(new OpenRouterClient('sk-or-test'));
    const catalog = await adapter.loadCatalog();

    expect(catalog.capabilities.map((model) => model.id).sort()).toEqual(['vendor/chat-image', 'vendor/image']);
    expect(catalog.counts).toEqual({ image: 1, video: 0, chat: 1 });
    expect(fetchMock.mock.calls.map((call) => String(call[0]))).toEqual([
      'https://openrouter.ai/api/v1/models',
      'https://openrouter.ai/api/v1/videos/models',
      'https://openrouter.ai/api/v1/images/models',
    ]);
    expect(new Headers(fetchMock.mock.calls[0]![1]?.headers).get('Authorization')).toBe('Bearer sk-or-test');
  });

  it('preserves video create and poll mappings', async () => {
    vi.stubGlobal('fetch', fetchMock);
    fetchMock
      .mockResolvedValueOnce(json({ id: 'job-1', polling_url: '/api/v1/videos/job-1', status: 'pending' }, 202))
      .mockResolvedValueOnce(json({ id: 'job-1', status: 'completed', unsigned_urls: ['https://storage.example/video.mp4'] }));

    const adapter = new OpenRouterProviderAdapter(new OpenRouterClient('sk-or-test'));
    await expect(adapter.createVideoJob({ model: 'vendor/video', prompt: 'a cat' })).resolves.toEqual({ jobId: 'job-1', status: 'queued' });
    await expect(adapter.getVideoJob('job-1')).resolves.toMatchObject({ status: 'completed', videoUrl: 'https://storage.example/video.mp4' });
  });
});
```

- [ ] **Step 2: Run adapter tests and verify they fail**

Run: `npm test -- tests/openrouter-adapter.test.ts`
Expected: FAIL because the adapter does not exist.

- [ ] **Step 3: Implement the OpenRouter adapter**

Create `src/lib/providers/openrouter-adapter.ts`. The adapter must delegate transport to `OpenRouterClient` and own catalog normalization/enrichment.

Implement `loadCatalog()` with this exact merge order:

1. Fetch `/models`, `/videos/models`, and `/images/models` in parallel.
2. Parse dedicated image models first with `parseImageModelCapabilities()`.
3. Fetch endpoint pricing/passthrough for at most 80 dedicated image models, eight at a time; failures degrade to no enrichment.
4. Add parsed video models only when the ID is not already present.
5. Add parsed chat models only when the ID is not already present.
6. Return `{ capabilities: [...byId.values()], counts: { image: imageModels.length, video: videoModels.length, chat: chatModels.length } }`.

Delegate the remaining methods directly:

```ts
validateApiKey() { return this.client.validateApiKey(); }
completeText(messages, opts) { return this.client.completeText(messages, opts); }
generateImage(modelId, body, mode) {
  return mode === 'images'
    ? this.client.generateImageWithBody(modelId, body)
    : this.client.generateChatImageWithBody(modelId, body);
}
createVideoJob(request) { return this.client.createVideoJob(request as VideoGenerationRequest); }
getVideoJob(jobId) { return this.client.getVideoJob(jobId); }
downloadVideo(url, opts) { return this.client.downloadVideo(url, opts); }
downloadVideoContent(jobId, opts) { return this.client.downloadVideoContent(jobId, opts?.index ?? 0); }
```

- [ ] **Step 4: Implement mock adapter and factory**

Create `src/lib/providers/mock-adapter.ts` implementing `ProviderClient`:

- `validateApiKey()` returns `{ valid: true, label: 'mock' }`.
- `loadCatalog()` parses `mockProvider.getModels()`, `getImagesModels()`, and `getVideoModels()` using the same merge order as OpenRouter.
- `completeText()` returns `{ text: await mockProvider.enhancePrompt(messages.at(-1)?.content ?? '', 'image') }`.
- `generateImage()` delegates to the matching mock image method.
- Video methods delegate to `mockProvider`; content download is never called because mock completion returns a data URL.

Create `src/lib/providers/factory.ts`:

```ts
import { OpenRouterProviderAdapter } from '@/lib/providers/openrouter-adapter';
import { OpenRouterClient } from '@/lib/openrouter/client';
import { AppError } from '@/lib/server/errors';
import type { ProviderClient, ProviderDefinition } from '@/lib/providers/types';

export function createProviderClient(definition: ProviderDefinition, apiKey: string): ProviderClient {
  if (definition.kind !== 'openrouter') {
    throw new AppError('provider_unavailable', `Provider ${definition.id} is not available yet`, 503, 'This provider is not available in the current build.', false);
  }
  return new OpenRouterProviderAdapter(new OpenRouterClient(apiKey));
}
```

- [ ] **Step 5: Run adapter tests and existing OpenRouter regression tests**

Run: `npm test -- tests/openrouter-adapter.test.ts tests/video-poll-flow.test.ts tests/video-contract.test.ts tests/video-download-strategy.test.ts`
Expected: adapter tests PASS. Existing service tests may still fail because Task 5 has not replaced direct `OpenRouterClient` usage; record those failures and do not weaken the tests.

---

### Task 5: Resolve provider contexts in the service and pin video jobs

**Files:**
- Modify: `src/lib/server/service.ts`
- Modify: `src/lib/server/errors.ts`
- Test: `tests/provider-service.test.ts`

**Interfaces:**
- Consumes: registry, adapter factory, provider-scoped repositories, versioned credential store, and provider snapshot types.
- Produces: `getAllCapabilities(forceRefresh?, providerId?)`, `getCapabilities(modelId, context?)`, `syncModels(trigger, providerId?)`, `getLastSync(providerId?)`, `autoSyncIfStale(providerId?)`, `validateApiKey(providerId?)`, and provider-pinned generation/job behavior.

- [ ] **Step 1: Write failing provider-pinning tests**

```ts
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  activeProviderId: 'openrouter',
  createVideoJob: vi.fn(),
  getVideoJob: vi.fn(),
  getApiKey: vi.fn(),
}));

vi.mock('@/lib/providers/registry', () => ({
  OPENROUTER_PROVIDER: {
    id: 'openrouter',
    name: 'OpenRouter',
    kind: 'openrouter',
    baseUrl: 'https://openrouter.ai/api/v1',
    builtIn: true,
    logo: '/providers/openrouter.svg',
    videoContract: 'openrouter',
    configVersion: 1,
  },
  getProviderDefinition: (id: string) => {
    if (id === 'openrouter') {
      return {
        id: 'openrouter',
        name: 'OpenRouter',
        kind: 'openrouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        builtIn: true,
        logo: '/providers/openrouter.svg',
        videoContract: 'openrouter',
        configVersion: 1,
      };
    }
    if (id === 'apx24') {
      return {
        id: 'apx24',
        name: 'APX24',
        kind: 'apx24',
        baseUrl: 'https://api.apx24.ir/v1',
        builtIn: true,
        logo: '/providers/apx24.webp',
        videoContract: 'apx',
        configVersion: 1,
      };
    }
    return undefined;
  },
}));

vi.mock('@/lib/server/db', () => {
  const rows = new Map<string, Record<string, unknown>>();
  let seq = 0;
  const repo = () => ({
    create: (data: Record<string, unknown>) => {
      const row = { ...data, id: `row-${++seq}` };
      rows.set(row.id, row);
      return row;
    },
    get: (id: string) => rows.get(id),
    update: (id: string, patch: Record<string, unknown>) => {
      const row = rows.get(id);
      if (!row) return undefined;
      Object.assign(row, patch);
      return row;
    },
    list: () => [...rows.values()],
    active: () => [...rows.values()].filter((row) => row.status === 'queued' || row.status === 'processing'),
  });
  return {
    jobRepo: repo(),
    generationRepo: repo(),
    mediaRepo: repo(),
    usageRepo: { add: vi.fn() },
    promptHistoryRepo: { add: vi.fn() },
    settingsRepo: {
      get: () => ({
        activeProviderId: mocks.activeProviderId,
        providerPreferences: { openrouter: { assistantModel: 'vendor/assistant' } },
        pollingIntervalMs: 1000,
      }),
      update: vi.fn(),
    },
    providerModelCacheRepo: { get: vi.fn(), set: vi.fn(), clear: vi.fn() },
    providerSyncRepo: { get: vi.fn(), set: vi.fn() },
    providerEndpointsCacheRepo: { get: vi.fn(), set: vi.fn() },
    modelsCacheRepo: { get: vi.fn(), set: vi.fn() },
    imagesModelsCacheRepo: { get: vi.fn(), set: vi.fn() },
    videoModelsCacheRepo: { get: vi.fn(), set: vi.fn() },
    endpointsCacheRepo: { get: vi.fn(), set: vi.fn() },
    modelsSyncRepo: { get: vi.fn(), set: vi.fn() },
  };
});

vi.mock('@/lib/server/credentials', () => ({
  credentialStore: { getApiKey: mocks.getApiKey, getState: () => ({ status: 'configured' }), markValidated: vi.fn() },
}));

vi.mock('@/lib/providers/factory', () => ({
  createProviderClient: vi.fn(() => ({
    definition: { id: 'openrouter' },
    createVideoJob: mocks.createVideoJob,
    getVideoJob: mocks.getVideoJob,
  })),
}));

import { jobRepo } from '@/lib/server/db';
import { pollVideoJob } from '@/lib/server/service';

beforeEach(() => {
  vi.clearAllMocks();
  mocks.activeProviderId = 'openrouter';
  mocks.getApiKey.mockReturnValue('sk-or-test');
});

describe('video job provider pinning', () => {
  it('polls a legacy job as OpenRouter even when another provider is active', async () => {
    mocks.activeProviderId = 'apx24';
    const job = jobRepo.create({
      providerJobId: 'provider-job-1',
      type: 'text-to-video',
      mediaKind: 'video',
      model: 'vendor/video',
      prompt: 'a cat',
      settings: {},
      status: 'processing',
    });
    mocks.getVideoJob.mockResolvedValue({ status: 'processing', progress: 0.5 });

    const polled = await pollVideoJob(job.id);
    expect(polled.progress).toBe(0.5);
    expect(mocks.getApiKey).toHaveBeenCalledWith('openrouter');
  });

  it('uses the snapshot provider instead of the active provider', async () => {
    mocks.activeProviderId = 'openrouter';
    const job = jobRepo.create({
      providerId: 'apx24',
      providerSnapshot: {
        providerId: 'apx24',
        kind: 'apx24',
        baseUrl: 'https://api.apx24.ir/v1',
        configVersion: 1,
        videoContract: 'apx',
        model: 'kling-3.0',
      },
      providerJobId: 'apx-job-1',
      type: 'text-to-video',
      mediaKind: 'video',
      model: 'kling-3.0',
      prompt: 'a cat',
      settings: {},
      status: 'processing',
    });
    mocks.getVideoJob.mockResolvedValue({ status: 'queued' });

    await pollVideoJob(job.id);
    expect(mocks.getApiKey).toHaveBeenCalledWith('apx24');
  });
});
```

- [ ] **Step 2: Run provider service tests and verify they fail**

Run: `npm test -- tests/provider-service.test.ts`
Expected: FAIL because polling still uses the active global provider.

- [ ] **Step 3: Add provider context resolution**

At the top of `service.ts`, replace direct client construction with:

```ts
interface ProviderContext {
  definition: ProviderDefinition;
  client: ProviderClient;
  preferences: ProviderPreferences;
}

async function getProviderContext(providerId?: string, snapshot?: ProviderSnapshot): Promise<ProviderContext> {
  const settings = settingsRepo.get();
  const id = providerId ?? settings.activeProviderId;
  const registered = getProviderDefinition(id);
  if (!registered) {
    throw new AppError('provider_unavailable', `Unknown provider ${id}`, 400, 'The selected API provider is unavailable. Choose another provider in Settings → API.', false);
  }
  const definition: ProviderDefinition = snapshot
    ? {
        ...registered,
        kind: snapshot.kind,
        baseUrl: snapshot.baseUrl,
        configVersion: snapshot.configVersion,
        videoContract: snapshot.videoContract,
      }
    : registered;
  const apiKey = credentialStore.getApiKey(id);
  if (!isMockMode() && !apiKey) {
    throw new AppError('missing_api_key', `No API key configured for ${id}`, 401, 'The active provider has no API key. Add one in Settings → API.', false);
  }
  const client = isMockMode()
    ? new MockProviderAdapter(definition)
    : createProviderClient(definition, apiKey!);
  return {
    definition,
    client,
    preferences: settings.providerPreferences[id] ?? {},
  };
}

function snapshotFor(context: ProviderContext, model: string): ProviderSnapshot {
  return {
    providerId: context.definition.id,
    kind: context.definition.kind,
    baseUrl: context.definition.baseUrl,
    configVersion: context.definition.configVersion,
    videoContract: context.definition.videoContract,
    model,
  };
}
```

Remove `getClient()` and `provider()`. All new requests call `getProviderContext()` exactly once and pass that context through capability lookup and the billable operation.

- [ ] **Step 4: Move catalogs and sync metadata to provider-scoped caches**

Replace the three raw-cache read functions with one normalized catalog path:

```ts
async function getProviderCatalog(context: ProviderContext, forceRefresh = false): Promise<ProviderCatalog> {
  const cached = providerModelCacheRepo.get(context.definition.id, context.definition.configVersion);
  if (!forceRefresh && cached && Date.now() - new Date(cached.fetchedAt).getTime() < MODELS_CACHE_TTL_MS) {
    return { capabilities: cached.capabilities, counts: cached.counts };
  }
  const catalog = await context.client.loadCatalog();
  providerModelCacheRepo.set(context.definition.id, context.definition.configVersion, catalog);
  return catalog;
}
```

For `openrouter` only, if no provider-scoped cache exists, build a temporary catalog from the legacy `modelsCacheRepo`, `imagesModelsCacheRepo`, and `videoModelsCacheRepo` values using the existing parsers, then persist it through `providerModelCacheRepo`. Legacy endpoint entries remain a fallback for `providerEndpointsCacheRepo.get('openrouter', modelId)`.

Update exported functions:

```ts
getAllCapabilities(forceRefresh = false, providerId?: string)
getCapabilities(modelId: string, context?: ProviderContext)
syncModels(trigger: 'auto' | 'manual', providerId?: string)
getLastSync(providerId?: string)
autoSyncIfStale(providerId?: string)
```

`getLastSync()` and `autoSyncIfStale()` resolve `settingsRepo.get().activeProviderId` when no ID is supplied. `syncModels()` stores through `providerSyncRepo` and logs the provider ID, never the key.

- [ ] **Step 5: Route image generation and prompt enhancement through the context**

In `generateImage()`:

1. Resolve one active `ProviderContext`.
2. Resolve capabilities from that context.
3. Include `context.definition.id` in `imageRequestHash()` so identical prompts to different providers cannot be deduplicated together.
4. Pass the context into `generateImageInner()`.
5. Replace all `getClient()`/`mockProvider` branches with `context.client.generateImage(caps.id, body, caps.isDedicatedImageModel ? 'images' : 'chat')`.

In `enhancePrompt()`:

1. Resolve the active context.
2. Use `context.preferences.assistantModel`, falling back to `DEFAULT_SETTINGS.assistantModel`.
3. Call `context.client.completeText()`.
4. Keep the existing mock shortcut.

- [ ] **Step 6: Capture and reuse provider snapshots for video jobs**

In `createVideoJob()`:

1. Resolve one active context before capability lookup.
2. Use that context for capability lookup and `createVideoJob()`.
3. Add `providerId: context.definition.id` and `providerSnapshot: snapshotFor(context, caps.id)` to `jobRepo.create()`.

Add job context resolution:

```ts
async function getJobProviderContext(job: GenerationJob): Promise<ProviderContext> {
  const snapshot = job.providerSnapshot ?? {
    providerId: job.providerId ?? 'openrouter',
    kind: 'openrouter' as const,
    baseUrl: OPENROUTER_PROVIDER.baseUrl,
    configVersion: OPENROUTER_PROVIDER.configVersion,
    videoContract: 'openrouter' as const,
    model: job.model,
  };
  return getProviderContext(snapshot.providerId, snapshot);
}
```

Use `getJobProviderContext(job)` in `pollVideoJob()` and `retryVideoJob()`. Replace direct `new OpenRouterClient(...)` download calls with the resolved context client. Pass `job.providerSnapshot?.model ?? job.model` to `getVideoJob()` and `downloadVideoContent()` so future adapters can include model-aware query parameters.

If the snapshot provider no longer exists or its key is missing, mark the job failed with:

```ts
{
  code: 'job_provider_unavailable',
  message: `Provider ${snapshot.providerId} is unavailable for job ${job.id}`,
  userMessage: 'This job’s original API provider or key is no longer available. Reconnect that provider in Settings → API before retrying.',
  retryable: false,
}
```

Do not fall back to the active provider. In `pollVideoJob()`, catch `missing_api_key` and `provider_unavailable`, persist the error above on the job and its generation, and return the failed job. In `retryVideoJob()`, persist the same actionable error before rethrowing.

- [ ] **Step 7: Make API-key validation provider-aware**

Replace `validateApiKey()` with:

```ts
export async function validateApiKey(providerId?: string): Promise<{ valid: boolean; label?: string }> {
  if (isMockMode()) return { valid: true, label: 'mock' };
  const id = providerId ?? settingsRepo.get().activeProviderId;
  if (credentialStore.getState(id).status === 'not-configured') return { valid: false };
  const context = await getProviderContext(id);
  const result = await context.client.validateApiKey();
  if (result.valid) credentialStore.markValidated(context.definition.id);
  return { valid: result.valid, label: result.label };
}
```

In `src/lib/server/errors.ts`, replace OpenRouter-specific user messages for `invalid_api_key`, `insufficient_credits`, and `missing_api_key` with provider-neutral wording. Keep OpenRouter’s credits URL only in OpenRouter-specific handling if needed later; Phase 1 must not tell APX24 users to visit OpenRouter.

- [ ] **Step 8: Update existing service test mocks**

Update `tests/video-poll-flow.test.ts` and any other service tests to:

- Mock `providerModelCacheRepo`, `providerSyncRepo`, and `providerEndpointsCacheRepo`.
- Provide `credentialStore.getApiKey(providerId)` and `markValidated(providerId)`.
- Return complete default settings including `activeProviderId: 'openrouter'` and `providerPreferences: {}`.
- Keep all existing OpenRouter contract assertions unchanged.

- [ ] **Step 9: Run provider and OpenRouter regression tests**

Run: `npm test -- tests/provider-service.test.ts tests/video-poll-flow.test.ts tests/video-contract.test.ts tests/video-download-strategy.test.ts tests/cost-safety.test.ts`
Expected: PASS. No test may assert cross-provider fallback or active-provider polling.

---

### Task 6: Expose provider-aware APIs and typed client methods

**Files:**
- Modify: `src/lib/validation/schemas.ts`
- Create: `src/app/api/providers/route.ts`
- Modify: `src/app/api/settings/route.ts`
- Modify: `src/app/api/apikey/route.ts`
- Modify: `src/app/api/models/route.ts`
- Modify: `src/app/api/models/sync/route.ts`
- Modify: `src/lib/client/api.ts`
- Test: `tests/provider-api.test.ts`
- Test: `tests/validation.test.ts`

**Interfaces:**
- Consumes: registry, settings repo, credential store, provider-aware service functions.
- Produces: `GET /api/providers`, provider-scoped key methods, provider-aware settings patch, and `providerId` in model responses.

- [ ] **Step 1: Add failing validation tests**

Append to `tests/validation.test.ts`:

```ts
describe('provider-aware settings and keys', () => {
  it('accepts an active provider and per-provider preferences', () => {
    const result = settingsPatchSchema.safeParse({
      activeProviderId: 'openrouter',
      providerPreferences: {
        openrouter: { defaultImageModel: 'vendor/image', assistantModel: 'vendor/assistant' },
      },
    });
    expect(result.success).toBe(true);
  });

  it('rejects malformed provider IDs', () => {
    expect(settingsPatchSchema.safeParse({ activeProviderId: '../openrouter' }).success).toBe(false);
    expect(apiKeySetSchema.safeParse({ providerId: 'OpenRouter', apiKey: 'sk-or-valid-key' }).success).toBe(false);
  });

  it('accepts a provider-scoped API key', () => {
    expect(apiKeySetSchema.safeParse({ providerId: 'openrouter', apiKey: 'sk-or-valid-key' }).success).toBe(true);
  });
});
```

Update the import to include `apiKeySetSchema`.

- [ ] **Step 2: Run validation tests and verify they fail**

Run: `npm test -- tests/validation.test.ts`
Expected: FAIL because the schemas do not yet accept provider fields.

- [ ] **Step 3: Extend Zod schemas**

Add:

```ts
const providerIdSchema = z.string().regex(/^[a-z0-9][a-z0-9-]{0,63}$/);
const providerPreferencesSchema = z.object({
  defaultImageModel: z.string().max(200).optional(),
  defaultVideoModel: z.string().max(200).optional(),
  assistantModel: z.string().max(200).optional(),
});

export const apiKeySetSchema = z.object({
  providerId: providerIdSchema.optional(),
  apiKey: z.string().min(10).max(300),
});
```

Add to `settingsPatchSchema`:

```ts
activeProviderId: providerIdSchema.optional(),
providerPreferences: z.record(providerPreferencesSchema).optional(),
```

- [ ] **Step 4: Add provider-list endpoint and tests**

Create `src/app/api/providers/route.ts`:

```ts
import { listProviderDefinitions } from '@/lib/providers/registry';
import { settingsRepo } from '@/lib/server/db';
import { credentialStore } from '@/lib/server/credentials';
import { jsonOk, withApiHandler } from '@/lib/server/api-helpers';
import { isMockMode } from '@/lib/server/paths';

export const dynamic = 'force-dynamic';

export async function GET() {
  return withApiHandler(async () => {
    const activeProviderId = settingsRepo.get().activeProviderId;
    const providers = listProviderDefinitions().map((provider) => ({
      ...provider,
      active: provider.id === activeProviderId,
      keyState: isMockMode()
        ? { status: 'configured' as const, hint: 'mock' }
        : credentialStore.getState(provider.id),
    }));
    return jsonOk({ providers, activeProviderId, mockMode: isMockMode() });
  });
}
```

Add `tests/provider-api.test.ts` using direct route invocation:

```ts
import { GET } from '@/app/api/providers/route';

it('returns masked provider state and never a key', async () => {
  const response = await GET();
  const body = await response.json();
  expect(body.providers[0].id).toBe('openrouter');
  expect(body.providers[0].keyState).not.toHaveProperty('apiKey');
  expect(JSON.stringify(body)).not.toContain('sk-or-');
});
```

Mock the settings/credential modules so the test does not read real user data.

- [ ] **Step 5: Make settings PATCH provider-aware**

In `src/app/api/settings/route.ts`:

1. Parse with `settingsPatchSchema`.
2. If `activeProviderId` is present, verify `getProviderDefinition()` exists.
3. Merge preferences instead of replacing the whole map:

```ts
const current = settingsRepo.get();
const providerPreferences = patch.providerPreferences
  ? { ...current.providerPreferences, ...patch.providerPreferences }
  : current.providerPreferences;
const settings = settingsRepo.update({ ...patch, providerPreferences });
```

4. Return the updated settings.

- [ ] **Step 6: Make API-key routes provider-scoped**

In `src/app/api/apikey/route.ts`, resolve the provider ID for every method:

```ts
function requestedProviderId(request: Request): string {
  const fromQuery = new URL(request.url).searchParams.get('providerId');
  return fromQuery ?? settingsRepo.get().activeProviderId;
}
```

- `GET`: `credentialStore.getState(requestedProviderId(request))`.
- `POST`: read `providerId` from the validated body, default to active, validate the provider exists, then `setApiKey(providerId, apiKey)`.
- `PUT`: call `validateApiKey(requestedProviderId(request))`.
- `DELETE`: call `removeApiKey(requestedProviderId(request))`.

Never accept a client-supplied Base URL or key for a different provider. Log only the provider ID and masked hint.

- [ ] **Step 7: Include provider identity in model responses**

In `/api/models`, resolve the active provider ID once and pass it to `autoSyncIfStale()`, `getAllCapabilities()`, and `getLastSync()`. Return:

```ts
{
  providerId,
  mockMode,
  fetchedAt,
  lastSync,
  count,
  capabilities,
}
```

In `/api/models/sync`, resolve the active provider ID and pass it to `syncModels()` and `getLastSync()` for both POST and GET.

- [ ] **Step 8: Update the typed client API**

In `src/lib/client/api.ts`:

```ts
getProviders: () => request<{
  providers: ProviderSummary[];
  activeProviderId: string;
  mockMode: boolean;
}>('/api/providers'),

getApiKeyState: (providerId: string) =>
  request<{ state: ApiKeyState; mockMode: boolean }>(`/api/apikey?providerId=${encodeURIComponent(providerId)}`),

setApiKey: (providerId: string, apiKey: string) =>
  request<{ state: ApiKeyState }>('/api/apikey', {
    method: 'POST',
    body: JSON.stringify({ providerId, apiKey }),
  }),

validateApiKey: (providerId: string) =>
  request<{ valid: boolean; label?: string }>(`/api/apikey?providerId=${encodeURIComponent(providerId)}`, { method: 'PUT' }),

removeApiKey: (providerId: string) =>
  request<{ state: ApiKeyState }>(`/api/apikey?providerId=${encodeURIComponent(providerId)}`, { method: 'DELETE' }),
```

Add `providerId: string` to the `getModels()` response type. Existing generation methods remain unchanged because the server resolves the active provider.

- [ ] **Step 9: Run API/schema tests and typecheck**

Run: `npm test -- tests/provider-api.test.ts tests/validation.test.ts && npm run typecheck`
Expected: PASS. Any remaining type errors must be provider-related UI call sites addressed in Task 7.

---

### Task 7: Add provider-scoped Settings, Create, and Models behavior

**Files:**
- Create: `public/providers/openrouter.svg`
- Modify: `src/app/settings/page.tsx`
- Modify: `src/app/create/page.tsx`
- Modify: `src/app/models/page.tsx`
- Modify: `src/components/create/model-selector.tsx`
- Modify: `src/lib/i18n/dictionaries.ts`
- Test: `tests/e2e/app.spec.ts`

**Interfaces:**
- Consumes: `api.getProviders()`, provider-scoped key methods, `activeProviderId`, and `providerPreferences`.
- Produces: single-active provider card UI, isolated key state, restored model selections, provider-scoped query keys, and generic provider copy.

- [ ] **Step 1: Bundle the official OpenRouter logo**

Run:

```bash
mkdir -p public/providers
curl -fsSL https://openrouter.ai/brand/v2/openrouter-dark.svg -o public/providers/openrouter.svg
```

Verify the file starts with SVG markup and contains no external script or remote image dependency.

- [ ] **Step 2: Replace the global API-key panel with provider cards**

In `src/app/settings/page.tsx`:

1. Add `const { data: providersData } = useQuery({ queryKey: ['providers'], queryFn: () => api.getProviders() });`.
2. Derive `activeProviderId` from settings and `activeProvider` from `providersData.providers`.
3. Query key state with `['apikey', activeProviderId]` and `api.getApiKeyState(activeProviderId)`.
4. Render a radio group above the key form. Each card shows the local logo, provider name, Base URL, connected badge, and masked hint.
5. The active card uses `aria-checked`, visible focus styles, and primary border styling.
6. Clicking a different card calls `api.patchSettings({ activeProviderId })`.
7. On successful switch, invalidate `settings`, `providers`, `apikey`, `models`, and `capabilities` query prefixes, then refetch settings.
8. Scope Save/Validate/Remove mutations to `activeProviderId`.
9. Reset `apiKeyInput` whenever the active provider changes.
10. Keep the existing key form and badges, but replace OpenRouter-specific labels with generic provider labels.

Use this accessible card structure:

```tsx
<button
  type="button"
  role="radio"
  aria-checked={provider.active}
  onClick={() => patch({ activeProviderId: provider.id })}
  className={cn('flex w-full items-center gap-3 rounded-lg border p-3 text-left', provider.active ? 'border-primary bg-accent' : 'hover:bg-accent/40')}
>
  {/* eslint-disable-next-line @next/next/no-img-element */}
  <img src={provider.logo} alt="" className="h-8 w-8 object-contain" />
  <span className="min-w-0 flex-1">
    <span className="block font-medium">{provider.name}</span>
    <span className="block truncate text-xs text-muted-foreground">{provider.baseUrl}</span>
  </span>
  <Badge variant={provider.keyState.status === 'configured' ? 'success' : 'secondary'}>
    {provider.keyState.status === 'configured' ? t.settings.connected : t.settings.notConnected}
  </Badge>
</button>
```

- [ ] **Step 3: Make assistant and model-sync settings provider-aware**

In the Generation section, replace `local.assistantModel` with:

```ts
const assistantModel = local.providerPreferences[local.activeProviderId]?.assistantModel ?? DEFAULT_SETTINGS.assistantModel;
```

On change, patch only the active provider entry:

```ts
patch({
  providerPreferences: {
    [local.activeProviderId]: {
      ...local.providerPreferences[local.activeProviderId],
      assistantModel: e.target.value,
    },
  },
});
```

In `ModelsSyncPanel`, query settings first and use `['models', activeProviderId]`. Replace “sync from OpenRouter” with “sync from the active provider”. Invalidate `['models', activeProviderId]` after sync.

- [ ] **Step 4: Scope Create and Models queries and restore selections**

In `src/app/create/page.tsx`:

1. Query settings before models.
2. Derive `providerId = settingsData?.settings.activeProviderId`.
3. Use `queryKey: ['models', providerId]` and `enabled: Boolean(providerId)`.
4. Use `queryKey: ['apikey', providerId]` and `api.getApiKeyState(providerId!)` when enabled.
5. Compute the preferred model from `settings.providerPreferences[providerId]` instead of flat settings.
6. Pass `providerId` to `ModelSelector`.
7. When `modelId` changes and the model exists in the active catalog, save it to the active provider preference:

```ts
const preferenceKey = type === 'text-to-image' || type === 'image-to-image'
  ? 'defaultImageModel'
  : 'defaultVideoModel';

void api.patchSettings({
  providerPreferences: {
    [providerId]: {
      ...settingsData.settings.providerPreferences[providerId],
      [preferenceKey]: modelId,
    },
  },
}).then(() => queryClient.invalidateQueries({ queryKey: ['settings'] }));
```

Do not save a model ID from a previous provider after a switch; clear `modelId` when `providerId` changes and let the capability-driven auto-selection choose the saved preference or first capable model.

In `src/app/models/page.tsx`, query settings and use `['models', activeProviderId]`; refresh only that provider’s query.

In `src/components/create/model-selector.tsx`, add a required `providerId: string` prop and use `['models', providerId]`.

- [ ] **Step 5: Add generic English and Persian strings**

In `src/lib/i18n/dictionaries.ts`, add keys for:

- `providers.title`
- `providers.description`
- `providers.active`
- `providers.apiKey`
- `providers.baseUrl`
- `providers.switch`
- `providers.preferences`

English examples:

```ts
providers: {
  title: 'API providers',
  description: 'Only one provider is active for new requests. Each provider keeps its own key, models, and preferences.',
  active: 'Active',
  apiKey: 'API key',
  baseUrl: 'Base URL',
  switch: 'Use this provider',
  preferences: 'Model preferences are saved separately for each provider.',
},
```

Persian examples:

```ts
providers: {
  title: 'ارائه‌دهندگان API',
  description: 'فقط یک ارائه‌دهنده برای درخواست‌های جدید فعال است. کلید، مدل‌ها و تنظیمات هر ارائه‌دهنده جداگانه نگهداری می‌شوند.',
  active: 'فعال',
  apiKey: 'کلید API',
  baseUrl: 'آدرس پایه',
  switch: 'استفاده از این ارائه‌دهنده',
  preferences: 'انتخاب مدل‌ها برای هر ارائه‌دهنده جداگانه ذخیره می‌شود.',
},
```

Update `create.apiKeyRequired` to “Configure the active provider’s API key in Settings to generate.” and the equivalent Persian text.

- [ ] **Step 6: Update E2E coverage for provider-scoped settings**

In `tests/e2e/app.spec.ts`, replace the old assertion that only checks “OpenRouter API key” with:

```ts
test('settings shows one active provider and scoped key controls', async ({ page }) => {
  await page.goto('/settings');
  await page.getByRole('button', { name: 'API' }).click();
  await expect(page.getByRole('radio', { name: /OpenRouter/ })).toBeVisible();
  await expect(page.getByRole('radio', { name: /OpenRouter/ })).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('input[type="password"]')).toBeVisible();
});
```

Keep all existing mock generation and model-browser tests unchanged.

- [ ] **Step 7: Run UI unit tests and typecheck**

Run: `npm test -- tests/nested-interactive.test.tsx tests/paste-isolation.test.tsx && npm run typecheck`
Expected: PASS. No nested interactive controls may be introduced in provider cards.

---

### Task 8: Verify Phase 1 and stop for the user checkpoint

**Files:**
- No source changes unless verification finds a defect.

- [ ] **Step 1: Confirm dependencies and lockfile**

Run: `npm ci && git status --short`
Expected: dependencies install from `package-lock.json`; the lockfile has no unintended changes.

- [ ] **Step 2: Run the complete unit suite**

Run: `npm test`
Expected: all tests pass, including existing OpenRouter contract tests and new provider tests.

- [ ] **Step 3: Run static checks**

Run: `npm run typecheck && npm run lint`
Expected: both pass. Fix provider-related errors; do not suppress them with blanket disables.

- [ ] **Step 4: Run the production build**

Run: `npm run build`
Expected: build completes successfully.

- [ ] **Step 5: Run E2E tests in mock mode**

Run: `npm run test:e2e`
Expected: all Playwright tests pass without real credentials or billable calls.

- [ ] **Step 6: Perform the browser checkpoint**

Start: `npm run dev:mock`

Verify manually:

1. Settings → API shows the OpenRouter card with its bundled logo and exactly one active radio.
2. Saving a dummy key, validating it, and removing it affects only the active provider.
3. Models shows only mock/OpenRouter catalog data for the active provider.
4. Create restores the saved image/video model preference.
5. Prompt enhancement still works in mock mode.
6. Image generation and video polling still work in mock mode.
7. No page displays a raw API key.

- [ ] **Step 7: Review the final diff**

Run: `git diff --check && git status --short`
Expected: no whitespace errors; only planned files are changed. Do not commit unless explicitly requested.

- [ ] **Step 8: Stop and report the checkpoint**

Report:

- Provider foundation files added.
- Credential migration and cache isolation completed.
- OpenRouter regression results.
- Browser checkpoint results.
- Explicit note that APX24 and custom providers are not implemented yet.

Wait for the user to confirm Phase 1 works before writing or executing the APX24 plan.
