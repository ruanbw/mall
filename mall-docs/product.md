# 商品模块（品牌 / 分类 / 属性 / SKU / 富文本详情 / 对象存储 / 搜索）

通用商品模块：品牌、分类（树 + 属性模板）、属性字典（预设值 / 自由值）、SPU 与 SKU（多规格笛卡尔积）、商品富文本详情、对象存储抽象层（RustFS S3 / 本地 FS / 阿里云 OSS）以及基于 Meilisearch 的商品搜索，包含管理后台页面与公开搜索接口。

## 多品牌与类目参数模型

- **品牌与参数无关**：品牌（`product_brand`）只是商品的一个单选维度（列表/搜索筛选项），不参与参数模板的归属；参数属于**分类**。同一个品牌可以卖手机、电脑、摄像机，这些叶子分类各自维护自己的参数列表；不同品牌的手机共用同一套手机参数。
- **参数字典 + 类目模板**：`product_attribute` 是可复用的全局参数字典（编码、名称、输入类型、值来源、单位）；`product_category_attribute` 把属性绑定到分类，并配置必填、可筛选、可搜索、是否 SKU 规格维度与排序。`product_category` 是分类树，模板沿祖先链合并（nearest wins）：父分类（如「手机」）可定义所有手机通用参数，叶子分类（如「5G 手机」）再补充/覆盖自己的参数，无需为每个品牌复制一份模板。
- **商品只挂一个品牌 + 一个叶子分类**：`product.brand_id`、`product.category_id`；新增/编辑商品时按叶子分类的生效模板渲染参数表单并校验（模板外属性拒绝、必填校验、预设值/自由值规则、SKU 规格维度必须覆盖）。跨分类陈列用标签/专题，不改参数模板与分类绑定。
- **配置入口**：属性管理先建字段（可选预设值）；分类管理的「模板配置」把属性绑定到分类并设置必填/筛选/搜索/SKU 维度；商品编辑页选择叶子分类后自动带出「商品属性」表单。
- 若未来确有「某品牌专属参数」，优先在该分类下用可选属性 + 自由值/预设值表达；不引入「品牌 × 分类」模板矩阵，避免模板数量爆炸。

## 目录结构

| 位置 | 说明 |
| --- | --- |
| `apps/server/src/db/schema.ts`、`apps/server/drizzle/` | 商品与搜索相关表结构及迁移 |
| `apps/server/src/db/seed.ts` | 管理员权限码（`product:*`、`product:search:reindex`） |
| `apps/server/src/lib/product/spec.ts` | 属性搜索字段名（`attr_<code>` / `attr_<code>_min | _max`）、模板合并等纯函数 |
| `apps/server/src/lib/product/template.ts`、`template-db.ts` | 类目属性模板 nearest-wins 合并与读取 |
| `apps/server/src/lib/product/detail-html.ts`、`detail-html.test.ts` | 商品详情富文本白名单清洗、图片 `data-key` 校验/提取与读取回填 |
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
- **分类 `product_category`**：树形（`parent_id`），`slug` 全局唯一（对外 URL 标识），冗余 `level`、`ancestor_ids`（含自身与全部祖先，GIN 索引）、`is_leaf`，最大层级 4。叶子类目才能作为商品分类；新增子分类/移入子分类前会检查目标是否被商品分类引用（409）；删除最后一个子分类时恢复父分类 `is_leaf=true`。新增/移动/删除/模板写入在事务内用分类树 advisory xact lock 串行化，移动时在锁内重算子树层级与祖先链、校验防环，并为受影响商品入队搜索更新。
- **属性 `product_attribute`**：全局唯一不可变 `code`（`^[a-z][a-z0-9_]{0,39}$`），`input_type ∈ enum | multi_enum | number | text | bool`，`value_source ∈ preset | free`，可选单位 `unit`。被模板/商品/SKU 引用的属性禁止禁用或修改 `input_type`/`value_source`（409）。
- **属性预设值 `product_attribute_value`**：`(attribute_id, value_text)` 唯一，`numeric_value` 用于数值归一化，含排序与启停。数值限制在 `numeric(18,4)` 的安全范围 ±99,999,999,999,999；被商品/SKU 引用的预设值禁止禁用（409）。
- **类目属性模板 `product_category_attribute`**：主键 `(category_id, attribute_id)`，配置 `is_required / is_filterable / is_searchable / is_variant_spec / sort`。生效模板沿类目祖先链合并，同一属性以**离叶子最近的类目**配置为准（nearest-wins）。SKU 规格维度仅允许 `enum + preset` 的属性；只有启用状态的属性可以绑定到类目模板。
- **商品 SPU `product`**：`brand_id`（商品所属品牌，单选）、`category_id`（商品所属叶子类目，单选，决定属性模板）、`description`（纯文本简述，用于列表与搜索摘要；上限 10000 字）、`detail_html`（商品详情富文本，存放白名单清洗后的 HTML；见下文「商品详情富文本」）、`status`（0 草稿 / 1 在售 / 2 下架）、`version` 乐观锁、`spu_code` 唯一、`slug` 全局唯一（对外 URL 标识）。
  - 迁移 `0004_add_product_detail_html.sql` 新增 `product.detail_html text not null default ''`，上线前执行 `db:migrate`；历史商品详情为空串。
