# S2 单点 UI-14 设计：useAction 串行化动作队列，busy/notice 不被并发相互覆盖

- 输入：`06 UI-14（P2）`：useAction.run 无 in-flight guard/token；多个并发执行各自 setBusy(key)/setNotice(null)/finally setBusy(null) 会互相清 busy、覆盖通知。修复（finding 允许的串行队列方案）：useAction 持有 `queue = useRef(Promise.resolve())`；run 将实际 execute 包装为下一项排到 queue 尾部，只有前项完成后才开始下一项（每项内部设置 busy=key/notice=null、try/await execute/onSuccess、finally setBusy(null)）；queue 更新为 next.then(()=>undefined,()=>undefined) 吞队列链接拒绝但返回给调用方的 Promise 保留执行结果/异常（执行体内部不捕获 execute reject 之外？保持原行为：execute 返回 Result；若抛异常原 run finally 清 busy 后 reject；串行链继续）。返回 `next` 给调用方。单次动作行为/返回类型不变；并发 A(slow),B(fast) 顺序执行：A busy/notice 完成后 B 才开始，最终 busy null + B notice；不会 A 清 B busy。
- 测试/验收：client hooks 渲染测试若有则补；至少全量 tests 回归；PROGRESS S2 6/12；budget。
