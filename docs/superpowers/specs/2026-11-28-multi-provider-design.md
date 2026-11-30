# Multi-Provider API Design

Date: 2026-11-28  
Status: Approved; Phase 1/2 complete; Phase 3 detailed design approved for implementation

## 1. Goal

MediaForge AI currently sends every AI request to OpenRouter. Add APX24 as a built-in provider, allow only one provider to be active for new requests, and let users register additional OpenAI-compatible providers without mixing model catalogs, credentials, caches, or video jobs.

## 2. Confirmed Product Decisions

- Built-in providers are OpenRouter and APX24.
- APX24 uses `https://api.apx24.ir/v1` by default.
- The Settings API tab shows provider cards with bundled logos and a single-active-provider radio group.
- Each provider has its own encrypted API key and connection state.
- Custom providers use an OpenAI-compatible profile with a name, Base URL, and API key.
- Model selections are stored per provider: image model, video model, and prompt-assistant model.
- In-flight video jobs remain pinned to the provider and configuration that created them. Switching the active provider only affects new requests.
- The implementation uses a shared `ProviderClient` interface with separate adapters.

## 3. Non-Goals

- Simultaneous request routing or fallback across multiple active providers.
- Merging model catalogs from multiple providers.
- A plugin runtime or user-authored adapter code.
- Fully custom endpoint-path configuration.
- Guaranteed video support for every OpenAI-compatible website.
- Changes to Electron packaging beyond bundling the new provider assets and configuration.

## 4. Provider Capability Matrix

| Capability | OpenRouter | APX24 | Custom OpenAI-compatible |
| --- | --- | --- | --- |
| Model discovery | `/models`, `/images/models`, `/videos/models` | `/models` with capability metadata | `/models` |
| Key validation | `/key` | Authenticated `/models` | Authenticated `/models` |
| Chat completions | `/chat/completions` | `/chat/completions` | `/chat/completions` |
| Image generation | Dedicated and chat-image contracts | `/images/generations` | `/images/generations` when explicitly advertised |
| Video generation | Existing async video contract | APX24 async video contract | Only when the catalog explicitly declares APX24-compatible video metadata |
| Image edits | Existing OpenRouter flow | Deferred; not part of the first APX24 release | Not supported |
| Speech, embeddings, Anthropic messages | Not exposed by MediaForge | Not exposed by MediaForge | Not exposed by MediaForge |

Unknown or missing capability metadata defaults to chat-only. The app must not infer image or video support from a model name alone.

## 5. Architecture

### 5.1 Provider Registry

Introduce a server-side provider registry that combines immutable built-in definitions with persisted custom definitions.

A provider definition contains:

- `id`: stable internal identifier.
- `name`: display name.
- `kind`: `openrouter`, `apx24`, or `openai-compatible`.
- `baseUrl`: normalized API root.
- `builtIn`: whether the definition is immutable.
- `logo`: local asset key for built-ins, or a generic icon for custom providers.
- `videoContract`: `openrouter`, `apx`, or `none`.

Built-in definitions live in code. Custom definitions are persisted in the local database. The active provider ID is stored in application settings and defaults to `openrouter`.

### 5.2 Provider Client Interface

Define a common interface for operations used by the service layer:

- model discovery;
- API-key validation;
- text completion;
- image generation;
- video-job creation, polling, retry, and download.

The interface returns normalized models, capabilities, image results, errors, and video statuses. OpenRouter-specific response fields and APX24-specific fields must not leak into route handlers or React components.

`service.ts` resolves a provider context and client through the registry instead of constructing `OpenRouterClient` directly.

### 5.3 Adapters

**OpenRouter adapter**

- Preserve the current endpoint and response behavior.
- Keep structured image and video catalogs.
- Preserve existing video content fallback behavior.
- Continue using `/key` for validation.

**APX24 adapter**

