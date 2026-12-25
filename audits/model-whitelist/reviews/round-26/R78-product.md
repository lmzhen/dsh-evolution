# R78 · 产品 / 语义 / 发布 / UX 独立评审（v27）

- 评审对象（只读；本轮亲自核 sha256）：
  - `audits/model-whitelist/MODEL-WHITELIST-DESIGN.v27.md`：`3fdecf1d86f23ae77076649df6c32ab93d47d50469ace98ecae887acfcebd5e3`（与任务给定一致）。
  - `audits/model-whitelist/COPY-DECK.md`：`5d4953f3bcc1bad1666ebabb0d1d6005b84d0c92a1ee8ff24e17a4e39c22ba73`（与任务给定一致）。
- 基线：`D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；`D:\dsh\_lab\rc5-source` HEAD `42235f12`（均已核）。
- 透镜：产品 / 语义 / 发布 / UX。只读审查；未改其它文件、未实现、未跑宿主/浏览器/安装/单测、未截图。上轮 R75 仅作核对清单；以下每条均来自我本轮读到的文本或源码，不引用未亲核的他人结论。

## 0. 裁决

**`changes-required`**：高 0；**中 2**；低 13（其中 7 条是 R75 已点、v27 仍未清的低项）。

1. **M1（中｜UX 回归）**：v27 的 390 主修法把 `flex:1 1 auto` 加在**全部** `.evo-stat .evo-v` 上（`v27:224`），而现有 `.evo-v` 的非 `.evo-text` 数值没有 `text-align:right`。在 `.evo-stat` / `.evo-stat-top` 的 `justify-content:space-between` 行里，`flex-grow:1` 会吃掉全部剩余空间，数值从“靠右”变成“紧跟标签靠左”：Overview 六张能力卡、Review 三项计数、Memory 三项、Diagnostics 四项、Curator“运行次数”都会变；同一行里 `text:true` 的日期仍靠右，形成左右混排。390 的裁切本身能修好，但主写法引入全站统计卡对齐回归；设计还并列了安全的 `.evo-stat .evo-v.evo-text` 备选，却没把主写法限定到它。必须改规则再进入实现。
2. **M2（中｜主路径交互/规格缺口）**：`v27:137` 要求“立即整理”toast 识别 `llm.status==='skipped'`→“中性”，同时要求 `ResultCard` 仅 skip 显本地化句、`上次结果` 刷新为 skip+计数。但按现行命令框架，这两件事在“中性”的两种自然实现下都无法同时成立：`status:'neutral'` → `hooks.tsx:119-122` 不调用 `onSuccess`、默认 `invalidate:null`，`Curator.tsx:112` 的 ResultCard 不会渲染、视图不刷新；`status:'ok'` + `noticeTone:'info'` → ResultCard 保留，但 `Curator.tsx:124/136` 把所有非 `error` 的 notice 映射成 `.evo-notice.ok`（绿色），所谓“中性”视觉并未实现。v27 没写死 `status / noticeTone / invalidate / onSuccess` 与 `Curator` 的 info 样式，也没写 `failed>0` 与 skip 的优先级。必须把这一小块规格补死。

判断依据：

- R75 的中项（390 裁切）在**规则层面**已被 v27 正面处理（`flex` 可收缩 + `min-width:0` + `overflow-wrap:anywhere` 覆盖 `extra.css.ts:122` 的 `flex:0 0 auto`）；但主写法有上述 M1 副作用；R75 的 12 条低项中只有 L1、L3、L4、L6（仅设计稿）、L10（仅文案/未闭环）被处理，L2、L5、L7、L8、L9、L11、L12 仍成立——v27 不能称“低项已清”。
- 语义骨架、报告/工作台/命令分流、空名单与运行位置确认、更多说明范围、10 条 op×reason、发布硬门均比 v26 收敛，未发现新的高阻塞或夸大承诺；但 M1/M2 都是本轮改动直接带出的、可静态证实的必须改项。

## 1. 高 / 中清单

### 高阻塞

- **无。**

### M1（中｜UX 回归）390 修复主写法让所有非 `.evo-text` 统计值左移，影响 Overview/Review/Memory/Diagnostics/Curator

- **位置**：`v27:224`（`覆盖 extra.css.ts:122 的 .evo-stat .evo-v { flex:0 0 auto }：.evo-stat .evo-v { flex:1 1 auto; min-width:0; overflow-wrap:anywhere }（或 .evo-stat .evo-v.evo-text { flex:1 1 auto; min-width:0; overflow-wrap:anywhere }），.evo-text wrap；.evo-stat-top nowrap 下仍可收缩`）；`v27:231` G0-7“390 末段可见/scrollWidth”；`v27:137`“上次结果”单行。
- **源码实锤（本轮读）**：
  - `client/styles/extra.css.ts:96`：`.evo-stat .evo-v { … white-space: nowrap; }`；`:122` `.evo-stat .evo-v { flex: 0 0 auto; }`；`:120` `.evo-stat-top { flex-wrap:nowrap; align-items:flex-start; justify-content:space-between; gap:8px }`；`:87` `.evo-stat { flex:1 1 0; min-width:…; display:flex; align-items:center; justify-content:space-between; gap:12px }`。
  - `client/styles/pages.css.ts:57-58`：`.evo-stat .evo-v` 无 `text-align`；只有 `.evo-stat .evo-v.evo-text { white-space:normal; text-align:right; … }`。全仓 grep `text-align` 没有任何对 `.evo-v`（非 `.evo-text`）的右对齐。
  - `client/ui/primitives/index.tsx:86-107`：非 stacked 时 `.evo-stat` 直接子项是“标签 div + `span.evo-v`”；stacked（Overview 六卡）时是 `.evo-stat-top` 里的“`span.evo-k` + `span.evo-v`”。两种情况 `.evo-v` 都是 flex item，行容器都是 `justify-content:space-between`。
  - 当前实际用到的非 text `.evo-v`：`Overview.tsx:122-133` 六张 stacked 数字卡（技能/记忆条目/待我确认/合并待批/复核发现/健康提醒）；`Review.tsx:39-44` 复核发现/反馈/质量提示三个数字；`Memory.tsx:40-45` 记忆状态 Pill、预算、字符数；`Diagnostics.tsx:50-56, 95-99` 通过/警告/失败/未知；`Curator.tsx:128-132` 的“运行次数”（`{n} 次`）与两个 `text:true`（上次整理/上次结果）。
  - 另外：**`上次结果` 是 `{ wide:true, text:true }` 且没有 `stacked:true`**（`Curator.tsx:127-131`），不是 `.evo-stat-top` 的子项，而是 `.evo-stat`（flex 行）的直接子项；`v27:224` 与 R75 所述的“`.evo-stat-top` nowrap 下可收缩”对主路径不准确（规则仍有效，因为 `.evo-stat` 也是 nowrap flex 行）。
- **机制（CSS 规范推导，非浏览器实测）**：`flex:1 1 auto` = `flex-grow:1; flex-shrink:1; flex-basis:auto`。grow 把行内剩余空间全部给 `.evo-v`；`justify-content:space-between` 的“两端对齐”不再产生可见间隔；`.evo-v` 文本从自己的左边界起排（非 text 无 `text-align:right`），即视觉上紧跟标签；`.evo-text` 已有 `text-align:right`，不受影响。结果：同一行里日期（text）靠右、数字（非 text）靠左；Overview 全部数字移到标签旁。`overflow-wrap:anywhere` 对 `white-space:nowrap` 的数字/日期无效，只有 `.evo-text` 的 `white-space:normal` 会用上。
- **为什么是中**：这是本轮 390 修复主规则直接造成的、跨 5 个页面可见的对齐回归，不是可选审美；同一行还会出现左右混排。它不影响功能与 390 末段可见，故不列高；但按用户“C 端大众产品审、主动挑审美、重主路径”的标准，必须在实现前改掉规则或写死安全备选。
- **最小修正（二选一，建议写死第一种）**：
  1. 只加 `.evo-stat .evo-v.evo-text { flex:1 1 auto; min-width:0; overflow-wrap:anywhere; text-align:right; }`（不改 `.evo-stat .evo-v` 的 `flex:0 0 auto`；0,3,0 覆盖 0,2,0）；或
  2. 把 `.evo-stat .evo-v { flex:0 0 auto }` 改为 `.evo-stat .evo-v { flex:0 1 auto; min-width:0; overflow-wrap:anywhere }`（**不 grow**，只在需要时收缩，数值保持靠右）。
  并在 `v27:224` 更正“上次结果”容器为 `.evo-stat` 直接子项（不是 `.evo-stat-top`）；G0-7/G0-15 增加一条回归断言：非 `.evo-text` 的数值仍靠右（如 `getComputedStyle(v).flexGrow==='0'`，或值盒右缘贴近卡片右内边距/截图对照 Overview）；同时保留 390 `scrollWidth<=clientWidth` + 末段可见（见 L8 的字样修正）。
- **实锤/需验证**：**静态实锤**（上述 CSS/JSX，可逐条复核）；真机 390/800 DOM 未跑（按规则属需验证），但按 flex 规范是确定性结果。

### M2（中｜主路径交互/规格缺口）“立即整理”skip→“中性 toast”在现行命令框架下与 ResultCard 显示、视图刷新、“非绿色”不能同时成立，v27 未写死实现契约

- **位置**：`v27:137`（`client/models/commands.ts 的“立即整理”toast 识别 llm.status==='skipped'→中性 已跳过模型步骤（白名单），不显示绿色“本次整理已完成。”`；同段 `ResultCard 仅 llm.status==='skipped' 显本地化句`、`上次结果` 单行）；`v27:73`（工作台“上次结果”）；`v27:224`（client 清单只写 `commands.ts（toast 识别 llm skipped）`、`Curator.tsx（工作台本地化…、ResultCard 仅 skip 显句…）`，未提 notice tone 映射/onSuccess/invalidate）；`COPY:197/198`（无 toast 句、无中性样式要求）。
- **源码实锤（本轮读）**：
  - `client/models/commands.ts:31-45`：`curatorRunDef.outcome` 现在只有 `r.skipped`（顶层字符串）→`{status:'neutral', noticeTone:'info', noticeKey:…, invalidate:null}`；`r.failed.length>0`→`{status:'partial', noticeTone:'error', …}`；否则→`{status:'ok', noticeTone:'ok', noticeKey:'本次整理已完成。', invalidate:'all-data'}`。
  - `client/workbench/hooks.tsx:107-125`：`status==='neutral'` 分支只 `showNotice(verdict.noticeTone ?? 'info', text)` + `doInvalidate(verdict.invalidate ?? null)`，**return undefined，不调用 `onSuccess`**；只有非 failed/非 neutral 才 `invokeHandler(onSuccess, result.data)`。
  - `client/workbench/pages/Curator.tsx:112`：`commands.run(curatorRunDef, {}, { onSuccess: (data) => { patchUi({ runResult: normalizeCuratorRun(data) }) } })`——**`runResult` 只在 `onSuccess` 里写**；`:124` `tone: commands.notice.tone === 'error' ? 'error' : 'ok'`；`:136` `cx('evo-notice', noticeText.tone === 'error' ? 'danger' : 'ok')`——`info` 也被渲染成绿色 `.evo-notice.ok`。
  - `client/core/commands.ts:6-16`：`NoticeTone = 'ok'|'error'|'info'`，`CommandOutcome.status` 含 `'neutral'`、`noticeTone`、`invalidate`。
- **两种自然实现的后果**：

  | 实现 | toast 文案 | 视觉 | onSuccess/ResultCard | 视图刷新（上次结果） | 结论 |
  |---|---|---|---|---|---|
  | `status:'neutral', noticeTone:'info', invalidate:null`（照现有 `r.skipped` 写法） | `已跳过模型步骤（白名单）` | 绿色 `.ok` | **不调用 onSuccess → ResultCard 不出现** | **不刷新**（invalidate null） | 与 v27“ResultCard 仅 skip 显句”“上次结果”更新相抵 |
  | `status:'neutral', noticeTone:'info', invalidate:'all-data'` | 同上 | 绿色 `.ok` | **仍不调用 onSuccess → ResultCard 不出现** | 刷新 | ResultCard 仍丢 |
  | `status:'ok', noticeTone:'info', invalidate:'all-data'`（或保留 ok 分支） | 同上 | **仍是绿色 `.ok`**（Curator 把 info 归 ok） | 调用 → ResultCard 出现 | 刷新 | 文案不谎报，但“中性”视觉未实现；需改 Curator tone 映射 |
  | `status:'ok', noticeTone:'ok'` | — | 绿色 | 调用/刷新 | 刷新 | 直接违反“中性”要求 |

- **v27 缺的契约**：没有写 `curatorRunDef.outcome` 对 `r.llm?.status==='skipped'` 返回的 `status`、`noticeTone`、`invalidate`；没有写 `Curator.tsx` 对 `info` tone 的渲染/样式（或新增 / 复用中性样式）；没有写 `failed>0` 与 skip 同时出现时谁优先（若照搬 `neutral` 前置，`skip + failed` 会显示中性句而隐藏“部分失败”错误），也没有写 G0 要断言 ResultCard 可见/视图已刷新/样式非绿色。`COPY:197/198` 根本没提这条 toast，更没提“中性”如何呈现。
- **为什么是中**：这是用户点名的“立即整理”主路径、也是 v27 为闭合 R75 L10 新写的唯一行为；照 v27 文字直译（`neutral`）会让 v27 自己新增的 ResultCard skip 句永远不出现，且“上次结果”不更新；照“保 ResultCard”的写法又保留绿底，与“中性/非绿色”不符。必须在设计里写死，否则实现与 G0 各按各的理解。
- **最小修正（建议 A）**：
  - A（推荐）：`outcome` 先判 `r.failed.length > 0` → `partial/error`（保留现有“部分完成”错误）；否则若 `r.llm?.status==='skipped'` → `{status:'ok', noticeTone:'info', noticeKey:'已跳过模型步骤（白名单）', invalidate:'all-data'}`（这样 `onSuccess` 仍触发 ResultCard，视图刷新）；同时把 `Curator.tsx:124` 改为保留三态（`error`→`danger`，`info`→中性 `.evo-notice`，`ok`→`.evo-notice.ok`），`role=status`；在 `v27:137`/`v27:224` 写明 `hooks.tsx` 不改、`Curator.tsx` 改 tone 映射；G0-11 断言：toast 文案且非绿色、ResultCard 可见且含本地化 skip 句、`上次结果` 变为 skip+计数、无“本次整理已完成。”。
  - B（不推荐）：若坚持 `status:'neutral'`，则必须 `invalidate:'all-data'`，并把 `runResult` 的设置从 `onSuccess` 移出（例如 outcome 带数据/Curator 另读）或撤回“ResultCard 在立即整理显示”的要求；无论哪种，都要改 `Curator.tsx` 且补 COPY/G0。
  - 无论 A/B：把 `已跳过模型步骤（白名单）` 补进 COPY 与 8 语 key 清单（见 L2）。
- **实锤/需验证**：**静态实锤**（上述 4 个源码点）；真机 toast/ResultCard 未跑（需验证）。

## 2. 低 / 非阻塞清单

| ID | 位置 | 发现（本轮独立核过） | 最小修正 | 实锤/需验证 |
|---|---|---|---|---|
| L1 | `COPY:18/28/32/38/39`；`v27:18`；对照 `v27:186`、`COPY:20`、`:128` | **R75 L2 未清**：主路径（子节说明、开关 hint、`当前效果`）仍只讲自动复核+插件工具写入，没提 curator/condense；`COPY:32` `reviewEnabled` hint 仍为“启用后按检查间隔或完成时的最少工具调用自动复核；关闭后不会自动总结技能或保存记忆。”，**没有**“自动整理另由整理设置控制”。源码 `domain/curator/settings.ts:80-88` 默认 `curator.enabled=true`、`autoStart=true`、`llmReview=false`；`rows/curator.ts:66-71` 的自动 tick 只看 curator 设置；`reviewEnabled=false` 时自动整理仍可归档/合并（`llmReview` 开时还挑选），`reviewEnabled` hint 易被 C 端读成“关掉就什么都不会自动改”。 | 主路径（建议只改 `当前效果` 或子节说明一处）补半句“自动整理和手动压缩技能（/evolution condense）里用模型挑选或改写的步骤，也只用名单内模型。”；`COPY:32` 末加“（自动整理另由整理设置控制）”；8 语同步。不单独阻塞。 | 实锤（文本对照+settings/rows 源码） |
| L2 | `v27:137`；`COPY:197/198`、`:206`、`:197-201` | 两条**新用户可见句**只出现在设计稿：`模型步骤已跳过（白名单限制）`（op/reason 缺失/非法兜底）、`已跳过模型步骤（白名单）`（立即整理 toast）；`COPY-DECK` 全文无此二句，§7 的 key 清单（“新句：…两行 CLI 第二行、本地化 skip 10 条…”）也没列它们。COPY 自称“唯一中文母稿；代码里的 `t('中文')` 与动态映射 key 必须逐条出现在本文件并补齐 8 语”，`v27:231` G0-15 又要求动态 8 语/静态测试/COPY 对齐——按现稿实现会两处对不上。 | 在 COPY §6/§7 补这两条中文 + 8 语清单条目（含 `{route}`/`unknown` 说明），并列入动态 key 静态测试；建议同时统一用词（见 L10）。 | 实锤（grep 全文仅 v27:137 命中） |
| L3 | `COPY:165/172-174`；`v27:101` | **R75 L5 未清**：`empty-list` 两条模板仍是 `(tool=memory, model=<provider>/<model>)` / `(tool=skill_manage, action=<action>, model=<provider>/<model>)`，靠 `COPY:165`“model 未知时写 `unknown`”和 `:172`“（model 可填实际或 unknown）”推断；`config-invalid`/`read-error` 已写 `<model or unknown>`，五组不齐。on-empty 在 `evaluateToolGate` 中先于 `route undefined` 判定（`v27:101`），所以 `model` 确实可能未知；实现者可能写出 `model=unknown/unknown` 或 `provider/unknown`。 | 统一改为 `model=<model or unknown>`，并在 `COPY:165` 明写“未知时整值写 `unknown`，不写 `unknown/unknown`”；快照覆盖 empty-list×未知 model。 | 实锤（文本对照）；未接真机 |
| L4 | `COPY:144`；`v27:231` G0-12；`Review.tsx:52-58` | **R75 L7 未清**：findings=0 现空态是 `h3`（“还没有复核记录”/“这次复核没有需要关注的问题”）+ `p`（引导 `/evolution review`），`COPY:144` 仍只说“findings=0 替换空态句、findings>0 统计下 role=status 提示…”，没写只换 `h3` 还是整块、`p` 是否保留。 | 写死：findings=0 且 `lastRunDegraded` 时只换 `h3` 为“上次复核结果读取失败，暂时无法显示。”并保留 `p` 引导（或明确删 `p`）；G0-12 断言 `role=status`/h3 文案。 | 文本缺口（实锤现状） |
| L5 | `v27:175`；`COPY:27/36/52/146` | **R75 L8 未清**：`v27:175` 仍写 `Section 白名单模式已关闭（坏条目中性提示）`，像独立 key；COPY 没有独立 `白名单模式已关闭`（只有开关值 `已关闭`、`已关闭白名单模式。`、`白名单模式已关闭。模型白名单配置无效，开启前请打开选择模型重新保存。`）。实现者可能自造无 8 语 key。 | 二选一：Section off 直接用 COPY:52 的坏名单中性句/开关值/摘要组合，删独立引用；或在 COPY 增独立 key 并 8 语。 | 实锤（文本对照） |
| L6 | `v27:231` G0-11；`v27:137`；`domain/curator/service.ts:339-350` | **R75 L9 未清**：G0-11 仍只写“自动真实 timer 启用 llmReview、手动 run…”，没写自动 tick 首跑会先 `first-run-deferred`（只 seed `lastRunAt/lastSummary`，不调 `#nominate`/gate，`service.ts:339-350`），不 seed/注入时钟会把首跑当 gate 证据；`合法 JSON 缺 llm 不降级` 只在 `v27:137`/`COPY:142` 的行为句里，G0-11/G0-12 探针未写断言（G0-11 只写 10 组 op×reason、`curator.view.llm`/`reportDegraded` 有 reportRunId 且 null/抛错）。 | G0-11 写死 seed/注入时钟，单列 `first-run-deferred` 为非 gate 证据；补“合法 JSON 缺 llm 不 reportDegraded”断言；G0-12 同步。 | 实锤（源码+文本） |
| L7 | `v27:43`；`v27:236`；对照 `v27:269` | **R75 L11 部分未清**：`v27:236` 仍是 `## 6. 仍需注意/未验证（v13）`；`v27:43` 仍写“发布门槛 §1.4”（§1.4 是边界/文案/发布记录，发布门在 §5 Slice 3/COPY §8）；`v27:269` 末行已更新。 | 去 `(v13)`；改“发布门槛见 §5 Slice 3/COPY §8”。 | 实锤（文本） |
| L8 | `v27:224/231`；`v27:137`；`COPY:197/198`；`client/models/curator.ts:78-86`、`client/i18n/catalog/errors.ts:61-62` | 390 验收示例与真实渲染串不一致：`v27:231` G0-7 与 `v27:224` 用“末段（如 `失败 0 个`）”；但工作台“上次结果”走 `plainCuratorSummary` 的既有模板 `过期 {stale} · 归档 {archived} · 待批 {pending} · 合并 {consolidated} · 失败 {failed}`（`errors.ts:61-62`，zh 无“个”，`·` 分隔），实际末段是 `失败 0`。`失败 0 个` 只属于 CLI 第二行的 `curatorSummaryText`。若 G0 照抄示例会误报；此外“末段可见/de/ru 长词”只写进 G0-7，G0-15 仍只写“工作台 390 scrollWidth”。 | G0 断言改用实际串（`失败 0`）或统一摘要格式；G0-15 同步“末段可见（de/ru 长词）”；不要用 CLI 的“个”去断言工作台。 | 实锤（文本+模板） |
| L9 | `COPY:20`；`v27:186` | 用户可见的折叠“更多说明”用了内部术语“自动 tick”（“自动整理（自动 tick、手动整理 /evolution curator run、工作台立即整理）”）；`tick` 不在 COPY:3 的内部词赦免表里，C 端读者不懂。 | 改“自动整理（后台定时、手动整理 /evolution curator run、工作台立即整理）”；`--deep` 建议写 `/evolution review --deep`、`learn` 分开写。8 语同步。 | 文案/白话（实锤） |
| L10 | `v27:137`；`COPY:197` | 两条新兜底句措辞不统一：`模型步骤已跳过（白名单限制）` vs `已跳过模型步骤（白名单）`（语序、括号内容、是否带“限制”都不同）；且立即整理只跑 nominate，toast 却用泛称“模型步骤”，与全篇“模型挑选”术语不一致。 | 统一为“模型挑选”口径，例如兜底 `已跳过模型挑选（白名单限制）`、toast `已跳过模型挑选（白名单）`；或都保留“模型步骤”但同一措辞；8 语同步。 | 文案（实锤） |
| L11 | `v27:110/224/225` | 账目内部不一致：`v27:110` 与 `v27:225` 写 routes “净 −19..−24、566–571”“+53–92 → 3944–3983”，`v27:224` 仍写 `routes.ts（…净 −8..−12、≤600）`（v26 旧值）。实现者照 224 记会与 225 的预算冲突。 | `v27:224` 改 `净 −19..−24、566–571`。 | 实锤（文本） |
| L12 | `COPY:197/206`；`pages.ts:4`；`errors.ts:61-62`；`Curator.tsx:50-51` | **R75 L12 未清/需验证**：`待批` 独立 key 方向正确（现 `pages.ts:4` 有 `待确认`/`已合并`/`合并`/`过期`/`归档`/`失败` 与 ` · 待批 `，无独立 `待批`）；但 `合并` 既有 key 在 en/ja/es/fr/de/ru/pt 是过去分词（merged/マージ済み/zusammengeführt…），作为 ResultCard 分组标签 `合并 · 0` 是否自然未定；`待批` 8 语尚未落成；`COPY:206` 只写“新增 `待批` 独立 key 8 语”。 | 实现前补 `待批` 8 语并母语审校；若 `合并` 语义不顺，新增中性 `合并` key 供 ResultCard/摘要/CLI 共用（与 `已合并` 分开）；至少 G0 静态覆盖。 | 需验证（8 语成品未做） |
| L13 | `v27:137`；`client/models/commands.ts:36-44` | skip 与 `failed>0` 的 toast 优先级未写：若把 `llm.status==='skipped'` 判断放在 `r.failed.length>0` 前并返回中性，会盖掉“本次整理部分完成…”错误（确定性规则确实有失败项）。 | 明确 `failed>0` 先于 skip 中性句（见 M2 修正 A），或合并为“已跳过模型挑选；另有 N 项失败，详情见结果。” | 实锤（文本+源码） |

