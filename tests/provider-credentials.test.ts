import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { credentialStore } from '@/lib/server/credentials';

let dataDir: string;

function credentialsFile(): string {
  return path.join(dataDir, 'credentials.enc.json');
}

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

function decryptPayload(payload: { iv: string; salt: string; data: string }): string {
  const secret = createHash('sha256').update('test-credential-secret').digest();
  const key = scryptSync(secret, Buffer.from(payload.salt, 'hex'), 32);
  const raw = Buffer.from(payload.data, 'base64');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(payload.iv, 'hex'));
  decipher.setAuthTag(raw.subarray(0, 16));
  return Buffer.concat([decipher.update(raw.subarray(16)), decipher.final()]).toString('utf8');
}

beforeEach(() => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mediaforge-credentials-'));
  vi.stubEnv('DATA_DIR', dataDir);
  vi.stubEnv('MEDIAFORGE_DATA_DIR', dataDir);
  vi.stubEnv('CREDENTIAL_SECRET', 'test-credential-secret');
  vi.stubEnv('OPENROUTER_API_KEY', '');
  vi.stubEnv('APX24_API_KEY', '');
  vi.stubEnv('HORMOUZ_API_KEY', '');
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dataDir, { recursive: true, force: true });
  vi.unstubAllEnvs();
});

