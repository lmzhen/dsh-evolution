# 0.74.0 验收评分表（Acceptance Rubric）

目标：实现与 [DESIGN-v2.md](DESIGN-v2.md) / 22 目标图在**美学与体验上一致**，架构合理、设计无 bug，并在 0.73.0 性能/行为硬基线上发布 0.74.0。**不做像素 diff**；但目标中的几何/字阶/色板/文案/组件形态/状态是硬约束，偏离须有同等或更好的评审证据，或记录平台硬约束/性能让步（先装饰微差 → 非关键动效/局部视觉；不删信息/动作/空态/白话/无障碍/对比度）。

## A. 设计符合性（Design）

| 判据 | 通过标准 | 证据 |
|---|---|---|
| 22 主图覆盖 | overview/steady/first-run、skills/empty、memory、review、approval/kinds/empty、merge/empty、curator/first-run、maintenance、health/empty、diagnostics、settings×3、help 全部真实状态可达 | `evidence/0.74.0-capture.json`、截图、`STATE-FIXTURE-MATRIX.md` |
| §7 状态与不倒退 | 记忆首装/画像/超限/外置/只读；复核停用/feedback/quality/warnings/未知 code；健康 all-normal/暂无标准/受保护/partial/truncated/unreadable/信号不可用；审批 notApplicable/stale/expired/预览截断/分页；合并失败/无会话/历史/过期筛选/多页/空；整理暂停/结果/跳过/失败/恢复/空；维护 clean/noIssuesReason/failed/无报告/交接；技能分页/归档/固定/保护/不可读/回退/diff 截断/support 缺字段；设置全字段/校验/只读/未生效/诊断卡/参数指针/安装范围；诊断 doctor/params 99/unknown/不可用 | `STATE-PARITY-MATRIX.md` 逐项关闭（不写“沿用”） |
| 目标文案 | 中文逐字取目标/方案；术语表统一；8 语种完整非空；未知 key/未知 code 有 fallback；机器英文只进技术详情 | `COPY-MATRIX.md`、`i18n` 测试、截图 |
| 真实数据 | 全部来自真实 DTO/seed/真实操作/固定时钟；不造假字段/假数据；缺口按 §12 签认并记录图差 | `STATE-FIXTURE-MATRIX.md`、`evidence/0.74.0-*.json`、`PHASE0-APPROVALS.md` |

## B. 美学与体验（Aesthetics & UX）

| 判据 | 通过标准 | 证据 |
|---|---|---|
| 视觉令牌/字阶 | 白底纸面、发丝线、墨绿页级主动作、墨黑拍板；主文/次文/三级对比度；20/14/13.5/13/12.5/12px 字阶由 `--evo-font-delta` 驱动；圆角/控件高按目标 | `DESIGN-TRANSLATION.md`、contrast 单测、截图 |
| 布局/响应式 | 204 导航/280 aside/64 页头；compact `<860`（data-layout）与 `data-narrow` 单栏全宽；`@container evo-main` 760/460；长文案/用户字号/de/ru 不破版；无页面级横向溢出 | 1440/1100/1024/980/860/390 截图+walkthrough |
| 交互/焦点/键盘 | 每屏唯一刷新/唯一主动作；空态 CTA 真实可达；Tab 顺序/roving tab/aria 正确；窄屏列表↔详情焦点交接、返回焦点、宽屏壳 openSkill 焦点（R15-01）；Esc/外部点击/滚动定位 help；focus-visible 明显 | walkthrough activeElement 断言+截图 |
| 动效/暗色 | reduced-motion 下无动画/过渡；暗色派生色 token 通过对比度（禁用按 WCAG inactive 豁免）；过期卡不以 opacity 降对比度 | contrast/design-guard 测试+暗色截图 |
| 白话与可读性 | 主界面说人话；原始技术信息折叠保留；空态/错误/部分/过期/截断语义不丢；重点页 200% 缩放下可读 | 多模态评审、截图、文案矩阵 |

## C. 架构合理性（Architecture）

