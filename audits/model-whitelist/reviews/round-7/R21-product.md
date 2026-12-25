# 模型白名单 v8 · 第七轮独立评审（R21 · 产品 / 语义 / 发布 / UX 透镜）

- 评审对象：`MODEL-WHITELIST-DESIGN.v8.md`（sha256 `59b417dd8bbd3023e3e385d4a0c5780b55b7093e718efa941387db71ce303c30`，360 行）；`COPY-DECK.md`（sha256 `64435556307f26f73ba9220264c1dd1c46382d120fef66eec74ba03890dcd90f`，188 行）。两哈希本地重算一致；评审期间未改。
- 代码基线抽查：仓库 `7befffaa3`。我实际读了 `packages/evolution/src/client/workbench/settings/SettingsPage.tsx`、`SettingsCard.tsx`、`client/workbench/hooks.tsx`（`useConfigForm`）、`client/core/queries.ts`（`review.view` 独立查询）、`client/i18n/param-copy.ts:34-35,87-89`（现有 `启用自动检查`、`插件内辅助`/`当前会话（调试）`）。未读的行不引用。
- 方式：只读审查；不引用任何前轮结论作为论据（仅把前轮报告当“曾被指出什么”的对照），所有实锤来自我眼前核过的 v8 / COPY 原文与我实际读过的源码。未运行宿主 / 浏览器 / 安装 / 单测 / 构建；未实现。

## Verdict

**`changes-required`** —— 1 高 / 5 中 / 9 低。v8 的主线（readError/degraded 短路方向、隐藏而非禁用、on-empty/on-invalid 直接关、目录失败只收缩候选区、auto tick 载体、condense 专用文案、发布硬门写入 §8.1/§9/COPY）方向成立且多数修到位；但**冻结稿里仍留着三处会直接推翻本轮修复的旧契约/旧文案，加上两处异常态未定义、一处发布硬门自相矛盾**，不能按“无中阻塞”放行。

---

## 1. 高严重度（阻塞）

### H1. 发布硬门在 §8 与 §8.1/§9/COPY 之间两说：一处允许“拿不到真实模型证据就标注未验证后发布”

- 位置：v8:335（§8 Slice 3）vs v8:341（§8.1）、v8:349（§9）、COPY:187（§8）。
- 原文碰撞：
  - v8:335：“**至少一次真实提供方**（名单内强模型轮次触发+名单外弱模型轮次跳过/写拒；可判定断言；**拿不到则发布说明标“未验证真实模型”**，不能用 mock 代替）”。
  - v8:341：“**发布硬门**：真实模型证据（至少一次真实提供方……）是发布硬门（用户‘真机验收才算过’）；**拿不到不发布，除非用户明确豁免**”。
  - v8:349、COPY:187 同前者（拿不到不发布，除用户明确豁免）。
- 影响：§8 是“阶段、G0 与发布门槛”的主节，Slice 3 是实际执行发布的那一条；实现/发布者按主节执行，就会得到“没有真实模型证据 → 发布说明写未验证 → 照发”，正好绕开用户刚确认的硬门。这不是措辞审美，是**发布证据诚实性**的规则冲突；且 v8 自己在 §8.1 将其定义为硬门。
- 实锤等级：**实锤（文档）**。
- 最小修正：删除 v8:335 的“拿不到则发布说明标‘未验证真实模型’”，改为“拿不到可判定真实模型证据 → **不发布**（仅在用户显式豁免时例外，并在发布记录中写明豁免范围与未验项）；不得以‘已标注未验证’代替硬门，不得用 mock 充当”。§8/§8.1/§9/COPY 四处只留一套规则；发布清单里把“豁免”做成需用户签字的单一开关。

---

## 2. 中严重度（阻塞）

### M1. degraded 契约仍留旧句：`enabled=false` + 空统计 + `refreshFailure` + `'aux'` 回退，与“不合成停用 / 隐藏开关 / 不用 `'aux'` 回退”正面冲突

- 位置：v8:167（§3.6）vs v8:30、v8:50、v8:129、v8:177、COPY:45、COPY:122。
- 原文碰撞：
  - v8:167：“**`ReviewService.view()` 总可渲染**：`safeReviewView` 捕获 settings 读取失败 → 降级 view（**`enabled=false`、空统计、`refreshFailure`/`degraded` 文案**），rows 包 **`whitelistView(readWhitelist(host.config),'aux')`**；readError 时 ReviewPage/Section 走优先级 0”。
  - v8:50（本轮修复清单）：“`reviewMode` 可为 `null`（**不再用 `'aux'` fallback 做判定**）……**不再用 `refreshFailure`**……不合成 `enabled=false` 当真实状态”；v8:129：“view 包 `whitelistView(snapshot, v.mode, degraded)`（同一次 review view 的 mode，degraded 时 null）”；v8:177：“`degraded || readError`……不合成 enabled=false 作为真实状态”。
  - COPY:122 的 0b 条件写的是 `whitelist.degraded===true`，不是顶层 `ReviewViewPayload.degraded`。
- 影响：如果实现照 v8:167（它是 §3.6 的正式契约句）：
  1. rows 传给页面的 `whitelistView` 没有 `degraded`、`reviewMode` 为 `'aux'`；ReviewPage/Section 若按 COPY:122 读 `whitelist.degraded`，**优先级 0b 永远不进**，页面反而按 `enabled=false` 渲染 **优先级 3“自动复核已停用”**——正是 v8 宣称修掉的 R16-M1/R18-M2 假“停用”；Section 则会渲染出假开关/字段。
  2. 即使顶层 `ReviewViewPayload.degraded` 被页面消费，Section 拿到的 `whitelistView` 仍未标 degraded，`reviewMode` 是假 `'aux'`，`reviewModeDraft` 以假值比较。
  3. “降级 view（`enabled=false`）”与“不合成 `enabled=false` 当真实状态”字面冲突；G0-12 的“不误显停用/空态”断言没有唯一实现依据。
