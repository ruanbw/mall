import { slugify } from '../../lib/product/slug.js';

export type CategoryKey = 'laptop' | 'phone' | 'tablet';
export type InputType = 'bool' | 'enum' | 'multi_enum' | 'number' | 'text';
export type ValueSource = 'free' | 'preset';
export type BrandKey =
  | 'jizhou'
  | 'qinghe'
  | 'songjian'
  | 'xinglan'
  | 'yuanshan'
  | 'yunfan';

type PhoneTier =
  | 'entry'
  | 'flagship'
  | 'fold'
  | 'gaming'
  | 'mid'
  | 'rugged'
  | 'ultra';
type TabletTier = 'entry' | 'flagship' | 'gaming' | 'mid' | 'rugged';
type LaptopTier = 'entry' | 'flagship' | 'gaming' | 'mid' | 'rugged';

export interface AttributeDef {
  code: string;
  name: string;
  inputType: InputType;
  valueSource: ValueSource;
  unit: string;
  values: readonly string[];
}

export interface TemplateBindingDef {
  code: string;
  isRequired: boolean;
  isFilterable: boolean;
  isSearchable: boolean;
  isVariantSpec: boolean;
  sort: number;
}

export interface CategoryDef {
  key: CategoryKey;
  name: string;
  slug: string;
  spuPrefix: string;
  sort: number;
  template: readonly TemplateBindingDef[];
}

export interface BrandDef {
  key: BrandKey;
  name: string;
  slug: string;
  description: string;
  sort: number;
  phoneOs: string;
  integratedGpu: string;
  phoneColors: readonly string[];
  laptopColors: readonly string[];
}

export interface CatalogAttributeValue {
  code: string;
  name: string;
  inputType: InputType;
  valueSource: ValueSource;
  unit: string;
  values: Array<{ numericValue: null | number; valueText: string }>;
  sort: number;
}

export interface ProductVariantDimension {
  code: string;
  name: string;
  values: string[];
}

export interface CatalogSku {
  skuCode: string;
  name: string;
  price: number;
  marketPrice: number;
  costPrice: number;
  stock: number;
  specs: Record<string, string>;
  sort: number;
}

export interface CatalogProduct {
  spuCode: string;
  slug: string;
  name: string;
  subtitle: string;
  brandKey: BrandKey;
  brandName: string;
  categoryKey: CategoryKey;
  categoryName: string;
  status: 1;
  sort: number;
  description: string;
  detailHtml: string;
  attributes: CatalogAttributeValue[];
  variants: ProductVariantDimension[];
  skus: CatalogSku[];
  minPrice: number;
  maxPrice: number;
  marketPriceMin: number;
  marketPriceMax: number;
  totalStock: number;
  skuCount: number;
}

export interface CategorySummary {
  key: CategoryKey;
  name: string;
  products: number;
  skus: number;
  totalStock: number;
  minPrice: number;
  maxPrice: number;
}

export interface BrandSummary {
  key: BrandKey;
  name: string;
  products: number;
  skus: number;
  minPrice: number;
  maxPrice: number;
}

export interface CatalogSummary {
  totalProducts: number;
  totalSkus: number;
  totalStock: number;
  minPrice: number;
  maxPrice: number;
  categories: CategorySummary[];
  brands: BrandSummary[];
}

export interface CatalogDataset {
  summary: CatalogSummary;
  products: CatalogProduct[];
}

export const DATASET_NAME = 'mall-device-catalog';
export const DATASET_VERSION = '1.0.0';
export const DATASET_NOTE =
  '品牌、型号、价格与参数均为虚构的商城功能演示数据，不代表真实在售商品。';

const COLORS = [
  '月岩白',
  '曜石黑',
  '星河蓝',
  '晨雾紫',
  '松林绿',
  '砂砾金',
  '云雾灰',
  '珊瑚橙',
  '冰川银',
  '樱花粉',
  '钛空灰',
] as const;
const RAM_VALUES = ['8GB', '12GB', '16GB', '24GB', '32GB', '64GB'] as const;
const STORAGE_VALUES = ['128GB', '256GB', '512GB', '1TB', '2TB'] as const;
const SCREEN_TYPES = [
  'LCD 直屏',
  'OLED 直屏',
  'AMOLED 直屏',
  'AMOLED 曲面屏',
  'LTPO OLED 直屏',
  'LTPO OLED 折叠屏',
  'IPS 雾面屏',
  'OLED 显示屏',
  'mini-LED 显示屏',
] as const;
const BODY_MATERIALS = [
  '钛金属中框',
  '航空铝合金中框',
  '铝合金中框',
  '镁铝合金机身',
  '碳纤维机身',
  'AG玻璃后盖',
  '素皮后盖',
  '复合材质',
] as const;
const MEMORY_TYPES = ['LPDDR5X', 'LPDDR5', 'DDR5'] as const;
const STORAGE_TYPES = [
  'UFS 4.1',
  'UFS 4.0',
  'UFS 3.1',
  'PCIe 5.0 SSD',
  'PCIe 4.0 SSD',
  'NVMe SSD',
] as const;
const NETWORK_TYPES = ['5G全网通', '4G全网通'] as const;
const SIM_SUPPORTS = [
  '双Nano-SIM',
  '双Nano-SIM+eSIM',
  'Nano-SIM+eSIM',
] as const;
const PROTECTION_GRADES = ['IP69K', 'IP69', 'IP68', 'IP64'] as const;
const UNLOCK_METHODS = [
  '屏下指纹+人脸识别',
  '屏下指纹',
  '3D人脸识别',
  '侧边指纹+人脸识别',
  '侧边指纹',
  '人脸识别',
] as const;
const OPERATING_SYSTEMS = [
  '星澜 OS 3.0',
  '星澜 OS 桌面版 3.0',
  '青禾 OS 2.0',
  '远山 OS 4.0',
  '极昼 OS 1.0',
  '云帆 OS 2.0',
  '松间 OS 1.0',
  'Windows 11 家庭版',
  'Windows 11 专业版',
] as const;
const VRAM_VALUES = ['核显共享显存', '8GB', '12GB', '16GB'] as const;
const COOLING_SYSTEMS = [
  '三风扇五热管',
  '双风扇三热管',
  '双风扇双热管',
  '真空腔均热板',
  '单风扇双热管',
  '被动散热',
] as const;
const PORTS = [
  'USB-C',
  'Thunderbolt 4',
  'USB-A',
  'HDMI 2.1',
  '3.5mm 音频接口',
  'SD 读卡器',
  'RJ45 网口',
] as const;

export const ATTRIBUTE_DEFS: readonly AttributeDef[] = [
  {
    code: 'device_color',
    name: '机身颜色',
    inputType: 'enum',
    valueSource: 'preset',
    unit: '',
    values: COLORS,
  },
  {
    code: 'ram_capacity',
    name: '运行内存',
    inputType: 'enum',
    valueSource: 'preset',
    unit: '',
    values: RAM_VALUES,
  },
  {
    code: 'storage_capacity',
    name: '存储容量',
    inputType: 'enum',
    valueSource: 'preset',
    unit: '',
    values: STORAGE_VALUES,
  },
  {
    code: 'network_version',
    name: '网络版本',
    inputType: 'enum',
    valueSource: 'preset',
    unit: '',
    values: ['Wi-Fi版', '5G版'],
  },
  {
    code: 'screen_size',
    name: '屏幕尺寸',
    inputType: 'number',
    valueSource: 'free',
    unit: '英寸',
    values: [],
  },
  {
    code: 'screen_type',
    name: '屏幕类型',
    inputType: 'enum',
    valueSource: 'preset',
    unit: '',
    values: SCREEN_TYPES,
  },
  {
    code: 'screen_resolution',
    name: '屏幕分辨率',
    inputType: 'text',
    valueSource: 'free',
    unit: '',
    values: [],
  },
  {
    code: 'refresh_rate',
    name: '屏幕刷新率',
    inputType: 'number',
    valueSource: 'free',
    unit: 'Hz',
    values: [],
  },
  {
    code: 'processor',
    name: '处理器型号',
    inputType: 'text',
    valueSource: 'free',
    unit: '',
    values: [],
  },
  {
    code: 'battery_capacity',
    name: '电池容量',
    inputType: 'number',
    valueSource: 'free',
    unit: 'mAh',
    values: [],
  },
  {
    code: 'charging_power',
    name: '充电功率',
    inputType: 'number',
    valueSource: 'free',
    unit: 'W',
    values: [],
  },
  {
    code: 'rear_main_camera',
    name: '后置主摄像素',
    inputType: 'number',
    valueSource: 'free',
    unit: '万像素',
    values: [],
  },
  {
    code: 'front_camera',
    name: '前置摄像素',
    inputType: 'number',
    valueSource: 'free',
    unit: '万像素',
    values: [],
  },
  {
    code: 'body_weight',
    name: '机身重量',
    inputType: 'number',
    valueSource: 'free',
    unit: 'g',
    values: [],
  },
  {
    code: 'body_material',
    name: '机身材质',
    inputType: 'enum',
    valueSource: 'preset',
    unit: '',
    values: BODY_MATERIALS,
  },
  {
    code: 'memory_type',
    name: '内存类型',
    inputType: 'enum',
    valueSource: 'preset',
    unit: '',
    values: MEMORY_TYPES,
  },
  {
    code: 'storage_type',
    name: '存储类型',
    inputType: 'enum',
    valueSource: 'preset',
    unit: '',
    values: STORAGE_TYPES,
  },
  {
    code: 'network_type',
    name: '网络制式',
    inputType: 'enum',
    valueSource: 'preset',
    unit: '',
    values: NETWORK_TYPES,
  },
  {
    code: 'sim_support',
    name: 'SIM卡类型',
    inputType: 'enum',
    valueSource: 'preset',
    unit: '',
    values: SIM_SUPPORTS,
  },
  {
    code: 'protection_grade',
    name: '防护等级',
    inputType: 'enum',
    valueSource: 'preset',
    unit: '',
    values: PROTECTION_GRADES,
  },
  {
    code: 'unlock_method',
    name: '解锁方式',
    inputType: 'enum',
    valueSource: 'preset',
    unit: '',
    values: UNLOCK_METHODS,
  },
  {
    code: 'operating_system',
    name: '操作系统',
    inputType: 'enum',
    valueSource: 'preset',
    unit: '',
    values: OPERATING_SYSTEMS,
  },
  {
    code: 'nfc',
    name: 'NFC',
    inputType: 'bool',
    valueSource: 'free',
    unit: '',
    values: [],
  },
  {
    code: 'wireless_charging',
    name: '无线充电',
    inputType: 'bool',
    valueSource: 'free',
    unit: '',
    values: [],
  },
  {
    code: 'satellite_call',
    name: '卫星通信',
    inputType: 'bool',
    valueSource: 'free',
    unit: '',
    values: [],
  },
  {
    code: 'speaker_count',
    name: '扬声器数量',
    inputType: 'number',
    valueSource: 'free',
    unit: '个',
    values: [],
  },
  {
    code: 'stylus_support',
    name: '支持手写笔',
    inputType: 'bool',
    valueSource: 'free',
    unit: '',
    values: [],
  },
  {
    code: 'keyboard_support',
    name: '支持外接键盘',
    inputType: 'bool',
    valueSource: 'free',
    unit: '',
    values: [],
  },
  {
    code: 'gpu_model',
    name: '显卡型号',
    inputType: 'text',
    valueSource: 'free',
    unit: '',
    values: [],
  },
  {
    code: 'vram',
    name: '显存容量',
    inputType: 'enum',
    valueSource: 'preset',
    unit: '',
    values: VRAM_VALUES,
  },
  {
    code: 'battery_capacity_wh',
    name: '电池容量',
    inputType: 'number',
    valueSource: 'free',
    unit: 'Wh',
    values: [],
  },
  {
    code: 'body_weight_kg',
    name: '机身重量',
    inputType: 'number',
    valueSource: 'free',
    unit: 'kg',
    values: [],
  },
  {
    code: 'cooling_system',
    name: '散热系统',
    inputType: 'enum',
    valueSource: 'preset',
    unit: '',
    values: COOLING_SYSTEMS,
  },
  {
    code: 'ports',
    name: '接口配置',
    inputType: 'multi_enum',
    valueSource: 'preset',
    unit: '',
    values: PORTS,
  },
  {
    code: 'fingerprint_unlock',
    name: '指纹识别',
    inputType: 'bool',
    valueSource: 'free',
    unit: '',
    values: [],
  },
  {
    code: 'backlit_keyboard',
    name: '背光键盘',
    inputType: 'bool',
    valueSource: 'free',
    unit: '',
    values: [],
  },
  {
    code: 'touchscreen_support',
    name: '触控屏',
    inputType: 'bool',
    valueSource: 'free',
    unit: '',
    values: [],
  },
];

