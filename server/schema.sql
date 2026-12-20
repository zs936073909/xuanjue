-- 玄决云 · 初始化 schema
-- 纯令牌账号模式：用户凭一串自选「同步令牌」标识自己，服务端不存邮箱。
--
-- 【重要】2026-10 起改为**明文落库**（站长决策）：
--   原设计是零知识（客户端 AES-256-GCM 加密后上传，服务端只有密文）。
--   现在业务数据（案例/对话/生辰/重要事项）以明文 JSON 落库，
--   目的是让站点管理员能直接查看与管理用户数据（客服/测试/违规处理）。
--   代价：数据库被拖库或平台侧人员都能看到用户内容。**App 内的隐私文案已同步改为如实描述**，
--   不再声称零知识。若日后要恢复加密，需同时改客户端 cloud.js 与本表。

-- pgcrypto：PG13 起 gen_random_uuid() 已是内置函数，扩展建不出来也不影响使用。
-- 托管库的应用角色常常没有 CREATE EXTENSION 权限，而 simple 协议下整段是一个事务 ——
-- 一条扩展语句失败就会把整份 schema 一起回滚。这里吞掉权限错误，只留一条提示。
do $$
begin
  execute 'create extension if not exists "pgcrypto"';
exception when insufficient_privilege then
  raise notice 'pgcrypto: 当前角色无 CREATE EXTENSION 权限，跳过（PG13+ 的 gen_random_uuid 为内置函数，不影响使用）';
end $$;

-- 一次性迁移登记表：补救型迁移（改数据而非改结构）只该跑一次，
-- 否则管理员事后的手工调整会在下次部署时被无声覆盖（见文末「复位 suspect Key」）。
create table if not exists schema_migrations (
  id         text primary key,
  applied_at timestamptz not null default now()
);

create table if not exists users (
  id            uuid primary key default gen_random_uuid(),
  token_hash    text not null unique,        -- 同步令牌的 SHA-256 哈希（不可逆）
  token_prefix  text not null,               -- 令牌前 6 位，用于「找回」时确认账号存在
  -- 找回口令只存 SHA-256 哈希（与令牌同一套处理）。明文列 recovery_code 已于 2026-12 移除：
  -- 找回口令是「能换发新令牌」的最高凭证，明文落库等于拖库即接管全部账号。
  recovery_hash text,                        -- 找回口令 SHA-256，用于校验
  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz,
  -- 账号状态与按用户覆盖的 AI 限额（限额为 null 时走全局默认值）。
  -- 「谁是管理员」不在这里判断 —— 后台走独立的 admins 表（用户名密码），
  -- 避免两套真相。管理员要体验 App 全部功能时，用后台的「模拟登录」拿令牌即可。
  suspended     boolean not null default false,
  suspended_reason text,
  ai_daily_limit int,
  ai_rate_per_min int
);

-- 会话吊销水位：找回（令牌轮换）后，早于该时刻签发的 refresh 一律作废。
-- 为什么需要它：同步令牌轮换只让「旧令牌登不进来」，但已经签发出去的 refresh（30 天）
-- 仍然是有效凭证 —— 不加这道水位，捡到旧 refresh 的人照样能续期进账号，
-- 「找回 = 把账号抢回来」就只是半成品。access（15 分钟）不吊销，代价可接受。
create table if not exists token_revocations (
  user_id    uuid primary key references users(id) on delete cascade,
  revoked_at timestamptz not null default now()
);

create table if not exists devices (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references users(id) on delete cascade,
  device_name   text not null,
  platform      text,
  last_sync_at  timestamptz,
  unique (user_id, device_name)
);

create table if not exists snapshots (
  user_id       uuid not null references users(id) on delete cascade,
  kind          text not null,               -- cases | chats | profile | important
  data          jsonb not null,              -- 明文 JSON（站长决策：不再加密，供管理员查看）
  rev           bigint not null default 1,    -- 单调递增，冲突检测
  updated_at    timestamptz not null default now(),
  updated_by    uuid references devices(id) on delete set null,
  primary key (user_id, kind)
);

create table if not exists ops (
  id            bigserial primary key,
  user_id       uuid not null references users(id) on delete cascade,
  device_id     uuid references devices(id) on delete set null,
  kind          text not null,
  op            jsonb not null,
  ts            timestamptz not null default now()
);
create index if not exists ops_user_ts on ops(user_id, ts);

