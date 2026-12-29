# 0.81.0 发布与发布后验收证据（DSH 0.4.0-rc.1）

- 状态：**已发布并完成发布后 CI/registry 字节绑定与 registry fresh 真实模型 aux 验收**（2026-12-29）。
- 发布提交：`ada35329c72959ffde7f8eed45e4adf905aea24a`（`evolution-1.0`）；annotated tag `v0.81.0` 指向该提交，发布后未移动。发布后仅追加本文件与文档/证据提交。
- 用户授权：开发者明确“等到审查通过后，可直接发布新版本，无需询问开发者”；`npm-publish` environment 审批按该授权执行（environment id `20016144300`，deployment `8909499755` 于 2026-12-28T17:22:41Z 批准）。
- 设计与候选实现/验证：`IMPLEMENTATION-EVIDENCE.md`、`INDEPENDENT-PRINCIPLES-REVIEW.md`（独立审查只关注 P0/P1：首轮 FAIL 发现平台上下文绕过早退 P0，最小修复后复审 PASS）、`evidence/`。

## 1. CI 发布与 registry 字节绑定

- GitHub Actions run **52346029493**（https://github.com/lmzhen/dsh-evolution/actions/runs/52346029493）：整体 `success`。
  - `build + verify release`（job `161901248094`）：`success`；tag 树 `ada35329c`；通过 freeze/assets、upstream `dsh-v0.4.0-rc.1`、overlay、build-lib、prepare-release、family unit tests、G01–G08；上传 `evolution-dist` / `evolution-gates`。CI 运行/作业/门禁 JSON 见 `evidence/registry-fresh/ci-run.json`、`ci-jobs.json`、`ci-gates.json`。
  - `publish to npm (OIDC trusted publishing)`（job `161903486128`）：`success`。
- npm dist-tags（三包实测，2026-12-29 01:25–01:27 local）：`next=0.81.0`、`latest=0.77.0`；三包 `0.81.0` 均带 `dist.attestations.provenance.predicateType=https://slsa.dev/provenance/v1`。
- **CI artifact 与 registry `npm pack` 逐字节一致 3/3**（`evidence/registry-fresh/ci-vs-registry-sha256.txt`）：
  - `lmzhen-dsh-evolution-0.81.0.tgz`：CI/registry **881,183 B**，sha256 `d1ffe34cadc382fe237508b8b9c886f76c1278e0b061a600bef5e1fe33f3124b`。
  - `lmzhen-dsh-evolution-all-0.81.0.tgz`：**5,582 B**，sha256 `3f9459238450e39c5cafa5d7f4a57a7d6354213c1667c4086b0523be63486281`。
  - `lmzhen-dsh-evolution-host-0.81.0.tgz`：**4,222 B**，sha256 `0af462c576aa06c5b7c23b830561301d4cca227c0756c02a3f1096a5a84d6214`。
  - 说明：本地 Windows 候选 runtime 为 881,556 B（sha `7fa90513…`），Linux CI 重打包为 881,183 B（差 373 B），all/host 字节相同；发布哈希以 CI/registry 为准，不使用本地候选哈希冒充 CI。

## 2. registry fresh — all 形态（真实 0.4.0-rc.1 CLI + 公共 registry.npmjs.org）

