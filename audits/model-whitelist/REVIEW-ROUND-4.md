# 模型白名单设计 v5 · 第四轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v5.md`，sha256 `d6999830b36d734c9f8dc93ec36ed5ad6d30fab3d316fa3d7db7c6c84ecf3754`；`COPY-DECK.md` sha256 `8864d7e14219fa717337999e43c3343753f74f551ae056f86a6fa6f1a17ff90b`；评审期间未改。
- 仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；设计基线 `0f1257a09`；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- 三位**全新上下文独立评审者**（未继承前三轮；中性提示；只读、各自只写报告）：
  - `reviews/round-4/R10-protocol.md`（协议/可落地性；Verdict **changes-required**：1 高 + 4 中 + 低）
  - `reviews/round-4/R11-architecture.md`（架构/长期最优；Verdict **changes-required**：1 高 + 2 中 + 低）
  - `reviews/round-4/R12-product.md`（产品/语义/发布；Verdict **changes-required**：1 高 + 4 中 + 15 低）
- 用户标准：长期最优、不屎山化；三位全新独立评审均 `pass`/`pass-with-nits`（无高/中阻塞）才算通过；否则回查修订升版并重拉全新评审，直到通过。

## 1. 结论

v5 主骨架继续被认可（单一快照、off→legacy 方向、aux 入口、写门分层、completed-only、前台定义、复核页/Section 单一优先级、三组面板、承诺口径、8 语动态 key 等）；但第四轮发现 **真正实锤的 curator 旁路**（condense 不经 CuratorService）与 **开启主流程自相矛盾**（off 状态永远不是 on 却要求 state==='on' 才能开启），以及测试/状态/诊断/文案闭环问题；全部阻塞。v6 逐项修复（见下），然后重拉第五轮全新独立评审。

## 2. 高/中阻塞问题与 v6 裁决