const PHONE_TEMPLATE_CODES = [
  'device_color',
  'ram_capacity',
  'storage_capacity',
  'screen_size',
  'screen_type',
  'screen_resolution',
  'refresh_rate',
  'processor',
  'battery_capacity',
  'charging_power',
  'rear_main_camera',
  'front_camera',
  'body_weight',
  'body_material',
  'memory_type',
  'storage_type',
  'network_type',
  'sim_support',
  'protection_grade',
  'unlock_method',
  'operating_system',
  'nfc',
  'wireless_charging',
  'satellite_call',
] as const;

const TABLET_TEMPLATE_CODES = [
  'device_color',
  'ram_capacity',
  'storage_capacity',
  'network_version',
  'screen_size',
  'screen_type',
  'screen_resolution',
  'refresh_rate',
  'processor',
  'battery_capacity',
  'charging_power',
  'rear_main_camera',
  'front_camera',
  'speaker_count',
  'body_weight',
  'body_material',
  'memory_type',
  'storage_type',
  'unlock_method',
  'operating_system',
  'stylus_support',
  'keyboard_support',
  'nfc',
] as const;

const LAPTOP_TEMPLATE_CODES = [
  'device_color',
  'ram_capacity',
  'storage_capacity',
  'screen_size',
  'screen_type',
  'screen_resolution',
  'refresh_rate',
  'processor',
  'gpu_model',
  'vram',
  'memory_type',
  'storage_type',
  'battery_capacity_wh',
  'charging_power',
  'body_weight_kg',
  'body_material',
  'cooling_system',
  'speaker_count',
  'ports',
  'fingerprint_unlock',
  'backlit_keyboard',
  'touchscreen_support',
  'operating_system',
] as const;

function buildTemplate(
  codes: readonly string[],
  variantCodes: readonly string[],
): TemplateBindingDef[] {
  const variants = new Set(variantCodes);
  return codes.map((code, index) => ({
    code,
    isRequired: true,
    isFilterable: true,
    isSearchable: true,
    isVariantSpec: variants.has(code),
    sort: index + 1,
  }));
}

export const CATEGORY_DEFS: readonly CategoryDef[] = [
  {
    key: 'phone',
    name: '手机',
    slug: 'phones',
    spuPrefix: 'DEV-PH',
    sort: 1,
    template: buildTemplate(PHONE_TEMPLATE_CODES, [
      'device_color',
      'ram_capacity',
      'storage_capacity',
    ]),
  },
  {
    key: 'tablet',
    name: '平板电脑',
    slug: 'tablets',
    spuPrefix: 'DEV-TB',
    sort: 2,
    template: buildTemplate(TABLET_TEMPLATE_CODES, [
      'device_color',
      'ram_capacity',
      'storage_capacity',
      'network_version',
    ]),
  },
  {
    key: 'laptop',
    name: '笔记本电脑',
    slug: 'laptops',
    spuPrefix: 'DEV-LT',
    sort: 3,
    template: buildTemplate(LAPTOP_TEMPLATE_CODES, [
      'device_color',
      'ram_capacity',
      'storage_capacity',
    ]),
  },
];

const PHONE_COLORS = [
  '月岩白',
  '曜石黑',
  '星河蓝',
  '晨雾紫',
  '松林绿',
  '砂砾金',
  '珊瑚橙',
  '钛空灰',
];

export const BRAND_DEFS: readonly BrandDef[] = [
  {
    key: 'xinglan',
    name: '星澜',
    slug: 'xinglan',
    description:
      '聚焦高端旗舰与多设备协同的科技品牌，产品覆盖折叠屏手机、旗舰平板与轻薄性能本。',
    sort: 10,
    phoneOs: '星澜 OS 3.0',
    integratedGpu: '星核 Graphics G14',
    phoneColors: PHONE_COLORS,
    laptopColors: ['月岩白', '曜石黑', '冰川银', '钛空灰'],
  },
  {
    key: 'qinghe',
    name: '青禾',
    slug: 'qinghe',
    description:
      '面向年轻用户的活力数码品牌，以鲜明配色和均衡体验覆盖手机、平板与日常办公本。',
    sort: 20,
    phoneOs: '青禾 OS 2.0',
    integratedGpu: '凌风 Graphics 720',
    phoneColors: ['月岩白', '星河蓝', '晨雾紫', '松林绿', '樱花粉', '珊瑚橙'],
    laptopColors: ['月岩白', '星河蓝', '晨雾紫', '冰川银'],
  },
  {
    key: 'yuanshan',
    name: '远山',
    slug: 'yuanshan',
    description:
      '专注商务出行与户外可靠性的数码品牌，提供长续航手机、加固平板和专业商务本。',
    sort: 30,
    phoneOs: '远山 OS 4.0',
    integratedGpu: '磐石 Graphics P5',
    phoneColors: ['曜石黑', '月岩白', '砂砾金', '松林绿', '云雾灰'],
    laptopColors: ['曜石黑', '云雾灰', '月岩白', '砂砾金'],
  },
  {
    key: 'jizhou',
    name: '极昼',
    slug: 'jizhou',
    description:
      '以影像与游戏性能见长的性能品牌，主打高刷屏、旗舰芯片与电竞级散热。',
    sort: 40,
    phoneOs: '极昼 OS 1.0',
    integratedGpu: '燃影 Graphics R7',
    phoneColors: ['曜石黑', '月岩白', '星河蓝', '珊瑚橙', '钛空灰'],
    laptopColors: ['曜石黑', '月岩白', '钛空灰', '星河蓝'],
  },
  {
    key: 'yunfan',
    name: '云帆',
    slug: 'yunfan',
    description:
      '专注影音娱乐与移动创作的品牌，以大屏平板、轻薄本和护眼显示体验为特色。',
    sort: 50,
    phoneOs: '云帆 OS 2.0',
    integratedGpu: '流云 Graphics S5',
    phoneColors: ['月岩白', '星河蓝', '晨雾紫', '云雾灰', '冰川银', '珊瑚橙'],
    laptopColors: ['月岩白', '冰川银', '星河蓝', '云雾灰'],
  },
  {
    key: 'songjian',
    name: '松间',
    slug: 'songjian',
    description:
      '倡导简约实用的国民数码品牌，提供高性价比手机、阅读平板与入门办公本。',
    sort: 60,
    phoneOs: '松间 OS 1.0',
    integratedGpu: '清风 Graphics A5',
    phoneColors: ['月岩白', '曜石黑', '星河蓝', '松林绿', '樱花粉', '冰川银'],
    laptopColors: ['月岩白', '曜石黑', '松林绿', '冰川银'],
  },
];

type PhoneModelSeed = readonly [
  name: string,
  tier: PhoneTier,
  basePrice: number,
];
type TabletModelSeed = readonly [
  name: string,
  tier: TabletTier,
  basePrice: number,
  screenSize: number,
];
type LaptopModelSeed = readonly [
  name: string,
  tier: LaptopTier,
  basePrice: number,
  screenSize: number,
];

export const PHONE_MODEL_SEEDS: Record<BrandKey, readonly PhoneModelSeed[]> = {
  xinglan: [
    ['星澜 Aurora X1', 'flagship', 4299],
    ['星澜 Aurora X1 Pro', 'flagship', 5299],
    ['星澜 Aurora X1 Ultra', 'ultra', 6999],
    ['星澜 Fold S2', 'fold', 8999],
    ['星澜 Fold S2 Pro', 'fold', 10_999],
    ['星澜 Aurora Mini', 'flagship', 3999],
    ['星澜 Aurora X1 Lite', 'mid', 2799],
  ],
  qinghe: [
    ['青禾 青柚 C1', 'entry', 1299],
    ['青禾 青柚 C2', 'entry', 1499],
    ['青禾 青柚 S3', 'mid', 1999],
    ['青禾 青柚 S3 Pro', 'mid', 2399],
    ['青禾 光屿 A1', 'mid', 2699],
    ['青禾 光屿 A2', 'mid', 3199],
    ['青禾 光屿 X1', 'flagship', 3999],
    ['青禾 光屿 X1 Pro', 'flagship', 4599],
  ],
  yuanshan: [
    ['远山 行舟 P1', 'entry', 1899],
    ['远山 行舟 P2', 'mid', 2499],
    ['远山 行舟 Pro', 'flagship', 4299],
    ['远山 磐石 R1', 'rugged', 3499],
    ['远山 磐石 R2 Pro', 'rugged', 5299],
    ['远山 岚峰 M1', 'flagship', 4899],
    ['远山 岚峰 M1 Pro', 'flagship', 5899],
  ],
  jizhou: [
    ['极昼 星火 V1', 'mid', 2599],
    ['极昼 星火 V2', 'mid', 3199],
    ['极昼 星火 V3 Pro', 'flagship', 4999],
    ['极昼 燃影 G1', 'gaming', 4599],
    ['极昼 燃影 G2', 'gaming', 5599],
    ['极昼 燃影 G2 Pro', 'gaming', 6999],
    ['极昼 光影 L1', 'ultra', 6499],
  ],
  yunfan: [
    ['云帆 轻舟 K1', 'entry', 1599],
    ['云帆 轻舟 K2', 'mid', 2199],
    ['云帆 远航 N1', 'flagship', 3999],
    ['云帆 远航 N2 Pro', 'flagship', 4999],
    ['云帆 星帆 F1', 'fold', 7999],
  ],
  songjian: [
    ['松间 清晓 C1', 'entry', 1099],
    ['松间 清晓 C2', 'entry', 1299],
    ['松间 听雨 T1', 'mid', 1999],
    ['松间 听雨 T2', 'mid', 2599],
    ['松间 青松 S1', 'mid', 2999],
    ['松间 青松 S1 Pro', 'flagship', 3799],
  ],
};

