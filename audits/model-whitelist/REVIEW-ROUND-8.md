# 模型白名单设计 v9 · 第八轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v9.md` sha256 `187804c6290c27ee92579edc71771d4c021b79197d633240aea0b30ff01edba3`；`COPY-DECK.md` sha256 `ed1fc40bc2fc0bcae434744b935caa04cc24800583e567b6c4e4a495d0c0f2b5`；评审期间未改。
- 仓库 HEAD `7befffaa3`；设计基线 `0f1257a09`；rc5 源码 `42235f12`。
- 三位全新上下文独立评审者：`reviews/round-8/R22-protocol.md`（1 高/3 中/低）、`R23-architecture.md`（0 高/5 中/10 低）、`R24-product.md`（0 高/7 中/7 低）；均 **changes-required**。
- 结论：v9 的方向/发布硬门/主要修复被认可；但正文与增量补丁“两套文本”残留大量自相矛盾（gate/complete/off 合同、degraded 双标记、开关正文、面板文案、curator 文案、预算、恢复默认），以及非布尔 mode 无修复出口、readback 无刷新入口、feedback/route 级降级归属、condense 全键顺序等。**v10 采用单一规范正文重写**（不再带历史冲突句），全部阻塞修复；配套 COPY v10。然后重拉第九轮。

## 1. 高/中阻塞与 v10 裁决