-- ============ 迁移：邮箱模式 → 令牌模式；密文模式 → 明文模式 ============
-- 幂等 ALTER：老库升级为新 schema；新库则 create table 已建好，此处基本为空操作。
-- 注意：create table if not exists 在表已存在时整句跳过，故新列必须显式 add column if not exists。
alter table users add column if not exists token_hash    text;
alter table users add column if not exists token_prefix  text;
alter table users add column if not exists recovery_hash text;
alter table users add column if not exists suspended     boolean not null default false;
alter table users add column if not exists suspended_reason text;
alter table users add column if not exists ai_daily_limit int;
alter table users add column if not exists ai_rate_per_min int;
-- 明文落库：老的 kdf_salt / recovery_blob 已无用（数据不再加密），一并清掉
alter table users drop column if exists kdf_salt;
alter table users drop column if exists recovery_blob;
-- 旧版唯一约束与列在新模式中无意义，移除以免阻塞 insert
alter table users drop constraint if exists users_email_key;
alter table users drop column if exists email;
alter table users drop column if exists pwd_hash;
drop index if exists users_email_idx;
-- 令牌哈希新唯一约束（老库可能已因 email unique 占位，这里幂等建立）
DO $$
begin
  if not exists (select 1 from pg_constraint where conname = 'users_token_hash_key') then
    begin
      alter table users add constraint users_token_hash_key unique (token_hash);
    exception when duplicate_object then null;
    end;
  end if;
end $$;

-- ============ 迁移：找回口令明文 → 只留哈希（2026-12） ============
-- 背景：早期版本把找回口令明文存进 users.recovery_code（"服务端可读，仅用于身份确认"）。
--   但找回口令能换发新令牌，等同账号最高凭证 —— 明文落库意味着拖库/备份泄露/平台侧人员
--   都能直接接管全部账号，也让"哈希校验"形同虚设。
-- 现在：只留 SHA-256（与令牌同一套 hashToken 实现：sha256(utf8) 的十六进制小写）。
--   存量明文就地转哈希后删列；admin 后台的用户搜索改为按哈希比对（见 routes/admin.js）。
-- sha256(bytea) 是 PG11+ 内置函数，不依赖 pgcrypto；convert_to 保证与 JS 的 utf8 编码一致。
do $$
begin
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'users' and column_name = 'recovery_code'
  ) then
    update users
       set recovery_hash = encode(sha256(convert_to(recovery_code, 'UTF8')), 'hex')
     where recovery_code is not null
       and recovery_code <> ''
       and (
         recovery_hash is null
         or recovery_hash <> encode(sha256(convert_to(recovery_code, 'UTF8')), 'hex')
       );
    alter table users drop column recovery_code;
  end if;
end $$;

-- 找回按前缀取候选：没有索引时是全表扫描，用户量上来后每次找回都扫全表。
create index if not exists users_token_prefix on users(token_prefix);

-- 快照：密文列 → 明文 JSON 列。老数据（密文）无法解开，直接丢弃列以免阻塞读写。
alter table snapshots add column if not exists data jsonb;
alter table snapshots drop column if exists ciphertext;
alter table snapshots drop column if exists nonce;

-- ============ AI 云代理（Key 上云） ============
-- 设计：Key 由站长自己提供，用户端无需自带 Key。
-- 保护措施：Key 以 AES-256-GCM 加密后落库（主密钥只在环境变量里），
-- 任何接口都不返回明文或密文，日志从不记录请求体；每日限次与每分钟限流双闸门。
create table if not exists ai_proxy_config (
  user_id    uuid primary key references users(id) on delete cascade,
  provider   text not null default 'custom',
  protocol   text not null default 'openai',   -- openai | anthropic
  base_url   text not null,
  model      text not null,
  key_cipher bytea not null,                   -- AES-256-GCM 密文
  key_nonce  bytea not null,                   -- 12 字节 GCM nonce
  key_tag    bytea not null,                   -- 16 字节 GCM tag
  updated_at timestamptz not null default now()
);

-- 每日限次计数：一行 = 一个用户一天，天然按天滚动，无需清理任务
create table if not exists ai_usage (
  user_id uuid not null references users(id) on delete cascade,
  day     date not null default current_date,
  count   int not null default 1,
  primary key (user_id, day)
);

