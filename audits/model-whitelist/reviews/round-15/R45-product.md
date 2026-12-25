# R45 · 产品 / 语义 / 发布 / UX 独立评审（v16 冻结稿）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v16.md`，sha256 `21e4a15ada1435b97c7cd6eaa318458f982ea84fd26c3a653789dd2651787732`；`audits/model-whitelist/COPY-DECK.md`，sha256 `2c839a8313797fc5cf720ff6681f9e3030229b7aefffac9e790e1f092e54fcd6`。评审开始与落盘前各重算一次，一致；两文件全文读完（257 / 214 行）。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- 透镜：产品 / 语义 / 发布 / UX。只读审查；本轮亲自对读的源码：`packages/evolution/src/index.ts` 相关说明、`rows/runtime.ts:40-155`、`rows/review.ts:68-234`、`rows/row-kit.ts:30-91`、`platform/op-kit.ts:54-97`、`platform/routes.ts:330-395`、`platform/tool-events.ts:19-38,294-345`、`client/core/query.ts:1-156`、`client/core/transport.ts:110-270`、`client/core/errors.ts:1-60`、`client/workbench/pages/Review.tsx:1-112`、`client/workbench/pages/Curator.tsx:35-150`、`client/workbench/settings/SettingsPage.tsx:1-91`、`client/workbench/settings/SettingsField.tsx:1-79`、`client/workbench/settings/settings-ops.ts:1-39`、`client/i18n/param-copy.ts:30-35`、`domain/review/service.ts:255-310,325-420`、`domain/curator/service.ts:255-310`、`domain/curator/run.ts:239-260`、`docs/configuration.md:97-101`、`docs/features.md:12`、`docs/tools.md:16,141`。未改其它文件、未实现、未跑宿主/浏览器/安装；不引用未在本轮亲自核过的他人结论。
- **Verdict：`pass-with-nits`（0 高 / 0 中 / 13 低）**

一句话：v16 把 R42 的两项中阻塞（inactive 未入 `viewStatus` 与 8 字段冻结谓词；inactive 只识别 `SERVICE_UNAVAILABLE`、漏路由未注册）**在规范层与源码事实两层都对上了**：`viewStatus` 四态、两处谓词显式排除 `inactive`、判定覆盖 `SERVICE_UNAVAILABLE` 与 unmounted/notFound、缓存 payload+refreshFailure 也进入 inactive、COPY 同步；`review` 服务缺失/路由缺失时不再出现白名单假错误、死重试或 8 字段假 alert。用户确认的产品边界（白名单=自动复核+插件工具写+curator 模型步骤；只支持 aux；只读/搜索放行；空名单阻止开启；默认关闭；merge 不管；front/audit 边界）保持成立，10 条 op×reason 与 214 行 COPY 的新句已入母稿，发布硬门齐全。剩余 13 项均为低严重度文案/口径/测试枚举/文档一致性问题，不阻塞进入实现；其中 L2（modeOn null 空名单的失败句与设计/母稿警告句不一致）与 L1（更多说明的“审计范围/工具面”措辞）建议在实现前顺手清掉。

---

## 一、R42 两项中阻塞的独立复核（结论：均已修）

| R42 项 | v16 落点 | 本轮源码/文本实锤 | 判定 |
|---|---|---|---|
| M1 `inactive` 未入 `viewStatus`；8 字段冻结谓词冲突 | v16:74 定义 `viewStatus: 'inactive'\|'loading'\|'error'\|'ready'`；v16:142-143 谓词 `viewStatus!=='inactive' && (readError \|\| degraded \|\| viewStatus!=='ready')`；v16:163；COPY:49 同一谓词并注“inactive 不冻结（resetFieldAction 同步拦截）”；COPY:137 | `SettingsField.tsx:47-51` 的 `disabled`、`SettingsPage.tsx:70-73` 的 `onSave/onReset` → `settings-ops.ts:22-39` 的 `saveFieldAction`/`resetFieldAction` 是实际保存/reset 路径，设计明确同步拦截；`inactive` 被排除后不会弹 `无法读取复核状态，暂时不能修改会话回顾设置。` | **修好** |
| M2 `inactive` 只识别 `SERVICE_UNAVAILABLE`；runtime 行关闭/attach-failed → unmounted 落 error/死重试/冻结 | v16:74 inactive 覆盖 `SERVICE_UNAVAILABLE` 或 transport unmounted/notFound（无 code），且“缓存旧 payload+refreshFailure 且路由 unmounted 同样 inactive”；v16:74 末 G0-7 覆盖；v16:230 G0-7/G0-9；COPY:137 列 row-inactive、runtime-row-inactive/attach-failed、active-but-error 三对照 | ① `op-kit.ts:79-82` `serviceOf` 在服务缺/`status:'unavailable'` 时抛 `OpError('SERVICE_UNAVAILABLE')`；`routes.ts:372` `review.view` 经 `serviceOf('evolutionReview')`。② `transport.ts:137` 把 `unmounted` 映射为 `{kind:'notFound',status:404}`；`transport.ts:185-194` 把 envelope 错误映射为 `{kind:'refused', code:'SERVICE_UNAVAILABLE'}`。③ `rows/runtime.ts:73` `provide('evolution',host)` 在 `:143 registerEvolutionRoutes` 之前，attach 失败抛错则路由不注册。④ `query.ts:94-107`：首载失败进 `failure`，有缓存时失败进 `refreshFailure` 并保留 `data`、`refreshing:false`；两种都能被 inactive 判定覆盖。⑤ `rows/review.ts:116-120` 的 `evolutionReview` 只有提供（`status:'available'`）或缺失，没有 `status:'unavailable'` 态，`isReviewActive` 用存在性判定与源码一致。⑥ `Review.tsx:29-31` 既有失败态为 `FailureBlock`，符合“ReviewPage 保持既有不可用态”。⑦ `feedbackViewOf` 在 `routes.ts:336-350` 可抛，v16:72-73 明确由 `platform/view-degrade.ts` 包裹为 `feedbackDegraded`，不会再抢在 `serviceOf` 前把 `review.view` 变成非 SERVICE_UNAVAILABLE 错误 | **修好（规范与源码对齐）** |