## 3. 文字线框 / 状态表

### 3.1 390 · “上次结果”（按 v27 主写法与源码推演）

```
v27 主写法 `.evo-stat .evo-v { flex:1 1 auto; min-width:0; overflow-wrap:anywhere }`：
390 宽，`.evo-stat.is-wide` 占满一行（约 342px），标签 div ≈ 52px + gap 12：
┌ 上次结果 ───────────────────────────────┐
│ 自动整理已跳过模型挑选：负责挑选的模型   │  ← value 盒已缩到可用宽，text-align:right
│ （deepseek-official/deepseek-v4-pro）不 │
│ 在白名单。可把该模型加入白名单或关闭白  │
│ 名单模式后重试。 · 过期 0 · 归档 0 ·    │
│ 待批 1 · 合并 0 · 失败 0                │
└─────────────────────────────────────────┘
末段 `失败 0` 可见；de/ru 长词由 overflow-wrap:anywhere 断行。390 裁切本身已修好。

同一条主规则作用到非 text 的 `.evo-v`（未改 `.evo-text` 时）：
改前（现网）：  [技能          12]      [上次检查      2026-12-25 21:50]
改后（v27 主写法）：[技能 12      ]      [上次检查      2026-12-25 21:50]
                    ↑ 非 text 的 .evo-v grow 后文本左起，日期仍右对齐（同一行混排）
```

