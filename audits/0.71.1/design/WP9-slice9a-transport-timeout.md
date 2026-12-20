# WP9 Slice 9A 设计：callRoute 超时覆盖响应体读取（fetch 分支不再头部后解除）

## 读文档 / 定性

- 输入：`08 A-07（P2）`：client/transport.ts callRoute 对 `transport.fetch` 只用 withTimeout 包住 `send()`（resolve 于响应头到达）；finally 立即 clearTimeout；随后 `fromFetchResponse(response)` 里的 `response.json()` 读 body 不再受 timeout/abort 保护，响应体挂起 → UI 永久 loading。另 withTimeout 每次调用新建 timer 覆盖旧变量，fetch 两次调用时早期 timer 泄漏。
- 目标：每次 callRoute 只创建一个 timeout（绑定整个调用至解释完成前）；fetch 分支先 bounded(send) 再 bounded(fromFetchResponse(response))，使响应体读取也受同一 deadline/AbortController 约束；超时返回 failure `{kind:'timeout',status:0}`；正常、网络/格式错误分类保持；finally 清唯一 timer。

## 设计

- `client/transport.ts` callRoute：
  - `let timer; const timeout = new Promise<never>((_,reject)=>{timer=setTimeout(()=>{controller?.abort(); reject(Object.assign(new Error('request timed out'),{name:'AbortError'}))},timeoutMs)})`；
  - `const bounded=<T>(call:Promise<T>):Promise<T>=>Promise.race([call,timeout])`；
  - requestRaw/requestJson：`await bounded(...)`；
  - fetch：`const response=await bounded(send(route,{...init,credentials:'same-origin'})); answer=await bounded(fromFetchResponse(response))`；
  - catch 仍 isAbortError→timeout、其它→network；finally clearTimeout(timer)。超时后 AbortController.abort 仍触发；fromFetchResponse 内部 json catch 不会吞掉 race 的 timeout rejection。
- 测试 `tests/client/transport.test.ts` 追加：import callRoute；fake Transport.fetch 返回 status 200 但 `json: () => new Promise(()=>{})`（never resolve）并记录 init.signal；callRoute(op overview,route API_ROUTES.query,body '{}',timeoutMs 25) 在 <1s 返回 `{ok:false, failure:{kind:'timeout',status:0}}` 且 signal.aborted=true。另保留已有所有 transport/api 测试（正常解析、错误分类、timeout 等）回归。
- 验收：定向 transport tests + 全量；budget；PROGRESS WP9 进行中（Slice 9A）；未发布。
