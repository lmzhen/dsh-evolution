# R39 · 产品/语义/发布/UX 独立评审（v14 冻结稿）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v14.md`，sha256 `d92c415b77fa89674a1a4031f9888934f8547e884a5e1976411d3f030c065b94`；`audits/model-whitelist/COPY-DECK.md`，sha256 `db0bd496ddd4599b42a06897d0eb3d3c44856e0099079baae85aa7469f6f9a5d`。两项在评审开始与落盘前分别重算一致；两文件均按全文读完（255 / 212 行）。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa33622451ac9edf0f679c93e106d8638a`；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f1263a2e7bd2e07617d27f498dcbb77a261`。
- 透镜：产品 / 语义 / 发布 / UX。只读审查：两文件全文，并独立对读 `platform/routes.ts`、`platform/op-kit.ts`、`rows/review.ts`、`rows/runtime.ts`、`rows/row-kit.ts`、`client/workbench/settings/SettingsPage.tsx`、`client/models/params.ts`、`client/core/query.ts`、`domain/curator/service.ts`、`domain/curator/run.ts`、`rows/memory.ts`、`domain/skills/skill-write-service.ts`、`client/i18n/param-copy.ts`。未改其它文件、未实现、未跑宿主/浏览器/安装；不引用未在本轮亲自核过的他人结论。
- **Verdict：changes-required（0 高 / 1 中 / 低若干）**

一句话：v14 对第十二轮三项中阻塞（readError>degraded、report 三态、冲突/覆盖提示）的修订是实的，我逐条核过；但“review 行未激活 → 功能随模块关闭”只在服务端成立，**UI 拿不到 off 状态，反而会落进 viewStatus=error，显示可重试但重试不会成功的假错误，并按字面条件冻结会话回顾既有 8 字段**（v14:16/29/40/74/143/176/216）。这是用户已确认的硬约束边界，不是纯审美。

---

## 一、中阻塞（必须修）

### M1 `review` 行未激活时，设置页/复核页会显示假错误并锁住既有 8 字段；与“功能/UI 随模块关闭”冲突

- **位置**：v14:16（用户确认：review 行缺失时功能随模块关闭）、v14:29（I5 ⑤：UI/自动复核/写门/curator 门全随模块关闭）、v14:40（review 模块未激活→off）、v14:74（viewStatus：无 fresh 成功 = error；error 固定 `无法读取复核状态，请重试。`）、v14:143（`readError || degraded || viewStatus!=='ready'` 时 review 卡既有 8 字段全部禁用/阻止保存与 reset）、v14:176（error 不走 0/0b）、v14:216（矩阵：review 模块未激活→off/随模块关闭）、v14:223（Section 数据源只有 q.review）、COPY:44-49、COPY:137。
- **实锤（设计 + 源码对读）**：
  1. 客户端/设置页的 review 卡是**静态**渲染，不按行是否激活过滤：`client/models/params.ts:62,118` 的 `PARAM_CARDS` 固定含 `row:'review'`；`client/workbench/settings/SettingsPage.tsx:63-85` 直接遍历 `groupCards()`，没有任何 `isActive`/行可用性判断。
  2. `review.view` 路由只在 runtime 行注册，但取服务时要求 `evolutionReview` 已提供：`platform/routes.ts:376` 调 `serviceOf<...>(deps,'evolutionReview')`；`platform/op-kit.ts:79-82` 在服务为 `undefined`/`unavailable` 时抛 `SERVICE_UNAVAILABLE`。`evolutionReview` 只在 `rows/review.ts:116` 的 `apply` 中 `ctx.provide`，行未激活即没有该服务。
  3. 客户端 `q.review` 对该失败会得到 failed/refreshFailure（`client/core/query.ts:86-107`）；按设计 v14:74，Section 的 `viewStatus` = `error`，显示 `无法读取复核状态，请重试。` + `重试`；且 v14:143 的字段冻结条件 `viewStatus!=='ready'` 成立。
  4. 设计全文没有给“review 行未激活”单独定义 UI 分支；`readWhitelist` 的 `isReviewActive` 只在服务端 snapshot/gate 生效，Section 的 controller 只消费 `q.review`。旧宿主无 `whitelist` 字段的分支（v14:163）不覆盖当前版本的行未激活。
- **用户看到什么**：

