# Nourishing（Cronometer 全功能复刻）系统设计文档

> [!IMPORTANT]
> 本设计以 Obsidian 知识库中的 Staff 级系统设计方法论为纲领（对齐 `[[Learner Profile]]`、`[[SD - 5 Keys to Staff-Level System Design Interviews]]`、`[[SD - Delivery Framework]]`、`[[SDQ - Design Dropbox]]`、`[[SD - Strava]]`、`[[SD - Dealing with Contention]]`、`[[SD101 - Idempotency]]`、`[[AIAGENT - Agent Security]]` 与 `[[SRE101 - Overload and Cascading Failures]]`），结合 [cronometer-prd.md](./cronometer-prd.md) 的完整产品规格与 PWA / Appwrite 云端运行环境，给出可落地的目标系统架构与演进蓝图。

---

## 1. 设计哲学：从 Obsidian 知识库提炼的八条架构准则

把通用分布式系统套路生搬硬套到个人营养追踪应用上，往往会在不需要扩展的地方堆砌微服务与分布式锁，却在真正决定体验的地方（弱网阻塞、跨年账本膨胀、多端离线冲突、外部输入安全）留下硬伤。对照知识库中的 Staff 标尺，本系统遵循以下八条准则：

| 准则 | 知识库理论锚点 | 在 Nourishing 系统中的架构落点 |
| :--- | :--- | :--- |
| 1. 抓核心矛盾，狠砍伪复杂度 | `[[SD - 5 Keys to Staff-Level System Design Interviews]]`、`[[Learner Profile]]` | 用户日记严格按 `owner_id` 私有隔离，不存在多租户抢同一行热数据的秒杀争用。真正的工程难点在于**端侧 `<50ms` 离线乐观交互、长期时间序列下的有界 I/O、多源食物检索与食谱 DAG 确定性重算、以及慢外部依赖（AI/爬虫）隔离**。单数据库 + 静态分片包能解决的场景，绝不引入复杂中间件。 |
| 2. 客户端作为主动计算与暂存节点 | `[[SD - Strava#1) How can we support tracking activities while offline?]]`、`[[LLD - Design Principles]]` | 借鉴 Strava 离线运动记录模式，把零 I/O 的营养、能量、生酮、评分领域计算编译为前后端同构纯函数内核；端侧 IndexedDB 同时承担视图热缓存与持久化写队列（Outbox），彻底消除 Cronometer 原版处处等网络 Spinner 的体验缺陷。 |
| 3. 双通道同步：提示保速度，游标保真相 | `[[SDQ - Design Dropbox#Realtime and recovery]]`、`[[Connection - Uber Ride-Hailing System Architecture]]` | 跨标签页 `BroadcastChannel` 与后台唤醒仅作新鲜度提示（Hint）；断网重连、冷启动与多设备收敛一律通过单调递增序号 `change_seq` 走游标增量同步（`GET /api/sync/changes?cursor=`），保证不丢不重。 |
| 4. 按增长斜率与查询模式分层建模 | `[[SD - Data Modeling]]`、`[[SD - Time Series Databases]]` | 严禁把“有界低频配置/自定义库”与“随时间无限增长的日记及 5 分钟一跳的 CGM 血糖流”揉成每次全量读写的巨型聚合对象。按 `(owner_id, day)` 分区明细并维护每日预聚合摘要（Daily Rollup），让 90 天报表读取复杂度保持 $O(W)$（窗口天数）而非历史总行数 $O(N)$。 |
| 5. 细粒度条件写与先占坑幂等协议 | `[[SD - Dealing with Contention]]`、`[[SD101 - Idempotency]]`、`[[SDA - Consistency Models]]` | 写操作采用带幂等键（`Idempotency-Key`）与载荷指纹（`fingerprint`）的原子占坑机制（同键异体返 `422`）；乐观并发控制（CAS）收敛到“被修改实体或目标日期分片”粒度，避免改一个显示开关导致离线记的一顿午饭因全局哈希变化而冲突丢弃。 |
| 6. 大对象与元数据两阶段提交 + 引用计数 GC | `[[SD - Handling Large Blobs]]`、`[[SDQ - Design Dropbox#3. Data model design]]` | 照片二进制进对象存储，图片归一化与 EXIF 剥离在事务外完成；元数据事务提交后才对业务可见，并通过 `media_objects.ref_count` 与孤儿索引表驱动后台定向回收，杜绝悬空文件泄漏与全桶扫描。 |
| 7. 派生索引原子切换与端云双层检索 | `[[SDA - Search Indexing at Scale]]`、`[[SD - Caching]]` | 搜索索引视为权威食物库的只读派生副本，通过不可变代次（`generation`）构建与头指针原子切换发布；端侧缓存 1 MB 紧凑搜索索引 + 9 MB 分片压缩营养包服务 3.5 万权威全食物离线秒搜，百万级商业品牌条码走服务端索引与限流代理。 |
| 8. 致命三角隔离、强模式输出与过载削峰 | `[[AIAGENT - Agent Security]]`、`[[AIAGENT - Agent Reliability]]`、`[[LLM101 - Structured Output and Tool Calling]]`、`[[SRE101 - Overload and Cascading Failures]]` | 网页食谱导入与 AI 识别处于“外部不可信输入 + 私密健康上下文”边界：抓取器做 DNS 绑定防 SSRF 并在无工具、无用户隐私的隔离 Worker 池运行；LLM 强制走 Schema 受限输出 + 确定性食物库映射 + 用户确认门控；慢依赖配置独立并发槽位上限与熔断降级，保护核心日记读写 Goodput。 |

