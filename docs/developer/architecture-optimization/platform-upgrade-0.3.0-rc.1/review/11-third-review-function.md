# 11 · 第三轮独立功能/行为复核（DCR-03 / DCR-04 / 发布门 / 07 覆盖）

- 日期：2026-12-14（证据截止约 22:21；复核期间 `04` 新增了 §63、`host-run10/11` 出现，均已纳入）
- 复核对象：`D:\dsh\dsh-evolution-mirror` 当前未提交工作树；平台基线 `D:\dsh\_lab\audit3\platform-upgrade-0.3.0-rc.1\new\deepseek-harness-dsh-v0.3.0-rc.1`（`[platform]/`）与 `host03/`；证据 `D:\dsh\_lab\audit3\host-run9/`、`host-run10/`、`host-run11/`、`cgr/*.log|json`。
- 方式：只读产品代码与既有证据；只新增本报告文件。另做了只读取证：`--dump-config` 组合树、解压 `session.v4.jsonl.zstd`、解析 `mock*.jsonl` / `activity.json` / `leases`、重算 `src` 指标。**未重跑测试、未启动宿主、未做浏览器/registry 新装、未重跑平台契约门**。
- 严重度沿用前两轮：**P0** = 发布门硬阻断/行为合同核心项在最终候选上不成立；**P1** = 硬规则/发布面确定性缺陷或关键证据缺口；**P2** = 记录不一致、窄边界或可后补项。

## 结论

**仍阻塞（BLOCKED），不能发布 0.68.0。** P0=4、P1=3、P2=5。

DCR-04 的 probe 回退本身已真机成立，chat 的工具面（2 个 vs standard 38 个）也成立；但复核发现两项新的功能/证据硬缺口：

1. **chat 模型请求仍带平台 `skill-catalog`（含家族 `legacy-fam`）并指示调用不存在的 `skill` 工具**——DCR-03/07/known-limitations §5 的“chat 不加入任何 skill 目录、不注入技能引导”在 `host-run10` 最终 fresh 安装上仍为假。
2. **PTC review 的 `review_done` 在真机上从未成功执行**：mock 脚本写了 `return await tools.review_done(...)`，被 PTC 以 `Return statement is not allowed here` 拒绝；`host-run9`/`host-run10` 的 4+2 条 review 全部 `status=partial`、`partialReason=missing review_done`。§62/§63/07 把“lease released”当成 `review_done` 完成的证据，不成立。

---

## 一、P0（发布阻断）

### P0-1 chat 仍收到平台技能目录（含家族技能）与“调用 `skill` 工具”的指引

- 声称：DCR-03 §2/§3（`review/DCR-03-chat-preset-isolation.md:23-31,35`）“聊天会话不被加入任何 skill 目录/工具面”；`07:123-127`“不注入记忆/技能引导……不注入 discovery awareness”；`04 §54/§59`（`04:642-647,696-703`）；`known-limitations:35-37`“已修”。
- 实测（最终 fresh 安装 `host-run10`，from-dist 安装时间 22:12:35）：
  - chat 会话 `session-74817e37-a986-4545-b49d-508843ef055f`：`user/message` 的 `source.kind='skill-catalog'`，5 个条目 = `diagnose-windows-sandbox-acl, legacy-fam, office, official-plugins, personalized-pages`；正文以 `A skill is a reusable set of task-specific instructions` 开头，并含 `If the user names a skill, or the task clearly matches a skill's description, call the \`skill\` tool ...`。同一请求 `request/header` 的 tools 只有 `web_fetch, web_search`——模型被要求调用一个不可见的 `skill` 工具，且看到家族技能 `legacy-fam`。
  - `host-run10/mock.jsonl` req 0（`hello chat`）：tools=`web_fetch,web_search`；req 2（`hello standard`）：38 tools（含 6 个家族工具）；req 4 起 PTC：tools=`run_code`。即“工具面隔离”成立，但“模型面内容隔离”不成立。
  - 同一现象在 `host-run9` chat `session-074fa7ef-dbdd-4170-8ed1-9cbeeba56a69`：`user/message` seq 10 为 `skill-catalog`（5 条，含 `legacy-fam`，2311 字符，含 `call the \`skill\` tool`），seq 15 `request/header` tools 仅 `web_fetch, web_search`；`mock-requests.jsonl` req 0 同样。
  - 家族自己的 systemPrompt 段落确实被压制：chat 的 `system/message` 只有 persona（23 字符），没有 memory/skills guidance、snapshot、awareness。因此“家族 section 空 text”这部分有效；漏的是**平台 pre-step 注入**。
