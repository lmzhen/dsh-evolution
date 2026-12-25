# R18 · 产品 / 语义 / 发布 / UX 独立评审（第六轮，模型白名单 v7）

- 评审对象：`MODEL-WHITELIST-DESIGN.v7.md`（本地重算 sha256 `69545fb0d999d8125cc60fc94abc261b80a1ed392fa582bc7ddf9c33993ae1b0`，与任务给定一致）、`COPY-DECK.md`（sha256 `694ea240103f09fa45d7fe9ad635ea6e36d4fae8c98f4c7c57ee2825152ab0ee`，一致）。评审期间两文件未改。
- 仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa`；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`（均本地核对短哈希）。
- 方式：只读。未运行宿主/浏览器/安装/单测/构建，未改任何源码、配置或其它报告，仅写本文件。下文“实锤”均为读码/读文档所得，不冒充实机结果。
- 透镜：产品 / 语义 / 发布 / UX。上一轮 R15 已逐条读过并独立回查（不引用 R13/R14 的结论作为依据）。

## Verdict

**`changes-required`**（0 项高、5 项中、13 项低/可选）。

v7 把上一轮 R15 的 M2（开关方向）与 M3（skip 字段归属）主语义真正修好，M1 的 Section 终态、M4 的主输出（condense 专句）和多数低项也明显收敛；但仍有 5 个中等阻塞：**自动 tick 的跳过文案到工作台“上次结果”/`curator report` 的载体未闭环（M1）、ReviewPage 的 readError 仍渲染空统计与“还没有复核记录”（M2）、readError 下 Section 开关“隐藏”与“禁用”两说（M3）、整体目录失败面板“只显示本条+重试”与“已保存项仍可取消”冲突（M4）、condense 诊断白话在 COPY-DECK 内自相矛盾且仍称“负责挑选的模型”（M5）**。按“无高/中阻塞才通过”的规则不能放行。修掉 M1–M5 后升 v8 重拉全新评审即可，不需要重推方案。

---

## 1. 上一轮 R15 要求关闭核对（不预设已修）

| R15 项 | v7 实际 | 判定 |
|---|---|---|
| M1 readError 终态 | Section 不渲染摘要/选择/保存/恢复默认、只看优先级 0+重试；面板打开后冻结不写 `[]`；auto/aux 先 `readWhitelist`，readError 不读 settings；`view()` 降级可渲染；文案与 COPY 逐字一致（v7:29,149,158；COPY:44-45,116） | **部分关闭**。Section 文案/冻结方向对；但开关“隐藏/禁用”冲突（M3），ReviewPage 只换标题、正文仍是空统计（M2），面板重试恢复的丢弃草稿提示无文案（L7） |
| M2 开关方向 | 先看 `state`：`state!=='off'`（on/on-empty/on-invalid）→直接 `set mode=false`，不查 enable/名单/inject，仅 busy 阻止，dirty 不阻止关闭；仅 `off→on` 查 enable/inject/dirty/reviewModeDraft；readError 禁用（v7:30,147,241；COPY:91-100） | **已关闭**。COPY 条件表含 on-empty/on-invalid→关闭、dirty→关闭；测试列了 on-empty/on-invalid→off、dirty 时 on→off 允许/off→on 阻止（v7:311）。用户点已开的开关就是关闭，语义清楚 |
| M3 skip 诊断字段 | `{reason, roundModels, whitelist, disallowed}`；`roundModels`=本轮全部 assistant 路由、`whitelist`=快照合法名单、`disallowed`=差集；not-allowed 只列 `disallowed`；测试含单弱/混合/空/读错快照（v7:36,167,173；COPY:130-131,137） | **主语义已关闭**。字段定义与“不把名单内强模型说成名单外”已成立；残留外层重复“本轮模型”与设计/COPY 外层不一致（L1）、截断规则旧字段名/两说（L2） |
| M4 condense 文案 | condense 专用句：`已跳过技能改写：…不在白名单或名单无效；技能内容未改动，未写回。把该模型加入白名单或关闭白名单模式后可重试。`；自动/手动 run 用“自动整理已跳过模型挑选”；condense 先 available→readDoc(`SKILL_NOT_FOUND`)→gate→model；拒绝不读不写、dry-run 不调（v7:31,33,139,175；COPY:135,162,165） | **主输出已关闭**（操作名/未改动/未写回/下一步都在，顺序对）；但 COPY §6 的诊断白话又写回“自动整理用模型挑选候选”（M5），condense 仍称“负责挑选的模型”（M5/L5），更多说明未点名压缩（L5） |
| L1 统一「通过插件工具」 | 逐处检索两文件 `通过插件`：所有用户可见承诺/状态/诊断/错误句均为「通过插件工具」；仅设计正文的范围定义出现“通过插件写入工具（memory/skill_manage）”（v7:3,67），非用户文案 | **已关闭** |
| L2 设计与 COPY 状态句逐字 | 优先级 0–5 六句逐字一致（v7:158-163 vs COPY:116-121；含 `·`、`；`、句号）；关闭成功句只在 COPY:49，v7 用“关闭成功句与 COPY-DECK 一致”的指针，不再留旧句 | **已关闭**（关闭句以 COPY 为唯一母稿，可接受） |
| L3 工作台 vs 手动整理矛盾 | COPY:20 改为“合并命令、工作台与其他不经模型的操作、等待你确认的待批事项不受影响；自动整理和手动整理里凡是用模型挑选或改写候选的步骤……”——“工作台”由“不经模型的操作”限定，与“手动整理被门控”不再矛盾 | **已关闭**；覆盖范围仍缺预压缩（L5） |
| L4 run_code/脚本、读记忆 | COPY:20 仍只写“通过命令行或文件工具直接改磁盘上的技能/记忆文件、改数据库，或者外部同步导入”；只写“查看和搜索技能不受限” | **未关闭（低）**：设计 §1.3 明列 run_code；用户确认允许“读记忆视图”；见 L5 |
| L5 加载中两说 | 加载中已保存项按 ids 正常显示、不标不可用、不算第 2 组；失败/无服务/provider failures 才进第 2 组 `暂时无法核对`（v7:229；COPY:67-72） | **两说已消**；但整体失败时“只显示本条+重试”与已保存项可取消冲突（M4） |
| L6 整体失败空 groups | 整体失败不显示“请先配置提供方”；仅 ready+无 failures+groups 空才显示空态；provider failures+空 groups 显示 `暂时没有可新增的模型；已保存的仍保留。`（v7:231；COPY:73-77） | **误诊已修**；但“只显示本条+重试”与 I7/§5.2 #5 冲突（M4） |
| L7 坏条目 dirty 确认文案 | 仍统一 `放弃未保存的模型选择修改？`（COPY:84）；`invalidCount>0` 自动 dirty 时用户未改勾选也看到“修改”二字 | **未处理（低）**，见 L12；非空+草稿恢复默认由 dirty 禁用覆盖，已写死 |
| L8 恢复默认失败/焦点 | 非空确认默认焦点取消、Esc 回触发按钮、模式开两步安全顺序与两条失败句已写（v7:151；COPY:50-57） | **部分关闭**：mode off+非空清空失败无文案；on-empty 仅关模式失败复用“未清空模型白名单”不准确；busy 提示误用 dirty 句；见 L4 |
| L9 reviewModeDraft 实际值 | `drafts['reviewMode']!==undefined && drafts['reviewMode']!==whitelistView.reviewMode`；`reviewMode` 取同一次 review view 的 `v.mode`；等值清、被拒清、恢复已保存值清（v7:43,118,156,242） | **主规则已关闭**（默认 aux 由 v.mode 归一覆盖）；§3.6 残留 `'aux'` 字面（L3） |
| L10 raw action / attach-failed | attach-failed 改为抛出白话 Error、走启动错误日志、不再写“查看诊断”（v7:34,176；COPY:136；与 `rows/runtime.ts`/`attachToolEvents` 可观察方向一致） | attach-failed **已关闭**；诊断 `技能写操作（{action}）` 仍展示 `write_file`/`pin` 等英文 action（L6） |
| L11 精确 key 清单 | 仍为“约 75–85 条（以本文件逐条 key 为准，精确计数在实现前固定）”（COPY:171；v7:213），无逐条 `key｜中文` 表 | **未固定（低）**，见 L8；与任务给的“约 75–85、实现前固定”口径一致，不单独阻塞 |
| L12 disabled+inject | 优先级 3 disabled 仍优先于 inject，且不说“即使重新启用，inject 也不会自动复核” | **未处理（低/可选）**，见 L9 |
| L13 默认治理路由可见性 | G0-11 明确要求 fresh profile 目录可见/可勾选；若不可见，文档说明手工加入/选择方式，不假设可点选（v7:45,319,322） | **已列为硬门，但兜底不具体（低/需验证）**，见 L10；若 G0-11 失败且无手工路径，升为中 |