- **slug 约定**：`product_brand` / `product_category` / `product` 的 `slug` 为 `varchar(128)`，各自全局唯一，格式 `^[a-z0-9]+(?:-[a-z0-9]+)*$`。属性 `product_attribute` 已有不可变 `code`，不再重复设 slug；SKU 用 `sku_code`，均不设 slug。
  - 新增时未传 `slug`（或传空串）：按名称转拼音/英文小写生成；商品在名称为空时用 `spu_code` 兜底；同前缀冲突自动追加 `-2`、`-3`……。
  - 显式传入 `slug` 冲突返回 409；更新时省略 `slug` 保持原值（避免已发布链接失效），显式传入非法格式或重复值返回 400/409。
  - 迁移 `0002` 会先把历史数据回填为 `brand-<uuid>` / `category-<uuid>` / `product-<uuid>` 再建唯一约束，可在后台再改为可读 slug；上线前执行 `db:migrate`，并重建搜索索引以补齐搜索文档的 slug 字段。
- **品牌与分类归属**：站点可维护多个品牌（也可以只有单品牌），但每个商品只归属一个品牌、一个叶子类目，品牌与分类都不存在附加关系。品牌、分类变更时分别通过 `enqueueProductsByBrand` / `enqueueProductsByCategory` 重建所属商品索引；跨分类陈列使用标签/专题扩展，不改分类与属性模板的绑定。
- 迁移 `0003` 会删除 `product_brand_rel` / `product_category_rel`（历史附加关系随之丢弃），只保留商品自身的 `brand_id` / `category_id`；该版本上线需先执行 `db:migrate`，再执行 `search:reindex` 重建搜索文档（搜索字段已收敛为单值 `brand_id/name/slug`、`category_id/name/slug`）。
- **图集 `product_image`**：只存 object key，`sort` 最小的为主图；SKU 图存 `product_sku.image_key`。
- **普通属性值 `product_attribute_value_rel`**：SPU 级属性值（`value_id` 预设值或 `value_text`/`numeric_value` 自由值）；`multi_enum` 允许同一属性多条不同值。
- **SKU `product_sku`**：`sku_code` 唯一，价格字段 `numeric(12,2)`、`stock >= 0` 检查约束，`status` 1 启用 / 0 停用；`spec_key` 为规范化规格串（`code=valueId|...` 按 code 升序），部分唯一索引保证同一商品启用 SKU 的规格组合不重复。`specs` JSONB 是快照，真相源为 `product_sku_spec_value`（`(sku_id, attribute_id)` 唯一）。
- 更新商品时：提交中省略的旧 SKU 会被置为停用（而非物理删除）并保留原 `sku_code`（仍占用全局唯一索引）；同一商品内本次提交的已有 SKU 支持交换/链式修改编码（事务内先写临时唯一编码，再写最终编码）；规格组合变化会同时更新 `spec_key` 与 `specs`。
- **搜索 outbox `search_outbox`**：与业务写操作同事务写入，按商品聚合（`status = 0` 时 `product_id` 唯一）；无外键，商品硬删后仍保留 tombstone 事件用于删除索引文档。状态 0 pending / 1 processing / 2 done / 3 待重试 / 4 dead。
- **搜索任务 `search_job`**：如 `type = 'reindex'`，状态 0 pending / 1 running / 2 done / 3 failed。
- **搜索状态 `search_state`**：键值对，如 `settings_hash:<indexName>`。

### 商品详情富文本

