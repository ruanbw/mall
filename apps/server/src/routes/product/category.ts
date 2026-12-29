// cspell:ignore xact
import type { AppDatabase } from '../../db/client.js';
import type { ProductCategory } from '../../db/schema.js';
import type {
  CategoryTreeInput,
  CategoryTreeNode,
} from '../../lib/product/master-data.js';
import type { AppEnv } from '../../types.js';

import { randomUUID } from 'node:crypto';

import { and, asc, eq, inArray, like, ne, or } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import {
  product,
  productAttribute,
  productCategory,
  productCategoryAttribute,
} from '../../db/schema.js';
import { lockCategoryTree } from '../../lib/product/locks.js';
import {
  buildCategoryTree,
  compareCategorySiblings,
  findPgError,
  isForeignKeyViolation,
  isUniqueViolation,
  normalizeTemplateBindings,
  planCategoryMove,
  planCategoryPlacement,
  resolveCategoryPathNames,
  validateTemplateBindingAttributes,
} from '../../lib/product/master-data.js';
import {
  buildSlugBase,
  pickAvailableSlug,
  slugInputSchema,
} from '../../lib/product/slug.js';
import { INT32_MAX, INT32_MIN } from '../../lib/product/spec.js';
import { loadEffectiveCategoryTemplate } from '../../lib/product/template-db.js';
import { readJsonObject } from '../../lib/request.js';
import { fail, ok } from '../../lib/response.js';
import { enqueueProductsByCategory } from '../../lib/search/outbox.js';
import { getStorage } from '../../lib/storage/index.js';
import {
  StorageValidationError,
  verifyUploadedObject,
} from '../../lib/storage/policy.js';
import { requireAuth } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/permission.js';

const NOT_FOUND = '分类不存在';
const PARENT_NOT_FOUND = '父级分类不存在';
const CATEGORY_REFERENCED = '分类仍被商品引用，无法删除';
const DUPLICATE_SLUG = 'Slug 已存在';
const CATEGORY_HAS_PRODUCTS = '分类已被商品引用，不能新增或移入子分类';
const CATEGORY_DELETE_HAS_CHILDREN = '请先删除子分类';

type DbExecutor =
  | AppDatabase
  | Parameters<Parameters<AppDatabase['transaction']>[0]>[0];

type RouteErrorStatus = 400 | 404 | 409;

class HttpFail extends Error {
  readonly status: RouteErrorStatus;

  constructor(status: RouteErrorStatus, message: string) {
    super(message);
    this.name = 'HttpFail';
    this.status = status;
  }
}

const categoryRoutes = new Hono<AppEnv>();

const statusSchema = z.union([z.literal(0), z.literal(1)], {
  error: '状态值只能为 0 或 1',
});

const idSchema = z
  .uuid('ID 格式不合法')
  .transform((value) => value.toLowerCase());

const sortSchema = z
  .number({ error: '排序值必须为整数' })
  .int({ error: '排序值必须为整数' })
  .min(INT32_MIN, { error: '排序值超出范围' })
  .max(INT32_MAX, { error: '排序值超出范围' });

const createBodySchema = z.object({
  name: z
    .string({ error: '分类名称不能为空' })
    .trim()
    .min(1, { error: '分类名称不能为空' })
    .max(64, { error: '分类名称不能超过 64 个字符' }),
  slug: slugInputSchema,
  parentId: z
    .uuid('父级分类 ID 格式不合法')
    .transform((value) => value.toLowerCase())
    .nullable()
    .optional(),
  iconKey: z
    .string({ error: '图标对象 key 格式不合法' })
    .max(512, { error: '图标对象 key 不能超过 512 个字符' })
    .default(''),
  sort: sortSchema.default(0),
  status: statusSchema.default(1),
});

const updateBodySchema = z.object({
  name: z
    .string({ error: '分类名称格式不合法' })
    .trim()
    .min(1, { error: '分类名称不能为空' })
    .max(64, { error: '分类名称不能超过 64 个字符' })
    .optional(),
  slug: slugInputSchema,
  iconKey: z
    .string({ error: '图标对象 key 格式不合法' })
    .max(512, { error: '图标对象 key 不能超过 512 个字符' })
    .optional(),
  sort: sortSchema.optional(),
  status: statusSchema.optional(),
});

