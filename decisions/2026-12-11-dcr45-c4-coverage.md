# DCR-45：C4 topology / N32-N10b 完成定义收敛（G6，2026-12-11）

## 背景

G4/G5 把两条债留给 G6，措辞比 CGR 主方案更强：

- `C4-TOPOLOGY-COVERAGE` 的旧 reason 要求“309 类真实边界挂载生产 row”；
- `C4-N32-N10B-RETIRE` 的旧 reason 要求删除 N32/N10b 规则体。

G6 已把生成矩阵做到 336 例，并用 sibling-fiber oracle 对 332 例（optional absent/present/late + advisory event）逐边真挂载；N32/N10b 已改为读生成表，不再有任何手写服务名单。继续逐条挂载生产 row 会重复完整套件的行为覆盖，收益低、脆弱性高。

## 决定

1. **C4 topology DoD 收敛为“矩阵 + 逐边 oracle 挂载”**：可选边/事件边必须由生成矩阵枚举，并在 sibling-fiber oracle 中逐边执行；生产 row 的 apply 行为由完整套件按包覆盖，不要求逐边再挂生产 row。`internal/config` 的 4 条 required waterfall 由 config 写路径套件覆盖。
2. **N32/N10/N10b 的“拼写枚举路径”已删除**：它们不再持有服务名单，只消费 `platform-services.generated.ts`；保留的规则体是“读/探测必须被声明”的边界检查，不是旧路径。删除规则体会丢失该边界覆盖，因此不删。
3. 上述两条 validationGap 关闭，关闭依据是 DCR-45 + 现有生成物/测试，而不是“删 gap 数组”。

## 边界 / 回滚

- 不降低运行时行为要求；只调整证据标准。
- 若未来需要生产 row 逐边证明（如平台 HMR 语义变化），重开新 ID 并要求真实挂载，不把本条当永久豁免。
- 回滚：恢复两条 gap 与理由即可。