- **存储**：`product.detail_html` 保存服务端清洗后的 HTML。图片不保存 `src`，只保存 `<img data-key="public/product-details/...">`（详情图库的 object key），`alt` 可保留。读取商品详情时服务端按当前存储配置为每个 `data-key` 回填 `src`（即接口返回的 `detailHtml` 字段）；后台编辑器拿到的是可直接显示的 HTML，落库时再次剥离 `src`。
- **允许的 HTML**：`p/br/h1-h4/strong/b/em/i/u/s/del/code/pre/blockquote/ul/ol/li/hr/a/img/span/mark`。链接仅允许 `http/https/mailto/tel`（可相对地址，禁止协议相对 URL），统一补 `rel="noopener noreferrer nofollow" target="_blank"`；文本颜色、高亮与 `text-align` 仅接受受限 CSS（十六进制 / rgb(a) / hsl(a) 数值，不使用后台主题变量 `var(--*)`）；脚本、事件属性、`script/style/iframe`、类名、未知标签/属性全部剔除；嵌套深度上限 50。
- **图片约束**：只能通过 `product_detail` 上传场景直传（`public/product-details/<uuid>.<ext>`，10MB 上限，JPG/PNG/WebP/AVIF）；保存时逐张 `headObject` 校验对象存在、类型与体积；单条详情最多 100 张图，提交 HTML 原文最长 500,000 字符。缺少 `data-key`、前缀不符或对象不存在的图片返回 400；没有文字/图片/分割线的空内容归一化为空串。
- **存储回收**：`storage:gc` 统计引用时除图集 / SKU 图 / 品牌 Logo / 分类图标外，还会从所有 `product.detail_html` 的 `<img data-key>` 中收集详情图 key；未被任何商品详情引用的详情图在宽限期后才会被清理。
- **搜索**：详情富文本不写入 Meilisearch 搜索文档（避免大字段膨胀索引），列表与搜索仍使用 `name/subtitle/description` 等摘要字段。
- **管理后台**：商品新增/编辑页新增「商品详情」卡片，使用 `@vben/plugins/tiptap` 的 `VbenTiptap` 编辑器（段落 / 标题 / 加粗 / 斜体 / 下划线 / 删除线 / 行内代码 / 列表 / 引用 / 代码块 / 分割线 / 链接 / 文字颜色 / 高亮 / 对齐 / 预览），支持工具栏上传、拖拽与粘贴图片（上传返回 `{ key, url }`，编辑器把 `key` 写入图片节点 `data-key`）；`allowRemoteUrl=false` 关闭外链图片，使用固定色板（不依赖后台主题变量）。上传进行中会禁用保存并在保存前校验。`description` 保留为纯文本「商品描述」，页面提示其用于摘要，与图文详情分开。

## 类目模板与商品写入

- `GET/PUT /api/product/categories/:id/template` 读写本类目自身的绑定；响应同时返回 `own` 与合并后的 `effective`（带 `sourceCategoryId`）。
- 商品新增/编辑时以商品所属类目（叶子）的生效模板校验属性：
  - 必填属性必须提交值；
  - 只有模板内且启用的属性允许提交；
  - 预设类型（enum/multi_enum）只能使用该属性下启用的预设值；`free` 允许自由填写；
  - SKU 规格必须覆盖全部生效的规格维度（`isVariantSpec`），且值合法、组合不重复；
  - 在售（status=1）商品至少需要一个 SKU / 一个启用 SKU。
- 商品详情 `detailHtml` 在写入前走 `sanitizeDetailHtml` 白名单清洗并提取图片 key，图片经 `verifyUploadedObject(..., ['product_detail'])` 校验；清洗/校验失败返回 400 且不写库。`detailHtml` 省略或为空等价于清空详情（与 `description` 等全量更新字段一致），不影响 `description`。
- 图片、品牌 Logo 的 object key 通过 `verifyUploadedObject` 做 `headObject` 校验（场景前缀 + 对象存在），防止提交未上传或跨场景的 key。
- 商品更新使用 `version` 乐观锁：版本不一致返回 409；成功后 `version + 1`，详情/更新响应返回最新完整数据。
- 商品状态切换 `PATCH /api/product/products/:id/status` 同样必须携带当前 `version`，不一致返回 409。
- 预设值改名/改数值时，在更新 `product_attribute_value` 的同一事务内同步回写 `product_attribute_value_rel`（按 `value_id`）与 `product_sku_spec_value`（按 `attribute_value_id`）的 `value_text/numeric_value` 快照，并调用 `enqueueProductsByAttribute` 重建受影响商品。数值属性修改展示文本时必须同时提供新的数字值；非数值属性强制清空 `numeric_value`。
- 品牌/分类信息更新、属性 `input_type`/`value_source` 变更会在同一事务内调用对应 outbox fan-out，避免搜索索引保留旧名称或旧动态字段。
- 品牌、分类、模板绑定、预设值、SPU 与 SKU 的 `sort` 均限制在 int32 范围；数值属性值/预设值超出 `numeric(18,4)` 安全范围时返回 400。分类模板 `PUT` 响应与 `GET` 一致，返回 `{ effective, own }`。

