# WP10 设计：G07 锚点刷新与发布前证据边界

## 依据与定性

`EXECUTION-CHARTER.md`、`PROGRESS.md`、`TARGET-ARCHITECTURE.md`、`REMEDIATION-ANALYSIS.md`、`README.md`、`OPTIMIZATION-PLAN.md` WP10，以及 08 中 G09/R-17“自证 JSON”风险。

真实运行 G07–G12 后发现：

- G07 24 个锚点中 22 已杀死；失败两项均指向 WP5 F13 已删除的 `src/platform/lock.ts`：行为锚点基线无法通过、结构门禁注入导入不存在文件不产生 IMPORT_EDGE。
- G09 输出 FAIL 因为仓库 `evidence/fresh-profile.json` 是真实但属于 0.71.0 的旧 fresh-profile，被默认发现逻辑当成本版本证据报 version 0.71.1 不符。
- G08/G11/G12 及 G09 的 registry 查询在未构建、未发布、未独立复核前为 CANNOT-DECIDE；G10 已 PASS。

## 决策与不变量

1. G07 行为锚点替换为当前真实锁端口不变量：`platform.with-lock-busy` 修改 `platform/node-io.ts` 的 FILE_LOCK_TIMEOUT 分支，运行 `tests/vault/locking.test.ts` 的 HOME_BUSY 用例，基线必须绿、变异必须红。
2. G07 结构注入改为当前真实非法边 `domain/skills/platform-mutation.ts` 导入 `platform/node-io.ts`，必须使 IMPORT_EDGE 由 0 增至 >0 且 exit1。
3. 保留 24 anchors 冻结数，不删除覆盖、不加豁免、不放宽 G07。
4. 将真实 0.71.0 fresh-profile 归档为 `evidence/0.71.0-fresh-profile.json` 并标注 `archivedFor` 与“不适用于 0.71.1”；不修改旧事实，不复制/改版本号伪造 0.71.1 证据。
5. G09 当前必须 CANNOT-DECIDE，直到真正构建 0.71.1 发布物、发布到 registry 后执行 fresh profile；G08/G11/G12 同理。G10 tag evidence 保持原状态。

## 验收

完整 G01–G12 matrix：8 PASS + 4 CANNOT-DECIDE + 0 FAIL；budget verdict0。写 acceptance/PROGRESS；不发布。
