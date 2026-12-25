# R57 · 产品 / 语义 / 发布 / UX 独立评审（v20 冻结稿）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v20.md`（259 行），sha256 `79cf1e089742ef22169e1a27a5b8a8b22e6baff32fa00bd95c13b78b86a48e3a`；`audits/model-whitelist/COPY-DECK.md`（214 行），sha256 `0bef6503d5dbb4c66524766bc4ede56610042c4537ded7ddd2cce66f2f7108c6`。本轮实算两哈希与派发值一致；两文件全文读完。
- 对照：`git diff --no-index v19→v20`（19 行变更）已逐行读过；另核了现行源码中与产品/语义判定相关的落点：`packages/evolution/src/rows/review.ts:70-234`、`rows/curator.ts:36-76`、`rows/memory.ts:192-229`、`rows/skill-authoring.ts`（`skill_manage` 注册）、`platform/commands.ts:138-158,236-258,296-322,372-431`、`platform/curator-model.ts:1-53`、`platform/merge-aux.ts:1-51`、`jobs/specs.ts:84-108`、`domain/curator/service.ts:158-192,258-332,360-430`、`client/workbench/pages/Curator.tsx:35-134`、`client/workbench/pages/Review.tsx:1-112`、`client/workbench/settings/SettingsField.tsx:38-79`、`settings-ops.ts:1-39`、`client/models/commands.ts:31-46`、`client/i18n/param-copy.ts`（reviewEnabled/reviewMode/reviewNotice）；rc5 `packages/client/ui-settings/src/client/config-form.ts:118-162`。另用脚本核过“更多说明”465 字逐字一致、10 条 curator skip 句逐字一致。
- 透镜：产品 / 语义 / 发布 / UX。只读审查，只写本文件；未实现、未跑宿主/浏览器/安装/真实模型/截图；不把未跑项当通过。未重算架构/协议/预算总账（只记与发布门禁直接相关的一处数字冲突，见 L17）。
- **Verdict：`pass-with-nits`（0 高 / 0 中 / 18 低）**

一句话：v20 的 reset 修复真的补上了空洞：`panelOpen` 守卫使**面板关闭时**的正常非空、坏名单、`modeOn===null` 三种 reset 都可用；面板打开且仅坏条目（`draft===savedValid`）的修复态可用；只有 `busy` 或面板打开且改了勾选（`selectionChanged`）才禁；`dirty` 在面板关闭时恒为 false，仅作用于保存/折叠/off→on/运行位置/取消确认。主修复路径不再有“必须先打开面板才解禁”的死按钮。前台/未审计/非 completed、readError 只对 completed 前台 skip、curator skip 的原因与下一步、发布硬门总体仍成立。**未发现高/中产品阻塞**；剩余是规范笔误、边界未写死、文案/可访问/长列表、G0 清单与一处预算门禁数字不一致。无必须修项；L1–L4、L16 建议进入实现前顺手改文（分钟级成本）。

---

## 一、高/中阻塞（必须改）

**无。** 本轮没有发现高或中阻塞。

特别复核上一轮中项（reset 主入口）后判定关闭的理由（不是默认已修）：

1. **面板关闭的正常/坏名单/`modeOn===null` reset 可用**：`panelOpen=false ⇒ selectionChanged=false`（v20:149）；`busy` 仅在保存中为真；`dirty=panelOpen && (...)`（v20:159）关闭时为 false。因此面板关闭时 reset 不被 dirty/selectionChanged 禁。状态逐项见 §2 表 A。
2. **修复态**：v20:149 写死“面板打开且 `invalidCount>0`、`draft===savedValid`（修复态）允许 reset”；打开面板 `draft=whitelistView.models`（v20:159），坏条目不改变 `draft` 的初始值，故未改勾选时 `selectionChanged=false`，reset 可用；`dirty=true` 只触发保存可用/折叠/切换/运行位置的守卫，不参与 reset 禁用（v20:159、COPY:112）。
3. **用户改勾选**：`selectionChanged=true` 才禁用并给 `先保存或取消模型选择，再恢复默认。`（v20:149、COPY:54）；取消/放弃后回到修复态或正常态，reset 重新可用。
4. **`dirty` 的副作用范围**：off→on 在面板关闭遇坏名单时先走 `enable.reason==='invalid'` 告警并展开（v20:142、146；COPY:106），不被 dirty 抢跑；面板打开修复态才是 dirty 阻止切换，提示保存或取消，路径自洽；“on→off 仅 busy 阻止、dirty 可关”（v20:142、COPY:101/112）保留了随时退出的出口，不再出现“坏名单开着却关不掉”的局面。
5. **非 dead button 检查**：readError/degraded/loading/error 时 Section 隐藏 reset、只留重试（v20:143；COPY:44-49），不是“显示但禁用”；inactive 不渲染 Section、不禁用 8 字段、不弹假 alert（v20:74、163；COPY:137）；`modeOn===null` 空名单 reset 走仅关模式且不 unset（v20:152、COPY:58）。未发现“按钮在、点了没反应/给错提示”的主路径状态。

low 项中 L1/L2 是这条修复的**文字收尾**（`savedValid` 未定义、空名单+面板打开未单列），不推翻主路径；见下。

---

## 二、低严重度清单（不阻塞）

