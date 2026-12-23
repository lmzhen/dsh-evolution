import fs from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
const src = 'D:\\dsh\\_lab\\audit3\\web-registry-0691'
const dst = 'D:\\dsh\\_lab\\reading-accept-20261223\\home'
fs.rmSync('D:\\dsh\\_lab\\reading-accept-20261223\\home', { recursive: true, force: true })
fs.mkdirSync(dst, { recursive: true })
for (const entry of fs.readdirSync(src)) {
  if (entry === 'evolution') continue
  fs.cpSync(src + '\\' + entry, dst + '\\' + entry, { recursive: true, force: true })
}
fs.mkdirSync(dst + '\\evolution', { recursive: true })
for (const entry of fs.readdirSync(src + '\\evolution')) {
  if (entry.startsWith('state.db')) continue
  fs.cpSync(src + '\\evolution\\' + entry, dst + '\\evolution\\' + entry, { recursive: true, force: true })
}
const db = new DatabaseSync(src + '\\evolution\\state.db', { readOnly: true })
db.exec("VACUUM INTO 'D:\\dsh\\_lab\\reading-accept-20261223\\home\\evolution\\state.db'")
db.close()
console.log('cloned', dst)
