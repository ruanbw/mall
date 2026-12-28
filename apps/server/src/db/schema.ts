import type { AnyPgColumn } from 'drizzle-orm/pg-core';

import { sql } from 'drizzle-orm';
import {
  bigserial,
  boolean,
  check,
  index,
  integer,
  jsonb,
  numeric,
  pgTable,
  primaryKey,
  smallint,
  text,
  timestamp,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';

const timestamps = {
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
};

/**
 * 系统用户（后台管理员）。
 * status: 1 启用 / 0 禁用；token_version 变化后旧 access token 立即失效。
 */
export const sysUser = pgTable('sys_user', {
  id: uuid('id').primaryKey().defaultRandom(),
  username: varchar('username', { length: 64 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  realName: varchar('real_name', { length: 64 }).notNull().default(''),
  avatar: text('avatar').notNull().default(''),
  status: smallint('status').notNull().default(1),
  tokenVersion: integer('token_version').notNull().default(0),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  ...timestamps,
});

/** 系统角色 */
export const sysRole = pgTable('sys_role', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', { length: 64 }).notNull().unique(),
  name: varchar('name', { length: 64 }).notNull(),
  status: smallint('status').notNull().default(1),
  remark: text('remark').notNull().default(''),
  ...timestamps,
});

/** 系统权限（权限码，如 system:user:list） */
export const sysPermission = pgTable('sys_permission', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', { length: 128 }).notNull().unique(),
  name: varchar('name', { length: 64 }).notNull(),
  remark: text('remark').notNull().default(''),
  ...timestamps,
});

export const sysUserRole = pgTable(
  'sys_user_role',
  {
    userId: uuid('user_id')
      .notNull()
      .references(() => sysUser.id, { onDelete: 'cascade' }),
    roleId: uuid('role_id')
      .notNull()
      .references(() => sysRole.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.userId, table.roleId] })],
);

export const sysRolePermission = pgTable(
  'sys_role_permission',
  {
    roleId: uuid('role_id')
      .notNull()
      .references(() => sysRole.id, { onDelete: 'cascade' }),
    permissionId: uuid('permission_id')
      .notNull()
      .references(() => sysPermission.id, { onDelete: 'cascade' }),
  },
  (table) => [primaryKey({ columns: [table.roleId, table.permissionId] })],
);

/**
 * 客户端用户（C 端）。当前仅支持用户名 + password，手机号/邮箱等后续再加列。
 * status: 1 启用 / 0 禁用；token_version 变化后旧 access token 立即失效。
 */
export const clientUser = pgTable('client_user', {
  id: uuid('id').primaryKey().defaultRandom(),
  username: varchar('username', { length: 64 }).notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  nickname: varchar('nickname', { length: 64 }).notNull().default(''),
  avatar: text('avatar').notNull().default(''),
  status: smallint('status').notNull().default(1),
  tokenVersion: integer('token_version').notNull().default(0),
  lastLoginAt: timestamp('last_login_at', { withTimezone: true }),
  ...timestamps,
});

export type SysUser = typeof sysUser.$inferSelect;
export type ClientUser = typeof clientUser.$inferSelect;

// ==================== 商品模块 ====================

/** 品牌 */
export const productBrand = pgTable('product_brand', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: varchar('name', { length: 64 }).notNull().unique(),
  slug: varchar('slug', { length: 128 }).notNull().unique(),
  logoKey: text('logo_key').notNull().default(''),
  description: text('description').notNull().default(''),
  sort: integer('sort').notNull().default(0),
  status: smallint('status').notNull().default(1),
  ...timestamps,
});

/**
 * 商品分类（多级树，最多 4 级；只允许商品挂叶子类目）。
 * ancestor_ids 含自身与所有祖先（[self, parent, ..., root]），用于子树查询与搜索索引展开；
 * is_leaf 在增删子分类时于同一事务维护。
 */
