import {esc,dateTime} from './components.mjs'
import {FinanceVault} from './lib/finance-vault.mjs'
import {computeFinance} from './lib/finance-ledger.mjs'
import {parseStatement,mappingFields} from './lib/finance-import.mjs'
import {today,amount,get,uid,now,initialState,validateAccountDate,putEntry,removeEntry,prepareBatch,applyBatch,undoBatch,fingerprint,readInbox,newSources,applyInbox} from './lib/finance-model.mjs'
import {financeView,gate,recoveryView,money} from './finance-view.mjs'

const noInbox=()=>({pending:[],senders:[],errors:[]})
const optional=x=>x?.trim()?amount(x):null
const requireText=text=>{if(!text?.trim())throw Error('Заполните обязательные поля.');return text.trim()}
const template='Дата;Сумма;Описание;Магазин;Категория;MCC;Валюта;ID операции;Тип\r\n01.01.2024;-800,00;Покупка;Книги;Образование;5942;RUB;example1;Расход\r\n'
function download(name,text,mime='application/json'){
 const a=document.createElement('a'),url=URL.createObjectURL(new Blob([text],{type:mime}))
 a.download=name;a.href=url;a.click()
 setTimeout(()=>URL.revokeObjectURL(url),30000)
}
function replace(items,item){
 const i=items.findIndex(x=>x.id===item.id)
 if(i<0)items.push(item)
 else items[i]=item
}
const validatePeriod=(a,from,to)=>{
 validateAccountDate(a,from)
 validateAccountDate(a,to)
 if(from>to)throw Error('Проверьте границы периода.')
}

async function preview(u,accountId,file,mapping,sheet){
 const a=get(u.s.accounts,accountId)
 if(!a)throw Error('Сначала добавьте счёт.')
 const data=await parseStatement(file,{bank:a.bank,mapping,sheet})
 const valid=[]
 let plus=0,minus=0
 for(const row of data.rows){
  try{validateAccountDate(a,row.postedDate||row.date)}
  catch{data.errors.push({line:row.line,reason:'Дата вне срока действия счёта или в будущем.'});continue}
  valid.push(row)
  if(row.amount>0)plus+=row.amount
  else minus-=row.amount
 }
 const result=prepareBatch(u.s,accountId,valid)
 const hash=valid.length?await fingerprint(file,data.sheet):''
 if(hash&&u.s.imports.some(x=>x.accountId===accountId&&x.hash===hash))throw Error('Этот файл уже загружен на счёт. Для изменения столбцов отмените прежнюю загрузку.')
 u.upload={file,name:file.name,accountId,data,result,hash,plus,minus,valid}
 u.panel='preview'
}
function submitBatch(u,f){
 const {accountId,hash,plus,minus,result,data,name,valid}=u.upload
 const {from,to}=f,a=get(u.s.accounts,accountId)
 const opening=optional(f.opening),closing=optional(f.closing)
 const complete=!!(from&&to&&!data.errors.length)
 if(from||to||opening!=null||closing!=null){
  validatePeriod(a,from,to)
  if(valid.some(x=>(x.postedDate||x.date)<from||(x.postedDate||x.date)>to))throw Error('Есть операции за границами выбранного периода.')
 }
 if(!valid.length||!f.confirmed)throw Error('Загрузка не подтверждена.')
 if((f.credit&&amount(f.credit)!==plus)||(f.debit&&amount(f.debit)!==minus))throw Error('Обороты расходятся с документом. Проверьте суммы и знаки.')
 if(opening!=null&&closing!=null&&opening+plus-minus!==closing)throw Error('Расчётный остаток — '+money(opening+plus-minus)+'. Проверьте расхождение с документом.')
 const checked=complete&&opening!=null&&closing!=null&&!!f.credit&&!!f.debit
 const batch={id:uid(),accountId,at:now(),source:'file',from,to,opening,closing,plus,minus,complete,checked,name,hash,errors:data.errors,warnings:data.warnings}
 return u.vault.change(s=>applyBatch(s,batch,result))
}

