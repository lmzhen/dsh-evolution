# 模型白名单设计 v11 · 第十轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v11.md` sha256 `122992c140d150978a64880e25afe621eca4d77c16cd82542ade9a2b724651d9`；`COPY-DECK.md` sha256 `e174953ea2144543d2b4240b51cf1be61ce217fb1395a9578b03da8c1d59fe9c`；评审期间未改。
- 仓库 HEAD `7befffaa3`；rc5 `42235f12`。
- 三位全新独立评审者：`reviews/round-10/R28-protocol.md`（0 高/1 中/低）、`R29-architecture.md`（0 高/3 中/8 低）、`R30-product.md`（0 高/6 中/低）；均 **changes-required**。
- 结论：R28 协议仅剩 route-unreadable 归因残留（其余主体成立）；R29 发现 snapshot 缺 raw mode/modeOn、wire 形状未对齐现有 nested contract；R30 发现最新值只有数量、既有 review 字段 reset 未拦、归因/0b 措辞、部分失败刷新、route-unreadable 指引不可执行。v12 全部修复后重拉第十一轮。

## 1. 中阻塞与 v12 裁决

| # | 发现（来源） | 回查/判断 | v12 修复 |
|---|---|---|---|
| 1 | R28-M1/R29-M3/R30-M1：`route-unreadable` 仍被 v11:131/187 判成 read-error；matrices 把 curator 路由错挂到 auto 列；8/10 计数残留 | 实锤（v11:131/187；`curator-model.ts` 读 provider/model、`readCuratorSettings` 不读；`curator/service.ts:296-321`） | 全文改：on 且 `readGovernanceRoute` 抛错→gate deny **route-unreadable**；read-error 仅 snapshot.readError；config-invalid 仅白名单无效；auto 只读 `review.*`，选择性 curator 路由错**不影响 auto**（矩阵 auto 列改“不受影响”）；G0-11 nominate/condense×on/off 四组；全部计数统一 **10 条/10 组** |
| 2 | R29-M1：`WhitelistSnapshot` 无 raw mode，`modeOn` 无法从声明的快照区分 true+坏名单 与 "yes"+合法名单 | 实锤（v11:64/70） | Snapshot 增 **`rawMode: unknown`** 与派生 **`modeOn: true|false|null`**（在 readWhitelist 内计算：readError→null；raw true→true；false/undefined→false；其他→null）；任何键抛错→readError（即使 mode=false 但 list 错）；测试两反例 |
| 3 | R29-M2/R25-M3/R27-M3：wire 形状未对齐现有 nested `ReviewViewData {feedback, view}`；`ReviewViewPayload` 判别式/`whitelist` 挂载/`feedbackDegraded` 位置/客户端收窄三说 | 实锤（`contract.ts:103-104`、`Review.tsx:28-31`、`normalizeReview`） | **定死**：`ReviewViewData {feedback: FeedbackView[]; feedbackDegraded?: true; view: ReviewViewPayload}`；`view` 内层 `ReviewViewPayload = ReviewViewOk | ReviewViewDegraded`；`ReviewViewOk`=既有内层+`whitelist?`；`ReviewViewDegraded={degraded:true; whitelist?}`；`feedbackDegraded` 只在外层；`normalizeReview` 只接非降级 view；`Review.tsx` 先判 `data.view.degraded===true` 短路；`feedbackDegraded` 时反馈统计 `—`+局部句；Section 读 `data.view.whitelist/degraded`；G0-12 tsc/DOM |
| 4 | R30-M2：`最新已保存` 仅“已选 N 个/未选择模型”，最新 [A,B] 与草稿 [C,D] 都显示 2 个，用户仍盲选；覆盖语义未写明 | 实锤（v11:152、COPY:91） | 只读块：`最新已保存：{savedNames}`（显示名/ids，前 3+`还有 {m} 个`；空 `未选择模型`）+ `差异：草稿新增 {draftOnly}；草稿移除 {savedOnly}`（无则 `与当前选择无差异`）+ `已保存 {savedCount} 个 · 已选 {n} 个`；**选择前保存禁用**；`采用最新值`（提示丢弃草稿新增；重建 draft/revision 并按 §3.5 复检）/`保留我的选择`（提示保存将覆盖最新已保存；保 draft/最新 revision/保存启用）/`取消`；冲突与回读不一致同用；COPY 同步 |
| 5 | R30-M3：既有 review 8 字段只拦保存，漏每字段 `恢复默认`（`SettingsField`→`SettingsCard`→`settings-ops.resetFieldAction` 直接 unset）；文件清单未列 | 实锤（`SettingsField.tsx:54,64,71`、`settings-ops.ts:27-38`） | `readError/degraded/viewStatus=error` 时 review 行 **保存与每字段恢复默认均拦截**（`settings-ops.resetFieldAction` guard + `SettingsPage` 分派；alert `无法读取复核状态，暂时不能修改会话回顾设置。`；运行位置另 `…不能修改运行位置。`）；`SettingsField.tsx`/`settings-ops.ts` 入文件清单/测试；不写配置 |
| 6 | R30-M4/R25/R29：归因/0b 仍打架：refreshFailure→固定“无法读取复核状态” vs “走同0b”；degraded 含 analyze/view 失败却说“配置读取失败”；aux 未显式传 settingsError=true | 实锤（v11:72/74/93/160/167/221） | `viewStatus=error`（无服务端 0/0b 标记）固定 `无法读取复核状态，请重试。`，**不走 0b**；0b 改 `复核视图暂不可用：无法确认自动复核状态；模型通过插件工具写技能或记忆仍按白名单配置执行。请重试。`（不断言配置读失败）；auto/aux `try settings` 抛错均显式 `whitelistFailureReason(snapshot, true)`→`review-settings-error`；auto 只读 review.*；G0-7/12 |
| 7 | R30-M5：恢复默认 `set mode=false` 成功、unset list 失败后未规定刷新，UI 仍按旧 modeOn 显示（modeOn null 时甚至一边说写会被拒一边已放开） | 实锤（v11:144/COPY:65） | 每次 mutate（成功或部分失败）→**立即刷新 config snapshot + review.view（modeOn/enable/readError/degraded/whitelist）再决定下一步**；部分失败时 UI 已按 modeOn=false 显示；提示 `已关闭白名单模式，但清空模型白名单失败；请重试。`，重试走 modeOn=false 的 unset-only；刷新失败保留失败提示并要求重试；G0-7/12 |
| 8 | R30-M6：route-unreadable 指引“检查整理设置”，但 `curatorProvider/curatorModel` E2 none 不在设置卡 | 实锤（`params.ts:95-105`；COPY:208） | 两句改：`请检查配置文件中整理使用的模型设置（不在设置页）后重试。`；G0-11 profile 路径；COPY 同步 |
| 9 | R28/R29/R30 低：8/10；`currentReviewModel()` 无 ALS 应 undefined；allow “快照已 off”不可达；platform/rows/fn 预算；`deliverCompletedTurn`；平台/row 净增；TOCTOU；mode=false+list 错；condense 行依赖；review 行禁用但 config 保留；COPY 旧 `models`/v10 引用/§7.4；反馈统计；离页丢草稿；正常保存/冲突保存禁用；重试；G0-11 timer；key 数 | 实锤/建议 | R28 L2：无 ALS 返回 undefined（UNKNOWN 只由 ReviewService.run 在 aux 无 pinned 设）；allow **turnEnd 后重新 readWhitelist**（off→现有逻辑；非 off+inject→suppress+ack false）；rows 目标 ≤1490/硬 1500（迁出 76→1422–1438 或 54→1472–1499；兜底 runDeep 14）；platform 净增 +60–100；`createReviewPorts`≤100（文件 137 非空只计函数）；`deliverCompletedTurn`<80 或拆；`[A,B]` 差异；`mode=false`+list 键错→readError fail-closed；condense 依赖 evolutionCurator 行列清单；review 行禁用但 config 保留→按可读配置门控（G0-9）；feedback 统计 `—`；离页/刷新丢草稿仅 session 内存（卡片折叠/切换受守卫；不弹 beforeunload）；正常保存成功关面板/清草稿；冲突/回读不一致选择前保存禁用；G0-11 真实 timer/路径；COPY v12；`summaryOf` 不承担 skip 对齐；key 110–140；旧引用清理 |