- 隔离环境：全新 `DSH_HOME=D:\dsh\_lab\aux-probe\home-pub-081`（profile `labweb` 由默认 web 新建；独立 pnpm store 目录 `pnpm-store-pub-081`），无本地 tarball/overrides；`dsh plugin --profile labweb add @lmzhen/dsh-evolution-all@0.81.0 --save-exact` → **exit 0**；profile `package.json` 仅依赖 `@lmzhen/dsh-evolution-all: 0.81.0`，bundles 为 base/web-app/all；installed runtime `@lmzhen/dsh-evolution` **0.81.0**、`engines.dsh=0.4.0-rc.1`；`--dump-config` 解析到 **12 个家族行名**（runtime + 10 能力行 + 裸根 UI `@lmzhen/dsh-evolution`）。证据：`evidence/registry-fresh/install.log`、`profile-package.json`、`dump-config.log`。
- 启动与真实模型（lab-only profile 设置 `danger-full-access`、review intervals=1/cadence/errors/wakeInject，真实 DeepSeek key 仅环境注入不落盘）：标准 preset 单回合提示模型用 `read` 读 `hello.txt` 完成 1 个 turn → aux review `run_72969d5153814d2a`（session `session-37ccc312-28c3-4a9e-88eb-f7691224e486`）**completed**；2 请求，trace round 1 `inputTokens=1262` / **`cacheReadTokens=13056`**，round 2 `inputTokens=182` / **`cacheReadTokens=14464`**；合计 usage `{inputTokens:1444, outputTokens:431, cacheReadTokens:27520}`；report artifact 2,258 B；父会话 31 行 / 1 turn（maxSeq 29），无 review 提示/assistant/tool 追加，无 completed 通知（errors 默认）；`review.state` `lastTurn=1,pendingDebt` 已清空。证据：`evidence/registry-fresh/real-model-aux-report.json`、`real-model-aux-session-summary.txt`、`real-model-aux-snapshot.json`。

## 2b. 发布后 web 端真机补测与上下文压缩兼容性（2026-12-29）

- **web 端升级**：生产 web 平面（3080，`DSH_HOME=D:\dsh-homes\web`，profile `web`，global `@deepseek-ai/dsh@0.4.0-rc.1`）原为 `@lmzhen/dsh-evolution-all@0.80.0` 且 `review` 因事故被禁用。备份 profile 配置（`D:\dsh\_lab\web-081-backup`）后，停止 3080 web 宿主（仅 web，不动桌面 host/本会话），通过 DSH CLI 从公共 registry 安装 `@lmzhen/dsh-evolution-all@0.81.0`（installed runtime 0.81.0，profile 仍保留 `ds-harness-remote`），临时开启 review（lab 参数 intervals=1/cadence/errors/wakeInject，model 为 profile 原有 `deepseek-account/deepseek-flash`）进行真机测试；测试后恢复稳定配置并重启 3080 web 宿主（PID 218916），当前 web profile review 为 **启用状态、bundle 默认配置**（`reviewEnabled=true`、`aux`、`sessionScoped=true`、默认 10 次间隔、`errors`、`wakeInject=true`），12 个家族行正常（`evidence/web-081/stable-dump-config.log`、`stable-profile-patch.yml`）。临时探测文件 `D:\dsh-web\hello-081.txt` 已删除；桌面端/profile 全程未触碰。
- **真实模型成功路径**（web RPC session/create+prompt，标准 preset 单回合 `read` `hello-081.txt`）：会话 `session-3f133e42-7167-4429-92af-db07b7ab2f4c` → aux `run_d86ed1b05bbc49a3` **completed**，1 请求 `inputTokens=1182` / **`cacheReadTokens=13184`**；父会话 1 turn（30 lines, maxSeq 28），无 review 追加、无 completed 通知；review.state `lastTurn=1,pendingDebt` 清空（`evidence/web-081/success-review-report.json`、`success-snapshot.json`、`real-model-session-summary.txt`）。
- **上下文压缩兼容（真实 `/compact`）**：对同一标准会话经 web RPC `commands/execute /compact` 手动压缩 → `Compacted 7 history items (~1284 tokens)`；日志 `compaction/start`、`compaction/summary`（`shadowedRange 8-25`、`shadowedSeqs 7`、`shadowedTokenCount 1284`；摘要调用 usage `inputTokens=170` / **`cacheReadTokens=13184`**，deepseek-account/deepseek-flash）、`user/message surfaceOp:{op:'replace',startSeq:8,endSeq:25}`（sourceKind `compact-checkpoint`）、`compaction/end`。随后 turn 2：`system/message` 重建（seq40 replace）、新用户消息、`request/header reason:'series'`（header 同 `deepseek-account/deepseek-flash/high/maxTokens=256000`，37 tools）→ 父请求完成；回合结束 aux `run_bbb8a6b8f2334bf2` **completed**，1 请求 `inputTokens=1266` / **`cacheReadTokens=13440`**（`evidence/web-081/post-compaction-review-report.json`、`compaction-session-events.txt`、`compaction-summary-event.json`、`post-compaction-snapshot.json`）。结论与源码逐行分析见 [COMPACTION-COMPATIBILITY.md](COMPACTION-COMPATIBILITY.md)：平台 compaction 以 `surfaceOp replace` 替换旧历史并在下一请求前以 `request/header reason:'series'` 重置工具历史、重建 system；回合内压缩后父最后请求就是新前缀，aux 在 turn/end 冻结同一 `requestHeader/deriveMessages/toolHistory`，前缀缓存可命中；压缩 replacement 导致的冷失效由父压缩后首请求承担，aux 不额外制造冷 miss。
- **web 端失败路径**：临时 `reviewTimeoutMs=1`、`cadence` 重启 3080 后，新会话 `session-0692efd6-b3fc-4109-8f25-0a62954a97ce` 单回合 `read` → review `run_86ac4e1365a84c82` **timeout/failed**；`followup` 投递 1 次通知 `self-improvement review (combined): timeout.`，父会话 2 个 turn（38 lines, maxSeq 36），20s 后新增 review run 仍为 1、`review.state` `lastTurn=1,pendingDebt={memory:true,skill:true}` 保留、无第二次通知（`evidence/web-081/failure-snapshot.json`、`failure-session-summary.txt`）。
- **web UI**：headless Chrome 1440×1000 打开 3080，认证登录 303 / 首页 200，点击「能力进化」打开工作台后切到「复核」页：显示「自动复核已开启」「上次复核 2026-12-29 08:03」，**0 console error / 0 exception**（`evidence/web-081/ui-check.json`、`workbench-081.png`）。