---

## 2. 高 / 中 / 低清单

### 高严重度

无。

### 中严重度（阻塞；必须修）

#### M1. 自动 tick 的 skipped 文案到“工作台上次结果 / `curator report`”的载体仍未闭环，`normalizeCurator` 无数据可读

位置：v7:33,141,269；COPY:162；§6.1 文件/依赖清单（v7:252-283）。

事实链（全部读码/读稿）：
1. v7:141 写“`normalizeCurator` 读最新 report 的 `llm.message`；工作台‘上次结果’/`ResultCard`、命令 `curator run`/`curator report`、condense 输出均显示；auto tick 通过 report 端到端可见；`status()` 不声称含 typed llm”。COPY:162 同要求“命令/ResultCard/工作台‘上次结果’/`curator report` 显示”。
2. 但 `CuratorViewData` 只有 `{status, suppressed}`；`platform/routes.ts:377-394` 的 `curator.view` 只返回 `svc.status()`（状态+最近 runs 的 `result: Record|null`）与 `scan` 派生 plan/lifecycle，**不含 report 内容，也不含 llm.message**；`client/models/curator.ts:54-68` 的 `normalizeCurator(data)` 只映射 `data.status`/`data.suppressed`，没有 report 可读。
3. 自动 tick 路径 `rows/curator.ts:66-71` 是 `void service.run().catch(() => {})`，结果被丢弃；唯一能留下 `llm.message` 的是持久化 report（`domain/curator/run.ts:244`）。工作台“上次结果”目前取 `lastSummary` 经 `plainCuratorSummary`（`Curator.tsx:127,131`）；`client/models/curator.ts:78-86` 对 `/^run:/` 的 summary 重新拼“过期/归档/…”计数，**即使 `summaryOf` 把跳过句并进 `lastSummary`，也会被这里重排丢掉**。
4. `domain/curator/report.ts:139-141` 的 `summaryOf` 入参是 `Pick<CuratorReport,'dryRun'|'staleCandidates'|...>`，不含 llm/message，返回固定 `run: stale:0 archived:0 ...`。v7 只说“`summaryOf`/`run().message` 并入”，没有定义新格式，也没改 `plainCuratorSummary`。
5. `platform/commands.ts:142-148` 的 `formatResult` 只认顶层 `message` 或字符串 `report`，否则 JSON；`curator report`（`:306`）返回 `svc.report()` 的包络 `{runId, artifactId, resultRef, report}`（`domain/curator/service.ts:268-282`），没有顶层 `message`、`report` 是对象 → 只能整包 JSON。也就是说 `curator report` 里 `llm.message` 只在深层 JSON 中出现，不是“显示”为白话跳过句。
6. v7 §6.1 的改动清单没有 `platform/routes.ts`，`shared/contract.ts` 只列 `ReviewViewPayload.whitelist` + V1 两行，没有 `CuratorViewData` 变化；实现者若要兑现“工作台上次结果”，必须自行发明一个未设计的 DTO/路由改动，超出“只接线”的声明与预算/测试清单。

影响：自动 tick 是最主要路径（R14-M3 的原问题）。按 v7 现状落地，自动 tick 跳过模型步骤后，工作台“上次结果”仍只显示“过期 0 · 归档 0 · …”，`curator report` 只给 JSON；用户看不到“为什么没做模型挑选/下一步”，R15-M4 修好的专句只在手动 run/condense 命令输出与 ResultCard（若手动）出现。这是用户明确要求的“skipped 可见于 ResultCard/工作台上次结果/命令/curator report”未闭环，中。

最小修正（建议）：
- 在 `curator.view` 透传**最新 report 的 llm**：`CuratorViewData` 增 `reportLlm?: { status: 'off'|'ran'|'unavailable'|'skipped'; code?: string; message?: string }`（或 `report?: { llm?: ... } | null`），route 用 `svc.report()` 读最新 report；把 `platform/routes.ts`、`shared/contract.ts` 的 `CuratorViewData` 明确列入 §6.1 与测试矩阵。
- `normalizeCurator` 从 `data.reportLlm` 取 `message`（页面“上次结果”显示该 message，或用 COPY 允许的短句 + message 的完整形式，二者选一固定）；不要把 `summaryOf` 当唯一载体；若保留 `summaryOf` 并入，必须同步改 `plainCuratorSummary` 并给出确定的格式样例（建议不并入，避免与 `run:` 解析冲突）。
- `curator report`：在 `report()` 包络增顶层 `message`（= `report.llm?.message`），或 `formatResult` 识别 `report?.llm?.message` 并先输出该句；否则“命令显示”只是 JSON。
- G0-11 加断言：自动 tick（白名单拒绝）→ report `llm.message`/`llm.status='skipped'` → `curator.view` 透传 → `normalizeCurator` → 工作台“上次结果”文本含 `自动整理已跳过模型挑选`/route；`/evolution curator report` 文本含同一句；手动 `curator run` ResultCard 含 message。

