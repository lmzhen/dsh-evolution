# 10 · 第三轮独立代码/架构复核（DCR-03 / DCR-04 / 平台契约引用 / UI icon / 新测试）

- 日期：2026-12-14（证据截止 22:10；本报告 22:2x）
- 对象：`D:\dsh\dsh-evolution-mirror` 当前工作树（0.68.0 candidate，0.67.0 之上未提交改动），重点为 04 §54–62、DCR-03、DCR-04 及同批契约改动。
- 平台 0.3 源码：`D:\dsh\_lab\audit3\platform-upgrade-0.3.0-rc.1\new\deepseek-harness-dsh-v0.3.0-rc.1`；lab 证据：`host-run9`、`cgr/chat-isolation-tests3.log`、`cgr/local-gates7.log`、`host-run9/mock-loop*.jsonl`。
- 方式：只读 mirror 产品代码；只读平台 0.3 源码与 lab 证据；在 overlay（`packages/evolution`，10 个被审文件与 mirror SHA-256 相同）重跑 2 个新 spec；从 mirror 跑 `verify-platform-contract`。仅新增本报告，未改任何既有文件、未提交、未发布。
- 严重度口径沿用 `codebase-defect-audit`：**P0** = 发布门硬阻断/正常路径功能失效；**P1** = 满足一个前置条件即确定性失败或硬规则不达标；**P2** = 死代码、文档/记录不一致、窄边界残留、测试未真正钉住。

## 0. 结论

**Verdict：BLOCKED（发布口径）。**

- 本轮审查范围（DCR-03 chat/minimal 隔离、DCR-04 PTC probe、契约引用、UI icon、两个新测试）内：**P0 = 0，P1 = 0，P2 = 8**。未发现新的发布阻断级代码缺陷；DCR-03 的隔离在 root-mount 形态下机制成立，DCR-04 的 fallback 语义与平台 native `get` 同源、不会误判 host-only/variant/chat，两处契约/UI 修复有效。
- 仍判 BLOCKED 的原因不是本轮新缺陷，而是 04 §57–62 / 09 / 08 自己记录尚未关闭的发布项：真实模型 PTC 长回合 + prefix cache/父 seq/origin、registry fresh 安装、git 树上的 `ci`/`pre-tag`/`mutation`/`traceability`、05 §4.1(2) 存量影子层/生成层、以及“独立复核 P0=P1=0”。这些我判为**发布级 P1 验证/硬规则阻断**，不是“已接受边界”；另见 §3 的边界清单。
- 若只看本轮改动的代码正确性：**PASS**（8 个 P2 建议在发布前顺手清掉，均不阻断机制成立）。

## 1. 本轮改动中核实成立的部分（先给结论）

### 1.1 DCR-03 chat/minimal 隔离——机制成立（确定，源码）

