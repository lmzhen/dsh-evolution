# R12 · 产品 / 语义 / 发布 / UX 独立评审（第四轮，模型白名单 v5）

- 评审对象：[MODEL-WHITELIST-DESIGN.v5.md](../../MODEL-WHITELIST-DESIGN.v5.md)（实测 sha256 `d6999830b36d734c9f8dc93ec36ed5ad6d30fab3d316fa3d7db7c6c84ecf3754`，与来件一致）；[COPY-DECK.md](../../COPY-DECK.md)（实测 sha256 `8864d7e14219fa717337999e43c3343753f74f551ae056f86a6fa6f1a17ff90b`）。
- 基线核对：仓库 HEAD `7befffaa3`；`git status` 仅 `audits/model-whitelist/` 下文档改动（`COPY-DECK.md`、`MODEL-WHITELIST-DESIGN.md` 修改，v3/v4/v5、round-3 报告为未跟踪），产品源码无漂移。未重新核对 rc5 源码 HEAD（本轮未读 rc5）。
- 方式：只读审查 v5、COPY-DECK、现有 client 源码（`Review.tsx`、`param-copy.ts`、`params.ts`、`diagnostics.ts`、`Diagnostics.tsx`、`SettingsCard.tsx`、`SettingsField.tsx`、`SettingsPage.tsx`、`settings-ops.ts`、`rows/memory.ts`、`rows/skill-authoring.ts`、`domain/policy/ports.ts`、`platform/commands.ts` 等）。未运行宿主/浏览器/安装，未改任何其它文件。下文标“实锤”的是本轮亲读到的文档/源码行；运行时行为一律归“未验证/需 G0”。
- 相对上一轮：[R9-product.md](../round-3/R9-product.md) 的 M1–M11 中 10 项已实质修复，M8 只修了一半（见中 M2），M9 的计数仍偏低（见低 L3）；无“把旧问题当已修”的情况。但 v5 自己新增了两处状态机/文案闭合问题（高 H1、中 M1），不能判通过。
- **Verdict：`changes-required`**（1 项高、4 项中；均在状态判定/文案/契约层，不改架构，最小修正是改 v5 的守卫条件与条件表、补少量文案与契约，不需要推倒重来）。

---

## 1. 上一轮（R9，v4）问题在 v5 的落地核对

| 上轮项 | v5 落地 | 本轮结论 |
|---|---|---|
| M1 “通过插件”限定 + 模式关坏名单不误报 | COPY-DECK:16-17,27,34-40,101-106；v5:166-171 | 基本修复；**残留 readError 仍误报“已开启”**（中 M1）；“通过插件”与“通过插件工具”字面未统一（低 L1） |
| M2 复核页 headNote / note 打架 | v5:36,165-172；COPY-DECK:95-106 单一 `reviewHeadline` | 修复（实锤：复核页与 Section 同一优先级；off 维持旧文案、不显示白名单 note） |
| M3 tool-denied 丢 reason；feedback/pin/unpin 文案 | COPY-DECK:115-118；v5:181-183 | 文案映射已修；**结构化 detail 与现有 `detail?: string` 契约未接上**（中 M3） |
| M4 部分失败/草稿新增/`已选 N` 分组 | v5:239-241；COPY-DECK:55-60 | 修复（三组、可取消、`已选 N`=draft 总数、失败 provider 专组） |
| M5 恢复默认顺序与失败文案 | v5:159-160；COPY-DECK:44-48 | 修复（同一安全顺序、两步失败各有文案；无原子假设） |
| M6 “前台”定义 | v5:32,68,101-106；COPY-DECK:19 | 已按用户确认口径落地（subagent/job child 排除；side/rewind 为前台；G0-8/G0-14） |
| M7 自动检查/自动回顾/自动复核三名并存 | COPY-DECK:92；v5:41 | 修复（`启用自动复核` + 新 hint；实锤：源码中只有 `param-copy.ts:34` 使用旧 label，无测试/文档需改） |
| M8 运行位置被拒后的控件、专用提示 | v5:40,252；COPY-DECK:82,84 | **部分修复**：阻止保存时清草稿 + 专用提示已写；但“改回已保存值仍留 draft / 无取消入口”未定义（中 M2） |
| M9 8 语计数与动态 key 防护 | COPY-DECK:10,135-136；v5:42,313 | 动态 key 静态测试已写；计数仍偏低且无精确 key 表（低 L3） |
| M10 复核页不展示最近记录；模型不保证转述 | v5:37,184；COPY-DECK:108,130 | 修复 |
| M11 Section 优先级 + inject/disabled 均说仍拦写 | v5:166-172；COPY-DECK:34-36 | 修复（除 readError 走优先级 1 误报，见中 M1） |

---

## 2. 高严重度（阻塞）

### H1. `off→on` 主流程自相矛盾：开启守卫要求 `snapshot.state==='on'`，但模式关闭时 `state` 永远是 `'off'`

- 位置：`MODEL-WHITELIST-DESIGN.v5.md:91`（`mode` 为 `false|undefined` → `{state:'off', ...}`，与名单是否合法非空无关）、`:93`（只有 `mode===true` 且合法非空才是 `'on'`）、`:157`（“启用要求：`snapshot.state==='on'`（已保存合法非空）……否则阻止+提示”）、`:250`（“`snapshot.state!=='on'`（空/非法）→ alert 先选/修复；否则 `mutate([set mode=true])`；off→on 前重新读取 snapshot/whitelistView（非 stale）”）；`COPY-DECK.md:80`（“开启时 state 非 on（空/非法）”→ 空/非法两条 alert）。
- 事实链：
  1. 模式关闭（默认）时，`readWhitelist` 只可能返回 `state:'off'`（`v5:91`）。
  2. 用户在关闭状态先选好并保存了合法非空名单（用户确认 1 明确允许“模式关闭时可先配置名单”），此时 `snapshot.state` 仍是 `'off'`，`count>0, invalidCount=0`。
  3. 点开关时，`:250` 的守卫按 `state!=='on'` 判定为“空/非法”并阻止；`:157` 的“启用要求 state==='on'”更是只有在模式已经开启时才成立——`set mode=true` 永远不会被执行。
  4. `:250` 自己还写着 off→on 前重新读 snapshot；重读得到的仍是 `state:'off'`，不会变成 `'on'`。
  5. `COPY-DECK:80` 把“state 非 on”等价为“空/非法”，但 `off` + 合法非空既不空也不非法，两条 alert 都不适用，实现只能临时猜。
