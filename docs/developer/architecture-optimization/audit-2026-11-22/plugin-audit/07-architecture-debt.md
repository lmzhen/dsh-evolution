# 07 全量架构与技术债审计（跨包模式）

> 只读审计。范围：`D:\dsh\dsh-evolution-mirror` 全量 20 个插件包，聚焦跨包模式，不重复单文件 bug（01–05 报告负责）。
> 方法：`git ls-files` + 文件/清单静态统计、import 图人工核对、`rg` 交叉取证、门禁清单与测试分类账核对。未运行测试/编译（时间预算 20 分钟，见「未覆盖」）。
> 时间口径：2026-11-22 审计基线，仓库 HEAD `4ad3fb3df`。

## 摘要

家族产品代码 79,944 行 / 499 文件（20 个包），测试 58,673 行 / 567 个 spec（548 条在门禁分类账内），**自研门禁/治理脚本 23,315 行 / 145 文件**（29% 产品代码），另有一份 5.77 MB / 325 文件的 vendored 引擎（占 git 受管体积 18.71 MB 的 31%）。

包依赖方向是干净的：`platform ← core ← 19 包` 单向 DAG，client 侧只对 core 做 `import type`（已逐文件核对 client 目录），没有发现回边或私有深路径 import。真正的架构债不在「谁依赖谁」，而在四处：

1. **一个 core 包承载三层**：31,270 行 / 156 文件平铺在 `src/`，包自己承认「THREE architecture layers」（`evolution-core/src/index.ts:10-12`），层只存在于注释里，没有可执行约束。
2. **同一能力多套活实现**：持久状态 3 个 provider（domain / store / store-v2）＋两代迁移链；并发原语至少 5 套（serial / lease / home-fence / target-locks / root-gate）；client 侧把 core 的纯函数又抄了 3 份。
3. **门禁系统自成一套产品**：103 个 gate、69 个 `verify-*`、运行器/清单/变异证明器全部自研，且 `verify-*-single-source` 类脚本有约 10 个各写一套扫描逻辑——门禁本身成了需要被审计的代码。
4. **两处资产游离在质量网之外**：vendored 引擎的 5,200 行上游测试不在 548 条家庭 spec 车道内；`evolution-merge-engine` 的 `index.bundle.js`（264.5 KB）是入库的生成物，靠 `verify-bundle-fresh` 保真。

未发现 P0（判据：跨包边界被击穿且造成静默数据丢失/安全降级）。状态 provider 歧义有静默「看不见旧状态」的已知风险，但已文档化、有 warn 与测试，记 P1。

### 全仓统计（代表性数字）

| 维度 | 数字 | 取证 |
|---|---|---|
| 包数 | 20 个物理包（+ 1 vendor 目录） | `packages/*/package.json`；`packages/README.md:3` |
| 产品源码 | 79,944 行 / 499 文件 | 逐包统计，排除 `lib/`、`generated/`、`*.d.ts` |
| 测试 | 58,673 行 / 567 spec；分类账 548 条（marked 548，unmarked 0） | `packages/scripts/reports/check-taxonomy.json` |
| 测试分布 | fast 166 / pre-tag 477 / ci-only 71 / full(ci=on) 548 | 同上 |
| 门禁治理 | 103 gates（script 83 / step 14 / external 4 / toolchain 2）；145 脚本 / 23,315 行 | `packages/scripts/gate-manifest.json`、`packages/scripts/**` |
| vendored 引擎 | 325 受管文件 / 5.77 MB；vendor src 88 文件 / 6,363 行；vendor test 75 文件 / 5,200 行 | `git ls-files packages/evolution-merge-engine` |
| 生成物入库 | `src/index.bundle.js` 264.5 KB + manifest | 同上 |
| 导出面 | 1,480 个值导出；542 个无跨文件消费者；168 个连测试都不引用 | 符号级静态扫描（方法见「未覆盖」） |
| 文档 | 314 个 md / 25,970 行；`docs/developer` 99 个里 94 个是当前审计批次 | `git ls-files` + 目录统计 |
| 本地化 | 240 个 locale JSON（8 语言 × 20 包，仅 meta）/ 1,688 行；i18n catalog 0.48 MB；client-kit 生成 5,285 行 vs 手写 846 行 | `packages/*/locale/`、`packages/scripts/i18n/` |

