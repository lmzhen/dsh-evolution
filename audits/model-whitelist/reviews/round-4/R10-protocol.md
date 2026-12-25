# R10 · 协议 / 可落地性透镜 — v5 第四轮独立评审

- 评审对象：`audits/model-whitelist/MODEL-WHITELIST-DESIGN.v5.md`，实测 sha256 `d6999830b36d734c9f8dc93ec36ed5ad6d30fab3d316fa3d7db7c6c84ecf3754`（与派单一致）；配套 `COPY-DECK.md`。
- 独立上下文：未读 round-1/2/3 报告正文，未引用任何他人结论；以下每条均为本人回查 `D:\dsh\dsh-evolution-1.0`（HEAD `7befffaa3`，仅审计文档未提交）与 rc5 干净源码 `D:\dsh\_lab\rc5-source`（HEAD `42235f12`）所得。
- 只读：未改实现、未跑宿主/浏览器/安装；仅 `Get-FileHash` 与只读源码/文档检查。
- 透镜：协议 / 可落地性（执行路径、时序、失败语义、类型/接线、门禁覆盖）。

## Verdict

**changes-required**

至少一个高严重度阻塞（H1：`/evolution condense` 根本不经 `CuratorService`，v5 的「四路同门」声明与源码不符，只改 `#nominate` 会留下治理模型改写技能的未门控路径），另有 4 个中严重度协议/声明缺口（M1–M4）。按裁决规则不得以「可后置/首版不影响」放行。

---

## 高（必须修）

### H1. `/evolution condense` 不经过 `CuratorService`/`#nominate`，`nominationGate` 管不到它

- v5 声明：
  - §3.4 / 修复项 5：「**所有**由治理模型挑选/改写的 curator 步骤（自动 tick、手动 `/evolution curator run`、工作台 `curator.run`、`/evolution condense`）都过治理路由白名单判定」「`CuratorService` 单实例/单 model 端口被自动 tick、…、`/evolution condense` 共用」。
  - §2 源码事实把 `platform/commands.ts:402-406` 列为共用证据；G0-11 第 3 判据要求「手动 run/condense 同门（治理模型不在名单时同样 skipped + 清晰文案）」。
- 实测源码：
  - `packages/evolution/src/platform/commands.ts:402-428` `runCondenseCommand` 直接 `createCuratorModelPort(deps.config, deps.services.get('llm'))`（405 行），`model.complete(...)`（414 行）用治理模型压缩正文，`deps.write.execute({action:'update',...})`（423 行）写回 SKILL.md。全函数不引用 `evolutionCurator` / `CuratorService`，不经过 `#nominate`。
  - `packages/evolution/src/rows/curator.ts:38-44` 的 `model` 端口只注入 `CuratorService`；`platform/commands.ts:304-306`（`curator run`）与 `platform/routes.ts:499`（`curator.run`）走 service，唯独 `condense` 是旁路。
  - `#nominate` 位于 `packages/evolution/src/domain/curator/service.ts:286-322`，只被 `service.ts:379-390` 的 `run()` 调用（grep 该文件仅此一处），因此「在 `#nominate` 前加 gate」对 `condense` 零效果。
