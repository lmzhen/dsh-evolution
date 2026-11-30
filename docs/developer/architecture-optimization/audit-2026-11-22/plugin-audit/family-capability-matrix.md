# 旧 family 功能能力矩阵（B0 基线）

- 日期：2026-11-30
- 来源：`packages/scripts/family-capability-matrix.mjs --write`
- 机器可读：`family-capability-matrix.json`
- 基线：仓库 0.61.3 / 平台 0.2.2-rc.5
- 范围：20 个 family 包；source 84,507 行（含 `.ts/.tsx`），548 个 spec
- 状态：**B0 初始快照，待 B0 人工评审后冻结**；未评审前不得据此删/并/替换任何能力。

## 包矩阵

| 包 | npm 名 | bundle forms | spec 文件 | source 行 | 能力（用户可感） | B0 状态 |
|---|---|---|---:|---:|---|---|
| `evolution-platform` | `@deepseek-ai/dsh-evolution-platform` | all, host | 4 | 1416 | 唯一 host 适配：ports/values/contract | keep |
| `evolution-core` | `@deepseek-ai/dsh-evolution-core` | all, host | 177 | 33385 | state/store/unit/io/lock/skill/prompt/投影原语 | keep（B1/B3/B5/B6/B7） |
| `evolution-merge` | `@deepseek-ai/dsh-evolution-merge` | all, host | 161 | 9954 | merge 服务、16 verb、merge_stage、路由、恢复 | keep（B2） |
| `evolution-merge-engine` | `@deepseek-ai/dsh-evolution-merge-engine` | — | 0 | 53 | vendored 筛选/报告映射/pipeline（vendor 测试 75 文件不在 spec 车道） | keep（B9 加车道） |
| `evolution-curator` | `@deepseek-ai/dsh-evolution-curator` | all, host | 11 | 2749 | 技能生命周期整理/恢复/history/undo/health/reports | keep |
| `evolution-approval` | `@deepseek-ai/dsh-evolution-approval` | all, host | 3 | 1137 | staged writes、4 routes、TTL、release、preview、session policy | keep |
| `evolution-review` | `@deepseek-ai/dsh-evolution-review` | all, host | 12 | 2520 | 后台 review 节奏、aux 投递、notice 状态机 | keep |
| `evolution-maintenance` | `@deepseek-ai/dsh-evolution-maintenance` | all, host | 11 | 1610 | `maintenance_probe`、maintain scan/facts/validation | keep |
| `evolution-activity` | `@deepseek-ai/dsh-evolution-activity` | all, host | 9 | 2901 | feedback store、replay、learning graph、threat scan、bounded activity | keep |
| `memory` | `@deepseek-ai/dsh-memory` | all, host | 8 | 1030 | memory registry、MEMORY.md/USER.md provider、模型工具 | keep |
| `tool-skill-manage` | `@deepseek-ai/dsh-tool-skill-manage` | all | 11 | 2071 | `skill_manage` 13 actions、write gates、approval、guidance | keep |
| `evolution-skill-discovery` | `@deepseek-ai/dsh-evolution-skill-discovery` | all, host | 31 | 3770 | catalog provider、domain cards、`skill_search`、`/skill-domain`、usage counters | keep（能力不可丢） |
| `evolution-skill-health` | `@deepseek-ai/dsh-evolution-skill-health` | all | 3 | 742 | 只读 health route + sidebar panel | keep |
| `evolution-commands` | `@deepseek-ai/dsh-evolution-commands` | all, host | 21 | 5734 | `/evolution` 27 entries、diagnostics route、run registry | keep（B8） |
| `evolution-ui` | `@deepseek-ai/dsh-evolution-ui` | all | 39 | 7636 | settings 参数/诊断、skill history、7 routes | keep |
| `evolution-merge-ui` | `@deepseek-ai/dsh-evolution-merge-ui` | all | 16 | 1508 | merge pending/retry/skipped 面板 | keep |
| `evolution-client-kit` | `@lmzhen/dsh-evolution-client-kit` | — | 5 | 6245 | sidebar 注册、生成 routes/contracts/states/tokens | keep（B8） |
| `evolution-agent` | `@deepseek-ai/dsh-evolution-agent-preset` | — | 2 | 8 | agent preset delta（memory/skill 模型行） | keep |
| `evolution-host` | `@deepseek-ai/dsh-evolution-host` | — | 23 | 8 | infrastructure bundle（24 rows + 1 override） | keep |
| `evolution-all` | `@deepseek-ai/dsh-evolution-all` | — | 1 | 30 | full bundle（31 rows + 1 override），默认安装 | keep |

> `forms` 为 `bundle-rows.json` 生成行；`—` 表示不是 bundle 行（库/装配/preset）。`all` 与 `host` 互斥，二者也不能与 agent preset 的模型行重复。

## 关键事实

- 20 包 source 合计 84,507 行；548 spec。
- `evolution-core` 单包 33,385 行、177 spec，是所有批次的主债区。
- `evolution-merge` + `merge-engine` 合计 10,007 行；engine 的 vendor 测试不在 548 spec 车道。
- `evolution-skill-discovery` 31 spec，包含 catalog/domain cards/`skill_search`/usage；不能按“最小 7 domain”思路删。
- `evolution-ui` + `client-kit` 合计 13,881 行；client 纯函数重复问题在 B8。
- `evolution-host`/`all`/`agent` 产品代码只有 8/30/8 行，真正产品是 YAML 行；B9 要 schema 化。

## 功能等价矩阵的使用规则

1. 任何删除/合并/替换必须先在本矩阵登记：
   - capability；
   - 入口（command/tool/route/UI）；
   - 数据/介质；
   - 测试；
   - 迁移/回退；
   - 状态 `keep|replace|retire`。
2. 矩阵未覆盖的能力不得删除。
3. “架构更优”不是删除理由；删除必须写清功能去向。
4. 新能力先登记矩阵，再写代码。
5. B0 评审后冻结；后续批次只允许按登记项更新，不允许无记录漂移。

## B0 待补

- 每个 package 的 command/tool/route/UI 入口从源码/生成物精确枚举（当前先用包 README/角色）；
- 每个能力对应的旧 home 数据/迁移路径；
- 安装形态互斥矩阵（all/host/agent）；
- 生产 profile 版本与 state marker 证据（见 `B0-baseline-report.md`）。
