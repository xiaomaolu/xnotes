import type { LanguagePreference } from './i18n';

export const SCHEMA_VERSION = 1 as const;

export const NOTE_COLORS = ['orange', 'green', 'blue', 'red', 'gray'] as const;
export type NoteColor = (typeof NOTE_COLORS)[number];
export const DEFAULT_NOTE_COLOR: NoteColor = 'orange';

export const NOTE_COLOR_STYLE: Record<NoteColor, { hex: string; glow: string }> = {
  orange: { hex: '#ff5500', glow: 'rgba(255, 85, 0, 0.52)' },
  green: { hex: '#10b981', glow: 'rgba(16, 185, 129, 0.52)' },
  blue: { hex: '#3b82f6', glow: 'rgba(59, 130, 246, 0.52)' },
  red: { hex: '#ef4444', glow: 'rgba(239, 68, 68, 0.52)' },
  gray: { hex: '#71717a', glow: 'rgba(113, 113, 122, 0.42)' },
};

export function normalizeNoteColor(raw: unknown): NoteColor | undefined {
  if (typeof raw !== 'string') return undefined;
  const clean = raw.trim().toLowerCase();
  if ((NOTE_COLORS as readonly string[]).includes(clean)) {
    return clean === DEFAULT_NOTE_COLOR ? undefined : (clean as NoteColor);
  }
  return undefined;
}

export function resolveNoteColor(color?: NoteColor): NoteColor {
  return color && (NOTE_COLORS as readonly string[]).includes(color) ? color : DEFAULT_NOTE_COLOR;
}

export function getNoteColorStyle(color?: NoteColor): { hex: string; glow: string } {
  return NOTE_COLOR_STYLE[resolveNoteColor(color)];
}

export function normalizeAvatarUrl(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return undefined;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return undefined;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'pbs.twimg.com' && host !== 'abs.twimg.com') return undefined;
    return parsed.href;
  } catch {
    return undefined;
  }
}

export interface UserNote {
  /** X permanent numeric user ID (rest_id) */
  userId: string;
  /** Plaintext private note */
  note: string;
  /** Normalized unique tags (without leading '#') */
  tags: string[];
  /** Optional subtle LED indicator color (omitted means default 'orange') */
  color?: NoteColor;
  /** Latest observed X avatar URL (https://pbs.twimg.com/...) */
  avatarUrl?: string;
  /** Latest observed screen_name (without leading '@') */
  lastScreenName: string;
  /** Latest observed display name */
  lastDisplayName: string;
  /** Historical screen_names captured when the user renames */
  formerScreenNames: string[];
  createdAt: number;
  updatedAt: number;
  /** Tombstone timestamp when deleted; null means active */
  deletedAt: number | null;
}

export interface NotesDatabase {
  schemaVersion: typeof SCHEMA_VERSION;
  notes: Record<string, UserNote>;
}

export interface HandleCacheEntry {
  userId: string;
  screenName: string;
  displayName: string;
  avatarUrl?: string;
  seenAt: number;
}

export type SyncProviderType = 'none' | 'webdav' | 's3' | 'gdrive';

export type SessionLockPolicy = 'browser_close' | '30m' | 'manual_only';

export interface WebDavConfig {
  /** Base folder URL, e.g. https://dav.jianguoyun.com/dav/XNotes/ */
  baseUrl: string;
  username: string;
  password: string;
  fileName: string;
}

export interface S3Config {
  /** Endpoint URL, e.g. https://<account>.r2.cloudflarestorage.com */
  endpoint: string;
  region: string;
  bucket: string;
  objectKey: string;
  accessKeyId: string;
  secretAccessKey: string;
  pathStyle: boolean;
}

export interface GDriveConfig {
  fileName: string;
  connectedEmail?: string;
}

export interface SyncSettings {
  provider: SyncProviderType;
  autoSync: boolean;
  lockPolicy: SessionLockPolicy;
  showFeedIndicator: boolean;
  language: LanguagePreference;
  webdav: WebDavConfig;
  s3: S3Config;
  gdrive: GDriveConfig;
}

export interface SyncStatus {
  state: 'idle' | 'syncing' | 'ok' | 'error' | 'locked';
  lastSyncedAt: number | null;
  lastError: string | null;
  lastEtag: string | null;
  /** Persistent non-secret vault salt aligned with remote ciphertext envelope */
  vaultSalt: string | null;
  vaultIterations: number;
  noteCount: number;
}

export interface BackupMeta {
  lastBackupAt: number | null;
  reminderDismissedAt: number | null;
}

/**
 * Hardware-wrapped vault key record stored in chrome.storage.local when Fingerprint Unlock is enabled.
 * Only holds the AES-256-GCM ciphertext of the PBKDF2 derived key — NEVER the passphrase or raw key.
 */
export interface BiometricWrapRecord {
  version: 1;
  credentialId: string;
  prfSalt: string;
  wrapIv: string;
  wrappedKey: string;
  vaultSalt: string;
  vaultIterations: number;
  createdAt: number;
}

