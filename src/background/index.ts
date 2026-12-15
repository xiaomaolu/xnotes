import {
  base64ToBytes,
  DEFAULT_PBKDF2_ITERATIONS,
  deriveRawKeyBytes,
  generateRandomBytesBase64,
  generateSaltBase64,
  InvalidPassphraseError,
  SaltMismatchError,
  unwrapVaultKeyWithHardwareKek,
  wrapVaultKeyWithHardwareKek,
} from '../core/crypto';
import { getActiveLanguage, setActiveLanguage, t } from '../core/i18n';
import type { ContentTabMessage, RuntimeRequest, RuntimeResponse } from '../core/messages';
import type { SyncSettings } from '../core/schema';
import {
  clearBiometricWrapRecord,
  getBiometricWrapRecord,
  getNotesDatabase,
  getSyncSettings,
  getSyncStatus,
  saveBiometricWrapRecord,
  saveSyncSettings,
  setNotesDatabase,
  updateSyncStatus,
} from '../core/storage';
import { rotateEncryptedPassphrase, runEncryptedSync } from '../core/sync/engine';
import {
  authorizeGoogleDriveNative,
  disconnectGoogleDriveNative,
  GoogleDriveSyncProvider,
} from '../core/sync/gdrive';
import { S3SyncProvider } from '../core/sync/s3';
import { SyncAuthError, type SyncProvider } from '../core/sync/types';
import { WebDavSyncProvider } from '../core/sync/webdav';
import {
  clearSessionKey,
  getSessionKeyMaterial,
  saveSessionKeyMaterial,
  unlockSessionWithPassphrase,
} from './session-key';

const AUTO_SYNC_DEBOUNCE_MS = 12_000;
const BIOMETRIC_HELPER_URL = 'https://xiaomaolu.github.io/xnotes-site/biometric.html';
const BIOMETRIC_CHALLENGE_SESSION_KEY = 'xnotes_biometric_challenge_v1';
const BIOMETRIC_CHALLENGE_TTL_MS = 120_000;

interface PendingBiometricChallenge {
  mode: 'register' | 'unlock';
  nonce: string;
  prfSalt: string;
  expiresAt: number;
}

let autoSyncTimer: ReturnType<typeof setTimeout> | null = null;
let syncInFlight: Promise<RuntimeResponse> | null = null;

function createProvider(settings: SyncSettings): SyncProvider | null {
  switch (settings.provider) {
    case 'webdav':
      return new WebDavSyncProvider(settings.webdav);
    case 's3':
      return new S3SyncProvider(settings.s3);
    case 'gdrive':
      return new GoogleDriveSyncProvider(settings.gdrive);
    case 'none':
    default:
      return null;
  }
}

async function syncLanguage(): Promise<SyncSettings> {
  const settings = await getSyncSettings();
  setActiveLanguage(settings.language);
  return settings;
}

async function openHelperWindow(url: string): Promise<void> {
  try {
    if (chrome.windows?.create) {
      await chrome.windows.create({
        url,
        type: 'popup',
        width: 420,
        height: 360,
        focused: true,
      });
      return;
    }
  } catch {
    // Fall back to regular tab
  }
  await chrome.tabs.create({ url });
}

