import fs from 'node:fs'
import zlib from 'node:zlib'
import { projectOffloadedImages } from 'file:///C:/Users/limengzhen/AppData/Roaming/npm/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-llm/lib/index.js'
import { uniqueRequestImageRefs } from 'file:///C:/Users/limengzhen/AppData/Roaming/npm/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-llm/lib/types/message.js'
import { prepareImages } from './deepseek-src/images.ts'
// Reuse the reproducible reconstruction by importing its helpers is not possible (side effects); re-derive minimal image refs from session messages.
const files=[['eaf0','D:/dsh-homes/web/sessions/--D-dsh--/session-eaf0a70f-78be-4e78-a0ee-a0e2fd296bdb/session.v4.jsonl.zstd'],['54f3','D:/dsh-homes/web/sessions/--D-claw--/session-54f3d14a-8977-49f6-8806-dab7fb8c7811/session.v4.jsonl.zstd'],['3f47','D:/dsh-homes/web/sessions/--D-~6295~8D44--/session-3f47121a-f330-43ff-8b1b-22d74eafef0b/session.v4.jsonl.zstd']]
const S=new Set(['system/message','user/message','assistant/message','tool/result','developer/message'])
for (const [name,file] of files){
  const evs=zlib.zstdDecompressSync(fs.readFileSync(file)).toString('utf8').split('\n').filter(Boolean).map(l=>JSON.parse(l))
  let nodes=[]; const bySeq=new Map(evs.map(e=>[e.seq,e]))
  for(const e of evs){ if(!S.has(e.type)) continue; const op=e.surfaceOp; if(typeof op==='object'&&op&&op.op==='replace'){ const i=nodes.indexOf(op.startSeq), j=nodes.indexOf(op.endSeq); if(i>=0&&j>=0) nodes.splice(i,j-i+1,e.seq); continue } nodes.push(e.seq) }
  const msgs=[]
  for(const seq of nodes){ const e=bySeq.get(seq); const msg=e.type==='user/message'?e.data:e.data?.message; if(!msg) continue; if((e.type==='system/message'||e.type==='developer/message'||e.type==='assistant/message')&&msg.content.length===0) continue; msgs.push(msg) }
  const off=projectOffloadedImages(msgs, ref=>undefined)
  const refs=uniqueRequestImageRefs(off)
  console.log(name,'messages',msgs.length,'refsAfterOffloadProjection',refs.length,'uniqueIds',new Set(refs.map(r=>r.attachmentId)).size)
  if(refs.length>0){
    let reads=0
    const stub={readImageRequest: async(ref)=>{ reads++; const err=new Error('Attachment object is missing.'); err.name='AttachmentError'; err.code='ATTACHMENT_NOT_FOUND'; throw err }}
    try { await prepareImages(off,{models:[{id:'deepseek-flash',inputModalities:['text','image']}],maxRequestFilesBytes:1e8,maxImagesPerRequest:20,imageOffloadByteQuantum:1,inlineImageOffloadByteQuantum:1,countQuantum:1},'deepseek-flash',stub,()=>undefined,new AbortController().signal) } catch(e){ console.log(name,'prepareImages rejected on read attempt',reads,'errorName',e.name,'code',e.code,'message',e.message,'isLlmError',Boolean(e instanceof Error && e.cause)) }
  }
}
const { AttachmentError } = await import('file:///C:/Users/limengzhen/AppData/Roaming/npm/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-attachment/lib/index.js')
const { LlmError } = await import('file:///C:/Users/limengzhen/AppData/Roaming/npm/node_modules/@deepseek-ai/dsh/node_modules/@deepseek-ai/dsh-llm/lib/index.js')
const err=new AttachmentError('Attachment object is missing.','ATTACHMENT_NOT_FOUND')
console.log('AttachmentError instanceof LlmError:', err instanceof LlmError)