| # | 位置 | 问题（本轮实锤） | 最小修正 |
|---|---|---|---|
| **L1** | v20:149,159；COPY:54,112 | **`savedValid` 全文未定义。** 两文件只有 3 处使用（v20 两处、COPY 一处），没有一句写它等于什么。按语义应为“打开面板时的 `whitelistView.models`（合法子集）”，否则“`invalidCount>0` 且 `draft===savedValid` 修复态允许 reset”无法成立；另外 `draft !== savedValid` 对数组是引用比较还是集合比较未写，用户改后改回原选择会被判 dirty/禁 reset（若按引用）。 | 在 v20:149 前加一句：`savedValid = whitelistView.models`（打开面板时的合法模型集合，按集合/规范化顺序比较）；或直接改写为 `selectionChanged = panelOpen && draft ≠ openSnapshot`。G0-7 加“打开→取消一项→再勾回→reset 可用”断言（若采用按值比较）。 |
| **L2** | v20:149,152,159；COPY:57,59 | **空名单 + 面板打开且未改勾选**的 reset 路径未单列：v20:149 把“无草稿”等同于面板关闭，v20:152 只写“空+无草稿+modeOn true/off”，此时 `draft=[]` 存在但无改动；应由 `关闭白名单模式？`（on）还是 `没有可清空的模型。`（off）处理未写死。另 v20:149“面板关闭时 reset 始终可用（正常非空/坏名单/modeOn null）”与 v20:152“off+空禁用”字面有张力（靠末句“按名单/模式判定”化解）；v20:143“refreshing 中禁全部控件”也不是 149 列的 reset 禁用条件。 | 增加三行：`on-empty + panelOpen + 未改` → reset 可用、走仅关模式；`off-empty + panelOpen + 未改` → 禁用+`没有可清空的模型。`；`refreshing=true` → 全冻结（reset 含在内）。v20:149 改“面板关闭时 reset 可用；off 且名单为空除外，按 §3.5 判”。 |
| **L3** | COPY:137 与 v20:74 | **inactive 旧缓存句自相矛盾**：COPY:137 写“**不忽略**旧缓存里的 0/0b（**不渲染**白名单状态）”。前者说不要忽略、后者说不要渲染，同句相反；v20:74 只说“不新增白名单错误句”，未写死旧白名单 0/0b 是否出现。若按字面实现“不忽略”，inactive 的 ReviewPage 可能从旧缓存渲染已失效的 readError/degraded 句，与“不显示错误句/ReviewPage 保持既有不可用态”相抵。 | COPY:137 改为“**忽略**旧缓存里的 0/0b（不渲染白名单状态）”，并在 v20:74 补同句；G0-7 三对照（inactive × 旧缓存 `{ok,readError,degraded}`）断言 DOM 无白名单 0/0b、无 Section。 |
| **L4** | v20:217 vs v20:26,78,81；`rows/review.ts:171-176` | **矩阵未审计行是旧稿残留**：v20:217 写“routeTracker 已 observe，turn-end 后 discard 清累加器/路由”；正文 v20:26/78/81 写“未审计不 claim/不 observe”“第一行 audited 否则 discard”，且现网 `rows/review.ts:175` 在 `sessionAudited` 为假时直接 return，不 observe、不 claim、不映射。现行源码无 `routeTracker` 标识（grep 仅设计稿自身出现）。 | v20:217 改为“未审计：不 claim/不 observe/不映射/不交付；静默无 turnEnd；写门/curator 门按自身模型/快照（独立）”。行为层无用户可见差异，属规范一致性。 |
| **L5** | v20:131,161；COPY:88,91,92,162 | **`{m}` 口径已修（设计侧），坏名单计数在冲突/回读不一致行仍缺括号注记**：v20:131 已改`合法模型数−3`；但 COPY:91（冲突）、COPY:92（回读不一致）的计数行只写 `已保存 {savedCount} 个 · 已选 {n} 个`，未带“含 invalidCount 个无效配置”的括号；同一块前一行用“另有 {invalidCount} 个无效配置”单列。面板常态（COPY:88）/ v20:161 面板摘要则写 `已保存 N 个（含 m 个无效配置）· 已选 n 个`。同一面板两种计数版式，3 合法+2 无效时出现“已保存 5 个 · 已选 3 个”与“另有 2 个无效配置”跨行对账。 | 冲突/回读不一致的计数行也改为 `已保存 {savedCount} 个（含 {invalidCount} 个无效配置；invalidCount=0 省略）· 已选 {n} 个`；或在 COPY:162 统一声明“凡 savedCount 均带括号，另有句仅用于最新已保存只读块”。G0-15 加“3 合法+2 无效 × 冲突态”快照。 |
| **L6** | v20:131,161；COPY:162,91,64 | **重名消歧仍只覆盖 `{savedNamesFull}`**；chips、`最新已保存：{savedNames}`、`{draftOnly}`/`{savedOnly}`、差异行、“采用最新值”提示仍按“显示名或 id”。跨提供方同名（如两家的 `deepseek-v4-pro`）时，用户看不到“哪一个”。 | 把“同名显示名以 `provider/model` 消歧”提升为 chips/只读块/差异/全部动作句共用规则（`savedNamesFull` 只是其中不截断的一处）；G0-15 加跨 provider 重名快照。 |
| **L7** | COPY:44,45,128,129,175-177；v20:168-169 | **readError 下一步仍只有“重试/检查配置”**：Section 仅 `重试`，未告诉 C 端“仍失败可重启 DSH/查看启动日志或诊断页”；英文模板 `... after checking the configuration; do not retry.` 与中文“请检查配置后重试/请重试或检查配置”语用相抵（检查后到底要不要重试）。 | 中文补“请重试；仍失败请重启 DSH 或查看启动日志/诊断页。”；英文改“Check the configuration, then retry once. If it still fails, restart DSH and check the startup log; do not keep retrying.”；8 语同步；curator 两句 read-error 同步。 |
| **L8** | COPY:40,50,130,203；v20:170,176 | **非布尔 mode 的“配置异常”vs“配置无效”未统一**：Section（COPY:50）用 `模型白名单模式配置异常`；ReviewPage 优先级 1（COPY:130）与 v20:170 用 `模型白名单配置无效`；COPY:203 仍要求“统一「配置无效」”。坏名单与非布尔 mode 在 ReviewPage 都落“配置无效”，Section 分两词。 | 二选一：① Section 也统一为“配置无效（模式值不是布尔值，已按无效处理）”；或 ② 保留 Section“模式配置异常”，把 COPY:203 改为“名单坏统一配置无效；模式值非布尔在 Section 用模式配置异常，ReviewPage 按配置无效汇总”。 |
| **L9** | COPY:18,32,38；v20:186 | **主路径仍未提 curator/condense 的模型步骤会跳过**：子节说明、`当前效果` 只说自动复核+插件工具写入；用户要展开折叠“更多说明”或等到看见 skip 句才知道“自动整理/手动压缩也会跳过模型步骤”。另 `reviewEnabled` hint“关闭后不会自动总结技能或保存记忆”只对自动复核成立，`自动整理`/`condense` 仍可在关闭 `启用自动复核` 时写技能；“自动总结”也与全篇统一词“自动复核”不一。 | 子节说明或 `当前效果` 补半句：“自动整理和手动压缩技能（/evolution condense）里用模型挑选或改写的步骤，也只用名单内模型。”；`reviewEnabled` hint 末尾加“（自动整理另由整理设置控制）”；“自动总结技能”改“自动复核”。8 语同步。 |
| **L10** | v20:147；COPY:50,58 | **`modeOn===null` 的“先核对/保存再恢复默认”仍是无效劳动**：警告说“也可以先打开选择模型核对名单”，但保存后仍异常并提示“请使用恢复默认后重新配置”；名单非空时恢复默认会**清空刚保存的名单**（确认句虽写明“并清空”）。用户照做得到“核对→保存→清空→重选”。 | 警告改为“请先恢复默认（关闭白名单模式；名单非空会一并清空），再重新选择模型；也可先打开选择模型仅查看、不要保存。”或允许“合法非空名单时恢复默认只关模式、保留名单”（需改确认/失败/成功句与 G0-7）。 |
| **L11** | COPY:35,74,91,92,162；v20:131,161 | **390/长名单只给 chips 写了 `overflow-wrap:anywhere`**；`{savedNamesFull}` 不截断，动作确认句、最新已保存只读块、差异行、`另有`/括号注记均未规定断行容器；`{draftOnly}`/`{savedOnly}` 全量拼接在几十个模型时动作句可能很长（长名/长 id 在 de/ru 下更甚）。 | 保留完整覆盖对象（不截断），给只读块/差异/动作确认句/计数行容器统一 `min-width:0;overflow-wrap:anywhere`（或最大高度内滚）；G0-15 加 390 de/ru 长名单实测。 |
| **L12** | v20:231（G0-12）；`Review.tsx:56-57`；`domain/review/safe-review-view` 计划 | **坏 `review.last` JSON 仍走“无记录”假空态**：`parseJsonObject` 自捕获→`lastRun:null`、不降级；G0-12 明写“不注入抛错”，但产品口径没定，页面仍显示“还没有复核记录。”；§1.4/§6/COPY §8 未把它列为边界。 | 二选一并落文档：① 区分“键缺失”与“存在但 JSON 坏”，后者页面显示中性“上次复核记录不可读。”；或 ② 明确接受为边界，写入 §1.4/§6/COPY §8（“仅配置/状态读失败有降级；历史记录损坏按无记录显示”），并从“所有读取失败都有降级”的隐含口径中排除。 |
| **L13** | COPY:17,21,54；`SettingsField.tsx:54,64,71`；`settings-ops.ts:27-38` | **子节 reset 与字段级 reset 同名“恢复默认”**：同一张会话回顾卡里，新子节按钮与既有每字段 reset 同名，读屏/视觉相邻按钮无区分；confirm 文案不同（“关闭并清空”vs unset），但触发按钮同名。v20 只在 `role=group/aria-labelledby` 层面加了分组，按钮本身未加可访问名。 | 子节按钮加 `aria-label`（如“恢复白名单模式默认设置（关闭并清空模型白名单）”）或 `aria-describedby` 指向当前确认语义；字段级不动；G0-15 读屏项记录。 |
| **L14** | v20:231（G0-7/11/15）；COPY:214；v20:117 | **G0 清单仍不可直接执行/追溯不全**：G0-11 仍无 profile 文件绝对路径、`curator.curatorProvider`/`curator.curatorModel` 两键完整路径、first-run 旁路条件、真实 timer 短间隔/可注入时钟方法；G0-7 六条 reset 断言只写在 §3.6/§3.5 正文，§5 G0-7 条目未列（G0-11 的 10 组、G0-12 的新注入已列，G0-15 未列）；G0-15 未列跨 provider 重名、3 合法+2 无效、empty-list×unknown、390 长名单、坏名单修复态 reset；condense 命令 `skipped → ok(message)`（尤其 `--dry-run` 被跳过时不得输出内容）的落点只在 COPY:197 结果句，未写进 commands 薄壳/G0-11。 | 把上述写进 §5 G0-7/G0-11/G0-15 与 §3.4 commands 薄壳；G0-11 补 profile 绝对路径、两键、first-run/timer 方法、condense skip×dry-run 断言；G0-7 引用六条；G0-15 列快照清单。 |
| **L15** | COPY:162,169-171；v20:101 | **empty-list×unknown 仍不如其他模板直白**：模板写 `model=<provider>/<model>`，备注说“model 未知时写 `unknown`”“model 可填实际或 unknown”；config-invalid/read-error 则直接写 `<provider>/<model or unknown>`。虽然可推出整值写 `unknown`，但容易被实现成 `model=unknown/unknown` 或 `model=/unknown`。 | empty-list 两模板统一写 `model=<provider>/<model or unknown>`，并加一行“模型未知时整值写 `unknown`，不写 `unknown/unknown`”；G0-11 加 snapshot。 |
| **L16** | v20:137；COPY:194-197；`commands.ts:142-148,306,310`；`Curator.tsx:45-71,127-132` | **curator skip 的“原因/下一步”可见，但确定性结果在 CLI/紧凑视图可能只剩一句 skip**：`run().message` 被 skip 句整句覆盖（原 `完成：stale/归档/待批/合并/失败` 计数丢失）；`/evolution curator run` 经 `formatResult→message` 只输出 skip 句；`/evolution curator report` 在 skip 时“不输出整段 JSON envelope”，未定义是否还给确定性结果；自动 tick 后工作台“上次结果”优先 `llm.message`，也不再显示 `lastSummary` 计数；ResultCard 仍渲染五组（stale/归档/待确认/已合并/失败），所以**手动工作台**不受影响，但 CLI 与自动 tick 的“上次结果”看不到“不靠模型的规则做了什么”。另“`formatResult` 仅非 skip”与 `curator run` 仍走 `curatorResult→formatResult` 的字面不完全一致。 | 二选一写死：① `curator run`/`curator report`/“上次结果”的 skip 输出 = skip 句 + 确定性计数摘要（如“不靠模型的规则照常运行：stale x，归档 y，待批 z，失败 w”）；`curator report` 可在 skip 句后保留报告 JSON/摘要；或 ② 明确接受“skip 时只显示 skip 句”，在 COPY/§1.4/G0-11 写清“确定性结果看 ResultCard/待批/技能列表”，并修 `formatResult` 措辞。不阻塞（原因/下一步明确、无数据丢失、无静默写入）。 |
| **L17** | v20:225 vs v20:231（G0-10） | **rows 门禁数字冲突（跨透镜，供架构复核）**：v20:225 预算“目标 **≤1490**：>1490 把 gate 构造移入 domain gate helper 省 10–15，或停下 DCR；硬 1500；G0-10 rows≤1490/硬1500”；§5 G0-10 仍写 `rows≤1470（硬 1500）`。实现到 1485 时一条过、一条不过。 | 统一为 1490 或 1470（并同步 §3.2/§3.6/§5 G0-10/§6）；若留 1470，则预算目标与触发条件改回 1470。 |
| **L18** | COPY:20；v20:186；v20:87,178 | **“更多说明”的“当前设置下本来就会自动复核的会话”略抽象**，且“不符合这个范围的会话不会触发，也不会记白名单跳过诊断”可能被读成“白名单不会给本来不触发的轮次记诊断”：实际上 on 模式下，一个前台 audited completed 弱轮即使按 cadence/最少工具调用本来不会触发，也会先被白名单判定并记 `not-allowed` skip 诊断（仅未审计/非前台/自动复核停用等不记）。不是错误承诺（“会话”可读为范围），但可更准确。 | 可选改“白名单不扩大也不缩小现有自动复核的触发条件；未审计会话、非前台会话以及自动复核停用的轮次不会记白名单跳过诊断。”；G0-14 加“弱轮但 cadence 未到 → 仍记 not-allowed”的明确断言/文档。 |

