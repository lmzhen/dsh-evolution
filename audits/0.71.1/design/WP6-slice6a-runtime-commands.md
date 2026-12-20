# WP6 Slice 6A 设计：runtime Config 声明并消费 commands.enabled 总开关

## 读文档 / 定性

- 输入：WP6 配置单一源/配置消费者清单；`05 F04`（P1）：`runtime.commands.enabled=false` 文档承诺关闭整组 `/evolution` 命令面，但 runtime row 未导出 Config、也未读取该键，`registerCommands` 无条件执行；`docs/commands.md`/`docs/configuration.md`/capabilities 默认 `{commands:{enabled:true}}` 均承诺该开关。
- 目标：configuration schema 单一源增加 `runtimeConfig`（`commands: { enabled: boolean default true }` 部署级字段）；runtime row 导出 `{ runtimeConfig as Config }`；apply 用 `liveConfigPort` 实时读取 `runtime.commands.enabled`，仅显式 false 时跳过 `registerCommands(ctx,deps)`（路由仍注册；deps.commands 保持空）；默认/未配置注册全部命令。其它运行/路由不受影响。

## 设计

- `src/platform/config-schema.ts`：新增 `export const runtimeConfig = z.object({ commands: z.object({ enabled: z.boolean().default(true) }) })`（非 volatile，部署级；与 capabilities 默认一致）。platform budget 3975/4000，新增约4非空行仍 <4000。
- `src/rows/runtime.ts`：import `runtimeConfig` from `../platform/config-schema.ts`；`export { runtimeConfig as Config }`；apply 中 `const commandsEnabled = config.get<boolean>('runtime.commands.enabled') !== false`；`if (commandsEnabled) registerCommands(ctx, deps)`；路由始终 `registerEvolutionRoutes`。其余不变（rows 1479/1500，新增约4行仍 <=1500）。
- 测试：新增/追加 `tests/platform/runtime-commands-config.test.ts`：
  - 断言 runtime row 导出 Config 且与 runtimeConfig 相同；
  - 用 schema 解析空对象/默认值及 enabled:false（若 schemastery API 直接可调用，参考 config-schema.test 用法）；
  - 对实际 apply 的行为测试若 harness 复杂可至少验证 `runtimeConfig` 默认 true/ false 可解析 + 生产 runtime 源码 gate 存在（避免只声明不消费）；优先通过现有 config schema tests 调用方式确认。
- 文档：docs/configuration.md/commands.md 已承诺无需改；如发现描述路径不一致在设计/PROGRESS 记录。PROGRESS WP6 进行中。
- 验收：定向 config/runtime tests + 全量；budget；未发布。