补充核对：

- **inactive 不冻结 8 字段**：COPY:49 已从“readError/degraded/viewStatus=error”改为 `viewStatus!=='inactive' && (readError/degraded/viewStatus=error/loading)`；v16:142-143、v16:163 与 COPY:137 四处一致。`inactive` 不进入错误句，也不走 `settings-ops` 白名单拦截；`configForms` 若不可用只会落既有通用保存错误，不会出现白名单假 alert。与“随模块关闭”一致。
- **“只在前台”是否有误导**：更多说明先写“只在前台会话里触发自动复核”，随后写“自动复核沿用现有会话审计范围（仅已启用且工具面符合的会话）；未审计的会话不会触发……”。这是必要条件的叠加，不是“前台即触发”的充分承诺；`reviewEnabled`、aux、非空、路由可判定等条件分别在开关/状态/警告句里交代，**不构成“只在前台”误导**。审计范围句本身的措辞/条件性问题见 L1。
- **8 字段保存/reset 的故障态**：`viewStatus` 为 loading/error 或 ready+readError/degraded 时禁用/阻止保存与每字段 `恢复默认`，运行位置另句；`inactive` 例外；与用户确认的“inactive 不冻结”一致（`settings-ops.ts` 是真实 reset 入口）。
- **ReviewPage 既有不可用**：`Review.tsx:28-31` 首载无数据时 loading→`LoadingBlock`、failed→`FailureBlock`；设计只要求 inactive 保持该既有路径，不新增白名单错误句。成立；loading 刷新时的呈现范围残留见 L3。

---

## 二、状态表与文字线框（按 v16 应落成的 UI 状态机）

### 2.1 状态表