export const TABLET_MODEL_SEEDS: Record<BrandKey, readonly TabletModelSeed[]> =
  {
    xinglan: [
      ['星澜 Pad Air 11', 'mid', 2699, 11],
      ['星澜 Pad Air 12', 'mid', 3199, 12],
      ['星澜 Pad Pro 12.7', 'flagship', 4999, 12.7],
      ['星澜 Pad Pro 13', 'flagship', 5799, 13],
      ['星澜 Pad Mini 8.8', 'mid', 2999, 8.8],
    ],
    qinghe: [
      ['青禾 青柚 Pad 10.1', 'entry', 1299, 10.1],
      ['青禾 青柚 Pad 11', 'entry', 1699, 11],
      ['青禾 光屿 Pad 11.5', 'mid', 2299, 11.5],
      ['青禾 光屿 Pad 12.4 Pro', 'flagship', 3299, 12.4],
      ['青禾 小青柠 Pad 8.8', 'entry', 1099, 8.8],
    ],
    yuanshan: [
      ['远山 行舟 Pad 11', 'mid', 2499, 11],
      ['远山 行舟 Pad 12', 'mid', 3199, 12],
      ['远山 磐石 Pad R1', 'rugged', 3999, 11],
      ['远山 磐石 Pad R2', 'rugged', 4999, 12],
    ],
    jizhou: [
      ['极昼 燃影 Pad G1', 'gaming', 3499, 11],
      ['极昼 燃影 Pad G2', 'gaming', 4299, 12],
      ['极昼 光影 Pad L1', 'flagship', 3999, 12.4],
      ['极昼 星幕 Pad 11', 'mid', 2599, 11],
    ],
    yunfan: [
      ['云帆 流云 Pad 10.4', 'entry', 1399, 10.4],
      ['云帆 流云 Pad 12', 'mid', 2299, 12],
      ['云帆 流云 Pad 12 Pro', 'flagship', 3499, 12],
      ['云帆 画屏 Pad 14', 'flagship', 4499, 14],
      ['云帆 星帆 Pad 8.8', 'mid', 1999, 8.8],
      ['云帆 轻舟 Pad 11', 'entry', 1699, 11],
    ],
    songjian: [
      ['松间 清晓 Pad 10.1', 'entry', 999, 10.1],
      ['松间 清晓 Pad 11', 'entry', 1299, 11],
      ['松间 书香 Pad 10.3', 'entry', 1299, 10.3],
      ['松间 书香 Pad 11.5', 'mid', 1799, 11.5],
      ['松间 青松 Pad 12', 'mid', 2399, 12],
      ['松间 青松 Pad 12 Pro', 'flagship', 2999, 12],
    ],
  };

export const LAPTOP_MODEL_SEEDS: Record<BrandKey, readonly LaptopModelSeed[]> =
  {
    xinglan: [
      ['星澜 Book Air 13.6', 'mid', 4999, 13.6],
      ['星澜 Book Air 14', 'mid', 5299, 14],
      ['星澜 Book Pro 14', 'flagship', 7499, 14],
      ['星澜 Book Pro 16', 'flagship', 8999, 16],
      ['星澜 星舰 Book 16', 'gaming', 10_999, 16],
    ],
    qinghe: [
      ['青禾 青柚 Book 14', 'entry', 3299, 14],
      ['青禾 青柚 Book 15.6', 'entry', 3699, 15.6],
      ['青禾 光屿 Book 14', 'mid', 4499, 14],
      ['青禾 光屿 Book 16', 'mid', 5499, 16],
      ['青禾 光屿 Book Pro 14', 'flagship', 6499, 14],
    ],
    yuanshan: [
      ['远山 行舟 Book 14', 'mid', 4999, 14],
      ['远山 行舟 Book 15.6', 'mid', 5499, 15.6],
      ['远山 岚峰 Book 14', 'flagship', 6999, 14],
      ['远山 岚峰 Book 16', 'flagship', 8499, 16],
      ['远山 磐石 Book R1', 'rugged', 8999, 14],
      ['远山 磐石 Book R2', 'rugged', 10_999, 16],
    ],
    jizhou: [
      ['极昼 星火 Book 14', 'mid', 4299, 14],
      ['极昼 星火 Book 15.6', 'mid', 4899, 15.6],
      ['极昼 燃影 Book 16', 'gaming', 7499, 16],
      ['极昼 燃影 Book 17.3', 'gaming', 9499, 17.3],
      ['极昼 燃影 Book 16 Pro', 'gaming', 11_999, 16],
    ],
    yunfan: [
      ['云帆 轻舟 Book 14', 'entry', 2999, 14],
      ['云帆 流云 Book 14', 'mid', 3999, 14],
      ['云帆 流云 Book 15.6', 'mid', 4599, 15.6],
      ['云帆 画屏 Book 16', 'flagship', 6999, 16],
      ['云帆 星帆 Book 13.3', 'mid', 4299, 13.3],
    ],
    songjian: [
      ['松间 清晓 Book 14', 'entry', 2699, 14],
      ['松间 书香 Book 15.6', 'entry', 3099, 15.6],
      ['松间 青松 Book 14', 'mid', 3599, 14],
      ['松间 青松 Book 16', 'mid', 4299, 16],
    ],
  };

const RAM_UPGRADE: Record<string, number> = {
  '8GB': 0,
  '12GB': 300,
  '16GB': 700,
  '24GB': 1700,
  '32GB': 3000,
  '64GB': 6000,
};
const STORAGE_UPGRADE: Record<string, number> = {
  '128GB': 0,
  '1TB': 1900,
  '256GB': 300,
  '2TB': 4200,
  '512GB': 900,
};
const NETWORK_UPGRADE: Record<string, number> = {
  '5G版': 500,
  'Wi-Fi版': 0,
};

const PACKING_LINES: Record<CategoryKey, string> = {
  laptop: '笔记本主机 × 1、电源适配器 × 1、USB-C 数据线 × 1、快速入门指南 × 1',
  phone:
    '手机主机 × 1、USB-C 数据线 × 1、快速充电器 × 1、保护壳 × 1、取卡针 × 1、说明书 × 1',
  tablet:
    '平板电脑主机 × 1、USB-C 数据线 × 1、快速充电器 × 1、快速入门指南 × 1',
};

const PHONE_SCREENS: Record<PhoneTier, readonly PhoneScreenProfile[]> = {
  entry: [
    { panel: 'LCD 直屏', refreshRate: 90, resolution: '1612×720', size: 6.56 },
    {
      panel: 'LCD 直屏',
      refreshRate: 120,
      resolution: '2408×1080',
      size: 6.67,
    },
    {
      panel: 'OLED 直屏',
      refreshRate: 120,
      resolution: '2408×1080',
      size: 6.72,
    },
  ],
  flagship: [
    {
      panel: 'LTPO OLED 直屏',
      refreshRate: 120,
      resolution: '2670×1200',
      size: 6.36,
    },
    {
      panel: 'AMOLED 曲面屏',
      refreshRate: 120,
      resolution: '3200×1440',
      size: 6.73,
    },
    {
      panel: 'LTPO OLED 直屏',
      refreshRate: 144,
      resolution: '2800×1260',
      size: 6.78,
    },
  ],
  fold: [
    {
      panel: 'LTPO OLED 折叠屏',
      refreshRate: 120,
      resolution: '2248×2480 / 1080×2520',
      size: 7.92,
    },
    {
      panel: 'LTPO OLED 折叠屏',
      refreshRate: 120,
      resolution: '2292×2480 / 1080×2520',
      size: 8.03,
    },
  ],
  gaming: [
    {
      panel: 'AMOLED 直屏',
      refreshRate: 144,
      resolution: '2800×1260',
      size: 6.78,
    },
    {
      panel: 'AMOLED 直屏',
      refreshRate: 165,
      resolution: '3168×1440',
      size: 6.8,
    },
  ],
  mid: [
    {
      panel: 'OLED 直屏',
      refreshRate: 120,
      resolution: '2664×1200',
      size: 6.59,
    },
    {
      panel: 'OLED 直屏',
      refreshRate: 120,
      resolution: '2800×1260',
      size: 6.67,
    },
    {
      panel: 'AMOLED 直屏',
      refreshRate: 120,
      resolution: '2712×1220',
      size: 6.78,
    },
  ],
  rugged: [
    {
      panel: 'LCD 直屏',
      refreshRate: 120,
      resolution: '2408×1080',
      size: 6.58,
    },
    {
      panel: 'OLED 直屏',
      refreshRate: 120,
      resolution: '2712×1220',
      size: 6.78,
    },
  ],
  ultra: [
    {
      panel: 'LTPO OLED 直屏',
      refreshRate: 144,
      resolution: '3200×1440',
      size: 6.82,
    },
    {
      panel: 'AMOLED 曲面屏',
      refreshRate: 120,
      resolution: '3200×1440',
      size: 6.8,
    },
  ],
};

const PHONE_BATTERY: Record<PhoneTier, readonly number[]> = {
  entry: [5000, 5500, 6000],
  flagship: [5400, 5600, 5800, 6000],
  fold: [4800, 5200, 5600],
  gaming: [6200, 6500, 7000],
  mid: [5200, 5500, 5800],
  rugged: [6500, 7000, 7500],
  ultra: [6000, 6200],
};
const PHONE_CHARGING: Record<PhoneTier, readonly number[]> = {
  entry: [33, 45, 67],
  flagship: [80, 100, 120],
  fold: [66, 80, 100],
  gaming: [100, 120],
  mid: [67, 80, 100],
  rugged: [33, 45, 67],
  ultra: [100, 120],
};
const PHONE_FRONT_CAMERA: Record<PhoneTier, readonly number[]> = {
  entry: [800, 1200, 1600],
  flagship: [3200, 5000],
  fold: [3200, 5000],
  gaming: [1600, 3200],
  mid: [1600, 3200],
  rugged: [1600, 2400],
  ultra: [5000],
};
const PHONE_WEIGHT_OFFSET: Record<PhoneTier, number> = {
  entry: 6,
  flagship: 20,
  fold: 120,
  gaming: 40,
  mid: 10,
  rugged: 80,
  ultra: 34,
};
const PHONE_VARIANTS: Record<PhoneTier, PhoneVariantConfig> = {
  entry: { colorCount: 2, rams: ['8GB', '12GB'], storages: ['128GB', '256GB'] },
  flagship: {
    colorCount: 3,
    rams: ['12GB', '16GB'],
    storages: ['256GB', '512GB'],
  },
  fold: { colorCount: 3, rams: ['16GB'], storages: ['512GB', '1TB'] },
  gaming: { colorCount: 2, rams: ['16GB', '24GB'], storages: ['512GB', '1TB'] },
  mid: { colorCount: 2, rams: ['12GB', '16GB'], storages: ['256GB', '512GB'] },
  rugged: {
    colorCount: 2,
    rams: ['12GB', '16GB'],
    storages: ['256GB', '512GB'],
  },
  ultra: { colorCount: 3, rams: ['16GB'], storages: ['512GB', '1TB'] },
};
const PHONE_PROCESSORS: Record<BrandKey, Partial<Record<PhoneTier, string>>> = {
  jizhou: {
    flagship: '燃影 G3',
    gaming: '燃影 G3 Ultra',
    mid: '燃影 G2',
    ultra: '燃影 G3 Max',
  },
  qinghe: {
    entry: '凌风 A2',
    flagship: '凌风 X1',
    mid: '凌风 M3',
  },
  songjian: {
    entry: '清风 A1',
    flagship: '清风 A3',
    mid: '清风 A2',
  },
  xinglan: {
    flagship: '星核 X3',
    fold: '星核 X3 Fold',
    mid: '星核 M2',
    ultra: '星核 X3 Ultra',
  },
  yunfan: {
    entry: '流云 A1',
    flagship: '流云 S3',
    fold: '流云 S3 Fold',
    mid: '流云 S2',
  },
  yuanshan: {
    entry: '磐石 E1',
    flagship: '磐石 P4',
    mid: '磐石 P3',
    rugged: '磐石 R5 三防版',
  },
};
const PHONE_TIER_COPY: Record<PhoneTier, { label: string; use: string }> = {
  entry: { label: '实用入门', use: '日常通信与移动娱乐' },
  flagship: { label: '旗舰', use: '影像创作与高性能应用' },
  fold: { label: '折叠旗舰', use: '大屏娱乐与高效办公' },
  gaming: { label: '性能旗舰', use: '高帧游戏与长时间对战' },
  mid: { label: '均衡全能', use: '社交娱乐与移动办公' },
  rugged: { label: '三防', use: '户外作业与严苛环境' },
  ultra: { label: '超旗舰', use: '专业影像与重度使用' },
};

