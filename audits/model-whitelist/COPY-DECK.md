# 模型白名单模式 · 中文文案定稿与 8 语清单（v31 配套）

> 唯一中文母稿。实现前先改本文件再写代码；代码里的 `t('中文')` 与动态映射 key 必须逐条出现在本文件并补齐 8 语。**内部词（aux、inject、memory、skill_manage、review 行、治理模型、确定性规则）只可出现在本文件的“实现备注”，不得出现在用户可见文案**。

## 1. 约定

- 用户可见名称：`会话回顾`、`白名单模式`、`白名单模型`、`插件内辅助`（reviewMode aux 值标签）、`当前会话（调试）`（inject 标签）、`自动复核`（全篇统一；不用「自动整理」指本功能——「自动整理」只指 curator）。`启用自动复核` 替代现有「启用自动检查」。
- 承诺口径：一律 **「名单外模型尝试通过插件工具改技能或记忆会被拒绝」**（不写“模型完全不能改”“写入会被拒绝”无主语绝对句）；模式关闭时不下“会被拒绝”判断。
- 「前台会话」解释：**「正在和你对话的这层会话，不含子代理和后台任务」**（区别于运行位置「当前会话（调试）」）；更多说明/文档使用。
- 主路径短（主路径含：开白名单→配名单→保存→运行位置保持/改插件内辅助→自动/手动整理与 condense 的模型步骤被核对；详细边界放折叠）；长规则/边界放折叠「更多说明」；`role=alert` 用于阻止/错误，`role=status` 用于提示/成功；成功提示在 Section 内联。
- 下文行内代码 `…` 即 key；中文逐字一致；7 语按现有 catalog 行式补齐。`i18n.test` 只扫 `t('字面量')`；**动态 key（AREA_PLAIN、plainReason、toolText、tool action、工具错误 reason、curator skipped、面板组/目录状态、reviewHeadline 状态）必须由静态 key 清单测试单独覆盖**（v6 新增）**。

## 2. 设置页 · 会话回顾卡 · 白名单子节

### 2.1 结构（review 卡 8 字段之后、兼容旧版脚注之前；卡级 `ModelWhitelistSection`）

- `<section role="group" aria-labelledby=headingId>`；`<h4 id=headingId>只允许指定模型自动复核（白名单模式）</h4>`。
- 子节说明（`aria-describedby`）：`开启后，只有下面选中的模型能自动复核（总结技能、保存记忆）；名单外模型尝试通过插件工具改技能或记忆会被拒绝，也不会自动触发总结或保存。`
- 折叠「更多说明」：
  `判断按每一轮实际使用的模型：一轮里出现过名单外的模型，本轮不会自动复核。名单内轮次触发后，由该轮最后使用的模型执行；之后切换模型，已经开始的复核仍按原模型运行。只在前台会话里触发自动复核——正在和你对话的这层会话，不含子代理和后台任务。查看和搜索技能、读取记忆视图不受限，仍计入使用统计。自动复核沿用现有范围：只在当前设置下本来就会自动复核的会话中触发；不符合这个范围的会话不会触发，也不会记白名单跳过诊断。合并命令、其他不经模型的用户操作、等待你确认的待处理事项不受影响；自动整理（自动 tick、手动整理 /evolution curator run、工作台立即整理）和手动压缩技能（/evolution condense）里凡是用模型挑选或改写的步骤，都会核对负责挑选或改写的模型，不在名单只跳过该模型步骤（不靠模型的规则照常运行）；/evolution curator nominate 与 --deep/learn 的模型步骤不在本门控范围。反馈、置顶/取消置顶属于写操作，同样受白名单限制。手动复核由当前模型执行，若模型不在名单内，它通过插件工具写入技能或记忆的操作仍会被拒绝。通过命令行、脚本、run_code 或文件工具直接改磁盘上的技能/记忆文件、改数据库，或者外部同步导入，不在本拦截范围。`
- 字段顺序：`白名单模式` 开关 → `白名单模型` 字段行；字段级按钮保持现有 `恢复默认`（unset 到默认）；`恢复已保存值` 只是运行位置草稿丢弃动作，两者不得混用。

### 2.2 字段标签 / hint / 状态（`reviewEnabled` label 改 `启用自动复核`）

