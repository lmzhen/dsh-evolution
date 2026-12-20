# WP6 UI-15 Slice C 验收：Curator 视图 DTO 单一权威

- 日期：2026-12-20
- 设计：[WP6-UI15-C-curator-contract-authority.md](../design/WP6-UI15-C-curator-contract-authority.md)
- 状态：**UI-15 Curator slice 完成；UI-15 整体仍开放（Maintenance/Health 等仍待收敛）**

## 实现

- `src/shared/contract.ts`：`CuratorViewData` 从 `{status: JsonValue, suppressed: JsonValue}` 改为真实 `CuratorStatusData` / `CuratorSuppressedData`：
  - `CuratorStateData {schemaVersion:1,lastRunAt:number|null,runCount,lastSummary:string|null,paused,reportRunId?,reportArtifactId?}`
  - `CuratorRunData {runId,status,at,result:Record<string,unknown>|null}`
  - `CuratorPlanData {name,kind:'stale'|'archive'|'reactivate'}`
  - `CuratorLifecycleData {name,state:'stale'|'archived'}`
  - `CuratorStatusData` = state + runs + optional plan/lifecycle projection
  - `CuratorSuppressedData {names:string[],version:number|null,future:boolean}`。
- `domain/curator/report.ts`：`CuratorStateRecord` 改为 shared `CuratorStateData` 别名；`domain/curator/service.ts`：`CuratorStatus` 改为 shared `CuratorStatusData` 别名。
- `platform/routes.ts`：`curator.view` 不再 `toJsonValue` + 无类型 cast；直接拿真实 status/suppressed，按 scan 的 staleCandidates/archiveCandidates/wouldReactivate 形成强类型 plan/lifecycle；不再把整个原始 scan 塞入 UI payload。
- `client/adapters.ts`：删除 `planItemView`、`suppressedFrom`、`lifecycleFrom` 三个启发式函数及约 4KB 旧分支；`normalizeCurator` 只投影真实 `paused/lastRunAt/runCount/lastSummary/runs/plan/lifecycle/suppressed.names`，null 字段按真实语义保持 unknown/缺省，不再猜 `actions/transitions/candidates/isPaused` 或 suppressed object-map。
- `tests/client/adapters.test.ts`：fixture 补真实 `schemaVersion/result:null/future`；删除旧宽容用例，新增断言真实 plan kinds/lifecycle states/suppressed names 原样投影。

## 验证

- 定向（`wp6-ui15c-targeted.log`、`wp6-ui15c-adapters.log`）：adapters + routes + curator-service 首次 32/33，唯一失败是一个仍用旧 suppressed map 的测试（已改真实 DTO）；重跑 adapters **15/15 pass**，routes/curator-service 首轮全部通过。
- 客户端全套（`wp6-ui15c-client.log`）：**83/83 pass**。
- 全量（`wp6-ui15c-full.log`）：**597/597 pass，0 fail，0 skipped**。
- 预算（`wp6-ui15c-budget.json`）：`exit=0`、`violations=[]`；`src.shared 2,669/2,712`、`src.domain 17,552/30,000`、`src.client 6,875/7,500`、`src.total 40,846/50,000`、`src.maxFile 598/600`、`fn.over100=0`、`tests.lines 22,134/55,000`；相关 diff `git diff --check` 退出 0。
- 直接 TypeScript strict 检查 shared contract / curator report / client adapters 三模块通过：`wp6-ui15c-tsc2.log` 退出 0。把 curator service 纳入同一直接检查出现 3 个既有 `HomeRunPort.heartbeat/get` 类型错误（line 371/393），不在本次 DTO 改动；未伪报全绿。

## 剩余

- UI-15 仍需 Maintenance 与 Health 上下文单一权威/去容错收敛；Goal 保持 active，未释放/未打 tag。
