// 构建 Windows 便携版 EXE（electron-builder portable）
// 用法：cd desktop && npm install && npm run pack
import { build } from 'electron-builder';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const dir = path.dirname(fileURLToPath(import.meta.url));
await build({
  projectDir: dir,
  publish: 'never'
});
