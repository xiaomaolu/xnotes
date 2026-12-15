import { decryptWithPassphrase, encryptWithPassphrase } from '../core/crypto';
import {
  applyDocumentI18n,
  formatTimestamp,
  setActiveLanguage,
  t,
  type LanguagePreference,
} from '../core/i18n';
import { sendRuntimeMessage } from '../core/messages';
import {
  isEncryptedEnvelope,
  parseNotesDatabase,
  type SessionLockPolicy,
  type SyncProviderType,
  type SyncSettings,
} from '../core/schema';
import {
  getNotesDatabase,
  getSyncSettings,
  importNotesDatabase,
  saveSyncSettings,
  STORAGE_KEYS,
  updateBackupMeta,
} from '../core/storage';
import { buildS3ObjectUrl } from '../core/sync/s3';

let settings: SyncSettings;

const elToast = document.getElementById('global-toast') as HTMLDivElement;
const elE2eeState = document.getElementById('e2ee-state') as HTMLSpanElement;
const elPassphrase = document.getElementById('passphrase-input') as HTMLInputElement;
const elLockPolicy = document.getElementById('lock-policy') as HTMLSelectElement;
const elBtnUnlock = document.getElementById('btn-unlock-session') as HTMLButtonElement;
const elBtnLock = document.getElementById('btn-lock-session') as HTMLButtonElement;

const elAutoSync = document.getElementById('auto-sync') as HTMLInputElement;
const elShowFeed = document.getElementById('show-feed-indicator') as HTMLInputElement;
const elLanguage = document.getElementById('language-select') as HTMLSelectElement;
const elShortcutKbd = document.getElementById('shortcut-kbd') as HTMLElement;
const elBtnOpenShortcuts = document.getElementById('btn-open-shortcuts') as HTMLButtonElement;
const elSyncStatusLine = document.getElementById('sync-status-line') as HTMLSpanElement;

const elWebdavUrl = document.getElementById('webdav-url') as HTMLInputElement;
const elWebdavUser = document.getElementById('webdav-user') as HTMLInputElement;
const elWebdavPass = document.getElementById('webdav-pass') as HTMLInputElement;
const elWebdavFile = document.getElementById('webdav-file') as HTMLInputElement;

const elS3Endpoint = document.getElementById('s3-endpoint') as HTMLInputElement;
const elS3Region = document.getElementById('s3-region') as HTMLInputElement;
const elS3Bucket = document.getElementById('s3-bucket') as HTMLInputElement;
const elS3Key = document.getElementById('s3-key') as HTMLInputElement;
const elS3Ak = document.getElementById('s3-ak') as HTMLInputElement;
const elS3Sk = document.getElementById('s3-sk') as HTMLInputElement;
const elS3PathStyle = document.getElementById('s3-path-style') as HTMLInputElement;

const elGdriveFile = document.getElementById('gdrive-file') as HTMLInputElement;
const elGdriveAccount = document.getElementById('gdrive-account-label') as HTMLDivElement;
const elBtnGdriveConnect = document.getElementById('btn-gdrive-connect') as HTMLButtonElement;
const elBtnGdriveDisconnect = document.getElementById('btn-gdrive-disconnect') as HTMLButtonElement;

const elBioStatusSub = document.getElementById('bio-status-sub') as HTMLDivElement;
const elBtnBioUnlock = document.getElementById('btn-bio-unlock') as HTMLButtonElement;
const elBtnBioEnroll = document.getElementById('btn-bio-enroll') as HTMLButtonElement;
const elBtnBioDisable = document.getElementById('btn-bio-disable') as HTMLButtonElement;

const elBtnToggleRotate = document.getElementById('btn-toggle-rotate') as HTMLButtonElement;
const elRotatePanel = document.getElementById('rotate-panel') as HTMLDivElement;
const elRotateCurrent = document.getElementById('rotate-current') as HTMLInputElement;
const elRotateNew = document.getElementById('rotate-new') as HTMLInputElement;
const elRotateConfirm = document.getElementById('rotate-confirm') as HTMLInputElement;
const elBtnRotateSubmit = document.getElementById('btn-rotate-submit') as HTMLButtonElement;
const elBtnRotateCancel = document.getElementById('btn-rotate-cancel') as HTMLButtonElement;

const elImportFile = document.getElementById('import-file') as HTMLInputElement;
const elImportMode = document.getElementById('import-mode') as HTMLSelectElement;
const elCloudControls = document.getElementById('cloud-sync-controls') as HTMLDivElement;

