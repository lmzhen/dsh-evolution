# R51 · 产品 / 语义 / 发布 / UX 独立评审（v18 冻结稿）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v18.md`，sha256 `719ac387bb153995a758e24d4de126596b2b9346b2ea176d1cf913224aca0e7f`；`audits/model-whitelist/COPY-DECK.md`，sha256 `81c4ec9e1fa45978b113852331d3198427a5cb42c138b927e454d97daf7d487a`。本轮实算两哈希，与派发值一致；两文件全文读完（259 / 214 行）。
- 透镜：产品 / 语义 / 发布 / UX。只读审查，只写本文件；未实现、未跑宿主/浏览器/安装/真实模型/截图；不引用未在本轮核过的他人结论。
- 本轮亲自对读的源码：`client/workbench/settings/SettingsField.tsx:23-79`、`settings-ops.ts:14-38`、`Review.tsx:1-80`、`query.ts:70-130`、`core/transport.ts:112-205`、`platform/op-kit.ts:1-82`、`platform/routes.ts:219-236,336-395,570-580`、`rows/review.ts:90-234`、`domain/review/service.ts:160-167,334-415,587-604`、`domain/review/model.ts:80-95,123-139`、`domain/review/aux-delivery.ts:14-60`、`platform/config-schema.ts:157-161`、`platform/curator-model.ts:14-30`、`domain/curator/service.ts:160-166,266-278`、`domain/curator/run.ts:235-257`、`client/i18n/param-copy.ts:30-37`；rc5：`packages/client/ui-settings/src/client/config-form.ts:123-155`、`packages/client/ui-settings-models/src/client/operations.ts:87`、`packages/api/settings-controller/src/index.ts:154-208`、`packages/settings/settings/src/index.ts:350-410`。仓库 HEAD 本轮未重算。

- **Verdict：`changes-required`（0 高 / 3 中 / 13 低）**

一句话：v18 对 I2、inactive 有缓存、readError>degraded、feedback/report 局部降级、modeOn null 空名单、发布硬门等主路径的修复成立，未发现新的高严重度阻塞；但 **“恢复默认/恢复已保存值”的重置语义在 v18 新增了规范对源码的实锤冲突**，**保存失败与冲突的判别在 rc5 `mutate` 上不可按文本实现**，以及 **主设置 hint 对 aux 的承诺被默认行为反证**。三项均是小改即可闭合的中阻塞，故本轮不放行。

---

## 一、中阻塞（必须改；位置 + 最小修正）

### M1 · “恢复默认 / 恢复已保存值 / 修复态 dirty”三处语义冲突（新引入）

- **实锤 1（标签错误）**：`COPY-DECK.md:21` 写「字段级 `恢复默认`（实际按钮叫 `恢复已保存值`，与子节级 `恢复默认` 区分）沿用现有位置」；`MODEL-WHITELIST-DESIGN.v18.md:143` 又写既有 review 字段「与每字段 `恢复默认`（`SettingsField` 的 reset 走 `settings-ops.resetFieldAction`）」。实际源码 `SettingsField.tsx:54,64,71` 的每字段 reset 按钮一律是 **`恢复默认`**，`settings-ops.ts:27-38` 执行的是 `unset`；源码中不存在「恢复已保存值」。v18:162 的 `恢复已保存值` 是 **运行位置草稿** 的丢弃动作，不是配置字段 reset。
  - 若按 COPY 实现，要么把共享 `SettingsField` 的字段 reset 改名——直接误导为“恢复已保存值”，实际却 unset 到默认（例如已保存 `reviewEnabled=true`，点它会回到默认 false，关掉自动复核）；要么只改 review 字段，与其余 6 卡不一致；要么留下 COPY/实现/测试三方不一致。这不是纯措辞，是**动作语义与按钮名字相反**。
