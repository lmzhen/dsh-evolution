# R90 · 产品 / 语义 / 发布 / UX 独立复核（v31）

- 评审者：`wl30-r90-product`（全新上下文、只读；未实现、未跑宿主/浏览器/安装/真机，未改任何其它文件）。
- 对象：`MODEL-WHITELIST-DESIGN.v31.md`（实测 sha256 `4585480a…120d66`，与送审一致）+ `COPY-DECK.md`（实测 sha256 `8fe11831…1b2dd`，与送审一致）。
- 方法：① 实测哈希；② 读 v30→v31 差异（`git diff --no-index --stat`：12 行增 / 11 行删；仅标题/历史/状态、`:100` header 归一、`:101` 已归一 lastUsed、`:137`、`:224`、`:231` G0-11、`:239-240` 文档尾、评审归档；另 `COPY-DECK.md` 无 v30 冻结副本可 diff，按 v31 全文核）；③ 通读 v31 + COPY v31；④ 回源码核对现网锚点（`Curator.tsx`、`hooks.tsx`、`core/commands.ts`、`models/commands.ts`、`ui/primitives/index.tsx`、`styles/{base,pages,extra}.css.ts`、`domain/curator/service.ts`、`platform/{commands,curator-model,routes}.ts`、`client/i18n/catalog/errors.ts`、`Review.tsx`）。读过 `round-29/R87-product.md` 仅作历史索引，下文每条均以 v31/COPY/源码重新核过，不引用未亲自核对的他人结论。
- 证据等级：**实锤**＝v31/COPY 文本或源码可直接验证；**推演**＝按源码静态执行顺序推导（未运行）；**需验证**＝真机/G0 才能定。

## Verdict

**`pass-with-nits`** —— 高 **0**，中 **0**，低 **12**（含 1 项既有缺陷、1 项观察项）。

没有高/中产品阻塞。v31 对 R86 产品可见项的修复（单源通知、在途重叠；390 `.evo-text` 规则）经源码静态核对成立；R86 的 header 归一属协议/架构透镜，本报告未独立核 rc5 源码，只确认设计/COPY 自洽。**“低项已清”不成立**：对照 R87 低项，v31 实际闭合的是 L1（单源通知）、L8（文档尾版本）、L12①（“八类断言”计数现恰好 8 项）；L2–L7、L9–L12 多数仍在 v31/COPY 原文可复现（见 §3）。这些均为文案、模板占位、验收口径、缺 key/8 语成品与观察项，不构成高/中阻塞；按裁决规则给 **pass-with-nits**，不是 `pass`（低项确实残留，且有几项值得实现同批收口），也不是 `changes-required`。

## 1. 高 / 中清单

### 高阻塞：无

### 中阻塞：无

**为什么残留项不升级为中**（逐项权衡，避免“低项堆成中”）：

- 主路径未提 curator/condense（L1）：效果是**跳过**（fail-safe），且工作台“上次结果”、ResultCard、CLI 输出、诊断页四处可见，折叠“更多说明”写明；不是静默取消，不破坏数据，不夸大承诺。
- empty-list skill_manage 占位不一（L2）：主句“whitelist is empty; select at least one; do not retry”仍完整可行动；仅末尾 `model=` 可能不自洽，属文案/快照精度。
- 390 COPY 仍写中文末段（L4）：G0-11/G0-15 已按 locale（zh `失败 0` / de `Fehlgeschlagen 0` / ru `Ошибок 0`）写死，实际验收以更具体者为准；是 COPY 与验收不同步，不是真机结论错误。
- Section off key、findings=0 范围、上次结果 skip 前缀条件（L5/L6/L8）：均是“实现前一句话钉死”的精度问题，不改变机制/数据/边界。
- 立即整理接线措辞（L9）：G0-11 的“非绿/role/在途重叠仍为 info”断言会在实现走偏时直接失败；设计同时写明 outcome 返回 info、hooks 不改。属措辞歧义，不属未决架构。

## 2. 实锤：v31 新修项核验（源码级）

### 2.1 单源通知（R86 中项 / R87 L1）——成立（静态推演；真机未跑）

