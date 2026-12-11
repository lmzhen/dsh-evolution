# C1-NESTED-PLUGIN 决策：子插件按行提供者建模（G6，2026-12-11）

## 背景

C1 图把“能力单元”定义为 bundle row（capability.ts 的一个 entry）。部分行在源码里通过 `ctx.plugin(...)` 挂子插件；如果每个子插件都成为独立图节点，会与 bundle row 的安装/禁用粒度脱节，也会让 optional/required 策略出现两套 owner。

## 决定

1. 子插件不建独立 requires/provides 节点；它属于宿主 row，row 的 `provides`/`requires` 是唯一契约面。
2. 子插件的显式依赖仍由校验器检查：`entry.plugins[name].requires` 必须与源码 `inject` 一致（生成器已实现）。
3. 子类通过 `super(ctx,'name')` 注册的提供者也必须被**某个** capability 的 `provides` 声明；同一服务的 companion 实现允许（`declaredProviders` 判定），全新的 ghost 子提供者报错（G6 已实现）。
4. 平台/核心 runtime 的子插件（loader/session 内部）不在家族能力图内，因为它们不是家族可禁用/可替换的 row。

## 边界

- 这不是“忽略子插件”；是把能力单元固定在用户可安装/可禁用的 row 粒度。
- 若未来出现跨 row 可替换的子插件，另开 DCR 引入显式子插件节点。

## 证据

- `gen-capability-graph.mjs` 的 `entry.plugins` 校验与 `declaredProviders` 反向检查；
- `capability-graph.json` 无未登记的 family provider（`providers` 与 `provides` 闭包）；
- G4 validator `verify-capability-graph` 绿。