- 影响：功能唯一主路径（默认关闭 → 选模型 → 开启）按冻结稿字面无法完成；实现者若“聪明地”绕开（用 count/invalidCount 重新拼判定），就与冻结的 `evaluateDelivery`/`readWhitelist` 状态语义分叉，测试无可对照。这直接违反用户确认 1 与“空列表阻止开启”的原始要求，属高（主流程不可操作 + 规范自相矛盾）。
- 最小修正：
  - 在 domain `policy.ts` 增加纯函数 `evaluateEnable(snapshot)`（或 `canEnable`），不要用 `state==='on'` 作为守卫；判定只用 `readError`、`invalidCount`、`count`，返回值与提示分支一一对应（见下表）。
  - `v5:157` 改为“启用要求：`!readError && invalidCount===0 && count>0`（已保存合法非空）、生效 reviewMode=aux、无 dirty/busy/reviewModeDraft；不要求 `state==='on'`”；`:250` 的守卫改调 `evaluateEnable`；off→on 前重读仍保留（防 stale），但判定不再依赖 state。
  - `COPY-DECK:80` 条件改“开启时 `readError` / `invalidCount>0` / `count===0`”，不要写 `state 非 on`。
  - 测试补：off+合法非空 → 允许并成功写入 mode=true；off+空 → 空 alert；off+部分坏 → 非法 alert、不开启；off+全坏 → 非法 alert；on-empty（外部改配置）→ 空 alert；readError → 读取失败提示、不开启；on 时关闭可正常执行；模式开+空/坏时点开关为“关闭”而非“开启”（当前开关是切换，需按实际状态分支，不要用同一“启用”守卫处理关闭）。

---

## 3. 中严重度（阻塞；必须修后再评审）

### M1. `readError`/非布尔模式一律落到 `on-invalid`，但 UI 与文案一律断言“白名单模式已开启”并建议“打开选择模型重新保存”

- 位置：`v5:90-91`（任一 get 抛错 → `{state:'on-invalid', readError:true}`；`mode` 非布尔 → `on-invalid`）、`:164`（`whitelistView` 只含 `state/count/invalidCount/models/reviewMode`，**不含 readError**）、`:166-168`（on-invalid 优先级 1 文案“白名单模式已开启 · 模型白名单配置无效……”）、`:250`（非 on → “模型白名单配置无效，请先打开选择模型重新保存，再开启”）；`COPY-DECK.md:39-40,80,101-102`。
- 事实：
  1. 配置读取抛错时，`mode` 可能实际是 `false`（例如只读 `list` 时抛错），也可能根本读不到；但 `readWhitelist` 统一返回 `on-invalid`，Section/复核页/诊断的所有文案都说“白名单模式已开启”。
  2. 同时写门按 `on-invalid` **拒绝所有** memory/skill_manage 写（I5“仅前两类放行”），所以一个“模式其实关着”的用户会突然被拒写，而界面告诉他“白名单模式已开启”“配置无效”“可以打开选择模型重新保存”。如果 config port 本身不可用，打开选择模型也救不了；`readError` 的异常类型在 `whitelistView` 中丢失，客户端无法给不同提示或不同动作。
  3. `COPY-DECK:40` 写“模式关+on-invalid/坏条目”。按 `v5:91`，模式关 + 坏条目是 `state:'off' && invalidCount>0`，永远不会是 `on-invalid`；只有 readError 才会让 mode 未知/为 false 的情况变成 on-invalid。按字面用 `state==='on-invalid'` 去渲染“模式已关闭”的中性提示，要么永不命中，要么把读取异常错当“模式已关闭”。
  4. `v5:90` 的 readError 也绕开了“模式关+坏名单不再误报拒绝”的诉求：坏条目在 off 下确实不拒写（`state:'off'`），但读取异常在 off 下会拒写且文案说“已开启”。
- 影响：异常路径对用户说了假话（模式状态未知却被断言“已开启”）、给了可能无效的修复动作；并让“模式关闭不误报”在 readError 下不成立。按用户“异常优先/不夸大承诺/证据诚实”，这属中。
- 最小修正：
  - `whitelistView` 增加 `readError?: true`（或把 state 扩为 `'error'`）；`reviewHeadline`/`sectionHeadline` 增加优先级 **0：`readError`**，文案例如：复核页“无法读取白名单设置 · 自动复核不会运行；名单外模型通过插件写入会被拒绝”，Section“无法读取白名单设置：自动复核不会运行，模型通过插件写入也会被拒绝。请查看诊断或重启后再试。”（新增 COPY-DECK 行 + 8 语）。
  - `evaluateEnable` 对 `readError` 给专用提示（“无法读取白名单设置，暂时不能开启；请查看诊断或重启后再试。”），不要提示“打开选择模型重新保存”。
  - 明确并写死：`readError` 即 fail-closed（即使 `mode` 读到 false，只要 list 读失败或 mode 读取失败就拒绝写/跳过自动复核）；`enabled===false` 与 `readError` 叠加时优先级 0 先于优先级 3，文案仍需说明“写入会被拒绝”（或统一写“读取恢复前不会写入”）。
  - `COPY-DECK:40` 条件改为“模式关 + `invalidCount>0`（`state==='off'`）”；新增 readError 状态行；测试补 `readError`（mode 读到 false 但 list 抛错；mode 读抛错）在复核页/Section/开启守卫/写门诊断的覆盖。
  - 若认为“非布尔 mode”必须是 on-invalid，也应把文案从“已开启”改为“白名单设置无效”，避免断言一个读不出的状态。

