# @lmzhen/dsh-evolution

Evolution 1.0（架构代称）的运行时、行实现与工作台：在 DeepSeek Harness（DSH）里维护技能、记忆、复核、写入审批、技能合并、生命周期整理、维护扫描与健康诊断。

> 当前版本：**0.83.0**（原生适配 DSH `0.4.0-rc.2`；npm `next` 发布通道）。DSH `0.3.0-rc.5` 线使用 0.79.0，DSH `0.3.0-rc.4` 线使用 `latest` 0.77.0；DSH `0.4.0-rc.1` 线使用 0.82.0；旧 0.69.1 线已冻结。本包是 **3 包家族**的运行时核心，通常不单独安装，而是安装 `@lmzhen/dsh-evolution-all`（完整）或 `@lmzhen/dsh-evolution-host`（纯宿主）。

## 安装

DSH profile 安装请优先从 npm 安装 bundle：

```bash
# DSH 0.4.0-rc.2（npm next 的 0.83.0）
dsh plugin --profile web add @lmzhen/dsh-evolution-all@0.83.0
# 或仅宿主自动化（二者互斥，先卸 all 再装 host）
dsh plugin --profile web add @lmzhen/dsh-evolution-host@0.83.0
# DSH 0.4.0-rc.1 用户使用 0.82.0
dsh plugin --profile web add @lmzhen/dsh-evolution-all@0.82.0
# 旧平台线：DSH 0.3.0-rc.5 用 0.79.0；DSH 0.3.0-rc.4 用 npm latest 的 0.77.0
dsh plugin --profile web add @lmzhen/dsh-evolution-all@0.79.0
```

- `@lmzhen/dsh-evolution-all`：runtime + 10 个能力行 + 客户端工作台（12 装载行，1 个 bare root）。
- `@lmzhen/dsh-evolution-host`：仅宿主自动化（8 装载行，不加载客户端；无工作台/设置面板）。
- 本包 `@lmzhen/dsh-evolution`：runtime 与全部行模块、迁移 CLI（`lib/migrate.js`）。依赖 `@deepseek-ai/dsh-atomic-write`、`@deepseek-ai/dsh-error`、`@deepseek-ai/schemastery`、`minisearch`、`yaml`。

要求：Node `^24.22.3 || >=26.13.1`；DSH 平台线 `0.4.0-rc.2`。0.83.0 的 all/host 包依赖同版本 runtime，由 npm 正常解析；从源码构建/本地 tarball 安装流程见 [docs/getting-started.md](../../docs/getting-started.md)（本地未发布 tarball 需要在 profile `pnpm-workspace.yaml` 用 `overrides` 指向 runtime tarball）。

## 能力

- **技能**：`skill_manage` / `skill_search` 模型工具、工作台技能列表/详情/历史/恢复、支持文件、`/evolution skills health|refresh`。工作台正文与历史正文默认以平台 `MarkdownText` 预览、可切原文；版本差异默认“改动预览”（按自包含 Markdown 片段列出新增/修改/删除、位置、改动处与章节摘要；引用/脚注等整项按原样显示），可切“两版正文”上下堆叠两版正文或“原文”逐行差异；首版有可渲染正文时默认“整篇新增”，否则默认“原文”。显示上限、保守规则与已知限制见 `docs/features.md` 的“工作台与设置”一节及 `audits/skill-changes-preview/`（0.77.0；阅读与改动预览的已知限制见 `docs/features.md` 与 `audits/0.77.0/`）。
- **记忆**：`memory` 模型工具（`memory` / `user` 两份）、工作台记忆查看/编辑；记忆经 systemPrompt 注入，不提供 `/evolution memory` 命令。
- **复核与审批**：复核视图、写入策略、`/evolution pending|approve|reject`；审批开启时写入落待批 Proposal（`/graph edit` 等），支持 approve/reject/undo/stale 语义。
- **合并**：`/evolution merge`、候选预筛与历史；`merge_stage` 模型工具已按 DCR-12 退役，`merge pair --target --mode` 经 live-session `merge.author` Agency 子代理任务生成待批 Proposal（无平台 subagent/会话返回 `NEEDS_LIVE_SESSION`，不伪造）。
- **整理**：`/evolution curator run` 确定性运行（stale/归档/合并候选/报告）、`restore|consolidate` 命令、60s 自动 tick（受 enabled/autoStart/间隔/暂停门控）、平台 `llm` 接线后的 LLM 提名（无端口时 `NEEDS_LIVE_SESSION`）。
- **维护与健康**：`/evolution maintain [--timeout=<ms> | --facts]`、`maintain status|report|handoff|cancel`、13 项健康信号与诊断视图；`maintenance_probe` 模型工具已按 DCR-12 退役，读能力由 `skill_manage inspect`/Diagnosis 承接。
- **迁移**：`evolve-migrate plan|stage|verify|switch|rollback`（bin 入口为 `lib/migrate.js`）将旧 1.0 `home.db` 单向量导入 E2 Vault（根外备份/校验/切换/回滚）；旧 0.69 `migrate home`/`legacy-*` 已按 DCR-21 删除。

