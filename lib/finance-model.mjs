import {planImport} from './finance-ledger.mjs'
import {emptyFinance} from './finance-vault.mjs'
import {readFinancePackets} from './finance-connection.mjs'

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

function validateEntry(account,row){
 const date=row.postedDate||row.date
 validateAccountDate(account,date)
 if(!validDay(row.date)||row.date>date||(row.purchaseDate&&(!validDay(row.purchaseDate)||row.purchaseDate>date)))
  throw Error('Проверьте даты покупки и проведения.')
 if(!Object.hasOwn(kinds,row.kind||'auto')||!Number.isSafeInteger(row.amount)||!row.amount)
  throw Error('Нужна ненулевая сумма операции.')
 if((row.currency||'RUB')!=='RUB'||(account.currency||'RUB')!=='RUB')throw Error('Поддерживаются суммы в рублях.')
 if((row.amount>0&&row.kind==='expense')||(row.amount<0&&['income','refund'].includes(row.kind)))
  throw Error('Проверьте знак суммы и тип операции.')
}

// Source identity belongs to the import, including any confirmations received
// after the previous manual edit. Undoing an edit must not roll them back.
const provenance=['id','source','importId','alsoFrom','confirmations','externalId','reviewOf','cancellation','createdAt']
export function putEntry(s,input){
 const record={source:'manual',...input}
 const old=get(s.entries,record.id)
 if(old){
  for(const field of provenance){
   if(Object.hasOwn(old,field))record[field]=old[field]
   else delete record[field]
  }
  if(old.source!=='manual'&&old.accountId!==record.accountId)throw Error('Для переноса на другой счёт отмените импорт.')
 }
 const first=get(s.accounts,record.accountId)
 if(!record.id||!Object.hasOwn(kinds,record.kind))throw Error('Проверьте запись и тип операции.')
 validateEntry(first,record)
 const transfer=record.kind==='transfer'
 if(!transfer){delete record.targetId;delete record.transferId;delete record.incomePart}
 const unresolved=record.source!=='manual'&&old?.original?.kind==='transfer'&&!record.targetId&&!record.incomePart
 if(transfer&&!unresolved){
  if(record.targetId===first.id||!record.targetId)throw Error('Укажите второй счёт перевода.')
  validateAccountDate(get(s.accounts,record.targetId),record.postedDate||record.date)
  if(record.incomePart&&!(Number.isSafeInteger(record.incomePart)&&record.incomePart>0&&record.incomePart<record.amount))
   throw Error('Проценты должны быть меньше суммы поступления.')
 }
 const other=old?.source==='manual'&&old.transferId&&s.entries.find(m=>m.source==='manual'&&m.transferId===old.transferId&&m.id!==old.id)
 const time=now()
 if(old){
  record.previous=Object.fromEntries(Object.entries(old).filter(([k])=>!['previous','original','confirmations','alsoFrom'].includes(k)))
  record.original=old.original||record.previous
 }
 if(other){
  s.entries=s.entries.filter(x=>x!==other)
  if(!transfer)s.links=s.links.filter(x=>x.a!==other.id&&x.b!==other.id)
 }
 if(transfer&&record.source==='manual'){
  record.transferId=old?.transferId||uid()
  const oppositeIncome=record.amount<0?(other?.incomePart||0):0
  const paired={...record,id:other?.id||uid(),accountId:record.targetId,targetId:record.accountId,
   amount:-record.amount+(record.incomePart||oppositeIncome)}
  delete paired.previous;delete paired.original;delete paired.incomePart
  if(oppositeIncome)paired.incomePart=oppositeIncome
  paired.createdAt=other?.createdAt||time
  s.entries.push(paired)
 }
 if(old)s.entries=s.entries.filter(x=>x!==old)
 s.entries.push({...record,updatedAt:time,createdAt:record.createdAt||time})
}
export function removeEntry(s,id){
 const item=get(s.entries,id)
 if(!item||item.source!=='manual')throw Error('Отмените загрузку в разделе импорта.')
 const ids=new Set(s.entries.filter(x=>x.id===id||x.source==='manual'&&item.transferId&&x.transferId===item.transferId).map(x=>x.id))
 s.entries=s.entries.filter(x=>!ids.has(x.id))
 s.links=s.links.filter(x=>!ids.has(x.a)&&!ids.has(x.b))
}
export function prepareBatch(s,accountId,rows,source='file'){
 const acct=get(s.accounts,accountId)
 if(!acct)throw Error('Выберите счёт.')
 const at=now()
 const incoming=rows.map(row=>{
  validateEntry(acct,row)
  const entry={...row,kind:row.kind||'auto',accountId,source,id:uid(),createdAt:at}
  for(const k of ['previous','original','alsoFrom','confirmations','reviewOf','importId','transferId','targetId','incomePart','duplicateOf','cancellation'])delete entry[k]
  return entry
 })
 return planImport(s,accountId,incoming)
}

