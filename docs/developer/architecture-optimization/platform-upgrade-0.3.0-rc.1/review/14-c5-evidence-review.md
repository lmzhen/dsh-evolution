# 14 · C5 证据复核（host-run22 / 真实 PTC review / 最终 pass 回执意见）

- 日期：2026-12-15（10:44–11:05；本报告只新增本文件，未改既有文件、未提交、未打 tag、未发布）
- 对象：`D:\dsh\dsh-evolution-mirror`：candidate `ad0629f2122e325827e4142f8eef9819f731a5e3`；C5 读数提交 `c4880676897dae87f9c8880ca6107965f54ed633`；`HEAD=c48806768`，工作树 clean；最终 dist = overlay `packages/evolution/dist`（10:06:10–10:07:14）；lab：`host-run20`（最终 dist 的 web 宿主/PTC）、`host-run22`（fresh home + from-dist；S1–S3/cohort）、`cgr/real-ptc-review/`、`cgr/{cohort-host-0.3.0-rc.1.json,s1-s3.log,pretag-gates6.*}`。
- 方式：只读核对 git 提交/工作树、证据 JSON、tarball 哈希与内容、host20/22 profile 与日志、PTC 活动/会话/状态/租约；只读复跑 `verify-traceability --strict`、S4 两个 spec、`audit-release-tarballs`、`verify-platform-ranges`。未运行 host/浏览器/真实模型/CI，未写 `review-receipt.json`。

## 0. 结论

- **C5 读数真实、与最终 dist / candidate commit 一致、足以绑定。** 逐项与原始日志/产物对账通过（§1）。
- **P0 = 0；P1（代码/证据）= 0。** 未发现应判 P0/P1 的代码或证据缺陷。
- **可签发最终 pass 回执**：`verdict=pass`、`tag=v0.68.0`、`tree=ad0629f2122e325827e4142f8eef9819f731a5e3`、`findings` 仅 P2 + 发布环境边界说明（§3）。**pass 不代表** clean-install PTC、真实模型 review 写回/write-origin、CI tag lane 已验证——这些是剩余发布门/边界（§4），不得写成“已验”。
- 当前仍不可 tag/publish：等 C5 第二提交写回执、tag、`verify-tag-evidence`/`assemble-release-evidence`/bind、tag CI lane、用户批准（§4）。

## 1. C5 读数逐项核对

### 1.1 绑定链（commit ↔ 源码 ↔ dist ↔ 读数）

- `git log`：`c48806768`（10:44:00）的 parent = `ad0629f21`（10:39:18）；`git show --name-only c48806768` 仅 `packages/scripts/host-readings.json`、`packages/scripts/release-evidence-rehearsal.json` 两文件；`git status` clean；`git diff ad0629f21..HEAD` 仅这两文件。
- 源码：mirror 内代码文件最后 mtime = `packages/evolution-ui/src/panels/history/client/index.ts` **10:05:16**（P2-A 一行修复：`createApprovalApi(fetch)`，`history/client/index.ts:96`，`fetch(`/`fetchImpl(` 直连调用已 0；仅剩 2 注释 + `contract/connection.ts:10` 声明 + generated `doFetch`）；此后只有证据/文档。`cgr/family-build-lib6.log` 10:06:05、`cgr/prepare-release-final4.log` 10:07:16 → dist 10:06:10–10:07:14 构建于最后源码改动之后；10:07 后无源码改动。
- artifact：`host-readings.json:6` 与 4 个 spike 的 `artifactSha256 = 8440efa7e6bc7f4f2bf141aea9b1ce3003a93c60fbd84f52e7a975f26197b91b`，实测 = `dist/lmzhen-dsh-evolution-activity-0.68.0.tgz` 的 sha256（19 个 tgz 中唯一；`dist` 10:06:10，`manifest.json` 19 项）。
- 最终 dist 只读复核：`audit-release-tarballs dist --version 0.68.0 --platform-range 0.3.0-rc.1` → `OK — every packed tarball is publishable as packed`；`verify-platform-ranges` → 19 manifests / 56 ranges == 0.3.0-rc.1 / engines 0.3.0-rc.1；19 tgz 内 `preset-isolation|review-child|createReviewChildAgent|KitConfigFormSnapshotLike|SettingsPathOpLike` **0 命中**；merge-ui/client-kit/ui 产物中 `requestRaw(fetch|fetchImpl, …)` 在、无 `await fetch(` 直连；`evolution-platform` 的 dist README 已无 review-child（09:38 的旧 README/d.ts 问题已随 10:07 重打消除）。
- `review-receipt.json` 当前仍 0.67（`d424…`/`v0.67.0`），符合“待最终复核后第二 C5 提交写入”的安排；`c48806768` 不含它；`HEAD` 未 tag（`git describe` = `v0.67.0-2-gc48806768`）。

