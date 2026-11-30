# Phase 3 Custom Providers and SSRF Hardening Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add persisted OpenAI-compatible custom providers with safe CRUD, exactly one active provider, isolated credentials/caches/preferences, pinned video jobs, and fail-closed SSRF-protected outbound requests.

**Architecture:** Keep `src/lib/providers/registry.ts` as the immutable built-in registry and add a server resolver that combines it with a custom-provider repository in `db.ts`; `db.ts` validates persisted settings against built-ins plus its own loaded custom records to avoid an import cycle. Inject a DNS-validating, address-pinning fetch implementation only into `openai-compatible` provider clients, leaving built-in OpenRouter/APX24 transport behavior unchanged.

**Tech Stack:** Next.js 15 App Router, React 19, TypeScript, Zod, TanStack Query v5, Node `dns/promises`, `http`, `https`, `net`, Vitest, Testing Library, Playwright.

**Spec:** `docs/superpowers/specs/2026-11-28-multi-provider-design.md`, especially Sections 3, 6.2, 7, 8, 10, and 14.

## Global Constraints

- Work only in `H:\Mediaforgenew-worktrees\provider-foundation` on `feat/provider-foundation`; do not merge, push, or copy changes to `H:\Mediaforgenew`.
- Do not create commits unless the user explicitly requests one.
- Do not make live provider or billable generation calls. Unit/API/E2E verification uses mocked transport/DNS, `MOCK_AI=true`, or loopback URLs that are never called.
- API keys remain server-side, encrypted at rest, masked in responses, absent from logs, and never copied into jobs.
- Exactly one provider is active for new requests. Never merge catalogs or fall back to another provider.
- `OPENROUTER_API_KEY` applies only to `openrouter`; `APX24_API_KEY` applies only to `apx24`.
- Legacy OpenRouter credentials, settings, caches, and jobs remain compatible.
- Built-in provider definitions are immutable. Custom IDs are server-generated as `custom_<uuid>`.
- Mock mode remains provider-independent and credential-free.
- Automated persistence tests use disposable `DATA_DIR` and `MEDIA_STORAGE_PATH` values and never real credentials.
- Custom URLs are HTTPS by default. Loopback HTTP is allowed only when `MEDIAFORGE_ALLOW_LOCAL_PROVIDERS=1`; that flag never permits private LAN, link-local, or metadata addresses.
- Every custom-provider request re-resolves DNS, rejects if any answer is unsafe, pins the socket to a validated address, preserves Host/TLS SNI, and rejects redirects.
- Unknown custom capability metadata defaults to chat-only. Video requires explicit APX24-compatible catalog metadata and is never inferred from a model name.
- Repository-wide `npm run lint` currently fails on the pre-existing missing `@typescript-eslint/no-explicit-any` rule definition. Record that baseline separately; do not repair unrelated lint configuration.

## File Structure

### New production files

- `src/lib/server/ssrf.ts` — custom Base URL normalization, address classification, DNS validation, and pinned safe fetch.
- `src/lib/server/provider-registry.ts` — dynamic built-in plus persisted custom provider resolution.
- `src/lib/server/custom-provider-service.ts` — custom create/update/delete lifecycle and cleanup.
- `src/app/api/providers/[id]/route.ts` — custom provider PATCH/DELETE endpoints.
- `public/providers/custom.svg` — generic custom-provider logo.

### Modified production files

- `src/lib/providers/types.ts` — custom record/input types, optional timestamps, fetch implementation type.
- `src/lib/server/db.ts` — custom-provider collection/repository and cycle-free active-provider validation.
- `src/lib/openrouter/client.ts` — injectable fetch used by authenticated requests and raw downloads.
- `src/lib/providers/openai-compatible-adapter.ts` — injected transport, generic custom labels, safe remote-image normalization, guarded video downloads.
- `src/lib/providers/factory.ts` — construct custom clients with `ssrfSafeFetch`.
- `src/lib/validation/schemas.ts` — custom-provider create/patch/params schemas.
- `src/app/api/providers/route.ts` — dynamic listing and custom creation.
- `src/app/api/settings/route.ts`, `src/app/api/apikey/route.ts`, `src/app/api/health/route.ts`, `src/lib/server/api-helpers.ts`, `src/lib/server/service.ts` — use the dynamic resolver.
- `src/lib/client/api.ts` — typed custom CRUD methods.
- `src/app/settings/page.tsx` — custom-provider form, edit/delete controls, cache invalidation.
- `src/lib/i18n/dictionaries.ts` — English/Persian custom-provider copy.
- `.env.example` — document `MEDIAFORGE_ALLOW_LOCAL_PROVIDERS`.
- `playwright.config.ts` — enable loopback-provider validation only for the isolated mock E2E server.

### Test files

- `tests/ssrf-url.test.ts`
- `tests/ssrf-fetch.test.ts`
- `tests/custom-provider-persistence.test.ts`
- `tests/dynamic-provider-registry.test.ts`
- `tests/custom-provider-service.test.ts`
- `tests/custom-provider-api.test.ts`
- `tests/custom-provider-adapter.test.ts`
- `tests/provider-factory.test.ts`
- `tests/provider-client-api.test.ts` (extend)
- `tests/provider-service.test.ts` (extend)
- `tests/custom-provider-settings.test.tsx`
- `tests/e2e/app.spec.ts` (extend)
- Existing provider API tests that mock the registry path (update mocks).

