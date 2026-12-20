# WP1 4B-7 验收：listTx kind/beforeRev SQL 过滤下推

- 日期：2026-12-20；设计：[WP1-4B7-listtx-sql-filter.md](../design/WP1-4B7-listtx-sql-filter.md)
- 主会话亲自改码：`VaultDb.listCommitHeaders(limit, filter?)` 参数化 WHERE `c.intent=?` / `c.global_rev<?`，仍单 JOIN 单 SQL、seq DESC LIMIT；reader A 分支传显式 kind/beforeRev，不再全 headers JS 过滤。B/混合/runId/排序/limit 语义保持。
- 定向 listtx-batch-read + global-revision：**16/16 pass**；预算 verdict0、violations=[]（`round802-*.log`）。
- 主会话随后全量 **630/630 pass**、真实 ci-overlay/build-lib/prepare exit0，新主包 **925,303 B** 更新dist；G01/G08 PASS（`round803-*.log`）。旧925148B G09 rehearsal不绑定本字节，需重演；未发布。
