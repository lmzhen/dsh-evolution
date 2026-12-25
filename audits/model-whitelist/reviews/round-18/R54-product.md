# R54 · 产品 / 语义 / 发布 / UX 独立评审（v19 冻结稿）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v19.md`，sha256 `16d487a9ee4f5c203bf67b804542149395fd4207eec2110b8fea4afc7323c8ae`；`audits/model-whitelist/COPY-DECK.md`，sha256 `a5e36b209eb539de8579c8f12b91077ab1425fff7c48ed04625307a5d7a5dc01`。本轮实算两哈希与派发值一致；两文件全文读完（259 / 214 行）。
- 透镜：产品 / 语义 / 发布 / UX。只读审查，只写本文件；未实现、未跑宿主/浏览器/安装/真实模型/截图；不引用任何未在本轮亲眼核过的他人结论（含同轮其它报告）。
- 本轮亲自对读的源码：`packages/evolution/src/client/workbench/settings/SettingsField.tsx:23-79`、`settings-ops.ts:14-38`、`client/workbench/pages/Curator.tsx:35-180`、`client/models/curator.ts:1-95`、`client/i18n/param-copy.ts`（reviewEnabled/reviewMode/reviewNotice/reviewWakeInject）、`domain/curator/service.ts:258-282,286-322,324-430`、`domain/curator/run.ts:139-193,200-256`、`domain/curator/report.ts:82-111`、`platform/commands.ts:142-160,240-246,302-323,372-428`、`platform/routes.ts:376-394`、`domain/review/service.ts:330-410`、`domain/review/aux-delivery.ts:1-61`、`domain/review/model.ts`（shouldCompletionReview）；rc5 `packages/client/ui-settings/src/client/config-form.ts:88-175`。仅核了与产品/语义/发布/UX 判定相关的点，未重算 HEAD/行号之外的架构账。
- **Verdict：`changes-required`（0 高 / 1 中 / 12 低）**

一句话：v18 的 M1 按钮命名与修复态、M2 `mutate===false` 判别、M3 运行位置 hint 三处主干都已改对，inactive/readError/degraded/局部降级/curator skip 全链路/发布硬门总体成立；但 v19 在 **“恢复默认”禁用谓词** 上留下一个可致主线修复动作失效的规范空洞（面板未开时 `draft` 未定义，`draft !== savedValid` 与“用户改了勾选”语义相抵），属于上一轮 M1 同一路径的残余中阻塞，故本轮不放行。

---

## 一、中阻塞（必须改）

### M1（新发现，v19 引入的谓词空洞）· 面板关闭时“恢复默认”的禁用条件未定义；按字面实现会把 Section 的主恢复/修复入口禁用

- **规范原文**：v19:149「条件：`busy` → 禁用…；**用户改了勾选（`draft !== savedValid`）→ 禁用+`先保存或取消模型选择，再恢复默认。`；`invalidCount>0` 但 `draft===savedValid`（修复态）→ 允许重置，不被 dirty 标记禁用**（dirty 仅控制保存可用性/折叠守卫）；无坏条目且未改勾选：按名单/模式判定。」COPY:54 同式。
- **为什么面板关闭时该式不成立（按 v19 自身定义推导，不靠猜测）**：
  1. v19:159「草稿：打开 `draft=whitelistView.models`；`invalidCount>0` 时 `dirty=true`」；v19:145「`打开选择模型`（invalidCount>0 时 draft=valid、dirty=true…）」；COPY:91「取消→关面板丢草稿」；COPY:94「放弃后…」。即 **draft 是随面板打开才建立、随取消/成功关闭而丢弃的选择状态**；面板关闭时 `draft` 未定义，不是 `savedValid`。
  2. v19:146 规定 `modeOn===false`+坏名单「开关显示关；点击 on→enable invalid alert+展开」；v19:142 又规定 off→on 遇 `dirty` 先阻止并提示。若面板关闭时因 `invalidCount>0` 也令 `dirty=true`，点开就会先撞上 `先保存或取消模型选择，再切换白名单模式。` 而到不了 146 的 `enable invalid` 告警。故规范隐含 **面板关闭时 dirty 为 false**，`dirty` 是“面板打开 && (勾选变了 || 坏条目)”的谓词。
  3. 于是面板关闭时 `draft` 未定义：按字面 `draft !== savedValid` 为 **true** → Section 的 `恢复默认` 被禁用，并显示 `先保存或取消模型选择，再恢复默认。`；`invalidCount>0 但 draft===savedValid` 也无从成立（draft 不存在），坏名单修复态的 reset 同样落空。这既不是“用户改了勾选”，也与 149 末句「无坏条目且未改勾选：按名单/模式判定」相抵。
- **用户可见后果（最小实现直接照抄公式时）**：
  - `modeOn===true`+坏名单（面板关闭，主修复态）：COPY:48 同时给出 `打开选择模型` 与 `恢复默认`；点 `恢复默认` 得到“先保存或取消模型选择，再恢复默认。”——**没有模型选择在进行**，用户只能先点 `打开选择模型` 才会使 `draft=savedValid` 而让 reset 变可用；即“恢复默认”成了必须先打开面板才解禁的隐藏动作。
  - 正常 `modeOn===true/false`+非空名单（面板关闭）：Section 的 `恢复默认`（v19:148 子节按钮；COPY:55-56 `关闭白名单模式并清空模型白名单？` / `清空模型白名单？`）同样被禁用；用户想“关闭并清空”只能先开面板再关，或改勾选再取消。**这不是纯文案，是主按钮状态的反向。**
  - 另一类实现若把 `draft` 始终保留为 `savedValid`、只用单独 `panelOpen` 判脏，可以绕开，但规范没有任何一句话这样定义；且 149 括注「dirty 仅控制保存可用性/折叠守卫」与 v19:142（off→on 遇 dirty 提示）、v19:162（面板 dirty 改运行位置提示）、COPY:68-69/112 矛盾（dirty 实际还控制模式开关与运行位置草稿）。同一轮里 `dirty` 的作用域因此仍未收口。