说明：上表均为低（不阻塞）；其中 L1–L4 是**规范文字/边界**，L16 是**信息呈现取舍**，建议进实现前清；其余可随文案/Slice 2 清。未发现上一轮中项之外的新高/中产品问题。

---

## 三、逐项核对（按派发清单；实锤 / 需验证分开）

### 3.1 reset 谓词与死按钮（实锤：文档；运行时需真机）

**应然状态表（按 v20 文本推导；★=v20 未完全写死，见 L1/L2）**

| 状态 | panelOpen | selectionChanged | dirty | `恢复默认` | 确认/结果 |
|---|---|---|---|---|---|
| 正常 on 非空 | 关 | false | false | **可用** | `关闭白名单模式并清空模型白名单？` → 先 set mode=false，后 unset list；成功 `已关闭白名单模式并清空模型白名单。` |
| 正常 off 非空 | 关 | false | false | **可用** | `清空模型白名单？` → 仅 unset；成功 `已清空模型白名单。` |
| on-invalid、modeOn=true（坏名单，面板关） | 关 | false | false | **可用** | `关闭白名单模式并清空模型白名单？`；先关后清 |
| on-invalid、modeOn=false（坏名单，面板关） | 关 | false | false | **可用** | `清空模型白名单？`；仅 unset；点开关 on→`enable invalid` alert+展开（先于 dirty） |
| modeOn=null 非空/坏 | 关 | false | false | **可用** | 关闭并清空（先写 false 后 unset） |
| modeOn=null 且空 | 关 | false | false | **可用** | `恢复默认（关闭白名单模式）？` → 仅 set mode=false，不 unset；成功 `已关闭白名单模式。` |
| on 空、无草稿 | 关 | false | false | **可用** | `关闭白名单模式？` → 仅关模式，不清空；成功 `已关闭白名单模式。` |
| off 空、无草稿 | 关 | false | false | **禁用** | `没有可清空的模型。` |
| on/off 空、面板开且未改 | 开 | false | false | ★未单列（L2） | 语义应同“无草稿”：on 仅关模式 / off 禁用；v20:152 只写“空+无草稿” |
| 面板开、坏名单、未改勾选（修复态） | 开 | false | true | **可用** | 按名单/模式判定；`dirty` 只阻止折叠/切换/off→on/运行位置，不阻止 reset |
| 面板开、正常非空、未改勾选 | 开 | false | false | **可用** | 按名单/模式判定 |
| 面板开、改任一勾选（含坏名单中改勾选） | 开 | true | true | **禁用** | `先保存或取消模型选择，再恢复默认。` |
| 保存中 busy | 开/关 | — | — | **禁用** | `正在保存，请稍候。`；全控件冻结 |
| refreshing=true（重试中） | 开 | 任意 | 任意 | ★v20:143“禁全部控件”，但 149 未列（L2） | 应冻结；不得用旧值判定 ready |

