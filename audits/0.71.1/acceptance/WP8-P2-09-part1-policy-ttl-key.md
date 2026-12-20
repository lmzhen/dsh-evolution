# WP8 P2-09 第一部分验收：policy staging TTL 读取新 canonical 配置键并保留 legacy fallback

- 日期：2026-12-20；状态：**P2-09 部分完成**（仅 policy TTL 键兼容/统一读取；过期来源仍未统一，不计关闭）
- 修改（`src/change/legacy-config.ts`）：`proposalTtlMs: num('approval.pendingTtlMs', num('evolution-approval.pendingTtlMs', DEFAULT_POLICY.proposalTtlMs))`
  - 新 canonical 行配置键优先；旧 legacy 键仍 fallback；默认 DEFAULT_POLICY。
  - 目的：解决调查中 `liveConfigPort.get('evolution-approval.pendingTtlMs')` 与 row id/新键 `approval.pendingTtlMs` 读取分叉风险，使 stage 的 vault expiresAt 能取到当前 TTL。
- 验证：全量（lab `wp8-p2-09-policy-key-full.log`）**588/588 pass**；budget verdict 0（src.total 41,132/50,000、src.maxFile 598/600）。未发布。
- 未完成：读路径（routes/merge）与 stored expiresAt / live 热改一致性未切；approval.approve/merge decision 原子与列表/预览未统一；无 P2-09 热改 TTL 测试；上轮回退保持已恢复，本片仅一行 key fallback 生产变更。