| 核对点 | v31/COPY 契约 | 现网源码事实（本轮亲读） | 结论 |
|---|---|---|---|
| 删局部 notice / `??` 优先级 | v31:137、v31:224、COPY:200：删 `Curator.tsx` 局部 notice state 与 `notice ?? commands.notice`；渲染只读 `commands.notice` | 现网 `Curator.tsx:99` 局部 `useState`、`:124` `notice ?? (commands.notice === null ? null : {tone: error ? 'error' : 'ok', …})`（**info 被折成 ok**）；`core/commands.ts:6-7,24-26` 已有 `NoticeTone='ok'\|'error'\|'info'`、`setNotice/clearNotice`；`hooks.tsx:141` 暴露 | **改法对准根因**；`CommandsHandle` 确有 setNotice，无需改 hooks 接口 |
| 三态透传 + `hooks.tsx` 不改 | v31:137、COPY:199-200：error→danger、info→`.evo-notice.info` 中性/`role=status`、ok→`.evo-notice.ok` | `hooks.tsx:76-79,119-125`：neutral→`noticeTone ?? 'info'`；ok→`noticeTone ?? 'ok'`（`:124`）；`showNotice` 接受三态；`models/commands.ts:31-44` 可返回 `{status:'ok', noticeTone:'info', noticeKey:'已跳过模型步骤（白名单）'}`；`Curator.tsx:136` 现网只写 `danger`/`ok` 两态、`role` 只在 error/else 两分 | **成立**：hooks 三态已具备；只需改 `Curator.tsx:136` 与动作写入口；`.evo-notice` 基类已中性（`extra.css.ts:137-140`/`pages.css.ts:69-72`），`.evo-notice.info` 为显式中性 modifier |
| 已落定旧 ok→skip→info | 入口后 `commands.run` 每次 perform 开头 `setNotice(null)`；skip 由 outcome 写 info | `hooks.tsx:88-89` perform 开始清 notice；`:124` 写 info；`:137-139` 命令串行排队 | **成立**：旧 ok 被 perform 开头清掉，最终只留 info |
| 在途重叠（延迟 Promise） | v31:231 G0-11：暂停/不再整理/恢复整理延迟 Promise 未落定时点立即整理 skip→两者落定后 banner 仍为最新 info 中性（旧 ok 不覆盖，单源） | `hooks.tsx:137-139`：`next = queue.current.then(perform, perform)`；B（立即整理）排队在 A（暂停）之后。A 的 `perform` 内 `await onSuccess` 先于 `nextA` 落定；A 的页面 `await commands.run` 续体与 P_A 的 `.then` 均先于 B 的 `perform` 执行；B 开始 `setNotice(null)`→skip→info。因此 A 的 ok 即使写在 await 之后也发生在 B 之前 | **推演成立**（非真机）：单源 + 既有队列即保证“后发起的立即整理最终覆盖”；前提是立即整理自身不在 onSuccess 另写 ok（见 L9） |
| 正常成功仍 ok 绿 | v31:231 G0-11“同前置正常成功仍 ok 绿” | `curatorRunDef` ran/failed=0 → `{status:'ok', noticeTone:'ok', noticeKey:'本次整理已完成。'}`；hooks `:124` → ok | **成立** |
| 不吞 failed>0 | v31:137、COPY:199：顺序 `r.skipped`→`failed>0`→`llm?.status==='skipped'` | `models/commands.ts:36-44` 现网即此顺序（现网已先判 `r.skipped`，后 `failed>0`，再 ok）；v31 仅把 ok 改成按 llm skipped 返回 info | **成立**：failed>0 仍走既有 partial/error（danger），不被 skip 覆盖；ResultCard 仍展示 skip 句+失败组 |
| ResultCard / 上次结果刷新 | onSuccess `patchUi({runResult})`；skip invalidate `all-data`；上次结果 `{本地化 skip 句} · {plainCuratorSummary}` | 现网 `Curator.tsx:112` onSuccess `patchUi`；`hooks.tsx:126-132` 按 outcome.invalidate `all-data` 失效并刷新；`Curator.tsx:131` 上次结果 `wide:true,text:true` | **成立（推演）**：skip 返回 status ok → onSuccess 必调 → ResultCard 出；all-data 刷新 → 上次结果重取 |
| `.evo-notice.info`/role=status | v31:137/224、COPY:199-200 | `Curator.tsx:136` 现网 role error→alert 否则 status；新三态同理 | **成立**；CSS 落点未钉（L11） |

**单源通知关键源码锚点**：`Curator.tsx:73-91,99,112,124,136`；`hooks.tsx:76-79,88-89,119-125,137-141`；`core/commands.ts:6-7,24-26`；`models/commands.ts:31-44`；`extra.css.ts:137-140`；`pages.css.ts:69-72`。

### 2.2 390 / locale / `.evo-text`——规则与 locale 末段成立；COPY 同步仍差半步