- 平台事实复核：`bundle/web-app/presets/chat.patch.yml` 只有 persona / latest-reminder / tool-web / compaction，无 `tool-skill`、`skill-filesystem`、`tool-fs`、shell；`base/cordis.patch.yml` 在 web 面把 root 级 agent 工具行 `disabled`（`web-app/cordis.patch.yml:609-706`），`tool-registry-native` 保留在 root（`base/cordis.patch.yml`，unscoped root 恒存在）；`ptc` 预设才在预设 scope `setRoot` 一个 `PtcToolRegistry`（`preset/ptc.patch.yml` 的 `tool-registry-ptc` 行）。家族 `evolution-all` 的模型行挂在 profile root（`evolution-all/cordis.patch.yml`），因此 chat/minimal 会话确实需要家族自己隐藏。
- `installPresetIsolationGuard`（`packages/evolution-core/src/runtime/minimal-preset.ts:60-123`）：`agent/created` 与 `agent-preset/selected` 两个入口 `sync`；`agent.ctx.tools.restrict({ deny })` 作用于 **agent 自己的 scope layer**（`scopeOf(agent.ctx)` = agent 对象，`agent-loop/src/agent.ts:146` `createScope(loopCtx, this)`；`agent.ctx.tools` 经 Cordis traceable 把方法 `this.ctx` 绑到 agent 上下文，`vendor/cordis/src/utils.ts` `createTraceable`/`createShadowMethod`），`restrict` 要求 scoped ctx（平台 `core/tools/src/index.ts:273-296`）。
- 隐藏生效链路核对：`registered()` 对继承工具执行 `layers.every(layer => layer.admits(name))`（`core/tools/src/index.ts:347-360`），`visible()` 同样过 `admits`（`:305-321`），native root 的 `getAll` 经 `registrations.getAll`（`:140`）→ 模型工具清单被过滤；`tools.get` 经 root `get` → `registrations.get`（`:373-375`、`:449`）→ 同样被过滤。`restrict` 只豁免“本 scope 自己注册的工具”，root-mount 形态下家族工具是 global 继承，故可隐藏；variant 形态下 chat 预设本来就没有家族行，无需限制。**结论：不会出现“工具清单被隐藏但 prompt guidance 仍在”以外的半隔离；prompt 侧另有条件（见 1.2）。**
- 事件与投影：`agent-preset/selected` 由 registry 在 `session/event` 上发 `session.id`（`preset/agent-preset-registry/src/index.ts:77-79`），guard 监听 `(sessionId) => agents.get(sessionId)`（`minimal-preset.ts:105-108`）；`agentPreset` 投影有 wire（`preset/agent-preset-registry/src/session.ts:43-52`），`snapshot(session, ['agentPreset'])` 返回 `values`（`session/session-projection/src/index.ts:561-590`）；投影折叠先于普通 `session/event` 监听（`session-projection/src/index.ts:293-299`），`sessionData` 的 prepend 监听先折叠，因此 guard 在 `agent-preset/selected` 上读到的已是新值。resume/复用空白会话切 preset 时，`agent/created` 的 `sync` 用投影而非 header，路径成立（`agent.ts:450` 创建时写 `meta.agentPreset`；`api/session-controller/src/agent.ts:407-413` 复用路径先 append `agent-preset/selected` 再发布 agent）。
- 4 个 prompt 贡献点全部收口：`evolution-memory/src/tools/index.ts:173,180`、`evolution-tool-skill-manage/src/index.ts:464`、`evolution-skill-discovery/src/awareness.ts:18`（`domain-composition.ts:110` 传入 `agent.session`）；`AssembleContext.session` 就是 `agent.session`（`core/agent/src/dispatch.ts:174-176`），WeakMap 键同一性成立。平台 `ToolsService` 的 `guidance` section 由 `registered(tool.name, context.scope)` 决定（`core/tools/src/index.ts:208-212`），对被 deny 的工具自动为空，无需另改。全仓 family 的 `systemPrompt.section/context` 只有这 4 处（已 grep 枚举）。
- review 跳过位于任何 lease/状态写入之前（`evolution-review/src/index.ts:1155-1159`，先于 `:1175` lease acquire、`:1187` in-flight 写入），inactive 会话不会调度/写 review；`sessionAudited` 门在 `:601` 更早生效。`sessionScoped:true` 装配下 chat 会话在 `sessionAudited` 即返回 false（工具被 deny）。
- 模型工具面实测佐证（只读证据，未重跑）：`host-run9` mock provider，chat 会话 `tools=[web_fetch, web_search]`，standard 38 个（04 §59）；04 §56 的 `session/create` chat 成功。review 侧：`mock-loop2/3.jsonl` 中 review 请求 `tools=[run_code]`，`[Auto-review — Memory/Skills]` 在 user message；`host-run9/home/evolution/leases` 下 `da0a…`、`fda4…` 两会话的 memory/skill 4 个 lease 均 `state:"released"`（已逐文件读取）。

### 1.2 DCR-04 PTC family-tools probe——语义成立，不误判（确定，源码）

