import type { Redis } from 'ioredis';

import type { AuthRealm } from './env.js';
import type { FixedWindowRateLimitResult } from './rate-limit.js';

import { createHash, randomBytes, randomUUID } from 'node:crypto';

import { authConfig } from './env.js';
import { consumeFixedWindow } from './rate-limit.js';

/**
 * Redis 键设计（按 realm 隔离，前缀 mall:auth:{realm}:）：
 * - rt:{sha256(token)}        -> { userId, familyId, tokenVersion }，TTL = refresh TTL
 * - fam:{familyId}            -> SET<sha256(token)>，只保留当前有效的 token 哈希
 *                                （轮换时 SREM 旧哈希，避免集合无限增长）
 * - userfams:{userId}         -> SET<familyId>，用于「吊销该用户全部会话」
 * - rtused:{sha256(oldToken)} -> { familyId, rotatedAt }（rotatedAt 为 Redis 毫秒时间戳），
 *                                TTL = 旧 token 剩余有效期
 * - fail:{sha256(username)}   -> 登录尝试计数（原始 username 不做大小写归一），TTL 15 分钟
 * - rl:{login|register}:{sha256(ip)} -> 固定窗口请求计数，TTL 60 秒
 *
 * rtused 宽限期：旧 token 刚被轮换后的 REFRESH_REUSE_GRACE_MS 内重放，视为合法客户端的
 * 并发刷新（另一个请求已拿到新 token），只返回 reused-grace、不吊销会话族也不签发新 token；
 * 超过宽限期的重放则判定为令牌泄漏，原子吊销整个会话族。
 */

export const LOGIN_FAIL_WINDOW_SECONDS = 15 * 60;
export const MAX_LOGIN_FAILURES = 5;
export const AUTH_IP_RATE_WINDOW_SECONDS = 60;
/** 并发刷新宽限期（毫秒） */
export const REFRESH_REUSE_GRACE_MS = 10_000;

export interface IssuedRefreshToken {
  expiresIn: number;
  token: string;
}

/** 轮换成功的返回值 */
export interface RotatedRefreshToken {
  expiresIn: number;
  status: 'ok';
  token: string;
  tokenVersion: number;
  userId: string;
}

/**
 * 轮换结果：
 * - ok：旧 token 已作废并留复用标记，同族新 token 已签发；
 * - reused-grace：命中宽限期内的并发重放，会话族保持有效，不签发新 token；
 * - reused：命中宽限期外的重放，整个会话族已被吊销；
 * - invalid：未知 token 或数据损坏，无需吊销。
 */
export type RotateRefreshTokenResult =
  | RotatedRefreshToken
  | { status: 'invalid' }
  | { status: 'reused' }
  | { status: 'reused-grace' };

interface StoredRefreshToken {
  familyId: string;
  tokenVersion: number;
  userId: string;
}

function keyPrefix(realm: AuthRealm): string {
  return `mall:auth:${realm}:`;
}

function hashToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/**
 * 各脚本共享的 Lua 辅助函数（Lua 脚本之间不能互相调用，只能把公共片段拼进每个脚本）。
 * - nowMs：使用 Redis 服务器时间，避免多实例时钟偏差；
 * - parseUsed：解析 rtused 记录，兼容旧版纯 familyId 字符串（无时间戳视为已过宽限期）；
 * - revokeFamily：原子删除会话族全部 rt 键、fam 集合与 userfams 引用。
 */
const LUA_AUTH_HELPERS = `
local function nowMs()
  local t = redis.call('TIME')
  return tonumber(t[1]) * 1000 + math.floor(tonumber(t[2]) / 1000)
end

local function parseUsed(raw)
  local ok, decoded = pcall(cjson.decode, raw)
  if ok and type(decoded) == 'table' and type(decoded.familyId) == 'string' then
    local rotatedAt = decoded.rotatedAt
    if type(rotatedAt) ~= 'number' then rotatedAt = 0 end
    return decoded.familyId, rotatedAt
  end
  if type(raw) == 'string' and #raw > 0 and #raw <= 128 and raw:match('^[%w%-_]+$') then
    return raw, 0
  end
  return nil, nil
end

local function revokeFamily(prefix, familyId)
  local familyKey = prefix .. 'fam:' .. familyId
  local members = redis.call('SMEMBERS', familyKey)
  local userIds = {}
  for _, hash in ipairs(members) do
    local rtKey = prefix .. 'rt:' .. hash
    local raw = redis.call('GET', rtKey)
    if raw then
      local ok, stored = pcall(cjson.decode, raw)
      if ok and type(stored) == 'table' and type(stored.userId) == 'string' then
        userIds[stored.userId] = true
      end
    end
    redis.call('DEL', rtKey)
  end
  redis.call('DEL', familyKey)
  for userId in pairs(userIds) do
    redis.call('SREM', prefix .. 'userfams:' .. userId, familyId)
  end
  return #members
end
`;

