# 独立审查 Round 1：EditRound 方案漏洞与最优性

- 日期：2026-12-22（Asia/Shanghai）
- 被审方案：[EDIT-ROUND-DESIGN.md](EDIT-ROUND-DESIGN.md)（执行轮次令牌 `EditRound` + `causes[]`）、[UI-PROPOSAL.md](UI-PROPOSAL.md)、[SESSION-TURN-EVALUATION.md](SESSION-TURN-EVALUATION.md)
- 审查方式：**3 个上下文独立的子智能体**（非 fork，不继承前文；只读，不改文件），以中立问题要求其自行读源码验证、找反例、比较替代方案：
  - `review-editround-protocol`：运行时/协议正确性、上下文传播、全模式覆盖；
  - `review-editround-architecture`：抽象/最优性、替代方案、复杂度与持久化；
  - `review-editround-product`：语义与 UI 真实性、范围与门槛。
- 主会话复核：对关键指控逐条回查源码（PTC 调用、merge runId、tx meta/审批、notice 分类、job 子会话保护等）后采纳。审查修改见 [EDIT-ROUND-DESIGN.md](EDIT-ROUND-DESIGN.md) 的修订版；本文件保留审查记录。

## 1. 总结论

- **方向成立**：三位评审一致认为“按实际执行轮次归组、触发/注入只做原因标注”优于把 `sessionId+turn` 当通用键，也没有反例推翻执行轮次身份本身；普通 turn 的 `tool/call` 在工具执行前同步写入（`core/tools/src/batch.ts` L154–163、L243–250；session append 同步通知），`(sessionId, turn)` 不会复用（fork 用子 session id）。
- **但原方案不是最优、也不能按原文直接实现**：存在多处会**错组/漏组/根本取不到 ID** 的实质漏洞，且 `causes[]`/平行 run 身份/`runDeep` 行属于过度设计或事实错误。
- **修订推荐**：保留“执行轮次”作为唯一分组概念，但采用**更轻的事实模型**：
  1. `editRound` 只保留**执行轮次身份**（agent turn：`sessionId+turn`；run 型：**复用现有 `tx.runId`**，不另造 `run:*` 平行 ID）；
  2. `causes` 缩减为最小事实（inject 的 `deliveryId/triggerTurn/claimedTurn`、通知的 `noticeId/reviewRunId` 等；能少记就少记，且不新建重型平行账本）；
  3. **先落来源采集 + 逐版本来源标签**；分组 UI 作为第二阶段，只在真实数据证明“同轮多次写入常见”时开启，先只分连续的前台 turn / aux run；
  4. 产品语义上改称“执行轮次来源”，不把它宣称为“同一逻辑意图”；UI 文案按实际 causes 如实描述，混合输入轮不写单一来源。

## 2. 实质漏洞与修正（已回查确认）

