# REVIEW-RELEASE-078-R3：最终签发确认（0.78.0 / DSH 0.3.0-rc.5）

- 时间：2026-12-25 10:17（Asia/Shanghai）；方式：只读复核；对象：`D:\dsh\dsh-evolution-1.0` 未提交工作树（无 `v0.78.0` tag；npm 0.78.0 未发布；`latest=0.77.0`）。未修改仓库/未跑测试/未发布；唯一写入是本报告。
- **结论：GO（允许打 tag `v0.78.0` 并按决策 B 发布到 npm `next`）。P0=0，P1=0，无剩余阻断。** R2 唯一阻断 P1-2 已关闭；P2 实质项已处理；发布后验收项按 §3 执行，不阻断 tag/publish。

## 1. P1-2 关闭核验（独立重读当前文件）

- `docs/README.md:82`：改为“当前 npm 发布线：latest=0.77.0/rc4；0.78.0 为发布候选、计划发 next；rc4 固定 0.77.0；rc5 装 @0.78.0/@next；registry fresh 发布后回填”。与 `:27` 及 npm 实际一致。
- `docs/developer/development.md:44,51,56`：当前 44,288/23,398/7,404；发布构建 `--version 0.78.0`，版本常量统一 0.78.0、平台线 rc5/npmTag next；当前工作写 0.78 候选/0.77 latest/待回填。`client≤10,000` 已改。
- `docs/security-and-operations.md:3,54`：改为 0.78.0 候选/rc5、latest=0.77.0、0.78 发 next；0.77.0 归为已发布历史。`docs/developer/architecture.md:3,73` 当前简介与 `client<=10,000` 已改。
- 旧当前声明扫描：`当前 npm 发布版：0.71.1`、`--version 0.71.1`、`当前工作树（0.71.1`、`当前源码 40,273`、`0.78.0 已发布` 在 docs/包 README 全部 0 命中；0.78 均为“发布候选/待发布”，历史 0.71/0.73/0.77 记录保留正确。
- 同批 P2：runbook `:131-133` 已更新为 837,845/5,308/4,153 B；runbook `:130` 与 verification `:14` 已写 expiry 0.79.0 显式债务；`gates.json:114` 已改 `bundles pin @lmzhen/dsh-evolution to --version`（无 0.71.1）；workflow wait 已加 `NPM_TAG != latest` 时 `@latest` 不得等于本版本的断言；首读失败措辞改为“疑似/根因未定位”，并写明旧尝试命中 pnpm 旧缓存、非最终 leaf。

## 2. 关键自查修正（pnpm 旧缓存）已独立核验，证据链闭合

- 新 home：`D:\dsh\_lab\rc5-audit\home-final2-078-all` / `-host`（profile deps 仅 all 或 host file tarball；`.modules.yaml` 为新 home，registry 指向 `127.0.0.1:4874`，prunedAt 02:09:32/39 UTC；无 allow-version/compat 文件）。
- 代理日志 `audits/0.78.0/evidence/scripts/local-registry-requests.log` 明确记录 02:09:28 `GET packument (/@lmzhen%2Fdsh-evolution)` 与 02:09:30 `GET tarball … 837845 B`；`runtime-078-pkg.json` 已归档。
- **字节核对（我独立重算）**：all home 与 host home 的 runtime `README.md/lib/client.js/lib/index.js/package.json` 4 项 SHA-256 与最终 `lmzhen-dsh-evolution-0.78.0.tgz` 全 match；all/host 包的 `README.md/lib/index.js/package.json` 全 match；installed README 已含“当前源码/发布候选版本：0.78.0”（非旧缓存）。
- lockfile/installed：leaf 0.78.0（无 0.76/rc.4 残留）、`dsh-atomic-write`/`dsh-error`=0.3.0-rc.5、schemastery 3.20.1；all 12 行 / host 8 行；`clean-*-dump-config.log` 与 rc4 fresh 逐行 **0 diff**（非空 1452/1435 行，物理 1504/1487 行）。
- **最终真机**：`audits/0.78.0/evidence/final2-web/acceptance.log` 首轮即 **29/29 PASS、0 FAIL、57 请求、0 console error**，longtask `[114,55,68,78,59]` max **114ms**；`acceptance-results.json` at 10:14:10，29 项全 ok；宿主 3153（token 脱敏 `host-start.log`）；完整旧失败保留在 `prior-attempt-first-load/`，未隐藏。
- 因此 R1 P1-4 的干净安装/无豁免/字节一致证据现已真实闭合；旧失败发生在命中旧 pnpm 缓存的非最终 leaf 尝试上，最终字节一致的 clean install 首轮通过。根因仍未定位（无 server/API/DB 错误日志），文档已按此表述，不再写“SQLite shm/WAL 定论/非可复现”。**不阻断**；发布后 registry fresh 仍须用全新 home + 干净 Vault（不复制 `-shm`/`-wal`）首开技能库复验，若复现按 P1/回滚处理。

