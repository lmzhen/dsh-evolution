# R72 · 产品 / 语义 / 发布 / UX 独立评审（v25）

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v25.md`（sha256 `b35f3663b4243c19f1e6b650b0a46d530e141f5529eba498c33c5d94e19f46ae`，已核）+ `COPY-DECK.md`（sha256 `4004393ff6824ccc4f0cfbe031352696f97956ed5a36bd1c326ea8d6bfa94be6`，已核）。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；rc5 源码 `D:\dsh\_lab\rc5-source`。只读审查；未改其他文件、未实现、未跑单测/G0、未启动宿主/浏览器/安装/截图。
- 透镜：产品 / 语义 / 发布 / UX。协议、账本、预算、prepend/ALS 等由本轮协议/架构评审另评；本报告只对**我亲自读到的两稿文字与源码**下结论，不引用他人未核结论。
- 方法：两稿逐节读、脚本对账（10 条 op×reason、`更多说明` 465 字、catalog 键集合）、关键源码核对（`Curator.tsx`、`client/models/curator.ts`、`commands.ts`、`service.ts`、`run.ts`、`routes.ts`、`Review.tsx`、`review.ts`、CSS、catalog）。

## 0. 裁决

**`pass-with-nits`**：**无高阻塞、无中阻塞**；存在若干**低严重度/文案一致性/验收补强**项（L1–L15），不阻塞进入实现与后续 G0，但其中 L1/L2/L3 是前轮点名且本轮仍未闭合的低项，建议随实现同批清掉，不应再宣称“低项已清”。

判断依据：

1. 上一轮唯一中阻塞（工作台 8 语本地化与母稿相反）**已闭合**：`COPY:197/198` 与 `v25:137` 现在同向——工作台不直出中文 `llm.message`，按 `llm.op/reason/route` 走 10 条 `t()`；`llm.message` 仅 CLI/report/诊断 fallback。`COPY:198` 已整条改写；`COPY:197` 的旧括号已删。
2. 上轮点名的 `COPY:91`、`COPY:92`（计数括号、`m=合法模型数−3`）、`COPY:101`（`busy/refreshing`）、`v25:72` wire 内层 `lastRunDegraded`、`待批` 独立 key 均已修；`COPY:92` 的重名消歧、`COPY:144` 的“非空→非 null”、`COPY:112` 的冻结条件、`空保存` 命名、390 CSS、empty-list×unknown 仍未全清（均为低，见 §2）。
3. 用户确认范围与硬边界在 v25 中完整保留、未见新承诺；发布硬门不夸大。本轮**未发现新的高/中产品语义矛盾**。

> 结论只针对 v25 两稿；所有“成立/未清”均以我重新读到的文字与源码为准。若协议/架构评审另有高/中，则按各自门处理，本报告不代判。

## 1. 高 / 中清单

- **高：无。**
- **中：无。**
- 说明：`COPY:112`（冻结条件）与 `v25:142/149/151/160` 相反，但设计正文与 `COPY:54/101`、G0-7 均为正确侧；它属于**汇总表残留旧条件**，影响实现者注意力的程度低于“两份文档互相打架的主路径”（上轮 M1 已修），且正确行为在正文与 G0-7 有明文。故列低（L1），不升中。若实行“母稿任何行为表不得与设计相反”的零容忍，可在实现前顺手改掉，仍不改变本裁决。

## 2. 低 / 非阻塞清单

| 编号 | 位置 | 实锤 / 问题 | 最小修正 |
|---|---|---|---|
| L1 | `COPY:112`；对照 `v25:142/149`、`COPY:54/101` | 上轮 L3 未全清。`COPY:112` 仍写：off→on 仅在 `panelOpen 且（selectionChanged/坏名单 draft/busy）` 阻止（漏 `refreshing`、`reviewModeDraft`）；`reset 仅 busy 或 selectionChanged 禁`（漏 `refreshing`）；`运行位置/折叠仅在 panelOpen dirty 或 busy 时阻止`（漏 `refreshing`）。与 `v25:142`（off→on `dirty/busy/refreshing/reviewModeDraft`）、`v25:149`（`refreshing` 与 busy 同冻结，含 on→off/reset）、`COPY:54`（`refreshing/busy` 冻结 reset）、`COPY:101`（on→off 仅 busy/refreshing 阻止）相反。G0-7 已写“refreshing 冻结”，实现有正确侧可依 | `COPY:112` 三处改成与 v25 同字：off→on `dirty/busy/refreshing/reviewModeDraft`；reset `busy/refreshing/selectionChanged`；运行位置/折叠 `panelOpen dirty/busy/refreshing`。若怕再漂移，表内改为“见 v25:142/149/151”引用 |
| L2 | `v25:152`；`COPY:54` | 上轮 L4 未清。标题/表项仍叫“**空保存**（count=0 && invalidCount=0）”，但其正文是 `modeOn=true→关闭白名单模式？`（仅关模式）。同一状态（modeOn=true、空名单、面板开空草稿）点**保存**在 `v25:160`、`COPY:57/111` 是**拦截** `至少保留一个模型；或先关闭白名单模式。`、不调 mutate。`COPY:57` 已写“点保存仍走空草稿拦截…两条路径不混”，故不是无解矛盾；但标题字面仍会让人把“保存”读成“关闭确认” | `v25:152` 标题改“**空名单恢复/关闭**”，首句加“保存空草稿只走拦截句（见 v25:160）；空名单点恢复默认才走本段”；`COPY:54` 的“空保存×panelOpen”改“空名单×panelOpen（点恢复默认）”。G0-7 已列 reset 六条/空×三模式，建议再点明“点保存/点恢复默认”两条断言（不是新机制） |
| L3 | `v25:137`、`v25:225`、`COPY:35/197/198`；CSS 现状 | 上轮 L9 未清。两稿只有“390 换行/390 wrap 样式 `extra.css.ts`/`pages.css.ts`”的验收语，**没有写死换行规则**，G0-11 也无 `scrollWidth<=clientWidth` 断言。实读 CSS：`styles/extra.css.ts` `.evo-stat-top { flex-wrap: nowrap }`、`.evo-stat .evo-v { flex: 0 0 auto }`；`styles/pages.css.ts` `.evo-stat .evo-v.evo-text { white-space: normal; text-align: right }` 无 `min-width:0/overflow-wrap:anywhere`。现 `Curator.tsx:127-131` 的“上次结果”正是 `StatRow` 的 `wide:true,text:true` 单值；新单行 = 完整 skip 句（not-allowed 约 60+ 字，含 `provider/model`）+ ` · ` + 五项计数，390/de/ru 下比现状长数倍，长 `provider/model` 无断点可能溢出或被 `.evo-view-pad{overflow-x:hidden}` 裁切，五项计数/重试不可见 | 写明：`.evo-stat.is-wide` 的 `.evo-v.evo-text` 加 `min-width:0; overflow-wrap:anywhere; word-break:break-word`（必要时给其父 `.evo-stat-top` 同加 `min-width:0`、`.evo-stat.is-wide` 允许收缩）；样式文件列进文件清单；G0-11 增加 390 下“上次结果=skip 句+五项”的 `scrollWidth<=clientWidth` 且计数可见断言。若坚持“低/未验”，至少别写“390 已保证” |
| L4 | `COPY:144`；`v25:231` | 上轮 L6 只修了设计侧：`v25:231` 已写“`lastRaw` **非 null** 且非有效 lastRun（`[]`/`"x"`/空串/`{}`/坏 JSON）”，但母稿 `COPY:144` 仍是“**lastRaw 非空**且非有效 lastRun（…空串…）”。“空串”放在“非空”的例子里自相矛盾；若按“非空”实现会漏 `''`，落回“还没有复核记录”假空态。另 `v25:231` 写“六例断言”，而同一句列了无 raw、`''`、`[]`/`"x"`、坏 JSON、`{}`/非数 `at`、有效、无 raw 共七类（R69 表为七行） | `COPY:144` 改 `lastRaw !== null（含空串）`，并写“`parseJsonObject(raw)===null` 或对象无数字 `at`→降级”；`v25:231` “六例”改“七例/逐例”，G0-12 覆盖无 raw、空串、数组、标量、坏 JSON、`{}`/非数 `at`、有效对象 |
| L5 | `COPY:165/172-174`；`v25:101` | 上轮 L10 未清。empty-list 两条模板仍 `(tool=memory, model=<provider>/<model>)` / `(tool=skill_manage, action=<action>, model=<provider>/<model>)`，靠表头“（model 可填实际或 unknown）”与 `COPY:165`“model 未知时写 `unknown`”推断；后两句未写“整值写 `unknown`，不写 `unknown/unknown`”。`v25:101` 也只写“model 或 unknown”。empty-list 判定在路由判定之前（`v25:101`：on-empty→empty-list），读不到模型时确会同时出现 | empty-list 两行统一成 `model=<provider>/<model or unknown>`（与 config-invalid/read-error 同形），并在 §5 表头注明“模型未知时整个 `model=` 值写 `unknown`，不写 `unknown/unknown`”；G0-11/G0-15 加 empty-list×unknown 两条快照 |
| L6 | `COPY:142`；`v25:128` | 上轮 L11 未清。`COPY:142` 仍写 `report()` 返回“null/损坏/抛错”降级；`v25:128` 只定义 null/抛错。现状 `report()` 对缺 artifact/kind 不符/缺 content/JSON 解析失败返回 null；**合法 JSON 但形状坏（`{}`、`llm:"x"`、缺 `llm`）会返回非 null 信封**，若按“损坏”另行猜，容易把“合法但无 llm”误报 `reportDegraded`，压掉仍可读的 `lastSummary` 计数 | `COPY:142` 与 `v25:128` 对齐：“`report()` 返回 null（缺 artifact/内容/解析失败）或抛错→降级；合法 JSON 但缺/坏 `llm`→按无 `llm` 正常显示 `lastSummary` 计数，不误报”；G0-11 加该例 |
| L7 | `v25:137`；`COPY:197` | “`plainCuratorSummary` 先 `first-run-deferred`→t、再 `countsOfSummary`→既有 t 串，**否则原串回退（不显示裸 token）**”内部自相矛盾：原串回退就是把未知串原样显示；“不显示裸 token”没有判定条件。好在“上次结果”另有“无计数仅 skip 句”，所以 skip 行不会拼未知串；但非 skip 行、未知 `lastSummary`（手改/未来旧值/`dry-run:garbage` 之外格式）仍可能显示裸 token。`countsOfSummary` 对 `pun:` 等未知返回 null | 写死回退：`undefined/''`→`—`；未知/不可解析串→`—`（或本地化“上次整理结果无法识别”），**不把原串拼进 8 语行**；若确有旧版人类可读串需保留，列出白名单并说明其来源。G0-11 加 `lastSummary='paused'`/`'dry-run:weird'`×skip 与非 skip 两例 |
| L8 | `COPY:18/28/32/38/39`；`v25:136/186` | 上轮 L14 未清。主路径（子节说明、开关 hint、`reviewEnabled` hint、当前效果）仍不提“自动整理/手动压缩技能里用模型的步骤也只看名单内模型”；`reviewEnabled` hint 仍写“关闭后不会自动总结技能或保存记忆”。`reviewEnabled=false` 时 `curator.llmReview` 仍可运行模型挑选（治理模型在名单时），条目会自动归档/合并；只在折叠“更多说明”里说清。`reviewEnabled` 与 `自动整理` 是两套设置，容易让用户以为关掉自动复核=不再有自动整理模型步骤 | 主路径加半句（不重写整段）：开关 hint 或“当前效果”for on+enabled+aux 补“自动整理和手动压缩技能里用模型的步骤也只用名单内模型”；`reviewEnabled` hint 补“（自动整理另由整理设置控制）”。不改机制 |
| L9 | `COPY:20`；`v25:186`；对照 `v25:30/136/213` | 上轮 L20 未清。更多说明“工作台、自动整理和手动整理（包括手动压缩技能 /evolution condense）里**凡是用模型挑选或改写的步骤**，都会核对负责挑选或改写的模型，不在名单只跳过该模型步骤”略宽：`/evolution curator nominate` job 也用模型挑选，但 `v25:30` 明确“nominate job prompt 只读、job child 工具面 G0-8”，`v25:213` 手动 review/learn/`--deep` 自动门控不拦；它们并非都过 gate。用户可能以为 nominate/`--deep` 被跳 | 将更多说明限定为“自动整理（自动 tick / 手动整理 run / 工作台立即整理）和手动压缩技能 /evolution condense 里用模型挑选或改写的步骤”；对只读的提名 job、`--deep`、learn 另说“只读不改技能/记忆；其中通过插件工具写入仍会被拒” |
| L10 | `v25:175`；`COPY:36/51/52`；catalog 现状 | 上轮 L15 未清。`v25:175` 写“Section `白名单模式已关闭`（坏条目中性提示）”，但 `COPY` 无此独立 key（只有摘要“已选 {n} 个 · 白名单模式关闭，暂不生效”、开关值“已关闭”、坏名单句 `白名单模式已关闭。模型白名单配置无效…`）。实现者可能自造 `t('白名单模式已关闭')` 而无 8 语 key，或与开关值/摘要重复 | 二选一：① Section off 只用“开关值 `已关闭` + 摘要条 + 既有 hint”并改 v25:175 措辞；② 把 `白名单模式已关闭` 补进 COPY §2.2 作为独立 key（8 语）并注明只在何种 off 态显示。推荐① |
| L11 | `v25:137`；`COPY:137/197`；对照 R69 L19 | skipped 但报告/载荷缺 `op`/`reason`（旧值/手改/损坏，非正常路径）的兜底仍未写。`t()` 靠 `op/reason/route` 拼 key，缺字段可能显示空句或回退中文 `llm.message`；`route` 缺失时 not-allowed 用 `unknown` 也未写 | 写死：`llm.status==='skipped'` 但 `op/reason` 缺失/未知→不渲染 `llm.message`，显示通用本地化句（如“本次整理模型步骤已跳过；详情见技术详情”）或仅五组；`route` 缺失→`unknown`；G0-11 加该例 |
| L12 | `COPY:144`；`v25:224/231`；`Review.tsx:52-58` | 上轮 L17 未清：坏 last + findings=0 时“替换空态句”未写死是只替换标题 `h3`，还是连同副句一起换。现空态是 `h3`（还没有复核记录/这次复核没有需要关注的问题）+ `p`（输入 /evolution review…/需要留意的发现…）。若整块替换，会丢掉“如何立即复核”的引导；若只换 `h3`，副句在“上次复核结果读取失败”时略不搭但可接受 | 二选一并写进 COPY/v25：推荐只把 `h3` 换成 `上次复核结果读取失败，暂时无法显示。`，副句保留（或换成“可以稍后刷新，或输入 /evolution review 立即复核。”）；G0-12 DOM 断言不含“还没有复核记录/这次复核没有需要关注的问题”，且仍含可行动引导 |
| L13 | `v25:231` G0-11/G0-12/G0-15；`COPY:217`；`v25:217` | 上轮 L13 部分未清：① G0-11 只写“自动真实 timer 启用 llmReview”，未写首跑只写 `first-run-deferred` 基线（`service.ts:339-350`），要验证“自动 tick 走到 #nominate/gate”必须 seed `curator.state.lastRunAt` 早于 interval 或注入时钟；否则测试首 tick 不触发 gate，容易误判通过；② profile 路径只有“改 profile 配置”，无绝对路径；`curatorProvider/curatorModel` 两键已写；③ G0-15 仍只有一句，未列重名、3 合法+2 无效冲突、empty-list×unknown、390 长名单、坏名单修复态 reset、modeOn null×诊断/tool 快照清单；④ G0-12 已单列但未列入发布回写清单（`v25:234` 只有 G0-5/7/8/11） | G0-11 写“seed `curator.state.lastRunAt` 早于 interval（或注入时钟）；首跑 `first-run-deferred` 不算自动复核证据”；把 profile 配置文件绝对路径（或“由 G0-5 实测产出后写回 runbook”）与两键写清；G0-15 列出快照项；发布回写补 G0-12。均为验证计划补强，不改产品行为 |
| L14 | `v25:236/259/43`；`COPY:239`（如有） | 上轮 L23 未清：`## 6. 仍需注意/未验证（v13）` 标题仍 v13；§7 末行仍“本文件 v17 = 第十五轮全部阻塞修复稿”；§1.4 末“发布门槛 §1.4”指向空处（实际在 §5 Slice 3/COPY §8）。不影响实现，但“v25 冻结稿”带旧版号伤可信度 | 升版时顺手改：§6 去 `(v13)`；末行改“本文件 v25…第二十四轮见 REVIEW-ROUND-24.md”；§1.4 改“发布门槛见 §5 Slice 3 与 COPY-DECK §8” |
| L15 | `v25:137`；catalog `pages.ts` 的 `合并` 8 语值 | 产品语义小注：五组统一用 `t('合并')`，catalog 里已有独立 `合并` 键，但其 8 语是 **merged / マージ済み / consolidadas / fusionnées / zusammengeführt / объединено / consolidadas**，与旧 `已合并` 同为过去分词。中文“合并”确实比“已合并”更中性（`consolidated` 含待批合并），但 en/de/ru 等仍读作“已合并”，语义收益只到中文；若保持与既有摘要词表一致，可接受，不应在发布说明里宣称 8 语都改为中性词 | 可接受现状（与 `plainCuratorSummary` 既有词一致）；若要在 8 语落实“可能待批”的语义，另立新 key（如 en `Merges`/de `Zusammenführungen`）并同步摘要/ResultCard，不混用旧 `合并`。不阻塞 |