**结论**：主修复/清空入口均可用；修复态 reset 不被 dirty 误禁；改勾选才提示；无死按钮。`savedValid` 未定义（L1）与空+面板开（L2）是实现前应收口的文字，不影响已锁定的 G0-7 六条主断言（v20:159 有六条，§5 清单未列，见 L14）。

### 3.2 更多说明 / 前台 / 审计 / 非 completed（实锤：文档+源码；运行时需真机）

- **465 字逐字一致**：本轮脚本比对 v20:186 与 COPY:20 的“更多说明”正文 `ceq=True`（各 465 字符）；10 条 curator skip 句 design 119-127 与 COPY 184-193 全部逐字相等（10/10）。
- **“只在前台会话里触发自动复核”仍准确**：`turnEnd` 只在 `settings.reviewEnabled` 为真且 `reasonKind='completed'` 时规划（`domain/review/service.ts:334-409`；disabled 在 `:339-340` 直接 plan null）；非 completed 不产 plan、不注入/不入队。v20 I2：audited 且非 completed→`review.turnEnd`（不看前台/不读白名单）；audited completed 非前台→静默；未审计→顶部静默；foreground completed 才进 readWhitelist/settings/evaluate。用户可见层“只在前台触发自动复核”成立。
- **非 completed 分前台/后台均不记白名单诊断**：v20:26 b、v20:82、v20:205；v20:87 也写“not-foreground 不写诊断”（虽 deliver 不会到 not-foreground，纯函数有该分支）。readError 只在 **completed 前台** 走 read-error skip（v20:80 步骤 3 先于 4；v20:84-85；G0-14 明确“readError×disabled/inject=read-error skip”）；非 completed 即使 readError 也先原 `turnEnd`、不读白名单/不记诊断；非前台 completed 即使 readError 也静默、不记诊断。**与“不在范围不记诊断”的承诺一致。**
- **README 文案与实现口径**：matrix 193 行“全键 config 读错…前台 read-error skip…非前台静默”未写“completed”限定，与 matrix 205 行（非 completed 含前台原 turnEnd）组合阅读才完整；作为总表建议在 193 行加“completed”限定（并入 L4 文字清理即可）。
- **未审计矩阵行矛盾**：v20:217 残留“routeTracker 已 observe”；现网 `rows/review.ts:175` `if (!sessionAudited(sessionId)) return` 在 normalize/observe/notice claim 之前，等同于 v20:26/78/81“不 observe/不 claim”；无 `routeTracker` 标识。**L4**。
- **`off-by-switch`**：v20:86 写独立分支走既有 `review.turnEnd`，无白名单诊断；`turnEnd` disabled 返回 plan null，与“无 plan”相符。前台 disabled 走原 turnEnd；非前台 completed 静默（不读 settings、不调 turnEnd）也适用于 disabled；COPY:20 的“不符合范围不会触发/不记诊断”涵盖。
- **未审计×off**：evaluateDelivery 步骤 1 为 skip `not-audited`（非 legacy）；deliver 第一行 `!audited→discard`；与现行 `rows/review.ts:175` 行为一致（现行本就不交付）。矩阵 217 的“routeTracker 已 observe”需删（L4）。
- 需验证：G0-13（notice/pending debt/aborted/重启/无态 turn-end/TOCTOU）、G0-14（真实 timer/projection/前台判定）全部未跑；本报告不把文档推导当运行结果。

