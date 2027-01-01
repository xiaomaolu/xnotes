import { formatTimestamp, t, type MessageKey } from '../core/i18n';
import {
  DEFAULT_NOTE_COLOR,
  getNoteColorStyle,
  isActiveNote,
  NOTE_COLORS,
  resolveNoteColor,
  type NoteColor,
  type UserNote,
} from '../core/schema';

export type XThemeMode = 'lightsout' | 'dim' | 'light';

export interface PopoverTargetUser {
  userId: string;
  screenName: string;
  displayName: string;
  avatarUrl?: string;
  bio?: string;
}

export interface PopoverCallbacks {
  getNote: (userId: string) => UserNote | null;
  getFrequentTags: () => string[];
  onSave: (user: PopoverTargetUser, noteText: string, tags: string[], color: NoteColor) => Promise<UserNote>;
  onDelete: (userId: string) => Promise<void>;
}

export function detectXTheme(): XThemeMode {
  const bg = getComputedStyle(document.body).backgroundColor || '';
  const match = bg.match(/\d+/g);
  if (!match || match.length < 3) return 'lightsout';
  const [r, g, b] = match.map(Number);
  if (r > 200 && g > 200 && b > 200) return 'light';
  if (r < 12 && g < 12 && b < 12) return 'lightsout';
  return 'dim';
}

/**
 * Extract a clean short name from display names like "戈多Godot | Indie Dev" or "Alex · Building X".
 */
function extractCleanDisplayName(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const split = trimmed.split(/\s*[|｜/·•—–-]\s*/)[0]?.trim() || trimmed;
  return split.slice(0, 24);
}

