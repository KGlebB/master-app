// The drive holds an immutable key header and authenticated, immutable changes.
// A change is atomic, including both sides of a transfer or a complete import.
import {generateRecipient} from './finance-envelope.mjs'

const path='finance/archive.json', folder='finance/changes'
const collections=['accounts','entries','balances','rules','categories','links','imports','settings','packets']
export const emptyFinance=()=>Object.fromEntries(collections.map(k=>[k,[]]))
const encoder=new TextEncoder(), decoder=new TextDecoder('utf-8',{fatal:true})
const random=n=>crypto.getRandomValues(new Uint8Array(n))
function b64(input){
 const bytes=new Uint8Array(input), parts=[]
 for(let start=0;start<bytes.length;start+=16384)parts.push(String.fromCharCode(...bytes.subarray(start,start+16384)))
 return btoa(parts.join(''))
}
const bytes=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0))
const aes=raw=>crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt'])
const hash=async s=>b64(await crypto.subtle.digest('SHA-256',encoder.encode(s)))
async function derive(password,salt){
 const material=await crypto.subtle.importKey('raw',encoder.encode(password),'PBKDF2',false,['deriveKey'])
 return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',iterations:600000,salt:bytes(salt)},material,
  {name:'AES-GCM',length:256},false,['encrypt','decrypt'])
}
async function seal(key,context,value){
 const iv=random(12), raw=encoder.encode(JSON.stringify(value))
 const data=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encoder.encode(context)},key,raw)
 return {iv:b64(iv),data:b64(data)}
}
async function open(key,context,box){
 try{
  const data=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes(box.iv),additionalData:encoder.encode(context)},key,bytes(box.data))
  return JSON.parse(decoder.decode(data))
 }catch{throw Error('Не удалось расшифровать данные. Проверьте пароль, код или целостность архива.')}
}
const check=ok=>{if(!ok)throw Error('Архив повреждён или неполон. Последние проверенные данные сохранены.')}
const validId=id=>typeof id==='string'&&/^[\w-]{1,128}$/.test(id)
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b)
async function readMaybe(disk,name){
 try{return JSON.parse(await disk.read(name))}catch(e){if(e.status===404)return null;throw e}
}
async function putNew(disk,name,text){
 try{await disk.write(name,text)}
 catch(error){
  if(await disk.read(name).catch(()=>null)!==text)throw error
 }
}
function keyStore(op,id,key){
 return new Promise((resolve,reject)=>{
  const request=indexedDB.open('masterapp-finance',1)
  request.onupgradeneeded=()=>request.result.createObjectStore('keys')
  const fail=()=>reject(Error('Браузер не разрешил доступ к ключам устройства.'))
  request.onerror=fail
  request.onsuccess=()=>{
   const db=request.result
   try{
    const tx=db.transaction('keys',op==='get'?'readonly':'readwrite'), store=tx.objectStore('keys')
    const query=op==='put'?store.put(key,id):store[op](id)
    tx.oncomplete=()=>resolve(query.result)
    tx.onabort=fail
   }catch{fail()}finally{db.close()}
  }
 })
}
const ref=(table,id)=>table+'/'+id
function replay(events,initial){
 const maps={},versions=new Map(),conflicts=new Map(),heads=new Set(),seen=new Map()
 for(const t of collections){
  check(Array.isArray(initial[t]))
  maps[t]=new Map(initial[t].map(x=>{check(validId(x.id));return [x.id,x]}))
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
 constructor(disk,owner,device=keyStore){
  this.disk=disk;this.owner=String(owner);this.device=device
  this.events=new Map();this.revisions=new Map()
 }
 async inspect(){
  check(this.owner&&this.owner!=='undefined')
  this.header=await readMaybe(this.disk,path)
  if(!this.header)return false
  await this.identify(this.header)
  return true
 }
 async identify(header){
  check(header?.v===1&&validId(header.id)&&bytes(header.salt).length===16)
  this.context='finance/1/'+header.id+'/'+await hash(this.owner)
  this.deviceId=this.context+'/'+await hash(JSON.stringify(header))
 }
 async create(password,initial=emptyFinance(),recipient){
  if(password.length<12)throw Error('Для пароля нужно хотя бы 12 символов.')
  if(await this.inspect())throw Error('Архив уже создан. Откройте его.')
  await this.disk.ensureDir(folder)
  if((await this.disk.list(folder)).length)throw Error('Обнаружены изменения без заголовка архива. Создание остановлено.')
  const raw=random(32),key=await aes(raw),recovery=b64(random(32)),salt=b64(random(16))
  const header={v:1,id:crypto.randomUUID(),salt}
  await this.identify(header)
  header.password=await seal(await derive(password,salt),this.context+'/password',b64(raw))
  header.recovery=await seal(await aes(bytes(recovery)),this.context+'/recovery',b64(raw))
  header.profile=await seal(key,this.context+'/profile',{recipient:recipient||await generateRecipient(),initial})
  await putNew(this.disk,path,JSON.stringify(header))
  this.header=header
  await this.identify(header)
  await this.activate(key)
  return recovery
 }
 async unlock(secret,mode='password'){
  const h=this.header
  let key
  if(mode==='device'){
   key=await this.device('get',this.deviceId)
   if(!key)return false
  }else{
   if(!['password','recovery'].includes(mode))throw Error('Выберите способ входа.')
   const wrapping=mode==='password'?await derive(secret,h.salt):await aes(bytes(secret.trim()))
   key=await aes(bytes(await open(wrapping,this.context+'/'+mode,h[mode])))
  }
  await this.activate(key)
  return true
 }
 async activate(key){
  const {recipient,initial}=await open(key,this.context+'/profile',this.header.profile)
  this.recipient=recipient;this.initial=initial;this.key=key
  await this.sync()
  // An interrupted write can survive navigation and a reload of the same
  // tab. Verify the local ciphertext against this archive before any retry.
  let queued
  try{queued=globalThis.sessionStorage?.getItem(this.pendingKey)}catch{}
  if(queued){
   const {id,text}=JSON.parse(queued)
   check(validId(id))
   const event=await open(key,this.context+'/'+id,JSON.parse(text))
   check(event.id===id)
   if(!this.events.has(id))this.pending={id,text}
   else this.clearPending(id)
  }
 }
 get pendingKey(){return 'masterapp.finance.pending.'+this.header.id}
 clearPending(id){
  this.pending=null
  try{
   const storage=globalThis.sessionStorage
   if(JSON.parse(storage?.getItem(this.pendingKey)||'null')?.id===id)storage.removeItem(this.pendingKey)
  }catch{}
 }
 remember(){return this.device('put',this.deviceId,this.key)}
 forget(){return this.device('delete',this.deviceId)}
 async sync(){
  const header=await readMaybe(this.disk,path)
  check(same(header,this.header))
  const files=await this.disk.list(folder)
  const events=new Map(),revisions=new Map()
  for(const file of files){
   check(file.type==='file'&&/^[\w-]+\.json$/.test(file.name))
   const id=file.name.slice(0,-5),rev=file.sha256||file.revision
   let event=this.events.get(id)
   if(!event||!rev||this.revisions.get(id)!==rev){
    const box=JSON.parse(await this.disk.read(folder+'/'+file.name))
    const next=await open(this.key,this.context+'/'+id,box)
    check(next.id===id&&(!event||same(next,event)))
    event=next
   }
   events.set(id,event);revisions.set(id,rev)
  }
  for(const id of this.events.keys())check(events.has(id))
  const result=replay(events,this.initial)
  Object.assign(this,result,{events,revisions})
  if(this.pending&&events.has(this.pending.id))this.clearPending(this.pending.id)
 }
 async change(edit,resolves=''){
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
  const id=crypto.randomUUID(),event={id,seq:this.seq+1,parents:this.heads,at:new Date().toISOString(),changes,resolves}
  const text=JSON.stringify(await seal(this.key,this.context+'/'+id,event))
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
 async backup(){
  if(this.pending||this.conflicts.length)throw Error('Перед копированием завершите синхронизацию и разрешите конфликты.')
  const copy=await seal(this.key,this.context+'/backup',{state:this.state,at:new Date().toISOString()})
  check(same((await open(this.key,this.context+'/backup',copy)).state,this.state))
  return JSON.stringify({header:this.header,copy})
 }
 async readBackup(text,secret,mode='password'){
  const {header,copy}=JSON.parse(text)
  const reader=new FinanceVault(null,this.owner)
  reader.header=header
  await reader.identify(header)
  reader.sync=async()=>{}
  await reader.unlock(secret,mode==='recovery'?mode:'password')
  const data=await open(reader.key,reader.context+'/backup',copy)
  replay(new Map(),data.state)
  return {...data,recipient:reader.recipient}
 }
}
