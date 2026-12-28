# 数码商品演示数据（100 条）

> 品牌、型号、价格与参数均为虚构的商城功能演示数据，不代表真实在售商品。

## 数据摘要

- 商品：100 条（手机 40、平板电脑 30、笔记本电脑 30），全部为在售商品。
- SKU：1,014 个；库存合计：90,097 件。
- 售价区间：¥999 – ¥16,599，币种为人民币（CNY）。
- 品牌：6 个；叶子类目：3 个；业务属性：37 个。

| 分类 | 商品数 | SKU 数 | 最低价（元） | 最高价（元） | 总库存 |
| --- | ---: | ---: | ---: | ---: | ---: |
| 手机 | 40 | 358 | 1099 | 11999 | 33,548 |
| 平板电脑 | 30 | 416 | 999 | 7299 | 36,359 |
| 笔记本电脑 | 30 | 240 | 2699 | 16599 | 20,190 |
| **合计** | **100** | **1,014** | **999** | **16599** | **90,097** |

| 品牌 | 商品数 | SKU 数 | 最低价（元） | 最高价（元） |
| --- | ---: | ---: | ---: | ---: |
| 星澜 | 17 | 182 | 2699 | 15599 |
| 青禾 | 18 | 168 | 1099 | 11099 |
| 远山 | 17 | 180 | 1899 | 15599 |
| 极昼 | 16 | 162 | 2599 | 16599 |
| 云帆 | 16 | 166 | 1399 | 11599 |
| 松间 | 16 | 156 | 999 | 6299 |

## 文件说明

- [`products.json`](./products.json)：完整数据，含商品、规格维度、普通参数、SKU、价格库存、`detailHtml` 和属性字典。
- [`products.csv`](./products.csv)：100 行商品宽表，主键为 SPU 编码；规格选项与全部普通参数按列展开，可直接用表格软件筛选。`NFC`、`无线充电` 等布尔的“支持/不支持”为展示值。
- [`product-parameters.csv`](./product-parameters.csv)：商品 × 参数长表（含规格维度），适合透视表、检索或导入参数中心。
- [`product-skus.csv`](./product-skus.csv)：全部 SKU 的编码、规格组合、售价、市场价、成本价与库存。
- [`README.md`](./README.md)：本说明。

### 字段约定

- `attributes[].value` 为展示值；`numericValue` 仅数值属性有值，`unit` 为原始单位。多选属性（如 `ports`）在 JSON 的 `value` 中用顿号连接，在 `products.csv` 的对应单列中展示。
- `variants` 的键与 `skus[].specs` 的键均为属性编码（见属性字典）；`variants` 的数组顺序即 SKU 规格组合顺序。
- 所有价格以人民币元计，JSON 中为整数金额，CSV 中保留两位小数；`price` 为实际售价，`marketPrice` 为划线价，`costPrice` 为演示成本价。
- 商品没有配置图片（`images` 为空），`detailHtml` 为纯文字富文本；数据库存储时由服务端写入并经过白名单清洗。

## 类目属性模板

| 分类 | 父级 | 规格维度（SKU） | 普通参数 |
| --- | --- | --- | --- |
| 手机 | 数码 | 机身颜色、运行内存、存储容量 | 屏幕尺寸、屏幕类型、屏幕分辨率、屏幕刷新率、处理器型号、电池容量、充电功率、后置主摄像素、前置摄像素、机身重量、机身材质、内存类型、存储类型、网络制式、SIM卡类型、防护等级、解锁方式、操作系统、NFC、无线充电、卫星通信 |
| 平板电脑 | 数码 | 机身颜色、运行内存、存储容量、网络版本 | 屏幕尺寸、屏幕类型、屏幕分辨率、屏幕刷新率、处理器型号、电池容量、充电功率、后置主摄像素、前置摄像素、扬声器数量、机身重量、机身材质、内存类型、存储类型、解锁方式、操作系统、支持手写笔、支持外接键盘、NFC |
| 笔记本电脑 | 数码 | 机身颜色、运行内存、存储容量 | 屏幕尺寸、屏幕类型、屏幕分辨率、屏幕刷新率、处理器型号、显卡型号、显存容量、内存类型、存储类型、电池容量、充电功率、机身重量、机身材质、散热系统、扬声器数量、接口配置、指纹识别、背光键盘、触控屏、操作系统 |

手机规格维度为机身颜色、运行内存、存储容量；平板电脑增加网络版本（Wi-Fi 版 / 5G 版）；笔记本电脑为机身颜色、运行内存、存储容量。手机与平板电脑自动包含 5G/4G、防护等级、解锁方式等参数，笔记本自动包含显卡、屏幕、电池、接口等参数。

## 属性字典