### M2. 运行位置“取消未保存修改”仍无闭环：改回已保存值后 draft 仍在，白名单开关可能永久被“先保存或取消”挡住

- 位置：`v5:250`（`dirty || busy || reviewModeDraft` 时阻止开关，提示“先保存或取消运行位置修改，再切换白名单模式。”）、`:252`（只写“阻止、清 drafts.reviewMode”“允许并清草稿”“关闭→原保存逻辑”，**未定义把 select 改回已保存值时 draft 如何清除、`reviewModeDraft` 如何计算**）；`COPY-DECK.md:84`（同上提示）。
- 源码实锤：
  - `SettingsField.tsx:58-63`：`const current = controlText(effectiveValue(snapshot, field)); const text = props.draft ?? current;`；`differs = props.draft !== undefined && props.draft !== current`；`showSave = live && (differs || invalid !== null)`，`saveDisabled = ... || !differs`。即：把 select 改回已保存值时，Save 按钮**消失**，但 `drafts` 里的值仍在。
  - `settings-ops.ts:5-17`：`setDraft(key, undefined)` 只在保存/恢复成功或（被拒时的）`saveFieldAction` 里发生；select 的 `onChange` 只会 `setDraft(value)`，没有“等于当前值就清 draft”的逻辑。
  - `reviewMode` 不在 section 字段里，仍由 `SettingsField` 渲染（`v5:230` 只把 section 字段交给 Section），所以上述现状适用。
- 事实链（模式关、已保存 aux 或 inject）：
  1. 用户把“运行位置”改成 inject（未保存），`reviewModeDraft=true`。
  2. 点白名单开关 → 被挡，提示“先保存或取消运行位置修改，再切换白名单模式。”——控制台没有“取消”按钮，只能改回原值或点 Save（此时 Save 可见）。
  3. 用户按提示“取消”，把运行位置改回已保存的 aux：`differs=false`，Save 消失；若控制器把 `reviewModeDraft` 实现为 `drafts.reviewMode !== undefined`（`copy` 未定义其他计算方式），draft 仍在，开关仍被挡，且再没有 Save/Cancel 可点 → 死路。即使控制器恰好写成 `draft !== current`，也需要在 v5 写死，否则实现/测试没有依据。
- 影响：UI 明确告诉用户“保存或取消”，其中“取消”实际可能不可用；用户按提示操作后仍被挡住，只能刷新/切卡（草稿在 SettingsPage 里还未必清）。属中（可操作性问题）。
- 最小修正：
  - 把 `reviewModeDraft` 定义为 `drafts.reviewMode !== undefined && drafts.reviewMode !== actualStoredReviewMode`；在 SettingsCard/SettingsPage 对 `reviewMode` 的 `onDraft` 里，值等于存储值时 `setDraft(key, undefined)`。这样改回原值即“取消修改”。
  - 或者给运行位置草稿一个显式的“恢复已保存值/放弃修改”控件（与 `reviewModeDraft` 提示配套）。二选一，写进 v5 §5.1/§5.3。
  - 测试：mode off + 已存 inject，选 aux 再改回 inject → `reviewModeDraft=false`、Save 隐藏、白名单开关不被挡；mode off + 已存 aux，选 inject → 提示专用句、Save 可见；mode on + 已存 aux，选 inject → 开关本已开、Save 被拒并清草稿（已有）；模式开+手工 inject，选 aux → 可保存清草稿（已有）。
  - 顺带把 `COPY-DECK:84` 的提示按动作分派：模型面板脏时改“运行位置”应提示“先保存或取消模型选择，再修改运行位置”，而不是“再切换白名单模式”。

### M3. 诊断“白话 + 原文 + 按 `detail.reason` 分支”与现有 `DiagnosticsSink` 契约脱节：`detail` 只能是字符串，客户端记录也没有 `plain` 字段

- 位置：`v5:174-183`（`review.model-whitelist-skip` detail `{reason,models,allowed}`、`model-whitelist.tool-denied` detail `{tool,action?,model,reason}`、`curator.model-whitelist-skip` `{route,reason}`；`plainWhitelistDiagnostic` “按 detail.reason 分支”；`:184` “诊断页有聚合记录（带时间/白话/原文）”）；`COPY-DECK.md:110-120,130`。
- 源码实锤：
  - `domain/policy/ports.ts:26-33`：`DiagnosticsEntry { area; code; detail?: string; at; count }`；`DiagnosticsSink.record(..., event: { code: string; detail?: string; at?: number })`；`InMemoryDiagnostics.record` 用 `${area}\0${code}\0${detail ?? ''}` 聚合，detail 为字符串。`platform/routes.ts:80` 暴露给客户端的 snapshot 同样是 `detail?: string`。
  - `client/models/diagnostics.ts:173`：records 映射为 `{ area, plainArea, code, detail?, at, atText, count }`，没有 `plain`；`workbench/pages/Diagnostics.tsx:116-121` 表格列为 区域/代码/次数/最近出现/详情，详情渲染 `r.detail ?? '—'`。
  - 按 v5 的 `diagnostics.record('model-whitelist',{code:'model-whitelist.tool-denied',detail})` 直接传对象，在现有类型下不可编译；若传对象到 `record` 会被 `InMemoryDiagnostics` 的字符串 key/类型破坏。
