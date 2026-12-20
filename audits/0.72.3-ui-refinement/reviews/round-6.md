# 设计评审 Round 6（独立子智能体 design-review-r6）

- 评审对象：目标设计 v2 第五轮修订稿（21 张图样 + DESIGN-v2.md + HTML/CSS）。
- 提问：同一中立简报 `review-input/BRIEF.md` / `PROMPT.md`（新子智能体，未透露前几轮结论与设计方判断）。
- 结论：**NEEDS_REVISION**。

## 原始评审意见

VERDICT: NEEDS_REVISION

P0/P1 必须修复:
1) 健康信号白话名失准：stamp_density 实为“正文时间戳密度（像日志）”（features.md:102、health-signals.ts:210-221），稿改叫“使用时间分布”（health.png、maintenance.png；DESIGN-v2 §4/§6.4）；over 又统译“偏长”，他项超线会读成“使用时间分布 偏长/质量偏低 偏长”。影响：用户误以为在统计使用时段，超线时读不通。最小改法：改回“正文时间戳密度/正文像日志”，over 用“超出参考值”，仅描述长度用“偏长”。
2) “技术详情/原始读数”并非 0.72.2 真值（index.html:582-595、423/435；DESIGN-v2 §4/§5/F8）：真实为 snake_case id（dedup_group、stamp_density、description_chars）、verdict、value='none'/'below-min-body'/'180'、threshold='60'、counts.findings=2、startedAt/finishedAt（health.ts:273-291、health-signals.ts:210-291）；稿却写 timestamp-density、status=、stamps=0/evaluated=0、signalValue=180、findings: library=1,skill=1、checkedAt；合并 stage 恒为 decide（view.ts:83,111）而稿写 judge。照稿实现会以假“原始值”换真值，违反“原始读数不得删除”，排障对不上日志。最小改法：按 0.72.2 源码/fixture 重写两处技术详情与规范，删去不存在的字段。
3) 导航待办角标丢失：0.72.2 在“待我确认/合并建议”显示待办数（shell.ts:81-83,91-94；实机图 05-approval.png 可见“待我确认 1”）；本稿数据 待我确认1/合并待批2，但 21 图与规范均无角标、未声明移除。影响：子页失去“有没有要我拍板的事”常驻提示，属计数/通知倒退。最小改法：保留两处角标并落进 overview/approval/merge 图；写明 resolveLanding（pending>0 先到待我确认、merge>0 先到合并建议）是否沿用。

上一轮 5 组问题逐条核对: 1) 已解决：overview-first-run 引导卡+三步+主 CTA+底部六 0；skills-empty 主区居中+主 CTA+例子；skills 默认选中首项。2) 已解决：实测 ink-3 #5C655E 对白 6.04:1、warn 药丸 5.56、info 6.22、ok 6.76、关态轨道 3.73（≥3:1）；插件有意义文字≥12px（<12px 仅平台壳与装饰符）；关态深轨+“已关闭”。3) 主线已解决：复核三条白话标题/解释，技术详情 code 与 analyzers.ts:280-287 一致；first-run-deferred 入折叠；维护范围/结果、诊断“9 项可用，1 项未启用（技能健康）”“平台版本未知”、记忆/设置“暂未启用/暂未生效”均见图；残留见 P1-1/2。4) 已解决：approval/merge/health 空态主 CTA 是下一步、正文无刷新；三处导航更名与设置卡“整理规则”已落；技能库页头单刷新、宽屏无返回；合并空态新文案见 P2-①，“合并待批/待确认/待你决定”仍近义。5) 已解决：导航仅三组十项，标题/原副标题/提示入 help 弹层；健康空库不铺 13 行、不渲染空规则卡，底部一行 13/3/10 摘要+展开信号；旧设置节→“兼容旧版设置·旧命名空间 evolution-merge”；关态滑块与运行次数重复均解决。新增倒退见 P1-3。

P2 非阻断建议:
①merge-empty.png/index.html:457“自动整理发现重复后，会先放到「待复核」”不实：1.0 无 pair 账本，verify/fuse/skipped 恒 0（view.ts:136-138；commands.ts:232），合并建议直接进“合并待确认”，宜改为直接说明；②“描述长度信号：超出 1”含混（实为 1 个技能超线），“收短到两行以内”非真实规则（参考线 60 字），宜改“1 个技能描述偏长”；③merge.png A 侧正文与 skills.png 不一致（删“不跳过失败项”、改标点；index.html:202-205 vs 422），非真实节选；“双方正文”又有箭头和“收起双方”两套折叠控件；④help.png“日常只需看总览和待我确认”与总览“需要处理”含合并待批2矛盾，易漏合并拍板；⑤curator 状态条“实际写入仍走审批，或按当前配置执行”仍是旧术语，宜写明默认直接保存、开启审批才停；首启第3步称复核/健康/自动整理结果都会“在这一页留下记录”略夸大；⑥维护有数据时 0 规则命中仍占整卡；“注意 N”未保留。

已验证无问题/做得好的方面: 数据自洽（技能3/记忆5/复核3/待我确认1/合并待批2/健康提醒1）；诊断 12 功能、9+1 服务、99 参数、rev=60 与代码一致；审批三态动作同 approval-state.ts；设置三态同 0.72.2 实测；新 CTA 有现有落点，“去对话”接缝 §6.3 已披露并给退化方案，无假按钮；维护 resultRef 与三行可达性 detail 为真实键值。

局限与未验证: 只读静态检查，未运行 mock/真机，未验暗色/窄屏/八语种与别名映射后对比度；错误/不可用/部分/截断/加载、复核与记忆首装、维护无报告、doctor/参数总览、设置其余六卡与保存失败、审批 notApplicable/二次确认、合并过期/失败/历史未出图，仅靠 §7“沿用”；180 字取自 facts.health.skills 未类型化字段，实现须确认来源。