- **实锤 2（reset 禁用条件）**：v18:149 把 reset 禁用条件写成「用户改了勾选（`draft !== savedValid`）」并明确「仅 `invalidCount>0` 且 `draft===savedValid`（修复态）**允许重置**」；但 v18:159 写「`invalidCount>0` 时 `dirty=true`」，COPY:54 又写「仅用户改了勾选的 `dirty` 时恢复默认禁用提示」。坏名单面板一打开 `dirty` 即为 true，按 COPY 的 `dirty` 实现会把**唯一正常修复态的 reset 禁掉**，与 v18:149 及“恢复默认是坏名单/模式异常修复出口”的流程相反。设计给了表达式，COPY 给了另一个谓词；这是规范矛盾，不是实现者能自行猜的细节。
- **仍成立**：空+无草稿+modeOn true 仅关模式；modeOn null 空名单只 `set mode=false` 不清空；非空/invalid>0 先关后清的顺序、部分失败和重试路径；dirty 面板不影响 on→off。这些无需推翻。
- **最小修正**：
  1. 恢复既有字段 reset 的名称 `恢复默认`（不改共享 `SettingsField`）；`恢复已保存值` 只保留给 `reviewModeDraft` 的丢弃动作；子节级 reset 用位置/`aria-label`（如“恢复白名单模式默认设置”）与字段级区分，不靠改名。
  2. 在状态里拆两个谓词：`selectionChanged = draft !== savedValid`（决定 reset 禁用与 `先保存或取消…` 提示）与 `dirty`（保存/折叠/Esc 守卫，坏名单打开即 true）。reset 只用 `selectionChanged`；COPY:54 改写为“仅用户改动勾选（排除只读修复态）时禁用”。
  3. G0-7 加：坏名单 panel 打开且未改勾选 → `恢复默认` 可用并走清理确认；改任一勾选 → 禁用+提示；字段级 reset 仍叫 `恢复默认`。

### M2 · `mutate === false` 被一律当“冲突”，与 rc5 失败模型不符

- **规范**：v18:161「`mutate` 返回 `false`/拒绝→冲突句（保草稿、刷新最新）；reject/传输失败→保存失败句」；COPY:63-64、91-92 据此把「保存失败，请重试。」与「设置已被其他改动更新，请查看最新值后再保存。」分成两条路径。
- **实锤**：rc5 `ConfigForm.mutate`（`packages/client/ui-settings/src/client/config-form.ts:129-138`）在 `response.ok === false` 时统一 `recover()` 后 `return false`；`response` 是 `remote.settings.mutate` 的结果，宿主 `settings.mutate` 的拒绝包含真正的 `SettingsConflictError`，也包含 schema/volatile/配置编辑失败、服务不可用等非冲突错误（`settings/src/index.ts:370-393`、`settings-controller/src/index.ts:198-209`）。也就是说 **false 至少不是“冲突”的同义词**；只有抛出的 reject 才是 reject。若生成 remote 把传输失败以 `{ok:false}` 返回，也落进 false；若其抛错才落进 reject。设计没有“false 后比较 revision 才判冲突”的步骤，直接按文本实现会把非冲突失败显示成“别人改了设置”，并把用户引进采用最新值/保留选择的分支。
- **影响**：这是新保存/冲突/回读三段闭环的核心判别；错误冲突句会误导用户放弃自己的草稿或怀疑他人改动，且「保存失败，请重试。」在真实宿主拒绝/失败上可能永远不出现。
- **最小修正**：`mutate` 返回 false 后，先读取最新 config snapshot 的 `revision` 与已保存集合：**只有** relative baseline 的 revision/已保存值确实变了，才走“冲突”只读块；否则保面板/草稿、显示 `保存失败，请重试。`（不进入采用/保留动作）。只有 reject/传输异常直接走保存失败。若平台不暴露足够区分信息，明确以“未保存成功，可能被他人改动”的中性句兜底，不承诺 false 即冲突。G0-7 注入：真实冲突、非冲突宿主拒绝、传输失败三路，断言各自文案与按钮。

### M3 · 主设置 hint 的绝对承诺“不写进当前对话”被默认行为反证

