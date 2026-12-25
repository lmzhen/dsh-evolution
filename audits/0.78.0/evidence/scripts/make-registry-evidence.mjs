import fs from 'node:fs'
import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
const lab = 'D:/dsh/_lab/rc5-audit'
const sha = (p) => crypto.createHash('sha256').update(fs.readFileSync(p)).digest('hex')
const pkgs = ['@lmzhen/dsh-evolution', '@lmzhen/dsh-evolution-all', '@lmzhen/dsh-evolution-host']
const tags = {}
const packages = []
for (const name of pkgs) {
  const view = JSON.parse(execFileSync('npm.cmd', ['view', `${name}@0.78.0`, 'version', 'dist', '--json', '--prefer-online'], { encoding: 'utf8', shell: true }))
  const dt = JSON.parse(execFileSync('npm.cmd', ['view', name, 'dist-tags', '--json', '--prefer-online'], { encoding: 'utf8', shell: true }))
  tags[name] = dt
  const file = name.replace('@lmzhen/', 'lmzhen-') + '-0.78.0.tgz'
  const ci = `${lab}/ci-artifacts/dist/${file}`
  const reg = `${lab}/registry-packs/${file}`
  packages.push({
    name,
    version: view.version,
    tarball: file,
    ciSize: fs.statSync(ci).size,
    registrySize: fs.statSync(reg).size,
    ciSha256: sha(ci),
    registrySha256: sha(reg),
    bytesMatch: sha(ci) === sha(reg) && fs.statSync(ci).size === fs.statSync(reg).size,
    integrity: view.dist?.integrity,
    shasum: view.dist?.shasum,
    attestations: view.dist?.attestations,
  })
}
const out = {
  verifiedAt: new Date().toISOString(),
  runId: 51708157351,
  tag: 'v0.78.0',
  commit: '1f22e6a950aa754d9467e689a00e81c30a753fc1',
  tagObject: '2fd928df0ba7ae352c5f45b996a05359790b10f9',
  distTags: tags,
  packages,
}
fs.writeFileSync(`${lab}/registry-verify.json`, JSON.stringify(out, null, 2) + '\n')
console.log(JSON.stringify(out, null, 2))