### 3.3 curator skip 全链路（实锤：源码落点；显示需实现+真机）

- **数据流与源码对得上**：`service.ts:268-282` 的 `report(runId?)` 已支持显式 `runId`；`status()`（`:161-166`）展开 state 含 `reportRunId`；`run.ts:252` 写 `reportRunId`；`run.ts:244` 把 `llm` 写入 report；`service.ts:414` 是固定计数句，`:427` 返回；`#nominate`（`:286-322`）目前在 try 内直接 `model.complete`，改为 gate/skip 三态可行；`run()` 在 `:379-390` 组装 `llm`，skip 时再加 `message` 并覆盖 `run().message` 是明确落点。`commands.ts:306` `curator run` → `curatorResult` → `formatResult`；`:310` `curator report` → `formatResult`；`formatResult`（`:142-148`）优先返回对象顶层 `message`，否则 JSON。`Curator.tsx:45-71` 现 ResultCard **不渲染 `result.message`**，`:127-132` 的“上次结果”现用 `plainCuratorSummary(lastSummary)`；v20 已把 ResultCard 显示 `result.message`/`llm.message`、上次结果优先 `llm.message`、reportDegraded 句、`curator report` skip 白话 明文列为改动/G0-11。`normalizeCuratorRun` 保留 message（R54 已核，本轮未重读该函数；属需验证实现落点）。
- **自动 tick**：`readCuratorSettings` 现在 `rows/curator.ts:66-71` 在 `try/catch` 外，v20:138 明确“必须修”把它与 `svc.run()` 同包进 try/catch（含同步抛），方向对；report 写入后 `curator.view` 用同一 `base.reportRunId` 读 report；reportRunId 空/无→正常空态不误报；有值且 `report()` null/抛→`reportDegraded:true`、不返回 llm、显示“上次整理结果读取失败，暂时无法显示。”；`status()` 不声称含 typed llm。三态成立。
- **原因/下一步**：10 条 op×reason 每句都给出“谁不在名单/空/坏/读不到/路由读不到 + 可加入白名单或关闭模式/修复会话回顾设置/检查配置（文件）后重试”；condense 四条都有“技能内容未改动，未写回”；read-error 不含“加入白名单”；route-unreadable 指“配置文件中整理使用的模型设置（不在设置页）”，不误报 read-error。**用户能看到原因与下一步**（前提是显示改动按 v20 落码；当前源码 ResultCard/report 还未实现，需真机/DOM 测）。
- **不足（low）**：L16（CLI/上次结果只显示 skip 句、确定性计数/报告被隐藏；`curator report` skip 分支形态未钉死；`formatResult` 措辞）；L14（condense command `skipped→ok(message)`/dry-run 映射未写进 commands/G0-11）。无 llm 先 `NEEDS_LIVE_SESSION`/`NOT_IMPLEMENTED`，condense 先 `SKILL_NOT_FOUND`，均在 gate 前（v20:117、132、196）；`curator nominate` job 是只读 prompt/job child 只读，不属写门/curator 治理步骤（边界 v20:30/38），与“合并命令/只读不受影响”一致，需 G0-8 真机确认工具面。

### 3.4 文案/状态/发布（实锤：文档+部分源码；其余需验）

