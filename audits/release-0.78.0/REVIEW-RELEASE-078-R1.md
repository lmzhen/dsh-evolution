# REVIEW-RELEASE-078：Evolution 1.0 / 0.78.0 发布独立复核

- 复核时间：2026-12-25 09:38（Asia/Shanghai）；复核对象为**未提交工作树**（HEAD `1c1341825`，`evolution-1.0`，无 `v0.78.0` tag）。
- 复核方式：只读审查。读取了完整 `git diff`、打包物（流式读 tar，不落盘）、rc5 tag 源码、`rc5-audit` 日志与候选 home；未修改仓库、未启动/重启宿主、未执行发布、未运行测试套件。唯一写入是本报告。
- 状态说明：lead 正在并行整理 `audits/0.78.0/`；以下结论基于 09:38 快照。写入本报告前复核过：文档修改时间仍停留在 08:54–08:55，`audits/0.78.0` 仍为 untracked 且只有 `evidence/`（无 release 记录），npm 三包 `latest` 仍为 `0.77.0`。
- 复核口径：P0=会造成数据丢失/安全/必然发布失败；P1=发布前必须修复或必须作出显式决策（含不实证据/文档、迁移风险、关键验证缺口）；P2=不阻断但应在本批或紧随其后修正。

## 0. 结论

**NO-GO（当前工作树不能直接 commit/tag/发布）；P0=0，P1=4，P2=4。** 平台线/版本/包清单/构建物/门禁本身一致且通过，**0.78.0 在 rc5 上应能解除拒绝**；阻断点在发布通道决策、干净安装证据、以及会随 tag 一起发布的文档/证据不实或过期。完成 §6 条件后 **GO**。

一句话判断：**代码与打包物可发；发布执行与对外表述尚不可发。**

## 1. 已独立核验通过的正面事实

### 1.1 版本与平台线声明一致（0.78.0 / DSH 0.3.0-rc.5）

| 声明点 | 值 | 证据 |
|---|---|---|
| root 版本 | 0.78.0 | `package.json:3` |
| leaf/all/host 版本 | 0.78.0（三包） | `packages/evolution/package.json:4`、`packages/evolution-all/package.json:4`、`packages/evolution-host/package.json:4` |
| leaf/all/host `engines.dsh` | 全部精确 `0.3.0-rc.5` | `packages/evolution/package.json:107`、`packages/evolution-all/package.json:40`、`packages/evolution-host/package.json:40` |
| `platform-line.json` | version=floor=cohort=`0.3.0-rc.5`，previousAnchor=`0.3.0-rc.4`，contract=1 | `platform-line.json:3-8` |
| `RELEASE_VERSION` / 客户端 `FAMILY_VERSION` / 契约测试 | 均 0.78.0 | `packages/scripts/_lib/release-common.mjs:23`、`packages/evolution/src/client/workbench/settings/install-scope.ts:1`、`packages/evolution/tests/client/contract.test.ts:16` |
| `gen-registry.json` familyVersion | 0.78.0 | `packages/scripts/gen-registry.json:4`（G03 PASS） |
| expiry registry | target=0.78.0；migrator expires=0.79.0 | `packages/scripts/expiry-registry.json:3-4,10-11`（G04 PASS） |
| contract G05 常量 | `PLATFORM_VERSION='0.3.0-rc.5'` | `packages/scripts/verify-platform-contract.mjs:53`；anchors 仍 12 项，版本与 `platform-line`、三包 manifest 双向校验（`:234,254-275`） |
| release.yml 平台/版本来源 | 平台读 `platform-line.json` 并 checkout `dsh-v<platform>`；版本读 tag 名 | `.github/workflows/release.yml:41-52,106-107` |
| freeze ledger | version=0.78.0，仅 `scope.version` 与 `install-scope.ts` 哈希变化 | `packages/scripts/freeze/ledgers.json:1`；`audits/0.78.0/evidence/freeze-check.json` |
| 文档当前平台声明 | README/入门/功能/配置/工具/包 README 的平台行已改到 rc5（但见 P1/P2） | 见 §3 |

**历史引用保留正确**：`docs/developer/release-runbook.md:3-15` 的 0.77.0/rc.4 发布记录、`audits/0.77.0/`、`platform-line.json:9` 的 `previousAnchor`、`docs/features.md:290` / `packages/evolution/README.md:25` 的 0.77.0 历史限制引用均属历史事实，**不应**批量替换为 rc5/0.78。packed runtime 内仅有的 2 处 `0.77.0` 也在 README 历史行（`packages/evolution/README.md:25`），不是清单残留。

### 1.2 打包物已独立核对：三包均可解除 rc5 拒绝

对 `D:\dsh\_lab\rc5-source\packages\evolution\dist` 的三个 tarball 流式提取 `package/package.json` 并用 `Get-FileHash` 对照 `manifest.json`：

| 包 | 字节 | SHA-256（与 manifest 一致） | 打包后 engines.dsh | 依赖 |
|---|---:|---|---|---|
| `@lmzhen/dsh-evolution` | 837,738 | `79e68513…77a98` | `0.3.0-rc.5` | atomic-write/error=`0.3.0-rc.5`，schemastery=`^3.20.1`，无 workspace 协议 |
| `@lmzhen/dsh-evolution-all` | 5,186 | `284ada3a…a8b9` | `0.3.0-rc.5` | leaf 精确 `0.78.0` |
| `@lmzhen/dsh-evolution-host` | 3,999 | `68969b85…bbb4` | `0.3.0-rc.5` | leaf 精确 `0.78.0` |