- 实锤等级：**实锤（文档自相矛盾；现有 `Review.tsx:47` 仅消费客户端 `review.snapshot.refreshFailure`、`query.ts:106` 只在已有旧数据刷新失败时设置，这一点我沿用只读核对，本轮未重读该两文件，标注为源码侧待复核）**。
- 最小修正：重写 v8:167 为与 §3.2/§0.4 一致的唯一句：
  - `safeReviewView` 包住 settings+analyze，失败返回最小降级数据（**不把 `enabled=false`/空统计当真实状态**；`degraded:true`）；
  - rows 一律附 `whitelistView(snapshot, null, true)`（正常路径取同次 `v.mode`；绝不再出现 `'aux'` 回退）；
  - 页面/Section 只认 **一个** 消费字段（建议：`whitelist.readError === true` / `whitelist.degraded === true`，顶层 `ReviewViewPayload.degraded` 仅作传输镜像并由测试锁定二者一致）；
  - 删除 `refreshFailure` 字样；G0-12 补断言：degraded 时 DOM 无 `已开启/已关闭/自动复核已停用/0 条发现/还没有复核记录/未选择模型`，只有 0b 文案+`重试`。

### M2. 保存失败与回读失败仍被两份文案同时认领：用户无法判断“没保存”还是“可能已保存”

- 位置：v8:56（§0.4 #7）vs v8:246（§5.2 #6）；COPY:59 vs COPY:87。
- 原文碰撞：
  - v8:56 / COPY:59：`保存结果未确认，请刷新后核对；未保存的修改仍保留。`（**回读失败** / “保存/回读失败”）。
  - v8:246：“回读失败保草稿+**`保存失败，请重试。`**”；COPY:87：`保存失败，请重试。`（**保存/回读失败**）。
- 影响：两个状态被各自同时定义为“保存/回读失败”，实现者只能二选一：
  - 若回读失败显示“保存失败，请重试”：写入可能已成功，却告诉用户失败并引导立即重试，语义不诚实；
  - 若写失败显示“保存结果未确认，请刷新后核对”：又夸大了不确定性，且“未保存的修改仍保留”在写失败时也并非“未保存”，而是“没保存上”。
  - 用户在这两个异常态下需要的动作不同：写失败 → 重试；回读失败 → 刷新核对，不要盲目重复改。这是异常优先路径的核心文案。
- 实锤等级：**实锤（文档）**。
- 最小修正：写死二分——
  - 写配置失败（请求失败/拒绝/超时且确定未写入）：`保存失败，请重试。`，保面板/草稿；
  - 写请求返回成功但回读/校验不一致或回读抛错：`保存结果未确认，请刷新后核对；未保存的修改仍保留。`，保面板/草稿，不自动重试、不静默关面板；
  - COPY:59/87 的“保存/回读失败”各改为单一场景；v8:246 改回读失败句；G0-12/UI 测试各一条（写失败、回读失败、回读 readError 三分支分开断言）。

### M3. 名单含坏条目时「恢复默认」语义未定义：`已保存空` 若按合法数 `count===0` 判定，会“只关模式、不清名单”，与“或恢复默认”的修复承诺冲突

- 位置：v8:107（`count`=合法子集、`invalidCount`=坏数）、v8:161-162（§3.5）、v8:241（§5.2 #1）；COPY:47、COPY:51、COPY:54-55、COPY:58。
- 推导：
  - `readWhitelist` 只给 `models`（合法子集）/`count`/`invalidCount`，**没有原始数组长度**（v8:104-107）；`whitelistView` 同样只有这三者（v8:167）。
  - 例：配置为 `["bad"]`，mode=true。快照：`state='on-invalid'`, `models=[]`, `count=0`, `invalidCount=1`。
  - COPY:47 的 on-invalid 警告告诉用户：“可以打开选择模型重新保存，**或恢复默认**。”
  - 但 v8:162 的恢复默认分支只按“已保存空 / 非空”二分，没有说明“空”是 `count===0` 还是 `count===0 && invalidCount===0`。若按最自然的视图字段 `models.length===0` 判定 → 走“已保存空+无草稿+mode on → `关闭白名单模式？`（仅关模式）”：`set mode=false` 后坏名单原样保留，消息 `已关闭白名单模式。`；下一屏变成“白名单模式已关闭。模型白名单配置无效，开启前请打开选择模型重新保存。”——用户点了“恢复默认”却没被恢复；再点一次则 mode off + 仍“空”→旁注 `没有可清空的模型。`，与“配置无效”同时出现。`invalidCount>0` 的坏名单明明有东西可清，却被说成“没有可清空的模型”。
  - 若按“有坏条目即非空”判定，则需明确确认句用 `关闭白名单模式并清空模型白名单？`、mode off 用 `清空模型白名单？`，并明确 `清空`/`关闭并清空` 按钮对应；当前 COPY:52-55 只按“非空/空”列，未覆盖 invalid-only。
  - 另：若面板打开后 `invalidCount>0→dirty=true`（v8:241；COPY:60 的“仅坏条目 dirty”）成立，则“已保存空+有草稿”被 dirty 禁用恢复默认；用户从 on-invalid 警告进来先点 `打开选择模型` 后，`恢复默认` 就不可用了。警告里的“或恢复默认”只在“不先打开面板”时成立，文案却没有这个前提。同一状态里“打开选择模型”和“恢复默认”二选一的关系需要写清。
- 影响：异常态的主逃生口（恢复默认）在“只剩坏条目”这一最容易出现的坏配置上可能失效或只关模式；用户会认为“恢复默认没用”。这是我本轮认为最需要补的恢复默认分支。
- 实锤等级：**实锤（字段定义+文案+分支条件可推导；具体实现尚未存在，需按修正后设计加测试）**。
- 最小修正：
  1. 定义 `已保存为空 = count===0 && invalidCount===0`；**只要 `invalidCount>0` 就按“非空已保存”走清空路径**，确认句与成功句同步（mode on：`关闭白名单模式并清空模型白名单？`/`关闭并清空`/`已关闭白名单模式并清空模型白名单。`；mode off：`清空模型白名单？`/`清空`/`已清空模型白名单。`）。
  2. 明写 `打开选择模型` 后（dirty）恢复默认被 `先保存或取消模型选择，再恢复默认。` 禁用；警告文案改为“可以打开选择模型重新保存；未改动选择时也可以直接恢复默认”或把 `恢复默认` 放在 `打开选择模型` 之前的同一动作行，避免承诺一个已被 dirty 禁用的按钮。
  3. 加状态表测试：`["bad"]`×mode on/off×面板开/关；`["bad","good"]`；`[]`；`["good"]`；断言“恢复默认”后 `state off && count=0 && invalidCount=0` 或明确的中间态，不得出现“配置无效 + 没有可清空的模型”并显。