| 场景 | 服务端/查询 | 按 v14 的 UI | 应有 |
|---|---|---|---|
| review 行激活、配置可读 | 200 + whitelist（off/on/...） | ready，正常 | 正常 |
| review 行激活、白名单键读错 | 200 + readError（可能同时 degraded） | 0，只重试/关闭 | 正确 |
| review 行激活、view 抛错 | safeReviewView → degraded | 0b，只重试 | 正确 |
| review 行激活、查询本身失败 | q.review error | `无法读取复核状态，请重试。`+重试，8 字段禁用 | 正确 |
| **review 行未激活（配置保留）** | `serviceOf('evolutionReview')` 抛 SERVICE_UNAVAILABLE，q.review 失败 | **error 固定句 + 重试；重试永远失败；8 字段按 v14:143 被禁用/阻止保存** | **off、无 Section/Note、不锁 8 字段；复核页维持既有“复核不可用”** |
| 旧宿主无 whitelist 字段 | 开关字段缺省 | 不渲染 Section/Note | 正确 |

- **影响**：用户/运维在插件管理器里关闭 review 行，或 review 行 apply 失败时，设置页的“会话回顾”卡会出现一个无法消除的 `无法读取复核状态，请重试。`，并且按字面规则连既有 8 字段的保存与每字段“恢复默认”都被挡住；复核页也把“模块被关闭”说成白名单状态读取失败。这直接违背 I5 的“UI … 全随模块关闭”和用户确认的“review 行缺失时功能随模块关闭”，属于“假错误 + 永久死路”，不只是文案。
- **说明**：这条是按文本 + 源码调用关系推导的静态实锤，运行时表现待 G0 复现；但设计层面没有 inactive 分支，已足以构成缺口。
- **最小修正（写死一种，推荐 A）**：
  - **A（推荐，改 UI 判定）**：客户端 controller 不要只把 `q.review` 失败一律映射为 error。由 runtime 的 `review.view`（或一个轻量 `review.active` 探针）在 `evolutionReview` 未提供/不可用时返回可区分的 `active:false`（不带 whitelist，不让 Section 进入 error）；Section/ReviewPage 见 `active:false` 时按旧宿主语义处理：**不渲染白名单 Section/Note、不执行 0/0b/error 白名单文案、不因白名单条件冻结 8 字段**；复核页保留现有 review 不可用提示。若服务存在但 `view()` 抛错，才走 degraded；查询层失败才走 error。
  - 或 **B（最小服务端改动）**：controller 识别 `review.view` 的 `SERVICE_UNAVAILABLE(service:'evolutionReview')` 为“模块未激活/服务未就绪”（不是 whitelist 读取失败），按 A 的 UI 行为处理；但需保证真实服务崩溃时也不误报白名单错误（两者都按“模块不可用”处理即可，因为此时本来也没有可用的白名单 UI）。`readWhitelist` 的 `isReviewActive` 服务端探针保留，用于自动复核/写门/curator 门。
  - **G0-7/G0-9 增探针**：entries 保留 review 配置但 row inactive（以及 review 行 apply 失败）→ 设置页 review 卡 **无** Section/Note、**不出现** `无法读取复核状态，请重试。`、既有 8 字段可编辑/保存；ReviewPage 不显示白名单 0/0b/error 短句；自动复核/写门/curator 门仍 off。再与“review 行激活但 view 抛错/查询失败”对照，确认后两者仍分别走 0b/error。

---

## 二、低严重度 / 可选（不单独阻塞，建议同轮清）