| key | 说明/文案 |
|---|---|
| `白名单模式` | 开关 label；值 `已开启`/`已关闭` |
| `默认关闭。开启后只有名单里的模型能自动复核（总结技能、保存记忆）；名单外模型尝试通过插件工具改技能或记忆会被拒绝。只支持「插件内辅助」。` | 开关 hint |
| `白名单模型` | label |
| `白名单模式下生效。可多选；没选任何模型不能开启白名单模式。已保存但当前目录里找不到的模型会保留，以后用到仍按名单放行。` | 列表 hint |
| `启用自动复核` | `reviewEnabled` label（替代「启用自动检查」） |
| `启用后按检查间隔或完成时的最少工具调用自动复核；关闭后不会自动总结技能或保存记忆（自动整理另由整理设置控制）。` | `reviewEnabled` hint（新） |
| `运行位置` | `reviewMode` label；选项「插件内辅助」「当前会话（调试）」；hint `默认在插件内辅助运行（复核过程不写进当前对话；结果通知受「结果通知」设置控制）；当前会话（调试）会把复核写进当前对话，通常只用于排查问题。白名单模式只支持「插件内辅助」。` |
| `未选择模型` | 摘要空态 |
| `已选 {n} 个` | 摘要计数；chips 最多前 3 个名称，其余 `还有 {m} 个`（m=合法模型数-3（不含无效配置），m>0 时显示）；**不用“等 N 个”**；`min-width:0;overflow-wrap:anywhere`，390 不溢出 |
| `已选 {n} 个 · 白名单模式关闭，暂不生效` | 模式关闭、合法名单摘要 |
| `选择模型` / `刷新模型目录` / `刷新状态` / `保存` / `保存中…` / `取消` / `重试` / `恢复已保存值` | 按钮（`刷新模型目录` 只刷目录；`刷新状态` 刷新 config/view 回读） |
| `当前效果：仅这 {n} 个模型能自动复核；名单外模型尝试通过插件工具改技能/记忆会被拒绝。` | 模式开+enabled+aux+state=on |
| `自动复核已停用；白名单模式仍会拒绝名单外模型通过插件工具写技能或记忆。` | 模式开+`reviewEnabled=false`（优先于 inject） |
| `模型白名单配置无效：自动复核不会运行，模型通过插件工具写入也会被拒绝` | 复核页优先级 1b（坏名单；不谎称“已开启”；Section 用下方 §2.2 长句+修复动作）；非布尔 mode 用 `模型白名单模式配置异常`（同坏名单不运行/拒绝语义） |
| `白名单模式已开启 · 模型白名单为空：自动复核不会运行，模型通过插件工具写入也会被拒绝` | 复核页优先级 2 |
| `白名单模式仅支持「插件内辅助」，当前运行位置不是「插件内辅助」，自动复核不会运行；名单外模型通过插件工具写技能或记忆仍会被拒绝。` | 模式开+enabled+inject（手工配置） |
| `改为插件内辅助` / `已改为「插件内辅助」。` / `修改失败，请重试。` | inject 警告按钮/反馈 |
| `无法读取模型白名单配置：自动复核不会运行，模型通过插件工具写入也会被拒绝。请重试或检查配置。` + `重试` | `readError` 终态：Section **隐藏**开关/摘要/选择模型/保存/恢复默认；只可重试；ReviewPage 短路只显示本条+重试（不显示统计/空态）；不写 []/不清空 |
| `复核视图暂不可用：无法确认自动复核状态；模型通过插件工具写技能或记忆仍按白名单配置执行。请重试。` + `重试` | `degraded`（settings/analyze 等读失败但白名单键可读）：ReviewPage/Section 同 readError 短路，隐藏开关/字段，只重试；不合成 enabled=false/不显示停用/空态 |
| `无法读取模型白名单配置，不能保存修改；已保存的内容没有被改动。可以重试，或关闭面板（不保存）。` | 面板已打开后遇 **readError**：冻结勾选/保存/恢复默认/开关/运行位置，只允许关闭/取消（不写）或重试（旁注 `重试会重新读取配置并丢弃未保存的修改。`）；重试成功即关面板并丢弃草稿，提示 `已重新读取配置；未保存的修改已丢弃。` |
| `无法读取复核状态，不能保存修改；已保存的内容没有被改动。可以重试，或关闭面板（不保存）。` | 面板已打开后遇 **degraded** 或 **viewStatus=error**：同冻结/关闭/重试；重试按钮旁提示 `重试会重新读取配置并丢弃未保存的修改。`；重试成功同上；refreshing 中显示 `正在读取白名单状态…` 禁全部控件 |
| `模型白名单配置无效：自动复核不会运行，模型通过插件工具写入也会被拒绝。可以打开选择模型重新保存，或恢复默认。` | modeOn===true + on-invalid（非 readError；开关显示开、点击可关）；按钮 `打开选择模型`/`恢复默认` |
| `无法读取复核状态，暂时不能修改会话回顾设置。` | `viewStatus!=='inactive' && (readError/degraded/viewStatus=error/loading)` 时 review 卡既有 8 字段（含运行位置/启用自动复核）禁用/阻止**保存与每字段 `恢复默认`**；**inactive 不冻结**（resetFieldAction 同步拦截；运行位置另提示 `无法读取复核状态，暂时不能修改运行位置。`）；不写配置 |
| `模型白名单模式配置异常：自动复核不会运行，模型通过插件工具写入也会被拒绝。请恢复默认（关闭白名单模式）后重新配置；也可以先打开选择模型核对名单。` | modeOn===null（非布尔 mode；开关/字段隐藏；保留 `打开选择模型` 与 `恢复默认`）；空名单时恢复默认=仅关模式（不 unset）；非空/坏名单=关闭并清空；仅恢复默认能写 false；保存名单后提示 `已保存。白名单模式配置仍异常，请使用恢复默认后重新配置。` |
| `白名单模式已开启，但模型白名单为空：自动复核不会运行，模型通过插件工具写入也会被拒绝。` | 模式开+on-empty；按钮 `打开选择模型` |
| `白名单模式已关闭。模型白名单配置无效，开启前请打开选择模型重新保存。` | 模式关+invalidCount>0（中性，不声称拒绝/生效） |
| `已关闭白名单模式；已保存的模型名单保留；运行位置保持当前值。` / `已开启白名单模式。` / `已保存。` | 内联成功（关闭成功句：design/COPY 逐字一致） |
| `先保存或取消模型选择，再恢复默认。` | 仅 **`selectionChanged = panelOpen && !sameRouteSet(draft, savedValid=whitelistView.models)`**（面板打开且改了勾选）时恢复默认禁用；**面板关闭、坏名单修复态（invalidCount>0 且 draft===savedValid）、modeOn null 均允许恢复默认；空名单恢复/关闭×panelOpen：modeOn true/null 走关闭确认、modeOn false 禁用+`没有可清空的模型。`；refreshing/busy 冻结 reset**；busy 用 `正在保存，请稍候。` |
| `关闭白名单模式并清空模型白名单？` / `关闭并清空` / `取消` | 模式开时恢复默认确认；默认焦点 `取消` |
| `清空模型白名单？` / `清空` / `取消` | 模式关且名单非空确认；默认焦点 `取消` |
| `关闭白名单模式？` / `关闭` / `取消` | 空名单恢复/关闭（count===0 且 invalidCount===0；与 panelOpen 无关，面板打开空草稿同）：恢复默认=仅关模式；默认焦点 `取消`，Esc 关闭确认回按钮；**点保存仍走空草稿拦截 `至少保留一个模型；或先关闭白名单模式。`，两条路径不混** |
| `恢复默认（关闭白名单模式）？` / `恢复默认` / `取消` | modeOn===null 且 count===0 且 invalidCount===0：只 `set mode=false`（不 unset list）；成功 `已关闭白名单模式。`；modeOn null 但名单非空/有坏值仍走关闭并清空 |
| `没有可清空的模型。` | 仅 mode off 且 count===0 且 invalidCount===0（与 panelOpen 无关）：恢复默认按钮禁用旁注；开启中保存空草稿仍走 `至少保留一个模型；或先关闭白名单模式。` |
| `关闭白名单模式失败，未清空模型白名单。请重试。` | 恢复默认第一步失败（无变化） |
| `关闭白名单模式失败，请重试。` | 空名单恢复/关闭仅关模式失败（无变化）；**modeOn null 且空名单仅关模式失败同句**（不说“未清空”） |
| `清空模型白名单失败，请重试。` | 模式关恢复默认 unset 失败（名单保留） |
| `保存失败，请重试。` | **写调用失败**：保面板/草稿、`role=alert`、可重试 |
| `保存结果未确认；请刷新状态核对。` + `刷新状态` | **写成功但回读失败**：保存禁用、不盲重试；保留草稿/面板、`role=alert`；点 `刷新状态`：一致→关面板/清草稿/`已保存。`；不一致→`已确认与当前选择不一致，请查看最新值后保存。` + `最新已保存：{savedNames}` + 差异只渲染非空段（`差异：草稿新增 {draftOnly}` / `差异：草稿移除 {savedOnly}` / 两侧 / `与当前选择无差异`）+ 动作提示定稿：`采用最新值`——两侧 `将丢弃当前未保存的新增 {draftOnly}，并恢复已移除的 {savedOnly}。`；仅新增 `将丢弃当前未保存的新增 {draftOnly}。`；仅移除 `将恢复已移除的 {savedOnly}。`；无差异不弹提示。`保留我的选择`——最新非空 `保存后将用当前选择覆盖最新已保存的 {savedNamesFull}。`；最新为空 `保存后将用当前选择覆盖最新已保存的名单。`（若 modeOn true 且 draft 空按空草稿拦截）（选择前保存禁用；刷新 revision/view）；刷新失败→`刷新失败，请重试。` |
| `放弃修复无效的模型名单？` / `放弃修复` / `继续编辑` | 仅坏条目 dirty（勾选无变化）时取消/Esc 二次确认；默认焦点继续编辑 |
| `已关闭白名单模式，但清空模型白名单失败；请重试。` | 第二步失败（mode off，名单保留） |
| `已清空模型白名单。` / `已关闭白名单模式并清空模型白名单。` / `已关闭白名单模式。` | 重置成功（对应三种路径） |
| `先保存或取消模型选择，再切换白名单模式。` / `先保存或取消运行位置选择，再切换白名单模式。` | dirty 时开关提示 |
| `先保存或取消模型选择，再修改运行位置。` | 面板 dirty 时改运行位置提示 |
| `正在保存，请稍候。` | busy 时提示 |

