# 模型白名单模式（Model Whitelist）设计 v9（第七轮评审后修订；第八轮候选）

- 主题：Evolution 1.0 插件可选「白名单模式」：仅**前台会话**按轮次实际使用模型命中白名单时，自动复核（技能总结/记忆保存）才运行；名单外模型不能**通过插件写入工具**修改技能或记忆；白名单只允许「插件内辅助」；开关与多选白名单在设置页；默认关闭；merge 命令不管。
- 基线：仓库 `D:\dsh\dsh-evolution-1.0`，设计基线 HEAD `0f1257a09`；平台 DSH `0.3.0-rc.5`（干净源码 `D:\dsh\_lab\rc5-source`，HEAD `42235f12`）。
- 评审：v1→…→v6（`1affa406…`）→ 第五轮 R13/R14/R15 → v7（`69545fb0…`）→ 第六轮 R16/R17/R18 → v8（`59b417dd…`）→ 第七轮 R19/R20/R21（`reviews/round-7/`、`REVIEW-ROUND-7.md`）→ **本 v9**（第七轮全部中阻塞修复；第八轮全新独立评审候选）。
- 状态：仅设计，无实现代码、未发布；配套 `COPY-DECK.md` v9。实现前按 §8 过 G0。
- 长期标准：长期最优、不屎山化；三位全新独立评审均 `pass`/`pass-with-nits`（§10）。

## 0. 修订史与用户确认

### 0.1 用户确认（硬约束）

1. 空列表阻止开启；模式关闭时可先配置名单。
2. 第一版不做搜索框（按提供方分组多选）；不做筛选/全选/清空全部/硬上限。
3. 运行位置「阻止 + 提示，不自动改写」：只支持「插件内辅助」；关闭不自动回滚 reviewMode；手工 inject+白名单如实显示实际值+警告+「改为插件内辅助」；不自动改写。
4. 白名单放「会话回顾」卡最下面独立子节；不新增第 8 卡/新 row/新模块；review 行缺失时功能随模块关闭（标准 all/host 恒含）。
5. 允许名单外模型只读/搜索技能及读记忆视图，仍写 usage/read-evidence 统计；不算修改内容；白名单只阻止自动复核与 `memory`/`skill_manage` 写入。

### 0.2 v3–v6 已采纳摘要

- v3：aux 全量 ALS+UNKNOWN、入口复检；写门挂 runtime；卡级 Section；C2 冻结+V1 桶；`lastSkip` 砍；范围「通过插件工具」+ 文件/shell/外部同步边界；completed-only；ReviewPage 优先级；COPY-DECK。
- v4：宽松 schema+domain 单一校验；readError 优先；恢复默认安全顺序；双语路径；reviewEnabled 严格 `=== false`。
- v5：off→legacy；`readWhitelist` 唯一快照；`auto-delivery` domain；curator 门进 `#nominate`（condense 于 v6 补）；`reviewHeadline` 单一；前台定义；三组面板；G0-1..15。
- v6：condense 收进 domain `CuratorService.condense`；`evaluateEnable`；prepend；`llm.status='skipped'` 类型/展示；`readGovernanceRoute` 单次解析；settings 抛错；readError view；`reviewModeDraft` 闭环；诊断 JSON string+白话/原文；5 reason×2 tool 错误模板；G0 扩充。

### 0.3 第五轮（v7）修复清单（全部中阻塞 + 低项）

1. **readError 全链路（R13-M2、R14-M1、R15-M1）**：`config.get` 故障时所有 key 一起抛；`review.settings()` 与 readWhitelist 同源。v7：**`snapshot.readError` 优先**——auto/aux 先 `readWhitelist`；`readError` → 直接 skip `read-error`（不读 settings、不调 turnEnd/LLM、aux 加 ack(false)、诊断）；`off` 时不**预读** settings（legacy 自身读取/失败/原有 `auto-review-delivery-failed` 保留，与 0.78 一致）；非 off+可读才 try settings，其抛错按 `snapshot.readError ? 'read-error' : 'config-invalid'`。`review.view()` **总返回可渲染结构**：settings 读取失败时返回降级安全 view（enabled=false、空统计、`degraded:true`/`refreshFailure` 文案），rows 包 `whitelistView(readWhitelist, 'aux')`；`readError` 下 ReviewPage/Section 渲染优先级 0 文案；G0-12 用任意 key 都抛的真实 ConfigPort 走真实 rows/view 断言。
2. **readError 下 UI 终态（R15-M1）**：`readError` 时**无法判断当前 mode/名单**：Section **不渲染开关值/摘要/选择模型/保存/恢复默认**，只显示优先级 0 文案 + `重试`（刷新 view/config）；开关隐藏（无原始 mode 可判方向，不出现“已开启/已关闭”矛盾）；ReviewPage 只显示 readError 文案，不显示 disabled/inject/normal；若面板已打开后遇到 readError：保留可见提示 `暂时无法读取模型白名单配置，不能保存修改；已保存的内容没有被改动。请关闭面板后重试。`，禁用勾选/保存/恢复默认/开关/运行位置，只允许关闭/取消（不写）或重试；重试恢复可读后按新 view 重建草稿（旧草稿丢弃并提示）或保持面板关闭；不写 `[]`、不静默清空。测试：mode on/off × readError、面板打开后 readError、重试恢复。
3. **开关方向分流（R15-M2；v8 取代 readError→禁用为隐藏）**：先看 mode 可判状态（view.state）：`readError`/`degraded`→**隐藏开关/字段，只重试**；**state≠off（on/on-empty/on-invalid）→ 直接 `set mode=false`**（关闭，不查 enable/名单/inject；仅 busy 阻止；dirty 面板也不阻止关闭——只写 mode=false，不动名单/草稿/运行位置）；仅 `state==='off'` 的 off→on 才查 `enable.ok`（read-error/invalid/empty 分别 alert）、reviewModeEffective inject、dirty/busy/reviewModeDraft；COPY-DECK 增关闭行/测试 on-empty/on-invalid→off、dirty→off。
4. **模型可用性先于 gate（R13-M1、R14-M2）**：`CuratorModelPort` 增 `available(): boolean`；rows/curator 包装器 `available: () => live port !== undefined`（不总是可用）；`#nominate`/`condense` 先 `model===undefined || !model.available()` → 保持现有 `NEEDS_LIVE_SESSION`/unavailable 与 `NOT_IMPLEMENTED`，**不读 gate**；再 `governanceGate()`；G0-11 走真实 rows（无 llm 时白名单 on 也不得误报 skipped）；condense 顺序：`available/NOT_IMPLEMENTED` → `readDoc`（`SKILL_NOT_FOUND` 优先于 gate，避免不存在的技能说成跳过）→ gate → model。
5. **治理路由与会话写入强制约束（R14-M4）**：`ModelRoute` 类型移入 **`shared/`**（`shared/model-whitelist.ts`，~8 行；domain/platform/rows/client 可 import，解除 platform→domain 类型依赖）；`platform/curator-model.ts` 返回 `ModelRoute`；`governanceGate` **必填**、无默认 allow-all（缺 gate 构造即抛/测试显式传 allow-all stub）；`complete(input, route: ModelRoute)` 的 route **必填**（无可选回退）；`merge-aux` 显式 `readGovernanceRoute(config)` 后传入并列入 §2/§6.1（只读复核，非改写路径）；缺 gate/缺 route 不放行；G0-11 加“缺 gate/漏 route 不放行”测试；运行期默认字面量只由 `readGovernanceRoute` 解析（config-schema 若有同值声明由测试锁定一致，不声称全仓只出现一次）。
6. **curator skipped 载体闭环（R13-M5、R14-M3）**：`report.llm` 增 `message?: string`（与 status/code）；`#nominate`/`condense` 被拒时把白话跳过句写入 `llm.message`，并并入 `run().message`/`summaryOf`；`normalizeCuratorRun` 保留 llm；`normalizeCurator` 读取最新 report 的 `llm.message`，工作台“上次结果”/`ResultCard` 显示；命令 `formatResult`/curator run 输出 message；自动 tick 结果通过 report 在 `curator report`/工作台可见（`status()` 不声称含 typed llm）；文案区分：自动/手动 curator run → `自动整理已跳过模型挑选：负责挑选的模型（{route}）不在白名单或名单无效。`；condense → `已跳过技能改写：负责改写的模型（{route}）不在白名单或名单无效；技能内容未改动，未写回。把该模型加入白名单或关闭白名单模式后可重试。`；诊断 `{op:'nominate'|'condense',route,reason}` → 对应白话；G0-11 自动 tick 端到端断言（报告+工作台+诊断）。
7. **prepend 边界与失败可观察（R13-M4、R14-M5）**：I4 精确化：`prepend:true` 保证相对**已注册的非 prepend 监听器与平台 approval**先 deny；多 prepend/加载顺序不保证绝对第一（auto-review 先 `await next()` 兼容；后注册 prepend ask 属 G0-3 实测边界）；最低宿主 rc5（auto-review 先例），旧宿主静默忽略第三参不在支持范围，release/docs 写明；G0-3 测两种注册顺序、后注册 prepend ask listener、dispose 回收；若失败，attach 不假装成功（无法检测忽略时以 G0 最低版本+回归测试锁定）。**attach-failed 可观察**：失败诊断之外，把白话放进抛出的 Error（`白名单写入保护未能启动；为避免无保护运行，相关功能未启动。请重启或查看启动错误日志。`）由 Loader/日志呈现；不再写“查看诊断”（runtime 失败时局部诊断不可读）；`runtime.apply-failed` 原有抛出保留。
8. **off 语义如实（R13-M3）**：off 走 legacy：不**预读** settings、不记白名单诊断、不改变既有 turnEnd/run/notice 自身的 settings 读取及失败诊断（如原有 `auto-review-delivery-failed`）；“off+settings 抛错”只对应选择性 key 故障；全 key 故障在 readWhitelist 即 readError，不 legacy。矩阵/测试写明。
9. **跳过诊断字段语义（R15-M3）**：`review.model-whitelist-skip` detail `{reason, roundModels, whitelist, disallowed}`（不再用含糊 `models/allowed`）；`roundModels`=本轮所有 assistant 路由；`whitelist`=快照合法名单；`disallowed`=roundModels 中不在 whitelist 的路由；not-allowed 白话只列 `disallowed`：`本轮使用了名单外的模型（{disallowed}；本轮模型：{roundModels}）`；单弱轮/混合轮/空/读错快照测试；诊断 `models` 只显示 route、截断≤80。
10. **readError/降级视图契约**：`readWhitelist` 签名统一 `readWhitelist(reader: WhitelistReader)`（`{get(key):unknown}`）；错误归因函数 `whitelistFailureReason(snapshot)`：`readError→'read-error'`，otherwise `'config-invalid'`；auto/aux/view/tool 全用；`ReviewService.view()` 降级返回（新增内部 `safeReviewView`，不改旧存储；`refreshFailure`/`degraded` 文案由 `ReviewPage` 已有刷新失败样式呈现）；`evaluateEnable` 修：`readError→read-error`；`state==='on-invalid' || invalidCount>0→invalid`；`count===0→empty`；否则 ok（修“mode 非布尔+合法非空”误 ok，R13-L3）。
11. **UI/文案闭环（R15-L1..L9、R14-L）**：
   - 统一「通过插件工具」所有承诺/状态/诊断/错误句（含 readError/empty/invalid/ReviewPage/Section/COPY-DECK）；不再写“通过插件写入/通过插件写”无“工具”。
   - 设计稿与 COPY-DECK 状态句逐字一致（优先级 3/4、关闭成功句等）；`更多说明` 改为“工作台与其他不经模型的操作不受影响；自动整理和手动整理里凡是用模型挑选或改写候选的步骤都会核对负责挑选的模型；不在名单只跳过该模型步骤”；`通过命令行或文件工具直接改磁盘文件、改数据库，或外部同步导入，不在本拦截范围`。
   - 面板加载中：已保存项按 ids 正常显示、不标“不可用/无法核对”；整体失败/无服务后已保存项标 `暂时无法核对`；provider failures 分支；整体失败时**不**再显示“请先配置提供方”；只有“目录 ready 且无 failures 且 groups 空”才显示空态；失败汇总+空 groups 显示 `暂时没有可新增的模型；已保存的仍保留。`。
   - 恢复默认：`dirty/busy` 时禁用并提示 `先保存或取消模型选择，再恢复默认。`；非空已保存+干净：按模式开/关确认（默认焦点 `取消`；Esc 关闭确认回触发按钮；确认后安全顺序/失败文案）；已保存空+有草稿（dirty）→ 同上禁用；已保存空+无草稿+mode on → `关闭白名单模式？`（仅关模式）；已保存空+无草稿+mode off → 禁用旁注 `没有可清空的模型。`；非空+草稿场景由 dirty 禁用覆盖（不直接清草稿）。
   - `reviewModeDraft` 的“已保存值”取同一次 `whitelistView.reviewMode`；等值清 draft；被拒清 draft；`恢复已保存值` 清草稿；面板 dirty 改运行位置提示 `先保存或取消模型选择，再修改运行位置。`；busy `正在保存，请稍候。`。
   - `readError` 面板冻结（见 #2）；`COPY-DECK` 增专用文案；`enable` 分派 read-error/invalid/empty；`on` 状态直接 off。
   - 前台解释/`当前会话（调试）`区分；390 chips 防溢出；诊断“本次运行期间保留，重启清空”；attach-failed 用启动错误日志文案；G0-11 验证默认治理路由（`deepseek-official/deepseek-v4-pro`，E2 none 不在设置卡）在 fresh profile 模型目录是否可勾选；若不可见，文档说明手工加入/选择方式，不能假设用户可点选（G0-11）。
