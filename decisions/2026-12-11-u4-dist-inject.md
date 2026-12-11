# S-04/U4 核实：安装版 cordis `inject` 重跑语义（2026-12-11）

## 问题

02-U4：Cordis `ctx.inject` 回调在依赖 REPLACED 时重跑的语义，是否与安装版 dist 逐字一致；此前只有平台源码 `registry.ts:170-176` + 家族注释双证，未反汇编 dist。

## 核实

读取本机安装版：

`C:\Users\limengzhen\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh\node_modules\@deepseek-ai\cordis\lib\index.js`

`inject(inject, callback)` 实现为：

```js
inject(inject, callback) {
  return this.plugin({
    inject,
    apply: callback,
    name: callback.name
  })
}
```

即安装版把 `ctx.inject` 委托给 `this.plugin({ inject, apply })`——创建**新的 plugin/fiber**，依赖变更时按 Cordis 的 plugin 生命周期重跑/卸载；不会把 deps 写回调用方 ctx。这与平台源码 `vendor/cordis/src/registry.ts:170-176` 的契约一致。

## 结论

- U4 从“高置信但未核实”升级为 **与安装版逐字一致**。
- 家族内 `ctx.inject` 回调中的 effect 必须用回调 `scope.effect`（不能捕获外层 ctx）——G2 EV-01 已按此修复。
- 残余边界：未做运行时 HMR 重放实验；U2（实际 supersede 破坏范围）仍按集成/真机核实。