#### M2. ReviewPage 的 readError 只换了 headNote；降级 view 的“空统计”会让页面显示“复核发现 0 / 还没有复核记录”，并错误声称由刷新失败样式呈现

位置：v7:29,37,156,185；COPY:116；`client/workbench/pages/Review.tsx:39-58`；`client/core/query.ts:106-107`；`domain/review/service.ts:587-589`。

事实链：
1. 设计把 ReviewPage readError 规定为“只显示优先级 0，不显示 disabled/inject/normal”（v7:29），而优先级 0 在 `reviewHeadline` 里是 headNote 候选（v7:157-164）。全文没有“ReviewPage 隐藏统计/发现/空态”的规则；COPY:116 也只对 Section 写“只保留此文案+重试，隐藏开关/摘要/选择/保存/恢复默认”。
2. 同时 v7:37,156 规定 `safeReviewView` 捕获 settings 读取失败后返回**降级 view（`enabled=false`、空统计、`refreshFailure`/`degraded` 文案）**，并说“`refreshFailure`/`degraded` 文案由 `ReviewPage` 已有刷新失败样式呈现”。
3. `Review.tsx:47` 的“已有刷新失败样式”是读客户端 cursor 的 `review.snapshot.refreshFailure`，文案固定 `刷新失败，仍显示上次读取的内容。`；`client/core/query.ts:106-107` 只在“已有旧数据、刷新失败”时设置该字段。`safeReviewView` 返回的是成功响应，不会触发 `refreshFailure`；且“仍显示上次读取的内容”对合成空统计是假话（`service.ts:587-589` 的 `view()` 第一行 `this.settings()` 就抛，此前并未读到 findings/lastRun）。
4. `normalizeReview`（`client/models/review.ts:22-28`）拿空 `findings`、`lastRun:null` 后，`Review.tsx` 必然渲染：`复核发现 0`、`反馈 0`（或当前 feedback）、`质量提示 0`、`上次复核 —`，以及空态 `还没有复核记录。输入 /evolution review 可以立即复核；不操作时，复核会在对话空闲时自动运行。`——在配置读取故障下，这些“0/没有记录”不是事实，且邀请用户执行一个不会正常工作的动作。

影响：异常态下把“读不到数据”呈现为“没有发现/没有记录”，用户会误以为复核正常且无问题；这是过度/不诚实证据，违反“异常优先、不误报”。按“ReviewPage 只 readError”的验收读法，v7 并未关闭。中。

最小修正：
- ReviewPage 在 `whitelist.readError===true`（或 `degraded===true`）时**短路正文**：只渲染优先级 0 文案 + `重试`（可加“查看诊断/设置”链接），不渲染统计、发现列表、反馈、质量提示、空态与 `/evolution review` 引导；或由 `safeReviewView` 返回 `degraded:true`，ReviewPage 只画一个 `role=alert` 的不可读块。
- 不再声称用 `refreshFailure` 样式呈现：要么删除该句，要么定义独立的 `degraded` 通知文案（如 `复核数据暂时无法读取，未显示任何统计。`）并让 ReviewPage 读取它；不要把 `refreshFailure` 塞进 server payload（当前客户端不消费）。
- 测试：`G0-12` 在真实 rows/view 下断言 readError 的 ReviewPage 不出现 `还没有复核记录`、`复核发现`、`0` 统计，且出现优先级 0 文案与重试；mode on/off 同；重试可读后恢复正常页面。

#### M3. readError 下 Section 的开关到底是“隐藏”还是“禁用”两说；按“禁用”实现会再次出现“已开启/已关闭”误报

位置：v7:29 vs v7:221 vs v7:149；COPY:44 vs COPY:92 vs COPY:116。

原文对照：
- “不渲染开关值/摘要/选择模型/保存/恢复默认，只显示优先级 0 文案 + `重试`；**开关禁用**（无原始 mode 可判方向，不出现‘已开启/已关闭’矛盾）”（v7:29；同 COPY:44 “开关禁用；只可重试”）。
- “`readError` | **开关禁用**；Section 只显示 readError 文案+重试；不判断开/关方向”（COPY:92）。
- “开关/字段（**readError 时隐藏**）”（v7:221）。
- “Section 只保留此文案+`重试`，**隐藏开关**/摘要/选择/保存/恢复默认”（COPY:116）。

事实/影响：
- 二值开关的旋钮位置/`checked` 本身就表达开/关。若保留并“禁用”，实现必须给 `checked` 传一个值：传 `false` 就显示“已关闭”（实际 mode 可能为 on，写门正在拒绝）；按 `state!=='off'` 传 `true` 就显示“已开启”（实际 mode 可能为 off）——正是 R15-M1 判定的误报。
- 若按 v7:221/COPY:116 隐藏开关，则 v7:29/COPY:44/COPY:92 的“开关禁用”与对应测试/验收项无法成立；实现者/测试编写者没有唯一终态。
- 严重度按用户要求的 readError 终态定：这是核心异常态的主要控件，不是纯措辞。中。

最小修正（推荐隐藏）：
- 统一为“**隐藏**开关与字段（含摘要/选择模型/保存/恢复默认），只显示优先级 0 文案 + `重试`”；删除 v7:29/COPY:44/COPY:92 的“开关禁用”，或改为“不渲染开关（避免暗示开/关方向）”。
- 补测试：readError（mode on 与 off 两态）断言 DOM 无 switch/checkbox/`已开启`/`已关闭`/`未选择模型`，只有 readError 文案+重试；`重试` 在配置恢复后重新渲染开关并按新 view 取实际 mode。
- 若产品坚持“读错时也能尝试关闭”，那需要 `modeOn:boolean|null` 与独立的“尝试关闭/失败”文案（R15 M1 方案 B），不能靠禁用二值开关假装中性；不建议本版扩。

#### M4. 整体目录失败时“只显示本条+重试”与“已保存项仍可取消/保存可用/I7”冲突：按前者实现会丢失异常下的移除能力

位置：v7:62（I7）、231、232；COPY:68、73。

原文碰撞：
- “整体目录失败→**只显示失败+重试**，不显示空 groups 文案”（v7:231）；“`模型目录读取失败，暂时无法核对已保存的模型。已保存的模型不会丢失；可以重试。`（整体失败时**只显示本条+重试**，不再显示‘请先配置提供方’空态）”（COPY:73）。
- “已保存但当前无法核对/不在目录（仅失败/无服务/provider failures/ready 找不到时进入）：`暂时无法核对`（整体失败/无服务/provider 在 failures；**保留可取消**）”（COPY:68）；“整体失败/无服务：**已保存项仍可取消；保存可用**（含坏条目修复）；绝不清空”（v7:232）；I7“**目录失败仍可移除已保存项**”（v7:62）。

