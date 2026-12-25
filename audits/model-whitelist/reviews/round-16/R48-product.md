# R48 · 产品 / 语义 / 发布 / UX 独立评审（v17 冻结稿）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v17.md`，sha256 `992b20b9ed40ba0fd1da4897beeb9cfc421343e077c5dd09c1fe532161cee69c`；`audits/model-whitelist/COPY-DECK.md`，sha256 `004b2a37ab06819943b134b4e00e67d6439a7dad14527e0280234cd8b08b0494`。本轮开始实算两哈希，与派发值一致；两文件全文读完（259 / 214 行）。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3362`（本轮实算）；rc5 源码未在本轮重算。
- 透镜：产品 / 语义 / 发布 / UX。只读审查，只写本文件；未实现、未跑宿主/浏览器/安装/真实模型；不引用任何未在本轮亲自读过的他人结论。
- 本轮亲自对读的源码：`client/core/query.ts:1-156`、`client/core/queries.ts:29-32`、`client/workbench/hooks.tsx:14-24`、`client/workbench/pages/Review.tsx:1-112`、`client/workbench/settings/SettingsPage.tsx:48-88`、`SettingsCard.tsx:23-70`、`SettingsField.tsx:23-79`、`settings-ops.ts:14-39`、`client/models/params.ts:305-317`、`platform/routes.ts:219-236,336-395`、`platform/op-kit.ts:79-83`、`client/core/transport.ts:115-205`、`rows/runtime.ts:44-152`、`rows/review.ts:68-234`、`platform/tool-events.ts:300-355`、`platform/config-schema.ts:143-167`、`domain/review/service.ts:160-168,224-245,334-415,587-604`、`domain/review/model.ts:89-95`、`domain/review/aux-delivery.ts:14-60`、`domain/skills/skill-write-service.ts:51-65,229-250,308-310`、`domain/memory/*` 与 `rows/memory.ts:25-45`（memory 工具仅写）、`domain/curator/service.ts:160-166,266-278`、`domain/curator/run.ts:238-257`、`client/i18n/param-copy.ts:33-37,86-90`。

- **Verdict：`pass-with-nits`（0 高 / 0 中 / 14 低）**

一句话：v17 对本轮点名的多数主路径问题做了真修复——modeOn null 空名单只关不清、确认与失败句归位；更多说明去掉内部术语且与母稿逐字一致；ReviewPage 首载/刷新/loading 范围分清；G0-7 把 inactive 三对照与“8 字段可编辑、保存/reset 无假 alert”写进清单；`{disallowed}`/`{m}` 统一；摘要/报告降级与 overview 边界保持。未发现新的高/中产品阻塞；剩余 14 项均为低严重度文案、边缘状态表述或验收清单细节，其中 **L1（非 completed × 非前台的三处两说）** 与 **L3（inactive 有缓存时 ReviewPage 的具体呈现）** 建议在实现前顺手写死。

---

## 一、R45 低项与用户点名项的独立核对

> 判定只依据 v17 / COPY 文本与本轮实读源码，不依据 R45 的结论；R45 仅用于定位“上轮提过什么”。

| 上轮项 / 点名项 | v17 + COPY 落点 | 本轮核对 | 状态 |
|---|---|---|---|
| modeOn null + 空名单警告应为“关闭白名单模式”，非清空 | v17:147 = COPY:50：“请恢复默认（关闭白名单模式）后重新配置；也可以先打开选择模型核对名单。” | 两处逐字一致；不再出现“清空” | **已清** |
| modeOn null + 空名单确认句与 `set mode=false` 失败句 | v17:152 = COPY:58、61：`恢复默认（关闭白名单模式）？` → 只写 false、不 unset；失败 `关闭白名单模式失败，请重试。` | 成功句 `已关闭白名单模式。`、失败句、不出现“未清空”三处闭合；G0-7 明列该例 | **已清** |
| 更多说明“此前已经允许自动复核的会话”白话；未审计不触发/不记诊断 | v17:186 = COPY:20（整段 `Contains=True`）；v17:78、80-84、217（矩阵未审计行） | 内部词已消失；“未审计不触发、不记白名单跳过诊断”在正文/矩阵成立。但“此前已经允许自动复核的会话”仍不可自解释、且对非 sessionScoped 部署并非必要条件；见 L2 | **部分（L2）** |
| ReviewPage loading 范围：首载 LoadingBlock；刷新中不整页换白名单加载句；Section 才显示 `正在读取白名单状态…` | v17:74、176；COPY:139 | 两文件分 surface 写死；与 `Review.tsx:28-30`（首载 LoadingBlock）、`query.ts:86`（refresh 保留 data、置 refreshing）相容 | **已清** |
| G0-7/G0-9 inactive 三对照 + 8 字段可编辑/保存 reset 无假 alert | v17:231（G0-7 明列三对照、8 字段可编辑、保存与每字段 reset 无假 alert、active-but-error 固定句、ReviewPage loading）；COPY:137 | G0-7 已写清；G0-9 仍只列 review active 三探针×写门/curator/auto + 旧宿主 view，未同步列 UI 侧（见 L14）；规范本身 v17:74、142-143、163 清楚 | **部分（L14）** |
| `{disallowed}` 分隔符；`{m}` 仅 >0 | v17:131；COPY:162 | 均改为“列表连接符按语言目录”；`{m}=总数−3 仅 m>0 渲染` | **已清** |
| 坏名单面板 `已保存 N 个（含 m 个无效配置）`；冲突计数同步 | COPY:88、92；v17:131、161 | 正常面板/刷新不一致块有“含 m 个无效配置”；**冲突计数行** `已保存 {savedCount} 个 · 已选 {n} 个` 未带括号，仅上方“另有 {invalidCount} 个无效配置”；见 L6 | **部分（L6）** |
| `summaryOf` 不承担 skip | v17:137；COPY:194 | COPY:194 已改为“写入 report 并并入 run().message（不并入 summaryOf；summaryOf 不承担 skip…）”；`run.ts:249-254` 的 `lastSummary=summaryOf(report)` 与之一致 | **已清** |
| 字段级 `恢复默认（恢复已保存值）` 与子节 reset 区分 | COPY:21；v17:148-152、162 | 子节“只保留一个 `恢复默认` + 安全顺序 + 确认”在正文写清；COPY:21 仍写“字段级 `恢复默认`（`恢复已保存值`）沿用现有位置”，同一张卡上还有每字段 reset，仍可能被读成并列重置入口；见 L5 | **部分（L5）** |
| Section/Page 文案归属 | v17:167、223；COPY:122、139 | 正文后半已说“按 surface 取对应页/节文案（并非同一句）”，但开头仍是“唯一 `reviewHeadline`”，COPY 标题仍是“单一 `reviewHeadline`”，文件清单又列 `sectionHeadline`；见 L4 | **未清（L4）** |
| 读屏 / 8 语 / 390 / 暗色 | COPY:74、206-207；v17:234、238-239 | 结构/aria/44px/长名断行/焦点/Esc/`aria-live`/`aria-busy` 已写；8 语母语、390 de/ru、暗色、读屏均列“未验”，未夸称；本轮无界面证据 | **声明成立；未验** |
| G0-11 profile 路径 / 真实 timer / `reportRunId` 三态 | v17:128、231、234；COPY:214 | `reportRunId` 三态（无/空字符串正常；有则 null/损坏/抛错降级）已写且与 `curator/service.ts:268-278`、`run.ts:249-254` 对得上；profile 文件路径、`curatorProvider/curatorModel` 键路径、first-run 门绕过条件、短间隔/可注入时钟方法仍未写死；见 L8 | **部分（L8）** |

