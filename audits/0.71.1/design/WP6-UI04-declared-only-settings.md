# WP6 UI-04 设计：E3 字段申报与真实运行时消费者一致

## 依据与定性

- 基线：`EXECUTION-CHARTER.md`、`PROGRESS.md`、`TARGET-ARCHITECTURE.md`、`REMEDIATION-ANALYSIS.md`、`README.md`、`06-client-ui.md` UI-04（P1）。
- 规范：`docs/configuration.md`、`docs/security-and-operations.md`、`docs/features.md`。
- 事实：运行时全量索引显示 `strictCrossSource`、`maxConsolidationFailures` 无消费者；`mergeSkippedTtlDays`、`mergeRunTimeoutMinutes` 只被读取并打印在 status/doctor，不驱动保留/筛选/超时。UI 却把 44 个 E3 字段全部当可写 live 开关，安全文案承诺“引用外部内容即拒绝”，构成虚假保护承诺。

## 决策

- **不伪造安全功能**：`strictCrossSource` 没有既有外部引用检测语义、边界与测试定义；本轮不以猜测实现一个可能误伤/漏报的“严格模式”。采用报告明确允许的诚实降级：这些字段保留兼容 schema 值可读，但不再作为可生效写控件展示。
- 单一真源：`PARAM_CATALOG.applies` 改为真实值；UI 的 `ParamField.applies` 从目录派生，不另写第二份布尔表。
- 四个无运行时消费者字段统一 `applies:'none'`：`skill-authoring.strictCrossSource`、`memory.maxConsolidationFailures`、`merge.mergeSkippedTtlDays`、`merge.mergeRunTimeoutMinutes`。
- Settings 页仍展示这些已声明行的当前值（只读），标题旁给“未接入”警告徽标，说明仅保留声明、值不改变运行时；不渲染应用/自动保存控件。若已有 override，仍允许“恢复默认/清除 override”，避免旧值被锁死。
- `PARAM_CATALOG`/诊断的 `none` 文案从“不适用”改为明确的“未接入（无效果）”，八语同步。
- 文档与 schema 注释同步真实语义，不再把 merge 两项写成可调策略或 strictCrossSource 写成强制安全开关。

## 不变量与元测试

1. 每个 `ParamField.applies` 必须等于 `PARAM_CATALOG` 同目标行；没有 `live`/`none` 两套分叉。
2. 恰好四个 E3 字段为 `none`；其余 40 个为 `live`。
3. 对每个 `live` E3 target key，在 `src/**` 排除 `client/**`、`platform/config-schema.ts`、`shared/contract.ts` 的运行时源码全文扫描中至少出现一次；防止再出现“只存在于设置/契约/文案”的假 live 控件。
4. `strictCrossSource`、`maxConsolidationFailures` 在运行时扫描中零出现；文档/schema 明示未接入。
5. 新 i18n 键 `settings.declaredOnly`、`settings.declaredOnlyHint` 具备八语。

## 实现边界

- `src/shared/contract.ts`：四行 `applies` 改 `none`（不删 schema，避免已有 profile 值失去处理）。
- `src/client/settings/params.ts`：`ParamField` 增只读 `applies`，`f(...)` 从 `PARAM_CATALOG` Map 派生；`ParamCatalog` 为唯一权威。
- `src/client/views/settings.ts`：FieldRow 对 `applies!=='live'` 只读显示、警告徽标、真实说明，仅保留 override reset；无 apply。
- `src/client/i18n/catalog.legacy.ts`、`catalog.diagnostics.ts`：新增两键、校正 none 文案。
- `src/platform/config-schema.ts`：注释校正为 declared-only（不删除兼容字段）。
- `docs/configuration.md`：applies 表四行改 none，说明文字与 UI 一致。
- `tests/client/settings.test.ts`：更新 44→40 live 计数并加目录一致性、运行时消费扫描元测试。

## 验收

- 定向 `tests/client/settings.test.ts`、client 全套、routes/config-schema 相关测试、全量 `node --test packages/evolution/tests/**/*.test.ts`、`verify-budget --json`。
- 写 acceptance 与 PROGRESS；DOM/真实浏览器仍归真机验收，未发布。
