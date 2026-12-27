import type { ProductBrand } from '../../db/schema.js';
import type { AppEnv } from '../../types.js';

import { and, asc, count, desc, eq, ilike, ne } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import { product, productBrand, productBrandRel } from '../../db/schema.js';
import {
  isForeignKeyViolation,
  isUniqueViolation,
  likeContainsPattern,
} from '../../lib/product/master-data.js';
import { INT32_MAX, INT32_MIN } from '../../lib/product/spec.js';
import { readJsonObject } from '../../lib/request.js';
import { fail, ok } from '../../lib/response.js';
import { enqueueProductsByBrand } from '../../lib/search/outbox.js';
import { getStorage } from '../../lib/storage/index.js';
import {
  StorageValidationError,
  verifyUploadedObject,
} from '../../lib/storage/policy.js';
import { requireAuth } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/permission.js';

const DUPLICATE_NAME = '品牌名称已存在';
const NOT_FOUND = '品牌不存在';

const brandRoutes = new Hono<AppEnv>();

const statusSchema = z.union([z.literal(0), z.literal(1)], {
  error: '状态值只能为 0 或 1',
});

const listQuerySchema = z.object({
  keyword: z
    .string()
    .trim()
    .max(64, { error: '关键词不能超过 64 个字符' })
    .optional(),
  page: z.coerce
    .number({ error: '分页参数不合法' })
    .int({ error: '分页参数不合法' })
    .min(1, { error: '分页参数不合法' })
    .default(1),
  pageSize: z.coerce
    .number({ error: '分页参数不合法' })
    .int({ error: '分页参数不合法' })
    .min(1, { error: '分页参数不合法' })
    .max(100, { error: '每页数量不能超过 100' })
    .default(20),
  status: z.enum(['0', '1'], { error: '状态参数不合法' }).optional(),
});

const createBodySchema = z.object({
  name: z
    .string({ error: '品牌名称不能为空' })
    .trim()
    .min(1, { error: '品牌名称不能为空' })
    .max(64, { error: '品牌名称不能超过 64 个字符' }),
  logoKey: z
    .string({ error: 'Logo 对象 key 格式不合法' })
    .max(512, { error: 'Logo 对象 key 不能超过 512 个字符' })
    .default(''),
  description: z
    .string({ error: '品牌描述格式不合法' })
    .max(2000, { error: '品牌描述不能超过 2000 个字符' })
    .default(''),
  sort: z
    .number({ error: '排序值必须为整数' })
    .int({ error: '排序值必须为整数' })
    .min(INT32_MIN, { error: '排序值超出范围' })
    .max(INT32_MAX, { error: '排序值超出范围' })
    .default(0),
  status: statusSchema.default(1),
});

const updateBodySchema = z.object({
  name: z
    .string({ error: '品牌名称格式不合法' })
    .trim()
    .min(1, { error: '品牌名称不能为空' })
    .max(64, { error: '品牌名称不能超过 64 个字符' })
    .optional(),
  logoKey: z
    .string({ error: 'Logo 对象 key 格式不合法' })
    .max(512, { error: 'Logo 对象 key 不能超过 512 个字符' })
    .optional(),
  description: z
    .string({ error: '品牌描述格式不合法' })
    .max(2000, { error: '品牌描述不能超过 2000 个字符' })
    .optional(),
  sort: z
    .number({ error: '排序值必须为整数' })
    .int({ error: '排序值必须为整数' })
    .min(INT32_MIN, { error: '排序值超出范围' })
    .max(INT32_MAX, { error: '排序值超出范围' })
    .optional(),
  status: statusSchema.optional(),
});

const idSchema = z.uuid('ID 格式不合法');

async function resolveLogoUrl(logoKey: string): Promise<string> {
  if (!logoKey) {
    return '';
  }
  try {
    return await getStorage().getUrl(logoKey);
  } catch {
    return '';
  }
}

async function validateLogoKey(logoKey: string): Promise<null | string> {
  try {
    await verifyUploadedObject(getStorage(), logoKey, ['brand']);
    return null;
  } catch (error) {
    if (error instanceof StorageValidationError) {
      return error.message;
    }
    throw error;
  }
}

