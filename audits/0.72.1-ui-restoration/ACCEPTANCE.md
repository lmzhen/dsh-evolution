# 0.72.1 UI 恢复：多模态验收记录

## 1. 真实安装、同一数据、同一环境

| 版本 | 安装来源 | 隔离主目录（lab） | 端口 |
|---|---|---|---|
| `v0.71.1` 基线 | 公共 npm `@lmzhen/dsh-evolution-all@0.71.1`（新装，reused 0 / downloaded 9） | `r87-candidate/home-0711` | 3261 |
| `v0.72.0` 已发布对照 | 公共 npm `@lmzhen/dsh-evolution-all@0.72.0`（新装，downloaded 9） | `r87-candidate/home-0720` | 3262 |
| 恢复候选（本地 0.72.1 内容） | 本地 `prepare-release` 三包，file tarball 装入全新隔离 home | `r87-candidate/home-candidate` | 3260 |

- 三份 home 的 `evolution/state.db` 是同一份真实 0.71.1 r20 状态的快照，仅扩展了提交头中的可读数据：3 条长期记忆、2 条用户画像、1 个带 180 字长描述的技能 `r20-demo`。没有伪造后端状态或清空历史来制造“好看”的截图。
- 真实宿主：DSH `0.3.0-rc.2`，Node `v26.4.0`，Chrome `157.0.8103.81` headless + CDP，1440×900、浅色、中文。
- 三次 capture 均先用真实指针点掉平台自带的预览说明/登录提示再截图；旧版首次取证的原始图（含平台弹窗）仍保留在 [screenshots/v0.71.1](screenshots/v0.71.1)，不被覆盖。最终三组对照图均无平台弹窗遮挡。
- 候选 capture 结果：console errors `[]`、exceptions `[]`、failed requests `[]`；仅无模型凭据时 `/api/llm/*`、`/api/models/catalog` 的 401 属预期（设置页仍真实渲染 8 张卡/44 个字段，4 个未接入字段 `disabled=true`）。
- 机器可读事实：[旧版 capture.json](screenshots/v0.71.1-seeded/capture.json)、[0.72.0 capture.json](screenshots/v0.72.0-seeded/capture.json)、[候选 capture.json](screenshots/candidate-0.72.1/capture.json)。

## 2. 实际逐图查看后的对照