- 实锤：静态 CSS/JSX（§1 M1）；真机 390/800 未跑。

### 3.2 工作台“立即整理”被白名单跳过（v27 要求 vs 现行框架）

| 可见面 | v27 期望 | 现行框架下落点 | 差距 |
|---|---|---|---|
| toast | 中性“已跳过模型步骤（白名单）”，非绿色“本次整理已完成。” | `hooks.tsx:119-124`；`Curator.tsx:124,136` | 见 M2：`neutral` 不触发 onSuccess；`info` 仍 `.evo-notice.ok` 绿色 |
| ResultCard | 仅 `llm.status==='skipped'` 显本地化句 | `Curator.tsx:112` 只由 `onSuccess` 写 `runResult` | `neutral` → ResultCard 不出现 |
| 上次结果 | `{本地化 skip 句} · {plainCuratorSummary}` | `outcome.invalidate`（neutral 默认 null；ok 分支 'all-data'） | `neutral`+null → 不刷新 |
| 视图内文案 | `llm.message` 不上屏，按 op/reason/route 10 key；缺 op/reason 用通用句 | `Curator.tsx` 现无 `llm`；设计 v27:137 已写 | 设计成立；两句未入 COPY（L2） |
| CLI `curator run` / `report` | skip 两行：skip 句 + `不靠模型的规则已照常运行（五项）。`；非 skip 原样 | 现 `commands.ts:142-153,306,310`：run→message，report→JSON；raw 结果含 `report`+`llm`（service.ts:415-428,268-278） | 设计成立；需实现分支 + 真 stdout |

