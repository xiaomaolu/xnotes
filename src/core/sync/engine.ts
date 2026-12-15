import {
  DEFAULT_PBKDF2_ITERATIONS,
  decryptWithKeyMaterial,
  deriveRawKeyBytes,
  encryptWithKeyMaterial,
  generateSaltBase64,
  SaltMismatchError,
  type KeyMaterial,
} from '../crypto';
import {
  isEncryptedEnvelope,
  mergeNoteDatabases,
  parseNotesDatabase,
  type NotesDatabase,
} from '../schema';
import { PreconditionFailedError, type SyncProvider } from './types';

export interface SyncRunInput {
  provider: SyncProvider;
  getLocalDb: () => Promise<NotesDatabase>;
  saveLocalDb: (db: NotesDatabase) => Promise<void>;
  /** Session derived key material (preferred so plaintext passphrase is never stored) */
  keyMaterial?: KeyMaterial | null;
  /** Optional one-shot plaintext passphrase (used on first unlock / salt alignment / paranoid mode) */
  passphrase?: string;
  /** Callback when remote envelope introduces a salt that should replace local cached key material */
  onKeyMaterialAligned?: (material: KeyMaterial) => Promise<void>;
  maxRetries?: number;
}

export interface SyncRunResult {
  etag?: string;
  pushed: boolean;
  pulled: boolean;
  conflictsResolved: number;
  activeNotesCount: number;
  material: KeyMaterial;
}

export async function runEncryptedSync(input: SyncRunInput): Promise<SyncRunResult> {
  const maxRetries = input.maxRetries ?? 3;
  let currentMaterial = input.keyMaterial ?? null;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const remoteBlob = await input.provider.pull();
    const localDb = await input.getLocalDb();

    let remoteDb: NotesDatabase | null = null;
    if (remoteBlob && remoteBlob.content.trim()) {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(remoteBlob.content);
      } catch {
        throw new Error('远端同步文件不是合法的 JSON 密文信封');
      }
      if (!isEncryptedEnvelope(parsedJson)) {
        throw new Error('远端文件不是有效的 XNotes AES-256-GCM 密文格式');
      }

      // Align key material with remote envelope salt if needed
      if (
        !currentMaterial ||
        currentMaterial.salt !== parsedJson.salt ||
        currentMaterial.iterations !== parsedJson.iterations
      ) {
        if (!input.passphrase) {
          throw new SaltMismatchError(parsedJson.salt, parsedJson.iterations);
        }
        const rawKeyBytes = await deriveRawKeyBytes(
          input.passphrase,
          parsedJson.salt,
          parsedJson.iterations,
        );
        currentMaterial = {
          rawKeyBytes,
          salt: parsedJson.salt,
          iterations: parsedJson.iterations,
        };
        if (input.onKeyMaterialAligned) {
          await input.onKeyMaterialAligned(currentMaterial);
        }
      }

      const plaintext = await decryptWithKeyMaterial(parsedJson, currentMaterial);
      remoteDb = parseNotesDatabase(JSON.parse(plaintext));
    } else if (!currentMaterial) {
      if (!input.passphrase) {
        throw new Error('请先输入同步口令以初始化端到端加密密钥');
      }
      const salt = generateSaltBase64();
      const iterations = DEFAULT_PBKDF2_ITERATIONS;
      const rawKeyBytes = await deriveRawKeyBytes(input.passphrase, salt, iterations);
      currentMaterial = { rawKeyBytes, salt, iterations };
      if (input.onKeyMaterialAligned) {
        await input.onKeyMaterialAligned(currentMaterial);
      }
    }

    let mergedDb = localDb;
    let changedLocal = false;
    let shouldPush = false;
    let conflictsResolved = 0;

    if (remoteDb) {
      const merged = mergeNoteDatabases(localDb, remoteDb);
      mergedDb = merged.merged;
      changedLocal = merged.changedLocal;
      shouldPush = merged.changedRemote;
      conflictsResolved = merged.conflictsResolved;
    } else {
      // Remote has no file yet — push local state even if empty to initialize vault
      shouldPush = true;
    }

    if (changedLocal) {
      await input.saveLocalDb(mergedDb);
    }

    let finalEtag = remoteBlob?.etag;

    if (shouldPush) {
      const envelope = await encryptWithKeyMaterial(JSON.stringify(mergedDb), currentMaterial);
      const encoded = JSON.stringify(envelope);
      try {
        const pushRes = await input.provider.push(encoded, remoteBlob?.etag);
        finalEtag = pushRes.etag ?? finalEtag;
      } catch (err) {
        if (err instanceof PreconditionFailedError && attempt < maxRetries - 1) {
          continue;
        }
        throw err;
      }
    }

    const activeNotesCount = Object.values(mergedDb.notes).filter(
      (n) => n.deletedAt === null && (n.note.trim().length > 0 || n.tags.length > 0),
    ).length;

    return {
      etag: finalEtag,
      pushed: shouldPush,
      pulled: Boolean(remoteDb),
      conflictsResolved,
      activeNotesCount,
      material: currentMaterial,
    };
  }

  throw new Error('同步冲突重试次数已达上限，请稍后再试');
}