async function mapBrand(row: ProductBrand) {
  return {
    id: row.id,
    name: row.name,
    logoKey: row.logoKey,
    logoUrl: await resolveLogoUrl(row.logoKey),
    description: row.description,
    sort: row.sort,
    status: row.status,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

brandRoutes.get(
  '/',
  requireAuth('admin'),
  requirePermission('product:brand:list'),
  async (c) => {
    const parsed = listQuerySchema.safeParse(c.req.query());
    if (!parsed.success) {
      return fail(c, 400, parsed.error.issues[0]?.message ?? '参数错误');
    }
    const { keyword, page, pageSize, status } = parsed.data;
    const where = and(
      keyword
        ? ilike(productBrand.name, likeContainsPattern(keyword))
        : undefined,
      status === undefined
        ? undefined
        : eq(productBrand.status, Number(status)),
    );
    const [rows, totalRows] = await Promise.all([
      c.var.db
        .select()
        .from(productBrand)
        .where(where)
        .orderBy(asc(productBrand.sort), desc(productBrand.createdAt))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      c.var.db.select({ value: count() }).from(productBrand).where(where),
    ]);
    const items = await Promise.all(rows.map((row) => mapBrand(row)));
    return ok(c, { items, total: totalRows[0]?.value ?? 0 });
  },
);

brandRoutes.get(
  '/options',
  requireAuth('admin'),
  requirePermission('product:brand:list'),
  async (c) => {
    const rows = await c.var.db
      .select({
        id: productBrand.id,
        name: productBrand.name,
        logoKey: productBrand.logoKey,
      })
      .from(productBrand)
      .where(eq(productBrand.status, 1))
      .orderBy(asc(productBrand.sort), asc(productBrand.name));
    const items = await Promise.all(
      rows.map(async (row) => ({
        id: row.id,
        name: row.name,
        logoKey: row.logoKey,
        logoUrl: await resolveLogoUrl(row.logoKey),
      })),
    );
    return ok(c, items);
  },
);

brandRoutes.post(
  '/',
  requireAuth('admin'),
  requirePermission('product:brand:create'),
  async (c) => {
    const body = await readJsonObject(c);
    if (!body) {
      return fail(c, 400, '请求体必须是 JSON 对象');
    }
    const parsed = createBodySchema.safeParse(body);
    if (!parsed.success) {
      return fail(c, 400, parsed.error.issues[0]?.message ?? '参数错误');
    }
    const { description, logoKey, name, sort, status } = parsed.data;

    if (logoKey) {
      const logoError = await validateLogoKey(logoKey);
      if (logoError) {
        return fail(c, 400, logoError);
      }
    }

    const [existing] = await c.var.db
      .select({ id: productBrand.id })
      .from(productBrand)
      .where(eq(productBrand.name, name))
      .limit(1);
    if (existing) {
      return fail(c, 409, DUPLICATE_NAME);
    }

    try {
      const [created] = await c.var.db
        .insert(productBrand)
        .values({ name, logoKey, description, sort, status })
        .returning();
      if (!created) {
        throw new Error('failed to create brand');
      }
      return ok(c, await mapBrand(created));
    } catch (error) {
      if (isUniqueViolation(error)) {
        return fail(c, 409, DUPLICATE_NAME);
      }
      throw error;
    }
  },
);

brandRoutes.put(
  '/:id',
  requireAuth('admin'),
  requirePermission('product:brand:update'),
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
    const { description, logoKey, name, sort, status } = parsed.data;

    const [existing] = await c.var.db
      .select({ id: productBrand.id })
      .from(productBrand)
      .where(eq(productBrand.id, id))
      .limit(1);
    if (!existing) {
      return fail(c, 404, NOT_FOUND);
    }

    if (logoKey) {
      const logoError = await validateLogoKey(logoKey);
      if (logoError) {
        return fail(c, 400, logoError);
      }
    }

    if (name !== undefined) {
      const [duplicate] = await c.var.db
        .select({ id: productBrand.id })
        .from(productBrand)
        .where(and(eq(productBrand.name, name), ne(productBrand.id, id)))
        .limit(1);
      if (duplicate) {
        return fail(c, 409, DUPLICATE_NAME);
      }
    }

    const updates: {
      description?: string;
      logoKey?: string;
      name?: string;
      sort?: number;
      status?: number;
    } = {};
    if (name !== undefined) {
      updates.name = name;
    }
    if (logoKey !== undefined) {
      updates.logoKey = logoKey;
    }
    if (description !== undefined) {
      updates.description = description;
    }
    if (sort !== undefined) {
      updates.sort = sort;
    }
    if (status !== undefined) {
      updates.status = status;
    }

    try {
      const updated = await c.var.db.transaction(async (tx) => {
        const [row] = await tx
          .update(productBrand)
          .set({ ...updates, updatedAt: new Date() })
          .where(eq(productBrand.id, id))
          .returning();
        if (!row) {
          return null;
        }
        // 品牌信息变更后，受影响商品（默认品牌或附加品牌）需在搜索索引中重建
        await enqueueProductsByBrand(tx, id);
        return row;
      });
      if (!updated) {
        return fail(c, 404, NOT_FOUND);
      }
      return ok(c, await mapBrand(updated));
    } catch (error) {
      if (isUniqueViolation(error)) {
        return fail(c, 409, DUPLICATE_NAME);
      }
      throw error;
    }
  },
);

brandRoutes.delete(
  '/:id',
  requireAuth('admin'),
  requirePermission('product:brand:delete'),
  async (c) => {
    const idParsed = idSchema.safeParse(c.req.param('id'));
    if (!idParsed.success) {
      return fail(c, 400, idParsed.error.issues[0]?.message ?? '参数错误');
    }
    const id = idParsed.data;

    const [existing] = await c.var.db
      .select({ id: productBrand.id })
      .from(productBrand)
      .where(eq(productBrand.id, id))
      .limit(1);
    if (!existing) {
      return fail(c, 404, NOT_FOUND);
    }

    const [[productRef], [relRef]] = await Promise.all([
      c.var.db
        .select({ id: product.id })
        .from(product)
        .where(eq(product.brandId, id))
        .limit(1),
      c.var.db
        .select({ productId: productBrandRel.productId })
        .from(productBrandRel)
        .where(eq(productBrandRel.brandId, id))
        .limit(1),
    ]);
    if (productRef || relRef) {
      return fail(c, 409, '品牌仍被商品引用，无法删除');
    }

    try {
      await c.var.db.delete(productBrand).where(eq(productBrand.id, id));
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        return fail(c, 409, '品牌仍被商品引用，无法删除');
      }
      throw error;
    }
    return ok(c, { id });
  },
);

export { brandRoutes };
