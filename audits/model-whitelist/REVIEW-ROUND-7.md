# 模型白名单设计 v8 · 第七轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v8.md` sha256 `59b417dd8bbd3023e3e385d4a0c5780b55b7093e718efa941387db71ce303c30`；`COPY-DECK.md` sha256 `64435556307f26f73ba9220264c1dd1c46382d120fef66eec74ba03890dcd90f`；评审期间未改。
- 仓库 HEAD `7befffaa3`；设计基线 `0f1257a09`；rc5 源码 `42235f12`。
- 三位全新上下文独立评审者：`reviews/round-7/R19-protocol.md`（0 高/2 中/7 低）、`R20-architecture.md`（0 高/3 中/7 低）、`R21-product.md`（1 高/5 中/9 低）；均 **changes-required**。
- 结论：v8 骨架与上轮修复主体被认可；仍有 1 高（§8 发布硬门旧句自相矛盾）与中项（degraded 旧句残留/route 级降级、curator 选择性 readError 真值表与 off 路由、预算/函数闭合、保存/回读区分、恢复默认坏名单/草稿、非布尔 mode 开关、发布/G0 细节）。v9 全部修复后重拉第八轮。

## 1. 高/中阻塞与 v9 裁决

| # | 严重度 | 发现（来源） | 回查/判断 | v9 修复 |
|---|---|---|---|---|
| 1 | **高** | R21-H1：§8 Slice 3 仍写“拿不到真实模型→发布说明标未验证”，与 §8.1/§9/COPY“不发布，除非用户明确豁免”矛盾 | 实锤（v8:335 vs :341/:349/COPY:187） | 删除 §8 旧句；统一 **拿不到真实模型证据不发布，除非用户明确豁免，且发布记录写明豁免范围**；COPY/§9 同步 |
| 2 | 中 | R20-M1/R21-M1：v8:167 仍写降级 view `enabled=false`、空统计、`refreshFailure`、`whitelistView(...,'aux')`；与 0.4/副本冲突；`ReviewViewPayload` 必填字段迫使合成；Section/ReviewPage 可能误显停用/假字段 | 实锤（v8:167、:50/:177、COPY:45/:122；contract:103） | `ReviewViewPayload` 改**正常/降级判别式**（降级 `{degraded:true, whitelist?:...}`，不合成 enabled/统计/aux）；`safeReviewView` 包 settings+analyze；rows 一律 `whitelistView(snapshot, degraded?undefined:v.mode, degraded)`；`degraded` 服务端唯一标记；ReviewPage/Section 先判 degraded 短路只重试；明确与 query `refreshFailure` 边界（degraded 优先；不显示“仍显示上次内容”假话）；shared 契约清单补 degraded/CuratorViewData.llm；G0-12 DOM |
| 3 | 中 | R19-M1/R20-M2/R21-M5：curator/condense 选择性 readError/route 未定义；off 时 gate 强求 route 会破坏旧行为（选择性 curatorProvider/Model 读错应由端口 try/catch 降级 NEEDS_LIVE_SESSION、确定性规则照常）；仅白名单键错时 gate 需 fail-closed 且文案准确 | 实锤（`curator/service.ts:365-370,299-321`、`curator-model.ts:14-25`、v8:51/148-150） | gate 返回 total `{allowed, route?, reason?}`；**off → allow 且不解析 route**（保留旧行为：端口内 helper/try 降级；不把自动 tick 打挂）；on 合法→route∈models→allow(route)；on-empty→empty-list；on 读错/route 解析抛错→read-error；on 坏→config-invalid；不在→not-allowed；`complete(input, route?)`：on 允许必传 route，off 允许不传走旧 helper；拒绝时 route 可省；nominate/condense 按 reason 专用文案+诊断 `{op,route?,reason}`；read-error 明确 `无法读取模型白名单配置…`；G0-12 selective whitelist 键错 0 调用/0 写/artifact 不变；选择性 curatorProvider/Model 错+off 保持旧行为；全键故障不 skip；G0-11 反向断言 |
| 4 | 中 | R19-M2：view 总可渲染未包 route 级 `feedbackViewOf(deps)`（`routes.ts:376`，可抛）；`curator.view` 新增 `svc.report()` 无 try/catch（artifact 读失败拖垮整理页）；查询失败/旧缓存时 Section 旧分支隐藏两 V1 字段或用旧值当实时 | 实锤（`routes.ts:376,393`、`feedback-service.ts:150,185-191`、`service.ts:268-282`） | `feedbackViewOf` 失败→空 feedback + `degraded:true`（不拒绝整个 review.view）；`curator.view` 的 `report()` try/catch 失败→不返回 `llm`（其余正常）；Section 用 `viewStatus`：loading→`正在读取白名单状态…`（暂禁开关/字段）、error→degraded/readError 只重试；不隐藏子节、不把旧值当实时；G0-12/G0-11 各补一条 |
| 5 | 中 | R21-M2：保存失败 vs 回读失败两份文案同时认领；面板 readError 文案“请关闭面板后重试”与面板内重试/自动关面板矛盾 | 实锤（v8:56/COPY:59 vs v8:246/COPY:87；COPY:46） | **写失败**→`保存失败，请重试。`（保草稿/面板、可重试）；**写成功但回读失败**→`保存结果未确认，请刷新后核对；未保存的修改仍保留。`（不盲重试；保草稿/可刷新/取消）；两场景独立行/测试；面板 readError 文案 `暂时无法读取模型白名单配置，不能保存修改；已保存的内容没有被改动。可以重试，或关闭面板（不保存）。` |
| 6 | 中 | R21-M3：`["bad"]` 坏名单下“空”判定错，恢复默认只关模式/清不了坏值；`invalidCount>0` 即 dirty 与“或恢复默认”承诺冲突；dirty/busy 提示混用 | 实锤（v8:162/241 vs COPY:47/51） | 重置的空=`count===0 && invalidCount===0`；`invalidCount>0` 走非空清空确认/成功句；`["bad"]` 不显示“没有可清空的模型”；`draft !== savedValid`（用户改勾选）或 busy 时禁用重置；**仅 invalidCount>0 且 draft===savedValid（修复态）允许重置**（显式放弃坏值）；干净面板重置成功后关面板/清草稿/已选 0；`关闭白名单模式？` 默认焦点取消/Esc 回按钮；busy 用 `正在保存，请稍候。`；测试 `["bad"]`/空/草稿/模式× |
| 7 | 中 | R21-M4：非布尔 mode 的 on-invalid 开关值/方向未定义（被当已开启点关写 false，或显示已关闭却走关闭）；`state`≠off 直接关只对 mode===true 成立 | 实锤（v8:159/171/COPY:96/123） | `whitelistView` 增 `modeOn: true|false|null`；开关：`readError/degraded/modeOn===null`→**隐藏开关/字段**（非布尔 mode 不谎称、不写 false）；`modeOn===true`→显示已开启，点击 `set mode=false`（含 on-empty/on-invalid(mode true)；仅 busy；dirty 可关）；`modeOn===false`→显示已关闭，点击走 off→on 校验；测试四态 |
| 8 | 中 | R20-M3/R19-L6：预算/函数未闭合：rows 1450 vs 1443–1453；SettingsPage 80 + dirty/5 props 无提取；shared 未逐项计 degraded/CuratorViewData.llm；scripts V1 硬编码 | 实锤（实测基线） | rows 目标 **≤1460**（1443–1453；超 1460 兜底再迁 helper/停下 DCR）；`SettingsPage` ≤100（同 ge80 槽，优先抽 `SettingsLayout` ≤90；不新增 ≥80）；shared 逐项 8–12+6–10+3–5+2–4=+19–31；scripts 计 verify-parity V1 硬编码 360/99/44 修改 ~10–20 行；G0-10 AST |
| 9 | 中/低 | R20/R21/R19 低项：skip 白话重复/旧 `models`；summaryOf 与 llm.message 多载体/`plainCuratorSummary` 吞后缀；evaluateDelivery 与编排顺序；whitelistFailureReason 内联；attach 伪代码顺序；degraded 与 refreshFailure；condense settings/dry-run；V1 非既成机制；更多说明/G0-11 路由路径（E2 none 不在设置卡）；G0-11 自动 tick 可能空过；面板/查询/恢复默认细节 | 实锤/建议 | skip 统一外层 `（本轮模型：…）`、not-allowed 只列差集 `本轮使用了名单外的模型：{disallowed}。`、三字段各自≤80；`llm.message` 为唯一显示载体、`run().message`/`lastResult`/`plainCuratorSummary` 原样保留/优先 llm.message、`summaryOf` 不承担 skip；nominate 句补下一步；`evaluateDelivery` 纯函数顺序 vs 编排归一写明；`whitelistFailureReason` 全调用点统一；attach 先检查再 effect；auto-delivery 单 ack 注入；degraded 与 refreshFailure 边界；condense settings 全键故障沿用旧失败/dry-run 返回 content；V1 显式改 verify-parity 硬编码/sha；更多说明/G0-11 路径（profile 配置，不在设置卡；仍不可见→停下）；G0-11 自动 tick 显式启用 llmReview 走真实 tick、不能空过；tick readCuratorSettings 同步抛属既有失败；Section view 加载/失败态；createCuratorModelPort(llm) 用点/stub 全量补 |