12. **condense 类型化/顺序（R14-L）**：domain 定义 `CondenseWritePort {execute(...)}` 与 `CondenseResult`（`ok`/`skipped`/错误）；`commands.ts` 只做 `serviceOf('evolutionCurator').condense({name,dryRun,signal,write})`；`available→SKILL_NOT_FOUND→gate→model.complete(input,route)→空输出→dryRun/写回`；跳过不读/不写；`ctx.effect` 注册返回 disposer；`readWhitelist(reader)` 统一；文件清单含 `platform/merge-aux.ts`、`domain/curator/run.ts`、`client/models/curator.ts`、`Curator.tsx`、`Diagnostics.tsx`、`shared/model-whitelist.ts`。

### 0.4 第六轮（v8）修复清单（全部中阻塞 + 低项）

1. **degraded/readError 全链路（R16-M1/M2、R17-M1、R18-M2/M3）**：`ReviewViewPayload` 增 `degraded?: true`；`safeReviewView` **包住整个 view 组装（settings + analyze）**，任一失败返回最小降级数据；rows 仍尽量附 `whitelistView(readWhitelist, undefined, true)`；ReviewPage/Section 对 `readError || degraded` **短路**：只渲染专用文案+`重试`，**不渲染统计/发现/空态/开关/字段**；readError/degraded 时**隐藏**开关与字段（不是“禁用开关”——二值开关位置会泄露开/关）；不合成 `enabled=false` 当真实状态；`whitelistView(snapshot, reviewMode?, degraded?)` 的 reviewMode 可为 `null`（**不再用 `'aux'` fallback 做判定**）。degraded 文案：`复核配置读取失败：无法确认自动复核状态；模型通过插件工具写技能或记忆仍按白名单配置执行。请重试。`；readError 文案保持优先级 0；不再用 `refreshFailure`；G0-12 用真实 rows/全键/选择性 settings 失败断言不抛、不误显停用/空态。
2. **curator/condense 配置全坏范围收窄（R16-M2、R17-M2）**：采用**方案 B（已采纳）**：readError 只属于 review 自动/aux/view/写门；curator/condense 全键配置故障**沿用既有失败语义**（自动 tick 既有忽略/失败、手动命令报错；设置/治理路由无法解析 ⇒ 不调模型/不写；**不宣称** `MODEL_WHITELIST` skip、不写 skip 文案）；矩阵删“curator readError→skip”；`readGovernanceRoute(config)` 可抛（沿用既有错误）；`governanceGate` 只在配置可读时提供 route；`available()` **只探测 llm**；`createCuratorModelPort(llm)` 不再收 config；G0-11 测可读配置白名单；G0-12 测全键失败时 curator 既有失败语义；copy/更多说明不承诺 curator readError skip。
3. **自动 tick skipped 到工作台/报告的载体（R16-M3、R17-M3、R18-M1）**：`shared/contract.ts` `CuratorViewData` 增 `llm?: {status, code?, message?}`；`platform/routes.ts` 的 `curator.view` 从 `svc.report()` 取最新 report.llm 安全子集返回；`normalizeCurator`/`Curator.tsx` 消费并显示“上次结果”message；`curator report` 命令输出白话 `llm.message`（无则既有 JSON/格式）；`summaryOf`/run.message 保留；`normalizeCuratorRun` 保留 llm；手动 ResultCard 显示 message（不二选一）；G0-11 断言自动 tick 后 `curator.view`/工作台 DOM 可见跳过句；`routes.ts`/`shared/contract.ts`/client 改动与预算列入 §6。
4. **condense 顺序与文案（R16-M4、R18-M5）**：condense 允许 gate 前**一次 `readDoc` 存在性读取**（不修改、不写；`SKILL_NOT_FOUND` 优先）；gate 拒绝后不再读/不写/不调模型；G0-11 断言 `complete` 0、`write.execute` 0、artifact 不变、`readDoc` ≤1；文案区分：nominate/run→`自动整理已跳过模型挑选：负责挑选的模型（{route}）不在白名单或名单无效`；condense→`已跳过技能改写：负责改写的模型（{route}）不在白名单或名单无效；技能内容未改动，未写回。把该模型加入白名单或关闭白名单模式后可重试。`；诊断按 `op` 分支；更多说明点名 `手动压缩技能（/evolution condense）`、`命令行/脚本/run_code`、`读取记忆视图`；COPY §2/§4/§6 同步。
5. **整体目录失败范围（R18-M4）**：整体失败时**目录状态/候选区**只显示失败+重试；**已保存条目分组仍显示**且可取消勾选；保存仍可用（保存已保存集合/规范化修复/取消移除；绝不清空）；不显示空 groups/“请先配置提供方”。
6. **前台优先 / I1 例外 / 键与文案细节（R16 低、R17 低、R18 低）**：auto-delivery 在 `off` 之后、readError/settings 之前先判前台：**非前台（子代理/job child）静默返回**（不记诊断、不调 turnEnd；即使全键读错也无 skip 诊断；写门独立 fail-closed）；I1 注明：off 仅指可读 mode false/undefined；全键 readError 属 fail-closed 非 off；关闭前已入队带 pinned 的旧 aux 关闭后仍用 pinned（文档/矩阵）；`routeKey=JSON.stringify([provider,model])`；on-invalid 文案去“已开启”，用 `模型白名单配置无效：自动复核不会运行，模型通过插件工具写入也会被拒绝`（非布尔 mode 不谎称开）；skip 白话统一 `（本轮模型：{roundModels 或 “未知”}）`，not-allowed 只列差集，截断用 `roundModels/whitelist/disallowed` 各自总长≤80，删除旧 `models` 措辞；`reviewMode` null 替 `'aux'` fallback。
7. **恢复/保存/面板边界文案（R18 低）**：新增 `清空模型白名单失败，请重试。`、`关闭白名单模式失败，请重试。`、busy `正在保存，请稍候。`、面板 readError 重试成功 `已重新读取配置；未保存的修改已丢弃。`（重试成功即关面板并丢弃草稿）、回读失败 `保存结果未确认，请刷新后核对；未保存的修改仍保留。`、仅坏条目 dirty 确认 `放弃修复无效的模型名单？`；`<action>` 缺失/非法在 skill_manage 模板用 `action=unknown`（memory 无 action）；诊断 toolText `未指定动作`；ResultCard 显示 message；disabled 优先于 inject 的说明保留。
8. **G0/发布/边界（R16/R17/R18）**：G0-12 改为“正常启动后故障注入/rows harness”；启动期 `rows/runtime.ts:51` 失败单列（属启动失败）；G0-5/G0-7 结果回写 docs/runbook；G0-11 默认治理路由不可见时明确路径：在 DSH 模型提供方加入/启用 `deepseek-official/deepseek-v4-pro`，或在设置把 `curatorProvider/curatorModel` 配成名单内且目录可见的模型；仍不可见→G0-11 不通过、停下升版，不假设可点选；`createCuratorModelPort(llm)` 只探测 llm；attach 在调用 effect 前检查 `ctx.on/ctx.effect`；`auto-delivery` 统一 `ackDelivery` 注入（不双入口）；condense 依赖 `evolutionCurator` 行（标准 all/host 恒含）；rc4-clean 也有 prepend 源码（未真机），不写“旧宿主实测”；**真实模型证据为发布硬门（用户“真机验收才算过”），拿不到不发布，除非用户明确豁免**；预算：shared 实际 +15–25、rows ~1443–1453 实测。

### 0.5 第七轮（v9）修复清单（全部中阻塞 + 高 + 低项）