### 1.2 host-run22（fresh home + from-dist，最终 dist，0.3.0-rc.1）

- `host-run22/home` 有 `.evolution-cohort-home` 标记（10:39:54），`profiles/web`（10:40:02）19 包全部 0.68.0、**无 `src/`**、仅 `lib/locale/package.json/README`（+core 的 `persisted-write-inventory.json`/`row-overrides.json`）；安装的 `dsh-evolution-client-kit/lib/index.js` 含 `requestRaw`（2 处）；`dsh-evolution-core` 无 `preset-isolation`；platform README 无 review-child → 来自最终 tarball，不是 source copy。
- `cgr/cohort-host-0.3.0-rc.1.json` = `{"version":"0.3.0-rc.1","install":"clean","boot":200,"activeRows":31,"expectedActiveRows":31,"disabledRows":["evolution-skill-health"],"doctor":"ok","smoke":"pass","source":"local"}`；`cgr/cohort-host.log` 同内容。`verify-cohort-host.mjs` 会 fresh install → 起真实 web host → `verify-cohort-smoke`（逐行核对 `bundle-rows`：31 active/31 expected、skill-health disabled、`platform-services=ok`、按 familyVersion 校验）→ 只有 smoke=pass 且 doctor=ok 才写 reading；`--keep` 保留 `host-run22/home`。`source:"local"` 是本地 rehearsal 标签；**release 的 cohort 由 CI `cohort-check`（`--source ci`）注入**（`action.yml:314-320`），`assemble-release-evidence` 用 `--cohort-evidence` 覆盖 rehearsal.cohort；`validateCohortEvidence(release=true)` 要求 `source==="ci"`（`lib-release-evidence.mjs:94`）。
- S1/S2/S3：`cgr/s1-s3.log`（10:41:52，base `http://127.0.0.1:59641` = `host-run22/host.log`）逐项与 `host-readings.json` 一致：
  - S1：login 303 cookie、`/skill-history/skills` 三次 200，ms `[43,23,22]`，bytes 21，body `{"ok":true,"data":[]}`（rows 0），owner 200。
  - S2：匿名 diagnostics 401 `unauthorized`（ms 18）；owner 三次 200，ms `[181,22,21]`，len 1618；S2 `carrier:"connection.fetch"` 为标签（原始日志无此行，见 P2-L）。
  - S3：owner body `schemaVersion:2`、facts 7、runtime 8、`family-version=0.68.0`、`platform-pairing` 0.3.0-rc.1、`platform-services:ok`。
- S4：我实跑 overlay `evolution-platform/tests/host-routes.spec.ts`（3）+ `evolution-ui/tests/s4-hmr-double-apply.spec.ts`（2）→ **5 passed**；`cgr/pretag-gates6` 亦见 gate-03 pass；与读数一致。
- 需注意：`host-readings` / `rehearsal` 的 `startedAt=2026-12-15T02:43:58.965Z`（10:43:58）是 C5 证据生成时刻，不是测量开始（实测 10:40–10:42）；`validateReleaseEvidence` 只要求 `startedAt<=generatedAt(CI)` 且 7 天内，满足（P2-L 记录）。

### 1.3 真实 PTC review（`04 §114`）