影响：整体失败（或“当前版本读不到模型目录”）时，若实现照“只显示本条+重试”把已保存组也隐藏，用户无法移除已保存模型、无法保存坏条目修复、无法在关闭模式前整理名单，直接违背 I7 与 §5.2 #5；若实现照第 2 组 + §5.2 #5，则“只显示本条+重试”不成立，验收/测试无定论。异常态可操作性 + 规则矛盾，中。

最小修正：
- 把“只显示本条+重试”限定为**目录状态/候选区域**：“整体失败时目录状态只显示本条+重试，不显示候选分组、不显示‘当前没有可选的模型/请先配置提供方’空态；**已保存组仍显示**（`暂时无法核对`，可取消勾选），保存/恢复默认按 §5.2 #5 可用，绝不清空。”
- 同步 COPY:73 括注与 v7:231；在 §6.4/G0 加测试：预置已保存模型 + 整体目录失败/无服务 → 已保存项可见可取消、保存能把移除写回（或至少进入保存）、不出现 `当前没有可选的模型`；再补“provider failures+空 groups”分支不回归。

#### M5. condense 诊断白话在 COPY-DECK 内自相矛盾（§4 与 §6），§6 版本对 condense 用错操作名；且 condense 文案仍称“负责挑选的模型”

位置：COPY:135 vs COPY:164；COPY:162；v7:33,175。

事实链：
1. COPY:135（§4，唯一诊断契约）：`curator.model-whitelist-skip` detail `{op,route,reason}`；nominate→`自动整理已跳过模型挑选：负责挑选的模型（{route}）不在白名单或名单无效`；condense→`已跳过技能改写：负责挑选的模型（{route}）不在白名单或名单无效；技能内容未改动，未写回`。v7:175 与之相同。
2. COPY:164（§6 整理跳过文案）另写：“**诊断白话**：`自动整理用模型挑选候选已跳过：负责挑选的模型（{route}）不在白名单或名单无效`。”——只有一句、没有 `op` 分支，且与 §4 的两句都不同字面；若按它实现，`/evolution condense` 的诊断会显示“自动整理用模型挑选候选已跳过”，把用户的压缩操作说成自动整理的模型挑选，正是 R15-M4 指出的语义错位。
3. 即使按 §4，condense 专句仍写“负责挑选的模型（{route}）……”（COPY:135、162；v7:33、175）。condense 是“压缩/改写”不是“挑选”（R15-M4 已确认源码 prompt 为 `Compress the following SKILL.md...`）；用户主动运行压缩时看到“负责挑选的模型”，会误以为还有一个挑选环节/另一个模型。主操作名“已跳过技能改写”已修，但角色名仍错，且“更多说明”仍只写“负责挑选的模型”（COPY:20）。
4. 这不是纯审美：诊断页是排查“为什么没整理/为什么压缩没生效”的可见证据；COPY 又被声明为“唯一中文母稿”，两个不同句子无法同时作为 key/静态测试/8 语输入。中（与 R15-M4 同一语义线未收干净）。

最小修正：
- 删除 COPY:164，或改写为与 §4 完全一致的两行静态 key 表：nominate→`自动整理已跳过模型挑选：负责挑选的模型（{route}）不在白名单或名单无效`；condense→`已跳过技能改写：负责改写的模型（{route}）不在白名单或名单无效；技能内容未改动，未写回`。
- 所有 condense 句子把“负责挑选的模型”改为“负责改写的模型”（COPY:135,162；v7:33,175）；nominate/自动整理保留“负责挑选的模型”；“更多说明”（COPY:20）改为“凡是用模型挑选或改写候选/压缩技能的步骤，都会核对负责挑选或改写的模型，不在名单只跳过该模型步骤”。
- 测试：`op` 两值各断言命令输出、诊断白话、8 语 key 与 raw detail；G0-11 对 condense 断言输出/诊断含“改写/未改动”，不含“自动整理/模型挑选候选”；key 清单同时收两套。

---

### 低严重度 / 可选优化（不阻塞）