- 三包 packed manifest 无 `0.3.0-rc.4`、无 `workspace:`；`packages/evolution/lib/client.js` 中 `FAMILY_VERSION` 为 `0.78.0`。
- rc5 的准入实现只认 `engines.dsh`（`D:\dsh\_lab\rc5-source\packages\boot\app-boot\src\plugin-compatibility.ts:51-60,77-80`：`engines.dsh` 存在时 peerDependencies 被忽略，`semver.satisfies(..., {includePrerelease:true})`）。因此 all/host/leaf 均声明精确 rc.5 后，**rc5 的安装门禁会接受**；与 0.77.0 被拒是同一原因的镜像结果。
- 我以 rc5 树的 semver 7.8.5 + `{includePrerelease:true}` 实测：`0.3.0-rc.5` 仅匹配 rc.5；`^0.3.0-rc.5` 会同时匹配 `0.3.0-rc.6` 与 `0.3.0` 正式版；`^0.3.0-rc.4` 会匹配 rc.4/rc.5/rc.6/0.3.0/0.4.0-rc.1。这是 §4 精确 pin 说明的依据。
- `rc5` 所需依赖版本在 registry 存在（只读 `npm view` 确认：`dsh-atomic-write@0.3.0-rc.5`、`dsh-error@0.3.0-rc.5`、`schemastery@3.20.1`）。

**边界**：以上是静态/打包物证明。0.78.0 **尚未**在 rc5 上完成一次干净、无豁免的安装/启动验收（见 P1-4），所以“解除拒绝”尚待 clean install / registry fresh install 的运行期确认。

### 1.3 rc4→rc5 兼容面：无业务源码需要改

我在 `D:\dsh\_lab\rc5-source`（HEAD=`42235f1263a2e7bd2e07617d27f498dcbb77a261`，tag `dsh-v0.3.0-rc.5`）独立执行 `git diff dsh-v0.3.0-rc.4..dsh-v0.3.0-rc.5`：

- 共 472 文件、+749/−530；其中 **450 个 package.json** 的变更行只有 `0.3.0-rc.4 → 0.3.0-rc.5`（无非版本行变更），其余 **22 个**文件为：
  - `packages/shell/tool-pwsh`（README×3、`src/index.ts`、2 个测试）
  - `packages/client/ui-tool`（README×3、`terminal-card-model.ts`、`bash-sample.tsx`、测试）
  - `packages/experimental/webworker-runtime`（fixtures/测试/README）
  - `apps/web/tests/preview-boot.e2e.ts`、新增 `snapshots/session/pwsh-omitted-description/*`
- 插件消费的 12 个 G05 anchor 包（atomic-write、app-boot、client-modules、skill、tool-registry-native、user-questions + 6 个 client inject 包）在 rc5 均只有 package.json 版本行变化（G05 live `checks=12` 通过，`audits/0.78.0/evidence/gates-G01-G08.json:408`）。
- `tool-pwsh` 的真实行为变化：执行层允许省略 `description`（模型 schema 仍通过 `required:['description','command']` 声明）、前景超时后回传 `[still running after …; moved to background job …]`；`ui-tool` 对 `bash`/`pwsh` 的 promoted 结果不推断退出码，改用通用/可展开正文。
- 家族代码全树 `git grep -i 'pwsh|ui-tool|terminal-card|still running after|moved to background'` 在 `packages/evolution/src`、tests、docs **0 命中**；家族 `dsh.client.inject` 也不含 `ui-tool`/`tool-pwsh`。家族 `platform/tool-events.ts:180-245` 的 normalizer 只看通用 `tool/call`/`tool/result` 名称、callId、文本；`tool-evidence.ts:240-248` 对非家族工具仅做 support-read 观察。故 `tool-pwsh`/`ui-tool` 对家族工具与工作台**无直接依赖**；残余边界是“超时转后台的 pwsh 结果文本进入 support-read 观察”未有 rc5 专门回归，风险低（见 §5）。
- 结论：**未发现需改的源码/测试/契约/anchor/CI 兼容缺口**；当前 diff 只改版本/平台声明、测试名/注释与契约常量，与“无业务代码改动”相符。

### 1.4 构建、测试、门禁、freeze、候选验收证据

- **构建**：`audits/0.78.0/evidence/build.log` 显示在 rc5 tag 源码 overlay（`D:\dsh\_lab\rc5-source\packages\evolution`）执行 `gen → tsc -b → tsdown → build-client` 成功，生成 `version 0.78.0`、client body 832,942 B，最终 `build-lib: OK`。
- **打包**：`audits/0.78.0/evidence/pack.log` 与 `manifest.json` 显示 3 包 0.78.0；我独立核对了大小、hash、engines、依赖。
- **测试**：`D:\dsh\_lab\rc5-audit\rc5-tests.log:629-634`：626 tests / 625 pass / **1 skipped** / 0 fail；skip 为 WP0 rc5 source anchor（`:89`，见 P2-2）。
- **G01–G08（最新完整重跑，非此前 CANNOT-DECIDE 中间态）**：`audits/0.78.0/evidence/gates-G01-G08.log:2-16`，**8/8 PASS**，exit 0：
  - G01 PASS（0 violations，1 pending：overlay 无 docs；我另核 docs 13 文件 / 1,628 非空行，远低于 80/10,000 预算）；tests 23,398 行、626 declared；scripts 7,404/8,000；src.total=44,288（`gates-G01-G08.json:122-128` 及各 buckets）。
  - G02/G03/G04 PASS。
  - G05 PASS：`platform-source`、**12 live checks**、expected=`0.3.0-rc.5`、rows 12/8、client envelope=true（log:7；json:408）。
  - G06 PASS：259 implemented / 6 equivalent / 95 deleted / 0 pending（json:448）。
  - G07 PASS：25/25 anchors killed（json:552；log:9）。
  - G08 PASS：3/3 tarballs，files 329/13/13，rows all=12/host=8（json:783；log:10）。
  - 该次 `run-gates --only G01..G08` 的 `tests`/`doc-links` steps 为 SKIPPED；doc-links 未被 tag CI 执行，因此文档断链/过期不会被本门禁发现（与 P1-2/P2-1 相关）。