- `cgr/real-ptc-review/activity.json` 与 `host-run20/home/evolution/activity.json` **sha256 相同**（`8763883A71D2…`）；`session-23dab96f…v4.jsonl.zstd` 与 `host-run20/home/sessions/…/session.v4.jsonl.zstd` **sha256 相同**（`A9FE12932D01…`）。`host-run20` 安装于 10:07:58（最终 dist 10:07）、profile 19 包 0.68.0、无 `src/`、`requestRaw` 2、README 无 review-child、core 无 `preset-isolation` → 证据来自最终 dist，不是旧 dist。
- 活动：3 条 review（`aux-5767…` memory、`aux-9925…` skill、`aux-0a40…` skill 补充）均 `status:"completed"`、`toolMode:"ptc"`、`preset:"ptc"`、`requests:1`、`toolCalls:1`、`actions:[{type:"tool",action:"review_done",target:"review",status:"ok"}]`、`cacheMiss:false`、`cacheReadTokens 20864/20864/21120`（≈20.8k）、`cacheWriteTokens:0`、model `deepseek-official/deepseek-flash`；trigger `cadence`（memory/skill toolCalls=12，补充 skill toolCalls=0）；report 均 `memoryChanged:false, skillsChanged:[]`、`unresolved:[]`；`items[]` 的 `memoryApplied/skillApplied/rejectedOps/stagedOps` 全 0。
- 会话（我解压 71 帧并逐事件核对，129 events，seq 0–127）：`tool/call` 12 次全为 turn 1 的 `run_code`（`inspect("step N")`）、`tool/result` 12 次；turn/end(turn1)=seq97；父会话仅新增 4 条 `agent/inbox/spliced` 通知（seq100 memory、seq109 skill、seq119 skill 补充）与 turn 2–4 的 notice 处理；**没有任何 review 的 `tool/call`/`review_done`/`tool/ptc-dispatch`/review 请求帧写进父会话** → “父 Session 无 review append”成立。
- 状态/租约：`host-run20/home/storages/evolution.json` 的 `review_state[session-23dab…] = {turnsSinceMemory:0, turnsSinceSkill:0, lastTurn:4}`（`cgr/real-ptc-review/evolution-state.json` 同）；`host-run20/home/evolution/leases/review%3Asession-23dab…%3A{memory,skill}.json` 均 `state=released, owner=background_review`；`review-state…23dab….json` released。
- 结论：真实模型 + PTC 模式 + `run_code` → `review_done` → memory+skill review completed、prefix cache 命中（cacheMiss=false/cacheRead≈20.8k）、notice、状态结清、父会话无 review append——**04 §114 的补证成立**。注意它是 **host20**（最终 dist + host03 平台），不是 host22；host22 是 S1–S3/cohort 的 fresh home。

### 1.4 仍成立/仍不成立

- 成立：C5 三件套读数来自最终 dist/0.3.0-rc.1/真实 host；commit/tree 绑定；`review-receipt` 之外无未提交项；traceability 52/52（我复跑 `verify-traceability packages --strict` → `OK — 52/52 item(s) accounted`，与 rehearsal `measuredCommit=ad0629f21` 一致）。
- 不成立/未验：clean-install PTC；真实模型 PTC review 的写回（write origin）；本地 pre-tag 76/0/2 不是最终树（09:55 早于 10:05 的 P2-A 一行改动，见 §2.3）；CI tag lane 未跑（tag 未打）。均见 §2/§4。

## 2. 是否存在 P0/P1 代码/证据问题

### 2.1 代码级：无 P0/P1

- 09:20–10:00 修复已在 13 报告复验；10:05 的 P2-A 一行（`createApprovalApi((input,init)=>fetch(input,init))` → `createApprovalApi(fetch)`）语义等价（`createApprovalApi` 把 `doFetch` 传给 `requestJson`，`settings/api.ts:85-99`），`build-lib6` 编译通过、host20 浏览器、host22 S1–S3/S4 均过；未发现新代码缺陷。
- 最终 dist 审计/范围/哈希一致；无 stale 生成物/旧别名。

### 2.2 clean-install PTC：**P2 发布环境边界**（不是 P1，但也不是“已验”）

