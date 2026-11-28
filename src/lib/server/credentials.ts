/**
 * Encrypted credential storage (server-side only).
 *
 * The OpenRouter API key is stored AES-256-GCM encrypted at rest in the
 * local data directory. The plaintext key NEVER leaves the server process:
 * it is not sent to the client, not logged, and not included in any API
 * response (only a masked hint is exposed).
 *
 * Priority order for the active key:
 *  1. OPENROUTER_API_KEY environment variable (deployment/CI)
 *  2. Encrypted store (set via Settings UI)
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, scryptSync } from 'crypto';
import fs from 'fs';
import path from 'path';
import type { ApiKeyState } from '@/lib/types';
import { getDataDir } from '@/lib/server/paths';

const CREDENTIALS_FILE = 'credentials.enc.json';

interface EncryptedPayload {
  iv: string;
  salt: string;
  data: string;
  hint?: string;
  lastValidatedAt?: string;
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

function readEncrypted(): EncryptedPayload | null {
  try {
    const raw = fs.readFileSync(credentialsPath(), 'utf8');
    return JSON.parse(raw) as EncryptedPayload;
  } catch {
    return null;
  }
}

function writeEncrypted(payload: EncryptedPayload): void {
  const dir = getDataDir();
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(credentialsPath(), JSON.stringify(payload), { mode: 0o600 });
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
  if (key.length <= 8) return '••••••••';
  return `${key.slice(0, 6)}…${key.slice(-4)}`;
}

export const credentialStore = {
  /** Get the active API key (env first, then encrypted store). */
  getApiKey(): string | null {
    const envKey = process.env.OPENROUTER_API_KEY?.trim();
    if (envKey) return envKey;
    const payload = readEncrypted();
    if (!payload) return null;
    return decrypt(payload);
  },

  /** Persist a new key (encrypted). Returns masked hint. */
  setApiKey(key: string): string {
    const trimmed = key.trim();
    if (!trimmed) throw new Error('API key must not be empty');
    const enc = encrypt(trimmed);
    const payload: EncryptedPayload = {
      ...enc,
      hint: maskKey(trimmed),
      lastValidatedAt: readEncrypted()?.lastValidatedAt,
    };
    writeEncrypted(payload);
    return payload.hint!;
  },

  removeApiKey(): void {
    try {
      fs.rmSync(credentialsPath(), { force: true });
    } catch {
      // ignore — nothing to remove
    }
  },

  /** Status safe to expose to the client. */
  getState(): ApiKeyState {
    const envKey = process.env.OPENROUTER_API_KEY?.trim();
    const payload = readEncrypted();
    if (envKey) {
      return { status: 'configured', hint: `${maskKey(envKey)} (env)` };
    }
    if (payload) {
      const ok = decrypt(payload) !== null;
      return {
        status: ok ? 'configured' : 'invalid',
        hint: ok ? payload.hint : undefined,
        lastValidatedAt: payload.lastValidatedAt,
      };
    }
    return { status: 'not-configured' };
  },

  markValidated(): void {
    const payload = readEncrypted();
    if (payload) {
      payload.lastValidatedAt = new Date().toISOString();
      writeEncrypted(payload);
    }
  },
};