| # | 位置 | 问题 | 建议 |
|---|---|---|---|
| L1 | v14:134 vs v14:80/93/178/202、COPY:149-152 | **`config-invalid 在 auto/aux 不可达` 与正文互相矛盾**：v14:80 的 `evaluateDelivery` 在 on-invalid 时明确产出 `config-invalid`；v14:93 的 aux 同样；v14:178 把 `config-invalid` 列入 auto skip 的 reason；v14:202 矩阵、COPY:149-152 也都有。v14:134 本意应只是“`whitelistFailureReason` 的回退分支在 auto/aux 的 settings 抛错路径不可达”（因为传 `settingsError=true`）。 | 改为“auto/aux 的 settings 抛错固定走 `review-settings-error`；helper 的 `config-invalid` 回退分支只服务 tool/evaluate；auto/aux 仍可从 `evaluateDelivery`/aux 判定得到 `config-invalid`”，并在 G0-12 断言 auto/aux 的 on-invalid 诊断确实是 `config-invalid`。 |
| L2 | v14:143 vs COPY:46-47 | **`重试会重新读取配置并丢弃未保存的修改。` 在 readError 面板行缺失**：设计 v14:143 的句子对 `readError/degraded/查询失败` 三种冻结态都要求“重试按钮旁提示”；COPY:47 只在 degraded/error 行写；COPY:46 的 readError 行只说“重试成功即关面板并丢弃草稿”，没有点击前告知。若实现以 COPY 为唯一母稿，readError 面板点重试会无预告丢草稿（第十二轮 L5 只修了一半）。 | COPY:46 的 readError 行补同一句旁注（或设计明确只对 degraded/error 显示，readError 改为点击前确认）；G0-7 断言三种冻结态在点击前都能看到该提示。 |
| L3 | v14:159 vs v14:132、COPY:141 | **“卸载 dirty/busy 阻止”仍在设计正文**：v14:159 写“折叠/卸载 dirty/busy 阻止”，v14:132 与 COPY:141 明确“离开设置页/刷新/关闭标签会丢失草稿（不弹 beforeunload）”。COPY:141 用括号把“卸载阻止”解释为页内操作，但设计正文没有这层限定，容易被实现成 unmount 守卫/离页拦截（平台无此契约）。 | 把 v14:159 的“卸载”改为“页内导航/切换”；与 v14:132 对齐，并写入 G0-7：dirty 时离开设置页/刷新不弹 beforeunload、草稿丢失；页内折叠/切换才阻止。 |
| L4 | v14:151-152、COPY:58、61 | **`modeOn===null` + 空名单 + 仅关模式路径的失败句没有归属**：v14:151 只给“空+mode on 仅关路径失败→`关闭白名单模式失败，请重试。`”；v14:152 给 null+空名单“只 set mode=false，不 unset，确认 `恢复默认（关闭白名单模式）？`，成功 `已关闭白名单模式。`”，但该路径写入失败的提示未写。若按 v14:151 前半（modeOn true/null）通用句，会显示 `关闭白名单模式失败，未清空模型白名单。请重试。`——对一个只有“关闭”确认、名单本来就是空的场景，是假描述（并未打算清空）。 | 明确 null+空名单的失败句也是 `关闭白名单模式失败，请重试。`（无“未清空”）；G0-7 注入该路径写失败，断言确认文案、失败文案、无 unset 调用三者一致。 |
| L5 | COPY:32；对照 `param-copy.ts:32-33,84` | **`完成标准` 是新造且未定义的词**：现有 UI 用“按任务完成”（`skillReviewTrigger`）、`完成时的最少工具调用`；新 hint `启用后按检查间隔或完成标准自动复核` 里的“完成标准”既可被读成触发时机“按任务完成”，也可被读成最少工具调用阈值。 | 改为 `启用后按检查间隔或任务完成时自动复核；关闭后不会自动总结技能或保存记忆。`（或保留“完成标准”但在 hint/更多说明中定义）；8 语同步，更新旧“启用自动检查”测试。 |
| L6 | v14:131、v14:161、COPY:91 | **`{savedNames}` 在“保留我的选择”覆盖句里的截断/空值规则仍未写死**：v14:131 只定义“显示名或 id 以 `、` 连接”；`最新已保存：{savedNames}` 用“前 3 + 还有 {m} 个”；覆盖句 `保存后将用当前选择覆盖最新已保存的 {savedNames}。` 若复用同一格式化器，会得到 `覆盖最新已保存的 A、B、C 还有 2 个。`（残句）；若用全量，又未说明长名单与 8 语如何翻。另 `invalidCount>0` 时 `m` 是否只算合法项（应为 `count-3`，不含无效项）未写。 | 为覆盖句单独定义占位符/格式化：使用全量时建议 `保存后将用当前选择覆盖最新已保存的 {savedCount} 个模型：{savedNamesFull}。`（或在长名单用 `其中新增/移除见上`）；写明 `m = max(0, count-3)`，`另有 {invalidCount} 个无效配置` 不重复计入；COPY 给 `3+ 合法 + 无效` 的完整示例。 |
| L7 | v14:131、COPY:35、88、92 | **非中文语言的分隔符仍写死 `、`**：`{savedNames}/{draftOnly}/{savedOnly}/{disallowed}` 统一以 `、` 连接，但产品要出 8 语；英文/德文/俄文出现 `A、B、C` 不是大众产品写法。 | 在 COPY/实现定义按语言 `joinList`（zh/ja `、`，其余 `, `）；G0-15 覆盖 8 语短名单、3+、混合无效项的快照；390 长名单换行。 |
| L8 | v14:161、COPY:88、92、46-48 | **坏名单的普通面板计数只有 `已保存 savedCount 个 · 已选 n 个`，`另有 invalidCount 个无效配置` 只在“最新已保存”块出现**：例如合法 0 + 无效 2，面板底部显示“已保存 2 个 · 已选 0 个”，Section 虽提示“配置无效”，普通面板（非冲突/非回读失败）却没有说明多出来的 2 个是什么；`打开选择模型` 时 draft 只含合法项且 dirty=true，用户可能以为还有 2 个已选模型没显示。 | 在面板/摘要计数旁，凡 `invalidCount>0` 都追加 `另有 {invalidCount} 个无效配置`（与 `最新已保存` 同口径，避免只在冲突时才出现）；G0-7 断言 `已保存 2 个（含 2 个无效配置）· 已选 0 个` 之类无歧义文本。 |
| L9 | v14:167、170-174 vs COPY:39/48/51/130-135；v14:223 | **Section 与 ReviewPage 的 enabled=false 等状态文案是两套，设计却说“唯一 reviewHeadline…与 Section 共用”**：COPY:39 的 Section 句是 `自动复核已停用；白名单模式仍会拒绝名单外模型通过插件工具写技能或记忆。`，COPY:132 的 ReviewPage 句是 `自动复核已停用 · 白名单模式仍会拒绝名单外模型通过插件工具写技能或记忆`；v14 只收录后者，v14:167 却称 Section 共用；文件清单又列了 `sectionHeadline`。invalid/on-empty/inject/正常态在 COPY 中本来就是 Section 长句与 ReviewPage 短句两套。 | 明确 `sectionHeadline` 与 `reviewHeadline` 各自的输入/输出：Section 用 COPY §2.2 句（含 `；`/句号/长警告），ReviewPage 用 COPY §3 句；删掉“唯一/共用”的歧义表述或改为“共用优先级与状态判定、文案按调用点”；G0-15 对两处分别快照，避免实现把 A/B 合并成一句或某句成为死 key。 |
| L10 | v14:128、`domain/curator/service.ts:268-271` | **`reportRunId` 为空字符串的边界**：设计只写“`undefined`（从未整理/无报告）→正常空态；有 `reportRunId` 时 report() null/抛错→降级”；`report()` 源码把 `id === undefined || id === ''` 都当无报告。若持久化的 `reportRunId:''`（损坏/半写状态）进入 `base`，会走“有报告→report() null→reportDegraded”，显示假“上次整理结果读取失败”。 | 判定改为 `base.reportRunId` 为 `undefined` 或 `''` 都算无报告；G0-11 加一条 `reportRunId:''` → 正常空态、不降级。 |
| L11 | v14:230、COPY:211-212 | **G0-11 的 profile 路径/真实 timer 仍不具体**：只给键 `curatorProvider/curatorModel` 和“改 profile 配置”；没有具体 profile 配置文件/配置段路径；“真实 timer”没有写死驱动方式（真实 `setInterval` 短间隔、fake timer + 真实 rows、还是直接调 run）及可判定断言（第十二轮 L8 仍未闭合）。 | 实现前在 runbook 写死：profile 文件路径与键路径、默认模型目录可见性准备、timer 驱动方式、自动 tick 绕过 first-run 门的具体条件与断言；不可见即停下升版，不手输假设。 |
| L12 | COPY:44、46-48、119-126、170-175 | **`配置服务` 对 C 端是生词**：`请重试或检查配置服务` 没有下一步；工具错误模板仍写 `after checking the configuration service`，普通用户/模型不知道这指什么。0b 已改成中性句（好），但 readError/curator 10 条里的 read-error 仍保留。 | 用户可见处改成“请重试；仍失败请重启 DSH 或查看启动日志/诊断页”；工具模板可保留技术指向，但加一句可执行排查（如 `retry once; if it persists, restart DSH and check the startup log`）或在错误文档映射；8 语同步。 |
| L13 | v14:131、COPY:35、91 | **模型显示名/ID 未保证跨提供方唯一**：白名单身份是 `provider+model`；摘要 chips、`最新已保存`、差异与覆盖提示用“显示名/ids”。若两个提供方有同名模型，覆盖提示/差异中的单个名字无法区分，用户可能误判会被覆盖的是哪一个。 | 冲突/覆盖块与 chips 在重名时显示 `provider / model`（或始终显示 provider 限定），面板分组已按 provider，保留；G0-7 加同名跨 provider 用例。 |

