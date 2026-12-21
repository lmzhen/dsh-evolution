# 0.74.0 状态/行为等价矩阵（旧 0.73.0 → 新实现）

规则：每行必须落到**新组件/模型/交互/测试/walkthrough/截图证据**；**禁止写“沿用”结项**。Phase 0 建表（基线=0.73.0 旧 client 行为 + PLAN §7/§12.1b）；Phase 1/2 逐项填证据并关闭；Phase 3 复核。旧 UI 仅作行为对照，实施后删除旧 views/tests。

## 1. 全局/壳

| 旧行为/状态 | 新落点 | 测试/证据 | 状态 |
|---|---|---|---|
| 5 个 slot 注册（workbench/settings section/install scope/view etc，旧 index.ts L207–221） | 新 `index.ts` 同形 slots | 真实宿主挂载截图/平台契约 | 待实现 |
| 10 视图 nav + 待我确认/合并建议角标（>0 显示；0/未知隐藏） | `WorkbenchRoot` nav + badges 条件赋值 | 单测+真机（overview/merge/approval-kinds/empty） | 待实现 |
| landing：pending>0→approval；else merge>0→merge；else overview；未知不决定 | `core/landing.ts#resolveLanding` + Root | 单测+真机首屏 | 待实现 |
| 平台 locale 8 语种、动态切换、无 locale seat 回退 en | `platform/seats.createLanguageReader` + i18n `makeT` | 单测+真机切语言 | 待实现 |
| 平台主题暗色/亮色、用户字体/字号偏好 | token `body[data-ds-dark-theme]`、`--dsh-font-family-*`、`--evo-font-delta` | contrast 单测+真机 10/14/22px/de/ru | 待实现 |
| 窄屏/rail/展开侧栏自适应（ResizeObserver 实际宽度） | Root `compact<860`、Skills `split<720`、`data-narrow` | 1440/1100/1024/980/860/390 walkthrough | 待实现 |
| help 弹层（触发/焦点/Esc/外点/滚动/边缘 clamp） | `workbench/HelpPopover` | walkthrough+390×22×de/ru | 待实现 |
| 全局错误边界/视图崩溃恢复 | `workbench/ViewBoundary` + `ui/ErrorBoundary` | 单测/真机注入 | 待实现 |
| 设置“打开诊断/参数指针”跨面板 | `platform/layout` + `openDiagnostics` | walkthrough activeElement=h1 | 待实现 |
| install scope 行（subject 条件展开） | `workbench/settings/InstallScopeRow.tsx` | 真机/类型 | 待实现 |
| 刷新失败保留旧数据/失败块；空态不显示第二刷新 | `QueryClient`/`PageFrame` 各页 | 纯单测+真机错误注入 | 待实现 |

## 2. 页面状态（§7 / §12.1b）

| 旧状态/能力 | 新落点 | 测试/证据 | 状态 |
|---|---|---|---|
| 总览：首装引导/有数据注意条/稳态安静条/六卡/最近更新/未知或不可用（—+原因）/刷新失败 | `models/overview.ts` + `OverviewPage` | 真实夹具 overview/steady/first-run/不可用/失败 + 单测+截图 | 待实现 |
| 总览注意条只用 count>0、顺序 pending→merge→review→health；待我确认只计 pending 未过期；注意不可用→warn 替代条 | 同上 | 单测 DTO 组合 | 待实现 |
| 技能：列表/搜索/四筛选/分页>20/默认选首/保持选中/空库主区 | `models/skills.ts` + `SkillsPage` | 夹具+单测+截图+walkthrough | 待实现 |
| 技能详情：描述展开/徽标/归档时间/固定取消/归档恢复/让模型更新/正文截断/支持文件缺失/版本 v56,v44/回退待批/diff/技术详情/窄屏返回 | `SkillDetail` + `VersionPanel` | 夹具+单测+walkthrough | 待实现 |
| 记忆：首装空/用户画像/超限/外置/只读/指标/进度/条目/写入记录暂未启用/写法/tech | `models/memory.ts` + `MemoryPage` | 夹具+单测+截图 | 待实现 |
| 复核：停用/空/3 findings/feedback/quality/warnings/未知 code/运行入口 `/evolution review`/最后复核 | `models/review.ts` + `ReviewPage` | 夹具+单测+截图 | 待实现 |
| 审批：正常/stale/expired/notApplicable/actions=[]/override/过期 tab/预览截断/总文件数/分页>15/取消/重暂存/批准/拒绝 | `models/approval.ts` + `ApprovalPage` + `PreviewPanel` | 真实 DTO/fake preview 单测+walkthrough+截图 | 待实现 |
| 合并：待复核/合并待确认/待合并/已忽略/只看已过期/默认队列/卡片（目标+另一方、理由、创建于、进度、暂存到期、正文节选/全文、技术详情）/批准/暂不合并/历史无会话提示/失败/多页/空 | `models/merge.ts` + `MergePage` | 真实 merge 待批/fake 失败/空+单测+截图 | 待实现 |
| 自动整理：暂停/运行/上次结果/计划/生命周期/不再整理/恢复/运行记录最近8/跳过原因/部分失败/首装 deferred/neverChecked/空表无 thead | `models/curator.ts` + `CuratorPage` | 夹具+命令 fake 单测+截图 | 待实现 |
| 维护：报告/clean/noIssuesReason/failed/partial 六态/bounded+over/unreadable+bounded/无报告/健康信号5+8/三回收范围 raw/技术详情/生成/重新检查/交接 | `models/maintenance.ts` + `MaintenancePage` | 域层真实 DTO 六态+单测+截图 | 待实现 |
| 健康：有数据 3 技能/13 信号 5+8/规则汇总 0 命中/暂无标准/受保护/partial/truncated/unreadable/信号不可用/空库 3+10/展开信号/筛选/查看技能 | `models/health.ts` + `HealthPage` | 夹具+单测+截图 | 待实现 |
| 诊断：运行检查 6 行（派生摘要）/环境事实 4 顺序/本机自检 doctor/参数总览 99 行/分组筛选/tech raw/unknown lock/平台版本 unknown/diagnostics entries>0 | `models/diagnostics.ts` + `DiagnosticsPage` | 真实 DTO+单测+截图 | 待实现 |
| 设置：7 卡 44 字段/折叠/展开/开关即时保存/非 switch 保存/恢复默认/已修改/已保存/错误/只读/未生效禁用/旧命名空间/诊断摘要卡 5/0/0/1/刷新/打开诊断/参数总览/安装范围/版本 0.74.0 | `models/params.ts`+`models/settings.ts` + `SettingsPage/Card/Field/DiagnosticsCard/InstallScopeRow` | 44 字段单测+真实保存/恢复/外部冲突/拒绝+截图 | 待实现 |
| 文案：8 语种完整/占位符/无 legacy 旧称/关键目标逐字/未知 key fallback/param-copy 44×8 | `i18n/catalog/*` + `param-copy.ts` | i18n/copy-target 单测+de/ru 截图 | 待实现 |

