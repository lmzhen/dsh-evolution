# WP1 Slice 4B-3 设计：merge prescreen 的 O(n²) 预算与每技能特征预计算（01 P2-11 收口）

## 读文档 / 定性

- 输入：WP1 设计 §4.5（“诊断 merge candidates O(n²) 加显式预算/默认上限，超限返回 partial/truncated”）、`01-vault-change-migrate.md` P2-11、`08-architecture-security-debt.md` A-12、`design/WP1-slice4b-read-paths.md` 剩余项、`design/WP1-slice4b2-targeted-reconcile.md` 剩余项（明确“诊断 O(n²) 预算仍开放”）。
- 对照 Slice 2 / 4B-1 / 4B-2 已落地实现核对：
  - `VaultDb.revision()`/`allocateRevision()` 只读写 `meta.revision_counter` 一行，`VaultHomeReader.revision()` 与 `VaultHomeMemory.revision()` 已切到该计数器（01 P2-1/#revision 不再重做）。
  - `Vault.commit/stageProposal/approveProposalAtomic` 已把 `changedPaths(changeSet.changes)` 传给 `#reconcileLocked`，磁盘扫描只读受影响路径；每次 commit 的“全量 reconcile”在 4B-2 已消除（不再做降频 N 次提交的弱化兼容）。
  - `VaultHomeReader` 的 `#pathInfo/listPaths/listTx/#txRecord` 已改紧凑读取/一次性 proposal map（4B-1，不重做）。

## 真实仍开放的性能缺陷

1. **实时合并预筛无界 O(n²)**：`MergeService.candidates()`（`domain/merge/service.ts:237`）是 `/evolution merge scan|candidates` 与 `discovery()` 的入口，调用 `prescreenSkills(skills)` → `buildCorpusIndex` → `buildPairFeatures(index)`（`domain/merge/features.ts:220`）。后者对全部 `n(n-1)/2` 个非归档技能对无预算地构建完整特征并存入 `raw`，再统一分类；`maxCandidates` 只在全部计算之后截断。n=1000 时 499,500 对，无 `truncated` 信号，调用方/命令输出把部分列表当完整扫描。
2. **每对重复重算特征**：`rawPair()` 对每一对重新 `counts(aTokens)/counts(bTokens)` 和 `idf` 权重（`weightedCosine`），重新构建四个 `Set`（`jaccard`），并对每个技能的完整可搜索文本重复 `toLowerCase()` + `new RegExp(...)`（`mentionsName`）；这些值与配对另一方无关，却被重复计算 O(n) 次。
3. **旧诊断入口同样无界**：`diagnosis/merge-scan.ts:scanMergeCandidates`（静态无生产调用，仅保留兼容导出；与上面的 live 实现是审计点名的重复扫描）也调用无预算的 `buildPairFeatures`，O(n²) 全量 `raw` 后才 `slice(maxCandidates)`。保留它就必须同样有界，否则静态审计仍可见无预算两两构图。
4. **健康去重已是有界先例**：`computeDedupGroups`（`domain/skills/health/health-similarity.ts`）已有 `DEDUP_MAX_PAIR_COMPARISONS = 250_000`、`evaluatedPairs` 语义与 `truncated`，`assessHealth` 会因此降级 scan 并给出原因；merge prescreen 是同一类缺陷的未修副本。

## 设计

不改数据库 schema、不新增持久化缓存/配置项、不改变完整扫描下的分数/排序/过滤语义。

