# dsh-evolution 1.0 文档

dsh-evolution 是 DeepSeek Harness（DSH）的能力进化插件：把项目事实和用户偏好写入记忆，把可复用流程保存为技能，并提供技能检索、复核分析、技能合并、生命周期整理、维护扫描、写入审批和工作台界面。

1.0 是重写版，不是 0.69.1 的增量升级：

- 安装面从 19 个包收敛为 3 个包，装载行从 32/25 收敛为 all 12 行 / host 8 行。
- 持久状态从多代 sidecar、store 域和单元日志收敛为一个 E2 Vault `state.db`（SQLite，8 表）+ 物化内容树；写路径经 `Intent → ChangeSet → authorizer → Commit | PendingChange`，旧 `TxPlan` 外壳由 `VaultMemoryHome` 兼容承接，需要人审时落待批 Proposal。
- 旧 1.0 home 数据由独立迁移器 `evolve-migrate` 离线导入 E2 Vault：先备份、再 staging、校验通过后才切换；源 home 在切换前不被修改。0.69 旧迁移管线与旧 `migrate home` CLI 已按 DCR-21 删除。
- 命令、工具、路由、设置项和旧错误码保留等价面；已删除或降级的项见 [migration.md](migration.md) 与 [features.md](features.md)。

### 0.69.1 → 1.0 变化一览

| 面 | 0.69.1 | 1.0 |
|---|---|---|
| 包 | 19 个 | 3 个（runtime、all、host） |
| 装载行 | all 32 / host 25 | all 12 / host 8 |
| 持久状态 | store-v2 域 + sidecar + merge-state + unit journal + reports/events/activity 文件 | E2 Vault `state.db`（8 表）+ 物化 `skills/`/`memory/` + `held`；旧 1.0 `home.db` 仅离线迁移读取 |
| 写路径 | approval 队列/lease、tool 直接写、curator 直接写、merge 专用提交 | 一条 `Intent → ChangeSet → authorizer → Commit | PendingChange`；旧 `TxPlan`/Proposal 外壳由 `VaultMemoryHome` 兼容承接 |
| 读证据 | 多套（review reads/SkillObservationStore/session projection） | 内存 `ReadLedger` + 计划 `inputs`；工具事件 hash 匹配才记 |
| 合并 | vendor 引擎 + 本地 potion 模型目录 + pair 账本 | 确定性预筛 + golden；`merge.author` live-session Job + AuxModel 生成待批 Proposal；无 pair 账本/磁盘暂存 |
| 路由 | 20 条 `/api/dsh-evolution/*` | 2 条 exact：`POST /api/evolution/v1/query`、`POST /api/evolution/v1/command` |
| 错误 | 文案 + E-3xx | `{code, params}`；`ERROR_CODES` 78 + `API_ERROR_CODES` 13；旧 E-3xx 仅映射表 |
| 设置 | 8 张 namespace 卡 + 独立 policy 层 | 7 张行卡（44 E3）+ 行配置；policy 字段分配到行；`/evolution params` 只读 99 项 |
| 数据 | 旧 home 原地演进 | 一次性 `evolve-migrate`（plan/stage/verify/switch/rollback）；0.69 旧管线已删除 |

本文档描述的是当前源码树的真实状态。**当前发布版为 0.71.0（2026-12-19 发布，GitHub Actions run 50336774950，OIDC/provenance）**：0.70.0 是首次发布，0.70.1 修复了发布后 npm Web 端真机 QA 发现的缺陷（P1 D1 模型删除→恢复状态不一致、P2 D2/D3 与 QA-01..05、P3 QA-07..09），并修正 npm 元数据（repository/homepage/bugs 指向 lmzhen 镜像）与包 README；**已通过 GitHub Actions run 49729886929（OIDC trusted publishing + provenance）发布，发布后 fresh registry r17 真机验收 PASS、G01–G12 12/12 全绿**。0.70.1 经 GitHub Actions `.github/workflows/release.yml` 以 **npm trusted publishing（OIDC；provenance）** 发布：tag `v0.70.1` 触发 build（上游 `dsh-v0.3.0-rc.2` overlay → host libraries → build-lib → prepare-release → tests 527 → G01–G08），经 `npm-publish` environment 批准后发布 3 tarball（runtime→all→host）。0.70.0 是此前用户登录后 CLI 直发（无 provenance）。当前工作树目标版本为 **0.71.0（已提交 5956275，尚未发布）**。0.70.0 的 fresh registry 真机验收（真实宿主加载、真实浏览器界面、设置/审批/迁移/维护）已通过，桌面端按用户 2026-11-18 口径 waived（DCR-G6-1）；仍属“未验证/未接平台端口”的项在文中单列。证据与口径以 [developer/verification.md](developer/verification.md)、[developer/release-runbook.md](developer/release-runbook.md) 为准。