export interface EncryptedEnvelope {
  version: 1;
  kdf: 'PBKDF2-SHA256';
  iterations: number;
  salt: string;
  cipher: 'AES-256-GCM';
  iv: string;
  compression: 'gzip' | 'none';
  ciphertext: string;
}

export interface MergeResult {
  merged: NotesDatabase;
  changedLocal: boolean;
  changedRemote: boolean;
  conflictsResolved: number;
}

export const DEFAULT_SYNC_SETTINGS: SyncSettings = {
  provider: 'none',
  autoSync: true,
  lockPolicy: 'browser_close',
  showFeedIndicator: true,
  language: 'auto',
  webdav: {
    baseUrl: '',
    username: '',
    password: '',
    fileName: 'xnotes.enc.json',
  },
  s3: {
    endpoint: '',
    region: 'auto',
    bucket: '',
    objectKey: 'xnotes.enc.json',
    accessKeyId: '',
    secretAccessKey: '',
    pathStyle: true,
  },
  gdrive: {
    fileName: 'xnotes.enc.json',
    connectedEmail: '',
  },
};

export const DEFAULT_SYNC_STATUS: SyncStatus = {
  state: 'idle',
  lastSyncedAt: null,
  lastError: null,
  lastEtag: null,
  vaultSalt: null,
  vaultIterations: 600_000,
  noteCount: 0,
};

export const DEFAULT_BACKUP_META: BackupMeta = {
  lastBackupAt: null,
  reminderDismissedAt: null,
};

export function createEmptyDatabase(): NotesDatabase {
  return {
    schemaVersion: SCHEMA_VERSION,
    notes: {},
  };
}

export function normalizeScreenName(handle: string): string {
  return handle.trim().replace(/^@+/, '');
}

export function normalizeTag(raw: string): string {
  return raw.trim().replace(/^#+/, '').replace(/\s+/g, '-').slice(0, 32);
}

export function normalizeTags(tags: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const t of tags) {
    const clean = normalizeTag(t);
    const key = clean.toLowerCase();
    if (clean && !seen.has(key)) {
      seen.add(key);
      out.push(clean);
    }
  }
  return out;
}

export function isActiveNote(note: UserNote | undefined | null): note is UserNote {
  if (!note) return false;
  if (note.deletedAt !== null) return false;
  return note.note.trim().length > 0 || note.tags.length > 0;
}

export function getEffectiveTimestamp(note: UserNote): number {
  return Math.max(note.updatedAt || 0, note.deletedAt ?? 0);
}

/**
 * Record handle changes without losing history.
 */
export function mergeFormerHandles(
  currentScreenName: string,
  ...lists: Array<string[] | string | undefined>
): string[] {
  const currentLower = normalizeScreenName(currentScreenName).toLowerCase();
  const seen = new Set<string>();
  const result: string[] = [];

  for (const item of lists) {
    const arr = Array.isArray(item) ? item : item ? [item] : [];
    for (const raw of arr) {
      const clean = normalizeScreenName(raw);
      const lower = clean.toLowerCase();
      if (!clean || lower === currentLower || seen.has(lower)) continue;
      seen.add(lower);
      result.push(clean);
    }
  }
  return result;
}

function notesSemanticallyEqual(a: UserNote, b: UserNote): boolean {
  if (
    a.userId !== b.userId ||
    a.note !== b.note ||
    resolveNoteColor(a.color) !== resolveNoteColor(b.color) ||
    (a.avatarUrl ?? '') !== (b.avatarUrl ?? '') ||
    a.lastScreenName !== b.lastScreenName ||
    a.lastDisplayName !== b.lastDisplayName ||
    a.createdAt !== b.createdAt ||
    a.updatedAt !== b.updatedAt ||
    a.deletedAt !== b.deletedAt
  ) {
    return false;
  }
  if (a.tags.length !== b.tags.length || a.formerScreenNames.length !== b.formerScreenNames.length) {
    return false;
  }
  for (let i = 0; i < a.tags.length; i++) {
    if (a.tags[i] !== b.tags[i]) return false;
  }
  for (let i = 0; i < a.formerScreenNames.length; i++) {
    if (a.formerScreenNames[i] !== b.formerScreenNames[i]) return false;
  }
  return true;
}

/**
 * Last-Write-Wins (LWW) merge with Tombstone delete support and handle history union.
 */