---

## 三、已核对成立 / 本轮认可（不要求推翻）

1. **readError > degraded 收口（第十二轮 M1）成立**：v14:72 已改为先判 `data.view.whitelist?.readError===true`（前缀 0），再判 `data.view.degraded===true`（0b）；v14:167-169、v14:176、v14:193、COPY:127-137 统一 0 优先于 0b；全文搜索无“degraded 并优先/先判 degraded”的残余。全键 config 抛错时 `safeReviewView`→degraded 与 `readWhitelist`→readError 同真，走 0。G0-12 已加“readError+degraded 同真→优先级 0、overview degraded→null”。0b 文案中性（不声称配置读取失败、不合成 enabled=false），`模型通过插件工具写技能或记忆仍按白名单配置执行` 对“白名单键可读、view 不可读”成立。
2. **reportRunId 三态（第十二轮 M2）成立**：v14:128 以 `base.reportRunId` 区分“无报告→正常空态、不降级/不返回 llm”“有报告但 report() null/抛错→无 llm+reportDegraded”“正常→llm 安全子集”。对读源码：`domain/curator/service.ts:268-282` 的 `report()` 对无 id、artifact 缺失/错 kind、content 缺失、JSON 解析失败均返回 null；`domain/curator/run.ts:249-254` 每次成功 pass（含 dry-run、含 LLM 跳过）都写 `reportRunId`；`client/models/curator.ts:54-68` 已透传 `status.reportRunId`。因此“从未运行”不再假报错，“reportRunId 存在但坏/缺”才降级；G0-11 两例已列。空字符串边界见 L10。
3. **差异/最新值/覆盖/丢弃提示（第十二轮 M3 主体）成立**：v14:161 与 COPY:64/91-92 中：差异只渲染非空段（两侧/仅新增/仅移除/无差异 `与当前选择无差异`）；`采用最新值` 两侧为完整句 `将丢弃当前未保存的新增 {draftOnly}，并恢复已移除的 {savedOnly}。`，仅新增/仅移除各有句，无差异不弹提示直接重建/复检；`保留我的选择` 分“最新非空”与“最新为空”两种，最新为空不再出现空占位/`未选择模型` 残句；`最新已保存` 前 3+`还有 {m} 个`、空 `未选择模型`、`invalidCount>0` 追加 `另有 {invalidCount} 个无效配置`；`已保存 {savedCount} 个 · 已选 {n} 个` 且 `savedCount=count+invalidCount`；冲突/回读不一致时选择前保存禁用；写调用失败/写成功回读失败/回读一致/不一致/刷新失败五路文案齐全。仅剩 L6（覆盖句占位符截断）、L8（普通面板无效计数）、L13（重名）等细节。
4. **空草稿、开关写失败、模式异常、恢复默认主闭环成立**：开启中空草稿（含 `invalidCount>0` 但合法子集清空）不调用 mutate、`至少保留一个模型；或先关闭白名单模式。`、`保留我的选择` 同拦、modeOn=false 可存空（v14:160）；开关不乐观切换，开/关失败两句专用 alert + 回弹真实 modeOn + 刷新 snapshot/view（v14:142、COPY:104）；modeOn 三态（true/false/null）在开关可见性、直接关闭（含 on-empty/on-invalid raw true）、只写 mode=false、null 隐藏开关并保留 `打开选择模型`+`恢复默认`、null 保存名单后仍提示需恢复默认等均已写死；`modeOn===null + 空名单` 已新增“只 set false、不 unset、确认 `恢复默认（关闭白名单模式）？`、成功 `已关闭白名单模式。`”（v14:152）；`set false` 成功但 `unset` 失败提示且重试走 unset-only；`modeOn===false` 只 unset；`modeOn===true` 有 dirty 也可关（仅 busy 阻止），off→on 在 dirty/reviewModeDraft/busy 阻止，COPY:111-112 已收窄（第十二轮 L4 成立）；`恢复默认` 在 busy/dirty/修复态/空名单各条件、默认焦点取消、Esc 回按钮、成功关面板/清草稿/`已选 0`、失败提示均齐；干净或仅坏条目修复态重置成功关面板；每次 mutate 后刷新 config/view 并保留失败提示（v14:151-153）。仅剩 L4（null+空名单失败句）等边界。
5. **面板冻结、读回与 8 字段拦截成立**：`readError/degraded/viewStatus=error` 时 Section 隐藏自身开关/字段只重试；面板冻结三态各有句，冻结勾选/保存/恢复默认/开关/运行位置，只允许不写关闭/取消或重试；重试成功关面板/清草稿/`已重新读取配置；未保存的修改已丢弃。`；`refreshing` 中显示 `正在读取白名单状态…` 并禁控件；review 卡既有 8 字段（含 `运行位置`、`启用自动复核`）在 `readError || degraded || viewStatus!=='ready'` 时禁用/阻止保存，每字段 `恢复默认` 走 `settings-ops.resetFieldAction` 同步拦截（运行位置另句）；不写 []/false/不清空；`旧宿主无 whitelist 字段→不渲染 Section/Note`。仅剩 M1（行未激活）与 L2（readError 重试旁注）。
6. **归因/文案/发布边界成立**：10 条 op×reason 已程序化对读（nominate/condense × not-allowed/empty-list/config-invalid/read-error/route-unreadable）在设计与 COPY 两文件均逐字存在；read-error 两句不含“加入白名单/不在白名单”；route-unreadable 两条指治理路由配置且写“不在设置页”；read-error/config-invalid/route-unreadable/review-settings-error 的归因在 v14:69/80/85/115/134-138 一致（L1 的措辞除外）；5×2 工具模板 10 条在 COPY §5 齐全、无省略号、`action=unknown`/`未指定动作` 边界写明；“更多说明”整段与 COPY:20 程序化比对为 `DC`（两边逐字）；`已关闭白名单模式；已保存的模型名单保留；运行位置保持当前值。` 等关闭成功句两边均有；`恢复已保存值`、`启用自动复核` 替换旧“启用自动检查”、8 语/390/暗色/读屏列验收且未声称已验；feedbackDegraded 局部句+统计 `—`、reportDegraded 句、viewStatus 固定句 `无法读取复核状态，请重试。`、diagnostics 白话+raw、`仅本次运行期间保留，重启清空。` 均已落文；发布硬门（真实提供方强/弱轮次+写拒、拿不到不发布除非用户明确豁免并记录、mock 不替代、同版本/同 tag 含 host+tools+UI、registry 新版本新装 fresh profile、不与 0.78.0 混装、三层验收、G0-5/7/8/11 回写、桌面不声称）齐全（COPY:207-212、v14:233）。
7. **只读/写入边界与工具面**：`memory` 工具只有 add/replace/remove 写操作（`rows/memory.ts:31-43,207-227`），因此 `memory→写` 不误伤只读；`skill_manage` 14 actions（`domain/skills/skill-write-service.ts:51`）中 inspect/list/review 放行、其余含 feedback/pin/unpin/extract 为写；`skill_search`/其它工具放行、仍记 usage/read-evidence；`merge` 命令不管、`--deep`/learn/job child 边界已列。

