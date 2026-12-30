import {field as inputField,btn,esc,icon,empty,today} from './components.mjs'
import {calendarLinks,mountCalendarLinks,savedScope} from './calendar-links.mjs'
import {placementOf} from './lib/relations.mjs'
import {subfolder} from './lib/local.mjs'
import {CalendarStore} from './lib/calendar-store.mjs'
import {zoned,utc} from './lib/calendar-time.mjs'
import {lessonDetails} from './lib/pskgu-parser.mjs'
import {sendCheck,receiveCheck} from './lib/pskgu-command.mjs'
import {refreshPskgu} from './lib/pskgu.mjs'
import {intervalLabels,pskguCheckDetails} from './calendar.mjs'

const uuid=()=>crypto.randomUUID()
const iso=()=>new Date().toISOString()
const keyOK=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(s)
const active=r=>r.kind==='work'&&!r.end
const stamp=(d,zone)=>d?new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium',timeStyle:'short',timeZone:zone||undefined}).format(new Date(d)):'Нет данных'
const span=(r,zone)=>{
 if(!r.end)return stamp(r.start,zone)+' — идёт'
 const {a,b,from,to}=intervalLabels(r.start,r.end,zone)
 const date=t=>new Date(t.slice(0,10)+'T12:00Z').toLocaleDateString('ru-RU',{timeZone:'UTC'})
 return date(a)+' · '+from+' — '+(a.slice(0,10)===b.slice(0,10)?'':date(b)+' · ')+to
}
const field=(name,title,value,type,attrs='')=>inputField(name,title,value,type,'required '+attrs)
const label=(key,value)=>'<div class="kv"><span>'+esc(key)+'</span><b>'+esc(value)+'</b></div>'
const action=(name,caption,id='',glyph='',css='outline')=>btn(name,(glyph?icon(glyph,'sm'):'')+esc(caption),css,id)
const buttons=(...list)=>'<div class="actions cdlg-actions">'+list.join('')+'</div>'
const sourceURL='https://rasp.pskgu.ru/preps/nikiforovgb.html'
const browserKey='masterapp.pskgu.on-open.v1'
const unavailable='Ручная проверка недоступна. Обновите исполнителя Queue1407 и дождитесь его следующего отчёта.'
const modeTitles={plan:'Запланировать',timer:'Начать сейчас',manual:'Записать выполненное'}
const shiftHour=(time,count)=>zoned(Date.parse(time+'Z')+count*3600000,'UTC')
const doneMessage=r=>r.done?'Отметка о выполнении снята':'Дело выполнено'
function creationModes(){
 const glyph={plan:'CalendarDays',timer:'Timer',manual:'CircleCheck'}
 return '<fieldset class="cdlg-modes" aria-label="Способ добавления дела">'+
  Object.entries(modeTitles).map(([mode,title])=>
   '<label><input type="radio" name="mode" value="'+mode+'"'+(mode==='plan'?' checked':'')+'>'+
    icon(glyph[mode])+'<span>'+title+'</span></label>').join('')+'</fieldset>'
}
function mountCreation(form,manualStart){
 const f=form.elements,dates=form.querySelector('.cdlg-dates'),submit=form.querySelector('[type=submit]')
 let mode='plan'
 const values={manual:[manualStart,shiftHour(manualStart,1)]}
 let spanMs=3600000
 function duration(){
  const delta=Date.parse(f.end.value+'Z')-Date.parse(f.start.value+'Z')
  if(delta>0)spanMs=delta
 }
 f.end.oninput=duration
 f.start.onchange=()=>{if(f.start.value)f.end.value=zoned(Date.parse(f.start.value+'Z')+spanMs,'UTC')}
 form.addEventListener('change',e=>{
  if(e.target.name!=='mode')return
  if(mode!=='timer')values[mode]=[f.start.value,f.end.value]
  mode=f.mode.value
  const timer=mode==='timer'
  dates.hidden=f.start.disabled=f.end.disabled=timer
  if(!timer){
   f.start.value=values[mode][0]
   f.end.value=values[mode][1]
   duration()
  }
  submit.textContent=modeTitles[mode]
  form.querySelector('#error').textContent=''
 })
}
function localImport(){
 try{return localStorage.getItem(browserKey)==='yes'}catch{return false}
}
async function optionalFile(adapter,path){
 try{
  const data=JSON.parse(await adapter.read('calendar/'+path+'.json'))
  if(data?.v!==1)throw Error('Неверная версия файла расписания.')
  return data
 }catch(e){if(e.status===404)return null;throw e}
}
function validLesson(row){
 return keyOK(row?.id)&&typeof row.title==='string'&&typeof row.start==='string'&&typeof row.end==='string'&&
  Number.isFinite(Date.parse(row.start))&&Date.parse(row.end)>Date.parse(row.start)&&
  ['groups','room','type'].every(k=>row[k]===undefined||typeof row[k]==='string')
}
export function readSchedule(schedule,status){
 const lessons=schedule?schedule.lessons:[],changes=schedule?schedule.changes:[]
 if(!Array.isArray(lessons)||!lessons.every(validLesson)||new Set(lessons.map(r=>r.id)).size!==lessons.length||
    !Array.isArray(changes)||
    !changes.every(v=>keyOK(v?.id)&&Number.isFinite(Date.parse(v.at))&&Array.isArray(v.items)&&
     v.items.every(item=>typeof item?.kind==='string'&&!!(item.before||item.after)&&
      (!item.before||validLesson(item.before))&&(!item.after||validLesson(item.after))))||
    ['from','to'].some(k=>status?.[k]&&(!/^\d{4}-\d\d-\d\d$/.test(status[k])||!Number.isFinite(Date.parse(status[k]))))||
    ['successAt','checkedAt','changedAt'].some(k=>status?.[k]!=null&&
      (typeof status[k]!=='string'||!Number.isFinite(Date.parse(status[k])))))
  throw Error('Неполные данные расписания. Попробуйте обновить календарь.')
 return {lessons,changes:[...changes].reverse(),status:status||{},revision:schedule?.revision||null}
}

