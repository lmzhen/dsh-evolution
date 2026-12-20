# WP1 Slice 2 验收：单一全局单调 revision

- 日期：2026-12-20；设计：[WP1-slice2-global-revision.md](../design/WP1-slice2-global-revision.md)
- 实现：独立实现子智能体 `wp1-revision-implementer`；整合验证：主智能体。
- 状态：**Slice 2 实现完成；WP1 整体仍开放（4B 性能余项未完成）**

## 实现

- 新 `src/vault/revision.ts`：`revision_counter` 唯一分配器、v4→v5 单事务迁移、`assertRevisionRows` 打开时一致性校验。历史按 events.seq + commit_id / legacy.state.tx 定位；无事件合法 commit 按 commits.seq 归并；回填 commits.global_rev、state_tx.rev、usage_state.updated_rev；异常历史原子拒绝并保留 v4。
- `vault/schema.ts`：SCHEMA_VERSION=5；commits.global_rev NOT NULL + 唯一索引。
- `vault/store.ts`：新库 counter=0；v2→v3→v4→v5 升级链单事务；`revision/nextRevision/getCommitGlobalRev`；insertCommit 持久 global rev；legacy.state.tx 分配 B rev；删除 countStateTx。
- `vault/vault.ts`：#insertCommit/importHistory/#adoptCandidates/reconcile external 在同一事务分配 A rev。
- `change/vault-home.ts`：revision 仅读 counter；A receipts/subscribe/syncExternal 用 commit global rev；B state 回执/通知用 receipt.rev（dedupe 不通知）；applyLegacyState 调用同步。
- `change/vault-state.ts`：CAS+读取+artifact+events 全进单一事务；rev=nextRevision；失败回滚不耗号；state_tx/usage.updatedRev/dedupe txId 用全局值。
- `change/vault-home-reader.ts`：reader.revision=全局 counter；#txRecord.rev=global_rev、baseRevision=父 global rev；listTx 混合排序按全局 rev DESC，beforeRev 为普通 rev<；path/usage/markers/archive updatedRev 用真实 touching commit global rev；quickStats.revision 全局。
- `change/vault-run.ts`：LegacyVaultRun.finish 返回持久全局 revision，不额外耗号。
- 回归：`tests/vault/global-revision.test.ts` 8 测试（A1,B1,B2,A2=1..4 全读取一致；B-only/A-only/rollback；reopen 续号；2^31+ 与 overflow fail-closed；真实 v4 交错历史升级+reopen/CAS；无事件 commit 确定性；不一致 v4 原样回滚；run finish 回执不耗号）。`commands.test.ts` 旧 `2*seq-1` 期望迁到全局；state-projection-materialized 模拟 v2 时剥新列。

## 验证

- 子智能体定向：global-revision 8/8、state-projection 4/4、commands 14/14；受影响 run/sync/run-service 13/13；真实 overlay `tsc -b` exit0。
- 主智能体整合后全量：**609/609 pass，0 fail，0 skipped**（`round788-full.log`，新增9回归）。
- 重新 ci-overlay/build-lib/prepare-release 成功：真实三包重新生成到 `dist/`；主包 920,431 B（全局编号代码改变字节与大小）。G01/G08 **PASS**（`round788-g01-g08.json`）。
- 预算（`round788-budget.json`）：exit0 violations=[]；`src.vault 1,919/2,600`、`src.change 2,406/5,000`、`src.jobs 767/1,000`、`src.total 40,722/50,000`、`src.maxFile 598/600`、`tests.lines 22,624/55,000`。

## 独立复核与剩余

- 独立代码审查者确认本审查范围不含 WP1 vault 文件（并发编辑）；其定向复核 range 见 `independent-code-review-2026-12-20.md`。WP1 最终独立复核仍需补。
- WP1 4B 性能余项未完成，WP1 不整包关闭。历史 release-evidence 不匹配新产物，G11 仍应 FAIL；未发布。

## 最终整合复验（F1/F2/F3 修复后）