- **L1 跳过诊断 not-allowed 的白话重复“本轮模型”，且设计/COPY 外层不一致**：v7:173 外层 `（模型：{roundModels|未知}）`，COPY:130 外层 `（本轮模型：{roundModels 或 “未知”}）`；内层 not-allowed 已有 `（{disallowed}；本轮模型：{roundModels}）`。按 COPY 合成：`自动复核已跳过：本轮使用了名单外的模型（weak；本轮模型：strong，weak）（本轮模型：strong，weak）`，两次“本轮模型”；单弱轮也重复三次 weak。字段归属已对，只是啰嗦/字面不一致。建议外层定为 `（本轮模型：…）`，内层只留 `（{disallowed}）`（或外层在 not-allowed 时不再追加），并给出单弱/混合的完整快照串；分隔符（`、`或`，`）写死。
- **L2 诊断截断规则与字段名残留**：v7:166 “序列化前结构化截断（route 总长≤80，字段短）”；COPY:128 “`models` 总长≤80、字段短”；COPY:137 “`models` 只显示 provider/model，截断 ~80”。新字段已是 `roundModels/whitelist/disallowed`，旧 `models` 名残留；“route 总长≤80”不明确是单 route 还是整字段总长；测试 v7:310 的“超长→raw”与“截断保持可解析”也未分清。建议：三个数组字段**各**总长≤80 字符（按 route 边界截断并加 `…等 N 个`）、序列化前完成、JSON 始终可解析；客户端仅对解析失败/缺字段回退 raw；`超长→raw` 改为针对未截断的未知/外来 detail。同步 COPY:128/137 字段名与测试。
- **L3 §3.6 残留 `'aux'` 字面与“同一次 v.mode”冲突**：v7:156 后半句“rows 包 `whitelistView(readWhitelist(host.config),'aux')`”，而同句前半与 v7:118 明确“`reviewMode` 取同一次 review view 的 `v.mode`”“view 包 `whitelistView(snapshot, v.mode)`”。若按字面把正常路径也传 `'aux'`，则存储 inject 时优先级 4 永不出现、“改为插件内辅助”不显示、`reviewModeDraft` 以 `'aux'` 为已保存值比较（R15-L9 回归）。建议改为“降级 view 时 `reviewMode` 回退 `'aux'`；正常路径取同一次 `v.mode`”，并加测试：存储 inject → `whitelistView.reviewMode==='inject'`、Section/ReviewPage 出现优先级 4；默认未保存 aux→选 inject→改回 aux→draft 清。主规则已三处写对，故列低不列中。
- **L4 恢复默认的失败/忙碌文案仍有洞（R15-L8 未收全）**：(a) mode off+非空名单：确认 `清空模型白名单？` 后只有 `unset list` 一步，失败无文案（R15-L8(a) 要求补，未补）；建议 `清空模型白名单失败，模型名单未改动。请重试。`；(b) on-empty+无草稿+mode on 走 `关闭白名单模式？` 仅关模式，若 `set mode=false` 失败，复用 `关闭白名单模式失败，未清空模型白名单。请重试。` 会提到“未清空”一个本来就空的名单，建议单列 `关闭白名单模式失败，请重试。`；(c) busy 时恢复默认复用 dirty 提示 `先保存或取消模型选择，再恢复默认。`（COPY:50），与 COPY:60 `正在保存，请稍候。` 冲突，busy 应用后者；(d) `关闭白名单模式？`（空+mode on）的默认焦点“取消”只在非空确认处总述，建议对该确认也明写。均低。
- **L5 更多说明未覆盖压缩、run_code/脚本、读记忆；仍称“负责挑选的模型”**：COPY:20 只写“自动整理和手动整理里凡是用模型挑选或改写候选的步骤……核对负责挑选的模型”，未点名 `/evolution condense` 的压缩改写（用户主动命令，易误以为不在门控），且 condense 用“挑选”不准；R15-L4 建议的“脚本/代码执行（run_code）”未写入“通过命令行或文件工具直接改……”；用户确认允许“读记忆视图”，文案只写“查看和搜索技能不受限”。建议：`查看记忆、查看和搜索技能不受限，仍计入使用统计。自动整理、手动整理以及压缩技能（/evolution condense）里凡是用模型挑选或改写内容的步骤……核对负责挑选或改写的模型，不在名单只跳过该模型步骤（不靠模型的规则照常运行）。通过命令行、脚本、代码执行或文件工具直接改磁盘上的技能/记忆文件、改数据库，或者外部同步导入，不在本拦截范围。` 低（边界已总体写清，属覆盖完整度）。
- **L6 `skill_manage` 缺/坏 action 时英文工具错误模板没有 fallback**：v7:130 把 action 缺失/非字符串/未知一律判为写，但 COPY:143-156 的 `action=<action>` 只定义 `<action>`=skill_manage action；没有像诊断 toolText 那样给出 `未指定动作`/`unknown` 的占位。弱模型发 `{}` 或 `{action:42}` 时会渲染 `action=undefined`/`action=`，与“完整逐字模板、无省略号”不一致。建议模板占位加 `<action>` 缺失/非字符串/未知 → `unknown`（或 `unspecified`），并对 `{}`/`{action:42}`/`{action:'bogus'}` 做快照；同时 R15-L10(a)：诊断 `技能写操作（{action}）` 仍显示 `write_file`/`pin`/`feedback` 等英文内部 action，可选映射为中文动作（至少 feedback/pin/unpin）。低。
- **L7 面板已开 readError 的重试/草稿/回读边界**：COPY:45 写“请关闭面板后重试”，v7:29/149 又允许面板内 `重试`（只关闭/取消/重试）；建议统一为“可在面板内重试，或关闭后重试”。重试可读后“重建草稿（旧草稿丢弃并提示）”没有提示文案，建议 `配置已恢复读取；之前未保存的模型选择已丢弃，已按最新保存值重置。`（并明确面板是重开后重建还是原地重建）。另 §5.2 #6 写保存后回读失败→`保存失败，请重试。`，而 COPY:45 的“已保存的内容没有被改动”仅在没有写入时成立；请写死“保存写成功但回读失败/readError”时走哪条（建议统一走保存失败保草稿，不进入面板 readError 冻结句；若进入，句子改为“保存结果未确认，请重试查看”并说明可能已写入）。低。
- **L8 8 语 key 未精确、ResultCard 有两个可选文案**：COPY:171 仍“约 75–85 条（精确计数在实现前固定）”，无逐条 key 表；COPY:163 ResultCard “显示上述 message（或同义短句 `已跳过模型挑选（白名单）`）”二选一。与任务口径“约 75–85、实现前固定”不冲突，但实现前应给出 `key｜中文｜类别` 清单并锁定一个 ResultCard 文案（建议直接显示完整 message，与诊断/命令同一句，避免多套 key）。低。
- **L9 disabled 优先于 inject 时未说明 inject 仍不满足（R15-L12，可选）**：优先级 3 只显示“自动复核已停用；白名单模式仍会拒绝……”，手工 inject+reviewEnabled=false 的用户重新启用后会再吃一次 inject 警告；可在停用句后加半句“（且白名单模式只支持「插件内辅助」）”，或维持现状。低。
- **L10 发布证据回写与 G0-11 兜底**：v7 §8 Slice 3 只写“G0-8/G0-11 回写”；建议把 G0-5（fresh profile `remote.models`）与 G0-7（rc5 设置页基线）的实测证据也明确回写/附到发布验收（任务点名 G0-5/G0-7/G0-8/G0-11 回写）。另外若 G0-11 发现默认治理路由 `deepseek-official/deepseek-v4-pro` 在 fresh 目录不可见/不可勾选，当前 `把该模型加入白名单` 的跳过指引与“文档说明手工加入/选择方式”都不够具体（选择面板只支持目录勾选，`curatorProvider/curatorModel` 为 E2 不在设置卡）：应预先写死兜底（例如文档给出把 `curator.curatorProvider/curatorModel` 改为目录中可选模型、或手工编辑配置加入名单的具体步骤；或 G0 失败则调整范围）。**需验证；若 G0-11 失败且无手工路径，升为中**。
- **L11 curator 跳过对 readError 的原因措辞**：nominate/condense 句统一“不在白名单或名单无效”，readError 时实际是“配置无法读取”；诊断 detail 有 reason，但白话不区分。可改为按 reason 分支（read-error→`白名单配置无法读取`），或至少保留“或配置无法读取”。低。
- **L12 仅坏条目导致的 dirty 仍显示“修改”确认（R15-L7a 未修）**：`invalidCount>0` 自动 dirty、用户未动勾选，取消/Esc 仍提示 `放弃未保存的模型选择修改？`；可改为“模型名单里有需要重新保存的修复，放弃修复？”或统一“放弃对模型名单的修改？”。低。
- **L13 Section 的 on-invalid/on-empty 两套措辞未说明替换还是叠加**：COPY:40-41 说“复核页优先级 1/2（Section 同文案+修复动作）”，COPY:46-47 又给 Section 一套 `白名单模式已开启，但……可以打开选择模型重新保存，或恢复默认。`；若两句都渲染，同一状态在卡内重复且用词不同（`·` vs `，但`）；若只渲染 COPY:46/47，则“Section 同文案”不成立。建议写死 Section 用哪一句（或“状态句用优先级 1/2 + 修复动作行用 COPY:46/47”，避免重复）。低。

---

## 3. 状态表 / 文字线框（补缺）

### 3.1 readError 终态（mode on/off 相同；不猜开/关；不写 `[]`）

