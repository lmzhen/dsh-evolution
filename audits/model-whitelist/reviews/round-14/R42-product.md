# R42 · 产品/语义/发布/UX 独立评审（v15 冻结稿）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v15.md`，sha256 `ecfe3e5c6539f6784471044be7106d76657ab69f19de5efcf67a759c09a3b7c6`；`audits/model-whitelist/COPY-DECK.md`，sha256 `3deec32b8e93cd3e9ba59e70e5e84d15ad70a7eb48ec19860b33a26bffa522cf`。评审开始与落盘前分别重算一致；两文件全文读完（256 / 214 行）。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- 透镜：产品 / 语义 / 发布 / UX。只读审查；本轮亲自对读的源码：`packages/evolution/src/index.ts`、`rows/runtime.ts:1-80` 及 `:29/:73/:143`、`platform/routes.ts:330-352,365-400,590`、`platform/op-kit.ts:60-100`、`client/core/query.ts:1-128`、`client/core/transport.ts:1-199`、`client/core/errors.ts`（Failure/FailureText）、`client/workbench/pages/Review.tsx:1-110`、`client/workbench/settings/SettingsPage.tsx:50-95`、`client/workbench/settings/settings-ops.ts:1-38`、`domain/curator/service.ts:260-290`、`domain/curator/run.ts:226-256`、`client/i18n/param-copy.ts`（reviewEnabled/reviewMode/触发时机）。未改其它文件、未实现、未跑宿主/浏览器/安装；不引用未在本轮亲自核过的他人结论。
- **Verdict：changes-required（0 高 / 2 中 / 12 低）**

一句话：v15 把上一轮 M1 的“渲染/文案”半边补上了（`inactive` 不渲染 Section/Note、不显示错误句、ReviewPage 保持既有不可用），也把 readError 重试旁注、reportRunId `''`、空草稿/恢复默认、`{savedNamesFull}`、`（含 invalidCount）` 规则等落了文；但 **inactive 没有进入 `viewStatus` 状态机，§3.5 的 8 字段冻结谓词仍是 `viewStatus!=='ready'`，按字面实现会重现 R39 M1 的“禁用 8 字段 + 假 alert”**；并且 **inactive 只识别 `SERVICE_UNAVAILABLE`，识别不了 review.view 路由本身未注册（runtime 行未激活/attach-failed）**，后一种“模块关闭”仍会显示假错误、死重试并冻结 8 字段。两条都在用户确认的“随模块关闭”边界上，属于规范层实锤，不是纯文案或审美。

---

## 一、中阻塞（必须修）

### M1 `inactive` 未进入 viewStatus 状态机；§3.5 的 8 字段冻结谓词与 §3.1“不冻结 8 字段”直接冲突（R39 M1 残留）

- **位置**：v15:74（inactive 分支与 `viewStatus` 定义）、v15:142（开关谓词）、v15:143（8 字段冻结谓词）、v15:163/221（只写 `viewStatus` loading/error）、COPY:49（`readError/degraded/viewStatus=error` 冻结 8 字段）对照 COPY:137（inactive 不冻结 8 字段）；G0-7/G0-9 清单 v15:230。
- **实锤（文本对读）**：
  1. v15:74 新增：“`inactive`：`q.review` 失败且错误为 `SERVICE_UNAVAILABLE`/review 服务未提供 → 不渲染 Section/Note、不显示错误句、**不冻结/不禁用既有 8 字段**、ReviewPage 保持既有不可用态（不是 error）”。这段只修了渲染与文案。
  2. 同一行末的 `viewStatus` 只定义 `loading | error | ready`：`ready` 明确是“**仅 fresh 成功且非 refreshing**”；inactive 不是 fresh 成功，也不是 refreshing。v15:163、221 仍只写“`viewStatus` loading/error”。
  3. v15:142/143 的**可执行谓词**仍是 `readError || degraded || viewStatus!=='ready'`；143 决定 `SettingsPage`/`model-whitelist-actions` 对 review 行任意保存字段与每字段 `恢复默认` 返回 alert `无法读取复核状态，暂时不能修改会话回顾设置。`、不写配置。谓词里没有 `inactive` 例外。
  4. COPY:49 写的是 `readError/degraded/viewStatus=error` 时冻结 8 字段——比 v15:143 窄，而 COPY:137 又说 inactive “不是 error”。三处对同一状态给出三种口径。
- **用户看到什么**（按 v15:143 字面实现）：

| inactive 的取值 | 结果 |
|---|---|
| `viewStatus='error'` | `viewStatus!=='ready'` 成立 → 既有 8 字段禁用/阻止保存/阻止 reset，点保存或恢复默认弹 `无法读取复核状态，暂时不能修改会话回顾设置。`——R39 M1 的假错误与字段锁原样回来（只是 Section 不再渲染） |
| `viewStatus='loading'` | 同上冻结，并且若页面停在 loading 文案就是永久“正在读取白名单状态…” |
| 新增 `'inactive'` | 同上冻结（`!=='ready'` 仍成立） |
| `viewStatus='ready'` | 不冻结，但违反 v15:74“ready 仅 fresh 成功”的定义；且 COPY:49 与 v15:143 继续各说各话 |

  也就是说：无论控制器给 inactive 填哪个值，都至少违反一条规范；要让“不冻结 8 字段”成立，必须加一条当前文本里不存在的例外。