## 三个包

| 包（发布名） | 源码名 | 内容 |
|---|---|---|
| `@lmzhen/dsh-evolution` | `@deepseek-ai/dsh-evolution` | 唯一运行时与唯一客户端：shared、kernel 类型、vault、change、diagnosis、jobs、domain、platform、rows、client、migrate；根导出是仅 all 挂载的 UI 根行 |
| `@lmzhen/dsh-evolution-all` | `@deepseek-ai/dsh-evolution-all` | 完整安装：12 行（runtime + 10 能力行 + UI 根行） |
| `@lmzhen/dsh-evolution-host` | `@deepseek-ai/dsh-evolution-host` | 自动化安装：8 行（runtime + memory、skills、review、approval、curator、merge、maintenance） |

发布前源码包名以 `@deepseek-ai/` 开头，`prepare-release` 按 `--scope @lmzhen` 改写包名、依赖与 patch 行名。源码包名与发布名的差异只存在于构建阶段。

## 12 个装载行

| 行 id | all | host | 作用 |
|---|---|---|---|
| `runtime` | ✓ | ✓ | 根解析、打开 home、注册命令与两条 exact 路由、装配共享 op 层 |
| `memory` | ✓ | ✓ | 记忆读写（`MEMORY.md` / `USER.md`）、预算、`memory` 工具（仅 all） |
| `skills` | ✓ | ✓ | 技能库读取、平台 `SkillProvider` 与 `RevisionWatcher`（host 关闭 catalog） |
| `skill-authoring` | ✓ | — | `skill_manage` 工具（14 actions） |
| `skill-search` | ✓ | — | `skill_search` 工具与本地检索 |
| `skill-health` | 出厂禁用 | — | 独立健康行；默认关闭，健康查询由运行时 `HealthService` 兜底 |
| `review` | ✓ | ✓ | 复核计划/执行器、反馈、质量、威胁、学习图、回放、活动分析 |
| `approval` | ✓ | ✓ | 基于 `proposal` 表的待批队列与人审开关 |
| `curator` | ✓ | ✓ | 生命周期扫描、归档、consolidate、抑制与报告 |
| `merge` | ✓ | ✓ | 确定性候选预筛、merge 计划/提交/撤销；`merge_stage` 已按 DCR-12 退役 |
| `maintenance` | ✓ | ✓ | 维护扫描/facts、报告、handoff；`maintenance_probe` 已按 DCR-12 退役 |
| `ui` | ✓ | — | 包根 UI 挂载行；触发 `lib/client.js` 加载，仅 all 存在 |

host 形态没有 UI 根行，因此不加载客户端；`memory.modelTool=false`、`skills.catalog.enabled=false`，模型侧只有 `memory`。`maintenance_probe` 与 `merge_stage` 已按 DCR-12 退役，不再在 all/host 注册。

## 安装与升级入口

- 新装：见 [getting-started.md](getting-started.md)。npm 当前发布版为 `@lmzhen/dsh-evolution-all` / `-host` **0.70.1**（0.70.0 首发 + 0.70.1 修复补丁）；fresh registry profile 安装验证（0.70.0 已通过；0.70.1 发布后重验）all 12 行 / host 8 行。
- 从旧 1.0 home 迁移：先停旧宿主，运行 `evolve-migrate plan` 检查报告，再依次 `stage`、`verify`、`switch`；回滚用 `rollback --receipt`，步骤见 [migration.md](migration.md)。
- 1.0 运行时不读取旧目录；旧 home 请只通过迁移器处理。

## 文档索引