### 附：本轮新核到的“已修/成立”项（非低项）

- **`待批` 独立 key 确需新增，方向正确**：实读 `client/i18n/catalog/pages.ts`（KEYS 826 项）与 `errors.ts`：独立 `过期`/`归档`/`失败`/`合并`/`待确认`/`已合并` 存在，**独立 `待批` 不存在**（只有 ` · 待批 ` 复合碎片、`合并待批`、`待批提案`；`errors.ts:61` 仅在整句 key 里）。`待确认`/`已合并` 仍被 `Curator.tsx:50-51`、`Merge.tsx:218`、`models/skills.ts:90` 使用；新词表保留其给其他页、ResultCard 改 `t('待批')`/`t('合并')` 合理。`COPY:206` 已把 `待批` 列入新增 key 清单。
- **工作台数据链措辞已收紧**：`v25:137` 写明 `run().llm` 与 `report.llm` 同构、`route` 为 `provider/model` 字符串、`normalizeCuratorRun` 保留嵌套 `llm`、非 skip 的 `curator run` 仍 `formatResult(value)` 输出 message、`curator report` 非 skip 仍 JSON envelope。
- **10 条 op×reason 与更多说明**：脚本逐条比对，`v25:119-127` 与 `COPY:187-196` **10/10 逐字一致**；`v25:186` 与 `COPY:20` 465 字逐字一致（含手工对齐 `route-unreadable` 两项）。
- **`readError` 下一步/英文 do not retry**：`COPY:44/46` 有重试+检查配置；`COPY:167-180` 10 条工具模板均含 `[PROTECTED]`、双语固定路径、tool/action/model 后缀、`do not retry.`；empty-list 的 unknown 写法见 L5。
- **非布尔 Section/Page vs 诊断/tool**：`v25:170`、`COPY:130-131` 用 `模式配置异常`；`v25:101/179`、`COPY:155-157` 诊断/tool 仍 `config-invalid`/`配置无效`；不再声称同句，成立。
- **`route-unreadable` 仅读抛错（默认回落保留）**：`v25:115`+`v25:224`：缺/空/非字符串→默认 `deepseek-official/deepseek-v4-pro`；仅 config 读取抛错→route-unreadable；off 不读 route；on-empty/on-invalid 不读 route；成立（协议由另评复核）。
- **`lastRunDegraded` 内层/两态/`上次复核` —/不入白名单降级**：`v25:72` wire 已含内层 `lastRunDegraded?: true`；`v25:224/231`、`COPY:144` 定义为 `lastRaw` 非 null 且非有效 lastRun 才置；findings=0 替换空态句、findings>0 统计下 `role=status` 提示；`上次复核` 仍 `—`；与白名单 0/0b 正交。口径细节见 L4/L12。
- **readError/degraded/error/loading/inactive**：0 优先于 0b；query error 固定句不走 0/0b、不把旧缓存当实时；inactive 不渲染 Section/不冻结 8 字段/不弹假 alert；ReviewPage 首载沿用 LoadingBlock、刷新中不整页换白名单句；`feedbackDegraded`/`reportDegraded` 局部；方向自洽（S 级由协议/架构另评）。
- **发布硬门/边界**：`v25:234`、`COPY:214-217`：真实提供方证据为发布硬门、拿不到不发布除非用户明确豁免且记录范围、mock 不可替代；同 tag 同时含 host+tools+UI；registry 新装 fresh profile、新版本号、不与 0.78.0 混装、不移动 v0.78.0；三层验收（fake/rc5 真机/真实模型）分开；G0-5/7/8/11 回写；桌面端/8 语母语/390/800/暗色/读屏明示未验；文件/shell/外部同步旁路、review 未激活→off、旧 aux 不半途终止、只读/搜索仍记 usage/read-evidence、feedback/pin/unpin 属写、merge 不管——均保留，未夸大。

