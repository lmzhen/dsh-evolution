# R30 · 产品/语义/发布/UX 独立评审（v11 冻结稿）

- 评审对象：`MODEL-WHITELIST-DESIGN.v11.md` sha256 `122992c140d150978a64880e25afe621eca4d77c16cd82542ade9a2b724651d9`；`COPY-DECK.md` sha256 `e174953ea2144543d2b4240b51cf1be61ce217fb1395a9578b03da8c1d59fe9c`（两者均现场重算，评审期间未改）。
- 仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- 透镜：产品/语义/发布/UX。方法：只读核对 v11 全文、COPY v11 全文、round-9 R27 要求原文与相关客户端/配置源码；不引用未核结论，不实现、不修改其它文件、不跑宿主/浏览器/安装。
- **Verdict：changes-required（0 高 / 6 中 / 若干低）**

v11 确实修掉了 v10 的多数大洞：readError/degraded/route-unreadable 三个新归因已进类型/诊断骨架；反馈与整理局部降级句已进 COPY；坏名单修复态与 modeOn 三态恢复出口更完整；“最新已保存”有了可见位与两个动作；既有 8 字段写入失败有了统一提示；README/发布硬门也扎实。但下列 6 项仍是可复现的产品/语义阻塞，集中在**错误归因仍互相打架、最新值仍不可见、错误态仍能绕过写入冻结、恢复默认失败后状态可能陈旧、route-unreadable 的下一步指向不存在的设置项**。按规则不能给 pass/pass-with-nits。

---

## 一、中阻塞（必须修）

### M1 `route-unreadable` 仍被两处写成 `read-error`；COPY/门禁仍写“8 条/8 组”，新归因和两条新文案可能根本没进实现与测试

- **位置**：v11:115（gate 真值表：route 抛错→`route-unreadable`）、v11:128（诊断：route-unreadable 用于治理路由读不到）与 **v11:131**（“+on 时 gate 读 route 抛错→read-error”）、**v11:187**（矩阵：“选择性 curatorProvider/Model 读错 + on → read-error（若 route 读不到→gate deny read-error）”）矛盾；v11:118 写“8 条”却实际列 10 条；v11:221 G0-11 写“8 组 op×reason”；COPY:177 写“8 条”却列 10 条，COPY:188/190 又写“10 组/10 条”。
- **实锤（设计文本）**：
  - 同一故障：白名单两键可读且 on、仅治理路由 `readGovernanceRoute` 抛错。v11:115 判 `route-unreadable`，v11:131 和 v11:187 却判 `read-error`。
  - README/COPY 已有两条专用 route-unreadable 句（COPY:186-187），但若实现按 v11:131/187 走，这两条永远不出现，诊断 plain 仍会说“无法读取模型白名单配置”，把用户引向白名单配置服务/设置，而真正坏的是治理路由配置。
  - 测试/静态 key 清单按“8 组/8 条”配置时，`route-unreadable` 的两个 op 句和两条条件分支会漏测；COPY 自己三处计数（177/188/190）也不一致。
- **影响**：正好是本轮要求核对的“read-error vs route-unreadable 分得清”在新路径上失效；错误归因错到另一个配置；新文案可能只存在于 COPY 而代码/8 语/测试未覆盖。
- **最小修正**：把 v11:131、v11:187 的 route 读错一律改为 `route-unreadable`（全局 grep 再确认无遗漏）；把 v11:118、v11:221、COPY:177 的“8 条/8 组”改为 10 条/10 组，并在 G0-11 显式列两组 route-unreadable 断言（nominate+condense，含诊断 plain 与 UI/report message）。
- **严重度**：中（错误归因与覆盖缺口，落在本轮核心验收项）。

### M2 “最新已保存”仍只有数量，没有模型名/diff；同数量不同模型时用户仍只能盲选，`保留我的选择` 的覆盖语义也不直白

- **位置**：v11:152；COPY:91（“`最新已保存：{savedSummary}`（只读；`未选择模型`/`已选 N 个`）”）、COPY:74（“不混标‘已保存’”）。
- **实锤**：
  - `savedSummary` 被明确定义为只有 `未选择模型` 或 `已选 N 个`，不含任何模型名称或相对草稿的增删。
  - 构造：最新已保存 `[A, B]`，草稿 `[C, D]`。界面显示“设置已被其他改动更新… / 最新已保存：已选 2 个”，面板只显示 C、D 已勾，“已保存 2 个 · 已选 2 个”。用户无法知道最新值是哪两个；`采用最新值` 会直接丢掉 C、D，`保留我的选择` 会用 C、D 覆盖 A、B。三条路里没有任何一条让用户在决策前看到 A、B。
  - R27 M6 要求“给‘最新值’可见只读展示（或 diff）”；v11 补了只读行和两个动作，但只读行只显示计数，仍未闭合“查看最新值”。
