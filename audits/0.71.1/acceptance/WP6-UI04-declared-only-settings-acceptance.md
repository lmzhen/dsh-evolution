# WP6 UI-04 验收：无运行时消费者设置诚实降级为 declared-only

- 日期：2026-12-20
- 设计：[WP6-UI04-declared-only-settings.md](../design/WP6-UI04-declared-only-settings.md)
- 状态：**UI-04 实现完成（元数据/运行时消费扫描/静态渲染路径通过；无 DOM 挂载/真实浏览器截图）**

## 实现

- `src/shared/contract.ts`：`PARAM_CATALOG` 四个 E3 字段如实改为 `applies:'none'`：`skill-authoring.strictCrossSource`、`memory.maxConsolidationFailures`、`merge.mergeSkippedTtlDays`、`merge.mergeRunTimeoutMinutes`；其余 40 个 E3 保持 `live`。
- `src/client/settings/params.ts`：`ParamField` 增只读 `applies`，由 `f(...)` 从 `PARAM_CATALOG` Map 派生，目录为单一真源，不在 UI 另写布尔表。
- `src/client/views/settings.ts`：非 live 字段仍展示已声明值但控件禁用，不渲染应用按钮/不自动保存；标题旁显示警告徽标“未接入”，说明明确“仅兼容声明、运行时无消费者、保存值不改变行为”。已有 override 仍可 Reset 清除。
- `src/client/i18n/catalog.legacy.ts`：新增八语 `settings.declaredOnly` / `settings.declaredOnlyHint`；`catalog.diagnostics.ts` 的 `params.applies.none` 八语改为明确的“未接入/无效果”。
- `src/platform/config-schema.ts`：保留兼容字段可读，但注释标明 strictCrossSource/mergeSkippedTtlDays/mergeRunTimeoutMinutes 仅声明/状态上报、无运行时行为消费者。
- `docs/configuration.md`：四行 applies 改 `none`，记忆/合并说明同步设置页只读“未接入”。

## 安全与兼容边界

- 没有伪造 `strictCrossSource` 安全模式，也没有移除任何真实存在的保护：该开关此前从未被运行时消费。继续保留 schema 声明让既有 profile 值可读/可清除，但 UI 不再把它展示为可生效的强制拒绝开关。
- 没有删除 schema 字段或制造兼容双实现；读取路径保持原样，仅停止虚假的 live 承诺。

## 回归证据

- `tests/client/settings.test.ts` 增/改断言：
  - 44 个声明字段精确对应 `PARAM_CATALOG` 的 E3 行；`40 live + 4 none`，`field.applies === catalog applies`。
  - declared-only 集合精确等于四个字段：`memory.maxConsolidationFailures`、`merge.mergeRunTimeoutMinutes`、`merge.mergeSkippedTtlDays`、`skill-authoring.strictCrossSource`。
  - 运行时消费扫描：遍历 `src/**/*.ts`，仅排除 `shared/contract.ts`、`platform/config-schema.ts`、`client/settings/params.ts`、`client/settings/param-copy.ts`、`client/i18n/**`；每个 live E3 字段必须在其余真实实现文本中出现（目标 key 或 configForms 相对 key）；`strictCrossSource`、`maxConsolidationFailures` 必须零出现。`evolution-approval.approvalConfirm` 由客户端 `views/approval.ts` 按相对 key 消费，属于真实 UI 行为，保留 live。
- 定向（`wp6-ui04-targeted.log`、`wp6-ui04-targeted3.log`）：settings **9/9 pass**；同轮 config-schema 8/8 pass。
- 客户端全套（`wp6-ui04-client.log`）：**82/82 pass**。
- 全量（`wp6-ui04-full.log`）：**596/596 pass，0 fail，0 skipped**（原 595 + 新元测试 1）。
- 预算（`wp6-ui04-budget.json`）：`exit=0`、`violations=[]`；`src.shared 2,658/2,712`、`src.platform 3,871/4,000`、`src.client 7,101/7,500`、`src.total 41,160/50,000`、`src.maxFile 598/600`、`fn.over100=0`、`tests.lines 22,122/55,000`、`tests.specs 127/450`；相关 diff `git diff --check` 退出 0。

## 残余边界

- 元测试是文本命名级消费者检查，不是数据流证明；它锁定“live 声明至少被真实实现命名”，防止纯 UI/契约假开关回归。
- 没有 DOM 挂载/截图验证只读控件与徽标视觉，真实浏览器设置页验收仍归 WP10 真机阶段；未释放、未打 tag。
