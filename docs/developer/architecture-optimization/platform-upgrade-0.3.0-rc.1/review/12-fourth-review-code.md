# 12 · 第四轮独立代码复核（P0-3 收口 / P0-4 门禁 / build-line / settings 边界）

- 日期：2026-12-15（证据截止 09:22；本报告只落这一个文件）
- 对象：`D:\dsh\dsh-evolution-mirror` 当前工作树（0.68.0 candidate，0.67.0 之上未提交改动，382 files changed）；平台 0.3 源码 `D:\dsh\_lab\audit3\platform-upgrade-0.3.0-rc.1\new\deepseek-harness-dsh-v0.3.0-rc.1`；overlay = 该平台树下的 `packages/evolution`（与 mirror 逐文件哈希比对：仅 `evolution-core/src/index.ts`、多出 `preset-isolation.ts`、3 个文档不同、其余 1918 个文件同字节）。
- 方式：只读 mirror/overlay 源码与平台源码；只读运行生成器 `--check`、`--coverage`、`verify-*` 静态门禁；核对 overlay `.release-staging` / `dist` 的 0.68.0 tarball。未改源码、未提交、未发布、未运行会写 mirror 的生成器、未运行会改源码的 `verify-mutations --only`。
- 严重度沿用前几轮：**P0** = 发布门硬阻断/正常路径功能失效；**P1** = 满足一个前置条件即确定性失败或硬规则不达标；**P2** = 死代码、文档/记录不一致、窄边界残留。

## 0. 结论

**Verdict：BLOCKED（发布口径）。**

- **P0 = 0，P1 = 5，P2 = 8**。
- 未发现正常路径功能性失效、入口代码断链或运行时类型不匹配；`*Like` 的 63→0 在其计数口径内、`UPSTREAM_PLANES` 0.3 快照、gate-46 的 12 个重证、`gen-test-lines`、`gen-checks-fact` 均经独立复跑成立。
- 仍 BLOCKED 的 5 条 P1：DCR-05 的“唯一 exact fetch / 12 个生成物”事实不成立（merge 两处绕过 `requestJson`）；gate-18 CI 用 `--accept-recorded` 把整张锚表/引用/语义断言降级为可容忍，属绿门禁但语义削弱；发布证据（review-receipt / host-readings / rehearsal）仍是 0.67.0 + 0.2.2-rc.5；overlay 独有 `preset-isolation.ts` 进入 0.68.0 候选 tarball，构建/审计字节与 mirror 不同源；最终 repack 后的 from-dist fresh 安装与 gate-05 未复验（`host-run17` 是 source-copy，不是 from-dist）。
- 其中第 3 条在 tag 流程里会硬失败（`release.yml:250-256`、`:418-426`、`verify-tag-evidence.mjs:59-73`）。按前几轮“验证/证据缺口计发布级 P1”的口径记 P1；若以“发布即失败”为口径可视为 P0。

## 1. P1 逐条

### P1-1 · DCR-05 的中心事实不成立：`route-client` 不是唯一 exact fetch 客户端，merge 两处绕过

- 位置：`packages/evolution-merge-ui/src/client/api.ts:113-138`（`requestWire`，`:115` 直接 `fetch(path, …)`）、`:230-256`（`decide`，`:234` 直接 `fetch`）；`packages/evolution-client-kit/src/merge-count.ts:13`（`fetchImpl(ROUTES.merge.view, …)`）；`packages/evolution-ui/src/panels/history/client/index.ts:96`（传原始 `fetch`，但经 `createApprovalApi`→`requestJson`，不算绕过）。
- 代码/产物事实：
  - `evolution-merge-ui/src/client/index.ts:5` `import * as api from './api.ts'`，`api.ts:2` 只从 `generated/routes` 取 `ROUTES`，不 import `route-client`；自行实现 401/403/404/业务码/`wireVersion` 分类，与 `route-client.generated.ts` 是第二套 exact fetch 分类器。
  - 已进 0.68.0 候选包：`.release-staging/evolution-merge-ui/lib/client.js:632-635`（`async function requestWire(path)` + `await fetch(path, …)`）；`.release-staging/evolution-ui/lib/client.js:4327`（`fetchMergePendingCount(fetchImpl = fetch)`）。
  - 与 DCR-05 冲突：`review/DCR-05-generated-files.md:27` 称“`route-client.generated.ts` 是唯一实现；UI / merge / skill-health 全部经它或 client-kit 的 `requestJson` 调用，`src` 内无直接 `fetch(`（grep 0 命中）”；`:42` 的验收点 2 同。实际 `evolution-*/src` 里 client 侧直接 `fetch(` 至少 3 处（merge-ui `:115`、`:234`；client-kit `merge-count.ts:13`；另有 history 的 `(input, init) => fetch(input, init)` 包装）。
  - 说明：两条绕过仍是 HTTP exact fetch，**没有**第二套传输协议（无 Remote/jobs），所以不判 P0；但 `05 §7`（`05:225`）“重复 route-client/fallbacks/states → 收敛到唯一 exact fetch 客户端”、`05:184`“统一到一个客户端层”与 P0-3 的“重复 route-client”收口没有达成，DCR-05 的结论依据被反驳。
