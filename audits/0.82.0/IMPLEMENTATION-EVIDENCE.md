# 0.82.0 实现与验证证据

- 日期：2026-12-29；状态：**已发布 0.82.0**（发布与发布后验收见 [RELEASE-EVIDENCE.md](RELEASE-EVIDENCE.md)）。
- 关联设计与根因：[0.81.0 ROOT-FIX-DESIGN-PROBE](../0.81.0/ROOT-FIX-DESIGN-PROBE.md) §1.1、[0.81.0 LONG-SESSION-ROOT-CAUSE](../0.81.0/LONG-SESSION-ROOT-CAUSE.md)。
- 版本：`0.82.0`（根/三包/`FAMILY_VERSION`/`RELEASE_VERSION`/gen-registry/expiry registry/freeze ledger）；`v0.81.0` tag 未移动。

## 1. 改动范围

- **Prefix-invariant aux 请求**：`platform/review-request.ts` 只追加一条 review user 指令；`header.config`、`header.tools`、`header.toolHistory`、父 `messages` 原样保留；不追加顶层 tools、不新增 developer tool-addition、不扩展 toolHistory、无 system 覆盖。`platform/review-aux.ts` / `rows/review.ts` 删除 additions 参数与 `REVIEW_ADDITION_TOOLS`。
- **文本完成协议**：`domain/review/executor.ts` 删除 `review_done`/`review_wait` 工具、wait 端口与 `abortableSleep`；最终 assistant 文本须为 JSON 报告（`summary`/`memoryChanged`/`skillsChanged`/`unresolved`），解析失败追加一次更正 user 消息（`AUX_REPORT_CORRECTION`），仍失败为 `partial/invalid-report`；工具调用回合继续经 allowlist 执行（越权 `not-allowed`），保留 maxRounds/maxToolCalls/timeout/abort 与 edit-round ALS。`shared/review-prompts.ts` 更新 `AUX_COMPLETION_INSTRUCTION` 并新增 `AUX_REPORT_CORRECTION`。
- **缓存指标**：`domain/review/executor.ts` 接收 `ReviewBoundary.parentCacheReadTokens`，首轮 `cacheReadTokens` 低于父最后 assistant 基线（无基线时回退 `=== 0`）记 `cacheMiss`；`domain/review/report.ts` 输出 `execution.cacheMiss` 与 `cacheReuseRatio = cacheReadTokens/(inputTokens+cacheReadTokens)`（四位小数）。基线链路：平台 `assistant/message` 的 `data.usage` → `turn-pipeline` → `rows/review` → `auto-delivery` → `aux-queue` → `aux-delivery` → `ReviewBoundary`。
- **测试**：更新 `tests/review/{review-executor,review-service,aux-delivery,model-whitelist}.test.ts`、`tests/platform/review-aux.test.ts`、`tests/ops/rows.test.ts`、`tests/contracts/platform-fixtures.test.ts`、`tests/client/contract.test.ts`；新增缓存基线/报告指标/更正回放/usage 捕获断言。
- **文档**：刷新 `packages/evolution/README.md`、`packages/evolution-all/README.md`、`packages/evolution-host/README.md`、`docs/{configuration,features}.md` 的旧 review 工具协议描述；版本横幅升 0.82.0。
- **元数据**：`packages/scripts/{expiry-registry,gates,gen-registry}.json`、`_lib/release-common.mjs`、`freeze/ledgers.json`（rows/review、install-scope 哈希重基线，scope version 0.82.0）、三包/根 `package.json`、`install-scope.ts`。`migrate-v1-e2` 续期至 0.83.0（显式债务，零 waiver）。

平台/运维边界（未在本仓库改动）：跨 home 会话复制需同时携带 `attachments/v1/objects`；平台 `prepareImages` 的 `AttachmentError` 被适配器误包为可重试 `TRANSPORT`。本仓库是插件仓库，无平台 `llm-deepseek` 源码，两项作为上游/操作前置保留。