### M4. 非布尔 mode 的 `on-invalid` 开关值/方向未定义：说“不谎称已开启”，但又规定点开关就是“关闭”

- 位置：v8:106（mode 非真/非假/非 undefined → `on-invalid`）、v8:159（“on-empty/on-invalid 是‘已开启’方向→点开关是关闭”）、v8:171（“非布尔 mode 不谎称已开启”）、COPY:27（开关值只有 `已开启`/`已关闭`）、COPY:96（on-invalid 点开关→直接 `set mode=false` 并提示 `已关闭白名单模式；…`）、COPY:123（不谎称已开启）。
- 推导：`state==='on-invalid'` 有两个来源——(a) mode 字面 true + 名单坏/空；(b) mode 非布尔（如 `"yes"`/`1`）+ 任何名单。v8/COPY 对 (a) 顺理成章（开关显示已开启，点了关闭，模式值确实从 true→false）；对 (b) 两头堵：
  - 若开关按 `state!=='off'` 显示为 `已开启`：一个非布尔/无效的 mode 被 UI 明说“已开启”，正撞“非布尔 mode 不谎称开”；
  - 若按“未真正开启”显示 `已关闭`：用户点一个显示为关的开关，代码走 `state!=='off'` 分支写 `false` 并提示 `已关闭白名单模式；已保存的模型名单保留；运行位置保持当前值。`——用户想开，系统说“已关闭”，控件方向与反馈相反，是可见的操作混乱。且 `set mode=false` 把无效 mode 规范化掉后，用户仍要再开一次才能开启（若名单合法）。
- 影响：用户要求“on-invalid 直接关（仅 busy 阻止）”本身没错；缺的是**开关在这一态显示什么、点击后的成功句是“已关闭”还是“已修正/已开启”**。这是本轮刚改的“非布尔 mode 不谎称开”在控件层的最后一个洞；不改则文案与二进制控件必有一处说谎。
- 实锤等级：**实锤（文档；两个分支的来源见 v8:106）**。
- 最小修正（二选一，推荐 A）：
  - **A（按存储值区分）**：`on-invalid` 时若 `mode===true`，开关显示“已开启”，点击→`set mode=false`+`已关闭白名单模式；…`（现状）；若 mode 非布尔，开关**隐藏**或显示为“未开启/已关闭”且点击不写 `false`，而走 off→on 的 `enable.reason==='invalid'` 路径：回弹+`模型白名单配置无效，请先打开选择模型重新保存，再开启。`+展开面板。即：非布尔 mode 是“未开启+配置需修复”，不是“已开启待关闭”。`whitelistView` 增 `modeOn:boolean|null` 或由 rows 明确传原始 mode 真值，禁止用 `state!=='off'` 反推开/关方向。
  - B（统一简化）：`on-invalid` 一律不渲染开关，只渲染警告+`打开选择模型`+`恢复默认`；仅 `on`/`on-empty` 渲染“已开启”的开关可关。代价是用户不能一键关掉 on-invalid，需走恢复默认/修复；与“on-invalid 直接关”的确认略有出入，但语义最干净。
  - 无论哪种，COPY §2.2 增“mode 非布尔”行；测试 `mode="yes"`+合法非空/空/坏名单，断言无“已开启/已关闭”矛盾、点击不写 `false` 或按 A 的明确分支。

### M5. curator / condense 在 `snapshot.readError`（仅白名单键不可读、curator 键可读）下没有规则、文案与测试；`evaluateGovernanceRoute` 全文无真值表，`governanceGate` 类型仍强制 `route`

- 位置：v8:51（范围 B 只写“全键配置故障”）、v8:109（“所有规则只在此：…`evaluateGovernanceRoute`…吃 snapshot”，但后文从未定义它）、v8:148（`governanceGate` 返回 `{allowed:boolean; route:ModelRoute; reason?:string}`，route 仍必填）、v8:149-150（`#nominate`/`condense` 先 `available()`→`#settings()`/`readDoc`→`gate()`）、v8:340（G0-12 明列“仅 whitelist 键错”，但只断言 review view；G0-11 只测“可读配置白名单”）；COPY:141、COPY:168-170。
- 推导：`readWhitelist(reader)` 在**任一 get 抛错**时给 `readError:true`（v8:105）。G0-12 明确要注入“仅 whitelist 键错”。此时：
  - `review.settings()` 若也读白名单键，会抛→自动复核走 `read-error` skip；写门 deny read-error；这些已定义。
  - 但 `readCuratorSettings`、`readGovernanceRoute` 只读 curator 键（全键故障之外可读）；`#nominate`/`condense` 的 `model.available()` 只看 llm（v8:51），`#settings()` 成功，`readDoc` 成功，然后进入 `gate()`。`evaluateGovernanceRoute(snapshot, route)` 面对 `snapshot.readError===true` 该返回什么？全稿没有写。
  - 若返回 allow：condense 会在白名单配置读不到时调用模型并写回技能、nominate 会跑模型——与“配置读不到不放行”的 fail-closed 口径相悖（I5/矩阵只写了全键故障和“on；空/非法/readError→skip/写全拒”）。
  - 若返回 deny：`governanceGate` 类型要求 `route:ModelRoute`，此时 route 其实可解析（curator 键可读），可给；但 `llm.message` 用 `自动整理已跳过模型挑选：负责挑选的模型（{route}）不在白名单或名单无效` / condense `…不在白名单或名单无效…`——实际原因是“白名单配置无法读取”，不是“名单无效”；`llm.code='MODEL_WHITELIST'` 是否仍适用？诊断 `{op,route,reason:'read-error'}` 的白话在 COPY §4/§6 只按 `op` 分支，没有 reason=read-error 的特例。且 v8:51 说 readError 不写 curator skip 文案，只覆盖“全键”场景——这里恰好是“非全键”的 readError。
  - `merge-aux` 显式 `readGovernanceRoute(config)` 后 `complete`；若只有白名单键坏，merge-aux 仍会跑模型（只读复核，不是改写路径）——符合“merge 不管”，但设计没说明 merge-aux 不受 whitelist snapshot 影响。
