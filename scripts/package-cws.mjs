import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const DIST = resolve(ROOT, 'dist');
const STAGE = resolve(ROOT, '.cws-stage');

// 1. Copy dist/ to temporary staging folder
rmSync(STAGE, { recursive: true, force: true });
mkdirSync(STAGE, { recursive: true });
cpSync(DIST, STAGE, { recursive: true });

// 2. Strip local development "key" field and bind official Chrome Web Store OAuth Client ID
const manifestPath = resolve(STAGE, 'manifest.json');
const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
const OUT_ZIP = resolve(ROOT, `XNotes-cws-upload-v${manifest.version}.zip`);
delete manifest.key;
if (manifest.oauth2) {
  manifest.oauth2.client_id =
    '9326190001-vlcrh958if5phst3kdrfmorbukgc0tl0.apps.googleusercontent.com';
}
writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

// 3. Zip contents directly at root (Chrome Web Store expects manifest.json at zip root)
rmSync(OUT_ZIP, { force: true });
execFileSync('zip', ['-r', '-X', OUT_ZIP, '.', '-x', '*.DS_Store'], {
  cwd: STAGE,
  stdio: 'inherit',
});

rmSync(STAGE, { recursive: true, force: true });
console.log(`[XNotes] Chrome Web Store upload package ready -> ${OUT_ZIP}`);
