/**
 * One home for the toolchain's locale set and absorbed-package roster (SC2a-02).
 */
import { OWNER_ALIASES } from './lib-param-owners.mjs'

/** The shipped locale order; every generator and the i18n verifier read this list. */
export const LOCALES = ['zh', 'en', 'ja', 'es', 'fr', 'de', 'ru', 'pt']

/**
 * Plugin-catalog directories that no longer carry their own package: their rows
 * mount as subpaths of a surviving package, so the catalog skips them until the
 * metadata migration lands. Derived from the owner aliases plus the retired
 * state-json row, so it cannot drift from the parameter registry.
 */
export const MERGED_AWAY = new Set([...OWNER_ALIASES.keys(), 'evolution-state-json'])