- 归因（已证到平台注入路径，未最终定位到具体挂载行）：
  - 该 `skill-catalog` 文本只由平台 `dsh-tool-skill` 生成（`[platform]/packages/skill/tool-skill/src/index.ts:248-317`，精确字符串在 `:295`）。
  - `--dump-config`（`DSH_HOME=host-run10/home`）显示：chat 预设（`- id: preset-chat`，:906-934）只有 persona/latest-reminder/tool-web/compaction；host 级 `tool-skill` 已被 web-app 置 `disabled: true`（:218-220）；`tool-skill` 只在 `preset-standard`/`preset-ptc`/`preset-cordis` 内出现。
  - 但 chat 请求里同时出现 **3 份 `time-context`** user message（`host-run9` chat seq 12/13/14；`host-run10/mock.jsonl` req 0 计数 3），而 `time-context` 只在 `preset-standard`/`preset-ptc`/`preset-cordis` 中声明（dump :747、:949、:1222），`preset-chat` 没有。这证明**其他已挂载预设的 `agent/pre-step` 钩子仍会作用于 chat 会话**（或同等的全预设注入路径）。`tool-skill` 的目录钩子即由此进入 chat；`legacy-fam` 来自 profile-root 的 `evolution-skill-catalog` provider（`evolution-all/cordis.patch.yml:91-92`）。
- 影响：正常聊天模式向模型展示家族技能并给出不可执行的工具指令；DCR-03 的核心结论“chat 无 skill 目录/技能引导”和 07 的附加不变量在最终 fresh 安装上不成立；`04 §59` 的结论只证明了 tools 字段，不能推出“模型面隔离”。
- 修复方向：家族在 `evolution-skill-discovery` 已有的 `agent/pre-step`（`domain-composition.ts:125-131`，`prepend:true`）里对 `isInactivePresetSession(agent.session)` 的 `enter` 决策剥离 `skill-catalog`（至少剥掉家族来源的目录内容）；不要只依赖 `preset-chat` 的 plugins 列表。平台侧若要根治，应让预设 generation 的 `agent/pre-step` 只作用于加入该 generation 的 agent（`time-context` 3 份是同一平台级现象，可另报上游）。回归断言必须检查 **模型请求的 user/system 文本**，不能只检查 `tools`。
- 证据：`host-run10/home/sessions/.../session-74817e37.../session.v4.jsonl.zstd`、`host-run9/.../session-074fa7ef...`、`host-run10/mock.jsonl`、`host-run9/mock-requests.jsonl`、`host-run10` 的 `--dump-config`、`[platform]/packages/skill/tool-skill/src/index.ts:248-317`、`[platform]/packages/bundle/web-app/presets/chat.patch.yml`。

### P0-2 PTC review 真机证据不成立：`review_done` 未执行，全部 review 为 `partial / missing review_done`

