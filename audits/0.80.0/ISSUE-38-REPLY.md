# Issue 38 回复存档

- Issue: https://github.com/lmzhen/dsh-evolution/issues/38
- Posted comment: https://github.com/lmzhen/dsh-evolution/issues/38#issuecomment-8142146302 (2026-12-28)
- 状态：已回复、感谢 reporter 并关闭（CLOSED / COMPLETED，2026-12-28 06:56:12 UTC）。

---

Thank you for this detailed report — especially the exact `review.state` snapshots and the tool-call counts. They made the bug easy to track down, and the pointer to `lastTurn` / `advanceReview` was the right place to look.

**Reproduced and root-caused.** I reproduced the exact state on `@lmzhen/dsh-evolution-all@0.78.0` + DSH `0.3.0-rc.5`: a deep-review subagent finished one completed turn with tool activity and persisted `{"turnsSinceMemory":0,"turnsSinceSkill":0,"lastTurn":-1,"completionToolCalls":5}`.

One correction to the guess in the report: the platform child session's `turn/start` and `turn/end` both carry `turn: 1`, and the plugin did receive `deliver turn=1` / `turnEnd in.turn=1`. The `-1` did not come from the platform. The bug was in 0.78's review listener:

- In `rows/review.ts`, every `user/message` with an `id` was wrapped in a synthetic source `{kind:'evolution-review', form:'notice'}` before calling `isReviewNotice()`. That made ordinary user messages look like a claimed review notice.
- A subagent's task prompt from the parent (`agent-message`) arrives as such a `user/message`; the fake `claimed` event set the in-memory notice window to `{turn: 1}`.
- At `turn/end`, `turnEnd()` saw `settlesHere` (`input.turn >= outstanding.turn`), took the notice-settlement branch, reset `turnsSince*` to 0, and skipped `advanceReview()` entirely — leaving `lastTurn` at its initial `-1`. `completionToolCalls` is updated before that branch, which is why it kept growing. Each follow-up message to the subagent re-armed the fake notice, so it could never reach cadence.

**Fixed from 0.79.0, and fixed in 0.80.0** (published today, 2026-12-28): the review event pipeline now reads the real message `source` and only treats an actual Evolution review notice as a notice (`turn-pipeline.ts` `noticeRaw`); ordinary user/agent messages no longer open the notice window, so `advanceReview()` runs normally. The same code is in `0.80.0`.

Verified on `0.80.0` with DSH `0.4.0-rc.1` on an isolated real host: in-process subagent sessions now persist `lastTurn: 1` with counters advancing, e.g.:

- `review.state:9ea54e8e…` → `{"turnsSinceMemory":3,"turnsSinceSkill":1,"lastTurn":1,"completionToolCalls":3}`
- `review.state:4d766903…` → `{"turnsSinceMemory":0,"turnsSinceSkill":1,"lastTurn":1,"pendingDebt":{"memory":true,"skill":false},"completionToolCalls":16}`

So the subagent in that run did reach the memory cadence threshold and latched `pendingDebt`.

**Which version to use:** if you are still on DSH `0.3.0-rc.5`, install `@lmzhen/dsh-evolution-all@0.79.0` (the latest rc.5-compatible line; `0.79.0` contains the corrected notice handling). `0.80.0` targets DSH `0.4.0-rc.1` and is on npm `next`; `latest` remains `0.77.0` for DSH `0.3.0-rc.4`.

I'm closing this as fixed. If you still see a subagent with `lastTurn: -1` on `0.79.0` (rc.5) or `0.80.0` (0.4.0-rc.1), please reopen with the plugin version and the `review.state:<child-id>` value — and thanks again for catching this and writing it up so clearly.

