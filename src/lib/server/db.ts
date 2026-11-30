/**
 * Local persistence layer.
 *
 * Implements a repository pattern over an atomic JSON file store. The
 * repository interfaces are storage-agnostic: swapping in SQLite (via
 * Drizzle) or PostgreSQL later only requires re-implementing the
 * repositories, not touching callers.
 *
 * Collections:
 *  - settings        AppSettings (single record)
 *  - generations     Generation[]
 *  - jobs            GenerationJob[]
 *  - media           MediaAsset[]
 *  - prompts         PromptTemplate[]
 *  - promptHistory   PromptHistoryEntry[]
 *  - usage           UsageRecord[]
 *  - collections     Collection[]
 *  - modelsCache     { fetchedAt, models } (OpenRouter discovery cache)
 */
import { randomUUID } from 'node:crypto';
import fs from 'fs';
import path from 'path';
import { getProviderDefinition } from '@/lib/providers/registry';
import type {
  CustomProviderInput,
  CustomProviderPatch,
  CustomProviderRecord,
} from '@/lib/providers/types';
import { getDataDir } from '@/lib/server/paths';
import { normalizeCustomBaseUrl } from '@/lib/server/ssrf';
import type {
  AppSettings,
  Collection,
  Generation,
  GenerationJob,
  MediaAsset,
  ModelCapabilities,
  OpenRouterModel,
  PricingSchemeLine,
  PromptHistoryEntry,
  PromptTemplate,
  UsageRecord,
  OpenRouterVideoModel,
} from '@/lib/types';
import { DEFAULT_SETTINGS } from '@/lib/types';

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

interface DbShape {
  settings: AppSettings;
  generations: Generation[];
  jobs: GenerationJob[];
  media: MediaAsset[];
  prompts: PromptTemplate[];
  promptHistory: PromptHistoryEntry[];
  usage: UsageRecord[];
  collections: Collection[];
  customProviders: CustomProviderRecord[];
  modelsCache: { fetchedAt: string; models: OpenRouterModel[] } | null;
  videoModelsCache: { fetchedAt: string; models: OpenRouterVideoModel[] } | null;
  imagesModelsCache: {
    fetchedAt: string;
    models: import('@/lib/types').OpenRouterImageModel[];
  } | null;
  modelsSync: ModelsSyncMeta | null;
  endpointsCache: Record<
    string,
    {
      pricingScheme?: import('@/lib/types').PricingSchemeLine[];
      passthrough?: string[];
      fetchedAt: string;
    }
  >;
  providerModelCaches: Record<string, Record<string, ProviderModelCacheEntry>>;
  providerSync: Record<string, Record<string, ModelsSyncMeta>>;
  providerEndpointsCache: Record<
    string,
    Record<string, Record<string, ProviderEndpointCacheEntry>>
  >;
}

const EMPTY_DB: DbShape = {
  settings: { ...DEFAULT_SETTINGS },
  generations: [],
  jobs: [],
  media: [],
  prompts: [],
  promptHistory: [],
  usage: [],
  collections: [],
  customProviders: [],
  modelsCache: null,
  videoModelsCache: null,
  imagesModelsCache: null,
  modelsSync: null,
  endpointsCache: {},
  providerModelCaches: {},
  providerSync: {},
  providerEndpointsCache: {},
};

const DB_FILE = 'mediaforge.json';

let cache: DbShape | null = null;
let corruptDbError: Error | null = null;

function dbPath(): string {
  return path.join(getDataDir(), DB_FILE);
}

const CUSTOM_PROVIDER_ID = /^custom_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function isIsoTimestamp(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value;
}

