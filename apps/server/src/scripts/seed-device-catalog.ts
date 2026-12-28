import type {
  BrandKey,
  CatalogAttributeValue,
  CatalogDataset,
  CatalogProduct,
  CategoryKey,
  InputType,
  ValueSource,
} from './device-catalog/generator.js';

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import {
  assertCatalogValid,
  ATTRIBUTE_DEFS,
  BRAND_DEFS,
  CATEGORY_DEFS,
  DATASET_NAME,
  DATASET_NOTE,
  DATASET_VERSION,
  displayAttributeValue,
  generateCatalog,
  getAttributeDef,
} from './device-catalog/generator.js';

type Mode = 'export' | 'import' | 'validate';

interface ExportAttribute {
  code: string;
  name: string;
  value: string;
  unit: string;
  numericValue: null | number;
}

interface ExportSku {
  skuCode: string;
  name: string;
  price: number;
  marketPrice: number;
  costPrice: number;
  stock: number;
  specs: Record<string, string>;
}

interface ExportProduct {
  spuCode: string;
  slug: string;
  name: string;
  subtitle: string;
  brand: string;
  category: string;
  status: number;
  priceMin: number;
  priceMax: number;
  totalStock: number;
  skuCount: number;
  description: string;
  detailHtml: string;
  variants: Record<string, string[]>;
  attributes: ExportAttribute[];
  skus: ExportSku[];
}

interface ApiAttributeValue {
  id: string;
  valueText: string;
  numericValue: null | string;
  sort: number;
  status: number;
}

interface ApiAttribute {
  id: string;
  code: string;
  name: string;
  inputType: InputType;
  valueSource: ValueSource;
  unit: string;
  status?: number;
  values: ApiAttributeValue[];
}

interface ApiBrandOption {
  id: string;
  name: string;
  slug: string;
}

interface ApiCategoryNode {
  id: string;
  name: string;
  slug: string;
  parentId: null | string;
  isLeaf: boolean;
  status: number;
  children?: ApiCategoryNode[];
}

interface ApiTemplateBinding {
  attributeId: string;
  isRequired: boolean;
  isFilterable: boolean;
  isSearchable: boolean;
  isVariantSpec: boolean;
  sort: number;
}

interface ApiTemplateResponse {
  effective: unknown;
  own: ApiTemplateBinding[];
}

interface ApiProductListItem {
  id: string;
  spuCode: string;
  name: string;
}

interface ApiPaged<T> {
  items: T[];
  total: number;
}

interface ApiAttributePayload {
  attributeId: string;
  numericValue?: number;
  sort: number;
  valueId?: string;
  valueText?: string;
}

interface ApiSkuPayload {
  skuCode: string;
  name: string;
  price: string;
  marketPrice: string;
  costPrice: string;
  stock: number;
  sort: number;
  specs: Record<string, string>;
}

interface ApiProductPayload {
  spuCode: string;
  slug: string;
  name: string;
  subtitle: string;
  brandId: string;
  categoryId: string;
  description: string;
  detailHtml: string;
  status: number;
  sort: number;
  attributes: ApiAttributePayload[];
  skus: ApiSkuPayload[];
}

interface SeedContext {
  attributes: Map<string, ApiAttribute>;
  brandIds: Map<BrandKey, string>;
  categoryIds: Map<CategoryKey, string>;
}

const PRODUCT_CSV_ATTRIBUTE_CODES = [
  'screen_size',
  'screen_type',
  'screen_resolution',
  'refresh_rate',
  'processor',
  'gpu_model',
  'vram',
  'memory_type',
  'storage_type',
  'battery_capacity',
  'battery_capacity_wh',
  'charging_power',
  'rear_main_camera',
  'front_camera',
  'speaker_count',
  'cooling_system',
  'body_weight',
  'body_weight_kg',
  'body_material',
  'operating_system',
  'network_type',
  'sim_support',
  'protection_grade',
  'unlock_method',
  'nfc',
  'wireless_charging',
  'satellite_call',
  'stylus_support',
  'keyboard_support',
  'fingerprint_unlock',
  'backlit_keyboard',
  'touchscreen_support',
  'ports',
] as const;

const INPUT_TYPE_LABELS: Record<InputType, string> = {
  bool: '布尔',
  enum: '单选',
  multi_enum: '多选',
  number: '数值',
  text: '文本',
};

