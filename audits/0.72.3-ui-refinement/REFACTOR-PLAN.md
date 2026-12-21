# 0.74.0 重构与实施路线（Phase 0 → 4）

依据 [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md) §13；本文件是执行清单；新决策回写 PLAN（修订/评审记录）与本文件。

## 0. 实施顺序（同组问题）

对每组问题：**读相关文档（DESIGN-v2/PLAN §/回执）→ 定性分析（问题本质/不变量/边界）→ 通读相关源码（当前 0.73.0 + 契约 + 平台 rc.4）→ 详细设计（接口/状态机/测试/证据）→ 才改代码 → 跑门禁/证据 → 回写文档**。不得跳过分析直接堆补丁；不得把短期工程量作为削减验收的理由。

## 1. Phase 0（不改产品 UI）— 本轮完成

- [x] 用户 goal 授权/`DCR-REQ-01`（client 7,500→10,000；函数门禁不放宽；bundle 双硬门）与 §12 缺口处置签认 → `PHASE0-APPROVALS.md`。
- [x] 审计/验收文档：`ACCEPTANCE-RUBRIC.md`、`OWNERSHIP-MAP.md`、`STATE-FIXTURE-MATRIX.md`、`STATE-PARITY-MATRIX.md`、`COPY-MATRIX.md`、`DESIGN-TRANSLATION.md`、`GREENFIELD-ARCH.md`、`REFACTOR-PLAN.md`、`DATA-SOURCE-MAP.md`。
- [x] G04：`expiry-registry.json` `migrate-v1-e2.expires=0.75.0`、`targetVersion=0.74.0`；`verify-expiry --version 0.74.0` exit 0。
- [x] G06 双路径：`verify-parity.mjs` 动态 catalog（新 `client/i18n/catalog/*.ts`/旧 `catalog.*.ts`）、param-copy/models params/ui-state 新路径优先旧 fallback、`hasView` 旧 views 兼容 + 新 pages AND；旧树实跑 **360/0/0 exit 0**。
- [x] G07：`verify-budget` 按扩展名 `ScriptKind.TSX/TS`；`verify-mutations` `EXPECTED_ANCHORS 24→25` + 新 `gate.f2-tsx-fn-over-100`（顶层 JSX 属性内 130 行箭头；旧 TS 0 函数/新 TSX 132 行箭头触发 `FN_OVER_100`）；全量 25/25 killed exit 0。
- [x] G01 预算：`LIMITS.src.client=10000`、`contract.test.ts` 上限同步、README；实测脚本 7,986 行（≤8,000）。`verify-budget --json` exit 0。
- [x] TSX spike：`packages/evolution/tsconfig.json` 增 `jsx: react-jsx` + DOM lib；overlay TS 6.0.3 对临时 TSX `tsc -p --noEmit` exit 0；`ci-overlay` 正常；spike 文件已删除。
- [x] 基线证据：`evidence/0.74.0-phase0.json`（G01/G04/G06/G07/TSX/基线数字）。
- [ ] mockup `版本 0.74.0` + settings 3 图重拍（在 Phase 1 视觉校准同批完成并记录差异）。
- [ ] G-DIAG-208 真实 rc.4 值记录（Phase 0 夹具 spike / Phase 2 真实 seed 后补 `evidence/0.74.0-diag208.json`）。

**Phase 0 退出标准**：交付物齐全；DCR/缺口已签；TSX spike 通过；TSX AST 门禁与 G07 新 anchor 实跑；G06 旧树 360/0/0 归档；G04 通过；G01 基线可过。旧树产品代码不改（除 verifier/tsconfig/contract-test budget 同步）。

## 2. Phase 1 新基建

1. `platform/*`（context/seats/transport/config-forms/chat/layout）+ `transport-browser.ts` 保留。
2. `core/*`（api/transport/errors/query/cursor/commands/format/diff/landing/raw/queries）+ 纯单测。
3. `models/*` + `shared/frontmatter-locate.ts` + `shared/authoring-limits.ts`（同时把 `verify-mutations` `domain.skill-doc-bom.file` 改为 `src/shared/frontmatter-locate.ts`；`rows/runtime.ts` 复用 `displayBodyText`；跑 G06 旧树仍 360/0/0；G07 复跑）。
4. `i18n/*`（复用/重写 8 语种 catalog + `param-copy.ts` 44×8）。
5. `styles/*`（tokens/base/shell/primitives/pages/settings/motion）+ `ui/primitives/*`。
6. `workbench/runtime.tsx`、`hooks.tsx`、`ui-state.ts`、`PageFrame.tsx`、`WorkbenchRoot.tsx`、`navigation.ts`、`HelpPopover.tsx`、`ViewBoundary.tsx`。
7. `index.ts` 新入口（旧 views 仍可保留到 Phase 3 切换；新模块不 import 旧 views）。
8. 纯模块单测；overlay 整树 `tsc -b` 零错误；`build-client` 实测；Overview 静态数据真实宿主视觉校准。

