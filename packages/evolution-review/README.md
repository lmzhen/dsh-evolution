# @lmzhen/dsh-evolution-review

Session review orchestration. It measures completed turns, defers due reviews to the appropriate task boundary, and delivers a memory or skill review prompt.

## Trigger model

Review is enabled by default. The memory and skill cadence intervals both default to 10 tool calls. A turn advances by its tool-call count, with the minimum/skill-use rules implemented by the shared review signal fold.

A cadence threshold reached during a task is latched; the review runs when the conversation completes rather than interrupting in the middle of the task. The default `skillReviewTrigger` is `cadence`. `completion` or `both` additionally allows one completion-channel skill review after a qualifying long session. Both channels are mutually exclusive at one boundary.

Subagent-origin and background-visibility sessions are excluded; PTC review shares the parent Session and creates no child Session. Variant deployments also require the session to carry the family model rows.

## Delivery modes

| Mode | Behavior | Recorded history |
|---|---|---|
| `aux` (default) | Runs a plugin-owned manual loop over the parent request prefix frozen at the completed-turn boundary. Native tools execute against the real parent agent; PTC runs directly through `ctx.ptcRuntime` against the frozen parent prefix; no child Session is created and no parent append happens. Memory and skill are independent tasks with independent leases; `review_done` is the only success terminal. | Emits `review-scheduled` and `review-completed`; the completion record includes task/kind/status, requests, toolCalls, waitCount, round limit, partial reason, the structured report, and the per-round cost trace. |
| `inject` (compatibility fallback) | Sends the kind-specific foreground review prompt into the parent session as an ordinary turn. `reviewWakeInject=true` uses a waking follow-up when available. Kept as a supported delivery mode: it is the documented fallback for a route that does not reuse a branch/background prefix. | Emits `review-scheduled`; does **not** emit `plan-applied`, so plan-based activity/replay stays empty. |

Both modes are rows of ONE delivery plan (`planDelivery({mode, trigger, debt})`): the plan selects the prompt, the queue summary, the emitted channel and the one-shot the executor settles, so the four turn-end paths share one implementation. A refused delivery never consumes the work: cadence debt stays owed, and the completion one-shot is rolled back.

| Mode | Trigger | Kind / tasks | Prompt & summary | Emitted channel | Settled |
|---|---|---|---|---|---|
| `aux` | cadence | one task per due domain (memory→skill) | built per task | `aux` | by the background run's settle |
| `aux` | completion | skill | built per task | `aux` | the completion one-shot (rolled back on refusal) |
| `inject` | cadence | combined / memory / skill | kind prompt + `auto-review:<kind>` | `inject` | the delivery (debt stays owed when refused) |
| `inject` | completion | skill | completion prompt + `completion review` | `completion` | the completion one-shot (rolled back on refusal) |

`reviewNotice=true` allows result notices for both paths: aux mode delivers one quiet result notice per completed review (its `finalText` itself stays audit-only and never becomes a parent message or a new parent turn). Aux never uses the combined prompt: memory and skill each get their own prompt and task. A no-op review must still finish with `review_done`; stopping without it is recorded as partial, not completed. Native review keeps the parent message prefix and the parent tool catalog; the two review tools are appended as an in-history tool addition after that prefix, and a route without in-history tool updates receives the explicit parent catalog plus the two review tools instead. PTC exposes only `run_code`. Unavailable tools/paths must be reported rather than silently ignored.

## Events and limits

The package emits `evolution/review-scheduled`, `evolution/review-completed`, `evolution/review-error`, and an aux `evolution/plan-applied` ledger entry. "A review is owed" is ONE per-session account (a `DebtBook`: one `owed` value with a write-through persisted mirror, the outstanding-notice window and the completion one-shot); every delivery and settlement goes through it, so work cannot be counted twice or half-cleared. The review knobs are resolved ONCE per turn-end (user > policy > row, one clamp per field) and the background result notice resolves its own snapshot. `reviewTimeoutMs` bounds the aux loop (default 300s; raise it, lower `reviewMaxRounds`, or raise `reviewMaxToolCalls` for unusually long reviews); each model round additionally gets `min(remaining, 60s)`, and a round is not started with less than 1s left. `reviewMaxRounds` (default 12) and `reviewMaxToolCalls` (default 50) bound model rounds and tool calls. At most `MAX_INFLIGHT_AUX_REVIEWS` (8) aux reviews run at a time: an over-cap boundary is refused and its debt stays owed for the next completed boundary — there is no queue and no queue time. The turn-end handler freezes the boundary prefix inside the same state transaction that resets the cadence counters, and a review starts only while the Session still sits exactly at that boundary seq; a Session that advanced keeps its debt owed instead of freezing a half turn. Cross-review writes are still serialized per resource by the review write locks and the mutation-authority lease. Every round is recorded in a bounded trace (input/output/cache-read/cache-write tokens, first-token delay, tool wait, outcome); a first round that bills uncached input without a cache read is flagged `cacheMiss` on the review record. Reaching any bound records `partial`/`timeout` with `hitRoundLimit` and `partialReason`, never `completed`, and the accumulated usage/request/action ledger is written even when the review aborts, times out, or fails. Review cadence state is persisted when `evolution-state` is available; without it, cadence can reset between turns, and the in-memory `DebtBook` (its latch, notice window and completion one-shot) is the only account — a restart is a fresh conversation boundary. If a provider does not reuse a branch/background prefix (`cacheReadTokens` stays near zero while foreground reads hit, i.e. `cacheMiss` repeats), switch `reviewMode` to `inject`; that runs the review as a parent turn on the same request series.

**Removed metadata:** `reviewProvider`, `reviewContextMessages`, `reviewMessageChars`, `reviewMaxDepth` and `reviewToolAllow` were declared but never read, so they are gone from the registry and the bundles. Provider/model come from the parent session header; native review sees the parent catalog but only the family allowlist executes, while PTC exposes only `run_code`.
`memoryInterval` and `skillInterval` were removed from the live row schema in 0.48 (G0/S0.3). They survive only in the family's old-document migration table and doctor's old-key report; a deployment config that still spells them must be rewritten to `reviewMemoryInterval` and `reviewSkillInterval`.


## Known limitations and migration

Step-by-step upgrade instructions: [docs/UPGRADE-0.39.md](../../docs/UPGRADE-0.39.md).

- **PTC sessions:** aux uses `ctx.ptcRuntime` directly on the frozen parent prefix; no child Session and no parent append. Native review tools execute through a review-owned native scope that shares the parent Session; `review_done`/`review_wait` are registered only while that review task executes. The PTC executor is an optional platform capability (base bundle ships it disabled; the PTC preset enables it), so a host without PTC mode reports `PTC_UNAVAILABLE` instead of silently falling back. Real-host PTC memory and skill reviews both completed; see `plugins/README` and the acceptance ledger for the exact version.
- **Minimal sessions:** the runtime guard hides the family model tools and this package skips AUX entirely when the active preset is `minimal`. Family UI panels/commands remain profile-level; the guard is a model/automation boundary, not a UI unload.
- **0.39 migration:** `branch` was removed from the closed `reviewMode` union. An existing `reviewMode: branch` profile patch now fails validation and deactivates the policy row; rewrite it to `aux` before restarting. Old branch activity records remain readable through `branchSessionId`; no new branch run is produced.
