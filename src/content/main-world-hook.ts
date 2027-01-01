/**
 * Runs in MAIN world at document_start.
 * Passively observes X's own GraphQL / REST responses to extract permanent `rest_id` <-> `screen_name`
 * mappings with zero extra API requests, and provides a React Fiber fallback lookup.
 */
(() => {
  const MSG_SOURCE = 'xnotes-main-world';
  const ISOLATED_SOURCE = 'xnotes-isolated-world';

  interface ObservedUser {
    userId: string;
    screenName: string;
    displayName: string;
    avatarUrl?: string;
  }

  const emittedCache = new Map<string, string>(); // screenNameLower -> `${userId}|${displayName}|${avatarUrl}`

  function extractAvatarUrl(
    obj: Record<string, unknown>,
    legacy?: Record<string, unknown>,
  ): string | undefined {
    const avatarObj = obj.avatar as Record<string, unknown> | undefined;
    const raw =
      (typeof avatarObj?.image_url === 'string' && avatarObj.image_url) ||
      (typeof legacy?.profile_image_url_https === 'string' && legacy.profile_image_url_https) ||
      (typeof obj.profile_image_url_https === 'string' && obj.profile_image_url_https) ||
      '';
    if (!raw || !raw.startsWith('https://')) return undefined;
    return raw;
  }

  function extractUsersFromJson(root: unknown): ObservedUser[] {
    const found = new Map<string, ObservedUser>();
    const stack: unknown[] = [root];
    let steps = 0;
    const MAX_STEPS = 40_000;

    while (stack.length > 0 && steps < MAX_STEPS) {
      steps++;
      const node = stack.pop();
      if (!node || typeof node !== 'object') continue;

      if (Array.isArray(node)) {
        for (let i = 0; i < node.length; i++) {
          const item = node[i];
          if (item && typeof item === 'object') stack.push(item);
        }
        continue;
      }

      const obj = node as Record<string, unknown>;

      // Match X GraphQL User shape: { rest_id: "123", legacy: { screen_name, name } } or { rest_id, core: { screen_name, name } }
      const rawId = obj.rest_id ?? obj.id_str;
      if (typeof rawId === 'string' && /^\d{1,25}$/.test(rawId)) {
        const legacy = obj.legacy as Record<string, unknown> | undefined;
        const core = obj.core as Record<string, unknown> | undefined;

        const screenName =
          (typeof obj.screen_name === 'string' && obj.screen_name) ||
          (typeof legacy?.screen_name === 'string' && legacy.screen_name) ||
          (typeof core?.screen_name === 'string' && core.screen_name) ||
          '';

        if (screenName) {
          const displayName =
            (typeof obj.name === 'string' && obj.name) ||
            (typeof legacy?.name === 'string' && legacy.name) ||
            (typeof core?.name === 'string' && core.name) ||
            '';
          const avatarUrl = extractAvatarUrl(obj, legacy);
          const prev = found.get(rawId);
          found.set(rawId, {
            userId: rawId,
            screenName,
            displayName: displayName || prev?.displayName || '',
            ...(avatarUrl || prev?.avatarUrl ? { avatarUrl: avatarUrl || prev?.avatarUrl } : {}),
          });
        }
      }

      const values = Object.values(obj);
      for (let i = 0; i < values.length; i++) {
        const v = values[i];
        if (v && typeof v === 'object') stack.push(v);
      }
    }

    return [...found.values()];
  }

  function emitUsers(users: ObservedUser[]): void {
    const fresh: ObservedUser[] = [];
    for (const u of users) {
      const key = u.screenName.toLowerCase();
      const sig = `${u.userId}|${u.displayName}|${u.avatarUrl ?? ''}`;
      if (emittedCache.get(key) !== sig) {
        emittedCache.set(key, sig);
        fresh.push(u);
      }
    }
    if (fresh.length > 0) {
      window.postMessage(
        {
          source: MSG_SOURCE,
          type: 'USERS_OBSERVED',
          users: fresh,
        },
        window.location.origin,
      );
    }
  }

  function isXApiUrl(url: string): boolean {
    return url.includes('/i/api/graphql/') || url.includes('/i/api/1.1/') || url.includes('/i/api/2/');
  }

  // 1. Hook window.fetch
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (...args: Parameters<typeof fetch>) {
      const promise = origFetch.apply(this, args);
      try {
        const input = args[0];
        const url =
          typeof input === 'string'
            ? input
            : input instanceof URL
              ? input.href
              : input instanceof Request
                ? input.url
                : '';

        if (url && isXApiUrl(url)) {
          promise
            .then((res) => {
              if (!res || !res.ok) return;
              const ct = res.headers.get('content-type') || '';
              if (!ct.includes('application/json')) return;
              return res
                .clone()
                .json()
                .then((json) => emitUsers(extractUsersFromJson(json)))
                .catch(() => {});
            })
            .catch(() => {});
        }
      } catch {
        // Never interfere with host page fetch
      }
      return promise;
    };
  }

  // 2. Hook XMLHttpRequest
  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  const xhrUrlMap = new WeakMap<XMLHttpRequest, string>();

  XMLHttpRequest.prototype.open = function (
    this: XMLHttpRequest,
    method: string,
    url: string | URL,
    ...rest: unknown[]
  ) {
    try {
      xhrUrlMap.set(this, typeof url === 'string' ? url : url.href);
    } catch {
      // ignore
    }
    return (origOpen as (this: XMLHttpRequest, ...a: unknown[]) => unknown).call(
      this,
      method,
      url,
      ...rest,
    );
  } as typeof XMLHttpRequest.prototype.open;

  XMLHttpRequest.prototype.send = function (...args: Parameters<XMLHttpRequest['send']>) {
    try {
      const url = xhrUrlMap.get(this) ?? '';
      if (url && isXApiUrl(url)) {
        this.addEventListener('load', () => {
          try {
            if (this.responseType && this.responseType !== 'text' && this.responseType !== 'json') return;
            const json =
              this.responseType === 'json'
                ? this.response
                : typeof this.responseText === 'string' && this.responseText.startsWith('{')
                  ? JSON.parse(this.responseText)
                  : null;
            if (json) emitUsers(extractUsersFromJson(json));
          } catch {
            // ignore
          }
        });
      }
    } catch {
      // ignore
    }
    return origSend.apply(this, args);
  };

  // 3. React Fiber fallback lookup requested by isolated content script
  function findUserFromFiber(el: Element | null, targetHandleLower?: string): ObservedUser | null {
    if (!el) return null;
    const fiberKey = Object.keys(el).find(
      (k) => k.startsWith('__reactFiber$') || k.startsWith('__reactProps$'),
    );
    if (!fiberKey) return null;

    let current = (el as unknown as Record<string, unknown>)[fiberKey] as Record<string, unknown> | null;
    let depth = 0;

    while (current && depth < 30) {
      depth++;
      const props = (current.memoizedProps ?? current) as Record<string, unknown> | undefined;
      if (props && typeof props === 'object') {
        const candidates = [
          props.user,
          (props.userResult as Record<string, unknown> | undefined)?.result,
          props.author,
          props.profileUser,
        ];
        for (const cand of candidates) {
          if (!cand || typeof cand !== 'object') continue;
          const users = extractUsersFromJson(cand);
          for (const u of users) {
            if (!targetHandleLower || u.screenName.toLowerCase() === targetHandleLower) {
              return u;
            }
          }
        }
      }
      current = (current.return as Record<string, unknown> | null) ?? null;
    }

    return null;
  }

  window.addEventListener('message', (event: MessageEvent) => {
    if (event.source !== window) return;
    const data = event.data as
      | { source?: string; type?: string; requestId?: string; attrValue?: string; handle?: string }
      | undefined;
    if (!data || data.source !== ISOLATED_SOURCE || data.type !== 'RESOLVE_FIBER') return;

    const targetEl = data.attrValue
      ? document.querySelector(`[data-xnotes-probe="${CSS.escape(data.attrValue)}"]`)
      : null;
    const user = findUserFromFiber(targetEl, data.handle?.toLowerCase());
    if (user) emitUsers([user]);

    window.postMessage(
      {
        source: MSG_SOURCE,
        type: 'FIBER_RESULT',
        requestId: data.requestId,
        user,
      },
      window.location.origin,
    );
  });
})();
