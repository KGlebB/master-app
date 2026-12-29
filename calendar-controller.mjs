import {btn,esc,icon,options,empty,today} from './components.mjs'
import {scopeOptions} from './lib/planning.mjs'
import {placementOf} from './lib/relations.mjs'
import {subfolder} from './lib/local.mjs'
import {CalendarStore} from './lib/calendar-store.mjs'
import {zoned,utc} from './lib/calendar-time.mjs'
import {refreshPskgu} from './lib/pskgu.mjs'
import {pskguCheckDetails} from './calendar.mjs'

const uuid=()=>crypto.randomUUID()
const iso=()=>new Date().toISOString()
const keyOK=s=>typeof s==='string'&&/^[a-zA-Z0-9_-]{1,128}$/.test(s)
const active=r=>r.kind==='work'&&!r.end
const stamp=(d,zone)=>d?new Intl.DateTimeFormat('ru-RU',{dateStyle:'medium',timeStyle:'short',timeZone:zone||undefined}).format(new Date(d)):'Нет данных'
const span=(r,zone)=>{
 const start=zoned(r.start,zone),end=r.end&&zoned(r.end,zone)
 return stamp(r.start,zone)+' — '+(!end?'идёт':start.slice(0,10)===end.slice(0,10)?end.slice(11):stamp(r.end,zone))
}
const field=(name,title,value,type='text',attr='')=>'<label>'+title+'<input required type="'+type+'" name="'+name+'" value="'+esc(value)+'" '+attr+'></label>'
const label=(key,value)=>'<div class="kv"><span>'+esc(key)+'</span><b>'+esc(value)+'</b></div>'
const select=(name,title,items,value)=>'<label>'+title+'<select name="'+name+'">'+options(items,value)+'</select></label>'
const action=(name,caption,id='',glyph='',css='outline')=>btn(name,(glyph?icon(glyph,16):'')+esc(caption),css,id)
const buttons=(...list)=>'<div class="actions cdlg-actions">'+list.join('')+'</div>'
const sourceURL='https://rasp.pskgu.ru/preps/nikiforovgb.html'
const browserKey='masterapp.pskgu.on-open.v1'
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
    await store.refresh()
    collect()
    const [schedule,status]=await Promise.all([optionalFile(disk,'schedule'),optionalFile(disk,'status')])
    // A browser preference may predate the server installation. A missed
    // run or an old report must never turn an ordinary sync into a scrape.
    const server=(status??cal.status).mode==='server'
    const direct=ui.live&&!server&&(opening||forceSource)&&localImport()
    const source=direct?await refreshPskgu(disk):{schedule,status}
    Object.assign(cal,readSchedule(source.schedule,source.status))
    cal.error=''
   }catch(e){cal.error='Календарь не удалось обновить. '+(e instanceof SyntaxError?'Проверьте формат данных.':e.message)}
   finally{cal.loading=false;collect();render()}
  })()
  try{await refreshing}finally{refreshing=null}
 }
 function finish(message){
  collect()
  modal.close()
  render()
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
 function context(fields){
  const t=task(fields.taskId)
  const scope=fields.scope||placementOf(t)
  const projectId=scope?.startsWith('p:')?scope.slice(2):''
  const activityId=scope?.startsWith('a:')?scope.slice(2):state().projects.find(p=>p.id===projectId)?.activityId||''
  return {taskId:t?.id||'',projectId,activityId}
 }
 function links(r){
  const choices=[['','Без задачи']]
  for(const t of state().tasks){
   if(t.owner==='me'&&(!t.archived||t.id===r.taskId))choices.push([t.id,t.title])
   // Preserve an existing link on unrelated edits without exposing the assignment.
   else if(t.id===r.taskId)choices.push([t.id,'Сохранить прежнюю связь'])
  }
  const scope=r.projectId?'p:'+r.projectId:r.activityId?'a:'+r.activityId:''
  return '<details class="cdlg-bind"'+(scope||r.taskId?' open':'')+'><summary>Связь с задачей или проектом</summary>'+
   select('taskId','Задача',Object.fromEntries(choices),r.taskId)+
   select('scope','Деятельность или проект',scopeOptions(state(),scope),scope)+'</details>'
 }
 function mountLinks(){
  const f=modal.querySelector('form').elements
  f.taskId.onchange=()=>{
   const t=task(f.taskId.value)
   if(t?.owner!=='me')return
   if(!f.title.value.trim())f.title.value=t.title
   f.scope.value=placementOf(t)
  }
 }
 function edit(r,kind='plan',when=''){
  if(r?.kind==='read')return
  kind=r?.kind||kind
  const work=kind==='work',running=r&&active(r),key=r?.id||uuid()
  const day=when.slice(0,10)||selected()
  const clock=zoned(Date.now(),zone())
  let start=r?zoned(r.start,zone()):when.includes('T')?when:day+'T'+(day===clock.slice(0,10)?clock.slice(11):'09:00')
  if(!r&&work&&day===clock.slice(0,10)&&!when.includes('T'))start=zoned(Date.now()-3600000,zone())
  const end=r?(r.end?zoned(r.end,zone()):''):zoned(Date.parse(start+'Z')+3600000,'UTC')
  let opId,previous
  const extra=r?buttons(
   !work?action('calStart','Запустить таймер',key,'Play'):'',
   running?action('calPause','Пауза',key,'Pause'):r.paused?action('calResume','Продолжить',key,'Play'):'',
   running||r.paused?action('calStop','Завершить',key,'Square'):'',
   r.taskId&&task(r.taskId)?.owner==='me'?action('editTask','К задаче',r.taskId,'SquareCheckBig'):''):''
  show(work?(r?'Фактическое время':'Добавить интервал'):(r?'Личное дело':'Новое дело'),
   field('title','Название',r?.title||'','text','maxlength="4096" placeholder="Например, проверка работ"')+
   '<div class="cdlg-dates">'+field('start','Начало',start,'datetime-local')+
   (running?'<p>Таймер работает</p>':field('end','Окончание',end,'datetime-local'))+'</div>'+
   links(r||{})+extra,async d=>{
    const data=JSON.stringify(d)
    if(data!==previous){previous=data;opId=uuid()}
    const from=r&&start===d.start?r.start:utc(d.start,zone())
    const until=running?'':r&&end===d.end?r.end:utc(d.end,zone())
    if(running&&from>iso())throw Error('Начало работающего таймера не может быть в будущем.')
    const next={...r,id:key,kind,title:d.title,start:from,end:until,...context(d)}
    await store.save(next,{base:r||null,opId})
    cal.date=d.start.slice(0,10)
    finish(work?'Время учтено':'Дело сохранено')
   },'Сохранить',r?action('calDelete','Удалить',key,'Trash2','textlink cdlg-delete'):'')
  mountLinks()
  if(!r){
   const f=modal.querySelector('form').elements
   let spanMs=3600000
   f.end.oninput=()=>{const v=Date.parse(f.end.value+'Z')-Date.parse(f.start.value+'Z');if(v>0)spanMs=v}
   f.start.onchange=()=>{if(f.start.value)f.end.value=zoned(Date.parse(f.start.value+'Z')+spanMs,'UTC')}
  }
 }
 function remove(id){
  const r=record(id),opId=uuid()
  show('Удалить запись?','<p>'+esc(r.title)+'</p><p>'+esc(span(r,zone()))+'</p>',async()=>{
   await store.remove(id,{base:r,opId});finish('Запись удалена')
  },'Удалить')
 }
 function startTimer(draft,resuming=false,fromForm=false){
  const others=cal.records.filter(active)
  const key=uuid(),opId=uuid()
  let at
  const run=async choice=>{
   at??=iso()
   const opts={opId}
   if(choice==='pause'||choice==='stop')opts[choice]=others
   if(resuming)await store.resume(draft,at,key,opts)
   else await store.save({...draft,kind:'work',id:key,groupId:key,method:'timer',start:at,end:''},{...opts,base:null})
   finish('Таймер запущен')
  }
  if(!others.length){
   if(!fromForm)return quick(()=>run('keep'))
   return run('keep').catch(e=>{
    if(!e.retryable)throw e
    toast('')
    show('Запуск не подтверждён','<p>Проверить сохранение таймера и повторить запуск с тем же временем?</p>',()=>run('keep'),'Повторить')
   })
  }
  toast('')
  const radios=[['keep','Оставить в работе'],['pause','Поставить на паузу'],['stop','Завершить']]
  show('Запуск второго таймера','<p>Новый таймер · <b>'+esc(draft.title)+'</b></p>'+
   '<fieldset class="cdlg-choice"><legend>Что сделать с '+(others.length===1?'текущим таймером':'работающими таймерами')+'?</legend>'+
   '<p>'+others.map(r=>esc(r.title)).join(', ')+'</p>'+
   radios.map(([key,text])=>'<label class="choice"><input type="radio" name="choice" value="'+key+'" required>'+text+'</label>').join('')+'</fieldset>',
   d=>run(d.choice),'Запустить')
 }
 function start(id){
  if(id){
   const plan=record(id)
   if(!plan||plan.kind!=='plan')throw Error('Дело недоступно.')
   return startTimer({title:plan.title,sourceType:'plan',sourceId:plan.id,
    taskId:plan.taskId,projectId:plan.projectId,activityId:plan.activityId})
  }
  show('Запустить таймер',field('title','Чем займётесь?','','text','maxlength="4096"')+links({}),d=>{
   if(!d.title.trim())throw Error('Укажите название.')
   return startTimer({title:d.title,...context(d),sourceType:d.taskId?'task':'',sourceId:d.taskId},false,true)
  },'Запустить')
  mountLinks()
 }
 function stop(id,paused){
  const r=record(id)
  if(!r||(!active(r)&&!r.paused))throw Error('Таймер уже завершён.')
  const end=r.end||iso(),opId=uuid()
  return quick(()=>save({...r,end,paused},{base:r,opId},paused?'Таймер на паузе':'Время учтено'))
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
  const fact=confirmed(id),linked=lessonTime(id),run=linked.find(active),pause=linked.find(r=>r.paused)
  const timer=run?action('calStop','Остановить',run.id,'Square'):pause?action('calResume','Продолжить',pause.id,'Play'):
   action('calLessonStart','Запустить таймер',id,'Play')
  show('Занятие ПсковГУ',lessonBody(l)+
   linked.map(r=>action('calEdit','Учтено · '+span(r,zone()),r.id,'Pencil','notice')).join('')+
   (fact||l.cancelled||l.unverified?'':buttons(timer,action('calConfirm','Проведено',id,'Check','primary'))))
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
  show('Расписание ПсковГУ','<a class="textlink" href="'+sourceURL+'" rel="noreferrer" target="_blank">Страница преподавателя '+icon('ExternalLink',15)+'</a>'+
   label('Источник',!ui.live?'Деморежим':server?'Queue1407':cal.loading?'Загрузка…':localImport()?'Браузер при открытии':'Не настроен')+
   (server?label('График проверок',server.schedule)+label('Следующий запуск',server.next)+
    label('Отчёт сервера',server.report)+'<p>Кнопка обновления календаря загружает последнюю сохранённую версию с Яндекс Диска.</p>':'')+
   label('Последняя попытка',stamp(s.checkedAt,zone()))+label('Успешная проверка',stamp(s.successAt,zone()))+
   label('Последнее изменение',stamp(s.changedAt,zone()))+
   (s.from&&s.to?label('Проверенные даты',s.from+' — '+s.to):'')+
   (s.error||cal.error?'<p class="late">'+esc(s.error||cal.error)+'</p>':'')+
   (ui.live?buttons(action('go','Уведомления на этом устройстве','service','Bell')):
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
  const version=r=>!r?'Запись удалена':r.kind==='read'?'Прочитано':r.title+' · '+span(r,zone())+(r.paused?' · Пауза':'')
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
  calNew:d=>edit(null,'plan',d),calWork:d=>edit(null,'work',d),
  calEdit:id=>edit(record(id)),calDelete:remove,calStart:start,
  calResume:id=>startTimer(record(id),true),calPause:id=>stop(id,true),calStop:id=>stop(id,false),
  calLesson:showLesson,calConfirm:confirm,calKeep:showLesson,
  calLessonStart:id=>startTimer({title:lesson(id).title,sourceType:'lesson',sourceId:id}),
  calChanges:changes,calOptions:sourceOptions,calConflicts:conflicts,
  calRead:id=>guarded(async()=>{
   await store.save({kind:'read',id:readId(id),sourceId:id})
   collect();render();changes()
  }),
  calSync:()=>guarded(async()=>{
   await refresh(adapter,false,true)
   toast(cal.error||cal.status.error||'Календарь обновлён')
   if(!cal.status.checkedAt&&ui.live)sourceOptions()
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
  if(['home','calendar'].includes(ui.page))render()
 }
 return {refresh,actions,backup,onMinute}
}
