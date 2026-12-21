# 0.74.0 Web 验收 P2 轻微偏差修复记录（未发布）

- 日期：2026-12-21 晚（Asia/Shanghai）
- 范围：只修 [WEB-ACCEPTANCE-0.74.0.md](WEB-ACCEPTANCE-0.74.0.md) 逐界面多模态评估列出的 P2 轻微偏差；**不发布、不打新 tag、不移动 `v0.74.0`、不更新 registry**。公共 npm 0.74.0 的 tag/字节保持原样；本文件描述的是 `evolution-1.0` 工作树上的下一批候选。
- 原则：按根因修（共享组件/共享 CSS 的职责混淆、图标 kind 缺失、空态排版规则缺位、条件动作未按数据态收敛），不做逐页补丁，不保留死类/死代码；改动后新构建重新做真实 rc.4 宿主截图复验、全量单测与门禁。

## 1. 逐项根因与修复

| # | P2 现象 | 根因 | 修复（根因） | 复验截图 |
|---|---|---|---|---|
| 1 | 复核第 4 指标「上次复核」折成两行 | 日期值走 17px 数字样式，4 卡并排时把标签挤折；`StatRow` 只能靠页面手写 `<span className="evo-text">` | `StatItem` 增加语义化 `text` / `mono` 选项，`StatRow` 统一输出 `.evo-v.evo-text/.evo-mono`；复核日期、记忆文件、诊断生成时间、整理时间/结果改走该选项；`.evo-k` 恢复目标 `nowrap`（仅 stacked 卡片允许换行以容纳英文长标签） | `p2-seeded/review.png`（四卡单行对齐） |
| 2 | 自动整理首次态说明条折行、第二行仅「理」。」 | 共享 `.evo-soft-card` 被 extra.css 重载成 18px/20px 大卡片样式，覆盖了目标 10px/12px 的短提示条；同时 Overview 复用了 `.evo-soft-*` 类 | 恢复 `.evo-soft-card` 为目标短条（10px 12px、13px 正文）；Overview 迁回目标已有的 `.evo-first-run*` 语义类；Curator 结果卡迁到独立 `.evo-callout-card`；Curator 首装提示直接使用短条结构（去掉多余包裹层） | `p2-empty/curator.png`（说明条单行；空运行记录自然两行） |
| 3 | 健康空态用「✓」、底部摘要条两行且按钮不右对齐 | `HealthEmpty` 传 `check` 而非目标脉搏图标；摘要在 `.evo-soft-copy` 里把按钮挤到下一行；共享大卡片样式污染短条 | `Glyph` 新增 `pulse`（目标 SVG 路径与 1.4 描边）；`HealthEmpty` 改为目标结构：短条内直接 `<p>` + 按钮（space-between），展开指南作为短条内全宽第二行 | `p2-empty/health.png`（脉搏图标；底部单行、按钮右对齐） |
| 4 | 技能空态用文档图标、0 计数行间距偏大 | 无 `folder-plus` 图标 kind；extra.css 重复覆盖 `.evo-empty` padding 与 `.evo-empty-main` 宽度/字号，脱离目标值 | `Glyph` 新增 `folder-plus`（目标文件夹+加号路径）；删除 extra.css 中重复的 `.evo-empty*` 覆盖，回到目标 `.empty` / `.empty-main` 规则；`.evo-empty-actions` 支持换行 | `p2-empty/skills.png`（文件夹图标；CTA 与计数行间距回到目标） |
| 5 | 复核空态「运行。」孤字；记忆空态「删/除）」拆词 | `.evo-empty p` 仅 `max-width:34em` + 任意断行，中文按字符断行产生拆词/孤字；`text-wrap: pretty` 对 CJK 无效 | 空态正文统一排版规则：`max-width:36em` + `word-break: keep-all`（只在标点/空格断行，不拆中文词）+ `overflow-wrap: anywhere`（超长拉丁串兜底）+ `text-wrap: pretty`；仅作用于 `.evo-empty > p`，不影响引导框正文 | `p2-empty/review.png`、`memory.png`；审批/合并/技能/健康空态同步验证（断行更自然，行数不增） |
| 6 | 维护空态页头与卡内重复两个墨绿「生成报告」 | 页头已有页面级主动作，空报告卡又放了一个 `variant=accent` 按钮；文案本身已指向右上角 | 保留页头唯一主操作；空报告提示改为目标短提示条，只作说明不再重复按钮；删除因此不再使用的 `runReport` 闭包 | `p2-empty/maintenance.png`（仅右上角一个墨绿主按钮） |
| 7 | 设置折叠摘要 3/7 被省略号截断；诊断卡在滚动区底缘被裁切 | `.evo-acc-sub` 强制单行 ellipsis；rc.4 平台弹窗内容列约 514px（目标稿壳约 597px）容不下完整摘要；诊断卡在首屏以下属正常滚动 | 折叠头改为可换行：`align-items:flex-start`，摘要取消省略号并允许自然换行，计数/箭头不收缩；滚动区加 `scroll-padding-block` 与 24px 底距 | `p2-seeded/settings-overview.png`、`settings-approval-open.png`（7 张卡摘要完整可读；诊断卡需滚动，非截断缺陷——目标 `settings.png` 同样在底缘截断下一组） |
| 8 | 合并空态多「查看历史」；导航「能力进化」星芒 vs 目标三横线 | 历史按钮无条件渲染；`WorkbenchIcon` 自绘星芒路径与目标稿不符 | 抽出 `MergeActions`：仅当合并队列有数据（或有历史面板打开）才显示历史入口，空态仅刷新；`WorkbenchIcon` 改回目标三横线路径（`M2.5 4h11M2.5 8h11M2.5 12h7`，16 viewBox / 1.5 描边），侧栏与设置节图标统一 | `p2-empty/merge.png`（仅刷新）；`p2-seeded/overview.png` 等侧栏三横线 |
| 9 | 参数总览长标识符在词中折行（`…MinToolC / alls`） | 首列 `overflow-wrap:anywhere` 把标识符按字符折断；直接 `nowrap` 又会使 7 列超出 1440 卡片宽度 | 参数 ID 按 `.` 分段渲染 `<wbr>`，只在命名空间边界换行；别名独立成行；参数表专用 9px 水平内边距收紧列宽 | `p2-seeded/diagnostics-params.png`（1440 下 7 列完整可见，长 ID 单行，别名在下方；390 下仍容器内横向滚动 `351 / 960`） |

