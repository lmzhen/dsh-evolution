/** Runtime opener for the build-time VaultHome façade: migration guards + Vault open. */
import { EvolutionError as LegacyError } from '../shared/errors.ts'
import { openVault, type OpenVaultOptions } from '../vault/vault.ts'
import { VaultMemoryHome, type VaultMemoryHomeOptions } from './vault-home.ts'

export interface OpenVaultMemoryHomeOptions extends OpenVaultOptions {
  readonly config?: VaultMemoryHomeOptions['config']
  readonly paths?: object
}

async function hasLegacyData(options: OpenVaultMemoryHomeOptions, root: string): Promise<boolean> {
  const paths = options.paths as Record<string, unknown> | undefined
  const migrationRoot = typeof paths?.migrationRoot === 'string' ? paths.migrationRoot : `${root}/migration`
  const stagingHome = await options.io.lstat(`${migrationRoot.replaceAll('\\', '/')}/home.db`)
  const activate = await options.io.lstat(`${migrationRoot.replaceAll('\\', '/')}/ACTIVATE`)
  if (stagingHome !== null && activate !== null) throw new LegacyError('MIGRATION_REQUIRED', { reason: 'staging-activate-present', staging: `${migrationRoot}/home.db` })
  if (stagingHome !== null || activate !== null) throw new LegacyError('MIGRATION_STAGING_INVALID', { reason: 'staging-incomplete' })
  if (await options.io.lstat(`${root}/home.db`) !== null) return true
  for (const dir of [options.skillsRoot ?? `${root}/skills`, options.memoryRoot ?? `${root}/memory`]) {
    const normalized = dir.replaceAll('\\', '/')
    const stat = await options.io.lstat(normalized)
    if (stat?.kind !== 'dir') continue
    const entries = await options.io.listTree(normalized)
    if (entries.some((entry) => !entry.path.startsWith('.'))) return true
  }
  return false
}

export async function openVaultMemoryHome(options: OpenVaultMemoryHomeOptions): Promise<VaultMemoryHome> {
  const root = options.root.replaceAll('\\', '/').replace(/\/+$/, '')
  if (await options.io.lstat(`${root}/state.db`) === null && await hasLegacyData(options, root)) {
      throw new LegacyError('HOME_NOT_MIGRATED', { homeDir: root, hint: 'run evolve-migrate plan' })
  }
  const vault = await openVault(options)
  return new VaultMemoryHome(vault, {
    ...(options.config === undefined ? {} : { config: options.config }),
    ...(options.paths === undefined ? {} : { paths: options.paths }),
  })
}