- **freeze / assets**：`freeze-check.json` 130 checked、changed/missing/approved 全空；`assets-check.json` 31 checked、changed/missing/extra 全空、11 个按设计 retired。与 `freeze-rebaseline.json` 的“changed 仅 install-scope.ts”一致。
- **freeze compact 与预算**：`packages/scripts/freeze/ledgers.json` 前后均为 1 行无换行、31,092 B；语义 diff 仅 `scope.version`（0.77.0→0.78.0）和 `packages/evolution/src/client/workbench/settings/install-scope.ts` 的 sha256；130 文件/31 assets/允许清单/retired 清单未变。G01 scripts 7,404/8,000 未被撑破。**不要重跑** `D:\dsh\_lab\rc5-audit\update-freeze-ledger.mjs`：它用 `JSON.stringify(ledgers, null, 2)+'\n'`，会把单行账本展开成多行（可能吃掉 scripts 行预算）；当前文件并非该脚本的 pretty 输出（应是事后压缩过）。
- **候选验收**：`audits/0.78.0/evidence/candidate-web/acceptance.log:43-45`：29/29 PASS、0 console error、57 API 请求、longtask `[54,95,89,93,98]` max=98ms；候选安装目录内 `package.json`/`lib/client.js`/`lib/index.js`/`README.md` 字节哈希与 runtime tarball 对应条目一致，说明 29/29 确实跑了 0.78.0 的包代码。**但安装图不干净，且 host 未验收**，见 P1-4。
- **CI 未发生**：无 `v0.78.0` tag、无 GitHub Actions run；registry 未发布。CI Linux/Node 26.13.1 全量测试+G01–G08+freeze+pack、OIDC publish、provenance 均属发布时/发布后待证。

## 2. Issue 37 与“精确 pin vs semver range”

**判断：项目采用“验证 cohort 精确 union”而非 caret，是自洽且可辩护的策略；0.78.0 精确 rc.5 能解除 rc5 拒绝，但它不满足 Issue 期望的 `^` 形式，回复必须明说，不能含糊或过度声称。**

事实与理由：

1. Issue #37（OPEN，0 comments）正文要求“a SemVer range with the supported version as its lower bound … `^0.3.0-rc.4` if both … or `^0.3.0-rc.5` if support starts at rc.5”，并要三包一致、明确拒绝 exemption。它的功能诉求是“rc5 能装”，表述上误以为必须范围。
2. DSH 的 rc5 实现是 `semver.satisfies(runtime, engines.dsh, {includePrerelease:true})`，精确 `0.3.0-rc.5` 本身就是合法 range，并且 rc5 会接受；拒绝 0.77.0 只是因为精确 rc.4 不等于 rc.5。
3. 若改成 `^0.3.0-rc.5`，在 DSH 同一 `includePrerelease:true` 下会放行未验证的 rc.6 与 0.3.0 正式版（实测），违背项目 `platform-line.json` “只声明已验证 release”的单一来源策略；若同时支持 rc.4+rc.5，还须做双线构建/clean-install/row 存活，不是改一个字符串。因此**不采纳 range 不等于没处理 issue**；但 issue 作者有合理预期，需要透明解释。
4. 0.78.0 是 rc5 单线：rc4 上会拒绝；未来 rc.6/0.3.0 final 也会拒绝，直到新版本显式声明。这是接受边界，不应在回复里说成“向前兼容”。

**GO 后 Issue 37 回复应包含**：

- 0.78.0 已发布（填真实 npm 版本/日期/run 链接）；`@lmzhen/dsh-evolution`、`-all`、`-host` 三包均声明 `engines.dsh: "0.3.0-rc.5"`，`all` 的 leaf 依赖精确 `0.78.0`；**无需 `allow-version` 豁免**，旧的 0.77 精确豁免不会被继承。
- 对“range”请求的直接答复：项目只声明经过验证的精确 cohort；DSH 以 `includePrerelease:true` 匹配，caret 会放行未验证的 rc.6/final，所以 0.78.0 仍用精确 rc.5；0.77.0 保留给 rc.4，0.78.0 是 rc.5-only；rc.6/final 出现后会另行发版。
- 已做验证（只写实际完成的）：rc4→rc5 上游 diff（472 文件；450 个 package.json 仅版本行；22 个非清单文件）；插件消费的平台面（12 anchors）无代码变化；rc5 源码树重建、626 tests（625 pass/1 skip/0 fail）、G01–G08 8/8、候选 rc5 宿主 29/29；发布后 registry fresh install all/host 结果（**发布验收完成后**填实测行数/版本/日志）。
- 建议请 reporter 在 rc5 Desktop 上实测 0.78.0 并回报；说明本项目 Web/CLI rc5 验证范围、桌面安装器按现有口径 waived/未专门验证。

**避免**：不要说“支持 rc4+rc5”“采用 semver range”“桌面端已验证”“设置页/记忆/技能工具/真实模型在 rc5 全链路已验证”“rc5 没有上游变更”“已发布”除非确实完成并附证据；不要把候选 29/29 说成干净安装。

