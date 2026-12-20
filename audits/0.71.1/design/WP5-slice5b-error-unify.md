# WP5 Slice 5B 设计：合并两套 EvolutionError 为单一类

## 读文档 / 定性

- 输入：`OPTIMIZATION-PLAN` WP5/G14（07 F14、04 P3-16、01 P3-2 error debt）、`07-shared-jobs-contracts.md` F14：`shared/error.ts` 与 `shared/errors.ts` 并存两个 independent `EvolutionError` 类，`instanceof`/`op` 命令只识别旧类，跨层 typed error 降级；Sl5A 已用结构判别临时消除 JobManager 降级，本轮从根上统一类。
- 代码事实：`shared/error.ts` 基础类 `{code:string,params}` 无 `toJSON`；`shared/errors.ts` 还定义 `ERROR_CODES`/`WARNING_CODES`/`Warning` 工具，并再定义独立 `EvolutionError`（typed ErrorCode + toJSON + 本地 isEvolutionError）。
- 目标：`shared/error.ts` 成为唯一类实现（增加 `toJSON`）；`shared/errors.ts` 不再定义第二个类，只 re-export `EvolutionError/isEvolutionError` 并保留 ERROR_CODES/WARNING 定义（API 兼容 import 路径不变）。所有 `instanceof`、`toErrorBody`、JobManager 结构判断都识别同一类；净减少代码。

## 详细设计

1. `shared/error.ts`：`EvolutionError` 保留 `code:string/params`；新增 `toJSON(): {code:string;params:Record<string,unknown>}` 返回 `{code:this.code, params:this.params}`；`isEvolutionError` 仍 `instanceof EvolutionError`。
2. `shared/errors.ts`：顶部 `import { EvolutionError, isEvolutionError } from './error.ts'` 并 `export { EvolutionError, isEvolutionError }`；删除本地 `EvolutionError` 类与 `isEvolutionError` 函数（约 20 非空行）。`ErrorCode` 类型保留给 code 列表用户；构造函数宽度变 string（比旧 ErrorCode 更宽，不破坏调用，允许 E2 codes）。
3. `jobs/manager.ts` 可恢复 `instanceof EvolutionError` 或保留结构判断（两者均识别旧 path 的同一类）；本轮保留结构判断以覆盖未知 typed error；删除不再使用的 import 视情况（若仅由其它处使用）。`shared/errors.ts` 原 `EvolutionError` 用户 import 路径保持有效。
4. 测试：
   - 新增/更新 `tests/shared/error-unify.test.ts`：`EvolutionError` 从 `shared/error.ts` 与 `shared/errors.ts` 导入是同一个构造函数；`err instanceof` 两路径为 true；`toJSON` 返回 code/params；`toErrorBody`/旧 bridge 能识别 E2 层抛出的错（找现有 error-bridge 测试扩一条）。
   - 既有 `errors.test.ts`、`change/error-bridge.test.ts`、jobs manager/fixtures 全量回归。
5. 验收：全量测试通过；`src.total` 和 `src.shared` 净减；无重复类；`src.platform` 未增。
