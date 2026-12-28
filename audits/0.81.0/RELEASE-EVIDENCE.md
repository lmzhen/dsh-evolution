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

## 3. 发布后未验/已知边界（不得省略）

- 未在 registry fresh 上重跑：host-only 安装/启动、10 页 UI 全量点击、失败路径（失败路径在最终本地 tarball 同源码上实跑：`reviewTimeoutMs=1` + `both` → 通知 1 次且 20s 无二次 review、pendingDebt 保留；另由负例测试覆盖平台上下文叠加场景）、桌面端、旧功能 0.4 全链路（审批/TTL/白名单写入/迁移器/10 页交互）、真实模型预注册 A/B。发布记录/包外行为未变：同一 tag 树 CI 的 build 测试/门禁全绿，未声称这些未验项已通过。
- 生产 Web/桌面端 profile 的 `review` 配置仍保持禁用状态（此前事故止损），本轮未触碰；恢复需先还原桌面被止损压掉的 `reviewSkillInterval:100`/`reviewMemoryInterval:100` 并处理残留 pendingDebt（另行授权/操作）。
- G09–G12 未签、G11 历史夹具仍 FAIL（与此前版本一致）；host-only 形态与 desktop 仍按既有边界（desktop Web-only waived）。
- 残余行为边界：失败无额外熔断配置（失败保留债务，在下一个真实 completed 回合重试并最多一条短通知）；通知回合的 assistant 回复仍入父会话历史（长度取决于父模型）；P2 未修项见 `INDEPENDENT-PRINCIPLES-REVIEW.md` Round 1。

## 4. 证据索引

- `evidence/registry-fresh/`：`ci-run.json`、`ci-jobs.json`、`ci-gates.json`、`ci-dist/`、`ci-vs-registry-sha256.txt`、`install.log`、`profile-package.json`、`dump-config.log`、`real-model-aux-report.json`、`real-model-aux-session-summary.txt`、`real-model-aux-snapshot.json`。
- `IMPLEMENTATION-EVIDENCE.md`、`INDEPENDENT-PRINCIPLES-REVIEW.md`、`evidence/`（全量测试、门禁、预算、冻结/资产、sha256、lab 本地包成功/失败证据）。
