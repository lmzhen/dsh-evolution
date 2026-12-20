# I1–I8 不变量验证矩阵（持续更新）

本矩阵把 `TARGET-ARCHITECTURE.md` 的 I1–I8 映射到可执行测试/WP 完成门。状态以实际运行证据为准；未执行不标记通过。

| 不变量 | 目标合同 | 验证 ID / 方法 | 归属 WP | 当前状态 |
|---|---|---|---|---|
| **I1 状态权威性** | 当前值只读当前态表/索引，不从最近 N 条事件重放；历史/审计不承载当前状态 | `AUDIT state-projection-5000` 已转绿；`tests/vault/state-projection-materialized.test.ts` 4 tests（>5000 当前值、revision 不饱和、CAS、v2 升级）通过；历史分页/性能仍留 WP1 Slice 4 | WP1 | 部分绿（Slice 1 当前态物化完成；WP1 Slice 2–4 未完成） |
| **I2 原子性与单调版本** | 单事务提交或完全不生效；`revision` 严格单调；CAS 失败显式可见/可重试；不出现“报失败但已提交” | WP1 事务/CAS 重试、并发写、失败注入、投影 outbox 测试；WP0 probe 仅覆盖读投影前提 | WP1 | 未开始（WP1 建） |
| **I3 单一规则实现** | 同一路径/ID/根/预算/保护/证据/扫描/错误/配置只有一个 owner 函数 | `AUDIT threat-scan-long-filler-window`、`nul-skip-authorizer` 已转绿（WP2）；WP3 每个写入口同一违规场景 typed code 矩阵；WP2 唯一 `scanText` | WP1/WP2/WP3/WP6 | 扫描部分已绿（WP2）；其他规则待 WP3/WP6 |
| **I4 外部副作用在事务外** | LLM/子代理/工具/文件 IO 不在持有 DB 锁时执行；提交重验前提；取消/超时不阻塞锁 | WP5 真实 `LocalJobRegistry` 生命周期（WP0 已运行通过）；WP7/WP8 取消/超时/并发/提交重验测试；WP0 `attachRealJobs` 提供真实基线 | WP1/WP5/WP7/WP8 | 真实 Jobs 基础已建立；状态机待 WP5/7/8 |
| **I5 投影可恢复** | DB 为唯一提交点；物化/外部同步经 outbox，幂等重试；失败可见不伪成功；held/quarantine 不生成 delete | Slice 3A：reconcile held 超限/受保护编辑恢复权威文件 + issues/repaired 真实（3 tests）；outbox/commit 失败恢复仍留 Slice 3B；WP3 写管线待 | WP1/WP3 | 部分绿（held 不删除/真实报告完成；outbox 未做） |
| **I6 结果真实** | API/工具/命令/UI 成功必须对应真实提交/外部结果；失败/部分/取消/超时/无端口/拒绝都有 typed 结果 | WP5 真实 FinishReason/stopReason 工具错误测试；WP6 configForms false；WP7 review 通知三态/失败；WP8 approval/merge；WP9 真实 UI；WP0 fixtures 提供正确形状 | WP5–WP9 | 平台 fixtures 已建；行为待各 WP |
| **I7 安全 fail-closed** | 未知/无法解码/扫描不完整/无法确认审批一律拒绝或显式降级；NUL/长填充不可绕过 | `AUDIT threat-scan-long-filler-window`、`AUDIT nul-skip-authorizer` 已转绿（WP2）；WP3 全面安全回归；WP0 probe runner | WP2/WP3 | 扫描/authorizer NUL 已绿（WP2）；其余写管线安全待 WP3 |
| **I8 生命周期单一 owner** | 活执行资源（Job/子代理/LLM stream/监听器/锁）唯一 owner 与释放路径；持久状态不复制通用平台生命周期 | WP0 真实 Cordis runtime + memory row 挂载/卸载通过（9 tests）；WP5 真实 late-provide/HMR/卸载顺序/取消；WP11 最终清理与独立复核 | WP0/WP5/WP11 | WP0 真实组合基线已建立；其余待 WP5/WP11 |

## 测试资产位置

- 平台真实形状 fixtures：`packages/evolution/tests/_support/platform-fixtures.ts`
- 真实平台源码/包定位：`packages/evolution/tests/_support/platform-contract.ts`
- 真实 Cordis + 临时 Vault harness：`packages/evolution/tests/_support/real-cordis.ts`
- 默认绿契约测试：`packages/evolution/tests/contracts/platform-fixtures.test.ts`、`platform-source-contract.test.ts`、`real-cordis-runtime.test.ts`
- 红/绿审计探针：`packages/evolution/tests/audit-regressions/run-audit-probes.ts`

## 维护规则

- WP0 之后每个 WP 实现前，把自己的审计复现加入 `run-audit-probes.ts`（若可在无外部 mock 下独立运行）或直接加入 `tests/**/*.test.ts` 的针对性红测试；修复后必须转绿并保留。
- 本文档状态随各 WP 验收更新；WP10/WP11 最终全量核对时不允许有未落证据的“通过”。