**结论**：第十轮 0 高；中项全部采纳；R28 协议主体已接近通过（仅 M1 + 低项）；v12 后重拉第十一轮。

## 2. 取舍说明

- wire 形状：尊重现有 nested DTO；`feedbackDegraded` 仅外层；`view` 内层判别；`normalizeReview` 只接正常；ReviewPage 先短路；`whitelist` 挂内层 view。
- Snapshot 携带 rawMode/modeOn：让 UI 三态与修复出口可从声明契约计算；反例可测。
- 归因：read-error/config-invalid/route-unreadable/review-settings-error 互斥；route-unreadable 指引到 profile 配置（非设置页）。
- 0b 改为“视图暂不可用”避免断言配置读取失败；`viewStatus=error` 固定句不混 0b。
- 最新值：显示 names+diff+counts，选择前保存禁用；“采用最新值”明确丢弃草稿；“保留我的选择”明确覆盖最新已保存。
- 既有 review 8 字段：保存与恢复默认都拦；Section 只隐藏自身。
- 重置/部分失败：每次 mutate 后刷新 view，按最新状态继续；modeOff 只 unset。
- 预算：rows 硬 1500/目标 ≤1490；platform 净增 +60–100；routes≤600/service≤600；ReviewPage/createReviewPorts≤100；deliverCompletedTurn<80；fn.ge80 不新增。