---

## 发现

### P0

无。边界、安全、数据完整性三个轴未发现跨包级 P0；单文件级问题见 01–06。

### P1

#### P1-1 core 单包三层，层边界不可执行
- **证据**：`evolution-core/src/index.ts:10-12` 自述「This one physical package carries THREE architecture layers … locate code by LAYER, not by directory」；`src/` 156 文件平铺（只有 `state/ store/ runtime/ subagent/ composition/ generated/` 6 个子目录），31,270 行。根 barrel 73 条 `export *`（预算 75，`scripts/verify-core-surface.mjs` 卡死），另有 30 条 package subpath 导出；19 个包里 13 个依赖 core。存储/并发相关即占：`state/` 2,802 + `store/` 1,595 + `unit-*` 1,329 + `io*` 1,097 + 锁/权威 954 + `skill-store.ts` 5,072 = **12,849 行（core 41%）**。
- **影响**：任何 core 内部改动都可能波及 13 个包；消费方从根 barrel 拿到的是「三层混装」的符号，没有任何机器可读信号告诉它拿的是基础原语、领域存储还是 IO 缝；根 barrel 已到 73/75，新增能力只能再加 subpath，进一步碎片化（现 30 个 subpath）。
- **建议**：分阶段。① 冻结根 barrel（只减不增）；② 在 core 内建目录级 layer 清单（`layers.json`）并由一个 gate 校验「layer N 不得 import layer N+1」——先把注释里的层变成可执行约束；③ 再评估物理拆分 `core-state`/`core-io`（`state/`+`store/`+`unit-*`+`io*` 约 8,000 行），拆包用 subpath 别名过渡。
- **置信度**：高（结构事实）／中（拆包收益估值）。

#### P1-2 持久状态同一能力 3 套 provider 并存 + 两代迁移链
- **证据**：`evolution-core/src/state/storage.ts:4-6` 写明 `domain`（storage-domain KV）与 `json`（IO 文件）是「two shipped providers」；`state/constants.ts` 同时定义 `PROVIDER_DOMAIN='domain'`、`PROVIDER_STORE='store'`、`PROVIDER_STORE_V2='store-v2'`；`state/store-plugin.ts` 一次 apply 内注册 store 与 store-v2 两个 provider 并提供 `evolutionActivationReady`；`state/index.ts:51-52,152-160` 的 `provider` 配置支持 pin + `auto`（marker 后选 store-v2，否则 domain）。`state/migrate.ts` 451 行承载 staged v2 迁移（pending marker → 启动 promote），`store-plugin.ts` 还要先跑 `activatePendingStateV2`。
- **影响**：所有状态消费者被迫 `required inject evolutionActivationReady` 并区分三种介质；`state/storage.ts:190-202` 自己记录了静默歧义风险——「enabling the domain row in an overlay rebinds every evolutionState op to an empty medium while all json state stays on disk, invisible」。迁移链是 domain → store → store-v2 两跳，测试矩阵和启动顺序证据都得乘 2（`R-P1-1` 注释就是在补这个竞态）。核心存储/并发代码 12,849 行里的绝大部分是为这三套介质共存付的。
- **建议**：设「provider 退休计划」而不是继续加兼容层：给 v1 `store` 定 removal 版本（marker 需已是 store-v2 或可原地读 v1 后一次性升级），把「pin 一个不匹配的 provider」从运行时 warn 升级为启动 fail（现在只有 warn + 静默空介质）。目标终态 2 个 provider（domain 只读迁移源 + store-v2 唯一可写）。
- **置信度**：高（并存事实与风险注释原文）/ 中（退休版本可行性需盘点已装 profile 的 marker 覆盖率）。