-- 审计日志：谁（用户 / 管理员）对谁做了什么。
--   user_id   = 发起动作的普通用户（App 侧动作）
--   admin_id  = 发起动作的管理员（后台动作；外键在 admins 建好后补）
--   target_id = 动作作用的对象用户（管理员查看/封禁/代登某个用户时）
-- 为什么要拆三列：早期把「管理员 id 或目标用户 id」混塞进 user_id，
--   而 admins.id 并不在 users 表里 → 外键直接报错、整条审计被 .catch 静默吞掉，
--   后台其实一条审计都没留下。拆开后语义清楚，且外键都能成立。
-- 为什么 user_id/target_id 用 on delete set null 而不是 cascade：
--   删号后审计记录必须留存（否则「谁在什么时候被谁删了」无从追溯）。
create table if not exists audit_log (
  id            bigserial primary key,
  user_id       uuid references users(id) on delete set null,
  admin_id      uuid,
  target_id     uuid references users(id) on delete set null,
  action        text not null,
  ip            inet,
  ua            text,
  ts            timestamptz not null default now()
);
create index if not exists audit_log_user_ts on audit_log(user_id, ts desc);
-- 注意：target_id 的索引必须等下方 alter table 补列之后再建，否则老库这里会报
-- 「column target_id does not exist」并中断整段 schema（后续 ai_keys 迁移全没跑）。

-- ============ 管理员账号（独立用户名密码体系） ============
-- 与「同步令牌」是两套独立的体系：管理员进的是后台，用户进的是 App。
-- 密码用 scrypt 慢哈希 + 每账号随机 salt；失败计数 + 临时锁定，防爆破。
create table if not exists admins (
  id            uuid primary key default gen_random_uuid(),
  username      text not null unique,
  pwd_hash      text not null,
  pwd_salt      text not null,
  name          text,
  is_superadmin boolean not null default true,
  failed_count  int not null default 0,
  locked_until  timestamptz,
  created_at    timestamptz not null default now(),
  last_login_at timestamptz
);

-- ============ 迁移：audit_log 拆列 + 外键改 set null ============
alter table audit_log add column if not exists admin_id  uuid;
alter table audit_log add column if not exists target_id uuid;
do $$
begin
  -- 老库的 user_id 外键是 on delete cascade（删号连带删审计），换成 set null 保留痕迹
  if exists (select 1 from pg_constraint where conname = 'audit_log_user_id_fkey') then
    alter table audit_log drop constraint audit_log_user_id_fkey;
  end if;
  -- 清理历史孤儿行：早期把管理员 id 混塞进 user_id（不在 users 表里），
  -- 直接 add constraint 会外键校验失败并中断整段 schema，导致后续 ai_keys 加密列等迁移全部没跑。
  -- 能对上管理员表的迁到 admin_id，其余置空 —— 保留审计行，不丢痕迹。
  update audit_log a
     set admin_id = a.user_id, user_id = null
   where a.user_id is not null
     and not exists (select 1 from users u where u.id = a.user_id)
     and exists (select 1 from admins ad where ad.id = a.user_id);
  update audit_log a
     set user_id = null
   where a.user_id is not null
     and not exists (select 1 from users u where u.id = a.user_id);
  if not exists (select 1 from pg_constraint where conname = 'audit_log_user_id_setnull_fkey') then
    alter table audit_log
      add constraint audit_log_user_id_setnull_fkey
      foreign key (user_id) references users(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'audit_log_target_id_fkey') then
    alter table audit_log
      add constraint audit_log_target_id_fkey
      foreign key (target_id) references users(id) on delete set null;
  end if;
  if not exists (select 1 from pg_constraint where conname = 'audit_log_admin_id_fkey') then
    alter table audit_log
      add constraint audit_log_admin_id_fkey
      foreign key (admin_id) references admins(id) on delete set null;
  end if;
end $$;
create index if not exists audit_log_user_ts on audit_log(user_id, ts desc);
create index if not exists audit_log_target_ts on audit_log(target_id, ts desc);

-- ============ AI 模型池（多厂商 / 多模型 / 多 Key / 难度分级路由） ============
-- 站长诉求：「多个厂商换着来，不同模型也会换」「按问题难易程度调用同一厂商的不同档位模型」。
-- 所以把「一个 Key 一个模型」升级为三层：
--   厂商(provider) → 档位模型(model) → Key(key)
-- 路由顺序：按问题难度定 tier → 在同 tier 的启用模型里按 priority 选 → 轮询该厂商的可用 Key。
-- 任一环节失败自动降档/换厂商，直到全部试过才报错。

create table if not exists ai_providers (
  id          uuid primary key default gen_random_uuid(),
  slug        text not null unique,          -- modelscope | stepfun | internlm | relay | ...
  name        text not null,                 -- 显示名（魔搭社区 / 阶跃星辰 / 书生 / 中转站）
  protocol    text not null default 'openai', -- openai | anthropic
  base_url    text not null,
  enabled     boolean not null default true,
  note        text,
  created_at  timestamptz not null default now()
);