- 后果：白名单 on 且名单外治理模型时，`/evolution condense` 仍会调用治理模型并改写技能正文（虽然写回走 `write.execute` 而非 `skill_manage`，但这是 v5 自己明文要求门控的「治理模型改写」步骤，也与「弱模型不应修改技能/记忆」的交付口径冲突）。G0-11 第 3 判据必挂。
- 最小修正（任一，推荐 A）：
  - **A（单一权威，符合 §6.1「platform 不 import domain」）**：把 `condense` 的编排收进 `CuratorService`（如 `runCondense(name, {signal})`，内部先 `nominationGate(governanceRoute)`，命中 `skipped` 时返回 typed 结果、不调模型），`commands.ts` 只调 service；`ApiDeps` 已有 `services` 可拿到 `evolutionCurator`（或直接走既有 `evolutionCurator` 端口），删掉 commands 里 `createCuratorModelPort` 的直连。同时把 `rows/curator.ts` 的 `model` 端口保持单实例。这样自动/手动 run/工作台/condense 真正共用同一 `service` 与同一 gate。
  - **B（最小 diff）**：`rows/runtime.ts` 组装 `ApiDeps` 时注入一个回调用（`governanceGate: (route) => evaluateGovernanceRoute(readWhitelist(config), route)`），`runCondenseCommand` 在 405 行前先解析治理路由（`platform/curator-model.ts` 新 helper）并调用 gate；不通过则 `fail(...)`（复用现有 code，不新增 error code；文案入 COPY-DECK）。缺点：两处调用点仍各写一遍调用顺序，需要测试锁「condense 不调模型」。
  - 无论 A/B，§2 源码事实必须改掉「condense 共用 service」这句错误引用；G0-11 增一条**直接断言**：名单外治理模型调用 `/evolution condense` 时 `createCuratorModelPort`/`model.complete` 的副作用为 0 次、非 `dry-run` 时不产生写入、输出文案为白名单跳过原因（不能只测 `#nominate`）。

---

## 中（必须修或必须显式降格并写清）

### M1. `#nominate` 的 `skipped` 状态没有类型与展示落点；「工作台/命令可见」缺执行路径

- 实测：
  - `packages/evolution/src/domain/curator/report.ts:100`：`llm?: { enabled: boolean; status: 'off' | 'ran' | 'unavailable'; code?: string; warnings?: string[] }`——没有 `'skipped'`。
  - `packages/evolution/src/domain/curator/service.ts:286`：`#nominate` 返回联合只有 `'ran' | 'unavailable'`；`run()` 的 381-387 行按 `unavailable`/其余分支装配 `llm`。
  - `packages/evolution/src/domain/curator/run.ts:34,244` 透传 `llm`。
  - 现状 `llm` 只进报告 artifact / `CuratorRunResult.llm`（`service.ts:412,426`）；`client/workbench/pages/Curator.tsx`、`client/models/curator.ts`、`platform/commands.ts` 的 `formatResult/curatorResult` 均无 `llm` 状态渲染（全量 grep `llm` 无命中）；`domain/curator/report.ts` 的 markdown 构建也不渲染 `llm.status`。
- 问题：v5 §3.4 要求「工作台/命令显示跳过原因（copy 文案）」「返回/标记 `llm={enabled:true,status:'skipped',code:'MODEL_WHITELIST'}`」；§6.1 文件清单只列 `domain/curator/service.ts`，没有 `report.ts` 类型、`run.ts`、命令/工作台渲染、copy key 与测试。`report.ts:100` 不扩联合则实现处只能 `as` 强转或改数据形状，都会变成静默降级/屎山。
- 最小修正：
  1. `report.ts:100` 联合加 `'skipped'`（`code?: 'MODEL_WHITELIST' | string` 保持 `string` 即可）；`#nominate` 返回联合加 `{status:'skipped'; code:'MODEL_WHITELIST'; detail:string}`；`run()` 为 `skipped` 走独立分支：`llm={enabled:true,status:'skipped',code:'MODEL_WHITELIST',warnings:[detail]}`，不进入 nominations 合并，确定性规则与 `archiveCandidates` 原样。
  2. 明确展示落点：命令侧 `curatorResult`/`formatResult` 或 `run()` 的 `message` 带「因白名单跳过模型挑选」（复用一个 copy key）；工作台 `Curator.tsx` 若现有页面不显示 `llm`，则要么明确不加 UI、只让 `curator run` 返回 message + 诊断页可见，要么在 §5.1/§6.1 列 `Curator.tsx`/`client/models/curator.ts` 改动与 copy；不能一句「工作台/命令显示」无文件无类型。
  3. §6.4 补测试：`llm.status==='skipped'` 报告序列化后往返、命令输出含跳过文案、工作台渲染（若做）。
- 备注：`#nominate` 内 `model === undefined`（288-290 行）应先于 gate 返回 `NEEDS_LIVE_SESSION`，保持「不改现有 unavailable 语义」；v5 写「在 `#nominate` 调用治理模型前」，需明确该顺序，避免「无模型端口」时被白名单 skip 掩盖。