## 对象存储抽象层

`apps/server/src/lib/storage/types.ts` 定义 `ObjectStorage` 接口：`checkReady`、`createUploadTicket`、`putObject`、`headObject`、`getUrl`、`deleteObject`、`deleteObjects`、`listObjects`。`index.ts` 按 `STORAGE_DRIVER` 懒加载具体驱动：

| 驱动 | 实现 | 说明 |
| --- | --- | --- |
| `s3` | `s3.ts`（AWS SDK v3 + presigner） | S3 协议，默认对接本地 RustFS；`forcePathStyle` 可配；可对接任何 S3 兼容服务 |
| `fs` | `fs.ts` + `fs-sign.ts` | 本地磁盘，上传/读取走 `/api/storage/fs/*` HMAC 签名链接；默认开发驱动 |
| `oss` | `oss.ts`（ali-oss） | 阿里云 OSS 预签名上传/访问；`STORAGE_OSS_PUBLIC_BASE_URL` 仅用于公开读 URL，CNAME 访问需显式 `STORAGE_OSS_CNAME=true` 且 `STORAGE_OSS_ENDPOINT` 为绑定 Bucket 的自定义域名 |

**切换 / 扩展（例如腾讯云 COS）**：新增一个实现 `ObjectStorage` 的驱动文件，在 `config.ts` 增加配置读取分支，在 `index.ts` 的 `createStorage` 注册驱动名即可；业务路由、上传组件与脚本只依赖抽象接口。COS 原生兼容 S3 协议，也可直接用 `STORAGE_DRIVER=s3` 指向 COS 的 endpoint。

### 浏览器直传流程

1. 前端调用 `POST /api/storage/presign`（管理员登录且具备 `storage:upload` 权限），提交 `{ scene, contentType, size }`。
2. 服务端校验场景（`brand/category/attribute/product/product_detail/sku`）、图片 MIME 白名单（jpeg/png/webp/avif，拒绝 SVG）与大小上限（品牌/分类/属性 2MB，商品/详情图/SKU 10MB），按场景生成 `public/<scene>s/<uuid>.<ext>` 的 key（详情图为 `public/product-details/<uuid>.<ext>`），签发上传凭证（S3/OSS 预签名 URL；fs 为签名上传端点，含 `key/exp/ct/len/sig`）。
3. 浏览器按返回的 `method/headers/uploadUrl` 直接 PUT 上传（不经过 API 鉴权）。
4. 表单提交时把 `key` 交给业务接口，服务端 `headObject` 校验存在与大小/类型后入库。

其他约定：

- `public/` 前缀为公开读（`getUrl` 返回 `STORAGE_PUBLIC_BASE_URL` 拼接地址）；非 `public/` 返回限时签名地址。
- S3（RustFS）浏览器直传需要桶 CORS 配置，由 `storage:init` 写入允许来源（`RUSTFS_CORS_ALLOWED_ORIGINS`，默认 `http://localhost:5666,http://127.0.0.1:5666`，同时覆盖 `localhost` 与 `127.0.0.1` 访问管理端）。
- fs 读取路由直接以流式响应返回文件并设置长度/类型/缓存头，不再泄漏文件描述符；fs 上传在读取请求体前校验 `Content-Length` 与签名一致并拒绝 chunked 请求；全局 API 另有 11MB 请求体上限。
- `storage:init`：初始化桶/公开读策略/CORS（S3 驱动）或本地目录；CORS 设置失败现在会抛错并以非零退出，不再静默成功。
- `storage:gc [--dry-run] [--grace-hours=N]`：列出 `public/` 下对象，挑出未被商品图/SKU 图/品牌 Logo/分类图标/商品详情 HTML（`<img data-key>`）引用且超过宽限期（默认 24h，`STORAGE_GC_GRACE_HOURS` 可配）的孤儿对象并删除（`--dry-run` 仅打印）。`--grace-hours` 必须是 > 0 的有限数，非法值报错退出；S3 批量删除会检查逐键 `Errors`，OSS 批量删除会核对响应中的 `Deleted` 列表并对未确认删除的键报错。
- fs 密钥：`STORAGE_FS_SECRET` 必须显式 ≥32 位；仓库内已知开发密钥仅非生产且 `ALLOW_INSECURE_DEV_SECRETS=true` 可用，生产始终拒绝。OSS V1 预签名 PUT 不绑定 `Content-Length`，超大对象仍由业务保存前 `verifyUploadedObject` 校验拒绝，属于已知限制。
- 就绪探测：`/api/health/ready` 的 storage 检查调用驱动 `checkReady()`：fs 校验根目录可访问且为目录、S3 执行 `HeadBucket`、OSS 查询桶信息，桶/目录缺失返回 503。

