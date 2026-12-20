# 设计评审 Round 9（独立子智能体 design-review-r9）

- 评审对象：目标设计 v2 第八轮修订稿（21 张图样 + DESIGN-v2.md + HTML/CSS）。
- 提问：同一中立简报 `review-input/BRIEF.md` / `PROMPT.md`（新子智能体，未透露前几轮结论与设计方判断）。
- 结论：**NEEDS_REVISION**。

## 原始评审意见

VERDICT: NEEDS_REVISION
P0/P1 必须修复:
1. 审批范围承诺过宽：approval.png 副标题/脚注及 overview-first-run.png 第2步称开启「写入审批」后写入会停此、只有点「批准」才写入；但「技能自动合并」由 mergeApproval 单独控制且默认关，关闭时直接合并写盘（merge/plan-build.ts:283、config.ts:20；op-kit.ts:76）。影响：用户以为开着写入审批就无绕过批准的写入，重复技能仍自动合并。最小修法：副标题/脚注限定“进入「待我确认」的变更”，注明合并另由「合并审批」控制，并改第2步。
2. 非技能审批仍是机器英文，折叠名失实：approval.png 只演示“类型 技能”；但写入审批也拦记忆、合并（rows/memory.ts:226；merge/service.ts:446），待批标题/摘要直接取 plan.title/summary（approval-queue.ts:15-16）：记忆为 memory memory: N operation(s)（memory-service.ts:200），合并为 merge into…/merged…（merge/plan-build.ts:270,275）。影响：C端在“待我确认”看到英文机器串，系统回退文案还被标成“模型写的变更说明”。最小修法：补记忆/合并待批白话标题与摘要；折叠改中性“变更说明”，仅模型确写时标作者。

P2 非阻断建议:
- 合并页常驻“合并决策需要当前会话”，并删去基线失败时才给的“到审批页处理或运行合并命令”出路（merge.ts:99-110,265-289）；应移回失败态并给白话路径。
- maintenance.png 横幅“2 项超出参考值的信号”实为同一描述长度信号的库级+技能级各 1 条；建议写“2 项记录，同一处问题”。
- “受限或异常”筛选仍含已归档（skills.ts:21,81；DESIGN §6.6），与“已归档”重叠；应剔除归档或更名。
- 总览 6 指标 aria-label 均为“打开对应页面”（index.html:73-78），读屏无法区分；“已固定”用成功绿（:175）混淆固定与正常/成功。

上一轮 5 组逐条核对:
1) 已解决：overview-first-run 有引导卡/三步/主CTA/例子+六项0；skills-empty 主区居中+创建CTA+例子+计数、无空左栏；skills.png 默认选中 r20-demo、右栏非空。
2) 已解决：实测 #5C655E 对白 6.04:1，胶囊 5.56–7.6:1，关态开关轨道 3.73:1；目标区有意义文字均≥12px（paper-workbench.css:9-10,114,373）。
3) 部分解决：所列 7 类术语均退出主文，仅存技术详情/原始读数（review、maintenance、diagnostics、curator-first-run、memory；index.html:310,509,529-576,700-725）；非技能审批见 P1-2。
4) 已解决：空态主按钮均为下一步（查看技能库/去对话里创建技能），每屏仅页头一个刷新；导航为技能库/自动整理/合并待确认；技能详情无返回、无第二刷新（approval-empty、merge-empty、health-empty、skills）。
5) 已解决：导航标题/副标题入 help 且原文+提示完整；health-empty 无 13 行表/空规则卡；settings-off 深灰轨道+已关闭；settings 显示“兼容旧版设置·旧命名空间 evolution-merge”；curator 只写“运行次数 1 次”（help、health-empty、settings-off、curator）。

已验证无问题/做得好的方面: 21 图逐张查看，无溢出/遮挡；数据自洽：描述 180 字、正文 56、B 节选 51/312、记忆 88+63+42+6=199、13 信号 11+1+1、7 卡 44 字段；维护原始字段与 DTO 相符；/evolution review 为真实命令；空态与主次操作清楚。
局限与未验证: 仅只读静态审查，未跑交互/真机/暗色/窄屏/错态；丰富数据无同态 0.72.2 实机图，已按源码与图样核验；P1-2 为代码静态推断，置信高。
