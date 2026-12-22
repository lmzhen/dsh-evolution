# 执行轮次来源（EditRound）设计 v3：两轮独立审查后的修订版

- 日期：2026-12-21 初稿；2026-12-22 Round 1（v2）与 Round 2（v3）修订。
- 状态：**Phase 1 + 最小同轮可见性已于 2026-12-22 落地**（见 §9）；完整 Phase 2（折叠/组级回退/因果链）未实现。本文是当前实现依据；审查记录见 [REVIEW-ROUND-1.md](REVIEW-ROUND-1.md)（v1→v2）与 [REVIEW-ROUND-2.md](REVIEW-ROUND-2.md)（v2→v3）；[UI-PROPOSAL.md](UI-PROPOSAL.md)、[SESSION-TURN-EVALUATION.md](SESSION-TURN-EVALUATION.md) 仍然有效。
- 一句话：**身份只取实际执行作用域——agent turn 用 `(sessionId, turn)`，插件进程内 run 直接复用 `tx.runId`；来源/触发/通知只记最小事实标签。Phase 1 只做来源采集 + 逐版本来源标签；分组 UI 是可选 Phase 2。**

## 1. v3 相对 v2 的关键修订

1. **ALS 优先（窄绑定）**：aux 运行在 `ReviewService.run` 内 `home.run.claim` 之后、仅围绕 `#executeAux` 绑定 ALS；aux 的 `skill_manage` 若 ALS 有 run 上下文，**ALS 优先**，无 ALS 才查平台 turn 映射。aux 调用的 `callId` 加独立命名空间（如 `review:<runId>:...`，避免与前台 `call-${index}` 碰撞）。通知发送在 ALS 作用域外。**不得用 `origin`/`isReviewRunActive` 推断来源**（aux 期间同会话前台调用的 origin 也会被误标 `background_review`）。
2. **单一 run 身份**：run 型的分组/undo/审计只读 `tx.runId`；`provenance` 不重复存 `runId`（仅存 `runSource` 标签区分 aux/curator/merge）。aux/curator/merge 的 runId 经 `apply(plan,{runId})`/proposal 投影到 `tx.runId`，不另造 `run:*` 字符串。通知轮是 turn，原 review run 仅作 `sourceRunId` 展示，不能进入分组键。
3. **`legacy.tx.meta` 单条合并写**：`vault/store.ts` 的 upsert 是整条覆盖；`apply` 与 `#proposalEvents` 必须各自只追加一条合并后的 `legacy.tx.meta`（`{runId?, undoOf?, provenance?, appliedVia?, ...}`），不能分别 append `{runId}`、`{editRound}` 两条。
4. **PTC 覆盖如实声明**：出厂 `review.sessionScoped=true`；PTC root 的 `tools.get/getAll` 只返回 `run_code`，现有探针把 PTC 会话判为未审计，自动 cadence/completion 复核在 PTC 会话不触发。PTC 仅覆盖**直接编辑**（`rootCallId` 取根 turn）与**手动触发的提示**；不要把 PTC 算进自动复核覆盖，除非另修探针并真机验证。
5. **inject 触发事实**：`ReviewNotice` 仅内存 `{messageId,turn}`、非触发轮且会清空；不能作为事实源。若 Phase 1 要显示触发信息：在发送时登记最小事实（优先扩展 message.source 或插件极小持久映射），claim 时记录；**按写入时快照已 claim 的输入**（后续 step 才 claim 的提示不倒贴给更早写入）；拿不到就降级为「复核提示生效」不写 N。通知（结果通知）默认不归因；要归因另加最小映射，不进 aux 组。
6. **手动 `/evolution review`、`/evolution learn` 注入**：`platform/commands.ts` 现用 `source:{kind:'user'}`，会被当普通用户消息；需打专用来源/登记 messageId，不能误标“用户消息触发”，也不能因它把 `hasUserMessage` 置真。
7. **审批/重暂存/extract 规则**：任何 `tx.proposalId != null` 的版本都视为 proposal-mediated，**永不成组**、只带来源标签；记录 `appliedVia:'approval'|'restage'|'extract'`（或透出 proposalId+restage 事实）。restage 从 proposal meta 取原来源并标「第 N 轮提出 · 重新暂存后生效」；extract step 1 proposal 带来源，step 2 沿用「第 N 轮提出 · 生效」，不改成当前轮。
8. **晚批准/非连续**：同 turn 直接写入 + 同 turn 另一条晚批准可能相邻且同键；仅靠连续段不够，必须按第 7 条排除 proposal-mediated。Phase 2 只合并**同键 + 连续 + 非 proposal-mediated + 非 restage** 的内容版本。
9. **merge runId**：job 路径的 `run_<hex>` 已随机唯一；仅 `openStage` 的进程内回退 `run_merge_${rowId}[_n]` 不唯一且会丢已 claim 的 runId。启用 run 分组前收紧 `openStage` 直接使用已 claim 的随机 runId、删除 `run_merge_*`；旧 merge `runId` 永不用于分组。
10. **来源/标签事实修正**：`subagent` 子会话确有 `parentSession`+`origin:'subagent'`，可记父会话但无可靠父执行轮，仍不并入父轮。手动 curator restore/consolidate 不是 curator run。merge/curator 标签按 `tx.kind`/来源映射（`actionFor` 不认 merge kind）。手动/外部/迁移/undo/restore/archive 从既有 `action/actor/tx.kind` 读时派生，不存 `source` 枚举。
11. **UI/数据**：新标签 **8 语言**（zh/en/ja/es/fr/de/ru/pt）与占位符一致；不写“用户消息触发”这类因果断言，只写事实（“本轮对话”“含用户消息”“含复核提示”）；turn N 无用户可见锚点时用时间/悬停说明或不显示 N；服务端只下发标签 + 不透明 groupKey，**不把 raw sessionId/deliveryId/noticeId 下发浏览器**；分组计数写「可见 N 个正文版本」；旧记录标「来源未记录」；帮助文案写明“按实际执行轮次，不合并跨轮继续/通知后/子代理”。

