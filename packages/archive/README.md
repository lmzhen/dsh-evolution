# Archive

本目录保存已终止的实验，不参与 workspace、构建、release 或 profile 安装。

## dcr85-evolution

- 原路径：`packages/evolution`
- 归档日期：2026-11-30
- 状态：**冻结，不发布、不 cutover**
- 原因：DCR-85 新包功能覆盖不足，不能替代旧 family；回退决定见
  `docs/developer/architecture-optimization/audit-2026-11-22/plugin-audit/20-rollback-decision-and-new-plan.md`
- 保留价值：单 store/事务/幂等/GC/NodeFsPort/host 插件/client 最小面/tool 分组/审核问题集
- 注意：归档目录的 tsconfig/package 相对路径按原位置编写，未随移动修复；不要从归档目录构建或发布。

旧 family 仍是生产路径，`packages/evolution-*`、`packages/memory`、`packages/tool-skill-manage` 未动。
