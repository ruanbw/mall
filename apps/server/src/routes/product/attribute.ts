import type { AppDatabase } from '../../db/client.js';
import type { AppEnv } from '../../types.js';

import { and, asc, count, eq, ilike, inArray, ne, or } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import {
  productAttribute,
  productAttributeValue,
  productAttributeValueRel,
  productCategoryAttribute,
  productSkuSpecValue,
} from '../../db/schema.js';
import {
  isForeignKeyViolation,
  isUniqueViolation,
  likeContainsPattern,
  normalizeAttributePresetValues,
  parseAttributeNumericInput,
} from '../../lib/product/master-data.js';
import {
  ATTRIBUTE_CODE_RE,
  ATTRIBUTE_INPUT_TYPES,
  ATTRIBUTE_VALUE_SOURCES,
} from '../../lib/product/spec.js';
import { readJsonObject } from '../../lib/request.js';
import { fail, ok } from '../../lib/response.js';
import { requireAuth } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/permission.js';

const CODE_FORMAT_MESSAGE =
  '属性编码格式不合法（小写字母开头，仅小写字母/数字/下划线，最长 40 位）';
const DUPLICATE_CODE = '属性编码已存在';
const DUPLICATE_VALUE = '属性值已存在';
const NOT_FOUND = '属性不存在';
const VALUE_NOT_FOUND = '属性或属性值不存在';
const ATTRIBUTE_REFERENCED = '属性仍被类目模板、商品或 SKU 引用，无法删除';
const VALUE_REFERENCED = '属性值已被商品或 SKU 使用，无法删除';

const attributeRoutes = new Hono<AppEnv>();

const idSchema = z.uuid('ID 格式不合法');

const statusSchema = z.union([z.literal(0), z.literal(1)], {
  error: '状态值只能为 0 或 1',
});

const valueTextSchema = z
  .string({ error: '属性值不能为空' })
  .trim()
  .min(1, { error: '属性值不能为空' })
  .max(128, { error: '属性值不能超过 128 个字符' });

const numericValueSchema = z.union([z.number(), z.string(), z.null()], {
  error: '属性数值格式不合法',
});

const sortSchema = z
  .number({ error: '排序值必须为整数' })
  .int({ error: '排序值必须为整数' });

