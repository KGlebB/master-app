// Version 2 is readable JSON. Checksums detect accidental corruption, not a malicious writer.
// Keep the previous format isolated, including its changes, inbox and browser keys.
const path='finance-v2/archive.json', folder='finance-v2/changes'
const collections=['accounts','entries','balances','rules','categories','links','imports','settings','packets']
export const emptyFinance=()=>Object.fromEntries(collections.map(k=>[k,[]]))
const encoder=new TextEncoder()
const digest=async data=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(JSON.stringify(data)))),x=>x.toString(16).padStart(2,'0')).join('')
async function pack(data){return JSON.stringify({data,checksum:await digest(data)})}
async function unpack(box){
 check(box?.data?.v===2&&box.checksum===await digest(box.data))
 return box.data
}
const check=ok=>{if(!ok)throw Error('Архив повреждён или неполон. Последние проверенные данные сохранены.')}
const validId=id=>typeof id==='string'&&/^[\w-]{1,128}$/.test(id)
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
async function readMaybe(disk,name){
 try{return await unpack(JSON.parse(await disk.read(name)))}catch(e){if(e.status===404)return null;throw e}
}
async function putNew(disk,name,text){
 try{await disk.write(name,text)}
 catch(error){
  if(await disk.read(name).catch(()=>null)!==text)throw error
 }
}
const ref=(table,id)=>table+'/'+id
function replay(events,initial){
 const maps={},versions=new Map(),conflicts=new Map(),heads=new Set(),seen=new Map()
 for(const t of collections){
  check(Array.isArray(initial[t]))
  maps[t]=new Map(initial[t].map(x=>{check(validId(x.id));return [x.id,x]}))
  check(maps[t].size===initial[t].length)
 }
 const sorted=[...events.values()].sort((a,b)=>a.seq-b.seq||(a.id<b.id?-1:1))
 for(const event of sorted){
  const {id,parents,seq,changes,resolves}=event
  check(validId(id)&&!seen.has(id)&&Array.isArray(parents)&&Array.isArray(changes)&&
   Number.isSafeInteger(seq)&&seq>0&&parents.every(p=>seen.has(p)&&seen.get(p)<seq))
  for(const p of parents)heads.delete(p)
  heads.add(id);seen.set(id,seq)
  let stale=false
  for(const {table,id,base,value} of changes){
   check(collections.includes(table)&&validId(id)&&(value===null||value.id===id))
   const key=ref(table,id)
   if((versions.get(key)||'')!==base&&!same(maps[table].get(id)??null,value))stale=true
  }
  // Prevent two devices restoring over one another or submitting the same file at once.
  if(event.restore&&seen.size>1)stale=true
  for(const c of changes){
   if(c.table==='imports'&&c.value?.hash&&!c.base&&[...maps.imports.values()].some(m=>m.hash===c.value.hash&&m.id!==c.id))stale=true
  }
  if(stale||(resolves&&!conflicts.has(resolves))){
   if(!resolves||conflicts.has(resolves)||changes.length)conflicts.set(id,event)
   continue
  }
  if(resolves)conflicts.delete(resolves)
  for(const change of changes){
   const {table,id:key,value}=change
   if(value===null)maps[table].delete(key)
   else maps[table].set(key,value)
   versions.set(ref(table,key),id)
  }
 }
 const state=Object.fromEntries(collections.map(t=>[t,[...maps[t].values()]]))
 return {state,versions,heads:[...heads],seq:sorted.at(-1)?.seq||0,conflicts:[...conflicts.values()]}
}
export class FinanceVault{
 constructor(disk,owner){
  if(!owner)throw Error('Не удалось определить владельца архива.')
  this.disk=disk;this.owner=String(owner)
  this.events=new Map();this.revisions=new Map()
 }
 async inspect(){
  const header=await readMaybe(this.disk,path)
  if(!header)return false
  check(header.type==='archive'&&header.owner===this.owner&&validId(header.id))
  this.header=header
  this.initial=header.initial
  return true
 }
 async open(initial=emptyFinance()){
  if(!await this.inspect()){
   await this.disk.ensureDir(folder)
   if((await this.disk.list(folder)).length&&!await this.inspect())throw Error('Найдены записи без заголовка. Проверьте папку финансов на Диске.')
   if(!this.header){
    replay(new Map(),initial)
    const header={v:2,type:'archive',owner:this.owner,id:crypto.randomUUID(),initial}
    try{await putNew(this.disk,path,await pack(header))}
    catch(error){if(error.status!==409)throw error}
    if(!await this.inspect())throw Error('Диск ещё не подтвердил создание архива.')
   }
  }
  await this.sync()
  let queued
  try{queued=globalThis.sessionStorage?.getItem(this.pendingKey)}catch{}
  if(queued){
   const {id,text}=JSON.parse(queued)
   const event=await unpack(JSON.parse(text))
   check(validId(id)&&event.id===id&&event.archive===this.header.id&&event.owner===this.owner)
   if(!this.events.has(id))this.pending={id,text}
   else this.clearPending(id)
  }
 }
 get pendingKey(){return 'masterapp.finance.v2.pending.'+this.header.id}
 clearPending(id){
  this.pending=null
  try{
   const storage=globalThis.sessionStorage
   if(JSON.parse(storage?.getItem(this.pendingKey)||'null')?.id===id)storage.removeItem(this.pendingKey)
  }catch{}
 }
 async sync(){
  check(same(await readMaybe(this.disk,path),this.header))
  const files=await this.disk.list(folder)
  const events=new Map(),revisions=new Map()
  let index=0
  const load=async()=>{
   while(index<files.length){
    const file=files[index++]
    check(file.type==='file'&&/^[\w-]+\.json$/.test(file.name))
    const id=file.name.slice(0,-5),rev=file.sha256||file.revision
    let event=this.events.get(id)
    if(!event||!rev||this.revisions.get(id)!==rev){
     const next=await unpack(JSON.parse(await this.disk.read(folder+'/'+file.name)))
     check(next.owner===this.owner&&next.archive===this.header.id&&next.id===id&&(!event||same(next,event)))
     event=next
    }
    events.set(id,event);revisions.set(id,rev)
   }
  }
  await Promise.all(Array.from({length:Math.min(5,files.length)},load))
  for(const id of this.events.keys())check(events.has(id))
  const result=replay(events,this.initial)
  Object.assign(this,result,{events,revisions})
  if(this.pending&&events.has(this.pending.id))this.clearPending(this.pending.id)
 }
 async change(edit,resolves='',restore=false){
  if(this.pending)throw Error('Сначала повторите отправку предыдущего изменения.')
  const next=structuredClone(this.state)
  edit(next)
  const changes=[]
  for(const t of collections){
   const before=new Map(this.state[t].map(x=>[x.id,x])),after=new Map(next[t].map(x=>[x.id,x]))
   check(after.size===next[t].length)
   for(const id of new Set([...before.keys(),...after.keys()])){
    if(!same(before.get(id),after.get(id))){
     check(validId(id))
     changes.push({table:t,id,base:this.versions.get(ref(t,id))||'',value:after.get(id)??null})
    }
   }
  }
  if(!changes.length&&!resolves)return
  const id=crypto.randomUUID(),event={v:2,archive:this.header.id,owner:this.owner,restore,id,seq:this.seq+1,parents:this.heads,at:new Date().toISOString(),changes,resolves}
  const text=await pack(event)
  this.pending={id,text}
  try{globalThis.sessionStorage?.setItem(this.pendingKey,JSON.stringify(this.pending))}catch{}
  await this.retry()
 }
 async retry(){
  if(this.pending){
   const {id,text}=this.pending
   check(same(await readMaybe(this.disk,path),this.header))
   await putNew(this.disk,folder+'/'+id+'.json',text)
  }
  await this.sync()
  if(this.pending)throw Error('Запись ещё не видна на Диске.')
 }
 async resolve(id,useOther){
  const event=this.conflicts.find(c=>c.id===id)
  check(event)
  await this.change(s=>{
   if(useOther)for(const {table,id,value} of event.changes){
    s[table]=s[table].filter(item=>item.id!==id)
    if(value)s[table].push(value)
   }
  },id)
 }
 get canRestore(){
  return this.seq===0&&!this.pending&&this.initial.accounts.every(a=>a.preset)&&
   collections.filter(k=>!['accounts','categories'].includes(k)).every(k=>this.initial[k].length===0)
 }
 async backup(){
  if(this.pending||this.conflicts.length)throw Error('Перед копированием завершите синхронизацию и разрешите конфликты.')
  return pack({v:2,type:'backup',owner:this.owner,state:this.state,at:new Date().toISOString()})
 }
 async readBackup(text){
  const data=await unpack(JSON.parse(text))
  check(data.type==='backup'&&data.owner===this.owner&&Number.isFinite(Date.parse(data.at)))
  replay(new Map(),data.state)
  return data
 }
 async restore(text){
  const data=await this.readBackup(text)
  await this.sync()
  if(!this.canRestore)throw Error('Восстановление доступно только в пустом архиве.')
  await this.change(s=>{for(const t of collections)s[t]=data.state[t]},'',true)
 }
}