- 影响：G0-12 的故障注入清单会真实触发这一路径；实现者要么照 `on-invalid` 一律 deny 并沿用“名单无效”文案（对用户误报原因、且与“readError 不写 skip 文案”冲突），要么漏掉 gate 的 readError 分支而放行 condense 写回（违反核心承诺）。这是异常态下“弱模型不能借 condense 改技能”的最后一块未定义区域。
- 实锤等级：**文档缺口（v8:109/148/149-150/340 可核）；实际 liveConfigPort 在全键故障时全键一起抛（v8:28 所述），所以“仅白名单键坏”目前是 G0-12 注入桩可达的防御路径，不是日常主路径——这正是列中而非高的原因；但既然 G0-12 要注入，就必须有唯一答案。**
- 最小修正（推荐 B 的最小版）：
  1. 补 `evaluateGovernanceRoute(snapshot, route)` 真值表：`off→allow`；`on 且 route∈models→allow`；`on 且 route∉models→deny('not-allowed')`；`on-empty→deny('empty-list')`；`on-invalid→deny(readError?'read-error':'config-invalid')`；`readError→deny('read-error')`。并把 gate 返回类型改成 `{allowed:true; route:ModelRoute} | {allowed:false; route?:ModelRoute; reason:'read-error'|…}`（或保证 `readGovernanceRoute` 可读时总有 route，另明确 readError 且 route 不可解析时的兜底），与 R17 的 M2 对齐。
  2. 明确 readError 下 curator/condense 的产物：走 `skipped/MODEL_WHITELIST`、`llm.message` 用 **read-error 专用句**（nominate：`自动整理已跳过模型挑选：无法读取模型白名单配置`；condense：`已跳过技能改写：无法读取模型白名单配置；技能内容未改动，未写回。`——或经确认后统一为“名单无效/配置无法读取”的合并句，但不得把“无法读取”说成“不在白名单”）；诊断 `{op, route, reason:'read-error'}` 白话按 `op`+reason 分支；COPY §4/§6 增两行钥匙与 8 语。
  3. G0-12 增“仅白名单键抛错”下 curator/condense：`complete` 0、`write.execute` 0、artifact 不变、报告/命令/诊断含“无法读取”且不含“不在白名单”；G0-11 增“全键抛错沿用既有失败语义、不宣称 MODEL_WHITELIST skip”的反向断言。
  4. 若不希望扩文案：至少明确 `evaluateGovernanceRoute` 在 readError 时 deny，并规定 `llm.message` 仍用现有“不在白名单或名单无效”句 + `reason:'read-error'` 诊断；但要在 COPY 注明这是含 readError 的合并句，且不能与 v8:51“readError 不写 curator skip 文案”并存（该句需改为“全键故障不写；仅白名单键故障走 skip 且视为名单无效”）。我倾向专用句，避免用户按“加入白名单”排查却实际是配置读不到。

---

## 3. 低严重度 / 可选优化（不阻塞，但多为本轮修复清单与原文的残留不一致，建议同轮清掉）

