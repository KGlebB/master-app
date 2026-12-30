import {esc,dateTime} from './components.mjs'
import {FinanceVault} from './lib/finance-vault.mjs'
import {computeFinance} from './lib/finance-ledger.mjs'
import {mappingFields} from './lib/finance-import.mjs'
import {today,amount,get,uid,now,initialState,validateAccountDate,putEntry,removeEntry,applyBatch,undoBatch,readInbox,newSources,applyInbox} from './lib/finance-model.mjs'
import {financeView,money} from './finance-view.mjs'

import {uploadFiles,prepareUpload,applyUpload} from './lib/finance-upload.mjs'
import {financeStatus,connectFinance,disconnectFinance} from './lib/finance-connection.mjs'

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

const month=()=>({from:today().slice(0,7)+'-01',to:today()})
async function handleFiles(u,files,accountId=''){
 if(!files.length)return
 back(u)
 u.tab='import'
 u.importAccount=accountId
 u.root.querySelector('.f-alert').textContent='Обрабатываем выписки · '+files.length
 u.results=await uploadFiles(u.vault,files,{accountId})
 if(u.results.length===1&&u.results[0].status==='review'&&!u.vault.pending)showUpload(u,0)
}
function showUpload(u,i){
 u.upload=u.results[i]
 u.index=i;u.panel='preview'
}
async function revise(u,f,save){
 const {file,data}=u.upload
 const opts={accountId:f.accountId,sheet:f.sheet||data?.sheet}
 if(f['col-date']!=null&&opts.sheet===data?.sheet){
  opts.mapping=Object.fromEntries(mappingFields.map(x=>[x.key,Number(f['col-'+x.key])]))
 }
 if(opts.sheet===data?.sheet){
  for(const k of ['from','to'])if(f[k]||data?.[k])opts[k]=f[k]
  for(const k of ['opening','closing','credit','debit'])if(f[k]?.trim()||data?.[k]!=null)opts[k]=optional(f[k])
 }
 const previous=u.upload
 const item=await prepareUpload(u.vault.state,file,opts)
 u.results[u.index]=item
 u.upload=item
 if(item.status==='duplicate'){back(u);return}
 if(!save||!item.canApply||item.issues.some(msg=>!previous.issues.includes(msg)))return
 await u.vault.change(s=>{item.importId=applyUpload(s,item,{confirmed:true})})
 if(!get(u.vault.state.imports,item.importId)){
  item.status='review'
  item.issues=['Изменения не применены. Проверьте одновременные правки.']
  return
 }
 item.status='applied'
 item.issues=[]
 back(u)
 if(u.vault.conflicts.length){u.message='Проверьте одновременные изменения.';return}
 // Use newly confirmed account bindings for other files of this batch.
 const waiting=u.results.filter(x=>x!==item&&x.status==='review'&&!x.accountId)
 if(waiting.length){
  const retry=await uploadFiles(u.vault,waiting.map(x=>x.file))
  waiting.forEach((x,i)=>{u.results[u.results.indexOf(x)]=retry[i]})
 }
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
 if(purchaseDate||x?.postedDate){entry.date=purchaseDate||date;entry.postedDate=date}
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
  if(type==='credit'&&amount(f.balance)>0)throw Error('Укажите долг со знаком минус.')
  s.balances.push({id:uid(),source:'manual',at:now(),date:f.date,accountId:a.id,amount:amount(f.balance),startOfDay:true})
 }
}