- 影响：这是“诊断页按 reason 分支给白话 + 保留原文”的落地前提。v5 没有写 JSON 序列化/解析、没有写 `DoctorRecordRow.plain`、没有写表格新增“白话”列，实现者只能临时发明；若只把 `JSON.stringify` 原文丢进现有“详情”列，就会退化为用户看不懂的 JSON，正是 R9 M3 要修的误报/可读性问题。属中（跨透镜，请协议/架构一并确认，但它直接决定本透镜的诊断体验与“白话+原文”承诺是否兑现）。
- 最小修正（二选一，写进 v5 §3.6）：
  - 方案 A（小改）：`evaluateToolGate` 返回结构化 diagnostic；platform/rows 用 `JSON.stringify(diagnostic)` 作为 `detail` 写入（保证不含用户内容、按 ~80 字符截断 models 后再序列化）；客户端 `plainWhitelistDiagnostic(code, detailRaw)` 对 `detail` 做 `try JSON.parse`，失败回退原始字符串；`DoctorRecordRow` 增 `plain?: string`、`raw?: string`；`Diagnostics.tsx` 表格增加“说明（白话）”列并保留“详情（原文）”；`AREA_PLAIN` 加 `review`/`model-whitelist`。
  - 方案 B：扩展 `DiagnosticsEntry.detail` 为 `string | Record<string, string>` 并同步 `records` 视图类型与 `InMemoryDiagnostics` 聚合 key；客户端按对象分支、旧数据回退原文。改动面更大，需与协议/架构核预算。
  - 无论哪种，明确聚合口径：同一 `area+code+完整 detail` 聚合成一行、`at` 为最近一次、`count` 累加；`model-whitelist.tool-denied` 的 detail 含 `model/action/reason`，所以不同模型/动作/原因是不同行（不是“每模型一行”）；对 `models`/`allowed` 列表截断后入 detail。
  - 测试补：非 whitelist 诊断仍走原 `detail` 原文、不因解析失败丢行；whitelist 三种 code 与 reason 全分支的白话；未知 detail/JSON 损坏回退；8 语覆盖（已在 §6.4，补“解析回退”用例）。

### M4. 模型可见拒绝错误只定稿了 2 类；`model-unknown` / `config-invalid` / `empty-list`（以及 readError）仍是带省略号的草稿，且与 `v5:144` 的“必须含 route、路径、tool/action、do not retry”不一致

- 位置：`v5:144`（“deny 文本含 `[PROTECTED]`、route、`Settings → Capability evolution (能力进化) → 会话回顾 → 白名单模式`、tool/action、`do not retry`（COPY-DECK §5）”）；`COPY-DECK.md:124-129`。
- 事实：
  - `not-allowed`（memory/skill_manage）两类是完整最终文本，含 route、tool/action、路径、`do not retry`；这两类符合“通过插件工具”的事件事实（是 tool 调用被拒）。
  - `model-unknown`：只写 `[PROTECTED] Could not determine the model of this call; the Evolution whitelist mode blocked this write. ... do not retry.`——没有 tool/action、没有路径、没有模型字段；省略号后要写什么未定。
  - `config-invalid/empty-list`：合并为一句 `[PROTECTED] The Evolution whitelist is invalid or empty; ... Open ... → 白名单模式 to repair it. ... do not retry.`——两种原因被合并（模型无法知道是空还是坏，修复动作不同：加模型 vs 修配置/恢复默认），缺 tool/action、缺 `(tool=..., action=... model=...)` 后缀，且 `...` 未定。
  - `readError`：没有任何模型可见文本（它现在也归 config-invalid，但“repair it”可能做不到；应告诉模型去查诊断/重启，别重试）。
  - 这些文本是弱模型收到后决定“是否重试/怎么向用户解释”的唯一依据；定稿留白会把“错误文案”变成实现时临场发挥，也会让“承诺口径在错误处一致”不可验证。属中（文案定稿缺口，非架构）。
- 最小修正：
  - COPY-DECK §5 给出全部 5 个 reason 的**逐字完整文本**（`not-allowed` 已给；补 `model-unknown`、`empty-list`、`config-invalid`（含 readError 分支或统一说明）），每条都含：`[PROTECTED]`、可得的 `<provider>/<model>`（unknown 用 `model=<unknown>`，不编造路由）、`tool=memory|skill_manage` 与 `action`（skill_manage 时）、当前原因、下一步（加模型/修名单或查诊断；不要重试）、设置路径；结尾 `do not retry`。
  - 措辞与用户文案同口径：明确是“这次通过插件工具写入被拦”，不写“所有写入/所有修改被拦”；`empty-list` 提示去加模型或关闭白名单模式；`config-invalid` 提示打开“会话回顾 → 白名单模式”修复；`readError` 提示查看诊断/重启、恢复前不要重试。
  - 测试：五个 reason + readError 的完整串快照（8 语不适用，模型可见为英文，但需与 COPY-DECK 逐字一致；含中文设置路径的编码/引号转义）。

---

## 4. 低严重度 / 可选优化（不阻塞）

