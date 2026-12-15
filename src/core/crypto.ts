import type { EncryptedEnvelope } from './schema';
import { isEncryptedEnvelope } from './schema';

export const DEFAULT_PBKDF2_ITERATIONS = 600_000;
const SALT_BYTES = 16;
const IV_BYTES = 12;

export class InvalidPassphraseError extends Error {
  constructor(message = '解密失败：同步口令错误或密文已损坏') {
    super(message);
    this.name = 'InvalidPassphraseError';
  }
}

export class SaltMismatchError extends Error {
  readonly remoteSalt: string;
  readonly remoteIterations: number;

  constructor(remoteSalt: string, remoteIterations: number) {
    super('远端加密盐值与当前会话不一致，请重新输入同步口令以解锁');
    this.name = 'SaltMismatchError';
    this.remoteSalt = remoteSalt;
    this.remoteIterations = remoteIterations;
  }
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunkSize = 0x8000;
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

export function generateSaltBase64(): string {
  const salt = new Uint8Array(SALT_BYTES);
  globalThis.crypto.getRandomValues(salt);
  return bytesToBase64(salt);
}

function generateIv(): Uint8Array {
  const iv = new Uint8Array(IV_BYTES);
  globalThis.crypto.getRandomValues(iv);
  return iv;
}

/**
 * Derive raw 256-bit AES key bytes using PBKDF2-SHA256.
 * Keeping only derived key bytes in memory (chrome.storage.session) ensures
 * the plaintext passphrase is never persisted anywhere.
 */
export async function deriveRawKeyBytes(
  passphrase: string,
  saltBase64: string,
  iterations = DEFAULT_PBKDF2_ITERATIONS,
): Promise<Uint8Array> {
  const subtle = globalThis.crypto.subtle;
  const enc = new TextEncoder();
  const baseKey = await subtle.importKey('raw', enc.encode(passphrase), 'PBKDF2', false, ['deriveBits']);
  const salt = base64ToBytes(saltBase64);
  const bits = await subtle.deriveBits(
    {
      name: 'PBKDF2',
      hash: 'SHA-256',
      salt: salt as BufferSource,
      iterations,
    },
    baseKey,
    256,
  );
  return new Uint8Array(bits);
}

async function importAesGcmKey(rawKeyBytes: Uint8Array): Promise<CryptoKey> {
  return globalThis.crypto.subtle.importKey('raw', rawKeyBytes as BufferSource, { name: 'AES-GCM' }, false, [
    'encrypt',
    'decrypt',
  ]);
}

async function compressUtf8(text: string): Promise<{ bytes: Uint8Array; compression: 'gzip' | 'none' }> {
  const raw = new TextEncoder().encode(text);
  if (typeof CompressionStream === 'undefined') {
    return { bytes: raw, compression: 'none' };
  }
  const stream = new Blob([raw]).stream().pipeThrough(new CompressionStream('gzip'));
  const buf = await new Response(stream).arrayBuffer();
  return { bytes: new Uint8Array(buf), compression: 'gzip' };
}

async function decompressUtf8(bytes: Uint8Array, compression: 'gzip' | 'none'): Promise<string> {
  if (compression === 'none') {
    return new TextDecoder().decode(bytes);
  }
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('当前运行环境不支持 gzip 解压');
  }
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream('gzip'));
  const buf = await new Response(stream).arrayBuffer();
  return new TextDecoder().decode(buf);
}

export interface KeyMaterial {
  rawKeyBytes: Uint8Array;
  salt: string;
  iterations: number;
}

/**
 * Encrypt plaintext JSON string into a self-describing AES-256-GCM envelope.
 * Always generates a fresh 96-bit random IV.
 */
