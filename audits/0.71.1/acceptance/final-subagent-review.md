# Final non-author subagent review — 2026-12-20

- Reviewer: `final-subagent-reviewer-0801` (fresh independent subagent; not in `authors`)
- Scope: seven-axis final acceptance of the current 0.71.1 optimization candidate at `D:\dsh\dsh-evolution-1.0` and its `dist` tarballs
- Authorization: user explicitly accepted subagent review as final for this pure vibe-coding project; no human review required
- Verdict: **pass** for the current candidate, with the scope limits and non-blocking caveats below
- Receipt: [dist/review-record.json](../../../dist/review-record.json) (validated by `verify-review.mjs`, exit 0, 7/7 axes covered, 8 items, zero violations)

## Read and cross-checked

Read `EXECUTION-CHARTER.md`, `PROGRESS.md`, `TARGET-ARCHITECTURE.md`, `REMEDIATION-ANALYSIS.md`, `OPTIMIZATION-PLAN.md`, all eight original audit reports (`01`–`08`), WP0/WP1/WP4/WP10 and recent optimization acceptance/design records, `independent-code-review-2026-12-20.md`, `docs/developer/{architecture,development,verification,release-runbook}.md`, and the actual `vault/store.ts` / `change/vault-home-reader.ts` listTx and path-history changes (including 4B-5..4B-8). No source, test, or docs file was modified; only this note and `dist/review-record.json` were written.

## Independent executions on the current tree

1. **Full suite** (`DSH_EVOLUTION_PLATFORM_SOURCE=D:\dsh\_lab\evolution-1.0\g4-build\overlay\packages`, `DSH_EVOLUTION_PLATFORM_NODE_MODULES=C:\Users\limengzhen\AppData\Roaming\npm\node_modules\@deepseek-ai\dsh\node_modules`, `node --test "packages/evolution/tests/**/*.test.ts"`): **631 pass / 0 fail / 0 skipped / 0 cancelled, exit 0** (~134 s). Covers WP0 real Cordis/LocalJobRegistry/platform-source contract tests, WP4 migration fixtures, WP5 real platform result contracts, WP7/WP8 state machines, and WP1 global-revision/4B reads.
2. **Deterministic gates** (`run-gates.mjs --only G01,G02,G03,G04,G05,G06,G07,G08,G10 --skip-tests --skip-doc-links --typescript node_modules/typescript`, live `DSH_EVOLUTION_PLATFORM` set):
   - G01 verify-budget **PASS exit 0**: TypeScript AST, violations `[]`; `src.total 40,522/50,000`, `shared 2,684/2,712`, `platform 3,998/4,000`, `rows 1,485/1,500`, `maxFile 598/600`, tests declared 631, `scripts 7,981/8,000`.
   - G02 verify-structure **PASS exit 0**: R01–R09 zero violations, 1,016 import checks, exports 17/17, rows all 12 / host 8 / capability 10.
   - G03 verify-generated **PASS**, G04 verify-expiry **PASS**.
   - G05 verify-platform-contract **PASS exit 0** against live rc.2 source: `verifiedAgainstSource=true`, `checks=9`, `expectedVersion=0.3.0-rc.2`, manifests 0.71.1 / 3 packages, rows 12/8/10, client envelope true, violations `[]` (six surfaces printed `DEFERRED` from frozen anchors, not failures).
   - G06 verify-parity **PASS exit 0**: 360 = 259 implemented + 6 equivalent + 95 deleted; pending 0; violations 0.
   - G07 verify-mutations **PASS exit 0**: 24/24 anchors killed (14 behaviour, 10 gate), failed 0.
   - G08 verify-release-artifacts **PASS exit 0**: `dist`, 3/3 tarballs, files 273/13/13, rows all=12 / host=8, violations `[]`.
   - G10 verify-tag-evidence **PASS exit 0** for historical tag v0.71.1 (`measured 8b32433b9`), unchanged.
