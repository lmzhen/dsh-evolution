# 13 · 第四轮复核复验（P1 修复 / 发布时序 / gate-05 定性）

- 日期：2026-12-15（证据截止 10:05；本报告只新增本文件，未改既有文件、未提交、未发布）
- 对象：`D:\dsh\dsh-evolution-mirror` 当前工作树（09:20–10:00 修复后）；overlay = `...\new\deepseek-harness-dsh-v0.3.0-rc.1\packages\evolution`；lab 证据 `D:\dsh\_lab\audit3\{cgr,host-run18,host-run19}`。
- 方式：只读核对 mirror/overlay 源码与 tarball；只读运行 `gen-* --check`、`verify-*`、`verify-mutations --coverage`、`verify-exemptions`、`audit-release-tarballs`、`verify-platform-ranges`；在 overlay 定向跑 merge-ui + client-kit 测试；未跑 `--only`/`build-lib`/host/浏览器（会改源码或需真机状态），只读核对 `pretag-gates6.json/log` 与 `host-run18/19` 产物。

## 0. 结论

- **P0 = 0；P1（代码级）= 0；P2 剩余 = 10（均不构成代码级阻断，但 2 项是 C5 前置）。**
- **代码级复核：PASS。** P1-1、P1-2、P1-4 已关闭；P1-5 关闭为代码级（附发布前置）；P1-3 按 DCR-06 重分类为 **tag 时 C5 发布门**，不再判为代码 P1，但**尚未关闭**。
- **发布状态：HOLD（不可 tag/publish）。** 还需：C5 三件套 + 最终 dist 重打包/重测（见 §2.3）、未跟踪新文件提交、真实模型/PTC 边界确认（04 §105 仍无凭据，只有 mock 证据；这是发布级验证边界，不是代码 P1）、C5 后的 `verify-tag-evidence`/`assemble-release-evidence`/bind 复算。

## 1. P1 逐条复验

### P1-1 · route-client 唯一 exact fetch：**已修（语义）**；字面 `grep fetch(` 不是 0（P2-新）

- 已核实：
  - `packages/evolution-client-kit/src/generated/route-client.generated.ts:88-116` 新增 `RawAnswer`/`requestRaw(doFetch, path, init)`，与 `requestJson` 共用 401/403/网络/JSON 解析边界；`gen-client-seam.mjs:88-116` / `.tmpl:87-116` 为同一源，`gen-client-seam --check` 实测 `OK — 5 generated client file(s) in sync`。
  - `evolution-merge-ui/src/client/api.ts:113-139` 的 `requestWire`、`:233-257` 的 `decide` 都走 `requestRaw(fetch, …)`；`evolution-client-kit/src/merge-count.ts:2,10` 走 `requestRaw(fetchImpl, …)`；两处不再 import/调用裸 fetch 分类。
  - 分类顺序核对（新旧逐行对账）：`requestWire` = 401→403→网络/parse 失败→E-323→503 blocked→404（E-325/body-missing/unmounted）→400 bad-query→非 2xx→wireVersion→body-missing→refused；`decide` = 401→403→网络/parse→404（familyCode?refused:unmounted）→非 2xx→envelope→wireVersion/ok/message。与修改前一致；`requestRaw` 对 401/403 先于解析、其他状态返回 status+body，语义保持。
  - 定向测试：overlay `vitest run packages/evolution/evolution-merge-ui/tests packages/evolution/evolution-client-kit/tests` → **22 files / 75 tests passed**（09:57:05，exit 0）；`merge-ui/tests/api.client.spec.ts:63-72,80-95` 覆盖 401/403/E-325/E-323/404/400/wireVersion/body-missing/blocked/decide；`route-client.spec.ts:3` 只直接 import `requestJson`，`requestRaw` 由 merge-ui 用例间接覆盖（测试充分性 P2 级，不阻断）。
