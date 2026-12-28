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
- `AUTH_ADMIN_JWT_SECRET` / `AUTH_CLIENT_JWT_SECRET`：系统用户 / 客户端用户的 JWT 签名密钥，必须互不相同且长度 ≥ 32；`.env` 中是随仓库提交的开发占位值。生产环境始终拒绝占位或短密钥；非生产环境也必须显式设置 `ALLOW_INSECURE_DEV_SECRETS=true` 才允许使用开发占位值
- `AUTH_ADMIN_ACCESS_TTL` / `AUTH_ADMIN_REFRESH_TTL`：系统用户 access / refresh 有效期（秒），默认 `900` / `1209600`
- `AUTH_CLIENT_ACCESS_TTL` / `AUTH_CLIENT_REFRESH_TTL`：客户端用户 access / refresh 有效期（秒），默认 `1800` / `2592000`
- `AUTH_COOKIE_SECURE`：refresh Cookie 是否增加 `Secure`。生产环境默认 `true`，只有显式设为 `false` 才关闭；非生产环境需显式设为 `true`
- `AUTH_LOGIN_IP_RATE_LIMIT_PER_MIN` / `AUTH_REGISTER_IP_RATE_LIMIT_PER_MIN`：登录 / 注册按客户端 IP 的每分钟请求上限，默认 `60` / `10`
- `TRUST_PROXY_HOPS`：可信反向代理层数，默认 `0`。只有服务部署在可信代理后才增大该值，才会读取 `X-Forwarded-For` 并从右向左跳过受信代理解析客户端 IP；直连部署置 `0`
- `ALLOW_INSECURE_DEV_SECRETS`：仅本地开发使用，设为 `true` 时允许仓库内的占位 JWT 密钥和已知开发存储密钥；`NODE_ENV=production` 下该开关不能绕过校验
- `SEED_ADMIN_USERNAME` / `SEED_ADMIN_PASSWORD`：`db:seed` 创建的管理员账号。开发环境允许默认回退；**生产环境必须显式设置 `NODE_ENV=production`、长度 8–128 且非仓库默认值的 `SEED_ADMIN_PASSWORD`**，否则 `db:seed` 在写库前失败
- `SEED_CLIENT_USERNAME` / `SEED_CLIENT_PASSWORD`：`db:seed` 创建的演示客户端用户（留空则不创建）；生产环境启用时同样要求显式强口令
- 存储相关环境变量：`STORAGE_FS_SECRET` 必须显式提供 ≥ 32 位强密钥，生产环境拒绝仓库内已知开发值；`STORAGE_OSS_CNAME=true` 仅用于 `STORAGE_OSS_ENDPOINT` 为绑定 Bucket 的自定义域名，须与公开的 `STORAGE_OSS_PUBLIC_BASE_URL` 分开配置；`STORAGE_OSS_REGION` 支持自动补全 `oss-` 前缀；`STORAGE_GC_GRACE_HOURS` 为 GC 宽限期（默认 24 小时）
- 搜索相关环境变量：`MEILI_MASTER_KEY` 供 worker、初始化/重建脚本及运维状态接口使用；公开搜索和健康检查只使用 `MEILI_SEARCH_KEY`（生产环境必填，缺失不会回退 master）；`SEARCH_MAX_TOTAL_HITS` 控制分页上限，默认 `10000`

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
- Refresh token：32 字节随机串，服务端仅在 Redis 存 SHA-256 哈希（键前缀 `mall:auth:{realm}:`）。轮换由 Redis Lua 原子完成，同一旧 token 并发刷新只允许一个成功；旧 token 在 10 秒宽限期内再次提交只返回 401 且不清新 Cookie，超过宽限期视为泄露重放并吊销整条会话族。refresh 记录绑定签发时的 `token_version`，刷新时与用户当前版本不一致会吊销会话族。登出支持当前 token 与已轮换的旧 token，都能吊销同一会话族。
- password：`node:crypto` 的 `scrypt` + 随机盐（`src/lib/password.ts`），存储格式 `scrypt$N$r$p$salt$hash`。
- 登录失败限流：登录尝试在 DB 查询 / scrypt 之前用 Redis 原子预占，同一原始大小写用户名 15 分钟内最多 5 次尝试，第 6 次返回 429；成功登录清零。登录 / 注册另有按客户端 IP 的每分钟限流。
- 响应格式：成功 `{ code: 0, data, message: 'ok' }`；失败 `{ code: <HTTP 状态码>, data: null, message }` 且 HTTP 状态码同步。**登录失败返回 403**（不能返回 401，否则会触发 Vben 前端的自动刷新/登出链路）；access token 无效或过期返回 401。
- 权限校验：业务路由可用 `requireAuth('admin')` + `requirePermission('system:user:list')`（`src/middleware/permission.ts`）。
- 图片上传：`POST /api/storage/presign` 需要 `storage:upload` 权限；`db:seed` 为 super 角色自动授予该权限，自定义角色需手动授予。
- 用户管理：`/api/system/*` 提供系统用户与客户端用户 CRUD，使用 `system:user:*` / `system:client-user:*` 权限码；用户禁用、口令重置与删除会使该用户会话失效，且有当前用户自保护、最后启用超级管理员保护及非 super 操作者角色提升限制。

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

