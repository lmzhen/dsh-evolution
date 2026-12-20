# WP5 F13 设计：可选平台 subagent 服务动态解析，JobManager 不再永久缺失

## 依据与定性

`EXECUTION-CHARTER.md`、`PROGRESS.md`、`TARGET-ARCHITECTURE.md`、`REMEDIATION-ANALYSIS.md`、`README.md`、07 F13。curator/merge 的模型端口已惰性（Slice 6B），但 `createPlatformSubagentJobPort(get)` 仍在工厂调用时 lookup agents/subagents 并捕获，任一缺失返回 undefined；rows/curator、rows/review 将该值当永久 jobs，rows/merge 同样条件构建，晚挂载或热替换后 deep review/nominate/merge author 永久不可用或使用旧实例。

## 决策

1. 端口工厂始终返回 `JobSubagentPortLike`（不再 undefined），不捕获 agents/subagents 对象。
2. `available()` 每次 lookup 当前 agents.get 与 subagents.startActivation 是否均为函数。
3. `activate(request)` 每次重新 lookup 当前 two services；缺失抛 typed `JOB_UNAVAILABLE reason:'no-subagent'`；当前 agents.get 查 parent 缺失仍 `no-live-session`；用当前 subagents.startActivation。
4. rows/curator、rows/review 始终 `new JobManager({subagent,...store})`；rows/merge 始终创建 JobManager 与 merge author port。无服务时 JobManager.available()=false，startJob 的既有 typed JOB_UNAVAILABLE/no-subagent 与 merge author NEEDS_LIVE_SESSION 语义保留；晚挂载后自动恢复，无需重载整行。
5. 不缓存旧实例，不增加第二 manager/兼容路径。

## 验收

更新 subagent-jobs.test：缺失时 port 仍存在、available false、activate typed JOB_UNAVAILABLE；late provide 后 available true 并可 activate；替换 agents/subagents 后使用新实例。跑 jobs/platform/rows/curator/merge 定向 + 全量 + budget。
