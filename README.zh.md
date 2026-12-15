# dsh-evolution

## 这个插件是用来做什么的？

本插件以 skill 的自动化生成和全生命周期管理为主要目标，服务于个性化能力沉淀。它是一个面向任务的插件：让模型在真实工作中逐步形成并维护适合用户环境、偏好和流程的专用技能，从而提高对这些任务的适配程度。

这里的全生命周期包括技能的创建、发现、使用、复盘修补、结构调整、合并、归档与恢复。这些能力按需组合，不要求每个技能都经过同一条固定流程。插件还提供有预算限制的记忆模块，用来保存跨会话的项目事实和用户偏好。

插件不改变模型本身，也不提供托管模型服务。需要语义判断的工作由 DSH 已配置的模型完成；写入、整理和恢复则受当前代码中的门禁、快照、历史与审批机制约束。

## 什么是 skill？

skill 是封装任务流程的模块：一个 `SKILL.md` 正文，加上可选的脚本、模板和参考文件；模型按名称和简介发现它，再通过原生 `skill` 工具加载。

## 为什么做这个插件？

通用模型能力越强，通用手册的价值越低；但只对某个用户或项目成立的流程仍需要维护。本插件自动化其中机械的部分，并把写入限制在可检查、可恢复的范围内。

## 本插件提供了哪些能力？

以下能力都已有对应的代码入口。它们的触发条件不同，不能理解为每项任务都会经过全部环节。

| 功能 | 当前行为与默认条件 |
|---|---|
| 技能生成与更新 | Agent 可通过 `skill_manage` 创建和修补技能。默认复盘按 10 次加权工具调用的间隔，在满足 cadence 实质信号后的完成边界提示模型生成或更新技能，不保证每次复盘都产生新技能 |
| 技能目录与检索 | 默认发布完整技能目录，模型通过原生 `skill` 工具加载；`skill_search` 提供本地检索，discovery 的域卡和目录裁剪默认关闭 |
| 技能库整理 | curator 默认按时间间隔和空闲条件执行确定性整理，标记过时技能并归档；LLM 合并提名需单独启用 |
| 技能合并 | 通过 `/evolution merge scan` 或 `pair` 发起。scan 需要本地 potion 模型，缺少 LLM 时可回退 stub；普通 pair 不需要 potion，但 round1/authoring 需要子会话模型。发起后默认自动批准，`mergeApproval` 可改为人工批准 |
| 记忆 | `all` 会话提供。项目记忆和用户画像默认按估算 token 计：800、500；估算取字节数与码点数的保守值，不按语言设阈值。达到上限后拒绝新增，不静默截断；旧 `memoryChars` / `userChars` 仍可显式覆盖 |
| 写入审批与恢复 | 普通写入审批默认关闭，开启后可暂存记忆和技能写入；curator 与 merge 使用各自控制。技能历史、正文撤销、单元撤销和归档恢复的适用范围不同，执行期失败不承诺都能完整回退 |
| 诊断与界面 | 提供 `/evolution doctor`、整理报告、技能健康和知识图；`all` 在 Web/桌面 GUI 提供进化工作台（技能/数据总览/待我确认/合并建议）和诊断卡，健康能力默认关闭 |

各项功能的触发条件、失败行为和限制见 [功能说明](docs/features.md)。

## 安装

环境要求、两种安装形态和升级步骤见 [INSTALL.md](INSTALL.md)。默认安装完整形态：

```bash
dsh plugin --profile web add @lmzhen/dsh-evolution-all
# 重启 DSH，然后在会话中执行：
/evolution doctor
```

桌面 GUI 将 `--profile web` 改为 `--profile desktop`。安装后可让 Agent 记住一条项目事实，再开新会话确认记忆已注入；`doctor` 用于检查安装形态和服务状态，不能替代实际读写验证。

