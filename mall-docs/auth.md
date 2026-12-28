# 认证与授权设计（系统用户 + 客户端用户）

> 适用仓库：`~/projects/mall`（apps/server：Hono + Drizzle/PostgreSQL + Redis；apps/admin：Vben Admin 5）
> 首次编写：2026-12-27

## 1. 方案概览

不引重量级认证框架（Better Auth / Keycloak 等后续项目变大再评估），基于 Hono 内置能力实现：

- **Access token**：短期 JWT（HS256），前端放 `Authorization: Bearer` 头。
- **Refresh token**：不透明随机串（32 字节），仅放 `HttpOnly; SameSite=Lax` Cookie；服务端 Redis 只存 SHA-256 哈希。
- 每次刷新轮换（rotation）由 Redis Lua 原子完成；旧 refresh token 在 10 秒并发宽限期内重放只返回 401 而不吊销新会话，超期重放则吊销整条会话族（family）；登出吊销当前会话族，且支持使用已轮换的旧 token 定位同一族。
- 两个隔离的认证域（realm）：`admin`（系统用户）与 `client`（客户端用户）。

## 2. 两个 realm 对照

|  | 系统用户 admin | 客户端用户 client |
| --- | --- | --- |
| 用户表 | `sys_user` | `client_user` |
| 角色/权限 | `sys_role`、`sys_permission`、`sys_user_role`、`sys_role_permission` | 暂无 |
| JWT 密钥 | `AUTH_ADMIN_JWT_SECRET` | `AUTH_CLIENT_JWT_SECRET`（必须不同） |
| Access TTL | `AUTH_ADMIN_ACCESS_TTL`，默认 900s（15 分钟） | `AUTH_CLIENT_ACCESS_TTL`，默认 1800s（30 分钟） |
| Refresh TTL | `AUTH_ADMIN_REFRESH_TTL`，默认 14 天 | `AUTH_CLIENT_REFRESH_TTL`，默认 30 天 |
| Refresh Cookie | `mall_admin_rt`，`Path=/api/auth` | `mall_client_rt`，`Path=/api/client/auth` |
| 路由前缀 | `/api/auth/*`、`/api/user/*` | `/api/client/auth/*`、`/api/client/user/*` |
| 登录方式 | 用户名 + password（账号由种子脚本或后续后台管理创建） | 用户名 + password，开放注册 |

JWT payload：`{ sub: userId, typ: 'admin' | 'client', ver: tokenVersion, iat, exp }`。`requireAuth(realm)`（`src/middleware/auth.ts`）校验签名、有效期、`typ`，并回查数据库确认用户存在、`status = 1`、`token_version === ver`。跨 realm 的 token 一律 401。Refresh 记录同样保存签发时的 `tokenVersion`，刷新时与用户当前版本不一致会吊销会话族并返回 401。

## 3. 令牌与 Cookie 细节

- password哈希：`node:crypto` 的 `scrypt`（N=16384, r=8, p=1, keylen=64, salt=16 字节），格式 `scrypt$N$r$p$salt$hash`，`timingSafeEqual` 比较；无原生依赖。
- 登录失败统一提示「用户名或password错误」；用户不存在时也执行一次 `hashPassword` 对齐耗时。
- 限流：`fail:{sha256(原始 username)}`（不做小写归一，避免大小写不同账号共用计数）在 DB 查询 / scrypt 之前以 Lua 原子预占，15 分钟窗口、第 6 次起返回 429；登录成功清零。另设按客户端 IP 的固定窗口限流：`rl:login:{sha256(ip)}` 默认 60 次/分钟，`rl:register:{sha256(ip)}` 默认 10 次/分钟，由 `AUTH_LOGIN_IP_RATE_LIMIT_PER_MIN` / `AUTH_REGISTER_IP_RATE_LIMIT_PER_MIN` 配置；Redis 故障时登录/注册 fail-closed。
- 客户端 IP：只有 `TRUST_PROXY_HOPS > 0` 时才解析 `X-Forwarded-For`，并按受信代理层数从右侧取值；直连部署默认使用 TCP 连接地址。`TRUST_PROXY_HOPS` 默认 0，不能盲目信任客户端可伪造的请求头。
- Cookie 属性：`HttpOnly`、`SameSite=Lax`、`Path` 限定在对应 auth 路由；生产环境默认加 `Secure`，只有显式 `AUTH_COOKIE_SECURE=false` 才关闭；非生产环境需显式 `AUTH_COOKIE_SECURE=true`。同源部署（`/api` 反向代理）下 Lax 可阻止跨站 POST 携带 Cookie。
- 状态码约定：
  - 成功：`{ code: 0, data, message: 'ok' }`
  - 失败：`{ code: <HTTP 状态码>, data: null, message }`，HTTP 状态码同步
  - access token 无效/过期 → **401**（触发 Vben 自动刷新）
  - 登录失败 → **403**（不能 401，否则会触发 Vben 刷新→登出链路）
  - 参数错误 400；重复用户名 409；限流 429

### Redis 键（前缀 `mall:auth:{realm}:`）

