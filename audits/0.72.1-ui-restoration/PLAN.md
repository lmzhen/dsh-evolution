# UI restoration charter (follow-up to 0.72.0)

## Direction from the user

The functional corrections shipped in 0.72.0 (truthful state machines, contract typing, error/concurrency fixes, accessibility behaviour) are necessary. They are not a mandate to replace the product's visual language. Continue work on the original UI, preserving its aesthetics, hierarchy, density and familiar controls. A bug fix must not be used as an excuse to make the interface look like a new design.

## Visual baseline

- Baseline: published `v0.71.1` (`b7c1c51fb88cf3fdd978f7d174d1d3f29f4fd327`), the last release before the optimization candidate `fcd7f5bdd` entered `0.72.0`.
- `0.72.0` is already published and immutable. Any restored UI will ship only as a later patch after explicit approval; this work does not move tags or publish versions.
- Compare old and new against the same profile data, viewport, locale and theme. A fresh light-theme home is not a substitute for a real populated profile comparison.

## Design rule: behaviour may become truthful; appearance stays original

1. Freeze the original `.evo-*` CSS tokens, typography, spacing, radii, colours, page skeleton, nav density, card composition and notice placement. No new visual system, theme or decorative component set.
2. Restore the original presentation where a 0.72.0 delta was only cleanup, guessed fallback removal, performance refactoring, dead code deletion or wording churn.
3. Where old appearance depended on a lie, keep the corrected behaviour but deliver it with the old components and layout. Do not add louder badges, extra panels or novel styling merely to announce the fix.
4. Some state changes cannot be pixel-inert: a false alarm must stop looking like an alarm; a refused save must not look successful; an unwired control must not look operative; a stale/expired approval must not look like an ordinary actionable pending item. These are the only permitted visual deltas, must be minimal, and must be listed with before/after screenshots and the exact functional reason.
5. No functional regression may be excused by aesthetics: typed contracts, stale-base protection, truthful write feedback, correct memory units, valid approval actions and incomplete-audit warnings remain.

## Root-cause implementation rule (no patch-on-patch)

- Diagnose each visual delta at its owner: a shared design token or primitive, a component's state-to-presentation mapping, a stale data contract, or an unnecessary markup branch. Fix that owner once; do not special-case screenshots, append override CSS, duplicate a component, or keep the drifted implementation alongside a restored one.
- A necessary semantic exception must be driven by one authoritative value (for example `field.applies`, the backend state, or service `actions`) and rendered through existing primitives. It must never be re-derived by guessing text, CSS classes, DOM order or client-side heuristics.
- Prefer deleting the cause of a spurious visual delta to layering a compatibility rule over it. If old copy/data is still needed for a truthful state, name and type it once at its source instead of cloning strings in multiple views.
- Add regression gates at the right layer: primitive/state-mapping tests for behaviour, baseline screenshot comparison for appearance, and a repository check that the shared visual baseline differs only at reviewed exceptions. The future guard must catch accidental visual drift without freezing legitimate data-dependent text.
- Do not weaken or delete tests to make a restoration green. Rewrite an assertion only when it encodes the superseded visual treatment rather than the corrected meaning, and pair it with a regression for the original bug.
- Every refactor or replacement must delete its superseded implementation in the same slice: old code paths, old branches, old CSS selectors/tokens, obsolete i18n keys/copy, stale exports/config, and tests whose only subject was the replaced implementation. Cover all references and prove the old symbol/rule is absent; never keep two live implementations, a compatibility shim, or debt merely because removal takes extra work. In this restoration, removing `--clamped` and its list-side consumer is the reference pattern for subsequent slices.

## Initial disposition of 0.72.0's visible deltas

