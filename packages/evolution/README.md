# @lmzhen/dsh-evolution

Evolution 1.0（架构代称）的运行时、行实现与工作台：在 DeepSeek Harness（DSH）里维护技能、记忆、复核、写入审批、技能合并、生命周期整理、维护扫描与健康诊断。

> 当前发布版本：0.70.1（2026-12-16；经 GitHub Actions trusted publishing / OIDC 发布；0.70.0 首发 + 0.70.1 修复补丁）。旧 0.69.1 线已冻结；本包是 **3 包家族**的运行时核心，通常不单独安装，而是安装 `@lmzhen/dsh-evolution-all`（完整）或 `@lmzhen/dsh-evolution-host`（宿主自动化）。

## 安装

DSH profile 安装请优先从 npm 安装 bundle：

```bash
dsh plugin --profile web add @lmzhen/dsh-evolution-all
# 或仅宿主自动化（二者互斥，先卸 all 再装 host）
dsh plugin --profile web add @lmzhen/dsh-evolution-host
```

- `@lmzhen/dsh-evolution-all`：runtime + 10 个能力行 + 客户端工作台（12 装载行，1 个 bare root）。
- `@lmzhen/dsh-evolution-host`：仅宿主自动化（8 装载行，不加载客户端；无工作台/设置面板）。
- 本包 `@lmzhen/dsh-evolution`：runtime 与全部行模块、迁移 CLI（`lib/migrate.js`）。依赖 `@deepseek-ai/dsh-atomic-write`、`@deepseek-ai/dsh-error`、`@deepseek-ai/schemastery`、`minisearch`、`yaml`。

要求：Node `^24.22.3 || >=26.4.0`；DSH 平台线 `0.3.0-rc.2`。

## 能力

- **技能**：`skill_manage` / `skill_search` 模型工具、工作台技能列表/详情/历史/恢复、支持文件、`/evolution skills`。
- **记忆**：`memory` 模型工具（`memory` / `user` 两份）、工作台记忆查看/编辑、`/evolution memory`。
- **复核与审批**：复核视图、写入策略、`/evolution approval`；审批开启时写入落待批 Proposal（`/graph edit` 等），支持 approve/reject/undo/stale 语义。
- **合并**：`/evolution merge`、`merge_stage` 工具（仅合并子会话）、候选预筛与历史；作者阶段需要 live session（未挂接时返回 `NEEDS_LIVE_SESSION`，不伪造）。
- **整理**：`/evolution curator run` 确定性运行（stale/归档/合并候选/报告）；破坏性动作在首模型会话补验。
- **维护与健康**：`maintenance_probe` 工具、`/evolution maintain`（`--timeout/status/report/handoff/--facts`）、13 项健康信号与诊断视图。
- **迁移**：`node <profile>/node_modules/@lmzhen/dsh-evolution/lib/migrate.js home --dry-run|--commit` 单向量 `0.69.x → 1.0` home（备份/staging/校验/回滚）；`legacy-0.69/` 只读保留，迁移器 sunset 0.72.0。

## 数据与回滚

- 状态：一个 SQLite `home.db` + 物化内容树（技能/记忆/备份）。写路径单一：`TxPlan → apply`，需人审时为待批 `Proposal`。
- 迁移前先 `--dry-run` 看报告；`--commit` 会先备份；`rollback --backup <dir> --dsh-home <dir>` 可回滚。迁移器与旧文件窗口见仓库 `docs/migration.md`。
- 旧 0.69.1 数据不会被 1.0 运行时直接读取；请只通过 `migrate home` 处理。

## 边界（诚实说明）

- 未接平台端口的能力会返回明确 typed 错误/说明，不会伪造：`/evolution learn|review`（NOT_IMPLEMENTED）、merge 作者/决策真写（需 live session）、curator 自动定时器、AuxModel 复核/提名、记忆自动注入、maintenance handoff 注入会话等。
- 桌面端未做真机验收（按用户 2026-11-18 Web-only 口径 waived，见 DCR-G6-1）；Web 端已通过 fresh registry 真机验收。
- 发布记录与门禁证据：仓库 `docs/developer/verification.md`、`docs/developer/release-runbook.md`；本轮发布证据在仓库审计台账（`full-code-audit-2026-12-15/40-round12-release-record.md`）。

## 仓库与问题

- 源码/文档：<https://github.com/lmzhen/dsh-evolution>
- 问题反馈：<https://github.com/lmzhen/dsh-evolution/issues>

## License

MIT