- **影响**：用户确认的硬约束是“review 行缺失时功能随模块关闭”（v15:16）；R39 M1 的“应有”明确包含“8 字段可编辑/保存”。当前唯一规范正文 §3.5 是冻结字段的落地规则，实现者按它写 `SettingsField`/`settings-ops` 拦截时就会把 inactive 一起挡掉；G0-7 在 v15:230 只写了“q.review 刷新/降级/失败链路/…/viewStatus/保存回读刷新”，**没有断言 row-inactive 下 8 字段可编辑、保存/恢复默认无假 alert**；G0-9 只是服务端三探针。该缺口不会被现有 G0 文案兜住。
- **最小修正**：
  1. 把 inactive 写成显式状态：`viewStatus: 'loading' | 'error' | 'ready' | 'inactive'`（或 `{active:false}` 一等字段），并规定 `inactive` 时 `viewStatus='inactive'`、不进入 0/0b/error 任何白名单文案。
  2. v15:142-143 的冻结/隐藏谓词改为 `active && (readError || degraded || viewStatus!=='ready')`；明确 inactive 下 8 字段不冻结、save/reset 不弹 `无法读取复核状态，暂时不能修改会话回顾设置。`，也不走 `settings-ops` 的 whitelist 拦截。
  3. COPY:49 补“inactive 不在此列”，与 COPY:137 对齐。
  4. G0-7 增断言：review 行 inactive（含保留旧配置）→ 无 Section/Note、无该类错误句、8 字段可编辑且保存/恢复默认成功无假 alert、不冻结；active 但 view 抛错 → 0b；active 但查询失败 → error+冻结；三种状态各带“有/无缓存 payload”与“有/无 refreshFailure”各跑一遍。

### M2 `inactive` 只识别 `SERVICE_UNAVAILABLE`；runtime 行未激活/attach-failed 时 `review.view` 路由未注册（unmounted/notFound）→ 假错误 + 死重试 + 8 字段冻结

- **位置**：v15:74（inactive 判定只列 `SERVICE_UNAVAILABLE`/review 服务未提供，引 `op-kit.ts:79-82`、`routes.ts:376`）、v15:99（attach-failed 在 `ctx.provide('evolution',host)` 前抛出）、v15:143/176、COPY:137/139；G0-7/G0-9（v15:230）。v15:40/216 已把“review 模块未激活→off/随模块关闭”写成边界。
- **实锤（源码对读）**：
  1. 浏览器半由**独立的 UI 根行**加载：`packages/evolution/src/index.ts:1-17` 说明 UI 行是 `evolution-ui`（bare package root），host `apply` 为空，浏览器半与 runtime 行分离；routes 由 runtime 行注册：`rows/runtime.ts:143` `registerEvolutionRoutes(ctx, deps)`，且 `ctx.provide('evolution', host)` 在 `:73`。
  2. 设计自己要求写门在 `ctx.provide` **之前**挂载并可在失败时抛出（v15:99）；attach-failed 抛出后 `registerEvolutionRoutes`（runtime.ts:143）不会执行。用户单独关闭 runtime 行同理。此时 `review` 行即使仍是 active，`evolutionReview` 存在也没有路由。
  3. `SERVICE_UNAVAILABLE` 只在路由已存在、取服务时由 `platform/op-kit.ts:79-82` 抛出；路由未注册时客户端的 failure 是 **unmounted → notFound（无 code）**：`client/core/transport.ts:137` 映射 `{kind:'notFound',status:404}`，`query.ts:104-107` 将其存为 `failed/failure` 或 `refreshFailure`。因此 `failure.code === 'SERVICE_UNAVAILABLE'` 识别不到“runtime 行关闭/attach-failed”。
  4. v15:74 的 inactive 只覆盖“路由在、review 服务缺”一种。对“路由不在”的模块关闭态，按 v15:74→error：`q.review` 首载失败/刷新失败 → `viewStatus='error'` → `无法读取复核状态，请重试。` + `重试`（重试必然继续 404）+ 8 字段按 v15:143 冻结；ReviewPage 也短路成该句。这正是 R39 M1 描述过的“假错误 + 永远失败的重试 + 锁 8 字段”，只是触发条件从 review 行换成 runtime 行/attach-failed。
- **用户看到什么**：

| 状态 | 服务端/查询 | 按 v15 当前文本 | 应有 |
|---|---|---|---|
| review 行 inactive，runtime 行 active | `SERVICE_UNAVAILABLE` | inactive，正确 | 正确 |
| **runtime 行 inactive 或 attach-failed**，ui 行仍 active | 路由未注册 → unmounted/notFound | **error：`无法读取复核状态，请重试。` + 死重试；8 字段冻结；假 alert** | 模块关闭：无 Section/Note、无白名单错误句、8 字段不冻结、ReviewPage 既有不可用；重试仅在模块恢复后有意义 |
| 整包/UI 行被关闭 | 无 UI | 不适用 | 不适用 |

