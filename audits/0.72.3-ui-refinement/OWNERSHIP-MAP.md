# 0.74.0 所有权与评审角色（Ownership Map）

## 1. 模块 owner（实施期）

| 范围 | 主要文件 | 负责内容 | 验收 owner |
|---|---|---|---|
| 平台端口 | `client/platform/*`、`client/transport-browser.ts` | seats/transport/config-forms/chat/layout；G05 白名单 | lead |
| 核心状态 | `client/core/*` | api/transport/errors/query/cursor/commands/format/diff/landing/raw/queries | lead + 独立代码复核 |
| 模型/契约 | `client/models/*`、`src/shared/frontmatter-locate.ts`、`src/shared/authoring-limits.ts`、`rows/runtime.ts` | DTO→模型、缺口降级、共享纯模块 | lead + 独立代码复核 |
| i18n | `client/i18n/*` | 8 语种 catalog、param-copy 44×8、COPY-MATRIX | lead + 多模态/文案复核 |
| 样式/原语 | `client/styles/*`、`client/ui/*` | tokens/CSS/primitives/contrast/design-guard | lead + 多模态评审 |
| 运行时/壳 | `client/workbench/{runtime.tsx,hooks.tsx,ui-state.ts,WorkbenchRoot.tsx,PageFrame.tsx,navigation.ts,HelpPopover.tsx,ViewBoundary.tsx}` | Runtime、hooks、壳、焦点、compact/narrow、help | lead + 键盘无障碍复核 |
| 页面 | `client/workbench/pages/*` | Overview/Skills/Detail/Memory/Review/Approval/Merge/Curator/Maintenance/Health/Diagnostics | lead + 多模态/体验评审 |
| 设置 | `client/workbench/settings/*` | 7 卡/44 字段、保存/恢复/错误/只读、诊断卡、安装范围 | lead + 真实宿主 walkthrough |
| 入口 | `client/index.ts`、`env.d.ts`、`css.d.ts` | slots/locale/styles/runtime 生命周期；FAMILY_VERSION | lead |
| 构建/门禁 | `packages/scripts/*`、`packages/evolution/tsconfig.json`、`package.json`、freeze/expiry | G01–G08、DCR、版本/发布 | lead + 独立复核 |
| 审计/证据 | `audits/0.72.3-ui-refinement/*`、`audits/0.74.0*/` | 计划/矩阵/夹具/截图/证据/回执 | lead |

## 2. 评审角色（独立上下文；不得自评）

| 角色 | 输入 | 结论 |
|---|---|---|
| 方案评审人（已完成 Round 1–15） | 方案+回执+源码+目标 CSS | Round 15 PASS（0 P0/P1） |
| 多模态美学评审 | 真实 rc.4 截图（主图+派生）+ 目标图 + DESIGN-v2 | 逐图美学一致/差异；P0/P1 清零并新 reviewer 复验 PASS |
| 体验/键盘无障碍评审 | walkthrough activeElement/Tab/aria/空态/错误/help/设置保存 | 体验一致+键盘可达；P0/P1 清零 |
| 性能/门禁评审 | `verify-budget`/bundle/verifier 输出、fresh profile | 硬门通过或显式批准 DCR |
| 代码质量独立复核 | 全部 diff/新代码+测试 | 逐条 P0/P1 复验；最终新上下文 reviewer PASS |

## 3. 变更控制（防漂移）

- 任何偏离 DESIGN-v2 的视觉/行为：记录到 `DESIGN-TRANSLATION.md`/`COPY-MATRIX.md`，说明原因（平台硬边界/性能/更优）与证据；影响验收基线的须评审/用户签认。
- 任何方案级变更（接口/预算/门禁/缺口处置/测试策略）：更新 `IMPLEMENTATION-PLAN.md` 修订记录（新 §12.x 或 §31+）并记入 `REFACTOR-PLAN.md`；重大变更重新起独立 reviewer。
- 新发现必须回写相关矩阵/夹具/证据文档，禁止只在聊天中记录。
- 用户保留：npm-publish 批准、bundle 超线 DCR、验收基线变更决定权。
