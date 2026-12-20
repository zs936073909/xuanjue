// /v1/sync —— 云端快照同步（明文落库）
//
// 【2026-10 变更】站长决策：业务数据不再端到端加密，改为明文 JSON 落库，
// 以便站点管理员能直接查看与管理（客服 / 测试 / 违规处理）。
// 代价已在 App 内如实告知用户：数据库被拖库或平台侧人员都能看到内容。
// 同步协议不变：GET 拉取 → 本地合并 → PUT 推送（带 base_rev，落后则 409 需重拉）。
import { requireAuth } from '../lib/auth.js';
import { assertKind, SYNC_KINDS, assertJsonData } from '../lib/validate.js';
import { q, tx } from '../lib/db.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function registerSync(app) {
  app.addHook('preHandler', requireAuth);

  // 拉取：全量快照 + since 之后的增量操作
  app.get('/', async (req, reply) => {
    const kinds = SYNC_KINDS;
    const res = await q(
      `select kind, data, rev, updated_at
       from snapshots where user_id=$1`,
      [req.userId]
    );
    const byKind = {};
    for (const r of res.rows) {
      byKind[r.kind] = {
        data: r.data,
        rev: Number(r.rev),
        updated_at: r.updated_at
      };
    }
    // since 之后的增量操作日志（用于细粒度合并与审计）
    const sinceMs = Number(req.query.since || 0);
    if (!Number.isFinite(sinceMs) || sinceMs < 0) {
      return reply.code(400).send({ error: 'since_invalid' });
    }
    const ops = await q(
      `select id, kind, op, ts from ops where user_id=$1 and ts>to_timestamp($2) order by id`,
      [req.userId, sinceMs / 1000]
    );
    return reply.send({
      snapshots: kinds.map(k => ({ kind: k, ...(byKind[k] || { rev: 0 }) })),
      ops: ops.rows
    });
  });

  // 把设备名（或设备 id）解析成设备 id；找不到则该字段留空，不影响同步本身
  async function resolveDeviceId(req, raw) {
    if (!raw) return null;
    const s = String(raw).slice(0, 60);
    if (UUID_RE.test(s)) {
      const r = await q('select id from devices where user_id=$1 and id=$2', [req.userId, s]);
      return r.rows[0] ? r.rows[0].id : null;
    }
    const r = await q('select id from devices where user_id=$1 and device_name=$2', [req.userId, s]);
    if (!r.rowCount) return null;
    await q('update devices set last_sync_at=now() where id=$1', [r.rows[0].id]);
    return r.rows[0].id;
  }

  // 推送：乐观并发。client 带 base_rev，必须等于服务端现值（或 0 = 新建）
  //
  // 【并发安全】早期实现是「先 select rev 比对，再 insert…on conflict」两步，
  // 两步之间没有锁：两台设备带同一个 base_rev 同时推送，都能通过比对，
  // 后写静默覆盖前写，且两边都拿到「成功」——一份数据永久丢失，客户端收不到 409。
  // 现在把比对下推到同一条语句的 WHERE 里（Postgres 对冲突行取行锁），
  // 并与 ops 记账放进同一个事务：0 行返回即代表 rev 已被别人推进，按 409 处理。
  app.put('/:kind', async (req, reply) => {
    const kind = assertKind(req.params.kind);
    const data = assertJsonData(req.body?.data, 'data');
    const baseRev = Number(req.body?.base_rev || 0);
    if (!Number.isInteger(baseRev) || baseRev < 0) {
      return reply.code(400).send({ error: 'base_rev_invalid' });
    }
    const deviceId = await resolveDeviceId(req, req.query.device);

    const next = baseRev + 1;
    const applied = await tx(async (client) => {
      const r = await client.query(
        `insert into snapshots (user_id, kind, data, rev, updated_by)
         values ($1,$2,$3,$4,$5)
         on conflict (user_id, kind)
         do update set data=excluded.data,
                       rev=excluded.rev, updated_by=excluded.updated_by,
                       updated_at=now()
         where snapshots.rev = $6
         returning rev`,
        [req.userId, kind, JSON.stringify(data), next, deviceId, baseRev]
      );
      if (!r.rowCount) return false;
      await client.query(
        'insert into ops (user_id, device_id, kind, op) values ($1,$2,$3,$4)',
        [req.userId, deviceId, kind, JSON.stringify({ action: 'upsert', rev: next })]
      );
      return true;
    });

    if (!applied) {
      const cur = await q('select rev from snapshots where user_id=$1 and kind=$2', [
        req.userId,
        kind
      ]);
      const serverRev = cur.rows[0] ? Number(cur.rows[0].rev) : 0;
      return reply.code(409).send({ error: 'rev_conflict', server_rev: serverRev });
    }
    return reply.send({ kind, rev: next });
  });

  // 删除某类数据（如「清空云端案例」）
  app.delete('/:kind', async (req, reply) => {
    const kind = assertKind(req.params.kind);
    // 与推送同理：删除与 ops 记账同事务，避免「数据没了但没有删除记录」
    await tx(async (client) => {
      await client.query('delete from snapshots where user_id=$1 and kind=$2', [req.userId, kind]);
      await client.query('insert into ops (user_id, kind, op) values ($1,$2,$3)', [
        req.userId,
        kind,
        JSON.stringify({ action: 'delete' })
      ]);
    });
    return reply.send({ kind, deleted: true });
  });
}
