# 模型白名单设计 v13 · 第十二轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v13.md` sha256 `2f1ad857b5fc8ebf4e7b111fdae73dc721fc3b70922b0cb30bd57319d3d18810`；`COPY-DECK.md` sha256 `0f79775920c60572f911ad2e3dbf4a58664d6e685d53272d6f2cba1d3e62e01e`；评审期间未改。
- 仓库 HEAD `7befffaa3`；rc5 `42235f12`。
- 三位全新独立评审者：`reviews/round-12/R34-protocol.md`（0 高/4 中/2 低需验证）、`R35-architecture.md`（0 高/5 中/7 低）、`R36-product.md`（0 高/3 中/低）；均 **changes-required**。
- 结论：v13 的核心方向/多数修复被认可；中项集中在：readError>degraded 优先级、normalizeReview TS 窄化不可行、report() null 双关、rows/platform 预算算术（rows 接线与 helpers 仍在 rows；平台分项）、review 行禁用但配置保留、自动 tick 全键故障同步逃逸、单侧差异/空占位、空草稿、开关写失败、viewStatus 定义。v14 全部修复后重拉第十三轮。

## 1. 中阻塞与 v14 裁决

| # | 发现（来源） | 回查/判断 | v14 修复 |
|---|---|---|---|
| 1 | R34-M1/R35-M1/R36-M1：`readError` 与 `degraded` 同真时先判 degraded（0b）vs 优先级 0；全键读错时 `readWhitelist` 与 `review.view` 同走 config 读失败，确实同真 | 实锤（v13:72/167-169/176/COPY:127-128；`service.ts:587-593,51-86`） | **readError > degraded 唯一**：Review.tsx/Section 先 `whitelist.readError===true`（0）→ 再 `view.degraded===true`（0b）；全键读错同真走 0；0b 仅“非 readError”；`degraded` 不再写“优先”；G0-12 同真断言 |
| 2 | R34-M1/R35-L1：`normalizeReview(data: ReviewViewData & {view: ReviewViewOk})` 外层 `data` 不被 TS 窄化（TS6 实测 TS2345） | 实锤 | **拆参**：`normalizeReview(view: ReviewViewOk, feedback: FeedbackView[]): ReviewModel`；Review.tsx 确认非 readError/非 degraded 后调 `normalizeReview(data.view, data.feedback)`；不依赖外层窄化；文件/G0-12 tsc |
| 3 | R34-M2/R35-M4/R36-M2：`report()` null 对“无报告（reportRunId undefined）”与“损坏/缺 artifact”双关；按 v13 每个新 profile 都误报“上次结果读取失败” | 实锤（`report.ts:268-283`；`Curator.tsx:127-131`） | `curator.view` 先看 `base.reportRunId`：undefined→不返回 llm/不置 reportDegraded（正常空态）；有 reportRunId 时 try report()：null/抛错→无 llm+reportDegraded；G0-11 两例（无报告正常/有报告但缺失或 JSON 损坏/抛错降级） |
| 4 | R35-M2/R34-M3：rows 预算不闭合：helpers/接口仍留在 rows listener（`rows/review.ts:173,186,188,200,219`）未迁出；漏 rows/runtime、curator、row-kit、merge；估算 1485–1514；platform 分项和 +89–134/扣 19 仍 +70–115=3961–4006，view-safe 30–45 vs +15–25 矛盾，漏 config-schema | 实锤（R34/R35 复算） | **采纳替代：turn pipeline 整体下沉 domain**（新 `domain/review/turn-pipeline.ts` ~100–140：routeTracker/accumulator/listener/delivery；rows/review 只 `attachReviewTurnPipeline` + view + stores/queue ~120–140）；rows 净减 87–107 + runtime 9–12 + curator 15–25 + row-kit 1 + merge 0–3 ≈ **1410–1446**；目标 ≤1470/硬 1500；**platform 按文件重算**：model-policy 55–70（含 attach/两 reader）+ view-safe 15–25（feedback 12 迁入+report 包装）+ curator-model 15–25 + merge-aux 5–8 + routes −9 + review-aux 3–6 + commands −19（薄壳 ≤8 非空）+ config-schema 2–4 = **+57–101→3948–3992 ≤4000**（高值余 8；超则先落空壳 AST、view-safe 并入 review-aux/reader 移 row-kit，仍超停下 DCR）；domain 新文件在余 11072；G0-10 硬检查；`rows/review` 非 maxFile；fn.ge80 槽位明确 |
| 5 | R35-M5/R36 低：review 行禁用但 profile 保留 config 时，写门/curator 门可能“隐形开启/半生效”，与“功能随模块关闭”相反；G0-9 未探针 | 实锤（`liveConfigPort` 从 entries 取 id review；缺 active 信号） | `WhitelistReader` 增 `isReviewActive?(): boolean`；`readWhitelist` 见 false→直接 `off`（即使配置保留）；rows/runtime 注入 active 探针（`host.rows?.isActive?.('review')` 或等价；无信号则 G0-9 不通过并补 seam）；写门/curator 门同用；G0-9 三探针：entries 不含→off；含保留配置但 inactive→off；含且 active→按配置 |
| 6 | R34-M4：自动 tick 全键故障时 `rows/curator.ts:66-71` 同步调用 `readCuratorSettings` 在 `.catch` 外逃逸，走不到 service.run 的 catch；“既有忽略”不成立 | 实锤 | 自动 tick 将 `readCuratorSettings` 与 `svc.run()` **一起包 try/catch**（含同步抛；等价既有忽略；不宣称 MODEL_WHITELIST skip）；G0-12 全键故障自动 tick 不崩/不写/不 skip |
| 7 | R36-M3：`保留我的选择` 提示不分侧/最新为空出现空占位；`采用最新值` 双侧句未定稿（“及/或”不可翻译） | 实锤（v13:161/COPY:90-91） | 五态定稿：`采用最新值`——两侧 `将丢弃当前未保存的新增 {draftOnly}，并恢复已移除的 {savedOnly}。`；仅新增 `将丢弃当前未保存的新增 {draftOnly}。`；仅移除 `将恢复已移除的 {savedOnly}。`；无差异不弹；`保留我的选择`——最新非空 `保存后将用当前选择覆盖最新已保存的 {savedNames}。`；最新为空 `保存后将用当前选择覆盖最新已保存的名单。`；差异只渲染非空段；G0-7 五态无空占位 |
| 8 | R36 低/R35 低/R34 低：更多说明省略号非逐字；modeOn null+空名单仍说清空并 unset；面板/viewStatus error 未冻结；refreshing 未归类；dirty 开关表冲突；运行位置无“取消”；卸载阻止 vs 离页；重试前未告知丢草稿；关闭成功句/刷新不一致句设计缺失；占位符/术语/完成标准/savedCount 坏名单/normalizeCurator 透传；governanceGate 所有者；no-pinned/review-disabled 仅 aux；degraded headline enabled?；overview G0-12；liveConfigPort 不能真实单键错；modeOn null+合法非空 G0-7 | 实锤/建议 | 更多说明与 COPY 逐字（完整句入设计）；modeOn null+空名单→`恢复默认（关闭白名单模式）？` 只 `set mode=false`（不 unset）；面板遇 viewStatus=error 同冻结/重试，旁注 `重试会重新读取配置并丢弃未保存的修改。`；refreshing 中→`正在读取白名单状态…` 禁控件；viewStatus：loading=无 fresh 或 refreshing；error=非 refreshing 且 refreshFailure/首载失败；ready=非 refreshing 且 fresh 成功；缓存永不作为 ready；开关表改“on→off 仅 busy、dirty 可关；off→on dirty/reviewModeDraft/busy 阻止”；运行位置用 `恢复已保存值`；离页丢草稿仅 session 内存、页内折叠/切换受守卫；关闭成功句入设计；占位符本地化连接；`savedCount=count+invalidCount`、invalid 注记；governanceGate 由 rows/curator 构造闭包（纯判定 domain/读路由 platform）；no-pinned/review-disabled 仅 aux skip；`reviewHeadline({enabled?,whitelist})`；overview degraded→null 入 G0-12；liveConfigPort 选择性单键错只能 ports 层注入；G0-7 加 modeOn null+合法非空（不误称名单无效）；COPY v14 |

