# REVIEW-RELEASE-078-R2：第二轮发布复核（0.78.0 / DSH 0.3.0-rc.5）

- 复核时间：2026-12-25 10:02（Asia/Shanghai）；对象：`D:\dsh\dsh-evolution-1.0` 未提交工作树（HEAD `1c1341825`，无 `v0.78.0` tag，npm 0.78.0 仍 E404，三包 `latest=0.77.0`）。
- 方式：只读复核；读取最新 diff、最终 dist/tarball、clean homes、`audits/0.78.0/`（含 `RELEASE-EVIDENCE.md`、`final-web`）、`ADJUDICATION.md`；未修改仓库、未跑测试/宿主/发布。唯一写入是本报告。
- 结论先行：**NO-GO（仅剩 1 个 P1：当前状态文档未刷全，仍有旧版“当前”声明/错误发布命令）；P0=0。P1-1（提前宣称已发布）已关闭；P1-3、P1-4（预发布边界内）已关闭；P2-2 已关闭。修掉 §2 的几行文档后即可 GO，文档不进冻结面/包体，无需重建或重跑测试。**

## 1. R1 逐项关闭情况

| R1 项 | R2 判定 | 依据 |
|---|---|---|
| P1-1 文档提前宣称“0.78 已发布/registry 已验收/旧证据冒充” | **关闭** | README/getting-started/features/development/三包 README/runbook/verification 顶部均改为“0.78.0 发布候选（未发布、未打 tag）；latest=0.77.0；0.78 发 next”；删除 r19 当 0.78 G09 的句子；候选 29/29 范围明确限定改动预览/技能详情；`RELEASE-EVIDENCE.md` 标“候选（tag 前）”，CI/registry 发布后回填；`audits/0.78.0/` 已可随 tag 提交。 |
| P1-2 Runbook/验收台账/当前文档停在旧版 | **未关闭（阻断，仅剩此项为 P1）** | runbook 顶部/通用指令、verification 当前节、getting-started rc.5、features 锚点确已修；但 `docs/README.md:82`、`docs/developer/development.md:43-44,51-56`、`docs/security-and-operations.md:3`、`docs/developer/architecture.md:3` 仍是旧“当前”声明（见 §2）。`development.md:51` 甚至仍给出 `--version 0.71.1` 的发布构建命令。 |
| P1-3 npm 通道错位 | **关闭（决策 B 已落地）** | `platform-line.json:10` `"npmTag":"next"`；`release.yml` 读 `npm_tag`→build output→publish env→`npm publish --tag "$NPM_TAG"`；wait 同时校验 `pkg@VERSION` 与 `pkg@NPM_TAG`；YAML 经解析成功；docs/包 README 全部写明 rc4 固定 0.77.0、rc5 装 `@0.78.0`/`@next`；runbook 写 promote/rollback。细节见 §3。 |
| P1-4 候选不是干净安装 / host 未验 | **关闭（预发布可实现边界内）** | 全新 `home-final-078-all`/`-host`：profile deps 只 all 或 host（file tarball）；lockfile 无 0.76/rc.4，leaf 0.78.0 + atomic-write/error 0.3.0-rc.5；`.modules.yaml` 指向新 home、prunedAt 9:49/9:50；installed 版本全对；dump 与 rc.4 fresh **0 diff**（12/8 行）；无 allow-version/compat 文件。真实 registry fresh 仍按计划发布后验（未完成，不得提前写“已通过”）。见 §4。 |
| P2-1 旧计数/注释/锚点 | **基本关闭，剩少量文字残留** | 9 文件 25 处源码 rc.4 注释已改 rc5（逐行 diff 均为注释/文档标签，无代码变更）；features 锚点→rc5；architecture 统计/G05 12/G07 25/G06 259-6-95 已更新；scripts README G07 25；`rc.4` 源码/测试 0 命中。残留：runbook 旧 tarball 大小、gates.json G08 一处 0.71.1、architecture client 上限等（见 §5）。 |
| P2-2 WP0 source anchor 被 skip | **关闭** | `full-tests.log:629-634` **626 tests / 626 pass / 0 skip / 0 fail**；`:89` WP0 rc5 source anchor 实际执行通过；`release.yml:109-112` 已设 `DSH_EVOLUTION_PLATFORM_SOURCE=${{ github.workspace }}/upstream/packages`。 |
| P2-3 expiry 0.79.0 显式债务 | **部分关闭（P2）** | `expiry-registry.json:3-4,10-11` 正确、G04 PASS；但 adjudication 称“runbook 说明”，实际 `docs/` 内无 `0.79.0` 字样、runbook 0.78 节未提；只有 `audits/0.78.0/RELEASE-EVIDENCE.md` 提到。建议在 runbook 0.78 节补一句。 |
| P2-4 证据留痕/覆盖边界 | **改善，余项 P2** | `clean-install-env.txt`、`host-start.log`（token 脱敏）、首轮失败日志/截图、最终 29/29 均归档；但 `local-registry.log` 只有 `listening 4873` 一行（无请求记录）、`runtime-078-pkg.json` 未随证据归档；host 仅 clean install + dump，未做 clean-install host 启动；首读失败根因未定位（见 §6）。 |

