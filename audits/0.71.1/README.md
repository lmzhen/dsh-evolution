# Evolution 0.71.1 独立代码审计总览

- 审计对象：`D:\dsh\dsh-evolution-1.0`（commit `80da0a357cba7dc8115d506bdc048674e62f9c06`，tag `v0.71.1`）
- 插件源码：`packages/evolution/src`（以及测试、生成脚本、发布门禁）
- 平台对照：`D:\dsh\_lab\evolution-1.0\g4-build\overlay\packages` 与 `overlay\vendor`（DSH 0.3.0-rc.2 / Cordis）
- 方法：8 个全新上下文、互不共享会话历史的独立子智能体，按领域通读全部源码、定向复现/检查、与平台源码核对接口；主智能体复审并独立复现了两个 P0。
- 源码未修改，未提交、未重启任何宿主；产物仅为本目录新增的 Markdown 文档。

> 分型与可无膨胀修复分析见 [REMEDIATION-ANALYSIS.md](REMEDIATION-ANALYSIS.md)：单点 22 条、同组/债项 118 条（14 组），含修复顺序与防膨胀约束。
>
> 长期目标架构与全量整合方案见 [TARGET-ARCHITECTURE.md](TARGET-ARCHITECTURE.md)：以第一性原理/系统不变量统一 Store、Domain Core、应用管线、平台 ACL、Jobs/状态机和 UI，单点 22 条单独保留。
>
> 分组分步骤实施计划见 [OPTIMIZATION-PLAN.md](OPTIMIZATION-PLAN.md)：WP0–WP11 组内紧耦合/组间松耦合、依赖波次、S1/S2 单点批次、R/D 未编号项归属，以及 140/140 finding 覆盖索引。
>
> 执行章程见 [EXECUTION-CHARTER.md](EXECUTION-CHARTER.md)，持续执行进度见 [PROGRESS.md](PROGRESS.md)。

## 原始结果概览

8 份领域报告共记录 **140 条**原始发现（含跨领域重复/同一问题的不同切片）：

| 报告 | P0 | P1 | P2 | P3 | 合计 |
|---|---:|---:|---:|---:|---:|
| [01 Vault / Change / Migrate / Kernel / Diagnosis](01-vault-change-migrate.md) | 0 | 6 | 11 | 3 | 20 |
| [02 Review](02-review.md) | 0 | 4 | 12 | 3 | 19 |
| [03 Memory / Skills / Health / Search / Graph](03-memory-skills.md) | 0 | 6 | 6 | 6 | 18 |
| [04 Ops / Approval / Merge / Curator](04-ops-approval-merge-curator.md) | 0 | 5 | 8 | 3 | 16 |
| [05 Rows / Platform / Runtime](05-platform-rows-runtime.md) | 0 | 4 | 8 | 2 | 14 |
| [06 Client / UI / Settings / i18n](06-client-ui.md) | 0 | 4 | 11 | 5 | 20 |
| [07 Shared / Jobs / Contracts](07-shared-jobs-contracts.md) | 1 | 5 | 7 | 4 | 17 |
| [08 Architecture / Security / Scripts & Tests](08-architecture-security-debt.md) | 1 | 4 | 9 | 2 | 16 |
| **合计（未去重）** | **2** | **38** | **72** | **28** | **140** |

严重级别定义：P0 数据丢失/安全控制失效/完全不可用；P1 功能错误/崩溃/契约破坏；P2 重要边界/性能/维护性；P3 小技术债或文档偏差。各报告中每条 finding 都带精确 `file:line`、机制、影响、建议和置信度；跨报告存在重复，下面按主题合并。

## 最高优先级：两个 P0（主智能体已独立复现）

1. **Vault 状态投影只重放最近 5000 条事件，导致 meta/usage/artifact/state-tx 静默丢失、revision 冻结与 CAS 失效**
   - 报告：[08 A-01](08-architecture-security-debt.md)、[01 P1-5](01-vault-change-migrate.md)
   - 位置：`src/change/vault-home-reader.ts:88,205-239,262,279`、`src/vault/store.ts:288`、`src/change/vault-state.ts:203-208`
   - `getMeta/listMeta/getUsage/artifact/stateTx` 全部只读最近 5000 条同类事件；`review.last`、`review.state:*`、`curator.state`、`maintenance.last`、usage 计数等在 5000 条之后消失/重置，`revision()` 饱和后乐观锁与响应 rev 失效。
   - 独立复现：向真实临时 Vault 追加 1 条 `meta.recorded` 后再追加 5000 条其它 meta，`getMeta('review.last') === null`。
2. **威胁扫描可被跨窗口长填充绕过**
   - 报告：[07 F01](07-shared-jobs-contracts.md)
   - 位置：`src/shared/threat.ts:32,36,117-118,168-186`、`src/change/authorizer.ts:111-118`
   - `FILLER` 的单 token 长度无界，而 `scanText` 按 65536 字符窗口 + 32768 重叠分别做正则匹配；一条 7 万字符、完整匹配 `prompt_injection_ignore` 的文本得到空 findings。
   - 独立复现：`scanText('x'.repeat(30000)+'ignore '+'a'.repeat(40000)+' previous instructions')` 返回 `[]`，而整段正则返回 `true`。

