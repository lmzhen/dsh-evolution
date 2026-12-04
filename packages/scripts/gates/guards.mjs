/**
 * Static and local guards: the tree-reading checks, toolchains, machine-local rows and the named specials. No build, no pack.
 *
 * Data only: ids are FROZEN (see W10 §16.3) — never renumber, never derive from position.
 * `title` is the human Command column text; `argv` is the executable form (null = registered cannot-decide).
 */
import { gate } from './model.mjs'

export const guards = [
  gate("gate-01", {
    kind: "script",
    tree: "overlay",
    title: "`node packages/evolution/scripts/verify-family-types.mjs`",
    argv: ["node","packages/evolution/scripts/verify-family-types.mjs"],
    lanes: ["local"],
    registration: {"reason":"this row is executable only on the build overlay; the flat mirror has no packages/evolution tree, so a no-overlay local run cannot resolve it","owner":"scripts/toolchain","expiry":"0.64.0","renewals":3,"plan":"run local gates from the flat mirror with --overlay (the supported release line), or give the row a mirror-local per-package tsc fallback","renewal":"Registered at 0.49.0, renewed at 0.50.0, 0.51.1 and 0.55.0 (expiry 0.56.0): the overlay tsc row passes on the release line; the registration only covers the no-overlay invocation."},
  }),

  gate("gate-02", {
    kind: "toolchain",
    tree: "overlay",
    title: "`node node_modules/oxlint/bin/oxlint -c packages/evolution/oxlint.release.json packages/evolution --ignore-pattern '**/tests/**' --ignore-pattern '**/vendor/**' --ignore-pattern '**/scripts/**' -A style`",
    argv: ["node","node_modules/oxlint/bin/oxlint","-c","packages/evolution/oxlint.release.json","packages/evolution","--ignore-pattern","**/tests/**","--ignore-pattern","**/vendor/**","--ignore-pattern","**/scripts/**","-A","style"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-05", {
    kind: "script",
    tree: "overlay",
    title: "`node packages/evolution/scripts/smoke-built-entries.mjs packages/evolution`",
    argv: ["node","packages/evolution/scripts/smoke-built-entries.mjs","packages/evolution"],
    lanes: ["local"],
    registration: {"reason":"smoke-built-entries needs built lib artifacts and a complete platform scope that a bare local overlay does not carry","owner":"scripts/gates","expiry":"0.64.0","renewals":2,"plan":"run after build-lib with --platform on CI; local bare-overlay invocation stays a registered cannot-decide","renewal":"Renewed at 0.61.0: local overlay still lacks the platform scope; CI (`main release`) builds and validates the packed entries, so this registration covers only the no-build local invocation."},
  }),

  gate("gate-81", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/evolution-merge-engine/scripts/verify-bundle-fresh.mjs`（构建生成的 index.bundle.js/manifest 必须与 src/vendor 源码同源；缺失时按 vendor 源重生成）",
    argv: ["node","packages/evolution-merge-engine/scripts/verify-bundle-fresh.mjs"],
    ci: { cwd: "upstream", argv: ["node","packages/evolution/evolution-merge-engine/scripts/verify-bundle-fresh.mjs"] },
    lanes: ["local","ci-static"],
  }),

  gate("gate-80", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/gen-retrieval-contract.mjs --check`",
    argv: ["node","packages/scripts/gen-retrieval-contract.mjs","--check"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-06", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-dependency-closure.mjs packages --strict`",
    argv: ["node","packages/scripts/verify-dependency-closure.mjs","packages","--strict"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-07", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-arch-guards.mjs packages --strict`",
    argv: ["node","packages/scripts/verify-arch-guards.mjs","packages","--strict"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-08", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-event-pairing.mjs packages --strict`",
    argv: ["node","packages/scripts/verify-event-pairing.mjs","packages","--strict"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-09", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-declared-config.mjs packages --strict`",
    argv: ["node","packages/scripts/verify-declared-config.mjs","packages","--strict"],
    // CI runs in the FAMILY checkout with the platform checked out at ./upstream
    ci: { argv: ["node","packages/scripts/verify-declared-config.mjs","packages","--strict","--upstream","upstream"] },
    lanes: ["local","ci-static"],
  }),

  gate("gate-10", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-param-registry.mjs packages --strict`",
    argv: ["node","packages/scripts/verify-param-registry.mjs","packages","--strict"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-11", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-bundle-rows.mjs packages --strict`",
    argv: ["node","packages/scripts/verify-bundle-rows.mjs","packages","--strict"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-12", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-param-channel-parity.mjs packages --strict`",
    argv: ["node","packages/scripts/verify-param-channel-parity.mjs","packages","--strict"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-13", {
    kind: "script",
    tree: "mirror",
    title: "node packages/scripts/verify-family-tsconfigs.mjs packages",
    argv: ["node","packages/scripts/verify-family-tsconfigs.mjs","packages"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-14", {
    kind: "script",
    tree: "mirror",
    title: "node packages/scripts/verify-manifest-uniformity.mjs packages",
    argv: ["node","packages/scripts/verify-manifest-uniformity.mjs","packages"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-15", {
    kind: "script",
    tree: "mirror",
    title: "node packages/scripts/verify-layout-sync-local.mjs",
    argv: ["node","packages/scripts/verify-layout-sync-local.mjs"],
    lanes: ["local"],
  }),

  gate("gate-17", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-doc-facts.mjs packages --strict --require-repo-docs`",
    argv: ["node","packages/scripts/verify-doc-facts.mjs","packages","--strict","--require-repo-docs"],
    // The overlay carries the family docs but the platform repo docs are not ours: CI omits the flag.
    ci: { argv: ["node","packages/scripts/verify-doc-facts.mjs","packages","--strict"] },
    lanes: ["local","ci-static"],
  }),

  gate("gate-18", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-platform-contract.mjs packages --strict`",
    // SC1a-11: no machine-local `--upstream` path in the local argv. The recorded
    // anchors still gate every run; only the CI overlay form recomputes them from
    // the real platform tree (`--upstream .`).
    argv: ["node","packages/scripts/verify-platform-contract.mjs","packages","--strict"],
    // CI runs the action's overlay form: the platform citations are overlay-relative, so the guard
    // must see the overlay tree (strict mode, no --accept-recorded).
    ci: { cwd: "upstream", argv: ["node","packages/evolution/scripts/verify-platform-contract.mjs","packages/evolution","--upstream","."] },
    // SC1a-11: CI-only. The script requires a real platform tree; a local row can
    // only carry a machine path (the old row did), which breaks on another machine.
    lanes: ["ci-static"],
  }),

  gate("gate-19", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-package-discovery.mjs packages --strict`",
    argv: ["node","packages/scripts/verify-package-discovery.mjs","packages","--strict"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-20", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-family-tool-names.mjs packages --strict`",
    argv: ["node","packages/scripts/verify-family-tool-names.mjs","packages","--strict"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-21", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-skill-roots.mjs packages --strict`",
    argv: ["node","packages/scripts/verify-skill-roots.mjs","packages","--strict"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-22", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-gate-manifest.mjs packages`",
    argv: ["node","packages/scripts/verify-gate-manifest.mjs","packages"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-23", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-line-identity.mjs --policy-only --strict`（CI 形态；**带 `--manifest <path>` 的形态在拥有测试床的机器上跑**，换错线时第一条错误为 `platform line mismatch`）",
    argv: ["node","packages/scripts/verify-line-identity.mjs","--policy-only","--strict"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-24", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-arming.mjs --packages packages --strict`（第二个元门禁：每条规则的扫描族在真实树必须 >0；接线类由 doc-facts 拥有）",
    argv: ["node","packages/scripts/verify-arming.mjs","--packages","packages","--strict"],
    lanes: ["local","ci-static"],
    drillCmd: "node packages/scripts/verify-arming.mjs --drill",
  }),

  gate("gate-25", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-client-seats.mjs packages --strict`（客户端半的座位读取与平台席位一致性）",
    argv: ["node","packages/scripts/verify-client-seats.mjs","packages","--strict"],
    // CI checks the seats against the platform checkout at ./upstream.
    ci: { argv: ["node","packages/scripts/verify-client-seats.mjs","packages","--strict","--upstream","upstream"] },
    lanes: ["local","ci-static"],
  }),

  gate("gate-26", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-client-tokens.mjs packages --strict`（客户端 token 使用）",
    argv: ["node","packages/scripts/verify-client-tokens.mjs","packages","--strict"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-28", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-release-artifacts.mjs .github --strict --self-test`（发布面产物：CI 工作流与发布脚本的一致性 + 检查器自检）",
    argv: ["node","packages/scripts/verify-release-artifacts.mjs",".github","--strict","--self-test"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-29", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-write-inventory.mjs packages --strict --home <plane home>`（写清单落地：**CI 形态**用 `$RUNNER_TEMP/plane-home`）",
    argv: ["node","packages/scripts/verify-write-inventory.mjs","packages","--strict","--home","<plane","home>"],
    // CI uses a synthetic plane home (the action's --home "$RUNNER_TEMP/plane-home").
    ci: { argv: ["node","packages/scripts/verify-write-inventory.mjs","packages","--strict","--home","${RUNNER_TEMP}/plane-home"] },
    lanes: ["local","ci-static"],
    registration: {"reason":"the local argv carries a <plane home> placeholder; CI resolves it with $RUNNER_TEMP/plane-home","owner":"scripts/gate-manifest","expiry":"0.64.0","renewals":2,"plan":"CI override supplies the plane home; local runs use the registration instead of inventing a real profile","renewal":"Renewed at 0.61.0: CI ci-static resolves the placeholder and is the release evidence; the local row remains a registered cannot-decide."},
  }),

  gate("gate-30", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-client-ui-i18n.mjs packages`（U-8/G5.9：四个客户端半（settings / history / merge / skill-health）的可见文案必须走字典——① 不许把裸字符串当子节点（任何实参位）；② 不许在字符串里写跨面指令 `dsh web`／`/evolution …`（命令值行与 fallback 生成物除外）；注释先行剥离且**保留行号**。drill：注入一个第 4 实参裸串＋一个跨面串 ⇒ 必红，撤回即绿 ✓）",
    argv: ["node","packages/scripts/verify-client-ui-i18n.mjs","packages"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-31", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-error-codes.mjs packages`（G4.3/C5：错误码表与文档必须**同集**——源码新增码未入档、或文档留着一个已删除的码，都必红；并校验文档里的**区间**与表实际一致。drill：给源码塞一个 E-322 ⇒ 必红；删掉一行文档码 ⇒ 必红；撤回即绿 ✓）",
    argv: ["node","packages/scripts/verify-error-codes.mjs","packages"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-32", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/gen-install-counts.mjs . --check`（G4.1/C5：README 的\"装了几个包／发布了几个\"必须由 `lib-family-packages.mjs` 派生——**本批纠出的真实漂移：原文写 29/30，树里是 31/32** ✓。drill：手改标记区内任一数字 ⇒ 必红，重跑生成器即还原 ✓）",
    argv: ["node","packages/scripts/gen-install-counts.mjs",".","--check"],
    lanes: ["local"],
  }),

  gate("gate-33", {
    kind: "external",
    tree: "mirror",
    title: "生成物 `--check`（六件一起，CI 同款）：`node packages/scripts/gen-bundle-patches.mjs packages --check` ＋ `gen-client-tokens.mjs packages --check` ＋ `gen-param-client-view.mjs packages --check` ＋ `gen-param-docs.mjs packages --check` ＋ `gen-client-guards.mjs packages --check` ＋ `gen-about.mjs packages --check`（G5.10/U-10：版本与用途的生成物 ✓）（G4.1/C5：生成物与源不同步即红——四个生成器**都已支持 `--check`**，缺的只是\"有人跑\"。drill：给 PARAMETERS.md 动一个字符 ⇒ `gen-param-docs --check` 必红，撤回即绿 ✓）",
    lanes: ["local","ci-static"],
    reason: "The six --check generators are executable at gate-56..gate-61; this composite prose row is retired. The table number stays reserved (ids are frozen, rows are not renumbered).",
  }),

  gate("gate-34", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-package-map.mjs packages`（G4.1/C5 roster：`packages/README.md` 的 Package map 必须**恰好**列出树里全部可发布包——新增包没入图、或图里留着一个已不存在的包，都必红。drill：把状态行里的 `evolution-state-json` 去掉 ⇒ 必红并点名；撤回即绿 ✓）",
    argv: ["node","packages/scripts/verify-package-map.mjs","packages"],
    // CI runs it inside the overlay tree (the action's form): the family checkout's root also holds
    // `upstream/`, which is not a declared package root, and a root scan must not judge it.
    ci: { cwd: "upstream", argv: ["node","packages/evolution/scripts/verify-package-map.mjs","packages/evolution"] },
    lanes: ["local","ci-static"],
  }),

  gate("gate-35", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-single-source.mjs packages`（B9/G7 份数=1 六条合并，规则表声明式：①对象谓词唯一作者（家 `evolution-core/src/guards.ts`；client 半用标 GENERATED 的生成副本）②注释剥离唯一实现（`scripts/lib-source-text.mjs`）③零私有原子写（`renameSync(` ＋ `.tmp` 即第二写者）④组合器唯一实现（安装器只 import 构建产物 `evolution-core/lib/composition/index.js`；双胞胎/生成器不得回归；restricted preset 只走运行时）⑤子代理单执行路径（legacy `subagents.start`／`withSettleWatchdog`／`.localAgent`／`toolFilter:`／`persona:`／`MaintainSubagent` 不得回归；`startActivation` 只在 channel／platform adapter）⑥store-v2 介质路径只在 kernel/state 迁移层。drill：`--self-test` 13 个合成样例按声明必红/必绿，`verify-mutations --only gate-35` 复放迁移过来的变异记录）",
    argv: ["node","packages/scripts/verify-single-source.mjs","packages"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-36", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-io-single-default.mjs packages`（B3/B5：唯一默认 IO provider + 唯一原子写；io-node 必须是唯一 default 且在 bundle；atomicWriteFiles 不得回归；withFileLock 只许 concurrency/io-platform/authority；core 分层 import 不得反向；root barrel 只减不增；UI 不得保留静态 fallback 表；不得新增中文硬编码文案；不得保留 locale 快捷常量）",
    argv: ["node","packages/scripts/verify-io-single-default.mjs","packages"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-37", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-readonly-single-criterion.mjs packages`（G7.2/F-2 单判据：**只读动作集合只有一个判据** `READ_ONLY_ACTIONS`／`isReadOnlyAction`（四处用途各自保留调用点 ✓，但判据只有一处 ✓）；判据脚本＝\"某处定义了它\" ＋ \"**没有任何文件再内联** `!== 'list' && … !== 'unpin'` 串\" ✓（剥注释 ✓＋豁免自身 ✓）。drill：把那四处之一改回内联 ⇒ 必红并点名；撤回即绿 ✓）",
    argv: ["node","packages/scripts/verify-readonly-single-criterion.mjs","packages"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-38", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-command-table.mjs packages`（G7.4/C7：**命令表与派发必须一致**——A 每条表项带 C7 形状（usage＋summary＋readonly）；B usage 首词＝表名、flag 写法可读（usage 是**文档**不是命令行）；C 双向：派发答的每个名字都要有表项（缺表项不得上线），表里每个名字源码都要答；输出含仍在用自有正则派发的分支数＝迁移进度。drill：加一条名字未登记的派发 ⇒ 必红并点名；撤回即绿）",
    argv: ["node","packages/scripts/verify-command-table.mjs","packages"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-39", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-bounds.mjs packages`（G2.4/C3：**一个锁、一个上界**——A 凡出现 instance-idiom（instanceHome／holdsInstance／claimInstance／single-flight）又自造模块级守卫且**不**消费 claimInstance ⇒ 必红；B 计时调用（setTimeout／setInterval／AbortSignal.timeout／sleep）里出现**裸毫秒字面量** ⇒ 必红，超时常量**跨包重值**只报告。drill：注入自造锁 ⇒ 点名；注入 `setTimeout(f, 5000)` ⇒ 点名；撤回即绿）",
    argv: ["node","packages/scripts/verify-bounds.mjs","packages"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-40", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-io-discipline.mjs packages`（G2.2/C4：**写门面是通往磁盘的唯一一道门**——域内 src 不得裸调 rmSync／unlinkSync／renameSync／copyFileSync／writeFileSync／mkdirSync 或裸异步 rm(／unlink(／rename(／copyFile(；**方法调用**（io().rename(、this.io.remove(）放行；介质＝evolution-core/src/io.ts ＋ evolution-io-node 的 src。drill：往域内注入一个 rmSync ⇒ 点名必红；撤回即绿）",
    argv: ["node","packages/scripts/verify-io-discipline.mjs","packages"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-41", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-declarations.mjs packages`（G4/C5+C6：**声明了就必被渲染，例外必须显式**——A 生成视图里每个字段的 control 必须在 ParamCard.ts 有渲染分支；B **双向**对账 C6 表 `scripts/client-exceptions.json`（`{fieldId, reason, owner}`）：无平台件的 switch/select 字段**必须**在表里（缺 ⇒ 必红），表里**不得有**生成视图已不带的陈旧条目（有 ⇒ 必红）；C reason／owner 非空、id 唯一。drill：删一条例外 ⇒ 点名必红；加一条陈旧条目 ⇒ 必红）",
    argv: ["node","packages/scripts/verify-declarations.mjs","packages"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-42", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-graph-edges.mjs --self-test`（P0′ 读路径：技能\"参见边\"的解析与悬空检查门禁 —— 自证形进 CI；活根形 `--report` 只留 local/pre-tag，CI 无技能根会 exit 2。三态：0=边>0且悬空=0／1=悬空·自指·形态非法／2=CANNOT DECIDE；无降级读器，运行时读器不可用即 exit 2 且不给数字）",
    argv: ["node","packages/scripts/verify-graph-edges.mjs","--self-test"],
    lanes: ["local","ci-static"],
    drillCmd: "node packages/scripts/verify-graph-edges.mjs --self-test",
  }),

  gate("gate-43", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/gen-check-taxonomy.mjs packages --check`（G2/M1 视图：把「门禁 × 档位 × spec」的普查视图从**声明面生成**出来（`--report` 人读、`--json` 机读）；`--check` 判生成物与声明面一致。**空档位必须 exit 2**——一个跑不到任何 spec 的档不是\"干净\"，是真空）",
    argv: ["node","packages/scripts/gen-check-taxonomy.mjs","packages","--check"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-44", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-verdict-records.mjs packages`（G1/C7 判决记录：夹具四例＋健康对照——输入置空时每条 check 必须 `cannot-decide` 且 `missing≠∅` 且 **exit 2**；判决与理由必须同源，读数只计 `criterionEvaluated===true ∧ verdict==='fail'` 并按 `cause.kind` 分列）",
    argv: ["node","packages/scripts/verify-verdict-records.mjs","packages"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-47", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/gen-health-baseline.mjs packages --check`（G4/① 生产者：健康基线语料的**唯一作者**；消费侧缺产物一律 cannot-decide，不许绿色兜底）",
    argv: ["node","packages/scripts/gen-health-baseline.mjs","packages","--check"],
    lanes: ["local"],
  }),

  gate("gate-48", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/gen-line-manifest.mjs --check`（G0/0.7 复核：床清单必须与树一致 —— 生成物陈旧即红。这条是「退役包不得残留在在册交付件里」的守卫：io-fs 于 2b.2 退役后曾长期残留在 line-manifest.json 里，而当时没有任何档位以 --check 调用生成器。CI 形态是**三段**：`gen-line-manifest`（无条件重生成）→ `test -z \"$(git status --porcelain -- packages/scripts/files/line-manifest.json)\"`（入库副本必须与树一致；用 porcelain 而非 diff，因为未跟踪文件对 diff 不可见，而「根本没入库」正是这条门禁要抓的形态之一）→ `--check`。**产物格式**：`{ pin, bed: { mono }, entries: [{ id, kind, relPath }] }` —— entries 由**仓内名册**派生（`relPath` 相对 overlay 根），不含任何宿主绝对路径；`pin` 取 `git -C <root> rev-parse --short HEAD`，**不参与**逐字比对（身份是 id+kind，pin 随提交前进），`--check` 只断言它非 `unknown`，缺 pin ⇒ exit 2）",
    argv: ["node","packages/scripts/gen-line-manifest.mjs","--check"],
    lanes: ["local"],
  }),

  gate("gate-49", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-host-routes.mjs packages`（G4/W6 宿主数据面守卫：`HOST_ROUTES` 是 `/api/dsh-evolution/**` 路径的唯一家（4 surface/12 endpoint）；业务 `src` 不得出现 loopback fence／`webServer.register`／手抄路由 path；三包 must import `HOST_ROUTES`；G5 生成器落地后移除 client 豁免。**空扫描 exit 2**）",
    argv: ["node","packages/scripts/verify-host-routes.mjs","packages"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-50", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/gen-client-seam.mjs packages --check`（G5/W7 客户端生成物：`routes/route-client/contracts/fallbacks/states.generated.ts` 共 15 个生成物由 core `HOST_ROUTES`/`COMMAND_FALLBACKS`/`diagnostics.ts` 与 5 个模板渲染到 3 个 UI 包；`--check` 断言入库生成物=生成器输出（陈旧即红）；**生成器优先读构建后 core lib（R13），mirror 无 lib 时按约束静态读 HOST_ROUTES 字面量；找不到 HOST_ROUTES ⇒ exit 2**）",
    argv: ["node","packages/scripts/gen-client-seam.mjs","packages","--check"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-51", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-traceability.mjs packages --strict`（G7/W11 追账：52 项 universe（A-22/B-18/C-12）必须逐条覆盖；缺行/重复/未知 id/乱序/adopted 缺落点证据/deferred 无 trigger→**exit 1**，空矩阵→**exit 2**；`--planned` 只校验 schema/覆盖/顺序（探针注册归 W9，strict 模式另查 files/probes/gates 存在与预算实测））",
    argv: ["node","packages/scripts/verify-traceability.mjs","packages","--strict"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-54", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/evolution-merge-engine/verify-upstream.mjs`（engine 实质冻结：仅允许声明的 7 个 sourcePatchSet（凭据传输 + 上游 prompt-input 补丁）；其余 vendor 文件 bytes/sha256 必须与 upstream 全等；steps/config/prompt/seed/threshold 等 19 个实质面另行 fingerprint）",
    argv: ["node","packages/evolution-merge-engine/verify-upstream.mjs"],
    ci: { cwd: "upstream", argv: ["node","packages/evolution/evolution-merge-engine/verify-upstream.mjs"] },
    lanes: ["local","ci-static"],
  }),

  gate("gate-56", {
    kind: "script",
    tree: "overlay",
    title: "node packages/evolution/scripts/gen-about.mjs packages/evolution --check",
    argv: ["node","packages/evolution/scripts/gen-about.mjs","packages/evolution","--check"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-57", {
    kind: "script",
    tree: "overlay",
    title: "node packages/evolution/scripts/gen-bundle-patches.mjs packages/evolution --check",
    argv: ["node","packages/evolution/scripts/gen-bundle-patches.mjs","packages/evolution","--check"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-58", {
    kind: "script",
    tree: "overlay",
    title: "node packages/evolution/scripts/gen-client-guards.mjs packages/evolution --check",
    argv: ["node","packages/evolution/scripts/gen-client-guards.mjs","packages/evolution","--check"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-59", {
    kind: "script",
    tree: "overlay",
    title: "node packages/evolution/scripts/gen-client-tokens.mjs packages/evolution --check",
    argv: ["node","packages/evolution/scripts/gen-client-tokens.mjs","packages/evolution","--check"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-60", {
    kind: "script",
    tree: "overlay",
    title: "node packages/evolution/scripts/gen-param-client-view.mjs packages/evolution --check",
    argv: ["node","packages/evolution/scripts/gen-param-client-view.mjs","packages/evolution","--check"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-61", {
    kind: "script",
    tree: "overlay",
    title: "node packages/evolution/scripts/gen-param-docs.mjs packages/evolution --check",
    argv: ["node","packages/evolution/scripts/gen-param-docs.mjs","packages/evolution","--check"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-62", {
    kind: "script",
    tree: "overlay",
    title: "node packages/evolution/scripts/gen-requirements.mjs packages/evolution --check",
    argv: ["node","packages/evolution/scripts/gen-requirements.mjs","packages/evolution","--check"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-68", {
    kind: "script",
    tree: "overlay",
    title: "node packages/evolution/scripts/requirements.selftest.mjs",
    argv: ["node","packages/evolution/scripts/requirements.selftest.mjs"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-71", {
    kind: "step",
    tree: "overlay",
    title: "node packages/evolution/scripts/verify-layout-sync.mjs packages/evolution/scripts ../packages/scripts",
    command: "node packages/evolution/scripts/verify-layout-sync.mjs packages/evolution/scripts ../packages/scripts",
    lanes: ["ci-static"],
    runBy: "action",
  }),

  gate("gate-72", {
    kind: "script",
    tree: "overlay",
    title: "node packages/evolution/scripts/verify-probes.mjs packages/evolution",
    argv: ["node","packages/evolution/scripts/verify-probes.mjs","packages/evolution"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-73", {
    kind: "script",
    tree: "overlay",
    title: "node packages/evolution/scripts/verify-requirements.mjs packages/evolution",
    argv: ["node","packages/evolution/scripts/verify-requirements.mjs","packages/evolution"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-74", {
    kind: "script",
    tree: "mirror",
    title: "node packages/scripts/verify-line-identity.mjs --manifest packages/scripts/files/line-manifest.json --strict",
    argv: ["node","packages/scripts/verify-line-identity.mjs","--manifest","packages/scripts/files/line-manifest.json","--strict"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-75", {
    kind: "external",
    tree: "overlay",
    title: "retired: the duplicate graph-edges self-test row; gate-42 now includes a live fixture evaluation",
    lanes: ["local"],
    reason: "SC1a-02: this row duplicated gate-42's self-test and could never judge a real tree (no skills root in the repo). The table number stays reserved (ids are frozen, rows are not renumbered); gate-42 now runs the same self-test including a live fixture evaluation, so deleting this row removes a false-green surface instead of moving it.",
  }),

  gate("gate-76", {
    kind: "script",
    tree: "mirror",
    title: "node packages/scripts/verify-health-admission.mjs",
    argv: ["node","packages/scripts/verify-health-admission.mjs"],
    lanes: ["local"],
    registration: {"reason":"the health corpora baseline is produced by the build line; a bare local checkout has no baseline to judge","owner":"scripts/gates","expiry":"0.64.0","renewals":2,"plan":"CI release lane supplies the corpora; local runs keep the row registered until the baseline ships with the overlay","renewal":"Renewed at 0.61.0: local corpora are still absent; the CI release lane remains the green evidence."},
  }),

  gate("gate-77", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-i18n.mjs`（B6：4 个 UI namespace、全部 UI key、119 个参数文案、68 个 command-help key、31 个 host error，8 语言 key/占位符/生成物一致；**每个 UI key 必须有生产读者**：字面量、`.one` 派生或 `'prefix.' + value` 动态前缀，否则死键必红。`gen-i18n`/`gen-param-i18n`/`gen-host-errors` 的 stale 输出必红。drill：删一个 UI key ⇒ 必红；改一个占位符 ⇒ 必红；留一个无读者 key ⇒ 必红；重跑生成器即绿）",
    argv: ["node","packages/scripts/verify-i18n.mjs"],
    lanes: ["local","ci-static"],
  }),

  gate("ci-only-08", {
    kind: "script",
    tree: "overlay",
    title: "node packages/evolution/scripts/gen-protection-view.mjs --check",
    argv: ["node","packages/evolution/scripts/gen-protection-view.mjs","--check"],
    lanes: ["ci-static"],
    reason: "CI-only gate with no table row yet — local slot pending (G0-1)",

  }),

  gate("ci-only-19", {
    kind: "script",
    tree: "overlay",
    title: "node packages/evolution/scripts/verify-contract-anchors.selftest.mjs",
    argv: ["node","packages/evolution/scripts/verify-contract-anchors.selftest.mjs"],
    lanes: ["ci-static"],
    reason: "CI-only gate with no table row yet — local slot pending (G0-1)",

  }),

  gate("ci-only-20", {
    kind: "script",
    tree: "overlay",
    title: "node packages/evolution/scripts/verify-core-surface.mjs packages/evolution",
    argv: ["node","packages/evolution/scripts/verify-core-surface.mjs","packages/evolution"],
    lanes: ["ci-static"],
    reason: "CI-only gate with no table row yet — local slot pending (G0-1)",

  }),

  gate("ci-only-21", {
    kind: "script",
    tree: "overlay",
    title: "node packages/evolution/scripts/verify-exemptions.mjs packages/evolution",
    argv: ["node","packages/evolution/scripts/verify-exemptions.mjs","packages/evolution"],
    lanes: ["ci-static"],
    reason: "CI-only gate with no table row yet — local slot pending (G0-1)",

  }),

  gate("ci-only-23", {
    kind: "script",
    tree: "overlay",
    title: "node packages/evolution/scripts/verify-param-consumers.mjs packages/evolution",
    argv: ["node","packages/evolution/scripts/verify-param-consumers.mjs","packages/evolution"],
    lanes: ["ci-static"],
    reason: "CI-only gate with no table row yet — local slot pending (G0-1)",

  }),

  gate("ci-only-26", {
    kind: "script",
    tree: "overlay",
    title: "node packages/evolution/scripts/verify-test-lines.mjs packages/evolution --strict",
    argv: ["node","packages/evolution/scripts/verify-test-lines.mjs","packages/evolution","--strict"],
    lanes: ["ci-static"],
    reason: "CI-only gate with no table row yet — local slot pending (G0-1)",

  }),

  gate("gate-82", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-store-kernel.mjs packages`（DCR-85：query 无写锁、写入单一 HomeFence + IO seam、MVCC 路径已入 inventory）",
    argv: ["node","packages/scripts/verify-store-kernel.mjs","packages"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-83", {
    kind: "script",
    tree: "overlay",
    title: "`node packages/evolution/evolution-core/scripts/verify-cross-process-read.mjs`（DCR-85 R8：父进程持 HomeFence，子进程仍能读到同一 commit）",
    argv: ["node","packages/evolution/evolution-core/scripts/verify-cross-process-read.mjs"],
    lanes: ["local"],
    registration: {"reason":"needs the build overlay's installed platform lib graph; CI static lane lacks evolution-platform/node_modules, so a ci-static run cannot resolve @deepseek-ai/dsh-atomic-write","owner":"scripts/gates","expiry":"0.64.0","renewals":2,"plan":"run on the build line via the local lane after build-lib; the CI static lane keeps gate-82/89 static checks","renewal":"Registered at 0.61.0: the drill passed locally but the ci-static environment has no platform dependency install."},
  }),

  gate("gate-84", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-store-surface.mjs packages`（DCR-85 §9：每个 host command 有 surface id，每个 command-kind id 是真实 host command）",
    argv: ["node","packages/scripts/verify-store-surface.mjs","packages"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-85", {
    kind: "script",
    tree: "overlay",
    title: "`node packages/evolution/evolution-core/scripts/verify-store-head.mjs`（DCR-85：head 是唯一 commit point，缺失/损坏必须 fail closed）",
    argv: ["node","packages/evolution/evolution-core/scripts/verify-store-head.mjs"],
    lanes: ["local"],
    registration: {"reason":"needs the build overlay's installed platform lib graph; CI static lane cannot resolve the store's platform dependencies","owner":"scripts/gates","expiry":"0.64.0","renewals":2,"plan":"run on the build line via the local lane after build-lib","renewal":"Registered at 0.61.0: the drill passed locally but the ci-static checkout has no platform dependency install."},
  }),

  gate("gate-86", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-store-read-lock.mjs packages`（DCR-85：query 及其读 helper 不得出现 fence/withFileLock/acquire；mutate 独占 fence.run）",
    argv: ["node","packages/scripts/verify-store-read-lock.mjs","packages"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-87", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-store-lifecycle.mjs packages`（DCR-85：必需 `inject` 不得含可选 evolutionStore/authority；只读字面量 `inject` 数组（`export const inject` / `static inject`），构造期捕获交给 mount/late-provide 行为矩阵）",
    argv: ["node","packages/scripts/verify-store-lifecycle.mjs","packages"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-88", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-store-activation-oracle.mjs packages`（DCR-85：v2 介质判定只能经 state/activation.ts；迁移/激活文件除外）",
    argv: ["node","packages/scripts/verify-store-activation-oracle.mjs","packages"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-89", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-store-manifest.mjs packages`（DCR-85：tree manifest 只能经 StoreMutation.treeManifest 在 commit 事务内写；禁止 pre-commit putObject/publish 助手）",
    argv: ["node","packages/scripts/verify-store-manifest.mjs","packages"],
    lanes: ["local","ci-static"],
  }),

  gate("gate-90", {
    kind: "script",
    tree: "overlay",
    title: "node packages/evolution/scripts/verify-evolution-types.mjs packages/evolution",
    argv: ["node","packages/evolution/scripts/verify-evolution-types.mjs","packages/evolution"],
    lanes: ["local"],
    noDrillReason: "the drill would edit a test file and re-run tsc; the ratchet baseline is the evidence and a new diagnostic is rejected by exit 1. The mirror drill form cannot share the overlay path keys.",
  }),

  gate("gate-91", {
    kind: "script",
    tree: "mirror",
    title: "node packages/scripts/verify-architecture-invariants.mjs packages",
    argv: ["node","packages/scripts/verify-architecture-invariants.mjs","packages"],
    lanes: ["local","ci-static"],
    drillCmd: "node packages/scripts/verify-architecture-invariants.mjs packages --self-test",
  }),

]