- 事实：`host03` 是 lab 混合安装：`node_modules/@deepseek-ai` 448 项、**58 个指向 overlay 源码的 symlink**、33 个 `.ignored_*` 原件；`dsh-tool-registry-ptc` 已从源码 symlink 换回 host03 自带 0.3.0-rc.1 副本（`.ignored_dsh-tool-registry-ptc`），`dsh-tool-registry-ptc.symlink` 仍在；host03 的 `@deepseek-ai/dsh` 版本 0.3.0-rc.1。04 §113 已证 PTC 双实例是 **lab 混合安装的模块身份问题**（`PtcInspectableValue` 双实例，非 family 工具/返回值），换回同版本副本后 host20 的真实 PTC review 成功。clean 0.3.0-rc.1 安装下 `tool-registry-ptc`/`ptc-runtime` 同源，正是 host20 成功时的“自带副本”形态；因此我判为**低风险环境边界**：PTC 路径本身已真机验证；未验证的是“不带任何 lab symlink 的全新平台安装”。
- 判 **P2 / 发布环境边界**，不计 P1。若 owner 把它当硬门（要求 clean 0.3.0-rc.1 + 最终 dist 的 PTC 重跑），则在 tag 前补跑；否则在回执 findings 明确记为“环境边界、未验”。不得写成“clean-install PTC 已验”。

### 2.3 真实 PTC 写回 / write-origin：**P2 覆盖边界**（不是 P1）

- 3 条 review 的 report 均 `memoryChanged:false, skillsChanged:[]`，activity items 的 `memoryApplied/skillApplied/stagedOps` 全 0 → 没有真实写入，故无 write origin 可验；`review-ptc-channel.spec.ts:46-68` 覆盖 PTC 工具绑定经 review tool port 执行并上报 nested actions、`:75-…` 覆盖 native root under PTC parent；写回/归属的 PTC 真实模型场景未触发。未观察到错误归属或坏写；判 **P2 边界**，回执中写明“本轮无写回，write origin 未触发”。

### 2.4 本地 pre-tag 早于 P2-A 一行（**P2/发布门条件**，非 P1）

- `cgr/pretag-gates6`（09:55:42）76/0/2 在 `history/client/index.ts` 10:05 的 P2-A 改动之前；之后无本地 pre-tag/全量复跑记录（10:06 build、10:07 dist、10:08 浏览器、10:40–10:42 host22、10:44 C5）。`gate-03`（全量 family vitest）是 `ci-unit` lane，release workflow 的 `compat-check` 在 tag 树上会重跑 `ci-setup/ci-unit/ci-static/ci-release`（`action.yml:101,174,225,238`），所以最终树的全量绿由 tag CI 强制；本地 pre-tag 读数只覆盖 09:55 树。**不是代码 P1**，但回执/发布记录应写明，且 tag CI 必须绿；若要本地证据严格对应最终树，可在 ad0629f21 上重跑一次 pre-tag。

### 2.5 其它证据注意点（均 P2，不影响绑定）

- `cohort.readings[0].source:"local"` 仅在 rehearsal；release 必须由 CI `--cohort-evidence` 注入 `source:"ci"`，否则 `assemble-release-evidence --release` 会以 `release requires a CI-measured reading` 拒绝（这是门禁设计，不是缺陷）。
- `S2.carrier:"connection.fetch"` 是字段标签，`s1-s3.log` 无对应原始行（只证明路由经 connection 正常工作）；`boot:200` 由 `verify-cohort-host` 在 smoke 通过后赋值（脚本语义），非独立 HTTP 采样；`startedAt` 为 C5 生成时刻（见 1.2）。
- `review-receipt.json` 尚未写、`v0.68.0` 尚未打；`verify-tag-evidence` 当前必失败（预期）。

## 3. 对 `review-receipt.json` 的意见（可签发）