**结论**：第十二轮 0 高；中项全部采纳；采纳 R35 替代（turn pipeline 下沉 domain）解决 rows 预算；C′ 主线保持。

## 2. 取舍说明

- readError > degraded：同真走 0，避免 0b 假承诺；Review.tsx 先 readError 后 degraded；G0-12 同真。
- normalizeReview 拆参（view, feedback），不依赖 TS 外层窄化。
- report 三态：无 reportRunId 正常；有 reportRunId 且 null/损坏/抛错→reportDegraded；保留无 llm。
- rows：turn pipeline 整体下沉 domain（非搬 helper 凑行）；rows/review 120–140；rows 目标 ≤1470、硬 1500；platform 按文件 +57–101→≤3992；G0-10。
- review active：`isReviewActive` 探针，inactive→off（即使保留配置）；G0-9 三探针。
- auto tick try/catch；空草稿/开关写失败/viewStatus/差异五态/最新值动作定稿；modeOn null 空名单只关模式。
- 单一 0/0b 判定在 Review.tsx/Section 按 readError→degraded；reviewHeadline 不依赖 enabled。

## 3. v14 变更摘要

1. readError>degraded；Review.tsx 先 readError 后 degraded；Section/matrix/G0-12 同真；normalizeReview(view,feedback) 拆参。
2. reportRunId 三态；G0-11 两例。
3. rows：turn-pipeline 下沉 domain、rows/review 120–140、rows ≤1470/硬 1500；platform 按文件 +57–101→3948–3992；fn.ge80 槽位；G0-10。
4. review active 探针（WhitelistReader.isReviewActive），inactive→off；G0-9 三探针；写门/curator 同用。
5. auto tick try/catch；governanceGate 所有者；no-pinned/review-disabled 仅 aux。
6. 差异五态/动作提示定稿；最新已保存/计数/无效注记。
7. viewStatus loading（含 refreshing）/error/ready；面板 error 冻结/重试旁注；更多说明逐字；modeOn null 空名单；开关表；关闭成功句；占位符/术语；G0-7/11/12。

## 4. 仍需注意/未验证

- G0-1..15 全未真机；readError+degraded 同真、TS 拆参 tsc、reportRunId 三态、review active 三探针、auto tick 同步抛、turn-pipeline 实际行数、platform 净增/rows 1410–1446 实跑、viewStatus refreshing、差异五态、modeOn null 空名单、safeReviewView 注入均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 静默；多 prepend（最低 rc5）；真实模型/桌面/8 语母语/390/暗色/读屏未验；真实模型发布硬门；lastSkip 已砍；COPY v14。
- v14 待第十三轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-12/R34-protocol.md`、`R35-architecture.md`、`R36-product.md`；本文件 `REVIEW-ROUND-12.md`。
- v13 冻结 `MODEL-WHITELIST-DESIGN.v13.md`（`2f1ad857…`）；v14 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v14.md`）；`COPY-DECK.md` v14。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
