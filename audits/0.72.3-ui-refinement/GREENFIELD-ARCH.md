# 0.74.0 Greenfield 架构（实施基线）

权威设计：[IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md) §2–§11；本文件是实施时的模块/依赖/边界速查，不替代方案；任何偏离先改方案并记录评审，不静默漂移。

## 1. 分层与依赖方向

```
index.ts (Cordis apply / slots / locale / styles / runtime 生命周期)
  └─ workbench/  runtime.tsx · hooks.tsx · ui-state.ts · WorkbenchRoot.tsx · PageFrame.tsx · pages/* · settings/*
        ├─ ui/            纯展示原语/样式（只 import react + 本地样式/纯格式化类型；不 import core/platform/api/workbench）
        ├─ platform/      纯端口：context.ts seats.ts transport.ts config-forms.ts chat.ts layout.ts（不 import react；可由 Node 测）
        ├─ core/          纯 TS：api.ts transport.ts errors.ts query.ts cursor.ts commands.ts format.ts diff.ts landing.ts raw.ts queries.ts
        ├─ models/        纯 TS：DTO→视图模型；不 import react/platform/core/api（只 import shared 纯常量/契约类型）
        └─ i18n/          纯 TS：rows.ts index.ts catalog/*.ts param-copy.ts；不 import react
client/transport-browser.ts  唯一可读 globalThis.fetch / window.__DSH_TRANSPORT__（保持旧顶层路径，G05）
```

- `core/`、`models/`、`i18n/`、`platform/`、`shared` 纯模块必须可在 flat 仓 `node --test` 直接执行（`shared/frontmatter-locate.ts`、`shared/authoring-limits.ts` 不引入 yaml）。
- 所有领域 React hooks 集中在 `workbench/hooks.tsx`；`useRuntime/RuntimeProvider/useLang/useT` 在 `workbench/runtime.tsx`。
- 页面不在 JSX 内做业务映射/文案猜测；DTO 映射在 `models/`，文案走 `i18n` key。
- 不新增 runtime 依赖；React/ReactDOM 由平台外部提供（`build-client.mjs` externals）。

## 2. 模块职责与关键不变量