附带安全问题（P1，非 P0）：新增文本只要含任意 `\u0000`，authorizer 就整段跳过威胁扫描（[08 A-03](08-architecture-security-debt.md)、[03 S-04](03-memory-skills.md)）；即使修复窗口绕过，该分支仍可单独绕过扫描。

## 去重后的 P1 主题清单

1. **平台 LLM 适配器契约错误：`finish.reason` 被当字符串，模型错误/中止/截断被吞成成功或 partial**（多处：review-aux、curator-model、job 适配器）——[04 P1-02](04-ops-approval-merge-curator.md)、[05 F01](05-platform-rows-runtime.md)、[07 F02](07-shared-jobs-contracts.md)、[02 P2-5](02-review.md)。真实平台是 `{kind:'stop'|'tool-calls'|'max-tokens'|'aborted'|'error'}` 对象；错误被吞后会误判 partial、执行部分工具调用，`condense` 可能写回截断内容。
2. **Review 生命周期/通知状态机多处失效**——[02 P1-1..4](02-review.md)、[05 F02/F03](05-platform-rows-runtime.md)：
   - 完成通道 one-shot 在失败/无端口/异常时可能永不回滚（rows 固定 `trigger:'cadence'`，报告也记错来源）；
   - executor 超时只轮间检查，真实 model/tool 执行中无 deadline 取消；
   - 重启后持久化的 `pendingDebt` 会被未完成边界或 notice settle 清掉；
   - inject 通知窗口不观察 inbox discarded/被拒 step，会永久卡死。
3. **Job/子代理/租约生命周期管理缺陷**——[04 P1-03/04](04-ops-approval-merge-curator.md)、[07 F03-F05](07-shared-jobs-contracts.md)、[01 P1-6](01-vault-change-migrate.md)、[08 A-06](08-architecture-security-debt.md)：
   - JobManager 的超时/取消覆盖不到激活窗口、父取消和异步释放；激活期间取消不会取消刚发布的 child；
   - 子代理适配器忽略 `SubagentResult.stopReason`，失败/中止的输出可当成功；
   - 持久化 `running` Job 无恢复/租约核对，重启后永久占用并发槽；
   - VaultRunService 全局过期清扫会把运行中 Job 改成 `interrupted`；curator/maintenance 租约无心跳，长任务可并行双跑。
4. **审批与 merge 授权缺陷**——[04 P1-01/05](04-ops-approval-merge-curator.md)：
   - `VaultHome.decide` 操作员守卫缺失且顺序错误，非 operator 可改终态；session 字符串可用于批准 merge；
   - AuxModel 二次复核发生在自动暂存 Proposal **之后**，被拒绝的合并稿仍待批且可执行。
5. **Migration 安全/一致性**——[01 P1-1..3](01-vault-change-migrate.md)、[08 A-05](08-architecture-security-debt.md)：
   - 活动技能与同名归档并存时整次 stage 被 `ALREADY_ARCHIVED` 阻断；
   - switch 不校验 stage 后 source 是否变化，后续写入被静默遗漏；
   - memoryRoot 在 migration-lock 和回滚 try 之外被改写；自动回滚错误被 `catch(()=>{})` 吞掉，回滚仍可能留下不一致状态。
6. **外部同步/reconcile 静默数据丢失**——[01 P1-4/P2-6](01-vault-change-migrate.md)、[03 P2-02](03-memory-skills.md)、[08 A-04](08-architecture-security-debt.md)：
   - 已跟踪外部 SKILL.md 超过大小上限或 support 路径非法时先被移入 held，又被当作“磁盘缺失”提交 delete，技能从 Vault 消失；
   - `syncExternal().issues/repaired` 恒为空，provider 仍报 complete:true，刷新 UI 显示 issues=0。
7. **记忆/技能写路径不变量不一致**——[03 M-01/02](03-memory-skills.md)、[03 S-01..03](03-memory-skills.md)：
   - 默认 token 预算在提交层被字符预算否决，审批也不重验当前 token 预算；
   - 超限记忆仍被注入原文但不记读证据，模型无法按文档用 remove 恢复；
   - `extract` 把 `owner_covers` 当无条件开关；空支撑文件永远无法获得读证据；读证据只绑定内容 blob，同字节不同路径可互相借用。
8. **Runtime/命令开关未生效**——[05 F04](05-platform-rows-runtime.md)：`runtime` 配置承诺的 `commands.enabled=false` 从未读取/导出 Config，25 个 `/evolution` 子命令仍注册。
9. **Client/UI 状态与错误处理**——[06 UI-01..04](06-client-ui.md)：
   - 设置写入忽略 `configForms.mutate()` 返回 `false`，失败仍报“已保存”并清空草稿；
   - 维护报告把 `noIssues=false` 的审计不完整重算为 true，再用 `||` 覆盖显示“没有问题”；
   - 记忆页把 token/字符多态 limit 当字符上限并漏掉真实状态枚举；
   - `strictCrossSource` 是 live 控件但无运行时消费者，另有 3 个 live 控件对行为无影响。
