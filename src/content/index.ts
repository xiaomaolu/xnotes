import { setActiveLanguage, t, type LanguagePreference } from '../core/i18n';
import { sendRuntimeMessage, type ContentTabMessage } from '../core/messages';
import {
  getNoteColorStyle,
  isActiveNote,
  normalizeScreenName,
  type HandleCacheEntry,
  type NotesDatabase,
  type UserNote,
} from '../core/schema';
import {
  deleteNote,
  getHandleMap,
  getNotesDatabase,
  getSyncSettings,
  listAllTags,
  recordObservedUsers,
  STORAGE_KEYS,
  upsertNote,
} from '../core/storage';
import { detectXTheme, NotePopoverController, type PopoverTargetUser } from './popover';

const MAIN_SOURCE = 'xnotes-main-world';
const ISOLATED_SOURCE = 'xnotes-isolated-world';

const NON_PROFILE_ROUTES = new Set([
  'home',
  'explore',
  'notifications',
  'messages',
  'bookmarks',
  'lists',
  'communities',
  'settings',
  'search',
  'compose',
  'i',
  'intent',
  'login',
  'signup',
  'tos',
  'privacy',
]);

let notesDb: NotesDatabase = { schemaVersion: 1, notes: {} };
let handleMap: Record<string, HandleCacheEntry> = {};
let showFeedIndicator = true;

let scanScheduled = false;
let probeSeq = 0;
const pendingFiberResolvers = new Map<string, (user: PopoverTargetUser | null) => void>();

let pendingObservedUsers: Array<{
  userId: string;
  screenName: string;
  displayName?: string;
  avatarUrl?: string;
}> = [];
let flushObservedTimer: ReturnType<typeof setTimeout> | null = null;

function queueObservedUsers(
  users: Array<{ userId: string; screenName: string; displayName?: string; avatarUrl?: string }>,
): void {
  let addedNew = false;
  for (const u of users) {
    const cleanHandle = normalizeScreenName(u.screenName);
    if (!u.userId || !cleanHandle) continue;
    const key = cleanHandle.toLowerCase();
    const prev = handleMap[key];
    if (
      !prev ||
      prev.userId !== u.userId ||
      (u.displayName && prev.displayName !== u.displayName) ||
      (u.avatarUrl && prev.avatarUrl !== u.avatarUrl)
    ) {
      const nextAvatar = u.avatarUrl || prev?.avatarUrl;
      handleMap[key] = {
        userId: u.userId,
        screenName: cleanHandle,
        displayName: u.displayName || prev?.displayName || '',
        ...(nextAvatar ? { avatarUrl: nextAvatar } : {}),
        seenAt: Date.now(),
      };
      addedNew = true;
    }
    pendingObservedUsers.push({
      userId: u.userId,
      screenName: cleanHandle,
      displayName: u.displayName,
      avatarUrl: u.avatarUrl,
    });
  }

  if (addedNew) scheduleScan();

  if (!flushObservedTimer) {
    flushObservedTimer = setTimeout(async () => {
      flushObservedTimer = null;
      const batch = pendingObservedUsers;
      pendingObservedUsers = [];
      if (batch.length > 0) {
        const dbUpdated = await recordObservedUsers(batch);
        if (dbUpdated) {
          void sendRuntimeMessage({ type: 'SCHEDULE_SYNC' });
        }
      }
    }, 600);
  }
}

function resolveUserViaFiber(el: Element, handle?: string): Promise<PopoverTargetUser | null> {
  return new Promise((resolve) => {
    const requestId = `req_${++probeSeq}`;
    const probeVal = `probe_${probeSeq}`;
    el.setAttribute('data-xnotes-probe', probeVal);

    const timer = setTimeout(() => {
      pendingFiberResolvers.delete(requestId);
      el.removeAttribute('data-xnotes-probe');
      resolve(null);
    }, 300);

    pendingFiberResolvers.set(requestId, (user) => {
      clearTimeout(timer);
      el.removeAttribute('data-xnotes-probe');
      resolve(user);
    });

    window.postMessage(
      {
        source: ISOLATED_SOURCE,
        type: 'RESOLVE_FIBER',
        requestId,
        attrValue: probeVal,
        handle,
      },
      window.location.origin,
    );
  });
}

function getProfileHandleFromUrl(): string | null {
  const parts = window.location.pathname.split('/').filter(Boolean);
  if (parts.length === 0) return null;
  const first = parts[0];
  if (NON_PROFILE_ROUTES.has(first.toLowerCase())) return null;
  if (parts.length >= 2 && parts[1] === 'status') return null;
  if (!/^[A-Za-z0-9_]{1,20}$/.test(first)) return null;
  return first;
}