- **仍成立**：坏的修复态（面板**打开**且未改勾选）允许 reset、不再被 dirty 禁（149 句义）；改任一勾选后禁 reset + 提示（语义正确）；`busy` 禁用；字段级按钮名保持 `恢复默认`；`恢复已保存值` 仅运行位置草稿动作。这些方向都对，缺的是面板关闭态与统一谓词。
- **最小修正（改 v19:149/151、COPY:54/65 与 G0-7）**：
  1. 写死三态：`panelOpen`、`selectionChanged = panelOpen && draft !== undefined && draft !== savedValid`、`dirty = panelOpen && (selectionChanged || invalidCount > 0)`；或等价地明确“`draft` 始终等于当前选择、关闭面板时重置为 `savedValid`”。二选一写进规范，不留给实现猜。
  2. `恢复默认` 禁用条件改为 **仅 `busy` 或 `selectionChanged`**；提示 `先保存或取消模型选择，再恢复默认。` 只在 `selectionChanged` 时出现。面板关闭时的正常非空态、坏名单修复态、`modeOn===null` 态都必须 **可用**；面板打开且仅坏条目（`draft===savedValid`）也 **可用**。
  3. 统一 `dirty` 作用域：保存可用性、折叠/切换页、off→on 开关、改运行位置、Esc/取消二次确认；不用于 reset 禁用。把 149 的「dirty 仅控制保存可用性/折叠守卫」改成与 142/162/COPY:68-69 一致的列举，或统一改用 `selectionChanged` 描述 reset。
  4. G0-7 补五条可判定断言：① 面板关闭+正常非空 on → `恢复默认` 可用并走 `关闭白名单模式并清空模型白名单？`；② 面板关闭+正常非空 off → 可用并走 `清空模型白名单？`；③ 面板关闭+on-invalid（坏名单）→ 可用且不是“先保存或取消…”；④ 面板打开+修复态未改 → 可用；⑤ 面板打开+改任一勾选或 off 正常非空改勾选 → 禁用+该句；⑥ 面板关闭+off+坏名单点 on → 先出 `enable invalid` 告警并展开（不是先出 dirty 提示）。
- **严重度**：中。它在上一轮 R51-M1 的同一路径（修复/清空入口）制造反向状态；只影响“恢复默认”可否点击，不损数据、不绕过写门，但会让用户在主修复路径上收到不自洽指示，必须实现前收口。

---

## 二、低严重度 / 可选清单（不阻塞）