## 3. 最终产物/门禁未回退（R3 复核）

- dist：runtime 837,845 B `03e5b156…`、all 5,308 B `9156f608…`、host 4,153 B `7b597746…`；size/SHA-256 与 manifest 一致。
- 626 tests / 626 pass / 0 skip / 0 fail（WP0 rc5 source anchor 实跑）；G01–G08 8/8 PASS（G05 12 live、G06 259/6/95、G07 25/25、G08 3/3、329/13/13、12/8）；freeze 130/130、assets 31 checked；ledger 单行 31,092 B（10 文件：install-scope + 9 注释）；scripts 7,404/8,000。自 9:47 构建/9:51 tests/9:53 gates 后无源码/包清单变更，最终 tarball 未变；R3 仅文档/证据/裁决更新。
- workflow：YAML 可解析；`build.outputs.npm_tag`→publish/wait env→`npm publish --tag "$NPM_TAG"`；wait 同时校验 `@VERSION`、`@NPM_TAG`，并在 `NPM_TAG != latest` 时断言 `@latest != VERSION`；`prepare-release`/`verify-release-artifacts`/G05/G08 忽略 platform-line 额外字段（已 PASS）。决策 B（next）有效。

## 4. 剩余非阻断 P2（可在 tag 提交或 post-tag 文档提交顺手修，不影响 GO）

1. `docs/developer/development.md:43` 同行仍留旧括注 `scripts.lines ≤ 8,000（当前 7,977，余量 23）`；同文件 `:44` 已正确写 7,404/8,000。建议改为 7,404/余量 596（或删括注）。
2. `audits/release-0.78.0/ADJUDICATION.md:62-67` 的“最终产物与验证汇总”仍是 R2 中间态（首读失败/最大 76ms/仅旧 dump）；尽管 `:33,37` 已更新为 final2/114ms。合并 R3 最终签发时一并刷新该汇总，避免裁决前后矛盾。
3. `audits/0.78.0/RELEASE-EVIDENCE.md:24` 将 G01 的 1 pending 写成 “doc-links”（实为 docs 预算 pending，doc-links 为另一 SKIPPED step）；`:47` “404 宿主：3152 已停” 为 “端口 3152 已停”笔误。
以上均不影响 `tag` 树的核心事实、包内容或发布逻辑；不构成阻断。

## 5. 发布后强制事项（不阻断 tag，但未完成前不得对外声称已通过）

1. 按既定流程提交全部工作树（含 `audits/0.78.0/`、`audits/release-0.78.0/`、R2/R3 报告）→ annotated tag `v0.78.0` → CI build（626 tests 含 WP0、G01–G08、freeze/assets、pack）→ 批准 `npm-publish` → OIDC 发布 runtime→all→host。
2. 核对三包 0.78.0 可见、`next=0.78.0` 且 **`latest=0.77.0`**、provenance/attestations、registry 字节=CI dist；`npm view pkg@next version` 全 0.78.0。
3. 真实 registry fresh 验收：全新 home、无豁免、all 12 行 / host 8 行、解析 leaf 0.78.0 + rc5 平台依赖、dump 与 rc4 0 diff、all 启动并**先打开技能库**（干净 Vault，不复制 `-shm`/`-wal`）、host 启动；如首读复现或 latest 被移动，按 P1/回滚（next 指回 0.77.0/补丁）处理。
4. post-tag 文档回填：runbook 0.78 正式结果、`RELEASE-EVIDENCE.md` §7、verification、`audits/0.78.0/RELEASE-EVIDENCE.md`；Issue 37 回复：0.78.0 三包 engines=0.3.0-rc.5、精确 pin 非 caret（DSH includePrerelease 下 caret 会放行未验证 rc.6/final）、rc4 固定 0.77.0、无需豁免；只写实际完成的 rc5 CLI/Web 候选与发布后 registry 结果，不称桌面端已验证、不称设置/工具链/真实模型在 rc5 全链路通过、不称 registry fresh 已过（直至实际完成）。
5. 发布后仍需保留边界：29/29 只覆盖改动预览/技能详情；settings/configForms、真实模型/PTC/工具链、迁移、Desktop 未在 0.78 候选重验；rc6/final 需另行发版声明。

## 6. 最终签发

**GO。** P0=0 / P1=0；P1-2 已关闭，全部 R1 P1 关闭；P2 实质项已处理，§4 三项文字残留不阻断。可以按决策 B 打 `v0.78.0`、发 npm `next`，并在发布后完成 §5 的 registry fresh/first-load 验收与文档、Issue 37 回填。若 §5 任一失败（尤其 fresh 首开技能库复现或 latest 被移动），改为阻断并按回滚/补丁处理。
