# WP5 F09 验收：`/evolution skills refresh` 不再把 HOME_BUSY 丢弃并报告成功全 0

- 日期：2026-12-20；状态：**F09 完成**
- 根因：VaultMemoryHome.syncExternal 锁等待超时返回 `{busy:true, imported:[],...}`；runtime refreshSkills 仅返回 imported/deleted/issues/rev 计数丢弃 busy；commands skills.refresh 始终 ok("已刷新…全0")，误导成功。
- 修改：
  - `src/rows/runtime.ts` refreshSkills 返回对象增可选 `busy:true`（仅 report.busy===true 时带）
  - `src/platform/routes.ts` ApiDeps.refreshSkills 返回类型增 `busy?: boolean`
  - `src/platform/commands.ts` case 'skills.refresh'：`if (summary.busy === true) return fail('HOME_BUSY', { command: 'skills refresh' })`；否则保持原 ok 文本
- 测试（`tests/platform/commands.test.ts` real G1b paths）：
  - 正常外部编辑 refresh 仍 success imported=1
  - 临时把 host.home.syncExternal 替换为返回 `{busy:true, imported:[],...}` → ev(ctx,'skills refresh') kind==='error' 且 text 包含 HOME_BUSY；恢复原函数
- 验证：platform commands.test 13/13 pass；全量（lab `wp5-f09-refresh-busy-full.log`）**591/591 pass**；budget verdict 0（src.platform 3,977/4,000、src.rows 1,497/1,500、src.total 41,200/50,000、src.maxFile 598/600、tests.lines 22,036/55,000）。