| 页面/状态 | v0.71.1 基线 | 已发布 0.72.0 | 恢复候选 | 判断 |
|---|---|---|---|---|
| 总览（有数据） | [01-overview](screenshots/v0.71.1-seeded/01-overview.png)：把技能 1、记忆 5 也列进“需要处理”，两个正常卡被描成异常粗边 | [01-overview](screenshots/v0.72.0-seeded/01-overview.png)：仅保留复核 3、健康 1 两个真异常，正常卡安静 | [01-overview](screenshots/candidate-0.72.1/01-overview.png)：与 0.72.0 的真状态一致，页头/导航/卡片/留白与旧版同一套语言 | 保留真实状态修正；不恢复假告警。C 端可一眼分清“要处理”和“只是数量”。 |
| 技能列表 | [02-skills](screenshots/v0.71.1-seeded/02-skills.png)：两行摘要省略号 | [02-skills](screenshots/v0.72.0-seeded/02-skills.png)：两行摘要 | [02-skills](screenshots/candidate-0.72.1/02-skills.png)：同一原规则两行摘要 | 无漂移，CSS 基线门禁锁定。 |
| 技能详情（长描述） | [11-collapsed](screenshots/v0.71.1-seeded/11-skill-detail-collapsed.png)：两行截断且无入口，用户永远读不到后半段 | [11-collapsed](screenshots/v0.72.0-seeded/11-skill-detail-collapsed.png)：默认整段展开成 4 行，正文/附件/历史整块下移，页面节奏变了 | [11-collapsed](screenshots/candidate-0.72.1/11-skill-detail-collapsed.png)：恢复旧版两行 + 10px 间距的 66px 原样式小按钮「展开全部」；[12-expanded](screenshots/candidate-0.72.1/12-skill-detail-expanded.png) 点开后完整 4 行、按钮变「收起」`aria-expanded=true` | 必要可读性修复用原控件完成；默认首屏回到基线。修复了审查发现的按钮被 flex 拉满、无间距、刷新后不重算/不复位问题。 |
| 记忆（token 模式） | [03-memory](screenshots/v0.71.1-seeded/03-memory.png)：两行事实，但显示“预算 199 / 800 字符”和“估算 token 约 145 / 800 token”，进度条 25% 混用单位 | [03-memory](screenshots/v0.72.0-seeded/03-memory.png)：删掉第二行，只剩“预算 约 145 / 800 token”，进度条 18% 但标签写成“估算 token” | [03-memory](screenshots/candidate-0.72.1/03-memory.png)：恢复两行事实与「预算」条标签；数值改为真实 token 预算 `约 145 / 800 token` + `字符数 199`，进度 18% | 保留正确单位；恢复旧版高度与信息密度。 |
| 设置（未接入字段） | [22-card](screenshots/v0.71.1-seeded/22-settings-card.png)：未接入字段看起来可编辑、有「保存」，旧说明完整 | [22-card](screenshots/v0.72.0-seeded/22-settings-card.png)：控件禁用、标题带「未接入」徽标，但原字段说明被整段替换成兼容声明 | [22-card](screenshots/candidate-0.72.1/22-settings-card.png)：原件仍禁用；右标回到原灰色 muted「未接入」；保留原字段说明并接上兼容声明（中文标点间不再多出空格） | 必要真状态保留；撤掉新增黄色警示徽标与说明替换，回到旧组件语言。 |
| 整理 | [07-curator](screenshots/v0.71.1-seeded/07-curator.png) | [07-curator](screenshots/v0.72.0-seeded/07-curator.png) | [07-curator](screenshots/candidate-0.72.1/07-curator.png)：同旧版卡片/运行记录；仅已存在真运行时展示新文案 | 正常态像素与旧版一致；仅对 partial/failed/skipped 真状态改通知（见下）。 |
| 维护（正常报告） | [08-maintenance](screenshots/v0.71.1-seeded/08-maintenance.png) | [08-maintenance](screenshots/v0.72.0-seeded/08-maintenance.png) | [08-maintenance](screenshots/candidate-0.72.1/08-maintenance.png) | 正常态同旧版；未完成/跳过/拒绝分支修正见下。 |
| 健康/诊断/复核/审批/合并/用户画像 | 见旧版同名图 | 同左 | 见候选同名图：[健康](screenshots/candidate-0.72.1/09-health.png)、[诊断](screenshots/candidate-0.72.1/10-diagnostics.png)、[复核](screenshots/candidate-0.72.1/04-review.png)、[审批](screenshots/candidate-0.72.1/05-approval.png)、[合并](screenshots/candidate-0.72.1/06-merge.png)、[用户画像](screenshots/candidate-0.72.1/13-memory-user.png) | 默认布局/控件/密度与旧版同一套；真数据变化只来自后端真实状态（例如复核发现计数由旧版漏计 2 变为 3）。 |

## 3. 保留的可见差异（均有真实状态触发）