3. **WP0 audit probes**: 3/3 PASS exit 0 (state-projection-5000, threat-scan-long-filler-window, nul-skip-authorizer).
4. **G09 direct rerun** on current dist plus isolated fixture and final6 fresh evidence: `node packages/scripts/verify-published.mjs --root . --dist dist --version 0.71.1 --registry-dir D:\dsh\_lab\evolution-1.0\r33-isolated\registry-fixture --fresh-evidence D:\dsh\_lab\evolution-1.0\r33-isolated\fresh-profile.json --json` → **exit 0**, violations `[]`, rehearsal true, all 12/host 8 boot pass.
5. **Artifact hashes** recomputed independently and matched `dist/manifest.json` and registry fixture bytes:
   - main `925,318 B` `6ec682351e07b6d31770f6e32fcca830f30380903584d9467686e594b842f6b6`
   - all `5,002 B` `98f5016ec3d230bc8a01e1b2440c22a475e0e41bda9445b7df42be3d650fd281`
   - host `3,950 B` `04ab76e045f67eae1c8556ae94d8fc4e262a24e499b91167b145b66f0cdc8acc`
6. **G11 purposefully not claimed**: `verify-release-evidence.mjs --dist dist --evidence evidence/release-evidence.json` exits **1** with `EVIDENCE_PACKAGES_BINDING` (historical published 904,276 B / `347b823c…` vs current 925,318 B / `6ec68235…`). Historical evidence was not rewritten.
7. **`verify-review.mjs`** on `dist/review-record.json`: **exit 0**, independent true, verdict pass, 7/7 axes, no violations/cannot-decide.

## Seven-axis judgment

- **budget**: pass — G01 actual run, margins tight but non-blocking.
- **structure**: pass — G02 + G03/G04 + G07 actual runs; recent SQL/listTx/path-history changes inspected and consistent with tests (`c.intent`/`global_rev < beforeRev` pushdown, A-only limit only when no post-filter `runId`, full-history cache keyed by vault head).
- **parity**: pass — G06 actual 360/360 accounted, explicit deletion/retired whitelists.
- **platform-contract**: pass — G05 live rc.2 anchors + real platform tests in 631-test suite.
- **migration**: pass — full migration fixture suite includes stage/switch/rollback, source fingerprint STALE, tamper fail-closed, memory overlay rollback, read-only verify, archive/history/mode fidelity, pending memory proposal approval; G07 receipt mutation anchor killed.
- **real-machine**: pass **only in the authorized scoped sense** — isolated local registry fixture install into fresh final6 homes, actual isolated `dsh web` boot (ports 3248/3249, no boot warning), eight read-only API queries all HTTP 200/ok for both all and host forms (`r33-isolated/fresh-profile.json`, `r33-isolated/logs/final6-boot-api-evidence.json`). No browser UI, desktop/CUA, write flow, or public npm registry acceptance is claimed or implied.
- **release**: pass **only for current candidate artifact/build/rehearsal integrity** — real G08 dist artifacts match manifest/hashes and G09 rehearsal on exact bytes exit 0. No public publish/tag/push/provenance and no G11 pass claimed.

## Non-blocking caveats

- Budget headroom is very tight (platform 3,998/4,000, shared 2,684/2,712, maxFile 598/600, scripts 7,981/8,000).
- Accepted WP1 performance tradeoffs remain: listTx still loads `state_tx`/proposal tables, first path-history rebuild per head is O(C), merge prescan truncates after 250k compared pairs with honest `truncated`; none is a concrete correctness failure in this review.
- `PROGRESS.md`, `INVARIANT-MATRIX.md`, and several developer docs retain older in-progress counts/statuses (510 tests, old file/budget descriptions, stale table counts); WP11 was not separately marked closed. This receipt is the current candidate's acceptance record, not a rewrite of historical progress docs, and should not be read as evidence that those prose docs were refreshed.
- G11 historical evidence intentionally mismatches the new candidate; parent may produce fresh binding/release evidence later. This review does not authorize or perform release/tag/push.
