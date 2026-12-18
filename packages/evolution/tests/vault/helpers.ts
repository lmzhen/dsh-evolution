import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createNodeVaultIo } from '../../src/platform/node-io.ts'
import { openVault, type Vault } from '../../src/vault/vault.ts'
import type { Actor } from '../../src/shared/model.ts'

export const human: Actor = { kind: 'human', id: 'tester' }
export const model: Actor = { kind: 'model', id: 'model-1', sessionId: 'session-1' }

export async function freshVault(): Promise<{ dir: string; vault: Vault; io: ReturnType<typeof createNodeVaultIo>; root: string; heldRoot: string }> {
  const dir = await mkdtemp(join(tmpdir(), 'evo-e2-vault-'))
  const io = createNodeVaultIo()
  const root = join(dir, 'evolution')
  const heldRoot = join(dir, 'evolution-held')
  const vault = await openVault({ root, io, heldRoot })
  return { dir, vault, io, root, heldRoot }
}

export function skillDocBlob(vault: Vault, body = 'Use this skill for tests.'): string {
  return vault.putText(`---\nname: demo\ndescription: Demo skill for tests\n---\n\n# Demo\n\n${body}\n`)
}
