# 模型白名单设计 v4 · 第三轮独立评审记录与裁决

## 0. 基线与方式

- 待审：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v4.md`，sha256 `61f9ac1fbf3ec4aaa3ccb209ecdfa41c3c59b3026de3d04645af05e832ff4ba0`，348 行；评审期间未改。
- 仓库 `D:\dsh\dsh-evolution-1.0` HEAD `7befffaa3`；设计基线 `0f1257a09`；平台 rc5 源码 `D:\dsh\_lab\rc5-source` HEAD `42235f12`。
- **三位全新上下文独立评审者**（未继承前两轮；中性提示；只读、各自只写报告；不实现、不跑宿主/浏览器/安装）：
  - `reviews/round-3/R7-protocol.md`（31 KB；Verdict **changes-required**：1 高 + 1 中 + 5 低）
  - `reviews/round-3/R8-architecture.md`（37 KB；Verdict **changes-required**：1 高 + 4 中 + 5 低）
  - `reviews/round-3/R9-product.md`（46 KB；Verdict **changes-required**：无高 + 11 中 + 9 低）
- 用户标准（本轮起）：所有取舍从**长期最优、不屎山化**考虑；三位全新独立评审均 `pass`/`pass-with-nits`（无高/中阻塞）才算通过；否则回查修订、升版、重新拉新评审者，直到通过。
- 结论：v4 主骨架（assistant source 轮次 + pinned/UNKNOWN ALS + runtime root pre-execute + domain 单入口 + C2 冻结/V1 桶）被三位认可成立；但本轮暴露 **3 个真问题**与多处闭环缺口，全部阻塞；v5 修复如下（`MODEL-WHITELIST-DESIGN.md` v5；配套 `COPY-DECK.md` v5）。

## 1. 高/中阻塞问题与 v5 裁决

| # | 严重度 | 发现（来源） | 回查/判断 | v5 修复 |
|---|---|---|---|---|
| 1 | **高** | R7-H1：`evaluateDelivery`/deliver 全文无「白名单 off」出口；默认 off + inject 会命中 `requires-aux` 跳过 turnEnd，off + 轮中加载命中 model-unknown；升级即静默丢复核/notice/债务；违反 I1 | 实锤（v4:117-128；现有 off 行为 `service.ts:379-388`、`rows/review.ts:149-169,215-225`） | `evaluateDelivery` 首分支 `snapshot.state==='off'` → `legacy`：不读 reviewMode/foreground/routes/started/名单、不记白名单诊断；调现有 turnEnd；aux 无 pinned 走旧 `current()`；on+readError/非布尔绝不 legacy；补 off+inject/off+started=false/off+空坏名单/on+readError 测试 |
| 2 | **高** | R8-H1：`review.view.whitelist` 只有 `{mode,count,reviewMode}`，无法表达非法/空；复核页/Section 会“非法显示正常”；client 不能 import domain，设置区将另写 parser 破坏单一权威 | 实锤（`shared/contract.ts:103`、`Review.tsx:31-37`、结构约束） | `WhitelistSnapshot`（domain 唯一解析）含 `state: off|on-empty|on-invalid|on`、`models`、`count`、`invalidCount`、`readError?`；view 暴露 `{state,count,invalidCount,models,reviewMode}`；复核页/Section 只消费 state/models；client 不解析配置；新增静态/坏值测试 |
| 3 | 中 | R8-M1：rows 预算账算不平（实际 review.ts 227 行，迁 helpers 仅 22；净+10–12 不成立；最少 1508） | 实锤 | 把 **completed 轮自动交付编排整段**迁 `domain/review/auto-delivery.ts`（约 40 行）+ helpers 22 行；rows/review 只接线；目标 rows ≤1470（含 runtime/curator），AST 实测；不再用估算凑账 |
| 4 | 中 | R7-M1 / R8-M2/M5：curator 门落点不成立（共用单 service/端口，删端口误伤手动/报 NEEDS_LIVE_SESSION）；手动 `curator run`/`/evolution condense` 也由治理模型改写技能，用户只豁免 merge | 实锤（`rows/curator.ts:38-44,66-75`、`commands.ts:304-306,402-406`、`routes.ts:499`、`service.ts:286-300,376-390`、`curator-model.ts:21-25`） | 门进 domain `CuratorService.#nominate`：`nominationGate` 注入；命中→不调模型、`llm.status='skipped'`、`code='MODEL_WHITELIST'`、诊断；确定性规则照常；**自动 tick、手动 curator run、工作台 curator.run、`/evolution condense` 全部过治理路由白名单**；治理路由默认只用 `curator-model.ts` 一处；merge 命令不管；G0-11 四判据+手动路径 |
| 5 | 中 | R8-M3：单一校验权威未结构性成立（readWhitelist/evaluate*/aux/view/client 多处解析 mode/list；受管工具名单 platform+domain 两处） | 实锤（v4:155/159 等） | 唯一 `readWhitelist(reader)` 产出 snapshot；所有 evaluate/view/aux 只吃 snapshot；platform 不读白名单配置、不过滤工具，对每个 tool 调 domain 回调；受管工具/只读 action 只在 domain；client 只用 view |
| 6 | 中 | R8-M4：fail-closed 口径二义（“配置不可读→off” vs “get 抛错→on+invalid”）；“不跨行”表述与写门跨行读 review 配置矛盾 | 实锤（`row-kit.ts:110-122`、v4:32/67/108/155/241） | 四类场景定义：活跃+可读+mode false/undefined→off；活跃+true+合法→on；true+空/坏/非布尔→on-empty/on-invalid；读抛错→on-invalid（fail-closed）；review 行未激活/读返回 undefined→off（模块随关闭，G0-9 留证）；写门跨行**只读**、不复制/不双写 |
| 7 | 中 | R9-M1/M2/M3/M10/M11：承诺过度（“写入会被拒绝”无限定）/模式关误报；复核页页头与 note 冲突；诊断一律“不在白名单”/反馈被写成修改/用“治理模型”；承诺工作台可见最近记录/模型会转述；Section 状态无优先级、inject 警告漏写门 | 实锤（COPY-DECK:34/37/90/91/103/116/125 等；`Review.tsx:37,46`；`diagnostics.ts:174,179`；`Diagnostics.tsx:118-121`） | 统一「尝试通过插件工具」；invalid 警告限模式开；模式关坏名单只中性修复提示；`reviewHeadline({enabled,whitelist})` 单一纯函数驱动页头/detail/Section 优先级（invalid/empty > disabled > inject > normal > off）；inject/disabled 文案写明仍拦写；诊断按 reason 分支、`技能写操作（{action}）`、去掉“治理模型/确定性规则”；删除“最近记录/模型会转述”承诺 |
| 8 | 中 | R9-M4：面板部分失败/草稿新增不可见/已保存混标、已选计数不一致 | 实锤（v4:258-270、COPY-DECK 面板状态） | 已选条目三组：已保存且目录可见 / 已保存但暂时无法核对或找不到 / 草稿新增但当前目录找不到（未保存、单独组、可取消/保留）；Provider failures 专属可取消；`已选 N`=draft 总数；`dirty = invalidCount>0 || draft!=saved合法集` |
| 9 | 中 | R9-M5/M8/R7-L4：恢复默认两份文档相反（原子 vs 顺序）、缺失败文案；运行位置被拒后仍显示 inject 草稿；“先保存或取消模型选择”误用于 reviewModeDraft | 实锤（COPY-DECK:74 vs v4:43/189/283；`SettingsField.tsx:58-63`） | 重置任何非空名单都确认；模式开安全顺序 set mode=false（失败中止/无变化/文案）→ unset list（失败 mode off+名单保留/文案）；不依赖多 op 原子；`saveReviewModeAction` 拒绝时**清除草稿**回显示实际存储值；reviewModeDraft 专用提示；「改为插件内辅助」成功/失败文案 |
| 10 | 中 | R9-M6：用户说“仅当前台会话”，v4 却对所有会话（含子代理/job）按自身模型触发自动复核；未定义前台 | 实锤（v4:57/114/183；`SessionOrigin='subagent'|'side'|'rewind'`、`isJobChildSession`、写工具 origin 判定） | 前台=`header.origin!=='subagent' && !isJobChildSession`；side/rewind 视为用户前台；模式 on 子代理/job child completed 轮不自动复核（skip `not-foreground`）；写门仍按各自模型（job child 只读；子代理弱拒/强允）；off 原行为；G0-8 验 origin/job 活跃窗口 |
| 11 | 中 | R9-M7：`reviewEnabled` 用户 label「启用自动检查」与全篇「自动复核」术语分歧 | 实锤（`param-copy.ts:34`、`params.ts:118`、`Review.tsx:37`） | 用户 label 统一「启用自动复核」，hint 同步；`param-copy` 8 语、docs/COPY-DECK 同步；「自动整理」只指 curator |
| 12 | 中 | R9-M9：8 语计划低估（约 30–40 vs 实际约 60）；`AREA_PLAIN`/动态映射 `t(var)` 缺静态扫描保护，缺 `白名单` catalog 行 | 实锤（`diagnostics.ts:174,179`、`i18n.test.ts:41-68`） | COPY-DECK 精确定稿（约 55–65 key）；新 catalog（或 pages 块）逐条 8 语；新增静态 key 测试覆盖全部动态映射/AREA_PLAIN/plainReason/toolText/tool action/面板状态/拒绝 reason；`白名单`/`复核` 行；client 预算 700–1000；母语/390 验收 |
| 13 | 中 | R9-M1/M10/M8 等低项：更多说明内部词/先总后例外；chips「等 N 个」歧义；dirty 二次确认焦点；暗色/读屏/桌面未列；缺同版本/同 tag host+UI 绑定与真实模型证据断言；部分失败/“改为插件内辅助”文案缺失；旧宿主无 whitelist 字段渲染 | 实锤/产品建议 | COPY-DECK v5 全面修正：更多说明改写；`还有 {m} 个`；恢复确认；dirty 默认焦点「继续编辑」/Esc/焦点回按钮；footer 验收清单；同 tag 内容断言+真实模型证据；旧宿主不渲染 Section/Note；文档/发布记录 |
| 14 | 低（随修） | R7-L1/L2/L3：`ackDelivery(false)` aux cadence 债务保留/仅 completion 回滚；aux 入口 `review.settings()`/read 抛错被吞；`ctx.on` 缺失写门静默；`createPorts` 4 参；`reviewEnabled` 只取 `review.settings()`；rows/old markers | 实锤 | 矩阵/测试写明 ack 语义；aux 入口抛错→config-invalid skip+ack(false)+诊断；`attachModelPolicyGate` 必须 `ctx.on` 成功，否则诊断 `attach-failed`+throw/使 runtime apply 失败（在 provide('evolution') 前）；`RowContext` 补 on/effect；`createPorts` 4 参；清理 v4 旧标记 |
| 15 | 低（随修） | R8-L：trailing/reviewEnabled 笔误、非 audited route 死状态/take 同步、诊断 200 不持久、settings-actions 命名/所有权、Slice 1 计数绿灯、旧宿主字段 | 实锤/合理 | route tracker 复用 TTL store、bounded、turn-end 同步 take/清理；诊断不持久写入文档；`model-whitelist-actions.ts` + controller hook 状态机，page 持 dirty 折叠守卫；Slice 1 含 config schema+V1 账+测试/freeze 同次落地，计数不拆到 UI；旧宿主字段缺失不渲染 |

