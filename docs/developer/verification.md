# 当前验收台账

本页记录**当前工作树**的验证状态，以 `packages/scripts/verify-budget.mjs`、`run-gates` 与真实命令输出为准。最后更新：2026-12-20（0.72.2 发布后）。

## 当前版本与状态

- 当前版本：**0.72.2 已发布**（2026-12-20；npm latest=0.72.2；GitHub Actions [run 50638175848](https://github.com/lmzhen/dsh-evolution/actions/runs/50638175848)，run number 2134，OIDC trusted publishing / SLSA provenance v1）。
- release commit `2d44a99109e885712034b8390e626e31d174956f`；annotated tag `v0.72.2` → tag object `9b817842ed31752b754c374dd9095369af53e60a`。tag 发布后不可移动；发布后文档/证据提交在 tag 之后。
- 0.72.2 是用户确认目标设计后的**纸面工作台 UI 重做**：保留左侧分组导航，吸收 `v0.69.1` 子界面形态，并保留 0.72.1 展示面全部信息/动作/状态（以 disclosure 保留原文读数，不伪造后端未提供摘要）。设计/实现/取舍/验收：[audits/0.72.2-ui-redesign/](../../audits/0.72.2-ui-redesign/)。上一正式版 0.72.1（run 50628715736）已归档，其 tag/证据未动。
- 0.72.2 不声明独立七轴 review receipt（G10–G12 未重签）；不把 0.71.0/0.72.0/0.72.1 历史 receipt 冒充本版本。

## 当前验证结果（0.72.2 release commit）

- 全量测试（本地 release commit）：**648/648 pass，0 fail，0 skipped，0 cancelled**（135 specs，147.7 s；`audits/0.72.2-ui-redesign/full-tests-local.log`）。CI build job unit tests：648 tests / 646 pass / 0 fail / 2 skipped（可选平台源码 lane：未设 `DSH_EVOLUTION_PLATFORM_SOURCE` / `DSH_EVOLUTION_PLATFORM_NODE_MODULES`，与 0.72.0 同类；`audits/0.72.2/ci-build-summary.log`）。
- 预算：src.client **6,973** / 7,500；src.total 41,309 / 50,000；src.maxFile 598 / 600（`vault.ts` 未动）；tests.lines 23,514 / 55,000；tests.specs 135 / 450；scripts.lines 7,981 / 8,000；G01 PASS。
- G01–G08：**8/8 PASS**（本地 G07 24/24 anchors killed；CI G07 24/24、G08 3/3 tarballs / files 274/13/13 / rows all=12 host=8；`audits/0.72.2-ui-redesign/gates-local.log`、`evidence/0.72.2-gates-ci.json`）。
- freeze：**84 files / 31 assets**，allowedPaths/allowedAssets 清空，无豁免；本地与 CI freeze 步骤通过；`ui-baseline.test.ts` 锁定新纸面工作台 CSS（`61970674…8c3b`），新增 `ui-redesign.test.ts`（12 条信息清单守卫）。
- 独立复核：`ui-review` 逐页对照 0.72.1 源码复核信息/动作/状态/无障碍/布局/CSS/测试，**PASS WITH P2 NOTES**；最终 delta 复验 **PASS**。已修复维护 `resultRef` 三态显示、8 表横向滚动、设置展开完整 hint、左导航可见工作台上下文（唯一 h1）；P2 遗留（非 DOM 渲染测试、refresh-all 无 busy、平台外壳/非中文 375px 未逐语种截图）记录在 `ACCEPTANCE.md` §3。
- 公共 npm 工件以 CI `evolution-dist` artifact `17370509789`（zip 946409 B，SHA-256 `d3271775…d39c`）为准：runtime `935997 B` / `52aef57f…114a`；all `4984 B` / `ed2719a3…6bc8`；host `3929 B` / `8ec0c2e8…96b1`；三包 registry 实下载字节/哈希与 CI 逐包一致，均带 npm publish + SLSA provenance v1 attestations。
- G09 verify-published：**exit 0**（`--version 0.72.2 --registry-url https://registry.npmjs.org --dist <CI evolution-dist> --fresh-evidence evidence/0.72.2-fresh-profile.json`）；registry mode `http`；三包 `matches:true`、`dist.integrity`/`dist.shasum` ok；violations 0、cannotDecide 0；fresh `found:true`/`rehearsal:false`/`source:registry`/`freshHome:true`；all 12 rows / bareRoots 1 / loadsClient true，host 8 rows / bareRoots 0 / loadsClient false。存档 `evidence/0.72.2-g09-public.json`。
- 公共 npm 新装真机：全新隔离 `r93-public-0722/home-all`、`home-host` 从公共 registry 新装 0.72.2，两次 exit 0、reused 0 / downloaded 9 / added 9；真实启动 3272/3273，启动日志无 warning/error；8/8 只读 query 两套 HTTP 200 / ok；Chrome 157 打开公共 all 实例，10 导航全渲染、设置 7 卡 / 44 字段、版本 `0.72.2`、4 未接入 disabled，console errors / exceptions / failed requests / HTTP errors 均为空。证据见 [audits/0.72.2/RELEASE-EVIDENCE.md](../../audits/0.72.2/RELEASE-EVIDENCE.md)、[PUBLIC-NPM-FRESH-INSTALL.md](../../audits/0.72.2/PUBLIC-NPM-FRESH-INSTALL.md)、`audits/0.72.2/screenshots/public-npm-fresh/`。
- CUA 真机补充：按用户要求用 `cua_run_code` 在真实前台 Chrome 157 窗口操作另一套公共新装 `r94-cua-public-0722/home-all`（宿主 3274）：打开能力进化、十页切换、账号菜单→设置→能力进化、7 卡/44 字段/4 未接入禁用、展开完整 hint、开关保存（已保存/已修改）与恢复默认（已恢复默认值/默认/off）；19 张 CUA 窗口截图在 `audits/0.72.2/screenshots/cua-public/`，记录 [CUA-REAL-MACHINE.md](../../audits/0.72.2/CUA-REAL-MACHINE.md)、`audits/0.72.2/cua-public-evidence.json`。边界：空 home；用户画像 pill 一次点击遇 `WINDOW_OBSCURED` 未重试；本轮未另挂控制台监听。

## 沿用的安全/迁移覆盖

- 真实 VaultHome 写路径保护矩阵：pinned/background_review、protectedSkillNames/subagent、bundled 新 support、background pin 均由集成测试覆盖，G07 保护锚点指向真实写路径测试。
- 迁移：`plan/stage/verify/switch/rollback` 生命周期、活跃 run-owner 阻断、备份 manifest / receipt 篡改拒绝、pending memory proposal 导入并审批生效、`evolve-migrate` bin smoke 保留。
- provider `skipIfBusy`/`waitMs`、`syncExternal` fast/hash 范围与非法 mode 拒绝、1.0 home 离线迁移演练保留。
- 0.72.0/0.72.1 审核修复回归全部保留（技能描述两行 + 实测展开、设置未接入禁用与拒绝草稿、审批过期动作与提示、记忆单位/超限、整理与维护通知、合并空串归一化、共享样式哈希门禁）；0.72.2 新增 `ui-redesign.test.ts` 信息不损失清单与纸面工作台基线哈希。

## 已知剩余项

- 公共新装为干净空 home；长描述折叠/展开、记忆写入内容、审批决策行（含过期）与暗色/980px 窄屏由候选 seeded 证据覆盖（`audits/0.72.2-ui-redesign/screenshots/{candidate,candidate-fixtures,responsive}/`），不在公共空 home 上重复声称。
- `ui-redesign.test.ts` 为源码关键词/结构守卫而非 DOM 渲染测试；真实渲染由候选与公共新装 Chrome 截图覆盖。平台 `refresh-all` 无 busy 为 0.72.1 既有行为。
- 既有基线显示边界（维护可达性原始读数、诊断原始 key/技术标识）保留在原文或 disclosure 中，不伪造后端未提供的白话摘要；0.72.2 用 disclosure/等宽样式降低视觉噪音。
- 0.72.2 未改依赖清单；`pnpm add` 输出含 pnpm peer 检查提示（安装 exit 0、启动日志无 warning/error、只读 API 通过），未在本轮定位消除。
- 桌面端按 DCR-G6-1 waived（用户 2026-11-18 Web-only 范围）；发布验收以真实 npm Web 为准。
- freeze ledger 已按 0.72.2 release tree 重建；后续任何 user surface 改动须重新同步审阅，不得以旧 allowed 清单放行。

## 发布前门槛

P0/P1 清零 → 全量测试/预算/结构/契约门禁全绿 → 版本/生成物/freeze 同步 → 不可移正式 tag → GitHub CI OIDC provenance 发布 → registry 字节/dist.attestations 与 CI 工件反查 → public npm fresh profile 真机验收并归档。