| # | 严重度 | 发现（来源） | 回查/判断 | v6 修复 |
|---|---|---|---|---|
| 1 | **高** | R10-H1/R11-H1：`/evolution condense` 不经 `CuratorService`，`commands.ts:402-428` 直接 `createCuratorModelPort` → `model.complete` → `write.execute({action:'update'})`；`nominationGate` 管不到；白名单 on+治理模型不在名单仍会调模型改写 SKILL.md；v5 的“全部模型步骤已覆盖”声明被推翻 | 实锤（`commands.ts:402-428`、`curator-model.ts:14-25`、`domain/curator/service.ts:379-390`） | **把 condense 收进 domain `CuratorService.condense`**（或同域 use case）：`commands.ts` 只取 `evolutionCurator` 调 `condense`；domain 内先查 model 存在（保持 NOT_IMPLEMENTED 优先）→ 同一 `governanceGate` → 拒绝则 `skipped/MODEL_WHITELIST`、不调模型、不写、返回白话 message；允许才 `model.complete(input, gate.route)`→写回；`commands.ts` 不再直接建端口/调模型/写；platform 不 import domain；G0-11 增 condense 真实命令路径（名单外/空/非法/readError：model 调用 0 次、无写入、输出跳过文案） |
| 2 | **高** | R12-H1：`readWhitelist` 在 mode=false 永远返回 `state:'off'`，而启用守卫要求 `snapshot.state==='on'`；关闭→开启主流程永远命中“空/非法”提示，无法开启；`COPY-DECK:80` 又把 state 非 on 等同为空/非法 | 实锤（v5:91,93,157,250；COPY-DECK:80） | 新增 domain 纯函数 **`evaluateEnable(snapshot): {ok:true}|{ok:false, reason:'read-error'|'invalid'|'empty'}`**：`readError`→read-error；`invalidCount>0`→invalid；`count===0`→empty；否则 ok（不看 state；mode 关+合法非空可开启）。view 暴露 `enable`；Section 只用 `enable`；按 read-error/invalid/empty 分别 alert；补“off+合法非空→开启成功”“off+空/坏条目/readError 阻止”测试 |
| 3 | **高** | R10-M3：`deny 早于 approval/confirm` 非无条件：rc5 pre-execute waterfall 先到先得，前序 listener 可返回 `ask` 且不调 `next()`；默认注册顺序下 evolution deny 可能不执行，审批后写入放行 | 实锤（`pipeline.ts:312-320`；`hooks-claude-code` 先例；`auto-review/index.ts:745-785` 用 `{prepend:true}`） | `ctx.on('tools/pre-execute', handler, { prepend: true })`（必须带 prepend；平台不支持/注册失败→诊断 attach-failed+throw，runtime apply 失败）；G0-3 加“前置 ask listener”回归：evolution 仍先 deny、ask/approval/body 均不执行；I4 表述改为“prepend 生效时早于其它 ask/approval/confirm” |
| 4 | 中 | R11-M1/R10-M1：`llm.status='skipped'` 未进 `report.ts:100` 联合（只有 off/ran/unavailable）；`service.ts:412`/`status()` 不认；`client/models/curator.ts:36-50` 丢弃 `llm`；`Curator.tsx`/命令只显示 message；工作台/命令看不到跳过原因 | 实锤 | `report.ts` 联合加 `'skipped'`；`#nominate`/`condense` 返回 skipped/MODEL_WHITELIST；`run()`/`status()` 接受；`CuratorRunResult` 保留 `llm`；`normalizeCuratorRun` 保留 `llm`；`ResultCard`/命令显示白话 `message`；新增 COPY-DECK key（`自动整理已跳过模型挑选：负责挑选的模型（{route}）不在白名单或名单无效。` 等）+8 语+静态 key 测试；G0-11 自动/手动 run/工作台/condense 四路径断言报告+可见文案；`report.ts`/`run.ts`/`client/models/curator.ts`/`Curator.tsx`/`commands.ts` 入文件清单 |
| 5 | 中 | R11-M2/R10-M2：`nominationGate(route)` 的 route 来源未定义；`platform/curator-model.ts` 在 `complete` 内读 config 并内联默认（`:19-22`），rows 和 commands 各建端口；gate 判定与调用可能不同路由；`model===undefined` 应先于 gate 保持 NEEDS_LIVE_SESSION 优先 | 实锤 | `platform/curator-model.ts` 导出唯一 **`readGovernanceRoute(config): ModelRoute`**（唯一默认字面值）；`createCuratorModelPort(config, llm, route?)` 用传入 route 或 helper；gate 改为**零参** `governanceGate(): {allowed:boolean; route: ModelRoute; reason?: string}`（rows 注入，调 domain `evaluateGovernanceRoute(readWhitelist(config), route)`；reason 来自 snapshot）；`#nominate`/`condense` 先判 `model===undefined` → 现有 NEEDS_LIVE_SESSION/NOT_IMPLEMENTED；再 `gate()`；允许则**同一次解析的 route** 传 `model.complete(input, route)`（port 不再二次读 config）；拒绝用 gate.route/reason 记诊断/返回 skipped；缺省无 gate→allow 兼容旧测试（port 内 helper 解析）；G0-11 断言默认字面量只在 helper、检查 route==调用 route、无 gate 兼容 |
| 6 | 中 | R10-M4：`deliverCompletedTurn` 的 `review.settings()` 抛错未定义；若先读 settings 再判 off，读失败时 off 也不 legacy；on+抛错是 skip 还是抛未写。aux 同样先读 settings 再判 off | 实锤（`resolveReviewSettings` 不 catch；`liveConfigPort.entries()` 可抛） | **先 `readWhitelist`（自捕获）**：off → 直接 legacy 既有 turnEnd/aux 旧行为，**不读 review.settings**；非 off → 再 try `review.settings()`（抛错→`config-invalid` skip+诊断；auto 不调 turnEnd，aux 加 ack(false)、不调 LLM/不通知）；aux 入口同序（snapshot off→旧行为，不读 settings；非 off→try settings+snapshot，抛错 skip+ack false+diag）；§3.2/§3.7 矩阵/测试补 off+settings 抛错、on+settings 抛错、aux 两分支 |
| 7 | 中 | R12-M1：readError/非布尔 mode 被误报为“白名单模式已开启”；`whitelistView` 无 readError；readError 时建议“打开选择模型重新保存”不适用；模式关+坏条目实际是 state off+invalidCount>0，不是 on-invalid；COPY 条件表错 | 实锤（v5:90,164-168；COPY-DECK:39-40,80,101-102） | `whitelistView` 增 **`readError: boolean`** 与 **`enable`**；`readWhitelist` readError→state on-invalid+readError:true；ReviewPage/Section 优先级 **0 readError**：`无法读取模型白名单配置：自动复核不会运行，模型通过插件写入也会被拒绝。请重试或检查配置服务。`（不断言“已开启”，不建议修名单）；模式关+坏条目：state off+invalidCount>0→中性提示 `白名单模式已关闭。模型白名单配置无效，开启前请打开选择模型重新保存。`；条件表/测试改对；readError 开启阻止 alert `无法读取模型白名单配置，暂时不能开启；请重试或检查配置服务。` |
| 8 | 中 | R12-M2：运行位置“取消修改”未闭环：改回已保存值时 Save 隐藏但 drafts 仍保留；`reviewModeDraft` 未定义计算；按提示改回原值仍被永久挡；无入口清 draft | 实锤（`SettingsField.tsx:58-63`；`settings-ops.ts`） | 定义 **`reviewModeDraft = drafts['reviewMode'] !== undefined && drafts['reviewMode'] !== 实际已保存值`**；`onDraft` 等值时清 draft；`saveReviewModeAction` 被拒时清 draft；Section 在有 `reviewModeDraft` 时提供「恢复已保存值」按钮（清草稿）；面板 dirty 时改运行位置提示改 `先保存或取消模型选择，再修改运行位置。`；busy 专用提示 `正在保存，请稍候。`；测试“改回等值后 draft/阻止消失” |
| 9 | 中 | R12-M3：诊断 `detail` 只能 string（`domain/policy/ports.ts:26-33`、`routes.ts:80`），v5 却传对象并按 `detail.reason` 分支；无序列化/解析约定；`DoctorRecordRow` 无 plain 字段；`Diagnostics.tsx:116` 只显示原始 detail；tool-denied 传对象不可编译 | 实锤 | 写死：所有白名单诊断 `detail = JSON.stringify(紧凑结构)`，**序列化前**结构化截断 `models`（≤80 字符）与字段，保持 JSON 可解析；`record` 仍只收 string；client `plainWhitelistDiagnostic(area, code, detail)` 用 `try JSON.parse`（失败回退 raw），返回 `{plain, raw}`；`Diagnostics.tsx` 表格显示白话主行（识别成功时）+ 原文 detail 折叠/次行（始终保留 raw）；未知 code 原样；不新增 DTO 字段（若 G0 证明需扩类型再升版）；诊断页显式提示“仅本次运行期间保留，重启清空”；聚合口径不变；G0-12/G0-15 + 单测坏 JSON/超长/缺字段 |
| 10 | 中 | R12-M4：模型可见拒绝错误只定稿 2 类；model-unknown/config-invalid/empty-list 是带 `...` 草稿、两原因合并、无 readError；与“必须含 route/路径/tool/action/do not retry”不符 | 实锤（COPY-DECK:124-129） | COPY-DECK §5 补全**逐字英文模板**覆盖：`not-allowed`、`model-unknown`、`empty-list`、`config-invalid`、`read-error` ×（memory、skill_manage 带 action）全部含 `[PROTECTED]`、`Settings → Capability evolution (能力进化) → 会话回顾 → 白名单模式`、tool/action、模型（或 unknown）、`do not retry`；无 `...`；快照测试每个 reason×tool；reason 集合更新为 `not-allowed|model-unknown|empty-list|config-invalid|read-error`，diagnostic/plain 同步；config-invalid vs read-error 文案分开 |
| 11 | 中/低 | R11-L1/L3/L4/L5：auto-delivery 注入面未列全（`get('agents')`/`agent.inject`/`noticeEvent`/`ackDelivery` 不能进 domain）；`whitelistView` 的 reviewMode 应取同一次 `review.view()` 的 `v.mode`；四类场景实列五项；route 归一化/大小写/空串回退未定义 | 实锤/合理 | 明列 `auto-delivery` deps：`{review, auxQueue, diagnostics, now, isForeground, readWhitelist, injectNotice, ackDelivery?}`，rows 注入 `injectNotice`（内部用 `agent.inject`/noticeEvent）与 `agents` 获取在 rows；`whitelistView` 在 rows/review 的 `view()` 内用**同一次 review view 的 `mode`**（不再单读 settings）；配置场景统一为**五类**并测试同名（off/on/on-empty/on-invalid+readError/absent→off）；定义 `routeKey(provider,model)=trim(provider)+'\0'+trim(model)`（大小写敏感；展示名不参与）；治理路由 trim/空串回退与 `readGovernanceRoute` 现有行为一致（G0-11） |
| 12 | 中/低 | R12 低项：通过插件/通过插件工具字面不一致；更多说明未提 shell/run_code/直接改 DB；8 语约 75 条非 55–65 且无精确清单；`白名单名单` 错字/格式无效 vs 配置无效；加载中分组两说；全失败+空 groups 误诊；被挡提示/ busy 文案；on-empty+空原值+草稿下恢复默认；重置确认焦点；前台会话 vs 当前会话（调试）易混；发布未写 registry 新装/新版本号/不与 0.78 混装/真实模型可判定断言；390 chips 长名；诊断不持久可见提示；attach-failed 文案；not-foreground 诊断技术/刷屏 | 实锤/建议 | COPY-DECK v6 统一「通过插件工具」；更多说明补 `通过命令行或文件工具直接改磁盘文件、改数据库，或者外部同步导入，不在本拦截范围`；8 语改 `约 70–80 条，以本文件逐条 key 为准`并去重键名；统一用「配置无效」，修错字；三组分组文案与加载态一致；有 failures 时先显示 failures 并说「暂时没有可新增的模型；已保存的仍保留」，不显示“没有可选模型”误诊；busy/被挡提示补齐；on-empty+空保存+草稿：恢复默认仅在 `mode on` 或有已保存项/有草稿时按规则确认/禁用并说明；重置确认默认焦点 `取消`；前台文案加“正在和你对话的这层会话，不含子代理和后台任务”；发布补 registry 新装+新版本号+不与 0.78 混装+真实模型可判定断言；chips `min-width:0/overflow-wrap:anywhere/最多前3` 防 390 溢出；诊断页显示“本次运行期间保留，重启清空”；attach-failed 文案 `白名单写入保护未能启动；为避免无保护运行，相关功能未启动。请重启或查看诊断。`；`not-foreground` 不写诊断（见 #13），不再有技术诊断文案 |
| 13 | 低 | R10 低：`not-foreground` 每轮写诊断挤爆 200 条；`skill_manage` 只读 action 集需穷举断言；`detail.action` 缺失时 `技能写操作（）`；v5 引用 `commands.ts:402-406` 随 H1 改 | 实锤/建议 | **`not-foreground` 不记诊断**（例行不适用；矩阵/测试断言无诊断；reason 枚举/plain 映射删除）；G0-3 穷举真实 `SKILL_ACTIONS` 14 个（3 只读/11 写）断言；toolText 缺 action→`技能写操作（未指定动作）`；源码引用改为 condense 新 domain 落点/`commands.ts` 薄壳 |
| 14 | 低 | R11-L2/L6/L7/L8：预算比设计更宽裕（review.ts 1422 起、加接线约 1438–1448）；`createReviewPorts` 98、`SettingsPage` 80 别涨；`attachModelPolicyGate` 正确 | 合理 | rows 目标更新为 **≤1450**（实测余量更大；AST 实测）；`SettingsPage` 目标保持 ≤80（逻辑进 controller/actions）；`createReviewPorts` ≤100；常量/arith 自洽；G0-10 |

