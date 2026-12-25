# 模型白名单设计 v15 · 第十四轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v15.md` sha256 `ecfe3e5c6539f6784471044be7106d76657ab69f19de5efcf67a759c09a3b7c6`；`COPY-DECK.md` sha256 `3deec32b8e93cd3e9ba59e70e5e84d15ad70a7eb48ec19860b33a26bffa522cf`；评审期间未改。
- 仓库 HEAD `7befffaa3`；rc5 `42235f12`。
- 三位全新独立评审者：`reviews/round-14/R40-protocol.md`（0 高/2 中/5 低需验证）、`R41-architecture.md`（**1 高**/4 中/低）、`R42-product.md`（0 高/2 中/12 低）；均 **changes-required**。
- 结论：v15 的方向/大部分修复被认可；剩余：ALS 实例所有者、platform 预算、现有 `sessionAudited` 范围漏入自动触发条件（高）、`sweepDeadSessions` 归属、真实调用点仍写 `readWhitelist(config)`、domain 文件/签名清单、inactive 未入 viewStatus/冻结谓词且漏“路由未注册”路径。v16 全部修复后重拉第十五轮。

## 1. 高/中阻塞与 v16 裁决

| # | 严重度 | 发现（来源） | 回查/判断 | v16 修复 |
|---|---|---|---|---|
| 1 | **高** | R41-H1：交付漏了现有 `sessionAudited`/`sessionScoped`：`rows/review.ts:175` 在归一/累加前 `if(!sessionAudited) return`；`tool-events.ts:315-335` 在 sessionScoped:true 下要求 chat preset 暴露 memory/skill_manage 等工具；v15 的 evaluateDelivery/deliver deps 无 `audited`，chat preset 强轮静默不触发，与文案“只在前台”不符 | 实锤 | **保留现有会话审计范围（不改 `sessionScoped`）**并写进 I2/矩阵/G0-14/更多说明：routeTracker 仍在 `sessionAudited` 早退前 observe，但不触发/不记诊断/不调 turnEnd；`evaluateDelivery` 增 `audited`：off→foreground→**audited!==true→skip not-audited（静默，无诊断）**→disabled→inject…；auto-delivery 前台后判 audited false→静默 return；G0-14 覆盖 audited×foreground×on/off；COPY 更多说明加“自动复核沿用现有会话审计范围（仅已启用且工具面符合的会话）；未审计不触发/不记诊断” |
| 2 | 中 | R40-M1：ALS `context.ts` 无路径/所有者；platform 不得 import domain，写门与 `ReviewService.run` 若各建一份 ALS，aux pinned/UNKNOWN 静默退化 | 实锤（全仓 domain 0 platform import） | **`domain/review/context.ts`（新 15–20 行；零 platform import）** 导出 `runWithReviewModel/currentReviewModel/UNKNOWN`；`ReviewService.run` 写；**`rows/runtime` 从该文件 import 并注入 `attachModelPolicyGate` deps**；platform 不 import domain；G0-4 加“同一 ALS 实例/无上下文 undefined/UNKNOWN 仅 aux 无 pinned” |
| 3 | 中 | R40-M2/R41-M3：platform 预算不一致（view-safe 30–45 vs 12–20；routes −9 漏计；阈值/预案未写死）；rows 增 +46–73（review.ts 140→1478） | 实锤/复算 | **view-safe 统一定为 24–32 行**（feedback 12 迁入+四态 report 包装）；routes 净 −9；platform：model-policy 35–50 + view-safe 24–32 − routes 9 + curator-model 15–25 + merge-aux 5–8 + review-aux 3–6 − commands 22 + config-schema 2–4 = **+53–94 → 3944–3985 ≤4000**（余 15）；**触发预案：>3985 先把 feedbackViewOf try 并入 routes 侧、view-safe 只留 report 包装（省 ~8–10 行）重跑 AST；仍 >4000 停下 DCR**；rows ≈1395+46–73=**1441–1468**（review.ts=140→1478，先迁 runDeep 14）；目标 ≤1470/硬 1500；G0-10 真 AST |
| 4 | 中 | R41-M1/R40-L4：`sweepDeadSessions`（`get('agents')` 周期清理，`rows/review.ts:180-181`）在 deps/G0-13 消失；condense 迁 `rows/curator` 后依赖 curator 行可用（现命令直接取 llm；`SERVICE_NAMES` 不含 `evolutionCondense`） | 实锤 | `rows/review` 薄适配器保留 `sweepDeadSessions`（`get('agents')`，归属 rows；deps 显式列 `sweep`/`get`；G0-13）；`SERVICE_NAMES`/服务类型清单加 **`evolutionCondense`**；披露 condense 依赖 curator 行（标准 all/host 恒含；缺行→SERVICE_UNAVAILABLE；G0-11）；**`domain/review/context.ts`、`auto-delivery.ts`、snapshot/policy/enable、`turn-pipeline.ts` 的导出签名/状态/reducer 输出全套入文件/预算**；`SettingsLayout` 若 ≥80 不新增（SettingsPage 同槽 ≤100）；rename `safe-view.ts`→`safe-review-view.ts`、`view-safe.ts`→`view-degrade.ts` |
| 5 | 中 | R41-M2/R40-L1：正文仍写 `readWhitelist(config)`/`readWhitelist(host.config)`；`isReviewActive` 必填后按字面不可编译；`evaluateToolGate(readWhitelist(config),call)` 同 | 实锤 | 全部改 `createWhitelistReader(ctx,config)`→`readWhitelist(reader)`；auto/aux、rows/runtime 写门、rows/curator gate、rows/review 四处统一；`isReviewActive` 惰性 `safeGet(ctx)('evolutionReview')`（柯里化；safeGet 在 row-kit:67-69；缺/throw→inactive/off）；`liveConfigPort` 行号 114–132 |
| 6 | 中 | R42-M1/M2/R41-H1 相关：`inactive` 未入 `viewStatus` 状态机；冻结谓词 `viewStatus!=='ready'` 会冻结 inactive 的 8 字段；inactive 只认 `SERVICE_UNAVAILABLE` 漏“路由未注册”（runtime 行关闭/attach-failed 抛错→`unmounted/notFound` 无 code） | 实锤（`transport.ts:137`、`op-kit.ts:79-82`、`routes.ts:376`） | **`viewStatus: 'inactive'|'loading'|'error'|'ready'`**；inactive = `SERVICE_UNAVAILABLE` **或** unmounted/notFound（无 code；runtime 行关闭/attach-failed）；缓存旧 payload+refreshFailure 且 unmounted 同样 inactive；**冻结谓词 `viewStatus!=='inactive' && (readError || degraded || viewStatus!=='ready')`**；inactive 不渲染 Section、不禁用/不冻结 8 字段、保存/reset 不弹假 alert、ReviewPage 既有不可用；仅 active 但 view/payload 失败→degraded，查询失败→error；G0-7/G0-9 三对照（服务不可用/路由未注册→inactive、active-but-error→error）；COPY |
| 7 | 低（随修） | R40/R41/R42：R41 `safeGet` 柯里化/吞 throw；rows 增量 +46–73；condense 依赖/SERVICE_NAMES；`reportRunId` 两读不同快照；文件命名易混；CuratorService 方法清单；R42 Section/Page 文案归属；坏名单面板无效项；`{m}` 公式；`{disallowed}` 分隔符；modeOn null 空名单 warning/确认；`卸载 dirty/busy 阻止`；G0-11 profile/timer；工具 read-error `configuration service`；`待批`措辞；parseJson/空串已修 | 实锤/建议 | `safeGet(ctx)('evolutionReview')`；rows 1441–1468/1478 触发；`SERVICE_NAMES`+`evolutionCondense`；`report` 用同一 `base=svc.status()` 的 `reportRunId`；`context.ts`/`safe-review-view.ts`/`view-degrade.ts`；`CuratorService` 保留其余现有方法（run/#nominate/report/status/suppressed/scan/history），不再称只三方法；Section/Page 共用优先级但按 surface 取各自 COPY 行；坏名单面板 `已保存 N 个（含 m 个无效配置）`；`{m}=总数−3`；连接符本地化/`{disallowed}` 同；modeOn null 空名单 warning/确认改“恢复默认（关闭白名单模式）”；删“卸载 dirty/busy 阻止”；G0-11 profile/timer；英文模板 `configuration service`→`configuration`；`待处理事项`；COPY v16 |

