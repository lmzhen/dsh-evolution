# R15 · 产品 / 语义 / 发布 / UX 独立评审（第五轮，模型白名单 v6）

- 评审范围：只读审查 v6 冻结稿与配套 COPY-DECK，并核对上一轮 R12（`reviews/round-4/R12-product.md`，已逐条读过）的要求是否真正关闭；不预设作者结论成立。
- 核过的对象：`MODEL-WHITELIST-DESIGN.v6.md`（sha256 `1affa4063702cf206450156191c44f8ec72f64bceae302c418eff69f0e5b0d16`）、`COPY-DECK.md`（sha256 `09e3cab37f7c3a02f63b040b8d043da8be34b7b76e5369d20194d632b2760ad3`），两哈希本地重算一致；仓库 HEAD `7befffaa3`；rc5 源码 HEAD `42235f12`。未运行宿主/浏览器/安装/测试，下面凡称“源码实锤”均为读码所得，不冒充实机结果。
- **Verdict：`changes-required`**（0 项高、4 项中；无架构推倒项。主流程、五条确认、错误模板、诊断 JSON 契约与上一轮 M2 已实质修好；但 readError 下的界面/保存、开关关闭分支、跳过诊断的模型归属、condense 跳过文案仍是中阻塞，必须修后再审。）

## 1. 五条确认与核心口径核对

| 确认 | v6 位置 | 结论 |
|---|---|---|
| 空列表阻止开启；模式关可先配置名单 | v6:13,53,87-91,151；COPY-DECK:87-91 | **主路径通过**：`evaluateEnable` 只看 readError/invalid/count，不看 state；off+合法非空可开启。降级态关闭、readError 面板见 M1/M2。 |
| 不做搜索框 | v6:224；COPY-DECK:60 | 通过。 |
| 当前会话（调试）阻止+提示、不自动改写；只允许 aux | v6:15,138,151,242-244；COPY-DECK:33,40-41,90,92,101-102 | 通过：开启时 inject 阻止并 alert；白名单开启时保存 inject 被拒、清草稿回显、不改存储；`改为插件内辅助` 为显式按钮。 |
| 白名单放「会话回顾」卡最下面 | v6:16,221；COPY-DECK:15-21 | 通过：review 8 字段之后、兼容脚注之前；不新增卡/row/模块。 |
| 弱模型只读/搜索技能、仍记 usage/read-evidence | v6:17,54,129,133；COPY-DECK:18,20；`skill-write-service.ts:51`（14 actions：3 读 11 写） | 通过：只读三动作放行，写动作与 `memory` 受管；文案“查看和搜索技能不受限，仍计入使用统计”。memory 视图未写进用户文案（低）。 |

- **术语**：「自动复核」统一指 review；「自动整理」只指 curator；旧 `启用自动检查` 仅存于 `client/i18n/param-copy.ts:34-35`，v6 已要求改 label/hint 并同步 8 语和计数（`param-copy 44→46`、`i18n.test.ts:68`）。本项通过（计数未重跑，见未验证）。
- **「通过插件工具」承诺并未全篇统一**：见 L1（不阻塞，但属于本轮明确要求）。
- **更多说明**：已含前台解释、shell/命令行、DB、外部同步旁路、merge/用户操作/待批事项、自动整理与手动复核规则（COPY-DECK:20）；但“工作台与其他用户操作不受影响”与“手动触发整理也跳过模型步骤”同段并存（L3），旁路未点名 run_code/脚本（L4）。
- **模式关+坏条目中性**：Section/ReviewPage 均为 `off+invalidCount>0` 中性提示（v6:166；COPY-DECK:45），不声称拒绝/生效；通过。

## 2. 上一轮 R12 问题的落地核对

| 上一轮 | v6 实际 | 判定 |
|---|---|---|
| H1 开启主流程不可开启 | `evaluateEnable`（v6:91）+ 开启分派（v6:151）+ COPY-DECK:87-91 一致；off+合法非空明确可开 | **主路径已修**；但“当前已开→关闭”分支未写死，on-empty/on-invalid/readError 下仍可能被 enable 守卫挡住（M2）。 |
| M1 readError 误报“已开启” | `whitelistView.readError`、优先级 0、专用三处文案（v6:87,158-160；COPY-DECK:42,87,110） | **标题已修**；但开关值/列表摘要/面板保存/恢复默认在 readError 下完全未定义，见 M1。 |
| M2 运行位置草稿死路 | `reviewModeDraft` 定义、等值清 draft、被拒清 draft、`恢复已保存值`、面板 dirty 专用提示（v6:34,241,244；COPY-DECK:54-56,92,101-102） | **已修**。仅建议把“实际已保存值”明确为生效值（未保存时默认 aux），见 L9。 |
| M3 诊断 detail 契约脱节 | `detail=JSON.stringify` 紧凑对象、序列化前截断、client try-parse、raw 保留、未知 code 原样、不新增 DTO（v6:35,168-174；COPY-DECK:4,122）；现有 `DiagnosticsSink` detail:string、`diagnostics.ts:174`/`Diagnostics.tsx:116` 已核对 | **契约已修**；但 skip 诊断的 `models`/`allowed` 语义与白话占位符错配（M3）。 |
| M4 错误模板不全 | COPY-DECK §5 已给 5 reason × 2 tool 逐字完整英文，全部含 `[PROTECTED]`、双语路径、tool(/action)、model 或 unknown、`do not retry`，无 `...`；read-error 独立 | **已修**（逐条读过 137-150 行）。`info` durable 与快照测试要求已写（v6:132；COPY-DECK:151）。 |
| 低项（L1-L15） | L1/L2 部分；L4 未修；L5 只修 provider failures；L6 部分；L7 基本修；L8 默认焦点修、Esc/焦点回未写；L9-L15 基本修 | 见 §4，均低，不单独阻塞。 |