| # | 位置 | 问题（实锤/规范） | 最小修正 |
|---|---|---|---|
| **L1** | v19:131、161；COPY:91、162；G0-15 | **重名消歧仍只覆盖 `{savedNamesFull}`。** chips、`最新已保存：{savedNames}`、`{draftOnly}`/`{savedOnly}`、差异与 `采用最新值` 确认句仍写“显示名或 id”，跨提供方同名时不能指出是哪一个；G0-15 仅一句“动态 8 语 key/静态测试/COPY-DECK 对齐”，未列重名快照（R51-L2 未清）。 | 把“同名显示名以 `provider/model` 消歧”提升为 chips/只读块/差异/动作句共用规则；G0-15 加跨 provider 重名快照与 390 断行。 |
| **L2** | v19:131 vs COPY:162；COPY:91 vs COPY:162、88、92 | **`{m}` 与坏名单计数仍有一处口径不一**：v19:131 仍写「`{m}=总数−3`」（“总数”未定义），COPY:162 已写「合法模型数−3（不含无效配置；仅 m>0 渲染）」；冲突/回读不一致的计数行 COPY:91/92 只写 `已保存 {savedCount} 个 · 已选 {n} 个`，未带 COPY:162 要求的坏名单括号注记（92 行面板常态写了，91 行冲突态没写）。 | v19:131 改`合法模型数−3`；冲突计数行同样追加 `（含 {invalidCount} 个无效配置）`；G0-15 断言 3 合法+2 无效 + 冲突态。 |
| **L3** | COPY:44、128、175-177；v19:168-169、122-127 | **readError 下一步仍只有“请重试或检查配置/配置后重试”**；Section 只有 `重试`，不告诉 C 端仍失败可重启/看启动日志/诊断页；英文 read-error 模板 `after checking the configuration; do not retry.` 与“检查后重试”语用相抵（R51-L5 未清）。 | 用户句补“请重试；仍失败请重启 DSH 或查看启动日志/诊断页。”；英文拆成“Check the configuration, then retry once. If it still fails, restart DSH and check the startup log; do not keep retrying.”；8 语同步。curator read-error 两句同改。 |
| **L4** | v19:147、170；COPY:50、130、203 | **“配置异常”vs“配置无效”仍未统一**：modeOn=null 时 Section 用`模型白名单模式配置异常`，ReviewPage 优先级 1 用`模型白名单配置无效`；COPY:203 仍要求「统一「配置无效」」。R51-L6 未清。 | 二选一：ReviewPage 对非布尔 mode 仍“配置无效（模式值格式异常）”，或 COPY:203 改成“名单坏统一配置无效；模式值非布尔在 Section 用模式配置异常，ReviewPage 按配置无效汇总”。 |
| **L5** | v19:74；COPY:137；`Review.tsx:28-31,47` | **inactive + 旧缓存带 readError/degraded 时“旧内容”与“不显示错误句”仍未写死**：v19:74 说“不显示错误句…ReviewPage 保持既有不可用态（有旧缓存时=旧内容+刷新失败提示），不新增白名单错误句”。旧缓存里的白名单 0/0b 是否算“旧内容”会否继续渲染，未定；R51-L8 只半闭合。 | 写死：inactive 时不渲染旧白名单 0/0b（只保留旧非白名单内容+刷新失败提示）；G0-7 加旧缓存 `{ok,readError,degraded}`×路由 unmounted 三组。 |
| **L6** | v19:231（G0-12）；`service.ts:160-167,592-593`；`Review.tsx:56-57` | **坏 `review.last` JSON 仍走“无记录”假空态**：v19 只在 G0-12 写「坏 JSON→lastRun:null 非降级」，未给产品口径，也未列入 §6/COPY 未验证边界；页面仍可能显示“还没有复核记录。”（R51-L7 未清）。 | 二选一并落文档：① 区分“缺失”与“存在但坏”，后者显示中性“上次复核记录不可读”；② 明示接受为边界并写入 §1.4/§6 与 COPY §8，不再宣称所有读取失败都有降级。 |
| **L7** | COPY:18、38；v19:38；COPY:20 | **主路径仍未提 curator 模型步骤会跳过**（R51-L9 未清）：子节说明/`当前效果` 只说自动复核与插件工具写入；自动整理突然跳过模型挑选只能到折叠“更多说明”和事后 skip 句才知道。 | 子节说明或当前效果补半句：“自动整理和手动压缩里用模型挑选或改写的步骤，也只用名单内模型。”8 语同步。 |
| **L8** | v19:231；COPY:214、192-193 | **G0-11 runbook 仍不可直接执行**（R51-L10 未清）：无 profile 文件绝对路径、`curatorProvider/curatorModel` 两键完整路径、first-run 旁路条件、真实 timer 短间隔/可注入时钟方法；只有“改 profile 配置…默认模型在目录可见”。另 G0-7/G0-15 未显式列 `mutate` false 三种注入（真冲突/非冲突宿主拒绝/传输失败）、坏名单修复态 reset、`empty-list×unknown`、重名、坏名单计数快照（R51-M1/M2/L2-L4 的测试要求未全部进入 G0 条目）。 | 实现前把上述写入 G0-11/G0-7/G0-15；G0-7 单列三种 `mutate` false 及期望文案/按钮；G0-15 单列重名、3+2 计数、empty-list×unknown、390 长名单、开/关/修复/重置各态快照。 |
| **L9** | COPY:74、64、91、162；v19:35、161 | **长名单 390 只给 chips 写了 `overflow-wrap:anywhere`**；`{savedNamesFull}` 不截断，动作确认句、只读块、差异行、`另有`/括号注记未规定断行容器；`{draftOnly}/{savedOnly}` 全量拼接在几十个模型时会很长（R51-L11 未清）。 | 保留完整覆盖对象，但给只读块/差异/动作确认句容器 `min-width:0;overflow-wrap:anywhere`；390 de/ru 长名单实测入 G0-15。 |
| **L10** | v19:147、151；COPY:50、58 | **modeOn=null 仍先劝“打开选择模型核对名单”，保存后再恢复默认会清空刚保存的名单**（R51-L12 未清）。无提示丢数据（确认句写明“并清空”），但流程是“核对→保存→清空→重选”的无效劳动；且保存后提示“仍异常，请使用恢复默认后重新配置”恰会清掉它。 | 文案改为“恢复默认会关闭模式并清空名单；请先恢复默认，再重新选择”；或允许“合法名单时仅关模式保留名单”（仅空/坏时 unset）。 |
| **L11** | v19:148-149、21；COPY:21；`SettingsField.tsx:54,64,71` | **子节级 `恢复默认` 与 8 字段的字段级 `恢复默认` 仍同名**；R51-M1 建议的 `aria-label`/位置区分未加。确认弹窗能区分（清空 vs unset），但读屏/同一卡内两个同名按钮仍易误触。 | 子节级按钮加 `aria-label`（如“恢复白名单模式默认设置”）或可访问说明“关闭白名单模式并清空模型白名单”；字段级不动。 |
| **L12** | v19:43、259；v19:142/162/149 | 文档小疵：v19:259 仍写「本文件 v17 = 第十五轮全部阻塞修复稿」；v19:43「发布门槛 §1.4」— 实际发布硬门在 §5 / COPY §8（§1.4 只列边界）；v19:149「dirty 仅控制保存可用性/折叠守卫」与 142/162 不一致（随 M1 一起改）。 | 改版本注记/交叉引用；dirty 作用域随 M1 统一。 |

（说明：R51 的 13 条低项中，按钮命名/修复态允许 reset、mutate false 文本、reviewMode hint、`{savedNamesFull}` 新增、`{m}` 合法数规则（COPY）、空草稿/坏名单/冲突/回读、readError/degraded/feedback/report 主句、退出/失败/成功句、发布门均已实质改善或成立；上表只列仍可改进的残余，不重复已完成项。）

---

## 三、v19 重点项逐条核对（产品/语义/发布/UX）

### 3.1 R51 M1–M3 是否已修（不默认已好）

1. **M1（按钮名/修复态 reset）**
   - **按钮名已对**：`SettingsField.tsx:54,64,71` 三个分支的字段 reset 按钮确为 `恢复默认`；`settings-ops.ts:27-38` 的 `resetFieldAction` 执行 `unset`（unset 到默认）。v19:143、COPY:21/49 保持字段级 `恢复默认`，`恢复已保存值` 只出现在运行位置草稿（v19:162、COPY:21/37/119），两文一致；无“字段级叫恢复已保存值”的旧句。
   - **修复态与 dirty 主句已对**：v19:149、COPY:54 均写「`invalidCount>0` 但 `draft===savedValid`（修复态）→ 允许重置，不被 dirty 标记禁用」；坏名单面板打开（draft=valid、dirty=true）时 reset 可用；改任一勾选才禁；`busy` 禁用；与 R51-M1 方向一致。
   - **但谓词有空洞**：见 M1（面板关闭态 `draft` 未定义/`dirty` 作用域未收口）——修复态/正常态的 Section reset 在面板关闭时按字面会被禁。**未完全闭合。**