### 未改动（非缺陷或不在本批）
- 「已固定」徽标配「固定」按钮：按实际种子 `pinned=0` 核对，页面只有「不受插件管理」、按钮「固定」自洽；目标「已固定/取消固定」属固定态数据，本批未构造也不伪造。
- 复核发现行略松、额外「质量评分原始读数」折叠：属信息/真实读数补充，上轮已接受。
- 暗色主题、10/22px 字号、自定义字体、其余 6 语种、非空合并/维护告警/整理计划等目标状态：仍属未覆盖状态，不在本批 P2 范围。

## 2. 清理与代码质量

- 删除 extra.css 中与目标规则重复的 `.evo-empty*`、`.evo-soft-*` 大卡片覆盖与已无引用的 `.evo-soft-mark/.evo-soft-actions/.evo-soft-copy`；共享类各归其位：`.evo-soft-card` = 目标短提示条，`.evo-first-run*` = 总览首次引导，`.evo-callout-card` = 整理结果大卡片。
- `Glyph` 建立 `GlyphKind` 类型并统一目标 1.4 描边；`StatRow` 增加 `text`/`mono` 选项后，Review/Memory/Diagnostics 不再手写内层 span，Curator 三指标也改用同一 `StatRow`。
- `MergeActions` 抽出后 `MergePage` 回到 100 行以内（函数门禁 over100 0）；`Maintenance` 删除未用局部函数；`WorkbenchIcon` 删除不再需要的 `section` 分支。
- 未新增任何 i18n key（空态/设置文案未改，仅排版与条件渲染）；无新依赖；无自创兼容层。

## 3. 验证

- **构建**：`ci-overlay` + `build-lib --force` exit 0；tsc 零错误；prepare-release audit exit 0（候选 tarball `lmzhen-dsh-evolution-0.74.0.tgz` 787,091 B，仅 lab，不发布）；client body **759.58 kB raw / 210.78 kB gzip**。
- **单测**：**593/593 pass**（139 files，176.5s；client 43 条）；日志 lab `p2-full-tests.log`。
- **门禁**：budget exit 0（client **7,457**/10,000、shared 2,686/2,712、scripts 7,393/8,000、tests 22,274/55,000、ge80 27/30、over100 0、viol 0）；parity **360/0/0**；mutations **25/25**；platform-contract / generated / structure / expiry / freeze（122 files，重基线）/ assets 全 exit 0。
- **真实 rc.4 宿主复验**（开发候选：在 lab 的公共 npm 0.74.0 安装 homes 上替换新 `lib/client.js`，**不是** registry 新装）：
  - `p2-seeded`（`home-public-074-seeded`，port 3116）：10 界面 + 诊断 doctor/params + 审批真实 2 文件 diff 预览 + 设置概览/展开；全部 loading 0、errors 0、console 0、16 次 query 200。
  - `p2-empty`（`home-public-074`，port 3115）：10 界面 loading 0、errors 0、console 0、12 次 query 200。
  - 390 窄屏复验：导航 10 个标签可见、文档宽 390 无横向溢出；技能/健康空态自然断行；参数表容器内滚动（wrapper 351 / scrollWidth 960）。
  - 截图：`evidence/0.74.0-screens/p2-fixes-2026-12-21/{seeded,empty,narrow}/`；结构化记录 `evidence/0.74.0-p2-fixes.json`。
- **回归对照**：所有上轮已通过项（总览/技能/记忆/复核/审批/整理/维护/健康/诊断/设置的状态与真实交互）在本轮截图中保持；空态行数未增（审批 2 行、合并 3 行、技能 2 行、健康 2 行），仅断行点更自然。

## 4. 未发布与下一步注意

- 本次改动只在 `evolution-1.0` 工作树/分支；**未** commit tag 移动、**未** npm publish、**未**重新安装公共 registry；公共 0.74.0 仍是已验收的旧构建。
- 若下一批发布此候选：raw 较已批准 DCR 值下降 0.64 kB（760.22 → 759.58），但构建日志 gzip 为 **210.78 kB**，比 DCR-REQ-02 批准的 210.53 kB 高 **0.25 kB**；发布前需要么再压回 ≤210.53，要么刷新 DCR 数值并由用户确认。版本号/发布证据/新 tag 也须按下一批正式流程重走。
