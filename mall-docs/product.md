# 商品模块（品牌 / 分类 / 属性 / SKU / 对象存储 / 搜索）

通用商品模块：品牌、分类（树 + 属性模板）、属性字典（预设值 / 自由值）、SPU 与 SKU（多规格笛卡尔积）、对象存储抽象层（RustFS S3 / 本地 FS / 阿里云 OSS）以及基于 Meilisearch 的商品搜索，包含管理后台页面与公开搜索接口。

## 目录结构

| 位置 | 说明 |
| --- | --- |
| `apps/server/src/db/schema.ts`、`apps/server/drizzle/` | 商品与搜索相关表结构及迁移 |
| `apps/server/src/db/seed.ts` | 管理员权限码（`product:*`、`product:search:reindex`） |
| `apps/server/src/lib/product/spec.ts` | 属性搜索字段名（`attr_<code>` / `attr_<code>_min | _max`）、模板合并等纯函数 |
| `apps/server/src/lib/product/template.ts`、`template-db.ts` | 类目属性模板 nearest-wins 合并与读取 |
| `apps/server/src/lib/product/master-data.ts` | 分类树构建、路径名、移动校验等纯函数 |
| `apps/server/src/lib/product/product-validation.ts` | SKU / 属性 / 价格 / 规格校验纯函数 |
| `apps/server/src/lib/search/` | Meilisearch 客户端、索引设置、文档构建、查询解析、outbox 同步、重建、worker |
| `apps/server/src/lib/storage/` | 对象存储抽象接口与 fs / s3 / oss 驱动、初始化、策略 |
| `apps/server/src/routes/product/` | `/api/product/*` 管理接口（brand/category/attribute/product/search-admin） |
| `apps/server/src/routes/search.ts` | 公开搜索接口 `/api/search/products` |
| `apps/server/src/routes/storage.ts` | 上传凭证 `/api/storage/presign` 与 fs 上传端点 |
| `apps/server/src/worker/search.ts` | 搜索同步 worker 入口（`worker:search`） |
| `apps/server/src/scripts/` | `storage-init` / `storage-gc` / `search-init` / `search-reindex` |
| `apps/admin/src/api/product/`、`api/storage.ts` | 管理后台 API 客户端 |
| `apps/admin/src/components/object-upload/ObjectUpload.vue` | 通用图片上传组件（presign + 直传） |
| `apps/admin/src/router/routes/modules/product.ts` | 商品模块菜单与路由 |
| `apps/admin/src/views/product/` | 商品列表/新增编辑、品牌、分类（模板抽屉）、属性页面 |
| `docker-compose.yml` | 本地 RustFS 与 Meilisearch 服务 |

## 数据模型

- **品牌 `product_brand`**：名称唯一、`slug` 全局唯一（对外 URL 标识）、Logo object key、描述、排序、启停状态。
- **分类 `product_category`**：树形（`parent_id`），`slug` 全局唯一（对外 URL 标识），冗余 `level`、`ancestor_ids`（含自身与全部祖先，GIN 索引）、`is_leaf`，最大层级 4。叶子类目才能挂商品；移动时校验防环与层级并重算整棵子树的层级/祖先链，同时为子树内商品入队搜索更新。
- **属性 `product_attribute`**：全局唯一不可变 `code`（`^[a-z][a-z0-9_]{0,39}$`），`input_type ∈ enum | multi_enum | number | text | bool`，`value_source ∈ preset | free`，可选单位 `unit`。
- **属性预设值 `product_attribute_value`**：`(attribute_id, value_text)` 唯一，`numeric_value` 用于数值归一化，含排序与启停。
- **类目属性模板 `product_category_attribute`**：主键 `(category_id, attribute_id)`，配置 `is_required / is_filterable / is_searchable / is_variant_spec / sort`。生效模板沿类目祖先链合并，同一属性以**离叶子最近的类目**配置为准（nearest-wins）。SKU 规格维度仅允许 `enum + preset` 的属性。
- **商品 SPU `product`**：`brand_id`（默认品牌）、`category_id`（默认叶子类目）、`status`（0 草稿 / 1 在售 / 2 下架）、`version` 乐观锁、`spu_code` 唯一、`slug` 全局唯一（对外 URL 标识）。
- **slug 约定**：`product_brand` / `product_category` / `product` 的 `slug` 为 `varchar(128)`，各自全局唯一，格式 `^[a-z0-9]+(?:-[a-z0-9]+)*$`。属性 `product_attribute` 已有不可变 `code`，不再重复设 slug；SKU 用 `sku_code`，均不设 slug。
  - 新增时未传 `slug`（或传空串）：按名称转拼音/英文小写生成；商品在名称为空时用 `spu_code` 兜底；同前缀冲突自动追加 `-2`、`-3`……。
  - 显式传入 `slug` 冲突返回 409；更新时省略 `slug` 保持原值（避免已发布链接失效），显式传入非法格式或重复值返回 400/409。
  - 迁移 `0002` 会先把历史数据回填为 `brand-<uuid>` / `category-<uuid>` / `product-<uuid>` 再建唯一约束，可在后台再改为可读 slug；上线前执行 `db:migrate`，并重建搜索索引以补齐搜索文档的 slug 字段。
