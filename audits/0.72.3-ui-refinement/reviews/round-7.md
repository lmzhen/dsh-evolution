# 设计评审 Round 7（独立子智能体 design-review-r7）

- 评审对象：目标设计 v2 第六轮修订稿（21 张图样 + DESIGN-v2.md + HTML/CSS）。
- 提问：同一中立简报 `review-input/BRIEF.md` / `PROMPT.md`（新子智能体，未透露前几轮结论与设计方判断）。
- 结论：**NEEDS_REVISION**。

## 原始评审意见

VERDICT: NEEDS_REVISION

P0/P1 必须修复:
1. **合并空态误导（新）**：merge-empty.png／index.html:457 称“被判定为重复的技能会直接进入「合并待确认」，由你决定是否合并”，但默认 `merge.mergeApproval=false`（config-schema.ts:41；本稿 settings-off.png“合并审批 默认 已关闭”，index.html:778“关闭则直接进入第二轮合并”），plan-build.ts:283→service.ts:452-458 自动合并。用户会误以为合并必经自己拍板。修法：改为“开启设置里的「合并审批」后，被判重复的技能才会停在「合并待确认」由你决定；默认关闭时直接合并”，§5 L84 同步。
2. **首屏六卡折行/入口弱**：overview.png、overview-steady.png、help.png 三卡 hint 折出“写／入”“合并建／议”“条／目数”孤行，且这三卡“打开 →”比其余低约一行（y≈204 vs 187）；index.html:73-78 六卡是 div、“打开 →”仅 span，与 §3“保留点击打开”（旧 overview.ts:65 每卡 onClick）不符。修法：hint 预留两行并 `text-wrap: balance`（或缩短/加宽）对齐基线；整卡改为按钮/链接并补 hover/focus。
3. **沿用清单漏旧反馈（静态推断，置信度中）**：§7 L116 未列自动整理“本次整理结果”卡（归档/待批/合并/过期/失败名单、跳过原因、部分成功；0.72.2 curator.ts:52-72,217）、复核非空反馈行/质量/提示及关闭/运行中态（review.ts:73-103,135-152）、审批预览展开后的文件 diff/截断/总文件数（approval.ts:34-55）、技能>20／审批>15 分页（skills.ts:16,103-107、approval.ts:17）。照清单实现会丢“点立即整理后发生了什么”等反馈。修法：§7 点名沿用。

上一轮 5 组问题逐条核对:
1) 已解决：overview-first-run 引导卡+三步+主动作+底部六项 0；skills-empty 主区居中无左栏；skills.png 默认选中 r20-demo；空态 CTA 均为真实下一步。
2) 已解决：有意义文案 ≥12px；实测 ink-3/白 6.04:1、ink-2 9.63、warn 5.56、info 6.22、白/accent 7.56、quiet≈7.4；关态开关轨道 3.73/边框 4.67；过期卡无 opacity。
3) 已解决：review.png 三条白话标题+技术详情保留 code/detail/180；maintenance 范围/单位/结果白话+原始读数；diagnostics、curator-first-run、memory、settings 同；抽查原始读数与源码吻合（health.ts:273-290、reachability.ts:83-88），无虚构。
4) 大体解决：空态主动作、页头唯一刷新、tab“合并待确认”、导航“技能库/自动整理”、设置“整理规则”、详情无返回/无双刷新均落实；合并空态文案见 P1-1。
5) 已解决：导航三组十项+左下「工作台说明」，help.png 保留原副标题原文；health-empty 仅底部摘要+展开、无空规则卡；设置“兼容旧版设置·旧命名空间 evolution-merge”；关态轨道清晰；整理页不再重复“已运行 0 次”。

P2 非阻断建议: ①skills-empty“需要处理 0”（index.html:252）仍是旧筛选名（现“受限或异常”169）；health.png 同表“43 字”vs“312 字符/228 字符”（611/618/624，§4 均写“字”）；diagnostics“历史记录 208 条”（727，events=208）易混技能“历史 2 条”；health“读取于 12-20 20:42”（598）缺年份。②maintenance“1 项未知”（562）未注“使用需求”且该行默认折叠（579），health 有注（632）；“重复技能组/同前缀聚集”说明 health 为“—”、维护为白话（636-637/566-567），宜统一。③r20-demo 正文实为 56 字符（202-205），与“正文 43 字·约 33 token”（174/611）不符。④curator-first-run 被列入 zeroBadges（847-848）缺 pending/merge=0 依据；§6.5 未定义“0 技能但有记忆/复核”的最近更新空表；health-empty“看一个例子”展开只是复述（667-671）。⑤§5 待我确认三态/空态整段重复（L80-83 重复 L75-79）；§3 字阶与 CSS 小漂移（表头实 12.5/600）；总览“刷新”ghost、其余页描边，宜统一。

已验证无问题/做得好的方面: 21 张全部实看（均渲染于 HTML 00:34:56／CSS 00:33:39 之后）；首屏/空态、开关与对比度、白话+原始折叠扎实；demo 与 0.72.2 契约对账吻合（审批三态、合并理由/创建于、维护 resultRef/findings/原始 detail、健康 13 信号聚合、诊断 home/services/lock）；“默认直接保存、开启写入审批才停”与 `evolution-approval.enabled=false` 一致；删除审批“风险/来源/影响范围”有契约依据（ApprovalRow 无这些字段），属纠偏。

局限与未验证: 只读看图+HTML/CSS+源码，未运行产品；暗色/窄屏/focus/hover、展开后的技术详情/原始读数/示例、doctor 与参数总览、用户画像 tab、非空复核反馈未出图，无法核验，依赖 §7 沿用与 §6.12 验收。