> 结论：R45 点名的 13 项里，modeOn null 三件套、loading 范围、`{disallowed}`/`{m}`、summaryOf、正常坏名单计数、G0-7 主体已清；未清或半清的是 L2/L4/L5/L6/L8/L9/L11/L13（对应下面低项）及 G0-11 细节。以上均不构成高/中阻塞。

---

## 二、独立核对：状态机与闭环（按 v17 + 源码应落成的行为）

### 2.1 状态表（Section / 8 字段 / 面板 / ReviewPage）

| 状态 | 判定 | Section（白名单子节） | 既有 8 字段 | 面板（若已打开） | ReviewPage |
|---|---|---|---|---|---|
| **inactive**：review 行缺（`SERVICE_UNAVAILABLE`）或路由未注册/attach-failed（unmounted/notFound）；含缓存旧 payload + refreshFailure | v17:74；`op-kit.ts:79-83`；`transport.ts:137,185-194`；`query.ts:94-107` | 不渲染，无错误句 | **不冻结**；保存/reset 走成功或既有错误，不弹白名单假 alert | 不适用（Section 消失） | 保持既有：无缓存 → 既有 `FailureBlock`；有缓存 → 旧内容 + 既有 `刷新失败，仍显示上次读取的内容。`（`Review.tsx:28-31,47`）。**COPY 未写明有缓存这一支**，见 L3 |
| **active loading**：首载无 payload 且未失败，或 `refreshing===true`（含重试） | v17:74、176；`query.ts:86-87` | `正在读取白名单状态…`；不显示假开关/旧值；禁开关/字段 | 冻结/阻止保存与每字段 reset；不显示停用/空态 | `正在读取白名单状态…`；全控件冻结；保存中 `aria-busy` | 首载 `LoadingBlock`；刷新中不整页换加载句，保留既有内容/既有刷新按钮态（`Review.tsx:28-38`）。旧缓存 readError/degraded 在刷新中如何显示未单独写死（见 L16） |
| **active error**：首载失败或 `refreshFailure` 且非 refreshing；旧缓存 readError/degraded 不参与 | v17:74、176；COPY:139 | 固定 `无法读取复核状态，请重试。`+`重试`；隐藏自身开关/字段 | 冻结；alert `无法读取复核状态，暂时不能修改会话回顾设置。`（运行位置另句） | `无法读取复核状态，不能保存修改；已保存的内容没有被改动。可以重试，或关闭面板（不保存）。`+旁注 `重试会重新读取配置并丢弃未保存的修改。`；只允许关闭/重试 | 短路只显示固定句+`重试`；不把旧缓存当实时，不显示白名单假错/停用/空态 |
| **ready + readError**（degraded 可同真→0 优先） | v17:72、74、167-169；COPY:44、128、176-177 | 0 句+`重试`；隐藏开关/摘要/选择/保存/恢复默认 | 冻结；同上 alert | readError 款冻结句 + 同旁注；重试恢复后关面板/清草稿/`已重新读取配置；未保存的修改已丢弃。` | 短路 0 句+`重试`；不显示统计/反馈/空态/白名单状态 |
| **ready + degraded（非 readError）** | 0b；v17:169；COPY:45、129 | 0b 句+`重试`；隐藏 | 冻结 | `无法读取复核状态，不能保存修改…` 款；同旁注 | 短路 0b 句+`重试`；不断言配置读失败、不合成停用 |
| **ready + on-invalid（非 readError）** | v17:145-147；COPY:48、50、52 | modeOn true：长警告+`打开选择模型`/`恢复默认`，开关显示开可直关；false：中性句，开关关，开→invalid alert+展开；null：异常警告，开关/字段隐藏，保留修复入口与恢复默认（唯一写 false 出口） | 正常可编辑/保存 | 修复态 `dirty=true`；保存规范化有效集；空草稿拦截；modeOn null 保存后提示仍需恢复默认 | 优先级 1（模式 null 也落此句“配置无效”，与 Section“异常”略有两说，见 L13） |
| **ready + on-empty** | v17:171；COPY:51 | `已开启但为空…`+`打开选择模型`；开关开可直关；`恢复默认` 走仅关模式 `关闭白名单模式？` | 正常 | 可选模型；modeOn true 空草稿保存被拦 | 优先级 2 |
| **ready + enabled=false**（state on） | v17:172；COPY:39、132 | `自动复核已停用；白名单模式仍会拒绝…` | 正常 | 正常 | 优先级 3 |
| **ready + on + inject + enabled** | v17:173；COPY:42、133 | inject 长警告+`改为插件内辅助`；开关仍开 | 可编辑；保存 inject 被阻止并清草稿 | 正常；`reviewModeDraft` 阻止开白名单 | 优先级 4 |
| **ready + on 正常（aux、enabled）** | v17:174；COPY:38、134 | `当前效果：仅这 {n} 个模型能自动复核；…` | 正常 | 正常 | `自动复核已开启 · 仅白名单模型（{n} 个）` |
| **ready + off（含坏名单、modeOn false/undefined）** | v17:175；COPY:52 | 开关`已关闭`；坏名单加中性提示；可预配置/清空 | 正常 | 可预配置；modeOn false 可存空；坏名单可规范化 | 现有 `自动复核已开启/已停用`，不显示白名单状态 |
| **旧宿主无 `whitelist`** | v17:163；COPY:114、124 | 不渲染 Section/Note | 不冻结；按现有 | 不适用 | 现有 enabled 文案 |

### 2.2 文字线框（按 v17 应落成；与 v16 差异点已标）