const moveBodySchema = z.object({
  parentId: z
    .uuid('父级分类 ID 格式不合法')
    .transform((value) => value.toLowerCase())
    .nullable(),
});

const templateBindingSchema = z.object(
  {
    attributeId: z
      .uuid('属性 ID 格式不合法')
      .transform((value) => value.toLowerCase()),
    isRequired: z.boolean({ error: '是否必填必须为布尔值' }),
    isFilterable: z.boolean({ error: '是否可筛选必须为布尔值' }),
    isSearchable: z.boolean({ error: '是否可搜索必须为布尔值' }),
    isVariantSpec: z.boolean({ error: '是否为 SKU 规格维度必须为布尔值' }),
    sort: sortSchema,
  },
  { error: '绑定配置格式不合法' },
);

const templateBodySchema = z.object({
  bindings: z
    .array(templateBindingSchema, { error: '绑定列表格式不合法' })
    .max(200, { error: '绑定属性数量不能超过 200 个' }),
});

/** 分类是否被商品（product.category_id）引用 */
async function hasProducts(
  db: DbExecutor,
  categoryId: string,
): Promise<boolean> {
  const [row] = await db
    .select({ id: product.id })
    .from(product)
    .where(eq(product.categoryId, categoryId))
    .limit(1);
  return Boolean(row);
}

async function loadOwnCategoryTemplate(db: DbExecutor, categoryId: string) {
  return db
    .select({
      attributeId: productCategoryAttribute.attributeId,
      isRequired: productCategoryAttribute.isRequired,
      isFilterable: productCategoryAttribute.isFilterable,
      isSearchable: productCategoryAttribute.isSearchable,
      isVariantSpec: productCategoryAttribute.isVariantSpec,
      sort: productCategoryAttribute.sort,
    })
    .from(productCategoryAttribute)
    .where(eq(productCategoryAttribute.categoryId, categoryId))
    .orderBy(
      asc(productCategoryAttribute.sort),
      asc(productCategoryAttribute.attributeId),
    );
}

async function resolveIconUrl(iconKey: string): Promise<string> {
  if (!iconKey) {
    return '';
  }
  try {
    return await getStorage().getUrl(iconKey);
  } catch {
    return '';
  }
}

async function validateIconKey(iconKey: string): Promise<null | string> {
  try {
    await verifyUploadedObject(getStorage(), iconKey, ['category']);
    return null;
  } catch (error) {
    if (error instanceof StorageValidationError) {
      return error.message;
    }
    throw error;
  }
}

function toCategoryNodeFields(
  row: ProductCategory,
  iconUrl: string,
): CategoryTreeInput {
  return {
    id: row.id,
    parentId: row.parentId,
    name: row.name,
    slug: row.slug,
    level: row.level,
    isLeaf: row.isLeaf,
    iconKey: row.iconKey,
    iconUrl,
    sort: row.sort,
    status: row.status,
    ancestorIds: row.ancestorIds,
  };
}

async function mapCategoryNode(
  row: ProductCategory,
): Promise<CategoryTreeNode> {
  return {
    ...toCategoryNodeFields(row, await resolveIconUrl(row.iconKey)),
    children: [],
  };
}

categoryRoutes.get(
  '/tree',
  requireAuth('admin'),
  requirePermission('product:category:list'),
  async (c) => {
    const rows = await c.var.db.select().from(productCategory);
    const iconUrls = await Promise.all(
      rows.map((row) => resolveIconUrl(row.iconKey)),
    );
    const nodes = rows.map((row, index) =>
      toCategoryNodeFields(row, iconUrls[index] ?? ''),
    );
    return ok(c, buildCategoryTree(nodes));
  },
);

categoryRoutes.get(
  '/options',
  requireAuth('admin'),
  requirePermission('product:category:list'),
  async (c) => {
    const rows = await c.var.db
      .select({
        id: productCategory.id,
        name: productCategory.name,
        slug: productCategory.slug,
        level: productCategory.level,
        parentId: productCategory.parentId,
        ancestorIds: productCategory.ancestorIds,
        sort: productCategory.sort,
        status: productCategory.status,
        isLeaf: productCategory.isLeaf,
      })
      .from(productCategory);
    const nameById = new Map(rows.map((row) => [row.id, row.name]));
    const options = rows
      .filter((row) => row.status === 1 && row.isLeaf)
      .toSorted(compareCategorySiblings)
      .map((row) => ({
        id: row.id,
        name: row.name,
        slug: row.slug,
        level: row.level,
        parentId: row.parentId,
        ancestorIds: row.ancestorIds,
        pathNames: resolveCategoryPathNames(row, nameById),
      }));
    return ok(c, options);
  },
);