## 2. 自动验证

- 定向测试：**68/68 pass**（`review-executor`、`review-aux`、`review-service`、`aux-delivery`、`model-whitelist`、`rows`、`platform-fixtures`）。
- 最终代码全量：**666 tests / 666 pass / 0 fail / 0 skip**（256,012 ms；[full-tests.log](evidence/logs/full-tests.log)）。
- 预算：`src.total=46,161/50,000`、`src.maxFile=598/600`、`fn.ge80=30/30`、`tests.lines=24,653/55,000`（`verify-budget` PASS）。
- 结构：`verify-structure` PASS；冻结 130/130、assets clean；`verify-expiry` PASS。
- 独立审查（上下文独立子智能体，仅 P0/P1）：**PASS — no P0/P1 found**；记录见 [INDEPENDENT-PRINCIPLES-REVIEW.md](INDEPENDENT-PRINCIPLES-REVIEW.md)。审查确认前缀不变量、文本协议/一次更正、基线全链路、残留清理、消息 id 不影响缓存/重放；保留的 P2 观察：基线为 0 时的 `cacheMiss`、父 `header.tools` 缺失时发送 `tools: []`、每轮新建 UUID、未显式检查 `finish.stop`、真实平台 usage E2E 建议（已在下方 lab 真机补测）。
- 变异门禁：直接运行 `verify-mutations.mjs` **25/25 anchors killed**（220,384 ms；[mutations-082.json](evidence/logs/mutations-082.json)）。
- 最终门禁（无并发负载）：**G01–G08 8/8 PASS**（G05 platform-source 12 live checks；G07 25/25 anchors killed in 85.4s；G08 3/3 tarballs，files 348/13/13，all=12/host=8；[gates-G01-G08.log](evidence/logs/gates-G01-G08.log)）。
- 构建/打包（overlay `D:\dsh\_lab\evolution-1.0\overlay-040`，DSH 0.4.0-rc.1）：`build-lib` exit 0（gen 24 locale + 2 patches，version 0.82.0；tsc -b；tsdown；client 899,675 B）；`prepare-release --scope @lmzhen --version 0.82.0` exit 0，0 audit violation。
  - 最终 tarball（[tarballs-sha256.txt](evidence/logs/tarballs-sha256.txt)）：runtime 881,045 B sha256 `52071c56…`；all 5,743 B sha256 `e81799b5…`；host 4,356 B sha256 `f9e061a7…`。

## 3. 隔离真机（真实模型）验收

环境：全新 `D:\dsh\_lab\aux-probe\home-v082a` + profile `lab082`，从本地 0.82.0 tarball 安装（installed `@lmzhen/dsh-evolution@0.82.0` / `all@0.82.0`）；宿主为全局 DSH `0.4.0-rc.1` Web（隔离 DSH_HOME，端口 50849），真实 DeepSeek key 仅进程环境注入；`deepseek-official/deepseek-flash`，standard preset；profile patch 将 review 行设为 aux、interval 1、substantive 阈值 1（memory/skill cadence）。`--dump-config` exit 0、进化行 12 条、review 行生效（[v082-dump.log](evidence/lab/v082-dump.log)）。证据目录 [evidence/lab](evidence/lab)。

### 3.1 aux 后台复核成功 + 缓存复用（无操作）

- `run_e651759f2aba4fa3` **completed**（kind combined，trigger cadence）：1 请求、0 工具调用、文本 JSON 报告解析成功（`report.summary="Nothing to save …"`，`requests=1`，`done=true`）；usage `inputTokens=1107` / `cacheReadTokens=13056` / `outputTokens=183`；`cacheMiss=false`、`cacheReuseRatio=0.9218`；报告 artifact 2,252 B。
- 父会话：1 turn completed、1 次 `request/header`（initial）、父最后 assistant usage `inputTokens=232` / `cacheReadTokens=12928`；`review` 来源消息 **0**；无 completed 通知（`reviewNotice=errors`）。证据：[drive-v082-success.log](evidence/lab/drive-v082-success.log)、[v082-success.report.json](evidence/lab/v082-success.report.json)、[session-success-summary.txt](evidence/lab/session-success-summary.txt)。