---

## 2. 需求收敛与改变架构的数量级估算

遵循 `[[SD - Delivery Framework]]`，这里只列出决定存储拆分、缓存层级与网络协议的关键量化指标与推算。

### 2.1 非功能需求与服务等级目标（SLO）

- **交互延迟**：端侧日记增删改、份量缩放、设置开关、Discover 四子页切换本地响应 `p99 < 50 ms`；已缓存视图热启动首屏渲染 `< 300 ms`，冷启动 `< 1.2 s`。
- **端侧包体积与请求预算**：首屏 JS 包 `<= 1.5 MB`（gzip）、CSS 包 `<= 100 KB`（gzip），首屏关键 JS/CSS 请求数各 `<= 5`。
- **检索与同步延迟**：离线食物检索 `< 15 ms`；在线食物与条码检索 `p95 < 150 ms`；常规增量命令同步 `p95 < 250 ms`；拍照 AI 解析与外部食谱抓取 `p95 < 6 s`（硬超时 `20 s`）。
- **可用性与持久性**：端侧离线日记读写可用性 `100%`（不依赖外网）；本地已确认入队操作持久性 RPO `= 0`（IndexedDB 事务落盘后才关闭编辑器）；云端数据库 RPO `<= 15 min`、RTO `<= 1 hour`（配合每日脱机校验归档备份）。
- **安全与隐私**：全站严格 CSP（`default-src 'self'`，禁内联脚本与内联样式）、`__Host-` 前缀 `HttpOnly; Secure; SameSite=Strict` 会话 Cookie、跨账号端侧缓存零可见性、上传照片 `100%` 剥离 EXIF/GPS。

### 2.2 决定架构分水岭的三组估算

1. **食物库分层阈值（为什么基础库能全量下发端侧，品牌库不能）**：
   - 7 国实验室权威基础库（USDA Foundation/SR/FNDDS、CNF、CoFID、AFCD、NEVO、BLS、Frida）合并去重后约 `35,000` 条食物。
   - 搜索元数据（ID、折叠名称、分类标签、数据源、优先级、常用克重）经元组紧凑编码后仅约 **1.0 MB**；完整 95+ 营养素与份量表采用字典编码并按每片 `256` 条食物切分为 `137` 个独立 Gzip 分片后，总大小约 **9.0 MB**（单分片约 **65 KB**）。现代手机浏览器 IndexedDB 可轻松驻留这 10 MB 静态只读资产，点击单条食物按分片二分查找并流式解压仅需 `< 5 ms`，彻底攻克 Cronometer 离线无法查全食物的痛点。
   - 反观全球商业品牌条码库（Open Food Facts + USDA Branded）超过 `200 万` 条，原始营养与配料数据逾 `4 GB`，不可全量塞入 PWA，必须采用**“云端检索/扫码 + 命中的已用品牌词条自动固化为个人库不可变快照（Captured Snapshot）”**，使常吃包装食品二次离线记录同样零网络依赖。
