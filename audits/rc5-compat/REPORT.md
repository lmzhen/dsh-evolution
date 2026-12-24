# 当前插件（0.77.0）对 DSH 0.3.0-rc.5 的兼容性分析

日期：2026-12-24（Asia/Shanghai）
对象：已发布 `@lmzhen/dsh-evolution-all@0.77.0` / `@lmzhen/dsh-evolution-host@0.77.0` / `@lmzhen/dsh-evolution@0.77.0` 与 DSH `0.3.0-rc.5`（npm dist-tag `next`；`latest` 仍为 `0.3.0-rc.4`）。
方式：rc4/rc5 干净源码对比 + rc5 真实 CLI/fresh home 安装实测 + 真实 rc5 宿主 + Chrome 29 项改动验收。**未修改任何插件代码/清单，未动了主仓库与 3080**。

## 0. 结论（一句话）

**按 0.77.0 原样在 rc5 上不属于“自然兼容”：安装会被 rc5 的 `engines.dsh` 门禁直接拒绝（exit 1，nothing was installed）；但代码/运行时接缝没有破坏性变化——给 all 与 leaf `@lmzhen/dsh-evolution` 授予 rc5 精确版本豁免后，0.77.0 在 rc5 上安装成功、`--dump-config` 与 rc4 逐行一致、真实宿主 29/29 改动验收全过、0 console error。**
因此它是**“声明线未覆盖 rc5”**，不是“代码不兼容”。要让 rc5 成为正式支持线，需要发新版本（如 0.78.0）把 Platform Line 从 rc4 升到 rc5、重新构建/跑门禁/真机验收；预期**无需业务代码改动**（但尚未做 rc5 源码树上的完整重建与单测/G01–G08）。

## 1. rc5 发布事实与 rc4→rc5 变更范围

- rc5 标签 `dsh-v0.3.0-rc.5` = commit `42235f1263a2e7bd2e07617d27f498dcbb77a261`（干净 worktree `D:\dsh\_lab\rc5-source`）；rc4 = `dsh-v0.3.0-rc.4` = `22a53e17`（干净 worktree `D:\dsh\_lab\rc4-clean`）。
- 官方 release notes（`gh api repos/deepseek-ai/deepseek-harness/releases/tags/dsh-v0.3.0-rc.5`，2026-12-23T08:32:45Z）：仅两项——pwsh 工具参数兼容（省略 `description` 直接运行）+ 前台命令超时转后台状态显示。
- `git diff dsh-v0.3.0-rc.4..dsh-v0.3.0-rc.5`：**472 文件，+749/−530**。
  - 其中 **450 个 `package.json` 只有版本行变更**（`0.3.0-rc.4`→`0.3.0-rc.5`，900 行 +/- 中 0 行非版本内容；所有 workspace 包统一升版）。
  - 其余 22 个非 `package.json` 文件：`packages/shell/tool-pwsh`（README×3、src/index.ts、2 个测试）、`packages/client/ui-tool`（README×3、terminal-card-model.ts、bash-sample.tsx、测试）、`packages/experimental/webworker-runtime` fixtures/测试/README、`apps/web/tests/preview-boot.e2e.ts`、新增 `snapshots/session/pwsh-omitted-description/*`。
  - 提交：`42235f12` merge release、`70e4c2eb` release version bump、`a4b3f482` pwsh omitted description、`258e1bd9` ui-tool background job status、`33b5be95` webworker sample、`b9be3662` snapshots。
- **插件实际消费的平台面在 rc5 均无代码变化**：
  - `@deepseek-ai/dsh-client-ui-primitives`（MarkdownText/MarkdownLabels）、`dsh-client-ui-sidebar`、`dsh-client-ui-layout`、`dsh-client-locale`、`dsh-client-ui-renderer`、`dsh-api-session-controller`、`dsh-atomic-write`：diff 均只有 `package.json` 版本行；
  - `@deepseek-ai/dsh-client-modules`、`dsh-client-runtime` 不存在于 rc5（`client-runtime` 在 rc4 也不存在；插件 `dsh.client.inject` 不引用它）；`@deepseek-ai/schemastery` 无变化；`dsh-client-modules` 只有 package.json 版本行（插件未注入它，沿用现有客户端模块协议且 rc5 协议未变）。
  - 生产 0.77.0 客户端 bundle 唯一外部平台引用是 `@deepseek-ai/dsh-client-ui-primitives/client`；其 rc5 源码未改。
  - `packages/boot/app-boot` 的 `plugin-compatibility.ts` 代码在 rc5 未改（仅版本行）；仍是 `engines.dsh` 决定、prerelease 参与范围、支持精确版本豁免 `allow-version --accept-risk`。