### 3.2 aux 真正调用工具并创建 Skill（用户口径的可用性）

- 会话 `session-b4e551a0-…` 中用户给出可复用流程纠正，并明确要求父回合只读文件、不改技能库。aux `run_8e22496e4d234728` **completed**：**5 轮 / 5 请求**，执行工具调用 4 次（`skill_search` ok、`skill_manage inspect` ok、`skill_manage list` ok、`skill_manage create` target `dsh-plugin-review-verification` ok），报告 `skillsChanged=["dsh-plugin-review-verification"]`；同时 `pwsh` 1 次、`glob` 2 次被**执行期 allowlist 拒绝**（`errorKind: not-allowed`，未执行）。
- 落盘：vault commit `seq=2`（summary「新增 DSH 插件 review 代码改动的定向测试与 freeze ledger 校验技能」），文件 `home-v082a/evolution/skills/dsh-plugin-review-verification/SKILL.md` 1,318 B，blob `90cc64229842f3a0…`；同时存在 `.hermes-managed`。报告 execution：`cacheMiss=false`、`cacheReuseRatio=0.929`，trace 首轮 `inputTokens=1037` / `cacheReadTokens=13568`（父最后 assistant cacheRead `13312`）→ 第 5 轮仍 `cacheReadTokens=19072`。
- 父会话：1 turn、父仅执行 1 次 read（1 次 `tool/call` 为其自身 read），`review` 来源消息 **0**，无通知；父最后 assistant usage `inputTokens=226` / `cacheReadTokens=13312`。证据：[drive-v082-write-create.log](evidence/lab/drive-v082-write-create.log)、[v082-writeb.report.json](evidence/lab/v082-writeb.report.json)、[session-create-summary.txt](evidence/lab/session-create-summary.txt)。
- 另一次真实模型运行 `run_df4ab5fa6bac4e41`：aux 2 轮 / 1 次工具调用 `skill_manage inspect`（检查父回合已创建的 `dsh-plugin-budget-check`，报告 `skillsChanged=[]`），`cacheReuseRatio=0.9434`；证明真实工具回放与文本报告路径。证据：[drive-v082-write-inspect.log](evidence/lab/drive-v082-write-inspect.log)、[v082-write-inspect.report.json](evidence/lab/v082-write-inspect.report.json)、[session-inspect-summary.txt](evidence/lab/session-inspect-summary.txt)。

### 3.3 真机观察（非插件缺陷）

- 全局 DSH 0.4.0-rc.1 在 Windows 上新启宿主时 `dsh-app-boot` 对全局安装约 677 个包逐一 `realpathSync`，启动约 55–95 s（CPU profile 顶部为 `lstat` ← `compileResolution`）；这是平台启动开销，不是 0.82.0 插件问题；本验收等待宿主 URL 后再驱动。

## 4. 未验/未关闭边界

- 平台侧附件复制与 `AttachmentError` 分类/重试未在本仓库改动；长会话图片副本仍需上游修复或运维完整复制 `attachments/v1/objects`。
- 长会话真实 v4-pro/flash 新协议端到端（经过插件 aux 循环而非裸探针）尚未重跑；设计探针已证明请求形状缓存（v4-pro `42,496/42,601`、flash `42,368/42,539` 等），lab 真机当前证明 flash 真实插件 aux 的缓存命中与多轮复用。
- 发布后需做：CI 3/3 构建与 npm 发布、registry fresh 安装、Web 生产 profile 升级后真实模型 aux 写技能复验（用户口径）、G09–G12 未签、桌面端未测、G11 历史夹具 FAIL（历史）。