2. **单用户 5 年状态膨胀推算（为什么绝对不能每次读写拉取全量工作区）**：
   - **配置与自定义库面**：个人档案、目标策略、宏量周模板、自定义食物/食谱/餐食与已捕获的常吃食物快照，5 年通常稳定在 `500–2,000` 行以内（JSON 约 `0.5–2 MB`），属于**有界集合**。
   - **日常日记明细面**：重度用户每天记录约 `15` 条饮食、`2` 条饮水/运动、`3` 条生物指标与笔记，共 `20` 条/天；5 年累计约 `36,500` 条（JSON 约 `15–25 MB`）。若按每页 100 行全量串行拉取并做全量 SHA-256 校验，单次未命中缓存的 API 请求就要跑 **365 次数据库分页往返**（耗时 `6–12 秒`），直接击穿交互预算。
   - **CGM 连续血糖流**：每 5 分钟 1 个采样点 = `288` 点/天 = **`105,120` 点/年**。若每个点存为单条 `biometrics` 记录，不到 1 年就会突破 10 万行上限并把后台提醒 Worker 内存撑爆；而若按 `(owner_id, metric='cgm', day)` 聚合为**单日紧凑采样块**（288 个 `[minuteOffset, mgDl]` 二元组，JSON 仅 `~3.2 KB/天`，Delta 压缩后 `< 1 KB/天`），1 年仅 `365` 行、总计约 `1.1 MB`！
3. **跨月报表聚合成本（为什么需要 `Daily Rollup`）**：
   - 当用户打开 `Discover -> Report` 查看“过去 365 天营养均值”或打开“1 年铁摄入 vs 铁蛋白趋势图”时，若每次现场拉取 365 × 15 = `5,475` 条原始饮食记录并递归展开嵌套食谱 DAG，前后端都要承受高昂延迟；若每次写入某日日记时同步更新该日的 `daily_rollup`（单行含当日 95 项营养素总和、补剂分项总和、已知覆盖计数 `known_mask`、运动消耗与完成标志，约 `2 KB/天`），查一整年报表只需顺序读取 `365` 行预聚合记录（约 `730 KB`），计算耗时降至 `< 10 ms`。

---

## 3. 核心实体与四平面数据模型设计

按照 `[[SD - Data Modeling#Schema Drivers]]`“由访问模式与一致性边界反推 Schema”的原则，将持久化存储划分为四个职责正交的数据平面（既可直接落于 PostgreSQL，也可无缝映射至 Appwrite TablesDB + Storage）：

```mermaid
erDiagram
    USERS_PROFILES ||--|| USER_SETTINGS_TARGETS : "owns"
    USERS_PROFILES ||--o{ LIBRARY_ITEMS : "owns custom & captured foods/recipes/meals"
    USERS_PROFILES ||--o{ DIARY_DAYS : "partitioned by (owner_id, day)"
    USERS_PROFILES ||--o{ SENSOR_DAY_CHUNKS : "high-freq CGM/HR blocks by (owner_id, kind, day)"
    USERS_PROFILES ||--o{ FASTING_RECORDS : "active & historical fasts"
    USERS_PROFILES ||--o{ PROGRESS_SNAPSHOTS : "photo + vitals capture"
    USERS_PROFILES ||--o{ MEDIA_OBJECTS : "ref-counted private blobs"
    USERS_PROFILES ||--o{ WORKSPACE_SYNC_LOG : "monotonic change_seq feed"
    USERS_PROFILES ||--o{ COMMAND_RECEIPTS : "TTL-indexed idempotency store"

    DIARY_DAYS {
        string owner_id PK
        string day PK "YYYY-MM-DD (user wall-clock)"
        int day_version "per-day optimistic CAS counter"
        boolean completed
        json entries_json "ordered entries, exercises, discrete biometrics, notes"
        json rollup_all_json "precomputed 95-nutrient totals + coverage + TDEE inputs"
        json rollup_no_supp_json "totals excluding supplements for instant report toggle"
        bigint updated_seq "last change_seq touching this day"
    }

    LIBRARY_ITEMS {
        string owner_id PK
        string item_id PK "food / recipe / meal / catalogSnapshot ID"
        string kind "food | recipe | meal | snapshot"
        int item_version "per-item CAS version"
        boolean retired
        string sort_key "lexicographic / fractional order (no O(N) index shift)"
        json payload_json "nutrients, portions, cookedWeight, or DAG ingredients"
        string upstream_digest "SHA-256 of canonical nutrition facts"
        bigint updated_seq
    }

    SENSOR_DAY_CHUNKS {
        string owner_id PK
        string metric_kind PK "cgm | hr_stream | sleep_stages"
        string day PK "YYYY-MM-DD"
        string unit "mg/dL | bpm"
        json samples_compact "[[offsetSec, val], ...] sorted & deduplicated"
        json summary_stats "min, max, mean, sd, in_range_sec, coverage_sec"
        bigint updated_seq
    }

    MEDIA_OBJECTS {
        string owner_id PK
        string media_id PK "SHA-256 of normalized sRGB JPEG"
        string namespace PK "meal_photos | note_photos | progress_photos"
        string storage_file_id "bucket object key"
        int ref_count "active references across snapshots/notes/entries/recoveries"
        string status "staged | active | orphaned"
        datetime gc_eligible_at "indexed for O(due) background sweep"
    }

    WORKSPACE_SYNC_LOG {
        string owner_id PK
        bigint change_seq PK "strictly monotonic per owner"
        string generation "active workspace generation UUID"
        string entity_plane "settings | library | diary_day | sensor_day | fast | snapshot"
        string entity_key "e.g. 2026-12-29 or item_id"
        string op "upsert | delete | generation_reset"
        datetime committed_at
    }
```

