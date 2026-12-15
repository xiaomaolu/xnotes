import type { WebDavConfig } from '../schema';
import { PreconditionFailedError, SyncAuthError, type RemoteBlob, type SyncProvider } from './types';

function utf8ToBase64(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

function buildFileUrl(baseUrl: string, fileName: string): string {
  const trimmedBase = baseUrl.trim().replace(/\/+$/, '');
  const cleanFile = (fileName.trim() || 'xnotes.enc.json').replace(/^\/+/, '');
  return `${trimmedBase}/${cleanFile}`;
}

export class WebDavSyncProvider implements SyncProvider {
  readonly name = 'WebDAV';
  private readonly config: WebDavConfig;
  private readonly fetcher: typeof fetch;

  constructor(config: WebDavConfig, fetcher: typeof fetch = fetch.bind(globalThis)) {
    this.config = config;
    this.fetcher = fetcher;
  }

  private authHeaders(): Record<string, string> {
    const headers: Record<string, string> = {};
    if (this.config.username || this.config.password) {
      headers['Authorization'] = `Basic ${utf8ToBase64(`${this.config.username}:${this.config.password}`)}`;
    }
    return headers;
  }

  private get fileUrl(): string {
    if (!this.config.baseUrl.trim()) {
      throw new Error('请先填写 WebDAV 目录地址');
    }
    return buildFileUrl(this.config.baseUrl, this.config.fileName);
  }

  async testConnection(): Promise<void> {
    const base = this.config.baseUrl.trim().replace(/\/+$/, '') + '/';
    if (!this.config.baseUrl.trim()) {
      throw new Error('请先填写 WebDAV 目录地址');
    }

    // Try PROPFIND (Depth: 0) first — standard across Nextcloud, Jianguoyun, Synology, Alist
    const res = await this.fetcher(base, {
      method: 'PROPFIND',
      headers: {
        ...this.authHeaders(),
        Depth: '0',
      },
    });

    if (res.status === 401 || res.status === 403) {
      throw new SyncAuthError(`WebDAV 认证失败 (${res.status})，请检查用户名和应用密码`);
    }
    if (res.status === 405 || res.status === 501) {
      // Fallback to HEAD on target file for minimal WebDAV servers
      const headRes = await this.fetcher(this.fileUrl, {
        method: 'HEAD',
        headers: this.authHeaders(),
      });
      if (headRes.status === 401 || headRes.status === 403) {
        throw new SyncAuthError(`WebDAV 认证失败 (${headRes.status})`);
      }
      if (!headRes.ok && headRes.status !== 404) {
        throw new Error(`WebDAV 连接失败 (${headRes.status})`);
      }
      return;
    }

    if (res.status === 404) {
      throw new Error('目标 WebDAV 目录不存在，请先在网盘/NAS 中创建该目录');
    }
    if (!res.ok && res.status !== 207) {
      throw new Error(`WebDAV 连接异常 (HTTP ${res.status})`);
    }
  }

  async pull(): Promise<RemoteBlob | null> {
    const res = await this.fetcher(this.fileUrl, {
      method: 'GET',
      headers: {
        ...this.authHeaders(),
        'Cache-Control': 'no-cache',
      },
    });

    if (res.status === 404) return null;
    if (res.status === 401 || res.status === 403) {
      throw new SyncAuthError(`WebDAV 认证失败 (${res.status})`);
    }
    if (!res.ok) {
      throw new Error(`WebDAV 拉取失败 (HTTP ${res.status})`);
    }

    const content = await res.text();
    const etag = res.headers.get('etag') ?? undefined;
    return { content, etag };
  }

  async push(content: string, expectedEtag?: string): Promise<{ etag?: string }> {
    const headers: Record<string, string> = {
      ...this.authHeaders(),
      'Content-Type': 'application/json; charset=utf-8',
    };
    if (expectedEtag) {
      headers['If-Match'] = expectedEtag;
    }

    const res = await this.fetcher(this.fileUrl, {
      method: 'PUT',
      headers,
      body: content,
    });

    if (res.status === 412) {
      throw new PreconditionFailedError();
    }
    if (res.status === 401 || res.status === 403) {
      throw new SyncAuthError(`WebDAV 写入鉴权失败 (${res.status})`);
    }
    if (res.status === 429) {
      throw new Error('WebDAV 触发频率限制 (429)，请稍后再试');
    }
    if (!res.ok) {
      throw new Error(`WebDAV 上传失败 (HTTP ${res.status})`);
    }

    const etag = res.headers.get('etag') ?? undefined;
    return { etag };
  }
}