function sanitizeCustomProviders(value: unknown): CustomProviderRecord[] {
  if (!Array.isArray(value)) return [];
  const records: CustomProviderRecord[] = [];
  const seenIds = new Set<string>();

  for (const candidate of value) {
    if (typeof candidate !== 'object' || candidate === null || Array.isArray(candidate)) continue;
    const record = candidate as Record<string, unknown>;
    const { id, name, baseUrl, configVersion, createdAt, updatedAt } = record;
    if (typeof id !== 'string' || !CUSTOM_PROVIDER_ID.test(id) || seenIds.has(id)) continue;
    if (typeof name !== 'string' || !name.trim()) continue;
    if (typeof baseUrl !== 'string') continue;
    if (
      typeof configVersion !== 'number' ||
      !Number.isSafeInteger(configVersion) ||
      configVersion < 1
    ) {
      continue;
    }
    if (!isIsoTimestamp(createdAt) || !isIsoTimestamp(updatedAt)) continue;

    let normalizedBaseUrl: string;
    try {
      normalizedBaseUrl = normalizeCustomBaseUrl(baseUrl);
    } catch {
      continue;
    }

    seenIds.add(id);
    records.push({
      id,
      name: name.trim(),
      baseUrl: normalizedBaseUrl,
      configVersion,
      createdAt,
      updatedAt,
    });
  }

  return records;
}

function customProviderName(raw: string): string {
  if (typeof raw !== 'string') throw new Error('Custom provider name is required.');
  const name = raw.trim();
  if (!name) throw new Error('Custom provider name is required.');
  return name;
}

function load(): DbShape {
  if (corruptDbError) throw corruptDbError;
  if (cache) return cache;
  let shouldPersistMigration = false;
  let raw: string;
  try {
    raw = fs.readFileSync(dbPath(), 'utf8');
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') throw err;
    cache = structuredClone(EMPTY_DB);
    return cache;
  }
  try {
    const parsed = JSON.parse(raw) as Partial<DbShape>;
    const legacy: Partial<AppSettings> = parsed.settings ?? {};
    const customProviders = sanitizeCustomProviders(parsed.customProviders);
    const providerPreferences = legacy.providerPreferences ?? {
      openrouter: {
        defaultImageModel: legacy.defaultImageModel,
        defaultVideoModel: legacy.defaultVideoModel,
        assistantModel: legacy.assistantModel ?? DEFAULT_SETTINGS.assistantModel,
      },
    };
    const activeProviderId =
      typeof legacy.activeProviderId === 'string' &&
      (getProviderDefinition(legacy.activeProviderId) ||
        customProviders.some((provider) => provider.id === legacy.activeProviderId))
        ? legacy.activeProviderId
        : DEFAULT_SETTINGS.activeProviderId;
    const settings: AppSettings = {
      ...DEFAULT_SETTINGS,
      ...legacy,
      activeProviderId,
      providerPreferences,
    };
    cache = { ...EMPTY_DB, ...parsed, customProviders, settings };
    shouldPersistMigration =
      parsed.providerModelCaches === undefined ||
      parsed.providerSync === undefined ||
      parsed.providerEndpointsCache === undefined ||
      JSON.stringify(parsed.customProviders) !== JSON.stringify(customProviders) ||
      legacy.activeProviderId === undefined ||
      activeProviderId !== legacy.activeProviderId ||
      legacy.providerPreferences === undefined;
  } catch (err) {
    corruptDbError = new Error(
      `Database file ${dbPath()} is unreadable and was left untouched. Restore it from a backup before continuing.`,
      { cause: err },
    );
    throw corruptDbError;
  }
  if (shouldPersistMigration) persist();
  return cache;
}

/** Atomic write: write to temp file then rename (crash-safe on NTFS/ext4). */
function persist(): void {
  if (!cache) return;
  const file = dbPath();
  const tmp = `${file}.tmp`;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(tmp, JSON.stringify(cache, null, 2));
  fs.renameSync(tmp, file);
}