function showToast(msg: string, type: 'ok' | 'error' = 'ok'): void {
  elToast.textContent = msg;
  elToast.className = `toast ${type}`;
  elToast.hidden = false;
  setTimeout(() => {
    elToast.hidden = true;
  }, 4500);
}

function getOriginPattern(rawUrl: string): string {
  const parsed = new URL(rawUrl.trim());
  return `${parsed.origin}/*`;
}

async function ensureHostPermissionForCurrentProvider(cfg: SyncSettings): Promise<boolean> {
  if (cfg.provider === 'none') return true;
  if (cfg.provider === 'webdav') {
    if (!cfg.webdav.baseUrl.trim()) {
      showToast(t('toast.needWebdavUrl'), 'error');
      return false;
    }
    const origin = getOriginPattern(cfg.webdav.baseUrl);
    return chrome.permissions.request({ origins: [origin] });
  }
  if (cfg.provider === 's3') {
    const url = buildS3ObjectUrl(cfg.s3);
    const origin = getOriginPattern(url);
    return chrome.permissions.request({ origins: [origin] });
  }
  if (cfg.provider === 'gdrive') {
    return chrome.permissions.request({
      origins: ['https://www.googleapis.com/*'],
    });
  }
  return true;
}

function setProviderTab(provider: SyncProviderType): void {
  settings.provider = provider;
  document.querySelectorAll<HTMLButtonElement>('.provider-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.provider === provider);
  });
  (['none', 'webdav', 's3', 'gdrive'] as const).forEach((key) => {
    const panel = document.getElementById(`panel-${key}`);
    if (panel) panel.hidden = key !== provider;
  });
  if (elCloudControls) {
    elCloudControls.hidden = provider === 'none';
  }
}

function collectFormIntoSettings(): SyncSettings {
  return {
    provider: settings.provider,
    autoSync: elAutoSync.checked,
    lockPolicy: elLockPolicy.value as SessionLockPolicy,
    showFeedIndicator: elShowFeed.checked,
    language: elLanguage.value as LanguagePreference,
    webdav: {
      baseUrl: elWebdavUrl.value.trim(),
      username: elWebdavUser.value.trim(),
      password: elWebdavPass.value,
      fileName: elWebdavFile.value.trim() || 'xnotes.enc.json',
    },
    s3: {
      endpoint: elS3Endpoint.value.trim(),
      region: elS3Region.value.trim() || 'auto',
      bucket: elS3Bucket.value.trim(),
      objectKey: elS3Key.value.trim() || 'xnotes.enc.json',
      accessKeyId: elS3Ak.value.trim(),
      secretAccessKey: elS3Sk.value.trim(),
      pathStyle: elS3PathStyle.checked,
    },
    gdrive: {
      fileName: elGdriveFile.value.trim() || 'xnotes.enc.json',
      connectedEmail: settings.gdrive.connectedEmail,
    },
  };
}

function applyLocalization(): void {
  setActiveLanguage(settings.language);
  document.title = t('options.pageTitle');
  applyDocumentI18n();
  const connected = Boolean(settings.gdrive.connectedEmail);
  elGdriveAccount.textContent = connected
    ? t('options.gdriveSignedIn', { email: settings.gdrive.connectedEmail || '' })
    : t('options.gdriveNotSignedIn');
}

function populateForm(): void {
  elLockPolicy.value = settings.lockPolicy;
  elAutoSync.checked = settings.autoSync;
  elShowFeed.checked = settings.showFeedIndicator;
  elLanguage.value = settings.language || 'auto';

  elWebdavUrl.value = settings.webdav.baseUrl;
  elWebdavUser.value = settings.webdav.username;
  elWebdavPass.value = settings.webdav.password;
  elWebdavFile.value = settings.webdav.fileName;

  elS3Endpoint.value = settings.s3.endpoint;
  elS3Region.value = settings.s3.region;
  elS3Bucket.value = settings.s3.bucket;
  elS3Key.value = settings.s3.objectKey;
  elS3Ak.value = settings.s3.accessKeyId;
  elS3Sk.value = settings.s3.secretAccessKey;
  elS3PathStyle.checked = settings.s3.pathStyle;

  elGdriveFile.value = settings.gdrive.fileName;
  const connected = Boolean(settings.gdrive.connectedEmail);
  elBtnGdriveConnect.hidden = connected;
  elBtnGdriveDisconnect.hidden = !connected;

  applyLocalization();
  setProviderTab(settings.provider);
}

