import {parseDot, dotIntent, dotRevision, reportIndex} from './dot-entry.mjs'
import {dotReadme} from './dot-guide.mjs'
export {latestReport} from './dot-entry.mjs'

// The inbox and state.json are untrusted. Only a verified journal operation is a receipt.
// No file from the inbox is copied verbatim into ops, and no journal file is edited.
const inbox='dot/inbox'
const file=key=>inbox+'/'+key+'.json'
const decision=key=>'dot/decision-'+key+'.json'
const safeKey=/^[a-zA-Z0-9_-]{8,64}$/
const caches=new WeakMap()
const stable=row=>JSON.stringify(row,Object.keys(row).sort())
const digest=async text=>{
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(text))
 return Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,'0')).join('')
}
const fingerprint=row=>digest(stable(row))
// Exact UTF-8 digests of previously generated templates. Never upgrade by
// matching a prefix, version marker or the name of a user-maintained file.
const previousGuides=new Set([
 '839da821c26cac3161760a37c4d3c476f6959d6c23a6966e4ae6daf359720f7c',
 '4988616afa387ee3f757d424fda0bbac372dd64538437df52676124a5f997107'
])

async function folder(adapter,cache){
 let files
 try{files=await adapter.list('dot')}
 catch(e){if(e.status!==404)throw e;files=[]}
 if(!files.some(f=>f.type==='dir'&&f.name==='inbox'))await adapter.ensureDir(inbox)
 const guide=files.find(f=>f.name==='README.txt')
 if(!guide){
  try{await adapter.write('dot/README.txt',dotReadme,{overwrite:false})}
  catch(e){if(e.status!==409||await adapter.read('dot/README.txt')!==dotReadme)throw e}
 }else if(!cache.guideChecked&&guide.type==='file'&&(!guide.sha256||previousGuides.has(guide.sha256))&&
          (guide.size==null||guide.size<=16384)){
  const saved=await adapter.read('dot/README.txt')
  if(previousGuides.has(await digest(saved))&&await adapter.read('dot/README.txt')===saved){
   await adapter.write('dot/README.txt',dotReadme,{overwrite:true})
  }
 }
 cache.guideChecked=true
 return files
}

async function receipt(db,row){
 const {kind,id,patch,options}=dotIntent(row,null,{replay:true})
 return await db.matchesReceipt(kind,id,patch,options)?id:null
}

async function apply(db,row){
 const {kind,id,patch,options}=dotIntent(row,db.state)
 await db.save(kind,id,patch,{...options,validateCurrent:state=>dotIntent(row,state)})
 if(!await receipt(db,row))throw Error('Операция не подтверждена журналом.')
 return id
}

// An approval must come from this interactive call. Neither an incoming JSON
// flag nor a decision file can create a personal task without the owner.
export async function decideDot(db,adapter,shown,approve){
 if(shown?.type!=='personal'||!safeKey.test(shown.key)||typeof approve!=='boolean')throw Error('Неизвестное предложение.')
 const key=shown.key
 const current=parseDot(await adapter.read(file(key)),key)
 if(stable(shown)!==stable(current))throw Error('Предложение изменилось. Обновите список перед подтверждением.')
 await db.refresh()
 const existing=await receipt(db,current)
 if(existing){
  if(!approve)throw Error('Задача уже подтверждена на другом устройстве.')
  return existing
 }
 const mark=JSON.stringify({v:1,approve,hash:await fingerprint(current)})
 try{await adapter.write(decision(key),mark,{overwrite:false})}
 catch(e){if(e.status!==409&&!e.retryable&&e.status!==0)throw e}
 if(await adapter.read(decision(key))!==mark)throw Error('Решение уже принято или изменилось. Обновите список.')
 return approve?apply(db,current):null
}

function snapshot(state,report){
 const base=r=>({id:r.id,base:dotRevision(r),title:r.title,url:r.url,archived:r.archived,
  conflict:state.conflicts.some(c=>c.recordId===r.id)})
 const tasks=state.tasks.filter(t=>t.owner==='dot')
 const ids=new Set(tasks.map(t=>t.id))
 const reports=(state.reports??[]).filter(r=>ids.has(r.taskId))
  .map(({id,taskId,title,at,createdAt,progress,activeMinutes,estimated,eta})=>
   ({id,taskId,title,at,createdAt,progress:progress??null,activeMinutes:activeMinutes??null,
     estimated:estimated??false,eta:eta??''}))
 const latest=reportIndex(reports)
 return {v:1,
  assignments:tasks.map(t=>({...base(t),status:t.status,due:t.due,projectIds:[],latestReport:latest.get(t.id)??null})),
  reports,
  projects:state.projects.map(p=>({...base(p),stage:p.stage})),
  events:state.events.filter(e=>e.kind==='event'&&!e.projectId&&(ids.has(e.taskId)||(!e.taskId&&e.author==='dot')))
   .map(({id,taskId,title,at,url})=>({id,taskId,title,at,url})),
  applied:report.applied,pending:report.pending.map(row=>row.key),rejected:report.rejected,errors:report.errors}
}

