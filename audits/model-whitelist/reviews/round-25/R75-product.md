# R75 · 产品 / 语义 / 发布 / UX 独立评审（v26）

- 评审对象（只读，已核 sha256）：
  - `audits/model-whitelist/MODEL-WHITELIST-DESIGN.v26.md`：`722007851c8afe074e9bc3e202b8e2d2809c0e68a824dc33131b553f06ae7fe5`（与任务给定一致）。
  - `audits/model-whitelist/COPY-DECK.md`：`2974483f1e6d29591a4e8b672651d609e99f4afb3493997100d4709a290e21cb`（与任务给定一致）。
- 基线：`D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；`D:\dsh\_lab\rc5-source` HEAD `42235f12`（均已核）。
- 透镜：产品 / 语义 / 发布 / UX。只读审查；未改其它文件、未实现、未跑宿主/浏览器/安装/单测、未截图。以下每条结论均来自我本轮亲自读到的两稿文字或源码。

## 0. 裁决

**`changes-required`**：无高阻塞；**1 个中阻塞（M1：390 主路径“上次结果”的换行规则按现行 CSS 不生效，设计写死的补救规则无法让该行换行，390 必然裁切）**；另有 12 条低/文案/兜底/文档卫生项（含上轮点名仍未清的 `空保存` 命名、主路径 curator 半句、`reviewEnabled` hint 注记、更多说明范围、`COPY:142` 口径）。

判断依据：

1. 上轮真正的高/中项（工作台本地化、行位置、`COPY` 主体状态句、`待批` 独立 key 方向、report 四态设计、空名单恢复分流、`COPY:112` 冻结条件、`COPY:144` 非 null）本轮**大多已闭合**（逐项见 §5），未发现新的高/中语义矛盾、夸大承诺或发布硬门松动。
2. 但 **M1** 不是“未验证”而是**规则本身无效**：v26 把 390 的修法写成 `.evo-stat .evo-v { min-width:0; overflow-wrap:anywhere }`（`v26:224`），而现行 `styles/extra.css.ts:122` 的 `.evo-stat .evo-v { flex: 0 0 auto }` 仍在、优先级相同且未被覆盖；`flex-basis:auto` 取 max-content、`flex-shrink:0` 禁止收缩，`min-width:0` 无对象可作用；`overflow-wrap:anywhere` 只影响 min-content，不改变 flex base（max-content）。结果是在 390 容器里长文本仍按整行 max-content 撑开，被 `extra.css.ts:16` `.evo-view-pad { overflow-x:hidden }` 裁掉。主路径“上次结果”恰好新增了 60–100 字 skip 句 + 五项计数；这是用户点名的 390 验收面，且 v26 的 G0-11/G0-15 写了 `scrollWidth` 断言，按现稿实现会直接失败或需现场改设计。故列中，不降为低。
3. 其余均为低/文案/兜底/文档项，单独看都不阻塞；但 **v26 不能宣称“低项已清”**：`v26:152` 仍叫“空保存”、`COPY:18/28/32/38` 主路径仍未提 curator/condense、`COPY:32` 仍无“自动整理另由整理设置控制”、`COPY:20` 更多说明仍过宽、`COPY:142` 仍写“null/损坏/抛错”。

## 1. 高 / 中清单

### 高阻塞

- **无。**

### M1（中｜UX/验收）390 主路径“上次结果”换行规则不生效，新增的长 skip 句会被裁切

- **位置**：`v26:137`（“上次结果”单行 `{本地化 skip 句} · {plainCuratorSummary(...)}`）、`v26:224`（`.evo-stat .evo-v { min-width:0; overflow-wrap:anywhere }`、`.evo-text` wrap；390 实测 scrollWidth）、`v26:231` G0-15“工作台 390 scrollWidth”；`COPY:197/198`（390 换行）、`COPY:145`（不出现用户内容/截断无关）。
- **源码实锤（本轮读）**：
  - `client/workbench/pages/Curator.tsx:127-131`：`lastResult = plainCuratorSummary(t, data.lastSummary)`，作为 `StatRow` 的 `{ key:'lastResult', label:t('上次结果'), value:lastResult, wide:true, text:true }`。
  - `client/ui/primitives/index.tsx:90,93,103`：`valueCls = 'evo-v' + 'evo-text'`；`wide` 映射为 `.evo-stat.is-wide`。
  - `client/styles/pages.css.ts:57-58`：`.evo-stat .evo-v { white-space:nowrap }`，`.evo-stat .evo-v.evo-text { white-space:normal; text-align:right }`（specificity 0,3,0，能覆盖 nowrap，所以“能换行”只到 `white-space` 这一层）。
  - `client/styles/extra.css.ts:120-122`：`.evo-stat-top { flex-wrap: nowrap; align-items:flex-start; justify-content:space-between }`；`.evo-stat.is-stacked .evo-k { white-space:normal; overflow-wrap:anywhere; min-width:0 }`；**`.evo-stat .evo-v { flex: 0 0 auto }`**。
  - `client/styles/extra.css.ts:16`：`.evo-view-pad { overflow-x:hidden; min-width:0 }`；`extra.css.ts:86-88` `.evo-stat-row { flex-wrap:wrap }`、`.evo-stat { flex:1 1 0; min-width:140px }`、`.evo-stat.is-wide { flex:1.7 1 0 }`；`extra.css.ts:181-186` `@container evo-main (max-width:460px) { .evo-stat{flex-basis:100%} .evo-stat.is-wide{flex-basis:100%} }`。
  - `client/styles/index.ts:1-8`：加载顺序 tokens→base→pages→extra→motion；`.evo-v.evo-text` 的 `white-space:normal`（0,3,0）仍赢 `extra` 的 `white-space:nowrap`（0,2,0），但 **`flex:0 0 auto` 没有任何更高优先级规则覆盖**。
- **机制**：在 `.evo-stat-top` 这个 nowrap flex 行里，`.evo-v.evo-text` 的 flex-basis 为 `auto`→内容 max-content（整句不折行宽度）；`flex-shrink:0`→可用空间不足也不收缩；`min-width:0` 只解除自动最小尺寸，**收缩系数仍是 0，无效果**；`overflow-wrap:anywhere` 只降低 min-content，不降低 max-content 的 flex base。结论：长 skip 句 + 计数仍是单行 max-content，超出 `.evo-stat.is-wide` 并被 `.evo-view-pad` 的 `overflow-x:hidden` 裁掉；390 下最后几项（如“失败 0 个”）不可见，`scrollWidth > clientWidth`。
- **与 v26 规则的差距**：v26 只写“加 `min-width:0; overflow-wrap:anywhere`”，没有改 `flex: 0 0 auto` 为可收缩，也没有加 `max-width:100%` 或换行布局。`base.css.ts:22` 的 `.evo-text { white-space:normal }` 同理不足以在 flex 中生效。
- **最小修正**（任一，建议同时写进 `v26:224` 与 `COPY:198`）：
  1. 在 `extra.css.ts` 的 `.evo-stat .evo-v` 规则中把 `flex: 0 0 auto` 改为 `flex: 0 1 auto`，并加 `min-width:0; overflow-wrap:anywhere`；或
  2. 新增/追加更具体的 `.evo-stat .evo-v.evo-text { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; text-align: right; }`（保持 `.evo-stat-top { min-width:0 }`），在 390 下让值收窄并折行；同时确认 `.evo-k` 仍保持 nowrap 不挤掉。
- **验收补强**：G0-11/G0-15 不只断言 `scrollWidth<=clientWidth`，还要断言“上次结果”的**末段文本可见**（如 `失败 0 个` 的 bounding box 落在卡片内/`getClientRects()` 高度 > 单行），并覆盖 de/ru 长词、`run:` 旧串、未知长串、`reportDegraded` 句、skip 句。
- **实锤/需验证**：**静态实锤**（上述 CSS/JSX 源码）；真机 390 DOM 未跑（按规则属需验证），但按 flex 规范不是“碰运气”的问题。

## 2. 低 / 非阻塞清单

| ID | 位置 | 发现（我独立核过） | 最小修正 | 实锤/需验证 |
|---|---|---|---|---|
| L1 | `v26:152`；`COPY:54`；对照 `v26:160`、`COPY:57/59/111` | 上轮点名的“空保存”仍作为标题留在 `v26:152`；其正文是 `modeOn true→关闭白名单模式？` / `modeOn false→按钮禁用+没有可清空的模型。`，这只能是**恢复默认/关闭**分支（保存按钮在保存空草稿时是 `v26:160` 的拦截 alert）。虽然它在“恢复默认”小节内、且 `v26:160`/`COPY:57/111` 都写对了，但标题字面会把实现者引向“空保存→关闭确认”，与“保存空草稿拦截”相反。`COPY:54` 的“空保存×panelOpen”同样是恢复默认语境的误称。 | `v26:152` 标题改“**空名单恢复/关闭**（`count===0 && invalidCount===0`）”，`COPY:54` 改“空名单×panelOpen”，并在标题处写一句“与点保存的空草稿拦截无关（见 `v26:160`/`COPY:57/111`）”。 | 实锤（文本对照） |
| L2 | `COPY:18/28/32/38/39`；`v26:186`；对照 `v26:30/41/136/213` | 上轮点名的“主路径补 curator”仍未落：子节说明、开关 hint、`当前效果`、`reviewEnabled` hint 都只讲自动复核+插件工具写入；curator/condense 只在折叠“更多说明”和事后 skip 句。并且 `COPY:32` 的 `reviewEnabled` hint 仍是“关闭后不会自动总结技能或保存记忆。”——`reviewEnabled=false` 时 `curator.llmReview` 仍可挑选并归档/合并技能（`v26:41/136/213`、`service.ts:379-390`、`run.ts:215-217`），对 C 端是过强承诺。 | 主路径（子节说明或 `当前效果`）补半句“自动整理和手动压缩技能（/evolution condense）里用模型挑选或改写的步骤，也只用名单内模型。”；`COPY:32` 末尾加“（自动整理另由整理设置控制）”，并把“自动总结技能”统一成“自动复核”。8 语同步。 | 实锤（文本+`service.ts`） |
| L3 | `COPY:20`；`v26:186`；对照 `v26:30/30`、`v26:213` | 更多说明仍写“工作台、自动整理和手动整理（包括手动压缩技能 /evolution condense）里**凡是用模型挑选或改写的步骤**，都会核对负责挑选或改写的模型”。`/evolution curator nominate` job 也是手动整理里用模型挑选（v26:30 明说 `--deep`/nominate job prompt 只读、G0-8 只管工具面；v26:213 手动 review/learn/`--deep` 自动门控不拦），它不过 gate；读用户会以为 nominate/`--deep` 也过白名单。 | 限定为“自动整理（自动 tick / 手动 run / 工作台立即整理）与手动压缩技能 /evolution condense 里用模型挑选或改写的步骤”；nominate/`--deep`/learn 另说“只读不改技能/记忆；其中通过插件工具写入仍会被拒”。 | 实锤（文本对账） |
| L4 | `COPY:142`；`v26:128/137` | `COPY:142` 仍写 reportDegraded“仅当 `reportRunId` 已存在而 `report()` 返回 **null/损坏/抛错**”。`report()` 只返回信封或 null；损坏 JSON 已在 `report()` 内归 null（`service.ts:272-281`），合法 JSON 但形状坏/缺 `llm` 会返回非 null 信封；按字面“损坏另判”容易把合法 JSON 缺 `llm` 误报降级，与 `v26:128/137`“仅 null/抛错；合法 JSON 缺 llm 不误报”相抵。 | 改“仅当 `reportRunId` 非空且 `report()` 返回 null（含缺 artifact/JSON 损坏）或抛错；合法 JSON 缺 `llm` 不降级”。 | 实锤（文本+`service.ts`） |
| L5 | `COPY:165/172-174`；`v26:101` | `empty-list` 两条模板仍是 `(tool=memory, model=<provider>/<model>)` / `(tool=skill_manage, action=<action>, model=<provider>/<model>)`，靠 `COPY:165` 总约定“model 未知时写 `unknown`”和 `COPY:172` 的“（model 可填实际或 unknown）”推断整值写 `unknown`。`config-invalid`/`read-error` 已用 `<model or unknown>`，五组模板不齐，实现者可能写 `unknown/unknown`。 | 把 `empty-list` 两条模板改为 `model=<model or unknown>`（与 config-invalid/read-error 对齐），并在 `COPY:165` 明写“未知时整值写 `unknown`，不写 `unknown/unknown`”。 | 实锤（文本） |
| L6 | `v26:137`；`COPY:197/198`；`client/models/curator.ts:70-86`；`Curator.tsx:45-72` | skipped 但 `llm.op`/`reason`/`route` 缺失/非法（旧值、手改、损坏 artifact）时的兜底仍未写：工作台靠 `llm.op/reason/route` 组 key；缺字段可能拼出不存在 key、空句，或诱使实现者回退 `llm.message`（中文泄漏）。“route 缺失时 not-allowed 写 `unknown`”也没写死。 | 写死：skipped 且 `op/reason` 不在 10 条表内→本地化通用句（如“自动整理已跳过模型步骤，不靠模型的规则已照常运行。”），永不回退 `llm.message`；`route` 缺失时 not-allowed 用 `unknown`；单测覆盖。 | 实锤（源码+文本缺口） |
| L7 | `COPY:144`；`Review.tsx:39-58` | 上轮“findings=0 替换空态句”范围仍未写死：现空态是 `h3`（“还没有复核记录”/“这次复核没有需要关注的问题”）+ `p`（引导 `/evolution review` 或说明留意发现）。`COPY:144` 只说“替换空态句”，没写只换 `h3` 还是整块；若整块替换会丢引导，若只换 h3 副句不搭。 | 明确：findings=0 时 `h3` 改“上次复核结果读取失败，暂时无法显示。”（或保留 h3 空态、在统计下给 `role=status` 句），是否保留 `p` 引导写死；`role=status` 断言同步。 | 文本缺口（实锤现状） |
| L8 | `v26:175`；`COPY:27/36/52/175` | `v26:175` 仍写 `Section 白名单模式已关闭（坏条目中性提示）`，像是一个独立 key；但 COPY 没有独立 `白名单模式已关闭`（有开关值 `已关闭`、摘要 `已选 {n} 个 · 白名单模式关闭，暂不生效`、坏名单中性句 `白名单模式已关闭。模型白名单配置无效，开启前请打开选择模型重新保存。`；`pages.ts` 现有 `已关闭` 但非该句）。实现者可能自造无 8 语 key。 | 二选一：① Section off 直接用 COPY:52 的坏名单中性句/开关值/摘要组合，删 `白名单模式已关闭` 独立引用；② 在 COPY 增独立 key 并 8 语。 | 实锤（文本+catalog） |
| L9 | `v26:231` G0-11；`service.ts:326-358`；`COPY:217` | G0-11 仍只写“自动真实 timer 启用 llmReview”；但自动 tick 首跑在 `#enterRun` 进入前就 `first-run-deferred`（只 seed `lastRunAt`/`lastSummary`，不调 `#nominate`/gate），若真机不 seed 或注入时钟，G0-11 的自动 tick 用例会误把 `first-run-deferred` 当 gate 证据。`v26:137` 要求 `plainCuratorSummary` 处理 `first-run-deferred` 是对的；验收需点名区分。 | G0-11 自动 tick 写死：seed 早于 interval 的 `curator.state.lastRunAt` 或注入时钟；`first-run-deferred` 单列“非 gate 证据”；补一条“合法 JSON 缺 llm 不 reportDegraded”断言（现 G0-11 只写 artifact 缺失或 JSON 损坏）。 | 实锤（源码+文本） |
| L10 | `client/models/commands.ts:31-45`；`client/models/curator.ts:70-76`；`service.ts:379-390,415-428` | 工作台 `立即整理` 的 toast：`curatorRunDef.outcome` 只在 `normalizeCuratorRun(data).skipped !== undefined` 时走中性提示；白名单跳过时顶层 `skipped` 为空，只有 `llm.status='skipped'`，于是落最后一行 `{status:'ok', noticeTone:'ok', noticeKey:'本次整理已完成。'}`——绿色成功 toast 与下方 ResultCard 的“自动整理已跳过模型挑选…”同时出现。结果不假（确定性步骤确实完成），但语义易被读成模型挑选也完成了；且 `client/models/commands.ts` 未出现在 `v26:224` 文件清单。 | 写进设计/文件清单：`outcome` 同样识别 `llm.status==='skipped'`→中性提示（如“本次整理已完成，模型挑选步骤已跳过。”，8 语）或依赖 ResultCard 而不弹成功提示；G0-11 断言该 toast 文案。 | 实锤（源码） |
| L11 | `v26:43/236/259` | 文档卫生仍未清：`v26:236` 标题 `## 6. 仍需注意/未验证（v13）`；`v26:43` “发布门槛 §1.4”（§1.4 是边界/文案/发布记录，发布门在 §5 Slice 3/COPY §8）；`v26:259` “本文件 v17 = 第十五轮全部阻塞修复稿”。 | 去 `(v13)`；改“发布门槛见 §5 Slice 3/COPY §8”；末行改“本文件 v26 = 第二十五轮候选稿”。 | 实锤（文本） |
| L12 | `COPY:206/208`；`pages.ts` 既有 `合并`；`Curator.tsx:51`；`errors.ts:61` | 五组统一为 `过期/归档/待批/合并/失败` 方向正确（旧摘要已用 `待批/合并`，ResultCard 旧用 `待确认/已合并`；`待批` 独立 key 确实不存在，需新增 8 语）。但既有 `合并` 8 语是 past participle（merged / マージ済み / zusammengeführt…），与中文中性“合并”略不同；`待批` 也需选好 8 语（pending/承認待ち…），避免与“待我确认/合并待批”混读。 | 保持 `合并` 键可接受（上轮低项已说明）；若做语义提升，新增中性 `合并` 键给 ResultCard/摘要/CLI 共用；`待批` 8 语与 `合并待批` 术语对齐。 | 需验证（8 语清单/母语审校未做） |

