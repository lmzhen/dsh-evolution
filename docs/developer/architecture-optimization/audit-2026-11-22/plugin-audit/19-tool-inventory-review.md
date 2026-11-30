# 22 个 tool 的职责/重叠/退出审查

- 日期：2026-11-30
- 状态：审查结论；已执行 activity.append / usage.increment 的模型 tool 退出（2026-11-30）
- 关联：`18-surface-capability-grouping.md`
- 判据：
  1. 模型是否真的需要它，还是 command/route/内部服务更合适？
  2. 它提供的数据或副作用是否只有本插件才有？
  3. 是否与上游平台/官方插件重叠？
  4. 名称是否真实描述它做的事？
  5. 副作用是否只落在本插件自己的 store/目录？

## 1. 上游重叠面

- 官方 [@deepseek-ai/dsh-tool-skill](https://github.com/deepseek-ai/deepseek-harness) 提供模型侧 `skill` 加载工具，[@deepseek-ai/dsh-skill](https://github.com/deepseek-ai/deepseek-harness) 提供 skill catalog/provider 服务。
- 官方平台有 session/usage 统计（`@deepseek-ai/dsh-session-stats`），没有 memory/merge/curation/activity/discovery 的模型工具。
- 官方没有 skill 写管理工具（create/update/undo）；旧 family 的 `tool-skill-manage` 是本项目要替换的对象，不是上游权威。
- 结论：**真正重叠的只有 skills 的 list/get（catalog/load 语义）**；其余 20 个 tool 没有上游工具级重叠。usage 与平台统计有“用户可见指标”语义重叠，但不是同一数据。

## 2. 逐 tool 判断

| # | tool | 读/写 | 实际作用 | 上游重叠 | 判断 |
|---:|---|---|---|---|---|
| 1 | `evolution_skills_list` | 读 | 列本插件 store 的技能名/描述/版本 | 官方 skill catalog 已向模型展示技能清单 | **暂留 bridge**：不是旧 domain cards；移植 provider+domain cards 后再收窄 |
| 2 | `evolution_skills_get` | 读 | 返回 SkillRecord（manifest/revision），不含正文/usage | 官方 `skill` loader 返回正文 | **暂留管理元数据**；模型侧走官方 loader，若要当 tool 必须改成正文+usage |
| 3 | `evolution_skills_create` | 写 | 创建技能记录/文件 | 无 | **保留** |
| 4 | `evolution_skills_update` | 写 | 更新技能 | 无 | **保留** |
| 5 | `evolution_skills_undo` | 写 | 回退到上一 revision | 无 | **保留**（恢复能力，历史不丢） |
| 6 | `evolution_merge_status` | 读 | 查 merge run 状态 | 无 | **保留** |
| 7 | `evolution_merge_start` | 写 | 记录一次 merge run 开始 | 无 | **保留**（注意：只记录状态，不替代 merge 引擎） |
| 8 | `evolution_merge_queue` | 读 | 查候选队列 | 无 | **保留** |
| 9 | `evolution_merge_report` | 读 | 查 run 报告 | 无 | **保留** |
| 10 | `evolution_curation_list` | 读 | 查待审项 | 无 | **保留** |
| 11 | `evolution_curation_create` | 写 | 创建待审项 | 无 | **保留** |
| 12 | `evolution_curation_decide` | 写 | approve/reject/expire | 无 | **保留** |
| 13 | `evolution_curation_apply` | 写 | 标记已应用 | 无 | **保留**（注意：apply 只改状态） |
| 14 | `evolution_activity_list` | 读 | 查本插件事件日志 | 无工具级重叠 | **保留**（诊断/UI 可用） |
| 15 | `evolution_activity_append` | 写 | 让模型手写一条审计事件 | 无 | **退出模型 tool**：审计事件应由内部/迁移写入，模型手写会伪造历史 |
| 16 | `evolution_memory_list` | 读 | 列 memory 文档 | 无 | **保留** |
| 17 | `evolution_memory_create` | 写 | 创建 memory 文档 | 无 | **保留** |
| 18 | `evolution_usage_increment` | 写 | 让模型给计数器加 delta | 与平台 session stats 语义接近 | **退出模型 tool**：没有内部自动调用者；模型自增计数无意义，数据不可信 |
| 19 | `evolution_usage_list` | 读 | 查计数器 | 与平台统计语义接近 | **随 usage 一起复核**：如果没有真实计数器来源，保留 read 也只是空表 |
| 20 | `evolution_discovery_list` | 读 | 列 discovery session | 无 | **退出模型 tool（暂停）**：当前没有真实扫描器，列表没有生产数据 |
| 21 | `evolution_discovery_start` | 写 | 开始一次 discovery 记录 | 无 | **退出模型 tool（暂停）**：只记录状态，不扫描会话；名称误导 |
| 22 | `evolution_discovery_finish` | 写 | 结束并写候选 | 无 | **退出模型 tool（暂停）**：候选由调用方提供，模型可伪造“发现” |

## 3. 汇总

- **保留 15 个**：skills create/update/undo、merge 4、curation 4、memory 2、activity.list、usage.list。
- **暂留 bridge 2 个**：skills.list、skills.get（移植旧 skill-discovery 后再收窄）。
- **立即退出模型 tool 2 个（已执行）**：activity.append、usage.increment。
- **暂留/收窄 2 个（不是立即删）**：skills.list、skills.get。
- **暂停 3 个**：discovery.list/start/finish（没有真实扫描器，只有状态记录）。

### 为什么 activity.append / usage.increment 必须退出

- 仓库内没有业务调用者：`activity.append` 只被 legacy 导入直接调用；`usage.increment` 除 tool/route 外无调用者。
- 模型手写审计事件/计数会污染数据；审计与用量必须由真实执行路径产生。
- 它们不是“功能”，是 instrumentation；instrumentation 不应暴露为模型工具。
- 保留 operation/service：legacy 导入、未来内部 instrumentation、UI/route 仍可用；只退出模型 tool。

### 为什么 discovery 三件暂停

- `DiscoveryService.start` 只写 `state:'running'`；`finish` 只接收调用方传入的 candidates；**没有任何 session 扫描代码**。
- 工具名 `discovery_start` 会让模型以为它能扫会话；实际是“手工登记一次发现结果”。
- 在真正的扫描器接入前，退出模型 tool，避免假能力和伪造候选；command/route 可保留给宿主编排。

### 为什么 skills.list/get 是“替换”而不是简单删除

- 现在退出会让模型看不到 evolution store 里的技能（store 未接入官方 provider）。
- 正确路径：把 evolution store 注册为 runtime skill provider（公开 `ctx.skills.register`），或 materialize 后由 filesystem provider 暴露；让官方 `skill` 工具成为唯一模型侧技能加载入口。
- 管理写工具（create/update/undo）仍保留，因为官方没有写管理面。

## 4. 与分组的关系

如果在 18 的四组方案上执行退出：

- core 7 → 仍 7（skills list/get 退出后由官方 provider 补回，不占 evolution tool）；
- maintenance 8 → 8；
- telemetry 4 → 2（activity.append、usage.increment 退出）；
- discovery 3 → 0（暂停）。

这会让 telemetry 只剩两个读工具；usage 域是否整体保留，需要单独决定：
- 要么接真实内部 instrumentation（推荐）；
- 要么删除 usage 域/tool，避免空功能。

## 5. 建议顺序

1. 先退出 activity.append、usage.increment 的 **tool surface**；operation/service 保留，测试/命令/route 不受影响；
2. 接官方 skill provider，再退出 skills.list/get 的 tool surface；
3. discovery 三件在真实扫描器出现前不注册为 model tool；
4. 最后决定 usage 域：接 instrumentation 或删除；
5. 每一步都更新分组 tool 数、测试、README/设置页说明。

## 6. 2026-11-30 追问后的修正

### 6.1 “技能多时展示功能域”不是 evolution_skills_list

- 该机制在旧 family 的 `packages/evolution-skill-discovery`：domain cards、catalog trimming、`skill_search`（名称/描述/whenToUse 检索，默认 3 条、上限 20），不是全量列表。
- 新包 `evolution_skills_list` 只是 `context.skills.list()` 的全量数组，没有 domain 投影、没有 token budget、没有 `skill_search`。
- 结论：两者**不是同一个东西**；新包尚未移植旧 skill-discovery 的降噪能力。
- 因此暂不删除 `skills.list/get`：先保留作为 bridge，等移植 provider + domain cards/skill_search 后再决定是否收窄为 command/route/UI。

### 6.2 evolution_skills_get 没有 usage 统计

- 新包 `skills.get` 返回 `SkillRecord`：`schemaVersion/name/description/whenToUse/manifest/revision/updatedAt`；`manifest` 是文件 blob 引用，**没有正文，也没有 usage 次数/质量分**。
- 官方 `skill` loader 返回渲染后的技能正文；所以 `skills.get` 不是官方 loader 的超集，反而对模型更不可用（只给 blob 引用）。
- 旧 family 的 usage 统计在 `skillUsage` sidecar / UI history / `tool-skill-manage` 的 usage 接线里，不是新包这个 get。
- 结论：`skills.get` 不应以“多出 usage”为理由保留；若要保留，只能作为**管理元数据**（command/route/client），模型侧应走官方 loader；若要继续做模型 tool，必须改成返回正文+可选 usage，否则退出。

### 6.3 discovery 三件不是跨会话内容检索

- 旧 `evolution-skill-discovery` 做的是技能 catalog/domain 投影/search，不是跨会话内容检索。
- 新 `DiscoveryService` 的注释写“scan sessions and candidate records”，但实际只有 `start` 写 running、`finish` 接收调用方 candidates、`list` 列 session；**没有读取会话正文、没有检索、没有 view snapshot/domain map**。
- 所以这三个 tool 与被让给上游的“跨会话内容检索”没有关系；它们是未完成的 skill-discovery 状态记录器。
- 结论：如果不补真实扫描器，退出模型 tool；如果要做“技能多时降噪”，应从旧 `evolution-skill-discovery` 移植 domain cards + `skill_search`，而不是保留这三个空壳。

