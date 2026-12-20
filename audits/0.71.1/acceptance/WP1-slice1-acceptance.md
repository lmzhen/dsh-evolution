# WP1 阶段验收：Slice 1 当前态物化投影（P0 止血）

- 日期：2026-12-19
- 设计：[WP1-store-v2.md](../design/WP1-store-v2.md) §4.1/§4.6 Slice 1
- 状态：**WP1 尚未完成**（Slice 2–4 未开始）；Slice 1 完成并通过证据
- 覆盖（Slice 1）：`08 A-01`、`01 P1-5`、`01 P2-1` 的 5000 饱和部分、`08 A-12` 的 current-state 重放部分；消除 `VaultHomeReader/VaultHome` 中对 `meta/usage/artifact/legacy.state.tx/legacy.tx.meta` 的 5000 条事件重放读取

## 代码修改（源码）

- `src/vault/schema.ts`：`SCHEMA_VERSION 2 → 3`；新增 `meta_state`、`usage_state`、`artifact_state`、`state_tx`、`tx_meta` 五张当前态表（`STATE_PROJECTION_SQL`）并加入 `REQUIRED_TABLES`；新增必要索引 (`artifact_state_created_at`, `state_tx_rev`)。
- `src/vault/store.ts`
  - `appendEvent` 写 `events` 后在**同一 SQLite 事务**内由 `projectStateEvent` 更新当前态表；`meta.recorded(null)` 删除 key；usage/artifact/state_tx/tx_meta upsert。
  - `VaultDb.open` 支持 v2 可写库一次性升级到 v3：建当前态表并按 `events.seq ASC` 回填；只读旧版本仍显式报 `schema-version`，不伪造可读。
  - 新增当前态读取方法（`getProjectedMeta/listProjectedMeta/listUsageState/getArtifactState/listArtifactStates/countStateTx/listStateTxRecords/getTxMeta`）；`queryEvents` 保留给审计/历史，不再用于这些当前态读取。
  - 删除对应读路径的 5000 窗口重放。
- `src/change/vault-home-reader.ts`：`revision()` 改 `snapshot.seq + countStateTx()`；`getMeta/listMeta/getUsage/getArtifact/listArtifacts/#txRecord/#stateTxRecords` 全部改当前表查询；删除 `#commitMeta`（改为 `getTxMeta(commit.id)`）与所有状态事件窗口读取。
- `src/change/vault-home.ts`：`revision()` 改 `headSeq + countStateTx()`（不再受 5000 饱和影响）；无其他改语义。
- `tests/vault/state-projection-materialized.test.ts`（4 tests）：>5000 后 meta/usage/artifact 当前值、null 删除；5001 条 state tx 的 revision 持续增长且普通审计事件不改 revision；>5000 后 meta/usage CAS 仍读真实当前值并拒绝错误 expect；模拟 schema v2 库升级回填（含 meta/usage/artifact/state_tx/tx_meta）后读取正确。

## 证据（2026-12-19）

- WP0 红探针 `state-projection-5000`：**FAIL → PASS**（`getMeta(review.last)="keep-me"` after 5000 later records）；探针运行器现 3 PASS / 0 FAIL。
- 定向测试：`state-projection-materialized.test.ts` + `vault-home-state.test.ts` + `vault-home.test.ts` + `vault-event-projection.test.ts` + `events.test.ts`：**15/15 pass**。
- 全量默认测试（env 真实平台源/包，lab `wp1-slice1-full-tests.log`）：**527/527 pass，0 fail，0 skipped**。
- `verify-budget --json`：`verdict 0`，violations=[]；`src.total 40,367/50,000`（较 WP2 后 +112，供后续 Slice 2–4 删除旧实现/清理回收）；`src.vault 1688/2600`、`src.change 2345/5000`、`tests.lines 20,605/55,000`。

## WP1 尚未完成项（留待后续 Slice，不能视为已修复）

- Slice 2：A/B 单一全局 revision（`01 P2-1` 的 A/B 编号碰撞/排序/receipt.rev 修正尚未做；当前 legacy 读仍使用原 A/B 格式映射，只去掉了 5000 饱和）。
- Slice 3：commit/outbox 分离与物化失败恢复（`01 P2-4`）、reconcile plan/held/delete/issues/SyncReport（`01 P1-4/P2-6`、`03 P-02`、`05 F09`、`08 A-04`）。
- Slice 4：读/历史性能索引与分页（`01 P2-9/P2-10/P2-11`、`08 A-12` 全面）、危险 retention 清理（`01 P2-8`、`08 A-13`）、requestId 幂等校验（`01 P3-1`、`08 A-15`）。
- WP1 完成门尚未满足；发布门继续关闭。