**高/中结论**：R10 1 高、R11 1 高、R12 1 高（合并去重 3 项高：#1 condense 旁路、#2 开启主流程、#3 prepend 顺序）；中项全部采纳；无高/中驳回。

## 3. 回查/取舍

- 实锤核对：`commands.ts:402-428` condense 直接建端口/调模型/写回；`curator-model.ts:14-25` 在 complete 内读配置；`service.ts:379-390` `#nominate` 仅 run 调用；`report.ts:100` 无 skipped；`pipeline.ts:312-320` waterfall 顺序 + auto-review `prepend:true` 先例；`resolveReviewSettings` 不 catch；`liveConfigPort.entries()` 可抛；`SettingsField.tsx:58-63`/`settings-ops` draft 行为；`domain/policy/ports.ts:26-33` detail 为 string；`Diagnostics.tsx:116` 只显示 raw；`readWhitelist` mode=false→off（v5:91）与启用要求 on（v5:157）确实互斥。
- **condense**：采用 R10/R11 推荐的 A（收进 domain `CuratorService.condense`），不采用 B（platform 组 gate）——保持“所有模型挑选/改写步骤经同一 service+#gate”，commands 薄壳、platform 不 import domain；G0-11 真实命令路径四用例。
- **prepend**：采用 `{prepend:true}`；若 G0-3 证明 rc5 `ctx.on` 不接受第三参或与其它前置 listener 冲突，attach 必须失败显式（诊断+throw），不得降级为“deny 晚于 ask”继续声称 I4；届时升版。
- **`review.settings()` 读取顺序**：off 先判（readWhitelist 自捕获）→ 不读 settings；非 off 再读 settings，抛错→skip/config-invalid；aux 同序；与“off 完全旧行为”一致。
- **`not-foreground` 不记诊断**：避免子代理/job 每轮刷 200 条；文档/更多说明说明不触发；测试断言。
- **前台定义**：保留 R9 后的 `origin!=='subagent' && !isJobChildSession`；side/rewind 视为前台；COPY 加“正在和你对话的这层会话，不含子代理和后台任务”，与运行位置「当前会话（调试）」区分；写门仍覆盖所有会话。
- **C2/V1、lastSkip 砍、配置所有权、文件边界**：维持 v5；R10/R11/R12 均认可或未反对。
- **G0 预算**：rows 目标 ≤1450（R11 实测可达 1438–1448）；`SettingsPage` 保持 ≤80（逻辑进 controller/actions）；`createReviewPorts` 98/100。

