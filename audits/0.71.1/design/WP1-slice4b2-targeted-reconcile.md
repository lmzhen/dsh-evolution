# WP1 Slice 4B-2 设计：commit 只 reconcile 受影响路径（消除每次全库读取/hash）

## 读文档 / 定性

- 输入：OPTIMIZATION-PLAN WP1（01 P2-10、08 A-11/性能热点）、`01-vault-change-migrate.md` P2-10（每次 commit 默认全量 reconcile + #reconcileLocked 重复 hash/putObject）、TARGET I4/I5。
- 根因：`Vault.commit`、`stageProposal`、`approveProposalAtomic` 都调用无 scope 的 `#reconcileLocked()`，每次全量扫描/读取/哈希整棵 skills/memory 树；即使本次变更只涉及一个路径。`readReconcileDisk` 只在 `mode==='fast' && scope` 时过滤，全量 reconcile 未被利用。
- 目标：保留 `reconcileOnCommit` 的语义（提交前发现受影响路径的外部修改，避免覆盖），但只扫描/读取本次变更涉及的逻辑路径；显式 `reconcile()`/`syncExternal()` 仍可全量/指定 scope。无新 API/配置。

## 代码上下文

- `vault.ts` commit：`if (this.#reconcileOnCommit) await this.#reconcileLocked()`（约 L197）；`stageProposal` L256；`approveProposalAtomic` 在 proposal 校验前 `await this.#reconcileLocked()`（约 L290）。
- `#reconcileLocked(scope?, mode='hash')` 已支持 scope 过滤 headMap/新增路径循环；但 `readReconcileDisk(headMap, mode === 'fast' && scope !== undefined ? scope : undefined)` 只在 fast+scope 传给 disk。
- `readReconcileDisk` 用 fastScope 过滤 tree（不 readFile 范围外路径）；scope 不包含的路径不受影响。变更路径由 ChangeSet.changes 可得：put/delete → path；move → from + to。
- `vault.ts` 已 598/600 nonempty，新增逻辑放独立 `src/vault/reconcile-scope.ts`，vault.ts 只 import 1 行 + 替换调用，不超预算。

## 详细设计

1. 新 `src/vault/reconcile-scope.ts`：`changedPaths(changes: readonly Change[]): ReadonlySet<string>` 收集 put/delete.path、move.from/to（去重）。纯函数。
2. `vault.ts`：
   - import `changedPaths`。
   - commit：`await this.#reconcileLocked(changedPaths(changeSet.changes))`；stageProposal 同样。
   - approveProposalAtomic：在 `#reconcileLocked` 用 `changedPaths(proposal.changes)`；注意 proposal 当前可能 stale/过期，reconcile 仅受影响路径仍能检测同路径外部改动；无路径变更（如 setAttrs-only）则 scope 为空：直接跳过磁盘扫描但仍执行 materialize/head 检查（`#reconcileLocked(scope)` 中 `if materialized<head materialize`，empty scope 仍不会读任何文件；disk 扫描 empty scope 无变化）。保持正确。
   - `#reconcileLocked` 调用 `this.#disk.readReconcileDisk(headMap, scope)`（scope 有值即传给 disk，不再要求 mode==='fast'；hash 模式仍用于其它调用，读到的文件都按内容 hash）。
3. 测试 `tests/vault/targeted-reconcile-scope.test.ts`：两个技能 a/b 已提交；包装 `io.readFile` 记录路径；提交仅更新 a 的内容后用 `vault.io`/`freshVault` 返回的 io 断言未读取 `skills/b/SKILL.md`（b 的磁盘文件不参与受影响路径 reconcile），提交成功；另测试 `changedPaths` put/delete/move 返回 {from,to} 等纯函数（新导出可单测）。
4. 验收：全量测试通过；`verify-budget`（vault.ts ≤600）；性能改善通过 readFile 调用范围验证；不改对外 API。

## 剩余 WP1

Slice 2 全局 revision、Slice 3B outbox、Slice 4B 其余（诊断 O(n²) 预算、证据/列表等）。