---

### Task 1: URL normalization and address classification

**Files:**
- Create: `src/lib/server/ssrf.ts`
- Test: `tests/ssrf-url.test.ts`

**Interfaces:**
- Consumes: Node `dns/promises.lookup`, `node:net.isIP`, `AppError`.
- Produces:
  - `normalizeCustomBaseUrl(raw: string, env?: NodeJS.ProcessEnv): string`
  - `appendProviderPath(baseUrl: string, path: string): string`
  - `isPublicIpAddress(address: string): boolean`
  - `isLoopbackIpAddress(address: string): boolean`
  - `resolveSafeAddresses(hostname: string, env?: NodeJS.ProcessEnv): Promise<string[]>`
  - `validateCustomBaseUrl(raw: string, env?: NodeJS.ProcessEnv): Promise<string>`

- [ ] **Step 1: Write failing URL/address tests**

Cover normalization and rejection with table-driven tests:

```ts
import { describe, expect, it } from 'vitest';
import {
  appendProviderPath,
  isPublicIpAddress,
  normalizeCustomBaseUrl,
} from '@/lib/server/ssrf';

describe('custom provider Base URL normalization', () => {
  it.each([
    ['https://api.example.com', 'https://api.example.com/v1'],
    ['https://api.example.com/', 'https://api.example.com/v1'],
    ['https://api.example.com/v1/', 'https://api.example.com/v1'],
    ['https://api.example.com/v1/v1/', 'https://api.example.com/v1'],
    ['https://api.example.com/custom/v1', 'https://api.example.com/custom/v1'],
  ])('normalizes %s', (raw, expected) => {
    expect(normalizeCustomBaseUrl(raw, {})).toBe(expected);
  });

  it.each([
    'http://api.example.com/v1',
    'file:///etc/passwd',
    'https://user:pass@api.example.com/v1',
    'https://api.example.com/v1?key=secret',
    'https://api.example.com/v1#fragment',
    'https://api example.com/v1',
    'not a url',
  ])('rejects %s', (raw) => {
    expect(() => normalizeCustomBaseUrl(raw, {})).toThrow(
      expect.objectContaining({ code: 'unsafe_provider_url' }),
    );
  });

  it('allows loopback HTTP only with the explicit local flag', () => {
    expect(() => normalizeCustomBaseUrl('http://127.0.0.1:8080/v1', {})).toThrow();
    expect(
      normalizeCustomBaseUrl('http://127.0.0.1:8080/v1', {
        MEDIAFORGE_ALLOW_LOCAL_PROVIDERS: '1',
      }),
    ).toBe('http://127.0.0.1:8080/v1');
  });

  it('appends standard endpoints without duplicating /v1', () => {
    expect(appendProviderPath('https://api.example.com/v1', '/models')).toBe(
      'https://api.example.com/v1/models',
    );
  });
});

describe('IP classification', () => {
  it.each([
    '0.0.0.0', '10.0.0.1', '100.64.0.1', '127.0.0.1', '169.254.169.254',
    '172.16.0.1', '192.0.0.1', '192.0.2.1', '192.88.99.1', '192.168.1.1',
    '198.18.0.1', '198.51.100.1', '203.0.113.1', '224.0.0.1', '255.255.255.255',
    '::', '::1', '::ffff:127.0.0.1', 'fc00::1', 'fe80::1', 'ff02::1',
    '2001:db8::1', '2001:2::1', '3fff::1',
  ])('blocks non-public address %s', (address) => {
    expect(isPublicIpAddress(address)).toBe(false);
  });

  it.each(['8.8.8.8', '1.1.1.1', '93.184.216.34', '2606:4700:4700::1111'])(
    'allows public address %s',
    (address) => {
      expect(isPublicIpAddress(address)).toBe(true);
    },
  );
});
```

- [ ] **Step 2: Run the test and verify RED**

Run: `npm test -- tests/ssrf-url.test.ts`
Expected: FAIL because `@/lib/server/ssrf` does not exist.

- [ ] **Step 3: Implement URL and IP primitives**

Implement a fail-closed classifier. IPv4 is parsed to a 32-bit integer and checked against these blocked CIDRs: `0.0.0.0/8`, `10.0.0.0/8`, `100.64.0.0/10`, `127.0.0.0/8`, `169.254.0.0/16`, `172.16.0.0/12`, `192.0.0.0/24`, `192.0.2.0/24`, `192.88.99.0/24`, `192.168.0.0/16`, `198.18.0.0/15`, `198.51.100.0/24`, `203.0.113.0/24`, `224.0.0.0/4`, and `240.0.0.0/4`.

For IPv6, reject IPv4-mapped addresses by classifying the embedded IPv4 address. Allow only global unicast `2000::/3`, while explicitly blocking `2001:db8::/32`, `2001:2::/48`, `2001:10::/28`, `2001:20::/28`, `3fff::/20`, and `5f00::/16`. This rejects `::`, `::1`, ULA, link-local, multicast, and all non-unicast/special-use forms.