export function mergeNoteDatabases(local: NotesDatabase, remote: NotesDatabase): MergeResult {
  const mergedNotes: Record<string, UserNote> = {};
  const allIds = new Set([...Object.keys(local.notes), ...Object.keys(remote.notes)]);

  let changedLocal = false;
  let changedRemote = false;
  let conflictsResolved = 0;

  for (const userId of allIds) {
    const l = local.notes[userId];
    const r = remote.notes[userId];

    if (l && !r) {
      mergedNotes[userId] = { ...l, tags: [...l.tags], formerScreenNames: [...l.formerScreenNames] };
      changedRemote = true;
      continue;
    }

    if (!l && r) {
      mergedNotes[userId] = { ...r, tags: [...r.tags], formerScreenNames: [...r.formerScreenNames] };
      changedLocal = true;
      continue;
    }

    if (l && r) {
      const lTime = getEffectiveTimestamp(l);
      const rTime = getEffectiveTimestamp(r);

      const winner = rTime > lTime ? r : l;
      const loser = rTime > lTime ? l : r;

      if (!notesSemanticallyEqual(l, r)) {
        conflictsResolved += 1;
      }

      const lastScreenName = normalizeScreenName(winner.lastScreenName || loser.lastScreenName);
      const lastDisplayName = winner.lastDisplayName || loser.lastDisplayName;
      const formerScreenNames = mergeFormerHandles(
        lastScreenName,
        winner.formerScreenNames,
        loser.formerScreenNames,
        loser.lastScreenName,
      );

      const color = winner.deletedAt !== null ? undefined : normalizeNoteColor(winner.color);
      const avatarUrl =
        winner.deletedAt !== null
          ? undefined
          : normalizeAvatarUrl(winner.avatarUrl) ?? normalizeAvatarUrl(loser.avatarUrl);

      const combined: UserNote = {
        userId,
        note: winner.deletedAt !== null ? '' : winner.note,
        tags: winner.deletedAt !== null ? [] : normalizeTags(winner.tags),
        ...(color ? { color } : {}),
        ...(avatarUrl ? { avatarUrl } : {}),
        lastScreenName,
        lastDisplayName,
        formerScreenNames,
        createdAt: Math.min(l.createdAt || winner.createdAt, r.createdAt || winner.createdAt),
        updatedAt: winner.updatedAt,
        deletedAt: winner.deletedAt,
      };

      mergedNotes[userId] = combined;
      if (!notesSemanticallyEqual(l, combined)) changedLocal = true;
      if (!notesSemanticallyEqual(r, combined)) changedRemote = true;
    }
  }

  return {
    merged: {
      schemaVersion: SCHEMA_VERSION,
      notes: mergedNotes,
    },
    changedLocal,
    changedRemote,
    conflictsResolved,
  };
}

/**
 * Validate and normalize an imported JSON database.
 */
export function parseNotesDatabase(raw: unknown): NotesDatabase {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid JSON backup format: root must be an object');
  }
  const obj = raw as Record<string, unknown>;
  const rawNotes = obj.notes;
  if (!rawNotes || typeof rawNotes !== 'object' || Array.isArray(rawNotes)) {
    throw new Error('Invalid JSON backup format: missing notes object');
  }

  const notes: Record<string, UserNote> = {};
  for (const [key, value] of Object.entries(rawNotes as Record<string, unknown>)) {
    if (!value || typeof value !== 'object') continue;
    const item = value as Record<string, unknown>;
    const userId = String(item.userId ?? key).trim();
    if (!/^\d{1,25}$/.test(userId)) continue;

    const now = Date.now();
    const createdAt = typeof item.createdAt === 'number' && Number.isFinite(item.createdAt) ? item.createdAt : now;
    const updatedAt = typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt) ? item.updatedAt : createdAt;
    const deletedAt = typeof item.deletedAt === 'number' && Number.isFinite(item.deletedAt) ? item.deletedAt : null;
    const lastScreenName = normalizeScreenName(typeof item.lastScreenName === 'string' ? item.lastScreenName : '');
    const lastDisplayName = typeof item.lastDisplayName === 'string' ? item.lastDisplayName : '';
    const rawFormer = Array.isArray(item.formerScreenNames)
      ? item.formerScreenNames.filter((x): x is string => typeof x === 'string')
      : [];
    const rawTags = Array.isArray(item.tags)
      ? item.tags.filter((x): x is string => typeof x === 'string')
      : [];
    const color = deletedAt !== null ? undefined : normalizeNoteColor(item.color);
    const avatarUrl = deletedAt !== null ? undefined : normalizeAvatarUrl(item.avatarUrl);

    notes[userId] = {
      userId,
      note: deletedAt !== null ? '' : typeof item.note === 'string' ? item.note : '',
      tags: deletedAt !== null ? [] : normalizeTags(rawTags),
      ...(color ? { color } : {}),
      ...(avatarUrl ? { avatarUrl } : {}),
      lastScreenName,
      lastDisplayName,
      formerScreenNames: mergeFormerHandles(lastScreenName, rawFormer),
      createdAt,
      updatedAt,
      deletedAt,
    };
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    notes,
  };
}

export function isEncryptedEnvelope(raw: unknown): raw is EncryptedEnvelope {
  if (!raw || typeof raw !== 'object') return false;
  const obj = raw as Record<string, unknown>;
  return (
    obj.version === 1 &&
    obj.kdf === 'PBKDF2-SHA256' &&
    obj.cipher === 'AES-256-GCM' &&
    typeof obj.iterations === 'number' &&
    typeof obj.salt === 'string' &&
    typeof obj.iv === 'string' &&
    typeof obj.ciphertext === 'string'
  );
}