| # | 严重度 | 发现（来源） | 回查/判断 | v10 修复（单一正文） |
|---|---|---|---|---|
| 1 | **高** | R22-H1/R23-M2：gate/complete/端口三处合同互相矛盾：v9 说 gate off 无 route、`complete(input)` 旧 helper；正文又写 gate `route` 必填、`createCuratorModelPort(llm)` 无 config、`complete(input,route)` 必填、一律传 `gate.route`；“漏 route 不放行”不可满足；源码端口工厂构造时读 config，try/catch 在 service | 实锤（v9 多行冲突；`curator-model.ts:14-22`、`service.ts:299-321,365-370`、`rows/curator.ts:38-44`） | **统一判别联合+三方法**：`GovernanceDecision = {allowed:true,legacy:true} | {allowed:true,route:ModelRoute} | {allowed:false,reason,route?}`；`createCuratorModelPort(config,llm)` 返回 `{available(), complete(input,route), completeLegacy(input)}`；`available` 只探 llm；`complete` route 必填只用传入；`completeLegacy` 仅 off 允许路径用，按旧路径解析（可抛，由 `#nominate` 既有 try/catch 降级 NEEDS_LIVE_SESSION、确定性规则照常）；gate off→legacy **不读 route**；on 合法→route∈models→allow(route)；on-empty/on-invalid/readError/route 读错→各 reason；service 守卫：allowed 无 route 且非 legacy→抛（fail-closed）；merge-aux 显式 `readGovernanceRoute`+`complete(input,route)`；G0-11 三断言/漏 route 不放行/off+provider 错旧行为 |
| 2 | 高/中 | R23-M1/R22-M2/R24-M1/M2/M3/M5：`feedbackViewOf` 失败归 global degraded 但 `whitelist.degraded` 不随之变；configured `degraded` 双权威；非布尔 mode 无修复出口（保存只写名单不改 mode、恢复默认未定义、开关隐藏）；正文开关仍 `state!=='off'`；面板两套文案；Section loading/query error 未闭环；更多说明工作台过度承诺 | 实锤（v9:30/62/64/67/178/180/208，COPY:20/46/47/99/123/170/172） | **单一 degraded 来源**：`safeReviewView` 全组装失败→判别式 `{degraded:true, whitelist?}`；rows 从同一 `v.degraded` 生成 `whitelistView(...,degraded)`；`feedbackViewOf` 失败→局部 `feedback.degraded:true` + 空 feedback（不隐藏 Section/ReviewPage）；`curator.view` report 失败→局部 `reportDegraded:true`、无 llm；Section `viewStatus` loading/error/ready（loading 不显示假开关/旧值；error 走 0b/readError+重试）；**modeOn** 统一开关三态：true→可关；false→enable 校验；null→隐藏开关/字段但**保留 `打开选择模型` 与 `恢复默认`**；modeOn null 只有 `恢复默认` 能写 false+unset（成功 `已关闭白名单模式并清空模型白名单。`；保存名单后提示 `已保存。白名单模式配置仍异常，请使用恢复默认后重新配置。`）；正文全面按 modeOn 重写；面板 readError/degraded 两套准确文案；`更多说明` 改为“合并命令/其他不经模型操作/待批不受影响；工作台、自动整理、手动整理（含 condense）的模型步骤都核对”；COPY v10 |
| 3 | 中 | R22-M2/R23-M3/R23-M4/R24-M3/M4/M5/M7：condense 全键故障顺序（设置必须在 gate 前）；curator 4×2 文案两轨、read-error 误含“加入白名单”、诊断旧合并句；Section loading COPY 缺失；回读失败无 `刷新` 入口；`刷新模型目录` 只刷目录 | 实锤（v9:170/208、COPY:143/170/172/46/60） | condense 顺序：`available→ #settings(maxTokens/timeout，全键故障既有失败)→readDoc(SKILL_NOT_FOUND，仅一次)→gate→legacy completeLegacy / route complete / deny skip`；8 条 op×reason 完整句（nominate/condense 各 4；read-error 不含“不在白名单/加入白名单”；diagnostic plain 用同一 reasonText）；COPY 增 `正在读取白名单状态…`、`刷新状态`、`保存结果未确认；请刷新状态核对。`、`已确认与当前选择不一致，请查看最新值后重新保存。`、`刷新失败，请重试。`；`刷新状态` 刷 config/view，`刷新模型目录` 只刷目录；写成功回读失败→`刷新状态`：一致→关面板/清草稿/`已保存。`；不一致→保草稿/刷新 revision/提示；失败→重试 |
| 4 | 中 | R23-M3/R22 低：预算/函数两说（rows ≤1450 vs ≤1460；SettingsPage ≤80 vs ≤100；shared 未逐项；scripts V1；maxFile `review.ts` 598/600；fn.ge80 仅 1；RowContext 无 on） | 实锤（v9:68/149/255/327/362；row-kit:20-25） | 统一：rows ≤1460；`rows/review.ts` ≤590（maxFile 硬检查）；SettingsPage ≤100（同 ge80 槽，优先抽 SettingsLayout ≤90；Section/controller 超 80 必须拆）；shared +20–32 逐项；scripts 计 verify-parity V1 硬编码 360/99/44+sha；G0-10 AST；`RowContext` 补 `on?/effect?`；attach 先检查再 effect；`ToolExecution` 显式映射 `{tool:exec.name,args:exec.arguments}`（不是 exec.args） |
| 5 | 中 | R23-M5/R24-M4：curator/condense 文案/诊断两轨；read-error nominate 自相矛盾；route 必有/可省不一致；read-error/empty/config-invalid 缺下一步 | 实锤（v9:33/208、COPY:143/170/172） | 上述 8 条完整句为唯一来源；route 仅 not-allowed 句需要；诊断 plain 同句；read-error 只给“检查配置服务后重试”；empty/config-invalid 给“加入/关闭或打开会话回顾设置修复”；不再出现合并句；静态 key 测试逐条；G0-11 8 组 |
| 6 | 中 | R23 低/R24 低：`evaluateDelivery` 顺序（纯函数 vs 编排）、`whitelistFailureReason` 内联、readError 重试文案、旧缓存/refreshFailure 边界、key 数/COPY 版本、merge-aux/rows/merge、curator.view report 失败、V1 非既成机制、`review.ts` maxFile、G0-11 默认路由路径/自动 tick 真 timer | 实锤/建议 | 纯函数顺序统一 `off→foreground→reviewEnabled===false→inject→…`；auto-delivery 先 off/前台/readError/settings 再由纯函数判（非前台/停用均无 plan/无诊断）；`whitelistFailureReason` 全用 helper；readError 文案统一“请重试或检查配置服务”；`refreshFailure` 仅 query 层、Section error 当 degraded/readError 重试不显旧值；key 数约 100–130 逐条固定；`rows/merge.ts`/`platform/merge-aux.ts` 列清单；`curator.view` report try/catch；V1 明确改 `verify-parity` 360/99/44+sha（显式 DCR）；G0-11 路径（profile 配置，不在设置卡）与自动 tick 真路径 |

