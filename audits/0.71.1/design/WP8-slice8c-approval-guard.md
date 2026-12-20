# WP8 Slice 8C 设计：decide 操作员守卫前置，merge 决策要求已验证 live operator session

## 读文档 / 定性

- 输入：`04 P1-05`：VaultHome.decide 先按状态幂等返回、approve 的 TTL 过期写 rejected 之后才检查 actor；reject/cancel 完全无 actor 守卫；`mergeApproval = intent merge && actor.type session` 放行任意 session 字符串；MergeService.decision 自报 `{type:'session',id:query.sessionId}`，HTTP merge.decision 接受请求体任意 sessionId。
- 文档：features decide 仅接受 user/system，守卫先于 TTL/决定/证据；security operator 仅 user/system。
- 目标：decide 对非 operator（非 user/system）在任何状态幂等返回/ TTL 副作用之前拒绝 `PROTECTED`；reject/cancel 同样；唯一例外 autoExtract 保持窄条件（skill.extract 低风险 + policy 完整 + actor 与 creator 匹配）且 approve。删除 merge session 通配。MergeService 增加 `verifyOperatorSession?: (sessionId)=>boolean`：decision 要求 verifier 返回 true，通过后以 `{type:'user',id:sessionId}` 作为已认证 operator actor 调 home.decide；未配置/不通过返回 `PROTECTED`（typed ok:false）且无写入。merge row 注入 verifier：ctx.get('agents')?.get(sessionId) 必须存在（live agent/session），无 live session 的任意请求体 sessionId 被拒。测试 fixture 显式 `verifyOperatorSession: () => true` 表示受信测试环境；不把默认放行写进生产。

## 设计

- `change/vault-home.ts` decide：
  - record 取到后立刻 `const e2Actor=toE2Actor(actor)`，计算 autoExtract（仅 action approve；policy/intent/creator 匹配同原逻辑），`const operator = actor.type==='user'||actor.type==='system'`；`if(!operator && !autoExtract) throw LegacyError('PROTECTED',{reason:'human-approval-only'})` 放在 state 幂等/TTL/分支之前。
  - 删除后面重复 e2Actor/autoExtract/mergeApproval 声明；approve 分支不再检查 actor（已前置）；reject/cancel 同受前置守卫。
  - error bridge 保持受控（toLegacyError 识别 PROTECTED legacy code 原样）。
- `domain/merge/service.ts`：
  - `MergeServiceOptions.verifyOperatorSession?: ((sessionId:string)=>boolean) | undefined`；类字段 `#verifyOperatorSession`；constructor 赋值。
  - `decision`：校验 rowId/verb/sessionId 后 `if(this.#verifyOperatorSession?.(query.sessionId)!==true) return {ok:false,code:'PROTECTED',message:'merge decision requires a live operator session'}`；`const actor: Actor={type:'user',id:query.sessionId}`；其余 try/home.decide/observeTxWrites 不变。用户 actor 的批准不再需要 home session 特例。
- `rows/merge.ts`：构造 MergeService 时注入 `verifyOperatorSession: (sessionId)=>{ const agents=ctx.get('agents') as {get?:(id:string)=>unknown}|undefined; return typeof agents?.get==='function' && agents.get(sessionId)!==undefined }`。仅保留存在 live agent 的 sessionId；无 agents 服务时全员拒绝（fail-closed）。
- `tests/merge/fixture.ts`：makeMergeFixture 显式 `verifyOperatorSession: () => true`（测试宿主等价受信 operator 上下文）。pair-command 自建 service 不调用 decision，无需。
- 测试新增 `tests/change/decide-actor-guard.test.ts`（或 merge tests）：
  - 构造 pending proposal（merge fixture 或简单普通 proposal）；用 session/model actor approve → `PROTECTED`，DB proposal 仍 pending、无新事件；过期 pending 用 session approve 仍 PROTECTED 且不被写成 rejected；session/model reject → PROTECTED 状态 pending；已 applied proposal 用 session approve 仍 PROTECTED（不 idempotent 成功）。
  - autoExtract 现有测试 regression。
  - MergeService（options verify false）decision approve returns ok:false code PROTECTED 且 proposal pending；verify true 成功（user actor）；row merge 无 agents 时 decision 被拒，有 live agent 时成功（若已有 row tests / 可添加）。
- 验收：定向 merge/approval/curator/memory tests；全量；budget；WP8 剩余 P2。

## 风险

- 现有任何调用 MergeService.decision 却未提供 verifier 的生产路径需明确配置；仅 rows/merge 生产构造提供 live check，测试 fixture 显式 stub。找不到 agents 的测试行调用会 fail-closed；发现后按真实 live session fixture 修测试，不放宽生产。