### 2.3 选择模型面板

- 容器 `role="group" aria-label="选择白名单模型"`；触发 `aria-expanded`/`aria-controls`；`已选 N` `aria-live=polite`；内联（非 modal）；标题 `选择白名单模型` + `刷新模型目录`；不搜索/不全选/不清空全部；原生 checkbox+label，整行 ≥44px；长名/id 断行不截 id；`max-height:min(60vh,360px)` 内滚、底部固定；Esc 保存中不响应，关闭后焦点回按钮；无焦点陷阱；保存中 `aria-busy`。
- 已选三组（不混标“已保存”）：
  1. 已选且目录可见（provider 在 groups）。
  2. 已保存但当前无法核对/不在目录（仅失败/无服务/provider failures/ready 找不到时进入）：
     - `暂时无法核对`（整体失败/无服务/provider 在 failures；保留可取消）
     - `已保存但当前目录里找不到（{n}）` + `会保留；以后用到仍按名单放行。不想保留就取消勾选后保存。`
  3. `草稿中新增但当前目录里找不到（{n}）` + `这些是本次新选、还没保存的模型；目录恢复后可能显示。可以取消勾选，或先保留。`
- 目录状态：
  - `正在读取模型目录…`（已保存项按 ids 正常显示，**不标**“暂时无法核对/不可用”；加载中不算第 2 组）
  - `模型目录读取失败，暂时无法核对已保存的模型。已保存的模型不会丢失；可以重试。`（整体失败时**目录状态/候选区**只显示本条+重试；**已保存条目分组仍显示、可取消勾选**，保存仍可用（保存已保存集合/规范化修复/取消移除；绝不清空）；**不**显示空 groups/“请先配置提供方”）
  - `当前版本读不到模型目录，暂时不能在这里选择模型；已保存的不会丢失。`
  - `这个提供方的模型目录读取失败，暂时不能从这里新增；已保存的仍保留。`（provider failures；其已保存项进第 2 组）
  - 有 failures 且 groups 空：先显示 failures 汇总，再 `暂时没有可新增的模型；已保存的仍保留。`（不显示“没有可选模型”误诊）
  - 无 failures 且 groups 空：`当前没有可选的模型。请先在 DSH 里配置可用的模型提供方，再回来刷新。`
  - `已选 {n}`（draft 总数；`savedCount` 另计：`savedCount=count+invalidCount`；面板显示 `已保存 {savedCount} 个（含 {invalidCount} 个无效配置） · 已选 {n} 个` 当 invalidCount>0）
- 保存/失败/冲突/折叠：
  - `保存` 无改动且无坏条目时禁用；`保存中…` 时面板/Section 开关/运行位置/折叠/恢复默认/取消/Esc 全冻结。
  - `设置已被其他改动更新，请查看最新值后再保存。`（冲突：保草稿、刷新最新 revision/view；显示 `最新已保存：{savedNames}`（前 3+`还有 {m} 个`；空 `未选择模型`；`invalidCount>0` 追加 `另有 {invalidCount} 个无效配置`）+ 差异只渲染非空段（仅新增/仅移除/两侧/`与当前选择无差异`）+ `已保存 {savedCount} 个（含 {invalidCount} 个无效配置） · 已选 {n} 个`（savedCount=count+invalidCount；无效 0 省略括号）；**选择前保存禁用**；`采用最新值` 提示定稿：两侧 `将丢弃当前未保存的新增 {draftOnly}，并恢复已移除的 {savedOnly}。`；仅新增 `将丢弃当前未保存的新增 {draftOnly}。`；仅移除 `将恢复已移除的 {savedOnly}。`；无差异不弹提示（draft=最新 models/revision=最新，按 §3.5 复检）；`保留我的选择`：最新非空 `保存后将用当前选择覆盖最新已保存的 {savedNamesFull}。`；最新为空 `保存后将用当前选择覆盖最新已保存的名单。`（保 draft/最新 revision/保存启用；modeOn true 且 draft 空按空草稿拦截）；`取消`；若最新 reviewMode 变 inject/名单空/readError/degraded 按 §3.5 提示不覆盖）
  - `保存失败，请重试。`（**写调用失败，或 `mutate` 返回 false 但刷新后 revision 未变且已保存集合一致**：保面板/草稿、`role=alert`）；`mutate` 返回 false 且刷新后 revision 不同或已保存集合不同→冲突句（见上）；reject/传输失败→保存失败句；`保存结果未确认；请刷新状态核对。`（**写成功但回读失败**：保存禁用、不盲重试，配 `刷新状态`）；刷新结果三句：`已保存。` / `已确认与当前选择不一致，请查看最新值后保存。` / `刷新失败，请重试。`；`最新已保存：{savedNames}`（显示名/ids，前 3 + `还有 {m} 个`，m=合法模型数−3（不含无效配置）；空 `未选择模型`；`invalidCount>0` 追加 `另有 {invalidCount} 个无效配置`）；差异**只渲染非空段**：`差异：草稿新增 {draftOnly}` / `差异：草稿移除 {savedOnly}` / 两侧 / `与当前选择无差异`；`采用最新值`（按存在侧提示丢弃新增/恢复移除）/`保留我的选择`（提示覆盖最新已保存；modeOn true 且 draft 空拦截）/`取消`；**选择前保存禁用**；面板显示 `已保存 {savedCount} 个（含 {invalidCount} 个无效配置） · 已选 {n} 个`（savedCount=count+invalidCount；invalidCount=0 时省略括号）
  - `选择模型面板还有未保存的修改`（折叠阻止）
  - `放弃未保存的模型选择修改？` / `放弃修改` / `继续编辑`（Esc/取消 dirty 二次确认；默认焦点 `继续编辑`；Esc 关确认回面板；放弃后焦点回 `选择模型`）
  - 坏条目修复：`invalidCount>0` 时即使勾选未变也可保存规范化；不静默丢原值。