- **规范**：COPY:33 / v18 的 `reviewMode` hint 写「默认在插件内辅助运行（后台完成，不写进当前对话）」。这比“复核正文不进当前对话”更强。
- **实锤**：rc5/仓库 `platform/config-schema.ts:158-161` 默认 `reviewNotice='errors'`、`reviewWakeInject=true`；`domain/review/model.ts:90-95` 的 `errors` 对任何非 completed 结果（partial/failed/aborted/timeout）放行；`domain/review/aux-delivery.ts:50-60` 在放行时构造 `self-improvement review finished (...)` 通知并 `agent.followup`（默认）或 `agent.inject` 进当前会话。**默认就能把结果通知写进当前对话**；只有非 completed 且通知设置被改为 off 才不写。用户完全可能按 hint 选择 aux 来避免对话被打断，结果复核失败时被注入/唤醒。
- **最小修正**：改为“默认在插件内辅助运行（复核过程不写进当前对话；结果是否作为通知发到对话，由「结果通知」设置决定）”，或至少删掉“不写进当前对话”这个无条件括注；同步 8 语与 `reviewMode` 相关测试。`inject` 的“会把复核写进当前对话”可保留，但也要说明通知设置同样作用于结果通知。
- **不阻塞部分**：是否将“结果通知”默认值改为 off 属产品选择，不在本轮要求；只要求文案不再作绝对承诺。

---

## 二、低严重度 / 可选清单（不阻塞；按影响排序）

