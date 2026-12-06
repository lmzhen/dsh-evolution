# @deepseek-ai/dsh-evolution-tool-skill-manage

Model-facing `skill_manage` tool for reading and mutating reusable skills. It ships in `all` and the layered/full model-tool presets, not in host-only.

## Actions

`review`, `list`, `create`, `update`, `patch`, `delete`, `write_file`, `remove_file`, `restructure`, `extract`, `feedback`, `pin`, and `unpin`.

Create/update take a complete `SKILL.md`; patch replaces the first anchor unless `replace_all=true`. Support files are addressed by `file_path`. Restructure moves a body section into a support file; extract is a two-step proposal flow: the first call persists a proposal and returns `proposal_id`; call it again with that id to move the part into the owner (only the apply call writes). Delete archives to `.archive`, with `absorbed_into` recording an umbrella where applicable.

Created or edited skill files require valid YAML frontmatter. Protected bundled/hub skills reject mutation; pinned skills reject deletion and are read-only to background review.

## Write controls

The four authoring caps are tighten-only at the user layer: `skillContentChars`, `maxSkillFileBytes`, `maxSkillNameLength`, and `maxDescriptionLength`. `descriptionStrict`, `strictCrossSource`, citation/reference policy, support-file policy, version retention, and threat exemptions are described in [PARAMETERS.md](../PARAMETERS.md).

`skillWriteConfirm` defaults to `auto`, so unattended runs do not park on a question. `ask` waits for an answer; `timeout` cancels after `skillWriteConfirmTimeoutSeconds`. Ordinary approval can instead return a `pending_id` for replay through the approval service.

Staging stores the PLAN the approval replays: a restructure becomes a `SkillWritePlan` whose body op and every destination op carry the content hash (or absence) they expect — a sibling write that touches none of those targets no longer invalidates the record. A record whose targets did move is refused with `STALE_VERSION`; the operator can **re-stage** it in place (same id, plan rebuilt from today's bytes, never auto-approved). delete/extract still bind their input-tree digest until their write-path plan shapes land on `SkillWritePlan` (exit condition documented in `src/preview.ts`).

History keeps the configured number of content versions per skill. Older version entries leave the index, but their stored blobs currently have no automatic sweep, so long-lived libraries can retain historical bytes.

`maxSkillContentChars` remains a readable deprecated alias of `skillContentChars`; writes to the old name are refused (G0/S0.3).

