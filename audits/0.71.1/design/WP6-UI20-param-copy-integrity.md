# WP6 UI-20 设计：参数八语目录的真实来源与完整性门禁

## 依据与定性

- 基线：`EXECUTION-CHARTER.md`、`PROGRESS.md`、`TARGET-ARCHITECTURE.md`、`REMEDIATION-ANALYSIS.md`、`README.md`、`06-client-ui.md` UI-20（P3）。
- 现实：`client/settings/param-copy.ts` 是仓库内 `as const satisfies ...` 的类型检查 TypeScript 结构化目录，包含 fields/groups/units/values 的八语；它已经是 canonical source，不是必须存在的构建产物。文件头却宣称由 `_lab/.../emit-param-copy.mjs` emitted，该脚本不在仓库，导致维护者误以为应寻找/重跑不存在生成器。
- `gen.mjs` 的职责是 3×8 插件页 `meta.title/description` JSON、2 bundle patch 与 registry；它与运行时 UI 的 `client/i18n/catalog.*` / `param-copy.ts` 是不同层。不能把 `gen --check` 的 24 份 locale metadata 当作 UI 八语已校验。
- 现有 `settings.test` 断言 44 字段与 `PARAM_COPY` 无死行，但 `fieldLabel` 有英文兜底，仅调用 helper 可能掩盖非英文键缺失。

## 决策

- **不创建伪生成器或把大对象复制成第二份 JSON**：`param-copy.ts` 是受评审的手写单一真源，直接由 TS 类型系统约束。修正来源声明，改为明确的维护规则：新增/改 E3 字段必须在同一变更更新该目录，并由测试验证。
- 保持 `gen.mjs` 单一职责：文档/脚本头明确它只生成/校验插件页 locale metadata、bundle patches、registry；不生成也不校验 UI 运行时词典，两类产物的门禁分别由 `gen --check`/`verify-generated` 与行为测试负责。
- 增加严格目录完整性测试：不经 `fieldLabel` 兜底，直接检查 `PARAM_COPY` 每个 field label/hint、group、unit、value row 的键集合**恰好等于** `LOCALES`，且每项为非空字符串；`PARAM_COPY_LANGS` 等于 `LOCALES`。任何缺失/多余语言立即失败。
- 增加 provenance 元测试：读取 `param-copy.ts` 头部，不得再出现 `_lab` / `Emitted by` / “Do not edit by hand”假声明；确认声明其为 hand-maintained canonical catalog。

## 不变量

1. E3 八语 UI 文案的唯一来源是仓库内类型检查的 `PARAM_COPY`，无需仓库外脚本。
2. 44 E3 字段/分组/单位/枚举值与目录双向精确覆盖继续由 settings tests 保证；新增严格 LOCALES 完整性，不允许靠英文 fallback 掩盖。
3. `gen.mjs` 与 `development.md` 不再暗示 `gen --check` 覆盖 UI 字典；插件页 locale JSON 和 UI 文案认证边界清楚。
4. 不增加双实现、兼容垫片、生成数据副本；源码行数只改注释并加测试。

## 实现边界

- `src/client/settings/param-copy.ts`：替换头部虚假 emitter 注释为真实 canonical catalogue/维护/验证说明；数据与类型不变。
- `packages/scripts/gen.mjs`：头部职责说明澄清 UI dictionaries 不在生成/校验范围（仅注释改动）。
- `docs/developer/development.md`：生成物段落同步插件页 metadata 与 UI 运行时词典边界及对应测试门禁。
- `tests/client/settings.test.ts`：新增严格八语键集合与非空检查、来源声明元测试。

## 验收

- 定向 `tests/client/settings.test.ts`、client 全套、全量、`verify-budget --json`。
- 写 acceptance、PROGRESS；真实浏览器文案视觉验证仍归 WP10 真机验收，未发布。