2. **M2（mutate false 不再一律冲突）**
   - **源码事实**：rc5 `ConfigForm.mutate`（`config-form.ts:129-147`）对任何 `!response.ok` 先 `await this.recover(generation)`（`:151-155` 重载 mirror），再 `return false`；只有抛出的 reject 才是异常。v18 把 false 一律当冲突确不成立；v19:161 改为「false→先刷新 config snapshot+view；仅当最新 revision≠draftRevision 或已保存集合≠期望→冲突句；否则→`保存失败，请重试。`；reject/传输失败→保存失败句」，COPY:92 同步，**方向与实现路径成立**（config snapshot 带 revision；`mutate` 的 recover 已更新 mirror，再刷新 view/config 后比对）。非冲突失败不再进“采用最新值/保留我的选择”的冲突块。
   - **残余**：① false 后若刷新本身失败/回读 degraded，落在哪条文案未写（按语义应为保存失败/未确认并保草稿，不冒充冲突）；② G0-7 条目未列“真冲突/非冲突宿主拒绝/传输失败”三路注入（L8）；③ 字段级既有 `resetFieldAction` 对 false 仍统一报冲突（`settings-ops.ts:35`）——属既有 8 字段路径，本轮白名单未改，可留作存量边界。**主干已修，残余为低。**
3. **M3（reviewMode hint 绝对承诺）**
   - COPY:33 已改：`默认在插件内辅助运行（复核过程不写进当前对话；结果通知受「结果通知」设置控制）；当前会话（调试）会把复核写进当前对话，通常只用于排查问题。白名单模式只支持「插件内辅助」。`
   - **源码核对**：`reviewNotice` 设置的中文 label 正是`结果通知`（`param-copy.ts`）；默认 `reviewNotice='errors'`、`reviewWakeInject=true`；`aux-delivery.ts:54-60` 仅在 `reviewNoticeAllowed(reviewNotice, status)` 时构造通知，`reviewWakeInject` 只选 followup/inject；故“结果通知受「结果通知」设置控制”准确，不再把失败通知绝对排除。全文检索两文已无 `后台完成`、旧绝对括注；设计不在 §4 重复 hint，但 COPY 是唯一中文母稿（COPY:3），可接受（设计引用 COPY 即可）。**M3 已修。**
   - **仍可留意**：`reviewEnabled` 新 hint（COPY:32）「关闭后不会自动总结技能或保存记忆」——限定于自动复核；`自动整理`（curator）仍可在关闭/白名单命中时归档/合并技能，虽名称不同（自动总结 vs 自动整理），C 端可能泛化理解。可选加“关闭后不会自动复核（自动整理另由整理设置控制）”，不阻塞。

### 3.2 更多说明 / 前台触发 / readError×disabled/inject

- **两文逐字一致**：v19:186 去掉括注后正文 465 字符与 COPY:20 的引文逐字相同（仅 COPY 行多首尾反引号）；已实测 `Contains` 与逐字符比对一致。删掉了“例如当前会话原本不会自动复核…”同义例子。
- **“只在前台会话里触发自动复核——正在和你对话的这层会话，不含子代理和后台任务。”仍准确**：前台=`origin!=='subagent' && !isJobChildSession`（v19:79）；`review.turnEnd` 只在 `completed` 时产 plan（`service.ts:379-388`）；`shouldCompletionReview` 仅 `reasonKind==='completed'`（`domain/review/model.ts`）；`rows/review.ts` 仅 plan 时入队/注入。故：
  - audited + **非 completed** × 非前台 → 走既有 `turnEnd`，只记账/结算 notice/debt，**不产 plan、不注入、不入队、不记白名单诊断**；`只在前台触发自动复核`在用户可见层面成立。
  - audited + **非前台 × completed** → 静默，不调 turnEnd、不记诊断；成立。
  - **非审计 × 非 completed** → 顶部静默（v19:80-81），不调 turnEnd；v19:205 矩阵已写；成立。
  - 句子末「自动复核沿用现有范围：只在当前设置下本来就会自动复核的会话中触发；不符合这个范围的会话不会触发，也不会记白名单跳过诊断。」方向成立（未审计/非前台/disabled 确实无诊断）；但“当前设置下本来就会”措辞略抽象，且若“当前设置”被读成含白名单自身，empty/invalid/readError 的 skip 诊断会与“不会记诊断”表面相抵。建议改为“沿用现有自动复核范围（白名单不会扩大或缩小它）；不在这个范围的会话不会触发，也不会记白名单跳过诊断”。**低**。
- **readError×disabled/inject = read-error skip（不调 turnEnd）用户可见合理**：接受。理由：① 读不到配置时无法判定 disabled/inject（v19:26、80），统一 `read-error` 先于 settings/disabled/inject，不伪造原因；② 就绪态 ReviewPage/Section 优先级 0 句 `无法读取模型白名单配置：自动复核不会运行，模型通过插件工具写入也会被拒绝。请重试或检查配置。` 中“不会运行”为真（readError 时确实 skip 不调 turnEnd），“写入被拒”为真（写门 fail-closed 为 read-error）；③ 此时 8 字段与白名单控件冻结/隐藏，用户看不到 disabled/inject 的“理由”是安全且自洽的（读不到配置就不该展示其值）；④ 只是不指出“即使没有读错，当时 disabled/inject”也成立——这是 fail-closed 的保守口径，不算假错误/假原因。**无需改**（readError 下一步的 L3 是可选改进）。

### 3.3 curator skip 全链路