## 3. 发布后未验/已知边界（不得省略）

- registry fresh 验收做了 all 形态安装 + 单回合成功路径 + 真实 `/compact` 后 aux 缓存验证 + web 失败路径 + web UI 加载；未重跑：host-only 安装/启动、10 页 UI 全量逐项点击（仅工作台/复核页加载）、桌面端、旧功能 0.4 全链路（审批/TTL/白名单写入/迁移器）、真实模型预注册 A/B。发布记录/包外行为未变：同一 tag 树 CI 的 build 测试/门禁全绿，未声称这些未验项已通过。
- **生产 Web profile**：已升级 0.81.0 并恢复 `review` 启用（bundle 默认配置）；事故遗留会话 `7efb5c1d…` 的 `pendingDebt` 与 133 个历史失败 run/report 未清理（未动用户历史数据）。**桌面端 profile** 的 `review` 仍保持事故止损时的禁用状态，本轮未触碰；恢复时需先还原桌面被止损压掉的 `reviewSkillInterval:100`/`reviewMemoryInterval:100` 并处理残留 pendingDebt（另行操作）。
- G09–G12 未签、G11 历史夹具仍 FAIL（与此前版本一致）；host-only 形态与 desktop 仍按既有边界（desktop Web-only waived）。
- 残余行为边界：失败无额外熔断配置（失败保留债务，在下一个真实 completed 回合重试并最多一条短通知）；通知回合的 assistant 回复仍入父会话历史（长度取决于父模型）；P2 未修项见 `INDEPENDENT-PRINCIPLES-REVIEW.md` Round 1。

## 4. 证据索引

- `evidence/registry-fresh/`：`ci-run.json`、`ci-jobs.json`、`ci-gates.json`、`ci-dist/`、`ci-vs-registry-sha256.txt`、`install.log`、`profile-package.json`、`dump-config.log`、`real-model-aux-report.json`、`real-model-aux-session-summary.txt`、`real-model-aux-snapshot.json`。
- `IMPLEMENTATION-EVIDENCE.md`、`INDEPENDENT-PRINCIPLES-REVIEW.md`、`evidence/`（全量测试、门禁、预算、冻结/资产、sha256、lab 本地包成功/失败证据）。