## 3. 发现（P0/P1/P2）

### P0（0）

未发现会造成必然发布失败、数据丢失或安全问题的 P0。三包清单/engines/打包物正确，G01–G08 最新完整运行全绿，freeze/资产/候选代码证据成立。

### P1-1（阻断文档/证据真实性）公共文档在工作树尚未发布时写成“已发布/已验收”，并复用旧版 registry 证据

证据（均为当前工作树）：

- `docs/README.md:27`：“当前发布版为 0.78.0（2026-12-25…）”；`docs/README.md:60` 称“npm 当前发布版为 … 0.78.0；fresh registry profile 安装验证（0.71.1 已由 r19 … PASS）”。
- `docs/getting-started.md:49`：“0.78.0 的 rc.5 真实宿主启动、界面加载、registry 安装与设置界面按 0.78.0 发布验收记录验证，见 … `audits/0.78.0/`”。
- `docs/getting-started.md:53`：“npm 当前发布版为 0.78.0 … fresh registry profile 的安装验证（G09）已由 r19 全新 registry home 真机重验 PASS（all 12/1、host 8/0…真实 Edge 设置界面…）”。这是 **0.71.1 时代 r19 的旧证据**，不是 0.78.0。
- `docs/features.md:3`：“1.0 已在 DSH 0.3.0-rc.5 上发布（当前 0.78.0）”；`:368`“已在 DSH 0.3.0-rc.5 隔离宿主的 Chrome 真机验收（0.72.2–0.78.0；0.78.0 见 `audits/0.78.0/`）”。0.72.2–0.77.0 是 rc.4 线，不是 rc5；候选 29/29 只覆盖改动预览/技能详情导航，不覆盖设置页/configForms 实写。
- `docs/developer/development.md:3` 把 `audits/0.78.0/` 当发布状态/证据；`packages/evolution*/README.md:5` 指向 release-runbook 的发布记录。
- 快照事实：`git tag -l v0.78.0` 为空；npm 三包 `latest=0.77.0`；`audits/0.78.0/` 为 untracked 且只有 `evidence/`，没有 `RELEASE-EVIDENCE.md`；`docs/developer/release-runbook.md` 顶部仍是 0.77.0 记录（`:3`）。
- 候选证据边界：`rc5-candidate-acceptance.log` 的 29 项全部是改动预览/技能详情相关，不含 settings/configForms、registry 安装或真实模型工具链。

影响：若按当前树打 tag，GitHub tag 树会公开“0.78.0 已发布 / registry 已验收 / 设置页已验证”的不实陈述；r19 旧证据被写成 0.78 的 G09 证据，独立审计可据此判证据造假/误导用户。

修复：发布前二选一——(a) 把这些句子改为“候选/待发布”，0.78 发布记录、registry fresh 结果、audits/0.78.0 完整证据放到 **post-tag 文档/证据提交**（与 0.77 的 `2a64b7fd6` 做法一致）；或 (b) 确实完成发布与 registry 验收后再回填，但不得让 tag 树携带未发生的结果。`audits/0.78.0/` 若要在 tag 中引用，必须纳入提交；否则 tag 内链接失效。

### P1-2（阻断运维/文档一致性）发布 Runbook 与“当前验收台账”仍停在 0.73/0.71.1/rc.4

证据：

- `docs/developer/release-runbook.md:3` 首节是“0.77.0 正式发布结果”，没有 0.78.0 节；`:96` 甚至写“本页是 0.71.1 的发布记录与后续 Runbook”。
- 同一文件的操作指令仍为旧版：`:102`“全量测试通过（当前 510/510）”；`:114` `prepare-release … --version 0.73.0`；`:117-121` 产物写三个 `0.73.0` tarball；`:136`“创建并 push 不可移动 tag `v0.71.1`”。仅 `:110` 的 overlay 行改成了 rc.5。
- `docs/developer/verification.md:3` 明说“最后更新 2026-12-21（0.73.0 发布后）”；`:7`“当前版本：0.73.0 已发布”；但 `docs/README.md:27` 仍把 verification.md 列为“证据与口径”依据。
- `docs/getting-started.md:27` 构建步骤仍写“# 1) 准备干净 rc.4 overlay”；`:151`“1.0 已在隔离 rc.4 宿主做过真实界面验收”。

影响：发布执行者按 runbook 会打包/打错版本与 tag；用户按入门文档会准备 rc.4 overlay；验收台账给出过期的当前版本与测试数字。`run-gates --only G01..G08` 不执行 doc-links/文档检查，CI 不会拦住。

修复：在 tag 前把 runbook 的构建/打包/tag 指令更新到 0.78.0，并在发布后补 0.78.0 发布结果；verification.md 要么更新到 0.78.0/rc5 实际结果，要么明确标为“0.73 历史台账”并从当前依据中移除；getting-started 的 rc.4 overlay/宿主句子更新为 rc.5（历史验收叙述可保留在历史章节并标明版本）。

### P1-3（发布前必须决策）npm 通道错位：0.78.0 稳定版默认发 `latest`，但 DSH rc5 仍是 `next`、rc4 仍是 `latest`

证据：

