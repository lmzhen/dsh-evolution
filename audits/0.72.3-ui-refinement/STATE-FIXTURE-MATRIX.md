# 0.74.0 状态夹具矩阵（真实 DTO / 操作 / 固定时钟）

来源：PLAN §12.1/§12.1c + DESIGN-v2 §4/§7。**全部夹具经真实 API/seed/真实操作产生；不造假字段/假数据**。固定时钟 `CLOCK=2026-12-20T20:42:00+08:00`（epoch `1797770520000`，Asia/Shanghai），维护报告点与 `facts.generatedAt` 同点。夹具脚本实施落 `audits/0.72.3-ui-refinement/tools/fixtures-0.74.mjs`（或等效），输出 `evidence/0.74.0-fixtures.json`。

## 1. 22 主图 + 派生状态

| 图/状态 | home/配置 | 真实数据要点 | 主要操作/证据 |
|---|---|---|---|
| `overview.png` | seeded；写入审批开、合并审批关 | 技能3（r20-demo 180字/历史2条/v56,v44/固定；发布核查清单312字/2文件；周报整理228字）；记忆5（长期3+画像2）；复核3 health 发现；健康13信号（11正常/1 over/1未知；r20-demo警告）；审批3（pending正常1+stale1+expired1）；合并待批0；overview counts skills3/memory5/pending1/merge0/review3/health1；注意条待我确认1/复核3/健康1 | overview + history.skills；截图/单测 |
| `overview-steady.png` | 独立快照：r20-demo 描述收短为合规30字；待批/合并/复核/健康全0 | 技能3/记忆5；recent同步短描述；无 attention；安静条“现在没有需要你处理的事。”；steady 脚注 | 真实操作（改描述+处理)或独立 seeded 快照；不混时点 |
| `overview-first-run.png` | 空 home；onboarding 关闭 | overview 全0；skills []；无历史/审批；引导卡/三步/CTA/例子；底部六项0（技能0/记忆条目0/待我确认0/合并待批0/复核发现0/健康提醒0） | 空 home + 真实 uiWorkspace 记录动作或 fallback |
| `skills.png` / `skills-empty.png` | seeded / 空 home | 3技能列表/详情/历史v56,v44/summary正常；空库无左栏/搜索/筛选/分页；空态标题“技能库里还没有技能”+说明+主CTA“去对话里创建技能”+例子+0计数 | 真实 skill_manage 操作产数据；截图/单测/walkthrough |
| `memory.png` | seeded | memory：长期3条；总5（user2）；约145/800 token、199字符、memory/MEMORY.md、18%；无历史记录；intro/条目/写法/tech 按 §8.3 | memory query；真实 memory 操作；截图/单测 |
| `review.png` | seeded | findings 3 health：`health.warn`（r20-demo，仅skillId无detail）；`health.library.description_chars` detail "1"；`health.signal.description_chars` skillId r20-demo detail "180"；feedback/quality/warnings 空；lastRun真实/可空；review 3；标题/动作/空句按 §8.4 | review query + skillsList；截图/单测 |
| `approval.png` | seeded + 写入审批开；合并审批关 | 3条均由真实 skill_manage 产生：pending正常（`row.title='patch r20-demo'`，`row.summary='调整 r20-demo 的发布核查说明，补充发布后的核对步骤。'`→标题“调整 r20-demo 的发布核查说明”）；stale（summary“精简 r20-demo 的描述，使其适合列表两行展示。”→标题“精简 r20-demo 的描述”；目标变更产生stale）；expired（summary“补充发布前核对步骤，补充回滚说明。”→标题“补充发布前核对步骤”；expiresAt已过/固定时钟/短TTL）；actions按真实 `toApprovalRow`；tabs 全部3/过期1 | 真实 propose + stale/expire 操作；截图/单测 |
| `approval-kinds.png` | 独立 home：写入审批开、合并审批开；真实 memory 待批（2操作）+ 真实 merge 待批（r20-demo←发布核查清单） | pending rows 2（memory/merge）；stale/expired 0；待我确认角标2；合并建议1；memory 标题“更新长期记忆”+通用白话（G-APPROVAL 已签认）；merge 标题/摘要真实解析；tech raw | 真实 memory/merge 操作；记录原始 DTO；截图 |
| `approval-empty.png` | 空 home（或 approval 开但无待批；关闭版无 note） | rows 0；无 tabs；CTA 查看技能库；0计数一行；页头唯一刷新 | 空 home；截图 |
| `merge.png` | 独立 home：合并审批开、写入审批开；真实 merge 待确认1（r20-demo + 发布核查清单；a=targetName=r20-demo、b=发布核查清单；confidence .82；stage decide；queue/state pending；expiresAt未来；createdAt固定；summary/rationale真实）；另有1技能pending→待我确认2/合并建议1 | merge.view counts verify0/pending1/fuse0/skipped0；merge.rows pending1；A正文r20-demo 56字；B正文发布核查清单312字；标题/摘要/理由/创建于/暂存到期真实；待我确认含合并→2；角标2/1；A/B顺序反向时模型 target-first 处理并记录实际顺序 | 真实 merge 待批；记录 DTO；截图/单测 |
| `merge-empty.png` | 空/无待批 home；合并审批默认关（或开但无候选） | pending 0；tabs 0；无 expired toggle；CTA 查看技能库+0计数；默认关闭版 lede；脚注目标 | 空 home；截图 |
| `curator.png` | seeded + 已运行1次；真实 curator.state | runCount1/lastRunAt/lastSummary真实；plan 周报整理·过期；lifecycle 周报整理·已过时；suppressed 旧版发布流程；runs真实；只渲染 name/kind/state/names；无reason/at/天数；表“最近运行记录/最近8次” | 真实 curator 操作/seed；截图 |
| `curator-first-run.png` | 空 home + 真实 deferred tick（固定时钟） | runCount0、lastRunAt真实数字、lastSummary `first-run-deferred`、runs/plan/lifecycle/suppressed 空；标题/上次检查真实日期/0次/“首次整理稍后开始，无需操作”/首装软卡/三块条件空/空运行记录/tech；立即整理可用 | 真实 tick；另测 neverChecked 不冒充；截图 |
| `maintenance.png` | seeded + 真实 maintain run（固定时钟，生成于 2026-12-20 20:42） | envelope.report findings2（库级 description_chars value "1"/detail "over in: r20-demo"；技能级 value "180"/threshold "60"/skillId r20-demo）；failed []；noIssues false；resultRef artifact:maintain-run_…；startedAt/finishedAt/facts.generatedAt=1797770520000；facts.health.library 13条；counts{skills3,warned1,unreadable0,supportUnknown0,supportIncomplete0,findings2}；reachability 24/17/0及detail；handoff enabled false；另测 clean/failed/noIssuesReason/partial 六态 | 真实 maintain run；截图/单测 |
| `health.png` | 同 seeded（maintenance facts 同源） | rows3（r20-demo warn来自library over+描述180/参考60；另2 healthy）；13信号11正常/1 over/1 unknown；按规则汇总“没有规则命中。”；dims 56字/约43token/0文件、312/248/2、228/181/0；head-note“扫描完成 · 读取于 …”；`health.complete` 不显示 | health query；截图/单测 |
| `health-empty.png` | 空 home（0技能） | rows0；library3项（dedup_group pass/prefix_cluster pass/usage_observed unknown）→13中已检查3（1暂无数据）+10未运行；head-note“扫描完成 · 还没有技能可检查”；无筛选/规则/13行/重复刷新；CTA去对话创建/看一个例子/展开信号；软卡摘要逐字 | 空 home；截图 |
| `diagnostics.png` | seeded；真实 diagnostics.view+doctor.view+params.view（rev=60/skills=3/events=208 由真实操作/seed；平台版本 unknown、lock unknown、services 9+1、rows12、commands2） | 运行检查6行（通过5/未知1、生成于）；环境事实4顺序本地数据/数据锁/待修复内容/迁移状态；主文§8.9；tabs；doctor三块；params 99行/分组筛选；tech raw；不造假数；diagnostics entries>0 → warn/摘要+1 | 真实环境读取；G-DIAG-208 记录真实值/图差；截图 |
| `settings.png` / `settings-collapsed.png` / `settings-off.png` | seeded；真实平台设置壳+configForms | 7卡/44字段（review8+memory7+curator12+skill-authoring10+approval3+maintenance1+merge3）；版本0.74.0；诊断摘要卡（5/0/0/1）真实；展开技能自动合并/保存/恢复默认/关态/未生效字段；旧命名空间 evolution-merge；初始无保存提示/恢复按钮；3图重拍0.74.0 | 真实 configForms 读写；walkthrough；截图 |
| `help.png` | 任一 seeded | 点击左下按钮弹出目标 help 内容；焦点/Esc/外部点击关闭；`aria-expanded` | walkthrough；截图 |