## 3. 中严重度（阻塞；必须修）

### M1. readError 只修了“标题”，开关/列表摘要/面板/保存/恢复默认没有终态：可能把读不到的名单显示成“未选择模型”，并在面板里以空集“修复”写回

- 事实链（全部来自 v6/COPY-DECK 原文）：
  1. v6:87：任一 `get` 抛错 → `on-invalid`、`models=[]`、`count=0`、`invalidCount=1`、`readError:true`。
  2. v6:158：`whitelistView` 只有 `{state,count,invalidCount,models,reviewMode,readError,enable}`，**没有原始 mode**；readError 时 `state` 固定 `on-invalid`。
  3. v6:221：Section 结构恒含“开关、白名单模型字段、内联状态/警告/成功”；只有标题由 `reviewHeadline` 决定。
  4. COPY-DECK:34 摘要空态 `未选择模型`；模型来自 `models`，readError 时必为 `[]`。全文没有任何“readError 时隐藏字段/摘要或禁用选择模型”的规则。
  5. v6:87 + v6:228：面板打开 `draft=whitelistView.models`，`invalidCount>0→dirty=true`（保存=规范化修复）；readError 时即 `draft=[]、invalidCount=1、dirty=true`、保存可用。
  6. v6:151 的“read-error→alert、不展开修复面板”只约束**点开关开启**这一条路径；`v6:153` 恢复默认、`v6:234` 冲突后“按 §3.5 提示不覆盖”、保存面板都没有 readError 规则。COPY-DECK:42 的 readError 状态行也没有按钮/禁用规则，但 §2.1 仍会渲染白名单模型字段。
  7. 开关：`v6:242` 对开关点击唯一写出的流程是 `enable.ok===false → read-error alert 无法读取…暂时不能开启`；而 `state=on-invalid` 下开关 checked/“已开启/已关闭”从哪个字段取完全未定。若按 `state!=='off'` 取，可能显示“已开启”——直接违反 v6:167“不断言已开启”；若用户实际想关，看到的是“暂时不能开启”。原始 mode 不在 view 里，客户端无法诚实判断开关方向。
- 影响：这是异常态下的错误信息与数据安全问题（I7“配置不丢”）。用户看到“无法读取配置”同时看到“未选择模型”，点“选择模型”后得到一个空草稿+可保存的“修复”状态；若写端口此时可用，就会把原本存在但读不出来的名单清成 `[]`。这属于中（错误态可误导 + 存在丢配置路径），不是纯文案。
- 最小修正（二选一，建议 A）：
  - **A（推荐，改动最小）**：把 readError 定义为**只读冻结节**：Section 只显示 readError 提示 + `重试`/`查看诊断`；隐藏或禁用白名单字段摘要、`选择模型`、`保存`、`恢复默认`；开关不显示“已开启/已关闭”的断言（禁用并注明“暂时读不到配置”，或整个开关不渲染）；若 readError 发生在面板/确认框已打开之后，冻结保存/恢复并给出专用 `无法读取模型白名单配置，暂时不能保存；请重试或检查配置服务。`（这不是“开启”文案）。edit 冲突后重读为 readError 时走同一冻结，不沿用 `§3.5` 的开启 alert。补测试：mode on/readError、mode off/readError、面板打开后 readError、readError 下点击开关/保存/恢复默认时写调用为 0。
  - **B**：view 增 `modeOn:boolean|null`（readError 时为 null），开关显示中性，并提供显式的“尝试关闭”路径；列表仍不得显示“未选择模型”或允许空保存。无论 A/B，`readError` 不得进入“规范化修复”的保存状态。
- 备注：这也一并关闭了 `readError` 下“已开启/未选择模型”以及“不能开启”误用于关闭方向的问题。R12-M1 的“标题不误报”已修，此条是同一异常态的剩余一半。

### M2. 开关的“已开启→关闭”分支仍未写死：模式开+空/坏/读错时，按 v6:242 的“开关”流程会把“关闭”当成“开启”校验并阻断

- 事实链：
  1. v6:151 只写“开启”：`evaluateEnable.ok` 必须 true；inject 阻止；`mutate(set mode=true)`。v6:91 明确 `evaluateEnable` 不看 state，`on-empty` 的 `count=0` 必然 `empty`、`on-invalid` 必然 `invalid`、`readError` 必然 `read-error`。
  2. v6:242：“开关：dirty||busy||reviewModeDraft 禁用/阻止…；否则先取最新 whitelistView：`enable.ok===false` → 按 enable.reason alert/展开面板…” 紧接着才是 `reviewModeEffective==='inject'` 和 `mutate(set mode=true)`。
  3. v6:243 只有一句独立的“关闭：`mutate(set mode=false)`；不改运行位置/名单；提示…”，**没有写触发条件**（是否当前已开、是否经过 enable 校验、dirty/busy 是否同样守卫）。
  4. v6:306/312 的测试清单只有 `evaluateEnable` 分派、readError/invalid/empty 阻断与 alert；**没有**“模式开+空/坏/读错时点开关→执行关闭”的用例；COPY-DECK:87-91 也只有开启条件行。R12-product.md:45 已明确要求“模式开+空/坏时点开关为‘关闭’而非‘开启’（按实际状态分支）”，v6 未落测试。
  5. `on-empty` 是设计承认的状态（v6:53,207,209：外部把名单改空/on-empty）。此时 `enable.ok=false`。用户点击已开的开关想关闭，若走 v6:242，得到 alert `先选择至少一个模型，再开启白名单模式。`——答非所问，且关闭失败；用户被迫先去修名单才能关模式。