## 2. 最小数据模型（v3）

版本只带可选来源对象（命名可按实现调整），**身份闭合**：

```ts
// 执行身份（二选一）
type RoundIdentity =
  | { kind: 'turn'; sessionId: string; turn: number; rootCallId?: string }
  | { kind: 'run'; runSource: 'review-aux' | 'curator' | 'merge' } // runId 只读 tx.runId / VersionEntry.runId

type Provenance = RoundIdentity & {
  // 仅 turn 型的最小事实；可缺省
  trigger?: { kind: 'cadence' | 'completion' | 'manual'; triggerTurn?: number; messageId?: string }
  hasUserMessage?: boolean          // 该 turn 在写入前已 claim 真实用户消息（不含 evolution-review 提示）
  noticeId?: string                 // 仅展示/审计；不进分组
  sourceRunId?: string              // 通知来源的 review runId；只作展示，不进分组键
  // 提交路径事实（任何 proposal-mediated 都不成组）
  appliedVia?: 'approval' | 'restage' | 'extract'
}
```

- 校验：`turn` 型必带 `sessionId`+`turn`、不得带 run 身份；`run` 型身份必须来自 `tx.runId`，缺失/旧 record 不分组。
- 读时 `groupKey = provenance.kind === 'turn' && appliedVia === undefined && !restaged ? 'turn:' + sessionId + ':' + turn : undefined`（run 型按启用中的唯一 `tx.runId` 分组；proposal-mediated 永不成组）。
- 不存 `origin`（与既有 origin 语义重叠且会被 aux 误标）；不存未消费的 `triggerKind`/`claimedTurn` 等；审计需要的 rootCallId 可保留。

## 3. 各模式取数（v3）