async function publish(adapter,cache,entry,data){
 const stamp=entry?.sha256||entry?.revision
 let prior
 if(entry){
  if(stamp&&stamp===cache.stamp)prior=cache.last
  else if(entry.size<=8*1024*1024||entry.size==null){
   const raw=await adapter.read('dot/state.json')
   try{
    const {updatedAt,...saved}=JSON.parse(raw)
    if(Number.isFinite(Date.parse(updatedAt)))prior=JSON.stringify(saved)
   }catch{/* Rebuild a damaged read-only summary from the journal. */}
  }
 }
 const next=JSON.stringify(data)
 if(prior===next){cache.stamp=stamp;cache.last=next;return}
 const text=JSON.stringify({...data,updatedAt:new Date().toISOString()})
 await adapter.write('dot/state.json',text,{overwrite:true})
 cache.stamp=null
}

async function readInbox(adapter,cache,report){
 const entries=(await adapter.list(inbox)).sort((a,b)=>a.name.localeCompare(b.name,'en'))
 const rows=new Array(entries.length)
 let cursor=0
 async function read(){
  while(cursor<entries.length){
   const i=cursor++, item=entries[i]
   const key=item.name.endsWith('.json')?item.name.slice(0,-5):''
   if(!safeKey.test(key)||item.type!=='file'||item.size>16384){
    report.errors.push({key:safeKey.test(key)?key:'?',message:'Нужен файл <key>.json размером до 16 КиБ.'})
    continue
   }
   const stamp=item.sha256||item.revision
   if(stamp&&cache.rows.get(key)?.stamp===stamp){rows[i]=cache.rows.get(key).row;continue}
   let text
   try{text=await adapter.read(file(key))}
   catch(e){
    if(e.status!==404)throw e
    report.errors.push({key,message:'Файл исчез. Проверьте синхронизацию.'})
    continue
   }
   try{
    const row=parseDot(text,key)
    rows[i]=row
    if(stamp)cache.rows.set(key,{stamp,row})
   }catch(e){report.errors.push({key,message:e.message})}
  }
 }
 await Promise.all(Array.from({length:Math.min(4,entries.length)},read))
 return rows.filter(Boolean)
}

export async function syncDot(db,adapter){
 const cache=caches.get(adapter)||{rows:new Map()}
 caches.set(adapter,cache)
 const files=await folder(adapter,cache)
 const summary=files.find(f=>f.name==='state.json')
 const decisions=new Set(files.map(f=>f.name))
 const report={applied:Object.create(null),pending:[],rejected:[],errors:[]}
 const rows=await readInbox(adapter,cache,report)
 const rank={project:0,task:1,personal:1,projectUpdate:2,update:2,event:3,report:3}
 let batch=rows.sort((a,b)=>rank[a.type]-rank[b.type])
 // A later status can be listed before its predecessor. Retry unresolved
 // dependencies only when another record advanced the journal this round.
 while(batch.length){
  let progress=false
  const deferred=[]
  for(const row of batch){
   const {key}=row
   try{
    const existing=await receipt(db,row)
    if(existing){report.applied[key]=existing;continue}
    if(row.type==='personal'){
     if(decisions.has('decision-'+key+'.json')){
      const stored=await adapter.read(decision(key))
      const hash=await fingerprint(row)
      if(stored===JSON.stringify({v:1,approve:false,hash})){report.rejected.push(key);continue}
      if(stored!==JSON.stringify({v:1,approve:true,hash}))throw Error('Решение не соответствует предложению.')
     }
     report.pending.push(row)
     continue
    }
    report.applied[key]=await apply(db,row)
    progress=true
   }catch(e){
    if(e.code==='dependency'){deferred.push({row,message:e.message});continue}
    if(e.status!=null||e.retryable)throw e
    report.errors.push({key,message:e.message})
   }
  }
  if(!progress){
   for(const {row,message} of deferred)report.errors.push({key:row.key,message})
   break
  }
  batch=deferred.map(x=>x.row)
 }
 report.errors.sort((a,b)=>a.key.localeCompare(b.key,'en'))
 report.applied=Object.fromEntries(Object.entries(report.applied).sort(([a],[b])=>a.localeCompare(b,'en')))
 await publish(adapter,cache,summary,snapshot(db.state,report))
 return report
}
