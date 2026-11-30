# 能力面分组设计：C 端用户视角

- 日期：2026-11-30
- 状态：后端已实现（2026-11-30）；设置页切换与截图待做
- 关联：`17-github-all-bundle-research.md`、`19-tool-inventory-review.md`、`10-refactor-execution-plan.md`
- 目标：在“装完即用”和“可控制/可信”之间，给 22 个 model tool 定一个长期稳定的分组与颗粒度。

## 1. 先看用户而不是域

内部有 7 个 domain：skills、merge、curation、activity、memory、usage、discovery。
但 C 端用户不会按 domain 思考；他们只会问四类问题：

1. **它会替我学什么、记什么？** —— 技能、记忆（核心价值）
2. **它会整理/清理我的东西吗？** —— 合并、待审队列（维护）
3. **它知道我用了多少、做了什么吗？** —— 活动、用量（观察）
4. **它会不会去扫我的会话/项目？** —— 发现/扫描（探索，最敏感）

因此分组的主维度应是 **用户任务（job）**，不是 domain；风险（read/write）作为叠加维度，而不是第二套分组。

## 2. 候选维度对比

| 维度 | 是否适合做主分组 | 原因 |
|---|---|---|
| 内部 domain（7 个） | 否 | 与用户语言不一致；7 个开关是 B 端配置矩阵 |
| read/write | 否，作为叠加层 | 用户能理解“只读/可写”，但不理解“读 merge + 写 skills”这种组合 |
| 用户任务（4 组） | **是** | 对应四类真实意图，数量可控 |
| 自动/手动 | 否 | 当前所有 tool 都是模型按需调用，没有后台自动执行；没有可分的运行模式 |
| 数据范围（全局/项目） | 暂否 | 当前 store 是全局；做 workspace 级需要改 store 模型，属于后续能力 |
| 可逆性 | 部分 | skills.undo/curation.apply 等仍是插件自有数据，历史可回；不需要单独“破坏性”档 |
| Token/上下文成本 | 否 | 应通过“总开关/组”降 tool 数，而不是按 token 分组 |

## 3. 四组划分

| 组 | 用户语言 | 包含 tool | 数量 |
|---|---|---|---:|
| core | 技能与记忆 | `evolution_skills_*`（5）+ `evolution_memory_*`（2） | 7 |
| maintenance | 整理与合并 | `evolution_merge_*`（4）+ `evolution_curation_*`（4） | 8 |
| telemetry | 活动与用量 | `evolution_activity_list` + `evolution_usage_list` | 2 |
| discovery | 发现与扫描 | `evolution_discovery_*`（3） | 3 |

合计 20（`activity.append`、`usage.increment` 的模型 tool 已退出，见 19）。

### 为什么不是 7 组

- 7 个 domain 开关 = 128 种组合，测试/文档/支持不可控；
- 用户无法理解 curation 与 merge 的区别，也不需要分别关；
- 7 组会鼓励“逐域调参”，与单产品默认体验冲突。

### 为什么不是 2 组（核心/其他）

- 不能单独关“扫描会话”（discovery），隐私诉求无法满足；
- 不能单独关“观察/用量”，对在意本地统计的人不够；
- 4 组是覆盖真实意图的最小数量。

## 4. 三档预设 + 高级四组

### 预设（首次安装只看到这一层）

| 预设 | 注册的 tool | 适用 |
|---|---|---|
| `off` | 0 | 只想安装但不让模型看到任何 evolution 工具 |
| `read-only` | 10 个 read tool | 先观察，不让模型写 |
| `core`（默认） | core 组 7 个 | 装完即用：学技能、记东西 |
| `full` | 20 个 | 明确要全部能力 |

### 高级（`custom`）

4 个组开关，只在“自定义”里出现；预设不暴露 4 个布尔。

配置形状：

```jsonc
// 预设
"surface": "core"

// 自定义
"surface": "custom",
"groups": { "core": true, "maintenance": false, "telemetry": true, "discovery": false }
```

- `read-only` 与 `custom` 同时存在时，`read-only` 优先，只注册 read；
- `off` 时不注册任何 tool，但 command、route、client 设置页仍可用；
- 所有模式都不改变 operation/domain/store，只改变 `host/tools.ts` 的注册面。

## 5. 默认为什么是 core 而不是 full

- 安装意图是“自进化”，core 直接交付技能+记忆，零配置可用；
- full 一次暴露 22 个 tool，包含扫描会话的 discovery 和写队列的 maintenance，首次使用认知负担和隐私顾虑都更高；
- 参考项目 hyzyn 明确警告“聚合包权限是并集”，说明 all 形态不能默认把并集全给；
- core 只有 7 个 tool，显著降低首轮 tool 选择和 schema 上下文成本；
- 用户可以一键升 full，不用理解 7 个 domain。

风险：用户可能以为 merge/curation 不存在。设置页必须明确显示“当前：技能与记忆；可升级到全部能力”，并给升级入口。

## 6. UI / 文案

设置页 `自我进化`：

- 顶部一行状态：`当前能力：技能与记忆`；
- 三/四个预设的 radio/list，默认 core；
- 一句说明：`关闭后模型看不到 evolution 工具，但命令和设置页仍可用。`
- “全部能力”下显示权限并集警告：会注册 20 个工具，包含扫描会话与维护队列；
- “自定义”折叠区：4 个组开关，每个一行白话说明 + tool 数量。

不在首屏放 7 个 domain 开关，也不放 per-tool 22 个复选框。

## 7. 配置与代码落点（已实现）

1. `ToolSurface` 增加 `group: 'core'|'maintenance'|'telemetry'|'discovery'`；`access` 已有；
2. `HostPluginConfig.surface` 扩展为 `off|read-only|core|full|custom`；`groups?` 仅 custom 使用；
3. `host/tools.ts` 接收 surface + groups，按“access 优先、group 其次”过滤；过滤是唯一权威，不在 router/runtime 复制；
4. operation/domain/store 不变；
5. client 设置页显示当前模式；修改模式需要平台配置表单或专用 route，属于下一批，不在本设计里偷跑；
6. 测试：4 预设 tool 数（0/10/7/22）、custom 组组合、read-only 优先、off 仍能 command/route、非法 surface fail loud；
7. 文档：README 配置段、15/16 发布说明、UI 截图。

## 8. 暂不做

- workspace/项目级作用域；
- 每 tool 粒度开关（22 个）；
- 自动/后台模式（当前无后台执行）；
- 按 token 动态裁剪；
- 7 domain 开关。

## 9. 验收

- 新装默认 `core`，设置页显示“技能与记忆”，模型 tool 列表 7 个；
- 切 full 后 20 个；read-only 10 个；off 0 个；
- command/route/设置页在四种模式下均可工作；
- 不注册的 tool 不出现在模型上下文，但 operation 仍可由命令/路由调用；
- 旧 family 不必并行，文档警告保留。