- **影响**：多端编辑/回读不一致时仍无法作知情选择；`保留我的选择` 实际是“覆盖最新”，标签未说明，配合只读计数等于盲覆盖。属于本轮“是否真能脱困、无盲覆盖”的中等缺口。
- **最小修正（二选一，推荐 A）**：
  - A）`最新已保存` 改为只读模型清单（例如 `最新已保存（2 个）：providerA/modelA、providerB/modelB`；超过 3 个可 “还有 m 个” + 展开/全部，或直接列全部），并保留 `savedCount` 计数；`保留我的选择` 改为 `保留我的选择并覆盖最新`（或点击后二次确认“将用当前选择覆盖最新已保存的 N 个模型”）。
  - B）至少显示与草稿的差集（`最新会新增：…；最新会移除：…`），否则不允许直接再次保存。
  - 无论哪种：冲突/不一致时 `保存` 在用户选定动作前禁用；`保留我的选择` 后面板清冲突并允许重试保存（覆盖语义写死）。G0-7 增“同数量不同模型”用例，断言用户能看到最新名称后再选择。
- **严重度**：中（并发/回读异常下不能知情决策，存在无提示覆盖）。

### M3 既有 review 8 字段只冻结了“保存”，漏了每个字段的 `恢复默认`（`resetFieldAction`）；可能在对配置状态不可读时继续写配置

- **位置**：v11:136（“全部禁用/阻止保存：SettingsPage/model-whitelist-actions 对 review 行任意保存字段返回 alert…不写配置”）、v11:214 文件清单（未列 `SettingsField.tsx`/`settings-ops.ts`）；COPY:49。源码：`client/workbench/settings/SettingsField.tsx:54,64,71`（switch/select/input 的 `恢复默认` 按钮）、`SettingsCard.tsx:61`（`props.onReset` 调用）、`settings-ops.ts:27-38`（`resetFieldAction` 直接 `form.mutate([unsetOp(field)])`）、`models/params.ts:118-131`（review 卡包含可被用户覆盖的 `reviewEnabled`/`reviewMode` 等字段）。
- **实锤**：
  - `恢复默认` 不走 `saveFieldAction`，而走 `resetFieldAction`；设计只点名“保存字段返回 alert”，未点名 reset；文件清单也没有需要改动的 `SettingsField.tsx`/`settings-ops.ts`。
  - `SettingsField` 当前只能靠 `snapshot.writable === false` 等既有状态禁用，设计没有定义“只锁 review 行”的传入方式；若按现有代码只给 `saveFieldAction` 加守卫，`恢复默认` 按钮在 readError/degraded/viewStatus!=ready 时仍可点击并写 `unset`。
  - 即使实现者把“全部禁用”理解为禁用所有控件，设计没有写清 reset 守卫与文件落点，G0 也只说“review 8 字段禁用/阻止保存”，没有断言 reset 不写。
- **影响**：与“已保存的内容没有被改动”“不写配置”“readError 不写任何内容”直接冲突；用户在错误态看到“已恢复默认值。”而实际配置被改。属于错误态写入守卫不完整。
- **最小修正**：为 review 行设一个显式 `locked`/`readOnlyReason`：`SettingsField`（或 `SettingsCard`）禁用所有输入、保存与每字段 `恢复默认`；同时 `saveFieldAction` 与 `resetFieldAction` 都对 review 行返回统一 alert `无法读取复核状态，暂时不能修改会话回顾设置。`（运行位置用专用句），不调用 mutate；将 `SettingsField.tsx`/`settings-ops.ts` 列入文件清单；G0-7/G0-12 增 DOM/调用断言：点击 reset 不产生写请求、按钮为 disabled。
- **严重度**：中（错误态仍可写配置、成功提示失真）。

### M4 错误态归因仍有三处打架/过宽：refreshFailure 的 `0b` vs 固定句、degraded 把 analyze/view 失败一律说成“复核配置读取失败”、aux 调用未显式传 `settingsError=true`

