# 0.74.0 设计翻译表（目标 selector/几何/令牌 → 新 `evo-*` / CSS 变量）

目标唯一视觉真相：[mockups/paper-workbench.css](mockups/paper-workbench.css)（441 行）与 22 图；规则：**逐条复制目标对应规则并替换 token/类名**，不得凭印象重写。组件 CSS 不写裸 hex（tokens 除外）；字阶/控件高写 `var(--evo-fs-*)`/`var(--evo-control-h-*)`，默认 14px 时等于目标 px。`@media (hover:hover)` 包裹 hover；transition/animation 只在 `prefers-reduced-motion: no-preference` 内；motion.css 最后。

## 1. 令牌（浅色，tokens.css.ts；全部限定在 `.evo-workbench/.evo-settings-page/.evo-install-scope/.evo-popover`，不写 `:root`）

| 目标变量/值 | 新变量 | 用途 |
|---|---|---|
| 白画布 `#ffffff` / 侧栏 `#fafaf9` | `--evo-bg` / `--evo-side` | 画布/浅侧 |
| 主文 `#1b211b` / 次文 `#3e4740` / 三级 `#5c655e` | `--evo-ink` / `--evo-ink-2` / `--evo-ink-3` | 文字层级（对比 ≥4.5/≈6） |
| 发丝线 `#e1dfd8` / 淡线 `#eceae4` | `--evo-line` / `--evo-line-soft` | 0.5px 分隔 |
| hover `#f4f4f1` / active `#ecece7` | `--evo-hover` / `--evo-active` | 交互浅底 |
| accent `#235e4c` / weak `#ecf4f0` / line `#b1cfc1` | `--evo-accent` / `--evo-accent-weak` / `--evo-accent-line` | 墨绿页级动作/成功 |
| warn `#925022` / weak `#fbf1e8` / line `#e8cfba`；warn-badge-ink 按目标 | `--evo-warn` / `--evo-warn-weak` / `--evo-warn-line` / `--evo-warn-badge-ink` | 注意/提醒 |
| danger `#9a3f26` / weak `#fbf0eb` / line `#efc9bc` | `--evo-danger` / `--evo-danger-weak` / `--evo-danger-line` | 错误/过期 |
| info `#3f5d72` / weak `#eef3f7` / line `#c9d9e3` | `--evo-info` / `--evo-info-weak` / `--evo-info-line` | 未知/中性 |
| 实心按钮/反色/输入禁用/开关/焦点/阴影/遮罩 | `--evo-accent-solid` `--evo-accent-solid-hover` `--evo-on-accent`；`--evo-ink-solid` `--evo-ink-solid-hover` `--evo-on-ink`；`--evo-input-disabled-*`；`--evo-disabled-*`；`--evo-switch-off-bg/#7f8680` `--evo-switch-off-line/#6f766f` `--evo-switch-thumb`；`--evo-focus:#235e4c`；`--evo-shadow-*` `--evo-backdrop` | 组件状态 |
| 字体 | `--evo-font: var(--dsh-font-family-text,"Segoe UI"),"Microsoft YaHei UI",…`；`--evo-mono: var(--dsh-font-family-code, ui-monospace),…` | 用户字体优先/目标回退；不用 `--dsw-font-family`（恒定义） |
| 字号/控件高 | `--evo-font-delta: var(--dsh-content-font-delta, calc(var(--dsh-content-font-size,14px) - 14px))`；`--evo-fs-20/19/17/14/13-5/13/12-5/12`；`--evo-control-h-md/sm` | 默认值=目标 px；用户字号缩放 |
| 圆角 | `--evo-radius-xs 7/sm 8/md 9/lg 10/xl 12/2xl 16` + pill 999 | 圆角体系 |

暗色：`body[data-ds-dark-theme] :where(...)` 派生（bg `var(--dsw-alias-bg-base,#151517)`；surface #1c1c1f；ink #f4f6f4/#c9d0ca/#a4ada6；accent #7fd3ae；solid #2f7a60、hover #2a6e57；warn #f0b388；danger #f29b83；info #9cc6dc；switch off #6a726c/#7d857f；focus #7fd3ae；shadow/backdrop）。**禁用态按 WCAG inactive UI components 豁免**，非禁用组合须 ≥4.5/≥3（contrast.test.ts）。

## 2. 类名映射