| 编码 | 名称 | 类型 | 值来源 | 单位 | 预设值 |
| --- | --- | --- | --- | --- | --- |
| `device_color` | 机身颜色 | 单选 | 预设值 | — | 月岩白、曜石黑、星河蓝、晨雾紫、松林绿、砂砾金、云雾灰、珊瑚橙、冰川银、樱花粉、钛空灰 |
| `ram_capacity` | 运行内存 | 单选 | 预设值 | — | 8GB、12GB、16GB、24GB、32GB、64GB |
| `storage_capacity` | 存储容量 | 单选 | 预设值 | — | 128GB、256GB、512GB、1TB、2TB |
| `network_version` | 网络版本 | 单选 | 预设值 | — | Wi-Fi版、5G版 |
| `screen_size` | 屏幕尺寸 | 数值 | 自由填写 | 英寸 | — |
| `screen_type` | 屏幕类型 | 单选 | 预设值 | — | LCD 直屏、OLED 直屏、AMOLED 直屏、AMOLED 曲面屏、LTPO OLED 直屏、LTPO OLED 折叠屏、IPS 雾面屏、OLED 显示屏、mini-LED 显示屏 |
| `screen_resolution` | 屏幕分辨率 | 文本 | 自由填写 | — | — |
| `refresh_rate` | 屏幕刷新率 | 数值 | 自由填写 | Hz | — |
| `processor` | 处理器型号 | 文本 | 自由填写 | — | — |
| `battery_capacity` | 电池容量 | 数值 | 自由填写 | mAh | — |
| `charging_power` | 充电功率 | 数值 | 自由填写 | W | — |
| `rear_main_camera` | 后置主摄像素 | 数值 | 自由填写 | 万像素 | — |
| `front_camera` | 前置摄像素 | 数值 | 自由填写 | 万像素 | — |
| `body_weight` | 机身重量 | 数值 | 自由填写 | g | — |
| `body_material` | 机身材质 | 单选 | 预设值 | — | 钛金属中框、航空铝合金中框、铝合金中框、镁铝合金机身、碳纤维机身、AG玻璃后盖、素皮后盖、复合材质 |
| `memory_type` | 内存类型 | 单选 | 预设值 | — | LPDDR5X、LPDDR5、DDR5 |
| `storage_type` | 存储类型 | 单选 | 预设值 | — | UFS 4.1、UFS 4.0、UFS 3.1、PCIe 5.0 SSD、PCIe 4.0 SSD、NVMe SSD |
| `network_type` | 网络制式 | 单选 | 预设值 | — | 5G全网通、4G全网通 |
| `sim_support` | SIM卡类型 | 单选 | 预设值 | — | 双Nano-SIM、双Nano-SIM+eSIM、Nano-SIM+eSIM |
| `protection_grade` | 防护等级 | 单选 | 预设值 | — | IP69K、IP69、IP68、IP64 |
| `unlock_method` | 解锁方式 | 单选 | 预设值 | — | 屏下指纹+人脸识别、屏下指纹、3D人脸识别、侧边指纹+人脸识别、侧边指纹、人脸识别 |
| `operating_system` | 操作系统 | 单选 | 预设值 | — | 星澜 OS 3.0、星澜 OS 桌面版 3.0、青禾 OS 2.0、远山 OS 4.0、极昼 OS 1.0、云帆 OS 2.0、松间 OS 1.0、Windows 11 家庭版、Windows 11 专业版 |
| `nfc` | NFC | 布尔 | 自由填写 | — | — |
| `wireless_charging` | 无线充电 | 布尔 | 自由填写 | — | — |
| `satellite_call` | 卫星通信 | 布尔 | 自由填写 | — | — |
| `speaker_count` | 扬声器数量 | 数值 | 自由填写 | 个 | — |
| `stylus_support` | 支持手写笔 | 布尔 | 自由填写 | — | — |
| `keyboard_support` | 支持外接键盘 | 布尔 | 自由填写 | — | — |
| `gpu_model` | 显卡型号 | 文本 | 自由填写 | — | — |
| `vram` | 显存容量 | 单选 | 预设值 | — | 核显共享显存、8GB、12GB、16GB |
| `battery_capacity_wh` | 电池容量 | 数值 | 自由填写 | Wh | — |
| `body_weight_kg` | 机身重量 | 数值 | 自由填写 | kg | — |
| `cooling_system` | 散热系统 | 单选 | 预设值 | — | 三风扇五热管、双风扇三热管、双风扇双热管、真空腔均热板、单风扇双热管、被动散热 |
| `ports` | 接口配置 | 多选 | 预设值 | — | USB-C、Thunderbolt 4、USB-A、HDMI 2.1、3.5mm 音频接口、SD 读卡器、RJ45 网口 |
| `fingerprint_unlock` | 指纹识别 | 布尔 | 自由填写 | — | — |
| `backlit_keyboard` | 背光键盘 | 布尔 | 自由填写 | — | — |
| `touchscreen_support` | 触控屏 | 布尔 | 自由填写 | — | — |

## 复现与导入

数据生成器位于 `apps/server/src/scripts/device-catalog/generator.ts`，导入脚本为 `apps/server/src/scripts/seed-device-catalog.ts`。生成过程不使用随机数，重复运行得到相同商品与 SKU。

```bash
# 仅本地校验数据，不写文件、不访问 API
pnpm_config_pm_on_fail=ignore pnpm -F @vben/server data:devices:check

# 仅重新生成 JSON / CSV / README
pnpm_config_pm_on_fail=ignore pnpm -F @vben/server data:devices:export

# 生成文件并通过后台 API 幂等导入（需要服务端已启动，.env 中配置管理员账号）
pnpm_config_pm_on_fail=ignore pnpm -F @vben/server data:devices
```

导入模式会读取 `SEED_ADMIN_USERNAME` / `SEED_ADMIN_PASSWORD` 登录后台 API，默认请求 `http://127.0.0.1:${PORT}/api`（`PORT` 默认 8080），也可通过 `DEVICE_SEED_API_BASE` 覆盖 API 根地址。重复执行时，已有品牌、类目、属性、模板与同 SPU 编码的商品会复用/跳过；如已有同 SPU 编码但名称不同会明确报错，不会覆盖或删除数据。

## 说明

- 六个品牌（星澜、青禾、远山、极昼、云帆、松间）、型号、价格与参数均为本数据集虚构，用于商城后台、属性筛选与搜索联调；不对应真实在售商品。
- 每条商品均通过商城后台 API 校验后创建，自动写入搜索 outbox；服务端搜索 worker 运行时会同步到 Meilisearch。
- 图片没有自动生成，如后续需要主图，请在后台编辑商品时上传。

