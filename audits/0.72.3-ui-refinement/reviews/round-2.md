# 设计评审 Round 2（独立子智能体 design-review-r2）

- 评审对象：目标设计 v2 修订稿（21 张图样 + DESIGN-v2.md 修订版 + HTML/CSS）。
- 提问：同一中立简报 `review-input/BRIEF.md` / `PROMPT.md`（未透露 Round 1 结论与设计方判断；新子智能体）。
- 结论：**NEEDS_REVISION**。

## 原始评审意见

VERDICT: NEEDS_REVISION
P0/P1 必须修复:
1) 审批“风险”是虚构字段：approval.png 三卡“风险 低/中/低”（index.html:351,361,371）在 ApprovalRow（contract.ts:40）与 toApprovalRow（approval-queue.ts:6-20）均无来源，仅 approval.ts:29-32 用 as unknown 死读，0.72.2 实机从不显示；§7 又承诺不改 API/模型。用户会据此相信系统并未计算的风险。修：删风险并注明原为死代码；确要保留则另立契约与派生规则。
2) 总览“待你确认 2”口径冲突：overview 只计 status=pending 且未过期（routes.ts:212），“需要重新暂存”来自 stale 不计（vault-home-reader.ts:363；approval-queue.ts:26-32）。approval.png 三卡=正常1+stale1+过期1，真实总览应 1，§4“一致”不成立。修：overview 计入 stale（改后端+用例），或改示范数据/分态出图。
3) “版本 v56/版本 56”把历史条数当版本号：history.skills.versions 是 content+support 计数（history.ts:158-174；skill-reads.ts:13），vN 实为 tx.rev（history.ts:118）；旧实机“版本 3”对应 v56/v44/v38（candidate 02/12）；图内 0 附件却次新为 v27，最多 28 个内容版本，凑不出 56。按 §6.5 取 versions 填“版本”列必错。修：去版本列或改“历史 N 条”；要真版本另加 latestVersion。
4) 0.72.2 小项信息/动作丢失未入规范：健康“筛选技能”搜索框（health.ts:150-153；candidate/09-health）；技能列表行级状态徽标（skills.ts:37-41,57；skills.png 的已固定 r20-demo 无标识）；诊断环境事实“数据锁 lock”行（routes.ts:186-191）未入表/技术详情；完整 runId、报告位置截短且无全值（candidate 07/08）。修：恢复搜索/徽标，lock 与完整 ID 入技术详情。
5) 维护未收口：maintenance.png 头“需要注意 1…发现 2”（index.html:554），却只 1 行需要注意、8 项折叠均未运行、横幅称“没有发现问题”；“发现 2”是库级+技能级两个越阈信号（maintenance.ts:125-149），用户找不到且与 1 矛盾；页头又并列“刷新事实与信号”+“刷新”（index.html:528），违背 F4 单刷新。修：删/白话解释“发现 2”并使可核对；前者改“重新检查”或合并。

上一轮 5 组问题逐条核对:
1) 已解决：overview-first-run 引导卡+三步+双 CTA+六项 0；skills-empty 主区居中、主 CTA“去对话里创建技能”；skills 默认选中 r20-demo。
2) 已解决：实测 #5C655E 对白 6.04:1、次文 9.63、pill 5.24–6.76、关态轨道 3.73:1/边框 4.67:1；有义文本≥12px（仅 logo/装饰符例外）。
3) 已解决（列举项全消）：review、curator 首次、维护、诊断均白话化；area/code/detail、first-run-deferred、domain/unit/stamps=0、原始服务串入技术详情；诊断 12 项/9 可用 1 未启用/平台版本仅提示；memory/curator/settings 去“接口/消费者”。残留见 P2。
4) 基本解决：更名到位，“待我确认”仅审批页；审批/合并/健康空态 CTA 与单刷新达标；技能库仅页头刷新、宽屏无返回。未完全：维护双刷新入口（P1-5）。
5) 已解决：导航重复标题/三行说明移入 help 弹层并保留原副标题；健康空库不铺 13 行/空规则卡，底部 3/10 摘要+展开信号；“兼容旧版设置·旧命名空间 evolution-merge”；settings-off 出图（默认/已关闭/无恢复/轨道 3.73:1）；运行次数不再重复。

P2 非阻断建议: ①诊断页脚“调整设置切到参数总览”（index.html:712）有误：参数总览只读（params.lede），应去设置页；②合并卡标题“发布核查清单 + r20-demo”与“A 侧·r20-demo”相反（merge.ts:116,47；index.html:414/422）；③同一“使用记录”：健康“未知”、维护“尚未观测”（index.html:624/560）；④审批 stale/过期卡未保留“原始摘要”折叠（旧 approval.ts:135-140 各态皆显）；⑤维护“探针/时间戳密度”、技能详情“skill_manage”仍露术语；“去对话”CTA 依赖平台新建会话/聚焦输入（§6.3 已披露）；“最近更新”须明示按 lastAt 降序取 3（history.skills 原序非时间序）。

已验证无问题/做得好的方面: 21 图全看；无溢出错位，纸面/发丝线/墨绿墨黑主次统一；首装与空态确成“产品”；F1/F2/F5/F6/F7/F9 到位；设置 7 卡 44 字段计数、旧命名空间、折叠诊断入口保留；审批三态按钮与旧状态机一致（approval-state.ts）。

局限与未验证: 只读静态；未实机点按、键盘焦点、暗色/窄屏；加载/失败/不可用/部分/截断/二次确认、用户画像、doctor/参数总览、设置其余 6 卡（非 switch“保存”/校验错/只读态）无图，仅规范承诺；“去对话”接缝未证实。
