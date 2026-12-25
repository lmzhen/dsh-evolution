# 模型白名单设计 v30 · 第二十九轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v30.md` sha256 `777071d2ee4b0064747b7b9d5b5030f5996cd7ffb26c2719f554a75795a71547`；`COPY-DECK.md` sha256 `3c26803186fc4eb2825310ee06ce4cb5a5110e99192d2d56dc4db20837cbf037`；评审期间未改。
- 仓库 HEAD `7befffaa3`；rc5 `42235f12`。
- 三位全新独立评审者：`reviews/round-29/R85-protocol.md`（**pass-with-nits**，0 高/0 中/11 低）、`R86-architecture.md`（**changes-required**，0 高/2 中/9 低）、`R87-product.md`（**pass-with-nits**，0 高/0 中/12 低）。协议/产品连续通过；架构两项中项：① `setNotice(null)` 只清一次，仍保留局部/命令双源，在途暂停/恢复的异步 `setNotice(ok)` 在清空后落盘仍盖住 skip `info`；② `requestHeader` 返回 `EpochHeader {config}` 原样当 ModelRoute，lastUsed 缺失时兜底失效→model-unknown。
- 结论：v31 修复架构两中项+低项后重拉第三十轮。

## 1. 中阻塞与 v31 裁决

| # | 发现（来源） | 回查/判断 | v31 修复 |
|---|---|---|---|
| 1 | R86-M1/R85-L1/R87-L1：`setNotice(null)` 只清点击时局部 notice；暂停/不再整理/恢复整理在途完成后的 `setNotice(ok)`（`Curator.tsx:77-78,83-84,89-90`）在清空后写回局部 ok；`notice ?? commands.notice` 仍让旧 ok/error 盖命令 info；hooks 串行只清命令 notice；G0-11 只覆盖已落定局部 ok | 实锤（`Curator.tsx:124`、`hooks.tsx:121-141`、`CommandsHandle.setNotice`） | **单源通知（根治）：删除 `Curator.tsx` 局部 `notice` state 与 `notice ?? commands.notice` 优先级；所有页面动作（暂停自动整理/不再整理/恢复整理/立即整理）统一写 `commands.setNotice`（`CommandsHandle` 已有 setNotice）；渲染只读 `commands.notice`**；命令三态原样透传（info 不折 ok）；`CuratorActionCtx`/setNotice 类型含 `info`；`:136` 三态；`hooks.tsx` 不改；G0-11 三类：**在途重叠（延迟 Promise：暂停/不再整理/恢复整理未落定时点立即整理 skip→两者落定后 banner 仍为最新 info 中性，旧 ok 不覆盖）**；已落定旧 ok→skip→info；同前置正常成功仍 ok 绿；加 `role=status` 断言；COPY §6 备注 |
| 2 | R86-M2：`session.requestHeader()` 返回 rc5 `EpochHeader {config:{provider,model}}`（`session.ts:189`、`types.ts:241-252`），v30:100 原样透传、v30:101 当路由用；lastUsed 缺失时兜底失效→model-unknown（fail-closed 非越权） | 实锤 | **`readRequestHeader` 归一**：取 `header?.config?.provider/model` 转非空字符串(trim) `{provider,model}`；缺/空/非字符串→`undefined`；**不把 EpochHeader 原样当路由**；`readLastUsed` 同样归一；投影缺失/null 且 requestHeader 有值→用归一后的 header 路由；G0-1/G0-3 加该用例 |
| 3 | R86 低：`run()` llm 字面缺 op/reason/route；deep-run 包装双列；deliver audited true→false discard 薄 listener 不可达；onInserted 抛/reject 断言；gate 懒读 route 归属；COPY:174/200 与 v30:239 v27 尾卫生；shared 余 5/platform 余 12 紧 | 实锤/建议 | `run()` llm 与 report 同构含 op/reason/route；**deep-run runner 包装 5–8 只在 rows 其他；rows/review 107–135 不含它**（总账 1407–1457 不变）；`normalizeCuratorRun`/`normalizeCurator` 仅保留普通对象 llm（坏值不保留/不抛）；G0-13 加 onInserted 同步抛/异步 reject 两例（不 ack(false)、仅记录/忽略）；G0-1/G0-3 加 header 归一用例；文档尾 v31/第三十轮清理；COPY v31 |

**结论**：第二十九轮 R85/R87 通过；R86 两项中项采纳；v31 重拉第三十轮。

## 2. 取舍说明

- 通知单源：删局部 state/优先级，四个页面动作全走 `commands.setNotice`（已有），渲染只读 `commands.notice`；在途重叠最后落定者（skip info）为最新；不依赖清空时点；G0-11 延迟 Promise 用例。
- header 归一：`EpochHeader.config`→ModelRoute|null；缺/空/非字符串 undefined；投影缺失+header 有值→用 header；fail-closed 保持。
- 低项：run llm 同构、deep-run 归属唯一、normalize llm 对象校验、onInserted 抛/reject 断言、文档尾/COPY 同步。

## 3. v31 变更摘要

1. Curator 单源通知（删局部 state/优先级，统一 `commands.setNotice`，渲染只读 commands.notice，三态/`.evo-notice.info`/role=status）；G0-11 在途重叠/已落定/正常成功三例+内容断言；COPY §6。
2. `readRequestHeader` 归一 `EpochHeader.config.provider/model`→ModelRoute|null；投影缺失+header 有值用例；G0-1/G0-3。
3. run() llm 含 op/reason/route；deep-run 归属唯一；normalize 普通对象校验；onInserted 抛/reject 断言；文档尾 v31；COPY v31。

## 4. 仍需注意/未验证

- G0-1..15 全未真机；G0-10 需 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript` +R01；单源通知在途重叠/role/中性色/DOM、header.config 归一/投影缺失兜底、onInserted 抛/reject、390 de/ru、8 语/母语、platform/rows AST 均需实测。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 静默；未审计会话不触发；多 prepend（最低 rc5）；真实模型/桌面/8 语母语/390/暗色/读屏未验；真实模型发布硬门；lastSkip 已砍；COPY v31。
- v31 待第三十轮全新独立评审；通过前不进入实现。

## 5. 归档

- 报告：`reviews/round-29/R85-protocol.md`、`R86-architecture.md`、`R87-product.md`；本文件 `REVIEW-ROUND-29.md`。
- v30 冻结 `MODEL-WHITELIST-DESIGN.v30.md`（`777071d2…`）；v31 写入 `MODEL-WHITELIST-DESIGN.md`（冻结 `.v31.md`）；`COPY-DECK.md` v31。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