- **L1 busy 时恢复默认提示仍两说**：v8:162 “`dirty/busy` → 禁用并提示 `先保存或取消模型选择，再恢复默认。`”；COPY:51 同；但 COPY:65 与 COPY:105、v8:255 规定 busy 用 `正在保存，请稍候。`，COPY:51 的说明仍写 `dirty/busy 时恢复默认禁用提示`。保存进行中时显示“先保存或取消…”是让用户做正在做的事。改：v8:162 与 COPY:51 均只写 `dirty`，另写 `busy → 正在保存，请稍候。`；加 busy 用例。
- **L2 跳过诊断 not-allowed 仍重复“本轮模型”，且设计与母稿外层不一致**（上轮 L1 未收干净）：v8:186 外层 `（模型：{roundModels|未知}）`；COPY:136 外层 `（本轮模型：…）`；COPY:137/v8:186 的 not-allowed 内层又写 `（{disallowed}；本轮模型：{roundModels}）`。按 COPY 合成：`自动复核已跳过：本轮使用了名单外的模型（weak；本轮模型：strong，weak）（本轮模型：strong，weak）`；按 design 合成则外内“模型”/“本轮模型”不一致。建议：外层固定 `（本轮模型：{roundModels 或 “未知”}）`，not-allowed 内层只留 `（{disallowed}）`；并给出单弱/混合两条完整快照串与分隔符（`、`/`，`）写死。诊断页是用户找“为什么没自动复核”的主入口，重复虽不致命，但会让人以为“本轮模型”是另一组信息。
- **L3 截断规则/旧字段名残留**：v8:179 仍写“route 总长≤80，字段短”，v8:55 与 COPY:134 已改“`roundModels`/`whitelist`/`disallowed` 各自总长≤80”；COPY:143 仍写“**`models`** 只显示 provider/model，截断 ~80”。字段已无 `models`。请统一三字段各自≤80（按 route 边界截断并说明省略形式如 `…等 N 个`）、序列化前完成、JSON 恒可解析；COPY:143 改新字段名；测试分“已截断仍可解析”与“外来未知 detail 原样回退”两类。
- **L4 面板已开 readError 的重试/草稿仍不唯一**：v8:160 写“重试可读后重建草稿（旧草稿丢弃提示）或保持关闭”；COPY:46 写“重试成功即关面板并丢弃草稿，提示 `已重新读取配置；未保存的修改已丢弃。`”；COPY:44 又说 readError 终端“只可重试”，但 COPY:46 允许“关闭/取消/重试”。请写死：面板内重试成功 → **关闭面板**+丢弃草稿+提示句（或原地重建）；“只可重试”改为“面板关闭时只可重试；面板已开时还可关闭/取消，不写配置”。另：重试仍失败时的提示未定义（保留原句/`暂时仍无法读取，请稍后再试。`），建议补一条。
- **L5 G0-5/G0-7 回写与治理路由兜底仍不整齐**：v8:335 只写“G0-8/G0-11 回写”，v8:340/341 与 §0.4 #8 才写 G0-5/G0-7 回写；统一为“G0-5/G0-7/G0-8/G0-11 回写 docs/runbook+发布验收”。另 v8:57 的“或在**设置**把 `curatorProvider/curatorModel` 配成……”：v8:45 自己写这两个是 E2 none、不在设置卡；用户点不到。v8:340/COPY:188 删了“在设置”，但仍未给可操作路径。建议：只保留“在 DSH 模型提供方加入/启用 `deepseek-official/deepseek-v4-pro`”作为用户可操作路径；`curatorProvider/curatorModel` 改配置行只作为“安装者/文档维护者可改配置文件（`<profile>/plugins/...` 或 `evolution config` 具体命令，实现前落 G0-11 实际路径）”的备选，否则删掉；仍不可见就停下，这一条已写清。
- **L6 8 语 key 数“约 75–85”明显低于本稿实际**：仅 COPY §2.2 表格里可数出约 63 个不同中文用户句，加上 §2.3（约 26）、§2.4/2.5（约 22）、§3（约 11）、§4（约 25）、§5（约 14）、§6（约 12），去重后仍明显超过 85（含动态 reason/toolText/工具模板的 8 语映射会再增）。任务口径允许“约数、逐条为准、实现前固定”，但请不要把 75–85 写进预算/测试计划；实现前先落 `key｜中文｜类别` 清单（建议单独 `audits/.../I18N-KEYS.md` 或 COPY 附录），以清单锁定 8 语与非空/占位符断言数量；client 预算 ~800–1150 行也按清单复核。属“需验证/低”。
- **L7 空名单+mode on 的 `关闭白名单模式？` 确认未写默认焦点/Esc**：v8:162 只对“非空已保存+干净”写默认焦点 `取消`、Esc 回触发按钮；COPY:54 的 `关闭白名单模式？` 行未写。上轮 L4d 未收。建议三处确认都统一“默认焦点取消；Esc 关确认回触发按钮”，并测试 `关闭` 按钮在对话框中不是默认焦点。
- **L8 恢复默认后面板/草稿清理未定义（面板干净但已打开）**：恢复默认只在 `dirty/busy` 时禁用，面板开着且未改（draft==saved）不算 dirty；此时点 `恢复默认` 成功后，`选择模型` 面板若仍开着，旧 `draft` 还是旧名单、显示 `已选 N`，而保存值已清空——用户会看到“已清空”与“已选 N”并存，再点保存又把旧模型加回。请在恢复默认成功后明确“关闭面板并把 draft 重置为最新保存值（空）”，或“面板开着时启用恢复默认前先关面板/确认”；加 UI 测试（面板开+干净+恢复默认）。
- **L9 Section 的 `whitelistView` 数据来源与加载/传输失败态未写**：现有 `SettingsPage.tsx` 只经 `useConfigForm(card.row)` 取各卡配置；`review.view` 是独立查询（`queries.ts:29-30`），`ReviewViewPayload.whitelist` 只挂在它上。v8:258 说“controller 用现有 workbench view/刷新机制”，但没点名 `q.review`/谁 retain；Section 的 `whitelistView` 缺失时规则是“旧宿主不渲染”，未定义**首帧加载中**与**查询请求失败（非服务端 readError）**。若照字面实现，首帧或网络失败时整个白名单子节会静默消失，用户以为没有此功能，且没有 `重试`。建议：controller 明确 retain `q.review`；加载中显示 `正在读取设置…` 或等价占位（不显示假开关）；请求失败按服务端 `degraded` 同等短路（文案可用 `复核配置读取失败：无法确认自动复核状态；…请重试。` 或网络失败既有句），保留 `重试`。属实现前需写清的低项（若 G0-7 真机首帧/失败态出现子节消失，则升中）。
- **L10 工具被拒/更多说明的小空白（可选）**：`feedback`/`pin`/`unpin` 被计为写，但“更多说明”只说“查看和搜索技能、读取记忆视图不受限”，弱模型对技能 `feedback` 会被拒；模型若转述，用户可能意外“给反馈也算改技能？”。可在更多说明补半句“给技能反馈、固定/取消固定也属于写入，会被拒绝”；或至少 toolText 用 `提交技能反馈（feedback）` 而非笼统“技能写操作（feedback）”。另 nominate/run 的跳过句没有像 condense 那样给下一步（`把该模型加入白名单或关闭白名单模式后可重试。`），自动整理“上次结果”里用户只能看到原因；建议补同款下一步或指向设置卡；`自动整理已跳过模型挑选` 用于手动 `curator.run` 时，与更多说明里“自动整理和手动整理”的二分略不一致，可统一说“整理已跳过模型挑选”。均不阻塞。

---

## 4. 文字线框 / 状态表（补缺）

### 4.1 degraded 单一消费链（v8:167 与 30/129/177 的应然合并）

```
[review.settings() 或 analyze() 抛错；whitelist 两键可读]
  └─ safeReviewView → { degraded:true, enabled:/*仅占位，不展示*/, 空统计/*仅占位*/ }
       rows → whitelistView(snapshot, null, true)   // 不用 'aux'，不用 refreshFailure
            → whitelist.readError=false, whitelist.degraded=true, reviewMode=null
ReviewPage：读 readError||degraded → 只画 0b 文案 + 重试；不画统计/发现/空态/停用/建议
Section   ：读 readError||degraded → 隐藏开关/摘要/选择模型/保存/恢复默认；只画 0b 文案 + 重试
面板已开  ：保留可见，冻结勾选/保存/恢复默认/开关/运行位置；只允许 关闭/取消（不写）或 重试
            重试成功→关面板、丢弃草稿、提示「已重新读取配置；未保存的修改已丢弃。」；重试仍失败→保留提示+重试
```
- 验收断言：degraded 时 DOM **不含** `已开启`/`已关闭`/`自动复核已停用`/`0 条发现`/`还没有复核记录`/`未选择模型`；只出现 0b 句+`重试`。`ReviewViewPayload.degraded` 与 `whitelist.degraded` 二选一作为唯一真源（另一者测试锁定相等），不要两套都被不同组件读取。

