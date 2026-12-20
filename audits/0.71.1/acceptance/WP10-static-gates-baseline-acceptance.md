# WP10 验收：本地静态/契约门禁基线 G01–G06

- 日期：2026-12-20；设计：[WP10-static-gates-baseline.md](../design/WP10-static-gates-baseline.md)
- 状态：**G01–G06 全部 PASS；WP10 整体仍进行中（真机/release 门未完成）**

## 修改

- `src/platform/review-aux.ts`（由 jobs 移入）+ `domain/review/aux-delivery.ts`/`aux-queue.ts` + `rows/review.ts`：`createPorts` 依赖注入；domain/job 不再跨层导入。文件等价压紧使 platform 预算回归。
- `scripts/verify-platform-contract.mjs`：移除过期 agents.get 私有假阳性；withFileLock seam 改验 `platform/node-io.ts`。
- `src/shared/contract.ts`：PARAM_CATALOG 恢复/补记 C2 参数 maxItems、evolution-feedback.path、sessionScoped（退役）；总计 99，tier 14/39/44/2。
- `scripts/verify-parity.mjs`：sessionScoped 加入显式 PARAM_RETIRED；keyedSkillLocks replacement 改指 platform/node-io.ts:withFileLock。
- 测试路径更新（review-aux/platform-results）与真实数量 96→99（routes/commands）。

## 门禁结果

命令：`node packages/scripts/run-gates.mjs --root . --typescript node_modules/typescript --only G01,G02,G03,G04,G05,G06 --skip-tests --skip-doc-links --json --json-out D:\dsh\_lab\evolution-1.0\wp10-gates-3.json`

- G01 verify-budget **PASS**
- G02 verify-structure **PASS**（R01 两处跨层违规清零）
- G03 verify-generated **PASS**
- G04 verify-expiry **PASS**
- G05 verify-platform-contract **PASS**
- G06 verify-parity **PASS**
- `gates_exit=0`（`wp10-gates-3.json`）

## 行为与预算

- 受影响定向 `review-aux/platform-results/aux-queue-concurrency/review-service`：**26/26 pass**（`wp10-review-aux-test.log`）。
- 全量：**597/597 pass，0 fail，0 skipped**（`wp10-gates-full3.log`）；前两次全量仅暴露旧 96 行断言，均已更新到真实 99。
- 预算 `verdict 0`、`violations=[]`（`wp10-gates-budget.json`）：`src.shared 2,685/2,712`、`src.platform 3,997/4,000`、`src.client 6,703/7,500`、`src.total 40,557/50,000`、`src.maxFile 598/600`、`tests.lines 22,128/55,000`、`scripts.lines 7,979/8,000`；diff check 退出 0。

## 剩余

- WP10 的 G07–G12、release/rehearsal/registry fresh-profile/真实浏览器/独立复核未完成；目标未完成，不发布。