const VALUE_SOURCE_LABELS: Record<ValueSource, string> = {
  free: '自由填写',
  preset: '预设值',
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function getErrorMessage(payload: unknown, fallback: string): string {
  if (isRecord(payload)) {
    if (typeof payload.message === 'string' && payload.message.length > 0) {
      return payload.message;
    }
    if (typeof payload.error === 'string' && payload.error.length > 0) {
      return payload.error;
    }
  }
  return fallback;
}

class SeedApiClient {
  private readonly baseUrl: string;
  private token = '';

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl.replaceAll(/\/+$/g, '');
  }

  async login(username: string, password: string): Promise<void> {
    const data = await this.request<{ accessToken?: string }>(
      'POST',
      '/auth/login',
      { password, username },
      false,
    );
    if (!data.accessToken) {
      throw new Error('登录成功但未返回 accessToken');
    }
    this.token = data.accessToken;
  }

  async request<T>(
    method: string,
    path: string,
    body?: unknown,
    withAuth = true,
  ): Promise<T> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (withAuth && this.token.length > 0) {
      headers.Authorization = `Bearer ${this.token}`;
    }
    if (body !== undefined) {
      headers['Content-Type'] = 'application/json';
    }
    let response: Response;
    try {
      response = await fetch(`${this.baseUrl}${path}`, {
        body: body === undefined ? undefined : JSON.stringify(body),
        headers,
        method,
        signal: AbortSignal.timeout(60_000),
      });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      throw new Error(`请求 ${method} ${path} 失败：${reason}`, {
        cause: error,
      });
    }
    const text = await response.text();
    let payload: unknown;
    try {
      payload = text.length > 0 ? JSON.parse(text) : null;
    } catch {
      throw new Error(
        `请求 ${method} ${path} 返回非 JSON 响应（HTTP ${response.status}）：${text.slice(0, 200)}`,
      );
    }
    if (!response.ok) {
      const message = getErrorMessage(payload, text.slice(0, 200));
      throw new Error(
        `请求 ${method} ${path} 失败（HTTP ${response.status}）：${message}`,
      );
    }
    if (!isRecord(payload) || payload.code !== 0) {
      throw new Error(
        `请求 ${method} ${path} 失败：${getErrorMessage(payload, '接口返回异常')}`,
      );
    }
    return payload.data as T;
  }
}

function parseMode(args: readonly string[]): Mode {
  const flags = args.filter((arg) => arg !== '--');
  if (flags.includes('--export-only')) {
    return 'export';
  }
  if (flags.includes('--dry-run')) {
    return 'validate';
  }
  const unknown = flags.filter((arg) => arg !== '--help' && arg !== '-h');
  if (unknown.length > 0) {
    throw new Error(
      `未知参数：${unknown.join(' ')}（支持 --export-only、--dry-run）`,
    );
  }
  return 'import';
}