### 2.4 校验与阻止（启用只用 `enable`，不看 state）

| 触发 | 文案/动作 |
|---|---|
| `modeOn===true`（state on/on-empty/on-invalid，raw mode 确为 true）且点开关（关闭） | **直接关闭** `set mode=false`：不查 enable/名单/inject；仅 busy/refreshing 阻止；dirty 面板也不阻止关闭（只写 mode=false，不动名单/草稿/运行位置）；成功 `已关闭白名单模式；已保存的模型名单保留；运行位置保持当前值。` |
| `modeOn===null`（非布尔 mode） | **隐藏开关/字段**；不谎称开/关、不写 false；显示 invalid 文案+打开选择模型修复 |
| `readError`/`degraded`/`modeOn===null` | **隐藏**开关/字段（modeOn===null 保留 `打开选择模型` 与 `恢复默认` 修复入口；readError/degraded 只重试/关闭面板）；Section 只显示对应文案+动作；不判断开/关方向；不写 []/false（modeOn null 仅经 `恢复默认` 写 false+unset） |
| 开关写失败（开/关） | **不乐观切换**；回弹到真实 modeOn；开失败 alert `开启白名单模式失败，请重试。`；关失败 alert `关闭白名单模式失败，请重试。`；刷新 snapshot/view；G0-7 注入两方向 |
| 开启时 `enable.reason==='read-error'` | 开关回弹；alert `无法读取模型白名单配置，暂时不能开启；请重试或检查配置。`；不展开修复面板 |
| `enable.reason==='invalid'` | 开关回弹；alert `模型白名单配置无效，请先打开选择模型重新保存，再开启。`；展开面板 |
| `enable.reason==='empty'` | 开关回弹；alert `先选择至少一个模型，再开启白名单模式。`；展开面板 |
| `state==='off'` 且 `enable.ok` 且生效运行位置=inject | 开关回弹；alert `白名单模式只支持「插件内辅助」。请先把运行位置改为「插件内辅助」。`；不自动改 |
| `enable.ok` 且 off+合法非空（aux） | **允许 `set mode=true`**（成功 `已开启白名单模式。`；失败回弹+错误） |
| 白名单开启时保存运行位置=inject | 阻止保存；**清除运行位置草稿**（控件回到实际存储值）；alert `白名单模式只支持「插件内辅助」。请先关闭白名单模式，再改运行位置。` |
| 白名单开启中保存空草稿（含 invalidCount>0 但合法子集清空） | 阻止、不调用 mutate；alert `至少保留一个模型；或先关闭白名单模式。`；保草稿/面板；`保留我的选择` 同样拦截；modeOn=false 可存空 |
| 面板打开且有改动 / reviewModeDraft / busy / refreshing | **`dirty = panelOpen && (selectionChanged || invalidCount>0)`；面板关闭 dirty=false；`selectionChanged = panelOpen && !sameRouteSet(draft, savedValid)`（routeKey **集合**比较，忽略顺序/重复/数组引用；savedValid=whitelistView.models）**；**开关 on→off 仅 busy/refreshing 阻止、dirty 可关**；**off→on 在 `refreshing || busy || reviewModeDraft === true || dirty` 时阻止（与面板是否打开无关；`reviewModeDraft` 为 boolean，不写 `!== undefined`）**；运行位置/折叠在 refreshing/busy 或 panelOpen dirty 时阻止；**reset 仅 busy/refreshing 或 selectionChanged 禁（面板关闭/修复态可用）**；busy 用 `正在保存，请稍候。` |
| 只读/unavailable | Section 全禁用 + 既有说明；不显示假开关 |
| 旧宿主无 `whitelist` 字段 | 不渲染 note/Section（同版发布保证存在） |

### 2.5 运行位置闭环/术语

- `reviewEnabled` label `启用自动复核`；hint 见 §2.2；8 语同步；旧「启用自动检查」废弃。
- 白名单开启时控件如实显示实际存储值；`saveReviewModeAction` 被拒即清草稿回显；`reviewModeDraft = drafts['reviewMode'] !== undefined && drafts['reviewMode'] !== whitelistView.reviewMode`（同一次 review view 的存储值）；等值清 draft；存在时提供 `恢复已保存值`；面板 dirty 改运行位置提示 `先保存或取消模型选择，再修改运行位置。`；busy `正在保存，请稍候。`；不改存储直到保存。
- 手工 inject+白名单：显示 inject+警告+`改为插件内辅助`；关闭白名单不改运行位置。

## 3. 复核页（ReviewPage）：`reviewHeadline({enabled, whitelist})` 共用优先级，按 surface 取行

`headNote`/detail 与 Section 共用同一优先级；无 `whitelist` 字段（旧宿主）→ 保持现有 `enabled` 文案：

