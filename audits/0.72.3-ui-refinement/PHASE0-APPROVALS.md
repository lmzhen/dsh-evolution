# 0.74.0 Phase 0 批准与缺口签认记录

- 日期：2026-12-21（Asia/Shanghai）
- 基线：`evolution-1.0` @ `b0ebcd7be`（0.73.0）；目标发布：**0.74.0**
- 依据：Round 15 PASS 方案 [IMPLEMENTATION-PLAN.md](IMPLEMENTATION-PLAN.md)（2,909 行），[DESIGN-v2.md](DESIGN-v2.md)，[IMPLEMENTATION-ANALYSIS.md](IMPLEMENTATION-ANALYSIS.md)，[Round 15 回执](reviews/0.74.0-plan-round-15.md)。

## 1. 用户书面授权（goal-38bc951a-7581-4cca-8e87-fe58c38c9c27）

2026-12-21 用户指令（原文要点）：**“建立一个goal，持续到所有优化彻底完成之后再发布，过程中忽略短期工程量，允许大范围重写和重构……先读文档，定性分析，再阅读代码，基于所有相关代码上下文和引用进行详细设计，最后再进行实际代码修改……新信息必须更新进相关文档，尽量防止对初期设计的漂移。”**
该指令同时构成本阶段以下批准，并保留“npm-publish 需用户批准”“bundle 超线须另申请显式 DCR”“偏离 DESIGN-v2 验收基线须评审/owner 签认”的边界。

## 2. DCR-REQ-01（预算门禁）— 已批准

| 项 | 决定 |
|---|---|
| `src.client` LOC 上限 | **7,500 → 10,000**（DCR-REQ-01 批准）；预测 9,650；由 `verify-budget.mjs` 实测 |
| 函数门禁 | **不放宽**：单函数 ≤100（apply*/rows ≤200）、≥200 = 0、全仓 ≥80 ≤30；新 client 自设 ≥80 ≤10；TSX 使用 `ScriptKind.TSX` |
| bundle 门禁 | **不放宽**：0.73.0 基线 raw 673.57 kB / gzip 183.48 kB 双硬门；超出先优化（装饰微差→非关键动效/局部视觉），仍超须另提交显式 DCR 获用户批准；不删信息/动作/空态/白话/无障碍/对比度 |
| 其它预算 | shared ≤2,712（余 28）、scripts ≤8,000（余 22）、rows ≤1,500、tests ≤55,000；不增 runtime 依赖（React 由平台提供） |

## 3. 缺口处置签认（PLAN §12.2–§12.15）

按用户“实施 Round 15 已通过方案”的明确授权，以下处置视为已签认（owner = 用户/设计 owner，经 goal 指令授权按方案执行；实现期不得静默改变，若需改变须新 DCR/评审）：