function manualEntry(u,f,id){
 const x=get(u.s.entries,id)
 const {kind,accountId,date,time,description,merchant,mcc,category,comment,targetId,purchaseDate}=f
 const n=amount(f.amount)
 if(n<=0)throw Error('Укажите положительную сумму и выберите направление.')
 if(purchaseDate&&purchaseDate>date)throw Error('Дата покупки позже проведения.')
 if(x&&x.source!=='manual'&&accountId!==x.accountId)throw Error('Для переноса на другой счёт отмените импорт.')
 const out=kind==='expense'||(!['income','refund'].includes(kind)&&f.direction==='out')
 const entry={...x,id:id||uid(),source:x?.source||'manual',amount:out?-n:n,accountId,kind,date,time,description:description.trim(),merchant,mcc,category:category.trim(),comment,purchaseDate,targetId,incomePart:optional(f.incomePart)}
 if(x?.postedDate){entry.date=purchaseDate||date;entry.postedDate=date}
 return u.vault.change(s=>{
  putEntry(s,entry)
  if(!id&&kind==='transfer'&&f.fee){
   const fee=amount(f.fee)
   if(fee<=0)throw Error('Проверьте комиссию.')
   putEntry(s,{id:uid(),source:'manual',kind:'expense',amount:-fee,accountId:out?accountId:targetId,date,time,description:'Комиссия за перевод',category:'Комиссии'})
  }
 })
}
function saveAccount(s,id,f){
 const old=get(s.accounts,id)
 const {opened,closed,type}=f
 const a={...old,id:id||uid(),bank:requireText(f.bank),name:requireText(f.name),type,currency:'RUB',opened,closed,createdAt:old?.createdAt||now()}
 if(old?.apiId&&(type!==old.type||a.bank!==old.bank))throw Error('Тип и банк привязаны к Queue1407.')
 if(opened&&closed&&opened>closed)throw Error('Проверьте даты открытия и закрытия.')
 for(const x of [...s.entries,...s.balances])if(id&&(x.accountId===id||x.targetId===id))validateAccountDate(a,x.postedDate||x.date)
 replace(s.accounts,a)
 if(f.balance){
  validateAccountDate(a,f.date)
  s.balances.push({id:uid(),source:'manual',at:now(),date:f.date,accountId:a.id,amount:amount(f.balance),startOfDay:true})
 }
}

