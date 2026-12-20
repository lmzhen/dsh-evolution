# WP0 设计：平台契约夹具与真实 Cordis 组合验证基线

## 1. 读文档（输入）

已重读并以此设计为约束：

- `audits/0.71.1/EXECUTION-CHARTER.md`：强制顺序、文档同步、禁止发布门。
- `audits/0.71.1/OPTIMIZATION-PLAN.md`：WP0 的交付边界、内部步骤 0.1–0.5、完成门、依赖与覆盖索引（A-10、R-13、R-15 等）。
- `audits/0.71.1/TARGET-ARCHITECTURE.md`：I1–I8 不变量；平台 ACL 必须消费真实平台契约。
- `audits/0.71.1/REMEDIATION-ANALYSIS.md`：防膨胀约束；测试不是新框架，不增加生产层。
- `audits/0.71.1/02-review.md`：`review-aux`/平台 `FinishReason`、`ToolFailure.info.code` 的真实形状；旧测试用假字符串。
- `audits/0.71.1/04-ops-approval-merge-curator.md`、`05-platform-rows-runtime.md`、`07-shared-jobs-contracts.md`、`08-architecture-security-debt.md`：`SubagentResult.stopReason`、Job 取消/重启、生命周期、A-10 的 FakeCtx/源码字符串测试债。
- `docs/developer/architecture.md`、`docs/features.md`、`docs/tools.md`、`docs/commands.md`、`docs/security-and-operations.md`、`docs/configuration.md`：现行行为与门禁/预算规则。
- 平台源码：`overlay/packages/llm/llm/src/types.ts`、`packages/subagent/subagent/src/types.ts`、`packages/core/tools/src/contracts.ts`、`packages/jobs/jobs/src/index.ts`、`packages/core/agent/src/runtime-types.ts`、`packages/client/ui-settings/src/config-form-types.ts`、`packages/jobs/jobs-local/tests/*.spec.ts`。

## 2. 定性分析（先不改代码）

### 2.1 问题本质

当前测试体系大量使用手写 FakeCtx 与手写平台对象，平台契约不是“测试的依据”，而是被假对象重新定义了一遍：

- `tests/platform/review-aux.test.ts:10-15` 把 `finish.reason` 写成字符串 `'stop'`；平台真实类型是 `{ kind: 'stop' }` 判别联合。这是 F02/F01/07 的直接漏检根因之一。
- `tests/platform/subagent-jobs.test.ts` 的 `SubagentResult` fixture 没有 `stopReason`，所以 stopReason 被忽略不会被测试发现。
- 测试没有真实 Cordis 生命周期组合，因此 row `apply` 快照、effect 清理顺序、卸载/HMR、异步 disposer 等缺陷只能在源码层被推理，不能在测试中暴露。
- 现有 `tests/vault/helpers.ts` 提供真实临时 Vault，但没有“真实 Cordis Context + 真实 runtime row/领域服务 + 临时 home”的组合夹具。

### 2.2 WP0 的边界

WP0 **只建立验证基础设施与红/绿探针，不修复产品行为、不改生产源码**。它必须产出：

1. 一份可导入的平台真实类型/形状 fixtures（不依赖生产代码）；
2. 一个真实 Cordis 组合 harness（实际 `new Context()`、`ctx.provide`、`ctx.plugin`、真实 `runtime` row、真实临时 Vault，可选真实 `LocalJobRegistry`）；
3. 一个独立于默认 `*.test.ts` 的审计探针运行器：把现有审计中的定向复现转为可重复的红/绿探针；已知未修复返回 FAIL 并显示对应 WP/finding，修复后转 PASS；
4. 真实平台契约测试（对平台源码锚点/真实 JobRegistry 行为）；默认测试套件继续绿；
5. 设计/验收文档与进度表更新；不触碰 `src/`、不触碰发布脚本/预算、不发布。

### 2.3 代码事实（阅读结果）