### M2. 治理路由「单一来源」只说了默认值同源，没说 gate 与实际调用是同一次解析（TOCTOU）

- 实测：`packages/evolution/src/platform/curator-model.ts:19-22` 在 `complete()` 内**每次调用**读 `curator.curatorProvider`/`curator.curatorModel` 并落默认 `deepseek-official` / `deepseek-v4-pro`；`rows/curator.ts:38-43` 的端口在每次 `complete` 才调用 `createCuratorModelPort`。
- v5 §3.4：`nominationGate?: (route) => {allowed,reason?}` 由 rows/curator 注入，route 由「`platform/curator-model.ts` 同一默认 helper」得出。若 gate 在 `rows/curator` 里先解析一次 route，而真正 `model.complete` 内部再解析一次，二者之间配置变更（或 `ctx.get('llm')` 在两次之间才就绪/变更）会导致「按 A 放行、实际用 B 调用」。
- 最小修正：让解析只发生一次并把 route 传给端口——`createCuratorModelPort(config, llm, route?)` 或 `resolveGovernanceRoute(config)` 后把 `route` 作为参数；`rows/curator` 的 `model.complete` 先 `const route = resolveGovernanceRoute(host.config)`，在**同一处**先 `gate(route)`（或把 gate 放进这个端口：`if (!gate(route).allowed) throw/return typed skipped`），再 `createCuratorModelPort(..., route).complete(...)`。domain 侧 `#nominate` 的 gate 改由该端口结果映射成 `skipped`（或直接去掉 domain 的 route 形参，仅保留 `nominationGate?: () => {allowed...}` 由 rows 在端口内解析），避免 domain 猜路由。G0-11 第 4 判据从「默认值同源」扩为「同一次解析的 route 既用于判定也用于实际调用」（测试：改 `curator.curatorModel` 后下一次调用判定与 payload 同步变化）。
- 说明：这是窄竞态（毫秒级配置切换），单独看可算低；但 v5 把「单一来源」当硬声明列出且 `condense` 也有同一双读问题，和 H1 一起修成本最低，故列中。

### M3. 「deny 早于 approval/confirm」在存在前置 `ask` 监听器时不成立；未指定 `prepend`

- v5 I4 / §3.3：「pre-execute deny 早于 approval/confirm/body；threat/budget/approval/保护顺序不变」。
- 实测 rc5：
  - `packages/core/tools/src/pipeline.ts:312-320`：先跑 `this.ctx.waterfall(carrier, 'tools/pre-execute', exec, …)`；返回 `ask` 后才 `serviceAsk`。也就是说**哪个监听器先返回 `ask`/`deny` 就由谁决定**；后续监听器只有被 `next()` 才会运行。
  - `packages/experimental/hooks-claude-code/src/index.ts:247-252`：`if (merged.decision === 'ask') return { kind: 'ask', ... }`——**不调用 `next()`**。用户配置一个对 `memory`/`skill_manage` 返回 ask 的 PreToolUse hook 时，若 evolution 的监听器排在它之后（默认注册顺序，无 `prepend`），evolution 的 deny 永远不执行；用户点允许后写入照常执行，白名单被绕过。
  - 对照：`packages/experimental/auto-review/src/index.ts:745-785` 用 `{ prepend: true }`，并在 777-780 行 `await next()` 后若 downstream 非 allow 则返回 downstream（其 deny 会保留）；`hooks-codex` 231-237 也只在 deny 时短路、其余 `next()`；`workspace-changes` 183-192 与 `tool-jobs` 287-291 均透传。即默认组合里 evolution 的 deny 确实早于 `serviceAsk`，但**不是任意组合**。
