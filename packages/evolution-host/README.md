# @lmzhen/dsh-evolution-host

DeepSeek Harness 的 Evolution 1.0 **宿主自动化形态**：只装运行时与 7 个能力行（**8 装载行**，0 bare root），不加载客户端工作台，不提供设置面板/Web 面板。适合 headless / 仅需要模型工具与命令的 profile。

> 当前发布版本：0.70.1（2026-12-16；经 GitHub Actions trusted publishing / OIDC 发布；0.70.0 首发 + 0.70.1 修复补丁）。与 `@lmzhen/dsh-evolution-all` 互斥：先卸 `all` 再装 `host`。

## 安装

```bash
dsh plugin --profile web add @lmzhen/dsh-evolution-host
```

- 装载行（8）：`runtime`、`memory`、`skills`、`review`、`evolution-approval`、`curator`、`merge`、`maintenance`（无 `skill-authoring`/`skill-search`/`skill-health`/`ui`）。
- 模型工具：`memory`、`maintenance_probe`、`merge_stage`（技能写/检索工具随 `skill-authoring`/`skill-search` 行，不在 host 形态；需要完整技能工作台请装 `-all`）。
- 命令：`/evolution status|memory|skills|review|merge|curator|maintain|...`（无工作台 UI 与设置页）。
- 依赖：`@lmzhen/dsh-evolution`（同版本）+ 平台 `@deepseek-ai/dsh-*` peer（DSH 平台线 `0.3.0-rc.2`）。
- 要求：Node `^24.22.3 || >=26.4.0`。

## 边界

- 与 `-all` 相同的服务边界：未接平台端口的能力返回 typed 错误/说明（`/evolution learn|review` NOT_IMPLEMENTED；merge 作者/决策需 live session；curator 破坏性写留首模型会话）。
- 不加载 client；页面无「能力进化」工作台（`hasEvolution=false`）。需要 UI/设置卡请用 `-all`。
- 桌面端未做真机验收（DCR-G6-1 waived）；Web 端已通过 fresh registry 验收（8 行 / 0 bare、boot 仅 token 行、settings 6 ns/34 字段）。

## 仓库与问题

- 源码/文档：<https://github.com/lmzhen/dsh-evolution>
- 问题反馈：<https://github.com/lmzhen/dsh-evolution/issues>

## License

MIT