### 4.2 `on-invalid` × 开关显示/点击（补 M4）

| 存储 mode | 名单 | state | 建议开关显示 | 点击动作 | 反馈 |
|---|---|---|---|---|---|
| true | 合法非空 | on | 已开启 | `set mode=false` | `已关闭白名单模式；已保存的模型名单保留；运行位置保持当前值。` |
| true | 空 | on-empty | 已开启 | `set mode=false` | 同上 |
| true | 坏/部分坏 | on-invalid | 已开启（mode 值确为 true） | `set mode=false` | 同上；警告句按 COPY:47 |
| 非布尔（如 `"yes"`/`1`） | 任意 | on-invalid | **不显示“已开启”**：方案 A 隐藏开关或显示“未开启”；方案 B 始终隐藏 | **不写 `false`**；走 off→on 校验：回弹+`模型白名单配置无效，请先打开选择模型重新保存，再开启。`+展开面板 | 成功句不得为 `已关闭…` |
| false/undefined | 合法非空 | off | 已关闭 | 走 off→on：`set mode=true` | `已开启白名单模式。` |
| false/undefined | 空或坏 | off | 已关闭 | `enable.reason`=empty/invalid → 回弹+alert+展开面板 | 不写 `true` |

> 一句话：`state==='on-invalid'` 不能等价于“已开启方向”；开关方向必须由原始 `mode` 真值决定，而不是由 `state` 反推。

### 4.3 保存/回读失败二分（补 M2）

| 场景 | 判定 | 用户文案 | 草稿/面板 | 后续 |
|---|---|---|---|---|
| 写请求明确失败 | 网络/4xx/5xx/取消/拒绝，未写入 | `保存失败，请重试。` | 保留面板+草稿，`role=alert` | 可重试/取消；必要时刷新 revision |
| 写成功但回读不一致/回读抛错 | 写入可能已生效 | `保存结果未确认，请刷新后核对；未保存的修改仍保留。` | 保留面板+草稿，`role=alert` | 刷新 config+view；按新 revision 决定再存/取消；不自动重试、不静默丢弃 |
| 保存后回读遇 readError/degraded | 同上，或按 M1 面板冻结 | 回读失败句；若随后 readError 冻结，则“已保存的内容没有被改动”不可用（保存可能已改） | 保留面板；冻结 | 明确不以“已保存的内容没有被改动”覆盖已写入场景 |

### 4.4 恢复默认真值表（补 M3；以原始数组为准）

| 已保存原始名单 | mode | 草稿/面板 | 确认/动作 | 结果 |
|---|---|---|---|---|
| `[]`（count=0, invalidCount=0） | off | 无 | 按钮禁用 + `没有可清空的模型。` | 不变 |
| `[]` | on | 无 | `关闭白名单模式？`/`关闭`/`取消`（默认焦点取消） | 仅 `set mode=false`；成功 `已关闭白名单模式。`；失败 `关闭白名单模式失败，请重试。` |
| `[]` | 任意 | 有草稿（dirty） | 禁用 + `先保存或取消模型选择，再恢复默认。`（busy 用 `正在保存，请稍候。`） | 不变 |
| 非空（含**仅坏条目** `["bad"]`） | on | 无 | `关闭白名单模式并清空模型白名单？`/`关闭并清空`/`取消`（默认焦点取消） | `set mode=false` 失败→无变化+`关闭白名单模式失败，未清空模型白名单。请重试。`；成功后 `unset list` 失败→mode off+名单保留+`已关闭白名单模式，但清空模型白名单失败；请重试。`；成功→`已关闭白名单模式并清空模型白名单。` |
| 非空（含 `["bad"]`） | off | 无 | `清空模型白名单？`/`清空`/`取消`（默认焦点取消） | `unset list` 失败→`清空模型白名单失败，请重试。`；成功→`已清空模型白名单。` |
| 任意 | 任意 | dirty/busy | 禁用 + 对应 busy/dirty 提示 | 不变 |
| 任意 | 任意 | 面板开且干净 | 成功后清空/关闭面板并重置 draft（或先确认关闭面板）；禁止旧 draft 残留 | 见 L8 |

### 4.5 readError 终态（复核）

| 入口 | mode on/off | 应然 |
|---|---|---|
| Section（面板关） | 同 | 隐藏开关/摘要/选择/保存/恢复默认；只显示 0 文案+`重试`；无 `已开启/已关闭/未选择模型` |
| ReviewPage | 同 | 只显示 0 文案+`重试`；无统计/发现/空态/停用/inject 提示 |
| 面板已开 | 同 | 保留提示+冻结；只关闭/取消（不写）/重试；不写 `[]`、不清空；重试成功关面板+丢弃草稿+`已重新读取配置；未保存的修改已丢弃。` |
| 重试仍失败 | 同 | 提示保留（建议补一条失败反馈，见 L4） |

### 4.6 curator/condense 在“仅白名单键不可读”下（要求补 M5）

| 路径 | 现状 v8 | 应然（建议） |
|---|---|---|
| 自动 tick | `#settings()` 可读→进入 `run()`→gate（未定义） | gate deny `read-error`；`llm={status:'skipped',code:'MODEL_WHITELIST',message:<read-error 句>}`；报告/上次结果/命令/诊断可见；不调模型/不写；确定性规则照常 |
| 手动 `curator run` / 工作台 `curator.run` | 同上 | 同上；命令/ResultCard 显示 read-error 句；不得说“不在白名单” |
| `/evolution condense` | `available`→`readDoc`（SKILL_NOT_FOUND 优先）→gate（未定义） | gate deny `read-error`；不调模型/不再读/不写/artifact 不变；输出 read-error 专用句；诊断 `{op:'condense',route,reason:'read-error'}`→对应白话 |
| 全键配置故障 | 沿用既有失败语义，不宣称 skip | 保持；G0-12 反断言不出现 MODEL_WHITELIST |
| merge-aux | 显式 route 后只读复核；与白名单无关 | 保持（文档写明 merge 不因 whitelist readError 改道） |