| 模式 | 身份/绑定 | 标签事实 | 备注 |
|---|---|---|---|
| 普通直调（含同 turn 多 step/工具） | `skill-authoring` 的**独立、不受 review 审计门控**的 session 事件监听维护 live `(sessionId, rootCallId ?? callId)→{turn,step}`；`tool/call` 在 prepare/dispatch 前同步 append；`tool/result`/`turn/end` 清理 | `本轮对话`；仅当写入前实际 claim 到真实用户消息（非 evolution-review 提示）才加「含用户消息」 | 映射表按 session 隔离；callId 可能重复（`call-0`），不可全局 last-write-wins |
| PTC 嵌套 | 嵌套 `callId="<root>:ptc:<n>"`、`rootCallId=root`；用 `rootCallId` 查根 `tool/call`/`tool/ptc-dispatch-start` → 根 turn | 同普通；可标 PTC | PTC 自动复核默认不触发（H3）；只覆盖直接编辑/手动提示；PTC 根下 aux `toolAllow=[]` 不可写 |
| `reviewMode=inject` cadence/completion | 提示被 claim 的实际 turn M → `turn:<sessionId>:M`；发送/claim 最小事实用于标签 | `复核提示生效`（有可信事实时带触发轮/时间）；若写入前该 turn 已 claim 真实用户消息，写「本轮对话（含复核提示）」；同 turn 不代表因果 | 不把触发轮 N 当执行轮；提示未 claim/丢弃/重启丢失事实 → 降级为普通执行轮，不写 N |
| `reviewMode=aux` cadence/completion | `ReviewService.run` 内 `home.run.claim` 后、仅围绕 `#executeAux` 绑 ALS（`runSource:'review-aux'`）；aux 调用 callId 加独立命名空间；`runId` 经 apply/proposal 单条合并 meta 投影到 `tx.runId`；通知发送在 ALS 外 | `后台复核`；有可信触发事实时带触发轮/时间 | **ALS 优先**于平台映射；同会话前台并发调用不得被标 aux（不靠 origin/isReviewRunActive 推断） |
| aux 结果通知（followup/inject） | 通知生效 turn M → `turn:<sessionId>:M`；原 `sourceRunId` 仅展示 | 有可靠通知映射才标「复核结果通知后」；否则只按普通 turn 标签/含用户消息 | 不并入 aux run 组；不靠 `ReviewNotice` 当通知账本；结果通知当前被 `isReviewNotice` 排除，归因可后置 |
| 手动 `/evolution review`、`/evolution learn` 注入 | 其注入消息被 claim 的实际 turn；发送时打专用来源/登记 messageId，不当作真实用户消息 | `手动复核提示生效` / `学习提示生效`（至少不写成“含用户消息”） | 修复 `source:{kind:'user'}` 的误识别；跨 turn 同样按 claim 轮 |
| 模型自启子代理 | 子会话自己的 `turn:<childSessionId>:<turn>`；可记 `parentSession` 供审计/文案，父执行轮不匹配 | `子代理执行`（可带父会话说明） | 不并入父轮；job 子会话只读、无版本 |
| 深度复核/job 子会话 | 不产生 Skill 版本 | — | 不建绑定 |
| curator / merge | 复用 runId：`curator/run.ts` 的 apply 与 propose 都传 runId；merge job 路径随机 runId 已唯一；`openStage` 回退改为已 claim 的随机 runId 后再用于分组 | `本次整理` / `本次合并`（按 tx.kind/来源，不靠 actionKind）；手动 restore/consolidate 不算 curator run | 只有一个 run 身份（tx.runId）；旧 `run_merge_*` 不分组；run 分组可延后到 runId 唯一性修复后启用 |
| manual/external/migration/undo/restore/archive | 无轮次身份 | 读时从 `tx.kind`/`action`/actor 派生（history 已有 actionFor external/migration/undo/restore/archive） | 不存 source 枚举；不分组 |

## 4. 持久化与读取链（必须显式做）

1. **写入入口**：`skill-authoring` 解析 turn/ALS 来源；`SkillWriteService`/plan meta 携带最小 `provenance`（也可在 service 层统一挂，避免改 9 个 builder）；aux/curator/merge 显式带 runId。
2. **单条合并 meta**：`VaultMemoryHome.apply` 与 `#proposalEvents` 各自只生成**一条** `legacy.tx.meta` 合并 payload；审批/合并不能一条 `{runId}` + 一条 `{editRound}` 覆盖；加元数据齐全断言测试。
3. **proposal/restage/extract**：`#proposalEvents` 提升 `runId` 与 provenance/appliedVia；`restage` 从 proposal meta 取原 provenance/appliedVia 并标记 `restage`（内容可变的标签用「重新暂存后生效」）；extract step 1 的 proposal 带 provenance，step 2 `#proposalEvents` 提升并标 `extract`；`SkillWriteService.execute/restage` 统一挂元数据，不只改 builder。
4. **读取链**：`TxRecord`（扩展 meta 读取/保留 proposalId）→ `#txRecord` → `VersionEntry` → routes `VersionLike`/versionRows → 客户端 `VersionRow` 可选字段；服务端生成 `label`/不透明 groupKey；旧版本无 provenance → `来源未记录`/不分组。
5. **旧/缺失**：旧 merge `runId`、旧版本、重启丢映射：不分组、不猜；进行中调用无标签可接受但需诊断计数。
6. **curator/merge**：curator apply+propose 都传 runId；merge 收紧 openStage runId；手动 curator restore/consolidate 不冒充 run。
7. **job/子代理**：job 子会话只读；子代理子会话事件需验证能被根监听器收到；只取子会话 turn，父会话仅 `parentSession` 记录。

