# Skill 历史版本：来源记录与 UI 分组方案（已认可，存档）

- 日期：2026-12-21（Asia/Shanghai）
- 状态：**方案存档；尚未实现**。0.74.0 已发布构建不受影响；本轮不改版本模型、不改 `skill_manage` 工具语义、不发布。
- 适用范围：Evolution 插件的 Skill 内容历史版本（`SKILL.md` 内容链及 support 链）；与上游 DSH 平台 agent 会话/投递机制的交叉验证见 [SESSION-TURN-EVALUATION.md](SESSION-TURN-EVALUATION.md)。

## 1. 已确定的原则

1. **不增加“一次多点编辑”工具，不限制模型调用次数。**
   模型在一次 skill 总结/复核中可自由多次调用 `skill_manage`（可以是 `patch` 多次，也可以 `update` 整篇）；不为凑版本数强迫单次调用，也不退回固定工作流/结构化输出模式。
2. **历史版本仍按已提交写入事务计。**
   一次真实提交的 A 事务中针对该 Skill `SKILL.md` 的写入 = 一个内容版本；`update` 整篇改多处仍是一版；注入/读取不计版本；noop、待审批未生效不计版本。相关实现见 `packages/evolution/src/domain/history.ts`、`rows/skill-authoring.ts`、`domain/skills/skill-write-service.ts`。
3. **要补充的是“来源标注/展示分组”，不是合并版本。**
   记录哪些版本来自同一轮 Skill 修改会话；版本本身仍独立、可逐条比较与回退。
4. **记录原始事实，读取时派生分组。**
   不在写入时臆造“注入会话 ID”；记录平台可证实的执行来源字段（session/turn/调用来历/运行 ID/来源类型），读模型再决定怎么分组，避免把版本模型与平台提示投递方式耦合。
5. **旧版本不补造分组。**
   历史记录若没有来源字段，保持不分组；不按时间窗口猜测。

## 2. 要记录的来源字段（原始事实）

在 `skill_manage` 写入所生成/关联的 A 事务元数据（并随 proposal/restage 保留）中增加可选的 `editSession` 来源信息，至少覆盖：

| 字段 | 含义 | 说明 |
|---|---|---|
| `source` | 写入来源类型 | `agent-turn`（普通对话/子代理按模型轮次）、`review-aux`（插件进程内 aux 复核）、`review-inject`（注入给会话的复核提示生效后的编辑）、`review-notice`（复核结果通知触发的后续编辑）、`curator`、`merge`、`manual`（手动回退/恢复/归档）、`external`（外部磁盘变更同步）等 |
| `sessionId` | 执行写入的 agent 会话 | 现有 `skill_manage` 的 actor 写入时已是 `{type:'session', id}`；子代理/独立复核子会话用其自身 session |
| `origin` | `foreground` / `subagent` / `background_review` / 运行型来源 | 与现有 `origin` 语义对齐 |
| `turn` / `step` | 执行写入所在平台模型轮次/步 | 仅当写入确实发生在某个平台 agent turn 内时有值 |
| `callId` / `rootCallId` | 模型工具调用/根调用标识 | 用于关联 session `tool/call` 事件、定位轮次与审计 |
| `triggerTurn` | 触发该次复核/整理等运行的平台轮次 | **触发轮次**，与编辑实际发生的轮次分开记录 |
| `deliveryId` / `noticeId` | 注入提示或复核通知的消息 ID | inject 复核提示/通知由插件生成消息时的 ID；用于把“生效后的编辑”关联回投递 |
| `reviewRunId` / `runId` | 插件复核/整理/合并运行的 run ID | aux 复核已有运行 claim；运行型计划已有 runId 语义 |

原则：**原样记录，不把分组键当成唯一事实存储**；读时可派生 `groupKey`（例如 `agent-turn:${sessionId}:${turn}`、`review-aux:${sessionId}:${reviewRunId}`、`review-inject:${deliveryId}` 等）。turn 与 triggerTurn 不相等时，两者都保留。

**当前缺口（实现前需补）**：`VersionEntry` 现仅含 `version/txId/unit/runId/at/action/path/hash/summary`；`TxRecord` 有 `actor/runId/at`，没有 turn/callId；`skill_manage` 的 `exec` 类型目前只读了 `agent/signal`。上游 `ToolRunContext` 有 `callId/rootCallId/agent/toolStep` 但没有 `turn` 字段；普通 agent turn 的 turn/step 在 session `tool/call` 事件里。具体跨投递方式是否够用、缺什么，见评估文档。