---

## 四、状态表（补充/确认）

### 4.1 复核页 / Section / 面板：优先级与入口

| 状态 | 判定 | ReviewPage | Section | 面板（已开） | 8 字段 |
|---|---|---|---|---|---|
| loading（含 refreshing） | 无 fresh 成功 或 refreshing | `正在读取白名单状态…`（禁控件） | 同左 | `正在读取白名单状态…` 禁全部 | 禁用/阻止（v14:143） |
| error（非 refreshing 且 refreshFailure/首载失败） | query 层 | 固定 `无法读取复核状态，请重试。`+重试 | 同左 | 冻结句 `无法读取复核状态，不能保存修改；…`+重试旁注 | 禁用/阻止 |
| ready + readError（degraded 可同真） | 0 | 0 句+重试 | 0 句，隐藏开关/字段，只重试 | readError 冻结句+重试 | 禁用/阻止 |
| ready + degraded（非 readError） | 0b | `复核视图暂不可用…`+重试 | 同左 | 同上（复核状态句） | 禁用/阻止 |
| ready + on-invalid（非 readError） | 1 | 优先级 1 句 | 长句+打开选择模型+恢复默认 | — | 可编辑（正常校验） |
| ready + on-empty | 2 | 优先级 2 句 | 长句+打开选择模型 | — | 可编辑 |
| ready + enabled=false（state on/空/坏） | 3 | `自动复核已停用 · …`（B 句） | `自动复核已停用；…`（A 句，见 L9） | — | 可编辑 |
| ready + on + inject + enabled | 4 | 优先级 4 句 | 长警告 + `改为插件内辅助` | — | 可编辑 |
| ready + on 正常 | 5 | `自动复核已开启 · 仅白名单模型（{n} 个）` | `当前效果：仅这 {n} 个模型能自动复核；…` | — | 可编辑 |
| ready + off | 6 | 现有 enabled 文案 | `白名单模式已关闭`（坏条目中性句） | — | 可编辑 |
| **review 行未激活** | **缺** | **按当前设计落 error 固定句（错）** | **按当前设计落 error + 字段锁（错）** | **冻结句+重试不会成功（错）** | **按 v14:143 禁用（错）** |