### 3.3 R75 低项闭环对照（我本轮独立核）

| R75 | 主题 | v27 状态 | 证据 |
|---|---|---|---|
| L1 | `空保存` 命名 | ✅ 已改 | `v27:152`“空名单恢复/关闭…与开启中保存空草稿拦截是两条路径”；`COPY:54/57` |
| L2 | 主路径 curator / `reviewEnabled` hint 注记 | ❌ 未清 | 见 L1 |
| L3 | 更多说明范围 | ✅ 已限定 | `v27:186` 与 `COPY:20` 555 字逐字一致；“自动整理（自动 tick、手动整理 /evolution curator run、工作台立即整理）和手动压缩技能（/evolution condense）…；/evolution curator nominate 与 --deep/learn…不在本门控范围” |
| L4 | `COPY:142` 损坏/缺 llm | ✅ 已改 | `COPY:142`“返回 null（含损坏 JSON）或抛错；合法 JSON 缺 llm 不降级；无 reportRunId…正常空态”；`v27:128` 同向 |
| L5 | empty-list 模板 `<model or unknown>` | ❌ 未清 | 见 L3 |
| L6 | skipped 缺 op/reason/route 兜底 | ◐ 设计已写、COPY 未收 | `v27:137` 有通用句/route unknown；`COPY` 无（L2） |
| L7 | findings=0 替换范围 | ❌ 未清 | 见 L4 |
| L8 | Section off key | ❌ 未清 | 见 L5 |
| L9 | G0-11 first-run / 缺 llm 断言 | ❌ 未清 | 见 L6 |
| L10 | 立即整理 toast | ◐ 文案已写、契约未写死/COPY 未收 | 见 M2、L2、L13 |
| L11 | 文档卫生 | ◐ 两项未清 | 见 L7 |
| L12 | `待批` 8 语 / `合并` 语义 | ◐ 方向保留，成品未落 | 见 L12 |