- 影响：降级态下无法关闭白名单（写门仍会拒绝名单外/全部模型写入，用户想退回原行为却关不掉）；属于可操作性 + 错误提示错误，中。
- 最小修正：
  - 在 §5.3 写死：开关处理函数先按**实际存储 mode** 分支——已开启（含 `on-empty`、非 readError 的 `on-invalid`、`on`）→ 直接关闭：只受 `busy` 守卫（或明确 dirty 策略），**不调用 `evaluateEnable`、不检查名单/inject、不改运行位置**，`mutate(set mode=false)`，成功后 `已关闭白名单模式；…`；未开启 → 走 v6:151 的 enable 流程。`readError` 按 M1 处理（raw mode 不可知时不猜方向）。
  - COPY-DECK §2.4 增加“当前已开启（正常/空/坏）→ 关闭”行及对应成功/失败文案；补 `on+empty→off`、`on+invalid→off`、`on+normal→off` 测试（断言不出现“再开启”“先选择模型” alert）。
  - 若认为“读错时无法写回 mode”，需在 v6 写明“readError 下不提供关闭，只允许重试/查配置服务”，不能出现“不能开启”的误导。

### M3. 跳过诊断的 `models`/`allowed` 语义在 v6 丢失，白话模板把“名单内/名单外模型”说错（混合轮必错；按 v5 旧语义则单弱轮也错）

- 事实链：
  1. v5:114 明确：`{reason, models: snapshot.models or [], allowed: model routes}`——`models` 是**白名单**，`allowed` 是**本轮路由**。v6 在 §3.2/§3.6（v6:111,169）只保留字段名 `{reason,models,allowed}`，**没有重新定义**。
  2. v6:175 / COPY-DECK:124-125：外层 `自动复核已跳过：{plainReason}（模型：{models|未知}）`；`not-allowed→本轮使用了名单外的模型（{models}）`。同一 `{models}` 同时被当作“本轮使用的模型”和“名单外的模型”。
  3. 具体反例（按 v5 语义）：白名单 `[deepseek/deepseek-v4-pro]`，本轮只用 `deepseek/deepseek-chat` → `not-allowed`，`models=["deepseek/deepseek-v4-pro"]`、`allowed=["deepseek/deepseek-chat"]` → 白话变成 `自动复核已跳过：本轮使用了名单外的模型（deepseek/deepseek-v4-pro）（模型：deepseek/deepseek-v4-pro）`，把名单内的强模型说成名单外；外层“模型”也显示的是名单而非本轮所用。
  4. 若作者实际想把 `models` 改成本轮路由（v6:175 外层语气更像此意），则 `allowed` 是白名单；**混合轮**（v6:105 任一 route 不在 models→not-allowed；v6:187 明列“混合轮（任一 assistant 不在名单）”）中 `models=[strong, weak]`、`allowed=[strong]`，白话 `本轮使用了名单外的模型（strong，weak）` 仍把名单内的 strong 列入“名单外”。
  5. v6:303-308 的测试只写 `not-allowed` 文案快照，没有“混合轮/多路由”的白话断言；COPY-DECK:131 只规定 `models` 显示 provider/model、截断 ~80。
- 影响：诊断页是用户/维护者排查“为什么这轮没复核”的主要可见证据；把模型归属说反会直接误导对强/弱轮的判断（尤其这正是产品要证明的核心行为）。中。
- 最小修正：
  - 在 §3.2/§3.6 写死 detail 字段语义，建议：`{reason, roundModels: 本轮实际路由（去重保序）, whitelist: 名单模型, disallowed?: roundModels∖whitelist}`（或保留 `models`/`allowed` 但明确 `models=roundModels`、`allowed=whitelist`，并新增 `disallowed`）。外层 `（模型：{roundModels|未知}）`；`not-allowed` 内层用 `disallowed`，文案改为 `本轮使用了名单外的模型（{disallowed}）`；混合轮只列真正名单外的路由。空/非法/读错时 `roundModels` 仍显示本轮实际路由（没有才写“未知”）。
  - 截断规则同时约束 `roundModels`/`whitelist`/`disallowed`（建议每个字段总长≤80，与 COPY-DECK:131 的“总长”统一；v6:35 写的“每项≤80”需对齐）。
  - 测试补：单弱轮、混合轮、on-empty 有路由、readError 有路由的 `plain` 与 raw 快照，断言不会把白名单模型写进“名单外”。

### M4. condense 是“改写/压缩”不是“模型挑选”，却复用 `自动整理已跳过模型挑选：负责挑选的模型…`；用户运行压缩命令会收到错位文案，且不知道“未改写、下一步怎么办”

