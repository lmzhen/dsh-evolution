# 模型白名单设计 v31 · 第三十轮独立评审与最终通过记录

## 0. 基线与方式

- 待审：`MODEL-WHITELIST-DESIGN.v31.md` sha256 `4585480aa9e472c6bd6671aa1e5879bbf519295d3a3e0a709c2206a2ef120d66`；`COPY-DECK.md` sha256 `8fe1183124a5636e96f3b255ea4a8838e8fcbf62f928b648173f63223ea1b2dd`；评审期间未改。
- 仓库 HEAD `7befffaa3`；rc5 `42235f12`。
- 三位全新独立评审者（互不引用结论，各自回查源码；均实跑/核预算基线并亲核哈希）：
  - `reviews/round-30/R88-protocol.md`：**pass-with-nits**（0 高 / 0 中 / 6 低）。
  - `reviews/round-30/R89-architecture.md`：**pass-with-nits**（0 高 / 0 中 / 7 低）。
  - `reviews/round-30/R90-product.md`：**pass-with-nits**（0 高 / 0 中 / 12 低）。
- **最终裁决：三位均 pass-with-nits，0 高 / 0 中 → 设计评审通过。**（R90 的 L9/L10 中有既有缺陷观察项，不属本设计引入、不阻塞；见下。）

## 1. 本轮对两项架构中项的独立核验

| # | v30 中项（R86） | 核验结果（R88/R89/R90 一致） |
|---|---|---|
| 1 | 局部/命令双源通知；在途暂停/恢复的异步 `setNotice(ok)` 清空后落盘盖住 skip `info` | **闭合（实锤）**：`Curator.tsx` 删局部 state/`notice ?? commands.notice` 优先级；四动作统一 `commands.setNotice`；渲染只读 `commands.notice`；`hooks.tsx:137-139` 串行、`:89` perform 开头 `setNotice(null)`、`:124` 原样透传 info、`:141` 已暴露 setNotice；`:136` 三态与 `.evo-notice.info` 中性/role=status；在途重叠（暂停 A 在途→立即整理 B 入队→A 落定→B 起手清空→skip info）最终为 info 中性；已落定旧 ok/正常成功两例成立；G0-11 三例+内容断言齐备；`hooks.tsx` 不改成立。 |
| 2 | `requestHeader` 返回 `EpochHeader {config}` 原样当 ModelRoute，lastUsed 缺失兜底失效 | **闭合（实锤）**：rc5 `session.ts:189` `EpochHeader {config: LlmCallConfig}`、`call-config.ts:30-32`；v31 取 `header?.config?.provider/model`→非空 trim `{provider,model}`，缺/空/非字符串→undefined；`readLastUsed` 同归一；domain 只吃 `ModelRoute|null`；投影缺失/null+header 有值→用 header；pinned/UNKNOWN 优先；G0-1/G0-3 覆盖；fail-closed 方向正确。 |

## 2. 三位列出的剩余低/ nit（均不阻塞，交实现同批或发布前收口）