1. **发布硬门统一（R21-H1）**：删除 §8 Slice 3 “拿不到则发布说明标未验证真实模型”旧句；统一为 **拿不到真实模型证据不发布，除非用户明确豁免，且发布记录写明豁免范围**；COPY/§9 同步。
2. **degraded 契约清理（R20-M1、R21-M1）**：§3.6 旧句“enabled=false/refreshFailure/whitelistView(...,'aux')”删除；`ReviewViewPayload` 改 **判别式**：正常字段完整，降级为 `{degraded:true, whitelist?:...}`（不合成 enabled/统计/aux）；`safeReviewView` 包 settings+analyze 全组装；rows 一律 `whitelistView(snapshot, degraded ? undefined : v.mode, degraded)`；`degraded` 是服务端唯一标记，ReviewPage/Section 只认它并短路只重试；与 query 层 `refreshFailure` 边界：`refreshFailure` 仅旧数据刷新失败提示，`degraded` 优先短路；不显示“仍显示上次读取内容”假话；补 shared 契约清单（degraded/CuratorViewData.llm）；G0-12 DOM。
3. **curator/condense 选择性 readError 与 off 路由（R20-M2、R21-M5、R19-M1）**：区分 **全键配置故障**（既有失败语义）与 **仅白名单键坏/readError 而 curator 设置与治理路由可读**：后者 gate 必须拒绝并给 reason；`governanceGate` 返回 **total** `{allowed:boolean; route?:ModelRoute; reason?:'read-error'|'config-invalid'|'empty-list'|'not-allowed'}`；**off 时 gate 返回 `{allowed:true}` 且不解析 route**（保留 0.78 旧行为：端口内 helper 解析、选择性 curatorProvider/Model 读错由端口既有 try/catch 降级为 NEEDS_LIVE_SESSION、确定性规则照常；不得因 gate 强求 route 把自动 tick 打挂）；on 时 `readGovernanceRoute(config)` 抛错→deny `read-error`；on 合法且 route∈models→allow(route)；on-empty→deny empty-list；on-invalid/readError→deny read-error；on-invalid/坏→deny config-invalid；不在 models→deny not-allowed。`complete(input, route?)`：**on 允许路径 route 必填并传入**；off 允许路径无 route，调用 `complete(input)` 走端口旧 helper/try 降级；merge-aux 显式 route；拒绝时 route 可省。`#nominate`/condense 被拒：不调模型/不再读不写/artifact 不变；reason 专用白话（read-error/config-invalid/empty/not-allowed；nominate/condense 各自文案+下一步）；诊断 `{op,route?,reason}`；G0-12 断言 selective whitelist 键错 0 调用/0 写入/artifact 不变；选择性 curatorProvider/Model 错+off 保持旧行为；全键故障不宣称 skip；G0-11 反向断言。
4. **route 级降级/查看器保护（R19-M2）**：`platform/routes.ts` 的 `feedbackViewOf(deps)` 失败→空 feedback + `degraded:true`，不得让整个 `review.view` 拒绝；`curator.view` 新增 `svc.report()` try/catch，失败→不返回 `llm`（其余 `curator.view` 正常，不拖垮整理页）；`review.view`/查询本身失败或旧缓存：Section 显式显示 degraded/readError+重试（`viewStatus`：loading→`正在读取白名单状态…`；error→degraded/readError 只重试），**不得隐藏子节或把旧值当实时**；G0-12/G0-11 各补一条。
5. **保存失败 vs 回读失败（R21-M2）**：写调用失败→`保存失败，请重试。`（保草稿/面板，可重试）；写成功但回读失败→`保存结果未确认，请刷新后核对；未保存的修改仍保留。`（不盲重试；保留草稿、可刷新/取消）；两场景独立测试/COPY 行；面板 readError 文案改为 `暂时无法读取模型白名单配置，不能保存修改；已保存的内容没有被改动。可以重试，或关闭面板（不保存）。`（不再写“请关闭面板后重试”，与面板内重试/自动关面板一致）。
6. **恢复默认空/坏/草稿语义（R21-M3）**：重置的“空”=`count===0 && invalidCount===0`；`invalidCount>0` 走非空清空确认与成功句（mode on `关闭白名单模式并清空模型白名单？`→`已关闭白名单模式并清空模型白名单。`；mode off `清空模型白名单？`→`已清空模型白名单。`）；`["bad"]` 不显示“没有可清空的模型”；dirty 规则：`draft !== savedValid`（用户改了勾选）或 busy 时重置禁用提示；**仅 `invalidCount>0` 且 `draft===savedValid`（修复态）允许重置**（显式放弃坏值；确认后清空/关模式），使“可以打开选择模型重新保存，或恢复默认”成立；面板干净时重置成功后关面板/清草稿/`已选 0`；`关闭白名单模式？`（空+mode on）默认焦点 `取消`/Esc 回按钮；busy 恢复默认提示 `正在保存，请稍候。`（不混 dirty 句）；测试 `["bad"]`/空/草稿/模式×。
7. **非布尔 mode 的开关真值（R21-M4）**：`whitelistView` 增 `modeOn: true|false|null`（仅 raw mode===true→true；字面 false/undefined→false；非布尔/readError→null）；`state` 仍 off/on/on-empty/on-invalid；开关：`readError||degraded||modeOn===null`→**隐藏开关/字段**（非布尔 mode 不谎称开/关、不写 false）；`modeOn===true`→显示已开启，点击直接 `set mode=false`（含 on-empty/on-invalid(mode true) 坏名单；仅 busy 阻止；dirty 可关）；`modeOn===false`→显示已关闭，点击走 off→on 校验（enable/readError/invalid/empty/inject/dirty）。`evaluateEnable` 不变；测试非布尔 mode（开关隐藏+invalid 文案+不写 false）、mode true+坏名单（开关开启可关）、mode false+坏名单（开关关闭、点击 invalid）、mode null 无开关。
8. **预算/函数闭合（R20-M3）**：rows 目标 **≤1460**（实测估算 1443–1453；超 1460 兜底再迁 `runDeep` 等 helper 或停下 DCR）；`SettingsPage` 可增长但 **≤100**（不新增 ≥80 函数；ge80 计数保持 29/30；优先抽 `SettingsLayout` 保持 ≤90）；shared 逐项：`shared/model-whitelist.ts` 8–12 + `ReviewViewPayload` degraded/whitelist 6–10 + `CuratorViewData.llm` 3–5 + V1 catalog 2–4 = +19–31（余 53，够）；scripts 计入 verify-parity V1 硬编码 360/99/44 修改（~10–20 行）后仍 ≤8000；G0-10 AST 实测；预算表同步。
9. **低项/边界（R19、R20、R21）**：
   - skip 白话单一口径：`自动复核已跳过：{plainReason}（本轮模型：{roundModels 或 “未知”}）`；not-allowed→`本轮使用了名单外的模型：{disallowed}。`（外层不再重复“本轮模型”）；截断 fields `roundModels/whitelist/disallowed` 各自总长≤80；删除旧 `models` 措辞。
   - 自动 tick 显示：**`llm.message` 为唯一显示载体**；`run().message` 并入以便手动/命令；`summaryOf` 不承担 skip 文案；`plainCuratorSummary` 遇 skip message 原样保留不吞后缀；`lastResult` 优先 `data.llm.message`；`CuratorViewData.llm`/ResultCard/工作台“上次结果”/`curator report` 读取它；`status()` 不声称含 typed llm；nominate skip 句补下一步 `可把该模型加入白名单或关闭白名单模式后重试。`。
   - `evaluateDelivery` 纯函数顺序与编排：auto-delivery 先处理 off/前台/readError/settings 后把归一 `reviewEnabled/reviewMode` 传给 `evaluateDelivery`；纯函数保留 off→reviewEnabled===false→foreground→inject 顺序；两处语义由测试对齐（非前台/停用均无 plan/无诊断）；`whitelistFailureReason` 所有调用点统一 helper，不内联三元。
   - attach 伪代码：**先**检查 `ctx.on/ctx.effect` 存在，再调用 `ctx.effect(register)`；返回 disposer；auto-delivery 统一 `ackDelivery` 注入（不双入口）。
   - degraded 与 `refreshFailure`/`feedbackViewOf` 边界写明（见 #2/#4）；condense `#settings()` 读取（maxTokens/timeout）在 full config 故障时沿用既有失败；dry-run 成功仍返回压缩后 `content`（不写回）；V1 基线是显式 DCR：改 `verify-parity` 的 360/99/44 硬编码并重算 sha，非既成机制。
   - `更多说明` 已点名 condense/run_code/脚本/读记忆；COPY key 数改“约 100–130 条（§2.2 已约 60+；以实现前逐条 key 清单为准）”；G0-5/G0-7 结果回写 §8 与 §8.1；G0-11 默认治理路由不可见时：`curatorProvider/curatorModel` 是 E2 none、不在设置卡——只能改 profile 配置或让默认模型提供方在目录可见；不写“在设置页改”；仍不可见→G0-11 不通过、停下升版；G0-11 自动 tick 用例须显式启用 `curator.llmReview` 并走真实 tick 路径（绕过 first-run-deferred/interval 门，不能空过）；tick 的 `readCuratorSettings` 同步抛属既有失败语义（不属白名单 skip）。
   - Section view 数据源：controller 经现有 workbench `review.view`（`q.review`）取 `whitelist`，加载中显示 `正在读取白名单状态…` 并暂时禁用开关/字段；查询失败→按 degraded/readError 文案+重试；不静默隐藏子节；保存/切换/重置/重试后刷新 view 并回读；G0-7 真机。
   - `createCuratorModelPort(llm)` 调用点/`CuratorService` 测试 stub 全量补 gate/available/route 形态；merge-aux 仍显式 route；`complete(input, route?)` off 允许无 route 走旧 helper。

## 1. 范围、不变量与边界

### 1.1 一句话机制

**自动复核**：仅前台会话 completed 轮、该轮所有实际提交的 `assistant/message.source` 路由全在白名单才触发，由最后路由 P 执行 aux；否则不触发、不记债务、不通知（`not-foreground` 不记诊断）。**写入**：`memory`/`skill_manage` 写调用在 root `tools/pre-execute`（prepend）被拦；归属模型（aux pinned/UNKNOWN；否则 `lastUsed`→`requestHeader()`）不允许→拒绝并给完整可行动英文错误。**curator**：自动 tick、手动 curator run、工作台 curator.run、`/evolution condense` 的模型步骤都经同一 domain gate；不在名单/名单无效→skip（确定性规则照常；merge 不管）。**默认关闭**与 0.78.0 完全一致。

### 1.2 不变量

- **I1 关闭无副作用（边界注记）**：snapshot off（仅指可读且 mode 字面 false/undefined）→ `evaluateDelivery` 首分支 legacy：不预读 settings、不看 routes/started/foreground/reviewMode/名单、不记白名单诊断、调现有 turnEnd（其自身读取/失败/原有诊断保留）、aux 无 pinned（旧 current()）；写门 allow；curator/condense 不门控。**全键 readError 属 fail-closed 非 off**；关闭白名单前已入队且带 pinned 的旧 aux 在关闭后仍用 pinned（保留强轮入队时的模型，不属于“关闭前无此队列”的旧行为；文档/矩阵写明）。
- **I2 强轮次才自动复盘**：仅 completed 前台轮、state='on'、所有 assistant 路由非空且在白名单→allow，pinned=last；否则不调 turnEnd、不增/耗债务/不改 completion/不通知（not-foreground 无诊断）；`reviewEnabled=false` 走现有 turnEnd 无白名单诊断；非 completed 一律现有 turnEnd。
- **I3 谁执行谁受限**：aux 由 pinned P 或 UNKNOWN；工具归属：aux 内 ALS（pinned/UNKNOWN），其他 `lastUsed`→`requestHeader()`；不用 current/pending；UNKNOWN on 时 deny model-unknown、off 忽略。
- **I4 写入拒绝时序（精确）**：root `tools/pre-execute` 以 `prepend:true` 注册；保证相对**已注册的非 prepend 监听器与平台 approval/ask** 先 deny；多 prepend 间顺序依赖加载顺序（auto-review 先 `await next()` 兼容；后注册 prepend ask 属 G0-3 实测边界）；最低宿主 rc5；prepend 注册失败/不支持→attach-failed（诊断+启动错误）+runtime apply 失败；被拒不产生 DB/file 写入；threat/budget/approval/保护顺序不变；不声称跨所有扩展的绝对第一。
- **I5 fail-closed 五场景**：① 读成功且 mode 字面 false/undefined → off（即使名单坏）；② mode true+合法非空 → on；③ mode true+空 → on-empty；④ mode true+坏值/非布尔/读取抛错 → on-invalid（`readError` 独立）；⑤ review 行/模块未激活（读返回 undefined）→ off（UI/自动复核随模块关闭；G0-9 留证）。仅 ①② 放行；on-empty/on-invalid/readError 拒写/跳过；不宣称无条件 fail-closed。
- **I6 边界**：不经模型的用户动作（`/evolution skill undo|restore|pin|unpin`、`/graph edit|delete` 等）、审批/拒绝、迁移、merge 命令不拦；curator 所有模型挑选/改写（自动 tick、手动 curator run、工作台 curator.run、`/evolution condense`）过治理路由门（gate 必填、route 同一次解析）；确定性规则照常；只读/搜索不拦仍记 usage/read-evidence；`feedback`/`pin`/`unpin` 属写；手动 review/learn 弱写仍拒；`--deep`/nominate job prompt 只读，job child 工具面 G0-8。
- **I7 配置不丢**：目录/刷新/失败/只读/冲突/取消不自动改/清名单；仅显式保存移除或确认恢复默认才清；坏条目保留原值直到显式修复；目录失败仍可移除已保存项；readError 不写任何内容。
- **I8 不自动跨字段写、不新增 row/card/route/error code、不改平台；不双写/不跨行复制（写门跨行只读 review 配置）；client 只消费 view；单一快照权威；治理 gate 必填；ModelRoute 类型在 shared，platform 不 import domain。**

### 1.3 边界（写入 UI 更多说明、COPY-DECK、docs/发布记录）

