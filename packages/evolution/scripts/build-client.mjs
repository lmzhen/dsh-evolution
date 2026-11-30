#!/usr/bin/env node
/**
 * Build the browser half into the platform loader artifact (lib/client.js).
 * Requires tsdown from the surrounding build tree; no extra runtime deps.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const cwd = dirname(dirname(fileURLToPath(import.meta.url)))
const tsdown = process.env.TSDOWN ?? join(process.cwd(), 'node_modules', 'tsdown', 'dist', 'run.mjs')
const config = join(cwd, 'tsdown.client.tmp.mjs')
const staging = join(cwd, '.client-build')
writeFileSync(config, [
  'export default {',
  '  workspace: false,',
  "  entry: ['src/client/index.ts'],",
  "  outDir: '.client-build',",
  "  format: ['cjs'],",
  "  platform: 'browser',",
  "  target: 'es2022',",
  '  dts: false,',
  '  clean: true,',
  "  external: [/^react($|\\/)/, /^@deepseek-ai\\//],",
  "  outputOptions: { entryFileNames: 'client.body.js' },",
  '}',
  '',
].join('\n'))
try {
  const result = spawnSync(process.execPath, [tsdown, '--config', 'tsdown.client.tmp.mjs'], { cwd, stdio: 'inherit' })
  if (result.status !== 0) process.exit(result.status ?? 1)
  const body = readFileSync(join(staging, 'client.body.js'), 'utf8')
  const indented = body.split(/\r?\n/).map(line => line === '' ? '' : '\t\t' + line).join('\n')
  const artifact = [
    'window.__ModuleLoader__.load({',
    '\tid: "@lmzhen/dsh-evolution",',
    '\tfactory: (require) => {',
    '\t\tvar module = { exports: {} };',
    '\t\tvar exports = module.exports;',
    '\t\tvar __dshClientRequire = require;',
    indented,
    '\t\treturn module.exports;',
    '\t}',
    '});',
    '',
  ].join('\n')
  mkdirSync(join(cwd, 'lib'), { recursive: true })
  writeFileSync(join(cwd, 'lib', 'client.js'), artifact)
  console.log('build-client: wrote lib/client.js')
} finally {
  rmSync(staging, { recursive: true, force: true })
  rmSync(config, { force: true })
}