const listQuerySchema = z.object({
  inputType: z
    .enum(ATTRIBUTE_INPUT_TYPES, { error: '输入类型不合法' })
    .optional(),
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

const valueInputSchema = z.object(
  {
    valueText: valueTextSchema,
    numericValue: numericValueSchema.optional(),
    sort: sortSchema.default(0),
  },
  { error: '属性值格式不合法' },
);

const createBodySchema = z.object({
  code: z
    .string({ error: CODE_FORMAT_MESSAGE })
    .regex(ATTRIBUTE_CODE_RE, { error: CODE_FORMAT_MESSAGE }),
  name: z
    .string({ error: '属性名称不能为空' })
    .trim()
    .min(1, { error: '属性名称不能为空' })
    .max(64, { error: '属性名称不能超过 64 个字符' }),
  inputType: z.enum(ATTRIBUTE_INPUT_TYPES, { error: '输入类型不合法' }),
  unit: z
    .string({ error: '单位格式不合法' })
    .max(16, { error: '单位不能超过 16 个字符' })
    .default(''),
  valueSource: z
    .enum(ATTRIBUTE_VALUE_SOURCES, { error: '值来源不合法' })
    .default('preset'),
  status: statusSchema.default(1),
  values: z
    .array(valueInputSchema, { error: '属性值列表格式不合法' })
    .default([]),
});

const updateBodySchema = z.object({
  name: z
    .string({ error: '属性名称格式不合法' })
    .trim()
    .min(1, { error: '属性名称不能为空' })
    .max(64, { error: '属性名称不能超过 64 个字符' })
    .optional(),
  unit: z
    .string({ error: '单位格式不合法' })
    .max(16, { error: '单位不能超过 16 个字符' })
    .optional(),
  inputType: z
    .enum(ATTRIBUTE_INPUT_TYPES, { error: '输入类型不合法' })
    .optional(),
  valueSource: z
    .enum(ATTRIBUTE_VALUE_SOURCES, { error: '值来源不合法' })
    .optional(),
  status: statusSchema.optional(),
});

const valueCreateBodySchema = z.object({
  valueText: valueTextSchema,
  numericValue: numericValueSchema.optional(),
  sort: sortSchema.default(0),
  status: statusSchema.default(1),
});

const valueUpdateBodySchema = z.object({
  valueText: valueTextSchema.optional(),
  numericValue: numericValueSchema.optional(),
  sort: sortSchema.optional(),
  status: statusSchema.optional(),
});

async function loadAttributeDetail(db: AppDatabase, id: string) {
  const [attribute] = await db
    .select()
    .from(productAttribute)
    .where(eq(productAttribute.id, id))
    .limit(1);
  if (!attribute) {
    return null;
  }
  const values = await db
    .select()
    .from(productAttributeValue)
    .where(eq(productAttributeValue.attributeId, id))
    .orderBy(
      asc(productAttributeValue.sort),
      asc(productAttributeValue.valueText),
    );
  return {
    id: attribute.id,
    code: attribute.code,
    name: attribute.name,
    inputType: attribute.inputType,
    unit: attribute.unit,
    valueSource: attribute.valueSource,
    status: attribute.status,
    createdAt: attribute.createdAt,
    updatedAt: attribute.updatedAt,
    values: values.map((value) => ({
      id: value.id,
      attributeId: value.attributeId,
      valueText: value.valueText,
      numericValue: value.numericValue,
      sort: value.sort,
      status: value.status,
      createdAt: value.createdAt,
      updatedAt: value.updatedAt,
    })),
  };
}

attributeRoutes.get(
  '/',
  requireAuth('admin'),
  requirePermission('product:attribute:list'),
  async (c) => {
    const parsed = listQuerySchema.safeParse(c.req.query());
    if (!parsed.success) {
      return fail(c, 400, parsed.error.issues[0]?.message ?? '参数错误');
    }
    const { inputType, keyword, page, pageSize, status } = parsed.data;
    const keywordPattern = keyword ? likeContainsPattern(keyword) : undefined;
    const where = and(
      keywordPattern
        ? or(
            ilike(productAttribute.code, keywordPattern),
            ilike(productAttribute.name, keywordPattern),
          )
        : undefined,
      status === undefined
        ? undefined
        : eq(productAttribute.status, Number(status)),
      inputType === undefined
        ? undefined
        : eq(productAttribute.inputType, inputType),
    );

    const [rows, totalRows] = await Promise.all([
      c.var.db
        .select()
        .from(productAttribute)
        .where(where)
        .orderBy(asc(productAttribute.code))
        .limit(pageSize)
        .offset((page - 1) * pageSize),
      c.var.db.select({ value: count() }).from(productAttribute).where(where),
    ]);
    const ids = rows.map((row) => row.id);
    const countRows =
      ids.length === 0
        ? []
        : await c.var.db
            .select({
              attributeId: productAttributeValue.attributeId,
              value: count(),
            })
            .from(productAttributeValue)
            .where(inArray(productAttributeValue.attributeId, ids))
            .groupBy(productAttributeValue.attributeId);
    const valueCountById = new Map(
      countRows.map((row) => [row.attributeId, row.value]),
    );
    const items = rows.map((row) => ({
      id: row.id,
      code: row.code,
      name: row.name,
      inputType: row.inputType,
      unit: row.unit,
      valueSource: row.valueSource,
      status: row.status,
      valueCount: valueCountById.get(row.id) ?? 0,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    }));
    return ok(c, { items, total: totalRows[0]?.value ?? 0 });
  },
);

attributeRoutes.get(
  '/options',
  requireAuth('admin'),
  requirePermission('product:attribute:list'),
  async (c) => {
    const attributes = await c.var.db
      .select({
        id: productAttribute.id,
        code: productAttribute.code,
        name: productAttribute.name,
        inputType: productAttribute.inputType,
        unit: productAttribute.unit,
        valueSource: productAttribute.valueSource,
      })
      .from(productAttribute)
      .where(eq(productAttribute.status, 1))
      .orderBy(asc(productAttribute.code));
    const attributeIds = attributes.map((attribute) => attribute.id);
    const values =
      attributeIds.length === 0
        ? []
        : await c.var.db
            .select({
              id: productAttributeValue.id,
              attributeId: productAttributeValue.attributeId,
              valueText: productAttributeValue.valueText,
              numericValue: productAttributeValue.numericValue,
              sort: productAttributeValue.sort,
              status: productAttributeValue.status,
            })
            .from(productAttributeValue)
            .where(
              and(
                inArray(productAttributeValue.attributeId, attributeIds),
                eq(productAttributeValue.status, 1),
              ),
            )
            .orderBy(
              asc(productAttributeValue.sort),
              asc(productAttributeValue.valueText),
            );
    const valuesByAttribute = new Map<
      string,
      Array<{
        attributeId: string;
        id: string;
        numericValue: null | string;
        sort: number;
        status: number;
        valueText: string;
      }>
    >();
    for (const value of values) {
      const list = valuesByAttribute.get(value.attributeId) ?? [];
      list.push({
        attributeId: value.attributeId,
        id: value.id,
        valueText: value.valueText,
        numericValue: value.numericValue,
        sort: value.sort,
        status: value.status,
      });
      valuesByAttribute.set(value.attributeId, list);
    }
    const items = attributes.map((attribute) => ({
      ...attribute,
      values: valuesByAttribute.get(attribute.id) ?? [],
    }));
    return ok(c, items);
  },
);

attributeRoutes.get(
  '/:id',
  requireAuth('admin'),
  requirePermission('product:attribute:list'),
  async (c) => {
    const idParsed = idSchema.safeParse(c.req.param('id'));
    if (!idParsed.success) {
      return fail(c, 400, idParsed.error.issues[0]?.message ?? '参数错误');
    }
    const detail = await loadAttributeDetail(c.var.db, idParsed.data);
    if (!detail) {
      return fail(c, 404, NOT_FOUND);
    }
    return ok(c, detail);
  },
);

attributeRoutes.post(
  '/',
  requireAuth('admin'),
  requirePermission('product:attribute:create'),
  async (c) => {
    const body = await readJsonObject(c);
    if (!body) {
      return fail(c, 400, '请求体必须是 JSON 对象');
    }
    const parsed = createBodySchema.safeParse(body);
    if (!parsed.success) {
      return fail(c, 400, parsed.error.issues[0]?.message ?? '参数错误');
    }
    const { code, inputType, name, status, unit, valueSource, values } =
      parsed.data;

    const [existing] = await c.var.db
      .select({ id: productAttribute.id })
      .from(productAttribute)
      .where(eq(productAttribute.code, code))
      .limit(1);
    if (existing) {
      return fail(c, 409, DUPLICATE_CODE);
    }

    if (valueSource === 'free' && values.length > 0) {
      return fail(c, 400, '自由填写属性不能配置预设值');
    }
    const normalized = normalizeAttributePresetValues(inputType, values);
    if (!normalized.ok) {
      return fail(c, 400, normalized.error);
    }

    try {
      const createdId = await c.var.db.transaction(async (tx) => {
        const [attribute] = await tx
          .insert(productAttribute)
          .values({ code, name, inputType, unit, valueSource, status })
          .returning({ id: productAttribute.id });
        if (!attribute) {
          throw new Error('failed to create attribute');
        }
        if (normalized.values.length > 0) {
          await tx.insert(productAttributeValue).values(
            normalized.values.map((value) => ({
              attributeId: attribute.id,
              ...value,
            })),
          );
        }
        return attribute.id;
      });
      const detail = await loadAttributeDetail(c.var.db, createdId);
      if (!detail) {
        throw new Error('failed to load attribute detail');
      }
      return ok(c, detail);
    } catch (error) {
      if (isUniqueViolation(error)) {
        return fail(c, 409, DUPLICATE_CODE);
      }
      throw error;
    }
  },
);

attributeRoutes.put(
  '/:id',
  requireAuth('admin'),
  requirePermission('product:attribute:update'),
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
    if ('code' in body) {
      return fail(c, 400, '属性编码不可修改');
    }
    const parsed = updateBodySchema.safeParse(body);
    if (!parsed.success) {
      return fail(c, 400, parsed.error.issues[0]?.message ?? '参数错误');
    }
    const { inputType, name, status, unit, valueSource } = parsed.data;

    const [existing] = await c.var.db
      .select({
        id: productAttribute.id,
        inputType: productAttribute.inputType,
        valueSource: productAttribute.valueSource,
      })
      .from(productAttribute)
      .where(eq(productAttribute.id, id))
      .limit(1);
    if (!existing) {
      return fail(c, 404, NOT_FOUND);
    }

    const changesInputType =
      inputType !== undefined && inputType !== existing.inputType;
    const changesValueSource =
      valueSource !== undefined && valueSource !== existing.valueSource;
    if (changesInputType || changesValueSource) {
      const [valueCountRow] = await c.var.db
        .select({ value: count() })
        .from(productAttributeValue)
        .where(eq(productAttributeValue.attributeId, id));
      if ((valueCountRow?.value ?? 0) > 0) {
        return fail(c, 400, '已有预设值，不能修改输入类型或值来源');
      }
    }

    const updates: {
      inputType?: string;
      name?: string;
      status?: number;
      unit?: string;
      valueSource?: string;
    } = {};
    if (name !== undefined) {
      updates.name = name;
    }
    if (unit !== undefined) {
      updates.unit = unit;
    }
    if (inputType !== undefined) {
      updates.inputType = inputType;
    }
    if (valueSource !== undefined) {
      updates.valueSource = valueSource;
    }
    if (status !== undefined) {
      updates.status = status;
    }

    const [updated] = await c.var.db
      .update(productAttribute)
      .set({ ...updates, updatedAt: new Date() })
      .where(eq(productAttribute.id, id))
      .returning({ id: productAttribute.id });
    if (!updated) {
      return fail(c, 404, NOT_FOUND);
    }
    const detail = await loadAttributeDetail(c.var.db, id);
    if (!detail) {
      return fail(c, 404, NOT_FOUND);
    }
    return ok(c, detail);
  },
);

attributeRoutes.delete(
  '/:id',
  requireAuth('admin'),
  requirePermission('product:attribute:delete'),
  async (c) => {
    const idParsed = idSchema.safeParse(c.req.param('id'));
    if (!idParsed.success) {
      return fail(c, 400, idParsed.error.issues[0]?.message ?? '参数错误');
    }
    const id = idParsed.data;

    const [existing] = await c.var.db
      .select({ id: productAttribute.id })
      .from(productAttribute)
      .where(eq(productAttribute.id, id))
      .limit(1);
    if (!existing) {
      return fail(c, 404, NOT_FOUND);
    }

    const [[templateRef], [attributeRelRef], [skuSpecRef]] = await Promise.all([
      c.var.db
        .select({ categoryId: productCategoryAttribute.categoryId })
        .from(productCategoryAttribute)
        .where(eq(productCategoryAttribute.attributeId, id))
        .limit(1),
      c.var.db
        .select({ id: productAttributeValueRel.id })
        .from(productAttributeValueRel)
        .where(eq(productAttributeValueRel.attributeId, id))
        .limit(1),
      c.var.db
        .select({ id: productSkuSpecValue.id })
        .from(productSkuSpecValue)
        .where(eq(productSkuSpecValue.attributeId, id))
        .limit(1),
    ]);
    if (templateRef || attributeRelRef || skuSpecRef) {
      return fail(c, 409, ATTRIBUTE_REFERENCED);
    }

    try {
      await c.var.db
        .delete(productAttribute)
        .where(eq(productAttribute.id, id));
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        return fail(c, 409, ATTRIBUTE_REFERENCED);
      }
      throw error;
    }
    return ok(c, { id });
  },
);

