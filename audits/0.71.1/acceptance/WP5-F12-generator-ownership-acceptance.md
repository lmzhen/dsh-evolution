# WP5 F12 验收：路由/命令注册改 Cordis generator effect，逐个 yield disposer 自动归属并在后续失败时回滚

- 日期：2026-12-20；状态：**F12 完成**
- 根因：routes/commands 在 scope.effect 回调内手动收集 disposers 再一次性返回，Cordis effect 只自动收集 execute 返回的 disposer；第二个 register 抛错时第一个未被 effect 拥有/不清理；cleanup 用 void 丢弃异步 disposer；deps.routes/commands 记录未随 dispose 清理。
- 修改：
  - `src/platform/routes.ts` RouteContextLike.effect 签名 `execute:()=>unknown`；effect 改 `function*`：每个 path `registry.register(...)` 后若返回 disposer `yield dispose`；全部成功后若首次记录则 `deps.routes.push('query','command')` 并 `yield` 清理函数移除这两项（按 indexOf query splice 2）。第二注册抛错时生成器已 yield 的首个 disposer 由 Cordis effect 自动归属并回滚。
  - `src/platform/commands.ts` CommandContextLike.effect 同改 `()=>unknown`；`scope.effect?.(function* () { ... })`：每个 command register 后 `yield dispose`；首次写入 deps.commands 后 `yield` 对应清理移除该 name。全部 disposer（含命令记录）由 effect 自动拥有，不再手动 `void`/数组。
  - 保留 Cordis 真实 async disposer 语义：yield 返回的 disposer 可以是 Promise/void，由 Cordis effect 管理 await/逆序清理，不再吞掉。
  - 测试 FakeCtx（platform/routes.test.ts、commands.test.ts）effect() 支持 generator iterable：逐个收集 yielded disposer；execute 抛错时回滚本次 effect 已收集 disposer 并重抛（贴近 Cordis 语义）。
- 新增回归：
  - `F12 route registration rolls back the first route when the second registration fails`：fake connection.fetch.register 第2次抛错 → 第1条已注册路由被清理（routes.size===0）。
  - `F12 command registration rolls back the first owner when the second registration fails`：graph 开启两命令，第2次 register 抛错 → commands.size===0 且 deps.commands=[]。
- 验证：routes.test+commands.test **20/20 pass**；全量（lab `wp5-f12-generator-ownership-full.log`）**590/590 pass**（新增2测试）；budget verdict 0（src.platform 3,900/4,000、src.rows 1,492/1,500、src.total 41,119/50,000、src.maxFile 598/600、tests.lines 22,006/55,000）。
- 备注：async disposer await 由 Cordis 真实 effect 语义保证，FakeCtx 仅同步调用未单独断言异步 await；真实平台 Cordis 已核对 Effect 支持 async iterable/yield Disposable。
