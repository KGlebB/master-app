// Each adapter belongs to one verified Disk account (or a single demo tab).
// Listing the receipts reveals no titles and never downloads history bodies.
const root='notifications'
const history=root+'/history'
const lifetime=5*24*60*60*1000
const receipt=/^(read|end)-(([a-z]+)-[a-f0-9]{64}-(\d+))-(\d+)\.json$/
const oneOff=group=>group==='completion'||group==='schedule'
const path=id=>history+'/'+id+'.json'
const indexPath=(id,at,kind='read')=>root+'/'+kind+'-'+id+'-'+at+'.json'
const expired='{}'
const parallelMarks=3

async function digest(value){
 const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))
 return Array.from(new Uint8Array(bytes),v=>v.toString(16).padStart(2,'0')).join('')
}

export const noticePageSize=10
export class NoticeStore{
 #disk
 #now
 #directory=false
 #opening
 #pending=new Map()
 #writing=0
 #waiting=[]
 #entries=new Map()
 #digests=new Map()
 #allowed
 constructor(adapter,{now=Date.now,allowed=()=>true}={}){
  this.#disk=adapter
  this.#now=now
  this.#allowed=allowed
 }
 #check(){
  if(!this.#allowed())throw Error('Сеанс завершён.')
 }
 async #base(row){
  if(!this.#digests.has(row.key))this.#digests.set(row.key,digest(row.key))
  return row.group+'-'+await this.#digests.get(row.key)
 }
 #remember(id,at,purged=false){
  if(!this.#entries.has(id)){
   const [group,hash,turn]=id.split('-')
   this.#entries.set(id,{id,base:group+'-'+hash,group,turn:Number(turn),at})
  }
  const entry=this.#entries.get(id)
  if(purged)entry.purged=true
  return entry
 }
 async refresh(){
  this.#check()
  let files
  try{files=await this.#disk.list(root)}
  catch(e){if(e.status===404&&!this.#directory&&!this.size)return;throw e}
  this.#check()
  const ends=[]
  for(const file of files){
   if(file.type==='dir'&&file.name==='history')this.#directory=true
   const match=file.type==='file'&&receipt.exec(file.name)
   if(!match)continue
   const [,kind,id,,,stamp]=match,at=Number(stamp)
   if(!Number.isSafeInteger(at)||!Number.isFinite(+new Date(at)))continue
   if(kind==='read')this.#remember(id,at,file.size===expired.length)
   else ends.push({id,at})
  }
  // Two devices may confirm a resolution at different times. Keep the first.
  for(const {id,at} of ends){
   const entry=this.#entries.get(id)
   if(entry)entry.end=Math.min(entry.end??Infinity,at)
  }
 }
 get size(){return this.#entries.size}
 #visible(entry){
  const from=oneOff(entry.group)?entry.at:entry.end
  return !entry.purged&&(from==null||this.#now()<from+lifetime)
 }
 // The history body is immutable. A racing writer or a lost PUT response
 // must adopt the original read time before publishing the compact receipt.
 async #create(file,data,validate){
  this.#check()
  try{await this.#disk.write(file,JSON.stringify(data));return data}
  catch(error){
   this.#check()
   try{
    const existing=JSON.parse(await this.#disk.read(file))
    if(validate(existing))return existing
   }catch{}
   throw error
  }
 }
 #validBody(id,row){
  return row?.id===id&&Number.isSafeInteger(row.at)&&Number.isFinite(+new Date(row.at))&&
   typeof row.title==='string'&&typeof row.detail==='string'
 }
 async #open(){
  this.#check()
  if(this.#directory)return
  this.#opening??=this.#disk.ensureDir(history).then(()=>{this.#directory=true}).finally(()=>{this.#opening=null})
  await this.#opening
 }
 // Share one directory check even when it fails. A later batch can retry it.
 // Each key keeps its own immutable body and receipt for older clients.
 markMany(rows){
  let opening
  const ready=()=>opening??=this.#open()
  return Promise.allSettled(rows.map(row=>this.#schedule(row,ready)))
 }
 mark(row){return this.#schedule(row,()=>this.#open())}
 #schedule(row,ready){
  if(!this.#pending.has(row.key)){
   const pending=this.#mark(row,ready).finally(()=>this.#pending.delete(row.key))
   this.#pending.set(row.key,pending)
  }
  return this.#pending.get(row.key)
 }
 async #mark(row,ready){
  this.#check()
  const clicked=Number.isSafeInteger(row.at)&&Number.isFinite(+new Date(row.at))&&row.at>=0?row.at:this.#now()
  const base=await this.#base(row)
  this.#check()
  let turn=0
  for(const entry of this.#entries.values())if(entry.base===base){
   if(entry.end==null||oneOff(row.group))return {id:entry.id,at:entry.at}
   turn=Math.max(turn,entry.turn+1)
  }
  await ready()
  if(this.#writing===parallelMarks)await new Promise(resolve=>this.#waiting.push(resolve))
  else this.#writing++
  try{
   const id=base+'-'+turn
   const {at}=await this.#create(path(id),{id,at:clicked,title:row.title,detail:row.detail||'',target:row.value||''},
    data=>this.#validBody(id,data))
   const marker={at,record:row.record||''}
   await this.#create(indexPath(id,at),marker,data=>data?.at===at&&data.record===marker.record)
   this.#check()
   this.#remember(id,at)
   return {id,at}
  }finally{
   const next=this.#waiting.shift()
   if(next)next()
   else this.#writing--
  }
 }
 async reads(rows){
  const read=new Set()
  if(!this.size)return read
  const keys=new Set()
  for(const entry of this.#entries.values())if(entry.end==null)keys.add(entry.base)
  await Promise.all(rows.map(async row=>{
   if(keys.has(await this.#base(row)))read.add(row.key)
  }))
  return read
 }
 // Only a confirmed snapshot may close a cause. Reappearance after closure
 // starts a new generation even when the source has no native version IDs.
 async reconcile(rows,confirmed,resolvedAt=()=>null){
  if(!this.size)return
  const active=new Set(await Promise.all(rows.map(row=>this.#base(row))))
  for(const entry of this.#entries.values()){
   this.#check()
   const {id,group,at}=entry
   if(entry.purged)continue
   if(!oneOff(group)&&entry.end==null&&!active.has(entry.base)&&confirmed(group,at)){
    const now=this.#now()
    let end=now
    if(['deadline','error','question'].includes(group)){
     const marker=JSON.parse(await this.#disk.read(indexPath(id,at)))
     if(!confirmed(group,at,marker.record))continue
     const exact=resolvedAt(group,marker.record,at)
     if(Number.isFinite(exact)&&exact>=at&&exact<=now)end=exact
    }
    if(!confirmed(group,at))continue
    await this.#create(indexPath(id,end,'end'),{end},data=>data?.end===end)
    entry.end=end
   }
   if(!this.#visible(entry)){
    // Keep a compact tombstone so an old completion cannot become unread
    // again. The adapter deliberately has no general delete operation.
    this.#check()
    await this.#disk.write(path(id),expired,{overwrite:true})
    this.#check()
    await this.#disk.write(indexPath(id,at),expired,{overwrite:true})
    entry.purged=true
   }
  }
 }
 async page(seen=new Set()){
  this.#check()
  const entries=[...this.#entries.values()].filter(e=>this.#visible(e)&&!seen.has(e.id))
   .sort((a,b)=>b.at-a.at||a.id.localeCompare(b.id))
  const items=await Promise.all(entries.slice(0,noticePageSize).map(async entry=>{
   const raw=await this.#disk.read(path(entry.id))
   this.#check()
   if(raw===expired||!this.#visible(entry))return null
   const row=JSON.parse(raw)
   if(!this.#validBody(entry.id,row)||row.at!==entry.at)throw Error('Повреждена запись уведомления.')
   return {id:entry.id,at:entry.at,title:row.title,detail:row.detail,end:entry.end,
    group:entry.group,target:typeof row.target==='string'?row.target:''}
  }))
  return {items:items.filter(Boolean),more:entries.length>noticePageSize}
 }
}