| # | 严重度 | 漏洞 | 证据 | 修正 |
|---|---|---|---|---|
| 1 | 高 | **aux 的 EditRound 绑定位置原文不可实现**：`deliverAuxReview` 调 `review.run` 时还没有 runId；runId 在 `ReviewService.run` 内部 `home.run.claim` 后才有。若用占位 ID 会把所有 aux run 合成一组 | `aux-delivery.ts` L36–47；`service.ts` L534–563；`run-service.ts` L124（aux runId 随机 `run_<16hex>`） | 在 `ReviewService.run` 拿到 `claim.runId` 后、调用 `#executeAux` 前绑定 ALS，只包住 `#executeAux`/`runReview` 的工具执行；或先铸造 delivery token 再在 claim 后补 `reviewRunId`（推荐复用 `runId`） |
| 2 | 高 | **ALS 可能泄漏到通知后的 followup turn**：`agent.followup` 会同步 `send→wakeDriver→withInitiator→kick()`，异步 driver 继承调用者 ALS 上下文；若 ALS 包住通知投递/整个 `deliverAuxReview`，下一轮普通 `skill_manage` 会误取 `review-aux` 组，破坏“通知后是独立轮次” | 上游 `agent.ts` L168–187、L232–254；`aux-delivery.ts` L54–60 | 通知发送放在 ALS 作用域**之外**；写入解析**平台 turn 映射优先，ALS 仅作 aux 回退**；ALS 只包 `#executeAux`（不包 notice/followup） |
| 3 | 高 | **`exec.callId` 在 PTC 模式下查不到 `tool/call`**：PTC 嵌套调用 `callId="${root}:ptc:${n}"`、`rootCallId=root`；只记录 `tool/ptc-dispatch-start`/`tool/ptc-dispatch`（无 turn），根 `run_code` 才有 `tool/call` 的 `{turn,step}`。PTC 是真实预设且插件把 PTC 会话视为 audited；另 PTC 根下 aux `getAll` 只有 `run_code`，`toolAllow` 过滤后 aux 无法编辑 | 上游 `tool-registry-ptc/src/ptc.ts` L560–579、L610–643；`bundle/web-app/presets/ptc.patch.yml`；插件 `rows/review.ts` L79–83、`platform/review-aux.ts` L53–56 | 用 `exec.rootCallId ?? exec.callId`；映射 `rootCallId → {turn,step}`（根 `tool/call` 或 `tool/ptc-dispatch-start.subCallId→rootCallId`）；PTC 嵌套编辑归到根 turn；aux 在 PTC 根下不能编辑的事实写清，不要假设能覆盖 |
| 4 | 高 | **映射键必须按 session 作用域且消费**：工具 callId 来自模型/提供方，可能回退为每 step 重复的 `call-${index}`；全局 last-write-wins 或跨 session 映射会把并发会话/子代理编辑错配 | 上游 `llm/src/assembler.ts` L115；`contracts.ts` L311–315；评审协议 | map key = `(exec.agent.session.id, exec.rootCallId ?? exec.callId)`；只保留 live/一轮内；`tool/result` 后清理；找不到即 `undefined` 不分组 |
| 5 | 高（范围） | **原方案把 `causes[]`/平行 run 身份做得过重，且多数 causes 目前没有存储**：inject 的 `messageId→triggerTurn` 未存（`ReviewNotice` 只有 `{messageId, turn}`）；aux 结果通知的 UUID 发送时没登记 runId/triggerTurn；`isReviewNotice` 明确排除结果通知（summary 以 `self-improvement review` 开头）；`review-inbox` 还把 source 截断为 `kind/form/summary` | 插件 `domain/review/model.ts` L108–140；`platform/review-inbox.ts` L17–30；`aux-delivery.ts` L54–60 | causes 只保留最小必需事实；通知要归因需插件侧自有持久账本按 `messageId` 记 `noticeId/reviewRunId/triggerTurn`（不依赖扩展 source 字段、不存用户文本）；否则通知轮只显示普通“本轮”或不做复核归因 |
| 6 | 高 | **审批/重暂存/其他写入入口不会自动带 `editRound`**：`TxRecord` 无 `meta`；`apply` 只持久化 `undoOf`/`runId`；`#proposalEvents` 只补 `merge.runId`，丢 `plan.meta.editRound`；`restage` 用原 action/args 重建计划，不带原 `editRound`；`extract` 绕过 `#build`/plan.meta 直接 `home.decide`；curator/merge 直接 `home.apply` 不走 `skill_manage.execute` | 插件 `kernel/read.ts` L27–40；`change/vault-home.ts` L407–431、L515–542；`change/vault-home-reader.ts` `#txRecord`；`skill-write-service.ts` L300–322；`routes.ts` L399–423；`extract-service.ts` L316–412；`curator/run.ts` L69–76；`merge/service.ts` L432–434 | 不要把“一个解析点”当免费：显式在 `legacy.tx.meta`/读取记录/`VersionEntry` 透传；`#proposalEvents` 同时提升 `editRound`；`restage` 从 proposal meta 取原 `editRound`（并标注“重暂存后生效”）；`extract`/curator/merge 显式传 `editRound`/`runId`；测试覆盖 `restart→restage→approve`、`extract step 2` |
| 7 | 中 | **`run:merge:<runId>` 不唯一**：`openStage` 的 `runId = run_merge_${rowId}${_seq}` 使用**进程内计数器** `#seq`，重启后同 rowId 会重新得到无后缀的 `run_merge_<rowId>`；把不同 run 合并成一组 | 插件 `domain/merge/service.ts` L209、L292–313 | 复用 `tx.runId` 前先保证 merge runId 全局唯一（随机/持久序号）；或只在真实唯一时按 runId 分组，否则不分组；不要让 `editRound` 与 `runId` 成为两套身份 |
| 8 | 中 | **`runDeep`/job 子代理行是事实错误**：job child 会话只读，`skill_manage` 抛 `PROTECTED job-child-read-only`；`review.deep` 不产生 skill 版本 | 插件 `rows/skill-authoring.ts` L215；`jobs/manager.ts` L238–242；`jobs/output.ts` L94–95（评审核对） | 删除 `runDeep` 编辑绑定行；只有**模型自行启动的非 job 子代理**会以子会话 turn 写入；父会话 turn 不匹配，不能把子代理并入父轮，除非平台提供父链 |
| 9 | 中 | **非连续组**：待审批在后续批准时，版本按 `tx.rev` 排到最上面，携带旧 `editRound`；`GROUP BY editRound.id` 若按全局块展示会出现跨多轮的“非连续块”，组时间并不是连续区间；`restage` 可能改了内容，仍用旧轮标签不诚实 | 插件 `history.ts` L134–153（按 version 排序）；`merge/service.ts`/`routes.ts` 审批与重暂存；产品/架构评审 | 分组只取**连续版本段**；晚批准/重暂存版本保持独立，用来源标签「第 N 轮提出 · 批准后生效 / 重新暂存后生效」；组头不写连续时间范围；不把晚批准并入旧组 |
| 10 | 中（语义/产品） | **“同一轮修改”≠“同一逻辑意图”**：一个 turn 可能同时含用户消息 + 注入复核提示（`inbox.claim` 先 next-step 再 next-turn）；aux 一次 run 内有多轮模型循环；通知后是另一轮；用户跨轮“继续”不归同轮。原方案若称“真正语义同一轮/本次复核生效轮”会误导 | 上游 `inbox.ts` L195–207；`agent.ts` L168–187；`runtime-types.ts` L247–271；`chain` 证据见 [SESSION-TURN-EVALUATION.md](SESSION-TURN-EVALUATION.md) | 改称**执行轮次/来源**；混合输入如实标「用户消息 + 复核提示（第 N 轮触发）同轮」；aux 标「后台复核 · 第 N 轮触发」；通知标「复核结果通知后」；不承诺“一次逻辑修改” |
| 11 | 中（UI/产品） | **分组 UI 先上风险大、收益未证**：单版本组不可见（如 1 次 SKILL.md 写入 + 1 次 support 写入，两版本分属不同链）；support 版本在单独“附带文件版本”块且无比较/回退；历史 API 只取 200 条、`MAX_HISTORY` 500，组内计数不是总量；国际化/无障碍/隐私均未处理 | 插件 `SkillDetail.tsx` L136–157；`routes.ts` L229–230；`history.ts` L17；产品评审 | 先做**逐版本来源标签**（不改变布局、天然支持非连续/晚批准/旧记录）；分组 UI 作为 Phase 2，设门槛：真实数据中同轮多次提交占比足够、≥95% 模型来源写入带轮次（含 PTC）、审计 0 错配；组头只写“可见 N 次”；只作用于内容版本；i18n/`t()`、真实标题/fieldset、非颜色单通道、无原始 ID、不默认折叠 |