- 事实链：
  1. 源码 `platform/commands.ts:402-428`：condense 拼的 prompt 是 `Compress the following SKILL.md ...`（414-419），产出写入 `update`（423）；它不挑选候选，是改写/压缩。`domain/curator/service.ts` 的 #nominate 才是挑选。
  2. v6:143 把 condense 收进 `CuratorService.condense`，复用同一 `governanceGate`；v6:145 要求 condense 被拒时返回白话 message；COPY-DECK:156 明确同一条 `自动整理已跳过模型挑选：负责挑选的模型（{route}）不在白名单或名单无效。` 用于 `/evolution condense`；COPY-DECK:159“手动 condense 被跳过：…输出上述跳过文案”。
  3. COPY-DECK:20 的更多说明只写“用模型挑选或改写候选时（包括手动触发整理），若负责挑选的模型不在白名单，只跳过这一步”；没有点名压缩命令，且仍称“负责挑选的模型”。用户运行 `/evolution condense` 时，看到的却是“自动整理已跳过模型挑选”，既不知道压缩没发生（未改写/未写回），也不知道如何恢复（把该 route 加入白名单 / 关闭白名单模式 / 换模型）。
  4. 同理，手动整理跳过文案只给“不在白名单或名单无效”，没有下一步；v6:175/COPY-DECK:129 的 curator 诊断白话也是“模型挑选候选已跳过”。（手动整理至少语义匹配；condense 是语义错位。）
- 影响：新纳入门控的用户主动命令（condense）在拒绝时输出错误操作名与不完整结果，违反“白话/异常优先/可行动”；中。
- 最小修正：
  - 为 condense 写专用文案，或改为操作中性的“模型步骤”。建议：`已跳过压缩：负责改写的模型（{route}）不在白名单或名单无效；技能内容没有改动。请将该模型加入白名单或关闭白名单模式后重试。`；自动整理/手动 run/工作台保留挑选语义：`自动整理已跳过模型挑选：负责挑选的模型（{route}）不在白名单或名单无效；不靠模型的规则已照常执行。请将该模型加入白名单或关闭白名单模式后重试。`
  - 更多说明改：`自动整理里不靠模型的规则照常运行；自动整理用模型挑选候选、压缩命令用模型改写时，若负责的模型不在白名单，只跳过这一步（不写回）。`
  - 诊断白话同步：`自动整理/压缩已跳过模型步骤：负责的模型（{route}）不在白名单或名单无效`（或按 operation 分支）；`curator.model-whitelist-skip` 的 detail 可加 `operation:'nominate'|'condense'`，避免“挑选”误标；G0-11 对 condense 断言输出含“压缩/未改动”，而非仅断言“跳过”。
  - 注：`curator.model-whitelist-skip` 是否需独立 code 可不改；同一 code + operation 字段即可，不新增 error code。

## 4. 低严重度 / 可选优化（不阻塞，但建议随 v7 一并改）