1. **总览**：正常技能/记忆不再被标成告警；只有后端真实复核/健康异常保留强调。触发：有技能/记忆但告警数为 0。旧版的“需要处理”包含正常项本身就是误导，不恢复。
2. **技能详情**：只有描述真的被两行截断时，才多出一个原样式小按钮「展开全部」；短描述完全旧样。触发：`scrollHeight > clientHeight + 1`，由浏览器实测，不靠文案或固定行数猜测。
3. **记忆**：token 模式保留两行，但第二行从重复的“估算 token”改为真实字符数；预算、进度条、超限提示全部用同一真实单位。超限时只保留状态徽标 + 一条状态提示，不再重复三次。字符模式仍显示原估算 token 行。
4. **设置**：4 个未接入字段禁用、无保存按钮、右标为原 muted「未接入」；有旧覆写值时仍显示原 info「已覆写」。说明去掉了新增的整段替换，但原说明后接真实兼容声明；拒绝保存保留草稿并报错。触发：`field.applies !== 'live'` 或保存被拒。
5. **审批**：过期项保留服务端授权的拒绝/取消，提示改回旧版行内 muted 小字，不新增通栏红框；过期且不适用时仍显示旧版不适用提示。正常待批项无变化。
6. **整理/维护的运行通知**：只有 `ok:true` 且没有跳过/失败才显示绿色完成；partial 不再说成“全部失败”，跳过/取消/拒绝不再附协议码 `(cooldown)`、`(interval)`、`RUN_EXPIRED`。未完成的维护审计只说本地化的“这次检查没有完成，结果不完整”，不再渲染不存在的 `.evo-notice-warn` 或英文 `noIssuesReason`。
7. **合并**：仅当真实行有 `expiresAt` 时出现到期 chip；空 `a/b/summary` 不再产生“查看双方”幻影控件或空摘要行。

## 4. 审查后实际修掉的问题（第二轮）

- 维护未完成提示使用不存在的 `.evo-notice-warn`，实际是无声的普通框，并泄漏英文内部原因 → 改为既有错误提示组件 + 本地化文案，删除死类与原始原因显示。
- 整理局部失败被说成“这次操作没有生效”，维护常规冷却被说成红色失败并带 `(cooldown)` → 改为按 `ok` / 结果区分部分成功、跳过、取消、拒绝，全部白话且不露协议码。
- 审批过期项被放大成通栏红框 → 恢复旧版 muted 行内提示，同时保留合法按钮。
- 记忆超限提示重复三次 → 只保留一处。
- 技能展开按钮被 `.evo-detail` 的 flex 拉伸为整行、与描述无间距；描述变化后状态不复位、变窄时无按钮 → 用既有 `.evo-inline` 保持 66px 原小按钮，`.evo-detail` 提供 10px 间距；按描述 key 复位并用 `ResizeObserver` 双向重测。
- 未接入字段拼接说明时中文句号后多出 ASCII 空格 → 按语言处理句间距。
- 合并空串投影回退成幻影按钮 → 恢复基线空值归一化。

以上均有纯逻辑回归（`ui-restoration.test.ts`、`approval-presentation.test.ts`、`adapters.test.ts`）或真实浏览器测量（见候选 `capture.json` 的 `skillDetail.metrics/expanded`：`scrollHeight 72 / clientHeight 36`、父级 `display:flex; gap:10px`、按钮宽 66px；展开后高度与完整文案一致）。共享样式哈希门禁保持旧版 182 行 CSS 仅一个已审阅的 `.evo-skill-desc--expanded` 例外，不新增 CSS 覆写。

## 5. 边界与未冒充的验证

- 种子真实 home 没有 pending 审批、合并待批、整理局部失败、维护超时/跳过或维护未完成报告，因此这些状态的**通知/状态表**由纯函数单测覆盖（`ui-restoration.test.ts`、`approval-presentation.test.ts` 等），没有伪造截图，也不声称在真实界面逐个触发过。
- 旧版 CSS 基线自身已有的显示边界（维护可达性表的范围标识在窄列内折行、健康信号个别 `unobserved` 值直接显示英文状态词、诊断页环境事实中的计数字符串）在 `v0.71.1` 已存在；本次是恢复基线并修正 0.72.0 漂移，不改这些旧行为，也不把它们算作本次修复成果。
- 旧版首次截图中的平台预览/登录弹窗属于平台自带 onboarding，不是插件 UI；已保留原始证据并在三组对照中统一先关闭。