| 核对点 | 事实（源码） | 结论 |
|---|---|---|
| `.evo-stat .evo-v.evo-text` 选择器 | `pages.css.ts:58` 已有 `.evo-stat .evo-v.evo-text { font-size…; white-space:normal; text-align:right; line-height:1.35 }`；`extra.css.ts:122`（容器查询内）`.evo-stat .evo-v { flex:0 0 auto }`（0,2,0）；新规则 `.evo-stat .evo-v.evo-text`（0,3,0）压过 flex，且只命中 text 值 | **成立** |
| `上次结果` 是 `.evo-stat` 直接子级 `.evo-v.evo-text` | `ui/primitives/index.tsx:84-104`：`text:true`→`evo-v evo-text`；`stacked` 未设→非 stacked 分支，`<span className={valueCls}>` 直接是 `.evo-stat` 子级，不经 `.evo-stat-top`；`Curator.tsx:131` `{key:'lastResult', wide:true, text:true}` | **实锤**：设计对 DOM 的描述正确 |
| 390 整行宽 | `extra.css.ts:181-186` `@container evo-main (max-width:460px) { .evo-stat { flex-basis:100% } .evo-stat.is-wide { flex-basis:100% } }`；`.evo-text` 可换行 → 不会出现 64px 窄列 | **成立（推演）**；真机 scrollWidth 未测 |
| 非 text 数字对齐不变 | 新规则只带 `.evo-text`；`StatRow` 仅 `text:true` 时加该类；`.evo-stat .evo-v` 的 `flex:0 0 auto`/右对齐对数字仍生效 | **成立** |
| locale 末段实际文本 | `errors.ts:61-62`：de `… · Fehlgeschlagen {failed}`、ru `… · Ошибок {failed}`、zh `… · 失败 {failed}`（工作台摘要用 `curator.ts:83` 的 `t('过期 {stale} · … · 失败 {failed}')`，无“个”） | G0-11/G0-15 的 zh/de/ru 末段写对了 |
| COPY 同步 | COPY:200 仍写“长 skip+五项（de/ru）末段 `失败 0` 完整可见”；v31:224 同句（“工作台真实 `失败 0`，无‘个’…含 de/ru 长词”）；G0-7（v31:231）仍只“390 末段可见/scrollWidth” | **未同步**（低，L4）：de/ru 不会出现 `失败 0`；G0-7 缺 locale 与非 text 对齐回归 |

### 2.3 低项核对（v31 文本 vs COPY vs 源码）

| R87 低项 | v31 状态 | 本轮独立依据 |
|---|---|---|
| L1 双源/在途 | **已闭合（设计层）** | §2.1；单源+队列；G0-11 三例已写 |
| L2 empty-list 模板 | **未改（仍矛盾）** | COPY:172 写“模板统一 `model=<model or unknown>`；整值 `unknown`”，但 COPY:174 skill_manage 仍 `model=<provider>/<model>`；v31:101 自己写“5 reason × 2 tool…model 或 unknown”；`evaluateToolGate`（v31:101）先判 `on-empty` 再判 route，故 **empty-list×未知模型真实可达**；COPY:181 仍只“逐 reason×tool”，G0 无 empty-list×known/unknown 快照 |
| L3 更多说明用户词 | **未改** | COPY:20/v31:186（555 字符两文件全等，脚本比对 True）仍含“自动整理（自动 tick、…）”“`/evolution curator nominate` 与 `--deep`/`learn`”“反馈、置顶/取消置顶属于写操作，同样受白名单限制” |
| L4 主路径 curator/condense | **未改** | COPY:18 子节说明、COPY:28 开关 hint、COPY:38“当前效果”均只说自动复核+插件工具写入；curator/condense 只在折叠“更多说明”与 skip 呈现 |
| L5 findings=0 范围 | **未钉死** | COPY:144/v31:231 仍“findings=0 替换空态句、findings>0 统计下 role=status”；源码 `Review.tsx:52-58` 空态是 glyph+`h3`+`p`（`lastRunPresent` 决定两句），未说只换 `h3` 并保留 `p` |
| L6 待批 8 语成品 | **未给** | COPY:200/208 仍只列 key；`errors.ts:61-62` 有整句 8 语（de `Ausstehend`、ru `Ожидают` 可参考），但独立 key `待批` 与五组标签的成品/母语审未落 |
| L7 Section off key | **未改** | v31:175 仍“Section `白名单模式已关闭`（坏条目中性提示）”；COPY 只有完整坏条目句（COPY:52）与开关值 `已关闭`（COPY:27），无独立 key；COPY:136 又写 ReviewPage off“不显示白名单状态” |
| L8 文档尾版本 | **已修** | v31:239 “COPY-DECK v31”、v31:240 “v31 待第三十轮” |
| L9 390/COPY 同步 | **未改** | 见 §2.2 末两行；G0-7 仍缺 locale/非 text 对齐（G0-11/15 已有） |
| L10 上次结果 skip 前缀条件 | **未字面写** | v31:137、COPY:199-200 仍只写 `{本地化 skip 句} · {plainCuratorSummary}`；“无计数仅 skip 句”有，但**未写“仅 `llm.status==='skipped'` 时前置”**；正常 ran 运行实现若套模板会误显“模型步骤已跳过（白名单限制）” |
| L11 运行记录绿色“正常” | **未记录（观察）** | 现网 `service.ts:401-402`（`runStatus:'succeeded'` 无条件）+ `Curator.tsx:18`（succeeded→`正常` tone ok）；skip 轮仍是绿色“正常”pill；v31 G0-11/COPY 未注明；属运行级状态（确定性规则确实成功），非 toast/“已完成”，与旧 `unavailable` 行为一致 |
| L12 文案/维护 | **部分** | ① “八类断言”现恰好 8 项（toast/非绿/role/ResultCard/上次结果/无完成句/failed 优先/paused），**已闭合**；② `.evo-notice.info` 落 `extra` 还是 `pages` 未钉（v31:224 两文件并列）；③ `envelope.report` 用于 `curator run` 时实为 `value.report`（v31:137、COPY:199）；④ skip 契约在 COPY:199/200 与 v31:137/224 重复两遍；⑤ auto skip not-allowed plain 居中双冒号+重复列模型（v31:182）；⑥ route-unreadable 偏技术但属高级兜底，可接受 |

