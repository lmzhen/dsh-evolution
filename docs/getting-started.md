# 入门

## 1. 运行条件与两种形态

| 项 | 要求 |
|---|---|
| DSH 平台 | `0.3.0-rc.5`（`engines.dsh` 固定为 rc.5；平台契约门禁按 rc.5 校验） |
| Node | 清单声明 `^24.22.3 \|\| >=26.13.1`（与 DSH 0.3.0-rc.5 的 engines 对齐）；测试在 Node 24.22.3 与 26.13.1 上运行，二者均在范围内；真机仍按 G5 验证 |
| 存储 | 宿主提供 `node:sqlite`（`DatabaseSync`）；1.0 不提供第二套存储回退 |

一个 profile 只能选一种安装形态：

| 形态 | 包 | 行 | 实际效果 |
|---|---|---|---|
| all | `@lmzhen/dsh-evolution-all` | 12 | 记忆/技能工具、搜索、工作台与设置页、全部后台能力 |
| host | `@lmzhen/dsh-evolution-host` | 8 | 保留记忆/技能内容与后台整理、合并、维护；不注册模型工具（`memory` 行 `modelTool=false`，无 `skill_manage`/`skill_search`），无平台 `skill` 目录，无 UI，不加载客户端 |

两种形态互斥。host 不注册模型工具；`merge_stage` 与 `maintenance_probe` 已按 DCR-12 退役，不再在 all/host 注册。

## 2. 安装

### 2.1 当前可验证的方式：本地 tarball

npm `latest` 当前仍是 `@lmzhen/dsh-evolution-all` / `-host` 的 **0.77.0**（DSH `0.3.0-rc.4` 用户请固定 `0.77.0`）；本工作树的 **0.79.0** 已发布到 npm `next`，适配 DSH `0.3.0-rc.5`：rc5 用户安装 `@lmzhen/dsh-evolution-all@0.78.0`（或 `@next`）。以下是当前工作树从源码本地构建与安装的流程：

```powershell
# 1) 准备干净 rc.5 overlay（把 1.0 包与脚本复制进平台源码树，并注入 family 别名）
node packages/scripts/ci-overlay.mjs --upstream <upstream-checkout>
# 2) 在 overlay 根安装依赖（yaml、minisearch、平台 cohort）
pnpm install
# 3) 构建三包：gen → tsc -b → tsdown → 客户端 bundle
node <overlay>/packages/evolution/scripts/build-lib.mjs --root <overlay>
# 4) 生成三份 tarball（审计 payload/exports/行数/scope）
node <overlay>/packages/evolution/scripts/prepare-release.mjs --scope @lmzhen --version 0.79.0 --root <overlay>
```

`prepare-release` 在 `packages/evolution/dist/` 下产出 `evolution`、`evolution-all`、`evolution-host` 三份 `.tgz` 与 `manifest.json`、`publish-order.json`，同时把包名、依赖、patch 行名、`engines.dsh` 改写成发布形态。

在隔离的 `DSH_HOME` / profile 中安装（用 `--dump-config` 核对行合成）：

```powershell
# 隔离环境；不要指向真实 home
$env:DSH_HOME = "<fresh-home>"
dsh plugin --profile <profile> add file:<path>/lmzhen-dsh-evolution-0.79.0.tgz
dsh plugin --profile <profile> add file:<path>/lmzhen-dsh-evolution-all-0.79.0.tgz
dsh plugin --profile <profile> --dump-config
```

本地候选与发布后实测：all 合成 12 行（含 1 个 bare 包根 UI 行），host 合成 8 行（0 个 bare 根）；0.79.0 在 0.78.0 基础上新增模型白名单模式，已用 rc5 tag 源码重建（tag 前 lab 干净安装用本地 tarball + 本地 registry 代理，无豁免；installed runtime 与最终 tarball 字节一致），发布后 **registry fresh** 全新 home 从公共 npm 安装 all@0.78.0 / host@0.78.0 exit 0、平台依赖 `dsh-atomic-write`/`dsh-error` 0.3.0-rc.5、`--dump-config` 1452/1435 行与 rc.4 fresh 逐行一致（12/8 行）；空 Vault 首开技能库显示空态无读取错误；clean Vault（不复制 `-shm`/`-wal`）改动预览/技能详情 29/29 Chrome 验收通过、0 console error、longtask max 77ms；host 形态启动 HTTP 200。证据见 `audits/0.78.0/` 与 [developer/release-runbook.md](developer/release-runbook.md) 0.78.0 节。

### 2.2 发布之后

