# 0.80.0 候选实现与验证证据（DSH 0.4.0-rc.1，未发布）

- 日期：2026-12-28。状态：**实现/候选验证完成；未发布 npm、未打 tag、未签发布复核**。
- 设计依据：[EVOLUTION-3.0-NATIVE-DESIGN.md](../evolution-native-0.4/EVOLUTION-3.0-NATIVE-DESIGN.md)（v7 从需求重设的 Agency Runtime 方案）。
- 目标平台：`dsh-v0.4.0-rc.1` @ `a27af8b2726eccfcbdbffc1c79b5100248bb81bc`；产品基线 0.79.0。构建 overlay：`D:\dsh\_lab\evolution-1.0\overlay-040`。
- 本文件只记录实际跑过的命令/结果与未验证边界；不改写历史 0.79.0/0.78.0 记录。

## 1. 改动摘要（代码与债务）

- 新建 `packages/evolution/src/agency/`（13 个源文件，1,246 行）：`types.ts`、`definitions.ts`、`outcome.ts`、`outcome-tool.ts`、`executor.ts`、`coordinator.ts`、`run-ledger.ts`、`child-fence.ts`、`gateway.ts`、`merge-author.ts`、`row-bridge.ts`、`index.ts`、`vault-home.ts`（`verify-budget` 计 1,246 行）。
- 删除旧 `packages/evolution/src/jobs/` 全部 9 文件（840 行）与 `src/vault/run-store.ts`（84 行）；删除旧 `tests/jobs/`（9 个旧实现测试文件），替换为 `tests/agency/` 合同测试；删除 `jobs/review-aux` 等旧文案引用。
- 适配仅限执行边界：
  - `rows/review.ts`、`rows/curator.ts`：`runDeep`/`runNominate` 改走 `createAgencyRuntime().runTask`；`isTaskChildSession` 替代旧 fence；`rowEventSubscribe` 绑定全局 `agent/created` 监听。
  - `rows/merge.ts`：`createMergeTaskAuthorPort(runtime)` 接线；`merge-author.ts` 保持 actor/origin/结果/错误/proposalId 映射。
  - `domain/merge/authoring.ts`：两处 “Do not call a model tool” 改为通过 `evolution_job_submit` 提交；规则/字段/目标保留校验不变。
  - `change/vault-home.ts`：`VaultRunStore` → `VaultRunLedger`、`createJobRunStore()` → `createRunLedger()`；`rows/runtime.ts`/`row-kit.ts` `jobStore` → `runStore`；`rows/vault-home` 打开端口通过 `agency/vault-home.ts`。
  - `rows/memory.ts`/`rows/skill-authoring.ts`：读取 `agency/child-fence.ts` 的 `isTaskChildSession`，`job-child-read-only` 文案与错误码不变。
  - `client/workbench/settings/install-scope.ts`：修复既有 `FAMILY_VERSION='0.78.0'` 漂移为 `0.80.0`（`tests/client/contract.test.ts` 同步）。
- 平台/发布声明：`platform-line.json` version/floor/cohort=`0.4.0-rc.1`、previousAnchor=`0.3.0-rc.5`、npmTag=`next`；根与三包 version=`0.80.0`、三包 `engines.dsh=0.4.0-rc.1`；`RELEASE_VERSION`/`FAMILY_VERSION`/expiry registry=`0.80.0`；`verify-platform-contract` `PLATFORM_VERSION=0.4.0-rc.1`，`startActivation` 仅允许 `platform/` 或 `agency/executor.ts`；`verify-structure`/`verify-budget` 层 `jobs`→`agency`（agency≤1,500）；重新生成 3×8 locale + 2 patch + registry（`gen.mjs`）。旧 0.69 离线 migrator 保留，expiry 续期至 `0.81.0`（显式债务，零 waiver）。
- 未新增 npm 依赖、命令、配置字段、页面、工具动作、主 Agent 工具或数据表；`evolution_job_submit` 仅注入任务子代理作用域。

## 2. 构建与工件

