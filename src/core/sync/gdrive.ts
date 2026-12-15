import type { GDriveConfig } from '../schema';
import { PreconditionFailedError, SyncAuthError, type RemoteBlob, type SyncProvider } from './types';

const WEB_FALLBACK_CLIENT_ID =
  '9326190001-n7loolttmg5qpv18gs4jfasb4jmp9lir.apps.googleusercontent.com';
const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
const WEB_TOKEN_SESSION_KEY = 'xnotes_gdrive_web_token_session_v1';

interface WebSessionToken {
  accessToken: string;
  expiresAt: number;
}

function normalizeEmailHint(raw?: string): string | undefined {
  const s = raw?.trim() ?? '';
  return s.includes('@') ? s : undefined;
}

async function getStoredWebToken(): Promise<WebSessionToken | null> {
  const res = await chrome.storage.session.get(WEB_TOKEN_SESSION_KEY);
  const tok = res[WEB_TOKEN_SESSION_KEY] as WebSessionToken | undefined;
  if (!tok?.accessToken) return null;
  if (Date.now() >= tok.expiresAt - 90_000) {
    await chrome.storage.session.remove(WEB_TOKEN_SESSION_KEY);
    return null;
  }
  return tok;
}

async function saveStoredWebToken(tok: WebSessionToken): Promise<void> {
  await chrome.storage.session.set({ [WEB_TOKEN_SESSION_KEY]: tok });
}

async function clearStoredWebToken(): Promise<void> {
  await chrome.storage.session.remove(WEB_TOKEN_SESSION_KEY);
}

async function tryChromeNativeToken(interactive: boolean): Promise<string | null> {
  if (!chrome.identity?.getAuthToken) return null;
  const manifest = chrome.runtime.getManifest();
  const clientId = manifest.oauth2?.client_id ?? '';
  if (!clientId || clientId.startsWith('REPLACE_WITH_')) return null;

  try {
    const result = await chrome.identity.getAuthToken({ interactive });
    const token = typeof result === 'string' ? result : result?.token;
    return token || null;
  } catch {
    return null;
  }
}