- **R88-protocol（6）**：L1 `v31:224` 仍把 deep-run 包装列进 `rows/review.ts 107–135`（总数不变）；L2 `COPY:174` empty-list skill_manage 仍 `<provider>/<model>`（`:172` 称统一 `<model or unknown>`）；L3 `COPY:200` 仍固定写 de/ru 末段 `失败 0`（实际 `Fehlgeschlagen 0`/`Ошибок 0`）；L4 G0-1 建议写死 header 四例；L5 `CuratorSummaryLike` 字段名（`staleCandidates` vs `stale`）未写死、normalize 普通对象口径同 `rec`；L6 “所有页面动作统一写 setNotice”措辞（立即整理通知由 `commands.run` 内部写；`CuratorActionCtx.setNotice` 可直接用 `CommandsHandle['setNotice']`）。
- **R89-architecture（7）**：L1 `readRequestHeader` 原始 accessor 与平台归一后同名两义；L2 `v31:116` run() llm 字面仍漏 op/reason/route（:137/:224 已要求）；L3 deep-run 归属（同 R88-L1）；L4 deliver 顶部 `audited=false→discard` 经薄 listener 不可达（建议 listener discard 或 TTL 口径）；L5 rows/runtime 13–15 与 model-policy 35–45 下界偏乐观（Slice 1 实跑 AST 回写+硬停规则）；L6 单源迁移的局部动作只写一次与 `ok:false` 色调（pause 路由不走 serviceResult，近死分支）；L7 `COPY:174`/`COPY:200`（同 R88-L2/L3）。
- **R90-product（12）**：L1/L3 主路径未提 curator/condense、更多说明“自动 tick”/`--deep/learn` 主语；L2 empty-list 模板与 unknown 可达；L4 de/ru 末段/G0-7 locale；L5 Section off `白名单模式已关闭` 无独立 key；L6 findings=0 只换 h3 保留 p 未钉；L7 待批/五组标签 8 语成品与母语审；L8 “上次结果”仅在 `llm.status==='skipped'` 时前置 skip 句未字面写；L9（既有）pause `ok:false` 绿字/suppress 失败仍成功句；“立即整理统一写 setNotice”易误读；L10 skip 轮运行记录仍绿色“正常”（run 级 succeeded，观察项）；L11 `.evo-notice.info` 落点未钉；L12 `curator run` 的 `value.report` vs `envelope.report` 措辞。

**判定**：以上均为低/可选/既有观察项，无高/中阻塞；三位均明确不因低项否决。

## 3. 已关闭的关键设计项（三十轮累计，结论以最终稿为准）

- 范围与真值：all 模式、开关默认关、空名单阻止开启、只 aux、无搜索/筛选/全选/清空全部/硬上限、运行位置阻止+提示不自动改、白名单放会话回顾卡最下面、允许只读/搜索/读记忆并记 usage/read-evidence、只拦自动复核与 memory/skill_manage 写、merge 不管。
- 唯一轮次来源与模型：assistant/message `source` 单源；`user-message` 等真实 `SessionFeedKind`；`routeUnknown` 粘性防混合 fail-open；工具证据逐字现网 `role:'tool-call'`（含 id）/`role:'tool-result'`（整条 data）；signals 含 `memory`/`skill_manage`/`skill`；单一 TTL（旧 `TurnAccumulatorStore` 删除/测试迁移）；`feed` 在 domain，rows 只传 `{kind,data}`；notice 过滤在 feed，inbox 唯一 claimed/discarded，`inserted` 仅 delivery；`injectNotice→{inserted:true,message:{id,source}}`/`onInserted(sessionId,message)`/id 一次/fire-and-forget。
- 交付顺序 A：audited→非 completed 原 `turnEnd`（在 `readWhitelist` 前，不读 settings/不记诊断/不看前台）→`readWhitelist`→off legacy→completed 非前台静默→readError skip→try settings→evaluate；pure evaluate audited→off→foreground→readError→disabled→inject→state/route/routeUnknown；未审计不 feed/claim/deliver。
- 一致性：single snapshot/`readWhitelist`/`evaluateEnable`/`whitelistFailureReason`/`whitelistView`；readError>degraded；inactive 忽略旧缓存 0/0b；`lastRunDegraded` 内层唯一生产者（对象且 `at` number；`[]`/`"x"`/空串/`{}`/坏 JSON 六例）；`safeReviewView` 包整个 view；feedbackDegraded/reportDegraded 局部；`viewStatus` 四态。
- 写门/curator：root `tools/pre-execute` prepend；platform 只 deps、不 import domain/rows；`CondenseLike` 本地结构接口；gate 工厂回调注入；ALS 唯一实例；UNKNOWN 仅 aux 无 pinned；`available=llm && streamOf`（rows 同判）；merge-aux 先 available 保留无 llm/非流式旧行为；`readGovernanceRoute` 旧默认回落（仅读抛错 route-unreadable）；`readGovernanceRoute`/`readLastUsed`/`readRequestHeader` 归一 ModelRoute|null（header 取 `.config`）；curator/condense 10 条 op×reason 白话；skip 只 `llm.status==='skipped'`；`r.skipped` 保留；`failed>0` 先 partial；状态 ok+info+all-data；Curator 单源通知/info 中性/role=status；ResultCard 仅 skip 显本地化句；上次结果 `{本地化 skip 句} · {plainCuratorSummary}`；`curator run` 非 skip=message、`curator report` 非 skip=JSON envelope；两行仅 llm skipped；`summaryOf` 旧机器串/`countsOfSummary`/`curatorSummaryText`（过期/归档/待批/合并/失败）；first-run-deferred/未知串回退；`待批` 独立 key 8 语。
- UI：reset 仅 busy/refreshing/selectionChanged 禁；关闭面板/修复态可用；空名单恢复/关闭与空草稿保存拦截分流；`panelOpen`/`selectionChanged`/`dirty`/`reviewModeDraft`（boolean `=== true`）；off→on 独立判 busy/refreshing/reviewModeDraft/dirty；保存/回读/冲突/最新值/采用最新值/保留我的选择；字段级 `恢复默认` vs 运行位置 `恢复已保存值`；mutate false 刷新后判冲突；更多说明 555 字逐字；Section/Page 非布尔“模式配置异常” vs 坏名单“配置无效”（诊断/tool 仍 config-invalid，不称同口径）；390 只改 `.evo-stat .evo-v.evo-text { flex:1 1 auto; min-width:0; overflow-wrap:anywhere; word-break:break-word; text-align:right }`，非 text 数字不变；locale 末段 zh `失败 0`/de `Fehlgeschlagen 0`/ru `Ошибок 0`。
- 预算/门禁：rows 107–135 + 其他 35–57 + 1265 = 1407–1457（目标 ≤1470/硬 1500）；platform +48–97→3939–3988（余 12/目标 ≤3995/硬 4000，>4000 DCR）；shared 30–48≤53；domain/ client 子账；fn.ge80/turn-pipeline 拆 <80；G0-10 必须 `--typescript D:\dsh\_lab\rc5-source\node_modules\typescript` 实跑+R01；C2/V1 显式 DCR+verify-parity；发布硬门（真实模型不发布除非用户明确豁免并记录、mock 不代、同 tag host+tools+UI、registry 新装 fresh profile/新版本不混 0.78、三层验收、G0-5/7/8/11 回写、桌面不声称）。