interface PhoneScreenProfile {
  size: number;
  resolution: string;
  panel: string;
  refreshRate: number;
}

interface PhoneVariantConfig {
  colorCount: number;
  rams: readonly string[];
  storages: readonly string[];
}

interface RawAttribute {
  code: string;
  values: Array<{ numericValue: null | number; valueText: string }>;
}

const ATTRIBUTE_BY_CODE = new Map(
  ATTRIBUTE_DEFS.map((attribute) => [attribute.code, attribute]),
);
const CATEGORY_BY_KEY = new Map(
  CATEGORY_DEFS.map((category) => [category.key, category]),
);

function getByCode<T>(
  map: ReadonlyMap<string, T>,
  code: string,
  label: string,
): T {
  const value = map.get(code);
  if (value === undefined) {
    throw new Error(`${label}未定义：${code}`);
  }
  return value;
}

export function getAttributeDef(code: string): AttributeDef {
  return getByCode(ATTRIBUTE_BY_CODE, code, '属性');
}

export function getCategoryDef(categoryKey: CategoryKey): CategoryDef {
  return getByCode(CATEGORY_BY_KEY, categoryKey, '分类');
}

function hash(input: string): number {
  let value = 2_166_136_261;
  for (let index = 0; index < input.length; index += 1) {
    value ^= input.codePointAt(index) ?? 0;
    value = Math.imul(value, 16_777_619);
  }
  return value >>> 0;
}

function pick<T>(items: readonly T[], seed: string): T {
  if (items.length === 0) {
    throw new Error('候选项不能为空');
  }
  const value = items[hash(seed) % items.length];
  if (value === undefined) {
    throw new Error('候选项不存在');
  }
  return value;
}

function itemAt<T>(items: readonly T[], index: number): T {
  const value = items[index];
  if (value === undefined) {
    throw new Error(`候选项索引越界：${index}`);
  }
  return value;
}

function formatNumber(value: number): string {
  return Number.isInteger(value)
    ? String(value)
    : String(Number(value.toFixed(2)));
}

function roundTo(value: number, digits: number): number {
  return Number(value.toFixed(digits));
}

function displayBool(value: boolean): string {
  return value ? '支持' : '不支持';
}

function presetSingle(code: string, valueText: string): RawAttribute {
  const def = getAttributeDef(code);
  if (def.inputType !== 'enum' || def.valueSource !== 'preset') {
    throw new Error(`属性 ${code} 不是预设单选类型`);
  }
  if (!def.values.includes(valueText)) {
    throw new Error(`属性 ${def.name} 的预设值不存在：${valueText}`);
  }
  return { code, values: [{ numericValue: null, valueText }] };
}

function presetMulti(code: string, values: readonly string[]): RawAttribute {
  const def = getAttributeDef(code);
  if (def.inputType !== 'multi_enum' || def.valueSource !== 'preset') {
    throw new Error(`属性 ${code} 不是预设多选类型`);
  }
  const wanted = new Set(values);
  if (wanted.size === 0 || wanted.size !== values.length) {
    throw new Error(`属性 ${def.name} 的多选值不能为空或重复`);
  }
  for (const value of values) {
    if (!def.values.includes(value)) {
      throw new Error(`属性 ${def.name} 的预设值不存在：${value}`);
    }
  }
  return {
    code,
    values: def.values
      .filter((value) => wanted.has(value))
      .map((valueText) => ({ numericValue: null, valueText })),
  };
}

function freeNumber(code: string, value: number): RawAttribute {
  const def = getAttributeDef(code);
  if (def.inputType !== 'number' || def.valueSource !== 'free') {
    throw new Error(`属性 ${code} 不是自由数值类型`);
  }
  if (!Number.isFinite(value)) {
    throw new TypeError(`属性 ${def.name} 的数值不合法`);
  }
  return {
    code,
    values: [{ numericValue: value, valueText: formatNumber(value) }],
  };
}

function freeText(code: string, valueText: string): RawAttribute {
  const def = getAttributeDef(code);
  if (def.inputType !== 'text' || def.valueSource !== 'free') {
    throw new Error(`属性 ${code} 不是自由文本类型`);
  }
  if (valueText.trim().length === 0) {
    throw new Error(`属性 ${def.name} 不能为空`);
  }
  return { code, values: [{ numericValue: null, valueText }] };
}

function freeBool(code: string, value: boolean): RawAttribute {
  const def = getAttributeDef(code);
  if (def.inputType !== 'bool' || def.valueSource !== 'free') {
    throw new Error(`属性 ${code} 不是自由布尔类型`);
  }
  return {
    code,
    values: [{ numericValue: null, valueText: value ? 'true' : 'false' }],
  };
}

function makeVariant(
  code: string,
  values: readonly string[],
): ProductVariantDimension {
  const def = getAttributeDef(code);
  if (def.inputType !== 'enum' || def.valueSource !== 'preset') {
    throw new Error(`规格属性 ${code} 必须是预设单选`);
  }
  const unique = new Set(values);
  if (unique.size === 0 || unique.size !== values.length) {
    throw new Error(`规格属性 ${def.name} 的值不能为空或重复`);
  }
  for (const value of values) {
    if (!def.values.includes(value)) {
      throw new Error(`规格属性 ${def.name} 的预设值不存在：${value}`);
    }
  }
  return { code, name: def.name, values: [...values] };
}

function pickColors(
  palette: readonly string[],
  count: number,
  seed: string,
): string[] {
  const start = hash(seed) % palette.length;
  const chosen = new Set<string>();
  for (
    let offset = 0;
    offset < palette.length && chosen.size < count;
    offset += 1
  ) {
    const color = palette[(start + offset) % palette.length];
    if (color !== undefined) {
      chosen.add(color);
    }
  }
  if (chosen.size < count) {
    throw new Error(`配色数量不足：需要 ${count} 个，实际 ${chosen.size} 个`);
  }
  const colorOrder = getAttributeDef('device_color').values;
  return [...chosen].toSorted(
    (left, right) => colorOrder.indexOf(left) - colorOrder.indexOf(right),
  );
}

function finalizeSpuAttributes(
  categoryKey: CategoryKey,
  rawAttributes: readonly RawAttribute[],
): CatalogAttributeValue[] {
  const template = getCategoryDef(categoryKey).template;
  const bindingByCode = new Map(
    template.map((binding) => [binding.code, binding]),
  );
  const seen = new Set<string>();
  const finalized: CatalogAttributeValue[] = [];

  for (const raw of rawAttributes) {
    const binding = bindingByCode.get(raw.code);
    if (!binding || binding.isVariantSpec) {
      throw new Error(
        `商品属性 ${raw.code} 不在 ${categoryKey} 的普通属性模板中`,
      );
    }
    if (seen.has(raw.code)) {
      throw new Error(`商品属性重复：${raw.code}`);
    }
    seen.add(raw.code);

    const def = getAttributeDef(raw.code);
    if (raw.values.length === 0) {
      throw new Error(`商品属性 ${def.name} 缺少值`);
    }
    if (def.inputType !== 'multi_enum' && raw.values.length !== 1) {
      throw new Error(`商品属性 ${def.name} 只能有一个值`);
    }
    for (const value of raw.values) {
      if (
        def.valueSource === 'preset' &&
        !def.values.includes(value.valueText)
      ) {
        throw new Error(
          `商品属性 ${def.name} 的值不在预设中：${value.valueText}`,
        );
      }
      if (
        def.inputType === 'bool' &&
        value.valueText !== 'true' &&
        value.valueText !== 'false'
      ) {
        throw new Error(`商品属性 ${def.name} 的布尔值不合法`);
      }
      if (
        def.inputType === 'number' &&
        typeof value.numericValue !== 'number'
      ) {
        throw new Error(`商品属性 ${def.name} 缺少数值`);
      }
    }
    finalized.push({
      code: def.code,
      inputType: def.inputType,
      name: def.name,
      sort: binding.sort,
      unit: def.unit,
      valueSource: def.valueSource,
      values: raw.values.map((value) => ({ ...value })),
    });
  }

  for (const binding of template) {
    if (
      !binding.isVariantSpec &&
      binding.isRequired &&
      !seen.has(binding.code)
    ) {
      throw new Error(`${categoryKey} 商品缺少必填属性：${binding.code}`);
    }
  }
  return finalized.toSorted((left, right) => left.sort - right.sort);
}

function upgradePrice(code: string, valueText: string): number {
  const lookup = (table: Record<string, number>, label: string): number => {
    const price = table[valueText];
    if (price === undefined) {
      throw new Error(`${label} 缺少加价规则：${valueText}`);
    }
    return price;
  };
  if (code === 'ram_capacity') {
    return lookup(RAM_UPGRADE, '运行内存');
  }
  if (code === 'storage_capacity') {
    return lookup(STORAGE_UPGRADE, '存储容量');
  }
  if (code === 'network_version') {
    return lookup(NETWORK_UPGRADE, '网络版本');
  }
  if (code === 'device_color') {
    return 0;
  }
  throw new Error(`未知规格维度：${code}`);
}

function cartesian(variants: readonly ProductVariantDimension[]): string[][] {
  let combinations: string[][] = [[]];
  for (const variant of variants) {
    const next: string[][] = [];
    for (const prefix of combinations) {
      for (const value of variant.values) {
        next.push([...prefix, value]);
      }
    }
    combinations = next;
  }
  return combinations;
}

function buildSkus(input: {
  basePrice: number;
  categoryKey: CategoryKey;
  spuCode: string;
  variants: readonly ProductVariantDimension[];
}): CatalogSku[] {
  return cartesian(input.variants).map((combination, index) => {
    const specs: Record<string, string> = {};
    for (const [variantIndex, variant] of input.variants.entries()) {
      const value = combination[variantIndex];
      if (value === undefined) {
        throw new Error('SKU 规格组合不完整');
      }
      specs[variant.code] = value;
    }
    let price = input.basePrice;
    for (const variant of input.variants) {
      const baseValue = itemAt(variant.values, 0);
      const value = specs[variant.code];
      if (value === undefined) {
        throw new Error('SKU 规格值缺失');
      }
      price +=
        upgradePrice(variant.code, value) -
        upgradePrice(variant.code, baseValue);
    }
    const skuCode = `${input.spuCode}-${String(index + 1).padStart(2, '0')}`;
    const parts = [
      specs.device_color ?? '',
      `${specs.ram_capacity ?? ''}+${specs.storage_capacity ?? ''}`,
    ];
    if (input.categoryKey === 'tablet') {
      parts.push(specs.network_version ?? '');
    }
    const name = parts.filter((part) => part.length > 0).join(' ');
    const hasLargeVariant = price >= input.basePrice * 1.35;
    let stock = 28 + (hash(`${skuCode}:stock`) % 132);
    if (hasLargeVariant) {
      stock = Math.max(12, Math.round(stock * 0.65));
    }
    if (price >= input.basePrice * 1.7) {
      stock = Math.max(8, Math.round(stock * 0.75));
    }
    return {
      costPrice: Math.round(price * 0.82),
      marketPrice: Math.ceil((price * 1.12) / 100) * 100 - 1,
      name,
      price,
      skuCode,
      sort: index,
      specs,
      stock,
    };
  });
}

