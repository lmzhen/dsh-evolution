# WP1 4B-7：listTx A 类 kind/beforeRev 过滤下推到批量 JOIN SQL

## 依据

4B-5 已用单 JOIN 消除 N+1，但 listTx 仍先取全部 headers 再 JS 过滤。对显式 `kind`/`beforeRev` 的 A-only 查询，条件可安全放入 listCommitHeaders 的同一 SQL：commit.intent 即 DTO kind，commit.global_rev 即 DTO rev，过滤与 ORDER BY seq DESC LIMIT 兼容。混合 class/仅 runId 语义不变，仍需后置映射过滤。

## 决策

- VaultDb.listCommitHeaders(limit, filter?{intent?,beforeRev?}) 动态 WHERE 参数绑定，仍单 SQL、保持 seq DESC LIMIT 与现有 fail-closed 映射。
- Reader.listTx 的 A 读取传 query.kind/beforeRev（仅显式定义），JS 中仅保留通用 class/runId/beforeRev 过滤以处理 B/混合；输出 DTO/排序完全不变。
- 新增 spy/行为回归：SQL WHERE 参数化、kind/beforeRev/limit 结果与旧语义 parity，无字符串拼接注入。主会话亲自改码验证。