- 最小修正：
  1. `attachModelPolicyGate` 注册改为 `ctx.on('tools/pre-execute', handler, { prepend: true })`（与 auto-review 同款），使白名单 deny 先于任何后注册/非 prepend 的 ask 监听器；同时保留「遇到 `deny` 不调 `next()`，`allow` 调 `next()`」。若因与 auto-review 的 prepend 顺序导致 auto-review 先跑，其逻辑是 `next()` 后遇 deny 返回 downstream deny，不会放行，可接受。
  2. 若产品决定不 prepend：则 I4 必须降格为「在默认监听器集合下 deny 早于 approval」，并在 §1.3/边界写明「用户配置的 PreToolUse ask hook 若在 evolution 前短路，审批通过后写入不被白名单拦截」，同时 G0-3 加一条「前置于本门的 `{kind:'ask'}` 监听器」测试锁定实际先后。二者择一，不能保留无条件硬声明。
  3. G0-3 增测：注册一个先返回 `ask` 不调 `next()` 的监听器 + evolution 门，断言 `memory` 写调用得到 deny、`serviceAsk` 未被调用、body 未执行（用 `prepend` 方案时应通过）。

### M4. 自动交付路径 `review.settings()` 抛错语义未定义；`off` 不是无条件 legacy

- 实测：
  - `packages/evolution/src/domain/review/service.ts:51-54,63-69`：`resolveReviewSettings` 直接 `config?.get(...)`，不 catch；`review.settings()`（224-226 行）可抛。
  - `packages/evolution/src/rows/row-kit.ts:114-122`：`liveConfigPort.get` 在 entry 缺席时返回 undefined（不抛），但 `entriesOf(configEditor)` 的 `entries()` 抛错会穿透；`readWhitelist` 按 v5 §3.1 把 get 抛错折成 `on-invalid`（含 readError）。
  - v5 §3.2：`evaluateDelivery(snapshot, {started,routes,last,foreground,reviewEnabled,reviewMode})`，第 1 步 off→legacy，第 2 步 `reviewEnabled===false`→off-by-switch；但 `reviewEnabled/reviewMode` 从 `review.settings()` 来，**没有写 settings() 抛错时怎么办**。现状 `rows/review.ts:131-143` 在 `deliver` 里直接 `review.turnEnd`（内部再调 settings，抛错由 221-225 行外层 catch 记 `auto-review-delivery-failed`）。
  - 后果推演：若实现先算 settings 再调 evaluateDelivery，则 `entries()` 抛错时 completed 轮直接 reject——`off`（mode 字面 false）也不 legacy，违背 I1「off 不看…完全 0.78 行为」；若 on 时抛错，是 skip 还是原样抛也未定义。aux 入口的抛错语义写得很细（§3.2/§3.4），自动交付入口却漏了，而它正是 I1/I2 的落点。
- 最小修正：在 `deliverCompletedTurn` 明确顺序与失败语义：先 `const snapshot = readWhitelist(reader)`（自捕获，不抛）→ `snapshot.state==='off'` 直接 `review.turnEnd`（让既有外层 catch 处理，与 0.78 一致，不读 settings）→ 其余才在 `try { settings = review.settings() } catch { 记 review.model-whitelist-skip reason:'config-invalid'；不调 turnEnd；return }`（或 fallback `reviewEnabled` 读失败按 fail-closed skip）。`foreground`/`isForeground` 抛错同样定义（建议视为非前台 skip 并诊断，不得放行）。§3.7 增两行：「off + 配置读取抛错 → on-invalid（I5），非 legacy」「on + review.settings() 抛错 → config-invalid skip」。G0-9/G0-12 增加该用例。§3.7 的 off 行补「读取成功且 mode 字面 false/undefined」限定。

---

## 低（可选/文案/精确性）