## 3. UI 展示建议（已认可）

1. **轻量分组标注，不改变版本条目与操作。**
   同一 Skill 内、同一来源组 ≥2 个版本时，在版本列表用轻量组头/左侧竖线标注，例如「本轮对话 · 3 次修改 · 14:02–14:06」「本次复核 · 2 次修改」「本次整理 · 1 次修改」；单版本组保持现状，不加装饰。
2. **组内逐版保留所有能力。**
   每版继续显示 `vN`、摘要、时间、「与上一版比较」「查看这一版正文」「回退」；不隐藏中间版本，当前版始终露出。组头可折叠非当前组，但**先做标注、不默认折叠**；等真实数据证明历史噪音明显再加折叠。
3. **事实性措辞，不假装逻辑等价。**
   组头只写「同一轮对话里的 3 次写入」「本次复核的 2 次写入」等事实；不写「一次逻辑修改」（一轮内可能是多件不同的事）。若触发轮次与生效/编辑轮次不同，显示事实，例如「本次复核 · 第 18 轮触发 · 第 19 轮生效」；不能标成「同一轮」。
4. **版本号保持全局 rev。**
   版本号仍是 `tx.rev`，组头不写成暗示连续编号的 `v56–v58`；引用具体 `vN`。
5. **待审批/重暂存来源归属。**
   版本在批准生效时才生成、时间戳是实际提交时间；来源仍归最初发起修改的轮次/会话（随 proposal 元数据保留），可标注「来自上一轮（待批后生效）」；技术详情保留原始 `sessionId/turn/proposalId`。
6. **无来源/旧记录不分组。**
   外部同步、手动回退/恢复、归档、迁移及旧版本没有模型会话来源时保持不分组或单独来源；不伪造分组。
7. **可选增强（后续）**：组级「回退到本轮之前」——底层仍按该组最早版本的前一版执行 restore（会产生一个新版本），不新增版本类型；先不做，等分组数据稳定。
8. **隐私/降噪**：UI 不暴露原始 sessionId/调用 ID；原始值只放技术详情/审计；语义化来源标签（本轮对话/本次复核/本次整理/本次合并/外部或手动）由读模型映射。

## 4. 非目标

- 不修改版本计数、版本号、回退/恢复、比较语义；不把多次提交合成一个存储版本。
- 不新增模型工具参数要求，不要求模型自行上报分组 ID，不限制 `skill_manage` 调用次数。
- 不按“注入次数/投递事件”分组，不按时间窗口聚类旧版本。
- 不因本方案引入批量多点编辑（此前已决定不做；模型可多次调用）。
- 不改上游平台代码；只使用平台已承诺/可验证的执行上下文与 session 事件。

## 5. 实施顺序建议

1. **先落来源元数据采集**（session/turn/callId/运行/投递来源），随 plan→proposal→A 事务持久化，并在 `VersionEntry`/history DTO 暴露可选字段；旧数据字段缺省 → 不分组。
2. **再落 UI 分组**（读时派生 groupKey；先标注、后按数据决定折叠）。
3. 用真实数据统计同一来源组对同一 Skill 的提交次数分布，再决定默认折叠与组级回退是否值得做。

> 待决问题：`sessionId + turn` 能否作为通用分组键覆盖插件的所有投递方式，结论与证据见 [SESSION-TURN-EVALUATION.md](SESSION-TURN-EVALUATION.md)。该评估会影响 `editSession` 字段与 UI 文案，不能先按单一 `sessionId+turn` 假设落库。

## 6. 评估回填（2026-12-21）

按上游 DSH rc.4 实际实现评估后，结论是 **`sessionId + turn` 不能作为所有投递方式的通用分组键**（详见 [SESSION-TURN-EVALUATION.md](SESSION-TURN-EVALUATION.md)）：普通 agent turn 内直调可行；inject 模式下触发 turn 与提示被 claim 的 turn 不同（通常在后续 turn，且与用户消息同 turn）；aux 模式没有平台 turn（需 `reviewRunId + triggerTurn`）；aux 通知经 followup/inject 在另一 turn 生效；子代理/深度复核跨 session。

因此第 2 节“来源字段”按评估第 5 节的**来源感知 provenance** 落地：`source` 区分 `agent-turn / review-aux / review-inject / review-notice / curator / merge / manual / external / …`，普通 turn 记 `sessionId+turn`，aux 记 `reviewRunId+triggerTurn`，inject 记 `deliveryId+triggerTurn+claimedTurn`，通知记 `noticeId` 与生效 turn；UI 组头区分“触发轮次”与“生效轮次”，不把 inject/aux 的跨 turn 编辑写成“同一轮”。UI 其余条目形态、逐版操作、折叠/回退建议不变。

