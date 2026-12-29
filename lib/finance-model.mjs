import {planImport} from './finance-ledger.mjs'
import {emptyFinance} from './finance-vault.mjs'
import {recipientId,verifyEnvelope,senderId,decryptEnvelope} from './finance-envelope.mjs'

export const types={debit:'Дебетовая карта',cash:'Наличные',savings:'Накопительный счёт',deposit:'Вклад',credit:'Кредитная карта',broker:'Брокерский счёт',iis:'ИИС',investbox:'Инвесткопилка',other:'Другой счёт'}
export const kinds={auto:'Определить автоматически',expense:'Расход',income:'Доход',transfer:'Свой перевод',refund:'Возврат покупки',internal:'Внутри портфеля',review:'На проверке'}
export const sources={manual:'Вручную',file:'Выписка',api:'Queue1407'}
export const isInvestment=a=>['broker','iis','investbox'].includes(a.type)
export const today=()=>new Date(Date.now()+10800000).toISOString().slice(0,10)
export const uid=()=>crypto.randomUUID()
export const now=()=>new Date().toISOString()
export const get=(items,id)=>items.find(x=>x.id===id)
export const validDay=s=>typeof s==='string'&&/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().startsWith(s)
export function amount(value){
 const raw=String(value).replace(/\s/g,'').replace(',','.')
 if(!/^[+-]?\d+(?:\.\d{1,2})?$/.test(raw))throw Error('Введите сумму в рублях с точностью до копейки.')
 const [whole,fraction='']=raw.replace(/^[+-]/,'').split('.')
 const n=Number(whole+fraction.padEnd(2,'0'))
 if(!Number.isSafeInteger(n))throw Error('Сумма слишком велика.')
 return raw.startsWith('-')?-n:n
}
export function initialState(presets=true){
 const s=emptyFinance()
 if(presets)s.accounts=[
  ['pay','Яндекс Пэй','debit','Карта Пэй'],
  ['tcard','Т-Банк','debit','Дебетовая карта'],
  ['tsave','Т-Банк','savings','Накопительный счёт'],
  ['scard','Сбер','debit','Дебетовая карта'],
  ['tcredit','Т-Банк','credit','Кредитная карта'],
  ['scredit','Сбер','credit','Кредитная карта'],
  ['broker','Т-Инвестиции','broker','Брокерский счёт'],
  ['iis','Т-Инвестиции','iis','ИИС'],
  ['box','Т-Инвестиции','investbox','Инвесткопилка'],
  ['cash','Личные средства','cash','Наличные']
 ].map(([id,bank,type,name])=>({id,bank,type,name,currency:'RUB',opened:'',closed:'',preset:true,createdAt:now()}))
 s.categories=['Продукты','Транспорт','Дом','Кафе','Здоровье','Связь','Образование','Досуг','Зарплата','Проценты','Инвестиции','Комиссии','Прочее'].map(name=>({id:uid(),name}))
 return s
}
export function validateAccountDate(a,date){
 if(!a||!validDay(date)||date>today()||(a.opened&&date<a.opened)||(a.closed&&date>a.closed))throw Error('Проверьте дату и период действия счёта.')
}

