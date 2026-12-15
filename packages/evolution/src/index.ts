/**
 * `@deepseek-ai/dsh-evolution` root export: the all-only UI mount row (bare package root).
 *
 * The platform client-modules scan loads `lib/client.js` only for a row whose name is the bare
 * package specifier (`exactPackageSpecifier`), so the browser half — the workbench (overview,
 * skills, memory, review, approval, merge, curator, maintenance, health, diagnostics & params),
 * the 7-card settings page and the 8-language copy — lives in `src/client/` and is registered
 * there. This host half is intentionally empty (19 §2.4: host `apply` may be empty): the row's
 * only job is to make the client module load; host bundles never mount this row, so they never
 * load the browser half. Routes/commands stay in `./rows/runtime` (registered by the all/host
 * patches), so the host half needs no route registration.
 */
export const name = 'evolution-ui'
export const inject: string[] = []

/** Side-effect-free host half: loading this same-package client row is what mounts the UI. */
export function apply(): void {}
