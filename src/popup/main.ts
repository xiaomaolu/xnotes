import { applyDocumentI18n, formatTimestamp, setActiveLanguage, t, type MessageKey } from '../core/i18n';
import { sendRuntimeMessage } from '../core/messages';
import {
  DEFAULT_NOTE_COLOR,
  getNoteColorStyle,
  normalizeAvatarUrl,
  NOTE_COLORS,
  resolveNoteColor,
  type BackupMeta,
  type NoteColor,
  type NotesDatabase,
  type SyncSettings,
  type UserNote,
} from '../core/schema';
import {
  deleteNote,
  filterNotes,
  getBackupMeta,
  getNotesDatabase,
  getSyncSettings,
  listActiveNotes,
  listAllTags,
  STORAGE_KEYS,
  updateBackupMeta,
  upsertNote,
} from '../core/storage';

const BACKUP_REMINDER_THRESHOLD = 20;
const BACKUP_STALE_MS = 30 * 24 * 60 * 60 * 1000;
const REMINDER_DISMISS_MS = 14 * 24 * 60 * 60 * 1000;

let db: NotesDatabase = { schemaVersion: 1, notes: {} };
let settings: SyncSettings;
let backupMeta: BackupMeta = { lastBackupAt: null, reminderDismissedAt: null };
let selectedTag: string | null = null;
let editingUserId: string | null = null;
let editingColor: NoteColor = DEFAULT_NOTE_COLOR;

const elCount = document.getElementById('note-count') as HTMLSpanElement;
const elSyncBadge = document.getElementById('sync-badge') as HTMLSpanElement;
const elBtnSync = document.getElementById('btn-sync') as HTMLButtonElement;
const elBtnOptions = document.getElementById('btn-options') as HTMLButtonElement;
const elBtnOpenBackup = document.getElementById('btn-open-backup') as HTMLButtonElement;
const elUnlockBar = document.getElementById('unlock-bar') as HTMLDivElement;
const elUnlockInput = document.getElementById('unlock-input') as HTMLInputElement;
const elBtnUnlock = document.getElementById('btn-unlock') as HTMLButtonElement;
const elBtnBioUnlock = document.getElementById('btn-biometric-unlock') as HTMLButtonElement;
const elStatusBanner = document.getElementById('status-banner') as HTMLDivElement;
const elSearch = document.getElementById('search-input') as HTMLInputElement;
const elTagFilters = document.getElementById('tag-filters') as HTMLDivElement;
const elNotesList = document.getElementById('notes-list') as HTMLElement;
const elBackupReminder = document.getElementById('backup-reminder') as HTMLDivElement;
const elBackupReminderText = document.getElementById('backup-reminder-text') as HTMLSpanElement;
const elBtnQuickExport = document.getElementById('btn-quick-export') as HTMLButtonElement;
const elBtnDismissReminder = document.getElementById('btn-dismiss-reminder') as HTMLButtonElement;

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function initialsOf(displayName: string, handle: string): string {
  const src = (displayName || handle || 'X').trim().replace(/^@/, '');
  return src.slice(0, 2).toUpperCase();
}

function showBanner(
  text: string,
  type: 'info' | 'ok' | 'error' = 'info',
  action?: { label: string; onClick: () => void },
): void {
  elStatusBanner.innerHTML = '';
  const span = document.createElement('span');
  span.textContent = text;
  elStatusBanner.appendChild(span);

  if (action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'banner-action';
    btn.textContent = action.label;
    btn.addEventListener('click', action.onClick);
    elStatusBanner.appendChild(btn);
  }

  elStatusBanner.className = `status-banner ${type === 'info' ? '' : type}`;
  elStatusBanner.hidden = false;
  if (type === 'ok' && !action) {
    setTimeout(() => {
      elStatusBanner.hidden = true;
    }, 2800);
  }
}

