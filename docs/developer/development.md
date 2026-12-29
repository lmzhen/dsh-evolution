# 开发

当前工作树是 **0.81.0 已发布版本**（原生适配 DSH `0.4.0-rc.1`；npm `next`；2026-12-29 发布；`latest` 为 0.77.0 / rc.4，DSH 0.3.0-rc.5 用户用 0.79.0），修复 review aux 冻结父前缀回退与失败通知自激循环；0.80.0 已完成内部执行架构重设（`src/agency/` 取代旧 `src/jobs/`）。架构见 [architecture.md](architecture.md)，当前验证状态见 [verification.md](verification.md)，发布步骤见 [release-runbook.md](release-runbook.md)。0.81.0/0.80.0/0.79.0/0.78.0 的发布结果与历史证据见 release-runbook 与 `audits/0.81.0/`、`audits/0.80.0/`、`audits/0.79.0/`、`audits/0.78.0/`。

## 环境与构建

- Node：`^24.22.3 || >=26.13.1`（当前验证 Node 26.15.1）；平台线 `0.4.0-rc.1`。
- 仓库根只放 3 个包（`evolution`、`evolution-all`、`evolution-host`）+ `scripts`；不要在 flat 树直接打包，必须在 overlay（upstream `dsh-v0.4.0-rc.1` + 当前 family）中构建。0.4 overlay 参考：`D:\dsh\_lab\evolution-1.0\overlay-040`（upstream 依赖已装；`ci-overlay --no-clean` 后 `build-lib` 即可；只有 family 依赖声明变化时才重跑 overlay 的两步 pnpm install）。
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
# 全量行为测试（当前以 run-gates tests 输出为准；0.81.0 候选 664 tests）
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

- G01 预算：`src.total ≤ 50,000`；`shared ≤ 2,712`；`vault ≤ 2,600`、`change ≤ 5,000`、`diagnosis ≤ 2,200`、`agency ≤ 1,500`（取代原 `jobs ≤ 1,000`）、`migrate ≤ 2,500`、`kernel ≤ 4,000`、`platform ≤ 4,000`、`rows ≤ 1,500`、`client ≤ 10,000`；单文件 ≤ 600、函数 ≤ 100 行；`scripts.lines ≤ 8,000`。
- 0.81.0 候选实测：源码 46,216 行（`domain=20,053`、`platform=3,911/4,000`、`rows=1,482/1,500`、`shared=2,709/2,712`、单文件最大 598）、测试 24,578 行 / 140 specs / 664 tests（全绿）、脚本 7,404/8,000；预算门 PASS。余量提示：`platform` 3911/4000、`rows` 1482/1500、`fn.ge80` 30/30、`shared` 2709/2712、`maxFile` 598/600 仍紧，下一批改动先腾预算或走显式 DCR；新增代码/测试只用于关闭 P0/P1、适配平台线或补真实路径负例。
- 旧 0.69 迁移管线、旧 kernel 实现、旧 `WritePolicy` 注册处理器已删除；不要重新引入旧表/旧数据兼容分支或旧 `migrate home` 命令。

## 迁移 CLI 与发布准备

- 源码入口：`packages/evolution/src/migrate.ts`（bin `lib/migrate.js`；shebang + realpath guard）和 `src/migrate/e2-cli.ts`；`./migrate` 与 `./migrate-e2` 导出均可用。
- 迁移命令：`plan --source` → `stage --source --staging-root --backup-root` → `verify --root` → `switch --source --staging-root --backup-root --legacy-root --receipt` → `rollback --receipt`。安全校验（活跃锁/backup manifest/receipt/路径重叠/只读 verify）在 `src/migrate/v1-migration.ts`，改动必须同步负例测试。
- 发布构建：`node packages/evolution/scripts/prepare-release.mjs --scope @lmzhen --version 0.81.0 --root <overlay>`；版本常量当前统一为 `0.81.0`（根/三包 manifests、FAMILY_VERSION、RELEASE_VERSION、gen/expiry registry）；平台线 `0.4.0-rc.1`、npmTag `next`。不得复用已发布的 `v0.70.1`/`v0.77.0`/`v0.79.0`/`v0.80.0`。
- `release.yml` 在 upstream 依赖安装后运行 freeze/asset 检查，并传 `DSH_EVOLUTION_TYPESCRIPT`；发布前必须在干净 checkout 复核。

## 当前未完成工作

见 [verification.md](verification.md)：0.81.0 已发布（tag `v0.81.0`、CI run 52346029493 success、CI/registry 3/3 字节一致、registry fresh all 安装 + 真实模型 aux 成功）；发布后生产 web 端（3080）已升级 0.81.0 并恢复 review 启用，真实 `deepseek-account` 成功/失败路径与手动 `/compact` 后 aux 缓存命中（成功 cacheRead 13,184；compact 后 cacheRead 13,440/input 1,266）已实测，源码级兼容分析见 `audits/0.81.0/COMPACTION-COMPATIBILITY.md`；独立审查 P0 已修复并**复审 PASS**。长会话跨端复制补测（2026-12-29）：3 个桌面快照复制到 web，111-turn/含 compaction 的 `3f47` 连续 2 个 Web 回合父请求与 aux 均成功（`run_faa22b982e894370`、`run_e9f5d1c856c04f76` completed，父会话无 review 污染）；另 2 个含图片附件副本因只复制 session 日志、漏复制 `attachments/v1/objects`，在父请求前抛 `AttachmentError(ATTACHMENT_NOT_FOUND)` 被适配器误包为 `TRANSPORT` 并重试 5 次（非长度/超时），aux 未触发；长会话 aux 首轮仅命中约 6k cacheRead（父最后请求约 103k–104k）的根因是 `deepseek-v4-pro` 的 `tool_update=leading-only` 被解析为 `toolUpdate=undefined`，平台剥离 developer additions 后 `buildAuxRequest` 追加顶层 tools 37→39 破坏缓存前缀（真机 A/B 47,488→2,560）。根因报告 `audits/0.81.0/LONG-SESSION-ROOT-CAUSE.md`；根治设计与最小探针见 `audits/0.81.0/ROOT-FIX-DESIGN-PROBE.md`（候选父前缀不变形状在真实 v4-pro/flash 通过缓存测试：v4-pro 42,496/105，flash 42,368/171；附件拷贝 23/90/2 对象哈希校验通过）；生产修复未实施（`RELEASE-EVIDENCE.md` §2c、`COMPACTION-COMPATIBILITY.md` §5）。测试后 web 稳定配置已恢复、3080 宿主 PID 18312；桌面端 review 仍禁用待恢复（桌面/profile 未触碰）；registry fresh 未重跑 host-only/10 页 UI 全量/桌面端；G09–G12 未签/历史 G11 FAIL；desktop 仍按用户口径 waived；真实模型预注册 A/B 未做。