## 3. v12 变更摘要

1. Snapshot rawMode/modeOn；wire 内层判别/外层 feedbackDegraded/whitelist 内层；normalizeReview 只接正常；ReviewPage 短路；反馈统计 `—`。
2. route-unreadable 全文统一（去 read-error 残留）；auto 不受 curator 路由错影响；10 条/10 组；指引改为配置文件（不在设置页）。
3. 0b 文案“复核视图暂不可用”；viewStatus error 固定句；auto/aux settingsError=true。
4. 最新已保存 names+diff+counts+选择前保存禁用；采用最新值/保留我的选择/取消语义。
5. 既有 review 8 字段保存+恢复默认拦截（SettingsField/settings-ops）。
6. 重置/部分失败刷新 view；modeOff 只 unset；重试走 unset-only。
7. 低项：无 ALS undefined；allow 后重读；预算/函数；TOCTOU；mode=false+list 错；condense 行；review 行边界；unload；正常保存；旧引用；COPY v12。

## 4. 仍需注意/未验证

- G0-1..15 全未真机；route-unreadable/read-error/config-invalid/settings-error 四组注入、snapshot 反例、nested wire 判别式 tsc/DOM、最新值动作、reset 拦截、部分失败刷新、rawMode/modeOn、预算 AST、routes/service、真实 timer、fresh 目录路径均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 静默；多 prepend（最低 rc5）；真实模型/桌面/8 语母语/390/暗色/读屏未验；真实模型发布硬门；lastSkip 已砍；COPY v12。
- v12 待第十一轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-10/R28-protocol.md`、`R29-architecture.md`、`R30-product.md`；本文件 `REVIEW-ROUND-10.md`。
- v11 冻结 `MODEL-WHITELIST-DESIGN.v11.md`（`122992c1…`）；v12 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v12.md`）；`COPY-DECK.md` v12。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
