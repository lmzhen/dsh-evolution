# 执行轮次来源（EditRound）设计 v2：独立审查后的修订版

- 日期：2026-12-21 初稿；**2026-12-22 按 3 个上下文独立评审修订（Round 1）**。
- 状态：**设计建议，尚未实现**。本文是当前实现依据；v1 的问题与证据见 [REVIEW-ROUND-1.md](REVIEW-ROUND-1.md)，[UI-PROPOSAL.md](UI-PROPOSAL.md)、[SESSION-TURN-EVALUATION.md](SESSION-TURN-EVALUATION.md) 仍然有效。
- 一句话：**分组单位 = 实际执行作用域（agent turn 或插件进程内 run）的来源标识；触发/注入/通知只保留最小事实标签。先采来源、逐版本显示来源标签；分组 UI 是可选第二阶段。**

## 1. 修订结论（相对 v1 的更正）

1. **不再叫“真正语义同一轮”**：它准确说是“**执行轮次来源**”。一个 turn 可以同时含用户消息 + 注入复核提示；aux run 内部多轮；通知后是另一轮；跨轮“继续”不归同轮。UI 只说事实，不宣称“一次逻辑修改”。
2. **复用已有 `runId`，不再造平行的 `run:review-aux:<runId>` / `run:merge:<runId>` 身份**：aux 的 run 在 `ReviewService.run` 内 claim；merge 已有 `tx.runId`；curator 可直接传 runId。避免 undo-by-run/分组/排查三套身份。merge `runId` 目前重启后可能重复（`run_merge_${rowId}${#seq}`，`#seq` 为进程内计数），复用前必须先保证唯一性（否则 run 来源不分组）。
3. **删掉 `runDeep`/job 子代理写绑定**：job 子会话只读，`skill_manage` 抛 `PROTECTED job-child-read-only`；`review.deep` 不写 Skill。只有**模型自行启动的非 job 子代理**会在子会话写入，归子会话 turn，不并入父轮。
4. **`causes[]` 瘦身为最小事实**：只记录显示/关联真正需要的字段；不新建重型平行账本。aux 结果通知目前被 `isReviewNotice` 排除且 `review-inbox` 截断 source；要归因必须插件侧按 messageId 持久小账本；否则通知轮只显示普通来源，不谎称复核归因。
5. **“一个解析点”不成立**：`restage`、`extract`、curator/merge 直接 `home.apply`/`home.decide` 不走 `skill_manage.execute` 的统一计划；`legacy.tx.meta` 现只持久化 `undoOf`/`runId`，`#proposalEvents` 只提升 merge.runId。必须显式打通持久化与读取链。
6. **非连续组**：晚批准/重暂存可能让旧轮的版本排到最上面；只允许对**连续内容版本段**分组；晚批准/重暂存版本用来源标签独立显示。
7. **先逐版本标签，后分组 UI**：分组先不做或晚做；单次 SKILL.md+support 写入不会产生内容组；support 版本在单独块；历史窗口有限（API 200、`MAX_HISTORY` 500），计数写“可见 N 次”。

## 2. 来源模型（最小扁平事实）

不存重 `causes[]` 树；版本只带可选 `editRound` 来源对象，身份按类型取：

```ts
interface EditRoundProvenance {
  // 执行作用域身份（二选一）
  sessionId?: string        // agent turn / 子代理子会话
  turn?: number             // 仅 agent turn（普通 turn 或承载 inject/notice 的 turn）
  runId?: string            // 插件进程内 run（复用现有 tx.runId；aux/curator/merge）
  // 最小来源标签
  source: 'agent-turn' | 'review-aux' | 'curator' | 'merge' | 'subagent' | 'manual' | 'external' | 'other'
  // 仅当该执行轮次关联了触发/注入/通知时（均为可选最小事实）
  triggerKind?: 'cadence' | 'completion' | 'manual' | 'other'
  triggerTurn?: number      // 触发复核/整理的 turn（可与执行 turn 不同）
  deliveryId?: string       // inject 复核提示的消息 id
  noticeId?: string         // aux 结果通知的消息 id（若已有插件侧账本）
  claimedTurn?: number      // inject/notice 被 claim 的 turn（通常等于执行 turn）
  origin?: 'foreground' | 'subagent' | 'background_review' | string
}
```