| # | 位置 | 问题（实锤/规范） | 最小修正 |
|---|---|---|---|
| **L1** | v18:186 = COPY:20；v18:80,82,84；`service.ts:334-415` | **“例如当前会话原本不会自动复核，开启白名单也不会让它开始”是同义反复，不是可自查的例子。** 但“只在前台会话里触发自动复核”对非 completed × 非前台仍成立：该交集走既有 `turnEnd`，只做 notice/debt/state 记账，不产 plan、不注入、不记白名单诊断（`service.ts:334-415` 仅 completed 产 plan；`rows/review.ts:131-170` 只在 plan 时 inject）。用户不可见，无需在更多说明里另加 turnEnd 例外。 | 例子换成可观察条件，如“当前会话用不到技能/记忆工具时，原本就不会自动复核”；G0-14 加非 completed × 非前台断言（无 plan/无诊断）。 |
| **L2** | v18:131；COPY:162、88、91-92、164-177 | **重名消歧仍只给 `{savedNamesFull}`。** chips、`最新已保存：{savedNames}`、`{draftOnly}`/`{savedOnly}`、`采用最新值` 的“将丢弃/恢复”只写“显示名或 id”；同一显示名跨 provider 并存时，确认句不能指出是哪一个模型。`{savedNamesFull}` 已承认重名问题，其余列表却未继承。 | 把“列表内出现同名显示名时以 `provider/model` 消歧”提升为 chips/`savedNames`/差异/动作提示共用规则；G0-15 加跨 provider 重名快照。 |
| **L3** | v18:131、161；COPY:35、88、91-92、162 | **坏名单计数公式 `{m}=总数−3` 的“总数”未定义。** `savedCount=count+invalidCount`，而 `savedNames` 只列合法模型并另追加 `另有 {invalidCount} 个无效配置`。若“总数”取 savedCount，4 合法+2 无效会显示“前 3 名+还有 2 个”，实际只剩 1 个合法；若取 count，则 `已保存 {savedCount} 个 · 已选 {n} 个` 的冲突计数行又未带 `（含 {invalidCount} 个无效配置）`，只靠上方“另有”。 | 明确 `{m}=max(count−3,0)`，`savedCount=count+invalidCount` 分列；G0-15 断言 3+ 合法+2 无效；冲突/回读不一致的计数行在 invalidCount>0 时同样追加括号注记或把 `另有` 放在同一行。 |
| **L4** | COPY:162、169-171；v18:101 | **empty-list 的未知模型占位仍不一致。** 说明写“model 可填实际或 unknown”，但 memory/skill_manage 模板写 `model=<provider>/<model>`；config-invalid/read-error 写 `<provider>/<model or unknown>`，model-unknown 写 `model=unknown`。而判定顺序中 on-empty 先于 route undefined，empty-list×未知模型确实可达。 | 明确“model 未知时整个值写 `unknown`，不保留斜杠”；empty-list 两模板并入 `<provider>/<model or unknown>`，或加逐字规则；G0-15 补 empty-list×unknown 两工具快照。 |
| **L5** | COPY:44、128、175-177；v18:168-169 | **readError 下一步仍只有“请重试或检查配置”。** Section 只有重试按钮，不告诉 C 端去哪里检查、仍失败怎么办；工具句 `Open Settings → … → 白名单模式 after checking the configuration; do not retry.` 的 `after checking…` 修饰不清，且“检查后重试”与 `do not retry` 语用相抵。 | 用户句补“请重试；仍失败请重启 DSH，或查看诊断页/启动日志。”；英文拆成“Check the configuration, then retry once. If it still fails, restart DSH and check the startup log; do not keep retrying.”；8 语同步。 |
| **L6** | COPY:50 vs COPY:130、203；v18:147、170 | **非布尔 mode：Section 用“模型白名单模式配置异常”，ReviewPage 优先级 1 用“模型白名单配置无效”，COPY:203 又要求“统一「配置无效」”。** 同一故障两种术语；Section 的“异常”更准确（名单可能合法），但规则自相矛盾。 | 统一为“模型白名单配置无效”，Section 可加“（模式值格式异常）”；或 COPY:203 改成“名单坏统一配置无效；模式值非布尔用模式配置异常，ReviewPage 按配置无效汇总”。 |
| **L7** | v18:231（G0-12）；`domain/review/service.ts:160-167`；`client/workbench/pages/Review.tsx:56-57` | **坏 `review.last` JSON 非降级→假空态。** `parseJsonObject` 自捕获返回 null，`lastRunPresent=false`，页面显示“还没有复核记录。”；而 feedback/report 损坏已有局部失败句。它不影响白名单/自动复核当前判定，属历史元数据；但违反“不假空态”的一致口径。 | 二选一：① 解析层区分“缺失”与“存在但坏”，仅后者显示中性“上次复核记录不可读”，其余内容保留；② 明示这是既有边界并接受“无记录”语义（G0-12 文档写清），不再宣称所有读取失败都有降级。不建议为此把整页降级。 |
| **L8** | v18:74；COPY:137；`client/workbench/pages/Review.tsx:28-31,47` | **inactive + 旧缓存 + 旧 payload 带 readError/degraded 时，“旧内容”与“不显示错误句”两说。** “有旧缓存=旧内容+刷新失败提示”会保留旧的 readError 句子；`v18:74` 同句又说“不显示错误句”。 | 写死：inactive 时不渲染旧白名单 0/0b（只保留旧的非白名单内容+刷新失败）；G0-7 加旧缓存 `ok/readError/degraded` × 路由 unmounted 三组。 |
| **L9** | COPY:18、38；v18:38；COPY:20 | **主路径（子节说明/当前效果）仍不提 curator 模型步骤会跳过**，只在折叠“更多说明”和事后 skip 消息里出现。用户开启后自动整理突然跳过模型挑选，可能认为是另一件事。 | 在子节说明或“当前效果”补半句：“自动整理和手动压缩里用模型挑选或改写的步骤，也只用名单内模型。”8 语同步。 |
| **L10** | v18:231、234；COPY:214、192-193 | **G0-11 仍缺具体 profile 路径、first-run 绕过键/条件、真实 timer 的短间隔/可注入时钟方法；** 只写“改 profile 配置”“启用 llmReview、绕过 first-run 门”“真实 timer”。`curatorProvider/curatorModel` 键名与默认路由 `deepseek-official/deepseek-v4-pro` 已给，fresh 可见性有失败即停的兜底，但实现前 runbook 仍不可直接执行。 | 实现前在 G0-11 runbook 写死 profile 文件绝对路径、两键完整路径、first-run 旁路条件、timer 配置与可判定断言；结果必须回写。 |
| **L11** | COPY:162、92；COPY:74、206 | **无上限名单下的长文本/390 风险未闭合。** `{savedNamesFull}` 明确不截断，`{draftOnly}`/`{savedOnly}` 也按全量列表拼；几十个模型时动作确认句会很长，COPY 只给 chips 规定了 `overflow-wrap:anywhere`，未给确认句/只读块/差异行断行与可读上限。 | 保留“完整覆盖对象”，但规定容器 `min-width:0;overflow-wrap:anywhere`；可把全量名单设为可折叠明细，确认句用数量+可展开完整列表；390 长名单必测。 |
| **L12** | v18:147、152；COPY:50、58 | **modeOn null 仍先劝“打开选择模型核对名单”，但保存合法名单后唯一恢复默认又会清空它。** 确认句已写清“并清空”，不构成无提示丢数据；但流程是“核对→保存→再清空”的无效劳动。 | 文案改为“恢复默认会关闭模式并清空名单，请先恢复默认再重新选择”；或允许合法名单时仅关模式保留名单（仅坏/空时 unset）。 |
| **L13** | v18:234；COPY:206-207、214 | **8 语母语、390 de/ru、暗色、读屏为“截图或明示未验”**，未验可发布但不得声称 UI 已验收；桌面、真实提供方同样列未验。本轮未做界面验证，无证据推翻。 | 发布记录逐项列明；真实模型硬门与同 tag/registry fresh 的发布门保留（见“仍成立”）。 |

