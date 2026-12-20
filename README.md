# XNotes — Private Notes for X (Twitter)

> **Local-first, end-to-end encrypted private notes for X / Twitter users — bound by permanent numeric user ID (`rest_id`), zero tracking, zero vendor backend.**
>
> 本地优先、端到端加密的 X / Twitter 私人备注 Chrome 插件：按永久数字用户 ID 绑定，改名不丢，零追踪、无厂商服务器。

[![Chrome Web Store](https://img.shields.io/badge/Chrome%20Web%20Store-Install-18181b?style=flat-square)](https://chromewebstore.google.com/detail/iaijciacfkcamckifkoanofgkhgjjpjm)
[![License: MITNC-1.0](https://img.shields.io/badge/License-MITNC--1.0-ff5500?style=flat-square)](./LICENSE)

<p align="center">
  <img src="./store-assets/screenshot-1-1280x800.png" alt="XNotes on X Profile — Permanent ID binding, 5 LED colors & keyboard workflow" width="100%" />
</p>

---

## Preview / 界面预览

<table>
  <tr>
    <td width="50%">
      <img src="./store-assets/screenshot-3-feed-hover.png" alt="Timeline badges and HoverCard note strip" />
      <br />
      <sub><strong>Timeline &amp; HoverCard</strong> — Compact dashed badges with 5 LED indicator colors right in your feed</sub>
    </td>
    <td width="50%">
      <img src="./store-assets/screenshot-2-1280x800.png" alt="Encrypted Cloud Sync and Instant Popup Search" />
      <br />
      <sub><strong>BYOC E2EE Sync &amp; Popup Search</strong> — Google Drive / WebDAV / S3 + Touch ID / Windows Hello</sub>
    </td>
  </tr>
</table>

---

## Features / 核心特性

- **Permanent User ID Binding (`rest_id`)**: Passively extracts X user IDs from X's own GraphQL traffic with React Fiber fallback. Notes survive `@handle` renames automatically and track former handles.
- **Minimalist Braun-Inspired UI**: Subtle dashed-border badges with 5 customizable LED indicator colors (`orange`, `green`, `blue`, `red`, `gray`), rendered inside Shadow DOM matching X's Lights Out, Dim, and Light themes.
- **Fast Keyboard Workflow**: Press `Alt+Shift+N` (customizable in `chrome://extensions/shortcuts`) on any X profile to open the editor, `Tab` to quick-insert the user's display name, and `Cmd/Ctrl+Enter` to save & close.
- **Bring Your Own Cloud (E2EE)**:
  - Encrypts your entire note vault locally with **PBKDF2-SHA256 (600,000 iterations) + AES-256-GCM + fresh 96-bit random IV** before upload.
  - Supports **Google Drive** (hidden `drive.appdata` folder), **WebDAV** (Nextcloud / Jianguoyun / Synology NAS / Alist), and **S3-compatible storage** (Cloudflare R2 / MinIO / AWS S3 / OSS — zero-SDK pure Web Crypto SigV4).
  - **Passphrase never stored on disk**: Derived session key stays in volatile `chrome.storage.session` RAM only. Supports passphrase rotation and optional **Touch ID / Windows Hello** hardware key wrapping via client-side WebAuthn PRF.
  - **Action-driven sync** (zero background polling) with Tombstone soft-delete & LWW conflict resolution.
- **Bilingual (`en` & `zh_CN`)**: Follows Chrome locale automatically or switches manually in Settings.
- **Minimal Permissions**: Only requests `x.com` / `twitter.com` statically; cloud sync host permissions are requested strictly on demand.

---

## Security Model / 端到端加密架构

1. **Zero Backend**: XNotes operates no backend servers and contains zero analytics, telemetry, or third-party SDKs.
2. **Client-Side Encryption**: Every sync compresses the JSON database (`gzip`) and encrypts it with `AES-256-GCM` using a fresh 96-bit IV. Your cloud storage only ever holds a single opaque ciphertext file (`xnotes.enc.json`).
3. **Passphrase Handling**: The plaintext passphrase is never written to `chrome.storage.local` or anywhere on disk. Only the derived 256-bit key lives in volatile `chrome.storage.session` until you lock or close Chrome.
4. **Hardware Fingerprint Unlock (Optional)**: Uses standard WebAuthn `prf` extension on platform authenticators (Touch ID / Windows Hello) to derive a local 256-bit hardware wrapping key (KEK) that encrypts the derived vault key locally.

---

## Build From Source / 本地构建与加载

```bash
pnpm install
pnpm typecheck
pnpm test
pnpm build
```

Load in Chrome:
1. Open `chrome://extensions/`
2. Enable **Developer mode**
3. Click **Load unpacked** and select the `dist/` directory

---

## Links

- **Chrome Web Store**: https://chromewebstore.google.com/detail/iaijciacfkcamckifkoanofgkhgjjpjm
- **Homepage & Privacy Policy**: https://xiaomaolu.github.io/xnotes-site/
- **License**: [MIT + NO CLAUDE (MITNC-1.0)](./LICENSE) covers original XNotes work. The bundled `Allo` font remains under OFL-1.1. Previously distributed MIT copies retain their original terms.