- 影响：P0-3 的“生成物收口”以“route-client 已是唯一 exact fetch”为前提保留 12 个生成物；该前提为假，等于保留了一个并非唯一的客户端层，且 merge 面板/工作台计数与诊断/历史/健康面板的分类行为可能分叉（例如 merge 的 404/业务 404、`wireVersion`、`E-323`/`E-325` 语义只存在于 `requestWire`；`requestJson` 的 2xx 包络判定不适用于 merge 的裸 `WireFacts` 响应）。
- 最小根因修复：二选一并落记录，不允许维持“已唯一”的表述：
  1. 让 merge 走同一个客户端层：把 `route-client` 扩展为可接受 merge 的原生 `wireVersion` 响应形态（或新增一个同源 `requestWire` 到 `route-client.generated.ts` / 模板，由 `gen-client-seam` 生成），`merge-ui/src/client/api.ts` 与 `merge-count.ts` 改调它；删本地分类器；重新 build/repack；
  2. 或修订 DCR-05 与 05 §7：明确“route-client 只覆盖包络式 UI 路由，merge wire 是唯一有意的例外（原因/边界/两个消费者）”，并把 `05:184/225` 的“唯一 exact fetch 客户端”改为“exact fetch 唯一传输 + merge 单独 wire 分类器”，同时把 `:42` 的验收点 2 改成可验证的清单。
- 验证方式：`grep -rn "fetch(" packages/evolution-*/src --include=*.ts | grep -v test` 只剩 `route-client` 注入的 `doFetch` 调用点（或明确的 merge 例外清单）；`merge-ui/lib/client.js` 不再出现自建 `requestWire`；`evolution-merge-ui` 现有合并视图/决定/历史回归 + `route-client.spec.ts`、`merge-ui` 相关 spec 全绿；`--check` 与 tarball 审计通过。

### P1-2 · gate-18 CI 加 `--accept-recorded`：整张记录表被降级为可容忍，绿门禁但语义削弱

- 位置：`packages/scripts/verify-platform-contract.mjs:31-42`（脚本自己的契约：默认 strict 是 SHIPPED 状态，`--accept-recorded` 是“NEXT upgrade's working mode”，迁移完成后必须 re-record 并 drop the flag）、`:56`、`:563-602`、`:856-901`、`:965`、`:968-987`；`packages/scripts/gates/guards.mjs:146` 起 gate-18 的 `ci.argv` 带 `--accept-recorded`（`gate-manifest.json` gate-18 `ci.argv` 同）。
- 代码事实：
  - `recordedDrift` 收纳的不只是 3 条 anchor 不匹配，还包括：30 个 `CONTRACT_ANCHORS` 的任意丢失/文本改变（`:569-583`）、dispatch 写入点计数漂移（`:595-600`）、5 个 `SEMANTIC_ASSERTIONS` 的任意失败（`:857-901`）、**所有 broken platform citation**（`:965` 把 `citationFindings` 全塞进 `recordedDrift`）；`--accept-recorded` 只要 `drift.length===0` 就 exit 0（`:975-987`）。
  - 我实跑（mirror，`--upstream <0.3 平台>`）：无 `--accept-recorded` 时 3 条 recorded difference（`session-events-accessor`：`packages/core/session/src/index.ts` 不再含 `snapshotEvents(`；`session-header-seed-length`：`types.ts` 不再含 `inheritedEventCount` 字段——实际在 `packages/core/session/src/session.ts:44`；`plugin-inventory-read`：`packages/host/plugin-inventory/src/index.ts:84-87` 签名变成多行）；加 `--accept-recorded` 即 exit 0，输出 “3 recorded difference(s), all accounted for by the anchor table”。
  - 这 3 条不是“由锚表/语义断言记账”，而是**锚文本已过期**：`session.ts:90` 仍有 `snapshotEvents`、`:44` 仍有 `inheritedEventCount`；`readPluginInventory` 仍在（`:84-87`）；family 代码不 import `readPluginInventory`，所以是纯 anchor 过期。04 §101 的“3 个 recorded host-surface difference 已由锚表/语义断言记账，脚本自身 CI mode 即 --accept-recorded”与实际脚本语义不符；`--accept-recorded` 并非只接受这 3 条，而是接受未来**任意**记录项漂移。