Use one error constructor for safe client wording:

```ts
function unsafeUrl(message: string): AppError {
  return new AppError(
    'unsafe_provider_url',
    message,
    400,
    'This provider URL is not allowed. Use a public HTTPS API endpoint.',
    false,
  );
}
```

`normalizeCustomBaseUrl` must reject literal whitespace, malformed URLs, credentials, query strings, fragments, and non-HTTPS protocols. When the local flag is exactly `1`, HTTP may proceed to DNS validation. Normalize the path to a single terminal `/v1`:

```ts
let pathname = url.pathname.replace(/\/+$/, '');
while (pathname.endsWith('/v1/v1')) pathname = pathname.slice(0, -3);
if (!pathname.endsWith('/v1')) pathname = `${pathname}/v1`;
return `${url.origin}${pathname}`;
```

`appendProviderPath` parses the normalized base, removes trailing slashes, appends `/v1` only when absent, and returns the endpoint URL. `resolveSafeAddresses` uses `lookup(hostname, { all: true, verbatim: true })`, rejects empty answers, and requires every answer to be public. With the local flag it may accept only an all-loopback answer set; mixed loopback/public or loopback/private sets remain rejected. DNS errors become `unsafe_provider_url` without exposing resolved IPs in `userMessage`.

- [ ] **Step 4: Add DNS validation tests and verify GREEN**

Add a `node:dns/promises` mock covering all-public answers, mixed public/private answers, all-loopback local mode, private answers in local mode, empty answers, and DNS failure. Assert `validateCustomBaseUrl` returns the normalized URL only for allowed sets.

Run: `npm test -- tests/ssrf-url.test.ts`
Expected: PASS.

---

### Task 2: DNS-pinned safe fetch and redirect rejection

**Files:**
- Create: `src/lib/server/ssrf.ts` (extend)
- Test: `tests/ssrf-fetch.test.ts`
- Modify: `src/lib/providers/types.ts`

**Interfaces:**
- Consumes: Task 1 URL/address functions, `AppError`.
- Produces:
  - `export type FetchImplementation = (input: string | URL, init?: RequestInit) => Promise<Response>`
  - `export const ssrfSafeFetch: FetchImplementation`

- [ ] **Step 1: Write failing transport tests**

Mock `node:dns/promises` and `node:https`/`node:http`. Assert behavior at the transport boundary:

```ts
it('pins the connection to the validated address while preserving Host and SNI', async () => {
  lookupMock.mockResolvedValue([{ address: '93.184.216.34', family: 4 }]);
  requestMock.mockImplementation((_url, options, callback) => {
    expect(options).toMatchObject({
      hostname: '93.184.216.34',
      servername: 'api.example.com',
      path: '/v1/models',
    });
    expect(new Headers(options.headers).get('host')).toBe('api.example.com');
    const response = new EventEmitter() as IncomingMessage;
    response.statusCode = 200;
    response.headers = { 'content-type': 'application/json' };
    response.destroy = vi.fn();
    queueMicrotask(() => {
      callback(response);
      response.emit('data', Buffer.from('{"data":[]}'));
      response.emit('end');
    });
    return { on: vi.fn(), destroy: vi.fn() } as unknown as ClientRequest;
  });

  const response = await ssrfSafeFetch('https://api.example.com/v1/models');
  expect(await response.json()).toEqual({ data: [] });
});
```

Also test: DNS is queried again on every call; a second call with changed DNS uses the new validated address; a private answer prevents `request` from being called; HTTP uses `http.request` only in all-loopback local mode; `302`, `307`, and `308` reject with `provider_redirect_blocked`; an Authorization header is present only on the original request; request errors map to `network_error`; and response bytes/status/headers are preserved.

- [ ] **Step 2: Run the test and verify RED**

Run: `npm test -- tests/ssrf-fetch.test.ts`
Expected: FAIL because `ssrfSafeFetch` and `FetchImplementation` do not exist.

- [ ] **Step 3: Implement pinned HTTP(S) requests**

Add the shared type to `src/lib/providers/types.ts`:

```ts
export type FetchImplementation = (
  input: string | URL,
  init?: RequestInit,
) => Promise<Response>;
```

`ssrfSafeFetch` must:

1. Accept only absolute HTTP(S) string/URL inputs; reject userinfo, fragments, and literal whitespace. Signed media URLs may contain query strings.
2. Resolve and validate all addresses through `resolveSafeAddresses`; select the first validated address.
3. Convert `HeadersInit` with `new Headers(init.headers)` and set `host` to the original URL authority.
4. Call `https.request` or `http.request` with `hostname` set to the pinned address, `servername` set to the original hostname for TLS, `path` set to pathname plus search, and the original method/headers/body/signal.
5. Never follow redirects. Reject every 300–399 status with `provider_redirect_blocked` before returning a `Response`.
6. Buffer the response and return `new Response(body, { status, statusText, headers })`; use a null body for `HEAD`, `204`, and `304`.
7. Support the string/Buffer/URLSearchParams bodies used by this codebase; reject unsupported body forms rather than silently dropping them.
8. Map abort failures to `AppError.timeout` and other transport failures to `AppError.network`.