## 数据与回滚

- 状态：E2 Vault `state.db` + 物化内容树（技能/记忆/备份）；写路径单一：`Intent → ChangeSet → 授权 → Commit | PendingChange`。旧 1.0 `home.db` 只由离线迁移器读取。
- 迁移先 `plan` 只读预检，再 `stage`（根外备份 + manifest）、`verify`、`switch --receipt`；需要回滚执行 `rollback --receipt`，receipt/备份篡改会拒绝。详见仓库 `docs/migration.md`。
- 旧 0.69.1 旧迁移管线已删除；旧 1.0 数据请只通过 `evolve-migrate` 迁移。

## 边界（诚实说明）

- 已接线：`/evolution learn|review` live-agent 注入、review aux（平台 llm + completed 边界冻结的父请求前缀：父 header config/tools、父消息、toolHistory 原样复用，父 assistant reasoning+replayState 回放，只在末尾追加 review user 指令；完成协议为最终 assistant 文本 JSON 报告，解析失败一次更正后仍失败记 partial `invalid-report`；不向父工具目录/toolHistory 追加 review 工具；报告记录首轮 `cacheMiss` 与 `cacheReuseRatio`；结果通知仅错误默认且通知回合不触发复核）、curator 自动 tick 与平台 llm 提名/restore/consolidate、merge pair 的 `merge.author` 子代理任务 + AuxModel 二次复核 + 待批 Proposal、记忆自动注入、maintenance handoff 注入、approval.restage、offload/condense。0.80.0 的深度复核/整理提名/合并作者结果由任务子代理调用内部 `evolution_job_submit` 提交（真实子代理，保留父预设/工具/目录），详见仓库 `docs/features.md#agency-任务交付0800dsh-04`。
- 0.82.0 根治长会话 review aux 的首轮缓存缺口：aux 请求严格保持父请求前缀不变（header config/tools、父 messages、toolHistory 原样，只在末尾追加一条 review user 指令），不再依赖模型/路由的 `tool_update` 能力；review 写入只用父工具目录已有的 `memory`/`skill_manage`/`skill_search`，完成协议改为最终 assistant 文本 JSON 报告（失败追加一次更正 user 消息，再失败 partial `invalid-report`），删除 `review_wait`/`review_done` 工具；报告以父最后 assistant usage 的 `cacheReadTokens` 为基线记录首轮 `cacheMiss`/`cacheReuseRatio`。0.81.0 引入的冻结父前缀与通知防自激修复保留；发布与验证证据见仓库 `audits/0.82.0/`，0.81.0 证据见 `audits/0.81.0/`。桌面端仍按用户 2026-11-18 Web-only 口径 waived（DCR-G6-1）。
- 发布记录与门禁证据：仓库 `docs/developer/verification.md`、`docs/developer/release-runbook.md`；本轮发布证据在仓库审计台账（`full-code-audit-2026-12-15/40-round12-release-record.md`）。

## 仓库与问题

- 源码/文档：<https://github.com/lmzhen/dsh-evolution>
- 问题反馈：<https://github.com/lmzhen/dsh-evolution/issues>

## License

MIT
