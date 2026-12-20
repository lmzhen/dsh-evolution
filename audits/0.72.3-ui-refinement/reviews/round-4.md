# 设计评审 Round 4（独立子智能体 design-review-r4）

- 评审对象：目标设计 v2 第三轮修订稿（21 张图样 + DESIGN-v2.md + HTML/CSS）。
- 提问：同一中立简报 `review-input/BRIEF.md` / `PROMPT.md`（新子智能体，未透露前几轮结论与设计方判断）。
- 结论：**NEEDS_REVISION**。

## 原始评审意见

VERDICT: NEEDS_REVISION
P0/P1 必须修复（无 P0）:
1) 自动整理非空态用了 DTO 不存在的字段。curator.png、index.html:492/495/498 与 DESIGN-v2.md:30/63/80/102 显示并要求“计划原因、过时45天·空闲45天、设置于2026-11-02 09:30、原因：已被 r20-demo 取代”；但 contract.ts:82-86 计划仅 name/kind、生命周期仅 name/state、不再整理仅 names/version/future，routes.ts:360-376 与 adapters.ts:215-226 只映射这些；service.ts:212 落盘仅 {version:1,names:[…]}，suppress 的 reason 不入库。影响：实现只能硬编码假时间/假原因或验收时字段消失，用户误以为系统记录了依据。最小修法：非空态只画真实拥有的名称+状态/类型+动作（不再整理/恢复整理），删 at/reason/days 并同步 §4/§5/§6.9；确需这些数据另立契约变更并写明来源。
2) “3 个技能却 8 项信号未运行”不可产生；“描述长度规则命中”与 180 无来源。health.png/index.html:607/621-626/637、maintenance.png/index.html:565-576 写 13 项中 5 项已检查+8 项未运行；但 health.ts:268-291 对有技能的 10 个逐技能信号全部实测并放入 library，adapters-pages.ts:69-72 只给缺失项 not-run：0 技能=3+10，≥1 技能=13 项全在（旧实机有技能态 candidate/09-health.png、08-maintenance.png 13 项均为运行结果，描述长度为“超出 1”）。LINT_RULES（health-model.ts:324-402）无“描述长度”规则，旧实机同行是“警告+无规则命中”、规则汇总“没有规则命中”；库信号原值也是 1 非 180。影响：照图折叠等于谎报 8 项未运行；按规范“显示非 not-run 行”又 13 行全出，与图不符。最小修法：如实显示 13 项真实状态/值，折叠标签改“其余 8 项信号”；删假“规则命中”与规则汇总行（或声明新增 drift→行级派生适配，不称规则）。
3) 旧原始读数/动作被删改，违反“只可折叠不可删除”。a) index.html:557-561 写 report.resultRef: maintain-run_d3f29b7a5c4e；实际 resultRef=artifact:maintain-run_<id>（maintenance.ts:121-123,351-353），旧 candidate/08 页头为“报告位置 · artifact:maintain-run_…”；新稿丢 artifact: 前缀又错标键名。b) 可达性旧版三行各有“查看原始读数”（reachability.ts:83-89/119/182-186），新稿只留 history.content 一条截短 JSON（还删 orphanContent/note），另两条丢失。c) review 的 health.warn 技术详情写 detail:180（index.html:310）；analyzers.ts:278-288 该码只有 skillId 无 detail，旧实机为“涉及技能: r20-demo”。d) 诊断原始 home 写 rev=1（index.html:724），与 v56（index.html:217，vN=全局 tx.rev）矛盾。e) 设置旧实时诊断卡（计数/运行项/环境事实+刷新，settings.ts:229-231、cua-public/13）被静态“打开诊断”软卡替代（index.html:792），§6.11 却称诊断卡保留。影响：原始读数不再可核对，旧展示面信息/动作实质丢失。最小修法：resultRef 带 artifact:（或标 reportId）；三条 detail 完整保留；health.warn 改 area/code/skillId；rev 与 v56 一致；设置保留实时诊断摘要+刷新或明示移除并改 §6.11。
4) 两处新文案与真实行为/读数不符。a) index.html:520“首次整理会在对话空闲后自动开始”：实际 service.ts:339-349 首跑只写 lastRunAt 基线并返回 first-run-deferred，之后须满足整理间隔（默认168h，settings.ts:13）与空闲门（service.ts:332-337）；应改“先记录时间基线，之后按整理间隔在空闲时自动开始；想现在整理可点「立即整理」”。b) r20-demo 描述在 index.html:193 实为146字（旧180字版多末句34字），index.html:309/325/572/637 等六处仍写180；建议线为60字（frontmatter-block.ts:118）。恢复末句成180字，或把全部读数改为146。

上一轮 5 组核对: 1) 已解决：overview-first-run 引导卡+三步+双 CTA+底部六 0；skills-empty 主区承载、无左栏/筛选；skills.png 默认选中 r20-demo。2) 已解决：按令牌计算 ink-3 6.04、ink-2 9.63、pill 5.56–6.76:1；关态轨道 3.73/边框 4.67:1；工作台可见文字≥12px；过期审批卡不降 opacity、字段名 5.88:1。3) 已解决（列举原始串均只在折叠内），但新增 P1-2/3/4 失真。4) 已解决：空态主 CTA 非刷新、正文无第二刷新；合并 tab 两态均“合并待确认”；宽屏技能详情无返回/局部刷新；维护仅“重新检查”。5) 已解决：help 弹层保留标题+原副标题；health-empty 不铺 13 行/空规则卡、底部 3/10 摘要；旧设置节→兼容旧版设置；关态深灰+“已关闭”、开关两态出图；运行次数只出现一次。

P2 非阻断建议: 复核页“在对话里说「复核一下」”无接线证据，真实手动入口是 /evolution review（commands.ts:45,486-492）；§6.4 把 health.warn 固定译“技能描述偏长”，其它原因会误标。总览指标仍叫“待你确认”、导航叫“待我确认”，同一队列两名；维护“通过/读不出/读取失败”与健康“正常/注意”两套词。审批折叠内“（模型原始摘要）”像占位符。去对话 CTA 依赖的平台新建会话/聚焦输入接缝仍未证实（§6.3 已披露）。

已验证无问题/做得好: 21 图全看；纸面体系与主次按钮一致，无溢出错位；首装/空态确成产品；对比度与≥12px 达标；过期审批无降对比度、无“风险/来源/影响范围”死字段；合并标题与 A/B 同序，理由/创建于/进度/双方正文齐；诊断数据锁保持“未知”；健康空库 3/10 摘要与“展开信号”有效；设置 7 卡 44 字段、开/关/折叠三态、旧命名空间保留。

局限与未验证：只读静态审查（21 图+HTML/CSS+0.72.2 源码/旧实机）；未实机点击/键盘/暗色/窄屏/8 语种；未验证“去对话”接缝与 0.72.3 DTO；设置诊断卡等取舍为静态推断（置信度高）。
