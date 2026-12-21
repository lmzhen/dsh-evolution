# 0.74.0 数据来源与操作映射（真实 DTO / 无假字段）

依据 PLAN §4.2/§8/§12.1；每条 UI 数据必须可追溯到以下真实来源之一：`query(op)` DTO、`command(op)` 真实结果、平台 seat（configForms/workspace/sessions/locale/theme）、纯计算（固定时钟/字素/格式）。禁止 `as unknown` 死字段、编造字段、假数据。缺口处置见 `PHASE0-APPROVALS.md`。

## 1. Query/Command op（经 `ClientApi` → v1 route）

| 领域 | query op / key | DTO/来源 | 用于 |
|---|---|---|---|
| Overview | `overview` (`q.overview`) | 后端 counts/pending/merge/review/health 等真实 view | 六计数/注意条/安静条/首装判定 |
| Overview recent | `history.skills` (`q.historySkills` / overview recent) | name/lastAt/description/versions（取前3） | 最近更新表；不显示 v 号 |
| Skills | `skills.list` (`q.skillsList`) | skills rows（name/description/pinned/archived/...） | 列表/筛选/详情选中/最近更新/健康/复核关联 |
| Skill detail | `skills.detail` (`q.skillDetail(name)`), `skills.versions`, `skills.diff`, `skills.body` | DTO 真实字段；缺失显示 `—` | 详情/版本/diff/support |
| Memory | `memory.view` (`q.memory`) | items/userProfile/tokens/budget/chars/file/history 等真实 DTO | 记忆页 |
| Review | `review.view` (`q.review`) + `q.skillsList` | findings/feedback/quality/warnings/lastRun/enabled | 复核页/健康提醒关联 |
| Approval | `approval.list` (`q.approval`) | rows（ApprovalRow：title/summary/kind/status/expires/plan/operationCount/...），actions 真实 | 审批卡/过期 tab/控制矩阵 |
| Approval preview | `approval.preview`（仅当 controls 含 preview 且非 expired） | 真实 preview DTO / 调用失败降级 | 预览面板/diff 截断/总文件数 |
| Merge | `merge.view` (`q.merge` with queue/expired/page/cursor) | counts/rows/expired；row(stage/confidence/createdAt/expiresAt/bodyA/bodyB...)、summary/rationale 真实 | 合并页/队列/tab/过期/分页 |
| Merge decision | `merge.decision` command | 真实 ok:false/code/会话错误 | 批准/暂不合并/失败提示/历史提示 |
| Merge history | `merge.history` (`q.mergeHistory`) | 真实历史决定（无会话时提示） | 历史面板 |
| Curator | `curator.view` (`q.curator`) | state/lastRunAt/runCount/plan/lifecycle/suppressed/runs 等 | 自动整理页 |
| Maintenance | `maintenance.view` (`q.maintenance`)、`maintenance.run` command、`maintenance.facts` | report/reportFacts/currentFacts/failed/noIssues/noIssuesReason/handoff/reachability | 维护页/报告/信号/技术详情 |
| Health | `health.rows` (`q.health`) + `maintenance.facts`（currentFacts）+ `q.skillsList` | rows/signals/library/dims/scan/rules；`AUTHORING_DESCRIPTION_BAR=60` 共享纯常量 | 健康页/健康空库/维护信号共用 |
| Diagnostics | `diagnostics.view` (`q.diagnostics`), `doctor.view` (`q.doctor`), `params.view` (`q.params`) | rows/commands/routes/services/diagnostics/host/lock/home/dirty/migration/capabilities/params 99 行 | 诊断三 tabs/技术详情 |
| Params/Config | `configForms` seat（平台） + `params` 模型/`PARAM_CARDS`/`PARAM_COPY` | 7 行 44 字段真实字段定义；configForms 当前值/覆写/默认/未生效 | 设置卡/参数总览/安装范围 |
| Doctor | `doctor.view` | 真实 doctor 输出 | 本机自检 |
| Mutations | 各命令（skills pin/archive/restore/history.undo, approval approve/reject/cancel/restage, merge decision, curator run, maintenance run, configForms mutate/unset, chat startNewSession） | 真实 envelope；成功/失败/拒绝/过期/跳过 | 动作/通知/失效/重取 |