function newId(): string {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

// ── Repositories ────────────────────────────────────────────────────────────

export const settingsRepo = {
  get(): AppSettings {
    return load().settings;
  },
  update(patch: Partial<AppSettings>): AppSettings {
    const db = load();
    db.settings = { ...db.settings, ...patch };
    persist();
    return db.settings;
  },
};

export const customProviderRepo = {
  list(): CustomProviderRecord[] {
    return load().customProviders.map((provider) => ({ ...provider }));
  },
  get(id: string): CustomProviderRecord | undefined {
    const provider = load().customProviders.find((provider) => provider.id === id);
    return provider ? { ...provider } : undefined;
  },
  create(data: CustomProviderInput): CustomProviderRecord {
    const db = load();
    const now = new Date().toISOString();
    const provider: CustomProviderRecord = {
      id: `custom_${randomUUID()}`,
      name: customProviderName(data.name),
      baseUrl: normalizeCustomBaseUrl(data.baseUrl),
      configVersion: 1,
      createdAt: now,
      updatedAt: now,
    };
    db.customProviders.push(provider);
    persist();
    return { ...provider };
  },
  update(id: string, patch: CustomProviderPatch): CustomProviderRecord | undefined {
    const db = load();
    const index = db.customProviders.findIndex((provider) => provider.id === id);
    if (index === -1) return undefined;
    const current = db.customProviders[index]!;
    const name = patch.name === undefined ? current.name : customProviderName(patch.name);
    const baseUrl =
      patch.baseUrl === undefined ? current.baseUrl : normalizeCustomBaseUrl(patch.baseUrl);
    const configVersion = current.configVersion + (baseUrl === current.baseUrl ? 0 : 1);
    if (!Number.isSafeInteger(configVersion)) {
      throw new Error('Custom provider configVersion cannot exceed Number.MAX_SAFE_INTEGER.');
    }
    const provider: CustomProviderRecord = {
      ...current,
      name,
      baseUrl,
      configVersion,
      updatedAt: new Date().toISOString(),
    };
    db.customProviders[index] = provider;
    persist();
    return { ...provider };
  },
  delete(id: string): void {
    const db = load();
    db.customProviders = db.customProviders.filter((provider) => provider.id !== id);
    persist();
  },
};

export const generationRepo = {
  list(): Generation[] {
    return [...load().generations].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },
  get(id: string): Generation | undefined {
    return load().generations.find((g) => g.id === id);
  },
  create(data: Omit<Generation, 'id' | 'createdAt'>): Generation {
    const db = load();
    const gen: Generation = { ...data, id: newId(), createdAt: new Date().toISOString() };
    db.generations.push(gen);
    persist();
    return gen;
  },
  update(id: string, patch: Partial<Generation>): Generation | undefined {
    const db = load();
    const idx = db.generations.findIndex((g) => g.id === id);
    if (idx === -1) return undefined;
    db.generations[idx] = { ...db.generations[idx]!, ...patch };
    persist();
    return db.generations[idx];
  },
  delete(id: string): void {
    const db = load();
    db.generations = db.generations.filter((g) => g.id !== id);
    persist();
  },
  clear(): void {
    const db = load();
    db.generations = [];
    persist();
  },
};

export const jobRepo = {
  list(): GenerationJob[] {
    return [...load().jobs].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },
  get(id: string): GenerationJob | undefined {
    return load().jobs.find((j) => j.id === id);
  },
  create(
    data: Omit<GenerationJob, 'id' | 'createdAt' | 'updatedAt' | 'retryCount'>,
  ): GenerationJob {
    const db = load();
    const now = new Date().toISOString();
    const job: GenerationJob = {
      ...data,
      id: newId(),
      createdAt: now,
      updatedAt: now,
      retryCount: 0,
    };
    db.jobs.push(job);
    persist();
    return job;
  },
  update(id: string, patch: Partial<GenerationJob>): GenerationJob | undefined {
    const db = load();
    const idx = db.jobs.findIndex((j) => j.id === id);
    if (idx === -1) return undefined;
    db.jobs[idx] = { ...db.jobs[idx]!, ...patch, updatedAt: new Date().toISOString() };
    persist();
    return db.jobs[idx];
  },
  delete(id: string): void {
    const db = load();
    db.jobs = db.jobs.filter((j) => j.id !== id);
    persist();
  },
  /** Jobs that are queued/processing — used by the queue page and polling. */
  active(): GenerationJob[] {
    return this.list().filter((j) => j.status === 'queued' || j.status === 'processing');
  },
};

export const mediaRepo = {
  list(opts: { includeDeleted?: boolean } = {}): MediaAsset[] {
    const all = [...load().media].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return opts.includeDeleted ? all : all.filter((m) => !m.deletedAt);
  },
  get(id: string): MediaAsset | undefined {
    return load().media.find((m) => m.id === id);
  },
  create(data: Omit<MediaAsset, 'id' | 'createdAt' | 'favorite'>): MediaAsset {
    const db = load();
    const asset: MediaAsset = {
      ...data,
      id: newId(),
      createdAt: new Date().toISOString(),
      favorite: false,
    };
    db.media.push(asset);
    persist();
    return asset;
  },
  update(id: string, patch: Partial<MediaAsset>): MediaAsset | undefined {
    const db = load();
    const idx = db.media.findIndex((m) => m.id === id);
    if (idx === -1) return undefined;
    db.media[idx] = { ...db.media[idx]!, ...patch };
    persist();
    return db.media[idx];
  },
  /** Soft delete (trash) — keeps metadata until permanent purge. */
  softDelete(id: string): void {
    this.update(id, { deletedAt: new Date().toISOString() });
  },
  delete(id: string): void {
    const db = load();
    db.media = db.media.filter((m) => m.id !== id);
    persist();
  },
  clearMetadata(): void {
    const db = load();
    db.media = [];
    persist();
  },
};

export const promptRepo = {
  list(): PromptTemplate[] {
    return [...load().prompts].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  },
  get(id: string): PromptTemplate | undefined {
    return load().prompts.find((p) => p.id === id);
  },
  create(data: Omit<PromptTemplate, 'id' | 'createdAt' | 'updatedAt'>): PromptTemplate {
    const db = load();
    const now = new Date().toISOString();
    const prompt: PromptTemplate = { ...data, id: newId(), createdAt: now, updatedAt: now };
    db.prompts.push(prompt);
    persist();
    return prompt;
  },
  update(id: string, patch: Partial<PromptTemplate>): PromptTemplate | undefined {
    const db = load();
    const idx = db.prompts.findIndex((p) => p.id === id);
    if (idx === -1) return undefined;
    db.prompts[idx] = { ...db.prompts[idx]!, ...patch, updatedAt: new Date().toISOString() };
    persist();
    return db.prompts[idx];
  },
  delete(id: string): void {
    const db = load();
    db.prompts = db.prompts.filter((p) => p.id !== id);
    persist();
  },
};

export const promptHistoryRepo = {
  list(limit = 100): PromptHistoryEntry[] {
    return [...load().promptHistory]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, limit);
  },
  add(prompt: string, model?: string, type?: Generation['type']): void {
    const db = load();
    db.promptHistory.push({
      id: newId(),
      prompt,
      model,
      type,
      createdAt: new Date().toISOString(),
    });
    if (db.promptHistory.length > 500) db.promptHistory = db.promptHistory.slice(-500);
    persist();
  },
  clear(): void {
    const db = load();
    db.promptHistory = [];
    persist();
  },
};