- **位置与实锤**：
  1. **refreshFailure 两说**：v11:74 与 COPY:135 规定 `viewStatus=error`（查询失败/refreshFailure 且无服务端 readError/degraded 标记）→固定 `无法读取复核状态，请重试。`；v11:167 却写“`refreshFailure` 只是 query 层旧数据刷新失败，Section 视 `viewStatus='error'` 走同 0b/重试，不把旧值当实时”。其中 0b 按 v11:160/COPY:127 是 `复核配置读取失败：无法确认自动复核状态；…请重试。`。一次网络/查询刷新失败会被说成“复核配置读取失败”，且与固定句二选一。v11:74 的“且无服务端 readError/degraded 标记”还会让人在 refreshFailure 时使用旧缓存里的服务端标志，与 v11:167“不把旧值当实时”不一致。
  2. **degraded 归因过宽**：v11:72 明确 `safeReviewView` 包住整个 view 组装（settings + analyze），失败即最小降级载荷；v11:221/G0-12 明确注入 `analyze 抛错`、`view 组装失败` 都走 degraded；COPY:45 也写 `degraded` 含 settings/analyze 等失败。但 v11:160/COPY:127 的 0b 对所有 degraded 一律说“复核配置读取失败”。当 settings 可读、仅 analyze/view 失败时，自动复核可能仍正常运行，用户却被告诉“复核配置读取失败：无法确认自动复核状态”。这是把非配置读取故障说成配置读取故障，与 v10 的 M1 同类。
  3. **aux 调用点漏参**：v11:69 的 `whitelistFailureReason(snapshot, settingsError?)` 在未传 `settingsError` 时回落 `config-invalid`；v11:93 的 aux 只写“`try review.settings()`，抛错→按 `whitelistFailureReason` skip”。若按字面实现（调用单参），仅 `review.settings()` 读错仍会被记为 `config-invalid`，诊断 plain 重新出现“模型白名单配置无效”。自动复核路径 v11:85 已写清 `review-settings-error`，aux 路径没有写 `whitelistFailureReason(snapshot, true)`。
- **影响**：错误归因文案仍会互相打脸/把用户引向错误对象；refreshFailure 与 query 失败两个用户可见句二说；只读失败时自动复核实际可运行却被说成无法确认。
- **最小修正（写死）**：
  - `viewStatus=error` 的定义统一为“本次没有新的成功载荷（含 refreshFailure）”→固定 `无法读取复核状态，请重试。`；只有 `ready` 的新鲜载荷才按 `readError/degraded` 走 0/0b；删掉 v11:167 的“走同 0b/重试”和 v11:74 的“且无服务端标记”歧义（或明确写“缓存标志不参与”）。
  - 0b 改成不指认具体键的中性句（如 `无法读取复核状态：无法确认自动复核状态；模型通过插件工具写技能或记忆仍按白名单配置执行。请重试。`），或给 degraded 载荷加 `cause: 'settings'|'view'` 分别出句；“复核配置读取失败”只用于 settings 读取失败（`review-settings-error` 与 `degraded.cause='settings'`）。G0-12 增 analyze-throw/view-assembly-throw 的 DOM 断言：不得出现“复核配置读取失败/白名单配置无效”。
  - aux 写死 `whitelistFailureReason(snapshot, true)`（或直接复用同一 helper 的明确 reason 分支），G0-12 增 aux 仅 settings 读错断言。
- **严重度**：中（本轮核心的错误归因/不误报；且 0b 是复核页与 Section 的主错误文案）。

### M5 恢复默认“第一步成功、第二步失败”后没有规定刷新视图；host 已 `mode=false`，UI 仍可能显示“已开启/配置异常”，重试与开关状态都可能用陈旧 `modeOn`