categoryRoutes.post(
  '/',
  requireAuth('admin'),
  requirePermission('product:category:create'),
  async (c) => {
    const body = await readJsonObject(c);
    if (!body) {
      return fail(c, 400, '请求体必须是 JSON 对象');
    }
    const parsed = createBodySchema.safeParse(body);
    if (!parsed.success) {
      return fail(c, 400, parsed.error.issues[0]?.message ?? '参数错误');
    }
    const { iconKey, name, slug: inputSlug, sort, status } = parsed.data;
    const parentId = parsed.data.parentId ?? null;

    if (iconKey) {
      const iconError = await validateIconKey(iconKey);
      if (iconError) {
        return fail(c, 400, iconError);
      }
    }

    const autoSlug = inputSlug === undefined;
    const maxAttempts = autoSlug ? 3 : 1;
    for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
      try {
        const created = await c.var.db.transaction(async (tx) => {
          await lockCategoryTree(tx);
          let parent: null | {
            ancestorIds: string[];
            id: string;
            level: number;
          } = null;
          if (parentId !== null) {
            const [row] = await tx
              .select({
                id: productCategory.id,
                level: productCategory.level,
                ancestorIds: productCategory.ancestorIds,
              })
              .from(productCategory)
              .where(eq(productCategory.id, parentId))
              .for('update');
            if (!row) {
              throw new HttpFail(404, PARENT_NOT_FOUND);
            }
            if (await hasProducts(tx, parentId)) {
              throw new HttpFail(409, CATEGORY_HAS_PRODUCTS);
            }
            parent = row;
          }
          const id = randomUUID();
          const placement = planCategoryPlacement(id, parent);
          if (!placement.ok) {
            throw new HttpFail(400, placement.error);
          }
          let slug: string;
          if (inputSlug === undefined) {
            const base = buildSlugBase(name, 'category');
            const rows = await tx
              .select({ slug: productCategory.slug })
              .from(productCategory)
              .where(
                or(
                  eq(productCategory.slug, base),
                  like(productCategory.slug, `${base}-%`),
                ),
              );
            slug = pickAvailableSlug(
              base,
              rows.map((row) => row.slug),
            );
          } else {
            const [existingSlug] = await tx
              .select({ id: productCategory.id })
              .from(productCategory)
              .where(eq(productCategory.slug, inputSlug))
              .limit(1);
            if (existingSlug) {
              throw new HttpFail(409, DUPLICATE_SLUG);
            }
            slug = inputSlug;
          }
          const [row] = await tx
            .insert(productCategory)
            .values({
              id,
              parentId: placement.parentId,
              name,
              slug,
              level: placement.level,
              ancestorIds: placement.ancestorIds,
              isLeaf: true,
              iconKey,
              sort,
              status,
            })
            .returning();
          if (!row) {
            throw new Error('failed to create category');
          }
          if (placement.parentId !== null) {
            await tx
              .update(productCategory)
              .set({ isLeaf: false, updatedAt: new Date() })
              .where(eq(productCategory.id, placement.parentId));
          }
          return row;
        });
        return ok(c, await mapCategoryNode(created));
      } catch (error) {
        if (error instanceof HttpFail) {
          return fail(c, error.status, error.message);
        }
        const pgError = findPgError(error);
        // 自动 slug 与并发更新撞唯一索引时整体重试事务，重新挑选可用编号；
        // 显式 slug 冲突与其它唯一约束冲突直接返回 409。
        if (
          autoSlug &&
          attempt < maxAttempts - 1 &&
          pgError?.code === '23505' &&
          pgError.constraint === 'product_category_slug_unique'
        ) {
          continue;
        }
        if (isUniqueViolation(error)) {
          return fail(c, 409, DUPLICATE_SLUG);
        }
        throw error;
      }
    }
    return fail(c, 409, DUPLICATE_SLUG);
  },
);