## 3. 文字线框 / 状态表（按 v25:137/COPY:197/198 推导；需 G0-11 实渲染）

### 3.1 工作台 8 语本地化（唯一渲染源）

```
自动整理 · 立即整理（手动 run）
ResultCard（llm.status==='skipped'）：
  本次整理结果
  {t(key by llm.op+llm.reason, {route: llm.route})}     ← 10 条 key 之一；如 nominate not-allowed：
                                                           负责挑选的模型（provider/model）不在白名单。可把…后重试。
  过期 · N   归档 · N   待批 · N   合并 · N   失败 · N   ← t('过期')/t('归档')/t('待批')/t('合并')/t('失败')；已合并→合并
  技术详情（原始 result JSON）
非 skip：不显示 message（不出现“完成：stale …”中文）；仅五组。

工作台「上次结果」（自动 tick 后 / 刷新后）：
  单行 = {本地化 skip 句} · {plainCuratorSummary(t,lastSummary)}
  例：负责挑选的模型（provider/model）不在白名单。可把该模型加入白名单或关闭白名单模式后重试。 · 过期 2 · 归档 1 · 待批 2 · 合并 0 · 失败 0
  无计数（countsOfSummary===null，first-run-deferred/undefined/未知）→仅 skip 句；
  非 skip：plainCuratorSummary(t,lastSummary)（run:/dry-run: 解析成五组；旧 0.78 run: 串兼容；first-run-deferred→首次整理稍后开始，无需操作）；
  reportDegraded：只显 上次整理结果读取失败，暂时无法显示。（不显旧计数；不显 skip 句/五组计数）；
  旧/未知串回退见 L7（不得拼裸 token）。
```

