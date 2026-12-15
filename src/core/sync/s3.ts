import type { S3Config } from '../schema';
import { PreconditionFailedError, SyncAuthError, type RemoteBlob, type SyncProvider } from './types';

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

async function sha256Hex(data: string | Uint8Array): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes as BufferSource);
  return toHex(new Uint8Array(hash));
}

async function hmacSha256(key: Uint8Array | string, data: string): Promise<Uint8Array> {
  const keyBytes = typeof key === 'string' ? new TextEncoder().encode(key) : key;
  const cryptoKey = await globalThis.crypto.subtle.importKey(
    'raw',
    keyBytes as BufferSource,
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await globalThis.crypto.subtle.sign(
    'HMAC',
    cryptoKey,
    new TextEncoder().encode(data) as BufferSource,
  );
  return new Uint8Array(sig);
}

function encodeRfc3986(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

function encodeCanonicalPath(pathname: string): string {
  return pathname
    .split('/')
    .map((segment) => encodeRfc3986(decodeURIComponent(segment)))
    .join('/');
}

function formatAmzDates(date: Date): { amzDate: string; dateStamp: string } {
  const iso = date.toISOString().replace(/[:-]|\.\d{3}/g, '');
  return {
    amzDate: iso, // YYYYMMDDTHHMMSSZ
    dateStamp: iso.slice(0, 8), // YYYYMMDD
  };
}

export interface SignedS3Request {
  url: string;
  headers: Record<string, string>;
}

/**
 * Pure Web Crypto AWS Signature Version 4 signer — zero external SDK required.
 * Compatible with AWS S3, Cloudflare R2, MinIO, Backblaze B2, Aliyun OSS (S3 API).
 */
export async function signS3Request(params: {
  method: string;
  url: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  body?: string;
  extraHeaders?: Record<string, string>;
  now?: Date;
}): Promise<SignedS3Request> {
  const parsed = new URL(params.url);
  const { amzDate, dateStamp } = formatAmzDates(params.now ?? new Date());
  const payloadHash = await sha256Hex(params.body ?? '');

  const headerMap = new Map<string, string>();
  headerMap.set('host', parsed.host);
  headerMap.set('x-amz-content-sha256', payloadHash);
  headerMap.set('x-amz-date', amzDate);

  if (params.extraHeaders) {
    for (const [k, v] of Object.entries(params.extraHeaders)) {
      headerMap.set(k.toLowerCase(), v.trim());
    }
  }

  const sortedHeaderKeys = [...headerMap.keys()].sort();
  const canonicalHeaders = sortedHeaderKeys.map((k) => `${k}:${headerMap.get(k)}\n`).join('');
  const signedHeaders = sortedHeaderKeys.join(';');

  const queryPairs = [...parsed.searchParams.entries()]
    .map(([k, v]) => [encodeRfc3986(k), encodeRfc3986(v)] as const)
    .sort((a, b) => (a[0] === b[0] ? a[1].localeCompare(b[1]) : a[0].localeCompare(b[0])));
  const canonicalQuery = queryPairs.map(([k, v]) => `${k}=${v}`).join('&');

  const canonicalUri = encodeCanonicalPath(parsed.pathname || '/');
  const canonicalRequest = [
    params.method.toUpperCase(),
    canonicalUri,
    canonicalQuery,
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const region = params.region.trim() || 'auto';
  const credentialScope = `${dateStamp}/${region}/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    await sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = await hmacSha256(`AWS4${params.secretAccessKey}`, dateStamp);
  const kRegion = await hmacSha256(kDate, region);
  const kService = await hmacSha256(kRegion, 's3');
  const kSigning = await hmacSha256(kService, 'aws4_request');
  const signature = toHex(await hmacSha256(kSigning, stringToSign));

  const authorization =
    `AWS4-HMAC-SHA256 Credential=${params.accessKeyId}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const outHeaders: Record<string, string> = {};
  for (const [k, v] of headerMap.entries()) {
    if (k !== 'host') outHeaders[k] = v;
  }
  outHeaders['Authorization'] = authorization;

  return { url: parsed.toString(), headers: outHeaders };
}

export function buildS3ObjectUrl(config: S3Config): string {
  const endpointRaw = config.endpoint.trim().replace(/\/+$/, '');
  const bucket = config.bucket.trim().replace(/^\/+|\/+$/g, '');
  const key = (config.objectKey.trim() || 'xnotes.enc.json').replace(/^\/+/, '');
  if (!endpointRaw || !bucket) {
    throw new Error('请先填写 S3 Endpoint 与 Bucket');
  }
  const parsed = new URL(endpointRaw);
  const encodedKey = key
    .split('/')
    .map((s) => encodeURIComponent(s))
    .join('/');

  if (config.pathStyle) {
    const basePath = parsed.pathname.replace(/\/+$/, '');
    parsed.pathname = `${basePath}/${encodeURIComponent(bucket)}/${encodedKey}`;
  } else {
    parsed.hostname = `${bucket}.${parsed.hostname}`;
    parsed.pathname = `/${encodedKey}`;
  }
  return parsed.toString();
}

export class S3SyncProvider implements SyncProvider {
  readonly name = 'S3';
  private readonly config: S3Config;
  private readonly fetcher: typeof fetch;

  constructor(config: S3Config, fetcher: typeof fetch = fetch.bind(globalThis)) {
    this.config = config;
    this.fetcher = fetcher;
  }

  private get objectUrl(): string {
    return buildS3ObjectUrl(this.config);
  }

  private async signedFetch(method: string, body?: string, extraHeaders?: Record<string, string>): Promise<Response> {
    if (!this.config.accessKeyId.trim() || !this.config.secretAccessKey.trim()) {
      throw new SyncAuthError('请先填写 S3 Access Key ID 和 Secret Access Key');
    }
    const signed = await signS3Request({
      method,
      url: this.objectUrl,
      region: this.config.region,
      accessKeyId: this.config.accessKeyId.trim(),
      secretAccessKey: this.config.secretAccessKey.trim(),
      body,
      extraHeaders,
    });
    return this.fetcher(signed.url, {
      method,
      headers: signed.headers,
      body,
    });
  }

  async testConnection(): Promise<void> {
    const res = await this.signedFetch('HEAD');
    if (res.status === 401 || res.status === 403) {
      throw new SyncAuthError(`S3 鉴权失败 (HTTP ${res.status})，请检查 Key、Region 与 Bucket 权限`);
    }
    if (!res.ok && res.status !== 404) {
      throw new Error(`S3 连接异常 (HTTP ${res.status})`);
    }
  }

  async pull(): Promise<RemoteBlob | null> {
    const res = await this.signedFetch('GET');
    if (res.status === 404) return null;
    if (res.status === 401 || res.status === 403) {
      throw new SyncAuthError(`S3 读取鉴权失败 (HTTP ${res.status})`);
    }
    if (!res.ok) {
      throw new Error(`S3 拉取失败 (HTTP ${res.status})`);
    }
    const content = await res.text();
    const etag = res.headers.get('etag') ?? undefined;
    return { content, etag };
  }

  async push(content: string, expectedEtag?: string): Promise<{ etag?: string }> {
    const extra: Record<string, string> = {
      'content-type': 'application/json; charset=utf-8',
    };
    if (expectedEtag) {
      extra['if-match'] = expectedEtag;
    }

    let res = await this.signedFetch('PUT', content, extra);

    // Some legacy S3-compatible servers return 501 for conditional PUT If-Match
    if (res.status === 501 && expectedEtag) {
      delete extra['if-match'];
      res = await this.signedFetch('PUT', content, extra);
    }

    if (res.status === 412) {
      throw new PreconditionFailedError();
    }
    if (res.status === 401 || res.status === 403) {
      throw new SyncAuthError(`S3 写入鉴权失败 (HTTP ${res.status})`);
    }
    if (!res.ok) {
      throw new Error(`S3 上传失败 (HTTP ${res.status})`);
    }

    const etag = res.headers.get('etag') ?? undefined;
    return { etag };
  }
}