- **未达“0 命中”**：`evolution-*/src` 仍有 1 处真实 `fetch(` 调用：`packages/evolution-ui/src/panels/history/client/index.ts:96` 的 `createApprovalApi((input, init) => fetch(input, init))`——它把浏览器 fetch 作为 `doFetch` 传给 `createApprovalApi`→`requestJson`，**不是绕过**；另有 2 处注释（`evolution-approval/src/routes.ts:5`、`evolution-ui/src/panels/history/routes.ts:6`）、1 处接口声明（`evolution-platform/src/contract/connection.ts:10`）和 generated 内 2 处 `doFetch(...)`。`fetchImpl(` 0 命中。故 DCR-05 追加段与 04 §106 的“`fetch(`/`fetchImpl(` 均 0 命中”**文字不实**（除非把 history 的包装排除）；最小修：`createApprovalApi(fetch)`（引用）或让 `createApprovalApi` 默认 `fetch`，并改措辞为“无绕过；doFetch 注入点仅 history 包装”。无传输层语义问题，记 **P2-A**。

### P1-2 · gate-18 strict / 3 条 anchor：**已关闭**

- 已核实：
  - anchor 已更新为 0.3 文本：`verify-platform-contract.mjs:81-86`（`packages/core/session/src/session.ts` 的 `snapshotEvents(`）、`:120-125`（同文件 `readonly inheritedEventCount: SessionLogOffset`）、`:264-268`（`packages/host/plugin-inventory/src/index.ts` 的 `export async function readPluginInventory(`）。
  - `gates/guards.mjs:146-160` 的 `ci.argv` 已去 `--accept-recorded`；`gate-manifest.json` gate-18 `ci.argv` 同步；`gen-gate-manifest --check` → `OK (100 gates, 92 table rows)`；`gen-checks-fact --check` → carrier `586f7895`、facts=13、rows=81、in sync。
  - 实跑：mirror `node packages/scripts/verify-platform-contract.mjs packages --upstream <0.3 平台> --strict` → **exit 0**，`OK — the recorded host surface is unchanged (5 semantic assertion(s) hold, 170 platform citation(s) resolved)`，**0 recorded difference**；按 CI 表单在平台根跑 overlay `node packages/evolution/scripts/verify-platform-contract.mjs packages/evolution --upstream .` → 同样 exit 0、0 recorded；`pretag-gates6.json` gate-18 pass（5.4s）。`--accept-recorded` 仅剩脚本能力与 guards 注释，不在 CI argv。**关闭**。仅注释仍写 0.1.5/v33（P2-B）。

### P1-4 · overlay `preset-isolation`：**已关闭**

- 已核实：mirror 与 overlay 源码逐文件哈希比对 **1918 vs 1918，仅 3 个文档不同**（`docs/known-limitations.md`、`INSTALL.md`、`README.md`）；overlay `evolution-core/src` 无 `preset-isolation.ts`，`index.ts` 无该导出；mirror `index.ts` 与 HEAD 无 diff。`dist` 19 个 tgz + `.release-staging` 19 个 tgz 全量 `tar -tzf` 查 `preset-isolation` **0 命中**；`lib/index.js` 0 命中；`dist` 为 09:38:44–51 重打（19 个）；`audit-release-tarballs dist --version 0.68.0 --platform-range 0.3.0-rc.1` → `OK — every packed tarball is publishable as packed`；`verify-platform-ranges` → 19 manifests / 56 platform ranges == 0.3.0-rc.1 / engines 0.3.0-rc.1。**关闭**。`prepare-release-final3.log` 末行 `fatal: not a git repository` 是 overlay 非 git 下 `currentGitSha()` 的既有回退（staging manifest `gitSha:""`），不阻断（P2-C 记录）。

### P1-5 · from-dist fresh 安装：**代码级关闭**；`host18` 记录不实 + 最终 dist 非末字节（P2/C5 前置）

