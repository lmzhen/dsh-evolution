# WP10 验收：C2 旧参数退休纠正（覆盖上轮 declared-only 误标）

- 日期：2026-12-20；设计：[WP10-C2-retired-dead-params-correction.md](../design/WP10-C2-retired-dead-params-correction.md)
- 状态：**完成；与 WP7 P2-8 真实删除死配置一致**

## 修改

- `src/shared/contract.ts`：`maxItems`、`evolution-feedback.path` target 从 declared-only 映射改为空，和 `sessionScoped` 一样显式退休；仍保留 99 行台账与 E1/E2 分布。
- `scripts/verify-parity.mjs`：PARAM_RETIRED 增补两者；退役 switch 检查提到 target-null 分支之前，并正确将 `evolution-activity.maxItems` 映射到旧参数行 `maxItems`；其余未声明目标严格报错，不放宽。

## 证据

- G06 `run-gates --only G06`：**PASS exit0**（`wp10-g06-retired4.json`）；360 = implemented260 + equivalent6 + deleted94，pending0，violations0；C2 params implemented89/deleted10。
- routes + commands 定向：**20/20 pass**（`wp10-retired-targeted.log`）。
- 全量：**597/597 pass，0 fail，0 skipped**（`wp10-retired-full.log`）。
- 预算（`wp10-retired-budget.json`）：exit0、violations=[]；`src.shared 2,685/2,712`、`src.domain 17,429/30,000`、`src.platform 3,997/4,000`、`src.total 40,532/50,000`、`src.maxFile 598/600`、`tests.lines 22,131/55,000`、`scripts.lines 7,981/8,000`；diff check0。

## 说明

- 本验收纠正 [WP10-static-gates-baseline-acceptance.md](WP10-static-gates-baseline-acceptance.md) 中 maxItems/evolution-feedback.path “declared-only” 的表述；原始证据保留，后续以本文件为准。未发布。