attributeRoutes.post(
  '/:id/values',
  requireAuth('admin'),
  requirePermission('product:attribute:update'),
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
    const parsed = valueCreateBodySchema.safeParse(body);
    if (!parsed.success) {
      return fail(c, 400, parsed.error.issues[0]?.message ?? '参数错误');
    }
    const { numericValue, sort, status, valueText } = parsed.data;

    const [attribute] = await c.var.db
      .select({
        id: productAttribute.id,
        inputType: productAttribute.inputType,
        valueSource: productAttribute.valueSource,
      })
      .from(productAttribute)
      .where(eq(productAttribute.id, id))
      .limit(1);
    if (!attribute) {
      return fail(c, 404, NOT_FOUND);
    }
    if (attribute.valueSource !== 'preset') {
      return fail(c, 400, '只有预设值来源的属性可以新增属性值');
    }

    const [duplicate] = await c.var.db
      .select({ id: productAttributeValue.id })
      .from(productAttributeValue)
      .where(
        and(
          eq(productAttributeValue.attributeId, id),
          eq(productAttributeValue.valueText, valueText),
        ),
      )
      .limit(1);
    if (duplicate) {
      return fail(c, 409, DUPLICATE_VALUE);
    }

    let numericValueForDb: null | string = null;
    if (attribute.inputType === 'number') {
      const parsedNumeric = parseAttributeNumericInput(numericValue);
      if (parsedNumeric === null) {
        return fail(c, 400, '数值属性预设值必须填写数字值');
      }
      numericValueForDb = parsedNumeric.toString();
    }

    try {
      const [created] = await c.var.db
        .insert(productAttributeValue)
        .values({
          attributeId: id,
          valueText,
          numericValue: numericValueForDb,
          sort,
          status,
        })
        .returning();
      if (!created) {
        throw new Error('failed to create attribute value');
      }
      return ok(c, created);
    } catch (error) {
      if (isUniqueViolation(error)) {
        return fail(c, 409, DUPLICATE_VALUE);
      }
      throw error;
    }
  },
);