- **影响**：v15 新增的 attach-failed 是“启动保护失败 → 相关功能不启动”的安全路径（v15:99、COPY:157）。在这一路径下，设置页却告诉用户“复核状态读不到，请重试”，并锁住 8 个字段；而 `configForms` 是平台座位（`settings-ops.ts:17` 的 `runtime.configForms.get(rowId)`，由平台配置表单提供，不由 runtime 行 apply 注册），若它仍可用，8 字段本可保存——这一点需 G0 在 runtime 行 inactive 下实测，但无论表单是否可用，“假错误 + 死重试”都成立。这既误导又制造死路，和“UI 随模块关闭”冲突。
- **最小修正**：
  1. controller 的 inactive 判定扩为“查询失败且属于模块未提供”：`SERVICE_UNAVAILABLE`（review 服务缺）**或** 路由不可用（unmounted / `kind==='notFound'` / 无 code 的 404）；其余 network/timeout/server/protocol/refused 仍走 error。更稳的做法是让 `review.view` 在服务缺时由路由层返回可区分的 `{active:false}`（与 inactive 分支同源），路由缺失这一路仍由客户端按 notFound 兜底；两者不要互相替代。
  2. 明确规定“有缓存 payload 但 refreshFailure 为 SERVICE_UNAVAILABLE/unmounted”按 inactive 处理（模块关了就不再展示旧白名单状态，也不落 error 假错误句）。
  3. G0-7/G0-9 增探针：runtime 行 inactive、attach-failed（可观察失败）两种状态 + 有/无缓存 payload + refreshFailure 下，设置页无 Section/Note、无 `无法读取复核状态，请重试。`、8 字段可编辑/保存/恢复默认无假 alert；ReviewPage 为既有不可用（非白名单错误句）；并保留 active 网络/服务错误仍为 error 的对照。

---

## 二、低严重度 / 可选（不阻塞，建议同轮清；大多是 R39 低项未闭合或新文案的小口径）