| 优先级 | 条件 | 文案 |
|---|---|---|
| 0 | `whitelist.readError===true` | `无法读取模型白名单配置：自动复核不会运行，模型通过插件工具写入也会被拒绝。请重试或检查配置。`（ReviewPage 短路只显示本条+重试，不显示统计/空态；Section 隐藏开关/摘要/选择/保存/恢复默认；面板已开按 §2.2 冻结） |
| 0b | `whitelist.degraded===true` 且非 readError | `复核视图暂不可用：无法确认自动复核状态；模型通过插件工具写技能或记忆仍按白名单配置执行。请重试。`（ReviewPage/Section 同短路/隐藏；不合成 enabled=false/停用/空态；不断言“配置读取失败”——settings 可能可读/自动复核仍在运行） |
| 1a | `modeOn===null`（非布尔 mode；非 readError） | `模型白名单模式配置异常：自动复核不会运行，模型通过插件工具写入也会被拒绝`（Section/ReviewPage 用此句；诊断/tool reason 仍 `config-invalid`/`配置无效`（含非布尔，detail 可带 modeOn）；不谎称已开启） |
| 1b | `state==='on-invalid'` 且 modeOn true/false（坏名单；非 readError） | `模型白名单配置无效：自动复核不会运行，模型通过插件工具写入也会被拒绝` |
| 2 | `state==='on-empty'` | `白名单模式已开启 · 模型白名单为空：自动复核不会运行，模型通过插件工具写入也会被拒绝` |
| 3 | `enabled===false` 且 state ∈ on/on-empty/on-invalid（非 readError） | `自动复核已停用 · 白名单模式仍会拒绝名单外模型通过插件工具写技能或记忆` |
| 4 | `state==='on'` 且 `reviewMode==='inject'` | `白名单模式仅支持「插件内辅助」 · 自动复核不会运行；名单外模型通过插件工具写技能或记忆仍会被拒绝` |
| 5 | `state==='on'` 正常 | `自动复核已开启 · 仅白名单模型（{n} 个）` |
| 6 | `state==='off'` | 现有 `自动复核已开启/已停用` 不变；不显示白名单状态 |

**inactive 态**：review 服务未提供（`SERVICE_UNAVAILABLE`）或路由未注册（unmounted/notFound：runtime 行关闭/attach-failed）→**不渲染 Section/Note、不显示错误句、忽略旧缓存里的 0/0b（不渲染白名单状态）、不禁用/不冻结既有 8 字段、保存/reset 不弹假 alert**；ReviewPage 保持既有不可用态（有旧缓存时=旧内容+刷新失败提示，不清空/不换 FailureBlock；不新增白名单错误句）；仅 active 但 `view()`/payload 失败→degraded，查询层失败→error；G0-7/G0-9 对照 row-inactive（服务不可用）、runtime-row-inactive/attach-failed（路由未注册）、active-but-error。

**Section/ReviewPage viewStatus**：**Section 的 loading 才显示 `正在读取白名单状态…`；ReviewPage 首载沿用既有 LoadingBlock、刷新中不整页换成白名单加载句；readError/degraded 短路只对 fresh 成功载荷**；loading→`正在读取白名单状态…`（不显示假开关/旧值，暂禁开关/字段）；**error ⇔ 本次刷新没有新的成功载荷（首载失败或 refreshFailure；缓存旧 payload 的 readError/degraded 不参与判定）**→固定 `无法读取复核状态，请重试。` + `重试`（Section 隐藏自身开关/字段；ReviewPage 短路只显示本条；不把旧缓存当实时）；ready→仅 fresh 成功载荷才按 **`data.view.whitelist?.readError===true`（优先级 0）优先于 `data.view.degraded===true`（0b）** 短路；`normalizeReview(data.view, data.feedback)` 只接正常且非 readError 的 view（拆参，不依赖 TS 外层窄化）。**loading 也包含 refreshing===true（重试中）**；G0-7 四格缓存{ok,readError,degraded}×refreshFailure 全走 error 句 + refreshing 中走 loading + readError+degraded 同真走 0 + overview degraded→null。

**反馈/整理局部降级**：`反馈数据读取失败，暂时无法显示反馈信息。`（feedbackDegraded；替换“反馈 0/还没有反馈记录”假空态，`反馈`统计显示 `—` 不是 0；Section/ReviewPage 不禁用）；`上次整理结果读取失败，暂时无法显示。`（reportDegraded：仅当 `reportRunId` 非空且 `report()` 返回 null（含损坏 JSON）或抛错；**合法 JSON 缺 llm 不降级**；无 reportRunId 的首次/从未整理保持正常空态，不误报；整理页仍可用）。

**坏 review.last**：**内层 `ReviewViewOk.lastRunDegraded:true`** 当且仅当 lastRaw **非 null** 且非有效 lastRun（`[]`/`"x"`/空串/`{}`/坏 JSON；有效=对象且 `at` number）；不显示“还没有复核记录”；findings=0 替换空态句、findings>0 统计下 `role=status` 提示 `上次复核结果读取失败，暂时无法显示。`（局部，不影响白名单/降级；`上次复核` 仍 `—`）。

**离页/刷新边界**：草稿仅在 session 内存；离开设置页/刷新/关闭标签会丢失未保存草稿（不弹 beforeunload）；卡片折叠/切换、页面内导航受 dirty/busy 守卫；不使用“卸载阻止”措辞。

**复核页不展示“最近跳过/最近写入被拒绝”**（`lastSkip`/`lastDenied` 已砍）；不承诺工作台展示“最近拒绝”。排查看诊断页（带时间/白话/原文；仅本次运行期间保留，重启清空）与会话里模型收到的工具错误。

## 4. 诊断页（`AREA_PLAIN` + `plainWhitelistDiagnostic`）