| 需要 | 文档 |
|---|---|
| 第一次安装、写一条记忆、验证技能 | [getting-started.md](getting-started.md) |
| 功能全景、每项功能的入口与边界 | [features.md](features.md) |
| 行配置、99 参数、44 个 E3 设置、旧 key 去向 | [configuration.md](configuration.md) |
| 25 个 `/evolution` 子命令、`/graph`、两条 HTTP 路由 | [commands.md](commands.md) |
| 3 个模型工具、`skill_manage` 14 actions、读证据规则 | [tools.md](tools.md) |
| 错误模型、错误码分组、旧 E-3xx 映射 | [errors.md](errors.md) |
| 1.0 home → E2 Vault 迁移、备份、回滚 | [migration.md](migration.md) |
| 锁、路径、审批、保护、备份/恢复/GC、诊断、迁移安全 | [security-and-operations.md](security-and-operations.md) |
| 分层、写链、数据库、读证据、事件、保留、DCR 与代码地图 | [developer/architecture.md](developer/architecture.md) |
| 环境、构建、测试、门禁、发布流程 | [developer/development.md](developer/development.md) |
| 当前验收台账：测试、预算、门禁、复核、未验真机项 | [developer/verification.md](developer/verification.md)、[developer/release-runbook.md](developer/release-runbook.md)（G6 发布 runbook） |

## 当前边界

- **当前 npm 发布版：0.71.0（2026-12-19，run 50336774950，OIDC provenance；2026-12-16 的 0.70.1 为前一版）**：三包 live（0.70.0 首发 + 0.70.1 补丁；字节与 dist 一致；仓库链接指向 lmzhen 镜像，包内带 README）；G6 发布后 fresh registry 验收 PASS（all 12/host 8 行、boot 无 warning、设置 7 卡 44 字段、UI 10/10、8 语、审批真写、维护、installed migrate 矩阵）；**0.70.1 经 GitHub Actions run 49729886929 发布（provenance；三包 latest=0.70.1；`npm-publish` environment 批准），发布后 fresh registry r17 真机验收 PASS（all 12/1、host 8/0、QA-01..05/07/08/09、D1 restore、migrate、10 视图/设置/审批/维护；`r17/registry/REPORT.md`）；G01–G12 全绿 12/12**（发布记录与当前台账见 [developer/verification.md](developer/verification.md)）；桌面端按用户 2026-11-18 口径 waived（DCR-G6-1），真实桌面未验。0.70.1 以 GitHub Actions trusted publishing（`release.yml` + `npm-publish` environment，OIDC/provenance）发布；0.70.0 为直发（无 provenance，R12-8 已由 CI 路径解决）。模型工具直调在 1.0.0 build 验证（0.70.x 仅版本常量差异），merge authoring/curator 破坏性写留首模型会话。
- **迁移器**：0.69 旧迁移管线与 `migrate home` 已按 DCR-21 删除；1.0 源使用 `evolve-migrate`，保留 receipts/backup 直到确认无需回滚。
- **已接与未接边界**：review aux 的 parent/model/tool 端口、merge 作者（live-session Job+Proposal）、AuxModel 复核/提名、`/evolution offload|condense`、curator LLM/consolidate/restore、review/learn inject、自动 turnEnd→inject、记忆自动注入、maintenance handoff 注入与 curator 自动 tick 均已接；归档技能已进入 Web `history.skills`/`skills.detail` 并可 restore；无平台 subagent/llm 时会话返回 `NEEDS_LIVE_SESSION` 或 typed 说明。仍未接：桌面真机验收；旧内核 GC/备份/重建接口已删除（E2 Vault retention/backup 待切 runtime）。逐项见 [features.md](features.md)。
- **旧数据默认不复制**：旧 0.69 迁移管线已按 DCR-21 删除；1.0 旧 home 仅由 `evolve-migrate` 离线导入 E2 Vault，旧 `domain-map.json`、`projection-journal.json`、`view-snapshots.json`、`.root-migration.json` 不导入。
- **旧 19 包**：1.0 主树不保留源码；它们的 npm 版本与 0.69.x 分支在发布时冻结/deprecated。

## 文档约定

- 语言：中文（与 0.69.1 用户文档一致）；命令、参数、配置键、错误码、路径保持源码原文。
- 口径：命令/参数/默认值/错误码以 `packages/evolution/src` 为准；数字以 `node packages/scripts/verify-budget.mjs --json` 与门禁输出为准；`/evolution params --json` 是 99 参数对照的机器可读来源。
- 链接：文档间使用相对 Markdown 链接；`run-gates` 的 `doc-links` 步骤检查 `docs/**/*.md` 的相对链接是否存在（锚点不校验存在性）。
- 活跃文档只放手册与当前验收；过程记录、审计长表、旧 `UPGRADE-*` 不进主树。本目录当前 13 个文件，预算上限 80 文件 / 10,000 非空行。
