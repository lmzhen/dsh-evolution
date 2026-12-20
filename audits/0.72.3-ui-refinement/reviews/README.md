# 纸面工作台 2.0（C 端精修）独立评审循环记录

目标：按上一轮 UI 评审问题出 v2 目标图样与规范，交上下文独立子智能体以中立简报评审；按意见改稿重出，再换新子智能体复评，直到完全通过。

## 结果

- 共 **11 轮**；每轮均为**新开的独立子智能体**（`design-review-r1` … `design-review-r11`），使用同一份中立简报 `../review-input/BRIEF.md` 与提问 `../review-input/PROMPT.md`，未透露前轮结论与设计方期望。
- 第 1–10 轮均 `NEEDS_REVISION`（列 P0/P1 与 P2）；第 **11 轮 verdict = PASS，P0/P1 = 无**，上一轮 5 组问题全部核对为已解决，原始报告见 `round-11.md`。
- 最终目标设计：`../DESIGN-v2.md`、`../mockups/index.html`、`../mockups/paper-workbench.css`、`../mockups/screens/*.png`（**22 张**，1440×900 真实 Chrome 渲染）。
- 本阶段**未改产品代码、未 bump 版本、未发布**；仅新增审计设计目录。

## 轮次一览

| 轮次 | 评审者 | 结论 | 主要必须修复（均已修并进入下一轮复审） |
|---|---|---|---|
| 1 | design-review-r1 | NEEDS_REVISION | 合并补理由/创建于；审批补变更说明/restage 态；维护探针 13 项+原读数；总览补稳态；跨页计数统一；空态单刷新/开关关态/健康空库 CTA；白话收口 |
| 2 | design-review-r2 | NEEDS_REVISION | 审批风险是死字段→删除；总览待确认按 pending 口径；版本号/历史条数不再混用；健康搜索/技能行徽标/诊断 lock+完整 ID；维护“发现 2”解释/单刷新；若干 P2 |
| 3 | design-review-r3 | NEEDS_REVISION | 诊断 lock 保持未知+原句、能力/服务映射+原键；curator 计划/生命周期/不再整理非空态与动作；过期审批卡取消 opacity；首次运行文案；描述补回 180 字 |
| 4 | design-review-r4 | NEEDS_REVISION | curator 仅用 DTO 真实字段（去假原因/天数/时间）；有技能时健康 13 信号全部实测，删假“规则命中”；维护 resultRef=artifact:… 与三行完整原始读数；review health.warn 原始字段；诊断 rev=60；设置恢复实时诊断摘要卡；首次运行文案/180 字 |
| 5 | design-review-r5 | NEEDS_REVISION | 健康/维护“未知=使用需求”更正；默认写入审批关闭的文案（首装/审批/合并/curator）；总览技能描述取 description 原文单行截断；稳态判据改为四个注意计数；报告 ID 移入技术详情、诊断原始键入折叠；技能筛选更名/设置折叠一致/清测试残留 |
| 6 | design-review-r6 | NEEDS_REVISION | `stamp_density` 改回“正文时间戳密度”；over 统称“超出参考值”（仅描述长度称偏长）；技术详情改用真实 snake_case/verdict/value/threshold/findings/startedAt/finishedAt；merge stage=decide；导航待办角标与 resolveLanding 沿用 |
| 7 | design-review-r7 | NEEDS_REVISION | 合并空态/开启文案按默认 mergeApproval=false；总览六卡改整卡按钮+hint 两行平衡+打开对齐+区分 aria-label；§7 补自动整理结果/复核反馈/审批预览 diff/分页等沿用清单 |
| 8 | design-review-r8 | NEEDS_REVISION | 维护报告改一致告警态（发现 2 项/noIssues=false/12-20 20:42；洁净报告入沿用）；合并只留真实相似一对（待确认 1，同步总览/角标；B 侧标节选）；稳态用收短到 30 字的描述；替态导航高亮/焦点环/命令斜杠等 |
| 9 | design-review-r9 | NEEDS_REVISION | 审批范围限定“进入待我确认的变更”，合并另由合并审批控制；新增 `approval-kinds.png` 记忆/合并待批白话卡；折叠改中性“变更说明”；失败/当前会话提示只留失败态；维护横幅改“2 项记录，同一处问题”；“需留意”剔除归档；已固定改 info 色 |
| 10 | design-review-r10 | NEEDS_REVISION | 合并待批与待我确认同一决定：主数据集合并待批 0、待确认 1；merge.png/approval-kinds 为独立状态并显示角标 2/1；merge 页加 B 侧全文入口（名称可点+“展开 B 侧全文（312 字）”）；同步审批/合并副标题与脚注说明 |
| 11 | design-review-r11 | **PASS** | 无 P0/P1；5 组问题全部确认解决；仅留 P2 建议 |

逐轮原文、采纳说明见 `round-1.md` … `round-11.md`。

## 第 11 轮留下的 P2（非阻断，记录到实现/下一版处理）

a. 字数口径：技能库 56 字为正文 `doc.body` 口径；健康行 dims 与 `merge.body` 是整份 SKILL.md（含 180 字描述），实现应沿用旧 dims 口径或明列新派生；A 侧“全文 56 字”宜写“正文 56 字”或按 `merge.body` 计。
b. 审批样例时间：同屏卡片的创建时间差与到期时间差应基于同一个全局 `pendingTtlMs`（同 now+TTL）生成，正式实现按真实 DTO 时间展示；静态稿时间仅示意。
c. 术语再白话：“重新暂存/暂存到期/生命周期/置信度/按规则汇总/token”等可在实现层继续收敛（原词留技术详情）；审批页角标 1 与「全部 3」口径可补一句说明（1 条未过期待决 + 1 条需重新暂存 + 1 条已过期）。
d. 文案细修：`approval-kinds` 摘要与变更说明统一、审批卡 2/3 理由措辞、settings“批准前先确认”、维护脚注“2 项记录同一处问题”。
e. 记忆/复核首装空态补最小目标图与逐句白话定稿（目前规范要求只沿用状态/引导结构、不照搬旧技术文案）；§6.10 维护页头文字与 warning 态图样对齐（“发现 2 项”胶囊）。
f. 平台侧栏示意中的 8–11px 低对比 chrome 字不属于插件范围；可交互稿的“去对话”/六张折叠卡属静态范围，真实实现需补平台新会话接缝并让合并 B 侧入口 `openSkill('发布核查清单')`。

## 验证边界

- 本轮为设计图样与规范评审，不运行产品、不改 API；所有“沿用”态需在实现阶段补真实截图与验收。
- 评审只读静态核验；实现后仍需真实 Chrome 空/种子两套截图、对比度/键盘/窄屏/暗色/8 语种与信息清单验收（见 `../DESIGN-v2.md` §6.12）。