- L1. §2 与 §3.4 的源码引用 `commands.ts:402-406` 被当作 `curator run` 共用 service 的证据（实际 402-406 是 `runCondenseCommand` 的 `createCuratorModelPort` 直连）；修正引用本身就是 H1 的一部分，但单列以免只改文字漏改实现。
- L2. `review.model-whitelist-skip` 的 `not-foreground` 会在 on 模式下为每个子代理/job child 的 completed 轮写一条诊断；`InMemoryDiagnostics` 只有 200 条环形（`domain/policy/ports.ts:32-55`），子代理密集时会把 `tool-denied`/`attach-failed`/`curator.model-whitelist-skip` 挤出。建议 `not-foreground` 不落诊断（或按 session 去重/限速），把 200 条留给拒绝与配置类事件；G0-14 加断言。这不影响正确性，但影响「诊断可解释性」这一承诺。
- L3. `evaluateToolGate` 的 `skill_manage` 只读集合是 `{'inspect','list','review'}`（§3.3）。请实现前对 `rows/skill-authoring.ts` 的 action 枚举逐项对齐一次（当前代码里 `feedback`/`pin`/`unpin`/`extract` 等确为写；若还有 `read`/`show`/`get` 一类只读 action 未列入，会被误拒并违背「允许只读/搜索技能」）。设计已把「未知/缺失 action → 写候选」定为 fail-closed，方向正确；只需 G0-3 用工具真实 schema 枚举做穷尽断言，而非手写 3 个字符串。
- L4. `toolText` 对 `skill_manage` 写动作显示 `技能写操作（{action}）`，但 `detail.action` 对缺失/非字符串 action 的取值未定义（`action?` 可空）；COPY-DECK/诊断测试补「缺 action」输入，避免显示 `技能写操作（）`。
- L5. 术语/位置已收敛得较干净；`review.view.whitelist` 缺失时「不渲染 note/Section」与同版发布绑定是合理边界，无需改。

---

## 实锤（已在眼前源码核对）

| 声明 | 结论 | 证据 |
|---|---|---|
| `assistant/message` 的 `message.source.kind==='model'` 且含 provider/model | 成立 | rc5 `core/agent-loop/src/agent.ts:548-563`；`llm/llm/src/message.ts:285-296`（`source:{kind:'model',...input.source}`） |
| `turn-end` 的 `reason.kind` 可判 completed；`normalizeSessionFeedEvent` 映射 turn/start、assistant/message、turn/end | 成立 | `packages/evolution/src/rows/review.ts:171-229`；`platform/tool-events.ts:406-416` |
| `session/event` listener 能拿到带 `header.origin` 的 Session | 成立 | rc5 `core/session/src/session.ts:41`（`readonly header: SessionHeader`）、`core/session/src/types.ts:133`；现有代码 `rows/memory.ts:223`、`rows/skill-authoring.ts:142` 已用 `agent?.session?.header?.origin` |
| `isJobChildSession` 是进程内 active map，注册/注销窗口在 `JobManager` | 成立，但窗口窄 | `jobs/active-children.ts:1-17`；`jobs/manager.ts:238-242`（activate 后 register）、`97,117,129,134,332`（settle/finish/recover 时 unregister）。job child 的 turn-end 若晚于 unregister 才派发，`foreground` 会为 true；G0-8 必须覆盖该窗口，否则「job child 不触发自动复核」是竞态性声明；建议 foreground 判定不单靠 active map，或在该窗口内由 job child 的 session header 补充标识（若 rc5 有）——至少测试并写入边界 |
| `isForeground` 回调由 rows 注入、domain 不读 session | 成立（设计内自洽） | §3.2/§6.1 |
| E3 配置走 `liveConfigPort` 按 `<row>.<field>` 读；review 行存在且 id 为 `review` | 成立 | `rows/row-kit.ts:114-122`；`packages/evolution-all/cordis.patch.yml`（`id: review`）；现有 `review.reviewEnabled` 已按此读取 |
| `ackDelivery(false)` 仅回滚 completion one-shot，aux cadence 债务保留 | 成立 | `domain/review/service.ts:310-324`；cadence 消耗在 `#persistRunOutcome` 的 `consumeDebt`（467-473,516） |
| `reviewEnabled=false` 时 `turnEnd` 提前返回、无 plan | 成立 | `domain/review/service.ts:339-341` |
| 现有 inject 竞态窗口（turnEnd 后切 inject） | 存在 | `rows/review.ts:144-169` 在 turnEnd 后用 plan.mode 注入；v5 的「快照仍非 off 时 ack(false)」可落地，但注意 ack(false) 对 cadence-debt 无效（保留债务），与「下一强轮再排」一致 |
| `off` 时不带 pinned、旧 aux 用 `agent.model.current()` | 成立 | `domain/review/aux-delivery.ts:29`（`createPorts(llm, agent, tools)` 无 selection）；`rows/review.ts:130,146` 当前 push 无 model |
| `runWithEditRound` 外层可包 ALS | 成立 | `domain/review/service.ts:565-568`；`#nominate` 不在此链（curator 独立，见 H1/M1） |
| root `ctx.on('tools/pre-execute')` 能收到所有会话（含 PTC/子代理）调用 | 成立 | rc5 `core/scope/src/index.ts:170-184`（未打 scope tag 的监听器全局准入）；`core/tools/src/pipeline.ts:312-320`；现有 `attachToolEvents` 已走 `ctx.on` |
| `RowContext` 目前无 `on`，`attachToolEvents` 靠 cast 调 `ctx.on`；缺 `ctx.on` 时静默返回空 disposer | 成立 | `rows/row-kit.ts:20-25`；`platform/tool-events.ts:363-364`；`rows/review.ts:230`。v5「补可选 on/effect + 缺 on 诊断并 throw」可行，注意 `effect?` 已在接口里，只需补 `on?` 并同步 `rows/review.ts` 的 cast |
| pre-execute deny 的返回形状与 info 持久化 | 成立 | rc5 `core/tools/src/contracts.ts:481-485`；`pipeline.ts:328-338` 把 `deny.reason` 包成 `Error: ${reason}`、`info` 进 `ToolFailure.error.info`。v5 的 `reason` 含 `[PROTECTED]`、`info={name:'EvolutionError',code:'PROTECTED',reason:'model-whitelist'}` 可落地；`rows/review.ts` 的 inject 来源 `kind:'evolution-review'` 与 `model-whitelist` 不冲突 |
| 写门只挂 domain 规则、platform 不读配置/不筛工具 | 设计可行 | `attachModelPolicyGate` 注入 `evaluateToolGate(call)` 回调由 runtime 闭包读 `readWhitelist(config)`；platform 只采集 `exec.name/arguments/agent` + ALS + projections |
| `memory` 工具只有 add/replace/remove 写 action，无只读 action | 成立 | `rows/memory.ts:36-43,97-110,129`；「读记忆视图」在 workbench/命令，不经 `memory` 工具，故「memory 全写候选」不误伤只读视图 |
| curator 治理默认值在 `platform/curator-model.ts:21-22` | 成立 | 同上；但 port 每次 `complete()` 才解析（见 M2） |
| `/evolution condense` 共用 `CuratorService` | **不成立** | 见 H1 |
| `llm.status` 可加 `'skipped'` 且 UI 已展示 | **不成立**（类型不含、无渲染） | 见 M1 |
| `pre-execute deny` 无条件早于 approval/confirm | **仅默认监听器下成立** | 见 M3 |
| `off` 无条件 legacy | **读取抛错时不成立**（readWhitelist 强制 on-invalid；settings() 抛错未定义） | 见 M4 |