**高/中结论**：R7 1 高、R8 1 高、R9 无高但 11 中；合并去重全部采纳，无高/中驳回。v4 被否的原因主要是文本/落点/闭环缺口，而非推翻 C′ 架构。

## 2. 回查/取舍说明

- 已核对：`Review.tsx:31-37` 页头只读 enabled；`diagnostics.ts:174,179` 动态 `t`；`diagnostics.ts` 200 条；`ackDelivery(false)` 仅 completion 回滚（`service.ts:310-324`、aux cadence 保留 `:467-473,516`）；`liveConfigPort` 缺 entry→undefined/抛错才异常；`attachToolEvents` ctx.on 缺失静默；`row-kit` 无 on；curator 共用 service/端口（rows/curator、commands、routes、service）；`SessionOrigin` 与 `isJobChildSession`、写工具 origin 判定；rows review.ts 227 行/预算。
- **手动 curator run/`/evolution condense` 也过治理路由白名单**（v5 决定）：R7 原建议“手动不传门”，R8-M5 要求“明示确认或纳入”；因用户只豁免 merge，且 all 模式要防弱模型借手动 curator 改写技能，v5 选择**全部模型挑选步骤统一门控**（自动+手动/工作台/condense），用户非模型动作不拦；G0-11 验证命令输出为 skipped/MODEL_WHITELIST 而非 NEEDS_LIVE_SESSION。此决定与 R7 的局部实现建议不同，取 R8 的一致性方案，理由写入 v5 §3.4。
- **前台定义**（v5）：按用户原文“仅当前台会话”落实为 `origin!=='subagent' && !isJobChildSession`；side/rewind 视为前台；写门仍覆盖全部会话。若后续用户认为 side/rewind 非前台，再收紧（G0-14 记录）。
- **`lastSkip` 仍砍**：R8 明确“砍掉合理”；R9 要求删除“最近记录”承诺，v5 改为复核页静态状态+诊断页聚合；不新增全局最近记录。
- **配置所有权保持 review 行**：R8-M4 未要求迁移；v4 的“跨行”改述为“写门跨行只读 review 配置，不复制/不双写”；四场景+readError/absent 分清；G0-9 实测；若 G0-9 发现 review 行活跃但不可读导致无法满足 fail-closed，再评估把配置所有权迁 runtime 行（另立设计/升版）。
- **C2 冻结/V1 桶**：R8 确认长期最优；保留。
- **loose schema**：R7/R8 均列 G0 验证项（`.volatile()` 投影/坏值不拒载）；v5 保留并给出 union 回退；不声称已验证。