- **L1 “通过插件”与“通过插件工具”未统一，且 v5 的规范句与定稿文案不一致。** `v5:66` 写“文案只用「通过插件工具」限定”；`COPY-DECK:8` 约定句也写“通过插件工具”；但用户可见文案实际全是“通过插件改技能或记忆/通过插件写技能或记忆/通过插件写入”（`COPY-DECK:17,27,34-39,101-105`；`v5:166-170`）。R9 已认可“通过插件”足够限定，且“更多说明”有文件旁路句，所以不阻塞；建议要么统一成“通过插件工具”（更精确但略技术），要么把 v5:66 与 COPY-DECK:8 的规范句改为“通过插件（工具）”，别让规范与定稿互相打脸。
- **L2 更多说明只列了“文件编辑工具”和“外部同步导入”，未提 shell/run_code 直接改文件、直接改 DB。** `v5:66` 明确不拦 shell/文件编辑/run_code/DB，且 §1.3 说边界要写进“UI 更多说明、COPY-DECK、docs、发布记录”；`COPY-DECK:19` 只有“通过文件编辑工具直接修改磁盘上的技能/记忆文件、或外部同步导入，不在本拦截范围”。建议改为“通过文件编辑、命令行/脚本直接改磁盘上的技能或记忆文件、直接改数据库，或外部同步导入，都不在拦截范围”。（“通过插件”限定已挡住大部分误读，列低。）
- **L3 8 语 key 计数仍偏低、且不是“精确清单”。** `COPY-DECK:135` 写“粗点约 55–65 条，最终以本文件中文 key 清单为准”。按本文件行内代码实点：长句类约 60 条（`§2.1` 3、`§2.2` 约 23、`§2.3` 约 15、`§2.4` 6、`§2.5` 3（含 `reviewEnabled` 新 label/hint）、`§3` 5、`§4` 约 13），另有短标签/新 key 约 13–15 条（`白名单模式`、`白名单模型`、`选择白名单模型`、`已选 {n} 个`、`已选 {n}`、`已选且目录可见`、`还有 {m} 个`、`暂时无法核对`、`选择模型`、`刷新模型目录`、`打开选择模型`、`改为插件内辅助`、`已选 {n} 个 · 白名单模式关闭，暂不生效` 等），合计约 75 条新增（不含 2 个 AREA_PLAIN 值/工具错误英文/复用已有 key）。虽比 v4 的“30–40”接近，仍低估约 15–20%，且文内混有非 key 片段（`已开启`/`已关闭` 是值不是 key；`自动复核已开启/已停用` 是两条旧 key；`白名单名单格式无效…` 是带省略号的错字/占位，不是可实现的 key；`白名单模式已开启，但模型白名单配置无效…` 是长句不是 key）。建议：改为“约 75–85 条”并在 COPY-DECK 末尾或附表给逐条 `key | 中文` 列表（或明确“行内代码里带句号/问号/省略号的长句=key；值/状态名/条件不算”）；修 `白名单名单`→`白名单`，统一“格式无效/配置无效”。
- **L4 加载中分组存在两种说法。** `COPY-DECK:58` 把“目录加载中”列入“暂时无法核对”；`:62` 又说“正在读取模型目录…（已保存项正常显示，不标不可用）”，`v5:241` 写“加载中不标不可用”。请写死：加载中已保存项正常显示为已选（不贴“暂时无法核对”），只有加载结束仍无法确认时（整体失败/无服务/provider failures）才进第 2 组；或反过来把“暂时无法核对”也用于加载中，删掉“不标不可用”。二选一，并改测试断言。
- **L5 “空 groups 非错误”与“所有提供方都失败”可能同屏误导。** `v5:241`、`COPY-DECK:66`：若目录整体失败或全部 provider 在 failures，`groups` 也为空；此时若同时渲染“当前没有可选的模型。请先在 DSH 里配置可用的模型提供方，再回来刷新。”，会把“读取失败”误诊成“没有配置提供方”。建议写死优先级：整体失败/无服务 → 只显示对应失败文案（可重试）；部分失败且无任何可用分组 → 显示失败说明 + failures，不显示“请先配置提供方”；只有成功加载且确为 0 个提供方时才显示 `:66`。
- **L6 被挡提示与动作不对应 / busy 无专用提示。** `COPY-DECK:84` 的“先保存或取消模型选择，再切换白名单模式”也被用于“面板 dirty 时改运行位置”；改运行位置时应提示“再修改运行位置”。`busy`（保存中）时阻止开关/折叠若复用同一句“先保存或取消模型选择”也不准（保存中不能取消）；建议 busy 时禁用并保持 `保存中…`，不弹错误提示，或在 `aria-busy` 区跑 `role=status`“正在保存…”。`invalidCount>0` 导致的 `dirty=true` 下，折叠/关闭提示“放弃未保存的模型选择修改？”会让“没改过任何东西”的用户困惑（其实是尚未修复已有坏条目）；可写“模型名单有未保存的修复，放弃修复？”。（均低）
- **L7 恢复默认在 `on-empty` / 空原值 + 草稿非空时未定义。** `v5:159-160` 只覆盖“任何非空名单”；`mode=true` 且名单为空（外部改配置）时：确认文案用“关闭白名单模式并清空模型白名单？”还是直接关？恢复后提示用哪条？`mode=false`、已保存空、面板 draft 非空（用户刚勾了没保存）时，恢复默认按钮是否出现/是否清草稿？建议补两行判定（on-empty 仍先确认并走 `set mode=false`→`unset list`；空保存值不显示“恢复默认”，要放弃草稿用取消/二确认）。（低）
- **L8 恢复默认/重置确认的焦点契约未写。** `COPY-DECK:73` 只定义 Esc/取消 dirty 二确认的默认焦点与焦点回；`§2.2` 的“关闭并清空/清空”内联确认未写默认焦点（建议安全项“取消”获焦）、Esc 行为、确认后焦点（建议回“恢复默认”按钮或 Section 标题）。低（可访问性）。
- **L9 “前台会话”对 C 端用户未解释，且与“当前会话（调试）”同屏易混。** `COPY-DECK:19` 用“只在前台会话里触发自动复核；子代理和后台任务不触发”；`§2.5` 的 `reviewMode` hint 又用“当前会话（调试）”。普通用户不知道“前台”指“你自己打开的顶层会话（含旁支/回退）”。建议改“只在你自己的会话里触发自动复核；子代理和后台任务不触发”，并在 docs 写明 side/rewind 视为前台；`v5:68` 已定义，不需改机制。（低）
- **L10 发布门槛可再压实。** `v5:324`、`COPY-DECK:141-146`：①“不移动 v0.78.0”有了，但未写新版本号/tag（如 0.79.0）、未写“不与 0.78.0 混装”；②“rc5 fresh profile 新装真机”未明写“**registry 新装**”（用户经验：旧 home/state 会掩盖新装缺行）；③真实模型证据仍停在“至少一次真实提供方：名单内强模型轮次触发 + 名单外弱模型轮次跳过/写拒”，建议改成可判定断言：名单内轮次 → aux 实际调用了 LLM / 产出复核记录；名单外轮次 → 无 aux LLM 调用、诊断有 skip（reason=not-allowed）、无 notice/债务变化；名单外模型调用 memory/skill_manage → 收到 `[PROTECTED]` 工具错误、诊断有 tool-denied、DB/物化文件 hash 不变；并写“强/弱”只是名单内/外的口语，判据以名单为准。（低；方向已诚实）
- **L11 390px 下 chips 长名溢出未定。** `v5:233` 只写 chips 前 3 + `还有 {m} 个`，未写长 `provider/model` 的换行/截断；R9 L2 建议的“最多 2 行、超出省略但 title 完整、或 chips 上限降 2”未采纳。已有 390 de/ru 长词截图验收可兜底，但建议写一句防 3 个 40+ 字符模型名在 390 下占 7 行。（低）
- **L12 诊断页“仅本次运行/不持久”只靠文档。** `v5:72,178`、`COPY-DECK:120` 说“文档写明”；诊断页本身目前无提示。用户看到“自动复核已跳过”后重启消失会以为丢证据。建议诊断记录卡片加一句静态说明“记录仅保留本次运行期间，重启后清空；需要留存请用技术详情/截图”。（低）
- **L13 `attach-failed` 文案略糊。** `COPY-DECK:119`“白名单写入保护装配失败；相关写入工具不会启动，请查看诊断/重启。”：实际是 runtime/skill/memory 相关整行未启动（含只读工具），且“查看诊断”应为“诊断与参数 → 诊断记录”；建议“白名单写入保护装配失败；技能与记忆相关工具不会启动，请到「诊断与参数」查看诊断记录或重启。”（低）
- **L14 `review.model-whitelist-skip` 的 `not-foreground` 诊断会为每个子代理/job child completed 轮产生。** 诊断页会看到“自动复核已跳过：当前不是前台会话（模型：…）”。聚合后行数有限、200 条环形；这是设计选择，但文案对 C 端略技术。可考虑把 `not-foreground` 记录为调试级或不计诊断（只对“前台轮为什么跳过”记）；若保留，请确保说明“子代理/后台任务不触发”是预期而非故障。（低/可选）
- **L15 旧测试/文档同步范围。** 实锤：全仓源码/测试/docs 中旧文案“启用自动检查/自动回顾”只出现在 `param-copy.ts:34-35`（已计划改）；`i18n.test.ts:68` 的 44→46、`settings-save` 46 字段等已写进 v5 §6.3/COPY-DECK §6。无遗留需要额外改的文档引用；实现时不要忘记 `param-copy.ts` 的 8 语 `reviewMode` hint 里 en/de/es/fr/pt/ru 的“inject”字样（v5 已要求 8 语同步）。（非问题，备查）