- 平台事实：`PtcToolRegistry.get(name)` 只返回 program entry（`core/tool-registry-ptc/src/index.ts:103-105`），`getAll()` 只返回 `[entry]`（`:107-109`）；bindings 只在 `bindings()`/SDK 声明中（`:119-121`）。`ToolsService.setRoot` 把 `this.registrations` include 进 root（`core/tools/src/index.ts:449`）。
- fallback 读的是 `ToolsService` 的私有注册表源 `private readonly registrations`（`core/tools/src/index.ts:138-141`），其 `get` 调 `this.registered(name, scope)`（`:347-360`）——**与 native root `get` 使用的是同一个函数**（`setRoot` 把同一 source include 进 root，`entries.ts:93-105`）。`registered` 会走 scope 链、过 `admits` 限制、先看 scope 自身注册。因此：
  - root-mount 的 PTC/standard 会话 → 家族行在 global，命中 true（PTC 有 bindings，standard 有 native 工具）；chat/minimal 已被 `restrict` deny → `admits` false → false；host-only 没有家族行 → false；variant 形态只对绑定了含家族行 preset 的 agent 命中（scope 链），其它 preset 不命中。**不会把 host-only/variant/chat 误判成 opt-in。**
  - fallback 只读、无缓存，scope 是 live agent 的 scope（`opt-in.ts:101-102`），不存在陈旧快照；异常仅包住 `getRegistered.call`（`:109-111`）。
- 是否“更干净的公开面”：0.3.0-rc.1 的 `ToolsService` 公开面没有 registrations / selected root / bindings 查询（`core/tools/src/index.ts:373-389` 只有 `get`/`getAll`，`selectRoot` 是 private `:493-496`）；`PtcToolRegistry.bindings(scope)` 虽公开，但 `ToolsService` 不暴露选中的 root 实例，家族拿不到。DCR-04 的“平台 gap、私有读”定性准确；**在该版本上没有更干净的公开替代**。这是版本钉死的耦合（engines/peers 已锁 `0.3.0-rc.1`），风险见 P2-1。
- 真机读数与证据一致：`mock-loop2/3` 的 review 请求只有 `run_code`、review 指令在 user message、lease 释放；与 04 §62 的 `probe=hit (398)` 口径不矛盾（doctor 读数本身在 host stderr 中未见，未独立复核，见 §4）。

### 1.3 平台契约修复与 sdk-preset

- `install-layered.mjs:231` 新增 `sdk-preset: ['@deepseek-ai/dsh-base','@deepseek-ai/dsh-sdk-app','@deepseek-ai/dsh-sdk-preset']`，与平台 `util/official-bundles/src/bundles.ts:23-24` 一致；我重跑 `verify-platform-contract` 输出“profile seed snapshot — 8 check(s)”，无 seed 相关 finding。
- 引用：`session-projection.ts:6` → `packages/core/session-store/src/index.ts:321`（该行是 `readEvents(`，0.3 的异步读取入口；措辞仍写“0.2.x deprecates … `Session.snapshotEvents`”，指针是替代入口，可接受）；`tool-dispatch.ts:11` → `ptc.ts:610`（`tool/ptc-dispatch`）与 `:637`（`tool/ptc-dispatch-start`）实核一致；`client-tokens.json:9-10` → `client/ui-primitives/src/client/Input.module.css:8` 实核是 `border-radius: var(--dsw-radius-md)`。`tool-dispatch.ts:9` 的 batch 引用有误，见 P2-4。

### 1.4 UI `settings.section.icon` 与 React 19

- 改为独立 `seam.slots.inject('settings.section.icon', ...)`（`evolution-ui/src/panels/settings/index.ts:97-104`）是正确修法：平台该 slot 定义在 `sidebar.settings` 的 `children`（`client/ui-settings-general/src/client/index.ts:279-294`，第 290 行），由 `SettingsRoot.tsx:96-98` 按行 id `renderSlot(..., { size: 16, active }, { only: row.id, fallback: navIcon(...) })` 渲染。它随 settings shell 存在，与 `settings.section` 生成器不是父子；旧的兄弟注册确实会在 slot 未声明时失败（04 §55 真机报错），独立注入后可等到声明出现。**行为成立。**
- 该改动内未发现 React 19 风险：`SectionIcon` 是普通函数组件，`createElement('svg', { width, height, viewBox, fill, stroke, strokeWidth, strokeLinecap, 'aria-hidden': true })` 均为合法属性；`props.size ?? 16` 与 `renderSlot` 的 `{ size: 16 }` 匹配；`active` 未用无害。`as unknown as (props: never) => unknown` 沿用同文件既有模式。注释里的 slot 归属写错，见 P2-5。

