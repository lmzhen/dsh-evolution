# 开发

当前是 **0.78.0 已发布**（2026-12-25；原生适配 DSH `0.3.0-rc.5`；npm `next`；DSH `0.3.0-rc.4` 用户使用 `latest` 0.77.0）的 Evolution 1.0 平台线分支；发布结果/证据见 [release-runbook.md](release-runbook.md) 0.78.0 节与 `audits/0.78.0/`。架构见 [architecture.md](architecture.md)，当前验证状态见 [verification.md](verification.md)，发布步骤见 [release-runbook.md](release-runbook.md)。历史审计与唯一方案文档位于仓库外 `full-code-audit-2026-12-15/`。

## 环境与构建

- Node：`^24.22.3 || >=26.13.1`（当前验证 Node 26.13.1）；平台线 `0.3.0-rc.5`。
- 仓库根只放 3 个包（`evolution`、`evolution-all`、`evolution-host`）+ `scripts`；不要在 flat 树直接打包，必须在 overlay（upstream 0.3.0-rc.5 + 当前 family）中构建。
- 本地 TypeScript：`node_modules/typescript`；G01/G05/verify-platform-contract 可通过 `--typescript <path>` 指定。

```powershell
# 同步当前 family 到 overlay（保留 upstream 依赖）
node packages/scripts/ci-overlay.mjs --upstream <overlay> --family packages --no-clean
# overlay 中构建
Set-Location <overlay>
node packages/evolution/scripts/build-lib.mjs --root <overlay>
```

生成物由 `node packages/scripts/gen.mjs` 生成（3×8 插件页 `meta.title` / `meta.description` locale + 2 bundle patch + `gen-registry.json`）；`gen.mjs --check` 校验这些产物 freshness，G03 通过 `verify-generated` 检查。**这些 locale JSON 只是插件页元数据，不是 UI 运行时词典**：`src/client/i18n/catalog.*.ts` 与 `src/client/settings/param-copy.ts` 是仓库内受评审的手写 TypeScript 单一真源，不由 `gen.mjs` 生成/校验，而由 `tests/client/settings.test.ts` 的 E3 字段、八语键集合与目录一致性测试保证；修改参数文案时直接改目录并运行客户端测试。

## 测试与门禁

```powershell
# 全量行为测试（当前 510 tests / 103 specs）
node --test "packages/evolution/tests/**/*.test.ts"
# 预算 / 架构 / 生成物 / 过期 / 平台契约 / parity
node packages/scripts/verify-budget.mjs --typescript node_modules/typescript
node packages/scripts/verify-structure.mjs
node packages/scripts/verify-generated.mjs
node packages/scripts/verify-expiry.mjs
node packages/scripts/verify-platform-contract.mjs
node packages/scripts/verify-parity.mjs
# 变异锚点（当前 24 个，必须全 killed）
node packages/scripts/verify-mutations.mjs
# 发布工件（使用 lab 中 prepare-release 产物）
node packages/scripts/run-gates.mjs --only G08 --dist <overlay>/packages/evolution/dist
```

`run-gates.mjs --only G01,G02,...` 可单独跑行；`--only` 时 tests/doc-links 标记为 filtered。全量门禁按 `release.yml` 顺序执行，发布前不得用 `--skip-tests` 冒充全绿。

## 当前预算与债务基线

- G01 预算：`src.total ≤ 50,000`；`shared ≤ 2,712`（DCR-21 用户授权后的当前 live shared 模块值）；`vault ≤ 2,600`、`change ≤ 5,000`、`diagnosis ≤ 2,200`、`jobs ≤ 1,000`、`migrate ≤ 2,500`、`kernel ≤ 4,000`、`platform ≤ 4,000`、`rows ≤ 1,500`、`client ≤ 10,000`；单文件 ≤ 600、函数 ≤ 100 行；`scripts.lines ≤ 8,000`（当前 7,404，余量 596）。
- 当前源码 44,288（0.78.0，rc5）、测试 23,398、脚本 7,404/8,000；不再以继续删行为目标，新增代码/测试必须是关闭 P0/P1 或补真实路径负例所必需，并在 43 文档记录。
- 旧 0.69 迁移管线、旧 kernel 实现、旧 `WritePolicy` 注册处理器已删除；不要重新引入旧表/旧数据兼容分支或旧 `migrate home` 命令。

## 迁移 CLI 与发布准备

- 源码入口：`packages/evolution/src/migrate.ts`（bin `lib/migrate.js`；shebang + realpath guard）和 `src/migrate/e2-cli.ts`；`./migrate` 与 `./migrate-e2` 导出均可用。
- 迁移命令：`plan --source` → `stage --source --staging-root --backup-root` → `verify --root` → `switch --source --staging-root --backup-root --legacy-root --receipt` → `rollback --receipt`。安全校验（活跃锁/backup manifest/receipt/路径重叠/只读 verify）在 `src/migrate/v1-migration.ts`，改动必须同步负例测试。
- 发布构建：`node packages/evolution/scripts/prepare-release.mjs --scope @lmzhen --version 0.78.0 --root <overlay>`；版本常量当前统一为 `0.78.0`（根/三包 manifests、FAMILY_VERSION、RELEASE_VERSION、gen/expiry registry、tag defaults）；平台线 `0.3.0-rc.5`、npmTag `next`。不得复用已发布的 `v0.70.1`/`v0.77.0`。
- `release.yml` 在 upstream 依赖安装后运行 freeze/asset 检查，并传 `DSH_EVOLUTION_TYPESCRIPT`；发布前必须在干净 checkout 复核。

## 当前未完成工作

见 [verification.md](verification.md) 与 [release-runbook.md](release-runbook.md)：0.78.0 已完成 rc5 干净源码重建、626 tests（0 skip）、G01–G08 8/8、CI OIDC/provenance 发布（run 51708157351）、registry fresh all/host 无豁免安装与 clean Vault 真机 29/29（npm `next`；latest 仍为 0.77.0/rc.4）；desktop 仍按用户口径 waived。