function extractHandleFromElement(el: Element): string | null {
  const text = el.textContent ?? '';
  const match = text.match(/@([A-Za-z0-9_]{1,20})/);
  if (match) return match[1];
  const link = el.querySelector<HTMLAnchorElement>('a[href^="/"]');
  if (link) {
    const seg = link.getAttribute('href')?.split('/').filter(Boolean)[0];
    if (seg && !NON_PROFILE_ROUTES.has(seg.toLowerCase()) && /^[A-Za-z0-9_]{1,20}$/.test(seg)) {
      return seg;
    }
  }
  return null;
}

/**
 * Extract display name cleanly from X DOM as a real-time supplement to GraphQL cache.
 */
function extractDisplayNameFromContainer(el: Element | null, handle: string): string {
  if (!el) return '';
  const handleLower = handle.toLowerCase();
  const spans = el.querySelectorAll('span');
  for (const span of spans) {
    if (span.children.length > 0) continue;
    const t = span.textContent?.trim() ?? '';
    if (!t || t.startsWith('@') || t.toLowerCase() === handleLower || t === '·') continue;
    if (t.length >= 1 && t.length <= 50) return t;
  }
  return '';
}

function extractProfileBio(): string {
  const bioEl = document.querySelector<HTMLElement>('[data-testid="UserDescription"]');
  return bioEl?.textContent?.trim() ?? '';
}

function extractAvatarFromContainer(el: Element | null): string | undefined {
  if (!el) return undefined;
  const img = el.querySelector<HTMLImageElement>(
    'img[src^="https://pbs.twimg.com/profile_images/"], img[src^="https://abs.twimg.com/sticky/default_profile_images/"]',
  );
  return img?.src || undefined;
}

function extractProfileAvatarUrl(handle: string): string | undefined {
  const clean = normalizeScreenName(handle);
  if (clean) {
    const specific = document.querySelector<HTMLElement>(
      `[data-testid="UserAvatar-Container-${CSS.escape(clean)}"]`,
    );
    const fromSpecific = extractAvatarFromContainer(specific);
    if (fromSpecific) return fromSpecific;
  }
  const primaryCol = document.querySelector<HTMLElement>('[data-testid="primaryColumn"]');
  const avatarContainer = primaryCol?.querySelector<HTMLElement>('[data-testid^="UserAvatar-Container-"]');
  return extractAvatarFromContainer(avatarContainer ?? null);
}

function lookupCachedUserByHandle(handle: string): PopoverTargetUser | null {
  const clean = normalizeScreenName(handle);
  if (!clean) return null;
  const cached = handleMap[clean.toLowerCase()];
  if (cached) {
    return {
      userId: cached.userId,
      screenName: cached.screenName,
      displayName: cached.displayName,
      avatarUrl: cached.avatarUrl || notesDb.notes[cached.userId]?.avatarUrl,
    };
  }
  for (const note of Object.values(notesDb.notes)) {
    if (note.lastScreenName.toLowerCase() === clean.toLowerCase()) {
      return {
        userId: note.userId,
        screenName: note.lastScreenName,
        displayName: note.lastDisplayName,
        avatarUrl: note.avatarUrl,
      };
    }
  }
  return null;
}

const popover = new NotePopoverController({
  getNote: (userId) => notesDb.notes[userId] ?? null,
  getFrequentTags: () => listAllTags(notesDb).map((t) => t.tag),
  onSave: async (user, noteText, tags, color) => {
    const saved = await upsertNote({
      userId: user.userId,
      note: noteText,
      tags,
      color,
      avatarUrl: user.avatarUrl,
      screenName: user.screenName,
      displayName: user.displayName,
    });
    notesDb.notes[user.userId] = saved;
    scheduleScan();
    void sendRuntimeMessage({ type: 'SCHEDULE_SYNC' });
    return saved;
  },
  onDelete: async (userId) => {
    const deleted = await deleteNote(userId);
    if (deleted) {
      notesDb.notes[userId] = deleted;
    }
    scheduleScan();
    void sendRuntimeMessage({ type: 'SCHEDULE_SYNC' });
  },
});

/**
 * Style 13 (Braun / Industrial Hardware Tag) with refined dashed border + orange LED dot.
 */
