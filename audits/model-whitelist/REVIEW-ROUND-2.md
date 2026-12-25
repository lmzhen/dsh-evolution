# 模型白名单设计 v2 · 第二轮独立评审记录与裁决

## 0. 基线与边界

- 待审设计：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v2.md`（含 2026-12-25 用户五条确认），sha256 `749b8ae6e8a7a8c887398a669661edc43836f52c493283b697b4c857e9ab0965`，322 行；**评审期间未改**。
- 仓库：`D:\dsh\dsh-evolution-1.0`；实际 HEAD `0f1257a09`（v2 头部误写 `1f906523c` 旧基线；源码无差异，R4/R5 均指出，v3 已改）。
- 平台：DSH `0.3.0-rc.5`，干净源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- 评审：**三位全新上下文独立子智能体**（不是第一轮评审者续写；未给第一轮结论），只读、各自只写报告、不改仓库、不实现/不跑宿主/浏览器/安装。
  - `reviews/round-2/R4-protocol.md`（协议/可落地性；294 行；Verdict **sound with fixes**）
  - `reviews/round-2/R5-architecture.md`（架构/预算/账/替代方案；194 行；Verdict **adopt with changes**）
  - `reviews/round-2/R6-product.md`（产品/语义/发布；425 行；Verdict **adopt with changes**）
- 本文件为主会话回查/裁决记录；v3 设计见 `MODEL-WHITELIST-DESIGN.md`；配套 `COPY-DECK.md`（本轮新增）。

## 1. 一句话结论

- **R4（协议）**：主骨架成立且大部分源码可证（`assistant/message.source` 每步/工具步都有、失败重试不提交；`pre-execute` 早于 ask/guards/body、root 收 agent-scoped/PTC/aux、deny 文本与 durable info 实锤；投影/ALS 先例成立）；但发现 2 个实锤利用缝和范围缺口：①旧 aux 已在运行后开白名单，无 pinned ALS 会回退 `lastUsed` 放行弱模型写；②aux 执行前漏查 live `reviewMode`（及 reviewEnabled）；③curator LLM 提名未纳入范围；④`lastSkip` 无所有者/写接缝；⑤`evaluateTurn` 顺序/弱轮跳过 turnEnd 对 notice/债务/aborted 边界未定；⑥配置读取抛错/UI 阻断层/文件旁路边界/对象读取异常；并给 G0-9..G0-13。**修正后 sound with fixes**。
- **R5（架构）**：方向成立，但 paper 上不闭合：①platform 调 domain helper 违 R01（需单 domain evaluate 入口）；②写门挂 review 行会 fail-open（应挂 runtime）；③跨字段守卫/折叠保护无落点（应卡级 Section）；④rows 预算低估（1492-19+27~38=1500~1511，另 runtime +4~8 必爆；需更多 helper 迁 domain/AST 实测）；⑤不能把 `C2_PARAMS` 99 改 101（应 C2 冻结 + V1 独立桶，`V1.params.*` 2 个新 id、360→362、sha、G06 259→261；或 B1 不进 catalog，推荐 B2）；⑥aux 复检 config 无来源；⑦`lastSkip`/ReviewPage 85/buildRunChecks 90/`createReviewPorts` 98 等细节；⑧对象数组 schema 顺序/默认/apply 分布/`/evolution params` 101 等漏项；⑨基线 HEAD 写错。**采纳 C′ + V1 桶后 adopt with changes**。
- **R6（产品）**：五条确认主体落地，但最大产品风险是**用户可见承诺 > 实际拦截范围**：只拦 memory/skill_manage，文件/ shell 工具可改物化文件并被 external sync 导入；“弱模型不能改技能/记忆/绕不过”全称句不成立；review 行未挂载/schema 拒绝时静默关闭与 I5 矛盾；手动 review/learn/--deep 在 G0-8 前不能写“绕不过”；UI 范围句“不影响命令里的操作”与手动弱写被拒冲突；术语「自动整理」与 curator 撞名；草稿联动/开关/reviewMode 死锁；缺逐字文案表与 8 语 catalog 行；`lastSkip` 语义（全局/混合跳过与拒绝/无归属）错；子节需组件渲染规则；复核页状态优先级缺失；另有若干文案/可发现性/验收门槛建议。**全部高/中采纳（lastSkip 选砍、curator 选门控），adopt with changes**。

**总判定**：三位均未 reject；无高严重度被拒绝；v2 主骨架保留，v3 按 15 组修订落地（见 `REVIEW-ROUND-2.md` §6 / v3 §0）。

## 2. 漏洞/修订表（严重度 · 发现 · 回查 · 裁决）

| # | 严重度 | 评审发现（来源） | 主会话回查/判断 | 裁决（v3） |
|---|---|---|---|---|
| 1 | **高** | R4-H1：旧 aux 已开始运行后模式才开；无 pinned、`ReviewService.run` 不绑 ALS → 写门回退 `lastUsed`（仍上一强轮 S）放行实际用弱模型 W 的 aux 写入 | 实锤（R4 引 `aux-delivery.ts:27-42`、`model-selection.ts:106-121`、`service.ts:565-568`）；v2 只在入口复检，未覆盖运行中开关；ALS 默认无上下文时回落投影 | **采纳**：所有 aux 运行在 `ReviewService.run` 都绑 ALS（pinned 或 `UNKNOWN` 哨兵）；模式开且 `UNKNOWN` → deny `model-unknown`；模式关哨兵不拦；§3.2/§3.3/G0-4；补“运行中开模式”测试 |
| 2 | 中高 | R4-H2：`deliverAuxReview` 入口未查 live reviewMode（及 reviewEnabled）；已入队 aux 在手工切 inject 后仍跑；违背 aux-only | 实锤（R4 引 `aux-delivery.ts`、`review.settings()`）；v2 §3.2 只查白名单/pinned | **采纳**：入口 live 查 `reviewEnabled`/`reviewMode`；模式开且 disabled/inject → skip（review-disabled/requires-aux）、不调 LLM/不通知/ack(false)/诊断；`createAuxQueue.readWhitelist` 透传（R5 M-2） |
| 3 | 中高 | R4-H3：curator 自动 `llmReview` 用治理模型提名并可直接 `home.apply`，不经 memory/skill_manage；用户只豁免 merge；v2 写“不影响自动整理”范围缺口 | 实锤（R4 引 `curator/service.ts:379-386,318`、`run.ts:86-137,69-77`、`config-schema.ts:27-30`）；`jobs/specs.ts:65-109` 只读；手动 condense/merge 不在此列 | **采纳**：白名单 on 且治理模型不在名单 → 自动 tick 跳过 LLM 提名（确定性规则照常；merge 命令仍不管；手动 condense 不受限）；诊断 `curator.model-whitelist-skip`；G0-11 验证路径；UI 范围句改写 |
| 4 | **高（架构）** | R5 H-1：v2 §3.3 platform handler 调用 domain `readWhitelistConfig`/`classifySkillAction`/`resolveCallRoute`，违 R01（platform 只能 import platform/shared/kernel）；照稿会 R01 红或在 platform 复制规则 | 实锤（`verify-structure.mjs:79`；v2 自相矛盾） | **采纳**：收敛成 domain 单入口 `evaluateToolGate(raw)`（raw config/args/pinned/lastUsed/requestHeader → decision+deny 文本）；platform 只读原始值、组装 deny；rows/runtime 将 domain 函数作为回调传入；三层零交叉 import |
| 5 | **高（架构）** | R5 H-2：写门挂 `rows/review.ts`，而 config schema 失败/行未激活时 review 行可能不激活；memory/skill row 独立仍可写 → fail-open，与 I5 矛盾 | 实锤（R5 引 `capabilities.ts:10-12`、cordis patch 逐项 insert）；v2 I5 与 §1.3 自相矛盾 | **采纳**：`attachModelPolicyGate` 改挂 **`rows/runtime.ts`**（all+host 恒在、memory/skill 行依赖）；review 只留自动复核门；I5 收窄：review 模块整体未激活/配置不可读时功能随模块关闭（不称无条件 fail-closed）；G0-9 实测行失败粒度；文档/发布记录 |
| 6 | **高（架构/UI）** | R5 H-3：跨字段守卫/折叠保护无落点；`SettingsCard` 顺序 map 字段→`SettingsField`→`onSave`，switch/select 直通 `saveFieldAction`；折叠在 page 直接改 openCards，Section 随 body 卸载 | 实锤（`SettingsCard.tsx:52-66`、`SettingsField.tsx:50-73`、`SettingsPage.tsx:48-52,71`） | **采纳**：卡级 `ModelWhitelistSection` 统一开关+列表+状态机（不逐字段走 SettingsField）；`SettingsPage` 专门 dispatch/guards；dirty 上抛/折叠拦截；busy 全冻结；reviewMode 保存过守卫；冲突用最新 revision 重试；§5 |
| 7 | **高（预算）** | R5 H-4：v2 rows 估算漏 view 包装/diagnose/listener 重排/attach，实际 +27~38 → 1500~1511；runtime 挂门再 +4~8 必爆；`SettingsCard` 若 ≥80 占最后一 fn 槽 | 实锤（R5 逐项列 `rows/review.ts` 现有行；`fn.ge80` 29/30、`apply` 160/200、`createReviewPorts` 98/100、`SettingsCard` 现 <80） | **采纳**：轮次路由/交付判定/deny 格式化/view 状态放 domain helper；`recordOf`/`messageTextChars`/`emptyTurn` 迁 domain；rows/review 净增 ≤10–12，runtime +4–8，curator +2~6；目标 rows ≤1496（兜底迁 `runDeep` 14 行）；G0-10 AST 实测；超限停下 DCR |
| 8 | 中 | R5 M-1：v2 拟 `C2_PARAMS +2→101` 改写旧 99/44/14/39/44/2 语义；漏 `volatilePaths` 顺序、`E3_DEFAULTS`、applies 分布（live 44→46、review 9→11）、V1 copy；建议 B2（C2 冻结 + V1 独立桶）或 B1（新字段不进 catalog，params 仍 99） | 实锤（`verify-parity.mjs:15,65,152-153,169,514-540,626-640,659-661`；`config-schema.test.ts:160,194-200`；`docs/configuration.md:71-80`） | **采纳 B2**：C2 99/44/tier 完全冻结；新增 `V1_PARAMS` 2 项、`PARAM_CATALOG` 101、`V1.params.*` 两个新 id → 360→362+sha、G06 259→261、C2 counts 不动；E3 copy 并集 46；`PARAM_CARDS` 用 `v1(...)` 避免 C2 `f(` 44 误伤；两字段追加 reviewConfig 末尾；`/evolution params` 101；commands/routes/docs 101；`settings-save` 46/11 switch/1 modelList；不选 B1（params 看不到新字段） |
| 9 | **高（产品）** | R6-H1/H7/L-1：术语「自动整理」是现有 curator 用语，v2 子节名「只允许指定模型自动整理」同屏范围句又「不影响自动整理」；缺少「独立子节」组件渲染规则 | 实锤（`param-copy.ts:15,18,59`、`params.ts:95,286`、`diagnostics.ts:174`、`curator.ts:72`；`SettingsCard` 无 h4/section 规则） | **采纳**：子节名改「只允许指定模型自动复核（白名单模式）」；白名单文案统一「自动复核」，不用「自动整理」；`PARAM_CARDS`/Section 渲染 `h4`+`role=group aria-labelledby`、结尾分隔/说明、置字段后脚注前；`COPY-DECK.md` 定稿 |
| 10 | **高（产品）** | R6-H2/H3/M4：范围句/手动命令/“弱模型绕不过”矛盾；门只拦 memory/skill_manage，bash/write/edit/run_code 可改物化文件或 DB，external sync 可导入；用户可见承诺 > 实际 | 实锤（`docs/features.md:47,59`、`docs/security-and-operations.md:3-12`；R4 M8 同）；`--deep`/nominate 只读、learn inject 源证但工具面仍需 G0-8 | **采纳**：文案/文档改为「尝试通过插件工具改技能/记忆会被拒绝」；「更多说明」+`security-and-operations.md` 明写文件/外部同步旁路；I6/§1.3/§3.5；删除绝对句；手动 review/learn 仍可运行但弱写被拒（G0-8 验 job 工具面，未验前不写绕不过） |
| 11 | 高 | R6-H4：面板 dirty 与开关/reviewMode 草稿联动死锁（已保存空+草稿有选→开关拒；已保存 [A,B]+草稿取消 B→开关成功仍用 [A,B]；reviewMode 草稿 inject→开关成功但保存被拒） | 实锤（UI 状态机未定义；`SettingsField` 直通 `onSave`；`SettingsPage` 无 guard） | **采纳**：dirty/busy/reviewModeDraft 时禁用/阻止开关、reviewMode、折叠、恢复默认，并提示先保存/取消；同一 Section 状态机；保存中全冻结；冲突用最新 revision 重试；§5.3 |
| 12 | 高 | R6-H5/M2：缺逐字文案表与 `catalog/pages.ts` 25–35 行×8 语计划；`i18n.test` 扫描所有中文 `t()`，缺行回退中文；关键状态句/诊断映射未定稿 | 实锤（`i18n.test.ts:41-68`、`i18n/index.ts:45-48`、`param-copy.ts`） | **采纳**：新增 `COPY-DECK.md`（中文母稿逐字 + key + 8 语实现清单 + 母语审校/390 验收）；实现前定稿；`catalog/pages.ts` 补齐；`param-copy` reviewMode hint 去 inject 内部词；`i18n` 44→46 |
| 13 | 中 | R6-H6/R4-H4/R5 L-2：`lastSkip` 把“自动跳过”和“工具拒绝”混一起；全局复核页无会话归属、成功不清、模式 off 未定义；`lastSkip` 写入接缝在 domain/rows 无所有者 | 实锤（`Review.tsx:25` 全局；`review.view` 无所有者；R4 指出 `aux-delivery` 只有 diagnostics 回调） | **采纳“砍”**：MVP 不做 `lastSkip/lastDenied`；`review.view.whitelist` 只留静态 `{mode,count,reviewMode}`；原因看诊断页白话+原文与会话错误；R4/R6 均允许砍；后续另立归属设计 |
| 14 | 中 | R6-H8：review 行未挂载/schema 拒载时“静默关闭”与 I5 fail-closed 矛盾；G0-6/7 必须回答且不得写无条件 fail-closed | 实锤（v2 I5 vs §1.3）；受平台 Config 归属限制：配置在读 review 行 entry；行未激活→config 不可读 | **采纳（收窄+挂 runtime+验证）**：写门改挂 runtime（至少独立于 review 行 apply 失败）；I5 明确仅“review 模块激活且配置可读”时 fail-closed；review 模块整体不在 → UI/配置/门/自动复核一起关闭；列表 schema 宽松避免坏条目拒载；mode 非布尔/行失败边界列 G0-9/G0-12；文档/发布不写无条件；不迁移配置所有权（较大变更，另立设计） |
| 15 | 中 | R6-H9：复核页状态优先级缺失（reviewEnabled=false+inject 显示 inject 警告；disabled 时隐藏“仍拦写”） | 实锤（`Review.tsx` 仅看 enabled） | **采纳**：优先级 名单空/非法 > reviewEnabled=false > inject > 正常；disabled 文案含“仍会拒绝名单外模型写技能或记忆”；独立 `ReviewWhitelistNote` 小组件 |
| 16 | 中 | R4-M5/R5 M-3：completed 弱轮跳过 `turnEnd` 会跳过 `settlesHere`/`mergeDue`/completion；非 completed 弱轮/notice/aborted/重启语义未定；evaluate 先判 inject 再判 reviewEnabled 有矛盾 | 实锤（`service.ts:334-410`；v2 未写） | **采纳**：只 completed 轮预判；非 completed 照旧 `turnEnd`；`reviewEnabled` 最先判；completed 弱轮不调 turnEnd，不结算既有 notice window/不合并 pending/aborted debt/不增 completion；矩阵+测试+G0-13 |
| 17 | 中 | R4-M6：`readWhitelistConfig` 读取抛错未定；catch→off 会静默放行 | 实锤（设计缺口） | **采纳**：只有字面 undefined/false 才 off；抛错/非布尔 mode/坏列表 → on+invalid（拒绝/跳过）；调用方捕获取值异常传 `readError`；G0-12 |
| 18 | 中 | R4-M7/R5 H-3：UI 阻断未写清：SettingsPage 一律 `saveFieldAction`；modelList 若未分流会进文本分支；折叠 dirty 上报无位置；冲突后旧 revision 永久冲突 | 实锤（`SettingsPage.tsx:80`、`settings-ops.ts:14-38`、`SettingsField.tsx:50-73`） | **采纳**：Section 专属 actions + `SettingsPage` dispatch；`reviewMode` 守卫；`modelWhitelistMode` 专 action；`SettingsCard` 不把 modelList 丢给 SettingsField；冲突后刷新最新 revision 可重试；折叠 dirty 拦截；busy 冻结 |
| 19 | 中 | R5 M-2：`deliverAuxReview` 入参无 config；`review.settings()` 不含白名单；`createAuxQueue` deps 无 reader | 实锤（`aux-delivery.ts:13-23`、`review-aux`、`aux-queue.ts:13-20`） | **采纳**：`createAuxQueue` deps `readWhitelist` 透传 `PendingAux`/`deliverAuxReview`；入口读 `review.settings()`+`readWhitelist()`；§3.2/§6.1 |
| 20 | 中 | R5 M-5/R6-H5：`ReviewPage` 85、`buildRunChecks` 90 近 100；状态句/白话映射不应内联扩写 | 实锤（budget） | **采纳**：`ReviewWhitelistNote` 小组件+`review-whitelist.ts`；`plainDiagnostic` 小函数；不增 ≥80 函数；`ReviewPage` 85→≤87、`buildRunChecks` 不动 |
| 21 | 中 | R4-M6/M7、R5 M-4、R6-M1：`--deep`/nominate 只读、learn inject 源证但 job 工具面未验；`--deep`/learn 写路径不能提前承诺；`feedback/pin/unpin` 写、读取 usage 遥测；`security-and-operations.md` 漏列 | 实锤（`jobs/specs.ts:65-109`、`commands.ts:479-495`、`skill-write-service.ts:51`、`tool-evidence`、R6 引 SkillDetail）；文件旁路已核 | **采纳**：G0-8 验 job 工具面并回写；文案/文档写明 feedback/pin/unpin 算写、读取按现有规则计入使用统计；`security-and-operations.md` 入文档清单；不写“绕不过” |
| 22 | 中 | R6-M3/发布验收：G0-5/G0-7 是头号风险；真实模型门槛易滑档；8 语母语/390 成本单列；G0-8 产出回写 | 实锤（`0.78` 未在 rc5 重跑设置页/模型目录；R5 指出 `remote.models` 由 `api/remotes` 提供，只装 family 的 fresh profile 需验证） | **采纳**：G0-5 明确 fresh profile + 失败走加包（G05）/host 路由设计，不降级手输；G0-7 先建 rc5 设置页基线；发布门槛写明至少一次真实提供方强轮触发+弱轮跳过/写拒，拿不到则标未验；8 语母语/390 截图/暗色/读屏列验收；G0-8 回写 |
| 23 | 低/中 | R6 建议项：文案泛化（“其他模型不能改…”/“仍会生效”/病句/关闭提示/“所有模型…”/“已保存。”）；成功提示在卡顶部看不到；Esc/取消 dirty 静默丢；无改动保存未禁；非法名单修复路径；reviewMode hint 含内部词；工具拒绝设置路径写错（“Settings → Evolution”不存在；实际 `能力进化 → 设置 → 会话回顾`）；chips 无上限/长名/空态/加载/失败/未知状态/分组 sticky；20 个模型撑爆卡；诊断白话缺；复核页全局 | 实锤（`target.ts:7`、`params.ts:118`、`SettingsCard.tsx:42`、`SkillDetail.tsx:171` 等） | **采纳**：全部进 `COPY-DECK.md` 与 v3 §4/§5/§6：内联成功提示；dirty 二次确认；无改动保存禁用；非法修复；路径与文案纠正；chips 前 3+等 N；组标题 sticky/整行≥44px/长 id 断行；空/加载/失败/未知成句；ReviewPage 静态+诊断白话；不改 `lastSkip`（已砍） |
| 24 | 低 | R4/R5 基线 commit 不符（v2 头 `1f906523c`，实际 `0f1257a09`）；R4 建议 G0-5 fresh profile；R4 G0-5 说 `remote.models` 由 `api/remotes` 提供，若不在图需加包或 host 路由 | 实锤（git HEAD；rc5 包结构） | **采纳**：v3 基线改 `0f1257a09` 并说明；G0-5 细化；G0-6 补 revision 初值 undefined/冲突恢复/`unset+set` 原子性；G0-9..G0-13 全部写入 v3 §8 |

**高严重度结论**：合并去重高项共 10 项（#1、#4、#5、#6、#7、#9、#10、#11、#12、以及 R6 H8/#14 的 fail-open；R4 H1、R5 H-1..H-4、R6 H1..H9 中的高项），**全部采纳，无高项拒绝**。允许的“砍”只有 `lastSkip`（R4/R6 明确选项）与 `搜索`（用户已确认）。

## 3. 主会话回查与采纳说明

- 已独立核对：`assistant/message` 在工具批次前追加、`message.source` 模型来源（`agent.ts:548-575`、`message.ts:192-195`）；`request/header` 非每轮（`agent.ts:657-673`）；`sessionProjections.getProjections`/`lastUsed`（`session-projection/index.ts:561-579`、`model-selection.ts:82-86`）；`tools/pre-execute`/deny/pipeline（`tools/src/events.ts:18`、`contracts.ts:473-485`、`pipeline.ts:312-340`）；`attachToolEvents` 全量投递（`tool-events.ts:369-390`）；`RAW_EVENTS` 与结构规则（`verify-platform-contract.mjs:537,583`、`verify-structure.mjs:72-83`）；C2/parity 常量（`verify-parity.mjs:65,152,540,659`）；预算数字（R5 实测口径，主会话此前的 verify-budget 输出一致；R5 指出默认 TS junction 缺失需 `--typescript` 路径）；文件旁路（`docs/features.md:47,59`、`docs/security-and-operations.md:3-12`）；术语（`param-copy.ts:15,18,59`）；`target.ts` 入口与设置路径。
- R4/R5 对 `curator`/job/`review.settings`/`ackDelivery` 等的 `path:line` 已按报告引用纳入 v3；这些路径列入 G0-11/G0-8 真机/源码复核，不在设计阶段声称实现验证。
- 未改实现/未运行宿主/浏览器/安装/发布；三份评审报告及 COPY-DECK 之外的仓库文件未动。

## 4. 采纳/拒绝/边界决定

**采纳**：R4 H1-H4/M5-M8/G0-9..13（H4 选“砍 lastSkip”）；R5 H-1..H-4、M-1（选 B2）、M-2..M-6、L-1/L-2/L-3/L-5、C′ 分层/预算/切片；R6 H1-H9、U/M 全部实质项（lastSkip 选“砍”，curator 选“门控 LLM 提名”）。

**不采用/改选**：
1. **R5 B1（新字段不进 PARAM_CATALOG、params 仍 99、C2/G06 不动）**：不采用；选 B2（C2 冻结 + V1 独立桶），因为 `/evolution params` 应能看到新字段，语义可审计；代价是一次显式 registry 基线（V1.params.* 2 id、360→362、sha、G06 259→261）。
2. **`lastSkip` 拆分（R6）vs 砍（R4/R5 选项）**：选砍；复核页保留静态状态，诊断页保留白话事件；不做跨会话“最近记录”。
3. **配置所有权迁移到 runtime（彻底解决 review 行未激活 fail-open）**：本轮不做；选“写门挂 runtime + review 模块整体未激活/配置不可读时功能随模块关闭 + G0-9 实测 + 文档/发布不称无条件 fail-closed”；若用户要求模块故障仍写门生效，另立设计（架构变更）。
4. **文件/shell 工具也拦（做到绝对“弱模型不能改”）**：不做；不改平台权限/沙箱；文案限定“通过插件工具”，文档写明旁路；R4/R5/R6 均同意边界处理。
5. **自动改 reviewMode / 空列表 panic deny-all / 独立第 8 卡 / 手输目录**：沿用用户确认，不再议。
6. **v2 的 C2_PARAMS+2、挂 review 行写门、platform handler 调 domain helper、四文件改 rows、lastSkip 状态**：被本轮推翻，v3 已替换。

## 5. 仍成立/做得好的方面

- 轮次来源 `assistant/message.source`、`request/header` 非每轮、`current()` 非实际模型：R4/R5 均源码确认成立；失败重试只写 attempt 不计入 route 成立。
- `tools/pre-execute` 单点写门时序/覆盖/deny 文本/durable info 均实锤；root 监听覆盖 agent-scoped/PTC/aux；优于 per-tool/domain 写层；只读三动作/14 actions 分类正确；`PROTECTED`+reason 兼容。
- projection `lastUsed`、ALS 先例、对象数组 `.volatile()` 先例、`RemoteResult`/`ModelCatalog` API、manifest 6 项不变（在 `api/remotes` 在图中时）成立；`createReviewPorts` selection 可 0~1 行净增；无搜索 MVP 可接受（R6 同意，附 chips 上限/长名/空态等低成本前提，已采纳）。
- 五条用户确认 v2 均已落地；R6 核对表确认主体一致；v2 的诚实处（同版发、0.78 隔离、桌面不声称、G0 列项、mock 只证链路、8 语母语/390 未验、预算以实测为准）被保留。
- 门禁/预算敬畏、不改平台/无新 row/服务/error code、默认 off 零变化、fail-closed 原则、不双写/不双轨：保留。

## 6. v3 变更清单（对照 v2）

1. aux：ALS 全量绑定（pinned/UNKNOWN）；运行中开模式 UNKNOWN deny；执行入口 live reviewMode/reviewEnabled/无 pinned/名单复检；`readWhitelist` 透传；`createAuxQueue` deps。
2. 写门：挂 `rows/runtime.ts`；platform 只采集原始值；domain 单入口 `evaluateToolGate`；deny/诊断在 domain 决策、platform 组装；无 domain import。
3. 轮次/门：completed-only；非 completed 原 turnEnd；`reviewEnabled` 先判；弱轮 notice/pending debt/aborted 边界矩阵+G0-13；`started=false`；`reviewEnabled=false` 仍拦写。
4. 范围：删绝对句；文件/shell/外部同步旁路边界写清；`feedback/pin/unpin` 写；只读 usage 遥测；`security-and-operations.md` 入文档；`--deep`/learn 不提前承诺；G0-8 回写。
5. curator：自动 LLM 提名治理模型不在名单→跳过（确定性规则照常；手动 condense/merge 不管）；`curator.model-whitelist-skip`；G0-11；UI/文档范围句改。
6. lastSkip/lastDenied：砍；`review.view.whitelist` 仅静态 `{mode,count,reviewMode}`；复核页静态状态优先级；诊断白话+原文；独立小组件/纯函数；不扩 ReviewPage/buildRunChecks。
7. UI：卡级 `ModelWhitelistSection`（h4/role/aria/独立渲染/脚注前）；Section 自持开关+列表+状态机；`SettingsPage` dispatch/guards/折叠 dirty/busy/reviewMode 守卫；dirty 禁止开关/改设置；冲突后最新 revision 重试；无改动保存禁用；非法修复；Esc dirty 二次确认；内联成功提示；chips 前 3+等 N；sticky 分组/44px/长名；**不搜索/全选/清空全部/硬上限/面板内 X/面板内恢复默认**。
8. 文案：子节名「只允许指定模型自动复核（白名单模式）」；不用「自动整理」；`COPY-DECK.md` 中文定稿+8 语计划+母语/390 验收；reviewMode hint 去 inject 内部词；工具拒绝实际路径；诊断/复核/设置/面板状态统一。
9. 记账：C2 冻结 + V1 桶 B2：`V1_PARAMS` 2、`PARAM_CATALOG` 101（99+2）、`V1.params.*` 2 id、360→362+sha、G06 259→261、C2 99/44/tier 不变；E3 copy 46、volatile 46、`PARAM_CARDS` `v1(...)`、reviewConfig 字段追加末尾、`E3_DEFAULTS`、live 44+2=46、review 9+2=11；`/evolution params` 101；commands/routes 101；settings-save 46/27/11/7/1；docs 全量；freeze 重基线；assets 不变。
10. 分层/预算：domain 新增 `model-whitelist/`（policy/context/turn/model）+ `review/turn-accumulator` 迁 helpers；platform ~45–65；rows/review 转发 ≤10–12、runtime +4–8、curator +2~6、目标 rows ≤1496–1500（兜底迁 runDeep）；G0-10 AST 实测；不偷改 LIMITS。
11. 阶段：G0-1..G0-13；Slice 1 host/domain/platform（不发布）、Slice 2 UI/账（同版本内）、Slice 3 发布级（后续版本，rc5 fresh 真机/真实模型门槛/8 语母语/390）。
12. 基线：v3 用 `0f1257a09`；v2 冻结 sha 记录；配套 COPY-DECK；归档 R4/R5/R6 与本文件。

## 7. 仍需用户注意/未决边界（不阻塞归档）

- 写门范围仅插件写工具 + 自动复核 + curator 自动 LLM 提名；**文件/shell/外部同步旁路不在内**（如要“弱模型绝不能改磁盘上的技能/记忆”，需平台文件权限/沙箱或独立机制，另立项）。
- `curator` 自动 tick 的确定性规则仍会运行（不是模型判断）；若希望白名单 on 时 curator 完全停跑，需要另定（当前只跳过 LLM 提名）。
- `review` 模块未安装/未激活/配置不可读时白名单随模块一起不可用；不称无条件 fail-closed；标准安装恒含 review。
- 旧 aux 运行中切 inject/reviewEnabled=false：只保证入口复检；已开始运行不半途中断（其写仍按 pinned P 允许），记为边界；如要更强另设计。
- 手动 `--deep`/learn/job child 工具面、G0-1..G0-13 全部未真机；预算为估算需 AST 实测；真实模型/桌面/8 语母语/390/暗色未验。
- 文案 `COPY-DECK.md` 为中文定稿；7 语翻译与母语审校是 Phase 2 工作量，未做不声称 8 语质量通过。

## 8. 归档

- 本轮新增：`reviews/round-2/R4-protocol.md`、`R5-architecture.md`、`R6-product.md`、本文件、`COPY-DECK.md`；冻结 `MODEL-WHITELIST-DESIGN.v2.md`；v3 写入 `MODEL-WHITELIST-DESIGN.md`。
- 仅审计文档；无实现/产品/发布变更；v0.78.0 tag 未动；状态目录已与用户确认的决策一致。
