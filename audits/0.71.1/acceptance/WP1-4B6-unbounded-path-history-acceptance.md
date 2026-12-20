# WP1 4B-6 验收：路径历史缓存不再 100k 截断

- 日期：2026-12-20；设计：[WP1-4B6-unbounded-path-history.md](../design/WP1-4B6-unbounded-path-history.md)
- 主会话亲自修改（未委派子智能体编辑）：`change/vault-home-reader.ts` 的路径历史索引从 `listCommitChanges(100000)` 改为 `listCommitChanges(Number.MAX_SAFE_INTEGER)`。
- 定向：path-history-cache + commit-compact-reads + global-revision + change/vault-home-history **15/15 pass**（`round793-targeted.log`）。
- 全量：**630/630 pass，0 fail**（`round793-full.log`）。
- 预算：exit0 violations=[]（`round793-budget.json`）。
- 后续主会话已重新 ci-overlay/build-lib --force/prepare-release exit0：最终主包 **925,131 B** 更新到 dist，G01/G08 PASS。对新最终字节重跑隔离 registry→final3 fresh homes：all12 rows/bare1、host8 rows/bare0、runtime0.71.1、init/add/dump0；端口3218/3219 实际 dsh web boot 日志无 warning，各8只读API 200/ok，fresh-profile rehearsal:true，verify-published exit0（`round794-g09.json`、`final3-boot-api-evidence.json`）。仅隔离 rehearsal，非公共发布/G11/真机；listener已停。未 release/tag/push。
- 主会话补充边界回归：path-history-cache spy 记录 `listCommitChanges(limit)`，首次与 new-head 重建均必须收到 `Number.MAX_SAFE_INTEGER`，防止将来退回 100000；定向 pass、budget verdict0（`round795-targeted.log`）。该测试改动不改变产品字节，最终产物仍925131B；未宣称再次全量重跑（前次630全量覆盖实现）。