### 3.1 关键建模取舍与不变量

1. **消灭数组下标 `position` 引起的 $O(N)$ 写放大**：
   - 在单日分桶 `diary_days` 内，一天通常只有 `10–30` 条记录，单日 `entries_json` 仅 `3–8 KB`；餐组内拆解餐食（Explode Meal）或拖拽调整顺序只重写**当天这一行**，数据库写入恒为 **$O(1)$（1 行更新）**，绝不波及其他 1,800 天的历史行。
   - 在跨日共享的 `library_items`、`fasting_records`、`progress_snapshots` 等集合中，严禁把全表数组下标 `position = 0..N-1` 存为列；排序统一使用业务时间戳 `(date, time, id)` 或稀疏词典序键 `sort_key`（Fractional Indexing），使任意单条插入或删除只触碰 1 行。
2. **双口径每日预聚合（`rollup_all_json` 与 `rollup_no_supp_json`）**：
   - `Nutrition Report` 最核心的交互是动态切换日期区间、`All / Non-Empty / Complete Days` 与 `Include Supplements` 开关。在 `diary_days` 行上同时持久化“含补剂汇总”与“不含补剂汇总”及当日记录数、完成态标志，可让任意跨度（7 天至 5 年）的报表切换完全化简为向量加法，无需在读取路径上反复解析数千条食物详情。
   - **食谱修改后的 Rollup 级联策略**：当用户新增食物入账时，若引用的是公共食物库，系统按原食物版本固化 `snapshot` 到 `library_items`（上游公共库升级不篡改历史日记）；当用户主动编辑自己的 `Custom Food` 或 `Custom Recipe` 时，通过反向依赖图找出引用该条目的 `diary_days`：近 90 天热窗口在同事务或微批内立即重算 Rollup，超过 90 天的历史归档日打上 `rollup_stale = true` 标记，在下次长周期报表读到时惰性重算并回写（Write-back repair）。
3. **CGM 连续时间序列块化（`sensor_day_chunks`）**：
   - 借鉴 `[[SD - Time Series Databases#Delta Encoding and Compression]]`，将高频血糖采样与手工离散指尖血糖分离：连续流按自然日分块存储紧凑点阵与预计算的连续覆盖时长（`coverage_sec`）及梯形积分/分段时长占比（真 `Time-in-Range %`），既避免引入独立 TSDB 的运维负担，又将行数压缩 `288 倍`。
4. **可安全回收的 `media_objects` 引用计数表**：
   - 借鉴 `[[SDQ - Design Dropbox#Durable SQL boundary]]` 中的 `chunk_refcounts`，每张归一化照片以内容哈希 `media_id` 唯一标识。上传准备阶段写入 `status = 'staged', ref_count = 0, gc_eligible_at = now + 2h`；日记/快照/笔记事务提交时在同一数据库事务中将 `ref_count + 1, status = 'active'`；删除快照、替换笔记图片或清理旧恢复代次时将 `ref_count - 1`，一旦归零即置 `status = 'orphaned', gc_eligible_at = now + 24h`。后台清理 Worker 仅按 `(status, gc_eligible_at)` 索引精确捞取到期孤儿调用 `deleteFile`，时间复杂度从 $O(\text{全站总文件数})$ 降至 $O(\text{实际待删文件数})$。

---

## 4. 系统接口契约与增量同步协议

遵循 `[[SD - API Design]]` 与 `[[SD101 - Idempotency]]`，所有用户身份一律从 `__Host-nourishing_session` 服务端验签提取；所有写接口强制校验 `Origin`（防 CSRF）、`Content-Type: application/json`、流式请求体字节上限（鉴权在读大包之前 `prebody` 执行）与客户端幂等键。

### 4.1 核心同步与读写接口