function renderBackupReminder(activeCount: number): void {
  if (!settings || settings.provider !== 'none' || activeCount < BACKUP_REMINDER_THRESHOLD) {
    elBackupReminder.hidden = true;
    return;
  }
  const now = Date.now();
  const recentlyBackedUp =
    backupMeta.lastBackupAt !== null && now - backupMeta.lastBackupAt < BACKUP_STALE_MS;
  const recentlyDismissed =
    backupMeta.reminderDismissedAt !== null &&
    now - backupMeta.reminderDismissedAt < REMINDER_DISMISS_MS;

  if (recentlyBackedUp || recentlyDismissed) {
    elBackupReminder.hidden = true;
    return;
  }

  elBackupReminderText.textContent = t('popup.backupReminder', { count: activeCount });
  elBackupReminder.hidden = false;
}

async function handleReconnectGDrive(): Promise<void> {
  showBanner(t('popup.reconnectingGdrive'), 'info');
  const conn = await sendRuntimeMessage({ type: 'CONNECT_GDRIVE' });
  if (!conn.ok) {
    showBanner(conn.error, 'error');
    return;
  }
  const syncRes = await sendRuntimeMessage({ type: 'SYNC_NOW' });
  if (syncRes.ok) {
    showBanner(t('popup.reconnectSuccess'), 'ok');
    db = await getNotesDatabase();
    renderTags();
    renderList();
  } else {
    showBanner(syncRes.error, 'error');
  }
  await refreshSyncHeader();
}

async function refreshSyncHeader(): Promise<void> {
  settings = await getSyncSettings();
  setActiveLanguage(settings.language);
  applyDocumentI18n();

  if (settings.provider === 'none') {
    elSyncBadge.textContent = t('popup.localOnly');
    elSyncBadge.className = 'sync-badge';
    elBtnSync.hidden = true;
    elUnlockBar.hidden = true;
    elBtnBioUnlock.hidden = true;
    renderBackupReminder(listActiveNotes(db).length);
    return;
  }

  elBackupReminder.hidden = true;
  elBtnSync.hidden = false;
  const sessionRes = await sendRuntimeMessage({ type: 'GET_SESSION_STATE' });
  if (!sessionRes.ok) return;

  const unlocked = Boolean(sessionRes.unlocked);
  const biometricEnabled = Boolean(sessionRes.biometricEnabled);
  const status = sessionRes.status;

  if (!unlocked) {
    elSyncBadge.textContent = t('popup.locked');
    elSyncBadge.className = 'sync-badge locked';
    elUnlockBar.hidden = false;
    elBtnBioUnlock.hidden = !biometricEnabled;
  } else if (status?.state === 'error') {
    elSyncBadge.textContent = t('popup.syncError');
    elSyncBadge.className = 'sync-badge error';
    elUnlockBar.hidden = true;
    if (status.lastError) {
      const needsGdriveReauth =
        settings.provider === 'gdrive' &&
        /过期|鉴权|认证|重新登录|重连|expired|auth|401|403/i.test(status.lastError);
      showBanner(
        status.lastError,
        'error',
        needsGdriveReauth
          ? { label: t('popup.reconnectBtn'), onClick: () => void handleReconnectGDrive() }
          : undefined,
      );
    }
  } else if (status?.state === 'syncing') {
    elSyncBadge.textContent = t('popup.syncing');
    elSyncBadge.className = 'sync-badge';
    elUnlockBar.hidden = true;
  } else {
    elSyncBadge.textContent = t('popup.unlocked');
    elSyncBadge.className = 'sync-badge ok';
    elUnlockBar.hidden = true;
  }
}

function renderTags(): void {
  const tags = listAllTags(db);
  if (tags.length === 0) {
    elTagFilters.innerHTML = '';
    return;
  }
  const allChip = `<button class="chip ${selectedTag === null ? 'active' : ''}" data-tag="">${escapeHtml(t('common.all'))}</button>`;
  const chips = tags
    .map(
      ({ tag, count }) =>
        `<button class="chip ${selectedTag === tag ? 'active' : ''}" data-tag="${escapeHtml(tag)}">#${escapeHtml(tag)} · ${count}</button>`,
    )
    .join('');
  elTagFilters.innerHTML = allChip + chips;

  elTagFilters.querySelectorAll<HTMLButtonElement>('.chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.tag || '';
      selectedTag = val ? val : null;
      renderTags();
      renderList();
    });
  });
}