---

## 三、状态表与文字线框（依据 v18 + 本轮实读源码）

| 状态 | 判定 | Section（白名单子节） | 既有 8 字段 | 面板（若开） | ReviewPage |
|---|---|---|---|---|---|
| **inactive**：review 服务缺（`SERVICE_UNAVAILABLE`：`op-kit.ts:79-82`）或路由未注册/attach-failed（unmounted/notFound：`transport.ts:137,185-194`）；含旧缓存+refreshFailure | `q.review` failure 分类优先于 error | **不渲染**，无 Note/错误句 | **不冻结**；保存/字段 reset 不弹白名单假 alert | 不适用（Section 消失） | 既有不可用态：无缓存→既有 FailureBlock；有缓存→旧内容 + `刷新失败，仍显示上次读取的内容。`（`Review.tsx:28-31,47`）；旧读错的取舍见 L8 |
| **loading**：首载无 payload 未失败，或 `refreshing===true`（含重试） | `query.ts:86-87` | `正在读取白名单状态…`；不显示假开关/旧值；禁开关/字段 | 冻结/阻止保存与每字段 reset | `正在读取白名单状态…`，全控件冻结；保存中 `aria-busy` | 首载既有 `LoadingBlock`；刷新中不整页换白名单加载句，保留旧内容/刷新态 |
| **active error**：首载失败或 `refreshFailure` 且非 refreshing；旧缓存 readError/degraded 不参与 | `query.ts:104-107` | 固定 `无法读取复核状态，请重试。`+`重试`；隐藏自身开关/字段 | 冻结；alert `无法读取复核状态，暂时不能修改会话回顾设置。`（运行位置另句） | `无法读取复核状态，不能保存修改；已保存的内容没有被改动。…` + 旁注；只关闭/重试 | 短路固定句+`重试`；不把旧缓存当实时、不显示 0/0b/停用/空态 |
| **ready + readError**（degraded 可同真→0） | fresh 成功；`readError` 优先 | 0 句+`重试`；隐藏开关/摘要/选择/保存/恢复默认 | 冻结；同上 | readError 款冻结句+旁注；重试成功→关面板/清草稿/`已重新读取配置；未保存的修改已丢弃。` | 短路 0 句+`重试`；不显示统计/发现/反馈/空态 |
| **ready + degraded**（非 readError） | 0b | 0b 句+`重试`；隐藏 | 冻结 | `无法读取复核状态，不能保存修改…` 款+旁注 | 短路 0b 句+`重试`；不断言配置读失败、不合成停用 |
| **ready + on-invalid** | modeOn true/false/null 三态；非 readError | true：长警告+打开选择模型/恢复默认，开关开可直关；false：中性句，开关关，开→invalid alert+展开；null：异常警告，隐藏开关/字段，保留修复入口与恢复默认（唯一写 false 出口） | 正常可编辑/保存 | 修复态 `dirty=true`；保存规范化；空草稿拦截；reset 条件见 M1 | 优先级 1（非布尔见 L6） |
| **ready + on-empty** | modeOn true | 已开启但为空句+打开选择模型；开关开可直关；reset 仅关模式 | 正常 | 可配置；空草稿保存被拦 | 优先级 2 |
| **ready + enabled=false**（state on） | — | `自动复核已停用；白名单模式仍会拒绝…` | 正常 | 正常 | 优先级 3 |
| **ready + on + inject + enabled** | 手工 inject | inject 长警告+改为插件内辅助；开关仍开 | 可编辑；保存 inject 被阻止并清草稿 | 正常；reviewModeDraft 阻止开白名单 | 优先级 4 |
| **ready + on 正常**（aux、enabled） | — | `当前效果：仅这 {n} 个模型能自动复核；…` | 正常 | 正常 | 优先级 5 |
| **ready + off**（含坏名单、modeOn false/undefined） | — | 开关已关闭；坏名单中性提示；可预配置/清空/恢复默认 | 正常 | modeOn false 可存空；坏名单可规范化 | 优先级 6 现有 enabled 句；不显示白名单状态 |
| **旧宿主无 `whitelist`** | 兼容 | 不渲染 Section/Note | 不冻结（`viewStatus` 判定见低项，旧宿主 q.review error 时可能误冻结，建议兼容分支跳过冻结） | 不适用 | 现有 enabled 文案 |

