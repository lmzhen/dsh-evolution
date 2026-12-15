# tests/domain/fixtures — frozen oracle subset

This directory is a **test-only copy** of the G1b oracle subset from the stage-0
corpus (`D:\dsh\_lab\evolution-1.0\corpus`, document `17-stage0-oracle-corpus.md`):

- `expected/codec.json` — 15 SkillDoc codec cases (`codec`)
- `expected/references.json` — 11 ReferenceIndex / rewrite / extract / restructure /
  consolidate cases (`references`)
- `fixtures/codec/**` and `fixtures/references/**` — the exact input bytes those
  cases reference (`input` fields resolve relative to this directory)

Source commit of the old 0.69.1 evidence: `D:\dsh\dsh-evolution-mirror` @
`9801ee2de`. The tests read this copy, never the lab path, so they run standalone
from a fresh checkout. The corpus is NOT shipped in the npm package: the package
`files` list only includes `lib/*.js`, `lib/rows/*.js`, `lib/types/**/*.d.ts` and
`locale/*.json`; `tests/` is never published.

`old` blocks in the expected JSON are recorded old behaviour and are only used as
contrast; target assertions follow each case's `target` block (fixed semantics for
CS-01/02/03/04/05/06/09/11/15, unchanged semantics elsewhere).