**Phase 1 退出标准**：core/platform/tests 无 React；整棵 `src` overlay `tsc -b`（TS 6.0.3 + @types/react 19.3.2，strict/noUncheckedIndexedAccess/exactOptionalPropertyTypes/noUnusedLocals/noUnusedParameters）零错误输出归档（含 core/commands.ts 等）；client build 通过；G01/bundle 预测复核；`verify-budget`/`verify-parity` 仍过。

## 3. Phase 2 新页面

顺序：Overview → Skills/SkillDetail → Memory → Review → Approval → Merge → Curator → Maintenance → Health → Diagnostics → Settings（+ Help/安装范围）。每页：真实夹具 + 截图对照 + 单测 + walkthrough 片段；关闭 `STATE-PARITY-MATRIX`/`COPY-MATRIX` 对应行；旧 views 不新增功能。

## 4. Phase 3 切换、删除与验收

- `index.ts` 切新 Workbench/Settings；删除全部旧 client 文件/旧 tests/旧守卫/旧文案（`REFACTOR-PLAN §5` 清单），`git grep` 清零。
- 全量测试/新 design-guard/freeze 重基线；版本 0.74.0（`FAMILY_VERSION`、root/三包 package.json、`platform-line.json`、mockups）。
- 真实 rc.4：22 主图 + §7 状态 + 派生（暗色/窄屏/8 语种/用户字号字体/reduced-motion）截图与 walkthrough（configForms 晚绑定、焦点交接、错误注入、真实保存/恢复、诊断跳转、命令失败）。
- 多模态/独立子智能体评审（美学/体验/键盘无障碍/性能）多轮，修至 0 P0/P1 + **新上下文 reviewer** 最终 PASS。
- 性能 raw+gzip 双指标 ≤0.73.0 基线；G01–G08/freeze/G05/G07/BOM anchor 全部通过；证据归档。

## 5. 旧代码删除清单（Phase 3；逐项在 `git grep` 核销）

- `src/client/` 旧：`adapters-pages.ts`、`adapters.ts`、`api.ts`、`approval-state.ts`、`context.ts`、`errors.ts`、`format.ts`、`landing.ts`、`localize-server.ts`、`shell.ts`、`store.ts`、`styles.ts`、`transport.ts`、`view-feedback.ts`、`i18n/catalog.*.ts`+`i18n/index.ts`（旧）、`i18n/rows.ts`（并入新）、`settings/param-copy.ts`/`params.ts`（并入新 models/i18n）、`ui/hooks.ts`/`primitives.ts`、`views/*.ts`；`index.ts` 重写。
- 保留 `transport-browser.ts` 顶层路径（G05 白名单）。
- 旧 client 测试：`tests/client/{adapters,approval-presentation,contract,core,errors,i18n,localize-server,merge-expired,settings,store,transport,ui-baseline,ui-redesign,ui-restoration}.test.ts` 替换为新的 core/platform/models/i18n/design-guard/contrast 测试；不得留旧守卫/旧文案/旧实现。
- `rows/runtime.ts` 的本地 `displayBody` 删除，改调 `shared/frontmatter-locate.ts#displayBodyText`；`shared/frontmatter-block.ts` 重导出 `locateFrontmatterBlock`/`displayBodyText`/类型（行为逐字）；`shared/skilldoc.ts` 保留 `AUTHORING_DESCRIPTION_BAR` 重导出。

## 6. Phase 4 发布验收

freeze/门禁/0.74.0 打包/CI/tag/npm-publish（**用户批准**）；公共 npm fresh profile + rc.4 真机（all/host，seeded/empty，截图/walkthrough/多模态复验）；证据 `evidence/0.74.0-*.json`、`audits/0.74.0*/RELEASE-EVIDENCE.md`；文档回填。退出：npm latest=0.74.0、fresh profile 验收通过、证据/回执落盘。

## 7. 实现期结果（0.74.0）

- 新 client 已全量落盘并成为唯一实现：76 文件、7,448 行；旧 client 实现/旧 views/旧 settings/旧 catalog.* /旧测试已按 §5 删除；`transport-browser.ts` 保留为唯一 fetch 适配器。
- 计划中的 core/platform/models/styles/ui/workbench 模块已建立；`MergeQueue` 归 `core/cursor.ts` 并由 ui-state 重导出；`tryKeyOr` 在 models/merge.ts 本地；`settings-ops.ts` 纯保存函数、`install-scope.ts` 纯版本常量（使 Node 测试可导入 TSX 之外的纯逻辑）。
- 编译：overlay `tsc -b`/build-lib exit 0；测试：全量 593/593 pass；门禁：budget/parity/platform/structure/expiry/generated/mutations 全绿；真机 seeded+empty 走查与截图见 `evidence/0.74.0-realhost.json` 与 `evidence/0.74.0-screens/`。
- 未关闭：bundle DCR-REQ-02（760.22/210.53 超旧基线，待用户批准）、npm 发布批准（2FA）、发布后 fresh-profile 复验；静态 mockup settings 3 图未重拍。
