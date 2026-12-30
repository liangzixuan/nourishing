# Nourishing (`v1.2.19`) 架构与实现全面审计报告

> [!IMPORTANT]
> **审计总结**：Nourishing 当前版本（`v1.2.19`）在**离线优先乐观交互、前后端同构领域计算、7 国权威食物库分片离线检索、SSRF/CSP/EXIF 安全纵深防御**以及 **Cronometer Gold 全功能免费化**五个维度上已经明显超越原版 Cronometer；但对照 [nourishing-system-design.md](./nourishing-system-design.md) 的 Staff 级系统设计标尺，后端存储读写与生命周期清理层仍存在 **3 项 `P0` 级规模化扩展瓶颈、4 项 `P1` 级安全/写放大/资源泄漏缺陷及 2 项 `P2` 级运维与一致性瑕疵**。

---

## 1. 八大架构维度总览评分表

| 审计维度 | 对标 Obsidian 设计准则 | 成熟度评级 | 现状核心判断 |
| :--- | :--- | :--- | :--- |
| 1. 端侧乐观交互与离线可用性 | `[[SD - Strava]]` 端侧主动节点 | **优秀（超越原版）** | 三级读取链 + 单事务 ID 重映射 Outbox + 10 MB 离线食物库，彻底消除了原版断网瘫痪与同步网络转圈。 |
| 2. 领域计算与营养模型精度 | `[[LLD - Design Principles]]` 纯函数内聚 | **优秀** | 前后端共用同一套零 I/O 领域模块，覆盖 250+ 营养素描述符、食谱三态 DFS 防环、16 小时活动抵扣、TEF、生酮与评分。 |
| 3. 数据建模与时间序列扩展性 | `[[SD - Data Modeling]]`、`[[SD - Time Series Databases]]` | **高风险（`P0`）** | `owner_family_day` 索引形同虚设，每次未缓存读写均全量分页拉取并 SHA-256 校验整个账号历史；数组 `position` 列引发 $O(N)$ 移位写放大。 |
| 4. 并发控制、幂等与冲突恢复 | `[[SD - Dealing with Contention]]`、`[[SD101 - Idempotency]]` | **中等偏强（含 `P1`）** | `command_receipts` 先于版本校验避免丢包重发重复入账，但 `command_receipts` 缺 `ownerId` 索引与 TTL，且二次冲突静默丢单无找回缓存。 |
| 5. 二进制媒体生命周期与 GC | `[[SD - Handling Large Blobs]]`、`[[SDQ - Design Dropbox]]` | **需整改（`P0` / `P1`）** | 图片魔数校验与 EXIF 剥离极严密，但删快照/改笔记图不回收存储桶孤儿文件，且删号流程对共享多租户存储桶做全桶扫描。 |
| 6. 食物库检索与派生索引同步 | `[[SDA - Search Indexing at Scale]]` | **优秀（含 `P2`）** | 不可变代次构建 + 进程内 SQLite FTS5 + 端侧 256-food Gzip 分片架构干净；仅外部条码全局限流与 `DEMO_KEY` 回退需加固。 |
| 7. 外部不可信输入与 AI 安全边界 | `[[AIAGENT - Agent Security]]`、`[[LLM101 - Structured Output and Tool Calling]]` | **良好（含 `P1` / `P2`）** | DNS Pinning 防 SSRF 与 Worker 隔离到位；但 `X-Nourishing-Review-Saved-At` 未设最大离线年龄导致 `reviewToken` 可被无限期重放，且 JSON-LD Worker 为单并发全局互斥。 |
| 8. 过载保护、门控开销与灾备 | `[[SRE101 - Overload and Cascading Failures]]`、`[[SRE101 - Backups and Disaster Recovery]]` | **中等（含 `P1` / `P2`）** | 世代回滚与脱机 T7 哈希备份扎实；但只读 `GET` 请求每次写删 3 次 `account_operations` 表造成严重写放大，且建库脚本遗漏 `profiles` 与 `login_limits`。 |