async function refreshShortcutBadge(): Promise<void> {
  try {
    const cmds = await chrome.commands?.getAll();
    const cmd = cmds?.find((c) => c.name === 'open-profile-note');
    elShortcutKbd.textContent = cmd?.shortcut || t('options.shortcutNotSet');
  } catch {
    elShortcutKbd.textContent = 'Alt+Shift+N';
  }
}

async function refreshSessionAndStatus(): Promise<void> {
  const res = await sendRuntimeMessage({ type: 'GET_SESSION_STATE' });
  if (!res.ok) return;

  const unlocked = Boolean(res.unlocked);
  const biometricEnabled = Boolean(res.biometricEnabled);

  if (settings.provider === 'none') {
    elE2eeState.textContent = t('options.statusLocal');
    elE2eeState.className = 'status-pill';
  } else if (unlocked) {
    elE2eeState.textContent = res.expiresAt
      ? t('options.statusUnlockedTimed')
      : t('options.statusUnlocked');
    elE2eeState.className = 'status-pill ok';
  } else {
    elE2eeState.textContent = t('options.statusLocked');
    elE2eeState.className = 'status-pill locked';
  }

  // Biometric section state
  elBioStatusSub.textContent = biometricEnabled ? t('options.bioSubOn') : t('options.bioSubOff');
  elBtnBioEnroll.hidden = biometricEnabled;
  elBtnBioDisable.hidden = !biometricEnabled;
  elBtnBioUnlock.hidden = !biometricEnabled || unlocked;

  const st = res.status;
  if (st?.lastSyncedAt) {
    const timeStr = formatTimestamp(st.lastSyncedAt, true);
    elSyncStatusLine.textContent =
      st.state === 'error'
        ? t('options.lastSyncFailed', { error: st.lastError ?? 'Unknown' })
        : t('options.lastSyncOk', { time: timeStr, count: st.noteCount });
  } else if (st?.lastError) {
    elSyncStatusLine.textContent = t('options.statusPrefix', { error: st.lastError });
  } else {
    elSyncStatusLine.textContent = t('options.notSyncedYet');
  }
}

function downloadJsonFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function dateStamp(): string {
  const d = new Date();
  return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
}

// Event bindings
document.querySelectorAll<HTMLButtonElement>('.provider-tab').forEach((btn) => {
  btn.addEventListener('click', async () => {
    const p = btn.dataset.provider as SyncProviderType;
    setProviderTab(p);
    if (p === 'none') {
      settings = collectFormIntoSettings();
      await saveSyncSettings(settings);
    }
    await refreshSessionAndStatus();
  });
});

document.getElementById('btn-save-sync')?.addEventListener('click', async () => {
  settings = collectFormIntoSettings();
  await saveSyncSettings(settings);
  showToast(t('toast.savedLocal'));
});

elShowFeed.addEventListener('change', async () => {
  settings = collectFormIntoSettings();
  await saveSyncSettings(settings);
  showToast(t('toast.prefUpdated'));
});

elLanguage.addEventListener('change', async () => {
  settings = collectFormIntoSettings();
  await saveSyncSettings(settings);
  applyLocalization();
  await refreshShortcutBadge();
  await refreshSessionAndStatus();
  showToast(t('toast.prefUpdated'));
});

elAutoSync.addEventListener('change', async () => {
  settings = collectFormIntoSettings();
  await saveSyncSettings(settings);
});

elLockPolicy.addEventListener('change', async () => {
  settings = collectFormIntoSettings();
  await saveSyncSettings(settings);
  showToast(t('toast.lockPolicyUpdated'));
});

elBtnOpenShortcuts.addEventListener('click', async () => {
  try {
    await chrome.tabs.create({ url: 'chrome://extensions/shortcuts' });
  } catch {
    await navigator.clipboard?.writeText('chrome://extensions/shortcuts');
    showToast(t('options.shortcutCopied'));
  }
});

document.getElementById('btn-test-sync')?.addEventListener('click', async () => {
  settings = collectFormIntoSettings();
  await saveSyncSettings(settings);
  try {
    const granted = await ensureHostPermissionForCurrentProvider(settings);
    if (!granted) {
      showToast(t('toast.noHostPermission'), 'error');
      return;
    }
    const res = await sendRuntimeMessage({ type: 'TEST_CONNECTION' });
    showToast(res.ok ? res.message ?? t('toast.connectOk') : res.error, res.ok ? 'ok' : 'error');
  } catch (err) {
    showToast(err instanceof Error ? err.message : String(err), 'error');
  }
});