- **数据流（v19:116、128、137 对照源码）成立**：
  - `#nominate` 现 `service.ts:286-322` 直接 `model.complete`；改为先 `available()`（不可用→`NEEDS_LIVE_SESSION`/unavailable，**gate 前**，不调 gate）、再 `gate()`；deny→不调模型，返回 `{ran:false, skip:{code:'MODEL_WHITELIST', message:<op×reason>}}`，诊断 `{op:'nominate',route?,reason}`；确定性规则照常。
  - `run()` 现 `service.ts:365-430`：`settings.llmReview` 分支（379-390）接收 skip 后构造 `llm={enabled:true,status:'skipped',code:'MODEL_WHITELIST',message}`；`message` 现固定计数句（414）改为 **skip 时用 skip message**、正常/失败计数句照旧；`run()` 返回 `{message, llm, ...}`；`curatorResult`（`commands.ts:148-151`）→ `formatResult`（`:142-147`）优先 `value.message`，**`curator run` 手动不静默**。
  - `run.ts:244` 把 `llm` 写进 report，`:251-253` `lastSummary` 保持 `summaryOf` 计数、`reportRunId:runId`、`reportArtifactId`；`persistPassReport` 把它与 state、artifact、event 同 `home.state` 写入（`:180`），故 auto tick 后 reportRunId 指向含 `llm.message` 的 artifact。
  - `service.report(reportRunId?)` 在 `service.ts:268-282` 确实已支持入参；`routes.ts:377-393` 现调 `svc.status()` 与 `svc.scan()`、`svc.report()` 未调用；v19 改一次取 `base=svc.status()`、用同一 `base.reportRunId` 判 `undefined/''` vs 有值；有值才 try `report(base.reportRunId)`；null/throw→`reportDegraded:true` 且不返回 llm；正常→安全子集 `llm`；`CuratorViewData` 顶层加 `llm/reportDegraded`；`normalizeCurator`（`client/models/curator.ts:54-68`）与 `Curator.tsx:127-132` “上次结果”优先 `data.llm.message`、`reportDegraded` 显示 `上次整理结果读取失败，暂时无法显示。`；无 reportRunId 不误报（正常空态/首运行）。**三态成立。**
- **必须落地但当前源码未做的显示改动（v19 已提要求，非设计缺口，然而需点名避免“已可见”误判）**：
  1. `Curator.tsx:45-71` 的 `ResultCard` 当前**不渲染 `result.message`**，只渲染五组计数 + 技术详情 JSON；`normalizeCuratorRun` 已保留 `message`（`curator.ts:50-51`）。v19:137/COPY:195 要“ResultCard 显示 skip message（不二选一）/不再只靠展开 JSON”，实现必须新增可见的 message 行（或等价首行 callout）；`G0-11` 要断言 DOM 文本，而不是只看 JSON 里有。
  2. `curator report` 命令现为 `formatResult(await svc.report(args[1]))`（`commands.ts:310`）；`svc.report` 返回 `{runId, artifactId, resultRef, report}`（`service.ts:278`），`report` 是对象、顶层无 `message`，`formatResult` 会走 `json(value)`（`:146`）把 `report.llm.message` 埋进整段 JSON。要满足 v19:137/COPY:195「`curator report` 输出白话 message；不再只靠展开 JSON」，需在命令层或 `formatResult`/`report()` 顶层显式输出 `report.llm.message`（或先 `message` 行再 JSON）；v19 只写结果、未写这一格式路径，建议在实现清单/G0-11 中写明（**低/实现注意**，不改变 verdict）。
  3. 自动 tick 的 `curator.view` 必须能读到新 report 的 `llm`：`report()` 读 `state.reportRunId`，`run` 已经设置；无需新增持久字段。`status()` 不声称带 typed llm，OK。
- **文案/优先级/不误报**：10 条 op×reason（nominate/condense × not-allowed/empty-list/config-invalid/read-error/route-unreadable）在 v19:119-127 与 COPY:184-193 逐条一致；read-error 不含“不在白名单/加入白名单”；route-unreadable 明确“配置文件中整理使用的模型设置（不在设置页）”；condense 各 deny 句均含“技能内容未改动，未写回”；无 llm 先 `NEEDS_LIVE_SESSION`/`NOT_IMPLEMENTED` 而非 skip；condense 技能不存在先 `SKILL_NOT_FOUND`；`summaryOf` 不承担 skip，`plainCuratorSummary`（`curator.ts:78-86`）对非 `first-run-deferred`/`run:` 文本原样返回，天然保留；`run().message` 改写只影响 run 返回与显示，不污染 lastSummary。**自洽、用户能看到原因与下一步**；`curator report` 与 ResultCard 两点属实现落点，不是文案/语义错误。

### 3.4 inactive / 旧内容 / readError / degraded / feedback / report / 坏 JSON

- **inactive**：`SERVICE_UNAVAILABLE`（`op-kit`/`routes.ts:376`）或 transport unmounted/notFound（`transport.ts:137`）→不渲染 Section/Note、不冻结 8 字段、保存/reset 不弹白名单假 alert；ReviewPage 保持既有不可用态。**不假错误**，方向成立；旧缓存带旧白名单读错是否渲染见 L5。
- **ready+readError / ready+degraded**：优先级 0 > 0b > 1..6；0b 不断言“配置读失败”、不合成停用/空态；readError+degraded 同真走 0；`viewStatus=error`（无 fresh 成功且非 refreshing）走固定 `无法读取复核状态，请重试。`，不把旧缓存当实时；`loading`（含 refreshing）走 `正在读取白名单状态…`。**不假错误、不假空态**。
- **feedback**：`feedbackViewOf` 失败→`反馈数据读取失败，暂时无法显示反馈信息。` + 反馈统计 `—`，不显示“还没有反馈记录”；不拖垮 view/Section/ReviewPage。**不假空态**。
- **report**：`reportRunId` 为空/无→正常空态，不置 reportDegraded；有 reportRunId 且 `report()` null/坏/抛→`reportDegraded:true`、不返回 llm、显示 `上次整理结果读取失败，暂时无法显示。`；整理页仍可用。**不假错误/不误报**（首运行/从未整理不会误报）。
- **坏 `review.last` JSON**：`parseJsonObject` 自捕获→`lastRun:null`、不降级；G0-12 已明确不断言抛错，但不改页面“还没有复核记录”的假空态，也无产品边界声明（L6）。
- **空占位**：无 llm 的 skip 优先级、无 reportRunId、无目录等已分别处理；未发现新的空占位。仅旧缓存/坏 review.last 两处见 L5/L6。