export const usageRepo = {
  list(): UsageRecord[] {
    return [...load().usage].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },
  add(record: Omit<UsageRecord, 'id' | 'createdAt'>): void {
    const db = load();
    db.usage.push({ ...record, id: newId(), createdAt: new Date().toISOString() });
    persist();
  },
  clear(): void {
    const db = load();
    db.usage = [];
    persist();
  },
};

export const collectionRepo = {
  list(): Collection[] {
    return [...load().collections].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  },
  create(name: string, description?: string): Collection {
    const db = load();
    const col: Collection = { id: newId(), name, description, createdAt: new Date().toISOString() };
    db.collections.push(col);
    persist();
    return col;
  },
  delete(id: string): void {
    const db = load();
    db.collections = db.collections.filter((c) => c.id !== id);
    // detach media from the collection
    for (const m of db.media) {
      if (m.collectionId === id) m.collectionId = undefined;
    }
    persist();
  },
};

export const modelsCacheRepo = {
  get(): { fetchedAt: string; models: OpenRouterModel[] } | null {
    return load().modelsCache;
  },
  set(models: OpenRouterModel[]): void {
    const db = load();
    db.modelsCache = { fetchedAt: new Date().toISOString(), models };
    persist();
  },
  clear(): void {
    const db = load();
    db.modelsCache = null;
    persist();
  },
};

