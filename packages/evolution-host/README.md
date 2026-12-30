# @lmzhen/dsh-evolution-host

DeepSeek Harness 的 Evolution 1.0 **宿主自动化形态**：只装运行时与 7 个能力行（**8 装载行**，0 bare root），不加载客户端工作台，不提供设置面板/Web 面板。适合 headless / 仅需要后台能力与命令的 profile。

> 当前版本：**0.83.0**（原生适配 DSH `0.4.0-rc.2`；npm `next` 发布通道）。DSH `0.3.0-rc.5` 线使用 0.79.0，DSH `0.3.0-rc.4` 线使用 `latest` 0.77.0，DSH `0.4.0-rc.1` 线使用 0.82.0。与 `@lmzhen/dsh-evolution-all` 互斥：先卸 `all` 再装 `host`。

## 安装

```bash
# DSH 0.4.0-rc.2（npm next 的 0.83.0）
dsh plugin --profile web add @lmzhen/dsh-evolution-host@0.83.0
# DSH 0.4.0-rc.1 用户使用 0.82.0
dsh plugin --profile web add @lmzhen/dsh-evolution-host@0.82.0
# 旧平台线：DSH 0.3.0-rc.5 用 0.79.0；DSH 0.3.0-rc.4 用 0.77.0
dsh plugin --profile web add @lmzhen/dsh-evolution-host@0.79.0
```

- 装载行（8）：`runtime`、`memory`、`skills`、`review`、`evolution-approval`、`curator`、`merge`、`maintenance`（无 `skill-authoring`/`skill-search`/`skill-health`/`ui`）。
- 模型工具：无（host 的 `memory` 行 `modelTool=false`，也不装载 `skill-authoring`/`skill-search`；`maintenance_probe`/`merge_stage` 已按 DCR-12 退役；需要模型工具与完整工作台请装 `-all`）。host 的 usage/自动复核 `sessionScoped` 探针因此不通过，后台能力由命令/工作台与后台 tick 驱动。
- 命令：`/evolution` 的 25 条当前命令（`doctor`、`params`、`review`、`curator`、`merge`、`maintain`、`skill history|undo|restore` 等，完整列表见仓库 `docs/commands.md`；无工作台 UI 与设置页）。
- 依赖：`@lmzhen/dsh-evolution`（同版本）+ 平台依赖（包清单解析 `@deepseek-ai/dsh-atomic-write` / `@deepseek-ai/dsh-error` 精确 `0.4.0-rc.2`；`@deepseek-ai/schemastery` 走 npm 依赖）。
- 要求：Node `^24.22.3 || >=26.13.1`。

## 边界

- 与 `-all` 相同的服务边界：`/evolution learn|review` 注入、curator 自动 tick/平台 llm、memory 注入、handoff 注入、restage、offload/condense、`merge.author` Agency 子代理任务/决策与 AuxModel、review aux 冻结父请求前缀（父 header config/tools、父消息、toolHistory、采样参数原样复用，只在末尾追加 review user 指令；完成协议为最终 assistant 文本 JSON 报告，一次更正，再失败 partial `invalid-report`；错误通知简短且通知回合不触发复核）已接线；无平台 subagent/llm 或会话时返回 typed 错误/说明。
- 不加载 client；页面无「能力进化」工作台（`hasEvolution=false`）。需要 UI/设置卡请用 `-all`。
- 桌面端未做真机验收（DCR-G6-1 waived）；Web 端已通过 fresh registry 验收（8 行 / 0 bare、boot 仅 token 行、settings 6 ns/34 字段）。

## 仓库与问题

- 源码/文档：<https://github.com/lmzhen/dsh-evolution>
- 问题反馈：<https://github.com/lmzhen/dsh-evolution/issues>

## License

MIT
