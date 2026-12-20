# WP5 Slice 5B 验收：合并两套 EvolutionError 为单一类

- 日期：2026-12-19；设计：[WP5-slice5b-error-unify.md](../design/WP5-slice5b-error-unify.md)
- 状态：**Slice 5B 完成**；WP5 仍进行中（usage 累计、Jobs lifecycle 等剩余）
- 覆盖：`07 F14`、`04 P3-16`（跨边界错误类统一）；`01 P3-2` 的 error 双类部分

## 修改

- `src/shared/error.ts`：`EvolutionError` 增加 `toJSON()`（`{code,params}`）；保留 `isEvolutionError`。
- `src/shared/errors.ts`：删除第二个 `EvolutionError` 类与本地 `isEvolutionError`；改为 re-export `./error.ts` 的唯一类，保留 `ERROR_CODES/ErrorCode/WARNING_CODES/Warning/warning` 定义与 import 路径。
- `src/change/error-bridge.ts`：去掉双类判断；统一用单一 `EvolutionError`：非 Error 对象包装 `PLAN_INVALID`；legacy code 原样返回同一实例；E2-only code 按 context 映射 legacy code（现有映射表不变）。
- 新增 `tests/shared/error-unify.test.ts`：两个 import 路径构造函数相同、instanceof 双向跨层、toJSON 正确；既有 error-bridge/errors/jobs 测试回归通过。

## 验证（2026-12-19）

- 定向：`error-unify` + `domain/errors` + `change/error-bridge` + `jobs/*` + `platform-results`：**18/18 pass**。
- 全量默认测试（lab `wp5-slice5b-full.log`）：**547/547 pass，0 fail，0 skipped**。
- `verify-budget --json`：`verdict 0`，violations=[]；`src.total 40,488/50,000`（较 5A 后 40,501 -13）、`src.shared 2,608/2,712`、`src.platform 3,927/4,000`、`src.change 2,350/5,000`、`src.maxFile 599/600`、`tests.lines 20,976/55,000`。
- 未发布、未打 tag。

## WP5 尚未完成

- `02 P2-5` usage chunk 累计；
- G8 Jobs/Run 生命周期（取消/超时激活窗口、平台 `ctx.jobs` 整合、lease/heartbeat/重启恢复）；
- G11 可选服务 apply 快照/late provide、runtime 卸载顺序、session projection 等；
- WP1 Slice 2/4B 其余；WP3–WP11、S2。