## 搜索（Meilisearch）

单索引 `spu_search`，一个 SPU 一篇文档；仅索引**在售且存在启用 SKU** 的商品。搜索文档字段或 settings 变化（如字段改名/类型变化）后需执行一次全量 reindex，Meilisearch 不会自动迁移旧文档字段。

### 文档字段

- 基础：`id`、`spu_code`、`slug`、`name`、`subtitle`、`description`、`brand_id/name/slug`（商品所属品牌，单值）、`category_id/name/slug`（商品所属类目，单值）、`category_ids/names/slugs`（自身 + 全部祖先，便于按父类目筛选）、`min_price`、`max_price`、`total_stock`、`sku_count`、`sales_count`、`created_at`、`updated_at`（毫秒时间戳）、`main_image_key`。
- 通用文本：`attr_text`（属性值、规格键等拼接，参与关键词搜索）；`spec_keys`。
- 动态属性（由属性字典决定）：
  - enum / multi_enum / bool → `attr_<code>`（字符串数组，可筛选/出分面）；
  - number → `attr_<code>_min` / `attr_<code>_max`（取所有 SKU 规格值与 SPU 普通数值属性的最小/最大值，范围筛选）。

### 索引设置自动同步

- `buildIndexSettings(attributes, maxTotalHits)` 生成确定性 settings：searchable（`name/subtitle/spu_code/brand_name/category_names/attr_text`）、filterable（`brand_id`、`category_id`、`category_ids` 等基础字段 + 所有属性的动态字段，含停用属性，避免启停触发重建）、sortable（`min_price/max_price/sales_count/total_stock/created_at/updated_at`）、typoTolerance、`maxTotalHits`（`SEARCH_MAX_TOTAL_HITS`，默认 `10000`）等。
- 哈希存入 `search_state.settings_hash:spu_search`。`ensureIndexSettings` 仍比对数据库属性字典生成的哈希，但每个 tick 也会读取 Meilisearch 实际 settings 做语义比较（忽略默认字段与集合顺序差异），不一致时重新写入，修复外部重置/切换实例导致的漂移。`ensureIndex` 只把 404 / `index_not_found` 当作未创建，鉴权/网络/5xx 原样抛出。
- 搜索 worker 每个 tick 都会检查一次 settings；属性新增/修改后下一次 tick 自动生效。
- 搜索接口在 Meilisearch 返回 `invalid_search_facets` / `invalid_search_filter`（设置尚未同步的短暂窗口）时按退避重试（200/400/600ms），避免刚加属性即 503。

### outbox 同步与重试

- 所有商品写操作（创建、更新、状态变更、删除、分类移动影响子树商品）在事务内 `enqueueProductSearchEvent(tx, productId)` 写入/聚合 outbox；品牌/分类的名称或 slug 变更、属性结构变更、预设值更新在各自事务内调用 `enqueueProductsByBrand` / `enqueueProductsByCategory` / `enqueueProductsByAttribute` fan-out helper。冲突更新始终将 `op` 设为 `upsert`。
- worker（`worker:search`，默认每 `SEARCH_WORKER_INTERVAL_MS=1000` 毫秒 tick，`SEARCH_OUTBOX_BATCH_SIZE=100`）通过 PostgreSQL 会话级 advisory lock 单飞领取 outbox（`FOR UPDATE SKIP LOCKED`）；处理超过 5 分钟的 processing 记录回收为 `status=3` 并按失败计入 `retry_count`、按 `2^retryCount` 秒指数退避（达到 `maxRetries` 后标记 `status=4` dead），不会改回 `pending` 从而与同商品新的 pending 行撞部分唯一索引。
- 处理时重建该商品的搜索文档并写入/删除 Meilisearch 文档；失败按 `2^retryCount` 秒指数退避（上限 300s），`maxRetries = 10` 后标记 dead（status=4），错误记录在 `last_error`。