### 4.2 冲突/覆盖提示（v14 结果）

| 最新已保存 | 草稿 | 差异 | `采用最新值` | `保留我的选择` | 结果 |
|---|---|---|---|---|---|
| 空 | A、B | 仅新增 | `将丢弃当前未保存的新增 A、B。` | `保存后将用当前选择覆盖最新已保存的名单。`（无空占位；见 L6 对非空截断） | 可接受 |
| A、B | A、B、C | 仅新增 C | `将丢弃当前未保存的新增 C。` | `保存后将用当前选择覆盖最新已保存的 A、B。`（“覆盖”为集合级覆盖；差异行辅助；不再是空占位） | 可接受（L6/L13 细节） |
| A、B | A | 仅移除 B | `将恢复已移除的 B。` | `保存后将用当前选择覆盖最新已保存的 A、B。` | 可接受 |
| A、B | A、C | 两侧 | `将丢弃当前未保存的新增 C，并恢复已移除的 B。` | `保存后将用当前选择覆盖最新已保存的 A、B。` | 可接受 |
| A、B | A、B | 无差异 | 不弹提示，直接重建/复检 | 保存启用（无差异时仍给“覆盖”句，属可选优化） | 可接受 |

### 4.3 恢复默认/写失败路径（核对）

| 条件 | 确认/动作 | 写序列 | 失败句 | 结果 |
|---|---|---|---|---|
| modeOn true，空，无草稿 | `关闭白名单模式？`/取消 | 只 set false | `关闭白名单模式失败，请重试。` | 成功 `已关闭白名单模式。` |
| modeOn null，空，无草稿 | `恢复默认（关闭白名单模式）？`/取消 | 只 set false，不 unset | **未写（L4）** | 成功 `已关闭白名单模式。` |
| modeOn true，非空/坏 | `关闭白名单模式并清空模型白名单？` | set false → unset | 首步 `关闭白名单模式失败，未清空模型白名单。请重试。`；二步 `已关闭白名单模式，但清空模型白名单失败；请重试。` | 成功 `已关闭白名单模式并清空模型白名单。` |
| modeOn null，非空/坏 | 同上 | set false → unset | 同上 | 同上 |
| modeOn false，非空/坏 | `清空模型白名单？` | 只 unset | `清空模型白名单失败，请重试。` | 成功 `已清空模型白名单。` |
| modeOn false，空且无坏 | 按钮禁用+`没有可清空的模型。` | 无 | — | — |
| 开关直接关（任意名单） | 无确认 | 只 set false | `关闭白名单模式失败，请重试。` | 成功 `已关闭白名单模式；已保存的模型名单保留；运行位置保持当前值。` |
| 开关开启 | off→on 校验 | set true | `开启白名单模式失败，请重试。` | 成功 `已开启白名单模式。` |

