# 插件全量审计汇总（2026-11-29）

本文件是 7 份独立审计报告的跨报告汇总。各报告由不同子智能体在独立上下文中只读完成；统一的第一性原理/系统科学/系统工程框架见 [08-system-integrity-framework](08-system-integrity-framework.md)，长期最优重构蓝图见 [09-optimal-refactor-blueprint](09-optimal-refactor-blueprint.md)，执行计划与 Kernel 设计见 [10-refactor-execution-plan](10-refactor-execution-plan.md)。本文件只做去重、排序和架构判断，具体证据以各报告的 `file:line` 为准。

## 总览

- 审计对象：`D:\dsh\dsh-evolution-mirror` HEAD `4ad3fb3df`，20 个 family 包，约 8.0 万行产品代码 / 548 个 spec；
- 平台对照：`D:\dsh\harness-rc5`（0.2.2-rc.5）；
- **P0 = 0**：未发现静默数据损坏、安全越界或核心写路径整体不可用；
- **P1 = 19**：核心功能/恢复/契约缺口，需要修复后复验；
- **P2 = 44**：技术债、架构冗余、性能与可维护性风险；
- **P3 = 41**：死代码、局部优化、文档/注释漂移；
- 计数以各报告明细为准（部分报告以 bullet 而非标题列项，汇总按报告自报数量）。

| 报告 | P0 | P1 | P2 | P3 | 主要结论 |
|---|---:|---:|---:|---:|---|
| [01-core-store](01-core-store.md) | 0 | 3 | 8 | 10 | legacy run index 跨平面并写、settle 丢终态、begin 契约被吞错 |
| [02-core-skill-platform](02-core-skill-platform.md) | 0 | 3 | 4 | 4 | UnitKernel WAL best-effort、undo 不可续行、manifest 不是读权威 |
| [03-merge](03-merge.md) | 0 | 3 | 8 | 11 | resume 漏 stageHooks、生产 UnitTransaction 双源、selector 双实现 |
| [04-commands-ui](04-commands-ui.md) | 0 | 2 | 7 | 5 | 命令输出只本地化一半、fallback 双源漂移 |
| [05-sidecars](05-sidecars.md) | 0 | 1 | 6 | 4 | 会话快照一次写失败 = 永久冻结且不可区分 |
| [06-platform-seam](06-platform-seam.md) | 0 | 1 | 4 | 3 | IO 双默认 provider + 家族第二套原子写 |
| [07-architecture-debt](07-architecture-debt.md) | 0 | 6 | 7 | 3+ | 3 套 state provider、5+ 套并发原语、门禁第二套产品 |

## P1 清单（按影响分组）

### A. 持久状态与崩溃恢复

1. **UnitKernel 的 prepared 快照与 journal 是 best-effort**（02 P1-1）。WAL 写失败被吞，文件照写；崩溃后无法恢复。注释宣称"快照是恢复权威"，实现相反。
2. **undo 不可续行**（02 P1-2）。`undo` 先 journal 后 snapshot，与 `recover` 顺序相反；中途崩溃会进入 `journal=undone / snapshot=committed / 字节=before` 的死状态，预检拒绝、recover 不认。
3. **legacy run index 无 HomeFence 时退化为单进程串行**（01 P1-1）。两平面可静默并写。
4. **`settleOrphan()`/`settle()` 丢外来行终态**（01 P1-2）。假 running 会卡 `inFlight/exclusive`。
5. **`begin()` 契约被 `persist()` 吞错**（01 P1-3）。写失败仍返回启动，回到"跨平面看不见 run"。
6. **IO 接缝两个 provider 同时 `default:true` + 家族第二套原子写**（06 P1-1）。持久 IO 后端可由行序/HMR/平台 fs 缺失替换，绕过平台 observation/CAS。

### B. merge 生产接线

7. **resume 漏传 `stageHooks`**（03 P1-1）。resume 的 round2 子代理拿不到 `merge_stage`。
8. **生产 UnitTransaction 双源**（03 P1-2）。`unitFor()` 现场 new，丢 `isActive/resolveFence`，与 recovery 实例不一致，`unit-run-inactive` 门失效。
9. **selector 双实现且测试打错对象**（03 P1-3）。生产走 worker 复制品，host `select.ts` 是死分支，测试只覆盖死分支。

### C. 命令/UI 契约

10. **人类可读输出只本地化一半**（04 P1-1）。8 语基础设施存在，但命令主线、doctor 表、learn/review/offload 输出仍是中文硬编码。
11. **命令面 fallback 双源漂移**（04 P1-2）。merge 面板自写表；skill-health 指向无输出命令。

### D. 发现域静默降级

12. **会话快照写失败 = 该会话永久冻结**（05 P1-1）。`put` 失败只 warn，`isFrozen` 把"无快照"当 legacy 冻结；测试用桩替代生产接线。

### E. 架构级 P1