-- tier: easy(简单问答/二选一) / mid(常规) / hard(复合、长期趋势、深度推理)
create table if not exists ai_models (
  id           uuid primary key default gen_random_uuid(),
  provider_id  uuid not null references ai_providers(id) on delete cascade,
  model        text not null,                -- 送进请求体的模型名
  display_name text,
  tier         text not null default 'mid' check (tier in ('easy','mid','hard')),
  priority     int not null default 100,     -- 同 tier 内越小越优先
  enabled      boolean not null default true,
  created_at   timestamptz not null default now(),
  unique (provider_id, model)
);

-- Key 加密落库（AES-256-GCM，主密钥只在 AI_KEY_MASTER 环境变量里）。
-- 【2026-12 变更】原先 key_plain 明文落库，理由是「与用户数据一致、后台要能看全文」。
--   但这两者不是一回事：用户数据明文是站长明确的产品决策，而模型池 Key 是**站长自己的钱**，
--   明文落库意味着拖库/备份泄露/平台侧人员都能直接拿去刷额度。
--   现在与用户自带 Key（ai_proxy_config）同一套：key_cipher + key_nonce(12) + key_tag(16)。
--   存量明文由 lib/migrate.js 在启动期加密后把 key_plain 置 NULL（SQL 侧做不到 AES-GCM）。
--   key_plain 保留为可空兼容列：主密钥缺失时迁移会跳过，路由仍能读旧行（并打警告），
--   等站长补上 AI_KEY_MASTER 后下次启动即自动加密。
-- 后台要「看全文」走 POST /ai/keys/:id/reveal（需二次输入管理员口令 + 审计留痕）。
create table if not exists ai_keys (
  id          uuid primary key default gen_random_uuid(),
  provider_id uuid not null references ai_providers(id) on delete cascade,
  label       text,
  key_plain   text,                           -- 迁移期兼容列，加密完成后为 NULL
  key_cipher  bytea,                          -- AES-256-GCM 密文
  key_nonce   bytea,                          -- 12 字节 GCM nonce
  key_tag     bytea,                          -- 16 字节 GCM tag
  status      text not null default 'active' check (status in ('active','disabled','suspect')),
  fails       int not null default 0,        -- 连续失败计数，超过阈值自动标 suspect
  last_ok_at  timestamptz,
  last_fail_at timestamptz,
  created_at  timestamptz not null default now()
);
-- 老库升级：补三列 + 去掉 key_plain 的 NOT NULL（否则加密后置 NULL 会失败）
alter table ai_keys add column if not exists key_plain  text;
alter table ai_keys alter column key_plain drop not null;
alter table ai_keys add column if not exists key_cipher bytea;
alter table ai_keys add column if not exists key_nonce  bytea;
alter table ai_keys add column if not exists key_tag    bytea;
create index if not exists ai_keys_provider on ai_keys(provider_id, status);

-- 路由决策留痕：哪次提问、多难、选了哪个厂商哪个模型哪把 Key、结果如何。
-- 只记元信息（问题长度、耗时、状态），**不记提问内容本身**，避免把用户私事写进日志表。
create table if not exists ai_routing_log (
  id           bigserial primary key,
  user_id      uuid references users(id) on delete cascade,
  tier         text not null,
  scene        text,                        -- 场景：realtime | lifetime | classics | daily | decision | admin_test（老客户端为 null）
  provider_slug text,
  model        text,
  key_id       uuid references ai_keys(id) on delete set null,
  status       text not null,                -- ok | upstream_error | rate_limited | ...
  latency_ms   int,
  chars_in     int,
  chars_out    int,
  ts           timestamptz not null default now()
);
-- 迁移：2026-10 增加 scene 列（场景化路由留痕）。老库 upgrade 走这里，新库上面已建好。
alter table ai_routing_log add column if not exists scene text;
create index if not exists ai_routing_log_ts on ai_routing_log(ts desc);
create index if not exists ai_routing_log_user on ai_routing_log(user_id, ts desc);

-- ============ 迁移：阶跃星辰模型名换新 + 复位被误熔断的 Key ============
-- 背景（2026-10）：
--   阶跃星辰下线了 step-1-* / step-2-16k，库里若还留着这些旧模型名，上游会回
--   404 model not found。此前 404 被归类成「Key 坏了」，连续 3 次就把 Key 标成
--   suspect 并退出候选池 —— 于是「API 都填好了却永远调不通」。
--   现在 404 不再算 Key 的错（见 server/lib/airouter.js 的 classifyUpstream），
--   这里再把库里残留的旧模型行就地改成现行名，并把被误伤熔断的 Key 复位。
--
-- 为什么用 UPDATE 而不是删表重建：管理员可能已手工调过 tier/priority，
--   只换 model 名、保留其余配置，改完立刻生效，不需要站长再点一次「导入预设」。