- **附加关系 `product_brand_rel` / `product_category_rel`**：商品可关联多个附加品牌、附加分类（默认就唯一的那一项不能重复出现）。附加分类仅用于展示/搜索，不影响属性模板。
- **图集 `product_image`**：只存 object key，`sort` 最小的为主图；SKU 图存 `product_sku.image_key`。
- **普通属性值 `product_attribute_value_rel`**：SPU 级属性值（`value_id` 预设值或 `value_text`/`numeric_value` 自由值）；`multi_enum` 允许同一属性多条不同值。
- **SKU `product_sku`**：`sku_code` 唯一，价格字段 `numeric(12,2)`、`stock >= 0` 检查约束，`status` 1 启用 / 0 停用；`spec_key` 为规范化规格串（`code=valueId|...` 按 code 升序），部分唯一索引保证同一商品启用 SKU 的规格组合不重复。`specs` JSONB 是快照，真相源为 `product_sku_spec_value`（`(sku_id, attribute_id)` 唯一）。
- 更新商品时：提交中省略的旧 SKU 会被置为停用（而非物理删除）；规格组合变化会同时更新 `spec_key` 与 `specs`。
- **搜索 outbox `search_outbox`**：与业务写操作同事务写入，按商品聚合（`status = 0` 时 `product_id` 唯一）；无外键，商品硬删后仍保留 tombstone 事件用于删除索引文档。状态 0 pending / 1 processing / 2 done / 3 待重试 / 4 dead。
- **搜索任务 `search_job`**：如 `type = 'reindex'`，状态 0 pending / 1 running / 2 done / 3 failed。
- **搜索状态 `search_state`**：键值对，如 `settings_hash:<indexName>`。

## 类目模板与商品写入

- `GET/PUT /api/product/categories/:id/template` 读写本类目自身的绑定；响应同时返回 `own` 与合并后的 `effective`（带 `sourceCategoryId`）。
- 商品新增/编辑时以默认类目（叶子）的生效模板校验属性：
  - 必填属性必须提交值；
  - 只有模板内且启用的属性允许提交；
  - 预设类型（enum/multi_enum）只能使用该属性下启用的预设值；`free` 允许自由填写；
  - SKU 规格必须覆盖全部生效的规格维度（`isVariantSpec`），且值合法、组合不重复；
  - 在售（status=1）商品至少需要一个 SKU / 一个启用 SKU。
- 图片、品牌 Logo 的 object key 通过 `verifyUploadedObject` 做 `headObject` 校验（场景前缀 + 对象存在），防止提交未上传或跨场景的 key。
- 商品更新使用 `version` 乐观锁：版本不一致返回 409；成功后 `version + 1`，详情/更新响应返回最新完整数据。

## 对象存储抽象层