## 2. 命令/错误注入矩阵（不造假）

| 场景 | 注入/真实操作 | 期望 |
|---|---|---|
| 维护超时/取消/cooldown/already-running/成功/run失败 | command fake/真实调用 | outcome/notice 白话；不误报成功；invalidate 正确 |
| Curator skipped/partial/ok:false/ok | command fake | skipped 仅真实 gates + 未知 generic；结果卡 name/plain 原因 |
| Merge decision ok:false/无会话/当前会话不可用 | command fake/真实失败 | 失败态显示历史提示；按钮不误成功；重试可用 |
| Settings 保存/恢复 reject/超时/外部冲突/stale/accepted false | 真实宿主+revision-fenced fake | 字段 busy 仅当前 key；错误白话；不丢草稿；开关不假切换 |
| chat 无 workspace/startSession blocked/无 prompt | 真实平台/假端口 | 复制引导语+手动指引；不显示“已成功/已填入” |
| configForms 晚绑定/adopt/替换/移除 | 真机操作 | 设置可编辑、审批 note 出现；订阅自愈 |
| 数据加载失败/刷新失败/保留旧数据/空库/重试 | API 错误注入 | 失败块+重试；不丢已有数据；空态不误报错 |
| 审批 preview 截断/总数/分页>15/expired/stale/notApplicable | 真实 DTO/fake preview | 控制矩阵；不显示无来源字段 |
| 健康 truncated/unreadable/暂无标准/partial/受保护 | 真实夹具 | 不误当空库/正常；提示与 raw 保留 |
| 维护 clean/bounded+over/unreadable+bounded/over only/unreadable+over+failed | 真实或域层生成 DTO | `hasPartialReason` 谓词；clean 不读 reason；不误报 |
| 技能>20分页/归档/固定/保护/恢复/不可读/回退pending/diff截断/support缺字段 | 真实操作/夹具 | 动作真实；缺失不造 0；回退不误标成功 |
| 焦点：窄屏行→详情、返回、宽屏壳 openSkill、设置→诊断 | 真机键盘/点击 | activeElement 与 Tab 续接符合 §8.2/§8.10/R15-01 |

