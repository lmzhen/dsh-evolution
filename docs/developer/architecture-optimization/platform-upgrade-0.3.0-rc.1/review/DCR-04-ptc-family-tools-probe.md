# DCR-04 · PTC 会话的 family-tools probe 走 native registrations

- 日期：2026-12-14
- 状态：已实现并真机验证；待独立复核。

## 1. 新事实（真机）

- 平台 0.3 的 PTC preset 把 `ctx.tools` 的 root 换成 `PtcToolRegistry`；其 `get(name)` **只回答 `run_code`**（`packages/core/tool-registry-ptc/src/index.ts:103`），而 family 模型工具是 PTC **bindings**，在 SDK 声明里可见、在 `tools.get` 里不可见。
- `evolution-core/src/opt-in.ts` 的 `sessionSeesFamilyTools` 原来只用 `tools.get(name, scope)` 探测 `memory` / `skill_manage`，因此 PTC 会话得到 false；`sessionScoped:true` 时 PTC 的 aux review 与 skill-usage telemetry 全部惰性。
- 真机读数：PTC 会话 `probe=never-hit`（168 次 false），standard 会话 `probe=hit`（48 次）；真实 PTC 父 `run_code` 回合跑通但没有任何 review 请求。

## 2. 决策

- 保留 `tools.get(name, scope)` 为首选（native / 全局路径）。
- 当它未命中时，读取 **agent 自身 runtime 的 native registrations 表**（`agent.ctx.tools.registrations.get(name, scope)`）探测 family 工具；PTC root 的 `setRoot` 会把 `this.registrations` include 进 bindings，因此 PTC 会话可见 family 行时这里能命中。
- 该分支只读、不改注册；异常按未命中处理。平台没有公开的 "scope 可见 bindings" API，这是 `ToolRuntime.registrations` 的运行时读；已在 `opt-in.ts` 注释与 DCR 记录，作为平台 gap。

## 3. 验收

- `opt-in.spec.ts` 新增 PTC root fallback 用例（`tools.get` 仅 run_code，registrations 含 memory）。
- 真机：PTC 会话 `/evolution doctor` → `probe=hit`（398 evaluations）；mock provider 下触发 memory + skill 两条 review，mock 返回 `review_done` 后两条 review 的 lease 均 `released`；review 指令在 user message（`[Auto-review — Memory]`），不在 system；父回合正常结束。
- 回归：local 门禁、opt-in 测试、types、compile。
