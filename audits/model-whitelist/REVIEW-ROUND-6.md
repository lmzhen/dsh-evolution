# 模型白名单设计 v7 · 第六轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v7.md` sha256 `69545fb0d999d8125cc60fc94abc261b80a1ed392fa582bc7ddf9c33993ae1b0`；`COPY-DECK.md` sha256 `694ea240103f09fa45d7fe9ad635ea6e36d4fae8c98f4c7c57ee2825152ab0ee`；评审期间未改。
- 仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；设计基线 `0f1257a09`；rc5 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- 三位全新上下文独立评审者（未继承前五轮）：`reviews/round-6/R16-protocol.md`（0 高/4 中/4 低）、`R17-architecture.md`（0 高/3 中/6 低）、`R18-product.md`（0 高/5 中/13 低）；均 **changes-required**。
- 结论：v7 无高严重度；中项集中在三件事：**readError/degraded 只修到一半**、**curator/condense 在配置全坏/自动 tick 可见性上仍不闭环**、**部分文案/布局/恢复默认细节**。v8 全部修复后重拉第七轮。

## 1. 中阻塞与 v8 裁决

| # | 发现（来源） | 回查/判断 | v8 修复 |
|---|---|---|---|
| 1 | R16-M1/R17-M1/R18-M2/M3：`view()` 只包 settings；`analyze()` 同源读配置会抛；降级 view 未进契约/消费，`refreshFailure` 是 query 层字段；ReviewPage 仍渲染空统计/空态；readError 下开关“隐藏 vs 禁用”两说；settings-only 失败 fallback aux 误报 inject/停用 | 实锤（`service.ts:587-590`、`analyzers.ts:184-185,69-87`、`query.ts:106`、`Review.tsx:47`、`shared/contract.ts:103`） | `ReviewViewPayload` 增 `degraded?: true`；`safeReviewView` **包住整个 view 组装（settings+analyze）**，失败返回最小降级数据；rows 仍尽量附 `whitelistView(readWhitelist, undefined, true)`；ReviewPage/Section 对 `readError \|\| degraded` **短路**：只渲染专用文案+`重试`，不渲染统计/发现/空态/开关/字段；readError/degraded 时**隐藏**开关与字段（不是“禁用开关”——二值开关位置会泄露开/关）；不合成 enabled=false 当真实状态；`whitelistView` 增 `degraded`、reviewMode 可为 `null`（不再用 `'aux'` fallback 做判定）；G0-12 真 rows/全键/选择性 settings 失败；copy 增加 degraded 文案 |
| 2 | R16-M2/R17-M2：curator/condense 全键 config 读错时到不了 gate/skip（`#settings`/`readCuratorSettings` 先抛；route 无来源）；`available()` 若调 createPort 会读配置先抛 | 实锤（`service.ts:365-370,135-141`、`rows/curator.ts:66-74`、`curator-model.ts:14-25`） | **范围收窄（方案 B）**：readError 只属于 review 自动/aux/view/写门；curator/condense 全键配置故障**沿用既有失败语义**（自动 tick 现有忽略/失败、手动命令报错；不调模型/不写，因为设置/路由无法解析；不宣称 `MODEL_WHITELIST` skip、不写 skip 文案）；从矩阵删“curator readError→skip”；`governanceGate` 只在配置可读时提供 route（`readGovernanceRoute(config)` 可抛，沿用既有错误）；`available()` **只探测 llm**；`createCuratorModelPort(llm)` 不再收 config；G0-11 测可读配置白名单；G0-12 测全键失败时 curator 既有失败语义；copy/更多说明不承诺 curator readError skip |
| 3 | R16-M3/R17-M3/R18-M1：自动 tick skipped 到工作台/`curator report` 无载体：`CuratorViewData` 仅 `{status,suppressed}`、routes 不返回 report/llm、`summaryOf` 被 `plainCuratorSummary` 重排丢弃、`curator report` 只 JSON dump | 实锤（`routes.ts:377-393`、`shared/contract.ts:109-111`、`service.ts:402-414`、`run.ts:139-141,251`、`client/models/curator.ts:54-87`） | `shared/contract.ts` `CuratorViewData` 增 `llm?: {status, code?, message?}`；`platform/routes.ts` 的 `curator.view` 从 `svc.report()` 取最新 report 的 llm 安全子集返回；`normalizeCurator`/`Curator.tsx` 消费并显示“上次结果”message；`curator report` 命令输出白话 `llm.message`（无则 JSON/既有）；`summaryOf`/run.message 保留；ResultCard 显示 message（不二选一）；G0-11 断言自动 tick 后 `curator.view`/工作台 DOM 可见跳过文案；列 `routes.ts`/`shared/contract.ts`/`client` 改动与预算 |
| 4 | R16-M4：condense “gate 拒绝不读不写”与 readDoc 在 gate 前矛盾 | 实锤（v7 §3.4） | 统一：condense 允许 gate 前**一次 `readDoc` 存在性读取**（不修改、不写；`SKILL_NOT_FOUND` 优先）；gate 拒绝后不再读/不写/不调模型；G0-11 断言 `complete` 0、`write.execute` 0、artifact 不变、`readDoc` ≤1；copy 保持“技能内容未改动、未写回” |
| 5 | R18-M4：整体目录失败“只显示本条+重试”与已保存项仍可取消/保存/I7 冲突 | 实锤（v7:231/COPY:73 vs v7:62,232/COPY:68） | 限定：整体失败时**目录状态/候选区**只显示失败+重试；**已保存条目分组仍显示**且可取消勾选；保存仍可用（保存已保存集合/规范化修复/取消移除；绝不清空）；不显示空 groups/“请先配置提供方”；copy 同步 |
| 6 | R18-M5：condense 诊断/命名残留：“负责挑选的模型”用于改写、§4 只写了 nominate 白话、更多说明未点名压缩命令 | 实锤（COPY:135/164） | condense 用 `负责改写的模型`；诊断 `curator.model-whitelist-skip` 按 `op` 分支：nominate→`自动整理已跳过模型挑选：…`；condense→`已跳过技能改写：负责改写的模型（{route}）不在白名单或名单无效；技能内容未改动，未写回`；更多说明点名“手动压缩技能（/evolution condense）和整理里用模型挑选或改写候选”；COPY §4/§6/§2.1 同步 |
| 7 | R16 低/中边界：I1 “关闭完全一致”在全键 readError/带 pinned 旧 aux 不成立；audited 子代理/job child 在 readError/settings 抛错时仍写 skip 诊断（与 not-foreground 无诊断冲突）；routeKey `\0` 理论碰撞；on-invalid “已开启”对非布尔 mode 过实；G0-12 全键故障可能在 runtime 启动即死（`rows/runtime.ts:51`） | 实锤/合理 | I1 注明：off 仅指可读 mode false/undefined；全键 readError 属 fail-closed 非 off；关闭前已入队带 pinned 的 aux 关闭后仍用 pinned（不属“关闭前无此队列”的旧行为，文档/矩阵写明）；auto-delivery 在 `off` 后、readError/settings 前先判**前台**：非前台直接静默返回（不记诊断、不调 turnEnd），子代理/job child 读取全错也无 skip 诊断；写门独立 fail-closed；`routeKey=JSON.stringify([provider,model])`（无拼接碰撞）；on-invalid copy 去掉“已开启”，用 `模型白名单配置无效：自动复核不会运行，模型通过插件工具写入也会被拒绝`（非布尔 mode 不谎称开）；G0-12 改为“正常启动后故障注入/rows harness”，启动期 `rows/runtime.ts:51` 失败单列（属启动失败，不属本功能 readError） |
| 8 | R18 低项 + R17 低：not-allowed 白话重复/`models` 旧字段；`'aux'` fallback 字面；恢复默认 mode-off 清空失败/空+mode-on 关闭失败/busy 文案缺失；更多说明缺压缩/run_code/脚本/读记忆；skill_manage `<action>` 缺失 fallback；面板 readError 重试/丢弃草稿/回读失败边界；key 数约数/ResultCard 二选一；disabled>inject 未提示；G0-5/G0-7 回写未点名、G0-11 默认治理路由不可见时手工路径不具体；condense 依赖 `evolutionCurator` 行；attach 伪代码 `ctx.effect` 检查位置；auto-delivery ack 双入口；rc4-clean 也有 prepend 不写旧宿主实测 | 实锤/建议 | 文案/设计全部修正：skip 白话统一 `（本轮模型：{roundModels 或 “未知”}）`、not-allowed 只列差集；detail 截断用 `roundModels/whitelist/disallowed` 各自≤80 总长、删除旧 `models` 措辞；`reviewMode` null 代替 `'aux'` fallback；新增恢复文案 `清空模型白名单失败，请重试。`、`关闭白名单模式失败，请重试。`、busy `正在保存，请稍候。`、discard draft `已重新读取配置；未保存的修改已丢弃。`、回读失败 `保存结果未确认，请刷新后核对；未保存的修改仍保留。`、only-bad-dirty `放弃修复无效的模型名单？`；更多说明补 `手动压缩技能（/evolution condense）`、`命令行/脚本/run_code`、`读取记忆视图`；`<action>` 缺失/非法用 `action=unknown`（skill_manage 写工具模板；memory 无 action）；诊断 toolText `未指定动作`；ResultCard 显示 message；G0-11 默认路由不可见时明确路径：在 DSH 模型提供方中加入/启用 `deepseek-official/deepseek-v4-pro`，或在设置把 `curatorProvider/curatorModel` 配成名单内且目录可见的模型；仍不可见→G0-11 不通过、停下升版，不假设可点选；G0-5/G0-7 结果回写 docs/runbook；condense 文件清单注明依赖 `evolutionCurator` 行（标准 all/host 恒含）；`createCuratorModelPort(llm)` 只探测 llm；attach 检查 `ctx.on/ctx.effect` 在调用 effect 前；auto-delivery 统一 `ackDelivery` 注入（不双入口）；rc4-clean prepend 源证但未真机，不写“旧宿主实测” |