- **位置**：v11:144（只写“modeOn===true/null 安全顺序：先 set mode=false…成功后 unset list…失败→mode off+名单保留、`已关闭白名单模式，但清空模型白名单失败；请重试。`…只要重置成功…view 刷新”）；COPY:65。
- **实锤**：
  - 该路径第一步已经写入 `mode=false`；第二步 `unset list` 失败后 host 状态是“模式关、名单保留、运行位置不变”。设计只对“重置成功”规定关面板/清草稿/刷新 view，对 partial failure 没有规定 config snapshot/view 刷新或 `modeOn` 更新。
  - Section 的开关/警告由 `whitelistView` 渲染：若 controller 不刷新，`modeOn` 仍为 true（原 normal/on-invalid）或 null（原非布尔）。UI 会显示“已开启”或“白名单模式配置异常”；而 alert 同时说“已关闭白名单模式，但清空模型白名单失败”。对 modeOn=null 尤其严重：host 已是合法 false，写门放开、自动复核回 legacy，UI 却仍宣称配置异常/写入会被拒绝。
  - 重试时若沿用陈旧 `modeOn=true/null`，会再次走“先 set false 再 unset”路径而不是已经关模式后的 unset；确认句/失败句也可能不匹配（再次问“关闭白名单模式并清空…？”）。虽因 set false 幂等通常仍能脱困，但中间状态与提示相互矛盾，用户无法判断当前保护是否仍生效。
- **影响**：恢复默认失败路径（部分写入）是用户脱困的关键分支；UI 显示与真实安全状态相反，且“只要重置成功才刷新”覆盖不到。
- **最小修正**：规定 partial failure 后立即刷新 config snapshot+view（保留面板/草稿/名单），以新 view 更新 `modeOn=false` 与警告；成功文案保留“已关闭…但清空失败，请重试”，下一步按 `modeOn=false` 只做 unset（或维护明确的“待清空”重试态，不重复写 mode/不重复确认“关闭”）；`打开选择模型`/开关/恢复默认状态同步更新。G0-7/G0-12 增 modeOn=true/false/null × set mode 成功 + unset 失败 的注入断言（DOM 开关/警告、host mode=false、重试只 unset）。
- **严重度**：中（错误恢复路径的可见状态与真实写入状态相反，可能误判写保护）。

### M6 route-unreadable 两句都让用户“检查整理设置”，但 `curatorProvider/curatorModel` 明确不在整理设置卡里；用户被引向无法修复的地方

- **位置**：COPY:186-187（nominate/condense route-unreadable 均写“请检查整理设置后重试。”）；对照 COPY:208（`curatorProvider/curatorModel` 是 E2 none、**不在设置卡**，只能改 profile 配置或让默认模型在目录可见）；源码 `client/models/params.ts:95-105`（“整理规则”卡只有 `llmReview`、`curatorReviewMaxTokens`、`curatorReviewTimeoutMs`、间隔/过时等，没有 provider/model）。
- **实锤**：
  - 用户看到“无法读取负责挑选的模型配置。请检查整理设置后重试。”，进入“整理规则”卡只能改“用模型挑选”开关、上限、超时，无法修复 provider/model；关掉“用模型挑选”只是绕过 nominate，不修复 condense，也不是“检查”路由配置。
  - 同句前半的归因是对的（“负责挑选/改写的模型配置”），与 read-error 的“模型白名单配置。请检查配置服务”能区分；问题在下一步指向错误设置面。设计自己在 COPY:208 承认该路由不在设置卡，形成直接矛盾。
- **影响**：route-unreadable 这个新增归因的唯一用户可见恢复指引不可执行，用户会在设置里反复找一个不存在的字段；README/排障也容易被带偏。
- **最小修正**：两句都改为指向真实位置/如实说明：例如 `…无法读取负责挑选（改写）的模型配置。请检查 DSH 配置中的整理模型设置后重试（当前版本不在本页设置）。` 或至少 `请检查整理模型配置后重试。` 并在“更多说明/发布记录”写清该路由只在 profile 配置；不要写“整理设置”。同步诊断 plain、COPY 8 语和 G0-11（G0-11 已要求默认路由 profile 路径，把用户文案与该路径对齐）。
- **严重度**：中（错误归因后的恢复指引不可执行，属于产品/文案准确性）。

---

## 二、低严重度 / 可选（不单独阻塞）