## 3. 文字线框 / 状态表

### 3.1 390px · 工作台“上次结果”（按现行 CSS 与 v26 规则推演）

```
期望（390）：
┌ 上次结果 ─────────────────────────────┐
│ 自动整理已跳过模型挑选：负责挑选的模型 │
│ （provider/model）不在白名单。可把该模 │
│ 型加入白名单或关闭白名单模式后重试。 · │
│ 过期 0 个、归档 0 个、待批 1 个、合并 0 │
│ 个、失败 0 个                           │
└────────────────────────────────────────┘

按 v26 现规则实际（flex:0 0 auto 未被覆盖）：
┌ 上次结果 ─────────────────────────────┐
│ 自动整理已跳过模型挑选：负责挑选的模型（provider/model）不在白名单。可把该模型加入白名单或关闭白名单模式后重试。 · 过期 0 个、归档 0 个、待批 1 个、合并 0 个、失败 0 个   ← 单行 max-content，右侧被裁
└────────────────────────────────────────┘
```

- 修正后：`.evo-v.evo-text` 可收缩 + `min-width:0` + `overflow-wrap:anywhere`；390 下“失败 0 个”可见，不断行成孤字。

### 3.2 工作台 `立即整理` 被白名单跳过时的可见面（状态表；L10）

| 可见面 | 现设计/源码推演 | 问题 |
|---|---|---|
| toast（`commands.run` outcome） | 绿色“本次整理已完成。”（`commands.ts:43`） | 与 skip 句同时出现，易读成模型挑选已完成（L10） |
| ResultCard | 标题“本次整理结果”+ 本地化 skip 句 + 五组 `过期/归档/待批/合并/失败` | 设计已写对（`v26:137`、`COPY:197/198`） |
| “上次结果” | `{本地化 skip 句} · {plainCuratorSummary(lastSummary)}` | 机制成立；390 布局见 M1 |
| CLI `/evolution curator run` | 第 1 行 skip message；第 2 行 `不靠模型的规则已照常运行（过期 N 个、归档 N 个、待批 N 个、合并 N 个、失败 N 个）。` | 设计已写对；与 `run().message`/`report.llm` 同源；需真 stdout 验（见 §6） |

