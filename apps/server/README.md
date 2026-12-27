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

## 数据库（Drizzle ORM + PostgreSQL）

表结构定义在 `src/db/schema.ts`，迁移文件输出到 `drizzle/`：

```bash
pnpm -F @vben/server db:generate   # 根据 schema 生成迁移 SQL
pnpm -F @vben/server db:migrate    # 执行迁移
pnpm -F @vben/server db:push       # 本地原型阶段直接同步（勿用于生产）
pnpm -F @vben/server db:studio     # 打开 Drizzle Studio
```

## Redis

使用 `ioredis`，客户端在 `src/lib/redis.ts`，按需惰性连接，进程退出时优雅关闭。

## 构建与运行

```bash
pnpm -F @vben/server build
pnpm -F @vben/server start
```

## 接口

- `GET /`：返回 `Hello Hono!`
- `GET /api/health`：存活检查
- `GET /api/health/ready`：就绪检查（探测 PostgreSQL 与 Redis，全部可用返回 200，否则 503）
