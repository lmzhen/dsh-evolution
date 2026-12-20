# Evolution 0.71.1 独立代码审计：Client / UI / Settings / i18n

## 范围与方法

- 审计对象：`D:\dsh\dsh-evolution-1.0`，HEAD `80da0a357cba7dc8115d506bdc048674e62f9c06`，`packages/evolution/package.json` 版本 `0.71.1`。审计期间未修改源码/配置，只新增本报告。
- 全量阅读了 `packages/evolution/src/client/**` 的入口、transport/store/hooks/primitives、全部 12 个视图文件（10 个工作台视图、`skill-detail` 子视图与 `settings`）、设置元数据与相关测试；`param-copy.ts` 和 i18n catalog 除人工抽样外，还用 Node 对整个表做了完整性、占位符、动态枚举键覆盖检查。`packages/evolution/locale/*.json` 不是 UI 文案，而是 `gen.mjs` 生成的**插件页元数据**；已读 `gen.mjs`、`build-client.mjs` 并运行 `node packages/scripts/gen.mjs --check --json`。
- 对照的平台实现：`D:\dsh\_lab\evolution-1.0\g4-build\overlay\packages\client\ui-settings\src\client\{config-form-types.ts,config-form.ts}`、`packages\client\locale\src\client\index.ts`、`packages\client\connection\src\client\rpc.ts`、`packages\settings\settings\src\index.ts`、`packages\boot\app-boot\src\profile.ts` 等；未读取或修改任何 DSH profile。
- 服务端返回形状核对到 `src/platform/routes.ts` 与对应 domain 实现，因为客户端大部分 view 只是把服务端值整形后渲染。
- 已运行：全部 `packages/evolution/tests/client/*.test.ts`（**75/75 pass**）；`gen.mjs --check --json`（26 个产物、24 locale、2 patch、`stale: []`）；以下各条中的定向 `node --input-type=module` 探针。这些探针只读源码、在内存中调用纯函数，没有写测试文件。**未运行全量构建、发布、真实浏览器或宿主写回。**

## 结论摘要

共 **20** 条已确认发现：**P0=0，P1=4，P2=11，P3=5**。

最应先处理的是四条 P1：

1. 设置页把平台 `ConfigForm.mutate()` 的布尔拒绝当成成功，Host 没保存也显示“已应用”，并清掉用户草稿。
2. 维护报告的适配器和视图都能把 `noIssues=false`（审计被截断/不完整）翻成“这次没有发现问题”。
3. 记忆页把服务端多态单位 `limit` 当字符预算，默认 token 模式下会显示错误预算/错误的超限警告；同时状态枚举与 `MemoryService` 不一致。
4. `strictCrossSource` 等若干标为 E3/live 的设置在运行时没有消费者；其中 `strictCrossSource` 的八语文案明确承诺“拒绝引用插件外文件”，实际是安全假开关。

现有客户端测试主要验证“理想形状能解析/文案齐全”，没有用平台真实返回类型约束 UI 写入，也没有覆盖失败拒绝、非成功 domain ack、终页分页、预算单位或旧 schema 值。因此 75 个测试全绿并不能覆盖下列缺陷。

---

## 已确认缺陷（P1）

### UI-01（P1）设置写入忽略 `mutate(): Promise<boolean>` 的 `false`，失败也报“已保存”并丢失草稿

- **位置**：`packages/evolution/src/client/views/settings.ts:101-115`；`packages/evolution/src/client/context.ts:49-54`。
- **平台契约证据**：`overlay/packages/client/ui-settings/src/client/config-form-types.ts:55` 声明 `mutate(...): Promise<boolean>`；`config-form.ts:129-147` 在 Host 拒绝/过期 revision（`!response.ok`）或成功回读后返回 **`false`/`true`**；只有 transport 失败才 reject。`config-form.ts:169-171` 对已 dispose 的写入也解析为 `false`。
- **机制**：插件把返回类型弱化成 `Promise<unknown>`，`run()` 只 `await form.mutate(ops, snapshot.revision)`，不检查结果；只要没抛异常，就 `setDraft(undefined)` 并显示 `settings.saved` / `settings.resetDone`。数字越界（如 `pendingTtlMs=-1`）、enum 被 Host 拒绝、revision 冲突、disposed 等真实拒绝路径都会走这里。
- **影响**：设置值实际没写入，却显示成功并丢弃用户输入；重置被拒绝也显示“已重置”。这是设置页最重要的写路径错误，且 `context.ts` 的错误类型使 TypeScript 无法提醒。
- **定向验证建议**：用 `ConfigFormLike` stub `mutate: async () => false` 渲染/调用 FieldRow（或抽出 `run` 的纯逻辑），断言不得清 draft、不得显示 saved/resetDone、必须显示拒绝或重新读取后的冲突提示。现有 `tests/client/settings.test.ts` 只覆盖纯校验/序列化，不覆盖该返回值。
- **修复**：把 `ConfigFormLike.mutate` 改为 `Promise<boolean>`；仅 `accepted === true` 才清 draft/报成功。`false` 时保留 draft、报冲突/值无效，等待平台镜像刷新后让用户决定；最好给 `false` 保留现有 revision/开启 conflict 状态。
- **置信度**：已确认（插件与平台源码）。