| 状态 | 判定（v16 落点） | Section（白名单子节） | 既有 8 字段 | 面板（若已打开） | ReviewPage |
|---|---|---|---|---|---|
| **inactive：review 行缺（SERVICE_UNAVAILABLE）** | v16:74 | 不渲染；无 Note、无错误句 | 不冻结/不禁用；保存、reset 不弹白名单假 alert | 不适用（Section 消失） | 既有不可用态（`FailureBlock`/有缓存时既有行为） |
| **inactive：runtime 行关闭/attach-failed（unmounted/notFound）** | v16:74 | 不渲染；无错误句；有缓存 payload+refreshFailure unmounted 同样 inactive | 不冻结/不禁用；无假 alert | 不适用 | 既有不可用态 |
| **active loading**（首载无 payload 且未失败，或 refreshing，含重试中） | v16:74/176 | `正在读取白名单状态…`；无假开关/旧值；禁开关/字段 | 冻结（`viewStatus!=='ready'`） | `正在读取白名单状态…`；全控件冻结；保存中 `aria-busy` | **残留 L3**：首载沿用 `LoadingBlock`、刷新中保留旧内容+既有提示未写死 |
| **active error**（非 refreshing 且首载失败或 refreshFailure；缓存旧 payload 的 readError/degraded 不参与） | v16:74/176；COPY:139 | 固定 `无法读取复核状态，请重试。`+`重试`；隐藏自身开关/字段 | 冻结/阻止保存+reset；`无法读取复核状态，暂时不能修改会话回顾设置。`（运行位置另句） | `无法读取复核状态，不能保存修改；已保存的内容没有被改动。可以重试，或关闭面板（不保存）。`+旁注 `重试会重新读取配置并丢弃未保存的修改。`；仅关闭/取消或重试 | 短路只显示固定句+重试；不把旧缓存当实时 |
| **ready + readError**（degraded 可同真→优先级 0） | v16:72/74/167-169；COPY:128/137 | 0 句+重试；隐藏开关/摘要/选择/保存/恢复默认 | 冻结；`无法读取复核状态，暂时不能修改会话回顾设置。` | 冻结句（readError 款）+同旁注；重试成功→关面板/清草稿/`已重新读取配置；未保存的修改已丢弃。` | 短路 0 句+重试；不显示统计/空态/反馈 |
| **ready + degraded（非 readError）** | 0b；v16:169；COPY:129 | 0b 句+重试；隐藏 | 冻结 | 冻结句（复核状态款）+同旁注 | 短路 0b 句+重试 |
| **ready + on-invalid**（非 readError；modeOn true/false/null 三态） | v16:145-147；COPY:48/50/52/102-103 | true：长警告（不谎称已开启）+`打开选择模型`/`恢复默认`，开关显示开可直关；false：中性句，开关关，点击 on→invalid alert+展开；null：警告“模式配置异常”，开关/字段隐藏，保留 `打开选择模型`+`恢复默认`（唯一写 false 出口） | 可编辑/可保存（正常校验） | 修复态 `dirty=true`、保存规范化合法集；空草稿拦截；modeOn null 保存后提示仍需恢复默认 | 优先级 1（非 readError） |
| **ready + on-empty** | v16:171；COPY:51 | `白名单模式已开启，但模型白名单为空……`+`打开选择模型`；开关显示开可直关；`恢复默认` 走仅关模式 `关闭白名单模式？` | 可编辑 | 可选模型；modeOn true 空草稿保存被拦 | 优先级 2 |
| **ready + enabled=false**（state on/on-empty/on-invalid，非 readError） | v16:172；COPY:39/132 | `自动复核已停用；白名单模式仍会拒绝名单外模型通过插件工具写技能或记忆。` | 可编辑 | 正常 | 优先级 3（短句） |
| **ready + on + inject + enabled** | v16:173；COPY:42/133 | inject 长警告+`改为插件内辅助`；开关仍显示开 | 可编辑（保存 inject 被阻止并清草稿） | 正常；`reviewModeDraft` 阻止开白名单 | 优先级 4 |
| **ready + on 正常（aux、enabled）** | v16:174；COPY:38/134 | `当前效果：仅这 {n} 个模型能自动复核；……` | 可编辑 | 正常 | `自动复核已开启 · 仅白名单模型（{n} 个）` |
| **ready + off（含坏名单、modeOn false/undefined）** | v16:175；COPY:52 | `白名单模式已关闭`；坏名单加大中性提示；可预配置/清空 | 可编辑 | 可预配置/清空；modeOn false 可存空 | 现有 `自动复核已开启/已停用`，不显示白名单状态 |
| **旧宿主无 `whitelist` 字段** | v16:163 | 不渲染 Section/Note | 不冻结；按现有 | 不适用 | 现有 enabled 文案 |

> 结论：除 L3 的 ReviewPage loading 呈现范围外，状态表在 `inactive / loading / error / ready+0/0b/1-6/off` 上闭合，未发现新的假错误、假空态或“旧缓存当实时”。

### 2.2 文字线框（设置页会话回顾卡，v16 目标）

```
会话回顾卡
├─ [8 个既有字段]  运行位置 / 启用自动复核 / 检查间隔…   ← inactive 时不冻结；active 故障/加载时冻结
├─ 只允许指定模型自动复核（白名单模式）  <section role=group aria-labelledby>
│   ├─ 子节说明（aria-describedby）
│   ├─ ▸ 更多说明（折叠，v16:186 = COPY:20 逐字）
│   ├─ 白名单模式  [已开启/已关闭]   hint；modeOn=null/readError/degraded/loading/error 时隐藏
│   ├─ 白名单模型  摘要（未选择模型 / 已选 N 个[+chips 前3 + 还有 m 个] / 已选 N 个 · 白名单模式关闭，暂不生效）
│   │                [选择模型]（或 状态警告 + 打开选择模型 / 恢复默认）
│   ├─ 内联状态 / role=alert 阻止与错误 / role=status 成功
│   ├─ 面板（内联，非 modal）：
│   │   已选三组（已保存且目录可见 / 已保存但无法核对或找不到 / 草稿新增但找不到）
│   │   目录状态：loading / 整体失败+重试（已保存组仍可取消、可保存）/ 无目录服务 / provider failures / 空态
│   │   [刷新模型目录] … 已保存 N 个（含 m 个无效配置） · 已选 n 个 … [保存] [取消]
│   │   冲突/回读不一致只读块：最新已保存：{savedNames}；差异（仅非空段）；动作提示；[采用最新值][保留我的选择][取消]
│   └─ 恢复默认（单按钮；位置沿用现有字段级恢复位置；行为按 §3.5，唯一能写 mode=false 的出口）
└─ 兼容旧版脚注
```

> 面板打开后遇 readError/degraded/viewStatus=error：整块冻结为只读提示 + 关闭/取消 + 重试（旁注说明重试会丢未保存草稿），不写 []/不清空；重试成功关面板、清草稿、给丢弃提示。

---

## 三、低严重度 / 可选清单（不阻塞；按影响排序）