## 2. 平台 seats / 纯计算

| 来源 | 用途 | 备注 |
|---|---|---|
| `slots` seat | 注册 workbench/settings/install scope 等 slot | 旧 index.ts L207–221 同形；不新增依赖 |
| `locale` seat | 当前语言、切换订阅；`normalizeLang` 8 语种 | 无 seat 回退 en；i18n 纯 |
| `configForms` seat | 设置表单读写/订阅/晚绑定 | `ConfigFormSnapshotLike` 来自 `platform/context.ts`；不传显式旧 revision（`saveField`/`resetField`） |
| `sessions`/`uiWorkspace` seat | 新会话/追加草稿/工作区预检 | `whenDraftExists:'append'`/keep；无 workspace→`no-workspace`；失败不报成功 |
| `evolutionClientTransport`/`evolutionTransport` | transport 协商 | 仅 `transport-browser.ts` 读 fetch/`__DSH_TRANSPORT__` |
| `layout.selectPanel` | 设置→诊断跨面板 | 可选 port；失败卡内提示 |
| 平台 DOM/theme | `body[data-ds-dark-theme]`、`--dsh-font-family-*`、`--dsh-content-font-delta`、`--dsw-alias-*` | 暗色/字体/字号；不写 `:root` |
| 固定时钟/时区 | 夹具与格式化：`Asia/Shanghai`、`formatDateTime/formatDate/timeAgo` | 不写死假时间；真实时间由 DTO 提供，夹具冻结时钟 |
| 纯计算 | `graphemeParts/graphemeCount`（字素截断 51/字数）、`displayBodyText`（去 frontmatter+一个前导空行）、`stableStringify`、`lineDiff`、`mergeTitle/mergeSides`、`approvalPresentation`、`parseSkillPlanTitle`、`parseApprovalMergeRow`、`parseMemoryRaw`、`noIssuesOf` 等 | 纯 TS 单测；不引 yaml；不造字段 |

## 3. 不产出/不使用（死字段/缺口）

- 审批“风险”：旧 UI `as unknown` 死读，0.73.0 DTO/contract 无字段 → **不显示、不写进 API 承诺**；未来契约补齐再显示真实值。
- 审批来源/影响范围/一直保留：无 DTO → 不显示。
- `ReviewViewPayload.running`：无 DTO → 不造“运行中”状态（G-REVIEW-RUNNING）。
- 健康行 `description_chars`：来自 library over + `q.skillsList.description` 的 `graphemeCount` + `AUTHORING_DESCRIPTION_BAR=60`，不读旧报告/不依赖 generatedAt；缺失数字降级不编。
- 维护报告区只用 `report.report.facts`（冻结时点）；顶部“当前事实已重新检查”提示由 `factsSignature` 判定（排除 rev/reachability/generatedAt/readAt）。
- Overview 待我确认只计 `pending` 且未过期（stale/expired 不计入）；最近更新不显示 v 号；不放虚假活动字段。
- 设置仅 7 卡 44 字段（review8+memory7+curator12+skill-authoring10+approval3+maintenance1+merge3）；不捏造隐藏字段。
- 所有原始键/值/技术细节可折叠保留；主界面用白话映射（§8/§12.2）。

## 4. 验收追溯

每个图/状态在 `STATE-FIXTURE-MATRIX.md` 记录：seed/home、真实操作序列、实际 DTO 摘录（`evidence/0.74.0-capture.json`）、截图路径、图差登记（`COPY-MATRIX.md`）；任何新发现字段先核对 `shared/contract.ts`/后端 `routes.ts`，不得凭 JSX 猜。
