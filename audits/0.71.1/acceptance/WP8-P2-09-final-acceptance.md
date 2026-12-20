# WP8 P2-09 最终验收：移除 legacy decide ttlMs，stored expiresAt 唯一来源，P2-09 完成

- 日期：2026-12-20；状态：**P2-09 完成**
- 根因：前两次 seam 试验失败是测试补丁把 TTL=3000 配置加到了同文件前面的其它 seedDeployScenario 调用（上下文不唯一被首个匹配）；且 write-fixture 的 host.now 是 ++clock 假时钟，while vault.io.now 是 createNodeVaultIo 真实时钟，用 f.setNow 无法推进 stored expiry。正确做法：在目标 scenario 传 'evolution-approval.pendingTtlMs':3000，并真实等待 3.1s 让 vault.io.now 超过 stored expiresAt。

## 最终修改

- `src/change/vault-home.ts`：
  - `decide` opts 类型删除 `ttlMs?: number`（保留 `now?:number`、operatorSessionVerified）
  - 删除 legacy live TTL 检查块（按 opts.ttlMs/createdAt 重算、setProposalOutcome expired、PROPOSAL_EXPIRED 分支）
  - approve 仅由 `vault.approveProposalAtomic` 按 stored `expiresAt` 判定过期；过期仍返回 PROPOSAL_EXPIRED/rejected ttl_expired
- 测试迁移：
  - `tests/change/approval-actor-guard.test.ts`：home.decide(MODEL, {now}) 不再传 ttlMs；actor guard 仍先 PROTECTED
  - `tests/merge/approval-undo.test.ts` rows pagination expired 段：目标 `seedDeployScenario({ 'merge.mergeApproval':true, 'evolution-approval.pendingTtlMs':3000 })`；真实 sleep 3100ms；home.decide 不带 opts ttlMs 仍 PROPOSAL_EXPIRED，随后 view.expired/rows(expired:true) 断言通过
  - `tests/merge/command.test.ts` pending --expired 段：目标 seedDeployScenario TTL3000；sleep3100ms；home.decide 无 opts 仍 PROPOSAL_EXPIRED；expired 列表/cancel 断言通过
  - 前两次误加在其它 test 的 TTL config 已恢复

## 验证（2026-12-20）

- 定向 approval-actor-guard + approval-undo + command：**14/14 pass**
- 全量（lab `wp8-p2-09-final-full.log`）：**588/588 pass，0 fail，0 skipped**
- `verify-budget`：verdict 0，violations=[]；`src.change 2,371/5,000`、`src.platform 3,976/4,000`、`src.total 41,128/50,000`、`src.maxFile 598/600`、`tests.lines 21,954/55,000`
- 未发布、未打 tag

## P2-09 总账（完成）

- staging TTL：live config canonical `approval.pendingTtlMs` 优先 + legacy fallback，固化到 proposal.expiresAt
- ProposalView / merge view 暴露 stored expiresAt
- routes overview / approval.pending / approval.preview / approval.approve|reject|cancel 全部只认 stored expiresAt（不再 live recompute）
- VaultHome.decide 不再接受/执行 opts.ttlMs live TTL 覆盖；仅原子 stored expiresAt 校验
- merge decision 原无 ttl 传入，原子层 stored expiry 一致
- 回归覆盖：TTL=0 旧提案保持 pending；新 TTL=1 提案过期 preview/approve；TTL=1000→0 不追溯；merge/command 以 stored TTL3000 真实过期后 PROPOSAL_EXPIRED；actor guard 优先