function escapeCsv(value: number | string | undefined): string {
  const text = value === undefined ? '' : String(value);
  if (/[",\r\n]/.test(text)) {
    return `"${text.replaceAll('"', '""')}"`;
  }
  return text;
}

function toCsv(
  headers: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<number | string | undefined>>,
): string {
  const lines = [headers, ...rows].map((row) =>
    row.map((value) => escapeCsv(value)).join(','),
  );
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

function toExportAttribute(attribute: CatalogAttributeValue): ExportAttribute {
  return {
    code: attribute.code,
    name: attribute.name,
    numericValue:
      attribute.inputType === 'number'
        ? (attribute.values[0]?.numericValue ?? null)
        : null,
    unit: attribute.unit,
    value: displayAttributeValue(attribute),
  };
}

function toExportProduct(product: CatalogProduct): ExportProduct {
  const variants: Record<string, string[]> = {};
  for (const variant of product.variants) {
    variants[variant.code] = [...variant.values];
  }
  return {
    attributes: product.attributes.map(toExportAttribute),
    brand: product.brandName,
    category: product.categoryName,
    description: product.description,
    detailHtml: product.detailHtml,
    name: product.name,
    priceMax: product.maxPrice,
    priceMin: product.minPrice,
    skuCount: product.skuCount,
    skus: product.skus.map((sku) => ({
      costPrice: sku.costPrice,
      marketPrice: sku.marketPrice,
      name: sku.name,
      price: sku.price,
      skuCode: sku.skuCode,
      specs: { ...sku.specs },
      stock: sku.stock,
    })),
    slug: product.slug,
    spuCode: product.spuCode,
    status: product.status,
    subtitle: product.subtitle,
    totalStock: product.totalStock,
    variants,
  };
}

function buildExportDataset(dataset: CatalogDataset): Record<string, unknown> {
  return {
    attributeDefinitions: ATTRIBUTE_DEFS.map((attribute) => ({
      code: attribute.code,
      inputType: attribute.inputType,
      name: attribute.name,
      unit: attribute.unit,
      valueSource: attribute.valueSource,
      values: [...attribute.values],
    })),
    currency: 'CNY',
    dataset: DATASET_NAME,
    note: DATASET_NOTE,
    products: dataset.products.map(toExportProduct),
    summary: dataset.summary,
    version: DATASET_VERSION,
  };
}

function attributeColumnHeader(code: string): string {
  const attribute = getAttributeDef(code);
  return attribute.unit
    ? `${attribute.name}(${attribute.unit})`
    : attribute.name;
}

function buildProductsCsv(dataset: CatalogDataset): string {
  const headers = [
    '序号',
    'SPU编码',
    'Slug',
    '商品名称',
    '品牌',
    '分类',
    '状态',
    '副标题',
    '最低价(元)',
    '最高价(元)',
    '市场价下限(元)',
    '市场价上限(元)',
    'SKU数',
    '总库存',
    '可选机身颜色',
    '可选运行内存',
    '可选存储容量',
    '可选网络版本',
    ...PRODUCT_CSV_ATTRIBUTE_CODES.map((code) => attributeColumnHeader(code)),
  ];
  const rows = dataset.products.map((product, index) => {
    const attributeByCode = new Map(
      product.attributes.map((attribute) => [
        attribute.code,
        displayAttributeValue(attribute),
      ]),
    );
    const variantByCode = new Map(
      product.variants.map((variant) => [
        variant.code,
        variant.values.join(' / '),
      ]),
    );
    return [
      index + 1,
      product.spuCode,
      product.slug,
      product.name,
      product.brandName,
      product.categoryName,
      '在售',
      product.subtitle,
      product.minPrice.toFixed(2),
      product.maxPrice.toFixed(2),
      product.marketPriceMin.toFixed(2),
      product.marketPriceMax.toFixed(2),
      product.skuCount,
      product.totalStock,
      variantByCode.get('device_color') ?? '',
      variantByCode.get('ram_capacity') ?? '',
      variantByCode.get('storage_capacity') ?? '',
      variantByCode.get('network_version') ?? '',
      ...PRODUCT_CSV_ATTRIBUTE_CODES.map(
        (code) => attributeByCode.get(code) ?? '',
      ),
    ];
  });
  return toCsv(headers, rows);
}

function buildParametersCsv(dataset: CatalogDataset): string {
  const headers = [
    '序号',
    'SPU编码',
    '商品名称',
    '品牌',
    '分类',
    '参数分组',
    '参数编码',
    '参数名称',
    '参数值',
    '单位',
  ];
  const rows: Array<Array<number | string | undefined>> = [];
  let rowIndex = 0;
  for (const product of dataset.products) {
    for (const variant of product.variants) {
      rowIndex += 1;
      rows.push([
        rowIndex,
        product.spuCode,
        product.name,
        product.brandName,
        product.categoryName,
        '规格维度',
        variant.code,
        variant.name,
        variant.values.join(' / '),
        '',
      ]);
    }
    for (const attribute of product.attributes) {
      rowIndex += 1;
      rows.push([
        rowIndex,
        product.spuCode,
        product.name,
        product.brandName,
        product.categoryName,
        '商品参数',
        attribute.code,
        attribute.name,
        displayAttributeValue(attribute),
        attribute.unit,
      ]);
    }
  }
  return toCsv(headers, rows);
}

function buildSkusCsv(dataset: CatalogDataset): string {
  const headers = [
    '序号',
    'SPU编码',
    '商品名称',
    '品牌',
    '分类',
    'SKU编码',
    'SKU名称',
    '售价(元)',
    '市场价(元)',
    '成本价(元)',
    '库存',
    '机身颜色',
    '运行内存',
    '存储容量',
    '网络版本',
  ];
  const rows: Array<Array<number | string | undefined>> = [];
  let rowIndex = 0;
  for (const product of dataset.products) {
    for (const sku of product.skus) {
      rowIndex += 1;
      rows.push([
        rowIndex,
        product.spuCode,
        product.name,
        product.brandName,
        product.categoryName,
        sku.skuCode,
        sku.name,
        sku.price.toFixed(2),
        sku.marketPrice.toFixed(2),
        sku.costPrice.toFixed(2),
        sku.stock,
        sku.specs.device_color ?? '',
        sku.specs.ram_capacity ?? '',
        sku.specs.storage_capacity ?? '',
        sku.specs.network_version ?? '',
      ]);
    }
  }
  return toCsv(headers, rows);
}

function formatInt(value: number): string {
  return value.toLocaleString('en-US');
}

function md(value: number | string): string {
  return String(value)
    .replaceAll('|', String.raw`\|`)
    .replaceAll('\n', ' ');
}

function buildReadme(dataset: CatalogDataset): string {
  const { summary } = dataset;
  const categoryRows = summary.categories.map(
    (row) =>
      `| ${md(row.name)} | ${row.products} | ${formatInt(row.skus)} | ${row.minPrice} | ${row.maxPrice} | ${formatInt(row.totalStock)} |`,
  );
  const brandRows = summary.brands.map(
    (row) =>
      `| ${md(row.name)} | ${row.products} | ${formatInt(row.skus)} | ${row.minPrice} | ${row.maxPrice} |`,
  );
  const templateRows = CATEGORY_DEFS.map((category) => {
    const variantNames = category.template
      .filter((binding) => binding.isVariantSpec)
      .map((binding) => getAttributeDef(binding.code).name)
      .join('、');
    const spuNames = category.template
      .filter((binding) => !binding.isVariantSpec)
      .map((binding) => getAttributeDef(binding.code).name)
      .join('、');
    return `| ${md(category.name)} | 数码 | ${md(variantNames)} | ${md(spuNames)} |`;
  });
  const attributeRows = ATTRIBUTE_DEFS.map((attribute) => {
    const values =
      attribute.values.length > 0 ? attribute.values.join('、') : '—';
    return `| \`${attribute.code}\` | ${md(attribute.name)} | ${INPUT_TYPE_LABELS[attribute.inputType]} | ${VALUE_SOURCE_LABELS[attribute.valueSource]} | ${md(attribute.unit || '—')} | ${md(values)} |`;
  });
  const lines = [
    '# 数码商品演示数据（100 条）',
    '',
    `> ${DATASET_NOTE}`,
    '',
    '## 数据摘要',
    '',
    `- 商品：${formatInt(summary.totalProducts)} 条（手机 40、平板电脑 30、笔记本电脑 30），全部为在售商品。`,
    `- SKU：${formatInt(summary.totalSkus)} 个；库存合计：${formatInt(summary.totalStock)} 件。`,
    `- 售价区间：¥${summary.minPrice.toLocaleString('en-US')} – ¥${summary.maxPrice.toLocaleString('en-US')}，币种为人民币（CNY）。`,
    `- 品牌：${summary.brands.length} 个；叶子类目：${summary.categories.length} 个；业务属性：${ATTRIBUTE_DEFS.length} 个。`,
    '',
    '| 分类 | 商品数 | SKU 数 | 最低价（元） | 最高价（元） | 总库存 |',
    '| --- | ---: | ---: | ---: | ---: | ---: |',
    ...categoryRows,
    `| **合计** | **${summary.totalProducts}** | **${formatInt(summary.totalSkus)}** | **${summary.minPrice}** | **${summary.maxPrice}** | **${formatInt(summary.totalStock)}** |`,
    '',
    '| 品牌 | 商品数 | SKU 数 | 最低价（元） | 最高价（元） |',
    '| --- | ---: | ---: | ---: | ---: |',
    ...brandRows,
    '',
    '## 文件说明',
    '',
    '- [`products.json`](./products.json)：完整数据，含商品、规格维度、普通参数、SKU、价格库存、`detailHtml` 和属性字典。',
    '- [`products.csv`](./products.csv)：100 行商品宽表，主键为 SPU 编码；规格选项与全部普通参数按列展开，可直接用表格软件筛选。`NFC`、`无线充电` 等布尔的“支持/不支持”为展示值。',
    '- [`product-parameters.csv`](./product-parameters.csv)：商品 × 参数长表（含规格维度），适合透视表、检索或导入参数中心。',
    '- [`product-skus.csv`](./product-skus.csv)：全部 SKU 的编码、规格组合、售价、市场价、成本价与库存。',
    '- [`README.md`](./README.md)：本说明。',
    '',
    '### 字段约定',
    '',
    '- `attributes[].value` 为展示值；`numericValue` 仅数值属性有值，`unit` 为原始单位。多选属性（如 `ports`）在 JSON 的 `value` 中用顿号连接，在 `products.csv` 的对应单列中展示。',
    '- `variants` 的键与 `skus[].specs` 的键均为属性编码（见属性字典）；`variants` 的数组顺序即 SKU 规格组合顺序。',
    '- 所有价格以人民币元计，JSON 中为整数金额，CSV 中保留两位小数；`price` 为实际售价，`marketPrice` 为划线价，`costPrice` 为演示成本价。',
    '- 商品没有配置图片（`images` 为空），`detailHtml` 为纯文字富文本；数据库存储时由服务端写入并经过白名单清洗。',
    '',
    '## 类目属性模板',
    '',
    '| 分类 | 父级 | 规格维度（SKU） | 普通参数 |',
    '| --- | --- | --- | --- |',
    ...templateRows,
    '',
    '手机规格维度为机身颜色、运行内存、存储容量；平板电脑增加网络版本（Wi-Fi 版 / 5G 版）；笔记本电脑为机身颜色、运行内存、存储容量。手机与平板电脑自动包含 5G/4G、防护等级、解锁方式等参数，笔记本自动包含显卡、屏幕、电池、接口等参数。',
    '',
    '## 属性字典',
    '',
    '| 编码 | 名称 | 类型 | 值来源 | 单位 | 预设值 |',
    '| --- | --- | --- | --- | --- | --- |',
    ...attributeRows,
    '',
    '## 复现与导入',
    '',
    '数据生成器位于 `apps/server/src/scripts/device-catalog/generator.ts`，导入脚本为 `apps/server/src/scripts/seed-device-catalog.ts`。生成过程不使用随机数，重复运行得到相同商品与 SKU。',
    '',
    '```bash',
    '# 仅本地校验数据，不写文件、不访问 API',
    'pnpm_config_pm_on_fail=ignore pnpm -F @vben/server data:devices:check',
    '',
    '# 仅重新生成 JSON / CSV / README',
    'pnpm_config_pm_on_fail=ignore pnpm -F @vben/server data:devices:export',
    '',
    '# 生成文件并通过后台 API 幂等导入（需要服务端已启动，.env 中配置管理员账号）',
    'pnpm_config_pm_on_fail=ignore pnpm -F @vben/server data:devices',
    '```',
    '',
    `导入模式会读取 \`SEED_ADMIN_USERNAME\` / \`SEED_ADMIN_PASSWORD\` 登录后台 API，默认请求 \`http://127.0.0.1:\${PORT}/api\`（\`PORT\` 默认 8080），也可通过 \`DEVICE_SEED_API_BASE\` 覆盖 API 根地址。重复执行时，已有品牌、类目、属性、模板与同 SPU 编码的商品会复用/跳过；如已有同 SPU 编码但名称不同会明确报错，不会覆盖或删除数据。`,
    '',
    '## 说明',
    '',
    '- 六个品牌（星澜、青禾、远山、极昼、云帆、松间）、型号、价格与参数均为本数据集虚构，用于商城后台、属性筛选与搜索联调；不对应真实在售商品。',
    '- 每条商品均通过商城后台 API 校验后创建，自动写入搜索 outbox；服务端搜索 worker 运行时会同步到 Meilisearch。',
    '- 图片没有自动生成，如后续需要主图，请在后台编辑商品时上传。',
    '',
  ];
  return `${lines.join('\n')}\n`;
}

async function writeExports(
  dataset: CatalogDataset,
  outputDir: string,
): Promise<void> {
  await mkdir(outputDir, { recursive: true });
  const files: Array<[fileName: string, content: string]> = [
    [
      'products.json',
      `${JSON.stringify(buildExportDataset(dataset), null, 2)}\n`,
    ],
    ['products.csv', buildProductsCsv(dataset)],
    ['product-parameters.csv', buildParametersCsv(dataset)],
    ['product-skus.csv', buildSkusCsv(dataset)],
    ['README.md', buildReadme(dataset)],
  ];
  await Promise.all(
    files.map(async ([fileName, content]) => {
      await writeFile(resolve(outputDir, fileName), content, 'utf8');
    }),
  );
  console.log(`[device-catalog] 已输出 ${files.length} 个文件到 ${outputDir}`);
}

async function listAttributes(api: SeedApiClient): Promise<ApiAttribute[]> {
  return api.request<ApiAttribute[]>('GET', '/product/attributes/options');
}

async function ensureAttributes(
  api: SeedApiClient,
): Promise<Map<string, ApiAttribute>> {
  const initial = await listAttributes(api);
  const initialByCode = new Map(
    initial.map((attribute) => [attribute.code, attribute]),
  );
  let createdCount = 0;
  let addedValueCount = 0;

  for (const def of ATTRIBUTE_DEFS) {
    const existing = initialByCode.get(def.code);
    if (!existing) {
      await api.request('POST', '/product/attributes', {
        code: def.code,
        inputType: def.inputType,
        name: def.name,
        status: 1,
        unit: def.unit,
        valueSource: def.valueSource,
        values:
          def.valueSource === 'preset'
            ? def.values.map((valueText, index) => ({
                sort: index + 1,
                valueText,
              }))
            : [],
      });
      createdCount += 1;
      continue;
    }
    if (
      existing.inputType !== def.inputType ||
      existing.valueSource !== def.valueSource
    ) {
      throw new Error(
        `属性 ${def.code} 已存在，但类型（${existing.inputType}/${existing.valueSource}）与数据集定义（${def.inputType}/${def.valueSource}）不一致`,
      );
    }
    if (existing.name !== def.name || existing.unit !== def.unit) {
      throw new Error(
        `属性 ${def.code} 已存在，但名称或单位与数据集定义不一致：${existing.name}/${existing.unit}`,
      );
    }
    // 属性选项接口只返回启用项，status 字段可能缺省；仅当显式返回禁用态时才拦截
    if (existing.status !== undefined && existing.status !== 1) {
      throw new Error(
        `属性 ${def.code} 已存在但处于禁用状态，请先启用后再导入`,
      );
    }
    const existingValues = new Set(
      existing.values.map((value) => value.valueText),
    );
    for (const [index, valueText] of def.values.entries()) {
      if (!existingValues.has(valueText)) {
        await api.request('POST', `/product/attributes/${existing.id}/values`, {
          sort: index + 1,
          status: 1,
          valueText,
        });
        addedValueCount += 1;
      }
    }
  }

  if (createdCount > 0 || addedValueCount > 0) {
    console.log(
      `[device-catalog] 属性准备完成：新建 ${createdCount} 个属性、补充 ${addedValueCount} 个预设值`,
    );
  } else {
    console.log('[device-catalog] 属性已就绪，无需新建');
  }

  const finalAttributes = await listAttributes(api);
  const finalByCode = new Map(
    finalAttributes.map((attribute) => [attribute.code, attribute]),
  );
  for (const def of ATTRIBUTE_DEFS) {
    const attribute = finalByCode.get(def.code);
    if (!attribute) {
      throw new Error(`属性 ${def.code} 未出现在属性选项中`);
    }
    for (const valueText of def.values) {
      const value = attribute.values.find(
        (item) => item.valueText === valueText && item.status === 1,
      );
      if (!value) {
        throw new Error(`属性 ${def.name} 缺少启用状态的预设值：${valueText}`);
      }
    }
  }
  return finalByCode;
}

async function ensureBrands(
  api: SeedApiClient,
): Promise<Map<BrandKey, string>> {
  const existing = await api.request<ApiBrandOption[]>(
    'GET',
    '/product/brands/options',
  );
  const bySlug = new Map(existing.map((brand) => [brand.slug, brand]));
  const byName = new Map(existing.map((brand) => [brand.name, brand]));
  const brandIds = new Map<BrandKey, string>();
  let createdCount = 0;
  for (const brand of BRAND_DEFS) {
    const existingBySlug = bySlug.get(brand.slug);
    const existingByName = byName.get(brand.name);
    if (existingBySlug) {
      if (existingBySlug.name !== brand.name) {
        throw new Error(
          `品牌 slug ${brand.slug} 已被其他品牌占用（${existingBySlug.name}），无法导入 ${brand.name}`,
        );
      }
      brandIds.set(brand.key, existingBySlug.id);
      continue;
    }
    if (existingByName) {
      throw new Error(
        `品牌名称 ${brand.name} 已存在但 slug 不同（${existingByName.slug}），请先核对已有品牌`,
      );
    }
    const created = await api.request<{ id: string }>(
      'POST',
      '/product/brands',
      {
        description: brand.description,
        name: brand.name,
        slug: brand.slug,
        sort: brand.sort,
        status: 1,
      },
    );
    brandIds.set(brand.key, created.id);
    createdCount += 1;
  }
  console.log(
    createdCount > 0
      ? `[device-catalog] 品牌准备完成：新建 ${createdCount} 个品牌`
      : '[device-catalog] 品牌已就绪，无需新建',
  );
  return brandIds;
}

function flattenCategoryTree(
  nodes: readonly ApiCategoryNode[],
): ApiCategoryNode[] {
  const result: ApiCategoryNode[] = [];
  const visit = (list: readonly ApiCategoryNode[]): void => {
    for (const node of list) {
      result.push(node);
      if (node.children) {
        visit(node.children);
      }
    }
  };
  visit(nodes);
  return result;
}

async function ensureCategories(
  api: SeedApiClient,
): Promise<Map<CategoryKey, string>> {
  const tree = await api.request<ApiCategoryNode[]>(
    'GET',
    '/product/categories/tree',
  );
  const flattened = flattenCategoryTree(tree);
  const digitalRoot = flattened.find(
    (node) => node.name === '数码' && node.parentId === null,
  );
  if (!digitalRoot) {
    throw new Error('未找到顶级分类「数码」，请先初始化类目数据');
  }
  const categoryIds = new Map<CategoryKey, string>();
  let createdCount = 0;
  for (const category of CATEGORY_DEFS) {
    const matches = flattened.filter(
      (node) => node.name === category.name && node.parentId === digitalRoot.id,
    );
    if (matches.length > 1) {
      throw new Error(
        `分类「${category.name}」在「数码」下存在多个同名节点，无法确定导入目标`,
      );
    }
    const existing = matches[0];
    if (existing) {
      if (!existing.isLeaf) {
        throw new Error(`分类「${category.name}」不是叶子分类，不能挂载商品`);
      }
      if (existing.status !== 1) {
        throw new Error(`分类「${category.name}」已禁用，请先启用后再导入`);
      }
      categoryIds.set(category.key, existing.id);
      continue;
    }
    if (category.key === 'phone') {
      throw new Error('未找到现有叶子分类「手机」（父级应为「数码」）');
    }
    const slugConflict = flattened.find((node) => node.slug === category.slug);
    if (slugConflict) {
      throw new Error(
        `分类 slug「${category.slug}」已被「${slugConflict.name}」占用，无法创建「${category.name}」`,
      );
    }
    const created = await api.request<{ id: string }>(
      'POST',
      '/product/categories',
      {
        name: category.name,
        parentId: digitalRoot.id,
        slug: category.slug,
        sort: category.sort,
        status: 1,
      },
    );
    categoryIds.set(category.key, created.id);
    createdCount += 1;
  }
  console.log(
    createdCount > 0
      ? `[device-catalog] 分类准备完成：新建 ${createdCount} 个叶子类目`
      : '[device-catalog] 分类已就绪，无需新建',
  );
  return categoryIds;
}

function canonicalBindings(
  bindings: readonly ApiTemplateBinding[],
): ApiTemplateBinding[] {
  return bindings
    .map((binding) => ({
      attributeId: binding.attributeId,
      isFilterable: binding.isFilterable,
      isRequired: binding.isRequired,
      isSearchable: binding.isSearchable,
      isVariantSpec: binding.isVariantSpec,
      sort: binding.sort,
    }))
    .toSorted(
      (left, right) =>
        left.sort - right.sort ||
        left.attributeId.localeCompare(right.attributeId),
    );
}

function bindingsEqual(
  left: readonly ApiTemplateBinding[],
  right: readonly ApiTemplateBinding[],
): boolean {
  return (
    JSON.stringify(canonicalBindings(left)) ===
    JSON.stringify(canonicalBindings(right))
  );
}

async function ensureTemplates(
  api: SeedApiClient,
  categoryIds: ReadonlyMap<CategoryKey, string>,
  attributes: ReadonlyMap<string, ApiAttribute>,
): Promise<void> {
  let updatedCount = 0;
  for (const category of CATEGORY_DEFS) {
    const categoryId = categoryIds.get(category.key);
    if (!categoryId) {
      throw new Error(`分类 ${category.name} 尚未准备`);
    }
    const expected: ApiTemplateBinding[] = category.template.map((binding) => {
      const attribute = attributes.get(binding.code);
      if (!attribute) {
        throw new Error(`模板属性 ${binding.code} 尚未准备`);
      }
      return {
        attributeId: attribute.id,
        isFilterable: binding.isFilterable,
        isRequired: binding.isRequired,
        isSearchable: binding.isSearchable,
        isVariantSpec: binding.isVariantSpec,
        sort: binding.sort,
      };
    });
    const current = await api.request<ApiTemplateResponse>(
      'GET',
      `/product/categories/${categoryId}/template`,
    );
    if (bindingsEqual(current.own, expected)) {
      continue;
    }
    await api.request('PUT', `/product/categories/${categoryId}/template`, {
      bindings: canonicalBindings(expected).map((binding) => ({
        attributeId: binding.attributeId,
        isFilterable: binding.isFilterable,
        isRequired: binding.isRequired,
        isSearchable: binding.isSearchable,
        isVariantSpec: binding.isVariantSpec,
        sort: binding.sort,
      })),
    });
    updatedCount += 1;
    console.log(
      `[device-catalog] 已更新「${category.name}」类目模板（${expected.length} 个属性）`,
    );
  }
  if (updatedCount === 0) {
    console.log('[device-catalog] 类目模板已就绪，无需更新');
  }
}

async function fetchExistingProducts(
  api: SeedApiClient,
): Promise<Map<string, ApiProductListItem>> {
  const products = new Map<string, ApiProductListItem>();
  const pageSize = 100;
  for (let page = 1; page <= 1000; page += 1) {
    const data = await api.request<ApiPaged<ApiProductListItem>>(
      'GET',
      `/product/products?page=${page}&pageSize=${pageSize}`,
    );
    for (const item of data.items) {
      products.set(item.spuCode, item);
    }
    if (data.items.length === 0 || page * pageSize >= data.total) {
      break;
    }
  }
  return products;
}

function buildProductPayload(
  product: CatalogProduct,
  context: SeedContext,
): ApiProductPayload {
  const brandId = context.brandIds.get(product.brandKey);
  if (!brandId) {
    throw new Error(`商品 ${product.spuCode} 缺少品牌映射`);
  }
  const categoryId = context.categoryIds.get(product.categoryKey);
  if (!categoryId) {
    throw new Error(`商品 ${product.spuCode} 缺少分类映射`);
  }
  const attributesPayload: ApiAttributePayload[] = [];
  for (const attribute of product.attributes) {
    const meta = context.attributes.get(attribute.code);
    if (!meta) {
      throw new Error(
        `商品 ${product.spuCode} 的属性 ${attribute.code} 缺少接口映射`,
      );
    }
    for (const value of attribute.values) {
      if (attribute.valueSource === 'preset') {
        const preset = meta.values.find(
          (item) => item.valueText === value.valueText && item.status === 1,
        );
        if (!preset) {
          throw new Error(
            `商品 ${product.spuCode} 的属性 ${attribute.name} 找不到预设值：${value.valueText}`,
          );
        }
        attributesPayload.push({
          attributeId: meta.id,
          sort: attribute.sort,
          valueId: preset.id,
        });
      } else if (attribute.inputType === 'number') {
        if (value.numericValue === null) {
          throw new Error(
            `商品 ${product.spuCode} 的数值属性 ${attribute.name} 缺少数值`,
          );
        }
        attributesPayload.push({
          attributeId: meta.id,
          numericValue: value.numericValue,
          sort: attribute.sort,
          valueText: value.valueText,
        });
      } else {
        attributesPayload.push({
          attributeId: meta.id,
          sort: attribute.sort,
          valueText: value.valueText,
        });
      }
    }
  }
  const skuPayloads: ApiSkuPayload[] = product.skus.map((sku) => {
    const specs: Record<string, string> = {};
    for (const [code, valueText] of Object.entries(sku.specs)) {
      const meta = context.attributes.get(code);
      const preset = meta?.values.find(
        (item) => item.valueText === valueText && item.status === 1,
      );
      if (!meta || !preset) {
        throw new Error(
          `商品 ${product.spuCode} 的 SKU ${sku.skuCode} 规格值无法映射：${code}=${valueText}`,
        );
      }
      specs[code] = preset.id;
    }
    return {
      costPrice: sku.costPrice.toFixed(2),
      marketPrice: sku.marketPrice.toFixed(2),
      name: sku.name,
      price: sku.price.toFixed(2),
      skuCode: sku.skuCode,
      sort: sku.sort,
      specs,
      stock: sku.stock,
    };
  });
  return {
    attributes: attributesPayload,
    brandId,
    categoryId,
    description: product.description,
    detailHtml: product.detailHtml,
    name: product.name,
    skus: skuPayloads,
    slug: product.slug,
    sort: product.sort,
    spuCode: product.spuCode,
    status: product.status,
    subtitle: product.subtitle,
  };
}

async function importCatalog(
  api: SeedApiClient,
  context: SeedContext,
  dataset: CatalogDataset,
): Promise<{ created: number; skipped: number }> {
  const existing = await fetchExistingProducts(api);
  let created = 0;
  let skipped = 0;
  for (const product of dataset.products) {
    const existingProduct = existing.get(product.spuCode);
    if (existingProduct) {
      if (existingProduct.name !== product.name) {
        throw new Error(
          `SPU 编码冲突：${product.spuCode} 已存在商品「${existingProduct.name}」，与数据集商品「${product.name}」不一致`,
        );
      }
      skipped += 1;
      continue;
    }
    const createdProduct = await api.request<{ id: string; spuCode: string }>(
      'POST',
      '/product/products',
      buildProductPayload(product, context),
    );
    if (createdProduct.spuCode !== product.spuCode) {
      throw new Error(
        `创建商品 ${product.spuCode} 返回了意外的 SPU 编码：${createdProduct.spuCode}`,
      );
    }
    created += 1;
    console.log(
      `[device-catalog] 已创建 ${product.spuCode} ${product.name}（${product.skuCount} 个 SKU）`,
    );
  }
  console.log(
    `[device-catalog] 商品导入完成：新建 ${created} 条，跳过已存在 ${skipped} 条；数据集共 ${dataset.products.length} 条`,
  );
  return { created, skipped };
}

async function main(): Promise<void> {
  const mode = parseMode(process.argv.slice(2));
  const dataset = generateCatalog();
  assertCatalogValid(dataset);
  const { summary } = dataset;
  const categoryText = summary.categories
    .map((category) => `${category.name} ${category.products}`)
    .join(' / ');
  console.log(
    `[device-catalog] 数据校验通过：${summary.totalProducts} 条商品（${categoryText}），${formatInt(summary.totalSkus)} 个 SKU，${formatInt(summary.totalStock)} 件库存`,
  );
  if (mode === 'validate') {
    return;
  }

  const scriptDir = dirname(fileURLToPath(import.meta.url));
  const workspaceRoot = resolve(scriptDir, '../../../..');
  const outputDir = resolve(workspaceRoot, 'datasets/device-catalog');
  await writeExports(dataset, outputDir);
  if (mode === 'export') {
    return;
  }

  const username = process.env.SEED_ADMIN_USERNAME;
  const password = process.env.SEED_ADMIN_PASSWORD;
  if (!username || !password) {
    throw new Error(
      '导入模式需要环境变量 SEED_ADMIN_USERNAME 与 SEED_ADMIN_PASSWORD；请通过 server 目录的 .env 提供，或先执行 --export-only 仅导出文件',
    );
  }
  const apiBase =
    process.env.DEVICE_SEED_API_BASE ??
    `http://127.0.0.1:${process.env.PORT ?? '8080'}/api`;
  console.log(`[device-catalog] 开始通过后台 API 导入：${apiBase}`);
  const api = new SeedApiClient(apiBase);
  await api.login(username, password);
  console.log('[device-catalog] 管理员登录成功');
  const attributes = await ensureAttributes(api);
  const brandIds = await ensureBrands(api);
  const categoryIds = await ensureCategories(api);
  await ensureTemplates(api, categoryIds, attributes);
  await importCatalog(api, { attributes, brandIds, categoryIds }, dataset);
  console.log(
    '[device-catalog] 全部完成。搜索索引由服务端 outbox worker 异步同步。',
  );
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : String(error);
  console.error(`[device-catalog] 执行失败：${message}`);
  process.exitCode = 1;
});