```
会话回顾卡
├─ [8 个既有字段]  运行位置 / 启用自动复核 / 检查间隔…   ← inactive 不冻结；loading/error/readError/degraded 冻结
├─ 只允许指定模型自动复核（白名单模式）  <section role=group aria-labelledby>
│   ├─ 子节说明（aria-describedby）
│   ├─ ▸ 更多说明（v17:186 = COPY:20 逐字；“此前已经允许自动复核的会话”见 L2）
│   ├─ 白名单模式 [已开启/已关闭]  hint；modeOn=null/readError/degraded/loading/error 时隐藏
│   ├─ 白名单模型  摘要（未选择模型 / 已选 N 个 + 前 3 chips / 已选 N 个 · 白名单模式关闭，暂不生效 / 坏名单提示）
│   │               [选择模型] 或 状态警告 + [打开选择模型] / [恢复默认]
│   ├─ 内联状态 / role=alert 错误与阻止 / role=status 成功
│   ├─ 面板（内联，非 modal）：
│   │   已选三组（已保存且目录可见 / 已保存但无法核对或找不到 / 草稿新增但找不到）
│   │   目录状态：loading / 整体失败+重试（已保存组仍可取消、可保存） / 无服务 / provider failures / 空态
│   │   [刷新模型目录] … 已保存 N 个（含 m 个无效配置） · 已选 n 个 … [保存] [取消]
│   │   冲突/回读不一致只读块：最新已保存：{savedNames}；差异（仅非空段）；动作提示；[采用最新值][保留我的选择][取消]
│   └─ 恢复默认（子节只有一个；确认/失败/部分失败/重试见 §3.5）
└─ 兼容旧版脚注
```

> 面板打开后遇 readError/degraded/viewStatus=error：冻结为只读提示+关闭/取消+重试；重试旁注“会丢未保存修改”；重试恢复后关面板、清草稿、提示已丢弃。成功后状态闭环，不写 []/不清空。

### 2.3 逐条核对结论（用户点名的四组）

**A. inactive / readError / degraded / loading / error / ready**

1. **inactive 不假错/不假停用**：v17:74、142-143、163 与 COPY:49、137 一致排除 inactive；`serviceOf` 对缺失/`status:'unavailable'` 抛 `SERVICE_UNAVAILABLE`（`op-kit.ts:79-83`），service 缺失时 `review.view` 的 `feedbackViewOf` 若先抛会被新包装吞掉（v17:73），随后 `serviceOf` 仍抛 `SERVICE_UNAVAILABLE`，不会把 inactive 误判成普通 error。`routes.ts:376` 现状是 `feedbackViewOf(deps)` 先于 `serviceOf`，v17 的 try/catch 包装是必需项，已在文件清单/`view-degrade` 落位。
2. **8 字段与 reset**：现状 `saveFieldAction`/`resetFieldAction`（`settings-ops.ts:14-38`）没有白名单状态判断，`SettingsField` 的 `disabled`（`:34`）也没有；v17:142-143、163 把 `viewStatus` 谓词、`SettingsPage`/`settings-ops`/`model-whitelist-actions` 同步拦截、每字段 reset 与 `inactive` 例外都写进文件清单与 G0-7。落实时需确保谓词只读取**当前/新** viewStatus，不读取缓存旧的 `readError/degraded`，否则 inactive + 旧 readError 缓存会误冻结——v17:74“缓存旧 payload 的 readError/degraded 不参与”已给规则。
3. **active error 固定句与旧缓存**：`query.ts:104-107` 在已有 data 时失败会保留 `data`、置 `refreshFailure`、`refreshing:false`；v17 定义该状态为 `error`（不是 ready），因此 ReviewPage 走固定句+重试，旧缓存 readError/degraded 不参与；Section 隐藏白名单字段；面板冻结。与“不把旧缓存当实时”一致。
4. **readError > degraded**：`readWhitelist` 的 `readError` 与 `safeReviewView` 的 `degraded` 可同真（全键读错），v17:72、167-169、COPY:128-139 写死 0 优先于 0b；`overview` 对 `degraded` 返回 `reviewFindings:null`，与现状 `try/catch`（`routes.ts:231-235`）等价。
5. **0b 中性**：0b 句子不断言“配置读取失败”、不合成 enabled=false/停用；在 `settings` 可读而 `analyze` 等失败时仍按白名单继续拦截——与 v17:72、169 一致。
6. **feedbackDegraded / reportDegraded**：`feedbackViewOf` 失败 → 空数组+`feedbackDegraded:true`，不把整个 view 降级；ReviewPage 反馈统计 `—` + 局部句，不显示“还没有反馈记录”。`curator.view` 用同一次 `base=svc.status()` 的 `reportRunId` 判三态，`report()` 无报告不降级、有报告返回 null/损坏/抛错才 `reportDegraded`；`report()` 自身对坏 JSON 返回 null（`curator/service.ts:268-278`），`run.ts:249-254` 每次 pass 写 `reportRunId`，同 base 规则可实现。
7. **坏 JSON 非降级**：`parseJsonObject` 自捕获返回 null（`review/service.ts:160-167`），v17 明确坏 `review.last` × 不降级、仅 `states/home.read/parseJson` 注入抛错才进 G0-12；边界正确。
8. **是否仍有假停用/假错误/死重试**：inactive 下 Section 完全不渲染，不产生重试按钮；active+readError/degraded 的 `重试` 调 `q.review.refresh`，路由 active 时非死重试；error 下重试同理。未发现新“假停用/假错误/死重试”。唯一边缘是 inactive 有缓存时 ReviewPage 的具体旧内容呈现未写死（L3），以及刷新中旧 readError/degraded 缓存的渲染未写死（L16）；不至于成为高/中。
9. **inactive 三对照与 G0-7**：G0-7 明列“服务不可用 / 路由未注册 / attach-failed”；G0-9 只列 walk 侧，未同步列 UI 侧（L14），但 G0-7 已覆盖验收，不阻塞。

**B. 状态 / 文案 / 恢复默认 / 空草稿 / 冲突**