export function calendarController({ui,modal,show,render,guarded,toast,go,state}){
 const emptyCalendar=()=>({date:'',homeDate:'',mode:'week',records:[],conflicts:[],lessons:[],changes:[],status:{},unread:0,
  scheduleReady:false,recordsReady:false,loading:false,error:'',scheduleError:'',recordsError:'',revision:null,command:null})
 const cal=ui.calendar=emptyCalendar()
 const zone=()=>state().settings.timeZone||''
 const selected=()=>(ui.page==='home'?cal.homeDate:cal.date)||today(state().settings)
 const record=id=>cal.records.find(r=>r.id===id)
 const lesson=id=>cal.lessons.find(r=>r.id===id)
 const readId=id=>'read_'+id
 const confirmed=id=>record('lesson_'+id)
 const task=id=>state().tasks.find(t=>t.id===id)
 let adapter,store,refreshing,minute=Math.floor(Date.now()/60000)
 const savedChanges=()=>new Set(cal.records.filter(r=>r.kind==='read').map(r=>r.sourceId))
 let pendingReads=new Set()
 function setPendingReads(ids){
  if(ids)pendingReads=new Set(ids)
  const read=savedChanges()
  cal.unread=cal.changes.filter(c=>!read.has(c.id)&&!pendingReads.has(c.id)).length
 }
 function collect(){
  cal.records=store.records
  cal.conflicts=store.conflicts
  setPendingReads()
 }
 function announce(){
  cal.error=[cal.scheduleError,cal.recordsError].filter(Boolean).join(' ')
  render({background:true,alertsOnly:!ui.booting&&!['home','calendar'].includes(ui.page)&&
   !(ui.page==='plan'&&ui.planDetail?.kind==='task')})
 }
 const errorText=e=>e instanceof SyntaxError?'Проверьте формат данных.':e.message
 async function readPair(disk){
  // The publisher writes schedule first and status second. Re-read both
  // if the files were fetched on different sides of the commit.
  for(let i=0;i<3;i++){
   const [schedule,status]=await Promise.all([optionalFile(disk,'schedule'),optionalFile(disk,'status')])
   if((schedule?.revision??null)===(status?.revision??null)){
    if((cal.revision&&!schedule?.revision)||
     (cal.status.checkedAt&&(!status?.checkedAt||Date.parse(status.checkedAt)<Date.parse(cal.status.checkedAt)))){
     throw Error('На Диске нет подтверждения новой версии. Сохранено предыдущее расписание.')
    }
    return readSchedule(schedule,status)
   }
   if(i<2)await new Promise(resolve=>setTimeout(resolve,150*(i+1)))
  }
  throw Error('Версии расписания и отчёта на Диске различаются. '+(cal.scheduleReady?'Сохранено предыдущее расписание.':'Повторите обновление.'))
 }
 async function refresh(disk,opening=false,force=false){
  if(refreshing&&adapter===disk){
   if(!force)return refreshing
   await refreshing
   if(adapter!==disk||ui.ending)return
  }
  if(adapter!==disk){
   adapter=disk
   store=new CalendarStore(disk)
   Object.assign(cal,emptyCalendar())
   delete cal.preferredDay
  }
  const current=store,active=()=>store===current&&!ui.ending
  cal.loading=true
  const schedule=async()=>{
   try{
    const source=await readPair(disk)
    if(!active())return
    Object.assign(cal,source,{scheduleReady:true,scheduleError:''})
    collect()
    announce()
    // Only explicit auto-import on opening may contact the source. A
    // Disk refresh, even with an old browser preference, never does.
    if(opening&&ui.live&&cal.status.mode!=='server'&&localImport()){
     const latest=await refreshPskgu(disk)
     if(active())Object.assign(cal,readSchedule(latest.schedule,latest.status))
    }
   }catch(e){if(active())cal.scheduleError='Расписание не обновлено. '+errorText(e)}
  }
  const records=async()=>{
   try{
    await current.refresh()
    if(!active())return
    cal.recordsReady=true
    cal.recordsError=''
    collect()
    if(!cal.scheduleReady)announce()
   }catch(e){if(active())cal.recordsError='Дела не обновлены. '+errorText(e)}
  }
  const request=refreshing=Promise.all([schedule(),records()])
  try{await request}finally{
   if(refreshing===request)refreshing=null
   if(active()){cal.loading=false;collect();announce();updateDialog()}
  }
 }
 async function readChanges(ids){
  const current=store
  for(const id of new Set(ids)){
   if(!current||current!==store||ui.ending||!cal.changes.some(row=>row.id===id))throw Error('Обновите список изменений расписания.')
   if(!record(readId(id)))await current.save({kind:'read',id:readId(id),sourceId:id},{opId:readId(id)})
   if(current!==store||ui.ending)return false
   collect()
  }
  return true
 }
 function finish(message,revealCalendarId){
  collect()
  modal.close()
  render({revealCalendarId})
  toast(cal.conflicts.length?'Есть разногласия в календаре. Выберите версию.':message||'Запись сохранена')
 }
 async function save(r,opts,message){
  await store.save(r,opts)
  finish(message)
 }
 function quick(fn){
  return guarded(async()=>{
   try{await fn()}
   catch(e){
    collect();render()
    if(!e.retryable)throw e
    toast('')
    show('Сохранение не подтверждено','<p>Повторная попытка проверит, была ли принята запись календаря.</p>',fn,'Повторить')
   }
  },'Сохраняется…')
 }
 function context(fields,previous){
  // Keep historical links intact when only the name or the interval changed.
  if(previous&&fields.taskId===previous.taskId&&fields.scope===savedScope(previous)){
   const {taskId,projectId,activityId}=previous
   return {taskId,projectId,activityId}
  }
  const t=task(fields.taskId)
  const scope=fields.scope||placementOf(t)
  const projectId=scope?.startsWith('p:')?scope.slice(2):''
  const activityId=scope?.startsWith('a:')?scope.slice(2):state().projects.find(p=>p.id===projectId)?.activityId||''
  return {taskId:t?.id||'',projectId,activityId}
 }
 function timerRecord({title,taskId,projectId,activityId},id,start){
  return {id,kind:'work',groupId:id,method:'timer',title,taskId,projectId,activityId,
   sourceType:taskId?'task':'',sourceId:taskId,start,end:''}
 }
 function edit(r,when=''){
  if(r?.kind==='read')return
  const key=r?.id||uuid(),running=r&&active(r),plan=r?.kind==='plan'
  const day=when.slice(0,10)||selected(),clock=zoned(Date.now(),zone())
  const start=r?zoned(r.start,zone()):when.includes('T')?when:day+'T'+(day===clock.slice(0,10)?clock.slice(11):'09:00')
  const end=r?(r.end?zoned(r.end,zone()):''):shiftHour(start,1)
  const extra=r?buttons(
   running?action('calStop','Остановить',key,'Square'):'',
   plan?action('calDone',r.done?'Отменить выполнение':'Выполнено',key,r.done?'RotateCw':'Check'):'',
   !running&&(!plan||r.done)&&r.sourceType!=='lesson'?action('calRepeat','Повторить',key,'Play'):'',
   r.taskId&&task(r.taskId)?.owner==='me'?action('editTask','К задаче',r.taskId,'SquareCheckBig'):''):''
  let previous,opId,at,unconfirmed=false
  async function submit(d,command=''){
   if(!d.title.trim())throw Error('Укажите название дела.')
   const data=JSON.stringify([d,command])
   // A lost response must not change the operation, record kind or timestamp.
   if(unconfirmed&&data!==previous)throw Error('Повторите прежнее действие без изменений или откройте календарь заново, чтобы проверить запись.')
   if(!unconfirmed){previous=data;opId=uuid();at=iso()}
   try{await commit(d,command)}
   catch(e){unconfirmed=!!e.retryable;throw e}
  }
  async function commit(d,command){
   const links=context(d,r)
   if(!r&&d.mode==='timer'){
    await store.save(timerRecord({title:d.title,...links},key,at),{base:null,opId})
    delete cal.preferredDay
    cal.date=zoned(at,zone()).slice(0,10)
    return finish('Таймер запущен',key)
   }
   const from=r&&start===d.start?r.start:utc(d.start,zone())
   const until=running?(command==='calStop'?at:''):r&&end===d.end?r.end:utc(d.end,zone())
   const kind=r?.kind||(d.mode==='manual'?'work':'plan')
   if(running&&from>iso())throw Error('Начало работающего таймера не может быть в будущем.')
   if(until&&until<=from)throw Error('Окончание должно быть позже начала.')
   if(kind==='work'&&until>iso()&&until!==r?.end)throw Error('Для выполненного дела укажите окончание не позднее текущего времени.')
   const next={...r,id:key,kind,title:d.title,start:from,end:until,...links}
   if(!r&&kind==='work')next.method='manual'
   if(command==='calDone')await store.setDone(next,!r.done,{opId})
   else await store.save(next,{base:r||null,opId})
   delete cal.preferredDay
   cal.date=d.start.slice(0,10)
   finish(command==='calDone'?doneMessage(r):kind==='work'&&until?'Время учтено':'Дело сохранено',r?undefined:key)
  }
  show(r?'Дело':'Добавить дело',
   field('title','Название',r?.title||'','text','maxlength="4096" placeholder="Например, проверка работ"')+
   (r?'':creationModes())+
   '<div class="cdlg-dates">'+field('start','Начало',start,'datetime-local')+
   (running?'<p class="cdlg-active">'+icon('Timer','sm')+'Таймер работает</p>':field('end','Окончание',end,'datetime-local'))+'</div>'+
   (r&&end&&end<=start?'<small>Сохранённое время · '+esc(span(r,zone()))+'</small>':'')+
   calendarLinks(r||{})+extra,d=>submit(d),r?'Сохранить':modeTitles.plan,
   r?action('calDelete','Удалить дело',key,'Trash2','textlink cdlg-delete'):'')
  const form=modal.querySelector('form')
  mountCalendarLinks(form,state())
  if(!r){
   mountCreation(form,when.includes('T')||start<clock?start:shiftHour(clock,-1))
   return
  }
  // Save edits alongside the status change. Other commands open another
  // dialog or create a new record and must not silently discard the draft.
  form.addEventListener('click',e=>{
   const command=e.target.closest('[data-act]')?.dataset.act
   if(!['calStop','calDone','calRepeat','calDelete','editTask'].includes(command))return
   const d=Object.fromEntries(new FormData(form))
   if(command==='calStop'||command==='calDone'){
    e.stopPropagation()
    if(form.reportValidity())guarded(()=>submit(d,command),'Сохраняется…')
   }else if(d.title!==r.title||d.start!==start||(!running&&d.end!==end)||d.taskId!==r.taskId||d.scope!==savedScope(r)){
    e.stopPropagation()
    form.querySelector('#error').textContent='Сначала сохраните изменения в деле.'
   }
  })
 }
 function remove(id){
  const r=record(id),opId=uuid()
  if(!r||r.kind==='read')throw Error('Дело недоступно.')
  const plan=r.kind==='work'&&r.sourceType==='plan'&&record(r.sourceId)
  const linkedPlan=plan?.kind==='plan'&&!cal.records.some(x=>x.kind==='work'&&x.id!==id&&
   x.sourceType==='plan'&&x.sourceId===plan.id)?plan:undefined
  const warning=linkedPlan?'<p>Вместе с последним интервалом будет удалён связанный план «'+
   esc(linkedPlan.title)+'» ('+esc(span(linkedPlan,zone()))+').</p>':''
  show('Удалить дело?','<p>'+esc(r.title)+'</p><p>'+esc(span(r,zone()))+'</p>'+warning+
   '<p>Время этого дела будет исключено из статистики.</p>',async()=>{
   await store.remove(id,{base:r,opId,linkedPlan});finish('Дело удалено')
  },'Удалить')
 }
 function repeat(id){
  const original=record(id)
  if(!original||original.sourceType==='lesson'||!(original.kind==='plan'?original.done:original.kind==='work'&&original.end))
   throw Error('Повторить можно только завершённое дело.')
  const next=timerRecord(original,uuid(),iso()),opId=uuid()
  return quick(async()=>{
   await store.save(next,{base:null,opId})
   cal.date=zoned(next.start,zone()).slice(0,10)
   finish('Таймер запущен',next.id)
  })
 }
 function toggleDone(id){
  const r=record(id),opId=uuid()
  if(!r||r.kind!=='plan')throw Error('Дело недоступно.')
  return quick(async()=>{
   await store.setDone(r,!r.done,{opId})
   finish(doneMessage(r))
  })
 }
 function stop(id){
  const r=record(id)
  if(!r||!active(r))throw Error('Таймер уже завершён.')
  const end=iso(),opId=uuid()
  return quick(()=>save({...r,end},{base:r,opId},'Время учтено'))
 }
 function lessonBody(l){
  const {title,groups,subgroup}=lessonDetails(l)
  return '<div class="cdlg-lesson"><strong>'+icon('Clock3','sm')+esc(span(l,zone()))+'</strong>'+
   (l.room?'<strong>'+icon('GraduationCap','sm')+esc(l.room)+'</strong>':'')+
   '<p>'+(l.type?'<small>'+esc(l.type)+'</small>':'')+esc(title)+'</p>'+
   (groups||subgroup?'<small>'+esc([groups,subgroup?'Подгруппа '+subgroup:''].filter(Boolean).join(' · '))+'</small>':'')+
   (l.cancelled?'<b>Занятие отменено</b>':l.unverified?'<b>Период требует проверки</b>':'')+'</div>'
 }
 function lessonTime(id){return cal.records.filter(r=>r.kind==='work'&&r.sourceType==='lesson'&&r.sourceId===id)}
 function showLesson(id){
  const l=lesson(id)
  if(!l)throw Error('Занятие недоступно. Обновите календарь.')
  const fact=confirmed(id),linked=lessonTime(id),run=linked.find(active)
  show('Занятие ПсковГУ',lessonBody(l)+
   linked.map(r=>action('calEdit',(active(r)?'Идёт · ':'Учтено · ')+span(r,zone()),r.id,'Pencil','notice')).join('')+
   buttons(run?action('calStop','Остановить',run.id,'Square'):'',
    fact||l.cancelled||l.unverified?'':action('calConfirm','Проведено',id,'Check','primary')))
 }
 function confirm(id){
  const l=lesson(id),fact=confirmed(id)
  if(!l||l.cancelled||l.unverified)throw Error('Подтверждение недоступно.')
  if(fact)return edit(fact)
  const linked=lessonTime(id)
  const mark=()=>save({kind:'work',title:l.title,id:'lesson_'+id,start:l.start,end:l.end,
   sourceType:'lesson',sourceId:id,method:'confirmed'},{base:null,discard:linked},'Занятие учтено')
  if(!linked.length)return quick(mark)
  show('Время занятия уже записано',lessonBody(l)+
   '<p>По таймеру</p>'+linked.map(r=>'<div>'+esc(span(r,zone()))+'</div>').join('')+
   '<p>При замене все интервалы таймера этой пары будут заменены одним интервалом по расписанию.'+
   (linked.some(active)?' Работающий таймер этой пары остановится.':'')+'</p>',mark,'Заменить по расписанию',
   action('calKeep','Оставить показания',id,'Timer','textlink'))
 }
 function changes(revision){
  const probe=/^probe-(\d{13})-[a-f0-9]{12}$/.exec(revision||'')
  if(probe)return show('Проверка уведомлений календаря',
   '<p>Тестовая сводка открылась на этом устройстве. Данные календаря сохранены без изменений.</p>'+
   label('Отправлено',stamp(Number(probe[1]),zone()))+
   '<section class="cdlg-lesson"><strong>Учебный пример · перенос занятия</strong>'+
   '<p>Было 10:00–11:30</p><p>Стало 12:00–13:30</p></section>'+
   buttons(action('calChanges','Изменения расписания','','History'),action('close','К календарю','','CalendarDays','primary')))
  const rows=revision?cal.changes.filter(r=>r.id===revision):cal.changes
  const source=rows.map(change=>{
   const items=change.items.map(({kind,before,after})=>{
    const target=after||before,day=zoned(target.start,zone()).slice(0,10)
    const summary=r=>'<span>'+esc([span(r,zone()),r.room,r.type,r.title,r.groups].filter(Boolean).join(' · '))+'</span>'
    return btn('calOpen','<b>'+esc(kind)+'</b>'+(before?summary(before):'')+(after?summary(after):''),'cdlg-change',day)
   }).join('')
   return '<section><div class="title"><strong>'+esc(stamp(change.at,zone()))+'</strong>'+
    (pendingReads.has(change.id)||record(readId(change.id))?'<small>Прочитано</small>':action('calRead','Отметить прочитанным',change.id,'Check','textlink'))+'</div>'+items+'</section>'
  }).join('')
  show('Изменения расписания',buttons(action('calOptions','Настроить расписание','','Settings','textlink'),
   revision?action('calChanges','Все изменения','','History','textlink'):'')+
   (cal.error?'<p class="late">'+esc(cal.error)+'</p>':'')+
   (source||empty(revision?'Обновите календарь, чтобы получить эту версию':'Изменений пока нет','CalendarDays')))
 }
 function sourceOptions(){
  const s=cal.status,now=Date.now(),server=pskguCheckDetails(s,now)
  const offerBrowser=ui.live&&!server&&!cal.loading&&cal.scheduleReady&&!cal.scheduleError
  const history=Array.isArray(s.history)?s.history.filter(h=>{
   const at=Date.parse(h?.at)
   return typeof h?.ok==='boolean'&&at>now-86400000&&at<=now
  }):null
  const count=history?.filter(h=>h.ok).length
  const attempts=history?'Успешно · '+count+' / Неудачно · '+(history.length-count):'Нет данных'
  const expired=!s.to||s.to<=zoned(now,'Europe/Moscow').slice(0,10)
  const civil=value=>new Intl.DateTimeFormat('ru-RU',{timeZone:'UTC',dateStyle:'medium'}).format(new Date(value+'T12:00Z'))
  const bounds=s.from&&s.to?s.from===s.to?civil(s.from):civil(s.from)+' — '+civil(s.to):'Нет данных'
  const latest=expired&&cal.lessons.filter(l=>!l.cancelled&&!l.unverified&&
   (!s.to||zoned(l.start,'Europe/Moscow').slice(0,10)<=s.to)).sort((a,b)=>Date.parse(b.start)-Date.parse(a.start))[0]
  const command=cal.command
  const status=command?.message||''
  const issue=cal.scheduleError||s.error
  const check=ui.live&&(server?s.manualCheck===1:offerBrowser)
  const source=!ui.live?'Деморежим':server?'Queue1407':cal.loading?'Загрузка…':localImport()?'Браузер при открытии':'Браузер'
  const caution=issue||server?.stale||!s.successAt
  show('Расписание ПсковГУ','<div class="cdlg-status">'+
   '<div class="cdlg-checked'+(caution?' attention':'')+'"><span>'+icon(caution?'CircleAlert':'CalendarCheck')+'</span>'+
   '<div>Последняя успешная проверка<strong>'+esc(stamp(s.successAt,zone()))+'</strong></div></div>'+
   '<div class="cdlg-origin"><b>'+icon(server?'Server':'CalendarDays','sm')+esc(source)+'</b>'+
   '<a class="textlink" href="'+sourceURL+'" rel="noreferrer" target="_blank">Страница преподавателя '+icon('ExternalLink','sm')+'</a></div>'+
   label('Последняя попытка',stamp(s.checkedAt,zone()))+
   label('Период расписания',bounds)+
   (server?.stale||expired?'<p class="cdlg-caution">'+(server?.stale?'Отчёт устарел. ':'')+(expired?'Нет данных о будущем периоде.':'')+'</p>':'')+
   (latest?action('calOpen','Последнее занятие · '+stamp(latest.start,zone()),zoned(latest.start,zone()).slice(0,10),'CalendarDays','textlink'):'')+
   (issue?'<p class="late">'+esc(issue)+'</p>':'')+
   (ui.live?'<p>С Диска загрузится сохранённая версия без проверки сайта вуза.</p>':'')+
   buttons(action('calSync',ui.live?'Обновить с Яндекс Диска':'Обновить календарь','','RefreshCw','primary'))+
   '<details class="cdlg-source"'+(status?' open':'')+'><summary>Общая информация'+icon('ChevronDown','sm')+'</summary>'+
   (server?label('График проверок',server.schedule)+label('Следующий запуск',server.next)+
    label('Отчёт сервера',server.report):'')+
   label('Попытки за 24 часа',attempts)+label('Последнее изменение',stamp(s.changedAt,zone()))+
   (ui.live&&server&&!check?'<p>'+unavailable+'</p>':'')+
   (check?'<p>'+(server?'Queue1407 проверит сайт вуза. Ожидание ответа до двух минут.':
    'Для прямой проверки нужен доступ к ПсковГУ и разрешение сайта на чтение страницы браузером.')+'</p>'+
    '<button type="button" class="outline" data-act="calCheck"'+(command?.pending?' disabled':'')+'>'+icon('RefreshCw','sm')+'Проверить сайт ПсковГУ</button>':'')+
   '<p class="cdlg-answer" tabindex="-1" role="status">'+esc(status)+'</p>'+
   (command?.id?'<small>Запрос '+esc(command.id)+'</small>':'')+
   (ui.live?buttons(action('serviceTab','Уведомления на этом устройстве','settings','Bell','textlink')):
    '<p>Для автоматической загрузки подключите Яндекс Диск.</p>')+'</details></div>'+
   (offerBrowser?'<label class="choice"><input type="checkbox" name="auto" '+(localImport()?'checked':'')+'>Проверять расписание в браузере при открытии</label>':''),
   offerBrowser?async d=>{
    localStorage.setItem(browserKey,d.auto?'yes':'no')
    modal.close();toast('')
    if(d.auto)await checkSource()
    else toast('Настройки сохранены')
   }:null)
 }
 function updateDialog(){
  if(!modal?.open||!modal.querySelector('.cdlg-status'))return false
  const previous=modal.scrollTop,active=document.activeElement
  const focused=active?.dataset.act
  const restore=['.cdlg-source summary','.cdlg-origin a','[name=auto]','.cdlg-answer','[type=submit]'].find(s=>active?.matches(s))
  const opened=modal.querySelector('.cdlg-source').open,auto=modal.querySelector('[name=auto]')?.checked
  sourceOptions()
  modal.querySelector('.cdlg-source').open=opened
  if(auto!=null&&modal.querySelector('[name=auto]'))modal.querySelector('[name=auto]').checked=auto
  const target=focused?modal.querySelector('[data-act="'+focused+'"]:enabled'):restore?modal.querySelector(restore):null
  const answer=modal.querySelector('.cdlg-answer')
  const focus=target||(focused==='calCheck'&&answer.textContent?answer:modal.querySelector('[data-act=calSync]'))
  if(active&&active!==document.body)focus?.focus({preventScroll:true})
  modal.scrollTop=previous
  return true
 }
 async function checkSource(){
  if(!ui.live||cal.command?.pending||!adapter)return
  if(cal.status.mode==='server'&&cal.status.manualCheck!==1)return toast(unavailable)
  const disk=adapter,command=cal.command={pending:true,message:'Отправляем запрос…'}
  const current=()=>disk===adapter&&cal.command===command&&!ui.ending
  const progress=(message,pending=false)=>{
   if(!current())return
   Object.assign(command,{message,pending})
   if(!updateDialog()){if(!pending)toast(message)}
   else if(modal.querySelector('.cdlg-source').open)
    modal.querySelector('.cdlg-answer')?.scrollIntoView({block:'nearest'})
  }
  progress(command.message,true)
  try{
   if(cal.status.mode!=='server'){
    if(!cal.scheduleReady||cal.scheduleError)throw Error('Обновите расписание с Диска перед проверкой.')
    const before=cal.revision
    const source=await refreshPskgu(disk)
    if(!current())return
    Object.assign(cal,readSchedule(source.schedule,source.status))
    collect();announce()
    return progress(cal.status.mode==='server'?'Подключён Queue1407. Повторите проверку.':
     cal.status.error||(before===cal.revision?'Проверено. Изменений нет.':'Получено новое расписание.'))
   }
   const request=await sendCheck(disk)
   command.id=request.id
   progress('Запрос отправлен. Ожидаем ответ Queue1407.',true)
   const until=Date.parse(request.expiresAt)
   while(current()&&Date.now()<until){
    const reply=await receiveCheck(disk,request)
    if(!current())return
    if(reply){
     await refresh(disk,false,true)
     if(!current())return
     if(reply.error)return progress('Ошибка проверки. '+reply.error)
     if(cal.scheduleError||cal.revision!==reply.revision||Date.parse(cal.status.successAt)!==Date.parse(reply.checkedAt))
      return progress('Сайт проверен. Версия на Диске пока не подтверждена. Обновите расписание с Диска.')
     return progress(reply.changed?'Проверено. Получено новое расписание.':'Проверено. Изменений нет.')
    }
    await new Promise(resolve=>setTimeout(resolve,Math.min(5000,until-Date.now())))
   }
   progress('Queue1407 не ответил вовремя. Сохранено последнее подтверждённое расписание.')
  }catch(e){progress('Проверка не подтверждена. '+errorText(e))}
 }
 function conflicts(){
  const version=r=>!r?'Запись удалена':r.kind==='read'?'Прочитано':r.title+' · '+span(r,zone())+
   (r.kind==='plan'?(r.done?' · Выполнено':' · Запланировано'):'')
  const c=cal.conflicts[0]
  if(!c)return finish('Разногласий больше нет')
  show('Конфликт календаря','<p>Выберите версию записи. До выбора этот интервал исключён из статистики.</p>'+
   c.values.map((v,i)=>'<label class="choice"><input type="radio" required name="version" value="'+i+'">'+esc(version(v))+'</label>').join(''),
   async d=>{await store.resolve(c.id,c.values[d.version],{versions:c.versions});collect();render();toast('');conflicts()},'Применить')
 }
 async function backup(){
  const result=await store.backup()
  await store.verifyBackup(result.name)
 }
 async function backups(){
  const list=await store.backups(15)
  toast('')
  show('Копии календаря',buttons(action('calBackup','Создать копию','','CloudUpload'))+
   (list.map(x=>action('calVerify',stamp(x.createdAt,zone())+' · операций '+x.count,x.name,'FileCheck2','notice')).join('')||
   empty('Сохранённых копий пока нет')))
 }
 const actions={
  calOpen:d=>{delete cal.preferredDay;cal.date=d||selected();cal.mode='day';go('calendar')},
  calNew:d=>edit(null,d),calEdit:id=>{
   const r=record(id)
   if(!r)throw Error('Дело недоступно. Обновите календарь.')
   edit(r)
  },calDelete:remove,
  calDone:toggleDone,calRepeat:repeat,calStop:stop,
  calLesson:showLesson,calConfirm:confirm,calKeep:showLesson,
  calChanges:changes,calOptions:sourceOptions,calConflicts:conflicts,
  calRead:id=>{
   const batch=cal.changes.filter(c=>c.id===id)
   if(!batch.length||pendingReads.has(id))return
   if(ui.onScheduleRead?.(batch))return changes()
   return guarded(async()=>{
    if(!await readChanges([id]))return
    render();changes()
   })
  },
  calCheck:checkSource,
  calSync:()=>guarded(async()=>{
   const disk=adapter
   await refresh(disk,false,true)
   if(adapter!==disk||ui.ending)return
   toast(cal.error||'Календарь обновлён')
  },'Обновление календаря…'),
  calBackups:()=>guarded(backups,'Проверка копий…'),
  calBackup:()=>guarded(async()=>{await backup();await backups();toast('Копия календаря проверена')},'Сохранение…'),
  calVerify:name=>guarded(async()=>{
   const copy=await store.verifyBackup(name)
   toast('')
   show('Копия календаря проверена',label('Записей',copy.records.length)+label('Конфликтов',copy.conflicts.length)+
    '<p>Для сверки будет создана отдельная папка. Рабочие данные останутся на месте.</p>',async()=>{
     const path='restores/'+uuid()
     await adapter.ensureDir(path)
     await store.restore(name,subfolder(adapter,path))
     toast('')
     show('Календарь восстановлен отдельно','<code>'+esc(path)+'</code>')
    },'Восстановить отдельно')
  },'Проверка копии…')
 }
 function onMinute(){
  const now=Math.floor(Date.now()/60000)
  if(now===minute)return
  if(modal.open||document.querySelector('body.busy'))return
  minute=now
  if(ui.homeSelection||['home','calendar'].includes(ui.page))render()
 }
 return {refresh,actions,backup,onMinute,readChanges,savedChanges,setPendingReads}
}
