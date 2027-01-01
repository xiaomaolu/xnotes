import {
  createEmptyDatabase,
  DEFAULT_BACKUP_META,
  DEFAULT_SYNC_SETTINGS,
  DEFAULT_SYNC_STATUS,
  isActiveNote,
  mergeFormerHandles,
  mergeNoteDatabases,
  normalizeAvatarUrl,
  normalizeNoteColor,
  normalizeScreenName,
  normalizeTags,
  parseNotesDatabase,
  type BackupMeta,
  type BiometricWrapRecord,
  type HandleCacheEntry,
  type NoteColor,
  type NotesDatabase,
  type SyncSettings,
  type SyncStatus,
  type UserNote,
} from './schema';

export const STORAGE_KEYS = {
  NOTES_DB: 'xnotes_db_v1',
  HANDLE_MAP: 'xnotes_handle_map_v1',
  SYNC_SETTINGS: 'xnotes_sync_settings_v1',
  SYNC_STATUS: 'xnotes_sync_status_v1',
  BACKUP_META: 'xnotes_backup_meta_v1',
  BIOMETRIC_WRAP: 'xnotes_biometric_wrap_v1',
} as const;

const MAX_HANDLE_CACHE_ENTRIES = 10_000;

export async function getNotesDatabase(): Promise<NotesDatabase> {
  const res = await chrome.storage.local.get(STORAGE_KEYS.NOTES_DB);
  const stored = res[STORAGE_KEYS.NOTES_DB];
  if (!stored) return createEmptyDatabase();
  try {
    return parseNotesDatabase(stored);
  } catch {
    return createEmptyDatabase();
  }
}

export async function setNotesDatabase(db: NotesDatabase): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.NOTES_DB]: db });
}

export async function getNoteByUserId(userId: string): Promise<UserNote | null> {
  const db = await getNotesDatabase();
  const note = db.notes[userId];
  return note ?? null;
}

export interface UpsertNoteInput {
  userId: string;
  note: string;
  tags: string[];
  color?: NoteColor;
  avatarUrl?: string;
  screenName?: string;
  displayName?: string;
}

export async function upsertNote(input: UpsertNoteInput): Promise<UserNote> {
  const db = await getNotesDatabase();
  const now = Date.now();
  const existing = db.notes[input.userId];
  const cleanNote = input.note.trim();
  const cleanTags = normalizeTags(input.tags);
  const incomingScreenName = normalizeScreenName(input.screenName ?? '');
  const lastScreenName = incomingScreenName || existing?.lastScreenName || '';
  const lastDisplayName = input.displayName?.trim() || existing?.lastDisplayName || '';
  const formerScreenNames = mergeFormerHandles(
    lastScreenName,
    existing?.formerScreenNames,
    existing?.lastScreenName,
  );

  const isEmpty = cleanNote.length === 0 && cleanTags.length === 0;
  const normalizedColor = isEmpty
    ? undefined
    : normalizeNoteColor(input.color !== undefined ? input.color : existing?.color);
  const normalizedAvatar = isEmpty
    ? undefined
    : normalizeAvatarUrl(input.avatarUrl) ?? normalizeAvatarUrl(existing?.avatarUrl);

  const updated: UserNote = {
    userId: input.userId,
    note: isEmpty ? '' : input.note,
    tags: isEmpty ? [] : cleanTags,
    ...(normalizedColor ? { color: normalizedColor } : {}),
    ...(normalizedAvatar ? { avatarUrl: normalizedAvatar } : {}),
    lastScreenName,
    lastDisplayName,
    formerScreenNames,
    createdAt: existing?.createdAt ?? now,
    updatedAt: now,
    deletedAt: isEmpty ? now : null,
  };

  db.notes[input.userId] = updated;
  await setNotesDatabase(db);
  return updated;
}

export async function deleteNote(userId: string): Promise<UserNote | null> {
  const db = await getNotesDatabase();
  const existing = db.notes[userId];
  if (!existing) return null;
  const now = Date.now();
  const tombstoned: UserNote = {
    userId: existing.userId,
    note: '',
    tags: [],
    lastScreenName: existing.lastScreenName,
    lastDisplayName: existing.lastDisplayName,
    formerScreenNames: existing.formerScreenNames,
    createdAt: existing.createdAt,
    updatedAt: now,
    deletedAt: now,
  };
  db.notes[userId] = tombstoned;
  await setNotesDatabase(db);
  return tombstoned;
}

