# WP6 UI-02 验收：维护报告只信任显式 noIssues=true，不完整审计保留 noIssues=false/原因，不显示“没有问题”

- 日期：2026-12-20；状态：**UI-02 完成（adapter 回归 + view 代码路径；无 DOM 挂载测试）**
- 根因：adapters.reportView 写 `noIssues = inner.noIssues === true || (findings 无 over && failed 为空)`，把服务端截断审计明确返回 noIssues:false（findings/failed 为空）重算成 true；view ReportCard 又用 `report.noIssues || issues === 0` 二次覆盖，显示 maintenance.report.noIssues 成功。
- 修改：
  - `src/client/adapters.ts`：
    - MaintenanceReportView 增加 `noIssuesReason?: string`
    - reportView：`noIssues = inner.noIssues === true`（仅显式 true；缺失/false 都不得推导 true）；读取 inner.noIssuesReason 并保留；findings/failed 仍解析但不参与 noIssues 正向推导
  - `src/client/views/maintenance.ts` ReportCard：
    - report.noIssues===true → 原 evo-ok-line maintenance.report.noIssues
    - 否则 issues===0 → 显示已有本地化 warning `maintenance.reachability.partial`（读数未全测/结果不完整），有 noIssuesReason 时并列显示原始原因；绝不显示“没有问题”
    - 否则维持原 issues 区块（failed 列表 + over findings 表）
  - 测试 `tests/client/adapters.test.ts` 新增 UI-02：
    - 真实形状 wrapped report：noIssues:false + noIssuesReason='a bounded read hit its limit; the audit is partial'，findings/failed 空 → normalizeMaintenance 后 report.noIssues===false 且 reason 原样保留
    - 缺 noIssues 字段（findings/failed 空）→ noIssues===false（未知不当健康）
- 验证：client tests **79/79 pass**（新增1测试）；全量（lab `wp6-ui02-maintenance-noissues-full.log`）**592/592 pass**；budget verdict 0（src.client 7,058/7,500、src.total 41,101/50,000、src.maxFile 598/600、tests.lines 22,017/55,000）。
- 备注：view 未做 React 渲染断言；noIssues false + issues0 分支通过类型/代码路径核对。