function back(u){
 Object.assign(u,{panel:'',id:'',limit:60,draft:null,matches:null,ruleSeed:null,upload:null})
}
async function collect(u){
 if(u.vault.pending||(!u.live&&!u.vault.state.settings.length))return
 u.inbox=await readInbox(u.vault)
 if(u.inbox.pending.length&&!newSources(u.vault.state,u.inbox.pending).length){
  await u.vault.change(s=>applyInbox(s,u.inbox.pending))
  u.inbox.pending=[]
 }
}
async function openVault(u,f){
 u.open=true
 try{
  if(f.trust)await u.vault.remember()
  else if(f.secret)await u.vault.forget()
 }catch{u.message='Настройки доверия не удалось сохранить. Проверьте доступ к хранилищу браузера.'}
 if(!u.code)try{await collect(u)}catch{u.message='Обмен с Queue1407 не завершён. Повторите обновление.'}
}
function render(u){
 if(!u.root.isConnected)return
 let content
 if(!u.open)content=gate(u.live,u.exists)
 else if(u.code)content=recoveryView(u.code)
 else{
  u.s=u.vault.state
  u.all=computeFinance(u.s)
  u.d=u.tab==='review'?u.all:computeFinance(u.s,u.filter)
  content=financeView(u)
 }
 u.root.innerHTML='<div role="alert" class="f-alert"></div>'+(u.message?'<p class="f-notice" role="status">'+esc(u.message)+'</p>':'')+content
 if(u.open&&u.vault.pending)u.root.querySelector('.f-alert').innerHTML='Осталось неотправленное изменение. <button type="button" data-f="retry">Повторить отправку</button>'
 u.message=''
}
async function submit(u,form){
 const payload=new FormData(form),f=Object.fromEntries(payload)
 const {form:act,id}=form.dataset,{vault:v}=u
 if(act==='unlock'){
  await v.unlock(f.secret,f.mode)
  u.suppress=false
  return openVault(u,f)
 }
 if(act==='create'||act==='restore'){
  if(f.password!==f.confirm)throw Error('Пароли не совпадают.')
  const data=act==='restore'?await v.readBackup(await f.file.text(),f.secret,f.mode):null
  u.code=await v.create(f.password,data?.state||initialState(!!f.presets),data?.recipient)
  u.exists=true
  return openVault(u,f)
 }
 if(act==='saved'){u.code='';return}
 if(act==='verify'){
  const data=await v.readBackup(await f.file.text(),f.secret,f.mode)
  const d=computeFinance(data.state)
  u.message='Копия от '+dateTime(data.at)+' открыта отдельно. Счетов — '+d.accounts.length+', операций — '+d.rows.length+', оценка — '+money(d.estimate)+'. Рабочий архив сохранён.'
  return
 }
 if(act==='filter'){
  if(f.from&&f.to&&f.to<f.from)throw Error('Проверьте период.')
  u.filter=f;u.limit=60;return
 }
 if(act==='upload')return preview(u,f.accountId,f.file)
 if(act==='remap')return preview(u,u.upload.accountId,u.upload.file,
  f.sheet&&u.upload.data.sheet!==f.sheet?{}:Object.fromEntries(mappingFields.map(x=>[x.key,Number(f['col-'+x.key])])),f.sheet)
 if(act==='rule'){
  const draft={...f,match:requireText(f.match),category:requireText(f.category),id:id||uid()}
  u.draft=draft
  const effective=computeFinance({...u.s,rules:[draft]})
  const targets=new Set(effective.rows.filter(x=>x.category===draft.category).map(x=>x.id))
  u.matches=u.all.rows.filter(x=>targets.has(x.id)&&x.category!==draft.category&&!get(u.s.entries,x.id).category)
  u.panel='rulePreview';return
 }
 if(act==='confirmImport')await submitBatch(u,f)
 else if(act==='entry')await manualEntry(u,f,id)
 else await v.change(s=>{
  switch(act){
   case 'account':saveAccount(s,id,f);break
   case 'balance':{
    const a=get(s.accounts,f.accountId),value=amount(f.amount)
    validateAccountDate(a,f.date)
    if(a.type==='credit'&&value>0)throw Error('Укажите задолженность со знаком минус. Лимит не учитывается.')
    s.balances.push({id:uid(),accountId:a.id,amount:value,date:f.date,source:'manual',at:now(),startOfDay:!!f.startOfDay})
    break
   }
   case 'zero':{
    const {accountId,from,to}=f
    validatePeriod(get(s.accounts,accountId),from,to)
    if(s.entries.some(x=>x.accountId===accountId&&(x.postedDate||x.date)>=from&&(x.postedDate||x.date)<=to))throw Error('В этом периоде уже есть операции.')
    applyBatch(s,{accountId,from,to,id:uid(),at:now(),source:'file',opening:optional(f.balance),closing:optional(f.balance),plus:0,minus:0,checked:!!f.balance,name:'Нулевой оборот'}, {accepted:[],review:[],duplicates:[]})
    break
   }
   case 'category':{
    const old=get(s.categories,id),name=requireText(f.name)
    if(s.categories.some(c=>c.id!==id&&c.name===name))throw Error('Такая категория уже есть.')
    if(old)for(const item of [...s.entries,...s.rules])if(item.category===old.name)item.category=name
    replace(s.categories,{id:id||uid(),name})
    break
   }
   case 'saveRule':{
    const selected=new Set(payload.getAll('apply'))
    const updated={...u.draft,afterCreatedAt:now()}
    s.rules=[updated,...s.rules.filter(x=>x.id!==updated.id)]
    for(const x of s.entries)if(selected.has(x.id))x.category=updated.category
    if(!s.categories.some(c=>c.name===updated.category))s.categories.push({id:uid(),name:updated.category})
    break
   }
   case 'pin':replace(s.settings,{id:'queue',pin:f.pin.trim()});break
   case 'bind':applyInbox(s,u.inbox.pending,Object.fromEntries(Object.entries(f).map(([k,v])=>[k.slice(4),v])));break
   default:throw Error('Неизвестная команда.')
  }
 })
 if(act==='bind')u.inbox=noInbox()
 if(act==='pin')await collect(u)
 u.message=v.conflicts.length?'Требуется разрешить конфликт.':act==='confirmImport'?'Выписка загружена.':'Изменения сохранены.'
 back(u)
}

