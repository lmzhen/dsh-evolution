# WP1 Slice 4A 设计：删除危险保留 API + 统一 requestId 幂等校验

## 读文档 / 定性

- 输入：`OPTIMIZATION-PLAN.md` WP1（01 P2-8/P3-1、08 A-13/A-15/R-16）、`TARGET-ARCHITECTURE.md` I1/I5、`01-vault-change-migrate.md` P2-8/P3-1、`08-architecture-security-debt.md` A-13/A-15。
- **P2-8/A-13（危险 retention API）**：`Vault.pruneHistory/pruneEventLog/pruneRuns` 及 `VaultDb` 对应实现当前全仓无调用者/测试依赖（已 grep `tests/`、`src/` 仅定义）；`pruneEvents` 删除当前状态投影来源（现物化表已不依赖，但会删审计/历史证据），`pruneRuns` 会删 running 行，`pruneHistory` 非事务且可能让引用 blob 成为孤儿。根治：直接删除这组未接线的危险 API，而不是在别处加保护分支。当前 schema v3 当前态表已物化，未来需要保留策略时以独立 WP/显式终态策略设计，不在本轮留死代码。
- **P3-1/A-15/R-16（requestId 伪幂等）**：`requests` 只有 `request_id,action,result,created_at`，`setRequest INSERT OR IGNORE`；`Vault.commit` 只按 `commits.request_id` 返回旧 commit（不校验 payload/actor/intent）；`appendEvents`/`stageProposal` 只比较 action；同 id 跨操作可同时写 commit/request；不同 payload 重放得到旧结果。根治：`requests` 增加 `payload_hash`，所有 requestId 写入口先读唯一 request 行，必须 `action` + `payload_hash` 都相同才返回原结果，否则 `INVALID_INPUT{reason:'request-conflict'}`；写事务中 `setRequest` 持久化 hash。未带 requestId 的写不受影响。

## 代码上下文

- `src/vault/schema.ts` `requests` 表（v3 新库加 `payload_hash TEXT`）；`store.ts` `VaultDb.getRequest/setRequest` 与 `commits.request_id`；`vault.ts:174-190` commit、`:138-159` appendEvents、`:226-268` stageProposal、`:410-447` #insertCommit；`approveProposalAtomic` 不带 requestId（无需改）。
- `tests/vault/events.test.ts` 已有同 payload 重放事件测试；无 commit/stage requestId 冲突测试。删除 prune 方法后全量测试应无失败（无调用者）。

## 详细设计

1. `schema.ts`：`requests` 增加 `payload_hash TEXT`（fresh）；`upgradeV2ToV3` 检查 `PRAGMA table_info(requests)` 无 `payload_hash` 时 `ALTER TABLE requests ADD COLUMN payload_hash TEXT`；旧 v2 request 行 hash 为 null，任何新带 requestId 请求因 hash 不匹配被拒绝（fail-closed，不伪重放）。
2. `store.ts`：`getRequest` 返回 `{action,result,payloadHash}`；`setRequest(requestId, action, result, payloadHash)` 写 `payload_hash`（INSERT，不再 OR IGNORE 掩盖冲突；若并发唯一冲突在事务内抛出）；删除 `getCommitByRequest`（无用旧路径）。
3. `vault.ts`：
   - helper `requestHash(value: unknown): string` 用 `canonicalJson`+`utf8`+`io.hash` 生成 SHA-256。
   - `appendEvents`：构造规范化事件 payload（kind/actor 默认 system/payload/at/commitId）的 hash；先 `getRequest`：action!==events.append 或 hash 不同 → `INVALID_INPUT{reason:'request-conflict'}`；相同且 result kind events → 返回原 seqs；事务内 `setRequest(...,hash)`。
   - `commit`：hash = requestHash({changeSet,actor,origin})；先 `getRequest`：若存在，action===changeSet.intent 且 payloadHash===hash 且 result.kind==='commit' → 取 `result.commitId` 对应 commit 返回 `replayed:true`；否则冲突。事务内 `#insertCommit(..., requestHash)` → `setRequest(...,hash)`。移除只按 commits.request_id 的重放旧路径。
   - `stageProposal`：hash = requestHash({changeSet,actor,origin,policy,ttlMs})；先 getRequest 同 action+hash+proposalId 返回 proposal；否则冲突。
   - `#insertCommit` 增加 requestHash 参数并在已经验的 requestId 分支写 `setRequest`；`approveProposalAtomic` 不传 requestId 时保持 undefined。
4. 删除 `store.ts` 的 `pruneHistory/pruneEvents/pruneRuns` 与 `vault.ts` 对应包装；移除 `VaultDb.getCommitByRequest`（不再使用）。保留 `backup()`（独立安全导出能力）与 `commits.request_id`（审计 idempotency 关联）。
5. 测试：
   - `tests/vault/request-idempotency.test.ts`：commit 同 requestId+同 payload 重放返回同一 commit；同 requestId 改 summary/changes/actor/origin/action → `INVALID_INPUT reason=request-conflict`，不新增 commit；appendEvents 同 payload 重放、异 payload 冲突；stageProposal 同 payload 重放、异 payload 冲突；跨操作复用同 requestId（events→commit/proposal）冲突；旧 v2 升级 request 行 hash null 后重放被拒绝。正向 case 均验证 head/行数无增加。
   - `tests/vault/retention-api-removed.test.ts` 或同一测试：assert `Vault.prototype.pruneHistory/pruneEventLog/pruneRuns` undefined、`VaultDb.prototype.prune*` undefined（确保没有死 API 回归）；运行中的 run 不会被任何 API 删除。
6. 验收：全量测试通过；无 prune 引用；`src.total` 下降（删除多于新增）；`verify-budget` 通过；更新 `PROGRESS.md` WP1 剩余 Slice 2/3/4B 清单。

## 不做

- 不实现新 retention/GC 策略（危险 API 直接删，未来如需要单独立项）。
- 不改 `legacy` 读 rev 映射（Slice 2 仍待独立实现）。
- 不把 requestId 错误改成新错误码（沿用已有 typed `INVALID_INPUT reason=request-conflict`，避免新兼容面）。
