import type { SQL } from 'drizzle-orm';
import type { Context } from 'hono';

import type { AppDatabase } from '../../db/client.js';
import type {
  NormalizedSku,
  NormalizedSkuSpecRow,
  NormalizedSpuAttribute,
  PresetValueMap,
  SkuInput,
  SpuAttributeInput,
} from '../../lib/product/product-validation.js';
import type { AppEnv } from '../../types.js';

import { randomUUID } from 'node:crypto';

import { and, asc, desc, eq, inArray, like, ne, or, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import {
  product,
  productAttribute,
  productAttributeValue,
  productAttributeValueRel,
  productBrand,
  productCategory,
  productImage,
  productSku,
  productSkuSpecValue,
} from '../../db/schema.js';
import {
  DetailHtmlValidationError,
  extractDetailImageKeys,
  renderDetailHtml,
  sanitizeDetailHtml,
} from '../../lib/product/detail-html.js';
import { lockCatalogDefinitionsForShare } from '../../lib/product/locks.js';
import {
  buildTemporarySkuCode,
  INT32_MAX,
  INT32_MIN,
  validateOnSaleSkuRequirement,
  validateSkus,
  validateSpuAttributes,
} from '../../lib/product/product-validation.js';
import {
  buildSlugBase,
  pickAvailableSlug,
  slugInputSchema,
} from '../../lib/product/slug.js';
import { normalizeUuid } from '../../lib/product/spec.js';
import { loadEffectiveCategoryTemplate } from '../../lib/product/template-db.js';
import { readJsonObject } from '../../lib/request.js';
import { fail, ok } from '../../lib/response.js';
import { enqueueProductSearchEvent } from '../../lib/search/outbox.js';
import { getStorage } from '../../lib/storage/index.js';
import {
  StorageValidationError,
  verifyUploadedObject,
} from '../../lib/storage/policy.js';
import { requireAuth } from '../../middleware/auth.js';
import { requirePermission } from '../../middleware/permission.js';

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

const uuidSchema = z.uuid();

const sortSchema = z
  .number({ error: '排序必须为整数' })
  .int('排序必须为整数')
  .min(INT32_MIN, '排序超出范围')
  .max(INT32_MAX, '排序超出范围')
  .optional();

const statusSchema = z
  .number({ error: '状态格式不正确' })
  .int('状态不合法')
  .min(0, '状态不合法')
  .max(2, '状态不合法');

const imageInputSchema = z.object(
  {
    objectKey: z
      .string({ error: '图片 key 格式不正确' })
      .max(512, '图片 key 长度不能超过 512 个字符'),
    sort: sortSchema,
  },
  { error: '图片格式不正确' },
);

const attributeInputSchema = z.object(
  {
    attributeId: z
      .string({ error: '属性 ID 格式不正确' })
      .min(1, '属性 ID 不能为空'),
    numericValue: z
      .union([z.number(), z.string()], { error: '属性数值格式不正确' })
      .nullish(),
    sort: sortSchema,
    valueId: z.string({ error: '属性值 ID 格式不正确' }).nullish(),
    valueText: z.string({ error: '属性文本格式不正确' }).nullish(),
  },
  { error: '属性格式不正确' },
);

const skuSpecsSchema = z.record(
  z.string(),
  z.string({ error: 'SKU 规格值格式不正确' }),
  { error: 'SKU 规格格式不正确' },
);

const skuBaseSchema = z.object(
  {
    costPrice: z
      .union([z.number(), z.string()], { error: '成本价格式不正确' })
      .optional(),
    imageKey: z
      .string({ error: 'SKU 图片 key 格式不正确' })
      .max(512, 'SKU 图片 key 长度不能超过 512 个字符')
      .optional(),
    marketPrice: z
      .union([z.number(), z.string()], { error: '市场价格式不正确' })
      .optional(),
    name: z.string({ error: 'SKU 名称格式不正确' }).optional(),
    price: z.union([z.number(), z.string()], { error: '价格格式不正确' }),
    skuCode: z.string({ error: 'SKU 编码格式不正确' }),
    sort: sortSchema,
    specs: skuSpecsSchema.optional(),
    stock: z
      .number({ error: '库存必须为整数' })
      .int('库存必须为整数')
      .min(0, '库存不能小于 0')
      .max(INT32_MAX, '库存超出范围')
      .optional(),
  },
  { error: 'SKU 格式不正确' },
);

const updateSkuInputSchema = skuBaseSchema.extend({
  id: z.string({ error: 'SKU ID 格式不正确' }).optional(),
});

const MAX_PRODUCT_ATTRIBUTES = 500;
const MAX_PRODUCT_SKUS = 500;

const productBaseShape = {
  attributes: z
    .array(attributeInputSchema, { error: '属性列表格式不正确' })
    .max(MAX_PRODUCT_ATTRIBUTES, `商品属性最多 ${MAX_PRODUCT_ATTRIBUTES} 条`)
    .optional(),
  brandId: z.string({ error: '品牌 ID 格式不正确' }).min(1, '品牌 ID 不能为空'),
  categoryId: z
    .string({ error: '分类 ID 格式不正确' })
    .min(1, '分类 ID 不能为空'),
  description: z
    .string({ error: '商品描述格式不正确' })
    .max(10_000, '商品描述不能超过 10000 个字符')
    .optional(),
  detailHtml: z.string({ error: '商品详情格式不正确' }).optional(),
  images: z
    .array(imageInputSchema, { error: '图片列表格式不正确' })
    .max(20, '图片最多 20 张')
    .optional(),
  name: z
    .string({ error: '商品名称格式不正确' })
    .trim()
    .min(1, '商品名称不能为空')
    .max(128, '商品名称长度不能超过 128 个字符'),
  sort: sortSchema,
  slug: slugInputSchema,
  spuCode: z
    .string({ error: 'SPU 编码格式不正确' })
    .trim()
    .min(1, 'SPU 编码不能为空')
    .max(64, 'SPU 编码长度不能超过 64 个字符'),
  status: statusSchema.optional(),
  subtitle: z
    .string({ error: '副标题格式不正确' })
    .max(255, '副标题长度不能超过 255 个字符')
    .optional(),
};

const createProductSchema = z.object(
  {
    ...productBaseShape,
    skus: z
      .array(skuBaseSchema, { error: 'SKU 列表格式不正确' })
      .max(MAX_PRODUCT_SKUS, `商品 SKU 最多 ${MAX_PRODUCT_SKUS} 个`)
      .optional(),
  },
  { error: '请求参数格式不正确' },
);

const updateProductSchema = z.object(
  {
    ...productBaseShape,
    skus: z
      .array(updateSkuInputSchema, { error: 'SKU 列表格式不正确' })
      .max(MAX_PRODUCT_SKUS, `商品 SKU 最多 ${MAX_PRODUCT_SKUS} 个`)
      .optional(),
    version: z
      .number({ error: '版本号格式不正确' })
      .int('版本号必须为整数')
      .min(1, '版本号不合法'),
  },
  { error: '请求参数格式不正确' },
);

const listQuerySchema = z.object({
  brandId: z
    .uuid({ error: '品牌 ID 格式不正确' })
    .transform((value) => value.toLowerCase())
    .optional(),
  categoryId: z
    .uuid({ error: '分类 ID 格式不正确' })
    .transform((value) => value.toLowerCase())
    .optional(),
  keyword: z
    .string({ error: '关键词格式不正确' })
    .trim()
    .max(128, '关键词长度不能超过 128 个字符')
    .optional(),
  page: z.coerce
    .number({ error: '页码格式不正确' })
    .int('页码必须为整数')
    .min(1, '页码不能小于 1')
    .max(1_000_000, '分页参数超出范围')
    .default(1),
  pageSize: z.coerce
    .number({ error: '每页数量格式不正确' })
    .int('每页数量必须为整数')
    .min(1, '每页数量不能小于 1')
    .max(100, '每页数量不能超过 100')
    .default(20),
  status: z.coerce
    .number({ error: '状态格式不正确' })
    .int('状态不合法')
    .min(0, '状态不合法')
    .max(2, '状态不合法')
    .optional(),
});

const statusBodySchema = z.object(
  {
    status: statusSchema,
    version: z
      .number({ error: '版本号格式不正确' })
      .int('版本号必须为整数')
      .min(1, '版本号不合法'),
  },
  { error: '请求参数格式不正确' },
);

interface NormalizedImageInput {
  objectKey: string;
  sort: number;
}

interface ProductWriteInput {
  attributes: SpuAttributeInput[];
  brandId: string;
  categoryId: string;
  description: string;
  detailHtml: string;
  detailImageKeys: string[];
  images: NormalizedImageInput[];
  name: string;
  slug?: string;
  skus: SkuInput[];
  sort: number;
  spuCode: string;
  status: number;
  subtitle: string;
}

interface PreparedProductData {
  attributes: NormalizedSpuAttribute[];
  skus: NormalizedSku[];
}

function isUuidLike(value: string): boolean {
  return uuidSchema.safeParse(value).success;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function zodErrorMessage(error: z.ZodError): string {
  return error.issues[0]?.message ?? '请求参数错误';
}

function mapRouteError(c: Context, error: unknown): null | Response {
  if (error instanceof HttpFail) {
    return fail(c, error.status, error.message);
  }
  if (error instanceof DetailHtmlValidationError) {
    return fail(c, 400, error.message);
  }
  const pgError = findPgError(error);
  if (pgError?.code === '23505') {
    if (pgError.constraint === 'product_sku_sku_code_unique') {
      return fail(c, 409, 'SKU 编码已存在');
    }
    if (pgError.constraint === 'product_sku_product_spec_uq') {
      return fail(c, 409, 'SKU 规格组合冲突');
    }
    if (pgError.constraint === 'product_spu_code_unique') {
      return fail(c, 409, 'SPU 编码已存在');
    }
    if (pgError.constraint === 'product_slug_unique') {
      return fail(c, 409, 'Slug 已存在');
    }
    return fail(c, 409, '数据冲突，请重试');
  }
  if (pgError?.code === '23503') {
    return fail(c, 400, '关联的品牌、分类或属性值不存在');
  }
  return null;
}

interface PgErrorInfo {
  code: string;
  constraint: null | string;
}

function findPgError(error: unknown): null | PgErrorInfo {
  let current: unknown = error;
  const visited = new Set<unknown>();
  while (isRecord(current) && !visited.has(current)) {
    visited.add(current);
    if (typeof current.code === 'string') {
      return {
        code: current.code,
        constraint:
          typeof current.constraint === 'string' ? current.constraint : null,
      };
    }
    current = current.cause;
  }
  return null;
}

function normalizeImageInputs(
  images: Array<{ objectKey: string; sort?: number }>,
): NormalizedImageInput[] {
  const seen = new Set<string>();
  const normalized: NormalizedImageInput[] = [];
  for (const [index, image] of images.entries()) {
    const objectKey = image.objectKey;
    if (objectKey.length === 0 || seen.has(objectKey)) {
      continue;
    }
    seen.add(objectKey);
    normalized.push({ objectKey, sort: image.sort ?? index });
  }
  return normalized;
}

function buildWriteInput(params: {
  attributes?: SpuAttributeInput[];
  brandId: string;
  categoryId: string;
  description?: string;
  detailHtml?: string;
  images?: Array<{ objectKey: string; sort?: number }>;
  name: string;
  slug?: string;
  skus?: SkuInput[];
  sort?: number;
  spuCode: string;
  status?: number;
  subtitle?: string;
}): ProductWriteInput {
  const detail = sanitizeDetailHtml(params.detailHtml ?? '');
  return {
    attributes: (params.attributes ?? []).map((attribute) => ({
      ...attribute,
      attributeId: normalizeUuid(attribute.attributeId),
      valueId:
        typeof attribute.valueId === 'string'
          ? normalizeUuid(attribute.valueId)
          : attribute.valueId,
    })),
    brandId: normalizeUuid(params.brandId),
    categoryId: normalizeUuid(params.categoryId),
    description: params.description ?? '',
    detailHtml: detail.html,
    detailImageKeys: detail.imageKeys,
    images: normalizeImageInputs(params.images ?? []),
    name: params.name,
    slug: params.slug,
    skus: (params.skus ?? []).map((sku) => ({
      ...sku,
      id: typeof sku.id === 'string' ? normalizeUuid(sku.id) : sku.id,
      specs: sku.specs
        ? Object.fromEntries(
            Object.entries(sku.specs).map(([code, valueId]) => [
              code,
              normalizeUuid(valueId),
            ]),
          )
        : undefined,
    })),
    sort: params.sort ?? 0,
    spuCode: params.spuCode,
    status: params.status ?? 0,
    subtitle: params.subtitle ?? '',
  };
}

const LIKE_BACKSLASH = String.fromCodePoint(92);

function escapeLikePattern(value: string): string {
  return value.replaceAll(
    /[\\%_]/g,
    (character) => `${LIKE_BACKSLASH}${character}`,
  );
}

async function resolveImageUrl(key: string): Promise<string> {
  if (key.length === 0) {
    return '';
  }
  try {
    return await getStorage().getUrl(key);
  } catch {
    return '';
  }
}

/** 读取商品详情时按当前存储配置回填图片地址（数据库只保存 data-key） */
async function resolveDetailHtml(html: string): Promise<string> {
  if (html.length === 0) {
    return '';
  }
  const keys = extractDetailImageKeys(html);
  const urlByKey = new Map<string, string>();
  await Promise.all(
    keys.map(async (key) => {
      urlByKey.set(key, await resolveImageUrl(key));
    }),
  );
  return renderDetailHtml(html, (key) => urlByKey.get(key) ?? '');
}

async function verifyProductStorage(
  images: NormalizedImageInput[],
  skus: SkuInput[],
  detailImageKeys: string[],
): Promise<void> {
  const imageKeys = images.map((image) => image.objectKey);
  const skuImageKeys = [
    ...new Set(
      skus.map((sku) => sku.imageKey ?? '').filter((key) => key.length > 0),
    ),
  ];
  if (
    imageKeys.length === 0 &&
    skuImageKeys.length === 0 &&
    detailImageKeys.length === 0
  ) {
    return;
  }
  try {
    const storage = getStorage();
    for (const key of imageKeys) {
      await verifyUploadedObject(storage, key, ['product']);
    }
    for (const key of skuImageKeys) {
      await verifyUploadedObject(storage, key, ['sku']);
    }
    for (const key of detailImageKeys) {
      await verifyUploadedObject(storage, key, ['product_detail']);
    }
  } catch (error) {
    if (error instanceof StorageValidationError) {
      throw new HttpFail(400, error.message);
    }
    throw error;
  }
}

async function loadProductDetail(db: DbExecutor, productId: string) {
  const [row] = await db
    .select({
      brandId: product.brandId,
      brandName: productBrand.name,
      categoryId: product.categoryId,
      categoryName: productCategory.name,
      createdAt: product.createdAt,
      description: product.description,
      detailHtml: product.detailHtml,
      id: product.id,
      name: product.name,
      salesCount: product.salesCount,
      slug: product.slug,
      sort: product.sort,
      spuCode: product.spuCode,
      status: product.status,
      subtitle: product.subtitle,
      updatedAt: product.updatedAt,
      version: product.version,
    })
    .from(product)
    .innerJoin(productBrand, eq(productBrand.id, product.brandId))
    .innerJoin(productCategory, eq(productCategory.id, product.categoryId))
    .where(eq(product.id, productId))
    .limit(1);
  if (!row) {
    return null;
  }

  const imageRows = await db
    .select({
      id: productImage.id,
      objectKey: productImage.objectKey,
      sort: productImage.sort,
    })
    .from(productImage)
    .where(eq(productImage.productId, productId))
    .orderBy(asc(productImage.sort), asc(productImage.id));
  const attributeRows = await db
    .select({
      attributeId: productAttributeValueRel.attributeId,
      code: productAttribute.code,
      id: productAttributeValueRel.id,
      inputType: productAttribute.inputType,
      name: productAttribute.name,
      numericValue: productAttributeValueRel.numericValue,
      unit: productAttribute.unit,
      valueId: productAttributeValueRel.valueId,
      valueText: productAttributeValueRel.valueText,
    })
    .from(productAttributeValueRel)
    .innerJoin(
      productAttribute,
      eq(productAttribute.id, productAttributeValueRel.attributeId),
    )
    .where(eq(productAttributeValueRel.productId, productId))
    .orderBy(
      asc(productAttributeValueRel.sort),
      asc(productAttributeValueRel.createdAt),
      asc(productAttributeValueRel.id),
    );
  const skuRows = await db
    .select()
    .from(productSku)
    .where(and(eq(productSku.productId, productId), eq(productSku.status, 1)))
    .orderBy(
      asc(productSku.sort),
      asc(productSku.createdAt),
      asc(productSku.id),
    );

  const skuIds = skuRows.map((sku) => sku.id);
  const specRows =
    skuIds.length === 0
      ? []
      : await db
          .select({
            attributeId: productSkuSpecValue.attributeId,
            code: productAttribute.code,
            name: productAttribute.name,
            skuId: productSkuSpecValue.skuId,
            valueId: productSkuSpecValue.attributeValueId,
            valueText: productSkuSpecValue.valueText,
          })
          .from(productSkuSpecValue)
          .innerJoin(
            productAttribute,
            eq(productAttribute.id, productSkuSpecValue.attributeId),
          )
          .innerJoin(
            productAttributeValue,
            eq(productAttributeValue.id, productSkuSpecValue.attributeValueId),
          )
          .where(inArray(productSkuSpecValue.skuId, skuIds))
          .orderBy(asc(productAttribute.code), asc(productAttribute.id));

  const specItemsBySku = new Map<
    string,
    Array<{
      attributeId: string;
      code: string;
      name: string;
      valueId: string;
      valueText: string;
    }>
  >();
  for (const spec of specRows) {
    const items = specItemsBySku.get(spec.skuId) ?? [];
    items.push({
      attributeId: spec.attributeId,
      code: spec.code,
      name: spec.name,
      valueId: spec.valueId,
      valueText: spec.valueText,
    });
    specItemsBySku.set(spec.skuId, items);
  }

  const images = await Promise.all(
    imageRows.map(async (image) => ({
      id: image.id,
      objectKey: image.objectKey,
      sort: image.sort,
      url: await resolveImageUrl(image.objectKey),
    })),
  );
  const skus = await Promise.all(
    skuRows.map(async (sku) => ({
      costPrice: sku.costPrice,
      id: sku.id,
      imageKey: sku.imageKey,
      imageUrl: await resolveImageUrl(sku.imageKey),
      marketPrice: sku.marketPrice,
      name: sku.name,
      price: sku.price,
      skuCode: sku.skuCode,
      sort: sku.sort,
      specItems: specItemsBySku.get(sku.id) ?? [],
      specKey: sku.specKey,
      specs: sku.specs,
      status: sku.status,
      stock: sku.stock,
    })),
  );
  const template =
    (await loadEffectiveCategoryTemplate(db, row.categoryId)) ?? [];

  return {
    attributes: attributeRows,
    brandId: row.brandId,
    brandName: row.brandName,
    categoryId: row.categoryId,
    categoryName: row.categoryName,
    createdAt: row.createdAt,
    description: row.description,
    detailHtml: await resolveDetailHtml(row.detailHtml),
    id: row.id,
    images,
    name: row.name,
    salesCount: row.salesCount,
    slug: row.slug,
    skus,
    sort: row.sort,
    spuCode: row.spuCode,
    status: row.status,
    subtitle: row.subtitle,
    template,
    updatedAt: row.updatedAt,
    version: row.version,
  };
}

async function validateBrandAndCategoryRefs(
  tx: DbExecutor,
  input: Pick<ProductWriteInput, 'brandId' | 'categoryId'>,
): Promise<void> {
  if (!isUuidLike(input.brandId)) {
    throw new HttpFail(400, '品牌不存在');
  }
  const [brand] = await tx
    .select({ id: productBrand.id, status: productBrand.status })
    .from(productBrand)
    .where(eq(productBrand.id, input.brandId))
    // 共享锁阻止并发的品牌删除在商品写入前提交（与品牌删除的 FOR UPDATE 配合）
    .for('share');
  if (!brand) {
    throw new HttpFail(400, '品牌不存在');
  }
  if (brand.status !== 1) {
    throw new HttpFail(400, '品牌已停用');
  }

  if (!isUuidLike(input.categoryId)) {
    throw new HttpFail(400, '分类不存在');
  }
  const [category] = await tx
    .select({
      id: productCategory.id,
      isLeaf: productCategory.isLeaf,
      status: productCategory.status,
    })
    .from(productCategory)
    .where(eq(productCategory.id, input.categoryId))
    // 共享锁阻止并发的分类树移动/删除把商品分类变为非叶子或删除；配合分类侧 FOR UPDATE
    .for('share');
  if (!category) {
    throw new HttpFail(400, '分类不存在');
  }
  if (!category.isLeaf) {
    throw new HttpFail(400, '商品只能挂载叶子分类');
  }
  if (category.status !== 1) {
    throw new HttpFail(400, '分类已停用');
  }
}

async function loadPresetValues(
  tx: DbExecutor,
  valueIds: string[],
): Promise<PresetValueMap> {
  const presetValues: PresetValueMap = new Map();
  const lookupIds = [...new Set(valueIds)].filter((valueId) =>
    isUuidLike(valueId),
  );
  if (lookupIds.length === 0) {
    return presetValues;
  }
  const rows = await tx
    .select({
      attributeId: productAttributeValue.attributeId,
      id: productAttributeValue.id,
      numericValue: productAttributeValue.numericValue,
      status: productAttributeValue.status,
      valueText: productAttributeValue.valueText,
    })
    .from(productAttributeValue)
    .where(inArray(productAttributeValue.id, lookupIds))
    // 共享锁阻止预设值在商品写入事务提交前被并发删除/禁用
    .for('share');
  for (const row of rows) {
    presetValues.set(row.id, row);
  }
  return presetValues;
}

async function validateExistingSkus(
  tx: DbExecutor,
  productId: string,
  skus: NormalizedSku[],
): Promise<void> {
  const providedIds = skus
    .map((sku) => sku.id)
    .filter((id): id is string => id !== null);
  if (providedIds.length === 0) {
    return;
  }
  if (providedIds.some((id) => !isUuidLike(id))) {
    throw new HttpFail(400, 'SKU 不存在');
  }
  const rows = await tx
    .select({ id: productSku.id })
    .from(productSku)
    .where(
      and(
        eq(productSku.productId, productId),
        inArray(productSku.id, providedIds),
      ),
    );
  if (rows.length !== providedIds.length) {
    throw new HttpFail(400, 'SKU 不存在');
  }
}

async function checkSkuCodeConflicts(
  tx: DbExecutor,
  skus: NormalizedSku[],
  existingProductId: null | string,
): Promise<void> {
  if (skus.length === 0) {
    return;
  }
  const codes = skus.map((sku) => sku.skuCode);
  const rows = await tx
    .select({ id: productSku.id, productId: productSku.productId })
    .from(productSku)
    .where(inArray(productSku.skuCode, codes));
  if (rows.length === 0) {
    return;
  }
  // 同一商品内、本次提交的 SKU（ownIds）之间允许复用编码以支持交换/链式调整；
  // 本次被省略的停用 SKU 不在 ownIds 中，其保留的 sku_code 仍会被视为冲突。
  const ownIds = new Set(
    existingProductId === null
      ? []
      : skus.map((sku) => sku.id).filter((id): id is string => id !== null),
  );
  const hasConflict = rows.some(
    (row) =>
      !(
        existingProductId !== null &&
        row.productId === existingProductId &&
        ownIds.has(row.id)
      ),
  );
  if (hasConflict) {
    throw new HttpFail(409, 'SKU 编码已存在');
  }
}

/**
 * 解析新增商品的 slug：显式传入时校验唯一，否则按名称/SPU 编码自动生成，
 * 冲突时在同前缀下追加编号（-2、-3……）。
 */
async function resolveProductSlug(
  tx: DbExecutor,
  input: ProductWriteInput,
): Promise<string> {
  if (input.slug !== undefined) {
    const [duplicateSlug] = await tx
      .select({ id: product.id })
      .from(product)
      .where(eq(product.slug, input.slug))
      .limit(1);
    if (duplicateSlug) {
      throw new HttpFail(409, 'Slug 已存在');
    }
    return input.slug;
  }
  const base = buildSlugBase(input.name, input.spuCode, 'product');
  const rows = await tx
    .select({ slug: product.slug })
    .from(product)
    .where(or(eq(product.slug, base), like(product.slug, `${base}-%`)));
  return pickAvailableSlug(
    base,
    rows.map((row) => row.slug),
  );
}

async function prepareProductData(
  tx: DbExecutor,
  input: ProductWriteInput,
  existingProductId: null | string,
): Promise<PreparedProductData> {
  await validateBrandAndCategoryRefs(tx, input);
  const template = await loadEffectiveCategoryTemplate(tx, input.categoryId);
  if (!template) {
    throw new HttpFail(400, '分类不存在');
  }

  const valueIdSet = new Set<string>();
  for (const attribute of input.attributes) {
    if (attribute.valueId) {
      valueIdSet.add(attribute.valueId);
    }
  }
  for (const sku of input.skus) {
    for (const valueId of Object.values(sku.specs ?? {})) {
      if (valueId) {
        valueIdSet.add(valueId);
      }
    }
  }
  const presetValues = await loadPresetValues(tx, [...valueIdSet]);

  const templateAttributeIds = new Set(
    template.map((binding) => binding.attributeId),
  );
  const unknownAttributeIds = [
    ...new Set(input.attributes.map((attribute) => attribute.attributeId)),
  ].filter(
    (attributeId) =>
      !templateAttributeIds.has(attributeId) && isUuidLike(attributeId),
  );
  const attributeNames = new Map<string, string>();
  if (unknownAttributeIds.length > 0) {
    const attributeRows = await tx
      .select({ id: productAttribute.id, name: productAttribute.name })
      .from(productAttribute)
      .where(inArray(productAttribute.id, unknownAttributeIds));
    for (const attribute of attributeRows) {
      attributeNames.set(attribute.id, attribute.name);
    }
  }

  const attributesResult = validateSpuAttributes(
    input.attributes,
    template,
    presetValues,
    attributeNames,
  );
  if (!attributesResult.ok) {
    throw new HttpFail(400, attributesResult.error);
  }
  const skusResult = validateSkus(input.skus, template, presetValues);
  if (!skusResult.ok) {
    throw new HttpFail(400, skusResult.error);
  }
  const statusError = validateOnSaleSkuRequirement(
    input.status,
    skusResult.value.length,
  );
  if (statusError) {
    throw new HttpFail(400, statusError);
  }
  if (existingProductId !== null) {
    await validateExistingSkus(tx, existingProductId, skusResult.value);
  }
  await checkSkuCodeConflicts(tx, skusResult.value, existingProductId);
  return {
    attributes: attributesResult.value,
    skus: skusResult.value,
  };
}

async function insertSkuSpecRows(
  tx: DbExecutor,
  skuId: string,
  rows: NormalizedSkuSpecRow[],
): Promise<void> {
  if (rows.length === 0) {
    return;
  }
  await tx.insert(productSkuSpecValue).values(
    rows.map((row) => ({
      attributeId: row.attributeId,
      attributeValueId: row.attributeValueId,
      numericValue: row.numericValue,
      skuId,
      valueText: row.valueText,
    })),
  );
}

async function insertSku(
  tx: DbExecutor,
  productId: string,
  sku: NormalizedSku,
): Promise<void> {
  const [inserted] = await tx
    .insert(productSku)
    .values({
      costPrice: sku.costPrice,
      imageKey: sku.imageKey,
      marketPrice: sku.marketPrice,
      name: sku.name,
      price: sku.price,
      productId,
      skuCode: sku.skuCode,
      sort: sku.sort,
      specKey: sku.specKey,
      specs: sku.specs,
      status: 1,
      stock: sku.stock,
    })
    .returning({ id: productSku.id });
  if (!inserted) {
    throw new Error('创建 SKU 失败');
  }
  await insertSkuSpecRows(tx, inserted.id, sku.specRows);
}

async function updateSku(
  tx: DbExecutor,
  productId: string,
  skuId: string,
  sku: NormalizedSku,
  now: Date,
): Promise<void> {
  await tx
    .update(productSku)
    .set({
      costPrice: sku.costPrice,
      imageKey: sku.imageKey,
      marketPrice: sku.marketPrice,
      name: sku.name,
      price: sku.price,
      skuCode: sku.skuCode,
      sort: sku.sort,
      specKey: sku.specKey,
      specs: sku.specs,
      status: 1,
      stock: sku.stock,
      updatedAt: now,
    })
    .where(and(eq(productSku.id, skuId), eq(productSku.productId, productId)));
  await tx
    .delete(productSkuSpecValue)
    .where(eq(productSkuSpecValue.skuId, skuId));
  await insertSkuSpecRows(tx, skuId, sku.specRows);
}

async function insertRelations(
  tx: DbExecutor,
  productId: string,
  prepared: PreparedProductData,
  images: NormalizedImageInput[],
): Promise<void> {
  if (images.length > 0) {
    await tx.insert(productImage).values(
      images.map((image) => ({
        objectKey: image.objectKey,
        productId,
        sort: image.sort,
      })),
    );
  }
  if (prepared.attributes.length > 0) {
    await tx.insert(productAttributeValueRel).values(
      prepared.attributes.map((attribute) => ({
        attributeId: attribute.attributeId,
        numericValue: attribute.numericValue,
        productId,
        sort: attribute.sort,
        valueId: attribute.valueId,
        valueText: attribute.valueText,
      })),
    );
  }
}

/** 商品 SPU / SKU 管理接口，挂载在 /api/product/products */
const productItemRoutes = new Hono<AppEnv>();

productItemRoutes.get(
  '/',
  requireAuth('admin'),
  requirePermission('product:product:list'),
  async (c) => {
    const rawQuery = Object.fromEntries(
      Object.entries(c.req.query()).filter(([, value]) => value !== ''),
    );
    const parsed = listQuerySchema.safeParse(rawQuery);
    if (!parsed.success) {
      return fail(c, 400, zodErrorMessage(parsed.error));
    }
    const { brandId, categoryId, keyword, page, pageSize, status } =
      parsed.data;
    const db = c.var.db;
    const conditions: SQL[] = [];
    if (keyword) {
      const pattern = `%${escapeLikePattern(keyword)}%`;
      conditions.push(
        sql`(${product.name} ILIKE ${pattern} OR ${product.spuCode} ILIKE ${pattern} OR ${product.slug} ILIKE ${pattern})`,
      );
    }
    if (status !== undefined) {
      conditions.push(eq(product.status, status));
    }
    if (brandId) {
      conditions.push(eq(product.brandId, brandId));
    }
    if (categoryId) {
      conditions.push(
        sql`${product.categoryId} IN (
          SELECT c.id FROM product_category c
          WHERE c.id = ${categoryId}::uuid OR ${categoryId}::uuid = ANY(c.ancestor_ids)
        )`,
      );
    }
    const whereClause = conditions.length > 0 ? and(...conditions) : undefined;

    const minPriceSql = sql<string>`COALESCE((SELECT MIN(s.price) FROM product_sku s WHERE s.product_id = ${product.id} AND s.status = 1), 0)::numeric(12, 2)`;
    const maxPriceSql = sql<string>`COALESCE((SELECT MAX(s.price) FROM product_sku s WHERE s.product_id = ${product.id} AND s.status = 1), 0)::numeric(12, 2)`;
    const totalStockSql = sql<string>`COALESCE((SELECT SUM(s.stock) FROM product_sku s WHERE s.product_id = ${product.id} AND s.status = 1), 0)`;
    const skuCountSql = sql<number>`(SELECT COUNT(*) FROM product_sku s WHERE s.product_id = ${product.id} AND s.status = 1)::int`;
    const mainImageKeySql = sql<string>`COALESCE((SELECT i.object_key FROM product_image i WHERE i.product_id = ${product.id} ORDER BY i.sort ASC, i.id ASC LIMIT 1), '')`;

    const rows = await db
      .select({
        brandId: product.brandId,
        brandName: productBrand.name,
        categoryId: product.categoryId,
        categoryName: productCategory.name,
        createdAt: product.createdAt,
        id: product.id,
        mainImageKey: mainImageKeySql,
        maxPrice: maxPriceSql,
        minPrice: minPriceSql,
        name: product.name,
        salesCount: product.salesCount,
        slug: product.slug,
        skuCount: skuCountSql,
        sort: product.sort,
        spuCode: product.spuCode,
        status: product.status,
        subtitle: product.subtitle,
        totalStock: totalStockSql,
        updatedAt: product.updatedAt,
        version: product.version,
      })
      .from(product)
      .innerJoin(productBrand, eq(productBrand.id, product.brandId))
      .innerJoin(productCategory, eq(productCategory.id, product.categoryId))
      .where(whereClause)
      .orderBy(asc(product.sort), desc(product.createdAt), desc(product.id))
      .limit(pageSize)
      .offset((page - 1) * pageSize);

    const [countRow] = await db
      .select({ total: sql<number>`COUNT(*)::int` })
      .from(product)
      .where(whereClause);
    const total = countRow?.total ?? 0;

    const items = await Promise.all(
      rows.map(async (row) => ({
        brandId: row.brandId,
        brandName: row.brandName,
        categoryId: row.categoryId,
        categoryName: row.categoryName,
        createdAt: row.createdAt,
        id: row.id,
        mainImageKey: row.mainImageKey,
        mainImageUrl: await resolveImageUrl(row.mainImageKey),
        maxPrice: row.maxPrice,
        minPrice: row.minPrice,
        name: row.name,
        salesCount: row.salesCount,
        slug: row.slug,
        skuCount: row.skuCount,
        sort: row.sort,
        spuCode: row.spuCode,
        status: row.status,
        subtitle: row.subtitle,
        totalStock: Number(row.totalStock),
        updatedAt: row.updatedAt,
        version: row.version,
      })),
    );

    return ok(c, { items, total });
  },
);

productItemRoutes.get(
  '/:id',
  requireAuth('admin'),
  requirePermission('product:product:list'),
  async (c) => {
    const rawId = c.req.param('id') ?? '';
    if (!isUuidLike(rawId)) {
      return fail(c, 400, '参数错误');
    }
    const id = rawId.toLowerCase();
    const detail = await loadProductDetail(c.var.db, id);
    if (!detail) {
      return fail(c, 404, '商品不存在');
    }
    return ok(c, detail);
  },
);

productItemRoutes.post(
  '/',
  requireAuth('admin'),
  requirePermission('product:product:create'),
  async (c) => {
    const body = await readJsonObject(c);
    if (!body) {
      return fail(c, 400, '请求体必须是 JSON 对象');
    }
    const parsed = createProductSchema.safeParse(body);
    if (!parsed.success) {
      return fail(c, 400, zodErrorMessage(parsed.error));
    }
    try {
      const input = buildWriteInput(parsed.data);
      await verifyProductStorage(
        input.images,
        input.skus,
        input.detailImageKeys,
      );
      const autoSlug = input.slug === undefined;
      const maxAttempts = autoSlug ? 3 : 1;
      for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
        try {
          const detail = await c.var.db.transaction(async (tx) => {
            // 与属性定义、类目模板写入互斥；必须在本事务任何行锁之前获取共享锁
            await lockCatalogDefinitionsForShare(tx);
            const prepared = await prepareProductData(tx, input, null);
            const slug = await resolveProductSlug(tx, input);
            const [inserted] = await tx
              .insert(product)
              .values({
                brandId: input.brandId,
                categoryId: input.categoryId,
                description: input.description,
                detailHtml: input.detailHtml,
                name: input.name,
                slug,
                sort: input.sort,
                spuCode: input.spuCode,
                status: input.status,
                subtitle: input.subtitle,
                version: 1,
              })
              .returning({ id: product.id });
            if (!inserted) {
              throw new Error('创建商品失败');
            }
            await insertRelations(tx, inserted.id, prepared, input.images);
            for (const sku of prepared.skus) {
              await insertSku(tx, inserted.id, sku);
            }
            await enqueueProductSearchEvent(tx, inserted.id, 'upsert');
            const created = await loadProductDetail(tx, inserted.id);
            if (!created) {
              throw new Error('创建商品失败');
            }
            return created;
          });
          return ok(c, detail);
        } catch (error) {
          const pgError = findPgError(error);
          // 自动 slug 与并发创建撞唯一索引时整体重试事务，重新挑选可用编号；
          // 显式 slug 冲突与其它唯一约束冲突直接返回 409。
          if (
            autoSlug &&
            attempt < maxAttempts - 1 &&
            pgError?.code === '23505' &&
            pgError.constraint === 'product_slug_unique'
          ) {
            continue;
          }
          throw error;
        }
      }
      return fail(c, 409, 'Slug 已存在');
    } catch (error) {
      const failure = mapRouteError(c, error);
      if (failure) {
        return failure;
      }
      throw error;
    }
  },
);

productItemRoutes.put(
  '/:id',
  requireAuth('admin'),
  requirePermission('product:product:update'),
  async (c) => {
    const rawId = c.req.param('id') ?? '';
    if (!isUuidLike(rawId)) {
      return fail(c, 400, '参数错误');
    }
    const id = rawId.toLowerCase();
    const body = await readJsonObject(c);
    if (!body) {
      return fail(c, 400, '请求体必须是 JSON 对象');
    }
    const parsed = updateProductSchema.safeParse(body);
    if (!parsed.success) {
      return fail(c, 400, zodErrorMessage(parsed.error));
    }
    const { version } = parsed.data;
    try {
      const input = buildWriteInput(parsed.data);
      await verifyProductStorage(
        input.images,
        input.skus,
        input.detailImageKeys,
      );
      const detail = await c.var.db.transaction(async (tx) => {
        // 与属性定义、类目模板写入互斥；必须在本事务任何行锁之前获取共享锁
        await lockCatalogDefinitionsForShare(tx);
        const [existing] = await tx
          .select({
            id: product.id,
            slug: product.slug,
            version: product.version,
          })
          .from(product)
          .where(eq(product.id, id))
          .for('update');
        if (!existing) {
          throw new HttpFail(404, '商品不存在');
        }
        if (existing.version !== version) {
          throw new HttpFail(409, '商品已被修改，请刷新后重试');
        }
        if (input.slug !== undefined && input.slug !== existing.slug) {
          const [duplicateSlug] = await tx
            .select({ id: product.id })
            .from(product)
            .where(and(eq(product.slug, input.slug), ne(product.id, id)))
            .limit(1);
          if (duplicateSlug) {
            throw new HttpFail(409, 'Slug 已存在');
          }
        }
        const prepared = await prepareProductData(tx, input, id);
        const now = new Date();
        // 先停用全部现有 SKU。本次未提交（被省略）的 SKU 保持停用且原 sku_code 保留，
        // 不释放其编码（仍占用全局唯一索引），因此其它 SKU 不能复用被省略 SKU 的编码。
        await tx
          .update(productSku)
          .set({ status: 0, updatedAt: now })
          .where(and(eq(productSku.productId, id), eq(productSku.status, 1)));
        await tx
          .update(product)
          .set({
            brandId: input.brandId,
            categoryId: input.categoryId,
            description: input.description,
            detailHtml: input.detailHtml,
            name: input.name,
            slug: input.slug ?? existing.slug,
            sort: input.sort,
            spuCode: input.spuCode,
            status: input.status,
            subtitle: input.subtitle,
            updatedAt: now,
            version: sql`${product.version} + 1`,
          })
          .where(eq(product.id, id));
        await tx.delete(productImage).where(eq(productImage.productId, id));
        await tx
          .delete(productAttributeValueRel)
          .where(eq(productAttributeValueRel.productId, id));
        await insertRelations(tx, id, prepared, input.images);
        // 本次提交的已有 SKU 先统一写入临时唯一编码 '__tmp_'+uuid（42 字符，≤64），
        // 释放它们原先占用的 sku_code，随后再写最终编码。
        // 这样同商品内的 SKU 编码交换/链式调整不会在中间状态撞全局唯一索引；
        // 所有临时写入与最终写入同事务，任一步失败都会整体回滚。
        const providedSkuIds = prepared.skus
          .map((sku) => sku.id)
          .filter((skuId): skuId is string => skuId !== null);
        for (const skuId of providedSkuIds) {
          await tx
            .update(productSku)
            .set({ skuCode: buildTemporarySkuCode(randomUUID()) })
            .where(and(eq(productSku.id, skuId), eq(productSku.productId, id)));
        }
        for (const sku of prepared.skus) {
          await (sku.id === null
            ? insertSku(tx, id, sku)
            : updateSku(tx, id, sku.id, sku, now));
        }
        await enqueueProductSearchEvent(tx, id, 'upsert');
        const updated = await loadProductDetail(tx, id);
        if (!updated) {
          throw new Error('更新商品失败');
        }
        return updated;
      });
      return ok(c, detail);
    } catch (error) {
      const failure = mapRouteError(c, error);
      if (failure) {
        return failure;
      }
      throw error;
    }
  },
);

productItemRoutes.patch(
  '/:id/status',
  requireAuth('admin'),
  requirePermission('product:product:update'),
  async (c) => {
    const rawId = c.req.param('id') ?? '';
    if (!isUuidLike(rawId)) {
      return fail(c, 400, '参数错误');
    }
    const id = rawId.toLowerCase();
    const body = await readJsonObject(c);
    if (!body) {
      return fail(c, 400, '请求体必须是 JSON 对象');
    }
    const parsed = statusBodySchema.safeParse(body);
    if (!parsed.success) {
      return fail(c, 400, zodErrorMessage(parsed.error));
    }
    const { status, version } = parsed.data;
    try {
      const result = await c.var.db.transaction(async (tx) => {
        await lockCatalogDefinitionsForShare(tx);
        const [existing] = await tx
          .select({
            brandId: product.brandId,
            categoryId: product.categoryId,
            id: product.id,
            version: product.version,
          })
          .from(product)
          .where(eq(product.id, id))
          .for('update');
        if (!existing) {
          throw new HttpFail(404, '商品不存在');
        }
        if (existing.version !== version) {
          throw new HttpFail(409, '商品已被修改，请刷新后重试');
        }
        if (status === 1) {
          // 上架仍须满足商品分类/品牌约束（与新增/编辑一致），避免品牌或分类停用后绕过校验上架
          await validateBrandAndCategoryRefs(tx, existing);
          const [countRow] = await tx
            .select({ total: sql<number>`COUNT(*)::int` })
            .from(productSku)
            .where(and(eq(productSku.productId, id), eq(productSku.status, 1)));
          const statusError = validateOnSaleSkuRequirement(
            status,
            countRow?.total ?? 0,
          );
          if (statusError) {
            throw new HttpFail(400, statusError);
          }
        }
        const now = new Date();
        const [updated] = await tx
          .update(product)
          .set({
            status,
            updatedAt: now,
            version: sql`${product.version} + 1`,
          })
          .where(eq(product.id, id))
          .returning({ status: product.status, version: product.version });
        if (!updated) {
          throw new HttpFail(404, '商品不存在');
        }
        await enqueueProductSearchEvent(tx, id, 'upsert');
        return { id, status: updated.status, version: updated.version };
      });
      return ok(c, result);
    } catch (error) {
      const failure = mapRouteError(c, error);
      if (failure) {
        return failure;
      }
      throw error;
    }
  },
);

productItemRoutes.delete(
  '/:id',
  requireAuth('admin'),
  requirePermission('product:product:delete'),
  async (c) => {
    const rawId = c.req.param('id') ?? '';
    if (!isUuidLike(rawId)) {
      return fail(c, 400, '参数错误');
    }
    const id = rawId.toLowerCase();
    try {
      await c.var.db.transaction(async (tx) => {
        const deleted = await tx
          .delete(product)
          .where(eq(product.id, id))
          .returning({ id: product.id });
        if (deleted.length === 0) {
          throw new HttpFail(404, '商品不存在');
        }
        await enqueueProductSearchEvent(tx, id, 'delete');
      });
      return ok(c, { id });
    } catch (error) {
      const failure = mapRouteError(c, error);
      if (failure) {
        return failure;
      }
      throw error;
    }
  },
);

export { productItemRoutes };
