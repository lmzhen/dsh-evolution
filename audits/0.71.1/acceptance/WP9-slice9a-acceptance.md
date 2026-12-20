# WP9 Slice 9A 验收：callRoute 超时覆盖 fetch 响应体读取

- 日期：2026-12-19；设计：[WP9-slice9a-transport-timeout.md](../design/WP9-slice9a-transport-timeout.md)
- 状态：**Slice 9A 完成**；WP9 仍进行中（其余资源/动作/DTO/可访问性/浏览器验收）
- 覆盖：`08 A-07`（client fetch 超时在响应头到达后清除、body 卡住永久挂起）
- **同时关闭：`06 UI-12`（P2，请求超时只覆盖响应头、body 卡住误报 HTTP 200 或永不结束）。原报告证据保留；同一修复的重验见下。**

## 修改（`src/client/transport.ts`）

- `callRoute` 每次调用只创建一个 `timeout` Promise/timer：到期 `controller.abort()` + reject AbortError；`bounded(promise)=Promise.race([promise, timeout])` 共享同一 deadline。
- requestRaw/requestJson 仍 `bounded(...)`。
- fetch 分支：`response = await bounded(send(...))`，然后 **`answer = await bounded(fromFetchResponse(response))`**，使 `response.json()` 响应体读取同样受超时与 AbortSignal 约束；不再在收到响应头后清除 timer。
- finally 仅清理这一个 timer；`isAbortError` 仍映射 `{kind:'timeout',status:0}`；其它错误分类不变。

## 测试

`tests/client/transport.test.ts` 追加 `WP9 callRoute timeout covers a hanging fetch response body and aborts the request signal`：

- fake Transport.fetch 返回 `{ok:true,status:200,json:()=>neverPromise}`，记录 init.signal
- callRoute(timeoutMs=25) 在 <1s 返回 `ok:false`、`failure.kind==='timeout'`、`status===0`
- `signal.aborted===true`

既有 13 个 transport/api 测试全部通过。

## 验证（2026-12-19）

- 定向：`tests/client/transport.test.ts`：**14/14 pass**
- 全量默认测试：**570/570 pass，0 fail，0 skipped**（lab `wp9-slice9a-full.log`）
- `verify-budget`：`verdict 0`，violations=[]；`src.total 40,792/50,000`、`src.client 6,948/7,500`、`src.maxFile 599/600`、`tests.lines 21,528/55,000`
- 未发布、未打 tag

## UI-12 关闭重验（2026-12-20）

- 当前源码核对：`client/transport.ts` 的 fetch 分支对响应头 `send(...)` 与响应体 `fromFetchResponse(response)` 都使用同一个 `bounded` / timeout Promise；timer 到期调用 `controller.abort()` 并以 AbortError 拒绝整个 `bounded`，finally 仅清理该 timer。
- 当前测试核对：`transport.test.ts` 的 `WP9 callRoute timeout covers a hanging fetch response body and aborts the request signal` 构造 HTTP 200 且 `json()` 永不 resolve 的 carrier，断言返回 `timeout/status 0` 且 `signal.aborted === true`。
- 本轮重验：`node --test packages/evolution/tests/client/transport.test.ts` → **14/14 pass，0 fail**（`D:\dsh\_lab\evolution-1.0\ui12-transport-targeted.log`）；`verify-budget --json` → `violations=[]`、`src.total 41,106/50,000`、`src.client 7,063/7,500`、`src.maxFile 598/600`、`tests.lines 22,017/55,000`（`ui12-budget.json`）。
- 结论：UI-12 已由 Slice 9A 关闭；本轮只补关闭映射与重验记录，不修改源码/测试。WP9 其余项仍未完成。

## WP9 剩余

- 其余资源/selector 订阅/卸载清理/分页 cursor/状态机 DTO 适配（WP9 9.1–9.5）
- S2 UI 单点 12 条
- 其他 WP 未完成项见 PROGRESS。