function renderAvatarHtml(item: UserNote): string {
  const initials = escapeHtml(initialsOf(item.lastDisplayName, item.lastScreenName));
  const safeAvatar = normalizeAvatarUrl(item.avatarUrl);
  if (!safeAvatar) {
    return `<div class="avatar">${initials}</div>`;
  }
  return `<div class="avatar"><span>${initials}</span><img class="avatar-img" src="${escapeHtml(safeAvatar)}" alt="" loading="lazy" referrerpolicy="no-referrer" /></div>`;
}

function renderNoteCard(item: UserNote): string {
  const isEditing = editingUserId === item.userId;
  const handleDisplay = item.lastScreenName ? `@${item.lastScreenName}` : `ID ${item.userId}`;
  const displayName = item.lastDisplayName || handleDisplay;
  const avatarHtml = renderAvatarHtml(item);
  const led = getNoteColorStyle(isEditing ? editingColor : item.color);
  const formerHtml =
    item.formerScreenNames.length > 0
      ? `<div class="former">${escapeHtml(t('popup.formerPrefix'))} ${item.formerScreenNames.map((h) => '@' + escapeHtml(h)).join(' · ')}</div>`
      : '';

  if (isEditing) {
    const colorSwatches = NOTE_COLORS.map((c) => {
      const st = getNoteColorStyle(c);
      const label = t(`color.${c}` as MessageKey);
      return `<button type="button" class="color-swatch ${editingColor === c ? 'active' : ''}" data-pick-color="${c}" title="${escapeHtml(label)}" style="--dot-hex:${st.hex};--dot-glow:${st.glow};"></button>`;
    }).join('');

    return `
      <article class="note-item" data-uid="${escapeHtml(item.userId)}">
        <div class="note-top">
          <div class="user-row">
            ${avatarHtml}
            <div class="user-meta">
              <div class="user-line">
                <span class="led-dot" data-role="card-led" style="background:${led.hex};box-shadow:0 0 5px ${led.glow};"></span>
                <span class="display-name">${escapeHtml(displayName)}</span>
                <span class="handle">${escapeHtml(handleDisplay)}</span>
              </div>
              ${formerHtml}
            </div>
          </div>
          <div class="item-actions">
            <button class="link-btn danger" data-action="delete">${escapeHtml(t('common.delete'))}</button>
            <button class="link-btn muted" data-action="cancel">${escapeHtml(t('common.cancel'))}</button>
          </div>
        </div>
        <div class="inline-editor">
          <textarea rows="3" data-field="note">${escapeHtml(item.note)}</textarea>
          <input type="text" data-field="tags" value="${escapeHtml(item.tags.join(', '))}" placeholder="${escapeHtml(t('popup.tagsPlaceholder'))}" />
          <div class="editor-bar">
            <div class="color-picker-row">${colorSwatches}</div>
            <button class="btn-solid-sm" data-action="save">${escapeHtml(t('common.save'))}</button>
          </div>
        </div>
      </article>
    `;
  }

  const tagsHtml = item.tags.map((tag) => `<span class="tag">#${escapeHtml(tag)}</span>`).join('');
  return `
    <article class="note-item" data-uid="${escapeHtml(item.userId)}">
      <div class="note-top">
        <div class="user-row">
          ${avatarHtml}
          <div class="user-meta">
            <div class="user-line">
              <span class="led-dot" style="background:${led.hex};box-shadow:0 0 5px ${led.glow};"></span>
              <span class="display-name">${escapeHtml(displayName)}</span>
              <span class="handle">${escapeHtml(handleDisplay)}</span>
            </div>
            ${formerHtml}
          </div>
        </div>
        <div class="item-actions">
          <button class="link-btn muted" data-action="edit">${escapeHtml(t('common.edit'))}</button>
          <a class="link-btn" href="https://x.com/i/user/${encodeURIComponent(item.userId)}" target="_blank" rel="noreferrer">${escapeHtml(t('popup.profileLink'))}</a>
        </div>
      </div>
      ${item.note ? `<p class="note-body">${escapeHtml(item.note)}</p>` : ''}
      <div class="note-meta-row">
        <div class="tags">${tagsHtml}</div>
        <span class="time">${formatTimestamp(item.updatedAt)}</span>
      </div>
    </article>
  `;
}