```
CLI（中文允许）：
$ /evolution curator report（skip）：
  自动整理已跳过模型挑选：负责挑选的模型（provider/model）不在白名单。可把该模型加入白名单或关闭白名单模式后重试。
  不靠模型的规则已照常运行（过期 2 个、归档 1 个、待批 2 个、合并 0 个、失败 0 个）。
$ /evolution curator run（skip）：同样两行（第 1 行=run().message skip；第 2 行用 run 结果里的 report 计数）。
非 skip：curator run 仍输出 `完成：stale N，归档 N，待批 N，合并 N，失败 N。`（formatResult message，不是 JSON）；
         curator report 仍输出 JSON envelope；均不回归。
$ /evolution condense <name>（skip）：仅 condense 专用一句；不输出改写内容、不写回；--dry-run 同。
```
注：`curatorSummaryText` 第二行为中文 CLI 文案；工作台不得使用该中文句；`llm.message` 不得进入工作台 DOM。`上次结果` 单行在 390 需按 L3 实测换行。

### 3.2 坏 `review.last`（七类）

| `lastRaw` | `lastRun` | `lastRunDegraded` | findings=0 空态 | findings>0 | `上次复核` | 白名单 0/0b |
|---|---|---|---|---|---|---|
| 无记录（null） | null | 不置 | 既有“还没有复核记录。”+引导副句 | — | `—` | 不受影响 |
| `''`（空串） | null | true | 替换为失败句（不显示假空态） | 统计下 `role=status` 失败句，不遮发现 | `—` | 不受影响 |
| `[]` / `"x"` / `123` / `null` 文本 | null | true | 同上 | 同上 | `—` | 不受影响 |
| 坏 JSON | null | true | 同上 | 同上 | `—` | 不受影响 |
| `{}` / `{"at":"x"}` / `{"at":null}` | null | true | 同上 | 同上 | `—` | 不受影响 |
| 有效 `{"at":123,…}` | 原对象 | 不置 | 既有“这次复核没有需要关注的问题。” | — | 时间 | 不受影响 |
| `home.read`/`view()` 抛错 | — | 整 view `degraded:true`（0b） | 0b 句+重试，不显示统计/空态 | — | — | 0b（readError 同真→0） |