- 已核实：
  - `host-run19`（09:39）确为 from-dist 产物：profile `node_modules/@lmzhen/*` 只有 `lib/`、`locale/`、`package.json`、`README.md`（core 另含 `persisted-write-inventory.json`/`row-overrides.json`），**无 `src/`**；19 包全为 0.68.0；安装的 `dsh-evolution-client-kit/lib/index.js` 含 `requestRaw`（2 处），`dsh-evolution-core/lib/index.js` 无 `preset-isolation`；`install.log`/`.evolution-install.json` 的 `source-copy`/`source/offline copy` 是 `--from-dist` 的固定文案（04 §106 已说明），内容证明来自 tarball；`host.err` 0 行，`host.log` 有 URL，`web-ui.png` 存在（我查看为平台“预览版说明”首屏，页面已加载）；`cgr/edge-profile19` 存在。
  - 对比：`host-run17` 安装 core 含 `preset-isolation`（旧 dist，P1-4 前）；`host-run18`（09:33）core 无 `preset-isolation` 但 `client-kit` **无 `requestRaw`**（P1-1 前、P1-4 后的中间 dist）；只有 `host-run19` 是最终功能字节。故 04 §106 的“host-run18 与 host-run19（本轮最终 dist，merge 客户端收敛后的 repack）”**不实**：host18 不是最终 dist（P2-D）。
  - 浏览器 `errors=[]/logs=[]`：无持久化原始 log/JSON（仅 `web-ui.png`、edge-profile19、04 §106 记述）；截图显示的是平台预览说明而非 evolution 面板，不能独立证明 0/0；需保留 `cdp-browser-check.mjs` 的 stdout 或写入 JSON 才可复核（P2-E，非代码阻断）。
  - gate-05：`pretag-gates6.json` 76 pass / 0 fail / **2 cannot-decide（gate-05、gate-76）**；gate-05 证据 `smoke-built-entries.mjs exit=2`：`no platform scope at C:\Users\limengzhen\.dsh\profiles\node_modules\@deepseek-ai — pass --platform`。注册合法：`gate-manifest` gate-05 `registration`（owner `scripts/gates`、expiry `0.69.0`、renewals 3、reason 含“built lib artifacts and a complete platform scope”、plan“run after build-lib with --platform on CI”）；`verify-exemptions` → `cannotDecideRegistered: 3 entries, 0 invalid`；`run-gates` 计 `registered=2, unregistered=0`（按 `gate.registration` 判定）；gate-05 `lanes: local`，**不在 CI release lane**。所以 registered cannot 成立且不影响 CI release。但用 `--platform host03/.../@deepseek-ai` 实跑为 **exit 1，3 problems**：`evolution-test-support` 无 lib（私有测试包，不发布）、`client-kit/lib/index.js` import `react`（浏览器半，Node smoke 环境无 react）、`merge-engine/lib/index.js` 读不到 `data/minhash_params.json`（仅 smoke staging 未复制；真实 tarball 有 `data/minhash_params.json`，host19 已确认）。因此 gate-05 的“绿”没有拿到，真实入口由 build-lib + audit + from-dist 安装/启动间接覆盖；3 个 smoke 问题与 registration 口径应作为 0.69 债务修正（P2-F），不判 0.68 代码 P1。
- **未覆盖**：未重跑 from-dist 安装/浏览器；以上为产物与日志只读核对。

## 2. P1-3 / gate-05 定性 / C5 前置

### 2.1 P1-3：接受 DCR-06 的“tag 时 C5”时序作为发布门的一部分；不是代码 P1，但尚未关闭

