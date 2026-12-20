# WP8 Slice 8C 验收：decide 操作员守卫前置、merge 决策要求已验证 live operator session

- 日期：2026-12-19；设计：[WP8-slice8c-approval-guard.md](../design/WP8-slice8c-approval-guard.md)
- 状态：**Slice 8C 完成**；WP8 仍进行中（P2-06..P2-13 等）
- 覆盖：`04 P1-05`

## 修改

### `src/change/vault-home.ts` decide

- 取到 record 后**先**计算 actor/e2Actor/meta/autoExtract 并校验 actor，再进入任何状态幂等返回/TTL 过期写入/approve-reject-cancel 分支：
  - 普通 operator：`actor.type === 'user' || 'system'`
  - 唯一窄例外：autoExtract（必须 approve + skill.extract + requiresApproval=false + pendingOnly=true + reasons 含 extract-two-step + actor 与 creator 匹配）
  - merge 已验证 session capability：仅当 opts.operatorSessionVerified===true && actor.type==='session' && record.intent==='merge' 才放行（由 MergeService 在 verifier 通过后传递）
  - 其它 model/session/agent actor 一律在任何状态/过期副作用前 `PROTECTED {reason:'human-approval-only'}`
- 删除 `mergeApproval = record.intent==='merge' && actor.type==='session'` 通配；reject/cancel 同受前置守卫。

### `src/domain/merge/service.ts`

- `MergeServiceOptions.verifyOperatorSession?: (sessionId)=>boolean`；构造字段保存。
- `decision(query)`：sessionId 校验后先 `if(verifier?.(sessionId)!==true) return {ok:false,code:'PROTECTED',message:'merge decision requires a live operator session'}`；未配置 verifier 也 fail-closed。通过后保持 `{type:'session',id:sessionId}` actor 调 `home.decide(...,{operatorSessionVerified:true})`（保留 decidedBy.type='session' 归属），再走原 observeTxWrites。

### `src/rows/merge.ts`

- 构造 MergeService 时注入 `verifyOperatorSession`：`ctx.get('agents')?.get(sessionId) !== undefined` 才算 live；无 agents 服务时全员拒绝（fail-closed）。请求体自报任意 sessionId 不再可批准。

### `tests/merge/fixture.ts`

- `makeMergeFixture` 显式 `verifyOperatorSession: () => true` 表示受信测试 operator 上下文（未放宽生产默认）。

## 测试

新增 `tests/change/approval-actor-guard.test.ts`：

- session/model/agent actor approve 过期 pending 提案 → `PROTECTED`，proposal 仍 pending、无 TTL 过期 rejected、无新事件
- session/agent reject/cancel → `PROTECTED`，仍 pending
- 已 applied 提案用 session actor approve → `PROTECTED`（不 idempotent 成功）
- MergeService：verifier false → ok:false PROTECTED；未配置 verifier → PROTECTED；verifier true → 通过到正常 lookup（missing→PROPOSAL_NOT_FOUND）

回归：merge 全套（含 `decidedBy.type==='session'` 断言）与 vault-home 等通过。

## 验证（2026-12-19）

- 定向：approval-actor-guard + merge/approval-undo + merge/row：11/11 pass；merge 全套 + vault-home 全套：通过
- 全量默认测试：**568/568 pass，0 fail，0 skipped**（lab `wp8-slice8c-full.log`）
- `verify-budget`：`verdict 0`，violations=[]；`src.total 40,787/50,000`、`src.change 2,353/5,000`、`src.domain 17,474/30,000`、`src.rows 1,479/1,500`、`src.maxFile 599/600`、`tests.lines 21,500/55,000`
- 未发布、未打 tag

## 说明

- `operatorSessionVerified` 是 home.decide 的内部 capability 标记；只有 MergeService 在 live verifier 通过后传 true，HTTP/普通 home.decide 调用无法从请求体伪造该 opts。existing approval tests 的受信 fixture 显式 stub verifier。
- 剩余 WP8：P2-06 Curator 旧快照写回、P2-07 Maintenance cancel/timeout、P2-08 heartbeat/fencing、P2-09 TTL 一致性、P2-10 runId、P2-11 队列截断、P2-12 reachability、P2-13 allowBundled 等；其它 WP 未完成项见 PROGRESS。