### 3.3 `reportDegraded` 四态（设计口径正确；COPY:142 需对齐）

| `reportRunId` | `report()` | 期望 | 依据 |
|---|---|---|---|
| undefined / `''` | 不调用 | 正常空态（`—`/首次整理文案）；无 `llm`、不置 `reportDegraded` | `v26:128`；`service.ts:268-282`（state 无 reportRunId→`id undefined`→null；`''`→null） |
| 非空 | null（artifact 缺失、kind 不符、content 缺失、JSON 损坏） | 不返回 `llm`；`reportDegraded:true`；显示“上次整理结果读取失败，暂时无法显示。” | `v26:128/137`；`service.ts:272-281` |
| 非空 | 抛错 | 同 null 降级 | `v26:128` |
| 非空 | 合法信封，缺 `llm` 或 `llm` 形状未知 | 正常返回信封；不置 `reportDegraded`；无 skip 行（计数仍显示） | `v26:137`；`report()` 不做形状校验；`COPY:142` 的“损坏”需按此澄清（L4） |

## 4. 替代建议（不改已确认范围）

1. **M1**：不改组件，只补一条可收缩规则（见 §1 最小修正）；G0-15 用 `scrollWidth<=clientWidth` + 末段可见性双断言，截图只作辅证。
2. **消漂移**：`v26:137` 已是一段“全部规则”的长句，建议把 390/CSS/toast/兜底拆成短条目；`COPY` 不再抄写行为条件，只写“条件见设计 §X”，避免再次出现 `COPY:112` 那样汇总表与正文漂移。
3. **主路径 curator**：若不想把子节说明变长，只改 `当前效果` 与 `reviewEnabled` hint 两处（各加半句），子节说明保持短；`reviewEnabled` 的“自动整理另由整理设置控制”必须加，否则关掉自动复核的用户不知道 curator 还在按另一套设置挑选/改写。
4. **skipped 兜底**：`localizeCuratorSkip(t,llm)` 统一给 Curator/`plainCuratorSummary`/CLI 使用；缺 `op/reason` 返回本地化通用句，永不返回 `llm.message`。
5. **G0-11**：自动 tick 用 seed/注入时钟；把 `first-run-deferred` 列为“非 gate 证据”；`reportDegraded` 两例之外补“合法 JSON 缺 llm 不降级”。

