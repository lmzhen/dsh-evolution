# 设计评审 Round 3（独立子智能体 design-review-r3）

- 评审对象：目标设计 v2 第二轮修订稿（21 张图样 + DESIGN-v2.md + HTML/CSS）。
- 提问：同一中立简报 `review-input/BRIEF.md` / `PROMPT.md`（新子智能体，未透露 Round 1/2 结论与设计方判断）。
- 结论：**NEEDS_REVISION**。

## 原始评审意见

VERDICT: NEEDS_REVISION
P0/P1 必须修复:
1) 诊断「数据锁」把 0.72.2 的“未知”改成“正常”，属虚构读数。diagnostics.png、mockups/index.html:706/713 写“数据锁 正常｜当前没有其他操作占用数据，读取不受影响”“lock: free (no holder)”，DESIGN-v2.md:65 称“环境事实 4 项正常（含数据锁）”；而 0.72.2 routes.ts:186 固定 lock=unknown、detail 为“home.lock is held by this process; lock diagnosis is not exposed…”，实机 public-npm-fresh-capture.json 亦为“数据锁 lock 未知／由当前进程持有；公共 kernel API 不暴露锁诊断”；routes.ts:186-190 的“能力行、服务绑定”两条事实也被移出环境事实。影响：把“查不了”说成“正常、无人占用”，属虚假安心并丢旧状态。修法：保留“未知/无法检查”与原文，能力行/服务绑定放回环境事实（或明确映射并留原键），订正 §4/§5 重出图。
2) 自动整理丢失「不再整理／恢复整理」动作及计划、生命周期条目。curator.png、curator-first-run.png、index.html:489-491/519-521、DESIGN-v2.md:80 把三块写死为“会在运行结果显示／暂不提供单个技能的生命周期状态／没有被设为不再整理的条目”，全页无入口；而 0.72.2 routes.ts:360-376 在 service.scan() 存在时填入 plan/lifecycle（rows/curator.ts:45 注册带 scan 的服务），curator.ts:219-229 渲染可点计划项、112-145 给 lifecycle 行和「不再整理」、74-98 给 suppressed 名单和「恢复整理」，routes.ts:483-487 有对应命令。影响：有候选或名单时文案不实，用户失去唯一排除/恢复入口。修法：改条件渲染，空列表才用现文案；补非空图并写入 §5/§6；“会在运行结果显示”与运行表仅三列不符。
3) 过期审批卡字段标签对比度仅 3.00:1，F2 残留。approval.png 过期卡“类型/操作/过期时间”实测 rgb(143,149,144) 对卡底 #FDFDFC=3.00:1，同页待决卡为 5.93:1；根因 paper-workbench.css:232 对过期卡 .facts-grid 加 opacity:.68，把 12.5px ink-3（6.04:1）压暗。影响：过期卡仍要读字段名决定拒绝/取消，违反 §1.2 的 ≥4.5:1。修法：过期态只淡边框/底色，facts-grid 不用 opacity，重渲染复测。

上一轮 5 组核对：1) 已解决：overview-first-run.png 引导卡+三步+双 CTA、六零收底部一行（index.html:127-158）；skills-empty.png 主区域全宽空态、无左栏/筛选（233-256）；skills.png 默认选中 r20-demo。2) 基本解决但过期态未达标：令牌实测 ink-3 6.04、ink-2 9.63、accent 7.56、warn 5.56、danger 6.03、info 6.22:1，可见工作台文字最小 12px；唯 P1-3。3) 基本解决：各页主文案白话，first-run-deferred、health.*、history.content、unobserved、evolution=available 只在 details；但 curator 改写、诊断锁是两处新失真；残余“阶段 判定/暂存到期/原始摘要/未接入”。4) 已解决：审批/合并空态主 CTA「查看技能库」、健康空态「去对话里创建技能」+「看一个例子」，正文无刷新；每屏仅页头一个刷新（维护用「重新检查」）；导航“技能库/自动整理”、合并 tab“合并待确认”、设置“整理规则”；skills.png 桌面无返回、仅页头刷新。5) 已解决：help.png 弹层含“能力进化”+原副标题+提示；health-empty.png 不铺 13 行、无空规则卡（底部 3/10 摘要）；settings-off.png 深灰轨道+“已关闭”、开态各状态齐全，“兼容旧版设置·旧命名空间 evolution-merge”；curator.png 仅“运行次数 1 次”。

P2 非阻断建议:
- merge-empty.png 激活 tab 是「待复核」，与 merge.png 及 0.72.2 默认 pending（merge.ts:244）不一致，建议统一「合并待确认」。
- §5/§7 未写全的条件状态易丢：健康「暂无标准」（health-model.ts:61）、「受保护」徽标、扫描部分/不可用/截断；技能详情“受保护·原因”、归档时间/「恢复」、附带文件版本、字符增量/运行号；维护交接提示词（maintenance.ts:119-123）与运行中徽标；请逐条标“沿用”或补图。
- 术语：“阶段 判定”“原始摘要”“未接入”“memory 工具”宜白话化；“5 项已运行”含“使用记录 尚未观测”，建议“已检查 5 项（1 项暂无数据）”；维护折叠的 8 项混入已运行的时间戳密度原行；裸 ID maintain-run_… 可移入技术详情。
- 目标稿：health-empty「展开信号（只读）」、skills「展开全部」无事件/无内容（index.html:194、658）；CSS .diff/.facts-grid dd.mono 仍 11px（css:239/243）；“去对话里开始/创建技能”的退化路径也待证实，建议先探针。

已验证无问题/做得好的: 关态开关轨道 3.73:1、边框 4.67:1；单刷新与空态 CTA 层级清楚；无审批风险/来源/影响范围死字段；合并补理由/创建于/阶段/置信度/暂存到期/双方正文；审批三态+原始摘要+restage；维护 13 信号 5+8 与“同一描述偏长计两项”说明、范围限定横幅；诊断 6 项运行检查=5 通过+1 未知、9+1 服务、12 项功能（除锁行外符合 routes.ts）；数据自洽（3 技能/5 记忆/3 复核/1 健康/审批 3=1+1+1 且总览只计 pending/合并 0-2-0-0）；help.png 原副标题保留。

局限与未验证：只读静态审查（21 张图全看过，核对 HTML/CSS、0.72.2 源码与实机捕获文本）；未在真实浏览器复测交互/窄屏/暗色/8 语种；未验证“去对话”平台接口与 0.72.3 真实 DTO（稿称不改 API）。