#### P1-3 并发/锁原语至少 5 套，组合顺序无单一权威
- **证据**：`core/src/serial.ts`（进程内串行队列）、`lease-store.ts`（lease 存储）、`mutation-authority.ts` 的 `fileMutationLock`/`liveHomeFence`（home fence）、`skill-target-locks.ts`（`SkillTargetLocks`）、`skill-root-gate.ts`（`SkillRootGate`）、`skill-store.ts:806,835,838` 又各建一份 `ROOT_SERIAL`/`TARGET_LOCKS_BY_ROOT`/`ROOT_GATES` Map，外加 `store/activation-guard.ts` 与 unit journal 的 claim。`serial.ts:3-7` 注释承认「the shape was duplicated in state-json and memory-files」；`state/storage.ts:30-32` 承认「a second copy is exactly the E-10 drift class」——两处都是过去审计修过的同类漂移，说明模式仍在复制。
- **影响**：新写者要自己判断「先拿 root gate 还是 target lock、再进 serial 还是 home fence」；不同路径失败模式不同（`fileMutationLock` 单进程诚实 vs lease vs journal claim）；`skill-store.ts` 单类 40 个 import 里近半是并发/存储件，锁顺序只存在于代码里。
- **建议**：收敛成一套 `concurrency kit`（fence / lease / serial / target-lock 四件 + 一张组合顺序文档与断言），`skill-store.ts` 的私有 Map 全部下沉进 kit；新增写路径只允许通过 kit 入口。无需改语义即可先做（纯搬移 + 单一入口）。
- **置信度**：高（套数与位置可核）；中（是否该合并 lease 与 target-lock 语义需单独论证）。

#### P1-4 门禁/治理自研工具 23,315 行、103 个 gate，成为第二套产品且存在同类扫描重复
- **证据**：`packages/scripts/` 145 文件 / 23,315 行（其中 `verify-*` 69 个、`gen-*` 23 个、`lib-*` 23 个）；`gates/` 目录 9 个模块（registry/model/report/runner/views/release/steps/unit/guards）；`gate-manifest.json` 103 条；配套事实/视图：`family-facts.json` 102.9 KB、`reports/check-taxonomy.json` 113.5 KB、`scripts/requirements/` 251 条需求生成 135.1 KB 的 `packages/REQUIREMENTS.md`、`files/line-manifest.json`。单门禁本身也很大：`verify-arch-guards.mjs` 2,515 行、`verify-platform-contract.mjs` 936 行、`gates/guards.mjs` 622 行。
- **影响**：每个行为事实至少有「实现 + gate + fact + 生成视图 + 文档」五份表示，重构时代价按份数放大；README/CONTRIBUTING 里「一条事实一个家」的不变量在门禁工具自身没被遵守——约 10 个 `verify-*-single-source`（predicate/source-text/composer/atomic-write/store/subagent/readonly-criterion/lock-usage/io-discipline 等）各写一套「读文件 + 正则 + 白名单」逻辑，改扫描规则要改 N 处；新维护者要先学这套自研元系统才能改产品代码。
- **建议**：① 先把同类 `verify-*` 合并成一个声明式 scanner（规则表：文件 glob + 禁止/必需正则 + 豁免清单），预计可去掉 5–8 个脚本；② 对「只是把代码再说一遍」的 gate（如断言某函数存在）做价值复审，删掉不保护行为的；③ 保留行为级 gate（运行器、变异证明、发布字节校验）。
- **置信度**：高（规模与清单可核）；中（哪些 gate 可删需逐条判价值，不能粗粒度砍）。

#### P1-5 vendored 引擎的 5,200 行测试不在家庭门禁车道
- **证据**：`evolution-merge-engine` 的 `vendor/skill-merge-pipeline` 有 75 个 `*.test.js` / 5,200 行，由包内 `"test": "node --test vendor/.../test/*.test.js"` 执行；而家庭测试分类账只统计 `*/tests/**/*.spec.ts`（`scripts/vitest.family.config.mjs` 的 include + `check-taxonomy.json` 548 条），`gate-manifest.json` 中引擎相关行只有 `verify-bundle-fresh.mjs`（入库 bundle 与 src/vendor 同源）与 `verify-upstream.mjs`（上游字节一致）。即：**同源/新鲜度有门禁，行为回归没有**。
- **影响**：上游引擎 6,363 行行为只能靠「与上游字节一致」间接保真；一旦包装层（`src/engine.js` 6,578 字节、`src/report-map.js`）与 vendor 交互处出问题，家庭 CI 不跑 vendor 测试就发现不了；反过来，改包装层也不会触发上游测试。
- **建议**：加一条 pre-tag 门禁行跑 `node --test`（vendor 套件），或用 vitest 适配包一层进分类账；若决定不跑，就把「引擎行为由上游负责」写进架构文档与 release evidence，别让它停在「有测试但没人跑」的灰区。
- **置信度**：中高（清单与执行入口可核；未验证 CI 是否另有 job 跑它——本地门禁清单内没有）。