- **L1 `feedbackDegraded` 时“反馈”统计仍可能显示 0；设计正文只替换了反馈区，未写统计值处置**：v11:73 只说反馈区显示失败句、不显示“还没有反馈记录”；COPY:137 括号写“替换‘反馈 0/还没有反馈记录’假空态”，但未写统计显示 `—` 还是隐藏。源码 `Review.tsx:41` 统计直接取 `model.feedback.length`，实现若只改反馈区，仍会得到“反馈 0”。建议在设计正文写明统计显示 `—` 或隐藏，并加 G0-12 DOM 断言（原文已点名“反馈 0”，属接近阻塞的歧义，修起来很小）。
- **L2 “卸载 dirty/busy 阻止”没有落点，关闭设置页可能静默丢草稿**：v11:151 写“折叠/卸载 dirty/busy 阻止”，v11:212 只规定 `SettingsPage` 做折叠拦截；文件清单未列宿主关闭/工作台导航守卫。`client/index.ts:69` 的 `SettingsHost` 由平台设置面板挂载/卸载，插件侧没有 before-close 契约；COPY 也没有“离开会丢弃未保存修改”的确认句。建议明确“仅保证折叠拦截”，或在可支持的范围内加关闭/离开确认；G0-7 增关闭设置页用例。若平台确实无法拦截，不应在文案/设计里承诺“卸载阻止”。
- **L3 正常保存成功路径未明写，冲突态 `保存` 是否禁用未写死**：v11:152 只规定冲突/写失败/回读失败；正常“写成功+回读一致”没有写关面板/清草稿/刷新 view/`已保存。`（只在回读刷新分支出现）。另冲突/不一致显示 `采用最新值`/`保留我的选择` 时，未写 `保存` 在用户选择前禁用，也未写 `保留我的选择` 是否清冲突、是否直接保存还是仅启用保存；按字面可实现成“更新 revision 后保存按钮仍可点”，用户未点“保留”也会覆盖。建议补状态表；不阻塞但能消除 R27 M6/L4 的尾巴。
- **L4 面板重试会丢弃草稿只在事后告知**：COPY:46-47 的成功回执是“已重新读取配置；未保存的修改已丢弃。”；事前没有“重试会丢弃未保存修改”的提示/确认。属于 R27 L4 的残留，建议在面板错误句尾加半句或在重试前确认；不阻塞（用户本来也无法保存该草稿）。
- **L5 G0-11“真实 timer/默认路由 profile 路径”仍不精确**：v11:130、221 仍只写“自动 tick 真实 timer（启用 llmReview、绕过 first-run 门）”，未写是 fake timer 驱动真实 `setInterval` 回调/临时短 interval，还是直接调 `service.run()`；COPY:208 仍只写“改 profile 配置”，没有具体 profile 文件/键路径。G0-11 明确要求结果回写，方向可接受，但“真实 timer”和“默认路由路径”应在实现前写清断言方式与键位置，否则证据易被弱化（不阻塞设计骨架）。
- **L6 文案/计数/元数据尾部未清**：v11:229 写“文案以 COPY-DECK v10 为准”、v11:226 标题“（v10）”；v11:43 引用“发布门槛 §7.4”但 v11 无 §7.4（发布在 §5）；v11:177 更多说明与 COPY:20 仍非逐字（“只在前台会话（…）里” vs “只在前台会话里…——…”；“包括” vs “含”）；COPY:152 仍保留旧“`models` 只显示 provider/model”措辞；COPY:197 仍“约 110–140 条”而未附逐条 key 清单（母稿中带中文的反引号片段去重约 245 个，含组合句/说明，不能直接等同 key，但预算估计确实偏松）。这些不影响方案成立，但会拖实现对齐测试，建议冻结前清一次。
- **L7 冲突刷新失败无独立文案**：冲突后“保草稿、刷新最新 revision/view”若刷新本身失败，未规定是留在冲突态、`刷新失败，请重试。`，还是走 `viewStatus=error` 的固定句；只要保存仍带旧 revision 就不会盲覆盖，故低。
- **L8 `savedCount` 在 on-invalid 时只数合法子集**：COPY:91 定义 `savedCount=view.models 数`，而 `view.models` 是合法子集；坏名单 2 合法 + 1 坏条目时会显示“已保存 2 个 · 已选 2 个”，与“已保存”原始名单 3 项不完全对应。on-invalid 警告在场，且坏条目不显示为可选模型，故低；可写“已保存 N 个有效模型”或明确口径。
- **L9 文档面板已开时 `viewStatus=error` 的处置空白**：COPY:46-47 只规定面板已开遇 readError/degraded；若面板打开期间查询层 refreshFailure（无服务端标志）使 `viewStatus=error`，冻结/关闭/重试/丢弃草稿规则未写。若实现按 readError/degraded 同冻结尚可，但应写进状态表，避免面板继续可保存。

---