- 结论：**rc5 对平台接缝是“版本号增量 + 两个无关工具修复”**；没有任何被插件使用的 UI primitives/DOM/客户端模块协议/宿主服务签名/持久化格式/SkillProvider 契约变化。

## 2. 实际安装实测（rc5 CLI，全新隔离 home）

rc5 CLI：`D:\dsh\_lab\dsh-compat-rc5\inst\node_modules\@deepseek-ai\dsh\lib\bin.js` → `--version` = `0.3.0-rc.5`。

### 2.1 原样安装：被兼容门禁拒绝
- `DSH_HOME=home-native-77`；`plugin --profile web add '@lmzhen/dsh-evolution-all@0.77.0' --save-exact --registry=https://registry.npmjs.org/`：
  - **exit 1**：`installation rejected: Plugin @lmzhen/dsh-evolution-all@0.77.0 is incompatible with dsh 0.3.0-rc.5: requirements {"engines.dsh":"0.3.0-rc.4"} ... nothing was installed.`
  - 提示用 `dsh plugin --profile web allow-version ... --dsh-version 0.3.0-rc.5 --accept-risk` 精确豁免。
- 仅豁免 meta-bundle 后重试：`all` 装上了，但检查其依赖 leaf `@lmzhen/dsh-evolution@0.77.0` 时再次被拒（同 `engines.dsh: 0.3.0-rc.4`），并恢复 package.json/lock/node_modules。→ **meta-bundle 与 leaf 两个包都要兼容声明/豁免**。
- host bundle（`@lmzhen/dsh-evolution-host@0.77.0`）原样安装同样 exit 1 被拒（requirements `engines.dsh: 0.3.0-rc.4`）。

### 2.2 精确版本豁免后：安装/dump-config 正常
- 对 `@lmzhen/dsh-evolution-all@0.77.0` 与 `@lmzhen/dsh-evolution@0.77.0` 执行 `allow-version ... --dsh-version 0.3.0-rc.5 --accept-risk`（lab 隔离 home），再安装 all → **exit 0**；profile deps 仅 `@lmzhen/dsh-evolution-all: 0.77.0`；installed runtime/all = 0.77.0。
- `--dump-config`：**exit 0、1452 行**；与 rc4 fresh all dump-config（`audits/0.77.0/evidence/fresh/fresh-all-dump-config.log`，1452 行）**逐行比较 0 diff**；组成中 12 个 evolution 行（含 `evolution-approval`）正常。
- host：豁免 host+leaf 后安装 exit 0；`--dump-config` **exit 0、1435 行**，与 rc4 fresh host dump（1435 行）**0 diff**（8 行：7 rows+runtime）。
- 说明：兼容门禁**只**因 `engines.dsh: 0.3.0-rc.4` 拒绝；豁免后组合结构无变化。

## 3. 真实 rc5 宿主 + Chrome 29 项验收（豁免版本）

- 环境：`DSH_HOME=home-native-77`（rc5 CLI 新建 + 豁免安装 registry `all@0.77.0` + 复制隔离种子 Vault `reading-accept-20261223/home/evolution`）；rc5 宿主 `--profile web --port 3140`；Chrome headless 1440×900 运行既有验收脚本 `cdp-accept-changes.mjs`（与 rc4 同一份）。
- 结果：**exit 0，29/29 PASS，0 FAIL，57 个 evolution API 请求，0 console/runtime error**。
  - `edit.closeFocus` PASS（active 回到“与上一版比较”，bar false）；
  - `meta.otherOnly` PASS；
  - `longtasks` PASS：真实 PerformanceObserver `[59,83,100,84]` ms，max 100ms ≤200ms，>200ms=0，observer:true；
  - 其余默认改动预览/两版正文/原文/首次版本/大块/截断/响应式等 29 项全 PASS；截图/结果：`web/shots/`、`web/acceptance.log`、`web/changes-acceptance-results.json`。
- 说明：此运行使用 **rc4 构建的 0.77.0 发布产物**（registry 原包），没有重编；已在 rc5 真实运行时的客户端/宿主 API/DOM/模块协议上通过。验收脚本此前针对 rc4 固化；rc5 上界面/行为一致（与 dump-config 0 diff、平台表面无变化一致）。

## 4. 正式支持 rc5 需要改什么（分析，未实施）

0.77.0 不能也不应被“追认为支持 rc5”；需要发新版本（建议 0.78.0，npm 不可覆盖 0.77.0），把平台线升到 rc5：