---

## 5. 复核/Section 状态表核对（实锤）

`reviewHeadline` 六优先级（`v5:166-171`、`COPY-DECK:99-106`）逐条核对：

| 输入 | 复核页（表 §3） | Section（COPY-DECK §2.2） | 判定 |
|---|---|---|---|
| state on-invalid | 已开启·配置无效：自动复核不会运行，通过插件写入也会被拒 | 已开启，但配置无效……可打开选择模型重新保存，或恢复默认 | 一致；**readError 也走此行 → 误报“已开启”（M1）** |
| state on-empty | 已开启·名单为空：同上 | 已开启，但名单为空…… | 一致 |
| enabled=false 且状态 on/empty/invalid | 停用·仍会拒绝名单外模型通过插件写技能或记忆 | 停用；仍会拒绝…… | 一致；但 empty/invalid 时被 1/2 覆盖，表 §3 行 3 的“且 state∈on/on-empty/on-invalid”是死条件（可简化为 state on；不阻塞） |
| state on + inject + enabled | 仅支持插件内辅助·自动复核不会运行；仍会拒绝…… | 仅支持插件内辅助，当前运行位置不是……；仍会被拒绝 + 改为插件内辅助 | 一致；inject 行确已含“仍会被拒绝” |
| state on + 正常 | 自动复核已开启·仅白名单模型（n 个） | 当前效果：仅这 n 个能自动复核；名单外模型尝试通过插件改技能/记忆会被拒绝 | 一致 |
| state off | 现有“自动复核已开启/已停用”，不显示白名单 | 白名单模式已关闭；坏名单时中性修复提示 | 一致；README 式的“模式关+on-invalid”条件写法见 M1 |

- `enabled===false` 与 inject 叠加：按优先级 3 显示“自动复核已停用；…仍会拒绝…”，不显示 inject 警告；不误导去改运行位置，符合设计。用户重新启用 reviewEnabled 后 review view 刷新会出现 inject 警告——见“需验证”中的刷新链路。
- ReviewPage 不再显示“最近跳过/最近被拒”，诊断页为聚合（不是逐次流水）——`COPY-DECK:108` 已把口径写清；工具被拒模型只保证收到错误、不保证转述（`:130`）诚实。

`whitelistView`/旧宿主：`v5:164,254`、`COPY-DECK:86,97` 旧宿主无 `whitelist` → 不渲染 note/Section，复核页回退现有 enabled 文案。✓（需验证：新 UI 依赖新 host；同版发布已写。）

---

## 6. 文字线框（当前冻结稿下，主路径暴露 H1）

```
设置 → 能力进化 → 会话回顾卡（展开）
┌ 会话回顾 ───────────────────────────────────────────────┐
│ 检查间隔/完成条件/启用自动复核/运行位置/结果通知/…（8 字段） │
│ ── 只允许指定模型自动复核（白名单模式） ──                │
│ 开启后，只有下面选中的模型能自动复核（总结技能、保存记忆）；名单外 │
│ 模型尝试通过插件改技能或记忆会被拒绝，也不会自动触发总结或保存。 │
│ ▸ 更多说明                                               │
│ 白名单模式            [○——] 已关闭     ← 点开：默认 off    │
│ 白名单模型            [已选 1 个] [选择模型][刷新模型目录]   │
│                       已选 1 个 · 白名单模式关闭，暂不生效  │
│ ── 兼容旧版设置 ──                                       │
└──────────────────────────────────────────────────────────┘

用户先点「选择模型」→ 勾选 gpt-x → 保存（mode=false，名单合法非空，state 仍 'off'）
→ 点「白名单模式」开关：
   v5:250 守卫：snapshot.state !== 'on'  → 命中“空/非法”分支 → alert/回弹，永不 mutate(mode=true)
   （即使按 COPY-DECK:80 写成“空/非法”：空=否、非法=否；两条 alert 都不对）
```