export const videoModelsCacheRepo = {
  get(): { fetchedAt: string; models: OpenRouterVideoModel[] } | null {
    return load().videoModelsCache;
  },
  set(models: OpenRouterVideoModel[]): void {
    const db = load();
    db.videoModelsCache = { fetchedAt: new Date().toISOString(), models };
    persist();
  },
  clear(): void {
    const db = load();
    db.videoModelsCache = null;
    persist();
  },
};

export const imagesModelsCacheRepo = {
  get(): { fetchedAt: string; models: import('@/lib/types').OpenRouterImageModel[] } | null {
    return load().imagesModelsCache;
  },
  set(models: import('@/lib/types').OpenRouterImageModel[]): void {
    const db = load();
    db.imagesModelsCache = { fetchedAt: new Date().toISOString(), models };
    persist();
  },
  clear(): void {
    const db = load();
    db.imagesModelsCache = null;
    persist();
  },
};

export interface ModelsSyncMeta {
  syncedAt: string;
  imageCount: number;
  videoCount: number;
  chatCount: number;
  durationMs: number;
  trigger: 'auto' | 'manual';
}

export const modelsSyncRepo = {
  get(): ModelsSyncMeta | null {
    return load().modelsSync;
  },
  set(meta: ModelsSyncMeta): void {
    const db = load();
    db.modelsSync = meta;
    persist();
  },
};

/** Enriched per-model pricing/passthrough metadata fetched from endpoints. */
export const endpointsCacheRepo = {
  get(
    modelId: string,
  ): { pricingScheme?: PricingSchemeLine[]; passthrough?: string[]; fetchedAt: string } | null {
    return load().endpointsCache[modelId] ?? null;
  },
  set(
    modelId: string,
    data: { pricingScheme?: PricingSchemeLine[]; passthrough?: string[] },
  ): void {
    const db = load();
    db.endpointsCache[modelId] = { ...data, fetchedAt: new Date().toISOString() };
    persist();
  },
};

/** Provider catalogs retained independently for every configuration version. */
export const providerModelCacheRepo = {
  get(providerId: string, configVersion: number): ProviderModelCacheEntry | null {
    return load().providerModelCaches[providerId]?.[String(configVersion)] ?? null;
  },
  set(
    providerId: string,
    configVersion: number,
    data: Omit<ProviderModelCacheEntry, 'configVersion' | 'fetchedAt'>,
  ): ProviderModelCacheEntry {
    const db = load();
    const entry: ProviderModelCacheEntry = {
      ...data,
      configVersion,
      fetchedAt: new Date().toISOString(),
    };
    const versions = (db.providerModelCaches[providerId] ??= {});
    versions[String(configVersion)] = entry;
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
  get(providerId: string, configVersion: number): ModelsSyncMeta | null {
    return load().providerSync[providerId]?.[String(configVersion)] ?? null;
  },
  set(providerId: string, configVersion: number, meta: ModelsSyncMeta): void {
    const db = load();
    const versions = (db.providerSync[providerId] ??= {});
    versions[String(configVersion)] = meta;
    persist();
  },
};

export const providerEndpointsCacheRepo = {
  get(
    providerId: string,
    configVersion: number,
    modelId: string,
  ): ProviderEndpointCacheEntry | null {
    return load().providerEndpointsCache[providerId]?.[String(configVersion)]?.[modelId] ?? null;
  },
  set(
    providerId: string,
    configVersion: number,
    modelId: string,
    data: Omit<ProviderEndpointCacheEntry, 'fetchedAt'>,
  ): void {
    const db = load();
    const versions = (db.providerEndpointsCache[providerId] ??= {});
    const models = (versions[String(configVersion)] ??= {});
    models[modelId] = { ...data, fetchedAt: new Date().toISOString() };
    persist();
  },
};

/** Test helper: reset in-memory cache (does not delete files). */
export function _resetDbCacheForTests(): void {
  cache = null;
  corruptDbError = null;
}