---

## 2. 已验证的五大工程优势（应当完整保留的基石）

在动手优化任何瓶颈前，必须明确当前代码库中设计极为出色、绝不能在重构中破坏的五项核心机制：

1. **端云同构确定性计算与 137 分片离线营养包**：
   - 构建脚本 [package-diary-bundle.mjs](../scripts/package-diary-bundle.mjs#L12-L36) 通过 Rolldown 将服务端纯函数模块打包至浏览器端 [local-engine.js](../public/local-engine.js#L31-L289)，使未缓存日期的日记、Dashboard、图表、营养报表、断食与目标预览可在本地 `1–5 ms` 直接算出。
   - [client-nutrition-pack.mjs](../server/client-nutrition-pack.mjs#L10-L30) 与 [local-catalog-nutrition.js](../public/local-catalog-nutrition.js#L35-L196) 将 7 国 34,885 条权威食物编码为 `~1.01 MiB` 搜索元组与 `~9.01 MiB` 按 ID 排序的 256-food Gzip 分片，端侧二分定位单分片流式解压并校验 SHA-256，兼顾小内存占用与全离线检索。
2. **单事务入队与临时 ID 级联重映射 Outbox**：
   - [offline-store.js](../public/offline-store.js#L80-L139) 严格执行“先落盘 IndexedDB 再关编辑器”；收到服务端回执时，`acknowledgeBackgroundWrite` 在同一个 IDB 事务内提取临时 UUID 到正式 ID 的映射（`writeReceiptIdentities`），原地改写队列后续所有未发送命令的关联引用，配合 `navigator.locks('nourishing-offline-sync')`（[background-writes.js](../public/background-writes.js#L203)）根治了多标签页并发重放与父子离线记录断链问题。
   - 会话绑定通过 `SHA256('nourishing-device-context\0' + secret)`（[session-cookie.mjs](../server/session-cookie.mjs#L17)、[diary-startup.js](../public/diary-startup.js#L8-L64)）与随机 `epoch` 票据实现了热启动零等待与登出/过期瞬时锁库。
3. **DNS Pinning 防 SSRF 与沙箱化食谱解析**：
   - [recipe-import.mjs](../server/recipe-import.mjs#L23-L59) 对初始 URL 及最多 5 次跳转的全量 DNS 记录用 `ipaddr.js` 校验公网单播并剔除云元数据 IP，再通过自定义 `lookup` 回调将套接字死锁在已验 IP 上，彻底封堵 DNS Rebinding；JSON-LD 展开运行在 `128 MB` 堆上限且仅加载本地锁定 `schemaorg-context.json` 的独立 Worker（[recipe-jsonld-worker.mjs](../server/domain/recipe-jsonld-worker.mjs#L13-L20)）。
4. **流式前置鉴权、严格 CSP 与多格式恶意图片清洗**：
   - [http.mjs](../server/http.mjs#L18-L135) 强制全站无内联 CSP、`Origin` 严格匹配、`__Host-` Cookie，并在缓冲数兆请求体前先跑 `prebody` 会话鉴权；[photo-images.mjs](../server/domain/photo-images.mjs#L39-L171) 手工扫描 PNG/JPEG 块拦截 APNG 动画炸弹与多图载荷，再用 `sharp` 统一压制为无 EXIF 的 sRGB JPEG；[sentry.mjs](../server/sentry.mjs#L42-L90) 剥离全部请求头、Cookie、Body 与用户 ID。
5. **防 ID 复用的删号保护与无损代次恢复**：
   - [account-deletion.mjs](../server/account-deletion.mjs#L11-L40) 在准备删号时记录不可变的 `user.$createdAt`，防止重试任务误删底层平台同 ID 新建账号；[workspace-generations.mjs](../server/workspace-generations.mjs#L20-L38) 通过只追加新 `generation` 再单点切换 `workspace_heads` 保证备份恢复中途失败零脏写。

---

## 3. 系统设计偏离与代码级缺陷清单（按严重度排序）

### `[P0-1]` 每次读写与提醒唤醒均串行拉取并 SHA-256 校验全量历史记录（`owner_family_day` 索引零使用）

- **违反准则**：准则 4（按增长斜率与查询模式分层建模，`[[SD - Data Modeling]]`、`[[SD - Time Series Databases]]`）。
- **代码定位**：
  - [data-schema.mjs](../scripts/data-schema.mjs#L20)（已建索引 `owner_family_day: ['ownerId', 'generation', 'family', 'day']`）
  - [workspace-generations.mjs](../server/workspace-generations.mjs#L9-L13)（`workspaceRows` 无视 `family`/`day`，按 100 行/页串行拉取该用户全部行）
  - [data-repository.mjs](../server/data-repository.mjs#L11-L17)（`readState` 每次拉全量行并调 `unpackWorkspace`）
  - [data-codec.mjs](../server/data-codec.mjs#L22-L37)（`unpackWorkspace` 对每一行及完整重构对象重算规范化 JSON 的 SHA-256）
  - [workspace-store.mjs](../server/workspace-store.mjs#L210-L255)（每次 `command` 写操作前拉全量 `workspaceRows`，修改后再 `packWorkspace` 重算全量哈希）
- **故障机制与量化爆炸半径**：
  1. **常规 5 年日记墙**：每天 20 条记录 × 1,825 天 + 1,500 条捕获食物 ≈ **38,000 行**（JSON 约 `18–25 MB`）。单次冷缓存 `GET /api/diary` 或任意一次 `POST /api/workspace/command` 都必须串行执行 **380 次 Appwrite `listRows` 网络往返**，仅数据库分页 I/O 就耗时 **`6–12 秒`**，且触及 [backup.mjs](../server/backup.mjs#L10) 的 `20 MB` 硬上限；单次定时提醒唤醒在 `reminder-schedules-store.mjs` 中最多触发 3 次全量读取，直接贴近 Function 60 秒超时线。
  2. **CGM 连续血糖 347 天硬撞墙**：每 5 分钟 1 条血糖 = 288 行/天 = **105,120 行/年**，不到一年就会撞死 `workspace-validation.mjs:3` 的 `maxRecordCollectionRows = 100,000` 校验上限，1,000 页串行拉取耗时逾 `20 秒` 并打爆 `512 MB` 提醒 Function 内存。
- **修复方案**：
  1. **短期止血（不动客户端协议）**：把 `workspace_heads.layout` 升级为维护每个 `family`（或按月分桶 `entries:2026-12`）的子摘要 `familyDigests`，顶层 `head.digest = sha256(familyDigests)`；读单日日记 `GET /api/diary?date=2026-12-29` 只通过现成的 `owner_family_day` 索引拉取配置单例、`foods/recipes/meals` 与目标日期行；写单日日记只校验并更新被触碰的 `family/day` 分桶摘要，立刻把 380 次分页砍到 **3–10 次以内**。
  2. **中期演进**：按系统设计第 3 节落成按日聚合 `diary_days`（内嵌 `daily_rollup`）与按日紧凑块 `sensor_day_chunks`（将 CGM 从 288 行/天压为 1 行/天）。

---

### `[P0-2]` 数组下标 `position` 入库引发单事务 $O(N)$ 移位写放大与无界 `Promise.all`

- **违反准则**：准则 4 & 5（避免无关行锁争用与写放大，`[[SD - Dealing with Contention]]`）。
- **代码定位**：
  - [data-codec.mjs](../server/data-codec.mjs#L12-L16)（每行写入 `position = index`，并在 `unpackWorkspace` 第 28 行强校验 `row.position === index`）
  - [workspace-store.mjs](../server/workspace-store.mjs#L186-L207)（`persistPacked` 只要 `prior.position !== row.position` 就发起 `db.updateRow`，并用无并发度限制的 `await Promise.all(writes)` 一次性并发打向 Appwrite）
  - [workspace.mjs](../server/domain/workspace.mjs#L131-L133) 与 [workspace.mjs](../server/domain/workspace.mjs#L256)（删除早期日记条目 `filter` 或原地拆解餐食 `splice` 改变后续所有元素下标）
- **故障机制与量化爆炸半径**：
  用户若删除或拆解一条较早日期的餐食记录，数组中排在它后面的 10,000 条历史记录的 `position` 全部减 1 或加 $K$。`persistPacked` 会在同一个 60 秒 Appwrite 事务里同时并发轰出 **10,000 个 `updateRow` HTTP 请求**，导致连接风暴、429 限流或事务超时失败。
- **修复方案**：
  废除全数组连续整数 `position === index` 的强约束，改用单调递增或词典序分数排序键（Fractional Indexing，如在 `a0` 与 `a1` 之间插入 `a0V`），使中间插入、拆解餐食或删除旧记录永远只增删改受影响的 **1–$K$ 行**，其余历史行 `position` 零变动；同时对 `persistPacked` 的数据库写入加有界并发池（如 `concurrency = 10`）。

---

### `[P0-3]` 删号任务全桶遍历多租户 `private-media` + 无索引全表扫描 `command_receipts`

- **违反准则**：准则 6 & 8（多租户复杂度隔离与索引驱动清理，`[[SD - Handling Large Blobs]]`、`[[SD - Data Modeling#Access Indexes]]`）。
- **代码定位**：
  - [account-deletion.mjs](../server/account-deletion.mjs#L70-L101)（`filePage` 调用 `storage.listFiles({bucketId: 'private-media'})`，在 `files` 与 `verifyFiles` 两阶段从头到尾翻遍全站所有用户的文件）
  - [account-cleanup-worker.mjs](../server/account-cleanup-worker.mjs#L8)（每小时定时任务每个作业最多推进 `maxStepsPerJob = 4` 步，每步 24 个文件 = `96 文件/小时`）
  - [data-schema.mjs](../scripts/data-schema.mjs#L19) 与 [account-deletion.mjs](../server/account-deletion.mjs#L69)（`command_receipts` 表 `indexes: []`，删号却执行 `Query.equal('ownerId', owner)`）
- **故障机制与量化爆炸半径**：
  1. 当多用户共享的 `private-media` 桶积累到 `100,000` 张照片时，即便被删账号自己 **1 张照片都没有**，关闭浏览器后仅靠每小时后台 Worker 跑完 `files` + `verifyFiles` 两轮全桶扫描也需要 $200,000 / 96 \approx 2,083$ 小时（**约 87 天**）才能完成账号注销，并阻塞后续排队的删号任务（每次仅取最旧 5 个）。
  2. `command_receipts` 永不过期且无 `ownerId` 索引，随着全站累计写入达到百万条，删号时的 `rows:5` 与 `verifyRows:5` 每次查询都会触发全表扫描超时。
- **修复方案**：
  1. 为 `command_receipts` 补齐 `index('owner', ['ownerId'])` 与 `expiresAt` 索引（保留 14 天后由 `account-cleanup` 自动清理）。
  2. 在所有上传入口（`photos/save`、`snapshots/save`、`note-photos/save`、`backup/media`）坚持**先写 `workspace_media`（含 `staged` 状态）再传 `private-media` 文件**（由于 `fileId = rowId(owner, namespace, sha256)` 确定性派生，重试完全幂等）；这样删号只需按 `workspace_media` 的 `owner_generation`（前导列即 `ownerId`）索引精确删除该用户名下文件，彻底删掉 `files` 与 `verifyFiles` 两个全桶遍历阶段。

---

### `[P1-1]` 未签名请求头 `X-Nourishing-Review-Saved-At` 允许无限期重放 `reviewToken`

- **违反准则**：准则 2 & 8（严守服务端时间与网关信任边界，`[[Connection - Uber Ride-Hailing System Architecture#客户端减负与网关信任边界]]`）。
- **代码定位**：
  - [import-photo.mjs](../server/routes/import-photo.mjs#L33-L38)（直接读取客户端传入的 `req.headers.get('x-nourishing-review-saved-at')` 转为整数 `savedAt`）
  - [signed-review-time.mjs](../server/domain/signed-review-time.mjs#L5-L10)（`reviewCanBeSaved` 仅校验 `issued <= savedAt && savedAt < expires && savedAt <= now`）
- **故障机制与爆炸半径**：
  设计初衷是允许用户在 30 分钟评审窗口内离线点击保存、稍后联网同步。但由于 `X-Nourishing-Review-Saved-At` 由客户端任意填写且服务端完全未检查 `now - issued` 的最大离线跨度、也未记录令牌单次消费状态，任何截获或留存了某张 `reviewToken` 的客户端只需在请求头里填入 `issued + 1000`，即可在半年后甚至无数次更换 `requestId` 绕过 30 分钟过期限制。
- **修复方案**：
  在 [signed-review-time.mjs](../server/domain/signed-review-time.mjs#L5-L10) 中增加硬性离线寿命上限 `now - issued <= 7 * 24 * 60 * 60 * 1000`（7 天），并在 `reviewToken` HMAC 载荷内签入唯一 `tokenId`，入账事务同时写入 `command_receipts[rowId(owner, 'review:' + tokenId)]` 保证单令牌最多兑现一次。

---

### `[P1-2]` 只读 `GET` 接口包裹重型生命周期门控，每次冷启动额外触发 ~90 次数据库操作

- **违反准则**：准则 1 & 8（消除热路径无谓写放大，防止过载雪崩，`[[SRE101 - Overload and Cascading Failures]]`）。
- **代码定位**：
  - [appwrite-service.mjs](../server/appwrite-service.mjs#L28-L30)（所有非 `independent` 方法统一包裹 `lifecycle().run`）
  - [account-lifecycle.mjs](../server/account-lifecycle.mjs#L24-L78)（`enter` 写 1 次 `createRow`、读 1 次 `getRow`、写 1 次 `updateRow`；`settle` 读 1 次 `getRow`、删 1 次 `deleteRow`）
  - [device-sync.js](../public/device-sync.js#L56-L84)（`warmDeviceViews` 后台预热 17 个只读视图 + `/api/offline`）
- **故障机制与爆炸半径**：
  只读查询根本不会向账号写入任何脏数据，无需参与删号前的“在途写操作排空（Drain）”。当前实现让每一次普通的 `GET /api/diary`、`/api/dashboard`、`/api/charts` 都去 `account_operations` 表走完“建行 → 查门控 → 改状态 → 查行 → 删行”全套 5 次数据库 RTT，把一次页面预热平白放大出 ~54 次数据库写删与 ~36 次查询，徒增云端尾延迟与 `503` 风险。
- **修复方案**：
  在路由/服务注册层区分 `readOnly` 与 `mutating`：只读方法仅执行一次轻量门控校验（读取 `account_lifecycle[ownerId].state === 'active'`，并可在单次请求或进程内缓存 2 秒），仅对真正产生持久化副作用的写方法调用 `lifecycle().run`。

---

### `[P1-3]` 删除快照、替换笔记照片与区间清理造成 `private-media` 存储桶孤儿文件永久泄漏

- **违反准则**：准则 6（引用计数与孤儿对象垃圾回收，`[[SDQ - Design Dropbox#3. Data model design]]`）。
- **代码定位**：
  - [snapshots.mjs](../server/snapshots.mjs#L64-L66)（返回了 `releasedImageId: existing.imageId`，但全仓库零调用方消费）
  - [diary-range-removal-jobs.mjs](../server/diary-range-removal-jobs.mjs#L83-L94)（`pruneDiaryRemovalJobs` 仅删除旧代次的 `workspace_records` 与 `workspace_media` 表记录，未删除不再被新代次引用的 `private-media` 文件）
- **故障机制与爆炸半径**：
  用户日常删除体态照、更换饮食笔记配图、删除拍照饮食记录或执行区间批量删除后，底层 `private-media` 存储桶里的 `.jpg` 文件永远不会被清理，长期使用会导致对象存储空间只增不减。
- **修复方案**：
  在删除/替换照片或清理退役 `generation` 时，查询该 `fileId` 是否仍被当前 `workspace_heads` 或任何 `workspace_recoveries` 代次的 `workspace_media` 行引用；若引用数为 0，立即（或推入异步清理队列）调用 `storage.deleteFile` 回收物理对象并删除对应 `workspace_media` 行。

---

### `[P1-4]` Outbox 二次冲突/4xx 静默丢弃用户离线编辑，且文档记载的恢复界面已移除

- **违反准则**：准则 3 & 5（离线持久性承诺与非破坏性冲突收敛，`[[SDQ - Design Dropbox#Core Architecture]]`）。
- **代码定位**：
  - [background-writes.js](../public/background-writes.js#L187-L196)（遇到永久 `4xx` 或重绑顶层 `revision` 重试后仍返回 `409` 时，直接调用 `discardOfflineChange(copy, id)` 彻底抹除该待同步命令）
  - [offline-parity.md](./offline-parity.md#L18) 与 [device-caching.md](./device-caching.md#L7)（文档仍声称用户可在 `More -> Device storage` 查看、重试或导出待同步 JSON，但该入口已在代码中移除）
- **故障机制与爆炸半径**：
  若用户在平板上将今日标记为 `Mark Day Complete`，随后在离线的手机上花 5 分钟录入了一顿多配料晚餐，手机重新联网后由于已完成日期拒绝写入返回 `400/409`，`background-writes.js` 会悄无声息地把这顿晚餐从本地队列删掉并覆盖回平板状态，用户既收不到冲突提醒，也没有任何地方能找回刚才录入的数据。
- **修复方案**：
  继续遵循“不在主流程弹窗烦用户、不阻塞后续队列”的设计，但在 `discardOfflineChange` 删除前把被拒命令追加写入 IndexedDB 的 `conflictStash`（上限 50 条、保留 30 天）；仅当 `conflictStash` 非空时在 `More -> Account -> Account Data` 显示一行“导出被跳过的离线记录（JSON）”按钮，并同步修正 `docs/offline-parity.md` 与 `docs/device-caching.md`。

---

### `[P2-1]` 食谱 JSON-LD 单并发全局锁 + 外部品牌/条码接口全局共享窄配额与 `DEMO_KEY` 隐患

- **代码定位**：
  - [recipe-jsonld-expand.mjs](../server/domain/recipe-jsonld-expand.mjs#L3-L6)（`if (active) throw ... 503` 全局一次只许跑 1 个 Worker）
  - [provider-budget.mjs](../server/provider-budget.mjs#L56-L68)（`takeBrandedBudget` 中 `globalLimit = ownerLimit`，全站共享 10 次/分品牌搜索与 15 次/分扫码）
  - [library-search.mjs](../server/services/library-search.mjs#L41-L48)（`process.env.USDA_FDC_API_KEY || 'DEMO_KEY'`，且 `.env.example` 未声明 `USDA_FDC_API_KEY`）
- **修复方案**：
  1. 将 JSON-LD Worker 改为最多 `2` 并发 + `3 秒` 短等待队列，消除偶发并发直接 `503`；
  2. 对外部扫码（Open Food Facts / USDA Branded）命中的标准化结果做服务端 `7 天` 共享键值缓存表（热门商品条码直接走库缓存返回，不消耗外部 IP 限额）；
  3. 将 `USDA_FDC_API_KEY` 补入 `.env.example`，并在生产启动自检缺省时打印告警。

---

### `[P2-2]` 建库 Schema 漂移、废弃字段空转与钙吸收公式系数微差

- **代码定位**：
  - [data-schema.mjs](../scripts/data-schema.mjs) 缺少运行时必需的 `profiles` 与 `login_limits` 表定义，却保留着已无路由使用的 `health_reviews` 表（第 18 行）与 [workspace-store.mjs](../server/workspace-store.mjs#L391) 中的 `reconcileHealth` 死代码；
  - [workspace.mjs](../server/domain/workspace.mjs#L126) 仍在每个用户工作区打包从不使用的临床端空数组 `clients`、`messages`、`templates`；
  - [nutrition.mjs](../server/domain/nutrition.mjs#L36) 残留未使用的 `import Big from 'big.js'`；
  - 钙生物利用度对数系数在报表平衡表 [calcium-absorption.mjs](../server/domain/calcium-absorption.mjs#L31) 中为 `0.0946`（与 Cronometer 2026 年 12 月官方公布公式完全一致），而在营养评分 [nutrition-score-policy.mjs](../server/domain/nutrition-score-policy.mjs#L1) 中写成了 `0.0964`（两位数字颠倒）。
- **修复方案**：
  补齐 `data-schema.mjs` 中的 `profiles` 与 `login_limits` 以保证基础设施即代码（IaC）闭环；清理未使用的 `Big` 导入、死代码 `reconcileHealth`；核对测试契约后统一钙吸收对数系数为 `0.0946`。

---

## 4. 对照 Cronometer PRD 的产品功能完备度核对

剔除用户明确指定不做的模块（`Connect Apps & Devices` 第三方穿戴同步、`Refer a Friend` 邀请返利、广告与订阅计费墙、跨账号好友社交分享、可选 2FA）后，Nourishing `v1.2.19` 对 Cronometer（含 Gold）的功能覆盖现状如下：

| PRD 功能模块 | 当前实现状态 | 核验结论与细节差异说明 |
| :--- | :--- | :--- |
| 食物库、份量与自定义库 | **已全量实现** | 覆盖 7 国 34,885 条实验室基础库 + Open Food Facts / USDA Branded 实时扫码与搜索；支持美加/欧盟标签碳水制式、食谱生熟重与体积产出、网页/文本食谱导入强校验、自定义餐食 `Adjust` 与原地 `Explode`、`Retire` 归档。受限于非商业授权，未内置闭源 `NCCDB/CRDB` 单配料自动微量插补，而是如实保留 `null` 与数据覆盖率统计。 |
| 日记、餐组、时间戳与饮水 | **已全量实现** | 8 餐组、组小计、自定义摘要列、12h/24h 时间戳与组内时间排序、`Mark Day Complete` 锁定、日历标记与图例、Multi-Add、本地 ZXing 条码扫描、带图笔记、自定义容器饮水追踪与总水分目标条全部就位。 |
| 代谢、生酮与 Macro Scheduler | **已全量实现** | Mifflin-St Jeor（含孕哺期 +300 kcal）、16 小时运动时间抵扣基础活动、TEF 四系数、体重目标预测、生酮四档 LBM 计算器（含孕哺期 +25g 蛋白与每 50 kcal 运动奖励 +1g 碳水）、净碳水扣减矩阵、时间生效链 `Macro Scheduler` 与单日覆盖均精确对齐。 |
| Discover、报表、打印与评分 | **已全量实现** | 四子页跟手滑动、Dashboard 秒级卡片开关与下拉刷新、5 类聚焦提示词的 `Nourishing Coach`（Gemini + 本地确定性回退）、多过滤口径 `Nutrition Report`、`Top Contributors`、`Print Report`、双 Y 轴 `Custom Charts`、全套营养评分与 5 大营养平衡仪表盘完备。 |
| 断食、体态快照与 Repeat Items | **已全量实现** | 固定/开放式断食、周期排程、滚轮改时间、历史统计、图表断食阴影带、快照自动抓取当刻体征并剥离 EXIF、Repeat Items 按星期配置与安全物化全部闭环（按用户约定隐藏了日记页与日历上的冗余断食入口）。 |
| AI 拍照与语音/自然语言录入 | **拍照完备 / 文本可增强** | `Photo Log` 支持自动扫描动画、Gemini 视觉识别映射食物库、改量/替换/另存为餐食或食谱；但 `Text Log`（`/api/text-log/parse`）目前仅支持按行结构化配料解析（如 `100g oats`），尚未接入麦克风语音转写或口语自然句的 LLM 解析回退。 |
| CGM 连续血糖图 | **核心完备 / 连续积分留白** | 已实现血糖目标带三色分段、胰岛素与断食叠加、餐食刀叉锚点气泡（现代 `popovertarget` 声明式控制）及离散达标占比、标准差与变异系数（CV%）；连续传感器插值积分字段 `timeInRange.value` 目前固定为 `null`。 |

---

## 5. 零停机分阶段演进路线图（建议执行顺序）

遵循 `[[Learner Profile]]`“控制变更爆炸半径、小步验证、零停机平滑迁移”的工程习惯，建议按以下三个阶段推进加固：

1. **阶段一：安全封堵、门控减负与代码卫生清理（低风险速赢，不影响任何现有存储格式）**
   - 为 [signed-review-time.mjs](../server/domain/signed-review-time.mjs) 加上 7 天最大离线年龄上界与 `tokenId` 单次兑现校验（修复 `P1-1`）；
   - 将所有只读 `GET` 服务方法从 `account_operations` 写删门控切换为轻量只读 `account_lifecycle` 检查（修复 `P1-2`，立刻削减冷启动预热 ~90 次数据库操作）；
   - 为 `command_receipts` 补建 `ownerId` 与过期索引，补齐 [data-schema.mjs](../scripts/data-schema.mjs) 中的 `profiles` 与 `login_limits`，将 JSON-LD Worker 改为带短排队的小并发池，并统一钙吸收系数 `0.0946`（修复 `P2-1`、`P2-2`）；
   - 在客户端 `discardOfflineChange` 中增加 `conflictStash` 本地兜底与按需 JSON 导出入口，更新离线文档（修复 `P1-4`）。
2. **阶段二：媒体引用回收与删号去全桶扫描（消除跨租户复杂度耦合）**
   - 在快照删除、笔记换图与区间删除任务中接入跨代次 `workspace_media` 引用检查，物理删除零引用的 `private-media` 对象（修复 `P1-3`）；
   - 固化“先写 `workspace_media` 再传 `private-media`”的写入顺序，移除 [account-deletion.mjs](../server/account-deletion.mjs#L70-L101) 中的全桶 `storage.listFiles` 遍历阶段，使删号复杂度严格收敛为 $O(M_{\text{user}})$（修复 `P0-3`）。
3. **阶段三：消除 `position` 移位写放大与落地按日/按族增量读写（突破 5 年扩展天花板）**
   - 将 `workspace_records` 排序从连续下标 `position === index` 迁移为稀疏排序键或业务时间序，阻断删除/拆解引发的数千行 `updateRow` 风暴（修复 `P0-2`）；
   - 启用 `owner_family_day` 索引按需读取目标日期与配置族，引入分层子摘要 `familyDigests` 与按日预聚合 `daily_rollup`（及可选 `sensor_day_chunks`），将单次日记读写延迟与历史总年数彻底解耦（修复 `P0-1`）。
