# 独立审查 Round 2：v2 修订版方案复评

- 日期：2026-12-22（Asia/Shanghai）
- 被审基线：`EDIT-ROUND-DESIGN.md` v2（仓库 commit `a275eb05f`），同目录 `UI-PROPOSAL.md`、`SESSION-TURN-EVALUATION.md`
- 源码基线：Evolution 插件 `a275eb05f`；上游 DSH `0.3.0-rc.4`（`dsh-v0.3.0-rc.4`，commit `22a53e17`），rc.4 checkout 位于 `D:\dsh\_lab\evolution-1.0\r96-rc4-build\upstream-rc4`
- 审查方式：**3 个新开、上下文独立的子智能体**（非 Round 1 评审者、非 fork；只读，不改文件），使用同一套三透镜中性提示词（协议/可落地性、架构/替代方案、产品/语义/发布），不告知上一轮结论，要求自行读源码、给 `path:line`、找反例与替代方案：
  - `review2-editround-protocol`：**adopt with changes**
  - `review2-editround-architecture`：**adopt with changes**
  - `review2-editround-product`：**adopt with changes（有条件）**
- 主会话复核：对关键指控逐条回查源码后采纳；本文件记录审查结论、源码回查与 v3 修订。

## 1. 总结论

- **v2 的执行轮次来源方向仍成立**：普通/PTC turn 的 `(sessionId, turn)`、aux/curator/merge 复用现有 `runId`、不合并存储版本、缺失不分组、先标签后分组，三位评审均认可；`tool/call` 在 `prepare/dispatch` 前同步 append、`rootCallId` 可定位 PTC 根 turn、job 子会话只读等均已核实。
- **但 v2 按原文仍不能直接实现**：v2 自己引入了/保留了 3 个高危问题（ALS 优先级、`legacy.tx.meta` 多事件覆盖、PTC 自动复核覆盖高估），以及 inject 事实来源、审批/重暂存标记、merge runId、审计门映射、手动注入路径、i18n/隐私/窗口等多项中危问题。
- **结论**：`adopt with changes`；设计再升一版为 **v3**（见 [EDIT-ROUND-DESIGN.md](EDIT-ROUND-DESIGN.md)）。**推荐最小切片进一步收窄为 Phase 1**：只采集执行身份（普通/PTC 的 turn、aux/curator/merge 的 runId、手动/外部读时派生）+ 单条合并 `legacy.tx.meta` 持久化 + 历史 DTO 透出 + 8 语言逐版本来源标签；**inject 触发轮/通知归因、晚批准/重暂存标记、分组 UI 全部后置或按最小事实分层**。

## 2. 高严重度问题（已回查源码确认）

| # | 问题 | 证据 | v3 修正 |
|---|---|---|---|
| H1 | **ALS 优先级反了；aux 与前台并发会错组**：aux 工具的 `callId` 在缺 id 时回退 `call-${index}`（`executor.ts` L241–244），与普通模型流 `llm/assembler.ts` L114–116 同命名空间；aux 走 `platformTools.execute` 不带 `log`（`review-aux.ts` L114–118）不写 `tool/call`。会话 S 的 turn 2 前台有 live `call-0` 映射时，aux 的 `skill_manage` 若按“平台映射优先”会被标成 turn 2/“本轮对话”，ALS 永远用不上。另：`isReviewRunActive(sessionId)` 在整个 aux 期间为真（`service.ts` L568–571），`skillToolOrigin` 先看它（`rows/skill-authoring.ts` L137–141），会把同会话并发的前台 `skill_manage` 的 origin 误标 `background_review` | 已核对 `executor.ts`、`assembler.ts`、`skill-authoring.ts`、`review-aux.ts`、`service.ts` | **窄 ALS 优先，平台映射作无 ALS 时回退**；ALS 只包 `#executeAux`（通知在作用域外）。aux 的 `callId` 另加不可碰撞前缀（如 `review:<runId>:call-n`）或由 ReviewPorts 生成独立 id，双保险。**来源/分组不得用 `origin`/`isReviewRunActive` 推断** |
| H2 | **`legacy.tx.meta` 多事件是覆盖，不是合并**：`vault/store.ts` L112–115 为 `ON CONFLICT(commit_id) DO UPDATE SET meta = excluded.meta`；审批 `#proposalEvents` 已压入 `{runId}`（`vault-home.ts` L538–541），若 `editRound` 再作为第二条 `legacy.tx.meta` 事件追加，两者必丢其一（undo-by-run 与分组同时坏） | 已核对 `vault/store.ts` 与 `vault-home.ts` | 每个 commit **只写一条** `legacy.tx.meta`，apply/审批都写合并 payload；加元数据齐全断言测试（approve/restage/extract/merge） |
| H3 | **PTC 自动复核在出厂配置下不触发**：`shared/capabilities.ts` L15 `review.sessionScoped: true`；探针用 `tools.get(name, agent)`（`platform/tool-events.ts` L328–345），PTC root 的 `get/getAll` 只返回 `run_code`（`tool-registry-ptc/src/index.ts` L103–109、L230–232），`sessionAudited` 为 false，`rows/review.ts` L171–177 直接 return；V2 声称 PTC 会话由自动复核覆盖不成立。PTC 编辑仅来自直接用户驱动或手动 `/evolution review` 等；`rows/review.ts` L79–83 注释与 mock 过的测试掩盖了这点 | 已核对 `capabilities.ts`、`tool-events.ts`、`tool-registry-ptc/src/index.ts` | 设计如实写：**PTC 只覆盖直接编辑/手动触发提示，不覆盖自动 cadence/completion 复核**；若要覆盖，另立修复探针（不能靠 `tools.get` 家族名）并补真机验证；不要把它算进当前覆盖承诺 |