- 声称：`04 §62`（`04:732`）“mock 返回 `review_done` 后两条 review 的 lease 文件均 state=released”；`04 §63`（`04:743`）“memory/skill review 触发……三 lease 均 state=released”；`07:136`“在 mock `review_done` 后 lease released”；`DCR-04:21`。
- 实测：
  - mock 脚本 `cgr/mock-ptc-loop.mjs:23` 生成的 run_code 程序是 `return await tools.review_done({...})`；PTC 明确拒绝顶层 `return`。review 续轮的 `tool_result` 为 `[{"type":"text","text":"PTC program failed (exception): Return statement is not allowed here"}]`：`host-run9/mock-loop3.jsonl` req 15/18；`host-run10/mock.jsonl` req 19/22。
  - `review-ptc-channel.ts:165-172` 的 `review_done` binding 因程序在 `return` 处就异常而从未被调用；`review-executor.ts:653` 对 PTC 设 `doneCalls=[]`，`:716-724` 只能靠 `channel.completion()`（`control.done && control.report`）；未置位则走 `:479` `missing review_done` → `status='partial'`。
  - `host-run9/home/evolution/activity.json`：4 条 review（da0a7ff8 的 memory/skill、fda434d9 的 memory/skill）全部 `status:"partial"`、`partialReason:"missing review_done"`；`items` 四条 `executionError:"missing review_done"`；fda 两条 `rejectedOps:1`、`actions` 为 `run_code:error`。
  - `host-run10/home/evolution/activity.json`：2 条 review 全部 `status:"partial"`、`partialReason:"missing review_done"`、`executionError:"missing review_done"`、`rejectedOps:1`、`toolCalls:1`、`finalText:"review complete"`。
  - 父会话里实际出现的是 `self-improvement review finished (memory): partial.` / `(skill): partial.`（`host-run9` fda434d9 seq 87/95；da0a7ff8 seq 87/95），与 activity 的 partial 一致。
  - lease 确实 `state=released`（host-run10：`review-state:...`、`review:...:memory`、`review:...:skill` 均 released；host-run9 同），但这是 `teardown()` 在 partial 结束后释放，不是 `review_done` 成功的结果。
  - 唯一覆盖 `review_done` 的测试 `review-ptc-channel.spec.ts:30-49` 由假 runtime 直接调用 `spec.bindings[0].functions.review_done(...)`，从未执行真实 `run_code` 程序；因此真实程序语法/`tools.review_done` 路径没有被测试证明。
- 仍然成立的部分（DCR-04 的 probe 修复）：`opt-in.ts:97-112` 的 registrations 回退成立；`host-run9` fda434d9 `/evolution doctor` → `scoped rows: evolution-review=on/skill-usage=on, probe=hit (398 scoped evaluation(s) carried the family tools)`；`host-run10` bef7a347 → `probe=hit (252 ...)`；memory/skill 各触发两次；review 请求 tools 只有 `run_code`；`[Auto-review — Memory]`/`[Auto-review — Skills]` 在 user message；父会话 12 次 `run_code` 正常完成、正常 `turn/end`；父会话日志只多出 review notice（`evolution-review` source），没有 review prompt 追加。
- 影响：05 §9 门 3“PTC review 真机；不允许未完成/降级”未过；`review_done` 完成后报 `report`、`actions`、`plan-applied` 成功、写归属 origin 这条链仍未被真机证明。`review_done` 是 PTC review 的唯一完成信号（`review-executor.ts:479`、`review-ptc-channel.ts:38`），所以这不是“小瑕疵”，而是核心验收未闭环。
- 修复方向：mock 改为 `await tools.review_done({...})`（无 `return`），重跑 fresh 安装 + PTC；断言 activity `status:"completed"`、`report` 存在、`executionError` 不存在、`actions` 中 `review_done` 为 ok（无 `run_code:error`）；再加一条用真实 PTC 程序字符串的集成测试（不能只直接调 binding）。之后才是真实模型 PTC、prefix cache/父 seq/origin。
- 证据：`cgr/mock-ptc-loop.mjs:23`；`host-run9/mock-loop3.jsonl` req 15/18；`host-run10/mock.jsonl` req 19/22；`host-run9/home/evolution/activity.json`；`host-run10/home/evolution/activity.json`；`host-run9`/`host-run10` 的 sessions 与 leases；`host-run9` fda434d9 的 `command/done` 文本；`packages/evolution-review/src/review-ptc-channel.ts:38,165-172`；`packages/evolution-review/src/review-executor.ts:479,653,716-724`；`packages/evolution-review/tests/review-ptc-channel.spec.ts:30-49`。

