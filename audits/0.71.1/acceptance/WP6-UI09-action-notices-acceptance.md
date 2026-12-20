# WP6 UI-09 验收：curator/maintenance run 的 domain skipped/failure 不再显示成功通知

- 日期：2026-12-20；状态：**UI-09 完成（实现；未新增 DOM 挂载级 UI 测试）**
- 根因：client useAction 只检查 API envelope ok，onSuccess 无条件设置 ok notice；maintenance.run 返回 `{ok:true,skipped:'cooldown'|'already-running'}` 或 `{ok:false,code:'CANCELLED'|'RUN_EXPIRED'}`、curator.run 返回 skipped 或 failed 列表时 UI 仍报“已生成/已请求整理”。
- 修改：
  - `src/client/views/maintenance.ts` run(mode):
    - onSuccess(data) 读取 `{ok?,skipped?,code?}`；当 `ok===false` 或 `skipped` 为字符串时设置 `tone:'error'` notice：`approval.action.failed + (skipped|code|failed)`（复用既有本地化键）
    - 失败/跳过直接 return，不 invalidate，不显示 maintenance.done.* 成功文案
    - 真正成功/ok 未 false 且无 skipped：保持原成功 notice + invalidate maintenance/overview
  - `src/client/views/curator.ts`:
    - 抽出 `curatorRunNotice(face,result,data)`（放组件外以满足函数 100 行预算）：
      - result.skipped !== undefined → tone error，文案 `curator.runResult.skipped` + skippedText 本地化原因，invalidate=false，不显示 done
      - result.failed.length>0 或 data.ok===false → tone error，`approval.action.failed` (+ code)，invalidate=true（仍刷新以显示失败详情），不显示 done
      - 否则 tone ok `curator.run.done`，invalidate=true
    - CuratorView run callback：normalize + setRunResult；按 notice 设置 action notice；仅 notice.invalidate 时 invalidate curator/overview
  - 首次直接写内联导致 budget FN_OVER_100 curator.ts；已提取 helper 修正
- 验证：client tests **77/77 pass**（既有；无维护/整理 view DOM 测试）；全量（lab `wp6-ui09-action-notices-full2.log`）**590/590 pass**；budget verdict 0（src.client 7,042/7,500、src.total 41,085/50,000、src.maxFile 598/600、tests.lines 21,996/55,000）。
- 剩余风险：skipped/failed 行为通过代码路径核对，尚无真实渲染测试；可在后续 client view 测试补 ack fixture。
