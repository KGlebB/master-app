import {field as inputField,btn,esc,icon,empty,today} from './components.mjs'
import {calendarLinks,mountCalendarLinks,savedScope} from './calendar-links.mjs'
import {placementOf} from './lib/relations.mjs'
import {subfolder} from './lib/local.mjs'
import {CalendarStore} from './lib/calendar-store.mjs'
import {zoned,utc} from './lib/calendar-time.mjs'
import {refreshPskgu} from './lib/pskgu.mjs'
import {intervalLabels,pskguCheckDetails,datePicker,syncInfo} from './calendar.mjs'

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
  ['groups','room','type'].every(k=>!row[k]||typeof row[k]==='string')
}
export function readSchedule(schedule,status){
 const lessons=schedule?schedule.lessons:[],changes=schedule?schedule.changes:[]
 if(!Array.isArray(lessons)||!lessons.every(validLesson)||new Set(lessons.map(r=>r.id)).size!==lessons.length||
    !Array.isArray(changes)||
    !changes.every(v=>keyOK(v?.id)&&Number.isFinite(Date.parse(v.at))&&Array.isArray(v.items)&&
     v.items.every(item=>typeof item?.kind==='string'&&!!(item.before||item.after)&&
      (!item.before||validLesson(item.before))&&(!item.after||validLesson(item.after))))||
    ['successAt','checkedAt','changedAt'].some(k=>status?.[k]!=null&&
      (typeof status[k]!=='string'||!Number.isFinite(Date.parse(status[k])))))
  throw Error('Неполные данные расписания. Попробуйте обновить календарь.')
 return {lessons,changes:[...changes].reverse(),status:status||{}}
}