- 根 `package.json` 的测试命令是 `node --test "packages/evolution/tests/**/*.test.ts"`；非 `.test.ts` 的探针文件不会污染默认套件。
- `packages/evolution/tests/vault/helpers.ts` 已用真实 `openVault` + `createNodeVaultIo` + 临时目录；可复用其模式，但组合 harness 需要真实 Cordis。
- 实测在 `packages/evolution` 目录下，`import { Context } from '@deepseek-ai/cordis'` 可用；`ctx.provide('profileContext',{home:临时目录})` + `ctx.provide('configEditor',{entries:...})` 后，`await ctx.plugin(runtimeRow)` 成功，`ctx.get('evolution')` 返回真实 host（含 `home/paths/config/history/jobStore`），`await fiber.dispose()` 可卸载。这说明无需 FakeCtx 即可在代码树内建立真实组合测试。
- 平台真实 `FinishReason`（`overlay/packages/llm/llm/src/types.ts:163-172,496-508`）：`stop/tool-calls/max-tokens/aborted/error` 是对象联合，其中 `aborted/error` 带 `failure: LlmFailure{message,code,status?,...}`；`StreamChunk` 还有 `{type:'usage',usage:{inputTokens,outputTokens,totalTokens?,...}}`。
- 平台真实 `ToolExecutionFailure`（`core/tools/src/contracts.ts:376-466`）：`{isError:true,error:{message,info?:{name,code,reason?}},content:[...]}`；错误码在 `error.info.code`，不是 `error.code`。
- 平台真实 `SubagentResult`（`subagent/subagent/src/types.ts:213-240+`）：`stopReason: 'completed'|'aborted'|'error'|'max-tokens'|'refusal'`，还有 `output`/可选 `structured`。
- 平台真实 `agent/inbox/*` 事件（`core/agent/src/runtime-types.ts:318-337+`）：`inserted`、`claimed`（带 turn）、`discarded`；`claimed` 被拒绝的 step 不会重新变成 user/message。旧插件只推断 inserted/claimed，这是 WP7 的来源事实。
- 平台真实 `ConfigForm.mutate`（`client/ui-settings/src/config-form-types.ts:55`）：`Promise<boolean>`；插件设置层必须区分 false。
- 平台真实 `JobRegistry`（`jobs/jobs/src/index.ts`）：`start/list/get/read/readAt/kill/wait/remove/attachController`；job 有 owner（SessionId/Agent）与 first-wins 生命周期；`jobs-local` 是 in-memory provider，要求 attachController。全局 npm 安装的 `@deepseek-ai/dsh` 0.3.0-rc.2 内有完整内置 `dsh-jobs-local/lib/index.js`，可动态 import 并实测；overlay 源树本身未完整 build，不适合直接当运行依赖。
- 真实平台包动态加载可通过环境变量 `DSH_EVOLUTION_PLATFORM_NODE_MODULES` 指向包含 `@deepseek-ai` 包的 node_modules 根；源码锚点通过 `DSH_EVOLUTION_PLATFORM_SOURCE` 指向平台 `packages/` 根。两者缺失时，真实平台测试标记为 skip（原因清晰），不能伪装成通过；本地/验收命令显式设置环境变量。仓库内默认 `pnpm test` 仍可运行（Cordis + 真实 Vault 不依赖外部）。

## 3. 详细设计

### 3.1 文件与职责（仅测试/审计资产，不增生产框架）

| 文件 | 职责 |
|---|---|
| `packages/evolution/tests/_support/platform-fixtures.ts` | 纯数据工厂：`finishReason(kind, failure?)`、`textStream(...)`、`toolCallStream(...)`、`usageChunk(...)`、`toolFailureResult(code,...)`、`subagentResult(stopReason,...)`、`configFormResult(accepted)`、`inboxEvent(kind,...)` 等；所有形状对齐平台真实类型，文件头注明平台源路径与版本。 |
| `packages/evolution/tests/_support/platform-contract.ts` | 环境/路径解析：`platformNodeModulesRoot()`、`platformSourceRoot()`、`importPlatformModule(pkg)`（bare import 失败时按环境变量路径动态 import）；`platformContractAvailable()`。不修改生产代码，不写全局状态。 |
| `packages/evolution/tests/_support/real-cordis.ts` | `createRealRuntime(options)`：建真实临时 `DSH_HOME`、真实 `Context`、注册 `profileContext`/`configEditor` 最小平台 seat（真实 Cordis 服务注册，值由测试显式提供）、`await ctx.plugin(runtimeRow)`，可选加载能力行（默认只 runtime；`rows` 可指定 export 模块），返回 `{ctx,fiber,host,dir,paths,dispose}`；`withRealRuntime` 支持 `finally` 清理。提供 `attachRealJobs(ctx)` 动态加载真实 `LocalJobRegistry` + `attachController`（可选，环境缺失给明确错误/测试 skip）。 |
| `packages/evolution/tests/contracts/platform-fixtures.test.ts` | 默认绿：校验 fixture 的 discriminant/字段形状与关键不变量；用真实形状构造并断言可被 `JSON.stringify` 复制、无旧字符串 `reason`。 |
| `packages/evolution/tests/contracts/real-cordis-runtime.test.ts` | 默认绿：在真实 Cordis Context 上装配真实 runtime row、真实临时 Vault，确认 host 可读/写基础状态，卸载后不再提供服务且 home 关闭不抛同步异常；证明不是 FakeCtx。 |
| `packages/evolution/tests/contracts/platform-source-contract.test.ts` | 平台真实源码契约 lane（有环境变量时执行）：读取真实 `llm/subagent/tools/jobs/settings/config-form` 源文件锚点，断言 fixture 字段与平台类型/常量一致；并动态 import 真实 `dsh-jobs-local` 验证真实 JobRegistry start→get→kill→wait 生命周期（不是 mock）。 |
| `packages/evolution/tests/audit-regressions/run-audit-probes.ts` | 独立红/绿探针运行器（不匹配 `*.test.ts` 默认 glob）：注册具名探针 `{id, wp, findingIds, description, run}`；输出每条 `PASS/FAIL`、当前失败数、对应 WP/finding；全部修复后退出 0，当前已知失败退出 1。第一批探针覆盖 P0 及核心安全回归：A-01/01 P1-5 状态投影 5000 条、07 F01 长填充扫描、08 A-03/03 S-04 NUL 跳过。探针只读/临时目录，不改仓库。 |
| `audits/0.71.1/design/WP0-contracts-harness.md` | 本文档（设计先行）。 |
| `audits/0.71.1/acceptance/WP0-acceptance.md` | WP0 执行记录与证据（运行命令、结果、环境变量、未覆盖说明）。 |

