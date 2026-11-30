# B0 入口清单：模型工具、命令、路由、UI

- 日期：2026-11-30
- 状态：初评完成；剩余 deferred：skill_manage action 分档、维护探针收窄、README/设置页披露
- 目的：把“功能矩阵”从包级推到入口级，避免把“架构更干净”当成删除能力的理由。
- 证据：源码 `ctx.tools.register` / command registry / HOST_ROUTES / client generated routes；详见各包 `src` 与 `tests`。

## 1. 模型工具（7 个名称，5 个 principal + 2 个 review 协议）

| tool | owner | 作用 | 暴露形态 | 上游重叠 | 判断 |
|---|---|---|---|---|---|
| `memory` | `memory` | `MEMORY.md`/`USER.md` 的 add/replace/remove；支持 operations 批量 | all；agent preset；host 不暴露 | 平台没有同名 memory 工具；session/usage 统计不是同一能力 | keep；本插件域 |
| `skill_manage` | `tool-skill-manage` | 13 actions：review/list/create/update/patch/delete/write_file/remove_file/restructure/extract/feedback/pin/unpin；含 usage/quality 审阅文本 | all；agent preset；host 不暴露 | 平台 `skill` loader 只加载正文，不做管理；官方没有写管理面 | keep；这是旧 family 的差异能力，不可按“与 loader 重叠”删除 |
| `skill_search` | `evolution-skill-discovery` | 按 name/description/whenToUse 检索技能摘要；默认 3、上限 20；degraded 有提示 | all；agent preset；host 不暴露 | 平台 catalog 展示全量，官方 loader 按 name 加载；没有搜索工具 | keep；与 catalog/loader 互补，不是重复实现 |
| `maintenance_probe` | `evolution-maintenance` | 只读深挖 maintenance scan 信号：group/cluster、行号、pointer gap、narrow shape、stamp 样本 | all/host 都注册；正常会话可直接调用 | 平台无对应工具；与 maintenance 报告同源 | keep；read-only，但 O(2N) 读，保留 timeout |
| `merge_stage` | `evolution-merge` | write/copy 写目标技能树，有 childId/phase 校验 | **host/all 的 merge 行都会注册**；普通会话执行时拒绝（not-merge-child），仅 merge 子代理执行 | 平台无 merge 引擎/工具 | keep；注册面与执行面要分开描述 |
| `review_done` | `evolution-review` | aux review 的唯一终止调用；提交 ReviewReport | 只在该 review 处于 active 且 PTC review 通道注册时可见 | 平台无对应 review 协议工具 | keep；review-only，不是 every-session tool |
| `review_wait` | `evolution-review` | review 写锁冲突后等待并重读 | 只在该 review 处于 active 且 PTC review 通道注册时可见 | 平台无对应工具 | keep；review-only |

结论：

- 旧 family 的模型工具名称是 **7 个**：5 个 principal（memory/skill_manage/skill_search/maintenance_probe/merge_stage）+ 2 个 review 协议（review_done/review_wait）；
- `merge_stage`、`review_done`、`review_wait` 是 **conditional/gated**，不能按“普通会话可见工具”统计；host 形态也不是“只有 maintenance_probe”；
- 没有哪个可以直接按“平台已有 skill loader”删除：`skill_manage` 是写管理，`skill_search` 是检索，`memory`/`maintenance_probe`/`merge_stage`/review 协议无平台替代；
- 新包 `activity.append`/`usage.increment` 的退出结论在旧 family 不适用——旧 family 不把它们作为模型工具；
- 新包 20 个 tool（22 个 operation）的 surface 分组不迁移；旧 family 用安装形态 + conditional gate 区分工具面。

## 2. 安装形态与工具面

来自 `packages/scripts/bundle-rows.json` 与 `packages/README.md`：

| 形态 | 注册的模型工具面 | 说明 |
|---|---|---|
| `all` | `memory`、`skill_manage`、`skill_search`、`maintenance_probe`；`merge_stage` 行注册但普通会话拒绝执行；review 工具仅在 review active 时可见 | 默认完整安装 |
| `host` | `maintenance_probe`；`merge_stage` 行同样注册但仅在 merge child 执行；review 工具仅在 review active 时可见 | infrastructure，不向普通会话暴露 memory/skill 管理 |
| `agent preset` | `memory`、`skill_manage`、`skill_search`（与 all 的模型行同源） | 不进 bundle，不能与 all 重复挂载 |
| review child | 额外 `review_done`/`review_wait` | 只在 active review + PTC 通道 |
| merge child | 额外 `merge_stage` 执行权 | 只存在于 active merge 子代理 |

规则：

- `all` 与 `host` 是替代安装形态，重复挂载会 triple-mount infra 行并在启动失败；
- `all` 与 agent preset 的模型行也不能重复；
- 因此“all 形态权限并集”的披露应按这三个形态 + conditional gate 分别写，而不是给单个 tool 加全局开关。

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

## 5. UI 面（4 个注册）

| 注册 | 位置 | 用途 | 备注 |
|---|---|---|---|
| Settings section | `evolution-ui` | 参数卡、诊断卡、retrieval 卡 | 8 语言；settings section |
| Sidebar workbench | `evolution-ui` | skill history、workbench | 同一 sidebar 面板；skill history 是其内部 section，不是独立 panel |
| Merge workbench view | `evolution-merge-ui` | pending/retry/skipped | 只读面板 + fallback |
| Health workbench view | `evolution-skill-health` | linter 健康行 | all only |

`evolution-client-kit` 是注册动作/生成物（slots、routes、contracts、states、tokens），不是第 5 个 panel。

## 6. 对之前讨论的落点

- “all 形态借鉴”在本清单里落成：**按 all/host/preset 三种形态披露工具面、互斥安装、固定版本**；不是给旧 family 造新 tool 分组。
- “tool 退役”在本清单里落成：**先审 7 个旧模型工具名称（5 principal + 2 review）是否与平台重叠、是否只在本域、是否名称真实**；目前没有可立即退役项。
- 新包 20 tool（22 operation）结论只保留为“审查判据”和“失败证据”；不得据此删旧 family 能力。

## 7. B0 待评审

- [ ] `skill_manage` 的 13 actions 是否全部应在模型面（review/list 与 create/delete 是否应分档）；
- [x] `maintenance_probe` all/host 都注册是现状；是否收窄另立决策，不在 B0 改；
- [x] `skill_search` 在 `searchEnabled !== false` 时独立注册，`mode:off` 只关 domain cards（`main-entry.ts:145,148`）；
- [ ] `memory` 与平台 session/usage 能力是否存在用户可感重复；
- [ ] 三个安装形态 + merge/review conditional 的模型工具面是否在 README/设置页明确披露。