| 分类 | 方法与路径 | 请求契约要点 | 响应与设计语义 |
| :--- | :--- | :--- | :--- |
| 会话与引导 | `GET /api/bootstrap?date=YYYY-MM-DD&window=14` | Cookie 鉴权 | 一次往返返回：`account`、`settings_targets`、`library_items` 摘要、近 14 天 `diary_days`、当前活跃断食及 `head_seq`。冷启动 1 次请求即可喂饱离线引擎。 |
| 游标增量追平 | `GET /api/sync/changes?cursor=<seq>&generation=<uuid>` | `cursor`: 本地已确认的最大 `change_seq` | 若 `generation` 不匹配（如发生过备份全量恢复），返回 `409 {resetRequired: true}` 触发快照重置；否则按 `change_seq ASC` 分页返回变更实体批次与 `next_cursor`。 |
| 历史窗口按需读 | `GET /api/diary/days?from=YYYY-MM-DD&to=YYYY-MM-DD` | 日期跨度上限（如单次 $\le 93$ 天明细，或 `mode=rollup` 最多 5 年） | 仅按 `(owner_id, day)` 范围索引扫描请求窗口，读写复杂度严格与窗口宽度 $W$ 成正比。 |
| 幂等命令批总线 | `POST /api/commands` | `{generation, commands: [{requestId, baseVersion, scope, type, payload}]}` | 支持单条或离线重连微批（最多 25 条）按序提交；每条命令独立检查 `command_receipts`，成功返回 `{results, headSeq}`。 |
| 媒体两阶段上传 | `POST /api/media/prepare` → 随 `POST /api/commands` 提交 | `prepare` 接收原始图片字节/DataURL（上限 `8 MiB`），校验魔数、重编码 sRGB JPEG、剥离 EXIF | `prepare` 落盘 `private-media` 并登记 `media_objects(staged)`，返回签名 `mediaTicket`；业务命令提交时原子切换为 `active`。 |
| 公共食物库分发 | `GET /api/catalog/search-index`、`GET /api/catalog/nutrition-pack` | 支持 `If-None-Match` 强/弱 `ETag` 协商 | 返回 `304 Not Modified` 或带不可变版本哈希的紧凑搜索元组与 256-food Gzip 分片包。 |
| 隔离外部代理 | `POST /api/photos/analyze`、`POST /api/text-log/parse`、`POST /api/recipe-import`、`POST /api/barcode/lookup`、`POST /api/coach/prompt` | 挂接租户级 + 全局双层分布式限流（`429 + Retry-After`） | 只返回结构化预览草案与带硬过期上界的签名 `reviewToken`，**绝不直接改动用户账本**。 |

### 4.2 幂等收据与签名评审令牌（Review Token）安全边界

1. **先占坑后执行（Claim-Perform-Replay）**：
   - `command_receipts` 以 `rowId(owner_id, request_id)` 为主键，包含 `(owner_id, expires_at)` 二级索引，保留期设为 **`14 天`**（覆盖跨洲旅行/长途断网后重连的队列重放周期，到期由后台定时按索引分批清理）。
   - 收到 `requestId` 时先比对请求载荷 SHA-256 `fingerprint`：若 `requestId` 已存在且 `fingerprint` 一致，直接重放已保存响应；若 `requestId` 相同但 `fingerprint` 不同，立即按 `[[SD101 - Idempotency#Same key, different body]]` 返回 `422 Unprocessable Entity`，防止客户端复用键导致静默吞单。
2. **离线评审令牌的双重时间窗约束**：
   - 用户在线完成拍照识别或扫码后获得签名令牌 `reviewToken`（内含 HMAC 签名的 `{ownerId, kind, digest, issuedAt, expiresAt: issuedAt + 30m, jti}`）。若用户在点击“保存”前恰好进电梯断网，端侧在入队时记录基于服务端时钟基准推算的 `clientSavedAt`。
   - 服务端验收该延迟同步命令时，必须同时满足三条硬规则：
     1. 签名合法且 `issuedAt <= clientSavedAt < expiresAt`（证明用户在 30 分钟有效期内点了保存）；
     2. **`serverNow - issuedAt <= 7 days`**（硬性最大离线宽限上界，拒绝超过 7 天的陈旧令牌，彻底阻断攻击者抓包后伪造 `X-Nourishing-Review-Saved-At` 永久重放）；
     3. 该令牌 `jti` 绑定唯一 `requestId`，一旦消费入账不得换用新 `requestId` 二次铸造记录。

---

## 5. 高层架构与核心数据流