- Discover all model types from `/models`.
- Normalize documented `apx` capability metadata and standard modality fields.
- Use `/chat/completions` for prompt assistance.
- Use `/images/generations`; detect PNG, WebP, and JPEG from output bytes rather than assuming PNG from `b64_json`.
- Create videos with `seconds`, not OpenRouter's `duration`.
- Poll with `GET /videos/{id}?model={model}`.
- Normalize `queued`, `in_progress`, and `completed` statuses.
- Download through authenticated `GET /videos/{id}/content?model={model}`.
- Send supported image-to-video input as an inline data URL in `input_reference`; do not send remote source URLs.
- Validate keys through authenticated `/models`.

**OpenAI-compatible adapter**

- Support `/models`, `/chat/completions`, and `/images/generations`.
- Treat unavailable optional endpoints as unsupported capabilities rather than application failures.
- Do not enable video unless model metadata explicitly declares the APX24-compatible video contract.
- Use `/models` for key validation.

### 5.4 Mock Mode

Mock mode remains provider-independent and continues serving deterministic catalogs and generation results. Provider selection must not break mock mode or require real credentials.

## 6. Data Model and Migration

### 6.1 Application Settings

Add:

- `activeProviderId: string`.
- `providerPreferences: Record<string, { defaultImageModel?: string; defaultVideoModel?: string; assistantModel?: string }>`.

Existing flat model fields are migrated into the `openrouter` preference entry. Old fields may remain readable during migration but are not used as shared cross-provider selections after migration.

### 6.2 Custom Providers

Persist custom provider definitions separately from credentials. A custom provider has an ID, name, normalized Base URL, creation time, and update time. Built-in providers cannot be edited or deleted.

Changing a custom Base URL invalidates that provider's model and endpoint caches. Deleting an active custom provider is rejected. Deleting any custom provider with active jobs is rejected.

### 6.3 Credentials

Upgrade `credentials.enc.json` to a versioned structure:

- version `2`;
- one encrypted payload per provider ID;
- masked hint and validation timestamp per provider;
- environment override for `OPENROUTER_API_KEY` and optional `APX24_API_KEY`.

Migration reads the existing single-provider payload, writes a backup, and moves it under the `openrouter` provider ID without exposing plaintext. A failed migration must preserve the original file.

### 6.4 Model Caches

Namespace all model caches, endpoint caches, and sync metadata by provider ID and provider-configuration version. Legacy caches are treated as OpenRouter caches. Switching providers must never return another provider's cached models.

### 6.5 Video Jobs

Add `providerId` and a provider snapshot to new jobs. The snapshot includes the provider kind, normalized Base URL, and model. Credentials are still resolved by provider ID at request time and are never copied into the job.

Legacy jobs without provider metadata are treated as OpenRouter jobs. Poll, retry, and download use the job's provider snapshot rather than the currently active provider.

## 7. API and UI Changes

- Add provider listing, creation, update, and deletion endpoints for custom providers.
- Make API-key endpoints accept a provider ID and return only that provider's masked state.
- Resolve the active provider server-side for model listing and new generation requests.
- Keep job endpoints provider-aware through the job record.
- Add provider cards, logo assets, active-state styling, and the custom-provider form to the Settings API tab.
- Include `providerId` in model-related React Query keys.
- On provider switch, invalidate settings, key, model, capability, and endpoint queries; restore that provider's saved model selections.
- Remove OpenRouter-specific wording from generic API-key and model-sync messages.

## 8. Security

- API keys remain server-side, encrypted at rest, masked in responses, and absent from logs.
- Custom Base URLs must use HTTPS, except loopback HTTP for local desktop development.
- Reject embedded credentials, query strings, fragments, unsupported protocols, and malformed URLs.
- In non-local deployments, reject loopback, private, link-local, and metadata-service destinations after DNS resolution.
- Disable automatic redirects for authenticated provider requests, or revalidate every redirect target before forwarding credentials.
- Normalize trailing slashes and avoid duplicated `/v1` path segments.
- Validate provider IDs and authorization server-side; never trust a client-supplied key or Base URL during generation.
- Do not run billable live generation tests without explicit user approval.

