// Minimal local npm registry proxy for pre-publish rc5 clean-install verification.
// Serves @lmzhen/dsh-evolution@0.78.0 from the locally built tarball (not yet on npm),
// forwards every other request to registry.npmjs.org.
import http from 'node:http'
import fs from 'node:fs'
import crypto from 'node:crypto'

const PORT = Number(process.env.LOCAL_REGISTRY_PORT || 4873)
const ROOT = 'D:/dsh/_lab/rc5-audit'
const TGZ = 'D:/dsh/_lab/rc5-source/packages/evolution/dist/lmzhen-dsh-evolution-0.78.0.tgz'
const pj = JSON.parse(fs.readFileSync(ROOT + '/runtime-078-pkg.json', 'utf8'))
const tgz = fs.readFileSync(TGZ)
const shasum = crypto.createHash('sha1').update(tgz).digest('hex')
const integrity = 'sha512-' + crypto.createHash('sha512').update(tgz).digest('base64')
const tarballUrl = `http://127.0.0.1:${PORT}/@lmzhen/dsh-evolution/-/dsh-evolution-0.78.0.tgz`
const version = { ...pj, dist: { tarball: tarballUrl, shasum, integrity } }
const packument = { _id: pj.name, name: pj.name, 'dist-tags': { latest: '0.78.0', next: '0.78.0' }, versions: { '0.78.0': version }, time: { '0.78.0': new Date().toISOString() } }

const log = (s) => fs.appendFileSync(ROOT + '/local-registry.log', `${new Date().toISOString()} ${s}\n`)
const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://127.0.0.1:${PORT}`)
    let decoded
    try { decoded = decodeURIComponent(url.pathname) } catch { decoded = url.pathname }
    if (decoded === '/@lmzhen/dsh-evolution' || decoded === '/@lmzhen/dsh-evolution/') {
      log(`GET packument (${url.pathname})`)
      res.writeHead(200, { 'content-type': 'application/json' })
      res.end(JSON.stringify(packument))
      return
    }
    if (decoded === '/@lmzhen/dsh-evolution/-/dsh-evolution-0.78.0.tgz') {
      log(`GET tarball (${url.pathname}) ${tgz.length} B`)
      res.writeHead(200, { 'content-type': 'application/octet-stream', 'content-length': tgz.length })
      res.end(tgz)
      return
    }
    // Forward everything else to npmjs.
    const target = 'https://registry.npmjs.org' + req.url
    log(`${req.method} proxy ${url.pathname}`)
    const headers = { accept: req.headers.accept ?? '*/*' }
    if (req.headers['if-none-match']) headers['if-none-match'] = req.headers['if-none-match']
    let body
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      const chunks = []
      for await (const c of req) chunks.push(c)
      body = Buffer.concat(chunks)
      if (req.headers['content-type']) headers['content-type'] = req.headers['content-type']
    }
    const up = await fetch(target, { method: req.method, headers, body, redirect: 'follow' })
    const buf = Buffer.from(await up.arrayBuffer())
    const out = {}
    for (const h of ['content-type', 'etag', 'last-modified', 'cache-control', 'location']) {
      const v = up.headers.get(h)
      if (v) out[h] = v
    }
    log(`  -> ${up.status} ${buf.length} B`)
    res.writeHead(up.status, out)
    res.end(req.method === 'HEAD' ? undefined : buf)
  } catch (e) {
    log(`ERROR ${e?.stack ?? e}`)
    res.writeHead(502, { 'content-type': 'text/plain' })
    res.end('proxy error: ' + String(e?.message ?? e))
  }
})
server.listen(PORT, '127.0.0.1', () => log(`listening ${PORT}`))
