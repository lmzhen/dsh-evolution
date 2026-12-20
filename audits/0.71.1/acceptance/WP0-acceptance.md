# WP0 验收记录：契约与验证基线

- 日期：2026-12-19
- 设计：[WP0-contracts-harness.md](../design/WP0-contracts-harness.md)
- 范围：WP0（0.1–0.5）；不修改 `packages/evolution/src/**`、`packages/scripts/**`、平台包、版本或发布状态
- 结论：**完成**（WP0 完成门满足；平台真实源码/真实 LocalJobRegistry lane 均实际执行，未 skip）

## 交付物

1. `packages/evolution/tests/_support/platform-fixtures.ts`
   - 平台真实形状工厂：`FinishReason` 五类对象（含 aborted/error 的 `LlmFailure`）、`StreamChunk`（含独立 usage chunk）、`ToolExecutionFailure`（错误码在 `error.info.code`）、`SubagentResult`（强制 `stopReason` 五选一、允许非 completed 部分输出）、`ConfigForm.mutate` `Promise<boolean>`、`agent/inbox` inserted/claimed/discarded 形状。
2. `packages/evolution/tests/_support/platform-contract.ts`
   - 解析真实平台源码根/安装的 node_modules；bare import 优先，缺失时按 `DSH_EVOLUTION_PLATFORM_NODE_MODULES` 的动态入口加载；不可用返回明确 skip 原因，不伪造通过。
3. `packages/evolution/tests/_support/real-cordis.ts`
   - 真实 `new Context()` + `ctx.provide('profileContext'/'configEditor', ...)` + `ctx.plugin(runtimeRow)` + 真实临时 Vault/home；支持可选真实能力行挂载；`dispose()` 逆序卸载、关闭以及清理临时目录；`attachRealJobs(ctx)` 挂载真实安装的 `dsh-jobs-local`。
4. 默认绿测试（不触碰生产源码）：
   - `tests/contracts/platform-fixtures.test.ts`（5 tests）
   - `tests/contracts/platform-source-contract.test.ts`（2 tests：真实平台源码锚点 + 真实 LocalJobRegistry start/get/kill/wait）
   - `tests/contracts/real-cordis-runtime.test.ts`（2 tests：真实 Cordis runtime 打开真实 Vault/关闭；真实 memory row 挂载）
5. 红/绿探针运行器：`tests/audit-regressions/run-audit-probes.ts`（独立于默认 `*.test.ts` glob；不污染默认套件）
6. `acceptance/INVARIANT-MATRIX.md`：I1–I8 验证映射。

## 执行证据

### 1. WP0 新契约测试（真实平台 lane）

命令（在仓库根）：

```powershell
$env:DSH_EVOLUTION_PLATFORM_SOURCE='D:\dsh\_lab\evolution-1.0\g4-build\overlay\packages'
$env:DSH_EVOLUTION_PLATFORM_NODE_MODULES='C:\Users\limengzhen\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh\node_modules'
node --test packages/evolution/tests/contracts/platform-fixtures.test.ts packages/evolution/tests/contracts/real-cordis-runtime.test.ts packages/evolution/tests/contracts/platform-source-contract.test.ts
```

结果（2026-12-19）：

```text
tests 9 / pass 9 / fail 0 / skipped 0
- WP0 platform fixtures use real discriminated FinishReason objects
- WP0 stream fixtures carry real usage before finish and raw tool-call argument deltas
- WP0 tool failure fixture puts the routing code at error.info.code
- WP0 SubagentResult fixture always carries platform stopReason and allows partial non-completed output
- WP0 ConfigForm.mutate and inbox fixtures retain boolean/event-kind contracts
- WP0 fixtures match the real DSH 0.3.0-rc.2 platform source anchors
- WP0 real platform LocalJobRegistry owns start/get/kill/wait on a real Cordis Context
- WP0 real Cordis root row opens a real temp Vault and exposes the production host
- WP0 real Cordis lifecycle mounts and disposes a capability row without fake RowContext
```

