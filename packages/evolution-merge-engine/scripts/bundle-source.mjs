import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..')
const require = createRequire(import.meta.url)
// PKG-05: resolve esbuild through Node's resolver, so both the platform
// checkout (three levels up) and this plugin's two-level repo find it.
/**
 * Find the esbuild binary without assuming a checkout depth: walk this
 * package's ancestors, accepting either their own `node_modules` or the
 * `upstream` junction a mirror uses to point at the platform checkout.
 */
function findEsbuild(start) {
  for (let dir = start; ; dir = dirname(dir)) {
    for (const base of [dir, join(dir, 'upstream')]) {
      const candidate = join(base, 'node_modules', '.bin', process.platform === 'win32' ? 'esbuild.cmd' : 'esbuild')
      if (fileExists(candidate)) return candidate
      // pnpm only links a .bin for direct dependencies; the platform checkout
      // installs esbuild transitively, so also accept its store entry.
      try {
        const store = join(base, 'node_modules', '.pnpm')
        const candidates = readdirSync(store)
          .filter(name => name.startsWith('esbuild@'))
          .sort()
          .reverse()
        for (const name of candidates) {
          const stored = join(store, name, 'node_modules', 'esbuild', 'bin', 'esbuild')
          if (fileExists(stored)) return stored
        }
      } catch { /* no pnpm store at this level */ }
    }
    if (dirname(dir) === dir) return undefined
  }
}
function fileExists(path) { try { return statSync(path).isFile() } catch { return false } }
let esbuild
try {
  esbuild = join(dirname(require.resolve('esbuild')), '..', 'bin', 'esbuild')
} catch {
  esbuild = findEsbuild(root)
}
if (esbuild === undefined) throw new Error('bundle-source: esbuild is required to build the engine bundle')
const bundlePath = join(root, 'src', 'index.bundle.js')
const manifestPath = join(root, 'src', 'index.bundle.manifest.json')
const sha = b => createHash('sha256').update(b).digest('hex')

function walk(dir, base = '') {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = base === '' ? entry.name : base + '/' + entry.name
    if (entry.isDirectory()) out.push(...walk(join(dir, entry.name), rel))
    else if (!rel.endsWith('index.bundle.js') && !rel.endsWith('index.bundle.manifest.json') && /\.(js|json)$/.test(rel)) out.push(rel)
  }
  return out
}

const files = [
  ...walk(join(root, 'src')).map(rel => 'src/' + rel),
  ...walk(join(root, 'vendor', 'skill-merge-pipeline', 'src')).map(rel => 'vendor/skill-merge-pipeline/src/' + rel),
].sort()
const sourceFiles = files.map(rel => ({ path: rel, sha256: sha(Buffer.from(readFileSync(join(root, rel)).toString('utf8').replace(/\r\n/g, '\n'))) }))
const sourceSha256 = sha(Buffer.from(sourceFiles.map(file => file.path + '\0' + file.sha256).join('\n')))

const result = spawnSync(esbuild, [
  join(root, 'src', 'index.js'),
  '--bundle', '--format=esm', '--platform=node', '--target=node20',
  '--external:onnxruntime-node',
  '--outfile=' + bundlePath,
], { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' })
if (result.error) throw result.error
if ((result.status ?? 1) !== 0) process.exit(result.status ?? 1)
const bundleSha256 = sha(Buffer.from(readFileSync(bundlePath, 'utf8').replace(/\r\n/g, '\n')))
writeFileSync(manifestPath, JSON.stringify({ schemaVersion: 1, entry: 'src/index.js', bundle: 'src/index.bundle.js', bundleSha256, sourceSha256, sourceFiles }, null, 2) + '\n')
console.log('bundle-source: source=' + sourceSha256.slice(0, 12) + ' bundle=' + bundleSha256.slice(0, 12))
