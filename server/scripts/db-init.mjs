// 初始化数据库 schema。
//
// 为什么不用 psql：托管平台（Render / Koyeb 等）的原生 Node 环境不保证有 psql 客户端，
// 而 schema.sql 里的 DO $$ 块与 ALTER 迁移又不能走参数化协议，
// 所以用 pg 的 simple query 协议整段发送 —— 本地和云端行为完全一致。
//
// 用法：DATABASE_URL=postgres://... node scripts/db-init.mjs
// 幂等：同一段脚本重复执行不会破坏已有数据（见 schema.sql 的 if not exists / add column if not exists）。
import fs from 'node:fs';
import pg from 'pg';

const DEFAULT_LOCAL = 'postgres://xuanjue:xuanjue@127.0.0.1:5432/xuanjue';
const url = process.env.DATABASE_URL || DEFAULT_LOCAL;
const sqlPath = new URL('../schema.sql', import.meta.url);

if (!process.env.DATABASE_URL) {
  console.info('[db:init] 未设置 DATABASE_URL，回落到本地默认库：' + DEFAULT_LOCAL);
}
// 打印目标时脱敏：只保留协议与主机，绝不把密码写进日志
const masked = url.replace(/\/\/([^:]+):[^@]+@/, '//$1:***@');
console.info('[db:init] 目标：' + masked);

const client = new pg.Client({
  connectionString: url,
  // 显式超时：否则数据库连不上时 pg 会一直等 TCP 超时，Render 的健康检查等不到端口监听，
  // 整个部署被判失败，线上继续跑旧版本（表现就是「发版不生效」）。
  connectionTimeoutMillis: 8000,
  query_timeout: 20000,
  statement_timeout: 20000
});
try {
  await client.connect();
  const sql = fs.readFileSync(sqlPath, 'utf8');
  await client.query({ text: sql, simple: true });
  const { rows } = await client.query(
    `select table_name from information_schema.tables
     where table_schema='public' order by table_name`
  );
  console.info('[db:init] 完成，public 表现有表：' + rows.map(r => r.table_name).join(', '));
} catch (err) {
  console.error('[db:init] 失败：' + err.message);
  if (/ssl|SSL|self.signed|certificate/i.test(err.message)) {
    console.error('[db:init] 像是 TLS 问题：托管 Postgres（Neon/Supabase 等）需要连接串带 ?sslmode=require');
  }
  // 默认「非致命」：数据库暂时不可用不应阻塞前端发版。
  // 静态页面与前端资源照常上线；依赖数据库的路由在运行期各自返回错误，等数据库恢复后自动可用。
  // 需要严格模式（迁移失败即拒绝启动）时设 DB_INIT_REQUIRED=1。
  if (process.env.DB_INIT_REQUIRED === '1') {
    process.exit(1);
  }
  console.error('[db:init] 已跳过（未设 DB_INIT_REQUIRED=1），服务将继续启动');
  process.exit(0);
} finally {
  await client.end().catch(() => {});
}