export function displayAttributeValue(
  attribute: CatalogAttributeValue,
  includeUnit = false,
): string {
  const value =
    attribute.inputType === 'bool'
      ? displayBool(attribute.values[0]?.valueText === 'true')
      : attribute.values.map((item) => item.valueText).join('、');
  if (includeUnit && attribute.unit) {
    return `${value} ${attribute.unit}`;
  }
  return value;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function buildDetailHtml(input: {
  attributes: readonly CatalogAttributeValue[];
  categoryKey: CategoryKey;
  description: string;
  notes: readonly string[];
  skus: readonly CatalogSku[];
  subtitle: string;
  variants: readonly ProductVariantDimension[];
}): string {
  const minPrice = Math.min(...input.skus.map((sku) => sku.price));
  const parameterItems = [
    ...input.variants.map(
      (variant) =>
        `<li><strong>${escapeHtml(variant.name)}：</strong>${escapeHtml(variant.values.join(' / '))}</li>`,
    ),
    ...input.attributes.map(
      (attribute) =>
        `<li><strong>${escapeHtml(attribute.name)}：</strong>${escapeHtml(displayAttributeValue(attribute, true))}</li>`,
    ),
  ];
  return [
    '<h3>产品亮点</h3>',
    `<p>${escapeHtml(input.description)}</p>`,
    `<p><strong>${escapeHtml(input.subtitle)}</strong></p>`,
    '<h3>核心参数</h3>',
    '<ul>',
    ...parameterItems,
    '</ul>',
    '<h3>版本与包装</h3>',
    '<ul>',
    `<li><strong>在售版本：</strong>共 ${input.skus.length} 个配置，起售价 ¥${minPrice}。</li>`,
    `<li><strong>包装清单：</strong>${escapeHtml(PACKING_LINES[input.categoryKey])}</li>`,
    ...input.notes.map(
      (note) => `<li><strong>温馨提示：</strong>${escapeHtml(note)}</li>`,
    ),
    '</ul>',
    '<p><em>说明：本商品为商城演示数据，品牌、型号与参数均为虚构，仅用于系统功能展示。</em></p>',
  ].join('');
}

function finishProduct(input: {
  attributes: readonly RawAttribute[];
  brand: BrandDef;
  categoryKey: CategoryKey;
  description: string;
  name: string;
  notes?: readonly string[];
  skus: CatalogSku[];
  sort: number;
  spuCode: string;
  subtitle: string;
  variants: ProductVariantDimension[];
}): CatalogProduct {
  const category = getCategoryDef(input.categoryKey);
  const attributes = finalizeSpuAttributes(input.categoryKey, input.attributes);
  const slug = slugify(input.name);
  if (!slug) {
    throw new Error(`无法为商品生成 slug：${input.name}`);
  }
  const notes = input.notes ?? [];
  const prices = input.skus.map((sku) => sku.price);
  const marketPrices = input.skus.map((sku) => sku.marketPrice);
  const product: CatalogProduct = {
    attributes,
    brandKey: input.brand.key,
    brandName: input.brand.name,
    categoryKey: input.categoryKey,
    categoryName: category.name,
    description: input.description,
    detailHtml: '',
    marketPriceMax: Math.max(...marketPrices),
    marketPriceMin: Math.min(...marketPrices),
    maxPrice: Math.max(...prices),
    minPrice: Math.min(...prices),
    name: input.name,
    skuCount: input.skus.length,
    skus: input.skus,
    slug,
    sort: input.sort,
    spuCode: input.spuCode,
    status: 1,
    subtitle: input.subtitle,
    totalStock: input.skus.reduce((total, sku) => total + sku.stock, 0),
    variants: input.variants,
  };
  product.detailHtml = buildDetailHtml({
    attributes,
    categoryKey: input.categoryKey,
    description: input.description,
    notes,
    skus: input.skus,
    subtitle: input.subtitle,
    variants: input.variants,
  });
  return product;
}

function pickPhoneScreen(name: string, tier: PhoneTier): PhoneScreenProfile {
  const profiles = PHONE_SCREENS[tier];
  if (tier === 'flagship') {
    if (name.includes('Mini')) {
      return itemAt(profiles, 0);
    }
    if (name.includes('Pro')) {
      return itemAt(profiles, 2);
    }
  }
  if (tier === 'gaming' && name.includes('Pro')) {
    return itemAt(profiles, 1);
  }
  return pick(profiles, `${name}:screen`);
}

function buildPhone(
  brand: BrandDef,
  model: PhoneModelSeed,
  spuCode: string,
  sort: number,
): CatalogProduct {
  const [name, tier, basePrice] = model;
  const screen = pickPhoneScreen(name, tier);
  const variantConfig = PHONE_VARIANTS[tier];
  const colors = pickColors(
    brand.phoneColors,
    variantConfig.colorCount,
    `${name}:colors`,
  );
  const rams = variantConfig.rams;
  const storages = variantConfig.storages;
  const processor = (() => {
    const processorName = PHONE_PROCESSORS[brand.key][tier];
    if (processorName === undefined) {
      throw new Error(`品牌 ${brand.name} 缺少 ${tier} 档位手机处理器`);
    }
    return processorName;
  })();
  const battery = pick(PHONE_BATTERY[tier], `${name}:battery`);
  const charging = pick(PHONE_CHARGING[tier], `${name}:charging`);
  const frontCamera = pick(PHONE_FRONT_CAMERA[tier], `${name}:front-camera`);
  const rearCamera = 5000;
  const weight =
    tier === 'fold'
      ? pick([236, 245, 252], `${name}:weight`)
      : Math.round(screen.size * 26 + PHONE_WEIGHT_OFFSET[tier]) +
        (hash(`${name}:weight`) % 5);
  const networkType =
    tier === 'entry' && brand.key === 'songjian' && name.endsWith('C1')
      ? '4G全网通'
      : '5G全网通';
  const bodyMaterial = (() => {
    if (tier === 'entry') {
      return hash(`${name}:material`) % 3 === 0 ? 'AG玻璃后盖' : '复合材质';
    }
    if (tier === 'mid') {
      return hash(`${name}:material`) % 2 === 0
        ? 'AG玻璃后盖'
        : '航空铝合金中框';
    }
    if (tier === 'flagship') {
      if (
        brand.key === 'xinglan' ||
        (name.includes('Pro') && hash(`${name}:material`) % 2 === 0)
      ) {
        return '钛金属中框';
      }
      return '航空铝合金中框';
    }
    if (tier === 'ultra') {
      return '钛金属中框';
    }
    if (tier === 'fold') {
      return brand.key === 'xinglan' ? '钛金属中框' : '航空铝合金中框';
    }
    if (tier === 'gaming') {
      return '航空铝合金中框';
    }
    return '镁铝合金机身';
  })();
  const protection = (() => {
    if (tier === 'entry') {
      return 'IP64';
    }
    if (tier === 'ultra' || tier === 'rugged') {
      return 'IP69K';
    }
    if (tier === 'flagship') {
      return hash(`${name}:protection`) % 2 === 0 ? 'IP68' : 'IP69';
    }
    return 'IP68';
  })();
  const unlockMethod = (() => {
    if (tier === 'entry') {
      return '侧边指纹';
    }
    if (tier === 'ultra') {
      return '屏下指纹+人脸识别';
    }
    if (tier === 'fold' || tier === 'rugged') {
      return '侧边指纹+人脸识别';
    }
    return '屏下指纹';
  })();
  const simSupport = ['flagship', 'fold', 'rugged', 'ultra'].includes(tier)
    ? '双Nano-SIM+eSIM'
    : '双Nano-SIM';
  const nfc = tier !== 'entry' || hash(`${name}:nfc`) % 3 !== 0;
  const wirelessCharging = ['flagship', 'fold', 'ultra'].includes(tier);
  const satelliteCall =
    tier === 'ultra' ||
    ((tier === 'flagship' || tier === 'fold' || tier === 'rugged') &&
      name.includes('Pro'));
  const memoryType = tier === 'entry' ? 'LPDDR5' : 'LPDDR5X';
  const storageType = (() => {
    if (tier === 'entry') {
      return 'UFS 3.1';
    }
    if (tier === 'mid' || tier === 'rugged') {
      return 'UFS 4.0';
    }
    return 'UFS 4.1';
  })();

  const variants: ProductVariantDimension[] = [
    makeVariant('device_color', colors),
    makeVariant('ram_capacity', rams),
    makeVariant('storage_capacity', storages),
  ];
  const attributes: RawAttribute[] = [
    freeNumber('screen_size', screen.size),
    presetSingle('screen_type', screen.panel),
    freeText('screen_resolution', screen.resolution),
    freeNumber('refresh_rate', screen.refreshRate),
    freeText('processor', processor),
    freeNumber('battery_capacity', battery),
    freeNumber('charging_power', charging),
    freeNumber('rear_main_camera', rearCamera),
    freeNumber('front_camera', frontCamera),
    freeNumber('body_weight', weight),
    presetSingle('body_material', bodyMaterial),
    presetSingle('memory_type', memoryType),
    presetSingle('storage_type', storageType),
    presetSingle('network_type', networkType),
    presetSingle('sim_support', simSupport),
    presetSingle('protection_grade', protection),
    presetSingle('unlock_method', unlockMethod),
    presetSingle('operating_system', brand.phoneOs),
    freeBool('nfc', nfc),
    freeBool('wireless_charging', wirelessCharging),
    freeBool('satellite_call', satelliteCall),
  ];
  const subtitle = `${screen.size} 英寸 ${screen.panel} · ${processor} · ${battery}mAh ${charging}W 快充 · ${rearCamera} 万像素主摄`;
  const tierCopy = PHONE_TIER_COPY[tier];
  const extras: string[] = [];
  if (wirelessCharging) {
    extras.push('无线充电');
  }
  if (satelliteCall) {
    extras.push('卫星通信');
  }
  if (nfc) {
    extras.push('NFC');
  }
  const extraText = extras.length > 0 ? `同时支持${extras.join('、')}，` : '';
  const description =
    `「${name}」是一款面向${tierCopy.use}的${tierCopy.label}手机，采用 ${screen.size} 英寸 ${screen.panel}` +
    `（${screen.resolution}，${screen.refreshRate}Hz），搭载${processor} 处理器，提供 ${rams.join(' / ')} 运行内存与 ${storages.join(' / ')} 存储版本。` +
    `内置 ${battery}mAh 电池，支持 ${charging}W 有线快充；后置 ${rearCamera} 万像素主摄，前置 ${frontCamera} 万像素镜头。` +
    `支持 ${networkType}、${simSupport}，${extraText}整机具备 ${protection} 防护能力，机身重量约 ${weight}g。`;
  const skus = buildSkus({
    basePrice,
    categoryKey: 'phone',
    spuCode,
    variants,
  });
  return finishProduct({
    attributes,
    brand,
    categoryKey: 'phone',
    description,
    name,
    skus,
    sort,
    spuCode,
    subtitle,
    variants,
  });
}

const TABLET_PROCESSORS: Record<
  BrandKey,
  Partial<Record<TabletTier, string>>
> = {
  jizhou: {
    flagship: '燃影 G3',
    gaming: '燃影 G3 Ultra',
    mid: '燃影 G2',
  },
  qinghe: {
    entry: '凌风 M2',
    flagship: '凌风 X1',
    mid: '凌风 M3',
  },
  songjian: {
    entry: '清风 A1',
    flagship: '清风 A3',
    mid: '清风 A2',
  },
  xinglan: {
    flagship: '星核 X3',
    mid: '星核 M3',
  },
  yunfan: {
    entry: '流云 S1',
    flagship: '流云 S3',
    mid: '流云 S2',
  },
  yuanshan: {
    flagship: '磐石 P4',
    mid: '磐石 P3',
    rugged: '磐石 R5',
  },
};
const TABLET_VARIANTS: Record<
  TabletTier,
  { rams: readonly string[]; storages: readonly string[]; has5g: boolean }
> = {
  entry: { has5g: false, rams: ['8GB', '12GB'], storages: ['128GB', '256GB'] },
  flagship: {
    has5g: true,
    rams: ['12GB', '16GB'],
    storages: ['256GB', '512GB'],
  },
  gaming: { has5g: true, rams: ['12GB', '16GB'], storages: ['512GB', '1TB'] },
  mid: { has5g: true, rams: ['8GB', '12GB'], storages: ['256GB', '512GB'] },
  rugged: { has5g: true, rams: ['12GB', '16GB'], storages: ['256GB', '512GB'] },
};
const TABLET_BATTERY: Record<TabletTier, readonly number[]> = {
  entry: [6000, 6500, 7000, 7200],
  flagship: [9000, 9800, 10_000, 10_500, 11_000],
  gaming: [9000, 9500, 10_000],
  mid: [7800, 8200, 8800, 9000],
  rugged: [11_000, 12_000, 12_500],
};
const TABLET_CHARGING: Record<TabletTier, readonly number[]> = {
  entry: [33, 45],
  flagship: [67, 80, 100],
  gaming: [67, 100],
  mid: [45, 67, 80],
  rugged: [33, 45, 67],
};
const TABLET_REAR_CAMERA: Record<TabletTier, readonly number[]> = {
  entry: [800, 1300],
  flagship: [5000],
  gaming: [5000],
  mid: [1300],
  rugged: [3200],
};
const TABLET_FRONT_CAMERA: Record<TabletTier, readonly number[]> = {
  entry: [500, 800],
  flagship: [1200, 1600, 3200],
  gaming: [1200, 1600],
  mid: [800, 1200],
  rugged: [1200, 1600],
};
const TABLET_TIER_COPY: Record<TabletTier, { label: string; use: string }> = {
  entry: { label: '学习影音', use: '网课学习、阅读与影音娱乐' },
  flagship: { label: '旗舰', use: '专业创作、高效办公与影音' },
  gaming: { label: '电竞', use: '高帧游戏与沉浸式娱乐' },
  mid: { label: '轻办公', use: '影音娱乐与移动办公' },
  rugged: { label: '三防', use: '户外作业、差旅与行业应用' },
};

function tabletScreen(
  brandKey: BrandKey,
  tier: TabletTier,
  name: string,
  size: number,
): {
  panel: string;
  refreshRate: number;
  resolution: string;
} {
  if (tier === 'entry') {
    return { panel: 'LCD 直屏', refreshRate: 90, resolution: '1920×1200' };
  }
  if (tier === 'mid') {
    return {
      panel: 'IPS 雾面屏',
      refreshRate: 120,
      resolution: size >= 12 ? '2800×1840' : '2560×1600',
    };
  }
  if (tier === 'flagship') {
    const panel =
      (brandKey === 'xinglan' && size >= 12.7) ||
      (brandKey === 'yunfan' && name.includes('画屏'))
        ? 'mini-LED 显示屏'
        : 'OLED 显示屏';
    let resolution = '2800×1840';
    if (size >= 13) {
      resolution = '3072×1920';
    } else if (size >= 12.4) {
      resolution = '3040×1904';
    }
    return { panel, refreshRate: 144, resolution };
  }
  if (tier === 'gaming') {
    return {
      panel: 'OLED 显示屏',
      refreshRate: name.includes('G2') ? 165 : 144,
      resolution: size >= 12 ? '3200×2000' : '2800×1840',
    };
  }
  return { panel: 'IPS 雾面屏', refreshRate: 120, resolution: '2560×1600' };
}

function buildTablet(
  brand: BrandDef,
  model: TabletModelSeed,
  spuCode: string,
  sort: number,
): CatalogProduct {
  const [name, tier, basePrice, size] = model;
  const variantConfig = TABLET_VARIANTS[tier];
  const colors = pickColors(brand.phoneColors, 2, `${name}:colors`);
  const rams = variantConfig.rams;
  const storages = variantConfig.storages;
  const networks = variantConfig.has5g ? ['Wi-Fi版', '5G版'] : ['Wi-Fi版'];
  const processor = (() => {
    const processorName = TABLET_PROCESSORS[brand.key][tier];
    if (processorName === undefined) {
      throw new Error(`品牌 ${brand.name} 缺少 ${tier} 档位平板处理器`);
    }
    return processorName;
  })();
  const screen = tabletScreen(brand.key, tier, name, size);
  const battery = pick(TABLET_BATTERY[tier], `${name}:battery`);
  const charging = pick(TABLET_CHARGING[tier], `${name}:charging`);
  const rearCamera = pick(TABLET_REAR_CAMERA[tier], `${name}:rear-camera`);
  const frontCamera = pick(TABLET_FRONT_CAMERA[tier], `${name}:front-camera`);
  const speakerCount = (() => {
    if (size <= 9) {
      return 2;
    }
    if (tier === 'flagship' && size >= 12.7) {
      return 6;
    }
    return 4;
  })();
  const weight =
    size <= 9
      ? Math.round(size * 34 + 36 + (hash(`${name}:weight`) % 3) * 4)
      : Math.round(
          size * 40 +
            { entry: 45, flagship: 120, gaming: 170, mid: 90, rugged: 300 }[
              tier
            ] +
            (hash(`${name}:weight`) % 4) * 4,
        );
  const bodyMaterial = (() => {
    if (tier === 'entry') {
      return '复合材质';
    }
    if (tier === 'rugged') {
      return '镁铝合金机身';
    }
    if (tier === 'flagship' && brand.key === 'xinglan') {
      return '钛金属中框';
    }
    return '航空铝合金中框';
  })();
  const memoryType = tier === 'entry' ? 'LPDDR5' : 'LPDDR5X';
  const storageType = (() => {
    if (tier === 'entry') {
      return 'UFS 3.1';
    }
    if (tier === 'flagship' || tier === 'gaming') {
      return 'UFS 4.1';
    }
    return 'UFS 4.0';
  })();
  const stylusSupport =
    tier !== 'entry' || (brand.key === 'songjian' && name.includes('书香'));
  const keyboardSupport = tier !== 'entry';
  const nfc = tier !== 'entry';
  const unlockMethod = (() => {
    if (tier === 'entry' || tier === 'gaming') {
      return '侧边指纹';
    }
    if (tier === 'flagship') {
      return pick(['屏下指纹+人脸识别', '人脸识别'], `${name}:unlock`);
    }
    if (tier === 'rugged') {
      return '侧边指纹+人脸识别';
    }
    return pick(['侧边指纹', '侧边指纹+人脸识别'], `${name}:unlock`);
  })();
  const variants: ProductVariantDimension[] = [
    makeVariant('device_color', colors),
    makeVariant('ram_capacity', rams),
    makeVariant('storage_capacity', storages),
    makeVariant('network_version', networks),
  ];
  const attributes: RawAttribute[] = [
    freeNumber('screen_size', size),
    presetSingle('screen_type', screen.panel),
    freeText('screen_resolution', screen.resolution),
    freeNumber('refresh_rate', screen.refreshRate),
    freeText('processor', processor),
    freeNumber('battery_capacity', battery),
    freeNumber('charging_power', charging),
    freeNumber('rear_main_camera', rearCamera),
    freeNumber('front_camera', frontCamera),
    freeNumber('speaker_count', speakerCount),
    freeNumber('body_weight', weight),
    presetSingle('body_material', bodyMaterial),
    presetSingle('memory_type', memoryType),
    presetSingle('storage_type', storageType),
    presetSingle('unlock_method', unlockMethod),
    presetSingle('operating_system', brand.phoneOs),
    freeBool('stylus_support', stylusSupport),
    freeBool('keyboard_support', keyboardSupport),
    freeBool('nfc', nfc),
  ];
  const subtitle = `${size} 英寸 ${screen.resolution} ${screen.refreshRate}Hz ${screen.panel} · ${battery}mAh ${charging}W 快充 · ${variantConfig.has5g ? 'Wi-Fi / 5G 双版本' : 'Wi-Fi 版'}`;
  const tierCopy = TABLET_TIER_COPY[tier];
  const extensionCopy = (() => {
    if (stylusSupport && keyboardSupport) {
      return '同时支持手写笔与键盘拓展，可兼顾手写笔记与轻办公';
    }
    if (stylusSupport) {
      return '支持手写笔，方便随手记录与绘画';
    }
    if (keyboardSupport) {
      return '支持外接键盘，便于处理文档';
    }
    return '适合日常影音与网课学习';
  })();
  const networkCopy = variantConfig.has5g
    ? '提供 Wi-Fi 版与 5G 版两种选择'
    : '采用 Wi-Fi 版配置';
  const description =
    `「${name}」是一款面向${tierCopy.use}的 ${size} 英寸${tierCopy.label}平板电脑，采用 ${screen.resolution} ${screen.refreshRate}Hz ${screen.panel}，` +
    `搭载${processor} 处理器，配备 ${battery}mAh 电池与 ${speakerCount} 个扬声器。` +
    `提供 ${rams.join(' / ')} 运行内存和 ${storages.join(' / ')} 存储版本，${extensionCopy}，${networkCopy}。`;
  const notes =
    stylusSupport || keyboardSupport
      ? ['手写笔、键盘等拓展配件需另行购买，具体以所选版本为准。']
      : [];
  const skus = buildSkus({
    basePrice,
    categoryKey: 'tablet',
    spuCode,
    variants,
  });
  return finishProduct({
    attributes,
    brand,
    categoryKey: 'tablet',
    description,
    name,
    notes,
    skus,
    sort,
    spuCode,
    subtitle,
    variants,
  });
}

const LAPTOP_PROCESSORS: Record<
  BrandKey,
  Partial<Record<LaptopTier, string>>
> = {
  jizhou: {
    gaming: '燃影 H5',
    mid: '燃影 H2',
  },
  qinghe: {
    entry: '凌风 H3',
    flagship: '凌风 H7',
    mid: '凌风 H5',
  },
  songjian: {
    entry: '清风 H1',
    mid: '清风 H3',
  },
  xinglan: {
    flagship: '星核 PC-9',
    gaming: '星核 PC-9 Max',
    mid: '星核 PC-7',
  },
  yunfan: {
    entry: '流云 H1',
    flagship: '流云 H5',
    mid: '流云 H3',
  },
  yuanshan: {
    flagship: '磐石 H5',
    mid: '磐石 H3',
    rugged: '磐石 H5 增强版',
  },
};
const LAPTOP_VARIANTS: Record<
  LaptopTier,
  { rams: readonly string[]; storages: readonly string[] }
> = {
  entry: { rams: ['16GB', '24GB'], storages: ['512GB', '1TB'] },
  flagship: { rams: ['16GB', '32GB'], storages: ['1TB', '2TB'] },
  gaming: { rams: ['16GB', '32GB'], storages: ['1TB', '2TB'] },
  mid: { rams: ['16GB', '24GB'], storages: ['512GB', '1TB'] },
  rugged: { rams: ['16GB', '32GB'], storages: ['1TB', '2TB'] },
};
const LAPTOP_BATTERY_WH: Record<LaptopTier, readonly number[]> = {
  entry: [52, 56, 60, 63],
  flagship: [75, 80, 85, 90],
  gaming: [82, 90, 99],
  mid: [65, 70, 75],
  rugged: [90, 96, 99],
};
const LAPTOP_TIER_COPY: Record<LaptopTier, { label: string; use: string }> = {
  entry: { label: '入门办公本', use: '日常办公与在线学习' },
  flagship: { label: '高性能创作本', use: '专业创作与高强度办公' },
  gaming: { label: '游戏本', use: '高帧游戏与三维创作' },
  mid: { label: '轻薄全能本', use: '移动办公与内容消费' },
  rugged: { label: '加固商务本', use: '户外作业与差旅办公' },
};

function laptopScreen(
  brandKey: BrandKey,
  tier: LaptopTier,
  name: string,
  size: number,
  basePrice: number,
): { panel: string; refreshRate: number; resolution: string } {
  if (tier === 'entry') {
    return {
      panel: 'IPS 雾面屏',
      refreshRate: 60,
      resolution: size >= 15 ? '1920×1080' : '1920×1200',
    };
  }
  if (tier === 'mid') {
    return {
      panel: 'IPS 雾面屏',
      refreshRate: 120,
      resolution: size >= 15.5 ? '2560×1440' : '2560×1600',
    };
  }
  if (tier === 'flagship') {
    const panel =
      brandKey === 'xinglan' || (brandKey === 'yunfan' && name.includes('画屏'))
        ? 'mini-LED 显示屏'
        : 'OLED 显示屏';
    return {
      panel,
      refreshRate: 120,
      resolution: size >= 16 ? '3072×1920' : '2880×1800',
    };
  }
  if (tier === 'gaming') {
    return {
      panel: brandKey === 'xinglan' ? 'mini-LED 显示屏' : 'IPS 雾面屏',
      refreshRate: size >= 17 || basePrice >= 11_000 ? 240 : 165,
      resolution: size >= 17 ? '2560×1440' : '2560×1600',
    };
  }
  return {
    panel: 'IPS 雾面屏',
    refreshRate: 120,
    resolution: size >= 16 ? '2560×1600' : '1920×1200',
  };
}

function laptopGpu(
  brand: BrandDef,
  tier: LaptopTier,
  basePrice: number,
): { model: string; vram: string } {
  const rtx5060 = {
    model: 'NVIDIA GeForce RTX 5060 笔记本电脑 GPU',
    vram: '8GB',
  };
  const rtx5070 = {
    model: 'NVIDIA GeForce RTX 5070 笔记本电脑 GPU',
    vram: '12GB',
  };
  const rtx5080 = {
    model: 'NVIDIA GeForce RTX 5080 笔记本电脑 GPU',
    vram: '16GB',
  };
  if (tier === 'gaming') {
    if (basePrice >= 11_000) {
      return rtx5080;
    }
    if (basePrice >= 8000) {
      return rtx5070;
    }
    return rtx5060;
  }
  if (tier === 'rugged') {
    return basePrice >= 10_000 ? rtx5070 : rtx5060;
  }
  if (tier === 'flagship' && basePrice >= 7000) {
    return rtx5060;
  }
  return { model: brand.integratedGpu, vram: '核显共享显存' };
}

function laptopPorts(
  tier: LaptopTier,
  brand: BrandKey,
  size: number,
  basePrice: number,
): string[] {
  const base = ['USB-C', 'USB-A', 'HDMI 2.1', '3.5mm 音频接口'];
  if (tier === 'entry') {
    return base;
  }
  if (tier === 'mid') {
    const extra = ['Thunderbolt 4'];
    if (brand === 'xinglan' || brand === 'yuanshan' || basePrice >= 4500) {
      return [...base, ...extra];
    }
    return base;
  }
  if (tier === 'flagship') {
    return [
      'Thunderbolt 4',
      'USB-C',
      'USB-A',
      'HDMI 2.1',
      'SD 读卡器',
      '3.5mm 音频接口',
    ];
  }
  if (tier === 'gaming') {
    const ports = [
      'Thunderbolt 4',
      'USB-C',
      'USB-A',
      'HDMI 2.1',
      'RJ45 网口',
      '3.5mm 音频接口',
    ];
    return size >= 17 ? [...ports, 'SD 读卡器'] : ports;
  }
  return [
    'Thunderbolt 4',
    'USB-C',
    'USB-A',
    'HDMI 2.1',
    'RJ45 网口',
    'SD 读卡器',
    '3.5mm 音频接口',
  ];
}

function buildLaptop(
  brand: BrandDef,
  model: LaptopModelSeed,
  spuCode: string,
  sort: number,
): CatalogProduct {
  const [name, tier, basePrice, size] = model;
  const variantConfig = LAPTOP_VARIANTS[tier];
  const colors = pickColors(brand.laptopColors, 2, `${name}:colors`);
  const rams = variantConfig.rams;
  const storages = variantConfig.storages;
  const processor = (() => {
    const processorName = LAPTOP_PROCESSORS[brand.key][tier];
    if (processorName === undefined) {
      throw new Error(`品牌 ${brand.name} 缺少 ${tier} 档位笔记本处理器`);
    }
    return processorName;
  })();
  const screen = laptopScreen(brand.key, tier, name, size, basePrice);
  const gpu = laptopGpu(brand, tier, basePrice);
  const hasDedicatedGpu = gpu.vram !== '核显共享显存';
  const batteryWh = pick(LAPTOP_BATTERY_WH[tier], `${name}:battery`);
  const chargingPower = (() => {
    if (tier === 'entry' || tier === 'rugged') {
      return 65;
    }
    if (tier === 'mid') {
      return brand.key === 'xinglan' || basePrice >= 4500 ? 100 : 65;
    }
    if (tier === 'flagship') {
      return basePrice >= 7000 ? 140 : 100;
    }
    if (basePrice >= 11_000) {
      return 330;
    }
    if (basePrice >= 9000) {
      return 240;
    }
    return 180;
  })();
  const weightBase = (() => {
    if (tier === 'entry') {
      return size >= 15 ? 1.82 : 1.58;
    }
    if (tier === 'mid') {
      if (size <= 13.5) {
        return 1.28;
      }
      if (size <= 14) {
        return 1.38;
      }
      return 1.72;
    }
    if (tier === 'flagship') {
      if (size < 16) {
        return 1.48;
      }
      return hasDedicatedGpu ? 1.95 : 1.85;
    }
    if (tier === 'gaming') {
      return size >= 17 ? 2.72 : 2.36;
    }
    return size >= 16 ? 2.58 : 2.14;
  })();
  const weight = roundTo(
    weightBase + ((hash(`${name}:weight`) % 5) - 2) * 0.02,
    2,
  );
  const memoryType = (() => {
    if (tier === 'entry' || tier === 'gaming' || tier === 'rugged') {
      return 'DDR5';
    }
    if (tier === 'mid') {
      return size <= 14 ? 'LPDDR5X' : 'DDR5';
    }
    return 'LPDDR5X';
  })();
  const storageType = (() => {
    if (tier === 'entry') {
      return 'NVMe SSD';
    }
    if (tier === 'mid' || tier === 'rugged') {
      return 'PCIe 4.0 SSD';
    }
    if (tier === 'flagship') {
      return brand.key === 'xinglan' ? 'PCIe 5.0 SSD' : 'PCIe 4.0 SSD';
    }
    return basePrice >= 11_000 ? 'PCIe 5.0 SSD' : 'PCIe 4.0 SSD';
  })();
  const bodyMaterial = (() => {
    if (tier === 'entry') {
      return '复合材质';
    }
    if (tier === 'flagship' && brand.key === 'xinglan') {
      return '钛金属中框';
    }
    if (tier === 'flagship' && brand.key === 'yuanshan') {
      return '碳纤维机身';
    }
    if (tier === 'rugged') {
      return '镁铝合金机身';
    }
    return '航空铝合金中框';
  })();
  const coolingSystem = (() => {
    if (tier === 'entry') {
      return '单风扇双热管';
    }
    if (tier === 'mid') {
      return '双风扇双热管';
    }
    if (tier === 'flagship') {
      return size >= 16 ? '双风扇三热管' : '真空腔均热板';
    }
    if (tier === 'gaming') {
      return basePrice >= 11_000 ? '三风扇五热管' : '双风扇三热管';
    }
    return '双风扇三热管';
  })();
  const speakerCount = (() => {
    if (tier === 'entry' || tier === 'rugged') {
      return 2;
    }
    if (tier === 'gaming') {
      return 4;
    }
    if (tier === 'mid' || tier === 'flagship') {
      return size >= 16 ? 4 : 2;
    }
    return 2;
  })();
  const ports = laptopPorts(tier, brand.key, size, basePrice);
  const fingerprintUnlock =
    tier === 'entry' ? hash(`${name}:fingerprint`) % 2 === 0 : true;
  const backlitKeyboard = tier !== 'entry' || basePrice >= 3000;
  const touchscreenSupport =
    tier === 'flagship' &&
    (brand.key === 'xinglan' ||
      (brand.key === 'yunfan' && name.includes('画屏')));
  const operatingSystem = (() => {
    if (brand.key === 'xinglan') {
      return '星澜 OS 桌面版 3.0';
    }
    if (brand.key === 'yuanshan' || basePrice >= 9000) {
      return 'Windows 11 专业版';
    }
    return 'Windows 11 家庭版';
  })();

  const variants: ProductVariantDimension[] = [
    makeVariant('device_color', colors),
    makeVariant('ram_capacity', rams),
    makeVariant('storage_capacity', storages),
  ];
  const attributes: RawAttribute[] = [
    freeNumber('screen_size', size),
    presetSingle('screen_type', screen.panel),
    freeText('screen_resolution', screen.resolution),
    freeNumber('refresh_rate', screen.refreshRate),
    freeText('processor', processor),
    freeText('gpu_model', gpu.model),
    presetSingle('vram', gpu.vram),
    presetSingle('memory_type', memoryType),
    presetSingle('storage_type', storageType),
    freeNumber('battery_capacity_wh', batteryWh),
    freeNumber('charging_power', chargingPower),
    freeNumber('body_weight_kg', weight),
    presetSingle('body_material', bodyMaterial),
    presetSingle('cooling_system', coolingSystem),
    freeNumber('speaker_count', speakerCount),
    presetMulti('ports', ports),
    freeBool('fingerprint_unlock', fingerprintUnlock),
    freeBool('backlit_keyboard', backlitKeyboard),
    freeBool('touchscreen_support', touchscreenSupport),
    presetSingle('operating_system', operatingSystem),
  ];
  const subtitle = `${size} 英寸 ${screen.resolution} ${screen.refreshRate}Hz ${screen.panel} · ${processor} · ${batteryWh}Wh ${chargingPower}W 快充 · ${weight}kg`;
  const tierCopy = LAPTOP_TIER_COPY[tier];
  const features: string[] = [];
  if (backlitKeyboard) {
    features.push('背光键盘');
  }
  if (fingerprintUnlock) {
    features.push('指纹识别');
  }
  if (touchscreenSupport) {
    features.push('触控屏');
  }
  const featureCopy =
    features.length > 0 ? `，并配备${features.join('、')}` : '';
  const description =
    `「${name}」是一款面向${tierCopy.use}的 ${size} 英寸${tierCopy.label}，采用 ${screen.resolution} ${screen.refreshRate}Hz ${screen.panel}，` +
    `搭载${processor} 处理器，${hasDedicatedGpu ? `搭配 ${gpu.model}` : `采用${gpu.model} 集成显卡`}。` +
    `配备 ${memoryType} 内存与 ${storageType}，内置 ${batteryWh}Wh 电池并支持 ${chargingPower}W 快充，机身重量约 ${weight}kg，` +
    `提供 ${ports.length} 类常用接口${featureCopy}。`;
  const skus = buildSkus({
    basePrice,
    categoryKey: 'laptop',
    spuCode,
    variants,
  });
  return finishProduct({
    attributes,
    brand,
    categoryKey: 'laptop',
    description,
    name,
    skus,
    sort,
    spuCode,
    subtitle,
    variants,
  });
}

function summarize(products: readonly CatalogProduct[]): CatalogSummary {
  const categoryRows: CategorySummary[] = CATEGORY_DEFS.map((category) => {
    const items = products.filter((item) => item.categoryKey === category.key);
    const prices = items.flatMap((item) => [item.minPrice, item.maxPrice]);
    return {
      key: category.key,
      maxPrice: prices.length > 0 ? Math.max(...prices) : 0,
      minPrice: prices.length > 0 ? Math.min(...prices) : 0,
      name: category.name,
      products: items.length,
      skus: items.reduce((total, item) => total + item.skuCount, 0),
      totalStock: items.reduce((total, item) => total + item.totalStock, 0),
    };
  });
  const brandRows: BrandSummary[] = BRAND_DEFS.map((brand) => {
    const items = products.filter((item) => item.brandKey === brand.key);
    const prices = items.flatMap((item) => [item.minPrice, item.maxPrice]);
    return {
      key: brand.key,
      maxPrice: prices.length > 0 ? Math.max(...prices) : 0,
      minPrice: prices.length > 0 ? Math.min(...prices) : 0,
      name: brand.name,
      products: items.length,
      skus: items.reduce((total, item) => total + item.skuCount, 0),
    };
  });
  return {
    brands: brandRows,
    categories: categoryRows,
    maxPrice: Math.max(...products.map((item) => item.maxPrice)),
    minPrice: Math.min(...products.map((item) => item.minPrice)),
    totalProducts: products.length,
    totalSkus: products.reduce((total, item) => total + item.skuCount, 0),
    totalStock: products.reduce((total, item) => total + item.totalStock, 0),
  };
}

export function generateCatalog(): CatalogDataset {
  const products: CatalogProduct[] = [];
  let sort = 0;
  let phoneSequence = 0;
  for (const brand of BRAND_DEFS) {
    for (const model of PHONE_MODEL_SEEDS[brand.key]) {
      phoneSequence += 1;
      sort += 1;
      products.push(
        buildPhone(
          brand,
          model,
          `DEV-PH-${String(phoneSequence).padStart(3, '0')}`,
          sort,
        ),
      );
    }
  }
  let tabletSequence = 0;
  for (const brand of BRAND_DEFS) {
    for (const model of TABLET_MODEL_SEEDS[brand.key]) {
      tabletSequence += 1;
      sort += 1;
      products.push(
        buildTablet(
          brand,
          model,
          `DEV-TB-${String(tabletSequence).padStart(3, '0')}`,
          sort,
        ),
      );
    }
  }
  let laptopSequence = 0;
  for (const brand of BRAND_DEFS) {
    for (const model of LAPTOP_MODEL_SEEDS[brand.key]) {
      laptopSequence += 1;
      sort += 1;
      products.push(
        buildLaptop(
          brand,
          model,
          `DEV-LT-${String(laptopSequence).padStart(3, '0')}`,
          sort,
        ),
      );
    }
  }
  return { products, summary: summarize(products) };
}

function specKey(specs: readonly [string, string][]): string {
  return specs
    .toSorted(([left], [right]) => left.localeCompare(right))
    .map(([key, value]) => `${key}=${value}`)
    .join('|');
}

export function validateCatalog(dataset: CatalogDataset): string[] {
  const errors: string[] = [];
  const expectedCounts: Record<CategoryKey, number> = {
    laptop: 30,
    phone: 40,
    tablet: 30,
  };
  const expectedTotal = 100;
  if (dataset.products.length !== expectedTotal) {
    errors.push(
      `商品总数应为 ${expectedTotal}，实际 ${dataset.products.length}`,
    );
  }
  for (const [categoryKey, expected] of Object.entries(expectedCounts) as [
    CategoryKey,
    number,
  ][]) {
    const actual = dataset.products.filter(
      (item) => item.categoryKey === categoryKey,
    ).length;
    if (actual !== expected) {
      errors.push(`${categoryKey} 商品数应为 ${expected}，实际 ${actual}`);
    }
  }

  const seenSpuCodes = new Set<string>();
  const seenSlugs = new Set<string>();
  const seenNames = new Set<string>();
  const seenSkuCodes = new Set<string>();

  for (const product of dataset.products) {
    const prefix = `${product.spuCode} ${product.name}`;
    if (seenSpuCodes.has(product.spuCode)) {
      errors.push(`${prefix}：SPU 编码重复`);
    }
    seenSpuCodes.add(product.spuCode);
    if (seenSlugs.has(product.slug)) {
      errors.push(`${prefix}：slug 重复`);
    }
    seenSlugs.add(product.slug);
    if (seenNames.has(product.name)) {
      errors.push(`${prefix}：商品名称重复`);
    }
    seenNames.add(product.name);
    if (
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(product.slug) ||
      product.slug.length > 128
    ) {
      errors.push(`${prefix}：slug 格式不合法（${product.slug}）`);
    }
    if (product.name.length > 128 || product.subtitle.length > 255) {
      errors.push(`${prefix}：名称或副标题超长`);
    }
    if (
      product.description.length === 0 ||
      product.description.length > 10_000
    ) {
      errors.push(`${prefix}：商品描述为空或超长`);
    }
    if (!product.detailHtml.includes('<h3>核心参数</h3>')) {
      errors.push(`${prefix}：详情富文本缺少核心参数`);
    }
    if (
      product.detailHtml.length === 0 ||
      product.detailHtml.length > 500_000
    ) {
      errors.push(`${prefix}：详情富文本为空或超长`);
    }
    if (/<(?:img|script|style|iframe)\b/i.test(product.detailHtml)) {
      errors.push(`${prefix}：详情富文本包含不允许的标签`);
    }

    const category = getCategoryDef(product.categoryKey);
    const expectedSpuCodes = new Set(
      category.template
        .filter((binding) => !binding.isVariantSpec)
        .map((binding) => binding.code),
    );
    const expectedVariantCodes = new Set(
      category.template
        .filter((binding) => binding.isVariantSpec)
        .map((binding) => binding.code),
    );
    const actualSpuCodes = new Set(
      product.attributes.map((attribute) => attribute.code),
    );
    for (const code of expectedSpuCodes) {
      if (!actualSpuCodes.has(code)) {
        errors.push(`${prefix}：缺少商品属性 ${code}`);
      }
    }
    for (const code of actualSpuCodes) {
      if (!expectedSpuCodes.has(code)) {
        errors.push(`${prefix}：出现模板外商品属性 ${code}`);
      }
    }
    for (const attribute of product.attributes) {
      const def = getAttributeDef(attribute.code);
      if (attribute.values.length === 0) {
        errors.push(`${prefix}：属性 ${attribute.name} 没有值`);
      }
      if (def.inputType !== 'multi_enum' && attribute.values.length !== 1) {
        errors.push(`${prefix}：属性 ${attribute.name} 值数量应不超过 1`);
      }
      for (const value of attribute.values) {
        if (
          def.valueSource === 'preset' &&
          !def.values.includes(value.valueText)
        ) {
          errors.push(
            `${prefix}：属性 ${attribute.name} 的值不合法：${value.valueText}`,
          );
        }
        if (
          def.inputType === 'number' &&
          typeof value.numericValue !== 'number'
        ) {
          errors.push(
            `${prefix}：数值属性 ${attribute.name} 缺少 numericValue`,
          );
        }
      }
    }

    const variantByCode = new Map(
      product.variants.map((variant) => [variant.code, variant]),
    );
    if (variantByCode.size !== expectedVariantCodes.size) {
      errors.push(`${prefix}：规格维度数量与模板不一致`);
    }
    for (const code of expectedVariantCodes) {
      const variant = variantByCode.get(code);
      if (!variant) {
        errors.push(`${prefix}：缺少规格维度 ${code}`);
      } else if (variant.values.length === 0) {
        errors.push(`${prefix}：规格维度 ${variant.name} 没有可选值`);
      }
    }
    for (const code of variantByCode.keys()) {
      if (!expectedVariantCodes.has(code)) {
        errors.push(`${prefix}：出现模板外规格维度 ${code}`);
      }
    }

    const seenSpecs = new Set<string>();
    let calculatedMin = Number.POSITIVE_INFINITY;
    let calculatedMax = Number.NEGATIVE_INFINITY;
    let calculatedStock = 0;
    for (const sku of product.skus) {
      if (seenSkuCodes.has(sku.skuCode)) {
        errors.push(`${prefix}：SKU 编码重复 ${sku.skuCode}`);
      }
      seenSkuCodes.add(sku.skuCode);
      if (
        sku.skuCode.length > 64 ||
        sku.name.length === 0 ||
        sku.name.length > 128
      ) {
        errors.push(`${prefix}：SKU ${sku.skuCode} 编码或名称不合法`);
      }
      if (
        !Number.isFinite(sku.price) ||
        sku.price < 0 ||
        !Number.isFinite(sku.marketPrice)
      ) {
        errors.push(`${prefix}：SKU ${sku.skuCode} 价格不合法`);
      }
      if (
        !Number.isFinite(sku.costPrice) ||
        sku.marketPrice < sku.price ||
        sku.costPrice < 0 ||
        sku.costPrice >= sku.price
      ) {
        errors.push(`${prefix}：SKU ${sku.skuCode} 市场价或成本价不合理`);
      }
      if (!Number.isInteger(sku.stock) || sku.stock < 0) {
        errors.push(`${prefix}：SKU ${sku.skuCode} 库存不合法`);
      }
      const specCodes = Object.keys(sku.specs).toSorted();
      const expected = [...expectedVariantCodes].toSorted();
      if (specCodes.join('|') !== expected.join('|')) {
        errors.push(`${prefix}：SKU ${sku.skuCode} 规格维度不完整`);
      }
      for (const [code, value] of Object.entries(sku.specs)) {
        const allowed = variantByCode.get(code)?.values ?? [];
        if (!allowed.includes(value)) {
          errors.push(
            `${prefix}：SKU ${sku.skuCode} 的 ${code} 值不在可选范围：${value}`,
          );
        }
      }
      const key = specKey(Object.entries(sku.specs));
      if (seenSpecs.has(key)) {
        errors.push(`${prefix}：SKU 规格组合重复 ${key}`);
      }
      seenSpecs.add(key);
      calculatedMin = Math.min(calculatedMin, sku.price);
      calculatedMax = Math.max(calculatedMax, sku.price);
      calculatedStock += sku.stock;
    }
    const expectedSkuCount = product.variants.reduce(
      (total, variant) => total * variant.values.length,
      1,
    );
    if (product.skus.length !== expectedSkuCount) {
      errors.push(
        `${prefix}：SKU 数量应为 ${expectedSkuCount}，实际 ${product.skus.length}`,
      );
    }
    if (product.skuCount !== product.skus.length) {
      errors.push(`${prefix}：skuCount 与 SKU 数量不一致`);
    }
    if (
      product.minPrice !== calculatedMin ||
      product.maxPrice !== calculatedMax
    ) {
      errors.push(`${prefix}：价格区间与 SKU 不一致`);
    }
    if (product.totalStock !== calculatedStock) {
      errors.push(`${prefix}：总库存与 SKU 之和不一致`);
    }
  }
  if (dataset.summary.totalProducts !== dataset.products.length) {
    errors.push('summary.totalProducts 与商品数量不一致');
  }
  if (
    dataset.summary.totalSkus !==
    dataset.products.reduce((total, item) => total + item.skuCount, 0)
  ) {
    errors.push('summary.totalSkus 与 SKU 总数不一致');
  }
  return errors;
}

export function assertCatalogValid(dataset: CatalogDataset): void {
  const errors = validateCatalog(dataset);
  if (errors.length > 0) {
    throw new Error(`商品数据校验失败：\n- ${errors.join('\n- ')}`);
  }
}