- **字段级 `恢复默认` vs 运行位置 `恢复已保存值`**：`SettingsField.tsx:54,64,71` 字段 reset 确为 `恢复默认`，`settings-ops.ts:27-38` 执行 unset；COPY:21/37/119 与 v20:162 把 `恢复已保存值` 只用于 reviewMode 草稿丢弃；两文无混用。**实锤成立**；同名 a11y 见 L13。
- **`mutate` false 判定**：rc5 `config-form.ts:129-148` 对任何 `!response.ok` 先 `recover()`（重载 mirror）再 return false；throw 才是 reject/传输异常。v20:161 先刷新 snapshot+view，再以“最新 revision≠draftRevision 或已保存集合≠期望”分冲突 vs `保存失败，请重试。`；方向与源码一致。**成立**；false 后刷新自身失败/回读 degraded 的单一文案仍未单列（低残，并入 L14/G0-7 注入三路：真冲突/非冲突宿主拒绝/传输失败）。`reviewModeDraft`、空草稿拦截、冲突只读块/差异四态、采用最新值/保留我的选择提示、回读失败→刷新状态、选择前保存禁用均在 v20:160-162 / COPY:88-92 自洽；面板打开遇 readError/degraded/error 冻结、重试旁注、重试成功关面板并丢草稿在 COPY:46-47 明确。
- **reviewMode hint 含结果通知**：COPY:33“结果通知受「结果通知」设置控制”；现网 `param-copy.ts:37` `reviewNotice` 的中文 label 正是“结果通知”。**成立**。
- **`{m}`/坏名单计数/冲突行**：v20:131 已为 `合法模型数−3`（不含无效）；COPY:162 同；面板常态/冲突计数细节见 L5；`{savedNamesFull}` 重名消歧仅限该占位见 L6。
- **Section/Page 配置异常 vs 无效**：见 L8。
- **inactive 旧缓存**：v20:74 覆盖 SERVICE_UNAVAILABLE/transport unmounted/attach-failed、不冻结 8 字段、ReviewPage 旧内容+刷新失败、不新增白名单错句；COPY:137 一句“不忽略旧缓存里的 0/0b”自相矛盾见 L3；G0-7 三对照已列（v20:231）。方向成立，改词即可。
- **坏 `review.last` JSON**：`parseJsonObject` 自捕获→lastRun null、不降级；G0-12 明示不注入抛错；产品口径缺失见 L12；ReviewPage `:56-57` 现显示“还没有复核记录。”。
- **readError 下一步**：见 L7。
- **empty-list×unknown**：见 L15。
- **长名单 390**：见 L11。
- **modeOn null 流程**：v20:142/147/152、COPY:50/58/103 对“隐藏开关/字段、保留打开选择模型+恢复默认、空名单仅关模式、非空/坏关闭并清空、仅恢复默认能写 false、保存后仍异常提示”写死，主流程成立；顺序浪费见 L10。
- **aria-label**：Section `role=group aria-labelledby`、面板 `role=group aria-label=选择白名单模型`、已选 `aria-live=polite`、整行 checkbox 44px、aria-expanded/controls、保存中 aria-busy 均在 COPY:17/74；子节 reset 与字段 reset 同名未消歧见 L13。
- **8 语**：COPY:203-206 列新增约 110–140 key、每 key 8 语非空/非 zh-ja 不含中文/占位符一致/动态 key 静态清单（AREA_PLAIN、reason、toolText、10 条 skip、headline 状态等）；计数 46/7 卡/27 number/11 switch/7 select/1 modelList/4 non-live、PARAM_CARDS 8 C2+2 V1、/evolution params 101、config-schema 46 均列。**本轮未生成 key 清单、未验 catalog/母语/占位符**；“约 110–140、以实现前逐条清单为准”仍是未定数（低残，随 L14）。
- **发布硬门**：v20:234 与 COPY:208-214 逐项核过，**成立**：真实提供方硬门（名单内强轮触发 + 名单外弱轮跳过/写拒，可判定断言；拿不到不发布，除非用户明确豁免且发布记录写明豁免范围；mock 不能代替；三层证据分开）；同版本/同 tag 同时含 host+tools+UI（tag 内容断言）；registry 新装 fresh profile、新版本号、不与 0.78.0 混装、不移动 v0.78.0；rc5 fresh 设置页 baseline 先过；G0-5/7/8/11 结果回写；README/docs/errors/tools/security 更新；8 语母语/390/800/暗色/读屏“截图或明示未验”；桌面、真实模型、8 语、390/800 均列未验；G0-11 若默认治理路由 fresh 不可见→停下升版。**无“已验/已发布/桌面已支持”类夸大**（v20:6 状态“仅设计、无实现、未发布”；:239 未验清单）。G0-11 runbook 缺具体路径/键/时钟属 L14。
- **发布小疵**：v20:43 仍写“发布门槛 §1.4”（实际硬门在 §5/COPY §8）；v20:259 仍写“本文件 v17 = 第十五轮全部阻塞修复稿”；均低（文内交叉引用，建议顺手改）。

---

## 四、文字线框（本轮的应然；仅标出与 v20 一致处与 low 位）