- 独立审查者修复的 jobs manager active registry/abandoned-lease recovery、peer wait/cancel 与 conditional heartbeat 已整合；全量最终 **612/612 pass**（`round788-full2.log`）。
- 最终真实 ci-overlay/build-lib/prepare-release 成功，主包 920,982 B；dist 已更新；G01/G08 PASS，budget verdict0（`round788-budget2.json`：vault1921/2600、change2406、jobs778、total40735、maxFile598、tests22709）。
- 隔离 fresh-profile 重新安装最终 tarball：all rows12/bare1、host rows8/bare0、两者 init/add/dump=0、runtime 0.71.1；证据 `D:\dsh\_lab\evolution-1.0\r33-isolated\logs\{all,host}-install-evidence.json`。这是本地 tarball 隔离安装演练，不是公共 registry 发布/下载或完整 boot/API/真机验收。
- 独立审查记录含 F1 fixed、F2 HIGH fixed、F3 Low fixed 与回归；审查范围不含 WP1 vault 文件，WP1 最终独立复核仍需后续补。

## 独立审查后续修复与最终复验

- 审查者继续修复 F1 残余：store 失联截止时本地 waiter 得到 failed JOB_UNAVAILABLE/store-unavailable 并清理 timer/active；stored terminal 成为权威，迟到结果不覆盖。
- 修复 Job finish 覆盖 reaper terminal 的另一向竞态：RunStore.update 返回 boolean 且仅更新仍 running 行；真实 Vault 用 IMMEDIATE 事务 guard；reaper 的 interrupted 映射 failed/JOB_INTERRUPTED。
- 修复 reaper 反向竞态：`VaultDb.interruptRunIfExpired` 单条条件 UPDATE；`VaultRunService.#expiredLocked` 列表+转换同一 IMMEDIATE 事务，只对实际变化行返回并发 run.finished；新增 stale-listing race 回归。
- 最终主智能体全量：**615/615 pass，0 fail**（`round788-full3.log`）；重新真实 build-lib/prepare-release exit0，主包最终 **922,551 B**；G01/G08 PASS；预算 verdict0（`round788-budget3.json`：vault1949/2600、jobs840/1000、total40825、maxFile598、tests22848）。
- 最终 tarball 经本地隔离 HTTP npm-layout registry 装入全新 DSH_HOME：all 12 rows/bare1、host 8 rows/bare0、runtime 0.71.1、init/add/dump=0；证据 `D:\dsh\_lab\evolution-1.0\r33-isolated\logs\final-{all,host}-install-evidence.json`。source 明示 `isolated-http-registry-rehearsal-not-public-publish`、boot=`not-run`，不等于 G09/真机。
- 独立审查残余：sync RunStore 不取 async home 文件锁但 SQLite IMMEDIATE/条件写已串行关键状态；#persistNow baseline 历史跨实例窗口、reachability 全扫描成本、WP1 vault 未纳入首两轮审查。无发布。

## G09 等价隔离 registry 演练（用户授权）

- 本地隔离 HTTP npm-layout registry 提供最终三包元数据/tarball；实际 `dsh plugin add @lmzhen/dsh-evolution-{all,host}@0.71.1` 到全新隔离 DSH_HOME，两者 init/add/dump=0、runtime0.71.1、all12 rows/bare1、host8 rows/bare0。
- 以隔离 DSH_HOME 独立端口真实启动 `dsh web`：3198 all、3199 host；两个 boot 日志无 warning，各自 token 登录后 8 个只读 query（overview/doctor/params/review/curator/maintenance/merge/skillHealth）全部 HTTP200 ok=true。证据 `r33-isolated/logs/final-{all,host}-boot.log`、`final-boot-api-evidence.json`。
- 据此生成 `fresh-profile.json`，显式 `rehearsal:true`、registry 标注隔离本地；`verify-published --dist dist --registry-dir <隔离fixture> --fresh-evidence <json>` **exit0**（`round789-g09.json`）。它是等价隔离演练通过，不是公共 npm 发布/下载，不是 G11 release-evidence，也不包含真实浏览器/CUA/真机验收。
- boot 进程/registry listener 已停止；未改仓库历史 evidence/release-evidence.json 或 tag/push。
