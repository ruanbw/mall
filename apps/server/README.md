# @vben/server

Mall 后端服务，基于 [Hono](https://hono.dev)。

## 开发

```bash
pnpm -F @vben/server dev
```

默认监听 `http://localhost:8080`（端口可在 `apps/server/.env` 中通过 `PORT` 修改），与 `apps/admin` 的 `/api` 代理地址保持一致。

## 构建与运行

```bash
pnpm -F @vben/server build
pnpm -F @vben/server start
```

## 接口

- `GET /`：返回 `Hello Hono!`
- `GET /api/health`：健康检查