| # | 位置 | 问题（实锤） | 最小修正 |
|---|---|---|---|
| **L1** | v16:186 = COPY:20；v16:80；`docs/configuration.md:101`；`rows/review.ts:82-92`、`platform/tool-events.ts:315-335` | **“会话审计范围（仅已启用且工具面符合的会话）”是内部术语，且只对 `review.sessionScoped=true` 成立**。`createSessionAuditedProbe`：`sessionScoped!==true` 时返回 `()=>true`（所有会话都被审计）；`all`/`host` 生成补丁设 true，默认 false。对非 all/host 部署，“仅已启用且工具面符合”会把全部会话都审计说窄了；对 C 端，“已启用”无指代、“工具面”是开发词。核心句“未审计的会话不会触发，也不会记白名单跳过诊断”本身正确；“只在前台”不误导。 | 改成白话且分条件：如“自动复核仍沿用现有的复核范围（部分会话本来就不会自动复核，例如当前会话用不到技能或记忆工具的）；不在范围内的会话不会触发，也不会记白名单跳过诊断。”若保留“仅已启用…”，至少写成“启用了会话级范围限制时……”并同步 G0-14。 |
| **L2** | v16:147、v16:151-152；COPY:50、58、60、61 | **modeOn===null + 空名单 + 仅关模式的失败句仍未归属，且设计稿警告与母稿不一致**。COPY:50 警告已改为“请恢复默认（关闭白名单模式）”；v16:147 仍是“（关闭白名单模式并清空模型白名单）”，与空名单实际只 `set mode=false` 不符。v16:152/COPY:58 只写确认句 `恢复默认（关闭白名单模式）？` 与成功句 `已关闭白名单模式。`，没写 `set mode=false` 失败该用哪句；COPY:60 的 `关闭白名单模式失败，未清空模型白名单。请重试。` 对空名单是假描述，COPY:61 的 `关闭白名单模式失败，请重试。` 只挂在 on-empty/空保存。 | v16:147 对齐 COPY:50。v16:152 与 COPY:58 明写：该路径 `set mode=false` 失败 → `关闭白名单模式失败，请重试。`，不 unset、不出现“未清空”；G0-7 注入该路径失败断言确认句/失败句/无 unset 三者一致。 |
| **L3** | v16:74、v16:176；COPY:139；`Review.tsx:28-31,47` | **ReviewPage 的 loading 呈现范围仍不清（R42 L10 残留）**。v16:176 仍把 `Section/ReviewPage viewStatus` 合写为“loading→`正在读取白名单状态…`”；未写 ReviewPage 首载沿用 `LoadingBlock`、刷新中（`refreshing===true`）保留旧内容+既有刷新提示，还是整页换成这一句。若按“同 error 一样短路”实现，用户点刷新会短暂丢掉全部统计/发现/反馈。 | 在 v16:176/COPY:139 分 surface 写死：loading 只短路 Section 的开关/字段；ReviewPage 首载用既有 `LoadingBlock`，刷新中保留旧内容与既有刷新提示，不显示假开关/旧白名单值。G0-7 加页面刷新截图/快照断言。 |
| **L4** | v16:230；COPY:137；v16:74、v16:163 | **G0-7/G0-9 清单没有把 inactive 的断言写清**。v16:230 G0-7 只列“q.review 刷新/降级/失败链路/开关关闭/readError/degraded/viewStatus/保存回读刷新”，G0-9 只列三探针+“旧宿主 view”；真正要求三对照的是 COPY:137，且未逐条写“8 字段可编辑/保存/每字段 reset 成功且无假 alert、Section/Note 不渲染、ReviewPage 既有不可用”。规范正文已写清，但测试清单弱一档会有漏测风险。 | G0-7 增逐条断言：review 行 inactive（SERVICE_UNAVAILABLE）与 runtime 行 inactive/attach-failed（unmounted/notFound），各带“有/无缓存 payload”×“有/无 refreshFailure”；断言无 Section/Note、无 `无法读取复核状态，请重试。` 与 `无法读取复核状态，暂时不能修改会话回顾设置。`、8 字段可编辑且保存与每字段恢复默认成功无假 alert、ReviewPage 为既有不可用；并保留 active-but-error 对照。G0-9 同步列 UI 侧。 |
| **L5** | v16:131；COPY:162 | **`{disallowed}` 仍写死 `、`**：同一行前面说“列表连接符按语言目录（非中文不用 `、`）”，后面又写“`{disallowed}`=`provider/model` 以 `、` 连接”。en/de/ru 多模型诊断会出现 `A、B`。R42 L4 未闭合。 | 所有列表（savedNames / savedNamesFull / draftOnly / savedOnly / disallowed）统一走 `joinList(lang)`；G0-15 覆盖 en/de/ru 多模型。 |
| **L6** | v16:131、v16:161；COPY:35、88、91-92、162 | **重名消歧仍只挂在 `{savedNamesFull}`；普通坏名单的面板计数在冲突态没有“含无效配置”注记**。`最新已保存：{savedNames}`、chips、`{draftOnly}`/`{savedOnly}` 仍只写“显示名/ids”，跨提供方同名模型可能被误认；COPY:88 普通面板有 `已保存 {savedCount} 个（含 {invalidCount} 个无效配置） · 已选 {n} 个`，COPY:92 冲突/回读不一致只用 `已保存 {savedCount} 个 · 已选 {n} 个`（仅上方“最新已保存”块有 `另有 {invalidCount} 个无效配置`）。 | 把“重名时显示 `provider/model`”提升为 `savedNames`/chips/差异共用规则；冲突计数行同样在 `invalidCount>0` 时追加 `（含 {invalidCount} 个无效配置）`，或统一一个 `savedCountText`；G0-15 加“3+ 合法 + 2 无效 + 跨 provider 重名”快照。 |
| **L7** | COPY:44、128；COPY:176-177；v16:168 | **readError 的用户句与工具模板仍停在“检查配置 / configuration service”**。`请重试或检查配置。` 对 C 端没有可执行下一步；工具模板 `after checking the configuration service; do not retry` 更内部。不是错误事实，是行动性不足。R42 L8 残留。 | 用户句补 `请重试；仍失败请重启 DSH，或查看诊断页/启动日志。`；工具模板补 `retry once; if it still fails, restart DSH and check the startup log`（或错误文档映射）；8 语同步。 |
| **L8** | v16:128、137、230；COPY:214 | **G0-11 的 profile 路径/真实 timer 仍不具体，`reportRunId===''` 未列入 G0-11 例**。仍只写“改 profile 配置”“自动真实 timer（启用 llmReview、绕过 first-run 门）”；没有具体 profile 文件路径、`curatorProvider/curatorModel` 键路径、first-run 门绕过条件、短间隔/可注入时钟与断言字段。v16:128 写了 `reportRunId===''` 语义，但“G0-11 两例（无报告正常/有报告但 artifact 缺失或 JSON 损坏降级）”未单列该例。R42 L7/L9 残留（低，但发布前必须落成可执行 runbook）。 | 实现前 runbook 写死：profile 文件与键路径、默认 `deepseek-official/deepseek-v4-pro` 的 fresh 目录可见性准备、first-run 门绕过条件、真实 timer 驱动方式（短间隔 + 可注入时钟双跑）与可判定断言（report/llm.message/diagnostics/无落盘）；G0-11 增 `reportRunId:''` → 正常空态、不返回 llm、不置 reportDegraded。 |
| **L9** | v16:167 vs v16:223；COPY:122-135 | **Section/ReviewPage 文案归属的措辞仍两说**：v16:167 写“唯一 `reviewHeadline({enabled?, whitelist})`；ReviewPage headNote/detail 与 Section 共用”，同一行后半又说“并非同一句；Section/Page 各用本行”；v16:223 文件清单同时列 `reviewHeadline`/`sectionHeadline`。语义已说清（共用优先级、不共用成品句），但“唯一”与 `sectionHeadline` 并存，易让实现者只写一个函数后给某句留死 key。R42 L1 残留。 | 删“唯一”，明确“`reviewHeadline`（ReviewPage 短句）与 `sectionHeadline`（Section 长句）两个纯函数，共用同一优先级表”；G0-15 分别逐状态快照，确保每句都被用到。 |
| **L10** | COPY:21 vs v16:148-152、v16:147 | **“字段级 `恢复默认` 沿用现有位置”可能被读成两个配置字段各有一个独立 reset**。v16:147 说 `恢复默认` 是“唯一能写 mode=false 的出口”，v16:148-152 的 `恢复默认` 是带确认、安全顺序（先关模式再 unset）、可清空的子节级动作，与既有 `SettingsField` 的“单字段 unset”不是同一语义。COPY:21 的“字段级”措辞有歧义。 | 改为“白名单子节只保留一个 `恢复默认`（行为见 §3.5）；按钮位置沿用现有字段级恢复位置，不按两个配置字段各设独立 reset”；G0-7 断言不存在能单独 unset mode 或 list 的第 3 个入口。 |
| **L11** | v16:186、COPY:18、38；v16:117-138 | **主路径与“当前效果”未提 curator 模型步骤也受名单限制**。子节说明和 `当前效果：仅这 {n} 个模型能自动复核；名单外模型尝试通过插件工具改技能/记忆会被拒绝。` 都只讲自动复核与写入；自动整理（nominate/condense）的模型步骤也被门控，这一点只在折叠“更多说明”和跳过句里出现。C 端开启白名单后，自动整理可能因治理模型不在名单而跳过挑选，用户会觉得是另一件事。 | 在子节说明末尾或 `当前效果` 补半句：`自动整理里用模型挑选或改写的步骤也只使用名单内的模型。`（8 语同步）；跳过句仍按 10 条。不阻塞：更多说明与跳过消息已可发现。 |
| **L12** | v16:82、84、133；v16:200、205；v16:230 G0-14 | **非 completed × 非前台 的优先级在正文/矩阵里两说；矩阵未写“即使 reviewEnabled=false”**。v16:82 写“非 completed：直接既有 `review.turnEnd` 返回”；v16:84 写“非 off：先判前台，`!isForeground`→静默 return，不调 turnEnd”；矩阵 200 行“子代理/job child（非前台）→静默返回…不调 turnEnd”，205 行“非 completed→原 turnEnd”。交集（子代理/job child 的非 completed 轮）到底是“原 turnEnd”还是“静默 return”未定义。另 v16:133 说“非前台×disabled…矩阵注明”，但矩阵非前台行只写“即使 readError”，没写“即使 reviewEnabled=false”。实际产品影响小：源码 `shouldCompletionReview` 只对 `completed` 为真，`turnEnd` 对非 completed 不产 plan（`service.ts:398-410`），只可能结算/推进该会话债务；不产生自动复核。 | 明确顺序：建议“inactive/off/前台/audited 判定之前，先按 reasonKind 分流：非 completed→既有 turnEnd；completed→按 §3.2”。矩阵拆成“completed 非前台→静默”与“非 completed（任何前台/后台）→既有 turnEnd（不记白名单、不调 LLM）”；非前台行补“即使 reviewEnabled=false 也静默”。G0-14 加该交集断言。 |
| **L13** | COPY:194 vs v16:137 | **“并入 run().message/summaryOf”与“summaryOf 不承担 skip”不一致**。源码 `domain/curator/run.ts` 的 `summaryOf` 只产出 `run: stale:…` 计数串，`plainCuratorSummary` 只按前缀转白话；v16:137 的载体是 `llm.message`，`run().message` 并入，`summaryOf` 不承担。COPY:194 写“并入 run().message/summaryOf”，会让人误以为 `lastSummary` 也要带跳过句。 | COPY:194 改为“写入 `report.llm.message` 并并入 `run().message`；`lastSummary`/`summaryOf` 不承担 skip，`plainCuratorSummary` 遇 skip message 原样保留”；G0-11 断言 `run().message`、`report.llm`、`curator.view.llm.message`、ResultCard、`curator report` 五处载体，不要求 `lastSummary`。 |

