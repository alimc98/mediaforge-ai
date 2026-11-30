import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { _resetDbCacheForTests, customProviderRepo, settingsRepo } from '@/lib/server/db';
import type { CustomProviderInput, CustomProviderRecord } from '@/lib/providers/types';

const CUSTOM_ID = 'custom_11111111-1111-4111-8111-111111111111';
const CREATED_AT = '2026-01-01T00:00:00.000Z';
const UPDATED_AT = '2026-01-02T00:00:00.000Z';

let tempDir: string;
let dataDir: string;
let mediaDir: string;

function dbFile(): string {
  return path.join(dataDir, 'mediaforge.json');
}

function writeDb(value: unknown): void {
  fs.writeFileSync(dbFile(), JSON.stringify(value));
}

function readDb(): any {
  return JSON.parse(fs.readFileSync(dbFile(), 'utf8'));
}

function customRecord(overrides: Partial<CustomProviderRecord> = {}): CustomProviderRecord {
  return {
    id: CUSTOM_ID,
    name: 'Local AI',
    baseUrl: 'https://api.example.com/v1',
    configVersion: 1,
    createdAt: CREATED_AT,
    updatedAt: CREATED_AT,
    ...overrides,
  };
}

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mediaforge-custom-provider-db-'));
  dataDir = path.join(tempDir, 'data');
  mediaDir = path.join(tempDir, 'media');
  fs.mkdirSync(dataDir, { recursive: true });
  fs.mkdirSync(mediaDir, { recursive: true });
  vi.stubEnv('DATA_DIR', dataDir);
  vi.stubEnv('MEDIAFORGE_DATA_DIR', dataDir);
  vi.stubEnv('MEDIA_STORAGE_PATH', mediaDir);
  vi.stubEnv('MEDIAFORGE_MEDIA_DIR', mediaDir);
  vi.stubEnv('MEDIAFORGE_ALLOW_LOCAL_PROVIDERS', '');
  _resetDbCacheForTests();
});