以上 `skipped 0` 证明：真实平台源码锚点和真实安装的 `dsh-jobs-local` 都在本机执行过，不是 mock/skip 结果。

### 2. 全量默认测试回归

命令：`node --test "packages/evolution/tests/**/*.test.ts"`（环境变量同上）

结果（2026-12-19，日志见 lab `wp0-full-tests.log`）：

```text
tests 519 / pass 519 / fail 0 / skipped 0 / duration 89.8s
```

原 510 + WP0 新 9 = 519；默认测试保持全绿。

### 3. 红/绿审计探针（红表示审计缺陷仍在，供 WP1/WP2/WP3 转绿）

命令（在 `packages/evolution`）：`node tests/audit-regressions/run-audit-probes.ts`

结果（2026-12-19）：

```text
WP0 audit probes (3) — red means the audit defect is still present
FAIL state-projection-5000 [WP1] (08 A-01, 01 P1-5)
     getMeta(review.last)=null after 5000 later meta records (want "keep-me")
FAIL threat-scan-long-filler-window [WP2] (07 F01)
     scanText(length=70029) returned []; want at least one prompt-injection finding
FAIL nul-skip-authorizer [WP2 / WP3] (08 A-03, 03 S-04)
     plain=THREAT_BLOCKED; withTrailingNul=allowed; want both THREAT_BLOCKED
probes: 0 PASS, 3 FAIL  (退出码 1，预期红)
```

- 探针只写 OS 临时目录并清理；不修改仓库文件。
- 探针预期在对应 WP 修复后转 PASS；WP11 最终验收要求探针与全量测试均绿。

### 4. 预算/GIT 边界

- `node packages/scripts/verify-budget.mjs --json`：`verdict 0`，无 violations。
  - `tests.lines 20436 / 55000`（+623，原 19,813）；`src.total 40273 / 50000` 未变；`scripts.lines 7977 / 8000` 未变。
- `git status --short`：仅新增 `audits/`、`packages/evolution/tests/_support/`、`packages/evolution/tests/audit-regressions/`、`packages/evolution/tests/contracts/`；**无 `src/**`、`packages/scripts/**`、package.json 改动**。

## WP0 对原计划的覆盖核对

- 0.1 真实类型 fixtures：完成（含源码锚点验证）。
- 0.2 真实 Cordis/Loader 组合 harness：完成最小真实 Cordis Context + runtime row + 真实 Vault + 真实 ability row（memory）装配/卸载；真实 LocalJobRegistry 已接入。未引入 Loader YAML 配置模块（真实 Context+plugin 已覆盖生命周期）；Cordis Loader 级 YAML 组合可在 WP5/WP10 按需扩展，不在此伪称已跑。
- 0.3 审计复现红/绿回归：已完成第一批 3 条 P0/安全探针（A-01/01 P1-5、07 F01、08 A-03/03 S-04）。迁移/回滚、Job 取消/重启、review 通知三态、reconcile held/delete、审批 TTL/actor、配置 false 回执等复杂复现将在其**归属 WP 实现前**作为同样格式的红测试/探针加入并在该 WP 修复后转绿（计划/设计已注明）；WP0 不伪称这些已跑。这一点不改变 WP0 完成门（至少复现旧 P1 一个，本处复现 3 个）。
- 0.4 I1–I8 不变量矩阵：完成 `acceptance/INVARIANT-MATRIX.md`；真实 Jobs 基线通过。
- 0.5 验收门/删除清单模板：设计文档/计划已定义；后续 WP 按 WP-ACCEPTANCE 记录继续；进度更新见 `PROGRESS.md`。

## 已知未完成（不隐藏）

- 产品缺陷本身未修（按计划 WP1/2/… 执行；WP0 只建立验证基线）。
- 其他平台复杂契约的真实宿主级复现待各自 WP；全量真机（npm web/desktop CUA/registry）待 WP10/WP11。
- 未发布/未打 tag/未 push；保持 goal 的发布门关闭。