async function launchWebOAuthFlow(interactive: boolean, loginHint?: string): Promise<string> {
  if (!chrome.identity?.launchWebAuthFlow) {
    throw new SyncAuthError('当前浏览器不支持扩展身份验证接口');
  }

  const redirectUri = chrome.identity.getRedirectURL('oauth2');
  const state = crypto.randomUUID();
  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', WEB_FALLBACK_CLIENT_ID);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'token');
  authUrl.searchParams.set('scope', DRIVE_SCOPE);
  authUrl.searchParams.set('include_granted_scopes', 'true');
  authUrl.searchParams.set('state', state);

  const hint = normalizeEmailHint(loginHint);
  if (hint) {
    // Crucial for multi-account Chrome profiles: tells Google which account to silently refresh!
    authUrl.searchParams.set('login_hint', hint);
  }

  if (interactive) {
    if (!hint) {
      authUrl.searchParams.set('prompt', 'select_account');
    }
  } else {
    authUrl.searchParams.set('prompt', 'none');
  }

  let responseUrl: string | undefined;
  try {
    responseUrl = await chrome.identity.launchWebAuthFlow({
      url: authUrl.toString(),
      interactive,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    throw new SyncAuthError(
      interactive ? `Google 登录未完成：${msg}` : 'Google Drive 访问令牌已过期，点击一键重连即可恢复',
    );
  }

  if (!responseUrl) {
    throw new SyncAuthError('Google 登录已取消');
  }

  const hash = new URL(responseUrl).hash.replace(/^#/, '');
  const params = new URLSearchParams(hash);
  if (params.get('state') !== state) {
    throw new SyncAuthError('OAuth state 校验失败');
  }
  const oauthError = params.get('error');
  if (oauthError) {
    throw new SyncAuthError(
      interactive ? `Google 授权失败：${oauthError}` : 'Google Drive 访问令牌已过期，点击一键重连即可恢复',
    );
  }

  const accessToken = params.get('access_token');
  const expiresIn = Number(params.get('expires_in') ?? '3600');
  if (!accessToken) {
    throw new SyncAuthError('未获取到 Google 访问令牌');
  }

  await saveStoredWebToken({
    accessToken,
    expiresAt: Date.now() + expiresIn * 1000,
  });

  return accessToken;
}

/**
 * Dual-channel token acquisition with silent multi-account renewal:
 * 1. Reuse cached in-memory session token if still valid.
 * 2. Try Chrome native `getAuthToken` (auto-refreshed by Chrome when browser sign-in is enabled).
 * 3. Fall back to `launchWebAuthFlow` with `login_hint` + `prompt=none` so silent renewal succeeds
 *    even when multiple Google accounts are signed into the browser.
 */
async function acquireToken(interactive: boolean, loginHint?: string): Promise<string> {
  if (!interactive) {
    const webTok = await getStoredWebToken();
    if (webTok) return webTok.accessToken;
  }

  const nativeTok = await tryChromeNativeToken(interactive);
  if (nativeTok) return nativeTok;

  // When interactive, try a quick silent renewal first if we already know the user's email
  if (interactive && normalizeEmailHint(loginHint)) {
    try {
      return await launchWebOAuthFlow(false, loginHint);
    } catch {
      // Fall through to interactive prompt
    }
  }

  return launchWebOAuthFlow(interactive, loginHint);
}

async function invalidateAllCachedTokens(staleToken: string): Promise<void> {
  await clearStoredWebToken();
  if (staleToken && chrome.identity?.removeCachedAuthToken) {
    try {
      await chrome.identity.removeCachedAuthToken({ token: staleToken });
    } catch {
      // ignore
    }
  }
}

export async function authorizeGoogleDriveNative(
  loginHint?: string,
): Promise<{ token: string; email?: string }> {
  const token = await acquireToken(true, loginHint);

  let email: string | undefined;
  try {
    const res = await fetch('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress,displayName)', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (res.ok) {
      const data = (await res.json()) as { user?: { emailAddress?: string; displayName?: string } };
      email = data.user?.emailAddress || data.user?.displayName;
    }
  } catch {
    // Non-critical display info
  }

  return { token, email };
}

export async function disconnectGoogleDriveNative(): Promise<void> {
  const tokensToRevoke: string[] = [];

  const webTok = await getStoredWebToken();
  if (webTok?.accessToken) {
    tokensToRevoke.push(webTok.accessToken);
  }
  await clearStoredWebToken();

  const nativeTok = await tryChromeNativeToken(false);
  if (nativeTok) {
    tokensToRevoke.push(nativeTok);
    try {
      await chrome.identity.removeCachedAuthToken({ token: nativeTok });
    } catch {
      // ignore
    }
  }

  for (const tok of tokensToRevoke) {
    try {
      await fetch(`https://accounts.google.com/o/oauth2/revoke?token=${encodeURIComponent(tok)}`, {
        method: 'POST',
      });
    } catch {
      // Best-effort remote revoke
    }
  }
}

interface DriveFileMeta {
  id: string;
  headRevisionId?: string;
  md5Checksum?: string;
}

export class GoogleDriveSyncProvider implements SyncProvider {
  readonly name = 'Google Drive';
  private readonly config: GDriveConfig;
  private readonly getAccessToken: () => Promise<string>;
  private readonly onUnauthorized?: (token: string) => Promise<string | null>;
  private readonly fetcher: typeof fetch;

  constructor(
    config: GDriveConfig,
    getAccessToken?: () => Promise<string>,
    fetcher: typeof fetch = fetch.bind(globalThis),
  ) {
    this.config = config;
    this.fetcher = fetcher;
    const hint = normalizeEmailHint(config.connectedEmail);
    this.getAccessToken = getAccessToken ?? (() => acquireToken(false, hint));
    this.onUnauthorized = getAccessToken
      ? undefined
      : async (staleToken: string) => {
          await invalidateAllCachedTokens(staleToken);
          try {
            return await acquireToken(false, hint);
          } catch {
            return null;
          }
        };
  }

  private get fileName(): string {
    return this.config.fileName.trim() || 'xnotes.enc.json';
  }

  private async authedFetch(url: string, init: RequestInit = {}): Promise<Response> {
    const token = await this.getAccessToken();
    const doFetch = (tok: string) =>
      this.fetcher(url, {
        ...init,
        headers: {
          ...(init.headers as Record<string, string> | undefined),
          Authorization: `Bearer ${tok}`,
        },
      });

    let res = await doFetch(token);
    if (res.status === 401 && this.onUnauthorized) {
      const refreshed = await this.onUnauthorized(token);
      if (refreshed) {
        res = await doFetch(refreshed);
      }
    }
    return res;
  }

  private async findRemoteFile(): Promise<DriveFileMeta | null> {
    const q = `name='${this.fileName.replace(/'/g, "\\'")}' and 'appDataFolder' in parents and trashed=false`;
    const url = new URL('https://www.googleapis.com/drive/v3/files');
    url.searchParams.set('spaces', 'appDataFolder');
    url.searchParams.set('q', q);
    url.searchParams.set('fields', 'files(id,headRevisionId,md5Checksum)');
    url.searchParams.set('pageSize', '1');

    const res = await this.authedFetch(url.toString());
    if (res.status === 401 || res.status === 403) {
      throw new SyncAuthError(`Google Drive 认证失效 (${res.status})，点击一键重连即可恢复`);
    }
    if (!res.ok) {
      throw new Error(`Google Drive 查询失败 (HTTP ${res.status})`);
    }
    const data = (await res.json()) as { files?: DriveFileMeta[] };
    return data.files?.[0] ?? null;
  }

  async testConnection(): Promise<void> {
    await this.findRemoteFile();
  }

  async pull(): Promise<RemoteBlob | null> {
    const meta = await this.findRemoteFile();
    if (!meta) return null;

    const res = await this.authedFetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(meta.id)}?alt=media`,
    );
    if (res.status === 401 || res.status === 403) {
      throw new SyncAuthError(`Google Drive 读取鉴权失败 (${res.status})，点击一键重连即可恢复`);
    }
    if (!res.ok) {
      throw new Error(`Google Drive 下载失败 (HTTP ${res.status})`);
    }

    const content = await res.text();
    const etag = meta.headRevisionId || meta.md5Checksum || undefined;
    return { content, etag };
  }

  async push(content: string, expectedEtag?: string): Promise<{ etag?: string }> {
    const existing = await this.findRemoteFile();

    if (existing) {
      const currentRev = existing.headRevisionId || existing.md5Checksum;
      if (expectedEtag && currentRev && currentRev !== expectedEtag) {
        throw new PreconditionFailedError('Google Drive 远端文件已被其他设备修改');
      }

      const res = await this.authedFetch(
        `https://www.googleapis.com/upload/drive/v3/files/${encodeURIComponent(existing.id)}?uploadType=media&fields=id,headRevisionId,md5Checksum`,
        {
          method: 'PATCH',
          headers: {
            'Content-Type': 'application/json; charset=utf-8',
          },
          body: content,
        },
      );

      if (res.status === 401 || res.status === 403) {
        throw new SyncAuthError(`Google Drive 更新鉴权失败 (${res.status})，点击一键重连即可恢复`);
      }
      if (!res.ok) {
        throw new Error(`Google Drive 更新失败 (HTTP ${res.status})`);
      }
      const updated = (await res.json()) as DriveFileMeta;
      return { etag: updated.headRevisionId || updated.md5Checksum };
    }

    const boundary = `xnotes_boundary_${crypto.randomUUID().replace(/-/g, '')}`;
    const metadata = JSON.stringify({
      name: this.fileName,
      parents: ['appDataFolder'],
    });
    const multipartBody =
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${metadata}\r\n` +
      `--${boundary}\r\n` +
      `Content-Type: application/json; charset=UTF-8\r\n\r\n` +
      `${content}\r\n` +
      `--${boundary}--`;

    const res = await this.authedFetch(
      'https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id,headRevisionId,md5Checksum',
      {
        method: 'POST',
        headers: {
          'Content-Type': `multipart/related; boundary=${boundary}`,
        },
        body: multipartBody,
      },
    );

    if (res.status === 401 || res.status === 403) {
      throw new SyncAuthError(`Google Drive 创建文件鉴权失败 (${res.status})，点击一键重连即可恢复`);
    }
    if (!res.ok) {
      throw new Error(`Google Drive 创建文件失败 (HTTP ${res.status})`);
    }
    const created = (await res.json()) as DriveFileMeta;
    return { etag: created.headRevisionId || created.md5Checksum };
  }
}