- 白名单 = **自动复核 + 通过插件写入工具（memory/skill_manage）+ curator 的模型挑选/改写步骤**；**不拦** shell/文件编辑/run_code 直接改物化技能/记忆文件/DB、外部编辑经 external sync 导入（`docs/features.md:47,59`、`docs/security-and-operations.md:3-12`）；不改平台文件/沙箱权限；文案只用「通过插件工具」。
- 只读/搜索不拦；usage/read-evidence 仍记；`feedback` 属写。
- 前台：`header.origin !== 'subagent' && !isJobChildSession`；side/rewind 视为前台；子代理/job child 不触发（不记诊断）；写门对所有会话按自身模型；off 保留现有行为；G0-8/G0-14。
- curator：所有模型步骤门控（自动/手动 run/工作台/condense）；确定性规则照常；merge 不管；用户非模型动作不拦；跳过文案区分 nominate/condense，报告/工作台/命令可见；失败不显示为模型不可用；G0-11。
- review 模块未激活/读返回 undefined→off（随模块关闭）；读取抛错→readError（优先级 0；UI 冻结只允许重试/关闭）；标准 all/host 恒含；G0-9。
- `reviewEnabled=false`+白名单 on：自动复核停用；写门/curator 门仍按快照；复核页/Section 说明。
- diagnostics 200 条进程内不持久；not-foreground 不记；不展示 lastSkip；诊断页/文档写明“本次运行期间保留，重启清空”；attach-failed 走启动错误日志，不依赖局部诊断。
- 真实模型/桌面/8 语母语/390/暗色/读屏未验；发布门槛 §8。

## 2. 源码事实（v7 补充）

- 既有：`assistant/message.source`（`agent.ts:548-575`、`message.ts:192-195`）；失败重试仅 attempt；`request/header` 仅变化时（`agent.ts:657-673`）；`sessionProjections.lastUsed`（`model-selection.ts:73-91`、`session-projection/index.ts:561-579`）；`requestHeader()`（`session.ts:189`）；`tools/pre-execute`/deny/info（`events.ts:18`、`contracts.ts:249-330,473-485`、`pipeline.ts:312-340`）；`review.settings()` 归一（`service.ts:52-55,66-67`）且不 catch；`liveConfigPort.get` 的 `entries()` 故障时全键一起抛（`row-kit.ts:105-122`）；`view()` 第一行 `settings()` 会抛（`service.ts:588`）；`ackDelivery(false)` 仅回滚 completion one-shot（`:310-324`；aux cadence 保留 `:467-473,516`）；`attachToolEvents` ctx.on 缺失静默（`tool-events.ts:363-366`）；`RowContext` 无 on（`row-kit.ts:18-23`）。
- prepend：rc5 支持 `ctx.on('tools/pre-execute', handler, {prepend:true})`（auto-review `index.ts:745-785` 先例）；prepend 仅排在已注册 listener 前；后注册 prepend ask 顺序未由平台保证（G0-3）；旧宿主忽略第三参不可检测→最低版本+回归。
- condense/curator：`platform/commands.ts:402-428` 原直接建端口/complete/写；`commands.ts:304-306`、`routes.ts:499` 走 `service.run`；`rows/curator.ts:38-44` 始终传惰性 model 包装器（`model===undefined` 生产不成立）；`platform/curator-model.ts:14-25` 在 complete 内读配置/内联默认；`platform/merge-aux.ts:19-31` 调 port；`report.ts:100` 无 skipped；`service.ts:392-393` message 固定“完成：…”；`service.ts:414` llm；`run.ts:249-251`；`client/models/curator.ts:36-52` `normalizeCuratorRun` 丢 llm；`normalizeCurator` 不读 report；`Curator.tsx:45-72,112,127,145`；`commands.ts:145-153` 只打印 message；`summaryOf` 不含 llm。
- diagnostics：`domain/policy/ports.ts:26-33` detail:string；`routes.ts:80`；`Diagnostics.tsx:116` 只显示 raw；`diagnostics.ts:173-179` 无 plain/动态 `t(AREA_PLAIN[var])`；200 条 `ports.ts:32-55`。
- 运行位置：`SettingsField.tsx:58-63` 改回已保存值隐藏 Save 但 drafts 保留；`settings-ops.ts` 仅保存/恢复清 draft；`reviewModeDraft` 需按 `whitelistView.reviewMode`（同次 review view）比较。
- 配置：`runtimeConfig` 仅 commands；`liveConfigPort` `<row>.<field>`；`config-schema` 可能已有治理路由默认声明（G0-11 与 `readGovernanceRoute` 锁定一致，不声称全仓仅一处）。
- 预算：rows 1492/1500、platform 3891/4000、domain 18928/30000、shared 2659/2712、client 8192/10000、maxFile 598/600、fn.ge80 29/30、row apply 160/200、`createReviewPorts` 98/100、`SettingsPage` 80、ReviewPage 85、buildRunChecks 90、tests.maxSpec 922/1000、scripts 7404/8000；review.ts 227 非空行，迁出 deliver 40+helpers ~30 后约 1422，加接线/runtime/curator 约 1438–1448；shared 需新增 `shared/model-whitelist.ts` ~8 行，仍余 ~45。
- C2：99/44/360/14-39-44-2（`verify-parity.mjs:15,65,152-153,169,514-540,626-640,659-661`）；mechanisms G0。

## 3. 核心设计

### 3.1 配置与唯一快照（domain `model-whitelist/model.ts` + `policy.ts`；类型在 shared）

- `shared/model-whitelist.ts`（~8–12 行）：`ModelRoute {provider,model}`（types only；domain/platform/rows/client 可 import，解除 platform→domain 类型依赖）。
- 字段追加 `reviewConfig` 末尾（volatile）：`review.modelWhitelistMode` 宽松叶子 `z.any().default(false).volatile()`；`review.modelWhitelist` 宽松数组 `z.array(z.unknown()).default([]).volatile()`（G0-6；若需类型化叶子用覆盖合法 JSON 标量/数组的 union，仍不让坏值拒载 row）。
- **`readWhitelist(reader: WhitelistReader)`**（唯一读/解析；`WhitelistReader={get(key:string):unknown}`；捕获异常）→ `WhitelistSnapshot {state, models, count, invalidCount, readError?:true}`：
  - 任一 get 抛错 → on-invalid、models=[]、count=0、invalidCount=1、readError:true。
  - 成功：mode 字面 false/undefined → 解析 list（合法子集/坏数）→ state off（off 不因 list 坏拒绝；UI 中性修复提示）；mode 字面 true → 继续；其他类型 → on-invalid（合法 list 子集/坏数）。
  - list：undefined→[]；数组→逐项校验 `{provider,model}` 非空字符串（trim、忽略多余字段），保序去重（`routeKey=JSON.stringify([trim(provider), trim(model)])`，大小写敏感，无拼接碰撞）；任何坏条目→on-invalid（models=合法子集、invalidCount=坏数）；非数组→on-invalid（models=[]、invalidCount=1）；mode true+合法非空→on；true+空→on-empty。
- **`evaluateEnable(snapshot)`**：`readError`→`{ok:false,reason:'read-error'}`；`state==='on-invalid' || invalidCount>0`→`{ok:false,reason:'invalid'}`；`count===0`→`{ok:false,reason:'empty'}`；否则 `{ok:true}`（不看 state；off+合法非空可开；修非布尔 mode 误 ok）。
- 所有规则只在此：`evaluateDelivery`/`evaluateToolGate`/`evaluateGovernanceRoute`/`whitelistView` 吃 snapshot；aux 入口只读 snapshot；无第二解析；client 不解析配置。
- 配置在线生效；只经 review 行 configForms 写；默认不写 patch；关闭/恢复失败不删名单；`E3_DEFAULTS.review` 两默认；两字段在 reviewConfig 末尾且与 PARAM_CARDS 顺序一致；G0-6/G0-10。

### 3.2 轮次捕获与自动交付（domain `turn.ts` + `turn-accumulator.ts` + `auto-delivery.ts`）

- **路由记录**：所有会话（含非 audited；bounded TTL/cap；复用/同型 TTL store）在 `attachToolEvents` listener `normalizeSessionFeedEvent` 后、`sessionAudited` 早退前喂 `routeTracker.observe(sessionId, normalized)`：turn-start→`{started:true,routes:[],last}`；assistant-message→`data.message.source`（kind model、provider/model 非空）保序去重、更新 last；无记录→`started:false` 累计；turn-end→同步 `take`+删除（无论 audited/completed）；TTL/cap 清理；不新增 raw；不改 tool-events。
- **前台**：`foreground = session.header?.origin !== 'subagent' && !isJobChildSession(sessionId)`；rows 注入 `isForeground`；side/rewind 视为前台；G0-8/G0-14。
- **`evaluateDelivery(snapshot, {started,routes,last,foreground,reviewEnabled,reviewMode})`**：
  1. `snapshot.state==='off'` → `legacy`。
  2. `reviewEnabled===false` → `off-by-switch`。
  3. foreground!==true → `{kind:'skip',reason:'not-foreground'}`（不记诊断）。
  4. reviewMode==='inject' → `requires-aux`。
  5. started!==true || routes空 || !last → `model-unknown`。
  6. state on-invalid → (`snapshot.readError ? 'read-error' : 'config-invalid'`)；on-empty→`empty-list`；任一 route 不在 models→`not-allowed`；否则 `{kind:'allow',pinned:last}`。
- **`auto-delivery.ts` deps**：`{review, auxQueue, diagnostics, now, isForeground, readWhitelist, injectNotice, ackDelivery}`（rows 注入 `injectNotice`；domain 不 get('agents')）。`deliverCompletedTurn(deps,{sessionId,session,reasonKind,messages,routes})`：
  - 非 completed：直接既有 `review.turnEnd` 返回（不记白名单诊断；原 notice/aborted/pending debt 行为；settings 读取/失败属既有服务）。
  - 先 `snapshot=readWhitelist()`；`off` → legacy（既有 `review.turnEnd`；aux push `model:undefined`；**不预读 settings**、不记白名单诊断；turnEnd 自身可能读/失败，按原样记 `auto-review-delivery-failed`）；**非 off 时先判前台**：`!isForeground` → **静默 return**（不记诊断、不调 turnEnd、不读 settings；即使全键读错也无 skip 诊断；写门独立 fail-closed）；前台且 **`snapshot.readError`** → 记 skip `read-error`、清理 accumulators、**不调 turnEnd/不读 settings**、return；前台非 readError → `try review.settings()`，抛错→按 `whitelistFailureReason(snapshot)` skip+诊断+清理+return（不调 turnEnd）。
  - `off-by-switch`：既有 turnEnd（无 plan）；无白名单诊断。
  - `skip`：`not-foreground` 不写诊断；其他 reason 写 `review.model-whitelist-skip`（`{reason,roundModels,whitelist,disallowed}`，序列化前截断）；清理 accumulators；**不调 turnEnd**；return。completed 弱/非前台：不结算既有 inject notice window（留待允许强轮/off）、不合并 pending/aborted debt、不增 completion；重启不变；测试锁定。
  - `allow`：`review.turnEnd`；aux plan→`auxQueue.push(..., model:pinned)`；inject plan 且快照仍非 off→不注入、`ackDelivery(sessionId,plan,false)`、记 requires-aux、return；快照 off→现有逻辑。
