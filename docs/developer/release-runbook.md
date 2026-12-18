# 发布 Runbook（0.71.1）

本页是 0.71.1 的发布记录与后续 Runbook。**0.71.1 已发布**（2026-12-19；GitHub Actions run `50352878765`，OIDC trusted publishing/provenance；npm latest=0.71.1；measured `8b32433b`，tag `v0.71.1` → tagCommit `b7c1c51fb`）；**0.71.0 为前一版**（2026-12-19；GitHub Actions run `50336774950`，OIDC trusted publishing/provenance；npm latest=0.71.0）；旧 `v0.70.1` 与 `v0.71.0` tag 均已发布、不可移动/复用。measured commit `874ab623`，tag `v0.71.0` → `9b54e758`，post-publish evidence commit `b0c1fd4a` 在 tag 后。当前状态见 [verification.md](verification.md) 和 43 文档的 Round 1199 根治方案。

## 0. 发布前必须关闭

- P0/P1 独立复核问题清零（保护矩阵/迁移安全/入口/release workflow/门禁不再放宽/文档与 freeze ledger 同步）；
- G01–G08 全绿（含当前 `scripts.lines=8,000` 预算边界与 clean checkout 演练）；G09–G12 需要真实发布输入；
- 全量测试通过（当前 510/510），源码/测试不得因修复再明显膨胀，必要新增在 43 文档记录；
- 独立复核人签发新 7 轴 receipt（budget/structure/parity/platform-contract/migration/real-machine/release），附 host-readings；旧 0.70.1 证据不得复用；
- 真实 1.0 home 副本执行 `plan→stage→verify→switch→rollback`（含备份可回滚）并在发布说明留证据；
- 仓库所有最终变更（含当前未跟踪的源码/测试文件）经审阅后按切片 commit（仅在用户解除 commit 限制后）。

## 1. 构建与打包

```powershell
# 在 lab overlay（rc.2 upstream + 当前 family）执行
node packages/scripts/ci-overlay.mjs --upstream <overlay> --family packages --no-clean
Set-Location <overlay>
node packages/evolution/scripts/build-lib.mjs --root <overlay>
node packages/evolution/scripts/prepare-release.mjs --scope '@lmzhen' --version 0.71.1 --root <overlay>
```

产物在 `<overlay>/packages/evolution/dist/`：三个 0.71.1 tarball + `manifest.json` + `publish-order.json`。当前 lab 参考工件（README/代码仍可能随后续改动变化，须重新生成）：

- runtime `lmzhen-dsh-evolution-0.71.1.tgz`（本地候选实测 904,272 B）
- all `lmzhen-dsh-evolution-all-0.71.1.tgz`（本地候选实测 5,002 B）
- host `lmzhen-dsh-evolution-host-0.71.1.tgz`（本地候选实测 3,950 B）
- G08：`node packages/scripts/run-gates.mjs --only G08 --dist <overlay>/packages/evolution/dist`

`evolve-migrate` bin 指向 `lib/migrate.js`（shebang + realpath 判断）；打包后必须实测安装包/符号链接 `.bin` 执行 smoke（POSIX symlink 与 Windows shim）。

## 2. 验证与证据

- G01–G08 实跑；`release.yml` 的 freeze/asset 检查位于 upstream 依赖安装之后并传入 `DSH_EVOLUTION_TYPESCRIPT`，干净 checkout 必须演练；
- 迁移负例：旧 home 活跃锁阻断、备份 manifest 篡改零写、receipt 篡改拒绝、pending memory proposal 审批生效、verify 只读；
- 真实 1.0 home：停旧宿主 → 复制/备份 → `plan` → `stage` → `verify` → `switch --receipt` → 验证新 Vault → 必要时 `rollback --receipt`，记录实际路径/哈希/headSeq；
- 独立复核 receipt 绑定最终 tree/commit；tag 内只允许 evidence-only 差异（`review-receipt.json`、`host-readings.json`）。

## 3. 发布（需用户明确批准后）

- commit 当前工作树（用户解除 commit 限制后；禁止混入未审阅文件）；
- 创建并 push 不可移动 tag `v0.71.1`（不得移动已发布的 v0.70.1/v0.71.0）；
- GitHub Actions `release.yml`：build 三包 → `npm-publish` environment 审批 → npm trusted publishing OIDC/provenance 发布（runtime → all → host）；
- 校验 registry 字节 = tarball 字节、dist.attestations、tag/commit/工件摘要反查；G09/G10/G11/G12 全绿；
- registry 新装 fresh profile 真机验收（all 12 行 / host 8 行、启动/接口/UI smoke、迁移/审批/设置）；记录证据与升级指南，完成后回填文档。

## 4. 发布结果摘要

- 0.71.0 历史发布记录：独立复核 7 轴 receipt（final-review-071，post-publish-verified，13 items）已落盘 `evidence/review-receipt.json`；CI build 507/507 + G01–G08 PASS；publish job 三包 0.71.0 发布成功，registry 字节与 CI artifact 一致（G09 PASS）；G10/G11/G12 PASS；fresh registry profiles all 12/1、host 8/0、API/settings/browser 验收通过（25 张截图、console/net 0）。
- 后续版本必须使用新版本号与新 tag，不得移动已发布的 v0.70.1/v0.71.0；v0.71.1 发布后同样不可移动。post-tag evidence/docs 提交保持 tag 不变。