| 判据 | 通过标准 | 证据 |
|---|---|---|
| 分层/依赖 | core/platform/models/i18n 纯；ui 仅 React/styles；workbench 唯一跨层；无反向 import、无旧 UI 双实现/垫片 | 依赖检查/单测/人工复核 |
| 状态/数据正确 | QueryClient 单飞/保留式刷新/stale 清除/LRU；Cursor 交叉态；Commands outcome/失效/异常隔离；ChatPort 失败不报成功；attachConfigForm 晚绑定；saveField 并发（不传显式 revision）/字段 busy/draft/7 行失效；invalidate 合法 tag | 纯单测+fake+真实宿主 walkthrough |
| 代码质量/可维护 | 函数 ≤100/apply≤200/≥200=0/ge80 预算；client ≤10,000；单文件 ≤600；无 `any` 逃逸/无死代码；TSX 整树 `tsc -b` 零错误（Phase 1 退出，Phase 2/3 重跑） | `verify-budget --json`、`evidence/0.74.0-tsc.json` |
| 平台接缝/扩展性 | 平台壳/设置壳/configForms/加载/主题/用户偏好硬边界保留；slots/locale/transport 晚绑定；失败降级不假成功；可扩展新页/新模型 | 平台契约测试+真实 rc.4 |

## D. 详细设计正确性（Design correctness）

- 所有关键状态机（Query、Cursor、Commands、approvalPresentation、merge、maintenance facts/noIssuesOf、health、settings saveField/invalidateConfig、focus 交接）有单测 + 真实 DTO/假命令/错误注入。
- 无逻辑漏洞/竞态/泄漏/类型错误；边界（空/零/未知/过期/截断/权限/卸载）逐项覆盖；真实错误可恢复；命令结果不误报。
- 评审：独立子智能体（上下文独立、只读）多轮审代码/设计/截图；所有 P0/P1 关闭并由**新的** reviewer 复验 PASS；最终代码质量独立复核+逐条复验。

## E. 门禁、性能与发布（Gates/Performance/Release）

| 门禁 | 通过标准 |
|---|---|
| G01 | `verify-budget --json` exit 0：client ≤10,000（DCR-REQ-01）、函数门禁、scripts/tests/shared/rows 等 |
| G06 | 新树 `verify-parity` 360/0/0 exit 0（Phase 0 旧树 360/0/0 已有）；无 pending/violation |
| G07 | `verify-mutations` 25/25 killed exit 0；新 TSX anchor 有效；`domain.skill-doc-bom` 迁后仍命中；其余锚点不回退 |
| G04 | `verify-expiry` 0.74.0 exit 0（migrate-v1-e2→0.75.0） |
| G02/G03/G05/G08、freeze、旧测试删除、FAMILY_VERSION、版本、`verify-generated` | 按 run-gates 全绿；无豁免绕过 |
| bundle 性能 | client raw ≤673.57 kB、gzip ≤183.48 kB（双硬门）；超线先优化，仍超须显式 DCR 批准 |
| 真机验收 | 真实 rc.4 宿主全量截图+walkthrough+多模态评；独立评审 P0/P1=0 且新 reviewer PASS |
| 发布 | 用户批准 npm-publish；0.74.0 上 npm latest；fresh profile（非旧 home/state）真实 rc.4 全链路验收；`evidence/0.74.0-*.json`、`RELEASE-EVIDENCE.md` 落盘；文档最新 |

## 通过判定

- **方案评审**：Round 15 PASS（已完成；回执 `reviews/0.74.0-plan-round-15.md`）。
- **实现验收**：A–E 全部判据证据齐全；任何 P0/P1 未关闭则不得发布；bundle 超线无批准 DCR 则不得发布；旧 UI/旧守卫/旧文案残留则不得发布。
- **最终三件**：功能落地（删旧）→ 文档刷最新 → 0.74.0 发布并 fresh profile 验收通过。

## 实现期证据状态（0.74.0）

- 功能/行为：新 client 7,448 行；全量 593/593 测试；budget/parity/platform/structure/expiry/generated/mutations 全绿；真实 rc.4 seeded/empty 走查见 evidence/0.74.0-realhost.json。
- 美学/体验：真机 46 张截图（zh/en/zh-empty/narrow）归档 evidence/0.74.0-screens/（zh 10 页 + doctor/params + 预览 + settings 2；en 10 页 + settings 1；zh-empty 10；narrow 5）；独立 UI 多模态复核结果待回填。
- i18n：826 key×8（238 旧译复用+588 新译），param-copy 44×8；8 语种非空/占位符/非 ja 无汉字单测通过；真机中文/英文；其余 6 语种未逐语种截图（已知余项）。
- bundle：超 0.73.0 基线，DCR-REQ-02 待用户批准（见 PHASE0-APPROVALS §5、evidence/0.74.0-bundle.json）。
- 发布：DCR-REQ-02（bundle 760.22/210.53 超旧基线）与 npm-publish 待用户批准/2FA；发布后 fresh-profile 验收未做；未提交 commit/tag。
