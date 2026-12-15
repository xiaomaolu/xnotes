export interface RemoteBlob {
  content: string;
  etag?: string;
}

export interface SyncProvider {
  readonly name: string;
  testConnection(): Promise<void>;
  pull(): Promise<RemoteBlob | null>;
  push(content: string, expectedEtag?: string): Promise<{ etag?: string }>;
}

export class PreconditionFailedError extends Error {
  constructor(message = '远端文件已被其他设备更新，需要重新合并') {
    super(message);
    this.name = 'PreconditionFailedError';
  }
}

export class SyncAuthError extends Error {
  constructor(message = '云端认证失败，请检查凭据或重新授权') {
    super(message);
    this.name = 'SyncAuthError';
  }
}