### 全量重建（reindex）

1. `POST /api/product/search/reindex`（权限 `product:search:reindex`）或 `search:reindex` 脚本插入 `search_job`。
2. worker 必须先取得 outbox advisory lock（与 outbox worker 互斥）再取得 reindex lock；创建临时索引 `${indexName}_v${timestamp}`，应用最新 settings，keyset 分页导入所有在售商品，对当前 pending/retry 事件做只读有限轮追平（不修改 outbox 的 status/processed_at），调用 Meilisearch `swapIndexes` 原子切换，再释放锁并删除旧索引。
3. 追平只把当前文档写入临时索引；swap 成功后待处理事件仍由常规 outbox worker 对新基础索引幂等重放。swap 失败只清理临时索引，事件保持 pending/retry，下次可重试，不会出现“live 索引未收到更新但事件已 done”。reindex 任务 `status=1` 超过 30 分钟会被标记失败回收。
4. `GET /api/product/search/status` 返回 outbox 各状态计数、最近 10 条任务、Meilisearch 文档数与可用性；`getStats` 使用 master key（search-only key 没有 `stats.get` 权限）。

### 公开搜索接口

`GET /api/search/products`（无需登录，Redis 按客户端 IP 固定窗口限流 `SEARCH_RATE_LIMIT_PER_MIN` 默认 120/分钟；只有 `TRUST_PROXY_HOPS > 0` 才信任 `X-Forwarded-For`，否则使用 TCP 连接地址；Redis 异常时跳过限流）。公开搜索服务进程只要求 `MEILI_SEARCH_KEY`（生产必填），不要求持有 master key：

| 参数 | 说明 |
| --- | --- |
| `q` | 关键词（≤100 字） |
| `brandId` / `categoryId` | UUID；品牌按商品所属品牌匹配；分类按商品所属类目匹配，选择父分类时会命中所属类目在其祖先链内的商品 |
| `priceMin` / `priceMax` | 价格区间（≥0，按 `min_price`/`max_price` 过滤） |
| `inStock` | `true/false`；false 匹配 `total_stock = 0` |
| `attr_<code>` | enum/multi_enum/bool 属性筛选；多值用逗号分隔或重复参数；值内逗号写成 `\,`、反斜杠写成 `\\`；单个值长度上限 255（覆盖预设值与自由值） |
| `attr_<code>_min` / `attr_<code>_max` | number 属性范围筛选 |
| `sort` | `relevance`（默认）/ `price_asc` / `price_desc` / `sales_desc` / `newest` |
| `page` / `pageSize` | 默认 1 / 20，pageSize ≤ 100；`page * pageSize` 超出 `maxTotalHits`（默认 10000）返回 400 |

未知参数或非法值返回 400；返回 `{ items, total, page, pageSize, facets: { brands, categories, attributes }, processingTimeMs }`，其中 `facets.attributes` 按启用的 enum/multi_enum/bool 属性返回值分布。

## 管理后台

