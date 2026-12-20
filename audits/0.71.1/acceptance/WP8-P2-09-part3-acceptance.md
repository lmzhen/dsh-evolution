# WP8 P2-09 第三部分验收：stored expiresAt 成为读/审批主链单一来源（主链完成）

- 日期：2026-12-20；状态：**P2-09 主链完成（部分关闭）**；legacy `decide` 显式 `opts.ttlMs` 兼容参数及更丰富热改测试仍记录，未宣称绝对全部完成
- 根因确认：调试打印显示 routes 测试第 6 次 propose 的 staging TTL=1 已正确；失败原因并非 staging TTL 失效，而是旧测试断言“启动 TTL=1 后所有旧 pending 立即过期（按 live 配置重算）”，与 finding 推荐的“stage 时固化 expiresAt”新合约冲突。旧 TTL=0 提案在新语义下保持 pending，新 staged4（ttl=1）过期。

## 修改

- `src/change/vault-home.ts`：LegacyProposalView 增可选 `expiresAt?: number | null`
- `src/change/vault-proposal-view.ts`：proposalViewFor 输出 `expiresAt: record.expiresAt ?? null`
- `src/platform/routes.ts`：
  - ProposalLike 增可选 expiresAt
  - toApprovalRow(proposal, now)：stored expiresAt 为 null 视为永不过期；否则 now > expiresAt 即 expired；仅 stored expiresAt 非空才输出 expiresAt
  - queryOverview pending 计数过滤 `expiresAt == null || now <= expiresAt`
  - approval.pending 用 toApprovalRow(proposal, now)（不传 live ttl）
  - approval.preview 用 stored expiresAt 判断过期（null 不判）
  - approval.approve/reject/cancel 不再读 approvalTtlOf、不再传 ttlMs 给 home.decide，仅传 now；原子审批只看 stored expiresAt
  - 移除 routes 中 approvalTtlOf import
- `src/domain/merge/view.ts`：两处 row expiresAt 由 hardcode null 改读取 `(proposal as {expiresAt?}).expiresAt ?? null`；merge 面板现在可显示 stored 到期时间
- 保留 `approvalTtlOf`（op-kit）与 policy canonical+legacy TTL 读取（用于新 stage 固化 expiresAt，不再用于热改重算旧提案）

## 测试更新 `tests/platform/routes.test.ts`

- TTL 热改段新语义断言：
  - `expiredRows.rows.some(id===staged4.id) === false`
  - `expiredRows.rows.length > 0`（TTL=0 时暂存的旧提案保持 pending）
  - all 列表中 staged4 expired=true、actions=[]
  - preview code PROPOSAL_EXPIRED
  - approve PROPOSAL_EXPIRED
  - 最终 approval.pending 不含 staged4
- routes.test 5/5 pass

## 验证（2026-12-20）

- 全量（lab `wp8-p2-09-part3-full.log`）：**588/588 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.platform 3,976/4,000`、`src.total 41,131/50,000`、`src.maxFile 598/600`、`tests.lines 21,943/55,000`
- 未发布、未打 tag

## 剩余

- `VaultHome.decide` 仍接受显式 `opts.ttlMs` 并做 live TTL 比较（仅测试仍调用；生产 routes 不再传；后续应删除该兼容参数并改用 stored TTL 测试）
- 未新增 TTL 调大/调小（不只是 0→1）全链路测试；当前测试覆盖 0→1 旧保持/新过期与审批/preview 一致
- WP7 P2-9 剩余、WP1 Slice2/4B 其余、WP3 剩余、WP5/6/9/10/11、真机/独立复核仍待