- `.github/workflows/release.yml:181`：`npm publish "$DIST/$tarball" --provenance --access public --registry …`，**没有 `--tag`**。0.78.0 是非 prerelease 版本，按 npm 默认会更新 `latest`（`publishConfig` 未设 tag）。
- 复核时只读查询 npm：`@deepseek-ai/dsh` 的 `dist-tags = {alpha:0.4.0-alpha.1, latest:0.3.0-rc.4, next:0.3.0-rc.5}`；三包 `@lmzhen/dsh-evolution*` 的 `latest=0.77.0`（`next` 仍是 `0.1.0-rc.3`/`0.43.2-rc.1` 旧值）。
- `docs/getting-started.md:24` 明确写“当前发布版见 npm … latest；直接安装用 `dsh plugin … add @lmzhen/dsh-evolution-all`”，**没有**“rc.4 用户请固定 0.77.0”的提示；全仓 docs 也没有 rc4 pin 指引。
- 0.78.0 的 `engines.dsh` 仅 rc.5（§1.1）。因此发布后，仍在 DSH stable rc4 的用户不固定版本安装会拿到 0.78.0 并被 rc5 门禁拒绝；现有 rc4 profile 若走插件更新/重新解析也可能遇到拒绝。
- 回滚：npm 不可 unpublish；若先发 latest 再发现问题，只能经 OIDC 改 dist-tag 回 0.77.0（需临时 workflow/审批）或发 0.78.1；现有文件没有回滚步骤。

影响：把“平台 next 的适配版”推成“插件 latest”，对仍在平台 latest(rc4) 的用户是默认安装回归；而 Issue 37 的 reporter 在 rc5(Desktop)，两种 tag 方案都能满足他，但需要明确说明安装 spec。

修复（二选一，显式记录决策）：

- **A. 保持 latest=0.78.0**（默认行为）：在 README/getting-started/release notes 加粗“DSH 0.3.0-rc.4 用户固定 `@0.77.0`；0.78.0 仅支持 rc.5”，并写明回滚（dist-tag 恢复 0.77.0 或 0.78.1）；Issue 回复同样说明。接受 rc4 未固定安装会被拒的取舍。
- **B. 发到 `next`，latest 留 0.77.0**：release.yml 增加 `--tag next`（或按平台线/预发策略选 tag），发布后校验 `next=0.78.0`、`latest=0.77.0`；rc5 用户按精确 `@0.78.0`/`@next` 安装；待 DSH rc5 变 latest 后再 promote。注意现有 `next` 是历史脏值，需一并钉正并在文档写明。
- 无论哪种，发布后都要按 `dist-tags`（不只 versions）验收，并记录在 0.78 发布证据中。

### P1-4（阻断“干净安装/无豁免”证据）候选验收跑在 0.76/rc4 克隆 profile + 手换 0.78 目录上；all 独立安装失败；host 候选未验收

证据链：

1. 独立安装 all tarball 失败：`D:\dsh\_lab\rc5-audit\cand-all-install.log:3,7,13`（归档副本 `audits/0.78.0/evidence/candidate-extract-note.log`）：`ERR_PNPM_NO_MATCHING_VERSION … @lmzhen/dsh-evolution@0.78.0`，registry latest 仍 0.77.0；`home-cand-078-all/profiles/web/package.json` 为空依赖。因发布前 leaf 未上 registry，这本身可解释，但说明**没有完成 all tarball 的干净安装**。
2. 候选验收用的 `home-cand-078-web` 不是干净 home：
   - `home-cand-078-web/profiles/web/package.json:5` 只声明 `@lmzhen/dsh-evolution-all: 0.78.0`，顶层 installed leaf/all 也确为 0.78.0；且我核对 installed 的 `package.json`/`lib/client.js`/`lib/index.js`/`README.md` 与 runtime tarball 字节哈希完全一致——**29/29 确实跑了 0.78.0 的客户端/运行时代码**。
   - 但 `home-cand-078-web/profiles/web/pnpm-lock.yaml:12-13` 的 importer 仍是 `specifier: ^0.76.0` / `version: 0.76.0`；`:20,26,58,62` 仍是 `dsh-atomic-write@0.3.0-rc.4` / `dsh-error@0.3.0-rc.4`；`:34,69` 仍是 `@lmzhen/dsh-evolution-all@0.76.0`。
   - `home-cand-078-web/profiles/web/node_modules/.modules.yaml:13,16` 记的是 0.76.0 包；`:45` `prunedAt: Wed, 23 Dec 2026 …`；`:53` `virtualStoreDir` 指向 `D:\dsh\_lab\audit3\web-registry-0691\profiles\web\node_modules\.pnpm`（另一个旧 home）。
   - 实际 profile 内 `node_modules/@deepseek-ai/dsh-atomic-write/package.json:4` 与 `dsh-error/package.json:4` 均为 `0.3.0-rc.4`；而打包后的 leaf 声明的是 `0.3.0-rc.5`。也就是说候选验收里 leaf 的本地平台依赖解析到 rc.4 副本，**从未经过 0.78.0 清单声明的 rc.5 依赖安装图**（无论宿主解析是否覆盖，安装图本身未被验证）。
   - `.plugin-manager/logs` 有 12/23 旧记录、`sessions/...` 有 12/15 旧会话，进一步说明 profile 是旧 home 克隆后于 09:19 手动替换 `@lmzhen` 目录。
3. `host` 包候选：没有 0.78.0 host 的 rc5 安装/启动/8 行证据；`home-cand-078-all` 安装失败，候选目录只有 all 形态。0.78.0 host 仅由 G05/G08 静态验证（patch 7 行+runtime=8、bare root=0）。
4. 因此：`acceptance.log:43-45` 的 29/29、0 console、longtask 98ms 是**有效的候选代码/UI 验收**，但不能被表述为“rc5 上无豁免干净安装通过/all 12 行从 tarball 装载通过/设置页通过”。文档目前恰好这样暗示（P1-1）。