const PROFILE_ACTION_ICON_CSS = `
  :host {
    display: inline-flex;
    align-items: center;
    margin-right: 8px;
    margin-bottom: 12px;
    vertical-align: middle;
    font-family: "Allo", "Google Sans", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", -apple-system, BlinkMacSystemFont, sans-serif;
    font-variant-numeric: tabular-nums;
  }
  .btn {
    all: unset;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 7px;
    min-width: 32px;
    height: 30px;
    padding: 0 10px 0 9px;
    border-radius: 6px;
    cursor: pointer;
    position: relative;
    border: 1px dashed var(--xn-border);
    background: var(--xn-bg);
    color: var(--xn-fg);
    box-shadow: var(--xn-shadow);
    transition: border-color 0.15s ease, background-color 0.15s ease, color 0.15s ease, transform 0.14s ease;
  }
  .btn.compact {
    padding: 0;
    width: 32px;
    height: 32px;
    border-radius: 8px;
  }
  .btn[data-theme="lightsout"] {
    --xn-bg: transparent;
    --xn-border: rgba(255, 255, 255, 0.22);
    --xn-fg: #9ca3af;
    --xn-shadow: none;
    --xn-active-bg: #161719;
    --xn-active-border: rgba(255, 255, 255, 0.26);
    --xn-active-fg: #e6e7e9;
    --xn-active-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06);
    --xn-hover-border: rgba(255, 255, 255, 0.55);
  }
  .btn[data-theme="dim"] {
    --xn-bg: transparent;
    --xn-border: rgba(255, 255, 255, 0.24);
    --xn-fg: #a1b0c0;
    --xn-shadow: none;
    --xn-active-bg: #1c2836;
    --xn-active-border: rgba(255, 255, 255, 0.28);
    --xn-active-fg: #f1f5f9;
    --xn-active-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.06);
    --xn-hover-border: rgba(255, 255, 255, 0.58);
  }
  .btn[data-theme="light"] {
    --xn-bg: transparent;
    --xn-border: rgba(28, 28, 26, 0.25);
    --xn-fg: #52525b;
    --xn-shadow: none;
    --xn-active-bg: #f4f4f2;
    --xn-active-border: rgba(28, 28, 26, 0.32);
    --xn-active-fg: #1c1c1a;
    --xn-active-shadow: inset 0 1px 0 #ffffff, 0 1px 2px rgba(0, 0, 0, 0.04);
    --xn-hover-border: #1c1c1a;
  }
  .btn.has-note {
    background: var(--xn-active-bg);
    border-color: var(--xn-active-border);
    color: var(--xn-active-fg);
    box-shadow: var(--xn-active-shadow);
  }
  .btn:hover {
    border-color: var(--xn-hover-border);
    color: var(--xn-active-fg);
  }
  .led {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: var(--xn-led-color, #ff5500);
    box-shadow: 0 0 6px var(--xn-led-glow, rgba(255, 85, 0, 0.55));
    flex-shrink: 0;
  }
  .pill-text {
    font-size: 11.5px;
    font-weight: 600;
    max-width: 112px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    letter-spacing: -0.01em;
  }
`;

const INLINE_MINI_ICON_CSS = `
  :host {
    display: inline-flex;
    align-items: center;
    vertical-align: middle;
    margin-left: 5px;
  }
  .btn {
    all: unset;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: var(--xn-size, 20px);
    height: var(--xn-size, 20px);
    border-radius: 5px;
    border: 1px dashed var(--xn-border, rgba(255,255,255,0.22));
    background: var(--xn-bg, transparent);
    cursor: pointer;
    position: relative;
    color: var(--xn-idle, #8b949e);
    transition: border-color 0.14s ease, background-color 0.14s ease, color 0.14s ease;
  }
  .btn:hover {
    border-color: var(--xn-hover-border, rgba(255,255,255,0.5));
    color: var(--xn-fg, #e7e9ea);
  }
  .btn.has-note {
    background: var(--xn-active-bg, #161719);
    border-color: var(--xn-active-border, rgba(255,255,255,0.28));
  }
  .led-mini {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: var(--xn-led-color, #ff5500);
    box-shadow: 0 0 5px var(--xn-led-glow, rgba(255, 85, 0, 0.55));
  }
`;

const FEED_BADGE_CSS = `
  :host {
    display: inline-flex;
    align-items: center;
    vertical-align: middle;
    margin-left: 6px;
    max-width: 152px;
    min-width: 0;
    flex-shrink: 1;
    font-family: "Allo", "Google Sans", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", -apple-system, BlinkMacSystemFont, sans-serif;
    font-variant-numeric: tabular-nums;
  }
  .btn {
    all: unset;
    box-sizing: border-box;
    display: inline-flex;
    align-items: center;
    gap: 5px;
    height: 20px;
    max-width: 100%;
    padding: 0 7px 0 6px;
    border-radius: 5px;
    border: 1px dashed var(--xn-border);
    background: var(--xn-bg);
    color: var(--xn-fg);
    cursor: pointer;
    transition: border-color 0.14s ease, background-color 0.14s ease;
  }
  .btn[data-theme="lightsout"] {
    --xn-bg: #161719;
    --xn-border: rgba(255, 255, 255, 0.24);
    --xn-hover-border: rgba(255, 255, 255, 0.52);
    --xn-fg: #e6e7e9;
  }
  .btn[data-theme="dim"] {
    --xn-bg: #1c2836;
    --xn-border: rgba(255, 255, 255, 0.26);
    --xn-hover-border: rgba(255, 255, 255, 0.55);
    --xn-fg: #f1f5f9;
  }
  .btn[data-theme="light"] {
    --xn-bg: #f4f4f2;
    --xn-border: rgba(28, 28, 26, 0.30);
    --xn-hover-border: #1c1c1a;
    --xn-fg: #1c1c1a;
  }
  .btn:hover {
    border-color: var(--xn-hover-border);
  }
  .led {
    width: 5px;
    height: 5px;
    border-radius: 999px;
    background: var(--xn-led-color, #ff5500);
    box-shadow: 0 0 5px var(--xn-led-glow, rgba(255, 85, 0, 0.55));
    flex-shrink: 0;
  }
  .label {
    font-size: 11px;
    font-weight: 600;
    line-height: 1;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    letter-spacing: -0.01em;
  }
`;