1. **平台声明（唯一实质阻塞）**：
   - `platform-line.json`：`version`/`floor`/`cohort` → `"0.3.0-rc.5"`（按当前“每个发行版锁定单一平台线”的策略；`previousAnchor` 可改 `0.3.0-rc.4`；0.77.0 继续保留给 rc4，不宣称同一 release 双线，除非做真正的多线 cohort 构建/验证）。
   - 三个可安装包 `engines.dsh` 由平台线生成/校验 → `0.3.0-rc.5`（`packages/evolution*/package.json`）；`release.yml` 自动 checkout `dsh-v$PLATFORM`。
   - `packages/scripts/verify-platform-contract.mjs` 的 `PLATFORM_VERSION = '0.3.0-rc.4'` 与冻结 contract anchors 的 `expectedVersion`（G05）需更新到 rc5；`gates.json` 中 G05/门禁文案、平台源码契约测试 fixture 的 rc4 注释/锚点（源码未变，锚点内容应仍匹配，但版本标识要改）。
2. **版本/发布载体**（新发版仍要走全家桶流程）：
   - familyVersion → `0.78.0`（`packages/scripts/gen-registry.json`）、三包 manifest 版本/CHANGELOG/README/docs 当前平台声明；`expiry-registry.json` 的 `targetVersion`/`expires` 与迁移到期（当前 target 0.77.0 / expires 0.78.0，需按 0.78.0 规则调整或明确续期）、`freeze/ledgers.json` 版本/重基线、`platform-line.json`、release-notes/README “DSH 0.3.0-rc.4” 文案；
   - `release.yml` 目标 tag 自动从 platform-line 读取；G01–G08、budget/freeze/assets、全量 tests、DCR、独立复核、tag/CI OIDC 发布、registry fresh-profile 真机验收、证据归档（沿用 0.77.0 流程）。
3. **重新验证（不可省）**：
   - 在 rc5 干净源码/worktree 上运行 overlay 重建（tsc/tsdown/client bundle）——本轮只对比源码 + 运行 rc4 构建产物，**未在 rc5 源树上重新编译**；由于被消费平台包只有版本行变化，编译风险低但必须实测。
   - 在 rc5 上重跑全量测试/G01–G08/冻结/预算；预期 `verify-platform-contract --platform <rc5>` 锚点通过（源码未变）但版本常量/engines 检查需先更新。
   - rc5 fresh-profile 新装真机验收（本轮豁免运行已 29/29，但正式版须走无豁免正常安装路径 + registry 新装 + 新宿主）。
4. **预期代码改动**：基于 rc4→rc5 平台 diff（无插件消费面代码变化）**业务/适配代码预计无需修改**；主要改动是版本/平台线/契约常量/账本/文档与重建验证。若重建/rc5 全量测试出现差异，再按实际报错处理（本轮未发现任何运行时差异）。

## 5. 边界与未验证项

- 本轮 rc5 运行**依赖精确版本豁免**（`allow-version --accept-risk`）——这是风险接受，不是“自然兼容”；正式支持 rc5 必须发布声明兼容的新版本，不能靠用户豁免。
- 未在 rc5 源码树上跑 `ci-overlay/build-lib/prepare-release`、626 tests、G01–G08、freeze/budget；未测 host 全量工具（skill_manage/memory 等）在 rc5 上的真实对话链路（仅改动预览 29 项 + 配置/页面加载）；未测 rc5 Desktop；未测 rc5 以外平台。
- 本轮未改主仓库/发布版：`HEAD 82635c4b5`（仅审计档案）；0.77.0 已发布不可变；3080（PID 232160）未动；rc5 宿主 3140 已停。
- rc5 当前仍是 npm `next` 预发布线（`latest` = rc4）；是否升级取决于用户目标平台。

## 6. 证据清单

- 源码对比：干净 worktree `D:\dsh\_lab\rc4-clean` vs `D:\dsh\_lab\rc5-source`（tag `dsh-v0.3.0-rc.4`/`dsh-v0.3.0-rc.5`）；rc5 release notes URL 见 §1。
- 安装日志：`native-install.log`（原样 all 被拒）、`native-install-exempt.log`、`host-native-reject.log`、`host-native-install.log`；dump：`native-dump-config.log`、`host-native-dump.log`；对应 rc4 对照 `audits/0.77.0/evidence/fresh/fresh-*-dump-config.log`。
- rc5 宿主验收：`web/acceptance.log`、`web/changes-acceptance-results.json`、`web/shots/`；宿主/CLI 日志在本机 lab（不含 token 的副本归档）。