/**
 * 原子轮换：读旧 rt -> 条件删除 -> 写 rtused（带 rotatedAt）-> 写新 rt -> 维护 fam/userfams。
 * 同一旧 token 的并发请求只会有一个得到 ok；其余在宽限期内得到 reused-grace。
 * 旧 token 不存在但 rtused 存在且已超过宽限期：在脚本内直接吊销整族并返回 reused。
 * KEYS[1]=rt:{oldHash}，KEYS[2]=rtused:{oldHash}；
 * ARGV = prefix, oldHash, newHash, refreshTtl, graceMs
 */
const ROTATE_REFRESH_TOKEN_SCRIPT = `
${LUA_AUTH_HELPERS}
local prefix = ARGV[1]
local oldHash = ARGV[2]
local newHash = ARGV[3]
local ttl = tonumber(ARGV[4])
local graceMs = tonumber(ARGV[5])
local oldKey = KEYS[1]
local usedKey = KEYS[2]

local raw = redis.call('GET', oldKey)
if not raw then
  local usedRaw = redis.call('GET', usedKey)
  if usedRaw then
    local usedFamily, rotatedAt = parseUsed(usedRaw)
    if usedFamily then
      if nowMs() - rotatedAt <= graceMs then
        return {'reused-grace'}
      end
      revokeFamily(prefix, usedFamily)
      return {'reused'}
    end
    redis.call('DEL', usedKey)
  end
  return {'invalid'}
end

local ok, stored = pcall(cjson.decode, raw)
if not ok or type(stored) ~= 'table' or type(stored.userId) ~= 'string' or type(stored.familyId) ~= 'string' then
  redis.call('DEL', oldKey)
  return {'invalid'}
end

local tokenVersion = stored.tokenVersion
if type(tokenVersion) ~= 'number' or tokenVersion < 0 then
  tokenVersion = 0
end
tokenVersion = math.floor(tokenVersion)

local remainingMs = redis.call('PTTL', oldKey)
if remainingMs == -1 then
  remainingMs = ttl * 1000
elseif remainingMs <= 0 then
  remainingMs = 1
end

redis.call('DEL', oldKey)
redis.call('SET', usedKey, cjson.encode({ familyId = stored.familyId, rotatedAt = nowMs() }), 'PX', remainingMs)
redis.call('SET', prefix .. 'rt:' .. newHash, cjson.encode({ userId = stored.userId, familyId = stored.familyId, tokenVersion = tokenVersion }), 'EX', ttl)
local familyKey = prefix .. 'fam:' .. stored.familyId
redis.call('SADD', familyKey, newHash)
redis.call('SREM', familyKey, oldHash)
redis.call('EXPIRE', familyKey, ttl)
local userKey = prefix .. 'userfams:' .. stored.userId
redis.call('SADD', userKey, stored.familyId)
redis.call('EXPIRE', userKey, ttl)
return {'ok', stored.userId, stored.familyId, tostring(tokenVersion), tostring(ttl)}
`;

/**
 * 原子登出/吊销：先按当前 rt 查会话族；若是已轮换的旧 token（rt 已删、rtused 仍在），
 * 按 rtused 找到同一会话族后吊销。KEYS[1]=rt:{hash}，KEYS[2]=rtused:{hash}，ARGV[1]=prefix
 */
const REVOKE_TOKEN_SCRIPT = `
${LUA_AUTH_HELPERS}
local prefix = ARGV[1]
local familyId = nil

local raw = redis.call('GET', KEYS[1])
if raw then
  local ok, stored = pcall(cjson.decode, raw)
  if ok and type(stored) == 'table' and type(stored.familyId) == 'string' then
    familyId = stored.familyId
  else
    redis.call('DEL', KEYS[1])
  end
end

if not familyId then
  local usedRaw = redis.call('GET', KEYS[2])
  if usedRaw then
    local usedFamily = parseUsed(usedRaw)
    if usedFamily then
      familyId = usedFamily
    else
      redis.call('DEL', KEYS[2])
    end
  end
end

if not familyId then
  return 0
end

return revokeFamily(prefix, familyId)
`;

