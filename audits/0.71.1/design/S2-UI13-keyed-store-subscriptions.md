# S2 单点 UI-13 设计：ResourceStore 按 key 订阅 + useResource selector，Shell 仅订阅 epoch 原语

- 输入：`06 UI-13（P2）`：useResource 用 useStoreState 订阅整张 store；任一资源 loading/ready/failed 或 invalidate 都通知全部 useResource，所有 visited hidden views 重渲染；Shell 全局订阅又会重绘所有子视图。
- 修改：
  - `client/store.ts` ResourceStore 新增 `subscribeKey(key, listener):()=>void`；createResourceStore 维护 `keyListeners: Map<string,Set<()=>void>>`；emit(next, changedKeys?) 通知 global listeners，再通知 changedKeys 对应 key listeners（若 changedKeys 未给=全部）；setResource 只通知该 key；invalidate 计算实际被移除/匹配的 cached keys 通知其 key listeners（无匹配则无 key 通知，但 epoch+global 通知）。
  - `client/ui/hooks.ts` useResource 不再 useStoreState：`useSyncExternalStore(store.subscribeKey.bind?...)` 用稳定 callback subscribeKey(key)；snapshot=`store.resource(key)`；useEffect 依赖 [store,key,resource===undefined] 在 key 首次/失效变 undefined 时 ensure；retry/refresh 不变。保留 useStoreState 供 Shell/其他。新增 `useStoreEpoch(store)=useSyncExternalStore(store.subscribe, ()=>store.getState().epoch, ...)` 返回 primitive，仅 epoch 变化重渲染。
  - `client/shell.ts` 改用 useStoreEpoch(base.store)，避免 loading/ready 资源变化重绘 WorkbenchPage 子树；invalidate epoch 变化仍刷新计数。
- 测试：store.test 追加 key subscription 用例（onA 只在 a 资源变化/失效收到，b 变化不触发；invalidate 不相关前缀不触发 key，但 epoch 增）；full/budget；PROGRESS S2 11/12。
