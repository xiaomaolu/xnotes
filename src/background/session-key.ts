import {
  base64ToBytes,
  bytesToBase64,
  DEFAULT_PBKDF2_ITERATIONS,
  deriveRawKeyBytes,
  generateSaltBase64,
  type KeyMaterial,
} from '../core/crypto';
import type { SessionLockPolicy } from '../core/schema';
import { getSyncStatus, updateSyncStatus } from '../core/storage';

const SESSION_KEY_STORAGE = 'xnotes_session_key_v1';

interface StoredSessionKey {
  rawKeyBase64: string;
  salt: string;
  iterations: number;
  expiresAt: number | null;
}

export async function getSessionKeyMaterial(): Promise<{
  material: KeyMaterial | null;
  expiresAt: number | null;
}> {
  const res = await chrome.storage.session.get(SESSION_KEY_STORAGE);
  const stored = res[SESSION_KEY_STORAGE] as StoredSessionKey | undefined;
  if (!stored) return { material: null, expiresAt: null };
  if (stored.expiresAt !== null && Date.now() > stored.expiresAt) {
    await clearSessionKey();
    return { material: null, expiresAt: null };
  }
  return {
    material: {
      rawKeyBytes: base64ToBytes(stored.rawKeyBase64),
      salt: stored.salt,
      iterations: stored.iterations,
    },
    expiresAt: stored.expiresAt,
  };
}

export async function saveSessionKeyMaterial(
  material: KeyMaterial,
  lockPolicy: SessionLockPolicy,
): Promise<number | null> {
  await updateSyncStatus({
    vaultSalt: material.salt,
    vaultIterations: material.iterations,
  });

  if (lockPolicy === 'manual_only') {
    await clearSessionKey();
    return null;
  }

  const expiresAt = lockPolicy === '30m' ? Date.now() + 30 * 60 * 1000 : null;
  const payload: StoredSessionKey = {
    rawKeyBase64: bytesToBase64(material.rawKeyBytes),
    salt: material.salt,
    iterations: material.iterations,
    expiresAt,
  };
  await chrome.storage.session.set({ [SESSION_KEY_STORAGE]: payload });
  return expiresAt;
}

export async function unlockSessionWithPassphrase(
  passphrase: string,
  lockPolicy: SessionLockPolicy,
): Promise<{ material: KeyMaterial; expiresAt: number | null }> {
  const status = await getSyncStatus();
  const salt = status.vaultSalt ?? generateSaltBase64();
  const iterations = status.vaultIterations || DEFAULT_PBKDF2_ITERATIONS;
  const rawKeyBytes = await deriveRawKeyBytes(passphrase, salt, iterations);
  const material: KeyMaterial = { rawKeyBytes, salt, iterations };
  const expiresAt = await saveSessionKeyMaterial(material, lockPolicy);
  return { material, expiresAt };
}

export async function clearSessionKey(): Promise<void> {
  await chrome.storage.session.remove(SESSION_KEY_STORAGE);
}