- [ ] **Step 4: Run transport tests and verify GREEN**

Run: `npm test -- tests/ssrf-fetch.test.ts tests/ssrf-url.test.ts`
Expected: PASS.

---

### Task 3: Custom persistence and cycle-free dynamic registry

**Files:**
- Modify: `src/lib/providers/types.ts`
- Modify: `src/lib/server/db.ts`
- Create: `src/lib/server/provider-registry.ts`
- Create: `public/providers/custom.svg`
- Test: `tests/custom-provider-persistence.test.ts`
- Test: `tests/dynamic-provider-registry.test.ts`

**Interfaces:**
- Consumes: Existing atomic JSON persistence and immutable built-in registry.
- Produces:
  - `CustomProviderRecord`, `CustomProviderInput`, `CustomProviderPatch` shared types.
  - `customProviderRepo.list/get/create/update/delete`.
  - Dynamic `getProviderDefinition(id)` and `listProviderDefinitions()` from `src/lib/server/provider-registry.ts`.

- [ ] **Step 1: Write failing persistence/registry tests**

Use `mkdtempSync`, set `DATA_DIR`/`MEDIA_STORAGE_PATH` before repository access, and call `_resetDbCacheForTests()` between cases.

```ts
it('persists a server-generated custom ID and increments configVersion only for Base URL edits', () => {
  const created = customProviderRepo.create({
    name: 'Local AI',
    baseUrl: 'https://api.example.com/v1',
  });
  expect(created.id).toMatch(/^custom_[0-9a-f-]{36}$/);
  expect(created.configVersion).toBe(1);

  const renamed = customProviderRepo.update(created.id, { name: 'Renamed AI' });
  expect(renamed?.configVersion).toBe(1);

  const moved = customProviderRepo.update(created.id, {
    baseUrl: 'https://new.example.com/v1',
  });
  expect(moved?.configVersion).toBe(2);
});
```

Add tests for: reload persistence; missing custom collection migration; malformed custom records ignored; an active custom ID surviving reload; a deleted/stale active custom ID repaired to `openrouter`; immutable built-ins; custom definition shape (`kind: 'openai-compatible'`, `builtIn: false`, generic logo, `videoContract: 'apx'` as the adapter contract while catalog capability gating still controls exposure); and no `db.ts` ↔ dynamic registry import cycle.

- [ ] **Step 2: Run tests and verify RED**

Run: `npm test -- tests/custom-provider-persistence.test.ts tests/dynamic-provider-registry.test.ts`
Expected: FAIL because the new types/repository/resolver do not exist.

- [ ] **Step 3: Implement persistence and resolver**

Add shared types:

```ts
export interface CustomProviderRecord {
  id: string;
  name: string;
  baseUrl: string;
  configVersion: number;
  createdAt: string;
  updatedAt: string;
}

export interface CustomProviderInput {
  name: string;
  baseUrl: string;
}

export interface CustomProviderPatch {
  name?: string;
  baseUrl?: string;
}
```

Add optional `createdAt`/`updatedAt` to `ProviderDefinition` so summaries can expose safe timestamps. Add `customProviders: CustomProviderRecord[]` to `DbShape` and `EMPTY_DB`.

In `db.ts`, keep importing only the pure built-in `getProviderDefinition`. During `load()`, sanitize `parsed.customProviders`, then validate `legacy.activeProviderId` against either a built-in or one of those loaded custom records. Include missing `customProviders` and repaired active IDs in migration persistence.

Implement `customProviderRepo` with `randomUUID()` IDs, trimmed names, ISO timestamps, and version increments only when the normalized Base URL changes. Do not store credentials in this collection.

Create `src/lib/server/provider-registry.ts`:

```ts
import {
  getProviderDefinition as getBuiltIn,
  listProviderDefinitions as listBuiltIns,
} from '@/lib/providers/registry';
import { customProviderRepo } from '@/lib/server/db';
import type { CustomProviderRecord, ProviderDefinition } from '@/lib/providers/types';

function customDefinition(record: CustomProviderRecord): ProviderDefinition {
  return {
    id: record.id,
    name: record.name,
    kind: 'openai-compatible',
    baseUrl: record.baseUrl,
    builtIn: false,
    logo: '/providers/custom.svg',
    videoContract: 'apx',
    configVersion: record.configVersion,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
  };
}

export function getProviderDefinition(id: string): ProviderDefinition | undefined {
  return getBuiltIn(id) ?? customDefinitionOrUndefined(customProviderRepo.get(id));
}

export function listProviderDefinitions(): ProviderDefinition[] {
  return [...listBuiltIns(), ...customProviderRepo.list().map(customDefinition)];
}
```

Add a small generic SVG at `public/providers/custom.svg` using currentColor-compatible neutral strokes and no external assets.

- [ ] **Step 4: Run tests and verify GREEN**

Run: `npm test -- tests/custom-provider-persistence.test.ts tests/dynamic-provider-registry.test.ts tests/provider-registry.test.ts`
Expected: PASS.