- 影响：CI gate-18 永久处于“下一次升级工作模式”；以后任何 anchor 失效、语义断言失效、甚至 broken platform citation（当前 170 条 0 broken 只是当下读数）都不会让 CI 变红，除非命中未被记录的 `drift`（导入符号/服务名/seed snapshot/section order）。这是“绿门禁 + 语义削弱”。
- 最小根因修复：按 0.3 重录 3 条 anchor（`session-events-accessor` → `packages/core/session/src/session.ts:90` 或 `session-store/src/index.ts:321` 的 `readEvents`；`session-header-seed-length` → `packages/core/session/src/session.ts:44`；`plugin-inventory-read` → 0.3 的 `readPluginInventory(` 多行签名/导出位置），去掉 `ci.argv` 的 `--accept-recorded`（或改成“只允许这 3 个显式 id 的 allowlist”，不再用全局 `acceptRecorded` 开关）；同步 `verify-platform-contract.mjs:62-70,110-118` 的 0.1.5/v33 注释。
- 验证方式：`node packages/scripts/verify-platform-contract.mjs packages --upstream <platform> --strict` exit 0（无 `--accept-recorded`）；人为把某条 citation 改成不存在路径、某条 anchor 改字，CI 表单应 exit 1；gate-18 修复后再跑 `verify-platform-contract` 与 `run-gates`。

### P1-3 · 发布证据仍是 0.67.0 / 0.2.2-rc.5，与 0.68.0 / 0.3.0-rc.1 候选不一致；tag 流程会硬失败

- 位置：`packages/scripts/review-receipt.json:2-3`（`tree: d424c0244a40…`、`tag: v0.67.0`、`verdict: pass`）；`packages/scripts/host-readings.json:3-6`（`hostVersion: 0.2.2-rc.5`、`commit: d424c024…`、`familyVersion: 0.67.0`、`artifactSha256: fe538c1f…`）；`packages/scripts/release-evidence-rehearsal.json:2,8-12,60-78`（0.67.0 S1-S4、0.2.2-rc.5 cohort、`startedAt 2026-12-11`、sha `fe538c…`）；对照 `package.json:3` `0.68.0`、`platform-line.json:3-6` `0.3.0-rc.1`。
- 代码事实：
  - `.github/workflows/release.yml:250-256` 与 `:418-426` 用 `review-receipt.tree` 做 measured commit，`git diff --quiet "$MEASURED_COMMIT" "$GITHUB_SHA" -- 'packages/evolution-*' 'packages/scripts' … package.json platform-line.json` 只要 family 源码有差异即 exit 1；当前 0.68 候选相对 `d424c0244` 有 382 files changed，必然命中。
  - `verify-tag-evidence.mjs:59-73`：`receipt.tag` 若为字符串必须等于 tag（v0.67.0 ≠ v0.68.0）；每个 spike 的 `familyVersion` 必须等于 tag 去掉 v（0.67.0 ≠ 0.68.0）；`artifactSha256` 必须命中本次 dist 的 tarball（`fe538c…` 是 0.67 包，不在 0.68 dist）；`spike.commit` 必须等于 measured。
  - `lib-release-evidence.mjs:119`（familyVersion 必须等于 expectedFamilyVersion）、`:179-181`（spike familyVersion/commit 必须等于本次 evidence）、`:143-148`（`startedAt` 超过 7 天即过期；当前已是 12-15，12-11 的 spike 到 tag 日大概率过期）。
- 影响：即使代码全绿，`release-gates`/`publish` 的 bind 步与 `capability-evidence` 的 `verify-tag-evidence` 都会拒绝 0.68.0；`host-readings`/`rehearsal` 还停留在 0.2.2-rc.5 平台与 0.67.0 包，等于 0.3 宿主上的 S1–S4 证据没有被记录为发布证据（04 §53/§57–63/§67/§73/§103 的 0.3 host 运行未落到这三个文件）。
- 最小根因修复：在最终 0.68 提交后按 C5 流程重测并更新：`review-receipt.json`（tree=0.68 measured commit、tag=v0.68.0、verdict=pass、findings 只含 P2 或无 P0/P1）；`host-readings.json`（0.3.0-rc.1 宿主、0.68.0、本次 dist 的 artifactSha256、S1–S4 新读数）；`release-evidence-rehearsal.json`（0.68.0、0.3.0-rc.1 cohort、本次 dist sha、traceability measuredCommit=同一 measured commit）；`release.yml` 已排除这三个文件，提交后 bind diff 为空。
- 验证方式：`verify-tag-evidence.mjs --tag v0.68.0 --receipt … --readings … --dist <0.68 dist>` 输出 OK；`assemble-release-evidence.mjs` 在 `--release` 下 0 problem；`git diff --quiet <measured> <tag> -- 'packages/evolution-*' 'packages/scripts' … package.json platform-line.json` exit 0。

### P1-4 · overlay 独有 `preset-isolation.ts` 进入 0.68.0 候选 tarball，与 mirror 源不同源