### 3.4 发布/边界核对（全部在本轮文字里亲核）

| 硬项 | v27 位置 | 结果 |
|---|---|---|
| 真实模型不发布除非明确豁免并记录 | `v27:234`“真实模型证据为发布硬门…拿不到不发布，除非用户明确豁免且发布记录写明豁免范围，不能用 mock 代替”；`COPY:216` | ✅ |
| 同 tag host+tools+UI | `v27:234`“同版本/同 tag 同时含 host+tools+UI（tag 内容断言）”；`COPY:214` | ✅ |
| registry 新装 fresh profile / 新版本 / 不混 0.78 / 不移动 0.78.0 | `v27:234`；`COPY:214` | ✅ |
| 三层验收 | `v27:234`“fake 集成/rc5 真机宿主/至少一次真实提供方” | ✅ |
| G0-5/7/8/11 回写 | `v27:234`“G0-5/G0-7/G0-8/G0-11 结果回写” | ✅ |
| G0-11 profile 路径 / 真实 timer | `v27:231` G0-11“自动真实 timer 启用 llmReview”“默认治理路由同源与 fresh 目录可见性…改 profile 配置…仍不可见→G0-11 失败/停下升版”；`COPY:217` | ✅（first-run seed 见 L6） |
| 桌面不声称 | `v27:43/239`“真实模型/桌面/8 语母语/390/暗色/读屏未验”；`COPY:217` 含“桌面端” | ✅ |
| 10 条 op×reason | `v27:119-127` vs `COPY:187-196`：逐条最长句比对 **10/10 相同**（含 route-unreadable 两句）；`read-error` 两句均不含“不在白名单/加入白名单”；route-unreadable 两句均写“不在设置页”、不含“整理设置” | ✅ |
| 更多说明逐字 | `v27:186` vs `COPY:20`：555 字完全相同 | ✅ |
| route-unreadable 仅读抛错、缺/空/非字符串回落 | `v27:115/224`；现 `platform/curator-model.ts:19-22` 只对 `curatorProvider/curatorModel` 缺/空/非字符串回落 `deepseek-official/deepseek-v4-pro`；设计一致 | ✅ |
| COPY v27 哈希 | `5d4953f3…` 与任务一致；`v27` 哈希 `3fdecf1d…` 一致 | ✅ |