读时派生分组键：`runId ? 'run:' + runId : (sessionId && turn != null ? 'turn:' + sessionId + ':' + turn : undefined)`；`editRound` 缺失/身份不完整 → 不分组。**存储不合并版本；版本号、txId、hash、summary、回退/比较/审批不变。**

## 3. 各模式如何取数（修订版）

| 模式 | 身份获取/绑定 | 来源标签事实 | 备注 |
|---|---|---|---|
| 普通对话模型直调（含同一 turn 多 step/多工具调用） | 写入时查平台映射：key `(exec.agent.session.id, exec.rootCallId ?? exec.callId)` → 根 `tool/call` 的 `{turn,step}` → `turn:<sessionId>:<turn>`；**平台映射优先于 ALS**；映射由现有同步 session 事件监听在 `tool/call` append 时建立，`tool/result` 后清理 | source=`agent-turn`；可带该 turn 的用户消息/其他 claim 的来源标签 | `tool/call` 在 `pipeline.prepare/dispatch` 之前同步 append（`batch.ts` L154–163、L243–250），时序安全；callId 可能重复（`call-${index}`），必须 session 作用域+live，不能全局 last-write-wins |
| **PTC 嵌套调用** | 嵌套 `callId="${root}:ptc:${n}"`、`rootCallId=root`，不写 `tool/call`；用 `rootCallId` 查根 `tool/call`（或 `tool/ptc-dispatch-start.subCallId→rootCallId` 索引）→ 根 turn | 同普通 agent turn；`source='agent-turn'`（可标注 PTC） | 只用 `exec.callId` 会漏掉全部 PTC 编辑；PTC 根下 aux 的 `toolAllow` 因 `getAll` 只返回 `run_code` 而为空，aux 不能编辑，不要假设 PTC 下 aux 有写入 |
| `reviewMode=inject`（cadence/completion） | 不预先铸造轮次；提示在后续 turn M 被 claim 后，M 内工具调用按普通 turn 映射得到 `turn:<sessionId>:M` | 若该轮 claim 了复核提示：`triggerKind`、`triggerTurn=N`、`deliveryId=messageId`、`claimedTurn=M`；若同轮还 claim 了用户消息，**两者都标**，文案写“用户消息 + 复核提示（第 N 轮触发）同轮” | 不把 N 当执行轮；提示未 claim/被丢弃则无写入；现有 `ReviewNotice{messageId,turn}` 可记录 prompt claim，无需大账本 |
| `reviewMode=aux`（cadence/completion） | 在 `ReviewService.run` 内 `home.run.claim` 得到 `runId` 后、`#executeAux` 之前绑定最小 ALS，仅包住 `#executeAux`；`runId` 透传到 `home.apply`/`VersionEntry`（复用 `tx.runId`）；**通知发送在 ALS 作用域外**；读取时平台映射优先、ALS 仅作 aux 回退 | source=`review-aux`；`triggerKind`、`triggerTurn=N`、`origin='background_review'` | 不在 `deliverAuxReview` 外层包 ALS（会泄漏进 followup 新轮）；不造第二种 run 身份；aux run 内多轮工具循环同 `runId` |
| aux 结果通知（`reviewWakeInject=true/false`） | 通知在后续 turn M 生效（followup 自己的新 turn 或 inject 延后的 turn M）；该轮 `skill_manage` 取 `turn:<sessionId>:M` | 要标 `noticeId`/`reviewRunId`/`triggerTurn` 需插件侧按通知 messageId 持久小账本；没有账本就只标普通 turn 来源，**不伪造“复核归因”** | `isReviewNotice` 排除结果通知且 `review-inbox` 只保留 kind/form/summary；不能依赖扩展 source 或用户文本；通知轮不与 aux run 合并 |
| 模型自行启动的子代理 | 子会话自己的 `turn:<childSessionId>:<turn>`（普通 turn 映射） | source=`subagent`（可带子会话任务 prompt 来源） | 父会话 `sessionId+turn` 不匹配；平台无可靠父链时不编造 `parentRoundId`；不并入父轮 |
| 深度复核/job 子会话 | **不产生 Skill 版本**（只读 job） | — | 删除绑定行 |
| curator / merge | 复用现有运行 `runId`：`run:<runId>`；curator 目前 apply 未传 runId → 需显式传；merge 已有 `tx.runId`，但需先修 runId 唯一性（随机/持久序号） | source=`curator`/`merge`；`runId` | 与 `editRound` 分组共用 `runId` 一个身份；不要在 `editRound` 再编一个 `run:...` 字符串 |
| 手动 undo/restore/archive、external、迁移 | 无 agent 执行轮次 | source=`manual`/`external` 等；不分组 | restore/undo 自身产生新版本，不强行归入旧组 |