| 缺口 | 签认处置 | 图差/证据归属 |
|---|---|---|
| G-APPROVAL | skill 标题=人类摘要首子句；memory 用通用白话“新增或替换 N 条记忆…”；raw 只进中性技术详情；不造假具体句 | COPY-MATRIX 记录目标具体句 vs 通用句的差异；fixture 真实 DTO |
| G-APPROVAL-COUNT | 显示真实 `row.operationCount`/`plan.ops.length`；目标图 4/2/4 与 memory 2 仅为图差 | STATE-FIXTURE-MATRIX 记录实际值；不写死 |
| G-MERGE-SUMMARY | 用真实 merge plan 产出的人类 summary/rationale；机器/空时回退通用白话并标 fallback；不冒充目标原句 | COPY-MATRIX + fixture 记录原始 DTO 摘录 |
| G-REVIEW-RUNNING | 无 DTO 来源，不造假“运行中”；只区分 enabled/停用与刷新读取态 | STATE-PARITY-MATRIX 标 DTO 缺口；不阻塞其余页面 |
| G-DIAG-208 | 真实 rc.4 + seed 读 events/rev/services/commands/platform version；按真实值呈现并记录；能通过真实 seed 操作达到目标数字则对齐，不写死假数 | evidence/0.74.0-diag208.json + COPY-MATRIX 图差 |
| G-VERSION/DATES | 版本读 `FAMILY_VERSION='0.74.0'`；日期由真实 DTO/固定夹具时钟（Asia/Shanghai）；Phase 0 更新 mockup 版本行并重拍 settings 3 图 | 截图/夹具时钟记录 |
| G-SETTINGS-SHELL | 插件内容对齐平台真实 `.options` 内容区，平台壳像素不归插件；不重复标题 | 真机测量/截图 |
| G-ONBOARDING | capture harness 真实点击平台预览版弹层“继续”；不改平台/插件 | walkthrough 脚本记录 |
| G-I18N-LONG | 8 语种完整翻译；de/ru 等长文案 + 用户字号 10/14/22 + 自定义字体纳入派生验收；不缩字到不可读 | COPY-MATRIX 最长语言检查 + 截图 |
| G-BUDGET-074 | 见上 DCR-REQ-01；bundle 双硬门保持，超线另批显式 DCR | gate/evidence |
| G-EXPIRY-074 | `migrate-v1-e2.expires=0.75.0`、`targetVersion=0.74.0`；G04 预跑通过（2026-12-21 已改并验证 exit 0） | evidence/0.74.0-phase0.json |
| G-BUILD-TSX | `packages/evolution/tsconfig.json` 增 `jsx: react-jsx`、`lib: ES2024/DOM/DOM.Iterable/ESNext.Disposable`；Phase 0 overlay TS 6.0.3 + `@types/react` 19.3.2 实跑 TSX `tsc -p --noEmit` exit 0；Phase 1 退出整树 `tsc -b` 零错误 | evidence/0.74.0-phase0.json |
| G-FONT-PREF | 用户字体列表变量 `--dsh-font-family-text/code` 优先、目标栈回退；`--evo-font-delta` 驱动字阶/控件高度；10/14/22px × de/ru × 1440/980/390 + 自定义字体验收 | 截图/对比度测试 |
| G-LAYOUT-OPEN | `platform/layout.ts` 可选 port；设置“打开诊断/参数指针”selectPanel→openView→onClose→double rAF→requestFocus；失败卡内提示不假跳 | walkthrough/单测 |
| G-REVIEW-QUALITY | `view.quality` 原值只进技术详情折叠，不丢；不造假评分进主区 | fixture/tech raw |
| G-FN-AST / R15-03 | `MergeQueue` 等纯 core 类型归属 `core`（`ui-state.ts` import/re-export）；`verify-budget` 对 `.tsx` 用 `ScriptKind.TSX`；新 TSX 判别 anchor `gate.f2-tsx-fn-over-100` 入 G07；`domain.skill-doc-bom` 随 locator 迁至 `shared/frontmatter-locate.ts` | gate/evidence |
| R15-01 | 宽屏壳 `openSkill`（源按钮已卸载）也把焦点交给选中行或详情标题：壳请求到达时宽屏聚焦详情 h2（或选中行），仅页内选行保持行焦点；与 R10-04 返回焦点不冲突；测试覆盖 1440 跨页 openSkill activeElement | walkthrough |
| R15-02 | 以 §12.13–§12.15/§13.2 **Phase 1 退出** 整树 `tsc -b` 零错误证据为准；Phase 0 仅 TSX spike + 旧树基线；Phase 2/3 每次退出门禁重跑；历史映射行不作为执行依据 | evidence |
| R15-03 | `core/cursor.ts` 定义/导出 `MergeQueue`（或 `core/queries.ts` 引用 core 类型），`workbench/ui-state.ts` import/re-export；`tryKeyOr`、`MergeBodyTextModel`、`OverviewStatModel`、`OverviewAttention` 在对应 model/core 文件定义并注明 | 代码归属/单测 |

## 4. 发布前仍需用户显式动作

1. **npm-publish 0.74.0**：发布前由用户批准/提供 2FA（指纹）。
2. **bundle 超基线时的显式 DCR**：仅当优化后 raw 或 gzip 仍超 0.73.0 基线才触发；默认不申请、不放行。
3. 若实现中发现 DESIGN-v2 不可同时满足的硬边界，须先提交差异与证据，由评审/用户决定，不静默漂移。

## 5. 实现期更新（2026-12-21 实现完成、待发布批准）

