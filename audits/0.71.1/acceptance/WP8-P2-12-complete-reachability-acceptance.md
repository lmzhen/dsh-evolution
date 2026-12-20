# WP8 P2-12 验收：Maintenance reachability 完整扫描

- 日期：2026-12-20；设计：[WP8-P2-12-complete-reachability.md](../design/WP8-P2-12-complete-reachability.md)
- 状态：**04 P2-12 完成**（S1 的截断降级被真实完整扫描取代）

## 根因与修改

- `change/vault-home-reader.ts`：`listArtifacts` 的 500 硬上限、`listTx` 的 100000 硬上限及 commit headers 读取、`listEvents` 的 5000 硬上限，改为允许显式请求到 `Number.MAX_SAFE_INTEGER`；默认（100/100/200）保持不变，普通 UI 仍用小 limit。
- `change/vault-run.ts`：`listLegacyRuns` 从数据库完整取 rows 后，显式大 limit 不再被夹到 500；默认仍为 100。
- `domain/ops/reachability.ts`：
  - `referencedArtifacts` 从 runs/proposals/events 全量读取引用，删除 500/500/1000 sentinel 及 `truncated/reasons`；
  - `historyReading` 全量读 txs/artifacts，删除 `txs>2000 || artifacts>=500` 即 unmeasured 分支；
  - `reportsReading` 对四类报告 artifacts 全量读取，删除数量达 500 即 unmeasured 分支；
  - 真实读异常仍返回显式 unmeasured；历史 stored-but-unreferenced 内容仍无法经 HomeReader 枚举，继续显式 `orphanContent:'unknown'`，不伪造 GC 数据。
- `tests/shared/s1-remainder.test.ts`：旧“500 run→必须 unmeasured”用例改为“600 artifacts + 500 引用 → reachable500/unreachable100/total600/allMeasured=true”。

## 验证

- 定向 `s1-remainder + ops/maintenance + change/vault-home`：**18/18 pass**（`wp8-p212-targeted2.log`）。
- 直接 strict tsc：reachability + vault-run + vault-home-reader **exit0**（`wp8-p212-tsc.log`）。
- 全量：**597/597 pass，0 fail，0 skipped**（`wp8-p212-full.log`）。
- 预算（`wp8-p212-budget.json`）：exit0、violations=[]；`src.domain 17,429/30,000`、`src.change 2,404/5,000`、`src.total 40,532/50,000`、`src.maxFile 598/600`、`tests.lines 22,131/55,000`；diff `--check` 退出0。

## 影响与剩余

- P2-12 关闭；WP8 的已登记 P1/P2 缺陷全部闭环。未做超大数据库性能基准（完整扫描为维护审计的显式全量读）；WAL/真实真机大库验收仍归 WP10 最终阶段。目标未完成，不发布。