修复（发布前）：在 rc5 CLI + 全新隔离 `DSH_HOME` 用本地 tarball 做真正的 clean install：
- 对 all：先装 leaf 0.78.0 tarball（或以 `pnpm-workspace.yaml` override 将 `@lmzhen/dsh-evolution` 指向 runtime tarball），再装 all tarball；断言 profile deps 仅 all 0.78.0、installed leaf/all=0.78.0、`@deepseek-ai/dsh-atomic-write`/`dsh-error` 实际解析到 `0.3.0-rc.5`、`--dump-config` 12 行、无任何 `allow-version`/兼容豁免；启动 rc5 宿主并做 12 行 active 与 29/29（或至少 UI smoke）。
- 对 host：独立 fresh home 装 host 0.78.0，断言 8 行（无 UI/无模型工具）、启动无禁用行。
- 若确实只能等发布后做 registry 验收，则必须在发布记录/Issue 回复里明确“候选验收是旧 profile 手换包的代码验收，不是 clean install”，并将 registry fresh install 定为发布后强制门槛与回滚触发条件；不要使用“无豁免安装已验证”。

### P2-1（文档/元数据残留）当前文档统计、G05/G07 数量、锚点与源码注释仍指向旧事实

- `docs/features.md:12` 的链接指向 `#预设工具可见性与原生过滤dsh-030-rc4`，而目标 `docs/tools.md:11` 标题已改为 `0.3.0-rc.5`（正确锚点应为 `…dsh-030-rc5`）；`run-gates` 的 doc-links 在本次与 tag CI 都未执行。
- `docs/developer/architecture.md:73` 写“当前 src.total 40,273、tests.lines 19,813、scripts.lines 7,977/8,000”，G01 实际为 src.total 44,288、tests 23,398、scripts 7,404/8,000；`:75` 写 G05“11 个源码锚点”、G07“24”，实际 G05 `checks=12`、G07 25/25。
- `packages/scripts/README.md:142` 写“G07 29 invariant anchors”，实际 25；`packages/scripts/gates.json:88-89` 写 G06 `264+6+90`（实际 259+6+95）；`:100` 写 G07 24；`:114` G08、`:126` G09、`:137-139` G10 仍写 `0.71.1`。这些是描述性文字（运行时以实际计数/版本为准），但会误导后续审计。
- 源码注释仍有 **25 处 `0.3.0-rc.4`、分布于 9 个文件**（`packages/evolution/src/platform/skill-provider.ts:3,39` 等 12 处、`confirm.ts:11,55,72` 等 5 处、`home-paths.ts:3`、`rows/row-kit.ts:143,151`、`rows/memory.ts:192`、`rows/skill-authoring.ts:202`、`rows/skill-search.ts:93`、`client/core/transport.ts:16`、`client/platform/context.ts:29`）；其中不少随 `lib/types`/bundle 进入 runtime tarball（流式检索 28 处，均为注释/类型说明）。这些结构在 rc5 确实未变，但“当前平台线 rc5”的包内仍称“rc.4 shape”会误导排障，建议至少改为“rc.4 引入，rc.5 未变”或更新为 rc.5。
- `packages/evolution-all/README.md:15`、`packages/evolution-host/README.md:16` 写“平台 `@deepseek-ai/dsh-*` peer”，但三包 manifest **没有 peerDependencies**；rc5 判定也是 `engines.dsh` 独占决定。建议改为“平台要求（engines.dsh）”，避免与 Issue 的 peer/range 讨论混淆。
- 文档 `getting-started.md:135` / `features.md:368` 的“0.72.2–0.78.0 rc5 验收”范围应拆清（0.72.2–0.77.0 是 rc4，0.78.0 是 rc5 候选）。

### P2-2（测试证据完整性）626 tests 的唯一 skip 恰好是 rc5 platform-source anchor 测试

- `D:\dsh\_lab\rc5-audit\rc5-tests.log:89`：`﹣ WP0 fixtures match the real DSH 0.3.0-rc.5 platform source anchors … # real platform source unavailable; set DSH_EVOLUTION_PLATFORM_SOURCE=<upstream packages>`；`:629-634` 626/625/0/1。
- 原因是该测试使用 `platformSkipReason('source')`（`packages/evolution/tests/contracts/platform-source-contract.test.ts:7-9`；`tests/_support/platform-contract.ts:46-54` 只在环境变量或本机 lab 历史路径找到源时才跑）。本次 overlay 在 `D:\dsh\_lab\rc5-source`，但未设 `DSH_EVOLUTION_PLATFORM_SOURCE=D:\dsh\_lab\rc5-source\packages`；`release.yml:109-111` 的 CI 测试步骤同样未设该 env。
- 我按其断言对 rc5 源树做了只读静态核对：`FinishReasonMap`、`TokenUsage`、`ToolFailure`、`SubagentStopReasonMap`、`agent/inbox/*`、`config-form-types.mutate` 全部成立，预计补 env 后通过；G05 live 12 anchors 也独立通过。但严格口径下“626 tests”不是 626 全跑：**625 pass + 1 个与本次升级最相关的契约测试 skipped**。
- 建议发布前用 env 单跑/全跑一次使 `skipped=0`，并在 release.yml 的 unit test 步骤加 `DSH_EVOLUTION_PLATFORM_SOURCE: ${{ github.workspace }}/upstream/packages`（或明确记录该 skip 与 G05 的替代覆盖）。不阻断，但不要写成“全量全过/0 skip”。

### P2-3（承诺边界）migrator 续期到 0.79.0 是新增一版的显式债务