- DCR-06（`review/DCR-06-release-evidence-sequencing.md:15-17`）的序列：最终代码/门禁 → 真实 host（0.3.0-rc.1 + 0.68.0）S1–S4 → 最终独立复核 P0=P1=0 → C5 写三件套 → `verify-tag-evidence`/bind → tag/publish。这是 0.67.0 已用过的机制：`verify-tag-evidence.mjs:59-73` 不要求 `receipt.tree == tag`，而要求 `receipt.tree` 是 tag 的祖先、tag 与 measured 之间只允许 3 个证据文件；`release.yml:250-256`/`:418-426` 的 bind 同样排除这 3 个文件。因此**“最终复核后在 C5 写 pass 回执与真实读数”在发布门里是可接受、且是唯一不自相矛盾的顺序**——当前保持 0.67.0 记录、不预写 pass、不改写读数，正确。
- 但“可接受”有三条硬条件，当前尚未满足，故不能判“已关闭”：
  1. **回执来自最终代码树**：receipt.verdict=pass、无 P0/P1 findings、tree=最终代码提交 M，且 C5 只改三件套（`release.yml` 与 `verify-tag-evidence` 会强制；不可把代码改动混进 C5）。
  2. **读数是最终产物字节上的真实 0.3.0-rc.1+0.68.0 S1–S4**：`host-readings`/`rehearsal` 的 familyVersion=0.68.0、hostVersion=0.3.0-rc.1、commit=M、`artifactSha256` 命中最终 `dist` 的 tgz、`traceability.measuredCommit=M`、cohort=`0.3.0-rc.1`、spike `startedAt` 在 tag 前 7 天内（`lib-release-evidence.mjs:119,143-148,179-181`）。**当前本地 dist 不是最终字节**：`dist` 为 09:38:35–51，而 `evolution-platform/README.md` 09:42:18 才清掉 review-child、`evolution-ui/.../seam.ts` 09:44 才改 `KitConfigFormSnapshot` 别名；实测 dist 的 `evolution-platform` README:19 仍含 review-child、`evolution-ui` `.d.ts` 仍含 `KitConfigFormSnapshotLike`，host19 安装的 README 也是旧文案。最终 CI 从末树重建的 tgz 哈希必与 host19 不同 → **C5 前必须重打包并在最终 dist 上重测 S1–S4（或重跑 host），让 `artifactSha256` 与读数同源**；否则 `verify-tag-evidence` 的 artifact 集合校验与 DCR-06 的“真实读数”要求不能同时成立。
  3. **C5 后复核**：C5 之后仍要跑 `verify-tag-evidence --tag v0.68.0 …`、`assemble-release-evidence --release`（校验 cohort/spikes/gates/traceability/artifacts/platformLine/familyVersion 与 7 天窗口）与 bind diff；建议由独立复核确认这三件套与最终 tag 一致后再 publish。**本轮不签“发布通过”**；代码级结论已给，C5 证据需在 C5 后短复核。
- 结论：P1-3 从“代码 P1”重分类为“**C5 发布门（release-time gate）**”，现在不判代码阻断；但发布 HOLD，直到上述 1–3 完成且 C5 后复核通过。

### 2.2 gate-05（及 gate-76）定性

- gate-05：`registered cannot` **成立且注册有效**（`gate-manifest` registration + `verify-exemptions` 0 invalid + `run-gates` 计 registered=2/unregistered=0）；它只在 `local` lane 的 pre-tag 出现，CI release lane（gate-16/27/45/46）不含它；`pretag-gates6` 76/0/2 与 04 §109 一致。**不构成 0.68 代码/发布阻断**。
- 但它不是“已通过”：无 `--platform` 时 exit 2；带 `host03` scope 时 exit 1 的 3 个 smoke 问题依旧（test-support 无 lib、client-kit Node 侧 react、merge-engine data 仅 staging 缺；真实 tarball 有 data、host19 已验）。registration 的 `reason` 现在写的是“built lib + complete platform scope”，与本次实际（lib 已建、缺 scope）一致；3 个 harness 问题应在 0.69 修掉或在 registration 里写明，不能把“registered cannot”当成“smoke 已验”。真实入口解析由 build-lib + audit + host19 from-dist 安装/启动覆盖；**P2-F**，不阻断 0.68。
- gate-76：`verify-health-admission` 无 corpus（user=0/platform=0），注册有效（owner、expiry 0.69.0，CI release lane 补语料）；不阻断。

## 3. P2 剩余（不构成代码级阻断；P2-A/P2-G 是 C5/发布前置）