### UI-02（P1）维护报告把不完整审计的 `noIssues=false` 重算为 `true`，UI 再用 `||` 二次覆盖，显示“没有问题”

- **位置**：`packages/evolution/src/client/adapters.ts:477-490`；`packages/evolution/src/client/views/maintenance.ts:63-84`。
- **机制**：适配器写的是 `noIssues = inner.noIssues === true || (findings.every(f => f.verdict !== 'over') && failed.length === 0)`。服务端 `domain/ops/maintenance.ts:215-224,367-368,409-413` 会在 `health.scan.truncated` 时明确给 `noIssues=false`，但 `failed` 只填 unreadable/support-unknown/support-incomplete，`findings` 只列 over；所以“截断但无 failed/over”的真实报告被适配器算成 `true`。即使适配器修好，视图第 74-75 行仍用 `report.noIssues || issues === 0` 把显式 `false` 再改成 true，且接口没有保留 `noIssuesReason` 供显示。
- **复现（已运行，纯函数）**：用 `normalizeMaintenance({ status:{status:'succeeded',active:false}, report:{runId:'r', artifactRef:'x', resultRef:'artifact:x', report:{noIssues:false, noIssuesReason:'a bounded read hit its limit; the audit is partial', findings:[], failed:[], handoff:{enabled:false}, finishedAt:1}}, facts:null, reachability:null })`，输出 `v.report.noIssues === true`。
- **影响**：直接违背 `features.md:131` 与维护实现 CM-08 的“只有审计完整才 no_issues，否则不伪造无问题”。用户会把未完整审计当作健康。
- **修复**：适配器只信任显式 `inner.noIssues === true`（缺失用 `null/undefined` unknown，绝不按列表推导 true）；保留 `noIssuesReason`。视图在 `noIssues !== true` 时显示不完整/原因及失败项，不能用 `issues===0` 作正向条件。补真实 `assess()` 截断快照到 adapters/view 的回归。
- **置信度**：已确认。

### UI-03（P1）记忆页把 `MemoryService` 的多态 `limit` 当字符上限，并漏掉真实状态枚举，默认 token 模式预算/超限提示错误

- **位置**：`packages/evolution/src/client/views/memory.ts:38-52,142-164`（另 `:68-77`）。
- **服务端真实语义**：`domain/memory/memory-service.ts:107-115` 返回的 `limit = tokenLimit ?? charLimit`，`tokenLimit` 单独存在；`domain/memory/memory-model.ts:97-103` 的 `state` 是 `empty|external|over-limit|canonical`，`isOversized` 分支另给 `oversized`。
- **机制 A（单位）**：UI 把 `data.limit` 一律传进 `memory.budget.chars`、`BudgetBar` 和 `over = data.chars > limit`。默认 token 模式 `limit=800, tokenLimit=800`，UI 会把 `data.chars` 与 **token 上限 800** 比较并标成“字符”；准确 token 预算其实在 `data.tokenLimit`/`data.tokens`。例如 `chars=900, tokens=350, limit=800, tokenLimit=800` 时服务端 state 为 `canonical`，UI 却显示“900 / 800 字符”“超出上限 100”且进度条 100%。
- **机制 B（状态）**：`MEMORY_STATES` 与 `stateTone` 只认识 `ok/warn/over/unavailable/unknown/empty/canonical`，而默认 token 满额时真实值 `over-limit`、外部编辑 `external`、超大文件 `oversized` 都不在表内，`stateLabel` 直接透出原始英文协议词，`stateTone` 给 neutral/未知而非错误；`state === 'over'` 分支也不会命中服务端真实值。`over` 局部变量只是按 chars 的猜测，不是服务端判断。
- **影响**：默认配置下记忆预算、百分比和超限告警系统性误导；外部漂移/超大状态无本地化且缺少正确严重度。
- **修复**：按 `tokenLimit !== undefined` 选择实测单位：token 模式只用 `tokens/tokenLimit`，字符模式才用 `chars/limit`（`limit` 仅在无 token 单位时当字符上限）；预算条明确传单位。以服务端 `state` 为超限/漂移/超大的唯一来源，完整映射 `over-limit/external/oversized` 的八语文案/tone，不再用同时比较两种量推导 over。补多态 `MemoryReadView` fixture。
- **置信度**：已确认（静态算术与两条实现逐行对照）。

### UI-04（P1）`strictCrossSource` 是无运行时消费者的安全假开关；另有 3 个已标记 live 的控件对行为无影响