- 路由 `/product`（菜单名「商品」），子页面：商品列表（`/product/product`）、新增（`/product/product/create`）、编辑（`/product/product/edit/:id`）、品牌管理（`/product/brand`）、分类管理（`/product/category`）、属性管理（`/product/attribute`），按对应权限码显示 / 操作（`v-access:code`）。
- **商品列表**：关键词、状态、品牌、分类（树）筛选；展示主图、商品名称（副行显示 SPU 编码）、品牌、分类、价格区间、库存、状态；操作含编辑、上架/下架、删除；工具栏含新增商品与「重建搜索索引」。
- **商品新增/编辑**：品牌、分类各单选（分类只能选启用状态的叶子类目并决定属性模板）；动态类目属性表单（按生效模板渲染预设/自由输入控件、multi_enum 多值、数值单位、必填校验）；商品描述（纯文本摘要）；**商品详情富文本编辑器**（见上文「商品详情富文本」，支持标题/格式/列表/链接/颜色/对齐/图片上传与预览，保存后回显）；Slug 输入（新增留空按名称/SPU 编码自动生成，编辑留空保持不变）；商品图集（上传、预览、设为主图、删除）；规格维度勾选 + 笛卡尔积生成 SKU 表格（编码、名称、价格、库存、SKU 图、保留已有 SKU 并支持新增/组合变化）；保存带乐观锁 `version`，创建后跳转编辑页。
- **分类管理**：vxe 树表格（展示 Slug）；新增顶级/子分类、编辑（Slug、图标、排序、状态）、移动（选择新父级，禁用自身及子树）、删除、模板配置抽屉（本类目绑定编辑 + 生效模板只读表）。
- **品牌管理**：列表/搜索/分页（展示 Slug，关键词匹配名称或 Slug）、Slug 编辑、Logo 上传、排序/状态、增删改。
- **属性管理**：属性列表（编码、类型、值来源、值数量）、新增/编辑（类型与值来源创建后约束提示）、预设值维护（增删改）。

## API 一览（`/api` 前缀）

- 存储：`POST /storage/presign`（需 `storage:upload`）、`PUT /storage/fs/upload`（fs 驱动）、`GET /storage/fs/*`（fs 读取，签名）。
- 品牌 `/product/brands`：`GET /`（分页/关键词/状态，返回 `slug`，关键词匹配名称或 `slug`）、`GET /options`、`POST /`、`PUT /:id`、`DELETE /:id`；创建/更新支持可选 `slug`。
- 分类 `/product/categories`：`GET /tree`、`GET /options`（均返回 `slug`）、`POST /`（被默认商品引用的父分类返回 409，支持可选 `slug`）、`PUT /:id`（支持可选 `slug`）、`PUT /:id/move`（目标被默认商品引用返回 409）、`GET/PUT /:id/template`（均返回 `{ effective, own }`）、`DELETE /:id`（最后子分类删除后恢复父 `isLeaf`）。
- 属性 `/product/attributes`：`GET /`、`GET /options`、`GET /:id`、`POST /`、`PUT /:id`、`DELETE /:id`、`POST /:id/values`、`PUT /:id/values/:valueId`、`DELETE /:id/values/:valueId`。
- 商品 `/product/products`：`GET /`（keyword/status/brandId/categoryId/分页，返回 `slug` 及聚合价格/库存/主图；keyword 匹配名称/SPU 编码/slug）、`GET /:id`（返回 `slug` 与 `detailHtml`，其中详情图 `src` 已按当前存储配置回填）、`POST /`、`PUT /:id`（乐观锁，支持可选 `slug`；`POST`/`PUT` 接受可选 `detailHtml`，服务端清洗、校验详情图后落库并返回完整商品详情）、`PATCH /:id/status`（请求体 `{ status, version }`，版本不一致 409）、`DELETE /:id`。
- 搜索运维 `/product/search`：`POST /reindex`、`GET /status`。
- 公开搜索：`GET /search/products`。
- 健康检查：`GET /health/ready` 并行检查 database、redis、storage（驱动 `checkReady()`：fs 根目录 / S3 HeadBucket / OSS 桶信息）、search（Meilisearch health，无需 master key），全部通过才返回 ready。

权限码（`db:seed` 写入）：`product:brand:*`、`product:category:*`、`product:attribute:*`、`product:product:*`（list/create/update/delete）、`product:search:reindex` 与 `storage:upload`。`super` 角色自动拥有全部权限；默认只读 `admin` 角色不包含上传写权限；自定义角色建议同时授予相关 `*:list`（商品编辑页加载详情与品牌/分类/属性选项分别需要对应查询权限）。

## 环境变量（`apps/server/.env`）