- 所有白名单诊断 `detail=JSON.stringify(紧凑对象)`（record 仍只收 string）；序列化前结构化截断（`roundModels`/`whitelist`/`disallowed` 各自总长≤80、字段短；删除旧 `models` 措辞）；client `try JSON.parse`，失败回退 raw；`Diagnostics.tsx` 识别成功显示白话主行+原文 detail 折叠/次行，未知 code 原样；诊断页显式提示 `仅本次运行期间保留，重启清空。`；聚合口径不变；不新增 DTO 字段（G0 若需再升版）。
- `AREA_PLAIN` 新增并确保 8 语：`review`→`复核`、`model-whitelist`→`白名单`（`curator` 现有名保留）；动态 `t(AREA_PLAIN[key])` 每个 key 列入静态测试。
- `review.model-whitelist-skip`：detail=`JSON.stringify({reason, roundModels, whitelist, disallowed})`（截断：三字段各自总长≤80）；reason 集合含 `review-settings-error`（若白名单快照可读但 review.settings 读错）；plain `复核配置读取失败，无法确认自动复核状态`；白话 `自动复核已跳过：{plainReason}（本轮模型：{roundModels 或 “未知”}）`；plainReason：
  - `not-allowed`→`本轮使用了名单外的模型：{disallowed}。`（只列差集；外层统一 `（本轮模型：{roundModels}）`，不重复、不把名单内强模型说成名单外）；`model-unknown`→`无法确定本轮使用的模型`；`empty-list`→`模型白名单为空`；`config-invalid`→`模型白名单配置无效`；`read-error`→`模型白名单配置无法读取`；`requires-aux`→`白名单模式只支持「插件内辅助」`；`no-pinned`→`排队中的复核没有固定的执行模型`；`review-disabled`→`自动复核已停用`。（**`not-foreground` 不记诊断**，无此 key；单弱/混合/空/读错快照测试）
- `model-whitelist.tool-denied`：`模型通过插件工具写入被拒绝：{toolText}；原因：{reasonText}`；reasonText 按 detail.reason：
  - `not-allowed`→`模型 {model} 不在白名单`；`empty-list`→`模型白名单为空`；`config-invalid`→`模型白名单配置无效`；`read-error`→`模型白名单配置无法读取`；`model-unknown`→`无法确定本次调用的模型`。
  - `toolText`：`memory`→`保存/修改记忆`；`skill_manage` 写→`技能写操作（{action}）`（含 feedback/pin/unpin；缺 action→`技能写操作（未指定动作）`）；未知回退 raw。
- `curator.model-whitelist-skip`：detail=`{op:'nominate'|'condense', route?, reason}`；plain 用 §6 的 **op×reason 10 条完整句**（not-allowed/empty-list/config-invalid/read-error/route-unreadable；不再用合并句；read-error 不含“不在白名单/加入白名单”；route-unreadable 指治理路由配置读不到）。
- `model-whitelist.attach-failed`：`白名单写入保护未能启动；为避免无保护运行，相关功能未启动。请重启或查看启动错误日志。`（以抛出的 Error 由 Loader/日志呈现；局部诊断不可依赖）
- 无法解析 detail 回退原文；不显示用户内容；`models` 只显示 provider/model，截断 ~80。

## 5. 工具被拒时模型/用户看到什么（逐字模板，无省略号）

- 占位：`{savedNames}`=只读行前 3 名+`还有 {m} 个`；`{savedNamesFull}`=完整显示名/ids（动作提示用，不截断；重名以 `provider/model` 消歧）；`{draftOnly}`/`{savedOnly}`=显示名或 id；列表列表连接符按语言目录（非中文不用 `、`）；`{m}=合法模型数−3`（不含无效配置；仅 m>0 渲染）；普通坏名单 `已保存 {savedCount} 个` 追加 `（含 {invalidCount} 个无效配置）`；`<provider>/<model>`=实际模型；model 未知时写 `unknown`；`<action>`=skill_manage action；tool 后缀必带；设置路径固定 `Settings → Capability evolution (能力进化) → 会话回顾 → 白名单模式`。
- **not-allowed**：
  - memory：`[PROTECTED] Current model "<provider>/<model>" is not in the Evolution whitelist; this memory write was blocked. Open Settings → Capability evolution (能力进化) → 会话回顾 → 白名单模式 to add the model or switch to a whitelisted model; do not retry. (tool=memory, model=<model or unknown>)`
  - skill_manage：`[PROTECTED] Current model "<provider>/<model>" is not in the Evolution whitelist; this skill write (action=<action>) was blocked. Open Settings → Capability evolution (能力进化) → 会话回顾 → 白名单模式 to add the model or switch to a whitelisted model; do not retry. (tool=skill_manage, action=<action>, model=<provider>/<model>)`
- **model-unknown**：
  - memory：`[PROTECTED] Could not determine the model of this call; the Evolution whitelist mode blocked this memory write. Open Settings → Capability evolution (能力进化) → 会话回顾 → 白名单模式 to repair the configuration or switch to a whitelisted model; do not retry. (tool=memory, model=unknown)`
  - skill_manage：`[PROTECTED] Could not determine the model of this call; the Evolution whitelist mode blocked this skill write (action=<action>). Open Settings → Capability evolution (能力进化) → 会话回顾 → 白名单模式 to repair the configuration or switch to a whitelisted model; do not retry. (tool=skill_manage, action=<action>, model=unknown)`
- **empty-list**（模板统一 `model=<model or unknown>`；整值 `unknown`，不写 `unknown/unknown`）：
  - memory：`[PROTECTED] The Evolution model whitelist is empty; this memory write was blocked. Open Settings → Capability evolution (能力进化) → 会话回顾 → 白名单模式 to select at least one model; do not retry. (tool=memory, model=<model or unknown>)`
  - skill_manage：`[PROTECTED] The Evolution model whitelist is empty; this skill write (action=<action>) was blocked. Open Settings → Capability evolution (能力进化) → 会话回顾 → 白名单模式 to select at least one model; do not retry. (tool=skill_manage, action=<action>, model=<provider>/<model>)`
- **config-invalid**：
  - memory：`[PROTECTED] The Evolution model whitelist is invalid; this memory write was blocked. Open Settings → Capability evolution (能力进化) → 会话回顾 → 白名单模式 to repair it; do not retry. (tool=memory, model=<provider>/<model or unknown>)`
  - skill_manage：`[PROTECTED] The Evolution model whitelist is invalid; this skill write (action=<action>) was blocked. Open Settings → Capability evolution (能力进化) → 会话回顾 → 白名单模式 to repair it; do not retry. (tool=skill_manage, action=<action>, model=<provider>/<model or unknown>)`
