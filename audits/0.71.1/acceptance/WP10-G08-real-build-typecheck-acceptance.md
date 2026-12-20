# WP10 验收：真实 tsc/build 恢复与 G08 发布产物通过

- 日期：2026-12-20；设计：[WP10-g08-typecheck-recovery.md](../design/WP10-g08-typecheck-recovery.md)
- 状态：**tsc -b 39→0；build-lib/prepare-release 成功；G08 PASS；G11 如实 FAIL（新产物≠历史已发布字节）**

## 构建恢复

从当前仓库用 ci-overlay 刷新 g4-build overlay，真实执行 build-lib。首轮 tsc -b **39 项错误**，逐类修复：

- 过时/缺口类型：HomeRunPort 补真实 heartbeat/get；kernel StatePlan 补 finishRun owner/result 契约；HomeDecision opts 去 ttlMs 补 operatorSessionVerified；MergeCommandStatus 补真实 screening；MemoryReadLike.state 用 MemoryViewData 精确 union。
- 精确类型清理：Curator merged state 不写 undefined optional；VaultRunStore/VaultHome 等共用 exact optional；JobManager cleanup 用 delete 字段；Review runId 先窄化后闭包捕获；Review STALE rebase 恢复 baseline 捕获；aux-delivery 可选 toolsCatalog 与跨 await abort 判定用 getter；merge apply runId 条件 spread；migration memoryRoot 捕获窄化。
- 去陈旧/未用代码：删除 client 错误分类中已退役 EXTRACT_EXTERNAL_UNSAFE；merge view 未用 MergeDecisionResult import；references 未用 EvolutionError；vault _mode 标记未使用；landing.mergeCountOf 改精确 MergeCounts；curator notice 接受通用记录；routes/commands 错误码边界显式收窄。
- overlay 缺 yaml/minisearch 真实声明依赖：从本机已安装 dsh node_modules 链接进 lab overlay（仅环境，不改 manifest）；无假模块/未禁用 strict。

最终 `build-lib --force` **exit0**：gen 24 locale+2 patches+registry；tsc -b 三项目 0 错误；tsdown evolution/all/host；client body 644,467 B；输出 evolution 32 js、all 1、host 1（`round778-build3.log`）。

## 真实产物与 G08

- `prepare-release --scope @lmzhen --version 0.71.1 --root <overlay>` exit0（`round778-prepare.log`）。产物标准 `dist/`：
  - `@lmzhen/dsh-evolution` 917,242 B / 272 files / sha256 `e641f52db358f6fd8aa850ece9a52c0edaa691d6aac920b5aadd17b4986e5d92`
  - `@lmzhen/dsh-evolution-all` 5,002 B / 13 files / all 12 rows / bareRoots1 / sha256 `98f5016ec3d230bc8a01e1b2440c22a475e0e41bda9445b7df42be3d650fd281`
  - `@lmzhen/dsh-evolution-host` 3,950 B / 13 files / host 8 rows / bareRoots0 / sha256 `04ab76e045f67eae1c8556ae94d8fc4e262a24e499b91167b145b66f0cdc8acc`
  - manifest.json、publish-order.json；仅 staging/打包，未 publish/tag/push。
- `verify-release-artifacts --dist <产物> --json` exit0 verdict pass（`round778-g08.json`）；复制到仓库 `dist/` 后 `run-gates --only G08` **PASS exit0**（`round778-g08-run-gate.json`）。

## 回归与门禁矩阵

- 全量：**600/600 pass，0 fail，0 skipped**（`round778-full.log`）。
- 实际 strict `tsc -b --force` **0 诊断**是此前 long-standing 类型债修复的核心证据。
- 预算（`round778-budget.json`）：verdict0 violations=[]；`src.kernel 636/4,000`、`src.shared 2,684/2,712`、`src.domain 17,433/30,000`、`src.platform 3,998/4,000`、`src.client 6,701/7,500`、`src.migrate 1,665/2,500`、`src.vault 1,767/2,600`、`src.total 40,553/50,000`、`src.maxFile 598/600`、`tests.lines 22,210/55,000`、`scripts.lines 7,981/8,000`。
- 完整矩阵（`round778-gates.json`）：G01–G08、G10 **9 PASS**；G09 CANNOT-DECIDE（未发布无 fresh profile）；G12 CANNOT-DECIDE；**G11 FAIL** `EVIDENCE_PACKAGES_BINDING`。

## G11 FAIL 真实性说明

仓库 `evidence/release-evidence.json` 是历史已发布版本的证据，绑定旧主包 sha `347b823c…`/904,276 B 及旧 measuredCommit/tag。当前源码重构建主包为新 sha `e641f52d…`/917,242 B，说明未发布的当前工作树不能冒用历史 tag 的验收。保留原证据、不改写不覆盖；G11 FAIL 是正确拒绝过期绑定。要达到最终发布仍需独立复核、真实真机与新证据，不能靠复制旧证据。

## 剩余

- G09/G11/G12 真实 post-release/独立证据、最终独立复核、WP1/WP6/WP9/WP11 等仍开放；未 release/tag/push。`dist/` 是本轮真实构建产物（未发布）。
