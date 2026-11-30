/**
 * Encrypted per-provider credential storage (server-side only).
 *
 * API keys are stored AES-256-GCM encrypted at rest in the local data
 * directory. Version 2 keeps an independently encrypted payload per provider.
 * Plaintext keys never leave the server process: they are not sent to the
 * client, logged, or included in API responses (only masked hints are exposed).
 *
 * Priority order for each provider:
 *  1. Its provider-specific environment variable (deployment/CI)
 *  2. Its encrypted payload in the version-2 store (set via Settings UI)
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'crypto';
import fs from 'fs';
import path from 'path';
import type { ApiKeyState } from '@/lib/types';
import { getDataDir } from '@/lib/server/paths';

const CREDENTIALS_FILE = 'credentials.enc.json';
const LEGACY_BACKUP_SUFFIX = '.v1.bak';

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
  if (providerId === 'hormouz') return process.env.HORMOUZ_API_KEY?.trim() || undefined;
  if (providerId === 'bananaai') return process.env.BANANAAI_API_KEY?.trim() || undefined;
  return undefined;
}

function getSecret(): Buffer {
  const explicit = process.env.CREDENTIAL_SECRET;
  if (explicit) return createHash('sha256').update(explicit).digest();
  // Derive a machine-specific secret. This is obfuscation-grade protection
  // for local desktop use; document-level security relies on OS file perms.
  const machine = process.env.USERNAME ?? process.env.USER ?? 'mediaforge';
  const home = process.env.USERPROFILE ?? process.env.HOME ?? 'mediaforge';
  return scryptSync(`mediaforge::${machine}::${home}`, 'mediaforge-credential-salt', 32);
}

function credentialsPath(): string {
  return path.join(getDataDir(), CREDENTIALS_FILE);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isEncryptedPayload(value: unknown): value is EncryptedPayload {
  return (
    isRecord(value) &&
    typeof value.iv === 'string' &&
    typeof value.salt === 'string' &&
    typeof value.data === 'string' &&
    (value.hint === undefined || typeof value.hint === 'string') &&
    (value.lastValidatedAt === undefined || typeof value.lastValidatedAt === 'string')
  );
}

function isCredentialFileV2(value: unknown): value is CredentialFileV2 {
  return (
    isRecord(value) &&
    value.version === 2 &&
    isRecord(value.providers) &&
    Object.values(value.providers).every(isEncryptedPayload)
  );
}

function isErrnoException(error: unknown): error is NodeJS.ErrnoException {
  return isRecord(error) && typeof error.code === 'string';
}

function corruptStoreError(): Error {
  return new Error(
    'Credential file is corrupt or uses an unsupported format; refusing to overwrite it',
  );
}

function payloadFor(store: CredentialFileV2, providerId: string): EncryptedPayload | undefined {
  return Object.prototype.hasOwnProperty.call(store.providers, providerId)
    ? store.providers[providerId]
    : undefined;
}

function putPayload(store: CredentialFileV2, providerId: string, payload: EncryptedPayload): void {
  // defineProperty keeps special keys such as "__proto__" as isolated own
  // properties instead of mutating the providers object's prototype.
  Object.defineProperty(store.providers, providerId, {
    value: payload,
    enumerable: true,
    configurable: true,
    writable: true,
  });
}

function writeStore(store: CredentialFileV2): void {
  const file = credentialsPath();
  const tmp = `${file}.${process.pid}.${randomBytes(8).toString('hex')}.tmp`;
  try {
    fs.writeFileSync(tmp, `${JSON.stringify(store, null, 2)}\n`, { mode: 0o600 });
    // Explicit chmod also protects replacement files on POSIX when process
    // umask or platform behavior would otherwise broaden the creation mode.
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, file);
  } catch (error) {
    try {
      fs.rmSync(tmp, { force: true });
    } catch {
      // Preserve the original error; the destination has not been replaced.
    }
    throw error;
  }
}

function backupLegacyFile(file: string): void {
  const backup = `${file}${LEGACY_BACKUP_SUFFIX}`;
  try {
    fs.copyFileSync(file, backup, fs.constants.COPYFILE_EXCL);
  } catch (error) {
    if (isErrnoException(error) && error.code === 'EEXIST') return;
    throw error;
  }
  fs.chmodSync(backup, 0o600);
}

/**
 * Read the version-2 store, migrating the legacy single OpenRouter payload.
 * Reads treat corrupt content as empty. Write callers opt into fail-closed
 * behavior so corrupt bytes can never be silently replaced.
 */
