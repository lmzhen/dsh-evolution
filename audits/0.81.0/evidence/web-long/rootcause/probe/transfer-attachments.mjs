// Lab validation of the root fix for cross-home copies: ship the session log with every referenced content-addressed attachment object and verify SHA256.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import zlib from 'node:zlib'

const SRC_HOME = 'D:\\dsh-homes\\desktop'
const DST_HOME = 'D:\\dsh\\_lab\\rootcause-probe\\transfer-test\\home'
const sessions = [
  { id: 'session-eaf0a70f-78be-4e78-a0ee-a0e2fd296bdb', ws: '--D-dsh--' },
  { id: 'session-54f3d14a-8977-49f6-8806-dab7fb8c7811', ws: '--D-claw--' },
  { id: 'session-3f47121a-f330-43ff-8b1b-22d74eafef0b', ws: '--D-~6295~8D44--' },
]
fs.mkdirSync(DST_HOME, { recursive: true })
const manifest = []
function collectAttachmentIds(value, out) {
  if (Array.isArray(value)) { for (const item of value) collectAttachmentIds(item, out); return }
  if (typeof value !== 'object' || value === null) return
  if (typeof value.attachmentId === 'string' && value.attachmentId.startsWith('sha256:')) out.add(value.attachmentId.slice('sha256:'.length))
  for (const v of Object.values(value)) collectAttachmentIds(v, out)
}
for (const s of sessions) {
  const srcSession = path.join(SRC_HOME, 'sessions', s.ws, s.id, 'session.v4.jsonl.zstd')
  const dstSession = path.join(DST_HOME, 'sessions', s.ws, s.id, 'session.v4.jsonl.zstd')
  const raw = zlib.zstdDecompressSync(fs.readFileSync(srcSession)).toString('utf8')
  const ids = new Set()
  for (const line of raw.split('\n').filter(Boolean)) { try { collectAttachmentIds(JSON.parse(line), ids) } catch { /* skip bad line in lab scan */ } }
  fs.mkdirSync(path.dirname(dstSession), { recursive: true })
  fs.copyFileSync(srcSession, dstSession)
  let copied = 0, existing = 0, missing = 0, hashMismatch = 0
  for (const id of ids) {
    const rel = path.join('attachments', 'v1', 'objects', id.slice(0, 2), id)
    const src = path.join(SRC_HOME, rel)
    const dst = path.join(DST_HOME, rel)
    if (!fs.existsSync(src)) { missing++; continue }
    const srcHash = crypto.createHash('sha256').update(fs.readFileSync(src)).digest('hex')
    if (srcHash !== id) { hashMismatch++; continue }
    fs.mkdirSync(path.dirname(dst), { recursive: true })
    if (fs.existsSync(dst)) existing++; else { fs.copyFileSync(src, dst); copied++ }
    const dstHash = crypto.createHash('sha256').update(fs.readFileSync(dst)).digest('hex')
    if (dstHash !== id) hashMismatch++
  }
  const entry = { id: s.id, workspaceDir: s.ws, referencedAttachmentObjects: ids.size, copied, existing, missing, hashMismatch, destinationSessionBytes: fs.statSync(dstSession).size }
  manifest.push(entry)
  console.log(JSON.stringify(entry))
}
fs.writeFileSync('D:\\dsh\\_lab\\rootcause-probe\\transfer-test\\manifest.json', JSON.stringify(manifest, null, 2))