- 位置：overlay `packages/evolution/evolution-core/src/preset-isolation.ts`（1-30 行，独立重复定义 `FAMILY_INACTIVE_PRESETS`/`isFamilyInactivePreset`/`noteSessionPreset`/`sessionPreset`/`isInactivePresetSession`）与 overlay `evolution-core/src/index.ts:34`（`export * from './preset-isolation.ts'`）；mirror 无 `packages/evolution-core/src/preset-isolation.ts`，mirror `src/index.ts` 也无该导出（与 HEAD 无 diff）；`04 §57` 明确 helper 在 `runtime/minimal-preset.ts`、不新增 root barrel。
- 产物事实：overlay `.release-staging/evolution-core/lmzhen-dsh-evolution-core-0.68.0.tgz` / `dist/…` 含 `package/lib/types/preset-isolation.js`、`package/lib/types/preset-isolation.d.ts`，`lib/index.js:33` 起把该模块打进入口（root 多出一组导出）；mirror 源无法重建出这两个文件。
- 影响：候选 tarball 与候选源码不是同一棵树：若发布的是本地审计过的 0.68.0 dist，则发布了 mirror 中不存在的模块/根导出（且 `preset-isolation.ts` 与 `runtime/minimal-preset.ts` 是同一事实的两份实现，违反“一个事实一个 owner”）；若 CI 从 mirror 重建，则字节与本地 build-lib/audit-release-tarballs 的读数不同，证据不对应发布物。`build-lib`/tarball 审计对该差异无感知。
- 最小根因修复：删除 overlay 的 `evolution-core/src/preset-isolation.ts` 与 `evolution-core/src/index.ts:34` 的 `export *`（mirror 是发布源）；在 overlay 重新 `build-lib` + `prepare-release`，重跑 `audit-release-tarballs` 与 `verify-platform-ranges`；确认 tarball 无 `preset-isolation`，且 mirror/overlay 的 `evolution-core/src` 逐文件哈希一致（除已记录的 docs 差异）。
- 验证方式：`tar -tzf …evolution-core-0.68.0.tgz | grep preset-isolation` 为空；`grep -n "preset-isolation" overlay/evolution-core/src/index.ts` 为空；mirror↔overlay `evolution-core/src` 哈希 diff 为空（或只剩 docs）；`audit-release-tarballs` OK。

### P1-5 · 最终 repack 后没有 from-dist fresh 安装/冒烟复验；gate-05 仍不能判定，`host-run17` 是 source-copy

- 位置：`04-验证记录.md:1111-1117`（§103）自认 `gate-05 smoke-built-entries` 仍 cannot-decide，3 个问题要“在最终 repack/fresh 环境里验证，不能以单测替代”；`gate-manifest.json` gate-05 = `smoke-built-entries.mjs packages/evolution`（local lane）；最近 fresh 记录是 `04 §73` 的 `host16`（0.68 早期 tarball）；`04 §99–§103` 没有新的 from-dist fresh 安装记录。
- 事实：`host-run17`（09:12 安装、09:13–09:14 web host、09:20 headless）是 `home/profiles/*/.evolution-install.json` 的 `"mode": "source-copy"`、`install.log` 写 `source/offline copy`，不是 `--from-dist` tarball 安装；`headless-doctor.log` 尾是 `MISSING_CREDENTIAL`（未完成 doctor 读数，不是 doctor 通过）；这些也不在 04 里。
- 影响：P0-3/P0-4 之后新增了 `evolution-platform` 的两个 peer（`dsh-settings`/`dsh-user-questions`）、`evolution-core` 的 `dsh-settings` peer、19 个 tarball 重打与 `preset-isolation` 产物；从 tarball 安装 + 新 profile 启动 + `/evolution doctor` + 行挂载是发布门，当前没有最终字节上的真机读数。`gate-05` 的 3 个 smoke 问题（test-support 无 lib、client-kit 需 react、merge-engine data 未随 staging 复制）也未关闭。
- 最小根因修复：用 `prepare-release` 产出的 0.68 dist 做一次 fresh home：`install-layered --from-dist` 装 19 个 tarball → 启动 web/headless → 行清单 active/disabled、`/evolution doctor`、gate-05（`--platform <host03 node_modules/@deepseek-ai>` 或修复 smoke staging 的 3 个问题）→ 原始 log 落盘并写入 04；同时把 `host-run17` 的 source-copy 记录与 from-dist 区分开。
- 验证方式：`gate-05` exit 0（不再 cannot-decide）；fresh profile `.evolution-install.json` 的 mode 为 from-dist/tarball；host 启动日志与 doctor JSON 落盘；`run-gates pre-tag` 中 gate-05 不再出现在 cannot-decide。

## 2. P2 列表

