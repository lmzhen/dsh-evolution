# WP10 设计：本地静态/契约门禁基线修复（G01–G06）

## 依据

`EXECUTION-CHARTER.md`、`PROGRESS.md`、`TARGET-ARCHITECTURE.md`、`REMEDIATION-ANALYSIS.md`、`README.md` 与 `OPTIMIZATION-PLAN.md` WP10。门禁必须测量真实架构而非过期路径；禁止通过提高预算或删除保护来“通过”。

## 真实失败与根因

1. G02 R01：`domain/review/aux-delivery.ts` 导入 `jobs/review-aux.ts`（domain→jobs），而后者导入 `platform/llm-stream.ts`（jobs→platform）。端口工厂属于 platform 细节，领域只应依赖注入的 factory。
2. G05：过期规则把公开 `agents.get` 当私有；`platform/lock.ts` 已被 WP5 F13 删除，真实唯一 withFileLock seam 在 `platform/node-io.ts`。
3. G01：纠正 G02 后将 review-aux 工厂迁入 platform 使其超 4000（4032）；不得上调预算，压缩类型声明与格式回预算。
4. G06：C2 99 参数仅记 96；缺失 `maxItems`、`evolution-feedback.path`（声明保留）与 `sessionScoped`（文档明确退役）。过期 replacement 指向已删除 createPlatformLockPort。

## 实施决策

- 将 review-aux 工厂迁至 `platform/review-aux.ts`；`domain/review/aux-delivery.ts` 接收注入 `createPorts`，`aux-queue.ts` 透传 factory，`rows/review.ts` 从 platform 注入。jobs/domain 不再导入 platform/jobs，保持单向分层。
- 压紧 `platform/review-aux.ts` 结构类型为等价单行声明/辅助函数，行为不变，platform 降回预算；无预算调高。
- G05 删除过期 `agents.get` 私有规则（上游 rc.2 源码/public API 明确使用），保留其他私有 API/deprecated 检查；lock seam 改检 `platform/node-io.ts` 必须导入 withFileLock。
- G06 在 PARAM_CATALOG 增补 3 行：maxItems→review.activity.maxItems E2 declared-only、evolution-feedback.path→review.analyzers.feedback.path E1 declared-only、sessionScoped target '' E2 且加入 PARAM_RETIRED。总数 99、tier E1 14/E2 39/E3 44/E4 2。
- 更新会受真实目录数量影响的 routes/commands 测试：96→99。

## 验收

G01–G06 全 PASS；全量 node --test；预算 verdict0；记录 acceptance/PROGRESS。WP10 仍进行中（G07–G12/真机/registry/rehearsal/independent review 未完成，不发布）。
