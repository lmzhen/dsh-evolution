# 当前验收台账

本页记录**当前工作树**的验证状态，以 `packages/scripts/verify-budget.mjs`、`run-gates` 与真实命令输出为准。版本与行为细节更新于 2026-12-18；清债后独立复核与根治验收见仓库外唯一方案文档 `full-code-audit-2026-12-15/43-evolution-2-target-architecture.md` 的“清债后独立复核与根治方案（Round 1199，2026-12-18）”。

## 当前版本与状态

- 当前版本：**0.71.1 已发布**（2026-12-19；npm latest=0.71.1；GitHub Actions run `50352878765`，OIDC trusted publishing/provenance）。
- measured commit `8b32433b`（tree `b5560548`）；annotated tag `v0.71.1` → tagCommit `b7c1c51fb`；post-publish evidence/docs commit 在 tag 后。0.71.0 为前一版。
- 旧 0.69 `migrate home`/旧 0.69 迁移管线、旧 HomeKernel 实现与旧 `WritePolicy` 注册处理器已删除（DCR-21 用户授权）。

## 当前验证结果

- 全量测试：**510/510 pass**（103 specs，`node --test "packages/evolution/tests/**/*.test.ts"`）。
- G01 verify-budget：**PASS**（源码 40,273 / 50,000、shared 2,599 / 2,712、migrate 1,557 / 2,500、tests.lines 19,813 / 55,000、tests.specs 103 / 450、scripts.lines 7,977 / 8,000、maxFile 599 / 600）。
- G02 verify-structure：**PASS**（含 vault/change/diagnosis/jobs 层与 shared/domain 依赖规则）。
- G03 verify-generated：**PASS**（3×8 locale + 2 patch + gen-registry，版本 0.71.1）。
- G04 verify-expiry：**PASS**（migrate-v1-e2 migrator sunset 0.72.0 + PTC 平台例外）。
- G05 verify-platform-contract：**PASS**（rc.2 冻结契约，12/8 行）。
- G06 verify-parity：**PASS**（264 implemented / 6 equivalent / 90 deleted / 0 pending / 0 violation；DCR-21 删除项为显式白名单，非自动通过）。
- G07 verify-mutations：**24/24 anchors killed**（含真实写路径 protection、protected-name、Vault CAS、迁移 receipt 校验）。
- G08 verify-release-artifacts：**PASS**（CI run 50352878765 dist：3/3 tarballs，files 261/13/13，all rows=12 / host rows=8）。
- G09 verify-published：**PASS**（registry 三包 0.71.1 字节/size = CI artifact；fresh profile source=registry、all12/host8/hostLoadsClient=false；r19 真机设置界面 8 卡/44 字段与 reviewNotice 下拉验证）。
- G11 verify-release-evidence：**PASS**（12/12 gate ledger，packages bound=true，freshProfile/realMachine/review 通过；desktop waived）。
- G12 verify-review：**PASS**（reviewer final-review-071、independent true、verdict pass、7/7 axes、12 items）。
- G10 verify-tag-evidence：**PASS**（tag v0.71.1 → b7c1c51fb；measured 8b32433/tree b5560548；tag diff 仅 2 个 evidence 文件）。
- freeze ledger：已重建为 0.71.1 工作树基线（84 files / 31 assets，allowedPaths/allowedAssets 清空；check-freeze 与 check-assets 均 exit 0）。
- doc-links：**PASS**（13 docs；如后续改文档需重跑）。

## 已验证的安全/迁移路径

- 真实 VaultHome 写路径保护矩阵：pinned/background_review、protectedSkillNames/subagent、bundled 新 support、background pin 均由集成测试覆盖，且 G07 保护锚点指向真实写路径测试。
- 迁移：`plan/stage/verify/switch/rollback` 1.0 home 生命周期；旧 home 活跃 run-owner 阻断 stage、备份 manifest 篡改拒绝、receipt 篡改拒绝、pending memory proposal 导入并审批生效；`evolve-migrate` bin 通过 symlink 执行 smoke。
- provider `skipIfBusy`/`waitMs`：持锁时 list 不阻塞 15s；直接 sync 的 waitMs 透传；provider 测试 15/15 pass（`tests/platform/skill-provider.test.ts`）。
- `syncExternal` `mode=fast` 在带 paths 时跳过范围外文件读取/hash，`hash` 走全量内容校验；非法 mode 返回 `PLAN_INVALID`；provider fast/hash 短同步测试通过。
- 真实 1.0 home 离线迁移演练（lab 副本）：`plan`（3 items）→ `stage`（headSeq 57 / imported 3，backup manifest）→ `verify`（headSeq 57 / entries 3）→ `switch`（receipt）→ `rollback`（rolledBack，home.db 恢复、state.db 移除、legacy 清理）；证据目录 `D:\dsh\_lab\evolution-1.0\migration-drill-r1178`。
- 代码行数相对 0.70.1：当前源码 40,273（-856 / -2.08%）、测试 19,813（-2,461 / -11.05%）；不再以继续删行为目标。

## 已知剩余项

- G01 预算调整/新层桶（shared 1250→2712、vault/change/diagnosis/jobs）已按用户 DCR-21 + DCR-22 记录在 43 文档与 architecture.md；后续版本按预算执行。
- freeze ledger 已按当前工作树重建；后续任何 user surface 改动必须重新同步并走审阅，不得再以旧 0.70.1 allowed 清单自动放行。
- `docs/developer/development.md`、`release-runbook.md` 已按当前 0.71.1 已发布/E2 状态更新；其他旧 1.0 文档中仍可能残留历史章节，发布前以当前 architecture/migration/commands/errors 为准复核。
- 0.71.0 已完成：CI G01–G12、真实 1.0 home plan/stage/verify/switch/rollback 演练、registry 新装 fresh profile 真机验收；0.71.1 已发布并完成 G09–G12、r19 fresh registry profile/设置界面验收；桌面端仍按 DCR-G6-1 waived。

## 发布前门槛

P0/P1 清零 → G01–G08 全绿 → 独立复核 7 轴 receipt → 新版本 commit（用户解除 commit 限制后）→ 不可移 tag → GitHub CI OIDC provenance 发布 → registry 字节/dist.attestations 反查 → registry fresh profile 真机验收。