| 模块 | 职责 | 关键不变量 |
|---|---|---|
| `platform/context.ts` | 平台 seat 结构类型（slots/locale/configForms/sessions/uiWorkspace 等） | 不 import React；slot 组件类型 `(props: never) => unknown`；`ConfigFormSnapshotLike` 在此声明 |
| `platform/seats.ts` | `readSeat<T>` / `createLanguageReader` / `createSessionIdReader` | 只导入 `ClientContext, LocaleSeat`；缺 seat 返回 undefined；locale 变化可订阅 |
| `platform/transport.ts` | transport seat 归一化/协商（`evolutionClientTransport`/`evolutionTransport`）、`callRoute` | 不裸 fetch；仅 `src/client/transport-browser.ts` 读 fetch/全局 transport |
| `platform/config-forms.ts` | `ConfigFormsPort`、`createConfigFormsPort`、`attachConfigForm`（纯端口） | 初始 form 缓存 snapshot、`bind()` 对已存在 form 必订阅；晚 adopt/替换/移除可自愈；无 TDZ |
| `platform/chat.ts` | `ChatPort`：新建会话/追加草稿/复制引导语 | 有 prompt 用 `whenDraftExists:'append'`；无 prompt keep；`workspaces.list` 预检 `ready+items=[]`→`no-workspace`；不把失败/阻塞报成功 |
| `platform/layout.ts` | `LayoutPort.selectPanel` 可选包装 | 缺省/throw 返回 false；不抛到 UI |
| `core/query.ts` | 纯 `QueryClient`：retain/release/refresh/retry/invalidate/subscribe | `start()` 入口即 `stale=false`；单飞；generation 守卫旧响应；observed invalidate 保留式刷新、unobserved 删除；LRU 128 仅 observers=0 裁 |
| `core/cursor.ts` | 纯 `CursorCache`：refresh/loadMore/retry/retryMore | refresh 保留旧页、首页成功原子替换、失败保留旧页+refreshFailure；抢断 loadMore 清 loadingMore/moreFailure；`EMPTY_CURSOR.loading=true`；`MergeQueue` 等 core 类型归属此处（R15-03） |
| `core/commands.ts` | `CommandDef`（`run` 方法签名无 readonly）、`CommandHandlers`、`CommandsHandle`、outcome/failureInvalidate/失效 | 仅 `def.run` reject 归 server failure；outcome/invalidate/handler 异常各自 catch/log；失效必执行 |
| `core/api.ts` | `createClientApi`：query/command 调 v1 route；`ClientApi` | 只有真实 op；不伪造字段；取消 signal 透传 |
| `core/transport.ts` | `callRoute` 超时/取消/错误分类/协议校验 | 不裸 fetch；无 transport 返回 `unavailable` 失败 |
| `models/*` | 领域纯映射：overview/skills/memory/review/approval/merge/curator/maintenance/health/diagnostics/params/settings | 只读真实 DTO；缺口按 §12 降级，不造字段；统一模型类型 |
| `i18n/*` | 8 语种 rows；`translate/makeT/fillTemplate/hasMessage`；44 字段 param-copy | 每 key × 8 语种非空；en 回退；未知 key 返回 key；`PARAM_COPY.fields` 双引号 key 且 44×8、`fields` 先于 `values` |
| `ui/*` | Button/Switch/Pill/Tabs/TechDetails/EmptyState/Notice/Stat/Field/icons/ErrorBoundary 与样式 | 纯展示；`ButtonProps.type?`；全站 `type=button`；无裸 hex（tokens 例外）；无 `!important` |
| `workbench/ui-state.ts` | UiStore（shallow merge；值未变不通知；listeners 快照）、`WorkbenchUiState`、`INITIAL_UI_STATE` | 导入/重导出 core 的 `MergeQueue`；不重复定义 |
| `workbench/runtime.tsx` | Runtime 组装（api/query/cursor/commands/uiStore/scrollMemory/ports/lang）与 Context | 单实例；dispose 清理；`useRuntime` 由此导出 |
| `workbench/hooks.tsx` | `useQuery/useCursorQuery/useUi/useCommands/useConfigForm/useMediaQuery/useElementWidth/useSplitNarrow/useWorkbenchCompact/useArmed` 等 | `async` 一律 void 调用（event handler 安全）；ref-params；卸载 retain 清理 |
| `workbench/WorkbenchRoot.tsx` | 壳：nav 三组十项/角标/帮助/焦点/landing/compact ResizeObserver | `data-layout=compact` 由实际 inline-size<860；无 viewport 布局查询；`badges: Partial<Record<WorkbenchViewId, number>>` 条件赋值 |
| `workbench/PageFrame.tsx` | 统一页头/刷新/滚动记忆/焦点（在 workbench，不在 ui） | 纯骨架；`onFocusSettled` 仅 PageFrame page 聚焦；layout padded/flush |
| `workbench/pages/*` | 各页容器 + 领域交互 | 每个 view 只有页头一个刷新；空态不重复刷新；宽屏无返回；窄屏返回焦点交接 |
| `workbench/settings/*` | 平台设置弹窗内“能力进化”页 | 7 卡/44 字段；开关即时保存；保存/恢复默认/错误/只读/未生效；旧命名空间；诊断卡；安装范围行 |
| `styles/*` | tokens/base/shell/primitives/pages/settings/motion | 全部 `.evo-*` scoped；motion.css 最后；transition/animation 只在 `prefers-reduced-motion: no-preference` 内；r11-03 `data-narrow` 全宽 |

## 3. 数据流

`index.ts apply(ctx)` 组装 `Runtime`（真实 seats + api/ports）→ `RuntimeProvider` → `WorkbenchRoot` → 当前 `view` 页面 → `useQuery(q.x)` → `ClientApi.query(op)` → `core/transport.callRoute` → 平台 client transport / `transport-browser.ts` → v1 route。命令：`useCommands`/`CommandDef` → `api.command(op, params)` → 成功 outcome/失效 `invalidate`；命令结果只来自真实 envelope，不推测。

## 4. 预算与文件归属（DCR-REQ-01）

- client ≤10,000 非空行（预测 ~9,650）；单文件 ≤600；函数 ≤100（apply*/rows ≤200；≥200=0；全仓 ge80≤30，新 client ge80≤10）。
- `ui/` 430、`workbench/` 1,050（含 PageFrame/ViewBoundary）、`platform/` 500、`core/` 1,450、`i18n/`（含复用翻译目录，按实际）、`models/`、`pages/`、`settings/`、`styles/`；总预算由 `verify-budget --json` 实测，不靠估算结项。
- scripts ≤8,000：Phase 0 实测 7,986（余 14）；G06/G07 已落，BOM anchor 文件字符串随 Phase 1 locator 迁移仅改值不加行。
- shared ≤2,712（余 28）：新增 `frontmatter-locate.ts` + `authoring-limits.ts` 与移出净增需实测；超则抽原语或显式 DCR。

## 5. 删除边界（Phase 3）

删除 `packages/evolution/src/client/` 下全部旧文件（adapters*/api/errors/format/i18n 旧目录/landing/localize-server/settings 旧目录/store/shell/styles/transport*/ui 旧目录/views/*/index 旧实现）及旧 client 测试/守卫/死文案；只保留 `transport-browser.ts` 顶层路径（可保留旧实现内容）。替换为新目录，禁止双 UI/兼容垫片/旧守卫残留；`git grep` 清零清单见 `REFACTOR-PLAN.md` + PLAN §13.1。