**结论**：第八轮 1 高 + 全部中项采纳；根因是 v9 增量补丁与旧正文并存，**v10 改为单一规范正文重写并删除历史冲突句**；无高/中驳回。

## 2. 取舍说明

- **gate/端口**：off 用独立 `legacy` 判别 + `completeLegacy`，不靠“可选 route”猜是否白名单；on 用必填 route 的 `complete(input,route)`；漏 route 即类型/运行守卫拒绝；merge-aux 显式 route。
- **degraded 分层**：view/whitelist degraded 同源；feedback/report 局部降级各自提示，不升级全页、不隐藏白名单 Section；Section viewStatus loading/error/ready。
- **非布尔 mode 修复出口**：隐藏开关/字段，但保留 `打开选择模型` 与 `恢复默认`；只有 `恢复默认` 写 mode=false+unset list（显式确认、安全顺序）；保存名单不假装能修 mode，提示仍需恢复默认。
- **回读失败**：不盲重试；`刷新状态` 核对；一致才关面板/清草稿；不一致刷新 revision 保草稿；失败可重试。
- **condense**：`#settings` 在 gate 前保住全键既有失败；readDoc 一次；gate 后不读不写不调模型；8 条文案。
- **预算**：rows ≤1460、review.ts ≤590、SettingsPage ≤100、shared 逐项、scripts V1、fn.ge80 分配写明；AST 实测。
- **发布硬门**：真实模型不发布（除明确豁免并记录）；保持。

## 3. v10 变更摘要

1. 单一规范正文重写；删除全部旧冲突句（gate/complete/开关/面板/curator 文案/预算/恢复默认/发布）。
2. gate 判别联合 + complete/completeLegacy/available + off 不读 route + service 守卫 + merge-aux。
3. degraded 单源 + feedback/report 局部降级 + Section viewStatus；modeOn 三态与非布尔修复出口。
4. 4×2 八句；condense 顺序与全键失败；Section loading/copy；刷新状态与回读三结果。
5. 预算统一/RowContext/attach 先检/ToolExecution 映射/review.ts≤590。
6. 恢复默认空/坏/修复态/modeOn null/焦点/成功失败句；保存/回读二分与刷新。
7. 纯函数顺序、helper、readError 统一、curator.view、V1 硬编码、G0-11 路径/真实 tick、maxFile、key 实计。
8. COPY v10；A. 评审归档指向 v9 冻结与第八轮报告。

## 4. 仍需注意/未验证

- G0-1..15 全未真机；feedback/report 局部降级、gate legacy/route、Selection 错误、真实 timer、刷新状态、modeOn 修复、坏名单恢复、ReviewViewPayload 判别式 tsc/normalizeReview、预算 AST、`review.ts` maxFile、8 语 key 实计均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 静默；多 prepend（最低 rc5）；默认治理路由 fresh 可见性（profile 配置路径）；真实模型/桌面/8 语母语/390/暗色/读屏未验；真实模型发布硬门；lastSkip 已砍。
- v10 待第九轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-8/R22-protocol.md`、`R23-architecture.md`、`R24-product.md`；本文件 `REVIEW-ROUND-8.md`。
- v9 冻结 `MODEL-WHITELIST-DESIGN.v9.md`（`187804c6…`）；v10 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v10.md`）；`COPY-DECK.md` v10。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