### P0-3 05 §4.1(2)/(8)、§7 删除清单与 08 G7.3 的影子层/生成物清退未完成

- 规则：`05:99`（不新增生成层/影子类型）、`05:105`（“全部满足以上规则；不满足不得发布”）、`05:219-235` 删除清单（`*Like`、inject 代理、重复 route-client/fallbacks/states 要删）、`08:176` G7.3（“删重复生成物/影子层”）。
- 实测（mirror，`evolution-*/src`，`.ts/.tsx`，按行数含空行/不含末尾换行）：**567 文件 / 92,247 行**；`*.generated.ts` **35** 个 = 23 个 `*.inject.generated.ts` + 12 个其他（含 `evolution-client-kit/src/generated/` 的 route-client/fallbacks/routes/states、`retrieval`、4 个 core 生成物、merge retrieval-contract）；`*Like` 声明 71 处；`packages/scripts` 155 个 `.mjs / 25,855` 非空行。最大文件、包数 19、skill-store 拆分等达标。
- 现状：`04 §50/§51` 与 `05:107` 自己写明“存量生成层/影子类型未清退，仅证明未新增”。`36→36` 的读数与实测 35 不符（计数口径需写明）；`src` 92,249/92,250 与实测 92,247 差 2–3 行（口径需统一）。
- 判定：按 05 §7 与 08 G7.3 的字面要求，清退未做；按 4.1(2) 的“不新增”字面，只证明了“未新增”。前两轮均按 P0 处理（09 P0-2），本轮无新增清退证据；**维持 P0（阻塞），除非用户显式豁免并同步改写 00/03/05/08**。不能用“以后会好”替代（05 §10）。
- 证据：mirror 当前树；`04:597-605,620,649,668`；`05:92-108,219-235`；`08:176-177`。

### P0-4 发布门仍未过，且两项“已通过”缺原始落盘

- 已核实的门：
  - `cgr/local-gates7.log`（22:10:01）：`pass=67 fail=0 cannotDecide=3(registered=3, unregistered=0) skipped=0`；3 个 cannot-decide = gate-05（无平台 scope）、gate-29（`<plane home>` 占位）、gate-76（健康语料为空）。**local lane 通过属实**。
  - `cgr/ci-gates.log`（21:43:05）：`pass=64 fail=3 cannotDecide=3(registered=1, unregistered=2) skipped=1`；fail = `ci-only-26 verify-test-lines`（非 git overlay `tree=unknown/staleTree`）、`gate-27 verify-platform-ranges`（runner 找不到 `packages/evolution/.release-staging`）、`gate-45 verify-check-registry`（mutation-coverage live=9 fail，14/23 probe 签名）；cannot-decide = gate-18（缺 `--upstream`）、gate-29、gate-46；skipped = gate-03（全家 vitest）。**CI lane 未通过属实**。
  - 但该 CI 读数跑在 21:43，早于 sdk-preset 修复（21:49）、DCR-04（22:02）、lint/cast 修复（22:08）与 22:11 的最终 repack；**对当前候选已过期**。
- 未过/未做：
  - `full`、`pre-tag`、`mutation`、`traceability` 未跑；registry fresh install 未做（`host-run10` 是 from-dist 本地 tarball；`host-run11` 只建了 sdk-preset profile，无启动/doctor）。
  - `verify-platform-contract --accept-recorded` 的“OK — 3 recorded differences ... 170 platform citations resolved”只写在 `04:712-714`；`_lab/audit3` 下没有原始输出文件，`record-platform-contract.cjs` 只写叙述。**cannot 独立复核**。
  - `audit-release-tarballs OK`（`04:738`）、`gate-27` overlay 直接运行 OK（`04:689`）同样只有叙述、无 log/json 落盘。
  - 05 §9 逐条：门 1（行清单）无重启后 `pluginInventory/list` 全量清单；门 2（aux/阈值/总结节点真实 turn 序列 + 父前缀 cache 读数）未做；门 3（PTC review）见 P0-2；门 4（迁移 dry-run/apply/rollback 真实机）host-run7 有日志，但仅覆盖迁移；门 5（全功能真实机）未做；门 6（React 19 浏览器）只有落地页 0 error，无面板/交互操作；门 7（exact fetch 唯一传输）未独立核；门 8（独立复核 P0=P1=0）即本轮仍 BLOCKED。
