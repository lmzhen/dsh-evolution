# S1 验收记录：后端/CLI/解析单点批次（10/10 完成）

- 日期：2026-12-19；设计：[S1-single-points.md](../design/S1-single-points.md)
- 结论：**完成**（10 个原始编号全部修复并有回归；无新层/新框架/新依赖）

## 覆盖与实现

| 报告/finding | 修复 | 位置 |
|---|---|---|
| 02 P2-7 | quality 只对 live tree 评分：复制 `new Map(allUsage)` 后过滤 tree，不修改 service 原 Map | `src/domain/review/analyzers.ts` |
| 02 P3-2 | health 失败/禁用时 `citations.error` 显式透传，不再 silent clean | `src/domain/review/analyzers.ts` |
| 03 P-01 | `RevisionWatcher.start()` 同步读取 `contentRevision()` 建立 baseline（失败走失败计数），再 arm timer；首次 tick 兜底 | `src/platform/revision-watcher.ts` |
| 03 R-01 | `searchEngine` 先按 allowedSkillKeys 过滤再判断 AND→OR 回退 | `src/domain/skills/search-service.ts` |
| 04 P2-12 | reachability 对 runs/proposals/events/tx/artifacts 有界读显式检测截断；可能截断时返回 `unmeasured`、`unreachable=0`、`allMeasured=false`，不再给假孤儿精确数 | `src/domain/ops/reachability.ts` |
| 04 P3-15 | merge doctor 按 `status.screening.auxModel.available` 动态渲染 | `src/domain/merge/commands.ts` |
| 05 F14 / 07 F07 | `runEvolutionCommand` 只 `rawInput.trim()`，删除全局空白折叠 | `src/platform/commands.ts` |
| 07 F08 | 引用重写只替换已分类 citation 的列跨度（从后向前 splice），不碰同 raw URL/非引用文本；`rewriteCitationsToFile` 共用 span 逻辑；新共享模块 `src/shared/reference-rewrite.ts` 承接位置重写，`references.ts` 只保留扫描/分类/计划 | `src/shared/references.ts`、`src/shared/reference-rewrite.ts`、domain 包装与 import 更新 |
| 07 F15 | `applyChanges` 显式 `setAttrs` 校验 attrs 对象；未知 op 抛 `PLAN_INVALID reason=change-op` | `src/shared/codec.ts` |

## 测试与证据（2026-12-19）

- `tests/shared/s1-local-fixes.test.ts`（3 tests）：codec 非法 op/attrs、quality 排除 archived usage 且不改 service Map、watcher baseline 首 tick invalidate。
- `tests/shared/s1-remainder.test.ts`（2 tests）：citation+equal-raw URL 只改 citation、同 raw URL 保留；reachability 500 runs 截断时 `unmeasured` 且 `allMeasured=false`。
- 定向回归：`plans.test.ts`、`references.test.ts`、`ops/maintenance.test.ts`、`search-service.test.ts`、`commands.test.ts`、`skill-provider.test.ts`、review 全套等通过。
- 全量默认测试（env 真实平台源/包，lab `s1-complete-full-tests.log`）：**532/532 pass，0 fail，0 skipped**。
- WP0 探针：**3 PASS / 0 FAIL**。
- `verify-budget --json`：`verdict 0`，violations=[]；`src.total 40,444/50,000`、`src.shared 2,619/2,712`、`tests.lines 20,700/55,000`。
- 文件行数预算曾因新增 span 逻辑使 `references.ts` 超 600；已将位置重写拆到独立 `shared/reference-rewrite.ts`，`references.ts` 回到预算内（不是压缩代码/放宽门禁）。

## 说明

- 04 P2-12 本轮选择正确性优先：对当前有界 HomeReader 明确标 `unmeasured`，不再输出错误孤儿数；WP1 Slice 4 提供完整查询/分页后再使 `reports.artifacts` 在有界接口下可精确测量（设计交接）。
- 未完成：WP1 Slice 2–4、WP3–WP11、S2；发布门保持关闭。