## 需验证（设计已列 G0 或需补，不当作已成立）

- `z.any().default(false).volatile()` / `z.array(z.unknown()).default([]).volatile()` 经 `volatileForm`（rc5 `settings/settings/src/schema.ts:37-47`）投影与 `settings/mutate` 的 `isVolatilePath` 行为、坏值是否拒载 row（G0-6）；`plainConfig` 对 `isVolatile` 的解包（`schema.ts:10-17`）未在真实 rc5 宿主演练。
- `sessionProjections.lastUsed` 与 `session.requestHeader()` 在 PTC/子代理/重启路径的可读性（G0-1）；`readLastUsed` 在 `exec.agent?.session` 上取值与 `model-selection.ts:73-91` 的字段名需以真实对象为准。设计写「投影 `lastUsed` → `requestHeader()`」，方向对，但尚未有代码级字段核对（我本轮未读 `model-selection.ts` 全文）。
- `ctx.on('tools/pre-execute', handler, { prepend: true })` 在 `RowContext` 结构性类型下的可选参数形式（需扩展类型 `on?(name, listener, options?)`）；`ctx.effect` 清理在 runtime apply 失败/卸载时是否真正注销。
- `createReviewPorts(llm,agent,tools,selection?)` 现状是否确为 `selection ?? agent.model.current()`（我本轮未读 `platform/review-aux.ts` 全文；设计称 98–100 行，需 G0-10 实测）。
- `/evolution condense` 的 `dry-run` 分支是否也应被门控后返回可解释失败（按 v5「所有治理模型步骤」应门控；dry-run 不落盘但会调模型，若跳过也应给出「因白名单跳过」而非 `dry-run` 空内容）。
- `review.view.whitelist` 在旧宿主（无字段）与同版发布下的渲染边界（G0-9 已列）。
- 真实模型/桌面/8 语/390/暗色/读屏：v5 已自认未验，发布门槛已写「明示未验」——符合外部边界文档化要求，但 Slice 3 的「至少一次真实提供方」若最终拿不到，只能标未验，不能以 mock 代替（v5 已写，维持）。