| # | 位置 | 问题 | 建议 |
|---|---|---|---|
| L1 | v15:167、v15:223；COPY:122-135、COPY §2.2 | **Section/ReviewPage 文案归属仍未收口（R39 L9）**：v15:167 仍写“唯一 `reviewHeadline({enabled?, whitelist})`；ReviewPage headNote/detail 与 Section 共用”，v15:223 文件清单又列 `sectionHeadline`，而 COPY 的 Section 长句（如 enabled=false 的 `自动复核已停用；白名单模式仍会拒绝…`）与 ReviewPage 短句（`自动复核已停用 · …`）本来就是两套成品句。 | 明确“共用优先级/状态判定，不共用成品句”；删“唯一/共用”或改为 `reviewHeadline`（ReviewPage）与 `sectionHeadline`（Section）两函数；G0-15 分别快照，避免某句成死 key 或把 A/B 合并。 |
| L2 | v15:131、v15:161；COPY:88、91-92、162 | **普通坏名单面板计数仍可能不显示“含无效配置”（R39 L8 半闭合）**：v15:131 定义“普通坏名单的 `已保存 {savedCount} 个` 追加 `（含 {invalidCount} 个无效配置）`”，COPY:162 同；但 COPY:88/92 的普通面板/冲突计数只写 `已保存 {savedCount} 个 · 已选 {n} 个`，`另有 {invalidCount} 个无效配置` 只挂在 `最新已保存` 块。合法 0 + 无效 2 时普通面板仍是 `已保存 2 个 · 已选 0 个`，用户看不出 2 个是什么。 | 在 COPY:88/92 的普通计数句里补 `（含 {invalidCount} 个无效配置）`（invalidCount>0 时），与 `最新已保存` 的 `另有…` 分工写死；或统一用一个 `savedCountText`；G0-7 断言合法 0+无效 2 的渲染。 |
| L3 | v15:131、v15:161；COPY:35、91、162 | **`{m}` 公式与重名消歧范围（R39 L6/L13 残留）**：`还有 {m} 个` 未写 `m=max(0,count-3)` 且不含无效项；`重名以 provider/model 消歧` 只挂在 `{savedNamesFull}`，`最新已保存：{savedNames}`、Section 摘要 chips、`{draftOnly}`/`{savedOnly}` 只写“显示名/ids”，跨提供方同名模型仍可能被用户误认。 | 定义 `m=max(0,count-3)`（`savedCount` 另计无效项）；把“重名时显示 `provider/model`”提升为 `savedNames`/chips/差异共用规则；G0-15 加“3+ 合法 + 无效 + 跨 provider 重名”快照。 |
| L4 | v15:131；COPY:162 | **`{disallowed}` 仍写死 `、`**：同一行前面说“列表连接符按语言目录（非中文不用 `、`）”，后面 `{disallowed}` 仍定义为“`provider/model` 以 `、` 连接”。非中文诊断/工具模板会出现 `A、B`。 | 所有列表（savedNames/savedNamesFull/draftOnly/savedOnly/disallowed）统一走 `joinList(lang)`；G0-15 覆盖 en/de/ru 多模型。 |
| L5 | v15:151-152；COPY:58、61 | **`modeOn===null` + 空名单 + 仅关模式 的写失败句仍未显式归属（R39 L4 残留）**：v15:152/COPY:58 只给确认句与成功句；失败句只在 v15:151“空+mode on 仅关路径失败”和 COPY:61“on-empty+空保存”出现，“mode on/on-empty”是否覆盖 raw mode 非布尔的 null 态不明确。若实现套用 `modeOn===true/null` 首步失败句，会得到 `关闭白名单模式失败，未清空模型白名单。请重试。`——对本来就没有名单的确认（`恢复默认（关闭白名单模式）？`）是假描述。 | 在 v15:152 与 COPY:58 明写：该路径 `set mode=false` 失败 → `关闭白名单模式失败，请重试。`（无“未清空”），不 unset；G0-7 注入该路径写失败，断言确认句/失败句/无 unset 三者一致。 |
| L6 | v15:159 vs v15:132；COPY:141、143 | **“卸载 dirty/busy 阻止”仍在（R39 L3 原样）**：v15:132 与 COPY:141/143 明确离开设置页/刷新/关闭标签丢草稿、不弹 beforeunload，COPY 把“卸载阻止”解释为页内导航；但 v15:159 正文仍写“折叠/卸载 dirty/busy 阻止”。 | 把 v15:159 的“卸载”改为“页内导航/切换”，与 v15:132 对齐；G0-7 断言离页/刷新不弹 beforeunload、页内折叠/切换才阻止。 |
| L7 | v15:230；COPY:214；对照 R39 L11 | **G0-11 的 profile 路径 / 真实 timer 仍不具体（R39 L11 原样）**：只写“改 profile 配置”“自动真实 timer 启用 llmReview、绕过 first-run 门”；没有具体 profile 文件/键路径、timer 驱动方式（短间隔 setInterval/注入时钟/直接 run 的真实 rows）、可判定断言。 | 实现前在 runbook 写死 profile 文件路径与 `curatorProvider/curatorModel` 键路径、目录可见性准备、timer 驱动与绕过 first-run 的条件、断言字段；不可见即停下升版。 |
| L8 | COPY:176-177；v15:168/COPY:128；COPY:105 | **“配置服务”/“检查配置”未完全收口（R39 L12 残留）**：用户可见 readError 已从“检查配置服务”改成“请重试或检查配置”（好），但“检查配置”对 C 端仍没有下一步；工具模板 read-error 仍写 `after checking the configuration service`。 | 用户句补可执行下一步：`请重试；仍失败请重启 DSH 或查看诊断页/启动日志。`；工具模板加一句 `retry once; if it persists, restart DSH and check the startup log`（或在错误文档映射），8 语同步。 |
| L9 | v15:128 vs v15:230；COPY:141 | **`reportRunId===''` 已定义但 G0-11 未列例（R39 L10 残留）**：v15:128 明确 `undefined` 或 `''` 都算无报告、不降级；v15:230 的 G0-11 例子只写“无 reportRunId/有 reportRunId 且 null 或抛错”。 | G0-11 增一条 `reportRunId:''` → 正常空态、不返回 llm、不置 reportDegraded；保留“有且坏 → 降级”。 |
| L10 | v15:74；COPY:139；对照 `Review.tsx:28-30,47` | **ReviewPage 的 loading 句范围不清，可能把整页内容换成“正在读取白名单状态…”**：v15:74 的 loading 定义含 `refreshing===true`，`Section/ReviewPage viewStatus` 都指向该句；error/0/0b 都明写“ReviewPage 短路只显示本条”，loading 却没写。若按同一短路思路实现，用户点“刷新”或 tag 失效重取时，原有发现/反馈/统计会消失，只剩白名单状态句。 | 明确 loading 只短路 Section 的开关/字段；ReviewPage 首载沿用 LoadingBlock（或 `正在读取复核状态…`），刷新中保留旧内容 + 既有刷新提示，不显示假开关/旧白名单值；在 COPY:139 分别写 Section 与 ReviewPage 的 loading 呈现。 |
| L11 | v15:147、152；COPY:50、58 | **modeOn===null 空名单时警告句与确认句不一致**：警告固定写“请恢复默认（关闭白名单模式并清空模型白名单）后重新配置”，而空名单的确认是 `恢复默认（关闭白名单模式）？`（不 unset、不清空）。虽无功能伤害，但“清空”与实际动作不一致。 | 警告改为“请恢复默认（关闭白名单模式；名单非空时一并清空）后重新配置”，或按 count/invalidCount 分别出句；G0-7 对 null+空渲染断言。 |
| L12 | COPY:20；v15:186 | **“等待你确认的待批事项不受影响”可能被读成“弱模型新发起的待批写不受影响”**：按 I4，弱模型写调用在 `tools/pre-execute` 先于 approval/ask 被拒，新写请求不会进入待批；不受影响的是**已经存在**的待批事项。 | 改为“已经在你面前等待确认的待批事项不受影响”，避免与新请求混淆。 |

---

## 三、状态表（v15 应有的完整 UI 状态机；★ 为当前文本的缺口）