1. **开关写失败两向**：不乐观；`set mode=true` 失败 → 回弹、`开启白名单模式失败，请重试。`；`set mode=false` 失败 → 回弹、`关闭白名单模式失败，请重试。`；随后刷新 snapshot/view；G0-7 注入两向。方向与文案一一对应（COPY:104）。唯一可挑：若写已提交但响应丢失，刷新可能显示模式已变，警报句与刷新后状态不一致；这是传输层共性，低（L17）。
2. **空草稿**：`modeOn===true` 且规范化 draft 为空（含 invalidCount>0 但合法子集被清空）不调用 mutate、不写 `[]`，alert `至少保留一个模型；或先关闭白名单模式。`；`保留我的选择` 同受校验；`modeOn===false` 可存空；与 `settings-save` 具体写调用及 `draftRevision` 冲突优先的说明不矛盾。完整。
3. **恢复默认**：
   - 空/坏/修复态/改勾选/busy 条件齐全；`invalidCount>0 && draft===savedValid` 允许修复态重置；用户改勾选 `draft!==savedValid` 禁用并提示；busy 禁用 `正在保存，请稍候。`。
   - 空+无草稿+true→仅关（`关闭白名单模式？`）；空+null→`恢复默认（关闭白名单模式）？` 只 false 不 unset；false+空→禁用 `没有可清空的模型。`；非空/invalid>0/null 非空→清空+关模式，true/null 先 set false 后 unset；false 只 unset。
   - 失败词分三路：首步失败 `关闭白名单模式失败，未清空模型白名单。请重试。`（空名单仅关则 `关闭白名单模式失败，请重试。`）；第二步失败 `已关闭白名单模式，但清空模型白名单失败；请重试。`；false unset 失败 `清空模型白名单失败，请重试。`；成功三句。默认焦点取消、Esc 回按钮。
   - 每次 mutate（成功/部分失败）后刷新 config+view 再决定；部分失败后 UI 已 off、名单保留，重试走 modeOn=false 的 unset-only；成功关面板/清草稿/revision 刷新/`已选 0`。**闭环成立**。
   - 残余：modeOn null 且名单非空时，警告允许“先打开选择模型核对名单”，用户若真保存了名单，随后唯一恢复路径“恢复默认”又会清空刚保存的名单；确认句写明清空，不构成无提示丢数据，但流程别扭（L10）。`清空模型白名单？` 在只有坏条目、无合法模型时也用于清空确认（COPY:59 注释已明示），用词略泛。
4. **既有 8 字段保存/reset 拦截**：`viewStatus!=='inactive' && (readError/degraded/viewStatus!=='ready')` 时禁用/阻止保存与每字段 reset；运行位置另句。`inactive` 不弹假 alert。文件清单包含 `SettingsField.tsx`/`settings-ops.ts`，与真实入口一致。
5. **冲突与“最新已保存”**：
   - 无改动无坏条目保存禁用；冲突保存带 `draftRevision`；mutate false→冲突句，reject/传输失败→保存失败句（v17:161 新增，方向正确）。
   - 最新已保存 `{savedNames}` 前 3+`还有 {m} 个`（m>0）；空→`未选择模型`；invalid>0 追加 `另有 {invalidCount} 个无效配置`；差异四态（无差异/仅新增/仅移除/两侧）只渲染非空段；**“五态”**可理解为四种差异 + “最新为空”特殊覆盖提示：COPY:91 的两句 `保存后将用当前选择覆盖最新已保存的 {savedNamesFull}。` / `…名单。` 已覆盖，闭环成立。
   - `采用最新值` 三句动作提示（两侧/仅新增/仅移除）与无差异不弹提示；丢弃新增/恢复移除方向正确；无差异直接重建复检。`保留我的选择` 覆盖提示完整、不截断；modeOn true 且 draft 空按空草稿拦截；选择前保存禁用；`取消`。`{savedNamesFull}` 不截断，长名单会拉长提示，但保证了覆盖对象可见，可接受。
   - 写成功回读失败：`保存结果未确认；请刷新状态核对。`+`刷新状态`；保存禁用、不盲重试；刷新一致→关面板/清草稿/`已保存。`；不一致→`已确认与当前选择不一致，请查看最新值后保存。`+只读块/动作；刷新失败→`刷新失败，请重试。`；generation 防陈旧。**闭环成立**。残余见 L6/L18。
6. **`已保存 N 个（含 m 个无效配置） · 已选 n 个`**：正常面板/刷新不一致块具备；冲突计数行未带括号（L6）。
7. **术语**：`完成时的最少工具调用`、`待处理事项`、`启用自动复核`、`自动复核/自动整理` 区分、`配置` 用法与母稿一致；COP 目前唯一不一致是模式非布尔：Section 用 `配置异常`，ReviewPage 优先级 1 仍用 `配置无效`，COPY:203 又写“统一「配置无效」”（L13，低）。

**C. 工具错误 / 诊断 / curator / 发布边界**

1. **工具 read-error 模板**：COPY:175-177 已把 `configuration service` 改为 `configuration`，无省略号，含 `[PROTECTED]`、双语设置路径、`tool=`、`model=`、`do not retry`、durable info；read-error 不再含“不在白名单/加入白名单”。但 “Open Settings → … → 白名单模式 after checking the configuration; do not retry” 的语序仍生硬，且用户句 `请重试或检查配置。` 未给“仍失败重启/查日志”的下一步（L7，低；R45 L7 只清了一半）。
2. **10 条 op×reason**：v17:119-127 与 COPY:184-193 逐条对读一致；read-error 不含“不在白名单/加入白名单”；route-unreadable 两条均指“配置文件中整理使用的模型设置（不在设置页）”；condense not-allowed/empty/invalid/read-error 均含“技能内容未改动，未写回”；`summaryOf` 不承担 skip。`route-unreadable` 只出现在 `on` 且治理路由读不到；off 走 legacy；全键错误先被 settings 既有失败吞掉；选择性白名单键错仅 ports 注入。语义闭合。
3. **离线/降级不越界**：`attach-failed` 抛错前不提供 `evolution`、不注册路由，诊断本地不可依赖、以 Error/Loader 日志可观察，文案“相关功能未启动”诚实；`reportDegraded` 只在有 `reportRunId` 时；无报告不误报。仍成立。
4. **未审计边界**：v17:78、80-84、217；`createSessionAuditedProbe` 在 `sessionScoped!==true` 时返回 `()=>true`（`tool-events.ts:315-335`），为 all/host 之外部署的真实行为；`audited` 由 rows 在 deliver 调用时求值、顶部早退，保留“不触发/不记诊断/不调 turnEnd”。与 v17 文字一致，边界写清；但 more-info 的白话仍含糊（L2）。
5. **发布硬门**：v17:234、COPY:211-214 明确：同 tag 同时含 host+tools+UI、tag 内容断言、独立发布复核、registry 新装 fresh profile、新版本号且不与 0.78.0 混装、不移动 v0.78.0、三层验收（fake/rc5 真机/至少一次真实提供方）、真实模型证据不发布除非用户明确豁免且记录范围、mock 不替代；G0-5/7/8/11 回写；8 语母语/390/800/暗色/读屏/桌面端列未验；未发现声称桌面已验、真实模型已过或把未验说成已验。G0-11 的 profile/键路径/真实 timer 操作细节仍欠（L8）。**通过。**

