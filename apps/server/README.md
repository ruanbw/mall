# @vben/server

Mall 后端服务，基于 [Hono](https://hono.dev)。

## 开发

```bash
pnpm -F @vben/server dev
```

默认监听 `http://localhost:8080`（端口可在 `apps/server/.env` 中通过 `PORT` 修改），与 `apps/admin` 的 `/api` 代理地址保持一致。

## 环境变量

见 `apps/server/.env`：

- `PORT`：监听端口，默认 `8080`
- `DATABASE_URL`：PostgreSQL 连接串
- `REDIS_URL`：Redis 连接串
- `AUTH_ADMIN_JWT_SECRET` / `AUTH_CLIENT_JWT_SECRET`：系统用户 / 客户端用户的 JWT 签名密钥，必须互不相同且长度 ≥ 32；`.env` 中是随仓库提交的开发占位值，`NODE_ENV=production` 下未替换会拒绝启动
- `AUTH_ADMIN_ACCESS_TTL` / `AUTH_ADMIN_REFRESH_TTL`：系统用户 access / refresh 有效期（秒），默认 `900` / `1209600`
- `AUTH_CLIENT_ACCESS_TTL` / `AUTH_CLIENT_REFRESH_TTL`：客户端用户 access / refresh 有效期（秒），默认 `1800` / `2592000`
- `AUTH_COOKIE_SECURE`：HTTPS 部署时设为 `true`（refresh Cookie 增加 `Secure`）
- `SEED_ADMIN_USERNAME` / `SEED_ADMIN_PASSWORD`：`db:seed` 创建的管理员账号（默认 `admin` / `123456`）
- `SEED_CLIENT_USERNAME` / `SEED_CLIENT_PASSWORD`：`db:seed` 创建的演示客户端用户（留空则不创建）

## 数据库（Drizzle ORM + PostgreSQL）

表结构定义在 `src/db/schema.ts`，迁移文件输出到 `drizzle/`：

```bash
pnpm -F @vben/server db:generate   # 根据 schema 生成迁移 SQL
pnpm -F @vben/server db:migrate    # 执行迁移
pnpm -F @vben/server db:seed       # 写入权限、角色与种子账号（幂等）
pnpm -F @vben/server db:push       # 本地原型阶段直接同步（勿用于生产）
pnpm -F @vben/server db:studio     # 打开 Drizzle Studio
```

## 认证与授权

两个相互隔离的认证域：`admin`（系统用户）与 `client`（客户端用户）。

|  | 系统用户 | 客户端用户 |
| --- | --- | --- |
| 用户表 | `sys_user` | `client_user` |
| JWT 密钥 | `AUTH_ADMIN_JWT_SECRET` | `AUTH_CLIENT_JWT_SECRET` |
| 角色/权限 | `sys_role` / `sys_permission` / `sys_user_role` / `sys_role_permission` | 暂无（后续扩展） |
| Access token | JWT，`Authorization: Bearer`，默认 15 分钟 | JWT，`Authorization: Bearer`，默认 30 分钟 |
| Refresh token | Cookie `mall_admin_rt`（`HttpOnly; SameSite=Lax; Path=/api/auth`） | Cookie `mall_client_rt`（`HttpOnly; SameSite=Lax; Path=/api/client/auth`） |

- Access token：JWT（HS256），payload `{ sub, typ: 'admin' | 'client', ver: tokenVersion, iat, exp }`。鉴权中间件 `requireAuth(realm)` 校验签名、有效期、`typ`，并回查数据库确认用户存在、已启用且 `token_version` 与 `ver` 一致。
- Refresh token：32 字节随机串，服务端仅在 Redis 存 SHA-256 哈希（键前缀 `mall:auth:{realm}:`）。每次刷新轮换，旧 token 被重放时吊销整条会话族；登出吊销当前会话族。禁用账号或修改password时递增 `token_version`，并调用 `revokeAllUserSessions` 清理 Redis 会话。
- password：`node:crypto` 的 `scrypt` + 随机盐（`src/lib/password.ts`），存储格式 `scrypt$N$r$p$salt$hash`。
- 登录失败限流：同一用户名 15 分钟内连续失败 5 次后返回 429。
- 响应格式：成功 `{ code: 0, data, message: 'ok' }`；失败 `{ code: <HTTP 状态码>, data: null, message }` 且 HTTP 状态码同步。**登录失败返回 403**（不能返回 401，否则会触发 Vben 前端的自动刷新/登出链路）；access token 无效或过期返回 401。
- 权限校验：业务路由可用 `requireAuth('admin')` + `requirePermission('system:user:list')`（`src/middleware/permission.ts`）。

### 系统用户接口

- `POST /api/auth/login`：`{ username, password }` → 下发 `mall_admin_rt` Cookie，返回 `{ code: 0, data: { accessToken } }`
- `POST /api/auth/refresh`：读 Cookie 轮换 refresh token；成功**直接返回新 accessToken 的 JSON 字符串**（Vben `baseRequestClient` 约定，不包 `{ code, data }`），失败 401
- `POST /api/auth/logout`：吊销当前会话族并清除 Cookie
- `GET /api/auth/codes`：Bearer 鉴权，返回权限码 `string[]`（Vben 前端 `hasAccessByCodes` 不支持 `*` 通配，`super` 角色返回全部权限码）
- `GET /api/user/info`：Bearer 鉴权，返回 Vben `UserInfo`（`userId`、`username`、`realName`、`avatar`、`roles`、`homePath`、`desc`、`token`）

### 客户端用户接口

- `POST /api/client/auth/register`：`{ username, password, nickname? }`（用户名 3–32 位字母/数字/下划线，password 8–64 位；重复用户名返回 409）
- `POST /api/client/auth/login`：`{ username, password }` → `{ code: 0, data: { accessToken } }`，并下发 `mall_client_rt` Cookie
- `POST /api/client/auth/refresh`：读 Cookie 轮换 → `{ code: 0, data: { accessToken } }`
- `POST /api/client/auth/logout`：吊销当前会话族并清除 Cookie
- `GET /api/client/user/me`：Bearer 鉴权，返回 `{ id, username, nickname, avatar }`

两个域的 token 互不通用：admin token 调 `/api/client/*` 返回 401，client token 调管理端接口同样 401。

## Redis

使用 `ioredis`，客户端在 `src/lib/redis.ts`，按需惰性连接，进程退出时优雅关闭。认证相关键位于 `mall:auth:{admin|client}:*`，详见 `src/lib/token-store.ts`。

## 构建与运行

```bash
pnpm -F @vben/server build
pnpm -F @vben/server start
```

## 其它接口

- `GET /`：返回 `Hello Hono!`
- `GET /api/health`：存活检查
- `GET /api/health/ready`：就绪检查（探测 PostgreSQL 与 Redis，全部可用返回 200，否则 503）