- **rows/review 只接线**：stores/queue/listener（normalize→routeTracker.observe→sessionAudited 早退→accumulator→auto-delivery→清理）/view 包 `whitelistView(snapshot, v.mode, degraded)`（同一次 review view 的 mode，degraded 时 null）/queue readWhitelist；目标 rows ≤1450。
- **aux/ALS**：
  - `context.ts`：`AsyncLocalStorage<ModelRoute|UNKNOWN>`；`ReviewService.run` 外层始终 `runWithReviewModel(modelRoute ?? UNKNOWN, ...)`。
  - `PendingAux.model?`；`createAuxQueue` deps 增 `readWhitelist`；`deliverAuxReview` 入参 `model`/`readWhitelist`（queue 传，不进 PendingAux）。
  - 入口：先 `snapshot=readWhitelist()`；**`snapshot.readError`→skip `read-error`+ack(false)+诊断+return（不读 settings/不调 LLM/不通知）**；`off`→旧行为（有 pinned 用 pinned/无 pinned current()；**不预读 settings**；既有 notice 读取/失败按旧）；否则 `try review.settings()`，抛错→按 `whitelistFailureReason(snapshot)` skip+ack(false)+诊断+return；再 reviewEnabled===false→review-disabled；inject→requires-aux；on-empty→empty-list；on-invalid→config-invalid（该分支 readError 已提前）；!model→no-pinned；不在 models→not-allowed；skip 均不调 LLM/不通知/ack(false)/诊断；allow→`createPorts(llm,agent,tools,model)`→`review.run({modelRoute:model})`。
  - `ackDelivery(false)`：aux cadence 债务保留、completion one-shot 回滚；下一允许强轮再排；不产生 notice。
  - `review-aux` `createReviewPorts(llm,agent,tools,selection?)` 用 `selection ?? current()`；98–100 行；运行中开模式旧 aux 写被 UNKNOWN 拒；off 哨兵忽略。

### 3.3 写入门禁（runtime 挂载；prepend；platform 无白名单逻辑）

- **挂载**：`rows/runtime.ts` apply 内 `ctx.provide('evolution', host)` **前**调用 `attachModelPolicyGate(ctx,deps)`；失败诊断+**抛出白话 Error**，runtime apply 失败（不提供 `evolution`，memory/skill 行不挂载；不出现无门运行）；deps：`get`（读 sessionProjections）、`diagnostics`、`currentReviewModel`、`evaluateToolGate:(call)=>domainEvaluateToolGate(readWhitelist(config),call)`；platform 不传/不读 config、不维护工具名单。
- **platform/model-policy.ts**（~35–50；不 import domain）：`ctx.effect(() => { if (typeof ctx.on!=='function'||typeof ctx.effect!=='function') throw; ctx.on('tools/pre-execute', handler, {prepend:true}); return dispose })`；缺失/不支持/抛错→`attach-failed` 诊断+throw（Error 文案见 COPY-DECK §4；不依赖局部诊断可读）；handler 对每个 tool：采 `{tool,args,pinned,lastUsed,requestHeader}`（校验/异常→null；不读 current/pending）→`evaluateToolGate(call)`；allow→next；deny→诊断（detail=JSON string）+`{kind:'deny',reason,info:{name:'EvolutionError',code:'PROTECTED',reason:'model-whitelist'}}`；不误调 next。
- **domain `evaluateToolGate(snapshot, call)`**：off→allow；受管工具仅 memory、skill_manage；skill_manage action∈{inspect,list,review}→allow（只读），其余/缺失/非字符串/未知/feedback/pin/unpin/extract→写；memory 全写；其它 allow；路由：pinned===UNKNOWN→undefined；pinned route→用；否则 lastUsed→requestHeader→undefined；判定：on-invalid→(`snapshot.readError?'read-error':'config-invalid'`)；on-empty→empty-list；route undefined→model-unknown；不在 models→not-allowed；on 命中→allow；返回 `{allow:true}` 或 `{allow:false,reasonCode,reason:<完整模板>,diagnostic:{tool,action?,model,reason}}`；reasonCode ∈ not-allowed/model-unknown/empty-list/config-invalid/read-error；模板 COPY-DECK §5（全部含 [PROTECTED]/双语路径/tool/action/model或unknown/do not retry；无省略号）。
- 覆盖 native/PTC/aux/无 agent；readError/坏/未知拒；只读/其它放行；不改工具描述/schema/assets；无新 error code。
- **ALS**：aux 内 pinned/UNKNOWN 优先；foreground/PTC 投影 lastUsed→requestHeader；current/pending 永不参与。

### 3.4 仅 aux、curator（含 condense）、手动路径

- **仅 aux**：只接受 aux；reviewMode 取 `review.settings()` 归一；UI 阻止/提示/实际值/改为插件内辅助/恢复已保存值；关闭不自动回滚；手工 inject+白名单：自动复核不运行、写门/curator 门仍生效；页头/Section §3.6。
- **治理路由/端口**：`shared/model-whitelist.ts` 的 `ModelRoute`；`platform/curator-model.ts` 唯一 `readGovernanceRoute(config): ModelRoute`；`createCuratorModelPort(llm)` 返回 `{available():boolean; complete(input, route:ModelRoute):Promise<...>}`（**route 必填**）；`merge-aux` 显式 `readGovernanceRoute(config)` 后传给 `complete`（只读复核；列入 §6.1；不是改写路径）；`CuratorService` deps **`governanceGate` 必填**：`{(): {allowed:boolean; route:ModelRoute; reason?:string}}`，无默认 allow-all（测试显式 allow-all stub；缺 gate 构造抛错）。
- **`CuratorService.#nominate`**：先 `model===undefined || !model.available()` → 现有 `NEEDS_LIVE_SESSION`/unavailable（gate 前）；配置全坏时 `#settings()`/`readGovernanceRoute` 沿用既有错误（不会进入 gate/skip；不调模型/不写）；再 `gate()`；拒绝→不调模型、`llm={enabled:true,status:'skipped',code:'MODEL_WHITELIST',message:<nominate 文案>}`、诊断 `curator.model-whitelist-skip {op:'nominate',route,reason}`、确定性规则照常；`run().message`/`summaryOf` 并入 message；允许→`model.complete(input, gate.route)`（同一次解析 route）。
- **`CuratorService.condense`**（domain）：输入 `{name,dryRun,signal,write:CondenseWritePort}`；顺序：`model===undefined||!model.available()`→`NOT_IMPLEMENTED`（优先）→ `skill.readDoc`（缺失→`SKILL_NOT_FOUND`，先于 gate；**仅一次存在性读取**）→ `gate()`；拒绝→不调模型、**不再读/不写**（gate 前仅允许一次 readDoc 存在性读取）、`skipped/MODEL_WHITELIST`+condense 文案+诊断 `{op:'condense',route,reason}`、dry-run 同样不调；允许→`model.complete({prompt,...}, gate.route)`→空输出错误→dryRun 输出/`write.execute(update)`；结果类型 `CondenseResult`；`commands.ts` 只 `serviceOf('evolutionCurator').condense({name,dryRun,signal,write:deps.write})`（不建端口/不调模型/不写）。
- **覆盖**：自动 tick、手动 `/evolution curator run`、工作台 `curator.run`、`/evolution condense` 全部同一 `CuratorService`+必填 gate；merge 命令不走；用户非模型动作不拦。
- **状态/展示**：`report.ts` `llm.status` 联合加 `'skipped'`，`llm` 含 `code?`/`message?`；`run.ts` 写 llm/message；`summaryOf`/`run().message` 并入；`normalizeCuratorRun` 保留 `llm`；`normalizeCurator` 读最新 report 的 `llm.message`；工作台“上次结果”/`ResultCard`、命令 `curator run`/`curator report`、condense 输出均显示；auto tick 通过 report 端到端可见；`status()` 不声称含 typed llm；文案见 COPY-DECK §6。
- **手动 review/learn/--deep**：自动门控不拦；手动 review 当前模型执行、弱写被拒；job prompt 只读；job child 工具面 G0-8。
- **文件/外部同步**：§1.3。

### 3.5 启用、空列表、非法、readError 与恢复默认

- **开关方向**：读 `whitelistView`；若 `readError || degraded` → 开关/字段隐藏，只显示对应文案+重试；若 `state!=='off'`（on/on-empty/on-invalid）→ **关闭**：`set mode=false`（不查 enable/名单/inject；仅 busy 阻止；dirty 面板不阻止关闭——只写 mode=false，不动名单/草稿/运行位置）；若 `state==='off'`（off→on）才校验：`dirty||busy||reviewModeDraft` 禁用/提示；`enable.ok===false` 按 `enable.reason`（read-error/invalid/empty）alert+必要时展开面板；生效 reviewMode inject→alert；否则 `set mode=true`。
- **开启校验**：`evaluateEnable`；readError/degraded 下无法读无法开；invalid/empty 分别提示；off+合法非空可开；on-empty/on-invalid 是“已开启”方向→点开关是关闭，不触发开启提示。
- **readError/degraded 终态**：Section 隐藏开关值/摘要/选择模型/保存/恢复默认；只显示对应文案 + `重试`；ReviewPage 短路只显示对应文案 + `重试`（不渲染空统计/空态）；面板若已开遇 readError：提示 `暂时无法读取模型白名单配置，不能保存修改；已保存的内容没有被改动。请关闭面板后重试。`，禁用勾选/保存/恢复默认/开关/运行位置，只允许关闭/取消（不写）或重试；重试可读后重建草稿（旧草稿丢弃提示）或保持关闭；不写 []/不清空；测试 mode on/off × readError、面板打开后 readError、重试恢复。
- **非法名单**：Section 按 state/readError/invalidCount 警告+修复；面板初始化 `draft=enableView.models`（合法项）；`invalidCount>0` 时 dirty=true、保存可规范化（即使勾选不变）；取消/关闭不写；恢复默认确认；运行时 deny/跳过；模式关+坏条目=off+invalidCount>0 中性提示。
- **恢复默认**：`dirty/busy` → 禁用并提示 `先保存或取消模型选择，再恢复默认。`；非空已保存+干净：模式开 `关闭白名单模式并清空模型白名单？` / 模式关 `清空模型白名单？`（默认焦点 `取消`；Esc 关闭确认回触发按钮）；确认后模式开安全顺序：先 `set mode=false`（失败→中止无变化、`关闭白名单模式失败，未清空模型白名单。请重试。`），成功后 `unset list`（失败→mode off+名单保留、`已关闭白名单模式，但清空模型白名单失败；请重试。`）；不依赖多 op 原子；取消不变；已保存空+有草稿→dirty 禁用；已保存空+无草稿+mode on→`关闭白名单模式？`（仅关模式）；空+无草稿+mode off→禁用旁注 `没有可清空的模型。`。
- 模式关可预先配置/清空（清空确认）；不改运行位置。

### 3.6 诊断、状态与可解释性

- **view**：`whitelistView(snapshot, reviewMode?, degraded?)` = `{state,count,invalidCount,models,reviewMode: reviewMode ?? null,readError,enable,degraded,modeOn}`；`reviewMode` 取同一次 review view 的 `v.mode`（degraded 时为 null，不用 fallback aux 做判定）；`degraded` 为 true 时 ReviewPage/Section 短路只重试；`reviewEnabled` 由现有 `enabled`；旧宿主无 `whitelist` 字段→不渲染 note/Section。**`ReviewService.view()` 总可渲染**：`safeReviewView` 包住 settings+analyze 全组装；失败返回 **最小降级 payload `{degraded:true, whitelist?:{...}}`**（不合成 enabled/空统计/aux；`ReviewViewPayload` 用正常|降级判别式/可选字段）；rows 一律 `whitelistView(readWhitelist(host.config), degraded ? undefined : v.mode, degraded)`；ReviewPage/Section 先判 `degraded` 短路只重试；`refreshFailure` 仅 query 层旧数据刷新失败提示，与 degraded 边界写明；G0-12 真 rows/DOM 断言。
- **状态优先级（唯一 `reviewHeadline({enabled,whitelist})`；ReviewPage headNote/detail 与 Section 共用；与 COPY-DECK 逐字一致）**：
  0. `readError===true` → `无法读取模型白名单配置：自动复核不会运行，模型通过插件工具写入也会被拒绝。请重试或检查配置服务。`
  0b. `degraded===true`（非 readError）→ `复核配置读取失败：无法确认自动复核状态；模型通过插件工具写技能或记忆仍按白名单配置执行。请重试。`
  1. state on-invalid（非 readError）→ `模型白名单配置无效：自动复核不会运行，模型通过插件工具写入也会被拒绝`（非布尔 mode 不谎称已开启）
  2. state on-empty → `白名单模式已开启 · 模型白名单为空：自动复核不会运行，模型通过插件工具写入也会被拒绝`
  3. enabled===false 且 state on/on-empty/on-invalid（非 readError）→ `自动复核已停用 · 白名单模式仍会拒绝名单外模型通过插件工具写技能或记忆`
  4. state on 且 reviewMode inject → `白名单模式仅支持「插件内辅助」 · 自动复核不会运行；名单外模型通过插件工具写技能或记忆仍会被拒绝`
  5. state on 正常 → `自动复核已开启 · 仅白名单模型（{n} 个）`
  6. state off → 现有 `自动复核已开启/已停用`；Section `白名单模式已关闭`；invalidCount>0 中性提示。
  - `degraded || readError`：ReviewPage 只显示对应文案+重试（不显示空统计/空发现/空态）；Section 隐藏开关/字段，只显示对应文案+重试；不合成 enabled=false 作为真实状态；degraded 时 whitelist.readError 可为 false 但 reviewMode/状态 unknown。
  - readError 优先一切；disabled 优先 inject；invalid/empty 优先 disabled；Section 同序；关闭成功句与 COPY-DECK 一致。