### 3.5 占位符 / 空态 / 模板

- `{m}`：COPY:162 已明确 `合法模型数−3`（不含无效、仅 m>0），与 `savedCount=count+invalidCount` 分列；面板常态/冲突行显示“已保存 N 个（含 m 个无效配置）· 已选 n 个”（COPY:88/92），但 v19:131 仍写“总数−3”、冲突/回读不一致计数行 COPY:91 未带括号注记（L2）。
- `{savedNamesFull}`：仅动作提示 `保留我的选择` 使用，完整不截断、重名以 `provider/model` 消歧（v19:131/COPY:162）；其余列表仍“显示名或 id”（L1）。
- `{disallowed}`：仅列差集、`provider/model` 列表；诊断 plain 外层另带本轮全部模型（本轮模型：…），不重复、不把名单内强模型说成名单外（COPY:152）。**词达意**；长列表截断 ≤80 为诊断可接受。`not-allowed` 的 `roundModels/whitelist/disallowed` 三字段各自总长≤80，plain 使用截断后的值，可能截到 identifier 中间，属诊断原文性；可接受。
- **empty-list 模板**：COPY:162 已加「model 未知时写 `unknown`」，COPY:169 写“model 可填实际或 unknown”，与 `<provider>/<model>` 占位结合可推出整值写 `unknown`；仍不如 config-invalid 的 `<provider>/<model or unknown>` 直白，建议 empty-list 两模板统一成 `<provider>/<model or unknown>` 并加逐字规则（**低**，R51-L4 基本闭合）。
- 配置异常 vs 无效：见 L4；readError 下一步：见 L3。

### 3.6 发布硬门（v19:234、239；COPY:211-214）

逐项核过，**成立，无高/中**：
- 真实模型：发布硬门（至少一次真实提供方；名单内强模型轮次触发 + 名单外弱模型轮次跳过/写拒；可判定断言；**拿不到不发布，除非用户明确豁免且发布记录写明豁免范围，不能用 mock 代替**）；三层证据分开。未夸大为“已验”。
- 同版本/同 tag 同时含 host+tools+UI（tag 内容断言；不可 host-only）；registry 新装 fresh profile、新版本号、不与 0.78.0 混装、不移动 v0.78.0；rc5 fresh 设置页 baseline 先过（G0-7 硬门）；三层验收；G0-5/G0-7/G0-8/G0-11 回写；README/docs/errors/tools/security 更新；8 语母语/390 de/ru/暗色/读屏“截图或明示未验”；桌面、真实模型、8 语、390/800 均列未验，不声称已验。**发布口径成立。**
- 小疵：v19:43「发布门槛 §1.4」应为 §5/COPY §8；G0-11 runbook 仍缺具体 profile 路径/两键完整路径/first-run 旁路/timer 间隔（L8/L12）。不阻塞。

### 3.7 仍成立的既有边界（不要求推翻）

范围与承诺口径（白名单=自动复核+插件工具写+curator/condense 的模型步骤；文件/shell/run_code/脚本/外部同步旁路；merge 命令不管；只读/搜索放行且记 usage/read-evidence；feedback/pin/unpin 属写）；默认关闭；空列表阻止开启；运行位置“阻止+提示、不自动改写、关闭不自动回滚”；白名单放会话回顾卡最下面独立子节、不新增第 8 卡/row/模块；inactive 不假错/不冻结；readError>degraded；0/0b；feedback/report 局部降级；坏名单三态修复与 modeOn=null 空/非空/坏值的恢复默认路径；空草稿拦截；保存/回读/冲突五路与选择前保存禁用；`mutate` false 判别的方向；`reviewMode` hint；10 条 op×reason；诊断 JSON/白话/原文、200 条进程内不持久、`仅本次运行期间保留，重启清空。`；发布硬门与未验声明。以上本轮未发现需要推翻处。

---

## 四、关键状态表 / 文字线框（本轮核对后的“应然”）

