import {saveNoticeJobs,readNoticeJobs,removeNoticeJobs} from './lib/remembered-session.mjs'

// One outbox per verified account. Acknowledgements always refer to the
// exact generation of the notice clicked, never to a row's position.
export function noticeOutbox({session,store,calendar,valid,enqueue,feedback,committed}){
 const jobs=new Map()
 const failed=new Set()
 let timer,running=false,deadline=Infinity,backoff=2000,disposed=false
 const active=()=>!disposed&&valid()
 const report=()=>feedback({pending:jobs.size,failed:failed.size})
 function schedule(delay=180){
  if(!active()||!jobs.size||running||deadline<=Date.now()+delay)return
  clearTimeout(timer)
  deadline=Date.now()+delay
  timer=setTimeout(flush,delay)
 }
 function add(batch){
  const added=[]
  for(const row of batch){
   if(jobs.has(row.key))continue
   const job={...row,token:crypto.randomUUID(),at:Date.now()}
   jobs.set(row.key,job)
   added.push(job)
  }
  if(!added.length)return
  // Storage may be unavailable. Keep the in-memory jobs and send them
  // regardless. No titles are persisted for a temporary or demo login.
  if(session){
   const saved=saveNoticeJobs(session,added).catch(()=>false)
   for(const job of added)Object.defineProperty(job,'saved',{value:saved})
  }
  report()
  schedule()
 }
 async function resume(){
  if(!session)return
  const rows=await readNoticeJobs(session).catch(()=>[])
  if(!active())return
  for(const row of rows){
   const existing=jobs.get(row.key)
   if(existing){
    if(existing.token!==row.token)void removeNoticeJobs(session,[row.token]).catch(()=>{})
   }else jobs.set(row.key,row)
  }
  report()
  schedule(0)
 }
 async function send(batch){
  if(!active())return
  const receipts=[]
  const complete=[]
  const ordinary=batch.filter(row=>row.group!=='schedule')
  const scheduleRows=batch.filter(row=>row.group==='schedule')
  async function upload(rows){
   if(!rows.length||!active())return
   const results=await store.markMany(rows)
   if(!active())return
   results.forEach((result,i)=>{
    const row=rows[i]
    if(result.status==='rejected')failed.add(row.key)
    else{
     jobs.delete(row.key)
     receipts.push(row.token)
     complete.push({row,receipt:result.value})
    }
   })
  }
  // The calendar maintains a separate, durable read marker per change.
  // Never include a new change which arrived after the original click.
  async function saveCalendar(){
   if(!scheduleRows.length)return
   try{await calendar.readChanges(scheduleRows.map(r=>r.value))}
   catch{/* The first part of a multi-change write may have succeeded. */}
   if(!active())return
   const saved=calendar.savedChanges()
   for(const row of scheduleRows)if(!saved.has(row.value))failed.add(row.key)
   await upload(scheduleRows.filter(row=>saved.has(row.value)))
  }
  await Promise.all([upload(ordinary),saveCalendar()])
  if(!active())return
  if(complete.length)committed(complete)
  if(session&&receipts.length){
   await Promise.all(batch.map(row=>row.saved))
   await removeNoticeJobs(session,receipts).catch(()=>{})
  }
 }
 async function flush(){
  clearTimeout(timer)
  deadline=Infinity
  if(!active()||running||!jobs.size)return
  running=true
  // Start with fresh changes so one broken upload can't hold up later clicks.
  let batch=[...jobs.values()].filter(row=>!failed.has(row.key))
  if(!batch.length){
   batch=[...failed].slice(0,6).map(key=>jobs.get(key))
   for(const row of batch)failed.delete(row.key)
   report()
  }
  batch=batch.slice(0,6)
  try{await enqueue(()=>send(batch))}
  catch{for(const row of batch)if(jobs.has(row.key))failed.add(row.key)}
  finally{
   running=false
   if(active()){
    report()
    if(jobs.size>failed.size)schedule(0)
    else if(failed.size){schedule(backoff);backoff=Math.min(backoff*2,60000)}
    else backoff=2000
   }
  }
 }
 function retry(){
  failed.clear()
  backoff=2000
  report()
  schedule(0)
 }
 function dispose(){
  disposed=true
  clearTimeout(timer)
  jobs.clear()
  failed.clear()
  report()
 }
 return {jobs,add,resume,dispose,retry,flush}
}