async function performSync(oneShotPassphrase?: string): Promise<RuntimeResponse> {
  if (syncInFlight) return syncInFlight;

  syncInFlight = (async (): Promise<RuntimeResponse> => {
    const settings = await syncLanguage();
    const provider = createProvider(settings);
    if (!provider) {
      return { ok: false, error: t('bg.noProvider') };
    }

    const session = await getSessionKeyMaterial();
    if (!session.material && !oneShotPassphrase) {
      const status = await updateSyncStatus({
        state: 'locked',
        lastError: t('bg.lockedError'),
      });
      return { ok: false, code: 'LOCKED', error: status.lastError ?? t('bg.lockedError') };
    }

    await updateSyncStatus({ state: 'syncing', lastError: null });

    try {
      const result = await runEncryptedSync({
        provider,
        getLocalDb: getNotesDatabase,
        saveLocalDb: setNotesDatabase,
        keyMaterial: session.material,
        passphrase: oneShotPassphrase,
        onKeyMaterialAligned: async (material) => {
          await saveSessionKeyMaterial(material, settings.lockPolicy);
        },
      });

      if (oneShotPassphrase && !session.material) {
        await saveSessionKeyMaterial(result.material, settings.lockPolicy);
      }

      const status = await updateSyncStatus({
        state: 'ok',
        lastSyncedAt: Date.now(),
        lastError: null,
        lastEtag: result.etag ?? null,
        vaultSalt: result.material.salt,
        vaultIterations: result.material.iterations,
        noteCount: result.activeNotesCount,
      });

      return {
        ok: true,
        unlocked: settings.lockPolicy !== 'manual_only',
        status,
        message: result.pushed ? t('bg.syncDone') : t('bg.upToDate'),
      };
    } catch (err) {
      if (err instanceof SaltMismatchError) {
        await clearSessionKey();
        const msg = t('bg.saltMismatch');
        await updateSyncStatus({
          state: 'locked',
          vaultSalt: err.remoteSalt,
          vaultIterations: err.remoteIterations,
          lastError: msg,
        });
        return { ok: false, code: 'SALT_MISMATCH', error: msg };
      }
      if (err instanceof InvalidPassphraseError) {
        await clearSessionKey();
        const msg = t('bg.invalidPassphrase');
        await updateSyncStatus({ state: 'locked', lastError: msg });
        return { ok: false, code: 'INVALID_PASSPHRASE', error: msg };
      }

      const msg = err instanceof Error ? err.message : String(err);
      await updateSyncStatus({ state: 'error', lastError: msg });
      if (err instanceof SyncAuthError) {
        return { ok: false, code: 'AUTH_EXPIRED', error: msg };
      }
      return { ok: false, error: msg };
    }
  })().finally(() => {
    syncInFlight = null;
  });

  return syncInFlight;
}

function scheduleDebouncedAutoSync(): void {
  if (autoSyncTimer) clearTimeout(autoSyncTimer);
  autoSyncTimer = setTimeout(async () => {
    autoSyncTimer = null;
    const settings = await getSyncSettings();
    if (!settings.autoSync || settings.provider === 'none') return;
    const { material } = await getSessionKeyMaterial();
    if (!material) return;
    await performSync();
  }, AUTO_SYNC_DEBOUNCE_MS);
}