| 状态 | 判定 | Section | 8 字段（review 卡既有） | 面板（若已开） | ReviewPage |
|---|---|---|---|---|---|
| **inactive：review 行缺 / 服务 `SERVICE_UNAVAILABLE`** | v15:74 | 不渲染；无备注、无重试 | **不冻结/不禁用、可存、reset 不拦截**（v15:74） | 不适用 | 既有不可用态（非 error） |
| **inactive：runtime 行缺/attach-failed → 路由 unmounted/notFound** | ★ v15:74 未覆盖；按字面落 error | ★ 落 error：`无法读取复核状态，请重试。`+重试（死） | ★ 按 v15:143 冻结/假 alert | ★ 冻结句+重试旁注（死） | ★ 落 error 句 |
| active loading（首载无 payload 未失败，或 refreshing） | v15:74 | `正在读取白名单状态…`；禁开关/字段 | 冻结（`!=='ready'`） | `正在读取白名单状态…` 禁全部（COPY:47） | ★ loading 句范围不清（L10） |
| active error（非 refreshing 且首载失败/refreshFailure；缓存旧 readError/degraded 不参与） | v15:74/176 | 固定 `无法读取复核状态，请重试。`+重试；隐藏自身开关/字段 | 冻结/阻止保存+reset；假 alert？否（确为 active 查询失败，合理） | 冻结句（error 措辞）+`重试会重新读取配置并丢弃未保存的修改。` | 短路本条+重试 |
| ready + readError（degraded 可同真） | 优先级 0 | 0 句+重试；隐藏自身开关/字段 | 冻结/阻止保存+reset；`无法读取复核状态，暂时不能修改会话回顾设置。` | readError 冻结句+旁注；重试成功关面板/清草稿/提示 | 短路 0 句+重试 |
| ready + degraded（非 readError） | 0b | 0b 句+重试；隐藏 | 同上 | 复核状态冻结句+旁注 | 短路 0b 句+重试 |
| ready + on-invalid | 1 | 长警告（不谎称已开启）+`打开选择模型`/`恢复默认`（开关可见为开，可直关） | 可编辑（正常校验） | 修复态 dirty、保存规范化、空草稿拦截 | 优先级 1 句 |
| ready + on-empty | 2 | 长句+`打开选择模型`（+`恢复默认`仅关） | 可编辑 | 可选模型；空草稿拦截 | 优先级 2 句 |
| ready + enabled=false（state on/on-empty/on-invalid） | 3 | `自动复核已停用；白名单模式仍会拒绝…` | 可编辑 | 正常 | `自动复核已停用 · …`（短句） |
| ready + on + inject + enabled | 4 | 长警告+`改为插件内辅助` | 可编辑 | 正常 | 优先级 4 句 |
| ready + on 正常 | 5 | `当前效果：仅这 {n} 个模型能自动复核；…` | 可编辑 | 正常 | `自动复核已开启 · 仅白名单模型（{n} 个）` |
| ready + off（含坏名单） | 6 | `白名单模式已关闭`（坏名单中性句） | 可编辑 | 可预配置/清空 | 现有 enabled 文案 |

> 结论：除 inactive 两行外，active 的 loading/error/ready+优先级 0-6 的文案与控件归属在 v15 中自洽；readError>degraded、0b 仅非 readError、缓存旧值不作 ready 均已对齐。M1/M2 是“模块关闭”这一行的完整性问题。

---

## 四、已核对成立 / 本轮认可（不要求推翻）