### 1.5 新测试

- 我在 overlay 重跑（overlay 与 mirror 这 10 个文件 SHA-256 相同）：`preset-isolation.spec.ts` **3/3 passed**（`FAMILY_TIER` 默认 full，lane=full(ci=off)）；`opt-in.spec.ts` **9/9 passed**（`CI=1 FAMILY_TIER=full`，该 spec 标 `@tier ci-only`，ci=off 时会被 lane 排除——复跑时须带 `CI=1`）。
- 覆盖强度见 P2-1/P2-2：两条测试都只钉了“调用路径/常量值”，没有钉住真实平台语义。

## 2. 发现（本轮新增）

### P2-1 · DCR-04 fallback 依赖平台 TS-private 字段，且测试是手写 fake，不能提前发现退化

- 位置：`packages/evolution-core/src/opt-in.ts:104-111`；平台 `packages/core/tools/src/index.ts:138-141`（`private readonly registrations`）、`:493-496`（`selectRoot` private）；`packages/evolution-core/tests/opt-in.spec.ts:80-93`。
- 事实：`registrations` 不是公开 API；若上游改名/改成 `#private`/改 `registered` 语义，`runtimeTools?.registrations` 为 undefined → fallback 返回 false → PTC 会话静默回到 `probe=never-hit`（DCR-04 修的 P0 回归）。新测试把 `registrations.get` 写成 stub、`agentCtx` 写成 `{ get }`（`:86`），既不经过真实 `ToolsService`，也不验证 scope/restrict 语义；`tools.get` 也是 stub。只有真机 PTC 回合能发现退化，而真机 PTC 当前只有 mock provider。
- 建议：加一条真实组合用例（真实 `ToolsService` + 父 scope `PtcToolRegistry` + `createScope` agent + `sessionAudited`），或把它做成 `verify-platform-contract` 的锚点/探针（“PTC root 下 `tools.get` 只答 run_code，但 `registrations.get` 对家族 scope 命中”）。至少给 `registrations` 缺失且 `tools.get('run_code')` 命中时一条一次性 warn，避免静默。

### P2-2 · `preset-isolation.spec.ts` 没有钉住“切回释放”、scope 传参与投影路径

- 位置：`packages/evolution-core/tests/preset-isolation.spec.ts:31-62`。
- 事实：① fake `restrict` 返回 `() => { disposers.push(() => {}) }`（`:43`），测试在 `minimal→standard` 后只断言 `restricted` 仍为 1（`:58`）与 `isInactivePresetSession` false（`:61`），**从未断言 release disposer 被调用**；“切回 active 释放 restriction”是注释里的行为，不是判据。② fake `get: (name: string) => …`（`:40`）忽略第二参；`minimal-preset.ts:78-80` 传 `scopeOf(agent.ctx)` 的 C4-08 修复没有被任何断言覆盖，改回传 `agent` 对象测试仍绿。③ 测试未提供 `sessionProjections`，`activePreset` 走 header fallback（`:53-57`）；真实路径（投影优先）未测。④ `:55,59` 直接改 `header.agentPreset`，真实 header 是深冻结的（`agent-preset-registry/src/session.ts:4-6`），fake 可写掩盖了“只能靠 `agent-preset/selected` + 投影”的约束。
- 建议：fake `restrict` 记录/触发 disposer 并断言释放；fake `get` 记录 scope 并用 `createScope` 铸造真 scope；补一条带投影（或 `sessionProjections` 桩）的切换用例；不要把可变 header 当作切换手段。

### P2-3 · 隔离 deny 列表是“创建时可见集”的快照；后挂载的家族模型工具会漏进 live chat/minimal