---

### Task 4: Lifecycle service, CRUD APIs, and typed client

**Files:**
- Create: `src/lib/server/custom-provider-service.ts`
- Modify: `src/lib/validation/schemas.ts`
- Modify: `src/app/api/providers/route.ts`
- Create: `src/app/api/providers/[id]/route.ts`
- Modify: `src/lib/client/api.ts`
- Modify: `src/app/api/settings/route.ts`, `src/app/api/apikey/route.ts`, `src/app/api/health/route.ts`, `src/lib/server/api-helpers.ts`, `src/lib/server/service.ts`
- Modify: existing provider API test mocks to target `@/lib/server/provider-registry`
- Test: `tests/custom-provider-service.test.ts`
- Test: `tests/custom-provider-api.test.ts`
- Test: `tests/provider-client-api.test.ts` (extend)

**Interfaces:**
- Consumes: Task 1 `validateCustomBaseUrl`, Task 3 repository/resolver, credential/cache/settings/job repositories.
- Produces:
  - `createCustomProvider(input: CustomProviderInput): Promise<ProviderDefinition>`
  - `updateCustomProvider(id: string, patch: CustomProviderPatch): Promise<ProviderDefinition>`
  - `deleteCustomProvider(id: string): Promise<void>`
  - Client `createCustomProvider`, `updateCustomProvider`, `deleteCustomProvider`.

- [ ] **Step 1: Write failing lifecycle/API/client tests**

Lifecycle tests assert:

- Built-in update/delete rejects with `immutable_provider` and never mutates storage.
- Unknown update/delete returns `not_found`.
- Create normalizes/validates the URL, generates an ID, does not change `activeProviderId`, and never writes a key.
- Name-only edits preserve `configVersion`; Base URL edits increment it and call `providerModelCacheRepo.clear(id)`.
- Active custom deletion rejects with `provider_in_use` and preserves definition/key/preferences/caches.
- A custom provider with queued/processing jobs rejects deletion; terminal jobs do not block it.
- Allowed deletion removes the definition, only that provider's preference entry, credential payload, and provider caches while preserving jobs/media/history and sibling provider state.
- Every provider response serializes no `apiKey` or plaintext secret.

API tests assert `POST /api/providers` returns 201, PATCH/DELETE reject built-ins, invalid bodies return the standard error envelope, and `GET /api/providers` includes custom definitions with exactly one active entry. Client tests assert the exact paths, methods, and JSON bodies.

- [ ] **Step 2: Run tests and verify RED**

Run: `npm test -- tests/custom-provider-service.test.ts tests/custom-provider-api.test.ts tests/provider-client-api.test.ts`
Expected: FAIL because schemas, service, routes, and client methods do not exist.

- [ ] **Step 3: Implement schemas and lifecycle service**

Add strict schemas:

```ts
export const customProviderCreateSchema = z
  .object({
    name: z.string().trim().min(1).max(80),
    baseUrl: z.string().trim().min(1).max(2048),
  })
  .strict();

export const customProviderPatchSchema = z
  .object({
    name: z.string().trim().min(1).max(80).optional(),
    baseUrl: z.string().trim().min(1).max(2048).optional(),
  })
  .strict()
  .refine((value) => value.name !== undefined || value.baseUrl !== undefined);

export const customProviderParamsSchema = z.object({ id: providerIdSchema });
```

Implement `custom-provider-service.ts` with explicit errors:

```ts
new AppError('immutable_provider', 'Built-in providers cannot be modified', 400,
  'Built-in API providers cannot be edited or deleted.', false);
new AppError('provider_in_use', 'Provider is active or has active jobs', 409,
  'Switch to another provider and wait for active jobs to finish before deleting this provider.', false);
```

For deletion, check built-in/unknown/active/active-job restrictions before any cleanup. Then remove the credential payload, delete the preference key from a cloned preferences object, clear caches, and delete the definition. Do not touch jobs, generations, media, or usage history.

- [ ] **Step 4: Implement routes and dynamic imports**

Add `POST` to `src/app/api/providers/route.ts`; return `jsonOk({ provider }, 201)`. Add `PATCH` and `DELETE` under `[id]` using `params: Promise<{ id: string }>` and `customProviderParamsSchema`.

Switch all runtime provider lookups to `@/lib/server/provider-registry` in API helpers/routes and `service.ts`. Keep `OPENROUTER_PROVIDER` imported from the pure built-in registry where its legacy fallback constant is needed. Update existing test mocks accordingly; leave pure registry unit tests unchanged.

Add typed client methods:

```ts
createCustomProvider: (body: CustomProviderInput) =>
  request<{ provider: ProviderDefinition }>('/api/providers', {
    method: 'POST',
    body: JSON.stringify(body),
  }),
updateCustomProvider: (id: string, body: CustomProviderPatch) =>
  request<{ provider: ProviderDefinition }>(`/api/providers/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify(body),
  }),
deleteCustomProvider: (id: string) =>
  request<{ ok: true }>(`/api/providers/${encodeURIComponent(id)}`, { method: 'DELETE' }),
