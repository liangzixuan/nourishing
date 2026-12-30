# Cronometer 深度调研与 Nourishing 产品需求文档（PRD）

> [!NOTE]
> 本文档基于 Exa 语义检索（覆盖 110 份网页与社区一手反馈）与 Firecrawl 网页抓取（精读 `support.cronometer.com` 与 `cronometer.com` 37 篇官方产品手册及 2025–2026 版本发布说明）编写，以 Cronometer 2026 年底线上版本（移动端 v4.53–v4.60、Web 端同期基线）为参照，完整定义个人营养与代谢追踪系统的产品需求，并明确 Nourishing 的复刻边界与体验指标。

## 1. 产品定位与范围边界

普通饮食记录工具大多只关心“今天吃了多少千卡、三大宏量营养素占多少比例”，底层依赖用户众包词条，普遍缺失微量元素含量，甚至存在热量与克重自相矛盾的脏数据。Cronometer 的核心价值在于**实验室级微量营养素精度**与**透明的数据完整度量化**：系统追踪多达 **95 项营养素与活性化合物**（[Tracked Nutrients](https://support.cronometer.com/hc/en-us/articles/56592706002836-What-nutrients-does-Cronometer-track)），整合 **11 个实验室测定与受控商业标签数据库**（共 110 万+ 词条，[Data Sources](https://support.cronometer.com/hc/en-us/articles/55829140616212-Data-Sources)），并通过数据置信度（Data Confidence）告诉用户“某项微量元素偏低，究竟是真没吃够，还是今天扫的包装食品标签根本没测这一项”（[Data Confidence Scores](https://support.cronometer.com/hc/en-us/articles/55834809289620-Data-Confidence-Scores)）。

Nourishing 的产品目标是面向个人用户的**全功能、免费、离线优先 PWA 复刻版**：直接内置 Cronometer Basic（免费版）与 Cronometer Gold（\$10.99/月 或 \$59.99/年，[Cronometer Gold](https://cronometer.com/gold/)）的全部核心营养追踪、目标规划、多模态录入与深度分析能力，同时主动剔除第三方穿戴设备连接、广告变现、订阅付费墙与裂变营销模块。

| 能力域 | Cronometer Basic（免费版） | Cronometer Gold（付费个人版） | Cronometer Pro（临床机构版） | Nourishing 目标范围 |
| :--- | :--- | :--- | :--- | :--- |
| 食物库与营养深度 | 11 大数据源、110 万+ 食物、最高 95 项营养素、无限条码扫描 | 与免费版相同 | 与免费版相同 | **全量纳入**（核心实验室库 + 品牌条码库 + 数据完整度） |
| 自定义库与导入 | 手动建自定义食物、食谱（含熟重换算）、餐食（含原地拆解） | 新增网页/文本食谱导入器、好友间共享食物与食谱 | 医患间下发食谱与餐单 | **纳入个人能力**（含网页/文本食谱导入；剔除跨账号好友共享） |
| 多模态 AI 录入 | 不支持 | AI 拍照记饮食（Photo Log）、AI 语音/自然语言记饮食（Voice Log） | 客户端享 Gold 权限 | **全量纳入**（拍照识别 + 语音/文本自然语言解析） |
| 日记组织与自动化 | 最多 8 个餐组、组小计、跨日复制粘贴、标记当日完成、连续打卡（Streaks） | 新增条目时间戳（12h/24h）、自定义右侧营养摘要列、周期重复条目（Repeat Items） | 饮食失调隐藏热量/特定指标模式 | **全量纳入**（含时间戳、自定义摘要列、Repeat Items；剔除临床受限视图） |
| 代谢与目标引擎 | BMR、16 小时活动抵扣、食物热效应（TEF）、体重目标、比例/固定/生酮计算器、净碳水四项扣减、自定义微量目标 | 新增宏量排程器（Macro Scheduler 周模板 + 单日临时目标覆盖） | 营养师代设客户目标 | **全量纳入**（含 Macro Scheduler 与单日覆盖） |
| 生物指标、水与断食 | 50 项内置生物指标、MET 运动库、带图笔记、固定杯量饮水组件 | 新增自定义生物指标、自定义水杯容量、间歇性断食计时与排程 | 查看客户体征面板 | **全量纳入**（含自定义生物指标、自定义水杯、断食排程与历史） |
| 评分、比例与推荐 | 仅开放 `All Targets` 总评分；报表限近 7 天；仅 2 张基础图表 | 全部 17 项营养评分、营养平衡仪表盘（5 默认 + 自定义）、任意历史区间报表、打印报告、双轴自定义图表、CGM 血糖图、Oracle 营养检索、智能凑餐建议（Suggest Food）、Crono Coach | 24 小时膳食回顾 EMR 导出、端到端医患私信、HIPAA BAA | **全量纳入**（全套评分、平衡表、长周期报表、打印、自定义图表、CGM、Oracle、凑餐建议、Nourishing Coach） |
| 穿戴连接与商业化 | 含横幅与全屏插屏广告；开放 Apple Health、Health Connect、Garmin、Oura、Dexcom 等同步 | 去广告；开放伙伴硬件折扣与 `Refer a Friend` 邀请返利 | \$39.99/月起多席位管理与机构品牌定制 | **明确剔除**（零广告、零付费墙、不接 `Connect Apps & Devices`、不设邀请裂变与临床多租户） |

---

## 2. Cronometer 真实用户痛点与 Nourishing 体验红线

综合 2024–2026 年官方论坛、Reddit `r/cronometer` 与应用商店反馈，Cronometer 在工程与交互上存在五类高频痛点，Nourishing 必须在产品需求层将其转化为硬性体验红线：

1. **彻底无离线能力导致断网即瘫痪**：受限于部分商业数据库授权协议，Cronometer 不在端侧缓存食物库与写队列（[Offline Discussion](https://forums.cronometer.com/discussion/7001/cronometer-app-for-iphone-offline)）。用户在地铁、地下健身房、飞行途中或海外弱网环境下打开应用，只会看到空白列表、无限转圈甚至被迫退回登录页；2026 年 4 月 2–6 日及 9 月下旬服务端搜索故障期间，全球移动端用户无法记录任何饮食。
   - **Nourishing 红线**：采用账号隔离的本地优先（Local-First）架构。已登录设备在完全断网或重启后，仍须打开同一套日记界面，支持浏览历史日记、基于本地快照检索常用/基础食物、完成增删改查并持久化至本地写队列（Outbox），待网络恢复后后台静默幂等同步。
2. **同步网络请求阻塞 UI**：在 Cronometer 中切换日期、勾选设置开关、拆解餐食或修改账户信息时，界面常被灰色遮罩或 `Saving...` 锁死 4–26 秒（[Lag & Hangs](https://forums.cronometer.com/discussion/2134/bug-lag-hangs)）。
   - **Nourishing 红线**：一切常规 CRUD 与设置开关必须在本地立即生效并刷新视图（交互响应 `< 50ms`），禁止用全屏等待或底部多余的“已保存”弹窗打断操作；仅实时 AI 识别、外部网页食谱抓取与未缓存长尾词条检索允许展示异步加载态。后台冲突由版本重试与确定性回退自动收敛，日常使用中不得向用户弹出技术性冲突解决对话框。
3. **条码包装食品的微量元素盲区**：用户扫描条码录入的 `Nutritionix` 或 `CRDB` 食品通常只含包装强制披露的 10–18 项指标，未披露的镁、锌、叶酸、氨基酸在每日求和中按 `0` 处理，极易误导用户以为自己严重缺乏微量元素（[Data Confidence Scores](https://support.cronometer.com/hc/en-us/articles/55834809289620-Data-Confidence-Scores)）。
   - **Nourishing 红线**：必须在食物详情、营养报表与评分弹窗中显式区分“实测为 0”与“数据源未测定（Null / Missing）”，醒目展示数据源层级图标与覆盖率/数据置信度指标。
4. **搜索排序退化与通用全食物被淹没**：用户输入 `banana` 时，大量冠名品牌加工品（如香蕉面包、香蕉冰淇淋）排在实验室测定的生香蕉之前。
   - **Nourishing 红线**：默认搜索排序必须优先保证实验室基础全食物（NCCDB / USDA SR & Foundation 级）与精确前缀/词干匹配的权重高于长尾商业品牌词条，并允许按数据源与分类一键过滤。
5. **跨端缓存陈旧与午夜时区漂移**：桌面端记完饮食后手机端不下拉刷新就不显示，深夜记录易因 UTC 与本地时区混用落入次日。
   - **Nourishing 红线**：所有日期归属、断食排程与提醒触发严格绑定用户设定的 IANA 时区墙上时间（Wall Time）；页面采用“本地缓存秒开 + 后台静默校验刷新（Stale-While-Revalidate，超过 30 秒且无打开编辑器时无感热更新）”，同时在 Dashboard 等视图保留下拉手动刷新手势。

---

## 3. 信息架构与全局导航

应用以移动端单手操作体验为主轴，同时自适应平板与桌面视口。底部固定四主栏导航与中央高亮 `+` 快捷记录入口，顶部保持固定日期栏或子页面标题栏（[Mobile Diary Overview](https://support.cronometer.com/hc/en-us/articles/360018593112-Mobile-Diary-Overview)）。

```mermaid
flowchart TD
    Shell["Nourishing 应用主壳 (固定底栏 + 左右边缘瞬时返回)"]
    Shell --> Diary["1. Diary (每日日记)"]
    Shell --> Plus["+ 快捷记录面板 (可拖拽排序)"]
    Shell --> Discover["2. Discover (洞察与趋势)"]
    Shell --> Foods["3. Foods (食物与规划库)"]
    Shell --> More["4. More (目标与系统设置)"]

    Diary --> DHeader["日期切换栏 + 日历标记弹窗 + 标记当日完成 + 日记菜单"]
    Diary --> DBanner["顶部三页滑动摘要: 能量三环 / 宏量进度 / 重点营养素 & 营养评分"]
    Diary --> DWater["可折叠饮水追踪组件 (杯数增减 + 自定义水量 + 总水分目标条)"]
    Diary --> DGroups["最多 8 个餐组: 食物 / 运动 / 生物指标 / 带图笔记 + 左滑删除 / 右滑菜单"]

    Plus --> PActions["Add Food / Scan Barcode / Photo Log / Text-Voice Log / Add Biometric / Add Exercise / Add Note / New Fast / Suggest Food"]

    Discover --> DiscDash["Dashboard: 能量历史 / 体重目标与变化 / Nourishing Coach / Fasting / Streaks / Sleep / 置顶图表"]
    Discover --> DiscCharts["Charts: 默认能量与单指标图 / 预设健康图 / CGM 连续血糖图 / 双轴自定义图表"]
    Discover --> DiscReport["Report: 多日营养均值报表 / 营养素贡献排行 / 打印完整临床报告"]
    Discover --> DiscSnap["Snapshots: 体态照片墙 + 当刻体征快照绑定"]

    Foods --> FLib["Custom Foods / Custom Recipes (含网页导入) / Custom Meals"]
    Foods --> FRepeat["Repeat Items (按周几自动提示入账)"]
    Foods --> FOracle["Oracle Nutrient Search (营养密度排行) & Suggest Food (缺口凑餐)"]

    More --> MProfile["Profile + Targets (身体档案 / 能量代谢 / 宏量与生酮 / Macro Scheduler / 微量目标)"]
    More --> MFasting["Fasting (当前断食 / 周期排程 / 历史记录与统计)"]
    More --> MDisplay["Display (主题 / 单位 / Dashboard 卡片开关 / 日记餐组与摘要列 / 时间戳)"]
    More --> MAccount["Account (身份安全 / 浏览器推送通知开关与提醒排程 / 备份导出 / 区间清理 / 删号 / 设备离线存储)"]
```

导航与手势规范：
- `Discover` 下的 `Dashboard`、`Charts`、`Report`、`Snapshots` 四个子标签页支持单指左右跟手拖拽平顺滑页（不循环绕回），在卡片、折叠标题与按钮上起手横向滑动同样生效，同时不干扰纵向滚动、图表内部横滑与弹窗手势。
- 屏幕左右外侧 `24px` 边缘向内横滑立即后退一层（关闭顶层弹窗、抽屉或子设置页，不做拖泥带水的整页滑出动画）；处于四个主标签根视图时保持当前主栏稳定。
- `More` 顶部提供全局设置搜索框，输入关键词可直接跳入嵌套子设置项。

---

## 4. 食物数据库、份量模型与自定义库规格

### 4.1 多源食物库分层与数据置信度

Cronometer 的 11 大数据源按测定方法分为两层（[Data Sources](https://support.cronometer.com/hc/en-us/articles/55829140616212-Data-Sources)、[Choosing Which Foods to Log](https://support.cronometer.com/hc/en-us/articles/56352685885844-Choosing-Which-Foods-to-Log)）：

| 层级与视觉标识 | 代表数据源 | 规模与营养素覆盖度 | 产品定位与质量特征 |
| :--- | :--- | :--- | :--- |
| 实验室分析层（红色烧杯图标） | `NCCDB`（明尼苏达大学，1.7 万+）、`USDA SR28` / Foundation / FNDDS（8,000+）、`CFCD`（Cronometer 综合参考库）、加拿大 `CNF 2015`（英法双语）、英国 `CoFID`、澳洲 `NUTTAB`、爱尔兰 `IFCDB`、荷兰 `NEVO` | 单条通常覆盖 **70–85+ 项**（最高 95 项）营养素，附带详尽的家用量具（杯、汤匙、片、颗）到克重的实测密度映射 | 优先推荐给一切天然食材、基础烹饪原料与通用菜品，确保维生素、矿物质、必需氨基酸、脂肪酸亚型完整 |
| 营养标签层（条码图标） | `CRDB`（用户提交经人工双照片核验）、`FDC UPC`（USDA 全球品牌库）、`Nutritionix`（40 万+ 零售条码） | 单条仅含包装营养成分表披露的 **10–18 项**指标（通常 $\le 50$ 项） | 服务于零售包装食品与连锁餐饮扫码，热量与三大宏量准确，但未列出的微量营养素均为缺失值（`null`） |

数据完整度与插补规则：
- **缺失值与零值严格分离**：数据库中未测定的营养素必须存为 `null`，严禁在入库时写成 `0`。每日营养素累计值只对非 `null` 项求和；同时对每项营养素计算当日**数据置信度（Data Confidence %）**，定义为当日已记录食物中携带该营养素非空测值的条目占比（或能量加权已知占比，[Data Confidence Scores](https://support.cronometer.com/hc/en-us/articles/55834809289620-Data-Confidence-Scores)）。例如当日记录 1 条含镁数据的 NCCDB 燕麦棒与 1 条未标镁含量的条码燕麦棒，钾（两条均有）置信度为 `100%`，镁置信度为 `50%`。
- **单配料品牌食物扩展覆盖（Expanded Nutrient Coverage）**：当品牌包装食品本质上是单一天然食材（如某品牌袋装冷冻蓝莓、纯燕麦片）时，允许关联实验室基准词条回填未披露微量元素，界面以魔术棒图标及颜色区分厂商原始标签值与实验室插补值，或在品牌页提示更完整的实验室替代词条（`Better Alternative`，[Expanded Nutrient Coverage](https://support.cronometer.com/hc/en-us/articles/56309118717972-Expanded-Nutrient-Coverage-for-Branded-Foods)）。
- **区域营养标签碳水制式归一化**：创建或解析营养标签时必须支持切换标签制式（美国、加拿大、欧盟、澳大利亚/新西兰）。欧盟与澳新标签上的 `Carbohydrate` 字段本身已是扣除膳食纤维后的**净碳水（Net Carbs）**，`Fibre` 单独列行；美加标签上的 `Total Carbohydrate` 则包含膳食纤维与糖醇。系统入库时必须统一归一化为一致的内部 `Total Carbs`、`Fiber` 与各糖醇分量，防止欧盟食品被二次扣减纤维导致净碳水算成负数（[Create a Custom Food](https://support.cronometer.com/hc/en-us/articles/360018240312-Create-a-Custom-Food)、[Tracking Carbohydrates](https://support.cronometer.com/hc/en-us/articles/55872918861972-Tracking-Carbohydrates)）。

### 4.2 份量换算模型（Portion & Mass Anchor）

- **克重基准约束**：凡具备明确克重基准的食物，自动解锁 `g` 与 `oz`（$1\text{ oz} = 28.3495\text{ g}$）任意缩放；体积单位（`mL`、`fl oz`、`cup`、`tbsp`、`tsp`）与离散单位（`slice`、`piece`、`scoop`）必须显式绑定单份对应的克重或毫升数。若某补剂的基础份量设为无克重锚点的离散单位（如 `4 tablets, Grams: n/a`），系统禁止为其追加按质量缩放的派生份量（[Create a Custom Food](https://support.cronometer.com/hc/en-us/articles/360018240312-Create-a-Custom-Food)）。
- **公共词条派生副本（Save a Copy）**：公共食物词条对终端用户只读（发现错误走 `Report Issue` 反馈通道）。若用户希望给某个只有“每袋 40g”的公共条码食物补充“每汤匙 12g”的家用量具换算，可通过 `Save a Copy / Edit a Copy` 派生出私有自定义食物后再编辑（[Crono-Hacks](https://support.cronometer.com/hc/en-us/articles/360020618211-Crono-Hacks-for-Power-Users)）。
- **高精度十进制运算**：所有份量乘除、食谱缩放与微量元素累加必须避免 IEEE-754 浮点尾数抖动（如 `0.1 + 0.2 = 0.30000000000000004`），保证界面展示与跨次调整前后的数值确定性。

### 4.3 自定义食物、食谱、餐食与归档生命周期

1. **自定义食物（Custom Foods）**：
   - 支持名称、品牌、分类、条码（UPC/EAN，保存后本人扫码立即可命中）、多语言别名、私有备注、基础克重/毫升份量、额外自定义份量及全部 95 项营养素录入（含维生素 A/D/E 国际单位 `IU` 与微克/毫克活性当量校验）。
   - 未命中条码建档流程：扫码未命中公共库时，一键转入新建自定义食物并预填条码（若拍摄美式 Nutrition Facts 标签可自动提取数值），保存即可入账（[Mobile - Scan Food](https://support.cronometer.com/hc/en-us/articles/360020441392-Mobile-Scan-Food)）。
2. **自定义食谱（Custom Recipes）与网页/文本导入器**：
   - 支持嵌套配料（基础食物或子食谱，但**严禁循环依赖成环**）。
   - **按份数（Servings-based）与按重量（Weight-based）双产出模型**：按份数将整锅总营养均分为 $N$ 份；按重量累加所有配料克重生成整锅基准重，若用户填写**熟重（`Set Cooked Recipe Weight`）**（或整锅体积 `Batch Volume mL`），系统以实测熟重覆盖生料总重，重算每 100g 熟食的营养密度（$\text{每克熟食营养} = \text{生料总营养} \div \text{熟重克数}$），准确反映炖煮蒸发浓缩或煮饭吸水膨胀（[Create Custom Recipe](https://support.cronometer.com/hc/en-us/articles/360018510311-Create-Custom-Recipe)）。
   - **食谱导入器（Recipe Importer）**：支持粘贴食谱网页 URL（解析 Schema.org JSON-LD / RDFa / Microdata 结构化食谱）、粘贴配料列表或粘贴整段自由文本。界面逐行对照展示“原始配料文本”与“自动匹配的食物库词条及份量”；任何未能匹配词条或无法解析数量的配料行必须高亮拦截，由用户手动替换、改量或删除后才允许点击保存（[Mobile - Recipe Importer](https://support.cronometer.com/hc/en-us/articles/4403966087828-Mobile-Recipe-Importer)）。
3. **自定义餐食（Custom Meals）与单次调量 / 原地拆解**：
   - 将常一起吃的多项食物或食谱打包成模板（可从 `Foods > Custom Meals` 新建，也可从日记多选、整个餐组或拍照识别结果一键另存）。
   - 日记内默认折叠为单行餐食记录：点击 **`Adjust Meal`** 可仅针对当日这顿饭增删配料或修改克重，不污染原餐食模板；点击 **`Explode Meal`**（食谱同理支持展开配料）则将该行餐食按原位置原地拆解为若干条独立食物记录，首次使用询问“仅此一次”或“总是拆解”（同步至 `More > Display > Always Explode Meals`，[Create Custom Meal](https://support.cronometer.com/hc/en-us/articles/17687459173908-Create-Custom-Meal)）。
4. **归档（Retire）与删除（Delete）的引用完整性**：
   - **Retire（归档停用）**：将不再常吃的自定义食物、食谱或餐食从日常默认搜索列表中隐藏（仍可在库管理中筛选“已归档”查看或恢复），过去所有历史日记记录与营养均值完全保留（[Create Custom Recipe](https://support.cronometer.com/hc/en-us/articles/360018510311-Create-Custom-Recipe)）。
   - **Delete（彻底删除）**：执行前必须做依赖检查并明确告知影响范围（引用了该条目的历史日记、复合食谱/餐食或重复计划），防止静默破坏历史账本或产生悬空引用。

---

## 5. 每日日记（Diary）与多模态录入

### 5.1 日记布局、餐组、时间戳与完成态

- **顶部三页滑动摘要卡（Diary Summary Banner）**：
  1. 第 1 页 `Energy Summary`：展示 `Consumed`（已摄入）、`Burned`（总消耗）与第 3 环 `Remaining / Over`（`Target` 预算模式）或 `Deficit / Surplus`（`Balance` 实际收支模式，点击第 3 环即可快捷切换）。点击整卡进入能量收支明细页（含 BMR、基础活动、运动、TEF 拆解及切换开关）。
  2. 第 2 页 `Macronutrient Breakdown`：蛋白质、碳水化合物（总碳水或净碳水，取决于目标设置）与脂肪三条进度条、克数与目标完成百分比。
  3. 第 3 页 `Highlighted Targets` / `Nutrition Scores`：最多 8 项用户自选重点微量营养素进度条及所选营养评分圆环；点击任意营养素直接弹出当日该营养素的 `Top Contributors`（食物贡献排行）并可跳转完整单日报表（[Mobile Highlighted Nutrient Targets](https://support.cronometer.com/hc/en-us/articles/360019003531-Mobile-Highlighted-Nutrient-Targets)）。
- **餐组管理（Diary Groups）**：
  - 最多配置 **8 个餐组槽位**（默认含 `Uncategorized`、`Breakfast`、`Lunch`、`Dinner`、`Snacks` 等），每个槽位可独立开关显隐与重命名；也可关闭分组视图切换为单日平铺表（[Diary Groups](https://support.cronometer.com/hc/en-us/articles/360018306311-Diary-Groups)）。
  - 组头右侧支持展示**组小计（Diary Group Subtotals）**：可选不显示、显示热量、显示三大宏量克数或跟随日记右侧自定义摘要列（可将摘要列改为蛋白质、钠、膳食纤维等任意追踪指标）。
  - 每个餐组头左侧配备 `+` 快捷添加按钮（支持 `Edit Group Quick Add` 自定义点击该按钮直接打开加食物还是弹出动作菜单）。
- **条目时间戳与排序**：
  - 开启时间戳后（支持 12 小时制与 24 小时制），食物、运动、生物指标与笔记均可记录精确到分钟的时间；支持多选批量改时间、整组统一设时间及在各餐组内部按时间升序排列（`Sort All By Time`，不跨组打乱餐组边界，[Diary Settings](https://support.cronometer.com/hc/en-us/articles/360018305371-Diary-Settings)）。
- **日历标记弹窗与 `Mark Day Complete`**：
  - 点击顶部日期打开月历视图，每个日期下方以彩色圆点标记当日已含记录类别（食物、运动、生物指标、笔记），并以底色/圆环区分“今日、当前选中日、有记录日、已标记完成日”，附带图例弹窗（Legend）。
  - 点击左上角勾选按钮切换 **`Mark Day Complete`**：开启后锁定当日日记及饮水增减按钮防止误改（再次点击即可解锁）。空白日期同样允许标记为完成，用来明确记录“全天断食 0 摄入日”，使其在报表筛选 `Complete Days` 时被正常纳入分母，而漏记的空白未完成日则被自动剔除（[Nutrition Report](https://support.cronometer.com/hc/en-us/articles/360018569691-Nutrition-Report)）。

### 5.2 全模态录入规范

| 录入方式 | 交互流程与核心约束 |
| :--- | :--- |
| 搜索与 `Multi-Add` | 提供 `All`、`Favorites`、`Common`、`Supplements`、`Brands`、`Restaurants`、`Custom` 分类页签，支持多词碎片检索、按数据源过滤及按相关度/常用度/字母排序。开启多选模式后可跨多次搜索连续勾选多项食物，统一调整份量后一次提交入账（[Mobile - Add a Food](https://support.cronometer.com/hc/en-us/articles/360018955211-Mobile-Add-a-Food)）。 |
| 条码扫描（Barcode） | 调用设备后置摄像头实时解码 EAN/UPC（支持闪光灯开关与手动输入 8–14 位条码数字回退），命中后直接进入份量确认页；关闭页面及时释放摄像头媒体流（[Mobile - Scan Food](https://support.cronometer.com/hc/en-us/articles/360020441392-Mobile-Scan-Food)）。 |
| AI 拍照录入（Photo Log） | 拍照或选图后立即启动扫描动画与视觉识别，将菜品映射至权威食物库词条并估算份量，同步给出视觉隐藏高热量配料追问（如烹调油、黄油、酱汁）。点击任意识别条目可改克重、替换词条、左滑删除、补搜漏项，或点 `Create` 另存为自定义餐食/食谱，确认后批量写入目标餐组（[Mobile - Photo-Logging](https://support.cronometer.com/hc/en-us/articles/39013533811092-Mobile-Photo-Logging)）。 |
| AI 语音/文本录入（Voice / Text Log） | 支持麦克风语音听写或直接输入自然语言描述（如“早餐吃了两个水煮蛋、一片全麦吐司和一杯无糖黑咖啡”），解析为结构化候选食物与份量列表，经用户确认编辑后入账（[Mobile - Voice Logging](https://support.cronometer.com/hc/en-us/articles/47549391461780-Mobile-Voice-Logging)）。 |
| 复制粘贴与批量选择 | 单行左滑快速删除、右滑打开行操作菜单；进入多选模式后支持批量复制、移动到其他餐组、批量改时间、合并创建食谱/餐食、批量删除；日级菜单支持复制昨日、复制整日、粘贴、清空当日。 |
| 周期重复条目（Repeat Items） | 仅支持绑定**食物、自定义食谱、自定义餐食**（不含运动与生物指标），设定份量、目标餐组、可选时间戳及每周触发星期（Mon–Sun），支持暂停（Disable）与删除。**核心物化铁律**：绝不在后台静默预填未来或篡改历史日期；仅当用户在**今天（Today）**打开匹配的日记页时提示或按规则生成当日重复记录，翻看过去或未来日期永不回溯补插（[Set Repeat Items](https://support.cronometer.com/hc/en-us/articles/17685528192020-Set-Repeat-Items)）。 |

### 5.3 生物指标、运动、笔记与饮水追踪

- **生物指标（Biometrics）**：
  - 内置四大类 50 项标准指标（[Add a Biometric](https://support.cronometer.com/hc/en-us/articles/360018302431-Add-a-Biometric)）：`Body`（体重、身高、体脂率、去脂体重、骨骼肌、腰臀颈胸臂腿围度、基础体温、Bristol 1–7 型排便量表等）、`Cardio`（收缩压/舒张压双字段血压、心率、静息心率、HRV、血氧、最大摄氧量等）、`Labs`（血糖 `mg/dL` 或 `mmol/L`、血酮/呼气酮/尿酮、HbA1c、胰岛素、总胆固醇/LDL/HDL/甘油三酯、25-OH 维生素 D、铁蛋白等）、`Mental`（睡眠时长与分期、睡眠评分、精力、情绪），另支持用户新建带自定义单位的 `Custom Biometrics`。
  - **档案双向联动**：在日记中记录最新的体重、身高或体脂率，自动同步更新 `Profile` 当前体征并重算当日及后续 BMR、BMI 与生酮蛋白质目标；反之在 `Profile` 中修改体重、身高或体脂率，也自动在当日日记写入一条对应生物指标记录（[Mobile - Profile](https://support.cronometer.com/hc/en-us/articles/360019870632-Mobile-Profile)）。
- **运动记录（Exercise）**：
  - 基于体力活动能量消耗汇编（Compendium of Physical Activities）的校准 MET 系数、强度档位、用户当前体重与持续时长自动估算消耗千卡，允许用户手动覆盖热量值或创建自定义运动项目（[Add an Exercise](https://support.cronometer.com/hc/en-us/articles/360018029912-Add-an-Exercise)）。
- **日记笔记（Notes）**：
  - 支持多行文本与可选照片附件（拍照或相册选图，离线暂存并在日记行展示缩略图入口），支持归属餐组与时间戳（[Add a Note](https://support.cronometer.com/hc/en-us/articles/360018304351-Add-a-Note)）。
- **饮水追踪组件（Water Tracker）**：
  - 日记页内嵌独立折叠卡片，支持 `mL`、`fl oz`、`cup` 三种单位、自定义单杯容器容量（如 `250 mL` 水杯或 `750 mL` 水壶）与每日饮水目标滚轮。
  - 水杯阵列可视化展示已喝杯数：点击最后一个满杯（`−`）撤销最近一次饮水记录，点击下一个空杯（`+`）快捷计入一杯（超过目标后动态向后延展杯位，并对极小容器做上限窗口保护防节点爆炸），点击左上角 `+` 弹出快捷菜单（加一杯 / 输入自定义水量 / 饮水设置）。
  - 底部可选展示**总水分进度条（Total Water）**，将“组件直接记录的饮水量 + 当日所有已记录食物与饮品所含水分”合并对照每日总水分营养目标，并支持开关“是否在日记餐组中同步显示单条饮水记录”（[Water Tracking](https://support.cronometer.com/hc/en-us/articles/18020279636628-Water-Tracking)）。

---

## 6. 能量代谢、宏量与微量营养素目标引擎

### 6.1 每日总能量消耗（TDEE）与预算公式

每日总能量消耗拆解为五部分之和（[Energy Expenditure](https://support.cronometer.com/hc/en-us/articles/31974307318420-Energy-Expenditure)、[Energy Summary](https://support.cronometer.com/hc/en-us/articles/31118923481876-Energy-Summary)）：

$$\text{TDEE} = \text{BMR} + \text{Adjusted Baseline Activity} + \text{Tracker Activity} + \text{Exercise} + \text{TEF}$$

1. **基础代谢率（BMR）**：默认采用 Mifflin-St Jeor 方程（随年龄、身高、最新体重动态更新），亦支持输入固定千卡覆盖（Custom BMR）：
   $$\text{BMR (kcal/day)} = 10 \times \text{weight}_{\text{kg}} + 6.25 \times \text{height}_{\text{cm}} - 5 \times \text{age}_{\text{yr}} + s \quad (s = +5\text{ 男},\; -161\text{ 女})$$
2. **基础活动水平（Baseline Activity）**：在午夜零点即预计入当日消耗，默认档位乘数为：`No Activity` ($0$)、`Sedentary` ($0.20 \times \text{BMR}$，默认)、`Lightly Active` ($0.375 \times \text{BMR}$)、`Moderately Active` ($0.50 \times \text{BMR}$)、`Very Active` ($0.90 \times \text{BMR}$) 或 `Custom`（固定千卡）。
3. **16 小时清醒基准活动防重算机制（Adjusted Baseline Activity）**：为防止用户既选了活动系数又记录 1 小时骑行导致该小时的基础活动被重复计算，系统将基础活动均摊至每日 16 个清醒小时，按运动总时长 $t_{\text{hrs}}$ 扣减对应时段的基准消耗（[Energy Target](https://support.cronometer.com/hc/en-us/articles/31975503009044-Energy-Target)）：
   $$\text{Adjusted Baseline} = \max\!\left(0,\; \text{Baseline} \times \left(1 - \frac{t_{\text{hrs}}}{16}\right) - \text{Tracker Activity}\right)$$
4. **食物热效应（TEF）**：默认关闭；开启后按当日摄入四大供能营养素的热量分项乘以固定消化耗能系数（[TEF Coefficients](https://forums.cronometer.com/discussion/4396/where-did-cronometer-get-the-coefficients-for-calculating-the-thermic-effect-of-food-tef-calories)）：
   $$\text{TEF} = 0.25\,E_{\text{protein}} + 0.075\,E_{\text{carbs}} + 0.015\,E_{\text{fat}} + 0.16\,E_{\text{alcohol}}$$
5. **体重目标（Weight Goal）与摄入预算（Energy Target）**：
   - 用户设定目标体重与每周减重/增重速率（以 $0.25\text{ lb/wk}$ 步进，$1\text{ lb/wk} \approx 500\text{ kcal/day}$ 热量缺口或盈余，自动推算预计达标日期），或直接设定 `Custom Energy Target`。
   - 可选开启 `Add Expenditure Above Baseline to Energy Target`：仅当“运动 + 调整后基础活动”超出原基础活动时，才把超额消耗追加进当日可吃预算，保证清晨未运动时的饮食预算稳定可预期。
   - 能量单位全局支持 `kcal` 与 `kJ`（$1\text{ kcal} = 4.184\text{ kJ}$）无损切换。

### 6.2 三大宏量计算模式、净碳水矩阵与 Macro Scheduler

1. **三种宏量模式**（[Edit Macronutrient Targets](https://support.cronometer.com/hc/en-us/articles/360060119292-Edit-Macronutrient-Targets)）：
   - **Macro Ratios（动态比例模式，默认 `25% 蛋白质 : 45% 碳水 : 30% 脂肪`）**：按 Atwater 系数（蛋白质 $4\text{ kcal/g}$、碳水 $4\text{ kcal/g}$、脂肪 $9\text{ kcal/g}$）将当日动态能量目标实时折算为克数目标。
   - **Fixed Targets（固定值模式）**：直接指定每日蛋白质、碳水、脂肪的固定克数或千卡目标，不随当日运动消耗浮动。
   - **Keto Calculator（动态去脂体重生酮引擎）**（[Keto Calculator](https://support.cronometer.com/hc/en-us/articles/360018825091-Keto-Calculator)）：
     - 提供四档预设：`Rigorous`（严格档：$1.0\text{ g/kg LBM}$ 蛋白质，净碳水上限 $20\text{ g}$，默认关闭运动碳水奖励）、`Moderate`（中等档：$1.5\text{ g/kg LBM}$ 蛋白质，净碳水上限 $40\text{ g}$，默认开启运动奖励）、`Relaxed`（宽松档：较高蛋白与碳水上限，开启运动奖励）与 `Custom`（自定义每公斤去脂体重蛋白质克数与碳水上限）。
     - 去脂体重 $\text{LBM}_{\text{kg}} = \text{Weight}_{\text{kg}} \times (1 - \text{BodyFat\%}/100)$（无体脂数据时回退估算或提示配置）；若生理阶段为孕期或哺乳期自动追加 $+25\text{ g/day}$ 蛋白质；开启 `Athletic Bonus` 时每消耗 $50\text{ kcal}$ 运动热量额外奖励 $+1\text{ g}$ 碳水额度；扣除蛋白质与碳水热量后的全部剩余每日能量预算自动分配给脂肪（$\div 9\text{ kcal/g}$）。
2. **净碳水（Net Carbs）四项扣减矩阵与能量守恒不变量**（[Tracking Carbohydrates](https://support.cronometer.com/hc/en-us/articles/55872918861972-Tracking-Carbohydrates)）：
   - 当碳水追踪设为 `Net Carbs` 时，允许用户独立勾选是否从总碳水中扣除：**膳食纤维（Fiber）**、**糖醇（Sugar Alcohols）**、**阿洛酮糖（Allulose）**与**果糖（Fructose）**（默认扣除纤维与糖醇）。
   - **能量守恒不变量**：切换净碳水仅改变“碳水化合物克数目标条”的分子与分母统计口径；**食物总摄入热量（Consumed Energy）始终按食物真实总热量/总碳水计算**，绝不因为扣除了膳食纤维或糖醇克数而凭空抹除它们携带的部分代谢热量。
3. **宏量排程器（Macro Scheduler）**（[Macro Scheduler](https://support.cronometer.com/hc/en-us/articles/4406127050260-Macro-Scheduler)）：
   - 允许创建多个命名宏量模板（如“力量训练高碳日”“休息低碳日”），每个模板可独立选择比例/固定/生酮模式及专属能量目标，并映射至周一至周日，同时支持对某一个具体日历日设置单日临时覆盖（`Daily Target Editor`）。
   - 时间轴一致性：修改周几的模板映射仅对当前及未来生效，不篡改已过去日期的历史达标判定。

### 6.3 微量营养素 DRI 引擎与营养平衡仪表盘（Nutrient Balances）

- **DRI 自动匹配与自定义覆盖**：根据出生日期推算的精确年龄、生理性别及生理阶段（常规、孕期 `Pregnant`、哺乳期 `Breastfeeding`），自动加载美国国家科学院医学研究所（NAM/IOM）的膳食参考摄入量（RDA / AI 作为每日最低目标，UL 作为每日最高安全上限；胆固醇、草酸、植酸等无 DRI 项默认设为 `N/T` 无目标）。全部 95 项指标均支持用户单独开启/关闭显示（`Visible`）及手动覆盖最低目标与最高上限；点击 `Restore Defaults` 仅重置微量营养素目标，不破坏用户单独配置的宏量与能量策略（[DRIs](https://support.cronometer.com/hc/en-us/articles/47319970184468-Dietary-Reference-Intakes-DRIs)）。
- **生化形态特异性说明**：系统须在参考指引中准确反映维生素 A 上限（UL）仅适用于动物性/补剂预成型视黄醇（植物类胡萝卜素不触发视黄醇中毒上限），以及维生素 D `IU` 与 `µg`（$1\text{ }\mu\text{g} = 40\text{ IU}$）双向换算。
- **营养平衡比例表（Nutrient Balances）**：以半圆仪表盘展示成对拮抗/协同营养素的比值（分母缺失或为 0 时显示 `No Data`），内置 5 组经典生理平衡及绿色最优区间（[Web - Nutrient Balances](https://support.cronometer.com/hc/en-us/articles/360018348631-Web-Nutrient-Balances)）：
  - `Calcium : Magnesium`（钙镁比）：`1.7 – 2.8 : 1`
  - `Potassium : Sodium`（钾钠比）：`2 – 10 : 1`
  - `Zinc : Copper`（锌铜比）：`8 – 15 : 1`
  - `Omega-6 : Omega-3`：`1 – 4 : 1`
  - `Calcium : Oxalate`（钙草酸比）：`> 1.3 : 1`

---

## 7. 发现（Discover）、深度分析、17 项营养评分与智能规划

### 7.1 Dashboard 与 Nourishing Coach（对标 Crono Coach）

- **可定制 Dashboard 卡片**：通过右上角设置面板即时开关卡片（零等待即时切换，返回 Dashboard 后平滑更新并支持下拉刷新）：
  - **能量摘要历史卡（Energy Summary / History）**：右上角箭头在**已摄入均值（Consumed Average）**与**剩余预算均值（Remaining Average）**两视图间瞬时切换，支持多日窗口切换。
  - **体重目标概览与体重变化曲线卡**、**间歇性断食状态卡**、**连续打卡（Streaks）卡**、**睡眠与健康指标卡**及**从图表库置顶的任意图表卡**。
- **连续打卡（Streaks）判定铁律**（[Streaks](https://support.cronometer.com/hc/en-us/articles/16510105155988-Streaks)）：
  - 只有用户在**当日自然日当天**主动记录至少一条食物、运动、生物指标或断食，才计入连续打卡天数；**事后翻回昨天或更早日期补录条目，绝不恢复或增加连续打卡天数**。
  - 支持查看历史最高纪录（`Streak to Beat`）、累计统计（`All-Time Stats`）、导出高清打卡分享卡片，以及在 Dashboard 设置中手动重置/设定起始连续天数。
- **Nourishing Coach（对标 2026 年 7 月上线的 Crono Coach）**（[Mobile Crono Coach](https://support.cronometer.com/hc/en-us/articles/49995994334100-Mobile-Crono-Coach)、[Crono Coach Blog](https://cronometer.com/blog/crono-coach/)）：
  - 首次启用引导用户选择营养目标、饮食禁忌、填写长期个性化备注（如“若我膳食纤维未达标请重点提醒”），并确认非医疗诊断免责声明。
  - 交互形态采用**基于结构化上下文的单轮聚焦洞察 + 针对性追问**：读取用户近期多日日记均值、常吃食物、当前宏微量目标配置与个人备注，覆盖五大核心场景——多日营养达标诊断、贴合常吃习惯的缺口补齐餐单建议、目标配置冲突体检、记录完整度评估、阶段性习惯反馈。
  - **安全只读边界**：Coach 严禁做出疾病诊断或药物剂量建议，严禁在后台自动修改用户的日记记录、营养目标或系统设置。

### 7.2 营养报表（Nutrition Report）与临床打印报告（Print Report）

- **多维过滤矩阵**（[Nutrition Report](https://support.cronometer.com/hc/en-us/articles/360018569691-Nutrition-Report)）：
  - 日期区间：预设近 7 天、14 天、30 天、本年等及自定义起止日历区间（切换区间后整页均值卡片、能量环与微量列表必须联动重算）。
  - 天数分母口径（`Days Displayed`）：`All Days`（区间全部日历天，未记日按 0 摊薄）、`Non-Empty Days`（仅含至少 1 条记录的日期）、`Complete Days`（仅含手动标记完成的日期）。
  - 辅助开关：`Include Today`（剔除尚未吃完的今天以防拉低均值）与 `Include Supplements`（一键剥离补剂看纯饮食营养摄入）。
- **进度条三色语义与贡献溯源**：未满最低目标显示灰色/常规色，达到 `[100% 最低目标, 最高上限]` 区间显示绿色，超过最高安全上限（UL）变红警示；点击任一营养素打开详情与区间内 `Top Contributors` 食物贡献榜。
- **打印报告（Print Report）**：生成排版紧凑的打印/PDF 友好视图，整合个人档案摘要（年龄、性别、身高、体重、BMI、BMR）、区间营养均值总表、可选逐日日记明细与附图（[Print Report](https://support.cronometer.com/hc/en-us/articles/360018299852-Print-Report)）。

### 7.3 图表库（Charts）与 CGM 连续血糖分析

- **标准与组合图表**（[Charts Library](https://support.cronometer.com/hc/en-us/articles/360029490111-Charts-Chart-Library)）：涵盖每日摄入能量宏量堆叠图、单生物指标图、单营养素摄入图（带绿底最小-最大目标区间带）、单营养评分趋势图、GKI 血糖血酮指数图（$\text{Glucose}_{\text{mmol/L}} / \text{Ketones}_{\text{mmol/L}}$）、血压+心率组合图、血脂四项图、体重+体脂/腰围对照图、睡眠分期图及钙摄入 vs 钙吸收对照图。
- **自定义双轴相关性图表（Custom Charts）**：允许任选最多 2 条数据序列（生物指标 vs 营养素、生物指标 vs 生物指标、营养素 vs 营养素）绘制在左右独立单位 Y 轴上，配备空日过滤、移动平均趋势线（`Show Trend`）、自动缩放适应（`Zoom to Fit`）、断食时段阴影叠加（`Show Fast Periods`）与置顶到 Dashboard 开关（[Custom Charts](https://support.cronometer.com/hc/en-us/articles/360029499271-Charts-Custom-Charts)）。
- **CGM 连续血糖时间线图**（[CGM Chart](https://support.cronometer.com/hc/en-us/articles/32322472493972-Charts-CGM-Chart)）：
  - 支持 `mg/dL` 与 `mmol/L` 切换，按目标区间（常规、糖尿病管理或自定义上下限）将血糖曲线分段渲染为绿（达标）、橙（临界）、红（越界）三色；
  - 同轴叠加胰岛素记录、断食阴影带与带时间戳的**餐食刀叉标记**（点击标记弹出锚定气泡展示该时刻吃下的食物清单）；下方展开统计折叠面板计算区间均值、覆盖率与**目标范围内时间占比（Time in Range %）**。

### 7.4 全量 17 项营养评分（Nutrition Scores）计算规格

截至 2026 年 12 月官方规范，营养评分共 17 项（最多可任选 8 项同时在日记与报表中展示，[Nutrition Scores](https://support.cronometer.com/hc/en-us/articles/55873064201748-Nutrition-Scores)、[Score Calculation](https://support.cronometer.com/hc/en-us/articles/44414065586836-How-are-Nutrition-Scores-calculated)）：

| 编号 | 评分名称 | 组成指标与特殊计分规则 |
| :--- | :--- | :--- |
| 1 | `All Targets` | 当前所有启用目标营养素的等权达标总分 |
| 2 | `Vitamins` | 全部追踪维生素类指标 |
| 3 | `Minerals` | 全部追踪必需矿物质类指标 |
| 4 | `Electrolytes` | 钠、钾、钙、镁 |
| 5 | `Antioxidants` | 维生素 C、E、B2、硒、铜、锌、锰，外加三项类胡萝卜素临床参考目标（$\beta$-胡萝卜素 $15\text{ mg/d}$、番茄红素 $30\text{ mg/d}$、叶黄素+玉米黄质 $12\text{ mg/d}$） |
| 6 | `Immune Support` | 叶酸、B12、维生素 A、C、D、E、铜、锌、Omega-3、Omega-6 及 Omega-6:Omega-3 平衡 |
| 7 | `Metabolism Support` | 维生素 B1、B2、B3、B5、B6、铁、镁、锰 |
| 8 | `Bone Health` | 钙、磷、镁、氟、锰、维生素 D、钾、维生素 K |
| 9 | `Blood Health` | 叶酸、维生素 B12、铁、维生素 K、钙 |
| 10 | `Oral Health` | 维生素 C、糖（上限控制）、水、氟、维生素 D、钙、磷 |
| 11 | `Keto Score` | 重度加权“总脂肪达标 + 净碳水严格压在上限内”（净碳水超标时分数急剧归零），同时考核蛋白质区间、钠 $\ge 4000\text{ mg}$、钾、镁、水与膳食纤维 |
| 12 | `Plant-Based Score` | 蛋白质、赖氨酸、维生素 D、B12、钙、锌、Omega-3，以及按非血红素铁生物利用度上浮至 $1.8 \times \text{RDA}$ 考核的铁目标 |
| 13 | `Women's Health` | 铁、镁、钙、维生素 D、膳食纤维 |
| 14 | `Men's Health` | 膳食纤维、维生素 A、维生素 D、钙、镁（配合较高去脂体重蛋白质需求） |
| 15 | `Perimenopause` | 铁、蛋白质、钙、维生素 D、膳食纤维 |
| 16 | `Data Quality` | 已记录食物在全部追踪目标营养素上的非空测值覆盖率 |
| 17 | `Calcium Absorption` | 基于 ILSI / Weaver et al. (2024) 方程估算考虑草酸与植酸抑制后的实际可吸收钙量（仅作信息参考，不篡改 RDA 钙目标） |

评分核心数学不变量：
- **单科 100% 封顶防偏科掩盖**：对含 $N$ 项指标的常规等权评分，每项权重为 $100/N$；单项摄入达到最低目标且未超上限时拿满该项分数，超出 100% 的部分封顶截断（吃 1000% 的维生素 C 绝不能弥补维生素 D 为 0 的缺口）；若摄入超过最高安全上限（UL），则按超标幅度扣减该项得分。
- **隐藏指标一致性**：用户在显示设置中将某项营养素设为 `Visible = OFF` 仅影响界面列表折叠，**不将其从所属 Nutrition Score 的分母中剔除**，并在评分详情弹窗中提示数据置信度（Data Quality %）。
- **钙生物利用度方程（Calcium Absorption Score）**：
  $$\text{Fractional Absorption} = 0.889 - 0.0946 \times \ln(\text{Calcium}_{\text{mg}}) - 1.00 \times (\text{Oxalate}_{\text{g}}) - 0.060 \times (\text{Phytate}_{\text{g}})$$
  $$\text{Absorbed Calcium}_{\text{mg}} = \text{Calcium Intake}_{\text{mg}} \times \text{Fractional Absorption}$$

### 7.5 Nutrient Oracle 与智能凑餐建议（Suggest Food）

- **Oracle 营养检索（Ask the Oracle）**（[Mobile Ask the Oracle](https://support.cronometer.com/hc/en-us/articles/360019628932-Mobile-Ask-the-Oracle)）：
  - 任选一项营养素（支持搜索营养素名称），按 **`Oracle` 综合实用分**（兼顾营养密度与日常可食性，避免满屏泡打粉或塔塔粉）、**每千卡含量（`/100 kcal`）**、**每克/每百克含量（`/100 g`）** 或 **每份含量（`Portion`）** 排行，支持按食物分类包含/排除（含未分类开关）筛选。
- **智能凑餐建议（Suggest Food / Meal Suggestions）**（[Oracle Food Suggestions](https://support.cronometer.com/hc/en-us/articles/360018348471-Oracle-Food-Suggestions)）：
  - 读取选定日期**剩余未达标的宏微量营养素缺口**与**剩余热量及安全上限（UL）余量**，生成一组多配料餐单或食物建议。
  - 过滤器支持饮食模式（如素食、纯素）、餐次类别（早/午/晚/加餐/甜点）、常见过敏原排除（牛奶、鸡蛋、鱼类、花生、大豆、贝类、坚果）、是否包含自定义库及未知标签项。
  - 用户可在建议卡片内展开调整单品克重、增删替换配料、预览入账后的营养达标变化，并对单道建议执行本次移除（`Remove`，支持底部 `Undo` 撤销且不降低未来权重）、降低推荐频率（`Show Less Often`）或永久排除（`Exclude`）。

---

## 8. 间歇性断食、体态快照、通知提醒与账户生命周期

### 8.1 间歇性断食（Fasting）

- 支持按预设或自定义小时/天数创建断食（覆盖 `16:8`、`18:6`、`20:4`、`OMAD` 及多日断食）与无预设终点的开放式断食（`Open-ended Fast`），支持周期重复排程（每日、工作日、周末或自定义星期几，[Mobile Fasting](https://support.cronometer.com/hc/en-us/articles/360036016612-Mobile-Fasting)）。
- 断食进行中通过滚轮选择器随时回溯修改开始时间或目标结束时间（注：修改运行中断食的结束时间仅调整目标终点，只有点击 `Stop / Complete` 才正式封账写入历史），历史列表支持补录、编辑时间与删除，并在图表库中叠加断食阴影区间。
- 按照 Nourishing 既定界面收敛约定，断食入口集中在 `More > Fasting` 与 `Discover > Dashboard` 断食卡片，不在日记页顶部和月历圆点中重复堆叠断食横幅。

### 8.2 体态快照（Progress Snapshots）

- 在 `Discover > Snapshots` 中通过相机拍摄（含前后摄切换）或相册选图上传 `.jpg`/`.png` 体态照片，入库时自动抓取当日当时的关键身体测量快照（体重、身高、体脂率、年龄/BMI）随照片固化保存（[Snapshots](https://support.cronometer.com/hc/en-us/articles/360018570251-Snapshots)）。
- **隐私安全硬约束**：客户端离线队列暂存原图期间严格限制在当前登录账号分区内；服务端持久化存储前必须校验图像合法性并**彻底剥离 EXIF 拍摄位置与设备元数据**，所有图片读取通过鉴权私有媒体接口并禁止公开缓存。支持后续离线编辑快照日期、说明备注与删除。

### 8.3 通知提醒、备份导出、批量清理与安全删号

- **浏览器推送通知与条件提醒（Notifications & Reminders）**：
  - 在 `More > Account > Notifications` 提供本地立即响应的当前浏览器通知总开关（后台异步完成 Web Push VAPID 订阅/退订）及提醒排程管理。
  - 支持条件触发规则：例如设定的餐组在到点时“尚未记录任何食物”才发推送、距离上次记录体重满 $N$ 天触发称重提醒，以及计划断食开始/结束提醒（[Mobile Account Notifications](https://support.cronometer.com/hc/en-us/articles/360051718511-Mobile-Account-Notifications)）。
- **数据导出与便携备份（Export & Backup）**：
  - 支持按日期区间导出标准 CSV（每日营养汇总、食物记录、运动、生物指标、笔记）以及完整工作区 JSON 备份与恢复预览（恢复前对比当前与备份的各类记录条数及照片数，提示周期断食自动暂停策略，需二次确认后原子切换生成代次 `generation`）。
- **区间批量删除（Bulk Delete Diary Data）**：
  - 按预设或自定义起止日期及勾选的记录类型（食物、运动、生物指标、笔记等），经当前密码验证与风险确认后批量清除，操作不可逆但不得误伤自定义食物库与目标设置（[Account Settings](https://support.cronometer.com/hc/en-us/articles/360018760151-Account-Settings)）。
- **账户安全与两阶段彻底删号（Account Security & Deletion）**：
  - 修改姓名走本地乐观队列秒回；修改邮箱、密码与执行删号强制要求输入当前密码重认证（敏感密码仅驻留内存请求体，绝不写入 `localStorage` 或缓存）。
  - 删号采用**准备收据 + 确认执行**两阶段设计：输入密码、选填离开原因反馈并勾选不可恢复确认框后提交，立即吊销会话、清空本机离线私有存储，并由后台清理任务分批彻底抹除全部历史代次记录、私有照片、推送订阅、命令收据及认证账号，同时通过 `HttpOnly` 短期删除状态收据允许同一浏览器查看清理完成进度。

---

## 9. 核心验收不变量清单（Acceptance Invariants）

1. **零阻塞乐观交互**：所有日记增删改、目标与显示开关、自定义库编辑与名称修改在持久化到本地 IndexedDB 后立即更新 UI，无阻塞全屏等待，无底部多余“已保存”提示条。
2. **多账号零串号隔离**：任何离线快照、响应缓存、待同步队列与暂存照片均绑定账号 ID 与会话上下文令牌；会话过期、退出登录或切换账号时立即锁死或清空前序账号私有缓存，延迟返回的网络包不得写入新账号存储。
3. **营养计算前后端逐位一致**：端侧离线投影引擎与服务端权威计算共用同一套领域逻辑（十进制高精度克重缩放、食谱生熟重换算、16 小时活动抵扣、TEF、净碳水能量守恒、17 项单科封顶评分与数据置信度）。
4. **重复与打卡时间轴纯净**：`Repeat Items` 绝不静默污染过去或未来日期；`Streaks` 绝不因补录历史日期而虚增；`Macro Scheduler` 改绑星期绝不篡改历史达标结果。
5. **外部输入零越权**：网页食谱抓取必须拦截内网/回环/元数据地址（防 SSRF）；AI 拍照、语音与 Coach 输出必须经确定性 Schema 校验，且所有入账变更均由用户显式确认触发。
