# WP1 Slice 4A 验收：删除危险 retention API + requestId 真实幂等校验

- 日期：2026-12-19；设计：[WP1-slice4-retention-requestid.md](../design/WP1-slice4-retention-requestid.md)
- 状态：**Slice 4A 完成**；WP1 整体仍未完成（Slice 2 全局 revision、Slice 3 outbox/reconcile、Slice 4B 性能/分页仍待）
- 覆盖：`01 P2-8`、`01 P3-1`、`08 A-13`、`08 A-15`、`R-16`（与 A-15 同根）

## 修改（删除多于新增）

- `src/vault/schema.ts`：`requests` 表新增 `payload_hash TEXT`（schema v3 fresh）；v2 升级路径 `VaultDb.open` 自动 `ALTER TABLE requests ADD COLUMN payload_hash`，旧 request 行 hash=null，不能静默重放。
- `src/vault/store.ts`：
  - `getRequest` 返回 `payloadHash`；`setRequest` 持久化 hash 且改为普通 INSERT（不再 `OR IGNORE` 掩盖冲突）。
  - 删除无调用者的危险 API：`pruneHistory`、`pruneEvents`、`pruneRuns`。
  - 删除旧 `getCommitByRequest` 伪幂等读取路径。
- `src/vault/vault.ts`：
  - 新增唯一 `#requestHash(value)`（canonicalJson + UTF-8 + io.hash）。
  - `appendEvents`：哈希规范化事件+commitId；同 requestId 只有 action 与 payloadHash 都匹配才重放原 seqs，否则 `INVALID_INPUT reason=request-conflict`。
  - `commit`：哈希 `{changeSet,actor,origin}`；先查唯一 requests 行，action+hash 匹配且 result 指向既有 commit 才 `replayed:true`；不同 payload/actor/origin/intent 均冲突且不增 head；`#insertCommit` 持久化 hash。
  - `stageProposal`：哈希 `{changeSet,actor,origin,policy,ttlMs}`；匹配才返回原 proposal；否则冲突。
  - 删除 `pruneHistory/pruneEventLog/pruneRuns` 包装方法。
- 测试更新：`tests/vault/events.test.ts` 旧“不同 payload 同 requestId 重放成功”的错误断言改为冲突拒绝 + 同 payload 真重放；新增 `tests/vault/request-idempotency.test.ts`（3 tests：commit 重放/冲突、proposal/events 跨操作冲突与幂等、prune API 移除断言）；`state-projection-materialized.test.ts` v2 升级夹具补充缺少 `payload_hash` 的真实旧 v2 requests 表迁移验证。

## 验证（2026-12-19）

- 定向：`request-idempotency.test.ts` + `events.test.ts` + `state-projection-materialized.test.ts` => **8/8 pass**。
- 全量默认测试（lab `wp1-slice4a-full-tests.log`）：**535/535 pass，0 fail，0 skipped**。
- `verify-budget --json`：`verdict 0`，violations=[]；`src.total 40,365/50,000`（较 WP1 Slice 1 后 40,367 -2；较 S1 后 40,444 -79）；`src.vault 1,609/2,600`；`tests.lines 20,755/55,000`；`src.maxFile 599/600`（接近上限，警告：后续修改需继续拆分/删除，不能超）。
- 探针：3 PASS / 0 FAIL；未发布、未打 tag。

## 剩余未完成（WP1 尚未完成）

- **Slice 2**：A/B 单一全局 revision（01 P2-1）。
- **Slice 3**：commit/outbox 物化失败恢复（01 P2-4）；reconcile held/delete/issues/SyncReport（01 P1-4/P2-6、03 P-02、05 F09、08 A-04）。
- **Slice 4B**：历史/读路径性能分页（01 P2-9/P2-10/P2-11、08 A-12）、其它 retention/GC 另立项；`evidence` 持久化/资源级证据在 WP3。
- 其他 WP：WP3–WP11、S2 未开始（部分在队列）。