```text
会话回顾卡（Tier 1：不改 8 字段；Section 在 8 字段之后、兼容脚注之前）
├─ 8 个既有字段：运行位置 / 启用自动复核（原“启用自动检查”）/ 检查间隔 / … / 结果通知
│    inactive（review 服务不可用/路由未注册/attach-failed）：可编辑；保存/字段 reset 不弹白名单假 alert
│    loading / error / readError / degraded：冻结保存+字段 reset；run position 另提示“无法读取复核状态，暂时不能修改运行位置。”
│    字段 reset = 恢复默认（unset）；运行位置草稿丢弃 = 恢复已保存值（仅草稿存在时）
├─ <section role=group aria-labelledby> 只允许指定模型自动复核（白名单模式）
│  ├─ 说明（默认关闭/只支持插件内辅助/名单外尝试写会拒绝） + 折叠「更多说明」（465 字与 COPY:20 一致）
│  ├─ 白名单模式 [已开启/已关闭] hint
│  │    modeOn=true  (state on/on-empty/on-invalid)：点击直接 set mode=false（仅 busy 阻止；dirty 可关）
│  │    modeOn=false：点击走 enable：read-error/invalid/empty/inject 各 alert；否则 set mode=true
│  │    modeOn=null（非布尔）：隐藏开关/字段；显示“模式配置异常”+[打开选择模型][恢复默认]
│  │    readError/degraded/loading/error：隐藏开关/字段；只显示对应文案+[重试]（readError/degraded 只重试）
│  ├─ 白名单模型 摘要/提示：
│  │    未选择模型 / 已选 N 个 + 前 3 chips + 还有 M 个（M=合法数−3，不含无效）
│  │    关+合法：“已选 N 个 · 白名单模式关闭，暂不生效”
│  │    开+合法+enabled+aux：“当前效果：仅这 N 个模型能自动复核；名单外模型尝试通过插件工具改技能/记忆会被拒绝。”
│  │       （建议补“自动整理/手动压缩里用模型挑选或改写的步骤也只用名单内模型”，L9）
│  │    开+enabled=false：自动复核已停用；名单外写仍拒（优先于 inject）
│  │    开+enabled+inject：仅支持插件内辅助警告 + [改为插件内辅助]（成功/失败内联）
│  │    开+空：空名单警告 + [打开选择模型]
│  │    开+坏：无效警告 + [打开选择模型][恢复默认]（开关显示开，可点关）
│  │    关+坏：中性“已关闭。配置无效，开启前请打开选择模型重新保存。”
│  │    null：模式配置异常警告 + [打开选择模型][恢复默认]；保存后提示仍异常、需恢复默认（顺序见 L10）
│  ├─ 面板（内联；非 modal）：三组已选 / 目录 loading·失败·无服务·provider failures·空 / 已保存 N（含 m 无效）· 已选 n
│  │    保存中全冻结；保存按钮/失败/回读未确认/刷新状态/冲突只读块+差异+采用最新值/保留我的选择
│  │    ★空名单+面板打开未改勾选的 reset 确认未单列（L2）
│  └─ 恢复默认（子节；★与字段 reset 同名，L13）
│       面板关（正常非空/坏名单/null）：可用
│       面板开+仅坏条目未改：可用（dirty=true 也不禁）
│       面板开+改勾选：禁用 + “先保存或取消模型选择，再恢复默认。”
│       busy：禁用 + “正在保存，请稍候。”
│       确认：关闭并清空 / 清空 / 关闭 / 恢复默认（仅 null+空）；默认焦点取消；Esc 回按钮
│       失败三句 + 部分失败后刷新；成功句见 COPY:60-67
└─ 兼容旧版脚注

复核页：0 readError > 0b degraded > 1 on-invalid > 2 on-empty > 3 enabled=false > 4 inject > 5 on > 6 off
  仅 fresh 成功载荷走 0/0b；error 固定“无法读取复核状态，请重试。”；loading 沿用既有 LoadingBlock；inactive 保持既有不可用态，不渲染旧白名单 0/0b
```

```text
curator skip 可见性（本轮核对）：
  auto tick -> run(): llm={status:'skipped', code:'MODEL_WHITELIST', message} + run().message=skip 句 + report 写入
            -> curator.view: base=status(); reportRunId 空? 无 llm : report(runId) -> null/抛 => reportDegraded
            -> “上次结果”优先 llm.message（skip 句）；ResultCard 五组保留
  手动 run -> run().message=skip 句 -> commands:306 curatorResult -> formatResult 返回 message -> 输出 skip 句（原计数句被覆盖）
  工作台立即整理 -> normalizeCuratorRun 保留 message -> ResultCard 新增 message 行 + 既有五组（stale/归档/待确认/已合并/失败）
  curator report -> 现 :310 formatResult(report)；report 顶层无 message 会落 JSON；v20 要求 skip 时输出白话 skip 句（不输出整段 JSON）
  condense -> CondenseService.condense({name,dryRun,signal})；deny 不调模型/不再读不写/不输出内容；跳句为 condense 专用
  ★ L16：除 ResultCard 外，上述 CLI/“上次结果”在 skip 时只剩 skip 句；确定性计数/报告是否保留需作者定
```

---

## 五、替代建议（可选，仅针对 low；不改变 verdict）

1. **reset 谓词（L1/L2）**：最小成本是把 `savedValid` 定义成 `whitelistView.models` 的打开快照，并按集合比较；同时把“空名单 + 面板开 + 未改”补进 G0-7 六条成八条。不要把 `dirty` 用于 reset 禁用（当前设计已对）。
2. **curator skip 信息（L16）**：若想兼顾“白话化”和“不丢确定性结果”，让 `run().message` 与 `curator report` 在 skip 时输出“skip 句 + 计数摘要”（如 `不靠模型的规则照常运行：stale 2，归档 1，待批 1，合并 0，失败 0。`），`curator report` 再附报告；`上次结果` 同理。若坚持“唯一显示载体=skip 句”，则在 COPY/§1.4/G0-11 明写“确定性结果在 ResultCard/待批/技能列表查看；上次结果只显示跳过原因”，避免读者以为整轮什么都没做。
3. **`modeOn=null`（L10）**：若不想改逻辑，至少把警告改成“请先恢复默认，再重新选择；也可打开选择模型仅查看”。若愿意改逻辑，可在 `count>0 && invalidCount===0` 时让“恢复默认”只 `set mode=false`、保留合法名单（需同步确认句/成功句/失败句与 G0-7、COPY:58）；但这会改变已确认的“关闭并清空”口径，属产品取舍，不作为本轮要求。
4. **长名单（L11）**：不截断覆盖对象，只给容器换行/内滚；不要为了 390 截断 `{savedNamesFull}` 或差异，否则用户无法知情覆盖。
5. **坏 review.last（L12）**：若不想新增“不可读”文案，至少写入边界（§1.4/§6/COPY §8）并让 G0-12 只断言“不降级、按无记录显示”，不要再暗示所有读取失败都有降级。