| 入口 | v7 当前文字推导 | 应然（最小修正） |
|---|---|---|
| 设置卡 Section | 优先级 0 文案 + `重试`；摘要/选择/保存/恢复默认不渲染；但 §5.1/COPY:116 隐藏开关 vs §0.3/COPY:44/92 禁用开关（M3） | **隐藏开关与全部字段**（不渲染开关/摘要/选择模型/保存/恢复默认），只显示：<br>`无法读取模型白名单配置：自动复核不会运行，模型通过插件工具写入也会被拒绝。请重试或检查配置服务。` + `重试`。不出现 `已开启/已关闭/未选择模型`。 |
| 复核页 ReviewPage | 只换 headNote 为优先级 0；`safeReviewView` 空统计 → 仍渲染 `复核发现 0 / 反馈 0 / 质量提示 0 / 上次复核 —` 与 `还没有复核记录…`；`refreshFailure` banner 不会由 payload 触发，且其文案“仍显示上次读取的内容”为假（M2） | headNote=优先级 0，且**正文只显示不可读提示 + `重试`**（可加诊断/设置入口）；不显示统计、发现、反馈、空态与 `/evolution review` 引导；不引用 `refreshFailure` 样式。 |
| 选择面板（已打开后遇 readError） | 文案：`暂时无法读取模型白名单配置，不能保存修改；已保存的内容没有被改动。请关闭面板后重试。`；勾选/保存/恢复默认/开关/运行位置禁用，只关闭/取消/重试；重试可读后重建草稿（旧草稿丢弃并提示，文案缺） | 保留冻结；统一“可面板内重试或关闭后重试”；补丢弃草稿提示；明确保存回读失败不进入此状态（或改“已保存的内容没有被改动”措辞）；不写 `[]`、不清空。 |
| 重试恢复 | 刷新 view/config；可读后按新 view 重建草稿或保持关闭 | 可读后重新渲染真实开关/摘要/字段；若在面板内恢复：提示旧草稿已丢弃并按新保存值重建（或明确保持关闭）；mode 仍按实际存储；不再显示 readError 文案。 |

### 3.2 选择面板目录状态矩阵（v7 冲突处）

| 目录情形 | 目录状态区 | 已保存组（第 2 组） | 候选分组/空态 | 保存/取消/恢复默认 | v7 现状 |
|---|---|---|---|---|---|
| 加载中 | `正在读取模型目录…` | 已保存项按 ids 正常显示，**不标**暂时无法核对/不可用；不算第 2 组 | 不显示空态 | 按草稿/dirty 规则 | 一致（COPY:72） |
| ready、无 failures、groups 空 | 无 | 已保存项可正常显示（在目录中） | 显示 `当前没有可选的模型。请先在 DSH 里配置可用的模型提供方，再回来刷新。` | 可保存坏条目修复 | 一致（COPY:77） |
| 部分 provider failures，groups 空 | failures 汇总 | provider 在 failures 的已保存项进第 2 组 `暂时无法核对`（可取消） | 先 failures，再 `暂时没有可新增的模型；已保存的仍保留。`；不显示“没有可选模型” | 可保存 | 一致（COPY:75-76） |
| **整体目录失败 / 无服务** | `模型目录读取失败，暂时无法核对已保存的模型。已保存的模型不会丢失；可以重试。` + `重试`（无服务用 `当前版本读不到模型目录…`） | **仍显示** `暂时无法核对`，保留可取消（COPY:68；v7:232；I7） | **不显示**候选分组/空态（不显示“请先配置提供方/没有可选模型”） | 保存可用（含坏条目修复）、已保存项可取消、绝不清空；busy/冻结按保存中 | **冲突**：v7:231 与 COPY:73 “只显示本条+重试”会被读成连已保存组也隐藏（M4）。修正：把“只显示”限定为“目录状态/候选区域”，已保存组仍显示 |

### 3.3 curator skipped 可见载体矩阵

| 路径 | 数据源 | v7 规定 | 实际可达性（读码） | 判定/最小修正 |
|---|---|---|---|---|
| 自动 tick | `service.run()` 内部，结果丢弃；持久化 `report.llm={status:'skipped',code,message}` | 通过 report 在 `curator report`/工作台“上次结果”可见；`normalizeCurator` 读最新 report 的 `llm.message` | `curator.view` 不返回 report/llm；`normalizeCurator` 无 report 输入；工作台只读 `lastSummary`（`plainCuratorSummary` 会重排 `run:` 串） | **M1**：route/CuratorViewData 透传最新 report llm；`normalizeCurator` 读 `message`；“上次结果”显示 |
| 手动 `/evolution curator run` | `run().message` 并入 llm.message；report.llm.message | `formatResult` 输出 message → 命令显示 | `run()` 返回 `message`，`formatResult` 优先取顶层 message → 可达；无 llm 时先 NEEDS_LIVE_SESSION（不 skipped） | 已可达；补命令输出断言 |
| 工作台 `curator.run`（立即整理） | MutationAck `{message,llm,...}` | `normalizeCuratorRun` 保留 llm/message；ResultCard 显示 message（或短句） | `normalizeCuratorRun` 已保留 message；ResultCard 目前不显示 message，需加一行（设计已列） | 设计可落地；锁定一句固定文案（L8） |
| `/evolution condense` | `condense()` 返回 `message` + `llm.message`；`report.llm` | 命令输出 condense 专用句；诊断 `{op:'condense',...}` → 对应白话；dry-run 不调/不写 | `formatResult` 对 `{message}` 可显示；诊断白话 COPY §6:164 只有自动整理/挑选版本（M5） | 命令主输出已对；删/改 COPY:164，改“负责改写”；测试 op=condense |
| `/evolution curator report` | `svc.report()` 包络 `{runId,artifactId,resultRef,report}` | “命令/`curator report` 显示” | `formatResult` 无顶层 message、`report` 是对象 → 整包 JSON；跳过句只在深层 | **M1**：包络加 message 或 formatResult 识别 `report.llm.message`；测试纯文本含跳过句 |
| 工作台“上次结果” | `lastSummary` | 同上 | 只显示计数（`plainCuratorSummary`）；无 llm.message | **M1**：从 `curator.view` 透传的 `reportLlm.message` 显示（可保留计数并列） |

### 3.4 跳过诊断白话（v7 合成结果示意）

- 混合轮：`whitelist=[deepseek/deepseek-v4-pro]`、`roundModels=[deepseek/deepseek-v4-pro, deepseek/deepseek-chat]`、`disallowed=[deepseek/deepseek-chat]`：
  - v7 按 COPY:130-131 合成：`自动复核已跳过：本轮使用了名单外的模型（deepseek/deepseek-chat；本轮模型：deepseek/deepseek-v4-pro，deepseek/deepseek-chat）（本轮模型：deepseek/deepseek-v4-pro，deepseek/deepseek-chat）`（“本轮模型”重复；设计外层还是“模型：”）。
  - 建议：`自动复核已跳过：本轮使用了名单外的模型（deepseek/deepseek-chat）（本轮模型：deepseek/deepseek-v4-pro，deepseek/deepseek-chat）`。
