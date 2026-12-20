# WP6 UI-10 验收：审批 stale / expired / not-applicable 单一状态机

- 日期：2026-12-20
- 设计：[WP6-UI10-approval-state-machine.md](../design/WP6-UI10-approval-state-machine.md)
- 状态：**UI-10 实现完成（代码/路由/纯状态表回归通过；真实浏览器交互归入真机验收）**

## 实现

- `src/platform/approval-queue.ts`（由 `routes.ts` 抽出，避免逼近 600 行上限）：`toApprovalRow` 由服务端产生唯一真实 `status` 与 `actions`；`queryApprovalPending` 默认 pending 仅含未到期且可决定行，`all` 合并 pending（含 TTL 到期但尚未落终态）与已有 stale 行，按 `createdAt` 倒序、最多 500 行；`executing` 保持空。
- `src/shared/contract.ts`：`ApprovalRow.status` 从漂移的 `'pending'` 修正为真实 `'pending' | 'stale'`，不新增字段。
- `src/client/approval-state.ts` + `src/client/views/approval.ts`：纯状态表统一决定提示与按钮。stale 只显示 restage + preview；expired 只显示服务端允许的 reject/cancel；not-applicable 显示 reject/cancel + preview；普通可批准行显示 approve/reject/cancel + preview。
- 审批失败不再把 expired/not-applicable 本地标成 stale：`useApprovalActions` 失败时 disarm 并对 `PROPOSAL_STALE`/`PROPOSAL_EXPIRED`/`PLAN_NOT_APPLICABLE` invalidate `approval.`，重新读取权威队列；删除 `staleIds` 影子状态与非契约 `row.stale` 猜测。
- `src/client/i18n/catalog.ops.ts` 新增八语 `approval.status.stale`；`docs/commands.md` 与 `docs/features.md` 同步 all 队列和过期行合法动作。

## 契约边界说明

现有 `docs/errors.md` 明确规定 stale 为终态、再次 decide 返回 `PROPOSAL_NOT_PENDING`。本实现不伪造“拒绝 stale”能力：已有 stale 行稳定列为 `status:'stale'`，可恢复的唯一合法动作是 restage（以及预览状态说明）+ preview。这比原始报告建议的“restage+reject”收窄，避免为 UI 文案破坏领域终止态不变量。

## 回归证据

- 新增 `tests/platform/approval-queue.test.ts`：actionable/stale/expired/not-applicable/plan-null 投影矩阵，确认 stale 不被过期时间误标、expired/not-applicable 保留 reject/cancel。
- 新增 `tests/client/approval-presentation.test.ts`：四类行纯状态表控件；本地 stale 失败后 approve/reject/cancel 全部消失；expired 优先于本地 stale 标记。
- 扩充 `tests/platform/routes.test.ts`：真实宿主流程中 approve 触发 `PROPOSAL_STALE` 后，默认 pending 不列该行、all 以 `status:'stale'` 列出且 actions=[]，随后 restage 成功；TTL 到期 pending 行 all 投影 actions `['reject','cancel']`，默认 pending 仍隐藏；另一过期 pending 行可直接 cancel 并从 all 消失。
- 定向（`wp6-ui10-targeted2.log`）：3 文件 **9/9 pass**。
- 客户端全套（`wp6-ui10-client.log`）：**81/81 pass**。
- 全量（`wp6-ui10-full.log`）：**595/595 pass，0 fail，0 skipped**（原 592 + 新增 3 test）。
- 预算（`wp6-ui10-budget-final.json`）：`exit=0`、`violations=[]`；`src.shared 2,658/2,712`、`src.platform 3,871/4,000`、`src.client 7,091/7,500`、`src.total 41,150/50,000`、`src.maxFile 598/600`、`fn.over100=0`、`tests.lines 22,092/55,000`、`tests.specs 127/450`。

## 残余验证边界

- 本仓库 relocated 工作树的 `packages/evolution/tsconfig.json` references 指向不存在的 `D:/dsh/vendor`、`D:/dsh/dsh-evolution-1.0/core` 等 overlay 外部路径，`tsc -p` 在读取配置阶段失败（`wp6-ui10-tsc.log`），因此本轮未取得 TypeScript CLI 类型检查结果；全部运行测试通过，但真机/构建类型检查仍需在正确平台工作树执行。
- 客户端测试覆盖纯状态表与路由真实数据；无 DOM 挂载框架，未做 React 点击/截图验证，真实浏览器审批交互仍归 WP10 真机验收。未释放、未打 tag。