## 2. 唯一阻断项：P1-2 文档残留（NO-GO 原因）

三处仍把旧版本当“当前”，且 `development.md` 给出错误的发布命令；均位于 tag 会发布的活跃文档中：

1. `docs/README.md:82`：**“当前 npm 发布版：0.71.1（2026-12-19 …）”**，并称 r19 fresh 验收为当前；与同文件 `:27`（“当前源码 0.78 候选；npm latest 仍为 0.77.0”）及实际 npm（latest=0.77.0）直接矛盾。
2. `docs/developer/development.md:43-44,51,56`：`:44` “当前源码 40,273（0.71.1 准备中）、测试 19,813”；`:51` **发布构建命令仍为 `prepare-release … --version 0.71.1`，并称“版本常量当前统一为 0.71.1”**；`:56` 当前工作仍写 0.71.x。实际为 0.78.0/44,288/23,398/7,404。
3. `docs/security-and-operations.md:3`：**“当前工作树（0.71.1 已发布）”**；`:54` 仍以 0.71.1 作为当前边界结论。该文件在 `docs/README.md:75` 文档索引中。

同步建议（同批，P2 但顺手修）：`docs/developer/architecture.md:3` 开头仍是 “Evolution 2.0（0.71.0/0.71.1 已发布…）” 的旧当前简介；`:73` 写 `client<=7,500`，而 `verify-budget.mjs` 当前上限为 10,000（G01 client 8,192/10,000）。

**修法**：把上述三处当前状态改为与 `docs/README.md:27` 一致的口径（“0.78.0 发布候选/rc5；npm latest=0.77.0；0.78 发 next；0.71.1 等为历史”）；`development.md` 预算/命令改为 0.78.0/rc5、44,288/23,398/7,404/8,000、client≤10,000；历史 0.71/0.72 记录保留并明确标历史。**docs 不在 freeze、tarball 或源码范围内**，这些修改不需要重建/重跑 626 tests/G01–G08。改完即可签发 GO（我未发现其他 P1）。

## 3. Workflow 复核（P1-3，关闭）

- `.github/workflows/release.yml` YAML 可解析（PyYAML safe_load 成功；`on` 的 PyYAML 1.1 布尔化不影响 GitHub 1.2 解析）。`build.outputs` 新增 `npm_tag: ${{ steps.meta.outputs.npm_tag }}`；meta 步骤从 `platform-line.json` 读 `npmTag || 'latest'` 写入 `$GITHUB_OUTPUT`。
- publish job：`NPM_TAG: ${{ needs.build.outputs.npm_tag }}`，`npm publish "$DIST/$tarball" --tag "$NPM_TAG" --provenance --access public --registry https://registry.npmjs.org/`；wait 步骤同一 env，对每个包同时查 `npm view "$pkg@$VERSION" version` 与 `npm view "$pkg@$NPM_TAG" version`，两者都等于 VERSION 才退出；timeout 退出 1。逻辑正确；`--tag next` 不会把 latest 从 0.77.0 移走。
- `prepare-release`/`verify-release-artifacts` 对新增字段兼容：`release-common.readPlatformLine` 只投影 version/floor/cohort/path（`release-common.mjs:135-141`），`prepare-release` 只用 version/cohort（`prepare-release.mjs:105-110,163`），manifest `platformLine` 只写 version/floor/cohort，G05/G08 全 PASS；extras 不会被误判。
- P2 加固建议（不阻断）：`|| 'latest'` 对缺字段静默落到 latest，建议校验 `npmTag` 属于 `latest|next`，并对目标为 rc 的平台线要求显式非 latest；wait 步骤可加断言 “`latest` 仍等于上一版本/0.77.0”，当前只验 next。timeout 文案仍写“did not expose $VERSION”，可补 tag 名。

## 4. 最终产物、测试、门禁、干净安装核验（P1-4 关闭依据）