---

## 三、低严重度 / 可选清单（不阻塞；按影响排序）

| # | 位置 | 问题（实锤） | 最小修正 |
|---|---|---|---|
| **L1** | v17:26（I2）、v17:81-84（deliver 流程）、v17:205（行为矩阵） | **非 completed × 非前台三处两说。** I2 说“非 completed 轮一律现有 turnEnd”；§3.2 写“顶部 audited 返回 → 非 completed 直接既有 review.turnEnd 返回 → 非 off 才先判前台”，故非前台非 completed 会走 turnEnd；但矩阵第 205 行新产品说“非前台×非 completed：前台判定先于非 completed，非前台静默无 turnEnd”。`turnEnd` 对非 completed 会结算 notice、推进 debt、写状态（`domain/review/service.ts:334-415`），两种实现可观察不同。因非 completed 从不产自动复核 plan，且受影响的是子代理/job child 自身会话，用户主路径无感；R45 也按低处理。 | 定一个顺序并三处统一：若保持 I2，则删矩阵“前台判定先于非 completed”，明确非 completed 任何前台/后台都走既有 turnEnd（不记白名单），G0-14 断言该交集；若真要非前台静默，则改 I2 与 §3.2 流程，把前台判定移到非 completed 分支前，并说明这是白名单 on 下的新行为。 |
| **L2** | v17:186 = COPY:20；v17:80；`platform/tool-events.ts:315-347`；`rows/review.ts:82-92` | **“只在此前已经允许自动复核的会话中触发”仍不可自解释，且把审计范围说成“此前允许”。** 实际是 `review.sessionScoped` 开启时探针看当前会话 preset 是否暴露技能/记忆工具，未开启时所有会话都审计；它不是“用户此前开启过自动复核”，也不是历史状态。`更多说明` 已无内部词、保留“不触发不记诊断”，但 C 端不知道哪些会话属于“已允许”。 | 改成可:self-check 的白话：“自动复核仍沿用现有的会话范围：部分会话（例如当前会话用不到技能或记忆工具时）本来就不会自动复核；不在范围内的会话不会触发，也不会在白名单跳过诊断里记录。” 若保留原句，至少补一个例子，并同步 G0-14。 |
| **L3** | v17:74；COPY:137；`client/workbench/pages/Review.tsx:28-31,47`、`query.ts:94-107` | **inactive 有缓存时 ReviewPage 的具体呈现未写死。** v17 只说“保持既有不可用态（不是 error）”；现状有缓存 + `refreshFailure` 时并不是 `FailureBlock`，而是旧内容 + `刷新失败，仍显示上次读取的内容。`（`Review.tsx:47`）。R45 的“有缓存时既有行为”括号在 v17 被删；若实现者把“既有不可用态”理解成清空并显示 `FailureBlock`，会丢掉本可保留的旧内容。 | 在 v17:74 与 COPY:137 补一句：inactive 时 ReviewPage 无缓存 → 既有 `FailureBlock`；有缓存 → 保留旧内容与既有 `刷新失败，仍显示上次读取的内容。`，不显示白名单 0/0b/固定 error 句，不清空。G0-7 加有/无缓存两断言。 |
| **L4** | v17:167、223；COPY:122、139；COPY:11、204 | **“唯一/单一 `reviewHeadline`”与两个 surface 两套成品句并存。** 第 167 行先写“唯一 `reviewHeadline({enabled?, whitelist})`”，同段后半又说“按 surface 取 COPY 对应页/节文案（并非同一句）”；文件清单同时有 `reviewHeadline`/`sectionHeadline`。优先级 1–5 中 Section/Page 句子确实不同（如 `自动复核已停用；…` vs `自动复核已停用 · …`，`当前效果：…` vs `自动复核已开启 · 仅白名单模型…`），一个函数不接收 surface 无法同时产出。 | 删“唯一/单一”，明确为“`reviewHeadline`（ReviewPage 短句）与 `sectionHeadline`（Section 长句）两个纯函数，共用同一优先级表”；G0-15 分别逐状态快照，保证每个句都有 surface。 |
| **L5** | COPY:21；v17:148-152、162；`SettingsField.tsx:54,64,71` | **“字段级 `恢复默认`（`恢复已保存值`）”仍与子节级重置同名歧义。** 子节有唯一一个“恢复默认”，行为是清空名单+关模式+确认；既有 `SettingsField` 每字段还有 `恢复默认`（unset field）。COPY:21 仍写“字段级 `恢复默认`（`恢复已保存值`）沿用现有位置”，容易被读成白名单两个配置字段各有一个独立 reset（可能单独 unset mode 或 list）。 | 改 COPY:21 为“白名单子节只保留一个 `恢复默认`（行为见 §3.5）；按钮位置沿用现有字段级恢复位置；不按两个配置字段各设独立 reset。`恢复已保存值` 是运行位置草稿的丢弃动作，不是子节 reset。”G0-7 断言无第三个可单独 unset 的入口。 |
| **L6** | v17:131、161；COPY:35、88、91-92、162 | **重名消歧仍只在 `{savedNamesFull}`；冲突计数行未带无效注记。** `{savedNames}`、chips、`{draftOnly}`/`{savedOnly}` 仅写“显示名/ids”，跨 provider 同名模型在“最新已保存”/差异/摘要里仍可能混；正常面板 `已保存 N 个（含 m 个无效配置）` 在 COPY:88，但冲突/回读不一致计数 COPY:91-92 只写 `已保存 {savedCount} 个 · 已选 {n} 个`，仅上方“另有 m 个无效配置”（`{savedNames}` 块）提示。 | 把“重名时以 `provider/model` 显示”提升为 savedNames/chips/差异/提示共用规则；抽 `savedCountText`，冲突/回读不一致计数在 invalidCount>0 时同样追加 `（含 {invalidCount} 个无效配置）`；G0-15 加“3+ 合法 + 2 无效 + 跨 provider 重名”。 |
| **L7** | v17:168-169；COPY:44、128、175-177 | **readError 仍是“检查配置”式兜底，工具英文语序生硬。** `请重试或检查配置。` 对 C 端没告诉去哪检查；工具模板 “Open Settings → … → 白名单模式 after checking the configuration; do not retry.” 中 `after checking…` 像修饰 Open；`configuration` 词已改对，但“仍失败怎么办”没有。 | 用户句补“请重试；仍失败请重启 DSH，或查看诊断页/启动日志。”；工具模板改“Check the configuration, then retry once. If it still fails, restart DSH and check the startup log; do not keep retrying.” 或错误文档映射；8 语同步。非阻塞。 |
| **L8** | v17:231、234；COPY:214；`domain/curator/run.ts`、`rows/curator.ts:66-71` | **G0-11 的 profile 文件路径/键路径/真实 timer 仍不具体。** 仍只写“改 profile 配置”“启用 llmReview、绕过 first-run 门”“真实 timer”；没有 profile 文件绝对路径/键名（`curatorProvider/curatorModel` 已给）、first-run 门的具体绕过条件、短间隔/可注入时钟双跑方法。`reportRunId:'empty'` 三态已写清（已清）。 | 实现前 runbook 写死：profile 文件名与路径、两键路径、默认 `deepseek-official/deepseek-v4-pro` 的 fresh 目录可见性准备、first-run 门绕过条件、真实 timer 设置（短间隔 + 可注入时钟）与可判定断言（report/llm.message/diagnostics/无落盘）。G0-11 必须实际回写。 |
| **L9** | COPY:18、38、41；v17:38；COPY:20（更多说明） | **主路径未提 curator 模型步骤也受限。** 子节说明与 `当前效果` 只说自动复核+插件写入；自动整理/压缩里的模型步骤被白名单门控只在折叠“更多说明”和事后 skip 消息里。用户开启白名单后，自动整理可能突然跳过模型挑选，感觉是另一件事。 | 在子节说明或 `当前效果` 末尾补半句：`自动整理和手动压缩里用模型挑选或改写的步骤，也只使用名单内的模型。`（8 语同步）；跳过句仍 10 条。 |
| **L10** | v17:147、152；COPY:50、58 | **modeOn null 修复态允许“先核对/保存名单”，但唯一恢复路径又清空名单。** 用户看到异常警告后打开选择模型并保存了合法名单，提示“仍异常，请使用恢复默认”；点恢复默认确认 `关闭白名单模式并清空模型白名单？`，刚保存的名单被清。确认句已明示清空，不构成无提示丢失，但“核对名单→保存→再清空”是无效劳动。 | 二选一：① 文案直接说“恢复默认会关闭模式并清空名单，请先恢复默认再重新选择”，弱化“先核对”；② 若名单合法，允许“仅关闭模式、保留名单”（`set mode=false`，不 unset），只有名单坏/空才 unset；至少把“先打开选择模型核对名单”改为“先查看当前名单（恢复默认会清空）”。非阻塞，建议顺手改善。 |
| **L11** | COPY:33；`platform/config-schema.ts:158-161`；`domain/review/model.ts:89-95`；`domain/review/aux-delivery.ts:50-60`；`rows/review.ts:156-165` | **`reviewMode` 新 hint “后台完成，不写进当前对话”略过绝对。** aux 模式下 `deliverAuxReview` 在 `reviewNoticeAllowed(settings.reviewNotice, status)` 时仍会 `inject/followup` 结果通知；默认 `reviewNotice='errors'`（非 completed 才发），选“全注入”则成功也会发，`reviewWakeInject` 默认 true。复核正文不进当前对话，但“结果通知”会。 | 改为“默认在插件内辅助运行（复核过程不写进当前对话；结果是否作为通知发到对话由「结果通知」控制）”或至少去掉括注绝对句。8 语同步。 |
| **L12** | COPY:162、169-171；v17:101 | **empty-list 工具模板的未知模型占位不一致。** 说明写“empty-list（model 可填实际或 unknown）”，但 memory/skill_manage 模板仍是 `model=<provider>/<model>`；config-invalid/read-error 用 `model=<provider>/<model or unknown>`，model-unknown 用 `model=unknown`。模型未知且名单空时，逐字输出到底是 `model=unknown` 还是 `model=unknown/unknown` 未定，快照测试会各写各的。 | 所有可未知的模板统一写 `model=<provider>/<model or unknown>`，并注明未知时渲染 `model=unknown`；G0-15/工具模板快照补 empty-list × unknown route 两例。 |
| **L13** | v17:170 vs v17:147；COPY:50 vs COPY:130、203 | **模式非布尔：Section `配置异常`，ReviewPage 优先级 1 `配置无效`，COPY:203 又说“统一「配置无效」”。** 同一故障在设置页与复核页术语不同；虽都表达配置有问题，但“统一配置无效”的规则自相矛盾。 | 要么统一为“模型白名单配置无效”（Section 括号注“模式值格式异常”），要么 COPY:203 改成“名单坏统一「配置无效」；模式值非布尔用「模式配置异常」专用前缀，ReviewPage 仍按无效汇总”。G0-15 快照两者。 |
| **L14** | v17:231（G0-7）vs v17:231（G0-9） | **G0-9 未同步 inactive 的 UI 断言。** G0-7 已明列 inactive 三对照与 8 字段可编辑/保存/reset 无假 alert；G0-9 仍只写 review active 三探针×写门/curator/auto + 写门挂载 + 旧宿主 view，未提 UI 侧；仅 COPY:137 说 G0-7/G0-9 对照。 | 把 G0-7 的 inactive 三对照 + 8 字段可编辑/保存/reset 无假 alert + ReviewPage 既有不可用态 + active-but-error 对照复制进 G0-9（或注明“UI 侧同 G0-7”），避免写门/auto 测了、UI 漏测。 |