## 5. 仍成立（本轮独立核过）

- **两稿哈希/基线**：`v26` sha256 与任务一致；`COPY` sha256 与任务一致；仓库 HEAD `7befffaa3`；rc5 源 HEAD `42235f12`。
- **10 条 op×reason 与 `更多说明` 逐字一致**：脚本对比 `v26:119-127` 与 `COPY:187-196` → 10/10 相同；`read-error` 两句均不含“不在白名单/加入白名单”；`route-unreadable` 两句均写明“不在设置页”且不含“整理设置”；`更多说明`（465 字）`v26:186` 与 `COPY:20` 完全相同。
- **COPY 冻结条件**（上轮 L1）：`COPY:112` 已含 `refreshing`、`reviewModeDraft`、reset 仅 `busy/refreshing 或 selectionChanged` 禁、运行位置/折叠 `refreshing/busy 或 panelOpen dirty` 阻止；`COPY:54` reset 行已含 refreshing 冻结；`v26:142/149/151/160` 一致。
- **`COPY:144` 非 null**：已改为“lastRaw 非 null 且非有效 lastRun”；`[]`/`"x"`/空串/`{}`/坏 JSON/无效对象→`lastRunDegraded`；`上次复核` 仍 `—`；与 `domain/review/service.ts` 现有 `last` 读取模型不冲突（仍需实现+G0-12 验七例）。
- **`plainCuratorSummary`**：`v26:137`/`COPY:197/198` 已去掉“不显示裸 token”的矛盾表述；顺序 `first-run-deferred`→`countsOfSummary`→原串回退（未知串保留原文，不把 skip message 当计数）。与现实现 `client/models/curator.ts:78-86` 的 `^run:` 解析、`first-run-deferred` 特判方向一致；`countsOfSummary` 非 `run:` 串返回 null。
- **`reportDegraded` 设计**：仅 `base.reportRunId` 非空且 `report()` null/抛错；合法 JSON 缺 llm 不误报；`curator report` 无 reportRunId 保持正常空态；与 `service.ts:268-282`（report 返回 null 的条件）及 `run.ts:249-254`（非 dry-run 才写 state/reportRunId）一致。缺 `reportDegraded?: true` 加进 `shared/contract.ts` 的 `CuratorViewData` 字段清单（现 `contract.ts` 只有 `{status, suppressed}`；`v26:224` 只写 `CuratorViewData.llm`，建议同时写 `reportDegraded?: true`，否则 client 透传需 cast）——列 L 级实现提示。
- **`待批` 独立 key 方向**：现行 `pages.ts:4` 的 826 个 key 中 `过期/归档/合并/失败/待确认/已合并` 均存在，`待批` 不存在（只有 `" · 待批 "`/`合并待批`/`待批提案`）；ResultCard 现用 `过期/归档/待确认/已合并/失败`（`Curator.tsx:48-52`），旧摘要已用 `待批/合并`（`errors.ts:61`）；统一到 `过期/归档/待批/合并/失败` 与“合并待批/待我确认”术语可并存，方向成立。8 语待补与母语审校未做（L12）。
- **工作台与 CLI 分流**：`v26:137`/`COPY:197/198` 已明确 `llm.message` 仅 CLI/report/诊断 fallback；工作台按 `llm.op/reason/route` 10-key 本地化；`ResultCard` 仅 skipped 显本地化句；非 skip 不显 message；`curator run` 非 skip 走 `formatResult`（现 `commands.ts:142-153,306`：message 优先、无 message 回退 JSON），`curator report` 非 skip 走 JSON envelope（现 `commands.ts:310`）；`curator run` 当前 raw 结果已含 `message/report/llm`（`service.ts:415-428`），`curator report` 返回 `{runId,artifactId,resultRef,report}`（`service.ts:278`）。两条命令的 skip 两行需实现 `commands.ts` 分支并真 stdout 验（§6）。
- **源码实读的现状**：`Curator.tsx:45-53`（旧 `待确认/已合并`）、`:127-131`（`上次结果` 单值 wide/text StatRow）、`:139-142`（暂停仅 Curator 既有）；`client/models/curator.ts:70-86`（`plainCuratorSummary` 仅 `^run:` 特判）；`domain/curator/run.ts:139-141,198-252`（`summaryOf` 旧串、`lastSummary` 机器串、dry-run 不写 state）；`service.ts:365-430`（run 先 `#settings()`，确定性 pass 在 `#nominate` 之后仍执行，报告含 `llm`/`llmReviewEnabled`，`message` 现为固定计数句）；`routes.ts:377-393`（现 `curator.view` 仅 `{status,suppressed}`，`base=status()` 已有）；`service.ts:161-166`（status 含 state 的 reportRunId/reportArtifactId）。
- **发布/边界**：发布硬门（真实提供方强轮触发+弱轮跳过/写拒可判定断言；拿不到不发布除非用户明确豁免并记录；mock 不充当；三层证据分开）、同 tag host+tools+UI、新版本号/不混 0.78、registry 新装 fresh profile、G0-5/7/8/11 回写、桌面端不声称、外部边界（文件/shell/脚本/外部同步旁路、review 未激活随模块关闭、`--deep`/learn/job child 工具面、diagnostics 不持久、旧 aux 不半途终止、8 语/390/暗色/读屏未验）均仍明确、未夸大。G0-11 默认治理路由 fresh 目录不可见→停下升版的口径保留。
- **开关/恢复默认主流程**：`modeOn true` 直接关（仅 busy/refreshing 阻止，dirty 可关，不动名单/草稿/运行位置）；`false` 走 enable（read-error/invalid/empty/inject 各自 alert，不自动改运行位置）；`null` 隐藏开关/字段、仅“打开选择模型”“恢复默认”修复、保存名单后提示仍异常、只有恢复默认写 `false`；空名单恢复（true/null 仅关模式；false 禁用+没有可清空的模型）与空草稿保存拦截（modeOn true 拦截、false 可存空、null 走仅关模式）在 `v26:142-152,160`、`COPY:54-61,101-111` 方向一致；除 L1 标题/`COPY:54` 术语外不矛盾。
- **非 completed × readError**：`v26:80/84/87/133`、矩阵 `v26:193,205`、COPY `:152` 均写清：非 completed（含非前台）走原 `turnEnd`、不读白名单/不记 read-error；未审计不 feed/不 claim/不 deliver；completed 非前台静默不调 turnEnd；completed 前台 readError→read-error skip 不读 settings/不调 turnEnd。与“只在前台会话里触发自动复核”仍准确（前台是触发自动复核的必要条件，不是唯一条件；readError 只对 completed 前台产生 skip/诊断）。
- **`curator.view` 一次 `base=status()`**：`reportRunId` 与 `suppressed`/`scan` 同源；`report` 四态判定用同一 `base.reportRunId`，避免 status 二次读取漂移；`viewPayload()` 归 domain、routes 不 import domain 类型的方向成立（`v26:110,224`）。
- **操作员可见的“不夸大”**：工具拒绝文案 `do not retry`、`model=unknown`、用户侧不保证模型转述、复核页不展示当前会话模型/最近拒绝；`COPY:8` 只写“尝试通过插件工具改技能或记忆会被拒绝”；更多说明点明 shell/文件/run_code/外部同步旁路；这些仍成立。