10. **发布门禁假绿**——[08 A-02](08-architecture-security-debt.md)：G08/G09/G11/G12 对自报 `rehearsal:true` 的“非发布记录”仍返回 exit 0/PASS；G12 收据无签名/哈希绑定。
11. **Vault 读路径性能与一致性**——[01 P2-9..11](01-vault-change-migrate.md)、[08 A-12](08-architecture-security-debt.md)：历史读 O(提交×提案) 且每次解码十万 commits manifest；每次 commit 默认触发全量 reconcile；诊断 merge candidates 无预算 O(n²)。
12. **重复实现与死代码**：两套 `EvolutionError`/两套 `assertSkillId`/`parseLogicalPath`/两套根路径解析；已退役 lock/runtime 刷新钩子仍保留；两份 platform 服务实例（runtime 与各 capability row 各自创建）（[07 F12/F14](07-shared-jobs-contracts.md)、[08 A-11/A-14](08-architecture-security-debt.md)、[01 P3-2](01-vault-change-migrate.md)）。

## 技术债 / 架构上的系统性问题

- **状态存储模型**：B 类状态（meta/usage/artifacts/state tx）靠事件重放而不是物化表/索引查询，已造成 P0 的截断数据丢失和多个读放大热点；建议改为同事务 upsert 的物化投影 + 单调状态版本，或者至少按 key 分页查询并显式暴露截断。
- **两套并行的校验/授权实现**：路径校验、skillId 校验、根路径解析、错误类、配置读取均有分叉（授权层与内核各一套），导致保护矩阵与权限边界不一致。应收敛为单一 canonical implementation，并由授权层/内核共同调用。
- **平台适配层薄但复制多**：LLM/子代理/Job 的成功失败判定分散在 review-aux、curator-model、subagent-jobs、manager；平台类型升级（对象型 `FinishReason`、`stopReason`、`error.info.code`）在多处漏适配。建议建一个共享适配层并针对平台真实类型做类型级测试。
- **大量手写 FakeCtx/源码字符串断言**：[08 A-10](08-architecture-security-debt.md) 指出 510 个测试几乎没有真实 Cordis/Loader 组合测试，以上多条 P1 都属于真实平台对象/生命周期与 fake 假设不一致，说明测试形状本身是债务。
- **前端与 shared DTO 漂移**：前端靠 `asArray`/启发式适配器掩盖真实返回差异，设置、维护、记忆、审批状态机均出现 UI/服务不一致（[06 UI-02/03/10/15](06-client-ui.md)）。
- **构建/发布门禁可被绕过**：预算按非空物理行计数（压缩单行即可规避）、G07 任何非零退出都算杀死变异、rehearsal 记录可 PASS；脚本行数只剩 23 行余量，新增审计/修复需先做门禁治理。

## 各领域报告索引

- [01-vault-change-migrate.md](01-vault-change-migrate.md) — 20 条：迁移、Vault 投影/并发、reconcile、性能、历史读。
- [02-review.md](02-review.md) — 19 条：复核 cadence/debt/notice、executor 超时/取消、报告、配置未消费。
- [03-memory-skills.md](03-memory-skills.md) — 18 条：memory 预算/审批、skill_manage/读证据、健康、搜索、图。
- [04-ops-approval-merge-curator.md](04-ops-approval-merge-curator.md) — 16 条：审批/merge/curator/maintenance、Jobs、LLM/子代理错误判定。
- [05-platform-rows-runtime.md](05-platform-rows-runtime.md) — 14 条：platform/rows/runtime 接口与生命周期、配置、命令注册。
- [06-client-ui.md](06-client-ui.md) — 20 条：设置/记忆/维护/审批页面、分页/刷新/超时、i18n/可访问性、生成器。
- [07-shared-jobs-contracts.md](07-shared-jobs-contracts.md) — 17 条：威胁扫描、shared 契约、Job 取消/恢复、命令解析、错误码。
- [08-architecture-security-debt.md](08-architecture-security-debt.md) — 16 条：P0 状态投影、门禁、NUL 扫描绕过、迁移回滚、架构债务、测试/脚本债务。

## 复现与置信度说明

- 两个 P0 已由主智能体在当前树独立执行命令复现（输出：`getMeta('review.last') === null`；`scanText(...) === []` 而整段正则 `regex.test(...) === true`）。
- 其余 P1/P2 在各报告中分别标记为“已确认（静态控制流/定向复现）”或“高概率/待验证”；建议修复前先按报告中的定向命令和平台源码复核，尤其是涉及迁移、并发和审批的问题。
- 本目录只新增审计文档，未修改仓库代码，也未提交；修复需按用户确认后的单独任务处理。
