import { describe, expect, it } from 'vitest';
import { decryptWithPassphrase, InvalidPassphraseError } from '../src/core/crypto';
import { createEmptyDatabase, SCHEMA_VERSION, type NotesDatabase } from '../src/core/schema';
import { rotateEncryptedPassphrase, runEncryptedSync } from '../src/core/sync/engine';
import { GoogleDriveSyncProvider } from '../src/core/sync/gdrive';
import { buildS3ObjectUrl, signS3Request } from '../src/core/sync/s3';
import { PreconditionFailedError, type RemoteBlob, type SyncProvider } from '../src/core/sync/types';
import { WebDavSyncProvider } from '../src/core/sync/webdav';

class MemoryCloudProvider implements SyncProvider {
  readonly name = 'MemoryCloud';
  stored: RemoteBlob | null = null;
  etagSeq = 0;
  failNextPushOnce = false;

  async testConnection(): Promise<void> {}

  async pull(): Promise<RemoteBlob | null> {
    return this.stored ? { ...this.stored } : null;
  }

  async push(content: string, expectedEtag?: string): Promise<{ etag?: string }> {
    if (this.failNextPushOnce) {
      this.failNextPushOnce = false;
      throw new PreconditionFailedError();
    }
    if (this.stored && expectedEtag && this.stored.etag !== expectedEtag) {
      throw new PreconditionFailedError();
    }
    const nextEtag = `"v${++this.etagSeq}"`;
    this.stored = { content, etag: nextEtag };
    return { etag: nextEtag };
  }
}