```

- [ ] **Step 5: Run focused and provider regression tests**

Run: `npm test -- tests/custom-provider-service.test.ts tests/custom-provider-api.test.ts tests/provider-client-api.test.ts tests/provider-api.test.ts tests/provider-model-api.test.ts`
Expected: PASS.

---

### Task 5: Custom adapter, safe factory, and provider-media SSRF protection

**Files:**
- Modify: `src/lib/providers/factory.ts`
- Modify: `src/lib/openrouter/client.ts`
- Modify: `src/lib/providers/openai-compatible-adapter.ts`
- Test: `tests/custom-provider-adapter.test.ts`
- Test: `tests/provider-factory.test.ts`
- Test: `tests/apx24-adapter.test.ts` (regression)

**Interfaces:**
- Consumes: `FetchImplementation`, `ssrfSafeFetch`, existing provider contracts.
- Produces: `createProviderClient(customDefinition, apiKey)` returns `OpenAICompatibleAdapter` using only `ssrfSafeFetch`.

- [ ] **Step 1: Write failing custom adapter/factory tests**

Use a custom definition with `kind: 'openai-compatible'`, `baseUrl: 'https://api.example.com/v1'`, `builtIn: false`, and a fetch spy. Assert:

- `/models`, `/chat/completions`, and `/images/generations` receive Authorization and `redirect: 'manual'` at the injected fetch boundary.
- Missing capability metadata produces chat-only capabilities; explicit image output metadata enables image generation.
- A model named `video` without APX video metadata does not expose video support.
- Explicit `apx.endpoints: ['/v1/videos']`, `video_seconds_allowed`, and `video_image_input: 'input_reference'` enable APX-compatible video capabilities.
- A remote custom image URL is fetched through the injected safe transport, limited to PNG/JPEG/WebP and 15 MB, and converted to a data URL before storage.
- A custom image URL redirect or unsafe destination fails closed; no second fetch occurs.
- Custom video download and authenticated content download use the injected transport; redirects are rejected.
- Factory tests prove custom clients use the safe transport while OpenRouter/APX24 retain default fetch behavior.
- Existing APX24 tests continue to pass unchanged.

- [ ] **Step 2: Run tests and verify RED**

Run: `npm test -- tests/custom-provider-adapter.test.ts tests/provider-factory.test.ts tests/apx24-adapter.test.ts`
Expected: FAIL on custom support/safe transport while existing APX24 cases pass.

- [ ] **Step 3: Inject transport without changing built-ins**

Change `OpenRouterClient` to accept an optional third constructor argument:

```ts
constructor(
  apiKey: string,
  baseUrl = OPENROUTER_BASE_URL,
  private readonly fetchImpl: FetchImplementation = fetch,
) {}
```

Use `this.fetchImpl` in `request()` and `downloadVideoRaw()`. Preserve existing redirect/header/timeout behavior for default fetch.

Change `OpenAICompatibleAdapter` to accept a third `fetchImpl: FetchImplementation = fetch` argument and use it in `downloadVideoRaw`. In `factory.ts`:

```ts
if (definition.kind === 'openai-compatible') {
  const client = new OpenRouterClient(apiKey, definition.baseUrl, ssrfSafeFetch);
  return new OpenAICompatibleAdapter(client, definition, ssrfSafeFetch);
}
```

- [ ] **Step 4: Normalize custom remote images and generic messages**

In custom image generation, if the provider returns `b64_json`, retain PNG/JPEG/WebP byte detection. If it returns an HTTP(S) URL, fetch it with the injected transport, reject non-image content types and bodies over 15 MB, and return `data:<detected-mime>;base64,...`. Do not perform this conversion for built-in APX24, preserving its existing behavior.

Replace APX-specific custom log labels/error prose with generic `openai-compatible` wording. Keep APX video request mapping (`seconds`, model-qualified polling/content URLs, inline `input_reference`) because the service only invokes it for explicitly advertised custom video models.

- [ ] **Step 5: Run adapter/factory regressions**

Run: `npm test -- tests/custom-provider-adapter.test.ts tests/provider-factory.test.ts tests/apx24-adapter.test.ts tests/openrouter-adapter.test.ts`
Expected: PASS.

---

### Task 6: Provider-aware service and pinned-job regressions

**Files:**
- Modify: `src/lib/server/service.ts` only where dynamic registry imports or custom-safe image handling require it.
- Test: `tests/provider-service.test.ts` (extend)

**Interfaces:**
- Consumes: Dynamic registry, custom adapter, existing provider-scoped caches and snapshots.
- Produces: No new public API; guarantees custom model/cache isolation and old-snapshot job behavior.

- [ ] **Step 1: Write failing custom service regressions**

Extend the existing mocked service tests to cover:

- With a custom provider active, model/capability results contain only that provider's catalog.
- Custom catalog cache reads/writes use the custom ID and `configVersion`; OpenRouter/APX24 cache entries are not returned.
- A new custom video job stores a snapshot containing `providerId`, `kind: 'openai-compatible'`, the original Base URL/version, APX video contract, and model, but no API key.
- After a Base URL edit, polling an existing job still constructs its client with the snapshot URL/version and the same provider credential ID.
- Switching the active provider does not change an in-flight custom job's provider.
- Retrying a terminal job after its custom definition is deleted fails with `job_provider_unavailable` and never uses the active provider.
- Image generation passes custom remote-image results through the adapter's safe normalization before `mediaStorage.saveFromDataUrl`.

- [ ] **Step 2: Run tests and verify RED**

Run: `npm test -- tests/provider-service.test.ts`
Expected: FAIL for any missing custom resolver/snapshot assertions.

- [ ] **Step 3: Make the minimal service corrections**

Update registry mocks/imports. Preserve the existing snapshot override in `getProviderContext` and `snapshotForJob`. Do not add fallback routing. Keep custom credentials resolved by `snapshot.providerId` at request time, never from the snapshot. If no service change is needed beyond imports, record that the new tests pass after the import correction.

- [ ] **Step 4: Run service and persistence regressions**

Run: `npm test -- tests/provider-service.test.ts tests/custom-provider-persistence.test.ts tests/custom-provider-service.test.ts`
Expected: PASS.

---

### Task 7: Settings custom-provider UI and query invalidation

**Files:**
- Modify: `src/app/settings/page.tsx`
- Modify: `src/lib/i18n/dictionaries.ts`
- Test: `tests/custom-provider-settings.test.tsx`

**Interfaces:**
- Consumes: Typed client CRUD methods and existing provider radio/key flows.
- Produces: Accessible create/edit/delete UI with generic custom icon and mutation-driven query invalidation.

- [ ] **Step 1: Write failing component tests**

Render Settings with one built-in and one custom provider. Assert:

- The custom card uses `/providers/custom.svg` and participates in the same single-active radio group.
- The form has accessible `Name` and `Base URL` fields; submitting calls `api.createCustomProvider` with trimmed values and does not call `patchSettings`.
- Edit calls `api.updateCustomProvider(id, patch)`; delete calls `api.deleteCustomProvider(id)` only after confirmation.
- Delete is disabled for the active custom provider with explanatory text.
- Built-in providers expose no edit/delete controls.
- Successful CRUD invalidates `providers`, `settings`, `apikey`, `models`, `capabilities`, and endpoint query keys and resets the form.
- A `ClientApiError` displays its safe `userMessage` in a toast and retains form input for correction.
- Keyboard radio navigation still works after adding a custom card.

- [ ] **Step 2: Run tests and verify RED**

Run: `npm test -- tests/custom-provider-settings.test.tsx`
Expected: FAIL because the custom controls and client methods are absent.

- [ ] **Step 3: Implement the UI within the existing design system**

Use existing `Card`, `Input`, `Label`, and `Button` primitives. Keep provider selection buttons as the radio-group children; place custom edit/delete controls outside those buttons to avoid nested interactive elements.

Add local state for `customName`, `customBaseUrl`, `editingCustomProviderId`, and CRUD mutations. The create form is always available in the API section. When the displayed provider is custom, show Edit; show Delete only when it is not active. Use a confirmation dialog for deletion and surface API errors through the existing toast pattern.

After each successful mutation:

```ts
for (const key of [
  ['providers'],
  ['settings'],
  ['apikey'],
  ['models'],
  ['capabilities'],
  ['endpoints'],
]) {
  void queryClient.invalidateQueries({ queryKey: key });
}
```

Reset the form after create/update/delete. Never put secrets in the custom definition form.

- [ ] **Step 4: Add English and Persian copy**

Add keys under `providers` in both dictionaries: `custom`, `addCustom`, `editCustom`, `customName`, `customBaseUrl`, `customNamePlaceholder`, `customBaseUrlPlaceholder`, `customUrlHelp`, `saveCustom`, `cancel`, `deleteCustom`, `deleteCustomBlocked`, `customCreated`, `customUpdated`, `customDeleted`, and `confirmDeleteCustom`.

The URL help must state: public HTTPS is required; loopback HTTP is only for explicit local development; redirects and private/metadata destinations are blocked.

- [ ] **Step 5: Run UI and existing Settings regressions**

Run: `npm test -- tests/custom-provider-settings.test.tsx tests/provider-settings-races.test.tsx tests/provider-client-api.test.ts`
Expected: PASS.

---

### Task 8: Mock E2E custom lifecycle and isolation

**Files:**
- Modify: `playwright.config.ts`
- Modify: `tests/e2e/app.spec.ts`

**Interfaces:**
- Consumes: Running app with `MOCK_AI=true` and disposable data/media directories.
- Produces: Browser proof of custom create/edit/delete, single-active selection, and mock continuity.

- [ ] **Step 1: Write failing E2E coverage**

Append a test that uses only the isolated mock server:

1. Verify `/api/settings` reports `mockMode: true`.
2. Open Settings → API.
3. Create `E2E Custom` with `http://127.0.0.1:3107/v1`.
4. Assert three provider radios exist and exactly one remains active; creation does not switch away from OpenRouter.
5. Edit the custom name/Base URL and assert the card updates.
6. Activate the custom provider and assert the API-key query uses its provider ID.
7. Assert its Delete control is disabled while active.
8. Switch back to OpenRouter, delete the custom provider, confirm the dialog, and assert it disappears.
9. Verify mock image generation still succeeds after cleanup.

