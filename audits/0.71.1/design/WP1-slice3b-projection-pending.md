# WP1 Slice 3B 设计：DB 提交权威 + 投影失败 pending/可重试

## 读文档 / 定性

- 输入：OPTIMIZATION-PLAN WP1（01 P2-4）、TARGET I5、`01-vault-change-migrate.md` P2-4：`Vault.commit` 先提交 DB 再 await `#materializeLocked`；物化失败抛错但 DB 已永久 accepted/head 推进，重试得到 STALE，调用方误以为提交失败。
- 根因：提交点与投影错误混在同一返回值语义；没有把投影失败变成可观察状态。现有 `materialized_seq` 已充当投影待办游标：失败时不推进，下次 `#reconcileLocked`/显式 reconcile/open 会先补物化；只缺“accepted 后不抛错 + 记录失败状态 + 恢复清理”。
- 目标（最小根治，不新增表/不双写）：DB commit 是唯一 accepted；commit/approve 返回 `CommitResult{projection?:'done'|'pending', projectionError?}`，不再把已提交变成失败；失败写 `meta.projection_error` 可诊断；成功物化清除；下一次 commit/reconcile 自动按既有 materialized_seq 补投影；离线 `importHistory` 仍要求物化成功（保持迁移失败语义）。

## 代码上下文

- `vault.ts commit` L192-194、`approveProposalAtomic` L339-341：`#insertCommit` 后 `await #materializeLocked()` 再 return。
- `store.ts CommitResult` 类型；`materialized_seq` meta 只在 `#materializeLocked` 成功末尾推进；`#reconcileLocked` 开头 `if materializedSeq<headSeq await #materializeLocked()`。
- `#materializeLocked` 调用 `VaultDisk.writeEntry`→`io.writeFileAtomic`、markers 等，可注入失败。
- `vault.ts` 已 599/600 nonempty：新增 projection 处理放独立 `src/vault/projecting.ts`，vault.ts 调用该 helper 不增加净行。

## 详细设计

1. `store.ts CommitResult` 增加可选 `projection?: 'done'|'pending'`、`projectionError?: string`。
2. 新 `src/vault/projecting.ts`：
   `projectAfterCommit(db, materialize, base): Promise<CommitResult>`：try `externalCommit=await materialize()`；成功时若之前有 `projection_error` 删除/清空 meta，返回 `{...base, externalCommit, projection:'done'}`；catch error：`message = error instanceof Error? error.message:String(error)`，`db.setMeta('projection_error', message)`，返回 `{...base, externalCommit:null, projection:'pending', projectionError:message}`（不抛出、不再提交）。
3. `vault.ts`：commit 与 approveProposalAtomic 的 `await #materializeLocked(); return {...}` 改为 `return projectAfterCommit(this.db, () => this.#materializeLocked(), { commit, headSeq: this.headSeq(), materializedSeq: this.materializedSeq(), replayed: false })`（保持 commit 是 accepted；base fields 读取时 head 已推进）。`importHistory` 不变（迁移需要物化成功）。
4. 恢复：当已有 `projection_error` 且下一次 materialize 成功，清除 meta；`Vault.reconcile()`/open autoReconcile 已会自动先追平 `materialized_seq`。`materializedSeq()` 仍显示落后；调用方可用 `projection`/`db.getMeta('projection_error')` 观察，后续 doctor/UI 在 WP8/9 接。
5. 测试 `tests/vault/projection-pending.test.ts`：
   - 包装 `io.writeFileAtomic` 对 demo SKILL.md 抛一次错；commit 应 resolve（非 reject），`commit.commit.id` 已持久存在，`projection === 'pending'`、`projectionError` 含失败、`projection_error` meta 存在、`materializedSeq<headSeq`；`getCommit(headSeq).id` 存在。
   - 清除注入后调用 `vault.reconcile()`：自动补物化成功，磁盘文件为新内容，`projection_error` 清除，`materializedSeq===headSeq`；随后同 base/next commit 不再 STALE，可继续提交。
   - 正常 commit 返回 `projection:'done'` 且无 error，既有测试兼容。
6. 验收：全量测试通过；budget/vault.ts ≤600；不改变 importHistory 语义；未发布。

## 剩余 WP1

Slice 2 全局 revision、Slice 4B 其余（诊断 O(n²) 预算等）。