// Extra confirmations normally need only an import ID. Keep alternate source
// fields when they differ, e.g. a broker ID absent in a statement, so deleting
// a statement cannot discard a later broker confirmation or a manual edit.
const sourceFields=['source','date','purchaseDate','postedDate','time','amount','description','currency','merchant','mcc','bankCategory','category','kind','externalId','line']
const sourceData=row=>Object.fromEntries(sourceFields.filter(k=>row[k]!=null).map(k=>[k,row[k]]))
const sameData=(a,b)=>sourceFields.every(k=>a[k]===b[k])
const importIds=row=>[row.importId,...(row.alsoFrom||[])]
function confirmRow(row,id,source){
 if(row.importId===id||row.alsoFrom?.includes(id))return
 row.alsoFrom=[...(row.alsoFrom||[]),id]
 const data=sourceData(source)
 if(!sameData(data,row.original||row))row.confirmations=[...(row.confirmations||[]),{importId:id,data:{...data,accountId:row.accountId}}]
}
function retainSources(row,keep,imports){
 const owners=importIds(row).filter(id=>imports.has(id)&&keep(id))
 if(!owners.length)return null
 const [primary,...others]=owners
 const evidence=new Map((row.confirmations||[]).map(ref=>[ref.importId,ref.data]))
 const old=sourceData(row.original||row)
 const source=id=>({...(evidence.get(id)||old),source:imports.get(id).source})
 const next={...row,importId:primary}
 delete next.alsoFrom
 delete next.confirmations
 if(primary!==row.importId){
  const fresh=source(primary)
  for(const field of sourceFields){
   if(row[field]!==old[field]&&!['source','externalId','line'].includes(field))continue
   if(Object.hasOwn(fresh,field))next[field]=fresh[field]
   else delete next[field]
  }
  next.original={...fresh,id:row.id,accountId:row.accountId,createdAt:row.createdAt}
 }
 for(const id of others)confirmRow(next,id,source(id))
 return next
}
function retainLinks(s){
 const ids=new Set(s.entries.map(x=>x.id))
 s.links=s.links.filter(x=>ids.has(x.a)&&ids.has(x.b))
}
export function applyBatch(s,batch,result){
 const {id,accountId,from,to,opening,closing,at,source}=batch
 const account=get(s.accounts,accountId)
 if(!account||!id||!['file','api'].includes(source))throw Error('Не указан счёт или источник загрузки.')
 const existing=s.imports.find(x=>x.id===id||(batch.hash&&x.hash===batch.hash))
 if(existing){
  if(existing.accountId!==accountId||existing.source!==source||(existing.id===id&&existing.hash!==batch.hash))
   throw Error('Эта загрузка уже связана с другим счётом или документом.')
  return false
 }
 if((from||to)&&(!validDay(from)||!validDay(to)||from>to||to>today()))throw Error('Проверьте период загрузки.')
 const balances=[]
 for(const [date,value,startOfDay] of [[from,opening,true],[to,closing,false]]){
  if(value==null)continue
  if(!Number.isSafeInteger(value))throw Error('Проверьте остатки на границах периода.')
  validateAccountDate(account,date)
  balances.push({id:uid(),accountId,amount:value,date,at,source,importId:id,startOfDay})
 }
 const entries=[...result.accepted,...result.review].map(row=>({...row,importId:id,original:{...row}}))
 const index=new Map(s.entries.map(row=>[row.id,row]))
 if(source==='file'&&from&&to){
  for(const row of [...entries,...result.duplicates]){
   const posted=row.postedDate||row.date
   if(posted<from||posted>to)throw Error('Операция за пределами периода загрузки.')
  }
 }
 for(const row of entries){
  if(!row.id||index.has(row.id)||row.accountId!==accountId||row.source!==source)throw Error('Подготовьте загрузку повторно.')
  validateEntry(account,row)
  index.set(row.id,row)
 }
 const confirmed=result.duplicates.map(row=>{
  const target=index.get(row.duplicateOf)
  if(!target||target.accountId!==accountId||target.source==='manual')throw Error('Связанная операция изменилась. Обновите предварительный просмотр.')
  return [target,row]
 })
 // No state changes until every line and both control balances are valid.
 for(const [target,row] of confirmed)confirmRow(target,id,row)
 for(const entry of entries)s.entries.push(entry)
 s.imports.push({...batch,accepted:result.accepted.length,review:result.review.length,duplicates:result.duplicates.length})
 s.balances.push(...balances)
 return true
}
export function undoBatch(s,id){
 if(get(s.imports,id)?.source!=='file')throw Error('Выберите загрузку из файла.')
 s.imports=s.imports.filter(x=>x.id!==id)
 s.balances=s.balances.filter(x=>x.importId!==id)
 const imports=new Map(s.imports.map(x=>[x.id,x]))
 s.entries=s.entries.map(row=>row.importId===id||row.alsoFrom?.includes(id)
   ?retainSources(row,key=>key!==id,imports):row).filter(Boolean)
 retainLinks(s)
}
export async function fingerprint(file,sheet=''){
 const hash=await crypto.subtle.digest('SHA-256',await file.arrayBuffer())
 return [...new Uint8Array(hash)].map(x=>x.toString(16).padStart(2,'0')).join('')+'|'+sheet
}
const safeId=x=>typeof x==='string'&&/^[\w-]{1,128}$/.test(x)
const validWarnings=x=>x==null||Array.isArray(x)&&x.every(s=>typeof s==='string')
const moscowDay=iso=>new Date(Date.parse(iso)+10800000).toISOString().slice(0,10)
function validateSnapshot(packet){
 const {id,data}=packet
 if(!safeId(id)||typeof data?.asOf!=='string'||!Number.isFinite(Date.parse(data.asOf))||moscowDay(data.asOf)>today()||
    !Array.isArray(data.accounts)||!validWarnings(data.warnings)||
    (data.partial!=null&&typeof data.partial!=='boolean'))throw Error('Некорректный пакет Queue1407.')
 const seen=new Set()
 for(const a of data.accounts){
  if(!safeId(a?.id)||seen.has(a.id)||!Object.hasOwn(types,a.type)||!Array.isArray(a.entries)||
     !['Т-Банк','Т-Инвестиции'].includes(a.bank)||a.currency!=='RUB'||
     (a.balance!=null&&!Number.isSafeInteger(a.balance))||!validWarnings(a.warnings)||
     (a.name!=null&&typeof a.name!=='string')||(a.positions!=null&&!Array.isArray(a.positions))||
     (a.closed!=null&&typeof a.closed!=='boolean')||
     (a.opened&&(!validDay(a.opened)||a.opened>today()))||
     (a.closedDate&&(!validDay(a.closedDate)||a.closedDate>today()))||
     (a.closedDate&&a.opened&&a.closedDate<a.opened)||
     ((a.from||a.to)&&(!validDay(a.from)||!validDay(a.to)||a.to<a.from||a.to>today()))||
     (a.cancellations!=null&&(!Array.isArray(a.cancellations)||
       a.cancellations.some(x=>typeof x?.externalId!=='string'||!x.externalId))))
    throw Error('Некорректные данные счёта Queue1407.')
  seen.add(a.id)
  const account={currency:a.currency,opened:a.opened,closed:a.closedDate}
  for(const row of a.entries){
   if(typeof row?.externalId!=='string'||!row.externalId||typeof row.description!=='string')
    throw Error('Проверьте данные операции Queue1407.')
   validateEntry(account,row)
  }
 }
}
const packetOrder=(a,b)=>Date.parse(a.data.asOf)-Date.parse(b.data.asOf)||
  Number(!!b.data.partial)-Number(!!a.data.partial)||a.id.localeCompare(b.id)