### 2.4 发布 / 边界 / 文案一致——成立项

| 核对点 | 证据 | 结论 |
|---|---|---|
| COPY v31 配对 | COPY:1 “v31 配套”；v31:6、239 “COPY-DECK v31”；哈希实测匹配 | **实锤成立** |
| 更多说明逐字一致 | v31:186 与 COPY:20 抽取反引号段比对：equal True，555/555 字符 | **实锤成立**（范围与 I6/§3.4 一致：自动 tick/手动 run/工作台/condense 门控；merge、用户动作、nominate/--deep/learn 模型步骤不门控——`platform/commands.ts:238-245,304` 证实 nominate 走 jobs.runNominate，不走 curator model gate） |
| 10 条 op×reason | v31:118-127 与 COPY:188-198：10 条逐条存在且关键句等值（脚本核对）；read-error 无“不在白名单/加入白名单”；route-unreadable 只指治理路由配置 | **实锤成立** |
| route-unreadable 仅读抛错、默认回落 | 现网 `platform/curator-model.ts`：provider/model 缺/非字符串→`deepseek-official`/`deepseek-v4-pro` 默认回落（每键独立）；v31:115 真值表 on→try readGovernanceRoute，throw→deny route-unreadable；缺/空/非字符串不算 throw | **成立**：`route-unreadable` 仅 ports 层读抛错可达；按现网缺键不抛，默认回落真实 |
| 发布硬门 | v31:234：真实提供方证据为发布硬门，拿不到不发布，除非用户明确豁免且发布记录写明豁免范围，不能用 mock 代替；三层证据分开；COPY:218 同 | **成立且不夸大** |
| 同 tag host+UI / registry 新装 / 新版本 / 不混 0.78 | v31:234；COPY:216：同版本同 tag 同时含 host+tools+UI（tag 内容断言）；registry 新装 fresh profile；新版本号（0.78.0 之后）；不移动 v0.78.0 | **成立** |
| 三层验收 / G0 回写 / profile 路径 / 真实 timer | v31:234 三层验收（fake 集成/rc5 真机宿主/至少一次真实提供方）+ G0-5/7/8/11 回写；v31:231 G0-11 “自动真实 timer 启用 llmReview、手动 run、工作台 curator.run、condense、dry-run”；COPY:219 默认治理路由 fresh 目录不可见时的 profile 配置路径与“仍不可见→G0-11 不通过/停下升版” | **成立** |
| 桌面不声称 | v31:43、239；COPY:219 未验证清单含桌面端 | **成立**：没有把桌面列入已验/承诺 |
| 承诺口径 | COPY:8“名单外模型尝试通过插件工具改技能或记忆会被拒绝”；COPY:52 关闭时中性；未出现“完全不能改”绝对句；工具拒绝“不保证模型转述”（COPY:182） | **成立**：不夸大 |
| 明确边界 | 文件/shell/脚本/run_code/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式不半途终止；diagnostics 不持久；390/8 语/暗色/读屏未验（v31:36,43,239；COPY:182,219） | **成立**：外部边界写明，不再当阻塞 |

## 3. 低清单（不阻塞；建议实现同批/发布前收口）