- 服务基础：`PORT`、`DATABASE_URL`、`REDIS_URL`、`AUTH_*`、`TRUST_PROXY_HOPS`（默认 0，不信任 `X-Forwarded-For`）、`ALLOW_INSECURE_DEV_SECRETS`（仅本地开发显式开启，生产始终拒绝仓库占位密钥）、`AUTH_LOGIN_IP_RATE_LIMIT_PER_MIN`（60）、`AUTH_REGISTER_IP_RATE_LIMIT_PER_MIN`（10）、`SEED_*`（生产 `db:seed` 要求显式强管理员口令）。
- 存储：`STORAGE_DRIVER`（fs | s3 | oss）、`STORAGE_PRESIGN_TTL`（默认 300s）、`STORAGE_PUBLIC_BASE_URL`；
  - s3：`STORAGE_S3_ENDPOINT`、`STORAGE_S3_PUBLIC_ENDPOINT`（浏览器可达地址）、`STORAGE_S3_REGION`、`STORAGE_S3_BUCKET`、`STORAGE_S3_ACCESS_KEY_ID`、`STORAGE_S3_SECRET_ACCESS_KEY`、`STORAGE_S3_FORCE_PATH_STYLE`（false 且未显式配置公开基址时默认使用 virtual-host 形式）；
  - fs：`STORAGE_FS_ROOT`、`STORAGE_FS_SECRET`（必须显式 ≥32 位强密钥，生产拒绝仓库已知开发值）、`STORAGE_FS_PUBLIC_BASE_URL`；
  - oss：`STORAGE_OSS_REGION`（缺失 `oss-` 前缀时自动补全）、`STORAGE_OSS_BUCKET`、`STORAGE_OSS_ACCESS_KEY_ID`、`STORAGE_OSS_ACCESS_KEY_SECRET`、`STORAGE_OSS_ENDPOINT`、`STORAGE_OSS_PUBLIC_BASE_URL`（仅用于公开读 URL）、`STORAGE_OSS_CNAME`（默认 false；为 true 时 endpoint 必须是绑定 Bucket 的自定义域名）、`STORAGE_OSS_SECURE`；
  - 运维：`RUSTFS_CORS_ALLOWED_ORIGINS`（compose 与 `storage:init` 读取，默认 `http://localhost:5666,http://127.0.0.1:5666`）、`STORAGE_GC_GRACE_HOURS`（默认 24）。
- 搜索：`MEILI_HOST`（默认 `http://127.0.0.1:7700`）、`MEILI_MASTER_KEY`（worker/脚本/运维状态需要，生产 ≥16 位）、`MEILI_SEARCH_KEY`（公开搜索与健康检查使用；生产必填，非生产缺失时回退 master）、`SEARCH_RATE_LIMIT_PER_MIN`（120）、`SEARCH_MAX_TOTAL_HITS`（10000）、`SEARCH_WORKER_INTERVAL_MS`（1000）、`SEARCH_OUTBOX_BATCH_SIZE`（100）。

## 本地启动与运维脚本

```bash
# 1. 启动 RustFS（S3）与 Meilisearch
docker compose --env-file apps/server/.env up -d

# 2. 迁移与种子（含权限码；生产需 NODE_ENV=production 且显式提供强口令）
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

- 服务端单测：`pnpm_config_pm_on_fail=ignore pnpm -F @vben/server exec vitest run`，覆盖存储（fs/s3/oss、配置、GC 参数、路由、就绪探测）、商品纯函数（分类树/模板/校验/规格/详情富文本清洗与图片回填、数值与排序边界、预设值更新计划）、搜索（配置、settings 语义比较与实际校对、文档构建、筛选与转义、分页边界、outbox/reindex 锁、状态接口）、认证（Lua 轮换结果、限流、env/seed 安全、路由流程）等。真实 Redis 的 Lua 集成测试默认跳过，可用 `AUTH_TEST_REDIS_URL=redis://127.0.0.1:6379/15` 显式运行。
- 类型检查 / lint：`pnpm_config_pm_on_fail=ignore pnpm -F @vben/server typecheck`、`pnpm_config_pm_on_fail=ignore pnpm -F @vben/admin typecheck`，以及仓库根目录 eslint / oxlint / oxfmt / stylelint 检查。
- 端到端验证（本地服务 + RustFS + Meilisearch + worker）：登录 → presign 上传（校验 400）→ 品牌/分类/属性/模板 → 创建 SPU/SKU（含多值属性、自由数值、图集、富文本详情与详情图）→ 列表筛选与聚合 → 乐观锁 409/更新新增 SKU → 搜索索引与各类筛选/facets/排序/分页/非法参数 400 → 上架下架同步 → reindex 任务完成与文档数校验 → 删除商品后搜索移除。详情富文本还验证了：外链/未上传图片、脚本与事件属性被拒绝或清洗，读取回填图片地址、数据库只存 data-key；后台编辑器实际走通「输入文字/加粗 → 上传图片 → 保存 → 刷新回显」。