## 5. UI：Phase 1 逐版本来源标签（先做），Phase 2 分组（可选）

### Phase 1（先做、可独立交付）
- 每版本一个小号来源标签（全部经 `t()`，**8 语言**完整、占位符一致；真实文本/结构，不单靠颜色；不露 raw sessionId/runId/messageId）：
  - 普通 turn：`本轮对话`；写入前确有真实用户消息 → `本轮对话（含用户消息）`；仅自动消息 → `模型执行轮次`/`本轮执行`；
  - inject：`复核提示生效（第 N 轮触发）`仅在有可信事实时显示 N；不可靠时只写 `复核提示生效`；同轮还有真实用户消息 → `本轮对话（含复核提示）`；不要用“触发”表述因果，写“同轮含”；
  - aux：`后台复核（第 N 轮触发）`（同上降级）；
  - 手动注入：`手动复核提示生效`；
  - 通知后：`复核结果通知后`（有映射才标，否则普通本轮标签）；
  - 子代理：`子代理执行`；可带父会话说明但不声称同轮；
  - 晚批准/重暂存/extract：`第 N 轮提出 · 批准后生效` / `重新暂存后生效` / `提取后生效`（有可信 N 才带 N，否则用时间）；
  - 手动/外部/迁移：`手动操作`/`外部同步`/`迁移`；旧版本：`来源未记录`。
- 不改变布局/比较/回退；标签天然支持非连续、晚批准、窗口截断。旧客户端/服务端：新字段可选，旧客户端忽略；缓存按版本/历史 tag 失效。
- “第 N 轮”若聊天界面不显示 turn，改用时间锚点（如「约 14:02 那轮」）或悬停解释；**未验证 chat 是否显示 turn**。

### Phase 2（可选分组；不达标不做）
- 仅对同一 Skill 的**连续内容版本段**满足：同 groupKey（turn 或唯一 runId）+ 相邻 + **非 proposal-mediated** + 非 restage；proposal-mediated 版本永不进组，只带来源标签。
- 组头事实文案：`本轮对话 · 可见 N 个正文版本`、`后台复核 · 可见 N 个正文版本`（触发信息按 Phase 1 可信事实显示/省略）；不写“一次修改”、不写连续 vN 区间、不写总数（窗口 200/500）。
- 只分组内容版本（SKILL.md）；support 版本留在“附带文件版本”块，不混入计数/组。
- 组头真实 heading/fieldset、键盘可展开、不默认折叠；帮助文字说明「按实际执行轮次；不合并跨轮继续、通知后、子代理」；`t()` 8 语言。
- 门槛（可度量，须写入实现/测试计划）：模型来源写入带可核验来源 ≥95%（定义分母/采样，PTC 当前已知缺口单列）；自建 provenance 缺失诊断计数；固定审计样本 0 错配；同键相邻多版本占新版本比例达到约定阈值；用户 30 秒内回答“哪轮改的、是自动还是我让改的”。未达标只保留 Phase 1 标签。

## 6. 为什么 v3 是最平衡的方案

- 执行作用域选型正确（评审两轮一致）：覆盖原生/PTC/aux/inject/子代理/运行型；不合并存储版本、不改模型工具、不改回退/审批。
- 身份不重复：turn 用 `(sessionId,turn)`；run 只读 `tx.runId`；不造平行 `run:*`、不把 `editRound.runId` 与 `tx.runId` 双写。
- 不误配：ALS 窄绑定 + aux 优先 + 独立 callId 命名空间；平台 live 映射按 `(sessionId, rootCallId ?? callId)` 且不依赖审计门；proposal-mediated 永不成组；缺失/旧/重启一律降级不猜。
- 非过度设计：砍掉重型 causes[]、平行 run 身份、job 深复核写行、通知大账本、无效 origin 枚举；需要触发事实时才用最小 message.source/小映射。
- 产品诚实：只承诺“执行轮次来源”，不承诺“同一逻辑意图”；标签 8 语言、隐私、窗口、support、旧记录、帮助文案均明确；Phase 1 可独立交付，Phase 2 门槛。
- 对比：触发时铸 token（A）需跨投递传播多套；v2 重 causes（B）身份重复；事件溯源（D）耦合 session 保留且 aux 无 turn；message-id 链（E）覆盖不足；**v3（轮次身份 + 最小事实 + 复用 runId）覆盖、正确性、复杂度最平衡**。