| ID | 位置 | 实锤 / 问题 | 最小修正 | 级别 / 验证 |
|---|---|---|---|---|
| **L1 主路径未提 curator/condense** | COPY:18,28,38；v31:186 | 子节说明/开关 hint/“当前效果”只说自动复核+插件工具写；自动整理/压缩技能被 skip 只在折叠“更多说明”、上次结果/ResultCard/CLI/诊断出现。非静默、fail-safe，故低 | 在“当前效果”或子节说明补半句：“自动整理和手动压缩技能里用模型挑选或改写的步骤，也只用名单内的模型；不在名单只跳过该模型步骤。”8 语同步 | 低；文本实锤 |
| **L2 empty-list 模板仍不一致** | COPY:172-174 vs v31:101；COPY:181 | 声明“模板统一 `model=<model or unknown>`”，skill_manage 行仍 `model=<provider>/<model>`；empty-list×未知模型可达（先判 empty 再判 route），机械展开有 `unknown/unknown` 风险；not-allowed memory 用 `<model or unknown>`（恒定已知）也不一致；无 empty-list×known/unknown 快照要求 | §5 开头一次写死：route 已知→`<provider>/<model>`，未知→整值 `unknown`；10 模板末尾统一 `model=<model or unknown>`；G0/COPY:181 加 empty-list×known/unknown（memory+skill_manage）与 config-invalid/read-error×unknown 快照 | 低（模型可见错误仍可行动）；文本实锤 |
| **L3 更多说明用户词/主语** | COPY:20；v31:186 | “自动 tick”是内部术语（COPY:3 豁免表未含）；“不在名单只跳过该模型步骤”缺“的/逗号”，读感拗；“反馈、置顶/取消置顶属于写操作，同样受白名单限制”未限定“模型通过插件工具”，与同段“用户操作不受影响”易读成矛盾；“`--deep`/`learn`”非完整命令 | 改“自动整理（后台定时整理、手动整理 `/evolution curator run`、工作台立即整理）”；“`/evolution curator nominate`、`/evolution review --deep`、`/evolution learn` 的模型步骤不在本门控范围”；“模型通过插件工具提交的反馈、置顶/取消置顶属于写操作…”；“不在名单的，只跳过该模型步骤” | 低；文本实锤 |
| **L4 390 COPY 固定中文末段 + G0-7 缺项** | COPY:200；v31:224；v31:231 G0-7 | de/ru 实际末段是 `Fehlgeschlagen 0`/`Ошибок 0`（`errors.ts:61-62`），COPY:200 仍写 de/ru 末段 `失败 0`；v31:224 同句；G0-7 仍只“390 末段可见/scrollWidth”，缺 locale 与非 text `.evo-v` 对齐回归（G0-11/15 已有） | COPY:200、v31:224 改“该语言实际渲染末段（zh `失败 0` / de `Fehlgeschlagen 0` / ru `Ошибок 0`）”；G0-7 补 locale 末段 + 非 text `.evo-v` 保持 `flex:0 0 auto`/右对齐回归 | 低；文本+源码实锤；真机未验 |
| **L5 Section off key 悬空** | v31:175 vs COPY:27,52,136 | v31:175 写 Section `白名单模式已关闭`（坏条目中性提示）；COPY 无独立 key `白名单模式已关闭`，只有坏条目完整句（COPY:52）与开关值 `已关闭`；COPY:136 又写 off 不显示白名单状态 | v31:175 改为“Section 用 COPY:52 完整句（坏条目）；正常 off 只显示开关值 `已关闭`/摘要 `已选 N 个 · 白名单模式关闭，暂不生效`”，不另造 key；或正式新增 key 并补 8 语与静态清单 | 低；文本实锤 |
| **L6 findings=0 范围未钉死** | COPY:144；v31:231 G0-12；源码 `Review.tsx:52-58` | 现网空态是 glyph+`h3`+`p`（h3 两句按 `lastRunPresent`；p 两句含引导）；COPY 未说只换 h3 还是整块、p/glyph 是否保留、findings=0 失败句是否 `role=status` | 写死：`findings=0 && lastRunDegraded` 时仅 `h3` 换为“上次复核结果读取失败，暂时无法显示。”，保留 `p`（或指定 p 文案）与 glyph；`role=status`；G0-12 断言旧空态两句不出现、p 仍在、`上次复核` 仍 `—` | 低；文本+源码实锤 |
| **L7 `待批`/五组标签 8 语成品未给** | COPY:200,208；G0-15 | 只列 key；“待批”可参考 `errors.ts:61-62` 现有整句（de `Ausstehend`、ru `Ожидают`），但独立 key 与五组标签（`合并` 在 de 是否用名词而非 `Zusammenführen` 动词）无成品、无母语确认 | 实现前落 `待批` 独立 key 8 语成品与五组标签表，排母语审（或明确标为发布前未验，不声称已审） | 低；需母语验证 |
| **L8 上次结果 skip 前缀条件未字面写** | v31:137；COPY:199-200 | 只写 `{本地化 skip 句} · {plainCuratorSummary}` 与“无计数仅 skip 句”，未写“仅当 `view.llm?.status==='skipped'` 时前置”；正常 ran/unavailable 运行若机械套模板会误显“模型步骤已跳过（白名单限制）”；G0-11 未断言正常成功的上次结果无 skip 句 | 写：`skipText = view.llm?.status==='skipped' ? localizeSkip(view.llm) : null`；`lastResult = reportDegraded ? 失败句 : [skipText, counts].filter(Boolean).join(' · ')`（counts 缺失只显 skipText，不拼 `—`）；G0-11 加“正常成功/仅 unavailable 的上次结果无 skip 句；skip+无计数只显 skip 句” | 低（一句话钉死）；文本实锤 |
| **L9 单源接线措辞 / 既有 ok:false 绿失败** | v31:137、224；COPY:200；`Curator.tsx:74-91`、`hooks.tsx:119-125`、`domain/curator/service.ts:224-258` | ①“暂停/不再整理/恢复整理/立即整理统一写 `commands.setNotice`”易被读成立即整理也要在页面写 notice；实际立即整理 notice 必须只来自 outcome（hooks `:124`），页面一写 ok 就会把 skip 涂绿（G0-11 会抓，但应写明）；②现网既有：pause `r.ok===false` 时页面写 `tone:'ok'` 的“未能切换自动整理的状态，请稍后重试。”（绿字），suppress/unsuppress 在 `data.ok===false`（如非法技能名）仍写成功句“不再整理「X」。”——与“三态 error→danger”不符 | 写明“暂停/不再整理/恢复整理在动作里写 `commands.setNotice`；立即整理页面不另写 notice，由 outcome→hooks 写 commands.notice”；顺手把页面动作 `r.ok===false` 映射 `tone:'error'`（suppress/unsuppress 仅在 `r.ok!==false` 写成功句），并加 G0-11 一例“暂停 ack ok:false → danger 中性/失败句，非绿成功”；此项为既有缺陷，不归因 v31，但同一批改这些行时最省 | 低（既有+措辞）；源码实锤 |
| **L10 运行记录 skip 轮绿色“正常”（观察）** | `service.ts:401-402`、`Curator.tsx:18`、`:159-160`；v31:231、COPY:199-200 | skip 轮仍以 `status:'succeeded'` 收尾，运行记录 pill“正常”tone ok；不是 toast/“本次整理已完成。”；是运行级（确定性规则成功），旧 `unavailable` 同样；skip 已由上次结果/ResultCard 表达 | 不改 run status 语义；在 G0-11/COPY:200 注一句“运行记录 `正常` 为运行级状态；无绿色误报的断言范围＝banner/notice 与 ResultCard（不把运行记录 pill 当失败）”；若用户要求整页无绿，再另立需求 | 低（观察）；源码实锤 |
| **L11 CSS 落点 / 契约重复** | v31:224、COPY:199-200 | `.evo-notice.info` 落 `extra.css.ts` 还是 `pages.css.ts` 未钉（两文件都有 `.evo-notice` 基类）；skip 契约在 COPY:199/200、v31:137/224 重复两遍，后续改一处易漂 | 钉一处（建议 `extra.css.ts`，与 `.evo-stat` 390 规则同文件；或说明两处都注入时只改一处并加注释）；COPY 留一处规范源、另一处引用 | 低；维护性 |
| **L12 `envelope.report` 命名 / plain 双冒号** | v31:137,182；COPY:199 | ① `curator run` 返回的是 run 结果（`value.report`），`curator report` 才是 `{report}` envelope；两处统一写 `envelope.report`，实现易照字面取错；② auto skip not-allowed plain：`自动复核已跳过：本轮使用了名单外的模型：X。（本轮模型：X, Y）` 双冒号且重复列模型 | 改 `reportLike.report` / 分开写；plain 可改“本轮使用了名单外的模型：X（本轮模型：X, Y）。”或去掉外层重复；仅在纯函数/测试里调措辞，不改 DTO | 低；文本实锤 |