const POPOVER_CSS = `
  :host {
    all: initial;
    position: fixed;
    z-index: 2147483645;
    pointer-events: none;
    top: 0;
    left: 0;
    width: 0;
    height: 0;
    font-family: "Allo", "Google Sans", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", -apple-system, BlinkMacSystemFont, sans-serif;
    -webkit-font-smoothing: antialiased;
  }

  .card {
    pointer-events: auto;
    position: fixed;
    width: 334px;
    max-width: calc(100vw - 24px);
    border-radius: 12px;
    padding: 13px 14px;
    box-sizing: border-box;
    border: 1px dashed var(--xn-border-strong);
    background: var(--xn-bg);
    backdrop-filter: blur(20px) saturate(140%);
    -webkit-backdrop-filter: blur(20px) saturate(140%);
    color: var(--xn-text);
    box-shadow: var(--xn-shadow);
    opacity: 0;
    transform: translateY(5px) scale(0.985);
    transition: opacity 0.15s cubic-bezier(0.22, 1, 0.36, 1), transform 0.18s cubic-bezier(0.22, 1, 0.36, 1);
    font-size: 13px;
    line-height: 1.5;
  }

  .card.visible {
    opacity: 1;
    transform: translateY(0) scale(1);
  }

  .card[data-theme="lightsout"] {
    --xn-bg: rgba(18, 19, 22, 0.96);
    --xn-surface: #1b1d21;
    --xn-surface-hover: #25282e;
    --xn-border: rgba(255, 255, 255, 0.12);
    --xn-border-strong: rgba(255, 255, 255, 0.24);
    --xn-divider: rgba(255, 255, 255, 0.08);
    --xn-text: #f3f4f6;
    --xn-muted: #8e95a0;
    --xn-btn-bg: #f3f4f6;
    --xn-btn-fg: #111315;
    --xn-tag-bg: rgba(255, 255, 255, 0.07);
    --xn-tag-fg: #e4e4e7;
    --xn-led: #ff5500;
    --xn-danger: #f87171;
    --xn-shadow: 0 18px 42px rgba(0, 0, 0, 0.72), 0 2px 8px rgba(0, 0, 0, 0.45);
  }

  .card[data-theme="dim"] {
    --xn-bg: rgba(23, 33, 44, 0.96);
    --xn-surface: #1e2c3a;
    --xn-surface-hover: #28384a;
    --xn-border: rgba(255, 255, 255, 0.14);
    --xn-border-strong: rgba(255, 255, 255, 0.26);
    --xn-divider: rgba(255, 255, 255, 0.09);
    --xn-text: #f7f9f9;
    --xn-muted: #93a3b5;
    --xn-btn-bg: #f7f9f9;
    --xn-btn-fg: #15202b;
    --xn-tag-bg: rgba(255, 255, 255, 0.09);
    --xn-tag-fg: #e2e8f0;
    --xn-led: #ff5500;
    --xn-danger: #f87171;
    --xn-shadow: 0 18px 38px rgba(4, 10, 18, 0.56);
  }

  .card[data-theme="light"] {
    --xn-bg: rgba(250, 250, 249, 0.97);
    --xn-surface: #f0f0ed;
    --xn-surface-hover: #e6e5e0;
    --xn-border: rgba(24, 24, 27, 0.13);
    --xn-border-strong: rgba(24, 24, 27, 0.26);
    --xn-divider: rgba(24, 24, 27, 0.08);
    --xn-text: #18181b;
    --xn-muted: #6b7280;
    --xn-btn-bg: #18181b;
    --xn-btn-fg: #ffffff;
    --xn-tag-bg: rgba(24, 24, 27, 0.06);
    --xn-tag-fg: #27272a;
    --xn-led: #ff5500;
    --xn-danger: #dc2626;
    --xn-shadow: 0 14px 36px rgba(15, 23, 42, 0.14), 0 2px 6px rgba(15, 23, 42, 0.05);
  }

  .header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    margin-bottom: 9px;
  }

  .title-wrap {
    display: flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }

  .led {
    width: 7px;
    height: 7px;
    border-radius: 999px;
    background: var(--xn-led-color, var(--xn-led));
    box-shadow: 0 0 6px var(--xn-led-glow, rgba(255, 85, 0, 0.45));
    flex-shrink: 0;
  }

  .color-row {
    display: flex;
    align-items: center;
    gap: 7px;
    margin-top: 8px;
  }

  .color-dot {
    all: unset;
    box-sizing: border-box;
    width: 15px;
    height: 15px;
    border-radius: 999px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    cursor: pointer;
    border: 1px solid transparent;
    transition: transform 0.12s ease, border-color 0.12s ease;
  }
  .color-dot::after {
    content: "";
    width: 8px;
    height: 8px;
    border-radius: 999px;
    background: var(--dot-hex);
    box-shadow: 0 0 4px var(--dot-glow);
  }
  .color-dot:hover {
    transform: scale(1.15);
  }
  .color-dot.active {
    border-color: var(--xn-text);
  }

  .led.idle {
    background: var(--xn-muted);
    box-shadow: none;
    opacity: 0.5;
  }

  .user-title {
    font-size: 12.5px;
    font-weight: 600;
    color: var(--xn-text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .handle-meta {
    font-family: "Allo", "Google Sans", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif;
    font-variant-numeric: tabular-nums;
    font-size: 11px;
    color: var(--xn-muted);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .former-pill {
    display: inline-flex;
    align-items: center;
    font-family: "Allo", "Google Sans", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif;
    font-variant-numeric: tabular-nums;
    font-size: 10.5px;
    color: #d97706;
    background: rgba(245, 158, 11, 0.12);
    border: 1px dashed rgba(245, 158, 11, 0.35);
    padding: 1px 7px;
    border-radius: 5px;
    margin-bottom: 8px;
  }

  .actions {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-shrink: 0;
  }

  .pill-btn {
    background: var(--xn-surface);
    border: 1px solid var(--xn-border);
    border-radius: 6px;
    padding: 3px 9px;
    font-size: 11.5px;
    font-weight: 600;
    color: var(--xn-text);
    cursor: pointer;
    font-family: inherit;
    transition: background-color 0.14s ease, border-color 0.14s ease;
  }
  .pill-btn:hover {
    background: var(--xn-surface-hover);
    border-color: var(--xn-border-strong);
  }
  .pill-btn.primary {
    background: var(--xn-btn-bg);
    border-color: transparent;
    color: var(--xn-btn-fg);
  }
  .pill-btn.primary:hover { opacity: 0.88; }
  .pill-btn.danger {
    background: transparent;
    border-color: transparent;
    color: var(--xn-muted);
  }
  .pill-btn.danger:hover {
    background: rgba(239, 68, 68, 0.12);
    color: var(--xn-danger);
  }

  .note-text {
    white-space: pre-wrap;
    word-break: break-word;
    margin: 0;
    font-size: 13px;
    line-height: 1.55;
    color: var(--xn-text);
  }

  .empty-hint {
    color: var(--xn-muted);
    font-size: 12px;
    line-height: 1.5;
    margin: 0;
  }

  textarea {
    width: 100%;
    box-sizing: border-box;
    min-height: 76px;
    resize: vertical;
    background: var(--xn-surface);
    color: var(--xn-text);
    border: 1px solid var(--xn-border);
    border-radius: 8px;
    padding: 8px 10px;
    font-family: inherit;
    font-size: 13px;
    line-height: 1.5;
    outline: none;
    transition: border-color 0.14s ease;
  }
  textarea:focus {
    border-color: var(--xn-border-strong);
  }

  .quick-bar {
    display: flex;
    align-items: center;
    gap: 5px;
    flex-wrap: wrap;
    margin-top: 7px;
  }

  .quick-label {
    font-family: "Allo", "Google Sans", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif;
    font-variant-numeric: tabular-nums;
    font-size: 10.5px;
    color: var(--xn-muted);
    margin-right: 2px;
  }

  .quick-chip {
    background: transparent;
    border: 1px dashed var(--xn-border-strong);
    border-radius: 5px;
    padding: 2px 7px;
    font-size: 11px;
    color: var(--xn-text);
    cursor: pointer;
    font-family: inherit;
    max-width: 150px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    transition: background-color 0.12s ease, border-color 0.12s ease;
  }
  .quick-chip:hover {
    background: var(--xn-surface);
    border-style: solid;
  }

  .tags-row {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 5px;
    margin-top: 9px;
  }

  .tag {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 7px;
    border-radius: 5px;
    font-family: "Allo", "Google Sans", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif;
    font-variant-numeric: tabular-nums;
    font-size: 11px;
    font-weight: 500;
    background: var(--xn-tag-bg);
    border: 1px solid var(--xn-border);
    color: var(--xn-tag-fg);
  }

  .tag button {
    background: none;
    border: none;
    padding: 0;
    color: inherit;
    cursor: pointer;
    font-size: 12px;
    line-height: 1;
    opacity: 0.65;
  }
  .tag button:hover { opacity: 1; }

  .tag-suggest {
    display: inline-flex;
    align-items: center;
    padding: 2px 7px;
    border-radius: 5px;
    font-family: "Allo", "Google Sans", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif;
    font-variant-numeric: tabular-nums;
    font-size: 10.5px;
    background: transparent;
    border: 1px dashed var(--xn-border);
    color: var(--xn-muted);
    cursor: pointer;
    transition: all 0.12s ease;
  }
  .tag-suggest:hover {
    color: var(--xn-text);
    border-color: var(--xn-border-strong);
    background: var(--xn-surface);
  }

  .tag-input {
    width: 84px;
    background: transparent;
    color: var(--xn-text);
    border: 1px dashed var(--xn-border);
    border-radius: 5px;
    padding: 2px 7px;
    font-size: 11px;
    outline: none;
    font-family: inherit;
    transition: all 0.14s ease;
  }
  .tag-input:focus {
    border-style: solid;
    border-color: var(--xn-border-strong);
    width: 108px;
  }

  .footer {
    margin-top: 10px;
    padding-top: 7px;
    border-top: 1px dashed var(--xn-divider);
    display: flex;
    align-items: center;
    justify-content: space-between;
    font-family: "Allo", "Google Sans", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", sans-serif;
    font-variant-numeric: tabular-nums;
    font-size: 10.5px;
    color: var(--xn-muted);
    font-variant-numeric: tabular-nums;
  }

  .status-dot {
    display: inline-block;
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: #10b981;
    margin-right: 5px;
    vertical-align: middle;
  }
  .status-dot.saving { background: #ff5500; }
`;

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export class NotePopoverController {
  private host: HTMLDivElement;
  private shadow: ShadowRoot;
  private card: HTMLDivElement;
  private callbacks: PopoverCallbacks;

  private mode: 'closed' | 'preview' | 'edit' = 'closed';
  private currentUser: PopoverTargetUser | null = null;
  private currentAnchor: HTMLElement | null = null;
  private draftTags: string[] = [];
  private draftColor: NoteColor = DEFAULT_NOTE_COLOR;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  private pointerInsideCard = false;

  constructor(callbacks: PopoverCallbacks) {
    this.callbacks = callbacks;
    this.host = document.createElement('div');
    this.host.setAttribute('data-xnotes-popover-host', '1');
    this.shadow = this.host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = POPOVER_CSS;
    this.shadow.appendChild(style);

    this.card = document.createElement('div');
    this.card.className = 'card';
    this.card.style.display = 'none';
    this.shadow.appendChild(this.card);

    document.documentElement.appendChild(this.host);

    this.card.addEventListener('mouseenter', () => {
      this.pointerInsideCard = true;
      this.cancelHide();
    });
    this.card.addEventListener('mouseleave', () => {
      this.pointerInsideCard = false;
      if (this.mode === 'preview') {
        this.scheduleHide();
      }
    });

    document.addEventListener('mousedown', (ev) => {
      if (this.mode === 'closed') return;
      const path = ev.composedPath();
      if (path.includes(this.card) || (this.currentAnchor && path.includes(this.currentAnchor))) {
        return;
      }
      this.close();
    });

    document.addEventListener('keydown', (ev) => {
      if (ev.key === 'Escape' && this.mode !== 'closed') {
        this.close();
      }
    });
  }

  showPreview(anchor: HTMLElement, user: PopoverTargetUser): void {
    this.cancelHide();
    if (this.mode === 'edit' && this.currentUser?.userId === user.userId) return;
    this.currentAnchor = anchor;
    this.currentUser = user;
    this.mode = 'preview';
    this.render();
    this.positionNear(anchor);
  }

  isEditingUser(userId: string): boolean {
    return this.mode === 'edit' && this.currentUser?.userId === userId;
  }

  openEditor(anchor: HTMLElement, user: PopoverTargetUser): void {
    this.cancelHide();
    this.currentAnchor = anchor;
    this.currentUser = user;
    const existing = this.callbacks.getNote(user.userId);
    this.draftTags = existing && isActiveNote(existing) ? [...existing.tags] : [];
    this.draftColor = existing && isActiveNote(existing) ? resolveNoteColor(existing.color) : DEFAULT_NOTE_COLOR;
    this.mode = 'edit';
    this.render();
    this.positionNear(anchor);
    const textarea = this.card.querySelector('textarea');
    if (textarea) {
      textarea.focus();
      textarea.setSelectionRange(textarea.value.length, textarea.value.length);
    }
  }

  scheduleHide(): void {
    if (this.mode === 'edit') return;
    this.cancelHide();
    this.hideTimer = setTimeout(() => {
      if (!this.pointerInsideCard && this.mode === 'preview') {
        this.close();
      }
    }, 180);
  }

  cancelHide(): void {
    if (this.hideTimer) {
      clearTimeout(this.hideTimer);
      this.hideTimer = null;
    }
  }

  close(): void {
    this.cancelHide();
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
      this.saveTimer = null;
      void this.flushEditSave();
    }
    this.mode = 'closed';
    this.card.classList.remove('visible');
    this.card.style.display = 'none';
  }

  private positionNear(anchor: HTMLElement): void {
    const rect = anchor.getBoundingClientRect();
    this.card.style.display = 'block';
    this.card.setAttribute('data-theme', detectXTheme());

    const cardWidth = 334;
    const margin = 12;
    let left = rect.left + rect.width / 2 - cardWidth / 2;
    if (left + cardWidth > window.innerWidth - margin) {
      left = window.innerWidth - cardWidth - margin;
    }
    if (left < margin) left = margin;

    const estHeight = this.card.offsetHeight || 180;
    let top = rect.bottom + 9;
    if (top + estHeight > window.innerHeight - margin) {
      top = Math.max(margin, rect.top - estHeight - 9);
    }

    this.card.style.left = `${Math.round(left)}px`;
    this.card.style.top = `${Math.round(top)}px`;

    requestAnimationFrame(() => {
      if (this.mode !== 'closed') {
        this.card.classList.add('visible');
      }
    });
  }

  private async flushEditSave(): Promise<void> {
    if (!this.currentUser) return;
    const textarea = this.card.querySelector('textarea');
    if (!textarea) return;
    const statusEl = this.card.querySelector('[data-role="save-status"]');
    await this.callbacks.onSave(this.currentUser, textarea.value, this.draftTags, this.draftColor);
    if (statusEl) {
      statusEl.innerHTML = `<span class="status-dot"></span>${escapeHtml(t('popover.saved'))}`;
    }
  }

  private scheduleAutoSave(): void {
    const statusEl = this.card.querySelector('[data-role="save-status"]');
    if (statusEl) {
      statusEl.innerHTML = `<span class="status-dot saving"></span>${escapeHtml(t('popover.saving'))}`;
    }
    if (this.saveTimer) clearTimeout(this.saveTimer);
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.flushEditSave();
    }, 340);
  }

  private insertTextAtCursor(textarea: HTMLTextAreaElement, snippet: string): void {
    const start = textarea.selectionStart ?? textarea.value.length;
    const end = textarea.selectionEnd ?? textarea.value.length;
    const before = textarea.value.slice(0, start);
    const after = textarea.value.slice(end);
    const sep = before.length > 0 && !/\s$/.test(before) ? ' ' : '';
    const inserted = `${sep}${snippet}`;
    textarea.value = `${before}${inserted}${after}`;
    const nextPos = before.length + inserted.length;
    textarea.setSelectionRange(nextPos, nextPos);
    textarea.focus();
    this.scheduleAutoSave();
  }

  private render(): void {
    if (!this.currentUser) return;
    const user = this.currentUser;
    const note = this.callbacks.getNote(user.userId);
    const active = isActiveNote(note);

    const displayName = user.displayName || note?.lastDisplayName || '';
    const screenName = user.screenName || note?.lastScreenName || '';
    const cleanName = extractCleanDisplayName(displayName);
    const headerTitle = displayName || (screenName ? `@${screenName}` : `ID ${user.userId}`);

    const formerHtml =
      note && note.formerScreenNames.length > 0
        ? `<div class="former-pill">${escapeHtml(t('popover.wasPrefix'))} ${note.formerScreenNames.map((h) => '@' + escapeHtml(h)).join(' / ')}</div>`
        : '';

    const activeLedStyle = getNoteColorStyle(this.mode === 'edit' ? this.draftColor : note?.color);
    const ledInlineStyle = `style="--xn-led-color:${activeLedStyle.hex};--xn-led-glow:${activeLedStyle.glow};"`;

    if (this.mode === 'preview') {
      if (!active) {
        this.card.innerHTML = `
          <div class="header">
            <div class="title-wrap">
              <span class="led idle"></span>
              <span class="user-title">${escapeHtml(headerTitle)}</span>
              ${screenName && displayName ? `<span class="handle-meta">@${escapeHtml(screenName)}</span>` : ''}
            </div>
            <button class="pill-btn primary" data-action="edit">${escapeHtml(t('common.addNote'))}</button>
          </div>
          <p class="empty-hint">${escapeHtml(t('popover.emptyHint', { id: user.userId }))}</p>
        `;
      } else {
        const tagsHtml = note.tags.length
          ? `<div class="tags-row">${note.tags.map((tItem) => `<span class="tag">#${escapeHtml(tItem)}</span>`).join('')}</div>`
          : '';
        this.card.innerHTML = `
          <div class="header">
            <div class="title-wrap">
              <span class="led" ${ledInlineStyle}></span>
              <span class="user-title">${escapeHtml(headerTitle)}</span>
              ${screenName && displayName ? `<span class="handle-meta">@${escapeHtml(screenName)}</span>` : ''}
            </div>
            <div class="actions">
              <button class="pill-btn" data-action="edit">${escapeHtml(t('common.edit'))}</button>
            </div>
          </div>
          ${formerHtml}
          <p class="note-text">${escapeHtml(note.note || t('popover.tagsOnly'))}</p>
          ${tagsHtml}
          <div class="footer">
            <span>ID ${escapeHtml(user.userId)}</span>
            <span>${formatTimestamp(note.updatedAt)}</span>
          </div>
        `;
      }

      this.card.querySelector('[data-action="edit"]')?.addEventListener('click', () => {
        if (this.currentAnchor && this.currentUser) {
          this.openEditor(this.currentAnchor, this.currentUser);
        }
      });
      return;
    }

    // Edit mode: smart quick-fill chips recognized from user's profile
    const quickOptions: Array<{ label: string; value: string }> = [];
    if (cleanName) {
      quickOptions.push({ label: `+ ${cleanName}`, value: cleanName });
    }
    if (displayName && displayName !== cleanName && displayName.length <= 36) {
      quickOptions.push({ label: t('popover.quickFullName'), value: displayName });
    }
    if (screenName) {
      quickOptions.push({ label: `+ @${screenName}`, value: `@${screenName}` });
    }
    if (user.bio && user.bio.trim()) {
      const bioShort = user.bio.trim().replace(/\s+/g, ' ').slice(0, 32);
      quickOptions.push({ label: t('popover.quickBio'), value: bioShort });
    }

    const quickHtml =
      quickOptions.length > 0
        ? `
          <div class="quick-bar">
            <span class="quick-label">${escapeHtml(t('popover.quickLabel'))}</span>
            ${quickOptions
              .map(
                (q, idx) =>
                  `<button type="button" class="quick-chip" data-quick-idx="${idx}" title="${escapeHtml(t('popover.quickInsertTitle', { value: q.value }))}">${escapeHtml(q.label)}</button>`,
              )
              .join('')}
          </div>
        `
        : '';

    const initialText = active ? note.note : '';
    const placeholder = cleanName
      ? t('popover.placeholderWithName', { name: cleanName })
      : t('popover.placeholderDefault');

    const tagsMarkup = this.draftTags
      .map(
        (tag, i) =>
          `<span class="tag">#${escapeHtml(tag)}<button type="button" data-remove-tag="${i}" title="${escapeHtml(t('common.remove'))}">×</button></span>`,
      )
      .join('');

    const suggestedTags = this.callbacks
      .getFrequentTags()
      .filter((tag) => !this.draftTags.some((d) => d.toLowerCase() === tag.toLowerCase()))
      .slice(0, 5);

    const suggestMarkup = suggestedTags
      .map(
        (tag) =>
          `<button type="button" class="tag-suggest" data-add-suggest="${escapeHtml(tag)}">+ #${escapeHtml(tag)}</button>`,
      )
      .join('');

    const colorDotsMarkup = NOTE_COLORS.map((c) => {
      const st = getNoteColorStyle(c);
      const isSelected = this.draftColor === c;
      const colorName = t(`color.${c}` as MessageKey);
      return `<button type="button" class="color-dot ${isSelected ? 'active' : ''}" data-pick-color="${c}" title="${escapeHtml(colorName)}" aria-label="${escapeHtml(colorName)}" style="--dot-hex:${st.hex};--dot-glow:${st.glow};"></button>`;
    }).join('');

    this.card.innerHTML = `
      <div class="header">
        <div class="title-wrap">
          <span class="led ${active ? '' : 'idle'}" ${ledInlineStyle}></span>
          <span class="user-title">${escapeHtml(headerTitle)}</span>
          ${screenName && displayName ? `<span class="handle-meta">@${escapeHtml(screenName)}</span>` : ''}
        </div>
        <div class="actions">
          ${active ? `<button class="pill-btn danger" data-action="delete">${escapeHtml(t('common.delete'))}</button>` : ''}
          <button class="pill-btn primary" data-action="close">${escapeHtml(t('common.done'))}</button>
        </div>
      </div>
      ${formerHtml}
      <textarea placeholder="${escapeHtml(placeholder)}">${escapeHtml(initialText)}</textarea>
      ${quickHtml}
      <div class="tags-row">
        ${tagsMarkup}
        <input class="tag-input" type="text" placeholder="${escapeHtml(t('popover.tagPlaceholder'))}" />
        ${suggestMarkup}
      </div>
      <div class="color-row">${colorDotsMarkup}</div>
      <div class="footer">
        <span data-role="save-status"><span class="status-dot"></span>${escapeHtml(t('popover.autoSaveHint'))}</span>
        <span>ID ${escapeHtml(user.userId)}</span>
      </div>
    `;

    const textarea = this.card.querySelector('textarea') as HTMLTextAreaElement | null;
    textarea?.addEventListener('input', () => this.scheduleAutoSave());
    textarea?.addEventListener('keydown', (ev) => {
      // Press Tab on empty textarea -> instantly insert recognized display name!
      if (ev.key === 'Tab' && !ev.shiftKey && textarea.value.trim() === '' && cleanName) {
        ev.preventDefault();
        this.insertTextAtCursor(textarea, cleanName);
        return;
      }
      // Cmd/Ctrl + Enter -> save & close
      if (ev.key === 'Enter' && (ev.metaKey || ev.ctrlKey)) {
        ev.preventDefault();
        this.close();
      }
    });

    // Quick-fill chip clicks
    this.card.querySelectorAll<HTMLButtonElement>('[data-quick-idx]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.quickIdx);
        const opt = quickOptions[idx];
        if (opt && textarea) {
          this.insertTextAtCursor(textarea, opt.value);
        }
      });
    });

    const addTag = (rawTag: string) => {
      const clean = rawTag.trim().replace(/^#+/, '');
      if (!clean || this.draftTags.some((t) => t.toLowerCase() === clean.toLowerCase())) return;
      const currentVal = textarea?.value ?? '';
      this.draftTags.push(clean);
      this.render();
      const newTa = this.card.querySelector('textarea');
      if (newTa) newTa.value = currentVal;
      this.scheduleAutoSave();
    };

    const tagInput = this.card.querySelector('.tag-input') as HTMLInputElement | null;
    tagInput?.addEventListener('keydown', (ev) => {
      if (ev.key === 'Enter' || ev.key === ',') {
        ev.preventDefault();
        addTag(tagInput.value);
        (this.card.querySelector('.tag-input') as HTMLInputElement | null)?.focus();
      }
    });

    this.card.querySelectorAll<HTMLButtonElement>('[data-add-suggest]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const tag = btn.dataset.addSuggest;
        if (tag) addTag(tag);
      });
    });

    this.card.querySelectorAll('[data-remove-tag]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number((btn as HTMLElement).dataset.removeTag);
        if (!Number.isNaN(idx)) {
          const currentVal = textarea?.value ?? '';
          this.draftTags.splice(idx, 1);
          this.render();
          const newTa = this.card.querySelector('textarea');
          if (newTa) newTa.value = currentVal;
          this.scheduleAutoSave();
        }
      });
    });

    this.card.querySelectorAll<HTMLButtonElement>('[data-pick-color]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const picked = btn.dataset.pickColor as NoteColor | undefined;
        if (!picked) return;
        this.draftColor = picked;
        const st = getNoteColorStyle(picked);
        const ledEl = this.card.querySelector<HTMLElement>('.header .led');
        if (ledEl) {
          ledEl.style.setProperty('--xn-led-color', st.hex);
          ledEl.style.setProperty('--xn-led-glow', st.glow);
          ledEl.classList.remove('idle');
        }
        this.card.querySelectorAll<HTMLButtonElement>('[data-pick-color]').forEach((dot) => {
          dot.classList.toggle('active', dot.dataset.pickColor === picked);
        });
        this.scheduleAutoSave();
      });
    });

    this.card.querySelector('[data-action="delete"]')?.addEventListener('click', async () => {
      if (this.saveTimer) {
        clearTimeout(this.saveTimer);
        this.saveTimer = null;
      }
      await this.callbacks.onDelete(user.userId);
      this.draftTags = [];
      this.close();
    });

    this.card.querySelector('[data-action="close"]')?.addEventListener('click', () => {
      this.close();
    });
  }
}
