import type { SyncStatus } from './schema';

export type RuntimeRequest =
  | { type: 'UNLOCK_SESSION'; passphrase: string }
  | { type: 'LOCK_SESSION' }
  | { type: 'GET_SESSION_STATE' }
  | { type: 'SYNC_NOW'; passphrase?: string }
  | { type: 'SYNC_IF_STALE'; minIntervalMs?: number }
  | { type: 'SCHEDULE_SYNC' }
  | { type: 'TEST_CONNECTION' }
  | { type: 'CONNECT_GDRIVE' }
  | { type: 'DISCONNECT_GDRIVE' }
  | { type: 'CHANGE_PASSPHRASE'; currentPassphrase?: string; newPassphrase: string }
  | { type: 'START_BIOMETRIC_ENROLL' }
  | { type: 'START_BIOMETRIC_UNLOCK' }
  | { type: 'DISABLE_BIOMETRIC' }
  | { type: 'OPEN_OPTIONS' };

export type RuntimeResponse =
  | {
      ok: true;
      unlocked?: boolean;
      biometricEnabled?: boolean;
      expiresAt?: number | null;
      status?: SyncStatus;
      email?: string;
      message?: string;
    }
  | {
      ok: false;
      error: string;
      code?: 'LOCKED' | 'SALT_MISMATCH' | 'INVALID_PASSPHRASE' | 'PERMISSION_REQUIRED' | 'AUTH_EXPIRED';
    };

export type ContentTabMessage = { type: 'OPEN_PROFILE_NOTE_EDITOR' };

export function sendRuntimeMessage(message: RuntimeRequest): Promise<RuntimeResponse> {
  return chrome.runtime.sendMessage(message);
}
