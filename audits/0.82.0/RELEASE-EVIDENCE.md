# 0.82.0 发布与发布后证据

- 日期：2026-12-29；状态：**已发布并完成发布后验收**。
- 发布提交：`55181fab77ecc64b51e4396831615c230afd7f84`（`evolution-1.0`）；annotated tag `v0.82.0`（tag object `5cee879cdfc001116b23c80daef7e4780bb91135`），发布后未移动；post-tag 仅文档/证据回填。
- CI：GitHub Actions run **52447435013** 整体 `success`（build job `162245009878`、publish job `162246336886`；`npm-publish` environment `20016144300` / deployment `8921687876` 按用户授权批准）。tag push 时 build 绿；独立审查此前已 PASS（[INDEPENDENT-PRINCIPLES-REVIEW.md](INDEPENDENT-PRINCIPLES-REVIEW.md)）。

## 1. 发布产物与 registry

- 三包 `next=0.82.0`、`latest=0.77.0`（all 另有历史 `boot=0.0.0`）；三包均带 SLSA attestations（`https://registry.npmjs.org/-/npm/v1/attestations/@lmzhen%2fdsh-evolution{,-all,-host}@0.82.0`）。
- CI artifact 与 registry `npm pack` **3/3 字节一致**（[ci-vs-registry-sha256.txt](evidence/registry-fresh/ci-vs-registry-sha256.txt)）：
  - runtime `lmzhen-dsh-evolution-0.82.0.tgz` **881,051 B** sha256 `72693542f59b64510a9575325e1d6c384a220ea74179a551db2f6a525611e4ac`；
  - all `5,743 B` sha256 `e81799b5089e4f3369c7800f5ef90a2091b07fd00de51bb2107b043d42b40330`；
  - host `4,356 B` sha256 `f9e061a74ba60f92063c44dcc98b9cd6eb94c7963361383d35292e0e6cdc2818`。
- 本地 Windows 候选 runtime 881,045 B（sha `52071c56…`），与 Linux CI 差 6 B；发布哈希以 CI/registry 为准。

## 2. Registry fresh 安装（全新 home + profile）

- 全新 `D:\dsh\_lab\aux-probe\home-pub-082`、profile `labweb`（bundles `base`/`web-app` + 从 registry `add @lmzhen/dsh-evolution-all@0.82.0`，未使用本地 tarball/override）；安装 exit 0（[pub082-install.log](evidence/registry-fresh/pub082-install.log)）；installed runtime `@lmzhen/dsh-evolution@0.82.0`、all `0.82.0`；`--dump-config` exit 0，进化行 12 条、review 行生效（[pub082-dump.log](evidence/registry-fresh/pub082-dump.log)）。
- 真机（全局 DSH 0.4.0-rc.1 Web，端口 50850，真实 DeepSeek key 仅环境注入，`deepseek-official/deepseek-flash`，standard preset）：aux `run_ebfbbfd93b974fa3` **completed**，**4 请求 / 5 次工具调用**：`skill_search`×2 ok、`skill_manage list` ok、`memory remove` ok、`skill_manage create` target `dsh-plugin-change-verification` ok；报告 `memoryChanged=true`、`skillsChanged=["dsh-plugin-change-verification"]`、`unresolved=[]`；vault commit `seq=3` 写入 `skills/dsh-plugin-change-verification/SKILL.md`（1,313 B，blob `11cbfc044d6c2c5d…`）。trace 首轮 `inputTokens=1021` / `cacheReadTokens=14208`（父最后 assistant `cacheReadTokens=14080` / `input=146`），末轮 `cacheReadTokens=16896`；`cacheMiss=false`、`cacheReuseRatio=0.933`；父会话 `REVIEW_SOURCED=[]`、1 turn（1 次初始 request）、无通知（[drive-pub082-write.log](evidence/registry-fresh/drive-pub082-write.log)、[pub082-write.report.json](evidence/registry-fresh/pub082-write.report.json)、[session-write-summary.txt](evidence/registry-fresh/session-write-summary.txt)）。
- 结论：发布后的 registry fresh 0.82.0 真机上，真实模型 aux **调用工具创建了 Skill**（用户口径的完整可用性），同时验证多轮工具回放、文本 JSON 报告、缓存复用、父会话无污染。

## 3. 隔离 lab（同包、同模型、另一 home）

- `home-v082a` 使用本地 0.82.0 tarball + 真实模型 standard preset：
  - 成功无操作 `run_e651759f2aba4fa3` completed（1 请求，cacheRead 13,056 / input 1,107，ratio 0.9218，`cacheMiss=false`）；
  - 工具读取 `run_df4ab5fa6bac4e41`（2 轮 / 1 `skill_manage inspect`，ratio 0.9434）；
  - **aux 写 Skill** `run_8e22496e4d234728`（5 轮 / 4 次执行：`skill_search`、`skill_manage inspect`、`skill_manage list`、`skill_manage create` `dsh-plugin-review-verification`；`pwsh`×1、`glob`×2 被 allowlist 拒绝 `not-allowed`；`skillsChanged=["dsh-plugin-review-verification"]`；commit `seq=2`；ratio 0.929；父会话 `REVIEW_SOURCED=[]`，1 turn / 1 read）。证据见 [evidence/lab](evidence/lab)；实际技能文件 `home-v082a/evolution/skills/dsh-plugin-review-verification/SKILL.md` 1,318 B blob `90cc64229842f3a0…`。

## 4. 生产 Web（D:\dsh-homes\web）升级与复验

- `profile web`：`@lmzhen/dsh-evolution-all` 从 `^0.81.0` 升到 `^0.82.0`（`dsh plugin --profile web add @lmzhen/dsh-evolution-all@0.82.0` exit 0；installed all/runtime 0.82.0；[web082-install.log](evidence/web-082/web082-install.log)）。
- 临时 review 阈值 patch（`web082-review.patch.yml`，仅用于本次复验、已撤）重启 3080；真实模型 `deepseek-account/deepseek-flash` standard 单回合读文件：aux `run_53d327f434334139` **completed**，1 请求、文本 JSON 无操作报告，`cacheReadTokens=13440` / `inputTokens=1101`、`cacheMiss=false`、`cacheReuseRatio=0.9243`；父会话 last usage `cacheReadTokens=13312` / `input=226`、1 turn、`REVIEW_SOURCED=[]`、无通知（[drive-web082-success.log](evidence/web-082/drive-web082-success.log)、[web082-success.report.json](evidence/web-082/web082-success.report.json)、[session-summary.txt](evidence/web-082/session-summary.txt)）。
- 复验后恢复稳定配置（不带临时 patch）并重启 3080：新 PID `290388`，port 3080 listening。测试未向用户真实技能库写入测试技能（生产 Web 仅跑无操作真实模型路径；写技能 E2E 在 registry fresh 与隔离 lab 完成）。

## 5. 未验/边界

- 平台附件复制与 `AttachmentError` 分类/重试仍为上游/运维前置（本仓库未改平台）。
- 长会话 v4-pro 新协议端到端（经过插件 aux 循环）未单独重跑；设计探针（0.81.0）已证明两种模型路由的请求形状缓存，lab/registry 真机已验证 flash 多轮缓存与写路径。
- G09–G12 未签、G11 历史夹具 FAIL（历史）；桌面端未触碰（桌面仍 0.80.0 / 用户口径未测）；生产 Web 的写技能真机测试未在用户真实技能库执行（避免污染）。