export const productCategory = pgTable(
  'product_category',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    parentId: uuid('parent_id').references(
      (): AnyPgColumn => productCategory.id,
      { onDelete: 'restrict' },
    ),
    name: varchar('name', { length: 64 }).notNull(),
    slug: varchar('slug', { length: 128 }).notNull().unique(),
    level: smallint('level').notNull().default(1),
    ancestorIds: uuid('ancestor_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    isLeaf: boolean('is_leaf').notNull().default(true),
    iconKey: text('icon_key').notNull().default(''),
    sort: integer('sort').notNull().default(0),
    status: smallint('status').notNull().default(1),
    ...timestamps,
  },
  (table) => [
    index('product_category_parent_id_idx').on(table.parentId),
    index('product_category_ancestor_ids_idx').using('gin', table.ancestorIds),
  ],
);

/**
 * 属性字典（全局唯一 code，创建后不可变；code 也是搜索索引字段名 attr_<code> 的来源）。
 * input_type: enum | multi_enum | number | text | bool
 * value_source: preset（使用 product_attribute_value 预设值）| free（允许自由填写）
 */
export const productAttribute = pgTable('product_attribute', {
  id: uuid('id').primaryKey().defaultRandom(),
  code: varchar('code', { length: 40 }).notNull().unique(),
  name: varchar('name', { length: 64 }).notNull(),
  inputType: varchar('input_type', { length: 16 }).notNull().default('enum'),
  unit: varchar('unit', { length: 16 }).notNull().default(''),
  valueSource: varchar('value_source', { length: 16 })
    .notNull()
    .default('preset'),
  status: smallint('status').notNull().default(1),
  ...timestamps,
});

/** 属性预设值（value_text 展示值 / numeric_value 数值归一化值，便于范围筛选） */
export const productAttributeValue = pgTable(
  'product_attribute_value',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    attributeId: uuid('attribute_id')
      .notNull()
      .references(() => productAttribute.id, { onDelete: 'cascade' }),
    valueText: varchar('value_text', { length: 128 }).notNull(),
    numericValue: numeric('numeric_value', { precision: 18, scale: 4 }),
    sort: integer('sort').notNull().default(0),
    status: smallint('status').notNull().default(1),
    ...timestamps,
  },
  (table) => [
    uniqueIndex('product_attribute_value_attr_text_uq').on(
      table.attributeId,
      table.valueText,
    ),
  ],
);

/**
 * 类目属性模板：决定某类目下商品有哪些属性、是否必填/可筛选/可搜索、是否 SKU 规格维度。
 * 生效规则：沿类目祖先链合并，同一 attribute 以离叶子最近的类目配置为准（nearest wins）。
 */
export const productCategoryAttribute = pgTable(
  'product_category_attribute',
  {
    categoryId: uuid('category_id')
      .notNull()
      .references(() => productCategory.id, { onDelete: 'cascade' }),
    attributeId: uuid('attribute_id')
      .notNull()
      .references(() => productAttribute.id, { onDelete: 'restrict' }),
    isRequired: boolean('is_required').notNull().default(false),
    isFilterable: boolean('is_filterable').notNull().default(true),
    isSearchable: boolean('is_searchable').notNull().default(true),
    isVariantSpec: boolean('is_variant_spec').notNull().default(false),
    sort: integer('sort').notNull().default(0),
    ...timestamps,
  },
  (table) => [primaryKey({ columns: [table.categoryId, table.attributeId] })],
);

/**
 * 商品 SPU。
 * brand_id / category_id 为默认（主）品牌与默认（主）类目（叶子），SKU 继承不单独存；
 * 附加品牌/分类见 product_brand_rel / product_category_rel。
 * status: 0 草稿 / 1 在售 / 2 下架；version 乐观锁。
 */
export const product = pgTable(
  'product',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    spuCode: varchar('spu_code', { length: 64 }).notNull().unique(),
    slug: varchar('slug', { length: 128 }).notNull().unique(),
    name: varchar('name', { length: 128 }).notNull(),
    subtitle: varchar('subtitle', { length: 255 }).notNull().default(''),
    brandId: uuid('brand_id')
      .notNull()
      .references(() => productBrand.id, { onDelete: 'restrict' }),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => productCategory.id, { onDelete: 'restrict' }),
    description: text('description').notNull().default(''),
    salesCount: integer('sales_count').notNull().default(0),
    sort: integer('sort').notNull().default(0),
    status: smallint('status').notNull().default(0),
    version: integer('version').notNull().default(1),
    ...timestamps,
  },
  (table) => [
    index('product_brand_id_idx').on(table.brandId),
    index('product_category_id_idx').on(table.categoryId),
    index('product_status_idx').on(table.status),
  ],
);