- 位置：`packages/evolution-core/src/runtime/minimal-preset.ts:79-84`（`known` 过滤 + `known.length === 0` 早退）、`:72`（已有 disposer 直接 return）、`:85-88`（异常后下次 sync 才重试）。
- 事实：平台 `restrict` 的 `deny` 明确接受尚未注册的名字（`core/tools/src/index.ts:267-268`“deny accepts any name, so a scope can deny a tool before anything offers it”）。当前实现只在首次 `sync` 时把 `tools.get(name, scope) !== undefined` 的家族工具放进 deny；若某个家族模型行在 agent 创建后才挂载（例如 profile 后续启用 `evolution-merge`/`evolution-maintenance` 行、HMR 重挂行、或某个行晚于 agent 就绪），新工具不在 deny 集，且 `disposers.has(key)` 让后续 `sync` 不再补；该工具就会出现在已存在的 chat/minimal 会话里（`restrict` 也不会自动升级）。
- 正常路径不受影响：`evolution-all` 在 root 一次性挂 6 个模型面行（memory / skill_manage / skill_search / maintenance_probe / merge_stage；`skill` 是平台 `tool-skill` 名，作为 root 防御项保留），`agent/created` 时均可解析，故 deny 集为全量 6 个；04 §59 的 chat 工具读数与该结论一致。
- 建议：`restrict({ deny: [...PRESET_ISOLATION_DENY_TOOLS] })` 无条件全量；`known` 只用于“家族行一个都没挂载则不必建 restriction”的早退（或不早退），并删掉 `disposers.has` 之外的补丁式分支。

### P2-4 · `tool-dispatch.ts:9` 的 batch 写入点引用指向第 1 行，是错引；门禁只查“行号在文件内”

- 位置：`packages/evolution-core/src/tool-dispatch.ts:8-9`：“write sites being `packages/core/tools/src/batch.ts:1.`”。
- 事实：平台 0.3 的写入点仍是 `packages/core/tools/src/batch.ts:247`（`session.append('tool/call', …)`）与 `:256`（`session.append('tool/result', …)`），第 1 行是模块注释。旧文“`core/tools/src/batch.ts:247 and :256`”行号本来正确，只是缺 `packages/` 前缀；本次改动把行号丢成了 `:1.`。
- 根因：`verify-platform-contract.mjs` 的 `PLATFORM_CITATION`（`:422`）只解析一个 `:LINE`，校验仅“path 存在 + line ≤ 总行数”（`:947-959`）；`:1` 必然在界内，所以 170 citations 0 broken 是假绿（只对文件名/范围有保证，不证明行义）。`--accept-recorded` 只处理 3 条 host-surface 差异，与此无关。
- 建议：恢复 `packages/core/tools/src/batch.ts:247` 与 `:256`（可写成 `:247` 与 `:256` 两处，或 `:247`/`:256` 中至少把 247 交给门禁、256 写在同一句）。

### P2-5 · UI 注释把 icon slot 的声明者写成 “General entry's children”

- 位置：`packages/evolution-ui/src/panels/settings/index.ts:94-96`。
- 事实：`settings.section.icon` 实际声明在 `sidebar.settings` 注册的 `children` 中（`client/ui-settings-general/src/client/index.ts:279-294`，`:290`），不是 General section 的 `children`（General 只有 `settings.general.group`，`:324`）。修法（独立 `slots.inject`）反而比注释描述的更稳：它等的是 settings shell 的 slot 声明，不依赖 General 行。建议只改注释，避免后续维护者按“General entry”去找生命周期。

### P2-6 · `family-facts.json` 的 `adapter.expectedLine` 仍是 `0.2.2-rc.5`，每次 family vitest 运行都打印旧平台线

- 位置：`packages/scripts/family-facts.json:507`（`"expectedLine": "0.2.2-rc.5"`）；`platform-line.json:3` 已是 `0.3.0-rc.1`；`vitest.family.config.mjs:93` 把它当 `platformLine=` 读数打印（我重跑时输出 `platformLine=0.2.2-rc.5 adapter=5197b286`）。
- 事实：`git diff packages/scripts/family-facts.json` 只把“Validated platform line”文本从 0.2.2-rc.5 改成 0.3.0-rc.1，`adapter.expectedLine` 未改。04 §51/§60 说“平台线 fact 改为 candidate 口径”，这一项是漏网。它不是 `verify-line-identity` 的判据（后者用 `manifest.pin`，`verify-line-identity.mjs:64-68`），所以没有造成假门禁；但它是测试床自己声称的“expected platform line”，读数错线，且与 `platform-line.json` 自相矛盾。
- 建议：改为 `0.3.0-rc.1`，重跑 doc-facts / 相关生成物，确认 `platformLine=` 打印与 `platform-line.json` 一致。