function back(u){
 Object.assign(u,{panel:'',kind:'',id:'',limit:60,draft:null,matches:null,ruleSeed:null,upload:null})
}
async function collect(u){
 if(!u.live||u.vault.pending)return
 try{
  u.inbox=await readInbox(u.vault)
  if(u.inbox.pending.length&&!newSources(u.vault.state,u.inbox.pending).length){
   await u.vault.change(s=>applyInbox(s,u.inbox.pending))
   u.inbox.pending=[]
  }
 }catch{u.inbox={...noInbox(),errors:['Не удалось получить обновления от Queue1407. Повторите позже.']}}
}
async function status(u){
 if(!u.live)return
 try{u.status=await financeStatus(u.disk)}
 catch{u.status={ready:false,state:'error',message:'Queue1407 недоступен. Проверьте соединение.'}}
}
function render(u){
 if(!u.root.isConnected)return
 const focusTab=u.root.querySelector('.f-tabs :focus')!=null
 u.s=u.vault.state
 u.all=computeFinance(u.s)
 if(u.tab==='summary'&&!u.customDates)u.filter=month()
 u.d=(u.tab==='history'||u.tab==='summary')&&(u.filter.from||u.filter.to)?computeFinance(u.s,u.filter):u.all
 const content=financeView(u)
 u.root.innerHTML='<div role="alert" class="f-alert"></div>'+(u.message?'<p class="f-notice" role="status">'+esc(u.message)+'</p>':'')+content
 if(u.vault.pending)u.root.querySelector('.f-alert').innerHTML='Осталось неотправленное изменение. <button type="button" data-f="retry">Повторить отправку</button>'
 if(focusTab)u.root.querySelector('.f-tabs [aria-pressed=true]')?.focus({preventScroll:true})
 u.message=''
}
function hasDraft(root){
 return [...root.querySelectorAll('select,input:not([data-statements])')].some(field=>{
  if(field.type==='checkbox')return field.checked!==field.defaultChecked
  if(field.tagName==='SELECT')return field.value!==((field.querySelector('[selected]')||field.options[0])?.value??'')
  return field.value!==field.defaultValue
 })
}
async function submit(u,form,submitter){
 const {form:act,id}=form.dataset,{vault:v}=u
 if(act==='connect'){
  if(!u.live||!u.status?.ready)throw Error('Дождитесь ответа Queue1407.')
  const token=form.elements.token.value.trim()
  form.reset()
  u.status=await connectFinance(u.disk,token)
  return
 }
 const payload=new FormData(form),f=Object.fromEntries(payload)
 if(act==='restore'){
  if(!window.confirm('Восстановить счета и операции из копии?'))return
  await v.restore(await f.file.text())
  u.message='Архив восстановлен.'
  u.tab='summary';return
 }
 if(act==='verify'){
  const data=await v.readBackup(await f.file.text())
  const d=computeFinance(data.state)
  u.message='Копия от '+dateTime(data.at)+' открыта отдельно. Счетов — '+d.accounts.length+', операций — '+d.rows.length+', оценка — '+money(d.estimate)+'. Рабочий архив сохранён.'
  return
 }
 if(act==='filter'){
  if(f.from&&f.to&&f.to<f.from)throw Error('Проверьте период.')
  if(u.tab==='summary')u.customDates=true
  u.filter=f;u.limit=60;return
 }
 if(act==='reviewFile')return revise(u,f,submitter?.value!=='recheck')
 if(act==='rule'){
  const draft={...f,match:requireText(f.match),category:requireText(f.category),id:id||uid()}
  u.draft=draft
  const effective=computeFinance({...u.s,rules:[draft]})
  const targets=new Set(effective.rows.filter(x=>x.category===draft.category).map(x=>x.id))
  u.matches=u.all.rows.filter(x=>targets.has(x.id)&&x.category!==draft.category&&!get(u.s.entries,x.id).category)
  u.panel='rulePreview';return
 }
 if(act==='entry')await manualEntry(u,f,id)
 else await v.change(s=>{
  switch(act){
   case 'account':saveAccount(s,id,f);break
   case 'balance':{
    const a=get(s.accounts,f.accountId),value=amount(f.amount)
    validateAccountDate(a,f.date)
    if(a.type==='credit'&&value>0)throw Error('Укажите задолженность со знаком минус. Лимит не учитывается.')
    replace(s.balances,{id:id||uid(),accountId:a.id,amount:value,date:f.date,source:'manual',at:now(),startOfDay:!!f.startOfDay})
    break
   }
   case 'zero':{
    const {accountId,from,to}=f
    validatePeriod(get(s.accounts,accountId),from,to)
    if(s.entries.some(x=>x.accountId===accountId&&(x.postedDate||x.date)>=from&&(x.postedDate||x.date)<=to))throw Error('В этом периоде уже есть операции.')
    applyBatch(s,{accountId,from,to,id:uid(),at:now(),source:'file',opening:optional(f.balance),closing:optional(f.balance),plus:0,minus:0,complete:true,checked:!!f.balance,name:'Нулевой оборот'}, {accepted:[],review:[],duplicates:[]})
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
   case 'bind':applyInbox(s,u.inbox.pending,Object.fromEntries(Object.entries(f).map(([k,v])=>[k.slice(4),v])));break
   default:throw Error('Неизвестная команда.')
  }
 })
 if(act==='bind')u.inbox=noInbox()
 u.message=v.conflicts.length?'Требуется разрешить конфликт.':'Изменения сохранены.'
 back(u)
}

const deletes={undoImport:'Убрать операции и остатки, подтверждённые только этой выпиской?',dropAccount:'Удалить пустой счёт?',dropEntry:'Удалить ручную запись и связанную сторону перевода?',dropBalance:'Удалить этот остаток?',dropRule:'Удалить правило?',dropCategory:'Убрать категорию из списка? Записи сохранят свои категории.'}
async function action(u,act,id){
 const {vault:v,s,filter:f}=u
 if(act==='back'){back(u);return}
 if(act==='connectStatus'){await status(u);await collect(u);return}
 if(act==='disconnect'){
  if(u.live&&window.confirm('Остановить обновления? Отозвать токен можно отдельно у брокера.'))u.status=await disconnectFinance(u.disk)
  return
 }
 if(act==='skipFile'){u.results.splice(Number(id),1);back(u);return}
 if(act==='resolveFile'){showUpload(u,Number(id));return}
 if(act==='retryFiles'){
  const remaining=u.results.filter(x=>['review','error'].includes(x.status))
  for(const item of remaining){
   const [result]=await uploadFiles(v,[item.file],{accountId:item.requested||''})
   u.results[u.results.indexOf(item)]=result
  }
  return
 }
 if(act==='quick'){back(u);u.panel=s.accounts.length?'entry':'account';u.kind=id;return}
 if(act==='editBalance'){u.panel='balance';u.id=get(s.balances,id).accountId;u.balanceId=id;return}
 if(act==='balance')u.balanceId=''
 if(act==='month'){u.customDates=false;u.filter=month();return}
 if(act==='tab'){back(u);u.tab=id;u.importAccount='';u.filter={};u.customDates=false;if(id==='settings')await status(u);return}
 if(act==='more'){u.limit+=60;return}
 if(act==='clear'){u.customDates=true;u.filter={};u.limit=60;return}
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
 if(act==='undoImport')u.results=u.results.filter(x=>x.importId!==id)
 back(u);u.message='Изменения сохранены.'
}
export function financeController(onSessionEnd,{sessionChannel}={}){
 let current
 const channel=sessionChannel===undefined?(typeof BroadcastChannel!=='undefined'?new BroadcastChannel('masterapp-finance-session-v2'):null):sessionChannel
 function clear(){
  current?.root.replaceChildren()
  current=null
  try{
   for(const key of Object.keys(sessionStorage))if(key.startsWith('masterapp.finance.v2.pending.'))sessionStorage.removeItem(key)
  }catch{}
 }
 if(channel)channel.onmessage=({data})=>{
  if(data==='logout'){clear();onSessionEnd?.()}
 }
 function showError(u,error){
  if(current!==u)return
  let alert=u.root.querySelector('.f-alert')
  if(!alert){
   alert=document.createElement('div');alert.className='f-alert';alert.setAttribute('role','alert')
   u.root.prepend(alert)
  }
  if(!u.open)u.root.innerHTML='<button type="button" class="outline" data-f="retry">Открыть заново</button>'
  if(!alert.isConnected)u.root.prepend(alert)
  alert.textContent=error instanceof SyntaxError?'Не удалось прочитать файл. Проверьте целостность данных.':error.message
  if(u.vault?.pending)alert.insertAdjacentHTML('beforeend',' Запись не подтверждена. <button type="button" data-f="retry">Повторить отправку</button>')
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
  if(!u||u.busy)return
  if(!u.open)return mount(u.root,u.disk,u.live)
  // A filter, import destination or connection form can also be edited outside
  // a panel. Rebuilding its DOM in the background would discard unsaved input.
  if((u.panel||hasDraft(u.root))&&!u.vault.pending){
   if(!auto)showError(u,Error('Завершите редактирование перед обновлением.'))
   return
  }
  return run(u,async()=>{
   const retry=!!u.vault.pending
   await u.vault.retry()
   if(retry)back(u)
   await Promise.all([collect(u),u.tab==='settings'?status(u):null])
   if(!auto)u.message='Данные обновлены.'
  },false)
 }
 function mount(root,disk,live){
  if(!root){current=null;return}
  const u=current={root,disk,live,open:false,filter:month(),tab:'summary',limit:60,inbox:noInbox(),results:[]}
  root.innerHTML='<p>Открываем финансы…</p>'
  root.onclick=event=>{
   const btn=event.target.closest('button[data-f]')
   if(!btn||u.busy)return
   const {f,id}=btn.dataset
   if(f==='retry')return refresh()
   if(f==='pick'){
    u.picked=id||root.querySelector('[name=destination]')?.value||''
    return root.querySelector('[data-statements]').click()
   }
   run(u,()=>action(u,f,id),!['more','template','backup','connectStatus'].includes(f))
  }
  root.onchange=event=>{
   const {name,value,form}=event.target
   if(event.target.matches('[data-statements]')){
    const files=Array.from(event.target.files)
    event.target.value=''
    if(files.length)run(u,()=>handleFiles(u,files,u.picked))
   }
   if(name==='kind'&&form?.dataset.form==='entry'){
    form.querySelector('[data-transfer]').hidden=value!=='transfer'
    form.querySelector('[data-direction]').hidden=['income','expense','refund'].includes(value)
    if(['income','expense','refund'].includes(value))form.elements.direction.value=value==='expense'?'out':'in'
   }
  }
  root.onsubmit=event=>{
   event.preventDefault()
   if(u.vault?.pending)return showError(u,Error('Сначала завершите отправку.'))
   run(u,()=>submit(u,event.target,event.submitter))
  }
  run(u,async()=>{
   const owner=live?(await disk.getInfo()).id:'demo'
   if(current!==u)return
   const v=u.vault=new FinanceVault(disk,owner)
   await v.open(initialState())
   u.open=true
   if(current===u)await collect(u)
  },false)
 }
 const tick=()=>{
  if(current?.open&&!current.busy&&!current.panel&&!document.hidden&&!current.vault.pending&&
    !current.root.contains(document.activeElement)&&!current.root.querySelector('details[open],input[name=token]:valid'))refresh(true)
 }
 setInterval(tick,120000)
 setInterval(()=>{
  const u=current
  if(u?.tab==='settings'&&u.status?.pending&&!u.panel&&!document.hidden)refresh(true)
 },10000)
 document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick()})
 return {mount,refresh,logout:()=>{clear();channel?.postMessage('logout')}}
}