function readStore(forWrite = false): CredentialFileV2 {
  const file = credentialsPath();
  let raw: string;
  try {
    raw = fs.readFileSync(file, 'utf8');
  } catch (error) {
    if (isErrnoException(error) && error.code === 'ENOENT') return emptyStore();
    throw error;
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    if (forWrite) throw corruptStoreError();
    return emptyStore();
  }

  if (isCredentialFileV2(parsed)) return parsed;

  if (isEncryptedPayload(parsed)) {
    const migrated: CredentialFileV2 = {
      version: 2,
      providers: { openrouter: parsed },
    };
    // The original remains untouched until the backup exists and the atomic
    // replacement succeeds. COPYFILE_EXCL prevents clobbering an older backup.
    backupLegacyFile(file);
    writeStore(migrated);
    return migrated;
  }

  if (forWrite) throw corruptStoreError();
  return emptyStore();
}

function encrypt(plaintext: string): { iv: string; salt: string; data: string } {
  const iv = randomBytes(12);
  const salt = randomBytes(16);
  const key = scryptSync(getSecret(), salt, 32);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return {
    iv: iv.toString('hex'),
    salt: salt.toString('hex'),
    data: Buffer.concat([tag, enc]).toString('base64'),
  };
}

function decrypt(payload: EncryptedPayload): string | null {
  try {
    const key = scryptSync(getSecret(), Buffer.from(payload.salt, 'hex'), 32);
    const raw = Buffer.from(payload.data, 'base64');
    const tag = raw.subarray(0, 16);
    const enc = raw.subarray(16);
    const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(payload.iv, 'hex'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(enc), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/** Masked hint like "sk-or-…x4f2a" — safe to display. */
export function maskKey(key: string): string {
  if (key.length < 20) return '••••••••';
  return `${key.slice(0, 6)}…${key.slice(-4)}`;
}

export const credentialStore = {
  /** Get a provider's API key (matching env override first, then encrypted store). */
  getApiKey(providerId: string): string | null {
    const envKey = envKeyFor(providerId);
    if (envKey) return envKey;
    const payload = payloadFor(readStore(), providerId);
    return payload ? decrypt(payload) : null;
  },

  /** Persist a provider's key (encrypted). Returns its masked hint. */
  setApiKey(providerId: string, key: string): string {
    const trimmed = key.trim();
    if (!trimmed) throw new Error('API key must not be empty');
    const store = readStore(true);
    const previous = payloadFor(store, providerId);
    const payload: EncryptedPayload = {
      ...encrypt(trimmed),
      hint: maskKey(trimmed),
      lastValidatedAt: previous?.lastValidatedAt,
    };
    putPayload(store, providerId, payload);
    writeStore(store);
    return payload.hint!;
  },

  removeApiKey(providerId: string): void {
    const store = readStore(true);
    delete store.providers[providerId];
    writeStore(store);
  },

  removeAllApiKeys(): void {
    // Validate before deleting so corrupt credential bytes are never destroyed.
    readStore(true);
    const file = credentialsPath();
    fs.rmSync(file, { force: true });
    fs.rmSync(`${file}${LEGACY_BACKUP_SUFFIX}`, { force: true });
  },

  /** Status safe to expose to the client. */
  getState(providerId: string): ApiKeyState {
    const envKey = envKeyFor(providerId);
    if (envKey) return { status: 'configured', hint: `${maskKey(envKey)} (env)` };
    const payload = payloadFor(readStore(), providerId);
    if (!payload) return { status: 'not-configured' };
    const valid = decrypt(payload) !== null;
    return {
      status: valid ? 'configured' : 'invalid',
      hint: valid ? payload.hint : undefined,
      lastValidatedAt: payload.lastValidatedAt,
    };
  },

  markValidated(providerId: string): void {
    const store = readStore(true);
    const payload = payloadFor(store, providerId);
    if (!payload) return;
    payload.lastValidatedAt = new Date().toISOString();
    writeStore(store);
  },
};