## 4. 持久化与读取链（必须显式做的部分）

1. **写入入口**：`skill_manage.execute` 在调用 `SkillWriteService.execute` 前解析 agent-turn/ALS；把来源对象放进 `SkillManageRequest`/`plan.meta`。
2. **A 事务持久化**：`VaultMemoryHome.apply` 的 `legacy.tx.meta` 除 `undoOf/runId` 外，显式写入 `editRound`；`#proposalEvents` 除 merge.runId 外同样提升 `editRound`（否则批准后丢失）；`#txRecord` 读回；`VersionEntry`/history DTO 透出可选字段。
3. **重暂存**：`restageApprovalOp`/`restage` 从 proposal meta 取原 `editRound`（及原 trigger 事实）传入重建计划；内容可能变化时 UI 标“第 N 轮提出 · 重新暂存后生效”；`restage` 是操作者动作，不算新的模型编辑轮。
4. **extract**：`extract` 绕过 `#build`/plan.meta 且 `home.decide` 自动批准；需显式把 `editRound` 写入其 plan/proposal/tx（若 extract 由模型调用，来源为所在轮次；若为两步，归原提取轮次并标注）。
5. **curator/merge**：`curator/run.ts` 把 runId 传给 `home.apply`；merge 已有 runId，但先修唯一性；保证 `VersionEntry.runId` 与分组身份一致。
6. **旧数据/外部/手动**：缺 `editRound` 或 `runId` 的旧/外部版本不分组；不按时间/内容补造；跨重启丢失的 inject/notice 账本只丢来源标签，不影响普通 turn 的 `turn` 身份（由 session `tool/call` 恢复）。
7. **跨 session 映射**：`(sessionId, rootCallId ?? callId)` 的 live 表按 session 隔离、在 `tool/result`/turn 结束后清理；不得跨 session 共用 callId。

## 5. UI：先逐版本来源标签，分组后置

### Phase 1（建议先做）：逐版本来源标签
- 每个版本行显示小号事实标签（`t()` 多语言，非颜色单通道，真实语义文本，不露 raw session/run/message ID）：
  - 普通：`本轮对话`（或「用户消息触发」）；
  - inject：`复核提示生效 · 第 N 轮触发`；同轮有用户消息：`用户消息 + 复核提示（第 N 轮触发）同轮`；
  - aux：`后台复核 · 第 N 轮触发`；
  - 通知后：`复核结果通知后`（若账本可归因可带原 review run/触发轮；否则只标普通来源，不谎称）；
  - 子代理：`子代理执行`；
  - 晚批准/重暂存：`第 N 轮提出 · 批准后生效` / `重新暂存后生效`；
  - 手动/外部/旧版本：`手动`/`外部同步`/无标签。
