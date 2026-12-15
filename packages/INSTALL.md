# Install (single product)

This file is the canonical statement of the product install surface. The root [INSTALL.md](../INSTALL.md) owns commands and operational details.

## Upgrade runbook (platform first)

1. Upgrade the platform first.
2. Upgrade the family bundle.
3. Publish/verify the release artifacts; never publish before the gates. The publish step is last.

## Product forms

| Form | Package | What it does |
|---|---|---|
| All (default) | `dsh-evolution-all` | Every session gets the family model tools and UI. Use this unless you have a specific advanced reason not to. |
| Host (advanced) | `dsh-evolution-host` | Infrastructure only; no memory/skill model rows. For custom compositions, not the default. |

`all` is the only product installation. Partial capability is a row switch in the Plugins page, not a second install form.

## Internal composition (not product choices)

The 0.46/0.47 migration window is closed in 0.66. The one-click `dsh-evolution-preset` bundle, the `agent`/`layered` install paths, the installer-side preset composer and the preset-base table are gone. A profile still on 0.46/0.47 must be cleaned up with 0.65.x first; 0.66 does not rewrite legacy preset rows.

The two remaining bundles share infrastructure rows; mounting two double-registers services and the loader fails loud. Shrinking a product install means disabling rows or uninstalling `all`.

## Validation status

Target cohort: **DSH 0.3.0-rc.2** (0.69.1; 0.68.0 verified on 0.3.0-rc.1; 0.67.0 verified on 0.2.2-rc.5).

| Surface | Status | Basis |
|---|---|---|
| all | released (0.69.1) | 0.69.0 tag CI `49480344565` green on the rc.2 checkout + registry-fresh web smoke/doctor/PTC/UI; 0.69.1 component-meta test + i18n gate; release evidence in the 0.69.1 record |
| host | released (packed smoke) | source installer/lab and packed smoke; the web cohort covers `all`; `host` is not part of the web cohort |

Install targets are `web`, `headless`, and `desktop` profiles. Platform 0.3.0-rc.2 adds the standalone `cua-mcp` profile template (an MCP-only profile with no web/base or model turns); the installer mirrors the platform seed table, but `cua-mcp` is not a family install target.

## Known differences

- `/evolution` commands remain visible globally; automatic behavior is session-gated.
- Chat mode (`chat`) and minimal (`minimal`) do not load a skill tool/filesystem. The family hides its model tools, memory/skills guidance, memory snapshot and discovery awareness for those sessions, strips the platform skill-catalog message, and skips background review. Profile-level settings UI, `/evolution` commands and home-level background data remain available.
- `skill-health` is disabled in the `all` bundle by default.
- `reviewProvider`, `reviewContextMessages`, `reviewMessageChars`, `reviewMaxDepth`, and `reviewToolAllow` were removed from the registry and the bundles: no code ever read them. The review subagent takes its provider/model from the parent session header, and its tool allowlist is the parent's tools intersected with the family allowlist (a derived guarantee, not a knob).
- The local `evolution-io-node` backend guarantees same-path serialization only within one process. Cross-process read-modify-write over a shared home requires the platform `ctx.fs` provider; the Node backend alone is not a cross-process lock.

## Command fallbacks

Parameter viewing uses `/evolution params`; fallbacks cover `approval`, `skill-history`, `skill-health`, `merge`, and `diagnostics`; examples include `/evolution pending`, `/evolution restore`, `/evolution skills`, `/evolution merge`, `/evolution doctor`. The generated table lives in evolution-client-kit; if a fallback names a retired command, treat it as a documentation defect.

The 0.46/0.47 preset bases are documented only for the 0.65 migration path; 0.66 ships no preset-base table.

## Installer flags

`install-layered.mjs` accepts: `--mode`, `--profile`, `--home`, `--from-dist`, `--dry-run`, `--force`, `--repair`, `--version`, `--pnpm`, `--uninstall`, `--help`.

`--mode all` is the product install; `--mode host` is the advanced infrastructure plane. `--dry-run` reports changes without writing. `--from-dist <dir>` installs the packed release tarballs (`prepare-release` output) instead of the source tree; the CI packed-install guard uses it. `--repair` converts a mixed family profile to a single pnpm-managed `all` bundle; `--version` and `--pnpm` configure that repair (target version and pnpm executable). Any legacy agent/layered/oneclick value is rejected with an unknown-mode error.

## Merge control axes

The merge control model has three axes: merge-specific approval, host write capability, and the model path required by scan. The documentation and UI use `mergeApproval`, `platformWrite` for the first two, but they are not one switch. In the merge package, `platformWrite` is accepted as a fallback parameter and is overridden by the host approval capability when available. It is projected into run reports and snapshots rather than used as an admission check; host capability preparation is the actual write precondition. `mergeModelsRoot` applies to scan. Ordinary pair does not use that local screening dependency, but still requires the child-session model channel.