## 4. v6 变更摘要

1. condense 迁入 domain `CuratorService.condense`；commands 薄壳；`#nominate`/condense 共用零参 `governanceGate`；`readGovernanceRoute` 唯一默认；model 缺失先于 gate；`complete(input, route)` 同路由；G0-11 四路径+condense 五场景。
2. `llm.status='skipped'` 类型/报告/客户端/命令/工作台可见；`report.ts`/`run.ts`/`client/models/curator.ts`/`Curator.tsx` 入清单；COPY-DECK 文案+8 语+静态 key。
3. `evaluateEnable(snapshot)` + view `enable`; off+合法非空可开启；readError/invalid/empty 分开提示/测试。
4. `prepend:true` + 前置 ask 回归；不支持/失败 attach-failed+throw。
5. `readWhitelist` 先于 settings；off legacy 不读 settings；非 off settings 抛错→config-invalid skip；aux 同序。
6. `whitelistView` 加 `readError`/`enable`；ReviewPage/Section 优先级 0 readError；模式关坏条目中性；条件表修正。
7. `reviewModeDraft` 定义/等值清 draft/被拒清 draft/恢复已保存值按钮/提示文案。
8. 诊断 detail JSON string、序列化前截断、client parse 回退、白话+原文双行、不持久提示。
9. 拒绝错误 5 reason × 2 tool 完整逐字模板；`read-error` reason；快照测试。
10. auto-delivery deps 明列/rows 注入；view reviewMode 同次 `v.mode`；五类配置场景；`routeKey`；rows 目标 ≤1450；SettingsPage ≤80；createReviewPorts ≤100。
11. COPY-DECK v6：通过插件工具统一、更多说明 shell/DB/外部同步、8 语 ~70–80 条/精确 key、错字/格式统一、加载/失败/空态、busy/被挡、on-empty 重置、焦点、前台解释、发布断言、390 chips、诊断不持久、attach-failed、not-foreground 不记诊断等。
12. 测试/G0：condense 五场景、prepend ask、settings 抛错两分支、evaluateEnable off+合法、readError view/文案/开启、reviewModeDraft 等值、诊断坏 JSON/截断、错误模板快照、not-foreground 无诊断、SKILL_ACTIONS 穷举、动态 8 语 key；G0-11 扩 condense；G0-3 扩 prepend/ask。

## 5. 仍需注意/未验证

- G0-1..G0-15 全未真机；`ctx.on` 第三参 prepend 支持、`complete(input,route)` 端口签名、`llm.status='skipped'` 报告/UI 兼容、condense domain 化、宽松 schema、ALS/projection、`remote.models` fresh profile、预算 AST 均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式不半途终止；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 非前台（不记诊断）。
- 真实模型/桌面/8 语母语/390/800/暗色/读屏未验；发布需真实模型证据或明示未验。
- v6 待第五轮全新独立评审；通过前不进入实现。

## 6. 归档

- 报告：`reviews/round-4/R10-protocol.md`、`R11-architecture.md`、`R12-product.md`；本文件 `REVIEW-ROUND-4.md`。
- v5 冻结 `MODEL-WHITELIST-DESIGN.v5.md`；v6 写入 `MODEL-WHITELIST-DESIGN.md`；`COPY-DECK.md` v6。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
