/**
 * Browser half of `@deepseek-ai/dsh-evolution` (single client bundle, `lib/client.js`).
 * Loaded only when the all bundle mounts the bare package-root UI row; the build wraps this module as
 * `window.__ModuleLoader__.load({ id, factory })`. G4 scaffold: a real loadable plugin module with an
 * explicit empty `inject`/`apply`; the workbench, settings, pending/merge/health views and locale
 * wiring are G4-UI. Client code imports only `shared/` and public platform client packages.
 */
export const name = 'evolution-ui'
export const inject: string[] = []

/** No views registered yet (G4-UI); the module still loads and applies cleanly. */
export function apply(): void {}