function getCompactBadgeLabel(note: UserNote): string {
  const firstLine = note.note
    .split(/\r?\n/)
    .map((s) => s.trim())
    .find(Boolean);
  if (firstLine) return firstLine;
  if (note.tags.length > 0) return `#${note.tags[0]}`;
  return '';
}

function createFeedBadge(user: PopoverTargetUser): HTMLSpanElement {
  const host = document.createElement('span');
  host.setAttribute('data-xnotes-feed-icon', user.userId);
  const shadow = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = FEED_BADGE_CSS;
  shadow.appendChild(style);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn';
  btn.setAttribute('aria-label', t('app.privateNote'));
  shadow.appendChild(btn);

  let currentUser = user;

  const updateAppearance = (nextUser?: PopoverTargetUser) => {
    if (nextUser) currentUser = nextUser;
    const note = notesDb.notes[currentUser.userId];
    if (!isActiveNote(note)) return;
    btn.setAttribute('data-theme', detectXTheme());
    btn.setAttribute('aria-label', t('app.privateNote'));
    const ledStyle = getNoteColorStyle(note.color);
    btn.style.setProperty('--xn-led-color', ledStyle.hex);
    btn.style.setProperty('--xn-led-glow', ledStyle.glow);
    const text = getCompactBadgeLabel(note);
    btn.innerHTML = `<span class="led"></span><span class="label"></span>`;
    const labelEl = btn.querySelector('.label');
    if (labelEl) labelEl.textContent = text;
  };

  updateAppearance();
  (host as unknown as { __updateAppearance?: (u?: PopoverTargetUser) => void }).__updateAppearance =
    updateAppearance;

  btn.addEventListener('mouseenter', () => popover.showPreview(host, currentUser));
  btn.addEventListener('mouseleave', () => popover.scheduleHide());
  btn.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    popover.openEditor(host, currentUser);
  });

  return host;
}

const PLUS_NOTE_SVG = `<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14"/><path d="M5 12h14"/></svg>`;

function createProfileActionButton(user: PopoverTargetUser, inActionBar: boolean): HTMLSpanElement {
  const host = document.createElement('span');
  host.setAttribute('data-xnotes-profile-icon', user.userId);
  if (!inActionBar) {
    host.style.marginRight = '0';
    host.style.marginBottom = '0';
    host.style.marginLeft = '8px';
  }
  const shadow = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = PROFILE_ACTION_ICON_CSS;
  shadow.appendChild(style);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn';
  btn.setAttribute('aria-label', t('app.privateNote'));
  shadow.appendChild(btn);

  let currentUser = user;

  const updateAppearance = (nextUser?: PopoverTargetUser) => {
    if (nextUser) currentUser = nextUser;
    const note = notesDb.notes[currentUser.userId];
    const hasNote = isActiveNote(note);
    const theme = detectXTheme();
    btn.setAttribute('data-theme', theme);
    btn.setAttribute('aria-label', t('app.privateNote'));
    btn.classList.toggle('has-note', hasNote);

    if (hasNote) {
      const ledStyle = getNoteColorStyle(note.color);
      btn.style.setProperty('--xn-led-color', ledStyle.hex);
      btn.style.setProperty('--xn-led-glow', ledStyle.glow);
      const chipLabel = getCompactBadgeLabel(note).slice(0, 14);
      btn.classList.toggle('compact', !chipLabel);
      btn.innerHTML = chipLabel
        ? `<span class="led"></span><span class="pill-text"></span>`
        : `<span class="led"></span>`;
      const textEl = btn.querySelector('.pill-text');
      if (textEl) textEl.textContent = chipLabel;
    } else {
      btn.classList.add('compact');
      btn.innerHTML = PLUS_NOTE_SVG;
    }
  };

  updateAppearance();
  (host as unknown as {
    __updateAppearance?: (u?: PopoverTargetUser) => void;
    __getUser?: () => PopoverTargetUser;
  }).__updateAppearance = updateAppearance;
  (host as unknown as { __getUser?: () => PopoverTargetUser }).__getUser = () => currentUser;

  btn.addEventListener('mouseenter', () => popover.showPreview(host, currentUser));
  btn.addEventListener('mouseleave', () => popover.scheduleHide());
  btn.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    popover.openEditor(host, currentUser);
  });

  return host;
}