**最终推荐实现模型（2026-12-21 追加）**：见 [EDIT-ROUND-DESIGN.md](EDIT-ROUND-DESIGN.md)——不按投递模式分别算分组键，而是以“执行轮次令牌”`editRoundId`（agent turn 取 `turn:<sessionId>:<turn>`；插件进程内运行取 runId）统一归组，触发/注入/通知只作为 `causes[]` 元数据；历史与 UI 只按 `editRoundId` 等值分组。

**独立审查 Round 1（2026-12-22 追加）**：3 个上下文独立评审确认“执行轮次来源”方向成立，但指出 v1 的多处漏洞与过度设计；[EDIT-ROUND-DESIGN.md](EDIT-ROUND-DESIGN.md) 已修订为 v2（复用 `tx.runId`、最小扁平事实、修正 aux/PTC/通知/持久化接缝、非连续组、删 job 子会话写入、语义改称“执行轮次来源”）。**实施建议改为：Phase 1 先采集来源 + 逐版本来源标签（含晚批准/重暂存/子代理/通知后）；分组 UI 作为 Phase 2 可选，仅对连续内容版本段并满足门槛后开启。** 详见 [REVIEW-ROUND-1.md](REVIEW-ROUND-1.md)。

**独立审查 Round 2（2026-12-22 追加）**：3 个新开的上下文独立评审复评 v2，结论均为 `adopt with changes`；确认 ALS 优先、单条合并 `legacy.tx.meta`、PTC 自动复核默认不触发、审批/重暂存/extract 永不成组、手动手册注入/8 语言/隐私/窗口等修正，设计升为 v3。详见 [REVIEW-ROUND-2.md](REVIEW-ROUND-2.md) 与最新 [EDIT-ROUND-DESIGN.md](EDIT-ROUND-DESIGN.md)。

## 7. 落地记录（Phase 1 + 最小同轮可见性，2026-12-22）

已按 Round 2 收束后的方案实现，具体实现边界以 [EDIT-ROUND-DESIGN.md](EDIT-ROUND-DESIGN.md) §9 为准：

- **逐版本来源标签（已做）**：`SkillDetail` 历史版本行尾显示小号标签——`本轮对话`、`本轮对话（含复核提示）`、`本轮对话（含复核通知）`、`复核提示生效`、`复核结果通知后`、`本轮含复核提示与通知`、`子代理执行`、`后台复核`、`本次整理`、`本次合并`、`手动操作`、`外部同步`、`迁移`、`批准后生效`、`重新暂存后生效`、`提取后生效`、`来源未记录`。全部 8 语言（`client/i18n/catalog/target.ts`）；标签可换行，不溢出窄布局；provenance 仅含固定 label + 不透明 groupKey，不新增下发 session/turn；既有 `VersionRow.runId` 字段保持原样。
- **最小同轮可见性（已做）**：同一内容版本列表中，**连续、同组且同标签、≥2 个正文版本**才显示轻量组头（`<h4>` + 左侧竖线），文案为 `{来源} · 可见 {n} 个正文版本`；单版本、同轮中途事实变化（标签不同）或被其他写入分隔的段不合并，仅保留逐版标签。段 key 使用首行稳定版本号 `group:<first.v>`，刷新/新轮次不会重命名已有组。组内逐版保留 `vN`、当前/摘要/时间/比较/正文/回退；无默认折叠、无组级回退。
- **诚实边界（按实现）**：不显示“第 N 轮触发”（inject/aux 均暂不显示触发轮）；proposal-mediated（批准/重暂存/extract）版本只带来源标签、永不成组；support 版本保持“附带文件版本”块，不加标签、不参与分组；旧/不可派生记录显示「来源未记录」；帮助文案明确“按实际执行轮次，不合并跨轮继续、通知后或子代理的修改”。手动 `/evolution review` 注入暂未与普通用户消息区分（后续按 v3 补专用 source/映射）。
- **UI 验收状态**：已通过 TypeScript 构建、client bundle 构建、i18n 8 语言测试、segments/标签单测、API `history.versions` provenance/groupKey 集成测试；**真实宿主截图尚未取得**（本地 lab overlay 宿主启动阻塞），发布前需补真机 UI 验收。
