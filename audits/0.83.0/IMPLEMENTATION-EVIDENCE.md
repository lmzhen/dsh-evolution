# 0.83.0 平台线升级实现与验证证据

- 日期：2026-12-30；状态：**已发布**（tag `v0.83.0`）；发布证据见 [RELEASE-EVIDENCE.md](RELEASE-EVIDENCE.md)。
- 上游：DSH **0.4.0-rc.2**（tag `dsh-v0.4.0-rc.2`，commit `29eacede0b60be1d4943f53ab40854d55a207ffd`）；官方源码包 `tag-ghproxy.tar.gz` 58,180,891 B，sha256 `030fb396ba6147adb8c4a1a6861fd848cdef604b8234417d857eca00b54311f8`，解压于 `D:\dsh\_lab\dsh-040-rc2-source\extract\deepseek-harness-dsh-v0.4.0-rc.2`（与 GitHub tag tree 逐文件核对，`packages/**` 源码一致，差异仅符号链接/3 个 Windows `.cmd` 包装文件）。
- 家族版本：`0.83.0`（根/三包/`FAMILY_VERSION`/`RELEASE_VERSION`/gen-registry/expiry registry/freeze ledger）。`v0.82.0` tag 未移动。
- 上游变化：[upstream-rc2-changes.txt](evidence/logs/upstream-rc2-changes.txt) — rc.1→rc.2 共 587 个文件；平台包源码仅 10 个文件：
  - `packages/util/file-operations/src/index.ts`（POSIX 新建文本文件 0644，受 umask 约束；行为变化，非接口）；
  - `packages/client/ui-chat/` 6 个文件（turn-tail 分叉按钮/消息操作 UI）；
  - `packages/client/ui-layout/src/client/AppFrame.tsx`、`packages/client/ui-sidebar/src/client/SidebarRoot.tsx`、`packages/client/ui-sidebar-right/src/client/shell/SidebarRight.tsx`（Windows 标题栏/侧栏布局，内部实现）。
  - 448 个 `packages/**/package.json` 为版本号变更（0.4.0-rc.1→0.4.0-rc.2）；我们直接 import 的平台包（`dsh-atomic-write`、`schemastery`、`dsh-client-ui-primitives/client` 等）源码未变。12 个平台契约锚点包中 `@deepseek-ai/dsh-client-ui-layout` 与 `@deepseek-ai/dsh-client-ui-sidebar` 有内部 UI 源码变化（`AppFrame.tsx` 的 Windows caption 布局、`SidebarRoot.tsx` 的 `windowsTitlebar` class）；二者导出的契约 marker/注入面未变、G05 锚点检查全部通过，且插件不直接 import 这些内部组件（仅通过 `dsh.client.inject` 注入包并在客户端 slot 中挂载）。

## 1. 改动范围

- `platform-line.json`：version/floor/cohort `0.4.0-rc.2`，previousAnchor `0.4.0-rc.1`，contract 1，npmTag `next`。
- 根/三包 `package.json`：version `0.83.0`；`engines.dsh` `0.4.0-rc.2`；平台依赖由 prepare-release 按 platform-line 改写为精确 `0.4.0-rc.2`。
- `packages/evolution/src/client/workbench/settings/install-scope.ts` `FAMILY_VERSION`、`packages/scripts/_lib/release-common.mjs` `RELEASE_VERSION`、`gen-registry.json` familyVersion、`tests/client/contract.test.ts` 断言 → `0.83.0`。
- `packages/scripts/verify-platform-contract.mjs`：`PLATFORM_VERSION` 与注释 → `0.4.0-rc.2`；12 个冻结锚点内容与 rc.2 源码一致，未改锚点事实。
- `expiry-registry.json`：target `0.83.0`；migrator `migrate-v1-e2` 续期至 `0.84.0`（显式债务，零 waiver，保留既有迁移能力）；`gates.json` G04/G05/G08 元数据同步。
- `freeze/ledgers.json`：scope version `0.83.0`，重基线 `install-scope.ts` 哈希（`8b974fa4…` → `4e6ada46…`）；freeze 130/130。
- 文档：`packages/evolution{,-all,-host}/README.md`、`docs/README.md`、`docs/getting-started.md`、`docs/features.md`、`docs/configuration.md`、`docs/tools.md`、`docs/security-and-operations.md`、`docs/developer/{architecture,development}.md`、`packages/scripts/README.md` 更新到 0.83.0 / 0.4.0-rc.2 并刷新当前版本口径；历史发布记录保留。
- **没有产品业务逻辑改动**（仅平台线/版本/契约/测试/文档/元数据）。

## 2. 自动验证

- **G05 对 rc.2 精确源码**：exit 0、violations 0、anchors `verifiedAgainstSource=true`、`checks=12`（[g05-083-rc2.json](evidence/logs/g05-083-rc2.json)）。
- **rc.2 构建**：在 `D:\dsh\_lab\evolution-1.0\overlay-083-rc2`（rc.2 精确 tarball 解压 + `ci-overlay` family + 依赖链接）执行 `build-lib --force` **exit 0**：gen 24 locale + 2 patches（version 0.83.0）、`tsc -b`、tsdown、client bundle 899,675 B（[build-lib-083.log](evidence/logs/build-lib-083.log)）。
- **打包**：`prepare-release --scope @lmzhen --version 0.83.0` exit 0，0 audit violation；manifest platformLine `0.4.0-rc.2`（[prepare-release-083.log](evidence/logs/prepare-release-083.log)、[tarballs-sha256.txt](evidence/logs/tarballs-sha256.txt)）：
  - runtime `lmzhen-dsh-evolution-0.83.0.tgz` **881,066 B** sha256 `849126d4a03397b2e2b477e837a955b3f0bd100782370cd0fa1d8990a22f807b`；
  - all `lmzhen-dsh-evolution-all-0.83.0.tgz` **5,760 B** sha256 `d95be8fa43a32545c60b8d8fee6d716307b6a3d20c54d03b0c924c1727977316`；
  - host `lmzhen-dsh-evolution-host-0.83.0.tgz` **4,382 B** sha256 `2164b71781d77dc22c2c89415c49b161c0b9df66f45c7b09b532f547f09dced5`。