## 6. 未验证 / 需验证

- **本报告为只读设计评审**：未实现、未跑单测/G0、未起宿主/浏览器/安装、未截图；390/800 真机 DOM、8 语渲染、暗色、读屏均未验。
- **390**：M1 需真机（或 headless DOM）确认 `scrollWidth<=clientWidth`、末段可见、de/ru 长词；建议在 `extra.css.ts` 改后先用最小 DOM fixture 验证，再上 rc5。
- **工作台 skipped 全链路**：`curatorRunDef.outcome` toast（L10）、`normalizeCuratorRun`/`normalizeCurator` 保留 `llm`/`report`/`reportDegraded`、ResultCard 本地化 10 key、`上次结果` 单行、`reportDegraded` 失败句、`llm` 缺字段兜底（L6）需 G0-11 DOM 断言；8 语不得含中文、不得 `[object Object]`。
- **CLI**：`curator run`/`curator report` skip 两行真实 stdout；非 skip `curator run` 仍 message、`curator report` 仍 JSON；老值/`first-run-deferred`/未知串；`curator report <runId>` 旧 skipped 报告；`--dry-run` skip 输出（`v26:231` 已提 condense dry-run，需实跑）。
- **report 四态**：无 reportRunId 正常、有且 null/抛错降级、合法 JSON 缺 `llm` 不降级、`llm` 形状坏不降级；`viewPayload()` 的 `scan()` 抛错归哪层（设计未写；现 `routes.ts:380` 同样会让 curator.view 整体失败，属既有行为，建议 G0-12 明确断言，不要误当 reportDegraded）。
- **8 语**：`待批`/`合并`/`过期`/`归档`/`失败` 五组新 key、10 条 skip 句、`curatorSummaryText`、toast 8 语（若采纳 L10）逐条母语审校/非 zh-ja 不含中文/占位符一致；当前 v26 只有中文定稿，没有 8 语成品。
- **真实模型/发布**：真实提供方强轮触发+弱轮跳过/写拒、rc5 真机全矩阵、registry 新装 fresh profile、同 tag 内容断言、桌面端、G0-5/7/8/11 回写均未执行，本报告不背书；真实模型硬门/豁免记录仍按 `v26:234`、COPY §8。
- **G0-11 自动 tick**：`first-run-deferred` 基线需 seed/注入时钟（L9）；默认治理路由 `curatorProvider/curatorModel` 在 fresh 目录的可见性/ profile 路径需实跑（`v26:231`、COPY:217）。