document.getElementById('btn-sync-now')?.addEventListener('click', async () => {
  settings = collectFormIntoSettings();
  await saveSyncSettings(settings);
  try {
    const granted = await ensureHostPermissionForCurrentProvider(settings);
    if (!granted) {
      showToast(t('toast.noSyncPermission'), 'error');
      return;
    }
    const oneShotPassphrase = elPassphrase.value || undefined;
    const res = await sendRuntimeMessage({ type: 'SYNC_NOW', passphrase: oneShotPassphrase });
    if (res.ok) {
      elPassphrase.value = '';
      showToast(res.message ?? t('popup.syncDone'), 'ok');
    } else {
      showToast(res.error, 'error');
    }
    await refreshSessionAndStatus();
  } catch (err) {
    showToast(err instanceof Error ? err.message : String(err), 'error');
  }
});

elBtnUnlock.addEventListener('click', async () => {
  const passphrase = elPassphrase.value;
  if (!passphrase) {
    showToast(t('toast.enterPassphrase'), 'error');
    return;
  }
  settings = collectFormIntoSettings();
  await saveSyncSettings(settings);

  if (settings.provider !== 'none') {
    const granted = await ensureHostPermissionForCurrentProvider(settings);
    if (!granted) {
      showToast(t('toast.noSyncPermission'), 'error');
      return;
    }
  }

  elBtnUnlock.disabled = true;
  elBtnUnlock.textContent = t('options.btnDeriving');
  const res = await sendRuntimeMessage({ type: 'UNLOCK_SESSION', passphrase });
  elBtnUnlock.disabled = false;
  elBtnUnlock.textContent = t('options.btnUnlockSync');

  if (res.ok) {
    elPassphrase.value = '';
    showToast(res.message ?? t('popup.unlockSuccess'), 'ok');
  } else {
    showToast(res.error, 'error');
  }
  await refreshSessionAndStatus();
});

elBtnLock.addEventListener('click', async () => {
  await sendRuntimeMessage({ type: 'LOCK_SESSION' });
  showToast(t('toast.clearedKey'));
  await refreshSessionAndStatus();
});

// Change Passphrase
elBtnToggleRotate.addEventListener('click', () => {
  elRotatePanel.hidden = !elRotatePanel.hidden;
});
elBtnRotateCancel.addEventListener('click', () => {
  elRotatePanel.hidden = true;
  elRotateCurrent.value = '';
  elRotateNew.value = '';
  elRotateConfirm.value = '';
});
elBtnRotateSubmit.addEventListener('click', async () => {
  const newPass = elRotateNew.value;
  const confirmPass = elRotateConfirm.value;
  const currentPass = elRotateCurrent.value || undefined;
  if (newPass.length < 4) {
    showToast(t('options.rotateTooShort'), 'error');
    return;
  }
  if (newPass !== confirmPass) {
    showToast(t('options.rotateMismatch'), 'error');
    return;
  }

  settings = collectFormIntoSettings();
  await saveSyncSettings(settings);
  if (settings.provider !== 'none') {
    const granted = await ensureHostPermissionForCurrentProvider(settings);
    if (!granted) {
      showToast(t('toast.noSyncPermission'), 'error');
      return;
    }
  }

  elBtnRotateSubmit.disabled = true;
  elBtnRotateSubmit.textContent = t('options.rotateWorking');
  const res = await sendRuntimeMessage({
    type: 'CHANGE_PASSPHRASE',
    currentPassphrase: currentPass,
    newPassphrase: newPass,
  });
  elBtnRotateSubmit.disabled = false;
  elBtnRotateSubmit.textContent = t('options.rotateSubmit');

  if (res.ok) {
    elRotatePanel.hidden = true;
    elRotateCurrent.value = '';
    elRotateNew.value = '';
    elRotateConfirm.value = '';
    showToast(res.message ?? t('options.rotateSuccess'), 'ok');
  } else {
    showToast(res.error, 'error');
  }
  await refreshSessionAndStatus();
});

// Biometric Unlock (Touch ID / Windows Hello)
elBtnBioEnroll.addEventListener('click', async () => {
  const res = await sendRuntimeMessage({ type: 'START_BIOMETRIC_ENROLL' });
  showToast(res.ok ? res.message ?? t('options.bioOpening') : res.error, res.ok ? 'ok' : 'error');
});