profile 只直接依赖 `@lmzhen/dsh-evolution-all`，不要把家族子包逐个加进依赖。`all` 会把子包锁到自己的精确版本，平台点一次更新就能整族升级；直接依赖子包会留在旧版，出现版本卡是新的、界面还是旧的。已经是这种混合安装的 profile，按 [INSTALL.md](INSTALL.md#修复旧的混合安装) 做一次修复。

完整源码布局的安装结果为 20 个包；发布清单共 20 个包，agent preset 单独计算。0.48 只保留 `all`/`host` 两种安装形态；旧的 one-click preset 和分层预设安装已移除，模式仅保留一个版本的卸载入口。

## 安装形态

| 形态 | 适用场景 | 能力与界面 |
|---|---|---|
| `all` | 默认完整使用 | 所有会话提供记忆和技能工具；Web/桌面 GUI 提供进化工作台与诊断卡 |
| `host` | 不授予模型记忆/技能写入工具 | 保留显式合并、后台整理、手动维护和诊断；自动复盘与用量统计不生效，无进化工作台和诊断卡 |

同一 profile 只能使用一种形态。精确的会话影响见 [packages/INSTALL.md](packages/INSTALL.md)，安装命令见 [INSTALL.md](INSTALL.md)。

## 常用命令

| 命令 | 用途 |
|---|---|
| `/evolution doctor` | 检查安装形态、版本和服务状态 |
| `/evolution pending` | 查看等待审批的普通写入 |
| `/evolution skill history <name>` | 查看技能正文和支撑文件的历史 |
| `/evolution skill undo <name>` | 回退技能正文；不恢复支撑文件 |
| `/evolution condense <name>` | 用治理子智能体逐章节压缩正文 |
| `/evolution curator status` | 查看自动整理状态 |
| `/evolution merge status <runId>` | 查看已发起的合并运行 |
| `/graph` | 浏览或编辑技能与记忆图 |

完整命令说明见 [docs/commands.md](docs/commands.md)，常用配置见 [docs/configuration.md](docs/configuration.md)。

## 数据与安全

- 默认装配的插件数据保存在 `$DSH_HOME`，不依赖家族托管服务。备份与恢复范围见 [运维指南](docs/operations.md)。家族技能位于 `$DSH_HOME/evolution/skills`，平台原生技能仍在 `$DSH_HOME/skills`；0.68.0 首次启动会把可证明归属家族的技能一次性迁移到新根，原生技能留在原处。
- 受控的记忆/技能模型写工具会扫描调用参数，相应写路径执行结构检查和策略保护；审批是可选的附加控制，不替代这些检查，也不覆盖整理器和 merge 的内部写入。
- 技能删除采用归档。正文历史记录失败不会阻断原写入，因此撤销前应确认可用版本；支撑文件不随正文撤销回退。整理前快照可恢复，合并保留运行记录和撤销依据。
- 本地保存不等于内容不外发：复盘、LLM 整理和 discovery 域生成会把相应任务或技能内容发送给所配置的模型提供方；后台复盘使用冻结的父前缀，不向子会话复制会话事件。
- API key 由 DSH 的模型与凭据配置管理，不应写入技能、记忆或插件配置。详见 [模型与 API key](docs/api-keys.md)。

## 兼容性

| 项目 | 当前要求 |
|---|---|
| 目标平台线 | **`0.3.0-rc.2`** |
| 发布依赖窗口 | `0.3.0-rc.2` |
| 家族版本 | `0.69.1` |
| Node | `^24.22.3` 或 `>=26.13.1` |
| Web/桌面客户端 | React 19（`^19.0.0`） |

0.69.x 只声明 DSH `0.3.0-rc.2` 的精确 cohort；仍在 0.2.2 平台的用户请继续使用 0.67.x，`0.3.0-rc.1` 用户使用 0.68.0。0.69.1 重写插件详情里各组件的介绍，并补齐合并后各行的语言包导出；平台线、种子与验证结论沿用 0.69.0。0.69.0 是 `0.3.0-rc.2` 兼容发布：升级平台线并补齐 `cua-mcp` profile 种子，在真实 `0.3.0-rc.2` web 宿主上复验。`0.3.0-rc.2` 还把 Computer Use 从可选 bundle 提升为内置行（`web-app/cua.patch.yml`、旧 profile 迁移）并新增独立的 `cua-mcp` profile 模板；家族不声明这些 CUA 行，只镜像新种子与重建后的能力图（见 `docs/developer/architecture-optimization/platform-upgrade-0.3.0-rc.2/03-rc2-平台变化核查.md`）。安装与升级顺序见 [INSTALL.md](INSTALL.md)。

## 文档

- [入门](docs/getting-started.md)：安装、首次记忆写入和首次技能操作。
- [功能说明](docs/features.md)：实际能力、默认条件和限制。
- [命令](docs/commands.md)：日常、整理、合并与维护命令。
- [配置](docs/configuration.md)：审批、预算、频率和模型相关设置。
- [模型与 API key](docs/api-keys.md)：模型依赖和凭据配置。
- [运维](docs/operations.md)：备份、升级、卸载和检查。
- [排障](docs/troubleshooting.md)：按症状定位问题。
- 维护者参考：[包清单与事实源](packages/README.md)、[开发文档](docs/developer/development.md)。