- **诊断（detail 仍 string）**：所有白名单 detail=`JSON.stringify(对象)`，序列化前结构化截断（route 总长≤80，字段短）；record area/code 不变：
  - `review.model-whitelist-skip`：`{reason,roundModels,whitelist,disallowed}`；reason ∈ requires-aux|model-unknown|empty-list|config-invalid|read-error|not-allowed|no-pinned|review-disabled（**not-foreground 不记**；off 不记）。
  - `model-whitelist.tool-denied`：`{tool,action?,model,reason}`；reason ∈ not-allowed|model-unknown|empty-list|config-invalid|read-error。
  - `curator.model-whitelist-skip`：`{op:'nominate'|'condense',route,reason}`。
  - `model-whitelist.attach-failed`：`{reason}`（随后 throw；不依赖其可读）。
  - 200 条环形、不持久；诊断页提示 `仅本次运行期间保留，重启清空。`。
- **诊断白话**：`AREA_PLAIN` 加 `review`→`复核`、`model-whitelist`→`白名单`；`plainWhitelistDiagnostic(area,code,detail)` try JSON.parse（失败仅 raw）→`{plain,raw}`；`Diagnostics.tsx` 识别成功显示白话主行+raw 折叠/次行，未知原样；不扩 `buildRunChecks` 90；动态 key 静态测试。
  - skip：`自动复核已跳过：{plainReason}（模型：{roundModels|未知}）`；plainReason：not-allowed→`本轮使用了名单外的模型（{disallowed}；本轮模型：{roundModels}）`、model-unknown→`无法确定本轮使用的模型`、empty-list→`模型白名单为空`、config-invalid→`模型白名单配置无效`、read-error→`模型白名单配置无法读取`、requires-aux→`白名单模式只支持「插件内辅助」`、no-pinned→`排队中的复核没有固定的执行模型`、review-disabled→`自动复核已停用`。
  - tool-denied：`模型通过插件工具写入被拒绝：{toolText}；原因：{reasonText}`；reasonText：not-allowed→`模型 {model} 不在白名单`、empty-list→`模型白名单为空`、config-invalid→`模型白名单配置无效`、read-error→`模型白名单配置无法读取`、model-unknown→`无法确定本次调用的模型`；toolText：memory→`保存/修改记忆`；skill_manage 写→`技能写操作（{action}）`（缺 action→`技能写操作（未指定动作）`）；未知回退 raw。
  - curator：nominate→`自动整理已跳过模型挑选：负责挑选的模型（{route}）不在白名单或名单无效`；condense→`已跳过技能改写：负责改写的模型（{route}）不在白名单或名单无效；技能内容未改动，未写回`。
  - attach-failed：`白名单写入保护未能启动；为避免无保护运行，相关功能未启动。请重启或查看启动错误日志。`
- **工具被拒**：模型见 `Error: [PROTECTED] …`（COPY-DECK §5 完整逐字模板 5 reason×2 tool；含双语路径/tool/action/model或unknown/do not retry）；durable info；无用户弹窗/无会话注入；诊断聚合；复核页无最近记录；界面不保证模型转述；不显示当前会话模型。
- 只读/遥测/文件旁路/不持久在更多说明与 docs 写明。

### 3.7 失败/竞态矩阵（v7 增补）

| 场景 | 自动复核 | 直接模型写 / curator |
|---|---|---|
| off（默认）；含 inject/轮中加载/空坏名单 | legacy：不预读 settings、不记白名单诊断、原 turnEnd、aux 无 pinned 旧 current()；turnEnd 自身读取/失败按原样 | 全放行；curator/condense 不门控 |
| 全键 config 读取抛错（readError） | 前台：read-error skip；不读 settings；不调 turnEnd；诊断；ReviewPage/Section 优先级 0，UI 只重试/关闭；非前台：静默（无诊断） | 写门 deny read-error；curator/condense：**既有失败语义**（配置/设置读错即失败/命令报错；不调模型、不写；不声称 MODEL_WHITELIST skip） |
| 仅 settings 相关 key 抛错、off | legacy；turnEnd 自身失败按原有诊断（auto-review-delivery-failed） | 按旧 |
| 非 off + settings 抛错（snapshot 可读） | 按 whitelistFailureReason（config-invalid/read-error）skip；不调 turnEnd；诊断 | — |
| on；稳态同模型多轮 | assistant source 命中→触发；pinned=last | 命中→允许 |
| on；单模型弱轮/名单外 | 不触发；不调 turnEnd；诊断 {roundModels,whitelist,disallowed}；not-allowed 只列 disallowed | deny；无写入 |
| on；混合轮 | 不触发；诊断列 roundModels/whitelist/disallowed | 每次按所属模型 |
| on；子代理/job child | 不触发 not-foreground；不记诊断；不调 turnEnd | 写门按自身模型；job child 只读；子代理弱拒/强允 |
| on；轮中加载 started=false/无 assistant | model-unknown | 投影/请求头；未知拒 |
| on；空/非法/readError | skip empty-list/config-invalid/read-error；写全拒 | deny 对应；read-error 文案专用 |
| on；reviewMode inject | requires-aux；不注入；turnEnd 后变 inject 也不注入 ack false | 写门/curator 门仍生效 |
| on；completed 弱/非前台 + notice/pending debt | 不调 turnEnd；notice 不结算（留待允许强轮/off）；pending 不合并；completion 不增；重启不变 | — |
| on；非 completed | 原 turnEnd（不记白名单）；settings 自身行为按原样 | 按模型 |
| on；旧 aux 无 pinned/越权/entry disabled/inject/empty/invalid/readError | skip 对应；不调 LLM/不通知/ack(false)（cadence 保留、completion 回滚）；诊断 | — |
| on；aux 入口全键读错 | read-error skip+ack(false)+诊断；不读 settings | — |
| on；旧 aux 运行中开模式 | ALS=UNKNOWN；写工具 deny model-unknown；不半途终止 | 旧 aux 调用拒；直接调用按投影 |
| on；强轮入队后切弱模型 | pinned P；通知按 P | 新弱模型直接拒；aux 内 pinned 允许 |
| on；aux 运行中切 inject/disabled | 已启动不半途终止；后续写按 live 拒；文档边界 | — |
| on；curator 自动 tick/手动 run/工作台 curator.run | — | model 不可用先 NEEDS_LIVE_SESSION（不 gate）；gate 拒绝 skipped/MODEL_WHITELIST+message+诊断+报告/UI；确定性规则照常；治理模型在名单→正常 |
| on；`/evolution condense` | — | model 不可用先 NOT_IMPLEMENTED；技能不存在先 SKILL_NOT_FOUND；gate 拒绝→skipped+condense 文案+不调/不写；允许→同 route complete→dry/写回；merge 不管 |
| on；feedback/pin/unpin | — | 写拒绝 |
| on；手动 review/learn/--deep | 自动门控不拦；弱写仍拒；job 工具面 G0-8 | 按模型/curator 门 |
| on；bash/write/edit/run_code 改物化文件/DB/外部同步 | 不在范围（§1.3） | 不在范围 |
| on；只读 skill/skill_search/skill_manage inspect/list/review/memory | 不拦；仍记 usage/read-evidence | 允许 |
| on；review 模块未激活/读返回 undefined | off（随模块关闭；G0-9；不称无条件 fail-closed） | off |
| on→off / off→on | 开关方向：state≠off 直接关闭（仅 busy）；off 时按 enable 校验；按当前快照；off 旧 aux 哨兵忽略 | 按当前快照；condense 随 mode |

## 4. 用户可见状态与文案

- `COPY-DECK.md` v7 唯一中文母稿与 8 语清单（约 75–85 条，以逐条 key 为准；含 readError 冻结/重试、关闭分支、condense 专用句、跳过诊断新字段、加载/失败/空态、恢复/焦点、前台解释、发布断言）。
- 主 Hint 短；长规则/边界折叠；无内部词；「自动复核」统一；reviewEnabled label「启用自动复核」；「自动整理」仅 curator；「通过插件工具」统一；设计稿状态句与 COPY-DECK 逐字一致。
- 复核页头/Section 共用 `reviewHeadline`（readError > invalid > empty > disabled > inject > normal > off）；无最近记录；诊断白话+原文；设置卡不显示当前会话模型；readError 冻结只重试/关闭。

## 5. UI 设计（卡级 Section；单状态机；无搜索）

### 5.1 位置与渲染

- review 卡 8 字段不动；之后、兼容脚注之前 `ModelWhitelistSection`：`<section role="group" aria-labelledby>`、`<h4>只允许指定模型自动复核（白名单模式）</h4>`、说明、`<details>更多说明</details>`、开关/字段（readError 时隐藏）、内联状态/警告/成功；目录面板内联。
- `PARAM_CARDS` review 10 字段（8 C2 `f`+2 V1 `v1`，追加末尾，`section:'model-whitelist'`/bucket V1）；`SettingsCard` section 字段不交 `SettingsField`；`SettingsCard` 传 snapshot/whitelistView/drafts/busy/onDirty；dirty 由 `SettingsPage` 持有；Section 只维护自身表单/面板状态；`SettingsPage` **≤80**；`SettingsCard` <80。
- 新文件：`shared/model-whitelist.ts`（ModelRoute 类型）；`client/platform/model-catalog.ts`；`client/workbench/settings/model-whitelist-controller.ts`（hook：snapshot/view/draft/busy/notice/revision/目录代际/`reviewModeDraft` 按 `whitelistView.reviewMode`/readError 冻结/重试恢复）；`ModelWhitelistSection.tsx`；`model-whitelist-actions.ts`（toggle/saveReviewMode/saveRoutes/reset；enable 分派；关闭分支；被拒清 draft；安全顺序）；`client/models/review-whitelist.ts`（`reviewHeadline`/`sectionHeadline`/`plainWhitelistDiagnostic`/`reviewModeDraft`）；`client/i18n/catalog/whitelist.ts` 或 pages 块（~75–85 key×8）；`params.ts`/`param-copy.ts`/`SettingsCard`/`SettingsPage`/`Review.tsx`/`diagnostics.ts`/`Diagnostics.tsx`/`client/models/curator.ts`/`Curator.tsx` 小改。
- 无搜索/全选/清空全部/硬上限/面板内 X/面板内恢复默认/当前会话模型；chips 只读（前 3+`还有 {m} 个`；`min-width:0;overflow-wrap:anywhere`；390 不溢出）。

### 5.2 面板状态与草稿

