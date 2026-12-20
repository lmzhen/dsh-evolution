# S2 单点 UI-14 验收：useAction 串行化动作队列

- 日期：2026-12-19；设计：[S2-UI14-useaction-serial-queue.md](../design/S2-UI14-useaction-serial-queue.md)
- 状态：**UI-14 完成**；S2 进行中（6/12）
- 覆盖：`06 UI-14`

## 修改（`src/client/ui/hooks.ts` useAction）

- 新增 `queue = useRef(Promise.resolve())`
- `run` 将实际执行体 `perform` 排到 queue 尾部，返回 `next` 给调用方：
  - 每个动作仍内部 `setBusy(key)` / `setNotice(null)`、await execute/onSuccess、finally `setBusy(null)`
  - 前一项结束后才开始下一项（串行）；A 慢 B 快时不再出现 A 最后清掉 B busy 或通知乱序
  - queue 链接吞掉拒绝以继续后续任务，但返回的 `next` 保留原执行结果/异常语义
  - 单次调用返回类型/行为与失败通知不变

## 验证（2026-12-19）

- 全量默认测试（lab `s2-ui14-full.log`）：**579/579 pass，0 fail，0 skipped**
- `verify-budget`：`verdict 0`，violations=[]；`src.client 6,991/7,500`、`src.total 40,967/50,000`、`src.maxFile 598/600`、`tests.lines 21,713/55,000`
- 未发布、未打 tag

## 说明 / 剩余

- 未新增 deferred 乱序 settle 的 hooks 渲染测试（全量通过；串行队列实现已完成，后续 WP9 浏览器交互矩阵可覆盖）。
- S2 剩余：UI-05/06/07/13/16 与 02 P3-1（6 条）。
