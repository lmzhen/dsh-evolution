# 代码复核 Round 1：Phase 1 来源采集 + 最小同轮可见性

- 日期：2026-12-22
- 被审提交：`e1ccd5b3a`（`feat(skill-history): capture edit-round provenance and show minimal same-round groups`，基线 `e3b5b3873`）
- 复核方式：2 个新开的上下文独立子智能体（只读，不改文件）：
  - `review-prov-backend`：后端 provenance 采集/ALS/PTC/持久化/审批/restage/extract/merge/curator/routes；结论：**无 P0/P1**，P2-1 待修，P2-2/P2-3 被并发修复后复验通过。
  - `review-prov-ui`：client/API 分组、React key、i18n、CSS/窄屏、隐私/缓存；结论：**1 个 P1（R1）+ 4 个 P2（R2–R5）**。
- 主会话回查：逐条核对源码/上游契约后修复；所有修复保持轻量（不改版本/回退/审批语义、不新增发布）。

## 已修复

| 编号 | 来源/严重度 | 问题 | 修复 |
|---|---|---|---|
| C1 | backend P2-2（确认） | tracker 用 `data.message.callId` 清理，但平台 `ToolResultMessage` 真实字段是 `toolCallId`，导致 `tool/result` 从不清理 live 映射，直到 `turn/end` | 读取 `message.toolCallId` 优先，兼容旧 `callId`/`data.callId`；测试改用真实形状并断言结果后映射立即清除 |
| C2 | backend P2-1（确认） | `EditRoundTracker.#sessions` 只增不减：即使 turn 结束也不删除空会话；长寿命宿主会话数线性增长 | `turn/end` 清空后删除空状态（origin 下次从 `session.header.origin` 重新派生）；对从未收到 turn-end 的会话加 4096 上限（Map 插入序淘汰） |
| C3 | UI P1 R1（确认） | `versionSegments` 段 key/组头 id 仅用 `group:${groupKey}`；同一轮被其他写入分隔成多个 ≥2 段时出现重复 React key、重复 DOM id、错误 `aria-labelledby`；`gN` 每次响应重编号还会导致刷新时重挂载 | 段 key/组头 id 改为 `group:<first.v>`（版本号稳定且段首唯一）；新增 `A A manual A A` 回归测试；不再依赖 `gN` 做渲染身份 |
| C4 | UI P2 R2（确认） | 同 groupKey 可能带不同标签（同轮中途 claim 复核提示/通知）；组头只取最新行标签，会对较早行过度声明 | `versionSegments` 仅在 groupKey **且 label 相同**时合并；标签变化处拆开、单行保持各自准确标签；新增测试 |
| C5 | UI P2 R3（确认） | `versionSourceText` 对未知 label 无回退；动态 label key 不受 i18n 字面量测试覆盖 | `versionSourceKey` + `hasMessage` 回退「来源未记录」；测试遍历全部 17 个枚举 label × 8 语言，确认目录行存在且非空；未知 label 回退测试 |
| C6 | UI P2 R4（确认，静态复刻窄屏实测） | 来源标签 `white-space: nowrap` 在 320–360px 窄栏（尤其 de/ru）横向溢出 | `.evo-version-source` 改为 `max-width:100%; white-space:normal; overflow-wrap:anywhere` |
| C7 | UI P2 R5（确认） | 英文 `批准后生效` = "Approved later" 读成 pending/未来状态 | 改为 "Applied after approval"（其余语言本就为 applied after approval 语义） |
| C8 | backend 未验证项（补充） | 路由级 `approval.restage` 的 skill write 分支（routes→runtime→SkillWriteService.restage）只做过 service 级测试 | 新增 route 级测试：模型写入（turn 5）→ 审批暂存 → 内容前进变 stale → `approval.restage` → `approval.approve` → API 行 `provenance.label='restaged'` 无 groupKey，`tx.editRound.appliedVia='restage'` 且保留原轮次 |

## 审查确认无需改（摘要）

- 后端：PTC root 映射清理安全（`drainDispatches` 等嵌套/日志结算，根结果在嵌套调用之后）；ALS 仅包 `#executeAux`，通知在范围外；`user/message` 真实 source 形状（注入提示 `auto-review:*`/`completion review`，结果通知 `self-improvement review`，真实用户 `{kind:'user'}`）；单条合并 `legacy.tx.meta` 且 `legacyEventsToE2` 不会自带该事件；审批/重暂存/extract 的 appliedVia/runId 投影；`runId` 唯一性/claim 传递；旧/非法/support 数据回退；隐私（provenance 仅枚举+`gN`，既有 `VersionRow.runId` 属旧有字段）。
- UI：正常连续组、非连续单段、support 不参与、旧记录、i18n 8 语言、缓存刷新后 `openVersion` 保留、`previousOf`/`isCurrentVersion` 语义、CSS cascade、ARIA 正常场景、`skills.detail` 与 `history.versions` 不混用。
- 已把 `VersionRow.runId` 既有字段的说明写回文档：本次**不新增**下发 session/turn；`provenance` 仅固定 label + 不透明 groupKey；旧 `runId` 字段保持原样（非本次新增、UI 不展示）。

## 复核后验证

- 全量 `node --test "packages/evolution/tests/**/*.test.ts"`：通过（见提交前最终运行）
- `build-lib` + client bundle：通过
- G01 budget / G02 structure / G05 platform-contract / G06 parity / G07 mutations / doc-links：通过
- G08/G10/G11/G12 为既有未更新 release/tag evidence 失败、G09 未发布（CANNOT-DECIDE），与本次修复无关；未发布。

## 未验证/边界

- 真实宿主 UI 仍未启动成功（见 `EDIT-ROUND-DESIGN.md` §9.2）；R4 的窄屏溢出证据来自 UI 审查者用真实 CSS 静态复刻 + headless Chrome，不是真实宿主页面。
- 手动 `/evolution review`/`/learn` 注入仍按普通用户消息来源处理；inject/aux 不显示触发轮 N；通知不持久化 review run 关联；完整 Phase 2 未做。
