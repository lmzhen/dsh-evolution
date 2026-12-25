# 模型白名单设计 v12 · 第十一轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v12.md` sha256 `de321645e7221fe2b56f72d3fa41fec51abf1eace53317b88f49b99e1a7b3d9b`；`COPY-DECK.md` sha256 `445b8b9321dc4ef185a03ebb88cb5420a6ae0ec9a6152ca9dcf5a8ae942055b8`；评审期间未改。
- 仓库 HEAD `7befffaa3`；rc5 `42235f12`。
- 三位全新独立评审者：`reviews/round-11/R31-protocol.md`（0 高/2 中/低）、`R32-architecture.md`（0 高/3 中/6 低）、`R33-product.md`（0 高/3 中/低）；均 **changes-required**。
- 结论：方向/主体被认可；中项集中在 v12 仍漏的接缝：`safeReviewView` 所有者/包全 view、预算算术与 aux pinned 契约、开启中保存空草稿、开关写失败闭环、viewStatus error 定义、单侧差异/空占位。v13 全部修复后重拉第十二轮。

## 1. 中阻塞与 v13 裁决

| # | 发现（来源） | 回查/判断 | v13 修复 |
|---|---|---|---|
| 1 | R32-M1：`safeReviewView` 无所有者/签名/预算，只包 settings+analyze 漏 `states()`/`home.read(getMeta('review.last'))`/`parseJsonObject`（`service.ts:586-606`） | 实锤 | 新增 **`domain/review/safe-view.ts`（~15–25 行）** 导出 `safeReviewView(run: () => ReviewViewPayload): ReviewViewPayload`，包**整个 `review.view()`**；rows 一行 `safeReviewView(() => review.view())` 后包 whitelist；`routes.ts:233` overview degraded→`reviewFindings:null`（与现 catch 等价）；G0-12 注入 states/home.read/parseJson；文件/预算列明 |
| 2 | R32-M2/R31-M2：预算算术/目标矛盾：rows 1492−76+43..65=**1459–1481**（非 1465–1487）；只迁 54→1438+43..65=**1481–1503** 最坏破 1500；platform 组件和 89–134、扣 commands −19 仍 +70–115=3961–4006；rows≤1460/review.ts≤590 残留 | 实锤（R31/R32 复算；rows/review 227、routes 590、service 573、vault 598） | 全文统一：**rows 必须迁出 76**（deliver 40+helpers 22+接口 14）→1416+43–65=**1459–1481**；目标 ≤1490/硬 1500；只迁 54 不允许；超 1490 再迁 `runDeep` 14 行/停下 DCR；**platform 按文件净增减**：model-policy 35–50 + view-safe 15–25 + curator-model 15–25 + merge-aux 5–8 + routes 净 4–6 + review-aux 3–6 − commands condense −19 = **+58–94→3949–3985 ≤4000**；超 4000 停下/把 view-safe 并入 review-aux；`review.ts` 不是 maxFile；`routes/service` 净行数约束；G0-10 硬检查；fn.ge80 槽位分配（SettingsPage/ReviewPage/createReviewPorts 同槽，不新增 ≥80；safeReviewView<80；deliverCompletedTurn<80） |
| 3 | R32-M3：`PendingAux.model?` 与“model/readWhitelist 不进 PendingAux”同句矛盾；强轮入队后切弱模型需 pinned 随队列 | 实锤（`aux-queue.ts:7-11,58-61`、`aux-delivery.ts:13-23`、`review-aux.ts:45`、`rows/review.ts:130`） | **`PendingAux` 增 `model?: ModelRoute`（pinned 必须随队列保存）**；`push(plan,turn,messages,model?)`；`createAuxQueue` deps `readWhitelist` 闭包（不存 PendingAux）；`deliverAuxReview({plan,turn,messages,model,readWhitelist})`；`aux-queue.ts`/`aux-delivery.ts`/`review-aux.ts`/`rows/review.ts` 入清单/预算/TTL/切换弱模型测试 |
| 4 | R31-M1：开启中保存空草稿只在 COPY，设计正文缺；与“保留我的选择→保存启用”字面冲突；`SettingsField` 不感知 modeOn，controller 不写规则会写入 `[]` | 实锤（COPY:109；v12:135/153；`SettingsField.tsx:34-41`） | §3.6 增：`modeOn===true` 且规范化 draft 为空（含 `invalidCount>0` 但合法子集清空）→**不调用 mutate**，alert `至少保留一个模型；或先关闭白名单模式。`，保草稿/面板；`保留我的选择` 同样拦截；`modeOn===false` 可存空；冲突优先；G0-7/12 断言无写调用 |
| 5 | R33-M1：开关写失败无文案/回弹/刷新；可能静默失败或乐观关闭而 host 仍开 | 实锤（v12:135/COPY:100/107） | 不乐观切换；`set mode=false` 失败→回弹真实 modeOn+alert `关闭白名单模式失败，请重试。`+刷新；`set mode=true` 失败→回弹+alert `开启白名单模式失败，请重试。`+刷新；G0-7 注入两方向/8 语/静态 key |
| 6 | R33-M2：`viewStatus=error` 被“且无服务端 readError/degraded 标记”切掉；缓存带标记的 refreshFailure 落 ready 渲染旧 0/0b | 实锤（v12:74/168/COPY:135） | **`viewStatus='error'` ⇔ 本次刷新没有新的成功载荷（首载失败或 `refreshFailure`）**；缓存旧 payload 的标记不参与；仅 fresh 成功才走 0/0b；Section/ReviewPage error 固定 `无法读取复核状态，请重试。`；G0-7 四格缓存{ok,readError,degraded}×refreshFailure 全走 error |
| 7 | R33-M3：冲突差异只定义两侧都空→无差异；单侧空会渲染空占位/动作提示为空；采用最新值还会恢复被移除项未说明 | 实锤（v12:153/COPY:90,91） | 差异**只渲染非空段**：两侧/仅新增/仅移除/`与当前选择无差异`；`采用最新值` 按存在侧提示 `将丢弃当前未保存的新增 {draftOnly}` / `恢复已移除的 {savedOnly}`；`保留我的选择` 提示 `保存后将用当前选择覆盖最新已保存的 {savedNames}`（并受空草稿拦截）；G0-7 四态无空占位 |
| 8 | R31/R32/R33 低：Review.tsx readError 非降级也须短路；report() 返回 null；action?/优先级 3；非前台×disabled；RowContext effect? 已有；旧 v10 引用/8 条/更多说明不同字/取消运行位置/完成条件/savedCount 坏名单/模式异常空名单/占位符/unload/G0-11 timer/normalizeCurator 透传/key 数 | 实锤/建议 | `Review.tsx` 先判 degraded 或非降级 `whitelist.readError===true` 短路（normalizeReview 只接正常且非 readError，签名收紧）；`report()===null`→无 llm+reportDegraded；`normalizeCurator` 透传 llm/reportDegraded；`action?` 仅 memory 无 action、skill_manage 写必带（缺→unknown）；优先级 3 实际仅 on+disabled；非前台×disabled 静默不进 turnEnd、前台 disabled→off-by-switch；RowContext 仅补 `on?`；更多说明与 COPY 逐字（包括 `/evolution condense`）；`取消运行位置修改`→`恢复已保存值`；`完成条件`→`完成标准`；`savedCount=count+invalidCount`、`invalidCount>0` 追加 `另有 N 个无效配置`；占位符格式/空侧不渲染；离页丢草稿边界；COPY v13；10 条/10 组；`normalizeCurator`/`report` 清单 |