- **P2-A**：`fetch(` 字面残留 1 处真实调用 `evolution-ui/src/panels/history/client/index.ts:96`（经 `requestJson`，非绕过）+ 2 注释 + 1 接口声明；DCR-05 追加段/04 §106 的“0 命中”需改措辞或一行改成 `createApprovalApi(fetch)`。
- **P2-B**：`05:107` 仍写“P0-3 仍是发布阻断 / peer 已回退 / 35→12”；`08:87`（G1.6）与 `08:178`（G7.5）仍为旧状态；`gate-50` 元数据（`guards.mjs:398-403`/`gate-manifest`）仍写“15 个生成物→3 个 UI 包”；`verify-platform-contract.mjs:8,35,63-64,407` 仍写 0.1.5/v33；`verify-declared-config.mjs:80-81` 仍写 0.1.5。DCR-05 已修事实，但 05/08 未同步。
- **P2-C**：`prepare-release` 在非 git overlay 打 `fatal: not a git repository`（`currentGitSha` 回退，staging manifest gitSha 空）；CI 有 git 无碍，仅记录。
- **P2-D**：04 §106 把 host18 与 host19 都称为“最终 dist”；实测 host18 的 client-kit 无 requestRaw（是 P1-4 后/P1-1 前的中间 dist），只有 host19 是最终功能 dist。需在 04 更正。
- **P2-E**：浏览器 `errors=[]/logs=[]` 无持久化原始输出（仅截图 + 04 记述）；复验只能确认 `web-ui.png` 页面加载（平台预览首屏）。建议把 `cdp-browser-check` 输出写 JSON 入 host-run 目录。
- **P2-F**：gate-05 带 `--platform` 的 3 个 smoke 问题（test-support 无 lib、client-kit Node 侧 react、merge-engine data 仅 staging 缺）未修；gate-05 只注册不能判；0.69 处理或明确豁免。
- **P2-G**：最终 dist 09:38 早于 09:42 README 修复/09:44 `seam.ts` 别名修复：dist 的 `evolution-platform` README:19 仍含 review-child、`evolution-ui` `.d.ts` 仍含 `KitConfigFormSnapshotLike`；host19 安装的 README 同样为旧文案。**C5 前必须重打包（并重测/重跑 host）**；这也是 P1-3 的条件 2。
- **P2-H**：`capability-tests.generated.ts` 等仍 **untracked**：`packages/evolution-core/tests/capability-tests.generated.ts`、`tests/preset-isolation.spec.ts`、`tests/skill-root-migration.spec.ts`、`src/{skill-root-migration,skill-snapshot,skill-store-contract}.ts`、`evolution-skill-discovery/src/migration-entry.ts`、`docs/.../platform-upgrade-0.3.0-rc.1/`。发布提交漏加即缺文件；必须 `git add` 后在提交上复跑 `guard-scripts`/`capability-tests`/`verify-test-lines`。
- **P2-I**：`absentHostServices` 仍为无调用生成函数（P2-3 遗留）；`settings.ts:20` 的 `unknown→Record` cast、`params.ts:350` 的 `Object.keys(entry?.user ?? {})`、`params.ts:387` “zero-import”注释、`migration.ts:53` “revision fence”注释（实际未传 expectedRevision）、`gen-client-seam.mjs:95-96` fallbacks 优先旧 lib 不比对 source——均未变，均为窄边界/注释/门禁健壮性。
- **P2-J**：`route-client.spec.ts` 未直接测 `requestRaw`（仅经 merge-ui 用例覆盖）；可补 401/403/非 JSON/2xx 直测，非阻断。

## 4. 复跑读数（本次独立实测）

