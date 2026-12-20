# WP1 Slice 2 设计：单一全局单调 revision

## 依据与现状

`EXECUTION-CHARTER.md`、`PROGRESS.md`、`TARGET-ARCHITECTURE.md`、`REMEDIATION-ANALYSIS.md`、`README.md`、01 P2-1/A-12/A-13、`design/WP1-store-v2.md` §4.2/§8。

现状（真实源码核对）：
- `change/vault-home.ts:141` 与 `vault-home-reader.ts:89` 的 revision = `headSeq + countStateTx()`，A/B 交错时同值碰撞且可能倒退/重用。
- A `Vault.#insertCommit` 用 commit seq 推 `2*seq-1` 风格 rev；B `vault-state.ts:205` 用 `eventSeq()+1` 并写 usage.updatedRev，而 B receipt 返回 `vault.headSeq()`；两套都非全局。
- `commits` 表无持久 global rev；`state_tx.rev` 存 B 局部值；`listTx` 混合排序用局部 rev；`updatedRev`/CAS baseRevision 依赖上述数值。

## 目标模型（schema v5）

1. meta `revision_counter` 为唯一全局分配器，值是非负整数；任何 A commit 或 B state tx 在同一 SQLite IMMEDIATE 事务内将它 +1，并把该值写入对应持久行。读 revision 仅返回 counter，不再用行数/seq 求和。
2. `commits` 增 `global_rev INTEGER`（唯一索引，旧行为迁移后非空约束由校验/回填保证）；`state_tx.rev` 改存全局值。`updated_rev` 与 receipt/event.subscribe rev 均使用该全局值。
3. A receipt/TxRecord.rev、B StateReceipt.rev、home.apply/state/subscribe、curator/review run outcome 事件看到的 rev 全部是同一序列；`listTx` 混合按 global_rev DESC 排序，不靠 class 推断。
4. CAS：`LegacyPlan.baseRevision` / proposal base 仍是内容父版本语义，但转换校验比较当前 `home.revision()` 全局值；`usage.expectRev`、`meta.expect` 无变更仍用原字段，updatedRev 写全局。内容专用 Vault ChangeSet.base 仍为 commit seq，不混用。

## 迁移 v4→v5

- 新库 SCHEMA_VERSION=5，初始化 commits.global_rev、state_tx.rev 全局列和 meta revision_counter=0。
- 旧库升级必须一次事务：
  - 以事件总序（events.seq AUTOINCREMENT，包含 A commit 的 legacy.tx.meta/提交事件与 B legacy.state.tx）为主时间线，识别每个实际持久 A commit（按 commit_id）与每个 B state tx；同事务内按序赋 1..N。
  - 对确无事件的合法 A commit，用 commits.seq 的持久插入顺序与最近事件锚点归并；不得简单 max(2*seq, eventSeq)。
  - 回填 commits.global_rev、state_tx.rev；受影响的 usage_state.updated_rev 按所属 legacy.state.tx 全局值重写。无法一致映射的库显式 VAULT_CORRUPT/MIGRATION_REQUIRED，不静默混用两套。
  - 完成后 revision_counter=N，再打开 v5；读旧 v4 文件触发正常升级，readOnly 不写。

## 删除清单

- 删除两处 `headSeq()+countStateTx()` revision 实现与 `countStateTx()` 仅计数用途（若测试/诊断需计数改名内部统计，不得再参与版本）。
- 删除 A 的 `2*seq-1`、B 的 `eventSeq()+1`/`headSeq()` 回执与 `listTx` 的 class 分支推断版本公式；保留内容 seq 仅用于 manifest/base 校验。
- 不保留旧公式 fallback/双读。

## 不变量与验收（实现轮执行）

1. 交替 A1,B1,B2,A2 后 rev 严格 1,2,3,4；receipt、listTx、getTx、updatedRev、home.revision、subscribe 完全一致，无重复/空洞（事务回滚不耗号）。
2. 重启/重开从 counter 继续，不重用；B-only/A-only 也单调；32 位以上安全整数校验。
3. v2/v3/v4 真实 golden DB 升级后历史 tx 排序稳定、CAS 可继续、schema/reopen 幂等；失败事务全回滚。
4. 更新受影响 WP1/change/platform 测试；全量、真实 tsc -b、build、预算。不得为过测弱化断言或只改返回公式。

## 状态

- 本轮完成读取/边界核对与设计；未改产品代码，Slice 2 仍未实现，待下一轮按此设计迁移与测试。

## 实现前测试影响补充（2026-12-20 再核对）

- `tests/vault/state-projection-materialized.test.ts` 当前明确断言旧公式：5000 个初始 usage 事件后 `home.revision()===5001`，一次 B state 后 `5002`，并要求非 state audit 不改 state revision。v5 后这些断言必须按全局 `revision_counter` 的 A/B 事件重算（新库 counter 从0，B 分配1…），不能保留旧求和公式兼容。
- 其余 `.rev`/`updatedRev`/`baseRevision` 断言需按“全局单调值”统一更新；物理 Vault `ChangeSet.base` 仍是 commit seq，相关测试保持内容 CAS 语义，不因本改动改成全局值。
- 迁移测试应加入 v4 golden 的 A/B 交替历史：升级后同秒提交不碰撞、顺序稳定、reopen 保持 counter；在新断言全部转绿前不宣称 Slice 2 完成。