- **位置**：`packages/evolution/src/client/settings/params.ts:70-71,82,133`；对应八语文案 `packages/evolution/src/client/settings/param-copy.ts:28-29,43,50`；平台声明 `src/platform/config-schema.ts:57-58,220-221`。
- **证据**：对 `src/**/*.ts`（排除 client/schema/contract 再检查）按词做全量计数：`strictCrossSource`、`maxConsolidationFailures` 在运行时路径 **0 次出现**；`mergeSkippedTtlDays`、`mergeRunTimeoutMinutes` 只在 `domain/merge/config.ts:49-50` 读取，并在 `domain/merge/commands.ts:23,219` 的 doctor 文本输出，决策/扫描/超时均不消费。`strictCrossSource` 的文案 `param-copy.ts:50` 明确承诺“技能引用了本插件之外的文件时拒绝写入”，schema 注释也说“block instead of warn”；没有任何校验代码实现它。`docs/configuration.md:267,289` 已承认后三项中的三个没有行为效果，但设置页仍把它们全部列为“Editable settings / live”，没有“仅声明/未生效”提示。
- **影响**：用户以为启用了外部引用拒绝保护，实际写入策略不变；设置 merge 保留期/运行上限/记忆重试次数也不会改变任何行为。即使部分限制文档有记载，GUI 的可操作承诺与实际矛盾，仍属于功能缺陷。
- **修复**：未实现前不要把字段展示为可生效的 live 开关：从写表单移除或只读标“未接入/无效果”，同时把 `PARAM_CATALOG` 的 `applies` 改成真实值并更新契约/文案；`strictCrossSource` 要么实现到真实写授权并加“设为 true 后外部引用写入被拒”的行为测试，要么明确退役。为每个 E3 字段加“有行为消费者”的元测试（至少排除绝不消费的键）。
- **置信度**：已确认。

---

## 已确认缺陷（P2）

### UI-05（P2）跨字段校验只保护一个方向，且数值校验不镜像 schema 的整数/最小/最大值

- **位置**：`packages/evolution/src/client/settings/params.ts:94,170-205,256-259`；对照 `packages/evolution/src/domain/curator/settings.ts:71-78`、`src/platform/config-schema.ts:26,48-54,80-102`。
- **机制**：只有 `archiveAfterDays` 声明 `atLeast: staleAfterDays`，`invalidReason` 也只检查当前字段的 `atLeast`。反向把 `staleAfterDays` 调到大于已存 `archiveAfterDays` 时返回合法；服务端 schema 只分别限制 `min(1)`，不做跨字段拒绝，保存后 runtime 读设置会把 `archiveAfterDays` 有效值抬到 stale，而 configForms 仍回显用户存的旧 archive。定向纯函数输出：`invalidReason(stale,'100',peer archive '40') === null`，反向 `archive='40', peer stale='100'` 被拒。另 `pendingTtlMs='-1'` 返回合法，`1.5` 对声明整数的间隔也不会被客户端拦截。
- **影响**：设置页声称的唯一关系约束可被另一个字段绕过，造成 UI 显示阈值与运行时有效阈值不一致、归档策略被静默改变；非法负数/小数/超上限值发往 Host 后被拒绝（再叠加 UI-01 还会误报成功）。
- **修复**：校验规则由一份可共享声明/表驱动（min/max/integer/union + 双向跨字段关系）；编辑 stale 时若高于 archive 也应拒绝，或同一次原子 `mutate([set stale,set archive])` 明确联动并展示新值。补双向与 schema 边界测试。
- **置信度**：已确认。

### UI-06（P2）下拉控件不覆盖 schema 明确接受的历史值：`approvalConfirm='timeout'`、`reviewNotice=true/false`

- **位置**：`packages/evolution/src/client/settings/params.ts:63,121`；`src/platform/config-schema.ts:27-28,153-154`；`src/domain/review/model.ts:67-68`。
- **机制**：schema 为兼容保留 `approvalConfirm` 的 `'timeout'`、`reviewNotice` 的 boolean；domain 把 `true→all`、`false→off`、`timeout→ask`。设置页 choices 却只有 `auto|ask` 与 `errors|all|off`，`controlText(true)` 得到 `"true"`，`<select value="true">` 没有任何匹配 option，浏览器会空白显示或显示首个选项，都不是真实有效值；用户也无法从选项看出它等价于 all/off/ask。
- **影响**：仍带着旧配置值的用户一打开设置就看到错误/空白控件；若随后保存别的字段，镜像语义没有被呈现，容易误改通知/审批行为。
- **修复**：加载时把 legacy 值显示为对应有效选项（true→all, false→off, timeout→ask），或提供显式 legacy 选项并在首次保存时规范化；加测试遍历 schema 每个 union 成员都能被控件表示。平台侧更佳是迁移旧值或 schema 输出归一化器。
- **置信度**：已确认（平台 schema/domain 与 DOM select 语义）。

### UI-07（P2）真实服务端枚举缺少本地化键：53 条参数显示英文 `None`，整理计划 `stale/reactivate` 显示英文原词

- **位置**：`packages/evolution/src/client/views/diagnostics.ts:227-229`（`tryKey('params.applies.'+value, humanizeKey(value))`）；现有键 `src/client/i18n/catalog.diagnostics.ts:74-76` 只有 live/restart/unknown；`packages/evolution/src/client/views/curator.ts:225`；现有键 `src/client/i18n/catalog.ops.ts:73-77` 缺 `stale/reactivate`；产生值处 `src/platform/routes.ts:389-396`、`src/shared/contract.ts:99-135`。
- **证据**：Node 扫描 832 个最终 catalog 键：`PARAM_CATALOG` 99 条中 **53** 条 `applies='none'` 无 `params.applies.none`；curator route 明确产出 `kind:'stale'`、`kind:'reactivate'`，catalog 两者都无；`merge.stage.verify` 也缺失（当前新 model stage 多为 decide，属潜在同类）。
- **影响**：中文/日/德等所有界面都把已知协议词当作未知值回退为 humanize 的英文（None/Stale/Reactivate），非英语 i18n 不一致；测试只确认“字面引用的键存在”和13个信号，不检查运行时拼接值的覆盖。
- **修复**：补齐三组键的八语文案；对服务端导出枚举（applies、curator plan kind、merge stage/status 等）加覆盖测试或类型化 key map，禁止以 humanize 作为已知值的正常呈现。
- **置信度**：已确认。

