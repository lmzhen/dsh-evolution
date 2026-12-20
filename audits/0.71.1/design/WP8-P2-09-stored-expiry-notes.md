# WP8 P2-09 设计调查记录：stored expiresAt 单一来源暂未落地（已回退试验）

- 输入：`04 P2-09`：TTL 判定有 staged expiresAt、当前配置重算 createdAt、merge 无 ttl 三套；建议统一 stored expiresAt，ProposalView/MergeRow 暴露，所有读路径/审批只认它，另可在配置变更同锁事务重算旧提案。
- 本次尝试：legacy ProposalView 暴露 `expiresAt`；routes `toApprovalRow`/pending/preview/overview/approve 改读 stored expiresAt（移除 approvalTtlOf 当前配置）；merge view 读取 visible expiresAt。
- 结果：全量 587/588，仅 routes approval flow TTL 测试失败（staged4 在测试把 `approval.options.config.pendingTtlMs=1` 后再 restage，新读路径认为未过期 1 条仍在 pending；旧代码是 routes 按当前配置算 expired）。说明 staging 的 vault `expiresAt` 与 routes live approval config 在 fixture/热改下未一致（可能 policyConfig 读取/配置绑定或重排 TTL 需继续追），未满足 finding “stage 后热改 TTL 为0/更大/更小列表/审批一致”目标。
- 决策：不保留半成品（会破坏现有 TTL 行为），全部试验改动已回退到试验前；routes.test 定向 **5/5 pass**。后续需先定位 `VaultMemoryHome.#config` 的 live 绑定与 `LegacyVaultRun`/`stageProposal` ttl 输入（或改为显式 migrate/recompute 策略），再加真实 stored expiry 全链路与热改测试。
- 未新增验收；PROGRESS 记为调查/回退，不声称 P2-09 有任何关闭。

## Round 89 追加：staging TTL 绑定线索

- `tests/domain/write-fixture.ts` 的 `makeFixture`：`configPort = createConfigPort(config)`（config 为 `{...opts.config}` 浅拷贝），`home = new VaultMemoryHome(vault,{config: configPort, now, paths})`。
- routes 的 `approvalTtlOf(deps)` 读 `deps.config.get('evolution-approval.pendingTtlMs')`；fixture/路由测试中 `approval.options.config` 修改可被 routes 读到，但 vault-home 通过同一个/另一个 configPort 的 `policyConfigFromLegacyConfig` 读取 `evolution-approval.pendingTtlMs` 得到 staged expiresAt 却未按热改生效（试验中 stored null/旧值），说明存在两套 config 读取适配（configForms options vs legacy flat port）或 `opts.config` 浅拷贝造成快照。
- 下一步必须先读 platform config adapter（`createConfigPort`/routes deps.config 构造）确认键映射与 live 更新方式；统一 config port 后再实施 stored expiresAt 单一来源，否则任何局部 stored 读路径会与 live recompute 分裂，不能简单切读 stored。

## Round 91 复测：canonical key fallback 后仍失败

- 保留 `legacy-config.proposalTtlMs` canonical `approval.pendingTtlMs` 优先 / legacy fallback（已验收 P2-09 part1）后，再次尝试 stored expiresAt 读路径统一；routes 测试仍失败同一断言（staged4 pending 仍 1 条，期望 0），说明 fixture/runtime 的 VaultMemoryHome configPort 未看到 `approval.options.config` 热改或 stageProposal 的 expiresAt 仍为 null/旧值，单改 policy key fallback 不足。
- 再次全部回退 stored 读路径试验，routes.test 定向 5/5 绿；保留 part1 一行 canonical key fallback（全量 588 已通过）。
- 进一步定位建议：在 routes 测试中直接读 `staged4` 对应 vault DB proposals.expires_at 与 `home.#config.get('approval.pendingTtlMs')`/`evolution-approval.pendingTtlMs` 的值，确认是 config 读取还是 stageProposal 传参（policyConfig.proposalTtlMs）为 0；并检查 `approval.options.config` 是否映射到 `approval` row id（liveConfigPort 按 row id 第一段取 entry）。
