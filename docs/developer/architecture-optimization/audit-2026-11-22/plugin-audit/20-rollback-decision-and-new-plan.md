# 20 DCR-85 回退决定与重新立项原则

- 日期：2026-11-30
- 状态：**回退决定（产品层面）**
- 影响：`09` 的“新包替换旧 family”路线终止；旧 family 继续作为生产路径；新包冻结为实验证据，不进入发布。

## 1. 结论

用户判断成立：`@lmzhen/dsh-evolution` 新包是**架构优先**的产物，功能覆盖不合格，不能作为旧 family 的替代。

- 旧 family 20 包，约 521 个 `src` 文件 / 8.1 万行 / 548 个 spec；
- 新包 44 个 `src` 文件 / 5,288 行 / 28 个 spec / 104 tests；
- 新包只有 7 个最小 domain、20 个 tool、1 个 settings section；
- 丢失旧 family 的 skill-discovery/domain cards/`skill_search`、skill usage/quality、merge engine、review/approval/maintenance/health、完整 UI、反馈/学习图等能力。

因此：**不做新包发布，不 cutover，不删旧 family；新包冻结为失败实验证据。**

## 2. “全量回退”的准确含义

生产路径从未真正切到新包：

- 旧 family 仍是 0.61.3 生产版本；
- 新包 `private:true`、`0.0.0-refactor`，未发布、未 tag；
- 新包只写 `<home>/dsh-evolution`，旧 `evolution/` 未改；
- 测试 profile/store 已删除。

所以回退不需要删旧 family、不需要回滚用户数据；需要的是：

1. 终止新包发布/替换路线；
2. 旧 family 继续作为唯一生产路径；
3. 新包代码保留为实验参考（或另行归档），不参与 release；
4. 重新生成“基于旧 family + 实际问题集”的优化方案。

## 3. 为什么不继续修新包

继续修只会把旧 family 的功能逐个重写一遍，且每补一个就多一套实现/测试/迁移：

- skill-discovery 的 domain cards/`skill_search`/catalog provider 要重写；
- usage/quality/feedback、review/approval、maintenance/health 要重写；
- merge engine/parity/undo 要重写；
- 完整 client UI 要重写；
- 旧 home 迁移覆盖面要重写；
- 最后还要证明与旧 family 功能等价。

这是“为了架构而重写”，不是“解决实际问题”。成本高于在旧 family 上做增量收敛。

## 4. 保留的教训（不能白交学费）

新包尝试中真正有价值的结论：

1. **单事务/单 store/幂等/GC/版本化读**方向正确，但不能以整包替换为前提；
2. **纯插件侧**约束正确：不修改平台、不要求新 API、不 fork 原语；
3. **host store 的介质选择**：平台 ctx.fs sandbox 只读，storageDomain 跨进程不新鲜，自有 NodeFsPort 是可行妥协；
4. **client 能力**：官方 `slots` 可注册 settings section，client bundle 可由 loader artifact 加载；
5. **release 链自动发现**：直接放 `packages/<pkg>` 可被 build-lib/build-client/prepare-release 发现；
6. **tool 面**：22→20 的裁剪、core/read-only/full/off/custom 预设、read/write 元数据是有价值的产品结论；
7. **审核发现的具体缺陷**（P0/P1/P2）仍然有效，可作为旧 family 增量修复清单。

## 5. 重新立项原则

### 5.1 基线

- 以旧 family 0.61.3 为唯一生产基线；
- 先建立**功能等价矩阵**：旧 20 包每个公开能力 → 目标包/模块 → 测试 → 迁移；未覆盖项必须显式列“不迁移/替代/删除理由”；
- 任何替换必须 100% 覆盖矩阵，才允许 cutover。

### 5.2 实施方式

- 不再做“先搭新骨架再补功能”；
- 采用旧 family 上的**增量收敛**：一次一个真实问题，小步提交、可回退、每步有测试/证据；
- 只有当一个模块在旧 family 内已证明边界清楚、测试等价、迁移可行，才允许抽成共享包；
- 不新增第二套 store/provider/IO/lock；不为了架构引入兼容层。

### 5.3 问题集来源

从既有审计和本次实验中提取，按“是否独立可修”排序：

- P0/P1：数据一致性、锁序、崩溃恢复、权限/Key、双挂载、release 门禁；
- P2：sidecar、重复实现、schema 不一致、UI 缺口、文档漂移；
- 架构债：只有在能证明“不修就会持续产生 bug”时才立项。

### 5.4 发布策略

- 旧 family 继续按现有 release 链发小版本；
- 新包不进入 npm、不 tag、不写 release evidence；
- 若未来重新尝试替换，必须另起 ADR，重新过功能矩阵和独立复核。

## 6. 归档/清理选项

新包代码/文档暂留，作为证据和参考。

### A. 归档保留（已执行，2026-11-30）

- 新包从 `packages/evolution` 移到 `packages/archive/dcr85-evolution`；
- 归档目录不是 workspace/release 直系子包，不会被 build-lib/build-client/prepare-release 扫描；
- 归档 README 说明冻结原因、保留价值和“不要从归档构建/发布”；
- 旧 family 路径 `packages/evolution-*`、`packages/memory`、`packages/tool-skill-manage` 未动，继续生产。

### B. 物理删除（未执行）

从工作树移除归档包与 09–19 实验文档，只保留回退决定和审计问题集；需要用户明确确认后再做。

在用户确认 B 前，不做破坏性删除。

## 7. 下一步

- 新方案文档：`21-robust-incremental-optimization-blueprint.md`（旧 family 增量收敛蓝图）。

1. 冻结新包：不改、不发布、不 cutover；
2. 编写旧 family 功能等价矩阵（从 packages 枚举，不靠记忆）；
3. 从审计报告提取 P0/P1/P2 问题集，逐项判断“旧 family 增量修”还是“删除/接受”；
4. 生成新的增量优化计划（不叫 DCR-85 替换计划）；
5. 按计划小步实施、独立复核、再谈发布。