### P2-7 · inactive 预设的 review “跳过”被记成“已调度”，`sessionScoped:false` 路径下债务永久挂起

- 位置：`packages/evolution-review/src/index.ts:1155-1158`（返回 `true`）、`:241-246`（`splitScheduledDebt` 把 true 当 scheduled）、`:776-786`、`:878-886`。
- 事实：`tryAuxReview` 对 inactive 预设 `teardown()` 后 `return true`；`executeDelivery` 据此得到 `split.scheduled !== undefined`，视为已调度并返回 true，`completion` 的一次性闩锁也不回滚（`:785`）。在 `sessionScoped:true` 的正常装配下，chat/minimal 会话在 `sessionAudited`（`:601`）已被工具探针挡掉，到不了这里；但 `sessionScoped:false`（裸库挂载）或探针异常时，`runOnTurnEnd` 仍会合并债务并把 `turnsSinceMemory/turnsSinceSkill` 置 0（`:878-886`），`pendingDebt` 持久挂起，每个 completed 回合都再进一次 `tryAuxReview` 并 info 日志跳过、不产生任何 review。该行为对 minimal 是存量的；DCR-03 把它扩到使用频率高得多的 chat。
- 影响：不产生模型可见 prompt/工具；只造成 review 状态长期带 `pendingDebt`、计数窗口被钉在 0、每回合重复尝试与日志。不是功能破坏，但“跳过”的返回语义与“已调度”混淆，后续若在 `debtBooks` 上加结算逻辑会踩到。
- 建议：跳过时 `return false`，或显式结清/丢弃该会话的 owed debt（二选一并定契约），补一条 `sessionScoped:false` + chat 的 turn-end 用例断言无 review、无 pendingDebt 残留或按选择结清。

### P2-8 · `sessionPreset`/`activePreset` 的 header 回退在“无 sessionProjections 的裸挂载 + 复用空白会话切 preset”下会读到旧值（边界）

- 位置：`packages/evolution-core/src/runtime/minimal-preset.ts:19-24`（WeakMap 未命中回退 `header.agentPreset`）、`:52-58`（无投影回退 header）、`:105-108`；`api/session-controller/src/agent.ts:407-413`。
- 事实：复用空白会话时，`reuseSetup` 在 agent 发布前 append `agent-preset/selected`；此时 `events.agents.get(sessionId)` 还取不到新 agent（agent 未发布），guard 的 `agent-preset/selected` 分支 `sync` 落空、不写 WeakMap。随后 `agent/created` 的 `sync` 会读投影（投影已折叠该事件，先于普通监听），所以**有 `sessionProjections`（base bundle 默认）时路径闭合**；但若宿主是裸库挂载没有 `sessionProjections`，`activePreset` 与 `sessionPreset` 都回退到创建 header（旧 preset），复用会话切到 chat 后 guidance 会按旧 preset 渲染。属窄边界，现有测试不覆盖（fake 无投影且直接改 header）。
- 建议：在 `agent/created` 的 `sync` 里，若 agent 对应 session 的日志有 `agent-preset/selected` 而投影服务缺失，至少不要把 header 当权威（或把 `sessionProjections` 设为隔离/审查所需的前置并在缺失时 warn）；更简单的是让 `agent/created` 优先读 `agentPresets.presetForSession`（若服务在）再回退。至少补一条复用会话切 preset 的用例。

## 3. 发布阻断项 / 已接受边界（不重开，只定性）

### 3.1 我判为发布级 P1（不是“已接受边界”，仍阻断发布）