## 4. 替代建议（不改已确认范围）

1. **M1 只修一行**：把 390 规则写成作用域 `.evo-stat .evo-v.evo-text`（或基规则 `flex:0 1 auto`），不碰非 text 数值；G0 加“非 text 数值仍右对齐”回归。这样无需改 `StatRow`/JSX，390 结论保留。
2. **M2 用 `ok + info` 而不是 `neutral`**：保留 `onSuccess`，让 ResultCard 与 `invalidate:'all-data'` 走通；只把 Curator 的 `info` 映到中性样式（`error→danger`，`info→默认 .evo-notice`，`ok→.ok`）。若不想动 Curator 样式，则不要承诺“中性/非绿”，只承诺“不显示本次整理已完成”；但这与用户原话冲突，建议前者。
3. **消 COPY 漂移**：`v27:137` 已经是一段“全部规则”的长句，建议把 390、toast、op/reason 兜底、两行 CLI、ResultCard 拆成短条目；COPY 只写“条件见设计 §X”+ 中文逐字 + 8 语清单，避免再出现“设计写了、COPY 没有”的 L2/L10 类漏项。
4. **L8 的验收**：G0 的末段断言用“实际渲染串匹配”而非固定写死 `失败 0 个`；或者统一工作台“上次结果”和 CLI 第二行都为 `过期 N 个、…`（但会动既有 `plainCuratorSummary` 模板，需评估回归，不建议本次顺手改）。
5. **“加入白名单/关闭模式”入口**：所有 skip 句已给动作，但工作台没有直接“去设置”链接；低优先，可在 ResultCard 旁加跳转，不阻塞。