## 3. 仍然成立的部分（评审确认）

- **执行轮次身份稳定**：`turn = phase.turn + 1`（`agent.ts` L322–328）；resume 从 projection 恢复 lastTurn；fork 得子 session id（`session-data/src/data.ts`）；同一 `(sessionId, turn)` 不重用；LLM 重试同 turn/step。→ 主要风险只在 PTC/aux/跨会话，不在普通 turn token 本身。
- **普通 turn 日志顺序安全**：`BatchSettlement.start` 在 `pipeline.prepare`/`dispatch` 前同步 append `tool/call`；`session.append` 同步调用 `session/event` 观察者；现有插件监听器可在 `skill_manage.execute` 前建立 `rootCallId→{turn,step}` 映射。
- **ALS 到 aux 工具体可行**（只要绑定在正确位置）：executor await `ports.tools.execute` → `review-aux.ts` L114–118 → pipeline await tool body；插件 `platform/confirm.ts` 已有 `AsyncLocalStorage` 先例。
- **缺失 ID → 不分组**是安全降级；aux run 与 notice turn 分开、不合并存储版本、不改变版本/回退/tx 语义均正确。
- **版本号全局 rev、按提交保留**等既有事实不变。

## 4. 是否最优：替代方案比较

| 方案 | 覆盖 | 正确性 | 复杂度 | 结论 |
|---|---|---|---|---|
| A. 原 EditRound + 重 `causes[]` | 修完接缝后最高 | 好，但原文有错组/漏组风险 | 中高（ALS+call map+cause 账本+proposal/restage/extract/curator/merge 全链路） | **不采用原文**；保留执行轮次概念 |
| B. 来源感知 raw provenance，读时拼 key | 同上 | 好，但读模型按 source 分支，新投递会扩散 | 中 | 比修订版差，不选 |
| **C. 执行轮次 id + 最小扁平事实，复用 `runId`（推荐）** | 与 A 相同（修完接缝后） | 好：一个分组规则、一套 run 身份 | **更小**：只新增 agent-turn 身份 + 少量 cause 事实；run 型直接复用 `tx.runId`；UI 分组读时一个函数 | **修订采用** |
| D. 事件溯源（只存 rootCallId，读时从 session log 推） | 受 session 保留/读取耦合限制；aux 无 turn | 中 | 低写复杂度、高读取耦合/保留风险 | 不作主方案；适合作为 causes 补充 |
| E. 仅 message-id 链 / 平台 turn id | 覆盖不全（原生直调无 message id；rc.4 ToolRunContext 无 turn） | 低 | 低 | 不选 |