---

## 5. 替代建议（最小代价，按优先级）

1. **先消矛盾再谈新设计**：v8:167、v8:246、v8:162、COPY:51/87/143 是五处旧句残留；删/改成上述唯一规则即可，不需要改 C′ 主线，也不需要新增 row/字段（M1 只需统一 `whitelistView(snapshot,null,true)`；M2 只需把两条文案各归一个场景；M3 只需把“空”定义成 `count===0&&invalidCount===0` 并补 invalid-only 行）。
2. **开关方向按原始 mode 而非 state**：`whitelistView` 加 `modeOn:boolean|null`（或 `rawModeOn`）成本最小，避免非布尔 mode 在控件层被伪造成开/关（M4）。若不想加字段，on-invalid 一律隐藏开关（方案 B）也可接受，但要在 COPY 删掉“on-invalid 点开关=关闭”的笼统句。
3. **curator readError 收成“一个真值表+一句专用文案”**（M5）：不要为它扩回全链路；因为仅白名单键坏是注入桩场景，推荐最小防御——`evaluateGovernanceRoute` 对 `readError` 直接 `deny('read-error')`，`llm.message` 按 read-error 专用句，COPY §4/§6 各加一行动态 reason 行，G0-12 用“仅 whitelist 键错”断言 0 调用/0 写入/含“无法读取”/不含“不在白名单”。若嫌文案多：至少把现有句里的“不在白名单或名单无效”扩成“不在白名单、名单无效或配置无法读取”，并同步 8 语与静态 key；代价是正常 not-allowed 也变得更长，不如专用句。
4. **发布门槛只留一套**：删 v8:335 旧句；把“用户明确豁免”做成发布记录里的显式签字项（豁免人/日期/未验范围），而不是默认兜底。
5. **文案/验证顺序**：先按 M2/M3/M4 定稿 COPY（含 8 语 key 清单），再实现；G0-12 增“仅白名单键错”的 curator/condense 用例；G0-11 增“全键故障不宣称 skip”的反向断言；G0-7 增“设置页首帧/查询失败不静默隐藏 Section”。预算影响：只需少量字符串和一条测试，不改文件清单/分层。

---

## 6. 仍成立（不因本轮问题推翻）

- **readError 方向**：auto/aux 先 `readWhitelist`，`snapshot.readError` 直接 skip `read-error`、不读 settings/不调 turnEnd/LLM、aux `ack(false)`、诊断；写门 deny read-error；不写 `[]`、不清空；面板已开冻结。Section/ReviewPage 隐藏（非禁用）/不合成真实 `enabled=false` 的**意图**在 v8:30/50/129/177 与 COPY:44-45/121-122 是清楚的（只差 v8:167 残留，M1）。
- **开关方向**：`state!=='off'`（on/on-empty/on-invalid，除非布尔 mode 的显示 M4）直接 `set mode=false`，不查 enable/名单/inject，仅 busy 阻止，dirty 不阻挡关闭且不动名单/草稿/运行位置；off→on 才是 enable/dirty/busy/reviewModeDraft/inject 校验；COPY:96-105 条件表与测试覆盖 on-empty/on-invalid→off、dirty→off。方向本身成立。
- **跳过诊断字段语义**：`roundModels`/`whitelist`/`disallowed` 定义清楚；not-allowed 只列差集、不把名单内强模型说成名单外；`not-foreground` 不记诊断；`本轮模型` 的意图正确（只差 L2 的重复/外层不一致）。
- **condense**：专用句“已跳过技能改写／负责改写的模型／技能内容未改动，未写回／把该模型加入白名单或关闭白名单模式后可重试”成立；诊断按 `op` 分支；`available→readDoc（SKILL_NOT_FOUND 优先）→gate→complete` 顺序与 `readDoc≤1/complete 0/write 0/artifact 不变` 的验收方向成立；nominate/run/condense 经 `CuratorViewData.llm`、工作台“上次结果”、`curator report`、ResultCard 可见的载体设计成立。
- **目录异常态**：加载中不标不可用；整体失败只收缩目录状态/候选区，已保存组仍显示可取消/保存；provider failures 与纯空 groups 区分；failures+空 groups 用 `暂时没有可新增的模型；已保存的仍保留。`；坏条目不静默丢、可规范化保存。这些是本轮真正修好的部分。
- **恢复默认主路径**：非空确认默认焦点取消、Esc 回触发按钮；mode on 两步安全顺序与两条失败句（`关闭白名单模式失败，未清空模型白名单。请重试。`/`已关闭白名单模式，但清空模型白名单失败；请重试。`）；mode off 清空失败句 `清空模型白名单失败，请重试。`；空+mode on 关闭失败 `关闭白名单模式失败，请重试。`；busy 句已新增（只差 L1 的旧句残留）。
- **术语/承诺**：用户可见统一“通过插件工具”，无“通过插件写入”旧句；“自动复核”与“自动整理”分工基本一致；`启用自动复核` 替代旧 `启用自动检查` 的方向对（param-copy.ts:34 现为旧名，需按 COPY §7 改）；`更多说明` 已点名 condense、命令行/脚本/run_code、读记忆、工具旁路；“前台会话”解释与“当前会话（调试）”区分清楚。
- **发布诚实性的主体**：G0-5/G0-7 回写、G0-11 默认治理路由不可见的具体路径/停下、同版本同 tag host+tools+UI、registry 新装 fresh profile、新版本号、不与 0.78.0 混装、三层验收、真实模型证据为硬门（§8.1/§9/COPY）、桌面不声称、8 语母语/390/暗色/读屏列未验——除 H1 与 L5 的残余外，主体成立。
- **可访问性/布局**：白名单放会话回顾卡最下、不新增卡/row；无搜索/全选/清空全部/硬上限；chips 前 3+`还有 {m} 个`、390 防溢出；`role=alert`/`status`、`aria-expanded`/`aria-controls`、`aria-live=polite`、原生 checkbox、44px 行、无焦点陷阱、Esc 退出、保存中 `aria-busy`、确认默认焦点取消的结构方向成立（只差 L7 的个别确认行）。