1. 打开：`draft=whitelistView.models`；`invalidCount>0`→dirty=true（保存=规范化修复）；无改动无坏条目保存禁用；readError 不打开/冻结（§3.5）。
2. 目录加载/刷新/失败只影响标签/候选/分组，不改 draft；加载中已保存项按 ids 正常显示、**不标** 暂时无法核对/不可用；失败/无服务后已保存项标 `暂时无法核对`；刷新不重置勾选、保留草稿新增项。
3. 已选三组：①已保存且目录可见；②已保存但无法核对（失败/无服务/provider failures）或 ready 找不到（`已保存但当前目录里找不到`）；③草稿新增但目录找不到（`草稿中新增但当前目录里找不到`，未保存，可取消/保留）；`已选 N`=draft 总数；`savedCount` 另计；不混标“已保存”。
4. provider failures：专属可取消项+原因；failures 汇总底部；有 failures 且 groups 空→先 failures 再 `暂时没有可新增的模型；已保存的仍保留。`（不显示“没有可选模型”误诊）；整体失败时**目录状态/候选区**只显示失败+重试（**已保存组仍显示、可取消/保存**；不显示空 groups/“请先配置提供方”）；仅 ready+无 failures+groups 空→`当前没有可选的模型。请先在 DSH 里配置可用的模型提供方，再回来刷新。`。
5. 整体失败/无服务：已保存项仍可取消；保存可用（含坏条目修复）；绝不清空；加载中不标不可用。
6. 保存中全冻结；`保存中…`；失败留面板/草稿+`role=alert`；保存后回读 config snapshot+`review.view`；`matchesHost` 校验 whitelist.models/state/enable/readError；**写调用失败**→`保存失败，请重试。`（保草稿/面板、可重试）；**写成功但回读失败**→`保存结果未确认，请刷新后核对；未保存的修改仍保留。`（不盲重试；保草稿、可刷新/取消）；generation 防陈旧。
7. revision：打开捕获 draftRevision；保存/恢复带 revision；冲突 `设置已被其他改动更新，请查看最新值后再保存。`，保草稿、刷新最新 snapshot/revision/view，可最新 revision 重试/取消；冲突后若 reviewMode 变 inject/名单空/readError 按 §3.5 提示不覆盖。
8. 坏条目修复：`draft=valid models`；invalidCount>0 警告+`打开选择模型`（保存规范化）或确认恢复默认；无勾选变化也可保存；取消保原值；不静默丢弃。
9. 折叠/卸载：dirty/busy 阻止折叠/改开关（off→on；on→off 允许）/改运行位置；`SettingsPage` 持 dirty；Esc/取消 dirty→`放弃未保存的模型选择修改？`（默认焦点「继续编辑」；Esc 关确认回面板；放弃后焦点回触发按钮）；保存中不响应。
10. readError 面板冻结：§3.5；COPY-DECK。

### 5.3 交互守卫

- **开关**：readError/degraded→**隐藏开关/字段，只重试**；`state!=='off'`→直接 `set mode=false`（仅 busy 阻止；不查 enable/名单/inject；不改名单/草稿/运行位置；成功/失败内联；dirty 可关）；`state==='off'`→若 dirty/busy/reviewModeDraft 提示；`enable.ok===false` 按 reason alert+展开；reviewModeEffective inject→alert；否则 `set mode=true`。
- **`reviewModeDraft`**：`drafts['reviewMode']!==undefined && drafts['reviewMode']!==whitelistView.reviewMode`；等值清 draft；被拒清 draft；`恢复已保存值` 清草稿；面板 dirty 改运行位置提示 `先保存或取消模型选择，再修改运行位置。`；busy `正在保存，请稍候。`。
- **运行位置保存**：mode on 且目标 inject→阻止、清 draft、回显示存储值、alert；mode on+存储 inject 手工+选 aux→允许并清 draft；关闭模式→原逻辑；改为插件内辅助反馈。
- **列表保存/重置/开关/运行位置**均经 `model-whitelist-actions.ts`；其他字段不变；`reviewEnabled` 保存后刷新 view。
- 只读/unavailable：Section 全禁用+既有说明；`whitelistView` 缺失（旧宿主）不渲染；controller 用现有 workbench view/刷新机制（保存/切换/重置/重试后刷新；G0-7 真机）。
- 恢复默认：dirty/busy 禁用提示；非空确认（默认焦点取消；Esc 回按钮）；安全顺序/失败文案；空+草稿禁用；空+无草稿+mode on 仅关；空+无草稿+mode off 禁用旁注。

## 6. 分层、预算、账（v7）

### 6.1 文件/依赖

```
shared/model-whitelist.ts   ModelRoute 类型（~8–12 行；domain/platform/rows/client 可 import；platform 不 import domain）
domain/model-whitelist/
  model.ts       UNKNOWN / WhitelistSnapshot / ToolGateCall / Decision / 常量
  policy.ts      readWhitelist(reader)；whitelistFailureReason(snapshot)；evaluateEnable；
                 evaluateDelivery(snapshot,ctx)；evaluateToolGate(snapshot,call)（唯一受管工具/只读/路由/5 reason 完整文案）；
                 evaluateGovernanceRoute(snapshot,route)；whitelistView(snapshot,reviewMode?,degraded?)；routeKey
  context.ts     AsyncLocalStorage<ModelRoute|UNKNOWN>；runWithReviewModel/currentReviewModel
  turn.ts        TurnRouteTracker（observe/take/TTL/cap）
domain/review/
  service.ts     run 可选 modelRoute；runWithEditRound 外层始终 runWithReviewModel(modelRoute ?? UNKNOWN)；view() 总可渲染（safeReviewView 降级）
  auto-delivery.ts  completed 交付：readWhitelist→readError skip（不读 settings）→off legacy（不预读 settings）→非 off try settings→按 whitelistFailureReason skip；foreground/inject/routes/allow/skip/诊断字段/清理；auxQueue pinned；injectNotice/ackDelivery 注入
  aux-delivery.ts  model/readWhitelist；readError 先 skip（不读 settings）；off 旧行为不预读 settings；非 off try settings→skip；ack/诊断不吞；传 route
  aux-queue.ts     PendingAux.model；deps.readWhitelist；push 透传；外层 catch 诊断
  turn-accumulator.ts  迁 messageTextChars/emptyTurn/recordOf + 复用 TTL store
domain/curator/
  service.ts       governanceGate 必填；#nominate/condense 先 model.available()/readDoc 再 gate；skipped/MODEL_WHITELIST+message；complete(input, gate.route)；condense 含 CondenseWritePort/Result；确定性规则不变
  report.ts        llm.status 联合加 'skipped'；llm 含 code?/message?；summaryOf/run().message 并入
  run.ts           保留/写 llm/message
platform/curator-model.ts   唯一 readGovernanceRoute(config):ModelRoute；createCuratorModelPort(llm)：{available(), complete(input, route)}（route 必填）；默认解析只此处（config-schema 同值声明由测试锁定）
platform/merge-aux.ts       显式 readGovernanceRoute(config) 后传 complete（只读复核；列入清单）
platform/model-policy.ts    新（~35–50）：ctx.on('tools/pre-execute',handler,{prepend:true})+effect disposer；不支持/失败 attach-failed+throw（白话 Error 走启动日志）；每 tool 采集+调 domain；deny+info；不 import domain/不读 config/不筛工具
platform/review-aux.ts      createReviewPorts(...selection?) 用 selection ?? current()；98–100 行
platform/commands.ts        condense 薄壳：serviceOf('evolutionCurator').condense({name,dryRun,signal,write})；不建端口/不调模型/不写；其他输出 skipped message
rows/runtime.ts             attachModelPolicyGate（provide('evolution') 前；失败抛/apply 失败；deps get/diagnostics/currentReviewModel/evaluateToolGate；+4~8）
rows/review.ts              只接线：stores/queue/listener(normalize→routeTracker.observe→sessionAudited 早退→accumulator→auto-delivery→清理)/view 包 whitelistView(v.mode)/readWhitelist 闭包/injectNotice；≤1450
rows/curator.ts             governanceGate（model available/route/readWhitelist/evaluateGovernanceRoute）；+2~4；不删/不换 model 端口；包装器 available
rows/memory.ts / skill-authoring.ts  不改
shared/contract.ts          ReviewViewPayload.whitelist 可选（state/count/invalidCount/models/reviewMode/readError/enable）；PARAM_CATALOG V1 2 行；注释 C2 99+V1 2
client/...                   §5.1（含 client/models/curator.ts、Curator.tsx 对 llm/message/skipped 的处理）；无 domain/platform import/无 raw fetch
```
- 依赖：domain 不 import platform；platform 不 import domain（可 import shared 的 ModelRoute）；rows 可 import 两者；client 只自身/shared/ui-primitives；无新服务/row/route/error code；配置单源 review 行；写门跨行只读不复制/不双写；client 无白名单 parser；治理 gate 必填、route 同一次解析；merge-aux 只读显式 route。

### 6.2 预算（AST 实测；`verify-budget --json --typescript D:\dsh\_lab\rc5-source\node_modules\typescript`）

| 桶 | 实测/上限 | 余 | v7 目标 |
|---|---|---|---|
| rows | 1492/1500 | 8 | 迁出 deliver 40+helpers ~30→~1422；接线/runtime/curator ~+21–31→实测 1443–1453；目标 **≤1460**；超 1460 兜底再迁 `runDeep` 等 helper 或停下 DCR；AST 实测 |
| platform | 3891/4000 | 109 | model-policy ~35–50；review-aux ≤100；commands condense 薄壳净减/持平；curator-model/merge-aux 小改 |
| domain | 18928/30000 | 11072 | model-whitelist ~180–230 + auto-delivery ~90–120 + 迁入 helper ~30 + curator gate/condense/skipped/状态 ~50–70 + aux/queue/service ~25；充足 |
| shared | 2659/2712 | 53 | `shared/model-whitelist.ts` 8–12 + `ReviewViewPayload` degraded/whitelist 6–10 + `CuratorViewData.llm` 3–5 + V1 catalog 2–4 = +19–31（余 53，够） |
| client | 8192/10000 | 1808 | 组件/controller/actions/catalog/8 语（~75–85 key）/curator/诊断 ~800–1150；函数 <80；不碰 maxFile |
| fn.ge80 | 29/30 | 1 | 新函数全部 <80；`SettingsPage` 可增至 **≤100**（同一 ge80 槽，优先抽 `SettingsLayout` 保持 ≤90；不新增 ≥80 函数）；`SettingsCard` <80；ReviewPage 85/buildRunChecks 90/createReviewPorts 98 不超 100 |
| row apply | 160/200 | 40 | rows/review 减负；runtime 108→≤116；curator apply 小改 |
| tests.maxSpec | 922/1000 | 78 | 新 spec 拆 domain/auto-delivery/curator/rows/platform/client；每个 <1000 |
| scripts | 7404/8000 | 596 | verify-parity V1、动态 i18n 测试若改，计数 ≤8000 |

### 6.3 C2 冻结 + V1 桶（不变，显式 DCR）

- C2 99/44/tier 14-39-44-2/`C2.locale.e3` 44/`PARAM_CARDS` C2 `f(` 44 不动；新增 `V1_PARAMS='review.modelWhitelistMode:E3,review.modelWhitelist:E3'`，`PARAM_CATALOG` 101（99+2），`V1.params.*` 2 新 id → `EXPECTED_REQUIREMENTS` 362、sha 重算、G06 259→261/6/95；E3 copy 并集 46；`PARAM_CARDS` 10（8 C2 `f`+2 `v1`）；volatile 46；`/evolution params` 101；commands/routes 101（99+2）；`settings-save` 46/7 卡/27 number/11 switch/7 select/1 modelList/4 non-live；`i18n` 46；`config-schema` 46+顺序+E3_DEFAULTS；docs configuration/commands/features/tools/errors/security-and-operations/developer/README；freeze 重基线+新文件入 scope；assets 不变；一次显式 DCR。

### 6.4 测试矩阵（重点）

