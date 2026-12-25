# 模型白名单设计 v6 · 第五轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v6.md`，sha256 `1affa4063702cf206450156191c44f8ec72f64bceae302c418eff69f0e5b0d16`；`COPY-DECK.md` sha256 `09e3cab37f7c3a02f63b040b8d043da8be34b7b76e5369d20194d632b2760ad3`；评审期间未改。
- 仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；设计基线 `0f1257a09`；rc5 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- 三位**全新上下文独立评审者**（未继承前四轮；中性提示；只读、各自只写报告）：
  - `reviews/round-5/R13-protocol.md`（0 高 / 5 中 / 6 低；Verdict **changes-required**）
  - `reviews/round-5/R14-architecture.md`（0 高 / 5 中 / 7 低；Verdict **changes-required**）
  - `reviews/round-5/R15-product.md`（0 高 / 4 中 / 13 低；Verdict **changes-required**）
- 结论：v6 无高严重度、无架构推倒；但全部评审仍未通过（中阻塞共 14 项，合并约 10 个议题）；v7 全部修复，然后重拉第六轮全新评审。

## 1. 中阻塞问题与 v7 裁决

| # | 严重度 | 发现（来源） | 回查/判断 | v7 修复 |
|---|---|---|---|---|
| 1 | 中 | R13-M2/R14-M1/R15-M1：readError 与 `review.settings()` 同源；`config.get` 全键故障时 auto/aux 先读 settings 变 config-invalid；`view()` 首行 settings 抛错导致 readError view/UI 不可达；readError 下 Section 仍显示空“未选择模型”、可选/保存 `[]`、开关方向不明 | 实锤（`liveConfigPort.get` 全键抛；`service.ts:51-86,224-225,588`；`rows/review.ts:119`） | `snapshot.readError` 优先：auto/aux **先 readWhitelist**，readError 直接 skip `read-error`（不读 settings、不调 turnEnd/LLM；aux ack false+诊断）；off 只“不预读 settings”，legacy 自身读取/失败/原有诊断保留并如实写；非 off+可读才 try settings，抛错按 `whitelistFailureReason`（readError→read-error，else config-invalid）；`ReviewService.view()` 总可渲染（`safeReviewView` 降级），rows 包 readWhitelist；**readError 终态**：Section 隐藏开关值/摘要/选择模型/保存/恢复默认，只显示优先级 0 文案+`重试`；开关禁用；ReviewPage 同优先级 0；面板已开遇 readError 冻结勾选/保存/开关/运行位置，只允许关闭/取消（不写）或重试；不写 []；G0-12 用全键抛错 ConfigPort 走真实 rows/view；mode on/off × readError、面板打开后 readError、重试恢复测试 |
| 2 | 中 | R13-M1/R14-M2：`rows/curator` 始终传惰性 model 包装器，`model===undefined` 生产不成立；无 llm 时 gate 先跑会误报 skipped，condense NOT_IMPLEMENTED 退化；condense 若 gate 先于 readDoc 会把不存在技能说成跳过 | 实锤（`rows/curator.ts:38-44`、`commands.ts:405-406`、`service.ts:286-290`） | `CuratorModelPort.available(): boolean`（rows 包装器按 live port 判定）；`#nominate`/`condense` 先 `model===undefined || !model.available()` → 现有 NEEDS_LIVE_SESSION/NOT_IMPLEMENTED（gate 前）；condense 顺序 available→readDoc(`SKILL_NOT_FOUND`)→gate→model；G0-11 走真实 rows；无 llm+白名单 on 不误报 skipped |
| 3 | 中 | R14-M4：`governanceGate` 可缺省=allow-all、`complete(input,route?)` 可选回退、merge-aux 隐式 helper；漏注 gate 即静默绕过，安全门 fail-open 后门；`ModelRoute` 在 domain 而 platform helper 返回它违 platform 不 import domain | 实锤（`merge-aux.ts:19-31`、`rows/curator.ts`、`curator-model.ts`、结构规则） | `ModelRoute` 移 `shared/model-whitelist.ts`（~8–12 行；platform 可 import shared）；`readGovernanceRoute(config)` 唯一运行期解析；`createCuratorModelPort(config,llm)` 返回 `{available(), complete(input, route:ModelRoute)}` route **必填**；`CuratorService.governanceGate` **必填**、缺 gate 构造即抛/测试显式 allow-all stub；merge-aux 显式 `readGovernanceRoute` 传 route（只读；列入文件清单）；缺 gate/缺 route 不放行测试；运行期默认字面量只由 helper 解析（config-schema 同值声明由测试锁定，不声称全仓仅一处） |
| 4 | 中 | R13-M5/R14-M3：skipped 无可见载体：report.llm 无 message、summaryOf 不含、normalizeCuratorRun 丢 llm、normalizeCurator 不读 report、ResultCard 不显示 message；自动 tick 无展示路径；R15-M4 condense 复用“自动整理已跳过模型挑选”语义错位 | 实锤（`report.ts:100`、`service.ts:392-393,414`、`run.ts:249-251`、`client/models/curator.ts:36-52`、`Curator.tsx`、`commands.ts:145-153`） | `report.llm` 增 `message?`/`code?`；skipped 时写 `llm.message` 并入 `run().message`/`summaryOf`；`normalizeCuratorRun`/`normalizeCurator` 保留并读最新 report.llm.message；ResultCard/工作台“上次结果”/`curator report`/命令输出显示；自动 tick 经 report 可见（`status()` 不声称含 typed llm）；文案区分：nominate/run→`自动整理已跳过模型挑选：…`；condense→`已跳过技能改写：…技能内容未改动，未写回…`；诊断 `{op:'nominate'|'condense',route,reason}`；G0-11 自动 tick 端到端 |
| 5 | 中 | R14-M5/R13-L1：prepend 只排在已注册 listener 前；后注册 prepend ask 顺序不保证；旧宿主静默忽略第三参无法检测；attach-failed 局部诊断随 runtime 失败消失、COPY“查看诊断”不可执行 | 实锤（`pipeline.ts:312-320`、auto-review 先例、`rows/runtime.ts:142-148`） | I4 精确化：prepend 保证相对已注册非-prepend listener 与平台 approval 先 deny；多 prepend/加载顺序依赖，auto-review 先 next 兼容；最低宿主 rc5；G0-3 测两注册顺序/后注册 prepend ask/dispose；attach-failed 除诊断外把白话放进抛出 Error（Loader/日志可见：`白名单写入保护未能启动；为避免无保护运行，相关功能未启动。请重启或查看启动错误日志。`），不依赖局部诊断；runtime.apply-failed 保留 |
| 6 | 中 | R13-M3：off “不读 settings”不成立：turnEnd/run/aux notice 自身读 settings；off+settings 抛错是选择性桩，全键故障是 readError | 实锤（`service.ts:335,536`、`aux-delivery.ts:52`、`rows/review.ts:221-224`） | 措辞改为：off **不预读** settings、不记白名单诊断；legacy 自身读取/失败/原有 `auto-review-delivery-failed` 保留，与 0.78 一致；全键故障在 readWhitelist 即 readError，不 legacy；矩阵/测试写清 |
| 7 | 中 | R15-M2：开关“已开启→关闭”分支未写死：on-empty/on-invalid 时 `enable.ok=false` 会把关闭当开启拦下 | 实锤（v6:242-243） | 先看 `view.state`：readError→禁用；`state!=='off'`（on/on-empty/on-invalid）→ **直接关闭** `set mode=false`（不查 enable/名单/inject，仅 busy 阻止；dirty 面板也不阻止关闭，只写 mode=false 不动名单/草稿/运行位置）；仅 `state==='off'` off→on 才查 enable/dirty/reviewModeDraft/inject；COPY-DECK 增关闭行与测试 on-empty/on-invalid→off、dirty→off |
| 8 | 中 | R15-M3：skip 诊断 `models/allowed` 语义含糊；把 `{models}` 用于本轮模型和名单外模型会错归名单内强模型 | 实锤（v5:114 vs v6:175） | `review.model-whitelist-skip` detail 改 `{reason, roundModels, whitelist, disallowed}`；`roundModels`=本轮所有 assistant 路由、`whitelist`=快照名单、`disallowed`=差集；not-allowed 白话只列 `disallowed`：`本轮使用了名单外的模型（{disallowed}；本轮模型：{roundModels}）`；单弱/混合/空/读错快照测试；截断≤80 |
| 9 | 中 | R15-L 及 R13/R14 低：`通过插件工具` 未统一；设计稿与 COPY 状态句不一致；更多说明“工作台不受影响”与“手动整理也跳过”矛盾；加载中“暂时无法核对”两说；整体失败+空 groups 误诊；恢复默认 dirty/空/草稿/焦点/失败文案；`reviewModeDraft` 生效值来源；on-empty 关闭；默认治理路由 fresh 目录可见性；condense 类型化契约；ctx.effect disposer；typo | 实锤/合理 | v7/COPY v7 全部修正：统一「通过插件工具」；设计/COPY 优先级 3/4 与关闭句逐字一致；更多说明改写；加载中不标不可用/失败后标；整体失败不显示空 groups；恢复默认 `dirty` 禁用提示+非空确认默认焦点取消+空/草稿/模式规则+安全顺序/失败文案；`reviewModeDraft` 取同次 `whitelistView.reviewMode`；condense 专用文案；`CondenseWritePort`/`CondenseResult`；`ctx.effect` 返回 disposer；G0-11 验默认治理路由在 fresh 目录可勾选（否则文档说明手工加入/选择，不假设可点选） |
| 10 | 中/低 | R13-L3：`evaluateEnable` 对“mode 非布尔+合法非空”可能 invalidCount=0→ok；R14-L2/L5/L6；R15-L2/L13 | 实锤/建议 | `evaluateEnable`：readError→read-error；`state==='on-invalid'||invalidCount>0`→invalid；count===0→empty；否则 ok；`ModelRoute` shared；`readWhitelist(reader)` 统一；`merge-aux` 显式 route 入清单；`complete(input,route)` 必填；G0-11 断言修正；预算/文案；G0-12 全键抛错；G0-13/14/15 |