命令（overlay）：`node packages/scripts/ci-overlay.mjs --upstream <overlay-040> --family packages --no-clean` → `node <overlay>/packages/evolution/scripts/build-lib.mjs --root <overlay>` → `prepare-release.mjs --scope '@lmzhen' --version 0.80.0 --root <overlay>`。

- `build-lib`：exit 0；`evolution:31.js evolution-all:1.js evolution-host:1.js`；client body 899,675 B（wrapper id `@deepseek-ai/dsh-evolution`）。
- `prepare-release`：exit 0，0 audit violation；tarball 见 [dist-manifest.json](evidence/dist-manifest.json) 与 [sha256.txt](evidence/sha256.txt)：
  - `lmzhen-dsh-evolution-0.80.0.tgz`：876,965 B，sha256 `e9773d7a2aac323850a8249bd1e17e7bc38c037ebbb02c57fce3585f447b790d`（见 sha256.txt）
  - `lmzhen-dsh-evolution-all-0.80.0.tgz`：5,512 B，sha256 `a89cada164f600fcc02d5e172eb682eef7bdfd4019a610715e6357ee86bc2eea`
  - `lmzhen-dsh-evolution-host-0.80.0.tgz`：4,217 B，sha256 `9174c89162f413b5fe615e19264ad714e7e03ccfbeaa803ad1790afeb04d7cf0`
- G08 artifact 检查：3/3 tarballs，files 347/13/13，rows all=12/host=8。

## 3. 自动验证

- 全量测试：`node --test "packages/evolution/tests/**/*.test.ts"`（`DSH_EVOLUTION_PLATFORM_SOURCE=<040-source>/packages`）→ **653 tests / 653 pass / 0 fail / 0 skip**（最终 hardened 源码 239.3s）；日志 [full-tests.log](evidence/full-tests.log)。基线 0.79 在 0.4 依赖下为 637/637，差异来自旧 jobs 实现测试替换为 Agency 合同测试与新负例（含 coded start error 归一化、store update 单点失败、host independent、child shell deny）。
- 门禁 G01–G08（`run-gates --only G01..G08 --typescript node_modules/typescript --dist <overlay dist>`）：**8/8 PASS**，日志 [gates-G01-G08.log](evidence/gates-G01-G08.log)：G01 预算 PASS、G02 结构 PASS、G03 生成物 PASS、G04 过期登记 PASS（migrator 0.81.0 提醒）、G05 平台契约 PASS（冻结锚点 + 0.4 源码 live 复验另见下）、G06 parity 259 implemented/95 deleted/0 pending、G07 25/25 killed（85.8s）、G08 3/3 tarballs。
- G05 针对真实 0.4 源码：`node packages/scripts/verify-platform-contract.mjs --platform D:\dsh\_lab\dsh-040-rc1-source\packages` → **PASS**（0 violations；anchors source=platform-source verifiedAgainstSource=true checks=12 expected=0.4.0-rc.1）。
- `run-gates --skip-tests --allow-pending`: doc-links **PASS**（13 docs / 89 links / 0 broken）；G09/G10/G12 CANNOT-DECIDE（未发布/未打 tag/无独立 receipt）；G11 因仓库既有 `evidence/release-evidence.json`（0.71.1）被默认发现而 FAIL（历史夹具，非 0.80.0 证据）；发布期门禁未执行，不能写成全绿。日志 [gates-all-pre-release.log](evidence/gates-all-pre-release.log)。
- 预算实测：`src.total=45,904/50,000`；`agency=1,246/1,500`；`rows=1,498/1,500`；`platform=4,000/4,000`；`shared=2,709/2,712`；`maxFile=598/600`；`fn.ge80=30/30`；`tests.lines=24,255/55,000`、139 specs；`scripts.lines=7,404/8,000`；生成物 26 files/291 lines。

## 4. 真实 0.4 宿主验证（隔离环境）