> 另有两项纯编辑：v17:131 与 COPY:162 的“列表列表连接符”重复字；`plainReason not-allowed` 末尾自带句号，外层再拼 `（本轮模型：…）` 会出现 `。 （`，其他 reason 无句号——诊断页文案可顺手统一（并入 L6/L12 即可）。

---

## 四、实锤 / 需验证

### 4.1 本轮实锤（规范对规范、规范对源码）

1. **哈希**：两文件哈希与派发值一致；仓库 HEAD `7befffaa3362`。
2. **更多说明逐字**：整段（含“此前已经允许自动复核的会话”“不会记白名单跳过诊断”“反馈、置顶/取消置顶属于写操作”“run_code 或文件工具”）在 v17:186 与 COPY:20 完整存在，两文件整段相等（`Contains=True`）。
3. **关键句两文件一致**：`无法读取复核状态，请重试。`、`无法读取复核状态，暂时不能修改会话回顾设置。`、`无法读取复核状态，暂时不能修改运行位置。`、`关闭白名单模式失败，请重试。`、`关闭白名单模式失败，未清空模型白名单。请重试。`、`已关闭白名单模式，但清空模型白名单失败；请重试。`、`已重新读取配置；未保存的修改已丢弃。`、`复核视图暂不可用：…`、`反馈数据读取失败，暂时无法显示反馈信息。`、`上次整理结果读取失败，暂时无法显示。` 均两文件 `True`。
4. **modeOn null 三件套已清**：v17:147/152 与 COPY:50/58/61 对齐；`恢复默认（关闭白名单模式）？` 只 false、不 unset；失败 `关闭白名单模式失败，请重试。` 无“未清空”。
5. **ReviewPage loading 范围**：COPY:139 明确“Section 的 loading 才显示…；ReviewPage 首载沿用既有 LoadingBlock、刷新中不整页换成白名单加载句”；`Review.tsx:28-30` 首载/无数据 `LoadingBlock`；`query.ts:86-87` refresh 保留 data、置 refreshing；两者相容。
6. **inactive 机制**：`op-kit.ts:79-83` 缺服务/`status:'unavailable'` → `SERVICE_UNAVAILABLE`；`transport.ts:137` unmounted→notFound、`:185-194` envelope→refused code；`query.ts:104-107` 有缓存失败→status ready+refreshFailure（非 refreshing）；v17:74 以 `q.review` 失败且 code/kind 分类 inactive，且缓存旧 payload+refreshFailure 路由 unmounted 同样 inactive，与源码一致。`Review.tsx:47` 有缓存时显示旧内容+刷新失败 banner，是 L3 的实锤。
7. **`routes.ts:376` 现顺序**：`feedbackViewOf(deps)` 先、`serviceOf('evolutionReview')` 后；v17:73 把 `feedbackViewOf` 包成失败→空数组+`feedbackDegraded`，保证后续 `serviceOf` 仍抛 `SERVICE_UNAVAILABLE`，inactive 不被普通 error 抢走。此依赖成立，但实现时不可让 feedback 包装外再抛。
8. **8 字段 reset 入口**：`settings-ops.ts:27-38` 的 `resetFieldAction` 直接 `form.mutate([unsetOp(field)])`；`SettingsField.tsx:54,64,71` 每字段 reset 按钮；设计需同时拦 `saveFieldAction` 与 `resetFieldAction` 且读取最新 viewStatus，v17:142-143、163 已列文件与谓词，G0-7 明列每字段 reset。
9. **`reportRunId` 三态**：`curator/service.ts:161-165` 的 `status()` 返回 `{...state, runs}`；`:268-278` 的 `report()` 对空/无/坏 JSON 返回 null；`run.ts:249-254` 写 `reportRunId`。v17:128 的“同一 base.reportRunId；空/undefined 正常空态；非空且 null/损坏/抛错才降级”可实现，与源码一致。
10. **`summaryOf` 不承担 skip**：`run.ts:249-254` 写 `lastSummary: summaryOf(report)`；COPY:194 与 v17:137 都改为 `llm.message` 为唯一跳过载体、不并入 `summaryOf`；源码不冲突。
11. **readError 工具模板 `configuration`**：COPY:175-177 两模板均写 `configuration`，不再写 `configuration service`；含 `[PROTECTED]`、双语设置路径、`tool=`/`model=`/`do not retry`；但语序/下一步见 L7。
12. **发布硬门**：v17:234 + COPY:211-214 逐项与用户要求一致：同 tag 同时含 host+tools+UI、tag 内容断言、registry fresh 新版本、不混 0.78.0、不移动 v0.78.0、三层验收、真实提供方硬门（豁免须用户明确并记录、mock 不替代）、G0-5/7/8/11 回写、未验项列表含桌面端；未发现过度承诺。
13. **非 completed 的 turnEnd 实际效果**：`service.ts:334-415` 对非 completed 会结算 notice、推进 debt、持久化 state，但不产自动复核 plan；这是 L1 影响范围小的依据，也是必须统一顺序的依据。
14. **`reviewMode` hint 的“不写进当前对话”**：`config-schema.ts:158-161` 默认 `reviewNotice='errors'`、`reviewWakeInject=true`；`model.ts:92-95` `errors` 下非 completed 即发；`aux-delivery.ts:50-60` 会 inject/followup。L11 实锤。