- domain：`readWhitelist` 五场景/坏条目/非布尔/readError/去重/trim/routeKey；`evaluateEnable`（off+合法非空 ok、off+空、off+坏条目、readError、on 坏空、**mode 非布尔+合法非空→invalid**）；`whitelistFailureReason`；`evaluateDelivery` off legacy（不读 settings/aux 无 pinned）、readError 先 skip、on+settings 抛错、foreground/not-foreground 无诊断、inject、model-unknown、empty/invalid/not-allowed、allow；`evaluateToolGate` off/on/readError/坏、5 reason×2 tool 完整英文模板快照、受管工具仅 domain、SKILL_ACTIONS 14 穷举、UNKNOWN、pinned>lastUsed>requestHeader、非受管；`whitelistView` 同次 mode/readError/enable；curator route。
- auto-delivery：readError（不读 settings）；off 不预读 settings、legacy 自身读取/失败原有诊断；on settings 抛错归因；skip 无 turnEnd/债务/completion/notice/诊断字段 roundModels/whitelist/disallowed（not-allowed 只列 disallowed；mixed 不误列名单内）；not-foreground 无诊断；completed 弱/非前台+notice/pending/重启；非 completed 原 turnEnd；inject 竞态 ack false；allow pinned；injectNotice；rows AST。
- aux/ALS：readError 先 skip（不读 settings）；off 不预读 settings；非 off settings 抛错 skip+ack+diag；skip 全 reason；ack(false) cadence 保留/completion 回滚；UNKNOWN 运行中开模式；并发/嵌套；createPorts 4 参。
- platform pre-execute：prepend 在 ask listener 前（ask/approval/body 0 次）；两种注册顺序/后注册 prepend ask 边界；ctx.on 缺失/不支持/注册失败→attach-failed+Error；root 覆盖 native/PTC/aux/子代理/无 agent；deny 文本/info/durable；platform 不读白名单/不筛工具/每 tool 调 domain；性能 smoke。
- curator：**真实 rows 包装器**无 llm+白名单 on→NEEDS_LIVE_SESSION/NOT_IMPLEMENTED（不误报 skipped）；`available()`；gate 必填/缺 gate 构造失败；complete route 必填/缺 route 不调用；merge-aux 显式 route（只读）；#nominate/condense 顺序（available→readDoc/SKILL_NOT_FOUND→gate→complete）；gate 拒绝→不调模型/不读不写、skipped/MODEL_WHITELIST+message+诊断；确定性规则一致；治理模型在名单→正常；自动 tick/手动 run/工作台 curator.run/condense（含 dry-run/空输出/写回失败）；report.llm.message/run().message/summaryOf/normalize/ResultCard/工作台上次结果/命令输出/诊断；默认 route 同源（config-schema 同值锁定）；G0-11 fresh profile 默认路由目录可见性。
- diagnostics：JSON string；序列化前截断保持可解析；坏 JSON/缺字段/超长→raw；白话说读+原文双行；动态 key 静态测试；readError 归因。
- UI/8 语：readError 冻结（mode on/off、面板打开后、重试恢复、不写 []）；开关 on-empty/on-invalid→关闭、off+合法非空→开、dirty 时 on→off 允许/off→on 阻止；`reviewModeDraft` 等值/被拒/恢复已保存值；面板三组/加载不标不可用/整体失败/失败+空 groups/坏条目修复/恢复默认 dirty/空/模式/确认焦点/Esc/回读失败/revision 最新；condense 文案/跳过报告；8 语静态 key 覆盖全部字面量+动态 key；390 长名；旧宿主无 whitelist；curator skipped 可见。

## 7. 替代方案

C′（采用）：shared ModelRoute；单一 `readWhitelist` snapshot+`evaluateEnable`+`whitelistFailureReason`；assistant source 轮次；pinned/UNKNOWN ALS；runtime prepend root pre-execute；domain 单入口；auto-delivery domain；curator 必填 gate+#nominate+condense 同 service；`readGovernanceRoute` 单次解析；卡级 Section/单状态机；C2 冻结/V1；无 lastSkip；文件/沙箱边界。D–L 均否；不删端口/不换端口/不在 platform 旁路 condense/不降级 prepend/不以缺省 allow gate 图省事/不把 readError 当普通 invalid。

## 8. 阶段、G0 与发布门槛

- G0-1 projection；G0-2 assistant source/重试/混合/轮中加载；G0-3 prepend 两注册顺序/后注册 prepend ask/dispose/root 覆盖/deny/info/durable/无 agent/监听器真注册/SKILL_ACTIONS 穷举/attach-failed 可观察（Loader 错误/日志）；G0-4 ALS pinned/UNKNOWN 并发/嵌套/旧 aux 运行中开模式；G0-5 fresh profile remote.models（api/remotes；失败→加包 G05 或 host 路由，不手输）；G0-6 configForms 宽松 schema `.volatile()`/mutate/顺序/默认/revision/回读/坏值不拒载/`unset+set`；G0-7 rc5 设置页基线+`review.view` 刷新/降级/失败链路+开关关闭/readError 真机；G0-8 --deep/learn/nominate/merge/job child 工具面+前台 origin/job 活跃窗口/子代理写；G0-9 五场景+写门挂载/prepend 失败可观察+旧宿主 view；G0-10 AST 预算/函数/volatilePaths/`v1(...)`/动态 i18n；G0-11 curator 真实 rows/五路径（自动/手动 run/工作台/condense/dry-run）四判据+skipped message/报告/UI/无 llm 优先级/gate 必填/route 同一次/merge-aux 显式 route/默认 route 与 fresh 目录可见；G0-12 全键抛错 ConfigPort 真实 rows/view readError/降级；selective settings 错；坏列表/非布尔/降级升回/回读失败/诊断坏 JSON；G0-13 notice/pending debt/aborted/重启；G0-14 前台/子代理/job child 自动复核（无诊断）与写门矩阵；G0-15 动态 8 语 key/静态测试/COPY-DECK 对齐。
- **Slice 1（host/domain/platform/配置/账，测试全绿，不发布）**：shared ModelRoute；domain snapshot/policy/context/turn/auto-delivery；review service/aux/curator（gate 必填/available/#nominate/condense/skipped/报告）；platform model-policy(prepend)/curator-model/merge-aux/commands 薄壳/review-aux；rows runtime/review/curator；shared ReviewViewPayload；config schema+PARAM_CATALOG V1+verify-parity V1 基线+计数/测试/文档/freeze 同次落地；全量 tests+G01/G05/G06+G0-1..4/G0-9..14。
- **Slice 2（UI，同版本内，不单独发布）**：Section/controller/actions/catalog/headline/curator skipped UI/diagnostics 白话+原文/8 语/390；tests+rc5 真机 readError/开关方向/失败/冲突/折叠/运行位置/复核页/诊断/curator；G0-5/6/7/10/15。
- **Slice 3（发布级，后续版本）**：同版本/同 tag 同时含 host+tools+UI（tag 内容断言）；独立发布复核；**registry 新装 fresh profile**（新版本号，不与 0.78.0 混装）；rc5 fresh 真机全矩阵；三层验收：fake 集成/rc5 真机宿主/**至少一次真实提供方**（名单内强模型轮次触发+名单外弱模型轮次跳过/写拒；可判定断言；**拿不到不发布，除非用户明确豁免且发布记录写明豁免范围**，不能用 mock 代替）；8 语母语/390 de/ru/暗色/读屏截图或明示未验；README/docs/errors/tools/security 更新；G0-8/G0-11 回写；不移动 v0.78.0。
- **评审通过标准**：三位全新上下文独立评审者均 `pass` 或 `pass-with-nits`（无高/中阻塞）才通过；`changes-required` → 回查、修订升版、重拉三位全新评审者，直到通过；不得以“可后置/不影响首版”放行架构债/静默失败/未验证硬声明；外部边界须显式文档化并获认可。

## 8.1 第六轮补充验收/G0

- **G0-12**：正常启动后故障注入/rows harness（全键 config 抛错、选择性 settings 错、仅 whitelist 键错、analyze 抛错、view 组装失败）→ `safeReviewView` 降级、`review.view` 不抛、readError/degraded 短路、Section 隐藏开关/字段、不写 []；启动期 `rows/runtime.ts:51` 失败单列（属启动失败，不属 readError）；G0-11 覆盖可读配置白名单/无 llm/condense readDoc≤1/complete 0/write 0/artifact 不变/自动 tick `curator.view.llm` 可见；G0-5/G0-7 结果回写 docs/runbook；默认治理路由不可见时：在 DSH 模型提供方加入/启用 `deepseek-official/deepseek-v4-pro`，或把 `curatorProvider/curatorModel` 配成名单内且目录可见模型；仍不可见→G0-11 不通过、停下升版，不假设可点选。
- **发布硬门**：真实模型证据（至少一次真实提供方：名单内强轮触发 + 名单外弱轮跳过/写拒，可判定断言）是发布硬门（用户“真机验收才算过”）；拿不到不发布，除非用户明确豁免；面板/标题/诊断/工作台“上次结果”/命令输出均需在 rc5 真机验证。
- **预算实测**：shared 实际 +15–25（`shared/model-whitelist.ts` ~8–12 + contract 扩展 + V1），rows ~1443–1453 需 AST 复测；`SettingsPage` ≤80、`createReviewPorts` ≤100、fn.ge80 29/30。
- **rc4-clean** 源码也有 prepend（未真机）；不写“旧宿主实测”，最低宿主 rc5 由 G0-3 锁定。

## 9. 仍需注意/未验证（v8）

- G0-1..G0-15 全未真机；prepend 多 listener 顺序、readError 全键故障/降级 view、curator available/condense/skipped 报告、gate 必填/route 同一次、`llm.status='skipped'` 类型/UI、宽松 schema、ALS/projection、`remote.models` fresh profile、预算 AST 均需实测；不声称已运行。
- 外部边界：文件/shell/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式不半途终止；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 不触发自动复核且不记诊断；多 prepend/加载顺序边界（最低 rc5）；默认治理路由在 fresh 目录可见性 G0-11。
- 真实模型/桌面/8 语母语/390/800/暗色/读屏未验；**真实模型证据为发布硬门（拿不到不发布，除非用户明确豁免）**；预算为估算需 AST；lastSkip 已砍；文案以 COPY-DECK v9 为准。
- 评审：第七轮 R19/R20/R21 已归档；v9 待第八轮全新独立评审；通过前不进入实现。

## 10. 评审归档

- 第一轮：`MODEL-WHITELIST-DESIGN.v1.md`、`reviews/round-1/`、`REVIEW-ROUND-1.md`。
- 第二轮：`MODEL-WHITELIST-DESIGN.v2.md`（`749b8ae6…`）、`reviews/round-2/`、`REVIEW-ROUND-2.md`。
- 第三轮：`MODEL-WHITELIST-DESIGN.v4.md`（`61f9ac1f…`；v3 `2d490066…`）、`reviews/round-3/`、`REVIEW-ROUND-3.md`。
- 第四轮：`MODEL-WHITELIST-DESIGN.v5.md`（`d6999830…`）、`reviews/round-4/`、`REVIEW-ROUND-4.md`。
- 第五轮：`MODEL-WHITELIST-DESIGN.v6.md`（`1affa406…`）、`reviews/round-5/`、`REVIEW-ROUND-5.md`；v7 冻结 `MODEL-WHITELIST-DESIGN.v7.md`（`69545fb0…`）。
- 第六轮：`reviews/round-6/`、`REVIEW-ROUND-6.md`。
- 第六轮：`reviews/round-6/`、`REVIEW-ROUND-6.md`；v8 冻结 `MODEL-WHITELIST-DESIGN.v8.md`（`59b417dd…`）；第七轮：`reviews/round-7/`、`REVIEW-ROUND-7.md`。
- 本文件 v9 = 第七轮全部中阻塞修复稿；配套 `COPY-DECK.md`；第八轮见 `REVIEW-ROUND-8.md`。仅设计，无实现/发布。