- **最终 dist**：`manifest.json` 0.78.0 / rc5；tarball：runtime **837,845 B** `03e5b156…`、all **5,308 B** `9156f608…`、host **4,153 B** `7b597746…`；我独立重算 size/SHA-256 与 manifest 一致；tarball 内 README 与当前 repo README 字节一致，package.json 为 release 重写形态（@lmzhen、engines rc.5、leaf 精确 0.78.0）。
- **tests**：`audits/0.78.0/evidence/full-tests.log:629-634`：626 / 626 pass / 0 skip / 0 fail；`:89` WP0 rc5 anchors 通过。**G01–G08**：`gates-G01-G08.log` 8/8 PASS；G05 `platform-source 12 checks`；G06 259/6/95；G07 25/25；G08 3/3、files 329/13/13、rows 12/8。G01 scripts 7,404/8,000，tests 23,398 行/626 declared，src 44,288；1 pending 是 docs 预算（overlay 未拷贝 docs；我另核 docs 13 文件/1,628 非空行，不超限）。
- **freeze/assets**：`freeze-check.json` 130 checked，changed/missing/approved 空；`assets-check.json` 31 checked、0 changed/missing/extra、11 retired；`freeze-rebaseline.json` 10 个变更文件 = install-scope + 9 注释文件；ledger 仍 1 行无换行、31,092 B；语义 diff 仅 scope.version + 10 个 sha256，无其它字段变化。
- **干净安装（关键反证已闭合）**：
  - `home-final-078-all/profiles/web/package.json:5` 仅 `@lmzhen/dsh-evolution-all` file tarball；`pnpm-lock.yaml:11-13,34-42,59,70-80` 显示 all file 0.78.0、leaf **0.78.0**、`dsh-atomic-write@0.3.0-rc.5`、`dsh-error@0.3.0-rc.5`、`schemastery@3.20.1`，无 0.76/rc.4 条目；`.modules.yaml:13-23,45,49,53` 为新 home、prunedAt 9:49:23、@lmzhen 指向 127.0.0.1:4873、virtualStoreDir 为新 home；实际 installed 全为 0.78.0/rc5。
  - `home-final-078-host` 同理：profile 仅 host file tarball；lockfile leaf 0.78.0 + rc.5 平台依赖；`.modules.yaml` 新 home；installed runtime/host 0.78.0/rc5。
  - `clean-all-dump-config.log` / `clean-host-dump-config.log` 与 rc4 fresh dump 逐行 0 diff；物理 1504/1487 行、非空 **1452/1435** 行（沿用 rc4 报告口径）；evolution 行 all 12（10 rows+runtime+bare root）/host 8（7 rows+runtime），无 extra rows。
  - 两个 home 均无 allow-version/兼容豁免文件；日志有 `[WARN] Issues with peer dependencies` 但 exit 0（与 0.77 安装同类，非新阻断）。
  - 限制：这是“本地 tarball + 本地代理提供未发布 leaf”的预发布干净安装，**不是**真实 registry 安装；`local-registry.log` 只有 listening，未留请求记录（P2），但 lockfile/installed 图与实际代理配置足以证明 leaf 是经 registry 语义解析而非手换。发布后必须用真实 registry fresh all/host 再验，且这是首次真正 registry 安装。
- **候选真机**：29/29 PASS、0 console error、57 requests、longtask `[50,71,76,74]` max 76ms；`final-web/acceptance.log`/`acceptance-results.json` 与摘要一致；范围仅改动预览/技能详情，未外推 settings/configForms/真实模型等。

## 5. 剩余 P2（不阻断，建议随文档修复一并清掉）

1. `docs/developer/release-runbook.md:130-132`：通用构建节的“0.78.0 候选实测”仍是旧产物 837,738/5,186/3,999 B，与 `:9` 最终 **837,845/5,308/4,153 B** 不一致；更新为最终值并注明注释/README 重建前旧值已废弃。
2. `packages/scripts/gates.json:114`：G08 purpose 末尾仍写 `bundles pin @lmzhen/dsh-evolution 0.71.1`（前半已改 `at --version`）；改为 `bundles pin @lmzhen/dsh-evolution at --version`。
3. `docs/developer/architecture.md:73`：`client<=7,500` 与当前 `verify-budget.mjs` 上限 10,000 / G01 8,192 不符；`docs/developer/development.md:43` 同。
4. expiry 显式债务未写进 runbook/Issue 口径（只在 `expiry-registry.json` 与 `RELEASE-EVIDENCE.md`）；在 runbook 0.78 节补一句“migrate-v1-e2 续期至 0.79.0，零 waiver，显式债务”。
5. `audits/0.78.0/RELEASE-EVIDENCE.md` §3 写 G01 的 1 pending “为 doc-links”，实际是 docs 预算未被 overlay 评估；doc-links 是另一被过滤 step。小措辞，建议纠正以免审计误读。
6. 证据补齐：把 `runtime-078-pkg.json` 与本地代理请求日志一并归档；`local-registry.mjs` 未保存请求日志的原因可注明。`host` clean home 只验证 install+dump，未启动；发布后 registry fresh 必须补 host 启动/8 行 active（或 `/evolution doctor`）证据。
7. 首读失败表述（见 §6）：runbook `:11` / RELEASE-EVIDENCE §5 把“判断为复制种子 SQLite shm/WAL 的首次读取瞬态，非可复现代码缺陷”写成结论；建议改为“疑似首次读取瞬态，根因未定位；同宿主后续 probe 与 29/29 复跑通过；发布后 fresh Vault 首读复验，若复现按 P1 处理”。