export async function readInbox(vault,pin){
 const seen=vault.state.packets.map(x=>x.id)
 const {pending:verified,errors,senders}=await readFinancePackets(vault.disk,seen,pin)
 const pending=[]
 for(const packet of verified){
  try{validateSnapshot(packet);pending.push(packet)}
  catch{errors.push('Пропущен пакет Queue1407 с некорректными данными. Проверьте обновления источника.')}
 }
 return {pending:pending.sort(packetOrder),errors,senders}
}

export function newSources(state,pending){
 const known=new Set(state.accounts.map(a=>a.apiId))
 const items=new Map()
 for(const packet of pending)for(const a of packet.data.accounts)if(!known.has(a.id))items.set(a.id,a)
 return [...items.values()]
}
// Apply a cancellation to the API confirmations it supersedes. Independent
// statements survive and require a decision, including statements imported first.
function cancelOperations(s,accountId,batch,cancelled){
 const imports=new Map(s.imports.map(x=>[x.id,x]))
 const keys=new Set(cancelled.map(x=>x.externalId))
 const removed=[]
 s.entries=s.entries.map(row=>{
  if(row.accountId!==accountId||row.source==='manual')return row
  const ids=new Map((row.confirmations||[]).map(x=>[x.importId,x.data.externalId]))
  const matching=importIds(row).filter(id=>{
   const evidence=imports.get(id)
   return evidence?.source==='api'&&Date.parse(evidence.at)<=Date.parse(batch.at)&&
     keys.has(ids.has(id)?ids.get(id):row.externalId)
  })
  if(!matching.length)return row
  removed.push(row)
  const keep=retainSources(row,id=>!matching.includes(id),imports)
  if(keep&&!importIds(keep).some(id=>imports.get(id).source==='api')){
   keep.kind='review'
   keep.cancellation=batch.at
  }
  return keep
 }).filter(Boolean)
 batch.cancelledEntries=removed
 batch.cancellations=cancelled
 retainLinks(s)
}

