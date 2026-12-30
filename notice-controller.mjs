import {noticeFeedback} from './notice-feedback.mjs'
import {noticeOutbox} from './notice-outbox.mjs'
import {completionKey,dotNotice,verifiedCompletions} from './lib/assignment-notices.mjs'
import {NoticeStore} from './lib/notice-store.mjs'
import {attention,taskNotice,scheduleNotice,staleReport,noticeCategory} from './views.mjs'
import {btn,esc,icon,dateTime,empty,switcher} from './components.mjs'

// A missing alert only means "resolved" if its own source was checked.
export function confirmedSource(ui,group,at,record,conflicts=[]){
 if(ui.ending||ui.recovery||ui.booting)return false
 if(record&&conflicts.some(c=>c.kind==='task'&&c.recordId===record&&
  ['owner','status','archived','due'].includes(c.field)))return false
 const journal=!ui.failed&&(!ui.live||+ui.read>=at)
 const health=ui.health,clore=health?.clore
 const checked=ui.healthChecked>=at&&(!health?.error||health.assigned)&&clore?.error!=='disk'
 const fresh=checked&&(!health?.assigned||!staleReport(health)&&!!clore&&!clore.error&&
  Math.abs(Date.now()-Date.parse(clore.checkedAt))<3600000)
 switch(group){
  case 'deadline':case 'error':case 'question':case 'conflict':case 'link':return journal
  case 'calendar':return !!ui.calendar?.recordsReady&&!ui.calendar.loading&&!ui.calendar.recordsError
  case 'offer':case 'exchange':return !ui.dot?.failed&&+ui.dot?.at>=at
  case 'service':return journal&&(!ui.live||checked)
  case 'report':case 'backup':return checked
  case 'monitor':return checked&&(!health?.assigned||!!clore&&!staleReport(health))
  case 'copies':return !!ui.backups&&!ui.backupError&&(!ui.live||checked)
  case 'push':return !!ui.push&&!ui.pushPending&&!ui.pushError
  case 'funds':return fresh&&(!health?.assigned||clore.state==='empty'||
   !clore.fundsError&&clore.state!=='paused'&&Number.isFinite(Date.parse(clore.fundsUntil)))
  case 'term':return fresh&&(!health?.assigned||clore.state==='empty'||clore.renewal==='spot'||
   Number.isFinite(Date.parse(clore.endAt)))
  case 'rental':return fresh
  default:return false
 }
}
export function resolutionTime(state,group,record,at){
 let first=null
 for(const event of state.events){
  if(event.kind!=='task'||event.recordId!==record)continue
  const patch=event.changes||{},time=Date.parse(event.recordedAt)
  if(!(time>at)||first!=null&&time>=first)continue
  const ended=group==='deadline'?'due' in patch||['done','error'].includes(patch.status):'status' in patch
  if(ended||patch.archived||'owner' in patch)first=time
 }
 return first
}
const same=(a,b)=>a.size===b.size&&[...a].every(entry=>b.has(entry))
// A remote receipt can never supply an action name. Only open an existing
// destination of the original type, including after a conflict was resolved.
function historyAction({group,target},state,ui){
 switch(group){
  case 'error':case 'deadline':case 'link':{
   const [kind,id]=target.split('/')
   if(['project','task','milestone'].includes(kind)&&target===kind+'/'+id&&
    state[kind+'s'].some(r=>r.id===id&&r.owner!=='dot'))return 'planDetail'
   break
  }
  case 'question':case 'completion':return state.tasks.some(t=>t.id===target&&t.owner==='dot')&&'editTask'
  case 'schedule':return ui.calendar?.changes.some(c=>c.id===target)&&'calChanges'
  case 'conflict':return state.conflicts.some(c=>c.id===target)&&'conflict'
  case 'calendar':return ui.calendar?.conflicts.length&&'calConflicts'
  case 'backup':case 'push':case 'copies':return ['backups','settings'].includes(target)&&'serviceTab'
  default:return ['log','service','rental'].includes(target)&&'go'
 }
}
function historyRow(row,state,ui){
 const action=historyAction(row,state,ui)
 const {name,symbol}=noticeCategory(row)
 const time=new Date(row.at).toLocaleTimeString('ru',{hour:'2-digit',minute:'2-digit'})
 const body='<span class="round">'+icon(symbol)+'</span><span class="eventbody">'+
  '<small class="notice-stamp"><span>'+name+'</span><time aria-label="Прочитано в '+time+'">'+icon('CheckCheck','sm')+time+'</time></small>'+
  '<strong title="'+esc(row.title)+'">'+esc(row.title)+'</strong>'+
  (row.detail?'<small>'+esc(row.detail)+'</small>':'')+
  (row.end?'<small class="notice-end">Причина устранена · '+esc(dateTime(row.end))+'</small>':'')+'</span>'
 return action?btn(action,body+icon('ChevronRight','sm'),'notice-history',row.target):'<div class="notice-history">'+body+'</div>'
}