### UI-08（P2）Merge 分页到达末页后游标回退，会无限重复追加同一页；刷新不清分页状态，空列表刷新错误被吞

- **位置**：`packages/evolution/src/client/views/merge.ts:142-198`（重点 `148-165,172-185`）；服务端每页默认 50、末页 `nextCursor:null`：`src/domain/merge/view.ts:120,248-260`。
- **机制 A**：初始 `cursor=null`，`loadMore` 用 `from = cursor ?? nextCursor`。若首屏有下一页 `nextCursor=C1`，用户点“加载更多”取完末页，返回 `nextCursor:null`，于是 `setCursor(null)`；但首屏 resource 的 `nextCursor` 仍是 C1，`hasMore = cursor !== null || nextCursor !== null` 永为 true，下次 `from = null ?? C1` 又取末页并 append，重复无限。超过 50 条待批 merge（或有下一页的 expired 列表）即可触发。
- **机制 B**：成功 refresh/invalidate 只换首屏 resource，`moreRows` 与 `cursor` 不重置；已决定/已删除的行会留在拼接结果，或新首屏与旧后页错配重复。需要以 page identity/refresh generation 重置。
- **机制 C**：`rows.length===0` 在读取 `lastFailure` 前就 return `EmptyState`；初始读到空列表后刷新失败时，store 保留 `data:[] + lastFailure`，页面只显示空态，不显示刷新错误/重试，违背“刷新失败不清空、错误不是空态”的既有契约。
- **修复**：区分“尚无后续页（undefined）”与“已到末尾（null）”，用单一 `nextCursor` state 初始化为当前 page 的 nextCursor 并在 page 被替换时重置；append 去重或按 id 重建；先渲染 `lastFailure` 再判空。补 >50 行跨三页、末页、刷新后变更的 view/store 测试。
- **置信度**：已确认（状态机直接推演）。

### UI-09（P2）`curator.run` / `maintenance.run` 的 domain 级失败或 skipped 被成功通知覆盖

- **位置**：`packages/evolution/src/client/views/maintenance.ts:192-205`；`packages/evolution/src/client/views/curator.ts:159-165`；返回路径 `src/platform/routes.ts:508,519-522`；domain 返回 `src/domain/ops/maintenance.ts:462-483,492-497`、`src/domain/curator/service.ts:393-408,425`。
- **机制**：`useAction.run` 只把 API envelope `{ok:true}` 当成功，随后 onSuccess 无条件设 ok notice。`maintenance.run` 路由直接返回 service 结果：冷却返回 `{ok:true,skipped:'cooldown'}`、已运行返回 `{ok:true,skipped:'already-running'}`、取消/超时为 `{ok:false,code:'CANCELLED'|'RUN_EXPIRED'}`，但 UI 仍显示“维护报告已生成”。`curator.run` 异常被 service 包成 `{ok:false,failed:[...],message:'curator 运行失败…'}` 放进成功 envelope，UI 仍显示“已请求一次整理”；`normalizeCuratorRun` 甚至没有保留 `ok`，无法让 view 区分。
- **影响**：操作并未完成/没有生成新报告却给成功反馈；冷却窗口内重复点“生成报告”很常见，会让人误以为刷新了旧报告。Curator 失败也只在对下卡片的 failed 行里可见，顶部通知相反。
- **修复**：onSuccess 检查 `data.ok === false`、`data.skipped`、`data.code`，按失败/跳过显示明确 notice，不宣称 done；success 仅在 `ok!==false && skipped===undefined` 时显示。把 `ok/skipped/code/handoff` 等加入 client ack 类型与 `normalizeCuratorRun`，补真实 ack fixture 测试。
- **置信度**：已确认。

### UI-10（P2）审批页的 stale/expired 状态机断链：已有 stale 永远列不出来，过期项提示“可取消”却不给取消按钮，并错误地对非 stale 失败开放 restage