- **真实模型 PTC 长回合未验**：mock provider 已证 review 指令在 user message、`tools=[run_code]`、lease 释放、父回合正常；真实模型下的 review 调度/完成、prefix cache 不被破坏、父会话无 append/父 seq、写归属 origin 仍未验（04 §62 “诚实边界”）。这是功能保持的验证缺口，按“真机验收才算过”属发布阻断。
- **registry fresh 安装未验**（04 §57 之后仍未做）。
- **git 树上的 `ci` / `pre-tag` / `mutation` / `traceability` 未过**：04 §58 记录 ci lane 3 fail（非 git overlay 的 test-lines、缺 release-staging、mutation-coverage 为 0）；local 67/0/3 通过不等于 ci/pre-tag 通过。
- **05 §4.1(2) 存量影子层/生成层未清退**：04 §50/§52 自认“只能证明未新增，最严只减不增仍需下一批”；按 05 §4.1 硬规则与 09 P0-2 仍属开放项。是否接受“未新增”为边界由 owner 裁定，本轮代码复核不关闭它。
- **独立复核 P0=P1=0 未达成**：09 的 P0=2 中“发布门未过”仍在；本轮我给出新 P0=0/P1=0，但上述四项未关闭，整体仍非 P0=P1=0。

### 3.2 判为可接受边界 / 不在本轮重开的

- DCR-04 私有读 `registrations` 作为平台 gap：在 0.3.0-rc.1 无公开替代（已核源码），版本锁死，接受；但需 P2-1 的防退化措施。
- DCR-03 只隔离“会话模型面”，`/evolution` 命令、profile 级 UI、home 级 curator/activity/learning-graph 数据不受影响：与 DCR-03 §2 一致；不要求按 preset 隔离这些。
- `skill` 工具名：family 实际注册的是 `skill_search` / `skill_manage` / `memory` / `maintenance_probe` / `merge_stage`；`skill` 是平台 `tool-skill` 的名字，deny 列表里保留它只是 root 兜底，不构成误伤（chat 不挂 `tool-skill`）。
- 09 已关项（PTC native scope、迁移严格 IO、ready 门控、规模项、P1-1/P1-7/P1-8 等）不重开；本文只核了与本轮改动相邻的机制。

## 4. 已验证 vs 未能验证

### 已跑（实测）

| 检查 | 结果 |
|---|---|
| `node node_modules/vitest/vitest.mjs run packages/evolution/evolution-core/tests/preset-isolation.spec.ts packages/evolution/evolution-core/tests/opt-in.spec.ts -c packages/evolution/scripts/vitest.family.config.mjs`（overlay，默认 full/ci=off） | `preset-isolation.spec.ts` **3/3 passed**；`opt-in.spec.ts` 未入 lane（`@tier ci-only`） |
| 同上，`CI=1 FAMILY_TIER=full ... opt-in.spec.ts` | **9/9 passed**；打印 `platformLine=0.2.2-rc.5`（见 P2-6） |
| `node packages/scripts/verify-platform-contract.mjs packages --upstream <overlay> --strict`（mirror） | 170 citations **0 broken**；3 条已登记 host-surface 差异（未带 `--accept-recorded` 时 exit 1） |
| 同上 `--accept-recorded` | 3 条 recorded 差异全部被 anchor 解释；profile seed snapshot 8 checks 通过（`sdk-preset` 与 `util/official-bundles/src/bundles.ts:23-24` 一致） |
| mirror ↔ overlay 被审文件哈希 | `opt-in.ts`、`minimal-preset.ts`、`review/index.ts`、`preset-isolation.spec.ts`、`opt-in.spec.ts`、`review-ptc-channel.ts`、`settings/index.ts`、`awareness.ts`、`memory tools`、`tool-skill-manage index` 10 个文件 SHA-256 相同（overlay 测试即 mirror 字节） |

### 只读核对（未重跑）

- 04 §54–62、§45–53、DCR-03/DCR-04、09 的结论与 `cgr/local-gates7.log`（67/0/3）、`chat-isolation-tests3.log`（40 files / 305 tests，21:37）——只读日志，未重跑 40 files/305、未重跑 core/review 全量、未重跑 local 门禁。
- `host-run9`：`mock-loop2.jsonl`/`mock-loop3.jsonl` 的 review 请求（`tools=[run_code]`、`Auto-review` 在 user message）与 4 个 review lease 的 `released` 状态；`dbg-host.err`（24,428 行）未逐行审阅，`/evolution doctor` 的 `probe=hit(398)` 原始输出未找到独立落盘，只有 04 §62 的记述。
- 平台源码逐行核对：`core/tools/src/{index,entries,native-registry,agent-tools,batch}.ts`、`core/tool-registry-ptc/src/{index,ptc,types}.ts`、`core/scope/src/{index,store}.ts`、`core/agent/src/{index,dispatch}.ts`、`core/agent-loop/src/agent.ts`、`preset/agent-preset-registry/src/{index,session}.ts`、`session/session-projection/src/index.ts`、`bundle/{base,web-app}/...`、`client/ui-settings-general/src/client/{index.ts,SettingsRoot.tsx}`、`util/official-bundles/src/bundles.ts`、`vendor/cordis/src/{service,utils,reflect}.ts`。

