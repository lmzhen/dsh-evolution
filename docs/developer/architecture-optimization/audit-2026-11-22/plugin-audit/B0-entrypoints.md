# B0 入口清单：模型工具、命令、路由、UI

- 日期：2026-11-30
- 状态：初稿，待 B0 评审
- 目的：把“功能矩阵”从包级推到入口级，避免把“架构更干净”当成删除能力的理由。
- 证据：源码 `ctx.tools.register` / command registry / HOST_ROUTES / client generated routes；详见各包 `src` 与 `tests`。

## 1. 模型工具（5 个）

| tool | owner | 作用 | 暴露形态 | 上游重叠 | 判断 |
|---|---|---|---|---|---|
| `memory` | `memory` | `MEMORY.md`/`USER.md` 的 add/replace/remove；支持 operations 批量 | all；agent preset；host 不暴露 | 平台没有同名 memory 工具；session/usage 统计不是同一能力 | keep；本插件域 |
| `skill_manage` | `tool-skill-manage` | 13 actions：review/list/create/update/patch/delete/write_file/remove_file/restructure/extract/feedback/pin/unpin；含 usage/quality 审阅文本 | all；agent preset；host 不暴露 | 平台 `skill` loader 只加载正文，不做管理；官方没有写管理面 | keep；这是旧 family 的差异能力，不可按“与 loader 重叠”删除 |
| `skill_search` | `evolution-skill-discovery` | 按 name/description/whenToUse 检索技能摘要；默认 3、上限 20；degraded 有提示 | all；agent preset；host 不暴露 | 平台 catalog 展示全量，官方 loader 按 name 加载；没有搜索工具 | keep；与 catalog/loader 互补，不是重复实现 |
| `maintenance_probe` | `evolution-maintenance` | 只读深挖 maintenance scan 信号：group/cluster、行号、pointer gap、narrow shape、stamp 样本 | all/host 都暴露（host 唯一模型工具） | 平台无对应工具；与 maintenance 报告同源 | keep；read-only，但 O(2N) 读，保留 timeout |
| `merge_stage` | `evolution-merge` | 仅 active merge child 可用；write/copy 写目标技能树，有 childId/phase 校验 | 仅 merge 子代理 | 平台无 merge 引擎/工具 | keep；子代理专用，不进入普通会话 |

结论：

- 旧 family 的模型工具面是 **5 个名称**，不是新包 20 个；
- 没有哪个可以直接按“平台已有 skill loader”删除：`skill_manage` 是写管理，`skill_search` 是检索，`memory`/`maintenance_probe`/`merge_stage` 无平台替代；
- 新包 `activity.append`/`usage.increment` 的退出结论在旧 family 不适用——旧 family 不把它们作为模型工具；
- 新包 22-tool 分组（core/full/read-only/custom）不迁移；旧 family 用安装形态区分工具面。

## 2. 安装形态与工具面

来自 `packages/scripts/bundle-rows.json` 与 `packages/README.md`：

| 形态 | 模型工具面 | 说明 |
|---|---|---|
| `all` | `memory`、`skill_manage`、`skill_search`、`maintenance_probe`；`merge_stage` 只在 merge 子进程 | 默认完整安装 |
| `host` | 只有 `maintenance_probe` | infrastructure，不向普通会话暴露 memory/skill 管理 |
| `agent preset` | `memory`、`skill_manage`、`skill_search`（与 all 的模型行同源） | 不进 bundle，不能与 all 重复挂载 |
| merge child | 额外 `merge_stage` | 只存在于 active merge 子代理 |

规则：

- `all` 与 `host` 是替代安装形态，重复挂载会 triple-mount infra 行并在启动失败；
- `all` 与 agent preset 的模型行也不能重复；
- 因此“all 形态权限并集”的披露应按这三个形态分别写，而不是给单个 tool 加全局开关。

## 3. 命令面

- `/evolution` command：29 条 `CommandDef`（`host-command-defs.ts`），用户文档表覆盖 56 行含变体；
- 主要分组：doctor/pending/approve/reject/release、skill history/undo/restore/pin/unpin/health/refresh/mutations、migrate state/restore/propose、curator 6、maintain 7、learn/review/replay/condense、params、merge scan/pair/status/report/...
- 命令是 family 的读取/控制面，不属于平台官方命令；`/evolution doctor` 是安装形态/降级诊断入口；
- B8 只做输出/fallback 单源，不删除命令。

## 4. 路由面

来自 `evolution-client-kit/src/generated/routes.generated.ts`（由 core `HOST_ROUTES` 生成）：

| surface | 路径数 | 用途 |
|---|---:|---|
| approval | 5 | pending/preview/approve/reject/release |
| skill-history | 7 | skills/versions/diff/body/undo/health/stats |
| skill-health | 1 | rows |
| merge | 7 | view/rows/run/runs/body/history/decision |
| diagnostics | 1 | diagnostics view |

合计 21 条 `/api/dsh-evolution/*` 路径。全部是 family 自己的数据面，与平台官方 API 无重叠；B3/B8 只修 contract/fallback/错误语义。

## 5. UI 面

| 面板 | 位置 | 用途 | 备注 |
|---|---|---|---|
| Settings 参数/诊断 | `evolution-ui` | 参数卡、诊断卡、retrieval 卡 | 8 语言 |
| Skill history | `evolution-ui` | 技能历史/diff/body/undo | 7 条 route |
| Merge | `evolution-merge-ui` | pending/retry/skipped | 只读面板 + fallback |
| Skill health | `evolution-skill-health` | linter 健康行 | all only |
| Sidebar 注册/生成物 | `evolution-client-kit` | 平台 slots/生成 routes | B8 纯函数归位 |

## 6. 对之前讨论的落点

- “all 形态借鉴”在本清单里落成：**按 all/host/preset 三种形态披露工具面、互斥安装、固定版本**；不是给旧 family 造新 tool 分组。
- “tool 退役”在本清单里落成：**先审 5 个旧模型工具是否与平台重叠、是否只在本域、是否名称真实**；目前没有可立即退役项。
- 新包 20-tool 结论只保留为“审查判据”和“失败证据”；不得据此删旧 family 能力。

## 7. B0 待评审

- [ ] `skill_manage` 的 13 actions 是否全部应在模型面（review/list 与 create/delete 是否应分档）；
- [ ] `maintenance_probe` 是否应只在 host 形态（当前 all/host 都有）；
- [ ] `skill_search` 默认是否开启（README 说独立注册、mode off 只关 domain cards；需核对代码）；
- [ ] `memory` 与平台 session/usage 能力是否存在用户可感重复；
- [ ] 三个安装形态的模型工具面是否在 README/设置页明确披露。