## 3. v5 变更摘要

1. `readWhitelist(reader)` 单一快照 `WhitelistSnapshot`；所有 evaluate/aux/view 消费 snapshot；platform 零白名单逻辑/零工具名单；client 零 parser；`review.view.whitelist={state,count,invalidCount,models,reviewMode}`。
2. `evaluateDelivery` off→legacy 首分支；foreground 定义/`not-foreground`；completed-only/非 completed 原 turnEnd；auto-delivery 整体迁 domain；rows 预算目标 ≤1470。
3. curator `#nominate` `nominationGate` → skipped/MODEL_WHITELIST，auto+手动 run+工作台+condense 全门控；治理路由默认单一来源；确定性规则照常；merge 不管。
4. runtime 挂写门：必须在 `provide('evolution')` 前/失败显式；platform 仅采集+回调；domain 唯一受管工具/只读 action/路由/deny；`ctx.on` 缺失诊断+throw；aux 入口抛错不吞；ack 语义写明。
5. 恢复默认安全顺序/确认/失败文案；运行位置被拒清草稿；ReviewPage headNote 单一 `reviewHeadline`；Section 同优先级；承诺口径统一「通过插件工具」；诊断按 reason/tool/curator 白话；面板三组/部分失败/草稿新增不可见；术语「启用自动复核」；8 语精确清单+动态 key 测试；低项文案/focus/旧宿主。
6. G0-1..G0-15；Slice 1 含 config/账/测试/freeze 全绿；Slice 2 UI 同版本；Slice 3 同 tag host+UI/真实模型/8 语/390/暗色；评审通过标准写入 §8。

## 4. 仍需注意/未验证

- 全部 G0 仍未运行；loose schema/projection/PTC/ALS/`remote.models` fresh profile/curator skipped 新状态/预算 AST 需实测。
- 外部边界：文件/shell/外部同步旁路；review 行未激活/读返回 undefined→off；旧 aux 运行中切 inject/disabled 不半途终止；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 非前台定义。
- 真实模型/桌面/8 语母语/390/800/暗色/读屏未验；发布需真实模型证据或明示未验。
- 本 v5 待第四轮全新独立评审；通过前不进入实现。

## 5. 归档

- 本轮报告：`reviews/round-3/R7-protocol.md`、`R8-architecture.md`、`R9-product.md`；本文件 `REVIEW-ROUND-3.md`。
- v5 候选：`MODEL-WHITELIST-DESIGN.md`（同步冻结 `MODEL-WHITELIST-DESIGN.v5.md`）；`COPY-DECK.md` v5。
- 仅审计文档；未实现/未发布；v0.78.0 未动。