Use `try/finally` to delete any custom provider left by a failed test and restore `openrouter`. Do not save a key and do not call the loopback Base URL.

- [ ] **Step 2: Run the new E2E test and verify RED**

Run: `npm run test:e2e -- tests/e2e/app.spec.ts -g "custom provider"`
Expected: FAIL because the form/controls are absent or loopback creation is rejected.

- [ ] **Step 3: Enable loopback validation only in the E2E server**

Add `MEDIAFORGE_ALLOW_LOCAL_PROVIDERS=1` to the `webServer.command` environment in `playwright.config.ts`. Keep the existing disposable `DATA_DIR` and `MEDIA_STORAGE_PATH`. This flag is test-only and must not be added to normal dev/build scripts.

- [ ] **Step 4: Run custom and full E2E suites**

Run: `npm run test:e2e -- tests/e2e/app.spec.ts -g "custom provider"`
Expected: PASS.

Run: `npm run test:e2e`
Expected: PASS with no real provider calls.

---

### Task 9: Documentation and final Phase 3 verification

**Files:**
- Modify: `.env.example`
- Modify: `docs/superpowers/specs/2026-11-28-multi-provider-design.md` only if verification exposes a spec/implementation mismatch.
- Modify: `.superpowers/sdd/2026-11-28-provider-foundation/progress.md` with Phase 3 execution/verification evidence.