## 3. 命令/失效行为（旧基线）

| 行为 | 新落点 | 测试/证据 | 状态 |
|---|---|---|---|
| query 单飞、缓存、释放后重进不重复请求、refresh 保留旧数据、失败保留、旧响应丢弃、取消、invalidate observed/unobserved/all-data 含 params | `core/query.ts` | `query.test.ts` 全部不变量 | 待实现 |
| cursor refresh/loadMore 交叉态、失败保留、抢断、retry/retryMore、去重 | `core/cursor.ts` | `cursor.test.ts` | 待实现 |
| commands outcome/skipped/失效/失败策略/handler 异常隔离/卸载不通知 | `core/commands.ts` + `hooks.useCommands` | `commands.test.ts` + 真机 | 待实现 |
| 维护/整理/合并/技能/记忆/审批等 mutation 后失效对应 query | `core/queries.ts` + `invalidateConfig` | 单测+真机操作后重取一致 | 待实现 |
| chat：新会话/追加草稿/复制引导/无 workspace/阻塞/失败不报成功 | `platform/chat.ts` + 空态 CTA | 单测+真机记录/fallback | 待实现 |
| configForms：晚绑定/替换/移除/订阅/保存/恢复/冲突 | `platform/config-forms.ts` + `useConfigForm` | 单测+真机操作 | 待实现 |

## 4. 旧测试/守卫退役

旧 `tests/client/*` 13 文件在 Phase 3 删除/替换（见 `REFACTOR-PLAN §5`）；新测试清单：`core`（query/cursor/commands/landing/format/diff/api/transport/errors）、`platform`（seats/transport/config-forms/chat/layout）、`models-*`、`i18n`、`copy-target`、`contrast`、`design-guard`、`settings-save`、`contract`（新结构/版本）。每行关闭时在证据列填测试名/截图/回执路径。

## 实现期真机记录（0.74.0）

- 10 视图（overview/skills/memory/review/approval/merge/curator/maintenance/health/diagnostics）在 rc.4 真实 host 全部渲染；真机 0 页面错误、0 console error；seeded 14 次 Evolution query 均 HTTP 200、empty 正常空态；`evidence/0.74.0-realhost.json`。
- 关键状态：approval normal→stale（服务端 PROPOSAL_STALE 后本地 override，仅 restage/preview）/expired（仅 reject/cancel）；merge 四队列空态+计数 0 正常；curator 首装（empty home）/已运行（fixture run 1 次、最近运行记录表）；maintenance clean 报告（不显示 incomplete）/当前事实无报告；health empty（13 项检查 3 项+10 未运行）与 ready（11 正常/1 超参考/1 未知）；diagnostics run/doctor/params 三 tab；settings 7 卡/44 字段/诊断卡与打开诊断。
- 证据截图：`evidence/0.74.0-screens/{zh,en,zh-empty,narrow}`；原始 `final-074/`、`captures-fixture-074/`。