/**
 * Update cached handle mapping AND keep noted user's lastScreenName / formerScreenNames fresh
 * whenever we observe a rename on X.
 */
export async function recordObservedUsers(
  users: Array<{ userId: string; screenName: string; displayName?: string; avatarUrl?: string }>,
): Promise<boolean> {
  if (!users.length) return false;

  const [mapRes, db] = await Promise.all([
    chrome.storage.local.get(STORAGE_KEYS.HANDLE_MAP),
    getNotesDatabase(),
  ]);

  const handleMap: Record<string, HandleCacheEntry> = (mapRes[STORAGE_KEYS.HANDLE_MAP] as Record<
    string,
    HandleCacheEntry
  >) ?? {};

  const now = Date.now();
  let mapDirty = false;
  let dbDirty = false;

  for (const u of users) {
    const userId = String(u.userId).trim();
    const screenName = normalizeScreenName(u.screenName);
    if (!/^\d{1,25}$/.test(userId) || !screenName) continue;
    const displayName = (u.displayName ?? '').trim();
    const avatarUrl = normalizeAvatarUrl(u.avatarUrl);
    const key = screenName.toLowerCase();

    const prevMap = handleMap[key];
    if (
      !prevMap ||
      prevMap.userId !== userId ||
      (displayName && prevMap.displayName !== displayName) ||
      (avatarUrl && prevMap.avatarUrl !== avatarUrl)
    ) {
      const nextAvatar = avatarUrl ?? prevMap?.avatarUrl;
      handleMap[key] = {
        userId,
        screenName,
        displayName: displayName || prevMap?.displayName || '',
        ...(nextAvatar ? { avatarUrl: nextAvatar } : {}),
        seenAt: now,
      };
      mapDirty = true;
    }

    const existingNote = db.notes[userId];
    if (existingNote) {
      const handleChanged =
        existingNote.lastScreenName.toLowerCase() !== screenName.toLowerCase();
      const nameChanged = Boolean(displayName) && existingNote.lastDisplayName !== displayName;
      const avatarChanged =
        existingNote.deletedAt === null && Boolean(avatarUrl) && existingNote.avatarUrl !== avatarUrl;
      if (handleChanged || nameChanged || avatarChanged) {
        const formerScreenNames = mergeFormerHandles(
          screenName,
          existingNote.formerScreenNames,
          existingNote.lastScreenName,
        );
        const nextAvatar = avatarUrl ?? existingNote.avatarUrl;
        db.notes[userId] = {
          ...existingNote,
          ...(existingNote.deletedAt === null && nextAvatar ? { avatarUrl: nextAvatar } : {}),
          lastScreenName: screenName,
          lastDisplayName: displayName || existingNote.lastDisplayName,
          formerScreenNames,
        };
        dbDirty = true;
      }
    }
  }

  // Prune handle cache if it grows too large
  if (mapDirty) {
    const keys = Object.keys(handleMap);
    if (keys.length > MAX_HANDLE_CACHE_ENTRIES) {
      keys
        .sort((a, b) => handleMap[a].seenAt - handleMap[b].seenAt)
        .slice(0, keys.length - MAX_HANDLE_CACHE_ENTRIES + 1000)
        .forEach((k) => {
          delete handleMap[k];
        });
    }
  }

  const writes: Record<string, unknown> = {};
  if (mapDirty) writes[STORAGE_KEYS.HANDLE_MAP] = handleMap;
  if (dbDirty) writes[STORAGE_KEYS.NOTES_DB] = db;
  if (Object.keys(writes).length > 0) {
    await chrome.storage.local.set(writes);
  }
  return dbDirty;
}

export async function getHandleMap(): Promise<Record<string, HandleCacheEntry>> {
  const res = await chrome.storage.local.get(STORAGE_KEYS.HANDLE_MAP);
  return (res[STORAGE_KEYS.HANDLE_MAP] as Record<string, HandleCacheEntry>) ?? {};
}

