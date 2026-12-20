# WP1 Slice 4B-3/4B-4 验收：merge prescreen 预算 + path-history 缓存

- 日期：2026-12-20；设计：[WP1-4B3-merge-scan-budget.md](../design/WP1-4B3-merge-scan-budget.md)、[WP1-4B4-path-history-cache.md](../design/WP1-4B4-path-history-cache.md)
- 状态：**4B-3 / 4B-4 实现与定向验证完成**；WP1 最终独立复核/整体关闭仍由主智能体决定。
- 不重做已完成项：`revision()` 已由 Slice 2 读单行 `meta.revision_counter`；commit 默认全量 reconcile 已由 4B-2 按 `changedPaths` 收敛；4B-1 compact reads 保持。未改 `revision.ts`、`store.ts`、`run-service.ts`、`jobs/manager.ts`、`vault.ts`、`PROGRESS.md`；无发布/tag/push。

## 01 P2-11 诊断/合并 O(n²) 预算（4B-3）

修改：
- `src/domain/merge/features.ts`：`DEFAULT_MERGE_MAX_PAIR_COMPARISONS=250_000`；`buildCorpusIndex` 预计算每技能 desc/body token counts、IDF 权重、范数、token Set、refs/name Set、小写可搜索文本与整词 mention 名称集合（与 `mentionsName` 边界规则一致，非 `[a-z0-9-]` 名称回退正则）；`buildPairFeatures(index,maxPairs)` 返回 `{pairs,evaluatedPairs,totalPairs,truncated}`，按排序后 `(i,j)` 字典序只评估至预算；浮点累加顺序不变。`PairScan` 导出。
- `src/domain/merge/prescreen.ts`：`PrescreenOptions.maxPairComparisons?`（默认/非有限回落 250k，负数/小数/0 钳到非负整数）；`PrescreenResult` 新增 `totalPairs/truncated/maxPairComparisons`，`evaluatedPairs` 为实际评估数（未截断时与原总数一致，golden 171 不变）。
- `src/domain/merge/service.ts`：`MergeDiscoveryResult` 透传 `totalPairs/truncated/maxPairComparisons`。
- `src/domain/merge/commands.ts`：`MergeCommandDiscovery` 增可选同名字段；未截断命令文本字节不变，`truncated:true` 时追加“已达评估预算（evaluated/total 对），候选不完整”。
- `src/diagnosis/merge-scan.ts` + `diagnosis/types.ts`：旧兼容 `scanMergeCandidates` 同样有界：`buildPairFeatures` 按预算返回 `PairScan`；`MergeScanOptions.maxPairComparisons?`；`MergeScanResult` 增加 `totalPairs/truncated/maxPairComparisons`，只分类已评估对、`rejected` 只统计已评估对。
- 新 `tests/merge/prescreen-budget.test.ts` 6 测试：完整扫描/默认预算/显式>=总数一致；预算 5/27 截断与输入反序确定性；0/负数/小数/NaN/-Infinity 规范化；archived 不入 totalPairs；旧诊断扫描同样截断并报告；命令文本截断/完整。

## 01 P2-9 / 08 A-12 path-history 读缓存（4B-4）

修改：
- `src/change/vault-home-reader.ts`：模块级 `WeakMap<Vault, PathHistory>`，按 `(vault, meta.head_seq)` 复用只读路径投影 `{revs, departedArchive}`；一次 `db.listCommitChanges(100000)` 同时构建 path→最新 touch `{rev,id}` 与历史 archive 离开记录（delete.path / move.from、DESC 首次=最新）。`#pathInfo` 与 `listPaths({includeDeleted:true})` 都走该缓存，不再每次 reader 重扫；新 commit 改 head 自动失效重建，另一 Vault 实例隔离；snapshot/回退/updatedTx/updatedRev/DTO/排序语义不变。未改 store/vault。
- 新 `tests/vault/path-history-cache.test.ts`：spy `db.listCommitChanges` 计数证明首读一次、includeDeleted 复用、新 reader/getPath 同 head 零重扫、新 commit 后仅重扫一次并更新 updatedTx/updatedRev、archive deleted 行字段与 delete commit、另一 vault 不串缓存。

## 验证（2026-12-20）

- 合并定向：merge golden/selection/command/authoring/mg/row/identity-decision + 新 prescreen-budget + vault/path-history-cache + commit-compact-reads + change/vault-home + change/vault-home-history：**48/48 pass，0 fail，0 skipped**。
- `verify-budget.mjs --json`：exit 0，violations=[]；after：`src.domain 17,556/30,000`、`src.change 2,427/5,000`、`src.diagnosis 1,026/2,200`、`src.total 41,016/50,000`、`src.maxFile 598/600`、`tests.lines 23,186/55,000`、`tests.maxSpec 922/1,000`（before：domain 17,433、diagnosis 1,006、total 40,825、tests 22,848）。
- 合成基准（同脚本 `D:/dsh/_lab/wp1-4b/bench-prescreen.mjs`、`bench-prescreen-after.mjs`，160 token 正文）：n=60/1770 对 before 中位 ~108ms → after ~61ms；n=120/7140 对 before ~390ms → after ~109ms（约 3.6×）；n=250/31125 对 after ~341ms 全扫描。
- 合成读基准（`bench-reader-paths.mjs`：2000 commits，20 次 `home.read(r=>r.listPaths())`）：before 中位 5.03ms/次 → after（缓存已建后）中位 0.12ms/次；首读仍需 ~5ms 构建投影。
- 证据文件：`D:/dsh/_lab/wp1-4b/budget-before.json`、`budget-after.json`、`budget-after.stdout`。

## 仍未做 / 剩余

- 未跑全量测试、真实 `tsc -b`/build（本轮仅定向测试 + budget + node 原生 TS 运行）；主智能体整合时请复跑全量/构建。
- `VaultHomeReader.listTx` 仍取全部 commit headers（`Number.MAX_SAFE_INTEGER`）且对每条 A 记录做 `getTxMeta`/父 `getCommitGlobalRev` 点查（N+1）；`getTx` 也逐条。彻底修复需 store 侧批量 JOIN（本轮按分工未改 store.ts）。
- `#pathInfo` 首次/每次新 commit 后仍需 O(C) 解码一次 changes；更大规模需 SQL/持久 path_state 投影（schema 改动，未做）。
- merge prescreen 在 n≥708（250k 对上限）会 `truncated:true` 且仅评估排序后前若干对（诚实但不完整）；250k 对最坏仍约数秒量级。未采用倒排候选生成（属更大改写）；可后续按需要降低默认预算或做候选索引。
- “健康图缓存”未发现独立报告依据；健康读共享的 path-history 热点已由 4B-4 覆盖；`GraphService` 仍每次按快照重算（无持久图缓存，未改）。