`apps/server/src/lib/storage/types.ts` 定义 `ObjectStorage` 接口：`createUploadTicket`、`putObject`、`headObject`、`getUrl`、`deleteObject`、`deleteObjects`、`listObjects`。`index.ts` 按 `STORAGE_DRIVER` 懒加载具体驱动：

| 驱动 | 实现 | 说明 |
| --- | --- | --- |
| `s3` | `s3.ts`（AWS SDK v3 + presigner） | S3 协议，默认对接本地 RustFS；`forcePathStyle` 可配；可对接任何 S3 兼容服务 |
| `fs` | `fs.ts` + `fs-sign.ts` | 本地磁盘，上传/读取走 `/api/storage/fs/*` HMAC 签名链接；默认开发驱动 |
| `oss` | `oss.ts`（ali-oss） | 阿里云 OSS 预签名上传/访问 |

**切换 / 扩展（例如腾讯云 COS）**：新增一个实现 `ObjectStorage` 的驱动文件，在 `config.ts` 增加配置读取分支，在 `index.ts` 的 `createStorage` 注册驱动名即可；业务路由、上传组件与脚本只依赖抽象接口。COS 原生兼容 S3 协议，也可直接用 `STORAGE_DRIVER=s3` 指向 COS 的 endpoint。

### 浏览器直传流程

1. 前端调用 `POST /api/storage/presign`（管理员登录），提交 `{ scene, contentType, size }`。
2. 服务端校验场景（`brand/category/attribute/product/sku`）、图片 MIME 白名单（jpeg/png/webp/avif，拒绝 SVG）与大小上限（品牌/分类/属性 2MB，商品/SKU 10MB），按场景生成 `public/<scene>s/<uuid>.<ext>` 的 key，签发上传凭证（S3/OSS 预签名 URL；fs 为签名上传端点，含 `key/exp/ct/len/sig`）。
3. 浏览器按返回的 `method/headers/uploadUrl` 直接 PUT 上传（不经过 API 鉴权）。
4. 表单提交时把 `key` 交给业务接口，服务端 `headObject` 校验存在与大小/类型后入库。

其他约定：

- `public/` 前缀为公开读（`getUrl` 返回 `STORAGE_PUBLIC_BASE_URL` 拼接地址）；非 `public/` 返回限时签名地址。
- S3（RustFS）浏览器直传需要桶 CORS 配置，由 `storage:init` 写入允许来源（`RUSTFS_CORS_ALLOWED_ORIGINS`，默认 `http://localhost:5666`）。
- `storage:init`：初始化桶/公开读策略/CORS（S3 驱动）或本地目录与密钥校验。
- `storage:gc [--dry-run] [--grace-hours=N]`：列出 `public/` 下对象，挑出未被商品图/SKU 图/品牌 Logo/分类图标引用且超过宽限期（默认 24h，`STORAGE_GC_GRACE_HOURS` 可配）的孤儿对象并删除（`--dry-run` 仅打印）。

## 搜索（Meilisearch）

单索引 `spu_search`，一个 SPU 一篇文档；仅索引**在售且存在启用 SKU** 的商品。

### 文档字段

- 基础：`id`、`spu_code`、`slug`、`name`、`subtitle`、`description`、`default_brand_id/name/slug`、`brand_ids/names/slugs`（默认 + 附加）、`default_category_id/name/slug`、`category_ids/names/slugs`（默认 + 附加 + 全部祖先，便于按父类目筛选）、`min_price`、`max_price`、`total_stock`、`sku_count`、`sales_count`、`created_at`、`updated_at`（毫秒时间戳）、`main_image_key`。
- 通用文本：`attr_text`（属性值、规格键等拼接，参与关键词搜索）；`spec_keys`。
- 动态属性（由属性字典决定）：
  - enum / multi_enum / bool → `attr_<code>`（字符串数组，可筛选/出分面）；
  - number → `attr_<code>_min` / `attr_<code>_max`（取所有 SKU 规格值与 SPU 普通数值属性的最小/最大值，范围筛选）。

### 索引设置自动同步