- `COPY:144` 的“非空”写法见 L4；空态副句/替换范围见 L12；`G0-12` 写“六例”见 L4。
- `feedbackDegraded` 仅反馈统计 `—`+`反馈数据读取失败，暂时无法显示反馈信息。`，不设整体 degraded；`reportDegraded` 仅 `curator.view` 用于“上次结果”；两者与白名单/坏 last 正交——成立。

### 3.3 冻结 / 开关（实现以 v25 正文为准；COPY:112 需按 L1 对齐）

| 状态 | on→off（已开启点关） | off→on | 保存空草稿（modeOn true） | 恢复默认 | 折叠/运行位置 |
|---|---|---|---|---|---|
| ready 正常 | 允许（dirty 也可；只写 mode=false） | 需 enable.ok、非 inject、非 dirty/busy/refreshing/reviewModeDraft | 拦截 `至少保留一个模型；或先关闭白名单模式。`，不 mutate | 按 §3.5；空名单 true→仅关；off 空→禁用；null 空→仅关 | dirty/busy/refreshing 阻止 |
| busy | 阻止（`正在保存，请稍候。`） | 阻止 | 阻止 | 阻止 | 阻止 |
| refreshing | **阻止**（v25:142/149、COPY:101；COPY:112 漏） | **阻止**（v25:142；COPY:112 漏 refreshing/reviewModeDraft） | 阻止 | **阻止**（v25:149、COPY:54；COPY:112 漏 refreshing） | 阻止（COPY:112 漏 refreshing） |
| readError/degraded/error/loading | 隐藏开关/字段；Section 只错误+重试；既有 8 字段冻结；面板开则冻结/关闭/重试 | 同左 | 同左 | 同左 | 冻结 |
| inactive（SERVICE_UNAVAILABLE/路由未注册/attach-failed） | 不渲染 Section；8 字段可编辑；保存/每字段 reset 不弹假 alert | — | — | — | 既有 |
| modeOn=null | 隐藏开关/字段；仅 `恢复默认` 可写 false；`打开选择模型` 只规范化名单；保存后仍提示异常 | — | 空草稿（若打开面板保存）拦截 | 空→`恢复默认（关闭白名单模式）？`仅 set false；非空/坏→关闭并清空 | dirty/busy/refreshing 阻止 |