describe('provider credential store', () => {
  it('migrates a legacy OpenRouter payload and keeps a byte-for-byte backup', () => {
    const file = credentialsFile();
    const original = JSON.stringify(legacyPayload('sk-or-legacy-key'));
    fs.writeFileSync(file, original, { mode: 0o600 });

    expect(credentialStore.getApiKey('openrouter')).toBe('sk-or-legacy-key');
    const migrated = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(migrated.version).toBe(2);
    expect(Object.keys(migrated.providers)).toEqual(['openrouter']);
    expect(migrated.providers.openrouter.hint).toBe('sk-or-…test');
    expect(migrated.providers.openrouter.lastValidatedAt).toBe('2026-01-01T00:00:00.000Z');
    expect(decryptPayload(migrated.providers.openrouter)).toBe('sk-or-legacy-key');
    expect(fs.readFileSync(`${file}.v1.bak`, 'utf8')).toBe(original);
    expect(fs.readFileSync(file, 'utf8')).not.toContain('sk-or-legacy-key');
  });

  it('does not overwrite an existing legacy backup during migration', () => {
    const file = credentialsFile();
    fs.writeFileSync(file, JSON.stringify(legacyPayload('sk-or-legacy-key')), { mode: 0o600 });
    fs.writeFileSync(`${file}.v1.bak`, 'existing-backup', { mode: 0o600 });

    expect(credentialStore.getApiKey('openrouter')).toBe('sk-or-legacy-key');
    expect(JSON.parse(fs.readFileSync(file, 'utf8')).version).toBe(2);
    expect(fs.readFileSync(`${file}.v1.bak`, 'utf8')).toBe('existing-backup');
  });

  it('isolates encrypted keys by provider and leaves other providers intact on removal', () => {
    credentialStore.setApiKey('openrouter', 'sk-or-openrouter-key');
    credentialStore.setApiKey('apx24', 'sk-apx-separate-key');

    const file = credentialsFile();
    const stored = JSON.parse(fs.readFileSync(file, 'utf8'));
    expect(stored.version).toBe(2);
    expect(Object.keys(stored.providers).sort()).toEqual(['apx24', 'openrouter']);
    expect(decryptPayload(stored.providers.openrouter)).toBe('sk-or-openrouter-key');
    expect(decryptPayload(stored.providers.apx24)).toBe('sk-apx-separate-key');
    expect(fs.readFileSync(file, 'utf8')).not.toContain('sk-or-openrouter-key');
    expect(fs.readFileSync(file, 'utf8')).not.toContain('sk-apx-separate-key');

    const bytesBeforeRead = fs.readFileSync(file);
    expect(credentialStore.getApiKey('openrouter')).toBe('sk-or-openrouter-key');
    expect(credentialStore.getApiKey('apx24')).toBe('sk-apx-separate-key');
    expect(fs.readFileSync(file)).toEqual(bytesBeforeRead);

    credentialStore.removeApiKey('apx24');
    expect(credentialStore.getApiKey('apx24')).toBeNull();
    expect(credentialStore.getState('apx24').status).toBe('not-configured');
    expect(credentialStore.getApiKey('openrouter')).toBe('sk-or-openrouter-key');
    expect(credentialStore.getState('openrouter').status).toBe('configured');
  });

  it('uses only the matching environment override and masks its hint', () => {
    vi.stubEnv('OPENROUTER_API_KEY', '  sk-or-env-key-1234567890abcd  ');
    vi.stubEnv('APX24_API_KEY', '');
    credentialStore.setApiKey('apx24', 'sk-apx-stored-key');

    expect(credentialStore.getApiKey('openrouter')).toBe('sk-or-env-key-1234567890abcd');
    expect(credentialStore.getApiKey('apx24')).toBe('sk-apx-stored-key');
    expect(credentialStore.getState('openrouter')).toEqual({
      status: 'configured',
      hint: 'sk-or-…abcd (env)',
    });
  });

  it('does not fall back to OpenRouter for another or unknown provider', () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'sk-or-env-key');

    expect(credentialStore.getApiKey('apx24')).toBeNull();
    expect(credentialStore.getApiKey('hormouz')).toBeNull();
    expect(credentialStore.getApiKey('custom-provider')).toBeNull();
    expect(credentialStore.getState('apx24')).toEqual({ status: 'not-configured' });
    expect(credentialStore.getState('hormouz')).toEqual({ status: 'not-configured' });
    expect(credentialStore.getState('custom-provider')).toEqual({ status: 'not-configured' });
  });

  it('uses only HORMOUZ_API_KEY for the hormouz built-in and never another provider key', () => {
    vi.stubEnv('OPENROUTER_API_KEY', 'sk-or-env-key');
    vi.stubEnv('APX24_API_KEY', 'sk-apx-env-key');
    vi.stubEnv('HORMOUZ_API_KEY', '  ng-hormouz-env-key-1234567890wxyz  ');

    expect(credentialStore.getApiKey('hormouz')).toBe('ng-hormouz-env-key-1234567890wxyz');
    expect(credentialStore.getState('hormouz')).toEqual({
      status: 'configured',
      hint: 'ng-hor…wxyz (env)',
    });
    expect(credentialStore.getApiKey('openrouter')).toBe('sk-or-env-key');
    expect(credentialStore.getApiKey('apx24')).toBe('sk-apx-env-key');
  });

  it('never reveals a key shorter than the visible hint window in full', () => {
    const hint = credentialStore.setApiKey('openrouter', 'abcdefghij');

    expect(hint).toBe('••••••••');
    expect(hint).not.toContain('abcd');
  });

  it('trims stored keys and returns only a masked hint', () => {
    const hint = credentialStore.setApiKey('openrouter', '  sk-or-stored-key-1234567890abcd  ');

    expect(hint).toBe('sk-or-…abcd');
    expect(credentialStore.getApiKey('openrouter')).toBe('sk-or-stored-key-1234567890abcd');
    expect(credentialStore.getState('openrouter')).toEqual({
      status: 'configured',
      hint: 'sk-or-…abcd',
      lastValidatedAt: undefined,
    });
    expect(fs.readFileSync(credentialsFile(), 'utf8')).not.toContain('sk-or-stored-key');
  });

  it('rejects an empty key without replacing an existing credential', () => {
    credentialStore.setApiKey('openrouter', 'sk-or-existing-key');
    const original = fs.readFileSync(credentialsFile());

    expect(() => credentialStore.setApiKey('openrouter', '   ')).toThrow(
      'API key must not be empty',
    );
    expect(fs.readFileSync(credentialsFile())).toEqual(original);
    expect(credentialStore.getApiKey('openrouter')).toBe('sk-or-existing-key');
  });

  it('marks only the requested provider validated and preserves that timestamp on replacement', () => {
    credentialStore.setApiKey('openrouter', 'sk-or-openrouter-key');
    credentialStore.setApiKey('apx24', 'sk-apx-separate-key');

    credentialStore.markValidated('openrouter');
    const validatedAt = credentialStore.getState('openrouter').lastValidatedAt;
    expect(validatedAt).toEqual(expect.any(String));
    expect(credentialStore.getState('apx24').lastValidatedAt).toBeUndefined();

    credentialStore.setApiKey('openrouter', 'sk-or-replacement-key');
    expect(credentialStore.getState('openrouter').lastValidatedAt).toBe(validatedAt);
    expect(credentialStore.getApiKey('apx24')).toBe('sk-apx-separate-key');
  });

  it('reads a corrupt file as empty but refuses every write without changing its bytes', () => {
    const file = credentialsFile();
    const original = Buffer.from('{ definitely not valid JSON');
    fs.writeFileSync(file, original);

    expect(credentialStore.getApiKey('openrouter')).toBeNull();
    expect(credentialStore.getState('openrouter')).toEqual({ status: 'not-configured' });
    expect(fs.readFileSync(file)).toEqual(original);

    expect(() => credentialStore.setApiKey('openrouter', 'sk-or-new-key')).toThrow(
      /corrupt|invalid/i,
    );
    expect(fs.readFileSync(file)).toEqual(original);
    expect(() => credentialStore.removeApiKey('openrouter')).toThrow(/corrupt|invalid/i);
    expect(fs.readFileSync(file)).toEqual(original);
    expect(() => credentialStore.markValidated('openrouter')).toThrow(/corrupt|invalid/i);
    expect(fs.readFileSync(file)).toEqual(original);
    expect(() => credentialStore.removeAllApiKeys()).toThrow(/corrupt|invalid/i);
    expect(fs.readFileSync(file)).toEqual(original);
  });

  it('refuses to overwrite a structurally invalid version-2 file', () => {
    const file = credentialsFile();
    const original = Buffer.from(JSON.stringify({ version: 2, providers: [] }));
    fs.writeFileSync(file, original);

    expect(credentialStore.getApiKey('openrouter')).toBeNull();
    expect(() => credentialStore.setApiKey('openrouter', 'sk-or-new-key')).toThrow(
      /corrupt|invalid/i,
    );
    expect(fs.readFileSync(file)).toEqual(original);
  });

  it('preserves the previous version-2 file and cleans its temporary file when rename fails', () => {
    credentialStore.setApiKey('openrouter', 'sk-or-existing-key');
    const file = credentialsFile();
    const original = fs.readFileSync(file);
    vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
      throw new Error('rename failed');
    });

    expect(() => credentialStore.setApiKey('openrouter', 'sk-or-replacement-key')).toThrow(
      'rename failed',
    );
    expect(fs.readFileSync(file)).toEqual(original);
    expect(credentialStore.getApiKey('openrouter')).toBe('sk-or-existing-key');
    expect(fs.readdirSync(dataDir)).toEqual(['credentials.enc.json']);
  });

  it('preserves the legacy file when creating its backup fails', () => {
    const file = credentialsFile();
    const original = JSON.stringify(legacyPayload('sk-or-legacy-key'));
    fs.writeFileSync(file, original, { mode: 0o600 });
    vi.spyOn(fs, 'copyFileSync').mockImplementationOnce(() => {
      throw new Error('backup failed');
    });

    expect(() => credentialStore.setApiKey('apx24', 'sk-apx-new-key')).toThrow('backup failed');
    expect(fs.readFileSync(file, 'utf8')).toBe(original);
    expect(fs.existsSync(`${file}.v1.bak`)).toBe(false);
  });

  it('preserves the legacy file when the atomic migration rename fails', () => {
    const file = credentialsFile();
    const original = JSON.stringify(legacyPayload('sk-or-legacy-key'));
    fs.writeFileSync(file, original, { mode: 0o600 });
    vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
      throw new Error('rename failed');
    });

    expect(() => credentialStore.setApiKey('apx24', 'sk-apx-new-key')).toThrow('rename failed');
    expect(fs.readFileSync(file, 'utf8')).toBe(original);
    expect(fs.readFileSync(`${file}.v1.bak`, 'utf8')).toBe(original);
    expect(fs.readdirSync(dataDir).sort()).toEqual([
      'credentials.enc.json',
      'credentials.enc.json.v1.bak',
    ]);
  });

  it('removes the version-2 store and legacy backup together', () => {
    const file = credentialsFile();
    fs.writeFileSync(file, JSON.stringify(legacyPayload('sk-or-legacy-key')), { mode: 0o600 });
    credentialStore.getApiKey('openrouter');
    expect(fs.existsSync(`${file}.v1.bak`)).toBe(true);

    credentialStore.removeAllApiKeys();

    expect(fs.existsSync(file)).toBe(false);
    expect(fs.existsSync(`${file}.v1.bak`)).toBe(false);
    expect(credentialStore.getApiKey('openrouter')).toBeNull();
  });

  it.skipIf(process.platform === 'win32')(
    'uses owner-only permissions for the store and legacy backup',
    () => {
      const file = credentialsFile();
      fs.writeFileSync(file, JSON.stringify(legacyPayload('sk-or-legacy-key')), { mode: 0o600 });

      credentialStore.setApiKey('apx24', 'sk-apx-separate-key');

      expect(fs.statSync(file).mode & 0o777).toBe(0o600);
      expect(fs.statSync(`${file}.v1.bak`).mode & 0o777).toBe(0o600);
    },
  );
});