### 4.2 需验证（实现后 / G0）

- 全部 G0-1..15 未跑；尤其 G0-7 inactive 三对照 × 有/无缓存 × 有/无 refreshFailure、active-but-error、refreshing、readError+degraded 同真；G0-9 三探针 × 写门/curator/auto；G0-11 真实 timer/condense 真机/reportRunId 三态/route 可见性；G0-12 局部降级；G0-14 前台/子代理/job child × disabled/non-completed 交集。
- 8 语母语审校、390 de/ru、暗色、读屏、800、桌面端、至少一次真实提供方；本轮未做界面/宿主验证。
- 逐条 i18n key 清单与 8 语实数（“约 110–140”仅估计）；`{savedNames}`/chips/差异在跨 provider 重名、3+ 合法 + 无效项时的实际渲染。
- G0-11 profile 路径/键路径/fresh 目录可见性/真实 timer 绕过方法（L8）。
- 有/无缓存 inactive 的 ReviewPage 实际显示（L3）；刷新中旧 readError/degraded 缓存显示（L16）。

---

## 五、仍成立（本轮认可，不要求推翻）

1. **产品边界与承诺口径**：白名单 = 自动复核 + 通过插件工具（memory/skill_manage）写技能/记忆 + curator 模型挑选/改写；文件/shell/run_code/外部同步旁路；“合并命令、其他不经模型的用户操作、等待你确认的待处理事项不受影响”；feedback/pin/unpin 属写；只读/搜索放行且仍记 usage/read-evidence；手动 review 弱写仍拒；全文未写“模型完全不能改”，关闭时不下拒绝判断。
2. **前台/审计/未审计**：`foreground = origin!=='subagent' && !isJobChildSession`；非前台 on 时静默无诊断；未审计不触发不记诊断；off 保留旧行为；非 completed 不记白名单（顺序见 L1）。`createSessionAuditedProbe` 的实际行为与“不触发不记诊断”相符；review 模块未激活→off 的边界明确且不冒充无条件 fail-closed。
3. **只允许 aux**：enable 阻断 inject 且不自动改；off 时保存 inject 被阻止并清草稿回显；手工 inject+白名单如实显示+警告+`改为插件内辅助`；关闭白名单不回滚 reviewMode；`reviewModeDraft` 按同一 view 存储值比较、等值/被拒清草稿、`恢复已保存值`；`当前效果`/警告/复核页优先级一致（enabled=false 优先于 inject）。
4. **模式/坏名单/恢复默认主闭环**：modeOn 三态分流；开关写失败两向不乐观+专用 alert+刷新；modeOn true 坏名单可直接关；modeOn false 坏名单中性提示+开→invalid alert+展开；modeOn null 隐藏开关/字段、唯一恢复默认写 false、空名单只 false 不 unset、非空/坏名单先 false 后 unset；成功/首步失败/第二步失败/仅关失败四类句闭合；空草稿拦截含 `保留我的选择`；修复态允许 reset、用户改勾选禁用 reset；每次 mutate 后刷新；部分失败→UI 已 off+unset-only 重试。
5. **readError/degraded/局部降级**：readError>degraded；0b 中性、不合成停用/配置读失败；0/0b 不依赖 enabled；仅 ready 正常路径用 enabled；仅 fresh 成功载荷走 0/0b，旧缓存标记不参与 ready；固定查询错误句；面板三款冻结句+重试旁注+重试恢复关面板清草稿；`feedbackDegraded` 空数组+局部句+统计 `—`；`reportDegraded` 仅当有 `reportRunId`；`safeReviewView` 包整个 view；overview degraded→null；坏 JSON 非降级。
6. **保存/回读/冲突/最新值**：无改动无坏条目保存禁用；mutate false→冲突句、reject/传输→保存失败句；`最新已保存` 有名称+差异只渲染非空段（四态）+动作三句+最新为空特殊句；`采用最新值` 方向正确；`保留我的选择` 不截断覆盖提示+选择前保存禁用+空草稿拦截；写成功回读失败五路；`刷新状态` 一致/不一致/失败；目录刷新/失败不改草稿；目录整体失败仍可取消已保存/不显示空 groups；`已保存 N 个（含 m 个无效配置）` 正常面板已具备（冲突计数见 L6）。
7. **页面/可访问性**：白名单子节在 8 字段后、兼容脚注前；不新增第 8 卡/row；`role=group`/`aria-labelledby`/`aria-describedby`、`aria-expanded`/`aria-controls`、`aria-live=polite`、`aria-busy`、44px、长名断行、390 不溢出、默认焦点取消/继续编辑、Esc 回按钮、无焦点陷阱、折叠/页内导航 dirty/busy 守卫、离页/刷新丢草稿不弹 beforeunload，均已写。
8. **诊断/复核页/术语**：detail 仍 string、`JSON.stringify`、80 截断、200 条环形不持久、`仅本次运行期间保留，重启清空。`；`AREA_PLAIN` + review/model-whitelist；`plainWhitelistDiagnostic` 坏 JSON 回退 raw；不展示 lastSkip/lastDenied、不承诺工作台展示最近拒绝；复核页不显示当前会话模型；工具错误 durable info；用户侧不弹窗不注入、不保证模型转述；`完成时的最少工具调用`、`待处理事项`、`启用自动复核` 采用正确。
9. **10 条 op×reason + curator 显示载体 + off/legacy**：已逐条一致；read-error 不含加入白名单；route-unreadable 指治理路由；condense deny 不调/不再读/不写；off 不解析 route；全键错误沿用既有失败；`status()` 每次可用性探测；auto tick 把 settings+run 包 try/catch；`llm.message` 唯一载体、`summaryOf` 不承担；无报告正常、有报告坏才降级；`reportRunId===''` 正常空态。
10. **发布/未验证**：见 4.1-12；README/docs/errors/tools/security 更新；Slice 1/2/3 顺序与 UI 同版本不单独发布；不移动 v0.78.0；未验项明确；不声称桌面/真实模型/8 语已验。