- **位置**：`packages/evolution/src/client/views/approval.ts:92-120,169-181,202-209,218`；服务端 `src/platform/routes.ts:285-294,117-121,429-432`。
- **证据 A**：工作台只调用 `approval.pending {status:'all'}`；route 无论 all/executing/pending 都只 `listProposals({status:'pending'})`（executing 返回空）。数据库已为 `stale` 的提案不在任何查询结果中，而 `approval.restage` 又只接受 `existing.status==='stale'`。因此只有“在当前页面刚点批准失败”的 id 被本地 `staleIds` 记住时可重暂存；刷新/重开工作台后，所有已有 stale 待批从 UI 消失，既不能 restage 也不能清理。
- **证据 B**：`decide/restage` 的 onFailure 对 `PROPOSAL_EXPIRED`、`PLAN_NOT_APPLICABLE` 也调用 `onStale`，`RowActions` 看到 armed stale 就只给 Restage。Expired 通常是 rejected/不可重暂存；not-applicable 仍可能是 pending，restage 路由都会以 NOT_PENDING 拒绝，但 UI 先隐藏了原可用的 reject/cancel。
- **证据 C**：服务端 expired 行明确 `actions:[]`，客户端先 `if (expired) return <p>...expiredHint</p>`，文案 `catalog.ops.ts:48` 却写“can cancel it to keep the list clean”；实际渲染没有任何 cancel/reject/preview 按钮。
- **影响**：审批恢复路径对已有 stale 实际不可用，过期项不能按文案清理，错误重暂存浪费一轮请求并误导用户。
- **修复**：让 `approval.pending` 支持明确返回 stale（或新增 stale 查询/状态参数）并显示 restage+reject；本地只对 `PROPOSAL_STALE` 标记 restage，expired/PLAN_NOT_APPLICABLE 保留合法按钮或显示终态与原因；expired 行提供可用 cancel/reject（或修正服务端 actions 与文案一致）。补 stale 已有数据、过期、not-applicable 三组 UI 测试。
- **置信度**：已确认。

### UI-11（P2）总览“需要处理”把技能的**总量**和记忆的**总量**也当告警项

- **位置**：`packages/evolution/src/client/views/overview.ts:21-34,51-70`。
- **机制**：`attentionOf(data)` 只是 `tilesOf(data).filter(count > 0)`，而 tiles 同时包含非告警的总量 `skills`、`memoryEntries`，以及真正的告警 `pendingApprovals/mergePending/reviewFindings/healthWarn`。任何非空技能库/记忆库都会放进“需要处理”卡片，并套 `Badge tone="warn"`；`overview.quiet` 只在两库都为空时才出现。
- **影响**：健康用户在总览持续看到“需要处理：技能 N、记忆 M”的伪告警，压过真正待批/健康问题，属核心首屏信息错误。
- **修复**：给 TileSpec 明确 `attention:boolean` 或只从 approval/merge/review/health 构造 attention items（注意排除 null 未知），总量只留在 TileGrid。加“skills=5,memory=3,其余0 应 quiet”的测试。
- **置信度**：已确认。

### UI-12（P2）请求超时只覆盖拿到响应头，不覆盖 `response.json()`；body 卡住会误报 HTTP 200 server error 或永不结束

- **位置**：`packages/evolution/src/client/transport.ts:233-273`（`245-253,260-263`）及 `:201-214`。
- **机制**：fetch 分支 `withTimeout(send(...))` 只 race `fetch` 返回 Response；之后 `await fromFetchResponse(response)` 的 `response.json()` 在 race 外。timer 到点确实 `abort()`，但 timeout promise 已输掉 race，调用方不受影响；真实 fetch 的 body 读取以 AbortError reject，被 `fromFetchResponse` 的 `catch` 当解析失败，200 就被归类为 `{kind:'server',status:200}`，不是 timeout。若自定义/替代 carrier 的 `json()` 不响应 signal，则调用永久 pending。
- **定向探针（已运行）**：`callRoute` + `transport.fetch` 返回 `status:200`、`json()` 等 abort 才 reject、`timeoutMs:40` → 约 52ms 返回 `{"ok":false,"failure":{"kind":"server","status":200}}`；`json()` 永挂的版本在 `Promise.race(..., sleep(180))` 后仍是 `STILL_PENDING`。现有 `transport.test.ts` 只让 fetch 本身超时，不覆盖 header 已到 body 卡住。
- **影响**：75s 诊断超时/45s 普通超时对响应体不成立；界面显示“服务返回了错误（200）”或 spinner 永远不结束，重试也无法恢复该请求，且遗留 pending promise/定时器。
- **修复**：把“发送 + 读取/解析 body”整体纳入同一个有 deadline 的操作；abort 时把 body AbortError 映射为 timeout；用 try/finally 清 timer/监听；或对 Request/Response parity 做统一 AbortSignal.timeout。补 body 在 header 之后卡住的测试。
- **置信度**：已确认（定向探针）。

### UI-13（P2）每个 `useResource` 订阅整张 store，已访问但隐藏的所有视图随任一资源变化一起重渲染

- **位置**：`packages/evolution/src/client/ui/hooks.ts:12-13,29-36`；`packages/evolution/src/client/store.ts:60-66,87-99,119-130`；`packages/evolution/src/client/shell.ts:158-165`。
- **机制**：store 每次 loading/ready/failed 或 invalidate 都构造新 `StoreState`；`useResource` 用 `useSyncExternalStore(store.subscribe, store.getState)` 返回**整个** state，没有按 key selector/版本比较。`WorkbenchPage` 把所有 visited 视图保留挂载（hidden），每个还各自有 1-3 个资源（Health 还共享 maintenance；Settings 诊断卡同源）。任一资源的一次 loading+settle 会通知全部订阅者并触发整棵 visited view 重渲染；invalidate 即使没有匹配任一已加载 key 也 emit。Health 200 行、诊断/参数表等重内容会在完全无关的请求阶段反复协调。
- **影响**：随访问过的页面和资源数线性放大，隐藏页面也参与；打开多页后每次筛选/刷新/写入都显著增加 React 工作，形成典型的全表订阅重渲染热点。不是单次慢请求问题，而是结构性 O(全部订阅者×每次 emit)。
- **修复**：store 提供按 key 的 subscription/`getResource(key)` snapshot，用 `useSyncExternalStore` 只订阅该 key（或 selector + equality）；invalidate 仅在内容变化且通知相关 key；拆通常驻壳/仅活动视图渲染（或 memo 隐藏页且不订阅）；对 store 高频 emit 使用批处理。可加一个 render-counter 回归验证改一个 key 不会 render 无关 key 的组件。
- **置信度**：已确认（机制静态可推；未做浏览器 benchmark）。

