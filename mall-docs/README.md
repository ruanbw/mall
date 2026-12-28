# mall-docs

`~/projects/mall`（Vben Admin 5 精简定制版）的项目文档目录。

## 文档

- [merge-upstream-vben.md](./merge-upstream-vben.md) — 后续合并上游 vbenjs/vue-vben-admin 的流程（含本地精简/定制清单、冲突处理、验证清单、待办）
- [auth.md](./auth.md) — 系统用户 / 客户端用户认证授权设计（realm、JWT + Cookie、Redis 键、接口契约、扩展说明）
- [product.md](./product.md) — 商品模块设计：多品牌与类目参数模板、属性/SKU 数据模型、商品详情富文本、对象存储抽象层（RustFS S3 / FS / 阿里 OSS）、Meilisearch 搜索与 outbox/reindex、管理后台与运维脚本
