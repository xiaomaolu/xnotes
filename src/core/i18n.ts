export type LanguagePreference = 'auto' | 'zh_CN' | 'en';
export type ResolvedLanguage = 'zh_CN' | 'en';

const zh_CN = {
  // Common
  'app.name': 'XNotes',
  'app.privateNote': '私人备注',
  'common.edit': '编辑',
  'common.delete': '删除',
  'common.save': '保存',
  'common.cancel': '取消',
  'common.done': '完成',
  'common.close': '关闭',
  'common.all': '全部',
  'common.addNote': '+ 备注',
  'common.remove': '移除',
  'common.export': '导出',
  'common.note': '备注',

  // LED color names
  'color.orange': '琥珀橙',
  'color.green': '信号绿',
  'color.blue': '钴蓝',
  'color.red': '警示红',
  'color.gray': '中性灰',

  // Popover & Content Script
  'popover.emptyHint': '点击添加私人备注（按 ID {id} 绑定，改名不丢）。',
  'popover.tagsOnly': '（仅有标签）',
  'popover.quickLabel': '快捷',
  'popover.quickFullName': '+ 全名',
  'popover.quickBio': '+ 简介',
  'popover.quickInsertTitle': '点击插入：{value}',
  'popover.placeholderWithName': '写备注，或按 Tab 快捷填入「{name}」...',
  'popover.placeholderDefault': '写下私人备注（自动保存，改名不丢）...',
  'popover.tagPlaceholder': '+ 标签',
  'popover.autoSaveHint': '自动保存 · ⌘↵ 完成',
  'popover.saving': '保存中...',
  'popover.saved': '已保存',
  'popover.wasPrefix': '曾用名',
  'hovercard.label': 'NOTE',

  // Popup
  'popup.localOnly': '仅本地',
  'popup.locked': '已锁定',
  'popup.syncError': '同步异常',
  'popup.syncing': '同步中',
  'popup.unlocked': '已加密解锁',
  'popup.syncNowTitle': '立即加密同步',
  'popup.optionsTitle': '加密同步与备份设置',
  'popup.unlockPlaceholder': '输入同步口令解锁本次会话（不落盘）',
  'popup.unlockBtn': '解锁',
  'popup.biometricUnlockTitle': '使用指纹解锁（Touch ID / Windows Hello）',
  'popup.searchPlaceholder': '搜索备注、@用户名、曾用名或 ID...',
  'popup.footerHint': '本地优先 · 端到端加密',
  'popup.syncAndBackup': '同步与备份 ↗',
  'popup.profileLink': '主页 ↗',
  'popup.tagsPlaceholder': '标签用逗号分隔，如 founder, local-first',
  'popup.formerPrefix': '曾用名',
  'popup.emptyTitle': '还没有私人备注',
  'popup.emptyDesc': '在 X 用户主页操作栏、悬浮卡片点击便签图标，或按快捷键即可随时记录。',
  'popup.noMatch': '没有找到匹配的备注',
  'popup.reconnectingGdrive': '正在重新授权 Google Drive...',
  'popup.reconnectSuccess': '重连并同步成功',
  'popup.reconnectBtn': '一键重连',
  'popup.unlockSuccess': '解锁成功',
  'popup.syncDone': '加密同步完成',
  'popup.backupReminder': '已有 {count} 条本地备注，建议定期导出备份',
  'popup.backupExported': '已导出 JSON 备份',
  'popup.biometricWaiting': '请在弹出窗口中完成指纹验证...',

  // Options - Header & Sections
  'options.pageTitle': 'XNotes 设置',
  'options.statusLocal': '仅本地',
  'options.statusUnlocked': '已解锁',
  'options.statusUnlockedTimed': '已解锁 · 定时',
  'options.statusLocked': '已锁定',
  'options.sectionSync': '云同步',
  'options.sectionPrefs': '偏好与备份',

  // Options - Providers
  'options.provLocal': '仅本地',
  'options.provLocalSub': '不同步',
  'options.provWebdav': 'WebDAV',
  'options.provWebdavSub': '坚果云 / NAS',
  'options.provS3': 'S3 存储',
  'options.provS3Sub': 'R2 / MinIO',
  'options.provGdrive': 'Google Drive',
  'options.provGdriveSub': '隐藏应用空间',
  'options.localHint': '数据仅保存在本机，不产生任何网络请求。',

  // Options - WebDAV / S3 / GDrive fields
  'options.webdavUrl': '目录 URL',
  'options.webdavUser': '用户名',
  'options.webdavPass': '应用密码',
  'options.remoteFile': '密文文件名',
  'options.gdriveFile': '远端密文文件名',
  'options.gdriveNotSignedIn': '尚未登录 Google 账号',
  'options.gdriveSignedIn': '已登录：{email}',
  'options.gdriveScopeHint': '仅读写隐藏应用空间（appDataFolder），不访问其他网盘文件',
  'options.gdriveSignInBtn': '使用 Google 登录',
  'options.gdriveSignOutBtn': '退出',

  // Options - E2EE
  'options.e2eeTitle': '端到端加密',
  'options.e2eeBadge': 'AES-256-GCM · 口令不落盘',
  'options.e2eeBadgeTitle': 'PBKDF2-SHA256 600,000 次派生 + AES-256-GCM，口令仅存内存不落盘',
  'options.passphraseLabel': '同步口令',
  'options.passphrasePlaceholder': '输入口令解锁本次会话',
  'options.lockPolicyLabel': '自动锁定',
  'options.lockBrowserClose': '关闭浏览器时',
  'options.lock30m': '30 分钟后',
  'options.lockManual': '每次手动输入',
  'options.autoSyncLabel': '编辑后自动同步',
  'options.btnUnlockSync': '解锁并同步',
  'options.btnDeriving': '派生密钥中...',
  'options.btnSyncNow': '立即同步',
  'options.btnTestSync': '测试连接',
  'options.btnSaveSync': '保存',
  'options.btnLock': '锁定',
  'options.btnChangePass': '更改口令',
  'options.notSyncedYet': '尚未执行云同步',
  'options.lastSyncFailed': '上次同步失败：{error}',
  'options.lastSyncOk': '最近同步：{time} · 共 {count} 条有效备注',
  'options.statusPrefix': '状态：{error}',

  // Options - Change Passphrase
  'options.rotateTitle': '更换端到端加密口令',
  'options.rotateHint': '将合并最新数据，使用新盐值重新加密并覆盖云端密文。其他设备下次同步时需输入新口令。',
  'options.rotateCurrent': '当前口令（已解锁可留空）',
  'options.rotateNew': '新同步口令',
  'options.rotateConfirm': '确认新口令',
  'options.rotateSubmit': '重新加密并更新',
  'options.rotateWorking': '重新加密中...',
  'options.rotateMismatch': '两次输入的新口令不一致',
  'options.rotateTooShort': '新口令至少需要 4 个字符',
  'options.rotateNeedCurrent': '会话已锁定，请先输入当前口令',
  'options.rotateSuccess': '同步口令已更新并重新加密云端密文',

  // Options - Biometric Unlock
  'options.bioTitle': '指纹快捷解锁',
  'options.bioSubOff': '使用 Touch ID / Windows Hello 硬件密钥解封会话（口令仍不落盘）',
  'options.bioSubOn': '已绑定本机指纹 · 下次启动可一键指纹解锁',
  'options.bioEnableBtn': '绑定指纹',
  'options.bioUnlockBtn': '指纹解锁',
  'options.bioDisableBtn': '解绑',
  'options.bioNeedUnlockFirst': '请先输入同步口令解锁本次会话，再绑定指纹',
  'options.bioOpening': '正在打开系统指纹验证窗口...',
  'options.bioEnrolled': '指纹解锁已启用',
  'options.bioDisabled': '已解绑本机指纹解锁',
  'options.bioUnlocked': '指纹验证通过，已解锁会话',

  // Options - Preferences & Backup
  'options.feedIndicatorTitle': '信息流微标',
  'options.feedIndicatorSub': '时间线已备注用户旁显示小标签',
  'options.shortcutTitle': '快捷记备注',
  'options.shortcutSub': '在 X 主页直接呼出编辑器',
  'options.shortcutNotSet': '未设置',
  'options.shortcutConfigBtn': '修改快捷键',
  'options.shortcutCopied': '已打开或复制快捷键设置页 chrome://extensions/shortcuts',
  'options.languageTitle': '界面语言',
  'options.languageSub': '跟随浏览器或手动切换中英文',
  'options.langAuto': '跟随浏览器',
  'options.langZh': '简体中文',
  'options.langEn': 'English',
  'options.exportTitle': '导出备份',
  'options.exportSub': '明文 JSON 或加密快照',
  'options.exportPlainBtn': 'JSON',
  'options.exportEncBtn': '加密快照',
  'options.importTitle': '导入恢复',
  'options.importSub': '自动识别明文与加密文件',
  'options.importMerge': '按时间合并',
  'options.importReplace': '覆盖本地',
  'options.importChooseFile': '选择文件',
  'options.footer': '本地优先 · 零追踪 · 仅按需申请目标域名权限',

  // Options - Toasts & Prompts
  'toast.savedLocal': '配置已保存到本地',
  'toast.prefUpdated': '界面显示偏好已更新',
  'toast.lockPolicyUpdated': '锁定策略已更新，下次解锁生效',
  'toast.needWebdavUrl': '请先填写 WebDAV 目录 URL',
  'toast.noHostPermission': '未授予目标云端域名权限，无法发起连接',
  'toast.noSyncPermission': '请先同意目标域名权限以执行同步',
  'toast.noGdrivePermission': '需要 googleapis.com 权限才能访问 Google Drive',
  'toast.enterPassphrase': '请输入同步口令',
  'toast.clearedKey': '已清除内存中的派生密钥',
  'toast.exportedPlain': '已导出明文 JSON 备份',
  'toast.exportedEnc': '已导出 AES-256-GCM 加密快照',
  'toast.promptExportPass': '请输入用于加密此备份文件的口令（不会被保存）：',
  'toast.promptImportPass': '检测到加密快照，请输入解密口令：',
  'toast.importSuccess': '导入完成（{mode}）：当前共 {count} 条有效备注',
  'toast.importFail': '导入失败：{error}',
  'toast.connectOk': '连接成功',
  'toast.gdriveConnected': 'Google Drive 授权成功',
  'toast.gdriveDisconnected': '已退出登录',

  // Background / Sync messages
  'bg.noProvider': '尚未配置云同步后端',
  'bg.lockedError': '同步已锁定：请输入同步口令解锁本次会话',
  'bg.syncDone': '加密同步完成',
  'bg.upToDate': '已是最新',
  'bg.unlockedSynced': '已解锁并完成同步',
  'bg.sessionUnlocked': '会话密钥已解锁',
  'bg.selectProvider': '请先选择云同步后端',
  'bg.testOk': '{name} 连接测试成功',
  'bg.gdriveAuthOk': 'Google 账号登录并授权成功',
  'bg.gdriveDisconnected': '已退出 Google Drive 授权',
  'bg.unknownRequest': '未知请求类型',
  'bg.invalidPassphrase': '解密失败：同步口令错误或密文已损坏',
  'bg.saltMismatch': '远端加密盐值与当前会话不一致，请重新输入同步口令以解锁',
  'bg.biometricNotConfigured': '尚未绑定本机指纹解锁',
  'bg.biometricInvalidChallenge': '指纹验证请求已过期或无效，请重试',
  'bg.biometricDecryptFailed': '指纹解封密钥失败，请使用同步口令解锁',
} as const;