**结论**：第六轮 0 高；中项全部采纳；无中项驳回；C′ 主线保持。R18 发布诚实性：真实模型证据为发布硬门（用户“真机验收才算过”），拿不到不发布，除非用户明确豁免；v8 §8 写明。

## 2. 取舍说明

- **curator/condense readError 采用方案 B（范围收窄）**：不为了“全链路 fail-closed”而重构 curator 的配置读取时序；全键 config 故障时现有 curator 失败语义（不调模型/不写/命令报错/自动 tick 既有忽略）已阻止写入，不属白名单 skip；readError 专属保留给 review 自动/aux/view/写门；文档/文案一致，G0-11/G0-12 分别验证。
- **ReviewPage/Section readError/degraded 短路**：只显示专用文案+重试，不渲染空统计/空态/开关/字段；**隐藏**而非禁用；degraded 与 readError 都按“读不到状态”处理；不合成 enabled=false。
- **自动 tick 可见**：`CuratorViewData.llm` 是唯一服务端→客户端载体；`curator.view` 从最新 report 取安全子集；命令/report 打印白话 message。
- **整体目录失败**：保留已保存组与取消/保存（I7）；只收缩目录候选区。
- **condense**：允许 gate 前一次 readDoc 存在性读取（不写）；gate 后不读不写不调模型；文案“负责改写”区分挑选。
- **发布**：真实模型证据是硬门；未验证只能作为用户明确豁免项，不能默认带过。