| 键 | 值 | 说明 |
| --- | --- | --- |
| `rt:{sha256(token)}` | `{ userId, familyId, tokenVersion }` | refresh token 哈希 → 归属与签发时的 token 版本，TTL = refresh TTL |
| `fam:{familyId}` | SET<sha256(token)> | 同一登录会话族，只保留当前有效 token 的哈希（轮换时 SREM 旧哈希） |
| `userfams:{userId}` | SET<familyId> | 用于吊销某用户全部会话 |
| `rtused:{sha256(oldToken)}` | `{ familyId, rotatedAt }` | 已轮换旧 token 的复用检测标记（TTL = 旧 token 剩余有效期）；`rotatedAt` 为 Redis 毫秒时间，10 秒内为重放宽限期 |
| `fail:{sha256(原始username)}` | 计数 | 登录尝试原子预占计数，15 分钟窗口 |
| `rl:{login\|register}:{sha256(ip)}` | 计数 | 登录 / 注册按 IP 的 60 秒固定窗口限流 |

刷新流程（`src/lib/token-store.ts` 的原子 Lua 脚本）：

1. `rt:{hash}` 存在 → 在同一脚本中删除旧键、写入带剩余 TTL 的 `rtused:{oldHash}`、签发同族新 token、`SADD` 新哈希并 `SREM` 旧哈希（family 集合只保留当前有效 token，避免无限增长），刷新 `fam`/`userfams` TTL；
2. `rt:{hash}` 不存在但 `rtused:{oldHash}` 存在且距 `rotatedAt` 不超过 10 秒 → 判定为并发刷新宽限，返回 `reused-grace`（路由返回 401 且不清 Cookie，不签发新 token、不吊销族）；
3. 命中 `rtused:{oldHash}` 且已超过宽限期 → 视为 token 泄露重放，在脚本内吊销整族并返回 `reused`；
4. 均不存在或数据损坏 → `invalid`。

登出：按当前 `rt` 或已轮换 token 的 `rtused` 定位同一 family，并原子删除族内全部 `rt:*`、`fam` 与 `userfams` 引用；Redis 异常时路由仍会清 Cookie。禁用账号 / 修改password时递增 `token_version`，access token 立即失效，refresh 也会因版本不匹配被拒绝；账号管理实现应同时调用 `revokeAllUserSessions(redis, realm, userId)`。

## 4. 接口契约

### 系统用户（对齐 apps/admin 现有前端）

- `POST /api/auth/login` `{ username, password }` → `{ code: 0, data: { accessToken } }` + `Set-Cookie: mall_admin_rt`
- `POST /api/auth/refresh`（Cookie）→ **裸 JSON 字符串**新 accessToken（Vben `baseRequestClient` 没有响应拦截器，`resp.data` 直接作为 token）；失败 401
- `POST /api/auth/logout`（Cookie）→ 清 Cookie 并吊销会话族
- `GET /api/auth/codes`（Bearer）→ `string[]` 权限码。Vben `hasAccessByCodes` 不支持 `*`，`super` 角色返回库中全部权限码
- `GET /api/user/info`（Bearer）→ `{ userId, username, realName, avatar, roles, homePath, desc, token }`（`desc`、`token` 为满足 Vben `UserInfo` 类型的占位字段）

权限中间件：`requireAuth('admin')` + `requirePermission('system:user:list')`（`src/middleware/permission.ts`，实时查库，后续有性能需要可加 Redis 缓存）。

种子数据（`src/db/seed.ts`，`pnpm -F @vben/server db:seed`，幂等）：

- 权限码：`system:user:{list,create,update,delete}`、`system:role:{list,create,update,delete}`、`system:permission:list`、`system:client-user:{list,create,update,delete}`
- 角色：`super`（全部权限）、`admin`（只读）
- 管理员：`SEED_ADMIN_USERNAME` / `SEED_ADMIN_PASSWORD`（开发默认 `admin` / `123456`），绑定 `super`

### 用户管理接口（`/api/system`，管理员 Bearer + 权限码）

- 系统用户：`GET /users`（keyword/status/role/page/pageSize）、`GET /users/:id`、`POST /users`（`username/password/realName?/avatar?/status?/roleIds`）、`PUT /users/:id`（`realName?/avatar?/status?/roleIds?/password?`，用户名不可改）、`DELETE /users/:id`；权限分别为 `system:user:list/create/update/delete`。
- 角色选项：`GET /roles/options` 返回全部角色 `{ id, code, name, status }`，需要 `system:user:list`。
- 客户端用户：`GET /client-users`（keyword/status/page/pageSize）、`GET /client-users/:id`、`POST /client-users`（`username/password/nickname?/avatar?/status?`）、`PUT /client-users/:id`（`nickname?/avatar?/status?/password?`，用户名不可改）、`DELETE /client-users/:id`；权限分别为 `system:client-user:list/create/update/delete`。
- 列表统一返回 `{ items, total, page, pageSize }`，响应字段白名单不包含口令哈希；用户名 `^[a-zA-Z0-9_]{3,32}$`、口令 8–64 位、分页 `pageSize ≤ 100`。
- 安全约束：不允许禁用/删除当前登录用户；不允许删除、禁用或降级最后一个启用的 `super` 管理员（409）；非 `super` 操作者不可创建/修改 `super` 用户或分配/移除 `super` 角色（403）。重复用户名返回 409，参数错误 400，不存在 404。
- 禁用用户、重置口令或删除用户时，后端在事务中递增 `token_version`，提交后尽力调用 `revokeAllUserSessions` 清理 refresh 会话；旧 access token 因版本/用户校验立即失效。`db:seed` 需重新执行以写入新增权限码。

