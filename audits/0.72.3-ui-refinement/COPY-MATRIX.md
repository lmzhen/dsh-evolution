# 0.74.0 文案矩阵（目标中文 → key → 8 语种 → 位置 → 最长检查）

规则：目标中文逐字取 `mockups/index.html` / PLAN §8/§9；术语表（zh 基准，8 语种同义）：技能库、自动整理、整理规则、合并待确认、待我确认、需留意、只看需处理、写入审批/合并审批、待你决定/已过期/需要重新暂存、变更说明（不用“原始摘要/模型原始摘要”；原始字段只以中性“计划原文/摘要原文”进技术详情）、技术详情、查看原始读数、暂未生效、兼容旧版设置、已开启/已关闭/已修改/默认/已保存/已恢复默认值。每 key × 8 语种（zh/en/ja/es/fr/de/ru/pt）非空；`param-copy.ts` 的 44 E3 字段 label/hint 齐全；未知 key 回退英文再回退 key。

## 1. 文案域 → 新文件（实施期逐行落表）

| 域 | 新目录/文件 | 内容 | 目标来源 |
|---|---|---|---|
| 壳/导航/帮助/通用动作 | `i18n/catalog/shell.ts` | 导航三组十项、待我确认/合并建议、帮助标题/副标题/提示、刷新/打开/返回/复制/去重试/加载中等、错误分类 | DESIGN §5、PLAN §9.1、mockup `.nav`/help |
| 总览 | `i18n/catalog/overview.ts` | 标题/lede/注意条/安静条/六卡 label+hint+aria/最近更新/首装引导三步+CTA+例子/脚注/不可用 | mockups overview*.png、§8.1 |
| 技能 | `i18n/catalog/skills.ts` | 技能库/搜索/四筛选/列表 meta/详情/固定/归档/恢复/版本/回退/diff/技术详情/空库/回退 pending/例子 | §8.2、skills*.png |
| 记忆 | `i18n/catalog/memory.ts` | 首装空/用户画像/超限/外置/只读/指标/写入记录暂未启用/写法 | §8.3、memory*.png |
| 复核 | `i18n/catalog/review.ts` | 停用/空/3 findings/白话映射/feedback/quality/warnings/未知 code/运行入口/最后复核 | §8.4、review*.png |
| 审批 | `i18n/catalog/approval.ts` | 正常/stale/expired/notApplicable/actions=[]/override/控制/技术详情标题“变更说明”+中性“计划原文/摘要原文”/merge 标题“合并「{sources}」到 {target}”/memory 通用句/空态/脚注 | §8.5、approval*.png |
| 合并 | `i18n/catalog/merge.ts` | 四队列/只看已过期/卡标题 target-first/摘要/理由/进度/创建于/暂存到期/正文 A/B/节选/全文/批准/暂不合并/历史/失败/空态/脚注 | §8.6、merge*.png |
| 自动整理 | `i18n/catalog/curator.ts` | 运行/暂停/计划/生命周期/不再整理/恢复/运行记录/结果白话/首装 deferred/neverChecked/空表 | §8.7、curator*.png |
| 维护 | `i18n/catalog/maintenance.ts` | 生成报告/重新检查/标题/发现/警告/clean/partial 六态/交接/可回收/原始读数/健康信号/技术详情/空报告 | §8.8、maintenance.png |
| 健康 | `i18n/catalog/health.ts` | 扫描完成/计数/筛选/行/规则汇总/13 信号/5+8/暂无标准/truncated/unreadable/空库 3+10/例子 | §8.8、health*.png |
| 诊断 | `i18n/catalog/diagnostics.ts` | 三 tabs/lede/摘要四格/运行检查 6 行/环境事实 4/unknown lock/doctor/参数总览 99 字段/raw | §8.9、diagnostics.png |
| 设置 | `i18n/catalog/settings.ts` | 标题/lede/版本/7 卡标题摘要/开关/保存/恢复默认/错误/未生效/旧命名空间/诊断卡/安装范围/参数指针 | §8.10、settings*.png |
| 动态/原生/错误/枚举 | `i18n/catalog/dynamic.ts` | 错误码/失败分类/时间/数量单位/状态词/页面标题 aria/技术标签 | §9、PLAN §9.1 |
| 参数文案 | `i18n/param-copy.ts` | `PARAM_COPY.fields` 44×8 label/hint（双引号 key，`fields` 先于 `values`），`values` 枚举/单位 | 旧 `settings/param-copy.ts` 44×8 复用/审校 |

## 2. 关键目标原文（zh 逐字；实施时由 copy-target 测试断言）