- 环境：DSH 0.4.0-rc.1 CLI（`D:\dsh\_lab\wl079-accept\dsh040\node_modules\@deepseek-ai\dsh\lib\bin.js`），全新 `DSH_HOME=D:\dsh\_lab\evolution-1.0\home-080-real`（Web profile），导入本地 0.80.0 tarball；因 0.80.0 未发布，profile `pnpm-workspace.yaml` 的 `overrides.@lmzhen/dsh-evolution` 指向本地 runtime tarball，`plugin add file:…all-0.80.0.tgz` exit 0；安装后 `@lmzhen/dsh-evolution` 0.80.0。另 `home-080-host` 全新安装 host tarball exit 0（依赖仅 host@0.80.0；dump-config 仅 8 行 runtime/能力行，无 UI）。
- 宿主：`node <bin> --profile web --port 3190 --no-open`，环境注入 `DEEPSEEK_API_KEY`（来自 lab 既有 key 文件，不写入证据/仓库）；启动成功（Web 首启约 1–2 分钟），`all` 12 行（doctor capability 列表 12 行）。
- API/命令冒烟：`overview`、`review.view`、`curator.view`、`diagnostics.view` 等均 HTTP 200；`/evolution doctor`、`/evolution params`、`/evolution merge scan`、`/evolution curator run` 返回正常。工作台 UI（headless Chrome 1440×1100）：打开「能力进化」，`.evo-workbench` 存在，显示 总览/技能库/记忆/变更与质量（复核、待我确认、合并建议、自动整理）/运行与诊断（维护、健康检查、诊断与参数），0 console error；截图 [workbench-0.4.png](evidence/workbench-0.4.png)、[home-0.4.png](evidence/home-0.4.png)。
- **真实模型三任务**（真实 `deepseek-official/deepseek-flash` 默认模型，经隔离宿主命令）：
  1. `/evolution review --deep --skills alpha` → **成功**（run_db42 5.5s；run_261 10.9s；输出 `深度复核完成（run_run_…）` + summary/findings）。准确 trace 映射（从 Vault runs 与压缩 session log 解码，见 [real-model-traces.txt](evidence/real-model-traces.txt)）：run_db42 子会话 9ea54e8e 为 `skill(alpha)` 成功 → `skill_manage inspect` 返回旧 `[PROTECTED] job-child-read-only` → `evolution_job_submit` accepted；run_261 子会话 1c43b57e 为 `skill(alpha)` → `evolution_job_submit` accepted。日志 [real-model-deep-review.log](evidence/real-model-deep-review.log)。
  2. `/evolution curator nominate alpha` → **成功** 8.6s；输出 `整理提名完成（run_run_9ed47ebf9a434a46）` + nominations；子会话 bfc57e94 trace：`skill(alpha)` → `evolution_job_submit` accepted。日志 [real-model-curator-nominate.log](evidence/real-model-curator-nominate.log)。
  3. `/evolution merge pair alpha beta --target gamma --mode create-umbrella` → **成功** 11.5s；`merge pair：已生成待批合并 Proposal（prop_51fe6cf9926b48cd）`；run_20b5 子会话 fbc45f3d trace：`skill(alpha)` → `skill(beta)` → `evolution_job_submit` accepted；另一次 run_9084 子会话 efe2ff6c 直接 submit accepted；proposal 落库（pending）；随后 `/evolution merge approve prop_51fe6cf9926b48cd` → `合并计划已应用（tx tx_6059…）`。日志 [real-model-merge-pair.log](evidence/real-model-merge-pair.log)、[real-model-merge-approve.log](evidence/real-model-merge-approve.log)。
  - 说明：合并冒烟第一次因手写外部 fixture 未带 managed 属性被旧保护规则拒绝为 `PROTECTED`（正确行为）；为测试把测试种子标记为 managed 后通过。真实 Vault runs 表可见 `merge.author completed`、`input` 使用新提示词。合并 pair/approve 运行在最终打包前的候选构建上；最终 artifact（再次修错误归一化/host/旧缺陷/提示词后）已重装到 `home-080-real`，新建活跃技能 delta 并 refresh，重跑 deep review（12.7s，run_0504…，trace `skill(delta)`→submit）与 curator nominate（6.2s，run_076c…）；日志 `real-model-deep-final-artifact.log`、`real-model-nominate-final-artifact.log`、`real-model-refresh-final.log`。**最终 tarball 未重跑 merge pair**（最终构建相对候选的差异见 §5，不涉及合并交付/提案路径的正常路径，但这是未执行项）。