- 证据：`cgr/local-gates7.log`、`cgr/local-gates7.json`、`cgr/ci-gates.log`、`cgr/ci-gates.json`、`04:684-694,705-716,738-745`、`host-run10/*`、`host-run11/*`。

---

## 二、P1

### P1-1 07/行为合同覆盖不足：chat/minimal、PTC probe、sdk-preset 都只有附录，没有验收/测试锚点

- `07:108-119` 的 §6“验证清单（0.68.0 必须全过）”没有随新工作更新；chat/minimal 只在 `07:123-127` 一段无测试/证据锚点；PTC probe 只在 `07:133-136` 一段，且重复了 P0-2 的不成立说法；sdk-preset 只在 `07:129-131` 一条“事实”，没有不变量/测试/真机断言。三者都没有进“验收”条款。
- 缺的不变量：chat/minimal 会话的 **模型请求文本**（system+user）不得出现家族技能/技能工具指引/平台技能目录；`agent/pre-step` 跨预设注入的边界；review skip 的“有 due 债务也不调度”断言；切回 active 后工具/提示恢复的断言；`sessionAudited/sessionScoped` 在 chat 下的 telemetry 语义。
- 测试缺口：
  - `packages/evolution-core/tests/preset-isolation.spec.ts:33-68` 第三个用例只断言 `restricted` 长度为 1（重复 `agent-preset/selected` 仍为 1），**从未断言 disposer 被调用/工具被释放**；`restrict` 的 disposer 是空函数，测试也没有记录调用。DCR-03:35“切回释放（3 tests）”不成立。
  - 全仓没有 `isFamilyInactivePreset` 的 review 级测试（review skip 只在 `packages/evolution-review/src/index.ts:1155-1160` 有代码门；`preset-isolation.spec.ts` 只测谓词/工具 deny）；真机 chat 会话只有 1 个 turn、0 tool calls，本来就不会触发 review，**不能用“没有 review 请求”证明 skip**。
  - 没有覆盖 chat/minimal 模型请求**消息内容**的测试（只有 tools 断言）；`04 §59` 的读数只看 tools。
- 证据：`07:108-136`；`preset-isolation.spec.ts`；`evolution-review/src/index.ts:1155-1160`；`04:696-703`。

### P1-2 发布面文档 `packages/INSTALL.md` 仍写 0.2.2 已验证，且缺 chat/minimal 一节

- `packages/INSTALL.md:26-33`：“Validated cohort: **DSH 0.2.2-rc.5**”“all | verified | packed install + web host + desktop smoke in the release gate”“host | verified”；全文无 chat/minimal/聊天/极简/Platform mode 一节（grep 0 命中）；该文件在 `git status` 中未修改。
- `known-limitations:33-37` 写“已修（2026-12-14）”，`known-limitations:98` 写“第 5 条已以「Platform mode × self-evolution」一节并入 `packages/INSTALL.md`（发布面）”——**该节不存在**；且 `known-limitations:4` 自述 `packages/docs/` 是 gitignore 的本地存档、不随 npm 发布。即 chat/minimal 的正确口径没有进入任何发布面（根 README/CHANGELOG 只泛称 candidate，未写该不变量）。
- 根 `INSTALL.md:7` 已改 0.3.0-rc.1（正确）；`README.md:15`、`README.zh.md:93`、`CHANGELOG.md:1,10` 是 candidate/未发布口径（正确）。`packages/INSTALL.md` 是唯一仍称 0.2.2 已验证的发布说明，与 0.68 candidate 冲突，且给出错误的验证状态。
- 证据：`packages/INSTALL.md:26-33,35-40`；`packages/docs/known-limitations.md:4,33-37,98`；`git status`。

