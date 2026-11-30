#!/usr/bin/env node
/**
 * B9: run the vendored merge engine's node --test suite, or state the exact
 * reason it cannot run. A missing model root is a SKIP with evidence, never a
 * silent pass.
 */
import { existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { join } from 'node:path'

const root = process.argv[2] ?? 'packages'
const engine = join(root, 'evolution-merge-engine')
const modelRoot = process.env.MERGE_MODELS_ROOT ?? 'D:\\dsh\\skill-merge\\models'
const model = join(modelRoot, 'potion-multilingual-128M-int8')

if (!existsSync(engine)) {
  console.error('vendor-engine-test: engine package is missing at ' + engine)
  process.exit(1)
}
if (!existsSync(model)) {
  console.log('vendor-engine-test: SKIP — model root missing at ' + model)
  console.log('vendor-engine-test: set MERGE_MODELS_ROOT to a root containing potion-multilingual-128M-int8 to run the suite')
  process.exit(0)
}

const result = spawnSync(process.execPath, ['--test', 'vendor/skill-merge-pipeline/test/*.test.js'], {
  cwd: engine,
  stdio: 'inherit',
  env: { ...process.env, MERGE_MODELS_ROOT: modelRoot },
})
process.exit(result.status ?? 1)