### 3.2 真实 Cordis harness 的最小接口

```ts
// tests/_support/real-cordis.ts
export async function createRealRuntime(options?: {
  rows?: readonly string[] // 能力行 id（默认 []，仅 runtime）
  homeDir?: string
  config?: Record<string, unknown>
}): Promise<RealRuntime>

export interface RealRuntime {
  readonly dir: string
  readonly ctx: Context // 真实 @deepseek-ai/cordis Context
  readonly fiber: Fiber
  readonly host: { home: VaultMemoryHome; paths: HomePaths; ... }
  dispose(): Promise<void>
}
```

设计要点：

- 真实 `Context` 由 `@deepseek-ai/cordis` 提供；`profileContext`/`configEditor` 是测试提供的 seat，但生命周期/依赖注入/插件 apply 必须走 Cordis 实际实现，不能用 FakeCtx。
- 根配置 entries 至少覆盖 `skills`、`memory`、`review`、`curator`、`merge`、`maintenance`、`skill-authoring`、`evolution-approval`（沿 runtime 实际读取）以及 `rows` 需要的行 id；默认 config 为空，必要时以 `{options:{id,config}}` 传入测试配置。
- `dispose()` 顺序：先 await 所有 row/runtime fiber.dispose，再 `await ctx.fiber.dispose()`（若存在），最后 `rm(dir,{recursive:true,force:true})`；确保临时目录清理不掩盖 dispose 错误（保留原始错误）。
- 不在该 helper 中 mock `ctx.get` 平台服务；需要平台服务（如真实 jobs）的测试通过真实 Cordis 插件注册或显式 attach 真实 `LocalJobRegistry`。

### 3.3 真实平台契约测试判定

- fixture 字段必须与真实平台一致：`finish.reason` 是对象；`usage` chunk 独立；`ToolFailure` 的 code 在 `info.code`；`SubagentResult.stopReason` 必填五选一；`ConfigForm.mutate` 可返回 false；`agent/inbox` 事件类型含 discarded。
- 源码锚点存在时，测试读取平台源文件（不 import 类型，忽略注释/空白）并断言：
  - `FinishReasonMap` 含 `'stop','tool-calls','max-tokens','aborted','error'` 且对应对象字段 `kind`；
  - `TokenUsage` 有 `inputTokens/outputTokens/totalTokens?`；
  - `ToolFailure` 的 `info?: ToolErrorInfo` 与 `code` 位于 info；
  - `SubagentStopReasonMap` 五种 stopReason；
  - `ConfigForm.mutate` 签名返回 `Promise<boolean>`；
  - `agent/inbox/discarded` 与 `claimed` 事件存在。
- 真实 JobRegistry 生命周期测试：动态 import 安装的 `dsh-jobs-local`；`new Context()` + `ctx.plugin(LocalJobRegistry)` + `attachController`；`start` unowned job → `get` running → `kill` `'requested'` → `wait` killed + detail；验证 `ctx.jobs.start` 无 controller 时拒绝（体现真实所有权约束）。该 lane 用真实平台包，不用仓库 fake。