- 单弱轮：`自动复核已跳过：本轮使用了名单外的模型（deepseek/deepseek-chat）（本轮模型：deepseek/deepseek-chat）`（不再三次重复）。
- 读错有路由：`自动复核已跳过：模型白名单配置无法读取（本轮模型：deepseek/deepseek-v4-pro）`；`readError` 时不写 `[]`，诊断 `whitelist=[]`、`disallowed=roundModels` 是快照值，不改配置。
- 空名单有路由：`自动复核已跳过：模型白名单为空（本轮模型：…）`。

### 3.5 恢复默认现状与缺口

| 已保存名单 | 模式 | 草稿 | 按钮/确认 | 步骤与失败文案 | 缺口 |
|---|---|---|---|---|---|
| 非空 | on | 干净 | `关闭白名单模式并清空模型白名单？`（取消默认焦点） | `set mode=false`（失败：`关闭白名单模式失败，未清空模型白名单。请重试。`，无变化）→ `unset list`（失败：`已关闭白名单模式，但清空模型白名单失败；请重试。`，mode off+名单保留） | 完整 |
| 非空 | off | 干净 | `清空模型白名单？`（取消默认焦点） | 仅 `unset list`；成功 `已清空模型白名单。` | **失败无文案**（L4a） |
| 空 | on | 无 | `关闭白名单模式？` | 仅 `set mode=false`；成功 `已关闭白名单模式。` | 关闭失败沿用“未清空……”不准（L4b）；默认焦点取消未明写（L4d） |
| 空 | off | 无 | 禁用旁注 `没有可清空的模型。` | — | 完整 |
| 任意 dirty | 任意 | 有 | 禁用提示 `先保存或取消模型选择，再恢复默认。` | — | busy 时误用 dirty 句子（L4c） |

---

## 4. 实锤 / 需验证

**实锤（读码/读文档，可复核）**
- 哈希与 HEAD：v7/COPY 本地重算一致；仓库 `7befffaa`、rc5 `42235f12`。
- M1：`shared/contract.ts` 的 `CuratorViewData { status; suppressed }` 与 `CuratorStatusData`（runs 仅 `result: Record|null`）；`platform/routes.ts:377-394` `curator.view` 返回 `{status, suppressed}`；`client/models/curator.ts:54-68,78-86`；`domain/curator/report.ts:139-141`；`domain/curator/run.ts:244,249-251`；`domain/curator/service.ts:268-282`；`platform/commands.ts:142-148,306`；`rows/curator.ts:66-71`；`Curator.tsx:127,131`。均实际读过对应行/函数。
- M2：`domain/review/service.ts:587-589` `view()` 先 `this.settings()`；`client/core/query.ts:106-107` `refreshFailure` 只在已有 data 的刷新失败出现；`Review.tsx:47` 文案 `刷新失败，仍显示上次读取的内容。`；`Review.tsx:39-44,52-58` 统计与空态；`client/models/review.ts:22-28`。
- M3：v7:29,149,221；COPY:44,92,116。
- M4：v7:62,231,232；COPY:68,73。
- M5：COPY:135,162,164；v7:33,175；R15-M4 已确认 `platform/commands.ts:402-428` 的 condense prompt 为压缩改写（R15 读码；v7 已把 condense 收进 service，语义仍是改写）。
- 其他：`SKILL_ACTIONS` 14 项（`review/list/inspect` 读，其余 11 写）与 `rows/memory.ts:196-280` 的 memory 全写一致；`curator-model.ts:14-24` 默认 `deepseek-official/deepseek-v4-pro`；`docs/configuration.md:155-156` `curatorProvider/curatorModel` E2/none；`docs/features.md:57-59`/`docs/security-and-operations.md` 外部同步边界（R15 已读，本轮抽核配置行）。
- 检索核对：两文件 `通过插件` 用户可见处均为“通过插件工具”；设计/COPY 优先级 0–5 逐字一致；COPY:73/68 冲突、COPY:135/164 冲突为原文事实。

**需验证（我未运行，不得当结论）**
- G0-1..G0-15 全部未跑；尤其 G0-11 默认治理路由 `deepseek-official/deepseek-v4-pro` 在 fresh profile 模型目录是否可见可勾选（不可见则 L10 可能升中）；G0-12 全键抛错真实 rows/ReviewPage 的最终渲染（M2 的“空统计”按设计文字+现有源码推演，需实现后断言）；G0-5 `remote.models` fresh profile、G0-7 rc5 设置页 baseline。
- 8 语实际译文/母语审校、390px de/ru、暗色、读屏、真实模型、桌面端均未验；key 数未逐条计数（L8）。
- 预算/AST（rows ≤1450、shared 余量、fn.ge80）未重跑；`param-copy 46`、`/evolution params 101`、C2/V1 计数为设计声明，实现时以 AST/verify-parity 为准。
- 面板整体失败/已保存取消、恢复默认失败分支、condense 真机命令输出、自动 tick 端到端可见性均需实现后 G0 证据。

---

## 5. 仍成立（v7 已修好，不因本轮问题推翻）

