import { EvolutionError } from '../shared/errors.ts'

/** Process-level single open kernel per canonical home directory (22 §1 / 24 B12). */
const openHomes = new Map<string, string>()

function keyFor(homeDir: string): string {
  const k = homeDir.replace(/\\/g, '/').replace(/\/+$/, '')
  return process.platform === 'win32' ? k.toLowerCase() : k
}

export function claimHomeSlot(homeDir: string, token: string): void {
  const key = keyFor(homeDir)
  const existing = openHomes.get(key)
  if (existing && existing !== token) {
    throw new EvolutionError('HOME_ALREADY_OPEN', { homeDir })
  }
  openHomes.set(key, token)
}

export function releaseHomeSlot(homeDir: string, token: string): void {
  const key = keyFor(homeDir)
  if (openHomes.get(key) === token) openHomes.delete(key)
}

export function isHomeOpen(homeDir: string): boolean {
  return openHomes.has(keyFor(homeDir))
}