**Interfaces:**
- Consumes: Completed Tasks 1–8.
- Produces: Documented local-development flag and final verified Phase 3 state.

- [ ] **Step 1: Document the SSRF development flag**

Add to `.env.example`:

```dotenv
# Custom providers require public HTTPS URLs by default.
# Set to 1 only for local desktop development with all-loopback HTTP endpoints.
# This never allows private LAN, link-local, or metadata-service destinations.
MEDIAFORGE_ALLOW_LOCAL_PROVIDERS=0
```

- [ ] **Step 2: Run the full unit/API/component suite**

Run: `npm test`
Expected: all tests pass, with only any pre-existing platform-specific skip.

- [ ] **Step 3: Run typecheck and production build**

Run: `npm run typecheck`
Expected: exit 0.

Run: `npm run build`
Expected: exit 0.

- [ ] **Step 4: Run formatting and diff checks**

Run Prettier in check mode against every changed/new `.ts`, `.tsx`, and `.css` file reported by `git status --short`; fix only those files. Review `git diff --check` and the complete scoped diff for secrets, unrelated changes, and accidental generated files.

- [ ] **Step 5: Run lint and record the known baseline**

Run: `npm run lint`
Expected: the existing missing `@typescript-eslint/no-explicit-any` rule-definition failure remains. Report it separately and do not change unrelated lint configuration.

- [ ] **Step 6: Run full mock E2E once more after final edits**

Run: `npm run test:e2e`
Expected: PASS against the disposable mock store.

- [ ] **Step 7: Perform a mock browser smoke test**

Start the app with `MOCK_AI=true`, a fresh disposable `DATA_DIR` and `MEDIA_STORAGE_PATH`, then verify Settings custom-provider CRUD, Create model selection, Models sync, and Queue pages in a browser. Confirm no console errors and no outbound provider/billable calls.

- [ ] **Step 8: Record final evidence without integrating**

Update the existing Phase 1/2 ledger with Phase 3 files, tests, security coverage, build/E2E results, lint baseline, and unchanged Git state. Do not commit, push, merge, or copy back to the main checkout.

---

## Plan Self-Review

- **Spec coverage:** Section 3 non-goals are preserved; Section 6.2 maps to Tasks 3–4; Section 7 maps to Tasks 4 and 7; Section 8/14.4 maps to Tasks 1, 2, and 5; Section 10/14.6 maps to Tasks 1–9; Section 14.1 lifecycle maps to Tasks 3–4; Section 14.2 capabilities maps to Task 5; Section 14.3 registry/API maps to Tasks 3–4; Section 14.5 UI maps to Task 7.
- **Type consistency:** `CustomProviderRecord`, `CustomProviderInput`, and `CustomProviderPatch` are defined once in Task 3 and consumed unchanged in Task 4. `FetchImplementation` is defined in Task 2 and injected unchanged in Task 5. Dynamic resolver exports retain the existing `getProviderDefinition`/`listProviderDefinitions` names.
- **Import-cycle check:** `db.ts` imports only the pure built-in registry and validates against its own loaded custom records. The dynamic server registry imports both; no runtime path returns from `db.ts` to the dynamic registry.
- **Security check:** Creation validates URL/DNS, every outbound call revalidates and pins, redirects are rejected, custom image/video URLs use the same transport, credentials never enter custom records/snapshots/logs, and deletion checks active jobs before cleanup.
- **Placeholder check:** No task relies on TBD/TODO text, unspecified error handling, or an undefined interface.
- **Operational check:** No step creates a commit or makes a live billable request; all E2E and persistence work is isolated and mock/disposable.