### 客户端用户

- `POST /api/client/auth/register` `{ username, password, nickname? }`：用户名 `^[a-zA-Z0-9_]{3,32}$`，password 8–64 位，昵称 ≤ 32 字符；重复用户名 409
- `POST /api/client/auth/login` `{ username, password }` → `{ code: 0, data: { accessToken } }` + `Set-Cookie: mall_client_rt`
- `POST /api/client/auth/refresh`（Cookie）→ `{ code: 0, data: { accessToken } }`（客户端接口统一 envelope，供后续客户端应用对接）
- `POST /api/client/auth/logout`（Cookie）
- `GET /api/client/user/me`（Bearer）→ `{ id, username, nickname, avatar }`

## 5. 前端配置

- `apps/admin/src/preferences.ts`：`app.enableRefreshToken = true`（默认 false），启用 401 自动刷新；修改后需清本地缓存。
- `apps/admin/src/views/_core/authentication/login.vue`：已移除 mock 账号下拉与纯前端滑块验证码，仅保留用户名/password。
- `apps/admin/.env.production`：`VITE_GLOB_API_URL=/api`（同源反代；若前后端跨站部署需改为完整地址并处理 CORS credentials 与 `SameSite=None; Secure`）。
- 开发环境 Vite 代理：`/api` → `http://localhost:8080/api`（同源，Cookie 生效）。
- 动态路由 `meta.authority` 同时按用户角色与最新权限码匹配；`router/guard.ts` 在生成路由前重新拉取 `/api/auth/codes`，刷新页面后权限菜单立即生效。
- `AUTH_LOGIN_IP_RATE_LIMIT_PER_MIN` / `AUTH_REGISTER_IP_RATE_LIMIT_PER_MIN`：按客户端 IP 的登录 / 注册限流，默认 60 / 10。
- `TRUST_PROXY_HOPS`：可信代理层数，默认 0（不信任 `X-Forwarded-For`）；只有部署在可信反向代理之后才配置。
- `AUTH_COOKIE_SECURE`：生产默认开启 `Secure`，显式 `false` 才关闭。
- `ALLOW_INSECURE_DEV_SECRETS`：仅本地开发可显式设为 `true` 使用仓库占位密钥；生产环境忽略该开关并始终拒绝弱密钥。

## 6. 已知限制与后续扩展

- 客户端暂不支持手机号/邮箱/短信验证码/第三方登录，`client_user` 未建对应列，后续通过迁移新增即可。
- refresh token 目前仅 HttpOnly Cookie（浏览器应用）；若后续原生 App 需要，可在不破坏现有逻辑的前提下让刷新接口兼容请求体 `refreshToken`、登录响应按客户端类型返回 refreshToken。
- 系统用户与客户端用户的 CRUD 接口及管理端页面已提供；角色/权限本身的 CRUD 仍未提供（角色仅作为系统用户分配选项）。
- 无服务端验证码/异地登录提醒/审计日志，需要时再加。
- 生产部署务必覆盖 `AUTH_ADMIN_JWT_SECRET`、`AUTH_CLIENT_JWT_SECRET`（≥32 字符），确保 `NODE_ENV=production`（`pnpm -F @vben/server start` 已自动设置）；此时仓库占位/短 JWT 密钥始终拒绝，`ALLOW_INSECURE_DEV_SECRETS=true` 不能作为生产旁路。`AUTH_COOKIE_SECURE` 生产默认开启。生产执行 `db:seed` 必须显式提供 `SEED_ADMIN_PASSWORD`（8–128 且非仓库默认值）；启用 `SEED_CLIENT_USERNAME` 时同样要求显式 `SEED_CLIENT_PASSWORD`。

## 7. 手工验证速查

```bash
# 管理员登录（错误password应 403；连续 6 次 429）
curl -s -c /tmp/jar -X POST localhost:8080/api/auth/login -H 'Content-Type: application/json' -d '{"username":"admin","password":"123456"}'
curl -s -b /tmp/jar -X POST localhost:8080/api/auth/refresh        # 裸 JSON 字符串
curl -s -b /tmp/jar -X POST localhost:8080/api/auth/logout
# 客户端注册/登录
curl -s -X POST localhost:8080/api/client/auth/register -H 'Content-Type: application/json' -d '{"username":"alice","password":"12345678"}'
curl -s -c /tmp/jarc -X POST localhost:8080/api/client/auth/login -H 'Content-Type: application/json' -d '{"username":"alice","password":"12345678"}'
```