---

## 六、未验证（本轮未做）

- 未实现、未跑宿主/浏览器/安装/G0；没有 DOM、截图或真实配置表单证据；状态表按 v17 规范 + 本轮源码推导，最终以 G0-7/G0-9/G0-11/G0-12/G0-14 复现为准。
- 未复核架构/协议/数据层、rc5 上游源码、性能/预算 AST、事务/并发；未验证 `z.any()` 在 schemastery/config-forms 的实际行为（`node_modules/@deepseek-ai/schemastery` 本地不可读，未实证；G0-6 必测）。此项属架构/协议透镜，不改变本产品裁决。
- 未验证 i18n 逐 key 实数、8 语母语、390/800/暗色/读屏、真实提供方、桌面端。
- 未验证 G0-11 `curatorProvider/curatorModel` 在 fresh profile 的实际可见性与真实 timer；未验证 `q.review` 在空缓存/inactive 各路径的实际渲染（仅按源码推导）。
- L1 的 turnEnd 行为按 `service.ts:334-415` 推导，未真跑；L2 的 `sessionScoped=false` 行为按 `tool-events.ts:315-335` 推导，未真跑非 all/host 部署。

---

## 七、必须修清单（进入实现前）

**阻塞（高/中）：无。** v17 满足“无高/中阻塞”，可按 `pass-with-nits` 进入实现。

**建议实现前顺手清（不阻塞；按性价比）：**

1. **L1（先定顺序）**：I2 / §3.2 deliver / 矩阵行 205 三选一统一；建议保留“非 completed 一律既有 turnEnd”，删矩阵“非前台×非 completed 静默”，G0-14 加该交集。
2. **L3**：COPY:137 / v17:74 写清 inactive 有缓存时 ReviewPage 保留旧内容 + 既有刷新提示，无缓存才是既有 FailureBlock；G0-7 两断言。
3. **L4/L5**：两个纯函数 `reviewHeadline`/`sectionHeadline` 取代“唯一”；COPY:21 改“白名单子节只保留一个恢复默认；字段级 reset 仅指既有字段”。
4. **L2**：更多说明给一个 C 端能自查的例子，避免“此前已经允许自动复核”被读成“以前开过开关/以前加过白名单”。
5. **L6/L12**：重名消歧/冲突无效注记统一；empty-list 未知模型占位统一；G0-15 补对应快照。
6. **L7/L11**：readError 用户/工具给可执行下一步；`reviewMode` hint 去掉“不写进当前对话”的绝对承诺（结果通知另述）。
7. **L8/L9/L10/L13/L14**：G0-11 runbook 写死；主路径补 curator 半句；modeOn null 修复文案/路径理顺；模式异常/无效统一规则；G0-9 同步 UI inactive 断言。

**结论：v17 通过（`pass-with-nits`，0 高 / 0 中 / 14 低）。** 上述低项不构成阻塞；L1 与 L3 属“两说/未写死”的规范一致性，建议本实现轮一并闭合。两位新评审若另发现高/中，按规则另议。