1. **`*Like=0` 的口径边界**：按 63 的原始方法（`^(export )?(type|interface) \w+Like`，`packages/evolution-*/src`）HEAD 复算 63、当前 0，成立；但全仓（非 archive）仍有手写 `interface StubLike`（`packages/test-support/projection-session.ts:31`）、import 别名 `KitConfigFormSnapshotLike`（`packages/evolution-ui/src/panels/settings/seam.ts:13`）、注释 `CommandRuntimeLike`（`packages/evolution-commands/src/index.ts:172`）；`packages/archive/dcr85-evolution` 仍含多个 `*Like` 声明（发布排除）。DCR-05 验收点 3 的“`*Like` 真实声明=0”应注明 scope，或把 `StubLike` 改名。
2. **生成物数量/清单**：HEAD 有 36 个 `*.generated.ts`（23 inject + 13 非 inject），当前是 12 个 `src/*.generated.ts` + 1 个 `tests/capability-tests.generated.ts`（`gen-capability-tests.mjs:50` 输出到 tests，`guard-scripts.spec.ts:36-38` 有 `--check`，被 `capability-tests.spec.ts`/`capability-topology.mount.spec.ts` 消费；当前 **untracked**）。所以 05 §4.1/04 §100/DCR-05 的“35 → 12 / 12 个非 inject 生成物全部核对”少算 1 个（36→13，或 12+1）；另 `generated/i18n/*.ts`×4、`evolution-commands/src/generated/host-commands.ts`、`evolution-core/src/generated/errors.localized.ts`、`evolution-ui/.../generated-{about,params,param-i18n}.ts` 等非 `.generated.ts` 后缀生成物不在 DCR-05 清单内。13 个都有生成器/检查/消费者，不是死文件；但“12 个全部”不是完整清单。
3. **DCR-05 的 `platform-services` 消费者一栏不实**：DCR-05 `:20` 写“doctor 平台服务表 fallback”，实际 doctor 走 `doctor.ts:403 buildCapabilityReport` → `capability-report.ts:9,60 CAPABILITY_SERVICES`（`capability-services.generated.ts`）；`platform-services.generated.ts` 的 `PLATFORM_SERVICE_PROBES` 仅被同文件 `absentHostServices`（`:51`，全仓无调用）与 `platform-services.ts:8-13` 的 re-export 使用，另被 `gen-doctor-capabilities` 当输入、`verify-arch-guards` N10/N10b 读文本；`platform-services.ts` 只被 `core/src/index.ts:76` 再导出。它是否应物理删除可再判：若把 N10/N10b 与 `gen-doctor-capabilities` 改为直接读 graph+copy，则可连同 `platform-services.ts`/`absentHostServices` 一起删；否则应把 DCR-05 的消费者表述改成真实情况（generator 输入 + arch-guard 文本锚 + 公共 re-export，无运行时消费者）。
4. **`review-child` 残留**：`./review-child` 导出删除本身正确（tarball 无 `lib/review-child.*`，无代码 import）。残留：`tsconfig.base.json:43` 仍把 `@deepseek-ai/dsh-evolution-platform/review-child` 映射到已删除的 `./packages/evolution-platform/src/review-child.ts`；`packages/evolution-platform/README.md:19`（随 tarball 发布，`package/README.md:19`）仍写 `@lmzhen/dsh-evolution-platform/review-child` 导出 `createReviewChildAgent` 并探测 `@deepseek-ai/dsh-tool-executor-ptc`。08 G1.6（`08:87`）称已清理 tsconfig.base 的已删除路径，漏了这条；DCR-02 验收的 `grep -R "review-child|createReviewChildAgent|tool-executor-ptc" packages --include=*.ts` 也仍会命中 `packages/evolution-tool-skill-manage/tests/skill-observed-writes.spec.ts:124` 的测试名（README 不在该 grep 的 `*.ts` 范围内，但随 tarball 发布）。
5. **stale 文档/门禁元数据**：`05:107` 仍写“存量非 inject 生成物（12）与 `*Like`（71）未清退，P0-3 仍是发布阻断”“settings/userQuestions 平台 peer 方案已回退”，与当前树/DCR-05 直接冲突；`05:184/225` 仍要求删重复 route-client/fallbacks/states 收敛到唯一客户端，而 DCR-05 决定保留且 merge 未收敛（见 P1-1）；`08:87`（G1.6）/`08:178`（G7.5 仍列 blocked/待验）未刷新。`gate-50` 元数据（`gates/guards.mjs:398-403`、`gate-manifest.json` gate-50 human）仍写“15 个生成物渲染到 3 个 UI 包 / 读 core HOST_ROUTES”，实际 `gen-client-seam.mjs:31-34` 只写 client-kit 1 个目录 5 个文件，HOST_ROUTES 来自 `evolution-platform/src/http-routes.ts`、fallbacks 来自 `evolution-commands`、diagnostics 来自 core；`verify-platform-contract.mjs:62-70,110-118` 的“0.1.5-rc.2/v33”和 `verify-declared-config.mjs:80-81` 的“0.1.5-rc.2”注释也过期。
6. **settings 边界的 P2 级残留**：`evolution-platform/src/settings.ts:20` 把 `SettingsDescriptor.user: unknown` 直接 cast 成 `Record<string, unknown>`；`evolution-core/src/params.ts:350 userSetKeys` 用 `Object.keys(entry?.user ?? {})` 而不像 migration/params-command 那样走 `asRecord`（真实平台 `user = projectForm(form, override)` 是 plain object，当前无故障；但这是唯一的未收窄 user 读取）；`params.ts:387` “zero-import, zero-dependency shape” 已过时（现在 `import type` 平台 `SettingsDescriptor/SettingsForms`）；`migration.ts:52-53` 仍宣称“the revision fence”，但 `migrateFromContext`/`runNamespaceMigration` 的 `settings.update(rowId, patch)` 不传 `expectedRevision`（改动前也未传，非本轮回归；`SettingsProvider.update` 仍保留可选 `expectedRevision?`）；`userQuestions.ts:16` 的 `request as unknown as Parameters<…>` 是双层 cast，实际调用方传的是 registry 的活 root agent（`evolution-tool-skill-manage/src/index.ts:524-545`），`agent?: unknown` 收窄为平台 `Agent` 的运行时风险未在 port 内校验。
7. **未跟踪的新源码/测试**：`packages/evolution-core/src/{skill-root-migration,skill-snapshot,skill-store-contract}.ts`、`packages/evolution-skill-discovery/src/migration-entry.ts`、`tests/preset-isolation.spec.ts`、`tests/capability-tests.generated.ts` 在 `git status` 为 `??`。若按 git 提交/tag 截取发布树，漏加任一即入口断链或测试报缺文件；需要 `git add` 全部并在提交后复跑 `verify-test-lines`/`capability-tests`/`guard-scripts`。
8. **`gen-client-seam` 的 fallbacks 源一致性缺口**：`gen-client-seam.mjs:88-123` 的 `loadCommandFallbacks` 优先读 `evolution-commands/lib/command-fallback.js` 且不与 `src/command-fallback.ts` 对比（`loadHostRoutes`/`loadDiagnosticKeys` 都有 lib-vs-source 断言）；在 overlay 里若构建产物陈旧，`--check` 可能对着旧 lib 绿。mirror 无 lib、按 source 读，当前候选 `--check` 已实测 OK；属门禁健壮性 P2。