function renderList(): void {
  const active = listActiveNotes(db);
  elCount.textContent = String(active.length);
  renderBackupReminder(active.length);

  const filtered = filterNotes(active, elSearch.value, selectedTag);
  if (filtered.length === 0) {
    elNotesList.innerHTML =
      active.length === 0
        ? `
          <div class="empty-state">
            <div class="empty-icon">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round">
                <path d="M15.5 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V8.5L15.5 3Z" />
                <path d="M15 3v6h6" />
              </svg>
            </div>
            <div>${escapeHtml(t('popup.emptyTitle'))}</div>
            <div>${escapeHtml(t('popup.emptyDesc'))}</div>
          </div>
        `
        : `<div class="empty-state">${escapeHtml(t('popup.noMatch'))}</div>`;
    return;
  }

  elNotesList.innerHTML = filtered.map(renderNoteCard).join('');

  elNotesList.querySelectorAll<HTMLImageElement>('.avatar-img').forEach((img) => {
    img.addEventListener('error', () => {
      img.remove();
    });
  });

  elNotesList.querySelectorAll<HTMLElement>('.note-item').forEach((card) => {
    const uid = card.dataset.uid;
    if (!uid) return;
    const current = db.notes[uid];

    card.querySelector('[data-action="edit"]')?.addEventListener('click', () => {
      editingUserId = uid;
      editingColor = resolveNoteColor(current?.color);
      renderList();
    });

    card.querySelector('[data-action="cancel"]')?.addEventListener('click', () => {
      editingUserId = null;
      renderList();
    });

    card.querySelectorAll<HTMLButtonElement>('[data-pick-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const c = btn.dataset.pickColor as NoteColor | undefined;
        if (!c) return;
        editingColor = c;
        const st = getNoteColorStyle(c);
        const ledEl = card.querySelector<HTMLElement>('[data-role="card-led"]');
        if (ledEl) {
          ledEl.style.background = st.hex;
          ledEl.style.boxShadow = `0 0 5px ${st.glow}`;
        }
        card.querySelectorAll<HTMLButtonElement>('[data-pick-color]').forEach((dot) => {
          dot.classList.toggle('active', dot.dataset.pickColor === c);
        });
      });
    });

    card.querySelector('[data-action="save"]')?.addEventListener('click', async () => {
      const noteEl = card.querySelector<HTMLTextAreaElement>('[data-field="note"]');
      const tagsEl = card.querySelector<HTMLInputElement>('[data-field="tags"]');
      const tags = (tagsEl?.value ?? '')
        .split(/[,，\s]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const saved = await upsertNote({
        userId: uid,
        note: noteEl?.value ?? '',
        tags,
        color: editingColor,
        screenName: current?.lastScreenName,
        displayName: current?.lastDisplayName,
      });
      db.notes[uid] = saved;
      editingUserId = null;
      renderTags();
      renderList();
      void sendRuntimeMessage({ type: 'SCHEDULE_SYNC' });
    });

    card.querySelector('[data-action="delete"]')?.addEventListener('click', async () => {
      const deleted = await deleteNote(uid);
      if (deleted) db.notes[uid] = deleted;
      editingUserId = null;
      renderTags();
      renderList();
      void sendRuntimeMessage({ type: 'SCHEDULE_SYNC' });
    });
  });
}

async function handleUnlock(): Promise<void> {
  const passphrase = elUnlockInput.value;
  if (!passphrase) return;
  elBtnUnlock.disabled = true;
  elBtnUnlock.textContent = '...';
  const res = await sendRuntimeMessage({ type: 'UNLOCK_SESSION', passphrase });
  elBtnUnlock.disabled = false;
  elBtnUnlock.textContent = t('popup.unlockBtn');

  if (res.ok) {
    elUnlockInput.value = '';
    showBanner(res.message ?? t('popup.unlockSuccess'), 'ok');
    db = await getNotesDatabase();
    renderTags();
    renderList();
  } else {
    const needsReauth = settings.provider === 'gdrive' && res.code === 'AUTH_EXPIRED';
    showBanner(
      res.error,
      'error',
      needsReauth
        ? { label: t('popup.reconnectBtn'), onClick: () => void handleReconnectGDrive() }
        : undefined,
    );
  }
  await refreshSyncHeader();
}

