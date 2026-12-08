/**
 * Release-lane runnable checks: pack/audit/evidence/probe coverage and the packed-install smokes.
 *
 * Data only: ids are FROZEN (see W10 §16.3) — never renumber, never derive from position.
 * `title` is the human Command column text; `argv` is the executable form (null = registered cannot-decide).
 */
import { gate } from './model.mjs'

export const release = [
  gate("gate-16", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-profile-bundles.mjs --self-test`",
    argv: ["node","packages/scripts/verify-profile-bundles.mjs","--self-test"],
    lanes: ["local","ci-release","ci-windows"],
  }),

  gate("gate-27", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-platform-ranges.mjs --manifest-dir packages/evolution/.release-staging`（**发布期**：每个 staged manifest 的 `@deepseek-ai/dsh-*` 必须逐字等于 platform-line.json 派生的 peers 范围、`engines.dsh` 必须等于 engines 窗口；vendored 范围由 `lib-vendored-ranges.mjs` 单源钉住；同时打印双谓词窗口网格两表读数 ✓）",
    argv: ["node","packages/scripts/verify-platform-ranges.mjs","--manifest-dir","packages/evolution/.release-staging"],
    // Release-only product: .release-staging exists only after pack. In CI the family tree is the
    // workspace checkout and the artifact lives under upstream/, so the override runs there.
    lanes: ["ci-release"],
    after: ["gate-16"],
    ci: { cwd: "upstream", argv: ["node","packages/evolution/scripts/verify-platform-ranges.mjs","--manifest-dir","packages/evolution/.release-staging","--our-scope","$NPM_SCOPE"] },
  }),

  gate("gate-45", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-check-registry.mjs packages --strict`（七轴总账：闭包／可执行性／到期／**mutation 覆盖（读 reports/mutation-coverage.json 的签名台账，6 探针逐条）**／**生产者接线（每条 check.requires 的 producer 必须有 manifest 行或 CI action 执行）**／真空证伪／占位符——在册的轴计数与实测不符即红，闭包破了即红）",
    argv: ["node","packages/scripts/verify-check-registry.mjs","packages","--strict"],
    lanes: ["ci-release"],
    after: ["gate-27"],
  }),

  gate("gate-46", {
    kind: "script",
    tree: "mirror",
    title: "`node packages/scripts/verify-mutations.mjs --coverage`（G5/1 变异库：每条 check 需 `checkMutations` 记录，缺／残 ⇒ cannot-decide；`--only <id>` 现场打补丁→跑→断言语义→还原并校验哈希；`--self-test` 必须抓出等值 mutation 与矛盾期望，抓出即 **exit 0**；`--probes [--only <probe>] [--list] [--ledger <path>] [--no-stamp]` 逐条执行 `probes.json` 的 mutation fixture：快照→应用→探针必红→还原校验→写 `reports/mutation-coverage.json` 签名台账）",
    argv: ["node","packages/scripts/verify-mutations.mjs","--coverage"],
    lanes: ["ci-release"],
    after: ["gate-45"],
  }),

  gate("gate-52", {
    kind: "external",
    tree: "mirror",
    title: "`node packages/scripts/verify-release-evidence.mjs packages/evolution/dist/release-evidence.json`（W2/W3/W10/W11 发布证据的独立复算：schemaVersion=2、platformLine 与 platform-line.json 逐字、manifests 范围一致；`--gates-artifacts <dir>` 从本次 run-gates 产物重算 gate 台账、`--traceability-root <dir>` 由 verify-traceability 重算 52 项；`--release` 时另要求 ciFace/gates/S1–S4 全 pass——blocked 不算 pass。缺文件/不可解析→**exit 2**）",
    lanes: ["ci-release"],
    reason: "Release evidence is a workflow job step (the validate action's staging replay and the independent gates job), not a gate: a gate must judge, not produce or re-verify a file the publish job owns. The publish job no longer runs it after assemble — assemble validates before writing and the independent replay lives here. The table number stays reserved (ids are frozen).",
  }),

  gate("gate-53", {
    kind: "external",
    tree: "mirror",
    title: "`node packages/scripts/assemble-release-evidence.mjs packages/evolution/dist/release-evidence.json --rehearsal packages/evolution/scripts/release-evidence-rehearsal.json --gates-report <recompute-release-gates.json> --traceability-report <recompute-release-gates.json> --ci-face ci --os ci --generated-at <CI instant> --evidence-status measured`（W3/W10 发布证据装配：把 pack 写出的 schema-2 骨架与本仓演练快照（S1–S4 spike 证据）合并，gate 台账与 W11 traceability **由独立 job 从本次 run 产物重算**，装配瞬间/状态由 CI 环境注入；写入前校验（含 platformLine 副本）不合格→exit 1/缺注入→exit 2）",
    lanes: ["ci-release"],
    reason: "Release evidence is assembled by the publish job (assemble → audit → publish), not by a gate: the old row produced the evidence inside a gate, which is the synthesis this phase removes. The table number stays reserved (ids are frozen).",
  }),

  gate("gate-92", {
    kind: "external",
    tree: "mirror",
    title: "`node packages/scripts/recompute-release-gates.mjs --gates-dir \"$RUNNER_TEMP/gates\" --traceability-root packages --measured-commit \"$MEASURED_COMMIT\" --out release-gates.json`（SYS-G15-EVIDENCE：独立 job 从本次 run 的 run-gates 产物重算 gate 台账（只认 pass+criterionEvaluated），并由 verify-traceability 重算 52 项 traceability 绑定到 measured commit；任一 gate 非 pass / replay 不可判→exit 1/2）",
    lanes: ["ci-release"],
    reason: "Release evidence recompute is a workflow job step (the independent release-gates job), not a gate: a gate must judge, not produce the evidence planes the publish job consumes.",
  }),

  gate("gate-55", {
    kind: "step",
    runBy: "action",
    tree: "overlay",
    title: "node packages/evolution/scripts/audit-release-tarballs.mjs packages/evolution/dist --version \"${RELEASE_VERSION#v}\" --platform-range \"$RANGE\"",
    command: "node packages/evolution/scripts/audit-release-tarballs.mjs packages/evolution/dist --version \"${RELEASE_VERSION#v}\" --platform-range \"$RANGE\"",
    lanes: ["ci-release"],
    reason: "action step — executed by its lane/action step, not by run-gates",
  }),

  gate("gate-78", {
    kind: "step",
    runBy: "action",
    tree: "overlay",
    title: "node packages/evolution/scripts/verify-platform-envelope.mjs --manifest-dir packages/evolution/.release-staging --line platform-line.json",
    command: "node packages/evolution/scripts/verify-platform-envelope.mjs --manifest-dir packages/evolution/.release-staging --line platform-line.json",
    lanes: ["ci-release"],
    reason: "action step — every staged platform range must equal the cohort union before upload",
  }),

  gate("gate-79", {
    kind: "step",
    runBy: "action",
    tree: "overlay",
    title: "node packages/evolution/scripts/verify-cohort-host.mjs --dist packages/evolution/dist --version <cohort-member> --source ci",
    command: "node packages/evolution/scripts/verify-cohort-host.mjs --dist packages/evolution/dist --version <cohort-member> --source ci",
    lanes: ["ci-release"],
    reason: "action step — per-cohort clean install, boot and row-survival reading",
  }),

  gate("gate-70", {
    kind: "step",
    runBy: "action",
    tree: "overlay",
    title: "node packages/evolution/scripts/smoke-packed-install.mjs packages/evolution/dist --assets-only",
    command: "node packages/evolution/scripts/smoke-packed-install.mjs packages/evolution/dist --assets-only",
    lanes: ["ci-release","ci-windows"],
    reason: "action step — executed by its lane/action step, not by run-gates",
  }),

]