afterEach(() => {
  _resetDbCacheForTests();
  vi.useRealTimers();
  vi.unstubAllEnvs();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('custom provider persistence', () => {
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

  it('normalizes Base URLs at the repository boundary and ignores equivalent edits', () => {
    const created = customProviderRepo.create({
      name: '  Normalized AI  ',
      baseUrl: 'https://api.example.com/v1/v1/',
    });

    expect(created.name).toBe('Normalized AI');
    expect(created.baseUrl).toBe('https://api.example.com/v1');
    expect(created.createdAt).toBe(created.updatedAt);
    expect(new Date(created.createdAt).toISOString()).toBe(created.createdAt);

    const equivalent = customProviderRepo.update(created.id, {
      baseUrl: 'https://api.example.com/',
    });
    expect(equivalent).toMatchObject({
      baseUrl: 'https://api.example.com/v1',
      configVersion: 1,
    });

    const moved = customProviderRepo.update(created.id, {
      baseUrl: 'https://new.example.com/v1/',
    });
    expect(moved).toMatchObject({
      baseUrl: 'https://new.example.com/v1',
      configVersion: 2,
    });
  });

  it('rejects a Base URL edit that would overflow a loaded max-safe configVersion', () => {
    const loaded = customRecord({ configVersion: Number.MAX_SAFE_INTEGER });
    writeDb({
      settings: { activeProviderId: CUSTOM_ID, providerPreferences: {} },
      customProviders: [loaded],
      providerModelCaches: {},
      providerSync: {},
      providerEndpointsCache: {},
    });
    const beforeUpdate = fs.readFileSync(dbFile());
    expect(customProviderRepo.get(CUSTOM_ID)).toEqual(loaded);

    expect(() =>
      customProviderRepo.update(CUSTOM_ID, { baseUrl: 'https://new.example.com/v1' }),
    ).toThrow();

    expect(customProviderRepo.get(CUSTOM_ID)).toEqual(loaded);
    expect(customProviderRepo.list()).toEqual([loaded]);
    expect(fs.readFileSync(dbFile())).toEqual(beforeUpdate);

    _resetDbCacheForTests();
    expect(customProviderRepo.get(CUSTOM_ID)).toEqual(loaded);
    expect(settingsRepo.get().activeProviderId).toBe(CUSTOM_ID);
    expect(readDb().settings.activeProviderId).toBe(CUSTOM_ID);
    expect(readDb().customProviders).toEqual([loaded]);
  });

  it('returns defensive copies from every custom provider repository method', () => {
    const created = customProviderRepo.create({
      name: 'Local AI',
      baseUrl: 'https://api.example.com/v1',
    });
    const id = created.id;
    const original = { ...created };

    const corrupt = (record: CustomProviderRecord): void => {
      const mutable = record as CustomProviderRecord & {
        apiKey: string;
        credentials: { token: string };
      };
      mutable.id = CUSTOM_ID;
      mutable.name = 'Corrupted AI';
      mutable.baseUrl = 'https://attacker.example.com/v1';
      mutable.configVersion = Number.MAX_SAFE_INTEGER;
      mutable.apiKey = 'test-only-not-a-real-credential';
      mutable.credentials = { token: 'test-only-not-a-real-token' };
    };
    const persistUnrelatedChange = (): void => {
      settingsRepo.update({ activeProviderId: id });
    };
    const expectOnlyStored = (expected: CustomProviderRecord): void => {
      const stored = readDb().customProviders;
      expect(stored).toEqual([expected]);
      expect(Object.keys(stored[0]).sort()).toEqual([
        'baseUrl',
        'configVersion',
        'createdAt',
        'id',
        'name',
        'updatedAt',
      ]);
      expect(JSON.stringify(readDb())).not.toContain('test-only-not-a-real');
    };

    corrupt(created);
    persistUnrelatedChange();
    expectOnlyStored(original);

    const listed = customProviderRepo.list();
    expect(listed).toEqual([original]);
    corrupt(listed[0]!);
    listed.push({ ...original, id: 'custom_33333333-3333-4333-8333-333333333333' });
    persistUnrelatedChange();
    expectOnlyStored(original);

    const fetched = customProviderRepo.get(id)!;
    corrupt(fetched);
    persistUnrelatedChange();
    expectOnlyStored(original);

    const updated = customProviderRepo.update(id, { name: 'Renamed AI' })!;
    const expected = { ...original, name: 'Renamed AI', updatedAt: updated.updatedAt };
    corrupt(updated);
    persistUnrelatedChange();
    expectOnlyStored(expected);

    _resetDbCacheForTests();
    expect(customProviderRepo.list()).toEqual([expected]);
    expect(customProviderRepo.get(id)).toEqual(expected);
    expect(settingsRepo.get().activeProviderId).toBe(id);
  });

  it('reloads custom provider records from the atomic JSON store', () => {
    const created = customProviderRepo.create({
      name: 'Persistent AI',
      baseUrl: 'https://api.example.com/v1',
    });

    _resetDbCacheForTests();

    expect(customProviderRepo.get(created.id)).toEqual(created);
    expect(customProviderRepo.list()).toEqual([created]);
    expect(readDb().customProviders).toEqual([created]);
  });

  it('stores only the safe custom provider fields and never persists credentials', () => {
    const created = customProviderRepo.create({
      name: '  Safe AI  ',
      baseUrl: 'https://api.example.com/v1',
      apiKey: 'test-only-not-a-real-credential',
      credentials: { token: 'test-only-not-a-real-token' },
    } as CustomProviderInput & {
      apiKey: string;
      credentials: { token: string };
    });

    expect(Object.keys(created).sort()).toEqual([
      'baseUrl',
      'configVersion',
      'createdAt',
      'id',
      'name',
      'updatedAt',
    ]);
    expect(readDb().customProviders).toEqual([created]);
    expect(JSON.stringify(readDb())).not.toContain('test-only-not-a-real');
  });

  it('migrates a missing custom provider collection once', () => {
    writeDb({
      settings: { activeProviderId: 'apx24', providerPreferences: {} },
      providerModelCaches: {},
      providerSync: {},
      providerEndpointsCache: {},
    });

    expect(customProviderRepo.list()).toEqual([]);
    expect(settingsRepo.get().activeProviderId).toBe('apx24');
    expect(readDb().customProviders).toEqual([]);

    const migratedBytes = fs.readFileSync(dbFile());
    _resetDbCacheForTests();
    expect(settingsRepo.get().activeProviderId).toBe('apx24');
    expect(fs.readFileSync(dbFile())).toEqual(migratedBytes);
  });

  it('ignores malformed custom records and persists only sanitized fields', () => {
    const valid = customRecord({
      name: '  Kept AI  ',
      baseUrl: 'https://api.example.com/v1/',
    });
    const malformed: unknown[] = [
      null,
      42,
      'not-a-record',
      {},
      { ...valid, id: 'openrouter' },
      { ...valid, id: 'custom_not-a-uuid' },
      { ...valid, name: '   ' },
      { ...valid, baseUrl: 42 },
      { ...valid, baseUrl: 'http://api.example.com/v1' },
      { ...valid, baseUrl: 'https://user:pass@api.example.com/v1' },
      { ...valid, configVersion: 0 },
      { ...valid, configVersion: 1.5 },
      { ...valid, createdAt: 'not-a-date' },
      { ...valid, updatedAt: 42 },
    ];
    writeDb({
      settings: { activeProviderId: CUSTOM_ID, providerPreferences: {} },
      customProviders: [
        ...malformed,
        { ...valid, apiKey: 'test-only-not-a-real-credential' },
        { ...valid, name: 'Duplicate ID' },
      ],
    });

    const expected = customRecord({ name: 'Kept AI' });
    expect(customProviderRepo.list()).toEqual([expected]);
    expect(readDb().customProviders).toEqual([expected]);
    expect(settingsRepo.get().activeProviderId).toBe(CUSTOM_ID);
    expect(JSON.stringify(readDb())).not.toContain('test-only-not-a-real');
  });

  it('keeps an active custom provider ID valid across reloads', () => {
    writeDb({
      settings: { activeProviderId: CUSTOM_ID, providerPreferences: {} },
      customProviders: [customRecord()],
    });

    expect(settingsRepo.get().activeProviderId).toBe(CUSTOM_ID);
    _resetDbCacheForTests();
    expect(settingsRepo.get().activeProviderId).toBe(CUSTOM_ID);
    expect(readDb().settings.activeProviderId).toBe(CUSTOM_ID);
  });

  it('repairs a deleted active custom provider ID to openrouter on reload', () => {
    const created = customProviderRepo.create({
      name: 'Temporary AI',
      baseUrl: 'https://api.example.com/v1',
    });
    settingsRepo.update({ activeProviderId: created.id });

    customProviderRepo.delete(created.id);
    _resetDbCacheForTests();

    expect(customProviderRepo.get(created.id)).toBeUndefined();
    expect(settingsRepo.get().activeProviderId).toBe('openrouter');
    expect(readDb().settings.activeProviderId).toBe('openrouter');
  });

  it('repairs a stale active custom provider ID to openrouter', () => {
    writeDb({
      settings: { activeProviderId: CUSTOM_ID, providerPreferences: {} },
      customProviders: [customRecord({ baseUrl: 'https://user:pass@api.example.com/v1' })],
    });

    expect(customProviderRepo.list()).toEqual([]);
    expect(settingsRepo.get().activeProviderId).toBe('openrouter');
    expect(readDb().settings.activeProviderId).toBe('openrouter');
  });

  it('rejects blank names without mutating an existing record', () => {
    expect(() =>
      customProviderRepo.create({ name: '   ', baseUrl: 'https://api.example.com/v1' }),
    ).toThrow('name');

    const created = customProviderRepo.create({
      name: 'Valid AI',
      baseUrl: 'https://api.example.com/v1',
    });
    expect(() => customProviderRepo.update(created.id, { name: '\t' })).toThrow('name');
    expect(customProviderRepo.get(created.id)).toEqual(created);
  });

  it('returns undefined for unknown custom provider IDs', () => {
    expect(customProviderRepo.get(CUSTOM_ID)).toBeUndefined();
    expect(customProviderRepo.update(CUSTOM_ID, { name: 'Missing AI' })).toBeUndefined();
  });
});