// Keyboard shortcut: open private note editor on active X profile
chrome.commands?.onCommand.addListener((command) => {
  if (command !== 'open-profile-note') return;
  void (async () => {
    try {
      const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
      if (!tab?.id || !tab.url) return;
      if (!/^https:\/\/(x|twitter)\.com\//.test(tab.url)) return;
      const msg: ContentTabMessage = { type: 'OPEN_PROFILE_NOTE_EDITOR' };
      await chrome.tabs.sendMessage(tab.id, msg);
    } catch {
      // Tab may not have content script loaded yet
    }
  })();
});

// External messages from static WebAuthn PRF biometric helper page
chrome.runtime.onMessageExternal.addListener(
  (
    message: {
      type?: string;
      nonce?: string;
      credentialId?: string;
      prfOutputBase64?: string;
      error?: string;
    },
    sender,
    sendResponse: (res: { ok: boolean; message?: string; error?: string }) => void,
  ) => {
    (async () => {
      await syncLanguage();
      const senderUrl = sender.url ?? '';
      if (!senderUrl.startsWith(BIOMETRIC_HELPER_URL)) {
        return { ok: false, error: 'Unauthorized origin' };
      }

      const stored = await chrome.storage.session.get(BIOMETRIC_CHALLENGE_SESSION_KEY);
      const challenge = stored[BIOMETRIC_CHALLENGE_SESSION_KEY] as
        | PendingBiometricChallenge
        | undefined;

      if (
        !challenge ||
        !message?.nonce ||
        challenge.nonce !== message.nonce ||
        Date.now() > challenge.expiresAt
      ) {
        await chrome.storage.session.remove(BIOMETRIC_CHALLENGE_SESSION_KEY);
        return { ok: false, error: t('bg.biometricInvalidChallenge') };
      }

      // Single-use challenge: consume immediately
      await chrome.storage.session.remove(BIOMETRIC_CHALLENGE_SESSION_KEY);

      if (message.type === 'BIOMETRIC_ERROR') {
        return { ok: false, error: message.error || t('bg.biometricDecryptFailed') };
      }

      if (message.type !== 'BIOMETRIC_RESULT' || !message.prfOutputBase64) {
        return { ok: false, error: t('bg.biometricInvalidChallenge') };
      }

      const prfKeyBytes = base64ToBytes(message.prfOutputBase64);
      if (prfKeyBytes.length !== 32) {
        return { ok: false, error: t('bg.biometricDecryptFailed') };
      }

      if (challenge.mode === 'register') {
        const session = await getSessionKeyMaterial();
        if (!session.material || !message.credentialId) {
          return { ok: false, error: t('options.bioNeedUnlockFirst') };
        }
        const { wrapIv, wrappedKey } = await wrapVaultKeyWithHardwareKek(
          session.material.rawKeyBytes,
          prfKeyBytes,
        );
        await saveBiometricWrapRecord({
          version: 1,
          credentialId: message.credentialId,
          prfSalt: challenge.prfSalt,
          wrapIv,
          wrappedKey,
          vaultSalt: session.material.salt,
          vaultIterations: session.material.iterations,
          createdAt: Date.now(),
        });
        return { ok: true, message: t('options.bioEnrolled') };
      }

      if (challenge.mode === 'unlock') {
        const record = await getBiometricWrapRecord();
        if (!record) {
          return { ok: false, error: t('bg.biometricNotConfigured') };
        }
        let rawKeyBytes: Uint8Array;
        try {
          rawKeyBytes = await unwrapVaultKeyWithHardwareKek(
            record.wrappedKey,
            record.wrapIv,
            prfKeyBytes,
          );
        } catch {
          return { ok: false, error: t('bg.biometricDecryptFailed') };
        }

        const settings = await getSyncSettings();
        const effectivePolicy =
          settings.lockPolicy === 'manual_only' ? 'browser_close' : settings.lockPolicy;
        await saveSessionKeyMaterial(
          {
            rawKeyBytes,
            salt: record.vaultSalt,
            iterations: record.vaultIterations,
          },
          effectivePolicy,
        );

        if (settings.provider !== 'none') {
          void performSync();
        } else {
          await updateSyncStatus({ state: 'ok', lastError: null });
        }

        return { ok: true, message: t('options.bioUnlocked') };
      }

      return { ok: false, error: t('bg.unknownRequest') };
    })()
      .then(sendResponse)
      .catch((err) => {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
      });

    return true;
  },
);

chrome.runtime.onMessage.addListener(
  (message: RuntimeRequest, _sender, sendResponse: (res: RuntimeResponse) => void) => {
    (async (): Promise<RuntimeResponse> => {
      await syncLanguage();

      switch (message.type) {
        case 'GET_SESSION_STATE': {
          const [session, status, bioRecord] = await Promise.all([
            getSessionKeyMaterial(),
            getSyncStatus(),
            getBiometricWrapRecord(),
          ]);
          return {
            ok: true,
            unlocked: Boolean(session.material),
            biometricEnabled: Boolean(bioRecord),
            expiresAt: session.expiresAt,
            status,
          };
        }

        case 'UNLOCK_SESSION': {
          if (!message.passphrase) {
            return { ok: false, error: t('toast.enterPassphrase') };
          }
          const settings = await getSyncSettings();
          if (settings.provider !== 'none') {
            const syncRes = await performSync(message.passphrase);
            if (!syncRes.ok) {
              if (syncRes.code !== 'INVALID_PASSPHRASE' && syncRes.code !== 'SALT_MISMATCH') {
                await unlockSessionWithPassphrase(message.passphrase, settings.lockPolicy);
              }
              return syncRes;
            }
            const session = await getSessionKeyMaterial();
            return {
              ok: true,
              unlocked: Boolean(session.material),
              expiresAt: session.expiresAt,
              status: syncRes.status,
              message: t('bg.unlockedSynced'),
            };
          }
          const { expiresAt } = await unlockSessionWithPassphrase(
            message.passphrase,
            settings.lockPolicy,
          );
          const status = await getSyncStatus();
          return { ok: true, unlocked: true, expiresAt, status, message: t('bg.sessionUnlocked') };
        }

        case 'LOCK_SESSION': {
          await clearSessionKey();
          const status = await updateSyncStatus({ state: 'locked' });
          return { ok: true, unlocked: false, expiresAt: null, status };
        }

        case 'SYNC_NOW':
          return performSync(message.passphrase);

        case 'SYNC_IF_STALE': {
          const settings = await getSyncSettings();
          if (!settings.autoSync || settings.provider === 'none') {
            return { ok: true };
          }
          const session = await getSessionKeyMaterial();
          if (!session.material) {
            return { ok: true, unlocked: false };
          }
          const status = await getSyncStatus();
          const minInterval = message.minIntervalMs ?? 60_000;
          if (status.lastSyncedAt && Date.now() - status.lastSyncedAt < minInterval) {
            return { ok: true, unlocked: true, status };
          }
          return performSync();
        }

        case 'SCHEDULE_SYNC': {
          scheduleDebouncedAutoSync();
          return { ok: true };
        }

        case 'CHANGE_PASSPHRASE': {
          const newPass = message.newPassphrase;
          if (!newPass || newPass.length < 4) {
            return { ok: false, error: t('options.rotateTooShort') };
          }
          const settings = await getSyncSettings();
          const provider = createProvider(settings);
          const session = await getSessionKeyMaterial();

          if (!session.material && !message.currentPassphrase && provider) {
            return { ok: false, code: 'LOCKED', error: t('options.rotateNeedCurrent') };
          }

          try {
            if (provider) {
              const rotated = await rotateEncryptedPassphrase({
                provider,
                getLocalDb: getNotesDatabase,
                saveLocalDb: setNotesDatabase,
                currentMaterial: session.material,
                currentPassphrase: message.currentPassphrase,
                newPassphrase: newPass,
              });
              await saveSessionKeyMaterial(rotated.material, settings.lockPolicy);
              // Old biometric wrapped key was tied to the old vault key -> clear it safely
              await clearBiometricWrapRecord();
              const status = await updateSyncStatus({
                state: 'ok',
                lastSyncedAt: Date.now(),
                lastError: null,
                lastEtag: rotated.etag ?? null,
                vaultSalt: rotated.material.salt,
                vaultIterations: rotated.material.iterations,
                noteCount: rotated.activeNotesCount,
              });
              return {
                ok: true,
                unlocked: settings.lockPolicy !== 'manual_only',
                biometricEnabled: false,
                status,
                message: t('options.rotateSuccess'),
              };
            }

            const newSalt = generateSaltBase64();
            const rawKeyBytes = await deriveRawKeyBytes(newPass, newSalt, DEFAULT_PBKDF2_ITERATIONS);
            await saveSessionKeyMaterial(
              { rawKeyBytes, salt: newSalt, iterations: DEFAULT_PBKDF2_ITERATIONS },
              settings.lockPolicy,
            );
            await clearBiometricWrapRecord();
            const status = await getSyncStatus();
            return {
              ok: true,
              unlocked: settings.lockPolicy !== 'manual_only',
              biometricEnabled: false,
              status,
              message: t('options.rotateSuccess'),
            };
          } catch (err) {
            if (err instanceof InvalidPassphraseError) {
              return { ok: false, code: 'INVALID_PASSPHRASE', error: t('bg.invalidPassphrase') };
            }
            if (err instanceof SaltMismatchError) {
              return { ok: false, code: 'SALT_MISMATCH', error: t('bg.saltMismatch') };
            }
            return { ok: false, error: err instanceof Error ? err.message : String(err) };
          }
        }

        case 'START_BIOMETRIC_ENROLL': {
          const session = await getSessionKeyMaterial();
          if (!session.material) {
            return { ok: false, code: 'LOCKED', error: t('options.bioNeedUnlockFirst') };
          }
          const nonce = crypto.randomUUID().replace(/-/g, '');
          const prfSalt = generateRandomBytesBase64(32);
          const challenge: PendingBiometricChallenge = {
            mode: 'register',
            nonce,
            prfSalt,
            expiresAt: Date.now() + BIOMETRIC_CHALLENGE_TTL_MS,
          };
          await chrome.storage.session.set({ [BIOMETRIC_CHALLENGE_SESSION_KEY]: challenge });
          const params = new URLSearchParams({
            mode: 'register',
            extId: chrome.runtime.id,
            nonce,
            salt: prfSalt,
            lang: getActiveLanguage(),
          });
          await openHelperWindow(`${BIOMETRIC_HELPER_URL}#${params.toString()}`);
          return { ok: true, message: t('options.bioOpening') };
        }

        case 'START_BIOMETRIC_UNLOCK': {
          const record = await getBiometricWrapRecord();
          if (!record) {
            return { ok: false, error: t('bg.biometricNotConfigured') };
          }
          const nonce = crypto.randomUUID().replace(/-/g, '');
          const challenge: PendingBiometricChallenge = {
            mode: 'unlock',
            nonce,
            prfSalt: record.prfSalt,
            expiresAt: Date.now() + BIOMETRIC_CHALLENGE_TTL_MS,
          };
          await chrome.storage.session.set({ [BIOMETRIC_CHALLENGE_SESSION_KEY]: challenge });
          const params = new URLSearchParams({
            mode: 'unlock',
            extId: chrome.runtime.id,
            nonce,
            salt: record.prfSalt,
            cred: record.credentialId,
            lang: getActiveLanguage(),
          });
          await openHelperWindow(`${BIOMETRIC_HELPER_URL}#${params.toString()}`);
          return { ok: true, message: t('popup.biometricWaiting') };
        }

        case 'DISABLE_BIOMETRIC': {
          await clearBiometricWrapRecord();
          return { ok: true, biometricEnabled: false, message: t('options.bioDisabled') };
        }

        case 'TEST_CONNECTION': {
          const settings = await getSyncSettings();
          const provider = createProvider(settings);
          if (!provider) {
            return { ok: false, error: t('bg.selectProvider') };
          }
          try {
            await provider.testConnection();
            return { ok: true, message: t('bg.testOk', { name: provider.name }) };
          } catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : String(err) };
          }
        }

        case 'CONNECT_GDRIVE': {
          try {
            const settings = await getSyncSettings();
            const { email } = await authorizeGoogleDriveNative(settings.gdrive.connectedEmail);
            settings.gdrive.connectedEmail = email || settings.gdrive.connectedEmail || 'Google Drive';
            await saveSyncSettings(settings);
            return { ok: true, email: settings.gdrive.connectedEmail, message: t('bg.gdriveAuthOk') };
          } catch (err) {
            return { ok: false, error: err instanceof Error ? err.message : String(err) };
          }
        }

        case 'DISCONNECT_GDRIVE': {
          await disconnectGoogleDriveNative();
          const settings = await getSyncSettings();
          settings.gdrive.connectedEmail = '';
          await saveSyncSettings(settings);
          return { ok: true, message: t('bg.gdriveDisconnected') };
        }

        case 'OPEN_OPTIONS': {
          await chrome.runtime.openOptionsPage();
          return { ok: true };
        }

        default:
          return { ok: false, error: t('bg.unknownRequest') };
      }
    })()
      .then(sendResponse)
      .catch((err) => {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
      });

    return true;
  },
);