## 替代 / 更优解（针对上述阻塞，均比打补丁小）

1. **H1 推荐 A：把 condense 收进 CuratorService**，一次性消灭「两处模型调用点」；比在 commands 里再加一遍 gate 更长期优（用户长期最优/不屎山化标准）。连带把 `createCuratorModelPort` 只留在 `rows/curator.ts` 一处构造，`commands.ts` 不再 import `curator-model.ts`。
2. **M2 合并进 A**：治理路由解析与 gate 判定放进 `rows/curator.ts` 的同一个 `model` 端口包装里（`complete` 开头 `const route = resolveGovernanceRoute(config); const decision = gate(route); if (!allowed) return typed skipped`），domain `#nominate` 只消费「端口返回 skipped」或 `nominationGate` 无参回调；「同一次解析既判定又调用」天然成立，不需双读。
3. **M3 用 `{prepend:true}`**，与 auto-review 既有做法对齐（rc5 已有先例，不算自创）；并在 G0-3 用「前置 ask 监听器」做回归锁。若担心 prepend 改变与 auto-review 的交互，测试中同时装 auto-review 模拟监听器验证其 downstream 透传 return。
4. **M4 把 settings 读取挪进 `deliverCompletedTurn` 内的显式 try/catch**，并让 `evaluateDelivery` 的入参类型改为「已解析的 settings 或解析失败标记」；写完一张 2×2 表（off/on × 读成功/读失败）进 §3.7，比在文档里补一句更不容易实现走样。
5. **L2** 诊断 ring 按「拒绝类必留、跳过类采样/去重」分层，而不是不加区分地每轮记一条。

## 仍成立（v5 这一版确实修对、本轮复核无异议的部分）