- **L1 「通过插件工具」承诺未统一（本轮明确项）**：`COPY-DECK:8` 规定“一律「名单外模型尝试通过插件工具改技能或记忆会被拒绝」”，但 `COPY-DECK:42-44,110-112`（readError/on-invalid/on-empty）、`:126`（诊断）写“模型通过插件写入被拒绝/也会被拒绝”，`:163-164`（设计）与 `COPY-DECK:113-114` 的复核页优先级 3/4 一处写“通过插件写”、一处写“通过插件工具写”。含义上“模型通过插件写入”大体等价（只拦 memory/skill_manage 工具 + curator 模型步骤），未见实质越权承诺；但冻结稿与“唯一中文母稿”互相不一致，实现/测试无从对照。建议全部改为“通过插件工具写入/写技能或记忆”；readError/空/坏的“全部模型”语义保留“模型通过插件工具写入也会被拒绝”。诊断 `模型通过插件工具写入被拒绝`。
- **L2 设计稿与 COPY-DECK 的成功文案/优先级 3-4 字符串不一致**：v6:243 关闭提示 `已保存的模型名单已保留；运行位置保持当前值。` vs COPY-DECK:46 `已关闭白名单模式；已保存的模型名单保留；运行位置保持当前值。`（后者是唯一母稿，前者是旧句）；v6:163-164 的“通过插件写” vs COPY-DECK:113-114 的“通过插件工具写”。建议以 COPY-DECK 为准回写设计，或反向合并成一句，避免实现者按设计稿写错 key。
- **L3 更多说明“工作台与其他用户操作不受影响”与手动整理被门控自相矛盾**：COPY-DECK:20 同段先说“合并命令、工作台与其他用户操作、等待你确认的待批事项不受影响”，后说“用模型挑选或改写候选时（包括手动触发整理）…只跳过这一步”。`立即整理` 正是工作台操作（`Curator.tsx:112`），其模型挑选会被跳过。建议改为“合并命令、待我确认的待批事项，以及你在工作台里的审批、恢复、合并等操作不受影响；自动整理不靠模型的规则照常运行；自动整理/压缩用模型挑选或改写时（包括在工作台或命令里手动触发），若负责的模型不在白名单，只跳过这一步”。另“负责挑选的模型”对 condense 应写成“负责的模型/负责改写的模型”（与 M4 合并）。
- **L4 旁路列表未点名 run_code/脚本，且未提读记忆**：设计 v6:60 明列“shell/文件编辑/run_code 直接改…/DB/外部同步”，但 COPY-DECK:20 只写“通过命令行或文件工具直接改磁盘上的技能/记忆文件、改数据库，或者外部同步导入”。`run_code` 这类代码执行工具（或脚本）可写文件但既非“命令行”也未必被用户视为“文件工具”；建议“通过命令行、脚本、代码执行或文件工具直接改…”。另 v6:17/54 允许“memory 视图”，用户文案只提“查看和搜索技能”；建议“查看记忆、查看和搜索技能不受限…”。
- **L5 加载中的分组仍两说（R12-L4 未修）**：v6:230/COPY-DECK:63 说“暂时无法核对（目录加载中/…）”，v6:232/COPY-DECK:68 又说“正在读取模型目录…（已保存项正常显示，不标不可用）”。请二选一并统一测试：建议加载中已保存项按已选正常显示（不贴“暂时无法核对”），只有加载结束仍无法核对时才进第二组；若保留加载中“暂时无法核对”，删“正常显示，不标不可用”。
- **L6 整体目录失败/无服务 + 空 groups 仍可能误诊（R12-L5 只修了 provider failures）**：v6:231/COPY-DECK:72 的“有 failures 且 groups 空→先显示 failures…不显示‘没有可选模型’”只定义了 provider failures；整体失败在 v6:232/COPY-DECK:69 另说，但未写“此时不显示 `无 failures 且空 groups` 的 `当前没有可选的模型。请先在 DSH 里配置…`”。请写死分支优先级：整体失败/无服务 → 只显示失败文案（可重试）；provider failures 且无可用分组 → failures + `暂时没有可新增的模型；已保存的仍保留`；仅成功加载且 0 个提供方 → `当前没有可选的模型…`。
- **L7 坏条目自动 dirty 的二次确认文案不准确；非空名单+草稿的恢复默认规则未写**：(a) `invalidCount>0` 自动 `dirty=true` 时，用户没改任何勾选，点取消/Esc 仍看到 `放弃未保存的模型选择修改？`（COPY-DECK:80）；建议对“仅因坏条目 dirty”用 `模型名单里有需要重新保存的修复，放弃修复？`（或统一“放弃对模型名单的修改？”）。(b) v6:153 只写 `on-empty+空保存+草稿：有草稿 dirty 先按面板 dirty 规则`；`非空名单+草稿`、`mode off+空保存+草稿` 点恢复默认时是否先确认放弃草稿/是否同时清草稿未写，建议明确“恢复默认即放弃草稿并清空/关闭，确认文案覆盖”。
- **L8 恢复默认的失败/焦点/按键未闭环（R12-L7/L8 剩余）**：(a) 模式关+非空名单清空失败时没有文案（COPY-DECK:51-52 只给模式开两步失败句；`已清空…` 只有成功）；建议补 `清空模型白名单失败，名单未改动。请重试。`（或复用保存失败并保草稿）。(b) 确认框只写默认焦点“取消”（COPY-DECK:47-49）；Esc 是否等同取消、取消后焦点回哪里未写（§5.2 只覆盖面板 dirty 确认）。建议同 §5.2 规则：Esc 关闭确认、焦点回“恢复默认”/触发按钮。
- **L9 `reviewModeDraft` 的“实际已保存值”应明确为生效值（默认 aux），并处理 `恢复默认` 双按钮**：`review/view` 的 mode 是归一后的 `'aux'|'inject'`（`domain/review/service.ts:67`），而 `SettingsField` 的 current 用 `effectiveValue`（`SettingsField.tsx:33`）。若实现取原始 config（未设置时为 undefined），用户从未保存过 reviewMode、选 inject 再改回 aux 时，`draft='aux' !== undefined` 会留下 draft，挡住开关/显示 `恢复已保存值`。请写死 `实际已保存值 = 当前生效的 reviewMode（默认 aux）`，并补“未保存过 reviewMode（默认 aux）→选 inject→改回 aux→draft 清除、开关不被挡”。另 reviewMode 行仍由 `SettingsField` 渲染，其“恢复默认”（overridden 时）与 Section 的“恢复已保存值”并存：存储 inject（手工）时两个按钮语义不同（一个回默认 aux、一个回已保存 inject），建议明确并让运行位置保存/重置都经 actions，避免两个“恢复”并存时用户误点。
- **L10 诊断白话里的原始 action 标识与 attach-failed 说明**：(a) `toolText` 为 `技能写操作（{action}）`（COPY-DECK:128），会把 `write_file`/`remove_file`/`restructure`/`extract`/`feedback` 等原始英文参数直接给 C 端用户；不属 COPY-DECK:3 列举的内部词，但可读性一般，建议映射为中文动作（或至少 `pin/unpin/feedback` 等用“置顶/取消置顶/反馈”）。(b) `attach-failed` 新文案“相关功能未启动”比 R12-L13 的“技能与记忆相关工具”更含糊；若 runtime apply 失败导致 `evolution` 服务缺失，诊断页是否仍可打开、`查看诊断` 是否可达需 G0 证实；否则应写“请重启”并把可查看诊断作为已验证动作。
- **L11 key 清单/计数未真正“精确”**：COPY-DECK:165 仍是“约 70–80 条新增（以本文件逐条 key 为准）”，没有逐条 `key | 中文` 附表或机械判定规则；R12-L3 要求的精确清单未落地。按行内代码去重共见 128 个含中文片段（含值/状态名/标签等非 key），无法从文档直接证明 70–80。建议加一张“新增 key 清单（key｜中文｜类别）”作为 8 语与静态测试的唯一输入；同时 v6:35 “models 每项总长≤80”与 COPY-DECK:131 “models 总长≤80”统一。
- **L12 `reviewEnabled=false` + 手工 inject 时只显示“停用”，不提示 inject 也不满足白名单**：v6:163“disabled 优先于 inject”/COPY-DECK:39 在同时停用时只给“自动复核已停用…”，不告诉用户“即使重新启用，inject 也不会自动复核”。当前状态判断正确、无假话，但用户点回“启用自动复核”后会再吃一次 inject 警告。可在停用文案后加半句“（且白名单模式只支持「插件内辅助」）”，或维持现状（低）。
- **L13 治理路由不可见、默认值可能不在目录（需 G0 验证，可能升为中）**：`curator-model.ts:19-22` 默认 `deepseek-official/deepseek-v4-pro`，`curatorProvider`/`curatorModel` 在 `docs/configuration.md:155-156` 标 E2/none（设置页不显示）。白名单开启后若治理路由不在名单，自动整理/手动 run/工作台/condense 的模型步骤都会跳过；而更多说明只称“负责挑选的模型”，用户事前无法知道是哪一个，只在跳过文案里看到 route。若该 route 不在模型目录（多提供方/自定义配置），用户无法把它加入白名单，只能关闭白名单模式，功能实际降级为“确定性规则 only”。需 G0-5/G0-11 真机验证：fresh profile 的目录确实包含默认治理路由且可被多选加入；否则应在更多说明/跳过文案给出可操作路径（例如说明整理使用的模型来自哪里、如何加入白名单），或提供配置入口（属新范围，需用户拍板）。本项因未验证默认目录，不计入当前中阻塞。