- 逐版本标签天然支持非连续版本、晚批准、旧记录、窗口截断；不改变布局、比较/回退逐版不变。

### Phase 2（可选，设门槛）：轻量分组
- 只对同一 Skill 的**连续内容版本段**按 `runId`/`(sessionId,turn)` 分组；组头写事实：「本轮对话 · 可见 N 次写入」「后台复核 · 第 N 轮触发 · 可见 N 次写入」「用户消息 + 复核提示同轮 · 可见 N 次写入」。晚批准/重暂存版本不并入旧组，独立带来源标签。
- 组内保留逐版 `vN`、摘要、时间、比较/正文/回退；当前版始终露出；不默认折叠；组头不写连续版本区间/不写“一次修改”；不写总计数（窗口只到 200/500，写“可见 N 次”）。
- **只分组内容版本（SKILL.md）**；support 版本继续在“附带文件版本”块（无比较/回退）——要么不分组，要么单独标来源，不能把 support 写入混进内容组计数。
- 可访问性/本地化：组头用真实 heading/fieldset 等结构；键盘可展开；至少 zh/en 文案进 `t()` 目录；颜色不是唯一区分；默认不折叠。
- 门槛（不达标就只留 Phase 1 标签）：真实会话同轮多次写入占比/收益明确；≥95% 模型来源写入带可核验轮次（含 PTC）；独立审计 0 错配；用户能快速回答“哪一轮改了这个技能”。

## 6. 为什么修订版更干净/更优

- **单组规则**：`runId` 或 `(sessionId,turn)` 二选一派生；历史/UI 不出现投递模式分支；新投递只增加最小标签/绑定，不改分组机制。
- **身份不重复**：运行型复用 `tx.runId`，不为分组再造 `run:*` 字符串；旧 `runId` 字段本来就用于 undo-by-run/审计。
- **因果不误配**：平台 turn 映射优先于 ALS；ALS 只包 `#executeAux`；通知在 ALS 之外；callId 按 session+rootCallId 定位；缺失一律不分组。
- **不做语义过度承诺**：执行轮次 + 来源标签如实描述；不把 aux 多轮、通知后轮次、跨轮“继续”硬并成“一次逻辑修改”。
- **渐进落地/可回退**：Phase 1 纯采集+标签即可用；Phase 2 分组只在数据验证后加；不改变版本/回退/审批/模型工具。
- **对比**：来源感知 read-time key（方案 B）分支扩散；事件溯源（D）耦合 session 保留且 aux 无 turn；message-id 链/E（E）覆盖不足；v1 重 causes/平行 ID 过度设计——v2 是综合覆盖、正确性、复杂度后的最小可行设计。

## 7. 测试/验收清单

- 普通 turn 同轮多次 `skill_manage` / 多 step；PTC 嵌套 `skill_manage`（`rootCallId`）；并发两个 session 同 `call-0`。
- inject cadence/completion 延后到 turn M；M 同时有用户消息；提示未 claim/取消/丢弃无版本。
- aux 多轮工具循环（同 runId）；通知 followup/inject 后的 turn 不被 ALS 污染；aux 结果通知账本有/无两种情况。
- 晚批准、restart→restage→approve；extract（含 step 2）；curator runId；merge runId 唯一性/重启后重开同 rowId。
- 子代理（非 job）子会话；job 子会话只读（无版本）；外部/手动/旧版本不分组。
- UI：连续/非连续、混合 causes、单版本隐藏、support 版本隔离、窗口截断“可见 N 次”、i18n/a11y/键盘。

## 8. 当前状态

- 本文只改文档，**尚未实现**；独立审查记录见 [REVIEW-ROUND-1.md](REVIEW-ROUND-1.md)。实现前先确认 §4 的持久化接缝与 merge runId 唯一性；Phase 1 优先于 Phase 2 分组 UI。
