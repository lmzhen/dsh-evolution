# tests/merge/fixtures — frozen merge golden subset

This directory is a **test-only copy** of the merge part of the stage-0 oracle corpus
(`D:\dsh\_lab\evolution-1.0\corpus`, document `17-stage0-oracle-corpus.md`), copied into the
product tree under the §5.4 allowance (fixtures subset < 200 KB). Tests read this copy, never
the lab path, so they run standalone from a fresh checkout.

Copied files (80 KB total):

- `fixtures/merge/skills/**` — the 19 hand-authored skills (SKILL.md + support refs + markers)
- `fixtures/merge/golden.json` — 171 pairs: 9 positives, 162 negatives, 9 hard negatives
- `fixtures/merge/corpus-meta.json` — managed / pinned / archived / usage signals (target policy + admission)
- `expected/merge.json` — the merge expected cases (pair identity, decision parse incl. MG-08,
  target policy, target-only protection, candidate-golden thresholds, selection policy)

Frozen hashes (sha256, raw bytes):

| file | sha256 |
|---|---|
| `fixtures/merge/golden.json` | `31a79aa5fec6f3f9a31123e74db9a862d3c27d38f7f12309ce0aed7ea3a69ea4` |
| `fixtures/merge/corpus-meta.json` | `2aa95ca9787a800aed375285deae24d852a0ad84c08dd48f588635983b7fd06d` |
| `expected/merge.json` | `729f296aecc0410a5921ed7f5415fdba4feca5253940e37cadf32ae14e952e5e` |

Source commit of the old 0.69.1 evidence: `D:\dsh\dsh-evolution-mirror` @ `9801ee2de`.
`old` blocks in expected JSON are recorded old behaviour and are only used as contrast; target
assertions follow each case's `target` block (MG-03/MG-07/MG-08/MG-23 fixed; identity unchanged).

The corpus is NOT shipped in the npm package: the package `files` list only includes
`lib/*.js`, `lib/rows/*.js`, `lib/types/**/*.d.ts` and `locale/*.json`; `tests/` is never
published. `golden.test.ts` asserts the golden/expected hashes above and the 19/171/9/162/9 counts.

Golden gate (`src/domain/merge/golden.ts`, thresholds from `expected/merge.json`):
recall 1.0, precision >= 0.85, hard-negative FP <= 2, candidates <= 20, 4 must-hit pairs
(`pdf-export+pdf-export-tool`, `release-notes+changelog-writer`, `deploy-service+deploy-alpha`,
`deploy-service+deploy-beta`). The deterministic prescreen is evaluated in `golden.test.ts`; the
same candidates are recomputed from the real DB projection in `authoring.test.ts`.
