// 启动期自动迁移 —— 让「部署即开箱即用」成立。
//
// 为什么要有这层：schema.sql 里的迁移（如阶跃星辰模型名换新、复位被误熔断的 Key）
// 需要真正跑在用户的库上才会生效。托管平台的 startCommand 只有 `node index.js`，
// 不会有人记得先执行 `npm run db:init` —— 于是「代码修好了，库里还是脏的」，
// 用户看到的还是「API 都填好了却一直调不通」。
//
// 所以：进程启动时把 schema.sql 整段幂等脚本跑一遍。
//   - 新库：建表 + 迁移一次到位，不需要任何人工命令；
//   - 老库：create table if not exists / alter … if exists / update 全部是幂等的，
//     只把该改的行改掉，其余数据一律不碰。
//
// 失败不阻断启动：数据库连不上或没有 DDL 权限时，记一条明确的错误日志，
// 服务照常起（表现与迁移前一致），避免「迁移失败 = 整个站打不开」。
import fs from 'node:fs';
import { pool } from './db.js';
import { encryptKey, aiKeyMasterReady } from './aikey.js';

const SCHEMA_URL = new URL('../schema.sql', import.meta.url);
// 咨询锁的固定 key：同一个库被多个实例同时启动时，只有一个实例在改表，
// 其余实例排队等待 —— 避免并发 DDL 撞锁或撞唯一约束。
const LOCK_KEY = 82746123;

/**
 * 跑一遍幂等 schema + 迁移。
 * @param {object} [log] Fastify 的 logger（可选）
 * @returns {Promise<{ok:boolean, reason?:string}>}
 */
export async function runStartupMigrations(log) {
  if (!process.env.DATABASE_URL) {
    log?.warn?.('未设置 DATABASE_URL，跳过启动期数据库迁移');
    return { ok: false, reason: 'no_database_url' };
  }
  const sql = fs.readFileSync(SCHEMA_URL, 'utf8');
  const client = await pool.connect();
  try {
    // 给锁等待与语句执行都设上限：避免某个旧实例持有咨询锁、或 Neon 冷启动极慢时，
    // 迁移无限等待导致端口迟迟不监听，最终整次部署被健康检查判失败、线上继续跑旧版本。
    await client.query("set lock_timeout = '15s'");
    await client.query("set statement_timeout = '180s'");
    // 会话级咨询锁：跨语句有效，能真正挡住并发启动（事务级锁在隐式事务里会立刻释放）
    await client.query('select pg_advisory_lock($1)', [LOCK_KEY]);
    try {
      // simple 协议整段发送：schema.sql 里的 DO $$ 块与多条 DDL 不能走参数化协议
      await client.query({ text: sql, simple: true });
      // schema.sql 只能做结构与纯 SQL 数据迁移；AES-256-GCM 必须在 JS 里做，所以密钥加密单独一步。
      // 放在同一把咨询锁内：多实例同时启动时只有第一个实例加密，不会出现两把 Key 互相覆盖密文。
      await migrateAiKeys(client, log);
    } finally {
      await client.query('select pg_advisory_unlock($1)', [LOCK_KEY]).catch(() => {});
    }
    return { ok: true };
  } finally {
    client.release();
  }
}

/**
 * 把模型池里仍以明文存放的 Key 加密（AES-256-GCM），完成后把 key_plain 置 NULL。
 * 主密钥缺失时不阻塞启动：旧行继续可用（路由会打一条警告），站长补上 AI_KEY_MASTER
 * 后下次启动自动加密 —— 迁移失败绝不能等于整站打不开。
 */
async function migrateAiKeys(client, log) {
  const r = await client.query(
    'select id, key_plain, key_cipher from ai_keys where key_plain is not null'
  );
  if (!r.rowCount) return;

  if (!aiKeyMasterReady()) {
    log?.error?.(
      { pending: r.rowCount },
      'AI_KEY_MASTER 未设置：模型池 Key 仍以明文存放。配置主密钥后重启即自动加密（任意随机口令即可，会自动 SHA-256 派生）'
    );
    return;
  }

  let encrypted = 0;
  let cleared = 0;
  for (const row of r.rows) {
    try {
      if (row.key_cipher) {
        // 已有密文（例如上次迁移写完密文但没来得及清明文）：直接清明文
        await client.query('update ai_keys set key_plain = null where id = $1', [row.id]);
        cleared++;
        continue;
      }
      const { cipher, nonce, tag } = encryptKey(row.key_plain);
      await client.query(
        'update ai_keys set key_cipher = $1, key_nonce = $2, key_tag = $3, key_plain = null where id = $4',
        [cipher, nonce, tag, row.id]
      );
      encrypted++;
    } catch (e) {
      log?.error?.({ id: row.id, err: e.message }, '加密模型池 Key 失败（该行仍为明文）');
    }
  }
  log?.info?.({ encrypted, cleared }, '模型池 Key 已加密落库（AES-256-GCM）');
}