#### P1-6 client 侧复制 core 纯函数，「一个事实一个家」跨边界失效
- **证据**：`core/src/guards.ts:1-9` 的注释明确说「The family's plain-object predicate, in ONE place … rewritten fifteen times … This module is the single definition」，但今天 client 侧仍有 3 份同实现：`evolution-ui/src/panels/history/client/guards.ts:10,19`、`evolution-ui/src/panels/settings/guards.ts:10,19`（`isRecord`/`asRecord` 逐字相同）。同类：`sortValue` 在 `core/src/skill-stats.ts` 与 `evolution-ui/src/panels/history/client/table-model.ts:31`；`needsAttention` 在 core 与 `table-model.ts:13`；`renderMarkdown` 在 merge 与 ui 各一份；`EmptyState` 在 `client-kit/src/presentation/empty-state.ts:34` 与 `evolution-ui/src/panels/history/client/chrome.ts:201`。
- **影响**：修 core 的判定逻辑时 client 不会跟进（或反之），两边行为悄悄分叉；注释里写明的 single source 已第二次失效，说明这类不变量只靠注释/人工守不住。
- **建议**：把纯谓词/格式化函数下沉到 `evolution-client-kit`（本就是浏览器安全、零依赖包），core 与 client 都从 kit 导入；`EmptyState`、`renderMarkdown` 统一到 kit 的 presentation 层。再给 P1-4 的声明式 scanner 加一条「同名小函数定义 ≥2 处即报」规则，防第三次。
- **置信度**：高（代码比对可核）。

### P2

#### P2-1 一个包里两套 YAML 解析器，其中一套在克隆平台 Loader 方言
- **证据**：`evolution-core/package.json` 同时依赖 `js-yaml` 与 `yaml`；`composition/restricted-preset.ts:4` 用 `js-yaml` 并自定义 `!!js` schema（注释自述「DEFINED here rather than imported from the platform's include package … the two definitions must round-trip the same documents」）；`frontmatter.ts:24`、`namespace-migration.ts:17` 用 `yaml`（YAML 1.2）。全仓 `js-yaml` 只此一处源码使用（其余是测试 fixture/文件）。
- **影响**：两套规范语义（1.1 vs 1.2）在同一家族数据上并存；平台 Loader 的方言被复制到 core，平台升级改 schema 时这里会静默不匹配（注释里的「must round-trip the same documents」靠黄金测试而非常量/契约）；还多 1 个依赖进发布包。
- **建议**：把该 Loader 方言定义搬到 `evolution-platform`（家族唯一面向宿主适配的包），core 只消费其导出的 parse/serialize；若平台已导出 include 包，则直接依赖平台导出并把「只在家庭树内加载」的 CI 约束交给 overlay 测试。
- **置信度**：高（使用点可核）；中（搬移是否破坏 overlay 构建需实测）。

#### P2-2 导出面 1,480 个值符号，542 个无跨文件消费者，无 unused-export 门禁
- **证据**：符号级扫描（`export function|const|let|class`，排除 `generated/`）：1,480 个值导出；同包内除定义文件外无人引用的 542 个（36.6%）；再加上测试文本也不出现的 168 个。core 尤重：695 个导出里 340 个（48.9%）在 core 内无跨文件引用，且大部分经根 barrel `export *` 成为公共 API。现状只有 `noUnusedLocals/Parameters`（`tsconfig.base.json`）与根 barrel 数量预算，管不到「导出了但没人用」。
- **影响**：公共面远大于实际使用面，重构时不敢删；「这是公开 API」无法与「这是顺手 export」区分；发布包体积与 peer 兼容承诺被无意义符号拖累。
- **建议**：引入 knip / ts-prune 类未用导出检查（或自写：对非 barrel 文件，导出符号在包内外零引用即报），首次运行以 allowlist 冻结现状、之后只减不增；把「纯测试用导出」标 `@internal` 并在 publish 时剔除。
- **置信度**：中高（统计是符号级 grep 近似，见「未覆盖」；公共 API 可能被外部消费者使用，需 allowlist 兜底）。