空名单 × panelOpen 三模式（`v25:149-152/160`、`COPY:57-59/111`）方向成立；唯“空保存”标题/表项与“保存空草稿拦截”并存，按 L2 改名即可。

## 4. 替代建议（不改已确认范围）

1. **L1/L2 消漂移**：把行为条件在 v25 正文写一次，COPY 表只写“条件见 v25:142/149/151/160”，不再抄简化版；`空名单恢复/关闭` 与 `保存空草稿拦截` 分成两小节标题，标题本身即判据。
2. **L3 390**：不新增组件，只给 `.evo-stat.is-wide .evo-v.evo-text` 加 `min-width:0; overflow-wrap:anywhere; word-break:break-word`，并在 G0-11 用 `scrollWidth<=clientWidth` 断言；截图只作辅证。
3. **L7/L11 兜底**：`plainCuratorSummary` 与 skip 本地化共用一个 `localizeCuratorSkip(t,llm)`；未知/缺字段返回本地化通用句，永不返回 `llm.message` 或裸原串；单测覆盖 unknown/skip 缺失字段。
4. **L8/L9 文案**：主路径只加半句“自动整理和手动压缩里用模型挑选/改写的步骤也只用名单内模型”；更多说明把“凡是用模型挑选或改写”改为“自动整理（自动/手动 run/工作台）与 condense 的模型步骤”，并明说 nominate/`--deep`/learn 只读、其工具写入仍拒。
5. **L13 G0**：G0-11 的自动 tick 用 seed 或注入时钟；把 `first-run-deferred` 单列为“非证据”；G0-15 用一张快照表列出 8 语 key/重名/无效计数/empty×unknown/390/modeOn null；发布回写补 G0-12。
6. **L15 词表**：如坚持 8 语语义提升，新增中性 `合并` key 给 ResultCard/`plainCuratorSummary`/`curatorSummaryText` 共用；否则接受现有 past-participle 并只在中文说明收益。

