# DCR-03 · 聊天模式（chat preset）不加入家族模型面

- 日期：2026-12-14
- 状态：已实现；待真机/独立复核。

## 1. 事实核查（平台 0.3.0-rc.1）

- `packages/bundle/web-app/presets/chat.patch.yml` 的 `preset-chat` plugins 只有：
  - `persona`
  - `latest-reminder`
  - `tool-web`
  - `compaction`（`compaction-basic` + `command-compact`）
- 没有 `tool-skill`、`skill`、`skill-filesystem`、`tool-fs`、`tool-bash` 等行。
- 平台用户指南 `docs/user/guide/deepseek-chat-import.md` 的 Chat mode 说明：
  "Conversation only: it does not read or change files in the workspace or run commands."
- 结论：**聊天模式不载入 skill**（无 skill loader / skill 工具 / skill 文件系统）；它是 conversation-only 预设。
- 既有事实：`minimal` 预设同样没有 `tool-skill` / `skill-filesystem`；家族此前用 `packages/evolution-core/src/runtime/minimal-preset.ts` 的 per-agent guard 隐藏模型工具，并让 review 跳过 `minimal`。

## 2. 决策

把 `chat` 与 `minimal` 作为同一类 **inactive family presets**，不新增第二套机制：

- `FAMILY_INACTIVE_PRESETS = ['minimal', 'chat']`；`isFamilyInactivePreset` 单点判定（`evolution-core/src/runtime/minimal-preset.ts`（经 `@deepseek-ai/dsh-evolution-core/runtime` 导出））。
- 模型工具：`installPresetIsolationGuard` 在 `agent/created` 与 `agent-preset/selected` 上对 inactive 预设 `restrict({ deny })` 隐藏 `memory`、`skill_manage`、`skill_search`、`skill`、`maintenance_probe`、`merge_stage`；切回 active 预设时释放。
- 会话级模式切换：guard 用 `noteSessionPreset` 记录当前 preset；prompt provider 通过 `isInactivePresetSession` 读取该记录（回退 header），空会话切到 chat 时也能生效。
- 模型提示面：inactive 预设下这些 section/context 的 text 为空：
  - `evolution:memory-guidance` 与 `evolution:memory-snapshot`
  - `evolution-skills-guidance`（含 protected-skill 变量引用）
  - `evolution-skill-discovery-awareness`
- 后台 review：`evolution-review` 对 inactive 预设直接跳过（与 minimal 相同），不调度、不写 review。
- 不改变：profile-level UI 面板、`/evolution` 命令、home 级 curator/activity/learning-graph 等后台数据；它们不是会话模型面。聊天会话不被加入任何 skill 目录/工具面。

## 3. 验收

- `preset-isolation.spec.ts`：inactive 集合、header/切换读取、chat agent 的 deny 列表与切回释放（3 tests）。
- 现有 memory interpolation contract 更新为允许 preset-aware text；review/skill/UI 定向组全绿。
- 真机：chat 会话的工具列表不应出现上述 6 个家族工具；review 不触发；`/evolution doctor` 不受影响（后续真机读数补入 04）。


## 4. 补记（第三轮复核 P0-1，2026-12-14）

- 第三轮功能复核发现：chat 模型请求的 tools 虽已隔离，但 **user message 仍带平台 `skill-catalog`**（含 `legacy-fam` 与 “call the `skill` tool”）。来源是其他预设的 `tool-skill` `agent/pre-step` 钩子（平台 `packages/skill/tool-skill/src/index.ts:248-317`）；chat 自己的 preset 无 `tool-skill`，但该 hook 仍作用于 chat agent。
- 修复：在 **始终挂载的** `evolution-core/src/runtime/minimal-preset.ts` guard 中注册 `agent/pre-step`（prepend），对 inactive session 在 `next()` 后过滤 `source.kind === 'skill-catalog'` 的 message；此前放在 discovery 的 domain-composition 的过滤在 `mode:off` 下不挂载，已撤回。
- 真机（home13 fresh tarball）：chat 模型请求 **无 `legacy-fam` / 无 available_skills / 无 call the skill tool**；standard 会话仍保留 catalog（`stdHasLegacyFam=True`）。chat tools 仍仅 `web_fetch, web_search`。
- 因此 §3 “不注入” 现才成立；04 §59 只证明 tools 隔离，模型消息面由本补记覆盖。
