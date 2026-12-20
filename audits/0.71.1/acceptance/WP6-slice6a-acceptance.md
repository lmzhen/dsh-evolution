# WP6 Slice 6A 验收：runtime 导出并消费 commands.enabled 总开关

- 日期：2026-12-19；设计：[WP6-slice6a-runtime-commands.md](../design/WP6-slice6a-runtime-commands.md)
- 状态：**Slice 6A 完成**；WP6 仍进行中（settings 单一源/generated schema/client DTO/可选服务生命周期等）
- 覆盖：`05 F04`

## 修改

- `src/platform/config-schema.ts`：新增 `runtimeConfig = z.object({ commands: z.object({ enabled: z.boolean().default(true) }) })`（部署级非 volatile，与 capabilities 默认一致）
- `src/rows/runtime.ts`：
  - import runtimeConfig；`export { runtimeConfig as Config }`
  - `apply` 中 `const commandsEnabled = config.get<boolean>('runtime.commands.enabled') !== false`（liveConfigPort 实时读取）
  - `if (commandsEnabled) registerCommands(ctx, deps)`；`registerEvolutionRoutes` 始终执行，deps.commands 在关闭时保持空
  - 默认（未配置/true）仍注册全部命令

## 测试

新增 `tests/platform/runtime-commands-config.test.ts`：

- runtime row 导出 Config 且与 runtimeConfig 同一对象
- `runtimeConfig({})` → commands.enabled === true
- `runtimeConfig({commands:{enabled:false}})` → false
- `enabled:'false'` 类型错误被 schema 拒绝

既有 `tests/rows/config-schema.test.ts` 9 项（7 E3 row schema、44 E3 字段投影、bundle config 等）全部通过。

## 验证（2026-12-19）

- 定向：runtime-commands-config + rows/config-schema：**9/9 pass**
- 全量默认测试：**569/569 pass，0 fail，0 skipped**（lab `wp6-slice6a-full.log`）
- `verify-budget`：`verdict 0`，violations=[]；`src.total 40,794/50,000`、`src.rows 1,482/1,500`、`src.platform 3,979/4,000`（接近上限）、`src.maxFile 599/600`、`tests.lines 21,510/55,000`
- 未发布、未打 tag

## WP6 剩余（不隐藏）

- SettingsRegistry/config 单一源与 schema/client/i18n/DTO 生成（多条 P2/P1）
- `05 F11` 可选服务快照/late provide、F12 路由/命令 disposer 泄漏、F09/F10 等
- 其余 05/06/07/08 中映射到 WP6 的项见 OPTIMIZATION-PLAN/PROGRESS。
