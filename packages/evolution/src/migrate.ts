#!/usr/bin/env node
/** Legacy `./migrate` entry now delegates to the E2 offline migration CLI. */
import { realpathSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { main } from './migrate/e2-cli.ts'

export { runE2Migrate, main, type E2CliIO, type E2CliResult } from './migrate/e2-cli.ts'

function invokedDirectly(): boolean {
  if (process.argv[1] === undefined) return false
  try { return import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href }
  catch { return false }
}

if (invokedDirectly()) {
  main().then((code) => { process.exitCode = code }).catch((error: unknown) => { console.error(error); process.exitCode = 1 })
}