#### P2-3 架构文档与代码/包结构漂移（入口文档）
- **证据**：`docs/developer/architecture.md:3` 自述「这里的 36 个包是历史口径 … 当前物理源码包是 20 个 … Phase 7 完成后统一」；正文 `:31-37` 仍按 7 个包组列出约 30 个包名，其中 `state-storage/state-json/state-domain/contract/adapter/learning-graph/skill-catalog/skill-usage/memory-files/tool-memory` 等已不是物理包（要么并入 core，要么改名），`:77-82` 仍写「state-json 是出厂默认，state-domain 可选」，而 `state/index.ts:152-160` 的 auto 现在选 store/store-v2。另有机械漂移：`tsconfig.base.json:64` 的 `@deepseek-ai/dsh-evolution-core/platform` 指向不存在的 `packages/evolution-core/src/platform/index.ts`（54 条 evolution path 中 1 条死链）。
- **影响**：新维护者按入口文档找包会找不到；「当前介质是哪个」这类事实文档与代码结论相反；死 path 会让真正的 `core/platform` 导入在将来被误认为已接通。
- **建议**：`architecture.md` 拆成「当前 20 包 + 层图（可从 package.json 依赖生成，2h 工作量）」与「历史沿革」两节；把包/层表与 path 清单纳入已有 `verify-layout-sync`/`verify-*` 生成链，别再手写；删 `tsconfig.base.json:64` 死条目。
- **置信度**：高（逐条对照）。

#### P2-4 安装形态包是「测试撑起来的 YAML」，行语义无 schema 校验
- **证据**：`evolution-host/src/index.ts` 仅 7 行（`export {}`）、`evolution-all` 29 行、`evolution-agent` 7 行，但 `evolution-host/tests` 有 23 个 spec / 3,315 行；产品是 `cordis.patch.yml`（host 108 行 / all 149 行）。行集合同源已由 `scripts/gen-bundle-patches.mjs` 从 `bundle-rows.json` 生成（这点做对了，不是手抄重复），但行的**语义**（id 唯一、name 在依赖闭包内、forms 互斥、字节与 host 一致）由 23 个手写 spec 校验。
- **影响**：新增一行 install form 需要同时改 roster + 写/改 spec；YAML 无类型，错拼字段只能等 spec 或启动期 invariants 发现；3,315 行测试维护成本高于 42 行产品代码。
- **建议**：给 `bundle-rows.json` 定 zod/JSON-Schema 并在生成器里校验（id/name/forms/引用闭包/互斥一次性机器化），把 23 个 spec 收敛成「schema + 一个闭包/互斥校验」两条；保留字节一致性由 `--check` 生成器负责。
- **置信度**：中高（结构可核；哪些 spec 可合并需逐条看）。

#### P2-5 超大文件/超长函数集中在两处领域核心
- **证据**：`evolution-core/src/skill-store.ts` 5,072 行，单类 `SkillLibrary` ~4,200 行、127 个类级方法、26 个方法 ≥60 行（最长 `commitMerge` 359 行 @2896、`consolidate` 247 行 @3317、`restoreSnapshotIntoRoot` 195 行 @5010、`patchCore` 164 行、`restructureCore` 158 行、`snapshotAll` 155 行）；该文件 40 个 import 覆盖 store/unit/lock/history/threat/health/version 六个子系统。次大：`evolution-curator/src/index.ts` 2,617 行、`tool-skill-manage/src/index.ts` 1,833 行、`evolution-commands/src/index.ts` 1,428 行、`evolution-review/src/index.ts` 1,393 行。
- **影响**：并行开发必然冲突；`commitMerge`/`consolidate` 这类长事务方法把「规划—校验—写—记账—事件」压在一处，评审只能逐行读；`SkillLibrary` 成了 facade god object，任何子系统改动都改它。
- **建议**：不拆包，按用例拆模块：`restructure`（plan/core 两段 + section 选择）、`snapshot`（snapshotAll/restore）、`merge-commit`（commitMerge）先抽成独立 module（输入输出已是 `SkillWritePlan`/`commitUnit` 等既有类型），`SkillLibrary` 只保留薄转发；先把 `commitMerge` 359 行按「规划/校验/执行/记账」切四段私有函数（不改语义即可评审）。
- **置信度**：高（行数/方法数可核）；中（拆分收益取决于团队并行度）。