**结论**：第十四轮 1 高 + 全部中项采纳；无驳回。

## 2. 取舍说明

- 会话审计：保留现有 `sessionScoped` 行为，不扩大自动复核范围；加入 `audited` 输入并静默；更多说明/矩阵/G0-14 明确；避免“chat preset 强轮静默不触发”的无解释。
- ALS：domain 唯一 `context.ts`；rows/runtime 注入；platform 不 import domain；G0-4 同实例。
- 预算：view-safe 24–32；platform +53–94→3944–3985；>3985 前置预案；rows 1441–1468、1478 触发 runDeep；G0-10 真 AST。
- condense：独立服务 + 共享 gate；`evolutionCondense` 入 SERVICE_NAMES；依赖 curator 行披露；commands 不建端口不传 write。
- inactive：入状态机、冻结谓词排除、覆盖路由未注册（unmounted/notFound）+ attach-failed；8 字段可编辑、无假 alert；G0-7/9 三对照。
- 低项：单快照 reportRunId、文件命名、柯里化 safeGet、`{m}`/坏名单计数/分隔符/文案归属、术语修正。

## 3. v16 变更摘要

1. audited 输入/保留 sessionScoped/更多说明/G0-14/矩阵；sweep 归 rows；G0-13。
2. ALS `domain/review/context.ts`；rows/runtime 注入；G0-4 同实例。
3. 四处 `readWhitelist(reader)`；`createWhitelistReader(ctx,config)`/柯里化 safeGet；文件/行号。
4. platform 预算 view-safe 24–32、+53–94→3944–3985、预案>3985；rows 1441–1468/1478 触发 runDeep。
5. `SERVICE_NAMES`/`evolutionCondense`/依赖披露；domain 文件与 turn-pipeline 签名/状态；命名去混。
6. inactive 入 viewStatus/冻结谓词排除/覆盖路由未注册/attach-failed；G0-7/9 三对照。
7. 低项：single-base reportRunId、Section/Page 文案归属、坏名单计数、`{m}`/分隔符、modeOn null 空名单、删“卸载”、英文 configuration、待处理事项、COPY v16。

## 4. 仍需注意/未验证

- G0-1..15 全未真机；audited 矩阵、ALS 同实例、reader 四调用点/inactive 三对照、turn-pipeline 签名/实现、condense 双服务/SERVICE_NAMES、rows/platform AST（需 TS）、view-safe 实际行数、file 命名、report 同快照、坏名单面板计数、8 语/390/暗色/读屏均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 静默；未审计会话不触发；多 prepend（最低 rc5）；真实模型/桌面/8 语母语/390/暗色/读屏未验；真实模型发布硬门；lastSkip 已砍；COPY v16。
- v16 待第十五轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-14/R40-protocol.md`、`R41-architecture.md`、`R42-product.md`；本文件 `REVIEW-ROUND-14.md`。
- v15 冻结 `MODEL-WHITELIST-DESIGN.v15.md`（`ecfe3e5c…`）；v16 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v16.md`）；`COPY-DECK.md` v16。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