## 3. 中严重度问题（已回查/采纳，按主题归并）

| # | 问题 | 证据 | v3 修正 |
|---|---|---|---|
| M1 | **重复身份：`editRound.runId` 与 `tx.runId` 双权威；通知原 run 被误并组**：`apply` 只从 `opts.runId` 写 `legacy.tx.meta`（`vault-home.ts` L425–427）；`#proposalEvents` 只提升 merge.runId；`VersionEntry.runId` 取 `tx.runId`（`history.ts` L117–131、reader L265）。若 `editRound.runId` 同时存在，批准后 `tx.runId` 可为 null（aux/curator/merge proposal 路径）；通知轮若把原 review run 塞进 `editRound.runId`，会按 `runId ? run:...` 被并进 aux 组，违反“通知后独立轮次” | 已核对 `vault-home.ts`、`history.ts`、reader | `editRound` 不重复存 run 身份；**run 型分组/undo/审计只读 `tx.runId`**；aux/curator/merge 的 runId 经 `apply(plan,{runId})`/proposal 单条合并 meta 投影到 `tx.runId`；通知轮是 turn 身份，原 `sourceRunId` 仅作 cause 展示，绝不作为分组键 |
| M2 | **inject 触发事实无数据源，`ReviewNotice` 不可靠**：`ReviewNotice` 只有 `{messageId,turn}`（`model.ts` L97–101、L132–140），`rows/review.ts` L155–163 inserted 时不带 triggerTurn/kind；`turn` 只是 claimed 轮 M；进程内单槽，`turnEnd` 即清；`rows/review.ts` L163、L190 还是 `void` 异步写，写入时读有竞态。V2 说“现有 ReviewNotice 可记录 prompt claim”不成立；但也不必建大账本 | 已核对 `model.ts`、`rows/review.ts`、`debt.ts` | inject 触发事实改为 **发送时写入/登记最小事实**（`messageId→triggerKind/triggerTurn/sourceRunId`），优先利用持久化的 message/source 或插件侧极小持久映射；claim 时把**截至该次写入前已 claim 的输入**快照到该 turn（若通知在后续 step 才 claim，不能倒贴给更早 step 的写入）；重启丢失则降级为「复核提示生效」不写 N。`isReviewNotice` 只认 prompt 不认识结果通知，通知归因另议/后置 |
| M3 | **手动 `/evolution review`、`/evolution learn` 注入被漏掉**：`platform/commands.ts` L207–222 用 `source:{kind:'user'}`、随机 id 调 `agent.inject`；`isReviewNotice` 不能识别，claim 时只会当普通用户消息；`triggerKind:'manual'` 无生产者，且“本轮有用户消息”检测可能把它当真实用户消息 | 已核对 `commands.ts` | 给手动注入专用 source（如 `kind:'evolution-review', form:'notice', summary:'manual-review'` 等）或至少登记 messageId 小映射；claim 时按专用来源标记，不作为真实用户消息计数/文案 |
| M4 | **晚批准/重暂存/extract 缺持久字段与规则**：`editRound` 无 `appliedVia`/proposalId；`VersionEntry` 无 proposalId；`TxRecord.proposalId` 已有（`kernel/read.ts` L36、reader `#txRecord`）。仅靠连续段识别不了晚批准：同 turn 先直接写入（v10）、同 turn 的另一条进待批、稍后批准为 v11，v10/v11 相邻且同键会被并组；`restage` 用原 args 重建新 proposal，新 proposal 无“原轮/已重暂存”事实；extract step 2 自动批准，规则双标 | 评审核对 `routes.ts` L399–423、`extract-service.ts` L385–403、reader | **任何 `tx.proposalId != null` 的版本都视为 proposal-mediated，永不成组（只带来源标签）**；新增 `appliedVia: 'approval' | 'restage' | 'extract'`（或直接透出 proposalId+restage 标记）；restage 从 proposal meta 取原来源并标「重新暂存后生效」；extract step 1 的 proposal meta 带来源，step 2 沿用「第 N 轮提出 · 生效」，不改成当前轮 |
| M5 | **merge runId 并非全坏，但不能夸大/混用**：job 路径 runId 已是 JobManager 随机 `run_<hex>`；仅 `openStage` 回退的 `run_merge_${rowId}[_n]` 用进程内 `#seq`（`merge/service.ts` L209、L305–313），且 L380 会丢已 claim 的 runId；`runAuthoring` 另得随机 runId（L328–341）→ 两个身份；重启后同 rowId 复用旧 id | 评审核对 `merge/service.ts` | `openStage` 直接使用已 claim 的随机 runId，删进程内 `run_merge_*` 回退；复用 `tx.runId` 前做唯一性验证；只有新来源且 runId 唯一的版本才按 run 分组；旧 merge 版本永不分组 |
| M6 | **映射监听不能挂在 review 的审计门上**：现有 `rows/review.ts` L171–176 先 `sessionAudited` 再处理；而 `sessionScoped=true` 下 PTC 会话被判未审计（H3），若把 `callId→turn` 映射加在该 listener，PTC/未审计会话的普通编辑全部无 turn。`ToolDispatchNormalizer` 不存 turn、settle 后不清理，不能直接当 live 表 | 评审核对 `rows/review.ts`、`tool-events.ts`、`ptc.ts` | 在 `skill-authoring`（或独立无门控监听）建立 live `(sessionId, rootCallId ?? callId)→{turn,step}` 表；只处理 live 调用，`tool/result` 与 `turn/end` 双清理；不依赖审计门 |
| M7 | **新来源缺失/字段/schema 不闭合**：`editRound` 全可选导致 `source=merge`+`turn`、`aux`+无 runId、`runId`+`turn` 都能解析；`triggerKind`/`origin`/`claimedTurn` 与既有字段/派生值重复或未消费；未存 rootCallId 使“独立审计 0 错配”无法验证。手动/外部/迁移不走 `skill_manage`，`history.ts` L50–59 已能从 action/actor 派生 | 评审核对 `history.ts`、`rows/*` | 数据模型闭合为 `kind:'turn'|'run'`（或读时严格校验）：turn 型必带 `sessionId+turn` 且无 runId；run 型身份只读 `tx.runId`；`appliedVia` 仅 proposal 路径；手动/外部/迁移读时从 `action`/`actor`/`tx.kind` 派生，不存 `source` 枚举；审计需要时保留 `rootCallId`（或明确审计方法） |
| M8 | **来源/文案的若干产品错误**：① “用户消息触发”是因果断言，且通知 followup/定时/团队消息/maintenance handoff 启动的 turn 不一定是用户消息；只有实际 claim 到真实 user/message 才能写“含用户消息”，否则用“模型执行轮次/本轮对话”。② 插件内没有 turn→消息/时间的用户可核对锚点，写“第 18 轮触发”用户可能看不懂；改为时间锚点或悬停说明（chat 页是否显示 turn 未验证）。③ `subagent` 有 `parentSession`+`origin:'subagent'`（`subagent/src/child-agent.ts` L137–140；`session/types.ts` L114–118、L163–167），应写“有父会话、无可靠父执行轮”，不并入父轮但可记 parentSession。④ 手动 curator restore/consolidate（`curator/service.ts` L437–449、L461–493）不是 curator run，不应冒充；`actionFor` 不认 merge kind，merge/curator 标签须按 `tx.kind`/来源映射。⑤ i18n 门禁要求每个中文 `t()` 键 **8 语言**（zh/en/ja/es/fr/de/ru/pt）非空且占位符一致，不是“至少 zh/en”。⑥ 隐私：原始 `sessionId/deliveryId/noticeId` 不应原样下发浏览器（`VersionRow` 已有 `runId` 的现状不代表要扩散）；服务端下发标签+不透明 groupKey，原始 ID 留审计。⑦ 分组计数写“可见 N 个正文版本”，不是“N 次写入”（support 不计入组）；组头帮助文字说明“按实际执行轮次，不合并跨轮继续/通知后/子代理”；旧记录标“来源未记录”；merge/curator 标签补入；缓存失效/旧客户端可选字段兼容 | 评审核对 `commands.ts`、`child-agent.ts`、`curator/service.ts`、`history.ts`、`i18n.test.ts`、`routes.ts` | v3 §5 文案/数据/校验全部按此修订；Phase 1 标签 8 语言、服务端只下发 label/opaque key；旧版本“来源未记录”；分组仅内容版本计数“可见 N 个正文版本”；merge/curator 按 tx 来源标签；不要用 `origin` 判断普通来源（H1） |
| M9 | **门槛不可度量/Phase 2 收益未证**：原“收益明确/0 错配”无分母/抽样；Phase 2 可能永不做；merge runId 唯一性可延到 Phase 2（若 Phase 2 不做则无需动），但若 Phase 1 复用 `tx.runId` 标签需注意旧 merge runId 不用于分组 | 三位评审 | 门槛写成可测：新增 provenance 的缺失诊断计数（模型写入但无来源的 tx 比例）；≥95% 模型来源写入带可核验来源（写清分母/采样，PTC 根/audit 已知缺口单列）；独立审计固定样本 0 错配；同键相邻多版本占新版本比例达到阈值；用户 30 秒内能回答“哪轮改的、是自动还是我让改的”；未达标只保留逐版本标签 |