### UI-14（P2）`useAction` 没有 in-flight 代际/串行化，单字符串 busy 会被并发动作相互清零、覆盖通知

- **位置**：`packages/evolution/src/client/ui/hooks.ts:53-72`；实际可并发入口如 `views/approval.ts:56-70,161-181,262-265`、`views/maintenance.ts:209-213`、`views/curator.ts:179-185,195-204`。
- **机制**：`run()` 无 `busy`/ref guard，也不分配 request token；每个调用先 `setBusy(key)`、`setNotice(null)`，各自 finally 无条件 `setBusy(null)`，失败/成功各自 setNotice。Approval 的按钮只按本行 `busyAction` 禁用，行 A 请求中行 B 仍可点；Maintenance 的 run/facts/handoff 也只按各自 key 禁用；Curator suppress 有独立 local busy 且结束后无条件清空。A 慢、B 快时，B 的成功通知可被 A 的后续失败覆盖；A 先结束会把正在做 B 的 busy 清掉，让用户重复提交。`suppress` 的 reason 在请求前就清空，失败后也不能原地重试。
- **影响**：并发/重试下按钮 loading 与通知不再对应实际最后动作，用户无法判断哪个操作在进行，可能重复提交破坏性决定；属于明确的异步竞态，而非只是代码风格。
- **修复**：让 ActionController 持有 `inFlightRef`/token；仅最新 token 可清 busy/setNotice；或按视图明确串行队列并统一禁用冲突按钮（读取当前 ref 防同一事件循环连点）；保留失败动作的草稿。补 deferred Promise 乱序 settle 测试。
- **置信度**：已确认（逻辑推演，未做浏览器定时竞态测试）。

### UI-15（P2，契约技术债）前端消费的 shared DTO 已与真实返回漂移，靠 `asArray`/`Array.isArray` 与启发式适配器掩盖

- **位置**：`packages/evolution/src/shared/contract.ts:74-80`（另 `:77`）；实际 `src/domain/merge/view.ts:12-54`、`src/platform/routes.ts:365,374,389-396,403-407,333-334`；客户端兼容猜测 `src/client/adapters.ts:1-10,137-166,348-377,493-556`、`src/client/adapters-pages.ts:143-165,241-264`。
- **证据**：shared `MergeViewData.active?: MergeRunSummary|null`、`degraded?: boolean`，真实返回 `active: MergeRow[]`、`expired: MergeRow[]`、`degraded?: string[]`；客户端必须用 `asArray(data.active)`/`Array.isArray(data.degraded)` 才能工作，任何按 shared 类型编程的调用方都会把数组判错。shared `HealthRowsData.scan.status` 只允许 complete|unavailable，route 实际可回 partial、unknown（`routes.ts:334`）。`MergeViewData.last` 在新 view 不产出，Review/Curator/Maintenance 多为 `JsonValue`，导致 557+270 行猜测旧字段别名的适配器以及大量 `as unknown`/casts。
- **影响**：契约被文档/类型系统称为稳定前端接口，却无法约束真实边界；任何一端改字段不会让另一端编译失败，本次发现的维护 noIssues、memory 状态等就属于同一类漂移。维护成本高且测试容易只测虚构 fixture。
- **修复**：把真实 view DTO 提升为单一权威类型/判别 schema（至少 active/expired/degraded、scan partial/unknown、memory 单位/状态、curator plan kind、review findings），用同构 JSON Schema/zod 或类型级契约测试锁住 sender↔receiver；有 legacy 别名时只保留一个明示兼容层并标 deprecated，勿在渲染层无限猜测。
- **置信度**：已确认。

---

## 已确认缺陷（P3）

### UI-16（P3）侧栏待办角标/首屏计数只在挂载时取一次，决定批准或合并后一直显示旧数字

- **位置**：`packages/evolution/src/client/shell.ts:117-151`；失效入口如 `views/approval.ts:197-201`、`views/merge.ts:282-287`，它们 invalidate 的是共用的 `overview/approval/merge` 查询，不触碰 shell 自己 local `counts`。
- **机制**：`useEffect(...,[base])` 直连 `base.api.query` 两次，把结果放 useState `counts`，没有订阅 store epoch、没有在命令成功后重取，也没有可触发刷新。批准最后一项后导航“审批”角标仍显示旧数量，直到整页重载。
- **影响**：主导航的待办提示/自动落地判断会长期失真。低严重度但确定。
- **修复**：把 counts 建模成 store 资源或在 store epoch/相关 key invalidation 后刷新；更简单是让 shell 从已缓存的 approval/merge 资源派生数量并订阅。
- **置信度**：已确认。

