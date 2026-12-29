/**
 * Review prompt texts (ported from old `evolution-core/src/prompts.ts`; the operational steps the
 * model follows are preserved: signal list, class-level target, support-file taxonomy, one skill
 * per pass, write only through `skill_manage`, respect protected skills). The platform adapter
 * delivers these as a user turn for `inject`/manual `/evolution review`; the aux executor appends
 * its own completion instruction (`AUX_COMPLETION_INSTRUCTION`).
 */
export type ReviewKind = 'memory' | 'skill' | 'combined'

const MEMORY_REVIEW_BODY = `Focus on durable facts that change future collaboration:

1. The user: role, context, stable preferences, constraints, and facts they would want remembered.
2. The work: how deliverables should be judged across future tasks — quality bar, format, sources/tools, and collaboration conventions.

Do not store task progress or reusable procedures; procedures belong in skills.
Prefer merging or replacing an existing entry over adding a near-duplicate.
Keep the entry compact.`

const SKILL_REVIEW_BODY = `Review the conversation above and update the skill library.

Update only when the session contains a durable lesson that changes how this class of task should be done. A precise no-op is a valid outcome.

Target: a class-level skill with a compact SKILL.md and a references/ directory for session-specific detail.

Do at most one skill per review pass; do not attempt a library-wide sweep.

Signals include:
- The user corrected style, tone, format, verbosity, workflow, or approach.
- A reusable technique, durable interface or environment fact, repair or troubleshooting procedure emerged that will recur.
- A loaded skill proved wrong, incomplete, or outdated.

Any one of these warrants a decision; it does not by itself require a write.

A one-off environment failure, transient error, or "tool X is broken" claim is not a lesson. Capture only a reproducible setup or repair procedure that will recur.

Read before writing. Update only skills whose body you have read in this review pass. A new skill has no body to read; before choosing, search the existing library with the available skill tools.

Update when an existing class-level owner shares the lesson's trigger and audience.

Create a new class-level skill when the lesson has a distinct trigger or audience and would make that owner heterogeneous. A class-level skill can serve at least two different future events; if the lesson serves only this incident, fold it into an existing owner's body or support file.

When only session-specific detail changes, add a support file under the owner.

Name a new skill for its class, not for a PR number, error string, feature codename, or session artifact.

A user correction about how a class of task should be done belongs in the skill that governs that task.

Leave consolidation to the curator; focus this pass on the smallest edit that carries the session's lesson.

A skill body contains reusable decisions: when to use it, what to do, and how to verify. Session-specific narratives, dated logs, one-off evidence, and version details that do not change the decision belong in references/. Support files: references/ for detail or knowledge banks; templates/ for starter files; scripts/ for re-runnable checks and generators. When you add a support file, add the SKILL.md line that points to it; a file no pointer reaches is invisible next session.

Before adding explanation to a skill, check whether its body is carrying session-specific detail that belongs in references/. When a loaded skill's body has grown past its decision content — long session logs, dated evidence, or detail that does not change the trigger or the procedure — move self-contained sections to references/ with skill_manage restructure, keeping the pointer line. Keep the trigger, the decision procedure, commands, and verification in SKILL.md. Offload whole sections; do not rewrite the body to make it shorter.

A skill must use only tools, commands, and paths available in this session. If one is unavailable, replace it only with a verified local equivalent; otherwise leave it unchanged and report the limitation. Do not invent command names.

Write skills only through skill_manage. If its guard refuses a write, report the refusal and do not work around it. Respect protected skills (bundled, hub-installed, pinned) and their guards. If a lesson can only live in a protected skill, report it and leave that lesson unapplied; continue with any other lessons.`

const COMBINED_REVIEW_BODY = `[Auto-review]
Apply both review passes below.

## Memory
${MEMORY_REVIEW_BODY}
After the memory pass, continue to the Skills pass. If nothing is worth saving, say "Nothing to save (memory)."

## Skills
${SKILL_REVIEW_BODY}`

export const INJECT_MEMORY_REVIEW_PROMPT = `[Auto-review — Memory]
${MEMORY_REVIEW_BODY}

If nothing is worth saving, say "Nothing to save." and stop.`

export const INJECT_SKILL_REVIEW_PROMPT = `[Auto-review — Skills]
${SKILL_REVIEW_BODY}

If nothing durable exists, say "Nothing to save." and stop.`

export const INJECT_COMBINED_REVIEW_PROMPT = `${COMBINED_REVIEW_BODY}

If nothing durable exists in either pass, say "Nothing to save." and stop.`

export const INJECT_COMPLETION_SKILL_REVIEW_PROMPT = `[Auto-review — Skills · task complete]
${SKILL_REVIEW_BODY}

If nothing durable exists, say "Nothing to save." and stop.`

/** The four prompts the delivery planner and the manual `/evolution review` entry use. */
export const REVIEW_PROMPTS = {
  memory: INJECT_MEMORY_REVIEW_PROMPT,
  skill: INJECT_SKILL_REVIEW_PROMPT,
  combined: INJECT_COMBINED_REVIEW_PROMPT,
  completion: INJECT_COMPLETION_SKILL_REVIEW_PROMPT,
} as const

/** Manual `/evolution review [memory|skill|combined]` prompt (inject semantics; never runs a review). */
export function reviewPrompt(kind: ReviewKind): string {
  return kind === 'memory' ? REVIEW_PROMPTS.memory : kind === 'skill' ? REVIEW_PROMPTS.skill : REVIEW_PROMPTS.combined
}

/** Appended to aux prompts only: finish with a JSON report instead of adding review-only tools to the parent prefix. */
export const AUX_COMPLETION_INSTRUCTION = 'When all durable changes for this review are complete, reply with ONLY one JSON object and no other text: {"summary":"...","memoryChanged":false,"skillsChanged":[],"unresolved":[]}. summary must be a string; memoryChanged must be a boolean; skillsChanged and unresolved must be arrays of strings. Do not call any tools in that final reply, and do not wrap the JSON in code fences. A precise no-op is a completed review: reply with the JSON object and an unchanged report instead of stopping silently. If a write reports a lock or conflict, re-read the target and retry once; if it still fails, finish with the JSON report and record the issue in unresolved. Never reapply a stale patch.'

/** Follow-up user message after a final model reply that does not parse as the review report. */
export const AUX_REPORT_CORRECTION = 'Your previous reply did not contain the required final JSON report. Do not call any tools. Reply with ONLY a JSON object with keys summary (string), memoryChanged (boolean), skillsChanged (string[]), and unresolved (string[]); no prose or code fences.'