**最小修正后的启用判定（建议写成 `evaluateEnable(snapshot)`，并让 COPY-DECK:80 按此分派）：**

| 条件（按顺序） | 开关动作 | 提示 |
|---|---|---|
| `readError` | 回弹，不写 | “无法读取白名单设置，暂时不能开启；请查看诊断或重启后再试。”（新） |
| `invalidCount>0`（无论 valid 有几个） | 回弹，不写；展开面板 | “模型白名单配置无效，请先打开选择模型重新保存，再开启。” |
| `count===0` | 回弹，不写；展开面板 | “先选择至少一个模型，再开启白名单模式。” |
| `count>0 && invalidCount===0`，生效 reviewMode=inject | 回弹，不写 | “白名单模式只支持「插件内辅助」。请先把运行位置改为「插件内辅助」。” |
| `count>0 && invalidCount===0`，aux，无 dirty/busy/reviewModeDraft | `mutate([set mode=true])` | 成功“已开启白名单模式。”；失败回弹 |
| 当前模式已开（开关方向=关闭） | `mutate([set mode=false])`，清草稿/关面板，不改运行位置/名单 | “已关闭白名单模式；已保存的模型名单保留；运行位置保持当前值。” |

（其中 `state` 只用于显示与复核页/Section，不用于启用守卫；`on-empty` 只在“已开启后被外部改空”出现，此时 count=0 → 空提示。）

---

## 7. 替代建议（最小、非架构）

1. **状态模型上加一个“启用资格”纯函数**（`evaluateEnable` → `{ok:true} | {ok:false, code:'read-error'|'invalid'|'empty'|'inject'|'busy', messageKey}`），Section 只消费它；`reviewHeadline` 只负责“显示状态”。现在的 H1 正来自把“显示状态 on”当成“可执行动作的前置条件”；拆开后同类问题不会复发。
2. **`readError` 单独成为可序列化字段**（不要靠“on-invalid + 客户端猜”）：`{state:'on-invalid', readError:true}` 进 `whitelistView`，优先级 0 文案；`evaluateEnable` 与写门/诊断共用同一快照，文案不再断言未知的 mode。
3. **诊断 detail 用一个显式 `WhitelistDiagnostic` 小型结构化对象 + 单一 `encode/decode`**（序列化字符串入现有 `detail`，客户端 `plainWhitelistDiagnostic` 用同一解码器），不扩端口；同时 `DoctorRecordRow` 加 `plain/raw`，表格加“说明（白话）”列。这既保留审计原文，又不改平台契约。
4. **运行位置 draft 三态**：`effective` / `draft!==effective` / `blocked`；`reviewModeDraft` 只在 `draft!==effective` 时为真；被拒保存清 draft 回 effective。与 R9 建议一致，只需在 v5 写死。
5. **错误文案表**：把 5 个 reason 的英文错误写进 COPY-DECK §5（逐字），并在测试里以快照锁；`readError` 单独一条。模型看到的错误是弱模型唯一能照做的指令，不能留 `...`。
6. **发布记录固定模板**：版本/tag、`0.78.0` 未移动且不混装、registry 新装 fresh profile（rc5）、三层证据文件/命令/结果、未验证清单（桌面/暗色/读屏/母语/390/真实模型/`--deep`/job/curator 提名/文件·shell·外部同步旁路/诊断不持久）。v5 的诚实基调保留，只把“具体判据”补上。

---

## 8. 仍成立（v5 已修好、不因本轮问题推翻）

- 五条确认中 2、4、5 已一致落地：无搜索/全选/清空全部/硬上限；白名单只在会话回顾卡末尾、无新卡/row/模块、review 行缺失随模块关闭；只读/搜索/记忆视图（模型无 memory 读工具，`memory` 工具仅 add/replace/remove）不拦、usage/read-evidence 照记、feedback/pin/unpin 属写被拒（实锤：`rows/memory.ts:135-195` 的 memory 工具只写；`skill_manage` 只读动作恰为 `inspect|list|review`，`rows/skill-authoring.ts:93,206`）。
- 确认 3：运行位置阻止+提示、不自动改、手工 inject+白名单如实显示+警告+“改为插件内辅助”、被拒清草稿、成功/失败内联反馈（除 M2 的取消闭环）。
- 确认 1：空列表阻止开启、坏名单修复、模式关可预配置的设计意图正确（但 H1 让“预配置后开启”不可执行；修 H1 即成立）。
- 复核页/ Section 单一优先级、disabled 优先于 inject、inject/disabled 都说明仍拦写、无效/空文案限定“模式已开启”、模式关+坏名单中性修复（除 readError）、无“最近记录”承诺。
- 恢复默认安全顺序（先 mode=false 后 unset）、两步失败文案、不依赖多 op 原子；范围明确（仅非空名单确认）。
- 三组选择面板（已保存可见 / 暂无法核对或目录找不到 / 草稿新增不可见）、部分失败 provider、`已选 N`=draft 总数、坏条目 dirty 修复、无改动保存禁用、冲突保留草稿用最新 revision 重试、保存中冻结、Esc/取消 dirty 二确认默认“继续编辑”+焦点回“选择模型”、折叠 dirty 拦截、只读/unavailable/旧宿主不渲染假状态。
- 前台/边界：`origin!=='subagent' && !isJobChildSession`；side/rewind 为前台；写门按各自模型；curator 自动/手动 run/工作台/condense 统一 `#nominate` 门；merge 不管；旧 aux 运行中切 inject/disabled 不半途终止；diagnostics 不持久；review 模块未激活 → off。
- 术语：`启用自动复核`（旧“启用自动检查”废弃）、全篇“自动复核”、“自动整理”只指 curator；`更多说明`去“治理模型/确定性规则/待批确认”内部词，先总后例外（“前台会话”保留，见 L9）；`reviewMode` hint 去 inject；诊断用“负责挑选的模型”。
- 8 语：catalog 逐条 8 语、动态 key（AREA_PLAIN/plainReason/toolText/tool action/headline 状态）静态清单测试、非 zh/ja 不得含中文、占位符一致、`param-copy` 44→46、i18n 44→46、`settings-save` 46 字段/11 switch/7 select/1 modelList、`PARAM_CARDS` 8 C2 + 2 V1、C2 99 冻结 + V1 独立桶、`/evolution params` 101、`E3_DEFAULTS` 补两默认、老 0.78.0 行为 legacy；这些方向正确且可审计。
- 发布诚实：三层验收、真实模型拿不到就标“未验证真实模型”（不许 mock 顶替）、G0-7 rc5 设置页基线硬门、G0-5 fresh `remote.models`、G0-8/G0-11 回写、桌面端不声称、暗色/读屏/母语/390 未做不得声称、0.78.0 不移动。