### P1-3 平台契约门与 sdk-preset 的证据未落盘/未闭环

- `04 §60`（`04:705-716`）称 `verify-platform-contract packages --upstream ... --strict` 初跑 5 broken + 1 drift，修复后 `--accept-recorded` OK（3 recorded differences / 170 citations），无 `--accept-recorded` 0 broken/0 unrecorded；但没有任何原始 log/json；`gate-18` 在 `ci-gates.log` 中仍是 cannot-decide（缺 `--upstream`），`ci-gates` 也未重跑。
- sdk-preset：`packages/scripts/install-layered.mjs` 的 `PROFILE_SEED_TEMPLATES` 已加 `sdk-preset`（代码事实，`04:709`）；`host-run11/home/profiles/sdk-preset/package.json`（22:17）确实建出 `dsh-base + dsh-sdk-app + dsh-sdk-preset + @lmzhen/dsh-evolution-all`，但**无启动日志/doctor/行清单**；`host-run11` 的 family 包是 source-copy 安装而非 from-dist（`.evolution-install.json` 需按 §63 口径确认），不能替代 registry fresh。
- 结论：sdk-preset 的“模板可建 profile”有文件证据；“平台契约门通过”只有叙述，尚不能作为放行依据。
- 证据：`04:705-716`；`host-run11/home/profiles/sdk-preset/*`；`ci-gates.log` gate-18；`cgr/record-platform-contract.cjs`（只写文档、不落原始输出）。

---

## 三、P2

### P2-1 §57/§62 的“最终 repack/fresh”与 host-run9 热拷贝证据过期

- `cgr/copy-core-lib.cjs` 把 overlay 构建的 `evolution-core/lib` 覆盖到 `host-run9/home/profiles/web/node_modules/@lmzhen/dsh-evolution-core/lib`（改写 scope）；安装于 21:41，`lib/index.js` 等 mtime 为 22:00:00，且 `opt-in` 回退在 `lib/index.js:4450`。因此 `04 §62` 的 host-run9 真机是**热补丁安装**，不是 from-tarball 的干净安装。
- `04 §57` 把 host-run9 称为“最终 repack + fresh 安装”，但 host-run9 的 tarball 早于 DCR-04；真正的最终 repack 是 22:11–22:12（`dist/lmzhen-dsh-evolution-core-0.68.0.tgz` 22:11:31，解包后 `lib/index.js:4450` 已含回退），真正的 fresh 安装是 `host-run10`（22:12:35，`.evolution-install.json` at `14:12:35Z`）。
- 因此：**最终 repack/fresh 现在并不 stale**（§63/host-run10 补上了），但 §57/§62 的措辞应改为“中间态/热补丁验证”，避免把热拷贝当 fresh；`--from-dist` 的 journal 写 `mode:'source-copy'` 是安装器既有标签（`install-layered.mjs:936`、`install/source-tree.mjs:18-53`），不是“没走 tarball”（本次已核）。
- 证据：`cgr/copy-core-lib.cjs`；`host-run9` 安装/库 mtime 与 `lib/index.js:4450`；`packages/evolution/dist` mtime；`host-run10/home/profiles/web/.evolution-install.json`。

### P2-2 指标/读数与实测不符

- `04:733` `src 92,250`、`05:107/08:177` `92,249`；实测 567 文件 / **92,247** 行（口径：`.ts/.tsx`、`evolution-*/src`、含空行、不含末尾换行）。
- `04:598/05:107`“`*.generated.ts` 36 → 36”；实测 `evolution-*/src` 下 **35**（23 inject + 12 其他）；`*Like` 前轮“122 处”与本轮“71 个声明”口径不同，需写清测量命令/正则。
- `04:619/05:107`“scripts 155 / 25,853 非空行”；实测 155 / **25,855**。
- 建议：发布前用一条可复现命令（node 脚本）重算并在 04/05/08 写同一口径；`05:107` 的“0.68.0 收口实测”需同步。

### P2-3 `review_done`/PTC 程序路径缺少真实程序级测试