export function calendarController({ui,modal,show,render,guarded,toast,go,state}){
 const cal=ui.calendar={date:'',mode:'week',records:[],conflicts:[],lessons:[],changes:[],status:{},unread:0,loading:false,error:''}
 const zone=()=>state().settings.timeZone||''
 const selected=()=>cal.date||today(state().settings)
 const record=id=>cal.records.find(r=>r.id===id)
 const lesson=id=>cal.lessons.find(r=>r.id===id)
 const readId=id=>'read_'+id
 const confirmed=id=>record('lesson_'+id)
 const task=id=>state().tasks.find(t=>t.id===id)
 let adapter,store,refreshing,minute=Math.floor(Date.now()/60000)
 function collect(){
  cal.records=store.records
  cal.conflicts=store.conflicts
  const read=new Set(cal.records.filter(r=>r.kind==='read').map(r=>r.sourceId))
  cal.unread=cal.changes.filter(c=>!read.has(c.id)).length
 }
 async function refresh(disk,opening=false,forceSource=false){
  if(refreshing){await refreshing;if(!forceSource&&adapter===disk)return}
  if(adapter!==disk){
   adapter=disk
   store=new CalendarStore(disk)
   Object.assign(cal,{records:[],conflicts:[],lessons:[],changes:[],status:{},unread:0,error:''})
  }
  cal.loading=true
  refreshing=(async()=>{
   try{
    const [,[schedule,status]]=await Promise.all([store.refresh(),Promise.all([optionalFile(disk,'schedule'),optionalFile(disk,'status')])])
    collect()
    // A browser preference may predate the server installation. A missed
    // run or an old report must never turn an ordinary sync into a scrape.
    const server=(status??cal.status).mode==='server'
    const direct=ui.live&&!server&&(opening||forceSource)&&localImport()
    const source=direct?await refreshPskgu(disk):{schedule,status}
    Object.assign(cal,readSchedule(source.schedule,source.status))
    cal.error=''
   }catch(e){cal.error='Календарь не удалось обновить. '+(e instanceof SyntaxError?'Проверьте формат данных.':e.message)}
   finally{
    cal.loading=false
    collect()
    render({background:true,alertsOnly:ui.page!=='home'&&ui.page!=='calendar'})
   }
  })()
  try{await refreshing}finally{refreshing=null}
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
  return '<div class="cdlg-lesson"><strong>'+esc(l.title)+'</strong><p>'+esc(span(l,zone()))+'</p>'+
   [l.type,l.groups,l.room].filter(Boolean).map(x=>'<small>'+esc(x)+'</small>').join('')+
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
    const summary=r=>'<span>'+esc([r.title,span(r,zone()),r.type,r.groups,r.room].filter(Boolean).join(' · '))+'</span>'
    return btn('calOpen','<b>'+esc(kind)+'</b>'+(before?summary(before):'')+(after?summary(after):''),'cdlg-change',day)
   }).join('')
   return '<section><div class="title"><strong>'+esc(stamp(change.at,zone()))+'</strong>'+
    (record(readId(change.id))?'<small>Прочитано</small>':action('calRead','Отметить прочитанным',change.id,'Check','textlink'))+'</div>'+items+'</section>'
  }).join('')
  show('Изменения расписания',buttons(action('calOptions','Настроить расписание','','Settings','textlink'),
   revision?action('calChanges','Все изменения','','History','textlink'):'')+
   (cal.error?'<p class="late">'+esc(cal.error)+'</p>':'')+
   (source||empty(revision?'Обновите календарь, чтобы получить эту версию':'Изменений пока нет','CalendarDays')))
 }
 function sourceOptions(){
  const s=cal.status
  const server=pskguCheckDetails(s)
  const offerBrowser=ui.live&&!server&&!cal.loading
  show('Расписание ПсковГУ','<a class="textlink" href="'+sourceURL+'" rel="noreferrer" target="_blank">Страница преподавателя '+icon('ExternalLink','sm')+'</a>'+
   label('Источник',!ui.live?'Деморежим':server?'Queue1407':cal.loading?'Загрузка…':localImport()?'Браузер при открытии':'Не настроен')+
   (server?label('График проверок',server.schedule)+label('Следующий запуск',server.next)+
    label('Отчёт сервера',server.report)+'<p>Кнопка обновления календаря загружает последнюю сохранённую версию с Яндекс Диска.</p>':'')+
   label('Последняя попытка',stamp(s.checkedAt,zone()))+label('Успешная проверка',stamp(s.successAt,zone()))+
   label('Последнее изменение',stamp(s.changedAt,zone()))+
   (s.from&&s.to?label('Проверенные даты',s.from+' — '+s.to):'')+
   (s.error||cal.error?'<p class="late">'+esc(s.error||cal.error)+'</p>':'')+
   (ui.live?buttons(action('serviceTab','Уведомления на этом устройстве','settings','Bell')):
    '<p>Для автоматической загрузки подключите Яндекс Диск.</p>')+
   (offerBrowser?'<label class="choice"><input type="checkbox" name="auto" '+(localImport()?'checked':'')+'>Проверять расписание в браузере при открытии</label>'+
    '<p>Для прямой загрузки нужны доступ к ПсковГУ через VPN и разрешение сайта на чтение страницы из браузера. После подключения сервера проверки выполняет Queue1407.</p>':''),
   offerBrowser?async d=>{
    localStorage.setItem(browserKey,d.auto?'yes':'no')
    modal.close();toast('')
    if(d.auto){await refresh(adapter,false,true);toast(cal.error||cal.status.error||'Расписание проверено')}
    else toast('Настройки сохранены')
   }:null)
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
  calOpen:d=>{cal.date=d||selected();cal.mode='day';go('calendar')},
  calNew:d=>edit(null,d),calEdit:id=>{
   const r=record(id)
   if(!r)throw Error('Дело недоступно. Обновите календарь.')
   edit(r)
  },calDelete:remove,
  calDone:toggleDone,calRepeat:repeat,calStop:stop,
  calLesson:showLesson,calConfirm:confirm,calKeep:showLesson,
  calChanges:changes,calOptions:sourceOptions,calConflicts:conflicts,
  calPicker:d=>show('Выбрать дату',datePicker(d||selected(),selected(),today(state().settings))),
  calSelectDate:d=>{cal.date=d;modal.close();render()},
  calStatus:()=>show('Расписание ПсковГУ',syncInfo(cal,zone(),true)),
  calRead:id=>guarded(async()=>{
   await store.save({kind:'read',id:readId(id),sourceId:id})
   collect();render();changes()
  }),
  calSync:()=>guarded(async()=>{
   await refresh(adapter,false,true)
   toast(cal.error||cal.status.error||'Календарь обновлён')
   if(!cal.status.checkedAt&&ui.live)sourceOptions()
   else if(modal.open&&modal.querySelector('.cal-report'))show('Расписание ПсковГУ',syncInfo(cal,zone(),true))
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
 return {refresh,actions,backup,onMinute}
}