**结论**：第五轮 0 高；14 项中阻塞均为落地/展示/状态/文案闭环问题，全部采纳；无中项驳回；主线 C′ 保持不变。

## 2. 关键取舍说明

- **gate 必填 / route 必填 / ModelRoute 放 shared**：安全门不得有缺省 allow；平台返回类型不再依赖 domain；merge-aux 只读调用显式传 route，不构成绕过；G0-11 验证。
- **condense 顺序**：available→SKILL_NOT_FOUND→gate；不存在的技能不被误报“白名单跳过”；无 llm 先 NOT_IMPLEMENTED；gate 拒绝不读/不写；dry-run 也不调。
- **readError 终态**：无法判断 mode/名单时开关禁用、Section 只重试；不写 []；面板已开遇错冻结只允许关闭/取消/重试；全键抛错真实 ConfigPort 走 rows/view 断言。
- **off 语义如实**：不预读，但 legacy 自身读取/失败/原有诊断保留；不声称 off 完全不读 settings。
- **prepend 边界**：不声称跨所有扩展绝对第一；rc5 最低版本 + G0-3 两注册顺序/后注册 prepend ask 回归；失败显式启动错误。
- **自动 tick skipped 可见**：report.llm.message 为唯一载体，经 normalizeCurator/工作台“上次结果”/`curator report` 呈现；`status()` 不声称含 typed llm。
- **加载/失败/恢复默认**：加载中不误标不可用；整体失败不显示“请先配置提供方”；恢复默认 dirty 时禁用；确认默认焦点取消；安全顺序不依赖原子。
- **前台定义、文件/shell/外部同步边界、lastSkip 砍、C2 冻结/V1 桶**：维持，评审均认可。