- `packages/scripts/expiry-registry.json:3-4` 说明 0.78.0 零 waiver、migrator 可用至 0.79.0（续期）；`:10-11` reason/expires=`0.79.0`；`:13`（原文件 note）称 renewal 是 0.78.0 的显式债务。
- 0.78.0 无迁移代码改动；G04 PASS（1 条 migrator、零 waiver），expires=0.79.0 > current 0.78.0 并触发 next-minor 提醒。不是缺陷，但发布说明/Issue 回复不要把它说成“无承诺变化”；这是把离线迁移器的可用窗口又延长了一个 minor，退役仍需单独数据兼容决策。

### P2-4（证据质量/可复现性）候选 host 版本/启动告警未在日志留痕；29/29 的覆盖范围需明确

- `D:\dsh\_lab\rc5-audit\host-cand-078.log` 仅一行 token URL，没有版本号/启动 warning/error 记录；`rc5-candidate-acceptance.log` 也不打印宿主机版本。候选宿主为 rc5 依赖运行记录（`D:\dsh\_lab\dsh-compat-rc5\inst` 的 `--version`=0.3.0-rc.5）与 dump/时序，不是日志自证。
- 29/29 聚焦改动预览与技能详情；不含 settings/configForms、真实模型对话、memory/skill_manage/skill_search 工具调用、PTC、审批/合并/迁移、桌面端。对外只应声称“改动预览 29 项 + 候选工作台加载通过”，不要扩写为“rc5 全功能验收”。
- 建议归档：启动命令/`--version`/完整 host stdout+stderr（含 warnings）、`pluginInventory/list` 的 active 行、候选安装步骤；发布后对 registry 新装再跑一遍并在记录中区分“候选代码验收”与“registry fresh 验收”。

## 4. 未验证项 / 发布前检查清单（GO 条件）

**当前未验证（不可写成已通过）**：

1. 无 `v0.78.0` commit/tag；无 CI run：Linux/Node 26.13.1 全量测试、G01–G08（含 G05 live / G07 / G08）、freeze/assets、pack、OIDC provenance publish 均未发生。
2. 三包未发布；无 `npm view` 0.78.0、无 provenance/attestations、无 `dist-tags` 验证；`publish-order` 实际结果未验证。
3. 0.78.0 **干净安装**：all/host 在全新 rc5 home、无豁免、真实解析 `dsh-atomic-write@0.3.0-rc.5`/`dsh-error@0.3.0-rc.5`、all 12 行/host 8 行——未做（候选 profile 是旧 0.76/rc4 克隆 + 手换包，见 P1-4）。
4. Registry fresh install 与 registry 新装 Web 真机：未做（0.77 的 r19 是 0.71.1 旧证据）。
5. WP0 rc5 platform-source 测试被 skip（P2-2），只做了静态断言核对。
6. rc5 **Desktop**（Issue 报告者的实际宿主）未验收；本项目按 DCR-G6-1 对桌面端 waived；Web/CLI 候选通过不等于桌面安装器/桌面宿主通过。
7. 真实模型/工具链在 rc5：memory / skill_manage / skill_search / skill 加载 / PTC / review-aux / 合并 / 迁移 / 审批 未在 rc5 真机全链路跑；候选仅 UI 改动预览 29 项。
8. 设置页/configForms 实写、locale 切换、8 视图全量在 rc5 的 0.78.0 包上未重跑（0.72.2–0.77.0 的旧验收属 rc4）。
9. 发布后回滚演练（dist-tag 恢复/固定 0.77.0）未准备/未验证。

**GO 前必须完成（按顺序）**：

1. **决策并落盘发布通道**（P1-3）：`latest=0.78.0` 还是 `next=0.78.0`；同步 release.yml（若 next）、README/入门/runbook、Issue 回复与回滚步骤；若 latest，显式写“rc4 用户固定 `@0.77.0`”。
2. **修正文档与证据表述**（P1-1/P1-2）：tag 树不要含“0.78 已发布/registry 已验收/r19 当 0.78 证据”；runbook 的 0.73/v0.71.1 指令、verification 当前版本、rc.4 overlay 全部纠正；0.78 正式发布记录与 `audits/0.78.0/` 完整证据随 tag 或按既定 post-tag 回填，不放失效链接。
3. **补干净安装/无豁免验收**（P1-4）：全新 rc5 home 下 all + host 的本地 tarball clean install（leaf override/本地 registry），验证 rc.5 依赖、12/8 行、无豁免、启动；至少 all 做 29/29 或等价 UI smoke；host 做 8 行/启动。若坚持只做 registry 发布后验收，则在发布记录中如实降级候选证据并准备即时回滚，但这会扩大发布风险，我不建议跳过。
4. **消除 skip**（P2-2）：对 rc5 source 设 `DSH_EVOLUTION_PLATFORM_SOURCE` 运行 WP0 测试并接入 CI；或明确记录该 1 skip 与 G05 覆盖关系。
5. **提交/打 tag 前清理**：把 `audits/0.78.0/`、文档、清单一起纳入 release commit；确认 `git status` 无遗漏、`git diff` 只含预期文件；`v0.78.0` 为 annotated tag；确认无 v0.78 tag/version 预占。
6. **CI + 发布**：push tag → CI build 全绿（tests/G01–G08/freeze/pack）→ 批准 `npm-publish` → 核对三包 provenance/attestations、registry 字节与 CI dist 一致、`dist-tags` 策略正确。
7. **发布后 registry fresh 验收**：全新隔离 home 用 rc5 CLI 从 registry 装 all（12 行）与 host（8 行），确认无 `allow-version`、解析到 0.78.0/rc.5、启动无禁用行、`--dump-config` 与 API/UI smoke；补 29/29 或至少改动预览 smoke；归档后回填 runbook/audits。
8. **独立复核收口**：上述 P1 修复后复核并签结论；P2 可记入下一批，但 P2-1 的会误导用户的断链/过期当前页建议同批修掉。