---

## 五、替代 / 更优实现建议（不改需求前提）

1. **把“review 是否激活”做成显式 UI 状态**：`view` 的能力状态={active, loading, error, ready}，不要用“q.review 失败”同时表达“模块未激活/不用白名单”与“白名单状态读不到”。Section 在 `inactive` 时不渲染；在 `error` 时才显示固定重试句；`ready` 才看 readError/degraded。这样 M1 类假错误在状态机层面消失，G0-7/G0-9 可直接穷举。
2. **把冲突提示收进一个纯函数**：`describeConflict(latestSaved, draft, lang)` 一次返回 `savedNamesText`、`savedCountText`、`invalidNote`、`diffText`、`adoptPrompt`、`keepPrompt`、`countsText`；内部根据 `invalidCount` 与是否超过 3 个选择“全量/省略”并调用 `joinList(lang)`。测试穷举五态 + 3+ 模型 + 无效项 + 最新为空，UI 不手拼半句。可同时消掉 L6/L7/L8/L13。
3. **Section 与 ReviewPage 文案做成显式二源**：`reviewHeadline()` 只给 ReviewPage；`sectionHeadline()` 只给 Section，二者共用优先级判定但输出不同成品句；G0-15 分别快照；删掉“唯一/共用”的歧义。
4. **把“readError 重试会丢草稿”统一为一个冻结组件**：三种冻结原因共享同一重试确认/旁注；文案映射原因（readError/degraded/error），避免 COPY 两行分叉。
5. **G0-11 的治理路由用“可注入的已知 route”或文档化 profile 路径**：在 runbook 写明 `curatorProvider/curatorModel` 的 profile 文件路径、如何让默认模型在 fresh 目录可见、以及真实 timer 的驱动方式；宁可把“默认模型不可见→停下升版”写成硬断言，不靠猜测。

---

## 六、实锤 / 需验证

### 6.1 本轮实锤（文本/源码可直接对读）