describe('Encrypted multi-device sync engine & cloud providers', () => {
  it('syncs two devices E2EE without leaking plaintext and recovers from 412 conflict', async () => {
    const cloud = new MemoryCloudProvider();

    let deviceADb: NotesDatabase = {
      schemaVersion: SCHEMA_VERSION,
      notes: {
        '101': {
          userId: '101',
          note: 'Alice private memo',
          tags: ['vip'],
          lastScreenName: 'alice',
          lastDisplayName: 'Alice',
          formerScreenNames: [],
          createdAt: 1000,
          updatedAt: 2000,
          deletedAt: null,
        },
      },
    };

    let deviceBDb: NotesDatabase = {
      schemaVersion: SCHEMA_VERSION,
      notes: {
        '202': {
          userId: '202',
          note: 'Bob secret memo',
          tags: ['dev'],
          lastScreenName: 'bob',
          lastDisplayName: 'Bob',
          formerScreenNames: [],
          createdAt: 1500,
          updatedAt: 3000,
          deletedAt: null,
        },
      },
    };

    // Device A pushes first
    const resA = await runEncryptedSync({
      provider: cloud,
      getLocalDb: async () => deviceADb,
      saveLocalDb: async (db) => {
        deviceADb = db;
      },
      passphrase: 'shared-vault-password',
    });
    expect(resA.pushed).toBe(true);
    expect(cloud.stored).not.toBeNull();
    // Server must only see ciphertext, never plaintext
    expect(cloud.stored!.content).not.toContain('Alice private memo');
    expect(cloud.stored!.content).not.toContain('alice');

    // Device B experiences a 412 conflict once and auto-retries Pull -> Merge -> Push
    cloud.failNextPushOnce = true;
    const resB = await runEncryptedSync({
      provider: cloud,
      getLocalDb: async () => deviceBDb,
      saveLocalDb: async (db) => {
        deviceBDb = db;
      },
      passphrase: 'shared-vault-password',
    });

    expect(resB.pushed).toBe(true);
    expect(resB.activeNotesCount).toBe(2);
    expect(deviceBDb.notes['101']?.note).toBe('Alice private memo');
    expect(deviceBDb.notes['202']?.note).toBe('Bob secret memo');

    // Device A syncs again using only derived session key material (no plaintext passphrase!)
    const resA2 = await runEncryptedSync({
      provider: cloud,
      getLocalDb: async () => deviceADb,
      saveLocalDb: async (db) => {
        deviceADb = db;
      },
      keyMaterial: resA.material,
    });
    expect(resA2.pulled).toBe(true);
    expect(resA2.pushed).toBe(false);
    expect(deviceADb.notes['202']?.note).toBe('Bob secret memo');
  });

  it('builds S3 URLs for path-style and virtual-hosted-style and generates valid AWS SigV4 headers', async () => {
    expect(
      buildS3ObjectUrl({
        endpoint: 'https://r2.example.com',
        region: 'auto',
        bucket: 'notes-bucket',
        objectKey: 'xnotes.enc.json',
        accessKeyId: 'ak',
        secretAccessKey: 'sk',
        pathStyle: true,
      }),
    ).toBe('https://r2.example.com/notes-bucket/xnotes.enc.json');

    expect(
      buildS3ObjectUrl({
        endpoint: 'https://s3.us-east-1.amazonaws.com',
        region: 'us-east-1',
        bucket: 'my-bucket',
        objectKey: 'folder/xnotes.enc.json',
        accessKeyId: 'ak',
        secretAccessKey: 'sk',
        pathStyle: false,
      }),
    ).toBe('https://my-bucket.s3.us-east-1.amazonaws.com/folder/xnotes.enc.json');

    const signed = await signS3Request({
      method: 'PUT',
      url: 'https://s3.us-east-1.amazonaws.com/my-bucket/xnotes.enc.json',
      region: 'us-east-1',
      accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
      secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
      body: '{"version":1}',
      now: new Date('2026-12-10T12:00:00Z'),
    });

    expect(signed.headers['x-amz-date']).toBe('20261210T120000Z');
    expect(signed.headers['Authorization']).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/20261210\/us-east-1\/s3\/aws4_request, SignedHeaders=host;x-amz-content-sha256;x-amz-date, Signature=[0-9a-f]{64}$/,
    );
  });

  it('handles WebDAV 404 pull and If-Match 412 push cleanly', async () => {
    const mockFetch: typeof fetch = async (_input, init) => {
      if (init?.method === 'GET') {
        return new Response('Not Found', { status: 404 });
      }
      if (init?.method === 'PUT') {
        const headers = new Headers(init.headers);
        if (headers.get('If-Match') === '"stale"') {
          return new Response('Precondition Failed', { status: 412 });
        }
        return new Response('', { status: 201, headers: { ETag: '"fresh"' } });
      }
      return new Response('', { status: 207 });
    };

    const dav = new WebDavSyncProvider(
      {
        baseUrl: 'https://dav.jianguoyun.com/dav/XNotes/',
        username: 'u@test.com',
        password: 'app-password',
        fileName: 'xnotes.enc.json',
      },
      mockFetch,
    );

    expect(await dav.pull()).toBeNull();
    await expect(dav.push('{}', '"stale"')).rejects.toThrow(PreconditionFailedError);
    expect(await dav.push('{}')).toEqual({ etag: '"fresh"' });
  });

  it('creates and updates encrypted blob in Google Drive appDataFolder', async () => {
    let fileCreated = false;
    let savedBody = '';

    const mockFetch: typeof fetch = async (input, init) => {
      const url = String(input);
      if (url.includes('/drive/v3/files?spaces=appDataFolder')) {
        return new Response(
          JSON.stringify({
            files: fileCreated ? [{ id: 'file_1', headRevisionId: 'rev_1' }] : [],
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (url.includes('/upload/drive/v3/files?uploadType=multipart') && init?.method === 'POST') {
        fileCreated = true;
        savedBody = String(init.body ?? '');
        return new Response(JSON.stringify({ id: 'file_1', headRevisionId: 'rev_1' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url.includes('/drive/v3/files/file_1?alt=media')) {
        return new Response('{"version":1}', { status: 200 });
      }
      if (url.includes('/upload/drive/v3/files/file_1?uploadType=media') && init?.method === 'PATCH') {
        savedBody = String(init.body ?? '');
        return new Response(JSON.stringify({ id: 'file_1', headRevisionId: 'rev_2' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response('Unexpected URL: ' + url, { status: 500 });
    };

    const gdrive = new GoogleDriveSyncProvider(
      { fileName: 'xnotes.enc.json' },
      async () => 'mock-access-token',
      mockFetch,
    );

    expect(await gdrive.pull()).toBeNull();
    const firstPush = await gdrive.push('{"version":1}');
    expect(firstPush.etag).toBe('rev_1');
    expect(savedBody).toContain('"parents":["appDataFolder"]');

    const pulled = await gdrive.pull();
    expect(pulled).toEqual({ content: '{"version":1}', etag: 'rev_1' });

    await expect(gdrive.push('{"version":1}', 'wrong_rev')).rejects.toThrow(PreconditionFailedError);
    const secondPush = await gdrive.push('{"version":1,"v":2}', 'rev_1');
    expect(secondPush.etag).toBe('rev_2');
  });

  it('initializes an empty vault cleanly when both local and remote are empty', async () => {
    const cloud = new MemoryCloudProvider();
    let local = createEmptyDatabase();
    const res = await runEncryptedSync({
      provider: cloud,
      getLocalDb: async () => local,
      saveLocalDb: async (db) => {
        local = db;
      },
      passphrase: 'init-password',
    });
    expect(res.pushed).toBe(true);
    expect(res.activeNotesCount).toBe(0);
    expect(cloud.stored).not.toBeNull();
  });

  it('rotates sync passphrase with a fresh salt so old passphrase fails and new succeeds', async () => {
    const cloud = new MemoryCloudProvider();
    let local: NotesDatabase = {
      schemaVersion: SCHEMA_VERSION,
      notes: {
        '505': {
          userId: '505',
          note: 'Keep after rotation',
          tags: ['core'],
          color: 'green',
          lastScreenName: 'coredev',
          lastDisplayName: 'Core Dev',
          formerScreenNames: [],
          createdAt: 1000,
          updatedAt: 2000,
          deletedAt: null,
        },
      },
    };

    const initial = await runEncryptedSync({
      provider: cloud,
      getLocalDb: async () => local,
      saveLocalDb: async (db) => {
        local = db;
      },
      passphrase: 'old-vault-password',
    });

    const rotated = await rotateEncryptedPassphrase({
      provider: cloud,
      getLocalDb: async () => local,
      saveLocalDb: async (db) => {
        local = db;
      },
      currentMaterial: initial.material,
      newPassphrase: 'brand-new-password',
    });

    expect(rotated.material.salt).not.toBe(initial.material.salt);
    expect(rotated.activeNotesCount).toBe(1);

    const remoteEnvelope = JSON.parse(cloud.stored!.content);
    await expect(decryptWithPassphrase(remoteEnvelope, 'old-vault-password')).rejects.toThrow(
      InvalidPassphraseError,
    );
    const decrypted = JSON.parse(await decryptWithPassphrase(remoteEnvelope, 'brand-new-password'));
    expect(decrypted.notes['505'].note).toBe('Keep after rotation');
    expect(decrypted.notes['505'].color).toBe('green');
  });
});