- **重要观察（未定位根因）**：在加取证指引前，真实模型执行 `curator nominate` 时（run_08c9，子会话 f7694805）先调 `skill_manage inspect/review/list`（全部被旧 `job-child-read-only` 拒绝），随后并行调 `pwsh` + `glob`；宿主事件循环随即卡死（进程高 CPU、子会话停在 `pwsh` tool/call、无 tool/result），HTTP 不再响应，只能强制结束宿主。无法确认是平台 0.4 `pwsh`/沙箱/审批还是该命令/工作区导致；旧 0.79 任务子代理同样继承父工具面，不能据此说是 0.80 引入；独立复核认为不归因 agency 代码。处理：在任务 prompt 中加入取证指引（用平台 `skill` 工具按名读取正文/资源；不要用 `skill_manage`/`memory` 与 shell 探索工作区），加指引后各次成功任务均未再调 pwsh；该指引不改变用户界面/命令/配置/输出字段。**仍未做**：对任务子代理收窄/禁用 shell 工具的加固；因此模型不遵守指引、非标准预设（如 PTC/chat）或其它环境仍可能触发该 hang。此风险必须进入发布说明与后续独立复核（独立复核列为发布前 P1）。
- 回退未验证：未在 0.3.0-rc.5 + 0.79.0 上读取 0.80 的 run/子代理会话/Vault；schema 未改，理论兼容，但需整套降级实测或恢复升级前备份。

## 5. 与 v7 设计的对应/偏差

- 已实现 v7 的 Agency Runtime 分层与真实子代理 + 子作用域提交工具；旧 `jobs/` 文件/旧类/旧接口/旧测试全部删除，run/error/childSessionId/active-child/恢复语义由 `TaskCoordinator`/`VaultRunLedger` 承接并由旧测试迁移后的合同测试覆盖。**诚实说明**：生命周期算法与运行账本实现是旧 `JobManager`/`VaultRunStore` 的行为保持等价搬迁（非算法从零重写）；新的是模块归属/类型/边界/依赖方向（不依赖旧 jobs/port 抽象），并修复两处旧缺陷（coded 平台启动异常归一化；store.update 单点失败本地 waiter 落定）。独立复核对“v7 称不保留旧骨架”提出质疑后，已在 v7 §11 修正表述。
- 与 v7 设计的偏差（均为实现细节，需知悉）：
  - `vault/run-ledger.ts` 与 `agency/run-ledger.ts` 分离（Vault 依赖方向要求；RunStore 契约在 `agency/types.ts`）；`host.runStore`/`createRunLedger` 取代旧 `jobStore` 命名。
  - 增加 `agency/row-bridge.ts`（行上下文事件订阅桥）与 `agency/vault-home.ts`（VaultHome opener seam），以满足 G02 分层（rows 不直接导入 change）。
  - 任务 prompt 增加取证指引（上述观察驱动）；`domain/merge/authoring.ts` 两处 “Do not call a model tool” 改为 submit 指引（必要）。
  - 旧 `FAMILY_VERSION='0.78.0'` 漂移在本次版本统一时修复为 `0.80.0`（非功能改动，但用户可见安装范围版本文案变化）。
  - 重新生成的 bundle patch 带上了配置 schema 已定义的 `modelWhitelistMode:false`（此前生成物漏该默认；默认值未改，只对齐生成物/行 config；G05 曾因此报 ROW_CONFIG_MISMATCH）。
  - `evolution_job_submit` 声明 `host:'independent'`（纯内存工具不路由远端 exec host）；prompt “exactly once”与“再调”矛盾已统一。
  - **任务子代理 shell 加固**：`OutcomeInjector` 在 `agent/created` 同时调用子作用域 `tools.restrict({deny:['pwsh','bash','terminal']})`（best-effort；失败不阻断），配合 prompt 取证指引；这是内部任务子代理工具面的收紧（旧 0.79 子代理继承 shell）。最终 artifact 在标准 preset 下真实模型 deep/nominate 成功；PTC/chat 预设下 `run_code`/其它壳工具是否完全不可达未验证；若 restricted 调用失败当前静默回退到 prompt 指引（未记录诊断）。
  - `TaskProposalPort`/`toMergeProposalDraft`/`proposals` 选项在 product rows 中不可达（旧设计同样只有合并测试注入）；为保留旧 proposalId/staging 合同测试而保留；产品合并提案仍由 MergeService 生成。`merge/service.ts` 注释已从 JobManager 更新为 Agency task。
  - 边界：非法 skillId/target 的校验错误（旧 `PATH_INVALID`）在提交工具内被转成可自纠的 `JOB_OUTPUT_INVALID:` 工具错误；若模型始终不修正则最终 `JOB_FAILED`，与旧直接把该对象交给 JobManager 得 `PATH_INVALID` 的极边缘错误码不同；独立复核列为 P2 记录，未改。
  - 实现阶段独立评审（正确性、保持/债务）均 PASS WITH FIXES、无 P0；已修 coded 启动异常归一化、`host:'independent'`、store.update 单点失败落定、提示词矛盾、trace/文档校准；另加任务子代理 shell 禁用加固并在最终 artifact 上真实模型复测通过；未实现“真实 A/B 预注册重复”“旧功能全链路 0.4 前置门”“整套降级回退演练”“独立发布复核”，均列为发布前剩余项。