attributeRoutes.put(
  '/:id/values/:valueId',
  requireAuth('admin'),
  requirePermission('product:attribute:update'),
  async (c) => {
    const idParsed = idSchema.safeParse(c.req.param('id'));
    if (!idParsed.success) {
      return fail(c, 400, idParsed.error.issues[0]?.message ?? '参数错误');
    }
    const valueIdParsed = idSchema.safeParse(c.req.param('valueId'));
    if (!valueIdParsed.success) {
      return fail(c, 400, valueIdParsed.error.issues[0]?.message ?? '参数错误');
    }
    const id = idParsed.data;
    const valueId = valueIdParsed.data;

    const body = await readJsonObject(c);
    if (!body) {
      return fail(c, 400, '请求体必须是 JSON 对象');
    }
    const parsed = valueUpdateBodySchema.safeParse(body);
    if (!parsed.success) {
      return fail(c, 400, parsed.error.issues[0]?.message ?? '参数错误');
    }
    const { numericValue, sort, status, valueText } = parsed.data;

    const [attribute] = await c.var.db
      .select({
        id: productAttribute.id,
        inputType: productAttribute.inputType,
      })
      .from(productAttribute)
      .where(eq(productAttribute.id, id))
      .limit(1);
    if (!attribute) {
      return fail(c, 404, VALUE_NOT_FOUND);
    }
    const [existing] = await c.var.db
      .select({ id: productAttributeValue.id })
      .from(productAttributeValue)
      .where(
        and(
          eq(productAttributeValue.id, valueId),
          eq(productAttributeValue.attributeId, id),
        ),
      )
      .limit(1);
    if (!existing) {
      return fail(c, 404, VALUE_NOT_FOUND);
    }

    if (valueText !== undefined) {
      const [duplicate] = await c.var.db
        .select({ id: productAttributeValue.id })
        .from(productAttributeValue)
        .where(
          and(
            eq(productAttributeValue.attributeId, id),
            eq(productAttributeValue.valueText, valueText),
            ne(productAttributeValue.id, valueId),
          ),
        )
        .limit(1);
      if (duplicate) {
        return fail(c, 409, DUPLICATE_VALUE);
      }
    }

    const updates: {
      numericValue?: null | string;
      sort?: number;
      status?: number;
      valueText?: string;
    } = {};
    if (valueText !== undefined) {
      updates.valueText = valueText;
    }
    if (sort !== undefined) {
      updates.sort = sort;
    }
    if (status !== undefined) {
      updates.status = status;
    }
    if (numericValue !== undefined) {
      if (attribute.inputType === 'number') {
        const parsedNumeric = parseAttributeNumericInput(numericValue);
        if (parsedNumeric === null) {
          return fail(c, 400, '数值属性预设值必须填写数字值');
        }
        updates.numericValue = parsedNumeric.toString();
      } else {
        updates.numericValue = null;
      }
    }

    try {
      const [updated] = await c.var.db
        .update(productAttributeValue)
        .set({ ...updates, updatedAt: new Date() })
        .where(
          and(
            eq(productAttributeValue.id, valueId),
            eq(productAttributeValue.attributeId, id),
          ),
        )
        .returning();
      if (!updated) {
        return fail(c, 404, VALUE_NOT_FOUND);
      }
      return ok(c, updated);
    } catch (error) {
      if (isUniqueViolation(error)) {
        return fail(c, 409, DUPLICATE_VALUE);
      }
      throw error;
    }
  },
);