categoryRoutes.put(
  '/:id',
  requireAuth('admin'),
  requirePermission('product:category:update'),
  async (c) => {
    const idParsed = idSchema.safeParse(c.req.param('id'));
    if (!idParsed.success) {
      return fail(c, 400, idParsed.error.issues[0]?.message ?? '参数错误');
    }
    const id = idParsed.data;

    const body = await readJsonObject(c);
    if (!body) {
      return fail(c, 400, '请求体必须是 JSON 对象');
    }
    const parsed = updateBodySchema.safeParse(body);
    if (!parsed.success) {
      return fail(c, 400, parsed.error.issues[0]?.message ?? '参数错误');
    }
    const { iconKey, name, slug: inputSlug, sort, status } = parsed.data;

    const [existing] = await c.var.db
      .select({ id: productCategory.id })
      .from(productCategory)
      .where(eq(productCategory.id, id))
      .limit(1);
    if (!existing) {
      return fail(c, 404, NOT_FOUND);
    }

    if (iconKey) {
      const iconError = await validateIconKey(iconKey);
      if (iconError) {
        return fail(c, 400, iconError);
      }
    }

    if (inputSlug !== undefined) {
      const [duplicateSlug] = await c.var.db
        .select({ id: productCategory.id })
        .from(productCategory)
        .where(
          and(eq(productCategory.slug, inputSlug), ne(productCategory.id, id)),
        )
        .limit(1);
      if (duplicateSlug) {
        return fail(c, 409, DUPLICATE_SLUG);
      }
    }

    const updates: {
      iconKey?: string;
      name?: string;
      slug?: string;
      sort?: number;
      status?: number;
    } = {};
    if (name !== undefined) {
      updates.name = name;
    }
    if (inputSlug !== undefined) {
      updates.slug = inputSlug;
    }
    if (iconKey !== undefined) {
      updates.iconKey = iconKey;
    }
    if (sort !== undefined) {
      updates.sort = sort;
    }
    if (status !== undefined) {
      updates.status = status;
    }

    try {
      const updated = await c.var.db.transaction(async (tx) => {
        // 与分类移动/结构变更串行化，避免改名/改 slug 时的搜索 fan-out 漏掉并发移入该子树的商品
        await lockCategoryTree(tx);
        // 以锁内读取的当前值为准判断是否影响搜索，避免并发更新导致漏发 outbox
        const [locked] = await tx
          .select({
            id: productCategory.id,
            name: productCategory.name,
            slug: productCategory.slug,
          })
          .from(productCategory)
          .where(eq(productCategory.id, id))
          .for('update');
        if (!locked) {
          throw new HttpFail(404, NOT_FOUND);
        }
        const affectsSearch =
          (name !== undefined && name !== locked.name) ||
          (inputSlug !== undefined && inputSlug !== locked.slug);
        const [row] = await tx
          .update(productCategory)
          .set({ ...updates, updatedAt: new Date() })
          .where(eq(productCategory.id, id))
          .returning();
        if (!row) {
          throw new HttpFail(404, NOT_FOUND);
        }
        // 分类改名或 Slug 变更会影响商品搜索文档，需重建该类目及子孙类目下商品的索引
        if (affectsSearch) {
          await enqueueProductsByCategory(tx, [id]);
        }
        return row;
      });
      return ok(c, await mapCategoryNode(updated));
    } catch (error) {
      if (error instanceof HttpFail) {
        return fail(c, error.status, error.message);
      }
      if (isUniqueViolation(error)) {
        return fail(c, 409, DUPLICATE_SLUG);
      }
      throw error;
    }
  },
);