## 3. 对 DCR-05 / *Like=0 / gate 修复的确认与反驳

### 3.1 `*Like`

- **确认（限定口径）**：用 04 §79 的同一方法在 HEAD 复算 `packages/evolution-*/src` 的 `^(export )?(type|interface) NameLike` = **63**；当前该 scope = **0**（`evolution-*/src`、`evolution-*/tests`、`test-support` 全扫，声明只剩 `test-support` 的 `StubLike`）。63→0 成立；把 `StubLike` 计入则是 64→1（原 63 本就不含 test-support）。旧口径“71→0”不严格成立：import 别名 `KitConfigFormSnapshotLike` 及若干形如 `headLike`/`v3Like` 的局部变量仍在，只是不再有 `*Like` 类型声明。
- 未发现 `*Like` 改名引入的新 unsafe cast 超界（抽查 `evolution-platform/src/*` 的 `ctx.get`→平台类型、`session-projection` 的 `snapshotEvents` 能力探测、`settings`/`userQuestions`、`params` 边界；均为边界 cast，其中见 P2-6）。

### 3.2 DCR-05（12 个非 inject 生成物）

- **确认**：
  - 12 个 `src` 生成物均有生成器与 `--check`：client-kit 5 个（`gen-client-seam --check`，实测 `OK — 5 generated client file(s) in sync`）、`retrieval.generated`/`retrieval-contract.generated`（`gen-retrieval-contract --check`，OK；同一 JSON 双目标，gate-80）、`i18n.generated`（`verify-i18n`，跑 `gen-i18n --strict --check` 等，OK）、`capability-report`/`capability-services`/`platform-services`（`gen-capability-report-facts --check` OK 36 edges、`gen-doctor-capabilities --check` OK 40、`gen-platform-services --check` OK 40）、`platform-line`（mirror 缺 semver 失败，overlay `gen-platform-line --check` OK；`platform-line.spec.ts` 有同样检查）。
  - 消费者：contracts（diagnostics/Pending/fallbacks/states）、fallbacks（merge-ui/skill-health/history/settings page 等）、routes（各 api + merge-count + approval test）、states（history/skill-health/diagnostics/pending）、route-client（settings/history/skill-health/diagnostics api + feedback type + tests）、retrieval（`RetrievalCard.ts:9` 经 `client-kit/generated/retrieval` 子路径）、i18n（locale/panel/seam 类型 + 各 panel 字典）、capability-report/services（`capability-report.ts` 运行时）、platform-line（`doctor-view.ts:24,584`）、retrieval-contract（`retrieval-credentials.ts:8`）；都有真实引用，没有整文件无引用。
  - `*.inject.generated.ts` 当前 0；23 个已删且入口直接 export。