## 5. 仍成立（本轮独立核过）

- **哈希/基线**：`v27` sha256 `3fdecf1d…`、`COPY` `5d4953f3…` 与任务一致；仓库 HEAD `7befffaa3`；rc5 源 HEAD `42235f12`。
- **10 条 op×reason、更多说明**：逐字一致（见 §3.4）；`read-error`/route-unreadable 的限定语符合要求。
- **`reportDegraded` 四态**：`domain/curator/service.ts:268-281`：`reportRunId` 缺失/空→不调用；artifact 缺失/kind 不符/content 缺失/JSON 解析失败→`null`；合法 JSON 返回信封（缺 `llm`/形状坏不触发 null）；`v27:128`、`COPY:142` 与之一致；`report(base.reportRunId)` 用同一 `base` 避免 state 二次读漂移。
- **工作台/CLI 分流**：`v27:137`、`COPY:197/198` 明确 `llm.message` 仅 CLI/report/诊断 fallback；工作台按 `op/reason/route` 10 key；缺 op/reason→本地化通用句、route 缺失→`unknown`；ResultCard 仅 `llm.status==='skipped'` 显句；`curator run` 非 skip 走 `formatResult` message、`curator report` 非 skip 走 JSON envelope，与现行 `platform/commands.ts:142-153,306,310` 一致（raw 结果已含 `report`+`llm`，`service.ts:415-428`；`report` 返回 `{runId,artifactId,resultRef,report}`，`:268-278`）。
- **计数来源**：`domain/curator/run.ts:139-141` 的 `summaryOf(report)` 取 `staleCandidates/archived/pending/consolidated/failed` 长度；`report` artifact 同源（`run.ts:227-248`）；CLI 第二行 `curatorSummaryText(envelope.report)`、ResultCard 顶层数组（`service.ts:415-428`）、`上次结果` `plainCuratorSummary(lastSummary)` 三者计数同源，无发现不一致；`待批`/`合并` 已存在于 `plainCuratorSummary` 既有模板（`errors.ts:61-62`、`client/models/curator.ts:81-84`）。
- **`待批` 独立 key 方向**：现 `pages.ts:4` 解析出 827 个 key，其中 `待确认`/`已合并`/`合并`/`过期`/`归档`/`失败` 存在，独立 `待批` 不存在（只有 ` · 待批 `）；`Curator.tsx:50-51` 现用 `待确认`/`已合并`；统一到 `待批`/`合并` 需要新增独立 key，设计与 COPY §7 已写。
- **空名单/开关/运行位置主流程**：空列表阻止开启（`COPY:107`，`evaluateEnable` `v27:68`）；模式关可先配置（`v27:154`）；`modeOn` 三态与恢复默认分流（`v27:142-153`）；`modeOn===null` 隐藏开关/字段但保留修复入口；点保存空草稿拦截与恢复默认无关（`v27:152/160`、`COPY:57/111`）；手工 inject+白名单显示实际值+警告+`改为插件内辅助`、不自动改写（`v27:15/142/162`、`COPY:108`）；`reviewModeDraft` 等值清 draft、被拒清 draft（`v27:162`、`COPY:119`）。
- **边界诚实度**：只读/搜索不拦仍记 usage/read-evidence（`v27:17/30/101/215`、`COPY:20`）；`feedback`/pin/unpin 属写；merge 命令不管；`--deep`/learn/nominate 不在自动门控、弱写仍拒；文件/shell/脚本/外部同步旁路写明；review 行未激活→off 且不称无条件 fail-closed；诊断 200 条不持久；旧 aux 不半途终止；子代理/job child 不触发自动复核、写门按自身模型；`reviewEnabled=false` 时自动复核停用但写门/curator 门仍按快照（`v27:41/86/133/172/178`、矩阵 `:192-218`）；没有发现夸大为“绝对阻止所有改技能/记忆”。
- **发布/边界**：见 §3.4，全部在文字中明确。
- **状态机与通知/审计主链路**（与产品可见面相关的部分）：`v27:78-88` 的 audited/非 completed/非前台/readError/disabled/inject/off 与 UI 优先级 0/0b/1a/1b/2/3/4/5/6（`v27:167-176`、`COPY:126-136`）同向；`inactive` 三对照不渲染 Section/不冻结 8 字段/不弹假 alert（`v27:74/138`、`COPY:138`）；`viewStatus` loading/error/ready 不把缓存旧值当实时。

## 6. 未验证 / 需验证