## 5. 状态表 / 文字线框（补 v6 缺失部分）

### 5.1 开关：实际 mode × state × enable × v6 当前规定 × 应然

| 实际存储 mode | state | enable.reason | v6:151/242 文字推导 | 应然 |
|---|---|---|---|---|
| off | off（合法非空） | ok | 开启 → `set true` | ✅ 同 |
| off | off（空） | empty | alert `先选择至少一个模型…` + 展开面板 | ✅ 同 |
| off | off（坏条目） | invalid | alert `配置无效…重新保存` + 展开 | ✅ 同 |
| off | readError（可能） | read-error | alert `暂时不能开启`；开关显示值未知 | 按 M1：不显示“已开启/已关闭”；禁用/冻结 + 重试；不把 readError 当“可修复坏条目” |
| on | on（正常） | ok | 「关闭」bullet 未写条件；若误走「开关」会 `set true` | 直接 `set false`，不查 enable |
| on | on-empty | empty | 若走 `开关`：alert `先选择至少一个模型，再开启…`（错） | 直接 `set false`，成功 `已关闭白名单模式…` |
| on | on-invalid（非 readError） | invalid | 若走 `开关`：alert `配置无效…重新保存再开启`（错） | 直接 `set false`，不要求先修名单 |
| on | readError | read-error | 若走 `开关`：alert `暂时不能开启`（方向错） | 按 M1：不猜方向；只能重试/冻结（或显式“尝试关闭”并定义失败文案） |

> 结论：`enable` 只适用“当前未开启、想开启”的动作；`toggle` 必须先按实际 mode 分流，且 readError 需要 raw mode 或中性态。当前 v6 只写了“开启”与一句无条件的“关闭”，缺分流条件与测试。

### 5.2 readError 按 v6 可推导出的界面（问题示意）

```
只允许指定模型自动复核（白名单模式）
[◉ 已开启? / ○ 已关闭?]   ← whitelistView 无原始 mode，state=on-invalid；checked/已开启文本未定义
白名单模型：未选择模型   [选择模型]
⚠ 无法读取模型白名单配置：自动复核不会运行，模型通过插件写入也会被拒绝。请重试或检查配置服务。
```

用户点“选择模型”（若字段按钮仍可点）：`draft=[]`、`invalidCount=1 → dirty=true`、`保存` 可用 → 若写成功，把读不到的名单写成 `[]`（I7 违反）。v6 只禁止了“开启→read-error 时展开面板”，没有禁止/冻结这条路径。M1 的修法是让 readError 成为冻结只读态（或至少禁用字段/面板/保存/恢复默认），并给 readError 专属“不能保存”文案。

### 5.3 诊断 not-allowed 白话（问题示意）

```
白名单：[deepseek/deepseek-v4-pro]   本轮：[deepseek/deepseek-chat（弱）]   原因 not-allowed
v6 白话（按 v5 语义）：自动复核已跳过：本轮使用了名单外的模型（deepseek/deepseek-v4-pro）（模型：deepseek/deepseek-v4-pro）
→ 名单内强模型被说成“名单外”，外层“模型”也不是本轮所用
若把 models 改成本轮路由，混合轮 [pro, chat]：本轮使用了名单外的模型（pro，chat） ← pro 在名单内
```
建议：`detail.roundModels`/`detail.disallowed` 分开，`not-allowed` 只列 disallowed；外层显示 roundModels；测试固定单弱轮、混合轮、空/读错有路由三类样例。

### 5.4 condense 拒绝文案（问题示意）

```
用户：/evolution condense release-gate
现状：自动整理已跳过模型挑选：负责挑选的模型（deepseek-official/deepseek-v4-pro）不在白名单或名单无效。
问题：condense 不是“挑选”，是压缩改写；没说“未改写/未写回”；没说下一步
建议：已跳过压缩：负责改写的模型（deepseek-official/deepseek-v4-pro）不在白名单或名单无效；技能内容没有改动。将该模型加入白名单或关闭白名单模式后重试。
```

## 6. 实锤 / 需验证