function createInlineMiniIcon(user: PopoverTargetUser, size: number, markerAttr: string): HTMLSpanElement {
  const host = document.createElement('span');
  host.setAttribute(markerAttr, user.userId);
  const shadow = host.attachShadow({ mode: 'open' });

  const style = document.createElement('style');
  style.textContent = INLINE_MINI_ICON_CSS;
  shadow.appendChild(style);

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'btn';
  btn.style.setProperty('--xn-size', `${size}px`);
  btn.setAttribute('aria-label', t('app.privateNote'));
  shadow.appendChild(btn);

  let currentUser = user;

  const updateAppearance = (nextUser?: PopoverTargetUser) => {
    if (nextUser) currentUser = nextUser;
    const note = notesDb.notes[currentUser.userId];
    const hasNote = isActiveNote(note);
    const theme = detectXTheme();
    btn.classList.toggle('has-note', hasNote);
    btn.setAttribute('aria-label', t('app.privateNote'));
    if (hasNote) {
      const ledStyle = getNoteColorStyle(note.color);
      btn.style.setProperty('--xn-led-color', ledStyle.hex);
      btn.style.setProperty('--xn-led-glow', ledStyle.glow);
    }
    if (theme === 'light') {
      btn.style.setProperty('--xn-idle', '#52525b');
      btn.style.setProperty('--xn-fg', '#18181b');
      btn.style.setProperty('--xn-border', 'rgba(24, 24, 27, 0.22)');
      btn.style.setProperty('--xn-hover-border', '#18181b');
      btn.style.setProperty('--xn-active-bg', '#f4f4f2');
      btn.style.setProperty('--xn-active-border', 'rgba(24, 24, 27, 0.30)');
    } else {
      btn.style.setProperty('--xn-idle', '#8b949e');
      btn.style.setProperty('--xn-fg', '#e7e9ea');
      btn.style.setProperty('--xn-border', 'rgba(255, 255, 255, 0.20)');
      btn.style.setProperty('--xn-hover-border', 'rgba(255, 255, 255, 0.55)');
      btn.style.setProperty('--xn-active-bg', '#161719');
      btn.style.setProperty('--xn-active-border', 'rgba(255, 255, 255, 0.28)');
    }
    btn.innerHTML = hasNote ? `<span class="led-mini"></span>` : PLUS_NOTE_SVG;
  };

  updateAppearance();
  (host as unknown as { __updateAppearance?: (u?: PopoverTargetUser) => void }).__updateAppearance =
    updateAppearance;

  btn.addEventListener('mouseenter', () => popover.showPreview(host, currentUser));
  btn.addEventListener('mouseleave', () => popover.scheduleHide());
  btn.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    popover.openEditor(host, currentUser);
  });

  return host;
}

const HOVERCARD_STRIP_CSS = `
  :host {
    display: block;
    margin-top: 10px;
    font-family: "Allo", "Google Sans", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", -apple-system, BlinkMacSystemFont, sans-serif;
    -webkit-font-smoothing: antialiased;
  }
  .strip {
    border-radius: 8px;
    padding: 8px 10px;
    border: 1px dashed var(--xn-border);
    background: var(--xn-bg);
    color: var(--xn-text);
    font-size: 12.5px;
    line-height: 1.45;
    cursor: pointer;
    transition: border-color 0.14s ease;
  }
  .strip[data-theme="lightsout"] {
    --xn-bg: #161719;
    --xn-border: rgba(255, 255, 255, 0.22);
    --xn-border-hover: rgba(255, 255, 255, 0.48);
    --xn-text: #eef1f6;
    --xn-muted: #8b949e;
    --xn-tag-bg: rgba(255, 255, 255, 0.08);
    --xn-tag-fg: #d4d7dc;
  }
  .strip[data-theme="dim"] {
    --xn-bg: #1c2836;
    --xn-border: rgba(255, 255, 255, 0.24);
    --xn-border-hover: rgba(255, 255, 255, 0.50);
    --xn-text: #f7f9f9;
    --xn-muted: #93a3b5;
    --xn-tag-bg: rgba(255, 255, 255, 0.09);
    --xn-tag-fg: #dce3ea;
  }
  .strip[data-theme="light"] {
    --xn-bg: #f4f4f2;
    --xn-border: rgba(28, 28, 26, 0.26);
    --xn-border-hover: #1c1c1a;
    --xn-text: #1c1c1a;
    --xn-muted: #6b7280;
    --xn-tag-bg: rgba(24, 24, 27, 0.06);
    --xn-tag-fg: #27272a;
  }
  .strip:hover {
    border-color: var(--xn-border-hover);
  }
  .row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
  }
  .label {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    font-family: "Allo", "Google Sans", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif;
    font-variant-numeric: tabular-nums;
    font-weight: 600;
    font-size: 11px;
    color: var(--xn-muted);
  }
  .led {
    width: 6px;
    height: 6px;
    border-radius: 999px;
    background: var(--xn-led-color, #ff5500);
    box-shadow: 0 0 5px var(--xn-led-glow, rgba(255, 85, 0, 0.5));
  }
  .edit-hint {
    font-size: 11px;
    color: var(--xn-muted);
  }
  .preview {
    margin: 4px 0 0 0;
    display: -webkit-box;
    -webkit-line-clamp: 2;
    -webkit-box-orient: vertical;
    overflow: hidden;
    word-break: break-word;
  }
  .tags {
    display: flex;
    flex-wrap: wrap;
    gap: 4px;
    margin-top: 6px;
  }
  .tag {
    font-family: "Allo", "Google Sans", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif;
    font-variant-numeric: tabular-nums;
    font-size: 10.5px;
    padding: 1px 6px;
    border-radius: 4px;
    background: var(--xn-tag-bg);
    color: var(--xn-tag-fg);
  }
`;