- 我同意并支持：`verdict:"pass"`、`tag:"v0.68.0"`、`tree:"ad0629f2122e325827e4142f8eef9819f731a5e3"`、`findings` **仅 P2** + 发布环境边界说明。`verify-tag-evidence` 只拒绝 `severity P0/P1`（`verify-tag-evidence.mjs:51-53`），P2 不阻断；**不得**把 clean-install PTC/write-origin 写成“已验证”或“pass”条件已满足，只能写成边界 finding。
- 建议 findings（P2，按实际措辞可微调，但须保留事实）：
  1. `R4-C5-P2-01 clean-install PTC boundary`：真机 PTC review 在 host20（最终 dist + host03 lab 混合安装；`.ignored_dsh-tool-registry-ptc` 同版本副本修正双实例）完成；clean 0.3.0-rc.1 安装 PTC 重跑未做；风险依据（PTC 失败根因是 lab symlink 模块身份，非 family 代码）；owner：发布/环境；建议 0.69 或发布前补跑。
  2. `R4-C5-P2-02 write-back / write-origin`：3 条 review 均 `memoryChanged:false/skillsChanged:[]`，无真实写入；写回/写归属未在真实 PTC 触发；unit/集成覆盖见 `review-ptc-channel.spec.ts`；边界说明。
  3. `R4-C5-P2-03 gate-05/gate-76`：本地 pre-tag 76/0/2（registered=2）；gate-05 注册有效、仅 local lane、不在 CI release lane；带 `--platform` 的 3 个 smoke harness 问题（test-support 无 lib、client-kit Node 侧 react、merge-engine data 仅 staging）与 gate-76 语料缺失记 0.69 债；不得视为 smoke 已验。
  4. `R4-C5-P2-04 pretag 树 vs 最终树`：本地 pre-tag 76/0/2 在 10:05 P2-A 一行之前；最终树全量绿由 tag CI `ci-unit`（gate-03）强制，或补跑 pre-tag。
  5. `R4-C5-P2-05 evidence labels`：S2 carrier 标签、`startedAt` 为生成时刻、rehearsal cohort `source:local` 由 CI cohort 覆盖、`boot:200` 为脚本语义；不改变绑定。
  6. `R4-C5-P2-06 docs/residual`：05:107 仍写 P0-3 阻断、08:87/178 旧状态、gate-50 元数据 15/3 UI 包、契约脚本 0.1.5 注释；`settings.ts:20`/`params.ts:350,387`/`migration.ts:53`、`absentHostServices`、`gen-client-seam` fallbacks lib 无 source 比对、`route-client.spec` 未直测 `requestRaw`、`prepare-release` 非 git 的 `fatal`；非阻断。
- C5 第二提交：只加 `packages/scripts/review-receipt.json`（parent = `c48806768`），tag `v0.68.0` 指向该提交（或其后仅含这三文件的提交）；`git diff --name-only ad0629f21..v0.68.0` 必须恰为 `review-receipt.json`、`host-readings.json`、`release-evidence-rehearsal.json`（`verify-tag-evidence` 的 allowed 集）。**不要**把任何源码/文档/脚本改动混入 C5。

## 4. 剩余发布门（必须按序完成）