## 6. 候选首轮 `读取失败` 是否阻断：**不阻断，但不能关闭为已定位**

- 事实：首轮 Chrome 9:52:54 启动，9:56:11 在 `selectSkill('changes-edit')` 前失败，技能库显示“读取失败/重试”；截图与日志已归档（`final-web/acceptance-first-fail.log`、`failure-select.png`）。同一宿主（token 9:51:58，未见重启/换 home 证据）随后新浏览器 probe 正常，9:58:50 起 29/29 全过、0 console error。`home-final-078-all/evolution` 首轮期间 9:54:08 有初始化痕迹，种子 `state.db-shm`（32,768 B）与 `state.db-wal`（0 B）被一起复制。
- 判断：**非阻断**——无数据损坏/丢失；UI 有重试；失败后未改代码、未重建，probe 与完整 29/29 均过；0.78.0 相对 0.77.0 无业务源码变化，rc5 平台改动不触及 skills 读取；更像首次启动/首次读取瞬态（可能来自冷启动初始化时序或复制 shm/WAL，二者均未被日志证明）。仅凭现有证据把原因钉死在 shm/WAL 或断言“非可复现代码缺陷”不严谨。
- 发布条件：post-publish registry fresh 验收必须使用**全新 home + 独立/新 Vault（不要复制 `-shm`/`-wal`；若要 seeded 数据，用停写后的 SQLite backup 或只复制 `state.db` 后让 SQLite 重建）**，首次打开技能库即作为验收第一步，不先做 probe；若复现，按 P1/阻断处理（停止推广/回滚 next tag/发补丁），并在 Issue/证据中如实记录。候选证据以“首轮失败 + 复跑通过”事实入档，不隐藏。

## 7. 未验证项（发布后必须补）

- tag/CI：v0.78.0 annotated tag、GitHub build（626 tests incl WP0、G01–G08、freeze/assets、pack）、`npm-publish` 审批、OIDC/provenance、publish job。
- registry：三包 0.78.0 可见；`next=0.78.0`、**`latest` 仍=0.77.0**；tarball 字节=CI dist；attestations；publish 顺序 runtime→all→host；`npm view pkg@next version` 全为 0.78.0。
- registry fresh all/host：全新 home、无豁免、真实 registry 解析（leaf 来自 registry 而非本地代理/缓存）、all 12 行/host 8 行、启动/`/evolution doctor`/API、dump 与 rc4 0 diff；**all fresh 首读技能库**；host 启动。
- 发布后 Web：registry 新装 all + 隔离种子（规范复制）29/29 或至少改动预览 smoke；settings/configForms、locale、真实模型/PTC/memory/skill 工具、迁移、桌面端仍未验（沿用边界声明）。
- 回滚/推广演练：`next` 回指 0.77.0 或 `latest` promote 需 OIDC/凭据审批；勿移动 tag；post-publish 文档/证据回填（runbook 0.78 正式结果、RELEASE-EVIDENCE §7、Issue 37 回复）。

## 8. 最终签发

**NO-GO（当前树）；唯一阻断为 P1-2 文档残留（§2 的 3 个文件/4 处当前状态）。** P0=0；技术面/证据链 P1-1、P1-3、P1-4 均已关闭到预发布可实现边界，P2-2 关闭；P2 余项见 §5 不阻断。修掉 §2 列出的文档行（并可顺手清 §5 的 1–4 项）后即可 **GO**：无需重建 tarball、无需重跑 626 tests/G01–G08（docs/gates 文字不在 freeze/包体）。发布后按 §6/§7 首先做 registry fresh 首读与 dist-tag 校验；如首读复现或 `latest` 被移动，按阻断处理并回滚/补丁。
