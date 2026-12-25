# R76 · 协议/可落地性独立评审（v27）

- 评审对象：`MODEL-WHITELIST-DESIGN.v27.md`（sha256 `3fdecf1d…d5e3`，已核）、`COPY-DECK.md`（sha256 `5d4953f3…ba73`，已核）。
- 源码基线：`D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；rc5 干净源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- 范围：只读；未实现、未跑宿主/浏览器/安装。只落盘本文件。
- **Verdict：`changes-required`**（5 个中严重度阻塞项；无高严重度项）。

## 一、高/中/低清单

### 高

无（纯设计阶段，未发现数据破坏或架构级不可实现项）。

### 中

#### M1（实锤）`reviewModeDraft !== undefined` 与同文布尔定义冲突，off→on 按字面恒被阻止
- 证据：`COPY-DECK.md:119` 与 `MODEL-WHITELIST-DESIGN.v27.md:162` 均定义
  `reviewModeDraft = drafts['reviewMode'] !== undefined && drafts['reviewMode'] !== whitelistView.reviewMode`，结果是 **boolean**（`true`/`false`），永远不可能是 `undefined`。
  但 `COPY-DECK.md:112` 的 off→on 守卫写的是
  `refreshing || busy || reviewModeDraft !== undefined || dirty`。对 boolean 而言该式恒真 → **任何没有草稿的正常用户永久无法开启白名单模式**。
- 影响路径：设置页 · 会话回顾卡 · 白名单开关 off→on。`G0-7` 只列“reviewModeDraft×off→on 均不写”，若实现字面守卫会连“无草稿 off→on 应写”一起挡掉，而现有 G0-7 没有显式写“无草稿 off→on 必须成功写”，容易漏过。
- 根因：同一标识符在 §2.5 是 boolean，在 §2.4 却被当成原始草稿值做 `!== undefined`。
- 最小修正（二选一，全文只留一种）：
  1. 原始值命名 `reviewModeDraft: string | undefined`，仅在 `drafts['reviewMode'] !== whitelistView.reviewMode` 时保留，否则清为 `undefined`；守卫用 `reviewModeDraft !== undefined`；另派 `reviewModeDirty = reviewModeDraft !== undefined` 供提示/恢复按钮；或
  2. 保留 boolean `reviewModeDraft`，守卫改为 `reviewModeDraft === true`（或直接 `reviewModeDraft`）。
  同步 `COPY:112`、`COPY:119`、`DESIGN:142/162`；`G0-7` 增两条：**无运行位置草稿 off→on 成功写**；**有不等值运行位置草稿 off→on 不写**；关闭/等值清草稿后下次可开亦断言。

#### M2（实锤：算术 + 同文两值）platform 预算极值算错，且 routes 净减出现 −19..−24 / −8..−12 两个版本
- 实测基线（本机只读执行 `node packages/scripts/verify-budget.mjs --typescript D:\dsh\_lab\rc5-source\node_modules\typescript`，PASS）：`src.platform=3891/4000`（余 109）、`src.shared=2659/2712`、`src.domain=18928/30000`、`src.rows=1492/1500`、`src.client=8192/10000`、`src.maxFile=598/600`、`fn.ge80=29/30`、`tests.maxSpec=922/1000`、`scripts=7404/8000`；TS 路径存在且实际走 `typescript-ast`（非词法回退）。基线数字与 §2 一致。
- 同文冲突：
  - `DESIGN:110`、`DESIGN:225`：routes 净 `−19..−24`，590→`566–571`（590 非空/605 总行实测成立）。
  - `DESIGN:224`：routes“净 `−8..−12`、≤600”。
- 算术错误：按 §4 逐文件增量 `35–45 + 17–20 + 15–25 + 5–8 + 3–6 + (−5..+8) + 2–4 + (−19..−24)`，**极小值应取 routes 的 −24，极大值应取 routes 的 −19**：
  - 极小 = 35+17+15+5+3−5+2−24 = **+48 → 3939**
  - 极大 = 45+20+25+8+6+8+4−19 = **+97 → 3988**
  - 文中的 +53 是“各文件取最小、routes 取 −19（最大）”；+92 是“各文件取最大、routes 取 −24（最小）”，把 routes 的极值方向弄反了。故 **+53–92 / 3944–3983 / 余 17 均不是可行上下界；真实界为 +48–97 / 3939–3988（余 12）**。
- 若按 `DESIGN:224` 的 routes 仅 −8..−12：增量变为 **+60..+108 → 3951..3999**；此时已超过自设目标 `≤3995`，距硬门 `4000` 仅 1 行，不是文中“≤3995 有富余”的状态。
- 为何是中：platform 只有 109 行余量要放 8 个文件，设计把“>3995 或 >4000”写成减面/DCR 触发条件，却用错误极值宣称余 17；按 −8..−12 版本实际最坏 3999，任何 2 行低估即破硬门。这是硬门输入，不是文案瑕疵。
- 最小修正：
  1. 以源码移动量核准 routes：移出 `feedbackViewOf`（`routes.ts:336-347`，12 行）与 `curator.view` 组装（`routes.ts:377-394`，18 行），替换为调用/导入；在原位保留足够余量。**删掉 `DESIGN:224` 的 `−8..−12`，统一为 −19..−24（或按核准值重算全部总和）**。
  2. 重算并写正确上下界；若仍采用 −19..−24，则写 `+48..+97 → 3939..3988（余 12）`；若要保留“余 17”必须收窄各文件区间或将 routes 下限提高到至少 578 不可行，故应如实改写为余 12，并把目标改为止损线（≤3988/3995），或先批准 ≥5 行减面再冻结。
  3. `G0-10` 仍须实跑 AST+R01（命令已验证有效）；首提交回写真实值，不以预测代替。

#### M3（实锤：规范自相矛盾）`available` 是否含 `streamOf` 在同文两说，rows 包装仅判 `ctx.get('llm')!==undefined`
- 证据：
  - `DESIGN:107`：“`available()` **只探测 llm**（不读 config；rows 包装**每次调用都 `ctx.get('llm')!==undefined`**，惰性，不缓存……）”。
  - `DESIGN:110`、`DESIGN:224`：“available=`llm!==undefined && streamOf(llm)!==undefined`”；`merge-aux`/`rows/merge` 先 `if(!model.available()) return undefined`。
- 现状语义核对：`platform/curator-model.ts:19-21` 当前以 `streamOf(llm)===undefined` 直接返回 `undefined`；`platform/llm-stream.ts:43-47` 的 `streamOf` 仅当对象有函数 `stream` 时返回，否则 `undefined`。`rows/merge.ts:25` 当前 `available` 每次重建端口并判 undefined；`domain/curator/service.ts:288-290` 当前仅在 `model===undefined` 时先报 `NEEDS_LIVE_SESSION`，非流式是在 `complete` 的 try/catch 才降级。
- 若 rows 包装只按 `DESIGN:107` 判 `ctx.get('llm')!==undefined`：一个有 `llm` 但无 `stream()` 的服务会被判 available；于是 on+名单外/名单空会先走 gate 得到 `MODEL_WHITELIST` skip，而不是设计要求的“无 llm/非流式先 `NEEDS_LIVE_SESSION`/`AUX_UNAVAILABLE`、gate 前”；merge 也会进入 review 后以 `{ok:false}` 收尾，而非旧行为“aux 不可用返回 undefined”。这直接违背 `DESIGN:110` 的“不尝试 complete”。
- 定级理由：`G0-11` 已列“无 llm/非流式”测试，测试会抓住，但冻结稿本身没有唯一实现规范；实现者照 107 写即错。
- 最小修正：抽唯一纯函数 `modelAvailable(llm) = llm !== undefined && streamOf(llm) !== undefined`（或 factory 内 `available()` 用同一式），**rows 包装每次调用都重算该式**（不是只判 `ctx.get('llm')!==undefined`，也不缓存端口），`merge-aux`/`rows/merge` 同用；`DESIGN:107` 改成“只探测 live llm+stream 能力，不读 config；rows 包装每次调用重算 `llm!==undefined && streamOf(llm)!==undefined`”。`G0-11` 明确断言非流式 × on/off × merge 均先不可用、不读 route/不调 complete、不产 skip。

#### M4（实锤：两份权威文档不同步）新增的两条用户可见文案未进入 COPY-DECK
- 证据：`DESIGN:137` 要求
  - 工作台 `Curator.tsx` 在 `llm.op`/`reason` 缺失或非法时显示本地化通用句 **`模型步骤已跳过（白名单限制）`**；
  - `client/models/commands.ts` “立即整理”toast 在 `llm.status==='skipped'` 时显示中性 **`已跳过模型步骤（白名单）`**，不显示绿色“本次整理已完成。”。
- 在 `COPY-DECK.md` 全文检索：**两条中文均不存在**；§6（184–201 行）只列 10 条 op×reason 完整句、两行 CLI、`ResultCard`/上次结果，未提 `commands.ts` toast，也未列通用回退句；§2.2 也无这两条。`COPY:3` 规定“代码里的 `t('中文')` 与动态映射 key 必须逐条出现在本文件”；`COPY:206-207` 要求 8 语与静态 key 覆盖。故按现稿实现会新增两个无母稿、无 8 语、无 key 清单的字符串。
- 影响：缺 op/reason 的旧/损坏 artifact 是正常降级路径；toast 是“立即整理”主路径反馈，两者都会被用户看到。工作台只按 `llm.status==='skipped'` 识别还不够：`llm` 来自持久化 report，缺 op/reason 在旧数据/未来字段漂移下可达。
- 最小修正：在 `COPY-DECK.md` §6（或 §2.2 + §6 交叉）补两条定稿中文及说明，纳入“curator skipped”动态 key 清单、8 语 catalog、`G0-11`/`G0-15` 静态 key 与画面断言；`DESIGN:137` 引到对应 COPY 行；toast 明确 `status==='skipped'` 且 `llm` 缺失时的兜底优先级（`skipped` 但无 llm 不应走绿句；建议同样中性通用句，并写进 COPY）。

#### M5（静态可判：方案未冻结且首选规则会改所有 stat 值布局）390 修复应只作用于 `.evo-text`
- 证据：`client/styles/extra.css.ts:120` 把 `.evo-stat-top` 改为 `flex-wrap:nowrap`；`:122` 为 `.evo-stat .evo-v { flex:0 0 auto }`；`pages.css.ts:57-58` 中 `.evo-stat .evo-v` 是 `white-space:nowrap`，`.evo-stat .evo-v.evo-text` 才是 `white-space:normal; text-align:right`。CSS 注入顺序 `styles/index.ts:2-4` 为 base → pages → extra，故 extra:122 覆盖前面，且同特异性的 `.evo-stat .evo-v` 若加在 pages 会被 extra:122 反覆盖。
- 问题：`DESIGN:224` 给出两种选择，第一种是泛化 `.evo-stat .evo-v { flex:1 1 auto; min-width:0; overflow-wrap:anywhere }`（或把 `extra:122` 直接改成该值）。一旦如此，所有 stat 值（含数字、非 `.evo-text`）成为 `flex-grow:1`，占满剩余宽度；`.evo-stat` 是 `justify-content:space-between`，值盒不再靠右，而 `text-align` 对数字型 `.evo-v` 仍是默认左对齐 → **复核页/整理页/诊断页/记忆页所有数字 stat 会左贴，且 `.is-stacked` 行同样受影响**；`overflow-wrap:anywhere` 对 `white-space:nowrap` 的数字无效。第二种 `.evo-stat .evo-v.evo-text` 只改长文本值，并因 `pages:58` 已设 `white-space:normal; text-align:right`，能正确换行、末段可见。
- 定级理由：这不是“要不要再测”的问题，而是首选规则会引入跨页视觉回归；冻结稿留了“或”，没有唯一规范。真实 390/de/ru 截图仍需 G0-7/G0-15，但选择器范围现在就可定。
- 最小修正：只保留 **`.evo-stat .evo-v.evo-text { flex:1 1 auto; min-width:0; overflow-wrap:anywhere }`**，放在 extra.css:122 之后（或改 pages:58，其 `.evo-text` 特异性已高于 extra:122 的 `.evo-stat .evo-v`），保留 `extra:122` 给数字值；`.evo-text` 已有 `white-space:normal; text-align:right`；删掉/否决泛化方案。`G0-7`（或 G0-15）在 390px、de/ru 长词下断言 `lastResult` 末段可见、无横向 `scrollWidth`，并加一条非文本 stat 仍靠右的回归对照。

### 低（不阻塞，但建议随冻结稿一并收口）

- **L1 `inject` 契约要写死 adapter 的 void 语义**：rc5 真实 `Agent.inject(message): void`（`D:\dsh\_lab\rc5-source\packages\core\agent\src\runtime-types.ts:269-271`），不返回布尔。`notice-inject` 的 `inject` 回调须是“成功调用即 `{inserted:true}`，仅显式 `{inserted:false}`/抛错才 ack(false)”，不能把真实 `agent.inject` 的 `undefined` 当 false。`DESIGN:224` 已写回调→`{inserted}`、`G0-13` 列缺失/非函数/抛错三例，但未列“成功返回 void→inserted true”及“inserted 后 `onInserted` 同步抛/reject 仍只 ack(true) 一次”。建议 `G0-13` 补这两条，并在 `notice-inject` 里把 `onInserted()` 放在 inject 失败 try/catch 之外（`try { void Promise.resolve(onInserted()).catch(record) } catch (e) { record(e) }`），再 ack(true)。
- **L2 empty-list + 未知模型的占位不统一**：`COPY:165` 说“model 未知时写 `unknown`”，`COPY:172` 标题说 empty-list “model 可填实际或 unknown”，但两条 empty-list 模板（`COPY:173-174`）仍写 `model=<provider>/<model>`（config-invalid/read-error 已显式写 `model=<provider>/<model or unknown>`）。按总则能推出 `model=unknown`，但“逐字模板”下建议把 empty-list 两条也改成 `<provider>/<model or unknown>`，或补一条 `model=unknown` 快照，避免实现者当成必须 `<provider>/<model>`。
- **L3 `G0-7` 的 refreshing 冻结覆盖偏窄**：正文已写 reset/fold/on→off/运行位置在 refreshing 冻结（`DESIGN:142,149,156,162`、`COPY:54,112`），但 `G0-7` 只显式列“reset…+refreshing 冻结”，未列面板折叠、运行位置、on→off 在 `refreshing` 下的断言；建议各补一条不写/不折叠，避免只测 reset。
- **L4 `DESIGN:149` “条件：`panelOpen`”起始句易误读为恢复默认要求面板打开**，但后半句与 `COPY:54` 明确“面板关闭正常可 reset”。建议改为“上下文变量：`panelOpen`；…”，避免实现者把 `panelOpen` 当必要条件。
- **L5 `DESIGN:224` 同时写“移到 domain 的 tool-context 已计入”与“>3995 再压 model-policy 读上下文到 domain”**：若后者是再次迁移会重复计账/超 domain 预测；建议把已计入项与后备减面项分开列，避免实施时重复移动或误算。

## 二、仍成立（已独立核过，不是引用他人结论）

- **真 AST 基线**：`verify-budget` 在本机带 `--typescript` 实跑为 `scanner=typescript-ast`，PASS；上述所有基线数值与 §2 一致；TS 路径 `D:\dsh\_lab\rc5-source\node_modules\typescript` 存在。`G0-10` 的 `--typescript` + R01 要求可执行（不是空头声明）；但预算预测仍需按 M2 修正。
- **rows 预算自洽**：实测 rows 总 1492、`rows/review.ts` 227 非空；非 review 既有 = 1492−227 = 1265。新 `rows/review` 107–135 + 其他 35–57 → 1407–1457，确实低于 1470 目标/1500 硬门；子项 min/max 相加 = 107/135、35/57，与正文一致。这是可落地的减负方向（把累加器/交付/notice 移 domain）。
- **shared 子账可行**：2659 + (8–12 + 12–18 + 8–14 + 2–4=30–48) = 2689–2707 ≤2712（余 5）。domain/client 按所报范围分别约 19516–19765 / 9002–9332，远低于 30000/10000。
- **空名单恢复/关闭 vs 空草稿保存拦截已分清**：`DESIGN:149-152,160` 与 `COPY:55-61,111` 一致——`count===0&&invalidCount===0`：modeOn true/null 走仅关模式（与 panelOpen 无关），modeOn false 禁用恢复默认；而面板打开且 modeOn true 时点保存仍走“至少保留一个模型”拦截、不调用 mutate。两条路径不混，且 reset 成功后关面板/清草稿、失败文案区分。
- **off→on 的 busy/refreshing 已独立于 panelOpen**：`COPY:112` 明写 off→on 阻止条件含 `busy` 且“与面板是否打开无关”，`DESIGN:142` 同步；on→off 只 busy/refreshing、dirty 可关；reset 仅 busy/refreshing 或 selectionChanged 禁；fold/run-position refreshing 冻结在正文有写。除 M1 的标识符错误外，此前的“busy 面板关”缺口在规格层已补上（G0-7 已列 busy（面板关）×off→on）。
- **`sweepDeadSessions` 保留可实现**：现网仅 `rows/review.ts:181` 在 turn-start 调 `review.sweepDeadSessions(...)`；新薄 listener 保留 turn-start 判定并调用 1–2 行即可；accumulator TTL 由新 pipeline `sweep(now)`/timer 承担，二者职责不混。`G0-13` 已明确要求保留。
- **`inserted` fire-and-forget 的方向正确**：现网 `rows/review.ts:157-169` 先 `agent.inject`，随后 `void review.noticeEvent('inserted').catch(...)` 与 `delivered=true` 同在 try 内，通知同步抛会误走 ack(false)；新 `notice-inject` 把通知与 inject 失败分离、`ack(true)` 恰一次是正确修复方向（但见 L1 测试/void 细节）。
- **`available=llm && streamOf` 是正确语义**：与现网 `curator-model.ts:19-21` 的 `streamOf` 门、`merge-aux`/`rows/merge` 旧行为一致；问题在 M3 的 rows 包装写法未统一，不是目标错误。
- **curator 跳过范围/主路径自洽**：源码 `commands.ts:304-306` 手动 run 走 `svc.run({ignoreGates:true})`，`curator nominate` 在 `:304` 单独走 `runCuratorNominate`，`--deep` 在 `:248-258` 单独走 `runDeepReview`；因此“自动 tick、手动 run、工作台立即整理、condense 受门控；nominate、--deep、learn 不在门控范围”与现网入口吻合。`DESIGN:186` 与 `COPY:20` 的更多说明逐字一致。
- **`reportDegraded` 口径已落地到 COPY**：`COPY:142` 有“上次整理结果读取失败，暂时无法显示。”；`DESIGN:128/137` 区分无 `reportRunId` 正常空态与有 `reportRunId` 且 artifact 缺失/坏 JSON 降级，并要求合法 JSON 缺 llm 不误报；与 `service.ts:268-281` 的 `report()` 返回 null 情形吻合。
- **空名单恢复/关闭、skip 缺失 op/reason 回退、`reviewEnabled` 新 hint、`reportDegraded` 本身均有正文/ COPY 覆盖**（除 M4 两键外）。
- **`routes.ts` 净减来源真实存在**：`feedbackViewOf` 12 行（336–347）与 `curator.view` 组装 18 行（377–394）确在 routes；移到 `platform/view-degrade.ts` 与 domain `viewPayload()` 方向不跨层（domain 不 import platform；routes 不 import domain 类型，使用结构接口），是合理减负；只是数值与 `DESIGN:224` 自相矛盾（M2）。

## 三、替代/更优解（最小改动，不增架构）

1. **M1**：不要引入两套名字；用 `reviewModeDirty`（boolean）作守卫与提示，`drafts['reviewMode']` 原始值只在保存/恢复动作读取。`dirty` 也按“面板打开且选择/坏条目变动”的既有定义，避免把“面板关闭但存在运行位置草稿”与“面板关闭 dirty=false”混谈。G0-7 加“无草稿成功开/草稿阻止开/清除后可开”三点。
2. **M2**：不做新机制；只需统一 routes 移动口径与极值算法。建议写一张逐文件表（基线 + 增量=新值），在 `G0-10` 首提交后回填实际值；如真实值 >3995，先执行已列减面（例如把 `model-policy` 的上下文读取留在 `domain/tool-context` 并把调用薄壳化），再落 commit；若仍 >4000 走 DCR。不要用“余 17”作为冻结结论。
3. **M3**：只抽 `modelAvailable(llm)` 一个谓词，rows 包装每次调用时求值；不新增端口/缓存。`completeLegacy`/`complete(route)` 的失败仍由调用方既有 try/catch 处理（`domain/curator/service.ts:299-321`、`#nominate` 新 try），但 `available` 判定必须在 gate 前且与 `streamOf` 同源。G0-11 的非流式例直接断言“不读 gate/不产 skip”。
4. **M5**：只改 `.evo-stat .evo-v.evo-text`，保留数字 `.evo-v` 的 `flex:0 0 auto`；这是最小、无跨页回归的 390 修复。390 验收截图和 `scrollWidth` 仍是 G0 硬证据，不能以静态推断替代。
5. **M4**：把两条句子补进 COPY 后再冻结，不需要新错误码/字段；toast 的 `status==='skipped'` 与通用回退共用一份 `t()` key 表，避免“工作台中文 llm.message 直出”与“toast 绿句”两个旧病复发。