---

## 7. 实锤 / 需验证

**实锤（我眼前核过的文档/代码，可复核）**
- 哈希：两文件 sha256 与给定一致；v8 360 行、COPY 188 行。
- M1：v8:167 与 v8:50、129、177 字面冲突；COPY:122 条件用 `whitelist.degraded`。现有 `Review.tsx` 的 `refreshFailure` 消费在上一轮报告有源码行号，本轮我**只**核了 v8/COPY 及 `client/core/queries.ts:29-30`（review.view 独立查询）、`SettingsPage.tsx`（只用 `useConfigForm`）；`Review.tsx:47`/`query.ts:106` 本轮未重读，属“源码侧沿用待复核”，不影响 M1 的文档自相矛盾成立。
- M2：v8:56 vs v8:246；COPY:59 vs COPY:87 两两并立。
- M3：v8:104-107（`count`/`invalidCount` 无原始长度）、v8:161-162、v8:241；COPY:47/51/54-55/58；可手动推导 `["bad"]` 两分支。
- M4：v8:106/159/171；COPY:27/96/123。
- M5：v8:51/105/109/148/149-150/340；COPY:141/168-170；`evaluateGovernanceRoute` 在 v8 中仅出现于文件/接线清单（v8:109、271、291），无定义句。
- H1：v8:335 vs 341/349；COPY:187。
- L1：v8:162 vs 255；COPY:51 vs 65/105。L2：v8:186 vs COPY:136-137。L3：v8:179/55、COPY:134/143。L4：v8:160、COPY:44/46。L5：v8:57/45/340、COPY:188。L7：v8:162、COPY:54。L9：`SettingsPage.tsx` 与 `queries.ts:29-30` 的实际读取。
- 现有 `启用自动检查`（`param-copy.ts:34`）与已有 `插件内辅助`/`当前会话（调试）`（`param-copy.ts:87-89`）与我核过的 v8/COPY 方案一致，改名/沿用可行。

**需验证（我未运行，不得当结论）**
- G0-1..G0-15 全部未跑；特别是 G0-12 的“仅 whitelist 键错”在真实 rows/curator/condense 下的表现（M5）、degraded 在真实 rows→ReviewPage/Section 的最终 DOM（M1）、写失败 vs 回读失败的真实分支（M2）、`["bad"]` 恢复默认的最终行为（M3）、非布尔 mode 的实际配置读法（M4）。
- 8 语实际译文/母语审校、390px de/ru 长词、暗色、读屏、真实模型、桌面端、G0-5 fresh `remote.models`、G0-7 rc5 设置页首帧/查询失败（L9）、G0-11 默认治理路由目录可见性。
- COPY key 精确数（L6）：我按结构粗略计数，不是静态 key 清单；实现前应由作者落表锁定。
- 预算/AST 未重跑；`param-copy 46`、`/evolution params 101`、C2/V1 计数为设计声明，以实现后 AST/verify-parity 为准。

---

## 8. 未验证（我的工作边界）

- 未运行宿主/浏览器/安装/单测/构建；未创建或修改实现代码、配置、插件；仅写入本文件。
- 未读源码：`domain/review/service.ts`、`domain/curator/*`、`platform/routes.ts`、`platform/commands.ts`、`client/workbench/pages/Review.tsx`、`client/workbench/pages/Curator.tsx`、`client/core/query.ts`；凡引用这些处均标注为“需复核/上轮行号”，未当作本轮实锤。
- 未对 G0 任何条目做真机断言；本报告中的“应然”是产品/语义推演与最小修正建议，不是已验证实现。

---

## 9. 必须修清单（阻塞；修完升 v9 再拉全新评审）

1. **H1**：删除 v8:335“拿不到则发布说明标未验证真实模型”；§8/§8.1/§9/COPY 统一为“真实模型可判定证据是发布硬门，拿不到不发布（仅用户显式豁免例外，并在发布记录写明豁免）”。
2. **M1**：重写 v8:167 的降级契约（去 `enabled=false` 真实状态、空统计、`refreshFailure`、`'aux'` 回退）；rows 统一 `whitelistView(snapshot, null, true)`；明确 ReviewPage/Section 唯一消费 `whitelist.readError/degraded`（或顶层镜像并锁定一致）；G0-12 断言 degraded DOM 无停用/空态/开关。
3. **M2**：写失败与回读失败二分文案；v8:246 改回读失败句；COPY:59/87 各归一个场景；加写失败/回读失败/回读 readError 三分支测试。
4. **M3**：`已保存为空 = count===0 && invalidCount===0`；`invalidCount>0` 走非空清空路径与对应确认/成功句；写明面板打开后 invalid dirty 时 `恢复默认` 禁用与警告“或恢复默认”的关系；加 `["bad"]`×mode on/off×面板开/关测试与“不出现配置无效+没有可清空的模型并存”。
5. **M4**：定义非布尔 mode 的 `on-invalid` 开关显示/点击（按原始 mode；不得显示“已开启”又写 `false` 并回“已关闭”）；推荐 A 加 `modeOn`/原始 mode，或 B 该态隐藏开关；COPY 增行；测试 `mode="yes"` 多名单态。
6. **M5**：补 `evaluateGovernanceRoute` 真值表与 readError 分支；`governanceGate` 返回类型允许拒绝且无 route（或保证可读 route）；明写读错时 curator/condense 的 `skipped/MODEL_WHITELIST`、read-error 专用 `llm.message`、诊断 `{op,route,reason:'read-error'}` 白话、`complete 0/write 0/artifact 不变`；G0-12 增“仅 whitelist 键错”curator/condense 用例；G0-11 增“全键故障不宣称 skip”反断言。

> 低项 L1–L10 不单独阻塞；建议同轮清掉 L1/L2/L3/L4/L5/L7（都是旧句残留/与现状直撞、改动极小），L6 在实现前落 key 清单，L8/L9 在 UI 实现前写死状态，L10 可选。