function applyAccount(s,a,p,bindings,appliedAt){
 const {asOf,partial}=p.data
 let acct=s.accounts.find(x=>x.apiId===a.id)
 if(!acct){
  const choice=Object.hasOwn(bindings,a.id)?bindings[a.id]:null
  if(choice==='new'){
   acct={id:uid(),name:a.name||types[a.type],bank:a.bank,type:a.type,currency:'RUB',createdAt:appliedAt}
   s.accounts.push(acct)
  }else acct=get(s.accounts,choice)
  if(!acct||acct.apiId)throw Error('Выберите отдельный счёт для каждого продукта Queue1407.')
  acct.apiId=a.id
 }
 if(acct.type!==a.type||acct.bank!==a.bank||(acct.currency||'RUB')!==a.currency)
  throw Error('Счёт для привязки должен быть того же типа, банка и валюты.')
 if(!partial&&(!acct.asOf||Date.parse(acct.asOf)<=Date.parse(asOf))){
  if(a.opened)acct.opened=a.opened
  if(a.closed&&a.closedDate)acct.closed=a.closedDate
  if(a.closed&&!acct.closed)acct.archived=true
  Object.assign(acct,{asOf,appliedAt,warnings:a.warnings||[]})
  if(a.positions)acct.positions=a.positions
 }
 const batch={id:uid(),accountId:acct.id,at:asOf,source:'api',from:a.from||'',to:a.to||'',
   complete:!!(a.from&&a.to&&!partial),appliedAt,packetId:p.id}
 if(a.cancellations?.length)cancelOperations(s,acct.id,batch,a.cancellations)
 // Network recovery may deliver an older packet after a cancellation.
 // Keep the cancellation effective even if no operation was present at the time.
 const obsolete=new Set((a.cancellations||[]).map(x=>x.externalId))
 for(const previous of s.imports){
  if(previous.accountId!==acct.id||!previous.cancellations||Date.parse(previous.at)<Date.parse(asOf))continue
  for(const cancellation of previous.cancellations)obsolete.add(cancellation.externalId)
 }
 const entries=a.entries.filter(row=>!obsolete.has(row.externalId)).map(sourceData)
 if(entries.length!==a.entries.length)batch.superseded=a.entries.length-entries.length
 const result=prepareBatch(s,acct.id,entries,'api')
 applyBatch(s,batch,result)
 if(!partial&&!acct.closed&&!acct.archived&&Number.isSafeInteger(a.balance)){
  const date=moscowDay(asOf)
  validateAccountDate(acct,date)
  s.balances.push({id:uid(),accountId:acct.id,source:'api',date,at:asOf,amount:a.balance,importId:batch.id})
 }
}

export function applyInbox(s,pending,bindings={}){
 const seen=new Set(s.packets.map(x=>x.id))
 const packets=[]
 for(const packet of pending){
  if(seen.has(packet.id))continue
  validateSnapshot(packet)
  seen.add(packet.id)
  packets.push(packet)
 }
 if(!packets.length)return
 // Stage changes together. A second invalid binding must not persist the
 // first account or a partially applied batch.
 const draft={...s,accounts:s.accounts.map(x=>({...x})),entries:s.entries.map(x=>({...x})),
   balances:[...s.balances],imports:[...s.imports],packets:[...s.packets]}
 const appliedAt=now()
 for(const p of packets.sort(packetOrder)){
  const {asOf,accounts,warnings=[],partial}=p.data
  for(const a of accounts)applyAccount(draft,a,p,bindings,appliedAt)
  draft.packets.push({id:p.id,asOf,appliedAt,warnings,partial:!!partial})
 }
 Object.assign(s,draft)
}