**最优判断**：在“不限制模型调用次数、不改变版本原子性、要覆盖所有投递模式、尽量少分支”的约束下，**修订后的 C（执行轮次身份 + 最小事实 + 复用 runId，先来源标签、分组后置）是最优/最平衡的**；原文的重 causes 与平行 ID 不是最优，但执行轮次抽象是正确底座。

## 5. 建议修订后的落地顺序

1. **Phase 1（采集 + 逐版本来源标签，先不做分组）**
   - `skill_manage`/`SkillWriteService` 写入时解析 agent-turn 身份：`(exec.agent.session.id, exec.rootCallId ?? exec.callId)` → session `tool/call`/PTC root map → `(sessionId, turn)`；缺失 → undefined。
   - aux 在 `ReviewService.run` 内部 `claim.runId` 之后、`#executeAux` 外围绑定最小 ALS（只包工具循环）；`runId` 透传到 `apply`/`VersionEntry`（复用现有 `runId`，无需新 `run:review-aux` 身份）。
   - 显式把 `editRound`/最小事实持久化到 `legacy.tx.meta` 读取链：`apply`、`#proposalEvents`、`#txRecord`、`VersionEntry`、`restage` 原样传递、extract/curator/merge 显式参数；merge runId 先做唯一性修复。
   - 通知/注入：注入提示可复用 `ReviewNotice.messageId/turn` 记录 claim；aux 结果通知若要归因，新建插件侧持久 `noticeId→{reviewRunId, triggerTurn}` 小账本，不存用户文本、不依赖 source 扩展字段。
   - UI 先显示逐版本来源标签（如「用户消息触发」「复核提示生效（第 N 轮触发）」「后台复核」「复核结果通知后」「子代理执行」「第 N 轮提出 · 批准后生效」）；旧记录无标签。
2. **Phase 2（可选分组 UI，满足门槛再做）**
   - 只对同 Skill **连续内容版本**按 `editRound/runId` 分组；混合 causes 如实标注；晚批准/重暂存独立；窗口计数写“可见 N 次”；support 版本不混入内容组。
   - 门槛：真实会话中同轮多写的占比/收益明确；≥95% 模型来源写入带核验过的轮次标识（含 PTC）；独立审计 0 错配；用户能快速回答“哪一轮改了这个技能”。未达标就只保留逐版本标签。
3. **测试清单**：PTC 嵌套 edit、同 turn 多次 `skill_manage`、inject 延后到后续 turn（含与用户消息同轮）、aux 多轮工具循环、通知 followup/inject、ALS 不泄漏到通知后的 turn、两 session 同 `call-0`、restart→restage→approve、extract step 2、curator/merge runId、旧版本/外部/手动、窗口截断。

## 6. 审查证据文件

- 原始审查由三个子智能体回传（本文件归纳并经主会话源码回查）；关键行号均已核对。
- 被审基线：[EDIT-ROUND-DESIGN.md](EDIT-ROUND-DESIGN.md)（已按本审查修订为 v2）、[UI-PROPOSAL.md](UI-PROPOSAL.md)、[SESSION-TURN-EVALUATION.md](SESSION-TURN-EVALUATION.md)。