## 7. 实施前必须验证/测试

- 普通/PTC 同 turn 多次 `skill_manage`；`rootCallId` 映射；同会话两处 `call-0` 并发；aux 与前台并发 ALS 隔离、前景 origin 不被误标；aux callId 命名空间。
- `legacy.tx.meta` 单条合并：approve/restage/extract/merge 元数据齐全；`tx.runId` 与 `VersionEntry.runId` 一致；undo-by-run 不被非 merge run 误影响（限定/说明）。
- inject 发送/claim 最小事实（或降级）；手动 `/evolution review`、`/learn` 专用来源；通知 followup/inject 不被 ALS 污染；后续 step 才 claim 的提示不倒贴给早先写入。
- proposal-mediated 相邻版本永不成组；restage/extract 标签；旧/外部/手动读时派生；旧 merge runId 不分组。
- PTC 自动复核实际不触发的回归/修复决定；子代理子会话事件与 parentSession；i18n 8 语言；隐私（DTO 不含 raw ID）；窗口「可见 N 个正文版本」；缓存失效。

## 8. 状态

- 设计（v3）与审查记录已归档；**Phase 1 + 最小同轮可见性已落地**（见 §9）；完整 Phase 2（默认折叠、组级回退、触发轮 N/通知 run 归因账本、父会话因果链）未实现，按数据门槛后置。

## 9. 实现落地记录（Phase 1 + 最小同轮可见性，2026-12-22）

### 9.1 已落地

- **来源身份与最小事实**：`EditRoundContext/StoredEditRound` 在 `shared/contract.ts`；纯派生函数在 `domain/edit-round.ts`；ALS 在 `domain/skills/edit-round.ts`；live 映射/事实采集在 `domain/skills/edit-round-tracker.ts`。
- **agent turn / PTC**：`skill-authoring` 无门控 session 监听维护 session 作用域的 `(rootCallId ?? callId) → {turn,step}`；`skill_manage.execute` 用 `rootCallId` 定位 PTC 根 turn（root 未命中时回退 `callId`）；`tool/result`（真实 `message.toolCallId`）、`turn/end` 清理；turn 结束时移除空 session 状态，并对未收到 turn-end 的异常会话保留 4096 上限；callId 不跨 session 复用。
- **aux 复核**：`ReviewService.run` 在 `claim.runId` 后、只围绕 `#executeAux` 绑定 ALS；`skill_manage` 解析 ALS 优先；aux 缺 id 时 fallback callId 带 `review:<runId>:` 前缀；`runId` 经 `legacy.tx.meta` 单条合并 payload 投影到 `tx.runId`，持久化 `editRound` 不重复存 runId；通知发送在 ALS 作用域之外。
- **inject / 通知标签**：tracker 在写入前根据 `user/message` 的实际 source 观察 `prompt`（evolution-review notice 非结果通知）、`notice`（`self-improvement review`）与真实用户消息 `userMessage`；写入时用当下快照；不建通知账本、不承诺触发轮 N。手动 `/evolution review`/`learn` 仍为普通用户消息来源，暂未单独标为“手动提示”（见 9.2）。
- **审批/重暂存/extract**：`apply`/`#proposalEvents` 各自只写一条合并 `legacy.tx.meta`；审批/重暂存/extract 设置 `appliedVia`；`tx.proposalId != null` 或带 `appliedVia` 的版本只显示来源标签、永不成组；`restage` 从 proposal meta 取原 provenance（经 `routes → runtime → SkillWriteService.restage`）并标 `restagedFrom`；extract step 1 的 proposal meta 带 provenance，step 2 自动批准沿用原轮次并标 `extracted`。
- **curator/merge**：curator `settlePlan` 附加 run provenance 并把 `runId` 传给 `home.apply`/propose；merge `withMergeRunId` 附加 merge provenance，`apply/propose` 都经 `withMergeRunId`；merge `openStage` 回退 runId 改为进程内序号 + 随机后缀，`runAuthoring` 把 claim 的 runId 传入 `openStage`；job 子会话仍只读无写入。
- **版本读取**：`VaultMemoryHome` 把 `editRound` 写入 legacy meta（transport runId 剥离）；`VaultHomeReader` 读出 `editRound`；`history.versionEntry` 派生 `{label, group}`；`routes.versionRows` 只对内容版本输出 `VersionRow.provenance = {label, groupKey?}`，groupKey 为每次响应的不透明 `gN`，**不新增下发 sessionId/turn**；既有 `VersionRow.runId` 字段保持原样（merge 等旧有字段，非本次新增；UI 不展示）。
- **UI（最小同轮可见性）**：`client/models/skills.ts` 的 `versionSegments` 仅把**连续、同 groupKey 且同 label、≥2 个内容版本**合成组（同轮中途事实变化时各路写入保留各自准确标签、不强行共用组头）；段 key/组头 id 用首行稳定的 `v`（`group:<first.v>`），不依赖每响应重编号的 `gN`，因此同组被其他写入分隔成多段时不会重复 key/id；`SkillDetail` 每组显示 `<h4>` 事实组头（如「本轮对话 · 可见 N 个正文版本」），组内逐版保留 vN/摘要/时间/比较/正文/回退；每版本显示来源标签（完整枚举见 `shared/contract.ts` / `models/skills.ts`，未知/缺目录回退「来源未记录」）；support 版本不加标签、不分组；旧/无法派生版本显示「来源未记录」；无默认折叠、无组级回退；帮助文案说明“按实际执行轮次，不合并跨轮继续、通知后或子代理的修改。较早版本没有来源记录。”；来源标签允许换行不溢出窄布局；全部新文案 8 语言（zh/en/ja/es/fr/de/ru/pt）。
- **测试**：`tests/domain/edit-round.test.ts`（纯派生/tracker/ALS）、`tests/domain/edit-round-write-paths.test.ts`（restage/extract）、`tests/rows/skill-authoring.test.ts`（direct/PTC/aux ALS、prompt/notice/mixed、cleanup、proposal approval）、`tests/platform/routes.test.ts`（opaque groupKey、标签、手动 tag-only、无 raw 泄漏）、`tests/review/review-service.test.ts`（aux ALS 仅包工具循环）、`tests/merge/authoring.test.ts` 与 `tests/curator/curator-service.test.ts`（run provenance）、`tests/client/skills-provenance.test.ts`（segments/本地化）。