| 目标 | 新类 | 目标 | 新类 |
|---|---|---|---|
| `.app/.platform-side/.platform-foot` | 平台外壳（不重写；插件只渲染 `.evo-workbench`） | `.evo-nav` | `.evo-nav` |
| `.nav-group/.nav-label/.nav-item/.nav-badge` | `.evo-nav-group/.evo-nav-group-title/.evo-nav-item/.evo-nav-badge` | `.main` | `.evo-main`（container `evo-main`） |
| `.view/.view-pad` | `.evo-view/.evo-view-pad` | `.page-head/.page-head-copy/.page-title/.page-lede/.head-actions` | `.evo-page-head/.evo-page-head-copy/.evo-page-title/.evo-page-lede/.evo-head-actions` |
| `.head-note/.head-tabs/.head-tab` | `.evo-head-note/.evo-head-tabs/.evo-head-tab` | `.btn/.btn-sm/.btn-accent/.btn-ink/.btn-ghost` | `.evo-btn/.evo-btn-sm/.evo-btn-accent/.evo-btn-ink/.evo-btn-ghost` |
| `.pill/.pill.ok/...` | `.evo-pill[data-tone=ok|warn|danger|info|neutral|outline]` | `.queue-head/.queue-tabs/.queue-tab/.queue-filter` | `.evo-queue-head/.evo-queue-tabs/.evo-queue-tab/.evo-queue-filter` |
| `.stat-row/.stat/.is-wide/.is-stacked` | `.evo-stat-row/.evo-stat/.is-wide/.is-stacked` + `.evo-stat-link` | `.tech/.tech-body/.raw-inline-details` | `.evo-tech/.evo-tech-body/.evo-raw-inline` |
| `.empty-main/.empty/.empty-pad` | `.evo-empty-main/.evo-empty/.evo-empty-pad` | `.decision/.decision-head/.decision-title/.events/.facts/.actions` | `.evo-decision/.evo-decision-head/.evo-decision-title/.evo-events/.evo-facts/.evo-decision-actions` |
| `.settings-*`（插件内容区） | `.evo-settings-*`（平台壳 `.options` 等不改） | `.review-*/.memory-*/.health-*/.maint-*/.diag-*` | 对应 `.evo-*` 或通用组件（见下） |

## 3. 关键布局/几何（默认 14px；全部来自目标 CSS / PLAN §6.3–§6.4）

- `.evo-workbench` flex 100%；`[data-layout="compact"]` column；nav 204px（padding 16 10 12，gap 14）；nav-item min-height 32 / 13.5px / 圆角 8 / active `--evo-active`；badge 20px warn-weak/warn-line/warn-badge-ink；help 按钮左下。
- `.evo-main` flex column、`overflow:hidden`、`container-type:inline-size; container-name:evo-main`；`.evo-view-pad` padding 6 24 20、gap 12、overflow-y auto、overflow-x hidden。
- `.evo-page-head` `min-height:calc(64px + delta*1.6)`、padding 6 24、flex-wrap；title 20/700/1.4、可换行；lede 13/1.5 ink-2；actions flex-wrap。
- Skills：`.evo-skills-split`（data-narrow=true → column，aside/detail 全宽）；aside 280、controls padding 12 12 8、list-scroll 独立滚动、aside-foot 贴底；detail 独立滚动。
- `.evo-stat-row` flex-wrap、`--evo-stat-min:calc(140px + delta*8)`；`.evo-stat` flex 1 1 0、min-width；`.is-wide` flex 1.7 1 0、min-width calc(min*1.7)；`.is-stacked` column、padding 10 12 9、hint min-height calc(2*1.45em)/text-wrap balance；`@container evo-main 760px` 下 overflow-wrap anywhere。
- `.evo-facts-grid` 4 列（max-content/minmax/…），@container 760→2 列、460→1 列；`.evo-btn` auto 高 min-height/padding 4 12/折行/居中；`.evo-btn-sm` 28/12.5/圆角7；`.evo-pill` 22/12/650/软底无描边；`.evo-switch` 36×20/15px thumb。
- `.evo-table-wrap` 唯一内部横滚；表格 13.5px/行高 1.55/表头 12.5/600 ink-3/数字 tabular-nums；`.evo-sr-only` 标准 visually-hidden；`.evo-help-pop` portal、width min(286px, calc(100vw-16px))、max-height calc(100vh-16px)、overflow-y auto、clamp 定位。
- 帮助/暗色/对比度/reduced-motion/字号偏好验收见 ACCEPTANCE-RUBRIC B。

## 4. 必须逐项落码的视觉点

见 PLAN §6.4 表（页头/页脚、统计卡 modifier 契约、通知/安静条/警告条、按钮、开关、胶囊、队列/头部 tabs、决策卡/卡、空态、列表/表格、技术详情、字段、帮助、动效、暗色、字号字体、响应式）。实现时对照目标 CSS/截图；偏差登记本文件与多模态评审回执。