- 导航：总览/技能库/记忆/复核/待我确认/合并建议/自动整理/维护/健康检查/诊断与参数；组：日常/变更与质量/运行与诊断。
- 总览首装：“能力进化，从第一次对话开始”；主 CTA“去对话里开始”；次“先看看例子”；底部“当前还没有内容”；六项含“记忆条目 0”。
- 安静条：“现在没有需要你处理的事。”；注意条只列 count>0。
- 技能空库：“技能库里还没有技能”；CTA“去对话里创建技能”。
- 健康空库：“还没有可检查的技能”；CTA“去对话里创建技能”+“看一个例子”；底部“健康信号 13 项中已检查 3 项（1 项暂无数据）、10 项未运行；当前没有技能需要关注。”。
- 审批：折叠标题“变更说明”；stale 提示“目标在暂存后发生了变化；重新暂存会按当前内容重算计划，不会自动批准。”；主按钮“按当前内容重新暂存”；页脚“这里只处理进入「待我确认」的变更：点下「批准」后才会真正写入，过期或内容变化的不再提供批准；重复技能的合并另由「合并审批」控制。”。
- 合并：lede“合并审批已开启：…”；脚注“这里只处理确实重复的技能；单纯追加内容属于对已有技能的内容调整，不会进入合并队列。开启「合并审批」后，待批合并会同时出现在「待我确认」与「合并建议」，两处是同一决定。”。
- 整理首装：“首次整理稍后开始，无需操作”；说明“首次整理会先记录时间基线，之后按整理间隔在对话空闲时自动开始；想现在整理可点「立即整理」”。
- 维护 clean：“这次没有发现问题。”；partial：“这次检查没有完成。”；incomplete 横幅；“没有待处理的问题记录。”。
- 诊断：tabs“运行检查/本机自检/参数总览”；lede“检查插件、平台服务与数据连接是否正常；这里不会改动任何东西。”；数据锁“数据由当前进程持有，当前版本无法检查锁状态；仅作提示，不算故障。”。
- 设置：版本 `版本 0.74.0`；“兼容旧版设置 · 旧命名空间 evolution-merge”；“这个选项暂时只是保留兼容，当前版本不会生效；保存后不会改变任何行为。”。
- 帮助：“能力进化”+原副标题+“日常先看总览：有需要你处理的事会排在前面；待我确认、合并建议等有拍板事项时会显示角标。”。

## 3. 图差登记（不造假；已由 PHASE0-APPROVALS 签认）

| 项 | 目标图 | 实现/真实 DTO | 处置 |
|---|---|---|---|
| G-APPROVAL | memory 具体句“新增一条长期记忆，并替换一条已有偏好；修改后模型会在后续对话里带上。” | 通用白话“新增或替换 N 条记忆…”（N 来自真实 operationCount） | 接受通用句；记录图差；raw 进技术详情 |
| G-APPROVAL-COUNT | 主图 4/2/4、memory 2、merge 4 | 显示真实 `operationCount`（主 patch=1；memory 批量=1；merge 真实行） | 不写死；夹具记录实际值 |
| G-MERGE-SUMMARY | 目标理由/摘要原句 | 真实 merge plan 产出的人类叙事；机器/空回退通用白话 | COPY-MATRIX 记录实际 DTO 摘录与 fallback |
| G-DIAG-208 | rev=60/events=208/9 可用+1 未启用/2 命令/平台版本未知 | 真实 rc.4 + seed 读取；能对齐则对齐，差异记录 | evidence/0.74.0-diag208.json；不改假数 |
| G-REVIEW-RUNNING | 复核运行中态 | 无 DTO；不实现假状态 | 记录缺口，不阻断 |
| 版本/日期 | 目标旧图 0.72.2 / 固定日期 | 0.74.0 / 真实 DTO + 夹具固定时钟 | Phase 0 更新 mockup 版本行并重拍 settings 3 图 |

## 4. 最长语言/占位符/可读性检查

- 8 语种中 de/ru 通常最长：204px 导航、summary pill、按钮、表头、queue tabs 均允许换行/`min-width:0`；不缩字到 <12px；`[title]` 保留原文；截图 de/ru + 10/22px 字号。
- 占位符：`fillTemplate` 未知参数保留可见；单复数 `.one` 规则；所有 key 占位符名一致（i18n 测试）。
- 旧称清零：技能整理/整理/原始摘要/模型原始摘要/原始计划/接口没有提供/当前运行时没有消费者 等不得作为可见主文案出现（技术详情/契约原文除外）。

## 5. 实现期 i18n 覆盖（0.74.0）

- 新页面中文源文案：`i18n/catalog/pages.ts` **826 key × 8 语种**（238 条精确复用 0.73 已评审旧译，588 条由 5 个只读翻译咨询分批产出、主会话落盘；0 缺译；占位符逐 key 8 语种一致；非 ja 无汉字；中文 key 自身作 zh）。
- 组件/模型直接 `t('中文源串')`；动态 label/status/notice 也在 826 集合内（tests/client/i18n.test.ts 扫描全部 CJK t() 字面量核实）；`param-copy.ts` 44 字段 label/hint + groups/units/values 保持 44×8 已评审旧译（未改）；`target.ts` 壳/通用 8 语种；errors/time/approvalAge 旧译行补回。
- 已修 i18n 缺陷：维护/健康 signalSummary 中文 replace 手术、curator plain summary/result reason 忽略 t 返回中文、health dims 硬编码“字/约//个文件”、join('、'/'；') 中文标点；新增分隔符与计数模板行（`、`、`；`、`过期 {stale} · …`、`{n} 项操作`）。
- 真机：中文 10 页 + 英文 10 页与设置页截图（`evidence/0.74.0-screens/zh`、`en`）；英文扫描仅剩真实数据（r20-demo 正文/记忆原文）中文，无 UI 中文残留；ja/es/fr/de/ru/pt 未逐语种截图，单测覆盖行完整/占位符/非 ja 无汉字。
- 最长文案/10-22px 字号/自定义字体未逐项截图验收（已知余项）；DCR-REQ-02 见 PHASE0-APPROVALS §5。