## 6. 发布前剩余（不得省略）

1. **P1（已缓解，仍有未验）** 任务子代理 shell/pwsh 风险：已加 prompt 取证指引 + 子作用域 deny `pwsh`/`bash`/`terminal`，最终 artifact 在 `standard` 预设真实模型 deep/nominate 成功；仍需在 `chat`、PTC 预设各测（确认 `run_code` 不能绕过 deny 调 shell、提交工具在 PTC 根可见/可调用），并确认平台是否静默忽略未知 deny；若仍有风险，备选为自有只读技能工具或用户书面接受。该内部工具面收紧须写进发布说明。
2. 旧 0.79 在 0.4 上的全链路兼容前置门（至少：aux 自动复核写/inject/notice/wake、审批/TTL、mergeApproval、白名单写入、PTC、迁移器、10 页 UI、host 启动、desktop 边界）；发现断裂单列证据/最小修复/汇报。
3. 真实模型 A/B：旧 0.79.0 + 0.3.0-rc.5 vs 新 0.80.0 + 0.4.0-rc.1 三任务固定样本（≥20/类），记录提交率/超时/时延/输出质量/提案接受；本次仅 deep/curator 各 2 次、merge pair 1 次成功冒烟。
4. G09–G12 发布期门禁、独立发布复核（七轴）、registry fresh（需发布批准）、打 tag、CI、npm 发布（需用户明确批准）。
5. 回退演练（整套降级读新数据）与桌面端/多语/暗色/PTC UI 边界；独立复核剩余项复验。

## 7. 复现命令（lab）

```powershell
# 全量测试（仓库根，平台依赖用 0.4 安装树/源码）
$env:DSH_EVOLUTION_PLATFORM_NODE_MODULES='D:\dsh\_lab\wl079-accept\dsh040\node_modules'
$env:DSH_EVOLUTION_PLATFORM_SOURCE='D:\dsh\_lab\dsh-040-rc1-source\packages'
node --test "packages/evolution/tests/**/*.test.ts"

# overlay 同步+构建+打包
node packages/scripts/ci-overlay.mjs --upstream D:\dsh\_lab\evolution-1.0\overlay-040 --family packages --no-clean
node D:\dsh\_lab\evolution-1.0\overlay-040\packages\evolution\scripts\build-lib.mjs --root D:\dsh\_lab\evolution-1.0\overlay-040
node D:\dsh\_lab\evolution-1.0\overlay-040\packages\evolution\scripts\prepare-release.mjs --scope '@lmzhen' --version 0.80.0 --root D:\dsh\_lab\evolution-1.0\overlay-040

# 门禁 G01–G08
node packages/scripts/run-gates.mjs --only G01,G02,G03,G04,G05,G06,G07,G08 --typescript node_modules/typescript --dist D:\dsh\_lab\evolution-1.0\overlay-040\packages\evolution\dist
```