npm `latest` 当前仍是 **0.77.0**（DSH `0.3.0-rc.4` 用户固定 `0.77.0`）；**0.79.0（DSH `0.3.0-rc.5`，新增模型白名单模式）已发布到 npm `next`**（2026-12-26；GitHub Actions run 51827905048，三包 `next=0.79.0`，registry fresh 验收见 `audits/0.79.0/RELEASE-EVIDENCE.md`）：rc5 用户在目标 profile 安装 `@lmzhen/dsh-evolution-all@0.78.0` 或 `@lmzhen/dsh-evolution-host@0.78.0`（或 `@next`），重启宿主；不要把 rc5 的 `@latest` 安装当作 0.78.0（latest 仍是 rc.4 线）。0.78.0 已在全新 registry home 完成 all/host 无豁免安装（12/8 行）、空 Vault 首开技能库、clean Vault 29/29 真机验收与 host 启动验证；详见 release-runbook 0.78.0 节与 `audits/0.78.0/RELEASE-EVIDENCE.md`。

### 2.3 从旧 1.0 home 迁移到 E2 Vault

如果 `<DSH_HOME>/evolution/` 下是旧 1.0 `home.db` 数据，E2 启动前必须先停宿主并用独立 `evolve-migrate plan|stage|verify|switch` 迁移；E2 运行时不会读取旧 `home.db`，也不会自动搬运。0.69 旧迁移管线与旧 `migrate home` CLI 已按 DCR-21 删除。

```powershell
# 1) 停掉旧宿主
# 2) 只读预检
evolve-migrate plan --source <old-evolution-dir>
# 3) 根外备份 + 建立 E2 staging
evolve-migrate stage --source <old-evolution-dir> --staging-root <dir> --backup-root <dir>
# 4) 校验 staging
evolve-migrate verify --root <staging-root>
# 5) 原子切换并写 receipt
evolve-migrate switch --source <old-evolution-dir> --staging-root <dir> --backup-root <dir> --legacy-root <dir> --receipt <file>
# 6) 需要时回滚
evolve-migrate rollback --receipt <file>
```

- `plan` 只读；`stage` 后源 home 仍保持不变，`switch` 才移动 source/替换 active root。
- 失败保留 source、staging 与 backup；不要手工删除 staging/backup。
- 完整说明、命令输出与回滚边界见 [migration.md](migration.md)。

## 3. 第一次使用

### 3.1 看状态

```text
/evolution doctor
/evolution params --group review
```

`doctor` 会打印诊断 facts/runtime、home 计数（rev、skills、pending、runs、dirty）、服务状态（`available`/`unavailable`/`absent`）与最近诊断。`lock` 和 `host` 两项当前诚实显示 `unknown`（公开 API 不暴露锁诊断和宿主版本）。doctor 不能代替一次真实的写入验证。

### 3.2 写一条记忆

直接对 Agent 说：

> 记住：这个项目用 pnpm，测试先跑 `pnpm test`，不要直接提交 dist。

Agent 通过 `memory` 工具写入；默认审批关闭，写入立即生效。返回里带 `entries`（按 `entryPreviewChars`，默认 200 字符截断）、`chars`/`limit` 或 `tokens`/`tokenLimit`。看不到记忆内容时用 `memory.view` 查询：`/evolution` 没有 memory 命令，工作台或 `/api/evolution/v1/query` 的 `memory.view` 是读入口。

