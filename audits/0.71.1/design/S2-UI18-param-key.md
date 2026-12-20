# S2 单点 UI-18 设计：参数表 React key 使用唯一 legacy alias

- 输入：`06 UI-18（P3）`：ParamRow.id 对非 removed 行用 target；PARAM_CATALOG 有多个 legacy alias 指向同 target `skills.root`（7 行同 id）；diagnostics ParamsView `key: row.id` 重复，React 警告/协调错配。ParamRow 已有 `alias?:string` 只为 legacy != id 的行设置，可唯一标识同 target 的 legacy 别名。修复：diagnostics.ts 参数表行 key 改 `row.alias ?? row.id`（同一 target 下 legacy 别名互异；无 alias 行用自身 id）。测试：可添加源码/渲染合约断言或依赖现有 UI tests；至少类型/现有测试全量。PROGRESS S2 进行中（1/12）。验收：全量测试、budget。
