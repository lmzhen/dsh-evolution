# 设计评审 Round 8（独立子智能体 design-review-r8）

- 评审对象：目标设计 v2 第七轮修订稿（21 张图样 + DESIGN-v2.md + HTML/CSS）。
- 提问：同一中立简报 `review-input/BRIEF.md` / `PROMPT.md`（新子智能体，未透露前几轮结论与设计方判断）。
- 结论：**NEEDS_REVISION**。

## 原始评审意见

VERDICT: NEEDS_REVISION

P0/P1 必须修复:
1. 维护报告状态自相矛盾。`maintenance.png` 页首“正常／报告范围内没有发现问题”，同页却列“描述长度 超出参考值 1”“库级与技能级共 2 项”；`index.html:539-542,562-588` 写 `facts.counts.findings:2`、两条 over 属同一 `report.findings`，且 `facts.generatedAt` 写成 12-19 报告时间。源码 `maintenance.ts:161-170`：findings>0 时 `noIssues` 必为 false；旧洁净报告与 12-20 实时事实被混为一份，用户会被“正常”掩盖待处理项。修法：改为“待处理事项／发现 2”，或分列 12-19 洁净报告快照（findings=[]）与 12-20 当前事实，勿把实时 findings 写进该 report。
2. 合并依据失真。`merge.png` 第二卡“r20-demo+周报整理”的理由称两者都在整理工作记录、共用周报模板；但同页第一卡 A 侧与技能库表明 r20-demo 是发布核查清单，周报整理才是周报模板（`index.html:422,183-185,426-436`），可能误导用户批准合并无关技能。另第一卡 B 侧仅 51 字，列表／健康却标正文 312 字（`:180,:618`）且无截断提示。修法：第二对换真实相似技能并同步总览／角标计数（或待确认改 1）；B 侧出全文或标“51/312 已截断”。
3. 稳态样张不可达。`overview-steady.png` 称健康提醒 0／“没有需要你处理的事”，却保留 r20-demo 的 180 字描述（`index.html:106-118`）；`health.png` 同数据判警告；`health.ts:249-255` 将超线升级为 warn，`routes.ts:218-219` 计入 healthWarn。修法：稳态改用真正健康内容（描述收短并同步“最近更新”），或保留告警、不标稳态。

上一轮 5 组核对：1) 已解决：`overview-first-run.png` 有引导卡／三步／主 CTA／底部六项 0；`skills-empty.png` 主区居中、无空左栏、CTA 去创建；`skills.png` 默认选中 r20-demo（`index.html:133-154,171-194,239-253`）。2) 已解决：`--ink-3 #5C655E` 对白 6.04:1、对侧栏 5.78:1；插件正文／辅助最小 12px，无旧 10.5–11.5px 小字（CSS:8-10,114-123,138-140,347,428-431）。3) 已解决：首屏无 `first-run-deferred`／`health.warn`／`history.content`／`none/unobserved`／`evolution=available` 直出；复核、整理、维护、诊断、记忆、设置均白话，原始键在折叠（`review.png`、`curator-first-run.png`、`maintenance.png`、`diagnostics.png`、`memory.png`、`settings.png`）。4) 已解决：空态主按钮改为查看技能库／去对话创建，正文无第二刷新；导航“技能库／自动整理”，合并 tab“合并待确认”，全局“待我确认”只指审批；技能详情仅页头刷新、无宽屏返回（`approval-empty.png`、`merge-empty.png`、`health-empty.png`、`skills.png`、`index.html:32-45,409`）。5) 已解决：导航顶仅三组十项，标题／副标题／提示进“工作台说明”（`help.png`、`index.html:47-54`）；`health-empty.png` 仅底部一行摘要+展开；设置改“兼容旧版设置·旧命名空间 evolution-merge”，关态深灰轨道+“已关闭”（`settings-off.png`）；整理页“运行次数 0 次”，无重复。

P2 非阻断建议:
- 7 张替代态图（overview-first-run/steady、skills-empty、approval-empty、merge-empty、curator-first-run、health-empty）导航无当前页高亮：主视图行 #ECECE7，替代图 #FFFFFF；脚本按 data-view 精确匹配（`index.html:847-850`），应映射基础页。
- `curator-first-run.png` 空计划写“归档、合并或重新启用”，但 plan.kind 仅 stale/archive/reactivate（`routes.ts:364-377`），应改“过期、归档或重新启用”；`health.png`“按规则汇总／没有规则命中”仍整卡术语，建议并入信号或改白话；`diagnostics.png` 的 evolution、graph 宜写 /evolution、/graph；CSS:168 搜索框 outline:0 无焦点环替代，须补 :focus-visible。

已验证无问题/做得好的方面: 21 张图均已查看；1440×900 各页无溢出／遮挡、层级清楚；首屏引导、空态 CTA、单刷新、导航改名、开关三态均落实；关态轨道对白 3.73:1；复核三发现、健康 13 项（11/1/1）及聚合字段与源码吻合；审批风险为旧 UI `as unknown` 死读，不展示正确。

局限与未验证：只读静态审阅，未改文件；未真实点击验证 mock；未核对暗色、窄屏、8 语种及 §7 沿用态（加载／失败／部分／截断／二次确认／notApplicable／分页、审批预览、整理结果、doctor／参数表）；对比度按 CSS 令牌计算；平台侧栏 11px“工作区”属平台 chrome，未计入。
