# WP8 P2-09 第二部分验收：routes approvalTtlOf 也读 canonical approval.pendingTtlMs + legacy fallback

- 日期：2026-12-20；状态：**P2-09 部分完成**（仅配置键读取一致化，过期来源仍未统一，不计关闭）
- 修改（`src/platform/op-kit.ts approvalTtlOf`）：优先 `deps.config.get('approval.pendingTtlMs')`；仅 canonical undefined 时回落 `evolution-approval.pendingTtlMs`；有限正数取 floor，否则 0。与 `legacy-config.proposalTtlMs` staging 优先级一致。
- 验证：routes.test **5/5 pass**；全量 lab `wp8-p2-09-part2-full.log` 587/588，失败仍为 rows.test 的 `WP7 rows/review aux completion retries after missing ports...`（wait 后 review.last 仍 null，计时 flake 重现）；单独 rows.test **9/9 pass**，故与 canonical TTL 改动无关，已记录 flake 未消。budget verdict 0（src.total 41,133/50,000、src.maxFile 598/600）。
- 未完成：过期判定仍有 stored expiresAt / routes live 重算 / merge 无 ttl 分歧，stored expiry 统一试验再次回退；无 P2-09 热改全链路测试；rows timing flaky 需继续找根因（可能 deliverAux 路径等待/资源竞争）。