## 三、文字线框 / 应有状态表（针对上述缺口）

### 3.1 错误归因与 viewStatus（统一表）

| 故障 | 自动复核 | 诊断 plain | 复核页/Section | 写门 / curator | 来源 |
|---|---|---|---|---|---|
| 白名单两键读不到 | skip `read-error` | “模型白名单配置无法读取” | 0：无法读取模型白名单配置…请重试 | 写门 deny read-error；curator on→gate read-error | v11:85,93,173；COPY:44,126,144 |
| 白名单可读，仅 `review.settings()` 读错 | skip `review-settings-error` | “复核配置读取失败，无法确认自动复核状态” | degraded 0b（若 0b 中性化则同句） | 写门按白名单快照；curator 不受影响 | v11:69,85,173；COPY:143,145 |
| 白名单可读，仅 analyze / view 组装失败 | 自动交付不依赖 analyze，可能正常 | 无 skip 诊断 | **当前 0b 说“复核配置读取失败” → 归因过宽；应中性/区分 cause** | 写门按白名单快照；curator 不受影响 | v11:72,160,221；COPY:45,127 |
| 白名单可读且 on，治理路由读错 | 与 curator 无关 | curator skip `route-unreadable`（不是 read-error） | 复核页不显示 curator 错误 | curator/condense：gate deny `route-unreadable` | v11:115,128,186-187；**v11:131,187 需改** |
| 查询层失败 / refreshFailure（无新载荷） | — | — | 固定 `无法读取复核状态，请重试。`（不用 0b） | 既有 8 字段禁用/阻止写（含 reset） | v11:74,167；COPY:135 |
| 白名单坏值/非布尔/空 | config-invalid / empty-list | 对应句 | 对应警告与修复入口 | 写门 deny；curator deny | v11:135-146 |

### 3.2 `最新已保存` / 冲突与回读不一致（当前缺口）

```
当前：
  设置已被其他改动更新，请查看最新值后再保存。
  最新已保存：已选 2 个                         ← 用户看不到是哪两个
  [采用最新值] [保留我的选择] [取消]
  （草稿 [C,D] 仍勾选；保存是否可用未写）

应为（最低）：
  设置已被其他改动更新，请查看最新值后再保存。
  最新已保存（2 个）：providerA/modelA、providerB/modelB   ← 只读、与草稿区分
  [采用最新值]（draft=最新，revision=最新，清错误，留面板，按 §3.5 复检）
  [保留我的选择并覆盖最新]（清除冲突，更新 revision；二次确认或明确覆盖）
  [取消]（dirty 则按放弃确认）
  选择动作前禁用“保存”，避免未选择即覆盖。
```

### 3.3 恢复默认失败的中间态（应写死）

```
modeOn=true 或 null，用户确认“关闭…并清空”：
  1) set mode=false 成功
  2) unset list 失败
  host：mode=false；名单保留；运行位置不变
  必须：刷新 config/view → modeOn=false；开关显示关；警告显示“已关闭白名单模式，但清空模型白名单失败；请重试。”
        （modeOn 原 null 时不再显示“配置异常”，改为模式关+名单坏的中性提示）
  面板/草稿保留；再次重试只 unset（不再写 mode，不再确认“关闭”）
```

### 3.4 既有 review 8 字段的写冻结（应写死）

```
readError || degraded || viewStatus!=='ready'：
  字段输入/开关/选择：disabled（或阻止并明确提示）
  每字段 保存：不调用 mutate，alert 统一句（运行位置用专用句）
  每字段 恢复默认：不调用 resetFieldAction/unset，同样禁用+alert
```

---

## 四、替代建议（不改需求前提）

- **错误归因**：用一张纯函数表（fault → reason → copyKey）统一自动/写门/curator/诊断/UI；`review-settings-error` 与 `route-unreadable` 各自只由一个 enum 产出。若不想加 `degraded.cause`，0b 可直接改成中性“无法读取复核状态…”，牺牲一点排障精度换取不误报。
- **最新值**：若面板空间不够，`最新已保存` 至少展示与草稿不同的模型名（差集）并让 `保留我的选择` 带“覆盖”字样；`采用最新值` 前可在行内直接看到结果，避免先丢再后悔。
- **既有 8 字段**：与其在 `saveFieldAction` 里逐个判断，不如让 `SettingsCard` 为 review 行传一个 `lockedReason`，`SettingsField` 统一禁用/拦截保存和恢复默认，少两条路径分叉。
- **恢复默认**：把“关闭并清空”做成可重入状态机（`modeOff` 成功后记录 pendingUnset），失败后视图从真实 snapshot 重建；重试只做未完成的一步。
- **route-unreadable 提示**：把它当作“配置位置在 profile，不在本页”的说明句，和 G0-11 实际路径同源；不要在用户文案里重复一个不存在的设置入口。

