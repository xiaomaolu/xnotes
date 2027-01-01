import { describe, expect, it } from 'vitest';
import {
  mergeNoteDatabases,
  normalizeTags,
  parseNotesDatabase,
  SCHEMA_VERSION,
  type NotesDatabase,
  type UserNote,
} from '../src/core/schema';

function makeNote(partial: Partial<UserNote> & { userId: string }): UserNote {
  return {
    userId: partial.userId,
    note: partial.note ?? '',
    tags: partial.tags ?? [],
    ...(partial.color ? { color: partial.color } : {}),
    ...(partial.avatarUrl ? { avatarUrl: partial.avatarUrl } : {}),
    lastScreenName: partial.lastScreenName ?? 'user',
    lastDisplayName: partial.lastDisplayName ?? 'User',
    formerScreenNames: partial.formerScreenNames ?? [],
    createdAt: partial.createdAt ?? 1000,
    updatedAt: partial.updatedAt ?? 1000,
    deletedAt: partial.deletedAt ?? null,
  };
}

describe('Tombstone LWW merge and schema validation', () => {
  it('picks newer note by updatedAt and preserves former handles on rename', () => {
    const local: NotesDatabase = {
      schemaVersion: SCHEMA_VERSION,
      notes: {
        '100': makeNote({
          userId: '100',
          note: 'old note',
          tags: ['old'],
          lastScreenName: 'alex_old',
          updatedAt: 2000,
        }),
      },
    };

    const remote: NotesDatabase = {
      schemaVersion: SCHEMA_VERSION,
      notes: {
        '100': makeNote({
          userId: '100',
          note: 'new note after rename',
          tags: ['founder'],
          lastScreenName: 'alex_new',
          updatedAt: 5000,
        }),
      },
    };

    const res = mergeNoteDatabases(local, remote);
    expect(res.changedLocal).toBe(true);
    expect(res.conflictsResolved).toBe(1);
    expect(res.merged.notes['100'].note).toBe('new note after rename');
    expect(res.merged.notes['100'].lastScreenName).toBe('alex_new');
    expect(res.merged.notes['100'].formerScreenNames).toEqual(['alex_old']);
  });

  it('prevents deleted note resurrection via tombstone timestamp', () => {
    const local: NotesDatabase = {
      schemaVersion: SCHEMA_VERSION,
      notes: {
        '200': makeNote({
          userId: '200',
          note: '',
          tags: [],
          updatedAt: 6000,
          deletedAt: 6000,
        }),
      },
    };

    const remote: NotesDatabase = {
      schemaVersion: SCHEMA_VERSION,
      notes: {
        '200': makeNote({
          userId: '200',
          note: 'stale note from device B',
          tags: ['stale'],
          updatedAt: 3000,
          deletedAt: null,
        }),
      },
    };

    const res = mergeNoteDatabases(local, remote);
    expect(res.merged.notes['200'].deletedAt).toBe(6000);
    expect(res.merged.notes['200'].note).toBe('');
    expect(res.merged.notes['200'].tags).toEqual([]);
    expect(res.changedRemote).toBe(true);
  });

  it('allows recreating a note after an earlier deletion', () => {
    const local: NotesDatabase = {
      schemaVersion: SCHEMA_VERSION,
      notes: {
        '300': makeNote({
          userId: '300',
          note: '',
          updatedAt: 4000,
          deletedAt: 4000,
        }),
      },
    };

    const remote: NotesDatabase = {
      schemaVersion: SCHEMA_VERSION,
      notes: {
        '300': makeNote({
          userId: '300',
          note: 're-added note',
          tags: ['important'],
          updatedAt: 9000,
          deletedAt: null,
        }),
      },
    };

    const res = mergeNoteDatabases(local, remote);
    expect(res.merged.notes['300'].deletedAt).toBeNull();
    expect(res.merged.notes['300'].note).toBe('re-added note');
  });

  it('normalizes tags and validates imported JSON safely', () => {
    expect(normalizeTags([' #Founder ', 'founder', 'Local First', ''])).toEqual([
      'Founder',
      'Local-First',
    ]);

    const parsed = parseNotesDatabase({
      schemaVersion: 1,
      notes: {
        '999': {
          userId: '999',
          note: 'valid',
          tags: ['#a', 'A'],
          lastScreenName: '@tester',
        },
        invalid_non_numeric: {
          userId: 'abc',
          note: 'should be skipped',
        },
      },
    });
    expect(Object.keys(parsed.notes)).toEqual(['999']);
    expect(parsed.notes['999'].lastScreenName).toBe('tester');
    expect(parsed.notes['999'].tags).toEqual(['a']);
  });

  it('preserves LED indicator colors across parse and LWW merge', () => {
    const parsed = parseNotesDatabase({
      schemaVersion: 1,
      notes: {
        '777': {
          userId: '777',
          note: 'VIP contact',
          tags: ['vip'],
          color: 'green',
          lastScreenName: 'vip_user',
          updatedAt: 2000,
        },
        '778': {
          userId: '778',
          note: 'Invalid color falls back to default',
          tags: [],
          color: 'neon-rainbow',
          lastScreenName: 'other',
          updatedAt: 2000,
        },
      },
    });
    expect(parsed.notes['777'].color).toBe('green');
    expect(parsed.notes['778'].color).toBeUndefined();

    const remote: NotesDatabase = {
      schemaVersion: SCHEMA_VERSION,
      notes: {
        '777': makeNote({
          userId: '777',
          note: 'VIP contact',
          tags: ['vip'],
          color: 'blue',
          lastScreenName: 'vip_user',
          updatedAt: 5000,
        }),
      },
    };

    const merged = mergeNoteDatabases(parsed, remote);
    expect(merged.changedLocal).toBe(true);
    expect(merged.merged.notes['777'].color).toBe('blue');
  });

  it('validates twimg.com avatar URLs and preserves them across LWW merge', () => {
    const parsed = parseNotesDatabase({
      schemaVersion: 1,
      notes: {
        '881': {
          userId: '881',
          note: 'Has real avatar',
          tags: [],
          avatarUrl: 'https://pbs.twimg.com/profile_images/12345/abc_normal.jpg',
          lastScreenName: 'alice',
          updatedAt: 2000,
        },
        '882': {
          userId: '882',
          note: 'Untrusted URL stripped',
          tags: [],
          avatarUrl: 'https://evil.example.com/tracker.png',
          lastScreenName: 'bob',
          updatedAt: 2000,
        },
      },
    });
    expect(parsed.notes['881'].avatarUrl).toBe(
      'https://pbs.twimg.com/profile_images/12345/abc_normal.jpg',
    );
    expect(parsed.notes['882'].avatarUrl).toBeUndefined();

    // Newer note from a device without avatar must still retain loser's captured avatar
    const remote: NotesDatabase = {
      schemaVersion: SCHEMA_VERSION,
      notes: {
        '881': makeNote({
          userId: '881',
          note: 'Updated text without avatar',
          lastScreenName: 'alice',
          updatedAt: 5000,
        }),
      },
    };
    const merged = mergeNoteDatabases(parsed, remote);
    expect(merged.merged.notes['881'].note).toBe('Updated text without avatar');
    expect(merged.merged.notes['881'].avatarUrl).toBe(
      'https://pbs.twimg.com/profile_images/12345/abc_normal.jpg',
    );
    expect(merged.changedRemote).toBe(true);
  });
});