1. **C5 第二提交**：写 `packages/scripts/review-receipt.json`（上面 §3 字段；findings 仅 P2），`git add` 该文件即可；确认 `git diff ad0629f21..HEAD --name-only` = 三件套。工作树 clean。
2. **tag**：`v0.68.0` 打在 C5 第二提交上（当前只有 `v0.67.0`；`git describe` 不能作为发布 tag）。tag 后不得再改 family 源码/脚本（workflow 的 bind 会拒绝）。
3. **`verify-tag-evidence`（tag CI + 本地可预演）**：`--tag v0.68.0 --receipt packages/scripts/review-receipt.json --readings packages/scripts/host-readings.json --dist <final CI dist>`。它会校验：`receipt.verdict=pass`、无 P0/P1、`receipt.tag=v0.68.0`、`measured=ad0629f21` 是 tag 祖先、measured..tag 仅三件套、S1–S4 全 pass、commit=measured、familyVersion=0.68.0、`artifactSha256=8440…` ∈ dist tgz。**注意**：最终 CI dist 必须复现 activity tarball sha `8440…`；若 CI 构建字节不同，该门会红（安全失败），届时需重打包/重测而不是改证据。
4. **`assemble-release-evidence --release`（publish job）**：必须带 CI 的 `--gates-report`（`recompute-release-gates` 从 `ci-setup/unit/static/release` gate artifacts 重算，含 `criterionEvaluated`）、`--traceability-report`（CI 重算，52/52、measuredCommit=ad0629f21）、`--cohort-evidence`（CI cohort-check，`source:"ci"`、install clean/boot 200/activeRows=expected/doctor ok/smoke pass）、`--dist`、`--measured-commit ad0629f21`、`--tag v0.68.0`、`--commit GITHUB_SHA`、`--version 0.68.0`、`EVIDENCE_GENERATED_AT`、`EVIDENCE_STATUS=measured`；`comparePlatformLine` 0.3.0-rc.1；7 天窗口（spike startedAt 2026-12-15T02:43:58Z，须在 12-22 前完成 tag/assembly）。当前 `dist/release-evidence.json` 只是 10:07 的 skeleton（cohort readings 空、gates/spikes 空），由该步在 CI 写。
5. **tag CI lanes**：`compat-check`（`ci-setup`/`ci-unit` 含 gate-03 全量 family suite/`ci-static` 含 gate-18/50/…/`ci-release` 含 gate-16/27/45/46）必须全绿；`cohort-check`（0.3.0-rc.1，source=ci）；`desktop-install`（Windows from-dist）；`capability-evidence`；`release-gates`；publish 前 pack/released 字节一致 + `audit-release-tarballs`；`verify-published`。
6. **用户批准**：tag 推送与 `npm-publish`（2FA/指纹、npm-publish environment）；未获批准不 push/tag/publish。
7. **环境边界（回执 findings 记录，不作为“已验”）**：clean-install PTC 重跑（建议排 0.69 前或发布前，若 owner 当硬门则 tag 前做）；真实模型 PTC 写回/write-origin（本轮未触发）；本地 S1–S4 读数来自 host03 lab 混合平台（release cohort 用 CI source=ci）；registry fresh 安装为**发布后**验收（fresh profile 重新安装 0.68.0 并复跑 doctor/行清单，旧 home/state 会掩盖缺失）。
8. **不得**：在 tag 后再改代码/证据；用 rehearsal 的 `cohort.source:"local"` 冒充 release cohort；把 host18/host19 旧 dist 或 09:55 pre-tag 当最终树证据；把 clean-install PTC/write-origin 写成已验。

## 5. 未覆盖 / 不能声称

- 未运行 host/浏览器/真实模型/PTC/CI/registry 安装；未打 tag、未执行 `verify-tag-evidence`/`assemble-release-evidence`（tag 未存在，按 DCR-06 当前应失败）；以上为对现有产物、提交与脚本逻辑的只读核对 + `verify-traceability`/S4/audit/ranges 只读复跑。
- 未验证 CI 在当前 tag 树上能否复现 activity tarball sha `8440…`（这是第 3 条发布门；若不复现，门会红）。
- 未验证 clean 0.3.0-rc.1 安装下的 PTC；未验证真实模型 review 的写回/write-origin；未复核 04 §111–113 的早期失败/额度过程（只读 §114 成功证据与产物）；未重跑 598/3898 全量（tag CI gate-03 负责最终树）。
- 未验证 `release-evidence.json` 在 CI 的最终组装结果（尚未生成）。

## 6. 最终判定

- **C5 读数：真实、可绑定、与最终 dist/commit 一致（§1）**。
- **P0=0，P1（代码/证据）=0；可签发 `verdict=pass` 回执**（`tree=ad0629f21`、`tag=v0.68.0`、findings 仅 P2 + 发布环境边界说明），前提是 §3 的 findings 如实写入且 §4 剩余门全部执行；本轮不签“已发布”。
- **整体发布：未完成**（HOLD）：待 C5 回执提交/tag、`verify-tag-evidence`/`assemble-release-evidence`/bind、tag CI lanes、用户批准；clean-install PTC 与 write-origin 作为已披露边界，不阻断 pass 回执成立，但不等于已验证。