- `buildIndexSettings(attributes)` 生成确定性 settings：searchable（`name/subtitle/spu_code/brand_names/category_names/attr_text`）、filterable（基础字段 + 所有属性的动态字段，含停用属性，避免启停触发重建）、sortable（`min_price/max_price/sales_count/total_stock/created_at/updated_at`）、typoTolerance、`maxTotalHits = 1000` 等。
- 哈希存入 `search_state.settings_hash:spu_search`。`ensureIndexSettings` 比对数据库属性字典生成的哈希，变化时调用 `updateSettings` 等待任务完成再落库哈希。
- 搜索 worker 每个 tick 都会检查一次 settings；属性新增/修改后下一次 tick 自动生效。
- 搜索接口在 Meilisearch 返回 `invalid_search_facets` / `invalid_search_filter`（设置尚未同步的短暂窗口）时按退避重试（200/400/600ms），避免刚加属性即 503。

### outbox 同步与重试

- 所有商品写操作（创建、更新、状态变更、删除、分类移动影响子树商品）在事务内 `enqueueProductSearchEvent(tx, productId)` 写入/聚合 outbox；品牌/分类的名称或 slug 变更也会 fan-out 受影响商品入队（`enqueueProductsByBrand` / `enqueueProductsByCategory`）。
- worker（`worker:search`，默认每 `SEARCH_WORKER_INTERVAL_MS=1000` 毫秒 tick，`SEARCH_OUTBOX_BATCH_SIZE=100`）通过 PostgreSQL 会话级 advisory lock 单飞领取 outbox（`FOR UPDATE SKIP LOCKED`），处理超时（5 分钟）的 processing 记录可回收。
- 处理时重建该商品的搜索文档并写入/删除 Meilisearch 文档；失败按 `2^retryCount` 秒指数退避（上限 300s），`maxRetries = 10` 后标记 dead（status=4），错误记录在 `last_error`。

### 全量重建（reindex）

1. `POST /api/product/search/reindex`（权限 `product:search:reindex`）或 `search:reindex` 脚本插入 `search_job`。
2. worker 领取任务：创建临时索引 `${indexName}_v${timestamp}`，应用最新 settings，keyset 分页导入所有在售商品，追平 since 时间点以来的 outbox 事件与待重试/未完成事件，调用 Meilisearch `swapIndexes` 原子切换别名，再删除旧索引。
3. `GET /api/product/search/status` 返回 outbox 各状态计数、最近 10 条任务、Meilisearch 文档数与可用性。

### 公开搜索接口

`GET /api/search/products`（无需登录，Redis 按 IP 限流 `SEARCH_RATE_LIMIT_PER_MIN` 默认 120/分钟，Redis 异常时跳过限流）：

| 参数 | 说明 |
| --- | --- |
| `q` | 关键词（≤100 字） |
| `brandId` / `categoryId` | UUID；品牌匹配默认+附加品牌，分类匹配默认+附加分类及祖先链包含该分类的商品 |
| `priceMin` / `priceMax` | 价格区间（≥0，按 `min_price`/`max_price` 过滤） |
| `inStock` | `true/false`；false 匹配 `total_stock = 0` |
| `attr_<code>` | enum/multi_enum/bool 属性筛选；多值用逗号分隔或重复参数 |
| `attr_<code>_min` / `attr_<code>_max` | number 属性范围筛选 |
| `sort` | `relevance`（默认）/ `price_asc` / `price_desc` / `sales_desc` / `newest` |
| `page` / `pageSize` | 默认 1 / 20，pageSize ≤ 100 |

未知参数或非法值返回 400；返回 `{ items, total, page, pageSize, facets: { brands, categories, attributes }, processingTimeMs }`，其中 `facets.attributes` 按启用的 enum/multi_enum/bool 属性返回值分布。

## 管理后台