const deletes={undoImport:'Отменить эту загрузку вместе с внесёнными в неё правками?',dropAccount:'Удалить пустой счёт?',dropEntry:'Удалить ручную запись и связанную сторону перевода?',dropBalance:'Удалить этот остаток?',dropRule:'Удалить правило?',dropCategory:'Убрать категорию из списка? Записи сохранят свои категории.'}
async function action(u,act,id){
 const {vault:v,s,filter:f}=u
 if(act==='back'){back(u);return}
 if(act==='tab'){back(u);u.tab=id;u.importAccount='';u.filter={from:f.from,to:f.to};return}
 if(act==='more'){u.limit+=60;return}
 if(act==='clear'){u.filter={};u.limit=60;return}
 if(act==='upload'){back(u);u.tab='import';u.importAccount=id;return}
 if(act==='byAccount'){back(u);u.tab='history';u.filter={accountId:id};return}
 if(act==='breakdown'||act==='detail'){
  u.filter={from:f.from,to:f.to}
  if(act==='detail')Object.assign(u.filter,{kind:id,net:id==='expense'})
  else{
   const item=[...u.d.breakdown].sort((a,b)=>b.amount-a.amount)[Number(id)]
   Object.assign(u.filter,{category:item.category,kind:item.kind})
  }
  u.tab='history';u.limit=60;return
 }
 if(act==='ruleFrom'){
  const row=get(s.entries,id)
  u.ruleSeed={field:row.merchant?'merchant':'description',match:row.merchant||row.description,category:row.category}
  u.panel='rule';u.id='';return
 }
 if(['entry','account','balance','category','rule','emptyPeriod'].includes(act)){
  if(!s.accounts.length&&['entry','balance','emptyPeriod'].includes(act)){u.panel='account';u.message='Сначала добавьте счёт.';return}
  u.panel=act;u.id=id;return
 }
 if(act==='template')return download('example.csv','\uFEFF'+template,'text/csv')
 if(act==='public')return download('finance-public.json',JSON.stringify(v.recipient.publicKey))
 if(act==='backup'){
  await v.sync()
  const text=await v.backup()
  if(u.root.isConnected)download('finance-'+today()+'.json',text)
  return
 }
 if(act==='keep'||act==='replace'){await v.resolve(id,act==='replace');return}
 if(Object.hasOwn(deletes,act)&&!window.confirm(deletes[act]))return
 await v.change(next=>{
  switch(act){
   case 'undoImport':undoBatch(next,id);break
   case 'dropAccount':
    if(next.entries.some(x=>x.accountId===id||x.targetId===id)||[...next.balances,...next.imports].some(x=>x.accountId===id))throw Error('У счёта есть история. Укажите дату закрытия.')
    next.accounts=next.accounts.filter(x=>x.id!==id);break
   case 'dropBalance':next.balances=next.balances.filter(x=>x.id!==id||x.source!=='manual');break
   case 'dropRule':next.rules=next.rules.filter(x=>x.id!==id);break
   case 'dropCategory':next.categories=next.categories.filter(x=>x.id!==id);break
   case 'dropEntry':removeEntry(next,id);break
   case 'undoEdit':{
    const old=get(next.entries,id)
    putEntry(next,{...old.previous,original:old.original,alsoFrom:old.alsoFrom,importId:old.importId})
    break
   }
   case 'duplicate':case 'separate':case 'transfer':{
    const key=[id,u.id].sort()
    next.links=next.links.filter(x=>!(key.includes(x.a)&&key.includes(x.b)))
    next.links.push({id:uid(),a:u.id,b:id,type:act})
    break
   }
   default:throw Error('Неизвестное действие.')
  }
 })
 back(u);u.message='Изменения сохранены.'
}
export function financeController(){
 let current,suppressed=false
 const channel=typeof BroadcastChannel!=='undefined'?new BroadcastChannel('masterapp-finance-lock'):null
 function close(broadcast=false){
  suppressed=true
  if(broadcast)channel?.postMessage('lock')
  if(current){
   const {root,disk,live}=current
   root.replaceChildren()
   mount(root,disk,live)
  }
 }
 if(channel)channel.onmessage=()=>close()
 function showError(u,error){
  if(current!==u)return
  let alert=u.root.querySelector('.f-alert')
  if(!alert){
   alert=document.createElement('div');alert.className='f-alert';alert.setAttribute('role','alert')
   u.root.prepend(alert)
  }
  alert.textContent=error instanceof SyntaxError?'Не удалось прочитать файл. Проверьте целостность данных.':error.message
  if(u.vault?.pending)alert.innerHTML+=' Запись не подтверждена. <button type="button" data-f="retry">Повторить отправку</button>'
  alert.scrollIntoView({block:'nearest'})
 }
 async function run(u,work,scroll=true){
  if(!u||u.busy||current!==u)return
  u.busy=true
  u.root.setAttribute('aria-busy','true')
  try{
   await work()
   if(current!==u)return
   render(u)
   if(scroll)window.scrollTo(0,0)
  }catch(err){showError(u,err)}
  finally{
   u.busy=false
   if(current===u)u.root.removeAttribute('aria-busy')
  }
 }
 function refresh(auto=false){
  const u=current
  if(!u||u.code||u.busy)return
  if(!u.open){
   if(!auto)mount(u.root,u.disk,u.live)
   return
  }
  if(u.panel&&!u.vault.pending){
   if(!auto)showError(u,Error('Завершите редактирование перед обновлением.'))
   return
  }
  return run(u,async()=>{
   const retry=!!u.vault.pending
   await u.vault.retry()
   if(retry)back(u)
   await collect(u)
   if(!auto)u.message='Архив обновлён.'
  },false)
 }
 function mount(root,disk,live){
  if(!root){current=null;return}
  const u=current={root,disk,live,open:false,filter:{},tab:'summary',limit:60,inbox:noInbox()}
  root.innerHTML='<p>Проверка финансового архива…</p>'
  root.onclick=event=>{
   const btn=event.target.closest('button[data-f]')
   if(!btn||u.busy)return
   const {f,id}=btn.dataset
   if(f==='retry')return refresh()
   if(f==='lock')return close(true)
   run(u,async()=>{
    if(f==='forget'){await u.vault.forget();close(true);return}
    await action(u,f,id)
   },!['more','template','public','backup'].includes(f))
  }
  root.onchange=event=>{
   const {name,value,form}=event.target
   if(name==='kind'&&form?.dataset.form==='entry'){
    form.querySelector('[data-transfer]').hidden=value!=='transfer'
    form.elements.direction.value=['income','refund'].includes(value)?'in':'out'
   }
  }
  root.onsubmit=event=>{
   event.preventDefault()
   if(u.vault?.pending)return showError(u,Error('Сначала завершите отправку.'))
   run(u,async()=>{
    await submit(u,event.target)
    if(current===u&&u.open)suppressed=false
   })
  }
  run(u,async()=>{
   const owner=live?(await disk.getInfo()).id:'demo'
   const v=u.vault=new FinanceVault(disk,owner)
   u.exists=await v.inspect()
   if(u.exists&&!suppressed&&current===u){
    try{if(await v.unlock('','device'))await openVault(u,{})}
    catch{u.message='Введите пароль для проверки архива.'}
   }
  },false)
 }
 const tick=()=>{
  if(current?.open&&!current.busy&&!current.panel&&!current.code&&!document.hidden&&
    !current.root.contains(document.activeElement)&&!current.root.querySelector('details[open]'))refresh(true)
 }
 setInterval(tick,120000)
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick()})
 return {mount,refresh,logout:()=>close(true)}
}