> 另有两项非缺陷观察：① `配置异常`（modeOn 非布尔）与 `配置无效`（名单坏）在 Section 分开措辞、ReviewPage 优先级 1 统一为“配置无效”，而 COPY:203 写“统一「配置无效」”；建议 COPY:203 注明“模式异常”是 mode 非布尔的专用前缀，或接受为有意区分。② 冲突/回读不一致的“采用最新值/保留我的选择”提示是内联还是二次确认，设计未写死（COPY:91-92 只说“展示此句”）；内联即可，建议 G0-15 固定为按钮旁/确认内两者之一。

---

## 四、实锤 / 需验证

### 4.1 本轮实锤（规范/源码可直接对读）

1. **哈希与基线**：两份文件哈希与派发值一致；仓库 HEAD `7befffaa3`、rc5 源码 HEAD `42235f12` 与设计声明一致。
2. **inactive 修复为真**：`op-kit.ts:79-82`、`routes.ts:372`、`transport.ts:137,185-194`、`query.ts:94-107`、`rows/runtime.ts:73,143`、`rows/review.ts:116-120`、`Review.tsx:29-31`、`settings-ops.ts:22-39`、`SettingsField.tsx:47-51` 与 v16:74/142-143/163、COPY:49/137 对读；两处谓词均显式 `!=='inactive'`，COPY:49 不再是 `!=='ready'` 的旧谓词。R42 M1/M2 的规范冲突消失。
3. **更多说明逐字**：COPY:20 的 458 字整段在 v16:186 出现（`Contains=True`，整段相等）；`只在前台…不含子代理和后台任务`、`自动复核沿用现有会话审计范围…`、`等待你确认的待处理事项`、`查看和搜索技能…仍计入使用统计`、`通过命令行、脚本、run_code 或文件工具…不在本拦截范围` 均两文件逐字一致。
4. **10 条 op×reason**：nominate/condense × not-allowed/empty-list/config-invalid/read-error/route-unreadable 十条在 v16:119-127 与 COPY:184-193 逐条 `DC`（两文件均包含）；read-error 句均无“不在白名单/加入白名单”；route-unreadable 两条均指向“配置文件中整理使用的模型设置（不在设置页）”。`tool-denied` 5 reason × 2 tool 十模板在 COPY:160-178，`action=unknown`/“未指定动作”写明，无省略号。
5. **关键句**：`已关闭白名单模式；已保存的模型名单保留；运行位置保持当前值。`、`已关闭白名单模式。`、`已关闭白名单模式并清空模型白名单。`、`已清空模型白名单。`、`关闭白名单模式失败，请重试。`、`关闭白名单模式失败，未清空模型白名单。请重试。`、`清空模型白名单失败，请重试。`、`已关闭白名单模式，但清空模型白名单失败；请重试。`、`至少保留一个模型；或先关闭白名单模式。`、`已重新读取配置；未保存的修改已丢弃。`、`无法读取复核状态，请重试。`、`无法读取复核状态，暂时不能修改会话回顾设置。`、`无法读取复核状态，暂时不能修改运行位置。`、`反馈数据读取失败，暂时无法显示反馈信息。`、`上次整理结果读取失败，暂时无法显示。` 均两文件一致。**唯一反向不一致**是 v16:147 的 modeOn null 警告：“（关闭白名单模式并清空模型白名单）”仅设计稿有，COPY:50 为“（关闭白名单模式）”（见 L2）。
6. **术语**：v16:32 `启用后按检查间隔或完成时的最少工具调用自动复核…` 与 `param-copy.ts:33` 既有 label `完成时的最少工具调用` 一致；`待批` 已从可见文案改为 `等待你确认的待处理事项`；`启用自动检查` 已从新文案改为 `启用自动复核`（COPY:31/118）；v16:159 已无“卸载阻止”，与 COPY:143 的“不使用‘卸载阻止’措辞”一致。
7. **COPY 体量**：对 COPY 中反引号内 ≥5 字的中文字符串做朴素去重计数，得 **115** 条（其中 77 条句末带标点），与“约 110–140 条新增（§2.2 约 60+；以实现前逐条清单为准）”量级相符；最终 key 清单/实数仍应固定（未验证，不阻塞）。
8. **reportRunId 语义**：`domain/curator/service.ts:268-278` 对 `''`/`undefined` 返回 null，artifact 缺失/错 kind/content 缺失/JSON 坏返回 null；`run.ts:249-254` 每次 pass 写 `reportRunId`；设计“无 reportRunId → 正常空态不降级；有 reportRunId 且 report() null/抛错 → reportDegraded”与源码一致，且明确用同一次 `base=svc.status()` 的 `reportRunId`。`reportDegraded` 不会对从未整理假报。
9. **parseJsonObject 坏 JSON**：源码 `domain/review/service.ts` 的 `parseJsonObject` 自捕获，坏 JSON 返回 null；v16:230 G0-12 “坏 JSON→lastRun:null 非降级”与源码一致。
10. **curator 显示载体**：`run.ts` 的 `summaryOf` 只产计数串（L13）；设计以 `llm.message` 为唯一跳过显示载体、Curator.tsx “上次结果”优先 `data.llm.message`，能绕开 `summaryOf` 正确显示跳过；手动 ResultCard 与 `curator report` 走 `run().message`/`llm.message`。
11. **发布硬门**：v16:233 与 COPY:211-214 明确同版本/同 tag 同时含 host+tools+UI、tag 内容断言、registry 新装 fresh profile、新版本号不混 0.78.0、不移动 v0.78.0、三层验收（fake/rc5 真机/至少一次真实提供方）、真实模型证据为硬门（拿不到不发布，除用户明确豁免且发布记录写范围，mock 不替代）、G0-5/7/8/11 回写、8 语母语/390/暗色/读屏/桌面端列未验证；未发现夸大“桌面已验证”或“真实模型已过”。