## 4. 状态表与文字线框

### 4.1 “立即整理”通知与结果（v31 契约 + 现网源码静态推演；真机未跑）

| 场景 | 命令/结果事实 | banner（单源 `commands.notice`） | ResultCard | 上次结果 | 备注 |
|---|---|---|---|---|---|
| 干净页面；白名单 on；强轮/名单内；`llmReview` 开；`failed=[]` | gate allow→nominate ran；`llm.status='ran'`；outcome ok | `ok`/“本次整理已完成。”→`.evo-notice.ok` 绿，`role=status` | 五组；不显 skip 句 | 计数摘要，无 skip 前缀（L8 需钉死） | 正常成功仍 ok 绿 |
| 暂停/不再整理/恢复整理**已落定**（旧 ok）→立即整理 skip | 旧 ok 在 `commands.notice`；点立即整理→perform 开头 `setNotice(null)`；run 忽略 paused 门（`ignoreGates`）；gate deny→`llm.status='skipped'`；`failed=[]` | `info`/“已跳过模型步骤（白名单）”→`.evo-notice.info` 中性，`role=status`；**无绿色“已完成”**，旧“已暂停自动整理”不盖住 | 显本地化 skip 句（按 op/reason/route 10 key）+五组 | 刷新为 `{本地化 skip 句} · {plainCuratorSummary}` | 顺序路径成立 |
| 暂停/不再整理/恢复整理**未落定**（延迟 Promise）时点立即整理→skip | 队列先 A 后 B（`hooks:137-139`）；A 落定→页面写 ok→B perform 清 notice→skip 写 info | 最终 `info` 中性；A 的 ok 不覆盖（单源 + 队列；见 §2.1） | 同上一行 | 同上一行 | **推演成立**；需 G0-11 真机延迟 Promise 断言 |
| skip 且 `failed>0` | `r.skipped` 无；`failed>0` 先于 llm skip → `{status:'partial', noticeTone:'error', noticeKey:'本次整理部分完成…'}` | `danger`/部分完成句，`role=alert`；不吞 failed | 显 skip 句 + 失败组 | 刷新为 skip 句·摘要（含失败 N） | 不吞 failed>0 |
| 既有顶层 `r.skipped`（冷却等；非白名单） | outcome neutral/info；onSuccess 不调；`runResult` 不更新 | `info`；不变 | 保持上次 | 刷新（invalidate null → 由 view 决定） | 既有行为不变 |
| 正常成功但 `llm.status='unavailable'` | 旧降级路径；`failed=[]` | ok 绿“本次整理已完成。” | 不显 skip 句（非 skip） | 计数摘要，**不显 skip 兜底句**（L8） | 非 skip |
| 页面动作 ack `ok:false`（既有失败路径） | pause 三次 STALE 后 `{ok:false}`；suppress 非法名 `{ok:false}`；hooks 视传输 ok → onSuccess | 现网：pause 绿 ok “未能切换…”；suppress/unsuppress 写绿成功句（**既有缺陷**） | 不变 | 不变 | L9；建议映射 error→danger |