- 路由 `/product`（菜单名「商品」），子页面：商品列表（`/product/product`）、新增（`/product/product/create`）、编辑（`/product/product/edit/:id`）、品牌管理（`/product/brand`）、分类管理（`/product/category`）、属性管理（`/product/attribute`），按对应权限码显示 / 操作（`v-access:code`）。
- **商品列表**：关键词、状态、品牌、分类（树）筛选；展示主图、SPU 编码、Slug、品牌、分类、价格区间、库存、SKU 数、状态、销量、排序、更新时间；操作含编辑、上架/下架、删除；工具栏含新增商品与「重建搜索索引」。
- **商品新增/编辑**：动态类目属性表单（按生效模板渲染预设/自由输入控件、multi_enum 多值、数值单位、必填校验）；Slug 输入（新增留空按名称/SPU 编码自动生成，编辑留空保持不变）；商品图集（上传、预览、设为主图、删除）；规格维度勾选 + 笛卡尔积生成 SKU 表格（编码、名称、价格、库存、SKU 图、保留已有 SKU 并支持新增/组合变化）；保存带乐观锁 `version`，创建后跳转编辑页。
- **分类管理**：vxe 树表格（展示 Slug）；新增顶级/子分类、编辑（Slug、图标、排序、状态）、移动（选择新父级，禁用自身及子树）、删除、模板配置抽屉（本类目绑定编辑 + 生效模板只读表）。
- **品牌管理**：列表/搜索/分页（展示 Slug，关键词匹配名称或 Slug）、Slug 编辑、Logo 上传、排序/状态、增删改。
- **属性管理**：属性列表（编码、类型、值来源、值数量）、新增/编辑（类型与值来源创建后约束提示）、预设值维护（增删改）。

## API 一览（`/api` 前缀）

- 存储：`POST /storage/presign`、`PUT /storage/fs/upload`（fs 驱动）、`GET /storage/fs/*`（fs 读取，签名）。
- 品牌 `/product/brands`：`GET /`（分页/关键词/状态，返回 `slug`，关键词匹配名称或 `slug`）、`GET /options`、`POST /`、`PUT /:id`、`DELETE /:id`；创建/更新支持可选 `slug`。
- 分类 `/product/categories`：`GET /tree`、`GET /options`（均返回 `slug`）、`POST /`、`PUT /:id`、`PUT /:id/move`、`GET/PUT /:id/template`、`DELETE /:id`；创建/更新支持可选 `slug`。
- 属性 `/product/attributes`：`GET /`、`GET /options`、`GET /:id`、`POST /`、`PUT /:id`、`DELETE /:id`、`POST /:id/values`、`PUT /:id/values/:valueId`、`DELETE /:id/values/:valueId`。
- 商品 `/product/products`：`GET /`（keyword/status/brandId/categoryId/分页，返回 `slug` 及聚合价格/库存/主图；keyword 匹配名称/SPU 编码/slug）、`GET /:id`（返回 `slug`）、`POST /`、`PUT /:id`（乐观锁，支持可选 `slug`）、`PATCH /:id/status`、`DELETE /:id`。
- 搜索运维 `/product/search`：`POST /reindex`、`GET /status`。
- 公开搜索：`GET /search/products`。
- 健康检查：`GET /health/ready` 并行检查 database、redis、storage（headObject）、search（Meilisearch health），全部通过才返回 ready。

权限码（`db:seed` 写入）：`product:brand:*`、`product:category:*`、`product:attribute:*`、`product:product:*`（list/create/update/delete）与 `product:search:reindex`。后台管理角色默认拥有全部权限；自定义角色建议同时授予相关 `*:list`（商品编辑页加载详情与品牌/分类/属性选项分别需要对应查询权限）。

## 环境变量（`apps/server/.env`）