function renderHoverCardStrip(host: HTMLDivElement, user: PopoverTargetUser): void {
  const shadow = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
  const note: UserNote | null = notesDb.notes[user.userId] ?? null;
  const active = isActiveNote(note);

  if (!active) {
    shadow.innerHTML = '';
    host.style.display = 'none';
    return;
  }

  host.style.display = 'block';
  const theme = detectXTheme();
  shadow.innerHTML = `<style>${HOVERCARD_STRIP_CSS}</style>`;

  const strip = document.createElement('div');
  strip.className = 'strip';
  strip.setAttribute('data-theme', theme);
  const ledStyle = getNoteColorStyle(note.color);
  strip.style.setProperty('--xn-led-color', ledStyle.hex);
  strip.style.setProperty('--xn-led-glow', ledStyle.glow);
  strip.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    popover.openEditor(host, user);
  });

  const row = document.createElement('div');
  row.className = 'row';
  const labelSpan = document.createElement('span');
  labelSpan.className = 'label';
  labelSpan.innerHTML = `<span class="led"></span>${t('hovercard.label')}`;
  const editSpan = document.createElement('span');
  editSpan.className = 'edit-hint';
  editSpan.textContent = t('common.edit');
  row.appendChild(labelSpan);
  row.appendChild(editSpan);
  strip.appendChild(row);

  if (note.note.trim()) {
    const p = document.createElement('p');
    p.className = 'preview';
    p.textContent = note.note;
    strip.appendChild(p);
  }

  if (note.tags.length > 0) {
    const tagsDiv = document.createElement('div');
    tagsDiv.className = 'tags';
    for (const t of note.tags) {
      const span = document.createElement('span');
      span.className = 'tag';
      span.textContent = `#${t}`;
      tagsDiv.appendChild(span);
    }
    strip.appendChild(tagsDiv);
  }

  shadow.appendChild(strip);
}

function findProfileActionBar(): HTMLElement | null {
  const moreBtn = document.querySelector<HTMLElement>('[data-testid="userActions"]');
  if (moreBtn?.parentElement) {
    return moreBtn.parentElement;
  }
  const followBtn = document.querySelector<HTMLElement>(
    '[data-testid="placementTracking"] [role="button"]',
  );
  if (followBtn) {
    const row = followBtn.closest('[data-testid="placementTracking"]')?.parentElement;
    if (row) return row;
  }
  return null;
}

async function mountProfileIcon(): Promise<void> {
  const handle = getProfileHandleFromUrl();
  if (!handle) return;

  const userNameBlock = document.querySelector<HTMLElement>('[data-testid="UserName"]');
  if (!userNameBlock) return;

  let user = lookupCachedUserByHandle(handle);
  if (!user) {
    user = await resolveUserViaFiber(userNameBlock, handle);
    if (!user) return;
  }

  // Enrich with live DOM displayName, avatar & bio for smart quick-fill suggestions
  const domName = extractDisplayNameFromContainer(userNameBlock, handle);
  const domAvatar = extractProfileAvatarUrl(handle);
  const enrichedUser: PopoverTargetUser = {
    userId: user.userId,
    screenName: user.screenName || handle,
    displayName: domName || user.displayName,
    avatarUrl: domAvatar || user.avatarUrl,
    bio: extractProfileBio(),
  };

  if (domAvatar && notesDb.notes[enrichedUser.userId]?.avatarUrl !== domAvatar) {
    queueObservedUsers([
      {
        userId: enrichedUser.userId,
        screenName: enrichedUser.screenName,
        displayName: enrichedUser.displayName,
        avatarUrl: domAvatar,
      },
    ]);
  }

  const actionBar = findProfileActionBar();
  const mountTarget =
    actionBar ?? (userNameBlock.querySelector('div > div') as HTMLElement | null) ?? userNameBlock;
  const inActionBar = Boolean(actionBar);

  const allExisting = document.querySelectorAll<HTMLSpanElement>('[data-xnotes-profile-icon]');
  let reused = false;
  allExisting.forEach((el) => {
    if (
      el.parentElement === mountTarget &&
      el.getAttribute('data-xnotes-profile-icon') === enrichedUser.userId
    ) {
      (el as unknown as { __updateAppearance?: (u?: PopoverTargetUser) => void }).__updateAppearance?.(
        enrichedUser,
      );
      reused = true;
    } else {
      el.remove();
    }
  });
  if (reused) return;

  const btn = createProfileActionButton(enrichedUser, inActionBar);
  if (inActionBar && mountTarget.firstChild) {
    mountTarget.insertBefore(btn, mountTarget.firstChild);
  } else {
    mountTarget.appendChild(btn);
  }
}