/** 原子吊销指定会话族（幂等）；KEYS[1]=fam:{familyId}，ARGV[1]=prefix，ARGV[2]=familyId */
const REVOKE_FAMILY_SCRIPT = `
${LUA_AUTH_HELPERS}
return revokeFamily(ARGV[1], ARGV[2])
`;

/**
 * 原子吊销某用户全部会话：读取 userfams 后逐个吊销会话族，最后删除 userfams。
 * KEYS[1]=userfams:{userId}，ARGV[1]=prefix，ARGV[2]=userId
 */
const REVOKE_ALL_USER_SESSIONS_SCRIPT = `
${LUA_AUTH_HELPERS}
local prefix = ARGV[1]
local familyIds = redis.call('SMEMBERS', KEYS[1])
for _, familyId in ipairs(familyIds) do
  revokeFamily(prefix, familyId)
end
redis.call('DEL', KEYS[1])
return #familyIds
`;

/** 登录成功后签发新的 refresh token（开启一个新的会话族） */
export async function issueRefreshToken(
  redis: Pick<Redis, 'multi'>,
  realm: AuthRealm,
  userId: string,
  tokenVersion: number,
): Promise<IssuedRefreshToken> {
  const prefix = keyPrefix(realm);
  const ttl = authConfig[realm].refreshTtl;
  const token = randomBytes(32).toString('base64url');
  const hash = hashToken(token);
  const familyId = randomUUID();
  const record: StoredRefreshToken = { familyId, tokenVersion, userId };

  const multi = redis.multi();
  multi.set(`${prefix}rt:${hash}`, JSON.stringify(record), 'EX', ttl);
  multi.sadd(`${prefix}fam:${familyId}`, hash);
  multi.expire(`${prefix}fam:${familyId}`, ttl);
  multi.sadd(`${prefix}userfams:${userId}`, familyId);
  multi.expire(`${prefix}userfams:${userId}`, ttl);
  const results = await multi.exec();
  if (results === null) {
    throw new Error('Failed to issue refresh token: transaction aborted');
  }
  const failed = results.find(([error]) => error);
  if (failed?.[0]) {
    throw failed[0];
  }

  return { expiresIn: ttl, token };
}

/**
 * 把 Lua 表返回值归一化为可辨识结果；格式异常一律按 invalid 处理。
 * 导出供单测覆盖状态机映射。
 */
export function parseRotateResult(
  reply: unknown,
  newToken: string,
): RotateRefreshTokenResult {
  const parts = Array.isArray(reply) ? reply.map(String) : [];
  switch (parts[0]) {
    case 'reused': {
      return { status: 'reused' };
    }
    case 'reused-grace': {
      return { status: 'reused-grace' };
    }
    case 'ok': {
      const userId = parts[1];
      const tokenVersion = Number(parts[3]);
      const expiresIn = Number(parts[4]);
      if (
        userId &&
        Number.isSafeInteger(tokenVersion) &&
        tokenVersion >= 0 &&
        Number.isFinite(expiresIn) &&
        expiresIn > 0
      ) {
        return {
          expiresIn,
          status: 'ok',
          token: newToken,
          tokenVersion,
          userId,
        };
      }
      return { status: 'invalid' };
    }
    default: {
      return { status: 'invalid' };
    }
  }
}

/**
 * 轮换 refresh token（整个状态转换在单个 Lua 脚本内原子完成）。
 * 返回值见 RotateRefreshTokenResult。
 */
export async function rotateRefreshToken(
  redis: Pick<Redis, 'eval'>,
  realm: AuthRealm,
  oldToken: string,
): Promise<RotateRefreshTokenResult> {
  const prefix = keyPrefix(realm);
  const ttl = authConfig[realm].refreshTtl;
  const oldHash = hashToken(oldToken);
  const newToken = randomBytes(32).toString('base64url');
  const newHash = hashToken(newToken);

  const reply = await redis.eval(
    ROTATE_REFRESH_TOKEN_SCRIPT,
    2,
    `${prefix}rt:${oldHash}`,
    `${prefix}rtused:${oldHash}`,
    prefix,
    oldHash,
    newHash,
    String(ttl),
    String(REFRESH_REUSE_GRACE_MS),
  );

  return parseRotateResult(reply, newToken);
}

