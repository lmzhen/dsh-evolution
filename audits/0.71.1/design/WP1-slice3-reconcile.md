# WP1 Slice 3A 设计：reconcile held 保护与真实 SyncReport issues/repaired

## 读文档 / 定性

- 输入：OPTIMIZATION-PLAN WP1（01 P1-4/P2-6、03 P-02、05 F09、08 A-04）；`01` P1-4/P2-6；`03` P-02；`05` F09；`08` A-04；TARGET I5/I6；`docs/security-and-operations.md` held/reconcile 承诺。
- 根因：`VaultDisk.readReconcileDisk` 把超限/非法 support 的已跟踪文件先 `holdDiskPath`（移走磁盘文件），但不把 head 权威内容放回 `disk` map；随后 `#reconcileLocked` 对 headMap 中实际缺失的路径生成 `delete`，造成已跟踪技能从 manifest 消失。`Vault.reconcile()` 只返回 void 且不携带 held/issues；`VaultMemoryHome.syncExternal` 硬编码 `repaired: [], issues: []`，provider/refresh 永远看不到冲突。
- 目标：held 不能导致 delete；已跟踪路径被隔离后必须恢复 DB 权威文件并列入 `repaired`+`issues`；每次 reconcile 返回结构化 `{repaired, issues}`；`syncExternal` 原样传出真实 issues/repaired，busy/skipped 语义保留。

## 代码上下文

- `src/vault/disk.ts:122-187 readReconcileDisk`：目录/非 file/超限/非法 support 分支调用 `holdDiskPath` 后 `continue`，没有写回/记录 issue。
- `src/vault/vault.ts:573-637 #reconcileLocked`：protected 分支已写回 DB 内容并记 protectedChanged，但 no report；非 protected 的 headMap 遍历以 `disk.get(path)` 判断缺失；返回 void。
- `src/vault/vault.ts:391-395 reconcile()`、`:174-190 commit`、`:240 stageProposal`、`:285 approveProposalAtomic`、`:361 backup` 调用 reconcile；`openVault` autoReconcile。只改 reconcile 返回类型为兼容 Promise<ReconcileReport>，调用方忽略返回值不变。
- `src/change/vault-home.ts:156-194 syncExternal`：调用 `await this.#vault.reconcile(...)`，自己按 head diff 生成 imported/deleted/notify；返回 `repaired: [], issues: []` 硬编码。
- `src/platform/skill-provider.ts` 依赖 syncExternal 的 issues/busy/skipped 控制 complete:false；无需改 provider，修真实报告即可驱动。

## 详细设计

1. `VaultDisk.readReconcileDisk` 返回 `{ disk, issues, repaired }`：
   - tracked 路径遇到目录/非 file、超限、非法 support：先将异常磁盘路径 hold（保留原文件到 held），再把 head 权威 blob 写回目标路径并放入 `disk` map（避免 #reconcileLocked 当作磁盘缺失 delete）；记录 issue `{path, issue:'held-replaced'|'held-oversize'|'held-invalid-support'}` 并把恢复的 tracked 路径加入 repaired。
   - untracked 的这类路径：继续 hold 到 held（不生成 delete），记录 issue `{path, issue:'untracked-held-*'}`，不加入 repaired。
   - 正常读取/大小检查后的现有行为不变（普通外部编辑仍被导入）。
2. `Vault.reconcile` 返回 `ReconcileReport = {repaired: string[], issues: Array<{path,issue}>}`（导出类型，从 vault.ts 可见）；`#reconcileLocked` 汇总来自 disk 的 issues/repaired 以及 protectedChanged：每个 protected 外部变更路径加入 issue `{path, issue:'protected-external-change'}` 与 repaired。`materialize` 内部 adopt 不在本轮改（Slice 3B outbox 处理）。
3. `VaultMemoryHome.syncExternal` 保存 report 并返回真实 `repaired: report.repaired`、`issues: report.issues`；其余 busy/skipped/imported/deleted/rev 逻辑不变，不再硬编码空数组。
4. 测试（新增 `tests/change/reconcile-sync-report.test.ts`）：
   - 已跟踪 `skills/demo/SKILL.md` 外部写成 >maxFileBytes：`syncExternal` 不删除技能（snapshot/head SKILL.md 仍在），文件内容恢复权威，`issues` 含 path/oversize，`repaired` 含 path，held 有备份；后续 commit/read 正常。
   - protected(pinned) 外部改写：`syncExternal` 返回非空 issues + repaired，权威内容保留，外部内容进 held。
   - 正常外部编辑仍导入且 `issues=[]`（既有测试继续覆盖）。
5. 验收：相关测试全绿；全量 535+ 新测试 pass；无新层；`src.total` 微增记录；未发布。

## 剩余

- 01 P2-4 commit/outbox/投影失败恢复：Slice 3B（后续轮次）。
- 01 P2-9/P2-10/P2-11、08 A-12 性能：Slice 4B。
- 01 P2-1 单一全局 revision：Slice 2。