### 9.2 尚未实现/已知边界（与文档差异，按实际为准）

- **不显示“第 N 轮触发”**：inject 触发轮 N 与 aux triggerTurn 未持久化；当前标签为 `复核提示生效`、`后台复核`，不写 N；不建 trigger 账本。
- **手动 `/evolution review`、`/evolution learn` 注入**：`platform/commands.ts` 仍以 `source:{kind:'user'}` 注入，未单独识别为手动复核提示；其生效轮如发生编辑会显示为普通本轮来源/不含复核标签。后续如要区分，按 v3 §2 用专用 source/最小映射补齐。
- **通知归因**：仅当写入前观察到实际 result notice（source form notice、summary `self-improvement review`）的 `user/message` 时标 `review-notice`/`this-turn-notice`；不持久化 notice→reviewRunId 关联，不显示原 review run。
- **子代理**：子会话有独立 session/header origin；tracker 尽可能读取 `session.header.origin === 'subagent'`；未单测真实 `session/event` 的 header 传递（纯 tracker 测试覆盖）。父会话 `parentSession` 未落库到 provenance。
- **旧 merge runId**：旧版本无 editRound，永不成组；新 merge 使用随机/唯一 runId；历史 `run_merge_*` 数据不用于分组。
- **完整 Phase 2 未做**：折叠、组级回退、晚批准跨组关联、父/子因果链、通知账本、计数/埋点门槛均后置；当前分组只对 API 返回的内容版本窗口（200）内连续段生效，组头写「可见 N 个正文版本」；support 不参与分组，历史列表行“历史 N 条”仍含 support（未改既有计数）。
- **真实宿主 UI 截图**：本地 lab overlay 宿主在本次验证环境启动受阻（模块加载长时间未就绪），未取得真实界面截图；已完成 TypeScript/client bundle 构建、API/客户端单元与集成测试；发布前需补一次真实宿主 UI 验收。