| 检查 | 结果 |
|---|---|
| `vitest run evolution-merge-ui/tests evolution-client-kit/tests`（overlay，CI=1/FAMILY_TIER=full） | **22 files / 75 tests passed**，exit 0（09:57:05） |
| `verify-platform-contract packages --upstream <0.3> --strict`（mirror） | exit 0，0 recorded difference，170 citations，5 semantic assertions |
| 同上 CI 表单（平台根 + `packages/evolution`，overlay） | exit 0，0 recorded difference |
| `gen-client-seam --check` | OK — 5 generated client file(s) in sync |
| `gen-gate-manifest --check` | OK (100 gates, 92 table rows) |
| `gen-checks-fact --check` | carrier `586f7895`，facts=13，rows=81，in sync |
| `verify-check-registry --strict` | axes 8/8，mutation ledger 23/23 probe signatures |
| `verify-mutations --coverage` | recorded=56，unstamped=9，cannotDecide=0，redProven=47（behavior=35/freshness=12），exempt=44，exit 0 |
| `verify-exemptions packages` | mutationExempt 44 / cannotDecideRegistered 3，0 invalid，OK |
| `audit-release-tarballs dist` | OK — every packed tarball is publishable as packed |
| `verify-platform-ranges --manifest-dir .release-staging` | OK — 19 manifests，56 platform ranges == 0.3.0-rc.1，engines 0.3.0-rc.1 |
| `dist`/`.release-staging` 全 19 tgz `preset-isolation` | 0 命中；`evolution-core` `lib/index.js` 0 命中 |
| `pretag-gates6.json` | pass=76 fail=0 cannotDecide=2（registered=2，unregistered=0）；gate-05/76 cannot；gate-03 full suite pass 547,889ms；gate-18/50/01/09 pass |
| `host-run19` 安装 | 19 包 0.68.0，无 `src/`，client-kit 含 `requestRaw`，core 无 `preset-isolation`；`host.err` 0 行；`web-ui.png` 存在 |
| `host-run18` | from-dist、无 `preset-isolation`、**无 `requestRaw`**（中间 dist，非最终） |
| `smoke-built-entries --platform host03/...` | exit 1：test-support 无 lib、client-kit 缺 react、merge-engine staging 缺 data（真实 tarball 有 data） |
| `*Like`/别名/注释/`review-child` 源码扫描 | `StubLike`/`KitConfigFormSnapshotLike`/`CommandRuntimeLike` 0；`ProjectableSession`/`KitConfigFormSnapshot` 在；`tsconfig.base`/源码 README 无 review-child（仅测试名 + 历史 docs；**dist README 仍有**，见 P2-G） |

## 5. 未覆盖 / 不能声称

- 未重跑全量 family suite（`pretag-gates6` 的 gate-03 为最终树上的 full family vitest pass，547.9s；598/3898 计数是收敛前读数，未二次统计）；未跑 core/review 全量、未跑 `--only`、未跑 `build-lib`/`prepare-release`（dist 09:38 产物为只读核对）、未重跑 from-dist/浏览器/真实 host。
- 未独立重放 gate-05 的 `--platform` 修复（仅复现 exit 1 三问题）；未验证 `verify-tag-evidence`/`assemble-release-evidence` 的 C5 路径（当前无 v0.68.0 证据，按 DCR-06 预期失败）。
- 未审 04/05/07/08 全文，未逐行审 397 项 git 变更的其余部分；release lane 4/4 与 gate-16/27/45/46 中 gate-16 未单独重跑（gate-27/45/46 已独立复跑）。
- 真实模型/PTC：04 §105 明示本环境无 provider 凭据，只有 mock 证据；本轮未新增真实 PTC 证据。若发布门要求“PTC review 真机”，这仍是发布级验证边界（需带凭据环境补跑或用户明确接受），不是本轮代码 P1。
- registry fresh 安装/发布后验收未做（发布后）。

## 6. 最终判定

- **是否仍有 P0/P1 代码级阻断：否。** P0=0，P1（代码级）=0；P1-1/P1-2/P1-4 关闭，P1-5 关闭为代码级，P1-3 重分类为 C5 发布门。
- **P1-3**：接受 DCR-06 的 tag 时 C5 时序；现在不判代码 P1，也**不判已关闭**；C5 后必须复核（含最终 dist 重打包/重测，见 §2.1 条件 2）。
- **gate-05**：registered cannot 成立且注册有效、仅在 local/pre-tag、不在 CI release lane；不阻断 0.68；3 个 smoke harness 问题与“registered 不等于已验”记 P2-F（0.69 债）。
- **P2 剩余**：不构成代码级阻断；但 **P2-G（最终 dist 重打包/重测）与 P2-H（untracked 文件提交）是 C5/发布前置**，P2-A 是字面验收/措辞项，其余可延后。
- **发布口径**：代码级 PASS；**整体仍 HOLD**，直到 C5 三件套在最终 dist/最终代码树上生成并经 `verify-tag-evidence`/`assemble-release-evidence`/bind 复算通过，且真实模型/PTC 边界得到补跑或用户明确接受。本轮不签“可发布”。