```text
会话回顾卡
├─ [8 个既有字段：运行位置/启用自动复核/检查间隔…]  ← inactive 不冻结；loading/error/readError/degraded 冻结
│    每字段 reset = 恢复默认（现有 SettingsField，不改名）
├─ 只允许指定模型自动复核（白名单模式） <section role=group aria-labelledby>
│  ├─ 子节说明 + 折叠「更多说明」（逐字，COPY:20）
│  ├─ 白名单模式 [已开启/已关闭] hint；modeOn=null/readError/degraded/loading/error 隐藏
│  ├─ 白名单模型：未选择模型 / 已选 N 个 + 最多前 3 chips + 还有 M 个；关闭态「白名单模式关闭，暂不生效」
│  │   坏名单：中性提示（关）/ 长警告+[打开选择模型][恢复默认]（开）/ 模式异常+[打开选择模型][恢复默认]（null）
│  ├─ 内联 status / role=alert；面板内联（非 modal）
│  │   三组已选（可见 / 无法核对或 ready 找不到 / 草稿新增找不到）；目录 loading/失败/无服务/provider failures/空
│  │   [刷新模型目录] … 已保存 N 个（含 m 个无效配置） · 已选 n 个 … [保存][取消]
│  │   冲突/回读不一致只读块：最新已保存、差异四态、动作提示、[采用最新值][保留我的选择][取消]
│  └─ 恢复默认（子节唯一；确认/首步失败/第二步失败/仅关失败；不改运行位置）
└─ 兼容旧版脚注
```

> 非 completed × 非前台：走原 `turnEnd`（只记账、无 plan/无注入/无白名单诊断）；非前台 × completed：静默；未审计：顶部静默。更多说明“只在前台触发自动复核”在用户可见层面成立，无需为 turnEnd 记账加例外。

---

## 四、实锤 / 需验证

### 4.1 本轮实锤（规范对规范、规范对源码）