1. **readError > degraded 收口成立**：v15:72（Review.tsx 先判 `whitelist.readError===true` 再判 `degraded===true`）、v15:167-169/176、COPY:128-139 一致；0b 仅非 readError；全键读错时两者同真走 0；0b 文案中性（不断言“配置读取失败”、不合成 enabled=false/停用）；G0-12 已含“同真→优先级 0、overview degraded→null”。0/0b 不依赖 `enabled`、仅 ready 正常路径用 `enabled`，已写死。
2. **reportRunId 三态成立**：v15:128 明确 `undefined` 或 `''` → 正常空态、不返回 llm、不置 reportDegraded；有非空 reportRunId 时 `report()` null/抛错 → 不返回 llm + `reportDegraded:true` + `上次整理结果读取失败，暂时无法显示。`；正常 → 安全子集。对读源码：`domain/curator/service.ts:268-271` 对 `undefined`/`''` 返回 null、artifact 缺失/错 kind/content 缺失/JSON 坏返回 null；`domain/curator/run.ts:249-254` 每次 pass（含 dry-run/LLM skip）写 `reportRunId`，因此 `reportDegraded` 只对应“有 id 但 artifact 读不到/坏”，不会对“从未整理”假报。
3. **parseJson 坏 JSON 非降级成立**：v15:72 由 `safeReviewView` 包 `parseJsonObject`，v15:230 明确“坏 JSON→lastRun:null 非降级（parseJsonObject 自捕获，不注入抛错）”；G0-12 不再把坏 JSON 当异常注入。
4. **局部降级不误伤主视图成立**：`feedbackDegraded` 只影响外层 feedback，反馈统计显示 `—`（不是 0）、反馈区显示 `反馈数据读取失败，暂时无法显示反馈信息。`（不是“还没有反馈记录”）且不禁用 Section/ReviewPage；`reportDegraded` 只影响“上次结果”；二者都不触发 0/0b/error。`routes.ts:336-347` 的 `feedbackViewOf` 确实可能抛错，由 `platform/view-safe.ts` 局部包裹是必要且正确的。
5. **viewStatus（active）与面板冻结成立**：loading（首载/refreshing）、error（首载失败/refreshFailure；缓存旧 payload 的 readError/degraded 不参与）、ready（仅 fresh 成功）三态定义与 v15:74/176/COPY:139 一致；固定句 `无法读取复核状态，请重试。`；`refreshing` 中显示 `正在读取白名单状态…` 并禁全部控件；面板 `readError/degraded/viewStatus=error` 三态分别措辞、冻结勾选/保存/恢复默认/开关/运行位置，只允许不写的关闭/取消或重试；**readError 面板也显示重试前旁注**（COPY:46 已补 `重试会重新读取配置并丢弃未保存的修改。`，COPY:47 同）；重试成功关面板/清草稿/`已重新读取配置；未保存的修改已丢弃。`；重试失败不谎称成功。active 场景的“不写 []/不清空/不盲重试”已写死。
6. **最新值/差异/覆盖/丢弃/不盲选成立**：`{savedNames}`（只读行前 3 + `还有 {m} 个`；空 `未选择模型`；`invalidCount>0` 追加 `另有 {invalidCount} 个无效配置`）与 `{savedNamesFull}`（动作提示全量、不截断、重名以 provider/model 消歧）分置；差异只渲染非空段（两侧/仅新增/仅移除/`与当前选择无差异`）；`采用最新值` 三句（两侧/仅新增/仅移除）与无差异不弹提示；`保留我的选择` 最新非空 `保存后将用当前选择覆盖最新已保存的 {savedNamesFull}。`、最新为空 `…覆盖最新已保存的名单。`；`已保存 {savedCount} 个 · 已选 {n} 个` 且 savedCount=count+invalidCount；冲突/回读不一致时**选择前保存禁用**；模式开且 draft 空按空草稿拦截（含“保留我的选择”）；写调用失败/写成功回读失败/回读一致/不一致/刷新失败五路文案齐全；`采用最新值` 后留面板按 §3.5 复检；`保留我的选择` 用最新 revision 并清冲突态。用户不会被盲覆盖。
7. **开关写失败/模式异常/恢复默认主闭环成立**：开关按 `modeOn` 三态（true 显示开可直关，含 on-empty/on-invalid raw true；false 显示关走 enable 校验；null 隐藏开关/字段）；写失败两向均不乐观切换、回弹真实 modeOn、两句专用 alert（`开启白名单模式失败，请重试。`/`关闭白名单模式失败，请重试。`）、刷新 snapshot/view；`enable.reason` 三支（read-error/invalid/empty）+ inject 阻止 + 不自动改写运行位置；modeOn true 时 dirty 可直关、仅 busy 阻止；off→on 在 dirty/reviewModeDraft/busy 时阻止并给提示；`modeOn===null` 隐藏开关、保留 `打开选择模型` 与 `恢复默认`、保存名单后提示仍需恢复（`已保存。白名单模式配置仍异常，请使用恢复默认后重新配置。`）；null 非空/坏走关闭+清空、null 空走 `恢复默认（关闭白名单模式）？` 只 set false 不 unset、成功 `已关闭白名单模式。`；恢复默认条件（busy/dirty/修复态/空）、默认焦点取消、Esc 回按钮、成功关面板/清草稿/`已选 0`；`set mode=false` 成功但 unset 失败 → 提示 `已关闭白名单模式，但清空模型白名单失败；请重试。`、UI 按 modeOn=false、重试走 unset-only；每次 mutate（成功或部分失败）后刷新 config/view；不写 []/不清空。
8. **既有 8 字段保存/reset 拦截（active 故障态）成立**：`readError || degraded || viewStatus!=='ready'` 时禁用/阻止保存与每字段 `恢复默认`（`SettingsField` reset 走 `settings-ops.resetFieldAction`，设计明确同步拦截）；`运行位置` 另句 `无法读取复核状态，暂时不能修改运行位置。`；不写配置。残留仅 M1/M2 的 inactive 例外。
9. **文案/归因/发布边界成立**：10 条 op×reason（nominate/condense × not-allowed/empty-list/config-invalid/read-error/route-unreadable）在 v15 与 COPY 两文件逐字 `DC`（程序化对读）；read-error 两句不含“不在白名单/加入白名单”；route-unreadable 两句都指向“配置文件中整理使用的模型设置（不在设置页）”；`更多说明` 整段、`已关闭白名单模式；已保存的模型名单保留；运行位置保持当前值。`、`关闭白名单模式失败，未清空模型白名单。请重试。`、`已关闭白名单模式并清空模型白名单。` 等关键句两文件 `DC`；5×2 工具模板在 COPY §5 齐全、无省略号、`action=unknown`/`未指定动作` 写明；`配置服务` 已从用户可见 readError 句与 curator read-error 句移除（残留见 L8）；`完成标准` 已改为既有术语 `完成时的最少工具调用`（与 `param-copy.ts:33` 的 label 一致）；`配置` 在“配置无效/配置异常/检查配置”中保留，属故障态术语（C 端可读性见 L8）。
10. **诊断/发布/未验证声明成立**：诊断白话 + raw（`AREA_PLAIN` 新值、plainReason、toolText、5 reason、curator 10 条、`plainWhitelistDiagnostic` 坏 JSON 回退 raw、200 条环形、仅本次运行期间保留/重启清空、不展示 lastSkip/lastDenied）齐；发布硬门齐全（同版本/同 tag 含 host+tools+UI 的内容断言；registry 新装 fresh profile、新版本号、不与 0.78.0 混装、不移动 v0.78.0；三层验收 fake/rc5 真机/至少一次真实提供方；真实模型证据为硬门，拿不到不发布除非用户明确豁免且发布记录写明范围，mock 不替代；G0-5/7/8/11 回写；8 语母语/390/暗色/读屏/桌面/真实模型未验均列明、未声称；`--deep`/learn/job child/文件/shell/外部同步边界写明）。
11. **边界与产品承诺**：`白名单 = 自动复核 + 插件工具写 + curator 模型步骤` 的口径一致，只写“尝试通过插件工具改技能或记忆会被拒绝”，不写“模型完全不能改”；只读/搜索不拦、仍计 usage/read-evidence；`feedback`/pin/unpin 属写；merge 不管；手动 review/learn 的弱写仍拒；前台解释“正在和你对话的这层会话，不含子代理和后台任务”与运行位置“当前会话（调试）”区分清楚；`更多说明` 边界段与实际机制对得上。