- 除 P0-2 的 mock 缺陷外，现有 `review-ptc-channel.spec.ts` 只直接调 binding；建议加一条经真实 `PtcRuntime` 解析/执行 `await tools.review_done({...})`（可复用真实 runtime 或最小 program 解析器）的用例，并断言 `completion()` 为 `{done:true, report}`；否则同类 `return` 误用/程序语法问题还会漏过单测。
- 证据：`review-ptc-channel.spec.ts:30-49`；`review-ptc-channel.ts:165-172`；`review-executor.ts:653,716-724`。

### P2-4 `registrations` 回退是平台内部读，属已登记平台 gap

- `opt-in.ts:104-111` 读取 `agent.ctx.get('tools').registrations.get(name, scope)`；`ToolRuntime.registrations` 不是公开 `ToolsService` 契约（DCR-04 §2 已登记）。本轮真机 `probe=hit` 证明其在 0.3.0-rc.1 有效，且只读/异常归 false；但 0.3.x 若改内部结构会静默退化为 `never-hit`（probe witness 有告警，可观测）。
- 另：该回退可能让 `sessionSeesFamilyTools` 对“工具被 guard deny 的 chat”返回 true（registrations 不感知 restrict），`sessionAudited` 的 skill-usage telemetry 是否把 chat 计入属未核边界；review 有显式 `isFamilyInactivePreset` skip 兜底。建议在 07/known-limitations 写明此边界，并在 0.3.0-rc.1 精确 cohort 内接受；同时向上游要“scope 可见 bindings”公开 API。

### P2-5 home 级数据/命令/UI 边界：接受但需在发布面写清

- `/evolution` 命令在 chat 会话可用（`host-run9` chat `session-9ca66ddc...` 有 `command/run`+`command/done`）；家族把 UI/命令/home 级数据明确列为“不在会话模型面隔离范围”（DCR-03 §2、`07:127`），作为 profile 级功能可接受，但属“chat 内容可能进入 home 数据”的边界：`known-limitations:37` 写“聊天内容仍会进入 home 级 activity/learning-graph 等后台数据（若部署开启这些行）”，本轮 `host-run10/home/evolution/activity.json` 只看到 PTC review 记录、未见 chat 记录（未完整核 learning-graph/usage），未能证实/证伪；建议在发布面 README 明示该边界，并补一条“chat 会话不进入家族 usage/activity（或明确会进入）”的测试/读数。
- `packages/docs/known-limitations.md` 是本地存档（`:4`），不是发布面；任务所称 `docs/known-limitations.md §5` 实际路径为 `packages/docs/known-limitations.md`。§5 当前“已修”与 P0-1 冲突，需改写。

---

## 四、已核实成立的部分（避免误伤）

- **DCR-04 probe 回退**：`opt-in.ts:97-112` 在 `tools.get` 未命中时读 runtime `registrations`，只读、异常归 false；`opt-in.spec.ts` 有 PTC fallback 用例（未重跑，仅读源码）。真机 `host-run9` `probe=hit (398)`、`host-run10` `probe=hit (252)`，4/2 条 review 被调度；PTC 父 12 次 `run_code` 正常结束，review 请求 tools 仅 `run_code`，review 提示在 user message `[Auto-review — Memory/Skills]`，父会话只追加 `evolution-review` notice（未 append review prompt）。
- **chat 工具面隔离**：`host-run10` chat tools=`web_fetch,web_search`（2 个）、standard 38 个含 6 个家族工具、PTC `run_code`；家族 6 个工具不在 chat 请求中；家族自己的 guidance/snapshot/awareness 在 chat system prompt 中为空（system 仅 persona 23 字符）。
- **最终 fresh 安装**：`host-run10` 于 22:12:35 从-dist 安装 19 tarball；core tarball 的 `lib/index.js:4450` 已含 DCR-04 回退；`host-run11` 的 sdk-preset profile 可建出（22:17）。
- **浏览器**：`host-run10/web-ui.json`：`title=DeepSeek Harness`、`boot=object`、`errors=[]`、`logs=[]`；`web-ui.png` 存在（73,049 bytes）；`host-run8` 同。**但页面停在“预览版说明”落地页（含“继续”按钮），未做面板/技能/历史/合并/审批交互**；G6 门“所有面板可操作”未证。
- **迁移/本地门**：`host-run7` dryrun/apply/rollback/final 日志存在；`local-gates7` 67/0/3（registered=3：gate-05/29/76）；`04 §63` 的 host-run10 迁移/doctor 叙述与 doctor 文本（probe=hit 252）一致。
- **PTC 四份 review 的触发/租约**：触发、工具面、提示位置、父回合 12 次执行、lease 最终 released 均可核；**不成立的是“review_done 成功/完成”**。