写入后确认：`/evolution doctor` 的 home 计数或工作台“数据/记忆”视图；新会话的自动注入已接 systemPrompt 的 `evolution-memory` section（order 700，见 [features.md](features.md#记忆)）：`memory.files.enabled=false` 或无 systemPrompt 端口时不注册，渲染异常降级为空串；只有规范未过滤内容才记录 `memory.inject` 证据。

### 3.3 创建并回退一个技能

让 Agent 创建一个项目技能，例如：

> 把“发布前必须本地跑 gate”写成技能，名字叫 release-gate。

查看历史与健康：

```text
/evolution skill history release-gate
/evolution skills health
```

回退正文：

```text
/evolution skill undo release-gate
```

普通 `skill undo` 只回退 `SKILL.md` 正文，不恢复支撑文件；`--unit <id>` 按事务单元回退；`--to v<N>` 指定版本，与 `--unit` 互斥。恢复归档技能用 `/evolution skill restore <name>`。没有整树快照恢复入口（`/evolution restore` 已按 DCR-12 退役），恢复靠逐事务 undo/restore 与 `history`。

### 3.4 打开审批

默认 `evolution-approval.enabled=false`（直接写）。打开后，可暂存的 memory/skill 写入（含 `/graph` 写入）进入待批队列，`curator` 的归档/整理和 `merge` 的 `mergeApproval` 不走这道审批：

```text
/evolution pending
/evolution approve <id>
/evolution reject <id>
```

`evolution-approval.pendingTtlMs` 默认为 0（永不过期）；配置非零后超时按拒绝关闭且不执行。

### 3.5 工作台与设置

- all 形态在 Web/桌面 GUI 提供工作台入口（10 个视图：技能列表与详情、记忆、审批、合并、整理、维护、复核、健康、诊断、设置/总览）；host 不加载客户端。
- 设置页把旧的 8 张命名空间卡合并为 7 张行卡（approval、merge、skill-authoring、curator、maintenance、review、memory），共 44 个 E3 字段；写入走平台 `configForms`，`/evolution params` 只读。
- 当前状态：客户端通过严格 TypeScript、纯逻辑测试、Chrome 真机验收与 `lib/client.js` 包络冒烟；真实浏览器/宿主 UI、`configForms` 实写与 locale 注册已在 0.72.2–0.77.0 的隔离 rc.4 宿主验收；0.78.0 在 rc.5 registry fresh + clean Vault 宿主完成改动预览/技能详情 29/29 验收（0 读取失败、0 console error）；**设置页/configForms 的 rc.5 专项验收未在 0.78.0 重跑**（rc.4 结论保留）。
- 客户端不直接 `fetch`：`client/index.ts` 通过唯一浏览器适配器 `client/transport-browser.ts`（优先 `window.__DSH_TRANSPORT__.fetch`，回退 `globalThis.fetch`）提供 `evolutionClientTransport` seat；没有 fetch 载体时不提供 seat，工作台/设置页请求返回已本地化、可重试的 `TRANSPORT_UNAVAILABLE`，而不是空列表或假错误。真实宿主/browser UI 仍待独立真机验收。

## 4. host 与 all 怎么选

| 需要 | 选 |
|---|---|
| 模型侧直接读写记忆、创建/修补技能、搜索技能 | all |
| 工作台、设置页、诊断页 | all |
| 只保留技能/记忆内容，后台整理/合并/维护，不给模型写工具 | host |
| 同一 profile 不要混装两种形态 | — |

host 中 `/evolution` 命令仍注册 25 项；但依赖模型工具或 UI 的操作会返回明确错误或空结果（例如 `skill_manage` 不存在、`skills.health` 走运行时健康服务仍可用、`/graph` 仍可用）。不要把 host 当作“禁用模型工具但保留全部功能”的形态。

## 5. 首次使用验证清单

建议按下面顺序确认安装与读写链（1.0 已在隔离 rc.4 宿主做过真实界面验收；0.78.0 在 rc.5 registry fresh 宿主完成空 Vault 首开技能库与 clean Vault 改动预览 29/29，其余链路以安装后自检命令与发布记录为准）：

1. 安装后重启宿主，`/evolution` 出现在命令列表；`/evolution` 无参数打印 25 项帮助。
2. `/evolution doctor`：`services` 中 `evolution`/`evolutionMemory`/`evolutionSkills` 等实际挂载行为 `available`；`dirty=0`；`migration.state=active`（全新空 home 也应为 active 或空状态，按实际输出核对）；`lock`/`host` 显示 `unknown` 属预期。
3. `/evolution params`：99 条；`/evolution params --group review` 能按组过滤；`source` 能区分 `default` 与 `row`；改一个 E3 字段（如 `reviewSkillInterval`）后来源变为 `row`（可在工作台/设置页实写，或用部署配置写入后重启核对）。
4. 记忆：让 Agent 记住一条事实 → 返回 `OK` 且 `entries` 包含该条（按 200 字符预览）→ `memory.view` 读到同一条；再写一条会超预算的内容，确认返回 `BUDGET_EXCEEDED` 而不是静默截断。
5. 技能：让 Agent 创建 `release-gate` → `/evolution skill history release-gate` 出现 `create` 版本 → 让 Agent 通过平台 `skill` 工具加载 `release-gate`（加载后 `/evolution skills health`/`skills.detail` 可见 usage）→ 修改后 `/evolution skill undo release-gate` 回到上一版。
6. 审批：打开 `evolution-approval.enabled`（部署配置/设置页）→ 再让 Agent 写一条记忆 → 返回 `pending`/`pending_id` → `/evolution pending --detail` 可见 → `/evolution approve <id>` 后写入生效；再试 `/evolution reject <id>` 不生效。
7. 维护与整理：`/evolution maintain --facts` 有报告；`/evolution curator status` 返回暂停/计数状态；`/evolution curator run` 返回一次整理结果，`/evolution curator report` 可读。
8. 工作台与设置页（待真机验证）：打开技能整理入口，确认 10 个视图可加载、待批/预览/重试/空态正常；在设置页改一个字段并保存，`/evolution params` 的 `source`/`value` 随之变化。
9. 重启宿主后再查：数据仍在（E2 Vault `state.db` 唯一权威）、`/evolution doctor` 计数不减；关掉宿主后 home 锁可被下次启动正常获取。

如果第 4/5 步就失败，先看 `/evolution doctor` 的 `services` 与诊断；如果 `READ_REQUIRED`/`STALE` 出现，确认是否通过 `skill`/`/name` 真正读过技能；如果命令输出 `NOT_IMPLEMENTED`，对照 [features.md](features.md#能力边界与明确结果) 判断是不是当前未接或受限的能力。

### 部署字段与 E3 字段怎么改

- **部署字段**（`skills.root`、`memory.root`、`memory.modelTool`、`skills.catalog.enabled`、`review.analyzers.*.enabled`、`evolution-approval.enabled` 等 `applies=none` 的项）：写在 profile 的 Cordis 行配置/`cordis.patch.yml`（键路径规则见 [configuration.md](configuration.md#键路径规则)），重启后生效。例如把 `skills.root` 指到 `<DSH_HOME>/evolution/skills`、把 `review.analyzers.threat.enabled` 设为 `false`、或在 `approval` 行把 `enabled: true`。改前确认键确实在运行时被读取（`review.threat.*` 两条目录名不是运行时读取名）。
- **E3 字段**（44 个，`applies=live`）：在设置页/`configForms` 的用户层写入，在线生效；不写行配置默认值。`/evolution params` 可核对当前 `value` 与 `source`。
- **安装形态字段**（`memory.modelTool`、`skills.catalog.enabled`）：由 bundle 的 per-install 默认生成（all=true，host=false）；用户显式覆盖会改变形态语义，host 上把 `catalog.enabled` 打开会让平台 `skill` 看到家族技能，通常不要这么做。
- 改完重启后，用 `/evolution doctor` 与 `/evolution params` 确认实际读取值；配置文件与 Vault `state.db` 不要同时手改。

## 6. 常见问题

**`/evolution` 完全不存在。** 先检查 profile 是否装了 bundle、是否重启宿主；`/evolution` 未注册时不要再用 doctor 排查。`runtime` 行因根解析失败（`HOME_ROOT_UNRESOLVED`）会启动失败并记录诊断，先看宿主日志和 `skills.root`/`memory.root` 配置。

**启动报 `HOME_NOT_MIGRATED` / `MIGRATION_REQUIRED`。** 旧 home 尚未迁移，或迁移未完成。停宿主后运行 `evolve-migrate plan --source <old-evolution-dir>` 查看状态；检查 staging/backup/receipt 后按 [migration.md](migration.md) 继续或回滚。

**`HOME_BUSY`。** 有另一个进程持有 `home.lock`，或旧 runtime 仍存活。不要手工删除他人的锁文件；确认旧进程退出后重试。

**写操作返回 `READ_REQUIRED` / `STALE`。** 模型没有读到当前版本（或读到后被外部改动）。先读取技能/文件再写；`/evolution skills refresh` 可显式同步外部改动。

**为什么 `/evolution learn`、`review`、`offload`、`condense` 有时报 `NOT_IMPLEMENTED`？** 这些入口均已接线；缺少 live agent/session 时返回 `SESSION_REQUIRED`/`NEEDS_LIVE_SESSION`，`condense`/`offload` 缺平台 llm 或子代理端口时返回 typed `NOT_IMPLEMENTED`；详见 [features.md](features.md#能力边界与明确结果)。

**为什么自动复盘和 curator 自动整理没有运行？** 自动复核 turnEnd→inject/aux、curator 自动 tick 与平台 llm 提名已接线，但需满足 `review.reviewEnabled`/`reviewMode`、`curator.enabled`/`autoStart` 等配置及平台端口；无端口时返回明确 typed 说明。见 [features.md](features.md#复核与反馈)。

**`/evolution pending` 为空但模型说“已提交待审批”？** 检查是否开了 `evolution-approval.enabled`，或写入来自 curator/merge 的独立通道；`evolution-approval.stageForeground=true` 时前台写入才进入普通待批。

**数据在哪？** 权威是 E2 Vault `<DSH_HOME>/evolution/state.db`；技能物化在 `<DSH_HOME>/evolution/skills/`，记忆物化默认在 `<DSH_HOME>/memories/`。不要在宿主运行时直接改 `state.db`；外部改技能/记忆文件会被 reconcile 导入或保护隔离。备份与恢复见 [security-and-operations.md](security-and-operations.md)。

**升级后旧 `/api/dsh-evolution/*` 调用还能用吗？** 不能。1.0 只注册两条 exact 路由 `POST /api/evolution/v1/query` 与 `POST /api/evolution/v1/command`；旧 20 条路由的逐条映射见 [commands.md](commands.md#旧路由映射)。
