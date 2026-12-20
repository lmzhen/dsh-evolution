# WP6 UI-01 验收：设置写入只接受平台 mutate() 的 literal true，false/undefined 保留草稿并显示失败，不再误报已保存

- 日期：2026-12-20；状态：**UI-01 实现完成（helper 单测；无 DOM 挂载级测试）**
- 根因：平台 config-form mutate(): Promise<boolean> 对 Host 拒绝/过期 revision/disposed 返回 false（不抛错）；插件 ConfigFormLike 弱化为 Promise<unknown>，views/settings.ts run() await 后无条件清 draft 并显示 settings.saved/resetDone。
- 修改：
  - `src/client/context.ts`：ConfigFormLike.mutate 返回类型改 `Promise<boolean>`；新增 `mutationAccepted(result: unknown): boolean { return result === true }`（唯一接受判定）
  - `src/client/views/settings.ts`：run(kind,save/reset) 捕获 `accepted = await form.mutate(ops,snapshot.revision)`；若 !mutationAccepted(accepted)：设置 error notice（reset → settings.resetRefused；save → approval.action.failed 既有八语键）并 return，不清 draft/不报 settings.saved/resetDone；仅 accepted===true 才 setDraft(undefined)+成功 notice；抛错路径维持原 mutateErrorText
  - `tests/client/settings.test.ts`：新增 UI-01 helper 测试 true→true；false/undefined/{ok:true}→false（非 literal true 一律不算接受）
- 验证：client tests **78/78 pass**；全量（lab `wp6-ui01-settings-mutate-full.log`）**591/591 pass**（新增1测试）；budget verdict 0（src.client 7,050/7,500、src.total 41,093/50,000、src.maxFile 598/600、tests.lines 22,003/55,000）。
- 剩余：无 React 实挂载断言 draft 保留/notice 文案；后续可加 view fixture。平台 form stub false 行为由 mutationAccepted 严格判定覆盖。
