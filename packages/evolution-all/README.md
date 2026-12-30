# @lmzhen/dsh-evolution-all

DeepSeek Harness 的 Evolution 1.0 **完整安装 bundle**：`@lmzhen/dsh-evolution` 运行时 + 10 个能力行 + 客户端工作台（共 **12 装载行**，1 个 bare root）。默认安装选本包。

> 当前版本：**0.83.0**（原生适配 DSH `0.4.0-rc.2`；npm `next` 发布通道）。DSH `0.3.0-rc.5` 线使用 0.79.0，DSH `0.3.0-rc.4` 线使用 `latest` 0.77.0，DSH `0.4.0-rc.1` 线使用 0.82.0。与 `@lmzhen/dsh-evolution-host` 互斥：先卸 `all` 再装 `host`。

## 安装

```bash
# DSH 0.4.0-rc.2（npm next 的 0.83.0）
dsh plugin --profile web add @lmzhen/dsh-evolution-all@0.83.0
# DSH 0.4.0-rc.1 用户使用 0.82.0
dsh plugin --profile web add @lmzhen/dsh-evolution-all@0.82.0
# 旧平台线：DSH 0.3.0-rc.5 用 0.79.0；DSH 0.3.0-rc.4 用 0.77.0
dsh plugin --profile web add @lmzhen/dsh-evolution-all@0.79.0
# 重启宿主后，Web 端侧栏出现「能力进化」工作台；设置页出现 7 张家族卡片（44 字段 + 诊断）
```

- 装载行（12）：`runtime`、`memory`、`skills`、`skill-authoring`、`skill-search`、`skill-health`、`review`、`evolution-approval`、`curator`、`merge`、`maintenance`、`ui`（bare root）。
- 依赖：`@lmzhen/dsh-evolution`（同版本）+ 平台依赖（包清单解析 `@deepseek-ai/dsh-atomic-write` / `@deepseek-ai/dsh-error` 精确 `0.4.0-rc.2`；`@deepseek-ai/schemastery` 走 npm 依赖）。
- 要求：Node `^24.22.3 || >=26.13.1`。

## 能做什么

- **工作台（10 视图）**：总览、技能、记忆、复核、审批、合并、整理、维护、健康、诊断；支持 8 语（zh/en/ja/es/fr/de/ru/pt）与 1440/1024/390 布局。
- **写入与审批**：单一写路径 `TxPlan → apply`；审批开启时写入落待批 Proposal；`/graph edit`、`/evolution pending|approve|reject`、`/graph delete` / `skill restore` 等命令与工作台操作等价。
- **模型工具（3 个家族工具）**：`memory`、`skill_manage`、`skill_search`；`maintenance_probe`/`merge_stage` 已按 DCR-12 退役。
- **预设原生过滤**：DSH `0.4.0-rc.2` 的 `chat` 预设原生只允许 `web_search` / `web_fetch`，家族工具在该预设下不可见；`standard` / `ptc` / `cordis` 可见，`minimal` 按平台默认可见。插件不再维护按预设名的过滤表；usage 与自动复核通过公开 `tools.get` 探针跟随平台可见性；细节见 [docs/tools.md](../../docs/tools.md)。
- **合并 / 整理 / 维护**：`/evolution merge`、`/evolution curator run`、`/evolution maintain [--timeout=<ms> | --facts]`、`maintain status|report|handoff|cancel` 与 Diagnosis 13 信号。
- **迁移**：`evolve-migrate plan|stage|verify|switch|rollback`（`lib/migrate.js`）迁移旧 1.0 `home.db` 到 E2 Vault；旧 0.69 `migrate home`/旧管线已按 DCR-21 删除。

## 配置与安全

- 设置页 7 张家族卡片：`evolution-approval`、`merge`、`skill-authoring`、`curator`、`maintenance`、`review`、`memory`（44 声明字段、E3 元数据、诊断卡）。
- 审批默认关闭（`evolution-approval.enabled=false`）；开启后技能/记忆写入（含模型工具）先落待批 Proposal。合并在 `merge` 卡片有独立审批/写入控制。
- 写/回滚：`/evolution skill history|undo|restore`、`/graph edit|delete`、`skill restore`；`rollback` 针对迁移备份。

## 边界（诚实说明）

- 已接线：`/evolution learn|review` live-agent 注入、curator 60s 自动 tick 与平台 llm 提名/restore/consolidate、记忆 systemPrompt 注入、maintenance handoff 注入、approval.restage（skill 写/历史计划）、offload/condense（平台 llm）、`merge.author` Agency 子代理任务/决策与 AuxModel、review aux 冻结父请求前缀（父 header config/tools、父消息、toolHistory、采样参数原样复用，父 assistant reasoning+replayState 回放，只在末尾追加 review user 指令；不追加顶层 tools/developer tool-addition/toolHistory；模型看到完整父工具目录，不新增 review 工具，执行时只允许 memory/skill_manage/skill_search，越权调用按 not-allowed 拒绝；完成协议为最终 assistant 文本 JSON 报告，解析失败一次更正，再失败 partial `invalid-report`；错误通知简短且通知回合不触发复核）；深度复核/整理提名/合并作者经真实子代理调用内部 `evolution_job_submit` 交付结果。无平台 subagent/llm 或会话时返回明确 typed 错误/说明，不会伪造。
- 桌面端未做真机验收（用户 2026-11-18 Web-only 口径 waived，DCR-G6-1）；Web 端已通过 fresh registry 真机验收（all 12 行 / host 8 行、10/10 视图、7 卡 44 字段、8 语、审批真写、迁移 dry-run/commit/rollback/re-commit）。
- 详细边界与证据见仓库 `docs/features.md`、`docs/developer/verification.md`（§14）、`docs/developer/release-runbook.md`。

## 仓库与问题

- 源码/文档：<https://github.com/lmzhen/dsh-evolution>
- 问题反馈：<https://github.com/lmzhen/dsh-evolution/issues>

## License

MIT

## 安装提示

- 若 `dsh plugin add` 输出 `[WARN] Issues with peer dependencies found` / `missing peer @deepseek-ai/cordis`：这是 DSH profile（`autoInstallPeers: false`）与平台包 `@deepseek-ai/dsh-atomic-write`/`@deepseek-ai/dsh-error` 的 `@deepseek-ai/cordis ~4.2.0` peer 的既有平台现象（1.0.0 与旧 0.69.1 安装日志同样出现），不影响启动/运行/迁移；运行 `pnpm peers check` 可见详情。
