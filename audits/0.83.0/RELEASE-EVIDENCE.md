# 0.83.0 发布与验收证据

- 日期：2026-12-30；状态：**已发布**（DSH 平台线 `0.4.0-rc.2`；npm `next`）。
- 发布提交：`d211d280514581213bf3614166324456868df6af`（`feat(platform): adapt to DSH 0.4.0-rc.2 and release 0.83.0`）；annotated tag `v0.83.0`（tag object `6b4bc44376ea36415f1144fc71f8b2d46db476e8`，发布后未移动）；分支 `evolution-1.0`。
- 推送方式：本机无法直连 `github.com:443`（全局 git 代理 `127.0.0.1:7897` 不可达），经 GitHub Git Data API 上传 53 个新 blob、创建树 `39a03a7d0a0a1f73ad9690c2efaab53522e7eb42`、提交 `d211d280…` 与 tag 对象 `6b4bc443…`，更新 `refs/heads/evolution-1.0` 并创建 `refs/tags/v0.83.0`；API 返回的 tree/commit/tag SHA 与本地逐项一致（`D:\dsh\_lab\aux-probe\gh-api-push-083.log`）。

## 1. CI 发布

- GitHub Actions run **52766194640**（workflow `release`，event `push`，head `v0.83.0` / `d211d280…`）：整体 `success`（创建 2026-12-30T14:06:06Z，完成 14:14:28Z；<https://github.com/lmzhen/dsh-evolution/actions/runs/52766194640>）。
- build job `163319071348`（`build + verify release`）success（14:06:14Z → 14:09:45Z）：按 `platform-line.json` 动态 checkout 上游 `dsh-v0.4.0-rc.2`、安装冻结 lockfile 依赖、构建并打包三包、全量单测、G01–G08、上传 artifacts；全部步骤 success。
- publish job `163321196770`（`publish to npm (OIDC trusted publishing)`）success（14:10:58Z → 14:14:27Z）：`npm-publish` environment `20016144300` / deployment `8960642029` 按用户授权批准后发布，三包按 release order 发布并等待 registry 可见。
- artifacts：`evolution-dist` id `18247777303`、`evolution-gates` id `18247488415`，已下载到 `D:\dsh\_lab\aux-probe\ci-artifacts-083`。

## 2. Registry

- dist-tags：`@lmzhen/dsh-evolution` `latest=0.77.0` `next=0.83.0`；`@lmzhen/dsh-evolution-all` `boot=0.0.0` `latest=0.77.0` `next=0.83.0`；`@lmzhen/dsh-evolution-host` `latest=0.77.0` `next=0.83.0`。
- 三包 `0.83.0` 均带 SLSA provenance attestations（`dist.attestations.url` + `predicateType=https://slsa.dev/provenance/v1`；见 [evidence/registry-fresh/registry-attestations.txt](evidence/registry-fresh/registry-attestations.txt)）。
- CI artifact 与 registry `npm pack @0.83.0` 3/3 **字节一致**（[evidence/registry-fresh/ci-vs-registry-sha256.txt](evidence/registry-fresh/ci-vs-registry-sha256.txt)）：

| 包 | 大小 | sha256 | CI vs registry |
|---|---:|---|---|
| `lmzhen-dsh-evolution-0.83.0.tgz` | 881,070 B | `445605d2805872feb377f7dccf30e97f2bb89d3ccccf03a3fa5cdc36712ce09e` | 一致 |
| `lmzhen-dsh-evolution-all-0.83.0.tgz` | 5,760 B | `d95be8fa43a32545c60b8d8fee6d716307b6a3d20c54d03b0c924c1727977316` | 一致 |
| `lmzhen-dsh-evolution-host-0.83.0.tgz` | 4,382 B | `2164b71781d77dc22c2c89415c49b161c0b9df66f45c7b09b532f547f09dced5` | 一致 |

本地 Windows 构建的 runtime tarball 为 881,066 B / sha `849126d4…`（与 CI/registry 差 4 B，以 CI/registry 为准）；本地 all/host tarball 与 CI/registry 字节一致。CI manifest `platformLine` 为 `0.4.0-rc.2`、audit violations 0。

## 3. Registry fresh（DSH 0.4.0-rc.2，隔离 home）

