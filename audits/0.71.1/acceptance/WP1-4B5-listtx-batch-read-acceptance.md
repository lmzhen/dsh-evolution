# WP1 Slice 4B-5 验收：listTx A 类行批量 JOIN，消除每行 N+1 查询

- 日期：2026-12-20；设计：[WP1-4B5-listtx-batch-read.md](../design/WP1-4B5-listtx-batch-read.md)
- 说明：用户随后明确“代码修改不能交给子智能体，子智能体只出方案/主会话修改”。本片代码在指令到达 STOP 前已由子智能体落盘；主会话已亲自读设计/源码核对，并由主会话重新执行定向、全量、真实构建、门禁和预算后决定保留。后续不再授权子智能体编辑源码。

## 实现核对

- `vault/store.ts` `CommitHeader` 增 `baseRevision`、`legacyMeta`；`listCommitHeaders` 一条 SQL LEFT JOIN 父 commit `global_rev` 与 `tx_meta`，保持 seq DESC / LIMIT；父 global rev 缺失/非法显式 VAULT_CORRUPT，不静默归零。
- `change/vault-home-reader.ts` `#txRecord` 对 header 使用批量 JOIN 的 legacyMeta/parentRev；CommitRecord 点读路径保持。listTx DTO/排序/过滤/beforeRev/混合 A/B 语义不变。
- 新 `tests/vault/listtx-batch-read.test.ts` 4项：JOIN 字段 parity；混合 A/B DTO 与逐行 getTx deepEqual、各过滤组合；SQL prepare 计数 2 vs 30 A 行均为常数且 getTxMeta/getCommitGlobalRev 点查为0；缺失父 rev fail-closed。

## 主会话验证

- 新定向：**4/4 pass**（`round792-listtx-targeted.log`）。
- 全量：**630/630 pass，0 fail，0 skipped**（`round792-full.log`）。
- 真实 ci-overlay/build-lib --force/prepare-release exit0；最终主包 **925,129 B**、dist 已更新；G01/G08 PASS（`round792-g01-g08.json`）。
- 预算（`round792-budget.json`）：verdict0 violations=[]；`src.vault 1,991/2,600`、`src.change 2,427/5,000`、`src.total 41,031/50,000`、`src.maxFile 598/600`、`tests.lines 23,339/55,000`。

## 剩余

- listTx 仍把匹配 headers/state rows 载入 JS 后截 limit（常数 SQL，但 O(C) 解码）；proposal map/state_tx 每 reader 全表；getTx 单行点读；首读 path-history 每新 head O(C)；100k history cap；merge 预算截断前缀边界。G09 需对新 925,129 B 产物重跑 rehearsal，不能引用旧字节证据。未发布。

## 主会话后续下推（2026-12-20）

- 主会话亲自在 `listTx` A 分支先用 header 的 `intent/rev` 做 kind/beforeRev 过滤，再映射为 DTO，避免不匹配行也要构建 proposal/legacy 元数据；class/kind/runId/beforeRev/混合排序/limit 语义保持。
- 定向 listtx-batch-read + global-revision **16/16 pass**；预算 verdict0（`round796-targeted.log`、`round796-budget.json`）。
- 主会话随后完成全量 **630/630 pass**、真实 ci-overlay/build-lib/prepare exit0 更新 dist 主包 **925,148 B**、G01/G08 PASS（`round797-*.log`）。此前 925,131B 的 G09 隔离 rehearsal 不绑定当前源码新字节，需后续重跑；未发布。