export async function getSyncSettings(): Promise<SyncSettings> {
  const res = await chrome.storage.local.get(STORAGE_KEYS.SYNC_SETTINGS);
  const stored = res[STORAGE_KEYS.SYNC_SETTINGS] as Partial<SyncSettings> | undefined;
  return {
    ...DEFAULT_SYNC_SETTINGS,
    ...stored,
    webdav: { ...DEFAULT_SYNC_SETTINGS.webdav, ...(stored?.webdav ?? {}) },
    s3: { ...DEFAULT_SYNC_SETTINGS.s3, ...(stored?.s3 ?? {}) },
    gdrive: { ...DEFAULT_SYNC_SETTINGS.gdrive, ...(stored?.gdrive ?? {}) },
  };
}

export async function saveSyncSettings(settings: SyncSettings): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.SYNC_SETTINGS]: settings });
}

export async function getSyncStatus(): Promise<SyncStatus> {
  const res = await chrome.storage.local.get(STORAGE_KEYS.SYNC_STATUS);
  const stored = res[STORAGE_KEYS.SYNC_STATUS] as Partial<SyncStatus> | undefined;
  return { ...DEFAULT_SYNC_STATUS, ...stored };
}

export async function updateSyncStatus(patch: Partial<SyncStatus>): Promise<SyncStatus> {
  const current = await getSyncStatus();
  const next: SyncStatus = { ...current, ...patch };
  await chrome.storage.local.set({ [STORAGE_KEYS.SYNC_STATUS]: next });
  return next;
}

export async function getBackupMeta(): Promise<BackupMeta> {
  const res = await chrome.storage.local.get(STORAGE_KEYS.BACKUP_META);
  const stored = res[STORAGE_KEYS.BACKUP_META] as Partial<BackupMeta> | undefined;
  return { ...DEFAULT_BACKUP_META, ...stored };
}

export async function updateBackupMeta(patch: Partial<BackupMeta>): Promise<BackupMeta> {
  const current = await getBackupMeta();
  const next: BackupMeta = { ...current, ...patch };
  await chrome.storage.local.set({ [STORAGE_KEYS.BACKUP_META]: next });
  return next;
}

export async function getBiometricWrapRecord(): Promise<BiometricWrapRecord | null> {
  const res = await chrome.storage.local.get(STORAGE_KEYS.BIOMETRIC_WRAP);
  const rec = res[STORAGE_KEYS.BIOMETRIC_WRAP] as BiometricWrapRecord | undefined;
  return rec && rec.version === 1 && rec.credentialId && rec.wrappedKey ? rec : null;
}

export async function saveBiometricWrapRecord(record: BiometricWrapRecord): Promise<void> {
  await chrome.storage.local.set({ [STORAGE_KEYS.BIOMETRIC_WRAP]: record });
}

export async function clearBiometricWrapRecord(): Promise<void> {
  await chrome.storage.local.remove(STORAGE_KEYS.BIOMETRIC_WRAP);
}

export function listActiveNotes(db: NotesDatabase): UserNote[] {
  return Object.values(db.notes)
    .filter(isActiveNote)
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function listAllTags(db: NotesDatabase): Array<{ tag: string; count: number }> {
  const counts = new Map<string, number>();
  for (const note of listActiveNotes(db)) {
    for (const t of note.tags) {
      counts.set(t, (counts.get(t) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag));
}

export function filterNotes(notes: UserNote[], query: string, selectedTag: string | null): UserNote[] {
  const q = query.trim().toLowerCase();
  return notes.filter((item) => {
    if (selectedTag && !item.tags.includes(selectedTag)) return false;
    if (!q) return true;
    const haystack = [
      item.userId,
      item.lastScreenName,
      `@${item.lastScreenName}`,
      item.lastDisplayName,
      item.note,
      ...item.formerScreenNames,
      ...item.formerScreenNames.map((h) => `@${h}`),
      ...item.tags,
      ...item.tags.map((t) => `#${t}`),
    ]
      .join(' ')
      .toLowerCase();
    return haystack.includes(q);
  });
}

export async function importNotesDatabase(
  incoming: NotesDatabase,
  mode: 'merge' | 'replace',
): Promise<{ totalActive: number; conflictsResolved: number }> {
  if (mode === 'replace') {
    await setNotesDatabase(incoming);
    return { totalActive: listActiveNotes(incoming).length, conflictsResolved: 0 };
  }
  const local = await getNotesDatabase();
  const { merged, conflictsResolved } = mergeNoteDatabases(local, incoming);
  await setNotesDatabase(merged);
  return { totalActive: listActiveNotes(merged).length, conflictsResolved };
}