elBtnBioUnlock.addEventListener('click', async () => {
  const res = await sendRuntimeMessage({ type: 'START_BIOMETRIC_UNLOCK' });
  showToast(res.ok ? res.message ?? t('popup.biometricWaiting') : res.error, res.ok ? 'ok' : 'error');
});

elBtnBioDisable.addEventListener('click', async () => {
  const res = await sendRuntimeMessage({ type: 'DISABLE_BIOMETRIC' });
  showToast(res.ok ? res.message ?? t('options.bioDisabled') : res.error, res.ok ? 'ok' : 'error');
  await refreshSessionAndStatus();
});

elBtnGdriveConnect?.addEventListener('click', async () => {
  settings = collectFormIntoSettings();
  await saveSyncSettings(settings);
  const granted = await chrome.permissions.request({
    origins: ['https://www.googleapis.com/*'],
  });
  if (!granted) {
    showToast(t('toast.noGdrivePermission'), 'error');
    return;
  }
  elBtnGdriveConnect.disabled = true;
  const res = await sendRuntimeMessage({ type: 'CONNECT_GDRIVE' });
  elBtnGdriveConnect.disabled = false;
  if (res.ok) {
    settings = await getSyncSettings();
    populateForm();
    showToast(res.message ?? t('toast.gdriveConnected'), 'ok');
  } else {
    showToast(res.error, 'error');
  }
});

elBtnGdriveDisconnect?.addEventListener('click', async () => {
  const res = await sendRuntimeMessage({ type: 'DISCONNECT_GDRIVE' });
  settings = await getSyncSettings();
  populateForm();
  showToast(
    res.ok ? res.message ?? t('toast.gdriveDisconnected') : res.error,
    res.ok ? 'ok' : 'error',
  );
});

// Export plaintext JSON
document.getElementById('btn-export-plain')?.addEventListener('click', async () => {
  const db = await getNotesDatabase();
  downloadJsonFile(`xnotes-backup-${dateStamp()}.json`, JSON.stringify(db, null, 2));
  await updateBackupMeta({ lastBackupAt: Date.now() });
  showToast(t('toast.exportedPlain'));
});

// Export AES-256-GCM encrypted backup
document.getElementById('btn-export-encrypted')?.addEventListener('click', async () => {
  const pass = elPassphrase.value || window.prompt(t('toast.promptExportPass'));
  if (!pass) return;
  const db = await getNotesDatabase();
  const envelope = await encryptWithPassphrase(JSON.stringify(db), pass);
  downloadJsonFile(`xnotes-encrypted-${dateStamp()}.enc.json`, JSON.stringify(envelope, null, 2));
  await updateBackupMeta({ lastBackupAt: Date.now() });
  showToast(t('toast.exportedEnc'));
});

// Import plaintext or encrypted JSON
elImportFile.addEventListener('change', async () => {
  const file = elImportFile.files?.[0];
  elImportFile.value = '';
  if (!file) return;

  try {
    const text = await file.text();
    let parsed: unknown = JSON.parse(text);

    if (isEncryptedEnvelope(parsed)) {
      const pass = elPassphrase.value || window.prompt(t('toast.promptImportPass'));
      if (!pass) return;
      const plaintext = await decryptWithPassphrase(parsed, pass);
      parsed = JSON.parse(plaintext);
    }

    const db = parseNotesDatabase(parsed);
    const mode = elImportMode.value === 'replace' ? 'replace' : 'merge';
    const result = await importNotesDatabase(db, mode);
    const modeLabel = mode === 'merge' ? t('options.importMerge') : t('options.importReplace');
    showToast(t('toast.importSuccess', { mode: modeLabel, count: result.totalActive }), 'ok');
    void sendRuntimeMessage({ type: 'SCHEDULE_SYNC' });
  } catch (err) {
    showToast(t('toast.importFail', { error: err instanceof Error ? err.message : String(err) }), 'error');
  }
});

// React live when biometric helper enrolls or unlocks in popup window!
chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'session' || (areaName === 'local' && changes[STORAGE_KEYS.BIOMETRIC_WRAP])) {
    void refreshSessionAndStatus();
  }
});

async function init(): Promise<void> {
  settings = await getSyncSettings();
  populateForm();
  await Promise.all([refreshShortcutBadge(), refreshSessionAndStatus()]);
}

void init();
