/**
 * `@deepseek-ai/dsh-evolution` root export: the all-only UI mount row (bare package root).
 * The platform client-modules scan loads `lib/client.js` only for a row whose name is the bare package
 * specifier (`exactPackageSpecifier`), so this host half is intentionally empty: the browser half is the
 * client module (`./client`), and the workbench/settings views are registered there (G4-UI).
 * host bundles never mount this row, so they never load the client half.
 */
export const name = 'evolution-ui'
export const inject: string[] = []

/** Empty host half of the UI root row; the client half registers the workbench. */
export function apply(): void {}