## 5. 仍成立（我独立核过）

- 用户确认 5 条硬约束、机制一句话（仅前台 completed 轮全部 assistant 路由命中→最后路由 pinned 执行 aux；写门 `memory`/`skill_manage`；curator/condense 过治理门；off 不门控；merge 不管）、I1–I8 与 §3.8 矩阵，在 v25 中自洽；本次未发现产品侧新矛盾。
- 工作台路径：`llm.message` 只给 CLI/report/诊断 fallback；工作台按 `llm.op/reason/route` 本地化；上次结果单行；ResultCard 仅 skip 显本地化句；非 skip 不显 message；五组/摘要统一 `过期/归档/待批/合并/失败`；`待批` 新增 key；`plainCuratorSummary` 先 first-run-deferred、再 counts、否则回退（回退语义见 L7）；非 skip `curator run`=message、`curator report`=JSON envelope。**主路径已闭合**。
- 五项词/`pending`/`consolidated` 语义（待批/合并）与旧摘要 `过期/归档/待批/合并/失败` 一致；`暂停` 不再出现在五组；旧 `待确认`/`已合并` 留给其他页；`待批` 独立 key 确不存在于现 catalog；`合并` 8 语为过去分词（L15）。
- `lastRunDegraded` 内层、`lastRaw !== null` 判据（设计侧）、findings=0/大于 0 两态、`上次复核` 仍 `—`、不设白名单 degraded；`COPY:144` 仍写“非空”（L4）。
- 非布尔 Section/ReviewPage `模式配置异常` vs 诊断/tool `config-invalid`；`route-unreadable` 仅治理路由读抛错、默认回落保留；readError 下一步/英文 do not retry；modeOn null 流程；inactive 不渲染/不冻结/不弹假 alert；query error 固定句+重试；均与所读源码/两稿一致（协议细节由另评复核）。
- 发布硬门、同 tag host+tools+UI、registry 新装 fresh profile/新版本/不混 0.78、三层验收、G0-5/7/8/11 回写、桌面不声称：均成立；未夸大承诺。
- 源码实读：`Curator.tsx:45-53`（旧 `待确认/已合并`）、`:127-131`（`lastResult` 单值 StatRow）、`:139-142`（暂停仅 Curator 既有）；`client/models/curator.ts:70-86`（`CURATOR_SKIP_KEYS`/`plainCuratorSummary` 仅 `^run:`，未知原串回退）；`platform/commands.ts:142-153,304-306`（`formatResult` 优先 message；`curator run` 非 skip 输出 message、`curator report` 当前 JSON）；`domain/curator/service.ts:268-282,334-430`（report 返回 null 条件；run 返回 `message`/`report`/`llm`；非 completed 不能触发新复核）；`domain/curator/run.ts:139-141,198-252`（`summaryOf` 旧串、dry-run 也写 reportRunId）；`platform/routes.ts:377-393`（`curator.view` 现仅 `{status,suppressed}`；`review.view` 现形）；`client/workbench/pages/Review.tsx:39-58`（`上次复核` — 逻辑、空态 h3/p、反馈空态）；`client/models/review.ts:22-28`；`styles/extra.css.ts` `.evo-stat .evo-v { flex: 0 0 auto }` / `.evo-stat-top { flex-wrap: nowrap }`；`styles/pages.css.ts` `.evo-v.evo-text` 仅 `white-space: normal`；`catalog/pages.ts` KEYS 826 项、`errors.ts:61`。以上是低项与“已成立”判断的事实基础。