- **全量测试**：**666 tests / 666 pass / 0 fail / 0 skip**（[tests-full-083.log](evidence/logs/tests-full-083.log)；rc.2 平台源码环境）。
- **门禁 G01–G08**：**8/8 PASS**（G05 live 12 checks、G06 259 implemented/95 deleted、G07 25/25 anchors killed、G08 3/3 tarballs files 348/13/13 all=12/host=8；[gates-G01-G08-083.log](evidence/logs/gates-G01-G08-083.log)）。
- **冻结/资产**：freeze 130/130（[freeze-083.log](evidence/logs/freeze-083.log)）、assets exit 0（[assets-083.log](evidence/logs/assets-083.log)）。
- 独立审查（仅 P0/P1）：见 [INDEPENDENT-PRINCIPLES-REVIEW.md](INDEPENDENT-PRINCIPLES-REVIEW.md)。

## 3. 真实 rc.2 宿主验收

- 环境：DSH CLI `@deepseek-ai/dsh@0.4.0-rc.2`（`node bin.js --version` → `0.4.0-rc.2`；安装时省略 optional 导致启动缺 `node-addon-require-builtin-win32-x64-msvc`，补装 `0.1.10` 后正常）；隔离 `DSH_HOME=D:\dsh\_lab\aux-probe\home-083-rc2`、profile `lab083`，从本地 `lmzhen-dsh-evolution-all-0.83.0.tgz` 安装（`@lmzhen/dsh-evolution` 与 `-all` 均为 `0.83.0`、`engines.dsh=0.4.0-rc.2`）；Web 宿主端口 50860、`--no-open`、真实模型 `deepseek-official/deepseek-flash`（standard preset）。
- 装配：`--dump-config` 确认 12 个 `@lmzhen/dsh-evolution` 行（runtime、memory、skills、skill-authoring、skill-search、skill-health、review、evolution-approval、curator、merge、maintenance、ui）；review 行 `reviewMode=aux`、`reviewNotice=errors`、`reviewWakeInject=true`、`reviewMaxRounds=12`、`reviewMaxToolCalls=50`（[dump-config-083rc2.log](evidence/lab-rc2/logs/dump-config-083rc2.log)）。
- 真实模型辅助复核写技能：父会话 `session-8bba2fe2-7f42-4a5e-97bf-23c99900297f` 只读 `hello.txt` 并教授“DSH 插件修改 review 代码后须跑定向测试并核对 freeze ledger 哈希”的可复用流程；aux run `run_94675593d5264faf` `completed`（kind combined、trigger cadence），3 次请求 / 4 次工具调用，usage input 1350 / output 1927 / cacheRead 44800 / cacheWrite 0，`cacheMiss=false`、`cacheReuseRatio=0.9262`；`skillsChanged=["dsh-review-change-verification"]`、`memoryChanged=false`；动作：`skill_manage list` ok、`skill_manage inspect dsh-doc` error（隔离全新 home 无该技能）、`skill_search` ok、`skill_manage create dsh-review-change-verification` ok（[083rc2-write.report.json](evidence/lab-rc2/logs/083rc2-write.report.json)、[083rc2-write.driver.log](evidence/lab-rc2/logs/083rc2-write.driver.log)）。
- 落盘与父会话无污染：Vault commit seq 1 创建 `skills/dsh-review-change-verification/SKILL.md`（blob `acb7a2f6…`，988 B），物化于 `home-083-rc2/evolution/skills/dsh-review-change-verification/SKILL.md`（副本 [dsh-review-change-verification.SKILL.md](evidence/lab-rc2/dsh-review-change-verification.SKILL.md)）；父会话 1 turn、2 条 assistant 消息、`REVIEW_SOURCED=[]`（[083rc2-parent-analysis.txt](evidence/lab-rc2/logs/083rc2-parent-analysis.txt)、[session.v4.jsonl.zstd](evidence/lab-rc2/session-8bba2fe2-7f42-4a5e-97bf-23c99900297f.session.v4.jsonl.zstd)）。证据索引 [evidence/lab-rc2/README.txt](evidence/lab-rc2/README.txt)。
- registry fresh 0.83.0 安装 + 真实模型验收结果见 [RELEASE-EVIDENCE.md](RELEASE-EVIDENCE.md) §3 与 [evidence/registry-fresh/README.txt](evidence/registry-fresh/README.txt)。

## 4. 未验/边界

- 桌面端真实升级/重启验收沿用用户 2026-11-18 Web-only 口径 waived（DCR-G6-1）；本轮不以桌面端为发布条件。
- 长会话 v4-pro 新协议端到端未单独重跑（0.82.0 已记录边界）；平台附件复制与 `AttachmentError` 分类为上游/运维前置。
- G09–G12 未签；G11 历史夹具 FAIL（历史）。