## 3. v7 变更摘要

1. readError 全链路（快照优先、auto/aux 先判、safe view、UI 终态冻结/重试、真实 rows/view G0-12）。
2. `CuratorModelPort.available()`；#nominate/condense 先 available/readDoc 再 gate；condense 收进 service、写端口/结果类型分离、专用文案。
3. `ModelRoute` 入 shared；`readGovernanceRoute` 唯一解析；`governanceGate` 必填；`complete(input,route)` 必填；merge-aux 显式 route。
4. skipped `llm.message`/report/run.message/summaryOf/normalize/ResultCard/工作台/命令/诊断全链路；自动 tick 可见。
5. prepend 边界精确/最低 rc5/G0-3；attach-failed 走抛出 Error/启动日志。
6. off 不预读 settings、legacy 自身读取/诊断保留；全键故障=readError。
7. 开关方向分流（state≠off 直接关；readError 禁用）；readError 隐藏字段/面板冻结。
8. skip detail `{reason,roundModels,whitelist,disallowed}`；not-allowed 只列 disallowed。
9. `evaluateEnable` 修非布尔 mode；README/COPY 统一「通过插件工具」；加载/失败/空 groups/恢复默认/焦点/`reviewModeDraft`/390/诊断不持久/默认治理路由可见性。
10. G0-11 真实 rows/五路径/无 llm/gate 必填/route 同一次/merge-aux/默认 route/fresh 目录；G0-12 全键抛错/降级；G0-3 prepend 顺序/attach 可观察；G0-13/14/15；COPY v7；体积/预算表不变。

## 4. 仍需注意/未验证

- G0-1..G0-15 全未真机；prepend 多 listener/后注册 ask、readError 全键/降级 view、available/condense/skipped 报告、gate/route 强制、宽松 schema、ALS/projection、`remote.models` fresh profile、预算 AST 均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式不半途终止；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 不触发不记诊断；prepend 多注册顺序（最低 rc5）。
- 真实模型/桌面/8 语母语/390/800/暗色/读屏未验；发布需真实模型证据或明示未验；`lastSkip` 已砍；文案以 COPY-DECK v7 为准。
- v7 待第六轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-5/R13-protocol.md`、`R14-architecture.md`、`R15-product.md`；本文件 `REVIEW-ROUND-5.md`。
- v6 冻结 `MODEL-WHITELIST-DESIGN.v6.md`（`1affa406…`）；v7 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v7.md`）；`COPY-DECK.md` v7。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