| Delta | Functional necessity | Restoration treatment |
|---|---|---|
| Overview totals (skills/memory) no longer styled as warnings | High: false alarms bury real work | Keep truthful alarm state. Re-check neutral cards against original spacing/colour; do not restore a warning look merely to keep the old silhouette. |
| Settings write refusal keeps draft and reports error | High: was a lying success path | Keep. Error uses original notice component. |
| Settings unwired fields disabled | High: controls previously claimed effect they lacked | Keep disabled truth; remove the newly added yellow badge prominence if possible and express it through the original muted helper/copy footprint. |
| Skills detail displays complete description | Medium-high: data was unreadable | Keep readability. Prefer an original-style disclosure (`展开`) if always-expanded text changes detail composition too much; list remains the original two-line summary. |
| Memory budget/status corrected | High: wrong units and leaked protocol strings | Keep numbers/state truth. Preserve original fact-row composition and styling as far as truthful values permit. |
| Approval stale/expired actions corrected | High: missing/incorrect actions | Keep. Differences are limited to previously broken states and use existing status/button styles. |
| Maintenance/curator honest failure notices | High: false success/“no issues” | Keep. Diff only on failure/partial states. |
| Merge fabricated recent-run line removed | Correctness cleanup; de facto absent on real data | Do not resurrect guessed data. If the old line had real user value, populate it from a real backend source in a separate functional change, not a fake front-end shape. |
| Tabs ARIA/keyboard, keyed subscriptions, serialized actions | No intended aesthetic change | Keep; verify default appearance is pixel-identical to baseline. |

## Execution order

### Multimodal evidence and consumer-quality design acceptance

- Actually obtain, open and inspect real rendered screenshots of the published historical `v0.71.1` baseline. Source/CSS reads and text DOM dumps may explain a change but never replace looking at the baseline and candidate images.
- Capture screenshots repeatedly while restoring: before, intermediate and final; old baseline, published `0.72.0` and restored candidate; normal + warning/error + settings/detail states; dark/light and narrow/wide where applicable. Archive the image files and reference them from acceptance records. Screenshots are required acceptance evidence, not optional illustration.
- Judge each screenshot as a mainstream consumer-product user, not as an engineer accepting a spec or proving a regression: clear hierarchy, comfortable first-screen density, obvious primary vs secondary actions, calm healthy states and prominent real exceptions, instantly readable controls/states, plain-language copy without protocol jargon, stable alignment/spacing, restrained colour consistent with original themes/skins. “The old version did this” or “the backend supports it” is not sufficient justification for a poor-looking or confusing surface.
- When review finds a visual or usability flaw, fix the owning shared component/semantic layer, delete superseded presentation code, rebuild and recapture. Record the verdict and remaining bounded limits.

### Delivery authorization

The user explicitly authorized the final patch release as **0.72.1** through the normal official `v0.72.1` tag and GitHub Actions OIDC release workflow after verification. No `vibe` tags. Published `0.72.0` artifacts/tags and historical evidence stay immutable. After publication, install the public npm `0.72.1` artifact into fresh isolated profiles, repeat real web/browser acceptance, capture screenshots, and archive results.

1. Build an old/new real-interface comparison corpus on identical seeded data: overview with skills/memory and real alerts, settings with live + unwired fields, skill detail with long description, memory token/char modes, approval normal/stale/expired, merge empty/nonempty, maintenance complete/incomplete, health/diagnostics.
2. Produce a visual delta ledger with screenshot coordinates and owning source hunks; separate appearance drift from required truth-state changes.
3. Implement minimal restoration on current code, without reverting backend correctness or weakening tests. Update tests only where they asserted the new presentation; keep assertions for its corrected meaning.
4. Rebuild and rerun unit tests, budget, structure/contracts, and real browser captures for both forms/themes relevant to the affected profile.
5. Present old / current / restored screenshots and remaining unavoidable deltas for explicit acceptance. The user has already recorded explicit release authorization for the final patch **0.72.1** (above); the visual acceptance and verification record is [ACCEPTANCE.md](ACCEPTANCE.md). No later version or vibe tag is authorized.