---

## 9. 需验证 / 未验证（本轮未跑，不得当结论）

1. **全部运行时行为（G0-1..G0-15）未验**：snapshot/readWhitelist、pre-execute 注入时序、ALS、curator skipped、routes/remote.models、configForms 宽松 schema/volatile、view 回读、性能 smoke 等。本报告只据文档与源码的静态事实。
2. `reviewEnabled` 保存后复核页刷新链路：现有 `saveFieldAction` 只 `invalidateConfig(rowId)`；`review.view` 是否随 review 行 invalidate 立即重取、headNote 是否同步更新（涉及 Section 优先级 `enabled===false` 与 ReviewPage），需在 G0-7/真机设置页验证；v5 只说“保存后刷新 view”。
3. “运行位置保存后 view 的 `reviewMode`/`whitelist.reviewMode` 同步”与手工改存储值后的“改为插件内辅助”read-back；`saveReviewModeAction` 的 revision/回读 view 细节未在 v5 写明（需在实现前补或在 G0-6/G0-7 验）。
4. 诊断 `detail` 的序列化/截断/解析、聚合 key、8 语白话、回退原文：属 M3 的实现与测试，未验。
5. 390/de/ru 长词、3 个长模型名 chips、暗色对比、读屏（aria-live/role=status/alert/焦点回）真机未验；母语审校未做。
6. 真实模型层（名单内触发/名单外跳过与写拒）、桌面端、`--deep`/learn/job child 工具面、curator 自动提名与手动 run/condense 的 skipped 文案、文件/shell/外部同步旁路、诊断不持久——均未验，发布时须按 §8 明示或补证。
7. 发布隔离：新版本号/tag、registry 新装 fresh profile、与 v0.78.0 不混装、`0.78.0` 未移动——v5 只写“不移动 v0.78.0”，其余未写死；未验证。

---

## 10. 必须修清单（落 v6 / COPY-DECK 再评审）

| # | 级别 | 位置 | 最小修正 |
|---|---|---|---|
| H1 | 高 | `v5:91,93,157,250`；`COPY-DECK:80` | 启用守卫改为 `evaluateEnable(snapshot)`：`!readError && invalidCount===0 && count>0`（不要求 state==='on'）；补 off+合法非空→成功开启 等测试；COPY-DECK 条件改按 readError/invalidCount/count 分派；删除“state 非 on（空/非法）” |
| M1 | 中 | `v5:90-91,164,166-168,250`；`COPY-DECK:39-40,80,101-102` | `whitelistView` 暴露 `readError`（或 state='error'）；优先级 0 的只读失败文案；readError 专用启用提示；COPY-DECK:40 条件改“模式关 + invalidCount>0（state off）”；补 readError 测试 |
| M2 | 中 | `v5:250,252`；`COPY-DECK:84`；源码 `SettingsField.tsx:58-63`、`settings-ops.ts:5-17` | `reviewModeDraft = draft !== undefined && draft !== 已保存值`（或在 `onDraft` 等值时清 draft）；可选“恢复已保存值/放弃修改”按钮；改运行位置被模型面板 dirty 拦住时用“再修改运行位置”的提示；补“改回原值即取消”测试 |
| M3 | 中 | `v5:174-184`；`COPY-DECK:110-120,130`；源码 `ports.ts:26-33`、`routes.ts:80`、`diagnostics.ts:173`、`Diagnostics.tsx:116` | 写死 detail 的编码/解析（推荐 JSON 字符串进现有 `detail` + 客户端 try/parse，失败回退原文）；`DoctorRecordRow` 增 `plain/raw`；诊断表加“说明（白话）”列并保留“原文/详情”；明示聚合口径与 80 字符截断在序列化前；补解析回退与全 reason 测试 |
| M4 | 中 | `v5:144`；`COPY-DECK:124-129` | 补齐 5 个 reason + readError 的逐字模型可见错误（含 tool/action/model、设置路径、do not retry、下一步）；empty/config-invalid/readError 分开；测试逐字快照 |

**可留到下一批（低，不阻塞）**：L1–L15。建议至少 L1/L2/L3/L4/L5/L10 与 M 一起改（都是文字/条件表，成本低）；其余可记入下一批。M1–M4 与 H1 修完升版后，按 §8 重新拉全新独立评审。

---

## 11. 局限

- 仅用本轮可见的 v5、COPY-DECK、R9 与上列源码行；未读 R7/R8 报告，不引用其结论；未跑宿主/浏览器/安装；未做真实模型/8 语母语/真机截图；`rc5-source` 未复核。运行时与 G0 结论一律待实现验证。