export function noticeController({ui,state,adapter,modal,show,render,calendar}){
 let store,disk,syncing,revision=0,queue=Promise.resolve(),outbox,displayed,ready=false
 let tab='new',rows=[],seen=new Set(),history=[],cursor=0
 const feedback=noticeFeedback(modal,()=>outbox?.retry())
 globalThis.window?.addEventListener('online',()=>outbox?.retry())
 globalThis.window?.addEventListener('pagehide',()=>void outbox?.flush())
 globalThis.document?.addEventListener('visibilitychange',()=>{
  if(document.hidden)void outbox?.flush()
 })
 ui.noticeRead=new Set()
 const allowed=()=>disk===adapter()&&!ui.ending&&!ui.recovery&&!ui.booting
 const center=()=>modal.open&&modal.querySelector('#notice-center')
 const current=()=>attention(state(),ui,true)
 const update=()=>render({background:true,alertsOnly:!['home','calendar'].includes(ui.page)&&!ui.homeSelection})
 const enqueue=action=>{
  const next=queue.then(action)
  queue=next.catch(()=>{})
  return next
 }
 function warn(){
  if(!allowed())return
  ui.noticeError='Не удалось синхронизировать отметки.'
  if(center())center().querySelector('.notice-error').innerHTML=warning()
 }
 const warning=()=>ui.noticeError?esc(ui.noticeError)+' '+btn('noticeRetry','Повторить','textlink'):''
 function display(alerts=current(),index){
  const root=center()
  if(!root)return
  const feed=root.querySelector('.notice-feed'),position=feed.scrollTop,top=modal.scrollTop
  const focused=document.activeElement
  const old=focused?.closest?.('.notice-row')
  const before=old?[...feed.querySelectorAll('.notice-row')].indexOf(old):-1
  const previous=rows[before]
  const tabs=root.querySelector('.notice-tabs')
  const controls=switcher('noticeTab',{new:'<span class="notice-full">Непрочитанные</span>'+
   '<span class="notice-short">Новые</span><span class="notice-count">'+alerts.n+'</span>',
   read:icon('History','sm')+'Прочитанные'},tab,'Уведомления')
  if(tabs.dataset.count!==String(alerts.n)||tabs.dataset.tab!==tab){
   tabs.innerHTML=controls
   tabs.dataset.count=alerts.n
   tabs.dataset.tab=tab
   if(focused?.dataset.act==='noticeTab')tabs.querySelector('[aria-pressed=true]').focus({preventScroll:true})
  }
  root.querySelector('.notice-error').innerHTML=warning()
  if(tab!=='new'){displayed=null;return}
  rows=alerts.rows
  const html=alerts.html
  if(displayed?.feed===feed&&displayed.html===html)return
  displayed={feed,html}
  feed.innerHTML=html
  if(before>=0||index!=null){
   const active=rows.findIndex(r=>r.key===previous?.key)
   const target=active>=0?active:Math.min(index??before,rows.length-1)
   const selector=index!=null||focused?.classList.contains('notice-read')?'.notice-read':'.notice-open'
   const next=feed.querySelectorAll(selector)[target]||tabs.querySelector('[aria-pressed=true]')
   next.focus({preventScroll:true})
  }
  feed.scrollTop=position
  modal.scrollTop=top
 }
 async function older(reset=false){
  const root=center(),token=++cursor,account=store
  if(!root)return
  const feed=root.querySelector('.notice-feed')
  if(reset){
   history=[...outbox.jobs.values()].reverse().map(row=>({...row,id:row.token,target:row.value}))
   seen=new Set()
   feed.scrollTop=0
  }
  const focused=feed.contains(document.activeElement)
  const showHistory=extra=>{
   let previous
   feed.innerHTML=history.map(row=>{
    const date=new Date(row.at).toLocaleDateString('ru',{day:'numeric',month:'long',year:'numeric'})
    const heading=previous===date?'':'<h3 class="notice-category">'+esc(date)+'</h3>'
    previous=date
    return heading+historyRow(row,state(),ui)
   }).join('')+extra
  }
  showHistory(empty('Загружаем прочитанные…','Clock3'))
  try{
   await syncing
   if(!ready||account!==store)throw Error()
   const result=await enqueue(()=>account.page(seen))
   if(!allowed()||root!==center()||tab!=='read'||token!==cursor)return
   for(const row of result.items)if(!seen.has(row.id)){seen.add(row.id);history.push(row)}
   showHistory(result.more?btn('noticeMore','Показать ещё','more'):
    history.length?'':empty('Нет прочитанных уведомлений','CheckCheck'))
  }catch{
   if(!allowed()||root!==center()||tab!=='read'||token!==cursor)return
   showHistory(btn('noticeMore','Загрузка не удалась. Повторить','more'))
  }
  if(focused)(feed.querySelector('.more')||feed).focus({preventScroll:true})
 }
 function withPending(read){
  for(const row of outbox.jobs.values()){
   read.add(row.key)
   if(row.dotKey)ui.dotRead.add(row.dotKey)
  }
  return read
 }
 function pendingCalendar(){
  calendar?.setPendingReads([...outbox.jobs.values()].filter(r=>r.group==='schedule').map(r=>r.value))
 }
 function committed(complete){
  for(const {row,receipt} of complete){
   const entry=history.find(item=>item.token===row.token)
   if(entry){
    Object.assign(entry,receipt)
    seen.add(receipt.id)
   }
  }
  if(complete.some(({row})=>row.group==='schedule'))pendingCalendar()
 }
 function projectRead(signals,read){
  ui.noticeRead=withPending(read)
  for(const row of signals)if(row.group==='completion'&&read.has(row.key))ui.dotRead.add(completionKey(row.task))
 }
 function observe(alerts){
  if(!store||!allowed())return
  if(center())display(current())
  if(!store.size||!ready)return
  const turn=++revision
  const valid=()=>turn===revision&&allowed()
  enqueue(async()=>{
   if(!valid())return
   const read=await store.reads(alerts.all)
   if(!valid())return
   if(!same(withPending(read),ui.noticeRead)){
    projectRead(alerts.all,read)
    update()
    return
   }
   await store.reconcile(alerts.all,(group,at,record)=>valid()&&confirmedSource(ui,group,at,record,state().conflicts),
    (group,record,at)=>resolutionTime(state(),group,record,at))
  }).catch(warn)
 }
 async function migrate(account){
  if(!ui.live||!ui.owner)return
  let stored
  try{stored=JSON.parse(localStorage.getItem('masterapp.dot.completions.v1'))}catch{return}
  for(const task of verifiedCompletions(state(),ui.owner,stored))await account.mark(taskNotice(task))
 }
 function start(){
  revision++
  cursor++
  syncing=null
  outbox?.dispose()
  queue=Promise.resolve()
  displayed=null
  rows=[]
  history=[]
  seen.clear()
  ui.dotRead=new Set()
  disk=adapter()
  const account=new NoticeStore(disk,{allowed:()=>account===store&&allowed()})
  store=account
  outbox=noticeOutbox({session:ui.sessionId,store:account,calendar,valid:()=>account===store&&allowed(),
   enqueue,feedback,committed})
  ready=false
  ui.noticeRead=new Set()
  ui.noticeError=''
  ui.noticeLoading=true
  return refresh()
 }
 function refresh(){
  if(!store||disk!==adapter())return start()
  if(syncing)return syncing
  const account=store
  syncing=enqueue(async()=>{
   if(!allowed()||account!==store)return
   if(!ready){
    await outbox.resume()
    if(!allowed()||account!==store)return
    pendingCalendar()
    withPending(ui.noticeRead)
   }
   await account.refresh()
   if(!ready)await migrate(account)
   if(!allowed()||account!==store)return
   if(account.size){
    const signals=current().all,read=await account.reads(signals)
    if(!allowed()||account!==store)return
    projectRead(signals,read)
   }
   ready=true
   ui.noticeError=''
  }).catch(()=>{if(account===store)warn()}).finally(()=>{
   if(account!==store)return
   syncing=null
   if(!allowed())return
   ui.noticeLoading=false
   update()
  })
  return syncing
 }
 function submit(batch,index){
  if(!outbox||!allowed()||!batch.length)return false
  revision++
  // Snapshot only what the user saw. A later sync may replace the task
  // or introduce more schedule changes before this batch leaves the tab.
  outbox.add(batch.map(({key,group,title,detail,value,record,task})=>({
   key,group,title,detail:detail||'',value:value||'',record:record||'',
   dotKey:group==='completion'?completionKey(task):''
  })))
  withPending(ui.noticeRead)
  if(batch.some(row=>row.group==='schedule'))pendingCalendar()
  if(index!=null)display(current(),index)
  update()
  return true
 }
 function openedDot(task){
  if(!dotNotice(task)||task.status!=='done'||!allowed()||ui.dotRead.has(completionKey(task)))return
  const row=taskNotice(task)
  if(current().all.some(r=>r.key===row.key))submit([row])
 }
 ui.onScheduleRead=changes=>submit(changes.map(scheduleNotice))
 const actions={
  alerts:()=>{
   tab='new'
   show('Уведомления','<section id="notice-center"><div class="notice-tabs" aria-live="polite"></div>'+
    '<div class="notice-error" role="alert"></div><div class="notice-feed" role="region" aria-label="Уведомления" tabindex="-1"></div></section>')
   modal.querySelector('#heading').insertAdjacentHTML('afterbegin','<span class="notice-bell">'+icon('Bell')+'</span>')
   display()
  },
  noticeTab:value=>{
   if(tab===value||!center())return
   tab=value
   display()
   if(tab==='read')void older(true)
   else center().querySelector('.notice-feed').scrollTop=0
  },
  noticeMore:()=>void older(),
  noticeRetry:()=>void refresh().then(()=>{if(tab==='read'&&center())void older(true)}),
  noticeRead:value=>{
   const index=Number(value),row=rows[index]
   if(!row||tab!=='new'||!center())return
   submit(row.changes||[row],index)
  }
 }
 return {actions,start,refresh,observe,openedDot}
}