13. **core 单包三层且层边界不可执行**（07 P1-1）。31,270 行平铺，根 barrel 73 条 export，13/19 包依赖。
14. **持久状态 3 套 provider + 两代迁移链**（07 P1-2）。domain/store/store-v2 并存，消费者和测试矩阵为其付费。
15. **并发/锁原语 ≥5 套，无单一顺序权威**（07 P1-3）。
16. **门禁自成第二套产品**（07 P1-4）。103 gate / 23k 行脚本，多个 single-source 扫描重复。
17. **vendored 引擎 5,200 行测试不在门禁车道**（07 P1-5）。
18. **client 复制 core 纯函数**（07 P1-6）。`isRecord`、`sortValue`、`needsAttention`、`EmptyState` 等跨边界重复。
19. **tree manifest 只是诊断/对账，不是读权威**（02 P1-3）。它用全树读生成、发布延后且可失败，读者若当权威会读到旧代。

## 跨报告模式

1. **失败被读成正常**：快照写失败→冻结、run persist 失败→照常启动、undo 崩溃→无收敛路径、health reject→整面板失败。共性是把"写/读失败"错误地映射成"空/legacy/无需处理"。
2. **"单一事实源"在注释里成立、代码里半成立**：selector、fallback、reports retention、并发原语、client 纯函数、manifest 都有第二份实现或第二套口径。
3. **崩溃窗口不是日常错误，但恢复路径不闭合**：UnitKernel / undo / legacy run index 的 P1 都是窄窗口，需要故障注入测试和统一 converge 路径，而不是再加一个旁路。
4. **平台接缝越收越像平台**：家族自建 IO 原子写、第二默认 provider、门禁第二套产品；这些不是业务插件该承担的能力，应该收敛回平台或删除。
5. **架构债已经产生真实故障面**：03 P1-1 是 6 处近似 ports 组装的漏项；04 P1-2 是第二份 fallback 表；06 P1-1 是双默认 provider。说明"先记债"的边界到了。

## 建议修复顺序（P1 优先）

| 批次 | 内容 | 理由 | 成本 |
|---|---|---|---|
| 1 | UnitKernel WAL 硬前置 + undo/recover 合成 `convergeUnit`（02 P1-1/2） | 数据恢复是最高风险；先让窄窗口有闭合路径 | S–M |
| 2 | merge ports 工厂收敛 + 生产 UnitTransaction 单例 + selector 下沉（03 P1-1/2/3） | 三处同根：重复组装；修一处即可消灭漏传/双源/双实现 | S–M |
| 3 | IO 单默认 provider + 原子写委托平台（06 P1-1） | 一次删一行 + 一个 default 标记，消除静默后端切换 | S |
| 4 | 发现域快照/journal 合并为一次 store command（05 P1-1） | 同时消除冻结误判、`.bak`、缓存、串行四类问题 | M |
| 5 | legacy run index 终态/persist 契约（01 P1-1/2/3） | 跨平面 run 可见性与卡死 | M |
| 6 | 本地化统一出口 + fallback 单源（04 P1-1/2） | 用户可感，且可用门禁防回潮 | M |
| 7 | 架构四项按 07 顺序：纯函数归位 → 删未用导出 + unused-export 门禁 → SkillLibrary 拆分 → state provider 3→2 → 并发原语收敛 → 门禁合并 → 引擎测试进车道 → core 分层物理拆包 | 07 报告已给收益/成本/风险；先做 S 项 | S–L |

## 更优实现空间（跨报告共识）

- **一个 converge 引擎代替 recover/undo 两套**：目标态由 snapshot 决定，逐 op 幂等；先 snapshot 后 journal。
- **ports 工厂只允许一种组装**：把漏字段变成类型错误，而不是靠 review。
- **把"派生视图"和"权威"二选一**：manifest 要么在同事务写、读侧校验 sha，要么明确只做诊断并停止全树扫描。
- **纯函数下沉 client-kit**，core/client 同源；给同名小函数加静态门禁。
- **声明式门禁 scanner** 取代多个 `verify-*-single-source` 脚本，合并同类规则。
- **state provider 退休计划**：先盘点已装 profile marker 覆盖率，再定 3→2。

## 不该做（07 报告结论）

- 按文件拆微包；改 vendored engine；无 marker 证据时删 v1 store；用新增门禁替代删重复；把四代 merge schema 压成单代；重做 i18n。

## 边界与未覆盖

- 7 份报告都是静态/半动态审计，未跑全量测试、真机或故障注入；P1 的触发频率与运行时表现需后续实测。
- 05/07 的 P2/P3 计数按报告自报；02/03/07 有部分条目是设计事实/澄清，未必都是缺陷。
- 未审 vendor 内部代码质量、平台上游包、314 份文档全文和真实安装形态；client UI 大组件为检索级。
- 报告中的 `file:line` 基于 HEAD `4ad3fb3df`；代码变动后需重新定位。