/** 商品附加品牌 */
export const productBrandRel = pgTable(
  'product_brand_rel',
  {
    productId: uuid('product_id')
      .notNull()
      .references(() => product.id, { onDelete: 'cascade' }),
    brandId: uuid('brand_id')
      .notNull()
      .references(() => productBrand.id, { onDelete: 'restrict' }),
  },
  (table) => [
    primaryKey({ columns: [table.productId, table.brandId] }),
    index('product_brand_rel_brand_id_idx').on(table.brandId),
  ],
);

/** 商品附加分类（展示/搜索用，不决定属性模板） */
export const productCategoryRel = pgTable(
  'product_category_rel',
  {
    productId: uuid('product_id')
      .notNull()
      .references(() => product.id, { onDelete: 'cascade' }),
    categoryId: uuid('category_id')
      .notNull()
      .references(() => productCategory.id, { onDelete: 'restrict' }),
  },
  (table) => [
    primaryKey({ columns: [table.productId, table.categoryId] }),
    index('product_category_rel_category_id_idx').on(table.categoryId),
  ],
);

/** 商品图集（数据库只存 object key；主图 = sort 最小的一张） */
export const productImage = pgTable(
  'product_image',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    productId: uuid('product_id')
      .notNull()
      .references(() => product.id, { onDelete: 'cascade' }),
    objectKey: text('object_key').notNull(),
    sort: integer('sort').notNull().default(0),
    ...timestamps,
  },
  (table) => [index('product_image_product_id_idx').on(table.productId)],
);

/** 商品普通属性值（SPU 级描述属性，如 性别=女士） */
export const productAttributeValueRel = pgTable(
  'product_attribute_value_rel',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    productId: uuid('product_id')
      .notNull()
      .references(() => product.id, { onDelete: 'cascade' }),
    attributeId: uuid('attribute_id')
      .notNull()
      .references(() => productAttribute.id, { onDelete: 'restrict' }),
    valueId: uuid('value_id').references(() => productAttributeValue.id, {
      onDelete: 'restrict',
    }),
    valueText: varchar('value_text', { length: 255 }).notNull().default(''),
    numericValue: numeric('numeric_value', { precision: 18, scale: 4 }),
    sort: integer('sort').notNull().default(0),
    ...timestamps,
  },
  (table) => [
    index('product_attr_value_rel_product_id_idx').on(table.productId),
    index('product_attr_value_rel_attribute_id_idx').on(table.attributeId),
    index('product_attr_value_rel_value_id_idx').on(table.valueId),
  ],
);

/** SKU。status: 1 启用 / 0 停用（更新时省略的 SKU 置为停用而非硬删） */
export const productSku = pgTable(
  'product_sku',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    productId: uuid('product_id')
      .notNull()
      .references(() => product.id, { onDelete: 'cascade' }),
    skuCode: varchar('sku_code', { length: 64 }).notNull().unique(),
    name: varchar('name', { length: 128 }).notNull().default(''),
    price: numeric('price', { precision: 12, scale: 2 }).notNull(),
    marketPrice: numeric('market_price', { precision: 12, scale: 2 })
      .notNull()
      .default('0'),
    costPrice: numeric('cost_price', { precision: 12, scale: 2 })
      .notNull()
      .default('0'),
    stock: integer('stock').notNull().default(0),
    imageKey: text('image_key').notNull().default(''),
    /** 规范化规格组合：`code=valueId|code=valueId`（按 code 升序），用于同商品防重 */
    specKey: text('spec_key').notNull().default(''),
    /** 规格快照 { [attributeCode]: attributeValueId }；真相源为 product_sku_spec_value */
    specs: jsonb('specs').$type<Record<string, string>>().notNull().default({}),
    sort: integer('sort').notNull().default(0),
    status: smallint('status').notNull().default(1),
    ...timestamps,
  },
  (table) => [
    index('product_sku_product_id_idx').on(table.productId),
    uniqueIndex('product_sku_product_spec_uq')
      .on(table.productId, table.specKey)
      .where(sql`"status" = 1`),
    check(
      'product_sku_price_check',
      sql`price >= 0 AND market_price >= 0 AND cost_price >= 0`,
    ),
    check('product_sku_stock_check', sql`stock >= 0`),
  ],
);