- 服务基础：`PORT`、`DATABASE_URL`、`REDIS_URL`、`AUTH_*`、`SEED_*`。
- 存储：`STORAGE_DRIVER`（fs | s3 | oss）、`STORAGE_PRESIGN_TTL`（默认 300s）、`STORAGE_PUBLIC_BASE_URL`；
  - s3：`STORAGE_S3_ENDPOINT`、`STORAGE_S3_PUBLIC_ENDPOINT`（浏览器可达地址）、`STORAGE_S3_REGION`、`STORAGE_S3_BUCKET`、`STORAGE_S3_ACCESS_KEY_ID`、`STORAGE_S3_SECRET_ACCESS_KEY`、`STORAGE_S3_FORCE_PATH_STYLE`；
  - fs：`STORAGE_FS_ROOT`、`STORAGE_FS_SECRET`（生产必须 ≥32 位强密钥）、`STORAGE_FS_PUBLIC_BASE_URL`；
  - oss：`STORAGE_OSS_REGION`、`STORAGE_OSS_BUCKET`、`STORAGE_OSS_ACCESS_KEY_ID`、`STORAGE_OSS_ACCESS_KEY_SECRET`、`STORAGE_OSS_ENDPOINT`、`STORAGE_OSS_PUBLIC_BASE_URL`、`STORAGE_OSS_SECURE`；
  - 运维：`RUSTFS_CORS_ALLOWED_ORIGINS`（compose 与 `storage:init` 读取，默认 `http://localhost:5666`）、`STORAGE_GC_GRACE_HOURS`（默认 24）。
- 搜索：`MEILI_HOST`（默认 `http://127.0.0.1:7700`）、`MEILI_MASTER_KEY`（必填，生产 ≥16 位）、`MEILI_SEARCH_KEY`（只读搜索 key，生产必填，非生产缺失时回退 master）、`SEARCH_RATE_LIMIT_PER_MIN`（120）、`SEARCH_WORKER_INTERVAL_MS`（1000）、`SEARCH_OUTBOX_BATCH_SIZE`（100）。

## 本地启动与运维脚本

```bash
# 1. 启动 RustFS（S3）与 Meilisearch
docker compose --env-file apps/server/.env up -d

# 2. 迁移与种子（含权限码）
pnpm_config_pm_on_fail=ignore pnpm -F @vben/server db:migrate
pnpm_config_pm_on_fail=ignore pnpm -F @vben/server db:seed

# 3. 初始化对象存储（S3 桶、CORS、公开读策略）与搜索索引（settings + 只读 search key）
pnpm_config_pm_on_fail=ignore pnpm -F @vben/server storage:init
pnpm_config_pm_on_fail=ignore pnpm -F @vben/server search:init   # 打印 MEILI_SEARCH_KEY，可写入 .env

# 4. 启动 API 与搜索同步 worker（需常驻；或由进程管理器托管）
pnpm_config_pm_on_fail=ignore pnpm -F @vben/server dev
pnpm_config_pm_on_fail=ignore pnpm -F @vben/server worker:search

# 5. 其他运维
pnpm_config_pm_on_fail=ignore pnpm -F @vben/server search:reindex          # 入队全量重建任务
pnpm_config_pm_on_fail=ignore pnpm -F @vben/server storage:gc --dry-run    # 预览孤儿对象
```

## 测试与验证

- 服务端单测：`pnpm_config_pm_on_fail=ignore pnpm -F @vben/server exec vitest run`，覆盖存储（fs、策略、签名、路由）、商品纯函数（分类树/模板/校验/规格字段）、搜索（配置、settings 哈希、文档构建、筛选解析、client 错误判断）等。
- 类型检查 / lint：`pnpm_config_pm_on_fail=ignore pnpm -F @vben/server typecheck`、`pnpm_config_pm_on_fail=ignore pnpm -F @vben/admin typecheck`，以及仓库根目录 eslint / oxlint / oxfmt / stylelint 检查。
- 端到端验证（本地服务 + RustFS + Meilisearch + worker）：登录 → presign 上传（校验 400）→ 品牌/分类/属性/模板 → 创建 SPU/SKU（含多值属性、自由数值、附加品牌/分类、图集）→ 列表筛选与聚合 → 乐观锁 409/更新新增 SKU → 搜索索引与各类筛选/facets/排序/分页/非法参数 400 → 上架下架同步 → reindex 任务完成与文档数校验 → 删除商品后搜索移除。
