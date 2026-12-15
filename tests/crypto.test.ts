import { describe, expect, it } from 'vitest';
import {
  decryptWithKeyMaterial,
  decryptWithPassphrase,
  deriveRawKeyBytes,
  encryptWithKeyMaterial,
  encryptWithPassphrase,
  generateSaltBase64,
  InvalidPassphraseError,
  SaltMismatchError,
  unwrapVaultKeyWithHardwareKek,
  wrapVaultKeyWithHardwareKek,
} from '../src/core/crypto';

describe('AES-256-GCM E2EE crypto engine', () => {
  const FAST_ITERS = 10_000; // fast iterations only for unit tests

  it('encrypts and decrypts UTF-8 payload accurately with fresh random IV every time', async () => {
    const salt = generateSaltBase64();
    const rawKeyBytes = await deriveRawKeyBytes('super-secret-passphrase', salt, FAST_ITERS);
    const material = { rawKeyBytes, salt, iterations: FAST_ITERS };

    const plaintext = JSON.stringify({
      schemaVersion: 1,
      notes: {
        '123456': { note: '东京聚会认识的开发者 🚀', tags: ['founder', 'local-first'] },
      },
    });

    const env1 = await encryptWithKeyMaterial(plaintext, material);
    const env2 = await encryptWithKeyMaterial(plaintext, material);

    expect(env1.cipher).toBe('AES-256-GCM');
    expect(env1.iv).not.toBe(env2.iv);
    expect(env1.ciphertext).not.toBe(env2.ciphertext);
    expect(env1.ciphertext).not.toContain('东京');

    const dec1 = await decryptWithKeyMaterial(env1, material);
    const dec2 = await decryptWithKeyMaterial(env2, material);
    expect(dec1).toBe(plaintext);
    expect(dec2).toBe(plaintext);
  });

  it('rejects wrong passphrase with InvalidPassphraseError', async () => {
    const env = await encryptWithPassphrase('{"hello":"world"}', 'correct-horse', {
      iterations: FAST_ITERS,
    });
    await expect(decryptWithPassphrase(env, 'wrong-horse')).rejects.toThrow(InvalidPassphraseError);
  });

  it('detects ciphertext tampering via GCM authentication tag', async () => {
    const env = await encryptWithPassphrase('{"secret":true}', 'my-pass', {
      iterations: FAST_ITERS,
    });
    const tampered = {
      ...env,
      ciphertext: env.ciphertext.slice(0, -4) + (env.ciphertext.endsWith('AAAA') ? 'BBBB' : 'AAAA'),
    };
    await expect(decryptWithPassphrase(tampered, 'my-pass')).rejects.toThrow(InvalidPassphraseError);
  });

  it('throws SaltMismatchError when key material salt differs from remote envelope', async () => {
    const env = await encryptWithPassphrase('{"a":1}', 'pass', { iterations: FAST_ITERS });
    const otherSalt = generateSaltBase64();
    const rawKeyBytes = await deriveRawKeyBytes('pass', otherSalt, FAST_ITERS);
    await expect(
      decryptWithKeyMaterial(env, { rawKeyBytes, salt: otherSalt, iterations: FAST_ITERS }),
    ).rejects.toThrow(SaltMismatchError);
  });

  it('wraps and unwraps derived vault key using a 256-bit hardware PRF KEK', async () => {
    const salt = generateSaltBase64();
    const vaultKey = await deriveRawKeyBytes('vault-secret', salt, FAST_ITERS);
    const hardwareKek = new Uint8Array(32);
    crypto.getRandomValues(hardwareKek);

    const { wrapIv, wrappedKey } = await wrapVaultKeyWithHardwareKek(vaultKey, hardwareKek);
    const recovered = await unwrapVaultKeyWithHardwareKek(wrappedKey, wrapIv, hardwareKek);
    expect(Array.from(recovered)).toEqual(Array.from(vaultKey));

    // Wrong hardware KEK must fail GCM decryption
    const wrongKek = new Uint8Array(32);
    crypto.getRandomValues(wrongKek);
    await expect(unwrapVaultKeyWithHardwareKek(wrappedKey, wrapIv, wrongKek)).rejects.toThrow();
  });
});