## 5. 重点风险与边界

1. **发布通道错位（最高用户影响）**：0.78.0 只支持 rc5，但默认会发 npm latest；DSH latest 仍是 rc4。未固定安装的 rc4 用户会被拒；回滚不可 unpublish。必须按 P1-3 决策并写进文档/Issue 回复。
2. **“最后一步才第一次干净安装”**：候选 29/29 跑在旧 0.76/rc4 profile 手换 0.78 包上，all 独立安装失败、host 未候选验收、rc5 依赖图未解析。若直接发布，registry fresh 安装是 0.78.0 第一次真正 clean install；一旦缺文件/依赖解析/行禁用问题，只能 0.78.1 或 dist-tag 回滚。P1-4 的本地 clean install 是最划算的止损。
3. **文档/证据真实性**：tag 将携带“已发布/registry 已 PASS/r19 证据/已发布记录见 runbook（实际无 0.78 节）”；runbook 仍教 `--version 0.73.0` 和 tag `v0.71.1`。这会被独立审计直接判 P1，也会误导 Release 操作者。
4. **精确 pin 的前向兼容边界**：0.78.0 只接受 rc.5，rc.6/0.3.0 final 到来时 Issue 37 会以同样形式复发；这是项目“仅声明已验证版本”的取舍，不是 bug，但 release notes/Issue 回复要写明，避免用户误以为 `^` 支持。
5. **rc5 行为差异的间接面**：`tool-pwsh` 超时转后台与 `ui-tool` statusless 结果会改变平台工具卡片/结果文本；家族不依赖它们，但其 `session/event` 观察器会看到任意工具结果并在 `tool-evidence.ts` 尝试 support-read 识别。低风险，无 rc5 专项回归；不要求为此改业务代码，但真机若做工具链验收可顺带覆盖“pwsh 超时后读 support 文件”的场景。
6. **freeze 运维陷阱**：当前 compact 账本与预算正确；`D:\dsh\_lab\rc5-audit\update-freeze-ledger.mjs` 若被重跑会 pretty-print 破坏 1 行格式，可能把 scripts 7,404 推过 8,000；且 `check-freeze` 只打印 ledger 的 version/commit，不校验是否等于 manifest 版本，0.78 一致性靠本次人工/其它门禁。后续版本建议脚本直接 compact 写回并让 gate 断言版本。
7. **expiry 续期**：migrator 从 0.78.0 延到 0.79.0，是本版新增的一版显式债务；零 waiver、G04 PASS 不代表债务消失，发布说明应保留说明。

## 6. 直接证据索引（复核用）

- 工作树：`D:\dsh\dsh-evolution-1.0`；HEAD `1c1341825`；`git status --short` 32 个修改 + `?? audits/0.78.0/`；无 `v0.78.0` tag。
- 打包物与 manifest：`D:\dsh\_lab\rc5-source\packages\evolution\dist\`（`manifest.json`、`lmzhen-dsh-evolution-0.78.0.tgz` 837,738 B、`-all` 5,186 B、`-host` 3,999 B）。
- 门禁最新完整运行：`D:\dsh\dsh-evolution-1.0\audits\0.78.0\evidence\gates-G01-G08.log` + `.json`（8/8 PASS，G05 12 live checks，G06 259/95，G07 25/25，G08 329/13/13）。
- 测试：`D:\dsh\_lab\rc5-audit\rc5-tests.log`（626 tests / 625 pass / 1 skip / 0 fail；skip 在 :89）。
- 构建/打包：`audits/0.78.0/evidence/build.log`、`pack.log`、`candidate-dump-config.log`。
- freeze/assets：`audits/0.78.0/evidence/freeze-check.json`、`assets-check.json`、`freeze-rebaseline.json`；`packages/scripts/freeze/ledgers.json:1`。
- 候选验收：`audits/0.78.0/evidence/candidate-web/acceptance.log:43-45`、`acceptance-results.json`；profile 反证：`D:\dsh\_lab\rc5-audit\home-cand-078-web\profiles\web\pnpm-lock.yaml:12-13,20,26,34,58,62,69`、`.modules.yaml:13,16,45,53`、`node_modules/@deepseek-ai/dsh-atomic-write/package.json:4`、`dsh-error/package.json:4`；失败安装：`D:\dsh\_lab\rc5-audit\cand-all-install.log:3,7,13`（副本 `candidate-extract-note.log`）。
- rc5 源码/差异：`D:\dsh\_lab\rc5-source`（`dsh-v0.3.0-rc.5`=`42235f12`，`dsh-v0.3.0-rc.4`=`22a53e17`）；`plugin-compatibility.ts:51-60,77-80`。
- npm dist-tags（复核时只读）：`@deepseek-ai/dsh` latest=0.3.0-rc.4 / next=0.3.0-rc.5；family 三包 latest=0.77.0。

---

**最终签发：NO-GO（当前树）；P0=0 / P1=4 / P2=4。** 完成 §4 的 1–4 并补 CI/registry 验收后可 GO；在此之前不要 tag `v0.78.0`，也不要在 Issue 37/README/runbook 声称“已发布/干净无豁免安装通过/registry 验收通过”。
