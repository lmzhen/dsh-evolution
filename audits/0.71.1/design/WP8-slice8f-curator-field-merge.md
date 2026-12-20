# WP8 Slice 8F 设计：Curator state 字段级合并 CAS，避免 pause 与 pass 互覆

## 读文档 / 定性

- 输入：`04 P2-06`：curator pause 在循环外用旧 state 生成 next，STALE 重试仍写旧快照；run 开始时读 persisted 构造 userState，persistPassReport CAS 失败后只重读 expect 仍写旧 userState → 长 pass 结束覆盖并发 pause(true)，反向 pause 覆盖最新 report/lastRunAt。定向复现 after-pass-paused=false。
- 目标：每次 CAS 尝试都在最新已读 state 上只改自己拥有的字段：
  - pause 只改 paused，保留最新 lastRunAt/runCount/lastSummary/reportRunId/reportArtifactId；
  - pass report 只改 lastRunAt/runCount(+1)/lastSummary/reportRunId/reportArtifactId（dryRun 不改 lastRunAt/runCount/lastSummary），始终保留最新 paused 等其它字段；STALE 重试从重新读取的最新 state 重建 merged。
- 不改 state meta key / schema；report artifact/event 不变；persistPassReport 的 STALE fallback（3 次后仅写 artifact/event）保留为不可变审计。

## 设计

- `domain/curator/service.ts pause`：循环内每次读 prev 后解析 latest（`prev===null?emptyCuratorState():normalizeCuratorState(JSON.parse(prev))`，parse 失败按 empty）；`next={...latest,paused}`；CAS expect prev；成功返回 next。
- `domain/curator/run.ts persistPassReport`：
  - import `emptyCuratorState, normalizeCuratorState` from './report.ts'。
  - 循环内读 prev.state，解析 latest（同上）；构造 `merged: CuratorStateRecord = { ...latest, ...(dryRun ? {} : { lastRunAt: userState.lastRunAt, runCount: latest.runCount + 1, lastSummary: userState.lastSummary }), reportRunId: userState.reportRunId, reportArtifactId: userState.reportArtifactId }`；
  - meta curator.state value 用 JSON.stringify(merged)，expect prev.state；suppressed 同现有；成功返回 true；STALE 重试下一轮重新读取 latest。
  - `userState` 保留作 pass-owned 字段来源；runCount 每次尝试都基于当前 latest+1，避免旧快照覆盖。
- 测试 `tests/curator/curator-service.test.ts`（或合适文件）追加：
  - gate `f.host.home.state` 当 `kind==='curator.state'` 且 `artifacts` 含 curator.report（report persist）时进入 await release。
  - seed 一个 skill；`const svc = serviceOf` (existing helper in test? check test file fixtures; need read before tests)
  - `const running = svc.run({ignoreGates:true,dryRun:true?})`：dryRun 也 persist report；用 dryRun? pause 修改 paused；dryRun userState 不写 lastRun/debt but sets report pointers; test paused preserved and report pointer updated; use non-dry maybe archives; simpler dryRun true avoids archive side effects but persist still. 
  - wait gate entered；`const paused=await svc.pause(true)` ok；release；await running ok；`const status=svc.status(); assert status.paused===true; assert status.reportRunId===running.runId`（若 run result 有 runId）。
  - 反向：可加 pause 先读 gated? 较复杂；核心 regression pause→pass persist gate 足够；另可直接检查 pause 重试合并 report pointer 通过 gate 模拟：先 gate pause 第一次 state call before original; start pause(true) -> reads prev, enters gate; meanwhile run completes updates report pointer; release pause -> first state call executes with old expect STALE; pause retry reads latest report pointer and writes paused true preserving pointer. Similar test maybe optional; include if easy but first enough? Add second if code/test harness manageable.
- 验收：curator tests + full；budget；PROGRESS WP8 更新（P2-06 关闭）。