### 未验证（不能声称）

- 未跑真机/浏览器/registry 安装；未跑真实模型 PTC 回合、prefix cache、父 seq、origin；未跑 ci/pre-tag/mutation/traceability；未跑 05 §4.1 影子层清退；未做 HMR/运行期后挂载家族行的实测（P2-3 是源码推导）；未实测 variant（layered preset）形态下 PTC 会话的 `probe` 真机读数（只有 root-mount 的 `host-run9`）；未实测 `sessionScoped:false` 的 chat 债务行为（P2-7 是源码推导）。

## 5. 建议的跟进（按优先级）

1. （发布前必做，非本轮新缺陷）关闭 04 §57–62 已列的发布项：真实模型 PTC 长回合（含 prefix cache/父 seq/origin）、registry fresh、git 树 `ci`/`pre-tag`/`mutation`/`traceability`、05 §4.1(2) 的裁定或清退；再出一轮独立复核确认 P0=P1=0。
2. P2-4：恢复 `tool-dispatch.ts:9` 的 `batch.ts:247`/`:256` 引用；同时在 `verify-platform-contract` 记录“行号只判界内、不判行义”的限制，避免再出现 `:1.` 式假绿。
3. P2-3：deny 全量 `PRESET_ISOLATION_DENY_TOOLS`（不按可见集过滤），去掉 `disposers.has` 对新增工具的阻塞；补“创建后再挂载家族工具”的用例。
4. P2-1/P2-2：给 DCR-04 与 DCR-03 各补一条真实平台组合用例（真实 `ToolsService` + `PtcToolRegistry` / 真实 `restrict` + disposer 断言 + scope 断言 + 投影路径），把“私有字段仍在/限制真的释放/scope 真的传入”变成可红判据。
5. P2-6：`family-facts.json:507` 改 `0.3.0-rc.1` 并重生成/复跑 doc-facts，确认 vitest 打印的 `platformLine=` 与 `platform-line.json` 一致。
6. P2-5/P2-7/P2-8：改注释；定“跳过即结清/丢弃债务”的契约并加 `sessionScoped:false` 用例；补复用会话切 preset 的用例或把 `sessionProjections` 设为隔离审查前置。

## 6. 覆盖声明

- 本轮读的是 00、04 §45–62、DCR-03、DCR-04、09 的结论与 04/09 摘要，以及 07/08 在 04/09 中的引用要点；未逐字通读 01/02/03/05/06 全文与 review/01–06 全文（历史轮次，非本轮改动面）。
- mirror 产品代码：`evolution-core/src/{opt-in,minimal-preset,runtime/plugin,tool-dispatch,session-projection}.ts`、`evolution-review/src/index.ts`（594–1269、1040–1070）、`evolution-memory/src/tools/index.ts`（140–200）、`evolution-tool-skill-manage/src/index.ts`（425–490）、`evolution-skill-discovery/src/{awareness,domain-composition}.ts`、`evolution-ui/src/panels/settings/index.ts`、`evolution-platform/src/{events,tools,contract/tools}.ts`；`evolution-core/tests/{preset-isolation,opt-in}.spec.ts`；`scripts/{install-layered.mjs,verify-platform-contract.mjs,family-facts.json,platform-line.json,client-tokens.json}`；`evolution-all/cordis.patch.yml`（头部/模型行）。
- 未覆盖：`review-ptc-channel.ts` 全量、`review-executor.ts`、迁移/技能根、merge/curator/activity/commands/host 包（非本轮重点；09 已审）；未发现也不声称这些问题不存在。
