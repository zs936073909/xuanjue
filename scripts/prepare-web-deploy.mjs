#!/usr/bin/env node
// 生成 Trae FunctionWeb 网页端部署产物（含同源 /v1 反向代理桥）。
//
// 用法：node scripts/prepare-web-deploy.mjs [--webapp <dir>] [--out <dir>]
// 输出最后一行 JSON：{ ok, source_dir, execution_config, deploy_type, ... }
//
// 流程：
//   1. 调官方 prepare-static-function.mjs 生成标准 FunctionWeb 目录（保留官方 static_routes 网关配置、
//      build.sh / run.sh / package.json / static-routes.json 布局完全不变）；
//   2. 用仓库的 server/bridge-server.mjs 覆盖产物里的 server.mjs ——
//      它完整保留官方 HTML/静态路由逻辑，同时让同源 /v1/*、/health* 代理到 Render 后端，
//      解决网页版 AI 在同源路径上 404 / 405 与直连 Render 被 CORS 拦截的问题。
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function findSkillDir() {
  if (process.env.DEPLOY_SKILL_DIR && fs.existsSync(path.join(process.env.DEPLOY_SKILL_DIR, 'scripts/prepare-static-function.mjs'))) {
    return process.env.DEPLOY_SKILL_DIR;
  }
  const base = '/data/user/plugins/trae-remote-official/deployment';
  if (!fs.existsSync(base)) throw new Error('找不到 deployment 插件目录，可通过 DEPLOY_SKILL_DIR 指定');
  const versions = fs.readdirSync(base).filter(v => fs.existsSync(path.join(base, v, 'skills/deployment/scripts/prepare-static-function.mjs'))).sort();
  if (!versions.length) throw new Error('未找到 prepare-static-function.mjs');
  return path.join(base, versions[versions.length - 1], 'skills/deployment');
}

const args = process.argv.slice(2);
const argVal = (flag, def) => {
  const i = args.indexOf(flag);
  return i >= 0 && args[i + 1] ? args[i + 1] : def;
};
const webappDir = path.resolve(argVal('--webapp', path.join(ROOT, 'webapp')));
const stageRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'xj-web-stage-'));
const stageSrc = path.join(stageRoot, 'src');
fs.mkdirSync(stageSrc, { recursive: true });
fs.cpSync(webappDir, path.join(stageSrc, 'public'), { recursive: true });

const skillDir = findSkillDir();
const adapter = path.join(skillDir, 'scripts/prepare-static-function.mjs');
const stdout = execFileSync(process.execPath, [adapter, '--source-dir', stageSrc], { encoding: 'utf8' });
const result = JSON.parse(stdout.trim().split('\n').pop());
if (!result.ok) throw new Error('官方适配器执行失败：' + JSON.stringify(result));

const outDir = result.data.source_dir;
fs.copyFileSync(path.join(ROOT, 'server/bridge-server.mjs'), path.join(outDir, 'server.mjs'));

// 按 FunctionWeb 预部署产物校验要求：build.sh 末尾显式校验 dist 下入口与启动必读文件存在、run.sh 可执行
const buildPath = path.join(outDir, 'build.sh');
const buildSrc = fs.readFileSync(buildPath, 'utf8').trimEnd() + '\n' +
  'test -f dist/server.mjs\n' +
  'test -f dist/static-routes.json\n' +
  'test -f dist/html/index.html\n' +
  'test -x dist/run.sh\n';
fs.writeFileSync(buildPath, buildSrc, { mode: 0o755 });

const outArg = argVal('--out', '');
if (outArg) {
  const dest = path.resolve(outArg);
  fs.rmSync(dest, { recursive: true, force: true });
  fs.cpSync(outDir, dest, { recursive: true });
  console.log(JSON.stringify({ ok: true, source_dir: dest, execution_config: path.join(dest, 'execution-config.json'), deploy_type: 'function-web' }));
} else {
  console.log(JSON.stringify({ ok: true, source_dir: outDir, execution_config: path.join(outDir, 'execution-config.json'), deploy_type: 'function-web' }));
}