### 4.2 390 文字线框（`上次结果` 卡；按现网 CSS 推演）

```
┌──────────────────────────────────────────────┐  ← .evo-stat.is-wide；容器 ≤460 时 flex-basis:100%
│ 上次结果                                      │  ← .evo-k（nowrap）
│ 自动整理已跳过模型挑选：负责挑选的模型（…     │  ← .evo-v.evo-text：flex:1 1 auto; min-width:0;
│ …）不在白名单。 · 过期 0 · 归档 0 · 待批 0 ·   │     overflow-wrap:anywhere; word-break:break-word;
│ 合并 0 · 失败 0                                │     text-align:right；可多行
└──────────────────────────────────────────────┘
zh 末段 = `失败 0`；de 末段 = `Fehlgeschlagen 0`；ru 末段 = `Ошибок 0`
（非 text 数字 .evo-v 仍 flex:0 0 auto / 右对齐，不受新规则影响）
```

需真机验证：390（含 compact 布局）下 `scrollWidth<=clientWidth`、各 locale 末段完整可见、非 text 数字对齐不变、`待批`/de `Zusammenführen` 排版与母语自然度。

### 4.3 Section off 态（L5 的期望表，供实现对齐；当前 COPY 缺独立 key）

| 条件 | 开关值 | 摘要 | 提示 |
|---|---|---|---|
| off + 名单合法非空 | `已关闭` | `已选 {n} 个 · 白名单模式关闭，暂不生效` | 无（唯“当前效果”不生效；若需一句则须新增 key+8 语） |
| off + `invalidCount>0` | `已关闭` | 有坏条目 | `白名单模式已关闭。模型白名单配置无效，开启前请打开选择模型重新保存。`（COPY:52，中性） |
| off + 空 | `已关闭` | `未选择模型` | 无（恢复默认禁用+`没有可清空的模型。`） |
| on/on-empty/on-invalid | `已开启` | … | v31:167-175 优先级 1/2/5/6 |

## 5. 替代建议（不扩已确认范围）

1. **模板占位一次写死**（L2）：在 COPY §5 开头写“route 已知→`<provider>/<model>`，未知→整值 `unknown`；`model=<model or unknown>` 是唯一占位写法”，10 条模板末尾统一；比逐条改写 `<provider>/<model or unknown>` 更少分叉。G0 加 4 个快照：empty-list×{known,unknown}×{memory,skill_manage}。
2. **主路径半句**（L1）：在“当前效果”句尾加“自动整理与手动压缩技能里用模型挑选或改写的步骤同样只认名单内模型，不在名单只跳过该模型步骤。”仅此一句，不把折叠内容搬上主路径。
3. **单源通知接线钉死**（L9）：写成“暂停/不再整理/恢复整理：`commands.setNotice({tone, text})`；立即整理：不写 notice，由 `curatorRunDef.outcome` → hooks 写 `commands.notice`；`Curator.tsx` 只读 `commands.notice` 渲染”。同时把 `ok:false` 的失败 ack 改成 `tone:'error'`。
4. **390 验收合并**（L4）：把 G0-7 的 390 条目直接改成“同 G0-11 locale 末段（zh/de/ru）+ 非 text `.evo-v` 对齐回归 + scrollWidth”，与 G0-11/15 共用同一断言表，避免三处各写一半。
5. **上次结果表达式**（L8）：照 §3 L8 的两行伪码写进 v31:137；`reportDegraded` 优先、`skipText` 仅 skipped、counts 缺失只显 skipText。
6. **文档口径**（L10/L11）：G0-11 注“运行记录 `正常` 为运行级状态，不在无绿色误报断言范围；banner/ResultCard 才是模型步骤结果”；`.evo-notice.info` 钉在 `extra.css.ts`（与 390 规则同文件），COPY 留规范源一处。

## 6. 仍成立（本轮独立核过）