- **read-error**：
  - memory：`[PROTECTED] The Evolution model whitelist configuration could not be read; this memory write was blocked. Open Settings → Capability evolution (能力进化) → 会话回顾 → 白名单模式 after checking the configuration; do not retry. (tool=memory, model=<provider>/<model or unknown>)`
  - skill_manage：`[PROTECTED] The Evolution model whitelist configuration could not be read; this skill write (action=<action>) was blocked. Open Settings → Capability evolution (能力进化) → 会话回顾 → 白名单模式 after checking the configuration; do not retry. (tool=skill_manage, action=<action>, model=<provider>/<model or unknown>)`
- 共同：`info={name:'EvolutionError', code:'PROTECTED', reason:'model-whitelist'}` durable；无省略号；skill_manage 的 `<action>` 缺失/非法时写 `action=unknown`（mem 无 action）；快照测试逐 reason×tool。
- 用户侧：不弹独立窗口/不注入会话；模型收到工具错误（**是否转述由模型决定，界面不保证**）；诊断页聚合记录（时间/区域/白话/原文；本次运行期间保留，重启清空）；复核页只显示静态状态；不显示当前会话模型。工具拒绝白话/diagnostic 统一写「模型通过插件工具写入被拒绝」。

## 6. 整理（curator）跳过文案

> **新增用户可见句（必须逐条进 8 语 catalog）：** `模型步骤已跳过（白名单限制）`（工作台 skip 但 op/reason 缺失/非法时的本地化通用句；route 缺失→`unknown`）；`已跳过模型步骤（白名单）`（“立即整理”toast 中性提示句；不显示绿色“本次整理已完成。”）。

- 自动 tick/手动 curator run/工作台 curator.run（nominate）与 condense 使用下方 **10 条 op×reason 完整句**（`route` 仅 not-allowed 句需要；read-error 不含“不在白名单/加入白名单”）：
  - nominate not-allowed：`自动整理已跳过模型挑选：负责挑选的模型（{route}）不在白名单。可把该模型加入白名单或关闭白名单模式后重试。`
  - nominate empty-list：`自动整理已跳过模型挑选：模型白名单为空。请先把模型加入白名单或关闭白名单模式后重试。`
  - nominate config-invalid：`自动整理已跳过模型挑选：模型白名单配置无效。请打开会话回顾设置修复后再试。`
  - nominate read-error：`自动整理已跳过模型挑选：无法读取模型白名单配置。请检查配置后重试。`
  - condense not-allowed：`已跳过技能改写：负责改写的模型（{route}）不在白名单；技能内容未改动，未写回。可把该模型加入白名单或关闭白名单模式后重试。`
  - condense empty-list：`已跳过技能改写：模型白名单为空；技能内容未改动，未写回。请先把模型加入白名单或关闭白名单模式后重试。`
  - condense config-invalid：`已跳过技能改写：模型白名单配置无效；技能内容未改动，未写回。请打开会话回顾设置修复后再试。`
  - condense read-error：`已跳过技能改写：无法读取模型白名单配置；技能内容未改动，未写回。请检查配置后重试。`
  - nominate route-unreadable：`自动整理已跳过模型挑选：无法读取负责挑选的模型配置。请检查配置文件中整理使用的模型设置（不在设置页）后重试。`
  - condense route-unreadable：`已跳过技能改写：无法读取负责改写的模型配置；技能内容未改动，未写回。请检查配置文件中整理使用的模型设置（不在设置页）后重试。`
  诊断 plain 用同一 reasonText + 对应 op 前缀；G0-11 逐条断言 10 组；`llm.status='skipped'`、`code='MODEL_WHITELIST'`、`llm.message` 写入 report 并改写 **`run().message`（skip 文案覆盖固定计数句；不并入 summaryOf）**；不丢确定性摘要：仅 **`report.llm?.status==='skipped'`** 时，`curator report` 与 `curator run` 统一两行——第 1 行 skip message；第 2 行 `不靠模型的规则已照常运行（{curatorSummaryText(envelope.report)}）。`，其中 **`shared/curator-summary.ts`** 导出 `summaryOf(report)`（保留旧机器串 `run: stale:N archived:N pending:N consolidated:N failed:N`，供 lastSummary 持久化/旧值兼容）、`countsOfSummary(summary)`、`curatorSummaryText(report)`（`过期 {stale} 个、归档 {archived} 个、待批 {pending} 个、合并 {consolidated} 个、失败 {failed} 个`；不用 `run:` 机器串；domain/client/commands 共用；commands 只 import shared）；`formatResult` 对 `curator run` 非 skip 输出 message、不输出 JSON；`curator report` 非 skip 输出 JSON envelope；非 skip 输出不回归；上次结果单行 `{本地化 skip 句} · {plainCuratorSummary(t,lastSummary)}`（不并入 summaryOf；`summaryOf` 不承担 skip；`plainCuratorSummary` 先保留 `first-run-deferred`→t、再 `countsOfSummary`→既有 t、否则原串回退；不把 skip message 当 lastSummary；`llm.message` 只给 CLI/report/诊断 fallback，工作台按 op/reason/route 本地化）；**ResultCard 仅 `llm.status==='skipped'` 显示本地化 skip 句（按 `llm.op/reason/route` 走 10 条 key；不直出中文 message；非 skip 不显 message）及五组（标签统一 `过期/归档/待批/合并/失败`）；`curator run`/`curator report` 在 skip 时统一两行：第 1 行 skip message，第 2 行 `不靠模型的规则已照常运行（{curatorSummaryText(envelope.report)}）。`（shared 五项中文摘要；不输出整段 JSON envelope；`formatResult` 对 `curator run` 非 skip 输出 message、不输出 JSON；`curator report` 非 skip 输出 JSON envelope）；工作台“上次结果”单行 `{本地化 skip 句} · {plainCuratorSummary(t,lastSummary)}`；390 换行**；**立即整理（`client/models/commands.ts` + `hooks.tsx` + `Curator.tsx`）：保留既有 `r.skipped`；顺序 `r.skipped`→`failed>0` 先走既有 partial/error/all-data→`r.llm?.status==='skipped'` 返回 `{status:'ok', noticeTone:'info', noticeKey:'已跳过模型步骤（白名单）', invalidate:'all-data'}`；`hooks.tsx` 不改（onSuccess 照常刷新）；`normalizeCuratorRun`/`CuratorRunResult` 保留 llm；`Curator.tsx` 三态：error→danger、info→`.evo-notice.info` 中性/`role=status`、ok→`.evo-notice.ok`；新增 `.evo-notice.info` CSS；llm 缺失不判 skip；G0-11 断言文案/非绿/ResultCard/刷新/无“本次整理已完成。”/skip+failed 优先/paused 不误判**；手动 run 不静默；G0-11 断言 DOM/白话；`curator` 报告显示为跳过而不是“模型不可用”（不是 `NEEDS_LIVE_SESSION`）；无 llm 时先报 `NEEDS_LIVE_SESSION`/`NOT_IMPLEMENTED` 而非跳过；condense 技能不存在先 `SKILL_NOT_FOUND`。
