# 当前验收台账

本页记录**当前工作树**的验证状态，以 `packages/scripts/verify-budget.mjs`、`run-gates` 与真实命令输出为准。最后更新：2026-12-20（0.72.1 发布后）。

## 当前版本与状态

- 当前版本：**0.72.1 已发布**（2026-12-20；npm latest=0.72.1；GitHub Actions run `50628715736`，run number 2133，OIDC trusted publishing / SLSA provenance v1）。
- release commit `829a5748d286a4da28ebde23a4a41e2c29e2c286`；annotated tag `v0.72.1` → tag object `34452f89dda23334c9aef931653f921a357a07a4`。tag 发布后不可移动；后续文档提交在 tag 之后。
- 0.72.1 的目标是恢复 0.72.0 改动前的 `v0.71.1` 表现层，并保留 0.72.0 的真实状态/契约修复。**发布后用户纠偏**：其记忆中的原界面是 `v0.69.1` 的右上角子界面模式；核对确认左导航自 `v0.70.0`（1.0 重写）才引入。因此 0.72.1 是 `v0.71.1` 对齐补丁，不是 `v0.69.1` 视觉恢复；新目标设计稿见 [audits/0.72.2-ui-redesign/DESIGN.md](../../audits/0.72.2-ui-redesign/DESIGN.md)（仅设计，尚未改代码）。

## 当前验证结果（0.72.1 release commit）

- 全量测试：**636/636 pass，0 fail，0 skipped，0 cancelled**（134 specs，`node --test "packages/evolution/tests/**/*.test.ts"`，175.7 s，隔离 `DSH_HOME`/`TEMP`）；CI build job unit tests 同步通过。
- G01 verify-budget：**PASS**（src.client 6,753 / 7,500；src.total 41,091 / 50,000；src.maxFile 598 / 600；tests.lines 23,449 / 55,000；tests.specs 134 / 450；tests.maxSpec 922 / 1,000；scripts.lines 7,977 / 8,000）。
- G02 verify-structure：**PASS**（0 violation / 0 pending）。
- G03 verify-generated：**PASS**（3×8 locale + 2 patch + gen-registry，版本 0.72.1）。
- G04 verify-expiry：**PASS**（migrate-v1-e2 sunset 0.72.0 / expires 0.73.0；PTC 平台例外 expires 0.73.0）。
- G05 verify-platform-contract：**PASS**（rc.2 冻结契约，12/8 行）。
- G06 verify-parity：**PASS**（259 implemented / 95 deleted / 0 pending / 0 violation）。
- G07 verify-mutations：**PASS**（24/24 anchors killed）。
- G08 verify-release-artifacts：**PASS**（CI `evolution-dist` artifact `17367615725`：3/3 tarballs，files 274/13/13，rows all=12 / host=8）。
- G09 verify-published：**PASS**（exit 0；公共 npm 三包 0.72.1 = CI 工件字节；`dist.integrity`/`dist.shasum` ok；fresh profile source=registry、all 12 rows/1 bare root/loadsClient true、host 8 rows/0 bare root/loadsClient false；violations 0、cannotDecide 0、rehearsal false）。
- freeze ledger：已重建为 0.72.1 release tree 基线（**84 files / 31 assets**，allowedPaths/allowedAssets 清空，无豁免；新增 `packages/evolution/src/client/view-feedback.ts` 进入 scope；本地 check-freeze / check-assets 与 CI Linux freeze 步骤均通过）。
- 真机：公共 npm 0.72.1 新装两个隔离 home（all / host）均 reused 0 / downloaded 9 / added 9；真实 DSH 0.3.0-rc.2 启动 3265/3266，8/8 只读 query HTTP 200 / ok；Chrome 157 打开 all 实例，10 个导航与设置页（8 卡 / 44 字段、版本 0.72.1、4 未接入 disabled）真实渲染，console errors / exceptions / failed requests / HTTP errors 均空。证据见 [audits/0.72.1/RELEASE-EVIDENCE.md](../../audits/0.72.1/RELEASE-EVIDENCE.md)、[PUBLIC-NPM-FRESH-INSTALL.md](../../audits/0.72.1/PUBLIC-NPM-FRESH-INSTALL.md)。
- 0.72.1 不声明独立七轴 review receipt（G10–G12 未重签）；不把 0.71.1 / 0.72.0 历史 receipt 冒充本版本。
- doc-links / 文档生成物：0.72.1 release commit 的 G03 通过；随后 docs/audit 更新不改产品源码与冻结 scope 文件。

## 沿用的安全/迁移覆盖

- 真实 VaultHome 写路径保护矩阵：pinned/background_review、protectedSkillNames/subagent、bundled 新 support、background pin 均由集成测试覆盖，G07 保护锚点指向真实写路径测试。
- 迁移：`plan/stage/verify/switch/rollback` 生命周期、活跃 run-owner 阻断、备份 manifest / receipt 篡改拒绝、pending memory proposal 导入并审批生效、`evolve-migrate` bin smoke 保留。
- provider `skipIfBusy`/`waitMs`、`syncExternal` fast/hash 范围与非法 mode 拒绝、1.0 home 离线迁移演练保留。
- 0.72.0/0.72.1 审核修复回归：技能描述默认两行摘要 + 实测截断才出现小按钮、刷新/变宽后重算、设置未接入禁用与拒绝保存保留草稿、审批过期合法按钮与旧态提示、记忆正确单位与单一超限提示、整理/维护不撒谎通知、合并空串归一化、共享样式基线哈希门禁与纯逻辑回归（`ui-baseline.test.ts`、`ui-restoration.test.ts`）。

## 已知剩余项

- **视觉基线纠偏**：0.72.1 仅对齐 v0.71.1；用户要求保留左侧导航并吸收 v0.69.1 子界面审美。当前只有设计提案与 11 张目标示意图，尚未获批、未改代码。
- 既有基线显示边界（例如维护可达性范围标识折行、部分技术标识/原始读数）在 0.69.1/0.71.1 已存在；0.72.2 设计稿用白话摘要与等宽不折行方案处理，待实现。
- freeze ledger 已按 0.72.1 release tree 重建；后续任何 user surface 改动须重新同步并审阅，不得以旧 allowed 清单自动放行。
- 桌面端按 DCR-G6-1 waived（用户 2026-11-18 Web-only 范围）；发布验收以真实 npm Web 为准。

## 发布前门槛

P0/P1 清零 → 全量测试/预算/结构/契约门禁全绿 → 版本/生成物/freeze 同步 → 不可移正式 tag → GitHub CI OIDC provenance 发布 → registry 字节/dist.attestations 与 CI 工件反查 → public npm fresh profile 真机验收并归档。新 UI 方向需先获用户确认后再进入代码阶段。