- **readError 机制方向**：auto/aux 先 `readWhitelist`，`snapshot.readError` 直接 skip `read-error`、不读 settings/不调 turnEnd/LLM、aux `ack(false)`+诊断；写门 read-error 全拒；不写 `[]`、不清空；面板已开冻结；重试恢复方向正确。Section 的优先级 0 文案与“不渲染摘要/选择/保存/恢复默认”方向正确（只差开关二态与 ReviewPage 正文）。
- **开关方向（R15-M2 已修）**：`state!=='off'`（on/on-empty/on-invalid）直接 `set mode=false`，不查 enable/名单/inject，仅 busy 阻止，dirty 不阻挡关闭，只写 mode=false 不动名单/草稿/运行位置；`off→on` 才查 enable/inject/dirty/reviewModeDraft；COPY:91-100 条件表与测试列了 on-empty/on-invalid→off、dirty→off；用户点已开开关即关闭，方向清楚。
- **跳过诊断字段语义（R15-M3 已修）**：`roundModels/whitelist/disallowed` 定义清楚，not-allowed 只列 disallowed，单弱/混合轮不再把名单内强模型说成名单外；测试、字段截断、raw 保留、动态 key 静态测试方向对（只差 L1/L2 文案）。
- **condense 主输出（R15-M4 主项已修）**：专用句含“已跳过技能改写”“技能内容未改动，未写回”“把该模型加入白名单或关闭白名单模式后可重试”；先 available→`SKILL_NOT_FOUND`→gate→model；拒绝不读不写、dry-run 不调；无 llm 先 `NOT_IMPLEMENTED`（nominate 先 `NEEDS_LIVE_SESSION`），不误报 skipped；gate 必填/route 同一次/merge-aux 只读显式传 route 的产品语义成立。
- **承诺/术语**：所有用户可见处统一“通过插件工具”；“自动复核”/“自动整理”分工一致；优先级 0–5 与关闭成功句以 COPY 为唯一母稿、设计不再留旧句；“更多说明”中“工作台与其他不经模型的操作”不再与“手动整理跳过”矛盾。
- **加载/失败/空态**：加载中不标不可用/不算第 2 组；失败后才 `暂时无法核对`；provider failures 专属可取消项+汇总；整体失败不显示“请先配置提供方/当前没有可选的模型”；仅 ready+无 failures+groups 空才显示配置提供方空态；坏条目不静默丢、可规范化保存。
- **恢复默认/草稿**：dirty/busy 禁用提示；非空确认默认焦点取消、Esc 回触发按钮；mode on 两步安全顺序与两条失败句；空+草稿禁用；空+无草稿+mode on 仅关模式；空+mode off 禁用旁注；`reviewModeDraft` 取同一次 `whitelistView.reviewMode`、等值清/被拒清/恢复已保存值清、面板 dirty 改运行位置提示、busy 提示方向对。
- **布局/可达性**：白名单放“会话回顾”卡最底部独立子节，不新增第 8 卡/新 row/新模块；不做搜索框/全选/清空全部；chips 前 3+`还有 {m} 个` / 390 防溢出；前台解释与“当前会话（调试）”区分清楚；诊断只本次运行保留、attach-failed 走启动错误日志；“改为插件内辅助”显式、不自动改写运行位置。
- **发布/验收诚实性**：同版本同 tag host+tools+UI、tag 内容断言；registry 新装 fresh profile；新版本号（0.78.0 之后）、不与 0.78.0 混装、不移动 v0.78.0；三层验收（fake/rc5 真机/至少一次真实提供方）；真实模型可判定断言（记录/诊断/工具错误/无落盘），拿不到则发布说明标“未验证真实模型”，不以 mock 冒充；桌面不声称；G0-8/G0-11 回写；未验证清单含真实模型/桌面/8 语/390/暗色/读屏/旁路。**按“诚实标注未验”这一点成立；若用户的“真机验收才算过”要求发布前必须有真实模型证据，则“未验证真实模型”只能作为待用户豁免的发布阻断，设计没有夸口，但该发布取舍应由用户拍板。**（属边界/需确认，不计本轮中项。）
- **外部边界**：文件/shell/DB/外部同步旁路明示；merge 命令不管；只读/搜索技能与 usage/read-evidence 保留；review 模块未激活→off；旧 aux 运行中不半途终止；diagnostics 不持久；`--deep`/learn/job child 工具面列为 G0-8；不宣称无条件 fail-closed。

---

## 6. 替代建议（最小代价，按优先级）

1. **自动 tick 可见（M1）**：最简单、最不破坏结构的是 `curator.view` 返回 `report: { llm?: ... } | null`（直接 `svc.report()` 取最新）；`normalizeCurator` 保留 `reportLlm`，页面“上次结果”在 `lastSummary` 计数之外显示 `llm.message`。不要用 `summaryOf` 兼做文案载体（会与 `plainCuratorSummary` 的 `run:` 解析及既有测试冲突）；`curator report` 在包络加 `message` 或让 `formatResult` 优先取 `report.llm.message`。
2. **ReviewPage 异常终态（M2）**：与其返回“看起来成功”的空统计，不如让 `safeReviewView` 返回 `degraded:true` 且 ReviewPage 在 `whitelist.readError` 时只画错误块+重试；这比让页面显示 0 发现/没有记录更诚实，也不改旧存储。
3. **readError 开关（M3）**：直接隐藏开关与字段，不做“禁用但无值”的伪中性控件；如产品确实要 readError 下可关闭，则需单独设计 `modeOn:boolean|null` + “尝试关闭”动作+失败文案（R15 方案 B），不在本版顺手加。
4. **整体失败面板（M4）**：把“只显示本条+重试”改成“目录状态只显示本条+重试；已保存组照常显示（`暂时无法核对`）；不显示候选/空态”，并让保存/取消保持 §5.2 #5；这样 I7、COPY:68、§5.2 #5 一致。
5. **condense 诊断（M5）**：以 `op` 为键只保留一套模板（nominate=挑选、condense=改写），删除 COPY:164 的重复旧句；“负责改写的模型”替换 condense 各处“负责挑选的模型”；更说明补“压缩技能”。
6. **低项**：L1 外层统一 `（本轮模型：…）` 内层只留 disallowed；L2 三字段各 ≤80；L3 限定 `'aux'` 仅降级回退；L4 补 mode-off 清空失败与 empty-close 失败文案、busy 用 busy 句。

---

## 7. 未验证

- 未运行任何宿主/浏览器/安装/单测/构建；未创建或修改实现代码、配置、插件或其它报告；仅写入本文件。
- G0-1..G0-15 全部未跑；M1/M2 为读码+设计文字推演，需实现后按 G0-11/G0-12 真机/真实 rows 复核；M3/M4/M5 为设计/COPY 文字冲突，待修订后复审。
- 8 语实际译文、母语审校、390px de/ru 排版、暗色、读屏、真实模型、桌面、预算/AST、默认治理路由 fresh 目录可见性均未验。

---

## 8. 必须修清单（阻塞；修完升 v8 再评审）

1. **M1**：`curator.view`/`CuratorViewData` 透传最新 report 的 `llm`（`message/status/code`），`normalizeCurator` 读取并在工作台“上次结果”显示；`curator report` 输出白话 message（包络或 `formatResult`）；把 `platform/routes.ts`/`shared/contract.ts` 的改动列入 §6.1/预算/测试；G0-11 自动 tick→UI/CLI 端到端断言。
2. **M2**：ReviewPage 在 `whitelist.readError`（或 `degraded`）下只显示优先级 0 文案+`重试`，不渲染空统计/发现/“还没有复核记录”/手动复核引导；不再声称用客户端 `refreshFailure` 样式（其文案“仍显示上次读取的内容”为假）；G0-12 断言。
3. **M3**：统一 readError 下 Section 开关终态（推荐**隐藏**开关与字段；删 v7:29/COPY:44/COPY:92 的“开关禁用”，或明确中性禁用控件且不判开/关）；补 mode on/off 测试：无 `已开启/已关闭/未选择模型`、重试恢复后按新 view 渲染。
4. **M4**：限定“整体失败只显示本条+重试”为目录状态区；已保存组仍显示、可取消、保存可用、不清空；同步 COPY:73/v7:231 并加测试。
5. **M5**：删除/改写 COPY:164，使 `curator.model-whitelist-skip` 诊断白话按 `op` 两分支与 §4 逐字一致；condense 各处“负责挑选的模型”→“负责改写的模型”；更多说明补“压缩技能”；测试命令/诊断/8 语/G0-11 对 condense 断言“改写/未改动”且不含“自动整理/挑选候选”。

> 建议同轮清掉 L1–L4、L8（文案/截断/key 固定），并在 G0-11 之前给出默认治理路由不可见时的具体手工路径（L10）；这些不单独阻塞，但不修会在下一轮继续被提。