### 4.2 需验证（实现后 / G0）

- 全部 G0-1..15 未跑。特别是 G0-7 的 inactive 三对照（有/无缓存、有/无 refreshFailure）、active-but-error、refreshing 中 loading、readError+degraded 同真；G0-9 review active 三探针 × 写门/curator 门 + 旧宿主；G0-11 真实 timer/condense 真机/reportRunId 三态；G0-12 局部降级；G0-14 前台/子代理/job child 与 disabled 交集。
- 8 语母语审校、390 de/ru 长词、暗色、读屏、800、桌面端、至少一次真实提供方；本报告未做任何界面/宿主验证。
- 逐条 key 清单与 8 语实数（约 110–140 仅估计）；`{savedNames}`/chips/差异在跨 provider 重名、3+ 合法 + 无效项时的最终渲染。
- G0-11 的 profile 路径、`curatorProvider/curatorModel` 键路径、fresh 目录可见性与 first-run 门绕过（L8）。

---

## 五、仍成立（本轮认可，不要求推翻）

1. **产品边界与承诺口径**：白名单 = 自动复核 + 通过插件工具（memory/skill_manage）+ curator 模型挑选/改写；文件/shell/run_code/外部同步旁路；feedback/pin/unpin 属写；只读/搜索放行且仍记 usage/read-evidence；merge 命令不拦；手动 review/learn 弱写仍拒；全文只用“尝试通过插件工具改技能或记忆会被拒绝”，未写“模型完全不能改”，关闭时不下拒绝判断。
2. **前台/审计边界**：`foreground = origin!=='subagent' && !isJobChildSession`，side/rewind 视为前台；非前台 completed 静默无诊断、不调 turnEnd；未审计不触发不记诊断；不做“无条件 fail-closed”宣称；review 模块未激活/读 undefined→off；readError 才 fail-closed；`isReviewActive` 惰性存在性判定与源码一致。
3. **只允许 aux 的闭环**：enable 校验 inject 阻断且不自动改写；off 时保存 inject 被阻止并清草稿回显；手工 inject+白名单显示实际值+警告+“改为插件内辅助”；关闭白名单不回滚 reviewMode；面板 dirty 时改运行位置提示；`reviewModeDraft` 同次 view 存储值比较、等值/被拒清草稿、`恢复已保存值`。
4. **模式/坏名单/恢复默认的主闭环**：开关按 `modeOn` 三态；开关写失败两向不乐观、回弹、专用 alert、刷新 snapshot/view；modeOn true 坏名单可直接关；modeOn false 坏名单中性提示 + 开启时 invalid alert+展开；modeOn null 隐藏开关/字段、唯一恢复默认出口、保存后提示仍需恢复；恢复默认确认句/默认焦点取消/Esc；安全顺序 + 部分失败句 + 重试走 unset-only + 每次 mutate 后刷新；空草稿拦截（含 `保留我的选择`）；`恢复默认` dirty 禁用；重置成功关面板/清草稿/`已选 0`。
5. **readError/degraded/局部降级**：readError>degraded；0b 中性且不断言配置读取失败；0/0b 不依赖 enabled；仅 ready 正常路径用 enabled；仅 fresh 成功才走 0/0b；旧缓存标记不参与 ready；固定错误句；面板三种措辞 + 重试旁注 + 重试成功丢弃草稿；`feedbackDegraded` 空数组+局部句+统计 `—`，不隐藏 Section/ReviewPage；`reportDegraded` 仅在有 reportRunId 时；`curator.view` 同 base；`safeReviewView` 包整个 view 含 states/home.read/parseJson；overview degraded→null。
6. **保存/回读/冲突/最新值**：无改动无坏条目保存禁用；`draftRevision` 冲突提示；最新已保存/差异只渲染非空段（两侧/仅新增/仅移除/无差异）；`采用最新值` 三句动作提示；`保留我的选择` 覆盖提示 + modeOn true 空草稿拦截；选择前保存禁用；写调用失败/写成功回读失败/回读一致/不一致/刷新失败五路；`输入法/草稿` 不在目录刷新时被重置；目录整体失败时已保存项仍可取消、可保存、不显示空 groups/“请先配置提供方”。
7. **页面/可访问性**：白名单子节在 8 字段之后、兼容脚注之前；不新增第 8 卡/row/模块；`role=group`/`aria-labelledby`、`aria-expanded`/`aria-controls`、`aria-live=polite`、`aria-busy`、44px、长名断行、390 不溢出、默认焦点取消/继续编辑、Esc 回按钮、无焦点陷阱、折叠与页内导航 dirty/busy 守卫、离页/刷新丢草稿不弹 beforeunload。
8. **诊断/复核页/术语**：诊断 detail 仍 string、截断 80、200 条环形、不持久、`仅本次运行期间保留，重启清空。` 入母稿；`AREA_PLAIN` 加 review/model-whitelist；`plainWhitelistDiagnostic` 坏 JSON 回退 raw；不展示 lastSkip/lastDenied、不承诺工作台展示最近拒绝；复核页不显示当前会话模型；工具错误 durable `info` + `[PROTECTED]`；用户侧不弹窗不注入；`完成时的最少工具调用`、`待处理事项` 采用正确。
9. **发布/未验证**：见 4.1 第 11 项；README/docs/errors/tools/security 更新；Slice 1/2/3 顺序与“UI 同版本不单独发布”；不移动 v0.78.0；G0-5 的 fresh profile remote.models 来源与“失败→加包 G05 或升版”的处置已写入。