- **反驳**：
  1. “`route-client` 是唯一 exact fetch 客户端 / `src` 内 `fetch(` 0 命中”不成立（P1-1，含 shipped bundle 证据）。
  2. “`platform-services` 的消费者是 doctor fallback”不成立（P2-3）。
  3. “12 个全部”不是完整生成物清单（P2-2：13 个 `*.generated.ts`，另有非后缀生成物；第 13 个 untracked）。
  4. 因此 DCR-05 的“保留 12 个”结论中：11 个（除 route-client 外的 UI/core/merge 生成物与 `capability-services` 等）的保留理由（浏览器 bundle 不能 import host、无宿主 fallback、单源可复现）成立；`route-client` 的保留理由“它已是唯一客户端”不成立；`platform-services` 的保留依赖 arch-guard N10/N10b + 生成链，而不是 doctor。DCR-05 需修订事实与验收点 2，或在合并 merge 传输后重写结论。
  5. “有没有应当物理删除却保留”：没有发现 12 个中有整文件无消费者的死生成物；最接近的是 `platform-services.generated.ts`（无运行时消费者，仅 re-export/generator 输入/arch-guard 文本）与其中的 `absentHostServices`（无调用），但删除需同时改 N10/N10b 与 `gen-doctor-capabilities` 输入，属 G7 小重构，不是本轮静默豁免项。

### 3.3 gate 修复

- **gate-18 `--accept-recorded`**：**反驳**（P1-2）。实际 3 条差异是 anchor 过期，不是已记账；CI 用全局 `--accept-recorded` 会接受任意 anchor/语义断言/引用漂移。04 §101 的“已由锚表/语义断言记账”与脚本行为不符。
- **`UPSTREAM_PLANES` 0.3 快照**：**确认**。独立复算平台 `packages/bundle/base|web-app/cordis.patch.yml`：base items=104 / disabled=4 / mounted-enabled=100；web-app items=147 / disabled=23 / mounted-enabled=120；`node packages/scripts/verify-declared-config.mjs packages --strict --upstream <平台>` → `12 declarations × 2 profiles: 24 reachable, 0 violations, 0 upstream-drift`，exit 0；不带上游时表内 0 drift、exit 0。快照与平台 0.3.0-rc.1 一致；`source` 字段也指向 0.3.0-rc.1（仅注释仍写 0.1.5，P2）。注意 gate-09 的 argv 不含 `--upstream`，CI 用快照表而非实时重算，这是既有设计（mirror 不带平台 bundle）。
- **gate-46 12 个 gate mutation 重证 / 47/100**：**确认，非洗白**。`verify-mutations --coverage` 实跑：100 gates、`recorded=56`、`unstamped=9`、`cannotDecide=0`、`redProven=47`（behavior=35, freshness=12）、EXEMPT 44、exit 0；12 个 gate（06/08/10/11/19/20/34/35/37/39/40/43）的记录 `provenAt` 为 `2026-12-15T00:56:29Z…00:57:06Z`，`provenSha` 与当前文件哈希一致（coverage 的 `anchorState` 校验 `find` 恰好 1 次 + sha；若不符会判 `broken` → cannotDecide）；gate-35 5 条记录在同一批中；`--only` 自身要求 baseline 必须 green、patch 唯一、恢复后 sha 一致才 stamp。12 条记录时间连续、与 gate-35 的 5 条 20 秒量级吻合。限制：47/100 是“有红证记录”的指标，不是 100 全证；9 个 unstamped 与 44 个 exemption 是既有账（exemption 有 owner/plan/expiry/condition，依据成立；gate-01/18/27 等的豁免理由见 `family-facts.json`）。这不算“把坏记录洗白”，但 04 §102 不应把“exit 0”读成“全部 gate 已红证”。
- **`gen-test-lines` / `verify-test-lines`**：**确认**。`node packages/scripts/verify-test-lines.mjs packages --strict` → candidates=223、actualOnly=0、declaredOnly=0、fieldViolations=0、expired=0、staleTree=0、exit 0；`family-test-lines.json` 162 entries（platform 138 / testkit 24，expiry 0.70.0），specDigest 与当前 spec 字节一致（tree 字段是 HEAD `dbc6f3f4f`，digest 为权威）。
- **`gen-checks-fact`**：**确认**。`--check` → `face=mirror carrier=4c50bd1b rows=81 -> in sync (facts=13)`；`verify-check-registry --strict` → 8/8 axes pass（含 mutation-coverage 23/23 probe signatures）；`verify-mutations --coverage` 0 cannotDecide。
- **build-line / tarball**：`verify-platform-ranges` 在 overlay staging 实跑 `OK — 19 manifest(s), 56 platform range(s) == 0.3.0-rc.1, engines.dsh == 0.3.0-rc.1`（platform peers/engines 全为 0.3.0-rc.1，`dsh-settings`/`dsh-user-questions` 在 staged manifest 中为 `0.3.0-rc.1`）；overlay 两个新 junction 存在（`dsh-settings`、`dsh-user-questions`）；`audit-release-tarballs dist --version 0.68.0 --platform-range 0.3.0-rc.1` → `OK — every packed tarball is publishable as packed`；tarball 运行时代码无 `dsh-settings`/`dsh-user-questions` import（仅 `evolution-core/lib/types/params.d.ts:15` type import），host03 `node_modules` 已有这两个平台包；`evolution-platform` tarball 无 `review-child` 导出/文件。例外是 P1-4 的 `preset-isolation` 与 P1-5 的 from-dist 复验；`review-child` 文档残留见 P2-4。
- **settings/userQuestions/SettingsProvider 行为边界**：未发现 P0/P1 级回归。`SettingsProvider` 由 `Partial<Pick<SettingsForms,'update'>>` + `describe` 的 `{ns} & Partial<Pick<SettingsDescriptor,'value'|'user'>>` 组成；`update` 仍保留 `expectedRevision?`；全仓无消费者读 `descriptor.revision`/`applies`，迁移与 params 命令也未用 revision（改动前后都未传 expectedRevision），所以没有“丢失 revision/冲突语义”的回归，只是 `migration.ts:52` 的既有注释夸大了 revision fence（P2-6）。`describe` 的 `user/value` 现在按平台 `unknown` 暴露，`migration.ts:66-70,156-160` 与 `params-command.ts:37-42` 用 `asRecord` 收窄；非 record 的 `user` 视为“无 user 键”（与旧版 `?? {}` 在平台真实对象上一致），非 record 的 `value` 不再写入 `ParamSectionView.value`（旧版对数组也 cast 成 Record，属修正；平台 `projectForm` 返回对象）。`doctor.ts:366` 用 `optionalPortFrom<SettingsProvider>` 替代 `settingsPort`，无运行时形状校验但随后检查 `describe` 且 try/catch；真实 `SettingsForms` 实例行为不变。`userQuestions` 的请求/返回与平台 `AskUserQuestionRequest`/`AskUserQuestionAnswer` 结构兼容（family `{questions,agent?,signal?}` 是平台子集；返回 `{answers:[{id,selected,custom?}]}` 可赋给 `AskedQuestions`），实际调用方传活 root agent；cast 见 P2-6，无行为丢失。