attributeRoutes.delete(
  '/:id/values/:valueId',
  requireAuth('admin'),
  requirePermission('product:attribute:update'),
  async (c) => {
    const idParsed = idSchema.safeParse(c.req.param('id'));
    if (!idParsed.success) {
      return fail(c, 400, idParsed.error.issues[0]?.message ?? '参数错误');
    }
    const valueIdParsed = idSchema.safeParse(c.req.param('valueId'));
    if (!valueIdParsed.success) {
      return fail(c, 400, valueIdParsed.error.issues[0]?.message ?? '参数错误');
    }
    const id = idParsed.data;
    const valueId = valueIdParsed.data;

    const [existing] = await c.var.db
      .select({ id: productAttributeValue.id })
      .from(productAttributeValue)
      .where(
        and(
          eq(productAttributeValue.id, valueId),
          eq(productAttributeValue.attributeId, id),
        ),
      )
      .limit(1);
    if (!existing) {
      return fail(c, 404, VALUE_NOT_FOUND);
    }

    const [[attributeRelRef], [skuSpecRef]] = await Promise.all([
      c.var.db
        .select({ id: productAttributeValueRel.id })
        .from(productAttributeValueRel)
        .where(eq(productAttributeValueRel.valueId, valueId))
        .limit(1),
      c.var.db
        .select({ id: productSkuSpecValue.id })
        .from(productSkuSpecValue)
        .where(eq(productSkuSpecValue.attributeValueId, valueId))
        .limit(1),
    ]);
    if (attributeRelRef || skuSpecRef) {
      return fail(c, 409, VALUE_REFERENCED);
    }

    try {
      await c.var.db
        .delete(productAttributeValue)
        .where(
          and(
            eq(productAttributeValue.id, valueId),
            eq(productAttributeValue.attributeId, id),
          ),
        );
    } catch (error) {
      if (isForeignKeyViolation(error)) {
        return fail(c, 409, VALUE_REFERENCED);
      }
      throw error;
    }
    return ok(c, { id: valueId });
  },
);

export { attributeRoutes };