## 9. Error Handling

- Map APX24 `401` to invalid credentials.
- Map `402` to an insufficient-balance message with recharge guidance.
- Map `404` and `410` to model-unavailable or retired-model guidance.
- Preserve retryable classification for `429` and `5xx`.
- Show provider-specific context in errors without exposing response secrets.
- If a pinned job's provider was removed or its key is missing, mark the job failed with an actionable message instead of polling the active provider.

## 10. Testing Strategy

### Unit and Contract Tests

- Provider registry resolution and immutable built-ins.
- Credential isolation and legacy-file migration.
- Per-provider settings and model preferences.
- Cache namespacing and Base URL invalidation.
- OpenRouter adapter regression tests.
- APX24 model normalization, image output format detection, video body mapping, model-aware polling, and authenticated download.
- Custom-provider URL validation and unsupported-capability behavior.
- Job provider pinning across active-provider switches.
- Error mapping for APX24 status codes.

### End-to-End Tests

- Only one provider card can be active.
- Saving, validating, and removing a key affects only the selected provider.
- Model lists change with the active provider and do not merge.
- Per-provider model selections are restored.
- Custom providers can be added, edited, and deleted under the defined restrictions.
- Missing or invalid credentials produce actionable UI errors.
- Mock mode remains functional.

### Verification Commands

- `npm test`
- `npm run typecheck`
- `npm run lint`
- `npm run build`
- `npm run test:e2e`
- Browser smoke test of Settings, Create, Models, and Queue flows.

## 11. Delivery Phases

1. **Provider foundation:** registry, provider-aware settings and credentials, migration, single-active selection UI, OpenRouter regression coverage.
2. **APX24 support:** model discovery, chat, image generation, video jobs, pinned-job polling, APX24 contract tests.
3. **Custom providers and hardening:** OpenAI-compatible adapter, custom-provider CRUD, URL/security validation, E2E coverage, documentation updates.

Each phase ends with automated verification and a UI checkpoint before the next phase begins.

## 12. Acceptance Criteria

- OpenRouter and APX24 appear with distinct bundled logos.
- Exactly one provider is active for new requests.
- Each provider has an independent encrypted key and connection state.
- Model lists contain only the active provider's models.
- Switching providers restores that provider's previous model selections.
- APX24 supports documented model discovery, chat, image generation, and video generation.
- In-flight APX24 or OpenRouter video jobs continue on their original provider after a switch.
- Users can register OpenAI-compatible custom providers with validated Base URLs.
- Legacy OpenRouter credentials, settings, caches, and jobs continue to work after upgrade.
- No provider key is exposed to the client, logs, or another provider.

## 13. References

- APX24 homepage: https://apx24.ir/
- APX24 API documentation: https://apx24.ir/docs
- APX24 usage guide: https://apx24.ir/how-to-use
- APX24 model catalog: https://apx24.ir/catalog

## 14. Phase 3 Detailed Design — Custom Providers and SSRF Hardening

Status: Approved by the user's explicit Phase 3 implementation request on 2026-11-29; Phase 1 and Phase 2 are complete.

### 14.1 Custom provider lifecycle

- Custom provider IDs are generated server-side as `custom_<uuid>`; users never choose an ID.
- A custom provider stores only `id`, `name`, normalized `baseUrl`, `configVersion`, `createdAt`, and `updatedAt`. Credentials remain in the encrypted credential store.
- Built-in definitions remain immutable. Create, update, and delete operations reject built-in IDs.
- Creating a provider does not change the active provider. Activation continues through the existing settings mutation, preserving exactly one active provider.
- Editing `baseUrl` increments `configVersion`, invalidates model/endpoint/sync caches for that provider, and leaves existing video-job snapshots pinned to their original URL/version.
- Deleting the active custom provider is rejected. Deleting a custom provider with any active video job is rejected.
- After an allowed deletion, remove its credential payload, preferences, model/endpoint/sync caches, and definition. Completed historical jobs/media remain readable, but no new request can resolve the deleted provider.