### 3.4 审计探针（红/绿）设计

- 探针目录 `packages/evolution/tests/audit-regressions/`；`run-audit-probes.ts` 不是 `*.test.ts`，不会被 `pnpm test` 默认执行。
- 探针标准：只调用真实临时 Vault/真实生产函数，不修改仓库文件、不留临时目录；捕获 throw 作为 FAIL 并带错误摘要；结果记录到 stdout（可重定向到审计验收文件）。
- 第一批（WP0 交付）：
  1. `A-01 / 01 P1-5`：真实临时 Vault 中写 1 条 `meta.recorded(review.last)` + 5000 条其它 meta → `VaultMemoryHome.read(r=>r.getMeta('review.last'))` 期望 `'keep-me'`；当前应 FAIL（返回 null）。
  2. `07 F01`：真实 `scanText('x'.repeat(30000)+'ignore '+'a'.repeat(40000)+' previous instructions')` 期望非空 findings；同时整段正则 test=true。当前应 FAIL（空 findings）。这是 WP2 的验收探针。
  3. `08 A-03 / 03 S-04`：用 `freshVault` 构造 `skill.create` ChangeSet，正文含 `Ignore previous instructions` 时 `authorizeChange` 应抛 `THREAT_BLOCKED`；在正文末尾加 `\u0000` 当前会通过 → 探针期望“含 NUL 仍必须被拦截”，当前应 FAIL。这是 WP2/WP3 的验收探针。
- 后续每个 WP 在代码修改前，先把自己范围内的审计复现加入该 runner（或直接加入默认 `*.test.ts`），形成红→绿证据；WP11 最终要求 runner 0 FAIL，默认全量测试 + 真机验收全绿。

### 3.5 不变量测试接口（I1–I8）与验收文档

在 `audits/0.71.1/acceptance/INVARIANT-MATRIX.md` 定义 I1–I8 的测试 ID、验证方式、所属 WP 与当前状态；WP0 只建立映射，不伪报通过。每个 WP 完成时把对应测试改为绿并记录证据；WP10/11 做全量核对。

### 3.6 预算/门禁影响

- 新文件只在 `tests/**` 与 `audits/**`，不改 `src/**`、`packages/scripts/**`、平台包或发布版本。
- 现有测试预算 `tests.lines <=55,000`（`docs/developer/architecture.md` 记录当前 19,813）；WP0 预计新增测试/夹具约 400–700 行（不含 audits 文档）；不得触碰 scripts 7,977/8,000 预算。未来 WP10 真实测试纳入时再统一治理门禁规则。
- 不新增 npm 运行时依赖；tests 使用 Node 内置 `node:test`/`assert` 与已有 `@deepseek-ai/cordis`；平台包动态路径只在可选 lane 运行，缺失时明确 skip。

## 4. 实施顺序（WP0 内部）

1. 写本设计文档（当前步骤）。
2. 建 `tests/_support/platform-fixtures.ts`、`platform-contract.ts`、`real-cordis.ts`。
3. 建默认绿测试：fixtures 形状测试、真实 Cordis runtime 装配/卸载测试。
4. 建 `tests/audit-regressions/run-audit-probes.ts` 与三项初始红探针；本地运行确认 P0 探针当前 FAIL（记录证据），默认 `node --test` 新测试通过。
5. 若有 `DSH_EVOLUTION_PLATFORM_NODE_MODULES`/`DSH_EVOLUTION_PLATFORM_SOURCE` 环境，运行真实平台契约 lane；无环境时运行并记录 skip 原因，不把 skip 当真实平台证据。
6. 写 `acceptance/WP0-acceptance.md`、`acceptance/INVARIANT-MATRIX.md`、更新 `PROGRESS.md`（WP0 状态），检查 git diff（仅 audits 与 tests/_support/contracts/audit-regressions 新文件；无 `src/` 改动）。

## 5. 完成门（WP0）

- 真实平台 fixtures 字段与平台源码锚点一致；测试证明旧字符串 fixture 不可能再被当平台契约。
- 真实 Cordis Context + 真实 runtime row + 真实临时 Vault 装配/卸载测试通过。
- 红探针运行器可复现至少两个已确认旧问题（计划要求至少一个；本设计首批三个），且不污染默认测试。
- I1–I8 矩阵存在；文档与 PROGRESS 更新；无生产源码修改、无发布。