1. 两文件哈希与派发值一致；全文读完。`COPY:20` 更多说明与 `v18:186` 整段逐字一致（`Contains=True`）。
2. 关闭成功句、readError/degraded 0/0b、`无法读取复核状态，请重试。`、`无法读取复核状态，暂时不能修改会话回顾设置。`、`保存失败，请重试。`、`保存结果未确认；请刷新状态核对。`、`已重新读取配置；未保存的修改已丢弃。`、反馈/报告局部失败句均在两文件可检索到。
3. 10 条 op×reason 在 v18:119-127 与 COPY:184-193 逐条一致；read-error 不含“加入白名单”；route-unreadable 指治理路由；condense 各 deny 句均含“技能内容未改动，未写回”；`summaryOf` 不承担 skip（COPY:194）。
4. 每字段 reset 现名实锤：`SettingsField.tsx:54,64,71` 显示 `恢复默认`；`settings-ops.ts:27-38` 的 `resetFieldAction` 实际 `unset`；全库无 `恢复已保存值` 文案。M1 成立。
5. `mutate` 返回 false 的范围实锤：`config-form.ts:134-138` 对任何 `!response.ok` 返回 false，仅 `response.ok` 为 true 才成功；`settings/src/index.ts:370-393` 的 `write` 会因冲突或其他错误抛出，`settings-controller` 统一包装为错误；`ui-settings-models/operations.ts:87` 也按 `!response.ok` 处理失败。M2 成立。
6. `reviewMode` 绝对承诺实锤：默认 `reviewNotice='errors'`、`reviewWakeInject=true`；`model.ts:90-95` 对非 completed 放行；`aux-delivery.ts:50-60` 可 `followup`/`inject`。M3 成立。
7. 坏 `review.last`：`service.ts:160-167` 自捕获→null；`service.ts:592-593`；`Review.tsx:56-57` 显示“还没有复核记录。”。L7 成立。
8. `reportRunId` 三态：`curator/service.ts:161-165` 状态带 reportRunId；`:268-278` `report()` 对空/坏/null 返回 null；`run.ts:249-254` 写入 reportRunId 与 reportArtifactId；v18:128 的“同 base、有 reportRunId 才降级”可实现。L7 不影响 reportDegraded。
9. `feedbackViewOf` 失败包装后，`routes.ts:376` 的 `serviceOf` 仍能在服务缺失时抛 `SERVICE_UNAVAILABLE`；inactive 判定的关键依赖成立。`feedbackDegraded` 局部句、ReviewPage feedback 统计 `—`、`reportDegraded` 只影响上次整理结果，均成立。
10. inactive 有缓存：`query.ts:104-107` 保留 data+refreshFailure；`Review.tsx:47` 现有旧内容+刷新失败 banner；v18:74/COPY:137 的“不冻结 8 字段”已写死；旧缓存带 readError/degraded 的显示仍是 L8 的小歧义。
11. 发布门：v18:234 与 COPY:211-214 明确同版本/同 tag 同时含 host+tools+UI、tag 内容断言、registry fresh 新版本不混 0.78.0、不移动 v0.78.0、三层验收、真实提供方硬门（拿不到不发布，除非用户明确豁免且发布记录写范围，mock 不替代）、G0-5/7/8/11 回写、8 语/390/暗色/读屏/桌面列未验。未发现夸大已验。
12. 更多说明的“非前台×非 completed 走原 turnEnd”不构成用户可见自动复核：`service.ts:334-415` 只有 completed 才可能产 plan；`rows/review.ts:131-170` 只有 plan 才注入/入队。该处只发生既有 notice/debt/state 记账，故“只在前台触发自动复核”不假。

### 4.2 需验证（实现后 / G0）

- G0-1..15 全部未真机；尤其 M1 的坏名单修复态 reset、M2 的三类保存失败、M3 的 aux 失败通知；G0-7 inactive 三对照×有/无缓存×旧 readError/degraded、active-but-error、refreshing、readError+degraded 同真；G0-11 真实 timer/自动 tick 绕过 first-run/condense 真机/reportRunId 三态/fresh 路由可见性；G0-12 局部降级；G0-14 非完成×非前台、未审计、子代理/job child；G0-15 逐条 key/8 语/重名/坏名单计数/empty-list×unknown。
- 8 语母语、390 de/ru、暗色、读屏、800、桌面端、至少一次真实提供方；本轮无截图/DOM/真机证据。
- `viewStatus` 在真实 q.review 缓存/失败/刷新交界的表现；旧宿主无 whitelist 时 `viewStatus` 是否误冻结既有 8 字段（建议兼容分支排除）。
- `review.last` 坏 JSON 的产品口径是否接受 L7；`curator` 全局失败（非 MODEL_WHITELIST）时自动 tick 的静默语义是否与既有行为一致（本轮未验证自动 tick 真机）。

---

## 五、仍成立（本轮认可，不要求推翻）