## 4. 被拒绝/修正的评审建议

- **“必须持久通知账本”**（architecture/product 提到账本）：不必须；优先用发送时最小事实（message.source/极小映射）+ claim 快照；若重启丢失就降级，不为通知归因建重型账本（protocol 同意）。
- **“只标来源不分组、永久不做 Phase 2”**（product 倾向）：保留 Phase 2 作为可选门槛化切片；但 v3 明确 Phase 1 本身即可交付，Phase 2 只在数据达标时做，不做也不影响 Phase 1 价值。
- **“复用 `tx.runId` 前必须先修 merge runId”**：修正为——run 型分组只读取**带新 provenance 且唯一**的 runId；旧 merge `run_merge_*` 永不用于分组；random job runId 路径本来唯一；`openStage` 收紧可延到启用 run 分组时做（若 Phase 1 只展示标签，不依赖旧 runId 分组）。
- **“ALS 优先 vs 平台优先”**：采纳协议/架构的 **窄 ALS 优先**（aux run 上下文仅包 `#executeAux`）；平台映射只在无 ALS 时使用；同时修 aux callId 命名空间/前缀与 `isReviewRunActive` 误标 origin 的来源推断问题。

## 5. 仍然成立/做得好的方面（评审确认）

- 执行作用域选型正确：普通/PTC 用 `(sessionId, turn)`，run 型复用 `tx.runId`；无方案覆盖更多且更省；不合并存储、版本逐条回退、旧数据不猜。
- 原生/PTC 的 `tool/call`/`ptc-dispatch-start` 在 prepare/dispatch 前同步 append；`rootCallId` 可取根 turn；callId 需 session+live 作用域正确。
- aux ALS 仅包 `#executeAux`、通知在作用域外可行；aux runId 随机可复用；job 子会话只读、PTC 根下 aux 不可写、review 通知被 `isReviewNotice` 排除等事实 v3 已正确纳入。
- 持久化清单方向正确（`legacy.tx.meta`、审批/restage/extract/curator/merge、reader/VersionEntry、200/500 窗口）；但需修 H2 合并写与 M1 runId 单一投影。
- 先 Phase 1 逐版本标签、后 Phase 2 分组、`可见 N 个正文版本`、support 隔离、8 语言、a11y、不默认折叠、帮助文案方向正确。

## 6. 未验证/风险

- 仅静态源码审查，未跑实现/测试/真机：PTC 下 `sessionAudited` 实际返回值（按源码应 false）、真实 aux 并发 ALS 隔离、子代理/子会话 `session/event` 是否到根监听器、`message.source` 扩展在 session 校验/重放中的持久性、chat 页是否显示 turn 号、extract/restage 全链路、Phase 2 门槛抽样。
- 新写路径遗漏 provenance 会静默“无标签”；v3 要求缺失诊断计数与测试。插件 HMR/重启丢内存映射：进行中写入无标签（可接受，需测试）；inject/通知来源降级为普通执行轮次/不带 N。
- v3 不是实现；实现前先定 Phase 1 最小切片与测试清单，勿先写分组 UI。