---

## 五、替代 / 更优实现建议（不改需求前提）

1. **把“模块是否可用”做成一等能力状态**（同时解决 M1/M2）：controller 暴露 `capability: 'loading' | 'ready' | 'error' | 'inactive'`，`inactive` 的来源 = `SERVICE_UNAVAILABLE` 或路由 unmounted/notFound（review/runtime 行未激活、attach-failed）；所有白名单/冻结 UI 都先看 `capability`，inactive 直接走“模块关闭”的空呈现，不进入 0/0b/error；8 字段冻结谓词写 `capability==='ready' && (readError || degraded)`（或等价 `active && …`）。这样 R39 M1、R42 M1/M2 这类“状态靠多个布尔拼、漏一个就假错误”的问题在模型层消除，G0 可穷举。
2. **停用 `viewStatus!=='ready'` 这种“非 ready 即故障”的默认拒绝**：对 8 字段冻结改成“仅当白名单确实可读但故障/加载中才冻结”，inactive 不在其中；否则任何新状态（inactive、未来只读、离线）都会自动被冻结，容易复发。
3. **把冲突/最新值块收进一个纯函数**（R39 建议仍适用）：`describeWhitelistConflict(saved, draft, lang)` 一次产出 `savedNamesText`（含 m 公式/无效项注记）、`countsText`、`diffText`、`adoptPrompt`、`keepPrompt`；内部 `joinList(lang)` 与重名 `provider/model` 消歧；UI 不手拼半句。可一次消掉 L2/L3/L4 并让 G0-15 只快照该函数的五态×坏名单×重名×3 语言。
4. **Section/ReviewPage 二源显式化**：`reviewHeadline`（ReviewPage 短句）与 `sectionHeadline`（Section 长句）都只做状态→句子的映射、共用同一优先级表；v15:167 与 COPY:122 改成“共用优先级，不共用成品句”，G0-15 分别逐状态快照。
5. **G0-11 用可注入 route + 可注入时钟**：除真实 timer 外，再给“真实 rows + fake clock/短间隔”的可重复版本；runbook 固定 profile 路径/键、first-run 门绕过条件与断言，避免“真实 timer 未验→发布前再猜”。

---

## 六、实锤 / 需验证

### 6.1 本轮实锤（规范/源码可直接对读）

- **M1**：v15:74（inactive 不冻结 8 字段；`viewStatus` 仅 loading/error/ready，`ready` 需 fresh 成功）vs v15:142-143（`readError || degraded || viewStatus!=='ready'` 冻结 8 字段并弹 `无法读取复核状态，暂时不能修改会话回顾设置。`）vs COPY:49（`readError/degraded/viewStatus=error`）vs COPY:137（inactive 不是 error、不冻结）；v15:163/221 只列 loading/error；G0-7 清单 v15:230 未列 row-inactive 的 8 字段断言。结论：inactive 无合法 `viewStatus` 取值同时满足“不冻结”与“ready 仅 fresh 成功”；按 §3.5 字面实现会冻结 8 字段并弹假 alert。
- **M2**：`index.ts:1-17`（UI 行 `evolution-ui` 独立、host apply 空；routes 在 runtime 行）；`rows/runtime.ts:73`（provide）、`:143`（registerEvolutionRoutes）；v15:99（attach 在 provide 前，失败抛出→143 不执行）；`platform/routes.ts:590`（路由仅在 runtime apply 内注册）；`platform/op-kit.ts:79-82`（SERVICE_UNAVAILABLE 仅在路由已到达、服务缺时抛）；`client/core/transport.ts:137`（unmounted→`{kind:'notFound',status:404}`，无 code）；`client/core/query.ts:104-107`（failed/refreshFailure 保存 failure）；v15:74（inactive 只列 SERVICE_UNAVAILABLE）。结论：runtime 行 off/attach-failed 时 `q.review` 的 failure 不是 SERVICE_UNAVAILABLE，按 v15:74 落 error，显示假错误 + 死重试并冻结 8 字段；`configForms` 是平台座位（`settings-ops.ts:17`），若在 runtime inactive 下仍可用，8 字段本可保存（待 G0 实测，不影响“假错误 + 死重试”成立）。
- **已核成立项**：`domain/curator/service.ts:268-271`（''→null）、`run.ts:249-254`（每次 pass 写 reportRunId）、`routes.ts:336-347`（feedbackViewOf 可抛）、`Review.tsx:28-30`（既有首载失败 FailureBlock/不可用态）、`param-copy.ts:33`（`完成时的最少工具调用` 为既有 label）、`param-copy.ts:34`（旧 `启用自动检查`，v15 改为 `启用自动复核`）；10 条 op×reason、更多说明、关键成功/失败句、`savedNamesFull`/`采用最新值`/`保留我的选择`/`（含 {invalidCount} 个无效配置）` 在两文件的 `DC` 对读结果。

