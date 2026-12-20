# S2 单点 UI-16 设计：Shell 待办计数随 store epoch 失效刷新

- 输入：`06 UI-16（P3）`：WorkbenchPage useEffect([base]) 挂载时只查一次 approval.pending/merge.view 到 local counts；批准/合并后 invalidate overview/approval/merge 不触发重取，侧栏角标旧数字。
- 修复：import useStoreState；WorkbenchPage `const storeState = useStoreState(base.store); const epoch=storeState.epoch;` effect 依赖 `[base, epoch]`；每次 store invalidate/生效 epoch 变化重取 approval.pending（只计非 expired）与 merge.view counts，settle 保留 alive 防晚到旧响应；countsRef 累积；landing 逻辑保持（只未显式选择且 overview 时决定落地）。验收：client tests + full；budget；PROGRESS S2 7/12。