- **单源通知设计**：删局部 notice/`??` 优先级、三态透传、`hooks.tsx` 不改、`.evo-notice.info` 中性/role=status、立即整理 info、failed>0 优先、ResultCard/上次结果刷新链：与现网 `hooks.tsx`/`Curator.tsx`/`commands.ts` 对得上（§2.1），在途重叠在既有队列下静态推演成立。
- **390 选择器与 DOM**：`.evo-stat .evo-v.evo-text`（0,3,0）压过 `extra.css:122`（0,2,0），只作用于 text；`上次结果` 是 `.evo-stat` 直接子级 `.evo-v.evo-text`；容器 ≤460 整行；数字不受影响（实锤+推演）。
- **locale 末段事实**：zh/de/ru 实际末段如 G0-11/15 所写（`errors.ts:61-62`）。
- **10 条 op×reason 文案**：design/COPY 逐条存在且关键句一致；read-error 不含“加入白名单”；route-unreadable 仅治理路由读抛错（缺/空走默认回落，现网 `curator-model.ts` 实锤）；nominate 命令走 job、不经 curator model gate（`platform/commands.ts:238-245,304` 实锤）。
- **“更多说明”逐字一致**（555/555）与范围口径：merge、非模型用户动作、待确认事项、nominate/--deep/learn 模型步骤不门控；自动 tick/手动 run/工作台/condense 门控；只读/搜索不拦并计 usage/read-evidence。
- **承诺口径与外部边界**：只写“尝试通过插件工具改技能或记忆会被拒绝”；关闭中性与坏名单不谎称已开启；文件/shell/脚本/外部同步旁路、review 未激活→off、旧 aux 运行中不半途终止、诊断不持久、桌面/8 语/390/暗色/读屏未验均写明。
- **发布门**：真实模型发布硬门（不发布除非用户明确豁免并记录、不得 mock）；同 tag host+tools+UI；registry 新装 fresh profile/新版本/不混 0.78；三层验收；G0-5/7/8/11 回写；G0-11 真实 timer 与 profile 配置路径；默认治理路由不可见→G0-11 不通过/停下升版。
- **文档尾版本**：v31:239/240、COPY:1 一致；v31 哈希与送审一致（实锤）。
- **用户确认项**：空列表阻止开启（COPY:107）、不做搜索框（COPY:74/§2.3）、当前会话（调试）阻止+提示不自动改写（COPY:108/110/§2.5）、白名单子节在 review 卡 8 字段之后（COPY:15）、只允许插件内辅助、弱模型只读/搜索与 usage/read-evidence：均在设计/COPY 可核。

## 7. 未验证 / 需验证

1. 全部 G0-1..15 未真机；本报告为文本+源码静态核对，未跑宿主/浏览器/安装。单源通知三例（已落定旧 ok、在途延迟 Promise、正常成功仍 ok）、ResultCard/上次结果刷新、`failed>0` 优先、paused 不误判：需 G0-11 真机 DOM/延迟 Promise 断言。
2. 390 下 de/ru 长 skip 句 + 五项的实际换行、末段可见、scrollWidth、非 text 数字对齐：需真机截图；`待批`/五组标签、10 条 op×reason 的 8 语母语自然度未审（L7）。
3. `reportDegraded`、`viewStatus`、readError/degraded、`lastRunDegraded` findings=0/`>0`、overview degraded→null 等属故障注入项，未跑；`findings=0` 的 h3/p 范围待 v31 钉死（L6）。
4. G0-11 真实 timer 自动 tick、默认治理路由 fresh 目录可见性/profile 路径、condense 真机、`curator run`/`report` skip 两行：未跑。
5. rc5 `EpochHeader.config`/`requestHeader()`/`session.header.origin`/`isJobChildSession` 形状及 prepend 注册顺序：本报告未独立读 rc5 源码（属协议/架构透镜），只核 v31/COPY 自洽与 evolution 源码锚点。
6. 运行记录 skip 轮绿色“正常”的真机呈现与用户接受度：未跑；按观察项处理（L10）。

## 8. 必须修清单

**高/中必须修：无。** 按裁决规则，v31 达到 `pass-with-nits`（无高/中阻塞），可进入下一轮/实现；实现前仍须过 §5 G0 与 Slice 3 发布门。

**低项（不阻塞；建议同批/发布前，按优先级）：**

1. **L2**（先修）：empty-list skill_manage 模板统一 `model=<model or unknown>`；COPY:172-174/181 加 empty-list×known/unknown 快照要求。
2. **L4**：COPY:200、v31:224 改 locale 实际末段；G0-7 补 locale 与非 text 对齐回归。
3. **L5**：v31:175 改引用 COPY:52/开关值，不另造 key（或补 key+8 语）。
4. **L6**：COPY:144 写死只换 `h3`、保留 `p`、`role=status`；G0-12 对应断言。
5. **L8**：v31:137/COPY:199-200 补“仅 `llm.status==='skipped'` 前置”；G0-11 加正常成功无 skip 句。
6. **L9**：单源接线写明“立即整理页面不另写 notice”；同批把 `ok:false` 失败 ack 改 error 语气（既有）。
7. **L1/L3**：主路径补 curator/condense 半句；“更多说明”去 `自动 tick`、补主语/命令全名、顺句。
8. **L7/L10/L11/L12**：8 语成品与母语审、运行记录“正常”注记、CSS 落点钉一文件、`reportLike.report` 命名与 plain 句顺。

**总评**：v31 的两项实质修复（单源通知、390 文本规则）方向正确且在源码上站得住；但“清低项”只完成一小部分，残留均为不阻塞的文案/模板/验收口径/观察项，不改变产品语义与发布边界。可 `pass-with-nits` 进入下一轮；建议实现同批先收 L2/L4/L5/L6/L8/L9，避免把文案漂移带进代码与 8 语。