---

## 六、未验证（本轮未做）

- 未实现、未跑宿主/浏览器/安装/G0；没有 DOM 或截图证据；所有状态表按 v16 规范 + 源码推导，最终显示以 G0-7/G0-9/G0-12/G0-14 复现为准。
- 未做 8 语母语审校、390/800/暗色/读屏/真实模型/桌面端；未做逐条 key 实数（仅朴素计数 115 条，见 4.1-7）。
- 未复核架构/协议/数据层（另有透镜）；未验证 rc5 上游其它插件的新对照；未验证 `curatorProvider/curatorModel` 在 fresh 目录的可达性（G0-11 硬门仍待跑）。
- L1 的非 all/host 部署行为按 `docs/configuration.md:101` 与 `tool-events.ts:315-335` 源码推导，未在非 sessionScoped 配置下真跑。

---

## 七、必须修清单（进入实现前）

**阻塞（高/中）：无。**

v16 满足“无高/中阻塞”，可按 `pass-with-nits` 进入实现；两位新评审若发现新的高/中另议。以下低项**不阻塞**，建议实现前顺手清（按性价比排序）：

1. **L2**（必清，最低成本）：v16:147 对齐 COPY:50；v16:152/COPY:58 给 modeOn null 空名单仅关模式失败句 `关闭白名单模式失败，请重试。` + G0-7 注入。
2. **L1**：更多说明的“会话审计范围/工具面”改白话并写明仅 `review.sessionScoped=true` 时适用（或删括号）。
3. **L3**：ReviewPage loading 范围分 surface 写死。
4. **L4**：G0-7/G0-9 把 inactive 三对照 + 8 字段可编辑/保存/reset 无假 alert 写成逐条断言。
5. **L5/L6**：`{disallowed}` 统一 `joinList`；重名消歧/冲突计数无效项注记补齐；G0-15 加跨 provider 重名 + 无效项快照。
6. **L7/L8**：readError 可执行下一步 + 工具模板同义指引；G0-11 runbook 写死 profile/键路径/timer 与 `reportRunId:''` 例。
7. **L9/L10/L11/L12/L13**：文案归属二源命名、恢复默认单入口措辞、主路径补 curator 半句、非 completed×非前台顺序与矩阵 disabled、COPY:194 summaryOf 措辞。

**结论：v16 通过（pass-with-nits）；上述低项不构成阻塞，L2/L1/L3/L4 建议同轮清。**