export interface RotatePassphraseInput {
  provider: SyncProvider;
  getLocalDb: () => Promise<NotesDatabase>;
  saveLocalDb: (db: NotesDatabase) => Promise<void>;
  currentMaterial?: KeyMaterial | null;
  currentPassphrase?: string;
  newPassphrase: string;
  maxRetries?: number;
}

export interface RotatePassphraseResult {
  etag?: string;
  activeNotesCount: number;
  material: KeyMaterial;
}

/**
 * Safely rotate the E2EE sync passphrase:
 * Pull & decrypt latest remote vault -> merge with local -> derive fresh salt + key from newPassphrase
 * -> re-encrypt with fresh IV -> push to remote (with optimistic concurrency retry).
 */
export async function rotateEncryptedPassphrase(
  input: RotatePassphraseInput,
): Promise<RotatePassphraseResult> {
  const maxRetries = input.maxRetries ?? 3;
  let currentMaterial = input.currentMaterial ?? null;

  for (let attempt = 0; attempt < maxRetries; attempt++) {
    const remoteBlob = await input.provider.pull();
    const localDb = await input.getLocalDb();

    let mergedDb = localDb;
    if (remoteBlob && remoteBlob.content.trim()) {
      let parsedJson: unknown;
      try {
        parsedJson = JSON.parse(remoteBlob.content);
      } catch {
        throw new Error('Remote sync file is not a valid JSON ciphertext envelope');
      }
      if (!isEncryptedEnvelope(parsedJson)) {
        throw new Error('Remote file is not a valid XNotes AES-256-GCM envelope');
      }

      if (
        !currentMaterial ||
        currentMaterial.salt !== parsedJson.salt ||
        currentMaterial.iterations !== parsedJson.iterations
      ) {
        if (!input.currentPassphrase) {
          throw new SaltMismatchError(parsedJson.salt, parsedJson.iterations);
        }
        const rawKeyBytes = await deriveRawKeyBytes(
          input.currentPassphrase,
          parsedJson.salt,
          parsedJson.iterations,
        );
        currentMaterial = {
          rawKeyBytes,
          salt: parsedJson.salt,
          iterations: parsedJson.iterations,
        };
      }

      const plaintext = await decryptWithKeyMaterial(parsedJson, currentMaterial);
      const remoteDb = parseNotesDatabase(JSON.parse(plaintext));
      const merged = mergeNoteDatabases(localDb, remoteDb);
      mergedDb = merged.merged;
      if (merged.changedLocal) {
        await input.saveLocalDb(mergedDb);
      }
    }

    const newSalt = generateSaltBase64();
    const newIterations = DEFAULT_PBKDF2_ITERATIONS;
    const newRawKeyBytes = await deriveRawKeyBytes(input.newPassphrase, newSalt, newIterations);
    const newMaterial: KeyMaterial = {
      rawKeyBytes: newRawKeyBytes,
      salt: newSalt,
      iterations: newIterations,
    };

    const envelope = await encryptWithKeyMaterial(JSON.stringify(mergedDb), newMaterial);
    const encoded = JSON.stringify(envelope);

    try {
      const pushRes = await input.provider.push(encoded, remoteBlob?.etag);
      const activeNotesCount = Object.values(mergedDb.notes).filter(
        (n) => n.deletedAt === null && (n.note.trim().length > 0 || n.tags.length > 0),
      ).length;

      return {
        etag: pushRes.etag ?? remoteBlob?.etag,
        activeNotesCount,
        material: newMaterial,
      };
    } catch (err) {
      if (err instanceof PreconditionFailedError && attempt < maxRetries - 1) {
        continue;
      }
      throw err;
    }
  }

  throw new Error('Max retries exceeded while rotating passphrase');
}