async function mountHoverCard(): Promise<void> {
  const hoverCard = document.querySelector<HTMLElement>('[data-testid="HoverCard"]');
  if (!hoverCard) return;

  const handle = extractHandleFromElement(hoverCard);
  if (!handle) return;

  let user = lookupCachedUserByHandle(handle);
  if (!user) {
    user = await resolveUserViaFiber(hoverCard, handle);
    if (!user) return;
  }

  const domName = extractDisplayNameFromContainer(hoverCard, handle);
  const domAvatar = extractAvatarFromContainer(hoverCard);
  const enrichedUser: PopoverTargetUser = {
    userId: user.userId,
    screenName: user.screenName || handle,
    displayName: domName || user.displayName,
    avatarUrl: domAvatar || user.avatarUrl,
  };

  if (domAvatar && notesDb.notes[enrichedUser.userId]?.avatarUrl !== domAvatar) {
    queueObservedUsers([
      {
        userId: enrichedUser.userId,
        screenName: enrichedUser.screenName,
        displayName: enrichedUser.displayName,
        avatarUrl: domAvatar,
      },
    ]);
  }

  const followWrapper = hoverCard.querySelector<HTMLElement>('[data-testid="placementTracking"]');
  const topActionRow = followWrapper?.parentElement;
  if (topActionRow) {
    const existingIcon = topActionRow.querySelector<HTMLSpanElement>('[data-xnotes-hover-icon]');
    if (existingIcon && existingIcon.getAttribute('data-xnotes-hover-icon') === enrichedUser.userId) {
      (
        existingIcon as unknown as { __updateAppearance?: (u?: PopoverTargetUser) => void }
      ).__updateAppearance?.(enrichedUser);
    } else {
      existingIcon?.remove();
      const mini = createInlineMiniIcon(enrichedUser, 28, 'data-xnotes-hover-icon');
      mini.style.marginLeft = '0';
      mini.style.marginRight = '6px';
      topActionRow.insertBefore(mini, followWrapper);
    }
  }

  let strip = hoverCard.querySelector<HTMLDivElement>('[data-xnotes-hovercard-strip]');
  if (!strip) {
    strip = document.createElement('div');
    strip.setAttribute('data-xnotes-hovercard-strip', enrichedUser.userId);
    const inner = hoverCard.firstElementChild ?? hoverCard;
    inner.appendChild(strip);
  } else {
    strip.setAttribute('data-xnotes-hovercard-strip', enrichedUser.userId);
  }

  renderHoverCardStrip(strip, enrichedUser);
}

function mountFeedIndicators(): void {
  const existingIcons = document.querySelectorAll<HTMLSpanElement>('[data-xnotes-feed-icon]');
  if (!showFeedIndicator) {
    existingIcons.forEach((el) => el.remove());
    return;
  }

  const userNameNodes = document.querySelectorAll<HTMLElement>('[data-testid="User-Name"]');
  userNameNodes.forEach((node) => {
    const handle = extractHandleFromElement(node);
    if (!handle) return;
    const user = lookupCachedUserByHandle(handle);
    if (!user) return;

    const note = notesDb.notes[user.userId];
    const hasNote = isActiveNote(note);
    const existing = node.querySelector<HTMLSpanElement>('[data-xnotes-feed-icon]');

    if (!hasNote) {
      if (existing) existing.remove();
      return;
    }

    const domName = extractDisplayNameFromContainer(node, handle);
    const article = node.closest('article');
    const domAvatar = article
      ? extractAvatarFromContainer(article.querySelector('[data-testid="Tweet-User-Avatar"]') ?? article)
      : undefined;
    const enrichedUser: PopoverTargetUser = {
      userId: user.userId,
      screenName: user.screenName || handle,
      displayName: domName || user.displayName,
      avatarUrl: domAvatar || user.avatarUrl,
    };

    if (domAvatar && note.avatarUrl !== domAvatar) {
      queueObservedUsers([
        {
          userId: enrichedUser.userId,
          screenName: enrichedUser.screenName,
          displayName: enrichedUser.displayName,
          avatarUrl: domAvatar,
        },
      ]);
    }

    if (existing) {
      if (existing.getAttribute('data-xnotes-feed-icon') === enrichedUser.userId) {
        (
          existing as unknown as { __updateAppearance?: (u?: PopoverTargetUser) => void }
        ).__updateAppearance?.(enrichedUser);
        return;
      }
      existing.remove();
    }

    const icon = createFeedBadge(enrichedUser);
    node.appendChild(icon);
  });
}