```mermaid
flowchart TB
    subgraph Client["PWA 客户端 (离线优先主动节点)"]
        UI["声明式 UI 层 (<dialog closedby='any'>, CSS Mask, 跟手手势)"]
        Engine["同构确定性领域内核 (Rolldown 打包: 营养/生酮/17项评分/食谱DAG)"]
        IDB[("IndexedDB 账号隔离库\n1. Active Epoch & SessionContext\n2. Hot State & LRU Responses (20MB)\n3. FIFO Outbox & ID Remap Table\n4. 1MB 搜索索引 + 9MB 分片营养包")]
        SW["Service Worker (仅缓存版本化公共静态壳, 严禁进私有数据)"]
        ZXing["本地 ZXing WASM 条码解码"]
        UI <--> Engine
        Engine <--> IDB
        UI --> ZXing
    end

    subgraph EdgeSSR["无状态 SSR 与 API 网关层 (Node 22 / Astro Standalone)"]
        Gate["安全网关: CSP / Origin CSRF / __Host- Cookie / Pre-body 鉴权 / 限流器"]
        SyncSvc["同步与命令服务 (细粒度 CAS / 幂等收据 / Rollup 重算)"]
        SearchSvc["混合食物检索服务 (进程内 SQLite FTS5 + 个人库合并去重)"]
        MediaSvc["媒体清洗服务 (魔数校验 / Sharp 重编码 / EXIF 剥离)"]
        Quarantine["隔离外部网关: DNS-Pinned 食谱 Worker 池 / Gemini 结构化代理 / OFF+USDA 条码代理"]
        Gate --> SyncSvc
        Gate --> SearchSvc
        Gate --> MediaSvc
        Gate --> Quarantine
    end

    subgraph Storage["持久化与对象存储层 (Appwrite TablesDB & Buckets)"]
        MetaDB[("TablesDB\n- Bounded: profiles, settings, library_items\n- Windowed: diary_days, sensor_day_chunks\n- Sync/Ops: sync_log, receipts, lifecycle, dispatches")]
        PrivBucket[("private-media Bucket\n(按用户 ACL 隔离 JPEG + media_objects 引用计数)")]
        CatBucket[("catalog-index Bucket\n(不可变代次字典压缩索引包)")]
    end

    subgraph Workers["后台异步与定时任务层 (Private Functions)"]
        Sched["断食与条件提醒调度器\n(单次延迟唤醒 + 小时级巡检自愈)"]
        Cleanup["生命周期与 GC Worker\n(两阶段删号 / media ref_count=0 回收 / 过期收据清理)"]
    end

    IDB <== "乐观异步命令 / 游标增量追平" ==> Gate
    SW -. "静态资源版本切换" .-> UI
    SyncSvc <--> MetaDB
    SearchSvc <--> CatBucket
    SearchSvc <--> MetaDB
    MediaSvc <--> PrivBucket
    MediaSvc <--> MetaDB
    Sched <--> MetaDB
    Cleanup <--> MetaDB
    Cleanup <--> PrivBucket
```

### 5.1 启动、会话绑定与 Stale-While-Revalidate 读取流

1. **零串号快速恢复（Session Binding）**：服务端在 `GET /diary` 响应头/Meta 中注入 `sessionContext = SHA256('nourishing-device-context\0' + sessionSecret)`（不含明文凭证，独立 PWA 冷启动漏带 `SameSite=Strict` Cookie 时通过轻量同源 `/api/account/session-context` 补取）。只有当本机 IndexedDB `meta.active` 未被锁定且 `sessionContext` 完全一致时，才允许立即用本地缓存渲染首屏，同时后台异步校验 `/api/account`；一旦返回 `401` 或账号不匹配，立即旋转 `epoch`、置 `cacheLocked = true`、清空 DOM 与响应缓存并跳回 `/login`，实现 `[[SDA - Consistency Models#Session guarantees]]` 要求的单会话严格单调读与跨账号物理隔离。
2. **三级无感读取链**：
   - 命中 IndexedDB 响应缓存（`< 30s` 新鲜期内）→ `< 5 ms` 直接返回（叠加本地未同步 `Outbox` 变更投影 `overlayPendingResponse`）；
   - 缓存已过 30 秒 → 立即返回旧值渲染界面，同时后台发起去重刷新请求（仅当页面无打开的模态编辑器 `<dialog open>` 且数据确实变化时平滑热更新）；
   - 未命中响应缓存（如首次滑到新日期或打开报表/图表）→ 直接调用本地同构引擎 `localViewForPath` 基于本地快照在 `1–10 ms` 内算出完整视图立即展示，绝不让用户干等网络。