## 4. 未覆盖范围（不能声称）

- 未跑全量 family suite（04 §101 的 598 files / 3,898 tests 只读引用，未复跑）；未跑 core/review 全量、未跑浏览器/真实宿主/registry 安装、未跑 `--from-dist` fresh 安装。
- 未运行 `verify-mutations --only`（会临时改写源码，本复核禁止改源码）；12 条 redProven 仅通过 `--coverage` 的 anchor+provenSha 校验、时间戳、脚本 `--only` 逻辑与 mutation 语义核对，未独立重放 12 次红证；未独立重放 44 个 exemption。
- 未对 22 批 `*Like` 替换逐文件全量复核（重点核了 settings/userQuestions/SettingsProvider、platform adapter 的 `ctx.get` cast、session-projection/opt-in/DCR-03/04 相邻代码和 build-line）；未逐行审 382 个改动文件。
- 未运行 `build-lib`/`gate-01` tsc（会写 overlay `lib` 与 tsbuildinfo）；build-lib 成功、19 个 `lib` 与 0.68.0 tarball 的现状为只读核对（04 §99/§103 + `.release-staging`/`dist` 时间戳/内容）；未跑 `verify-family-types`。
- 未运行 `verify-platform-contract` 的破坏性 drill（未改 citation/anchor 验证其会红）；P1-2 的“接受任意 recordedDrift”由脚本源码路径与实跑 3 条差异推出。
- 未验证 gate-05 的 3 个 smoke 环境问题能否在 host03 平台 scope 下修好；未验证 `host-run17` 的 web/headless 全链路（只读了 install log / doctor 尾）；`host-run17` 仍在进行中，未写入 04。
- 未读 `review/01–09` 全文（只读 10、DCR-05、04 §45–103 与 05/07/08 相关行）；未审 `docs/` 全量、未审 `evolution-merge-engine`/`evolution-curator` 等非本轮重点包。

## 5. 给发布前的关闭顺序（建议）

1. P1-1/P1-4：先定“merge 是否收敛到统一客户端”与“preset-isolation 是否删除”；源码/文档/DCR-05 同步后重新 build + repack。
2. P1-2：重录 3 条 anchor，去掉 CI 的 `--accept-recorded`，重跑 gate-18 strict 与 citation/anchor drill。
3. P1-5：用新 dist 做 fresh from-dist 安装 + 启停 + doctor + gate-05；把原始读数写进 04。
4. P1-3：最后提交 0.68 measured commit 后更新 `review-receipt.json` / `host-readings.json` / `release-evidence-rehearsal.json`，在 tag 上复跑 bind 与 `verify-tag-evidence`。
5. P2 1–8 中，至少 P2-4（README/tsconfig 残留）与 P2-7（untracked 文件）须随发布提交清掉；其余可入下一批，但 P2-5 的 05/08 与 DCR-05 结论冲突应在发布说明前更新，避免“文档自己说仍是发布阻断”。
