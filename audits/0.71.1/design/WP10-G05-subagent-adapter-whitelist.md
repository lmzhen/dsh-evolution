# WP10 设计：G05 显式认可唯一 subagent 结构适配器

## 新信息

WP5 F13 把 `jobs/subagent-jobs.ts` 的动态调用从 `(subagents.startActivation as fn)(...)` 改为直接 `live.subagents.startActivation(...)` 后，G05 报 `SUBAGENT_OUTSIDE_PLATFORM`。此前通过只是 cast 语法躲过正则，实际调用位置未变。

## 分层事实

- G02 规定 jobs 不得导入 platform；因此 jobs 无法调用 platform 包装函数。
- 架构中已存在唯一结构适配器 `jobs/subagent-jobs.ts`，负责把 ctx.get('agents'/'subagents') 的公开平台 API 映射到 JobSubagentPort；其余 jobs/domain 文件不应直接调用。
- 该文件是 F13 动态解析测试覆盖对象；恢复 cast 只是规避正则，会保留门禁盲点。

## 决策

G05 `SUBAGENT_OUTSIDE_PLATFORM` 规则保留全局禁止，仅对确切相对路径 `jobs/subagent-jobs.ts` 白名单；规则文案明确是 public subagent API 的单一结构适配器。platform 仍只在 platform/ 中直接使用；其它任何非 platform 文件仍违规。不增加预算、不改产品行为。

## 验收

G05 PASS；记录此前正则被 cast 规避的事实，不伪称新架构放宽。