## 3. v8 变更摘要

1. `ReviewViewPayload.degraded?`；`safeReviewView` 包整个 view 组装；rows `whitelistView(snapshot, reviewMode?, degraded?)`；readError/degraded 短路隐藏开关/字段/统计/空态只重试；copy degraded 文案；G0-12 真 rows/选择性 settings 错；不合成 enabled=false。
2. curator/condense readError 范围 B；`createCuratorModelPort(llm)`/`available` 只探测 llm；`readGovernanceRoute(config)` 独立；gate route 仅在可读配置；矩阵/文案/G0-11/12 更新。
3. `CuratorViewData.llm` + `curator.view` report 子集 + `normalizeCurator`/`Curator.tsx`/命令 report 白话；G0-11 DOM。
4. condense `readDoc`≤1/不写/不调模型；`负责改写` 文案/诊断 op；更多说明点名 condense/run_code/脚本/读记忆。
5. 整体目录失败只收缩目录候选区；已保存组可取消/保存。
6. 前台优先于 readError/settings（非前台静默）；I1 例外注记（全键 readError/带 pinned 旧 aux）；routeKey JSON；on-invalid 去“已开启”；G0-12 启动期 vs 故障注入。
7. 文案：not-allowed 差集/本轮模型；recovery/busy/discard/readback/only-bad 文案；action=unknown；ResultCard message；G0-11 默认治理路由不可见的具体路径/停下条件；G0-5/7 回写；condense 依赖行；attach/ack 伪代码；rc4 note；预算/shared +15–25、rows 1443–1453 实测。
8. G0-1..15 更新；发布硬门真实模型（或用户明确豁免）；COPY-DECK v8。

## 4. 仍需注意/未验证

- G0-1..G0-15 全未真机；prepend 多 listener、全键/选择性 config 故障、safeReviewView/total、curator readError 既有失败、`CuratorViewData.llm`、gate/route、condense readDoc/gate、宽松 schema、ALS/projection、remote.models fresh、预算 AST 均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式不半途终止；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 不触发不记诊断（含 readError）；多 prepend 加载顺序（最低 rc5；rc4-clean 源证未真机）；默认治理路由 fresh 可见性 G0-11。
- 真实模型/桌面/8 语母语/390/800/暗色/读屏未验；真实模型为发布硬门/用户豁免；预算 AST；lastSkip 已砍；文案以 COPY v8 为准。
- v8 待第七轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-6/R16-protocol.md`、`R17-architecture.md`、`R18-product.md`；本文件 `REVIEW-ROUND-6.md`。
- v7 冻结 `MODEL-WHITELIST-DESIGN.v7.md`（`69545fb0…`）；v8 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v8.md`）；`COPY-DECK.md` v8。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
