# WP1 4B-8 验收：A-only listTx limit 下推

- 日期：2026-12-20；设计：[WP1-4B8-listtx-a-limit-pushdown.md](../design/WP1-4B8-listtx-a-limit-pushdown.md)
- 主会话亲自改 `vault-home-reader.ts`：`class:'A'` 且 `runId===undefined` 时 `listCommitHeaders` 接收已 clamp 的最终 limit，而非 MAX_SAFE_INTEGER；kind/beforeRev SQL 过滤已完备且 A-only rev/seq 同向，top-limit 等价。含 runId/B-only/混合保持原全量后过滤。
- 定向 listtx-batch-read + global-revision **16/16 pass**；预算 verdict0（`round805-targeted.log`）。
- 主会话已补 spy 测试 `A-only listTx pushes the final limit to SQL only when no post-filter runId is requested`：kind+limit 传 `{limit:2,filter:{intent}}` 且返回 top rev[4,3]；带 runId 回落 MAX_SAFE_INTEGER；无 runId再次 limit2。listtx-batch-read **5/5 pass**（`round806-targeted.log`）。
- 主会话随后全量 **631/631 pass**、真实 ci-overlay/build-lib/prepare exit0，新主包 **925,318 B** 更新dist；G01/G08 PASS（`round807-*.log`）。旧925303B G09 rehearsal不绑定本字节，需重演；未发布。