categoryRoutes.put(
  '/:id/move',
  requireAuth('admin'),
  requirePermission('product:category:update'),
  async (c) => {
    const idParsed = idSchema.safeParse(c.req.param('id'));
    if (!idParsed.success) {
      return fail(c, 400, idParsed.error.issues[0]?.message ?? '参数错误');
    }
    const id = idParsed.data;

    const body = await readJsonObject(c);
    if (!body) {
      return fail(c, 400, '请求体必须是 JSON 对象');
    }
    const parsed = moveBodySchema.safeParse(body);
    if (!parsed.success) {
      return fail(c, 400, parsed.error.issues[0]?.message ?? '参数错误');
    }
    const newParentId = parsed.data.parentId;

    try {
      await c.var.db.transaction(async (tx) => {
        await lockCategoryTree(tx);
        const [node] = await tx
          .select({
            id: productCategory.id,
            parentId: productCategory.parentId,
            level: productCategory.level,
            ancestorIds: productCategory.ancestorIds,
          })
          .from(productCategory)
          .where(eq(productCategory.id, id))
          .for('update');
        if (!node) {
          throw new HttpFail(404, NOT_FOUND);
        }
        if (node.parentId === newParentId) {
          return;
        }
        if (newParentId === id) {
          throw new HttpFail(400, '不能移动到自身或子分类下');
        }

        let newParent: null | {
          ancestorIds: string[];
          id: string;
          level: number;
          parentId: null | string;
        } = null;
        if (newParentId !== null) {
          const [row] = await tx
            .select({
              id: productCategory.id,
              parentId: productCategory.parentId,
              level: productCategory.level,
              ancestorIds: productCategory.ancestorIds,
            })
            .from(productCategory)
            .where(eq(productCategory.id, newParentId))
            .for('update');
          if (!row) {
            throw new HttpFail(404, PARENT_NOT_FOUND);
          }
          // 目标父分类若被商品引用，移入子分类会破坏“商品分类必须为叶子”的不变量
          if (await hasProducts(tx, newParentId)) {
            throw new HttpFail(409, CATEGORY_HAS_PRODUCTS);
          }
          newParent = row;
        }

        const allCategories = await tx
          .select({
            id: productCategory.id,
            parentId: productCategory.parentId,
            level: productCategory.level,
            ancestorIds: productCategory.ancestorIds,
          })
          .from(productCategory);
        const plan = planCategoryMove({
          node,
          newParent,
          categories: allCategories,
        });
        if (!plan.ok) {
          throw new HttpFail(400, plan.error);
        }
        if (!plan.changed) {
          return;
        }

        const now = new Date();
        for (const descendant of plan.descendants) {
          await tx
            .update(productCategory)
            .set({
              level: descendant.level,
              ancestorIds: descendant.ancestorIds,
              updatedAt: now,
            })
            .where(eq(productCategory.id, descendant.id));
        }
        await tx
          .update(productCategory)
          .set({
            parentId: plan.node.parentId,
            level: plan.node.level,
            ancestorIds: plan.node.ancestorIds,
            updatedAt: now,
          })
          .where(eq(productCategory.id, id));

        if (node.parentId !== null) {
          const [remainingChild] = await tx
            .select({ id: productCategory.id })
            .from(productCategory)
            .where(
              and(
                eq(productCategory.parentId, node.parentId),
                ne(productCategory.id, id),
              ),
            )
            .limit(1);
          if (!remainingChild) {
            await tx
              .update(productCategory)
              .set({ isLeaf: true, updatedAt: now })
              .where(eq(productCategory.id, node.parentId));
          }
        }
        if (plan.node.parentId !== null) {
          await tx
            .update(productCategory)
            .set({ isLeaf: false, updatedAt: now })
            .where(eq(productCategory.id, plan.node.parentId));
        }
        await enqueueProductsByCategory(tx, plan.subtreeIds);
      });
      return ok(c, { id });
    } catch (error) {
      if (error instanceof HttpFail) {
        return fail(c, error.status, error.message);
      }
      throw error;
    }
  },
);

categoryRoutes.get(
  '/:id/template',
  requireAuth('admin'),
  requirePermission('product:category:list'),
  async (c) => {
    const idParsed = idSchema.safeParse(c.req.param('id'));
    if (!idParsed.success) {
      return fail(c, 400, idParsed.error.issues[0]?.message ?? '参数错误');
    }
    const id = idParsed.data;

    const [effective, own] = await Promise.all([
      loadEffectiveCategoryTemplate(c.var.db, id),
      loadOwnCategoryTemplate(c.var.db, id),
    ]);
    if (effective === null) {
      return fail(c, 404, NOT_FOUND);
    }
    return ok(c, { effective, own });
  },
);