### 5.2 乐观写入、临时 ID 依赖链重映射与冲突隔离箱

用户在弱网下连续执行“① 新建自定义食物 `temp-food-1` → ② 把 `temp-food-1` 加进自定义食谱 `temp-recipe-2` → ③ 把 `temp-recipe-2` 记入今日午餐 → ④ 修改午餐克重”四个动作：
1. 每一步都在单个 IndexedDB `readwrite` 事务内写入 `pending` 队列并立即关闭编辑器刷新 UI；若本地磁盘满导致 IDB 写入失败，事务回滚并保持编辑器打开报错，绝不伪造成功假象。
2. 网络恢复后，跨标签页通过 `navigator.locks('nourishing-offline-sync')` 选举唯一同步协程按 FIFO 顺序排空队列（支持将无媒体依赖的连续轻量命令打包进一次 `POST /api/commands` 减少移动网络 RTT）。
3. 当步骤 ① 收到服务端确认并分配正式 ID `food_abc` 时，`acknowledgeBackgroundWrite` 在同一个 IDB 事务内将 `{ 'temp-food-1': 'food_abc' }` 合并进 `recordIds` 映射表，**原地重写队列后续待发项（步骤 ②③④）中的所有引用 ID**，再移除步骤 ①，崩溃重启后绝不会拿临时 ID 去请求服务端。
4. **细粒度冲突合并与非破坏性冲突隔离（Conflict Stash）**：
   - 采用按日/按实体的细粒度版本后，设备 A 离线改显示设置、设备 B 在线记晚餐互不冲突，双双一次成功。
   - 若两台设备离线编辑了同一条食谱或其中一台将当日锁定为 `Mark Day Complete`，重试后仍返回永久 `409 / 422` 时：为了遵守“日常使用不弹窗打断用户、不阻塞后续无关队列”的产品原则，系统摘除该失败命令继续同步后续队列，但**绝不静默彻底丢弃用户心血**——而是将该被拒命令连同原因写入本地 `conflict_stash`（保留最近 50 条），在 `More -> Account -> Account Data` 底部保留低侵入的“离线未合并记录导出/恢复”入口，做到“主流程零打扰 + 极端冲突零丢数”。

---

## 6. Staff 级深度攻坚（Deep Dives）

### 6.1 隔离外部不可信输入与慢依赖过载保护

对照 `[[AIAGENT - Agent Security#The trifecta]]` 与 `[[SRE101 - Overload and Cascading Failures]]`，系统中存在两类高风险外部交互——**网页食谱抓取**与 **AI 多模态解析/Coach**：

1. **食谱导入器的 SSRF 纵深防御与有界 Worker 池**：
   - 用户输入的 URL 仅允许 `http/https` 且禁带凭证；每次请求及最多 5 次重定向均先做全记录 DNS 解析，校验全部 IP 均为公网单播地址（剔除 `127.0.0.0/8`、`10.0.0.0/8`、`169.254.169.254`、Azure `168.63.129.16`、IPv6 ULA/Link-local 及 IPv4-mapped IPv6），并将校验通过的 IP 直接 Pin 进 `http.request` 自定义 `lookup` 回调，根除 DNS Rebinding（TOCTOU）攻击；流式解压限制在 `5 MB` 与 `20 s` 超时内。
   - JSON-LD 展开运行在设置 `maxOldGenerationSizeMb: 128` 堆上限且禁用一切外部 `@context` 网络拉取（仅读本地 SHA-256 锁定 `schemaorg-context.json`）的 `worker_threads` 中。
   - **并发控制改进**：严禁用单布尔变量 `let active = false` 把整个进程锁成并发度为 1（会导致两个用户同时导食谱立刻报 `503`）；应采用**固定大小 Worker 池（如 2–4 个常驻/按需 Worker）+ 短有界等待队列（如最大排队 `8` 个、排队超时 `2 s`，超限快速返回 `503` 削峰）**，既防内存打爆，又消除无谓假性拒绝。