## 五、未覆盖/未验证（如实）

- 未重跑任何测试/构建；`local`/`ci` 读数取自既有日志；未重跑 `verify-platform-contract`、`audit-release-tarballs`、`gate-27` overlay；未启动宿主/浏览器；未做 registry fresh、真实模型、真实 PTC、prefix cache、父 seq、origin/写归属、merge/memory/pending 真机、全量 turn 序列、exact fetch 唯一性、UI 面板交互。
- 未定位 `agent/pre-step` 跨预设注入的平台内部机制到具体代码行；已证现象（chat 请求含 3 份 `time-context` 与 `skill-catalog`，而 `preset-chat` 不含这两者）足以支撑 P0-1。
- `host-run11` 在 22:17 只建出 sdk-preset profile；其 `.evolution-install.json` 安装方式未逐字段核（source-copy vs from-dist）；无启动/doctor 读数。

## 六、放行判断与 npm publish 前必须完成

**仍阻塞；不可 npm publish。** 发布前至少：

1. **chat 隔离收口**：在家族 `agent/pre-step` 对 inactive preset 剥离 `skill-catalog`（并核 `time-context` 等平台跨预设注入是否也需处理），重跑 fresh 安装；断言 chat 模型请求 **system+user 文本**不含 `legacy-fam`/`<available_skills>`/`call the \`skill\` tool`；补 chat review-skip（有 due 债务）与工具切回释放测试；更新 DCR-03/07/known-limitations/发布面。
2. **PTC review 完成**：修 `mock-ptc-loop.mjs` 为 `await tools.review_done(...)`，重跑 fresh 安装 PTC；断言 `activity.json` 四条/两条 review `status=completed`、有 `report`、无 `executionError`、`actions` 无 `run_code:error`、lease released；加真实程序级测试；再补真实模型 PTC/prefix cache/父 seq 不变/origin。
3. **05 §4.1(2) 清退或显式豁免**：删 `*Like`/inject 代理/route-client/fallbacks/states 等重复生成物，或用户显式豁免并同步改写 00/03/05/08；统一重算 `src`/生成物/脚本指标并在 04/05/08 写同口径。
4. **发布门**：在真实 git checkout 跑 `ci`/`pre-tag`/`full`/`mutation`/`traceability`；把 `verify-platform-contract --upstream`（含 `--accept-recorded` 输出）、`audit-release-tarballs`、`gate-27` 的原始 stdout 落盘为可查文件；registry fresh install + 重启 + 行清单 + doctor；`sdk-preset` profile 启动/doctor；浏览器做面板/交互验收（不只落地页）；exact fetch 唯一性核验。
5. **文档对账**：`packages/INSTALL.md` 更新到 0.3.0-rc.1 候选、补 chat/minimal 与 PTC review 状态；`known-limitations §5` 改为“模型面工具已隔离，平台技能目录/注入边界待修/已修”真实口径；`04 §57/§62` 标明热补丁/中间态、`§63` 补 PTC partial 事实；修正 `92,247/35/25,855` 类读数；`07` 把 chat/minimal、PTC probe、sdk-preset 写进 §6 验收并配测试锚点。
6. 以上完成后重做独立复核；当前仍非 P0=P1=0。

---

*本报告只新增本文件；未修改产品代码、未提交、未发布。*
