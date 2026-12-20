# 当前验收台账

本页记录**当前工作树**的验证状态，以 `packages/scripts/verify-budget.mjs`、`run-gates` 与真实命令输出为准。最后更新：2026-12-20（0.72.2 候选，待正式发布 / 公共 npm 新装验收）。

## 当前版本与状态

- 待发布版本：**0.72.2**（纸面工作台 UI 重做；用户已确认 `DESIGN.md` 方向与“旧展示面信息不得损失”约束）。工作树含实现、版本/清单/生成物/冻结账本同步；**尚未发布**，以 tag/CI/npm 结果为准。
- 最近正式版：**0.72.1 已发布**（2026-12-20；npm latest=0.72.1；GitHub Actions run `50628715736`，run number 2133，OIDC trusted publishing / SLSA provenance v1）；release commit `829a5748d286a4da28ebde23a4a41e2c29e2c286`，annotated tag `v0.72.1` → tag object `34452f89dda23334c9aef931653f921a357a07a4`。0.72.1 是 `v0.71.1` 对齐补丁，不是 `v0.69.1` 视觉恢复；新目标设计见 [audits/0.72.2-ui-redesign/DESIGN.md](../../audits/0.72.2-ui-redesign/DESIGN.md)，实现/验收见同目录 `IMPLEMENTATION.md`、`ACCEPTANCE.md`。

## 当前候选验证结果（0.72.2 release candidate）

- 全量测试：**648/648 pass，0 fail，0 skipped，0 cancelled**（135 specs，`node --test "packages/evolution/tests/**/*.test.ts"`，147.7 s；`audits/0.72.2-ui-redesign/full-tests-local.log`）；客户端 100/100。
- 预算：src.client **6,973** / 7,500；src.total 41,309 / 50,000；src.maxFile 598 / 600；tests.lines 23,514 / 55,000；tests.specs 135 / 450；scripts.lines 7,981 / 8,000；G01 PASS。
- G01–G08：**8/8 PASS**（G07 24/24 anchors killed；G08 3/3 tarballs，files 274/13/13，rows all=12/host=8；`audits/0.72.2-ui-redesign/gates-local.log`）。
- freeze：**84 files / 31 assets**，allowedPaths/allowedAssets 清空，无豁免；`check-freeze` / `check-assets` 与 G02 通过；新增 `tests/client/ui-redesign.test.ts`（12 条信息清单守卫），`ui-baseline.test.ts` 重建为纸面工作台 CSS 哈希基线（`61970674…8c3b`）。
- 独立复核：`ui-review` 逐页对照 0.72.1 源码复核信息/动作/状态/无障碍/布局/CSS 与测试，结论 **PASS WITH P2 NOTES**；最终 delta 复验 **PASS**。已修复：维护 `resultRef` 三态显示、8 张表横向滚动、设置展开完整 hint、左导航可见工作台上下文（h1）；P2 遗留：源码清单测试非 DOM 渲染测试、refresh-all 无 busy（0.72.1 既有）、平台外壳与非中文 375px 未逐语种截图；不阻断发布。
- 候选真机（隔离 home + 本地 0.72.2 tarball + Chrome 157）：10 导航全渲染、长描述折叠/展开、记忆用户画像、设置 7 卡/44 字段、审批 fixture 2 条（含过期）、暗色与 980px 窄屏；console errors/exceptions/failed requests/Evolution API 错误均为 0。证据与截图见 [ACCEPTANCE.md](../../audits/0.72.2-ui-redesign/ACCEPTANCE.md)、`audits/0.72.2-ui-redesign/screenshots/`、`evidence-candidate.json`。

## 沿用的安全/迁移覆盖

- 真实 VaultHome 写路径保护矩阵：pinned/background_review、protectedSkillNames/subagent、bundled 新 support、background pin 均由集成测试覆盖，G07 保护锚点指向真实写路径测试。
- 迁移：`plan/stage/verify/switch/rollback` 生命周期、活跃 run-owner 阻断、备份 manifest / receipt 篡改拒绝、pending memory proposal 导入并审批生效、`evolve-migrate` bin smoke 保留。
- provider `skipIfBusy`/`waitMs`、`syncExternal` fast/hash 范围与非法 mode 拒绝、1.0 home 离线迁移演练保留。
- 0.72.0/0.72.1 审核修复回归全部保留（技能描述两行 + 实测展开、设置未接入禁用与拒绝草稿、审批过期动作与提示、记忆单位/超限、整理与维护通知、合并空串归一化、共享样式哈希门禁）；0.72.2 新增 `ui-redesign.test.ts` 信息不损失清单与纸面工作台基线哈希。

## 已知剩余项

- 公共 npm 0.72.2 新装真机、G09 与 CI 字节对账待发布后完成并写入 `audits/0.72.2/`。
- `ui-redesign.test.ts` 为源码关键词/结构守卫而非 DOM 渲染测试；真实渲染由候选与公共新装 Chrome 截图覆盖。平台 `refresh-all` 无 busy 为 0.72.1 既有行为。
- 既有基线显示边界（维护可达性原始读数、诊断原始 key/技术标识）保留在原文或 disclosure 中，不伪造后端未提供的白话摘要；0.72.2 用 disclosure/等宽样式降低视觉噪音。
- freeze ledger 已按 0.72.2 候选树重建；任何 user surface 改动须重新同步审阅，不得以旧 allowed 清单放行。
- 桌面端按 DCR-G6-1 waived（用户 2026-11-18 Web-only 范围）；发布验收以真实 npm Web 为准。

## 发布前门槛

P0/P1 清零 → 全量测试/预算/结构/契约门禁全绿 → 版本/生成物/freeze 同步 → 不可移正式 tag → GitHub CI OIDC provenance 发布 → registry 字节/dist.attestations 与 CI 工件反查 → public npm fresh profile 真机验收并归档。
