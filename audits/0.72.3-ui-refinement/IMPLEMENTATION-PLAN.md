# 0.74.0 从零重构：插件 UI 代码优化方案与关键代码详细设计

状态：实施前代码方案（2026-12-21）。依据：[DESIGN-v2.md](DESIGN-v2.md)（目标设计，22 张效果图与 §1–§7）、[IMPLEMENTATION-ANALYSIS.md](IMPLEMENTATION-ANALYSIS.md)（用户确认的判断与验收方案）、当前 `0.73.0` 插件与平台 `0.3.0-rc.4` 源码。本文只出方案与关键代码详细设计，不改产品代码；评审通过后再进入实现。

审计目录沿用历史名 `0.72.3-ui-refinement`，**发布版本为 `0.74.0`**。

## 0. 目标、已确认判断与完成定义

### 0.1 已确认判断（方案硬约束）

1. **视觉严格还原目标稿**：以 `mockups/screens/*.png` 与 `mockups/paper-workbench.css` 为唯一视觉真相，插件自有可见面在几何、颜色、字阶、间距、圆角、阴影、组件形态、文案与状态上逐项对齐目标；验收采用用户确认的**多模态 + 上下文独立子智能体**做“美学一致 + 使用体验一致”评审（[IMPLEMENTATION-ANALYSIS.md](IMPLEMENTATION-ANALYSIS.md) §2），不以像素 diff 作门禁；任何与目标图的差异必须是评审确认的同等/更好或已记录的平台硬约束/性能让步。
2. **从零重构并删除旧代码**：把现有 `src/client` UI 实现当作不存在，不继承旧 `styles.ts`/旧 views/旧 primitives/旧 shell/旧守卫/旧文案结构；从设计、需求和真实契约重新设计。0.74.0 发布前删除被取代旧代码，不留双实现/兼容垫片/死代码。
3. **原生最优 = 机制与架构最优，不是平台组件优先**：默认自建轻量设计系统；不整体引入 `@deepseek-ai/dsh-client-ui-primitives`，不为它扩大 `dsh.client.inject`/G05。平台外观只在评审确认“更好看、更好用且不增加可感性能损失”时借鉴。平台硬边界（平台自有侧栏/设置弹窗外壳、`configForms` 写链、slots/加载器、主题与用户偏好、就绪/安全契约）仍遵守。
4. **`0.73.0` 是性能/行为硬基线**：bundle、启动到首屏、视图切换、展开/筛选/长列表/设置保存/内存不劣化；当前 client `673.57 kB raw / 183.48 kB gzip`、`6,973/7,500` 行、43 文件。超出时按已确认顺序让步：先装饰性微差 → 再非关键动效/局部视觉；不删信息、动作、空态引导、白话说明、键盘/读屏与对比度。
5. **下一版本 `0.74.0`**：目标稿设置页 `版本 0.72.2` 是旧快照，实施/验收前刷新为 0.74.0 并重拍对应目标图；示范数据时间保留为固定 seed 快照。

### 0.2 完成定义（Definition of Done）

- 0.74.0 发布包中 `packages/evolution/src/client/` 为全新结构；旧 client 文件、旧 CSS hash 守卫、旧文案 key、旧测试全部删除或替换；`git grep` 证明无旧实现引用/双路径。
- 18 个 `data-view` 状态 + 设置 3 态 + help 全部由真实 rc.4 宿主、真实 DTO/seed 渲染；目标稿自身 22 图内容在真实数据夹具下可逐一对应；0.73.0 §7 既有状态不倒退。
- 验收记录：0 P0/P1；美学/体验/键盘无障碍性能独立子智能体评审 + 复验通过；真实 Chrome walkthrough 通过。
- 性能不低于 0.73.0 硬基线；G01–G08 绿；freeze/ledger 按最终树重基线且 allow-list 为空；公共 npm 0.74.0 fresh profile 真机验收通过。
- 文档（README/runbook/verification/目标稿版本行/证据）同步到 0.74.0。

### 0.3 明确不做

- 不修改后端 DTO/API 语义（数据缺口见 §12；确需契约变更时单独列出并走评审，不在前端造假）。
- 不修改平台源码、不要求上游新增 API、不 fork 平台包、不对平台 DOM 做全局覆盖。
- 不保留旧 UI 兼容层；不做像素 diff 门禁；不引入重型第三方 UI/状态/样式库。
- 不在本轮实现验收中运行真实模型对话来验证 `chat` 工具可见性（已有 0.73.0 平台线/探针测试）；本轮是 UI 层重构与真实宿主验收。

## 1. 当前实现诊断（为什么必须从零而不是打补丁）

只读核对 `packages/evolution/src/client/`（6,973 行）与 `mockups/`、`0.73.0` 实机截图后，当前实现与目标/基线之间存在结构性债务，增量修改会继续累积：

| 类别 | 当前事实（证据） | 对目标的影响 |
|---|---|---|
| 令牌/字阶是另一套 | `styles.ts` 355 行压缩字符串、21 个 `--evo-*`，用 `color-mix` 从平台 alias 派生；根字号 13px、导航 intro、旧卡片/圆角/字阶 | 目标为 14px 基准、24 个明确调色板 token、20px 标题、不同组件尺寸/阴影/焦点；局部调色无法达到目标审美 |
| 旧壳与旧导航 | `shell.ts` 160 行，导航顶部放标题+三行说明；固定 `VIEW_ORDER` + `VIEW_COMPONENT`；访问过的 view 全部保活隐藏（`hidden`） | 目标导航无 intro、三组十项、左下 help；保活隐藏让每个已访问页的 effect/query 常驻，切换与刷新成本随访问增长；新状态（first-run/steady/empty/kinds/help）无位置 |
| 视图本地状态/数据逻辑混杂 | 12 个 view 文件 2,797 行；`useState`/`useEffect`/`useResource`/手工分页（merge 的 `stored`/`pageKey`）散落；每个 view 自建动作与失效前缀 | 旧标签/旧布局难清；刷新/失效容易漏（如 `approval.`/`merge.` 前缀靠记忆）；窄屏返回/默认选中/展开跨视图保留无法系统保证 |
| 旧原语与可访问性缺口 | `ui/primitives.ts` 292 行手写原语；开关是 checkbox+`✓/—`；`Tabs` 用翻译后的 label 生成 DOM id；多处 `style={{...}}` 内联样式；`HandoffCard`/`ReachabilityCard` 内联样式 | 目标开关/按钮/胶囊/tab/焦点/键盘与语义需重做；翻译 id 在非中文含空格/符号时非法；内联样式与目标 CSS 体系冲突 |
| 旧 i18n 与旧守卫 | i18n 11 文件 1,002 行（含 251 行 `catalog.legacy`）；`ui-baseline` 锁旧 CSS hash；`ui-redesign`/`ui-restoration` 锁旧信息/结构；freeze 84 文件中 client+locale 50 个 | 目标白话语义、kinds 本地化、8 语种新文案会继续堆 key；旧 hash/清单不能表达新设计，留着只会锁死旧实现 |
| 目标缺失 | 当前没有 first-run 引导、steady 安静态、skills-empty 主区空态、approval-kinds 白话适配、merge 理由/创建于/进度/B 全文、help、设置“整理规则/兼容旧版/已关闭”等；诊断/维护/健康仍是旧表/旧术语 | 需要新模型、组件、文案与状态机，而不是在旧 view 里继续加条件分支 |
| 旧实现已有具体 bug/债务 | `filterRows` 的 “需留意” 包含 archived（目标要求剔除归档）；`ApprovalView` 仍留有 `riskOf` 死读（目标明确不显示）；merge 分页 `stored` 状态有 `useEffect` 同步竞态风险；`approval.preview` 内 `resource?.phase` 分支有旧缩进/未防重复；`useResource` 的 `ensure` 不加载已有 failed/空缓存等边界靠各 view 自行处理 | 重写时按新模型/新状态机一次解决；不在旧结构上叠补丁 |

结论：保留旧 view/styles/primitives 的任何部分都会把旧令牌、旧状态和旧债务带进 0.74.0；从零设计是唯一同时达到“目标审美严格对齐 + 架构最简 + 旧债清零”的路径。

## 2. 总体架构

### 2.1 分层与依赖方向

```
┌──────────────────────────────────────────────────────────────┐
│ packages/evolution/src/client/index.ts (Cordis apply)       │
│   读平台 seats → 建 runtime → 注册 slots/styles/locale       │
└───────────────────────────┬──────────────────────────────────┘
                            ▼
┌──────────────────────────────────────────────────────────────┐
│ platform/（唯一知道平台 seat 形状的薄适配层）                  │
│  seats.ts / transport.ts / config-forms.ts / chat.ts        │
│  slots: slots/locale/configForms/evolutionClientTransport/   │
│         sessions/uiWorkspace                                 │
└───────────────────────────┬──────────────────────────────────┘
                            ▼
┌──────────────────────────────────────────────────────────────┐
│ core/（纯 TypeScript，无 React/DOM/平台全局）                 │
│  api.ts  errors.ts  query.ts  cursor.ts  commands.ts         │
│  format.ts diff.ts landing.ts i18n/  models/*                │
└───────────────┬──────────────────────────────┬───────────────┘
                ▼                              ▼
┌────────────────────────────┐   ┌─────────────────────────────┐
│ workbench/（运行时+壳）     │   │ ui/（纯展示设计系统）        │
│ runtime.tsx ui-state.ts    │   │ primitives/ *.tsx Button... │
│ WorkbenchRoot.tsx hooks.ts │   │ styles/*.css.ts（目标令牌）  │
│ pages/*.tsx                │   │ （不取数据、不调 api）        │
│ settings/*.tsx             │   └─────────────────────────────┘
└────────────────────────────┘
```

**依赖规则（G02 + 可维护性）**：

- `core/`、`models/`、`i18n/`、`format/diff/landing` **不得 import `react`/`react-dom`/`@deepseek-ai/*`/`platform/`/DOM 类型**；只放纯状态机与纯函数，可被 flat 仓/overlay 的 `node --test` 直接执行。
- `platform/` 是薄端口层（结构 seat 类型/端口工厂/纯 transport 协商/纯浏览器 fetch 适配）：**不 import React/JSX/DOM 值**（`context.ts` 的 slot 组件类型用 `(props: never) => unknown`，不 import `ReactNode`）；可被 Node 单测用 fake ctx 直接跑。
- `ui/` 只 import `react` + 本地样式/纯格式化类型；不 import `api`/`platform`/`core/query`/页面。
- `workbench/` 是唯一同时使用 `core`/`ui`/`platform` 的层；**所有领域 React hooks（`useQuery`/`useCursorQuery`/`useConfigForm`/`useUi`/`useCommands`/`useElementWidth`/`useSplitNarrow`/`useMediaQuery`/`useArmed`）
在 `workbench/hooks.tsx`，`useRuntime`/`RuntimeProvider`/`useLang`/`useT` 在 `workbench/runtime.tsx`（同层）**；`core/`、`platform/`、`models/`、`i18n/` 不含任何 React import/hook（`core/query.ts`、`core/cursor.ts` 只导出纯类/函数，`platform/config-forms.ts` 只导出纯端口）。页面只通过 hooks/runtime 取数，不在 JSX 算业务映射。

- 仅 **`src/client/transport-browser.ts`（保持旧顶层路径）** 可读
 `globalThis.fetch` / `window.__DSH_TRANSPORT__`；其余文件不允许裸 fetch/XMLHttpRequest/localStorage/sessionStorage/Node API。
- 不新增 platform UI 依赖；`package.json` 不增加 runtime 依赖（React 由平台提供）。**平台契约事实**：manifest `dsh.client.inject` 仍是 5 个平台客户端包（`@deepseek-ai/dsh-client-ui-sidebar`、`ui-layout`、`locale`、`ui-renderer`、`api-session-controller`），G05 强制它等于 `CLIENT_INJECT`；模块入口 `export const inject = ['slots','locale'] as const` 是 Cordis 服务名，两者不是一回事。`configForms`/`sessions`/`uiWorkspace`/`layout`/transport 继续为可选/晚绑定（`ctx.get` + `ctx.inject`）。
- **TSX 构建配置（Phase 0 spike 必须通过）**：`packages/evolution/tsconfig.json` 增加 `"compilerOptions": { "jsx": "react-jsx", "lib": ["ES2024", "DOM", "DOM.Iterable", "ESNext.Disposable"] }`（保留继承的 `types:["node"]`、strict、exactOptional 等；`@types/react` 由 overlay 根 `node_modules` 提供，flat 仓不编译 client；`.tsx` 仅组件、`core` 保持纯 `.ts`）。`build-client` 的 `external` 已覆盖 `/^react($|\/)/`（含 `react/jsx-runtime`），G05 允许 `react/jsx-runtime`；`tsc -b`、`tsdown`/CJS bundle、声明发射在 overlay 实跑通过；若 `ci-overlay` 生成的 `packages/evolution/evolution/tsconfig.*` 不保留 `compilerOptions`，同步修 `ci-overlay`/overlay 配置并纳入 G07 重签。不引入 `clsx` 依赖，使用 8 行 `cx()`。


### 2.2 新目录、行数预测与 DCR-REQ-01（预算门禁）

`packages/evolution/src/client/`（旧 43 文件 / 6,973 行 → 预计约 95–105 文件；所有 `.ts/.tsx/.css.ts` 均计入 G01，不利用扩展名逃预算）：

| 路径 | 内容 | 新架构预测行数 |
|---|---|---:|
| `index.ts` + `env.d.ts` + `css.d.ts` | Cordis apply、样式注入、locale、slots、runtime 生命周期、类型声明 | 220 |
| `platform/` | `context.ts`、`seats.ts`（readSeat/createLanguageReader/createSessionIdReader）、`transport.ts`（端口 + 协商）、`config-forms.ts`
（纯端口）、`chat.ts`、`layout.ts` | 500 |
| `core/` | `api.ts`、`transport.ts`(callRoute/取消/分类)、`errors.ts`、`query.ts`（纯 QueryClient）、`cursor.ts`（纯 CursorCache）、`commands.ts`、`format.ts`、`diff.ts`、`landing.ts`、`raw.ts`、`queries.ts` | 1,450 |
| `i18n/` | `rows.ts`、`index.ts`、`catalog/*`（14 域 × 8 语种）、`param-copy.ts`（`PARAM_COPY` 44 字段 ×8；G06 读取） | 900 |
| `models/` | 12+ 领域视图模型/适配（含目标白话、诊断/健康/维护映射、settings model、`params.ts` 的 `PARAM_CARDS` 7 行/44 字段；G06 读取） | 1,150 |
| `ui/` | 展示原语（Button/Switch/Pill/Tabs/TechDetails/EmptyState/Notice/Stat/Field/icons/ErrorBoundary；**不含 PageFrame**，不 import workbench） | 430 |
| `styles/` | `tokens/base/shell/primitives/pages/settings/motion.css.ts` + `index.ts`（可读多行 CSS，目标值；约 700） | 700 |
| `workbench/` | `runtime.tsx`、`hooks.tsx`（全部 React hooks）、`ui-state.ts`、`WorkbenchRoot.tsx`、**`PageFrame.tsx`**、`navigation.ts`、`HelpPopover.tsx`、**`ViewBoundary.tsx`**（包 `ui/ErrorBoundary` class + runtime 重置） | 1,050 |
| `workbench/pages/` | Overview/Skills/SkillDetail/Memory/Review/Approval(+Card)/Merge(+Card)/Curator/Maintenance/Health/Diagnostics/RawDetails/公共块（JSX，全部状态） | 2,400 |
| `workbench/settings/` | `SettingsPage.tsx`、`SettingsCard.tsx`、`SettingsField.tsx`、`DiagnosticsCard.tsx`、`InstallScopeRow.tsx`（参数元数据移至 `models/params.ts`、`i18n/param-copy.ts`，行数计入相应行） | 850 |
| **合计** | **预测 9,650 行（区间 9,000–10,200）；请求上限 10,000，目标 ≤9,700** | **≈9,650** |

**算术与依据**：上表逐项相加 = 220+500+1,450+900+1,150+430+700+1,050+2,400+850 = **9,650**（上版误写 7,150 且核心/页面低估，已废弃）。相比旧 6,973 的增量来自：旧 UI 把查询/动作/数据状态混在 2,797 行 views 和 139 行 store 中，新架构明确拆出 QueryClient/CursorCache/Commands（约 650 行）、React hooks 层（约 300 行）、typed models（约 1,150 行，旧 adapters 413）、可读 CSS（约 700 行，旧 `styles.ts` 355 行压缩单行/颜色混算）、目标全状态/白话/8 语种文案与设置校验完整迁移（旧 i18n 1,002 行 → 新约 900 行但仍增新状态 key；旧 settings/views 632 → 新 850）。用户明确“忽略短期工程量、无限 token、允许大范围重写、可维护性/易读性/扩展性最优、屎山最少”，且禁止删信息/动作/空态/无障碍；把 9,650 行压回 7,500 只能靠压缩可读性/塞回大函数/删覆盖，违背本次目标。

**函数规模门禁（R2-01/R3-01 修复；来自真实 `verify-budget.mjs`）**：**R3-01（TSX AST 门禁）**：`verify-budget.mjs` 的 `scanFunctionsAst` 当前对所有源码固定 `ts.ScriptKind.TS`，`.tsx` 的 JSX 组件体会被截断/漏算、函数门禁可被结构性绕过；**必须改为按扩展名选择 `ts.ScriptKind.TSX`（`.tsx`）/`TS`（其余）**（`ts.createSourceFile(..., ts.ScriptKind[.tsx ? 'TSX' : 'TS'])`），同步 G07 mutation anchors/相关测试并新增 AST 回归样例：组件 `return (` 前 <80 行但 JSX 体使函数 >100 行 → 断言触发 `Fn over100/ge80`；`apply` 与普通组件同样扫描；该修改在 scripts 22 行余量内（改现有行；复用/改造现有 gate.f2-fn-over-100 anchor 或新增并计入 22 行余量（AST fixture 放 audits/.../tools；不新增触发 TEST_META=0 的 spec）/脚本测试而非新增 scripts 源码；若确超余量另列 DCR）；Phase 0 用修好的 verify-budget 重跑基线后再确认 ge80 实测。G01 除 LOC 外还有
 `max=100`（单函数 ≤100）、`apply` 行 <200、`ge200=0`（无 ≥200 行函数）、**全仓 ≥80 行函数 ≤30**。当前基线 `ge80=21`（旧 client 3 + 非 client 18）；删旧 client 后非 client 仍 18 → **新 client 可用 ≥80 行函数名额仅 12**。本方案自设新 client **≥80 函数 ≤10（目标 ≤8，总 ≤28/30）**，并强制拆分：
- 页面主组件只做组装（目标每页主函数 <80）：Overview `buildOverviewModel` 拆 helpers；Skills 拆 `SkillListPane`/`SkillHeader`/`VersionList`/`VersionPanel`/`SupportList`；Merge 拆 `MergeRowCard`/`MergeBodyPair`/`MergeHistoryPanel`；Health/Maintenance/Diagnostics 拆 `SignalTable`/`ReachabilityTable`/`RunCheckTable`/`EnvFactTable`/`DoctorSection`/`ParamTable`；Settings 拆 `SettingsCard`/`SettingsField`（单字段控件 <80）/`DiagnosticsCard`；`useCommands`/`useConfigForm`/hooks 每个 <80；模型大函数按领域 helper 拆（如 `normalizeSkillTitle`/`parseMemoryRaw`/`healthRowsModel`/`healthSignalsModel`）。`apply` 保持 <200（约 150–170 行；超过则拆 `registerHosts`）。
- `useCommands` 示例约 88 行（≤100 但超过自设 <80）：实现时优先把 outcome/notice/失效决策抽为 `models/commands.ts` 纯 helper，使 hook <80；若保留单函数则如实占用新 client ge80 名额 1 个并在预测中标注（Phase 0 以 verify-budget 实际输出为准）。
- Phase 0 用新骨架跑 `verify-budget --json` 核对 `ge80≤10`
、`ge200=0`、`max≤100`、`apply<200`；实现中一旦某函数 ≥80 先拆（抽子组件/纯 helper）；**若实测仍无法满足，才在 DCR-REQ-01 中追加 `ge80` 放宽申请（30→38）并获用户书面批准**，本次不预先放宽、不默认豁免。G01 预算检查与 DCR 记录必须同时覆盖 LOC 与函数门禁。

**DCR-REQ-01（显式预算变更申请，Phase 0 需用户/门禁 owner 书面批准；未批准不进入 Phase 2）**：

- 变更：`packages/scripts/verify-budget.mjs` 的 `LIMITS.src.client` 从 **7,500 → 10,000**；**函数门禁保持 `max=100`、`apply<200`、`ge200=0`、全仓 `ge80≤30`（本方案自设新 client ≥80 函数 ≤10；若需放宽另列且需用户批准，不在本次自动申请）**；其余 `src.total` 50,000、文件 ≤380、单文件 ≤600、`scripts` ≤8,000、tests ≤55,000/450 specs 不变；同步 G01 文档/README/测试期望与 G07 mutation anchors（若含预算数字），重跑 G07、记录 DCR 编号；**同时包含 `verify-budget.mjs` 的 TSX AST 修复（R3-01：按扩展名 `ScriptKind.TSX/TS`；改现有行 + 测试，G07 重签；若 scripts 行数超 22 行余量另列 DCR）**。

- 理由：从零重构 + 旧债删除 + 目标全状态 + 8 语种 + 可读分层 + 显式类型/校验的实测预测 9,650；旧 7,500 上限是为 v1 压缩实现定的，不适用于 clean-sheet 可读架构；不新增 runtime 依赖，文件数约 100/380，单文件/函数门禁不放松。
- 替代压缩点（若批准上限不同）：仅允许减少注释/空行/合并纯映射表（预计最多回收 400–600 行），**不删信息/动作/空态/白话/无障碍/测试覆盖**；不把 CSS 移到 `.css` 逃 G01；不保留旧代码。若用户拒绝 DCR 且不接受压缩，需回到范围/质量取舍（与已确认目标冲突），本方案不建议。
- 预算执行：目录超预测 10% 时先在同层抽原语/合并样板；最终 `src.client` 必须 ≤批准上限，G01（LOC + 函数门禁）仍为硬门。`scripts` 29 文件/7,978 行只剩 22 行：新增验收/夹具/性能脚本全部放 `audits/0.72.3-ui-refinement/tools/`，不进 `packages/scripts`；`verify-budget.mjs` 改常量保持行数；G06 `verify-parity` 迁移（双路径约 +10–12 行）与 G07 新 TSX anchor（+3 行）合计 +13–15 行，恰好使用 22 行余量（见 §12.8），任何超线需另批 DCR；tests 预算充足。**shared 预算（R5-E）**：`src.shared` 2,684/2,712 仅余 28 行；新增纯 `shared/authoring-limits.ts`（2–3 行）、把 `locateFrontmatterBlock`/`FrontmatterBlock`/`stripCr`/`Eol` 等移入纯 `shared/frontmatter-locate.ts` 并新增 `displayBodyText`（预计净增 ≤15 行；frontmatter-block 只 import/重导出；skilldoc 重导出常量），并新增 `shared/frontmatter-locate.ts` 的边界对账测试（测试在 tests/audits，不计 shared 源码）；Phase 0 实跑 `verify-budget --json` 确认 shared ≤2,712；若超 28 行须显式 DCR，不默认豁免。


### 2.3 设计/实现的自然原则

1. **一个事实一个家**：每个派生值（待确认数、导航角标、落点、标题/摘要白话、版本号、时间格式）只在 `core/models` 或 `core/landing` 实现一次；组件只渲染模型。
2. **只有当前视图挂载**：`WorkbenchRoot` 只渲染 `activeView` 对应页面；旧壳的“visited 隐藏保活”改为「查询缓存 + UI 状态存储 + 滚动位置记忆」，保留跨页状态与体验，但不保留隐藏 DOM/effects/浪费请求（性能基线不劣化，见 §10）。
3. **数据与 UI 状态分离**：服务器数据只在 `QueryClient`/`CursorCache`；可保留的界面状态（搜索词/筛选/选中/展开/分页游标/折叠卡等）只在 `UiStore`；瞬时危险确认（armed）与输入草稿留在组件局部（离开视图即清除确认，防止误批）。
4. **任何动作都走一个 Command 定义**：`busy`、失败白话、成功后失效、`data.ok===false`/过期恢复都在 `core/commands.ts` 统一定义；组件不直接 `api.command`，不手写失效前缀。
5. **错误先分类再本地化**：`Failure` → `describeFailure`/`failureLine`；服务器 raw detail 只做技术详情/次要行；未知码 fallback 不裸露英文主句。
6. **没有副作用在 render**：所有 fetch 在 effect/retain；派生纯函数；异步写回用 generation/alive 守卫；卸载清理监听/订阅/abort；事件监听只在 `document` 上按需挂载并清理。

## 3. 平台侧代码逻辑与接缝详细设计

### 3.1 平台事实（rc.4，已核对）

- 客户端 bundle 由 `window.__ModuleLoader__.load({ id, factory })` 加载；入口 `src/client/index.ts` 导出 `name='evolution-ui'`、`inject=['slots','locale']`、`apply(ctx)`；`build-client` 把 React/react-dom/`@deepseek-ai/*`/zod/tanstack 外置，其余打入单文件 `lib/client.js`。**不能新增裸全局依赖**。
- 平台 slots：`sidebar.panellist`（侧栏面板列表）、keyed `main`（`WORKBENCH_ID='evolution.workbench'`，order 35）、`settings.section`、`settings.section.icon`、`plugins.detail.section`；入口经 `slots.inject(name, function*(){ yield slots.register(...) })` 注册，Cordis 自动 dispose。
- 平台 locale：`locale.register(NS, dictionaries)`、`locale.getLocale().active`、`locale.subscribe`；注册失败时本地 `t` 必须仍工作（8 语种随包）。
- 平台 `configForms`：`ctx.get('configForms')` 或 `ctx.inject(['configForms'], cb)` 晚绑定；`seat.get(entryId)` 返回 `ConfigFormLike { getSnapshot(), subscribe(), mutate(ops, expectedRevision) }`；快照 `{status?, value?, base?, user?, writable?, revision?}`；仅 `mutate(...) === true` 表示 Host 接受。设置弹窗外壳/左侧 tab/标题/动作/关闭由平台 `ui-settings-general` 拥有，插件只注册 `settings.section` 内容并渲染在 `.options` 内；目标 `.settings-dialog` 外框与平台壳一致。
- 平台数据面：家族 exact routes `/api/evolution/v1/query|command`（`API_ROUTES`）由插件 `transport-browser.ts` 通过页面 fetch 或 `__DSH_TRANSPORT__` 发送；插件通过 `ctx.provide('evolutionClientTransport', browserTransport)` 默认提供；平台/测试可注入 `evolutionClientTransport`/`evolutionTransport` 覆盖。
- 平台会话：`ctx.get('sessions').list.getSnapshot().byId` 可找 `retainedBy.mainView>0` 的主视图会话；`merge.decision` 需要 sessionId，缺失时由后端返回 `SESSION_REQUIRED`，不可伪造。
- 平台新会话：`ctx.get('uiWorkspace')` 提供 `startSession(workspaceId?, options?: {prompt?, whenDraftExists?: 'keep'|'replace'|..., clearPreviousDraft?, agentPreset?})`（公开 Client service，`ui-workspace/README.zh.md` 已确认）；`startSession()` 打开/创建当前/最近 Workspace 的空白新会话，`options.prompt` 仅放草稿文本，不自动发送；错误由平台 Workspace notice 展示，方法同步调用失败会抛出。目标空态“去对话里开始/去对话里创建技能”应使用它，而不是自造聊天/假按钮。

### 3.2 `index.ts`：入口、注册与生命周期（详细代码）

```ts
// packages/evolution/src/client/index.ts
import { createElement, type ReactNode } from 'react'
import type { ClientContext, LocaleSeat, SlotsSeat } from './platform/context.ts'
import { createLanguageReader, createSessionIdReader, readSeat } from './platform/seats.ts'
import { createConfigFormsPort } from './platform/config-forms.ts'
import { createTransportPort } from './platform/transport.ts'
import { createLayoutPort } from './platform/layout.ts'
import { createChatPort } from './platform/chat.ts'
import { createClientApi } from './core/api.ts'
import { createQueryClient } from './core/query.ts'
import { createCursorCache } from './core/cursor.ts'
import { isRecoverable } from './core/commands.ts'
import type { QueryTag } from './core/query.ts'
import { createUiStore, INITIAL_UI_STATE } from './workbench/ui-state.ts'
import { createRuntime, RuntimeProvider } from './workbench/runtime.tsx'
import { WorkbenchRoot, WORKBENCH_ID, WORKBENCH_ORDER, WorkbenchIcon } from './workbench/WorkbenchRoot.tsx'
import { SettingsPage } from './workbench/settings/SettingsPage.tsx'
import { InstallScopeRow } from './workbench/settings/InstallScopeRow.tsx'
import { CSS, CSS_TAG_ID, injectStyles, type StyleDocument } from './styles/index.ts'
import { dictionariesByLocale, makeT } from './i18n/index.ts'

export const name = 'evolution-ui'
export const inject = ['slots', 'locale'] as const
export const NS = 'evolution'
export const SECTION_ID = 'evolution'
export const SECTION_ORDER = 25

export function apply(ctx: ClientContext): void {
  const slots = readSeat<SlotsSeat>(ctx, 'slots')
  const locale = readSeat<LocaleSeat>(ctx, 'locale')
  if (slots === undefined || locale === undefined) {
    ctx.logger?.warn?.('evolution-ui: client slots/locale seats are not mounted; workbench not registered')
    return
  }

  // 1) 单一样式（幂等替换 + 卸载移除）
  const doc = (globalThis as { document?: StyleDocument }).document
  ctx.effect?.(() => injectStyles(doc, CSS, CSS_TAG_ID), 'evolution-ui: styles')

  // 2) locale 注册（best effort；本地字典始终可用）
  let localeRegistered = false
  ctx.effect?.(() => {
    try {
      const dispose = locale.register(NS, dictionariesByLocale())
      localeRegistered = true
      return dispose
    } catch (error) {
      ctx.logger?.warn?.('evolution-ui: locale dictionary refused; local 8-language fallback stays active: ' + String(error))
      return () => {}
    }
  }, 'evolution-ui: locale')

  // 3) runtime：所有 port/缓存/状态只创建一次；ctx.effect 卸载时统一 dispose
  const configForms = createConfigFormsPort(ctx)
  const transport = createTransportPort(ctx)
  const api = createClientApi({ transport: transport.get })
  const chat = createChatPort(ctx)
  const sessionId = createSessionIdReader(ctx)
  const language = createLanguageReader(locale) // 先于任何引用 language 的闭包
  const layout = createLayoutPort(ctx)
  const queries = createQueryClient({ api, now: () => Date.now() })
  const cursors = createCursorCache({ api, now: () => Date.now() })
  const ui = createUiStore(INITIAL_UI_STATE)
  const invalidate = (tags: readonly QueryTag[] | 'all-data'): void => { queries.invalidate(tags); cursors.invalidate(tags) }
  const runtime = createRuntime({ api, queries, cursors, ui, chat, sessionId, configForms, language, layout, invalidate, isRecoverable, now: () => Date.now() })
  ctx.effect?.(() => () => {
    runtime.dispose()
    queries.dispose()
    cursors.dispose()
    configForms.dispose()
    transport.dispose()
  }, 'evolution-ui: runtime') // createRuntime 内部补全 scrollMemory:new Map()、nextFocusSeq 闭包计数器、dispose（清监听/缓存引用）；并闭包 api/queries/cursors/invalidate/isRecoverable

  // 4) hosts（slot 组件只能拿到平台 props；runtime 经 Context 传给整个树）
  const asSlot = <P,>(Component: (props: P) => ReactNode): ((props: never) => ReactNode) => Component as unknown as (props: never) => ReactNode
  const withRuntime = (node: ReactNode): ReactNode => createElement(RuntimeProvider, { runtime, children: node }) /* R11-01：children 必填，第三参数不会补齐 FunctionComponent props */
  const WorkbenchHost = (): ReactNode => withRuntime(createElement(WorkbenchRoot))
  const SettingsHost = (props: { readonly close?: () => void }): ReactNode => withRuntime(createElement(SettingsPage, props.close === undefined ? {} : { onClose: props.close }))
  const InstallScopeHost = (props: { readonly subject?: { readonly kind?: string; readonly pkg?: { readonly name?: string } } }): ReactNode =>
    withRuntime(createElement(InstallScopeRow, props.subject === undefined ? {} : { subject: props.subject })) /* R10-02：exactOptionalPropertyTypes 下条件展开；InstallScopeRow 独立文件直接 import，不经 SettingsPage re-export */
  const sectionLabel = (): string => makeT(language.current())('settings.title')
  const SectionIcon = (props: { readonly size?: number }): ReactNode => createElement(WorkbenchIcon, { size: props.size ?? 16, section: true })

  slots.inject('sidebar.panellist', function* () {
    yield slots.register({ name: 'sidebar.panellist', id: WORKBENCH_ID, order: WORKBENCH_ORDER, label: () => makeT(language.current())('entry.label') }, asSlot(WorkbenchIcon))
    yield slots.register({ name: 'main', key: WORKBENCH_ID, inject: () => ({}) }, asSlot(WorkbenchHost))
  })
  slots.inject('settings.section', function* () {
    yield slots.register({ name: 'settings.section', id: SECTION_ID, order: SECTION_ORDER, label: sectionLabel, ...(localeRegistered ? { locale: NS } : {}) }, asSlot(SettingsHost))
  })
  slots.inject('settings.section.icon', function* () {
    yield slots.register({ name: 'settings.section.icon', id: SECTION_ID, order: SECTION_ORDER, label: sectionLabel }, asSlot(SectionIcon))
  })
  slots.inject('plugins.detail.section', function* () {
    yield slots.register({ name: 'plugins.detail.section', id: 'evolution-install-scope' }, asSlot(InstallScopeHost))
  })
}
```

**关键实现约束/易错点**：

- `asSlot` 仍保留（平台 slot 组件 props 运行时无声明类型）；`RuntimeProvider` 的 Context 用 `createContext<Runtime | undefined>(undefined)`；slot 组件在 React 树内读取；不用全局变量保存 runtime（HMR/双实例安全）。
- `ctx.effect` 返回清理函数；`injectStyles` 必须幂等替换同 `CSS_TAG_ID` 的 `<style>`，卸载时仅移除自己拥有的节点；文档不存在（bare test shell）时 no-op。
- `transport.dispose` 只清理 listener/seat 引用，不 close 页面 fetch；`queries.dispose` abort 所有 in-flight 并清空通知订阅；`runtime.dispose` 清 Runtime/UiStore 订阅与 document listeners；顺序固定、幂等。
- 若 `ctx.inject` 不存在（最小测试 ctx），configForms/transport 仍用 `ctx.get` 初读；测试 fake ctx 覆盖同一接口。
- `language`：`createLanguageReader(locale)` 读取 `normalizeLang(locale.getLocale?.().active)`；`useLang()` 用 `useSyncExternalStore` 订阅 locale，快照是字符串（`Lang`）安全稳定；`makeT(lang)` 按 lang memo；不再使用旧的 `useLocaleTick` 手动 bump。
- 不缓存 `ctx.get` 结果到模块全局；`configForms` 晚出现/替换/消失由 `ConfigFormsPort` 的订阅处理；`uiWorkspace` 每次动作时解析（晚 provide/替换）。

### 3.3 平台 seats 详细设计（纯端口；React hooks 一律在 `workbench/hooks.tsx`）

`platform/context.ts` 只放结构类型，**不 import React**（slot 组件类型用 `(props: never) => unknown`，避免 flat 仓/Node 测试解析 `react`）；`platform/seats.ts` 只放 `readSeat`/`createLanguageReader`/`createSessionIdReader` 等纯工厂；`platform/config-forms.ts` 只导出纯端口对象。所有 hook 在 `workbench/hooks.tsx`，由真实浏览器 walkthrough 验证；Node 单测直接测这里的纯端口（fake ctx）。

```ts
// platform/context.ts（结构类型；不 import 任何平台包或 react）
export interface SlotsSeat {
  inject(name: string, callback: () => Generator<unknown, void, unknown>): unknown
  register(options: Record<string, unknown>, component: (props: never) => unknown): () => void
}
export interface LocaleSeat {
  register(namespace: string, dictionaries: Record<string, unknown>): () => void
  getLocale?(): { readonly active?: string }
  subscribe?(listener: () => void): () => void
}
export interface ConfigPathOp { readonly op: 'set' | 'unset'; readonly path: readonly string[]; readonly value?: unknown }
export interface ConfigFormSnapshotLike {
  readonly status?: 'loading' | 'ready' | 'unavailable' | string
  readonly value?: Record<string, unknown>
  readonly base?: Record<string, unknown>
  readonly user?: unknown
  readonly writable?: boolean
  readonly revision?: number
}
export interface ConfigFormLike {
  getSnapshot(): ConfigFormSnapshotLike
  subscribe(listener: () => void): () => void
  mutate(ops: readonly ConfigPathOp[], expectedRevision?: number): Promise<boolean>
}
export interface ConfigFormsSeat { get(entryId: string): ConfigFormLike | undefined }
export interface LayoutSeatLike { selectPanel?(id: string): void }
export interface UiWorkspaceLike {
  startSession?(workspaceId?: string, options?: { readonly prompt?: string; readonly whenDraftExists?: 'keep' | 'replace' | 'append' }): void
}
export interface ClientContext {
  slots?: SlotsSeat
  locale?: LocaleSeat
  effect?(execute: () => (() => void) | void, label?: string): unknown
  provide?(name: string, value: unknown): unknown
  get?(name: string): unknown
  inject?(deps: readonly string[], callback: (scope: unknown) => unknown): unknown
  logger?: { warn?(message: string): void }
}
```

```ts
// platform/seats.ts（纯函数/纯工厂）
import type { ClientContext, LocaleSeat } from './context.ts' // R13-02：SlotsSeat 未使用（noUnusedLocals 下 TS6196），删除
import type { Lang } from '../i18n/rows.ts'
import { normalizeLang } from '../i18n/index.ts'

export interface LanguageReader {
  subscribe(listener: () => void): () => void
  current(): Lang
}
export interface SessionSeatLike {
  list?: { getSnapshot?(): { byId?: Record<string, { retainedBy?: { mainView?: number } }> } }
}
export function readSeat<T>(ctx: ClientContext, key: 'slots' | 'locale'): T | undefined {
  const direct = (ctx as unknown as Record<string, unknown>)[key]
  if (direct !== undefined && direct !== null) return direct as T
  try { return typeof ctx.get === 'function' ? ctx.get.call(ctx, key) as T | undefined : undefined } catch { return undefined }
}
export function createLanguageReader(locale: LocaleSeat): LanguageReader {
  return {
    subscribe(listener) {
      try { return locale.subscribe?.(listener) ?? (() => {}) } catch { return () => {} }
    },
    current() {
      let active: string | undefined
      try { active = locale.getLocale?.().active } catch { active = undefined }
      return normalizeLang(active)
    },
  }
}
export function createSessionIdReader(ctx: ClientContext): () => string | undefined {
  return () => {
    try {
      const sessions = ctx.get?.('sessions') as SessionSeatLike | undefined
      const byId = sessions?.list?.getSnapshot?.().byId ?? {}
      for (const [id, session] of Object.entries(byId)) {
        if ((session.retainedBy?.mainView ?? 0) > 0) return id
      }
    } catch { /* unavailable */ }
    return undefined
  }
}

// platform/config-forms.ts（纯端口；任何文件都不含 React hook）
export interface ConfigFormsPort {
  get(entryId: string): ConfigFormLike | undefined
  /** configForms seat 被 adopt / 替换 / 移除时通知；用于晚绑定与重新订阅表单。 */
  subscribe(listener: () => void): () => void
  dispose(): void
}
export function createConfigFormsPort(ctx: ClientContext): ConfigFormsPort {
  let seat: ConfigFormsSeat | undefined
  const listeners = new Set<() => void>()
  const notify = (): void => { for (const l of [...listeners]) l() }
  const adopt = (next: ConfigFormsSeat | undefined): void => { if (next === seat) return; seat = next; notify() }
  try { const initial = ctx.get?.('configForms') as ConfigFormsSeat | undefined; if (initial !== undefined) seat = initial } catch { /* absent */ }
  ctx.inject?.(['configForms'], (scoped) => {
    const value = (scoped as { configForms?: ConfigFormsSeat }).configForms ?? (ctx.get?.('configForms') as ConfigFormsSeat | undefined)
    adopt(value)
    return () => { adopt(undefined) }
  })
  return {
    get(entryId) {
      try { return (seat ?? ctx.get?.('configForms') as ConfigFormsSeat | undefined)?.get(entryId) } catch { return undefined }
    },
    subscribe(listener) { listeners.add(listener); return () => { listeners.delete(listener) } },
    dispose() { listeners.clear(); seat = undefined },
  }
}
```

```ts
// platform/layout.ts（可选布局端口；切主面板到工作台）
import type { ClientContext, LayoutSeatLike } from './context.ts'
export interface LayoutPort { selectPanel(id: string): boolean }
export function createLayoutPort(ctx: ClientContext): LayoutPort {
  let cached: LayoutSeatLike | undefined
  const resolve = (): LayoutSeatLike | undefined => {
    if (cached !== undefined) return cached
    try { return ctx.get?.('layout') as LayoutSeatLike | undefined } catch { return undefined }
  }
  try { const initial = ctx.get?.('layout') as LayoutSeatLike | undefined; if (initial !== undefined) cached = initial } catch { /* absent */ }
  ctx.inject?.(['layout'], (scoped) => {
    const next = (scoped as { layout?: LayoutSeatLike }).layout ?? (ctx.get?.('layout') as LayoutSeatLike | undefined)
    cached = next
    return () => { cached = undefined }
  })
  return {
    selectPanel(id) {
      const layout = resolve()
      if (typeof layout?.selectPanel !== 'function') return false
      try { layout.selectPanel(id); return true } catch { return false }
    },
  }
}
```

**`configForms` 快照订阅（R5-05/R8-01：纯 attach（缓存 snapshot、订阅初始 form、无 TDZ）+ `useState`/`useEffect` 立即对齐）**：

> 类型归属（R13-01/R14-03）：`ConfigFormSnapshotLike` 等类型声明在 `platform/context.ts`（§3.1）；**`platform/config-forms.ts` 从 `./context.ts` 导入 `ClientContext, ConfigFormLike, ConfigFormsSeat, ConfigFormSnapshotLike` 四个类型**（可选 `export type { ConfigFormSnapshotLike } from './context.ts'`；缺失任一会在该文件报 TS2304/TS2552）；`workbench/hooks.tsx` 直接 `import type { ConfigFormSnapshotLike } from '../platform/context.ts'`（不从 config-forms 取未导出类型）。

```ts
// platform/config-forms.ts 追加（纯，无 React；可 Node 单测）
// R14-03：文件顶部 import type { ClientContext, ConfigFormLike, ConfigFormsSeat, ConfigFormSnapshotLike } from './context.ts'
export interface ConfigFormAttachment { getSnapshot(): ConfigFormSnapshotLike | undefined; dispose(): void }
export function attachConfigForm(port: ConfigFormsPort, entryId: string, onChange: () => void): ConfigFormAttachment {
  let alive = true
  let form: ConfigFormLike | undefined = undefined // R8-01：初始不预置，首次 bind 也必须订阅已存在的 form
  let offForm: (() => void) | undefined
  let offSeat: (() => void) | undefined
  let cached: ConfigFormSnapshotLike | undefined = port.get(entryId)?.getSnapshot()
  const read = (): ConfigFormSnapshotLike | undefined => port.get(entryId)?.getSnapshot()
  const refresh = (): void => { if (!alive) return; const next = read(); if (next !== cached) { cached = next; onChange() } }
  const bind = (): void => {
    const next = port.get(entryId)
    if (next === form) return
    offForm?.(); offForm = undefined; form = next
    if (form !== undefined) { try { offForm = form.subscribe(refresh) } catch { offForm = undefined } }
  }
  try { offSeat = port.subscribe(() => { if (!alive) return; bind(); refresh() }) } catch { offSeat = undefined }
  bind() // 初始 form 已存在 → 订阅 action（旧 bug：form 预置导致 next===form 直接 return、从未 subscribe）
  refresh() // render→attach 间快照已变则 onChange（hook 回调直接读 port，不引用未初始化 attachment，无 TDZ）
  return { getSnapshot: () => cached, dispose() { alive = false; offForm?.(); offSeat?.() } }
}
```
```tsx
// workbench/hooks.tsx：onChange 直接读 configForms 最新快照（不引用 attachment，避免 attach 内同步 notify 的 TDZ）；订阅后立刻 setSnapshot 对齐
export function useConfigForm(entryId: string): ConfigFormSnapshotLike | undefined {
  const { configForms } = useRuntime()
  const [snapshot, setSnapshot] = useState<ConfigFormSnapshotLike | undefined>(() => configForms.get(entryId)?.getSnapshot())
  useEffect(() => {
    const onChange = (): void => { setSnapshot(configForms.get(entryId)?.getSnapshot()) }
    const attachment = attachConfigForm(configForms, entryId, onChange)
    setSnapshot(attachment.getSnapshot()) // 订阅建立后立即对齐最新；即使 notify 发生在 render 与 effect 之间也不丢
    return () => attachment.dispose()
  }, [configForms, entryId])
  return snapshot
}
```
**R5-05/R8-01 受控测试**：① 纯 `attachConfigForm`：**初始 form 已存在** → attach 后 form 快照 revision 变化 → form.subscribe 回调触发 refresh → onChange + getSnapshot 新值（fake port 记录 formSubs=1）；② 首次 render 读到旧值/undefined、attach 前 seat adopt 或 form ready → attach 内 bind 订阅 + refresh/effect setSnapshot 拿到新值；③ attach 调用内同步发生变化 → onChange 不 TDZ；④ seat/form/snapshot 替换通知、相同引用不通知（无循环）、dispose 后不再通知；⑤ hook 层浏览器/React 工具：初始 form 存在、ready→ready 快照变化、晚绑定、卸载；⑥ 真实宿主保存后开关/“已修改”/审批 enabled/合并 mergeApproval/维护 handoff/Curator 说明立即更新。
不变量（R5-05/R6-10：attachConfigForm + useState/useEffect，无手写 bump/form effect）：① 首次渲染 seat/form 缺失时仍调用 `attachConfigForm(configForms, entryId, onChange)`：内部订阅 `configForms` seat、绑定当前 form（若有）、缓存 `snapshot` 引用并 refresh；hook 的 `useEffect` 在订阅建立后**立即 `setSnapshot(attachment.getSnapshot())`**，覆盖 render→effect 之间的 seat 晚绑定/form ready/快照变化；② seat 替换/移除/晚绑定：seat 回调 `bind()` 换 form 订阅 + `refresh()`（仅缓存引用变化时 onChange）；③ hook 的 snapshot 只来自 `attachment.getSnapshot()`（缓存引用，平台快照稳定时无重复对象/无循环）；④ 卸载 `attachment.dispose()`：alive=false、退订 seat 与 form、后续回调忽略；⑤ 任一时刻最多一个 seat 订阅 + 最多一个 form 订阅；无 `bump`、无依赖 `form` 的 effect。

### 3.4 传输、API 与取消（`core/transport` 关键修复）

现状 `callRoute` 只有内部 timeout 的 AbortController；外部无法取消查询（切换/失效时旧请求仍在跑，靠 ticket 忽略）。新设计：

```ts
// core/transport.ts 核心变化（其余分类/封装沿用等价语义并重写测试）
export interface CallRouteOptions {
  readonly transport: Transport | undefined
  readonly op: string
  readonly route: string
  readonly body: string
  readonly timeoutMs?: number
  readonly signal?: AbortSignal
}
const CANCELLED = Symbol('cancelled')
const TIMED_OUT = Symbol('timed-out')
export async function callRoute(o: CallRouteOptions): Promise<Result<unknown>> {
  const { transport, op, route, body } = o
  if (transport === undefined) return fail(transportUnavailable())
  const timeoutMs = o.timeoutMs ?? (SLOW_OPS.has(op) ? SLOW_TIMEOUT_MS : DEFAULT_TIMEOUT_MS)
  const controller = new AbortController()
  let rejectAbort: (reason: symbol) => void = () => {}
  const abortPromise = new Promise<never>((_resolve, reject) => { rejectAbort = reject })
  let timer: ReturnType<typeof setTimeout> | undefined
  let removeExternal: (() => void) | undefined
  const abortWith = (reason: symbol): void => {
    if (controller.signal.aborted) return
    controller.abort()
    rejectAbort(reason)
  }
  const init: RouteInit = { method: 'POST', headers: { 'content-type': 'application/json' }, body, signal: controller.signal }
  try {
    if (o.signal !== undefined) {
      if (o.signal.aborted) return fail({ kind: 'cancelled', status: 0 })
      const onAbort = (): void => { abortWith(CANCELLED) }
      o.signal.addEventListener('abort', onAbort, { once: true })
      removeExternal = () => { o.signal?.removeEventListener('abort', onAbort) }
    }
    timer = setTimeout(() => { abortWith(TIMED_OUT) }, timeoutMs)
    const send = async (): Promise<RawRouteAnswer> => {
      if (transport.requestRaw !== undefined) return transport.requestRaw(route, init)
      if (transport.requestJson !== undefined) return transport.requestJson(route, init)
      // G05 CLIENT_RAW_FETCH 正则 /\bfetch\s*\(|XMLHttpRequest/：不得写 transport.fetch( / globalThis.fetch(（除豁免的 src/client/transport-browser.ts）；用旧安全形态变量调用。
  const sendFetch = transport.fetch
  if (sendFetch !== undefined) return fromFetchResponse(await sendFetch.call(transport, route, { ...init, credentials: 'same-origin' }))

      return { ok: false, failure: { kind: 'unmounted', status: 0 } }
    }
    const answer = await Promise.race([send(), abortPromise])
    return interpretAnswer(answer)
  } catch (reason) {
    if (reason === TIMED_OUT) return fail({ kind: 'timeout', status: 0 })
    if (reason === CANCELLED || o.signal?.aborted === true) return fail({ kind: 'cancelled', status: 0 })
    if (isAbortError(reason)) return fail({ kind: 'timeout', status: 0 })
    return fail({ kind: 'network', status: 0, ...(reason instanceof Error ? { message: reason.message } : {}) })
  } finally {
    if (timer !== undefined) clearTimeout(timer)
    removeExternal?.()
  }
}
```
- 新增 `FailureKind = ... | 'cancelled'`；`describeFailure` 返回本地化“已取消”类提示；`QueryClient` 对 `cancelled` 结果不展示错误（通常因 generation 变化已被丢弃；若用户主动触发的刷新被取消，忽略即可）。
- `abortPromise` 若超时/取消后 `send()` 永不 settle，Promise.race 已 reject；`finally` 清理 timer/listener；`controller.abort()` 通知 transport 停止底层 fetch。
- 保留 `DEFAULT_TIMEOUT_MS=45_000`、`SLOW_TIMEOUT_MS=75_000`、慢 op 集合 `diagnostics.view`/`doctor.view`、封包校验、HTTP→Failure 分类（不改变现有错误语义）；新增 `signal` 参数到 `ClientApi.query(op, params, options?)`；`command` 不传 signal（避免用户离开页面时丢已提交命令）。
- **`src/client/transport-browser.ts`（顶层保留旧路径，G05 唯一 raw-fetch 豁免路径 `rel !== 'evolution/src/client/transport-browser.ts'`；不得迁到 `platform/` 或改名）** 只保留 `resolveBrowserFetch`/`createBrowserTransport`；`core/transport.ts` 只用 `const sendFetch = transport.fetch; sendFetch.call(...)` 形态（G05 `\bfetch\s*\(` 不命中；Phase 0 实跑 G05 通过）；其余文件零裸 fetch/XMLHttpRequest；`platform/transport.ts` 复用旧 seat 协商（`ctx.provide` + `ctx.inject` + `ctx.get`、别名顺序、`normalizeTransport`），不把 browserTransport 放模块全局。
`platform/transport.ts` 复用 0.73.0 的 seat 协商
（`ctx.provide` + `ctx.inject` + `ctx.get` 优先级、别名顺序、`normalizeTransport`），并新增一次性 `dispose()` 清 listeners；不把 `browserTransport` 放模块全局。

### 3.5 `uiWorkspace` 新会话接缝（空态 CTA 的真实动作；R5-01 修复）

平台 rc.4 真实语义（已核对 `ui-workspace/src/client/navigation.ts` / `facade.ts`）：`startSession(workspaceId?, options?)` 返回 `void`；`options.prompt` 仅初始化草稿、不自动发送；`whenDraftExists:'keep'` 在已有草稿/附件时返回 `preserved`，**prompt 被静默丢弃**；`whenDraftExists:'append'` 保留旧草稿并追加 prompt；无可用 workspace 且需要草稿初始化时 `notify({kind:'createFailed'})` 后直接 return（**不抛错**）；草稿初始化 `blocked` 由平台 `draftPreparationFailed()` 通知，同样不抛错。因此不能靠 `try/catch` 或“没抛异常”宣称成功/已写入。

```ts
// platform/chat.ts（纯端口，可 fake ctx 单测）
export type ChatStartResult =
  | { readonly ok: true; readonly delivery: 'direct' | 'requested' } // direct: 无 prompt 打开/切换新会话；requested: 已请求平台追加草稿，UI 仍必须提供引导语复制兜底
  | { readonly ok: false; readonly reason: 'unavailable' | 'no-workspace' | 'failed' }
export interface ChatPort {
  /** 有 prompt：whenDraftExists:'append'（保旧草稿+追加，绝不用 keep 丢 prompt）；无 prompt：打开新会话（keep 无害）。 */
  startNewSession(options?: { readonly prompt?: string }): ChatStartResult
  /** 读平台公开 workspaces 快照做无工作区预检；不可读返回 undefined（不阻止尝试，但 UI 仍显示兜底）。 */
  hasUsableWorkspace(): boolean | undefined
}
export function createChatPort(ctx: ClientContext): ChatPort {
  const readWorkspace = (): boolean | undefined => {
    try {
      const workspaces = ctx.get?.('workspaces') as { list?: { getSnapshot?(): { phase?: string; items?: readonly unknown[] } } } | undefined
      const snap = workspaces?.list?.getSnapshot?.()
      if (snap === undefined || typeof snap.phase !== 'string' || !Array.isArray(snap.items)) return undefined
      return snap.phase === 'ready' ? snap.items.length > 0 : undefined
    } catch { return undefined }
  }
  return {
    hasUsableWorkspace: readWorkspace,
    startNewSession(options = {}) {
      let workspace: UiWorkspaceLike | undefined
      try { workspace = ctx.get?.('uiWorkspace') as UiWorkspaceLike | undefined } catch { workspace = undefined }
      if (typeof workspace?.startSession !== 'function') return { ok: false, reason: 'unavailable' }
      const prompt = options.prompt
      if (prompt !== undefined) {
        const usable = readWorkspace()
        if (usable === false) return { ok: false, reason: 'no-workspace' } // 不调用避免无意义 createFailed；UI 走自有兜底
        try {
          workspace.startSession(undefined, { prompt, whenDraftExists: 'append' }) // 保留旧草稿并追加；平台 blocked/异步失败不抛，由 UI 兜底覆盖
          return { ok: true, delivery: 'requested' }
        } catch { return { ok: false, reason: 'failed' } }
      }
      try {
        workspace.startSession(undefined, { whenDraftExists: 'keep' }) // 无 prompt 时 keep 不会丢引导语；保留旧草稿语义
        return { ok: true, delivery: 'direct' }
      } catch { return { ok: false, reason: 'failed' } }
    },
  }
}
```
**UI 处理（不假成功；所有提示可键盘/读屏感知）**：
- 无 prompt「去对话里开始」：`startNewSession()`；`ok:true,delivery:'direct'` → 不额外长期提示（平台自己打开新会话；若平台无 workspace 会按平台语义 clearMain/打开空白对话）；`ok:false` → `NoticeLine`：“请点击平台左侧「新会话」开始对话。”/failed“未能打开新会话，请点击左侧「新会话」重试。”
- 有 prompt「去对话里创建技能」：`startNewSession({ prompt })`；**无论 `delivery:'requested'`（平台静默 blocked/无 workspace 预检失败仍可能未写入）还是 `no-workspace/failed`，都在空态区域显示同一个 `.evo-chat-fallback`**：说明 + 引导语原文（只读 `pre`/文本，可选中）+「复制引导语」按钮（clipboard 成功/失败均有 `role=status` 反馈；失败时引导语已可见可手动复制）+ 操作指引：“若新会话草稿没有出现这段引导语，请先添加/选择工作区，再点左侧「新会话」并粘贴。”；`delivery:'requested'` 文案 **不写“已填入/已成功”**，只写“已请平台在新会话草稿里追加引导语；若草稿没有出现，请使用下方引导语。”；`unavailable` 文案改为“当前平台没有可用的新会话入口；请点击左侧「新建会话」并粘贴引导语。”；`no-workspace` 文案“还没有可用工作区；请先添加/选择工作区，再点左侧「新会话」并粘贴引导语。”；`failed` 文案“未能请求新会话；请点左侧「新会话」并粘贴引导语。”；平台自身 `createFailed` notice 可同时出现，不替代本兜底。
- `beforeunload`/重复点击：copy 按钮 independent；不自动清空引导语；不自动发送消息。
- **测试（fake ctx + 真实宿主 walkthrough；R5-01 四路径）**：① 无 prompt：`startSession(undefined,{whenDraftExists:'keep'})` 记录；缺 uiWorkspace → unavailable + 提示；throw → failed + 提示；② 有 prompt：断言传 `whenDraftExists:'append'`（绝不 keep）；`delivery:'requested'` 时 UI 显示复制兜底且不含“已成功/已填入”；③ 无 workspace：fake `workspaces.list.getSnapshot()= {phase:'ready', items:[]}` → ChatPort 返回 `{ok:false,reason:'no-workspace'}` 且不调用 startSession；UI 显示 no-workspace 文案+引导语+复制；④ 阻塞/静默（fake startSession 不抛也不写、或 throw）→ UI 仍显示引导语+复制，不假成功；⑤ 真实浏览器：已有草稿文本 + 点 CTA（append 路径）→ 旧草稿保留且 prompt 追加；模拟 no-workspace/throw 验证复制与提示；clipboard 拒绝时文本可见；⑥ 单元测试 fake ctx 覆盖 append/keep/no-workspace/unavailable/throw，源码/文档不再出现“prompt + keep”组合。

### 3.6 `sessions` 读取（merge 决策）

保留 0.73.0 的结构化读取：`ctx.get('sessions').list.getSnapshot().byId` 中找 `retainedBy.mainView > 0` 的会话 id；任何 seat 缺失/异常返回 `undefined`。`Merge` 的 `merge.decision` 参数在 `sessionId !== undefined` 时带 `sessionId`，否则不带；若返回 `SESSION_REQUIRED`/`SESSION_MISSING`/`NEEDS_LIVE_SESSION` 或 `data.ok===false` 且 code 属 session 类：显示 `merge.session.note`（当前会话不可用提示 + 去审批页/运行命令出路），不重试、不伪造。测试覆盖：有 mainView 会话、无会话、seat 抛出、session 错误码。

## 4. 数据层详细设计（`core/query.ts` / `cursor.ts` / `commands.ts`）

### 4.1 查询定义与 QueryClient（纯 TypeScript；`useQuery` 在 `workbench/hooks.tsx`）

目标：替换旧 `store.ts` 的字符串 key + 手工失效前缀；所有查询由 typed descriptor 定义；只观察当前视图+壳探针；失效只让观察中的查询刷新、未观察的丢弃缓存；同 key 请求单飞；刷新保留数据；失败可重试；旧响应永不覆盖新状态；取消不报错。**`core/query.ts` 不含任何 React import/hook**；React 绑定在 §5.2。

```ts
// core/query.ts（纯类/纯函数；可被 Node --test 直接 import）
export type QueryTag =
  | 'overview' | 'skills' | 'skill' | 'approval' | 'merge' | 'curator'
  | 'maintenance' | 'health' | 'review' | 'memory' | 'diagnostics' | 'params'
export const DATA_TAGS: readonly QueryTag[] = ['overview','skills','skill','approval','merge','curator','maintenance','health','review','memory','diagnostics','params']
export type QueryStatus = 'loading' | 'ready' | 'failed'
export interface QueryHandle<T> { readonly snapshot: QuerySnapshot<T>; refresh(): void; retry(): void } // R8-02：useQuery 返回
export interface QuerySnapshot<T> {
  readonly status: QueryStatus
  readonly data: T | undefined
  readonly failure: Failure | undefined
  readonly refreshFailure: Failure | undefined
  readonly refreshing: boolean
  readonly updatedAt: number | undefined
}
export interface QueryDef<P, T> {
  readonly id: string
  readonly tags: readonly QueryTag[]
  key(params: P): string
  load(api: ClientApi, params: P, signal: AbortSignal): Promise<Result<T>>
}
export const LOADING: QuerySnapshot<never> = Object.freeze({
  status: 'loading', data: undefined, failure: undefined, refreshFailure: undefined, refreshing: false, updatedAt: undefined,
})
export function defineQuery<P, T>(def: QueryDef<P, T>): QueryDef<P, T> { return def }

export interface QueryClient {
  peek<T>(key: string): QuerySnapshot<T> | undefined
  subscribe(key: string, listener: () => void): () => void
  retain<P, T>(def: QueryDef<P, T>, params: P): () => void
  /** 只刷新已存在/被 retain 的 entry；不存在则 no-op（避免产生无观察者的孤儿 loading entry）。 */
  refresh<P, T>(def: QueryDef<P, T>, params: P): void
  invalidate(tags: readonly QueryTag[] | 'all-data'): void
  dispose(): void
}
```
内部 Entry：`{ key, def, params, snapshot, observers, generation, controller, inFlight, stale }`。不变量：

- `retain(def, params)`：取/建 entry（新 entry `status:'loading'`）；`observers++`；**仅在 `entry.stale` 或 `entry.snapshot.status === 'loading' && entry.inFlight === undefined`（新建/尚未成功加载，含取消中）时 `start`**；已 `ready` 或 `failed` 的缓存 re-retain **不自动发请求**（切回视图直接用缓存；失败用 retry/refresh；需要新数据用 refresh/invalidate/命令失效）；返回幂等 release（`observers--`，保留缓存；LRU 上限 128，仅 `observers===0` 时裁掉最旧）。**失败缓存不自动重试**：重挂载展示失败+重试，用户点重试/刷新才重新请求。测试：ready 缓存 release→re-retain 不发 load；failed 缓存 re-retain 不发 load；stale/invalidate 后才发。

- `refresh(def, params)`：`const entry = entries.get(def.key(params)); if (entry === undefined) return`；更新 `def/params`、`stale=false`、`start(entry,'refresh')`；`useQuery` 挂载时由 `retain` 保证 entry 存在，所以页面刷新按钮有效；不返回 Promise（调用方不要 `Promise.all`）。
- `start(entry, mode)`：若 `entry.inFlight` 已存在 → 复用同一 flight（单飞；显式 refresh 在飞行中也复用，不重复网络；忙碌由 `refreshing`/按钮 disabled 表达）。**进入 start 即 `entry.stale = false`**（R11-02：覆盖 invalidate/refresh/retry/首次加载；成功/失败均保持 false，ready/failed 缓存 re-retain 不再重复请求）；`generation=++entry.generation`；`controller=new AbortController()`；`publish`（refresh 有 data：保留 data + `refreshing:true` + 清 `refreshFailure`；无 data：`status:'loading'...`）；调用 `def.load(api, params, controller.signal)`（同步 throw 转 failure Result）。
- `.then(result)`：仅 `entry.generation === generation && entries.get(entry.key) === entry` 时接受；`cancelled` 不写错误（直接忽略）；成功→`status:'ready', data, failure:undefined, refreshFailure:undefined, refreshing:false, updatedAt:now()`；失败且有 data→保留 data、`refreshFailure:failure`、`refreshing:false`；失败且无 data→`status:'failed', failure`。旧响应/已失效 entry 一律丢弃。
- `.finally()`：仅当当前 generation 与 flight 仍匹配时清 `inFlight/controller`，旧请求不能清掉新 flight。
- `invalidate(tags)`：匹配 entries（**`all-data` 匹配 `DATA_TAGS` 全部数据 tag，包含 `params`**；`invalidate(['params'])` 只刷 params）；`generation++`、abort、清 `inFlight/controller`；`stale=true`；若 `observers>0` → 立即 `start(entry, data!==undefined ? 'refresh' : 'load')`；否则 **删除 entry**（下次挂载重新取，不保留旧数据）；notify 由 start/publish 触发。旧 promise 因 generation 不匹配丢弃。

- `subscribe(key, listener)` 按 key Set；`publish` 仅通知该 key；`dispose` abort 所有、清空 entries/listeners（之后 subscribe/retain 不产生异步副作用）。
- 测试不变量（`tests/client/query.test.ts`，纯 node:test，无 React）：首次 retain 单次 load；同 key 两 observer 单飞；release 后切回用缓存不重复请求；refresh 保留 data+refreshing、成功/失败处理；旧 stale 响应不覆盖新状态（deferred Promise 控制顺序）；invalidate 对 observed 刷新、unobserved 删除、in-flight abort 且旧结果丢弃；失败 initial 不自动重试；**invalidate→成功→release→re-retain 不二次 load**；**invalidate→失败→release→re-retain 不自动 load（仍 failed，需 retry/refresh）**；**refresh→release→re-retain 不 load**；retry 恢复；refresh 不存在 entry no-op；dispose 后无 notify/abort；cancelled 不产生用户错误。**快照对象不可变且引用稳定**（每次 publish 新对象；`peek` 返回同引用）。

### 4.2 查询目录（全部真实契约，不造字段）

```ts
// core/queries.ts（节选；完整清单与 API op 一一对应）
export const q = {
  overview: defineQuery({ id:'overview', tags:['overview'], key:()=> 'overview',
    load:(api,_p,signal)=> api.query('overview', undefined, { signal }) }),
  skillsList: defineQuery({ id:'skills.list', tags:['skills','overview'], key:()=> 'skills.list',
    load:(api,_p,signal)=> api.query('history.skills', undefined, { signal }) }),
  skillDetail: defineQuery({ id:'skill.detail', tags:['skill','skills'], key:(name:string)=> 'skill.detail:'+name,
    load:(api,name,signal)=> api.query('skills.detail', { name }, { signal }) }),
  skillVersions: defineQuery({ id:'skill.versions', tags:['skill','skills'], key:(name:string)=> 'skill.versions:'+name,
    load:(api,name,signal)=> api.query('history.versions', { name }, { signal }) }),
  skillDiff: defineQuery({ id:'skill.diff', tags:['skill'], key:(p:{name:string;v:number;against?:number})=> 'skill.diff:'+p.name+':'+p.v+':'+(p.against ?? ''),
    load:(api,p,signal)=> api.query('history.diff', p.against === undefined ? { name:p.name, v:p.v } : { name:p.name, v:p.v, against:p.against }, { signal }) }),
  skillBody: defineQuery({ id:'skill.body', tags:['skill'], key:(p:{name:string;v?:number})=> 'skill.body:'+p.name+':'+(p.v ?? ''),
    load:(api,p,signal)=> api.query('history.body', p.v === undefined ? { name:p.name } : { name:p.name, v:p.v }, { signal }) }),
  approvalAll: defineQuery({ id:'approval.all', tags:['approval'], key:()=> 'approval.all',
    load:(api,_p,signal)=> api.query('approval.pending', { status:'all' }, { signal }) }),
  approvalPreview: defineQuery({ id:'approval.preview', tags:['approval'], key:(id:string)=> 'approval.preview:'+id,
    load:(api,id,signal)=> api.query('approval.preview', { id }, { signal }) }),
  mergeView: defineQuery({ id:'merge.view', tags:['merge'], key:()=> 'merge.view',
    load:(api,_p,signal)=> api.query('merge.view', undefined, { signal }) }),
  mergeHistory: defineQuery({ id:'merge.history', tags:['merge'], key:()=> 'merge.history',
    load:(api,_p,signal)=> api.query('merge.history', undefined, { signal }) }),
  mergeBody: defineQuery({ id:'merge.body', tags:['merge'], key:(p:{id:string;name:string;side:'a'|'b'|'live'|'archive'})=> 'merge.body:'+p.id+':'+p.name+':'+p.side,
    load:(api,p,signal)=> api.query('merge.body', p, { signal }) }),
  memory: defineQuery({ id:'memory.view', tags:['memory','overview'], key:(kind:'memory'|'user')=> 'memory.view:'+kind,
    load:(api,kind,signal)=> api.query('memory.view', { kind }, { signal }) }),
  review: defineQuery({ id:'review.view', tags:['review','overview'], key:()=> 'review.view', load:(api,_p,signal)=> api.query('review.view', undefined, { signal }) }),
  curator: defineQuery({ id:'curator.view', tags:['curator','overview'], key:()=> 'curator.view', load:(api,_p,signal)=> api.query('curator.view', undefined, { signal }) }),
  maintenance: defineQuery({ id:'maintenance.view', tags:['maintenance','health','overview'], key:()=> 'maintenance.view', load:(api,_p,signal)=> api.query('maintenance.view', undefined, { signal }) }),
  healthRows: defineQuery({ id:'skillHealth.rows', tags:['health'], key:()=> 'skillHealth.rows', load:(api,_p,signal)=> api.query('skillHealth.rows', { limit: 200 }, { signal }) }),
  diagnostics: defineQuery({ id:'diagnostics.view', tags:['diagnostics'], key:()=> 'diagnostics.view', load:(api,_p,signal)=> api.query('diagnostics.view', undefined, { signal }) }),
  doctor: defineQuery({ id:'doctor.view', tags:['diagnostics'], key:()=> 'doctor.view', load:(api,_p,signal)=> api.query('doctor.view', undefined, { signal }) }),
  params: defineQuery({ id:'params.view', tags:['params'], key:(group?:string)=> 'params.view:'+(group ?? 'all'), load:(api,group,signal)=> api.query('params.view', group === undefined ? undefined : { group }, { signal }) }),
} as const
```
（实际 `queries.ts` 会集中定义所有 key/tag；以上为类型与 key 设计。`merge.rows` 使用下方 CursorCache。）

**共享缓存收益**：`overview` 页面用 `q.skillsList` 取最近更新（与技能库共用）；`q.approvalAll` 同时供壳角标/落点、overview 脚注（stale/expired 计数）、审批页；`q.mergeView` 供壳角标/落点、合并页；`health` 页复用 `q.maintenance`（信号事实）；设置页 `DiagnosticsCard` 复用 `q.diagnostics`；不再为同一数据发两次请求/维护多份缓存。

### 4.3 Merge 游标分页：`CursorCache`（纯 TypeScript；`useCursorQuery` 在 `workbench/hooks.tsx`）

`merge.rows` 是唯一 cursor 列表。**请求参数名是 `expired`（boolean），不是响应字段 `expiredOnly`**：`QueryParams['merge.rows'] = { queue?, expired?: boolean, cursor?, limit? }`。Cursor 维度/缓存 key 一律 `(queue, expired)`；UI state 仍可叫 `expiredOnly`，映射到参数 `expired: ui.merge.expiredOnly`。模块级稳定 descriptor：

```ts
// core/cursor.ts（纯）与 core/queries.ts（稳定常量）
export interface CursorPage<T> { readonly rows: readonly T[]; readonly nextCursor: string | null; readonly readAt?: number }
export interface CursorQueryDef<P, T> {
  readonly id: string
  readonly tags: readonly QueryTag[]
  key(params: P): string
  load(api: ClientApi, params: P, signal: AbortSignal): Promise<Result<CursorPage<T>>>
  next(api: ClientApi, params: P, cursor: string, signal: AbortSignal): Promise<Result<CursorPage<T>>>
}
export interface CursorSnapshot<T> {
  readonly pages: readonly CursorPage<T>[]
  readonly rows: readonly T[]            // 派生、按稳定 id 去重后的可见行
  readonly nextCursor: string | null
  readonly loading: boolean              // 首页
  readonly loadingMore: boolean
  readonly refreshing: boolean           // 已有 pages 的保留式刷新中（R6-04/R7）
  readonly failure: Failure | undefined
  readonly refreshFailure: Failure | undefined
  readonly moreFailure: Failure | undefined
  readonly updatedAt: number | undefined
}
export interface CursorCache {
  peek<T>(key: string): CursorSnapshot<T> | undefined
  subscribe(key: string, listener: () => void): () => void
  retain<P, T>(def: CursorQueryDef<P, T>, params: P): () => void
  refresh<P, T>(def: CursorQueryDef<P, T>, params: P): void
  loadMore<P, T>(def: CursorQueryDef<P, T>, params: P): void
  invalidate(tags: readonly QueryTag[] | 'all-data'): void
  dispose(): void
}
export interface CursorHandle<T> {
  readonly snapshot: CursorSnapshot<T>
  refresh(): void
  retry(): void          // 与 refresh 同函数（R8-02）
  loadMore(): void
  retryMore(): void      // 与 loadMore 同函数（R8-02）
}
export const EMPTY_CURSOR: CursorSnapshot<never> = { pages: [], rows: [], nextCursor: null, loading: true, loadingMore: false, refreshing: false, failure: undefined, refreshFailure: undefined, moreFailure: undefined, updatedAt: undefined } // R8-03：无缓存首帧=loading，避免先闪空态
export const mergeRowsDef: CursorQueryDef<{ readonly queue: MergeQueue; readonly expired: boolean }, MergeRow> = {
  id: 'merge.rows', tags: ['merge'],
  key: p => 'merge.rows:' + p.queue + ':' + String(p.expired),
  load: (api, p, signal) => api.query('merge.rows', { queue: p.queue, expired: p.expired }, { signal }).then(r => mapRowsResult(r)),
  next: (api, p, cursor, signal) => api.query('merge.rows', { queue: p.queue, expired: p.expired, cursor }, { signal }).then(r => mapRowsResult(r)),
}
```
`mapRowsResult` 把 `MergeRowsData` 映射为 `CursorPage<MergeRow>`（保留 `rows/nextCursor/readAt`）；`rows` 合并页按 `row.id` 去重（若新页与已加载重复则跳过）。**不变量（R6-04 定稿：refresh 保留旧页，不先清空）**：`CursorSnapshot` 增 `refreshing: boolean`；`retain` 挂载：无 pages → 首页 loading；有 pages 且 stale → preserve-refresh；ready/failed 重新挂载不自动请求（failed 无 pages 保留失败态，用户重试）；`loadMore` 仅 `nextCursor!==null && !loadingMore && !refreshing`，按 cursor 取下一页追加（成功 pages.append + 去重；失败保留 rows/nextCursor + `moreFailure`）；**`refresh`（首页）**：若当前 inFlight 是 refresh/首次加载 → 复用同一 flight（不重复网络）；若当前 inFlight 是 loadMore → abort loadMore、generation++ 并启动首页 refresh（保留旧 pages）；无 inFlight → abort 旧请求、generation++ 启动首页 load；**已有 pages 时保留 pages/rows/nextCursor 与旧 `updatedAt`，仅置 `refreshing:true`、清 `refreshFailure`、**`loadingMore:false`、清 `moreFailure`**（若 inFlight 是 loadMore：abort 旧请求、generation++、其旧结果/旧 finally 因 generation 不生效）；首页成功才原子替换 pages/rows/nextCursor/`updatedAt`，失败则保留旧 pages/rows/nextCursor 并置 `refreshFailure`、`refreshing:false`（不降级为无数据 failure）；无 pages 时正常 loading→ready/failure**；**`invalidate`**：observed → 同 refresh 语义（有 pages 保留式刷新、无 pages 首页加载；abort+generation++），unobserved → 删除缓存（切回重新取）；release 后保留 pages（跨视图恢复）；dispose abort/清空；旧结果/旧 finally 不覆盖新状态（generation 校验）。**`useCursorQuery(mergeRowsDef, {queue, expired})` 用模块级稳定 def**，hook effect 依赖 `[cursors, def, key]`（不是每次渲染新建 def/params；参数经 ref 取最新），避免渲染抖动/重复订阅。**测试（cursor.test.ts 必含）**：真实请求参数断言 `expired:true` 而非 `expiredOnly`（fake api 捕获 `params`）；`expired:false` 不传/传 false 均可；cursor 追加/去重/单飞/旧响应；**已有 2 页后 refresh 失败：pages/rows/nextCursor 原样保留 + refreshing false + refreshFailure 设置 + 不出现空 rows**；**refresh 成功后 pages 原子替换为最新首页且 `loadingMore:false`、`moreFailure:undefined`、`refreshing:false`**；**loadMore 飞行中触发 refresh：成功与失败两条路径结束后 `loadingMore:false`、`refreshing:false`、仍可继续 loadMore（失败保留旧 pages/nextCursor + refreshFailure；成功新 pages）**；无 pages 首次失败 `failure`；loadMore 失败保留 rows/nextCursor+moreFailure；invalidate observed 保留旧页直到新首页成功/失败仍保留、unobserved 删除；generation/abort 旧结果不覆盖；dispose；key 仅由 `(queue, expired)` 决定。

### 4.4 命令定义、结果规范化与失效（纯 `core/commands.ts`；执行器 `useCommands` 在 `workbench/hooks.tsx`）

**数据级结果也必须规范化（R2-04 修复）**：HTTP 成功不等于命令成功。`maintenance.run` 以成功 HTTP 返回 `{ok:false, code:'RUN_EXPIRED'...}`（超时）或 `{ok:false, skipped:'cancelled'}`；`curator.run` 同样可能 `skipped` 或 `{ok:false}`；`merge.decision` 返回 `{ok:boolean, message, code?}`。因此 `CommandDef.outcome` 是**必需/默认成功**的统一业务判定，执行器不再只检查 HTTP `Result.ok`：

```ts
// core/commands.ts（纯；无 React）
export type NoticeTone = 'ok' | 'error' | 'info'
export interface Notice { readonly tone: NoticeTone; readonly text: string }
export interface CommandOutcome {
  readonly status: 'ok' | 'partial' | 'failed' | 'neutral' // partial: 已执行但部分失败（仍调用 onSuccess 让页面展示结果卡）；neutral: 跳过/取消（不报失败、不失效）
  readonly code?: string
  readonly noticeKey?: MessageKey
  readonly noticeParams?: MessageParams
  readonly noticeTone?: NoticeTone
  /** 覆盖默认失效：null=不失效；未提供时：ok/partial 用 def.invalidate(data)，failed 用 isRecoverable(code)?'all-data':null，neutral=null */
  readonly invalidate?: readonly QueryTag[] | 'all-data' | null
}
export interface CommandHandlers<R> {
  readonly onSuccess?: (result: R) => void | Promise<void>
  readonly onFailure?: (failure: Failure) => void | Promise<void>
}
export interface CommandsHandle {
  readonly busy: string | null
  readonly notice: Notice | null
  readonly setNotice: (notice: Notice | null) => void
  readonly clearNotice: () => void
  readonly run: <P, R>(def: CommandDef<P, R>, params: P, handlers?: CommandHandlers<R>) => Promise<R | undefined>
}
export interface CommandDef<P, R> {
  readonly id: string
  run(api: ClientApi, params: P): Promise<Result<R>> // R14-01：接口方法签名不能带 readonly（TS1024）；属性写法才可 readonly
  /** 业务结果规范化；缺省视为 {status:'ok'}。所有非成功/跳过/部分结果必须在这里声明，页面不在 onSuccess 外另判。 */
  readonly outcome?: (result: R) => CommandOutcome
  readonly invalidate: (result: R) => readonly QueryTag[] | 'all-data' | null
  /** 失败（HTTP Result.ok=false / def.run 抛错）时显式失效策略（R3-04）：默认 isRecoverable(code)?'all-data':null；可强制 'all-data' 或 null。 */
  readonly failureInvalidate?: (failure: Failure) => readonly QueryTag[] | 'all-data' | null
  readonly busyKey?: (params: P) => string
}
export function defineCommand<P, R>(def: CommandDef<P, R>): CommandDef<P, R> { return def }


export const RECOVER_CODES = new Set(['PROPOSAL_STALE','PROPOSAL_EXPIRED','PLAN_NOT_APPLICABLE','STALE_VERSION','STALE','RUN_EXPIRED','RUN_NOT_ACTIVE'])
export function isRecoverable(code: string | undefined): boolean {
  return code !== undefined && (RECOVER_CODES.has(code) || categoryOf(code) === 'stale' || categoryOf(code) === 'notFound')
}
```
**三个数据级特例（模块级稳定定义，放 `workbench/commands.ts`/`models/commands.ts`：纯 TS、无 React、可单测；依赖 core 类型与 `normalizeCuratorRun`，不让 core 反向依赖 models）**：
- `maintenanceRunDef(mode: 'run'|'facts')`（两个模块常量，`busyKey:'run'|'facts'`；`failureInvalidate: f => isRecoverable(f.code) ? 'all-data' : null`）：`outcome(data)`：用**静态 key 映射**（`skipped==='cancelled' ? 'maintenance.skipped.cancelled' : ...`，不拼动态 `MessageKey` 字符串；R3-09）：`skipped==='cancelled'` → `{status:'neutral', noticeTone:'info', noticeKey:'maintenance.skipped.cancelled', invalidate:null}`；`skipped==='cooldown'|'already-running'` → `{status:'failed', code:'RUN_SKIPPED', noticeTone:'error', noticeKey: skipped==='cooldown' ? 'maintenance.skipped.cooldown' : 'maintenance.skipped.already-running', invalidate:null}`；`data.ok===false` → `{status:'failed', code: data.code, noticeTone:'error', noticeKey: data.code==='RUN_EXPIRED' ? 'maintenance.failed.expired' : 'maintenance.failed.generic', invalidate:null}`（**真实路径：routes 直接返回 maintenance.run 结果，HTTP 成功 + data.ok=false 可达；超时/取消都不得报成功、不失效**）；否则成功 → `{status:'ok', noticeTone:'ok', noticeKey: mode==='facts' ? 'maintenance.done.facts' : 'maintenance.done.report', invalidate: mode==='facts' ? ['maintenance','health','overview'] : 'all-data'}`。`def.invalidate = () => 'all-data'`（仅 ok 缺省用；failed/neutral 由 verdict.invalidate 显式 null 覆盖）。
- `curatorRunDef`（**真实 envelope**：routes 用 `serviceResult` 包装，`ok:false` 变成 HTTP `Result.ok===false` 失败 envelope，`data.ok===false` 在正常路由不可达——**删除该不可达分支**；`failureInvalidate: () => 'all-data'`，即使 `PLAN_INVALID` 等不可恢复失败也强制重取 `curator.view`/概览，避免运行记录停在旧状态，R3-04）：`const r = normalizeCuratorRun(data)`；`r.skipped !== undefined` → `{status:'neutral', noticeTone:'info', noticeKey: CURATOR_SKIP_KEYS[r.skipped] ?? 'curator.skipped.generic', invalidate:null}`（**R6-03**：`outcome(result)` 没有 lang/t，不能调用 `skippedText(lang, reason)`，也不能把裸码/MessageKey 塞进模板参数；**静态映射整句 `MessageKey`（R7-07：按真实 `domain/curator/service.ts` gates 值表）**：`already-running→curator.skipped.alreadyRunning`（“已有整理在运行，请等它结束。”）、`paused→curator.skipped.paused`（“自动整理已暂停。”）、`interval→curator.skipped.interval`（“整理间隔还没到，稍后会自动开始。”）、`active-session→curator.skipped.activeSession`（“当前对话还在进行，等空闲后会自动整理。”）、`first-run-deferred→curator.skipped.firstRunDeferred`（“首次整理稍后开始，无需操作。”）；未知码→`curator.skipped.generic` 本地化通用句“本次整理没有执行，请稍后再试。”；不再列不会由 curator 产生的 `cancelled/cooldown/not-due/no-candidates`；**原码不进 notice**，仅调试/技术详情可见；不使用 `curator.run.skipped`/`skippedText`；单测 `already-running`、全表、未知码）
；`r.failed.length>0` → `{status:'partial', noticeTone:'error', noticeKey:'curator.run.partial', invalidate:'all-data'}`（onSuccess 仍调用展示结果卡）；否则 `{status:'ok', noticeTone:'ok', noticeKey:'curator.run.done', invalidate:'all-data'}`。HTTP 失败（含 `PLAN_INVALID`）走统一失败分支：错误 notice + onFailure + `failureInvalidate('all-data')`；测试用**真实 envelope 形状**的 fake Result（`{ok:false,failure:{kind:'refused',code:'PLAN_INVALID'}}`）验证刷新，而非只测假 data.ok=false。
- `mergeDecisionDef`（routes 同样经 `serviceResult`；`data.ok===false` 仅作防御分支保留并注明真实路由通常转为失败 envelope；`failureInvalidate: () => 'all-data'`）：`outcome(data)`：`data.ok===false` → 防御 `{status:'failed', code:data.code, noticeTone:'error', invalidate:'all-data'}`；`data.ok===true` → `{status:'ok', invalidate:'all-data'}`。HTTP 失败（session 类 code 等）走统一失败分支：`onFailure` 设 `sessionHint`/显示 `merge.session.note`（不重试/不假成功）+ `failureInvalidate('all-data')` 始终重取。测试：真实 envelope `SESSION_REQUIRED`、`PLAN_INVALID`、`PROPOSAL_EXPIRED` 均刷新；防御 data.ok=false 单测；ok 成功。
- 其余命令（approval.*、history.undo、skills.*、curator.pause/suppress/unsuppress、maintenance.cancel/handoff）无 `outcome`（默认 ok）；`def.invalidate = () => 'all-data'`；`failureInvalidate` 缺省用 `isRecoverable(code)?'all-data':null`；`approval.*`、`skills.*`、`history.undo`、`curator.pause/suppress/unsuppress` 显式 `failureInvalidate: () => 'all-data'`（失败后重取恢复）；`maintenance.handoff`/`maintenance.cancel` 按旧行为列表并测试（失败也刷新状态时显式 all-data）；不得在页面里另判 HTTP `ok`。
- **执行器 `useCommands` 统一流程（§5.2 代码；以代码为准）**：① HTTP `Result.ok===false` 或 `def.run` 抛错 → 错误 notice（`failureLine`）、`onFailure`（隔离异常）、`doInvalidate(failureTags(failure))`（`def.failureInvalidate` 优先，否则 `isRecoverable(code)?'all-data':null`）、返回 undefined；② HTTP ok → `verdict = outcome?.(data) ?? {status:'ok'}`；③ `failed`：错误 notice（`verdict.noticeKey` 本地化或 `failureLine`）、`onFailure`、按 `verdict.invalidate` 或 `failureTags(failure)` 失效、返回 undefined；④ `neutral`：info notice、不调 onSuccess/onFailure、按 `verdict.invalidate`（默认 null）失效、返回 undefined；⑤ `ok`/`partial`：按 `verdict.noticeKey` 设 notice，`alive` 时执行 `onSuccess`（异常隔离、不改变结果），计算 `verdict.invalidate ?? def.invalidate(data)` 并失效（即使 handler 抛错/卸载也执行），返回 data；⑥ `outcome`/`invalidate`/`notice`/handler 异常各自 catch/log，不伪装 server failure、不跳过失效（R3-09）；`def.run` 之外的异常不再进入 server-failure catch。
- `useCommands` 实现见 §5.2；队列/StrictMode/卸载语义：effect 内 `alive=true`；`alive=false` 不 setState/不调用页面 handlers，但失效仍执行（当前观察者刷新；未观察域丢弃）；命令不抛错、返回 `R|undefined`。测试（纯 fake api，无 React）：maintenance.run 超时 `ok:false/RUN_EXPIRED`、取消、cooldown、already-running、run 成功、facts 成功（断言失效 tags/noticeKey、无成功提示）；curator.run skipped/partial/ok + 真实 envelope `PLAN_INVALID` 失败仍失效；merge.decision 真实 envelope session/不可恢复失败仍失效 + 防御 ok:false + ok；handler 抛错仍 ok 且失效执行；outcome 抛错记录并默认 ok；onFailure 抛错不掩盖错误；可恢复失败触发 all-data；卸载后仍失效；每个 command 的失效/不失效映射。

### 4.5 API/错误/格式基础（重写而非搬运）

- `core/api.ts`：typed `query(op, params?, {signal}?)` / `command(op, params)`；`api.ts` 的 op/DTO 类型从 `../shared/contract.ts` import（只读契约）；不复制 DTO 定义；泛型 `QueryData`/`CommandData` 映射保留语义。每个 query 调用传 `{signal}`；命令不传。
- `core/errors.ts`：沿用/重写 `ERROR_CATEGORY`（对 `ERROR_CODES` 完整性做编译期/测试穷尽）、`EXTRA_CATEGORY`、`categoryOf`、`errorCodeText`、`describeFailure`、`failureLine`；新增 `cancelled` 文案；不把 raw `message` 当主句；未知 code fallback `error.cat.unknown`。
- `core/format.ts`：`formatDateTime(ms)` = `YYYY-MM-DD HH:mm` 本地时间；`formatDate`；`ageBucket`/`timeAgoText`/`approvalAgeText`；`displayValue`；`graphemeCount(text)` / `graphemeParts(text)`（与后端 `domain/text-metrics` 同口径：`Intl.Segmenter(undefined,{granularity:'grapheme'})`，缺失时回退 code point；供 merge 字数/节选、description 字数用，emoji/组合字符不偏差）；`graphemeExcerpt(text, n)`；`clamp`/`percent`。
纯函数测试，固定时间/时区（测试用 UTC 常量，页面用本地时间；capture 基线固定 Asia/Shanghai）。
- `core/diff.ts`：从旧 `format.ts` 独立出来的 `lineDiff`/`groupHunksByPath`/`previewFileBlock`，保留旧行为语义（有界 diff、truncated、binary summary）并加测试；`DiffRows` 纯渲染组件在 `ui`/`pages` 里消费。

## 5. UI 状态存储与工作台壳（`workbench/`）

### 5.1 统一 UI 状态（跨视图保留，替代“隐藏保活”）

```ts
// workbench/ui-state.ts（纯 store，无 React）
export type WorkbenchViewId = 'overview' | 'skills' | 'memory' | 'review' | 'approval' | 'merge' | 'curator' | 'maintenance' | 'health' | 'diagnostics'
export type SkillFilter = 'all' | 'attention' | 'pinned' | 'archived'
export type MergeQueue = 'verify' | 'pending' | 'fuse' | 'skipped'
export type HealthFilter = 'all' | 'attention' | 'unreadable' | 'healthy'
export type DiagnosticsTab = 'run' | 'doctor' | 'params'
export interface FocusRequest {
  readonly seq: number
  readonly target: 'page' | 'skillDetail'
  readonly view: WorkbenchViewId
}
export interface WorkbenchUiState {
  readonly shell: {
    readonly view: WorkbenchViewId
    readonly explicitChoice: boolean   // 用户手动选过视图后，首屏自动落点不再改视图
    readonly landingSettled: boolean
    readonly helpOpen: boolean
    readonly focusRequest: FocusRequest | null // 内容链接/空态 CTA 的焦点交接；nav 点击清空
  }
  readonly examples: { readonly overview: boolean; readonly skills: boolean; readonly health: boolean }
  readonly skills: {
    readonly query: string
    readonly filter: SkillFilter
    readonly selected: string | null
    readonly detailOpen: boolean       // 窄屏列表↔详情；宽屏始终显示选中项
    readonly limit: number
    readonly openVersion: { readonly v: number; readonly mode: 'diff' | 'body' } | null
    // descExpanded / armed / undoArmed 为 SkillDetail 局部状态（随技能切换/key 重置），不进 UiStore
  }
  readonly memory: { readonly kind: 'memory' | 'user' }
  readonly approval: { readonly filter: 'all' | 'expired'; readonly limit: number; readonly openPreviewId: string | null }
  readonly merge: {
    readonly queue: MergeQueue
    readonly expiredOnly: boolean      // UI 名称；请求/缓存层映射为 expired:boolean
    readonly openRowId: string | null
    readonly pairOpen: boolean
    readonly excerptExpanded: boolean // 被节选侧全文是否展开（节选侧由 mergeSides 推导；切行/切队列重置 false）
    readonly historyOpen: boolean
  }
  readonly curator: {
    readonly runResult: CuratorRunResult | null
    readonly suppressTarget: string | null
    readonly suppressReason: string
  }
  readonly maintenance: { readonly handoffPrompt: string; readonly signalsExpanded: boolean }
  readonly health: { readonly filter: HealthFilter; readonly query: string; readonly signalsExpanded: boolean }
  readonly diagnostics: { readonly tab: DiagnosticsTab; readonly paramGroup: string; readonly rawOpen: boolean }
  readonly settings: { readonly openCards: readonly string[] }
}
export const INITIAL_UI_STATE: WorkbenchUiState = {
  shell: { view: 'overview', explicitChoice: false, landingSettled: false, helpOpen: false, focusRequest: null },
  examples: { overview: false, skills: false, health: false },
  skills: { query: '', filter: 'all', selected: null, detailOpen: false, limit: 20, openVersion: null },
  memory: { kind: 'memory' },
  approval: { filter: 'all', limit: 15, openPreviewId: null },
  merge: { queue: 'pending', expiredOnly: false, openRowId: null, pairOpen: true, excerptExpanded: false, historyOpen: false },


  curator: { runResult: null, suppressTarget: null, suppressReason: '' },
  maintenance: { handoffPrompt: '', signalsExpanded: false },
  health: { filter: 'all', query: '', signalsExpanded: false },
  diagnostics: { tab: 'run', paramGroup: '', rawOpen: false },
  settings: { openCards: [] },
}
export interface UiStore {
  getState(): WorkbenchUiState
  subscribe(listener: () => void): () => void
  patch<K extends keyof WorkbenchUiState>(slice: K, patch: Partial<WorkbenchUiState[K]>): void
}
export function createUiStore(initial: WorkbenchUiState = INITIAL_UI_STATE): UiStore {
  let state = initial
  const listeners = new Set<() => void>()
  return {
    getState: () => state,
    subscribe: (listener) => { listeners.add(listener); return () => { listeners.delete(listener) } },
    patch: (slice, patch) => {
      const prev = state[slice] as Record<string, unknown>
      const nextPatch = patch as Record<string, unknown>
      if (Object.keys(nextPatch).every(k => prev[k] === nextPatch[k])) return
      state = { ...state, [slice]: { ...prev, ...nextPatch } } as WorkbenchUiState // 计算键展开在 strict 下需断言为整体状态类型
      for (const listener of [...listeners]) listener()
    },
  }
}
```
`useUi<K extends keyof WorkbenchUiState>(slice: K): [WorkbenchUiState[K], (patch: Partial<WorkbenchUiState[K]>) => void]` 定义在 `workbench/hooks.tsx`（`useSyncExternalStore(ui.subscribe, () => ui.getState()[slice], ...)`；slice 仅在 patch 时变引用；`patch` 用 `useCallback`）；`createUiStore` 纯逻辑可单测（`tests/client/store.test.ts` 重写为新 UiStore 测试）。

**跨页状态保留清单**：skills 搜索/筛选/选中/limit/版本面板；approval 筛选/limit/预览 id；merge 队列/只看过期（映射 `expired`）/pair/B 全文/历史面板；curator 本次运行结果/抑制表单；maintenance handoff prompt/信号展开；health 筛选/搜索/信号展开；memory tab；diagnostics tab/参数分组/raw 展开；overview/skills/health 例子展开；settings 展开卡。`merge.rows` 已加载页由 `CursorCache` 保留。**不保留**：armed/撤销确认、`descExpanded`（SkillDetail 局部，随 `key={selected}` 重置）；未提交设置草稿（平台设置壳关闭/切走丢弃，同一卡内切换不丢）；临时 notice 随视图卸载消失。滚动位置存 `runtime.scrollMemory: Map<WorkbenchViewId, number>`（非响应式；页面切换保存/恢复，dispose 清空）。

### 5.2 运行时 Context 与 React hooks（全部在 `workbench/hooks.tsx`）

```tsx
// workbench/runtime.tsx
export interface Runtime {
  readonly api: ClientApi
  readonly queries: QueryClient
  readonly cursors: CursorCache
  readonly ui: UiStore
  readonly chat: ChatPort
  readonly sessionId: () => string | undefined
  readonly configForms: ConfigFormsPort
  readonly layout: LayoutPort
  readonly language: LanguageReader
  readonly invalidate: (tags: readonly QueryTag[] | 'all-data') => void
  readonly isRecoverable: (code: string | undefined) => boolean
  readonly now: () => number
  readonly scrollMemory: Map<WorkbenchViewId, number>
  readonly nextFocusSeq: () => number
  /** 写 shell.focusRequest={seq:nextFocusSeq(),target,view}；Root openView/openSkill 与 Settings 打开诊断统一使用。 */
  requestFocus(target: 'page' | 'skillDetail', view: WorkbenchViewId): void
  /** 仅当当前 focusRequest.seq===seq 时清空（避免清掉新请求）。 */
  clearFocus(seq: number): void
  dispose(): void
}
const RuntimeContext = createContext<Runtime | undefined>(undefined)
export function RuntimeProvider(props: { readonly runtime: Runtime; readonly children: ReactNode }): ReactNode {
  return createElement(RuntimeContext.Provider, { value: props.runtime }, props.children)
}
export function useRuntime(): Runtime {
  const runtime = useContext(RuntimeContext)
  if (runtime === undefined) throw new Error('evolution-ui: RuntimeProvider missing')
  return runtime
}
export function useLang(): Lang {
  const { language } = useRuntime()
  return useSyncExternalStore(language.subscribe, language.current, language.current)
}
export function useT(): Translate {
  const lang = useLang()
  return useMemo(() => makeT(lang), [lang])
}
```

`workbench/hooks.tsx` 中其余 hooks（**唯一允许 import React hooks 的层**；`core`/`platform` 保持纯）：

```tsx
import { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'

import { LOADING, type QueryHandle, type QuerySnapshot, type QueryDef, type QueryTag } from '../core/query.ts'
import { makeT } from '../i18n/index.ts'
import { attachConfigForm } from '../platform/config-forms.ts'
import type { ConfigFormSnapshotLike } from '../platform/context.ts' // R13-01：该类型声明在 context.ts；config-forms.ts 不 re-export，hooks 必须直接从 context 导入
import { useRuntime } from './runtime.tsx' // R12：hooks 内 useQuery/useCursorQuery/useUi/useCommands/useConfigForm 均调用
import type { WorkbenchUiState } from './ui-state.ts'
import { EMPTY_CURSOR, type CursorHandle, type CursorQueryDef, type CursorSnapshot } from '../core/cursor.ts'
import type { CommandDef, CommandHandlers, CommandOutcome, CommandsHandle, Notice } from '../core/commands.ts'
import type { Failure, Result } from '../core/errors.ts'
import { failureLine } from '../core/errors.ts'
import type { Lang } from '../i18n/rows.ts'

/** 查询：订阅 key + 挂载期 retain；params 经 ref 取最新，effect 只依赖稳定 key/def。 */
export function useQuery<P, T>(def: QueryDef<P, T>, params: P): QueryHandle<T> {
  const { queries } = useRuntime()
  const key = def.key(params)
  const paramsRef = useRef(params); paramsRef.current = params
  const subscribe = useCallback((cb: () => void) => queries.subscribe(key, cb), [queries, key])
  const getSnapshot = useCallback(() => queries.peek<T>(key) ?? (LOADING as QuerySnapshot<T>), [queries, key])
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  useEffect(() => queries.retain(def, paramsRef.current), [queries, def, key])
  const refresh = useCallback(() => { queries.refresh(def, paramsRef.current) }, [queries, def, key])
  return { snapshot, refresh, retry: refresh }
}

/** Cursor：def 必须模块级稳定（mergeRowsDef）；params 经 ref；key 由 (queue, expired) 决定。 */
export function useCursorQuery<P, T>(def: CursorQueryDef<P, T>, params: P): CursorHandle<T> {
  const { cursors } = useRuntime()
  const key = def.key(params)
  const paramsRef = useRef(params); paramsRef.current = params
  const subscribe = useCallback((cb: () => void) => cursors.subscribe(key, cb), [cursors, key])
  const getSnapshot = useCallback(() => cursors.peek<T>(key) ?? (EMPTY_CURSOR as CursorSnapshot<T>), [cursors, key])
  const snapshot = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
  useEffect(() => cursors.retain(def, paramsRef.current), [cursors, def, key])
  const refresh = useCallback(() => { cursors.refresh(def, paramsRef.current) }, [cursors, def, key])
  const loadMore = useCallback(() => { cursors.loadMore(def, paramsRef.current) }, [cursors, def, key])
  return { snapshot, refresh, retry: refresh, loadMore, retryMore: loadMore }
}

/** UI 状态 slice（slice 对象引用稳定；patch 稳定）。 */
export function useUi<K extends keyof WorkbenchUiState>(slice: K): [WorkbenchUiState[K], (patch: Partial<WorkbenchUiState[K]>) => void] {
  const { ui } = useRuntime()
  const getSnapshot = useCallback(() => ui.getState()[slice], [ui, slice])
  const value = useSyncExternalStore(ui.subscribe, getSnapshot, getSnapshot)
  const patch = useCallback((p: Partial<WorkbenchUiState[K]>) => { ui.patch(slice, p) }, [ui, slice])
  return [value, patch]
}

/** configForms 稳定快照订阅（代码见 §3.3）：form 缺失时也无条件订阅 seat，晚绑定/替换可自愈。 */
// useConfigForm 真实实现见 §3.3（useState + attachConfigForm）；此处不再重复定义，避免 TS2323/TS2393（R14-02）
```

**`useCommands`（StrictMode/卸载/handler 异常隔离/失败失效策略版；配合 §4.4 outcome；R3-04/R3-09/R3-12 修复）**：

```tsx
export function useCommands(lang: Lang): CommandsHandle {
  const runtime = useRuntime()
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<Notice | null>(null)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const alive = useRef(true)
  const t = useMemo(() => makeT(lang), [lang])
  useEffect(() => {
    alive.current = true // StrictMode 二次挂载/effect 重跑后恢复
    return () => { alive.current = false }
  }, [])
  const invokeHandler = useCallback(async <A,>(handler: ((arg: A) => void | Promise<void>) | undefined, arg: A): Promise<void> => {
    if (handler === undefined || !alive.current) return
    try { await handler(arg) } catch (error) { console.error('evolution-ui: command UI handler failed', error) }
  }, [])
  const run = useCallback(<P, R>(def: CommandDef<P, R>, params: P, handlers?: CommandHandlers<R>): Promise<R | undefined> => {
    const key = def.id + ':' + (def.busyKey?.(params) ?? '')
    const showNotice = (tone: Notice['tone'], text: string | undefined): void => {
      if (alive.current && text !== undefined && text !== '') setNotice({ tone, text })
    }
    const outcomeNotice = (o: CommandOutcome): string | undefined => o.noticeKey === undefined ? undefined : t(o.noticeKey, o.noticeParams)
    const doInvalidate = (tags: readonly QueryTag[] | 'all-data' | null | undefined): void => {
      if (tags === null || tags === undefined) return
      try { runtime.invalidate(tags) } catch (error) { console.error('evolution-ui: invalidate after command failed', error) }
    }
    const failureTags = (failure: Failure): readonly QueryTag[] | 'all-data' | null => {
      if (def.failureInvalidate !== undefined) { try { return def.failureInvalidate(failure) } catch (error) { console.error('evolution-ui: failureInvalidate threw', error); return 'all-data' } }
      return runtime.isRecoverable(failure.code) ? 'all-data' : null
    }
    const perform = async (): Promise<R | undefined> => {
      if (alive.current) { setBusy(key); setNotice(null) }
      // ① 仅 def.run 的 reject 归为“命令未送达/意外失败”；outcome/invalidate/handler 的异常另分级处理（R3-09）。
      let result: Result<R>
      try {
        result = await def.run(runtime.api, params)
      } catch (error) {
        const failure: Failure = { kind: 'server', status: 0, message: error instanceof Error ? error.message : String(error) }
        showNotice('error', failureLine(lang, failure, 'action'))
        await invokeHandler(handlers?.onFailure, failure)
        doInvalidate(failureTags(failure))
        if (alive.current) setBusy(null)
        return undefined
      }
      try {
        if (!result.ok) {
          showNotice('error', failureLine(lang, result.failure, 'action'))
          await invokeHandler(handlers?.onFailure, result.failure)
          doInvalidate(failureTags(result.failure))
          return undefined
        }
        // ② outcome 是纯函数；它抛错属于代码缺陷：记录并退回默认 ok，不伪装成服务端失败，也不跳过失效。
        let verdict: CommandOutcome
        try { verdict = def.outcome?.(result.data) ?? { status: 'ok' } }
        catch (error) { console.error('evolution-ui: command outcome evaluator failed', error); verdict = { status: 'ok' } }
        let text: string | undefined
        try { text = outcomeNotice(verdict) } catch (error) { console.error('evolution-ui: command notice failed', error); text = undefined }
        if (verdict.status === 'failed') {
          const failure: Failure = { kind: 'refused', status: 0, ...(verdict.code === undefined ? {} : { code: verdict.code }), message: verdict.code ?? 'refused' }
          showNotice(verdict.noticeTone ?? 'error', text ?? failureLine(lang, failure, 'action'))
          await invokeHandler(handlers?.onFailure, failure)
          doInvalidate(verdict.invalidate !== undefined ? verdict.invalidate : failureTags(failure))
          return undefined
        }
        if (verdict.status === 'neutral') {
          if (text !== undefined) showNotice(verdict.noticeTone ?? 'info', text)
          doInvalidate(verdict.invalidate !== undefined ? verdict.invalidate : null)
          return undefined
        }
        // ok / partial
        if (text !== undefined) showNotice(verdict.noticeTone ?? (verdict.status === 'ok' ? 'ok' : 'error'), text)
        if (alive.current) await invokeHandler(handlers?.onSuccess, result.data) // partial 也展示结果卡；异常隔离
        let tags: readonly QueryTag[] | 'all-data' | null
        if (verdict.invalidate !== undefined) tags = verdict.invalidate
        else {
          try { tags = def.invalidate(result.data) } catch (error) { console.error('evolution-ui: command invalidate evaluator failed', error); tags = 'all-data' }
        }
        doInvalidate(tags) // 即使 handler 抛错/已卸载仍执行
        return result.data
      } finally {
        if (alive.current) setBusy(null)
      }
    }
    const next = queue.current.then(perform, perform)
    queue.current = next.then(() => undefined, () => undefined)
    return next
  }, [runtime, lang, invokeHandler, t])
  return { busy, notice, setNotice, clearNotice: useCallback(() => { setNotice(null) }, []), run }
}
```
- 说明：`outcomeNotice` 的 `noticeKey` 为静态 `MessageKey`（R3-09：避免动态拼接；`maintenanceRunDef` 用条件字面量/静态表，不 cast）；`t(o.noticeKey, o.noticeParams)` 类型安全。`try` 仅包 `def.run`；`result.ok` 后的 outcome/invalidate/handler 异常各自 catch/log，**不会**被当成 server failure 或跳过失效；`runtime.invalidate` 抛错仅记录。`def.run` reject 与 HTTP `Result.ok===false` 都走 `failureTags(failure)`（`failureInvalidate` 或 recoverable 默认）；`curator.run`/`merge.decision` 设 `failureInvalidate: () => 'all-data'`（R3-04 真实 envelope 失败也刷新）；`maintenance.run` 仅可恢复码刷新。`onSuccess` 只做 UI 后处理；`onFailure` 只做 UI 标记；`notice` 仅 alive 更新；`CommandsHandle`/`Notice` 从 `core/commands.ts` 导出（`Notice` 支持 ok/error/info）。

```tsx
// R14-02：hooks 续段（useMediaQuery/useElementWidth/useSplitNarrow/WorkbenchLayoutContext/useWorkbenchCompact）须在围栏内
/** 媒体查询：无 window/matchMedia 时返回 false；订阅 change 并在清理时 removeListener/removeEventListener。仅用于非布局场景；布局/窄屏一律不用 viewport 查询（R7）。 */
export function useMediaQuery(query: string): boolean {
  const get = (): boolean => typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia(query).matches : false
  const subscribe = useCallback((cb: () => void) => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {}
    const mql = window.matchMedia(query)
    mql.addEventListener?.('change', cb)
    return () => { mql.removeEventListener?.('change', cb) }
  }, [query])
  return useSyncExternalStore(subscribe, get, () => false)
}
/** 元素实际 inline-size（callback ref + ResizeObserver；R8-01 修复晚挂载：节点挂载/卸载即重新观察，绝不因首帧 ref.current===null 永久失明；无 RO 退化 window resize）。返回 [ref,width]。 */
export function useElementWidth<T extends Element>(): readonly [(node: T | null) => void, number] {
  const [node, setNode] = useState<T | null>(null)
  const [width, setWidth] = useState(0)
  const bind = useCallback((el: T | null) => { setNode(el) }, [])
  useLayoutEffect(() => {
    if (node === null) { setWidth(0); return }
    const read = (): void => { setWidth(node.getBoundingClientRect().width) }
    read()
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', read); return () => { window.removeEventListener('resize', read) } }
    const ro = new ResizeObserver(read); ro.observe(node)
    return () => { ro.disconnect() }
  }, [node])
  return [bind, width] as const
}
/** Skills 单/双栏：返回 [callbackRef, narrow]；split 实际宽 <720 → 单栏（列表↔详情）；晚挂载（空库→有数据/重试成功）也观察；不读 viewport。 */
export function useSplitNarrow(): readonly [(node: HTMLDivElement | null) => void, boolean] {
  const [bind, width] = useElementWidth<HTMLDivElement>()
  return [bind, width > 0 && width < 720] as const
}
/** R9：workbench 实际 compact 状态（ResizeObserver，Root Provider）供 Skills 与 compact 布局共用；不用 viewport。 */
export const WorkbenchLayoutContext = createContext<boolean>(false)
export function useWorkbenchCompact(): boolean { return useContext(WorkbenchLayoutContext) }
```
`useArmed(key)` 为页面局部：`const [armed,setArmed]=useState<string|null>(null); useEffect(()=>()=>setArmed(null),[])`（实际用 `useState` 即可；卸载即失效；不跨视图）。所有异步回调遵守 `alive`；`useConfigForm`/`useUi`/`useQuery` 快照均引用稳定；hooks 行为由真实浏览器 walkthrough 验证（Node 单测只测纯 core/platform）。

### 5.3 `WorkbenchRoot.tsx`：壳、落点、角标、帮助、焦点交接与视图渲染

```tsx
export function WorkbenchRoot(): ReactNode {
  const runtime = useRuntime()
  const t = useT()
  const [shell, patchShell] = useUi('shell')
  // R7：布局切换按 workbench 实际 inline-size（ResizeObserver），不按 viewport；<860 → data-layout="compact"
  const rootRef = useRef<HTMLElement | null>(null)
  const [compact, setCompact] = useState(false)
  useLayoutEffect(() => {
    const el = rootRef.current
    if (el === null) return
    const read = (): void => { setCompact(el.getBoundingClientRect().width < 860) }
    read()
    if (typeof ResizeObserver === 'undefined') { window.addEventListener('resize', read); return () => { window.removeEventListener('resize', read) } }
    const ro = new ResizeObserver(read); ro.observe(el)
    return () => { ro.disconnect() }
  }, [])

  const approvalAll = useQuery(q.approvalAll, undefined)
  const mergeView = useQuery(q.mergeView, undefined)
  const counts = useMemo<LandingCounts>(() => ({
    pending: approvalAll.snapshot.data === undefined ? undefined : pendingApprovalCount(approvalAll.snapshot.data.rows),
    merge: mergeView.snapshot.data === undefined ? undefined : mergePendingCount(mergeView.snapshot.data.counts),
  }), [approvalAll.snapshot.data, mergeView.snapshot.data])

  useEffect(() => { // 首屏落点：只在用户未手动选择、尚未结算时应用；未知计数不决定。
    if (shell.landingSettled) return
    const target = resolveLanding(counts)
    if (target === undefined) return
    if (shell.explicitChoice) { patchShell({ landingSettled: true }); return }
    patchShell(target === 'overview' ? { landingSettled: true } : { view: target, landingSettled: true })
  }, [shell.landingSettled, shell.explicitChoice, counts, patchShell])

  // 统一走 Runtime 的 requestFocus/clearFocus（与 Settings 的 openDiagnostics 共用同一实现，避免双份）
  const requestFocus = useCallback((target: 'page' | 'skillDetail', view: WorkbenchViewId): void => { runtime.requestFocus(target, view) }, [runtime])
  const clearFocus = useCallback((seq: number): void => { runtime.clearFocus(seq) }, [runtime])

  const openView = useCallback((view: WorkbenchViewId, opts?: { readonly focusHeading?: boolean; readonly resetSkills?: boolean }): void => {
    if (opts?.resetSkills === true) runtime.ui.patch('skills', { query: '', filter: 'all', limit: PAGE_SIZE, selected: null, detailOpen: false, openVersion: null })
    patchShell({ view, explicitChoice: true, landingSettled: true, helpOpen: false, ...(opts?.focusHeading === true ? {} : { focusRequest: null }) })
    if (opts?.focusHeading === true) requestFocus('page', view)
  }, [patchShell, requestFocus, runtime])

  const openSkill = useCallback((name: string): void => {
    runtime.ui.patch('skills', { selected: name, detailOpen: true, query: '', filter: 'all', limit: PAGE_SIZE, openVersion: null })
    patchShell({ view: 'skills', explicitChoice: true, landingSettled: true, helpOpen: false })
    requestFocus('skillDetail', 'skills')
  }, [patchShell, requestFocus, runtime])
  const badges: Partial<Record<WorkbenchViewId, number>> = {}
  if (counts.pending !== undefined && counts.pending > 0) badges.approval = counts.pending
  if (counts.merge !== undefined && counts.merge > 0) badges.merge = counts.merge // R11-01/R12：条件赋值，exactOptionalPropertyTypes 下不写 undefined 值（TS2375 修复；TS7053 已由 Partial 类型解决）
  const viewProps = { openView, openSkill, clearFocus, focusRequest: shell.focusRequest }
  return (
    <WorkbenchLayoutContext.Provider value={compact}>
    <section className="evo-workbench" ref={rootRef} data-layout={compact ? 'compact' : 'wide'}>

      <nav className="evo-nav" aria-label={t('workbench.menu')}>
        {NAV_GROUPS.map(group => (
          <div className="evo-nav-group" key={group.id}>
            <p className="evo-nav-group-title">{t(group.labelKey)}</p>
            {group.items.map(item => (
              <button key={item.view} type="button" className={cx('evo-nav-item', shell.view === item.view && 'is-active')}
                aria-current={shell.view === item.view ? 'page' : undefined} onClick={() => { openView(item.view) }}>
                <span className="evo-nav-label">{t(item.labelKey)}</span>
                {badges[item.view] === undefined ? null : <span className="evo-nav-badge" aria-label={t('nav.attention', { n: badges[item.view]! })} title={t('nav.attention', { n: badges[item.view]! })}>{badges[item.view]}</span>}
              </button>
            ))}
          </div>
        ))}
        <div className="evo-nav-spacer" />
        <button type="button" className="evo-help-trigger" aria-expanded={shell.helpOpen ? 'true' : 'false'} aria-controls="evo-help-pop" onClick={() => { patchShell({ helpOpen: !shell.helpOpen }) }}>
          <HelpIcon /> <span>{t('workbench.help')}</span>
        </button>
        {shell.helpOpen ? <HelpPopover id="evo-help-pop" onClose={() => { patchShell({ helpOpen: false }) }} /> : null}
      </nav>
      <main className="evo-main">
        <ViewBoundary key={shell.view} view={shell.view}>
          {renderActiveView(shell.view, viewProps)}
        </ViewBoundary>
      </main>
    </section>
    </WorkbenchLayoutContext.Provider>
  )
}
```
- 说明：`WorkbenchRoot` 从 `./hooks.tsx` 引入 `WorkbenchLayoutContext` 并在最外层 Provider 传 `compact`；`SkillsPage`/任何页面用 `useWorkbenchCompact()`（R9）。
- `openView(view, opts?)`：不传 opts（nav）清空 `focusRequest`；任何内容链接/空态 CTA（“查看全部 →”、注意条、统计卡、空态主 CTA、审阅“查看健康检查”、设置诊断卡打开诊断等）传 `{ focusHeading: true }` → 写 `{seq, target:'page', view}`；`PageFrame` 收到 `focusHeading = focusRequest?.target==='page' && focusRequest.view===shell.view`、`focusSeq={focusRequest?.seq}`、`onFocusSettled={() => clearFocus(focusRequest!.seq)}`，`useLayoutEffect` 聚焦 `h1` 后调用 `onFocusSettled`（`clearFocus(seq)` 仅当当前 seq 匹配才清，避免清掉更新的请求）。`openSkill(name)` 写 skills UI 状态并写 `focusRequest:{seq,target:'skillDetail',view:'skills'}`；`SkillsPage` 用 `useEffect` 监听 `focusRequest`（`target==='skillDetail' && view==='skills'`），以 `handledShellSeqRef` 判重 `seq`：首次见到的 `seq` 若 `narrow` 则 `bumpDetailFocus()`，随后 `clearFocus(seq)`；**不再把 `focusDetail`/`onFocusSettled` 传给 `SkillDetail`**；`SkillDetail` 只收单一 `focusSeq={narrow ? detailFocusSeq : 0}`，`useLayoutEffect` 在 `narrow && focusSeq>0 && focusSeq!==lastFocusedRef.current` 时聚焦 `h2 tabIndex={-1}`（不可聚焦时回退返回按钮）并写 `lastFocusedRef`；`onFocusSettled` 仅保留给 `PageFrame` 的 page 聚焦；`openSkill` 时窄屏 `detailOpen=true` 保证详情可见。这样不存在“永不清空重复抢焦点”/`openView` 类型不匹配问题；`PageFrame` 的 `focusSeq` 依赖保证同一 page 视图的新请求重新聚焦；`SkillDetail` 的单 seq 由 SkillsPage 本地单调计数驱动。
- `NAV_GROUPS` 唯一来源（`workbench/navigation.ts`）：日常 `[overview, skills, memory]`；变更与质量 `[review, approval, merge, curator]`；运行与诊断 `[maintenance, health, diagnostics]`；替代状态映射到基础 view；`aria-current` 仅当前页；按钮 `type=button`；导航不含 h1。
- 角标仅 `>0`，`aria-label`/`title`；未知/失败/0 不渲染；`pending` 只计未过期 `status==='pending'`；`merge` 取 `merge.view.counts.pending`；`resolveLanding` 保持原语义；`approvalAll`/`mergeView` 是壳探针只 2 个轻 query；`openSkill` 清 search/filter/limit 并设 `detailOpen=true`。
- 只渲染当前页面（`renderActiveView` switch/表）；`ViewBoundary` React ErrorBoundary（class）：捕获渲染异常显示本地化错误卡片 + 重试（重置 state），console.error；不吞数据错误；页面崩溃不影响 nav/help。
- 帮助 `HelpPopover`（R3-07）：**经 `createPortal` 渲染到 `document.body`**（`react-dom` 为平台 external/G05 允许：`react-dom`、`react-dom/client`；不新增依赖；无 `document`/SSR 环境降级为内联渲染），`role="dialog"` + `aria-labelledby`/`aria-describedby`、`.evo-popover.evo-help-pop`（tokens 作用域含 `.evo-popover`；暗色 `body[data-ds-dark-theme] .evo-popover` 生效）；**定位算法（R6-02）**：`width = min(286, innerWidth - 16)`；弹层先渲染（`visibility:hidden` 量 `popHeight = pop.getBoundingClientRect().height` 或 `scrollHeight` 封顶 max-height），再计算：
  ① `left = clamp(triggerRect.left, 8, innerWidth - width - 8)`（`innerWidth - width - 8 < 8` 时 `left=8`）；
  ② 若 trigger 在顶部导航/上方（`triggerRect.top < 96` 或 `triggerRect.bottom + 8 + popHeight > innerHeight - 8 && triggerRect.top < innerHeight / 2`）→ 放 trigger 下方：`top = clamp(triggerRect.bottom + 8, 8, max(8, innerHeight - popHeight - 8))`；
  ③ 否则若下方空间够：`top = triggerRect.bottom + 8`；不够则放上方：`top = clamp(triggerRect.top - 8 - popHeight, 8, innerHeight - popHeight - 8)`；任何结果都 clamp `top∈[8, max(8, innerHeight - popHeight - 8)]`；
  ④ `.evo-help-pop { width: min(286px, calc(100vw - 16px)); max-height: calc(100vh - 16px); overflow-y: auto; }`；定位写 inline `left/top`（`bottom:auto`）。
触发按钮在顶部导航横向/换行滚动、窗口 resize、任意 scroll（`window` capture 捕获 `.evo-nav` 滚动）时重新测量并 clamp；开启后 `requestAnimationFrame` 再校准一次（字体加载）；不依赖祖先 overflow；关闭 Esc/外点/回焦不变。**窄屏验收**：390×22px×de/ru 下打开帮助，弹层 `left>=8`、`right<=innerWidth-8`、`top>=8`、`bottom<=innerHeight-8`（超出时内部滚动），与 trigger 不重叠且在同屏；键盘 Tab/关闭/回焦；截图。
；z-index 1000；`evo-nav-spacer{flex:1 1 auto}` 把帮助按钮压到左下；目标内容（标题“能力进化”+完整副标题+使用提示）；`aria-expanded`/`aria-controls` 指向 portal 元素 id；点击外部（trigger 与 popover 都不包含 target 才关）、Esc 关闭并把焦点交还触发器；打开后聚焦关闭按钮/容器；非模态允许 Tab 离开；document `pointerdown`/`keydown` 监听与 resize/scroll 在 effect 挂载/清理；不覆盖平台全局。walkthrough 截图 help.png + 键盘断言（打开/Esc 回焦/外点关闭）。

- 滚动位置：`PageFrame` `useLayoutEffect` 读 `runtime.scrollMemory.get(view)` 设 `scrollTop`；`onScroll` 写入；`scrollMemory` dispose 清空；不因滚动 setState。
- 页面刷新：`refresh` 是 `void`，页头刷新按钮逐个调用相关 `refresh()`（若需要）；不要 `Promise.all`。

## 6. 样式系统与视觉令牌（`styles/*.css.ts`）

### 6.1 为什么用 `*.css.ts` 而不是裸 `.css` 文件

当前 `build-client.mjs` 用 tsdown 把 `src/client/index.ts` 打成一个 CJS body，再由自定义 wrapper 包成 `window.__ModuleLoader__.load(...)`；没有 CSS asset 管线。裸 `.css` import 会增加 tsdown/rolldown 插件、CSS 资产内联、`build-client` 包装与 G01/freeze 规则改动。新实现采用**每文件一个可读多行 CSS 字符串模块**（`export const tokensCss = String.raw\`...\``），由 `styles/index.ts` 以固定顺序拼接成一个 `<style data-plugin-css="evolution-ui">`：

- 拼接顺序：`tokens → base → shell → primitives → pages → settings → motion`；**`motion.css.ts` 必须最后**（见 §6.3 reduced-motion 修复）。
- 完全兼容现有构建/打包/单文件模块加载，不新增依赖/工具链；CSS 为普通可读多行（非旧压缩单行数组），按域分文件；
- G01 照常按 `.ts` 行数计入（已纳入 §2.2 预测与 DCR-REQ-01，无 `.css` 逃逸漏洞）；
- CSS 值只来自本地源码（不含用户输入），无 `</style>`/反引号注入；`String.raw` 只含静态内容；
- 预留未来迁移裸 CSS：`build-client` 若加 raw CSS 插件，把 `*.css.ts` 改 `*.css` 并同步 G01 计数，页面代码不变。

### 6.2 令牌（浅色精确目标值；暗色派生；字体/字号跟随平台用户偏好）

```ts
// styles/tokens.css.ts
export const tokensCss = String.raw`
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) {
  /* 目标稿精确浅色值（DESIGN-v2 §3 / paper-workbench.css） */
  --evo-bg: #ffffff; --evo-side: #fafaf9; --evo-surface: #ffffff;
  --evo-ink: #1b211b; --evo-ink-2: #3e4740; --evo-ink-3: #5c655e;
  --evo-line: #e1dfd8; --evo-line-soft: #eceae4;
  --evo-hover: #f4f4f1; --evo-active: #ecece7; --evo-stat-hover-bg: #fcfdfc;
  --evo-accent: #235e4c; --evo-accent-solid: #235e4c; --evo-accent-solid-hover: #1c4e3f; --evo-on-accent: #ffffff;
  --evo-accent-weak: #ecf4f0; --evo-accent-line: #b1cfc1;
  --evo-warn: #925022; --evo-warn-weak: #fbf1e8; --evo-warn-line: #e8cfba; --evo-warn-badge-ink: #7a431c;
  --evo-danger: #9a3f26; --evo-danger-weak: #fbf0eb; --evo-danger-line: #efc9bc;
  --evo-info: #3f5d72; --evo-info-weak: #eef3f7; --evo-info-line: #c9d9e3;
  --evo-code-bg: #faf9f5;
  --evo-ink-solid: #1b211b; --evo-ink-solid-hover: #303730; --evo-on-ink: #ffffff;
  --evo-input-disabled-bg: #f6f5f2; --evo-input-disabled-ink: #6a726c; --evo-input-disabled-line: #d9d8d2;
  --evo-chip-neutral-bg: #f0efea;
  /* 禁用按钮/开关/滑块（目标值 token 化；禁止组件 CSS 写 hex，暗色可覆盖） */
  --evo-disabled-bg: #fbfbf9; --evo-disabled-ink: #b2b6b0; --evo-disabled-line: var(--evo-line);
  --evo-switch-off-bg: #7f8680; --evo-switch-off-line: #6f766f; --evo-switch-thumb: #ffffff;
  --evo-focus: #235e4c;
  --evo-shadow-thumb: 0 1px 2px rgba(0,0,0,.24), 0 0 0 .5px rgba(0,0,0,.06);
  --evo-shadow-dialog: 0 24px 64px rgba(20,24,20,.16), 0 0 0 .5px rgba(20,24,20,.08);
  --evo-backdrop: rgba(20,24,20,.34);
  /* 字体族（R8）：用户字体列表变量 --dsh-font-family-text / --dsh-font-family-code 优先（仅用户设置时存在）；未设偏好回退目标栈（--dsw-font-family / --ds-font-family-code 恒定义，不可用作目标回退） */
  --evo-font: var(--dsh-font-family-text, "Segoe UI"), "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", sans-serif;

  --evo-mono: var(--dsh-font-family-code, ui-monospace), "Cascadia Mono", "SFMono-Regular", Consolas, monospace;

  /* 字阶：平台“正文字号”经 --dsh-content-font-delta 驱动；默认 14px 时 delta=0 → 与目标 px 完全一致；用户改字号时按基准+delta 缩放 */
  --evo-font-delta: var(--dsh-content-font-delta, calc(var(--dsh-content-font-size, 14px) - 14px));
  --evo-fs-20: calc(20px + var(--evo-font-delta) * 1.25);
  --evo-fs-19: calc(19px + var(--evo-font-delta) * 1.2);
  --evo-fs-17: calc(17px + var(--evo-font-delta) * 1.15);
  --evo-fs-14: calc(14px + var(--evo-font-delta));
  --evo-fs-13-5: calc(13.5px + var(--evo-font-delta));
  --evo-fs-13: calc(13px + var(--evo-font-delta));
  --evo-fs-12-5: calc(12.5px + var(--evo-font-delta) * .95);
  --evo-fs-12: calc(12px + var(--evo-font-delta) * .9);
  --evo-control-h-md: calc(32px + var(--evo-font-delta));
  --evo-control-h-sm: calc(28px + var(--evo-font-delta) * .9);
  --evo-radius-xs: 7px; --evo-radius-sm: 8px; --evo-radius-md: 9px; --evo-radius-lg: 10px; --evo-radius-xl: 12px; --evo-radius-2xl: 16px;
}
/* 暗色：目标无暗色图，按目标语义 + 平台 alias 派生；自动对比度测试 + 多模态评审验收 */
body[data-ds-dark-theme] :where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) {
  --evo-bg: var(--dsw-alias-bg-base, #151517); --evo-side: #18181a; --evo-surface: #1c1c1f;
  --evo-ink: var(--dsw-alias-label-primary, #f4f6f4); --evo-ink-2: var(--dsw-alias-label-secondary, #c9d0ca); --evo-ink-3: var(--dsw-alias-label-tertiary, #a4ada6);
  --evo-line: var(--dsw-alias-border-l2, rgba(255,255,255,.22)); --evo-line-soft: var(--dsw-alias-border-l1, rgba(255,255,255,.12));
  --evo-hover: var(--dsw-alias-interactive-bg-hover, rgba(255,255,255,.07)); --evo-active: var(--dsw-alias-interactive-bg-active, rgba(255,255,255,.11)); --evo-stat-hover-bg: rgba(255,255,255,.04);
  --evo-accent: #7fd3ae; --evo-accent-solid: #2f7a60; --evo-accent-solid-hover: #2a6e57
; --evo-on-accent: #ffffff;
  --evo-accent-weak: rgba(127,211,174,.12); --evo-accent-line: rgba(127,211,174,.32);
  --evo-warn: #f0b388; --evo-warn-weak: rgba(240,179,136,.12); --evo-warn-line: rgba(240,179,136,.32); --evo-warn-badge-ink: #f5c39f;
  --evo-danger: #f29b83; --evo-danger-weak: rgba(242,155,131,.12); --evo-danger-line: rgba(242,155,131,.32);
  --evo-info: #9cc6dc; --evo-info-weak: rgba(156,198,220,.12); --evo-info-line: rgba(156,198,220,.32);
  --evo-code-bg: #1f1f22;
  --evo-ink-solid: #e8ece8; --evo-ink-solid-hover: #f5f7f5; --evo-on-ink: #151517;
  --evo-input-disabled-bg: #232326; --evo-input-disabled-ink: #a4ada6; --evo-input-disabled-line: rgba(255,255,255,.16);
  --evo-chip-neutral-bg: rgba(255,255,255,.08);
  --evo-disabled-bg: #1c1c1f; --evo-disabled-ink: #8f9791; --evo-disabled-line: rgba(255,255,255,.12);
  --evo-switch-off-bg: #6a726c; --evo-switch-off-line: #7d857f; --evo-switch-thumb: #f4f6f4; /* R5-08：off 轨道对 surface #1c1c1f ≈3.4:1、边框 ≈4.3:1（≥3:1）；thumb 高对比 */

  --evo-focus: #7fd3ae;
  --evo-shadow-thumb: 0 1px 2px rgba(0,0,0,.5), 0 0 0 .5px rgba(0,0,0,.25);
  --evo-shadow-dialog: 0 24px 64px rgba(0,0,0,.5), 0 0 0 .5px rgba(255,255,255,.1);
  --evo-backdrop: rgba(0,0,0,.55);
}
`;
```
- 浅色全部精确取目标值（同前）；`--evo-focus` 目标墨绿用于插件控件，平台自有控件保留平台焦点色。
- **用户字体/字号硬边界（P1-18/R4-04/R4-06 修复）**：
`--dsw-font-family`/`--ds-font-family-code` 在平台恒有定义，不能作为“未设偏好=目标栈”的回退；改用**真正的用户列表变量**：`--evo-font: var(--dsh-font-family-text, "Segoe UI"), "Microsoft YaHei UI", "Microsoft YaHei", "PingFang SC", sans-serif;`、`--evo-mono: var(--dsh-font-family-code, ui-monospace), "Cascadia Mono", "SFMono-Regular", Consolas, monospace;`——未设偏好时严格等于目标栈，设了偏好时用户列表优先并回退目标栈。字阶/控件高用 `--dsh-content-font-delta`（默认 0=目标 px）；**平台字号合法范围 10–22px（FONT_SIZE_MAX=22），测试必须覆盖 10/14/22 + de/ru 长语种 + 980/390 窄屏**。**页头布局修复（R4-04）**：`.evo-page-head { flex: 0 0 auto; height: auto; min-height: calc(64px + var(--evo-font-delta) * 1.6); padding: 6px 24px; align-items: center; flex-wrap: wrap; }`（默认 delta=0 时 min-height=64、内容居中，目标观感不变；22px 时 delta=8 → 最小高度 ~77px 且内容更高时自动增长）；`.evo-page-title` 允许换行（`white-space: normal; overflow-wrap: anywhere;`）、lede 自然换行、`.evo-head-actions { flex: 0 0 auto; flex-wrap: wrap; justify-content: flex-end; }`；`.evo-view { overflow: hidden }` 不再裁切页头（head 自身高度 auto）；导航项/按钮在长语种+22px 时允许 `min-height` + 换行（`height:auto; min-height: var(--evo-control-h-*)`，`min-width:0`）。验收：10/14/22px × de/ru × 980/390 + 自定义字体（Latin）无裁切/重叠/横向溢出，DOM `scrollHeight<=clientHeight+1`、`scrollWidth<=clientWidth+1`；固定 64px 仅默认状态结果，不作为硬高度。

- 暗色为派生设计：平台 alias 优先 + 目标语义；`tests/client/contrast.test.ts` 用 WCAG 相对亮度计算：正文/帮助/按钮文本/状态文本 ≥4.5:1；关态开关轨道/边框、焦点环、图标 ≥3:1；过期卡文字不用 opacity；若计算不达标，调深/调浅候选值并同步测试，不能只靠肉眼。**对比度测试覆盖默认 + hover / pressed + pill/badge 文本与底色全部组合（R3-10；R11-06：WCAG 1.4.3/1.4.11 的 inactive UI components 豁免 —— `:disabled`/禁用态控件（`--evo-disabled-ink` 对 `--evo-disabled-bg` 约 1.98:1）排除出 4.5:1/3:1 断言，保留目标禁用外观；禁用以 `disabled`/`aria-disabled` 语义表达，不能只靠颜色区分；测试注释明确该豁免）**：暗色 `--evo-accent-solid` #2f7a60 对白字 ≈5.16:1、`--evo-accent-solid-hover` #2a6e57 对白字 ≥6:1；任何新增/调整的颜色状态都要进 `contrast.test.ts`，不只测默认态。
`body[data-ds-dark-theme]` 为平台真实布尔属性（ui-theme `boot-theme.ts`）。
- 不新增 `:root` 全局变量；全部限定在插件根/弹层；平台 `.evo-settings-page` 在 `.options` 内，暗色祖先仍生效。

### 6.3 作用域 reset、命名映射与关键组件规则

**命名**：所有 class 加 `evo-` 前缀；目标通用 class 映射：

| 目标 | 新前缀 | 目标 | 新前缀 |
|---|---|---|---|
| `.evo-nav`（目标已用） | `.evo-nav` | `.nav-group/.nav-label/.nav-item/.nav-badge` | `.evo-nav-group/.evo-nav-group-title/.evo-nav-item/.evo-nav-badge` |
| `.main` | `.evo-main` | `.view/.view-pad` | `.evo-view/.evo-view-pad` |
| `.page-head/.page-head-copy/.page-title/.page-lede/.head-actions` | `.evo-page-head/.evo-page-head-copy/.evo-page-title/.evo-page-lede/.evo-head-actions` | `.head-note/.head-tabs/.head-tab` | `.evo-head-note/.evo-head-tabs/.evo-head-tab` |
| `.btn/.btn-sm/.btn-accent/.btn-ink/.btn-ghost` | `.evo-btn/.evo-btn-sm/.evo-btn-accent/.evo-btn-ink/.evo-btn-ghost` | `.pill/.pill.ok/...` | `.evo-pill[data-tone=...]` |
| `.queue-head/.queue-tabs/.queue-tab/.queue-filter` | `.evo-queue-head/.evo-queue-tabs/.evo-queue-tab/.evo-queue-filter` | `.stat-row/.stat/...` | `.evo-stat-row/.evo-stat/...` |
| `.tech/.tech-body/.raw-inline-details` | `.evo-tech/.evo-tech-body/.evo-raw-inline` | `.empty-main/.empty/...` | `.evo-empty-main/.evo-empty/...` |
| `.decision/.decision-head/.decision-title/.events...` | `.evo-decision/...` | `.settings-*`（插件内容区） | `.evo-settings-*`（平台壳类不动） |

**Scoped reset**（绝不写 `html,body`/未限定 `*`）：

```ts
// styles/base.css.ts
export const baseCss = String.raw`
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover), :where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) * { box-sizing: border-box; }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) { font-family: var(--evo-font); font-size: var(--evo-fs-14); line-height: 1.55; color: var(--evo-ink); -webkit-font-smoothing: antialiased; text-rendering: optimizeLegibility; }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) :where(button, input, select, textarea) { font: inherit; color: inherit; }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) :where(button) { cursor: pointer; }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) :where(button:disabled) { cursor: default; }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) :where(svg) { flex: none; }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) :where(a) { color: var(--evo-accent); text-decoration: none; }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) :where(button, summary, input, select, textarea, a):focus-visible { outline: 2px solid var(--evo-focus); outline-offset: 2px; }
:where(.evo-workbench, .evo-settings-page, .evo-install-scope, .evo-popover) ::placeholder { color: var(--evo-ink-3); opacity: 1; }
`;
```
**Reduced motion 修复（P1-10）**：放独立 `styles/motion.css.ts`，在 `styles/index.ts` 的 `CSS = [tokens, base, shell, primitives, pages, settings, motion].join('\n')` **最后加载**；选择器具正常特异性，后加载胜出，不使用 `!important`：

```css
/* styles/motion.css.ts — 必须最后拼接 */
/* 约定（R6-07）：任何 transition/animation 只允许写在 @media (prefers-reduced-motion: no-preference) 内（含 :hover/[aria-checked] 状态规则）；
   motion.css 最后加载且只作 reduce 兜底，不再依赖“末尾覆盖”去压制组件状态选择器的特异性。 */
@media (prefers-reduced-motion: reduce) {
  .evo-workbench, .evo-workbench *, .evo-workbench *::before, .evo-workbench *::after,
  .evo-settings-page, .evo-settings-page *, .evo-settings-page *::before, .evo-settings-page *::after,
  .evo-install-scope *, .evo-popover, .evo-popover *, .evo-popover *::before, .evo-popover *::after {
    animation: none; transition: none; scroll-behavior: auto;
  }
}
```
组件过渡/动画**只在 `@media (prefers-reduced-motion: no-preference)` 内声明**（hover/checked 等状态规则也不得在 media 外写 transition/animation）；motion.css 末尾只保留上述 reduce 兜底（`animation:none; transition:none`）。design-guard 断言：① `motionCss` 位于拼接末尾、全仓无 `!important`；② 除 motion.css 的 reduce 兜底外，任何 `transition:`/`animation:` 声明必须位于 `no-preference` media 块内（AST/文本扫描组件 CSS）；③ 浏览器 `emulateMedia({reducedMotion:'reduce'})` 下按钮 hover/开关 checked 计算样式 `transitionDuration==='0s'`、`animationName==='none'`；`no-preference` 下预期动效存在。原 `base` 中的 reduced-motion 规

**关键规则（值逐项取自目标 `paper-workbench.css`，只列骨架；全部组件规则按目标照此落码并由多模态评审核对）**：下方样例中的 `font-size: Npx` 是默认 14px 下的**目标基准值**，用于说明几何；实际 `styles/*.css.ts` 落码时所有字阶/控件高度必须写成 `var(--evo-fs-N)` / `var(--evo-control-h-*)`（tokens 中计算默认值=这些 px；design-guard 禁止组件 CSS 字面 px 字阶），因此样例与 §6.2 token 一一对应、无豁免。

```css
:where(.evo-workbench) { display: flex; height: 100%; min-height: 0; min-width: 0; background: var(--evo-bg); color: var(--evo-ink); font-size: var(--evo-fs-14); }
.evo-workbench[data-layout="compact"] { flex-direction: column; }


.evo-nav { width: 204px; flex: 0 0 204px; padding: 16px 10px 12px; display: flex; flex-direction: column; gap: 14px; background: var(--evo-bg); overflow: auto; }
.evo-nav-group { display: flex; flex-direction: column; gap: 2px; }
.evo-nav-group-title { padding: 0 10px 4px; margin: 0; color: var(--evo-ink-3); font-size: var(--evo-fs-12); font-weight: 600; letter-spacing: .02em; }
.evo-nav-item { height: auto; min-height: var(--evo-control-h-md); border: 0; background: transparent; text-align: left; padding: 4px 10px;
 border-radius: 8px; color: var(--evo-ink-2); font-size: var(--evo-fs-13-5); width: 100%; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.evo-nav-item:hover { background: var(--evo-hover); } /* 实际包在 @media (hover:hover) 内；下同 */
.evo-nav-item.is-active { background: var(--evo-active); color: var(--evo-ink); font-weight: 500; }
.evo-nav-badge { min-width: 20px; min-height: 20px; padding: 0 6px; border-radius: 999px; corner-shape: round; background: var(--evo-warn-weak); border: .5px solid var(--evo-warn-line); color: var(--evo-warn-badge-ink); font-size: var(--evo-fs-12); font-weight: 650; display: inline-flex; align-items: center; justify-content: center; line-height: 1; }
.evo-nav-label { min-width: 0; overflow-wrap: anywhere; }
.evo-nav-badge { flex: none; }
.evo-nav-spacer { flex: 1 1 auto; min-height: 8px; } /* 桌面把帮助按钮压到左下；≤860 隐藏 */


.evo-help-pop { position: fixed; width: min(286px, calc(100vw - 16px)); max-width: calc(100vw - 16px); max-height: calc(100vh - 16px); overflow-y: auto; z-index: 1000; } /* portal 到 body；left/top 由 clamp 后的定位算法设置（R6-02），不会超出视口 */

.evo-main { flex: 1; min-width: 0; height: 100%; background: var(--evo-bg); display: flex; flex-direction: column; overflow: hidden; container-type: inline-size; container-name: evo-main; }


.evo-view { flex: 1; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
.evo-page-head { flex: 0 0 auto; height: auto; min-height: calc(64px + var(--evo-font-delta) * 1.6); padding: 6px 24px; display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 8px 16px; }
.evo-page-head-copy { min-width: 0; flex: 1 1 auto; }
.evo-head-actions { flex: 0 1 auto; max-width: 100%; min-width: 0; flex-wrap: wrap; justify-content: flex-end; display: flex; align-items: center; gap: 8px; }
.evo-head-actions .evo-btn, .evo-head-actions .evo-head-tab { max-width: 100%; height: auto; min-height: var(--evo-control-h-md); padding-block: 4px; white-space: normal; text-align: center; }
.evo-head-tabs { flex-wrap: wrap; min-width: 0; max-width: 100%; }


.evo-page-title { margin: 0; font-size: var(--evo-fs-20); line-height: 1.4; font-weight: 700; letter-spacing: -.01em; color: var(--evo-ink); white-space: normal; overflow-wrap: anywhere; }

.evo-page-lede { margin: 0; font-size: var(--evo-fs-13); line-height: 1.5; color: var(--evo-ink-2); font-weight: 400; overflow-wrap: anywhere; }

.evo-view-pad { flex: 1; min-height: 0; min-width: 0; overflow-y: auto; overflow-x: hidden; padding: 6px 24px 20px; display: flex; flex-direction: column; gap: 12px; }
.evo-view-pad > * { flex-shrink: 0; min-width: 0; }
.evo-view-body { flex: 1; min-height: 0; min-width: 0; display: flex; overflow: hidden; }
.evo-empty-pad { flex: 1; min-height: 0; overflow-y: auto; display: flex; flex-direction: column; }
.evo-skills-split { flex: 1; min-height: 0; min-width: 0; display: flex; overflow: hidden; }
.evo-skills-aside { flex: 0 0 280px; width: 280px; min-height: 0; min-width: 0; display: flex; flex-direction: column; border-right: .5px solid var(--evo-line-soft); }
.evo-skills-aside-controls { flex: none; padding: 12px 12px 8px; display: flex; flex-direction: column; gap: 8px; }
.evo-skills-list-scroll { flex: 1; min-height: 0; overflow-y: auto; padding: 0 8px 8px; }
.evo-skills-aside-foot { flex: none; padding: 8px 12px; border-top: .5px solid var(--evo-line-soft); color: var(--evo-ink-3); font-size: var(--evo-fs-12); }
.evo-skills-detail { flex: 1; min-width: 0; min-height: 0; overflow-y: auto; }
.evo-table-wrap { max-width: 100%; overflow-x: auto; }
.evo-stat-row { display: flex; flex-wrap: wrap; align-items: stretch; gap: 8px; min-width: 0; --evo-stat-min: calc(140px + var(--evo-font-delta) * 8); }
.evo-stat { flex: 1 1 0; min-width: var(--evo-stat-min, 140px); }
.evo-stat.is-wide { flex: 1.7 1 0; min-width: calc(var(--evo-stat-min, 140px) * 1.7); }
.evo-stat-link { appearance: none; text-align: left; font: inherit; color: inherit; cursor: pointer; width: 100%; }
.evo-stat-link:hover { border-color: var(--evo-accent-line); background: var(--evo-stat-hover-bg); }
.evo-stat-top { min-width: 0; flex-wrap: wrap; }
.evo-stat-hint { overflow-wrap: anywhere; }
.evo-queue-tabs, .evo-head-tabs, .evo-summary-pills, .evo-actions, .evo-decision-actions, .evo-pill-row { flex-wrap: wrap; min-width: 0; max-width: 100%; }
.evo-queue-tab { flex: 0 1 auto; max-width: 100%; white-space: normal; overflow-wrap: anywhere; height: auto; min-height: var(--evo-control-h-md); padding-block: 4px; }
.evo-facts-grid { display: grid; grid-template-columns: max-content minmax(0, 1fr) max-content minmax(0, 1fr); gap: 6px 18px; min-width: 0; }
.evo-facts-grid dt { white-space: nowrap; }
.evo-facts-grid dd { min-width: 0; margin: 0; overflow-wrap: anywhere; }
.evo-card, .evo-decision, .evo-flat-section, .evo-table-card, .evo-banner, .evo-soft-card { min-width: 0; overflow-wrap: anywhere; }
.evo-code, .evo-pre, .evo-path, .evo-mono { overflow-wrap: anywhere; word-break: break-word; }
.evo-btn { height: auto; min-height: var(--evo-control-h-md); max-width: 100%; padding: 4px 12px; white-space: normal; overflow-wrap: anywhere; text-align: center; }
.evo-btn-sm { height: auto; min-height: var(--evo-control-h-sm); padding: 4px 10px; }
.evo-pill { height: auto; max-width: 100%; padding: 2px 8px; white-space: normal; overflow-wrap: anywhere; text-align: left; }
.evo-sr-only { position: absolute; width: 1px; height: 1px; padding: 0; margin: -1px; overflow: hidden; clip: rect(0, 0, 0, 0); clip-path: inset(50%); white-space: nowrap; border: 0; }
@container evo-main (max-width: 760px) {
  .evo-facts-grid { grid-template-columns: max-content minmax(0, 1fr); }
  .evo-stat.is-stacked .evo-stat-hint { overflow-wrap: anywhere; }
  .evo-facts-grid dt { white-space: normal; overflow-wrap: anywhere; }
}
@container evo-main (max-width: 460px) {
  .evo-facts-grid { grid-template-columns: minmax(0, 1fr); }
  .evo-facts-grid dd { margin: 0 0 6px; }
}
.evo-workbench[data-layout="compact"] .evo-nav { width: 100%; flex: 0 0 auto; flex-direction: row; flex-wrap: wrap; align-items: center; overflow: visible; padding: 8px 12px; gap: 4px 8px; border-bottom: .5px solid var(--evo-line-soft); }
.evo-workbench[data-layout="compact"] .evo-nav-group { flex-direction: row; flex-wrap: wrap; gap: 4px; flex: 1 1 auto; min-width: 0; }
.evo-workbench[data-layout="compact"] .evo-nav-group-title { display: none; }
.evo-workbench[data-layout="compact"] .evo-nav-item { width: auto; flex: 0 1 auto; white-space: normal; overflow-wrap: anywhere; height: auto; min-height: var(--evo-control-h-md); padding: 4px 8px; }
.evo-workbench[data-layout="compact"] .evo-nav-spacer { display: none; }
.evo-workbench[data-layout="compact"] .evo-help-trigger { flex: 0 1 auto; white-space: normal; height: auto; min-height: var(--evo-control-h-md); padding-block: 4px; }
.evo-workbench[data-layout="compact"] .evo-main { width: 100%; flex: 1 1 auto; min-height: 0; height: auto; }
.evo-workbench[data-layout="compact"] .evo-page-head { padding: 6px 16px; }
.evo-workbench[data-layout="compact"] .evo-view-pad { padding: 6px 16px 20px; }
.evo-workbench[data-layout="compact"] .evo-head-actions { justify-content: flex-start; }
.evo-workbench[data-layout="compact"] .evo-skills-split { flex-direction: column; }
.evo-workbench[data-layout="compact"] .evo-skills-aside { flex: 1 1 auto; width: 100%; border-right: 0; }
.evo-workbench[data-layout="compact"] .evo-skills-detail { width: 100%; flex: 1 1 auto; }
/* R11-03：单栏布局绑定实际 narrow（wide+splitNarrow 时也全宽；不依赖 data-layout=compact） */
.evo-skills-split[data-narrow="true"] { flex-direction: column; }
.evo-skills-split[data-narrow="true"] .evo-skills-aside { flex: 1 1 auto; width: 100%; border-right: 0; }
.evo-skills-split[data-narrow="true"] .evo-skills-detail { width: 100%; flex: 1 1 auto; }
/* R8/R4-04：删除 viewport 600 查询；紧凑布局由 data-layout 控制 */
.evo-workbench[data-layout="compact"] .evo-head-actions { flex-basis: 100%; }

.evo-view-pad > * { flex-shrink: 0; }
.evo-btn { height: auto; min-height: var(--evo-control-h-md); max-width: 100%; padding: 4px 12px; white-space: normal; overflow-wrap: anywhere; text-align: center; display: inline-flex; align-items: center; justify-content: center; gap: 5px; border: .5px solid var(--evo-line); border-radius: 8px; background: var(--evo-surface); color: var(--evo-ink); font-size: var(--evo-fs-13); font-weight: 500; }
.evo-btn:hover { background: var(--evo-hover); }

.evo-btn:hover { background: var(--evo-hover); }
.evo-btn:disabled { color: var(--evo-disabled-ink); background: var(--evo-disabled-bg); border-color: var(--evo-disabled-line); cursor: default; }

.evo-btn-sm { height: auto; min-height: var(--evo-control-h-sm); padding: 4px 10px; font-size: var(--evo-fs-12-5); border-radius: 7px; }

.evo-btn-accent { background: var(--evo-accent-solid); border-color: transparent; color: var(--evo-on-accent); font-weight: 600; }
.evo-btn-accent:hover { background: var(--evo-accent-solid-hover); }
.evo-btn-ink { background: var(--evo-ink-solid); border-color: transparent; color: var(--evo-on-ink); font-weight: 600; }
.evo-btn-ink:hover { background: var(--evo-ink-solid-hover); }
.evo-btn-ghost { border-color: transparent; background: transparent; color: var(--evo-ink-2); padding: 0 6px; }
.evo-pill { display: inline-flex; align-items: center; min-height: calc(22px + var(--evo-font-delta) * .8); height: auto; max-width: 100%; padding: 2px 8px; border-radius: 999px; corner-shape: round; font-size: var(--evo-fs-12); font-weight: 650; white-space: normal; overflow-wrap: anywhere; text-align: left; letter-spacing: .01em; }

.evo-pill[data-tone=ok] { color: var(--evo-accent); background: var(--evo-accent-weak); } /* warn/danger/info/neutral/outline 同理按目标 */
.evo-switch { width: 36px; height: 20px; border-radius: 999px; corner-shape: round; background: var(--evo-switch-off-bg); border: .5px solid var(--evo-switch-off-line); position: relative; flex: none; padding: 0; }

.evo-switch[aria-checked=true] { background: var(--evo-accent-solid); border-color: transparent; }
.evo-switch::after { content: ""; position: absolute; width: 15px; height: 15px; border-radius: 50%; corner-shape: round; background: var(--evo-switch-thumb); top: 1.5px; left: 2px; box-shadow: var(--evo-shadow-thumb); }

.evo-switch[aria-checked=true]::after { left: 17px; }
.evo-stat-row { display: flex; flex-wrap: wrap; align-items: stretch; gap: 8px; min-width: 0; --evo-stat-min: calc(140px + var(--evo-font-delta) * 8); }
.evo-stat { flex: 1 1 0; min-width: var(--evo-stat-min, 140px); display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: 10px 12px; border: .5px solid var(--evo-line); border-radius: 10px; background: var(--evo-surface); min-height: 44px; }
.evo-stat.is-wide { flex: 1.7 1 0; min-width: calc(var(--evo-stat-min, 140px) * 1.7); }
.evo-stat-link { appearance: none; text-align: left; font: inherit; color: inherit; cursor: pointer; width: 100%; }
.evo-stat-link:hover { border-color: var(--evo-accent-line); background: var(--evo-stat-hover-bg); }

.evo-stat.is-stacked { flex-direction: column; align-items: stretch; justify-content: flex-start; gap: 3px; padding: 10px 12px 9px; }
.evo-stat.is-stacked .evo-stat-hint { min-height: calc(2 * 1.45em); text-wrap: balance; overflow-wrap: normal; word-break: normal; }
@container evo-main (max-width: 760px) { .evo-stat.is-stacked .evo-stat-hint { overflow-wrap: anywhere; } }
```
（以上为关键值样例，实际 CSS 文件逐条复制目标 `paper-workbench.css` 的对应规则并替换 token/类名；`@media (hover:hover)` 包裹所有 hover；**响应式（R7）**：`.evo-workbench[data-layout="compact"]`（`WorkbenchRoot` ResizeObserver 实测 workbench 实际 inline-size <860 时设置，不读 viewport）控制 nav 顶栏换行/main 全宽/Skills 纵向；`.evo-main` 为具名容器 `evo-main`，facts-grid 用 `@container evo-main (max-width:760px/460px)`；Skills 单双栏由 `useSplitNarrow(splitRef)`（ResizeObserver，split<720）决定；`prefers-reduced-motion` 只作 reduce 兜底，过渡/动画只在 no-preference 内声明。）

### 6.4 目标稿必须逐项落码的视觉点（验收核对）

| 目标元素 | 必须值/行为（取自 README/DESIGN-v2/target CSS） |
|---|---|
| 页头/页脚 | 页头 64px、h1 20/700、lede 13px/1.5 `--evo-ink-2`；`view-pad` 6 24 20、gap 12；每个 view 只有页头一个刷新（空态正文不出现第二刷新；设置内诊断卡刷新是独立卡） |
| 统计卡 | `.evo-stat-row` flex-wrap 等宽基准（`--evo-stat-min: calc(140px + delta*8)`；目标 1440 默认六卡一行）、gap 8、卡片 .5px 线/10 圆角/白底/min-height 44；**modifier 契约统一**：`.evo-stat.is-stacked`（总览六项纵向，数值/标签/hint 两行 + 打开→底对齐）、`.evo-stat.is-wide`（flex-grow 1.7，Curator 第三格与 Diagnostics“生成于”）、`.evo-stat-link`（button reset、左对齐、hover/focus、整卡可点）；非按钮 plain 用 `.evo-stat`；aria-label；warn/ok/muted 色；不可用 `—` + 原因 |
| 通知/安静条/警告条 | 注意条浅 warn 背景/line 边/圆点 + 可点击项（只 count>0）；稳态安静条（target `.ok-line` 绿点/`现在没有需要你处理的事。`）；警告横幅 `发现 2 项` pill warn；过期/错误 inline notice danger；注意只列 count>0 且顺序 pending→merge→review→health |
| 按钮 | 32px 高/8 圆角/13px；accent 仅页级主操作；ink 仅拍板主操作；ghost 次级；sm 28px/12.5px/7 圆角；disabled 灰；所有按钮 type=button（无表单 submit） |
| 开关 | 36×20、关态 #7f8680 + #6f766f 边框 + 15px 白滑块阴影、开态 accent、旁注“已开启/已关闭”；`role=switch`/`aria-checked`/`aria-label`；即时保存；禁用/错误不假切换 |
| 胶囊/徽标 | 22px 高/12px/650/软底无描边；ok/warn/danger/info/neutral/outline 色值按目标（目标 `.pill.outline` 保留）；summary pills 高 24 的覆盖（目标 `.summary-pills .pill`） |
| 队列 tabs / 胶囊 tabs | 下划线 queue-tab：13.5px、padding 7 10 8、active ink 600 + 2px 底；头部 pill tabs 32px 高/active bg；正确 tablist/tab/tabpanel 语义；数字带 tabular-nums |
| 决策卡/卡 | 1px? 目标 decision 卡样式按 target CSS（`.decision` 边框/圆角/底色/间距）；卡内标题/摘要/理由/事实 dl/折叠技术详情/动作行；过期卡淡底/淡线但不 opacity；空态主区居中 |
| 空态 | 居中 glyph + h3 + 说明 + 主 CTA accent + meta 0 计数行；技能空库不渲染左栏/筛选/搜索/分页；健康空库不渲染 13 行/规则卡/筛选；审批/合并/健康空态每屏仅页头刷新 |
| 列表/表格 | 表格 13.5px、行高 1.55、表头 12.5/600 ink-3、0.5px 分隔线、数字 tabular-nums；横向滚动只包 `.evo-table-wrap`；长文本/代码可换行或省略；无页面级横向溢出 |
| 技术详情 | 中性灰小字 `<details class="evo-tech">`，summary 12px ink-2、hover ink；正文等宽/可换行；默认收起；技术原值/机器串只在此处或“查看原始读数” |
| 帮助弹层 | 左下按钮 + 向上弹出白卡/边框/阴影；标题/副标题/提示；点击外部/Esc 关闭并还焦点；role=dialog；不遮住导航项 |
| 设置内容区 | 平台壳提供弹窗/tab；插件 `.evo-settings-page` 内 h2（与平台头部同行视觉对齐）、lede 12.5/1.65、版本 12px、分组标签、7 卡（▸/▾、摘要/计数/字段状态/完整 hint/已保存/恢复默认/禁用“暂未生效”/兼容旧版）；`已保存`只在保存成功后出现；`settings-off` 初始无保存提示/无恢复按钮；底部诊断卡/参数指针/安装范围行保留 |
| 焦点/暗色/窄屏 | 所有可交互元素 keyboard focus-visible 2px `--evo-focus`（自然轮廓 offset 2）；圆/胶囊 `corner-shape: round`；暗色按 §6.2 并验证对比度；≤860px 技能列表↔详情（仅窄屏显示返回）、导航/统计/表格响应式回退；reduced-motion 关闭过渡；无横向滚动（除表包裹） |

### 6.5 平台全局机制与可访问性核对

- 平台全局 `corner-shape` 超椭圆：我们的圆/胶囊显式 `corner-shape: round`（平台规则）；卡片/按钮圆角随平台平滑（目标稿为独立 HTML 无此效果，这是已记录的**平台全局外观微差**；多模态评审若认为目标质感损失明显，可在插件根局部 `corner-shape: none`/`round` 覆盖并记录；默认保留平台平滑以与平台协调）。
- 平台共享滚动条：不写自定义滚动条规则；`.evo-view-pad` 溢出时使用平台滚动条；1440×900 目标状态下内容应尽量在 900 内完整呈现；真实超长列表溢出时滚动条属预期，不计审美缺陷。
- **平台主题用户字体/字号/缩放（硬边界）**：见 §6.2 字体/字阶 token；默认值=目标，用户改平台字体/字号后跟随且实测不破版；暗色/窄屏/8 语种/用户字号字体均为同一套派生状态验收（截图+多模态评审）。设计稿默认视觉仍是第一优先，但用户偏好不被覆盖。
- 平台原生 chrome/设置壳字体遵循平台；插件自有区域按上述 token 跟随。
- 不使用 `!important`（reduced-motion 亦用同特异性覆盖）；不写内联样式（除动态进度宽度等纯数据属性可用 CSS 自定义属性 `style={{ '--evo-progress': pct + '%' }}` TS 类型扩展，或 `aria-valuenow` + `<progress>` 语义；优先 CSS 变量无主题分支）；所有文本由 React 转义，不用 `dangerouslySetInnerHTML`。

## 7. 展示原语与共享组件（`ui/`，从零实现）

所有组件无数据依赖、无平台 import；接收语义 props；`cx` 仅拼接类名；样式全部来自 §6；目标值严格对齐。关键设计：

### 7.1 Button / Pill / Switch / Tabs

```tsx
// ui/primitives/Button.tsx
export interface ButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'type'> {
  readonly type?: 'button' | 'submit' | 'reset' // R12-01：Omit 移除后必须补回，否则解构 type 报 TS2339；全站默认 button（无表单 submit）
  readonly variant?: 'default' | 'accent' | 'ink' | 'ghost'
  readonly size?: 'md' | 'sm'
  readonly loading?: boolean
  readonly icon?: ReactNode
}
export function Button({ variant = 'default', size = 'md', loading = false, icon, className, children, disabled, type, ...rest }: ButtonProps): ReactNode {
  return (
    <button {...rest} type={type ?? 'button'} disabled={disabled === true || loading} aria-busy={loading ? 'true' : undefined}
      className={cx('evo-btn', size === 'sm' && 'evo-btn-sm', variant === 'accent' && 'evo-btn-accent', variant === 'ink' && 'evo-btn-ink', variant === 'ghost' && 'evo-btn-ghost', className)}>
      {icon}{children}
    </button>
  )
}

// ui/primitives/Switch.tsx
export function Switch(props: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean; title?: string; describedBy?: string; id?: string }): ReactNode {
  const { checked, onChange, label, disabled = false } = props
  return (
    <button id={props.id} type="button" role="switch" aria-checked={checked} aria-label={label} aria-describedby={props.describedBy}
      title={props.title} disabled={disabled} className="evo-switch" onClick={() => { if (!disabled) onChange(!checked) }}><span className="evo-sr-only">{label}</span></button>
  )
}

// ui/primitives/Pill.tsx
export type PillTone = 'ok' | 'warn' | 'danger' | 'neutral' | 'info' | 'outline'
export function Pill(props: { tone?: PillTone; size?: 'md' | 'lg'; className?: string; children: ReactNode }): ReactNode {
  return <span className={cx('evo-pill', props.size === 'lg' && 'evo-pill-lg', props.className)} data-tone={props.tone ?? 'neutral'}>{props.children}</span>
}
```
- `Switch` 用真实 button `role=switch`；视觉 `::after` 滑块，CSS 由 `[aria-checked]` 驱动（状态与无障碍一致）；不在 JSX 里渲染 `✓/—`/假 span；旁注“已开启/已关闭”由调用处渲染（`aria-hidden` 可选，因 button 已有 aria-label + 状态；可见文字满足不只靠颜色）。
- `Tabs` 支持 `variant: 'pill' | 'underline'`，内部 `useId()` 生成稳定 id（不翻译 label），正确 `role=tablist/tab/tabpanel`、`aria-selected`、`aria-controls`、`aria-labelledby`、roving tabindex（只有 active `tabIndex=0`，其余 -1）、键盘：ArrowLeft/Right（循环）、Home/End、Enter/Space（native button 激活）；点击/键盘选择都调用 `onSelect(id)`；可选 `count` 渲染为 `<span class=evo-count>{n}</span>`；focus 先于选择？采用自动激活（WAI-ARIA tabs 推荐）：方向键移动即选择；focus 用 refs 数组；若某 tab disabled 跳过。`UnderlineTabs` 用于 merge 队列，`PillTabs` 用于 memory 头部/诊断头部；技能筛选四 tabs 也用 pill/seg 样式（目标 `.hist-filter` 具体按目标 CSS；统一 `Tabs` variant `'subtle'` 或自定义 class 由目标图定）。`tabPanelProps(prefix,id)` 返回 `{ id: `${prefix}-panel-${id}`, role:'tabpanel', 'aria-labelledby': `${prefix}-tab-${id}`, tabIndex: 0 }`。
- `TechDetails`：`<details className="evo-tech"><summary>{title}</summary><div className="evo-tech-body"><pre>{children}</pre></div></details>`；`pre` 等宽 12px/1.6/可换行；支持 `open` 仅用于 merge 双方正文（目标 merge.png 默认展开）而审批“变更说明”默认收起；`RawDetails` 用于内联“查看原始读数”。
- `EmptyState`：`glyph: ReactNode`（内联 SVG，target 图样：技能空库/健康空库/审批/合并相应图标按目标形状绘制）、`title`, `children`, `actions`, `meta`；居中主区（`.evo-empty-main`），无卡片外壳；icon `aria-hidden`。
- `StatCard`/`StatGrid`：见 §8 Overview；`StatCard` 按 props 组合 modifier：`className={'evo-stat' + (stacked ? ' is-stacked' : '') + (wide ? ' is-wide' : '') + (link ? ' evo-stat-link' : '')}`；可点击时渲染 `<button type=button>`，否则 `<div>`；`aria-label`；内部 `.evo-stat-top` label/value、`.evo-stat-hint`、`.evo-stat-open`；总览六项为 button（`.evo-stat is-stacked evo-stat-link`）；Curator 第三格/Diagnostics 生成于用 `.is-wide`；CSS 不得出现未定义别名（`evo-stat-stacked` 禁止）；目标六卡/三卡/四卡 1440 几何测试（六卡等宽一行；三卡宽:窄≈1.7；wide hover/focus 可见）。
- `NoticeLine`/`QuietBar`/`AttentionStrip`：`NoticeLine` 成功绿勾/失败红字 role=status/alert；`QuietBar` 安静绿点；`AttentionStrip` 见 Overview。
- `HelpPopover`：见 §5.3；内部 close 按钮 aria-label；`role=dialog`；id 固定/useId 传 `aria-controls`。
- `ErrorBoundary`（class）：捕获渲染异常，展示 `Something went wrong in this view` 本地化 + `重试`；`reset` 清 state；不记录敏感；不影响 nav。
- `Field`（ui 或 settings）：`FieldRow` 见 Settings；通用 `Field` 只负责 label/描述/控件/状态/错误结构 + htmlFor/aria-describedby/aria-invalid，不管理数据。
- `Icon`：内联 SVG 组件（`aria-hidden=true`、`focusable=false`，大小 14/16/20）；只复制目标图样的简单线条图标；品牌/平台侧栏图标不重画（平台提供）；workbench 侧栏入口/设置 section icon 复用 `WorkbenchIcon`（旧线条菜单图标可保留形状但重写为组件）。
- 错误边界（R14-05）：**`ui/ErrorBoundary.tsx`** 通用 React class（无 workbench 依赖）；**`workbench/ViewBoundary.tsx`** 包装（使用 `ErrorBoundary` + view key/runtime reset）；§2.2 两行分别计数，无重复/漏计。
- `PageFrame`（放在 **`workbench/PageFrame.tsx`**，与 `ui/` 展示原语分离；`ui/` 只 import react/本地样式/纯格式化类型、不 import workbench/runtime）：统一各页 DOM 骨架与滚动记忆/焦点；页面只传 title/lede/actions/children；R12-06 同步 §2.2/§5.3/§7.2 归属与行数（ui 430 不含 PageFrame；workbench 1,050 含之）。

### 7.2 `PageFrame`（`workbench/PageFrame.tsx`；padded / flush 两种布局）与焦点/滚动

`PageFrame` 支持两种 body 布局（R5-03）：
- `layout="padded"`（默认；除 Skills 外所有页）：`header` + `.evo-view-pad`（`padding:6px 24px 20px; gap:12px; overflow-y:auto`；子项 `flex-shrink:0; min-width:0`）。
- `layout="flush"`（Skills 双栏/空态）：`header` + `.evo-view-body`（`flex:1; min-height:0; min-width:0; display:flex; overflow:hidden`），children 负责内部布局/独立滚动（技能库宽屏 `aside 280px` 独立滚动 + `detail` 独立滚动，footer 贴 aside 底）；空库时 Skills 自己在 flush body 内放 `.evo-view-pad.evo-empty-pad` 居中。

```tsx
export interface PageFrameProps {
  readonly view: WorkbenchViewId; readonly title: string; readonly lede: ReactNode; readonly actions?: ReactNode
  readonly layout?: 'padded' | 'flush'; readonly children: ReactNode
  readonly focusHeading?: boolean; readonly focusSeq?: number | undefined; readonly onFocusSettled?: () => void
}
export function PageFrame(props: PageFrameProps): ReactNode {
  const runtime = useRuntime()
  const scrollRef = useRef<HTMLDivElement | null>(null)
  const titleRef = useRef<HTMLHeadingElement | null>(null)
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (el !== null) el.scrollTop = runtime.scrollMemory.get(props.view) ?? 0 // 仅 padded 页；Skills 内部各自滚动/不入此 Map
    if (props.focusHeading === true && titleRef.current !== null) {
      titleRef.current.focus({ preventScroll: true })
      props.onFocusSettled?.()
    }
  }, [props.view, props.focusHeading, props.focusSeq, props.layout, runtime, props.onFocusSettled])
  return (
    <div className="evo-view" data-view={props.view}>
      <header className="evo-page-head">
        <div className="evo-page-head-copy">
          <h1 className="evo-page-title" ref={titleRef} tabIndex={-1}>{props.title}</h1>
          <p className="evo-page-lede">{props.lede}</p>
        </div>
        {props.actions === undefined ? null : <div className="evo-head-actions">{props.actions}</div>}
      </header>
      {props.layout === 'flush'
        ? <div className="evo-view-body">{props.children}</div>
        : <div className="evo-view-pad" ref={scrollRef} onScroll={event => { runtime.scrollMemory.set(props.view, event.currentTarget.scrollTop) }}>{props.children}</div>}
    </div>
  )
}
```
- 焦点交接同前：`openView(view,{focusHeading:true})`/`openSkill` 写 `shell.focusRequest={seq,target,view}`；`PageFrame` 聚焦 `h1` 后 `onFocusSettled`→`clearFocus(seq)`；`target==='skillDetail'` 不由 PageFrame 处理，由 SkillsPage 的 `handledShellSeqRef` effect 清 `focusRequest` 并聚焦详情（R12-04）；nav 清请求；内容链接/空态 CTA 传 true；设置→诊断例外见 §8.10（close 后 double rAF requestFocus）；同一视图新请求因 `focusSeq` 变化重新聚焦；`h1` 不在 `:focus-visible` 选择器列表内，不显示多余焦点环。`layout="flush"` 不跑 padded 滚动恢复；Skills 内部滚动需要记忆时用组件局部 ref 或 `ui.skills.listScroll/detailScroll`（非响应式 Map），不写 `runtime.scrollMemory`（该 Map 仅 padded view 级）。

## 8. 逐页详细设计（模型、查询、状态、动作、边界）

通用约定：每页返回一个 `PageFrame`，内部只渲染当前页；页头只有 `PageFrame` 的一个刷新/主操作区；加载中保留页头+spinner/failure；刷新失败保留已有数据并显示失败块（`refreshFailure`）；空态/错误态不出现第二个刷新；所有原始技术信息用 `TechDetails`/`RawDetails` 折叠；所有文案走 i18n key（下表 key 名为新 catalog 约定，实际落码统一登记防遗漏）。`PageFrame` 的 `focusHeading` 由 `openView(view,{focusHeading:true})` 设置，nav 点击不抢焦点；内容链接/空态 CTA 打开视图后把焦点送到目标页 h1；`openSkill` 后把焦点送到技能详情标题（窄屏为返回按钮/标题）。

### 8.1 总览 `OverviewPage`（overview / overview-steady / overview-first-run）

**查询**：`q.overview` + `q.skillsList`（最近更新，与技能库共享）+ `q.approvalAll`（脚注 stale/expired，壳探针共享）；不重复订阅 merge（attention 用 overview 原始计数）。

**模型** `models/overview.ts`（纯函数；完整字段沿用前版并修正脚注/刷新）：

```ts
export interface RecentSkillModel { readonly name: string; readonly lastAt: number | null; readonly description: string; readonly updatedLabel: string }
export type OverviewFootnoteKey = 'overview.steady.footnote' | 'overview.steady.footnote.aging' | 'overview.footnote' | 'overview.footnote.withStale' | 'overview.footnote.withExpired' | 'overview.footnote.withAging'

export interface OverviewModel {
  readonly mode: 'first-run' | 'data'
  readonly stats: readonly OverviewStatModel[]
  readonly attention: readonly OverviewAttention[]
  readonly quiet: boolean
  readonly hasUnknownAttention: boolean
  readonly recent: readonly RecentSkillModel[]
  readonly recentState: 'loading' | 'ready' | 'failed'
  readonly footnoteKey: OverviewFootnoteKey
  readonly footnoteParams: { readonly stale: number; readonly expired: number }
}
export function allCountsKnownZero(o: OverviewData): boolean {
  return o.skills === 0 && o.memoryEntries === 0 && o.pendingApprovals === 0 && o.mergePending === 0 && o.reviewFindings === 0 && o.healthWarn === 0
}
export function overviewFootnote(quiet: boolean, approvalRows: readonly ApprovalRow[] | undefined): { key: OverviewFootnoteKey; params: { stale: number; expired: number } } {
  const stale = approvalRows?.filter(r => r.status === 'stale' && r.expired !== true).length ?? 0
  const expired = approvalRows?.filter(r => r.expired === true).length ?? 0
  if (quiet) {
    // R2-13：quiet 只表示四个注意计数为 0；若仍有 stale/expired 待清理项，保留 aging 句（不能把待清理项藏掉）。
    return { key: stale > 0 || expired > 0 ? 'overview.steady.footnote.aging' : 'overview.steady.footnote', params: { stale, expired } }
  }
  // 只展示真实存在的两类；任一类为 0 用对应变体；都为 0 用基础句（不把 0 写进“另有”）。
  const key: OverviewFootnoteKey = stale > 0 && expired > 0 ? 'overview.footnote.withAging' : stale > 0 ? 'overview.footnote.withStale' : expired > 0 ? 'overview.footnote.withExpired' : 'overview.footnote'
  return { key, params: { stale, expired } }
}
```
- 首装判定：**六项全部已知为 0（null 不算 0）且 `skillsList` 已就绪且 `skills.length===0`** → `mode:'first-run'`；`skillsList` 未就绪（无 data）时若六项全 0 → 页面保持加载态（不闪错误引导）；`skillsList` 失败 → data 模式 + recent 失败块/重试，绝不误判 first-run。首装文案逐字取目标 HTML：标题“能力进化，从第一次对话开始”；正文/三步/事实句按目标（默认直接保存，开启「写入审批」才停在待我确认；合并审批另控）；主 CTA「去对话里开始」accent（`chat.startNewSession()`）+ 次「先看看例子」ghost（切 `ui.examples.overview`）；底部一行按目标 HTML（R6-09）：**`当前还没有内容` 后接六个独立 `<span>`，无中点分隔**（`.evo-first-run-facts { display:flex; flex-wrap:wrap; gap:8px 18px; }`，key 逐项）：`技能 <b>0</b>`、**`记忆条目 <b>0</b>`**、`待我确认 0`、`合并待批 0`、`复核发现 0`、`健康提醒 0`（真实值不写死数字；`overview.firstRun.facts.*` 逐项 key，不拼带“·”的单句）。**总览六卡 label/hint/aria-label 固定并纳入 copy-target 断言**：技能 / 已收录的技能数量 / 打开技能库；**记忆条目** / 长期记忆与用户画像的条目数 / 打开记忆；待我确认 / 需要你批准或拒绝的写入 / 打开待我确认；合并待批 / 等待你决定的合并建议 / 打开合并建议；复核发现 / 复核指出的待看问题 / 打开复核；健康提醒 / 健康检查里标为注意或需整理的技能 / 打开健康检查（数值 0 → `is-muted`；非 0 按目标 tone；hint/标签不得沿用旧“记忆”）。

- 数据态：`attention.length>0` → `.evo-attention`（`role=status`；title dot + `.evo-attention-link` 标签+`<b>n</b>`；顺序 approval/merge/review/health，只 count>0；点击 `openView(view,{focusHeading:true})`）；`quiet` → `.evo-quiet-line`（`.evo-quiet-dot` + “现在没有需要你处理的事。”）；`hasUnknownAttention = [approval, merge, review, health 四个注意计数任一为 undefined/null]`（**定义**：`attentionItems` 四项中 `count === undefined`；不含 memoryEntries/技能数等非注意项；加载首帧按 loading 处理不闪提示，failed 仍 unknown；单测 approval/merge/review/health 分别缺失）时 quiet 不显示，**并在注意区顶部显示 `.evo-banner.warn` 替代条（R7-08；
`role=status`）**：`overview.attentionUnavailable`“部分注意项暂时不可用：{原因}。其余计数照常显示；未读取的项不会当作 0。”+ `TechDetails` raw；对应 stat 显示 `—`+不可用原因；attention 与 quiet 互斥，两者都不渲染时该替代条仍出现；`zero` 不误判为 0。六卡为 `<button class="evo-stat is-stacked evo-stat-link">`：
label/value（warn/muted/plain）、hint、打开→；`aria-label` 按目标“打开技能库/打开记忆/打开待我确认/打开合并建议/打开复核/打开健康检查”；点击 `openView(stat.id,{focusHeading:true})`；不可用卡仍可打开对应页（hint 说明不可用），无“打开→”也可点击；零值 `is-muted`、attention 正数 `is-warn`、其余无色；CSS 用本方案统一契约 `.evo-stat.is-stacked` / `.evo-stat.is-wide` / `.evo-stat-link`（无 `evo-stat-stacked`/`.stat.wide` 别名）。

- 最近更新：`.evo-table-card` > `.evo-table-head`（左 `最近更新`；右 `来自技能历史 · 查看全部 →`，其中“查看全部 →”为 `<button class=evo-link>` 点击 `openView('skills',{focusHeading:true, resetSkills:true})`：**定案重置** skills `{query:'', filter:'all', limit:20, selected:null, detailOpen:false, openVersion:null}`（“查看全部”始终打开全量技能库；其他入口不传 resetSkills，保留上次筛选）
）→ 表头 技能/最近更新/技能描述 → 按 `lastAt` 降序取前 3（null 排后，stable name）；技能名 `<button class=evo-link>` → `openSkill(name)`；时间 `timeAgoText`（目标 1 天前等）；描述 `<span class="evo-desc-ellipsis" title={原文}>` 单行省略（原文数据不截断；不用短摘要）；无描述 `—`；`recentState==='loading'` 显示读取中；`failed` 显示 `FailureBlock` + retry `skillsList.retry`（不冒充空表）；就绪且 0 行显示“还没有技能更新”空行（非首装）。
- 脚注 `.evo-footnote`：`quiet` 用 `overview.steady.footnote`（目标：“没有需要处理的事时，这里只留一句安静确认；只有真需要你拍板或留意的事才占用第一行。”）；非 quiet 基础句（目标主图：“这里只列出最近改动的技能；待我确认、合并待批、复核发现和健康提醒只在需要你处理时才占用第一行。”）+ 仅当 stale/expired 真实计数 >0 时追加对应句（目标主图：“待我确认里另有 1 条需要重新暂存、1 条已过期；这里只统计等你直接决定的未过期条目。”）；`approvalAll` 不可用/失败时不显示追加句，不造数；`withStale`/`withExpired`/`withAging` 三个 key 由 COPY-MATRIX 逐字定义。
- 刷新：页头唯一按钮；点击后逐个 `overview.refresh(); skills.refresh(); approvalAll.refresh()`（`void`，不要 `Promise.all`）；busy 当任一 `snapshot.refreshing || snapshot.status==='loading'`（首次加载也可 disabled）；失败：`overview` 无 data → `FailureBlock` retry；有 data + `refreshFailure` → 顶部失败条不 blank；`skillsList` 失败按 recent 区失败处理，不误判 first-run。
- 验收：overview.png（seeded 主数据）、overview-steady.png（短描述独立快照）、overview-first-run.png（空 home）；attention/quiet/unknown/first-run/加载/failed/refreshFailure 测试。

### 8.2 技能库 `SkillsPage` / `SkillDetail`

**布局（R5-03/R7/R8）**：`SkillsPage` 用 `PageFrame layout="flush"`；`const [splitRef, narrow] = useSplitNarrow()`（callback ref，晚挂载也观察），`ref={splitRef}` 挂到 `<div className="evo-skills-split">`（数据 ready 时始终渲染该容器，并加 `data-narrow={narrow ? 'true' : 'false'}`；窄屏仅隐藏其中一个 pane，不卸载 split；`narrow = compact || splitNarrow` 无论是否 compact 都让 aside/detail 占满 main，R11-03 修复 wide+splitNarrow 下仅 280px 宽的空白破版）；空库/加载无 split 时 callback ref 置空、width=0，等 split 挂载后自动重新观察（ResizeObserver 实测 split 宽 <720 → 单栏；不读 viewport）；宽屏（split ≥720px；1440 目标/980 rail main≈720 双栏）在 `.evo-view-body` 内直接渲染 `.evo-skills-split` = 左栏 `.evo-skills-aside`（`280px`，含 `.evo-skills-aside-controls` 搜索/筛选、中间 `.evo-skills-list-scroll` 独立 `overflow-y:auto`、底部 `.evo-skills-aside-foot` 贴栏底） + 右栏 `.evo-skills-detail`（独立 `overflow-y:auto`）；两栏各自滚动、互不带动，页面本身不滚；header 仍由 `PageFrame` 提供（64px 默认/自适应）。窄屏（split<720px，或 `data-layout=compact` 纵向容器）：列表模式仅 aside 占满，详情模式仅 detail 占满（返回按钮）；980 展开侧栏（workbench≈700 → compact）自动单栏；空库（0 行）用 `PageFrame layout="flush"` + `.evo-view-pad.evo-empty-pad.evo-empty-main` 居中主区，不渲染 split/左栏/筛选/分页；列表滚动位置用局部 ref（切换详情再返回可恢复，不写 padded scrollMemory）。

**查询**：`q.skillsList`；详情挂载后
 `q.skillDetail(name)`、`q.skillVersions(name)`；版本面板按需 `q.skillDiff`/`q.skillBody`；与 overview/review/health 共享 `skillsList` 缓存。

**模型** `models/skills.ts`：`toSkillRow`（archived 归一化：`archived===true || state==='archived' || (archivedAt ?? null) !== null`）；`sortSkills`（pinned 先、lastAt desc、name asc）；`filterSkills(rows,filter,query)`：all / attention=`(unreadable||protectionUnknown)&&!archived` / pinned / archived；search 大小写不敏感 name/description；`skillFilterCounts` 各自 predicate 全量（不随搜索/limit 变）；空查询、limit、PAGE_SIZE=20；描述长度用 `graphemeCount(description)`。

**选中/加载/窄屏（修复 P1-03）**：

```tsx
const compact = useWorkbenchCompact() // Root Provider：workbench 实际 inline-size < 860（900 rail/1024 展开/1100 展开/390 均 compact）
const [splitRef, splitNarrow] = useSplitNarrow() // callback ref + ResizeObserver：split 实际 inline-size < 720；晚挂载/重试后也生效
const narrow = compact || splitNarrow // R9/R11：compact 或 split<720 均单栏；wide+splitNarrow（workbench 860–923/main 656–719）也全宽单栏
const [detailFocusSeq, setDetailFocusSeq] = useState(0)
const onSelectRow = (name: string): void => { patchSkills({ selected: name, detailOpen: true, openVersion: null }); if (narrow) setDetailFocusSeq(s => s + 1) } // R11-07：窄屏选行把焦点交给详情

const listReady = list.snapshot.data !== undefined && list.snapshot.status === 'ready'
const rows = useMemo(() => listReady ? sortSkills(list.snapshot.data!.skills.map(toSkillRow)) : [], [listReady, list.snapshot.data])
const filtered = filterSkills(rows, skillsUi.filter, skillsUi.query)
const shown = filtered.slice(0, skillsUi.limit)
const selectedRow = skillsUi.selected === null ? undefined : rows.find(r => r.name === skillsUi.selected)
const showList = !narrow || !skillsUi.detailOpen
const showDetail = !narrow || skillsUi.detailOpen
useEffect(() => {
  if (!listReady) return // 加载/失败期间保留 openSkill 写入的 selected/detailOpen，不清空、不默认选中首行
  if (rows.length === 0) { if (skillsUi.selected !== null) patchSkills({ selected: null, detailOpen: false, openVersion: null }); return }
  if (skillsUi.selected !== null) {
    const index = rows.findIndex(r => r.name === skillsUi.selected)
    if (index >= 0) { if (index >= skillsUi.limit) patchSkills({ limit: index + 1 }); return } // openSkill 目标在 20 名外时扩展可见范围
  }
  patchSkills({ selected: rows[0]!.name, detailOpen: false, openVersion: null })
}, [listReady, rows, skillsUi.selected, skillsUi.limit, patchSkills])
// JSX（R11-03/R11-07）：<div className="evo-skills-split" ref={splitRef} data-narrow={narrow ? 'true' : 'false'}>；行按钮 onClick={() => onSelectRow(row.name)}；<SkillDetail focusSeq={narrow ? detailFocusSeq : 0} … />；宽屏不走 detailFocusSeq
```
- 宽屏：左栏 280px + 右侧详情；默认选中排序首项（`detailOpen` 宽屏无意义）；无返回按钮、详情内无局部刷新；页头刷新唯一。窄屏：`showList` 时仅列表；点行/`openSkill` 后 `detailOpen=true` 仅详情并显示唯一返回按钮；返回只 `detailOpen:false`；窗口变宽自动显示详情。`openSkill(name)`（壳）写 `selected,detailOpen:true,openVersion:null,query:'',filter:'all',limit:20` 并设置 `focusRequest:{target:'skillDetail'}`；若技能在 20 名之后，上述 effect 扩展 limit；列表选中行滚动到可见（row ref + `scrollIntoView({block:'nearest'})`，仅在 openSkill 触发时）；若 `list` 失败但 `selected` 非空：详情仍按 name 独立加载，列表侧显示失败+重试，不清 selected；窄屏 priority 显示详情。
- **窄屏返回焦点（R10-04）**：每行 `<button class="evo-skill-row">` 通过 `rowRefs = useRef(new Map<string, HTMLButtonElement>())` 注册 `ref`；`onBack`：`backFocusRef.current = skillsUi.selected; patchSkills({ detailOpen: false })`；`useLayoutEffect` 监听 `[narrow, skillsUi.detailOpen, skillsUi.selected]`，当 `narrow && !skillsUi.detailOpen && backFocusRef.current !== null` → 聚焦 `rowRefs.current.get(target) ?? searchRef.current ?? listHeadingRef.current`，随后清 `backFocusRef`（只聚焦一次，不抢后续 Tab）；测试：390/980-expanded 详情点返回后 `document.activeElement` 为原选中行（缺失时搜索框/列表标题），Tab 续接到下一行/搜索；宽屏无返回按钮、不触发。
- **窄屏选行→详情焦点（R11-07/R12-04 统一规则）**：`SkillsPage` 只保留**一个本地单调计数器** `const [detailFocusSeq, setDetailFocusSeq] = useState(0)` + `bumpDetailFocus = () => setDetailFocusSeq(s => s + 1)`；`onSelectRow(name)`：`patchSkills({ selected: name, detailOpen: true, openVersion: null }); if (narrow) bumpDetailFocus()`（点击与键盘 Enter/Space 同一路径）；**shell `focusRequest` 不直接传 `focusSeq`**：`useEffect` 监听 `focusRequest`（`target==='skillDetail' && view==='skills'`），用 `handledShellSeqRef` 判重 `seq`，首次见到时若 `narrow` 则 `bumpDetailFocus()`，随后 `clearFocus(seq)`（`handledShellSeqRef.current = seq`）；`SkillDetail` 只收**单一** `focusSeq={narrow ? detailFocusSeq : 0}`，`useLayoutEffect` 在 `narrow && focusSeq>0 && focusSeq !== lastFocusedRef.current` 时聚焦详情标题 `h2`（`tabIndex=-1`，不可聚焦时回退返回按钮），写 `lastFocusedRef`（`name`/`narrow` 变化时重置；只执行一次，不抢后续 Tab）；**不再使用 `focusDetail`/`onFocusSettled` 两个旧 prop**（SkillDetail props 精简为 `name,row?,narrow,focusSeq,onBack`）；宽屏不 bump、不聚焦详情（行焦点保留；shell 请求仍清）；`openSkill` 壳重置 query/filter 行为不变；测试：390/980-expanded 行点击与 Tab+Enter/Space → activeElement 为详情 h2（或返回按钮）、Tab 继续在详情内；返回按 R10-04 回原行；壳 `openSkill` 窄屏也聚焦；宽屏 activeElement 保持行。
- 空库（`listReady && rows.length===0`）：不渲染左栏/搜索/筛选/分页/列表头；主区 `.evo-empty-main`：glyph、标题 **“技能库里还没有技能”**、说明“技能会把你反复交代的做法保存下来，下次遇到同类任务直接照做。在对话里让模型把一套流程写成技能，写好后会出现在这里。”、主 CTA accent「去对话里创建技能」（`chat.startNewSession({prompt:t('skills.empty.examplePrompt')})`；prompt 逐字取目标例子「帮我把刚才核对发布版本的过程整理成一个技能，以后每次发布都按这个步骤来。」）、次 CTA ghost「看一个例子」（切 `ui.examples.skills`，展开目标例子全文“例如，你可以这样告诉模型 ……”）、meta **“当前 0 个技能 · 需留意 0 · 已固定 0 · 已归档 0”**；不显示空筛选卡/重复刷新；chat 不可用/失败按 §3.5 复制引导语并提示，不假成功。
- 列表：搜索 `<input type=search>`（aria-label 搜索；onChange 清 limit=20）；四筛选 Tabs（全部/需留意/已固定/已归档 + 计数；`attention` 已剔除归档）；`.evo-skill-list` 行按钮：名称、描述两行 clamp、`.evo-skill-meta` **四项真实元信息**（R2-10）：`正文 {bodyChars ?? '—'} 字 · 附件 {supportFiles ?? '—'}
 · 历史 {versions} 条 · {lastAt!==null ? timeAgo : '—'}`（目标行样例：`正文 56 字 · 附件 0 · 历史 2 条 · 1 天前`；不写 v 号；`bodyChars/supportFiles` 缺失显示 `—`，不把缺失当 0/不丢项）、徽标（已固定 info、已归档 neutral、不可读 danger、保护未知 warn）；选中 `.is-active`/`aria-current`；点击/Tab+Enter/Space 走 `onSelectRow(name)`（窄屏附带焦点交接 R11-07/R12-04；宽屏仅 patch `{selected,detailOpen:true,openVersion:null}`）；筛选/搜索变化 limit=20；筛选空结果给清筛选 CTA（清 query+filter，不清 selected）；`shown.length < filtered.length` 显示 Pager（`加载更多`/计数）；`filtered.length===0` 显示 `EmptyState`；列表 footer `共 {rows.length} 个技能` 等真实计数（目标列表底）；测试断言四项 meta 与缺失降级。

- 详情 `SkillDetail`（props: `name`, `row?`, `narrow`, `focusSeq`, `onBack`；R12-04 单一 seq，无 `focusDetail`/`onFocusSettled`）：局部状态 `descExpanded`、`armedUndo: number|null`、`notice`（随 `key={name}` 重置）；`descExpanded` 不进 UiStore（修复 P2-10）。查询 `skillDetail(name)` + `skillVersions(name)`（独立 loading/failed/retry；失败仍显示页头/返回，不清列表）；`useLayoutEffect` 在 `narrow && focusSeq>0 && focusSeq !== lastFocusedRef.current` 时聚焦标题 `h2 tabIndex={-1}`（不可聚焦回退返回按钮）并写 `lastFocusedRef`（不直接清 shell 请求；清请求由 SkillsPage 的 `handledShellSeqRef` effect 负责）；窄屏返回按钮优先显示（`onBack`），宽屏不渲染返回。内容：
  - 标题/更新时间；描述两行 clamp（仅溢出才显示「展开全部/收起」；ResizeObserver 测 `scrollHeight > clientHeight+1`，字体/宽度变化重测，清理；展开后不测；保留 `title` 原文）；`whenToUse`；徽标：已固定 info、已归档 neutral、保护未知 warn、受保护·原因、**“不受插件管理”**；**归档时间（R5-02）**：当 `detail.archivedAt != null`（归档技能）在徽标/操作附近显示 `skills.archive.at` 本地化日期“归档于 {YYYY-MM-DD HH:mm}”（`formatDate/formatDateTime`；保留旧 `detail.archivedAt` 信息；归档时间与恢复动作成对出现；模型字段 `archivedAtLabel`；accepted fixture/单测/STATE-PARITY/COPY-MATRIX 行）；已归档技能显示「恢复」；无 archivedAt 的旧数据不显示该行、不编造。
（`managed===false`，目标文案；旧“不受本插件管理”改掉）、受管等按真实 `managed/protection`。
  - 操作：固定/取消固定、归档/恢复（busy per action；失败白话 notice；被保护/拒绝不误标成功）；“让模型帮你更新”正文提示（主文案不出现 `skill_manage`；技术详情折叠保留 `skill_manage` 工具名/原始 hint）；正文 `<pre class=evo-pre>` + 截断提示；不可读说明；support 文件列表：**live skill 后端可能只返回 `{path}`**，chars/readable 仅属性存在时显示，不把缺失当不可读（修复 P2-10）；版本 `data.content` 按 v 降序 + `data.support` 单独；每行：v、当前徽标、动作白话（baseline/create/patch/update/restore/delete/archive/consolidate/restructure/extract/merge/support-write/support-remove/undo/other 映射）、时间、字符增量（仅真实提供）、runId/summary（真实）；按钮文案按目标：**「回退」**（仅 `undoable`；先 armed 显示“确认回退到 vN？”+ 回退/取消，确认后 `history.undo`；成功 `pending` → “已提交，等待审批”；否则“已回退到 vN”）、**「与上一版比较」**、**「查看这一版正文」**（打开/切换 `VersionPanel`；`openVersion` 存 UI state）；diff 面板：against、+added/-removed、按路径 hunks、`DiffRows` 有界、truncated 提示、失败 retry；正文面板：`history.body`、truncated 提示；空版本/不可读状态保留。
- 动作/失效：pin/unpin/archive/restore/history.undo 用 Command 默认 `all-data`；成功 notice/失败 notice 在详情顶部；归档/恢复后据新快照更新；页头刷新 `skillsList.refresh()` + 若详情挂载 `skillDetail.refresh(); skillVersions.refresh()`（`void` 逐个）。
- 夹具/验收：skills.png（3 技能、历史 2 条、详情 r20-demo、发布核查清单 312 字/历史 5 条）、skills-empty.png（空 home）；>20 分页/归档/固定/保护/不可读/恢复/回退 pending/live support 缺字段测试。

### 8.3 记忆 `MemoryPage`

- 查询 `q.memory(kind)`（`kind:'memory'|'user'`，缓存独立）；页头：标题/lede（目标“长期记忆与用户画像的当前内容、预算和写入记录。”）+ `.evo-head-tabs`（长期记忆/用户画像；Pill/head tab 语义 tablist/tab、`aria-selected`、键盘箭头）+ 刷新（唯一；`memory.refresh()`）。
- 模型 `buildMemoryModel(data, kind, t, lang)`：`intro`：memory → “长期记忆 · 模型记住的做法和事实，会在后续对话里带上。”；user → 对应目标/旧真实文案（用户画像偏好/资料说明）；`stats` 四格（plain `.evo-stat`，非按钮）：记忆状态 badge（规范/空/外部/超限/过大/未知 fallback；state 映射：canonical→规范 ok、empty→空 neutral、external→外部文件 info、over-limit→超出预算 warn/danger、oversized→文件过大 danger、未知 raw）；预算：token 模式（`tokenLimit>0`）`约 {used} / {limit} token`，char 模式 `{used} / {limit} 字`（limit<=0 → “无上限”）；字符数 `{chars}`；文件路径 `{file}` 等宽（真实路径；空则 `—`）；`meter`：`role=progressbar`、`aria-valuemin=0`、`aria-valuemax=limit>0?limit:1`、`aria-valuenow=used`、`aria-valuetext`；标签“预算进度”，右侧百分比 `min(100? 可超 100 显示真实>100)`：目标 145/800 → 18%（Math.round(used/limit*100)）；`used > limit` 时超限提示“已超出预算 {used-limit} 字/token”；不伪造 token 估算（直接使用 DTO 的 `tokens`/`tokenLimit`/`chars`/`limit`；若 token 用 DTO 原值，不自行换算）。
- 条目区：`section-line` 标题「当前条目」+ hint `{n} 条`；空（首装，R7-03）：`.evo-empty-main`（glyph + 标题 + 说明 + 主 CTA「去对话里开始」`chat.startNewSession()`；不写“接口没有提供/写入记录”等旧技术句）：memory tab 标题【还没有记住任何事。】+ 说明【在对话里让模型记住一件事，或由模型在后台更新记忆（添加、替换或删除）；写入后会显示在这里。】；user tab 标题【还没有用户画像信息。】+ 说明【在对话里告诉模型你的偏好或资料，或由模型在后台更新用户画像；更新后会显示在这里。】；统计/预算/flat sections 仍显示（写入记录空句“写入记录暂未启用；这里只显示当前内容与预算。”、怎么写记忆照常、技术详情）；`buildMemoryModel` 增 `empty: entries.length===0`、`emptyTitleKey/emptyHintKey`；用户画像首装同结构（`memory-user-first-run` 可选）；COPY-MATRIX 8 语种行；旧 `memory.entries.empty`「还没有条目。」/旧 hint 不再复用；夹具空 DTO（0 条/0 历史）截图 `memory-first-run.png`；空态 CTA 走 §3.5 无 prompt 路径（不丢 prompt）；
非空 `.evo-entry-list`：每条 `.evo-entry`：`.evo-entry-meta` `第 {i} 条 · {chars} 字符` + `<p class=evo-entry-text>` 原文（`white-space: pre-wrap`，保留 `## 日期` 与换行）；只读无编辑。
- 下方 flat sections 逐字按目标：`写入记录` → “写入记录暂未启用；这里只显示当前内容与预算。”（DTO 无历史；不读死字段/不造）；`怎么写记忆` → “在对话里让模型记住一件事，或由模型在后台更新记忆（添加、替换或删除）；写入后这里会显示新条目。” + “这个页面只读；写入由模型在后台完成。” + `<details class=evo-tech><summary>技术详情</summary>写入工具：memory（添加 / 替换 / 删除）</details>`。
- 状态：加载 spinner/失败 FailureBlock retry/刷新失败保留旧数据；超限/外部/文件过大/空；用户画像 tab 同结构；未知 state fallback raw（技术详情保留原值）；窄屏统计换行/横滚。
- 验收：memory.png（memory：3 条、总 5、约 145/800 token、199 字符、memory/MEMORY.md、18%、91? 实际文件路径与条目）；用户画像 tab/首装空/超限/外置/只读；所有数字来自真实 DTO。

### 8.4 复核 `ReviewPage`（确定版；Round 2 修复 R2-07/R2-09）

- 查询：`q.review` + **`q.skillsList`**（仅为 `health.warn` 的解释提供技能描述原文长度；共享缓存；loading/failed 时降级：优先用关联 `health.signal.description_chars` 的数值 detail，否则省略字数）；页头刷新逐个 `review.refresh(); skillsList.refresh()`（`void`）；loading/failed/refreshFailure 按通用；`review.refreshFailure` 保留旧数据。
- 页头：标题「复核」+ lede（目标“自动复核最近看出的问题；按影响排序，只把需要你留意的放在前面。”）+ head-note：`enabled===true` → “自动复核已开启”；`enabled===false` → “自动复核已停用”；**无 DTO running**（`view.lastRun.status` 是执行结果，不是运行中；`review.running` 记 DTO 缺口 G-REVIEW-RUNNING，不造假字段）；刷新唯一。
- 适配：`normalizeReview(data)` 映射 `skillId→skill`（仅存在时）、保留 `detail` 仅当 DTO 提供、`lastAt = view.lastRun?.at`（有限数字）、`enabled`；`mainFindings = view.findings`（**全量**，按 level error→warn→info 稳定排序）；`qualityFindings = view.findings.filter(area==='quality')`；`qualityScores = view.quality`（真实 `{skillId,score,warn}`，只在技术详情折叠保留，不进入主指标/不造假）。指标：复核发现 = `view.findings.length`；反馈 = `data.feedback.length`；质量提示 = `qualityFindings.length`（0 时 `is-ok`，>0 warn）；上次复核 = `lastAt ? formatDateTime(lastAt) : '尚未复核'`（text/muted）。
- 头部 intro（目标 `.health-intro`）：“复核默认在对话空闲时自动运行；需要立即复核时，在对话里输入 /evolution review。”；section-line：标题「需要看的问题」，hint `{mainFindings.length} 条发现 · 按影响排序`。
- **空态（R7-03）**：`mainFindings.length===0` 时“需要看的问题”主区渲染 `.evo-empty-main`（不显示假发现/假计数）：`lastRun===null`（从未运行）→ 标题【还没有复核记录。】+ 说明【输入 `/evolution review` 可以立即复核；不操作时，复核会在对话空闲时自动运行。】；`lastRun!==null`（已运行 0 发现）→ 标题【这次复核没有需要关注的问题。】+ 说明【需要留意的发现会列在这里；可以继续查看下方的反馈、质量提示与提示。】；旧 `review.findings.empty`“没有需要关注的发现。”迁移为已运行 0 发现的平级空句（不是首装主句）；不新增运行按钮（`review.running` 仍 DTO 缺口）；feedback/quality/tips flat sections 照常；`normalizeReview` 增 `emptyKind: 'never' | 'zero' | 'findings'`（lastRun===null → never）；`review-empty`/`review-first-run` 夹具+截图+COPY-MATRIX 8 语种；
- 发现列表：每条有**级别 pill（R2-09）**：
`level==='error'` → danger「错误」；`warn` → warn「警告」；`info` → info「提示」；随后标题/解释/右侧动作/技术详情折叠。模型 `FindingView` 必须保留 `level`、`area`、`code`、`skill?`、`detail?`；原始字段进技术详情：
  - `health.warn`：`skill = finding.skill`；**标题**：skill 存在 → “{skill} 有一项健康警告”，无 skill → “有一项健康警告”（目标 L307 逐字；缺标题 key 不得退化成泛称）；说明：
`chars` 来源优先级：同上下文 `health.signal.description_chars` 的数值 detail（若 skill 相同）> `skillsList` 就绪时该技能 description 的 `graphemeCount(description)`；`skillsList` loading/failed 或无 description 时 `chars=undefined`。解释：上下文判定描述偏长（chars 可得）→ “健康检查在 {skill} 上给出警告：描述偏长（{chars} 字）。在技能库里展开阅读，或让模型精简描述即可。”；chars 不可得但同技能有描述长度信号/描述存在 → “健康检查在 {skill} 上给出警告：描述偏长。在技能库里展开阅读，或让模型精简描述即可。”；无任何描述偏长上下文 → 通用“健康检查在 {skill} 上给出了一项警告；可以在技能库里查看详情。”；无 skill → 同模板去技能名。动作：skill 存在 → 「查看 {skill}」（`openSkill(skill)`）；技术详情仅 `area: health · code: health.warn` + 存在时 `涉及技能: {skill}`；**绝不伪造 detail/180**。
  - `health.library.description_chars`：`n = parsePositiveInt(detail) ?? 1`；标题“{n} 个技能的描述超过建议长度”（n=1 目标句）；解释“健康检查的描述长度读数显示有 {n} 个技能偏长，和上一条说的是同一处问题，修一处即可。”；动作 **「查看健康检查」**（`openView('health',{focusHeading:true})`）；技术详情 `area: health · code: health.library.description_chars · detail: {raw detail}`。
  - `health.signal.description_chars`：`n = detail 原值（目标 180）`；标题“描述长度信号 {n} 字”；解释“健康检查给出的描述长度信号为 {n} 字，和上面两条说的是同一处问题；收短描述后会一起更新。”；动作 **「查看健康检查」**；技术详情 `area/code` + `涉及技能` + `{detail}`。
  - 其他已知 code（threat/feedback/citations/graph/replay/quality/health 其他）按 i18n 已知映射；有 skill 动作 `查看 {skill}`，health area 无 skill 动作 `查看健康检查`；未知 code：标题回退“{area 白话或原文} 有一项需要留意的提示”，解释只在 detail 存在时展示真实 detail，技术详情完整 raw `area/code/skillId/detail`；绝不固定成描述偏长。
- 小节 `.evo-flat-section`：`反馈`：空 → “还没有反馈记录。”；非空：target 去 `skill:` 前缀、正向/负向、平均分 `score.toFixed(2)`、warn badge、note，可打开技能；`质量提示`：空（无 qualityFindings 且无 warn score）→ “质量检查没有异常。”；非空列 quality findings（同 finding 渲染）/warn 质量评分（真实 `skillId/score`）；`提示`：空 → “没有额外提示。”；非空 warnings **经 `plainReviewWarning(warning,t)` 本地化**（完整映射见 §8.8：scan 7 类经 `plainScanReason`；5 类 analyzer 错误 → “{威胁/反馈/质量/健康/学习图谱}分析未能完成。”；未知/其他 → “有 {n} 条复核提示，详情见技术详情。”；**英文原始 warning 不进主文**，仅技术详情保留）；主区不显示原始英文诊断句；
`质量评分原始读数` 技术详情折叠仅在 `qualityScores.length>0` 时显示。
- 纯 helper 单测（有/无关联 signal、skillsList 有/无/失败、未知 code、级别 pill、空句）；无运行按钮。

### 8.5 待我确认 `ApprovalPage`（Round 2 修复 P1-04 完整关闭、R2-02、R2-11 关联）

**查询/port**：`q.approvalAll`；预览 `q.approvalPreview(id)` 仅展开时；`useConfigForm('evolution-approval')` 读 `enabled`/`approvalConfirm`；`useCommands`（§4.4）+ 局部 `armed`/`staleIds`/`expiredIds`/notice；预览 id 在 UiStore。

**模型** `models/approval.ts`（完整确定性规则；纯函数）：

```ts
export type ApprovalControl = 'approve' | 'reject' | 'cancel' | 'restage' | 'preview'
export type ApprovalKind = 'skill' | 'memory' | 'merge' | 'other'
export interface ApprovalCardModel {
  readonly raw: ApprovalRow
  readonly kind: ApprovalKind
  readonly kindLabelKey: MessageKey
  readonly title: string
  readonly visibleSummary: string | undefined
  readonly techText: string
  readonly stale: boolean
  readonly expired: boolean
  readonly notApplicable: boolean
  readonly controls: readonly ApprovalControl[]
}

export type ApprovalOverride = { readonly stale?: boolean; readonly expired?: boolean }
export interface ApprovalPresentation { readonly stale: boolean; readonly expired: boolean; readonly notApplicable: boolean; readonly controls: readonly ApprovalControl[] }
export function approvalPresentation(row: ApprovalRow, override: ApprovalOverride = {}): ApprovalPresentation {
  // 定稿控制矩阵（R7-09）：expired 永远优先；override 只追加本地 stale/expired，不可把 expired 变回可批。
  const expired = override.expired === true || row.expired === true
  const stale = !expired && (override.stale === true || row.status === 'stale')
  const actions = row.actions ?? []
  if (stale) return { stale: true, expired: false, notApplicable: false, controls: ['restage', 'preview'] } // 目标行 2：按当前内容重新暂存 + 预览
  if (expired) {
    const controls: ApprovalControl[] = []
    if (actions.includes('reject')) controls.push('reject')
    if (actions.includes('cancel')) controls.push('cancel')
    return { stale: false, expired: true, notApplicable: row.applicable === false, controls } // 目标行 3：拒绝/取消这次写入；无 approve/restage/preview（expired 无预览）
  }
  const controls: ApprovalControl[] = []
  if (row.applicable === true && actions.includes('approve')) controls.push('approve')
  if (actions.includes('reject')) controls.push('reject')
  if (actions.includes('cancel')) controls.push('cancel')
  controls.push('preview')
  return { stale: false, expired: false, notApplicable: row.applicable === false, controls } // 目标行 1 normal；notApplicable 非过期：无 approve，仍有 reject/cancel/preview + approval.notApplicable 说明
}
```
**控制矩阵/单测（R7-09）**：① normal（applicable true、actions 有 approve/reject/cancel）→ approve/reject/cancel/preview；② stale（row.status='stale' 或 override.stale）→ restage/preview（无 approve/reject/cancel）；③ expired（row.expired 或 override.expired）→ 仅 reject/cancel（按 actions 过滤；**永远无 approve/restage/preview**；override.stale 不覆盖 expired）；④ notApplicable（row.applicable=false，未过期）→ 无 approve，保留 reject/cancel/preview，显示 `approval.notApplicable`“当前内容已经变化，这条不能再直接批准；可以拒绝或取消它。”；⑤ actions=[] → 无操作按钮，仅 preview（未过期）；⑥ 过期 + actions=[] → 空 controls（无任何按钮）；⑦ override.stale 后服务端返回 expired → 过期优先；⑧ 仅 `controls.includes('preview')` 才渲染预览按钮/允许 `q.approvalPreview`；expired 行 `openPreviewId` 强制清空；目标 `approval.png` 行 1/2/3 + notApplicable/expired 筛选夹具/截图。

```ts
export function firstClause(summary: string): string {
  const s = summary.trim()
  const m = /^([^，。；;,\n]+)/.exec(s)
  return (m?.[1] ?? s).replace(/[，。；;,\n]+$/u, '').trim()
}

/** 真实 skill plan title 解析（覆盖 skill-write-service / skill-plan-builders / archive-service / extract-service / history restore+undo / curator consolidate 全部形态）。 */
export type SkillPlanAction = 'create' | 'update' | 'patch' | 'write' | 'remove' | 'pin' | 'unpin' | 'restructure' | 'archive' | 'restore' | 'extract' | 'consolidate' | 'undo' | 'other'
export interface SkillPlanRaw { readonly action: SkillPlanAction; readonly name: string; readonly filePath?: string; readonly targetName?: string; readonly version?: string; readonly sources?: readonly string[]; readonly undoKind?: string }
export function parseSkillPlanTitle(raw: string): SkillPlanRaw | undefined {
  const s = raw.trim(); let m: RegExpExecArray | null
  if ((m = /^undo\s+(.+)$/i.exec(s))) return { action: 'undo', name: '', undoKind: m[1]!.trim() }
  if ((m = /^create\s+(.+)$/i.exec(s))) return { action: 'create', name: m[1]!.trim() }
  if ((m = /^update\s+(.+)$/i.exec(s))) return { action: 'update', name: m[1]!.trim() }
  if ((m = /^patch\s+([^/]+)\/(.+)$/i.exec(s))) return { action: 'patch', name: m[1]!.trim(), filePath: m[2]!.trim() }
  if ((m = /^patch\s+(.+)$/i.exec(s))) return { action: 'patch', name: m[1]!.trim() }
  if ((m = /^write\s+([^/]+)\/(.+)$/i.exec(s))) return { action: 'write', name: m[1]!.trim(), filePath: m[2]!.trim() }
  if ((m = /^remove\s+([^/]+)\/(.+)$/i.exec(s))) return { action: 'remove', name: m[1]!.trim(), filePath: m[2]!.trim() }
  if ((m = /^(pin|unpin)\s+(.+)$/i.exec(s))) return { action: m[1]!.toLowerCase() as 'pin' | 'unpin', name: m[2]!.trim() }
  if ((m = /^restructure\s+(.+)$/i.exec(s))) return { action: 'restructure', name: m[1]!.trim() }

  if ((m = /^archive\s+(.+)$/i.exec(s))) return { action: 'archive', name: m[1]!.trim() }
  if ((m = /^restore\s+(.+?)\s+to\s+(.+)$/i.exec(s))) return { action: 'restore', name: m[1]!.trim(), version: m[2]!.trim() }
  if ((m = /^restore\s+(.+?)\s+from\s+archive\/(.+)$/i.exec(s))) return { action: 'restore', name: m[1]!.trim() }
  if ((m = /^extract\s+(.+?)\s*->\s*(.+)$/i.exec(s))) return { action: 'extract', name: m[1]!.trim(), targetName: m[2]!.trim() }
  if ((m = /^consolidate\s+(.+?)\s*->\s*(.+)$/i.exec(s))) {
    const sources = m[1]!.split(',').map(x => x.trim()).filter(x => x !== '')
    return { action: 'consolidate', name: m[2]!.trim(), targetName: m[2]!.trim(), sources }
  }
  return undefined
}
/** 系统生成的摘要（归档/curator 归档/恢复/undo）在真实后端均为英文机器句；前端对这些 action **始终以本地化 fallback 为主标题**，raw summary 只进技术详情。 */
const SYSTEM_SKILL_ACTIONS: ReadonlySet<SkillPlanAction> = new Set<SkillPlanAction>(['archive', 'restore', 'undo'])
/** 其余 action 的机器回退 summary（create/update/patch/write/remove/pin/unpin/restructure/extract/consolidate）识别；仅在确非机器句时才当人类摘要。 */
export function isMachineSkillSummary(summary: string, rawTitle: string, parsed: SkillPlanRaw | undefined): boolean {
  const s = summary.trim(); if (s === '') return false
  const low = s.toLowerCase(); const expected = new Set<string>([rawTitle.trim().toLowerCase()])
  const add = (x: string): void => { expected.add(x.toLowerCase()) }
  if (parsed !== undefined) {
    add(parsed.name); add(rawTitle)
    switch (parsed.action) {
      case 'create': add('created ' + parsed.name); break
      case 'update': add('updated ' + parsed.name); break
      case 'patch': add('patched ' + parsed.name); if (parsed.filePath !== undefined) add('patched ' + parsed.name + ' ' + parsed.filePath); break
      case 'write': if (parsed.filePath !== undefined) add('wrote ' + parsed.filePath); break
      case 'remove': if (parsed.filePath !== undefined) add('removed ' + parsed.filePath); break
      case 'pin': add('pinned ' + parsed.name); break
      case 'unpin': add('unpinned ' + parsed.name); break
      case 'restructure': add('restructured ' + parsed.name); break
      case 'extract': add('extracted from ' + parsed.name + ' into ' + (parsed.targetName ?? '')); break
      case 'consolidate': add('consolidate ' + (parsed.sources ?? []).join(', ') + ' into ' + (parsed.targetName ?? '')); add('Consolidated into ' + (parsed.targetName ?? '')); break
      case 'archive': add('archived ' + parsed.name); add('Archived by self-evolution curator'); add('nominated for archive by curator review'); break
      case 'restore': add('restored ' + parsed.name); add('restore ' + parsed.name); break
      case 'undo': add('undo ' + (parsed.undoKind ?? '')); break
      default: break
    }
  }
  if (expected.has(low)) return true
  // 已知系统/fallback 句（大小写不敏感），不误伤正常多词英文句子。
  if (/^archived by self-evolution curator$/i.test(s)) return true
  if (/^nominated for archive by curator review$/i.test(s)) return true
  if (/^idle\s+\d+d?\s*(>=|≥|>)\s*\d+d?$/i.test(s)) return true
  if (/^consolidated into\s+.+$/i.test(s)) return true
  if (/^(created|updated|patched|restructured|pinned|unpinned|restored)\s+[A-Za-z0-9._/-]+$/i.test(s)) return true
  if (/^(wrote|removed)\s+\S+$/i.test(s)) return true
  if (/^(restore|undo)\s+\S+(?:\s+\S+)*$/i.test(s) && !/[，。；;]/.test(s)) return true
  if (/^(extracted from .+ into .+|consolidate .+ into .+|merge into .+|merged .+ into .+)$/i.test(s)) return true
  return false
}
/** 无人类摘要/系统 action 的本地化 fallback（绝不回显机器英文）。 */
export function skillFallbackTitle(parsed: SkillPlanRaw | undefined, rawTitle: string, t: Translate): string {
  if (parsed === undefined) return /[\u3400-\u9fff]/u.test(rawTitle) ? rawTitle : t('approval.skill.generic')
  switch (parsed.action) {
    case 'create': return t('approval.skill.create', { name: parsed.name })
    case 'update': return t('approval.skill.update', { name: parsed.name })
    case 'patch': return parsed.filePath === undefined ? t('approval.skill.update', { name: parsed.name }) : t('approval.skill.patchFile', { name: parsed.name, path: parsed.filePath })
    case 'write': return t('approval.skill.write', { name: parsed.name, path: parsed.filePath ?? '' })
    case 'remove': return t('approval.skill.remove', { name: parsed.name, path: parsed.filePath ?? '' })
    case 'pin': return t('approval.skill.pin', { name: parsed.name })
    case 'unpin': return t('approval.skill.unpin', { name: parsed.name })
    case 'restructure': return t('approval.skill.restructure', { name: parsed.name })
    case 'archive': return t('approval.skill.archive', { name: parsed.name })
    case 'restore': return parsed.version !== undefined ? t('approval.skill.restoreVersion', { name: parsed.name, version: parsed.version }) : /from\s+archive\//i.test(rawTitle) ? t('approval.skill.restoreArchive', { name: parsed.name }) : t('approval.skill.restore', { name: parsed.name })
    case 'extract': return t('approval.skill.extract', { source: parsed.name, target: parsed.targetName ?? '' })
    case 'consolidate': return t('approval.skill.consolidate', { sources: (parsed.sources ?? []).join('、'), target: parsed.targetName ?? '' })
    case 'undo': {
      const kind = parsed.undoKind ?? ''
      return /merge/i.test(kind) ? t('approval.undo.merge') : /memory/i.test(kind) ? t('approval.undo.memory') : /skill|archive|restore|extract|consolidate/i.test(kind) ? t('approval.undo.skill') : t('approval.undo.generic')
    }
    default: return t('approval.skill.generic')
  }
}
/** 技能类 kind 判定：skill.* + history restore/undo 相关独立 kind 都归技能；undo 可撤销 merge/memory/skill，归“能力”但在 other 分支做本地化 undo 标题。 */
export function approvalKindOf(kind: string): ApprovalKind {
  if (kind.startsWith('skill') || kind === 'restore' || kind === 'archive' || kind === 'extract' || kind === 'consolidate' || kind === 'delete') return 'skill'
  if (kind.startsWith('memory')) return 'memory'
  if (kind.startsWith('merge')) return 'merge'
  return 'other'
}
/** memory 计划原始 title：`memory memory: N operation(s)` / `memory user: N operation(s)` / `memory memory: no change`；解析失败返回 undefined。 */
export interface MemoryPlanRaw { readonly target: 'memory' | 'user'; readonly operations: number | null; readonly noChange: boolean }
export function parseMemoryRaw(row: ApprovalRow): MemoryPlanRaw | undefined {
  const m = /^memory\s+(memory|user):\s*(.+)$/i.exec(row.title.trim())
  if (m === null) return undefined
  const target = m[1]!.toLowerCase() === 'user' ? 'user' : 'memory'
  const rest = m[2]!.trim()
  if (/^no change$/i.test(rest)) return { target, operations: null, noChange: true }
  const mm = /^(\d+)\s+operation(?:\(s\)|s)?$/i.exec(rest)
  if (mm === null) return undefined
  return { target, operations: Number(mm[1]), noChange: false }
}
export interface ApprovalMergeParsed { readonly sources: readonly string[]; readonly target: string; readonly humanSummary?: string }
function extractMergeSources(summary: string, target: string): string[] {
  const out: string[] = []
  for (const m of summary.matchAll(/「([^」]{1,80})」/g)) { const name = m[1]!.trim(); if (name !== '' && name !== target && !out.includes(name)) out.push(name) }
  return out.slice(0, 8)
}
/** R9-05：真实 merge plan 允许 title=`merge into T` + 人类 summary（如“保留 r20-demo，把「发布核查清单」并入其中…”）；
 * 机器摘要（merged … into … / merge into … / merge pair command / merge.author job）→ 走机器省略策略；人类摘要 → 主区保留原文并从「…」提取 sources。 */
export function parseApprovalMergeRow(row: ApprovalRow): ApprovalMergeParsed | undefined {
  const summary = row.summary.trim()
  const merged = /^merged\s+(.+?)\s+into\s+(.+)$/i.exec(summary)
  if (merged !== null) {
    const sources = merged[1]!.split('+').map(x => x.trim()).filter(x => x !== '')
    const target = merged[2]!.trim()
    if (sources.length > 0 && target !== '') return { sources, target }
  }
  const title = /^merge into\s+(.+)$/i.exec(row.title.trim())
  if (title !== null && title[1]!.trim() !== '') {
    const target = title[1]!.trim()
    const machine = /^(merged\s+.+\s+into\s+.+|merge\s+(pair command|author job)|merge\s+into\s+.+)$/i.test(summary)
    const humanSummary = summary !== '' && !machine ? summary : undefined
    const sources = humanSummary !== undefined ? extractMergeSources(humanSummary, target) : []
    return humanSummary !== undefined ? { sources, target, humanSummary } : { sources, target }
  }
  return undefined
}

export function approvalCardModel(row: ApprovalRow, t: Translate, override: ApprovalOverride = {}): ApprovalCardModel {

  const presentation = approvalPresentation(row, override)
  const kind = approvalKindOf(row.kind)
  const rawTitle = row.title.trim(); const rawSummary = row.summary.trim()
  if (kind === 'skill') {
    const parsed = parseSkillPlanTitle(rawTitle)
    const systemAction = parsed !== undefined && SYSTEM_SKILL_ACTIONS.has(parsed.action)
    const humanSummary = !systemAction && rawSummary !== '' && !isMachineSkillSummary(rawSummary, rawTitle, parsed)
    const title = humanSummary ? (firstClause(rawSummary) || rawSummary) : skillFallbackTitle(parsed, rawTitle, t)
    const rawFields = [t('approval.tech.planField', { title: rawTitle }), rawSummary !== '' && rawSummary !== rawTitle ? t('approval.tech.summaryField', { summary: rawSummary }) : ''].filter(p => p !== '')
    // R11-04：技能人类摘要行主区=首选子句、技术详情“变更说明”正文=完整人类摘要（不重复 raw/摘要原文）；系统 action/机器摘要才用中性标签的计划原文/摘要原文
    const techText = humanSummary ? rawSummary : rawFields.join('\n') // R12-03：系统 action（archive/restore/undo 等）即使 rawSummary 是非机器句，也必须保留中性“计划原文/摘要原文”；只有 humanSummary（可展示变更说明）才直接正文摘要
    return { raw: row, kind, kindLabelKey: 'approval.kind.skill', title, visibleSummary: undefined, techText, ...presentation }
  }
  if (kind === 'other') {
    const undo = /^undo\b/i.test(rawTitle) || /^undo\b/i.test(rawSummary)
    const undoKind = rawTitle.replace(/^undo\s*/i, '').trim()
    const machineOther = /^(restore|archive|consolidate|extract|merge|skill\.|memory\.|history\.|undo)\b/i.test(rawTitle)
    const title = undo
      ? (/merge/i.test(undoKind) ? t('approval.undo.merge') : /memory/i.test(undoKind) ? t('approval.undo.memory') : /skill|archive|restore|extract|consolidate/i.test(undoKind) ? t('approval.undo.skill') : t('approval.undo.generic'))
      : machineOther || rawTitle === '' ? t('approval.other.generic') : rawTitle
    const techParts = [t('approval.tech.planField', { title: rawTitle }), rawSummary !== '' && rawSummary !== rawTitle ? t('approval.tech.summaryField', { summary: rawSummary }) : ''].filter(p => p !== '')
    return { raw: row, kind, kindLabelKey: 'approval.kind.other', title, visibleSummary: undefined, techText: techParts.join('\n'), ...presentation }
  }
  if (kind === 'memory') {
    const parsed = parseMemoryRaw(row)
    const title = parsed === undefined ? t('approval.kind.memoryTitle') : parsed.target === 'user' ? t('approval.kind.userTitle') : t('approval.kind.memoryTitle')
    const visibleSummary = parsed === undefined || parsed.noChange ? (parsed?.noChange === true ? t('approval.kind.memoryNoChange') : undefined) : t('approval.kind.memorySummary', { n: parsed.operations ?? 0 })
    const techParts = [rawTitle !== rawSummary ? t('approval.tech.planField', { title: rawTitle }) : '', rawSummary !== '' ? t('approval.tech.summaryField', { summary: rawSummary }) : rawTitle].filter(p => p !== '')
    return { raw: row, kind, kindLabelKey: 'approval.kind.memory', title, visibleSummary, techText: [...new Set(techParts)].join('\n'), ...presentation }
  }

  // merge kind：按 §8.6 解析 `merged A+B into T`/`merge into T` → 标题“合并「A」到 T”+ 摘要“保留 T，把「A」并入其中；旧名字归档后仍可恢复。”；解析失败/原始机器标题回退本地化“合并技能”/“合并到 T”，绝不显示机器英文；raw 进技术详情。
  const mergeParsed = parseApprovalMergeRow(row)
  if (mergeParsed !== undefined) {
    const sources = mergeParsed.sources.join('、')
    const human = mergeParsed.humanSummary
    const title = mergeParsed.sources.length > 0 ? t('approval.kind.mergeTitle', { sources, target: mergeParsed.target }) : t('approval.kind.mergeTitleGeneric', { target: mergeParsed.target })
    const visibleSummary = human !== undefined ? human : t('approval.kind.mergeSummaryGeneric', { target: mergeParsed.target, sources })
    const rawFields = [t('approval.tech.planField', { title: rawTitle }), rawSummary !== '' && rawSummary !== rawTitle ? t('approval.tech.summaryField', { summary: rawSummary }) : ''].filter(p => p !== '')
    // R11-04：人类摘要已在主区（visibleSummary），技术详情仅保留中性“计划原文”；机器摘要仍走 rawFields（summary 已进 tech）
    const techText = human !== undefined ? [t('approval.tech.planField', { title: rawTitle })].join('\n') : rawFields.join('\n')
    return { raw: row, kind, kindLabelKey: 'approval.kind.merge', title, visibleSummary, techText, ...presentation }
  }
  return { raw: row, kind, kindLabelKey: 'approval.kind.merge', title: t('approval.other.generic'), visibleSummary: undefined, techText: [...new Set([t('approval.tech.planField', { title: rawTitle }), rawSummary !== '' && rawSummary !== rawTitle ? t('approval.tech.summaryField', { summary: rawSummary }) : ''].filter(p => p !== ''))].join('\n'), ...presentation }
}
```
- **技术详情/术语（R11-04）**：所有审批卡 `TechDetails` 的可见 `<summary>` 标题统一 `t('approval.tech.title')` = **“变更说明”**（不用“原始摘要/模型原始摘要/原始计划”作可见 label）；正文 `techText`：技能人类摘要行 = 完整人类摘要（与主区首选子句不重复堆 raw）；机器/系统 action 用中性“计划原文：{title}”/“摘要原文：{summary}”（`approval.tech.planField`/`approval.tech.summaryField`，仅技术详情内）；memory/other 同样中性标签；merge 人类摘要主区=原文、tech 仅“计划原文”，机器摘要走中性 rawFields；no “原始摘要” visible label；COPY-MATRIX/§9.1 同步；测试断言可见 summary 标题“变更说明”且不出现“原始摘要”。
**实现说明**：`parseApprovalMergeRow` 为 §8.6 合并解析 helper（`merged … into …` / `merge into …`；**R9-05**：title=`merge into T` + 人类 summary → `humanSummary` 保留主区原文、从「…」提取 sources（如“发布核查清单”→标题“合并「发布核查清单」到 r20-demo”），无「」→ generic 标题+人类摘要；机器摘要仍省略并进技术详情；夹具含人类 summary/无人名/机器 summary 三态+单测），`approvalCardModel` 的 merge 分支优先 `humanSummary`；`approvalKindOf` 明确定义；
`other` 分支对 `undo <kind>`/`restore/archive/merge/...` 机器标题一律本地化；`skill` 分支对 archive/restore/undo 系统 action **始终本地化 fallback**（raw summary 仅技术详情），其余 action 仅在 summary 非机器回退时才取首句；未知/无人类摘要一律本地化；技术详情去重保留完整 raw。

- **P1-04 完整修复（Round 3）**：`approvalKindOf` 明确定义并覆盖 `skill.*`/`restore`/`archive`/`extract`/`consolidate`/`delete`→技能、`memory.*`→记忆、`merge*`→合并、其余→能力；`history.undo` 的 `restore` plan kind=`restore` 进技能分支、`undo` plan kind=`undo` 进 other 分支做本地化 undo 标题（skill/memory/merge/通用）。**系统 action（archive/restore/undo/delete-absorbed）默认/始终本地化 fallback**：真实默认归档 `Archived by self-evolution curator`、curator `idle 31d >= 30d`/`nominated for archive by curator review`、`Consolidated into <target>`、`restore <skill>`/`undo <kind>` 等全部不会进主标题；只有 create/update/patch/write/remove/pin/unpin/restructure/extract/consolidate 且 summary **非机器回退**时才作为人类摘要取首句；其余一律 `skillFallbackTitle` 本地化，未知回退“变更技能内容/撤销上次变更”；raw title/summary 始终以 `计划原文/摘要原文` 进技术详情（不重复）。**真实路径测试**：写入审批开启下点击归档、历史回退到 vN（`history.undo` restore）、undo skill.patch/merge、curator 归档 pending、`skill_manage delete absorbed_into`，断言主标题不含 `restore`/`undo`/`Archived`/`Consolidated`/`nominated`/`idle` 等机器英文；另测全部 action×（人类中文摘要/人类英文多词摘要/机器 fallback/空）与 raw tech；后端 `summarySource/humanSummary` 标记作为未来增强（非本版必需，当前保守 fallback 已不漏机器英文）。

- **操作数（R2-02；G-APPROVAL-COUNT）**：facts 的“操作”只渲染真实 `row.operationCount`（= `plan.ops.length`）→ `操作 {n} 项`；**不写死目标图的 4/2/4、memory 2、merge 4**。真实 `patch` 为 1 op、memory 批量 2 操作也仅 1 个 write op；目标图这些数字不可由真实 DTO 达到 → 列入缺口 G-APPROVAL-COUNT：0.74.0 默认按真实数字显示并在 `STATE-FIXTURE-MATRIX`/`COPY-MATRIX` 记录图差；若用户要求逐字对齐目标图，需另立后端 DTO 语义操作数变更（或由设计 owner 书面接受真实数字并重拍目标图），Phase 0 签认；不阻塞其余 UI；夹具断言实际 `operationCount`（至少 1/内存 1）并记录值。
- **失败码区分（P2-03）**：`onFailure`：`PROPOSAL_STALE`/`STALE`/`PLAN_NOT_APPLICABLE` → `staleIds.add(id)`；`PROPOSAL_EXPIRED` → `expiredIds.add(id)`（仅拒绝/取消，不可 restage）；`PROPOSAL_NOT_PENDING` → 不本地标记，只靠 `invalidate('all-data')` 重取；`approvalPresentation(row,{stale:staleIds.has(id), expired:expiredIds.has(id)})`；列表刷新/行 id 变化/成功/切换视图清空 override。
- 页面：页头/lede 变体/head-note（仅 enabled===true “写入审批已开启”；lede：enabled 且含非技能行→kinds 版；enabled 仅技能/空→主图版；disabled/未知→关闭版）、刷新唯一（`approvalAll.refresh()` + 预览打开时 `approvalPreview.refresh()`）；空队列 `.evo-empty-main`（“没有待处理的写入”、查看技能库 CTA、0 计数、无 tabs/第二刷新）；非空 tabs 始终显示 `全部 {n}`/`只看已过期 {n}`，expired filter 空态；分页 15；卡片（标题/pills/facts/技术详情/expired 淡底不降 opacity/stale 提示/notApplicable 提示/动作按 controls；armed ask/auto；busy per-row）；预览（loading/failed/available false reason+stale/available true 文件 diff/truncated/totalFiles）；命令/通知（默认 all-data；onSuccess 清 armed/preview、notice；onFailure 标记 override；成功失败都重取）；脚注；验收 approval.png/kinds/empty/preview/失败/仅一类脚注。

### 8.6 合并建议 `MergePage`（修复 P1-08/P2-02/P2-07）

**查询**：`q.mergeView`（壳探针共享）；Cursor `mergeRowsDef`，**有效请求参数 `{ queue, expired: effectiveExpired }`**，其中 **`effectiveExpired = queue === 'pending' && expiredOnly`**（不是 `expired: expiredOnly`）；**`expiredCount = mergeView.snapshot.data?.expired.length ?? 0`**（定义：MergeViewData.expired 真实行数；用于 tabs/开关/空态，不混 counts）；`q.mergeHistory` 仅 `historyOpen`；`q.mergeBody({id,name,side})` 仅 pair 展开时；`useConfigForm('merge')` 读 `mergeApproval`；`sessionId()`。

**模型** `models/merge.ts`：

```ts
export const MERGE_B_EXCERPT_CHARS = 51
export interface MergeSideView { readonly side: 'a' | 'b'; readonly name: string; readonly label: 'A' | 'B'; readonly role: 'target' | 'source' }
/** 标题：既有目标（target 是 a 或 b）→“目标 + 另一方”；create-umbrella（伞名不是 A/B 一侧）→“a + b”（伞名只在 facts「合并到」与技术详情）。 */
export function mergeTitle(row: MergeRow): string {
  const a = row.a.trim(), b = row.b.trim()
  const target = (row.targetName || row.target || '').trim()
  if (row.mode === 'merge-into-existing' && target !== '' && (target === a || target === b)) {
    return target + ' + ' + (target === a ? b : a)
  }
  if (a !== '' && b !== '') return a + ' + ' + b
  return a || b || target || row.id
}
/** 正文顺序：既有目标所在侧在前；label 按真实 DTO side（A/B）。create-umbrella 只有 A、B 两侧（A 后 B），不把伞名伪装成一侧。 */
export function mergeSides(row: MergeRow): readonly MergeSideView[] {
  const target = (row.targetName || row.target || '').trim()
  const existing = row.mode === 'merge-into-existing' && target !== '' && (target === row.a.trim() || target === row.b.trim())
  const sides: MergeSideView[] = []
  if (row.a.trim() !== '') sides.push({ side: 'a', name: row.a, label: 'A', role: existing && row.a === target ? 'target' : 'source' })
  if (row.b.trim() !== '') sides.push({ side: 'b', name: row.b, label: 'B', role: existing && row.b === target ? 'target' : 'source' })
  return existing ? sides.sort((x, y) => Number(y.role === 'target') - Number(x.role === 'target')) : sides
}

/**
 * MergeBodyData.text 是整份 SKILL.md 原文（含 YAML frontmatter，domain/merge/view.ts liveSkillText）；
 * 主区必须与技能库/历史正文同一展示投影：去 frontmatter 块 + 一个前导空行（等价后端 rows/runtime displayBody/readSkillDoc 语义），
 * 无 frontmatter 或 body 为空时返回原文。纯字符串边界解析，不 import yaml/不新增依赖；Phase 0 用真实 fixture 与后端 displayBody 对账。
 */
/** 与后端共用同一纯函数（shared/frontmatter-locate.ts，不 import yaml）：精确 `---` fence、CRLF→LF、BOM、去 frontmatter + 一个前导空行；空 body/无 frontmatter/非法 fence 返回原文。 */
import { displayBodyText } from '../../shared/frontmatter-locate.ts'
export const displayMergeBody = displayBodyText
export function mergeBodyTextModel(data: MergeBodyData, t: Translate): MergeBodyTextModel {
  const projected = displayMergeBody(data.text)
  // truncated 且 frontmatter 不完整（无闭合 fence）时 displayBodyText 返回原文；主区不得回显不完整 frontmatter：置空按截断提示处理。
  const display = data.truncated && projected === data.text && /^---(?:\r?\n|$)/.test(data.text.replace(/^\uFEFF/, '')) ? '' : projected /* R6-08：判前剥 BOM，BOM+truncated 未闭合 frontmatter 同样置空 */
  const graphemes = graphemeParts(display)
  const totalChars = data.truncated ? undefined : graphemes.length
  const excerptGraphemes = graphemes.slice(0, MERGE_B_EXCERPT_CHARS)
  const excerpt = excerptGraphemes.join('')
  const fullLabel = totalChars === undefined ? t('merge.body.availableChars', { n: graphemes.length, bytes: data.totalBytes }) : t('merge.body.fullChars', { n: totalChars })
  const excerptLabel = totalChars === undefined ? t('merge.body.excerptTruncated', { n: excerptGraphemes.length, bytes: data.totalBytes }) : t('merge.body.excerptChars', { n: excerptGraphemes.length, total: totalChars })
  return { full: display, chars: graphemes.length, totalChars, totalBytes: data.totalBytes, truncated: data.truncated, excerpt, excerptChars: excerptGraphemes.length, fullLabel, excerptLabel }
}

export function mergeProgressLabel(row: MergeRow, t: Translate): string {
  if (row.queue === 'pending' && row.stage === 'decide' && row.expired !== true) return t('merge.progress.decide') // “已判定，等你决定”
  if (row.expired) return t('merge.row.expired')
  return tryKeyOr(t, 'merge.progress.' + String(row.stage ?? row.state ?? row.queue), t('merge.progress.other'))
}
```
- **mapping 分支（R2-05 修复）**：`mode==='merge-into-existing'` 且 target∈{a,b} → 标题 `target + 另一方`、正文目标侧在前 + 另一侧（label 保持真实 A/B；target=a 时 A 在左与目标图一致，target=b 时 B 在左）；`mode==='create-umbrella'` → 标题 `a + b`（不出现“伞名 + a”漏源），正文 A、B 两侧（A 后 B），facts「合并到」显示真实 `targetName||target`（“新建 {target}”=create-umbrella / “合并到 {target}”=existing），tech 保留 `mode/stage/queue/state`；`names/a/b` 缺失时回退已有名称不丢来源；`merge.body` 查询用真实 `side/name`。单测覆盖：target=a、target=b、create-umbrella 新伞名、a/b 含 targetName、缺名；断言 title 与 sides 的展示顺序/名称一致且 umbrella 标题含两个来源。`MergeRow.failure` 恒 null 不依赖；失败来自 `reason`、`notes/degraded`、命令失败码。tech 原始 `stage: … · queue: … · state: … · confidence: … · createdAt: …`（stage 实际值，目标 decide；不写 judge），缺字段不造。

- 页头：标题「合并建议」；**lede 与空态正文分开（R2-09）**：`mergeApproval===true` → lede “合并审批已开启：待确认的合并先由你拍板，其余队列按需查看。合并会保留一份技能，旧名字归档后仍可恢复。”；否则（默认关闭/未知）→ lede **“开启「合并审批」后，待确认的合并才会由你拍板；其余队列按需查看。”**（目标 merge-empty lede 短句）；空态正文 key `merge.empty.body`：默认关闭 → 目标长句“开启设置里的「合并审批」后，被判重复的技能才会停在「合并待确认」，由你决定是否合并；默认关闭时会按设置直接合并”；`mergeApproval===true` 但空 → “合并审批已开启，当前没有待确认的合并；可切换其他队列查看。”；`mergeApproval` 仅 `snapshot.value?.mergeApproval===true` 才视为开启；动作「查看历史」/「刷新」（唯一；`mergeView.refresh()` + `cursors.invalidate(['merge'])`）；COPY-MATRIX 登记 lede/body 两 key。

- 队列：`QUEUES=[verify,pending,fuse,skipped]`；标签 待复核/合并待确认/待合并/已忽略；计数来自 `merge.view.counts`；下划线 tabs（tablist/tab/aria-selected/键盘）；默认 `pending`；**切队列（R4-03）**：`onSelectQueue(next)` 必须 patch `{queue: next, expiredOnly: false, openRowId: null, excerptExpanded: false}`（强制清 `expiredOnly`）；`expiredOnly` 仅 pending 可用，`showExpiredToggle = queue==='pending' && ((counts.pending ?? 0) > 0 || expiredCount > 0)`（目标 merge.png 显示；merge-empty 隐藏）；**有效请求参数 `effectiveExpired = queue === 'pending' && expiredOnly`**，key/load/loadMore 统一用 `{queue, expired: effectiveExpired}`（即使 UI 状态残留 true，非 pending 也永不发 `expired:true`，避免后端 `badQuery('queue','expired rows only exist in the pending queue')` 400）；切回 pending 后 `expiredOnly` 仍为 false（用户需重新开启）。
- 列表：`useCursorQuery(mergeRowsDef, { queue, expired: effectiveExpired })`；`rows` 渲染；ready 且空 → 空态：居中 glyph + 标题/说明（pending 空态目标文案说明两态；其他队列各自空态模板）+ 主 CTA「查看技能库」（`openView('skills',{focusHeading:true})`）+ meta `待复核 0 · 合并待确认 0 · 待合并 0 · 已忽略 0`（四队列真实计数）+ 无第二刷新；空态仍显示队列 tabs；`loading` spinner；`failure` FailureBlock retry；`refreshFailure` 保留旧行+顶部失败条；`moreFailure` 保留 rows/nextCursor + 重试；`nextCursor` 显示“加载更多”（busy/失败可重试）。**回归测试**：pending 开启只看已过期 → 切 verify/fuse/skipped，断言请求 `expired:false` 且无错误页；切回 pending 时开关为关；pending + expiredOnly 请求 `expired:true`；key 只由 `(queue, effectiveExpired)` 决定。

- 卡：`.evo-decision.evo-merge-row`：标题 `mergeTitle`；pills：pending 未过期 info「待你决定」、expired neutral「已过期」，其他 queue/state 按真实值给白话徽标；stage 只进技术详情；**摘要/理由（R2-09/R3-02）**：`mergeSummary(row,t)`：raw summary 非空且非机器句 → 原文；机器/空 → 通用“保留 {target}，把来源并入；旧名字归档后仍可恢复。”；`mergeRationale(row,t)`：raw rationale 非空且**非机器默认句**（`merge pair command`、`merge.author job`、`Merge <sources> into <target>`、`merge into …`/`merged … into …`、等于 raw title/summary）→ 显示“理由 · {rationale}”；否则**省略“理由”行**（不显示机器英文/不造通用理由），raw 进技术详情；目标 merge.png 人类叙事 summary/rationale 必须由真实 merge plan 产出（G-MERGE-SUMMARY；夹具验真实 `/evolution merge pair` 等路径 DTO，若真实路径仅机器 rationale 则省略并在 COPY-MATRIX/缺口记录图差）；facts：合并到（existing→`合并到 {target}`；create-umbrella→`新建 {target}`）、置信度（真实、缺则不显示）、当前进度、创建于、暂存到期、操作数仅真实 `row.operationCount`（目标 4 等不可达见 G-APPROVAL-COUNT）、`reason`/notes/degraded 按真实白话显示（raw 进 tech）；expired 行提示且无 decision 按钮；`is-expired` 淡底淡线不降 opacity。

- 双方正文（**R3-03 侧别 + R4-02 去 frontmatter**）：`pairOpen` 默认 true（details/按钮，用户可折叠）；`mergeSides` 目标侧在前；`excerptSide = existing(目标在 a/b) ? 来源侧 : (sides[1]?.side ?? 'b')`，`fullSide = existing ? 目标侧 : (sides[0]?.side ?? 'a')`（target=a：A 全文、B 节选；target=b：B 全文、A 节选；umbrella：A 全文、B 节选）；每侧 `q.mergeBody({id,name,side})`；**`MergeBodyData.text` 为含 YAML frontmatter 的 SKILL.md 原文 → `mergeBodyTextModel` 先 `displayMergeBody`（**与后端共用同一纯函数** `shared/frontmatter-locate.ts#displayBodyText`：从 `frontmatter-block.ts` 移出原 `locateFrontmatterBlock`/相关类型（行为逐字不变，frontmatter-block 重导出保持旧 import）；后端 `rows/runtime.ts` 的 `displayBody` 改调同一函数；精确 `---` fence（不接受尾随空格/`...`）、CRLF→LF、BOM、空 frontmatter、去 frontmatter+一个前导空行；空 body/无 frontmatter/非法 fence 返回原文；client 直接 import 纯模块（不引 yaml）；**不再复制近似正则**；边界等价由“同一函数 + 对账测试”保证）
，字数/节选/全文/按钮字数全部基于展示正文**（`graphemeParts` 按字素切 51，绝不切 emoji/组合字符，与后端 `text.count` 同口径；frontmatter 不进主区，需要时 raw 进技术详情）；目标 r20-demo 展示正文 56 字、发布核查清单 312 字 → A `全文 56 字`、B `节选 51 / 312 字`；全文侧显示 `<p>` 全文 + `全文 {n} 字`；节选侧显示前 51 字素 + `节选 51 / 312 字` + 技能名按钮 `openSkill`；按钮按真实 label：`展开 {label} 侧全文（{n} 字）`/`收起 {label} 侧全文`（target=a/umbrella → “展开 B 侧全文（312 字）”；target=b → “展开 A 侧全文”），切 `ui.merge.excerptExpanded`（切行/切队列重置 false）；展开显示真实 full + `全文 {n} 字`；小字“全文也可在技能库查看”；`truncated` 时只标已取回字数 + totalBytes + 截断提示（展示投影可能不完整，不编总字数）；loading/failed retry；raw frontmatter 不进主区。**夹具**：真实 SKILL.md 含 frontmatter（描述 180 等）+ 正文 56/312；展示投影后断言 56/312/51；后端 `displayBody` 对账（Phase 0 脚本）；`G-MERGE-BODY-DISPLAY`。

- 决定：批准合并 ink / 暂不合并 default（按真实 queue pending、未过期、state 可决策渲染；不读恒空 `actions`；后端拒绝则显示错误/重同步）；点击 `merge.decision {rowId, verb:'approve'|'reject', ...(sessionId? {sessionId}: {})}`；busy per row；成功 notice + 清 sessionHint + 失效 all-data；失败码 session 类（`SESSION_REQUIRED`/`SESSION_MISSING`/`NEEDS_LIVE_SESSION`）或 `data.ok===false` 且 code session → 显示 `merge.session.note`（“合并决策需要当前会话；可以到「待我确认」页处理，或在对话里运行 /evolution merge …” + 对应出路，不重试/不伪造成功）；其他失败显示原因；`data.ok===false` 且非 session 一律失效重取；过期/失效类同 Command 恢复。
- 历史：`HistoryPanel` 仅 `historyOpen` 时读取 `q.mergeHistory`：loading/failed retry/empty“还没有合并历史。”；条目 name、kind（已合并/已撤销）、reason 白话/fallback、lastVersion、archivedAt、sourceRunId（技术详情/次要）；关闭按钮；信息不丢。
- 脚注目标 merge 页（重复技能口径；开启后同时出现在待我确认与合并建议，同一决定）；验收：merge.png（独立 home：审批开、pending 1、target=a=r20-demo、A 56/B 312、confidence .82、stage decide、createdAt/expiresAt 真实、summary/rationale 来自真实 merge plan、待我确认 2/合并建议 1）、merge-empty.png（默认关、pending 0、无 expired toggle、短 lede/长空态正文/CTA/0 计数）、目标在左（target=a/target=b）、umbrella（a+b 标题、A/B 两侧、无伪造伞名侧）、expiredOnly 请求参数单测、truncated/无会话/失败/历史/多页。

### 8.7 自动整理 `CuratorPage`（修复 P1-05/P2-08）

- 查询 `q.curator` + `useConfigForm('evolution-approval')`（说明句：默认直接保存；开启写入审批后停下确认——仅 `enabled===true` 才声称开启，未知用中性“写入审批状态未知”，不造假）；页头：「立即整理」accent（busy/loading disabled）+「刷新」outline（唯一刷新；`curator.refresh()`）。
- 数据/归一化：`status = data.status`；`suppressed.names`；`normalizeCurator` 将 `lastRunAt:null`/`lastSummary:null` 归一为 `undefined`；`runs` 为真实 `{runId,status,at,result}`（保留 `at`/status/result；旧 `CuratorRunSummaryView` 字段对齐）；`plan` 仅 `{name,kind}`；`lifecycle` 仅 `{name,state}`；**不读取/渲染 reason/at/staleDays/idleDays/target 等非真实字段**。`localizeCuratorSummary` 纯映射：`first-run-deferred`→“首次整理稍后开始，无需操作”；其他已知/未知摘要按旧白话/原值 fallback；`localizeCuratorRunMessage`/skip 原因映射同旧真实值。
- 首装状态机（P1-05 修复）：
  - `isFirstRun = status.runCount === 0 && status.runs.length === 0 && status.lastSummary === 'first-run-deferred'`（**不要求 lastRunAt 为 null**：真实 deferred tick 会在同一笔 state 写 `lastRunAt = now` + `lastSummary='first-run-deferred'`，目标图显示“上次检查 2026-12-20 22:56”）。
  - `neverChecked = status.runCount === 0 && status.runs.length === 0 && status.lastSummary === undefined`（空 home 从未 tick 的兼容态）：显示“尚未检查”/上次检查 `—`，不伪造 deferred 文案；不把 `first-run-deferred` 原件当主文。
  - 夹具必须通过真实 deferred tick（固定时钟）产生 first-run：`lastRunAt` 有真实数字、`lastSummary='first-run-deferred'`、`runCount=0`、`runs/plan/lifecycle/suppressed` 空。
- 状态条 `.evo-handoff`（目标 curator.png）：未暂停 → 标题“自动整理已开启”+ 说明“自动整理会按当前设置处理过期、归档或合并；默认直接保存，开启「写入审批」后会先停下来等你确认。”（approval enabled 时后句按开启态；未知省略断言）+ 按钮「暂停自动整理」（`curator.pause {paused:true}`）；暂停 → 标题“自动整理已暂停”+ 说明 + 按钮「恢复自动整理」（`{paused:false}`）；busy disabled。
- 指标三格（plain `.evo-stat`；目标首装用“上次检查/0 次/首次整理稍后开始，无需操作”；已运行用“上次整理/运行次数/上次结果”）：`lastLabel`：first-run/neverChecked→“上次检查”，否则“上次整理”；值：`lastRunAt !== undefined ? formatDateTime(lastRunAt) : '—'`（text）；`runCount` → `{n} 次`（0 用 is-muted；目标 first-run 0 次）；`lastSummary` → `lastSummary ? localizeCuratorSummary(lastSummary, t) : '尚无摘要'`（first-run 即“首次整理稍后开始，无需操作”；`lastSummary` 为空/未知不写代码原文）；第三格 `is-wide`（`.evo-stat.is-wide`）；`lastRunId/reportRunId/reportArtifactId` 等真实值只进技术详情，不伪造。
- 最近运行记录 `.evo-table-card`：head `最近运行记录` + hint `最近 8 次`；表头 运行编号/结果/时间；`runs.slice(0, 8)`；运行编号原值等宽；**结果 badge 映射（R4-07 补全真实终态）**：`succeeded`/`ok`/`completed`/`normal` → ok「正常」；`failed`/`error` → danger「失败」；`cancelled` → neutral「已取消」；`interrupted` → warn「已中断」；`running` → info「运行中」；`skipped` → neutral「已跳过」；`partial`/`changed` → warn「部分完成」；未知 fallback 原值；时间 `formatDateTime(at)`；空行文案“还没有运行记录。首次整理会先记录时间基线；之后按整理间隔在对话空闲时自动整理。”；首装软卡（目标 L536-544 文案逐字：首次说明和真实 tech details `lastSummary: first-run-deferred · runCount: 0` 等；COPY-MATRIX 逐字登记）；first-run 时运行记录卡**仍渲染为空表卡**：标题“最近运行记录”+hint“最近 8 次”+**无列标题行**（首装空表不渲染 `<thead>`；非空才显示运行编号/结果/时间表头；对照目标 L541-547/curator-first-run.png）+空行**“还没有运行记录。
首次整理会先记录时间基线；之后按整理间隔在对话空闲时自动整理。”**；软卡在指标下、空表卡上方，**二者同时存在**；不得以软卡替代/删除运行记录表（R6-01；目标 L541-547 + curator-first-run.png 对照）。

- **`localizeCuratorSummary` 真实形态（R4-07）**：先匹配 `first-run-deferred` → “首次整理稍后开始，无需操作”；匹配 `/^run:\s*stale:(\d+)\s+archived:(\d+)\s+pending:(\d+)\s+consolidated:(\d+)\s+failed:(\d+)/i` → “过期 {stale} · 归档 {archived} · 待批 {pending} · 合并 {consolidated} · 失败 {failed}”（目标“上次结果”）；已知旧 summary 白话映射；未知/无法解析 → 通用“上次整理已完成/请查看运行记录”或安全 fallback（不显示机器英文；raw summary 放技术详情）；单测覆盖 `run: stale:0 archived:0 pending:1 consolidated:0 failed:0`、succeeded/cancelled/interrupted/running、first-run-deferred、未知。

- **首装软卡（first-run 时位于指标下、运行记录表上方；不替代运行记录表；目标逐字；R6-01）**：
“首次整理会先记录时间基线，之后按整理间隔在对话空闲时自动开始。现在不需要你做任何事；想现在整理，可以点右上角「立即整理」。”；技术详情 `lastSummary: first-run-deferred · runCount: 0`；正常态不显示。
- 三块 flat sections（空态文案逐字取目标 mockup L549-551，不写“尚无计划/当前没有需要整理的技能”等泛化句；非空才渲染行）：
  - `当前计划`：行 `.evo-curator-row`：技能名 `<button class=evo-name>` → `openSkill(name)`；kind pill（stale→过期 info；archive→归档 neutral；reactivate→重新启用 info；未知 fallback 原值）；右侧 meta“点击名称查看技能”（目标）；空文案：**“还没有可整理的计划。出现可以过期、归档或重新启用的技能时，会列在这里，并可以打开对应技能。”**（首装/非首装同一句）。
  - `生命周期`：技能名、state pill（stale→已过时 warn；archived→已归档 neutral；未知 fallback）、右侧「不再整理」按钮（`suppressTarget===name` 时行内展开表单：可选原因输入 + 「确认不再整理」+「取消」；不单击直接执行）；空文案：**“还没有需要展示的生命周期变化。有过时或归档候选时会列在这里，并可以设为不再整理。”**
  - `不再整理`：names 行：名字（不可点）+「恢复整理」（`curator.unsuppress {name}`；busy per name）；空文案：**“没有被设为不再整理的条目。”**；`suppressed.version/future` 只进技术详情。

- `立即整理`：`curator.run {}` 使用 **`curatorRunDef`（§4.4 outcome；真实路由 `serviceResult` 把业务失败转 HTTP 失败 envelope）**：`r = normalizeCuratorRun(data)`；`skipped` → `neutral`（用 `CURATOR_SKIP_KEYS` 整句白话 notice；未知码通用句；不刷新、不调用 onSuccess；原码不显示）
；`r.failed.length>0` → `partial`（onSuccess 仍执行写入 `ui.curator.runResult` 展示本次结果卡；错误 notice `curator.run.partial`；失效 all-data）；成功 → ok + notice `curator.run.done` + 失效 all-data；**HTTP 失败（含 `PLAN_INVALID` 等不可恢复码，或 `curator.run` 的 `ok:false` envelope）走统一失败分支：错误 notice、`onFailure`，并由 `failureInvalidate: () => 'all-data'` 强制重取（不保留旧运行记录）**；不再写 `data.ok===false` 分支（正常路由不可达，已删除）。`onSuccess` 只存 `ui.curator.runResult = r`（真实 archived/pending/consolidated/stale/failed/message/runId；无数组不造）；错误不清旧数据；「本次整理结果」卡：每组 count/names；message 白话；skipped 只显示 notice；partial/failed 保留结果卡供查看。

- **本次整理结果卡白话（R7-06）**：`normalizeCuratorRun` 的 archived/pending/consolidated/stale/failed 行**主区只显示 `name`**（不拼 `name (reason)`）；`reason` 经 `plainCuratorResultReason(reason,t)`：`idle 31d >= 30d` → “闲置超过整理间隔”；`nominated for archive by curator review` → “整理检查提名为归档候选”；`consolidate into {target}`/`merge … into {target}` → “合并到 {target}”；`PLAN_INVALID` 前缀 → “整理方案失效，已放弃本次变更”；未知/其他 → “本次未完成（详情见技术详情）”；**英文 raw reason 不进主文**，`failed` 显示 `{name}：{plainCuratorResultReason}`，raw 全量在技术详情；`message` 若为机器英文同样走已知映射/通用句，raw 技术详情；单测 archived `idle 31d >= 30d`、`nominated for archive by curator review`、`consolidate into target`、failed `PLAN_INVALID: …`、未知 reason。
- 动作/失效：pause/suppress/unsuppress 默认 all-data；
onSuccess 清 suppressTarget/reason 并 notice；失败保留输入/notice；busy/notice/refreshFailure；`curator.suppress` 的 reason 可选，trim 后非空才传；`再次确认` 行内二步。验收：curator.png（运行 1 次、上周计划/生命周期/不再整理真实）、curator-first-run.png（真实 deferred tick：上次检查有日期、0 次、上次结果白话、三空文案、首装软卡/tech）；paused/runResult/skipped/部分/失败/空列表测试。

### 8.8 维护 `MaintenancePage` / 健康检查 `HealthPage`（修复 P1-06/P1-12/P2-05）

**Maintenance**（`MaintenancePage`）：

- 查询 `q.maintenance`；`useConfigForm('maintenance')` 仅在报告无 handoff 时回退；页头：生成报告 accent（`maintenanceRunDef('run')`）+ 重新检查 outline（`maintenanceRunDef('facts')`）；**全页唯一刷新入口**（无第三刷新按钮；busy 由命令 `busy`、运行中由 `status.active` 真实徽标）；**命令反馈走 §4.4 outcome（R2-04）**：超时/`data.ok:false`（含 RUN_EXPIRED）→ 错误 notice “维护没有完成：{原因/超时}”，不报成功、不失效、不进入失败结果；`skipped:'cancelled'` → info “已取消维护”，不报成功/不失效；`cooldown`/`already-running` → 错误/提示 notice 对应白话，不失效；`run` 成功 → ok notice + all-data；`facts` 成功 → ok notice + invalidate `['maintenance','health','overview']`（报告区按冻结 facts 不动；仅当前事实变新）。页面不再自判 `data.ok/skipped`。
- **时点一致性（R2-03 Round 4 修复：仅比较“不受报告自身写入污染”的健康语义事实）**：`envelope = data.report`；`report = envelope.report`；`reportFacts = report.facts`（报告时点冻结）；`currentFacts = data.facts`（顶层每次重算，`generatedAt` 是读时 now，**不可用于比较**）；`currentReachability = data.reachability`。真实 `maintenance.run` 写报告会推进 DB `rev` 并把 report artifact 纳入 `reachability`（reports.artifacts / history.content），因此**签名必须排除 `rev` 与 `reachability`**（也排除 `generatedAt/readAt`）：`factsSignature(f) = stableStringify({ counts: f.counts, health: { library: f.health.library, rows: f.health.rows, scan: f.health.scan, warned: f.health.warned } })`（按字段固定顺序/键排序的规范化 JSON；`health` 是技能/健康语义事实，报告自身写入不改变它）。`factsChanged = envelope !== null && factsSignature(reportFacts) !== factsSignature(currentFacts)`；仅 `true` 显示 `.evo-facts-fresh`：“当前事实已重新检查；下面仍是上次生成的报告（{report 生成时间}）。点「生成报告」更新报告。”。**验证（必须用真实 `maintenance.run`/单调前进时钟，不能只 fake）**：① T0 生成报告 → 立即读 `maintenance.view`（T0+N，rev/reachability 因报告写入已变）→ 签名相等 → **无提示**；② 外部改技能/描述/健康状态 → counts/health 变 → 提示出现；③ T1 重新生成报告 → 新 reportFacts 与随后 currentFacts 签名相等 → 提示消失；④ 仅 `rev/reachability` 因自身报告变化不触发提示。存在报告时报告区所有内容仍统一取 `reportFacts`；`currentFacts` 仅无报告预览/上述提示；`§12.1c` 主夹具不要求对象相等，只要求签名相等/无提示。

- 数据层级：`envelope.report` 是 `MaintainReportData`：`findings = report.findings`、`failed = report.failed`、`noIssues = report.noIssues`、`noIssuesReason = report.noIssuesReason`、`startedAt/finishedAt = report.startedAt/finishedAt`、`resultRef = envelope.resultRef`（= report.resultRef）、`handoff = report.handoff`（`{enabled,prompt?}`）；`facts` 仅取 `reportFacts`（报告区）；**不造 `checkedAt`/`timestamp-density`/`status=`/`stamps`/`evaluated`/`signalValue` 等**。
- 报告状态（主区，R10 定稿）：`envelope===null` → 空态“还没有维护报告”+ 可生成引导（可附 currentFacts 只读预览，标注非报告）；**clean `noIssues===true`**（后端仅此时无 reason）→ 标题行 pill ok「正常」/文案“这次没有发现问题。”+ 无警告胶囊；**不读取/不渲染 `noIssuesReason`、不调用映射**；**`noIssues===false`**：① `over`（有 over findings/signals）→ `.evo-banner.warn`（失败多时 danger）：`summarizeMaintenanceFindings(reportFacts, findings)`（description_chars 库级 value "1"/detail "over in: X" + 技能级 skillId X/value 180/threshold 60 归并一处问题 count=2；目标“发现 2 项记录，同一处问题：描述长度偏长（r20-demo）。”）；一般 over signal 白话“超出参考值”；标题行胶囊 `发现 {n} 项` warn + hint 生成于 `formatDateTime(report.finishedAt ?? reportFacts.generatedAt)`；② `failed.length>0` → `failed` 列表主区可见：`技能 {name} 未能检查：{plainMaintenanceFailure(reason,t)}`（`unreadable:`→“技能文件无法读取，未能检查。”；`support-unknown:`→“附件清单无法读取，未能检查。”；`support-incomplete:`→“附件检查不完整。”；未知→“检查未完成。”；英文 raw 仅技术详情）；③ **部分原因独立谓词（R10-02/R9-02）**：`const hasPartialReason = failed.length > 0 || reportFacts.health.scan.truncated === true`（unreadable/supportUnknown/supportIncomplete 由 failed 覆盖；`scan.truncated` 覆盖 ④ bounded read；**与 over 独立**；纯 over 完整扫描 `failed=[] && scan.truncated===false` → `hasPartialReason=false`，**不得显示“这次检查没有完成。”**）；`hasPartialReason===true` 时**始终**显示 `.evo-banner.warn`“这次检查没有完成。”+ `plainPartialNoIssuesReason(report.noIssuesReason ?? '', t)`；解析器 `parseNoIssuesClauses(raw)` 先按 6 类完整正则/固定串全局匹配并消费（④ 整句优先；**不得直接按 `; ` split**；每次处理一处；剩余非空片段→unknown），`plainNoIssuesReason` 返回全部六类映射，`plainPartialNoIssuesReason` 只输出部分类（unreadable/unknown support/partial support/bounded read/unknown；over/failed 类分别由 ①② 展示不重复）；无部分类→“部分检查未完成。”；**clean 不显示**；**纯 over 完整扫描不显示**；raw 只进技术详情；单测真实 `noIssuesOf`：① clean；② 仅 bounded（`noIssues:false`/failed=[]/over=0/truncated=true → partial banner，无 over banner）；③ **bounded+over**（`findings>0` + `truncated=true` → over banner 与 partial banner 同现，④ 完整不拆）；④ **unreadable+bounded**（failed 列表 + partial banner 同现，④ 完整不拆）；⑤ **over only**（complete、failed=[]、truncated=false → 仅 over banner，**无 partial banner**）；⑥ unreadable+over+failed（两 banner + failed 列表）；断言 `parseNoIssuesClauses` 对含内部 `; ` 的 ④ 只产出一个 `boundedRead`。

- 健康信号检查表 `.evo-table-card`：标题 `健康信号检查` + 摘要（来自 `reportFacts.health`）：“技能 {skills} · 13 项信号：{normal} 正常 · {over} 超出参考值 · {unknown} 未知（{unknownName}）· 无法读取 {unreadable}”；13 项来自 `reportFacts.health.library`；`KEY_SIGNALS=[dedup_group,prefix_cluster,usage_observed,stamp_density,description_chars]` 默认 5 行；其余 8 行折叠（`ui.maintenance.signalsExpanded` + button/region；“查看其余 8 项信号”；顺序 body_size,dup_heading,overlong_line,pointer_missing,citation_resolution,demand,narrow_name,quality_low）；列 检查项/结果/数值/说明；逐项 `plainSignalDetail`：dedup/prefix pass→正常/`—`/“没有发现重复组”/“没有同前缀聚集”；usage_observed pass/unobserved→[正常, “尚未观测”, “还没有可用的使用窗口数据”]；stamp_density pass 0→[正常,0,“正文里日期/时间戳不多，不像日志”]；description_chars over→[超出参考值,1,“1 个技能描述偏长：r20-demo（180 字，参考线 60 字）”]（180 取 report.findings 技能级 value 或 skillsList description；60 取 report.findings 技能级 threshold；缺则省略数字）；demand unknown→[未知,0,说明]；其他 pass/over/unknown 用真实 value/detail 白话，缺值 `—`；空库/not-run 只在真实缺少 library 时显示且不冒充正常；raw library 全量进技术详情。`signal-note` 仅在 description_chars 同时存在库级+技能级（count=2）时显示目标注释“描述长度偏长：库级与技能级各记 1 项发现（共 2 项），同一处问题；表中只列技能级一次。”；其他 over findings 明细在 tech 完整保留（旧 FindingsTable 删除；主区 failed 列表+banner 保证信息可见）。
- 可回收内容 `.evo-table-card`：数据取 **`reportFacts.reachability`**（非报告时 currentReachability），列 范围/单位/总数/可读取/无法读取/说明；三域固定顺序 `history.content`→历史内容（blobs→条目）、`reports.artifacts`→报告与摘要（files→文件）、`archive.packages`→归档包（packages→包）；真实数字/缺行 `—`；说明按 domain：history 引用可读/未引用由回收管理；reports 报告/整理/摘要可读；archive 无归档包/说明；`allMeasured===false`/unmeasured 显示部分检查提示；每行 `details.evo-raw-inline`「查看原始读数」：原始 `domain/unit/total/reachable/unreachable[/unmeasured]` + `detail` 完整 JSON（`orphanContent/note`、`kinds/orphanSample/references`、`broken/brokenTruncated/note` 真实键；不压平/不造键）。
- 自动交接 `.evo-handoff`：状态 pill：`report.handoff.enabled` 优先，其次 config `maintainHandoffOnSettle === true`，`false` → neutral「未开启」；来源缺失/未知 → neutral「未知」；
标题“自动交接”+说明“开启后，维护扫描成功结束时会自动把报告交给模型；可在设置「维护扫描」里改。”+「立即交接」（`maintenance.handoff` 默认 all-data；成功存 `ui.maintenance.handoffPrompt`、notice、刷新）；prompt 存在显示只读等宽 `.evo-handoff-prompt`（原文不截断，可折叠）；无 prompt 不显示空框；handoff 失败/拒绝 notice 不假成功。
- 技术详情（默认折叠，全部来自 report/envelope）：`report.resultRef`、`report.noIssues · startedAt · finishedAt · facts.generatedAt`（reportFacts.generatedAt）、`noIssuesReason`（若有）、`report.failed` 原数组、`facts.counts` 完整 JSON、`facts.health.library` 13 条原 JSON、`report.findings` 原数组、reachability readings 原对象、`status` 运行状态原值；只读不造字段。页脚目标维护脚注。
- 验收：maintenance.png（seeded + 真实 maintain run 固定时钟；report facts 与 current facts 同点；findings 2、library 13、counts 等目标值）、clean（noIssues true/noIssuesReason）、failed/不完整/无报告/信号 not-run/交接 prompt；`reportFacts≠currentFacts` 专项单测与截图（重新检查后提示、报告区不变）；maintenance.run 超时/取消/cooldown/成功与 facts 成功单测。

**Health**（`HealthPage`）：

- 查询 `q.healthRows` (`skillHealth.rows {limit:200}`) + `q.maintenance`（共享 **currentFacts + reportFacts**；**健康页是当前状态页：行/信号/警告来源/参考线统一使用当前事实 `maintenance.view.facts`（currentFacts），不读旧报告 `reportFacts` 的阈值/发现**；`reportFacts` 只供维护页报告区）+ `q.skillsList`（描述原文长度；失败降级）；页头：标题/lede + 刷新（唯一；逐个 refresh 或 invalidate `['health','maintenance','skills']`）；head-note：`scan.status==='complete'` 有技能“扫描完成 · 读取于 {formatDateTime(readAt)}”；`partial` → “部分完成 · 读取于 …”（并显示 scan.reasons 白话/raw tech）；`unavailable` → “健康检查暂不可用”；空库 complete → “扫描完成 · 还没有技能可检查”；failed/refreshFailure/loading 通用。**参考线来源（R2-03/R4-08）**：产品门槛常量 `AUTHORING_DESCRIPTION_BAR=60` 抽到**纯 `shared/authoring-limits.ts`**（不 import yaml；`shared/frontmatter-block.ts`/`skilldoc.ts` 重导出保持旧 import 兼容；client `core/constants.ts` 引用该纯模块；G02/G05 允许 shared；**禁止 client 引 `shared/frontmatter-block.ts`/yaml**，Phase 0 bundle 断言不含 yaml，避免 +55KB raw 风险）；健康页“参考线 60 字/收短到 60 字以内”用当前常量，不依赖 report.findings/generatedAt；维护报告表仍用其冻结 reportFacts 的 findings threshold；两者目标夹具一致。

- 模型（R2-06 修复）：
  - 排序 `healthRowPriority`: warn/needs-restructure/error→0；unreadable→1；healthy→2；稳定保持后端顺序；过滤/搜索基于排序后；counts：全部/正常/只看需处理（attention=warn/needs-restructure/error，不含 unreadable）/无法读取；标签顺序 全部 {n}/正常 {n}/只看需处理 {n}/无法读取 {n}；搜索框“筛选技能”，匹配 name + warning 文案 + rule + message。
  - 行：名称按钮 openSkill；verdict badge：healthy→ok「正常」、warn→warn「警告」、error→danger「错误」、unreadable→danger/neutral「无法读取」、needs-restructure→warn「需要整理」；保护 badge；dims **“正文 {bodyChars ?? '—'} 字 · 约 {bodyTokens ?? '—'} token · {supportFiles ?? '—'} 个文件”**（null 用 `—`，不把未知当 0；目标 0 个文件/56 字/43 token 真实）；“查看技能”。
  - **警告解释来源（P1-06/R2-03 Round 3）**：`signalWarnings` 来自 **currentFacts.health.library** 的 over 信号（`detail` 里 `over in: name`）；description_chars：`chars = skillsList 就绪且该技能有 description 时 graphemeCount(description)`；`ref = AUTHORING_DESCRIPTION_BAR`（60，当前产品门槛，不读旧报告）；仅当该技能 description_chars over 时：chars 可得 → pill warn `1 个技能描述偏长 · {chars} 字` + pill neutral `参考线 {ref} 字` + note“可以把描述收短到 {ref} 字以内。”；chars 不可得（skillsList loading/failed/无 description）→ “描述偏长” + “参考线 {ref} 字”/“建议收短描述”不编 chars；无 over → 无描述警告；`row.findings` 仅 lint/结构规则，不混入 description_chars；**不依赖 reportFacts/generatedAt**；真实时钟/无报告均能显示参考线 60（单测：单调时钟 + skillsList 失败降级）。

  - **lint findings 渲染（R2-06 / R3-06）**：每条 `HealthFindingData`：`countText = countIsMeaningful === true ? String(count) : '暂无标准'`；主行显示**规则白话名**（已知规则映射；未知 fallback rule 原文/humanize）+ ` · {countText}`（不再显示假数字；未校准规则显示“暂无标准”）+ 若有 `severity` 决定 tone（error danger/warn warn）；**`message` 原文（实际为英文机器诊断句）不进主文**，只在技术详情折叠保留；`line` 当前后端恒 `null`（`wireFindings`），仅当未来非空时显示“第 {line} 行”，不要求非空夹具；raw `rule/count/line/countIsMeaningful/severity/message` 全量进技术详情/折叠；不把数字当命中计数。**规则汇总**：按真实 row.findings rule 分组：`rule 白话 · {countIsMeaningful ? sumCount : '暂无标准'}` + 涉及技能；无规则 → “没有规则命中。”；未校准规则在汇总同样“暂无标准”；不从信号/描述长度伪造规则行；空规则卡只在有 rows 且规则为 0 时显示“没有规则命中。”。

  - 13 信号（当前 facts，非旧报告）：同维护 `deriveHealthSignals(currentFacts.health.library)`；5 key 行 + 折叠其余 8（`ui.health.signalsExpanded`）；摘要“13 项信号：11 项正常 · 1 项超出参考值 · 1 项未知（使用需求暂无数据）”；`usage_observed` 数值“尚未观测”；`stamp_density` 说明；`description_chars` 说明“1 个技能描述偏长：r20-demo（180 字，参考线 60 字）”；未知指“使用需求”；未运行只空库；所有 13 行的 value/说明统一经 `signalDisplay(signal,t)` 映射（完整 token/13 id 表见 §8.8“非默认状态白话映射全表”；`not-scanned`/`not-enumerated`/`window-closed`/`below-min-body`/`none`/`truncated…`/`dangling…` 等机器串只进技术详情，主区白话）；`health.complete` 安静确认仅在 `mode==='ready' && scan.status==='complete' && !truncated && attentionTotal===0 && unreadable===0 && rows.length>0 && filter==='all' && query===''`。
  - **健康列表状态/退化（R4-05）**：模型 `mode: 'ready' | 'empty' | 'unavailable'`；`rowsData.truncated` 与 `rowsData.scan.status` 显式进入 HealthModel。
    * `scan.status==='unavailable'` → `mode:'unavailable'`：**不得走空库/正常态**；页头 head-note“健康检查暂不可用”；主区显示不可用卡片（原因 `plainScanReason(reason,t)` 白话映射；英文 `scan.reasons` 原文只进技术详情；+「重新检查」按钮（refresh）
；不显示 CTA“去对话里创建技能”、不显示 13 项“已检查 3 项”空库软卡；行/规则/筛选不渲染；信号若 currentFacts 可用可只读展示并标注不可用来源？默认不展示以免误导；技术详情 raw 保留）。
    * `scan.status==='complete' && rows.length===0` → `mode:'empty'`（下方空库设计）。
    * `scan.status==='partial'` → `mode:'ready'`；显示 partial 提示条（`scan.reasons` 经 `plainScanReason` 本地化；`unreadable/supportUnknown/supportIncomplete` 真实计数/名单可折叠，原始英文仅技术详情）
，不显示 `health.complete` 安静确认；空 rows 的 partial 不显示首装引导（显示“扫描部分完成，暂未读到技能”+ 原因 + 重试）。
    * `rowsData.truncated===true`（`rows.length > limit=200`，后端按 limit 截断）：列表顶部/head-note 显示目标旧原意提示 **“技能较多，这里只显示前 {rows.length} 个；多出来的没有列出。”**；**行/筛选/计数只统计已列出的 `rows`**（明确标注“列表计数仅统计已列出技能”），`health.complete` 在 truncated 时不显示；信号摘要来自 currentFacts 全量时明确写“全量健康信号（{facts.skills} 个技能）”，不与列表计数混为同一口径；`facts.skills > rows.length` 时不得声称全部正常；提供说明/重试（后端当前 limit=200；若用户需全量需后端分页/上限变更，记 G-HEALTH-TRUNCATED，不前端伪造）。
    * 空态判定：`healthRows` ready 且 `rows.length===0 && scan.status==='complete' && !truncated` 才进入空库引导。
  - 空库（`mode:'empty'`）：不渲染筛选/搜索/规则汇总/13 行表；`.evo-empty-main`：glyph、标题“还没有可检查的技能”、目标说明、主 CTA「去对话里创建技能」（chat port with 「把我刚才核对发布的步骤整理成一个技能。」）、次「看一个例子」（`ui.examples.health` 目标例子全文）、软卡摘要“健康信号：13 项中已检查 3 项（1 项暂无数据）、10 项未运行；当前没有技能需要关注。”+「展开信号（只读）」（由真实空库 library 3 项生成：dedup_group pass/prefix_cluster pass/usage_observed unknown；真实 library 不同则如实映射）；head-note“扫描完成 · 还没有技能可检查”；不显示规则卡/重复刷新。

- **不可读说明（R5-02 保留旧基线）**：行 `verdict==='unreadable'`（或 name 在 `scan.unreadable`）时，行内显示 `health.unreadable.note`“内容读取失败，所以无法判断（不是通过）。”；当 `counts.unreadable > 0` 且列表非空时，在列表/筛选上方显示 `health.unreadable.hint`“读不出来的技能不会被当作健康；请检查文件权限或内容格式。”；不可读行仍不计入正常/需处理；不伪造 dims/findings；技术详情 raw 保留；`health.unreadable` 不再只 badge 了事。
- 状态/夹具：目标 health.png
（3 技能/180/60/56字43token0文件/信号 11-1-1/`按规则汇总`“没有规则命中。”）；health-empty.png；**R2-06 专测**：真实 `references-sprawl`（`UNCALIBRATED_RULES`）未校准规则夹具（带 message/line/severity）→ 行/汇总显示规则白话与“暂无标准”，不显示假计数；message 原文只进技术详情
；全正常/partial/truncated/unreadable/暂无标准/保护/rule 非空/currentFacts≠reportFacts 不混用；全部真实 DTO（`references-sprawl` 由真实 lint 触发，必要时扩展真实 skill fixture；不得手写假 finding）。

**非默认状态白话映射全表（R6-06；主界面只说人话，英文 raw/机器串一律只进技术详情/技术原值）**：

- `plainNoIssuesReason(raw,t)`（维护 `noIssuesReason`，6 类实际串）：① `/^(\d+) skill\(s\) unreadable$/` → “{n} 个技能无法读取。”；② `/^(\d+) skill\(s\) with unknown support listing$/` → “{n} 个技能的附件清单未知。”；③ `/^(\d+) skill\(s\) with partial support scan$/` → “{n} 个技能的附件扫描不完整。”；④ `a bounded read hit its limit; the audit is partial` → “有界读取达到上限，本次检查仅覆盖已读取部分。”；⑤ `/^(\d+) signal\(s\) over threshold$/` → “{n} 项信号超过参考值。”；⑥ `/^(\d+) skill\(s\) failed the audit$/` → “{n} 个技能未能完成检查。”；不得直接按 `; ` split（④ 内含 `; `）：先按 6 类完整正则/固定串全局匹配并消费文本（④ 作为整句最先匹配/固定串匹配；每次只处理一处），剩余非空片段才归未知 → “部分检查未完成。”；raw 只进技术详情；单测真实 `noIssuesOf` 组合（unreadable + bounded read + signals 不得拆 ④）+ 6 类 + 未知。
- `plainScanReason(raw,t)`（健康 `scan.reasons` 全 7 类；partial/unavailable 与 Review warnings 复用）：① `/^(\d+) skill\(s\) unreadable: (.+)$/` → “{n} 个技能无法读取：{names}。”；② `/^(\d+) skill\(s\) have an unknown support listing: (.+)$/` → “{n} 个技能的附件清单未知：{names}。”；③ `/^(\d+) skill\(s\) have unreadable support content: (.+)$/` → “{n} 个技能的附件内容无法读取：{names}。”；④ `feedback.recorded events hit the read limit; …` → “反馈记录达到读取上限，部分技能的反馈警告未知。”；⑤ `legacy hard-cap events hit the read limit…` → “旧版上限事件达到读取上限，部分技能的上限命中情况未知。”；⑥ `dedup pair-comparison budget exhausted; …` → “重复项比较达到预算，重复分组可能不完整。”；⑦ `a citation scan hit its ref budget; …` → “引用扫描达到引文预算，引用解析可能不完整。”；未知 → “部分检查未完成。”；raw 只进技术详情；单测 7 类 + 组合 + 未知。
- `plainReviewWarning(raw,t)`（Review `warnings`）：先按 `plainScanReason` 匹配已知 scan 原因；`threat analyzer: …`/`feedback analyzer: …`/`quality analyzer: …`/`health analyzer: …`/`learning-graph analyzer: …` → “{威胁/反馈/质量/健康/学习图谱}分析未能完成。”；未知行 → 汇总为“有 {n} 条复核提示，详情见技术详情。”；**主区绝不出现英文原文**；raw 全量保留技术详情；单测每类 + 混合 + 未知。
- `signalDisplay(signal,t)`（Health 13 信号，id 固定）：`body_size` 正文长度、`citation_resolution` 引用可解析、`dedup_group` 重复分组、`demand` 使用需求、`description_chars` 描述长度、`dup_heading` 重复标题、`narrow_name` 名称过窄、`overlong_line` 超长行、`pointer_missing` 附件指针、`prefix_cluster` 前缀聚集、`quality_low` 质量偏低、`stamp_density` 更新戳密度、`usage_observed` 使用观测。**值/说明映射**：机器 token `not-scanned`→“未检查”；`not-enumerated`→“未统计”；`window-closed`→“观测窗口未结束”；`unreadable`→“无法读取”；`below-min-body`→“正文过短，不评估”；`none`→“无”；`unknown`/`null`/空→“—”；`truncated at N refs`→“已截断（已读 {n} 条引用）”；`partial support scan (dangling=a so far)`→“附件扫描不完整（悬空 {a}）”；`dangling=a/b`→“悬空引用 {a}/{b}”；`citations=a foreign=b…`→“引用 {a} 条（外部 {b} 条）”；`cold=a/b`→“未被引用 {a}/{b}”；`N warm`→“{n} 个已引用”；纯数字→原数（配该信号单位/阈值说明）；over 名单（如 `missing: a, b`）→“涉及：{names}”；其余未识别机器串→主显示“见技术详情”（不原样显示）；`value`/`detail`/`threshold` 原始字符串一律只进技术详情；13 信号各有 label/正常/超限/未知/未运行白话文案 key；单测遍历 13 id × 典型值/未知 token/名单/emoji；真实 DTO 截图覆盖 partial/unknown。
- 以上映射函数放 `models/plain.ts` 纯 TS，无 React；全部 8 语种 key 进 COPY-MATRIX；非默认状态（维护 failed/noIssuesReason、健康 partial/unavailable/未校准/不可读、复核 warnings、curator skipped）逐态单测+截图。

### 8.9 诊断与参数 `DiagnosticsPage`（按目标文案逐字校准；修复 P2-05）


- 查询：`q.diagnostics`、`q.doctor`、`q.params`；仅当前 tab 的查询被观察（各 tab 子组件内 `useQuery`）；页头：标题「诊断与参数」+ lede“检查插件、平台服务与数据连接是否正常；这里不会改动任何东西。”；actions：head-tabs（运行检查/本机自检/参数总览；tablist/aria-selected/键盘）+ 刷新全部（目标按钮文案「刷新全部」；失效 `['diagnostics','params']`，当前 tab 观察查询重取；不重复网络；`doctor`/`params` 在未观察时缓存丢弃）。
- **数据是数组**：`diagnostics.view.facts`/`runtime` 为 `DiagnosticFact[] = {key,status,detail}`；`doctor.view` 为同构/结构 facts；模型按 key 解析 detail 字符串/数组，绝不假设对象字段；原始数组进技术详情。`facts` 环境事实来源 `q.diagnostics` 的 facts（home/host/lock/dirty/migration/capabilities/services）与 `q.doctor` 互补；`doctor` 仅本机自检 tab 展示。
- 运行检查模型 `buildRunChecks(diag, t)`（六行固定顺序；`summary` 通过/警告/失败/未知**来自派生后的六行 `rows[].status` 计数（不是 runtime 原始 fact status；R11-05）**；`diagnostics` 原始 fact 恒 ok，但行模型按 entries>0 派生 warn，摘要必须计入 warn；`generatedAt` 取 facts.generatedAt 或诊断生成时间，真实）：
  1. 功能模块：`capabilities`/`rows` 的 12 项 → `status ok`，说明 **“12 项功能已就绪，工作台界面可用。”**（实际行数以真实为准；缺项 warn/unknown 给原因）。
  2. 快捷命令：`commands` 解析 `/evolution`、`/graph`（或实际列表） → `ok`，说明 **“2 个命令可用：/evolution、/graph。”**（数量与列表来自真实 detail；缺失/异常说明）。
  3. 数据读取：`routes`（query/command）或 home 可用 → `ok`，说明 **“查询与命令都能正常访问。”**（异常时白话原因）。
  4. 后台服务：`services` 解析 `name=state`（10 项映射白话：evolution→核心、evolutionMemory→记忆、evolutionSkills→技能、evolutionSkillAuthoring→技能写入、evolutionSearch→搜索、evolutionSkillHealth→技能健康、evolutionReview→复核、evolutionCurator→自动整理、evolutionMerge→合并、evolutionMaintenance→维护）：**“9 项服务可用，1 项未启用（技能健康），不影响当前使用。”**（真实计数；`absent`/`unavailable` 计未启用；若未启用 >1 列名字；全可用“10 项服务可用”）。
  5. 问题记录：`diagnostics` detail 计数/记录；0 → `ok`，说明 **“没有待处理的问题记录。”**；>0 → warn，说明“{n} 条待处理的问题记录，可在本机自检查看详情。”（真实）。
  6. 平台版本：`host` 无版本/unknown → pill **info「未知」**，说明 **“当前平台没有提供版本信息，仅作提示，不算故障。”**；有真实版本则显示（不编）。
- 摘要四格：通过/警告/失败/未知（`is-ok`/muted/info 等按目标；通过 5、未知 1、警告/失败 0）+ `evo-stat is-wide` 的“生成于 {formatDateTime(generatedAt)}”；**来源：`buildRunChecks` 派生六行 `rows[].status` 的计数（R11-05；不直接统计 runtime 原始 status）**；`diagnostics` entries>0 → 该行 warn 且摘要警告+1（即使原始 fact ok）；disabled 不计入通过/失败/未知（如需说明放 tech）；unknown 计入未知；单测 0 条（5/0/0/1）与 >0 条（警告数+1、行 warn）两态 + 截图。
- 环境事实模型 `buildEnvFacts(diag, doctor, t)`（**目标顺序**：本地数据 → 数据锁 → 待修复内容 → 迁移状态）：
  1. 本地数据（home）：`ok`，说明 **“技能 3 个 · 事件记录 208 条。”**（真实 `skills`/`events`；**主文不写 rev**，`rev=60` 仅技术详情原始字段；若缺 fields 用可用值/unknown）。
  2. 数据锁（lock）：**必须保持 `status=unknown`**（即使后端 detail 有值也不推断为正常/无人占用）；pill **info「未知」**，说明 **“数据由当前进程持有，当前版本无法检查锁状态；仅作提示，不算故障。”**；原始英文 detail（`home.lock is held by this process; lock diagnosis is not exposed…`）进技术详情，不翻成主文？技术详情保留原文并附中文注。
  3. 待修复内容（dirty）：0 → `ok`“0 个待修复路径。”；>0 → warn“{n} 个待修复路径。”；
  4. 迁移状态（migration，R5-09）：以后端 `DiagnosticFact.status` 为准优先；`state none` → `ok`“没有待执行的迁移。”；`state active` → **`ok`**“迁移正在后台进行中；无需操作，完成后状态会自动更新。”（不冒充 none、不降级为 warn）；`null`/缺失 → 按后端 ok“没有待执行的迁移。”；其他真实 state → warn，白话说明 + 原值进技术详情；单测 none/active/null/unknown 四态（对照 routes.ts#L184：none|active → ok）。

- 白话说明段 `.evo-facts-map` 逐字目标：“功能清单和服务绑定已在上方「运行检查」中列出；锁状态无法由当前版本检查，这里不作推断。”；页脚：“这里是只读检查，不会修改技能或数据；需要改参数请到设置页「能力进化」的对应卡片，需要处理问题时回到对应页面。”
- 技术详情（运行检查）：折叠「技术详情：原始键与读数」保留 `rows/commands/routes/services/diagnostics/doctor` 原文；环境事实折叠「技术详情：环境原始字段」保留 `home: rev=60, skills=3, events=208`、`host: version unknown`、`lock: status=unknown · …`、`dirty: 0 paths`、`migration: state=none`、`capabilities: 12 rows declared: …`、`services: evolution=available, …`（真实原串，不造字段）：所有 raw 原值不丢。
- 本机自检（doctor）tab：`q.doctor`；summary、home facts（homeDir/skillsRoot/memoryRoot/revision/contentRevision/skills/pendingProposals/runningRuns/dirty/events 原值 + 白话）、services 表（原始名+状态+白话）、diagnostics records（area/code/detail/at/count 原值+白话/折叠技术码）；失败/加载；信息不丢。
- 参数总览：`q.params` 一次全量（不传 group，客户端过滤）+ 分组 select（全部/各真实 group）+ 计数；7 列：参数（id/alias）/分组/层级/适用/归属/来源/当前值（真实 `displayValue`/JSON；只读不可改）；group/tier/applies/source 白话映射 + 未知 fallback；空/失败/retry；99 项参数完整可查；改动入口指引设置页。
- 交互/状态：tabs 保留 `ui.diagnostics.tab`；刷新全部 invalidates 两 tags（当前 tab 重取）；切换 tab 只取所需；loading/failed/retry/refreshFailure；窄屏表格横向滚动包 `.evo-table-wrap`；8 语种。
- 验收：diagnostics.png（运行检查 6 行/摘要 5 通过 1 未知/环境事实 4/tech raw）、doctor/params 完整表、unknown lock 语义、服务/命令/版本缺失降级。

### 8.10 设置内容 `SettingsPage`（平台设置壳内）

- **所有权**：平台 `ui-settings-general` 渲染设置弹窗（左侧 设置/通用/模型/Agent 预设/能力进化/远程连接、右上打开配置文件/关闭、滚动容器 `.options`）；插件 `SettingsHost` 被 `settings.section` slot 以 `{ close }` props 渲染在 `.options` 内。目标 `settings.png` 的 `settings-dialog` 外框/左栏/头部动作由平台提供（0.73.0 实机截图已对照：平台壳与目标图一致）；插件只实现内容：h2 “能力进化”（`rc.4 SettingsRoot` 的 `navTitle` 渲染平台自有 `settings.header`/`HeaderContent`“设置”标题，header actions/close 只放动作；真实弹窗会同时出现平台“设置”标题与插件内容 h2“能力进化”：平台标题是硬边界，**不删平台标题、不重复造“设置”**；插件保留内容标题 `.evo-settings-title` “能力进化”，Phase 0 实拍/OWNERSHIP-MAP 决定其位置/字号，不与平台主标题争主位；目标图 settings 外框仅作参考，不以“平台 header 只有动作”为前提）
、lede、版本行、分组/卡片/字段/诊断卡/参数说明。**不渲染**打开配置文件/关闭按钮（平台负责）；`SettingsHostProps = { close?: () => void }` 捕获平台 `close` 用于诊断卡“打开诊断”。
- **数据模型（R9 路径统一）**：`models/params.ts` 重写（不 import 旧 `settings/params.ts`）：导出 `PARAM_CARDS` 7 行（每行 `row`、`oldNamespaces`、`titleKey`、`hintKey`、`group`、`fields`；`fields` 用 44 个 `f('legacyId', …)` 构建；`row: 'evolution-approval', oldNamespaces: ['evolution-approval']` 相邻以满足 verify-parity 正则）；`i18n/param-copy.ts` 导出 `PARAM_COPY`（`fields: { "<legacy id>": { "zh": "…", "en": "…", … } }` 双引号 key，44×8；`values` 在 `fields` 之后）；**不存在 `workbench/settings/param-model.ts`/`param-copy.ts`**；从 `shared/contract.ts` 的 `PARAM_CATALOG` 及 row config 定义 7 卡 44 字段：`{row, oldNamespaces, titleKey, hintKey, group, fields:[{id, copyKey, key, control:'switch'|'number'|'select'|'text', applies, unit?, values?, valueCopyKey?, atLeast?, bounds?}]}`；行顺序与计数：`evolution-approval`(3: enabled/pendingTtlMs/approvalConfirm)、`merge`(3: mergeApproval/mergeSkippedTtlDays/mergeRunTimeoutMinutes)、`skill-authoring`(10)、`curator`(12)、`maintenance`(1: maintainHandoffOnSettle)、`review`(8)、`memory`(7) = 44；逐 key 对照 `PARAM_CATALOG`/旧 params（不漏/错位）。`param-copy.ts`：已审 8 语种旧参数字段 label/hint/unit/value copy 原样迁移为数据（新文件重写类型，不 import 旧模块；44×8 无缺）。卡标题：写入审批/技能自动合并/技能写入规则/**整理规则**（目标改名）/维护扫描/会话回顾/长期记忆；分组 写入与审批/自动整理/记忆与回顾/诊断与参数；旧设置节→“兼容旧版设置”，旧命名空间原文 `evolution-merge` 保留。**`FAMILY_VERSION='0.74.0'` 为源码常量，发布时手工改源码，不由 prepare-release 重写**（P2-01）。
- **校验/归一化/默认迁移（P1-11，逐条迁移旧实现，不概括成“非负”）**：
  - `effectiveValue(snapshot, field)`：优先 `snapshot.value`，再 `snapshot.base`；**归一化** `reviewNotice` 布尔旧值 `true→'all'`、`false→'off'`；`approvalConfirm` 旧值 `'timeout'→'ask'`；缺失→undefined。
  - `isOverridden(snapshot, field)`：`snapshot.user` 为对象且自有该 key（存在性，不看值）。
  - `NUMERIC_BOUNDS` 原样迁移：`pendingTtlMs/mergeSkippedTtlDays/mergeRunTimeoutMinutes/minIdleHours: [0]`；`skillContentChars/maxSkillFileBytes/maxSkillNameLength/maxDescriptionLength/skillWriteConfirmTimeoutSeconds/curatorIntervalHours/staleAfterDays/archiveAfterDays/curatorReviewMaxTokens/healthSoftBodyTokens/healthSoftBodyChars/healthStampDensityPerKb/healthChurnMinPatches/reviewSkillInterval/reviewMemoryInterval/skillReviewCompletionMinToolCalls/memoryChars/userChars/memoryTokens/userTokens/maxConsolidationFailures/entryPreviewChars: [1]`；`curatorReviewTimeoutMs: [1, 2147483647]`；无 bounds 字段只要求有限数字。
  - `invalidReason(lang,t,field,text,peerText,peer)`：**trim 后空文本 = 无覆写/取消设置，对所有控件（含可选 number）合法，不是校验错误**；number 必须 `Number.isFinite(Number(trimmed))` 且在 `NUMERIC_BOUNDS`；`staleAfterDays` 与 peer `archiveAfterDays`：若 peer 非空有限数字且 `Number(trimmed) > Number(peer)` → `invalidAtLeast`（要求 staleAfterDays ≤ archiveAfterDays）；通用 `field.atLeast` 规则按旧逻辑；select 必须属于 `field.values`（`invalidSelect`）；text 按旧规则；错误句 `role=alert`，无效时保存按钮 disabled。
  - `saveOps(field,text)`：switch → `set true/false`；**number 且 trim 为空 → `[unsetOp(field)]`**（删除覆写，不发空串）；否则 `setOp(field, parseFor(control, trimmed))`（number→Number；select/text→trimmed 字符串）；`unsetOp(field) = {op:'unset', path:[field.key]}`；路径为扁平 `[key]`（与旧一致）。`parseFor`/`controlText` 语义同旧（未设置显示空字符串；布尔 true/false；无法序列化 fallback）。
  - 单元测试逐字段覆盖：每个 number 字段 min/max 边界（0/1 字段用 0 与 1 验证）、上界 2147483647+1 拒绝、空文本合法且 saveOps 为 unset、`staleAfterDays`/`archiveAfterDays` 交叉、select 非法、旧布尔 `reviewNotice`/`timeout` 归一化、isOverridden 存在性、controlText/parseFor。
  - **saveField/resetField/设置写链单测（R10）**：resolve `true` → notice“已保存。”、清该字段 draft、`invalidateConfig(card.row)` 对应 tags；resolve `false` → `settings.save.stale`、无成功 notice、draft/值保留、不乐观更新；reject → `saveErrorText`（`settings.save.failed`，raw 仅 console）、draft 保留、busy 清；`await` 前 busy=true 且未显示成功；入口 guard 同字段并发返回 false 且只发一次 mutate；**revision-fenced fake 平台**（`mutate(ops, expected?)` 用 `expected ?? pendingRevision ?? currentRevision`，pendingRevision 随队列更新）：不同字段 A/B 并发、均不传 expected → 队列 R→R+1→R+2 两条均成功、无 stale；若显式传旧 R 则 B 失败（证明不传的意义）；外部 Host 冲突 → false → stale；不同字段并发互不清除 busy（A 完成 B 仍 busy）；`finally` 只删当前 key；`runtime.configForms.get(rowId)` 取最新 form（替换 form 后仍写新 form；无 `row.id` 访问）；switch → `saveOps` 收到 `'true'/'false'`；`resetField` 不传显式 revision + `unsetOp` + 成功清 draft + 同 busy/stale 规则；draft 按 field.key 存/清（A 字段保存不清 B 草稿）；`saveErrorText` 实际被调用且不主显 raw；`invalidateConfig` 7 行 + 未知 + 全部 tag ∈ `DATA_TAGS`（含 curator → health）；真实宿主**首条未返回时连续操作同卡片两个字段/两个开关** → 两条均保存成功、无 stale/error、最终快照两值均新；保存/恢复/外部陈旧拒绝后开关/已修改即时更新，curator 改阈值后 health 页行/告警重取一致。

- **UI 状态/交互**：`SettingsPage` 读 `ui.settings.openCards`（初始 `[]` 全部折叠；点击卡头 toggle；允许多张独立展开；目标 `settings-collapsed` 全部折叠；`settings.png`/`settings-off` 只展开“技能自动合并”）；卡头 `<button type=button class=evo-acc-head aria-expanded aria-controls>` 含标题、摘要、`{n} 项`、▸/▾；展开区域 id 用 `useId`；“已保存。”提示是卡级局部 `notice`（仅保存成功/恢复默认后出现；初始/off 无；下一次编辑/点击其他字段/收起卡/卸载时清除；不跨卡串）；字段行 `SettingsField`：
  - 读取 `useConfigForm(card.row)`；缺失 seat/form → 卡内说明“设置服务尚未就绪/不可读”，不渲染可编辑假控件；`snapshot.status === 'loading' && value===undefined` → 加载中；`status==='unavailable'` → 不可用提示；`writable===false` → 只读 badge + 控件禁用。
  - 当前值 `controlText(effectiveValue(snapshot, field))`；`overridden = isOverridden(snapshot, field)`（snapshot.user 对象自有该扁平 key，存在性判断）；**状态可组合（R2-11）**：`states: string[]` = 若 `applies !== 'live'` 加「暂未生效」；若 overridden 加「已修改」；若 `applies === 'live' && !overridden` 加「默认」；即 live 默认→「默认」、live 已覆写→「已修改」、非 live 默认→「暂未生效」、**非 live 已覆写→「暂未生效」+「已修改」同时显示**；`applies !== 'live'` 控件 disabled + help 后缀“只是保留兼容，当前版本不会生效；保存后不会改变任何行为。”；`恢复默认` 仅 overridden && writable && !busy（非 live 已覆写也可恢复）；单测覆盖四种组合（old `settings.ts` L123-129 语义）。

  - 字段状态/布局按目标（R10 修复 saveField）：`.evo-field`（label row: label + state；help；control row；字段错误 `role=alert`）。**`saveField(rowId: string, field: FieldDef, value: string | boolean): Promise<boolean>`**（SettingsPage 内 async 函数；不伪造成 `useCommands.run`；调用方传 `card.row` 字符串；**不存在 `row.id`**）：① 入口 guard：`if (busyRef.current.has(field.key)) return false`（同字段二次调用拒绝，不发第二次 mutate）；② 调用时 `const form = runtime.configForms.get(rowId)` 取**最新 form**（不闭包旧 form；`useConfigForm` 仅返回 snapshot；`rowId ∈ PARAM_CARDS[].row`）；无 form → `setFieldError(field.key, t('settings.save.failed'))`，return false；③ `const text = typeof value === 'boolean' ? (value ? 'true' : 'false') : value`（switch 布尔先归一 `'true'/'false'`；`saveOps(field,text)` 只收 string）；④ **不读/不传显式 expectedRevision**：`const accepted = await form.mutate(saveOps(field,text))`（平台 `config-form.ts` 用 `expectedRevision ?? pendingRevision ?? 当前快照 revision`；显式传旧 revision 会绕过排队写入后的 `pendingRevision`，导致同卡片不同字段并发时第二条被 `SettingsConflictError` 拒绝——R10 修复；不传即由平台队列串行并取最新 revision；外部真实冲突仍由 Host 返回 false）；⑤ `setFieldBusy(field.key,true)`；`setFieldError(field.key, undefined)`；`try { … Accepted? }` 实际写法：`try { const accepted = await form.mutate(saveOps(field,text)); if (accepted !== true) { setFieldError(field.key, t('settings.save.stale')); return false } setDraft(field.key, undefined); setNotice(t('settings.saved')); runtime.invalidate(invalidateConfig(rowId)); return true } catch (e) { console.error('evolution-ui: settings save failed', e); setFieldError(field.key, saveErrorText(t, e)); return false } finally { setFieldBusy(field.key,false) }`（**必须 `await`；严格 `accepted !== true` 拒绝；reject 必须捕获；finally 只移除当前字段 key**）。**busy/错误/draft 状态定义**：`const [busyFields, setBusyFields] = useState<ReadonlySet<string>>(() => new Set())` + `const busyRef = useRef<ReadonlySet<string>>(new Set())`；`setFieldBusy(key,on)` 以不可变 Set 增删、同步 `busyRef.current`；`const [fieldErrors, setFieldErrors] = useState<Readonly<Record<string,string>>>({})` + `setFieldError(key,msg)`（msg undefined 删除 key）；**`const [drafts, setDrafts] = useState<Readonly<Record<string,string>>>({})` + `setDraft(key, value: string | undefined)`；draft 按 `field.key` 存（不是单份页面 draft，也不同 key 互踩）；`const draft = drafts[field.key]`**；控件/保存按钮 `disabled={busyFields.has(field.key)}`；不同字段可独立 busy（互不清除）；**`saveErrorText(t, raw?)` 定义并实际使用**：`function saveErrorText(t: Translate, raw?: unknown): string { if (raw !== undefined) console.error('evolution-ui: settings save failed', raw); return t('settings.save.failed') }`（不主显 raw；catch 调 `setFieldError(field.key, saveErrorText(t, e))`；无 form 用 `t('settings.save.failed')`；stale 用 `t('settings.save.stale')`）；两 key 进 COPY-MATRIX/8 语种。**switch** 即时提交（无 draft）：`onCommit(next)` → `void saveField(card.row, field, next)`；`aria-checked` 为服务端快照真值。**非 switch**：`draft = drafts[field.key]`，输入/select 只 `setDraft(field.key, value)`；`differs = draft !== undefined && draft !== current`；校验 `invalidReason(...)`（number 有限/非负/atLeast；select 合法；text；无效保存 disabled+错误句）；有效且 differs 且 writable/live → 保存按钮；点击 `void saveField(card.row, field, draft ?? current)`；外部快照变化：当前值变且该字段 draft 未改则跟随、已改则保留 draft；保存成功清该字段 draft；revision 过期/外部冲突由平台拒绝（`accepted !== true`）并提示、不清 draft。**`恢复默认`** 走 `resetField(card, field)`：同字段 busy/错误机制；`const form = runtime.configForms.get(card.row); const accepted = await form.mutate([unsetOp(field)])`（同样**不传显式旧 revision**）；`accepted !== true` → stale/拒绝错误；成功 `setDraft(field.key, undefined)`、notice“已恢复默认值”、字段回“默认”/关闭态、`invalidateConfig(card.row)`；仅 `overridden && writable && !busyFields.has(field.key)`；与保存同字段互斥。**`invalidateConfig(rowId: string)` 全部 7 行映射（纯 `CONFIG_INVALIDATE: Record<string, readonly QueryTag[]>`；全部合法 QueryTag；always `'params'` + 行专属）**：`evolution-approval` → `['params','approval','merge','curator','overview']`；`merge` → `['params','merge','approval','overview']`；`skill-authoring` → `['params','skills','skill','health','overview']`；`curator` → `['params','curator','health','maintenance','overview']`（**含 health**：健康阈值/行缓存刷新）；`maintenance` → `['params','maintenance','health','overview']`；`review` → `['params','review','overview']`；`memory` → `['params','memory','overview']`；未知 rowId → `['params','overview']`；单测逐行断言 tags 集合 + 每项属于 `DATA_TAGS`。

  - 卡级提示/copy：`settings.saved` “已保存。”、`settings.resetDone` “已恢复默认值”、`settings.readonly`、`settings.unavailable`、`settings.seatMissing`；legacy note 放展开体底部（`兼容旧版设置 · 旧命名空间 evolution-merge`，旧命名空间 code）；卡摘要/计数/标题按 `PARAM_CARDS`；`settings-off` 默认字段“默认”、开关“已关闭”、无恢复按钮/无保存提示。
- 诊断摘要卡：置于“诊断与参数”分组（分组：写入与审批 / 自动整理 / 记忆与回顾 / 诊断与参数）；使用 `q.diagnostics`+`q.doctor`（共享缓存；卡内刷新 invalidates `['diagnostics']` 两 query，局部动作；设置无页头刷新）；“打开诊断/参数指针”按钮走 `openDiagnostics(tab)`（**R2-08：先切面板并关闭设置，再交焦点，不能在弹窗仍开时写 focusRequest**）：① `const ok = layout.selectPanel(WORKBENCH_ID)`；false/缺 layout → 卡内 notice“无法打开诊断，请从左侧「能力进化」进入”，不关设置/不假跳转；② 成功 → `ui.patch('shell',{view:'diagnostics', explicitChoice:true, landingSettled:true})`；若 tab==='params' 同时 `ui.patch('diagnostics',{tab:'params'})`；③ `props.onClose?.()`（平台关闭设置并把焦点还回触发器）；④ **double `requestAnimationFrame` 之后**（等弹层卸载/平台焦点归还完成）调用 `runtime.requestFocus('page','diagnostics')`（写入 `focusRequest:{seq,target:'page',view:'diagnostics'}`）；若此时 PageFrame 已挂载（工作台原本就在主面板）则由新 focusRequest 触发其 layout effect；若 PageFrame 刚随 `selectPanel` 挂载，则先挂载后在下一帧收到 focusRequest 并聚焦诊断页 h1，PageFrame 聚焦后 `clearFocus(seq)`；⑤ walkthrough 断言“打开诊断”后 `document.activeElement === 诊断页 h1`，且弹窗关闭后无抢焦点/无请求被提前清掉；若 workbench 尚未挂载/布局拒绝，卡内提示。诊断卡内容按目标“运行状态自查（只读）”：通过/警告/失败/未知计数 + 生成于 + 运行时六项结果 + 环境四项结果 + 刷新 + 打开诊断；加载/failed retry；只读 badge；参数指针同样走 `openDiagnostics('params')`。

- 底部：参数指针（“完整诊断与 99 个参数的只读总览在「诊断与参数」”；可点击打开诊断页参数总览 tab；同一 layout 机制/失败提示）；安装范围行 `InstallScopeRow`（`plugins.detail.section`，all bundle 显示安装范围/版本等真实信息按目标样式；保持 0.73.0 信息；subject 非 bundle/all 时返回 null）。
- 头部：`<header class="evo-settings-head"><h2 class="evo-settings-title">能力进化</h2></header>`；lede/version（`版本 0.74.0 · 能力进化设置与技能历史`；`FAMILY_VERSION='0.74.0'` 为源码常量、发布时手工修改（prepare-release 只重写 scope 文本；P2-01）；PRODUCT_BUNDLE 不变）；padding 对齐平台 `.options`（Phase 0 实测；目标 `.settings-head padding 16px 22px 10px`、`.settings-scroll 0 22px 22px`、gap 9px；`.evo-settings-page` 按此，不画 dialog/backdrop/side；实测调整并截图）。
- 目标 3 态：`settings-collapsed`（初始全部折叠，7 卡 + 底部诊断卡/参数行可见）；`settings.png`（展开技能自动合并 + 已保存/已修改/已开启/恢复默认/暂未生效输入/兼容旧版）；`settings-off`（默认/已关闭/无恢复按钮/无保存提示；关态轨道清晰）；夹具/操作：真实点击展开/切换/保存/恢复；验收截图按真实状态。

### 8.11 帮助、导航与首屏落点（补充）

- `help.png`：点击左下「工作台说明」→ `HelpPopover` 向上弹出；内容“能力进化”+ 原副标题完整（“记忆、技能、复核、合并、审批、整理与维护都在这一页。”）+ 使用提示“日常先看总览：有需要你处理的事会排在前面；待我确认、合并建议等有拍板事项时会显示角标。”；无导航 intro；打开/关闭可键盘；帮助按钮 `aria-expanded`。
- 导航角标与替代状态映射、落点：§5.3；导航项 合并建议/自动整理/技能库/健康检查/诊断与参数 目标文案；`待我确认` 只指全局审批页；`合并待确认` 仅 merge tab。
- 落点测试：pending>0（即使 merge 失败/未知）→ approval；pending=0/未知 & merge>0 → merge；pending/merge 均已知 0 → overview；计数失败/未知不切；用户点击 nav 后不再被异步计数改视图；带 session 无 `SESSION_REQUIRED` 误报。

## 9. 文案、白话映射与 8 语种（`i18n/`）

- 结构：`i18n/rows.ts`（`LOCALES=['zh','en','ja','es','fr','de','pt','ru'] as const`、`Lang`、`Localized`、`MessageParams`）；`i18n/catalog/<domain>.ts` 每文件一个 `export const <domain>Rows = { 'key': { zh:'…', en:'…', … } } as const`；`i18n/index.ts` 合并、`Translate`、`MessageKey`、`t/lookup/hasMessage/humanizeKey/tryKey/dictionariesByLocale/fillTemplate`。不再有 `catalog.legacy.ts` 或未使用旧 key；8 语种每 key 非空且占位符集合一致（测试强制）。
- 新 catalogs 约 13–14 个（common/shell/overview/skills/approval/merge/memory/review/curator/maintenance/health/diagnostics/settings/errors）；总 key 预计 450–520；旧 key 逐项审阅迁移：保留仍需的旧状态文案，删除被替换的旧导航/旧 intro/旧术语/旧死状态；`param-copy.ts` 作为已审 8 语种数据独立保留，不混入 UI catalog。
- 术语统一（zh 基准，8 语种同义）：技能库、自动整理、整理规则、合并待确认、待我确认、需留意、只看需处理、写入审批/合并审批、待你决定/已过期/需要重新暂存、变更说明（不用“原始摘要/模型原始摘要”；原始字段只以中性标签“计划原文/摘要原文”出现在技术详情内）、技术详情、查看原始读数、暂未生效、兼容旧版设置、已开启/已关闭/已修改/默认/已保存/已恢复默认值。
- 白话映射表：
  * Review：`health.warn` 不固定描述偏长；按上下文/关联 finding 选择解释；`health.library.description_chars`→“1 个技能的描述超过建议长度”；`health.signal.description_chars`→“描述长度信号 {detail} 字”；未知 code fallback area+raw fields；技术详情原字段。
  * Health/Maintenance signals：signal id→白话名（`health.signal.*`：dedup_group 重复技能组、prefix_cluster 同前缀聚集、usage_observed 使用记录、stamp_density 正文时间戳密度、body_size 正文体量、dup_heading 重复标题、overlong_line 过长行、pointer_missing 缺少指引、citation_resolution 引用可达性、demand 使用需求、narrow_name 名字过窄、description_chars 描述长度、quality_low 质量偏低）；verdict pass→正常、over→超出参考值（仅 description_chars 可“偏长”）、unknown→未知、unobserved→尚未观测；value `none`→—；`usage_observed` 数值“尚未观测”；`demand` unknown 0；说明 `plainSignalDetail`（§8.8）；stamp_density 说明不是使用时段；description_chars over join 描述字符/参考线；未知 signal fallback humanize；raw `detail` 技术详情保留。
  * Diagnostics：`diag.*`/`diagnostics.*` 键映射新白话（功能模块/快捷命令/数据读取/后台服务/问题记录/平台版本；本地数据/待修复内容/迁移状态/数据锁；服务名白话；doctor 原始键仅技术详情）；`lock` 必须 unknown 语义；`platform version unknown` 仅提示。
  * Curator：`first-run-deferred`→“首次整理稍后开始，无需操作”；其他 summary `localizeCuratorSummary` 重写为纯映射函数；`curator.runResult`/`skipped` 映射；DTO 不存在的 reason/at 不渲染。
  * Approval/Merge：§8.5/8.6 模型；机器串（`memory memory: N operation(s)`、`merged A into B`、`merge into T`）只在技术详情/规范；未知 kinds fallback 白话+raw。
  * 时间/数字/单位：`formatDateTime`（含年份；“生成于 2026-12-20 20:42”）、`timeAgoText`（1 天前/2 天前；8 语种 `.one`）、`approvalAgeText`、char/token/文件/分钟/天/项/条；`tabular-nums` 只用于数字；中文与英文句间空格按 locale（保留 `joinFieldHelp` 规则）；英文等用本地化标点。
- **Copy 测试与 COPY-MATRIX（P1-13/P2-05）**：`COPY-MATRIX.md` 逐条登记“目标图/§7 状态 → 目标中文原文 → 新 key → 8 语种 → 组件/位置 → 最长语言检查 → 测试/评审证据”；**中文目标文案逐字取 `mockups/index.html`（禁止“沿用/大意”结项）**；关键校正清单（Round 1 已写入 §8）：① `skills-empty` 标题“技能库里还没有技能”、说明/例子/CTA、meta“当前 0 个技能 · 需留意 0 · 已固定 0 · 已归档 0”；② `overview-steady` 脚注 key；③ Memory intro“长期记忆 · 模型记住的做法和事实，会在后续对话里带上。”、`预算进度`/`18%`、`写入记录`/`怎么写记忆` 文案与 tech“写入工具：memory（添加 / 替换 / 删除）”；④ Skills 详情动作“回退 / 与上一版比较 / 查看这一版正文”、badge“不受插件管理”、历史提示；⑤ Health head-note“扫描完成 · 读取于 …”/空库“扫描完成 · 还没有技能可检查”、“0 个文件”、findings pill 结构、建议“可以把描述收短到 60 字以内。”、“按规则汇总”；⑥ Diagnostics 主文逐字（§8.9：数据读取“查询与命令都能正常访问。”、问题记录“没有待处理的问题记录。”、本地数据“技能 3 个 · 事件记录 208 条。”（rev 仅在 tech）、环境事实顺序 本地数据/数据锁/待修复内容/迁移状态、平台版本“当前平台没有提供版本信息，仅作提示，不算故障。”）；⑦ Curator“暂停自动整理/恢复自动整理”“最近运行记录 / 最近 8 次”“点击名称查看技能”、首装软卡；⑧ Review 标题/说明/动作/空句逐字（§8.4）。测试：catalog 8 语种非空/无空串、placeholder parity（每 key `{x}` 集合一致）、无重复 key、无 `catalog.legacy` 残留/无裸 key 渲染、`t` 回退 en 再 key；`param-copy` 44 字段 8 语种无缺；`normalizeLang` 对 zh-CN/zh_CN/en-US 等映射；`copy-target.test.ts` 断言关键标题/CTA/空态/脚注/§8.9 主文与参数字段；未登记文案不得进主界面（技术原值除外）。

### 9.1 Round 2 新增/变更文案 key（纳入 COPY-MATRIX）

- skill 审批 fallback/原始值：`approval.skill.create/update/patchFile/write/remove/pin/unpin/restructure/archive/restore/restoreVersion/extract/consolidate/generic`、`approval.kind.mergeTitle`（**“合并「{sources}」到 {target}”**，目标名不加「」）、`approval.kind.mergeTitleGeneric`（“合并到 {target}”）、`approval.tech.title`（可见折叠标题“变更说明”）、`approval.tech.planField`（中性标签“计划原文”，仅技术详情内）、`approval.tech.summaryField`（中性标签“摘要原文”，仅技术详情内）。
- 合并：lede 两变体（enabled 长句 / 默认短句）；空态正文 `merge.empty.body`（默认长句 / enabled 空态）；`merge.body.availableChars/excerptTruncated` 降级；`merge.fact.mergeInto/newUmbrella`。
- Overview：`overview.steady.footnote.aging`（安静句 + aging 句）。
- Review：级别 pill `review.level.error/warn/info`（错误/警告/提示）；`review.finding.*` 按 §8.4 逐字（含 health.warn 有/无 chars 两版、library/signal、未知）；空句“还没有反馈记录。/质量检查没有异常。/没有额外提示。”。
- Health：`health.standardMissing`（暂无标准）、`health.finding.rule.*`、`health.finding.line`（第 {line} 行）、`health.warning.descriptionShort` 等降级版本；`health.dims.filesUnknown`；
- Maintenance：`maintenance.failed.expired/generic`、`maintenance.skipped.*`、`maintenance.done.*`、`maintenance.factsFresh`（当前事实已重新检查…报告仍为上次生成）、`maintenance.failedSkill`（技能 {name} 未能检查：{reason}）。
- Settings：`settings.state.staleInactive`（暂未生效）、`settings.state.modified`（已修改）、`settings.state.default`（默认）可组合显示；`settings.openDiagnostics.failed`（无法打开诊断…）。
- 所有新 key 8 语种完整、placeholder 一致；目标原句/图差（G-APPROVAL-COUNT/G-MERGE-SUMMARY）在 COPY-MATRIX 单列，不冒充目标原句。


## 10. 性能设计、基线与预算

- **渲染/挂载**：只挂当前 view + 壳探针
（approvalAll/mergeView）；页面卸载但 Query/Cursor 缓存 + UI 状态保留；避免旧壳 visited 隐藏页常驻 effects/请求；切换 key 重置局部交互但不重取缓存数据（立即显示；需要刷新由命令失效/用户刷新触发）。
- **请求**：并行取独立 query（overview: overview + skillsList；skills: detail + versions；health: healthRows + maintenance + skillsList；diagnostics 只取 active tab）；共享 query 去重（overview/skills/approval/merge/maintenance/diagnostics/skill rows）；命令默认 all-data 失效但只刷新 observed（当前页+壳探针）；取消在飞（generation+AbortSignal）；不轮询、不后台定时器（相对时间只在渲染时读 `now`；curator 无客户端 tick）。
- **DOM/CSS**：内联 SVG 小图标；无重型库/`dangerouslySetInnerHTML`；列表分页（skills 20、approval 15、merge cursor 页）；merge 正文/预览按需查询；只渲染当前页；无昂贵选择器/全局通配（`:where()` 限根）；无逐帧 JS 布局；描述 clamp 仅详情一个 ResizeObserver（清理）；滚动记忆不触发 React 重渲染。
- **构建体积（双指标硬基线，P1-16 修复）**：不新增 runtime 依赖；TSX 编译为 `react/jsx-runtime`（平台提供）；基线为 **client body `673.57 kB raw` 且 `183.48 kB gzip`**，两者均不得高于 0.73.0（`IMPLEMENTATION-ANALYSIS.md` §2.5；超出需用户显式决定/DCR，**不得由评审默认放行 raw**）。Phase 0 先量化预测：可读多行 CSS（约 700 行字符串 vs 旧 `styles.ts` 355 行压缩单行）、TSX 编译输出（esbuild 去空白后字符数）、8 语种新 catalog（旧 legacy 删除抵消）、新查询/模型代码；同口径（同一 build 命令、同一 gzip 级）测 raw/gzip，写入 `PERF-BASELINE.md`。若预测任一超线：先优化可压缩点（去注释/空行、纯映射表合并、CSS 复用、删旧文本/未用 key、不新增依赖），仍超则 Phase 0 提交显式 DCR（给出预测值/原因/可接受上限）由用户批准后才实现；不得用“可读格式化”当默认豁免、不得把 `.css.ts` 移出 G01。若用户拒绝放宽 raw 且优化不足，回到视觉/代码取舍（不能牺牲信息/动作/无障碍/对比度）由用户裁决；gzip 优化优先，不牺牲视觉或删信息。**初步预测（需 Phase 0 实测确认）**：JS/TSX 换写与新增状态约 +8–15KB raw、+1.5–4KB gzip；可读 CSS 较旧压缩样式约 +2–6KB raw、+0.5–1.5KB gzip；删除旧 CSS/legacy copy/旧测试外文案约 −2–5KB raw/gzip；合计可能 raw 略超、gzip 接近/略超基线——因此 Phase 0 先量测并优化（去注释/空行、CSS 复用、纯映射表压缩），若仍超任一指标按显式 DCR 提交用户批准；本方案不预设 raw 可增。
- **运行时性能测量**：Phase 0 同环境（隔离 rc.4 + seeded home + 同 Chrome/TZ/DPR）测 0.73.0：host 启动到工作台首屏可交互、点击各页首次渲染、切回缓存页、skills 20/21 分页、approval 15/16、merge 多页、diagnostics 99 参数、maintenance 13 信号、设置切换/保存/恢复、搜索输入；记录 `PerformanceObserver('longtask')`/trace/JSHeapUsedSize；**附加派生：用户字号（12/16/18px）+ 自定义字体、暗色、8 语种、窄屏下切页/筛选/设置操作不劣化成可感卡顿、无布局抖动/横向溢出**。实现后同法对比不劣于基线；若 Jank 按让步顺序（先装饰微差→非关键动效/局部视觉，不删信息/动作/空态/白话/无障碍/对比度）。产出 `PERF-BASELINE.md`（原始命令/版本/数据/数字）。
- **可维护性/易读性**：单函数 ≤100 行、单文件 ≤600；纯模型无 React；组件薄；命名直白；旧 selector/旧 key/无用代码零容忍；tests 与实现对应（tests/client/models、query、i18n、settings、ui…）。

## 11. 测试、真实浏览器验收与子智能体评审

### 11.1 测试层次（`packages/evolution/tests/client/`，新/替换）

| 层 | 文件/内容 | 目的 |
|---|---|---|
| 纯模型 | `models-overview.test.ts`, `models-skills.test.ts`, `models-approval.test.ts`, `models-merge.test.ts`, `models-health-maintenance.test.ts`, `models-diagnostics.test.ts`, `models-curator-review.test.ts`, `models-memory.test.ts` | 所有状态/边界/空值/未知码/fallback/目标文案参数；first-run/steady/attention；需留意剔除归档；skill 审批标题=summary 首句+机器 title fallback；approval expired/stale override；merge target-first title/sides、51/312、truncated；health warning 来源（library over + skillsList + threshold）/排序；curator isFirstRun（lastRunAt 可为数字）/neverChecked；review 全量 findings/动作/空句；诊断 lock unknown；maintenance failed/noIssuesReason；settings 校验纯函数逐字段 |
| Query/Cursor/Commands | `query.test.ts`, `cursor.test.ts`, `commands.test.ts`, `landing.test.ts`, `store.test.ts`（UiStore 纯） | 单飞、缓存、失效、取消、旧响应丢弃、刷新失败保留、refresh 不存在 no-op、失效映射、落点三态；cursor 请求参数断言 `expired:true`、追加/去重/失败保留/重置；commands 失效/通知/卸载/可见性；全部纯 TS、无 React、无网络 |
| 平台纯端口 | `platform.test.ts`（`readSeat`/`createConfigFormsPort` 晚 adopt/替换/移除/退订/写入 accepted===true/拒绝/异常；`createLanguageReader`；`createSessionIdReader`；`createChatPort` 参数/不可用/throw；`createLayoutPort` selectPanel 成功/缺省/throw；transport seat 提供/别名/优先级/信号取消） | fake ctx 逐一断言；**不 import React**；hook（`useConfigForm` 等）的晚绑定渲染由真实浏览器 walkthrough 覆盖 |
| 对比度 | `contrast.test.ts`（纯 token 计算，无 DOM） | WCAG 相对亮度：非禁用正文/帮助/按钮/状态文本 ≥4.5:1；关态开关轨道/边框、焦点环、图标 ≥3:1；覆盖 default/hover/pressed + pill/badge；**`:disabled` 禁用态按 WCAG 1.4.3/1.4.11 inactive UI components 豁免、不入 4.5/3 断言**（测试注释写明），保留目标禁用外观；非禁用组合不达标即调 token。 |
| i18n/copy | `i18n.test.ts`, `copy-target.test.ts` | 8 语种完整/占位符一致/无 legacy/COPY-MATRIX 关键目标文案/未知 key fallback；param-copy 44 字段；§8.9 主文逐字 |
| 纯渲染模型 | 仅对放到 `.ts` 的纯 helper/字段拼装做测试；**不在 CI 以 `React.createElement` 导入 `.tsx`/不引入 tsx 依赖** | 组件 DOM/ARIA/交互由真实浏览器 + 静态守卫覆盖；不改变 CI `node --test` 主命令 |
| 静态守卫 | `design-guard.test.ts`：① CSS 仅 scoped（无 `:root`/`html,body`/未限定 `*`）；② 组件 CSS 不出现 hex 字面量（仅 tokens 例外）；③ 禁止 `!important`（无例外）；reduced-motion：**除 motion.css 末尾 reduce 兜底外，任何 `transition:`/`animation:` 声明只允许出现在 `@media (prefers-reduced-motion: no-preference)` 内（含 :hover/[aria-checked] 状态规则）**，design-guard 扫描组件 CSS 强制；④ 组件 `font-size` 不使用字面 `px`（仅 `--evo-fs-*`/相对单位；tokens 定义处例外）；⑤ `motionCss` 在拼接末尾、`motion` 规则为最后 CSS 块；⑥ `core/`、`platform/` 无 `react` import（源码扫描）；⑦ tests 不 import `.tsx`/react；⑧ 无旧 `.evo-nav-intro`/旧 class/旧 `styles.ts`/旧 `catalog.legacy`/旧 guard 引用；⑨ 无裸 `fetch`/`XMLHttpRequest` 除 `transport-browser.ts`；⑩ 无 `dangerouslySetInnerHTML`；⑪ 旧实现文件已删除、无旧测试引用；⑫ 目标 token 值断言/禁用按钮与开关 token 化；⑬ `merge.rows` 仅传 `expired`（无 `expiredOnly` 参数）；⑭ freeze 覆盖完整性 | 长期防债务回潮 |
| 真实浏览器 | `tools/capture-0.74.mjs`/`walkthrough-0.74.mjs`/`perf-baseline.mjs`（不进包） | 真实 rc.4：seeded/empty 截图 + §7 状态夹具；交互点击/键盘/输入/滚动/保存/恢复/错误注入；**hooks 专项**：configForms 晚绑定→设置可编辑/审批 note 出现；焦点交接 activeElement；reduced-motion emulateMedia；用户字号/字体/暗色/8 语种/窄屏；console errors=0（平台冷启动 warning 如实记录）；性能测量 |
| 子智能体评审 | `reviews/0.74.0-round-*/`（美学/体验/键盘无障碍性能 reviewer 输入+输出+receipt；独立上下文） | 多模态看图+walkthrough 证据；P0/P1 清零+复验 PASS（不靠编码者自评） |

- **TSX 与 Node 测试约束（P1-02/P1-14）**：Node 26 原生类型剥离不转换 JSX；CI 维持 `node --test "packages/evolution/evolution/tests/**/*.test.ts"`，只 import 纯 `.ts`（core/platform/models/i18n/纯 store/commands）。`.tsx` 组件与 React hooks 不进入 Node 单测，由真实 Chrome walkthrough + 多模态评审 + 静态 design-guard 验收；本地可用 overlay `tsx` 做非 CI 的组件 SSR 冒烟（不新增依赖/不改 CI 命令）。overlay 构建必须 `tsc -b` + `tsdown`/CJS + 声明发射通过；若 TSX 构建 spike 失败，回退 `createElement`（同设计/模块，仅语法）并记录，不回退分层。
- 旧测试处理：`ui-baseline.test.ts`、`ui-redesign.test.ts`、`ui-restoration.test.ts` 删除；其余 `tests/client/*`（adapters/presentation/core/errors/format/i18n/localize/merge/settings/store/transport 等）按新模块迁移有效用例/删除旧实现测试；不保留旧断言测旧代码；tests 预算 55,000 行/450 specs 余地充足。
- 不新增测试依赖；fake 测试不用真实网络/DOM；`react-dom/server` 仅 overlay 本地工具可选（平台提供，不进发布包）；**hooks 行为测试由 walkthrough 脚本断言 DOM/activeElement/截图/控制台零错误**，这是 Node 约束下真实组件验证路径。

### 11.2 真实浏览器验收与证据（Phase 4）

- `capture-0.74.mjs`：CDP，独立 `DSH_HOME`/端口（不碰用户 home/3080/desktop）；固定 rc.4 + Asia/Shanghai TZ + 1440×900/DPR1/light/zh-CN；真实点击平台 onboarding「继续」、等字体/网络就绪；按夹具矩阵切 home/状态；输出 `audits/0.72.3-ui-refinement/evidence/0.74.0/<state>/*.png`、`console.json`（errors/warnings 分类）、`dom-summary.json`（h1 数/按钮/目标 class/横向溢出检查）、交互前后截图。
- `walkthrough-0.74.mjs`：真实点击/键盘/输入；逐页覆盖 §8 动作；验证更新后数据/notice/焦点/滚动；错误注入（停 transport/模拟失败、过期/失效审批）；记录关键路径耗时/longtask。
- `perf-baseline.mjs`：同环境先跑 0.73.0 锁定基线，再跑 0.74.0；输出各指标表。
- 证据归档：`audits/0.72.3-ui-refinement/evidence/0.74.0/`；发布后 `evidence/0.74.0-*.json`、`audits/0.74.0*/RELEASE-EVIDENCE.md`。
- 子智能体评审按 [IMPLEMENTATION-ANALYSIS.md](IMPLEMENTATION-ANALYSIS.md) §2.4；本方案评审是**方案层评审**，实现后另做**实现层多模态评审**（截图+walkthrough+性能证据）；方案通过不代表实现验收通过。

## 12. 数据契约缺口、夹具矩阵与升级事项

### 12.1 目标 22 图 → 真实数据/配置/操作（夹具矩阵，Phase 0 落成脚本）

| 目标图/状态 | home/配置 | 真实数据要点（必须来自真实 API/DTO） |
|---|---|---|
| overview（主） | seeded；写入审批开；合并审批关 | 3 技能（r20-demo 180 字描述/历史 2 条/v56,v44/固定；发布核查清单 312 字/2 文件；周报整理 228 字）；长期记忆 3+用户画像 2；复核 3 health 发现；健康 13 信号（11 正常/1 over/1 未知；r20-demo 警告）；审批 3（1 pending 正常+1 stale+1 expired）；合并 counts 0；overview counts skills3/memory5/pending1/merge0/review3/health1 |
| overview-steady | 独立快照：r20-demo 描述收短为合规 30 字；待批/合并/复核/健康全 0 | 技能 3/记忆 5；recent 同步短描述；无 attention；quiet 条；**steady 专用脚注** |
| overview-first-run | 空 home；平台 onboarding 已关闭 | overview 全 0；skills []；无历史/审批；引导/例子/CTA 真实 `uiWorkspace`（记录实际动作或 fallback） |
| skills / skills-empty | seeded / 空 home | 3 技能列表/详情/历史 v56,v44/summary 正常；空库无列表/筛选/分页；**空态标题/文案/例子/meta 按 §8.2 目标原文**；CTA |
| memory | seeded | memory：3 条长期记忆；总 5（user 2）；约 145/800 token、199 字符、memory/MEMORY.md、18%；无历史记录；intro/条目/写法/tech 按 §8.3 |
| review | seeded | `view.findings` 3 条 health：`health.warn`（r20-demo，仅 skillId 无 detail）、`health.library.description_chars` detail "1"、`health.signal.description_chars` skillId r20-demo detail "180"；`feedback=[]`；`quality=[]`；`warnings=[]`；lastRun 真实/可为空；review 3；标题/动作/空句按 §8.4 |
| approval（主） | seeded+写入审批开；合并审批关 | 3 条 **均由真实 skill_manage 产生**：正常 pending 技能（`row.title='patch r20-demo'` 机器 title，`row.summary='调整 r20-demo 的发布核查说明，补充发布后的核对步骤。'`→首句标题“调整 r20-demo 的发布核查说明”）；stale 技能（`row.title='patch r20-demo'`，`row.summary='精简 r20-demo 的描述，使其适合列表两行展示。'`→标题“精简 r20-demo 的描述”；真实 stage 后目标变更产生 stale）；expired 技能（`row.title='patch r20-demo'`，`row.summary='补充发布前核对步骤，补充回滚说明。'`→标题“补充发布前核对步骤”；expiresAt 已过/固定时钟/短 TTL）；actions 按真实 `toApprovalRow`；head note 开；tabs 全部3/过期1；脚注/文案按 §8.5 |
| approval-kinds | 独立 home：写入审批开、合并审批开；真实 memory 待批（2 操作）+ 真实 merge 待批（r20-demo←发布核查清单） | pending rows 2（memory/merge）；stale/expired 0；待我确认角标 2；合并建议 1；memory 标题/摘要按 §8.5 真实通用句（G-APPROVAL 需 owner 确认）；merge 标题/摘要真实解析；tech 原始；页头 lede 用 kinds 变体 |
| approval-empty | 空 home（或 approval 开但无待批；target header 无 note/关闭版 lede） | rows 0；无 tabs；CTA 查看技能库；关闭态 fixture 保证无“已开启” note |
| merge | 独立 home：合并审批开、写入审批开；**真实 merge 待确认 1（r20-demo + 发布核查清单；a=targetName=r20-demo、b=发布核查清单；confidence .82；stage decide；queue/state pending；expiresAt 未来；createdAt 固定；summary/rationale 真实）**；另有 1 技能 pending → 待我确认 2/合并建议 1 | merge.view counts verify0/pending1/fuse0/skipped0；merge.rows pending 1；A body r20-demo 全文 56 字；B body 发布核查清单 312 字；标题/摘要/理由/创建于/暂存到期真实；待我确认含合并 → 2；角标 2/1；若后端 A/B 顺序反向，模型 target-first 处理且夹具记录实际顺序 |
| merge-empty | 空/无待批 home；合并审批默认关（或开但无候选） | pending 0，tabs 0，无 expired toggle；空态 CTA 查看技能库+0 计数；默认关闭版 lede；脚注目标 |
| curator | seeded+已运行 1 次；真实 curator.state | runCount1/lastRunAt/lastSummary 真实；plan 周报整理·过期；lifecycle 周报整理·已过时；suppressed 旧版发布流程；runs 真实；只渲染 name/kind/state/names；无 reason/at/天数；表“最近运行记录/最近 8 次” |
| curator-first-run | 空 home + **真实 deferred tick（固定时钟）**：`runCount=0`、`lastRunAt=22:56 真实数字`、`lastSummary='first-run-deferred'`、`runs/plan/lifecycle/suppressed` 空；另测 neverChecked（state 缺失）不冒充目标图 | 首装状态按 §8.7：标题/上次检查真实日期/0 次/“首次整理稍后开始，无需操作”/首装软卡/三块条件空/空运行记录/tech `lastSummary: first-run-deferred · runCount: 0`；立即整理可用 |
| maintenance | seeded+真实 maintain run（固定时钟，生成于 2026-12-20 20:42） | envelope.report：findings 2（库级 description_chars value "1"/detail "over in: r20-demo"；技能级 value "180"/threshold "60"/skillId r20-demo）；failed []；noIssues false；resultRef artifact:maintain-run_…；startedAt/finishedAt/facts.generatedAt=1797770520000；facts.health.library 13 条；counts {skills3,warned1,unreadable0,supportUnknown0,supportIncomplete0,findings2}；reachability 24/17/0 及 detail 对象；handoff enabled false；另测 clean/failed/noIssuesReason |
| health | 同 seeded（maintenance facts 同源） | rows 3（r20-demo warn 来自 library over+描述 180/参考 60；另 2 healthy）；13 信号 11正常/1 over/1 unknown；`按规则汇总`“没有规则命中。”；dims 56字/约43token/0 文件、312/248/2、228/181/0；head-note“扫描完成 · 读取于 …”；`health.complete` 不显示 |
| health-empty | 空 home（0 技能） | rows0；真实 library 3 项（dedup_group pass/prefix_cluster pass/usage_observed unknown）→ 13 项中已检查 3（1 暂无数据）+10 未运行；head-note“扫描完成 · 还没有技能可检查”；无筛选/规则/13 行/重复刷新；空态 CTA 去对话创建/看例子/展开信号；软卡摘要逐字 |
| diagnostics | seeded；真实 diagnostics.view+doctor.view+params.view（rev=60/skills=3/events=208 由真实操作/seed 达到；平台版本 unknown、lock unknown、services 9+1、rows12、commands2） | 运行检查 6 行（通过5/未知1、生成于）；环境事实 4 **顺序本地数据/数据锁/待修复内容/迁移状态**；主文逐字 §8.9（本地数据不含 rev）；tabs；doctor 三块；params 99 行/分组筛选；tech raw；不造假数 |
| settings / settings-collapsed / settings-off | seeded；真实平台设置壳+configForms | 7 卡/44 字段（review8+memory7+curator12+skill-authoring10+approval3+maintenance1+merge3）；版本 0.74.0；诊断摘要卡（5/0/0/1）真实；展开技能自动合并/保存/恢复默认/关态/未生效字段；旧命名空间 evolution-merge；折叠态全卡折叠+诊断卡可见；初始无保存提示/恢复按钮；settings 3 图重拍为 0.74.0 |
| help | 任一 seeded | 点击左下按钮弹出目标 help 内容；焦点/Esc/外部点击关闭 |

**§12.1b §7 非画图状态 → 精准归属（P1-13；完整逐项表落成 `STATE-PARITY-MATRIX.md`，Phase 0 产出、Phase 1/2 逐项关闭，禁止写“沿用”）**：

| §7 状态/既有能力 | 新落点 | 文案/动作来源 | 验证 |
|---|---|---|---|
| 记忆首装空/用户画像/超限/外置/只读 | `MemoryPage` + `buildMemoryModel`；空态白话 | §8.3/目标文案/8 语种 | 夹具真实 kind/state + 单测 + walkthrough + 截图 |
| 复核停用/findings 非空/feedback 非空/quality findings/warnings/未知 code | `ReviewPage` + `buildReviewModel`；`view.quality` 仅 tech | §8.4/COPY-MATRIX | DTO 夹具（feedback/quality/warnings/未知 code）+ 单测 + 截图；running 标 DTO 缺口不实现假状态 |
| 健康全正常/暂无标准/受保护/partial/truncated/unreadable/信号不可用 | `HealthPage` + 模型降级；`health.complete` | §8.8 | 真实夹具 + 单测 + walkthrough |
| 审批 notApplicable/stale/expired/预览 diff 截断/总文件数/分页>15 | `ApprovalPage` + `approvalPresentation` + `PreviewPanel` + Pager | §8.5/§7 旧预览信息 | 真实 DTO 状态/fake preview + 单测 + walkthrough |
| 合并失败/无会话提示/历史/过期只看/多页/空队列 | `MergePage` + `merge.decision` 错误处理 + `HistoryPanel` + Cursor | §8.6/旧 `merge.session.note` 信息 | 错误注入/DTO 夹具 + 单测 + walkthrough |
| 整理暂停/运行结果/跳过原因/部分失败/不再整理恢复/空列表 | `CuratorPage` + `normalizeCuratorRun` + 结果卡 | §8.7/旧结果信息 | 夹具 + 命令 fake + 单测 + walkthrough |
| 维护 clean/noIssuesReason/failed/无报告/信号 not-run/交接 prompt | `MaintenancePage` + 模型失败列表/技术详情 | §8.8 | 真实/fake 报告三态 + 单测 + walkthrough |
| 技能 >20 分页/归档/固定/保护/恢复/不可读/回退 pending/diff 截断/support 缺字段 | `SkillsPage`/`SkillDetail` + `VersionPanel` | §8.2/旧历史信息 | 夹具 + 单测 + walkthrough |
| 设置校验错误/只读/不可用/其余 6 卡全部字段/诊断卡/参数指针/安装范围/旧命名空间 | `SettingsPage` + `models/params.ts`（逐字段迁移）+ `DiagnosticsCard` + `InstallScopeRow` | §8.10/旧 44 字段+param-copy | 单测逐字段 + 真实保存/恢复/拒绝 + 截图 |
| 诊断 doctor/params/99 项/未知/不可用 | `DiagnosticsPage` + `buildDoctor`/`buildParams` | §8.9 | 真实 DTO + 截图 + 单测 |

### 12.1c Round 2 夹具补充断言（R2-02/R2-03/R2-05/R2-06/R2-09）

- **操作数（G-APPROVAL-COUNT）**：夹具矩阵必须断言真实 `row.operationCount === plan.ops.length`；approval（主）真实 patch 计划为 **1**（memory 批量亦 **1** 个 write op；merge 以真实行计）；UI facts 显示真实 `操作 {n} 项`，目标图 4/2/4、memory 2、merge 4 仅作缺口记录，不写死；COPY-MATRIX/STATE-FIXTURE-MATRIX 登记实际值与图差（Phase 0 由设计 owner 签认接受/或另立后端语义操作数变更）。
- **合并摘要（G-MERGE-SUMMARY）**：merge 夹具的 `summary/rationale` 必须是真实 merge plan 产出的人类叙事（记录原始 DTO 摘录）；若真实 DTO 提供机器串/空，模型回退通用白话并在 COPY-MATRIX 标注 fallback + 图差，不冒充目标原句；verify `merge.png` 夹具实际 summary/rationale 与目标语义一致（同义可比，逐字由夹具数据决定）。
- **合并 umbrella（R2-05）**：另建 `create-umbrella` 真实 merge 夹具（target 为新伞名、a/b 为两个来源），断言标题 `a + b`、正文 A/B 两侧、facts「新建 {target}」、无“伞名 + a”/无伞名正文侧。
- **维护时点（R2-03）**：主夹具 `reportFacts === currentFacts`（同点真实 run）；另建“facts 已重算、report 仍为旧”夹具（数据变化后/重新检查后），断言报告区全部使用 `report.report.facts`、顶部“当前事实已重新检查”提示出现、报告区数字不随 currentFacts 变化；另建 clean/noIssuesReason/failed/空报告。
- **健康未校准（R2-06）**：用真实 lint 规则 `references-sprawl`（UNCALIBRATED_RULES）构造未校准技能夹具（真实 skill_manage 产生引用 sprawl，使 `countIsMeaningful:false`，带真实 `message/line/severity`）；断言行与 `按规则汇总` 显示“暂无标准”而非假计数、message 可见、raw 折叠保留；不得手写假 finding；若真实触发成本高，Phase 0 用域层真实 lint 调用生成 DTO 并记录，仍不得伪造字段。健康/维护共用的 currentFacts 与 reportFacts 不同点时按 §8.8 时点规则不混用（健康用 currentFacts；报告区用 reportFacts）。
- **Review（R2-07/R2-09）**：真实 review 页同时加载 `q.skillsList`；测试 skillsList loading/failed、仅关联 signal、独立 health.warn 两路径；夹具确认每条 finding 的 level→警告/错误/提示 pill；反馈/质量/提示空句按目标。
- **设置/焦点（R2-08/R2-11）**：真实非 live 且 overridden 字段夹具（复制旧 user 覆写到未生效字段）→ 同时显示「暂未生效」+「已修改」；真实从设置点击「打开诊断」→ 弹窗关闭后 activeElement 为诊断页 h1；参数指针切到参数总览 tab。
- **命令结果（R2-04/R2-12）**：维护超时 `{ok:false,code:'RUN_EXPIRED'}`、取消 `{ok:false,skipped:'cancelled'}`、cooldown/already-running、成功 run/facts；curator skipped/partial/ok:false/ok；merge.decision ok:false；handler 抛错；全部进入 `STATE-FIXTURE-MATRIX`/单测矩阵；不造假数据。

### 12.2 数据/设计缺口清单（Phase 0 逐项关闭；结论已按 Round 1/2/3 核对更新）

| ID | 缺口 | 当前事实/结论 | 方案/处理（确定） |
|---|---|---|---|
| G-APPROVAL | `approval-kinds.png` memory 具体句（“新增一条长期记忆，并替换一条已有偏好”及中文操作明细）不可由 `ApprovalRow` 推导；skill 原始 title 为机器串 | memory title=`memory memory: N operation(s)`、summary=title；skill title=`patch X` 等、人类摘要=summary；DESIGN §4 只要求 memory 通用句 | **skill 标题已解决**（§8.5：`firstClause(row.summary)` + 动词 fallback；raw 进技术详情；夹具用真实 summary）。memory 按 DESIGN §4 通用句 `新增或替换 N 条记忆…`；若要逐字复现目标具体句，**Phase 0 由设计 owner 书面确认接受通用句+图差，或另立后端 `plan.summary`/结构化摘要变更评审**；不默认造数/不拖延到实现后争辩。 |
| G-MERGE-ORDER | pair `a/b` 来自字典序，target 可为 b/create-umbrella；目标标题要求目标在左 | 已核对 merge-scan 字典序与目标图 | **已解决（§8.6）**：`mergeTitle` 用 target-first；`mergeSides` 按目标侧在前展示且 label 保留真实 A/B；`merge.body` 用真实 side/name；夹具断言 r20-demo 对顺序并另测反向/umbrella 单测。 |
| G-MERGE-ACTIONS | `MergeRow.actions` 在 1.0 view 恒为 `[]`，不能用来门控按钮 | 已核对 `domain/merge/view.ts` | 不读 `actions` 门控；按 queue/expired/state 可决策规则显示批准/暂不合并；过期无按钮；后端拒绝/会话错误白话恢复（§8.6）。 |
| G-MERGE-CHARS | `MergeBodyData` 只有 text/truncated/totalBytes，无 totalChars；且 `text` 为含 YAML frontmatter 的整份 SKILL.md 原文（R4-02） | 未截断 `graphemeParts(displayMergeBody(text)).length` 可算展示正文字数；truncated 仅 totalBytes；后端 `displayBody` 去 frontmatter + 一个前导空行 | **R4-02 定稿**：`mergeBodyTextModel` 先 `displayMergeBody`（等价后端 displayBody；不引 yaml）再做字数/51 字素节选/全文/按钮；frontmatter 不进主区；A 展示 56 字/B 展示 312 字；截断只显示已取回字数+totalBytes+截断提示；51 字素常量；真实 SKILL.md 夹具 + 后端 displayBody 对账；`G-MERGE-BODY-DISPLAY` 关闭。 |

| G-HEALTH-DESC | health 行“180 字/参考线 60 字”需跨 DTO 拼装；`row.findings` 不含 description_chars；library 无 threshold | 已核对产品门槛 `AUTHORING_DESCRIPTION_BAR=60`；`health-signals` 用 `graphemeCount`；library over value "1"/detail "over in: r20-demo"；dims 给正文/token/文件 | **R4 定稿**：warning 来自 currentFacts library over + `q.skillsList` description 的 `graphemeCount`（与后端口径一致）+ 当前产品常量 60 参考线（纯 `shared/authoring-limits`，frontmatter-block/skilldoc 重导出，client 不引 yaml）；不读旧报告/不依赖 generatedAt；真实时钟可显示 180/60；缺失数字降级不编；维护报告区仍用其冻结 reportFacts threshold；emoji/组合字符测试；`G-HEALTH-DESC` 关闭。 |

| G-HEALTH-SIGNALS | 空库 3 已检查（1 暂无数据）+10 未运行 | **已核实**：真实 `assessHealth().library` 空库=3 项（dedup_group pass/none、prefix_cluster pass/none、usage_observed unknown/not-observed），10 项未在 library | 关闭；按真实 library 映射，不凑数；夹具验证真实空库 DTO；目标图与该实测一致。 |
| G-REVIEW-RUNNING | 目标/§7 复核“运行中态”无 DTO 来源 | `ReviewViewPayload` 无 running；`lastRun.status` 是执行结果（completed/failed/unavailable/aborted），旧 adapter 的 `running` 判定不可达 | Phase 0 记录为 DTO 缺口：不用假字段造“运行中”；页面仅区分 `enabled` 开启/停用、刷新中只显示读取状态；若产品必须显示“复核运行中”需后端 expose；设计 owner 书面确认或另立后端变更，不阻塞其余页面。 |
| G-DIAG-208 | events=208/rev=60/服务/命令/平台版本 unknown 需真实环境 | runtime/facts 为 `{key,status,detail}` 数组；真实值取决于平台/seed | Phase 0 在真实 rc.4+seed 读并记录；通过真实 seed 操作/固定数据达到目标数字；平台差异按真实值呈现并更新目标图/评审说明；不写死假数。 |
| G-VERSION/DATES | 目标图 0.72.2 / 固定日期/old snapshot | 发布 0.74.0，时间前进 | Phase 0 更新 mockup 版本为 0.74.0 并重拍 settings 3 图；固定夹具 epoch/时钟、capture Asia/Shanghai；UI 从 `FAMILY_VERSION`（手工改源码）/真实 DTO 读取；绝不自编码旧版本/日期。 |
| G-SETTINGS-SHELL | 平台设置壳内容区/头部细差 | 0.73.0 实机壳接近；目标 826×816/top42 | Phase 0 实测 `.options` padding/标题位置；按实测对齐内容区；平台壳像素不归插件；不重复标题。 |
| G-ONBOARDING | 新 profile 平台预览版弹层 | 0.73.0 实机已见 | capture harness 真实点击平台「继续」；不改平台/插件；记录脚本。 |
| G-I18N-LONG | 8 语种长文案可能撑破 204px 导航/胶囊/表头/按钮；用户字号/字体 | 目标仅中文浅色 | 8 语种完整翻译+最长语言截图评审；CSS 换行/`min-width:0`/title；用户字号 12/16/18+自定义字体+暗色+860/600/390 断点纳入派生验收；不缩字到不可读；COPY-MATRIX 登记。 |
| G-BUDGET-074 | G01 预算与 bundle 双硬基线 | 预测 client ≈9,650（DCR-REQ-01 请求 10,000）；bundle 基线 673.57/183.48 | **DCR-REQ-01** 在 Phase 0 提交用户/门禁 owner 书面批准（§2.2）；bundle raw+gzip 双硬门（§10），超线先优化再显式 DCR，不默认放行；scripts/tests 预算按 DCR 约束。 |
| G-EXPIRY-074 | `migrate-v1-e2` 登记 expires `0.74.0`；G04 规则 `expires <= current` 即 EXPIRED | **已核实确定性红**（不是待确认） | **确定执行**：0.74.0 发布前将 `migrate-v1-e2` 显式续期到 `0.75.0`（更新 `expiry-registry.json` 的 expires/note），`targetVersion=0.74.0`，同步状态文档/runbook/相关测试，保留 G04 通过证据与债务登记；不改 verify-expiry 规则本身；排查其他 expires/expiry/sunset 残留。 |
| G-BUILD-TSX | `.tsx`/`react-jsx`/DOM 类型/声明发射需 overlay 验证 | family base `lib:["ES2024"]`、无 jsx；旧 tsconfig 无 DOM；`@types/react` 仅 overlay 有；Node 不转换 JSX | **确定配置**（§2.1）：`packages/evolution/tsconfig.json` 加 `jsx:"react-jsx"`、`lib:["ES2024","DOM","DOM.Iterable","ESNext.Disposable"]`；保留 node types；overlay 根 `@types/react`；Phase 0 在 overlay 实跑 `tsc -b` + `tsdown`/CJS + 声明发射；若 `ci-overlay` 生成的 overlay `tsconfig.pkg.json` 丢失选项则同步修 ci-overlay 并 G07 重签；失败才回退 `createElement`；Node 测试仅纯 `.ts`。 |
| G-FONT-PREF | 平台用户字体/字号偏好 | 用户列表变量 `--dsh-font-family-text`/`--dsh-font-family-code` 仅用户设置时写在 body；`--dsw-font-family`/`--ds-font-family-code` 恒为平台内置栈；`--dsh-content-font-delta` 真实存在；字号范围 10–22px（FONT_SIZE_MAX=22） | **已落方案（§6.2）**：`--evo-font: var(--dsh-font-family-text, "Segoe UI"), "Microsoft YaHei UI", ...`；`--evo-mono: var(--dsh-font-family-code, ui-monospace), "Cascadia Mono", ...`；未设偏好=目标栈，用户自定义=用户列表优先+目标回退；delta 默认 0=目标 px；测试 10/14/22px × de/ru × 1440/980/390 + 自定义字体；Phase 0 实拍平台设置壳/字体偏好。 |
| G-LAYOUT-OPEN | 设置“打开诊断/参数指针”需切主面板 | `ctx.layout.selectPanel(id)` 公开，缺 key 抛错；settings.section 收到 `{close}` | `platform/layout.ts` 可选 port（`selectPanel` try/catch/返回 bool）；成功→`openView('diagnostics',{focusHeading:true})`+`onClose`；失败卡内提示不假跳转；单测 fake/缺省/throw。 |
| G-REVIEW-QUALITY | `view.quality` 评分 not in old UI | `ReviewViewPayload.quality: ReviewQualityScoreData[]` 真实 | 目标指标/主文按旧基线 `qualityFindings`；`view.quality` 原值只进技术详情折叠（不丢），不造假；若产品要主区显示质量评分需另设计/评审（非本轮目标图）。 |


### 12.3 Round 2 新增/更新缺口结论（覆盖/补充 §12.2 同名项）

| ID | 缺口/问题 | 事实/结论 | 处理 |
|---|---|---|---|
| G-APPROVAL-COUNT | 目标操作数 4/2/4、memory 2、merge 4 与真实 `operationCount=plan.ops.length` 不可达（真实 skill patch=1、memory 批量=1 个 write op） | 已核对 approval-queue 与 memory/skill plan 构造 | **R2-02 定案**：UI 只显示真实 `操作 {n} 项`；目标数字记入缺口与 COPY-MATRIX/STATE-FIXTURE-MATRIX，Phase 0 设计 owner 二选一：① 接受真实数字并更新/重拍目标图；② 另立后端 DTO 语义操作数变更评审；本 UI 方案不写死/不造假；夹具断言真实 operationCount。 |
| G-APPROVAL（Round 2 补全 P1-04） | 机器 fallback summary / 非 patch 动词曾回退英文机器标题 | skill-write-service 的 `created/updated/wrote/removed` 可作 summary；archive/extract/consolidate 各有 fallback；真实 action 多 | §8.5 的 `parseSkillPlanTitle` 覆盖全部真实 action；`isMachineSkillSummary` 识别全部机器 fallback + archive 单 token 原因码；无人类摘要时 `skillFallbackTitle` 全部本地化、未知回退“变更技能内容”；raw 进技术详情；逐 action×summary 单测。 |
| G-MERGE-SUMMARY | 目标 merge 卡的人类叙事 summary/rationale；真实 merge plan summary 可能为机器串/模型摘要 | 真实 `MergeRow.summary/rationale` 由 merge plan 提供 | **R2-09**：夹具用真实 merge plan 的人类 summary/rationale（记录 raw DTO）；仅当 raw 为机器/空时回退通用句并在 COPY-MATRIX 标注 fallback 与图差，不把 fallback 当目标原句；真实 plan 产不出人类叙事时 Phase 0 由设计 owner 签认或另立生成摘要变更。 |
| G-MERGE-ORDER（Round 2 补全 R2-05） | create-umbrella 时 target 是新伞名，不在 a/b 中，曾出现标题“伞名+a”漏源、正文无伞名侧 | merge/view 的 mode 区分 `merge-into-existing`/`create-umbrella` | §8.6 按 mode：existing target∈{a,b}→target-first；umbrella→`a + b`（伞名只在 facts「合并到/新建」与技术详情），正文仅 A/B 两侧（A 后 B）；title/sides 一致性单测（a/target=a/target=b/umbrella/缺名）。 |
| G-HEALTH-UNCALIBRATED | §7“暂无标准”/`message`/`line`/`severity`；`countIsMeaningful` 可 false | 已核对 `UNCALIBRATED_RULES=['references-sprawl']`、`wireFindings` 带 countIsMeaningful/severity/message/line=null | **R2-06 已在 §8.8 实现**：false→“暂无标准”不显示假数字；message/line/severity 按真实显示；规则汇总同理；真实 `references-sprawl` 夹具（§12.1c）+ 单测 + 截图；raw 保留；缺口关闭。 |
| G-FN-GATE | G01 函数门禁（max=100、apply<200、ge200=0、全仓 ge80≤30；基线 21，非 client 18，新 client 仅 12 名额） | 已核对 verify-budget；Round 2 发现方案/DCR 未覆盖 | **R2-01 已在 §2.2 落地**：自设新 client ≥80 函数 ≤10（目标 ≤8），页面/模型/Settings 显式拆分；Phase 0 骨架跑 verify-budget 验证；若实测仍超才在 DCR-REQ-01 追加 ge80 30→38 申请（用户批准）；不默认放宽；G01 预算与 DCR 同时记录函数门禁。 |
| G-MAINT-FACTS | 维护报告时点与当前事实混用（R2-03） | 已核对 `report.report.facts` 冻结 vs 顶层 `facts` 重算 | **已定稿（§8.8）**：报告区全部取 `report.report.facts`；顶层只作无报告预览/“当前事实已重新检查”提示；facts 刷新不改报告数字；专项测试；缺口关闭。 |
| G-COMMAND-OUTCOME | HTTP 成功但业务失败/取消（R2-04/R2-12） | `maintenance.run` 返回 `{ok:false,code:'RUN_EXPIRED'}`/`{skipped:'cancelled'}`；`curator.run`/`merge.decision` 同有业务码 | **已定稿（§4.4/§5.2）**：`CommandDef.outcome` 统一 ok/partial/failed/neutral；maintenance/curator/merge 三个稳定 def 处理数据级失败/取消/部分；handler 异常隔离、失效必执行；单测全矩阵；缺口关闭。 |
| G-LAYOUT-OPEN（Round 2 补全 R2-08） | 设置打开诊断焦点：不能先写 focusRequest（弹窗仍开会被 PageFrame 聚焦并清掉） | 平台 close 会归还焦点 | §8.10：`openDiagnostics(tab)` = selectPanel→patch view/tab→`onClose()`→double rAF→`runtime.requestFocus('page','diagnostics')`；失败卡内提示；walkthrough 断言 activeElement=诊断 h1。 |
| G-QUIET-AGING | quiet 下 stale/expired 脚注丢失（R2-13） | quiet 只由四个注意计数=0 决定，approvalAll 可能仍有 stale/expired | §8.1：新增 `overview.steady.footnote.aging`；quiet 且 stale/expired>0 时安静句+aging 句；单测 pending=0+stale/expired>0。 |


### 12.4 Round 3 缺口/夹具/验证更新

| 项 | 结论/处理 |
|---|---|
| P1-04 Round 3（系统摘要） | `archive`/`restore`/`undo`（含 curator 归档、默认归档、history restore、undo、delete absorbed）**始终**用本地化 `skillFallbackTitle`，raw summary 仅技术详情；`approvalKindOf` 明确定义并覆盖 restore/undo；other 分支本地化 undo/机器标题；真实路径测试（归档、回退 vN、undo skill/merge、curator 归档 pending、delete absorbed）断言主标题无机器英文。后端 `summarySource` 标记列为未来增强（非本版必需）。 |
| R2-03 / G-MAINT-TIMEPOINT（R4 更新） | 签名必须排除报告自身写入引起的 `rev`/`reachability` 变化，否则真实 run 后提示常驻 | 已核对 `maintenance.run` 写报告推进 rev 并新增 report artifact（影响 reachability/rev） | **R4 定稿**：`factsSignature = stableStringify({counts, health:{library,rows,scan,warned}})`；排除 rev/reachability/generatedAt/readAt；真实 run 后立即读签名相等→无提示；外部健康/技能变化→提示；新报告→消失；`§12.1c` 主夹具不要求对象相等；单调时钟 + 真实 run 测试。 |
| R2-03 / G-HEALTH-THRESHOLD（R4 更新） | 健康参考线 60 | 已核对纯常量 `shared/authoring-limits` 方案（不 import yaml） | 健康页只读 currentFacts；参考线 60 用当前纯共享常量；维护报告区读冻结 reportFacts threshold；真实时钟/无报告可显示 180/60；Phase 0 bundle 断言不含 `yaml`（避免 +55KB raw 风险）；G-HEALTH-THRESHOLD 关闭。 |
| R4-01 / G-G05-PATH | G05 `CLIENT_RAW_FETCH` 只豁免 `evolution/src/client/transport-browser.ts`，且 `/\bfetch\s*\(/` 会命中 `transport.fetch(` | 已核对 verify-platform-contract.mjs#L510 与旧 transport 安全写法 | **定稿**：浏览器适配器保留顶层 `src/client/transport-browser.ts`（不迁 platform/、不改 G05 豁免）；`core/transport.ts` 用 `const sendFetch = transport.fetch; sendFetch.call(transport, ...)`（不写 `transport.fetch(`）；其余文件零裸 fetch；Phase 0 实跑 G05 通过并入库；缺口关闭。 |
| R4-02 / G-MERGE-BODY-DISPLAY | Merge 正文 raw 含 YAML frontmatter，56/312/51 错位 | 已核对 merge/view liveSkillText/readMergeBody 返回整份 SKILL.md；技能详情用 displayBody 去 frontmatter | **定稿（§8.6）**：`displayMergeBody` 去 frontmatter + 一个前导空行（等价后端 displayBody；无 frontmatter/空 body 返回原文）；`graphemeParts` 切 51；A 56/B 312 基于展示正文；frontmatter 不进主区；真实 SKILL.md 夹具 + 后端 displayBody 对账（Phase 0 工具）；`G-MERGE-CHARS` 更新。 |
| R4-03 / G-EXPIRED-RESET | 开启只看已过期后切非 pending 队列 → 请求带 expired:true 被后端 400 | 已核对 merge/view.ts#L169-171 明确 badQuery | **定稿（§8.6）**：切队列强制 `expiredOnly:false`；有效参数 `effectiveExpired = queue==='pending' && expiredOnly`；key/load/loadMore 同一有效值；回归测试 pending 开过滤→切 verify/fuse/skipped 请求 expired:false 无错误页；切回 pending 开关为关。 |
| R4-04 / G-FONT-HEAD | 平台字号合法 10–22px；固定 64px 页头/标题 nowrap 在 22px+长语种裁切 | 已核对 FONT_SIZE_MAX=22、ui-theme；目标默认 14px 页头 64 | **定稿（§6.2/§6.3）**：`.evo-page-head { flex:0 0 auto; height:auto; min-height:calc(64px + delta*1.6); padding:6px 24px; flex-wrap:wrap; }`；标题 `white-space:normal; overflow-wrap:anywhere`；head-actions wrap；默认 delta=0 仍 64px 观感；测试 10/14/22 × de/ru × 980/390 + 自定义字体，DOM 无裁切/横向溢出。 |
| R4-05 / G-HEALTH-TRUNCATED | Health 未带 truncated/scan.status=unavailable；>200 静默丢行；不可用误显示空库 | 已核对 healthRows limit=200/routes#L291-309/旧截断文案/HealthScan unavailable | **定稿（§8.8）**：HealthModel `mode: ready|empty|unavailable` + truncated + scan.status；unavailable 显示不可用卡片+原因+重新检查，不走空库/正常；truncated 显示“技能较多，这里只显示前 {n} 个；多出来的没有列出。”，行/筛选计数仅列出来源，信号摘要标注全量/不同口径；空库仅 complete+0 行；health.complete 在 truncated/partial 不显示；单测 fake DTO 201 截断 + unavailable + partial，真实夹具若不可行记 DTO 缺口不伪造。 |
| R4-06 / G-FONT-STACK | `--dsw-font-family` 恒定义导致目标回退永不生效，Windows 默认非目标栈 | 已核对平台 base.css 与 `--dsh-font-family-text/code` 用户列表变量 | **定稿（§6.2）**：`--evo-font: var(--dsh-font-family-text, "Segoe UI"), "Microsoft YaHei UI", ...`；`--evo-mono: var(--dsh-font-family-code, ui-monospace), "Cascadia Mono", ...`；未设偏好=目标栈；用户自定义=用户列表优先+目标回退；A2/B1 验两态。 |
| R4-07 / G-CURATOR-STATES | 真实 run 终态 succeeded/cancelled/interrupted 未映射；lastSummary `run: stale:N...` 未映射 | 已核对 curator/run.ts 终态与 summary、旧 localize | **定稿（§8.7）**：succeeded→正常；failed/error→失败；cancelled→已取消；interrupted→已中断；running→运行中；skipped→已跳过；partial/changed→部分完成；`localizeCuratorSummary` 匹配 `run: stale:N archived:N pending:N consolidated:N failed:N` → “过期 N · 归档 N · 待批 N · 合并 N · 失败 N”；单测真实 summary/终态。 |
| R4-08 / G-AUTHORING-CONST | `AUTHORING_DESCRIPTION_BAR` 在 frontmatter-block.ts，该模块 import yaml（CJS 2.9.0），client 引入有 +55KB raw 风险 | 已核对 yaml 遍历与大小；不能建立在 tree-shake 行为上 | **定稿**：抽纯 `shared/authoring-limits.ts`（仅常量 60）供 frontmatter-block/skilldoc 重导出（行为不变）；client `core/constants.ts` 只引纯模块（G02/G05 允许 shared）；**禁止 client 引 frontmatter-block/yaml**；Phase 0 bundle 断言 client 不含 yaml；bundle 预测按此更新。 |
| R4-09 / G-G07-ANCHOR | `tests.meta=0` 会拒绝引用 verify-budget/scripts 的测试；新增 G07 anchor 受 scripts 22 行余量约束 | 已核对 TEST_META_RE 与 verify-mutations anchors | **定稿**：不新增引用 scripts 的 `*.test.ts`；AST 回归 fixture 放 `audits/0.72.3-ui-refinement/tools/`；复用/改造现有 `gate.f2-fn-over-100` anchor 为 TSX 大组件（或新增 anchor，先核算并在 22 行内，否则另列 DCR）；Phase 0 输出 scripts 实际行数 + G07 重签证据。 |
| R4-10 / G-SETTINGS-SHELL | 平台 header 事实错误（真实 SettingsRoot 同时有平台“设置”标题与插件 h2） | 已核对 SettingsRoot navTitle/HeaderContent/actions/close | **定稿（§8.10）**：平台自有“设置”标题是硬边界，不删/不重复造；插件保留内容标题 `.evo-settings-title`“能力进化”，Phase 0 实拍/OWNERSHIP-MAP 决定位置/字号不争主位；目标图仅参考；OWNERSHIP-MAP 记录两标题。 |
| R4-12 / G-MEMORY-PARSER | `parseMemoryRaw` 未定义；N operation(s)/no change 未处理；与 operationCount 关系 | 已核对 memory-service.ts#L197 | **定稿（§8.5）**：补 `MemoryPlanRaw`/`parseMemoryRaw`：`memory memory|user: N operation(s)` → `{target, operations:N, noChange:false}`；`no change` → `{target, operations:null, noChange:true}`→摘要“没有需要写入的记忆变更。”；解析失败/非法 title→通用“更新长期记忆/更新用户画像”无摘要；facts 操作数仍真实 `operationCount`（可能 1），与 N 语义操作数不同按 G-APPROVAL-COUNT 记录；单测 memory/user/no-change/非法。 |
| R4-13 / G-GRAPHEME | 后端 description_chars 用 graphemeCount；方案用 code point；emoji/组合字符会偏差 | 已核对 health-signals/text-metrics/Intl.Segmenter | **定稿（§4.5/§8.4/§8.6/§8.8）**：`core/format.ts` 提供 `graphemeCount/graphemeParts`（Intl.Segmenter(undefined,{granularity:'grapheme'})，缺失回退 code point）；merge 字数/51 节选与 description 字数统一用字素；单测 emoji/组合字符/ZWJ 与后端同值；文案仍“字”。 |

| R3-01 / G-FN-AST | `verify-budget.mjs` 按扩展名使用 `ScriptKind.TSX`/`TS`；G07 anchors/测试、AST 回归样例（return 前 <80、JSX 体总 >100 必须触发）；scripts 22 行余量内（改现有行，复用/改造现有 gate.f2-fn-over-100 anchor 或新增并计入 22 行余量（AST fixture 放 audits/.../tools；不新增触发 TEST_META=0 的 spec））；DCR-REQ-01 记录该脚本改动并重签；Phase 0 重跑真实 ge80。 |
| R3-02 / G-MERGE-RATIONALE | `mergeRationale` 识别机器默认句（`merge pair command`、`merge.author job`、`Merge …`、`merged …`、等于 title/summary）→ 省略“理由”行，raw 进技术详情；真实 `/evolution merge pair` DTO 夹具+单测；若真实路径无人类理由，按 G-MERGE-SUMMARY 由 owner 签认图差。 |
| R3-03 / G-MERGE-EXCERPT-SIDE | `excerptSide/fullSide` 由 role/mode 推导；UiStore `excerptExpanded` 替代 `bFull`；target=a → A 全文/B 节选；target=b → B 全文/A 节选；umbrella → A 全文/B 节选；按钮文案按真实 label 动态（“展开 B 侧全文”/“展开 A 侧全文”）；三态夹具+单测。 |
| R3-04 / G-CURATOR-FAIL-INVALIDATE | 删除 curator `data.ok===false` 不可达分支；真实 routes `serviceResult` 失败 envelope 走统一失败分支；新增 `CommandDef.failureInvalidate`：curator/merge `() => 'all-data'`（不可恢复失败也重取），maintenance 仅 recoverable；merge data.ok=false 保留并注明为防御分支；真实 envelope 形状 fake 测试。 |
| R3-05 / COPY | 技能列表 `附件 {n}`（无“个”）；Review health.warn 标题“{skill} 有一项健康警告/有一项健康警告”；handoff 三态 true 已开启 / false 未开启 / 无来源 未知；COPY-MATRIX + copy-target 断言。 |
| R3-06 / G-HEALTH-UNCALIBRATED-2 | `references-sprawl` 的英文 message 只进技术详情；主行显示规则白话+“暂无标准”；`line` 真实恒 null（wireFindings），只要求保留/未来非空显示“第 N 行”，不伪造非空行号夹具。 |
| R3-07 / G-HELP-PORTAL | HelpPopover 经 `react-dom` `createPortal` 到 document.body（G05 允许 react-dom/react-dom/client；无新依赖；无 document 降级内联）；`.evo-help-pop` fixed 286px、按 trigger rect 计算 left/bottom、z-index 1000；`.evo-nav-spacer{flex:1}`；Escape/外点/回焦/滚动重定位；walkthrough help.png。 |
| R3-08 / G-QUERY-RETAIN | retain 仅在 `stale` 或 `status==='loading' && inFlight===undefined` 时 start；已 ready/failed 缓存 re-retain 不自动请求；测试 ready/failed re-retain 无 load、stale/invalidate 才 load。 |
| R3-09 / G-CODE-TYPE | hooks 导入 `CommandOutcome`/`MessageKey`/`MessageParams`；maintenance 静态 notice key；`try` 仅包 `def.run`，outcome/invalidate/handler 异常各自 catch/log 不伪装 server failure/不跳过失效；overlay `tsc -b` 实跑示例。 |
| R3-10 / G-DARK-CONTRAST | 暗色 accent-solid-hover 调为 `#2a6e57`（白字 ≥6:1）；`contrast.test.ts` 覆盖非禁用 default/hover/pressed + pill/badge 组合；`:disabled`/禁用态按 WCAG inactive UI components 豁免、不入 4.5/3 断言（R11-06/R12-05）。 |


### 12.5 Round 4 缺口/夹具/验证更新

- **R2-03 时点签名**：仅比较 `{counts, health:{library,rows,scan,warned}}`；排除 `rev`/`reachability`/`generatedAt`/`readAt`；真实 `maintenance.run` + 单调时钟验证：立即读无提示（即使 rev/reachability 已因报告写入变化）→ 外部健康/技能变化提示 → 新报告后消失；§12.1c 主夹具断言签名相等而非对象相等。
- **R4-01 G05**：唯一浏览器适配器保留顶层 `src/client/transport-browser.ts`；`core/transport.ts` 用 `const sendFetch = transport.fetch; sendFetch.call(...)`；Phase 0 实跑 G05；其他文件零裸 fetch/XMLHttpRequest。
- **R4-02 Merge 正文**：真实 SKILL.md 含 YAML frontmatter；`displayMergeBody`（等价后端 displayBody：去 frontmatter + 一个前导空行；空 body/无 frontmatter 返回原文）后再算字数/51 字素节选/按钮；A 展示 56 字、B 展示 312 字；frontmatter 不进主区；Phase 0 用真实 body 与后端 `text.displayBody` 对账；`graphemeParts` 切分不拆 emoji/组合字符；夹具记录原始 SKILL.md 与展示正文。
- **R4-03 队列**：切队列 force `expiredOnly:false`；`effectiveExpired = queue==='pending' && expiredOnly`；回归测试 pending 开过滤→verify/fuse/skipped 请求 `expired:false` 无 400；切回 pending 开关关闭；pending+expiredOnly 请求 true。
- **R4-04/R4-06 字体/页头**：未设偏好=目标栈（`--dsh-font-family-text/code` 用户变量优先）；页头 `min-height:calc(64px + delta*1.6); height:auto; padding:6px 24px; flex-wrap:wrap`；标题允许换行；测试平台全范围 10/14/22px × de/ru × 980/390 + 自定义字体，DOM 无裁切/横向溢出；默认 14px 仍 64px 观感。
- **R4-05 Health 退化**：`mode: ready|empty|unavailable` + `truncated` + `scan.status`；unavailable 不可走空库/正常；truncated 显示“技能较多，这里只显示前 {n} 个；多出来的没有列出。”且计数只统计已列出行/信号标注全量口径；`health.complete` 在 truncated/partial 不显示；201 行截断/unavailable/partial fake DTO 单测 + 若可构造真实 DTO 的截图；`§12.1b` 同步。
- **R4-07 Curator**：终态 succeeded/cancelled/interrupted/running 映射；`localizeCuratorSummary` 解析 `run: stale:N archived:N pending:N consolidated:N failed:N`；单测真实 lastSummary/终态。
- **R4-08 纯常量**：新增 `shared/authoring-limits.ts` 仅导出 60；frontmatter-block/skilldoc 重导出；client 只引纯模块；Phase 0 bundle 断言不含 yaml；bundle 预测删去 yaml 风险项。
- **R4-09 G07/AST**：不新增引用 scripts 的 spec（`tests.meta=0`）；AST fixture 放 `audits/.../tools/`；复用/改造 `gate.f2-fn-over-100` anchor（或新增并计入 22 行余量，超则 DCR）；Phase 0 输出 scripts 行数 + G07 重签。
- **R4-10 设置壳**：平台“设置”标题与插件内容 h2“能力进化”并存；不删平台标题/不重复造；Phase 0 实拍+OWNERSHIP-MAP 定 h2 位置，不争主位。
- **R4-11 自洽清理**：删重复 defineCommand/重复 bullet；补回 `## 10` 标题；删除“暂无标准与 message 主显”旧句；`useCommands` 88 行按 ge80 名额 1 个或抽纯 helper；hooks 导入补 `Result/QueryTag`、移除未用 `MessageKey/MessageParams`。
- **R4-12/R4-13**：`parseMemoryRaw` 定义/no change/非法 title；`graphemeCount/graphemeParts` 统一字数与 51 字素节选；emoji/组合字符单测；`G-MEMORY-PARSER`/`G-GRAPHEME` 关闭。
- **验收记录**：Round 4 所有 P1/P2 夹具/单测/截图/对账脚本纳入 `STATE-FIXTURE-MATRIX.md`/`EXPERIENCE-WALKTHROUGH.md`/`STATE-PARITY-MATRIX.md`；Phase 0 退出标准见 §13.2。

### 12.6 Round 5 缺口/夹具/验证更新

- **R5-01 ChatPort**：有 prompt 用 `whenDraftExists:'append'`（绝不 keep 丢 prompt）；无 prompt 用 keep；`workspaces.list.getSnapshot` 预检 `phase==='ready' && items.length===0` → `no-workspace` 不调用 startSession；`startSession` void/静默 blocked 不视为成功：有 prompt 始终显示 `.evo-chat-fallback`（引导语原文+复制按钮+“若未出现请粘贴”），文案不含“已成功/已填入”；无 workspace/不可用/失败分别文案；四路径 fake ctx + 真实浏览器 walkthrough（已有草稿+append 保留追加；no-workspace/throw/静默；clipboard 拒绝）；`G-CHAT-PORT`。
- **R5-02 基线信息**：SkillDetail 归档技能显示归档时间（`detail.archivedAt` → `归档于 {日期}`，与恢复成对；无值不编造）；Health unreadable 行显示 `health.unreadable.note`“内容读取失败，所以无法判断（不是通过）。”+ 列表 `health.unreadable.hint`“读不出来的技能不会被当作健康；请检查文件权限或内容格式。”；归档/不可读夹具+单测+截图+STATE-PARITY/COPY-MATRIX 行；`G-SKILLS-ARCHIVE-AT`/`G-HEALTH-UNREADABLE`。
- **R5-03 技能库双栏**：`PageFrame layout="flush"` + `.evo-view-body`；Skills 宽屏 `.evo-skills-split`：aside 280px（controls + `.evo-skills-list-scroll` 独立滚动 + `.evo-skills-aside-foot` 贴底）/`.evo-skills-detail` 独立滚动；页面不整体滚；窄屏纵向单栏（列表↔详情）；空库 flush + `.evo-empty-pad`；CSS/几何验收（aside=280、两栏 scrollTop 互不影响、footer 贴底、无整页滚动；skills.png 对照）；`G-SKILLS-SPLIT`。
- **R5-04 共享 displayBody 纯函数**：新增 `shared/frontmatter-locate.ts`：从 `frontmatter-block.ts` 移出原 `locateFrontmatterBlock`/相关类型（逐字行为；精确 `---` fence、不接受尾随空格/`...`、BOM、CRLF→LF），frontmatter-block 重导出保持旧 import；新增 `displayBodyText`（locate → body→LF；空 body/无 frontmatter/非法 fence 返回原文；`body.replace(/^\s*\n/,'')`）；后端 `rows/runtime.ts` displayBody 与 client `models/merge.ts` **共用同一函数**（client 不引 yaml）；`mergeBodyTextModel` 用 `displayBodyText`；truncated 且 frontmatter 不完整时 display 置空（不回显未闭合 YAML）；边界对账：CRLF、无 fm、空 body、BOM、空 fm `---\n---\n`、尾随空格/`...` fence、纯正文、不完整 fm（truncated）；真实 r20-demo(56)/发布核查清单(312) SKILL.md 夹具验证 56/312/51；`G-DISPLAY-BODY`。
- **R5-05 configForms 竞态**：`attachConfigForm` 纯函数（缓存 snapshot 引用；seat/form 双订阅；bind 后 refresh 仅在引用变化时 onChange，避免重复读循环）+ hook `useState`/`useEffect` 在订阅建立后立即 `setSnapshot(attachment.getSnapshot())` 对齐最新（覆盖 render→effect 窗口；不丢晚绑定/ready）；受控测试（render 后/attach 前 seat adopt/form ready → 通知+新快照；seat/form/snapshot 替换；dispose；浏览器或 overlay React 工具；真实宿主晚绑定）；`G-CONFIGFORM-RACE`。
- **R5-06 自洽**：§8.6 首行改 `{queue, expired: effectiveExpired}`；定义 `expiredCount = mergeView.snapshot.data?.expired.length ?? 0`；删除旧 `transport-port.ts` 引用 → `platform/transport.ts`；删 R4-14 引用；merge 初始对象单行合法 TS；Overview“查看全部”定案 `openView('skills',{focusHeading:true, resetSkills:true})`（一次重置 skills query/filter/limit/selected/detailOpen/openVersion）；`G-CONSISTENCY`。
- **R5-07 非默认状态白话**：`plainReviewWarning`/`plainMaintenanceFailure`/`plainScanReason` 纯映射（已知前缀/模式 → 白话；未知 → 本地化通用句；英文 raw 仅技术详情）；Curator 首装软卡/三块空态逐字取目标 L539-551（含“可以过期、归档或重新启用”）；非默认状态夹具+单测+截图；`G-PLAIN-STATES`。
- **R5-08 暗色开关**：`--evo-switch-off-bg:#6a726c`（对 surface #1c1c1f ≈3.4:1）、`--evo-switch-off-line:#7d857f`（≈4.3:1）；contrast 测试覆盖轨道对卡片底与白滑块；`G-DARK-SWITCH`。
- **R5-09 migration**：`none`/`active` 均按后端 ok（active 显示“迁移正在后台进行中；无需操作，完成后状态会自动更新。”不冒充 none/warn），缺省 none ok，其他 warn；优先以后端 DiagnosticFact.status 为准；none/active/unknown 单测；`G-MIGRATION-ACTIVE`。
- **R4-04 窄屏/字号矩阵定稿（R7 修订）**：**布局切换基于实际可用宽，不读 viewport**：`WorkbenchRoot` 用 ResizeObserver 测 `.evo-workbench` 实际 inline-size，`<860` → `data-layout="compact"`（根 `flex-direction:column`；`.evo-nav` 顶栏**换行** `flex-wrap:wrap; overflow:visible`；group/item wrap；item `height:auto; min-height:var(--evo-control-h-md); padding:4px 8px; white-space:normal; overflow-wrap:anywhere`；`.evo-nav-label{min-width:0;overflow-wrap:anywhere}`；spacer 隐藏；help trigger auto height；main 全宽）；`.evo-main` 为 `container-type:inline-size; container-name:evo-main`，`.evo-facts-grid` 桌面 4 列→`@container evo-main (max-width:760px)` 2 列→`(max-width:460px)` 1 列；Skills 单双栏由 `useSplitNarrow(splitRef)`（ResizeObserver，split 实际宽 `<720` → 单栏列表↔详情）；**所有按钮/标签** `.evo-btn/.evo-btn-sm` 统一 `height:auto; min-height:...; max-width:100%; padding:4px 12px; white-space:normal; overflow-wrap:anywhere; text-align:center`（删除后文 `nowrap`，正文长按钮也折行）；`.evo-pill`/`.evo-queue-tab` 同样 auto height+换行；queue tabs/head tabs/summary pills/actions/decision actions/pill row wrap；`.evo-stat-row` **flex-wrap + `--evo-stat-min:calc(140px+delta*8)`**（1440 默认六卡一行；`.is-wide{flex:1.7 1 0; min-width:calc(var(--evo-stat-min)*1.7)}` 保持 Curator/Diagnostics 第三格权重；980 rail/展开侧栏/390 自动换行不溢出）；`.evo-head-actions{flex:0 1 auto;max-width:100%;min-width:0;flex-wrap:wrap}`；lede `overflow-wrap:anywhere`；`.evo-view-pad{min-width:0;overflow-x:hidden}`+子项 min-width 0；`.evo-table-wrap{overflow-x:auto;max-width:100%}` 是唯一允许内部横滚的数据容器；`.evo-sr-only` 标准 visually-hidden 已定义（Switch 内 label 不进可见轨道）。**验收矩阵**：10/14/22px × de/ru × viewport 1440/980/390；另在 980 视口模拟平台 rail（workbench≈924，main≈720）与展开侧栏（workbench≈700 → compact，main≈700）两态，在 390 单栏；对 `.evo-workbench/.evo-main/.evo-nav/.evo-page-head/.evo-head-actions/.evo-page-lede/.evo-view-pad/.evo-stat-row/.evo-stat/.evo-facts-grid/.evo-queue-tabs/.evo-btn/.evo-pill` 断言 `scrollWidth<=clientWidth+1`（`.evo-nav` 不得是内部横滚；仅 `.evo-table-wrap` 与显式代码块可内部滚动且容器自身不溢）；无上下裁切/重叠；截图 1440/980(rail+展开)/390 × 22px de/ru + 最长正文按钮（“Mit aktuellem Inhalt neu vorbereiten” 等）+ Skills 窄屏/宽屏 + Switch 36×20 无可见文字溢出；默认 14/1440 仍目标 204 nav/64 head/6-24-20/六卡一行/Curator wide≈1.7。
- **门禁补账（R5-E）**：`src.shared` 余量 28 行（见 §2.2）；G07 建议**新增**独立 TSX anchor 并保留原 TS object-property-arrow anchor（`EXPECTED_ANCHORS` 24→25，约 +2 行 ≤22 行余量；不改旧不变量）；AST 回归 fixture 放 `audits/.../tools/`；不新增引用 scripts 的 spec（TEST_META=0）；Phase 0 输出 scripts 实际行数/shared 实际行数 + G07 重签证据。

### 12.7 Round 6 缺口/夹具/验证更新

- **R6-05 G07 anchor 迁移**：`verify-mutations.mjs` 的 `domain.skill-doc-bom` anchor 的 `file` 从 `src/shared/frontmatter-block.ts` 改为 **`src/shared/frontmatter-locate.ts`**（`find: "  const text = bom ? content.slice(1) : content"` 行随 `locateFrontmatterBlock` 逐字迁入，find 仍命中、行为不变）；该改动只改现有 anchor 路径字符串，不占 scripts 22 行余量；G07 重签证据包含该 anchor 通过；其余 anchor 不动。
- **R6-06 白话映射全表**：见 §8.8 新增“非默认状态白话映射全表”（`plainNoIssuesReason` 6 类、`plainScanReason` 7 类、`plainReviewWarning` 含 5 类 analyzer、`signalDisplay` 13 信号/机器 token）；英文 raw/detail 仅技术详情；补真实 DTO 单测/截图。
- **R6-07 reduced-motion**：所有 transition/animation 只在 `@media (prefers-reduced-motion: no-preference)` 内声明（含 hover/aria-checked 状态规则）；motion.css 末尾仅 reduce 兜底；design-guard 增加“no-preference 外的 transition/animation 声明（motion.css 兜底除外）即失败”；emulateMedia reduce 实测按钮 hover/开关 checked `transitionDuration=0s`、`animationName=none`；no-preference 下动效存在。
- **R6-08 BOM+truncated**：`mergeBodyTextModel` 的未闭合 frontmatter 防护先剥 `\uFEFF` 再测 `^---(?:\r?\n|$)`；`display` 置空；补 BOM+truncated+未闭合夹具单测；真实 `truncated:true` 若未来启用也不回显 YAML。
- **R6-10 自洽**：§3.3 不变量改为 attachConfigForm/useState/useEffect（无 bump/form effect）；§8.10 删除旧 `run('save', next)`，改 `saveField` 直接 `form.mutate(saveOps(...), latestRevision)` + 字段 busy；定义 `invalidateConfig(row)` 纯映射（always `params`；approval→+approval/merge/curator/overview；merge→+merge/approval/overview；maintenance→+maintenance/health/overview；未知→+overview）；无未定义 helper。
- **R6-01/02/03/04/09**：curator 首装软卡与空运行记录表**同时存在**；Help 窄屏 clamp/翻上/滚动重算；Curator skipped 用静态 `CURATOR_SKIP_KEYS` 整句 key（无 `skippedText`/`curator.run.skipped`）；Cursor refresh **保留旧 pages**（成功原子替换、失败保留旧 rows/nextCursor + refreshFailure，无 pages 才 loading/failure）；Overview 首装六独立 span + “记忆条目”＋六卡 label/hint 固定。

### 12.8 Round 7 缺口/门禁/验收补充（R7）

- **R7-04 G06 `verify-parity.mjs` 迁移（必做，Phase 0/3 门禁）**：当前脚本硬编码旧路径（已只读核对 L596–666）；按新架构更新：
  - **文案 catalog（R10 双路径）**：动态发现 `client/i18n/catalog/*.ts` 与旧 `client/i18n/catalog.*.ts`（二者并存时合并）；加载后对所有导出对象中符合 `{zh,en,…,pt}` 行形状的条目校验 8 语种非空；`catalogsPresent>0` + `C2.locale.ui` implemented；旧树（Phase 0 基线）与新树（Phase 3 后）均通过；不改冻结 id/hash。
  - **E3 文案（双路径）**：`paramCopyText = texts.get('client/i18n/param-copy.ts') ?? texts.get('client/settings/param-copy.ts') ?? ''`（新树走前者、旧树 fallback 后者）；新 `PARAM_COPY` 仍 `export const PARAM_COPY`；`fields: {` 块内 44 项必须**双引号 key** `"<legacy id>": { "zh": "…", "en": "…", … }`，`values` 在 `fields` 之后，满足 verify-parity L628–632；`C2.locale.e3` implemented（旧树/新树均非 pending）。
  - **8→7 卡片（双路径）**：`paramsText = texts.get('client/models/params.ts') ?? texts.get('client/settings/params.ts') ?? ''`；新树 `PARAM_CARDS` 7 行 `row: '…', oldNamespaces: [...]` + 44 个 `f('…')`；旧树 fallback 旧 `params.ts`；`C2.cards.old8to7` implemented（旧树/新树均非 pending）。
  - **Workbench views（双路径 + 精确 AND）**：`srcRoot = layout.srcRoot = packages/evolution/src`；`ctxText = texts.get('client/workbench/ui-state.ts') ?? texts.get('client/context.ts') ?? ''`；新页面 `pageDir = join(srcRoot,'client','workbench','pages')`（不可漏 `client/`）；`const hasSkills = existsSync(join(pageDir,'Skills.tsx')); const hasDetail = existsSync(join(pageDir,'SkillDetail.tsx'))`；`const hasView = (t) => existsSync(join(srcRoot,'client','views',`${t}.ts`)) || viewIds.has(t) && (t === 'skills' ? hasSkills : t === 'skill-detail' ? hasSkills && hasDetail : true) || (t === 'skills' ? viewIds.has('skills') && hasSkills : t === 'skill-detail' ? viewIds.has('skills') && hasSkills && hasDetail : false)`（旧树：旧 views/旧 context 通过；新树：`skills` 需 Skills.tsx、`skill-detail` 需 Skills.tsx AND SkillDetail.tsx，旧 views 删除后仍通过；`history→['skills','skill-detail']` 两项均通过；不得改冻结 id/hash）；`uiSurface` 匹配新 `workbench`；5 个 `C1.ui.workbench.*` implemented。
  - **证据时序（R10-03）**：G06 脚本迁移与验证分两拍：**Phase 0** 更新 `verify-parity.mjs` 双路径后，在**旧树（含旧 client + 新基建尚未起）**实跑 `node packages/scripts/verify-parity.mjs` → 必须 `requirements 360 / pending 0 / violations 0` exit 0，stdout/stderr 归档 Phase 0 证据；**Phase 3** 删除旧 client 后在新树再次实跑 → 必须同样 `360/0/0` exit 0，归档 Phase 3 证据；不以静态推算替代，不出现 pending 窗口。**新增/迁移文件**：`client/i18n/param-copy.ts`、`client/models/params.ts`（分别计入 i18n/models 预测行数，无 runtime 依赖）；冻结 requirement id/hash 表不变。

- **scripts 行数预算（R7–R10-E；22 行余量）**：G06 迁移（动态双路径 catalog + E3/cards/views fallback + `hasView` AND）约 **+10–12 行**；G07 **新增独立 TSX anchor**（保留现有 TS object-arrow anchor 不变量；`EXPECTED_ANCHORS` 24→25 ≈ **+3 行**）：**R9-01 实测校准（TS 6.0.3 + `scanFunctionsAst` 同逻辑）**：anchor 必须是**顶层 JSX 表达式内的长箭头回调**（`export const tsxAnchor = (<button onClick={() => { /* 130 行 const… */ }}>anchor</button>)`；实测旧 `ScriptKind.TS` 计 **0 个函数** → 不触发 FN_OVER_100，TSX 计 **132 行箭头** → 触发；`function BigTsx(){return <…>}` 或顶层内联 JSX 属性旧 TS 仍计 132–136 行，**无判别力，禁止**）；`GATE_ANCHORS` 加 `gate.f2-tsx-fn-over-100`，`mutation: { kind:'add', path:'packages/evolution/src/client/workbench/pages/fn-tsx-mutation.tsx', content:`export const tsxAnchor = (\n  <button type=\"button\" onClick={() => {\n${Array.from({length:130},(_,i)=>`    const a${i} = ${i}`).join('\n')}\n  }}>\n    anchor\n  </button>\n)` }`，`codes:['FN_OVER_100']`；Phase 0 必须分别跑旧 ScriptKind（输出 0 个函数/无 FN_OVER_100）与修后 ScriptKind（132 行箭头/FN_OVER_100）并归档 G07 全绿证据；`domain.skill-doc-bom` 只改 `file` 字符串（0 新增行）。合计预计 **+13–15 行 ≤22 行余量**；Phase 0 实跑输出 `verify-budget --json` scripts 实际行数；若超余量须先优化或显式 DCR（不默认豁免）。`scripts` 上限 8,000 不变。

- **R7-03 记忆/复核首装夹具与验收（DESIGN §7 补充首装图）**：新增派生状态图 `memory-first-run.png`（memory 0 条/0 历史；可选 `memory-user-first-run.png`）、`review-first-run.png`（`lastRun:null`）、`review-zero.png`（已运行 0 findings，带 feedback/quality 空句）；均进 `STATE-FIXTURE-MATRIX.md`/`EXPERIENCE-WALKTHROUGH.md`/COPY-MATRIX（8 语种：memory empty title/hint、user empty title/hint、review never title/hint、review zero title/hint）；测试模型 `empty`/`emptyKind`、CTA 无 prompt、不显示旧技术句；审查首装图（非 22 主图，DESIGN §7 实现验收补充）。
- **R7-05 Curator 首装空表**：首装空运行记录卡**无 `<thead>` 列标题行**（运行编号/结果/时间仅非空显示）；软卡+空表卡并存；截图 `curator-first-run.png` 对照。
- **R7-06/R8 P2 白话补充**：`plainNoIssuesReason` 两处（§8.8 总表 + 本节）统一为**不得直接按 `; ` split**（先 6 类完整正则/固定串全局匹配并消费；④ 含 `; ` 作为整句优先；剩余未知段才通用句）；`plainCuratorResultReason` 覆盖 archived/pending/consolidated/failed 实际 reason（`idle 31d >= 30d`、`nominated for archive by curator review`、`consolidate into …`、`PLAN_INVALID: …`）；结果卡主区只显示 name(+plain)，raw 进技术详情；单测真实 `noIssuesOf`/curator 输出。
- **R7-07 Curator skip 表**：仅真实 gates `paused / interval / active-session / first-run-deferred / already-running` + 未知 generic；不再列非 curator 产生的值；`already-running`/各 gate/未知单测。
- **R7-08 Overview 不可用**：`hasUnknownAttention` → `.evo-banner.warn` 替代条（`overview.attentionUnavailable`）+ 对应 stat `—`+原因 + TechDetails raw；quiet/attention 都不显示时替代条仍显示；不把未知当 0；夹具/测试。
- **R7-09 Approval 控制矩阵**：`approvalPresentation` 完整定义（normal/stale/expired/notApplicable/actions=[]/override；**expired 无 approve/restage/preview**；notApplicable 非过期无 approve 保留 reject/cancel/preview；override stale 不覆盖 expired）；`controls.includes('preview')` 才预览/发 `approvalPreview`；expired 清 `openPreviewId`；目标三行 + notApplicable/过期筛选单测/截图。
- **R7-10 旧口径清理**：字体注释/G-FONT-PREF 改用户列表变量；design-guard ③ 改为“仅 no-preference 内声明 transition/animation + motion reduce 兜底”；§14 风险行同步；全仓 grep 旧 `--dsw-font-family 优先`/“末尾覆盖”口径为 0。
- **R7-01/R7-02**：`.evo-stat-row` flex-wrap + `.is-wide{flex:1.7 1 0}`（Curator/Diagnostics 第三格）；`.is-stacked`/`.evo-stat-link` 统一并由 `StatCard` 组合；Overview 六卡 `evo-stat is-stacked evo-stat-link`；`.evo-sr-only` 标准 visually-hidden 定义；Switch 36×20 内无可见文字溢出断言；1440 六卡/三卡 wide 比例/四卡几何单测。
- **R4-04 R7 定稿**：`data-layout="compact"` 由 WorkbenchRoot ResizeObserver 实测 workbench<860（980 展开侧栏/workbench≈700、390 均触发；不读 viewport）；`.evo-main` 具名容器 `evo-main` 供 facts-grid 2/1 列；Skills 由 `useSplitNarrow(splitRef)`（split<720）单栏；所有 `.evo-btn`（含正文长按钮）`white-space:normal; overflow-wrap:anywhere; height:auto`，无后文 nowrap 覆盖；验收矩阵按 §12.6/R7 定稿执行。

### 12.9 Round 8 修订补充（R8）

- **未关闭 R6-10 §8.10 正文落地**：`saveField(row, field, value: string | boolean)` 完整定义已写入 §8.10（调用时 `runtime.configForms.get(row.id)` 取最新 form；`const snap = form.getSnapshot()`；`const accepted = await form.mutate(saveOps(field, text), snap.revision)`；严格 `accepted !== true` 拒绝；catch reject；finally `setBusyField(null)`；switch 布尔归一 `'true'/'false'`；success notice/清 draft/`invalidateConfig(row)`；字段 busy 互斥）；新增 `saveField/设置写链单测` bullet（resolve true/false/reject/await 前 busy/最新 form/revision/tags 合法）；§12.7 §21 §22 映射同步。
- **未关闭 R7-04 G06**：`hasView` 显式 `VIEW_ALIAS={'skill-detail':'skills'}`，新详情落点 `client/workbench/pages/Skills.tsx`/`SkillDetail.tsx`；`history→['skills','skill-detail']` 经 `viewIds.has('skills')` + 新详情页存在通过；`param-copy.ts` `fields` 使用双引号 key/8 语言满足 L628–632 正则；`params.ts` 7 卡 `row/oldNamespaces` + 44 E3；`ui-state.ts` 供 `WorkbenchViewId`；`verify-parity.mjs` 实跑输出 `requirements 360 / pending 0 / violations 0` 且 exit 0 归档 Phase 0；G06 约 +6–8 行 + G07 新 TSX anchor 约 +3 行 = +9–11 ≤22 scripts 余量；G07 新 anchor `gate.f2-tsx-fn-over-100`（`EXPECTED_ANCHORS` 24→25，保留旧 TS object-arrow anchor）含 mutation path/content 与“旧 TS ScriptKind 不触发 / 修后 TSX 触发 FN_OVER_100”Phase 0 实测。
- **未关闭 R4-04**：`useElementWidth`/`useSplitNarrow` 改 **callback ref**（节点挂载/卸载重观察；返回 `[ref,width]`/`[ref,narrow]`），解决 `ref.current===null` 首帧不观察与空库→有数据晚挂载；Skills `splitRef` 挂数据 ready 时始终渲染的 `.evo-skills-split`（窄屏只隐藏 pane，不卸载 split）；删除最后一个 `@media (max-width:600px)` 布局查询（改 `[data-layout=compact] .evo-head-actions`）；390/980-expanded 单栏+返回按钮+截图；`.evo-stat-link:hover` 改目标浅绿底+accent 边。
- **R8-01 attachConfigForm 漏订阅初始 form / TDZ**：`form` 初始设为 `undefined`（不预置 port.get），首次 `bind()` 对已存在 form 必 `form.subscribe(refresh)`；`cached` 独立读取；hook `onChange` 直接 `setSnapshot(configForms.get(entryId)?.getSnapshot())`，不引用未初始化 `attachment`；测试：初始 form 已存在→快照 revision 变化→通知+新值；attach 内同步变化不 TDZ；seat/form 替换、dispose、hook/真实宿主保存即时更新。
- **R8-02 类型闭合**：§4.2 定义 `QueryHandle<T>`；§4.4 定义 `CommandHandlers<R>`、`CommandsHandle`；§8.5 定义 `ApprovalControl`；`CursorHandle<T>` 增 `retry()/retryMore()`（与 `useQuery`/`useCursorQuery`/`useCommands` 实际返回一致）；Phase 0 overlay `tsc -b` 编译这些片段。
- **R8-03 首帧**：`EMPTY_CURSOR.loading = true`（无缓存首帧=loading，不先闪空态；有缓存用真实快照）；Merge 首次进入/切队列首帧时序测试/截图。
- **P2 收尾**：§8.8 `plainNoIssuesReason` 表改消费式（与 §8.7 一致，不 naive split）；§6.2 tokens 字体注释改用户列表变量优先；`hasUnknownAttention` 显式定义（四个注意项 count===undefined；不含 memoryEntries 等）；G06 冻结 id/hash 不变。

### 12.10 Round 9 修订补充（R9）

- **未关闭 R6-10（§8.10 写链）**：`saveField(rowId: string, field, value)` / `resetField(card, field)` 统一使用 `rowId = card.row`（无 `row.id`；`runtime.configForms.get(rowId)`）；`busyFields` 不可变 Set + `busyRef` 入口 guard、按字段增删（finally 只删当前 key）、`fieldErrors` per-field；错误 helper `saveErrorText` 只主显 `settings.save.stale`/`settings.save.failed`；`invalidateConfig(rowId)` 全部 7 行映射（`curator` 含 `health`）；单测覆盖 resolve true/false/reject、同字段并发、跨字段 busy 互不干扰、最新 form/revision、`resetField`、逐行 tags 合法、真实宿主保存/恢复/健康刷新。
- **未关闭 R7-04（G06）**：`hasView` 使用 `join(srcRoot,'client','workbench','pages',...)`（`srcRoot=packages/evolution/src`，不可漏 `client/`）；`skills` 要求 `viewIds.has('skills') && hasSkills`；`skill-detail` 要求 `viewIds.has('skills') && hasSkills && hasDetail`（AND）；`history→['skills','skill-detail']` 通过；`param-copy.ts`/`params.ts` 路径统一为 `client/i18n/param-copy.ts` + `client/models/params.ts`（§2.2/§8.10/§12.8 一致，无 `workbench/settings/param-*`）；实跑 `verify-parity` 360/0/0 exit 0 归档 Phase 0。
- **未关闭 R4-04（compact 并入 narrow）**：`useWorkbenchCompact()`（Root Provider 的 `WorkbenchLayoutContext`）传入 SkillsPage：`const narrow = compact || splitNarrow`；compact（workbench 实际宽 <860；900 rail≈844、1024 展开≈744、1100 展开≈820、390 均 compact）时只渲染单 pane + 返回按钮；`useSplitNarrow` 仍处理 wide 容器下 split<720；测试矩阵补 900/1024/1100/980(rail+expanded)/1440/390 × 10/14/22 × de/ru；无 viewport 布局查询（`@media max-width` 已删）。
- **未关闭 R8-02（类型闭合）**：`useSplitNarrow` 返回 `readonly [(node: HTMLDivElement | null) => void, boolean]`；hooks 导入补 `makeT`、`attachConfigForm`、`ConfigFormSnapshotLike`、`WorkbenchUiState`、`createContext/useContext`；§8.5 定义 `ApprovalKind`、`ApprovalCardModel`（含 `kindLabelKey: MessageKey` 等字段）；`QueryHandle`/`CursorHandle`/`CommandHandlers`/`CommandsHandle`/`ApprovalControl` 已在 §4.2/§4.3/§4.4/§8.5 定义；Phase 0 overlay `tsc -b` 实跑并归档。
- **R9-01（G07 判别锚点）**：`gate.f2-tsx-fn-over-100` 改为**顶层 JSX 表达式内 130 行箭头回调**（`export const tsxAnchor = (<button onClick={() => { …130 行… }}>anchor</button>)`；TS 6.0.3 + `scanFunctionsAst` 同逻辑实测：旧 `ScriptKind.TS` 计 0 个函数 → 无 FN_OVER_100；TSX 计 132 行箭头 → FN_OVER_100；`function BigTsx(){return <…>}` 与顶层内联 JSX 属性无判别力，禁止）；`EXPECTED_ANCHORS` 24→25，保留旧 TS object-arrow anchor；Phase 0 旧/新脚本双跑证据 + G07 全绿。
- **R9-02（维护状态归属）**：`noIssues===true`（clean，无 failed/over/无 reason）只显示 pill ok“这次没有发现问题。”，**不读取/不渲染 `noIssuesReason`/不调用映射**；`noIssues===false` 的 over/failed 分支各自显示，`failed.length===0 && over===0` 的**不完整分支**显示 `.evo-banner.warn`“这次检查没有完成。”+ `plainNoIssuesReason(report.noIssuesReason ?? '',t)`（六类消费式映射，④ 整句优先；无 reason→“部分检查未完成。”）；真实 `noIssuesOf` clean/仅 bounded/unreadable+over+failed 组合单测。
- **R9-03（CSS 注释）**：compact 规则内 `//` 改 `/* … */`（CSS 样例无 `//`）；design-guard/样例解析验证。
- **R9-04（目标 stat 样式）**：新增 token `--evo-stat-hover-bg: #fcfdfc`（暗色 rgba(255,255,255,.04)）；`.evo-stat-link:hover { border-color: var(--evo-accent-line); background: var(--evo-stat-hover-bg); }`（对齐目标 `border-color: var(--accent-line); background:#fcfdfc`）；`.evo-stat.is-stacked .evo-stat-hint { min-height: calc(2*1.45em); text-wrap: balance; overflow-wrap: normal; word-break: normal; }`，窄容器 `@container evo-main (max-width:760px)` 下 `overflow-wrap:anywhere` 防溢出；均入 §12.9/§23。
- **R9-05（merge 人类 summary）**：`parseApprovalMergeRow` 增 `humanSummary`：`merge into T` + 非机器 summary → 保留 humanSummary 主区可见、从「…」提取 sources（「发布核查清单」→标题“合并「发布核查清单」到 r20-demo”）；无「」→ generic 标题+人类摘要；机器摘要仍省略/进技术详情；三态夹具+单测与 approval-kinds 对照。
- **记录/门禁**：`verify-budget` scripts 预算见 §12.8/§12.11 最新（R10 双路径 G06 +10–12 + G07 +3 = +13–15 ≤22）；§2.2 同步；DCR/Phase 0 实跑行数；G06/G07 证据归档。

### 12.11 Round 10 修订补充（R10）

- **未关闭 R6-10（并发 revision）**：`saveField`/`resetField` **不读/不传显式 expectedRevision**：`await form.mutate(saveOps(field,text))`、`await form.mutate([unsetOp(field)])`；平台 `config-form.ts` 取 `expectedRevision ?? pendingRevision ?? 当前快照 revision`，同卡片不同字段并发由平台队列串行（R→R+1→R+2），不再因显式旧 R 被 `SettingsConflictError` 拒绝；外部真实冲突仍返回 false→`settings.save.stale`；`busyRef` 仅按 field.key 做同字段入口 guard；测试含 revision-fenced fake（显式旧 R 会失败的反证）与真实宿主“首条未返回时连续操作同卡两个字段/开关”均成功无 stale。
- **R10-01 draft/error helper**：`drafts: Readonly<Record<string,string>>` 按 `field.key` 存/清（非页面单份 draft；A 保存不清 B 草稿；成功/恢复默认清当前字段）；`saveErrorText(t, raw?)` 定义并实际被 catch 调用（raw 仅 console，不主显）；`settings.save.stale`/`failed` 两 key；无未用局部 helper。
- **未关闭 R9-02（维护部分原因）**：独立谓词 `hasPartialReason = failed.length > 0 || reportFacts.health.scan.truncated === true`（与 over 独立；纯 over 完整扫描不显示 incomplete）；`parseNoIssuesClauses` 消费式解析 6 类（④ 整句优先；不 naive split）；`plainNoIssuesReason` 全量映射、`plainPartialNoIssuesReason` 只输出部分类；`hasPartialReason` 时始终 `.evo-banner.warn`“这次检查没有完成。”+ partial 白话，over/failed 分支各显；真实 `noIssuesOf` clean/bounded only/bounded+over/unreadable+bounded/over only/unreadable+over+failed 六态单测，④ 不拆。
- **R10-02 InstallScopeHost**：`InstallScopeRow` 直接自 `workbench/settings/InstallScopeRow.tsx` import（不经 SettingsPage re-export）；`createElement(InstallScopeRow, props.subject === undefined ? {} : { subject: props.subject })` 条件展开满足 `exactOptionalPropertyTypes`；overlay `tsc -b` 覆盖。
- **R10-03 Phase 0/G06 证据时序**：G06 更新为旧/新**双路径**（catalog 动态新旧、param-copy/params/ui-state 新优先旧 fallback、hasView 旧 views 兼容 + 新 pages AND）；Phase 0 在旧树更新脚本后实跑 `verify-parity` 360/0/0 exit 0 归档；Phase 3 删旧树后新树再实跑 360/0/0 归档；无 pending 窗口；scripts G06 +10–12 + G07 +3 = +13–15 ≤22 行。
- **R10-04 窄屏返回焦点**：`rowRefs` Map + `backFocusRef` + `useLayoutEffect` 返回后聚焦原选中行（回退搜索框/列表标题），只聚焦一次不抢后续 Tab；390/980-expanded walkthrough 断言 activeElement/Tab 续接；宽屏无返回不触发。

### 12.12 Round 11 修订补充（R11）

- **R11-01 类型闭合**：`withRuntime` 改 `createElement(RuntimeProvider, { runtime, children: node })`（第三参数不补必填 children props）；`WorkbenchRoot` 的 `badges: Partial<Record<WorkbenchViewId, number>>`（`badges[item.view]` 合法）；`ApprovalCardModel`/`ApprovalKind`/`QueryHandle`/`CursorHandle` 等已定义；`InstallScopeHost` 条件展开；Phase 0 overlay `tsc -b` 覆盖 `RuntimeProvider/withRuntime/WorkbenchRoot/SettingsHost/InstallScopeHost` 并归档零错误。
- **R11-02 QueryClient `stale` 清除**：`start(entry, mode)` **进入即 `entry.stale=false`**（覆盖 invalidate/refresh/retry/首次加载；成功/失败均保持 false；失败无 data → failed 缓存 re-retain 不自动重试）；新测试：`invalidate→成功→release→re-retain` 不二次 load、`invalidate→失败→release→re-retain` 不自动 load（仍 failed，需 retry/refresh）、`refresh→release→re-retain` 不 load；保留 `release` 后缓存命中与 LRU 语义。
- **R11-03 Skills wide+splitNarrow 单栏几何**：`.evo-skills-split` 输出 `data-narrow={narrow ? 'true' : 'false'}`；CSS `.evo-skills-split[data-narrow="true"]`（column）、`.evo-skills-aside`/`.evo-skills-detail` 全宽、aside 去 280 固定宽与右边线（不依赖 `data-layout=compact`）；`narrow=compact||splitNarrow`：wide+splitNarrow（workbench 860–923 / main 656–719；含 1140–1204 expanded、980 rail 边界）时仅单 pane 全宽、无 400px 空白/无叠排；测试矩阵加 workbench 860/880/900/924、main 656/676/696/720、1140–1204 expanded、980 rail；断言 narrow 时 `aside.width===main.width`（或 detail 全宽）、`.evo-skills-split` 无横向溢出、截图。
- **R11-04 审批术语/技术详情**：所有审批卡 `TechDetails` 可见 `<summary>` = `approval.tech.title` **“变更说明”**；技能人类摘要行主区=首选子句、techText=完整人类摘要（不重复 raw/摘要原文）；merge 人类摘要主区=原文、tech 仅中性“计划原文”；机器/系统 action/memory/other 技术详情内用中性 `approval.tech.planField`（计划原文）/`approval.tech.summaryField`（摘要原文）；**删除“原始摘要/原始计划”作为可见 label**（§9 术语表保留“不用原始摘要/模型原始摘要”的约束）；`approval.tech.title` 入 §9.1/COPY-MATRIX/8 语种；测试断言可见标题与正文不出现“原始摘要”。
- **R11-05 Diagnostics 摘要口径**：运行检查 `summary` 通过/警告/失败/未知**取自派生六行 `rows[].status` 计数**（不直接统计 runtime 原始 fact status）；`diagnostics` entries>0 → 行 warn 且摘要警告+1（即使 runtime.diagnostics.status 恒 ok）；0 条 → 5/0/0/1（通过/警告/失败/未知）；>0 条单测/夹具/截图；`buildRunChecks` 先派生行后计数。
- **R11-06 禁用态对比度口径**：WCAG 1.4.3/1.4.11 的 inactive UI components 豁免：`:disabled`/禁用态控件（`--evo-disabled-ink` 对 `--evo-disabled-bg` ≈1.98:1）排除出 4.5:1/3:1 断言，保留目标禁用外观；非禁用默认/hover/pressed/pill/badge 仍按 ≥4.5/≥3 测试；禁用以 `disabled`/`aria-disabled` 语义表达、不得只靠颜色区分；contrast 测试注释写明豁免。
- **R11-07 窄屏选行→详情焦点**：`SkillsPage` `detailFocusSeq` + `onSelectRow(name)`：窄屏点击/键盘 Enter/Space 选中行后 `setDetailFocusSeq(s=>s+1)`；`SkillDetail` 收 `focusSeq={narrow ? detailFocusSeq : 0}`，`useLayoutEffect` 在 `narrow && focusSeq>0` 时聚焦详情 `h2`（或返回按钮回退），只执行一次不抢后续 Tab；宽屏焦点保持行上；`openSkill` 壳仍走 `focusRequest('skillDetail')`；测试 390/980-expanded activeElement=详情标题/返回按钮、Tab 续接详情内、返回按 R10-04 回原行；宽屏不触发。

### 12.13 Round 12 修订补充（R12）

- **未关闭 R11-01（类型）**：`badges` 改条件赋值（`const badges: Partial<Record<WorkbenchViewId, number>> = {}; if (counts.pending !== undefined && counts.pending > 0) badges.approval = counts.pending; if (counts.merge !== undefined && counts.merge > 0) badges.merge = counts.merge`），不向 Partial 写 `undefined`（修 TS2375/TS7053）；hooks import 补 **`useRuntime`**（`from './runtime.tsx'`），覆盖 `useQuery/useCursorQuery/useUi/useCommands/useConfigForm` 五处调用；`withRuntime` 已用 `{ runtime, children: node }`；`InstallScopeHost` 条件展开；Phase 0 overlay `tsc -b`（strict+noUncheckedIndexedAccess+exactOptionalPropertyTypes+noUnusedLocals/Parameters）必须覆盖 `index.ts/RuntimeProvider/withRuntime/hooks.tsx/WorkbenchRoot/SettingsHost/InstallScopeHost/Button/Approval 模型/PageFrame` 并归档**零错误输出**（不以静态声称替代）。
- **R13-01/R13-02 类型闭合补充**：`ConfigFormSnapshotLike` 改从 `platform/context.ts` 导入（hooks.tsx）；`platform/seats.ts` 删除未使用 `SlotsSeat` 导入（noUnusedLocals TS6196）；Phase 1 退出 overlay `tsc -b` 必须对**整个 `src` 树**运行（不是只编译枚举片段），以真实 overlay tsconfig 选项（strict/noUncheckedIndexedAccess/exactOptionalPropertyTypes/noUnusedLocals/noUnusedParameters/jsx react-jsx）归档零错误输出；若再发现未用导入/缺失导出同批修。
- **R12-01 Button 类型**：`ButtonProps` 补 `readonly type?: 'button' | 'submit' | 'reset'`（`Omit<ButtonHTMLAttributes,'type'>` 后必须补回；`Button` 解构 `type` 不再 TS2339）；全站默认 `type="button"`；纳入同一轮 overlay `tsc -b`。
- **R12-02 merge 标题**：`approval.kind.mergeTitle` 定为**“合并「{sources}」到 {target}”**（目标名不加「」；与 mockup L403“合并「发布核查清单」到 r20-demo”一致）；generic 为“合并到 {target}”；§8.5 示例/§9.1/§12.10/§24 同步。
- **R12-03 系统 action techText**：技能分支 `techText = humanSummary ? rawSummary : rawFields.join('\n')`（archive/restore/undo 等 systemAction 即使 rawSummary 是非机器句，也保留中性“计划原文：/摘要原文：”两行；只有 humanSummary 可展示为主区正文摘要）；补“system action × 人类/非机器摘要”“system action × 机器摘要”“human summary”三态单测。
- **R12-04 焦点自洽**：`SkillsPage` 只保留单一本地计数器 `detailFocusSeq` + `bumpDetailFocus`；`onSelectRow` 窄屏 bump；shell `focusRequest`（target skillDetail/view skills）由 `handledShellSeqRef` 判重 → 窄屏 bump → `clearFocus(seq)`；`SkillDetail` 仅收单一 `focusSeq={narrow ? detailFocusSeq : 0}`，`useLayoutEffect` 在 `narrow && focusSeq>0 && focusSeq!==lastFocusedRef.current` 聚焦 h2（回退返回按钮）、写 ref 只执行一次；删除 `focusDetail`/`onFocusSettled` 旧 prop；L1677 行点击改 `onSelectRow`；宽屏行焦点保留、不触发详情聚焦；390/980-expanded 点击+Tab/Enter/Space、返回 R10-04、壳 `openSkill` 窄屏聚焦测试；宽屏 activeElement 仍行。
- **R12-05 对比度历史口径**：R3-10 行（§12.4/§21/§24 等）统一改“非禁用 default/hover/pressed + pill/badge；`:disabled` 按 WCAG inactive 豁免不入 4.5/3 断言”；§11.1 增 `contrast.test.ts` 行（纯 token、无 DOM；禁用豁免注释；非禁用组合不达标即调 token）。
- **R12-06 分层/预算归属**：`PageFrame` 归 **`workbench/PageFrame.tsx`**（§2.2 workbench 行加入；`ui/` 行移除 ViewFrame/PageFrame，`ui/` 只 import react/本地样式/纯格式化类型、不 import workbench/runtime）；§7.2 标题/说明同步；总预算 9,650 不变（行列归属调整）；`ui/` 不反向 import workbench。

### 12.14 Round 13 修订补充（R13）

- **R13-01 `ConfigFormSnapshotLike` 导入归属**：`workbench/hooks.tsx` 改为 `import type { ConfigFormSnapshotLike } from '../platform/context.ts'`（该类型声明在 context.ts，config-forms.ts 不 re-export）；`platform/config-forms.ts` 仅 `import type { ConfigFormSnapshotLike } from './context.ts'`（可按需 re-export `export type { ConfigFormSnapshotLike } from './context.ts'`，但 hooks 不依赖之）；§3.3 类型归属注记已加；消除 TS2459/TS2305。
- **R13-02 `platform/seats.ts` 未使用 `SlotsSeat`**：导入改为 `import type { ClientContext, LocaleSeat } from './context.ts'`；消除 noUnusedLocals TS6196；`SlotsSeat` 仍由 `context.ts` 供 `slots` seat 使用。
- **全 src overlay `tsc -b` 证据**：**Phase 1 退出（新骨架/页面建成后）**必须对**整个 `src` 树**（不只枚举片段；含 core/platform/workbench/ui/pages/models）用真实 overlay 选项（TS 6.0.3 + @types/react 19.3.2；strict/noUncheckedIndexedAccess/exactOptionalPropertyTypes/noUnusedLocals/noUnusedParameters/jsx react-jsx/lib）运行并归档零错误输出；**Phase 2/3 每次退出门禁重跑整树 `tsc -b`**；Phase 0 仅做 TSX spike 与旧树基线 tsc（新 src 尚未存在，不要求 Phase 0 对新树出零错误证据）；若再出现未用导入/缺失导出同批修复，不以“片段编译”代替。
- **未关闭 R12-04 文档收尾**：§5.3 L1184 的 `focusDetail`/`onFocusSettled` 旧接线改为单一 `focusSeq` + `handledShellSeqRef`/`clearFocus` 规则；§8.2 SkillDetail 正文的“`focusDetail` 时 layout effect…后清请求”改为 `narrow && focusSeq>0 && focusSeq!==lastFocusedRef.current` 聚焦 h2/返回按钮并写 ref（不直接清 shell 请求，由 SkillsPage effect 清）；`onFocusSettled` 仅保留给 `PageFrame`；全稿旧 `focusDetail={focusRequest...}`/“后清请求”grep 为 0。

### 12.15 Round 14 修订补充（R14）

- **R14-01 `core/commands.ts` TS1024**：`CommandDef.run` 去掉接口方法上的 `readonly`：`run(api: ClientApi, params: P): Promise<Result<R>>`（如需只读用属性 `readonly run: (…) => Promise<Result<R>>`；现取方法签名）；完整可编译面（36 文件，含 core/commands.ts）以 overlay 真实选项复编 exit 0；Phase 1 退出整棵 `src` overlay `tsc -b` 覆盖 core/commands.ts 等全部 core 文件并归档零错误。
- **R14-02 代码围栏/占位清理**：`hooks.tsx` 续段（useMediaQuery/useElementWidth/useSplitNarrow/WorkbenchLayoutContext/useWorkbenchCompact）补 ` ```tsx ` 围栏（L1077 起，闭合在 L1096）并移出正文；删除 §5.2 重复的 `useConfigForm` 占位定义（改注释指向 §3.3 真实现，避免 TS2323/TS2393）；`createUiStore` 给出完整浅合并实现（值未变不通知；listeners 快照遍历）；`firstClause` 给出完整实现（首个 `[，。；;,\n]` 前子句、去尾标点）；代码块复制即可编译。
- **R14-03 `config-forms.ts` 导入注记**：§3.3 注记改为从 `./context.ts` 导入 `ClientContext, ConfigFormLike, ConfigFormsSeat, ConfigFormSnapshotLike` 四个类型（可选 `export type { ConfigFormSnapshotLike } from './context.ts'`）；代码块顶部加 import 注记；hooks 仍直接从 context 导入 `ConfigFormSnapshotLike`；不再出现“只 import ConfigFormSnapshotLike”的误导。
- **R14-04 全 src overlay `tsc` 证据时序**：整棵 `src` overlay `tsc -b` 零错误输出归档移到 **Phase 1 退出**（新骨架建成后）；Phase 2/3 每次退出门禁重跑；Phase 0 仅 TSX spike + 旧树基线 tsc（不要求对新树出证据）；§12.13/§12.14/§13.2 Phase 1 退出标准同步。
- **R14-05 ErrorBoundary/ViewBoundary 分层**：`ui/ErrorBoundary.tsx` 通用 React class（无 workbench 依赖）；`workbench/ViewBoundary.tsx` 包装（ErrorBoundary + view key/runtime reset）；§2.2 ui 行保留 ErrorBoundary、workbench 行改列 `ViewBoundary.tsx`（不重复计行）；§5.3/§7.1 命名对齐。

## 13. 旧代码删除、构建/门禁/发布步骤












### 13.1 删除/替换清单（按最终树执行；旧文件以当前 0.73.0 为准）

- 删除：旧 `src/client/styles.ts`（→ `styles/*.css.ts`+`styles/index.ts`）；旧 `ui/primitives.ts`/`ui/hooks.ts`（→ `ui/primitives/*` + `workbench/hooks.tsx`，原文件删除）；旧 `views/*.ts` 全部 12 文件（→ `workbench/pages/*.tsx` + `workbench/settings/*`）；旧 `shell.ts`（→ `workbench/WorkbenchRoot.tsx`）；旧 `i18n/catalog.legacy.ts` 及被替换 `catalog.*`（→ `i18n/catalog/<domain>.ts`，旧文件删除）；旧 `store.ts`（→ `core/query.ts`/`cursor.ts`）；旧 `adapters.ts`/`adapters-pages.ts`（→ `models/*`）；旧 `api.ts`/`transport.ts`/`transport-browser.ts`/`errors.ts`/`format.ts`/`landing.ts`/`approval-state.ts`/`view-feedback.ts`/`localize-server.ts`/`settings/params.ts`/`settings/param-copy.ts`/`context.ts` 等全部按新模块重写；旧文件替换后删除，不允许两份并存。
- 旧测试：删除 `ui-baseline.test.ts`、`ui-redesign.test.ts`、`ui-restoration.test.ts`；其余 `tests/client/*` 按新模块迁移/重写有效用例（transport/settings/adapters/i18n/core/errors/format/store/presentation 等；不保留旧实现测试测旧代码），`ui-baseline` hash 不再存在；非 client 的 domain/rows/platform 测试不动；新测试只 import 纯 `.ts`（不 import `.tsx`/react）。
- 旧 guard/freeze：`packages/scripts/freeze/ledgers.json` 按 0.74.0 最终树重基线（旧 client 删除/新 `.tsx`/`.css.ts` 加入；scope 覆盖 `src/client/**/*.{ts,tsx}` + `shared/authoring-limits.ts` + 原 shared/locale 等；allowedPaths/Assets 空）；`FAMILY_VERSION='0.74.0'` **手动改源码常量**（旧 `views/settings.ts` 位置迁到新 settings 常量；prepare-release 只重写 scope 文本，不改源码常量，P2-01）；settings 测试/`contract.test.ts` 更新；`verify-budget` ext 无需改（`.tsx`/`.css.ts` 已计），但 **必须修 TSX AST 扫描（R3-01：`scanFunctionsAst` 按扩展名 `ScriptKind.TSX/TS`；G07 anchors/测试；新增 JSX 超长函数回归样例）**
；若 DCR-REQ-01 获批，仅把 `LIMITS.src.client` 常量 7,500→10,000（同文件同量级行数；G06 迁移/G07 新 anchor 另用既有 22 行余量（预计 +6–8 行，见 §12.8），scripts 上限 8,000 不变，超则另批 DCR）并同步 G01 文档/预算测试/G07 mutation anchors 后重签；`verify-generated`/locale 若 meta 不变无需改；`verify-platform-contract` G05 保持：**manifest `dsh.client.inject` 5 包 = CLIENT_INJECT 原样**，入口 `name/inject/apply` 保持，无新平台依赖/import；旧引用 `git grep` 清零；当前状态 docs 同步（历史 audit 不改）。
- Release 基础设施：`platform-line.json` 保持 rc.4；`packages/scripts/_lib/release-common.mjs` 的 `RELEASE_VERSION='0.74.0'`、`FALLBACK_ENGINES` 不变；三包/根 `version=0.74.0`、engines 保持 rc.4/Node；`FAMILY_VERSION='0.74.0'`（源码手改）；`expiry-registry.json targetVersion='0.74.0'` 且 **`migrate-v1-e2.expires` 续期到 `0.75.0`**、更新 note/状态文档/runbook/相关测试（G04 通过证据保留；G-EXPIRY-074 确定执行）；`verify-*` 默认 tag `v0.74.0`；mockup 版本行 0.74.0；README/verification/runbook/evidence 0.74.0；目标稿更新/重拍 settings 3 图。bundle 按 raw 673.57 kB + gzip 183.48 kB 双硬门核对（§10）；DCR-REQ-01（预算）与 bundle 超线 DCR（若预测超）必须在 Phase 0 获批并记录在状态文档/发布证据。
- 发布顺序（实现完成且验收通过后）：overlay 构建（ci-overlay + release.yml 的 pnpm 安装步骤）→ build-lib/pack（`prepare-release --scope @lmzhen --version 0.74.0`）→ 全量测试+G01–G08（G05 live anchors）→ 本地/公共 tarball fresh profile 真机（all/host）→ freeze 重基线 → commit/tag `v0.74.0` → GitHub Actions build/批准 npm-publish → 验证 npm latest/三包哈希/attestations → 公共 npm fresh profile rc.4 真机（seeded/empty、截图、walkthrough、多模态评审）→ 文档/证据回填 commit（tag 不移动）。0.73.0 tag/包不动；保留回退。

### 13.2 实现切片、交付物与关闭标准（避免双 UI）

1. **Phase 0 证据、决策与门禁前置（不改产品 UI）**：
   - 产出 `ACCEPTANCE-RUBRIC.md`、`OWNERSHIP-MAP.md`、`STATE-FIXTURE-MATRIX.md`、`STATE-PARITY-MATRIX.md`（0.73.0 全状态/行为→新组件/交互/测试/walkthrough/评审证据；禁止“沿用”结项）、`COPY-MATRIX.md`（目标中文→key→8 语种→位置→最长检查）、`DESIGN-TRANSLATION.md`（目标 selector/几何/令牌→新 `evo-*`/token 逐项映射）、`GREENFIELD-ARCH.md` + `REFACTOR-PLAN.md`（模块/依赖/预算/删除路线）、`DATA-STATE-DESIGN.md`（Query/Cursor/UI state/落地矩阵）、`EXPERIENCE-WALKTHROUGH.md`（关键用户路径/键盘路径）、`PERF-BASELINE.md`（0.73.0 基线数字/脚本/环境；双 bundle 指标）。
   - 夹具/平台壳/测量/TSX 构建/CSS 预算 spike；更新 mockup `版本 0.74.0` 并重拍 settings 3 图；提交并获批 **DCR-REQ-01（client 预算 7,500→10,000）**；若 bundle raw/gzip 预测超基线，先优化并提交显式 DCR 获批（否则不得进入 Phase 2）；续期 `migrate-v1-e2` expires→0.75.0 并预跑 G04 通过；关闭/书面确认 §12.2 + §12.3 + §12.4 + §12.5 + §12.6 + §12.7 + §12.8 + §12.9 + §12.10 + §12.11 + §12.12 + §12.13 + §12.14 + §12.15 全部缺口








（含 G-CHAT-PORT/G-SKILLS-SPLIT/G-DISPLAY-BODY/G-CONFIGFORM-RACE/G-RESPONSIVE-22/G-PLAIN-STATES/G-SHARED-BUDGET 等）
（含 G-MERGE-BODY-DISPLAY/G-HEALTH-TRUNCATED/G-G05-PATH/G-EXPIRED-RESET/G-FONT-HEAD/G-FONT-STACK/G-AUTHORING-CONST/G-G07-ANCHOR/G-MEMORY-PARSER/G-GRAPHEME 等）
（G-APPROVAL owner 确认、G-APPROVAL-COUNT 二选一、G-MERGE-SUMMARY、G-REVIEW-RUNNING owner 确认、G-DIAG-208 值记录等）；确认 G-HEALTH-SIGNALS/G-HEALTH-UNCALIBRATED/G-MAINT-FACTS/G-COMMAND-OUTCOME/G-FN-AST/G-MAINT-TIMEPOINT 关闭；按 §12.1c/§12.4 落夹具断言。**退出标准**：以上交付物齐全、DCR/缺口已签、TSX spike 通过、TSX AST 门禁修复实跑通过（`verify-budget --json` 输出 `ge80`/`ge200`/`apply`/`max` 与 AST 回归样例）；**G06 双路径脚本迁移完成并在旧树实跑 `verify-parity` 360/0/0 exit 0 归档（R10-03）**；G07 新 TSX anchor 旧/新 ScriptKind 双跑证据；未签不进入 Phase 2。

2. **Phase 1 新基建**：`styles/*`（tokens/base/shell/primitives/pages/settings/motion，motion 最后）、`ui/*`、`core/*`（纯 Query/Cursor/Commands/API/Errors/Format/Diff/Landing/queries）、`platform/*`（纯端口）、`workbench/ui-state/runtime/hooks.tsx/WorkbenchRoot` + `i18n` 骨架；纯模块单测；构建 TSX/CSS 实测；用 Overview 静态数据在真实宿主对比目标图校准视觉（token/字阶/间距/圆角/深浅色/焦点/用户字号字体）。**退出标准**：core/platform/tests 无 React 依赖；**整棵 `src` overlay `tsc -b` 零错误输出归档（R14-04；覆盖 index/RuntimeProvider/hooks/WorkbenchRoot/PageFrame/Button/Approval/core 等全部新代码，含 commands.ts 的 TS1024 修复后复跑）**；client build 通过；视觉 token 对齐；G01/bundle 预测复核。
3. **Phase 2 新页面**：按 Overview→Skills/Detail→Memory→Review→Approval→Merge→Curator→Maintenance→Health→Diagnostics→Settings 顺序；每页完成真实夹具截图+目标对照+单测+walkthrough 片段；同步关闭 `STATE-PARITY-MATRIX`/`COPY-MATRIX` 对应行；旧 views 不再新增功能；新页面在新模块开发。
4. **Phase 3 切换、删除与验收**：`index.ts` 切新 Workbench/Settings；删除全部旧 client/旧测试/旧文案（§13.1）；`git grep` 清零；全量测试/新 design-guard/freeze 重基线；真实 22 图状态 + §12.1b §7 状态 + 派生（暗色/窄屏/8 语种/用户字号字体/reduced-motion）截图与 walkthrough（含 configForms 晚绑定、焦点交接、错误注入）；多模态/独立子智能体评审（美学/体验/键盘无障碍性能）多轮，修复至 0 P0/P1 + 新 reviewer 复验 PASS；性能对比达标（raw/gzip 双指标+可感路径）；信息 parity/COPY-MATRIX 全关闭；**删除旧 client 后在新树再次实跑 `verify-parity` 360/0/0 exit 0 并列 Phase 3 证据（R10-03）**。**退出标准**：所有矩阵/评审/性能/门禁通过，无旧实现残留。
5. **Phase 4 发布验收**：freeze/门禁/0.74.0 打包/CI/tag/npm-publish（批准）；公共 npm fresh profile rc.4 真机（all/host，seeded/empty、截图、walkthrough、多模态复验）；证据归档（`evidence/0.74.0-*.json`、`audits/0.74.0*/RELEASE-EVIDENCE.md`）；文档回填。**退出标准**：npm latest=0.74.0、fresh profile 验收通过、证据/回执落盘。

### 13.3 Round 2/3 门禁/验收补充

- **R3-01 verify-budget TSX AST**：修改 `scanFunctionsAst` 按扩展名 `ScriptKind.TSX/TS`；G07 anchors/测试与 AST 回归样例；DCR-REQ-01 记录并重签；scripts 22 行余量内（改现有行；复用/改造现有 gate.f2-fn-over-100 anchor 或新增并计入 22 行余量（AST fixture 放 audits/.../tools；不新增触发 TEST_META=0 的 spec））；G06 `verify-parity` 迁移与 scripts 行数计入 22 行余量（见 §12.8）；Phase 0 用修后脚本重跑真实 ge80/ge200/apply/max + `verify-parity` exit 0。


- **DCR-REQ-01 与 G01 函数门禁**：Phase 0 批准记录必须同时写明 LOC 上限（10,000）与函数门禁（`max=100/apply<200/ge200=0/全仓 ge80≤30`；新 client ≥80 函数 ≤10 自设目标，目标 ≤8）；用新骨架实跑 `verify-budget --json` 验证 `ge80`/`ge200`/`apply`/`max` 并归档输出；若实测新 client ≥80 函数 >10 先拆函数，仍不可行才提交 ge80 30→38 的追加申请（用户书面批准），不在实现中临时放宽。
- **bundle**：Phase 0 同口径实测 raw/gzip，任何一项超 0.73.0 基线先优化再显式 DCR；验收证据含 raw+gzip+同环境基线数字。
- **夹具/单测**：按 §12.1c 增补夹具与单测（operationCount、umbrella、reportFacts≠currentFacts、references-sprawl、review skillsList、设置非 live overridden、设置→诊断焦点、maintenance/curator/merge 业务结果与 handler 抛错、quiet aging、根字号/用户字号 token）；全部列入 `STATE-FIXTURE-MATRIX.md` / `EXPERIENCE-WALKTHROUGH.md` / `STATE-PARITY-MATRIX.md`。
- **实现验收**：Phase 3 多模态/独立子智能体评审仍需独立复评；方案最终评审 PASS（当前 Round 15）后才进入实现。


## 14. 风险登记与缓解（Round 1 更新）


| 风险 | 影响 | 缓解/触发条件 |
|---|---|---|
| 目标稿与真实平台壳/字体/圆角/滚动条/用户设置微差 | 美学评审争议 | Phase 0 真实宿主重拍对照；平台自有区域不纳入插件像素；全局外观微差记录并评审；必要时局部干净覆盖；不全局对抗；用户字体/字号按 §6.2 跟随并实测 |
| 状态夹具/DTO 缺口（G-APPROVAL memory 具体句、G-REVIEW-RUNNING、G-DIAG-208 等） | 目标图无法逐字复现/验收阻塞 | Phase 0 真实 seed/操作/固定时钟优先；能真实产生就产生；不能则按缺口表由设计 owner 书面确认接受图差或另立后端变更；不造假；未签不进入 Phase 2 |
| DCR-REQ-01 未获批（client 预算 7,500；预测 9,650） | 无法按可读分层实现全部目标/状态；G01 红 | Phase 0 先申请 DCR（上限 10,000）待用户/门禁 owner 书面批准；未批不进入 Phase 2；备选压缩仅注释/空行/纯映射（≤400–600 行），不删信息/动作/无障碍/测试；不把 CSS 移出 G01；拒绝则回到用户范围/质量取舍 |
| bundle raw/gzip 任一超 0.73.0 基线（673.57/183.48） | 性能硬基线失败 | Phase 0 同口径预测；先优化可压缩点；仍超则显式 DCR 由用户批准，不默认放行 raw；不删信息/视觉/无障碍；不新增依赖 |
| TSX/DOM 类型/声明发射或 overlay tsconfig 不保留 compilerOptions | 构建/测试阻塞 | §2.1 完整 `jsx`+`lib` 配置；overlay `@types/react`；Phase 0 实跑 `tsc -b`+tsdown+声明；ci-overlay 若丢选项则修并 G07 重签；失败回退 `createElement`（同设计）；Node 单测仅纯 `.ts` |
| hooks/core 分层回潮或 configForms 晚绑定失败 | 设置/审批/合并状态错/单测不可跑 | 静态守卫禁 core/platform import react；hooks 全在 `workbench/hooks.tsx`；`useConfigForm` 无条件订阅 seat（§3.3）；Node 只测纯端口；walkthrough 专测晚绑定/替换/编辑 |
| 新 Query/Cursor/Commands 状态机 bug（竞态/失效漏/内存） | 数据错误/体验回退 | 先写 §4 单测（deferred/abort/generation/invalidate/deferred refresh no-op/卸载/可见性）；纯逻辑独立 React；walkthrough 覆盖关键动作；`merge.rows` 参数 `expired` 单测 |
| 焦点交接/键盘/reduced-motion/用户字号/字体/暗色/8 语种/窄屏 | 无障碍/体验/审美失败 | §5.3/§7.2 focusRequest+seq 清请求；§6.3 过渡/动画只在 no-preference 内声明 + reduce 兜底 + design-guard；§6.2 字体/字号 token；§11 静态守卫+浏览器 emulateMedia/activeElement/派生截图+多模态评审 |
| 性能回退（移除旧保活后重取/过度渲染/CSS/字体变化） | 用户可感/基线失败 | §10 基线测量；缓存/共享 query、只挂当前页、按需查询、分页；派生状态性能也记录；超限按让步顺序；不牺牲信息/动作/无障碍/对比度 |
| 旧行为/信息回退（§7 未画状态、failed/noIssuesReason、review 空句、memory 首装等） | 0.73.0 硬基线违约 | §8 逐页修复+§12.1b 状态表+`STATE-PARITY-MATRIX`/`COPY-MATRIX`；真实夹具/单测/walkthrough；独立评审核对；禁止“沿用”结项 |
| G04 expiry（migrate-v1-e2 0.74.0 到期） | 发布门禁必红 | Phase 0 确定续期 `expires→0.75.0`，更新 note/状态/runbook/测试，预跑 G04 通过并记录债务；不改 verify-expiry 规则/不静默绕过 |
| 设置校验/旧值归一化回归（44 字段） | 旧用户值非法/保存被拒/卡不可用 | §8.10 逐条迁移 bounds/空值 unset/旧值归一化/peer 规则；单测逐字段矩阵；真实保存/恢复/拒绝 walkthrough |
| 设置平台壳标题重复/options padding、打开诊断失败 | 设置 3 图/导航失败 | Phase 0 实测 DOM 标题只留一处/padding；layout port selectPanel 返回 bool/失败卡内提示不假跳转；真实 walkthrough |
| 验收自评偏差/审美主观 | 未达用户审美目标 | 独立、上下文隔离子智能体多模态评审（美学/体验/键盘无障碍性能）；P0/P1 清零+新 reviewer 复验 PASS；证据/差异记录；编码者不自签；方案评审与实现评审分离 |

### 14.1 Round 2 新增风险

| 风险 | 影响 | 缓解/触发条件 |
|---|---|---|
| 函数门禁 ge80 超限（R2-01） | G01 红/被迫临时拆函数或再补 DCR | §2.2 自设新 client ≥80 函数 ≤10；页面/设置/模型显式拆；Phase 0 骨架 verify-budget 验证；仍超先拆、再显式 DCR 申请 ge80 30→38（用户批准）；不默认放宽 |
| 维护 facts 时点混用（R2-03） | 报告数字自相矛盾/验收失败 | 报告区统一 reportFacts；currentFacts 仅提示/无报告预览；report≠current 专项单测+截图 |
| 业务失败被当成功（R2-04/R2-12） | 假成功、缓存不刷新或 handler 异常吞结果 | CommandDef.outcome 统一 ok/partial/failed/neutral；handler 异常隔离、失效必执行；maintenance/curator/merge 单测矩阵 |
| umbrella/操作数/目标数字不可达（R2-02/R2-05/R2-09） | 标题/正文不一致、假数字、目标图图差无记录 | umbrella 分支单测；operationCount 只显示真实并登记 G-APPROVAL-COUNT；merge 人类摘要用真实夹具并登记 G-MERGE-SUMMARY；COPY-MATRIX 记录图差 |
| 健康暂无标准/未校准（R2-06） | 假精确计数、message/line 丢失 | countIsMeaningful=false→“暂无标准”；message/line/severity 真实显示；references-sprawl 真实夹具+单测+截图 |
| 设置→诊断焦点被弹窗清掉（R2-08） | 键盘/读屏焦点落触发器/body | close 后 double rAF 再 requestFocus；walkthrough activeElement=诊断 h1 |
| quiet 下 stale/expired 被脚注藏掉（R2-13） | 用户漏清理待处理项 | steady aging 变体；pending=0+stale/expired>0 单测 |

## 15. 本方案的评审协议与修订记录


- 方案评审：交给**上下文独立**的子智能体；输入仅本方案、[DESIGN-v2.md](DESIGN-v2.md)、[IMPLEMENTATION-ANALYSIS.md](IMPLEMENTATION-ANALYSIS.md)、`mockups/` 与必要的当前插件/平台源码；提问保持中立（“请评审该方案是否能严格达成设计文档要求、目标效果图审美评估一致、体验一致，并审查架构合理性与详细设计缺陷；列出问题严重度/证据/修复建议，给 PASS/FAIL 结论”），不向 reviewer 暗示预期答案或结论；按结果修订方案后**重新起新的子智能体**复评，直到审核通过。
- Round 1 独立评审已完成（`plan-reviewer-1`，FAIL：P1-01…P1-18 共 18 条 + P2-01…P2-10 共 10 条），修订见 §16；Round 2 新独立 reviewer `plan-reviewer-2` 复评结论 FAIL（P1-04 未关闭 + R2-01…R2-06；P2 R2-07…R2-14），修订见 §17；Round 3 新独立 reviewer `plan-reviewer-3` 复评结论 FAIL（未关闭 P1-04、未关闭 R2-03、R3-01；P2 R3-02…R3-10），修订见 §18；Round 4 新独立 reviewer `plan-reviewer-4` 复评结论 FAIL（未关闭 R2-03 + R4-01…R4-05；P2 R4-06…R4-13），修订见 §19；Round 5 新独立 reviewer `plan-reviewer-5` 复评结论 FAIL（未关闭 R4-04 + R5-01…R5-03；P2 R5-04…R5-09），修订见 §20；Round 6 新独立 reviewer `plan-reviewer-6` 复评结论 FAIL（未关闭 R4-04 + R6-01…R6-04；P2 R6-05…R6-10），修订见 §21；Round 7 新独立 reviewer `plan-reviewer-7` 复评结论 FAIL（未关闭 R4-04 + R6-04/R6-10 + R7-01…R7-04；P2 R7-05…R7-10），修订见 §22；Round 8 新独立 reviewer `plan-reviewer-8` 复评结论 FAIL（未关闭 R4-04、R6-10、R7-04 + R8-01…R8-02；P2 R7-06、R7-10、R8-03），修订见 §23；Round 9 新独立 reviewer `plan-reviewer-9` 复评结论 FAIL（未关闭 R6-10、R7-04、R4-04、R8-02 + R9-01…R9-02；P2 R9-03…R9-05），修订见 §24；Round 10 新独立 reviewer `plan-reviewer-10` 复评结论 FAIL（未关闭 R6-10、R9-02；P2 R10-01…R10-04），修订见 §25；Round 11 新独立 reviewer `plan-reviewer-11` 复评结论 FAIL（R11-01…R11-03 新 P1；P2 R11-04…R11-07），修订见 §26；Round 12 新独立 reviewer `plan-reviewer-12` 复评结论 FAIL（未关闭 R11-01 + R12-01 新 P1；P2 R12-02…R12-06），修订见 §27；Round 13 新独立 reviewer `plan-reviewer-13` 复评结论 FAIL（R13-01/R13-02 新 P1；P2 未关闭 R12-04），修订见 §28；Round 14 新独立 reviewer `plan-reviewer-14` 复评结论 FAIL（R14-01 新 P1；P2 R14-02…R14-05），修订见 §29；Round 15 由新的上下文独立 reviewer 复评（回执另存 `reviews/0.74.0-plan-round-15.md`，不改历史 0.72.3 设计评审记录）。

## 16. Round 1 独立评审与修订记录

- **评审人**：`plan-reviewer-1`（上下文独立、只读；未修改文件）；输入为 Round 0 方案 + DESIGN-v2 + IMPLEMENTATION-ANALYSIS + mockups/当前源码/契约/门禁脚本。
- **Round 1 结论**：`FAIL`（0 P0；P1-01…P1-18 共 18 条——原报告摘要计数写作 17，实际编号 18 条，全部按下表处理；P2-01…P2-10 共 10 条）。Round 1 全部 P1/P2 已按下表落实到正文（不是仅在附录声明）；Round 2 由**新的上下文独立 reviewer** 复评。
- **修订映射**：

| 评审项 | 修订落点 | 关键变化 |
|---|---|---|
| P1-01 configForms 晚绑定断链 | §3.3 | `useConfigForm` 无条件订阅 `configForms.subscribe`，form 身份变化重跑 effect；纯端口测试+浏览器 walkthrough |
| P1-02 hooks 在 core/platform / Node 单测 | §2.1/§3.3/§4.1/§5.2/§11.1 | 全部 hooks 移 `workbench/hooks.tsx`；core/platform 纯 TS 无 React；Node 单测只测纯模块；hooks 由真实浏览器验证 |
| P1-03 Skills 加载期清空 openSkill | §8.2 | `listReady` 才结算；加载/失败保留 selected/detailOpen；目标在 20 名外扩展 limit；列表失败仍可开详情 |
| P1-04 技能审批机器标题 | §8.5/§12.1/§12.2 | `firstClause(row.summary)` 作主标题 + 动词 fallback；raw 进技术详情（`计划: …`）；夹具用真实 skill_manage summary；不再写“title/summary 如目标” |
| P1-05 Curator 首装判定 | §8.7/§12.1/§12.2 | `isFirstRun=runCount0+first-run-deferred`（不要求 lastRunAt null）；neverChecked 单独态；夹具真实 deferred tick；表“最近运行记录/最近 8 次”等 |
| P1-06 Health 警告来源/排序 | §8.8/§12.1/§12.2 | 警告=library over 信号+skillsList description 长度+report threshold；row.findings 仅 lint；问题优先排序；空库 3 项核实关闭 |
| P1-07 Review 未定稿/动作/文案 | §8.4/§12.2 | 确定模型（findings 全量指标/主列表、qualityFindings 指标、view.quality tech）；动作“查看健康检查/查看技能”；空句逐字；running 标 DTO 缺口不复刻假态 |
| P1-08 merge.rows 参数名 | §4.3/§8.6/§12.1/§12.2 | 请求参数 `expired:boolean`；key/缓存 `(queue,expired)`；UI `expiredOnly` 映射；单测断言；`actions` 恒空不门控 |
| P1-09 焦点交接断链 | §5.1/§5.3/§7.2/§8.2 | `openView(view,{focusHeading})`/`openSkill` 写 `focusRequest:{seq,target,view}`；PageFrame/SkillDetail 聚焦后 `clearFocus(seq)`；nav 清请求；内容链接统一传 true |
| P1-10 reduced-motion 无效 | §6.1/§6.3/§11.1 | `motion.css.ts` 最后加载、正常特异性、无 `!important`；design-guard 断言末尾；emulateMedia walkthrough |
| P1-11 设置校验/旧值归一化 | §8.10 | 逐条迁移 `effectiveValue` 归一化、`NUMERIC_BOUNDS`、空 number=unset、stale/archive peer 规则、select/文本校验、`saveOps`；逐字段单测；删除“非负”概括 |
| P1-12 维护 failed/noIssuesReason | §8.8/§12.1 | envelope 层级明确；failed 列表主区可见（name·reason）；noIssuesReason 显示；clean/failed/不完整三态+技术详情 raw |
| P1-13 §7 状态矩阵/交付物 | §12.1b/§13.2/§11.1 | 新增 §12.1b 非画图状态表；Phase 0 产出 STATE-PARITY/COPY/DESIGN-TRANSLATION/GREENFIELD-ARCH/REFACTOR-PLAN/DATA-STATE-DESIGN/EXPERIENCE-WALKTHROUGH 等；禁止“沿用”结项 |
| P1-14 TSX 构建配置 | §2.1/§12.2/§11.1 | 增加 `jsx`+`lib:["ES2024","DOM","DOM.Iterable","ESNext.Disposable"]`；overlay @types/react；tsc+build+声明发射 spike；Node 测试仅纯 `.ts` |
| P1-15 G04 到期确定性 | §12.2/§13.1/§14 | 确定续期 `migrate-v1-e2`→`0.75.0`，`targetVersion=0.74.0`，更新 note/状态/runbook/测试；预跑 G04 证据 |
| P1-16 bundle raw 放宽 | §10/§12.2/§13.1/§14 | raw 673.57 + gzip 183.48 **双硬门**；Phase 0 量化预测；超线先优化再显式 DCR 由用户批；评审不得默认放行 raw |
| P1-17 预算算术/低估 | §2.2/§12.2/§13.2 | 重算预测 9,650（9,000–10,200）；显式 **DCR-REQ-01** 请求 client 7,500→10,000（理由/替代压缩/用户批准前置/scripts 余量/文件数）；不再声称 ≤7,150 |
| P1-18 用户字体/缩放偏好 | §6.2/§6.5/§11.1/§12.2 | `--evo-font`/`--evo-mono` 优先平台用户字体变量；字阶/控件高用 `--dsh-content-font-delta`（默认 0=目标 px，用户改字号跟随）；派生状态实测 |
| P2-01 manifest/FAMILY_VERSION/release-common | §2.1/§8.10/§13.1 | manifest 5 包不变、`export const inject` 区分；FAMILY_VERSION 源码手改；release-common 路径 `_lib/` |
| P2-02 merge 标题目标在左 | §8.6/§12.2 | `mergeTitle` target-first；`mergeSides` 目标侧在前且 label 用真实 A/B；反向/umbrella 单测 |
| P2-03 审批 EXPIRED 误当 stale | §4.4/§8.5 | `expiredIds` 独立；`approvalPresentation(row,{stale,expired})`；PROPOSAL_EXPIRED 仅显示过期操作不可 restage；NOT_PENDING 只重取 |
| P2-04 暗色禁用/组件 hex | §6.2/§6.3/§11.1 | 禁用/开关/滑块全部 token 化并给暗色值；组件 CSS 禁 hex 守卫 |
| P2-05 文案漂移 | §8.1–§8.10/§9/§11.1 | 逐项校正并写 COPY-MATRIX；skills/overview/memory/skills-detail/health/diagnostics/curator/review 全部目标原文 |
| P2-06 useCommands StrictMode/卸载/refresh void | §4.1/§4.4/§5.2/§5.3 | effect 内 `alive=true`；onSuccess/onFailure 仅 alive 调用、失效始终执行；refresh 为 void 且无 entry no-op；去掉 Promise.all |
| P2-07 cursor def 稳定/refresh 孤儿 | §4.1/§4.3/§5.2/§8.6 | `mergeRowsDef` 模块常量；hook deps `[cursors,def,key]`；refresh 仅已存在 entry；single-flight 语义与测试写明 |
| P2-08 Curator runs 细节 | §8.7 | slice 0..8 固定；null 归一 undefined；normalizeCuratorRun/跳过/结果卡对齐旧形状 |
| P2-09 数据缺口定案 | §12.2/§8.4/§8.5 | G-HEALTH-SIGNALS 关闭；G-APPROVAL owner 确认/后端另案；G-REVIEW-RUNNING 缺口；quality 只进 tech；G-MERGE-ORDER/ACTIONS 定案 |
| P2-10 小项 | §5.1/§8.1/§8.2/§8.6/§8.8 | descExpanded 移 SkillDetail 局部；脚注 whoAging 拆 withStale/withExpired/withAging/steady；查看全部传 focusHeading；merge.failure 恒 null 不依赖；support 可选字段缺省降级 |

- Round 2 复评要求：新的上下文独立 reviewer 重新通读本修订版，逐条核对以上 P1/P2 是否真正关闭且未引入新矛盾；结论 PASS 才进入实现。Round 2 结果与后续修订另存 `reviews/0.74.0-plan-round-2.md`。
## 17. Round 2 独立评审与修订记录（Round 2 → Round 3）

- **评审人**：`plan-reviewer-2`（新的上下文独立 reviewer，只读；完整通读修订版 1,798 行 + 源码/契约/门禁核对）。
- **Round 2 结论**：`FAIL`；Round 1 多数已关闭，但 **P1-04 部分未关闭**，并新发现 **R2-01…R2-06（6 项 P1）** 与 **R2-07…R2-14（8 项 P2）**。回执摘要见 `reviews/0.74.0-plan-round-2.md`。
- **Round 2 全部 P1/P2 修订落点**：

| 评审项 | 修订落点 | 关键变化 |
|---|---|---|
| 未关闭 P1-04：机器 fallback summary 当人类标题 / 动词不全 | §8.5/§12.3 G-APPROVAL | `parseSkillPlanTitle` 覆盖 create/update/patch/write/remove/pin/unpin/restructure/archive/restore(version|archive)/extract/consolidate；`isMachineSkillSummary` 精确识别全部真实机器 fallback + archive 单 token 原因码；无人类摘要时 `skillFallbackTitle` 全部本地化、未知回退“变更技能内容”，绝不显示机器英文；原始 title/summary 进技术详情；逐 action×summary 单测 |
| R2-01 函数门禁（ge80≤30/ge200=0/apply<200/max100）未入预算 | §2.2/§13.3/§14/§12.3 G-FN-GATE | 预算新增“函数规模门禁”：非 client 基线 18 → 新 client 名额 12；自设新 client ≥80 函数 ≤10（目标 ≤8）；明确页面/模型/Settings 拆分清单与 `apply<200`；Phase 0 骨架 `verify-budget --json` 验证；DCR-REQ-01 保持函数门禁，若仍超才显式申请 ge80 30→38（用户批准，不默认） |
| R2-02 操作项数目标 4/2/4 等不可达 | §8.5/§12.1c/§12.3 G-APPROVAL-COUNT | UI 只显示真实 `operationCount=plan.ops.length`（真实 patch=1、memory 批量=1 个 write op）；目标数字列为缺口，Phase 0 设计 owner 二选一（接受真实数字重拍/后端语义操作数变更）；夹具断言真实值，不造假 |
| R2-03 维护报告 facts 与当前 facts 混用 | §8.8/§12.1c/§12.3 G-MAINT-FACTS | 报告区全部取 `report.report.facts`（冻结）；currentFacts 仅无报告预览或“当前事实已重新检查”提示；facts-only 刷新不改报告数字；专项单测/截图 |
| R2-04 maintenance.run HTTP 成功但 data.ok=false/取消 | §4.4/§5.2/§8.8/§12.3 G-COMMAND-OUTCOME/§14 | 统一 `CommandDef.outcome`（ok/partial/failed/neutral）；`maintenanceRunDef(mode)` 处理超时/RUN_EXPIRED、cancelled、cooldown/already-running、成功；`curatorRunDef`/`mergeDecisionDef` 同步规范化；页面不再自判 data.ok；单测全矩阵 |
| R2-05 create-umbrella 标题/正文不一致 | §8.6/§12.1c/§12.3 G-MERGE-ORDER/§14 | `mergeTitle` 按 mode 分支：existing target∈{a,b}→target-first；umbrella→`a + b`（伞名仅在 facts「合并到/新建」）；`mergeSides` umbrella 仅 A/B 两侧、existing target 侧在前且 label 真实；title/sides 一致性单测（a/b/target=a/target=b/umbrella/缺名） |
| R2-06 健康“暂无标准”/message/line/severity 丢失 | §8.8/§12.1c/§12.3 G-HEALTH-UNCALIBRATED/§14 | `countIsMeaningful===false`→“暂无标准”不显示假数字；message/line/severity 按真实显示；规则汇总同样“暂无标准”；真实 `references-sprawl` 夹具+单测+截图；不混入描述长度信号警告 |
| R2-07 Review 缺 skillsList 查询/降级 | §8.4/§12.1c | Review 显式查询 `q.skillsList`；loading/failed 时优先关联 signal、否则省略字数；helper 两路径单测 |
| R2-08 设置→诊断焦点在弹窗关闭前被清 | §7.2/§8.10/§12.3 G-LAYOUT-OPEN/§12.1c | `openDiagnostics(tab)`：selectPanel→patch view/tab→onClose→double rAF→`runtime.requestFocus('page','diagnostics')`；不在弹窗仍开时写 focusRequest；walkthrough activeElement=诊断 h1 |
| R2-09 merge-empty lede/正文、Review 级别 pill、合并摘要漂移 | §8.6/§8.4/§12.1c/§12.3 G-MERGE-SUMMARY | merge lede/空态正文拆两 key（短 lede + 长 body）；Review finding 加 level→错误/警告/提示 pill；merge summary/rationale 必须真实人类夹具，fallback 通用句只作降级并登记图差 |
| R2-10 技能列表 meta 信息不全 | §8.2/§12.1c | 显式四项：`正文 {bodyChars??—} 字 · 附件 {supportFiles??—} 个 · 历史 {versions} 条 · {timeAgo??—}`；缺省 `—`；测试/截图断言 |
| R2-11 非 live 已覆写字段丢「已修改」 | §8.10/§12.1c | 状态可组合：非 live 且 overridden 同时显示「暂未生效」+「已修改」；恢复默认可用；四组合单测 |
| R2-12 onSuccess/onFailure 抛错改变成功结果/跳过失效 | §4.4/§5.2/§14 | `invokeHandler` 独立 try/catch + console.error；成功/partial 的 UI handler 异常不影响成功、仍执行失效；onFailure 异常不掩盖错误；单测 |
| R2-13 quiet 下 stale/expired 脚注丢失 | §8.1/§9.1/§12.3 G-QUIET-AGING | 新增 `overview.steady.footnote.aging`：quiet 且 stale/expired>0 时安静句+aging 句；单测 pending=0 + stale/expired>0 |
| R2-14 根字号 13.5px 覆盖 14px/字面 px 样例 | §6.2/§6.3/§11.1 | `.evo-workbench` 根用 `var(--evo-fs-14)`；导航/标题/lede/按钮/胶囊/导航项/控件高样例改 token（默认=目标 px，delta 跟随用户字号）；design-guard 禁字面 px 字阶；根字号/用户字号计算测试 |
| C 审查附注：`all-data` 与 params 矛盾；hooks 层口径 | §2.1/§4.1/§5.2 | `DATA_TAGS` 含 params，`all-data` 明确匹配全部数据 tag（含 params）；§2.1 口径改为领域 hooks 在 hooks.tsx、useRuntime/useLang/useT 在 runtime.tsx（同层，core/platform 无 React）；Runtime 增 `requestFocus/clearFocus` |

- Round 3 复评要求：**新的上下文独立 reviewer** 重新通读修订版，逐条核对未关闭 P1-04、R2-01…R2-06 与 R2-07…R2-14 是否真正关闭、是否引入新矛盾；结论 PASS 才进入实现。Round 3 结果另存 `reviews/0.74.0-plan-round-3.md`。
## 18. Round 3 独立评审与修订记录（Round 3 → Round 4）

- **评审人**：`plan-reviewer-3`（新的上下文独立 reviewer，只读；通读全文 + 源码/契约/门禁核对；只读运行 verify-budget 与 TSX AST 小样）。
- **Round 3 结论**：`FAIL`（0 P0；未关闭 P1-04、未关闭 R2-03、R3-01 共 3 项 P1；P2 R3-02…R3-10 共 9 项）。回执摘要见 `reviews/0.74.0-plan-round-3.md`。
- **Round 3 全部 P1/P2 修订落点**：

| 评审项 | 修订落点 | 关键变化 |
|---|---|---|
| 未关闭 P1-04（archive/restore/undo 系统摘要） | §8.5/§12.4/§18 | `approvalKindOf` 明确定义覆盖 restore/undo 等；`SYSTEM_SKILL_ACTIONS={archive,restore,undo}` **始终本地化 fallback**（raw summary 仅技术详情）；create/update/patch/write/remove/pin/unpin/restructure/extract/consolidate 仅非机器回退 summary 取首句；`undo <kind>` 在 other 分支本地化（skill/memory/merge/通用）；真实路径测试（归档/curator 归档/回退 vN/undo skill/merge/delete absorbed）+ raw tech；后端 summarySource 标为未来增强（非本版必需） |
| 未关闭 R2-03（generatedAt 恒不等） | §8.8/§12.4/§18 | 改用 `factsSignature` 稳定语义签名（counts/health.library/rows/scan/warned；排除 rev/reachability/generatedAt/readAt）；单调前进时钟测试 T0→T0+N 不提示→数据变化提示→T1 报告后消失；固定时钟仅截图 |
| 未关闭 R2-03（Health 参考线 60） | §8.8/§12.4/§18 | 健康页只读 currentFacts；参考线用当前产品常量 `AUTHORING_DESCRIPTION_BAR=60`（纯 `shared/authoring-limits` 常量，frontmatter-block/skilldoc 重导出；core/constants 引用；不 import yaml），不读旧报告/不依赖 generatedAt；维护报告区仍读其冻结 reportFacts threshold；真实时钟/无报告可显示 180/60；skillsList 失败降级 |
| R3-01 G01 TSX AST 门禁绕过 | §2.2/§12.4/§13.1/§13.3/§18 | `verify-budget.mjs` 按扩展名用 `ScriptKind.TSX`/`TS`；G07 anchors/测试、AST 回归样例（return 前<80/JSX 体>100 必须触发）；scripts 22 行余量内（改现有行，复用/改造现有 gate.f2-fn-over-100 anchor 或新增并计入 22 行余量（AST fixture 放 audits/.../tools；不新增触发 TEST_META=0 的 spec））；DCR-REQ-01 记录该修改并重签；Phase 0 重跑真实 ge80 |
| R3-02 合并 rationale 机器默认句 | §8.6/§12.4 | `mergeRationale` 识别 `merge pair command`/`merge.author job`/`Merge …`/`merged …`/等于 raw title/summary → 省略“理由”行，raw 进 tech；真实 `/evolution merge pair` 夹具+单测；人类理由缺失按 G-MERGE-SUMMARY 由 owner 签认图差 |
| R3-03 target=b/umbrella 节选侧写死 B | §5.1/§8.6/§12.4 | `excerptSide/fullSide` 由 role/mode 推导；UiStore `excerptExpanded` 替代 `bFull`；target=a：A 全文/B 节选；target=b：B 全文/A 节选；umbrella：A 全文/B 节选；按钮文案按真实 label 动态；三态夹具+单测 |
| R3-04 curator 失败不失效/死分支 | §4.4/§5.2/§12.4 | 删除 curator `data.ok:false` 不可达分支；新增 `CommandDef.failureInvalidate`；curator/merge `()=>'all-data'`（不可恢复失败也重取），maintenance recoverable；merge 防御分支保留注明；真实 envelope 形状 fake 测试 |
| R3-05 文案漂移 | §8.2/§8.4/§8.8/§12.4 | skills meta `附件 {n}`（无“个”）；Review health.warn 标题“{skill} 有一项健康警告/有一项健康警告”；handoff true 已开启/false 未开启/无来源 未知；COPY-MATRIX/测试 |
| R3-06 健康未校准 message/line | §8.8/§12.4 | 英文 message 只进技术详情；主行规则白话+“暂无标准”；line 真实恒 null 只保留/未来非空显示，不伪造非空夹具 |
| R3-07 Help 弹层被 nav overflow 裁剪 | §5.3/§6.3/§12.4 | `createPortal` 到 body（react-dom 平台 external/G05 允许）；`.evo-help-pop` fixed 286px、按 trigger rect 计算 left/bottom、z-index 1000；`.evo-nav-spacer`；Esc/外点/回焦/滚动重定位；walkthrough help.png |
| R3-08 retain 与缓存不变量 | §4.1/§12.4 | retain 仅 `stale` 或 `status==='loading' && inFlight===undefined` 时 start；ready/failed re-retain 不自动请求；测试 ready/failed re-retain 无 load、stale/invalidate 才 load |
| R3-09 类型/异常边界 | §5.2/§4.4/§12.4 | 导入 CommandOutcome/MessageKey/MessageParams；maintenance 静态 notice key；try 仅包 `def.run`，outcome/invalidate/handler 异常各自 catch/log，不伪装 server failure/不跳过失效；overlay `tsc -b` 实跑示例 |
| R3-10 暗色 hover 对比度 | §6.2/§12.4 | `--evo-accent-solid-hover` 暗色 `#2a6e57`（白字 ≥6:1）；contrast 测试覆盖非禁用 default/hover/pressed + pill/badge（`:disabled` 按 WCAG inactive 豁免） |
| C 附注：Root 局部 focus 回调重复 | §5.3 | Root 的 requestFocus/clearFocus 直接委托 `runtime.requestFocus/clearFocus`（与 Settings openDiagnostics 共用同一实现） |

- Round 4 复评要求：**新的上下文独立 reviewer** 重新通读修订版，逐条核对未关闭 P1-04、未关闭 R2-03、R3-01 与 R3-02…R3-10 是否真正关闭、是否引入新矛盾；结论 PASS 才进入实现。Round 4 结果另存 `reviews/0.74.0-plan-round-4.md`。
## 19. Round 4 独立评审与修订记录（Round 4 → Round 5）

- **评审人**：`plan-reviewer-4`（新的上下文独立 reviewer，只读；通读全文 + 源码/契约/门禁/平台核对）。
- **Round 4 结论**：`FAIL`（0 P0；未关闭 R2-03 + R4-01…R4-05 共 6 项 P1；P2 R4-06…R4-13 共 8 项）。回执摘要见 `reviews/0.74.0-plan-round-4.md`。
- **Round 4 全部 P1/P2 修订落点**：

| 评审项 | 修订落点 | 关键变化 |
|---|---|---|
| 未关闭 R2-03（自指签名/rev+reachability） | §8.8/§12.5/§19 | `factsSignature` 仅 `{counts, health:{library,rows,scan,warned}}`；排除 rev/reachability/generatedAt/readAt；真实 run 后立即读无提示（即使 rev/reachability 已变）→ 外部健康/技能变化提示 → 新报告消失；§12.1c 主夹具改为签名相等/no-notice 而非对象相等 |
| R4-01 G05 裸 fetch 扫描 | §2.1/§3.4/§12.5/§19 | 保留顶层 `src/client/transport-browser.ts`（G05 唯一豁免路径，不迁 platform/）；`core/transport.ts` 用 `const sendFetch = transport.fetch; sendFetch.call(...)`（不写 `transport.fetch(`）；其他文件零裸 fetch；Phase 0 实跑 G05 |
| R4-02 Merge 正文 frontmatter | §8.6/§4.5/§12.5/§19 | `displayMergeBody` 去 frontmatter + 一个前导空行（等价后端 displayBody；不引 yaml）；字数/51 字素节选/全文/按钮全部基于展示正文；A 56/B 312；frontmatter 不进主区；graphemeParts 切分；真实 SKILL.md 夹具+后端对账；`G-MERGE-BODY-DISPLAY` |
| R4-03 expiredOnly 切队列 400 | §8.6/§12.5/§19 | 切队列强制 `expiredOnly:false`；`effectiveExpired = queue==='pending' && expiredOnly`；key/load/loadMore 同一有效值；回归测试 pending 开过滤→切队列 expired:false 无错误页；切回 pending 开关关 |
| R4-04 22px/长语种页头溢出 | §6.2/§6.3/§12.5/§19 | 页头 `flex:0 0 auto; height:auto; min-height:calc(64px+delta*1.6); padding:6px 24px; flex-wrap:wrap`；标题 `white-space:normal; overflow-wrap:anywhere`；head-actions wrap；测试 10/14/22 × de/ru × 980/390 + 自定义字体无裁切/横向溢出；默认 14 仍 64px 观感 |
| R4-05 Health 截断/不可用 | §8.8/§12.5/§19 | HealthModel `mode:ready|empty|unavailable` + truncated + scan.status；unavailable 不可走空库/正常；truncated 显示“技能较多，这里只显示前 {n} 个；多出来的没有列出。”，行/筛选仅列出来源，信号摘要标注全量口径；空库仅 complete+0 行；health.complete 在 truncated/partial 不显示；fake DTO 201 截断/unavailable/partial 单测 |
| R4-06 默认字体栈失效 | §6.2/§12.5/§19 | `--dsh-font-family-text/code` 用户列表优先，未设回退目标栈（Segoe UI/YaHei UI、ui-monospace/Cascadia Mono）；不依赖恒定义的 `--dsw-font-family`/`--ds-font-family-code` |
| R4-07 Curator 真实终态/lastSummary | §8.7/§12.5/§19 | succeeded→正常、failed→失败、cancelled→已取消、interrupted→已中断、running→运行中、skipped→已跳过、partial→部分完成；`localizeCuratorSummary` 解析 `run: stale:N archived:N pending:N consolidated:N failed:N`；单测真实值 |
| R4-08 yaml 导入风险 | §8.8/§12.5/§19 | 新增纯 `shared/authoring-limits.ts`（60；frontmatter-block/skilldoc 重导出）；client 只引纯模块；Phase 0 bundle 断言不含 yaml；bundle 预测更新 |
| R4-09 G07/AST 测试落点/TEST_META | §2.2/§13.3/§12.5/§19 | 不新增引用 scripts 的 spec（tests.meta=0）；AST fixture 放 audits/.../tools；复用/改造 gate.f2-fn-over-100 anchor 或新增并计入 22 行余量（超则 DCR）；Phase 0 输出 scripts 行数+G07 重签 |
| R4-10 设置壳事实 | §8.10/§12.5/§19 | 平台“设置”标题与插件 h2“能力进化”并存；不删/不重复造；实拍+OWNERSHIP-MAP 定位置，不争主位 |
| R4-11 自洽/重复/标题/useCommands | §4.4/§2.2/§10/§8.8/§5.2/§19 | 删重复 defineCommand 与旧 bullet；补回 `## 10` 标题；message 只技术详情；useCommands 88 行按 ge80 名额或抽 helper；hooks 导入修正 |
| R4-12 parseMemoryRaw | §8.5/§12.5/§19 | 补 `MemoryPlanRaw`/`parseMemoryRaw`：N operation(s)/no change/非法 title；memory/user/no-change 标题摘要与测试；N 与 operationCount 差异记 G-APPROVAL-COUNT |
| R4-13 字素口径 | §4.5/§8.4/§8.6/§8.8/§12.5/§19 | `graphemeCount/graphemeParts`（Intl.Segmenter grapheme，缺失回退 code point）；description 字数与 merge 51 节选统一字素；emoji/组合字符后端对账测试 |

- Round 5 复评要求：**新的上下文独立 reviewer** 重新通读修订版，逐条核对未关闭 R2-03、R4-01…R4-05 与 R4-06…R4-13 是否真正关闭、是否引入新矛盾；结论 PASS 才进入实现。Round 5 结果另存 `reviews/0.74.0-plan-round-5.md`。
## 20. Round 5 独立评审与修订记录（Round 5 → Round 6）

- **评审人**：`plan-reviewer-5`（新的上下文独立 reviewer，只读；通读全文 + 源码/契约/门禁/平台核对）。
- **Round 5 结论**：`FAIL`（0 P0；未关闭 R4-04 + R5-01…R5-03 共 4 项 P1；P2 R5-04…R5-09 共 6 项）。回执摘要见 `reviews/0.74.0-plan-round-5.md`。
- **Round 5 全部 P1/P2 修订落点**：

| 评审项 | 修订落点 | 关键变化 |
|---|---|---|
| 未关闭 R4-04 22px/长语种/窄屏溢出 | §6.2/§6.3/§12.6/§20 | `.evo-head-actions{flex:0 1 auto;max-width:100%;min-width:0;flex-wrap:wrap}`；按钮/head-tab 可换行/自适应高度；`.evo-page-lede{overflow-wrap:anywhere}`；`.evo-view-pad{min-width:0;overflow-x:hidden}` + 子项 min-width 0；显式 ≤860 顶栏横向 nav/纵向 workbench/全宽 main/head-actions 左对齐/stat-row wrap 2 列/skills 纵向；≤600 stat 单列/actions 全宽；table-wrap 内滚；验收 10/14/22 × de/ru × 1440/980/390 全部容器 scrollWidth 检查+截图；默认 14/1440 仍目标几何 |
| R5-01 ChatPort keep 丢 prompt/静默失败 | §3.5/§12.6/§20 | prompt 用 `whenDraftExists:'append'`（保留旧草稿并追加；绝不用 keep 丢 prompt）；无 prompt 用 keep；读 `workspaces.list.getSnapshot` 预检 ready+items=0 → no-workspace（不调用）；startSession void/blocked 不视为成功：有 prompt **始终**显示 `.evo-chat-fallback`（引导语原文+复制+手动指引），文案不含“已成功/已填入”；no-workspace/unavailable/failed 各自提示；四路径 fake ctx + 真实浏览器（已有草稿 append、静默/blocked、无 workspace、clipboard 拒绝） |
| R5-02 归档时间/健康不可读说明缺失 | §8.2/§8.8/§12.6/§20 | SkillDetail 归档技能显示 `归档于 {日期}`（`detail.archivedAt` 有值才显示，与恢复成对）；Health unreadable 行显示“内容读取失败，所以无法判断（不是通过）。”+ 列表 hint“读不出来的技能不会被当作健康；请检查文件权限或内容格式。”；归档/不可读夹具+单测+截图+STATE-PARITY/COPY-MATRIX |
| R5-03 Skills 双栏与 PageFrame 冲突 | §6.3/§7.2/§8.2/§12.6/§20 | PageFrame 增 `layout:'padded'|'flush'`；flush 用 `.evo-view-body`；Skills 宽屏 `.evo-skills-split`（aside 280 独立滚动+footer 贴底 / detail 独立滚动；页面不整滚），窄屏纵向单栏；空库 flush+padded 居中；`PageFrame` 代码/props/焦点保持；几何验收 skills.png（aside=280、两栏滚动独立、footer 贴底、无整页滚动） |
| R5-04 displayMergeBody 边界不等价 | §8.6/§2.2/§12.6/§20 | 新增纯 `shared/frontmatter-locate.ts`：从 frontmatter-block 移出原 `locateFrontmatterBlock`/类型（逐字行为；精确 `---` fence、不接受尾随空格/`...`、BOM、CRLF→LF；frontmatter-block 重导出）；新增 `displayBodyText`（等价后端 displayBody；空 body/无 fm/非法 fence 返回原文）；后端 rows/runtime 与 client **共用同一函数**（client 不引 yaml）；truncated 不完整 frontmatter 不回显；边界对账 CRLF/空 fm/尾随空格/`...`/BOM/无 fm/空 body/纯正文/不完整；真实 56/312 夹具；shared 净增 ≤15 行（余量 28） |
| R5-05 useConfigForm 订阅窗口 | §3.3/§12.6/§20 | `attachConfigForm` 纯函数（缓存 snapshot 引用；seat/form 双订阅；refresh 仅引用变化通知）+ `useState`/`useEffect` 订阅后立即 `setSnapshot(attachment.getSnapshot())` 对齐最新；受控测试 render→attach 之间 seat adopt/form ready；fake port 单测 + 浏览器/React 工具 + 真实晚绑定 |
| R5-06 自洽/遗留 | §5.3/§8.1/§8.6/§2.2/§12.6/§20 | §8.6 首行 `expired: effectiveExpired`；定义 `expiredCount = mergeView.snapshot.data?.expired.length ?? 0`；删旧 `transport-port.ts`→`platform/transport.ts`；删 R4-14；merge 初始对象单行 TS；Overview “查看全部”定案 `openView('skills',{focusHeading:true, resetSkills:true})` 重置 skills 全量视图；openView 支持 resetSkills |
| R5-07 非默认状态英文主文/Curator 空态 | §8.4/§8.7/§8.8/§12.6/§20 | `plainReviewWarning`/`plainMaintenanceFailure`/`plainScanReason` 纯映射（已知前缀→白话；未知→本地化通用句；英文 raw 仅技术详情）；Curator 首装软卡原文 + 三块空态目标 L549-551 逐字（“可以过期、归档或重新启用”等）；非默认夹具+单测+截图 |
| R5-08 暗色开关轨道对比度 | §6.2/§12.6/§20 | off bg `#6a726c`（对 surface ≈3.4:1）、line `#7d857f`（≈4.3:1）；contrast 测试含轨道对 surface 与 thumb |
| R5-09 migration active 误报 warn | §8.9/§12.6/§20 | 以后端 DiagnosticFact.status 为准；none/active/null 均 ok（active 白话“迁移正在后台进行中；无需操作，完成后状态会自动更新。”，不冒充 none）；其他 warn；none/active/unknown 单测 |
| R5-E 共享行数/G07 anchor | §2.2/§12.6/§20 | `src.shared` 28 行余量纳入预算：纯常量 + 移动 locator 净增 ≤15 行，Phase 0 实跑 verify-budget，超则显式 DCR；G07 建议新增独立 TSX anchor 保留旧 TS object-arrow anchor（EXPECTED_ANCHORS 24→25，+2 行 ≤22 余量）；AST fixture 放 audits/tools；不新增触发 TEST_META=0 的 spec |

- Round 6 复评要求：**新的上下文独立 reviewer** 重新通读修订版，逐条核对未关闭 R4-04、R5-01…R5-03 与 R5-04…R5-09 是否真正关闭、是否引入新矛盾；结论 PASS 才进入实现。Round 6 结果另存 `reviews/0.74.0-plan-round-6.md`。
## 21. Round 6 独立评审与修订记录（Round 6 → Round 7）

- **评审人**：`plan-reviewer-6`（新的上下文独立 reviewer，只读；通读全文 + 源码/契约/门禁/平台核对；评审期间文件更新为 2,385 行，按最终正文复核）。
- **Round 6 结论**：`FAIL`（0 P0；未关闭 R4-04 + R6-01…R6-04 共 5 项 P1；P2 R6-05…R6-10 共 6 项）。回执摘要见 `reviews/0.74.0-plan-round-6.md`。
- **Round 6 全部 P1/P2 修订落点**：

| 评审项 | 修订落点 | 关键变化 |
|---|---|---|
| 未关闭 R4-04 响应式/22px | §6.3/§6.4/§12.6/§12.7/§21 | `.evo-workbench` container-type inline-size；≤860 nav **换行**（非横滚）overflow:visible；nav-item/help-trigger auto height+min-height+label 换行；`.evo-btn`/`.evo-btn-sm`/`.evo-pill`/`.evo-queue-tab` 全局 auto height/max-width/换行；queue tabs/head tabs/summary pills/actions/decision actions/pill-row wrap；`.evo-stat-row` grid auto-fit `minmax(min(100%,calc(140px+delta*8)),1fr)`（1440 默认六卡一行；980/rail/展开/390 自动重排）；facts-grid 4 列→@container≤760 2 列→≤460 1 列；`@container evo` 处理插件可用宽；表格仅 `.evo-table-wrap` 可内滚；G-RESPONSIVE-22 验收改对 `.evo-nav` 等全部容器断言不溢出（nav 不再豁免），并测 1440/980/390 + 平台 rail≈720/924 + 展开侧栏≈496 × 10/14/22 × de/ru + 截图；默认 14/1440 仍目标几何 |
| R6-01 Curator 首装结构 | §8.7/§12.7/§21 | 首装**同时**保留软卡 + 空“最近运行记录/最近 8 次”表卡（表头+空行“还没有运行记录。首次整理会先记录时间基线；之后按整理间隔在对话空闲时自动整理。”）；删除“替代/代替空表”；软卡在指标下、表卡上方；与目标 L541-547/curator-first-run.png 对齐；夹具/COPY-MATRIX/STATE-PARITY 同步 |
| R6-02 Help 窄屏定位 | §5.3/§6.3/§12.7/§21 | width=min(286, innerWidth-16)；left=clamp(trigger.left,8,innerWidth-width-8)；顶部导航/上方→top=trigger.bottom+8；下方不足则翻上方；top 再 clamp；`.evo-help-pop` max-width/max-height calc(100vw/vh-16) + overflow-y:auto；resize/window capture scroll/导航滚动/rAF 重算；390×22×de/ru 断言弹层四边在视口内、与 trigger 同屏不重叠、键盘/截图 |
| R6-03 curatorRunDef skipped 本地化 | §4.4/§8.7/§12.7/§21 | 静态 `CURATOR_SKIP_KEYS`：already-running/first-run-deferred/cancelled/cooldown/not-due/no-candidates/paused → 整句 MessageKey；未知→`curator.skipped.generic`；不再调用 `skippedText(lang)`/不使用 `curator.run.skipped`；noticeParams 不传裸码；原码仅调试/技术详情；单测 already-running/全表/未知 |
| R6-04 Cursor refresh 保留旧页 | §4.3/§8.6/§12.7/§21 | CursorSnapshot 增 `refreshing`；已有 pages：refresh/invalidate(observed) **保留 pages/rows/nextCursor**，只置 refreshing；首页成功才原子替换；失败保留旧页+refreshFailure（不降级为空 failure）；无 pages 才 loading/failure；loadMore 失败保留；测试：2 页后 refresh 失败仍保留、成功原子替换、旧响应/generation/abort 不覆盖 |
| R6-05 G07 `domain.skill-doc-bom` anchor | §12.7/§21 | anchor 的 `file` 从 `shared/frontmatter-block.ts` 改为 `src/shared/frontmatter-locate.ts`（find 行随 locateFrontmatterBlock 逐字迁入仍命中）；只改路径字符串不占 22 行；G07 重签含该 anchor 通过 |
| R6-06 非默认英文全量白话 | §8.4/§8.8/§12.7/§21 | 新增 §8.8“非默认状态白话映射全表”：`plainNoIssuesReason` 6 类、`plainScanReason` 7 类、`plainReviewWarning`（scan+5 analyzer+未知汇总）、`signalDisplay` 13 信号/机器 token（not-scanned/not-enumerated/window-closed/unreadable/below-min-body/none/unknown/truncated/partial/dangling/citations/cold/warm/数字/名单）；英文 raw/value/detail 仅技术详情；单测每类+组合+未知+13 id 遍历；真实 DTO 截图 |
| R6-07 reduced-motion 特异性 | §6.3/§12.7/§21 | 所有 transition/animation 只在 `@media (prefers-reduced-motion: no-preference)` 内声明（含 hover/checked 状态规则）；motion.css 末尾仅 reduce 兜底；design-guard 断言 no-preference 外不得声明（motion 兜底除外）；emulateMedia reduce 实测 transitionDuration=0s/animationName=none；no-preference 下动效存在 |
| R6-08 BOM+truncated 未闭合 frontmatter | §8.6/§12.7/§21 | 防护先剥 `\uFEFF` 再测 `^---(?:\r?\n|$)`；`display` 置空不回显；补 BOM+truncated+未闭合夹具单测 |
| R6-09 Overview 首装标签/排版 | §8.1/§12.7/§21 | 首装底部 `当前还没有内容` + 六个独立 span（无“·”；flex gap 8px 18px）；`记忆条目`；六卡 label/hint/aria-label 固定：技能/已收录的技能数量/打开技能库；记忆条目/长期记忆与用户画像的条目数/打开记忆；待我确认/需要你批准或拒绝的写入/打开待我确认；合并待批/等待你决定的合并建议/打开合并建议；复核发现/复核指出的待看问题/打开复核；健康提醒/健康检查里标为注意或需整理的技能/打开健康检查；COPY-MATRIX/copy-target 断言 |
| R6-10 旧 attach 不变量/Settings 辅助 | §3.3/§8.10/§12.7/§21 | 不变量改为 attachConfigForm+useState/useEffect（缓存 snapshot；订阅后立即 setSnapshot 对齐；无 bump/form effect）；删 `run('save', next)` 改 `saveField` 直接 `form.mutate(saveOps(...), latestRevision)` + 字段 busy；定义 `invalidateConfig(row)` 纯映射（always params；approval→+approval,merge,curator,overview；merge→+merge,approval,overview；maintenance→+maintenance,health,overview；未知→+overview）；无未定义 helper |

- Round 7 复评要求：**新的上下文独立 reviewer** 重新通读修订版，逐条核对未关闭 R4-04、R6-01…R6-04 与 R6-05…R6-10 是否真正关闭、是否引入新矛盾；结论 PASS 才进入实现。Round 7 结果另存 `reviews/0.74.0-plan-round-7.md`。
## 22. Round 7 独立评审与修订记录（Round 7 → Round 8）

- **评审人**：`plan-reviewer-7`（新的上下文独立 reviewer，只读；通读全文 L1–2465 + target CSS/HTML/源码/平台/门禁只读核对；实跑 `verify-budget --json` 与 `verify-parity` 基线）。
- **Round 7 结论**：`FAIL`（0 P0；未关闭 R4-04 + 未关闭 R6-10 + 未关闭 R6-04 + R7-01…R7-04 共 7 项 P1；P2 R7-05…R7-10 共 6 项）。回执摘要见 `reviews/0.74.0-plan-round-7.md`。
- **Round 7 全部 P1/P2 修订落点**：

| 评审项 | 修订落点 | 关键变化 |
|---|---|---|
| 未关闭 R4-04 响应式 | §5.2/§5.3/§6.3/§6.4/§8.2/§12.6/§12.8/§22 | 删除后文 `.evo-btn` nowrap（全局按钮/标签 auto height + white-space normal + max-width 100%，含正文长按钮）；`WorkbenchRoot` ResizeObserver 实测 workbench inline-size，`<860` → `data-layout="compact"`（根 column、nav 顶栏换行、main 全宽；不读 viewport）；`.evo-main` 具名容器 `evo-main`，facts-grid 用 `@container evo-main 760/460`；Skills 用 `useSplitNarrow(splitRef)`（ResizeObserver split<720）单栏；980 rail/展开(workbench≈700→compact)/390 覆盖；验收矩阵 + 最长德/俄正文按钮 + SW 36×20 |
| 未关闭 R6-10 Settings 写链 | §8.10/§12.8/§22 | `saveField(row, field, value: string|boolean)` 调用时 `runtime.configForms.get(row.id)` 取最新 form；`await form.mutate(saveOps(...), snap.revision)`；严格 `accepted !== true` 拒绝；catch reject；finally 清 busyField；switch 布尔转 `'true'/'false'`（或 saveOps 显式归一）；字段 busy 互斥；`invalidateConfig` 只用合法 QueryTag（params/approval/merge/curator/overview/maintenance/health；删非法 `config`）；resolve true/false/reject/字段 busy/最新 form/revision 单测 |
| 未关闭 R6-04 Cursor 交叉态 | §4.3/§12.8/§22 | `CursorSnapshot` 增 `refreshing`；定义 `CursorHandle<T>`/`EMPTY_CURSOR`；refresh 抢断 loadMore 时 abort+generation++、`loadingMore:false`、清 `moreFailure`；refresh 成功/失败均收口 `loadingMore:false`、`refreshing:false`；失败保留旧 pages/nextCursor；成功后仍可 loadMore；交叉态成功/失败单测 |
| R7-01 统计卡几何/类名 | §6.3/§6.4/§8.1/§8.7/§8.9/§12.8/§22 | `.evo-stat-row` flex-wrap + `--evo-stat-min`；`.evo-stat.is-wide{flex:1.7 1 0; min-width:calc(min*1.7)}` 保持 Curator 第三格/Diagnostics 生成于权重；统一 `.is-stacked`/`.is-wide`/`.evo-stat-link`；`StatCard` 按 props 组合 class；Overview 六卡 `evo-stat is-stacked evo-stat-link`；warn/等宽/wide 比例 1440 几何单测；删除 `evo-stat-stacked` 旧别名 |
| R7-02 Switch sr-only | §6.3/§8.10/§12.8/§22 | 定义 `.evo-sr-only`（absolute 1px/clip/clip-path/nowrap）；Switch 36×20 内 span 视觉隐藏、aria-label+aria-checked；断言无可见文字溢出/尺寸 36×20 |
| R7-03 记忆/复核首装空态 | §8.3/§8.4/§12.8/§22 | memory 首装：`.evo-empty-main` + 标题「还没有记住任何事。」/user「还没有用户画像信息。」+ 新白话 hint + CTA「去对话里开始」；写入记录/怎么写记忆 flat 保留；review 首装：never（标题「还没有复核记录。」+ `/evolution review`/空闲自动复核说明）/zero（标题「这次复核没有需要关注的问题。」）；旧 `review.findings.empty` 迁移；`empty/emptyKind` 模型；8 语种 COPY-MATRIX；新增 `memory-first-run.png`/`memory-user-first-run.png`/`review-first-run.png`/`review-zero.png` 夹具与验收（DESIGN §7 补充首装图） |
| R7-04 G06 verify-parity 迁移 | §12.8/§13.2/§22 | G06 更新：动态发现 `client/i18n/catalog/*.ts`；`paramCopyText→client/i18n/param-copy.ts`；`paramsText→client/models/params.ts`（PARAM_CARDS 7 行/44 E3/oldNamespaces）；`ctxText→client/workbench/ui-state.ts`（WorkbenchViewId）；`hasView` 用 viewIds/新 pages；冻结 requirement id/hash 不变；实跑 `verify-parity.mjs` 须 exit 0（360/0/0）；新增/迁移 `param-copy.ts`/`params.ts` 计入 i18n/models 预测；G06 约 +4–6 行 + G07 新 TSX anchor +2 行 ≤22 scripts 余量，Phase 0 实测/超则显式 DCR |
| R7-05 Curator 首装空表 | §8.7/§12.8/§22 | 首装空运行记录卡不渲染 `<thead>`（仅标题/最近 8 次/空行）；非空才显示运行编号/结果/时间表头；截图核对 curator-first-run.png |
| R7-06 白话补充 | §8.7/§8.8/§12.8/§22 | `plainNoIssuesReason` 不 naive split：先 6 类完整匹配/固定串（④ 含 `; ` 整句优先），剩余未知段才通用句；真实 `noIssuesOf` 组合单测；`plainCuratorResultReason` 映射 `idle 31d >= 30d`/`nominated…`/`consolidate into`/`PLAN_INVALID` 等；结果卡只显示 name(+plain)，raw 技术详情 |
| R7-07 Curator skip 真实 gates | §4.4/§12.8/§22 | `CURATOR_SKIP_KEYS` 改为真实 `already-running / paused / interval / active-session / first-run-deferred`（整句 key）；未知 generic；删除非 curator 产生的 cancelled/cooldown/not-due/no-candidates；单测全表/未知 |
| R7-08 Overview unavailable | §8.1/§12.8/§22 | `hasUnknownAttention` 显式 `.evo-banner.warn`（`overview.attentionUnavailable`：部分注意项暂时不可用…未读取不当作 0）+ stat `—`+原因 + TechDetails raw；与 attention/quiet 互斥但替代条始终显示；测试 |
| R7-09 Approval 控制矩阵 | §8.5/§12.8/§22 | `approvalPresentation` 完整函数：expired 优先；normal/stale/expired/notApplicable/actions=[]/override 矩阵；expired 仅 reject/cancel（无 approve/restage/preview）；notApplicable 非过期无 approve 保留 reject/cancel/preview；stale→restage/preview；仅 controls 含 preview 才预览/发 approvalPreview；expired 清 openPreviewId；单测/截图 |
| R7-10 旧口径清理 | §6.2/§6.3/§8.11/§12.8/§14/§22 | 字体注释/G-FONT-PREF 改为 `--dsh-font-family-text/code` 用户列表优先；design-guard ③ 改 no-preference-only + reduce 兜底；§14 风险行同步；grep 旧口径为 0 |

- Round 8 复评要求：**新的上下文独立 reviewer** 重新通读修订版，逐条核对未关闭 R4-04、R6-04、R6-10、R7-01…R7-04 与 R7-05…R7-10 是否真正关闭、是否引入新矛盾；特别核对 R7 新改 CSS/responsive/Cursor/Settings/G06/空态审批矩阵；结论 PASS 才进入实现。Round 8 结果另存 `reviews/0.74.0-plan-round-8.md`。
## 23. Round 8 独立评审与修订记录（Round 8 → Round 9）

- **评审人**：`plan-reviewer-8`（新的上下文独立 reviewer，只读；通读全文 L1–2596 + 回执/目标图/源码/平台/门禁；实跑 verify-parity/verify-budget + 小样）。
- **Round 8 结论**：`FAIL`（0 P0；未关闭 R6-10、未关闭 R7-04、未关闭 R4-04、R8-01、R8-02 共 5 项 P1；P2 R7-06、R7-10、R8-03 共 3 项）。回执摘要见 `reviews/0.74.0-plan-round-8.md`。
- **Round 8 全部 P1/P2 修订落点**：

| 评审项 | 修订落点 | 关键变化 |
|---|---|---|
| 未关闭 R6-10 §8.10 saveField | §8.10/§12.9/§23 | §8.10 正文完整写入 `saveField(row, field, value: string|boolean)`：调用时 `runtime.configForms.get(row.id)` 取最新 form、`await form.mutate(saveOps(...), snap.revision)`、严格 `accepted !== true` 拒绝、catch reject、finally 清 busyField；switch 布尔归一 `'true'/'false'`；字段 busy 互斥；新增 saveField 单测 bullet；§12.7/§21/§22 同步 |
| 未关闭 R7-04 G06 | §12.8/§12.9/§23 | `VIEW_ALIAS={'skill-detail':'skills'}` + `client/workbench/pages/Skills.tsx/SkillDetail.tsx` 使 `history→['skills','skill-detail']` 通过；`param-copy.ts` 双引号 key/8 语满足脚本正则；`params.ts`/`ui-state.ts` 新路径；实跑 verify-parity 360/0/0 exit 0 归档；G06 +6–8 + G07 +3 = +9–11 ≤22 行；G07 新 anchor `gate.f2-tsx-fn-over-100`（path/content/EXPECTED_ANCHORS 25/旧 TS 不触发、修后 TSX 触发实测） |
| 未关闭 R4-04 响应式 | §5.2/§6.3/§8.2/§12.9/§23 | `useElementWidth/useSplitNarrow` 改 callback ref，返回 `[ref,width]`/`[ref,narrow]`，晚挂载/卸载重观察；Skills `splitRef` 挂常驻 `.evo-skills-split`（窄屏隐藏 pane 不卸载）；删除 `@media (max-width:600px)`（改 `[data-layout=compact] .evo-head-actions`）；390/980-expanded 单栏+返回按钮+截图；`.evo-stat-link:hover` 浅绿底+accent 边 |
| R8-01 attachConfigForm 初始 form 未订阅/TDZ | §3.3/§12.9/§23 | `form` 初始 undefined，首次 `bind()` 对已存在 form 必 subscribe；cached 独立读取；hook `onChange` 直接读 configForms 最新快照（不引用 attachment）；测试覆盖初始 form ready→快照变化通知、attach 同步变化不 TDZ、seat/form 替换/dispose/真实宿主保存即时更新 |
| R8-02 类型闭合 | §4.2/§4.3/§4.4/§8.5/§12.9/§23 | 定义 `QueryHandle<T>`、`CommandHandlers<R>`、`CommandsHandle`、`ApprovalControl`；`CursorHandle<T>` 增 `retry()/retryMore()`；与 hooks/useCommands 返回逐项一致；Phase 0 overlay `tsc -b` 验证 |
| P2 R7-06 白话表一致 | §8.8/§12.8/§12.9/§23 | §8.8 `plainNoIssuesReason` 总表与 §8.7 统一为消费式（不得按 `; ` split；④ 整句优先；剩余未知段）；真实 `noIssuesOf` 组合单测 |
| P2 R7-10 旧口径 | §6.2/§12.9/§23 | tokens 字体注释改 `--dsh-font-family-text/code` 用户变量优先、`--dsw-*` 恒定义不可作 fallback；grep 旧口径=0 |
| P2 R8-03 Cursor 首帧 | §4.3/§8.6/§12.9/§23 | `EMPTY_CURSOR.loading=true`（无缓存首帧 loading，不闪空态）；有缓存用真实快照；Merge 首进/切队列首帧测试+截图 |
| 附加 | §8.1/§12.9/§23 | `hasUnknownAttention` 显式定义（四个注意项 count===undefined，不含 memoryEntries 等）；stat-link hover 目标色；R7-06/R7-10 P2 |

- Round 9 复评要求：**新的上下文独立 reviewer** 重新通读修订版，逐条核对未关闭 R6-10、R7-04、R4-04 与 R8-01…R8-02、R7-06、R7-10、R8-03 是否真正关闭、是否引入新矛盾；重点核对 §8.10 正文、callback ref/useSplitNarrow、attach 初始 form 订阅/TDZ、类型闭合、G06 alias/正则/G07 anchor、`EMPTY_CURSOR`、hasUnknownAttention；结论 PASS 才进入实现。Round 9 结果另存 `reviews/0.74.0-plan-round-9.md`。
## 24. Round 9 独立评审与修订记录（Round 9 → Round 10）

- **评审人**：`plan-reviewer-9`（新的上下文独立 reviewer，只读；通读全文 + 回执/目标 CSS/源码/DTO/门禁/TS 6.0.3 AST/类型小样；实跑 verify-budget/verify-parity）。
- **Round 9 结论**：`FAIL`（0 P0；未关闭 R6-10、R7-04、R4-04、R8-02 + R9-01、R9-02 共 6 项 P1；P2 R9-03…R9-05 共 3 项）。回执摘要见 `reviews/0.74.0-plan-round-9.md`。
- **Round 9 全部 P1/P2 修订落点**：

| 评审项 | 修订落点 | 关键变化 |
|---|---|---|
| 未关闭 R6-10 设置写链 | §8.10/§12.9/§12.10/§24 | `saveField(rowId: string, field, value: string|boolean)`：`rowId = card.row`（无 `row.id`；`runtime.configForms.get(rowId)`）；`busyFields` 不可变 Set + `busyRef` 入口 guard（同字段拒绝、不二次 mutate）、finally 只删当前 key、跨字段互不干扰；`fieldErrors` per-field；`resetField(card, field)` 同 busy/stale；`saveErrorText` 仅主显 `settings.save.stale`/`settings.save.failed`（原始 error 仅 console/tech）；`invalidateConfig(rowId)` 全部 7 行映射（evolution-approval/merge/skill-authoring/curator(含 health)/maintenance/review/memory + 未知；全合法 QueryTag）；单测/真实宿主保存/恢复/健康刷新 |
| 未关闭 R7-04 G06 | §2.2/§8.10/§12.8/§12.10/§24 | `hasView` 路径修正为 `join(srcRoot,'client','workbench','pages',...)`；`skills`=viewIds.skills && hasSkills；`skill-detail`=viewIds.skills && hasSkills && hasDetail（AND）；`history` 两项通过；参数文件统一 `client/i18n/param-copy.ts` + `client/models/params.ts`（§2.2/§8.10/§12.8 一致，无 param-model/param-copy 旧落点）；实跑 verify-parity 360/0/0 exit 0 归档 Phase 0 |
| 未关闭 R4-04 compact/narrow | §5.2/§5.3/§8.2/§12.10/§24 | Root Provider `WorkbenchLayoutContext` + `useWorkbenchCompact()`；Skills `narrow = compact || splitNarrow`；compact（900 rail≈844、1024 展开≈744、1100 展开≈820、390）只渲染单 pane+返回按钮；wide 容器 split<720 仍单栏；矩阵补 900/1024/1100/980(rail+expanded)/1440/390 × 10/14/22 × de/ru；无 viewport 布局查询 |
| 未关闭 R8-02 类型闭合 | §4.2/§4.3/§4.4/§5.2/§8.5/§12.10/§24 | `useSplitNarrow` 返回 `readonly [(node: HTMLDivElement|null)=>void, boolean]`；hooks 导入补 `makeT`/`attachConfigForm`/`ConfigFormSnapshotLike`/`WorkbenchUiState`/createContext/useContext；§8.5 定义 `ApprovalKind`、`ApprovalCardModel`；既有 `QueryHandle`/`CursorHandle`/`CommandHandlers`/`CommandsHandle`/`ApprovalControl` 保持；Phase 0 overlay `tsc -b` 归档 |
| R9-01 G07 判别锚点 | §12.8/§12.10/§24 | anchor 改顶层 JSX 表达式内 130 行箭头回调；TS 6.0.3 实测旧 `ScriptKind.TS` 0 函数/无 FN_OVER_100、TSX 132 行箭头/FN_OVER_100；`function BigTsx`/顶层内联 JSX 属性无判别力禁止；`EXPECTED_ANCHORS` 25 保留旧 TS anchor；Phase 0 旧/新双跑证据 |
| R9-02 维护状态归属 | §8.8/§12.10/§24 | `noIssues===true` clean 不读/不渲染 `noIssuesReason`；`noIssues===false` over/failed/不完整分支分开，不完整条 `.evo-banner.warn`+`plainNoIssuesReason`（消费式；clean/bounded/unreadable+over+failed 真实 `noIssuesOf` 单测） |
| R9-03 CSS `//` | §6.3/§12.10/§24 | compact 规则 `//` → `/* … */`；CSS 样例无 `//`；design-guard/样例解析 |
| R9-04 stat hover/hint | §6.2/§6.3/§12.10/§24 | `--evo-stat-hover-bg:#fcfdfc`（暗 rgba(255,255,255,.04)）；hover `border-color: var(--evo-accent-line)` + 该 token（对齐目标 #fcfdfc）；`.evo-stat.is-stacked .evo-stat-hint` min-height:calc(2*1.45em)+text-wrap:balance+normal break，窄容器 `@container evo-main 760` 下 anywhere 防溢出 |
| R9-05 merge 人类 summary | §8.5/§12.10/§24 | `parseApprovalMergeRow` 增 `humanSummary` + 「…」source 提取；人类 summary 主区保留；「发布核查清单」→标题“合并「发布核查清单」到 r20-demo”；无「」generic 标题+人类摘要；机器摘要省略/tech；三态夹具+单测 |
| 附加 | §6.2/§8.10/§12.10/§24 | G06/G07 scripts 预算 +10–12 ≤22；§2.2 同步；`--evo-stat-hover-bg` 入 tokens；无旧路径/旧口径 |

- Round 10 复评要求：**新的上下文独立 reviewer** 重新通读修订版，逐条核对未关闭 R6-10、R7-04、R4-04、R8-02 与 R9-01…R9-02、R9-03…R9-05 是否真正关闭、是否引入新矛盾；重点核对 §8.10 写链 rowId/busy/tags、G06 的 `client/` 路径/AND/param 落点、compact→narrow、类型闭合与 `tsc -b`、G07 顶层 JSX anchor 实测、维护 clean/incomplete 归属、人类 merge summary；结论 PASS 才进入实现。Round 10 结果另存 `reviews/0.74.0-plan-round-10.md`。
## 25. Round 10 独立评审与修订记录（Round 10 → Round 11）

- **评审人**：`plan-reviewer-10`（新的上下文独立 reviewer，只读；通读全文 + 回执/源码/平台/目标 CSS；TS 6.0.3 内存解析）。
- **Round 10 结论**：`FAIL`（0 P0；未关闭 R6-10、未关闭 R9-02 共 2 项 P1；P2 R10-01…R10-04 共 4 项）。回执摘要见 `reviews/0.74.0-plan-round-10.md`。
- **Round 10 全部 P1/P2 修订落点**：

| 评审项 | 修订落点 | 关键变化 |
|---|---|---|
| 未关闭 R6-10 并发 revision | §8.10/§12.10/§12.11/§25 | `saveField`/`resetField` 不读/不传显式 expectedRevision：`await form.mutate(saveOps(field,text))`、`await form.mutate([unsetOp(field)])`；平台用 `expectedRevision ?? pendingRevision ?? 当前快照`；同卡不同字段并发经平台队列 R→R+1→R+2 均成功无 stale；外部冲突仍 false→stale；busyRef 仅同字段 guard；revision-fenced fake（显式旧 R 反证）+ 真实宿主连续两字段/开关测试 |
| 未关闭 R9-02 维护部分原因 | §8.8/§12.11/§25 | 独立谓词 `hasPartialReason = failed.length>0 || reportFacts.health.scan.truncated===true`（与 over 独立）；纯 over 完整扫描不显示 incomplete；`parseNoIssuesClauses` 消费式（④ 整句优先、不 naive split）；`plainNoIssuesReason`/`plainPartialNoIssuesReason`；clean 不读 reason；真实 `noIssuesOf` clean/bounded only/bounded+over/unreadable+bounded/over only/unreadable+over+failed 六态单测，④ 孤立断言 |
| R10-01 Settings draft/helper | §8.10/§12.11/§25 | `drafts: Record<field.key,string>` per-field 存/清；A 保存不清 B 草稿；成功/恢复默认清当前；`saveErrorText(t, raw?)` 实际被 catch 使用（raw console/不主显）；stale/failed key 完整；无未用 helper |
| R10-02 InstallScopeHost | §3.2/§12.11/§25 | `InstallScopeRow` 直接 import 独立文件；`props.subject===undefined ? {} : { subject: props.subject }` 条件展开满足 exactOptionalPropertyTypes；overlay `tsc -b` 覆盖 |
| R10-03 G06 Phase 0/3 时序 | §12.8/§12.11/§13.2/§25 | G06 旧/新双路径（catalog 新旧、param-copy/params/ui-state 新优先旧 fallback、hasView 旧 views 兼容 + 新 pages AND）；Phase 0 旧树更新脚本后实跑 360/0/0 exit 0 归档；Phase 3 新树再跑 360/0/0 归档；无 pending 窗口；scripts G06 +10–12 + G07 +3 = +13–15 ≤22 |
| R10-04 窄屏返回焦点 | §8.2/§12.11/§25 | `rowRefs` Map + `backFocusRef` + `useLayoutEffect` 聚焦原选中行（回退搜索框/列表标题），只聚焦一次；390/980-expanded activeElement/Tab 续接；宽屏无返回 |
| 附加 | §2.2/§12.10/§13.3/§25 | scripts 预算同步 +13–15；§13.3 “当前 Round 4”改“当前 Round 11”；G06/G07 证据链；Phase 0/3 退出标准加 G06 双跑证据；`hasView` AND 表达式与双路径 |

- Round 11 复评要求：**新的上下文独立 reviewer** 重新通读修订版，逐条核对未关闭 R6-10、未关闭 R9-02 与 R10-01…R10-04 是否真正关闭、是否引入新矛盾；重点核对 `form.mutate` 不传 revision、并发不同字段测试、维护 partial 谓词/六态、draft/saveErrorText、InstallScopeHost、G06 双路径 Phase0/3 证据、窄屏返回焦点；结论 PASS 才进入实现。Round 11 结果另存 `reviews/0.74.0-plan-round-11.md`。
## 26. Round 11 独立评审与修订记录（Round 11 → Round 12）

- **评审人**：`plan-reviewer-11`（新的上下文独立 reviewer，只读；通读全文 + 回执/平台 rc.4/源码/DTO/目标 CSS/TS 6.0.3 + @types/react 19.3.2 内存类型/AST 实测）。
- **Round 11 结论**：`FAIL`（0 P0；3 项 P1：R11-01…R11-03；4 项 P2：R11-04…R11-07）。回执摘要见 `reviews/0.74.0-plan-round-11.md`。
- **Round 11 全部 P1/P2 修订落点**：

| 评审项 | 修订落点 | 关键变化 |
|---|---|---|
| R11-01 类型闭合 | §3.2/§5.3/§8.5/§12.12/§26 | `withRuntime` 改 `createElement(RuntimeProvider, { runtime, children: node })`；`badges: Partial<Record<WorkbenchViewId, number>>`；`ApprovalCardModel`/`ApprovalKind`/`QueryHandle`/`CursorHandle`/`CommandHandlers`/`CommandsHandle`/`ApprovalControl` 已定义；InstallScopeHost 条件展开；overlay `tsc -b` 覆盖入口/壳/模型并归档 |
| R11-02 QueryClient `stale` | §4.1/§12.12/§26 | `start(entry, mode)` 进入即 `entry.stale=false`（成功/失败均保持 false；失败无 data→failed re-retain 不自动重试）；测试 `invalidate→成功→release→re-retain` 不二次 load、`invalidate→失败→release→re-retain` 不自动 load（需 retry/refresh）、`refresh→release→re-retain` 不 load |
| R11-03 Skills wide+splitNarrow | §6.3/§8.2/§12.12/§26 | `.evo-skills-split` 输出 `data-narrow={narrow ? 'true':'false'}`；`.evo-skills-split[data-narrow="true"]` 及 aside/detail 全宽规则（不依赖 compact）；wide+splitNarrow（workbench 860–923/main 656–719、1140–1204 expanded、980 rail）单 pane 全宽无空白/无叠排；矩阵加 860/880/900/924、656/676/696/720、1140–1204；断言 aside.width===main.width、无溢出、截图 |
| R11-04 审批术语/技术详情 | §8.5/§9.1/§12.12/§26 | `approval.tech.title`“变更说明”为唯一可见折叠标题；技能人类摘要行 techText=完整人类摘要（不重复 raw/摘要原文）；merge 人类摘要主区原文、tech 仅中性“计划原文”；机器/系统/memory/other 用中性 `approval.tech.planField`（计划原文）/`approval.tech.summaryField`（摘要原文）；删除“原始摘要/原始计划”可见 label（§9 保留“不用原始摘要”约束）；COPY/测试断言不出现“原始摘要” |
| R11-05 Diagnostics 摘要口径 | §8.9/§12.12/§26 | `summary` 通过/警告/失败/未知取**派生六行 `rows[].status` 计数**；`diagnostics` entries>0 → 行 warn + 摘要警告+1（原始 fact 恒 ok 不再直接统计）；0 条 5/0/0/1，>0 单测/夹具/截图 |
| R11-06 禁用态对比度 | §6.2/§12.12/§26 | WCAG 1.4.3/1.4.11 inactive UI components 豁免：`:disabled`/禁用态控件（disabled ink/bg≈1.98:1）排除出 4.5/3 断言、保留目标禁用外观；非禁用 default/hover/pressed/pill/badge 仍测；禁用语义 `disabled`/`aria-disabled`、不只靠颜色；contrast 测试注释写明 |
| R11-07 窄屏选行→详情焦点 | §8.2/§12.12/§26 | `detailFocusSeq` + `onSelectRow`（窄屏点击/Enter/Space 选中→+1）；`SkillDetail focusSeq={narrow ? detailFocusSeq : 0}`，`useLayoutEffect` 聚焦详情 h2/返回按钮，只一次不抢 Tab；宽屏保持行焦点；`openSkill` 壳仍 focusRequest；390/980-expanded activeElement/Tab 续接、返回按 R10-04；宽屏不触发 |

- Round 12 复评要求：**新的上下文独立 reviewer** 重新通读修订版，逐条核对 R11-01…R11-03（P1）与 R11-04…R11-07（P2）是否真正关闭、是否引入新矛盾；重点核对入口/壳/模型 `tsc -b`、QueryClient `stale` 清除与三态测试、Skills `data-narrow` 全宽/矩阵、审批“变更说明”与中性 tech 标签、Diagnostics 派生摘要、disabled WCAG 豁免、窄屏选行焦点；结论 PASS 才进入实现。Round 12 结果另存 `reviews/0.74.0-plan-round-12.md`。
## 27. Round 12 独立评审与修订记录（Round 12 → Round 13）

- **评审人**：`plan-reviewer-12`（新的上下文独立 reviewer，只读；通读全文 2,792 行 + 回执/源码/平台/目标 CSS；TS 6.0.3 + @types/react 19.3.2 按 overlay 选项内存编译）。
- **Round 12 结论**：`FAIL`（0 P0；未关闭 R11-01 + R12-01 共 2 项 P1；P2 R12-02…R12-06 共 5 项）。回执摘要见 `reviews/0.74.0-plan-round-12.md`。
- **Round 12 全部 P1/P2 修订落点**：

| 评审项 | 修订落点 | 关键变化 |
|---|---|---|
| 未关闭 R11-01 类型闭合 | §5.2/§5.3/§12.13/§27 | `badges` 改条件赋值（不向 `Partial<Record<WorkbenchViewId, number>>` 写 undefined；TS2375/TS7053）；hooks import 补 **`useRuntime`**（from `./runtime.tsx`）；withRuntime children、InstallScopeHost 已修；Phase 0 overlay `tsc -b`（strict/noUncheckedIndexedAccess/exactOptionalPropertyTypes/noUnusedLocals/Parameters）覆盖 index/RuntimeProvider/withRuntime/hooks/WorkbenchRoot/SettingsHost/InstallScopeHost/Button/Approval/PageFrame 并归档零错误输出 |
| R12-01 Button 类型 | §7.1/§12.13/§27 | `ButtonProps` 补 `readonly type?: 'button' \| 'submit' \| 'reset'`（Omit 后补回，解构不再 TS2339）；默认 button；同一轮 `tsc -b` |
| R12-02 merge 标题 | §8.5/§9.1/§12.13/§27 | `approval.kind.mergeTitle`=“合并「{sources}」到 {target}”（目标名不加「」，对齐 mockup L403）；generic “合并到 {target}”；示例/§24 同步 |
| R12-03 系统 action techText | §8.5/§12.13/§27 | 技能分支 `techText = humanSummary ? rawSummary : rawFields.join('\n')`（systemAction 即使 rawSummary 非机器句也保留中性“计划原文/摘要原文”；仅 humanSummary 作主摘要）；system action×人类/非机器、×机器、human summary 三态单测 |
| R12-04 焦点自洽 | §8.2/§12.13/§27 | 单一本地 `detailFocusSeq` + `bumpDetailFocus`；shell focusRequest 由 `handledShellSeqRef` 判重→窄屏 bump→clearFocus；SkillDetail 仅单一 `focusSeq={narrow ? detailFocusSeq : 0}`，effect `focusSeq>0 && !==lastFocusedRef` 聚焦 h2/返回按钮只一次；删除 focusDetail/onFocusSettled；L1677 点击改 onSelectRow；宽屏保留行焦点；390/980-expanded 测试、返回 R10-04、壳 openSkill 窄屏聚焦 |
| R12-05 对比度历史口径 | §11.1/§12.4/§21/§12.13/§27 | R3-10 行统一为“非禁用 default/hover/pressed + pill/badge；:disabled 按 WCAG inactive 豁免不入 4.5/3”；§11.1 增 contrast.test.ts 行（纯 token、禁用豁免注释、非禁用不达标调 token） |
| R12-06 PageFrame 分层 | §2.2/§7.2/§12.13/§27 | PageFrame 归 `workbench/PageFrame.tsx`；ui 行移除 ViewFrame/PageFrame（ui 只 import react/本地样式/纯格式化类型、不 import workbench/runtime）；workbench 行加入；总预算 9,650 不变 |

- Round 13 复评要求：**新的上下文独立 reviewer** 重新通读修订版，逐条核对未关闭 R11-01、R12-01 与 R12-02…R12-06 是否真正关闭、是否引入新矛盾；重点核对 badges 条件赋值/useRuntime import/Button type 的 overlay `tsc -b`、merge 标题 target 无「」、系统 action techText、单一 detailFocusSeq/handledShellSeqRef/SkillDetail props、contrast 历史行与 §11.1、PageFrame 归属与预算；结论 PASS 才进入实现。Round 13 结果另存 `reviews/0.74.0-plan-round-13.md`。
## 28. Round 13 独立评审与修订记录（Round 13 → Round 14）

- **评审人**：`plan-reviewer-13`（新的上下文独立 reviewer，只读；通读全文 + 回执/源码/平台/目标 CSS；TS 6.0.3 + @types/react 19.3.2 按 overlay 真实选项内存编译）。
- **Round 13 结论**：`FAIL`（0 P0；R13-01、R13-02 共 2 项 P1；P2 未关闭 R12-04；0 新 P2）。回执摘要见 `reviews/0.74.0-plan-round-13.md`。
- **Round 13 全部 P1/P2 修订落点**：

| 评审项 | 修订落点 | 关键变化 |
|---|---|---|
| R13-01 `ConfigFormSnapshotLike` 导入 | §3.3/§5.2/§12.14/§28 | hooks.tsx 改 `import type { ConfigFormSnapshotLike } from '../platform/context.ts'`；`platform/config-forms.ts` `import type`/可选 re-export；消除 TS2459/TS2305；全 src overlay `tsc -b` 证据要求 |
| R13-02 `platform/seats.ts` 未用 `SlotsSeat` | §3.1/§12.14/§28 | seats 导入改为 `import type { ClientContext, LocaleSeat } from './context.ts'`；消除 noUnusedLocals TS6196；SlotsSeat 仍由 context 供 slots seat |
| 未关闭 R12-04 文档收尾 | §5.3/§8.2/§12.14/§28 | L1184 旧 `focusDetail`/`onFocusSettled` 接线改单一 `focusSeq` + `handledShellSeqRef`/`clearFocus`；L1682 正文“`focusDetail` 时…后清请求”改 `narrow && focusSeq>0 && focusSeq!==lastFocusedRef.current` 聚焦 h2/返回按钮、写 ref、不直接清请求；`onFocusSettled` 仅保留 PageFrame；旧接线 grep 为 0 |
| 类型回归确认 | §12.14/§28 | R12-01 Button type、badges 条件赋值、useRuntime import、withRuntime children、InstallScopeHost 条件展开均保留；Phase 0 全 src overlay `tsc -b` 归档零错误输出（不只片段） |

- Round 14 复评要求：**新的上下文独立 reviewer** 重新通读修订版，逐条核对 R13-01、R13-02、未关闭 R12-04 是否真正关闭、是否引入新矛盾；用 overlay 真实选项（全 src 优先）复核 `hooks.tsx`（ConfigFormSnapshotLike/useRuntime/attachConfigForm 等导入）、`platform/seats.ts`、`focusDetail`/`onFocusSettled` 残留、L1187/L1685 焦点规则；并确认 R12-01…R12-06 与 R11-01 类型/设计不回退；结论 PASS 才进入实现。Round 14 结果另存 `reviews/0.74.0-plan-round-14.md`。
## 29. Round 14 独立评审与修订记录（Round 14 → Round 15）

- **评审人**：`plan-reviewer-14`（新的上下文独立 reviewer，只读；通读全文 + 回执/源码/平台/目标 CSS；TS 6.0.3 + @types/react 19.3.2 按 overlay 真实选项对 36 个方案代码文件内存复编译）。
- **Round 14 结论**：`FAIL`（0 P0；R14-01 新 P1；P2 R14-02…R14-05；R13-01、R13-02、未关闭 R12-04 全部已关闭；R12-01…R12-06/R11-01 无回退）。回执摘要见 `reviews/0.74.0-plan-round-14.md`。
- **Round 14 全部 P1/P2 修订落点**：

| 评审项 | 修订落点 | 关键变化 |
|---|---|---|
| R14-01 `core/commands.ts` TS1024 | §4.4/§12.15/§29 | `CommandDef.run` 去掉接口方法 `readonly`（`run(api: ClientApi, params: P): Promise<Result<R>>`；或属性写法）；36 文件按 overlay 选项复编 exit 0；Phase 1 退出整树 `tsc -b` 覆盖 core/commands.ts 并归档零错误输出 |
| R14-02 代码围栏/占位 | §5.1/§5.2/§8.5/§12.15/§29 | hooks 续段补 ` ```tsx ` 围栏（R14-02 注释另起行）；删除重复 `useConfigForm` 占位（指向 §3.3 真实现）；`createUiStore` 完整浅合并实现；`firstClause` 完整实现（首子句去尾标点）；复制即可编译 |
| R14-03 config-forms 导入注记 | §3.3/§12.15/§29 | 注记/代码块顶部写明从 `./context.ts` 导入 `ClientContext, ConfigFormLike, ConfigFormsSeat, ConfigFormSnapshotLike` 四类型（可 re-export ConfigFormSnapshotLike）；hooks 直接从 context 导入该类型 |
| R14-04 tsc 证据时序 | §12.13/§12.14/§13.2/§12.15/§29 | 整棵 `src` overlay `tsc -b` 零错误输出移到 **Phase 1 退出**（新增 Phase 1 退出标准）；Phase 2/3 每次退出门禁重跑；Phase 0 仅 TSX spike + 旧树基线 tsc |
| R14-05 ErrorBoundary/ViewBoundary | §2.2/§5.3/§7.1/§12.15/§29 | `ui/ErrorBoundary.tsx` 通用 class；`workbench/ViewBoundary.tsx` 包装（ErrorBoundary + view key/runtime reset）；§2.2 ui 行保留 ErrorBoundary、workbench 行改列 ViewBoundary.tsx（不重复计行）；§5.3/§7.1 命名对齐 |

- Round 15 复评要求：**新的上下文独立 reviewer** 重新通读修订版，逐条核对 R14-01、R14-02…R14-05 是否真正关闭、是否引入新矛盾；重点用 overlay 真实选项复编（含 core/commands.ts、hooks 围栏、config-forms 导入、createUiStore/firstClause、ErrorBoundary/ViewBoundary）确认零 TS 错误；确认 Phase 1 退出整树 tsc 证据、§13.2 Phase 0/1/2/3 时序；结论 PASS 才进入实现。Round 15 结果另存 `reviews/0.74.0-plan-round-15.md`。
## 30. 最终评审结论（Round 15 · PASS）

- **最终评审**：`plan-reviewer-15`（上下文独立、只读；通读全文 + 回执/源码/平台/目标 CSS；TS 6.0.3 + @types/react 19.3.2 按 overlay 真实选项复编 36 文件面）。**结论：PASS（0 P0；0 P1；3 项非阻塞 P2 可选）**。完整回执见 [reviews/0.74.0-plan-round-15.md](reviews/0.74.0-plan-round-15.md)。
- **评审轨迹**：Round 1–14 均为 FAIL（每轮全部 P1/P2 已在正文修订并映射记录于 §16–§29），Round 15 为新的上下文独立 reviewer 复评 PASS；最终回执为唯一 PASS 结论，历史回执不改。
- **可选非阻塞 P2（R15-01…R15-03，供实现前顺手清理，不阻断）**：
  - **R15-01**：宽屏跨页壳 `openSkill`（源按钮已卸载）与“宽屏 activeElement 保持行”的措辞/测试边界；建议区分页内选行与壳 `openSkill`（宽屏壳 `openSkill` 也把焦点交给选中行/详情标题，或收窄 §8.1 文案与测试断言）。
  - **R15-02**：历史映射行中“Phase 0 overlay `tsc -b`”旧措辞与 §12.15 围栏“L1096”行号笔误（实际 L1113）；以 §12.13–§12.15/§13.2 的 **Phase 1 退出** 整树 `tsc -b` 零错误证据为准（Phase 2/3 每次退出门禁重跑）；实现前可顺手清理历史行。
  - **R15-03**：`MergeQueue` 建议归属 `core/cursor.ts`/`core/queries.ts` 并由 `workbench/ui-state.ts` import/re-export（避免 core 反向依赖 workbench）；`tryKeyOr`、`MergeBodyTextModel`、`OverviewStatModel`、`OverviewAttention` 等列出定义位置；实现期补齐符号归属即可。
- **交付边界**：本方案阶段**未修改任何产品代码、未提交 commit**；仅新增/修订 `audits/0.72.3-ui-refinement/` 下设计与审计文档（DESIGN-v2、IMPLEMENTATION-ANALYSIS、IMPLEMENTATION-PLAN、mockups 版本行、reviews/0.74.0-plan-round-1…15）。进入实现前仍需按 §13.2 Phase 0 完成 DCR-REQ-01 书面批准、缺口 owner 签认、TSX spike、G06 双路径/G07 判别 anchor/整树 `tsc -b`/G01–G08 实测证据归档。

## 31. 实现期与验收记录（0.74.0，2026-12-21）

> 本节记录实现期真实结果与对方案的已知偏离/更新；不修改前文 Round 15 设计基线。

### 31.1 已落地
- **新 client 重写并切换**：`src/client/{core,platform,models,i18n,styles,ui,workbench}` 共 76 个文件、7,448 行（DCR-REQ-01 内）；旧 top-level client 实现（adapters/api/context/errors/format/landing/shell/store/styles/transport 旧版、views/*、settings/*、ui/{hooks,primitives}.ts、旧 catalog.*.ts）已删除，仅保留 `transport-browser.ts`（G05 唯一 fetch 适配器）；旧 client 测试替换为 8 个新测试文件 43 条（query/cursor/commands/platform/models/i18n/design-contrast/settings-save/contract）。
- **后端共享改动**：新增纯 `shared/authoring-limits.ts`（60）、`shared/frontmatter-locate.ts`（定位/displayBodyText，无 yaml）；`shared/frontmatter-block.ts` 重导出；`rows/runtime.ts` 改用 `displayBodyText`；skill-doc 24 tests 通过。
- **i18n**：`catalog/pages.ts` 826 中文源 key ×8 语种（238 条精确命中 0.73 旧 reviewed 行直接复用，588 条 5 批翻译；0 缺译、0 占位符错位、非 ja 无汉字）；列主序换行表；新增 `、`/`；` 分隔符与维护/审批计数专用行；修复 health dims/curator plain summary/result reason 的硬编码中文与字符串手术（clean 分支不读 noIssuesReason 已单测）。
- **构建**：`build-client.mjs` 增 `minify:true`（tsdown 选项）；client body 760.22 kB raw / 210.53 kB gzip；overlay `tsc -b`/build-lib exit 0；全量单测 **593/593 pass**（139 files，176.2s；`full-tests-074-final2.log`）。
- **门禁**：budget exit 0（client 7,448/10,000、shared 2,686/2,712、scripts 7,393/8,000、tests 22,274/55,000、ge80 27/30、over100 0）；parity 360 requirements / 0 pending / 0 violations；platform-contract exit 0；structure PASS；expiry 0.74.0 PASS；generated PASS；mutations 25/25 killed；证据 `evidence/0.74.0-gates.json`。
- **真机走查**：rc.4 隔离 host（`home-fixture-074` seeded r20-demo；`home-dev-074` empty）10 页全渲染、loading 0、errors 0、console errors 0、Evolution query HTTP 200；真实交互：approval 预览 diff（2 文件/2 段）、批准 stale → 自动转“需要重新暂存”（不再给批准）、设置 approvalConfirm auto→ask 保存成功并出现“已保存/已修改/恢复默认”、打开诊断关闭设置并打开诊断页且焦点到 `.evo-page-title`、平台语言切 en 后全页/设置英文、390×844 五页无横向溢出。截图归档 `evidence/0.74.0-screens/{zh,en,zh-empty,narrow}`（46 张 + 有效 diff 预览）；`evidence/0.74.0-realhost.json`。

### 31.2 实现期新事实/修订（与 §8/§12 旧行不一致处以此为准）
- **MergeRow 无 `operationCount`**（contract 实查）：§8.6“操作数仅真实 row.operationCount”不适用 Merge；合并卡不渲染操作数。`MergeRow.actions` 后端 1.0 恒 `[]`，决定按钮由 `queue==='pending' && !expired && state==='pending'` + session 失败提示门控；过期/跳过无决定按钮。
- **approvalConfirm 是 select `auto|ask`**，不是 boolean；确认交互为 armed（再点一次批准）；config snapshot 缺失时按安全侧 `ask` 处理（enabled 缺失按未知不臆断 true）。
- **审批过期/失效**：过期只保留 reject/cancel（按 row.actions）永无 approve/restage/preview；stale 只给 restage/preview；notApplicable 保留 reject/cancel/preview；PROPOSAL_STALE 失败后在页面本地 override 成“需要重新暂存”，PROPOSAL_EXPIRED 本地标过期（真机已验前者）。
- **维护六态**：clean 分支不读取/渲染 `noIssuesReason`（getter 抛错单测）；partial 仅由 failed>0 或 reportFacts.health.scan.truncated 触发，与 over 独立；纯 over 完整扫描不显示 incomplete；修复了 `signalSummary` 对已译串做中文 replace 的问题（改用专用模板行）。
- **健康信号中文名**：可见 5 项按目标稿“重复技能组/同前缀聚集/使用记录/正文时间戳密度/描述长度”，隐藏 8 项“正文体量/重复标题/过长行/缺少指引/引用可达性/使用需求/名字过窄/质量偏低”；§L2131 旧名以本节为准。
- **命令 notice**：中文源串作 noticeKey（i18n 表覆盖），不使用旧 semantic key；maintenance/cancel/cooldown/run-expired 等 outcome 按真机 ack 形状处理（skipped 字段/ok:false+code）。
- **诊断派生**：migration none/active/null 均按正常（不直接透传 fact status）；runtime.diagnostics 恒 ok，按 detail `N diagnostic entry(ies)` 派生 warn/ok；host 恒 unknown；params 分组取真实 DTO 顺序。真机 fixture 实测 99 行、5 ok/0 warn/0 fail/1 unknown、9 服务可用+1 未启用、2 命令、rev60/events208 等真实值。
- **设置保存**：`settings-ops.ts` 纯函数保存/恢复：绝不传显式 expectedRevision，`accepted!==true` 判 stale；busyRef 入口 guard + per-field busy/draft/error；成功后 invalidate params+领域 tags；真实 rc.4 configForms 保存验证通过。
- **bundle**：DCR-REQ-02 待用户批准（760.22/210.53 vs 673.57/183.48），详见 PHASE0-APPROVALS §5 与 evidence/0.74.0-bundle.json；未批不发布。
- **mockup**：版本行已更新为 `版本 0.74.0`；静态 mockup 的 settings 3 图未重拍（以真机 settings 截图为准）；未修改 DESIGN-v2 基线。

### 31.3 未关闭/待用户
1. DCR-REQ-02 决定；2. npm-publish 0.74.0 批准与 2FA；3. 发布后 registry fresh profile + rc.4 真机复验；4. ja/es/fr/de/ru/pt 逐语种真机截图未做（单测覆盖 8 语种完整/占位符/非 ja 无汉字）；5. mockup 静态 settings 3 图未重拍。

### 31.4 独立复核与修复记录（2026-12-21 晚）

- **review-code（独立只读）首轮 FAIL**：P0 构建产物缩进破坏 825/826 个 pages key 的查找（minify 后多行模板字符串被 artifact() 每行加 \t\t，旧测试只编译源码不验产物）；P1 approvalConfirm 布尔比较错误导致 ask 从不 armed；P1 review 把所有 health.warn 说成描述偏长。主会话修复：build-client artifact 不再改 body 行（重建后新 Chrome profile/禁缓存/新导航实测英文页 10 页 UI 汉字 0、15 次 query 200、errors 0）；confirm 改为 `form === undefined || approvalConfig !== 'auto'`；review 仅在存在同技能 `health.signal.description_chars` 时用描述文案，否则通用引导并加测试；P2 补齐 10 个缺失字面量 key + 4 个预览不可用 key + 2 个通用健康警告 key + overrides.ts（EN '{n} 次'→'{n}×'、Runtime: 空格、overview 提示句）；i18n 测试改为扫描全部 726 个字面量 t() key（不再只扫中文）；预览 stale 显示白话、raw 仅技术详情；去重复“收起预览”；Memory 1 起编号；平铺 4 个 manifest、release-common 与 gen-registry 同步 0.74.0；stale README/gen 注释修订。验证：593/593 tests、budget/parity/platform/structure/expiry/generated/mutations(25/25) 全 exit 0、verify-release-artifacts exit 0；最终 bundle 760.22 kB raw / 210.53 kB gzip（DCR-REQ-02 仍待用户批准，不自行放行）。
- **review-ui（独立多模态）首轮 NOT PASS**：P0 390px 紧凑导航隐藏页面名、参数总览 7 列压碎、空态证据被平台登录/加载污染；P1 英文 stat 值掉行/头动作换行后左对齐/胶囊与单位折行、诊断列挤压、预览 raw PROPOSAL_STALE 与“稍后重试”、Memory 0 起编号、若干英文复数/空格。已修：compact 隐藏 group title 保留 item label（390 实测 10 个 label 可见）；表格 min-width + 容器内横向滚动（390 params wrapper 351 / scrollWidth 960、文档无溢出）、doctor 固定列宽、短列 nowrap、table-head 不折行、pill nowrap、head-actions margin-left auto、stat 值不折行且标签可折、unit nowrap；stale 预览白话+raw 折叠；Memory 1 起；EN 复数/空格 overrides。空态在 host 预热后重拍：zh-empty 10 页 loading 0/errors 0（无登录弹层）；固定构建中文/英文/窄屏截图重拍于 final-074-fixed/ 并归档。保留并记录的 DTO 语义差异：health dims 的 300 字来自 healthRows.bodyChars（全文），skills 的正文 43 字来自 skillsList.bodyChars；不静默改数，见 STATE/COPY。仍属未声称：非空 merge-pending/维护告警/curator 计划视觉、暗色/10-22px/自定义字体、6 语种逐语种截图（P2/证据缺口）。