- 本报告是**只读设计评审**：未实现、未跑单测/G0、未起宿主/浏览器/安装、未截图。390/800 真机 DOM、8 语渲染、暗色、读屏均未验。
- **M1**：需实现后看 390（`scrollWidth<=clientWidth`、末段可见、de/ru 长词）**以及**非 text 数值对齐回归（Overview/Review/Memory/Diagnostics/Curator 对照截图或 computed style）。
- **M2**：需真机验证“立即整理”skip 后的 toast 文案/颜色、ResultCard 可见/含本地化句、`上次结果` 更新、无“本次整理已完成。”；以及 skip+failed 的优先级。
- **工作台 skipped 全链路**：`Curator.tsx` 10-key 本地化、缺失 op/reason 兜底、route unknown、`上次结果` 与 `plainCuratorSummary` 实际末段（`失败 0`）、`reportDegraded` 只失败句、`normalizeCuratorRun`/`normalizeCurator` 保留 `llm`/`reportDegraded`、8 语不含中文/不出现 `[object Object]`。
- **CLI**：`curator run`/`curator report` skip 两行真实 stdout；非 skip 原样（run→message、report→JSON）；`curator report <runId>` 旧 skipped 报告；`curator run --dry-run` 不可达/如有则第二行“照常运行”口径；condense skip（dry-run 不调/不写、输出专用句）。
- **report 四态**：无 reportRunId 正常；有且 null/抛错降级；合法 JSON 缺 `llm` 不降级；`llm` 形状坏不降级；`report()` 返回合法 JSON 但 `report` 非对象（如 `null`/`"x"`/`[]`）的归属未写，建议 G0-12 补断言（不误报降级、不抛到页面）。
- **8 语**：`待批` 独立 key、`过期/归档/合并/失败` 词表、10 条 skip、两条新兜底/toast、两行第二行、`curatorSummaryText`、反馈/报告局部句、viewStatus/inactive 句；母语审校；`合并` 既有 key 作分组标签的语义。
- **G0-11**：自动真实 timer 需 seed 或注入时钟，区分 `first-run-deferred`；默认治理路由 fresh 目录可见性/profile 路径；`合法 JSON 缺 llm 不降级` 断言。
- **发布**：真实提供方强轮触发+弱轮跳过/写拒、rc5 真机全矩阵、registry 新装 fresh profile、同 tag 内容断言、桌面端、G0-5/7/8/11 回写均未执行；本报告不背书。

## 7. 必须修清单

- **必须修（中阻塞，2）**：
  - **M1**：`v27:224` 的 390 主规则改为只作用于 `.evo-stat .evo-v.evo-text`（含 `text-align:right`），或基规则 `flex:0 1 auto`（不 grow）；删除/不采用全 `.evo-stat .evo-v` 的 `flex:1 1 auto`。更正“上次结果在 `.evo-stat-top`”的机制说明；G0-7/G0-15 增加非 text 数值右对齐回归断言，并保留 390 `scrollWidth`+末段可见（de/ru 长词）。
  - **M2**：在 `v27:137`/`v27:224` 写死“立即整理”skip 的 `CommandOutcome`：`failed>0` 先走 partial/error；否则 `status:'ok' + noticeTone:'info' + invalidate:'all-data'`（保留 `onSuccess`→ResultCard 与视图刷新），并改 `Curator.tsx` 的 notice tone 映射使 `info` 为中性样式（非 `.ok` 绿）；或明确 `neutral` 方案下的 onSuccess/ResultCard/刷新替代路径。G0-11 断言 toast 文案/样式、ResultCard、视图刷新、无“本次整理已完成。”；“已跳过模型步骤（白名单）”补进 COPY/8 语。
- **建议同批清（低，不单独阻塞；v27 不可称“低项已清”）**：L1（R75 L2 主路径 curator/`reviewEnabled` 注记）→ L2（COPY 补两条新句+8 语+动态 key）→ L3（empty-list 模板）→ L4（findings=0 范围）→ L5（Section off key）→ L6（G0-11 first-run seed/缺 llm 断言）→ L7（文档卫生）→ L8（390 验收串与 G0-15 末段）→ L9（`自动 tick` 白话）→ L10（兜底/toast 用词统一）→ L11（routes 账目）→ L12（`待批` 8 语/`合并` 语义）→ L13（skip+failed 优先级，已并入 M2）。

## 8. 结论

v27 在 R75 的中项（390 裁切）上给出了正确的方向：`.evo-stat .evo-v` 可收缩 + `min-width:0` + `overflow-wrap:anywhere` 确实覆盖了 `extra.css.ts:122` 的 `flex:0 0 auto`，`上次结果` 在 390 下能够折行、末段可见；同时 10 条 op×reason、更多说明、`reportDegraded` 口径、空名单/恢复默认命名、发布硬门与边界均保持收敛，未发现新的高阻塞或夸大承诺。但：

1. **M1**：主写法 `flex:1 1 auto` 加在所有 `.evo-v` 上，会让 Overview/Review/Memory/Diagnostics/Curator 的非 text 数值失去右对齐、与同排日期混排；这是 390 修复带来的全站 UX 回归。安全的 `.evo-v.evo-text` 备选就在同一句里，应直接写死它或改用 `flex:0 1 auto`。
2. **M2**：v27 为 R75 L10 新写的“立即整理”skip 中性 toast，与现行 `hooks.tsx` 的 `neutral` 分支、`Curator.tsx` 的 `onSuccess` 与 notice tone 映射冲突；按直译实现会丢 ResultCard/不刷新，按保 ResultCard 实现又保留绿底；v27 没有写死契约与 G0 断言。
3. v27 只清了 R75 的 L1/L3/L4，**L2/L5/L7/L8/L9/L11/L12 仍未清**，并新增两条未入 COPY 的用户句；不能宣称“低项已清”。

**裁决：`changes-required`（高 0；中 2；低 13）。** 修完 M1/M2 并升版后再拉全新评审；当前不进入实现。
