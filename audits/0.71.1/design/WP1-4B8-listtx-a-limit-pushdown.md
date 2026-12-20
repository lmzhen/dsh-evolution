# WP1 4B-8：A-only listTx 无 runId 后置过滤时下推 limit

## 依据

4B-7 已将 kind/beforeRev 下推为 SQL WHERE，但 reader 仍请求全部匹配 headers 后 JS slice(limit)。对于 `class:'A'` 且 `runId===undefined`，所有过滤都已在 SQL，排序 seq DESC 与最终 `rev DESC` 对 A-only 同一（rev/seq 严格同向递增），因此 SQL LIMIT 可直接等于已 clamp 的 limit，无需全量载入。含 runId 时仍需映射后过滤，不能下推；B-only/混合语义不变。

## 验收

主会话亲自改 reader，新增 spy 断言 SQL limit=请求 limit 且结果/顺序 parity；全量/预算/重建后记录。