| 状态 | 面板 | `恢复默认` 应然（按语义，非按 v19 字面） | `dirty` | 依据/问题 |
|---|---|---|---|---|
| 正常 on 非空（面板关） | 关 | **可用**；确认 `关闭白名单模式并清空模型白名单？` / `关闭并清空` | false | M1：v19:149 字面 `draft!==savedValid`（draft 未定义）会误禁；必须补 `panelOpen` 守卫 |
| 正常 off 非空（面板关） | 关 | **可用**；确认 `清空模型白名单？` / `清空`；仅 unset | false | 同上 |
| on-invalid、modeOn=true（面板关，修复态） | 关 | **可用**；确认 `关闭白名单模式并清空模型白名单？`；先 set false 后 unset | false（关闭时） | 同上；v19:146 点击 on 不在此态 |
| on-invalid、modeOn=false（面板关） | 关 | **可用**；确认 `清空模型白名单？`；仅 unset | false | 同上；点开关 on→`enable invalid` alert+展开（先于 dirty） |
| modeOn=null（面板关） | 关 | 空名单：`恢复默认（关闭白名单模式）？` 仅 set false；非空/坏：关闭并清空 | false | 同上 |
| 修好面板打开、未改勾选（invalidCount>0） | 开 | **可用**（不被 dirty 禁） | true | v19:149/COPY:54 已对 |
| 面板打开、改任一勾选 / 正常改勾选 | 开 | 禁用+`先保存或取消模型选择，再恢复默认。` | true | 语义对；但只在 selectionChanged 时提示，关闭态不提示 |
| 保存中 | 开/关 | 禁用+`正在保存，请稍候。` | — | 已对；全控件冻结 |
| 空+无草稿+on | 关 | 可用；`关闭白名单模式？` 成功 `已关闭白名单模式。`；失败 `关闭白名单模式失败，请重试。` | false | 已对 |
| 空+无草稿+off | 关 | 禁用+`没有可清空的模型。` | false | 已对 |
| 空+有草稿（draft 非空） | 开 | 禁用+`先保存或取消模型选择，再恢复默认。` | true（selectionChanged） | 已对 |
| off+坏名单、off+空、on+空、modeOn=null 空 | — | 确认/失败/成功句见 COPY:52/57-62/66-67 | — | 已对；modeOn=null 流程见 L10 |

```text
会话回顾卡
├─ 8 个既有字段（运行位置/启用自动复核/检查间隔…）   ← inactive 不冻结；loading/error/readError/degraded 冻结
│    每字段 reset = 恢复默认（unset 到默认；SettingsField.tsx:54,64,71）
│    运行位置草稿丢弃 = 恢复已保存值（仅 reviewModeDraft 时；不改存储）
├─ 只允许指定模型自动复核（白名单模式）<section role=group aria-labelledby>
│  ├─ 子节说明 + 折叠「更多说明」（v19:186 = COPY:20，465 字符逐字一致）
│  ├─ 白名单模式 [已开启/已关闭] hint；modeOn=null/readError/degraded/loading/error 隐藏
│  ├─ 白名单模型：未选择模型 / 已选 N 个 + 最多前 3 chips + 还有 M 个（M=合法数−3）
│  │   坏名单：关→中性提示；开→长警告+[打开选择模型][恢复默认]；null→配置异常警告+[打开选择模型][恢复默认]
│  ├─ 内联 status / role=alert；面板内联（非 modal）
│  │   三组已选（可见 / 无法核对或 ready 找不到 / 草稿新增找不到）；目录 loading/失败/无服务/provider failures/空
│  │   [刷新模型目录] … 已保存 N 个（含 m 个无效配置）· 已选 n 个 … [保存][取消]
│  │   冲突/回读不一致：最新已保存、差异四态、[采用最新值][保留我的选择][取消]
│  ├─ 恢复默认（子节唯一；确认/首步失败/第二步失败/仅关失败；不改运行位置）
│  │   ★ 面板关闭时也必须可用（除 busy；仅面板打开且改勾选才禁用）；子节 reset 仍与字段 reset 同名（L11）
│  └─ [保存失败，请重试。]（写失败 / mutate false 且刷新后 revision 未变且已保存集合一致）
│     [保存结果未确认；请刷新状态核对。]+[刷新状态]（写成功回读失败）
└─ 兼容旧版脚注
```

```text
curator skip 显示链（v19 要求 → 源码落点）
auto tick → svc.run() → run().llm={status:'skipped',code:'MODEL_WHITELIST',message} + run().message=message
         → run.ts 写 report(llm,message 在 artifact) + state.reportRunId
         → routes curator.view：base=status()；base.reportRunId 非空→report(base.reportRunId)
         → CuratorViewData.llm（安全子集）→ normalizeCurator → Curator.tsx“上次结果”优先 llm.message
手动 CLI /evolution curator run → run().message → curatorResult → formatResult 优先 message → 输出 skip 句
手动工作台 立即整理 → routes curator.run（serviceResult 保留整个 run 结果）→ normalizeCuratorRun 保留 message
         → ResultCard：当前不渲染 result.message（Curator.tsx:45-71）→ 必须新增可见 message 行（G0-11 断言 DOM）
curator report → svc.report() 返回 {runId,artifactId,resultRef,report} → 当前 formatResult 走 JSON，llm.message 被埋入
         → 必须显式输出白话 message（顶层 message 或 formatResult 识别 report.llm.message）；G0-11 断言“不再只靠展开 JSON”
condense / 自动整理 deny → 同一 10 条 op×reason；不调模型/不写；诊断 plain 同句
```

---

## 五、实锤 / 需验证

### 5.1 本轮实锤（规范对规范、规范对源码）