### 用户管理接口（`/api/system`）

以下接口均需管理员 Bearer 鉴权与对应权限码：

- `GET /api/system/users`：keyword / status / role / page / pageSize，返回 `{ items, total, page, pageSize }`
- `GET /api/system/users/:id`、`POST /api/system/users`、`PUT /api/system/users/:id`、`DELETE /api/system/users/:id`（`system:user:{list,create,update,delete}`；用户名创建后不可改，PUT 可重置口令）
- `GET /api/system/roles/options`：角色下拉选项（需要 `system:user:list`）
- `GET /api/system/client-users`、`GET /api/system/client-users/:id`、`POST /api/system/client-users`、`PUT /api/system/client-users/:id`、`DELETE /api/system/client-users/:id`（`system:client-user:{list,create,update,delete}`；用户名创建后不可改，PUT 可重置口令）

列表响应不返回口令哈希。禁用用户/重置口令/删除用户会递增 `token_version` 并吊销 refresh 会话。当前登录用户不可禁用或删除自己；最后一个启用的 `super` 管理员不可删除、禁用或移除超级管理员角色；非 `super` 操作者不可创建或修改 `super` 用户或分配/移除 `super` 角色。已有数据库升级后需重新执行 `db:seed` 以写入 `system:client-user:*` 权限码。

## Redis

使用 `ioredis`，客户端在 `src/lib/redis.ts`，按需惰性连接，进程退出时优雅关闭。认证相关键位于 `mall:auth:{admin|client}:*`，详见 `src/lib/token-store.ts`：除 `rt:*`、`fam:*`、`userfams:*` 外，还包含记录并发宽限时间的 `rtused:{sha256}`、以 `sha256(原始用户名)` 为后缀的 `fail:*`，以及按 realm / 动作 / IP 隔离的 `rl:*` 限流键。

## 构建与运行

```bash
pnpm -F @vben/server build
pnpm -F @vben/server start
```

`start` 脚本会显式设置 `NODE_ENV=production`，并拒绝仓库内的弱 JWT / 存储密钥。若在缺少对应环境变量的情况下执行，生产启动会直接失败，而不是以开发占位值运行。

## 其它接口

- `GET /`：返回 `Hello Hono!`
- `GET /api/health`：存活检查
- `GET /api/health/ready`：就绪检查（探测 PostgreSQL、Redis、对象存储与 Meilisearch，全部可用返回 200，否则 503）。对象存储使用真实的 Bucket/目录探测（S3 `HeadBucket`、OSS 桶信息、fs 根目录），不再以“不存在 key 的 headObject”代表健康。