- 全新隔离 `DSH_HOME=D:\dsh\_lab\aux-probe\home-pub-083`、profile `labweb`（仅种子 `cordis.patch.yml`/`cordis.yml` 与 `@deepseek-ai/dsh-web-app` bundle；安装前无任何进化包）；用 DSH `0.4.0-rc.2` CLI 执行 `plugin --profile labweb add @lmzhen/dsh-evolution-all@0.83.0 --save-exact`，从 npm registry 解析（[logs/pub083-plugin-add.log](evidence/registry-fresh/logs/pub083-plugin-add.log)）。
- 安装结果：`@lmzhen/dsh-evolution-all@0.83.0` + `@lmzhen/dsh-evolution@0.83.0`，`engines.dsh=0.4.0-rc.2`；profile 依赖写为 `"0.83.0"`（[profile-package.json](evidence/registry-fresh/profile-package.json)）；`--dump-config` 确认 12 个进化行（[logs/dump-config-pub083.log](evidence/registry-fresh/logs/dump-config-pub083.log)）。
- 宿主：DSH `0.4.0-rc.2` CLI、端口 50861、`--no-open`、真实模型 `deepseek-official/deepseek-flash`、`standard` preset。
- 真实模型辅助复核：父会话 `session-03403f77-bf17-421a-9ecb-0d452578d766` 只读 `hello.txt` 并教授可复用流程；aux run **`run_750755462abf4419`** `completed`（kind combined、trigger cadence），**6 请求 / 6 工具调用**，usage input 2046 / output 2363 / cacheRead 98304 / cacheWrite 0，`cacheMiss=false`、`cacheReuseRatio=0.9335`；`memoryChanged=true`、`skillsChanged=["dsh-review-change-verification"]`。动作：`skill_manage list` ok、`skill_manage inspect dsh-doc` error（隔离全新 home 无该技能）、`skill_search` ok ×2、`glob` not-allowed ×2（review 写入允许集拒绝）、`memory add user` ok、`skill_manage create dsh-review-change-verification` ok（[logs/pub083-write.report.json](evidence/registry-fresh/logs/pub083-write.report.json)、[logs/pub083-write.driver.log](evidence/registry-fresh/logs/pub083-write.driver.log)）。
- 落盘：Vault commits seq 1 `memory/USER.md`（blob `4a5f4ff1…`，214 B）、seq 2 `skills/dsh-review-change-verification/SKILL.md`（blob `838471b7…`，1098 B）；物化于 `home-pub-083/memories/USER.md` 与 `home-pub-083/evolution/skills/dsh-review-change-verification/SKILL.md`（副本 [USER.md](evidence/registry-fresh/USER.md)、[dsh-review-change-verification.SKILL.md](evidence/registry-fresh/dsh-review-change-verification.SKILL.md)）。
- 父会话无污染：1 turn、2 条 assistant 消息、`REVIEW_SOURCED=[]`（[logs/pub083-parent-analysis.txt](evidence/registry-fresh/logs/pub083-parent-analysis.txt)、[session.v4.jsonl.zstd](evidence/registry-fresh/session-03403f77-bf17-421a-9ecb-0d452578d766.session.v4.jsonl.zstd)）。证据索引 [evidence/registry-fresh/README.txt](evidence/registry-fresh/README.txt)。

## 4. 本地 rc.2 宿主（本地 0.83.0 tarball）

- 隔离 `home-083-rc2` / profile `lab083` 安装本地 all@0.83.0，12 行走查通过；真实模型 aux run `run_94675593d5264faf` completed（3 请求 / 4 工具调用，`skill_manage create dsh-review-change-verification` 落盘 commit seq 1，`cacheMiss=false`、ratio 0.9262），父会话 1 turn、`REVIEW_SOURCED=[]`。详见 [IMPLEMENTATION-EVIDENCE.md](IMPLEMENTATION-EVIDENCE.md) §3 与 [evidence/lab-rc2/README.txt](evidence/lab-rc2/README.txt)。

## 5. 独立审查

- 上下文独立子智能体 **PASS — no P0/P1 found**（[INDEPENDENT-PRINCIPLES-REVIEW.md](INDEPENDENT-PRINCIPLES-REVIEW.md)）；审查期间发现的 3 项文档/证据 P1 已逐条修正并复验关闭，P2 观察不阻塞发布。

## 6. 边界

- 生产 Web 宿主（端口 3080）当前为 DSH `0.4.0-rc.1` / 插件 0.82.0；0.83.0 的 `engines.dsh` 要求 `0.4.0-rc.2`，本轮未升级生产 Web 宿主与插件。
- 桌面端按用户 2026-11-18 Web-only 口径 waived（DCR-G6-1），未触碰。
- 长会话 v4-pro 新协议端到端未单独重跑；平台附件复制与 `AttachmentError` 分类为上游/运维前置；G09–G12 未签、G11 历史夹具 FAIL；真实模型预注册 A/B 未做。
- 本轮无业务源码改动，仅平台线/版本/契约/元数据/测试断言/文档变更。