export function putEntry(s,record){
 const old=get(s.entries,record.id)
 const first=get(s.accounts,record.accountId)
 validateAccountDate(first,record.date)
 if(!Object.hasOwn(kinds,record.kind)||!Number.isSafeInteger(record.amount)||!record.amount)throw Error('Нужна ненулевая сумма операции.')
 if((record.amount>0&&record.kind==='expense')||(record.amount<0&&['income','refund'].includes(record.kind)))throw Error('Проверьте знак суммы и тип операции.')
 const transfer=record.kind==='transfer'
 if(!transfer){delete record.targetId;delete record.transferId;delete record.incomePart}
 if(transfer){
  if(record.targetId===first.id||!record.targetId)throw Error('Укажите второй счёт перевода.')
  validateAccountDate(get(s.accounts,record.targetId),record.date)
  if(record.incomePart&&!(record.incomePart>0&&record.incomePart<record.amount))throw Error('Проценты должны быть меньше суммы поступления.')
 }
 const other=old?.transferId&&s.entries.find(m=>m.transferId===old.transferId&&m.id!==old.id)
 const time=now()
 if(old){
  record.previous=Object.fromEntries(Object.entries(old).filter(([k])=>!['previous','original'].includes(k)))
  record.original=old.original||record.previous
 }
 if(other)s.entries=s.entries.filter(x=>x!==other)
 if(transfer&&record.source==='manual'){
  record.transferId=old?.transferId||uid()
  const paired={...record,id:other?.id||uid(),accountId:record.targetId,targetId:record.accountId,amount:-record.amount+(record.incomePart||0)}
  delete paired.previous;delete paired.original;delete paired.incomePart
  paired.createdAt=other?.createdAt||time
  s.entries.push(paired)
 }
 if(old)s.entries=s.entries.filter(x=>x!==old)
 s.entries.push({...record,updatedAt:time,createdAt:record.createdAt||time})
}
export function removeEntry(s,id){
 const item=get(s.entries,id)
 if(!item||item.source!=='manual')throw Error('Отмените загрузку в разделе импорта.')
 const ids=new Set(s.entries.filter(x=>x.id===id||item.transferId&&x.transferId===item.transferId).map(x=>x.id))
 s.entries=s.entries.filter(x=>!ids.has(x.id))
 s.links=s.links.filter(x=>!ids.has(x.a)&&!ids.has(x.b))
}
export function prepareBatch(s,accountId,rows,source='file'){
 const acct=get(s.accounts,accountId)
 if(!acct)throw Error('Выберите счёт.')
 const at=now()
 const incoming=rows.map(row=>{
  validateAccountDate(acct,row.postedDate||row.date)
  if(!Number.isSafeInteger(row.amount)||(row.currency||'RUB')!=='RUB'||!Object.hasOwn(kinds,row.kind||'auto'))throw Error('Проверьте валюту и суммы в источнике.')
  const entry={...row,kind:row.kind||'auto',accountId,source,id:uid(),createdAt:at}
  delete entry.original
  return entry
 })
 return planImport(s,accountId,incoming)
}

export function applyBatch(s,batch,result){
 const {id,accountId,from,to,opening,closing,at,source}=batch
 for(const [date,value] of [[from,opening],[to,closing]]){
  if(Number.isSafeInteger(value))validateAccountDate(get(s.accounts,accountId),date)
 }
 const entries=[...result.accepted,...result.review].map(row=>({...row,importId:id,original:{...row}}))
 s.entries.push(...entries)
 for(const dup of result.duplicates){
  const target=get(s.entries,dup.duplicateOf)
  if(target&&target.importId!==id)target.alsoFrom=[...new Set([...(target.alsoFrom||[]),id])]
 }
 s.imports.push({...batch,accepted:result.accepted.length,review:result.review.length,duplicates:result.duplicates.length})
 for(const [date,value,startOfDay] of [[from,opening,true],[to,closing,false]]){
  if(!Number.isSafeInteger(value))continue
  s.balances.push({id:uid(),accountId,amount:value,date,at,source,importId:id,startOfDay})
 }
}
export function undoBatch(s,id){
 if(get(s.imports,id)?.source!=='file')throw Error('Выберите загрузку из файла.')
 s.imports=s.imports.filter(x=>x.id!==id)
 s.balances=s.balances.filter(x=>x.importId!==id)
 s.entries=s.entries.filter(x=>{
  if(x.alsoFrom?.includes(id))x.alsoFrom=x.alsoFrom.filter(v=>v!==id)
  if(x.importId!==id)return true
  if(!x.alsoFrom?.length)return false
  x.importId=x.alsoFrom.shift()
  x.source=get(s.imports,x.importId)?.source||x.source
  return true
 })
 const ids=new Set(s.entries.map(x=>x.id))
 s.links=s.links.filter(x=>ids.has(x.a)&&ids.has(x.b))
}
export async function fingerprint(file,sheet=''){
 const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer())
 return [...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('')+'|'+sheet
}
export async function readInbox(vault){
 const pin=get(vault.state.settings,'queue')?.pin
 const key=await recipientId(vault.recipient.publicKey)
 const seen=new Set(vault.state.packets.map(x=>x.id))
 const pending=[],errors=[],senders=new Set()
 let files=[]
 try{files=await vault.disk.list('finance/inbox')}catch(e){if(e.status!==404)throw e}
 for(const {name,size} of files){
  if(!/^[\w-]{1,128}\.json$/.test(name)||seen.has(name.slice(0,-5)))continue
  try{
   if(size>32*1024*1024)throw Error()
   const packet=JSON.parse(await vault.disk.read('finance/inbox/'+name))
   if(packet.recipient!==key)continue
   if(!pin){senders.add(await senderId(packet));continue}
   if(!await verifyEnvelope(packet,pin))throw Error()
   const data=await decryptEnvelope(vault.recipient.privateKey,packet)
   if(!Number.isFinite(Date.parse(data.asOf))||!Array.isArray(data.accounts))throw Error()
   for(const a of data.accounts){
    if(!/^[\w-]{1,128}$/.test(a.id)||!Object.hasOwn(types,a.type)||!Array.isArray(a.entries)||
       !['Т-Банк','Т-Инвестиции'].includes(a.bank)||a.currency!=='RUB'||
       (a.balance!=null&&!Number.isSafeInteger(a.balance)))throw Error()
   }
   pending.push({id:name.slice(0,-5),data})
  }catch{errors.push('Не удалось проверить пакет '+name+'. Сверьте ключ Queue1407 и обновите данные.')}
 }
 pending.sort((a,b)=>Date.parse(a.data.asOf)-Date.parse(b.data.asOf)||Number(!!b.data.partial)-Number(!!a.data.partial))
 return {pending,errors,senders:[...senders]}
}