### UI-17（P3）技能详情的完整描述复用了列表两行截断样式，长描述永远折叠且无展开

- **位置**：`packages/evolution/src/client/views/skill-detail.ts:240-243`；`packages/evolution/src/client/styles.ts:148`。
- **机制**：`.evo-skill-desc` 固定 `display:-webkit-box; -webkit-line-clamp:2; -webkit-box-orient:vertical; overflow:hidden`，原本用于列表摘要；DetailFacts 的 `<p>` 又使用同一 class。契约允许 description 长达配置的 1024 字符，详情页却只显示两行、无 title/展开/完整正文替代入口。
- **影响**：用户无法在技能详情读到完整描述（包括何时使用之前的重要信息）；信息缺失不报错。
- **修复**：拆 `.evo-skill-desc--clamped`（仅列表）与详情普通段落，或详情可展开；保留 `white-space:pre-wrap`/换行。
- **置信度**：已确认（CSS/JSX 对照；未做真实浏览器截图）。

### UI-18（P3）参数表的 React key 使用 `row.id`，真实目录存在 7 个同 id `skills.root`，产生重复 key

- **位置**：`packages/evolution/src/client/views/diagnostics.ts:246-253`；`src/platform/routes.ts:162-168`；`src/shared/contract.ts:119-122`。
- **证据**：`buildParamsView` 对非 removed 行一律 `id = target`，7 条旧根别名目标都是 `skills.root`，所以返回 7 行相同 id；UI 直接 `key={row.id}`。定向统计输出 `['skills.root',7]`、6 个额外重复。
- **影响**：React 重复 key 警告；筛选/重新加载时协调可能错配或漏更新行，不是正确身份。当前内容只读所以影响有限。
- **修复**：key 用稳定唯一的 `legacy id/alias + target`（ParamRow 增加唯一 catalogId 或 UI 用 `row.alias ?? row.id` 并加组/索引消歧）；类型/查询明确 id 非唯一。
- **置信度**：已确认。

### UI-19（P3）共享 Tabs 只实现 `role=tab` + click，缺 roving tabIndex/方向键/Home-End 与 `aria-controls`/`role=tabpanel`

- **位置**：`packages/evolution/src/client/ui/primitives.ts:140-156`；调用处 `views/diagnostics.ts:307-312`、`views/skills.ts:117`、`views/memory.ts:181-190`、`views/merge.ts:298-301`、`views/approval.ts:273-281`。
- **机制**：所有 tab 都在普通 Tab 顺序中，未实现 WAI-ARIA tabs 的左右/上下方向切换、Home/End、焦点与激活同步；切到的内容区没有 `role=tabpanel`/`aria-labelledby`，按钮无 id/aria-controls。键盘仍能逐个 Tab+Enter 使用，所以不是阻断，但不满足声明的 tab 语义。
- **影响**：键盘/读屏用户需要多次 Tab，无法用方向键浏览变化的面板，读屏不会把当前 tab 与面板关联。另有筛选变化后焦点管理不明确。
- **修复**：做通用可访问 Tabs（roving tabIndex、ArrowLeft/Right/Home/End、id/aria-controls、面板 tabIndex=0 与 aria-labelledby），各面板透传 role/label；加键盘交互测试。
- **置信度**：已确认（现有实现）；未做读屏实机。

### UI-20（P3）`param-copy.ts` 声明的生成器不在仓库、`gen.mjs` 也不生成/校验 UI 八语目录，维护依赖不可复现

- **位置**：`packages/evolution/src/client/settings/param-copy.ts:1-5`（“Emitted by `_lab/.../emit-param-copy.mjs` … Do not edit by hand; rerun the script”）；`packages/scripts/gen.mjs:1-10,114-119,215-224`。
- **证据**：`gen.mjs --check` 只覆盖 3 包 ×8 locale 的 `{meta.title,meta.description}`、2 个 patch、gen-registry；不读取任何 `src/client/i18n/catalog.*.ts`/`param-copy.ts`，仓库内无该 emit 脚本。param-copy 中 44 字段 ×8 语言的 label/hint/unit/enum 是 148 行的已入库产物；本次 Node 完整性检查确认当前非空、被引用枚举都有标签，但未来源脚本变更没有 freshness gate。
- **影响**：维护者无法从本仓库按文档重生文案，容易手改/漂移；G03“生成源码与产物一致”的保证不覆盖真正给用户看的 UI 文本（只覆盖插件市场元数据）。
- **修复**：把 emit 源脚本纳入 `packages/scripts` 并接单入口 gen/check，或把 E3 文案迁回仓库内类型检查的 catalog 行并加生成哈希；gen 文档/测试明确“bundle locale metadata ≠ UI dictionaries”，避免误以为 24 个 locale 已校验界面。
- **置信度**：已确认。

---

## 高概率/待验证风险（不计入已确认数量）