## 6. 未验证 / 需验证

- 本报告只读：未实现、未跑单测/G0、未启动宿主/浏览器/安装、未截图；页面实际表现均为两稿+源码推演，需 G0-7/G0-11/G0-12/G0-15 实测。
- 8 语未生成逐条 8 语清单、未母语审校；`待批` 8 语待补；`合并` 8 语语义见 L15；中/日以外不得含中文的测试待跑；390/800 de/ru、暗色、读屏未验；L3 溢出需 390 真机 DOM `scrollWidth`。
- 10 条 skip 句在工作台 de/ru 的 DOM 不含中文、无 `[object Object]`、route 缺失/op 缺失兜底需 G0-11；`lastResult` 单行在 390 的换行/五项可见需 G0-11；`curator run`/`report` skip 两行真实 stdout、非 skip 回归需 G0-11。
- `curator.view` 的 report 四态（无 reportRunId/有且 null/有且抛错/合法 JSON 缺 llm）、`feedbackViewOf` 抛错、`lastRunDegraded` 七类 raw、`readError+degraded` 同真、overview degraded→null 需 G0-12/G0-7 实注入。
- G0-11 真实 timer 首跑 `first-run-deferred` 与 seed/时钟；profile 绝对路径与 `curatorProvider/curatorModel` 两键；fresh 目录默认治理路由可见性；`condense` skip `--dry-run` 输出；`curator nominate`/`--deep`/learn 工具面（G0-8）与“更多说明”范围（L9）。
- 真实模型发布硬门未触发；桌面端、rc5 真机全矩阵、registry 新装 fresh profile、同 tag 内容断言均未执行；本报告不对其背书。

## 7. 必须修清单

- **高/中必须修：无。**
- **低项建议随实现同批清（不构成阻塞，但不应再称“低项已清”）**：L1（`COPY:112` 冻结条件）→ L2（`空保存` 改名）→ L3（390 换行规则+断言）→ L4（`COPY:144` 非 null/七例）→ L5（empty-list×unknown）→ L6（reportDegraded 损坏口径）→ L7（`plainCuratorSummary` 未知回退）→ L8/L9（主路径 curator 半句、更多说明范围）→ L10（Section off key）→ L11/L12（skip 缺字段兜底、坏 last 空态范围）→ L13（G0 验证补强）→ L14（版号卫生）→ L15（`合并` 8 语说明）。
- 若下一版只做一件事：改 `COPY:112`（L1）与 `v25:152`/`COPY:54` 标题（L2），把 390 CSS（L3）写死；其余可随实现清。

## 8. 结论

v25 已闭合上一轮唯一中阻塞（工作台 8 语本地化/母稿相反）及多数低项；产品/语义/发布/UX 透镜下**无高/中阻塞**，**`pass-with-nits`**。剩余低项集中在母稿残留旧条件/旧措辞（L1/L2/L4/L5/L6/L10）、390 换行未写死（L3）、`plainCuratorSummary` 未知回退（L7）、主路径/更多说明（L8/L9）、验收补强（L13）与文档卫生（L14）；均不改变已确认范围与机制，不阻塞进入实现，但建议在实现前或 Slice 1 同批清掉，并在下一稿更新版号卫生与“低项已清”的表述。
