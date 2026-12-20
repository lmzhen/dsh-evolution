# WP5 F13 验收：平台 subagent 端口惰性动态解析

- 日期：2026-12-20；设计：[WP5-F13-lazy-subagent-job-port.md](../design/WP5-F13-lazy-subagent-job-port.md)
- 状态：**07 F13 完成**（models 已在 WP6 Slice 6B 惰性化；本片关闭 subagent/JobManager 残余）

## 修改

- `jobs/subagent-jobs.ts`：`createPlatformSubagentJobPort(get)` 始终返回端口，不再工厂时快照/缺失返回 undefined。`current()` 每次 lookup `agents.get` 与 `subagents.startActivation`；`available()` 实时反映；`activate` 缺失抛 `JOB_UNAVAILABLE reason:'no-subagent'`，存在时每次用当前 agents 查 parent、当前 subagents.startActivation（无旧实例缓存）。
- `rows/curator.ts`、`rows/review.ts`：始终用动态端口创建 JobManager，晚挂载后 deep review/curator nominate 自动恢复，无需重载 row。
- `rows/merge.ts`：始终创建 JobManager 与 `createMergeJobAuthorPort(jobs)`，删除 `jobs/subagent === undefined` 条件双路径。
- `jobs/merge-author-port.ts` + `domain/merge/service.ts`：author port 增 `available()` 转发 jobs.available；MergeService.status authoring.available 改为查询实时可用性，不仅看 port 存在。由此缺失服务时 status/code 仍真实为 `available:false, NEEDS_LIVE_SESSION`，热挂载后变 true。
- `tests/platform/subagent-jobs.test.ts`：缺失时 port 存在、available=false、activate typed JOB_UNAVAILABLE；新增 late-mounted services 后成功 activate，并替换 agents/subagents 两实例验证下一次调用使用新 parent/新实现。

## 验证

- 定向 subagent-jobs/platform-results/jobs/rows/review-service：**51/51 pass**（`wp5-f13-targeted.log`）；direct strict tsc subagent-jobs exit0。
- 首轮全量发现 merge row 旧 status 断言失败（仅检查 port 存在导致 false→true），修为实时 available 后 merge row+subagent 定向 **8/8 pass**（`wp5-f13-merge-row.log`）。
- 全量：**598/598 pass，0 fail，0 skipped**（`wp5-f13-full2.log`，新增1回归）。
- 预算（`wp5-f13-budget2.json`）：exit0、violations=[]；`src.domain 17,429/30,000`、`src.jobs 742/1,000`、`src.rows 1,485/1,500`、`src.platform 3,998/4,000`、`src.total 40,532/50,000`、`src.maxFile 598/600`、`tests.lines 22,176/55,000`；diff check0。

## 剩余

- F13 关闭；WP5 其它平台 Jobs 自动续租/整合等仍开放，整体目标未完成，未发布。
