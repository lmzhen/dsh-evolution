# 插件全量代码审计（2026-11-29）

本组文档是对 `D:\dsh\dsh-evolution-mirror` 全部插件代码的一次独立只读审计，目标是找出真实 bug、技术债、平台接口误用、同一功能的可选更优实现，以及整体架构的不合理处。

## 审计范围

- 仓库 HEAD：`4ad3fb3df`（审计开始时工作区干净）；
- 插件包：20 个 family 包（evolution-core / merge / merge-engine / commands / UI / host / activity / curator / review / approval / maintenance / discovery / skill-health / platform / memory / tool-skill-manage 等）；
- 源码：503 个 `.ts`/`.tsx`，约 81k 行（排除 tests、lib、dist、node_modules、release-staging）；
- 测试：548 个 `.spec.ts`；
- 平台语义对照：`D:\dsh\harness-rc5`（`dsh-v0.2.2-rc.5` 源码）；
- 架构基线：`85-versioned-snapshot-read.md`、`10-system-framework.md`、`11-target-architecture.md`、`80-p2-ledger.md`。

## 方法

- 7 个独立子智能体，各自全新上下文，只读代码/测试/平台源码，互不共享推理；
- 每个子智能体只写自己的报告文件，不修改代码；
- 结论必须带 `file:line` 和代码/测试/命令证据；区分「确定/实测/推断」；
- 严重级别：
  - **P0**：数据丢失/损坏、安全问题、核心写路径不可用；
  - **P1**：核心功能错误、迁移/HMR/恢复门禁失败；
  - **P2**：技术债、架构不合理、可维护性/性能风险、文档漂移；
  - **P3**：可读性、死代码、局部优化机会；
- 生成文件（`generated/`、locale、lib、dist）不作为主要 findings，但其生成源会审。

## 报告索引

| 报告 | 范围 | 状态 |
|---|---|---|
| [01-core-store](01-core-store.md) | state/store、锁、CAS、崩溃恢复、IO、run-registry | 完成 |
| [02-core-skill-platform](02-core-skill-platform.md) | skill tree/unit、reports、surface、platform contract | 完成 |
| [03-merge](03-merge.md) | merge 插件、engine、worker、scan/runtime/report | 完成 |
| [04-commands-ui](04-commands-ui.md) | host 命令、UI、client-kit、路由/fallback | 完成 |
| [05-sidecars](05-sidecars.md) | activity/curator/review/approval/discovery/memory 等 | 完成 |
| [06-platform-seam](06-platform-seam.md) | 全量平台接口使用与契约 | 完成 |
| [07-architecture-debt](07-architecture-debt.md) | 跨包架构、重复实现、死代码、文档/门禁债 | 完成 |
| [08-system-integrity-framework](08-system-integrity-framework.md) | 第一性原理/系统科学/系统工程整合：五域、十律、全量问题映射、修复路线、治理规则 | 完成 |
| [09-optimal-refactor-blueprint](09-optimal-refactor-blueprint.md) | 长期最优重构蓝图：单产品/单事务/单表面、目标架构、平台改动、迁移与验收 | 完成 |
| [10-refactor-execution-plan](10-refactor-execution-plan.md) | 执行计划与 Kernel 设计：差距矩阵、平台 ADR、workstreams、故障矩阵、里程碑 | 已终止（新包路线回退） |
| [15-release-readiness](15-release-readiness.md) | 新包发布门与缺口 | 已放弃发布 |
| [16-cutover-release-plan](16-cutover-release-plan.md) | 新包 cutover/release 设计 | 未执行，随回退作废 |
| [17-github-all-bundle-research](17-github-all-bundle-research.md) | GitHub all 形态插件调研 | 完成 |
| [18-surface-capability-grouping](18-surface-capability-grouping.md) | 新包 tool 分组设计 | 仅作实验记录 |
| [19-tool-inventory-review](19-tool-inventory-review.md) | 20 tool（22 operation）职责/重叠/退出审查 | 仅作实验记录 |
| [20-rollback-decision-and-new-plan](20-rollback-decision-and-new-plan.md) | 回退决定与重新立项原则 | 已执行（归档） |
| [21-robust-incremental-optimization-blueprint](21-robust-incremental-optimization-blueprint.md) | 旧 family 增量收敛蓝图（当前执行方案） | 执行中（B1 完成；B2 设计） |
| [B0-baseline-report](B0-baseline-report.md) | B0 测试/profile/state/能力矩阵基线 | 初测完成，待评审 |
| [B0-entrypoints](B0-entrypoints.md) | B0 模型工具/命令/路由/UI 入口清单 | 初评完成，deferred 项在文内 |
| [B0-freeze-decision](B0-freeze-decision.md) | B0 条件冻结 ADR | Accepted；native/CI 为 B1 合并门 |
| [B1-recovery-design](B1-recovery-design.md) | B1 UnitKernel converge/undo + legacy run 终态设计 | 已实施；fast 817 / full 2589 绿 |
| [B2-merge-wiring-design](B2-merge-wiring-design.md) | B2 merge ports/unit/selector 收敛设计 | 已本地收口；两条 fixture 测试 B9 |
| [B3-io-seam-design](B3-io-seam-design.md) | B3 IO/平台接缝收敛设计 | P1+body 已实施；contract capability deferred B8 |
| [B4-discovery-snapshot-design](B4-discovery-snapshot-design.md) | B4 发现域快照/投影设计 | P1/P2 关键项已实施；单 store command 待续 |
| [B5-concurrency-kit-design](B5-concurrency-kit-design.md) | B5 并发 kit 单源设计 | kit/锁序/门禁/serial 单源已落地；lease/curator 明确不并入 |
| [B6-state-provider-retirement-design](B6-state-provider-retirement-design.md) | B6 state provider 3→2 设计 | v1 自动迁移 + 2 provider 已落地；真实 home 演练待续 |
| [B7-core-layers-manifest-design](B7-core-layers-manifest-design.md) | B7 core 分层/manifest 设计 | P1 已落地；P2 留 B9 |
| [B8-command-ui-i18n-design](B8-command-ui-i18n-design.md) | B8 命令/UI/i18n 设计 | fallback/文案门禁/locale 快捷常量已收敛 |
| [B9-gates-docs-release-design](B9-gates-docs-release-design.md) | B9 门禁/文档/发布设计 | 设计，待实施 |
| [family-capability-matrix](family-capability-matrix.md) | 20 包功能矩阵 | 待 B0 评审冻结 |

## 汇总

跨报告去重、优先级和重构顺序见 [00-summary.md](00-summary.md)（全部报告完成后生成）。

## 边界

- 本审计是静态/半动态代码审计，不等同于产品验收；没有做真实 API 压测、模糊测试或长期运行；
- 平台实现以 rc.5 源码为准，0.61.3 发布包里的 bundle 可能与源码存在构建差异；
- P0/P1 是建议复核项，采纳前需要再次对照运行时证据。