export type MessageKey = keyof typeof zh_CN;

const en: Record<MessageKey, string> = {
  // Common
  'app.name': 'XNotes',
  'app.privateNote': 'Private Note',
  'common.edit': 'Edit',
  'common.delete': 'Delete',
  'common.save': 'Save',
  'common.cancel': 'Cancel',
  'common.done': 'Done',
  'common.close': 'Close',
  'common.all': 'All',
  'common.addNote': '+ Note',
  'common.remove': 'Remove',
  'common.export': 'Export',
  'common.note': 'Note',

  // LED color names
  'color.orange': 'Signal Orange',
  'color.green': 'Emerald',
  'color.blue': 'Cobalt',
  'color.red': 'Crimson',
  'color.gray': 'Slate',

  // Popover & Content Script
  'popover.emptyHint': 'Click to add a private note (bound to ID {id}, survives handle changes).',
  'popover.tagsOnly': '(Tags only)',
  'popover.quickLabel': 'Quick',
  'popover.quickFullName': '+ Full name',
  'popover.quickBio': '+ Bio',
  'popover.quickInsertTitle': 'Click to insert: {value}',
  'popover.placeholderWithName': 'Write a note, or press Tab to insert "{name}"...',
  'popover.placeholderDefault': 'Write a private note (auto-saved, rename-proof)...',
  'popover.tagPlaceholder': '+ tag',
  'popover.autoSaveHint': 'Auto-saved · ⌘↵ done',
  'popover.saving': 'Saving...',
  'popover.saved': 'Saved',
  'popover.wasPrefix': 'WAS',
  'hovercard.label': 'NOTE',

  // Popup
  'popup.localOnly': 'Local only',
  'popup.locked': 'Locked',
  'popup.syncError': 'Sync error',
  'popup.syncing': 'Syncing',
  'popup.unlocked': 'Unlocked',
  'popup.syncNowTitle': 'Sync encrypted vault now',
  'popup.optionsTitle': 'Sync & backup settings',
  'popup.unlockPlaceholder': 'Enter passphrase to unlock session (RAM only)',
  'popup.unlockBtn': 'Unlock',
  'popup.biometricUnlockTitle': 'Unlock with Fingerprint (Touch ID / Windows Hello)',
  'popup.searchPlaceholder': 'Search notes, @handle, former handles, or ID...',
  'popup.footerHint': 'Local-first · E2EE',
  'popup.syncAndBackup': 'Sync & Backup ↗',
  'popup.profileLink': 'Profile ↗',
  'popup.tagsPlaceholder': 'Comma-separated tags, e.g. founder, local-first',
  'popup.formerPrefix': 'WAS',
  'popup.emptyTitle': 'No private notes yet',
  'popup.emptyDesc': 'Click the note badge on any X profile or hover card, or use your shortcut.',
  'popup.noMatch': 'No matching notes found',
  'popup.reconnectingGdrive': 'Reconnecting Google Drive...',
  'popup.reconnectSuccess': 'Reconnected and synced',
  'popup.reconnectBtn': 'Reconnect',
  'popup.unlockSuccess': 'Unlocked',
  'popup.syncDone': 'Encrypted sync complete',
  'popup.backupReminder': '{count} local notes — export a JSON backup to stay safe',
  'popup.backupExported': 'JSON backup exported',
  'popup.biometricWaiting': 'Complete fingerprint verification in the popup window...',

  // Options - Header & Sections
  'options.pageTitle': 'XNotes Settings',
  'options.statusLocal': 'Local only',
  'options.statusUnlocked': 'Unlocked',
  'options.statusUnlockedTimed': 'Unlocked · Timed',
  'options.statusLocked': 'Locked',
  'options.sectionSync': 'Cloud Sync',
  'options.sectionPrefs': 'Preferences & Backup',

  // Options - Providers
  'options.provLocal': 'Local only',
  'options.provLocalSub': 'No sync',
  'options.provWebdav': 'WebDAV',
  'options.provWebdavSub': 'Nextcloud / NAS',
  'options.provS3': 'S3 Storage',
  'options.provS3Sub': 'R2 / MinIO',
  'options.provGdrive': 'Google Drive',
  'options.provGdriveSub': 'Hidden app folder',
  'options.localHint': 'All notes stay strictly on this device with zero network requests.',

  // Options - WebDAV / S3 / GDrive fields
  'options.webdavUrl': 'Folder URL',
  'options.webdavUser': 'Username',
  'options.webdavPass': 'App password',
  'options.remoteFile': 'Ciphertext filename',
  'options.gdriveFile': 'Remote ciphertext filename',
  'options.gdriveNotSignedIn': 'Not signed in to Google',
  'options.gdriveSignedIn': 'Signed in: {email}',
  'options.gdriveScopeHint': 'Only reads/writes its hidden appDataFolder — cannot access other Drive files',
  'options.gdriveSignInBtn': 'Sign in with Google',
  'options.gdriveSignOutBtn': 'Sign out',

  // Options - E2EE
  'options.e2eeTitle': 'End-to-End Encryption',
  'options.e2eeBadge': 'AES-256-GCM · Never stored on disk',
  'options.e2eeBadgeTitle': 'PBKDF2-SHA256 (600,000 iters) + AES-256-GCM. Passphrase is never persisted.',
  'options.passphraseLabel': 'Sync Passphrase',
  'options.passphrasePlaceholder': 'Enter passphrase to unlock session',
  'options.lockPolicyLabel': 'Auto-lock',
  'options.lockBrowserClose': 'When browser closes',
  'options.lock30m': 'After 30 minutes',
  'options.lockManual': 'Ask every time',
  'options.autoSyncLabel': 'Auto-sync after edits',
  'options.btnUnlockSync': 'Unlock & Sync',
  'options.btnDeriving': 'Deriving key...',
  'options.btnSyncNow': 'Sync now',
  'options.btnTestSync': 'Test',
  'options.btnSaveSync': 'Save',
  'options.btnLock': 'Lock',
  'options.btnChangePass': 'Change passphrase',
  'options.notSyncedYet': 'Not synced yet',
  'options.lastSyncFailed': 'Last sync failed: {error}',
  'options.lastSyncOk': 'Last synced: {time} · {count} notes',
  'options.statusPrefix': 'Status: {error}',

  // Options - Change Passphrase
  'options.rotateTitle': 'Change Encryption Passphrase',
  'options.rotateHint': 'Merges latest notes, re-encrypts with a fresh salt, and updates your cloud vault. Other devices will need the new passphrase on next sync.',
  'options.rotateCurrent': 'Current passphrase (leave blank if unlocked)',
  'options.rotateNew': 'New passphrase',
  'options.rotateConfirm': 'Confirm new passphrase',
  'options.rotateSubmit': 'Re-encrypt & Update',
  'options.rotateWorking': 'Re-encrypting...',
  'options.rotateMismatch': 'New passphrases do not match',
  'options.rotateTooShort': 'Passphrase must be at least 4 characters',
  'options.rotateNeedCurrent': 'Session is locked — enter your current passphrase first',
  'options.rotateSuccess': 'Passphrase updated and cloud vault re-encrypted',

  // Options - Biometric Unlock
  'options.bioTitle': 'Fingerprint Unlock',
  'options.bioSubOff': 'Unwrap session key via Touch ID / Windows Hello (passphrase never stored)',
  'options.bioSubOn': 'Fingerprint bound on this device · 1-click unlock ready',
  'options.bioEnableBtn': 'Enable',
  'options.bioUnlockBtn': 'Unlock with Fingerprint',
  'options.bioDisableBtn': 'Remove',
  'options.bioNeedUnlockFirst': 'Unlock your session with your passphrase first before enabling fingerprint unlock',
  'options.bioOpening': 'Opening fingerprint verification window...',
  'options.bioEnrolled': 'Fingerprint unlock enabled',
  'options.bioDisabled': 'Fingerprint unlock removed',
  'options.bioUnlocked': 'Fingerprint verified — session unlocked',

  // Options - Preferences & Backup
  'options.feedIndicatorTitle': 'Feed badges',
  'options.feedIndicatorSub': 'Show compact note tags next to noted users in timelines',
  'options.shortcutTitle': 'Quick note shortcut',
  'options.shortcutSub': 'Open editor directly on any X profile',
  'options.shortcutNotSet': 'Not set',
  'options.shortcutConfigBtn': 'Customize',
  'options.shortcutCopied': 'Opened Chrome shortcuts settings (chrome://extensions/shortcuts)',
  'options.languageTitle': 'Language',
  'options.languageSub': 'Follow browser locale or switch manually',
  'options.langAuto': 'Follow browser',
  'options.langZh': '简体中文',
  'options.langEn': 'English',
  'options.exportTitle': 'Export Backup',
  'options.exportSub': 'Plaintext JSON or encrypted snapshot',
  'options.exportPlainBtn': 'JSON',
  'options.exportEncBtn': 'Encrypted',
  'options.importTitle': 'Import & Restore',
  'options.importSub': 'Auto-detects plaintext and encrypted files',
  'options.importMerge': 'Merge by time',
  'options.importReplace': 'Replace local',
  'options.importChooseFile': 'Choose file',
  'options.footer': 'Local-first · Zero tracking · On-demand host permissions only',

  // Options - Toasts & Prompts
  'toast.savedLocal': 'Settings saved locally',
  'toast.prefUpdated': 'Display preference updated',
  'toast.lockPolicyUpdated': 'Lock policy updated (applies on next unlock)',
  'toast.needWebdavUrl': 'Enter WebDAV folder URL first',
  'toast.noHostPermission': 'Host permission denied — cannot connect',
  'toast.noSyncPermission': 'Grant host permission to run cloud sync',
  'toast.noGdrivePermission': 'googleapis.com permission is required for Google Drive',
  'toast.enterPassphrase': 'Enter your sync passphrase',
  'toast.clearedKey': 'Session key cleared from memory',
  'toast.exportedPlain': 'Plaintext JSON backup exported',
  'toast.exportedEnc': 'AES-256-GCM encrypted snapshot exported',
  'toast.promptExportPass': 'Enter passphrase to encrypt this backup file (not stored):',
  'toast.promptImportPass': 'Encrypted snapshot detected. Enter decryption passphrase:',
  'toast.importSuccess': 'Imported ({mode}): {count} active notes',
  'toast.importFail': 'Import failed: {error}',
  'toast.connectOk': 'Connection succeeded',
  'toast.gdriveConnected': 'Google Drive connected',
  'toast.gdriveDisconnected': 'Signed out of Google Drive',

  // Background / Sync messages
  'bg.noProvider': 'No cloud sync provider configured',
  'bg.lockedError': 'Sync locked: enter your passphrase to unlock this session',
  'bg.syncDone': 'Encrypted sync complete',
  'bg.upToDate': 'Already up to date',
  'bg.unlockedSynced': 'Unlocked and synced',
  'bg.sessionUnlocked': 'Session key unlocked',
  'bg.selectProvider': 'Select a cloud sync provider first',
  'bg.testOk': '{name} connection test succeeded',
  'bg.gdriveAuthOk': 'Google account signed in & authorized',
  'bg.gdriveDisconnected': 'Disconnected Google Drive',
  'bg.unknownRequest': 'Unknown request type',
  'bg.invalidPassphrase': 'Decryption failed: wrong passphrase or corrupted ciphertext',
  'bg.saltMismatch': 'Remote vault salt changed — re-enter passphrase to unlock',
  'bg.biometricNotConfigured': 'Fingerprint unlock is not configured on this device',
  'bg.biometricInvalidChallenge': 'Fingerprint verification expired or invalid — please retry',
  'bg.biometricDecryptFailed': 'Failed to unwrap vault key — unlock with your passphrase instead',
};