**实锤（读码/读文档）**
- `platform/commands.ts:402-428`：condense 走 `createCuratorModelPort` → `model.complete({prompt: "Compress ..."})` → `write.execute({action:'update'})`；v6 要把它迁进 domain 并共用 `governanceGate`；文案却沿用“模型挑选”。
- `domain/skills/skill-write-service.ts:51`：`SKILL_ACTIONS` 14 个（`review,list,inspect` 读；其余 11 写），支持 v6 的 3 读/11 写穷举。
- `client/workbench/pages/Review.tsx:37`：现状 headNote 只有 `自动复核已开启/已停用`；v6 的 `reviewHeadline` 单函数 + 旧 host 回退方向正确。
- `client/models/diagnostics.ts:173-179`、`client/workbench/pages/Diagnostics.tsx:116-121`：现状无 plain、仅原始 detail；v6 的 JSON string + client parse + raw 保留方案与现有契约兼容（无需扩 DTO）。
- `client/workbench/settings/SettingsField.tsx:31-41`、`client/workbench/settings/settings-ops.ts`：现状 draft 等值留存、Save 隐藏；v6 的 `reviewModeDraft` 等值清 draft/被拒清 draft 是对症的；`current` 用生效值。
- `client/i18n/param-copy.ts:34-35`：旧 label 仍为 `启用自动检查`，旧 hint 为“关闭后不再自动回顾会话”；v6 改 `启用自动复核`/新 hint 是必须的，其他源码/文档 grep 未再见旧串（测试未跑）。
- `copy`: v5:114 的 `models`/`allowed` 定义、v6:111/169/175、COPY-DECK:124-125 的占位符用法；v6:243 vs COPY-DECK:46 的关闭成功句；COPY-DECK:20 的“工作台不受影响”与“包括手动触发整理”。
- 文档事实：`docs/features.md:57-59`（skill_manage 14 actions、外部同步导入）、`docs/security-and-operations.md:8-9`（外部编辑经 reconcile 导入）支持“文件/DB/外部同步旁路”的文档化；`docs/configuration.md:155-156` 显示 `curatorProvider/curatorModel` 为 E2 none，`curator-model.ts:19-22` 有默认值。
- `curator` 现有 `Curator.tsx:45-70` ResultCard 不显示 message/skipped；`client/models/curator.ts:36-51` 已解析 message/skipped 但丢掉 llm；`report.ts:100` llm 联合无 skipped、无 message 字段。v6 的 skipped 类型/保留 llm/ResultCard 显示是必要的；但“自动 tick 的报告”是否携带白话 message 未在 report 类型/字段中写死（见 L13 与未验证）。

**需验证（本轮未跑，不得当结论）**
- G0-1..G0-15 全部未运行：prepend 注册/前序 ask、投影与 `assistant/message.source`、ALS/UNKNOWN、`remote.models` fresh profile、宽松 schema/回读/revision、curator skipped 类型与报告/UI、condense 真机命令输出、默认治理路由是否在 fresh profile 目录、8 语 key 计数与占位符。
- readError 下实际 UI 渲染（开关 checked 取值、字段是否渲染）取决于实现；本报告按 v6 文字能推导的路径判 M1，需实现后 G0-12/真机复核。
- R12 M2 的默认值边界（未保存 reviewMode）需实现测试确认；设计文字“实际已保存值”歧义，见 L9。
- 8 语母语审校、390px de/ru、暗色、读屏、真实模型、桌面端均未验（设计自述，不得在发布时声称通过）。
- 预算/AST 数字（rows ≤1450 等）未重跑；param-copy 46、`/evolution params` 101、C2 99+V1 2 等为设计声明，实现时以 AST/verify-parity 为准。
- “通过插件”与“通过插件工具”的实际语义是否完全等价，取决于插件的全部写路径；本报告只核到 memory/skill_manage 工具与 curator/condense 模型步骤的文案，不代替协议透镜对“模型内部写路径”的核对。

## 7. 仍成立（v6 已修好，不因本轮问题推翻）

- 五条用户确认的机制方向与 UI 位置正确；`only aux`、merge 不管、off 默认无副作用、写门只拦插件工具的范围边界清楚。
- `evaluateEnable` 分派正确关闭 R12-H1 的主路径；off+合法非空可开启、空/坏/readError 阻止；COPY-DECK 条件表与 design §3.5 逐条一致。
- `reviewHeadline` 单一优先级顺序（readError > invalid > empty > disabled > inject > normal > off）在 ReviewPage/Section 共用；readError 文案不断言已开启；disabled 优先于 inject；无“最近跳过/被拒”承诺；复核页不展示当前会话模型。
- 运行位置草稿闭环（等值清 draft、被拒清、恢复已保存值、dirty 面板专用提示、busy 专用提示）方向正确；恢复默认安全顺序（先关模式、失败文案分步、默认焦点取消）和角色（alert/status）约定到位。
- 诊断详情 JSON 序列化+客户端解析+raw 保留+未知 code 原样+不持久提示，是比 v5 更可落地的方案；不扩 DTO。
- 5 reason × 2 tool 英文工具错误模板完整；read-error 独立 reason；`info` durable；不承诺模型一定转述；无用户弹窗/会话注入——证据诚实。
- 三组面板、failures 专属可取消项、草稿新增不可见、坏条目修复 dirty、回读失败保留草稿、revision 最新重试、只读/旧宿主降级，方向均正确。
- 发布门槛（同版本同 tag host+UI、registry 新装 fresh profile、新版本号、不与 0.78 混装、三层验收、真实模型可判定断言/否则标未验、G0-5/G0-7、G0-8/G0-11 回写、桌面不声称）已压实（设计 §8、COPY-DECK §8）。
- 前台解释“正在和你对话的这层会话，不含子代理和后台任务”与运行位置“当前会话（调试）”已区分；子代理/job child 不触发且不记诊断；旧 aux 运行中不半途终止；文件/shell/DB/外部同步旁路已写入更多说明。

