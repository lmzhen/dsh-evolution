# WP1 Slice 4B-4 设计：路径/健康读的 path-history 投影按 vault head 复用（P2-9/A-12 读缓存收口）

## 读文档 / 定性

- 输入：WP1 设计 §4.5（历史/路径读性能、读投影缓存）、`01-vault-change-migrate.md` P2-9（`#pathInfo` 每次读重建大 Map，建议“可把只读投影放在 `Vault.read`/reader 生命周期缓存或 SQL 视图”）、`08-architecture-security-debt.md` A-12；`design/WP1-slice4b-read-paths.md` 剩余项“`#revision`/健康图缓存”。
- 已核对（避免重复已完成工作）：
  - `#revision` 已由 Slice 2 修完：`VaultDb.revision()` 只读 `meta.revision_counter` 单行，不再扫事件；本片不改 revision/store。
  - commit 默认全量 reconcile 已由 4B-2 按 `changedPaths` 收敛；不再改 reconcile。
  - 4B-1 已让 `#pathInfo/listPaths/listTx` 不调用 `listCommits` 不解码 manifest、proposal 匹配一次性 map。**但** `#pathInfo` 仍要对 `db.listCommitChanges(100000)` 的全部 `changes` JSON 解码并建整张 `path → {rev,id}` Map；`listPaths({includeDeleted:true})` 又独立做一遍同样的全量 `changes` 扫描。
  - `VaultHomeReader` 在 `VaultMemoryHome.read()`/校验中**每次读取都新建**（`vault-home.ts:221/259`），所以 4B-1 的 `#revs` 字段只在一个 reader 内有效：健康/合并/技能/历史每次 API 读都重新付出 O(commits) 的全历史 changes 解码。2000 commits 的合成基准单次 `home.read(r => r.listPaths())` 中位 **5.03ms**，线性外推长期库/健康轮询明显。
  - “健康图缓存”在 01/08 报告与代码中没有独立命名缺陷；健康读的主要共享热点正是 `listPaths`→`#pathInfo` 的这条全量路径投影。

## 根因与边界

- `commits` 表在打开期间只追加、不改写/不删除（WP1 4A 已删除危险 prune API；`importHistory` 仅允许空库；schema 迁移在 open 时完成）。同一 `Vault` 实例内 `meta.head_seq` 是不透明递增的追加游标；`head_seq` 相同时 `commits` 行集合与内容完全一致，因此由它派生的只读投影可按 `(vault, headSeq)` 安全复用。
- 新 commit（含 external/reconcile）→ `head_seq` 变化 → 缓存失效并从 `commits` 重新推导；`Vault` 关闭或重建实例→新实例重建缓存（旧实例由 WeakMap 回收，不泄漏）。
- 缓存值纯只读、不返回给调用方持有（`listPaths` 生成新行），不改变任何 DTO/排序/updatedTx/updatedRev、不改变 snapshot 语义。原 `#pathInfo` 本就遍历当前 DB 截至其读取时可见的全部 commits（`ORDER BY seq DESC LIMIT 100000`），缓存只避免重复同一推导。
- 不新增 schema、不写 DB、不改 `store.ts`/`vault.ts`（另有人在改 run helpers/revision）。只改 `src/change/vault-home-reader.ts`。

## 设计

1. 模块级 `WeakMap<Vault, PathHistory>`（仅在本模块可见）：
   ```ts
   interface PathHistory {
     head: number
     revs: Map<string, { rev: number; id: string | null }>          // 原 #pathInfo 结果
     departedArchive: Array<{ path: string; txId: string; rev: number }> // includeDeleted 所需的历史 archive 离开记录
   }
   ```
   `#pathHistory()`：读一次 `vault.headSeq()`；命中同 head 返回已有不可变投影；否则用一次 `db.listCommitChanges(100000)` 扫描，按原 DESC 顺序填充 `revs`（每个路径保留首次=最新 touch）并在同一循环中按首次出现收集 `departedArchive`（原 includeDeleted 的 `delete.path` / `move.from` 且 `startsWith('archive/')`、按 path 去重、保留首次=最新 commit id/rev 的规则），保存到 WeakMap。每个 reader 实例再记一个 `#history` 引用，一次读内多次 `#pathInfo` 不再查 head。
2. `#pathInfo(path)`：改用 `this.#pathHistory().revs`；未命中路径仍回落 `{ rev: this.#snapshotRevision(), id: null }`（保持原语义）。
3. `listPaths({includeDeleted:true})`：不再直接调用 `db.listCommitChanges`；遍历 `this.#pathHistory().departedArchive`，跳过 `current` 中仍存在的路径，按原字段 `kind:'archive', skillId: path.split('/')[1] ?? null, contentHash:null, ... deleted:true, updatedTx, updatedRev` 生成行（之后仍走原 prefix/kind/skillId 过滤与按 path 排序）。
4. 删除 reader 的旧 `#revs` 字段/懒扫描代码，统一走 `#pathHistory`；不保留双路径。

## 测试设计

新增 `tests/vault/path-history-cache.test.ts`（用 `freshVault`/`human`，spy 包装 `vault.db.listCommitChanges` 计数）：
1. 首个 `home.read(r => r.listPaths({includeDeleted:true}))` 只调用一次 compact changes 扫描；includeDeleted 复用同一投影。
2. 同一 vault 的第二个 `home.read`（新 VaultHomeReader 实例）`listPaths()/getPath()` 不增加扫描次数；返回的 path 行与首次的 `updatedTx/updatedRev` 一致。
3. archive 文件 put→delete 后，includeDeleted 返回 `deleted:true` 的历史 archive 行且 `updatedTx/updatedRev` 等于 delete commit；不含 includeDeleted 的 listPaths 不包含它；再次 includeDeleted 读取仍一次扫描。
4. 新 commit 后（head 前进）下一次读取重新扫描一次，技能行 `updatedTx/updatedRev` 指向新 commit，历史 archive departed 行保持正确；随后同 head 读再次命中缓存。
5. 另一个 `freshVault` 实例互不共享：自己的 reader 首次读取只扫描自己的 commits/只返回自己的路径。

## 验收

- 定向 vault/reader 相关测试通过；全量默认测试通过；`verify-budget.mjs --json` exit0 violations=[]；合成基准（2000 commits，20 次 `home.read(r => r.listPaths())`）记录 before/after 中位耗时；不改 PROGRESS，不发布/tag/push。