const DICTIONARIES: Record<ResolvedLanguage, Record<MessageKey, string>> = {
  zh_CN,
  en,
};

let activeLang: ResolvedLanguage = detectBrowserLanguage();

export function detectBrowserLanguage(): ResolvedLanguage {
  let raw = '';
  try {
    if (typeof chrome !== 'undefined' && chrome.i18n?.getUILanguage) {
      raw = chrome.i18n.getUILanguage();
    }
  } catch {
    // ignore outside extension
  }
  if (!raw && typeof navigator !== 'undefined') {
    raw = navigator.language || '';
  }
  return raw.toLowerCase().startsWith('zh') ? 'zh_CN' : 'en';
}

export function resolveLanguage(pref?: LanguagePreference): ResolvedLanguage {
  if (pref === 'zh_CN' || pref === 'en') return pref;
  return detectBrowserLanguage();
}

export function setActiveLanguage(pref?: LanguagePreference): ResolvedLanguage {
  activeLang = resolveLanguage(pref);
  if (typeof document !== 'undefined' && document.documentElement) {
    document.documentElement.lang = activeLang === 'zh_CN' ? 'zh-CN' : 'en';
  }
  return activeLang;
}

export function getActiveLanguage(): ResolvedLanguage {
  return activeLang;
}

export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  const dict = DICTIONARIES[activeLang] ?? en;
  let text: string = dict[key] ?? en[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      text = text.replaceAll(`{${k}}`, String(v));
    }
  }
  return text;
}

export function formatTimestamp(ts: number, includeSeconds = false): string {
  try {
    const locale = activeLang === 'zh_CN' ? 'zh-CN' : 'en-US';
    return new Intl.DateTimeFormat(locale, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      ...(includeSeconds ? { second: '2-digit' } : {}),
    }).format(new Date(ts));
  } catch {
    return '';
  }
}

export function applyDocumentI18n(root: ParentNode = document): void {
  root.querySelectorAll<HTMLElement>('[data-i18n]').forEach((el) => {
    const key = el.dataset.i18n as MessageKey | undefined;
    if (key) el.textContent = t(key);
  });
  root.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('[data-i18n-placeholder]').forEach((el) => {
    const key = el.dataset.i18nPlaceholder as MessageKey | undefined;
    if (key) el.placeholder = t(key);
  });
  root.querySelectorAll<HTMLElement>('[data-i18n-title]').forEach((el) => {
    const key = el.dataset.i18nTitle as MessageKey | undefined;
    if (key) el.title = t(key);
  });
  root.querySelectorAll<HTMLElement>('[data-i18n-aria]').forEach((el) => {
    const key = el.dataset.i18nAria as MessageKey | undefined;
    if (key) el.setAttribute('aria-label', t(key));
  });
}