- **工作台不直出中文 `llm.message`**（实现备注：**单源通知——删 `Curator.tsx` 局部 notice state/`notice ?? commands.notice`；暂停/不再整理/恢复整理/立即整理统一写 `commands.setNotice`，渲染只读 `commands.notice`；`CommandsHandle.setNotice` 已有；三态透传 info 不折 ok；`CuratorActionCtx`/setNotice 含 info；`:136` 三态样式/role；在途重叠/已落定旧 ok/正常成功三例 G0-11**）：`Curator.tsx` 按 `llm.op/reason/route`（route 为 `provider/model` 字符串）走与诊断同一张 10 条 `t(key,{route})` 表本地化；“上次结果”**单行** `{本地化 skip 句} · {plainCuratorSummary(t,lastSummary)}`（390：`.evo-stat .evo-v.evo-text { flex:1 1 auto; min-width:0; overflow-wrap:anywhere; word-break:break-word; text-align:right }` 只作用于文本值，数字 `.evo-v` 仍 `flex:0 0 auto`/右对齐；`上次结果` 是 `.evo-stat` 直接子级 `.evo-v.evo-text`；长 skip+五项（de/ru）末段 `失败 0` 完整可见、scrollWidth 不超；无计数时只显本地化 skip 句，不拼空摘要）；ResultCard **仅 `llm.status==='skipped'`** 显本地化 skip 句（非 skip 不显 message、不重复五组）；五组标签与摘要统一 `过期/归档/待批/合并/失败`（新增 `待批` 独立 key 8 语）；`reportDegraded` 只显失败句；`llm.message` 只给 CLI/report/诊断 fallback；自动 tick 后 `CuratorViewData.llm` 在工作台可见（本地化）；`curator report` skip 两行（skip 句+`不靠模型的规则已照常运行（{curatorSummaryText(envelope.report)}）。`），非 skip 仍 JSON envelope；`curator run` skip 两行、非 skip 仍 `formatResult(value)`；`run().llm` 与 `report.llm` 同构含 op/reason/route，`normalizeCuratorRun` 保留嵌套 llm；不回归。
- 诊断白话：等于 §6 的 op×reason 完整句（10 条；nominate/condense 各自前缀 + reasonText），不再使用“不在白名单或名单无效”合并句。
- 手动 condense 被跳过：不输出改写内容（dry-run 也不调模型）、不写回；输出 condense 专用跳过文案。
- 文案 key 进 catalog 8 语与静态 key 测试。

## 7. 8 语与实施清单

1. `param-copy.ts`：新增 `modelWhitelistMode`、`modelWhitelist` label/hint；改 `reviewEnabled` label/hint（`启用自动复核`/新 hint）、`reviewMode` hint；8 语同步；旧「启用自动检查」废弃并更新测试/文档。
2. 新 catalog（`client/i18n/catalog/whitelist.ts` 或 pages 块）：逐条收录本文件 §2–§6 全部中文 key；**约 110–140 条新增（含 `待批` 独立 key 8 语、两行 CLI 第二行、本地化 skip 10 条、`过期/归档/待批/合并/失败` 词表）（§2.2 已约 60+；以实现前生成的逐条 key 清单为准并固定计数；新句：开关写失败×2、空草稿拦截、反馈/报告局部句、viewStatus/inactive、最新已保存/差异/采用最新值/保留我的选择/已保存计数、无效配置注记、`{savedNamesFull}` 等）**；每 key 8 语非空、非 zh/ja 不含中文、占位符一致；不出现“白名单名单”错字；坏名单统一「配置无效」；非布尔 Section/ReviewPage 用「模式配置异常」（诊断/tool 仍 config-invalid）；设计稿/母稿/代码逐字一致。
3. 动态 key 保护：导出常量清单（AREA_PLAIN 新值、plainReason 全集、toolText/tool action、5 个工具拒绝 reason、curator skipped、reviewHeadline 状态、面板组/目录状态、拒绝/恢复/阻止提示）并在新测试中逐 key 断言 8 语存在；不得静默回退中文。
4. 计数：`param-copy` 44→46；`i18n.test.ts:68` 44→46；`settings-save` 46 字段/7 卡/27 number/11 switch/7 select/1 modelList/4 non-live；`config-schema` 46；`PARAM_CARDS` 8 C2 `f`+2 V1 `v1`；`/evolution params` 101。
5. 8 语母语审校、390px de/ru 长词/布局截图、暗色/读屏列验收；未做不得声称通过。
6. 中文文案改动先于代码；新增 `t('中文')` 必须同步本文件+catalog+测试。

## 8. 发布验收补充

- **同版本/同 tag 同时含 host+tools+UI**（tag 内容断言；不可 host-only 发布）；**registry 新装 fresh profile** 验证，用**新版本号**（0.78.0 之后），不与 0.78.0 混装；不移动 v0.78.0。
- rc5 fresh 设置页 baseline 先过（0.78.0 未在 rc5 重跑设置页，G0-7 硬门）。
- **发布硬门**：至少一次**真实提供方**：名单内强模型轮次触发 + 名单外弱模型轮次跳过/写拒（**可判定断言**，如自动复核记录/诊断/工具错误/无落盘）；拿不到**不发布**，除非用户明确豁免；不能以 mock 充当；三层证据分开。
- 发布记录/未验证清单含：真实模型、桌面端、8 语母语、390/800、暗色、读屏、文件/shell/外部同步旁路、review 模块未激活边界、diagnostics 不持久、`--deep`/learn/job child 工具面、curator skipped/condense 真机；G0-11 若默认治理路由在 fresh 目录不可见：`curatorProvider/curatorModel` 是 E2 none、**不在设置卡**——只能改 profile 配置为名单内且目录可见模型，或让 `deepseek-official/deepseek-v4-pro` 在模型提供方目录可见；仍不可见→G0-11 不通过、停下升版，不假设可在设置页点选。
