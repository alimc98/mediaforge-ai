import fs from 'fs';
import os from 'os';
import path from 'path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  APX24_PROVIDER,
  BANANAAI_PROVIDER,
  HORMOUZ_PROVIDER,
  OPENROUTER_PROVIDER,
} from '@/lib/providers/registry';
import type { CustomProviderRecord } from '@/lib/providers/types';
import { _resetDbCacheForTests, customProviderRepo } from '@/lib/server/db';
import { getProviderDefinition, listProviderDefinitions } from '@/lib/server/provider-registry';

const CUSTOM_ID = 'custom_22222222-2222-4222-8222-222222222222';
const CREATED_AT = '2026-02-01T00:00:00.000Z';
const UPDATED_AT = '2026-02-02T00:00:00.000Z';

let tempDir: string;
let dataDir: string;
let mediaDir: string;

function dbFile(): string {
  return path.join(dataDir, 'mediaforge.json');
}

function writeDb(value: unknown): void {
  fs.writeFileSync(dbFile(), JSON.stringify(value));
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

function localImports(filePath: string): string[] {
  const source = ts.createSourceFile(
    filePath,
    fs.readFileSync(filePath, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const imports: string[] = [];
  for (const statement of source.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      imports.push(statement.moduleSpecifier.text);
    }
  }
  return imports;
}

beforeEach(() => {
  tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mediaforge-dynamic-provider-'));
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
  vi.unstubAllEnvs();
  fs.rmSync(tempDir, { recursive: true, force: true });
});

describe('dynamic provider registry', () => {
  it('returns the immutable built-in definitions unchanged', () => {
    const definitions = listProviderDefinitions();

    expect(definitions.map((provider) => provider.id)).toEqual([
      'openrouter',
      'apx24',
      'hormouz',
      'bananaai',
    ]);
    expect(definitions[0]).toBe(OPENROUTER_PROVIDER);
    expect(definitions[1]).toBe(APX24_PROVIDER);
    expect(definitions[2]).toBe(HORMOUZ_PROVIDER);
    expect(definitions[3]).toBe(BANANAAI_PROVIDER);
    expect(getProviderDefinition('openrouter')).toBe(OPENROUTER_PROVIDER);
    expect(getProviderDefinition('apx24')).toBe(APX24_PROVIDER);
    expect(getProviderDefinition('hormouz')).toBe(HORMOUZ_PROVIDER);
    expect(getProviderDefinition('bananaai')).toBe(BANANAAI_PROVIDER);
    expect(Object.isFrozen(definitions[0])).toBe(true);
    expect(Object.isFrozen(definitions[1])).toBe(true);
    expect(Object.isFrozen(definitions[2])).toBe(true);
    expect(Object.isFrozen(definitions[3])).toBe(true);
  });

  it('maps a persisted custom record to the generic OpenAI-compatible definition shape', () => {
    writeDb({ customProviders: [customRecord({ updatedAt: UPDATED_AT })] });

    expect(getProviderDefinition(CUSTOM_ID)).toEqual({
      id: CUSTOM_ID,
      name: 'Local AI',
      kind: 'openai-compatible',
      baseUrl: 'https://api.example.com/v1',
      builtIn: false,
      logo: '/providers/custom.svg',
      // This is the potential transport contract only. The adapter gates video
      // exposure on explicit catalog capability metadata in a later task.
      videoContract: 'apx',
      configVersion: 1,
      createdAt: CREATED_AT,
      updatedAt: UPDATED_AT,
    });
  });

  it('lists built-ins first and reflects custom updates and deletions', () => {
    const first = customProviderRepo.create({
      name: 'First AI',
      baseUrl: 'https://first.example.com/v1',
    });
    const second = customProviderRepo.create({
      name: 'Second AI',
      baseUrl: 'https://second.example.com/v1',
    });

    expect(listProviderDefinitions().map((provider) => provider.id)).toEqual([
      'openrouter',
      'apx24',
      'hormouz',
      'bananaai',
      first.id,
      second.id,
    ]);

    const moved = customProviderRepo.update(first.id, {
      name: 'Moved AI',
      baseUrl: 'https://moved.example.com/v1',
    });
    expect(getProviderDefinition(first.id)).toMatchObject({
      name: 'Moved AI',
      baseUrl: 'https://moved.example.com/v1',
      configVersion: 2,
      createdAt: moved?.createdAt,
      updatedAt: moved?.updatedAt,
    });

    customProviderRepo.delete(first.id);
    expect(getProviderDefinition(first.id)).toBeUndefined();
    expect(listProviderDefinitions().map((provider) => provider.id)).toEqual([
      'openrouter',
      'apx24',
      'hormouz',
      'bananaai',
      second.id,
    ]);
  });

  it('does not resolve unknown or malformed IDs', () => {
    expect(getProviderDefinition('nonexistent')).toBeUndefined();
    expect(getProviderDefinition(CUSTOM_ID)).toBeUndefined();
    expect(getProviderDefinition('../openrouter')).toBeUndefined();
  });

  it('keeps db validation on the pure registry with a one-way dynamic registry dependency', () => {
    const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
    const dbImports = localImports(path.join(projectRoot, 'src/lib/server/db.ts'));
    const dynamicRegistryImports = localImports(
      path.join(projectRoot, 'src/lib/server/provider-registry.ts'),
    );

    expect(dbImports).toContain('@/lib/providers/registry');
    expect(dbImports).not.toContain('@/lib/server/provider-registry');
    expect(dynamicRegistryImports).toEqual(
      expect.arrayContaining(['@/lib/providers/registry', '@/lib/server/db']),
    );
  });
});