## 四、必须修清单（最小闭合条件）

1. **M1**：消除 `reviewModeDraft` 布尔 vs `!== undefined` 冲突；off→on 无草稿可开、有草稿拦截；补 G0-7 双向断言。
2. **M2**：统一 routes 净减为一个值（删 `DESIGN:224` 的 −8..−12 或重算全部）；按独立 min/max 改正 platform 上界（至少把 +53–92/3944–3983/余 17 改成正确值并说明余量/减面），确保 `≤4000` 与目标 `≤3995` 的结论有真实依据。
3. **M3**：给出 `available=llm!==undefined && streamOf(llm)!==undefined` 的唯一实现；rows 包装每次同判；G0-11 非流式（on/off/merge）先不可用、不产 skip。
4. **M4**：两条用户可见文案进入 COPY（母稿+8 语+动态 key 清单），DESIGN 引用同一行；补 toast/缺 op-reason 回退测试。
5. **M5**：冻结 `.evo-stat .evo-v.evo-text` 方案并删泛化方案；G0-7/G0-15 增加 390 末段可见/无 scrollWidth + 非文本 stat 对齐回归。

## 五、需验证 / 未验证（不得当成已通过）

- 本评审为只读静态核对，未运行任何测试、未构建 UI、未跑 rc5 宿主/浏览器/真实模型；G0-1..15 全部未执行，不能据此认定通过。
- M2 的 `routes −19..−24` 只是由现有 12+18 行移出量推断的可行区间，未实现未实测；`rows/review 107–135` 与 `platform` 各文件范围亦为设计预测，首提交须 `G0-10` 实跑回写。
- M3 的 rows 包装写法在 v27 两处不一致；真实非流式 `llm` 行为需 G0-11 故障注入/假端口验证（本评审未跑）。
- M5 的 390 末段、de/ru 长词、`scrollWidth`、非文本 stat 对齐需 G0-7/G0-15 真机 390px 截图证据；本评审只做 CSS 级静态判断。
- L1 的 `agent.inject` 真实 void 返回契约已从 rc5 类型定义核对；`onInserted` 同步抛/异步 reject 的实际窗口未跑测试，需 G0-13 注入。
- L2 的 empty-list unknown 是否按 `model=unknown` 快照执行需 G0-11 文案快照确认。
- 8 语非 zh/ja 无中文、占位符一致、`G0-15` 动态 key 全量、`COPY` 与代码逐字一致均未实现验证；`reviewEnabled` 新 hint 的 8 语/计数亦未落码。
- “外部边界已写入文档/发布记录”一项：正文 §1.4/§6 有边界叙述，但发布记录尚未产生（设计阶段）；真实模型/桌面/8 语/暗色/读屏/真实宿主均未验证。

## 六、一句话结论

v27 在 rows 预算、空名单/空草稿分流、sweepDeadSessions 保留、inserted fire-and-forget 方向、curator 门控范围与 reportDegraded 上已明显收口，但 **M1 会让白名单开关按字面永久无法开启，M2 的 platform 预算极值/ routes 净减仍算错且同文两值，M3 的 `available` 规范自相矛盾，M4 漏两条用户可见文案，M5 的 390 修复未冻结到安全选择器**；均为可定位、可最小修正的阻塞项。**本轮 `changes-required`，不通过。**
