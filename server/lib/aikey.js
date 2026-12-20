// AI Key 加密存储（AES-256-GCM）
//
// 威胁模型：数据库被拖库 / 备份泄露 / SQL 注入读到行 —— 都不能还原出 API Key。
// 主密钥 AI_KEY_MASTER 只存在于服务端环境变量，不落库、不进日志、不进任何接口响应。
//
// 落库形态：key_cipher + key_nonce(12) + key_tag(16)。每次保存都重新取随机 nonce，
// 故同一把 Key 两次加密的密文不同，无法用密文比对判断「Key 是否变更过」。
import crypto from 'node:crypto';

const ALGO = 'aes-256-gcm';
const NONCE_LEN = 12;
const TAG_LEN = 16;

function masterKey() {
  const raw = (process.env.AI_KEY_MASTER || '').trim();
  if (!raw) throw new Error('AI_KEY_MASTER 未设置，无法加密保存 API Key');
  // 1) 64 位 hex：最明确的 32 字节写法
  if (/^[0-9a-f]{64}$/i.test(raw)) return Buffer.from(raw, 'hex');
  // 2) base64 恰好解出 32 字节：老部署沿用的写法
  //    Node 的 base64 解码很宽松（任意字符串都能解出字节），所以只有长度恰好 32 才算数，
  //    否则像 Render 的 generateValue 随机串会被解成 48 字节而报错。
  const b64 = Buffer.from(raw, 'base64');
  if (b64.length === 32) return b64;
  // 3) 任意口令 → SHA-256 确定派生 32 字节。
  //    Render 的 generateValue 生成的是随机字母数字串（既非 hex 也非 32 字节 base64），
  //    按老逻辑会直接报错 → 后台存 Key 全部 503、启动期迁移也加密不了。
  //    派生是确定性的：同一个 env 值永远得到同一把主密钥，重启/多实例都一致。
  return crypto.createHash('sha256').update(raw, 'utf8').digest();
}

/**
 * 加密 API Key
 * @returns {{cipher:Buffer, nonce:Buffer, tag:Buffer}}
 */
export function encryptKey(plain) {
  const s = typeof plain === 'string' ? plain : '';
  if (!s) throw new Error('api_key_empty');
  const nonce = crypto.randomBytes(NONCE_LEN);
  const c = crypto.createCipheriv(ALGO, masterKey(), nonce);
  const cipher = Buffer.concat([c.update(s, 'utf8'), c.final()]);
  return { cipher, nonce, tag: c.getAuthTag() };
}

/** 解密 API Key（主密钥不匹配或密文被篡改时返回 null，由调用方按 400 处理） */
export function decryptKey(cipher, nonce, tag) {
  try {
    const d = crypto.createDecipheriv(ALGO, masterKey(), nonce);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(cipher), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

/**
 * 从一行 ai_keys / ai_proxy_config 记录里取出 Key 明文。
 * 优先用密文三件套；只有「还没被启动期迁移加密」的旧行才回落到 key_plain。
 * 都取不到返回 null —— 调用方必须跳过这把 Key（而不是把 null 当 Bearer 发出去）。
 */
export function decryptKeyRow(row) {
  if (!row) return null;
  if (row.key_cipher && row.key_nonce && row.key_tag) {
    const k = decryptKey(row.key_cipher, row.key_nonce, row.key_tag);
    if (k) return k;
    // 密文存在却解不开 = 主密钥被换过或行被外部改动：不要回落到明文列（那可能是更旧的错值）
    return null;
  }
  return row.key_plain ? String(row.key_plain) : null;
}

/** 主密钥是否可用（ preflight / 启动提示用 ） */
export function aiKeyMasterReady() {
  try {
    masterKey();
    return true;
  } catch {
    return false;
  }
}

/** 对外只给「能确认是这把 Key，但推不回 Key」的尾号提示 */
export function keyHint(plain) {
  const s = String(plain || '');
  if (!s) return '';
  return s.length > 4 ? '****' + s.slice(-4) : '****';
}