- **DCR-REQ-01 已落地**：`packages/scripts/verify-budget.mjs` 的 `LIMITS.src.client=10000`；TSX `ScriptKind.TSX`；实测 client 7,448/10,000 行、shared 2,686/2,712、scripts 7,393/8,000、tests 22,274/55,000、`ge80=27/30`、`over100=0`（exit 0）。
- **DCR-REQ-02（bundle 双硬门）— 待用户显式批准，未默认放行**：最终 client body **760.22 kB raw / 210.53 kB gzip**，0.73.0 基线 673.57/183.48，超出 **+86.65 kB raw（+12.9%）/ +27.05 kB gzip（+14.7%）**。已先做两项无损优化：① `build-client.mjs` 启用 tsdown `minify:true`（仅压缩，行为/依赖不变；不加 minify 时 raw 约 1.1 MB）；② 826 个中文源文案的 8 语种表改为列主序换行表（catalog gzip 从 120.9 KB 降到约 93.4 KB）。归因：不带新 pages 目录时代码包仅 411.35 kB raw / 111.79 kB gzip（已低于旧包）；新 pages 目录源 338 KB，承载 **826 个新文案 key × 8 语种**（238 条复用已评审旧译，588 条本次新译，0 缺译/0 占位符错位）。8 语种完整翻译是 DESIGN-v2 G-I18N-LONG 硬要求，且“超出时让步顺序”禁止删信息/白话/空态；压回基线需砍掉约 200 个边缘 key 的翻译或引入数据压缩 hack，与 8 语种完整相冲突。证据：`evidence/0.74.0-bundle.json`。请用户在 **(A) 批准 DCR-REQ-02 保持 8 语种完整** 与 **(B) 坚持原基线、接受边缘文案降级/删减** 间选择；未获批准前不发布、不把 DCR 视为已通过。
- **8 语种**：`i18n/catalog/pages.ts` 826 key ×8；`param-copy.ts` 44×8 保留；`target.ts`/errors/time 行 8 语种；i18n 测试逐 key 验证 8 语种非空、占位符一致、非 ja 无汉字；真机英文全页走查（数据行保留原始中文属真实数据）；ja/es/fr/de/ru/pt 未逐语种截图，仅单测覆盖，已在 REALHOST evidence 的 notClaimed 注明。
- **真机**：rc.4 隔离 host 上 seeded（r20-demo）与 empty 两套 home 全 10 页 loading 0/errors 0；设置真实保存（approvalConfirm auto→ask：已保存/已修改/无错误）、打开诊断与焦点交接、审批 stale 拒绝→重新暂存、diff 预览均已走查并截图；390 窄屏 5 页无横向溢出。平台预览版/登录弹层属平台壳，未改平台。
- **未完成（发布门）**：DCR-REQ-02 用户决定；npm-publish 0.74.0（用户批准 + 2FA）；发布后公共 npm fresh profile + rc.4 真机复验；tag/CI/registry 证据。

## 6. 独立复核终态（2026-12-21）

- review-code：首轮 FAIL（构建缩进破坏 825/826 key 的 P0 + confirm/review 两 P1）→ 修复后 **PASS**，无新 P0/P1。
- review-ui：首轮 NOT PASS（390 导航/参数表/空态证据 P0 + 英文布局等 P1）→ 修复后 **PASS**，无剩余 P0/P1。
- 终态证据：evidence/0.74.0-review.json；测试 593/593；gates 全 exit 0；verify-release-artifacts exit 0。仍未获 DCR-REQ-02 与 npm-publish 批准，未发布。

## 7. 用户批准 DCR-REQ-02 与 npm-publish 0.74.0（2026-12-21 22:06 Asia/Shanghai）

用户通过选择项明确批准：**“批准 DCR-REQ-02 并批准发布 0.74.0（推荐）”**。据此：
- DCR-REQ-02 生效：接受 0.74.0 client body **760.22 kB raw / 210.53 kB gzip**（较 0.73.0 基线 +86.65 kB raw / +27.05 kB gzip），保留完整 8 语种文案；不再要求压回 673.57/183.48。
- npm-publish 0.74.0 获批：按仓库 release.yml 走 tag v0.74.0 → GitHub Actions build + npm-publish environment 审批 → OIDC trusted publishing；发布后做公共 registry fresh-profile + rc.4 真机验收。
- 发布结果：tag v0.74.0（commit aa8f3042d）→ GitHub Actions run 50819565831 success（build success、G01–G08 PASS、publish success via OIDC provenance）→ public npm latest=0.74.0 三包、CI 工件 sha512 与 registry integrity 逐字节一致 → 公共 npm fresh-profile（全新 home-public-074，resolved 9/reused 0）rc.4 真机 10 页全加载、0 error、12 次 query 200。详见 RELEASE-EVIDENCE.md §5、evidence/0.74.0-publish.json。