-- 1) 若同一厂商下已经有现行名，旧名行直接删掉（现行名那行才是要用的，保留它）
--    —— 先做这步，后面的改名才不会撞 ai_models 的唯一约束 (provider_id, model)。
delete from ai_models m
  using ai_models t, ai_providers p
 where p.id = m.provider_id
   and p.slug = 'stepfun'
   and t.provider_id = m.provider_id
   and t.model = case m.model
         when 'step-1-8k'   then 'step-3.5-flash'
         when 'step-1-32k'  then 'step-3.5-flash'
         when 'step-1-128k' then 'step-3.5-flash'
         when 'step-2-16k'  then 'step-5-preview'
       end
   and m.model in ('step-1-8k','step-1-32k','step-1-128k','step-2-16k');

-- 2) 旧名有四个（三个 step-1-* 都要映到同一个 step-3.5-flash），按目标名去重：
--    每个目标名只留第一行，其余删掉，留下的那行等下改名。
with ranked as (
  select m.id,
         row_number() over (
           partition by m.provider_id,
             case m.model
               when 'step-1-8k'   then 'step-3.5-flash'
               when 'step-1-32k'  then 'step-3.5-flash'
               when 'step-1-128k' then 'step-3.5-flash'
               when 'step-2-16k'  then 'step-5-preview'
             end
           order by m.model
         ) as rn
    from ai_models m
    join ai_providers p on p.id = m.provider_id
   where p.slug = 'stepfun'
     and m.model in ('step-1-8k','step-1-32k','step-1-128k','step-2-16k')
)
delete from ai_models m
  using ranked r
 where m.id = r.id
   and r.rn > 1;

-- 3) 旧模型名 → 现行名（只动阶跃星辰这一家；其余配置 tier/priority 原样保留）
--    映射：step-1-8k/32k/128k → step-3.5-flash（easy 档）、step-2-16k → step-5-preview（hard 档）
update ai_models m
   set model = case m.model
         when 'step-1-8k'   then 'step-3.5-flash'
         when 'step-1-32k'  then 'step-3.5-flash'
         when 'step-1-128k' then 'step-3.5-flash'
         when 'step-2-16k'  then 'step-5-preview'
       end,
       display_name = case m.model
         when 'step-1-8k'   then 'Step-3.5 Flash'
         when 'step-1-32k'  then 'Step-3.5 Flash'
         when 'step-1-128k' then 'Step-3.5 Flash'
         when 'step-2-16k'  then 'Step-5 Preview'
       end,
       tier = case m.model
         when 'step-1-8k'   then 'easy'
         when 'step-1-32k'  then 'easy'
         when 'step-1-128k' then 'easy'
         when 'step-2-16k'  then 'hard'
       end
  from ai_providers p
 where p.id = m.provider_id
   and p.slug = 'stepfun'
   and m.model in ('step-1-8k','step-1-32k','step-1-128k','step-2-16k');

-- 4) 补齐阶跃星辰缺失的现行模型（没配这家就跳过；已存在的不动）
insert into ai_models (provider_id, model, display_name, tier, priority, enabled)
select p.id, v.model, v.display_name, v.tier, 20, true
  from ai_providers p
  join (values
    ('step-3.5-flash', 'Step-3.5 Flash', 'easy'),
    ('step-3.7-flash', 'Step-3.7 Flash', 'mid'),
    ('step-5-preview','Step-5 Preview','hard')
  ) as v(model, display_name, tier) on true
 where p.slug = 'stepfun'
   and not exists (
     select 1 from ai_models m2 where m2.provider_id = p.id and m2.model = v.model
   );

-- 5) 复位被误熔断的 Key：404/429/5xx 都不是 Key 的错（已在路由层修正判定），
--    库里那些被旧逻辑打成 suspect 的 Key 恢复为 active，fails 清零。
--    只复位「自动熔断」的 suspect，不动管理员手工停用的 disabled。
-- 【2026-12】改为带版本号的一次性迁移：这段是"补救动作"而不是结构定义，
--    每次启动都跑一遍的话，日后管理员**故意**把某把 Key 标成 suspect（比如怀疑泄露、
--    想先停用观察）会在下次部署时被无声复活。补救只该发生一次。
do $$
begin
  if not exists (select 1 from schema_migrations where id = '2026-10_reset_suspect_keys') then
    update ai_keys set status = 'active', fails = 0 where status = 'suspect';
    insert into schema_migrations (id) values ('2026-10_reset_suspect_keys');
  end if;
end $$;