#### P2-6 发布 scope 分裂：`@lmzhen/dsh-evolution-client-kit` vs 19 个 `@deepseek-ai/*`
- **证据**：`evolution-client-kit/package.json` 名为 `@lmzhen/dsh-evolution-client-kit`，被 `evolution-ui`/`evolution-merge-ui`/`evolution-skill-health` 三个包依赖；其余 19 包（含 host/all/agent）均为 `@deepseek-ai/*`。client-kit 本身零依赖、只有 846 行手写代码 + 5,285 行生成代码。
- **影响**：两套 npm scope 意味着两套 Trusted Publisher/2FA 配置与两个发布检查流程；文档与用户要知道「有一个包名字不一样」；scope 是唯一性资源，1.0 前不定就锁死。
- **建议**：1.0 前统一 scope（若 client-kit 因浏览器构建/可见性独立发布，就在 packages/README 写明理由与两 scope 的发布责任，避免长期无人解释）。
- **置信度**：高（事实）；中（是否必须统一取决于发布策略）。

#### P2-7 多语言资产三套形态，8 语言只导出 3 个
- **证据**：20 包 × 8 语言的 `locale/*.json` 共 240 个（仅 meta title/description，1,688 行，手维护）；运行时 i18n 走 `packages/scripts/i18n/catalog`（0.48 MB）→ `gen-i18n.mjs` → client-kit `generated/i18n/*`（5,285 行）；但 `evolution-ui/src/panels/history/client/messages.ts:8-13` 之类仍只 `export const zh/en/ja` 三语言快捷变量，与 8 语言支持面不一致。
- **影响**：meta 文案 8 语言 × 20 包无单一来源，改一句标题要改 8 个文件（有 verify 覆盖但成本在）；「支持的语言」在代码里看是三套口径。
- **建议**：meta 也走 i18n catalog 生成（保留 per-package 输出文件），或至少在 README 声明 meta 由人工维护；把 panel 的 `zh/en/ja` 快捷导出改成从生成字典按 locale 取，删掉手写三语言常量。
- **置信度**：高（结构与使用点可核）。

### P3

- **P3-1 重复小工具**：`sha256` 三份同实现（`core/src/extract-plan.ts:92`、`core/src/prompts.ts:309`、`skill-discovery/src/identity.ts:58`）；`clamp*` 家族 6 处（`numeric.ts:35`、`quality.ts:56`、`history.ts:317`、`review/index.ts:295`、`search.ts:67`、`activity/replay:106`）。收益小，放进 P1-6 的同一扫描规则即可。
- **P3-2 注释/命名指向已不存在的包**：`state/index.ts:5-6` 写 `evolution-state-json and evolution-state-domain`、`state/storage.ts:4-6` 写 `domain`/`json` provider——这些包在本仓库已无物理目录（并入 core）。与 P2-3 同类，改文档时一并扫。
- **P3-3 生成物入库**：`evolution-merge-engine/src/index.bundle.js` 264.5 KB 与 `src/index.bundle.manifest.json` 入库，而 `lib/index.js`（由它再生成）被 gitignore。现状有 `verify-bundle-fresh` 保真（可接受），但它是「同一份代码在 git 里存两遍（vendor src + bundle）」的成本，建议在 README 说明理由与体积，避免后来者再叠一层。
- **P3-4 `import type {}` 空导入**：`evolution-ui` 对 `@deepseek-ai/dsh-evolution-curator` 有一个空 import（强制类型解析用）。这类写法让依赖图看起来有边、实际无值依赖，建议换成显式 `/// types` 注释或删掉。

---

## 重构候选（按收益/成本排序）