/** SKU 规格值（规格真相源；SKU.specs 为其 JSONB 快照） */
export const productSkuSpecValue = pgTable(
  'product_sku_spec_value',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    skuId: uuid('sku_id')
      .notNull()
      .references(() => productSku.id, { onDelete: 'cascade' }),
    attributeId: uuid('attribute_id')
      .notNull()
      .references(() => productAttribute.id, { onDelete: 'restrict' }),
    attributeValueId: uuid('attribute_value_id')
      .notNull()
      .references(() => productAttributeValue.id, { onDelete: 'restrict' }),
    valueText: varchar('value_text', { length: 128 }).notNull(),
    numericValue: numeric('numeric_value', { precision: 18, scale: 4 }),
    ...timestamps,
  },
  (table) => [
    uniqueIndex('product_sku_spec_value_sku_attr_uq').on(
      table.skuId,
      table.attributeId,
    ),
    index('product_sku_spec_value_value_idx').on(table.attributeValueId),
  ],
);

/**
 * 搜索同步事件表（outbox，按商品聚合，与业务写库同事务提交）。
 * 无外键：商品硬删后仍需保留 tombstone 事件。
 * status: 0 pending / 1 processing / 2 done / 3 待重试 / 4 dead
 */
export const searchOutbox = pgTable(
  'search_outbox',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    productId: uuid('product_id').notNull(),
    op: varchar('op', { length: 16 }).notNull().default('upsert'),
    status: smallint('status').notNull().default(0),
    retryCount: integer('retry_count').notNull().default(0),
    nextRetryAt: timestamp('next_retry_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    lockedAt: timestamp('locked_at', { withTimezone: true }),
    lastError: text('last_error').notNull().default(''),
    createdAt: timestamp('created_at', { withTimezone: true })
      .notNull()
      .defaultNow(),
    processedAt: timestamp('processed_at', { withTimezone: true }),
  },
  (table) => [
    uniqueIndex('search_outbox_pending_uq')
      .on(table.productId)
      .where(sql`"status" = 0`),
    index('search_outbox_claim_idx').on(
      table.status,
      table.nextRetryAt,
      table.id,
    ),
  ],
);

/** 搜索运维任务（如全量重建 reindex），由 API 入队、worker 领取执行 */
export const searchJob = pgTable('search_job', {
  id: bigserial('id', { mode: 'number' }).primaryKey(),
  type: varchar('type', { length: 32 }).notNull(),
  /** 0 pending / 1 running / 2 done / 3 failed */
  status: smallint('status').notNull().default(0),
  error: text('error').notNull().default(''),
  createdAt: timestamp('created_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
  startedAt: timestamp('started_at', { withTimezone: true }),
  finishedAt: timestamp('finished_at', { withTimezone: true }),
});

/** 搜索内部状态键值（如 settings 哈希） */
export const searchState = pgTable('search_state', {
  key: varchar('key', { length: 64 }).primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .notNull()
    .defaultNow(),
});

export type Product = typeof product.$inferSelect;
export type ProductAttribute = typeof productAttribute.$inferSelect;
export type ProductAttributeValue = typeof productAttributeValue.$inferSelect;
export type ProductBrand = typeof productBrand.$inferSelect;
export type ProductCategory = typeof productCategory.$inferSelect;
export type ProductImage = typeof productImage.$inferSelect;
export type ProductSku = typeof productSku.$inferSelect;
export type ProductSkuSpecValue = typeof productSkuSpecValue.$inferSelect;
export type SearchJob = typeof searchJob.$inferSelect;
export type SearchOutbox = typeof searchOutbox.$inferSelect;