1. **恢复默认后 override 标记可能不消失（需真实 Host 写回验证）**  
   插件按平台 API 发 `{op:'unset', path:[key]}` 是正确的；但平台 `overlay/packages/settings/settings/src/index.ts:370-377` 在 inherited 层存在显式值时把 unset 改写成 `set inherited`，随后 `configEditor` 只在整份 config 等于 base 时删除 override（`config-editor/src/index.ts:230-251`）。若同一卡片还有其他 override，复位字段仍出现在 `raw user`，而 `settings.ts:96,136-141` 以 presence 判断 `isOverridden`，可能复位成功后仍一直标“已覆盖”并显示复位按钮。本次未启动 Host/写 profile，标待验证；若复现，应在平台 unset 持久化时删除该键，或插件在确认后把“等于 inherited”的值视为未覆盖（更推荐修平台）。
2. **真实浏览器、IPC/worker carrier 与窄屏布局未验证**  
   本次按只读要求未启动 GUI/宿主；所有设置写返回、分页、并发动作均为源码/纯函数/定向探针确认，DOM 级效果（select 空白具体外观、CSS line-clamp、多语换行、窄屏表格宽度）未做真实浏览器截图。平台 `RpcFetch` 类型确为标准 `(input,init)=>Promise<Response>`，插件参数形状兼容，但 worker preview 隧道路由自定义 exact route 的真实行为仍只到平台源码层，未实机。
3. **默认 token 模式与 `configForms` 有效值的边界**  
   `readCuratorSettings` 的 clamp 发生在领域读取，不等于平台 schema-resolved `snapshot.value`；因此 UI-05 中“存 archive<stale 后 UI 显示 archive 旧值、runtime 使用抬高的值”除非另有 sync 修正，否则会持续到下次存值。本次由两份源码推导为高概率，未在真实宿主写入复现。

## 文档与实现偏差（观察，不计入 findings_count）

- `docs/configuration.md:14` 与生成 patch 注释称平台 `configForms` entry id 是 `<bundle 包名>#<rowId>`；当前 overlay 的 `settings/describe` 实际用 `entry.options.id`（`settings/src/index.ts:329`），Loader 的 insert 行 id 是 patch 的裸 `rowId`，平台插件管理页也用 `openRow.rowId` 调 `configForms.get`（`ui-plugin-manager/src/client/PluginManagerPage.tsx:1936`）。插件设置页用 `card.row`（裸 `review`/`curator` 等）因此与当前实现一致；文档的 `#` 说法容易误导二次开发。
- `docs/features.md:361` 仍写工作台仅逻辑测试/真实渲染未验证，而 docs 其他段落声称已 fresh profile 真机验收；这属于验收口径同步问题，不是客户端代码 bug。

## 明确核实未发现问题清单

- **生成物**：`node packages/scripts/gen.mjs --check --json` 通过，`stale:[]`；`packages/evolution/locale/{zh,en,ja,es,fr,de,ru,pt}.json` 与 `shared/capabilities.ts` 的 META 一致。产物只含插件页 `meta`，与客户端自有的 `dictionariesByLocale()` 是两套独立来源；UI i18n 不走该 JSON。
- **i18n 基本完整性**：最终 `CATALOG` 共 832 键，无跨 catalog 覆盖重复、无空字符串、八语占位符集合一致；8 个 `.one` 形式文案正确（不以 n 占位符不同误报）；平台 `locale.register(ns, dicts)` 实际支持一次传 `{lang: dict}`（`locale/src/client/index.ts:379-425`），插件注册形状正确。
- **设置元数据基本集合**：7 卡 44 字段与 `config-schema` 的 44 个 volatile 字段逐项对应；每字段 label/hint 与各下拉声明的现有值都有八语文案（问题在已成功显示后的拒绝处理、缺失 legacy 值和无消费者字段，不是字段表缺项）。`PARAM_COPY` 44 项非空。
- **平台槽/标签 API**：`settings.section.label` 接受 thunk；`settings.section.icon` 用匹配 id；`plugins.detail.section` owner 的 `subject.kind==='bundle'/pkg.name` 与插件 `InstallScopeRow` 判断一致；`ctx.effect` 注册 locale disposer 的用法与平台一致。
- **resource store 过期写保护**：`ensure/reload/invalidate` 用 per-key ticket，较慢旧响应不会覆盖新加载；全量 invalidate 也 bump 已启动未落缓存 key 的 ticket。`useResource` 用 fetcher ref 避免闭包变更触发重复读；locale/seat 订阅均有清理函数（重订阅偏多但未发现泄漏）。
- **直接网络边界**：只有 `transport-browser.ts` 读 page hook/`globalThis.fetch`；api/views/store 无直接 fetch；`normalizeTransport` 接受本插件提供的箭头函数 fetch。XSS 面：文本全部经 React 文本节点/`createElement` 渲染，未发现 `dangerouslySetInnerHTML`；外部链接未作为 HTML 注入。
- **服务端形状正确消费的部分**：`normalizeReview` 当前 `ReviewService.view()` 的 enabled/lastRun.at/findings/quality/warnings 可工作；`normalizeCurator` 的 status.runs、{names}、scan 附加 plan/lifecycle 可解析；maintenance findings/failed/reachability 正常映射（除 noIssues 推导）；health wire rows、13 signals、verification scan 基本匹配；merge view counts/active/expired 可工作（除分页状态与共享类型）。
- **范围限制**：未做全量 build、发布、格式化、改动 profile 或 GUI 交互；唯一写入为本报告文件。