| # | 动作 | 收益 | 成本 | 风险 | 建议 |
|---|---|---|---|---|---|
| 1 | 纯函数归位 client-kit + 同名小函数扫描规则（P1-6/P3-1） | 中高（消灭跨边界漂移类） | S（半天~1 天，纯搬移） | 低（类型/spec 已覆盖） | 先做；顺手清 `zh/en/ja` 手写常量 |
| 2 | 删未用导出 + 引入 unused-export 门禁（P2-2） | 中（压缩公共面与发布体积） | S–M（首次 allowlist 1 天） | 低（allowlist 冻结现状） | 与 #1 同批 |
| 3 | `SkillLibrary` 按用例拆模块，先切 `commitMerge` 段（P2-5） | 高（最大单文件/最长函数） | M（2–3 天，语义不变） | 中（事务路径需要既有 548 spec 兜底） | 第二批；先切私有函数再抽模块 |
| 4 | 状态 provider 退休计划：3 → 2 并让错误 pin 启动即失败（P1-2） | 高（去掉一整套介质×迁移组合） | M（需盘点已装 profile marker） | 中（旧装机数据） | 第三批；先出 marker 覆盖率盘点与回退方案 |
| 5 | 并发原语收敛成 concurrency kit（P1-3） | 高（锁顺序单一权威） | M（纯搬移 + 顺序断言） | 中（写路径语义） | 与 #4 同批，先搬移不改语义 |
| 6 | 门禁同类脚本合并为声明式 scanner，复审可删 gate（P1-4） | 高（去掉第二套产品的重复） | M–L（要逐条判价值） | 中（门禁自身失效） | 第四批；先做 10 个 single-source 类，每合并一个跑一次全量 gate |
| 7 | vendored 引擎测试进门禁车道（P1-5） | 中（引擎行为回归可见） | S（一条 gate 行） | 低 | 可立即做，independent |
| 8 | core 分层：先 `layers.json` + gate，再评估拆包（P1-1） | 高（13 包扇入的边界） | L（拆包要动 13 包 import） | 高 | 最后做；先只做目录/清单约束，物理拆分等 1.0 后 |
| 9 | 文档：architecture.md 拆「当前/历史」、删死 path、bundle schema 化（P2-3/P2-4） | 中（入口文档可信） | S–M | 低 | 可与其他批并行 |

## 不该做的

1. **不要按文件把 core 拆微包**。仓库不变量 5（`architecture.md:121`）已写明「不按文件拆微包」；拆包会放大 npm 发布、peer 范围（`platform-line.json` 派生）与 overlay 构建成本，收益远小于 #1–#6。
2. **不要把 vendored engine 改成家庭代码**。`architecture.md` 不变量 1 冻结筛选 pipeline，`verify-upstream.mjs` 与 3.9 MB golden 数据是它的价值来源；重构它等于放弃「字节一致上游」这个前提。
3. **不要在没有 marker 覆盖率证据时删 v1 `store` provider**。P1-2 的顺序是先盘点/回退方案，再退休；直接删会让已装旧 profile 的 pending/审核状态读空。
4. **不要用「新增更多门禁」替代删除重复实现**。当前 23,315 行门禁已是第二套产品；P1-4 的方向是合并/删减，不是再加。
5. **不要把四代合并 schema（v1–v4，`evolution-merge/src/domain/`）压成单一代**。旧装机数据不可丢；只加「最低支持版本 + 退休日期」和一次性迁移路径。
6. **不要重做 i18n 8 语言**。catalog → 生成器已是最小重复形态；只需把 meta 与 panel 的零散口径收进同一生成链。

## 未覆盖

- **未运行测试、tsc、门禁**：只做静态清单/文件统计；文中所有「应当」类结论没有运行时验证。548 条 spec 的通过状态、`run-gates` 实测结果均未知。
- **未做真实引用分析**：P2-2 的未用导出是符号级 grep 近似——同文件内使用算「已用」；公共 API 可能被仓库外消费者引用；`generated/`、`lib/` 已排除，barrel 间接导出未展开，所以 542/1,480 是下界口径而非精确死代码清单。
- **未审计单文件 bug / 具体代码缺陷**：按任务分工留给 01–05 报告；本报告只给跨包模式与结构性证据。
- **未覆盖 `evolution-merge-engine/vendor` 内部代码质量**：仅统计规模、测试车道与入库形态，未审 vendor 代码本身（其质量归属上游）。
- **未覆盖平台上游包**（`D:\dsh\_upstream\...` 的 dsh 平台包不在本 mirror）：platform 适配层与上游的契约漂移（`verify-platform-contract.mjs` 覆盖的那部分）未复核。
- **未审计 314 个 md 文档全部内容**：只抽查 `architecture.md`、`packages/README.md`、`docs/developer/architecture-optimization/*`；`REQUIREMENTS.md`（135 KB 生成物）与 `PARAMETERS.md` 只看了结构。
- **未验证运行期安装形态**：未在真实 DSH 宿主装载 host/all/agent 观察行互斥与启动顺序，结论基于源码与 spec 阅读。