1. 两文件 SHA-256 与派发值一致；259/214 行全文读完。
2. `SettingsField.tsx:54,64,71` 字段 reset 文案确为 `恢复默认`；`settings-ops.ts:27-38` 确为 `unset`；v19/COPY 已把字段级 `恢复默认` 与运行位置 `恢复已保存值` 分开，且坏名单修复态允许 reset 的句子两文一致。
3. rc5 `config-form.ts:134-138`：`!response.ok` 先 `await recover(generation)` 再 `return false`；`recover` 调 `mirror.load()`（`:151-155`）。v19 M2 的“false→刷新→比 revision/已保存集合→冲突或保存失败”可实现；非冲突失败不再显示成冲突。
4. `param-copy.ts` 中 `reviewNotice` 的中文 label 为 `结果通知`；`aux-delivery.ts:54-60` 仅 `reviewNoticeAllowed` 时注入通知；COPY:33 新 hint 与源码相符；两文已无 `后台完成`/旧绝对括注。
5. `curator`：`service.ts:286-322` `#nominate` 直接在 try 内 `model.complete`；`:379-390` 在 `run()` 里组装 `llm`；`:414` 固定计数句 `message`；`run.ts:244/251-253` 写 `llm`、lastSummary、reportRunId；`report.ts:100` 的 `llm` union 无 skipped/message（v19 要加）；`service.ts:268-282` `report(runId?)` 已支持；`commands.ts:142-151` `formatResult` 先 `message`、`curatorResult` 用它，`curator run` 只要 `run().message` 改写即可显示；`commands.ts:310` `curator report` 走 `formatResult(await svc.report(args[1]))`，现会输出 JSON（见 3.3 实现注意）；`Curator.tsx:45-71` ResultCard 现不显示 `result.message`，`:127-132` “上次结果”现仅 `plainCuratorSummary(data.lastSummary)`；`routes.ts:378-393` 现 `curator.view` 仅 `{status,suppressed}`。
6. `review.turnEnd`：`service.ts:334-410` 仅 `completed` 产 plan；`shouldCompletionReview` 要求 `reasonKind==='completed'`；非 completed 只做 debt/state 记账。更多说明“只在前台触发自动复核”用户可见成立。
7. `Curator.tsx` 的“上次结果”是 `plainCuratorSummary(data.lastSummary)`；若 `llm.message` 优先，需 `normalizeCurator` 透传顶层 `llm/reportDegraded`，且 `reportDegraded` 时显示失败句；v19:128/COPY:141 已写。
8. 10 条 op×reason、readError/0b/1–6、恢复默认各成功/失败句、空草稿/冻结/冲突/回读/反馈/报告句在 v19 与 COPY 中可检索且语义一致（除 L2/L4 备注）。
9. `release` 句 v19:234/239 与 COPY:211-214 对齐；真实提供方硬门/豁免写入发布记录/mock 不替代/同 tag/registry fresh 新版本/不混 0.78/三层验收/G0 回写/桌面与 8 语未验声明均在。
10. v19:43「发布门槛 §1.4」与 §5/COPY §8 不一致；v19:259 版本注记仍写 v17（L12）。

### 5.2 需验证（实现后 / G0）

- 全部 G0-1..15 未真机；尤其：M1 面板关闭/打开 × 正常/坏名单/modeOn=null 的 reset 可用性；M2 真冲突/非冲突宿主拒绝/传输失败三路注入及文案/按钮；M3 8 语新 hint；`curator report` 白话输出路径；ResultCard 可见 skip message；auto tick 后 `curator.view.llm.message`；condense 真机 skip/不写回；reportDegraded 三态；反馈/报告局部降级；readError+degraded 同真；inactive 旧缓存带旧读错；坏 review.last；390 de/ru 长名单断行；重名快照；empty-list×unknown；G0-10 真 AST。
- 未经本轮真机/截图验证：8 语母语、390/800、暗色、读屏、桌面端、至少一次真实提供方（名单内强/名单外弱）；`curator report` 现有输出实际形态；rc5 `ConfigForm` 刷新后 `revision` 取值路径在 review 行上的真实行为（`draftRevision` 从 config snapshot 还是 view 取，v19 未写死）。

---

## 六、必须修清单（进入实现前）

**阻塞（中）：**

1. **M1**：收口 `dirty` / `selectionChanged` / `panelOpen` 与 `draft` 关闭态定义；`恢复默认` 禁用改为 **仅 busy 或 selectionChanged**（面板关闭时正常/坏名单/modeOn=null 均可用；面板打开仅坏条目时可用；改勾选才禁用+提示）；删除「dirty 仅控制保存可用性/折叠守卫」与 142/162 的矛盾；G0-7 加六条对应断言（见 M1 修正④）。

**建议本轮或实现前顺手清（不阻塞，按影响排序）：** L8（G0-7/11/15 注入与 runbook）→ L2（`{m}`/计数行）→ L1（重名）→ L3（readError 下一步/英文模板）→ L4（配置异常/无效）→ L5（inactive 旧缓存旧读错）→ L6（坏 review.last 口径）→ L7（主路径 curator 半句）→ L9（长名单 390 断行）→ L10（modeOn null 流程）→ L11（子节 reset aria-label）→ L12（版本注记/§1.4 引用/dirty 句）。
另请实现/复核时落实 3.3 两点：ResultCard 显示可见 skip message；`curator report` 顶层白话输出 message（否则仅 JSON 中可见，违背 COPY:195“不再只靠展开 JSON”）。

---

## 七、跨透镜观察（不计入本透镜裁决，请协议/架构评审确认）

- **v19:110 与 v19:224/225 自相矛盾**：110 写「`curator.view` 调用 `report()` 的 try/catch 移入 `platform/view-degrade.ts` 以控 `routes.ts` 行数」；224/225 写「`view-degrade.ts` 17–20（仅 feedbackViewOf 12 行迁入+try/catch+degraded；routes 内联 report 四态，routes 净 −4）」「platform 净增：… + view-degrade 17–20（只 feedbackViewOf 12 迁入+try/catch；routes 内联 report 四态…）」。两处对 report 四态落点（view-degrade vs routes 内联）相反，且 routes 净 −4 依赖内联；这是规范矛盾而非单纯预算估计，请协议/架构透镜定稿（并重算 routes 590 + 净增、view-degrade 17–20 是否仍包 report 逻辑）。
- 其余我未核：TurnFeedEvent/pipeline、prepend、ALS、rows/platform 预算与 AST、`runs` 等架构/协议面；不在本报告背书范围。

**结论：v19 产品/语义/发布/UX 未通过；`changes-required`（0 高 / 1 中 / 12 低）。** 中项 M1 是上一轮 M1 同一路径的谓词残余，小改即可闭合；M2/M3 与其余主干已真修，未发现新的高严重度、范围失控或屎山化倾向。修掉 M1 并同步 G0-7 后可只针对 M1 与低项复核，不必重开大改。