export async function encryptWithKeyMaterial(
  plaintext: string,
  material: KeyMaterial,
): Promise<EncryptedEnvelope> {
  const key = await importAesGcmKey(material.rawKeyBytes);
  const iv = generateIv();
  const { bytes: payload, compression } = await compressUtf8(plaintext);

  const encrypted = await globalThis.crypto.subtle.encrypt(
    {
      name: 'AES-GCM',
      iv: iv as BufferSource,
    },
    key,
    payload as BufferSource,
  );

  return {
    version: 1,
    kdf: 'PBKDF2-SHA256',
    iterations: material.iterations,
    salt: material.salt,
    cipher: 'AES-256-GCM',
    iv: bytesToBase64(iv),
    compression,
    ciphertext: bytesToBase64(new Uint8Array(encrypted)),
  };
}

export async function encryptWithPassphrase(
  plaintext: string,
  passphrase: string,
  options?: { salt?: string; iterations?: number },
): Promise<EncryptedEnvelope> {
  const salt = options?.salt ?? generateSaltBase64();
  const iterations = options?.iterations ?? DEFAULT_PBKDF2_ITERATIONS;
  const rawKeyBytes = await deriveRawKeyBytes(passphrase, salt, iterations);
  return encryptWithKeyMaterial(plaintext, { rawKeyBytes, salt, iterations });
}

export async function decryptWithKeyMaterial(
  envelope: EncryptedEnvelope,
  material: KeyMaterial,
): Promise<string> {
  if (!isEncryptedEnvelope(envelope)) {
    throw new Error('无效的密文信封格式');
  }
  if (envelope.salt !== material.salt || envelope.iterations !== material.iterations) {
    throw new SaltMismatchError(envelope.salt, envelope.iterations);
  }

  const key = await importAesGcmKey(material.rawKeyBytes);
  const iv = base64ToBytes(envelope.iv);
  const ciphertext = base64ToBytes(envelope.ciphertext);

  let decrypted: ArrayBuffer;
  try {
    decrypted = await globalThis.crypto.subtle.decrypt(
      {
        name: 'AES-GCM',
        iv: iv as BufferSource,
      },
      key,
      ciphertext as BufferSource,
    );
  } catch {
    throw new InvalidPassphraseError();
  }

  return decompressUtf8(new Uint8Array(decrypted), envelope.compression ?? 'none');
}

export async function decryptWithPassphrase(
  envelope: EncryptedEnvelope,
  passphrase: string,
): Promise<string> {
  if (!isEncryptedEnvelope(envelope)) {
    throw new Error('无效的密文信封格式');
  }
  const rawKeyBytes = await deriveRawKeyBytes(passphrase, envelope.salt, envelope.iterations);
  return decryptWithKeyMaterial(envelope, {
    rawKeyBytes,
    salt: envelope.salt,
    iterations: envelope.iterations,
  });
}

/**
 * Wrap the derived 256-bit vault key using a hardware-derived 256-bit KEK
 * (e.g. WebAuthn PRF output from Touch ID / Windows Hello) with AES-256-GCM.
 */
export async function wrapVaultKeyWithHardwareKek(
  vaultRawKeyBytes: Uint8Array,
  hardwareKekBytes: Uint8Array,
): Promise<{ wrapIv: string; wrappedKey: string }> {
  const kek = await importAesGcmKey(hardwareKekBytes);
  const iv = generateIv();
  const encrypted = await globalThis.crypto.subtle.encrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    kek,
    vaultRawKeyBytes as BufferSource,
  );
  return {
    wrapIv: bytesToBase64(iv),
    wrappedKey: bytesToBase64(new Uint8Array(encrypted)),
  };
}

/**
 * Unwrap the derived 256-bit vault key using the hardware-derived 256-bit KEK.
 */
export async function unwrapVaultKeyWithHardwareKek(
  wrappedKeyBase64: string,
  wrapIvBase64: string,
  hardwareKekBytes: Uint8Array,
): Promise<Uint8Array> {
  const kek = await importAesGcmKey(hardwareKekBytes);
  const iv = base64ToBytes(wrapIvBase64);
  const ciphertext = base64ToBytes(wrappedKeyBase64);
  const decrypted = await globalThis.crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: iv as BufferSource },
    kek,
    ciphertext as BufferSource,
  );
  return new Uint8Array(decrypted);
}

export function generateRandomBytesBase64(length: number): string {
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToBase64(bytes);
}