async function handleBiometricUnlock(): Promise<void> {
  const res = await sendRuntimeMessage({ type: 'START_BIOMETRIC_UNLOCK' });
  if (res.ok) {
    showBanner(res.message ?? t('popup.biometricWaiting'), 'info');
  } else {
    showBanner(res.error, 'error');
  }
}

async function handleSyncNow(): Promise<void> {
  elBtnSync.disabled = true;
  elBtnSync.classList.add('spinning');
  elSyncBadge.textContent = t('popup.syncing');
  const res = await sendRuntimeMessage({ type: 'SYNC_NOW' });
  elBtnSync.disabled = false;
  elBtnSync.classList.remove('spinning');
  if (res.ok) {
    showBanner(res.message ?? t('popup.syncDone'), 'ok');
    db = await getNotesDatabase();
    renderTags();
    renderList();
  } else {
    const needsReauth = settings.provider === 'gdrive' && res.code === 'AUTH_EXPIRED';
    showBanner(
      res.error,
      'error',
      needsReauth
        ? { label: t('popup.reconnectBtn'), onClick: () => void handleReconnectGDrive() }
        : undefined,
    );
  }
  await refreshSyncHeader();
}

async function handleQuickExport(): Promise<void> {
  const currentDb = await getNotesDatabase();
  const d = new Date();
  const stamp = `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, '0')}${String(d.getDate()).padStart(2, '0')}`;
  const blob = new Blob([JSON.stringify(currentDb, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `xnotes-backup-${stamp}.json`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  backupMeta = await updateBackupMeta({ lastBackupAt: Date.now() });
  renderBackupReminder(listActiveNotes(db).length);
  showBanner(t('popup.backupExported'), 'ok');
}

elSearch.addEventListener('input', () => renderList());
elBtnOptions.addEventListener('click', () => chrome.runtime.openOptionsPage());
elBtnOpenBackup.addEventListener('click', () => chrome.runtime.openOptionsPage());
elBtnSync.addEventListener('click', () => void handleSyncNow());
elBtnUnlock.addEventListener('click', () => void handleUnlock());
elBtnBioUnlock.addEventListener('click', () => void handleBiometricUnlock());
elBtnQuickExport.addEventListener('click', () => void handleQuickExport());
elBtnDismissReminder.addEventListener('click', async () => {
  backupMeta = await updateBackupMeta({ reminderDismissedAt: Date.now() });
  elBackupReminder.hidden = true;
});
elUnlockInput.addEventListener('keydown', (ev) => {
  if (ev.key === 'Enter') void handleUnlock();
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName === 'session') {
    void refreshSyncHeader();
    return;
  }
  if (areaName !== 'local') return;
  if (changes[STORAGE_KEYS.NOTES_DB]?.newValue) {
    db = changes[STORAGE_KEYS.NOTES_DB].newValue as NotesDatabase;
    renderTags();
    renderList();
  }
  if (changes[STORAGE_KEYS.SYNC_SETTINGS]?.newValue) {
    void refreshSyncHeader().then(() => {
      renderTags();
      renderList();
    });
  }
});

async function init(): Promise<void> {
  const [loadedDb, loadedSettings, loadedMeta] = await Promise.all([
    getNotesDatabase(),
    getSyncSettings(),
    getBackupMeta(),
  ]);
  db = loadedDb;
  settings = loadedSettings;
  backupMeta = loadedMeta;
  setActiveLanguage(settings.language);
  applyDocumentI18n();

  renderTags();
  renderList();
  await refreshSyncHeader();

  // Action-driven sync: silently sync if unlocked & > 60s since last sync
  void sendRuntimeMessage({ type: 'SYNC_IF_STALE', minIntervalMs: 60_000 })
    .then(async (res) => {
      if (res.ok && res.status) {
        db = await getNotesDatabase();
        renderTags();
        renderList();
      }
      await refreshSyncHeader();
    })
    .catch(() => {});
}

void init();