### 6.2 需验证（实现后 / G0）

- M1/M2 的运行时表现：G0-7/G0-9 需实际覆盖 (a) review 行 inactive（SERVICE_UNAVAILABLE）、(b) runtime 行 inactive/attach-failed（路由 unmounted）、(c) active 但 view 抛错（degraded）、(d) active 但查询失败（error），各有/无缓存 payload、有/无 refreshFailure；断言 Section/Note、8 字段可编辑/保存/reset 无假 alert、ReviewPage 呈现、重试是否可能成功。本轮按规范与源码推导，未跑宿主。
- 其余 G0-1..15 全部未跑（多 prepend/ask、ALS、旧 aux、TOCTOU、保存回读/冲突、modeOn 非布尔、坏名单恢复、viewStatus 四格+refreshing、feedback/report 降级、真实 timer、预算 AST、tsc 判别式、8 语、390、暗色、读屏、真实模型、桌面），本报告不声称这些通过。
- L2/L3/L4 的最终 8 语/长名单/重名渲染、L7 的 profile/timer、L10 的 ReviewPage loading 呈现，需 G0-15/G0-11/G0-7 截图或快照验证。

---

## 七、未验证（本轮未做）

- 未实现、未跑宿主/浏览器/安装/G0；没有 DOM 或截图证据；M1/M2 是规范与源码推导，最终显示以 G0 复现为准。
- 未做 8 语母语审校、390/800/暗色/读屏/真实模型/桌面端验证；未做逐条 key 清单与实数（COPY:203 仍为“约 110–140，以实现前逐条清单为准”）。
- 未复核架构/协议/数据层（另有透镜）；未对 rc5 上游其它插件做新的对照；未验证 `curatorProvider/curatorModel` 的 fresh 目录可达性（G0-11 硬门仍待跑）。

---

## 八、必须修清单（进入实现前）

**必须（中阻塞 2 项）**

1. **M1（inactive × 8 字段冻结）**：`viewStatus` 显式加入 `inactive`（或 `active:false` 一等字段）；v15:142-143 的隐藏/冻结谓词改为 `active && (readError || degraded || viewStatus!=='ready')`；inactive 下 8 字段不冻结、save/reset 不弹 `无法读取复核状态，暂时不能修改会话回顾设置。`；COPY:49 与 COPY:137 对齐；G0-7 增 row-inactive 下 8 字段可编辑/保存/reset 无假 alert 的断言。
2. **M2（inactive 判定漏路由未注册）**：inactive 判定覆盖 `SERVICE_UNAVAILABLE` **与** unmounted/notFound（runtime 行未激活、attach-failed）；有缓存 payload 但 refreshFailure 为上述两类也按 inactive；active 的 network/timeout/server/protocol/refused 仍为 error；G0-7/G0-9 增 runtime-row-inactive 与 attach-failed 探针（无 Section/Note、无 `无法读取复核状态，请重试。`、8 字段可编辑/保存无假 alert、ReviewPage 既有不可用）。

**同轮建议（低，不单独阻塞；建议一并清）**

3. **L1**：`reviewHeadline`/`sectionHeadline` 二源写死，删“唯一/共用”歧义；G0-15 分别快照。
4. **L2/L3/L4**：普通坏名单面板补 `（含 {invalidCount} 个无效配置）`；`m=max(0,count-3)`；重名 `provider/model` 消歧扩展到 `savedNames`/chips/差异；`{disallowed}` 走 `joinList(lang)`；COPY 给 3+ 合法 + 无效 + 跨 provider 重名示例。
5. **L5**：null + 空名单 + 仅关模式的失败句明写 `关闭白名单模式失败，请重试。`（无“未清空”），G0-7 注入。
6. **L6**：v15:159“卸载”改“页内导航/切换”；G0-7 断离页/刷新不弹 beforeunload。
7. **L7**：G0-11 profile 文件/键路径、真实 timer 驱动与 first-run 绕过条件、可判定断言写入 runbook。
8. **L8**：“检查配置”补 C 端可执行下一步（重启 DSH/诊断页/启动日志）；工具 read-error 模板补同义英文指引；8 语同步。
9. **L9/L10/L11/L12**：G0-11 加 `reportRunId:''` 例；ReviewPage loading 呈现范围写死；modeOn null 空名单警告与确认句对齐；`等待你确认的待批事项` 改为“已经…”。

**结论：v15 的 active 路径与上一轮多数低项已实质改善，但仍不能按当前稿通过；M1/M2 修正后重审。**