## 3. 夹具纪律

- 所有数字/文案/时间来自真实 DTO 或真实操作；固定时钟只冻结时间，不冻结假数据。
- 每个图/状态落 `evidence/0.74.0-capture.json` 记录：fixture id、seed/home、实际 DTO 摘要、操作序列、截图路径、时间；
  图差（如 G-APPROVAL-COUNT/目标 4/2/4）登记 COPY-MATRIX/本文件，不篡改 DTO 迎合目标。
- 旧 0.73.0 已有测试/夹具仅作行为对照，实施后按 REFACTOR-PLAN §5 替换，不保留旧守卫。

## 实现期真机记录（0.74.0）

- seeded fixture：`home-fixture-074`（由 r92-candidate-0722/home 克隆，r20-demo 技能 + 记忆 + 复核 3 条 + 健康描述 180/60 + 2 条待批[1 stale/1 expired] + 维护 clean 报告 + 自动整理 1 次运行）；真机 10 页全部加载完成：`evidence/0.74.0-screens/zh` 与 `en`；真实值：审批时间 22/23 小时前（修复 time.* 缺行）、health dims 300 字/约 236 token/0 文件（英文 300 chars/≈236 token/0 files）、诊断 99 参数、5 ok/1 unknown、9 服务可用+1 未启用、rev 60/events 208。
- empty fixture：`home-dev-074`；10 页空态/首装态截图 `evidence/0.74.0-screens/zh-empty`；overview first-run、skills/health/approval/merge 空态、诊断有效读数。
- 交互：approval 预览 2 文件 2 段 diff；点批准遇 PROPOSAL_STALE→卡片转“需要重新暂存”（不批准）；设置 approvalConfirm auto→ask 保存成功；打开诊断→设置关闭、诊断页打开、焦点 `.evo-page-title`；语言切 en/切回 zh 成功；390×844 五页无横向溢出。
- 截图原始：lab `final-074/`、`captures-fixture-074/`；脚本 final-capture/zh-capture/empty-capture/narrow-capture/settings-flow/confirm-flow.mjs。
