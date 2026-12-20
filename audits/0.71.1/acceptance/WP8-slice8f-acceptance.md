# WP8 Slice 8F 验收：Curator state 字段级合并 CAS，避免 pause 与 pass 互覆

- 日期：2026-12-19；设计：[WP8-slice8f-curator-field-merge.md](../design/WP8-slice8f-curator-field-merge.md)
- 状态：**Slice 8F 完成**；WP8 仍进行中
- 覆盖：`04 P2-06`

## 修改

### `src/domain/curator/service.ts` pause()

- 删除循环外一次性构造的旧 `next`
- 每次 CAS 尝试内重新读取 `curator.state` 并解析最新 state（parse 失败 fallback empty）
- `next = { ...latest, paused }`：只改 `paused`，保留最新 lastRunAt/runCount/lastSummary/reportRunId/reportArtifactId 等字段
- STALE 重试下一轮重新读取最新 state 重建

### `src/domain/curator/run.ts` persistPassReport()

- import `emptyCuratorState` / `normalizeCuratorState`
- 每次 CAS 尝试内解析已读 `prev.state` 得到 latest
- 构造 `merged = { ...latest, ...(dryRun?{}:{lastRunAt:userState.lastRunAt, runCount:latest.runCount+1, lastSummary:userState.lastSummary}), reportRunId:userState.reportRunId, reportArtifactId:userState.reportArtifactId }`
  - pass 只写自己拥有的字段，始终保留最新 `paused`
  - STALE 重试重新基于最新 latest 计算 runCount+1
- `curator.state` meta value 改为 `JSON.stringify(merged)`，expect 仍是 prev.state
- report artifact/event 与 suppressed meta 逻辑不变；3 次 STALE fallback 仍只写 audit artifact/event 不覆 meta

## 测试

`tests/curator/curator-service.test.ts` 追加：

- gate `home.state` 拦截 `kind==='curator.state'` 且 artifacts 非空的 report persist
- `svc.run({ignoreGates:true})` 卡在 report persist 时 `svc.pause(true)` 成功
- 放行 run 完成（ok:true）
- `svc.status().paused === true`（CAS retry 不覆盖 pause）
- `svc.status().reportRunId === ran.runId`（pause/重试不覆盖最新 report 指针）

## 验证（2026-12-19）

- `curator-service.test.ts`：**12/12 pass**
- 全量默认测试：**574/574 pass，0 fail，0 skipped**（lab `wp8-slice8f-full.log`）
- `verify-budget`：`verdict 0`，violations=[]；`src.total 40,827/50,000`、`src.domain 17,496/30,000`、`src.maxFile 599/600`、`tests.lines 21,613/55,000`
- 未发布、未打 tag

## WP8 剩余

- P2-08 heartbeat/fencing、P2-09 TTL 一致性、P2-10 merge runId、P2-11 队列截断、P2-12 reachability 等
- 其他 WP 未完成项见 PROGRESS。