- **off → legacy 第一分支**方向正确且可落地（除 M4 的读失败边界）：`evaluateDelivery` 先看 `snapshot.state==='off'`，不看 foreground/routes/started；aux 不带 pinned 走 `agent.model.current()`（`domain/review/aux-delivery.ts:29`）；`reviewEnabled===false` 单独 `off-by-switch` 与 off 区分（`service.ts:339-341` 现状可证「停用但非 off」）。
- **completed-only + 非 completed 原 turnEnd**：与 `rows/review.ts:215-225` 现状一致；skip 不调 turnEnd、不结算 notice/pending/aborted debt 的语义与 `service.ts:334-410` 的债务/notice 逻辑吻合（`settlesHere`、`advanceReview`、`pendingDebt` 均在 turnEnd 内），因此「留待下一允许强轮」可成立；G0-13 锁重启。
- **inject 竞态 ack(false)**：`ackDelivery(false)` 对 completion one-shot 回滚、对 cadence-debt 保留（`service.ts:310-324` 证实），与 v5 描述一致；「快照已 off 则按现有逻辑」不拦，符合 I1。
- **写门只挂 runtime root、domain 单入口、platform 不读配置**：与现有 `rows/runtime.ts:43-74`（`ctx.provide('evolution', host)` 在 73 行）+ `rows/row-kit.ts` 结构契合；挂门在 provide 之前/失败 throw 使 runtime apply 失败（`runtime.ts:145-149` 已有失败诊断 + close + rethrow 的模板），不会出现「启用却无门」。
- **`evaluateToolGate` 判定顺序**（off → 受管工具 → 只读 action → 写候选 → UNKNOWN/pinned/lastUsed/requestHeader → invalid/empty/unknown/not-allowed）自洽，fail-closed 边界清楚；`skill_manage` 未知 action 入写候选合理。
- **aux 入口 live 复检**（off/disabled/inject/empty/invalid/no-pinned/not-allowed）与 `deliverAuxReview` 现有「createPorts → review.run → 失败 ack(false)/诊断」结构可融合；`PendingAux.model` 作为唯一随队列携带模型、新增 `readWhitelist` 函数依赖（不放 PendingAux）分层正确。
- **readWhitelist 单一快照**（off/on/on-empty/on-invalid/readError、mode 字面判断、trim/去重/invalidCount、`whitelistView` 进 `review.view`）是比 v4 更干净的唯一权威；client 不解析配置、旧宿主缺字段不渲染，均正确。
- **`evaluateDelivery` 的 foreground→inject→model-unknown→invalid/empty/not-allowed 顺序**与「仅 on 才可能 allow」自洽；`reviewEnabled===false` 先于 foreground/inject 符合 I2。
- **curator 确定性规则不受门影响**：`#nominate` 失败仅降级 llm 字段、`runCuratorPass` 继续（`service.ts:379-394`），加 gate 后 skipped 同样不阻断确定性路径，方向对（落点见 H1/M1）。
- **「只读/搜索不拦、feedback/pin/unpin 属写」**与 `rows/skill-authoring.ts` 的写语义、`rows/memory.ts` 的 modelTool 写语义一致；`merge` 不拦符合用户明示豁免。
- **G0-1..G0-15 覆盖度**总体充分（projection/ALS/挂门/四类配置/前台/debt/8 语/预算），但缺：condense 实际调用点断言、前置 ask 监听器、settings() 抛错、llm skipped 展示、`skill_manage` action 全枚举、job child unregister 窗口；建议分别并入 G0-11/G0-3/G0-9/G0-12/G0-10/G0-14，无需新增编号。

## 未验证（本报告未做，不作已成立）

- 未运行任何测试、宿主、浏览器、安装或 `verify-budget --json`；未读 `platform/review-aux.ts`、`domain/review/turn-accumulator-store.ts`、rc5 `model-selection.ts` 全文；未核 `config.schema` 对 `.volatile()` + `z.any()` 的真实投影结果；未核 `CuratorReport` 在 workbench 的最终渲染路径（只做了 grep 级确认）。
- 未读前几轮评审报告与 `COPY-DECK.md` 正文（时间预算内优先源码核对）；文案类结论仅基于 v5 正文与源码交叉。

## 必须修清单（按优先级）

1. **H1**：`/evolution condense` 接入同一治理门（推荐收进 `CuratorService`），修正 §2/§3.4 的错误源码引用；G0-11 加「condense 不调模型、不写入、有跳过文案」直接断言。
2. **M1**：`report.ts:100` 联合加 `'skipped'`、`#nominate` 返回联合扩展、`run()` 分支、`run.ts` 透传；明确命令/工作台展示落点与 copy key/测试（或明确降格为仅命令 message + 诊断可见，并同步文档）。
3. **M2**：治理路由同一次解析既判定又调用；`#nominate` 与 `model===undefined` 的先后写清；G0-11 第 4 判据加「改配置后判定与调用路由同步」。
4. **M3**：写门注册 `{prepend:true}`（或显式降格 I4 并写边界 + 测试）；G0-3 加「前置 ask 监听器」用例。
5. **M4**：`deliverCompletedTurn` 的 settings()/isForeground 抛错语义写清并测试；§3.7 off 行补「读取成功」限定。
6. 低项 L1–L4 随对应实现顺带修（L1 已并入 H1）。

> 结论：v5 在「单一快照、off→legacy、aux 入口、写门分层、completed-only」等主协议上比前版更硬，但 curator 侧存在一条被文档误判为已覆盖的真实旁路（condense），外加三个硬声明缺口（prepend/ask、settings 抛错、skipped 类型与展示）。修完 H1 + M1–M4 后可重新提交独立评审；当前不能给 pass / pass-with-nits。