## 4. 未验证/外部边界（不因评审通过而消失）

- **G0-1..15 全部未真机**；G0-10/预算终值是预测（基线实测，Slice 1 首提交 AST+R01 回写）；390/暗色/读屏/8 语母语/真实模型/真实 timer/宿主重启/registry fresh 未验；桌面不声称。
- 外部边界：文件/shell/run_code/脚本/DB/外部同步旁路；review 模块未激活→off；旧 aux 运行中切模式不半途终止（后续写按 live 拒）；diagnostics 不持久；`--deep`/learn/job child 工具面；子代理/job child 静默；未审计会话不触发；多 prepend（最低 rc5；rc4-clean 仅源证）；默认治理路由 fresh 可见性（profile 配置路径）；`/evolution curator nominate`、`--deep`/learn 不在门控；condense 随 curator 行（缺行→SERVICE_UNAVAILABLE）。
- 发布硬门保留：真实模型证据拿不到不发布，除非用户明确豁免并记录范围；本次仅设计评审，**未写实现、未发布**。

## 5. 归档与结论

- 报告：`reviews/round-30/R88-protocol.md`、`R89-architecture.md`、`R90-product.md`；本文件 `REVIEW-ROUND-30.md`。
- v31 冻结 `MODEL-WHITELIST-DESIGN.v31.md`（评审内容 sha256 `4585480a…`）；`COPY-DECK.md` sha256 `8fe11831…`；canonical `MODEL-WHITELIST-DESIGN.md` 仅追加最终通过状态/归档尾注（评审内容不变）。
- **三位独立评审均 pass-with-nits，0 高 / 0 中：设计评审通过。** 通过＝设计评审通过，不等于已实现、已验证、可发布；实现/发布另过 G0 与真实模型硬门。
- 仅审计文档；未改产品源码；v0.78.0 tag 未动；未实现/未发布。
