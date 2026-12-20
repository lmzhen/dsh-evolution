# S2 单点 UI-13 验收：ResourceStore 按 key 订阅 + useResource selector，Shell 仅订阅 epoch

- 日期：2026-12-19；设计：[S2-UI13-keyed-store-subscriptions.md](../design/S2-UI13-keyed-store-subscriptions.md)
- 状态：**UI-13 完成**；S2 进行中（11/12）
- 覆盖：`06 UI-13`

## 修改

- `src/client/store.ts`：
  - `ResourceStore` 新增 `subscribeKey(key, listener): () => void`
  - `createResourceStore` 维护 `keyListeners: Map<string, Set<()=>void>>`
  - `emit(next, changedKeys?)`：通知 global listeners 后只通知 changedKeys 对应 key listeners（未给=全部）
  - `setResource(key, resource)` 只通知该 key 的订阅者
  - `invalidate` 计算实际被匹配移除的 cached keys，只通知这些 key listeners；无匹配前缀不触发任何 key listener，但 epoch+global 仍更新
- `src/client/ui/hooks.ts`：
  - 新增 `useStoreEpoch(store)`：useSyncExternalStore 返回 `store.getState().epoch` 原语，仅 epoch 变化重渲染
  - `useResource` 改用 `store.subscribeKey(key, cb)` + snapshot `store.resource<T>(key)`（不再订阅整张 store）
  - effect 依赖 `[store, key, resource === undefined]`：首次/失效变 undefined 时 ensure；retry/refresh 逻辑不变
- `src/client/shell.ts`：`useStoreState(base.store).epoch` → `useStoreEpoch(base.store)`，loading/ready 资源更新不再重绘 WorkbenchPage 子树；invalidate 仍刷新 counts

## 测试

`tests/client/store.test.ts` 追加：

- 订阅 key 'a'：无关 'b' 资源 ensure/loading/ready 不触发 a 回调
- 'a' 自身变化触发
- `invalidate(['unrelated.'])` 不触发 a 回调；`invalidate(['a'])` 触发 a 回调且 epoch/global 回调发生
- 原 store 刷新/失效/stale 测试保持

## 验证（2026-12-19）

- 定向 store.test：6/6 pass
- 全量（lab `s2-ui13-full.log`）：**580/580 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.client 7,022/7,500`、`src.total 40,998/50,000`、`src.maxFile 598/600`、`tests.lines 21,765/55,000`
- 未发布、未打 tag

## 剩余

- S2 剩余：UI-07 枚举本地化键（53 条参数/curator stale/reactivate 等）。
- 注：未做浏览器 render-counter 基准；按 key 订阅语义已有 store 单测覆盖。
