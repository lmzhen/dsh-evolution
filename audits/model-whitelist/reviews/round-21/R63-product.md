# R63 · 模型白名单 v22 产品 / 语义 / 发布 / UX 独立评审

- 评审对象（只读）：`MODEL-WHITELIST-DESIGN.v22.md`（sha256 `f4fb4a9f…9ec11`，已复核一致）、`COPY-DECK.md`（sha256 `ed62c4e4…3a5`，已复核一致）。
- 透镜：**产品 / 语义 / 发布 / UX**。只读；未改其它文件、未实现、未跑宿主/浏览器/安装/真实模型。18 分钟独立核对；不引用任何未在自己眼前核过的结论（R60 仅用于对照 13 组低项，全部重新对 v22/COPY/源码）。
- 事实来源：v22、COPY v22；仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3` 的 `domain/curator/{run,service}.ts`、`platform/{commands,routes}.ts`、`domain/review/service.ts`、`client/models/curator.ts`、`client/workbench/pages/{Curator,Review}.tsx`、`domain/skills/skill-write-service.ts`；rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- 已做独立核验：脚本比对 design↔COPY 的 10 条 curator skip 句（10/10 逐字一致；design 另有 2 处 `…` 简述）、465 字「更多说明」（逐字一致）；逐条读 `summaryOf`/`plainCuratorSummary`/`formatResult`/`commands.ts`/`Curator.tsx`；核对 `review.last` 解析与 `review.view`/`curator.view` 组装、`SKILL_ACTIONS` 14 项读写分类。
- **Verdict：`pass-with-nits`（0 高 / 0 中 / 14 组低；均为不阻塞的文案、规范内部不一致、实现前需钉死的机制点与验收可执行性）。**
- 一句话：v22 的**主体设计成立**（默认关闭、只 aux、空名单阻止开启、强轮触发/弱轮不触发、写门、10 条 skip 文案、inactive/降级、reset 三态、发布硬门均自洽），**未发现高/中产品阻塞**；但上轮 13 组低项**远未全清**：真正闭合 1 组，其余为部分修复或原样残留，并新增 1 个由 L1 修复引入的「第二行 `{summary}` 口径/取数」问题（我判低，架构/协议透镜可另判是否构成 seam 中项）。不因低项数量否决，但建议实现前先清 L1/L2/L5/L6 与 COPY 自相矛盾处。

---

## 一、高 / 中 / 低清单

### 高（0）
无。

### 中（0）
无。以下候选逐条按「是否阻塞用户完成动作 / 是否错误放行或拒绝 / 是否丢数据或误导承诺」判定：

- 非布尔 mode 在诊断/工具/跳过句仍说「配置无效」：只在手工坏配置的稀有状态，Section/ReviewPage 已给「配置异常」+恢复入口，动作不受阻 → 低。
- 第二行 `{summary}`：第一行原因+下一步完整，第二行只影响计数呈现与 8 语规范；CLI 现行非 skip 输出本就用 `stale 2` 等英文键 → 不阻塞，低；但 **L1-a/L1-b 建议本轮就清**，否则「两行」落地会走样，且 platform/commands 无合规取数路径可能迫使架构违例。
- `lastRunDegraded` 产生点未钉死：用户侧只影响坏历史记录从「假空」变「读取失败」，不误放行/拒绝；实现前需钉死 → 低。
- 其余为文案/可访问/长列表/规格一致性/发布准备项，均为低。

### 低（14 组；含上轮残留）

> 标「实锤」= v22/COPY/源码直接可见；「需验证」= 实现或真机/G0 才能确认。
> 位置均指 `MODEL-WHITELIST-DESIGN.v22.md` 行号 / `COPY-DECK.md` 行号。

#### L1（上轮 L1；v22 新修，但未闭合）curator 两行的 `{summary}` 口径、取数路径与 skip 判定
- **已做对的部分（实锤）**：v22:137、COPY:197 明确 `curator run` 与 `curator report` 在 skip 时统一两行；`run().message` 改写为 skip 句；`summaryOf` 改为公开、可接 report/result（v22:137/224）；`formatResult` 仅非 skip JSON；ResultCard 五组+message；上次结果 message+计数；10 条 op×reason 逐字一致。方向与载体齐。
- **L1-a 实锤（`{summary}` 是英文机器串）**：现 `domain/curator/run.ts:139-141` `summaryOf(report)` 返回 `run: stale:N archived:N pending:N consolidated:N failed:N`（dry-run 为 `dry-run:` 前缀）。v22:137/COPY:197 写「`summary` 由导出 `summaryOf(report)` 生成五项计数」，因此第二行将读作：`不靠模型的规则已照常运行（run: stale:2 archived:0 pending:0 consolidated:0 failed:0）。` 而同仓 `client/models/curator.ts:78-86` 已有 `plainCuratorSummary` 把它本地化为「过期 N · 归档 N · 待批 N · 合并 N · 失败 N」。这条新句是全轮唯一新增的 CLI 主输出，却指定插入未本地化机器串，与 COPY:3「内部词只可出现在实现备注」、COPY:206「每 key 8 语」相抵（`dry-run:` 更不在 `plainCuratorSummary` 的 `^run:` 分支内）。
- **L1-b 实锤（取数路径空白）**：`summaryOf` 在 `domain/curator/run.ts`；`platform/commands.ts` 现不 import 任何 domain（已查 import 头与全目录 `from '../domain'` 为 0），v22:225/I8 又要求「platform 不 import domain/rows」；v22:224 对 commands 只写「`CondenseLike` 本地接口、不 import domain 类型；curator report/run 两行」，未写 commands 的 `{summary}` 从哪来。按字面，commands 要拿 `summaryOf` 只能 import domain（违 R01/I8），或本地复制第二份计数格式化（违「由导出 `summaryOf` 生成」单一来源）。需钉死：由 domain 在 `run()`/`report()` 里预格式化并随结果/信封下发（新增 `summary` 字段），或把纯函数下沉 shared；并写进 §3.4 与文件清单。
- **L1-c 实锤（`skip` 判定对象未写死）**：`CuratorRunResult` 既有顶层 `skipped?: string` 用于 paused/interval/first-run（`service.ts:327-350, 432`；`client/models/curator.ts:50`）；新「skip」是 `llm.status==='skipped'`/`code==='MODEL_WHITELIST'`。v22:137 只写「在 skip 时统一两行」，若实现按顶层 `skipped` 分流，paused/interval 也会被拼第二行且无五项计数（`summaryOf` 不适用）。建议明写「仅 `llm.status==='skipped'`（MODEL_WHITELIST）；既有 `result.skipped` 仍单行 message」，并在 G0-11 加 paused/interval 反例。
- **最小修正**：第二行改为本地化五项计数（`过期 {stale} · 归档 {archived} · 待批 {pending} · 合并 {consolidated} · 失败 {failed}`，复用 `plainCuratorSummary` 的词表；不带 `run:` 前缀），或明确 `{summary}`=该本地化串；写清 commands 的取数路径与 skip 判定；G0-11 断言 stdout 逐字含 skip 句 + 本地化五项计数，且 paused/interval 仍单行。**不阻塞裁决，但这是上轮 L1 唯一未真正落地的点。**

#### L2（上轮 L2；部分修复，声明过头）非布尔「配置异常」只在 Section/ReviewPage，诊断/tool/跳过/curator 仍「配置无效」
- **已做对（实锤）**：v22:170、COPY:130-131 新增 1a（`modeOn===null`→`模型白名单模式配置异常…`）与 1b（坏名单→`模型白名单配置无效…`）；Section 长句与 ReviewPage 短句一致；COPY:40/50 同步。
- **实锤（残留）**：
  - 诊断 plain：v22:182、COPY:155 `config-invalid→模型白名单配置无效`，`detail` 只有 `{reason,roundModels,whitelist,disallowed}`，无 `modeOn`/非布尔信息，无法分流。
  - tool：v22:183、COPY:157 `config-invalid→模型白名单配置无效`；COPY:175-177 英文模板固定 `The Evolution model whitelist is invalid`；`evaluateToolGate` 入参也只有 snapshot/call，诊断 detail `{tool,action?,model,reason}` 不含非布尔标记。
  - auto skip / tool-denied / curator config-invalid 两 op（COPY:189、193）都固定「配置无效」。
  - 与此同时 v22:170/COPY:130 明写「Section/ReviewPage/**诊断/tool reason** 同一口径：非布尔=`模式配置异常`，坏名单=`配置无效`」——与上述文字直接矛盾。
- **影响与定级**：同一 `mode="yes"` 状态，用户在 Section 看到「模式配置异常」，在诊断/模型报错/整理跳过句看到「配置无效/invalid」。动作仍一致（到会话回顾恢复默认），故低；但**「全链路统一」本轮未达**。
- **最小修正**：二选一并全文贯彻——① 全链路保留区分：`WhitelistSnapshot` 已有 `modeOn`，把 `modeOn`（或 `invalidKind:'mode'|'list'`）带进 skip/tool 诊断 detail 与 `whitelistFailureReason`/plainReason/tool reasonText/英文模板（并写 8 语），curator config-invalid 句也按 modeOn 分流，G0-15 加 `mode="yes"`×Section+ReviewPage+诊断+tool+curator skip 快照；② 或全文统一「配置无效」，删掉 1a/1b 的差异与 COPY:130 的「同一口径」声明，Section/Page 改回单句。**不要保留「同一口径」这句假声明**。

#### L3（上轮 L3b/L3c/L3d；部分修复）reset/refreshing/空草稿仍有 4 处文字不一致
- **已修（实锤）**：a) `savedValid=whitelistView.models` 按 routeKey **集合** `sameRouteSet` 比较，忽略顺序/重复/引用（v22:149、159；COPY:54、112）——上轮 L3a 闭合；b) 设计层 `refreshing` 与 busy 同冻结（全部控件含 on→off/reset；v22:149、159；G0-7「refreshing 冻结」）；c) 空×panelOpen 三模式写死（v22:149/152；COPY:54/57/58）。
- **残留（实锤）**：
  - **L3-b**：COPY:101 开关行仍写「仅 busy 阻止」；设计 v22:149/COPY:112 是「仅 busy/refreshing」。且 v22:142/§3.1 的 `viewStatus!=='ready'` 会把 `loading/refreshing` 的开关/字段**隐藏**，而 v22:143/COPY:47 又说 refreshing「禁全部控件」——隐藏与可见禁用两种实现都可从文本推出。
  - **L3-c**：`modeOn===true`、面板开着清空草稿时，reset 被 `selectionChanged` 禁用并提示「`先保存或取消模型选择，再恢复默认。`」（v22:149、159；COPY:54/112），但保存空草稿被拦截为「`至少保留一个模型；或先关闭白名单模式。`」（v22:160；COPY:111）。「先保存」指向一个必失败动作（可改走取消或先关开关，非死路）——上轮 L3c 原样。
  - **L3-d**：COPY:59「仅 mode off 且 … 且**无草稿**」与 v22:152「与 panelOpen/草稿是否存在无关」、COPY:54「panelOpen 空草稿同 … 禁用+`没有可清空的模型。`」冲突——上轮 L3d 原样。
- **最小修正**：COPY:101 改「仅 busy/refreshing」；§3.1/143/COPY:47 统一为「loading/refreshing 时 Section 以加载句替代控件（即隐藏并禁用）」或「保留但禁用」，二选一；selectionChanged 且 modeOn true 且 draft 空时，reset 旁注改「先取消模型选择，或先关闭白名单模式，再恢复默认。」；COPY:59 的「无草稿」改「草稿为空（含面板打开空草稿）」。

#### L4（上轮 L4a；部分修复）坏名单计数括号与重名消歧只修了一半
- **已做对（实锤）**：v22:161 冲突/回读计数行写全 `已保存 {savedCount} 个（含 {invalidCount} 个无效配置） · 已选 {n} 个`；`savedCount=count+invalidCount`、invalidCount=0 省略括号；冲突只读块 `最新已保存：{savedNames}` 在 v22:161 加了「重名以 `provider/model` 消歧」；`{savedNamesFull}` 全量+消歧；`{m}=合法模型数−3`（不含无效）写死（v22:131、COPY:165）。
- **残留（实锤）**：
  - **L4-a**：COPY:91（冲突行）仍是 `已保存 {savedCount} 个 · 已选 {n} 个`（无「（含 invalidCount 个无效配置）」）；COPY:92（回读不一致行）有括号。文件头声明 COPY「唯一中文母稿」，则冲突块按母稿会少括号，与设计 161、正常面板（COPY:92）、回读不一致（COPY:92）都不同。
  - **L4-b**：重名消歧仍覆盖 `{savedNamesFull}` 与设计层的 `{savedNames}`；COPY:91/165 未把 `{savedNames}` 消歧写进母稿；chips 前 3 名（COPY:35）与差异 `{draftOnly}`/`{savedOnly}`（COPY:64/91/92）仍只写「显示名或 id」，无重名规则。跨提供方同名模型在 chips/差异里仍认不出是谁。
  - **L4-c（小）**：COPY:88 说面板「已保存…·已选…」计数行「当 invalidCount>0」才显示；COPY:92 说「invalidCount=0 时省略括号」（即常显）。实现者会得到两种面板。
- **最小修正**：COPY:91 补 `（含 {invalidCount} 个无效配置）`（0 省略）；把「任何列表项（chips/只读块/差异/`{draftOnly}`/`{savedOnly}`/`{savedNames}`/`{savedNamesFull}`）重名一律以 `provider/model` 消歧」提为 §5 全局规则并同步 COPY:35/64/91/165；统一 COPY:88/92 的计数行显示条件。

#### L5（上轮 L5；原样）readError 的下一步仍含糊，英文仍 `do not retry`
- **实锤**：Section 只给 `重试`+「`请重试或检查配置。`」（v22:143/168；COPY:44/128）；未提重启 DSH / 启动日志 / 诊断页，C 端不知「配置」在哪（readError 时 8 字段还全被禁用，无法就地查看）。工具错误中文「请检查配置后重试」（COPY:189、193），英文 read-error 仍是 `… Open Settings → … → 白名单模式 after checking the configuration; do not retry.`（COPY:179-180）——「after checking the configuration」修饰 `Open Settings` 语法别扭，且中文让检查后重试、英文让不再重试，语用相抵。`readError===true` 的判定/优先级/不写配置我核过成立。
- **最小修正**：中文补一句「仍失败请重启 DSH 或查看启动日志/诊断页」；英文改「Check the configuration, then retry once. If it still fails, restart DSH and check the startup log; do not keep retrying.」；8 语同步。

#### L6（上轮 L6；方向已补，产生点未钉死）坏 `review.last` JSON 的 `lastRunDegraded`
- **已做对（实锤）**：COPY:144 新增「坏 review.last：不显示『还没有复核记录』；显示 `上次复核结果读取失败，暂时无法显示。`（局部，不影响白名单/降级）」；v22:224 加 `ReviewViewData.lastRunDegraded?: true`；Review.tsx 列了消费点。
- **未钉死（实锤）**：现 `parseJsonObject`（`domain/review/service.ts:160-168`）自吞 JSON 异常返回 null；`view()` 在 `:592-593` 调它，`parseJsonObject` 对坏 JSON 与缺键都返回 null——这正是 v22:231 G0-12 自己写的「坏 JSON→lastRun:null 非降级（parseJsonObject 自捕获，不注入抛错）」。因此 `safeReviewView` 的 catch→degraded 抓不到它；而 `domain/review/service.ts` 在文件清单里只列「+4–6（ALS 接线）」，未列 `lastRunDegraded`；`routes.ts` 当前不读 `review.last`（`routes.ts:376` 只调 `review.view()`），v22:224/COPY:144 只说「routes/review.view 置 lastRunDegraded」，没写：谁读原始 meta、判定谓词是什么、`[]`/`"x"`/`123` 这类合法 JSON 但非对象算不算坏（按 parse 语义仍是 null→假空）、以及 findings>0 时这句放哪（局部提示只在空态替换，还是统计/标题旁常显）。
- **最小修正**：在 §3.1/§3.7 写死：由 `review.view`（routes）或 service 读一次 `review.last` 原文，`raw!==null && !isPlainObject(parsed)` 即 `lastRunDegraded:true`；明确与 `degraded` 互不触发；Review.tsx 在「上次复核」区域/空态替换显示；G0-12 加坏 JSON、`[]`、`"x"`、缺键四例 + DOM 断言，并删掉「坏 JSON→非降级」的歧义表述（应写「不触发 0b degraded，只置 lastRunDegraded」）。

#### L7（上轮 L7；原样）子节「恢复默认」与字段级 reset 同名，无可访问名区分
- **实锤**：COPY:17 只有 `<section role=group aria-labelledby>`；COPY:74 只有面板 `aria-label="选择白名单模型"`；子节 `恢复默认` 按钮（关闭/清空语义）与 review 卡 8 字段的 `恢复默认`（unset 语义）同名，未加 `aria-label`/`aria-describedby`。读屏连续浏览仍可能混淆。
- **最小修正**：子节按钮加 `aria-label`（如「恢复白名单模式默认设置（关闭并清空模型白名单）」）或 `aria-describedby` 指向当前确认语义；G0-15 记读屏名称。低（纯可访问）。

#### L8（上轮 L8；原样）empty-list×unknown 模板仍可被实现成 `unknown/unknown`
- **实锤**：v22:101 规则顺序明确「on-empty→empty-list；route undefined→model-unknown」（即 tool 空名单+未知→`empty-list`；auto 则 `model-unknown` 先于 empty——两 surface 口径不同但各自写死）；COPY:172「model 可填实际或 unknown」+COPY:165「model 未知时写 `unknown`」；但 COPY:172-174 的 empty-list 两条模板仍是 `model=<provider>/<model>`，而 config-invalid/read-error 模板是 `<provider>/<model or unknown>`（COPY:176-180）。模板未改，注记可推出但实现易写 `unknown/unknown`。
- **最小修正**：empty-list 两模板统一为 `model=<provider>/<model or unknown>`，并明写「模型未知时整值写 `unknown`，不写 `unknown/unknown`」；G0-11 加空名单×未知模型快照。

#### L9（上轮 L9；原样）390 长名单只有 chips/面板换行
- **实锤**：COPY:35 给 chips `min-width:0;overflow-wrap:anywhere`、COPY:74 给面板长名/id 断行+内滚；但 `{savedNamesFull}` 不截断的「保留我的选择」提示、`最新已保存` 只读块、差异行、计数行、确认框仍无统一的 `min-width:0;overflow-wrap:anywhere`/最大高度内滚规则（COPY:64/91/92 未提）。
- **最小修正**：保留完整覆盖对象（不截断），给动作确认句/只读块/差异/计数容器统一换行或最大高度内滚；G0-15/390 de/ru 实测截图（未验前按发布边界「截图或明示未验」）。

#### L10（上轮 L10；基本原样）modeOn null 的「也可以先打开选择模型核对名单」
- **实锤**：v22:147/COPY:50 保留「也可以先打开选择模型核对名单」；保存后提示已改「`已保存。白名单模式配置仍异常，请使用恢复默认后重新配置。`」；但 modeOn null 且名单非空时 `恢复默认` 是「关闭并清空」（v22:149/151、COPY:58），用户把「核对」理解成「配好并保存」会保存成功后又被告知清空重选。
- **最小修正**：改为「也可以先打开选择模型仅查看，不要保存」；或 G0-7 明确 modeOn null+保存合法名单→仍异常→reset 清空的预期。低（只白走一步，非死路）。

#### L11（上轮 L11；原样）主路径未提 curator/condense；「范围」句仍可误读
- **实锤**：COPY:18 子节说明、COPY:38 `当前效果`、COPY:32 `reviewEnabled` hint 都只说自动复核+插件工具写入；curator/condense 只在折叠「更多说明」（COPY:20）与发生时 skip 句披露。`reviewEnabled` hint「关闭后不会自动总结技能或保存记忆」只说自动复核，自动整理仍可在 `reviewEnabled=false` 时改写技能（v22:208-210 矩阵）。「更多说明」465 字未变：on+audited+completed 前台弱轮在 cadence 未到时也会先记 `not-allowed` 诊断，原文「不符合这个范围的会话不会触发，也不会记白名单跳过诊断」说的是「会话」而非「轮次」，可被误读为弱轮不记诊断。
- **最小修正**：主路径补半句「自动整理和手动压缩技能（/evolution condense）里用模型挑选或改写的步骤，也只用名单内模型」；`reviewEnabled` hint 加「（自动整理另由整理设置控制）」；范围句可选改「未审计会话、非前台会话、自动复核停用的轮次不记白名单跳过诊断」，G0-14 加「cadence 未到但弱轮仍记 not-allowed」。低（事件发生时 skip 句可见，不静默）。

#### L12（上轮 L12；基本原样）G0-11/G0-15 可执行信息仍缺
- **实锤**：v22:231 G0-11 仍只写「自动真实 timer 启用 llmReview」：未写实测方法（`rows/curator.ts:66-71` 60s tick、`config-schema.ts` `curatorIntervalHours` 最小 1h/默认 168h、`service.ts:339-350` 首跑只写基线 `first-run-deferred`——必须 seed `curator.state.lastRunAt` 早于 1h 或注入时钟，否则只测到 first-run/interval skip）；「改 profile 配置」仍无 profile 绝对路径与 `curator.curatorProvider`/`curator.curatorModel` 两键定位（COPY:214 只给键名与默认 `deepseek-official/deepseek-v4-pro`）；condense `skipped` → commands 输出 `ok(condense 专用跳过句)`、`--dry-run` 不输出 content 的映射仍未写进 §3.4/§5/G0-11（只在 COPY:200 一句）；G0-15 仍只有「动态 8 语 key/静态测试/COPY-DECK 对齐」，未列跨 provider 重名、3 合法+2 无效冲突、empty-list×unknown、390 长名单、坏名单修复态 reset、modeOn null×诊断/tool 等快照。
- **最小修正**：G0-11 写清 timer fixture（seed `lastRunAt=now-2h`、interval=1、等 ≥60s 或注入时钟）、profile 绝对路径与两键、condense skip 输出断言；G0-15 列上述快照清单。低（验收可执行性，不改变功能结论；G0 全未跑）。

#### L13（上轮 L13；原样）8 语 key 数仍是约数，未生成清单
- **实锤**：COPY:206/v22:224 仍写新增「约 110–140 条」、以「实现前生成的逐条 key 清单为准并固定计数」；本轮无清单/固定计数。我按 COPY 反引号内 CJK 片段粗估：去重后约 170 条（含片段、按钮、既有 key 与模板），扣除既有/非 key 后新增量级与 110–140 相邻但更可能落在 130–160；区间太宽不能当验收计数。8 语母语/390/暗色/读屏仍未验（COPY:209/214 已写明）。
- **最小修正**：实现前落逐条 key 清单并固定计数，再做 8 语检查；发布不得以「约 110–140」过门。低（发布准备项）。

#### L14（新发现，低）modeOn null 下空草稿保存未定义；`dirty` 页级范围未写死
- **实锤**：v22:160 空草稿拦截只写 `modeOn===true`；「`modeOn===false` 可存空」，未写 `modeOn===null` 且清空合法名单保存的行为（modeOn null+非空→打开面板全取消→保存）。两种实现都说得通：允许→清空名单、mode 仍异常、reset 变「恢复默认（关闭白名单模式）？」仅 set false；禁止→alert「至少保留一个模型；或先关闭白名单模式。」但开关此时隐藏、只能取消/恢复默认。均非死路，但实现会分叉。
- **另**：`reviewModeDraft`（改了运行位置未保存）时页内导航/折叠是否受 dirty 守卫，COPY:112 写「运行位置/折叠仅在 panelOpen dirty 或 busy 时阻止」，而 v22:132/§4 写「卡片折叠/切换、页面内导航受 dirty/busy 守卫」；`dirty` 是否含 `reviewModeDraft` 与 8 字段改动未定义（离页丢草稿已是声明边界，故仅低）。
- **最小修正**：明确「`modeOn!==true` 可存空（含 null）」或「null 也拦并改提示」；定义页级 `dirty = 任一面板/字段/运行位置草稿` 与守卫范围，G0-7 加两例。

---

## 二、上轮 13 组低项追踪（R60 → v22，逐项重新核）

| 上轮 | 状态 | 本轮落点 |
|---|---|---|
| L1 curator run 计数 | **部分（新引入 L1-a/b/c）** | v22:137/224、COPY:197 两行+summaryOf；`{summary}` 口径/commands 取数/skip 判定未钉死 → L1 |
| L2 配置异常 vs 无效 | **部分** | Section/ReviewPage 1a/1b 已修；诊断/tool/curator skip 仍「配置无效/invalid」且声明「同一口径」→ L2 |
| L3a savedValid 集合 | **已修** | v22:149/159「routeKey 集合 sameRouteSet，忽略顺序/重复/引用」+G0-7 |
| L3b refreshing | **部分** | 设计同冻结+G0-7；COPY:101「仅 busy」、隐藏 vs 禁用措辞残留 → L3-b |
| L3c 空草稿 reset 旁注 | **未修** | 仍「先保存或取消…」而保存空草稿被拦 → L3-c |
| L3d COPY:59「无草稿」 | **未修** | 仍「且无草稿」→ L3-d |
| L4a 坏名单括号 | **部分** | 设计 161、COPY:92 有；COPY:91 冲突行仍无 → L4-a |
| L4b 重名消歧 | **部分** | 设计 161 给 `{savedNames}` 加了；COPY:91/165、chips、`{draftOnly}/{savedOnly}` 仍无 → L4-b |
| L5 readError 下一步/英文 | **未修** | 文案原样 → L5 |
| L6 坏 review.last JSON | **方向已补，机制未钉死** | 新文案+lastRunDegraded；产生点/谓词/位置未写 → L6 |
| L7 子节 reset 可访问名 | **未修** | 无 aria-label → L7 |
| L8 empty-list×unknown 模板 | **未修** | 模板仍 `<provider>/<model>` → L8 |
| L9 390 长名单 | **未修** | 仍只有 chips/面板 → L9 |
| L10 modeOn null 先核对 | **未修** | 同句保留（保存后提示已更明确）→ L10 |
| L11 主路径 curator/范围句 | **未修** | COPY:18/32/38、465 字未变 → L11 |
| L12 G0-11 路径/timer、condense 映射、G0-15 | **基本未修** | 仅加「仍不可见→失败/停下」→ L12 |
| L13 8 语 key 计数 | **未修** | 仍「约 110–140」→ L13 |

结论：**1 组完全闭合（L3a），1 组方向基本成立（L3b），其余为部分修复或原样残留**。这些均不改变 v22 主体成立与 `pass-with-nits` 裁决，但「清这些低项」的说法与文本不符，请勿把本表记为已清。

---

## 三、实锤 / 需验证

### 实锤（本轮直接读到）
1. **10 条 skip 句与 465 字「更多说明」**：脚本逐字比对 design v22 ↔ COPY v22：10/10 一致（design 另有 2 处 `…` 简述行，指代同一模板）；465 字一致。read-error 句不含「不在白名单/加入白名单」；route-unreadable 两句均指「配置文件中的整理模型设置（不在设置页）」；无 `NEEDS_LIVE_SESSION`/`NOT_IMPLEMENTED` 被 skip 抢先后（v22:117、COPY:197、§3.4 顺序）。
2. **curator skip 载体**：`report.llm` 加 skipped/code/message；`run().message` 改 skip 句、`lastSummary` 仍由 `run.ts:251` `summaryOf(report)` 生成（计数不依赖模型）；`report()` 在 `service.ts:268-282` 读 artifact；`curator.view` 以 `base.reportRunId` 取 report；ResultCard 现 `Curator.tsx:45-71` 五组、无 message；上次结果现 `:127-131` 只看 `plainCuratorSummary(lastSummary)`；`normalizeCurator`/`normalizeCuratorRun` 现不透传 llm——v22 已把这些列入 Slice 2 改动，方向成立，但 L1-a/b/c 需先定稿。
3. **读/写分类穷举**（rc5 源码 `domain/skills/skill-write-service.ts:51`）：`SKILL_ACTIONS` 14 项 = review/list/inspect（只读 3）+ create/update/patch/delete/write_file/remove_file/restructure/extract/feedback/pin/unpin（写 11）；v22 的 allow `{inspect,list,review}`、其余/未知/缺失为写，与源码一致；feedback/pin/unpin/extract 属写；`memory` 工具无只读动作，记忆读取走视图，故「读记忆视图不拦」成立。
4. **模式开关与三态**：`modeOn` 只看 raw mode===true；on-empty/on-invalid 切换显示开→点击直接 `set mode=false`；非布尔→null 隐藏开关、只经「恢复默认」写 false；空名单阻止开启（`enable` 看 count/invalid/readError，不看 state）；off 可先配名单；`reviewMode=inject` 两处都阻止（开关 alert 不改写、保存运行位置拒绝并清草稿）；手工 inject 如实显示+警告+「改为插件内辅助」；关闭不改运行位置。v22:68/142/147、COPY:27-58/101-110 一致。
5. **reset/空/冻结主路径**：closed 非空/坏名单/modeOn null 可 reset；修复态（panelOpen、invalidCount>0、draft===savedValid）可 reset；仅 `busy/refreshing` 或 `selectionChanged` 禁；空×panelOpen：true→仅关模式、null→仅关模式（不 unset）、false→禁用+`没有可清空的模型。`；非空或 invalidCount>0 或 null 非空→清空+关模式（true/null 先 set false 成功再 unset，两步失败文案分开）；成功后关面板/清草稿/`已选 0`。v22:149-152/159、COPY:54-67 一致（残留 L3/L14 除外）。无死按钮。
6. **inactive / 降级 / 三态**：inactive（SERVICE_UNAVAILABLE 或 unmounted/notFound）不渲染 Section/Note、忽略旧缓存 0/0b、不冻结 8 字段、保存/字段 reset 不弹假 alert；ReviewPage 保持既有不可用态（旧缓存+刷新失败不清空）。active 才 degraded；query 层失败固定「无法读取复核状态，请重试。」；loading/refreshing 加载句；readError>degraded；feedbackDegraded 显示「—」+局部句；reportDegraded 仅 reportRunId 存在且 report null/损坏/抛错；`reportRunId===''` 视无报告；overview degraded→null。v22:72-74/143/163/176、COPY:128-142 一致；L6 产生点除外。
7. **承诺口径与边界**：全篇用「名单外模型尝试通过插件工具改技能或记忆会被拒绝」「模型通过插件工具写入也会被拒绝」，无「模型完全不能改」；更多说明明说文件/shell/run_code/脚本/DB/外部同步旁路、只读/搜索/记忆视图仍计 usage/read-evidence、feedback/pin/unpin 属写、手动复核弱写仍拒、merge/用户非模型动作/待处理事项不管、curator/condense 模型步骤核对负责模型、只跳过模型步骤规则照常。默认关闭、只 aux、空名单阻止开启、不搜索/不全选/不清空全部、白名单在会话回顾卡最下面独立子节（8 字段之后、脚注之前）、不新增第 8 卡/row/模块——均与用户确认一致。off 时 `readWhitelist` 仅 mode 字面 false/undefined 才 off；全键 readError 属 fail-closed；review 行缺失/禁用/未激活→off 随模块关闭（文档边界）。
8. **自动/写门语义**：I2 顺序（audited→非 completed 原 turnEnd→off legacy→非前台静默→readError skip→前台 settings/evaluate）与现网 `service.ts:334-410`（非 completed 不产生新 review plan）一致；off-by-switch 独立走 turnEnd、不记诊断；skip 不调 turnEnd；allow pinned=last；混合/任一路由非法→model-unknown；写门 on-invalid/on-empty/route unknown/not-allowed 全拒、只读放行、off 放行；ALS undefined（非 UNKNOWN）与 UNKNOWN 仅 aux 无 pinned；旧 aux 运行中开模式→UNKNOWN 拒；pinned 随队列保存、切弱模型不换；curator/condense 同 gate、merge-aux 不管；无 llm 先 NEEDS_LIVE_SESSION/NOT_IMPLEMENTED、condense 先 SKILL_NOT_FOUND——核过 v22:26/80-102/192-218 与源码，**成立**。
9. **发布硬门**：v22:234、COPY:212-217：真实提供方（强轮触发+弱轮跳过/写拒，可判定断言）为硬门，拿不到不发布、除非用户明确豁免且发布记录写明豁免范围、mock 不能替代；同版本/同 tag 同时含 host+tools+UI（tag 内容断言）；registry 新装 fresh profile、新版本号、不与 0.78.0 混装、不移动 v0.78.0；三层验收分开（fake 集成/rc5 真机/真实提供方）；rc5 fresh 设置页 baseline 先过；G0-5/7/8/11 结果回写；8 语母语/390/暗色/读屏「截图或明示未验」；桌面端列未验证、未声称；G0-11 默认治理路由 fresh 不可见→停下升版、不假设可点选。**成立**。

### 需验证（实现/G0/真机；本轮不能算已过）
- L1 两行实际 stdout（run/report/skip 的 `llm.status` 判定、paused/interval 不被误拼）、`{summary}` 最终文本与 8 语；`summaryOf` 在 platform 的取数路径是否符合 R01。
- L2 `mode="yes"` 在 Section/ReviewPage/诊断/tool/curator skip 五处的实际文本（若采纳分流，tool 需把 modeOn 带入 detail/模板）。
- L3 `sameRouteSet` 实际实现（顺序/重复/引用）；refreshing 中开关/字段/保存/reset/折叠实际 DOM 与写调用为 0；空草稿 reset 旁注；COPY:59 的实际行为。
- L4 冲突/回读计数实际文本；跨 provider 重名在 chips/只读块/差异的实际表现；面板计数行显示条件。
- L6 坏 `review.last` 实际页面与 `lastRunDegraded` 产生点（含 `[]`/`"x"`/缺键）；L5 8 语/英文模板；L8 空名单×unknown 快照；L9 390 de/ru 长名单；L7 读屏名称。
- G0-11 真实 timer（seed `lastRunAt`/时钟、interval=1、等 ≥60s）、profile 绝对路径与两键、fresh 目录可见性、condense skip/`--dry-run` 输出；G0-7 的 q.review 刷新/降级/失败链路、三 inactive 对照、refreshing、readError/degraded 注入、feedback/report 降级、390 截图；G0-1..15 全部未跑。

---

## 四、文字线框 / 状态表

### 4.1 curator skip 三载体（按 v22 文本 + 源码现状）

| 载体 | 第 1 行/原因+下一步 | 规则计数 | 结论 |
|---|---|---|---|
| 工作台手动 `ResultCard` | 渲染 `result.message`/`llm.message`（现 `Curator.tsx:45-71` 无 message，需改） | 既有五组 stale/归档/待确认/已合并/失败（`:47-64`）保留 | 五组+message 成立；分组计数即规则计数，无需第二行 |
| 工作台「上次结果」/自动 tick | `curator.view.llm.message`（经 `CuratorViewData.llm`）；`normalizeCurator` 透传 | `plainCuratorSummary(lastSummary)`（`run.ts:251` 生成，`^run:` 本地化）；`plainCuratorSummary` 遇 skip message 原样保留 | message+本地化计数成立；分隔/排版未定（低）；reportDegraded 时整句替换 |
| `/evolution curator run` | `run().message`=skip 句（覆盖 `:414` 固定句） | 第 2 行 `不靠模型的规则已照常运行（{summary}）。` | **两行已写，但 `{summary}` 未定稿**：raw `summaryOf` → `run: stale:N archived:N pending:N consolidated:N failed:N`；需改本地化并定 commands 取数（L1-a/b/c） |
| `/evolution curator report` | `report.llm.message`（经 `report()` 读 artifact） | 同上第 2 行；非 skip 仍 `formatResult` JSON | 同上；无报告/损坏走 `reportDegraded`（UI），CLI 现状 `（无）` 未变 |
| `/evolution condense`（含 dry-run） | condense 专用 skip 句；deny 不调模型/不读不写/artifact 不变 | 无确定性规则步骤（不适用两行） | 文案成立；commands 的 `skipped→ok(message)`、dry-run 不输出 content 未钉死（L12） |

### 4.2 Section / ReviewPage 文案优先级（v22:167-176、COPY:128-142）

| 优先级 | 条件 | Section | ReviewPage | 诊断/tool/skip |
|---|---|---|---|---|
| 0 | readError | 隐藏开关/字段/摘要/选择/保存/恢复默认；只 0 句+重试；8 字段禁用 | 只 0 句+重试；不渲染统计/发现/空态 | `模型白名单配置无法读取` / English `configuration could not be read` |
| 0b | degraded（非 readError） | 同 0，只 0b 句+重试 | 同 0 | 不适用（readError 优先；auto settings 错另走 review-settings-error） |
| 1a | `modeOn===null`（非 readError） | 「模式配置异常…」长句+`打开选择模型`+`恢复默认`（隐藏开关） | 「模型白名单模式配置异常：自动复核不会运行，模型通过插件工具写入也会被拒绝」 | **仍「模型白名单配置无效」/`invalid`（未统一，L2）** |
| 1b | on-invalid 且 modeOn true（坏名单） | 「配置无效…可以打开选择模型重新保存，或恢复默认」 | 「模型白名单配置无效：…」 | 「配置无效」/`invalid`，一致 |
| 2 | on-empty | 「已开启，但…为空…」+`打开选择模型` | 「已开启 · 模型白名单为空：…」 | `empty-list`/「模型白名单为空」一致 |
| 3 | enabled=false 且 on/on-empty/on-invalid | 「自动复核已停用；白名单模式仍会拒绝…」 | 「自动复核已停用 · 白名单模式仍会拒绝…」 | 不适用 |
| 4 | on 且 reviewMode inject | 「仅支持插件内辅助…」+「改为插件内辅助」 | 「白名单模式仅支持… · 自动复核不会运行；…仍会被拒绝」 | `requires-aux`/「只支持插件内辅助」 |
| 5 | on 正常 | 「当前效果：仅这 {n} 个…」 | 「自动复核已开启 · 仅白名单模型（{n} 个）」 | — |
| 6 | off（含坏名单中性提示） | 「白名单模式已关闭…」+中性句；摘要带「关闭，暂不生效」 | 现有「自动复核已开启/已停用」，不显示白名单状态 | — |
| query error | 无 fresh 成功且非 refreshing | 隐藏自身开关/字段→固定「无法读取复核状态，请重试。」+重试 | 短路同句；不把旧缓存当实时 | 不适用 |
| loading | 首载/refreshing | 「正在读取白名单状态…」；不显示假开关/旧值；禁开关/字段 | 首载沿用 LoadingBlock；刷新中不整页换白名单句 | 不适用 |
| inactive | SERVICE_UNAVAILABLE/unmounted/notFound | 不渲染 Section/Note、忽略旧缓存 0/0b、不禁用 8 字段、不弹假 alert | 既有不可用态（旧缓存+刷新失败不清空） | 不适用 |

### 4.3 reset / 空保存 × panelOpen（v22:149-152/159；按文本推导，需 G0-7 验证）

| 情形 | 面板 | reset | 动作/提示 |
|---|---|---|---|
| modeOn=true，非空/坏名单 | 关，或开且 draft===savedValid（含修复态） | 可用 | `关闭白名单模式并清空模型白名单？`→先 set false 成功再 unset；失败两步文案分开；成功关面板/清草稿 |
| modeOn=false，非空/坏名单 | 关，或开且无勾选变化 | 可用 | `清空模型白名单？`→仅 unset；成功关面板/`已清空模型白名单。` |
| modeOn=null，非空/坏名单 | 关，或开且无勾选变化 | 可用 | `关闭白名单模式并清空模型白名单？`→set false 成功后 unset；成功后 `已关闭白名单模式并清空模型白名单。` |
| modeOn=null，空（count=0,invalid=0） | 关或开（空草稿） | 可用 | `恢复默认（关闭白名单模式）？`→仅 set false；成功 `已关闭白名单模式。` |
| modeOn=true，空 | 关或开（空草稿） | 可用 | `关闭白名单模式？`（仅关模式，不 unset）；成功后关面板/清草稿；空保存同规则 |
| modeOn=false，空 | 关或开（空草稿） | **禁用** | `没有可清空的模型。`（非死按钮：可关面板/开开关；COPY:59「无草稿」待改） |
| 任意，panelOpen 且 draft 与 savedValid 集合不同 | 开 | **禁用** | `先保存或取消模型选择，再恢复默认。`；modeOn=true 且 draft 空时「先保存」必失败（L3-c，可取消或先关开关） |
| 任意，busy/refreshing | 任意 | **禁用/冻结** | busy：`正在保存，请稍候。`；refreshing：`正在读取白名单状态…`；全部控件无写调用（COPY:101 待改） |
| 任意，degraded/readError/viewStatus=error 且面板已开 | 开 | 冻结 | 冻结勾选/保存/恢复默认/开关/运行位置；只关闭/取消（不写）或重试；旁注「重试会重新读取配置并丢弃未保存的修改。」；成功关面板/丢草稿/「已重新读取配置；未保存的修改已丢弃。」 |
| inactive | — | 不渲染 Section | 既有 8 字段可编辑；保存/字段 reset 不弹白名单假 alert |

### 4.4 用户视角主路径（无死路、无空动作）
- 默认关闭→可先配名单（空不能开）→摘要「已选 N 个 · 白名单模式关闭，暂不生效」→开启校验 readError/invalid/empty/inject→成功「已开启白名单模式。」；on→off 直接关，保留名单与运行位置。
- 坏名单：mode on→警告+打开选择模型/恢复默认（保存规范化合法集）；mode off→中性句，开启时 alert+展开；非布尔→隐藏开关，仅恢复默认写 false；保存名单后仍异常有明确提示。
- 保存：正常→关面板/清草稿/`已保存。`；写失败→`保存失败，请重试。`；写成功回读失败→`保存结果未确认；请刷新状态核对。`+`刷新状态`（不盲重试）；冲突→只读块/差异/`采用最新值`/`保留我的选择`（覆盖前告知全量名单）；不一致→`已确认与当前选择不一致…`；刷新失败→`刷新失败，请重试。`；均无空动作。
- 运行位置：开启中保存 inject 被拒、清草稿回显、alert；手工 inject+白名单→显示+警告+`改为插件内辅助`（成功 `已改为「插件内辅助」。`/失败 `修改失败，请重试。`）；关闭白名单不改运行位置。

---

## 五、替代建议（仅低项，不改 verdict）

1. **先清 L1**（成本最低、收益最高）：第二行用本地化五项计数（不带 `run:`），并写死「由 domain `run()`/`report()` 产出 `summary` 字符串或下沉 shared 的纯函数」+「skip 判定=`llm.status==='skipped'`」；G0-11 断言 run/report/paused 三例。若本轮不改，请至少把 `{summary}` 写成「`plainCuratorSummary` 同款五项计数（本地化）」而不是 raw `summaryOf`。
2. **L2 二选一**：推荐全链路统一「配置无效」（把 1a 的 Section/Page 句改为「模型白名单配置无效（模式值不是布尔）…」并删「同一口径」声明）——零新增数据流；若要保留「模式配置异常」，则 skip/tool 诊断 detail 必须带 `modeOn` 并扩 reasonText/英文模板/curator 句/8 语，工作量明显更大。不要保留现状的假声明。
3. **L3/L4/L14 文本对齐**：COPY:101/59/91/88 与设计对齐；空草稿 reset 旁注改「先取消模型选择，或先关闭白名单模式，再恢复默认」；重名规则升全局；modeOn null 空草稿保存一句定稿。不需要改已确认的 reset 清空口径。
4. **L6 钉死产生点**：service 或 routes 读一次 `review.last` 原文判定 `lastRunDegraded`；谓词 `raw!==null && !plainObject`；不触发 degraded；Review.tsx 在空态/最近记录处显示；G0-12 四例。
5. **L5/L8/L9/L7**：readError 中文补重启/日志/诊断页、英文改「retry once… do not keep retrying」；empty-list 模板统一 `<model or unknown>`；390 容器换行规则；子节 reset `aria-label`。
6. **L10/L11/L12/L13**：modeOn null 文案「仅查看，不要保存」；主路径补 curator/condense 半句 + reviewEnabled hint 注「自动整理另由整理设置控制」；G0-11 写 timer fixture/profile 路径/两键/condense 输出，G0-15 列快照；实现前固定 key 清单与计数。
7. **不要求改**：默认关闭、空名单阻止开启、只 aux、强轮触发/弱轮不触发/混合/未知/非前台静默、写门范围（含只读放行与 usage）、merge 不管、reset 清空口径、白名单位置、无搜索框、外部旁路边界、发布硬门——均确认成立，不要为低项引入新状态/双写/新卡。

---

## 六、仍成立（本轮确认通过的核心项）
- **范围/边界与承诺口径**：v22:30/36/186、COPY:8/20；白名单=自动复核+通过插件工具写入（memory/skill_manage）+curator 的模型挑选/改写；只读/搜索/记忆视图不拦且仍计 usage/read-evidence；feedback/pin/unpin 属写；shell/文件/run_code/脚本/DB/外部同步旁路；merge 不管；不夸大「模型完全不能改」；review 未激活/禁用→off 随模块关闭已写明。
- **默认关闭、空名单阻止开启、只 aux、当前会话（调试）阻止+不自动改写**：v22:68/142/147、COPY:27-58/101-110；开关+多选白名单在会话回顾卡最下面独立子节，无第 8 卡/row/模块；不做搜索框/全选/清空全部/硬上限。
- **强轮触发/弱轮不触发/混合/未知/非前台**：v22:78-88/200-218；routeUnknown 粘性→model-unknown；pinned=last；切模型不换已入队 pinned；旧 aux 无 pinned→UNKNOWN/拒；off 旧 aux 忽略；TOCTOU 重读；非 completed 原 turnEnd、未审计不 observe/claim/deliver、非前台静默、readError 只 completed 前台 skip、off-by-switch 原 turnEnd。
- **写门**：root pre-execute prepend；memory/skill_manage 写拦、只读 {inspect,list,review} 放行（14 action 穷举已核）；未知/空/坏/readError 全拒；5 reason×2 tool 模板无省略号、`action=unknown`、`unknown` 单值、durable info、无用户弹窗/会话注入；不保证模型转述；只读仍计 usage。
- **curator/condense**：10 条 op×reason 逐字一致；无 llm 先 NEEDS_LIVE_SESSION/NOT_IMPLEMENTED；condense 先 SKILL_NOT_FOUND；deny 不调模型/不读不写/artifact 不变；自动真实 timer/手动 run/工作台/condense 过同一 gate；确定性规则照常；`reportDegraded` 区分无报告与读失败；ResultCard/上次结果/两行方向成立（L1 细节除外）；merge-aux 显式 route 只读不写。
- **开关/reset/inactive/降级/局部降级**：见 §三.4-6、§四.1-4；reset 主路径无死按钮；inactive 不冻结 8 字段/忽略旧缓存 0/0b；readError>degraded；query error 固定句；feedback/report/lastRun 各自局部降级不误伤。
- **发布/验收**：见 §三.9；真实模型硬门+豁免记录；同 tag host+tools+UI；registry 新装/新版本/不混 0.78；三层验收；G0-5/7/8/11 回写；8 语/390/暗色/读屏/桌面「未验即明示」；G0-11 默认治理路由不可见→停下升版。

---

## 七、未验证
- 未跑宿主/浏览器/安装/真实模型/截图；G0-1..15 全部未跑；`ReviewPage`/`Section`/`Diagnostics`/`Curator` 的实际 DOM、i18n 8 语、390 de/ru、暗色、读屏均未验。
- `source` 事实（rc5 行为、prepend 顺序、PTC、desktop）未真机；`review.last` 坏 JSON 的实际渲染、lastRunDegraded 产生点、summaryOf 在 platform 的最终形态均需实现后验证。
- 发布准备：key 逐条清单/固定计数、8 语母语审校、fresh profile rc5 真机矩阵、真实提供方证据、G0 结果回写均未做。

---

## 八、必须修清单（按裁决口径）
- **通过闸门（高/中）**：**无**。v22 可判 `pass-with-nits`。
- **实现 Slice 1/2 前必须先定稿（否则会走样/返工，均低但建议本轮清）**：
  1. `{summary}` 用本地化五项计数（非 raw `summaryOf`）；commands 的取数路径不违「platform 不 import domain」；skip 判定=`llm.status==='skipped'`（L1）。
  2. 非布尔口径二选一并删掉「诊断/tool reason 同一口径」的假声明，或补 detail/模板分流（L2）。
  3. `lastRunDegraded` 的产生点、谓词、渲染位置写死（L6）。
  4. COPY 与设计对齐四处：COPY:91 计数括号（L4-a）、COPY:101 busy/refreshing（L3-b）、COPY:59 无草稿（L3-d）、COPY:88/92 面板计数行（L4-c）；空草稿 reset 旁注（L3-c）。
- **可随实现/发布前清（低）**：L4-b 重名全局、L5 readError 下一步/英文、L7 aria、L8 empty-list 模板、L9 390 容器、L10 措辞、L11 主路径、L12 G0-11/15、L13 key 清单、L14 modeOn null 空保存/页级 dirty。

---

*评审者：wl21-r63-product（全新独立上下文）。只写本文件。*