---

## 六、仍成立/已确认（不要求推翻）

- 范围与承诺口径：白名单=自动复核（completed 前台 audited）+ memory/skill_manage 写工具（弱/未知拒；只读/搜索放行且记 usage/read-evidence；feedback/pin/unpin 属写）+ curator/condense 的模型挑选/改写步骤；`merge` 命令不管；文件/shell/run_code/脚本/外部同步旁路（COPY:20、v20:30/36）；不夸大“模型完全不能改”。
- 默认关闭；空列表阻止开启；模式关可先配名单；不做搜索框/全选/清空全部/硬上限；白名单放会话回顾卡最下面独立子节，不新增第 8 卡/row/模块；review 行缺失随模块关闭（标准 all/host 恒含）。
- 运行位置“阻止+提示、不自动改写、关闭不自动回滚”；手工 inject+白名单显示实际值+警告+“改为插件内辅助”；关闭白名单不改运行位置；`reviewMode` hint 含结果通知。
- readError > degraded；0/0b 不合成停用/空态；feedbackDegraded/reportDegraded 局部降级不拖垮 Section/ReviewPage；inactive 不假错/不冻结（改 COPY:137 笔误后闭合）；`viewStatus` loading/error/ready 分流；readError+degraded 同真走 0；overview degraded→null。
- 坏名单三态、modeOn 三态、空草稿/坏名单保存、冲突/回读五路、选择前保存禁用、采用最新值/保留我的选择提示、恢复默认安全顺序与失败句；I7 配置不丢；字段级“恢复默认”vs“恢复已保存值”；`reviewEnabled` 新 label/hint；`{m}` 合法数规则（设计侧）。
- 前台定义、side/rewind 前台、子代理/job child 不触发不记诊断、未审计静默不 claim/observe（正文；矩阵旧句 L4）；非 completed 原 turnEnd；readError 只 completed 前台 skip；off legacy；disabled/off-by-switch；requires-aux 不注入/TOCTOU 重读（文档自洽，运行待 G0-13）。
- curator 10 条 op×reason 文案逐字（design=COPY 10/10）；无 llm 优先 NEEDS_LIVE_SESSION/NOT_IMPLEMENTED、condense 先 SKILL_NOT_FOUND；`report()` 三态与 reportRunId `undefined/''` 处理；reportDegraded 不误报无报告；`curator.run`/`curator report`/ResultCard/上次结果 的显示改动已列（当前源码未实现——是 Slice 2 工作，不是设计缺口）。
- 发布硬门全部成立（真实模型不发布除非明确豁免并记录、同 tag host+tools+UI、registry 新装/新版本/不混 0.78、三层验收、G0-5/7/8/11 回写、8 语/390/暗色/读屏“执行或明示未验”、桌面不声称、不移动 v0.78.0）。
- 未把“stale 即不支持/外部边界可后置”等说法带入；外部边界显式文档化（v20:34-43、:239）。

---

## 七、未验证/需真机（不把设计当已验）

- **全部 G0-1..15 未跑**（设计状态 v20:6/238 亦承认）：projection/assistant source/失败重试/prepend 顺序/ALS/curator real timer/默认治理路由 fresh 可见性/`remote.models` 来源/设置页 baseline/保存回读刷新/inactive 三对照/readError·degraded 注入/feedback/report 降级/overview/坏 review.last/started=false/TOCTOU/前台/子代理/job child/`--deep`/learn/nominate/merge job 工具面。
- **UI**：面板三组/长名单 390 de/ru/暗色/读屏/8 语母语/保存中冻结/重试旁注/错误态/折叠/冲突只读块/空态 placeholder 全部未真机、未截图；本报告只核文本与源码落点。
- **真实模型**：名单内强轮触发 + 名单外弱轮跳过/写拒（可判定断言）未执行；真实提供方可用性未知；不能用 mock 充当发布证据。
- **实现落点**（尚未落码，需 Slice 1/2 验证）：`savedValid`/predicate、`curator.view.llm`、ResultCard 显示 message、`curator report` skip 分支、condense 薄壳映射、`settings-ops`/`SettingsField` 在 readError/degraded 下拦截字段 reset、自动 tick try/catch、`createWhitelistReader` 绑定、ALS/prepend 等；本轮只读设计未写代码。
- **预算/架构/协议**：rows≤1490 vs G0-10≤1470（L17）及全部 AST 预算/文件行数/`fn.ge80`/verify-parity 360/99/44 等未重算（属架构/协议透镜）；`report()` `reportRunId`/`status()` 与 `run().message` 的源码事实已核，但新字段/新 union 尚未编译。

---

## 八、必须修清单

**无（0 项阻塞）。** 按规则 `pass-with-nits` 放行到下一阶段（实现前仍应完成 §5 G0；本报告不表示 G0 通过或可发布）。

**建议在进入实现前顺手清（非阻塞，按性价比）：**

1. L3 改 COPY:137 一词（“不忽略”→“忽略”），并回填 v20:74；这是唯一一处会让实现读出相反行为的规范句。
2. L1 定义 `savedValid`，L2 补空名单+面板开/刷新冻结两行；把 G0-7 六条引用到 §5。
3. L4 删 v20:217 “routeTracker 已 observe”，与本稿 audited-only 和现网 `rows/review.ts:175` 对齐。
4. L16 决定 `curator run`/`curator report`/“上次结果”在 skip 时是否带确定性计数/报告，并写进 COPY:194-197 与 G0-11；当前只写“输出 skip message、不输出整段 JSON”，会让 CLI 用户以为整轮没做事。
5. L17 统一 rows 门禁 1490/1470（与架构评审同步）。
6. 其余 L5–L15、L18 可随 Slice 2 文案/可访问/G0 清理。

（完）