## 7. 必须修清单

- **必须修（中阻塞，唯一）**：
  - **M1**：在 `v26:224`/`COPY:198` 把 390 规则写对——覆盖 `extra.css.ts:122` 的 `flex: 0 0 auto`（改为 `flex: 0 1 auto` 或新增 `.evo-stat .evo-v.evo-text { flex: 1 1 auto; min-width:0; overflow-wrap:anywhere }`），并给 G0-11/G0-15 补 `scrollWidth<=clientWidth` + 末段可见断言（de/ru 长词）。
- **建议同批清（低，不单独阻塞；v26 不可称“低项已清”）**：L1（`空保存` 改名）→ L2（主路径 curator 半句 + `reviewEnabled` hint“自动整理另由整理设置控制”）→ L3（更多说明范围限定）→ L4（`COPY:142` “损坏”口径）→ L5（empty-list 模板 `<model or unknown>`）→ L6（skipped 缺 op/reason/route 兜底）→ L7（findings=0 替换范围）→ L8（Section off key）→ L9（G0-11 first-run/缺 llm 断言）→ L10（立即整理 toast）→ L11（文档卫生）→ L12（`待批` 8 语/`合并` 语义，实现前确认）。

## 8. 结论

v26 在语义骨架、边界诚实度、工作台/CLI 分流、空名单/恢复默认/冻结条件、`reportDegraded` 口径、发布硬门上已明显收敛，未发现新的高/中语义矛盾；两个上轮中项（工作台本地化反向、汇总表冻结条件）在本轮两稿中已同向。但 **390 主路径“上次结果”的换行补丁按现稿 CSS 不会生效（M1）**，按规则必须回改设计再进入实现；同时 v26 仍带一批上轮点名未清的低项（`空保存` 标题、主路径 curator/hint、更多说明范围、`COPY:142`、空态范围、G0-11 first-run、文档版号等），不能宣称“低项已清”。**裁决：`changes-required`（高 0；中 1；低 12）。**