categoryRoutes.put(
  '/:id/template',
  requireAuth('admin'),
  requirePermission('product:category:update'),
  async (c) => {
    const idParsed = idSchema.safeParse(c.req.param('id'));
    if (!idParsed.success) {
      return fail(c, 400, idParsed.error.issues[0]?.message ?? '参数错误');
    }
    const id = idParsed.data;

    const body = await readJsonObject(c);
    if (!body) {
      return fail(c, 400, '请求体必须是 JSON 对象');
    }
    const parsed = templateBodySchema.safeParse(body);
    if (!parsed.success) {
      return fail(c, 400, parsed.error.issues[0]?.message ?? '参数错误');
    }

    const normalized = normalizeTemplateBindings(parsed.data.bindings);
    if (!normalized.ok) {
      return fail(c, 400, normalized.error);
    }
    const bindings = normalized.bindings;

    try {
      const result = await c.var.db.transaction(async (tx) => {
        await lockCategoryTree(tx);
        const [category] = await tx
          .select({ id: productCategory.id })
          .from(productCategory)
          .where(eq(productCategory.id, id))
          .limit(1);
        if (!category) {
          throw new HttpFail(404, NOT_FOUND);
        }

        const attributeIds = bindings.map((binding) => binding.attributeId);
        const attributes =
          attributeIds.length === 0
            ? []
            : await tx
                .select({
                  id: productAttribute.id,
                  inputType: productAttribute.inputType,
                  status: productAttribute.status,
                  valueSource: productAttribute.valueSource,
                })
                .from(productAttribute)
                .where(inArray(productAttribute.id, attributeIds))
                .for('share');
        const attributeCheck = validateTemplateBindingAttributes(
          bindings,
          attributes,
        );
        if (!attributeCheck.ok) {
          throw new HttpFail(400, attributeCheck.error);
        }

        await tx
          .delete(productCategoryAttribute)
          .where(eq(productCategoryAttribute.categoryId, id));
        if (bindings.length > 0) {
          await tx.insert(productCategoryAttribute).values(
            bindings.map((binding) => ({
              categoryId: id,
              attributeId: binding.attributeId,
              isRequired: binding.isRequired,
              isFilterable: binding.isFilterable,
              isSearchable: binding.isSearchable,
              isVariantSpec: binding.isVariantSpec,
              sort: binding.sort,
            })),
          );
        }
        // 模板调整会改变类目下商品的可索引属性集合
        await enqueueProductsByCategory(tx, [id]);
        const effective = await loadEffectiveCategoryTemplate(tx, id);
        if (effective === null) {
          throw new HttpFail(404, NOT_FOUND);
        }
        const own = await loadOwnCategoryTemplate(tx, id);
        return { effective, own };
      });
      return ok(c, result);
    } catch (error) {
      if (error instanceof HttpFail) {
        return fail(c, error.status, error.message);
      }
      throw error;
    }
  },
);

categoryRoutes.delete(
  '/:id',
  requireAuth('admin'),
  requirePermission('product:category:delete'),
  async (c) => {
    const idParsed = idSchema.safeParse(c.req.param('id'));
    if (!idParsed.success) {
      return fail(c, 400, idParsed.error.issues[0]?.message ?? '参数错误');
    }
    const id = idParsed.data;

    try {
      await c.var.db.transaction(async (tx) => {
        await lockCategoryTree(tx);
        const [existing] = await tx
          .select({
            id: productCategory.id,
            parentId: productCategory.parentId,
          })
          .from(productCategory)
          .where(eq(productCategory.id, id))
          .for('update');
        if (!existing) {
          throw new HttpFail(404, NOT_FOUND);
        }

        const [child] = await tx
          .select({ id: productCategory.id })
          .from(productCategory)
          .where(eq(productCategory.parentId, id))
          .limit(1);
        if (child) {
          throw new HttpFail(409, CATEGORY_DELETE_HAS_CHILDREN);
        }
        const [productRef] = await tx
          .select({ id: product.id })
          .from(product)
          .where(eq(product.categoryId, id))
          .limit(1);
        if (productRef) {
          throw new HttpFail(409, CATEGORY_REFERENCED);
        }

        await tx.delete(productCategory).where(eq(productCategory.id, id));

        if (existing.parentId !== null) {
          const [remainingChild] = await tx
            .select({ id: productCategory.id })
            .from(productCategory)
            .where(eq(productCategory.parentId, existing.parentId))
            .limit(1);
          if (!remainingChild) {
            await tx
              .update(productCategory)
              .set({ isLeaf: true, updatedAt: new Date() })
              .where(eq(productCategory.id, existing.parentId));
          }
        }
      });
      return ok(c, { id });
    } catch (error) {
      if (error instanceof HttpFail) {
        return fail(c, error.status, error.message);
      }
      if (isForeignKeyViolation(error)) {
        return fail(c, 409, CATEGORY_REFERENCED);
      }
      throw error;
    }
  },
);

export { categoryRoutes };