**结论**：1 高 + 中项全部采纳，无驳回；C′ 主线保持。

## 2. 取舍说明

- **gate 读错/off 路由**：off 不解析 route（保留 0.78 端口内 try/catch 降级与确定性规则）；on 才需 route；仅白名单键 readError（curator 设置可读）→ gate deny read-error + 明确文案，不误报“不在名单/名单无效”；全键故障沿用既有失败。
- **route 级降级**：feedback/curator.view report 各自 try/catch，不让单点读失败拖垮整页；Section 查询 loading/error 显式，不旧值当实时。
- **保存/回读二分**：写失败可重试；读回失败不盲重试；测试独立。
- **坏名单恢复默认**：空=合法+坏都 0；修复态允许重置；用户改勾选时禁用；`["bad"]` 明确清空路径。
- **非布尔 mode**：开关隐藏（不谎称）；mode===true 才可关；mode false 开启校验。
- **预算**：rows ≤1460；SettingsPage ≤100（同 ge80 槽）；shared 逐项 +19–31；scripts 计入 V1；AST 实测。
- **发布硬门**：真实模型证据不发布（除用户明确豁免并记录）；§8/§8.1/§9/COPY 统一。

## 3. v9 变更摘要

1. 发布硬门统一；§8 旧句删除。
2. degraded 判别式 payload；safeReviewView 全组装；rows 统一 null；ReviewPage/Section 短路；不合成 enabled；refreshFailure 边界；G0-12 DOM。
3. gate total/off 不解析 route/on route 必传；选择性 readError/curatorProvider 旧行为；reason 专用文案/诊断；G0-12/G0-11。
4. feedbackViewOf/curator.view report 降级；Section viewStatus loading/error。
5. 保存失败 vs 回读失败；面板 readError 文案。
6. 坏名单重置空/dirty/修复态/成功句/焦点/测试。
7. modeOn/开关四态；非布尔 mode 隐藏开关、不写 false。
8. 预算 rows ≤1460/SettingsPage ≤100/shared 逐项/scripts V1；G0-10 AST。
9. 低项：skip 白话/差集/截断；llm.message 单一载体/normalize/ResultCard/工作台/命令；evaluateDelivery 顺序；attach/ack；condense dry-run；V1 硬编码；G0-11 路径/自动 tick 真实；Section view 源；test stubs；COPY v9。

## 4. 仍需注意/未验证

- G0-1..G0-15 全未真机；feedback/curator.view 降级、全键/选择性故障、gate off/on/readError、自动 tick 真实路径、save/readback 分支、坏名单恢复、modeOn、预算 AST、DOM 断言均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式不半途终止；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 不触发不记诊断；多 prepend 加载顺序（最低 rc5；rc4-clean 源证未真机）；默认治理路由 fresh 可见性（profile 配置路径）；真实模型/桌面/8 语母语/390/暗色/读屏未验；真实模型为发布硬门（除用户明确豁免）；预算 AST；lastSkip 已砍；COPY v9。
- v9 待第八轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-7/R19-protocol.md`、`R20-architecture.md`、`R21-product.md`；本文件 `REVIEW-ROUND-7.md`。
- v8 冻结 `MODEL-WHITELIST-DESIGN.v8.md`（`59b417dd…`）；v9 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v9.md`）；`COPY-DECK.md` v9。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