export function newSources(state,pending){
 const known=new Set(state.accounts.map(a=>a.apiId))
 const items=new Map()
 for(const packet of pending)for(const a of packet.data.accounts)if(!known.has(a.id))items.set(a.id,a)
 return [...items.values()]
}
export function applyInbox(s,pending,bindings={}){
 const appliedAt=now()
 for(const p of pending){
  if(get(s.packets,p.id))continue
  const {asOf,accounts,warnings=[]}=p.data
  const date=new Date(Date.parse(asOf)+10800000).toISOString().slice(0,10)
  for(const a of accounts){
   let acct=s.accounts.find(x=>x.apiId===a.id)
   if(!acct){
    const choice=bindings[a.id]
    if(choice==='new'){
     acct={id:uid(),name:a.name||types[a.type],bank:a.bank,type:a.type,currency:'RUB',createdAt:appliedAt}
     s.accounts.push(acct)
    }else acct=get(s.accounts,choice)
    if(!acct||acct.apiId||acct.type!==a.type||acct.bank!==a.bank)throw Error('Каждому продукту Queue1407 нужен отдельный счёт того же типа и банка.')
    acct.apiId=a.id
   }
   if(!p.data.partial&&(!acct.asOf||acct.asOf<=asOf)){
    if(a.opened&&validDay(a.opened))acct.opened=a.opened
    if(a.closed&&validDay(a.closedDate))acct.closed=a.closedDate
    Object.assign(acct,{asOf,appliedAt,warnings:a.warnings||[]})
    if(a.positions)acct.positions=a.positions
   }
   const batch={id:uid(),accountId:acct.id,at:asOf,source:'api',from:a.from||'',to:a.to||'',appliedAt,packetId:p.id}
   const cancelled=(a.cancellations||[]).filter(x=>x.externalId)
   if(cancelled.length){
    const removed=s.entries.filter(x=>x.accountId===acct.id&&x.source==='api'&&cancelled.some(c=>c.externalId===x.externalId))
    for(const row of removed)if(row.alsoFrom?.some(id=>get(s.imports,id)?.source==='file')){
     row.kind='review'
     row.source='file'
     row.importId=row.alsoFrom.find(id=>get(s.imports,id)?.source==='file')
     row.alsoFrom=row.alsoFrom.filter(id=>id!==row.importId&&get(s.imports,id)?.source==='file')
     row.cancellation=asOf
    }
    batch.cancelledEntries=structuredClone(removed)
    batch.cancellations=cancelled
    s.entries=s.entries.filter(x=>!removed.includes(x)||x.cancellation)
   }
   const result=prepareBatch(s,acct.id,a.entries,'api')
   applyBatch(s,batch,result)
   if(!acct.closed&&Number.isSafeInteger(a.balance))s.balances.push({id:uid(),accountId:acct.id,source:'api',date,at:asOf,amount:a.balance,importId:batch.id})
  }
  s.packets.push({id:p.id,asOf,appliedAt,warnings})
 }
}