function scheduleScan(): void {
  if (scanScheduled) return;
  scanScheduled = true;
  setTimeout(() => {
    scanScheduled = false;
    void mountProfileIcon();
    void mountHoverCard();
    mountFeedIndicators();
  }, 110);
}

window.addEventListener('message', (event: MessageEvent) => {
  if (event.source !== window) return;
  const data = event.data as
    | {
        source?: string;
        type?: string;
        users?: Array<{ userId: string; screenName: string; displayName: string; avatarUrl?: string }>;
        requestId?: string;
        user?: PopoverTargetUser | null;
      }
    | undefined;
  if (!data || data.source !== MAIN_SOURCE) return;

  if (data.type === 'USERS_OBSERVED' && Array.isArray(data.users)) {
    queueObservedUsers(data.users);
  } else if (data.type === 'FIBER_RESULT' && data.requestId) {
    const resolver = pendingFiberResolvers.get(data.requestId);
    if (resolver) {
      pendingFiberResolvers.delete(data.requestId);
      resolver(data.user ?? null);
    }
  }
});

chrome.storage.onChanged.addListener((changes, areaName) => {
  if (areaName !== 'local') return;
  if (changes[STORAGE_KEYS.NOTES_DB]?.newValue) {
    notesDb = changes[STORAGE_KEYS.NOTES_DB].newValue as NotesDatabase;
    scheduleScan();
  }
  if (changes[STORAGE_KEYS.HANDLE_MAP]?.newValue) {
    handleMap = changes[STORAGE_KEYS.HANDLE_MAP].newValue as Record<string, HandleCacheEntry>;
    scheduleScan();
  }
  if (changes[STORAGE_KEYS.SYNC_SETTINGS]?.newValue) {
    const nextSettings = changes[STORAGE_KEYS.SYNC_SETTINGS].newValue as {
      showFeedIndicator?: boolean;
      language?: LanguagePreference;
    };
    showFeedIndicator = nextSettings.showFeedIndicator ?? true;
    setActiveLanguage(nextSettings.language);
    scheduleScan();
  }
});

async function openActiveProfileEditorViaShortcut(): Promise<void> {
  await mountProfileIcon();
  const profileBtn = document.querySelector<HTMLSpanElement>('[data-xnotes-profile-icon]');
  if (!profileBtn) return;
  const user = (profileBtn as unknown as { __getUser?: () => PopoverTargetUser }).__getUser?.();
  if (!user) return;
  if (popover.isEditingUser(user.userId)) {
    popover.close();
    return;
  }
  popover.openEditor(profileBtn, user);
}

chrome.runtime.onMessage.addListener((message: ContentTabMessage) => {
  if (message?.type === 'OPEN_PROFILE_NOTE_EDITOR') {
    void openActiveProfileEditorViaShortcut();
  }
});

function ensureAlloFontInjected(): void {
  if (document.getElementById('xnotes-allo-font')) return;
  try {
    const fontUrl = chrome.runtime.getURL('fonts/AlloVariableFriendly.woff2');
    const style = document.createElement('style');
    style.id = 'xnotes-allo-font';
    style.textContent = `
      @font-face {
        font-family: "Allo";
        src: url("${fontUrl}") format("woff2");
        font-weight: 100 900;
        font-style: normal;
        font-display: swap;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  } catch {
    // ignore if extension context invalidated
  }
}

async function bootstrap(): Promise<void> {
  ensureAlloFontInjected();
  const [db, map, settings] = await Promise.all([
    getNotesDatabase(),
    getHandleMap(),
    getSyncSettings(),
  ]);
  notesDb = db;
  handleMap = map;
  showFeedIndicator = settings.showFeedIndicator;
  setActiveLanguage(settings.language);

  const observer = new MutationObserver(() => scheduleScan());
  observer.observe(document.body, { childList: true, subtree: true });

  let lastHref = location.href;
  setInterval(() => {
    if (location.href !== lastHref) {
      lastHref = location.href;
      popover.close();
      scheduleScan();
    }
  }, 450);

  scheduleScan();

  // Action-driven sync: silently pull fresh notes when opening or returning to an X tab (60s cooldown)
  const triggerActionSync = () => {
    void sendRuntimeMessage({ type: 'SYNC_IF_STALE', minIntervalMs: 60_000 }).catch(() => {});
  };
  triggerActionSync();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      triggerActionSync();
    }
  });
}

void bootstrap();