- **M1**：`platform/routes.ts:376` 的 `serviceOf(...,'evolutionReview')`、`platform/op-kit.ts:79-82` 的 `SERVICE_UNAVAILABLE` 抛出、`rows/review.ts:116` 的 `ctx.provide` 位置、`client/models/params.ts:62,118` 的静态 review 卡、`client/workbench/settings/SettingsPage.tsx:63-85` 无 active 过滤、`client/core/query.ts:86-107` 的失败状态；对读 v14:16/29/40/74/143/176/216/223 与 COPY:137。结论：行未激活时 Section 无 off 分支，落 error 并触发 8 字段冻结条件。
- **L1**：v14:80/93/178/202 与 v14:134 的直接文本矛盾。
- **L4**：v14:151-152 与 COPY:58/61 的失败句归属缺口。
- **L5**：`client/i18n/param-copy.ts:32-33,84` 现有“按任务完成/完成时的最少工具调用” vs COPY:32“完成标准”。
- **L10**：`domain/curator/service.ts:268-271` 的 `id === ''` 处理 vs v14:128 只写 undefined。
- **已核对成立项**：本轮对 10 条 op×reason、更多说明整段、0/0b/关闭成功句等做了程序化双向对读（均为 `DC`）；`report()` 五种 null 条件与 `run.ts:249-254` 的 `reportRunId` 写入；`memory` 工具只有写操作；`SKILL_ACTIONS` 14 项。

### 6.2 需验证（实现后 / G0）

- **M1 的运行时表现**：按上述源码推导，review 行 inactive 时 q.review 会失败；需 G0-7/G0-9 实测确认 Section 文案、8 字段是否被冻结/阻止、重试是否必然失败。本报告不把未跑项当通过。
- 其余 G0-1..15 全部未跑（多 prepend/ask、ALS、旧 aux、TOCTOU、保存回读/冲突、modeOn 非布尔、坏名单恢复、viewStatus 四格+refreshing、feedback/report 降级、真实 timer、预算 AST、tsc/判别式、8 语、390、暗色、读屏、真实模型、桌面），本报告只审设计与可对读源码，不声称这些通过。
- L6/L7/L13 的最终 8 语/长名单渲染需在 G0-15 截图/快照验证；L11 的 profile 路径与 timer 驱动需实现前在 runbook 固定。

---

## 七、未验证（本轮未做）

- 未实现、未跑宿主/浏览器/安装/G0；没有 DOM 或截图证据；M1 的“error + 字段锁 + 重试无效”是文本+源码推导，最终显示以 G0 复现为准。
- 未做 8 语母语审校、390/800/暗色/读屏/真实模型/桌面端验证；未做全量 key 计数（仍约 110–140，以实现前逐条清单为准）。
- 未复核架构/协议/数据层（另有透镜）；未对 rc5 上游其它插件做新的对照；未验证 `curatorProvider/curatorModel` 的 fresh 目录可达性（G0-11 硬门仍待跑）。

---

## 八、必须修清单（进入实现前）

**必须（中阻塞 1 项）**

1. **M1**：定义并实现“review 行未激活/服务未就绪”的 UI 状态，禁止落入 whitelist error：不渲染 Section/Note、不显示 `无法读取复核状态，请重试。`、不因 `viewStatus!=='ready'` 冻结/阻止既有 8 字段保存与每字段 `恢复默认`；ReviewPage 保持既有 review 不可用提示；G0-7/G0-9 增“row inactive”探针，与“row active 但 view 抛错/查询失败”对照。

**同轮建议（低，不单独阻塞；建议一并清）**

2. **L1**：修正 v14:134 的 `config-invalid 不可达` 表述；G0-12 断言 auto/aux 的 on-invalid 真的产出 `config-invalid`。
3. **L2**：readError 面板重试旁注补齐或明确 readError 另做点击前确认；三种冻结态 G0 断言。
4. **L3**：v14:159 “卸载阻止”改为页内导航/切换；G0-7 断言离页/刷新不弹 beforeunload。
5. **L4**：null+空名单仅关模式写失败的专属句 `关闭白名单模式失败，请重试。`；G0-7 注入。
6. **L5**：`完成标准` 改为“任务完成时”或定义；8 语同步。
7. **L6/L7/L8/L13**：统一冲突提示格式化（全量/截断占位符、`m=count-3`、无效项注记在普通面板也显示、按语言分隔符、跨 provider 重名消歧），COPY 给完整示例，G0-15 快照。
8. **L9**：明确 `reviewHeadline`/`sectionHeadline` 两套成品句，删除“唯一/共用”的歧义；G0-15 分别断言。
9. **L10**：`reportRunId===''` 按无报告；G0-11 加例。
10. **L11**：runbook 写死 G0-11 profile 路径/键与真实 timer 驱动方式。
11. **L12**：readError/工具模板的“配置服务”补可执行下一步；8 语同步。

**结论：v14 不能按当前稿通过；M1 修正后重审。** 其余主要修订（readError>degraded、report 三态、差异/覆盖提示、空草稿/开关失败/恢复默认、发布硬门）本轮认可。
