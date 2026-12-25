# R60 · 模型白名单 v21 产品 / 语义 / 发布 / UX 独立评审

- 评审对象（只读）：`MODEL-WHITELIST-DESIGN.v21.md`（sha256 `d0dea264f85e3e422c80046ddd04461e9229b35f8440b19533e46db19e2b57d8`，已复核一致）、`COPY-DECK.md`（sha256 `abcb4fde9bee334c374b745626cb2e507cb64309685ac5a6e7e424aeb51bb50d`，已复核一致）。
- 透镜：**产品 / 语义 / 发布 / UX**。只读审查；不改其它文件、不实现、不跑宿主/浏览器/安装/真实模型/截图。未重裁 R55/R56 的架构/协议总账；只核对它们在产品上的可见后果。
- 事实来源：v21、COPY v21、仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3` 的当前源码；R57 仅用于追踪上轮低项，本报告每条结论均重新对过 v21/COPY/源码，不引用未核结论。
- 已做的独立核验：脚本逐字比对「更多说明」465 字（design=COPY 一致）、10 条 curator skip 句（design=COPY 10/10 一致）；逐项读 `rows/review.ts`、`domain/review/service.ts`、`domain/curator/{service,run,settings,report}.ts`、`platform/{commands,curator-model}.ts`、`client/workbench/pages/{Curator,Review}.tsx`、`client/models/curator.ts`、`rows/curator.ts`、`config-schema.ts` 的相关落点。
- **Verdict：`pass-with-nits`（0 高 / 0 中 / 13 组低）**。
- 一句话：v21 真的补上了 reset 主路径、`panelOpen` 空名单×三模式、inactive 旧缓存、未审计/非 completed/readError 时序、curator skip 的主要可见性；**未发现高/中产品阻塞**。剩余是文案/规范内部不一致、`/evolution curator run` 的计数行未钉死、reset 边界措辞、长名单/无障碍与 G0 可执行性；不阻塞设计闸门，但建议进实现前先清 L1–L4、L6。

---

## 一、高 / 中 / 低清单

### 高（0）
无。

### 中（0）
无。以下候选均按“是否阻塞用户完成动作、是否错误拒绝/放行、是否造成数据丢失或错误承诺”判为低：非布尔 mode 的术语不一致只在手工坏配置的稀有状态，Section 仍有恢复入口；`curator run` 丢计数不改变跳过结论、不丢数据，report/工作台可查；其余属文案、可访问、长列表与 G0 可执行性。

### 低（13 组，均为不阻塞；含上轮低项残留）

> 每条给出：位置（v21/COPY/源码）→ 事实 → 影响 → 最小修正。标「实锤」= 文档/源码直接可见；「需验证」= 实现或真机/G0 才能确认。

#### L1（上轮 L16 残留 / checkpoint 2 唯一未完全闭合点）`curator run` 仍可能只剩 skip 句，且 `summaryOf(result)` 口径未落地
- **实锤（规范不一致）**：v21:137 写 `curator report` skip 时两行（skip message + `summaryOf(result)`），并写「上次结果同样 message+计数；`curator run` 同」；但 COPY:194 只写「`curator run` 显示 skip message；`curator report` 在 skip 时两行……；工作台“上次结果” message+计数」。
- **实锤（源码路径）**：v21:116 要求 skip 时把 `run().message` 覆盖为 skip 句；现 `platform/commands.ts:306` 的 `curator run` 走 `curatorResult → formatResult`（`:142-146` 只返回对象顶层 `message`，否则 JSON），没有第二行计数。v21:224 的 commands 改动只点名 `curator report`。故按现结构，`/evolution curator run` 会只输出 skip 句，确定性计数留在 `result` 数组里但用户看不到；需另跑 `curator report` 或进工作台。
- **实锤（helper 名/形状）**：现有 `summaryOf` 在 `domain/curator/run.ts:139-141`，是模块私有，参数是 `CuratorReport`（`staleCandidates` 等），不是 `CuratorRunResult`；`curator report` 拿的是 `service.ts:268-282` 的 `CuratorReportEnvelope`。`summaryOf(result)` 这个叫法目前没有对应函数，第二行实际文本也未在 COPY 定稿。
- **影响**：原因 + 下一步仍在，手滑/误以为「整轮什么都没做」的风险只限 CLI 手动 run；不丢数据、不静默写入。上轮已判低，故维持低，但这是 checkpoint 2 里唯一没有闭合的载体。
- **最小修正**：明确 `curator run` 与 `curator report` 同为两行；在 commands 对 `skipped` 结果特殊处理（`run` 用 result 计数，`report` 用 report 计数），或抽一个对 `CuratorRunResult | CuratorReport` 都适用的纯 helper；COPY:194/§6 写死第二行格式（例如 `run: stale:x archived:y pending:z consolidated:w failed:v` 或本地化计数句），G0-11 断言 run 与 report 的 stdout 都同时含 skip 句和五项计数。

#### L2（上轮 L8 未清 / checkpoint 4）非布尔 mode 的「配置异常 vs 配置无效」仍未统一，COPY 自相矛盾
- **实锤**：
  - Section：`modeOn===null` 用「`模型白名单模式配置异常……`」（v21:147，COPY:50）；坏名单（modeOn true/false）用「`配置无效`」（v21:145-146，COPY:48/52）。
  - ReviewPage：优先级 1 只按 `state==='on-invalid'`、非 readError 判定，文案固定「`模型白名单配置无效……`」（v21:170，COPY:130），没有按 `modeOn===null` 分支。
  - 诊断白话：`config-invalid` 全部用「模型白名单配置无效」（v21:182-184，COPY:151-156）。
  - COPY:203 §7.2 仍写「统一『配置无效』」——与本文件 COPY:50 的「配置异常」直接冲突。
- **影响**：同一个「mode 被手工改成非布尔值」的稀有状态，Section 说异常、复核页/诊断说无效；不改变任何动作（Section 仍给 `打开选择模型`/`恢复默认`，复核页只做状态说明），故低。但 checkpoint 4 明确点了「Section/Page 非布尔『配置异常』vs 坏名单『配置无效』」，目前只有 Section 做了区分。
- **最小修正**：二选一并全文贯彻：① 保留「非布尔=模式配置异常、坏名单=配置无效」，则 `reviewHeadline` 优先级 1 与诊断 plain 按 `modeOn===null` 分支，COPY:203 改写；② 全部统一为「配置无效」，则改 Section 的 modeOn null 句并删 COPY:203 的自相矛盾。G0-15/快照覆盖 `mode="yes"` × Section + ReviewPage + 诊断。

#### L3（上轮 L1/L2/L10 部分残留 / checkpoint 1）reset 谓词与冻结/提示仍有四处文字不一致
- **a. `savedValid` 是序列还是集合（实锤）**：v21:149 写「`savedValid = whitelistView.models`（按 routeKey **序列**比较，不按数组引用）」，v21:159 写「`savedValid=whitelistView.models`（routeKey **集合**比较）」，两处又都写 `sameRouteSet`。按序列会把「取消勾选再勾回同一模型（顺序变化）」判成 changed。影响仅 dirty/保存/折叠/reset 的边角；建议钉死集合比较，G0-7 加「打开→取消一项→再勾回→无改动（保存禁用、reset 可用）」。
- **b. `refreshing` 时开关是隐藏还是冻结、on→off 是否阻止（实锤）**：v21:142 与 COPY:101 写 `modeOn===true` 时「仅 busy 阻止；dirty 可关」；v21:143 写「refreshing 中→…禁全部控件」，v21:159 写「on→off 仅 busy/refreshing；closed 不阻止」，COPY:112 又写「开关 on→off 仅 busy 阻止」。同时 v21:142 的 `viewStatus!=='ready'` 会把 `loading/refreshing` 的开关/字段**隐藏**，而 COPY:47 说的是「禁全部控件」。三处需选一个：建议 refreshing 时保留可见但禁用（或明确整节显示加载句并隐藏），并写死开关/字段/reset/折叠全部不可操作；G0-7 断言「refreshing 中点击开关/保存/reset/折叠均无写调用」。
- **c. 模式开 + 空草稿时 reset 旁注指向一个会失败的「先保存」（实锤）**：`selectionChanged` 时 reset 禁用旁注为「`先保存或取消模型选择，再恢复默认。`」（v21:149、COPY:54）。但 `modeOn===true` 且 draft 被清空时，保存本身被拦截为「`至少保留一个模型；或先关闭白名单模式。`」（v21:160、COPY:111）。用户若照「先保存」点保存只会再吃一次 alert；可取消或先关开关，不是死路。建议该空草稿分支的 reset 旁注改为「先取消模型选择，或先关闭白名单模式并保存，再恢复默认」，或允许空草稿直接走关闭确认。
- **d. `没有可清空的模型。` 的「无草稿」与 panelOpen 空草稿（实锤）**：v21:149/152、COPY:54 明确「panelOpen 空草稿同，禁用+没有可清空的模型」；COPY:59 却写「仅 mode off 且 … 且**无草稿**」才用此禁用旁注。建议 COPY:59 改为「草稿为空（含面板打开未改勾选）」，避免实现按字面在 panelOpen 时不显示旁注。

#### L4（上轮 L5/L6 部分残留 / checkpoint 4）坏名单括号与重名消歧仍未覆盖冲突块/差异块
- **a. 冲突/回读不一致的计数行缺坏名单括号（实锤）**：v21:161 与 COPY:91（冲突）、COPY:92（回读不一致）的计数行是「`已保存 {savedCount} 个 · 已选 {n} 个`」；正常面板 COPY:88/92 是「`已保存 {savedCount} 个（含 {invalidCount} 个无效配置） · 已选 {n} 个`」。v21:131/COPY:162 虽有「普通坏名单的 `已保存 {savedCount} 个` 追加括号」的通用句，但冲突块局部行没写，且「普通坏名单」是否覆盖冲突态不明；3 合法+2 无效时会看到「最新已保存：…」「另有 2 个无效配置」「已保存 5 个 · 已选 3 个」跨行对账。建议直接把括号写进冲突/回读不一致的计数句（invalidCount=0 省略），G0-15 加 3+2 快照。
- **b. 重名消歧仅限 `{savedNamesFull}`（实锤）**：v21:131/COPY:160 只对 `{savedNamesFull}` 写「重名以 provider/model 消歧」；chips、`最新已保存：{savedNames}`、`{draftOnly}`/`{savedOnly}` 与差异行仍写「显示名或 id」。跨提供方同名模型在 chips、只读块和差异中仍可能看不出是哪一个。建议把「任何列表项重名均以 provider/model 消歧」提为全局规则，G0-15 加跨提供方重名快照。checkpoint 4 的「`{savedNamesFull}` 重名」本身已满足；上述是上轮 L6 的残项。

#### L5（上轮 L7 未清 / checkpoint 4）readError 的下一步仍只有「重试/检查配置」，中英文语用相抵
- **实锤**：Section 只给 `重试`，文案「`请重试或检查配置。`」（v21:143/168、COPY:44/128）；C 端用户看不到「配置」在哪，也无重启/日志/诊断页指引。工具错误中文模板同样「请检查配置后重试」（v21:122/126、COPY:187/191），英文模板却是 `... after checking the configuration; do not retry.`（COPY:176-177）——中文让人检查后再试，英文让人检查后不要重试。
- **影响**：用户可反复重试，不会误放行/误拒绝；属下一步可行动性。低。
- **最小修正**：中文补「仍失败请重启 DSH 或查看启动日志/诊断页」；英文改「Check the configuration, then retry once. If it still fails, restart DSH and check the startup log; do not keep retrying.」，并同步 8 语。readError 只对 completed 前台 skip 的语义本身已核对成立（见 §三）。

#### L6（上轮 L12 未清 / checkpoint 4）坏 `review.last` JSON 仍显示为「还没有复核记录」假空态，且未写进边界
- **实锤**：v21:231 G0-12 明确「坏 JSON→`lastRun:null` 非降级（`parseJsonObject` 自捕获，不注入抛错）」；当前 `Review.tsx:56-57` 在 `lastRunPresent=false` 时显示「`还没有复核记录。` / 输入 /evolution review 可以立即复核…」。v21 §1.4/§6 与 COPY §8 都没有把「历史记录损坏按无记录显示」列为边界，也没有「上次复核记录不可读」文案。
- **影响**：真实历史存在但 JSON 损坏时，用户被告诉「还没有记录」，误导一次；不影响配置/写门/自动复核结果，无数据被清除。上轮判低，仍低。
- **最小修正**：二选一并落文档：① 区分「键缺失」与「存在但 JSON 坏」，后者用中性文案（如「上次复核记录不可读。」）；② 明确接受为边界，在 §1.4/§6/COPY §8 写「仅配置/状态读取失败有降级；历史记录损坏按无记录显示」，G0-12/DOM 按此断言。

#### L7（上轮 L13 未清 / checkpoint 4）子节「恢复默认」与字段级 reset 同名，未加可访问名区分
- **实锤**：COPY:17 有 Section `role=group aria-labelledby`，COPY:74 有面板 `role=group aria-label="选择白名单模型"`，但子节 reset 按钮没有额外 `aria-label`/`aria-describedby`；同一张会话回顾卡里字段级 reset 也叫 `恢复默认`，两者语义不同（子节=关闭/清空，字段=unset）。视觉上有分组，读屏连续浏览仍可能混淆。
- **最小修正**：子节按钮加 `aria-label`（如「恢复白名单模式默认设置（关闭并清空模型白名单）」）或 `aria-describedby` 指向当前确认语义；字段级不动；G0-15 加读屏名称记录。低（纯可访问）。

#### L8（上轮 L15 部分残留 / checkpoint 4）empty-list × unknown 模板仍可被实现成 `unknown/unknown`
- **实锤**：COPY:169 已补「model 可填实际或 unknown」，COPY:160 有「model 未知时写 `unknown`」；但 COPY:170-171 的 empty-list 两条模板仍是 `model=<provider>/<model>`，而 config-invalid/read-error（COPY:173-177）写的是 `<provider>/<model or unknown>`。注记可推出，但模板本身不直观。
- **最小修正**：empty-list 两模板统一为 `model=<provider>/<model or unknown>`，并加「模型未知时整值写 `unknown`，不写 `unknown/unknown`」；G0-11 加 snapshot。低（仅模型侧错误文本）。

#### L9（上轮 L11 部分残留 / checkpoint 4）长名单 390 只给 chips/面板写了换行，确认句与只读块没有容器规则
- **实锤**：COPY:35 给 chips `min-width:0;overflow-wrap:anywhere`；COPY:74 给面板长名/id 断行、内滚；但 `{savedNamesFull}` 不截断的「保留我的选择」动作提示、`最新已保存` 只读块、差异行与计数行没有统一的 `min-width:0;overflow-wrap:anywhere` / 最大高度内滚规则。长名、多模型、de/ru 下 390 仍可能溢出确认框。
- **最小修正**：保留完整覆盖对象（不截断），给动作确认句/只读块/差异/计数容器统一换行或最大高度内滚；G0-15/390 de/ru 实测截图。低（视觉/长尾，发布验收已有 390「截图或明示未验」边界）。

#### L10（上轮 L10 部分残留 / checkpoint 4）modeOn null 的「也可以先打开选择模型核对名单」仍把用户带向保存后再清空
- **实锤**：v21:147/COPY:50 的警告已把「请恢复默认（关闭白名单模式）后重新配置」放在前面（这是改进），但仍保留「也可以先打开选择模型核对名单」；保存名单后提示「`已保存。白名单模式配置仍异常，请使用恢复默认后重新配置。`」（v21:147、COPY:50），而 modeOn null 且名单非空时 `恢复默认` 是「关闭并清空」（v21:149/151、COPY:58）。用户若把「核对」理解成「先配好并保存」，会看到保存成功后又被告知要清空重选。
- **影响**：只是白走一步；警告已优先指向 reset，确认句也写明「并清空」。低。
- **最小修正**：把「也可以先打开选择模型核对名单」改为「也可以先打开选择模型仅查看，不要保存」；或在 G0-7 明确「modeOn null + 保存合法名单 → 仍异常 → reset 清空」的预期。不改已确认的 reset 清空口径。

#### L11（上轮 L9/L18 未清 / checkpoint 3）主路径没提 curator/condense 的模型步骤会跳过；「更多说明」的「范围」句仍可被误读为「弱轮不记诊断」
- **实锤（主路径）**：COPY:18 子节说明、COPY:38 `当前效果`、COPY:32 `reviewEnabled` hint 都只说自动复核 + 插件工具写入/拒绝；curator/condense 只在折叠的「更多说明」（COPY:20）和实际 skip 句中披露。`reviewEnabled` hint「关闭后不会自动总结技能或保存记忆」只对自动复核成立，自动整理仍可在 `reviewEnabled=false` 时写技能（见 v21:208-210 矩阵）。用户展开才知 `/evolution condense`、自动整理挑选/改写也会被跳过。
- **实锤（范围句）**：COPY:20/ v21:186 的 465 字未改：「不符合这个范围的会话不会触发，也不会记白名单跳过诊断。」但 on + completed 前台 + audited 的弱轮会先 `evaluateDelivery`→`not-allowed` 写诊断（v21:84-87、178），即使该轮按 cadence/最少工具调用本来不会触发；原文说的是「会话」而非「轮次」，不算硬错，但 G0-14 没有覆盖「cadence 未到但弱轮仍记 not-allowed」。
- **最小修正**：子节说明或 `当前效果` 补半句「自动整理和手动压缩技能（/evolution condense）里用模型挑选或改写的步骤，也只用名单内模型」；`reviewEnabled` hint 加「（自动整理另由整理设置控制）」。范围句可选改为「白名单不扩大也不缩小现有自动复核触发条件；未审计会话、非前台会话、自动复核停用的轮次不记白名单跳过诊断」，G0-14 加相应断言。低（有事件时 skip 句可见，不静默）。

#### L12（上轮 L14 部分残留 / checkpoint 5）G0-11/G0-15 的可执行信息与 condense skip 映射仍不够可执行
- **实锤（真实 timer）**：v21:231 G0-11 只写「自动真实 timer 启用 llmReview」；源码 `rows/curator.ts:66-71` 是 60s tick、`config-schema.ts:85` 的 `curatorIntervalHours` 最小 1h、默认 168h，`service.ts:332-350` 首次运行只写基线 `first-run-deferred`。要验证自动 tick 真正走到模型步骤，必须写明「seed `curator.state.lastRunAt` 早于 1h（或 1h 以下）+ interval=1 + 等待 ≥60s」或注入时钟的方法，否则容易只测到 first-run/interval skip。
- **实锤（profile 路径）**：v21:231/COPY:214 只说「改 profile 配置」或让默认模型在目录可见，没给 profile 文件绝对路径与 `curator.curatorProvider`/`curator.curatorModel` 两键的完整定位；G0-5 的 fresh `remote.models` 来源与 G0-11 默认治理路由同源检查仍是两件事。
- **实锤（condense 映射）**：v21:117 只说 commands 薄壳调用 `CondenseService.condense(...)`，没有写「`skipped` → `ok(message)`（含 `--dry-run` 不得输出 content）」；该结果句只在 COPY:197，G0-11 只写「condense、dry-run」+10 组。实现者可能把 skipped 对象直接 format 或返回空 content。
- **实锤（G0-15 清单）**：v21:231 G0-15 仍只有「动态 8 语 key/静态测试/COPY-DECK 对齐」；R57 点名的跨 provider 重名、3 合法+2 无效冲突、empty-list×unknown、390 长名单、坏名单修复态 reset 没有写进 G0 条目（正文有部分），G0-7 的「reset 六条」也未展开。
- **影响**：属验收清单的可执行性/可追溯性，不改变功能结论；G0 全未跑。低。
- **最小修正**：在 G0-11 补真实 timer 的 fixture/时钟、profile 绝对路径与两键/命令、condense skipped→ok(message)（dry-run 不输出内容）断言；G0-15 列出上述快照清单；G0-7 展开六条。

#### L13（checkpoint 5）8 语 key 数仍是约数，未生成逐条清单
- **实锤**：COPY:203 / v21:224 写新增 `~110–140` key、以「实现前生成的逐条 key 清单为准并固定计数」；本轮没有清单/计数，也没有 8 语母语审校（COPY:206/214 明示未验）。母稿层面新句齐（本报告已对关键句逐字核过 design/COPY 一致；10 条 skip 与 465 字更多说明一致），但 30 条的区间太宽，不能当验收计数。
- **影响**：设计阶段可接受（边界已写明未验、要求实现前固定），不阻塞；但发布前必须落清单、固定计数并做 8 语检查，不能以「约 110–140」过门。低（发布准备项）。

---

## 二、上轮低项追踪（R57 → v21，逐项重新核）

| 上轮 | 状态 | 本轮落点 |
|---|---|---|
| L1 `savedValid` 未定义 | 部分 | v21:149 已定义；但与 v21:159「序列 vs 集合」不一致 → 本轮 L3a |
| L2 空名单×panelOpen / refreshing | 基本修复 | v21:149/152/159、COPY:54/59 三模式写死；残留 on→off refreshing 文案与「无草稿」→ L3b/L3d |
| L3 inactive 旧缓存句自相矛盾 | **已修** | COPY:137 改「忽略旧缓存里的 0/0b（不渲染白名单状态）」；v21:74 不再矛盾 |
| L4 未审计矩阵旧句 | **已修** | v21:217 改为「不 claim/observe/deliver」；与 v21:78/81 及现网 `rows/review.ts:175` 一致 |
| L5 冲突/回读计数缺坏名单括号 | 未修 | 通用句 v21:131/COPY:162 仍在，但冲突/回读局部行 v21:161/COPY:91/92 仍无括号 → L4a |
| L6 重名消歧只覆盖 `{savedNamesFull}` | 部分 | v21:131/COPY:160 仍只覆盖 savedNamesFull；chips/差异/只读块未提 → L4b（checkpoint 4 的 savedNamesFull 本身已满足） |
| L7 readError 下一步 | 未修 | v21:143/168/122/126、COPY:44/128/176-177/187/191 未变 → L5 |
| L8 配置异常 vs 配置无效 | 未修 | Section 用异常，ReviewPage/诊断用无效，COPY:203 仍说统一无效 → L2 |
| L9 主路径未提 curator/condense | 未修 | COPY:18/32/38 仍未提，仅折叠 COPY:20 → L11 |
| L10 modeOn null 先核对再恢复默认 | 部分 | 警告已改「先恢复默认」在前，但仍保留「先核对」可选路径 → L10 |
| L11 390 长名单换行 | 部分 | COPY:35/74 仅 chips/面板；动作句/只读块/差异无容器规则 → L9 |
| L12 坏 review.last JSON | 未修 | v21:231 G0-12 仍非降级；Review.tsx:56-57 仍假空态；边界未写 → L6 |
| L13 子节 reset 同名 | 未修 | COPY:17/74 有分组标签，reset 无独立可访问名 → L7 |
| L14 G0-11 路径/时钟、G0-15 快照、condense 映射 | 部分 | G0-11 点了真实 timer，但无方法/绝对路径/两键；G0-15 仍空泛；condense 映射仍只在 COPY:197 → L12 |
| L15 empty-list×unknown | 部分 | COPY:169 有注记，模板仍 `<provider>/<model>` → L8 |
| L16 curator skip 只剩一句 | 基本修复（run 残留） | report 两行、上次结果 message+计数、ResultCard message+五组已写；`curator run` 仍不明确/按现路径只剩 skip 句 → L1 |
| L17 rows 1490/1470 门禁数字冲突 | **已修** | v21:55/89/225 统一「目标 ≤1495、硬 1500」、G0-10 ≤1500；1450–1495 预算自洽 |
| L18 更多说明范围抽象 | 未修 | 465 字未变，G0-14 未加 cadence 未到仍记诊断断言 → L11 |

上轮 R57 的 L3/L4/L17 三项已真正确认修复，均有文本落点，不要求再改；其余残留均为低，不影响 `pass-with-nits`。

---

## 三、实锤 / 需验证

### 实锤（本轮直接读到）
1. **inactive 旧缓存**：v21:74/163 与 COPY:137 一致——服务不可用/路由未注册/attach-failed 时视为 inactive，不渲染 Section/Note、不显示错误句、**忽略**旧缓存 0/0b、不禁用既有 8 字段、不弹假 alert；ReviewPage 保持既有不可用/旧内容+刷新失败。inactive 与 active-but-error 的分界（仅 active 且 `view()`/payload 失败才 degraded，查询层失败才 error）在 v21:74、COPY:137 一致。
2. **reset 主路径**：`panelOpen=false ⇒ selectionChanged=false`，面板关闭时正常非空/坏名单/modeOn null 均可 reset；修复态（panelOpen、invalidCount>0、draft===savedValid）允许；仅 `busy/refreshing` 或 `selectionChanged` 禁用。空×panelOpen 三模式：modeOn true→`关闭白名单模式？`（关后关面板清草稿）；null→`恢复默认（关闭白名单模式）？`（仅 set false）；false→禁用旁注 `没有可清空的模型。`（不是死按钮，可关面板/开开关）。v21:149/152/159、COPY:54/57/58/59；G0-7 已列。
3. **前台/未审计/非 completed/readError**：v21:26/80-87/193/205/217/231。核对现网 `domain/review/service.ts:334-410`：非 completed 的 `turnEnd` 不会产生新 review plan（`shouldCompletionReview` 在 `:399` 且仅 `reasonKind==='completed'`），只做 notice/boundary/完成态；因此「非 completed（含非前台）原 turnEnd，不记白名单诊断」与「只在前台触发自动复核」准确。未审计早退与 `rows/review.ts:175` 一致；readError skip 只发生在 completed 前台（v21:84-85），非前台 completed 静默、非 completed 不读白名单。
4. **curator 10 条与更多说明**：脚本逐字比对 design v21 与 COPY：10/10 skip 句一致、465 字更多说明一致；`read-error` 不含「不在白名单/加入白名单」；`route-unreadable` 两句都指「配置文件中的整理模型设置（不在设置页）」；无 `NEEDS_LIVE_SESSION`/`NOT_IMPLEMENTED` 被 skip 抢先后（v21:117、COPY:194）。
5. **curator skip 载体**：`report.llm` 增加 skipped/code/message、`run()` 在 `:379-387` 组装、`lastSummary` 由 `run.ts:251` 的 `summaryOf(report)` 独立生成（计数不依赖模型）；`report()` 在 `service.ts:268-282`；ResultCard 现状 `Curator.tsx:45-71` 不显示 message、上次结果现状 `:127-132` 只看 `plainCuratorSummary(lastSummary)`——v21 已把这些列入 Slice 2 改动（v21:137、COPY:194-195），不是设计缺口；只是 `curator run`/helper 未钉死（L1）。
6. **发布硬门**：v21:234、COPY:211-214 逐项核对：真实提供方证据是发布硬门（名单内强轮触发 + 名单外弱轮跳过/写拒；拿不到不发布，除非用户明确豁免且发布记录写明豁免范围；mock 不能替代）；同版本/同 tag 同时含 host+tools+UI；registry 新装 fresh profile、新版本号、不与 0.78.0 混装、不移动 v0.78.0；三层验收分开；rc5 fresh 设置页 baseline 先过；G0-5/7/8/11 结果回写；8 语母语/390/暗色/读屏「截图或明示未验」；桌面端列未验证、未声称支持；G0-11 默认治理路由不在 fresh 目录可见→停下升版。**成立**。
7. **范围与承诺口径**：COPY:8/20、v21:30/36/186 始终用「通过插件工具」「名单外模型尝试……会被拒绝」；文件/shell/run_code/脚本/外部同步旁路显式；merge 命令不受限；默认关闭；空列表不能开启；只支持「插件内辅助」；手工 inject 只阻止+提示+「改为插件内辅助」，不自动改写；关闭白名单不改运行位置；白名单在会话回顾卡最下面独立子节、不新增第 8 卡/row/模块；不做搜索框/全选/清空全部/硬上限。**成立**。
8. **局部降级**：readError > degraded；0/0b 不合成停用/空态；query error 固定「无法读取复核状态，请重试。」不把旧缓存当实时；ReviewPage 首载沿用 LoadingBlock、刷新中不整页换白名单加载句（COPY:139、G0-7）；feedbackDegraded 显示「—」+局部句、不误报空；reportDegraded 只在有 `reportRunId` 而 report null/损坏/抛错时触发，无报告正常空态；`reportRunId===''` 视为无报告。方向成立。
9. **readError/降级时的 8 字段**：非 inactive 且 readError/degraded/error/loading 时，既有 8 字段（含运行位置、启用自动复核）禁用并阻止保存/逐字段 reset（v21:143、COPY:49）；inactive 不冻结；`SettingsField`/`settings-ops` 列入清单。产品上一致，需实现验证。

### 需验证（实现/G0/真机才能确认，本轮不能算已过）
- L1 `curator run` 实际 stdout、`summaryOf` 新 helper 的实际第二行；`curator report` 两行且不输出整段 JSON。
- L2 非布尔 mode 在 Section/ReviewPage/诊断三处的实际 DOM/白话；`mode="yes"` 空/非空名单、保存后仍异常。
- L3 `sameRouteSet` 实际比较方向（集合/序列）；refreshing 时开关/字段/reset/折叠的实际交互与 DOM；空草稿 reset 旁注。
- L4 冲突/回读不一致的计数句实际文本；跨 provider 重名在 chips/差异/只读块的表现。
- L6 坏 `review.last` 的实际页面（若采用新增文案）；L5 的 8 语/英文模板；L8 的 empty-list×unknown 快照；L9 的 390 de/ru 长名单。
- G0-11 真实 timer：`rows/curator.ts:66-71` 60s tick、`curator.curatorIntervalHours` min 1h/默认 168h、first-run 写基线；不 seed `lastRunAt`/不注入时钟就会只看到 first-run/interval skip。G0-11 profile 路径/两键、fresh 目录可见性仍需真机。
- G0-7 的 q.review 刷新/降级/失败链路、三 inactive 对照、readError/degraded 注入、feedback/report 降级、390 截图；G0-1..15 全部未跑。

---

## 四、文字线框 / 状态表

### 4.1 reset / 空保存 × panelOpen（v21:149/152/159，按文本推导；实现需 G0-7 验证）

| 情形 | 面板 | 名单/草稿 | reset 状态 | 动作/提示 |
|---|---|---|---|---|
| modeOn=true，正常非空/坏名单 | 关 | 无草稿 | **可用** | 非空/坏→`关闭白名单模式并清空模型白名单？`（先 set false 成功再 unset）；修复态（panelOpen、invalidCount>0、draft=valid）**可用** |
| modeOn=false，正常非空/坏名单 | 关 | 无草稿 | **可用** | `清空模型白名单？`→仅 unset；3+2 等坏名单均走清空，不算空 |
| modeOn=null，非空/坏名单 | 关 | 无草稿 | **可用** | `关闭白名单模式并清空模型白名单？`→先 set false 成功再 unset；失败按 §3.5 两句 |
| modeOn=null，空（count=0、invalid=0） | 关或开（空草稿） | `[]` | **可用** | `恢复默认（关闭白名单模式）？`→仅 set false，不 unset；成功 `已关闭白名单模式。` |
| modeOn=true，空 | 关或开（空草稿） | `[]` | **可用** | `关闭白名单模式？`（仅关模式）；成功后关面板/清草稿；不是清空确认 |
| modeOn=false，空 | 关或开（空草稿） | `[]` | **禁用** | 旁注 `没有可清空的模型。`（非死按钮：可关面板/开开关；COPY:59 的「无草稿」需改口，见 L3d） |
| 任意，面板开且改了勾选（非空草稿） | 开 | draft≠savedValid | **禁用** | `先保存或取消模型选择，再恢复默认。`；保存/取消后恢复可用；modeOn=true 且 draft 空时「先保存」会失败（L3c） |
| 任意，refreshing/busy | 任意 | 任意 | **禁用/冻结** | busy：`正在保存，请稍候。`；refreshing：`正在读取白名单状态…`（是否同时隐藏见 L3b）；G0-7 六条 |
| inactive | — | — | 不渲染 Section | 既有 8 字段可编辑；保存/字段 reset 不弹白名单假 alert |
| readError/degraded/loading/error | 开 | 任意 | 隐藏/只重试 | 面板已开冻结勾选/保存/恢复默认/开关/运行位置，只可关闭/取消（不写）或重试；重试旁注「重试会重新读取配置并丢弃未保存的修改。」；成功关面板/丢草稿并提示 |

结论：**主路径无死按钮/空动作**；remaining 均为低（L3 文案/隐藏 vs 冻结/提示），不影响 `pass-with-nits`。

### 4.2 Section / ReviewPage 文案优先级（v21:168-175、COPY:128-135）

| 优先级 | 条件 | Section | ReviewPage |
|---|---|---|---|
| 0 | readError | 隐藏开关/字段/摘要/选择/保存/复位；只 0 句 + 重试 | 只 0 句 + 重试；不渲染统计/发现/空态 |
| 0b | degraded（非 readError） | 同 0，只 0b 句 + 重试 | 同 0 |
| 1 | on-invalid（非 readError） | modeOn true→「配置无效…可以打开选择模型…或恢复默认」；false→中性「已关闭…配置无效…」；**null→「模式配置异常…」** | **统一「配置无效…」**（未按 modeOn 区分；L2） |
| 2 | on-empty | COPY:51 专用句「已开启，但…为空…」 | 「已开启 · 模型白名单为空…」 |
| 3 | enabled=false 且 on/on-empty/on-invalid | 当前效果「自动复核已停用；白名单模式仍会拒绝…」 | 「自动复核已停用 · 白名单模式仍会拒绝…」 |
| 4 | on 且 reviewMode inject | 「仅支持插件内辅助…」+「改为插件内辅助」 | 「仅支持插件内辅助 · 自动复核不会运行…」 |
| 5 | on 正常 | 「当前效果：仅这 {n} 个…」 | 「自动复核已开启 · 仅白名单模型（{n} 个）」 |
| 6 | off | 「白名单模式已关闭」+坏名单中性提示 | 现有自动复核已开启/已停用，不显示白名单状态 |
| query error | 无 fresh 成功且非 refreshing | 隐藏自身开关/字段→固定「无法读取复核状态，请重试。」+重试 | 短路同句；不把旧缓存当实时 |
| loading | 首载/refreshing | 「正在读取白名单状态…」；不显示假开关/旧值；README/G0 需钉死隐藏还是禁用（L3b） | 首载沿用既有 LoadingBlock；刷新中不整页换白名单加载句 |

### 4.3 curator skip 载体（按 v21 文本+源码现状）

| 载体 | skip 句（原因+下一步） | 确定性计数 | 现状/结论 |
|---|---|---|---|
| 工作台手动 `ResultCard` | 需改 `Curator.tsx:45-71` 渲染 `result.message` | 既有五组 stale/归档/待确认/已合并/失败（`:47-64`）保留 | v21:137 已列改动；设计成立 |
| 工作台「上次结果」/自动 tick | `curator.view.llm.message`；需改 `normalizeCurator`/`Curator.tsx:127-132` | `lastSummary` 由 `run.ts:251` 的 `summaryOf(report)` 生成，应 message+计数 | v21:137、COPY:194；方向成立；实现需 G0-11 |
| `/evolution curator run` | `run().message`=skip 句，`formatResult` 可显示 | **按现 `commands.ts:306` + `formatResult` 只剩 skip 句**；需额外输出计数 | **未闭合（L1）**；COPY:194 与 v21:137「curator run 同」不一致 |
| `/evolution curator report` | 需取 `report.llm.message`；现 `formatResult(report)` 是整段 JSON | 需 `summaryOf(report)` 或等价 helper；现 `summaryOf` 私有且接收 report（L1） | v21:137/COPY:194 已要求两行，但 helper/精确文本未定；实现需 G0-11 |
| `/evolution condense`（含 dry-run） | 专用 condense skip 句；deny 不调模型/不输出 content/不写回 | 无规则计数（condense 无确定性规则步骤） | v21:117、COPY:197；`skipped→ok(message)` 映射未写进 commands/G0 → L12 |

### 4.4 用户视角的「合法」路径
- 默认关闭 → 可先配置名单（空列表不能开）→ 开关关闭，摘要若有合法名单显示「已选 N 个 · 白名单模式关闭，暂不生效」。
- 开关开：校验 readError/invalid/empty/inject；成功「已开启白名单模式。」；坏名单/空/异常有专门修复入口；on→off 直接关、保留名单与运行位置。
- 手动 inject：保存被拒，清草稿回显实际值，alert 指引先关模式再改运行位置；手工配置的 inject 显示警告+「改为插件内辅助」，不自动改。
- 保存：正常→关面板/清草稿/「已保存。」；写失败→「保存失败，请重试。」；写成功回读失败→「保存结果未确认；请刷新状态核对。」+刷新状态；冲突→只读块/差异/采用最新值/保留我的选择；选择前保存禁用；读失败不盲重试。整体无空动作。

---

## 五、替代建议（仅低项，不改变 verdict）

1. **先修 L1**：把 `curator run` 和 `curator report` 的 skip 输出统一为「skip 句 + 五项规则计数」；`summaryOf` 抽成可复用纯函数（或分别对 result/report 做 `countsOf`），COPY:194 写死第二行；G0-11 断言 stdout 两行。这是 checkpoint 2 唯一还没完全落地的地方，成本低。
2. **L2 二选一**：最省事是全文统一「配置无效」，把 Section 的 modeOn null 句改为「模型白名单配置无效（模式值不是布尔值）：…」；若坚持区分「异常/无效」，必须同时改 `reviewHeadline` 优先级 1、诊断 plain 与 COPY:203。不要保留 COPY:203 的「统一配置无效」和 COPY:50 的「配置异常」并存。
3. **L3**：`sameRouteSet` 明确为集合比较；refreshing 统一「可见但禁用」或「整节加载态」，删掉「仅 busy 阻止」的冲突；空草稿 reset 旁注不要建议失败的「先保存」。
4. **L4/L6/L8**：冲突计数补括号、重名规则升为全局、empty-list 模板写 `<provider>/<model or unknown>`；坏 `review.last` 要么加「不可读」中性句，要么写进边界，别让 Review.tsx:56-57 继续假空。
5. **L11**：主路径补半句 curator/condense 范围；`reviewEnabled` hint 加「自动整理另由整理设置控制」；「更多说明」范围句可选改「轮次」口径并补 G0-14 断言。
6. **L12/L13**：G0-11 写清 timer fixture/时钟、profile 绝对路径与两键、condense skip 映射；G0-15 列快照；实现前生成准确 key 清单并固定计数，再谈 8 语验收。
7. 不要求改已确认的 reset 清空口径、默认关闭、空列表阻止开启、手动 inject 阻止+不自动改写、跨行不自动写、不新增 row/card 等范围决定；不要为低项引入双写或新兼容层。

---

## 六、仍成立（本轮确认通过的核心项）

- **范围/边界**：白名单=自动复核+通过插件工具（memory/skill_manage）写入+curator 挑选/改写模型步骤；merge 命令不管；只读/搜索/记忆视图不拦且仍记 usage/read-evidence；feedback/pin/unpin 属写；文件/shell/run_code/脚本/DB/外部同步旁路明确；不夸大为「模型完全不能改」（COPY:8/20、v21:30/36/186）。
- **默认关闭、空名单阻止开启、只 aux**：v21:63/68/142、COPY:28/101-110；模式关闭时可先配置；开关/保存两处都阻止 inject；手工 inject 如实显示+警告+「改为插件内辅助」，不自动改运行位置；关闭不改运行位置。
- **强轮触发/弱轮不触发/混合/未知**：v21:78-88、208-218；routeUnknown 粘性→model-unknown；pinned=last；跨轮切模型不影响已入队 pinned；旧 aux 无 pinned→UNKNOWN/写拒；off 旧 aux 哨兵忽略；TOCTOU 重读；测试 G0-13/14 已列。
- **时序**：未审计不 claim/observe/deliver；非 completed 原 turnEnd（现网 `turnEnd` 不会给非 completed 新 plan，已核）；completed 非前台静默；completed 前台 readError skip；off legacy；off-by-switch 走原 turnEnd；不记诊断范围与「只在前台」承诺一致（范围句 nuance 见 L11）。
- **写门与工具错误**：root pre-execute prepend；memory/skill_manage 写拦截，inspect/list/review 放行；未知/空/坏/readError 拒；5 reason × 2 tool 模板无省略号，`action=unknown`、`unknown` 单值、durable info、无用户弹窗/会话注入；模型是否转述不保证；只读放行仍统计。v21:99-102、COPY:160-179。
- **reset 主路径与三态**：见 §4.1；主路径无死按钮（残留 L3 均为旁注/隐藏-冻结措辞）；空×panelOpen 三模式写死；修复态可用；closed/refreshing 条件写死；G0-7 已列。
- **inactive/降级**：见 §三.1/8；不冻结 8 字段、不渲染旧 0/0b、不弹假 alert；query error 固定句；readError>degraded；局部 feedback/report 降级；overview degraded→null（需 G0-12）。
- **curator skip 主流程**：10 条 op×reason 逐字一致；无 llm 先 NEEDS_LIVE_SESSION/NOT_IMPLEMENTED；condense 先 SKILL_NOT_FOUND；deny 不调模型/不再读不写/artifact 不变；自动 tick 真实 timer 与手动 run/工作台/condense 都过同一 gate；报告/工作台/命令可见；确定性规则照常、计数不靠模型；手动 run 不静默；`reportDegraded` 区分无报告与读失败。除 L1 外成立。
- **发布硬门**：见 §三.6；真实模型不发布除非明确豁免并记录；同 tag host+tools+UI；registry 新装/新版本/不混 0.78；三层验收；G0-5/7/8/11 回写；桌面/8 语母语/390/暗色/读屏未验证边界明示，不声称。
- **结构/预算**：README/设计未引入双写/跨行复制/新 row/card/route/error code；`ModelRoute` shared；reader 单一；budget 数字 v21:55/225 自洽（目标≤1495、硬1500、fn.ge80 29/30 不新增）；`rows/review.ts` 140–160、`runDeep` 迁出、`routes`/`service` 行数上限已列。具体 AST 由架构透镜/G0-10 复核，本报告不重裁。

---

## 七、未验证（不把设计当已验）

- **实现未开始**：v21 明示仅设计、无实现代码、未发布；本报告只读设计/现行源码，没有写代码，也没有跑任何测试。
- **全部 G0-1..15 未跑**：projection/assistant source/失败重试/混合 source 两顺序/prepend 顺序/ALS/旧 aux/后台/unknown；curator 真实 timer/五路径/10 组/默认治理路由 fresh 可见性；configForms/revision/冲突/回读；inactive 三对照/readError·degraded 注入/feedback/report/overview/坏 JSON；started=false/TOCTOU；前台/子代理/job child；`--deep`/learn/nominate/merge 工具面；condense skipped×dry-run；预算/AST/`fn.ge80`/verify-parity；8 语/静态 key；390/暗色/读屏。
- **UI 未真机、未截图**：白名单子节/面板三组/目录失败/冲突只读块/差异/动作提示/空态/禁用旁注/保存中/重试旁注/ReviewPage 短路/诊断白话/Curator ResultCard/上次结果/报告降级，全部只是文本与源码落点推导；本报告不含 UI 实机证据。
- **真实模型未验**：名单内强轮触发、名单外弱轮跳过/写拒、curator/condense skip 的真实提供方证据均未执行；发布硬门仍待满足或明确豁免记录。
- **真实宿主/桌面/安装未跑**：无 rc5 真机、无 registry 新装 fresh profile、无 8 语母语审校、无 390/de/ru 截图、无暗色/读屏；桌面端未声称。
- **L1/L3 等运行时结论**：`curator run` 输出、`sameRouteSet` 实现、refreshing 隐藏/禁用、坏 review.last 页面均需实现后 G0 验证；本报告只证明规范/源码路径存在缺口。
- **架构/协议**：R55/R56 的架构/协议中项是否全部修好不由本报告裁定；本报告只核对它们对产品可见面的影响。

---

## 八、必须修清单

**高/中必须修：无（0 项）。** 按规则 `pass-with-nits` 放行到实现前准备；本报告不表示 G0 通过、不表示可发布。

**建议进入实现前顺手清（非阻塞；按性价比排序）：**
1. **L1**：`curator run` 与 `curator report` 的 skip 输出都写死两行（skip 句+五项计数），抽可复用计数 helper，COPY:194 与 G0-11 对齐。这是 checkpoint 2 唯一未闭合点，强烈建议做。
2. **L2**：非布尔 mode 的「配置异常/配置无效」二选一，删 COPY:203 的「统一配置无效」与 COPY:50 的「配置异常」自相矛盾；G0-15 加 `mode="yes"` 三面快照。
3. **L3**：`savedValid` 明确集合比较；refreshing 的隐藏/冻结/on→off 统一；空草稿 reset 旁注不指向会失败的保存；COPY:59「无草稿」改口。
4. **L4**：冲突/回读计数补坏名单括号；重名消歧升为全局；G0-15 加 3+2 与跨 provider 重名快照。
5. **L6**：坏 `review.last` 加中性不可读句，或在 §1.4/§6/COPY §8 明写边界，别让 `Review.tsx:56-57` 假空。
6. **L11**：主路径/`reviewEnabled` hint 补 curator/condense 范围句；L5/L7/L8/L9/L10 可随 Slice 2 文案/可访问/390 清理；L12/L13 在实现前生成精确 key 清单与 G0 fixture/路径/断言。
