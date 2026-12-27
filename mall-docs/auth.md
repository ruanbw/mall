# 认证与授权设计（系统用户 + 客户端用户）

> 适用仓库：`~/projects/mall`（apps/server：Hono + Drizzle/PostgreSQL + Redis；apps/admin：Vben Admin 5）
> 首次编写：2026-12-27

## 1. 方案概览

不引重量级认证框架（Better Auth / Keycloak 等后续项目变大再评估），基于 Hono 内置能力实现：

- **Access token**：短期 JWT（HS256），前端放 `Authorization: Bearer` 头。
- **Refresh token**：不透明随机串（32 字节），仅放 `HttpOnly; SameSite=Lax` Cookie；服务端 Redis 只存 SHA-256 哈希。
- 每次刷新轮换（rotation）；旧 refresh token 被重放时吊销整条会话族（family）；登出吊销当前会话族。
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

JWT payload：`{ sub: userId, typ: 'admin' | 'client', ver: tokenVersion, iat, exp }`。`requireAuth(realm)`（`src/middleware/auth.ts`）校验签名、有效期、`typ`，并回查数据库确认用户存在、`status = 1`、`token_version === ver`。跨 realm 的 token 一律 401。

## 3. 令牌与 Cookie 细节

- password哈希：`node:crypto` 的 `scrypt`（N=16384, r=8, p=1, keylen=64, salt=16 字节），格式 `scrypt$N$r$p$salt$hash`，`timingSafeEqual` 比较；无原生依赖。
- 登录失败统一提示「用户名或password错误」；用户不存在时也执行一次 `hashPassword` 对齐耗时。
- 限流：`mall:auth:{realm}:fail:{username小写}` 计数，15 分钟内失败 5 次后返回 429；登录成功清零。
- Cookie 属性：`HttpOnly`、`SameSite=Lax`、`Path` 限定在对应 auth 路由；生产 HTTPS 通过 `AUTH_COOKIE_SECURE=true` 加 `Secure`。同源部署（`/api` 反向代理）下 Lax 可阻止跨站 POST 携带 Cookie。
- 状态码约定：
  - 成功：`{ code: 0, data, message: 'ok' }`
  - 失败：`{ code: <HTTP 状态码>, data: null, message }`，HTTP 状态码同步
  - access token 无效/过期 → **401**（触发 Vben 自动刷新）
  - 登录失败 → **403**（不能 401，否则会触发 Vben 刷新→登出链路）
  - 参数错误 400；重复用户名 409；限流 429

### Redis 键（前缀 `mall:auth:{realm}:`）

| 键 | 值 | 说明 |
| --- | --- | --- |
| `rt:{sha256(token)}` | `{ userId, familyId }` | refresh token 哈希 → 归属，TTL = refresh TTL |
| `fam:{familyId}` | SET<sha256(token)> | 同一登录会话族（含轮换后的新 token） |
| `userfams:{userId}` | SET<familyId> | 用于吊销某用户全部会话 |
| `rtused:{sha256(oldToken)}` | `familyId` | 已轮换旧 token 的复用检测标记（TTL = 旧 token 剩余有效期） |
| `fail:{username}` | 计数 | 登录失败限流 |

刷新流程（`src/lib/token-store.ts`）：

1. `rt:{hash}` 存在 → 删除旧 hash 键、写入 `rtused:{oldHash}`、签发同族新 token 并返回；
2. `rt:{hash}` 不存在但 `rtused:{oldHash}` 存在 → 判定为重放，吊销整族，返回失败；
3. 均不存在 → 无效。

登出：删除当前 token 所属 family 的全部 `rt:*` 与会话族键。禁用账号 / 改password：递增 `sys_user.token_version`（或 `client_user.token_version`）使所有 access token 立即失效，并调用 `revokeAllUserSessions(redis, realm, userId)` 清理刷新会话。

## 4. 接口契约

### 系统用户（对齐 apps/admin 现有前端）

- `POST /api/auth/login` `{ username, password }` → `{ code: 0, data: { accessToken } }` + `Set-Cookie: mall_admin_rt`
- `POST /api/auth/refresh`（Cookie）→ **裸 JSON 字符串**新 accessToken（Vben `baseRequestClient` 没有响应拦截器，`resp.data` 直接作为 token）；失败 401
- `POST /api/auth/logout`（Cookie）→ 清 Cookie 并吊销会话族
- `GET /api/auth/codes`（Bearer）→ `string[]` 权限码。Vben `hasAccessByCodes` 不支持 `*`，`super` 角色返回库中全部权限码
- `GET /api/user/info`（Bearer）→ `{ userId, username, realName, avatar, roles, homePath, desc, token }`（`desc`、`token` 为满足 Vben `UserInfo` 类型的占位字段）

权限中间件：`requireAuth('admin')` + `requirePermission('system:user:list')`（`src/middleware/permission.ts`，实时查库，后续有性能需要可加 Redis 缓存）。

种子数据（`src/db/seed.ts`，`pnpm -F @vben/server db:seed`，幂等）：

- 权限码：`system:user:{list,create,update,delete}`、`system:role:{list,create,update,delete}`、`system:permission:list`
- 角色：`super`（全部权限）、`admin`（只读）
- 管理员：`SEED_ADMIN_USERNAME` / `SEED_ADMIN_PASSWORD`（开发默认 `admin` / `123456`），绑定 `super`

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

## 6. 已知限制与后续扩展

- 客户端暂不支持手机号/邮箱/短信验证码/第三方登录，`client_user` 未建对应列，后续通过迁移新增即可。
- refresh token 目前仅 HttpOnly Cookie（浏览器应用）；若后续原生 App 需要，可在不破坏现有逻辑的前提下让刷新接口兼容请求体 `refreshToken`、登录响应按客户端类型返回 refreshToken。
- 暂无管理员/角色/权限管理接口与界面，权限码表与中间件已就位，新建业务路由时直接组合 `requireAuth('admin')` + `requirePermission(code)`。
- 无服务端验证码/异地登录提醒/审计日志，需要时再加。
- 生产部署务必覆盖 `AUTH_ADMIN_JWT_SECRET`、`AUTH_CLIENT_JWT_SECRET`（≥32 字节），设置 `NODE_ENV=production`、`AUTH_COOKIE_SECURE=true`，并修改默认种子password。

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