1. `domain/merge/features.ts`：
   - 导出 `DEFAULT_MERGE_MAX_PAIR_COMPARISONS = 250_000`（与 health dedup 同一量级上限）。
   - `buildCorpusIndex` 在 DF 确定后为每个技能预计算与配对无关的输入（`CorpusIndex.prepared`，与 `skills` 对齐）：desc/body token counts（保持首次出现插入顺序）、每 token IDF 权重、向量范数 `Σ(count·idf)²`、desc/body token Set、`supportRefs/nameTokens` Set、小写可搜索文本、名称 mention 正则（无 `g` 标志、无状态，可安全复用）。`weightedCosine/jaccard/mentionsName` 的数学定义不变；浮点累加顺序保持原顺序（a 的 counts 插入序做 dot、各自范数同序求和），确保 3/4 位舍入后的 golden 分数逐位一致。
   - `rawPair(index, i, j)` 只做配对相关的交集/点积/regex.test；`buildPairFeatures(index, maxPairs)` 改为返回 `PairScan = { pairs, evaluatedPairs, totalPairs, truncated }`：按排序后技能下标的 `(i,j)` 字典序确定性遍历，最多评估 `maxPairs` 对（`maxPairs` 缺省/`Infinity` = 全部），`totalPairs=n(n-1)/2`，`truncated = evaluatedPairs < totalPairs`。umbrella/sibling 关系只能由已评估对的 mention 推导，因此截断时也是该部分扫描的自洽投影。
2. `domain/merge/prescreen.ts`：
   - `PrescreenOptions.maxPairComparisons?: number`；默认/非有限值回落 250_000，负数/小数钳到 `>=0` 整数，0 表示不评估任何对。
   - `PrescreenResult` 增加 `totalPairs`、`truncated`、`maxPairComparisons`；`evaluatedPairs` 表示**实际评估**对数（未截断时等于原总数，既有断言 171/1/0 不变）。
   - 只对 `PairScan.pairs` 分类；候选排序/20 上限/`evaluatedPairs` 语义保持。删除原 `pairAll` 包装。
3. `domain/merge/service.ts` / `commands.ts`：
   - `MergeDiscoveryResult` 透传 `totalPairs/truncated/maxPairComparisons`；`MergeCommandDiscovery` 增加可选同名字段兼容测试 stub。
   - `/evolution merge scan|candidates` 文本：未截断时输出字节不变；`truncated:true` 时追加明确的“评估达到预算上限 evaluated/total，结果不完整”提示，不把部分结果伪装完整。共享视图 DTO（`shared/contract.ts`）不携带 discovery，无需改 client。
4. `diagnosis/merge-scan.ts` + `diagnosis/types.ts`：
   - 同一默认上限 `DEFAULT_MERGE_MAX_PAIR_COMPARISONS`；`MergeScanOptions.maxPairComparisons?`；`MergeScanResult` 增加 `totalPairs/truncated/maxPairComparisons`；`buildPairFeatures` 同样预算遍历并返回 `PairScan`；`scanMergeCandidates` 只分类已评估对，`evaluatedPairs` 为实际数、`rejected` 仅统计已评估对，`truncated` 如实上报。仅做有界化（生产不调用，不重复搬 live 预计算）。

## 测试设计

新增 `tests/merge/prescreen-budget.test.ts`：
1. 完整扫描不变：19 技能 oracle 语料 `evaluatedPairs===171 totalPairs===171 truncated===false maxPairComparisons===DEFAULT_MERGE_MAX_PAIR_COMPARISONS`；显式预算 >= 总对数与默认结果 `candidates` 深相等。
2. 预算截断：n 个技能 `totalPairs=n(n-1)/2`；小预算只评估该数量并 `truncated===true`；输入反序不改变结果（排序后扫描）；预算 0 不评估任何对且不崩。
3. 截断只需更少对数即可返回且诚实：预算 `totalPairs-1` → `evaluatedPairs===totalPairs-1/truncated true`；预算提升到 `totalPairs` → 恢复完整 `truncated false`；候选数量不超过 `maxCandidates`。
4. 旧 `scanMergeCandidates` 同样预算截断并返回 `truncated/totalPairs`，完整小语料 `truncated false`。
5. 性能/回归证据：golden 测试、selection、authoring、mg、row、command 全部既有测试通过；合成语料基准（60/120 技能）记录 before/after 毫秒数，验收文档给出实测。

## 验收

- 定向 merge 测试、全量默认测试通过；`verify-budget.mjs --json` exit 0 violations=[]；受影响文件/domain/diagnosis 行数在预算内；`tsc`/构建可行则跑。
- 不声称整体 WP1 完成：最终独立复核仍由主智能体安排；不发布/tag/push，不改 PROGRESS。