**结论**：第十一轮 0 高；中项全部采纳；C′ 主线保持。

## 2. 取舍说明

- safeReviewView 归 domain 新文件包整个 view（不占 rows 8 行余量/不占 platform 109 余量）；rows 一行接线；overview 消费 degraded→null。
- 预算按源码重算：rows 必须迁出 76；platform 按文件净增减 +58–94；不硬凑 ≤1460；fn.ge80 槽位明确。
- PendingAux 保存 pinned；readWhitelist 闭包不进队列；修强轮入队切弱模型测试。
- 空草稿：开启中不可存空（modeOn false 可），`保留我的选择` 不绕过；开关写失败不乐观、回弹+专用句+刷新。
- viewStatus error 只看本次是否有新载荷，缓存标记不参与；G0-7 四格。
- 单侧差异不渲染空占位；采用最新值明确“丢弃新增/恢复移除”。

## 3. v13 变更摘要

1. safeReviewView 归 `domain/review/safe-view.ts` 包整个 view；rows 一行；overview；G0-12 注入。
2. 预算：rows 必须迁 76→1459–1481（≤1490/硬 1500）；platform 净 +58–94→3949–3985；fn.ge80 槽位；review.ts 非 maxFile。
3. PendingAux 保存 model pinned、push/deliver 签名、文件/预算/测试。
4. 开启中空草稿拦截（含保留我的选择/无效子集清空/模式关可存空）。
5. 开关写失败×2 文案/回弹/刷新/G0-7。
6. viewStatus error 新定义（无新成功载荷）；缓存×refreshFailure 四格。
7. 差异非空段/采用最新值按侧提示/保留覆盖提示/空占位禁止；savedCount=count+invalidCount；无效注记。
8. 低项：Review.tsx readError 短路、normalizeReview 签名、report null、normalizeCurator 透传、action/优先级 3、非前台×disabled、RowContext、更多说明逐字、旧词清理、占位符、离页、COPY v13、10 条/10 组。

## 4. 仍需注意/未验证

- G0-1..15 全未真机；safeReviewView 注入 states/home.read/parseJson、viewStatus 四格、开关写失败两向、空草稿拦截、PendingAux pinned 切换、差异四态、report() null、normalizeReview tsc、预算 AST（rows/platform/routes/service/ReviewPage/createReviewPorts/ge80）、真实 timer、profile 路径均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 静默；多 prepend（最低 rc5）；真实模型/桌面/8 语母语/390/暗色/读屏未验；真实模型发布硬门；lastSkip 已砍；COPY v13。
- v13 待第十二轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-11/R31-protocol.md`、`R32-architecture.md`、`R33-product.md`；本文件 `REVIEW-ROUND-11.md`。
- v12 冻结 `MODEL-WHITELIST-DESIGN.v12.md`（`de321645…`）；v13 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v13.md`）；`COPY-DECK.md` v13。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