---

## 五、仍成立（本轮认可，不要求推翻）

- **三种归因的文案本身大体分得清**：read-error 不含“加入白名单/不在白名单”（COPY:181/185/187、170-171）；route-unreadable 说“负责挑选/改写的模型配置”；review-settings-error 的 plain（COPY:145）与 0b 不再说“白名单配置无效”。问题只在 v11:131/187 的分支矛盾、0b 过宽、next-step 文案，不是整个方向错误。
- **readError/degraded 主错误态**：v11:74/136/167 已把固定 `无法读取复核状态，请重试。` 与 0/0b 分层；ReviewPage 短路只显示错误+重试；Section 隐藏自身开关/摘要/选择/保存/恢复默认；`degraded` 不合成 enabled=false/停用/空态；面板已开遇 readError/degraded 两套冻结句+重试成功关面板/丢草稿+`已重新读取配置；未保存的修改已丢弃。除 M3（reset 守卫）与 M4（归因）外，分层正确。
- **反馈/整理局部降级**：`feedbackDegraded` 顶层（数组保留+标志，不放进数组元素）和 `feedback: FeedbackView[]` 不破坏现有契约；COPY 已收录 `反馈数据读取失败，暂时无法显示反馈信息。`、`上次整理结果读取失败，暂时无法显示。`；Section/ReviewPage 不禁用；整理页“上次结果”替换失败句、不伪空态。设计对“反馈 0”的描述仍需补（L1）。
- **最新值的动作与三结果**：`采用最新值`（draft=最新、revision=最新、清错误、留面板并按 §3.5 复检）、`保留我的选择`、`取消` 已定义；`已保存 {savedCount} 个 · 已选 {n} 个` 已进 COPY；写失败保草稿可重试；写成功回读失败显示 `保存结果未确认；请刷新状态核对。`+`刷新状态`，保存禁用；刷新一致/不一致/失败三结果与 `最新已保存` 载体已写。M2 仅要求把“看到值”做实。
- **开关/恢复默认/非布尔 mode**：modeOn 三态与“关闭直接写 false、开启才查 enable”的区分成立；modeOn=null 隐藏开关/字段、保留 `打开选择模型`+`恢复默认`，仅恢复默认能写 false+unset；坏名单 `draft=savedValid` 修复态可重置、用户改勾选禁用、busy 提示、确认默认焦点取消/Esc 回按钮、成功清理（含仅坏条目修复态）已写；空列表不能开启；只允许 aux 且不自动改运行位置；`reviewModeDraft` 等值/被拒/恢复已保存值规则清楚。M5 仅补 partial failure 刷新。
- **10 条 curator 句与工具模板**：原 8 条 op×reason 在 v11:119-126 与 COPY:178-185 逐字一致；route-unreadable 两句在 v11:127 与 COPY:186-187 逐字一致；read-error 句不含“不在白名单/加入白名单”；`action=unknown`、5 reason×2 tool、`[PROTECTED]`/双语路径/tool/action/model 或 unknown/do not retry/无省略号均定稿；`feedback/pin/unpin` 属写、`--deep`/learn/文件/shell/run_code/外部同步边界、手动 review 弱写仍拒均在更多说明/矩阵中。问题只在 M1 分支、M6 指引与“8 条”计数。
- **诊断**：JSON string detail、`roundModels/whitelist/disallowed` 截断、plain 与 raw 回退、未知 code 原样、200 条进程内不持久、`仅本次运行期间保留，重启清空`、不展示 lastSkip/lastDenied、不承诺模型会转述——均诚实且可验收；`AREA_PLAIN` 与动态 key 清单、静态测试方向正确。
- **发布硬门**：真实提供方强轮触发+弱轮跳过/写拒为硬门，拿不到不发布除非用户明确豁免并记录，mock 不可替代；同版本/同 tag host+tools+UI 且 tag 内容断言；registry 新装 fresh profile、新版本号、不混 0.78.0、不移动 v0.78.0；三层验收；G0-5/7/8/11 回写；rc5 fresh 设置页 baseline；桌面/8 语母语/390/暗色/读屏不声称；G0-11 默认路由 fresh 不可见即停下升版。这些方向正确，仅 L5 的 timer/profile 路径需再写实。
- **8 语与可访问性**：母稿唯一、旧“启用自动检查”废弃、旧 `models` 待清；`t('中文')` 与动态 key 分离清单、8 语非空/占位符/非 zh-ja 中文校验、390 de/ru、暗色、读屏、读屏/焦点/aria/44px/内滚均已列；`feedbackDegraded`/`reportDegraded` 两句已进母稿，不再重演 v10“用户可见句不在 COPY”。

---

## 六、需验证 / 未验证

- **实锤（可直接对读设计/COPY/源码）**：M1-M6 与 L1-L9 的文本/源码矛盾均来自 v11、COPY v11、`Review.tsx`、`SettingsField.tsx`、`SettingsCard.tsx`、`settings-ops.ts`、`params.ts`、`index.ts`；不依赖真机。M3 的 reset 路径由现有源码直接证实；M4 的 analyze 抛错由设计自身 G0-12 证实；M6 的“设置卡无路由字段”由 COPY:208 与 `params.ts:95-105` 互证。
- **需实现后真机验证**：M1-M6 修完后的实际 UI 行为与 8 语；G0-1..15 全部；refreshFailure/无缓存/有缓存、readError/degraded/analyze 故障注入的 DOM；保存回读三结果、同数量不同模型的“最新已保存”、冲突态保存禁用；reset 按钮不写；恢复默认 partial failure 后开关/警告/重试；关闭设置页/工作台导航时草稿是否保留；feedback 统计显示；route-unreadable 的设置在 UI 中实际路径；G0-11 真实 timer 与默认治理路由 profile 路径；真实模型强轮/弱轮/写拒；桌面/8 语母语/390/暗色/读屏仍均未验（v11:228-229 已如实列出）。
- 本轮不做发布判断：仅设计评审，按“未验证不虚构证据”口径，不将任何未跑项当已通过。

---

## 七、必须修清单（最小修正，按优先级）

1. **M1**：统一所有 route 读错为 `route-unreadable`（v11:131/187 改掉）；把“8 条/8 组”全部改 10（v11:118/221、COPY:177），G0-11 覆盖两组 route-unreadable。
2. **M2**：`最新已保存` 从“只数量”改为可见的模型名/差集；`保留我的选择` 明示覆盖或二次确认；选择前禁用保存；G0-7 增同数量不同模型用例。
3. **M3**：review 行写冻结覆盖每字段 `恢复默认`（`resetFieldAction`）与所有输入；`SettingsField`/`settings-ops` 纳入改动清单；G0-7/12 断言 reset 不写、按钮禁用。
4. **M4**：统一 `viewStatus=error`/refreshFailure 的固定句，删掉“走同 0b”；0b 对 degrade 通用化或区分 cause，不再把 analyze/view 失败说成复核配置读取失败；aux 显式 `whitelistFailureReason(snapshot, true)`；G0-12 增断言。
5. **M5**：恢复默认第一步成功/第二步失败后立即刷新 view/config，更新 modeOn/style/warning；重试只做未完成 unset；G0-7/12 覆盖 true/false/null。
6. **M6**：route-unreadable 两句的“请检查整理设置”改为真实位置（profile/DSH 配置中的整理模型，不在本页）或如实说明；诊断 plain 同步。
7. **同轮清低项**：L1 反馈统计明确 `—`/隐藏并加 DOM 断言；L2 处理/删去“卸载阻止”承诺；L3 写正常保存成功路径与冲突态保存禁用；L4 面板重试前告知丢草稿；L5 G0-11 写实 timer 断言方式与 profile 路径；L6 清 v10 引用/§7.4/更多说明逐字/旧 `models`/key 清单；L7/L8/L9 按需补状态表。

**结论**：v11 的骨架、错误分层、modeOn/坏名单恢复、10 条 curator 完整句和发布硬门值得保留；但 M1-M6 是实锤的错误归因/错误态写入/可见最新值/恢复中间态/错误恢复指引问题，存在中阻塞，故本轮 **changes-required**，不通过。修完上述最小项后可重新冻结升版，另起全新独立评审。
