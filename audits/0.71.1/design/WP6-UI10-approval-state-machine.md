# WP6 UI-10 设计：审批队列 stale / expired / not-applicable 单一状态机

## 依据与定性

- 基线：`EXECUTION-CHARTER.md`、`PROGRESS.md`、`TARGET-ARCHITECTURE.md`、`REMEDIATION-ANALYSIS.md`、`README.md`。
- 原始缺陷：`06-client-ui.md` UI-10（P2，证据 A/B/C）；接口规范 `docs/commands.md`、`docs/features.md`、`docs/errors.md`、`docs/security-and-operations.md`。
- 结论：这是**服务端查询投影与客户端恢复动作不一致**，不是三个可各自打补丁的文案问题。stale 提案是终态 `superseded`，只允许 restage/preview；过期但尚未落终态的 pending 行仍可 reject/cancel；not-applicable 的 pending 行也仍可 reject/cancel。客户端必须只展示服务端实际允许的动作，失败后重新读取权威队列，不能把三种失败都本地伪装成 stale。
- 保持契约：`docs/errors.md` 明确 stale 为终态、再次 decide 返回 `PROPOSAL_NOT_PENDING`。因此不新增“拒绝已 stale 记录”的伪语义；stale 行只给 restage + preview。此点是对原始报告“restage+reject”建议的收窄，理由为已有公开契约和安全终止态不变量。

## 不变量

1. `approval.pending` 默认 `pending` 只返回仍可决定且未到期的 pending 行（壳计数不把 stale/expired 当待办）。
2. `status:'all'` 返回 pending 窗口（含已到期但尚未落终态的行）+ stale 行，合并后按 `createdAt` 倒序并受 500 行上限约束；`executing` 仍为空窗口。
3. 行动作由投影唯一决定：
   - actionable pending/applicable：`approve,reject,cancel` + preview；
   - pending 但 expired：`reject,cancel`，不提供 approve/preview；
   - pending 但 not-applicable：`reject,cancel` + preview；
   - stale：客户端只给 restage + preview，不发 approve/reject/cancel。
4. 审批失败只在 `PROPOSAL_STALE` 后让权威列表投影为 stale；`PROPOSAL_EXPIRED`/`PLAN_NOT_APPLICABLE` 解除二次确认并 invalidate 队列重新读取服务端投影，不写本地 stale 标记。
5. 删除客户端 `staleIds` 影子状态与 `row.stale` 非契约猜测；共享 `ApprovalRow.status` 明示 `pending|stale`，客户端只读真实 DTO 字段。
6. 八语新增明确状态键 `approval.status.stale`；expired 提示文案“可取消”现在有真实 cancel/reject 控件对应。

## 实现边界

- `src/shared/contract.ts`：`ApprovalRow.status: 'pending' | 'stale'`（只改类型，不增加 DTO 字段）。
- 新 `src/platform/approval-queue.ts`：从 routes 抽出纯投影 `toApprovalRow` 与 `queryApprovalPending`，避免继续膨胀 600 行边界的 routes.ts；routes 仅导入并复用单一实现。查询使用既有 `ReaderLike.listProposals({status:'pending'|'stale'})`，不新增存储/端口。
- `src/client/views/approval.ts`：导出纯函数 `approvalPresentation(row, locallyStale?)` 作为控件/提示唯一决策表；RowItem/RowActions 按该表渲染；失败回调统一 disarm、invalidate `approval.`；删除 staleIds 状态。
- `src/client/i18n/catalog.ops.ts`：补八语 `approval.status.stale`。
- `docs/commands.md`：同步 `approval.pending` 的 `all` 包含 stale 与 TTL 到期行的真实语义。

## 测试与验收

- 平台路由回归（`tests/platform/routes.test.ts`）：stale-on-approve 后，默认 pending 不含该行，all 含该行且 status=stale；restage 仍成功。TTL 到期行的 actions 为 `['reject','cancel']`，默认 pending 仍隐藏，all 可见；验证 reject/cancel 对未落终态过期行可用。not-applicable 用纯投影测试验证保留 reject/cancel 且无 approve。
- 客户端纯状态表回归（新增 `tests/client/approval-presentation.test.ts`）：stale 已有行只给 restage+preview；expired 给 reject/cancel、无 preview；not-applicable 给 reject/cancel+preview；正常行给 approve/reject/cancel+preview；本地失败标记 stale 时也不会再给 approve/reject/cancel。
- 验收：定向 routes + client approval 测试、client 全部、全量 `node --test packages/evolution/tests/**/*.test.ts`；`verify-budget --json`；写 acceptance 与 PROGRESS。DOM 挂载/真实浏览器仍属后续真机验收，不把纯函数测试冒充截图验收。