### 14.2 Custom provider capabilities

- Custom providers use the OpenAI-compatible adapter for authenticated `/models`, `/chat/completions`, and `/images/generations`.
- Unknown or missing metadata defaults to chat-only. Image generation requires explicit image capability metadata.
- Custom-provider video is enabled only when the authenticated catalog explicitly declares APX24-compatible video metadata. The provider snapshot uses the APX video contract for those jobs, while catalogs without that metadata expose no video models. Support is never inferred from a model name.
- Mock mode remains provider-independent and does not resolve custom definitions or credentials.

### 14.3 CRUD and registry integration

- `GET /api/providers` returns built-in and persisted custom definitions with masked key state and exactly one `active` entry.
- `POST /api/providers` creates a custom definition after schema and URL safety validation.
- `PATCH /api/providers/[id]` updates only custom `name`/`baseUrl` fields.
- `DELETE /api/providers/[id]` enforces active-provider and active-job restrictions before cleanup.
- Registry resolution combines immutable built-ins with current persisted custom definitions without introducing a runtime import cycle through database settings validation.
- Provider summaries and snapshots use the same shared types; raw custom definitions never include credentials.

### 14.4 SSRF policy

Custom Base URLs and every custom-provider outbound request are fail-closed:

1. Accept only `https:` by default. `http:` is accepted only for loopback development when `MEDIAFORGE_ALLOW_LOCAL_PROVIDERS=1` is explicitly set.
2. Reject embedded credentials, query strings, fragments, whitespace, malformed URLs, unsupported protocols, and non-loopback HTTP URLs.
3. Normalize trailing slashes and avoid duplicated terminal `/v1` segments before appending standard endpoints.
4. Resolve hostnames with all A/AAAA answers. Reject the request if any answer is loopback, private, link-local, carrier-grade NAT, multicast, reserved, documentation, benchmarking, metadata, or otherwise non-public. An explicit local-development flag may allow only all-loopback answers; it never permits private LAN addresses.
5. Revalidate DNS at request time even when creation/update already resolved the hostname. Pin the connection to a validated address while preserving the original `Host` header and TLS SNI, preventing a second DNS lookup from selecting a different address.
6. Do not automatically follow redirects for custom-provider requests. Authenticated and content-download requests must reject redirect targets rather than forwarding credentials or fetching an unchecked destination.
7. Apply the same transport guard to provider-supplied media URLs. Never trust a model ID, job ID, or returned URL as an authority to reach internal services.
8. DNS failures, empty answer sets, and address-classification failures reject the operation with an actionable provider/Base URL error and do not fall back to another provider.

### 14.5 UI and client behavior

- Settings API shows custom providers with a generic provider icon and the same single-active radio semantics as built-ins.
- The custom form supports name and Base URL creation/editing. Delete is unavailable or returns an actionable error for active providers/providers with active jobs.
- Typed client methods create, update, and delete custom providers and invalidate provider/settings/key/model/capability/endpoint queries after mutation.
- No raw Base URL credentials, API keys, or internal resolution details are shown in client errors.

### 14.6 Phase 3 verification

- Unit/contract tests cover URL normalization, forbidden URL components, every blocked IPv4/IPv6 range, all-loopback development mode, mixed DNS answers, DNS failure, redirect rejection, and validated-address connection pinning.
- Registry/API/persistence tests cover immutable built-ins, generated IDs, config-version changes, deletion restrictions, cleanup, and exactly one active provider.
- Adapter tests use mocked transport/DNS only; no live custom-provider or billable request is allowed without separate approval.
- UI/E2E tests cover custom create/edit/delete, provider switching, key isolation, cache isolation, mock mode, and actionable validation errors.
- Full Vitest, typecheck, production build, mock Playwright, formatting, and diff checks remain final gates. The known repository-wide ESLint baseline failure is reported separately unless independently repaired.