1. **范围与承诺口径**：白名单 = 自动复核 + 通过插件工具（memory/skill_manage）写技能/记忆 + curator 模型挑选/改写；文件/shell/run_code/外部同步旁路；“合并命令、其他不经模型的用户操作、等待你确认的待处理事项不受影响”；feedback/pin/unpin 属写；只读/搜索放行且仍记 usage/read-evidence；文案用“通过插件工具”，不写“模型完全不能改”；关闭时不下拒绝判断。
2. **开关/模式/默认**：默认关闭；空列表阻止开启；off→on 校验 dirty/busy/reviewModeDraft/inject，不自动改写运行位置；on→off 仅 busy 阻止、不查名单/inject、不自动回滚运行位置；开关写失败两向不乐观+专用 alert+刷新；手工 inject+on 如实显示+警告+`改为插件内辅助`；关闭不改运行位置。
3. **坏名单/恢复默认主闭环（除 M1）**：modeOn true/false/null 三态；modeOn null 空名单只 false 不 unset、非空/坏名单先 false 后 unset；首步/第二步/仅关失败句与重试路径；part-fail 后按 modeOn=false 走 unset-only；成功句/面板关闭/`已选 0`/`已保存` 刷新；空草稿拦截含“保留我的选择”。这些产品设计合理。
4. **readError/degraded/局部降级**：0 优先于 0b；0b 不断言配置读失败、不合成停用；0/0b 不依赖 enabled；仅 fresh 成功走 0/0b；loading/error 固定句与 ReviewPage 首载边界；feedbackDegraded 局部句+`—`；reportDegraded 三态；overview degraded→null；inactive 不假错、不冻结 8 字段（旧缓存带白名单读错见 L8）。
5. **保存/回读/冲突结构（除 M2）**：最新已保存/差异四态/动作三句/最新为空特殊句；采用最新值方向正确；保留我的选择全量名单+空草稿拦截；写成功回读失败五路（未确认、刷新、一致/不一致/失败）；选择前保存禁用；写调用失败保草稿/面板；目录失败不改草稿、不显示空 groups、已保存仍可取消/保存。
6. **ReviewPage/Section 优先级与术语（除 L6）**：优先级 1–6、on-empty/invalid 先于 enabled、enabled 先于 inject 的产品含义正确；`自动复核/自动整理` 区分、`启用自动复核`、`完成时的最少工具调用`、`待处理事项`、`配置`/English `configuration` 基本一致；`reviewHeadline`/`sectionHeadline` 按 surface 取句已写清（不再宣称唯一成品句）。
7. **10 条 op×reason / curator 载体 / off 旧行为**：已逐条一致；`llm.message` 唯一跳过载体；`summaryOf` 不承担；无报告正常、有报告坏才降级；off 不解析 route；全键错误沿用既有失败；自动 tick 真实 timer 才可验。
8. **诊断**：detail 仍 string、JSON 截断 80、200 条环形不持久、`仅本次运行期间保留，重启清空。`；AREA_PLAIN 双语；坏 JSON 回退 raw；不展示 lastSkip/lastDenied，不承诺工作台显示最近拒绝；工具拒绝给予模型完整英文模板+durable info，不承诺用户可见弹窗。
9. **发布/未验证**：同 tag host+UI、registry fresh、不混 0.78、三层验收、真实提供方硬门、G0-5/7/8/11 回写、桌面/8 语/390/暗色/读屏未验声明；本轮未见高严重度发布承诺问题。

---

## 六、必须修清单（进入实现前）

**阻塞（中）：**

1. **M1**：修正 `COPY:21` 的“字段级实际按钮叫恢复已保存值”；保留每字段 `恢复默认`；拆 `selectionChanged` 与 `dirty`，保证坏名单修复态 reset 可用；补 G0-7。
2. **M2**：不得把 `mutate===false` 直接当冲突；false 后按刷新后的 revision/已保存集合判定，冲突才进只读块，否则 `保存失败，请重试。`；补 G0-7 三路注入。
3. **M3**：去掉 `reviewMode` hint 的“不写进当前对话”绝对承诺，说明结果通知受「结果通知」设置控制；8 语同步。

**建议本轮或实现前顺手清（不阻塞）：** L1（更多说明例子）、L2/L3（重名/计数）、L4（empty-list×unknown）、L5（readError 下一步）、L6（配置异常/无效统一）、L7（坏 JSON 假空态）、L8（inactive 旧读错）、L9（主路径 curator 半句）、L10（G0-11 runbook）、L11（长名单/390）、L12（modeOn null 流程）、L13（未验声明）。

**结论：v18 产品/语义/发布/UX 未通过；`changes-required`（0 高 / 3 中 / 13 低）。** 三项中阻塞都是小改可闭合的规范/文案/判别问题，修完后建议只针对 M1–M3 及 L1–L8 的对应断言重新复核，不必重开架构大改；未发现“屎山化”或功能范围失控。