/**
 * 登出：吊销 token 所属会话族。
 * 当前有效 token 与已轮换的旧 token（命中 rtused）都能定位到同一会话族并原子吊销。
 */
export async function revokeRefreshToken(
  redis: Pick<Redis, 'eval'>,
  realm: AuthRealm,
  token: string,
): Promise<void> {
  const prefix = keyPrefix(realm);
  const hash = hashToken(token);
  await redis.eval(
    REVOKE_TOKEN_SCRIPT,
    2,
    `${prefix}rt:${hash}`,
    `${prefix}rtused:${hash}`,
    prefix,
  );
}

/** 原子吊销一个会话族（幂等）。 */
export async function revokeFamily(
  redis: Pick<Redis, 'eval'>,
  realm: AuthRealm,
  familyId: string,
): Promise<void> {
  const prefix = keyPrefix(realm);
  await redis.eval(
    REVOKE_FAMILY_SCRIPT,
    1,
    `${prefix}fam:${familyId}`,
    prefix,
    familyId,
  );
}

/** 吊销某用户的全部刷新会话（用于禁用账号、修改 password 等） */
export async function revokeAllUserSessions(
  redis: Pick<Redis, 'eval'>,
  realm: AuthRealm,
  userId: string,
): Promise<void> {
  const prefix = keyPrefix(realm);
  await redis.eval(
    REVOKE_ALL_USER_SESSIONS_SCRIPT,
    1,
    `${prefix}userfams:${userId}`,
    prefix,
    userId,
  );
}

/**
 * 登录失败计数的 Redis 键：对原始 username 做 sha256（不做大小写归一，
 * 与数据库精确匹配的账号语义一致，也避免用户名原样落在键名里）。
 */
export function loginAttemptKey(realm: AuthRealm, username: string): string {
  return `${keyPrefix(realm)}fail:${hashToken(username)}`;
}

/**
 * 原子预占一次登录尝试：INCR 与首次 EXPIRE（900 秒）在 Redis 内一体完成。
 * 返回本次尝试的序号；调用方在 DB 查询 / scrypt 之前调用，序号 > 5 才返回 429，
 * 从而消除「先查计数再自增」的竞态。登录成功后由 clearLoginFailures 清零，
 * 失败时本次预占即为失败记录，无需再次自增。
 */
export async function reserveLoginAttempt(
  redis: Pick<Redis, 'eval'>,
  realm: AuthRealm,
  username: string,
): Promise<number> {
  const { count } = await consumeFixedWindow(
    redis,
    loginAttemptKey(realm, username),
    MAX_LOGIN_FAILURES,
    LOGIN_FAIL_WINDOW_SECONDS,
  );
  return count;
}

export async function clearLoginFailures(
  redis: Pick<Redis, 'del'>,
  realm: AuthRealm,
  username: string,
): Promise<void> {
  await redis.del(loginAttemptKey(realm, username));
}

export type AuthIpRateAction = 'login' | 'register';

/** 按 IP 的限流键：区分 realm、动作（login/register），IP 以 sha256 存储 */
export function authIpRateLimitKey(
  realm: AuthRealm,
  action: AuthIpRateAction,
  ip: string,
): string {
  return `${keyPrefix(realm)}rl:${action}:${hashToken(ip)}`;
}

/**
 * 消费一次按 IP 的固定窗口限流（60 秒窗口，上限来自 env：
 * AUTH_LOGIN_IP_RATE_LIMIT_PER_MIN / AUTH_REGISTER_IP_RATE_LIMIT_PER_MIN）。
 * 必须在 DB 查询与 scrypt 之前调用；Redis 异常向上抛出（请求失败、不继续昂贵计算）。
 */
export async function consumeAuthIpRateLimit(
  redis: Pick<Redis, 'eval'>,
  realm: AuthRealm,
  action: AuthIpRateAction,
  ip: string,
): Promise<FixedWindowRateLimitResult> {
  const limit =
    action === 'login'
      ? authConfig.ipRateLimit.loginPerMinute
      : authConfig.ipRateLimit.registerPerMinute;
  return consumeFixedWindow(
    redis,
    authIpRateLimitKey(realm, action, ip),
    limit,
    AUTH_IP_RATE_WINDOW_SECONDS,
  );
}