## 8. 未验证

- 未运行任何宿主/浏览器/安装/单测/构建；未创建或修改实现代码、配置、插件或其它报告；仅写入本文件。
- 8 语实际译文、母语审校、390px de/ru 排版、暗色、读屏、真实模型/桌面、G0-1..15 全部未验。
- 未对 70–80 key 做逐 key 计数审计（grep 行内中文片段 128 个只能说明不能直接证明）；未重算 param-copy/`/evolution params`/C2/V1/预算数字。
- 未验证默认治理路由 `deepseek-official/deepseek-v4-pro` 在 fresh profile 模型目录中的存在性/可勾选性；若不存在，L13 可能升级。

## 9. 必须修清单（阻塞；修完再评审）

1. **M1 readError 终态**：Section 的开关/摘要/选择模型/保存/恢复默认/冲突后重读统一按 readError 冻结或显式“尝试关闭”；不得显示“已开启”“未选择模型”，不得以空草稿+invalidCount 进入可保存“修复”；补 readError 各入口测试；COPY-DECK 增条目。
2. **M2 开关关闭分支**：写死“按实际 mode 分流；已开→直接 `set mode=false`，不经 `evaluateEnable`、不查名单/inject”；on+empty、on+invalid、on 正常、on+readError 均有文案与测试；COPY-DECK 增关闭行。
3. **M3 skip 诊断模型语义**：定义 `models`/`allowed`/`disallowed`（或 `roundModels`/`whitelist`），`not-allowed` 只列名单外路由；外层显示本轮路由；补单弱/混合/空/读错快照；同步 COPY-DECK §4。
4. **M4 condense 文案**：condense 专用或操作中性文案，必须说明“未改写、未写回”与下一步；更多说明、诊断白话、curator skipped 同步；G0-11 断言输出含压缩/未改动语义；不改 error code 可加 operation 字段。

> 低项 L1（通过插件工具统一）、L2（设计/母稿不一致）、L3（工作台措辞）、L5/L6（加载/整体失败空 groups）、L7/L8（修复确认/恢复失败/焦点）建议在 v7 同一轮清掉；它们不单独构成阻塞，但 L1/L2 属于本轮明确的“承诺一致”检查项，若只修 M1-M4 而保留 L1/L2，下一轮仍会被提。

## 10. 替代建议（非架构，按代价从小到大）

- **开关/readError**：最小改法是把 `readError` 当“配置不可用”终态（隐藏/禁用列表与保存、开关中性），仅保留“重试/查看诊断”；不要试图在 readError 下继续做编辑/修复。若产品坚持要能在 readError 下关闭模式，则 view 必须暴露 `modeOn:boolean|null` 并提供独立的“尝试关闭”动作及失败文案（`关闭白名单模式失败，当前无法读取配置；请重试或检查配置服务。`），不要复用开启 alert。两种都比把 readError 混入“坏条目修复”安全。
- **开关分流**：不要给 `evaluateEnable` 加 mode 参数去复用；它是“开启资格”纯函数。UI/actions 层写 `if (savedModeOn) closeWhitelist() else tryEnableWhitelist()`；`closeWhitelist` 只 `set mode=false`。这样 `evaluateEnable` 保持单一语义，关闭不被空/坏名单卡住。
- **诊断**：detail 里存结构化 `roundModels/whitelist/disallowed` 比让客户端从 `models/allowed` 猜更长期稳定；即使不加字段，也必须在 v6 写死 `models=roundModels`、`allowed=whitelist`、`disallowed=roundModels∖allowed` 的计算规则；否则同类错误会在下轮再出现。
- **condense**：不要为了统一而统一文案；统一的是“门控与报告结构”，不是“挑选”措辞。用 operation 字段/两条模板即可，避免把“压缩”说成“挑选”。如果新增第二套模板会撑大 key 预算，可共用一条操作中性模板（如 `已跳过模型步骤：负责的模型（{route}）不在白名单或名单无效；本次未改写/未执行。`），但要保留 `operation` 以让报告/诊断可区分。
- **治理路由可见性（L13 若验证为不可勾选）**：优先在更多说明/跳过文案中给出“整理/压缩使用的模型来自 `curatorProvider/curatorModel`（默认 deepseek-official/deepseek-v4-pro）；把它加入白名单即可恢复”，不要让用户猜；是否把该模型暴露进 UI 属于新范围，需用户确认后再做，不在 v7 悄悄加。

## 11. 结论

**`changes-required`**：v6 已把上一轮真正致命的主流程、readError 标题、运行位置草稿、诊断契约、错误模板修到可落地程度，五条确认与多数 UX 流程成立；但 readError 的开关/列表/面板/保存没有终态（M1）、开关关闭分支缺失（M2）、跳过诊断的模型归属错误（M3）、condense 复用“模型挑选”文案（M4）均为中阻塞，按用户“无高/中阻塞才通过”的规则不能放行。修掉 M1-M4（并把 L1/L2 的承诺口径与设计/母稿对齐）后，可只针对这些变更点重审，无需重推架构。