2. **AI 拍照 / 自然语言 / Coach 的防幻觉与致命三角拆解**：
   - **切断外发腿与写权限腿**：调用 Gemini 时，模型上下文**不挂载任何写库工具或外发网络工具**；对拍照识别与语音/文本解析，完全不传入任何用户历史隐私数据（纯隔离解析器 Quarantined Reader），强制使用 JSON Schema 受限解码输出 `{items: [{queryName, estimatedGrams, confidence}], hiddenSuggestions: [...]}`。
   - **代码接管数值真相**：绝不采信大模型直接编造的微量营养素数值！模型输出的菜名与克重必须经服务端确定性搜索引擎映射回权威食物库（`catalog-index` 或用户私有库）的真实词条计算营养素；全部结果仅作为待审草案展示在编辑器中，必须由用户点击确认才生成标准幂等命令入账。
   - **Coach 只读降级**：Coach 请求仅注入脱敏后的近期营养汇总统计与目标配置（不含邮箱、密码或原始照片），受每用户 `30 次/10 分钟` 与全局 `120 次/10 分钟` 令牌桶保护；当外部模型超时或配额耗尽时，自动无感降级至本地确定性规则引擎生成营养缺口诊断，保证功能永不开天窗。

### 6.2 零写放大生命周期门控与 $O(\text{owned})$ 账户彻底销毁

1. **读写分离的账户删除门控（消除 GET 请求 5 倍写放大）**：
   - 账户删除属于极低频操作，而日记与图表读取是最高频路径。严禁在每次只读 `GET` 请求前后向数据库插入、更新再删除 `account_operations` 行（这会把每次冷启动预热放大成近百次数据库写事务）。
   - **优化协议**：
     - 只读 `GET` 请求仅读取 `account_lifecycle[ownerId]`（可在进程内做 `2–5 秒` 短 TTL 缓存，一旦状态为 `deleting` 立即拒绝 `403/401`），**零数据库写入**；只读请求不修改持久化状态，无需等待排空。
     - **仅有副作用的写请求与多步媒体上传**才需要登记 `account_operations` 活跃令牌（或直接在写入事务内对 `account_lifecycle[ownerId]` 做 `state === 'active'` 条件校验，使任何晚于删号宣告的写事务在提交点自动原子回滚！）。此举可直接砍掉日常浏览路径上 **100% 的门控写流量**。
2. **严格基于所有权索引的两阶段删号状态机**：
   - 准备阶段（`prepare`）重验密码、锁定 `userCreatedAt`（防止用户 ID 被底层平台复用误删新号）、加密保存退坑反馈并签发 `HttpOnly` 状态收据；确认阶段（`confirm`）原子翻转 `account_lifecycle.state = 'deleting'` 并吊销全部登录会话。
   - 后台分批清理阶段必须保证**每一步复杂度仅与该被删用户的自有数据量 $O(M_{\text{user}})$ 成正比**，严禁全表无索引扫描或全桶遍历：
     - 所有按用户归属的表（包括 `command_receipts`、`media_objects`、`diary_days`、`sensor_day_chunks`、`sync_log`）必须建有以 `ownerId` 为前导列的索引；
     - 私有媒体清理直接通过 `media_objects`（含 `staged`、`active`、`orphaned` 全状态）按 `ownerId` 索引逐页删除底层 `private-media` 文件，并在上传入口强制“先写 `media_objects(staged)` 记录、再写存储桶文件”的顺序不变量（Write-Ahead Metadata Intent），从而彻底免除代价高昂且随全站用户规模线性恶化的 `storage.listFiles` 全桶扫描。

### 6.3 跨时区墙上时间（Wall-Clock）条件调度与灾备体系

- **定义与触发实例分离（`[[SD - Job Scheduler]]`、`[[SD - Notification System]]`）**：
  - 用户的断食周期与用餐提醒全部以 `IANA TimeZone + 本地墙上时间（如 America/Chicago 19:00）` 存储。每次设置变更或触发完成后，由 Temporal 时区库结合夏令时（DST 跳变自动顺延、重叠时段只触发一次）算出下一次精确 UTC `dueAt` 写入 `reminder_dispatch` / `fasting_dispatch`，并创建单次延迟执行任务，同时由每小时巡检任务（按 `repairAt` 索引扫描超时未结任务）兜底防单次调度丢失。
  - 发送 Web Push 前做原子幂等占坑（`push_deliveries` 指纹唯一键）并现场检查触发条件（如目标餐组今日确实尚无食物记录）；遇到浏览器返回 `404 / 410 Gone` 自动摘除失效订阅端点。
- **可验证灾备（`[[SRE101 - Backups and Disaster Recovery]]`）**：
  - 区分高可用副本与可回滚备份：线上保留不可变恢复代次（`workspace_recoveries`，支持全量导入或误操作后零重传秒级回拨代次指针），线下通过只读受限密钥执行每日脱机全量+照片哈希校验备份（读前读后双验 `revision`、全量校验照片字节 SHA-256、原子重命名发布、保留 14 份历史归档），定期在隔离测试账号上演练恢复闭环以实测真实 RTO。
